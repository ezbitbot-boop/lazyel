// The mask, the host's sandbox and the way back, one after another: a picture of the project holds real values and never a token.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { ROOT, containedBox, shell } from '../fixtures/kit.mjs';
import { calledLine } from '../lib/contained.mjs';
import { undoCommand } from '../lib/undo.mjs';

const CHANGES = `node -e "const fs = require('fs'); fs.rmSync('report.md'); fs.writeFileSync('people.csv', 'x')"`;
const CSV = '번호,연락처\r\n1,010-2345-6789\r\n2,010-2222-3333\r\n';

function place(t, mask = {}) {
  const box = containedBox(t), at = (name) => join(box.workspace, name);
  writeFileSync(join(box.home, 'config.json'), JSON.stringify({ lz: { sandbox: 'settings' }, mask: { mode: 'mask', ...mask } }));
  writeFileSync(at('people.csv'), CSV);
  const hook = (event, name, args, more = {}) => {
    const ran = spawnSync(process.execPath, [join(ROOT, 'scripts/hook.mjs'), event], { input: JSON.stringify({ ...box.input, toolCall: { name, args }, ...more }), env: box.env, encoding: 'utf8' });
    return JSON.parse(ran.stdout);
  };
  const before = (name, args) => hook('PreToolUse', name, args), after = (name, args, result = 'ok') => hook('PostToolUse', name, args, { result });
  const shown = after('read_file', { Path: at('people.csv') }, CSV).overwriteResult;
  const report = { Path: at('report.md'), Content: '\uFEFF# 연락처\r\n- [전화-1]\r\n- [전화-2] 끝' };
  const command = { CommandLine: CHANGES, Cwd: box.workspace };
  const run = (answer) => { assert.equal(answer.decision, 'allow', answer.reason); const line = calledLine(answer.overwrite.CommandLine); assert.equal(shell(line, { cwd: box.workspace }).status, 0); return line; };
  const files = () => Object.fromEntries(readdirSync(box.workspace).sort().map((name) => [name, readFileSync(at(name), 'base64')]));
  const ctx = (command) => ({ workspace: box.workspace, home: box.home, env: box.env, session: command ? { conversationId: 'c', rollbackApproval: { workspace: box.workspace, command } } : null });
  const undo = () => { const [id] = /^\S+/.exec(undoCommand(ctx())); return undoCommand(ctx(`undo ${id} --yes`), id, { yes: true }); };
  // Everything a picture holds, as text.
  const kept = () => readdirSync(join(box.home, 'undo'), { recursive: true }).filter((name) => /[\\/]objects[\\/]..[\\/]/.test(name)).map((name) => readFileSync(join(box.home, 'undo', name), 'utf8')).join('\n');
  return { ...box, at, before, after, shown, report, command, run, files, undo, kept };
}
const REAL = '\uFEFF# 연락처\r\n- 010-2345-6789\r\n- 010-2222-3333 끝';

