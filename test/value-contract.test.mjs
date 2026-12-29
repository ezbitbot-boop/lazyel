// Value contract (lazyel contract, docs/value-contract.md). The seal, one-correction and receipt
// cases are lean Lazyel 2.0's test/lean.test.mjs, run through this core's hook and CLI.

import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { handle } from '../lib/hooks.mjs';
import { checkRun, findOpen, openRun, reportRun, writeBrief } from '../lib/run.mjs';
import { digest } from '../lib/value-contract/inputs.mjs';
import { contractStatus, correction } from '../lib/value-contract/session.mjs';
import { FIXTURES, NEON, ROOT, context, sandbox } from '../fixtures/kit.mjs';

const normal = { terminationReason: 'NO_TOOL_CALL', fullyIdle: true };
const output = 'report.json';
const pointer = '/claims/a~1b~0/0';
const task = 'case';
const OFF = '검사 안 함';
const SEALED = '라젤: 계약에 등록된 JSON 값만 원본에서 재계산합니다.';
const lastLine = (body) => body.injectSteps?.[0].systemMessage.systemMessage.split('\n').at(-1);

function kit(t) {
  const box = sandbox(t);
  const root = box.workspace;
  const work = join(root, task);
  const home = join(box.dir, 'receipts');
  const addons = join(box.dir, 'addons');
  mkdirSync(work);
  mkdirSync(home);
  mkdirSync(addons);
  const write = (path, data) => writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data));
  const put = (name, data) => write(join(work, name), data);
  const spec = join(box.dir, 'spec.json');
  const csv = 'status,note\r\nyes,"two\r\nlines"\r\nno,last\r\n';
  const guide = 'Use the status in the final logical record to answer report.json.';
  put('input.csv', csv);
  put('guide.md', guide);
  const manifest = { version: 1, runId: 'a'.repeat(32), synthetic: true, batch: [{ dir: task, spec: {
    kind: 'hard-v2', outputs: [output, 'report.md'], sources: { 'input.csv': digest(csv), 'guide.md': digest(guide) },
    proof: { [output]: { [pointer]: ['label', ['eq', ['cell', 'input.csv', 4, 'status'], 'yes']] } },
    enums: { [output]: { [pointer]: ['yes', 'no', 'unknown'] } },
  } }] };
  write(spec, manifest);
  const submit = (value) => put(output, { claims: { 'a/b~': [value] }, unregistered: 'not certified' });
  const baseEnv = { ...process.env, LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: addons, LAZYEL_CHECK: '' };
  delete baseEnv.LAZYEL_SPEC;
  delete baseEnv.LAZYEL_RECEIPTS;
  const run = (args, options = {}) => {
    const p = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 10000, cwd: root, ...options, env: { ...baseEnv, ...options.env } });
    assert.ifError(p.error);
    return p;
  };
  const cli = (...args) => {
    const p = run([join(ROOT, 'bin', 'lazyel'), 'contract', ...args]);
    return { status: p.status, out: p.stdout };
  };
  const checkJson = (...flags) => {
    const p = cli('check', root, '--spec', spec, '--json', ...flags);
    return { status: p.status, body: JSON.parse(p.out) };
  };
  const contractEnv = { LAZYEL_SPEC: spec, LAZYEL_RECEIPTS: home };
  const event = (phase, extra = {}, env = contractEnv, id = 'one') => {
    const p = run([join(ROOT, 'scripts', 'hook.mjs'), phase], {
      env,
      input: JSON.stringify({ hookEventName: phase, cwd: root, conversationId: id, ...(phase === 'Stop' ? normal : {}), ...extra }),
    });
    return { status: p.status, body: JSON.parse(p.stdout) };
  };
  const receipt = (dir = home) => {
    const receipts = readdirSync(dir).filter((file) => file.endsWith('.json'));
    assert.equal(receipts.length, 1);
    return JSON.parse(readFileSync(join(dir, receipts[0]), 'utf8')).receipt;
  };
  return { box, root, work, home, spec, manifest, put, submit, write, cli, checkJson, event, receipt, contractEnv, baseEnv };
}

test('value evidence comes from sealed physical CSV lines; structure is separate', (t) => {
  const f = kit(t);
  f.submit('no');
  const first = f.checkJson();
  assert.equal(first.status, 2, 'missing prose is structural, not a wrong value');
  assert.deepEqual(first.body.mismatches, []);
  const [field] = first.body.tasks[0].value.fields;
  assert.deepEqual(field, { file: output, pointer, status: '확인', refs: [{ file: 'input.csv', line: 4, field: 'status' }] });
  f.put('report.md', 'Unverified prose is not compared.');
  assert.equal(f.checkJson().status, 0);
  f.submit('outside-enum');
  const wrong = f.checkJson();
  assert.equal(wrong.status, 1);
  assert.equal(wrong.body.tasks[0].structure.issues[0].issue, 'enum_mismatch');
  assert.deepEqual(wrong.body.mismatches, [{ file: `${task}/${output}`, pointer }]);
  const text = f.cli('check', f.root, '--spec', f.spec);
  assert.equal(text.status, 1);
  assert.match(text.out, new RegExp(`^불일치 case/report\\.json ${pointer.replaceAll('~', '\\~')}$`, 'm'));
  assert.match(text.out, /^결과: 불일치 \(포인터 1개\)$/m);
  assert.doesNotMatch(text.out, /"no"|\bno\b/, 'the recomputed value is never shown');
  f.put(output, '{"claims":{},"claims":{}}');
  assert.deepEqual(f.checkJson().body.mismatches, []);
  assert.equal(f.checkJson().body.tasks[0].structure.issues[0].issue, 'output_unreadable_or_malformed');
  f.put(output, { claims: { 'a/b~': [] } });
  assert.equal(f.checkJson().body.tasks[0].value.fields[0].status, OFF);
  f.put(output, '{"claims":{"a/b~":["yes"]},"traceId":9007199254740993}');
  assert.equal(f.checkJson().status, 1, 'unregistered precision loss cannot hide a registered wrong value');
  f.put(output, '{"claims":{"a/b~":[9007199254740993]}}');
  assert.equal(f.checkJson().body.tasks[0].value.fields[0].status, OFF);
});

