import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { handle } from '../lib/hooks.mjs';
import { approvePlan, checkRun, openRun, planRun, readSteps, reportRun, takeSession, writeBrief } from '../lib/run.mjs';
import { loadConfig } from '../lib/config.mjs';
import { planWanted } from '../lib/plan-gate.mjs';
import { NEON, ROOT, context, sandbox, sessionOf } from '../fixtures/kit.mjs';

const BRIEF = { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' };
const STEPS = ['src/parser.mjs의 꼬리 처리에 실패하는 시험을 먼저 쓴다', '꼬리 처리를 고친다', '전체 시험을 돌린다'];
const cli = `node "${ROOT}/bin/lazyel"`;

const input = (box) => ({ cwd: box.workspace, workspacePaths: [box.workspace], conversationId: 'c-1', modelName: NEON, lastUserInput: '/lz 테스트를 고쳐 줘' });
const pre = (box, name, args) => handle('PreToolUse', { ...input(box), hookEventName: 'PreToolUse', toolCall: { id: 't1', name, args } }, { LAZYEL_HOME: box.home });
const write = (box) => pre(box, 'write_file', { Path: join(box.workspace, 'src/a.js'), Content: 'x' });

function withRun(t, { plan = false, userConfig = null, task = '실패하는 테스트를 고쳐 줘' } = {}) {
  const box = sandbox(t, { userConfig });
  const ctx = context(box, { model: NEON });
  openRun(ctx, { task });
  const briefed = writeBrief(ctx, { ...BRIEF, plan });
  return { box, ctx, run: briefed.run };
}

test('without --plan nothing changes: no plan is owed and edits go through', (t) => {
  const { box, run } = withRun(t);
  assert.equal(run.plan, undefined);
  assert.equal(write(box).decision, 'allow');
});

test('a run opened with a plan stage edits nothing until a person has approved the plan', (t) => {
  const { box, ctx, run } = withRun(t, { plan: true });
  assert.deepEqual(run.plan, { required: true, digest: null, approvedAt: null });

  // Before a plan exists: look, but do not change.
  const denied = write(box);
  assert.equal(denied.decision, 'deny');
  assert.match(denied.reason, /계획 승인 전에는 파일을 고치지 않는다/);
  assert.equal(pre(box, 'run_command', { CommandLine: 'npm test' }).decision, 'ask');
  assert.equal(pre(box, 'run_command', { CommandLine: `cat ${join(box.workspace, 'README.md')}` }).decision, 'allow');
  assert.equal(pre(box, 'run_command', { CommandLine: `${cli} status` }).decision, 'allow');
  // A reader sent to a file is a write, whatever the program is called.
  for (const line of ['cat README.md > src/a.js', 'grep x README.md >> src/a.js', 'git status > out.txt']) {
    assert.equal(pre(box, 'run_command', { CommandLine: line }).decision, 'ask', line);
  }
  assert.equal(pre(box, 'run_command', { CommandLine: 'cat README.md 2>/dev/null' }).decision, 'allow');
  assert.throws(() => checkRun(ctx), /계획 승인 전이다/);
  assert.throws(() => approvePlan(ctx), /낸 계획이 없다/);

  // The plan goes through the CLI into the run record, not into the workspace.
  const planned = planRun(ctx, { steps: STEPS });
  const text = readFileSync(join(planned.dir, 'plan.md'), 'utf8');
  assert.match(text, /^1\. src\/parser\.mjs의 꼬리 처리에 실패하는 시험을 먼저 쓴다$/m);
  assert.match(planned.run.plan.digest, /^[0-9a-f]{64}$/);
  assert.equal(write(box).decision, 'deny');

  // The session cannot approve its own plan: only the note the hook leaves after asking a person counts.
  assert.throws(() => approvePlan(ctx), /사람이 호스트에서 승인/);
  const asked = pre(box, 'run_command', { CommandLine: `${cli} plan approve` });
  assert.equal(asked.decision, 'force_ask');
  assert.match(asked.reason, /이 계획대로 고치도록 승인합니까\?.*꼬리 처리를 고친다/s);
  const approving = context(box, { model: NEON });
  approving.session = takeSession(box.home, 'plan');
  const approved = approvePlan(approving);
  assert.ok(approved.run.plan.approvedAt);
  assert.equal(readSteps(approved).steps.at(-1).type, 'plan-approved');

  assert.equal(write(box).decision, 'allow');
  assert.equal(checkRun(ctx).status, 'checked');
});

test('a plan that changes after approval is a new plan: the approval does not carry over', (t) => {
  const { box, ctx } = withRun(t, { plan: true });
  planRun(ctx, { steps: STEPS });
  pre(box, 'run_command', { CommandLine: `${cli} plan approve` });
  const approving = context(box, { model: NEON });
  approving.session = takeSession(box.home, 'plan');
  approvePlan(approving);
  assert.equal(write(box).decision, 'allow');
  const again = planRun(ctx, { steps: [...STEPS, '공개 API의 이름도 바꾼다'] });
  assert.equal(again.run.plan.approvedAt, null);
  assert.equal(write(box).decision, 'deny');
  // The old note names the old plan.
  approving.session = { ...sessionOf(NEON), planApproval: `${again.run.id}:${'0'.repeat(64)}` };
  assert.throws(() => approvePlan(approving), /사람이 호스트에서 승인/);
});

test('an approval wrapped in anything but the one plain command is refused', (t) => {
  const { box, ctx } = withRun(t, { plan: true });
  planRun(ctx, { steps: STEPS });
  for (const line of [`${cli} plan approve && npm test`, `${cli} plan approve --workspace /tmp`, `true; ${cli} plan approve`]) {
    assert.equal(pre(box, 'run_command', { CommandLine: line }).decision, 'deny', line);
  }
});

test('headless: with nobody to ask, the plan is recorded as proceeding by default and the report says so', (t) => {
  const { box, ctx } = withRun(t, { plan: true });
  ctx.env = { ...ctx.env, LAZYEL_HEADLESS: '1' };
  const planned = planRun(ctx, { steps: STEPS });
  assert.ok(planned.run.plan.approvedAt);
  assert.equal(readSteps(planned).steps.at(-1).by, 'headless default');
  assert.equal(write(box).decision, 'allow');
  checkRun(ctx);
  assert.match(reportRun(ctx, { did: ['파서의 꼬리 처리를 바꿨다'] }).report.text, /계획 승인: 사람이 없어 기본 진행으로 기록했다/);
});

test('a run closed with its plan never approved says so', (t) => {
  const { ctx } = withRun(t, { plan: true });
  planRun(ctx, { steps: STEPS });
  const { report } = reportRun(ctx, { did: ['계획만 냈다'] });
  assert.notEqual(report.outcome.verdict, 'verified');
  assert.match(report.text, /계획 승인: 승인 없이 닫았다/);
});

test('plan steps are a short list of single lines', (t) => {
  const { ctx } = withRun(t, { plan: true });
  assert.throws(() => planRun(ctx, { steps: [] }), /--step/);
  assert.throws(() => planRun(ctx, { steps: Array.from({ length: 13 }, (_, i) => `단계 ${i}`) }), /12/);
  assert.equal(existsSync(join(planRun(ctx, { steps: ['한 줄\n두 줄'] }).dir, 'plan.md')), true);
  assert.doesNotMatch(readFileSync(join(planRun(ctx, { steps: ['한 줄\n두 줄'] }).dir, 'plan.md'), 'utf8'), /한 줄\n두 줄/);
});

test('lz.plan turns the stage on by itself: always, or only for high-risk hard and split work', (t) => {
  const shape = (risk, kind) => ({ risk, shape: kind, protected: { is: false } });
  const config = (plan) => loadConfig({ home: sandbox(t, { userConfig: { lz: { plan } } }).home });
  assert.equal(config('always').ok, true);
  assert.equal(config('sometimes').ok, false);
  assert.equal(planWanted(loadConfig({ home: sandbox(t).home }), shape('high', 'hard')), false);
  assert.equal(planWanted(config('always'), shape('low', 'small')), true);
  assert.equal(planWanted(config('risky'), shape('high', 'hard')), true);
  assert.equal(planWanted(config('risky'), shape('high', 'split')), true);
  assert.equal(planWanted(config('risky'), shape('high', 'small')), false);
  assert.equal(planWanted(config('risky'), shape('low', 'hard')), false);
  // Protected work already waits for a person at its own gate.
  assert.equal(planWanted(config('risky'), { risk: 'high', shape: 'hard', protected: { is: true } }), false);

  const { run } = withRun(t, { userConfig: { lz: { plan: 'always' } } });
  assert.deepEqual(run.plan, { required: true, digest: null, approvedAt: null });
});