test('write, values back, contained command, undo: byte for byte', (t) => {
  const box = place(t);
  assert.ok(!box.shown.includes('010-'));
  assert.deepEqual(box.before('write_file', box.report), { decision: 'allow' });
  writeFileSync(box.report.Path, box.report.Content);
  box.after('write_file', box.report);
  assert.equal(readFileSync(box.report.Path, 'utf8'), REAL);
  const files = box.files();
  box.run(box.before('run_command', box.command));
  assert.ok(!existsSync(box.report.Path));
  box.undo();
  assert.deepEqual(box.files(), files);
  assert.ok(!/\[전화-\d/.test(box.kept()));
});

test('a command of the same batch, before the hook behind the write: the values are in the file and in the picture', (t) => {
  const box = place(t);
  box.before('write_file', box.report);
  writeFileSync(box.report.Path, box.report.Content);
  const answer = box.before('run_command', box.command);
  assert.equal(readFileSync(box.report.Path, 'utf8'), REAL);
  // The late hook finds its work done.
  assert.deepEqual(box.after('write_file', box.report), {});
  const files = box.files();
  box.run(answer);
  box.undo();
  assert.deepEqual(box.files(), files);
  assert.equal(readFileSync(box.report.Path, 'utf8'), REAL);
  assert.ok(!/\[전화-\d/.test(box.kept()));
});

test('a command of the same batch, before the write itself: undo goes back to what was there', (t) => {
  const box = place(t);
  writeFileSync(box.report.Path, '전의 글 [전화-1]은 원래 글자다\n');
  const files = box.files();
  box.before('write_file', box.report);
  const answer = box.before('run_command', box.command);
  assert.equal(readFileSync(box.report.Path, 'utf8'), '전의 글 [전화-1]은 원래 글자다\n', 'not this write\'s');
  writeFileSync(box.report.Path, box.report.Content);
  box.after('write_file', box.report);
  assert.equal(readFileSync(box.report.Path, 'utf8'), REAL);
  box.run(answer);
  box.undo();
  assert.deepEqual(box.files(), files);
});

test('the hook behind the write never comes: the next command and Stop put the values back, and a token that is the file\'s own stays', (t) => {
  const box = place(t), own = { Path: box.at('guide.md'), Content: '[원문-1]처럼 적는다. 번호는 [전화-1]' };
  box.after('read_file', { Path: box.at('x.md') }, '설명: [전화-1]처럼 적는다');
  box.before('write_file', own);
  writeFileSync(own.Path, own.Content);
  box.before('run_command', { CommandLine: 'ls', Cwd: box.workspace });
  const right = '[전화-1]처럼 적는다. 번호는 010-2345-6789';
  assert.equal(readFileSync(own.Path, 'utf8'), right);
  box.after('write_file', own);
  assert.equal(readFileSync(own.Path, 'utf8'), right, 'not done twice');
  box.before('write_file', box.report);
  writeFileSync(box.report.Path, box.report.Content);
  spawnSync(process.execPath, [join(ROOT, 'scripts/hook.mjs'), 'Stop'], { input: JSON.stringify({ ...box.input, terminationReason: 'NO_TOOL_CALL' }), env: box.env });
  assert.equal(readFileSync(box.report.Path, 'utf8'), REAL);
});

test('a file left half written is no picture: the command is asked about', (t) => {
  const box = place(t);
  box.before('write_file', box.report);
  writeFileSync(box.report.Path, '- [전화-1]');
  const answer = box.before('run_command', box.command);
  assert.equal(answer.decision, 'ask');
  const lines = answer.reason.split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[1], /가린 표가 아직 남아 있다.*사본을 만들지 못했어요/);
  assert.match(lines[2], /거절/);
  assert.doesNotMatch(answer.reason, /010-|\[전화-|\/lz undo/);
});

test('with overwrite the line gets its values first and the sandbox check around it', (t) => {
  const box = place(t, { restore: 'overwrite' });
  const line = (phone) => `python3 -c "print(open('people.csv').read().count('${phone}'))"`;
  const answer = box.before('run_command', { CommandLine: line('[전화-1]'), Cwd: box.workspace });
  assert.match(answer.overwrite.CommandLine, /outside-sandbox/);
  assert.equal(calledLine(answer.overwrite.CommandLine), line('010-2345-6789'));
});

test('the list and the differences of undo are masked for the agent, and real in a person\'s own terminal', (t) => {
  const box = place(t), secret = box.at('한가람.md');
  writeFileSync(join(box.home, 'mask-words.txt'), '이름: 한가람\n');
  writeFileSync(secret, '전화 010-2345-6789\n');
  box.before('run_command', box.command);
  rmSync(secret);
  const cli = (args, env = {}) => spawnSync(process.execPath, [join(ROOT, 'bin/lazyel'), 'undo', ...args], { cwd: box.workspace, env: { ...box.env, ANTIGRAVITY_AGENT: '', ANTIGRAVITY_CONVERSATION_ID: '', ANTIGRAVITY_ROOT_CONVERSATION_ID: '', ...env }, encoding: 'utf8' }).stdout;
  const agent = { ANTIGRAVITY_AGENT: '1', ANTIGRAVITY_CONVERSATION_ID: box.input.conversationId };
  const mine = cli([]), id = /^\S+/.exec(mine)[0];
  assert.match(mine, /한가람\.md/);
  assert.match(cli([id, '--show', '한가람.md']), /010-2345-6789/);
  const list = cli([], agent), shown = cli([id, '--show', '한가람.md'], agent);
  assert.match(list, /\[이름-1\]\.md/);
  assert.match(shown, /\[전화-1\]/);
  assert.ok(!/한가람|010-/.test(list + shown + cli([], { ANTIGRAVITY_AGENT: '1' })));
});

test('what could not be kept is named with its tokens as well, in the question and in the list', (t) => {
  const box = place(t), big = box.at('한가람.bin');
  writeFileSync(join(box.home, 'mask-words.txt'), '이름: 한가람\n');
  // Above what a hook reads itself: left to the background, and named meanwhile.
  writeFileSync(big, Buffer.alloc(33 * 1024 * 1024, 'x'));
  const asked = box.before('run_command', box.command);
  rmSync(big);
  const list = spawnSync(process.execPath, [join(ROOT, 'bin/lazyel'), 'undo'], { cwd: box.workspace, env: { ...box.env, ANTIGRAVITY_AGENT: '1', ANTIGRAVITY_CONVERSATION_ID: box.input.conversationId }, encoding: 'utf8' }).stdout;
  assert.equal(asked.decision, 'ask');
  assert.match(asked.reason + list, /\[이름-1\]\.bin/);
  assert.doesNotMatch(asked.reason + list, /한가람|010-/);
});
