import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, stopNudge } from '../lib/hooks.mjs';
import { LIMITS } from '../lib/budget.mjs';
import { bytes } from '../lib/util.mjs';
import { checkRun, openRun, recordStage, writeBrief } from '../lib/run.mjs';
import { NEON, context, fakeExec, sandbox } from '../fixtures/kit.mjs';

const TASK = '실패하는 테스트를 고쳐 줘';
const stop = (box) => handle('Stop', {
  cwd: box.workspace, workspacePaths: [box.workspace], conversationId: 'c-1', modelName: NEON, terminationReason: 'NO_TOOL_CALL',
}, { LAZYEL_HOME: box.home });

// A run whose method has two stages: the table's winner for this task is plan then execute.
function twoStageRun(t) {
  const box = sandbox(t, { userConfig: { lz: { auto: 'table' } } });
  const ctx = context(box, { model: NEON, exec: fakeExec([{ exit: 1, output: 'not ok\n' }]) });
  ctx.config = {
    ...ctx.config,
    methodTable: {
      version: 1, asOf: '2026-12-10', source: 'test',
      rows: { 'small/implement': { 'plan-exec': { n: 10, pass: 10, tokens: 5000, wallSec: 15 }, 'single-flash': { n: 10, pass: 9, tokens: 8000, wallSec: 20 } } },
    },
  };
  const opened = openRun(ctx, { task: TASK });
  assert.deepEqual(opened.run.method.stages.map((stage) => stage.part), ['plan', 'execute']);
  return { box, ctx };
}

test('the stop nudge names the method stages that have no receipt yet', (t) => {
  const { box, ctx } = twoStageRun(t);
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  recordStage(ctx, { part: 'plan', receipt: 'plan.md' });
  const nudge = stop(box);
  assert.equal(nudge.decision, 'continue');
  assert.match(nudge.reason, /lazyel finish/);
  assert.match(nudge.reason, / 남은 것: 단계 execute$/);
});

test('with several done checks it says how many have not passed', (t) => {
  const box = sandbox(t);
  const ctx = context(box, { model: NEON, exec: fakeExec([{ exit: 1, output: 'not ok\n' }]) });
  openRun(ctx, { task: TASK });
  writeBrief(ctx, { goal: '테스트와 린트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }, { cmd: 'npm run lint', expect: 0 }], scope: 'src/' });
  checkRun(ctx);
  assert.match(stop(box).reason, / 남은 것: 완료 확인 2개 중 2개$/);
});

test('a one-stage run with one done check is nudged as before', (t) => {
  const box = sandbox(t);
  const ctx = context(box, { model: NEON });
  openRun(ctx, { task: TASK });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  const nudge = stop(box);
  assert.equal(nudge.decision, 'continue');
  assert.doesNotMatch(nudge.reason, /남은 것/);
});

test('however much is left, the nudge stays inside the hook byte limit', () => {
  for (const state of ['working', 'verified']) {
    const text = stopNudge({ id: '20261206-000000-0000', state }, `단계 ${'verify·'.repeat(80)}`);
    assert.ok(bytes(text) <= LIMITS.hookNudge, `${state}: ${bytes(text)} B`);
    assert.match(text, /남은 것: 단계 verify/);
  }
});
