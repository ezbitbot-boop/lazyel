import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { context, fakeExec, NEON, sandbox } from '../fixtures/kit.mjs';
import { checkRun, judgeExit, openRun, reportRun, writeBrief } from '../lib/run.mjs';

const ok = { exit: 0 };
const err = { exit: 1, output: 'synthetic failing assertion' };
const brief = { goal: 'verify synthetic result', scope: 'src/', done: [{ cmd: 'node --test', expect: 0 }] };

for (const [name, result, expect, platform, verdict, reason] of [
  ['normal', ok, 0, 'linux', 'verified', null],
  ['expected failure', err, 1, 'linux', 'verified', null],
  ['assertion mismatch', err, 0, 'linux', 'failed', null],
  ['timeout wins', { ...ok, timedOut: true, signal: 'SIGTERM' }, 0, 'linux', 'inconclusive', '시간 초과 (12초)'],
  ['spawn error wins', { ...ok, error: 'synthetic spawn failure', signal: 'SIGTERM' }, 0, 'linux', 'inconclusive', '실행하지 못했다: synthetic spawn failure'],
  ['signaled', { ...ok, signal: 'SIGTERM' }, 0, 'linux', 'inconclusive', '신호로 끝났다: SIGTERM'],
  ['shell cannot start', { exit: 126 }, 0, 'linux', 'inconclusive', '확인 명령을 실행하지 못했다 (종료 126)'],
  ['shell not found', { exit: 127 }, 0, 'linux', 'inconclusive', '확인 명령을 실행하지 못했다 (종료 127)'],
  ['cmd not found', { exit: 9009 }, 0, 'win32', 'inconclusive', '확인 명령을 실행하지 못했다 (종료 9009)'],
  ['POSIX signal status', { exit: 143 }, 0, 'linux', 'inconclusive', '신호로 끝난 것으로 보인다 (종료 143)'],
  ['non-POSIX status', { exit: 143 }, 0, 'win32', 'failed', null],
  ['a program that fails with 255 was not killed', { exit: 255 }, 0, 'linux', 'failed', null],
  ['expected status 127 takes precedence', { exit: 127 }, 127, 'linux', 'verified', null],
]) test(`frozen exit contract: ${name}`, () => {
  assert.deepEqual(judgeExit(result, expect, 12, platform), [verdict, reason]);
});

for (const [name, frames, outcome, calls] of [
  ['clean', [[ok, 'A', 'A']], 'verified', 1],
  ['ordinary failure', [[err, 'A', 'A']], 'failed', 1],
  ['timeout', [[{ ...ok, timedOut: true }, 'A', 'A']], 'inconclusive', 1],
  ['changed during check', [[ok, 'A', 'B']], 'inconclusive', 1],
  ['unavailable subject', [[ok, null, null]], 'inconclusive', 1],
  ['known failure survives subject change', [[err, 'A', 'B']], 'failed', 1],
]) test(`frozen check and report matrix: ${name}`, t => {
  const [[result, initial, final]] = frames;
  const box = sandbox(t);
  const exec = fakeExec([result]);
  const ctx = context(box, { model: NEON, exec });
  ctx.fingerprint = (_, phase) => ['before', 'check-before'].includes(phase) ? initial : final;
  const opened = openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, brief);
  const checked = checkRun(ctx, { timeoutSec: 12 });
  const [receipt] = checked.results;
  assert.equal(exec.calls.length, calls);
  assert.equal(receipt.verdict, outcome);
  assert.equal(receipt.fingerprintBefore, initial);
  assert.equal(receipt.fingerprint, initial === final ? initial : null);
  assert.match(readFileSync(join(opened.dir, receipt.log), 'utf8'), /^\$ node --test\n# exit=/);
  assert.equal(reportRun(ctx).report.outcome.verdict, outcome);
});

test('frozen check round: an explicitly unverified brief never starts a command', t => {
  const box = sandbox(t);
  const exec = fakeExec([ok]);
  const ctx = context(box, { model: NEON, exec });
  openRun(ctx, { task: 'README 내용을 검토해 줘' });
  writeBrief(ctx, { goal: 'manual inspection only', scope: 'README.md', noCheck: 'manual inspection' });
  const round = checkRun(ctx);
  assert.deepEqual(exec.calls, []);
  assert.equal(round.results[0].verdict, 'inconclusive');
  assert.equal(round.results[0].log, undefined);
});