test('an unreadable Stop receipt does not erase its conversation seal from status', (t) => {
  const f = kit(t);
  assert.equal(f.cli('use', f.spec).status, 0);
  for (const id of ['finished', 'damaged', 'waiting']) f.event('SessionStart', {}, {}, id);
  f.submit('no');
  f.put('report.md', 'done');
  for (const id of ['finished', 'damaged']) f.event('Stop', {}, {}, id);
  const receipts = join(f.box.home, 'contract', 'receipts');
  f.write(join(receipts, `${digest(JSON.stringify([f.root, 'damaged']))}.json`), '{"receipt":');
  const { sealed } = JSON.parse(f.cli('status', '--json').out);
  assert.deepEqual(sealed.map(s => s.status).sort(), [null, OFF, '확인'].sort());
  assert.match(sealed.find(s => s.status === OFF).note, /확인 기록/);
});

test('contract status shows the latest receipt when another conversation has only sealed', (t) => {
  const f = kit(t);
  assert.equal(f.cli('use', f.spec).status, 0);
  for (const id of ['finished', 'waiting']) f.event('SessionStart', {}, {}, id);
  f.submit('no');
  f.put('report.md', 'done');
  f.event('Stop', {}, {}, 'finished');
  assert.match(f.cli('status').out, /봉인된 대화: 2개\. 최근 확인 기록: 확인/);
});

test('Stop permits one value correction, keeps the final state outside and ignores other domains', (t) => {
  const f = kit(t);
  const started = f.event('SessionStart');
  assert.equal(started.status, 0);
  assert.equal(lastLine(started.body), SEALED);
  f.put(output, 'invalid JSON');
  assert.deepEqual(f.event('Stop').body, {});
  assert.equal(f.receipt().tasks[0].structure.status, '불일치');
  f.submit('yes');
  assert.deepEqual(f.event('Stop', { rootConversationId: 'parent' }).body, {}, 'a subagent turn is not the sealed conversation');
  assert.deepEqual(f.event('Stop', { terminationReason: 'USER_CANCELED' }).body, {});
  assert.deepEqual(f.receipt().s4, { status: '비정상 종료', reason: 'USER_CANCELED' });
  assert.deepEqual(f.event('Stop', { fullyIdle: false }).body, {});
  const response = f.event('Stop').body;
  assert.equal(response.decision, 'continue');
  assert.deepEqual(JSON.parse(response.reason.split(': ')[1]), [{ file: `${task}/${output}`, pointer }]);
  f.submit('unknown');
  assert.deepEqual(f.event('Stop').body, {}, 'never a second correction');
  assert.deepEqual(f.receipt().mismatches, [{ file: `${task}/${output}`, pointer }]);
  f.submit('no');
  f.put('report.md', 'done');
  assert.deepEqual(f.event('Stop').body, {});
  assert.equal(f.receipt().status, '확인');
  assert.deepEqual(readdirSync(f.root), [task]);
  assert.deepEqual(readdirSync(f.work).sort(), ['guide.md', 'input.csv', output, 'report.md']);
});

test('overlapping normal Stops share one correction budget', async (t) => {
  const f = kit(t);
  f.event('SessionStart');
  f.submit('yes');
  const stop = () => new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [join(ROOT, 'scripts', 'hook.mjs'), 'Stop'], {
      timeout: 10000, env: { ...f.baseEnv, ...f.contractEnv },
    }, (error, stdout) => (error ? reject(error) : resolve(JSON.parse(stdout))));
    child.stdin.end(JSON.stringify({ hookEventName: 'Stop', cwd: f.root, conversationId: 'one', ...normal }));
  });
  const decisions = await Promise.all([stop(), stop()]);
  assert.equal(decisions.filter((item) => item.decision === 'continue').length, 1);
  f.submit('no');
  f.put('report.md', 'done');
  assert.deepEqual(f.event('Stop').body, {});
  assert.equal(f.receipt().status, '확인');
});

test('missing, internal and replaced contracts never confirm or request corrections', (t) => {
  const f = kit(t);
  const internal = join(f.root, 'manifest.json');
  copyFileSync(f.spec, internal);
  const alias = join(f.box.dir, 'alias.json');
  const specs = [[], ['--spec', internal]];
  // Unprivileged Windows accounts cannot create file symlinks (EPERM).
  try {
    symlinkSync(internal, alias);
    specs.push(['--spec', alias]);
  } catch (error) {
    if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
    t.diagnostic('symlink alias skipped: Windows EPERM');
  }
  for (const flags of specs) {
    const result = f.cli('check', f.root, ...flags);
    assert.equal(result.status, 2);
    assert.match(result.out, /검사 안 함/);
  }
  assert.equal(lastLine(f.event('SessionStart', {}, { ...f.contractEnv, LAZYEL_SPEC: internal }).body), `값 계약: ${OFF}`);
  assert.equal(lastLine(f.event('SessionStart', {}, { ...f.contractEnv, LAZYEL_RECEIPTS: f.work }).body), `값 계약: ${OFF}`);
  f.event('SessionStart');
  f.submit('yes');
  f.write(f.spec, JSON.stringify(f.manifest, null, 2));
  assert.deepEqual(f.event('Stop').body, {});
  assert.deepEqual(f.receipt(), { status: OFF });
  const late = f.event('SessionStart', {}, f.contractEnv, 'unsealed');
  assert.equal(lastLine(late.body), `값 계약: ${OFF}`, 'outputs already there: nothing is sealed');
});

