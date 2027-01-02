// agy conversation ddc70960 (2026-12-12): the user @-mentioned a folder without opening it as a
// workspace and typed /lz. PreToolUse then carries no `cwd` and no `workspacePaths`, and
// run_command has no `Cwd` argument: the model writes `cd <folder> && …`. The run opened, and every
// later command was refused with "작업 폴더를 모른다" — a run that could neither work nor finish.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hostInput, recoveredFolder } from '../lib/host-folders.mjs';
import { handle, noteConversation } from '../lib/hooks.mjs';
import { readActivity } from '../lib/hook-activity.mjs';
import { openRun, writeBrief } from '../lib/run.mjs';
import { NEON, ROOT, context, sandbox } from '../fixtures/kit.mjs';

const CLI = join(ROOT, 'bin/lazyel');

function mentionedRun(t) {
  const box = sandbox(t);
  mkdirSync(join(box.workspace, 'src'));
  writeFileSync(join(box.workspace, 'src/report.js'), 'before\n');
  const mention = `@[${box.workspace}] /lz overdue 명령을 cli에 추가해줘`;
  const pre = (name, args, lastUserInput = mention) => handle('PreToolUse', {
    conversationId: 'c-1', modelName: NEON, lastUserInput, hookEventName: 'PreToolUse', toolCall: { id: 't1', name, args },
  }, { LAZYEL_HOME: box.home });
  const shell = (CommandLine, lastUserInput, extra = {}) => pre('run_command', { CommandLine, WaitMsBeforeAsync: 5000, ...extra }, lastUserInput);
  return { box, pre, shell };
}

