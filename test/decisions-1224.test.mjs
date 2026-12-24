// What was decided on 12-24 (docs/REVIEW-1222.md): permissions, exit codes, names of secret files, and
// the two notices a Stop may give.
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { NEON, context, sandbox } from '../fixtures/kit.mjs';
import { main } from '../lib/cli.mjs';
import { handle, noteConversation } from '../lib/hooks.mjs';
import { mentionsPath } from '../lib/match.mjs';
import { checkRun, listTree, openRun, reportRun, writeBrief } from '../lib/run.mjs';

const POSIX_ONLY = { skip: process.platform === 'win32' && 'Windows files have no permission bits' };

test('a chmod after the check is a change, and the report names the file', POSIX_ONLY, (t) => {
  const box = sandbox(t), file = join(box.workspace, 'run.sh');
  writeFileSync(file, 'echo hi\n');
  chmodSync(file, 0o644);
  const plain = listTree(box.workspace);
  assert.doesNotMatch(plain.text, /mode/, 'an ordinary file is its content alone');
  const ctx = context(box, { model: NEON, realTree: true, exec: () => ({ exit: 0, output: 'ok\n', signal: null, timedOut: false, error: null, ms: 1 }) });
  openRun(ctx, { task: 'run.sh를 고쳐 줘' });
  writeBrief(ctx, { goal: '돈다', done: [{ cmd: 'sh run.sh', expect: 0 }], scope: 'run.sh' });
  assert.equal(checkRun(ctx).run.state, 'verified');
  chmodSync(file, 0o755);
  assert.notEqual(listTree(box.workspace).hash, plain.hash);
  const stale = reportRun(ctx);
  assert.equal(stale.status, 'stale');
  assert.deepEqual(stale.changed, ['run.sh']);
  chmodSync(file, 0o644);
  assert.equal(listTree(box.workspace).hash, plain.hash);
});

test('a run closed as 실패 exits with 1, in text and in JSON', async (t) => {
  for (const args of [[], ['--json']]) {
    const box = sandbox(t);
    writeFileSync(join(box.workspace, 'check.mjs'), 'process.exit(1);\n');
    let out = '';
    const cli = (...argv) => main(argv, { cwd: box.workspace, env: { LAZYEL_HOME: box.home, PATH: process.env.PATH }, stdout: { write(s) { out += s; } }, stderr: { write() {} } });
    const ctx = context(box, { model: NEON, exec: () => ({ exit: 1, output: 'no\n', signal: null, timedOut: false, error: null, ms: 1 }) });
    openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
    writeBrief(ctx, { goal: 'check.mjs가 통과한다', done: [{ cmd: 'node check.mjs', expect: 0 }], scope: 'check.mjs' });
    checkRun(ctx);
    assert.equal(await cli('report', ...args), 1, out);
    assert.match(out, /실패/);
  }
});

test('a file named for a secret is protected; code and pages about one are not', () => {
  const PATHS = ['name:비밀번호', 'name:api_key', 'name:password', 'name:passwords'];
  const held = (path) => PATHS.some((name) => mentionsPath(path, name));
  for (const path of ['/w/비밀번호.txt', '/w/메모/비밀번호 목록.xlsx', '/w/API_KEY', 'C:\\w\\api-key.txt', '/w/passwords.csv', `/w/${'비밀번호'.normalize('NFD')}.txt`]) assert.equal(held(path), true, path);
  for (const path of ['/w/src/password.ts', '/w/locales/ko/password.json', '/w/docs/password-reset.md', '/w/비밀번호찾기.txt', '/w/api_key/index.mjs', '/w/ApiKeyForm.tsx']) assert.equal(held(path), false, path);
});

test('during a run a secret file is not read unasked, and naming a key is no read', (t) => {
  const box = sandbox(t);
  for (const file of ['비밀번호.txt', 'notes.txt']) writeFileSync(join(box.workspace, file), 'x\n');
  const ctx = context(box, { model: NEON });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  const run = (CommandLine) => handle('PreToolUse', { cwd: box.workspace, workspacePaths: [box.workspace], conversationId: 'c-1', modelName: NEON, toolCall: { name: 'run_command', args: { CommandLine, Cwd: box.workspace } } }, { LAZYEL_HOME: box.home }).decision;
  assert.equal(run('cat notes.txt'), 'allow');
  assert.equal(run('cat 비밀번호.txt'), 'deny');
  assert.equal(run('gh secret list API_KEY'), 'allow');
  writeFileSync(join(box.workspace, 'API_KEY'), 'x\n');
  assert.equal(run('cat API_KEY'), 'deny');
});

test('the notice of an open run does not use up the one of a wrong report', (t) => {
  const box = sandbox(t), id = 'ca98b432-642b-4fc3-a07b-04d594764e2a';
  const env = { HOME: box.dir, USERPROFILE: box.dir, LAZYEL_HOME: box.home };
  const base = { cwd: box.workspace, workspacePaths: [box.workspace], conversationId: id, modelName: NEON };
  const ctx = context(box, { model: NEON });
  ctx.session.conversationId = id;
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  const stop = () => handle('Stop', { ...base, terminationReason: 'NO_TOOL_CALL' }, env);
  assert.match(stop().reason, /lazyel finish/);
  assert.deepEqual(stop(), {});
  const csv = 'id,amount\n1,120000\n', report = '- 1번 이체는 990,000원이다 [fact src=E1 key=id:1 field=amount value=990000]\n';
  const path = join(box.workspace, 'report.md');
  const write = { name: 'write_to_file', args: { TargetFile: path, CodeContent: report, Overwrite: true } };
  const call = { ...base, hookEventName: 'PreToolUse', toolCall: write };
  noteConversation(call, env, handle('PreToolUse', call, env));
  writeFileSync(path, report);
  const logs = join(box.dir, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs');
  mkdirSync(logs, { recursive: true });
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: 'a.csv를 조사해 보고서를 써 줘' },
    { step_index: 2, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'view_file', args: { AbsolutePath: join(box.workspace, 'a.csv') } }] }, { step_index: 3, type: 'GENERIC', status: 'DONE', content: csv },
    { step_index: 4, type: 'PLANNER_RESPONSE', tool_calls: [write] }, { step_index: 5, type: 'GENERIC', status: 'DONE', content: '' },
    { step_index: 6, type: 'PLANNER_RESPONSE', content: '보고서를 report.md에 썼습니다.' }];
  writeFileSync(join(logs, 'transcript.jsonl'), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  const told = stop();
  assert.equal(told.decision, 'continue');
  assert.match(told.reason, /report\.md/);
  assert.doesNotMatch(told.reason, /lazyel finish/);
  assert.deepEqual(stop(), {}, 'each once');
});
