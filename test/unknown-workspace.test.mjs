// agy conversation ddc70960 (2026-12-12): the user @-mentioned a folder without opening it as a
// workspace and typed /lz. PreToolUse then carries no `cwd` and no `workspacePaths`, and
// run_command has no `Cwd` argument: the model writes `cd <folder> && …`. The run opened, and every
// later command was refused with "작업 폴더를 모른다" — a run that could neither work nor finish.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { handle } from '../lib/hooks.mjs';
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