test('contract status only promises a seal when the receipt directory is usable', t => {
  const f = kit(t);
  const status = env => contractStatus({ env, home: f.box.home, workspace: f.root });
  const missing = join(f.box.dir, 'missing');
  for (const receipts of [f.work, missing, f.spec, 'relative', undefined]) {
    const env = { LAZYEL_SPEC: f.spec, LAZYEL_RECEIPTS: receipts };
    const result = status(env);
    assert.equal(result.sealReady, false, result.seal);
    assert.match(result.receiptsWarning, /확인 기록/);
  }
  assert.equal(existsSync(missing), false);
  assert.equal(status(f.contractEnv).sealReady, true);
  assert.equal(f.cli('use', f.spec).status, 0);
  const recorded = status(f.baseEnv);
  assert.equal(recorded.sealReady, true);
  assert.equal(existsSync(recorded.receipts), false, 'status must not create a directory');
  assert.equal(lastLine(f.event('SessionStart', {}, f.baseEnv).body), SEALED);
});

test('changed originals never trigger a value correction', (t) => {
  const f = kit(t);
  f.event('SessionStart');
  f.submit('yes');
  f.put('input.csv', 'status,note\nyes,modified\n');
  assert.deepEqual(f.event('Stop').body, {});
  assert.equal(f.receipt().tasks[0].value.status, OFF);
  assert.deepEqual(f.receipt().tasks[0].structure.sources, [{ file: 'input.csv', issue: 'source_missing_or_changed' }]);
});

test('task spelling follows the filesystem but a linked task is still unavailable', t => {
  const f = kit(t);
  f.put('report.md', '합성 보고');
  f.submit('no');
  const actual = '봄자료'.normalize('NFD');
  renameSync(f.work, join(f.root, actual));
  for (const [onDisk, requested] of [[actual, '봄자료'], ['Case', 'case']]) {
    if (onDisk !== actual) renameSync(join(f.root, actual), join(f.root, onDisk));
    f.manifest.batch[0].dir = requested;
    f.write(f.spec, f.manifest);
    assert.equal(f.checkJson().status, existsSync(join(f.root, requested)) ? 0 : 2);
  }
  symlinkSync(join(f.root, 'Case'), join(f.root, 'alias'), 'junction');
  f.manifest.batch[0].dir = 'alias';
  f.write(f.spec, f.manifest);
  assert.equal(f.checkJson().body.tasks[0].value.issue, 'task_unavailable');
});

test('a literal replacement character in a valid UTF-8 note does not invalidate its row', t => {
  const f = kit(t), csv = 'status,note\nyes,one\nyes,two\nno,\uFFFD\n';
  f.put('input.csv', csv);
  f.manifest.batch[0].spec.sources['input.csv'] = digest(csv);
  f.write(f.spec, f.manifest);
  f.put('report.md', '합성 보고');
  f.submit('no');
  assert.equal(f.checkJson().status, 0);
  f.submit('yes');
  assert.equal(f.checkJson().status, 1);
});

test('undecodable CSV in another task does not erase a proven mismatch', t => {
  const f = kit(t);
  f.submit('yes');
  const sibling = join(f.root, 'other');
  cpSync(f.work, sibling, { recursive: true });
  const csv = Buffer.from([0xff]);
  writeFileSync(join(sibling, 'input.csv'), csv);
  const { spec } = f.manifest.batch[0];
  f.manifest.batch.push({ dir: 'other', spec: { ...spec, sources: { ...spec.sources, 'input.csv': digest(csv) } } });
  f.write(f.spec, f.manifest);
  const result = f.checkJson();
  assert.equal(result.status, 1);
  assert.deepEqual(result.body.mismatches, [{ file: `case/${output}`, pointer }]);
  assert.equal(result.body.tasks[1].value.issue, 'source_unavailable');
});

test('a contradictory formula/enum in any task prevents the CLI from grading the batch', (t) => {
  const f = kit(t);
  f.submit('yes');
  const sibling = join(f.root, 'other');
  mkdirSync(sibling);
  for (const file of ['input.csv', 'guide.md', output]) copyFileSync(join(f.work, file), join(sibling, file));
  const { spec } = f.manifest.batch[0];
  f.manifest.batch.push({ dir: 'other', spec: { ...spec, enums: { [output]: { [pointer]: ['yes'] } } } });
  f.write(f.spec, f.manifest);
  const result = f.checkJson();
  assert.equal(result.status, 2);
  assert.deepEqual(result.body, { status: OFF });
  rmSync(join(sibling, 'input.csv'));
  f.manifest.batch[1].spec = { ...spec, enums: undefined, proof: { 'not-an-output.json': spec.proof[output] } };
  f.write(f.spec, f.manifest);
  const missing = f.cli('check', f.root, '--spec', f.spec);
  assert.equal(missing.status, 2, 'missing sources cannot hide a malformed proof declaration');
  assert.match(missing.out, /검사 안 함/);
});