function start(box) {
  const ctx = context(box, { model: NEON });
  openRun(ctx, { task: 'overdue 명령을 cli에 추가해줘' });
  writeBrief(ctx, { goal: 'overdue 명령', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
}

test('empty entries and file URLs resolve to the one host folder without losing its write gates', (t) => {
  const { box } = mentionedRun(t);
  start(box);
  const ws = box.workspace;
  const call = (fields, name, args) => handle('PreToolUse', {
    ...fields, conversationId: 'c-1', modelName: NEON, toolCall: { name, args },
  }, { LAZYEL_HOME: box.home });
  for (const fields of [
    { workspacePaths: [null, '', ws] }, { workspacePaths: ws },
    { cwd: '  ', workspacePaths: [ws, null] }, { cwd: pathToFileURL(ws).href },
  ]) {
    assert.equal(call(fields, 'run_command', { CommandLine: 'ls' }).decision, 'allow');
    assert.equal(call(fields, 'run_command', { CommandLine: 'rm -rf ~' }).decision, 'deny');
    assert.notEqual(call(fields, 'run_command', { CommandLine: 'rm -rf src' }).decision, 'allow');
    assert.equal(call(fields, 'write_file', { Path: 'src/new.txt', Content: 'x' }).decision, 'allow');
    const edit = { Path: 'src/report.js', Content: 'x' };
    const expected = fields.cwd === pathToFileURL(ws).href ? call({ cwd: ws }, 'write_file', edit).decision : 'force_ask';
    assert.equal(call(fields, 'write_file', edit).decision, expected);
    const write = call(fields, 'write_file', { Path: '.github/workflows/ci.yml', Content: 'x' });
    assert.equal(write.decision, 'ask');
    assert.match(write.reason, /관문 파일/);
  }
});

test('host URLs are decoded once, including tool Cwd, without marking the folder incomplete', t => {
  const { box } = mentionedRun(t);
  const folder = join(box.workspace, '한 글 100% %20');
  mkdirSync(folder);
  const url = pathToFileURL(folder).href;
  const input = hostInput({ cwd: url, workspacePaths: [url], toolCall: { args: { Cwd: url } } });
  assert.deepEqual(input, { cwd: folder, workspacePaths: [folder], toolCall: { args: { Cwd: folder } } });
  assert.equal(hostInput(input), input);
  assert.ok(hostInput({ cwd: 'file:///bad%zz', workspacePaths: [url] })[recoveredFolder]);
  assert.ok(hostInput({ cwd: url, workspacePaths: [null, url] })[recoveredFolder]);
  for (const CommandLine of ['npm test', 'git add -A', 'node -e "console.log(1)"', 'rm missing', 'rm -rf ~']) {
    const run = cwd => handle('PreToolUse', {
      cwd, workspacePaths: [cwd], conversationId: 'url', lastUserInput: '/lz 계속',
      toolCall: { name: 'run_command', args: { CommandLine, Cwd: cwd } },
    }, { LAZYEL_HOME: box.home });
    assert.equal(run(url).decision, run(folder).decision, CommandLine);
  }
});

test('Windows drive and UNC file URLs name the native folder', { skip: process.platform !== 'win32' }, () => {
  for (const [cwd, path] of [
    ['file:///C:/', 'C:\\'],
    ['file:///C:/%ED%95%9C%20%25', 'C:\\한 %'],
    ['file://server/share/%ED%95%9C%20%25', '\\\\server\\share\\한 %'],
  ]) assert.deepEqual(hostInput({ cwd, workspacePaths: [cwd] }), { cwd: path, workspacePaths: [path] });
});

test('the order of open folders cannot decide which relative file is changed', (t) => {
  const { box } = mentionedRun(t);
  start(box);
  const other = join(box.dir, '다른 폴더');
  mkdirSync(other);
  for (const workspacePaths of [[other, box.workspace], [box.workspace, other]]) {
    const write = Path => handle('PreToolUse', {
      workspacePaths, conversationId: 'c-1', toolCall: { name: 'write_file', args: { Path, Content: 'x' } },
    }, { LAZYEL_HOME: box.home });
    assert.equal(write('.github/workflows/ci.yml').decision, 'deny');
    assert.equal(write(join(box.workspace, 'src/new.js')).decision, 'allow');
    assert.equal(write(join(other, 'new.js')).decision, 'allow');
    if (/^[a-z]:\\/i.test(box.workspace)) assert.equal(write(join(box.workspace, 'src/new.js').slice(2)).decision, 'deny');
  }
});

test('all open folders keep the record and delegation rules even without cwd', (t) => {
  const { box } = mentionedRun(t);
  const other = join(box.dir, '다른 폴더');
  mkdirSync(other);
  const orders = [[box.workspace, other], [other, box.workspace]];
  const call = (workspacePaths, name, args) => handle('PreToolUse', {
    workspacePaths, conversationId: 'c-1', modelName: NEON, toolCall: { name, args },
  }, { LAZYEL_HOME: box.home });
  for (const roots of orders) {
    for (const path of ['.lazyel/runs/old/brief.md', join(box.workspace, '.lazyel/runs/old/run.json')]) {
      assert.equal(call(roots, 'run_command', { CommandLine: `echo x > "${path}"` }).decision, 'ask');
    }
  }
  start(box);
  for (const roots of orders) {
    assert.equal(call(roots, 'define_subagent', {}).decision, 'deny');
    assert.equal(call(roots, 'manage_subagents', {}).decision, 'deny');
  }
  assert.equal(call([box.workspace, box.workspace + '/'], 'run_command', { CommandLine: 'cat src/report.js' }).decision, 'allow');
});

test('multiple folders keep the evidence conversation without recording guessed read paths', (t) => {
  const { box } = mentionedRun(t);
  const other = join(box.dir, '두 번째');
  mkdirSync(other);
  const env = { LAZYEL_HOME: box.home }, conversationId = '5b0c1f7e-0000-4000-8000-000000000001';
  const CommandLine = `node "${CLI}" evidence --json`;
  for (const workspacePaths of [[box.workspace, other], [other, box.workspace]]) {
    const input = { workspacePaths, conversationId };
    const query = Cwd => handle('PreToolUse', { ...input, toolCall: { name: 'run_command', args: { CommandLine, Cwd } } }, env);
    for (const cwd of [box.workspace, undefined]) assert.equal(query(cwd).overwrite?.CommandLine, `${CommandLine} --conversation ${conversationId}`);
    assert.equal(query(box.dir).overwrite, undefined);
    for (const Path of ['src/report.js', join(box.workspace, 'src/report.js')]) {
      const read = { ...input, toolCall: { name: 'read_file', args: { Path } } };
      const result = handle('PreToolUse', read, env);
      assert.equal(result.decision, 'allow');
      noteConversation(read, env, result);
    }
  }
  assert.deepEqual(readActivity(box.home, conversationId).map(row => row.path), Array(2).fill(join(box.workspace, 'src/report.js')));
});

test('a file URL keeps ordinary queries usable', (t) => {
  const { box } = mentionedRun(t);
  for (const CommandLine of ['git status', 'git diff --stat', 'echo "완료"', 'node --version']) {
    const result = handle('PreToolUse', { cwd: pathToFileURL(box.workspace).href, conversationId: 'c-1',
      toolCall: { name: 'run_command', args: { CommandLine } } }, { LAZYEL_HOME: box.home });
    assert.equal(result.decision, 'allow', CommandLine);
  }
});

test('a folder that was only @-mentioned: the run opens and its commands go through the usual gates', (t) => {
  const { box, shell } = mentionedRun(t);
  const ws = box.workspace;
  const opening = shell(`cd ${ws} && node "${CLI}" open --goal "overdue 명령" --done "node --test" --scope "src/" task`);
  assert.notEqual(opening.decision, 'deny', opening.reason);
  start(box);
  // The three commands the hook refused in the recorded conversation.
  assert.equal(shell(`cd ${ws} && node src/cli.js overdue && echo "---" && node src/cli.js overdue --today 2026-12-01`).decision, 'allow');
  assert.equal(shell(`cd ${ws} && node src/cli.js overdue --today 2026-12-01`, `@[${ws}] 진행해라`).decision, 'allow');
  const inline = shell(`cd ${ws} && python3 -c '\nimport csv\nprint(1)\n'`);
  assert.equal(inline.decision, 'ask');
  assert.match(inline.reason, /인터프리터에 넘긴 코드/);
});

test('without a workspace the folder is settled by the line\'s own cd, the Cwd argument or the mention', (t) => {
  const { box, shell } = mentionedRun(t);
  const ws = box.workspace;
  start(box);
  const bare = '진행해라';
  assert.equal(shell(`cd ${ws} && node --test`, bare).decision, 'allow', 'cd to the run folder');
  assert.equal(shell(`cd "${join(ws, 'src')}" && node --test`, bare).decision, 'allow', 'cd below the run folder');
  assert.equal(shell('node --test a.test.js', bare, { Cwd: ws }).decision, 'allow', 'Cwd argument');
  assert.equal(shell('node --test b.test.js', bare, { Cwd: join(ws, 'src') }).decision, 'allow', 'Cwd below the run folder');
  assert.equal(shell('node --test c.test.js', `@[${ws}] 진행해라`).decision, 'allow', 'mention');
  assert.equal(shell('node --test d.test.js', `@[${join(ws, 'src/report.js')}] 진행해라`).decision, 'allow', 'mention of a file in the run folder');
});

test('a command that nothing places is asked about, not refused; a write that nothing places stays refused', (t) => {
  const { box, shell, pre } = mentionedRun(t);
  const ws = box.workspace;
  start(box);
  const bare = '진행해라';
  for (const [line, input, extra] of [
    ['node --test', bare],
    ['npm test', bare],
    [`cd ${box.dir} && node --test`, bare],
    [`cd ${ws}; node --test`, bare],
    [`cd ${ws}/../ws && node --test`, bare],
    ['cd "$WS" && node --test', bare],
    ['node --test a.test.js', bare, { Cwd: box.dir }],
    ['node --test b.test.js', `@[${box.dir}] 진행해라`],
  ]) {
    const result = shell(line, input, extra);
    assert.equal(result.decision, 'ask', `${line} ${JSON.stringify(extra ?? {})}`);
    assert.match(result.reason, /작업 폴더를 모른다/);
    assert.ok(result.reason.includes(ws), 'the reason names the run folder');
  }
  const write = pre('write_file', { Path: 'src/new.js', Content: 'a' }, bare);
  assert.equal(write.decision, 'deny');
  assert.match(write.reason, /작업 폴더를 모른다.*절대 경로/);
  assert.equal(pre('write_file', { Path: join(box.dir, 'outside.js'), Content: 'a' }, bare).decision, 'deny');
});

test('a session can find its location and preview a file without an open folder', (t) => {
  const { box, shell } = mentionedRun(t);
  start(box);
  const file = join(box.workspace, 'src/내 자료.txt');
  writeFileSync(file, '한 줄\n');
  const call = line => shell(line, '진행해라');
  for (const line of ['pwd', 'pwd', 'pwd', 'ls', 'ls -la .', 'echo "작업 시작"', 'printf "완료"', `ls -lh "${join(box.workspace, 'src')}"`,
    `head -n 2 "${file}"`, `tail -c20 "${file}"`, `cat -n "${file}"`]) {
    assert.equal(call(line).decision, 'allow', line);
  }
  symlinkSync(box.dir, join(box.workspace, 'out'), 'dir');
  for (const line of ['pwd > out.txt', 'echo a > out.txt', 'echo "$dir"', 'ls -la ..', 'head -n 2 notes.txt', `tail -n 2 "${file}" > out`,
    `head -n 2 "${file}" "${join(box.dir, 'outside')}"`, `head -n 2 "${join(box.workspace, 'out/file')}"`]) {
    assert.equal(call(line).decision, call(line, box.workspace).decision, line);
  }
  assert.equal(call(`head -n 2 "${join(box.workspace, '.env')}"`).decision, 'deny');
  assert.equal(call('pwd; rm -rf ~').decision, 'deny');
});

test('a Git query can name its own folder without placing writes or following a link outside', (t) => {
  const { box, shell } = mentionedRun(t);
  start(box);
  const git = dir => `git -C "${join(box.workspace, dir)}"`;
  symlinkSync(box.dir, join(box.workspace, 'out'), 'dir');
  for (const line of [`${git('.')} status --short`, `${git('src')} diff --stat`]) {
    for (let i = 0; i < 7; i++) assert.equal(shell(line, '계속').decision, 'allow', line);
  }
  for (const line of [`${git('out')} status`, `${git('.')} diff --output=file`, `${git('.')} status > file`,
    `${git('.')} clean -fd`, `${git('.')} -c x=y status`, 'git -C "$dir" status', 'git -C src status']) {
    assert.notEqual(shell(line, '계속').decision, 'allow', line);
  }
});

test('without a workspace quoted search patterns are text, while search paths still need checking', (t) => {
  const { shell } = mentionedRun(t);
  for (const line of ['grep -E "[ab]" a.txt', 'rg -n "x" -g "*.ts" src', 'find src -type f -name "*.js" -print']) {
    assert.equal(shell(line, '계속').decision, 'allow', line);
  }
  // rg consumes the second flag as the value of -g. A quoted "*.md" operand is
  // literal. Only a real protected operand must trigger a guard on every platform.
  for (const option of ['-g', '--glob']) {
    const prefix = 'rg -g ' + option + ' text ';
    assert.notEqual(shell(prefix + '"*.md"', '계속').decision, 'deny');
    assert.equal(shell(prefix + '~/.lazyel/bench/selftest', '계속').decision, 'deny');
  }
  // Without a folder a relative name could be any file below /, the protected ones too. A Windows drive holds none of
  // them, and these lines pass there as they did in 1.1.2.
  const anywhere = process.platform === 'win32' ? []
    : ['grep -f "*.txt" a.txt', 'grep text *.txt', 'cat "$file"', 'grep -E "[ab]" a.txt > "$file"'];
  for (const line of [...anywhere, 'find src -name "*.js" -delete', 'rg -g "*.ts" x ~/.lazyel/bench/selftest']) {
    assert.notEqual(shell(line, '계속').decision, 'allow', line);
  }
});

test('a settled folder gets no more than an opened workspace does', (t) => {
  const { box, shell, pre } = mentionedRun(t);
  const ws = box.workspace;
  start(box);
  assert.equal(shell(`cd ${ws} && rm -rf ~`).decision, 'deny');
  assert.equal(shell(`cd ${ws} && echo x > .lazyel/open.json`).decision, 'deny');
  assert.equal(shell(`cd ${ws} && cat .env`).decision, 'deny', 'protected read');
  assert.equal(shell(`cd ${ws} && echo x > "${join(box.home, 'config.json')}"`).decision, 'deny');
  // Only the mention says where a bare line runs: a recursive delete of a relative path is shown to a person.
  assert.equal(shell('rm -rf build', `@[${ws}] 진행해라`).decision, 'force_ask');
  assert.equal(shell(`cd ${ws} && rm -rf build`).decision, 'allow');

  const edit = (Path, input) => pre('edit_file', { Path, Target: 'before', Replacement: 'after' }, input);
  assert.equal(edit(join(ws, 'src/report.js'), '진행해라').decision, 'allow', 'absolute path in the run folder');
  assert.equal(edit('src/report.js').decision, 'allow', 'relative path, folder mentioned');
  assert.equal(edit(join(ws, '.lazyel/open.json')).decision, 'deny');
  assert.equal(edit(join(box.home, 'config.json')).decision, 'deny');
  assert.equal(edit(join(ws, '.github/ci.yml'), '진행해라').decision, 'allow', 'a dot folder is a folder');
  assert.equal(edit(join(ws, '.env'), '진행해라').decision, 'deny', 'protected name');
  symlinkSync(box.dir, join(ws, 'out'), 'dir');
  assert.equal(edit(join(ws, 'out/x.js'), '진행해라').decision, 'deny', 'a link that leaves the run folder');
  assert.equal(edit('../outside.js').decision, 'deny', 'a relative path that leaves the mentioned folder');
});

test('a file URL matches a native path for both searches and commands with output', t => {
  const { box } = mentionedRun(t);
  const call = (CommandLine, cwd = pathToFileURL(box.workspace).href) => handle('PreToolUse', {
    cwd, conversationId: 'c-1', lastUserInput: '어디야?',
    toolCall: { name: 'run_command', args: { CommandLine } },
  }, { LAZYEL_HOME: box.home });
  for (const line of ['rg test', 'rg -n "본문" src', 'git log -1', 'git ls-files']) {
    assert.equal(call(line).decision, 'allow', line);
  }
  for (const line of ['rg --pre tool test', 'rg test > out', 'git log -1 --output=out', 'git ls-files > out']) {
    assert.equal(call(line).decision, call(line, box.workspace).decision, line);
  }
});

test('a relative path can lead through any open folder to protected records', t => {
  const { box } = mentionedRun(t);
  const other = join(box.dir, 'second'), hidden = join(box.home, 'bench', 'selftest');
  mkdirSync(other);
  mkdirSync(hidden, { recursive: true });
  writeFileSync(join(hidden, 'one.txt'), 'answer');
  symlinkSync(hidden, join(other, 'shortcut'), 'junction');
  const Path = 'shortcut/one.txt';
  for (const workspacePaths of [[box.workspace, other], [other, box.workspace]]) {
    const call = (name, args) => handle('PreToolUse', { workspacePaths, conversationId: 'c-1', toolCall: { name, args } }, { LAZYEL_HOME: box.home });
    for (const tool of ['read_file', 'grep_search']) assert.equal(call(tool, { Path }).decision, 'deny', tool);
    assert.equal(call('run_command', { CommandLine: 'cat ' + Path }).decision, 'deny');
    assert.equal(call('run_command', { CommandLine: 'cat ' + Path, Cwd: box.workspace }).decision, 'allow');
  }
});
