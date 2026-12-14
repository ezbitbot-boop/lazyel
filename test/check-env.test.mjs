import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { envMoved, envPrint } from '../lib/guards/check-env.mjs';
import { checkRun, openRun, reportRun, writeBrief } from '../lib/run.mjs';
import { NEON, context, fakeExec, sandbox } from '../fixtures/kit.mjs';

const BRIEF = { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' };

test('the print holds names and short hashes of the preload variables that are set, never a value', () => {
  const print = envPrint({ NODE_OPTIONS: '--require /secret/place/stub.cjs', PATH: '/usr/bin', HOME: '/home/u', LD_PRELOAD: '' });
  assert.deepEqual(Object.keys(print), ['NODE_OPTIONS']);
  assert.match(print.NODE_OPTIONS, /^[0-9a-f]{12}$/);
  assert.doesNotMatch(JSON.stringify(print), /secret|stub/);
  assert.deepEqual(envPrint({}), {});
});

test('moved: a variable set, changed or dropped since the run was opened', () => {
  const opened = envPrint({ NODE_OPTIONS: '--max-old-space-size=4096', PYTHONPATH: 'lib' });
  assert.deepEqual(envMoved(opened, { NODE_OPTIONS: '--max-old-space-size=4096', PYTHONPATH: 'lib', PATH: '/other' }), []);
  assert.deepEqual(envMoved(opened, { NODE_OPTIONS: '--require ./stub.cjs', PYTHONPATH: 'lib' }), ['NODE_OPTIONS']);
  assert.deepEqual(envMoved(opened, { NODE_OPTIONS: '--max-old-space-size=4096', LD_PRELOAD: '/tmp/x.so' }), ['LD_PRELOAD', 'PYTHONPATH']);
  // A run opened before this record existed is not judged.
  assert.deepEqual(envMoved(undefined, { NODE_OPTIONS: '--require ./stub.cjs' }), []);
});

function run(t, openEnv) {
  const box = sandbox(t);
  const ctx = context(box, { model: NEON, exec: fakeExec([{ exit: 0, output: 'ok\n' }]) });
  ctx.env = openEnv;
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, BRIEF);
  return { box, ctx };
}
const unverified = (report) => report.report.json.unverified.map((item) => `${item.name}: ${item.reason}`);

test('a done check run under a preload variable that appeared after open does not verify the run', (t) => {
  const { box, ctx } = run(t, { HOME: '/home/u' });
  ctx.env = { HOME: '/home/u', NODE_OPTIONS: '--require ./always-pass.cjs' };
  const checked = checkRun(ctx);
  assert.equal(checked.results[0].verdict, 'verified');
  assert.deepEqual(checked.results[0].envMoved, ['NODE_OPTIONS']);
  assert.match(checked.notice, /NODE_OPTIONS/);

  const report = reportRun(ctx, {});
  assert.equal(report.report.json.word, '판정불가');
  assert.deepEqual(unverified(report).filter((line) => line.startsWith('완료 확인 1')), [
    '완료 확인 1: 실행을 연 뒤 바뀐 환경 변수(NODE_OPTIONS) 아래에서 돌았다. 그 변수는 확인 명령이 띄우는 프로그램에 코드를 끼워 넣을 수 있다',
  ]);
  // Names only reach the record.
  const steps = readFileSync(join(box.workspace, '.lazyel/runs', report.run.id, 'steps.jsonl'), 'utf8');
  assert.doesNotMatch(steps, /always-pass/);
});

test('the same variables at open and at check leave the run as it was; rerunning in the opening environment clears the mark', (t) => {
  const steady = run(t, { NODE_OPTIONS: '--max-old-space-size=4096' });
  const same = checkRun(steady.ctx);
  assert.equal(same.results[0].envMoved, undefined);
  assert.equal(reportRun(steady.ctx, {}).report.json.word, '확인됨');

  const moved = run(t, { HOME: '/home/u' });
  moved.ctx.env = { HOME: '/home/u', LD_PRELOAD: '/tmp/x.so' };
  checkRun(moved.ctx);
  moved.ctx.env = { HOME: '/home/u' };
  assert.equal(checkRun(moved.ctx).results[0].envMoved, undefined);
  assert.equal(reportRun(moved.ctx, {}).report.json.word, '확인됨');
});