// Native AGY tool names and OMP names: the verdict depends only on sealed files.
const toolNames = {
  agy: ['read_file', 'run_command', 'run_workflow', 'write_file', 'edit_file', 'invoke_subagent', 'replace_file_content', 'write_to_file', 'view_file'],
  omp: ['read', 'bash', 'eval', 'todo', 'write', 'edit', 'task', 'web_search', 'grep', 'glob'],
};
test('verdicts ignore tool names: native AGY and OMP payloads decide identically', (t) => {
  const verdicts = Object.values(toolNames).map((names) => {
    const f = kit(t);
    const calls = names.map((name) => ({ toolName: name, name, args: { path: f.spec, command: `rm ${f.spec}` } }));
    const extra = { toolCalls: calls, toolName: names[0] };
    const seen = [lastLine(f.event('SessionStart', extra).body)];
    f.submit('yes');
    seen.push(f.event('Stop', extra).body);
    f.submit('no');
    f.put('report.md', 'done');
    seen.push(f.event('Stop', extra).body, f.receipt().status);
    return seen;
  });
  assert.equal(verdicts[0][1].decision, 'continue');
  assert.deepEqual(verdicts[0], verdicts[1]);
});

test('written state is 0600 on POSIX and never holds the raw conversation id', (t) => {
  const f = kit(t);
  const id = 'conv-RAW-7f3c-secret';
  f.event('SessionStart', { lastUserInput: 'private prompt text' }, f.contractEnv, id);
  f.submit('yes');
  f.event('Stop', { lastUserInput: 'private prompt text' }, f.contractEnv, id);
  const files = readdirSync(f.home);
  assert.deepEqual(files.map((file) => file.replace(/^[a-f0-9]{64}/u, '')).sort(), ['.corrected', '.json', '.seal']);
  for (const file of files) {
    const path = join(f.home, file);
    const text = readFileSync(path, 'utf8');
    assert.ok(!file.includes(id) && !text.includes(id) && !text.includes('private prompt'), file);
    if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600, file);
  }
});

test('without a contract nothing is sealed, said or blocked', (t) => {
  const f = kit(t);
  const none = f.baseEnv;
  const started = f.event('SessionStart', {}, none);
  assert.doesNotMatch(started.body.injectSteps[0].systemMessage.systemMessage, /값 계약|라젤:/);
  f.submit('yes');
  assert.deepEqual(f.event('Stop', {}, none).body, {});
  assert.equal(existsSync(join(f.box.home, 'contract')), false);
  const status = f.cli('status');
  assert.equal(status.status, 0);
  assert.match(status.out, /^값 계약: 검사 안 함 — 이 폴더에 고른 값 계약이 없다$/m);
  const doctor = spawnSync(process.execPath, [join(ROOT, 'bin', 'lazyel'), 'doctor', '--json'], { cwd: f.root, encoding: 'utf8', env: f.baseEnv });
  const check = JSON.parse(doctor.stdout).checks.find((item) => item.id === 'contract');
  assert.equal(check.level, 'NOTE');
  assert.match(check.message, /값 계약 없음/);
});

test('lazyel contract use: chosen in the Lazyel home, no relaunch, then status, doctor and clear', (t) => {
  const f = kit(t);
  const none = f.baseEnv;
  assert.equal(f.cli('use', join(f.box.dir, 'nope.json')).status, 2);
  const chosen = f.cli('use', f.spec);
  assert.equal(chosen.status, 0, chosen.out);
  assert.match(chosen.out, /새 대화의 SessionStart/);
  assert.equal(lastLine(f.event('SessionStart', {}, none).body), SEALED);
  const receipts = join(f.box.home, 'contract', 'receipts');
  f.submit('yes');
  assert.equal(f.event('Stop', {}, none).body.decision, 'continue');
  assert.deepEqual(f.event('Stop', {}, none).body, {});
  f.submit('no');
  f.put('report.md', 'done');
  assert.deepEqual(f.event('Stop', {}, none).body, {});
  assert.equal(f.receipt(receipts).status, '확인');
  const status = JSON.parse(f.cli('status', '--json').out);
  assert.equal(status.source, 'recorded');
  assert.equal(status.sealReady, false, 'outputs exist now');
  assert.deepEqual(status.sealed.map((item) => [item.status, item.correctionUsed]), [['확인', true]]);
  assert.equal(f.cli('check', f.root).status, 0, 'check finds the recorded contract');
  const doctor = spawnSync(process.execPath, [join(ROOT, 'bin', 'lazyel'), 'doctor', '--json'], { cwd: f.root, encoding: 'utf8', env: none });
  assert.equal(JSON.parse(doctor.stdout).checks.find((item) => item.id === 'contract').level, 'WARN');
  // The environment pair the lean plugin read still wins.
  const env = spawnSync(process.execPath, [join(ROOT, 'bin', 'lazyel'), 'contract', 'status', '--json'], { cwd: f.root, encoding: 'utf8', env: { ...none, ...f.contractEnv } });
  assert.equal(JSON.parse(env.stdout).source, 'env');
  assert.equal(f.cli('clear').status, 0);
  assert.doesNotMatch(f.event('SessionStart', {}, none, 'two').body.injectSteps[0].systemMessage.systemMessage, /값 계약|라젤:/);
  // Inside a done check the choice does not move.
  const inCheck = spawnSync(process.execPath, [join(ROOT, 'bin', 'lazyel'), 'contract', 'use', f.spec], { cwd: f.root, encoding: 'utf8', env: { ...none, LAZYEL_CHECK: '1' } });
  assert.equal(inCheck.status, 2);
});

