import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { flipped } from '../lib/guards/flaky.mjs';
import { checkRun, openRun, reportRun, writeBrief } from '../lib/run.mjs';
import { context, sandbox } from '../fixtures/kit.mjs';

const BRIEF = { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' };
const PASS = { exit: 0, output: 'ok 1\n' };
const FAIL = { exit: 1, output: 'not ok 1 - sometimes\n' };

// A run opened and briefed with the done check red, then a script of what each later call returns.
function briefed(t, fingerprints) {
  const box = sandbox(t);
  const exec = () => ({ signal: null, timedOut: false, error: null, ms: 1, ...(exec.script.shift() ?? FAIL) });
  exec.script = [];
  const ctx = context(box, { exec, fingerprints });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, BRIEF);
  return { box, ctx, exec };
}

test('a check that failed and then passes on the same tree is run twice more; all green stays verified and says so', (t) => {
  const { ctx, exec } = briefed(t, ['A', 'A']);
  exec.script = [FAIL];
  assert.equal(checkRun(ctx).results[0].verdict, 'failed');
  exec.script = [PASS, PASS, PASS];
  const second = checkRun(ctx);
  assert.equal(exec.script.length, 0, 'two reruns were taken from the script');
  assert.equal(second.results[0].verdict, 'verified');
  assert.deepEqual(second.results[0].flaky, { reruns: 2, passes: 2 });
  assert.equal(second.run.state, 'verified');
  assert.match(second.warnings.join('\n'), /완료 확인 1: 같은 작업 폴더에서 앞서 실패한 확인이 통과했다\. 다시 2번 돌려 모두 통과했다/);
});

test('mixed results on the same tree prove nothing: the check is inconclusive and the log keeps the reruns', (t) => {
  const { ctx, exec } = briefed(t, ['A', 'A']);
  exec.script = [FAIL];
  checkRun(ctx);
  exec.script = [PASS, PASS, FAIL];
  const second = checkRun(ctx);
  const step = second.results[0];
  assert.equal(step.verdict, 'inconclusive');
  assert.match(step.reason, /같은 작업 폴더에서 통과와 실패가 섞였다 \(다시 2번 중 1번 통과\)/);
  assert.deepEqual(step.flaky, { reruns: 2, passes: 1 });
  assert.equal(second.run.state, 'working');
  assert.match(readFileSync(join(second.dir, step.log), 'utf8'), /# 불안정 재실행 종료 코드: 0, 1/);
});

test('an edit between the failure and the pass is a fix, not a flip: nothing runs again', (t) => {
  const { ctx, exec } = briefed(t, ['A', 'B']);
  exec.script = [FAIL];
  checkRun(ctx);
  exec.script = [PASS, FAIL, FAIL];
  const second = checkRun(ctx);
  assert.equal(exec.script.length, 2, 'only the check itself ran');
  assert.equal(second.results[0].verdict, 'verified');
  assert.equal(second.results[0].flaky, undefined);
  assert.deepEqual(second.warnings, []);
});

test('a check that passed and now fails on the same tree stays failed and is named as unstable', (t) => {
  const { ctx, exec } = briefed(t, ['A', 'A']);
  exec.script = [PASS];
  assert.equal(checkRun(ctx).results[0].verdict, 'verified');
  exec.script = [FAIL, PASS, PASS];
  const second = checkRun(ctx);
  assert.equal(exec.script.length, 2, 'a failure is not rerun into a pass');
  assert.equal(second.results[0].verdict, 'failed');
  assert.match(second.warnings.join('\n'), /완료 확인 1: 같은 작업 폴더에서 앞서 통과한 확인이 실패했다/);
});

test('an edit taken back, or the done list in another order, does not hide that the same tree answered both ways', () => {
  const step = (index, fingerprint, verdict) => ({ index, cmd: 'node --test', fingerprint, verdict });
  assert.equal(flipped([step(0, 'A', 'failed'), step(0, 'B', 'failed')], 0, 'node --test', 'A', 'verified'), true);
  assert.equal(flipped([step(0, 'A', 'failed')], 1, 'node --test', 'A', 'verified'), true);
  assert.equal(flipped([step(0, 'A', 'failed'), step(0, 'A', 'verified')], 0, 'node --test', 'A', 'verified'), false);
  assert.equal(flipped([step(0, 'A', 'failed')], 0, 'node --test', 'B', 'verified'), false);
  assert.equal(flipped([step(0, 'A', 'failed')], 0, 'node --test other', 'A', 'verified'), false);
});

test('a check mixed on one tree that passes later is let through, and the receipt says to run it again', (t) => {
  const { ctx, exec } = briefed(t, ['A', 'A']);
  exec.script = [FAIL];
  checkRun(ctx);
  exec.script = [PASS, PASS, FAIL];
  checkRun(ctx);
  exec.script = [PASS, PASS, PASS];
  assert.equal(checkRun(ctx).run.state, 'verified');
  const { report } = reportRun(ctx);
  assert.match(report.text, /\n- 다시 돌려야 함: `node --test`은 같은 작업 폴더에서 통과와 실패가 섞였다/);
});

test('reruns must pass a test and the log explains a zero-exit skip', t => {
  const { ctx, exec } = briefed(t, ['A', 'A']);
  exec.script = [FAIL];
  checkRun(ctx);
  const skip = { exit:0, output:'# pass 0\n# skipped 1\n' };
  exec.script = [PASS, skip, skip];
  const second = checkRun(ctx);
  const [step] = second.results;
  assert.equal(step.verdict, 'inconclusive');
  assert.deepEqual(step.flaky, { reruns:2, passes:0 });
  assert.match(step.reason, /통과한 시험이 하나도 없다/);
  assert.doesNotMatch(second.warnings.join('\n'), /모두 통과/);
  assert.match(readFileSync(join(second.dir, step.log), 'utf8'), /재실행 2.*\n# pass 0/);
});

test('the log includes the failed rerun with its own output', t => {
  const { ctx, exec } = briefed(t, ['A', 'A']);
  exec.script = [FAIL];
  checkRun(ctx);
  exec.script = [PASS, PASS, { exit:1, output:'not ok 1 - invoice lost row 7\n' }];
  const result = checkRun(ctx);
  const log = readFileSync(join(result.dir, result.results[0].log), 'utf8');
  assert.match(log, /재실행 2 exit=1.*\nnot ok 1 - invoice lost row 7/);
});