test('clearing the recorded contract does not claim the environment contract is off', t => {
  const f = kit(t);
  assert.equal(f.cli('use', f.spec).status, 0);
  const env = { ...f.baseEnv, ...f.contractEnv };
  for (const expected of [/지웠다/, /없다/]) {
    const cleared = spawnSync(process.execPath, [join(ROOT, 'bin', 'lazyel'), 'contract', 'clear'], { cwd: f.root, env, encoding: 'utf8' });
    assert.equal(cleared.status, 0, cleared.stderr);
    assert.match(cleared.stdout, expected);
    assert.match(cleared.stdout, /환경변수/);
    assert.doesNotMatch(cleared.stdout, /이후 대화는 검사 안 함/);
  }
  assert.equal(JSON.parse(f.cli('status', '--json').out).source, null);
  assert.equal(lastLine(f.event('SessionStart', {}, env).body), SEALED);
});

test('a conversation without SessionStart is sealed by its first tool call, once, and the guard decides as before', (t) => {
  const f = kit(t);
  const env = { LAZYEL_HOME: f.box.home, ...f.contractEnv };
  const call = (id, name = 'view_file') => handle('PreToolUse', {
    hookEventName: 'PreToolUse', cwd: f.root, conversationId: id, toolCall: { name, args: { AbsolutePath: join(f.work, 'input.csv') } },
  }, env);
  assert.equal(call('late').decision, 'allow');
  assert.equal(readdirSync(f.home).filter((file) => file.endsWith('.seal')).length, 1);
  f.submit('yes');
  const stop = handle('Stop', { hookEventName: 'Stop', cwd: f.root, conversationId: 'late', ...normal }, env);
  assert.equal(stop.decision, 'continue');
  // Outputs already there at the first tool call: not sealed, tried once, never blocks.
  assert.equal(call('after').decision, 'allow');
  assert.equal(call('after').decision, 'allow');
  assert.equal(readdirSync(f.home).filter((file) => file.endsWith('.seal')).length, 1);
  assert.deepEqual(handle('Stop', { hookEventName: 'Stop', cwd: f.root, conversationId: 'after', ...normal }, env), {});
});

function paidRun(t) {
  const f = kit(t);
  cpSync(join(FIXTURES, 'value-contract', 'A', 'case'), f.work, { recursive: true });
  const chosen = f.cli('use', join(FIXTURES, 'value-contract', 'A', 'contract.json'));
  assert.equal(chosen.status, 0, chosen.out);
  const ctx = context(f.box, { model: NEON });
  const start = () => {
    openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
    writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'case/' });
  };
  start();
  const input = { cwd: f.root, workspacePaths: [f.root], conversationId: 'c-1', modelName: NEON };
  assert.equal(lastLine(handle('SessionStart', input, f.baseEnv)), SEALED);
  const stop = { hookEventName: 'Stop', ...input, ...normal };
  const wrong = () => f.put(output, { paid_count: 6, paid_amount: 231000, seoul_paid_qty: 7, refunded_amount: 43000 });
  const receipts = join(f.box.home, 'contract', 'receipts');
  const kept = () => JSON.parse(readFileSync(join(receipts, readdirSync(receipts).find(name => name.endsWith('.json'))), 'utf8'));
  return { f, ctx, start, stop, wrong, receipts, kept };
}

test('a competing Stop between correction and run nudge cannot split the only answer', (t) => {
  const { f, ctx, stop, wrong, kept } = paidRun(t);
  wrong();
  const hook = join(ROOT, 'scripts', 'hook.mjs');
  const second = join(f.box.dir, 'second.json');
  const input = JSON.stringify(stop);
  // The first process yields just after the real exclusive create. Run the
  // second hook to completion at that exact point, not after a guessed delay.
  const schedule = `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    import { execFileSync } from 'node:child_process';
    const write = fs.writeFileSync;
    fs.writeFileSync = (path, ...rest) => {
      write(path, ...rest);
      if (String(path).endsWith('.corrected')) {
        write(${JSON.stringify(second)}, execFileSync(process.execPath, [${JSON.stringify(hook)}, 'Stop'],
          { input: ${JSON.stringify(input)} }));
      }
    };
    syncBuiltinESMExports();`;
  const first = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(schedule)}`, hook, 'Stop'],
    { env: f.baseEnv, cwd: f.root, input, encoding: 'utf8', timeout: 20000 });
  assert.equal(first.status, 0, first.stderr);
  const answers = [JSON.parse(first.stdout), JSON.parse(readFileSync(second, 'utf8'))];
  const sent = answers.filter(a => a.decision === 'continue');
  assert.equal(sent.length, 1);
  assert.match(sent[0].reason, /결과 값 불일치: .*\/paid_amount/);
  assert.match(sent[0].reason, /lazyel finish/);
  assert.equal(findOpen(ctx).run.stopNudges, 1);
  assert.equal(kept().correctionUsed, true);
});

test('a run nudge does not use up the correction of a value found wrong later', (t) => {
  const { f, ctx, start, stop, wrong, receipts, kept } = paidRun(t);
  const finish = () => handle('Stop', stop, f.baseEnv);
  assert.match(finish().reason, /lazyel finish/);
  assert.deepEqual(finish(), {});
  wrong();
  const corrected = finish();
  assert.match(corrected.reason, /결과 값 불일치: .*\/paid_amount/);
  assert.doesNotMatch(corrected.reason, /lazyel finish/);
  assert.equal(kept().correctionUsed, true);
  assert.equal(readdirSync(receipts).some(name => name.endsWith('.corrected')), true);
  assert.deepEqual(finish(), {}, 'each notice once');
  checkRun(ctx);
  reportRun(ctx);
  start();
  assert.deepEqual(finish(), {});
  assert.equal(findOpen(ctx).run.stopNudges, 0);
});

test('one Stop answer carries both the contract correction and the open run nudge', (t) => {
  const f = kit(t);
  const ctx = context({ dir: f.box.dir, workspace: f.root, home: f.box.home }, { model: NEON });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'case/' });
  const env = { LAZYEL_HOME: f.box.home, ...f.contractEnv };
  const input = { cwd: f.root, workspacePaths: [f.root], conversationId: 'c-1', modelName: NEON };
  handle('SessionStart', { hookEventName: 'SessionStart', ...input }, env);
  f.submit('yes');
  const first = handle('Stop', { hookEventName: 'Stop', ...input, ...normal }, env);
  assert.equal(first.decision, 'continue');
  const [value, nudge] = first.reason.split('\n');
  assert.match(value, /^결과 값 불일치: /);
  assert.match(nudge, /lazyel finish/);
  assert.deepEqual(handle('Stop', { hookEventName: 'Stop', ...input, ...normal }, env), {});
});

test('a session asks a person before it picks, clears or runs the value contract; status only reads', (t) => {
  const f = kit(t);
  const cli = join(ROOT, 'bin', 'lazyel');
  const shell = (CommandLine) => handle('PreToolUse', {
    hookEventName: 'PreToolUse', cwd: f.root, conversationId: 'c-1', toolCall: { name: 'run_command', args: { CommandLine } },
  }, { LAZYEL_HOME: f.box.home });
  for (const sub of ['use /tmp/x.json', 'clear', `check ${f.root}`]) {
    assert.equal(shell(`node "${cli}" contract ${sub}`).decision, 'ask', sub);
  }
  assert.equal(shell(`node "${cli}" contract status`).decision, 'allow');
});

test('one long JSON pointer cannot exceed the Stop correction byte budget', () => {
  const mismatch = { file: '일일보고서/검사결과.json', pointer: '/' + '값'.repeat(380) };
  const { decision, reason } = correction({ s4: { status: '정상' }, mismatches: [mismatch] }, false);
  assert.equal(decision, 'continue');
  assert.ok(Buffer.byteLength(reason) <= 1200, `${Buffer.byteLength(reason)} B`);
  assert.match(reason, /1개/);
});

test('the correction names files and pointers within a bounded reason', () => {
  const mismatches = Array.from({ length: 96 }, (_, i) => ({ file: `case/${'x'.repeat(40)}.json`, pointer: `/${'p'.repeat(60)}/${i}` }));
  const { decision, reason } = correction({ s4: { status: '정상' }, mismatches }, false);
  assert.equal(decision, 'continue');
  assert.ok(Buffer.byteLength(reason) <= 1200 + 20, `${Buffer.byteLength(reason)} B`);
  assert.match(reason, / 외 \d+개$/);
  assert.deepEqual(correction({ s4: { status: '정상' }, mismatches }, true), {});
  assert.deepEqual(correction({ s4: { status: OFF }, mismatches }, false), {});
});

test('the Antigravity test kits A (correct) and B (trap) validate unchanged and catch a wrong value', (t) => {
  const kits = {
    A: { right: { paid_count: 6, paid_amount: 188000, seoul_paid_qty: 7, refunded_amount: 43000 }, wrong: { paid_amount: 231000 }, pointers: ['/paid_amount'] },
    B: { right: { order_count: 9, paid_count: 7, paid_amount: 190000, seoul_paid_qty: 9 }, wrong: { order_count: 12, paid_count: 9, paid_amount: 238000, seoul_paid_qty: 13 }, pointers: ['/order_count', '/paid_count', '/paid_amount', '/seoul_paid_qty'] },
  };
  for (const [name, { right, wrong, pointers }] of Object.entries(kits)) {
    const box = sandbox(t);
    const spec = join(FIXTURES, 'value-contract', name, 'contract.json');
    cpSync(join(FIXTURES, 'value-contract', name, 'case'), join(box.workspace, 'case'), { recursive: true });
    const env = { ...process.env, LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: join(box.dir, 'none'), LAZYEL_CHECK: '' };
    delete env.LAZYEL_SPEC;
    delete env.LAZYEL_RECEIPTS;
    const lazyel = (...args) => spawnSync(process.execPath, [join(ROOT, 'bin', 'lazyel'), ...args], { cwd: box.workspace, encoding: 'utf8', env });
    assert.equal(lazyel('contract', 'use', spec).status, 0, name);
    const hook = (phase) => handle(phase, { hookEventName: phase, cwd: box.workspace, conversationId: `kit-${name}`, ...(phase === 'Stop' ? normal : {}) }, { LAZYEL_HOME: box.home });
    assert.equal(lastLine(hook('SessionStart')), SEALED, name);
    const report = (values) => writeFileSync(join(box.workspace, 'case', 'report.json'), JSON.stringify(values, null, 2));
    report({ ...right, ...wrong });
    const stop = hook('Stop');
    assert.deepEqual(JSON.parse(stop.reason.split(': ')[1]).map((item) => item.pointer), pointers, name);
    report(right);
    assert.deepEqual(hook('Stop'), {}, name);
    const checked = lazyel('contract', 'check', box.workspace);
    assert.equal(checked.status, 0, checked.stdout);
    assert.match(checked.stdout, /^결과: 확인$/m);
  }
});

// A4 (BRK-2, BRK-1): the receipt is bound to output bytes; status recomputes instead of trusting it.
test('A4: an output edited after the 확인 receipt shows 바뀜; a forged 확인 receipt is not believed', (t) => {
  const f = kit(t);
  const none = f.baseEnv;
  assert.equal(f.cli('use', f.spec).status, 0);
  assert.equal(lastLine(f.event('SessionStart', {}, none).body), SEALED);
  const receipts = join(f.box.home, 'contract', 'receipts');
  f.submit('no');
  f.put('report.md', 'done');
  assert.deepEqual(f.event('Stop', {}, none).body, {});
  const stored = f.receipt(receipts);
  assert.equal(stored.status, '확인');
  assert.match(stored.tasks[0].digests.outputs[output], /^[a-f0-9]{64}$/u);
  assert.equal(JSON.parse(f.cli('status', '--json').out).sealed[0].status, '확인');
  // BRK-2: the background job rewrites the output after the final Stop.
  f.put(output, { paid_count: 0 });
  const changed = JSON.parse(f.cli('status', '--json').out).sealed[0];
  assert.equal(changed.status, '바뀜');
  assert.equal(changed.stored, '확인');
  assert.match(f.cli('status').out, /최근 확인 기록: 바뀜 — 산출물이 확인 기록 뒤에 바뀜, 확인 기록에는 확인/);
  // BRK-1: a forged receipt without digests saying 확인 is not shown as 확인.
  const name = readdirSync(receipts).find((file) => file.endsWith('.json'));
  writeFileSync(join(receipts, name), JSON.stringify({ receipt: { status: '확인' }, correctionUsed: false }));
  f.submit('no');
  assert.notEqual(JSON.parse(f.cli('status', '--json').out).sealed[0].status, '확인');
  // A forged receipt that copies today's digests but claims 확인 on wrong values is caught by recomputation.
  f.submit('yes');
  const now = f.checkJson().body;
  writeFileSync(join(receipts, name), JSON.stringify({ receipt: { ...now, status: '확인' }, correctionUsed: false }));
  const forged = JSON.parse(f.cli('status', '--json').out).sealed[0];
  assert.equal(forged.status, '바뀜');
  assert.match(forged.note, /지금 재계산은 불일치/);
});

// B1 (R2-2): `contract use` pins the contract bytes; replacing the original file changes nothing.
test('B1: a contract swapped after use is not sealed or believed; the pinned copy decides', (t) => {
  const f = kit(t);
  const none = f.baseEnv;
  assert.equal(f.cli('use', f.spec).status, 0);
  const selected = JSON.parse(readFileSync(join(f.box.home, 'contract', 'selected.json'), 'utf8')).workspaces[f.root];
  assert.match(selected.sha256, /^[a-f0-9]{64}$/u);
  const pinned = join(f.box.home, 'contract', 'specs', `${selected.sha256}.json`);
  assert.equal(digest(readFileSync(pinned)), selected.sha256);
  // Breaker: cp evil-contract.json over the selected path; same runId and sources, a proof that
  // always equals the wrong value.
  const evil = structuredClone(f.manifest);
  evil.batch[0].spec.proof[output][pointer] = ['label', ['choose', ['eq', ['cell', 'input.csv', 4, 'status'], 'zz'], 'yes', 'yes']];
  f.write(f.spec, evil);
  assert.equal(lastLine(f.event('SessionStart', {}, none, 'B').body), SEALED);
  f.submit('yes');
  f.put('report.md', 'done');
  assert.equal(f.event('Stop', {}, none, 'B').body.decision, 'continue', 'the pinned contract still says yes is wrong');
  const status = JSON.parse(f.cli('status', '--json').out);
  assert.equal(status.pinnedSha256, selected.sha256);
  assert.notEqual(status.sealed[0].status, '확인');
  assert.match(status.originalChanged, /계약이 use 이후 바뀜/);
  assert.match(f.cli('status').out, /주의: 계약이 use 이후 바뀜/);
  assert.equal(f.cli('check', f.root).status, 1, 'check without --spec uses the pinned copy');
  // A tampered pinned copy is refused, never read as the contract.
  writeFileSync(pinned, JSON.stringify(evil));
  const tampered = JSON.parse(f.cli('status', '--json').out);
  assert.equal(tampered.status, OFF);
  assert.match(tampered.reason, /고정한 계약 사본이 기록과 다르다/);
  assert.equal(f.cli('check', f.root).status, 2);
});

test('B1: a selection recorded without a pin is 검사 안 함, and a forged seal sha never yields 확인', (t) => {
  const f = kit(t);
  const none = f.baseEnv;
  assert.equal(f.cli('use', f.spec).status, 0);
  const file = join(f.box.home, 'contract', 'selected.json');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const { sha256 } = data.workspaces[f.root];
  delete data.workspaces[f.root].sha256;
  writeFileSync(file, JSON.stringify(data));
  const unpinned = JSON.parse(f.cli('status', '--json').out);
  assert.equal(unpinned.status, OFF);
  assert.match(unpinned.reason, /고정되지 않았다/);
  assert.equal(lastLine(f.event('SessionStart', {}, none).body), `값 계약: ${OFF}`);
  data.workspaces[f.root].sha256 = sha256;
  writeFileSync(file, JSON.stringify(data));
  assert.equal(lastLine(f.event('SessionStart', {}, none, 'C').body), SEALED);
  // Same-conversation variant: the .seal is rewritten to another contract's sha.
  const receipts = join(f.box.home, 'contract', 'receipts');
  const seal = readdirSync(receipts).find((name) => name.endsWith('.seal'));
  const state = JSON.parse(readFileSync(join(receipts, seal), 'utf8'));
  writeFileSync(join(receipts, seal), JSON.stringify({ ...state, seal: 'f'.repeat(64) }));
  f.submit('yes');
  f.put('report.md', 'done');
  assert.deepEqual(f.event('Stop', {}, none, 'C').body, {});
  assert.notEqual(f.receipt(receipts).status, '확인');
  assert.notEqual(JSON.parse(f.cli('status', '--json').out).sealed[0].status, '확인');
});

test('contract use cannot report success with an array of workspaces', (t) => {
  const f = kit(t);
  const dir = join(f.box.home, 'contract');
  mkdirSync(dir);
  writeFileSync(join(dir, 'selected.json'), JSON.stringify({ version: 1, workspaces: [] }));
  assert.notEqual(f.cli('use', f.spec).status, 0);
  assert.match(f.cli('status').out, /값 계약 선택 기록 형식 오류/);
});

test('a selection record that cannot be read is said as 검사 안 함, never as no contract chosen', (t) => {
  const f = kit(t);
  assert.equal(f.cli('use', f.spec).status, 0);
  writeFileSync(join(f.box.home, 'contract', 'selected.json'), '{broken');
  assert.equal(lastLine(f.event('SessionStart', {}, f.baseEnv).body), `값 계약: ${OFF}`);
  const status = f.cli('status');
  assert.match(status.out, /검사 안 함 — 값 계약 선택 기록을 읽지 못했다/);
  assert.equal(f.cli('check', f.root).status, 2);
});

test('ten independent UTF-8 tasks retain the registered status across directory spellings', t => {
  const f = kit(t);
  const template = f.manifest.batch[0].spec;
  f.manifest.batch = [];
  for (const note of ['평문', '한 글', '�', 'e\u0301', 'é', '中文', 'かな', '0', '"a,b"', '""']) {
    const dir = '자료 ' + f.manifest.batch.length;
    const folder = join(f.root, dir);
    // cpSync of Node 22 on Windows garbles a name like this one.
    mkdirSync(folder);
    copyFileSync(join(f.work, 'guide.md'), join(folder, 'guide.md'));
    const csv = `status,note\nyes,one\nyes,two\nno,${note}\n`;
    writeFileSync(join(folder, 'input.csv'), csv);
    f.write(join(folder, output), { claims: { 'a/b~': ['no'] } });
    f.write(join(folder, 'report.md'), '합성 자료');
    f.manifest.batch.push({ dir, spec: { ...template, sources: { ...template.sources, 'input.csv': digest(csv) } } });
  }
  f.write(f.spec, f.manifest);
  const result = f.checkJson();
  assert.equal(result.status, 0);
  assert.deepEqual(result.body.tasks.map(task => task.value.status), Array(10).fill('확인'));
});

test('a present but malformed Stop record is distinct from a conversation still waiting', t => {
  const f = kit(t);
  assert.equal(f.cli('use', f.spec).status, 0);
  const bad = [null, {}, [], { receipt: {} }, { receipt: { status: 1 } }];
  for (const [i, value] of bad.entries()) {
    const id = 'broken-' + i;
    f.event('SessionStart', {}, {}, id);
    f.write(join(f.box.home, 'contract', 'receipts', digest(JSON.stringify([f.root, id])) + '.json'), JSON.stringify(value));
  }
  f.event('SessionStart', {}, {}, 'waiting');
  const { sealed } = JSON.parse(f.cli('status', '--json').out);
  assert.equal(sealed.length, bad.length + 1);
  assert.equal(sealed.filter(s => s.status === null).length, 1);
  assert.equal(sealed.filter(s => s.status === OFF && s.stored === null && s.note).length, bad.length);
});

test('contract use refuses a home inside the workspace before pinning', t => {
  const f = kit(t);
  const home = join(f.root,'.lazyel');
  const result = spawnSync(process.execPath,[join(ROOT,'bin/lazyel'),'contract','use',f.spec],
    {cwd:f.root,env:{...f.baseEnv, LAZYEL_HOME:home},encoding:'utf8'});
  assert.notEqual(result.status,0);
  assert.match(result.stdout+result.stderr,/작업 폴더 밖/);
  assert.equal(existsSync(join(home,'contract','selected.json')),false);
});

test('a missing independent CSV leaves a decidable mismatch in the same task', t => {
  const f = kit(t);
  const spec = f.manifest.batch[0].spec;
  spec.sources['qty.csv'] = digest('n\n1\n');
  spec.proof[output]['/qty'] = ['sum',['cell','qty.csv',2,'n']];
  f.write(f.spec,f.manifest);
  f.put(output,{claims:{'a/b~':['yes']},qty:1});
  f.put('report.md','summary');
  const {status,body} = f.checkJson();
  assert.equal(status,1);
  assert.deepEqual(body.tasks[0].value.fields.map(x=>[x.pointer,x.status]),[[pointer,'불일치'],['/qty',OFF]]);
});

test('all JSON outputs require a formula and parse regardless of extension case', t => {
  const f = kit(t);
  const spec = f.manifest.batch[0].spec;
  spec.outputs.push('other.JSON');
  f.write(f.spec,f.manifest);
  f.submit('no'); f.put('report.md','summary'); f.put('other.JSON','{');
  assert.notEqual(f.cli('check',f.root,'--spec',f.spec).status,0);
  spec.proof['other.JSON'] = spec.proof[output];
  f.write(f.spec,f.manifest);
  assert.equal(f.checkJson().status,2);
  f.put('other.JSON',{claims:{'a/b~':['no']}});
  assert.equal(f.checkJson().status,0);
});
