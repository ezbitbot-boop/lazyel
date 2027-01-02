import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  answerRun, cancelRun, checkRun, escalate, findOpen, independentCheck, judgeExit, listRuns, openRun, readMarker, readReport,
  recordStage, recordStep, reportRun, resolveStep, screenDoneCommand, status, takeSession, writeBrief, writeMarker,
} from '../lib/run.mjs';
import { nothingRan, swallowedFailure } from '../lib/guards/check-output.mjs';
import { parseDecision, stageProgress } from '../lib/report.mjs';
import { writePool } from '../lib/pool.mjs';
import { blobIs, sha256 } from '../lib/util.mjs';
import { HYDROGEN, NEON, context, fakeExec, sandbox, sessionOf } from '../fixtures/kit.mjs';

const LIGHT = '실패하는 테스트를 고쳐 줘';
const HEAVY = '저장소 전반을 리팩터링해 줘';
const RISKY = '결제 모듈을 운영 서버에 배포해 줘';
const PII = '고객 명단에서 주민등록번호를 마스킹해 줘';
const BRIEF = { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' };
const shellArg = text => process.platform === 'win32' ? '"' + text + '"' : "'" + text + "'";

const steps = (found) => readFileSync(join(found.dir, 'steps.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));

// `model` is the session the hook saw. The model of a run comes from nowhere else.
function started(t, { task = LIGHT, model = NEON, brief = BRIEF, ...options } = {}) {
  const box = sandbox(t, options);
  const ctx = context(box, { ...options, model });
  const opened = openRun(ctx, { task });
  if (brief && opened.status === 'opened' && opened.run.state === 'briefing') writeBrief(ctx, brief);
  return { box, ctx, opened };
}

test('hard intent card binds partial answers and non-authorizing assumptions to the brief receipt', t => {
  const { ctx, opened } = started(t, { task: 'implement a complex formatter', brief: null, userConfig: { lz: { intent: true } } });
  if (opened.run.state === 'awaiting_answer') answerRun(ctx, 'proceed');
  const inputs = { goal: 'format source', scope: 'formatter.js', noCheck: 'manual inspection only' };
  const first = writeBrief(ctx, inputs);
  const card = () => readFileSync(join(opened.dir, 'intent.md'), 'utf8');
  assert.match(card(), /가정.*빈 입력/);
  assert.match(card(), /format source/);
  assert.match(card(), /formatter\.js/);
  const second = writeBrief(ctx, { ...inputs, intent: { empty: 'return an empty list\nwithout writes' } });
  assert.match(card(), /답변.*return an empty list without writes/);
  assert.doesNotMatch(card(), /가정.*빈 입력/);
  assert.equal(card().trimEnd().split('\n').length <= 15, true);
  assert.match(second.text, new RegExp(`intent\\.md.*${sha256(card()).slice(0, 16)}`));
  assert.notEqual(second.text, first.text);
  assert.equal(second.run.ask.answer, first.run.ask.answer);
});

test('light task: no question, no subagent, verified by receipt, closed with a report', (t) => {
  const exec = fakeExec([{ exit: 0, output: 'tests 4\npass 4\n' }]);
  const { ctx, opened, box } = started(t, { exec });
  assert.equal(opened.status, 'opened');
  assert.equal(opened.run.ask.required, false);
  assert.equal(opened.run.classification.workerCap, 0);
  assert.equal(readFileSync(join(opened.dir, 'brief.md'), 'utf8'), [
    '목표: 테스트가 통과한다',
    '완료 확인: `node --test` → 종료 0',
    '범위: src/',
    '한도: 승급 최대 2번, 일꾼 이 세션 하나, 확인 제한 600초',
    '탈출구: 확인을 판정할 수 없거나, 효과가 일어났는지 모르거나, 한도에 막히면 멈추고 보고한다. 승급 2번 뒤에도 실패면 실패로 보고한다',
    '',
  ].join('\n'));

  const checked = checkRun(ctx);
  assert.deepEqual(exec.calls, ['node --test']);
  assert.deepEqual(checked.results.map((s) => [s.verdict, s.word, s.exit]), [['verified', '확인됨', 0]]);
  assert.equal(checked.run.state, 'verified');
  assert.match(readFileSync(join(opened.dir, checked.results[0].log), 'utf8'), /^\$ node --test\n# exit=0 expect=0/);

  const { report } = reportRun(ctx, { did: ['파서의 경계 조건을 고쳤다'] });
  assert.equal(report.outcome.word, '확인됨');
  assert.match(report.text, /^◆ neon \| 확인됨 ✓ \| .*확인 1회\n# \/lz 보고 /);
  assert.doesNotMatch(report.summary, /^할 일: 없음$/m);
  assert.match(report.text, /^할 일: 없음$/m);
  assert.match(report.text, /확인 기록:\n- 완료 확인 1: `node --test` → 종료 0 \(기대 0\), 확인됨, 로그 \.lazyel\/runs\/.+\/logs\/check-1\.log/);
  assert.match(report.text, /독립 확인: 필요 없음 \(위험 낮음\)\n승급: 없음\n폴백·생략: 없음\n기계 확인: 존재 0개 중 0개 없음, 슬롭 0건/);
  assert.doesNotMatch(report.text, /^방식:/m);
  assert.match(report.text, /견적: 예상 주간 풀 .*\[가정값.*실제 사용량은 모른다\n적용: lz /);

  assert.equal(findOpen(ctx), null);
  assert.equal(status(ctx).open, null);
  assert.equal(readFileSync(join(box.home, 'pool-ledger.jsonl'), 'utf8').trim().split('\n').length, 1);
  assert.deepEqual(steps(opened).map((s) => s.type), ['open', 'brief', 'check', 'report']);
});

test('heavy task: asks exactly once and does not move until the answer is recorded', (t) => {
  const { ctx, opened } = started(t, { task: HEAVY });
  assert.equal(opened.run.state, 'awaiting_answer');
  assert.match(opened.run.ask.text, /^한 번만 묻는다\. 무거움, 잔량 모름\. 예상 주간 풀 .*\[가정값.*권장 등급 flash\(helium\), 일꾼 1\. 선택: 진행\(proceed\) \/ 줄여서\(reduce\) \/ 취소\(cancel\)$/);
  assert.throws(() => writeBrief(ctx, BRIEF), /답이 기록되기 전에는 다음 단계로 가지 않는다/);
  assert.throws(() => checkRun(ctx), /지금 상태\(awaiting_answer\)/);
  assert.throws(() => answerRun(ctx, 'maybe'), /proceed, reduce, cancel/);

  const answered = answerRun(ctx, 'proceed');
  assert.equal(answered.run.state, 'briefing');
  assert.equal(answered.run.ask.answer, 'proceed');
  assert.throws(() => answerRun(ctx, 'reduce'), /지금 상태\(briefing\)/);
  writeBrief(ctx, BRIEF);
  checkRun(ctx);
  assert.match(reportRun(ctx).report.text, /한 번 물은 답: proceed/);
});

test('heavy task: "reduce" shrinks the run, "cancel" closes it and frees the slot', (t) => {
  const reduced = started(t, { task: HEAVY });
  const heavyHigh = reduced.opened.run.classification.estimate.high;
  const after = answerRun(reduced.ctx, 'reduce').run;
  assert.equal(after.classification.size, 'light');
  assert.ok(after.classification.estimate.high < heavyHigh);

  const cancelled = started(t, { task: HEAVY });
  const result = answerRun(cancelled.ctx, 'cancel');
  assert.equal(result.status, 'cancelled');
  assert.match(result.report.text, /결과: 취소/);
  assert.equal(findOpen(cancelled.ctx), null);
});

test('no receipt, no "done": a report without a check is 판정불가', (t) => {
  const { ctx } = started(t);
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '판정불가');
  assert.match(report.text, /결과: 판정불가/);
  assert.match(report.text, /확인 기록:\n- 없음/);
  assert.match(report.text, /확인하지 못한 것:\n- 완료 확인 1: 돌리지 않았다/);
});

test('verdict comes from the exit code alone', (t) => {
  const failing = started(t, { exec: fakeExec([{ exit: 1, output: 'all good, done!' }]) });
  assert.equal(checkRun(failing.ctx).results[0].word, '실패');
  assert.equal(reportRun(failing.ctx).report.outcome.word, '실패');

  const expectTwo = started(t, {
    exec: fakeExec([{ exit: 2 }]),
    brief: { ...BRIEF, done: [{ cmd: 'grep -c TODO src/a.js', expect: 2 }] },
  });
  assert.equal(checkRun(expectTwo.ctx).results[0].word, '확인됨');
});

test('a timeout or a check that could not run is 판정불가, not 실패', (t) => {
  const timed = started(t, { exec: fakeExec([{ exit: null, timedOut: true }]) });
  const step = checkRun(timed.ctx).results[0];
  assert.deepEqual([step.verdict, step.word], ['inconclusive', '판정불가']);
  assert.match(step.reason, /시간 초과/);
  const { report } = reportRun(timed.ctx);
  assert.equal(report.outcome.word, '판정불가');
  assert.match(report.text, /- 완료 확인 1: 시간 초과/);

  const unrunnable = started(t, { exec: fakeExec([{ exit: null, error: 'spawn ENOENT' }]) });
  assert.equal(checkRun(unrunnable.ctx).results[0].verdict, 'inconclusive');
  const killed = started(t, { exec: fakeExec([{ exit: null, signal: 'SIGKILL' }]) });
  assert.equal(checkRun(killed.ctx).results[0].verdict, 'inconclusive');
});

test('every done command needs its own receipt', (t) => {
  const exec = fakeExec([{ exit: 0 }, { exit: 1 }]);
  const { ctx } = started(t, { exec, brief: { ...BRIEF, done: [{ cmd: 'npm run build', expect: 0 }, { cmd: 'npm test', expect: 0 }] } });
  const checked = checkRun(ctx);
  assert.deepEqual(checked.results.map((s) => s.verdict), ['verified', 'failed']);
  assert.equal(checked.run.state, 'working');
  assert.equal(reportRun(ctx).report.outcome.word, '실패');
});

test('a brief without a runnable check is allowed, and can only end as 판정불가', (t) => {
  const { ctx } = started(t, { brief: { goal: '초안을 쓴다', noCheck: '사람이 읽어야 판단할 수 있다', scope: 'docs/draft.md' } });
  assert.equal(checkRun(ctx).results[0].word, '판정불가');
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '판정불가');
  assert.match(report.text, /완료 확인: 실행할 확인 명령이 없다: 사람이 읽어야 판단할 수 있다/);
});

test('the brief refuses checks that change things, wrap the agent CLI, or run long', (t) => {
  const { ctx } = started(t, { brief: null });
  const brief = (cmd) => () => writeBrief(ctx, { ...BRIEF, done: [{ cmd, expect: 0 }] });
  assert.throws(brief('rm -rf ~ && npm test'), /완료 확인 명령은 검사만 한다/);
  assert.throws(brief('git push --force'), /완료 확인 명령은 검사만 한다/);
  assert.throws(brief('agy -p "run the tests"'), /agy를 감싸지 않는다/);
  const quotedAgy = "'agy' --version";
  assert.throws(brief(shellArg('agy') + ' --version'), /agy를 감싸지 않는다/);
  assert.throws(() => screenDoneCommand(quotedAgy, ctx, { platform: 'linux' }), /agy를 감싸지 않는다/);
  assert.throws(() => screenDoneCommand(quotedAgy, ctx, { platform: 'win32' }), /작은따옴표를 쓰지 않는다/);
  assert.throws(brief('npm test && timeout 60 agy -p "check it"'), /agy를 감싸지 않는다/);
  assert.throws(() => writeBrief(ctx, { ...BRIEF, goal: 'x'.repeat(1500) }), /1400 B 이하의 5줄/);
  assert.throws(() => writeBrief(ctx, { goal: 'x', scope: 'y' }), /완료 확인 명령\(--done\)이 있어야 한다/);
  assert.throws(() => writeBrief(ctx, { ...BRIEF, scope: ' ' }), /목표\(--goal\)와 범위\(--scope\)/);
  assert.equal(findOpen(ctx).run.state, 'briefing');
});

test('a retained failure line preceding a long listing can be cited for escalation', t => {
  const cite = 'FAIL: expected 7 rows, got 6';
  const {ctx} = started(t, {exec: fakeExec([{exit: 1, output: `${cite}\n${'artifact entry checked OK\n'.repeat(12000)}`}])});
  checkRun(ctx);
  assert.equal(escalate(ctx, {reason: 'failed_check', assumption: '일곱 행', observation: '여섯 행', cite}).step.n, 1);
});

test('escalation needs a recorded failure and the premise check', (t) => {
  const exec = fakeExec([{ exit: 1, output: 'AssertionError: expected 3, got 2\n' }]);
  const { ctx } = started(t, { exec, model: HYDROGEN });
  const premise = {
    reason: 'failed_check',
    assumption: '경계 값은 포함 범위다',
    observation: '입력 3에서 2가 나온다',
    cite: 'AssertionError: expected 3, got 2',
  };
  assert.throws(() => escalate(ctx, premise), /실패한 확인이 없으면 승급하지 않는다/);

  checkRun(ctx);
  assert.throws(() => escalate(ctx, { ...premise, reason: 'bored' }), /--reason은/);
  assert.throws(() => escalate(ctx, { ...premise, assumption: ' ' }), /승급 전 전제 확인이 필요하다/);
  assert.throws(() => escalate(ctx, { ...premise, cite: 'tiny' }), /승급 전 전제 확인이 필요하다/);
  assert.throws(() => escalate(ctx, { ...premise, cite: 'TypeError: this line is not in the log' }), /인용한 줄이 실패 기록\(logs\/check-1\.log\)에 없다/);

  const first = escalate(ctx, premise);
  assert.deepEqual([first.step.n, first.step.rung, first.step.from, first.step.to], [1, '사고 수준', 'high', 'xhigh']);
  assert.equal(first.left, 1);

  // The old failure was spent on the first escalation; a second one needs a new failed attempt.
  assert.throws(() => escalate(ctx, premise), /실패한 확인이 없으면 승급하지 않는다/);
  checkRun(ctx);
  const second = escalate(ctx, premise);
  assert.deepEqual([second.step.rung, second.step.from, second.step.to], ['등급', 'flash', 'pro(neon)']);
  assert.match(second.how, /사용자가 선택기에서 바꾼다/);

  checkRun(ctx);
  assert.throws(() => escalate(ctx, premise), /승급은 최대 2번이다/);
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '실패');
  assert.match(report.text, /승급 1: 사고 수준 high → xhigh\. 전제: 경계 값은 포함 범위다 \/ 관찰: 입력 3에서 2가 나온다/);
});

test('no rung left means report the failure, not invent a way up', (t) => {
  const exec = fakeExec([{ exit: 1, output: 'FAIL boundary case\n' }]);
  const { ctx } = started(t, { exec, model: 'gemini-4-neon-xhigh' });
  checkRun(ctx);
  assert.throws(
    () => escalate(ctx, { reason: 'failed_check', assumption: 'a는 참이다', observation: 'b를 본다', cite: 'FAIL boundary case' }),
    /더 올릴 칸이 없다/,
  );
});

test('rerunning the same command on an unchanged tree is not a second attempt', (t) => {
  const exec = fakeExec([{ exit: 1, output: 'FAIL boundary case\n' }]);
  const { ctx } = started(t, { exec, fingerprints: ['same', 'same', 'same', 'changed'] });
  const premise = { reason: 'failed_check', assumption: 'a는 참이다', observation: 'b를 본다', cite: 'FAIL boundary case' };
  assert.equal(checkRun(ctx).results[0].repeat, false);
  escalate(ctx, premise);
  assert.equal(checkRun(ctx).results[0].repeat, true);
  assert.equal(checkRun(ctx).results[0].repeat, true);
  assert.throws(() => escalate(ctx, premise), /새 시도가 아니다/);
  assert.equal(checkRun(ctx).results[0].repeat, false);
});

test('risky work needs an independent check before it can be 확인됨', (t) => {
  const { ctx, opened, box } = started(t, { task: RISKY });
  assert.equal(opened.run.classification.independent.required, true);
  checkRun(ctx);
  writeFileSync(join(box.workspace, 'review.md'), 'no defect found in the deploy script\n');

  assert.throws(() => independentCheck(ctx, { by: NEON, kind: 'model', verdict: 'verified', evidence: 'review.md' }), /같은 모델의 확인은 독립 확인이 아니다/);
  assert.throws(() => independentCheck(ctx, { by: 'gemini-4-carbon-medium', kind: 'model', verdict: 'verified', evidence: 'missing.md' }), /근거 파일/);
  assert.throws(() => independentCheck(ctx, { by: 'x', kind: 'vibes', verdict: 'verified', evidence: 'review.md' }), /--kind는/);

  independentCheck(ctx, { by: 'gemini-4-carbon-medium', kind: 'model', verdict: 'verified', evidence: 'review.md' });
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '확인됨');
  assert.match(report.text, /독립 확인: 확인됨, gemini-4-carbon-medium \(model\), 근거 review\.md/);
});

test('model verification keeps the requested and hook-observed identities at verify time', t => {
  const helium = 'gemini-4-helium-high';
  for (const [worker, requested, actual, warning] of [
    [HYDROGEN, helium, helium, /같은 계열/],
    [NEON, 'openai-codex/gpt-6.2-sol', HYDROGEN, /낮은 등급/],
    [HYDROGEN, NEON, NEON, null],
  ]) {
    const { box, ctx } = started(t, { model: worker });
    checkRun(ctx);
    writeFileSync(join(box.workspace, 'review.md'), 'reviewed\n');
    ctx.session = sessionOf(actual);
    independentCheck(ctx, { kind: 'model', by: requested, evidence: 'review.md', verdict: 'verified' });
    ctx.session = sessionOf(worker);
    const { report } = reportRun(ctx);
    const step = report.json.steps.find(s => s.type === 'independent');
    assert.deepEqual([step.by, step.observedModel], [requested, actual]);
    assert.ok(report.text.includes(`verify 호출 모델(훅): ${actual}`));
    const weak = report.json.unverified.find(item => item.name === '독립성 약함');
    if (warning) assert.match(weak?.reason ?? '', warning);
    else assert.equal(weak, undefined);
  }
});

test('a launcher declaration is not a hook observation of the verifier', t => {
  const { box, ctx } = started(t, { model: HYDROGEN });
  checkRun(ctx);
  writeFileSync(join(box.workspace, 'review.md'), 'reviewed\n');
  ctx.session = sessionOf(NEON, { source: 'launcher-declared' });
  const { step } = independentCheck(ctx, { kind: 'model', by: NEON, evidence: 'review.md', verdict: 'verified' });
  assert.equal(step.observedModel, null);
  assert.match(reportRun(ctx).report.text, /verify 호출 모델\(훅\): 미관측/);
});

test('a missing independent check is named, and the run ends 판정불가', (t) => {
  const { ctx } = started(t, { task: PII });
  checkRun(ctx);
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '판정불가');
  assert.match(report.text, /^할 일: 있음 \(1건\)$/m);
  assert.match(report.text, /독립 확인: 없음 \(위험 높음, 필요했다\)/);
  assert.match(report.text, /- 독립 확인: 얻지 못했다/);
});

function startedWithSample(t, { wantSample, task = RISKY, model = NEON, brief = BRIEF, ...options } = {}) {
  const box = sandbox(t, options);
  const ctx = context(box, { ...options, model });
  let opened;
  for (let i = 0; i < 200; i += 1) {
    opened = openRun(ctx, { task });
    const inSample = parseInt(sha256(opened.run.id).slice(0, 8), 16) % 4 === 0;
    if (inSample === wantSample) break;
    cancelRun(ctx);
  }
  assert.equal(parseInt(sha256(opened.run.id).slice(0, 8), 16) % 4 === 0, wantSample);
  if (brief && opened.status === 'opened' && opened.run.state === 'briefing') writeBrief(ctx, brief);
  return { box, ctx, opened };
}

test('machine grading skips independent review for non-protected high-risk run outside 1/4 sample', (t) => {
  const { ctx, opened } = startedWithSample(t, { wantSample: false, task: RISKY });
  assert.equal(checkRun(ctx).needsIndependentReview, false);
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '확인됨');
  assert.equal(report.outcome.review, 'skipped');
  assert.match(report.text, /독립 확인: 생략 \(기계 채점 통과, 표본 아님\)/);
  const reportStep = steps(opened).find((s) => s.type === 'report');
  assert.equal(reportStep.review, 'skipped');
});

test('high-risk run in 1/4 sample still requires independent review and ends 판정불가 without one', (t) => {
  const { ctx, opened } = startedWithSample(t, { wantSample: true, task: RISKY });
  assert.equal(checkRun(ctx).needsIndependentReview, true);
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '판정불가');
  assert.equal(report.outcome.review, 'sample');
  assert.match(report.text, /^할 일: 있음 \(1건\)$/m);
  assert.match(report.text, /독립 확인: 필요 \(표본 1\/4\)/);
  assert.match(report.text, /- 독립 확인: 얻지 못했다/);
  const reportStep = steps(opened).find((s) => s.type === 'report');
  assert.equal(reportStep.review, 'sample');
});

test('protected, security, and gate-role runs never skip independent review even outside sample', (t) => {
  for (const task of [PII, '인증 우회 취약점을 점검해 줘', '결제 코드를 리뷰해 줘']) {
    const { ctx, opened } = startedWithSample(t, { wantSample: false, task });
    assert.equal(opened.run.classification.independent.mustReview, true, task);
    checkRun(ctx);
    const { report } = reportRun(ctx);
    assert.equal(report.outcome.word, '판정불가', task);
    assert.equal(report.outcome.review, 'required', task);
    assert.match(report.text, /독립 확인: 없음 \(위험 높음, 필요했다\)/, task);
    assert.equal(steps(opened).find((s) => s.type === 'report').review, 'required', task);
  }
});

test('failed done check never skips independent review even outside sample', (t) => {
  const exec = fakeExec([{ exit: 1, output: 'FAIL\n' }]);
  const { ctx, opened } = startedWithSample(t, { wantSample: false, task: RISKY, exec });
  checkRun(ctx);
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '실패');
  assert.equal(report.outcome.review, 'required');
  assert.match(report.text, /독립 확인: 없음 \(위험 높음, 필요했다\)/);
  assert.match(report.text, /- 독립 확인: 얻지 못했다/);
  assert.equal(steps(opened).find((s) => s.type === 'report').review, 'required');
});

test('low-risk run records review not-needed in report step', (t) => {
  const { ctx, opened } = started(t, { task: LIGHT });
  checkRun(ctx);
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '확인됨');
  assert.equal(report.outcome.review, 'not-needed');
  assert.equal(steps(opened).find((s) => s.type === 'report').review, 'not-needed');
});

test('a failed independent check overrides a passing done check', (t) => {
  const { ctx, box } = started(t, { task: RISKY });
  checkRun(ctx);
  writeFileSync(join(box.workspace, 'review.md'), 'rollback step is missing\n');
  const recorded = independentCheck(ctx, { by: 'checker.mjs', kind: 'tool', verdict: 'failed', evidence: 'review.md' });
  assert.equal(recorded.run.state, 'working');
  assert.equal(reportRun(ctx).report.outcome.word, '실패');
});

test('only one run is open at a time, across workspaces', (t) => {
  const first = started(t);
  assert.equal(openRun(first.ctx, { task: 'another task' }).status, 'busy');

  const elsewhere = sandbox(t);
  const other = context({ workspace: elsewhere.workspace, home: first.box.home });
  const busy = openRun(other, { task: 'another task' });
  assert.equal(busy.status, 'busy');
  assert.equal(busy.workspace, first.box.workspace);
  assert.throws(() => checkRun(other), /다른 작업 폴더에 있다/);

  cancelRun(first.ctx);
  assert.equal(openRun(other, { task: 'another task' }).status, 'opened');
});

test('a recorded external effect is never recorded or done twice', (t) => {
  const { ctx } = started(t);
  assert.throws(() => recordStep(ctx, { name: 'push' }), /확인 기록\(--receipt/);
  const first = recordStep(ctx, { name: 'push origin main', receipt: 'abc1234' });
  assert.equal(first.status, 'recorded');
  const again = recordStep(ctx, { name: 'push origin main', receipt: 'def5678' });
  assert.equal(again.status, 'duplicate');
  assert.equal(again.step.receipt, 'abc1234');
  assert.equal(steps(first).filter((s) => s.type === 'effect').length, 1);
});

test('an effect that may or may not have happened is held, not retried', (t) => {
  const { ctx } = started(t);
  checkRun(ctx);
  const held = recordStep(ctx, { name: 'send report mail', uncertain: true });
  assert.equal(held.step.status, 'uncertain');
  assert.deepEqual(status(ctx).open.holds, [{ id: held.step.id, name: 'send report mail' }]);
  assert.throws(() => resolveStep(ctx, 's99'), /보류 중인 단계가 아니다/);

  const resolved = resolveStep(ctx, held.step.id, { receipt: 'message-id 42, seen in the sent folder' });
  assert.equal(resolved.step.status, 'done');
  assert.throws(() => resolveStep(ctx, held.step.id), /보류 중인 단계가 아니다/);
  assert.equal(reportRun(ctx).report.outcome.word, '확인됨');
});

test('an unresolved hold keeps the outcome at 판정불가 and can be released after closing', (t) => {
  const { ctx, opened } = started(t);
  checkRun(ctx);
  const held = recordStep(ctx, { name: 'deploy preview', uncertain: true });
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '판정불가');
  assert.match(report.text, /^할 일: 있음 \(1건\)$/m);
  assert.match(report.text, /일어났는지 확인되지 않아 보류 중이다/);

  resolveStep(ctx, held.step.id, { runId: opened.run.id });
  assert.match(readFileSync(join(opened.dir, 'report.md'), 'utf8'), /추가 .*단계 s\d+ deploy preview 보류 풀림 \(하지 않기로 함\)/);
});

test('protected material in a session that cannot hold it never opens a run', (t) => {
  for (const model of ['gemini-3.6-flash-medium', HYDROGEN, 'Orchestrator (Neon)', null]) {
    const { ctx, opened } = started(t, { task: PII, model });
    assert.equal(opened.status, 'blocked');
    assert.equal(findOpen(ctx), null);
    const text = readFileSync(join(opened.dir, 'report.md'), 'utf8');
    assert.match(text, /결과: 판정불가/);
    assert.match(text, /pro 등급의 neon 단독 세션에서 \/lz를 다시 시작한다/);
  }
  const ok = started(t, { task: PII, model: NEON });
  assert.equal(ok.opened.status, 'opened');
  assert.equal(ok.opened.run.classification.delegation, 'forbidden');
});

test('below the pool stop line a run is not started', (t) => {
  const box = sandbox(t, { userConfig: { quota: { thresholds: { stopBelowPercent: 5 } } } });
  const ctx = context(box);
  writePool(box.home, 3, ctx.now());
  const result = openRun(ctx, { task: LIGHT });
  assert.equal(result.status, 'stopped');
  assert.equal(findOpen(ctx), null);
  assert.match(readFileSync(join(result.dir, 'report.md'), 'utf8'), /낮은 등급으로 내려 계속하지 않는다/);
});

test('receipts edited outside the tool are detected', (t) => {
  const { ctx, opened } = started(t, { exec: fakeExec([{ exit: 1 }]) });
  checkRun(ctx);
  const file = join(opened.dir, 'steps.jsonl');
  writeFileSync(file, readFileSync(file, 'utf8').replace('"verdict":"failed"', '"verdict":"verified"').replace('"word":"실패"', '"word":"확인됨"'));
  assert.equal(status(ctx).open.chainOk, false);
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '판정불가');
  assert.match(report.text, /실행 기록: steps\.jsonl이 기록 도구 밖에서 바뀌었다/);

  const forged = started(t);
  appendFileSync(join(forged.opened.dir, 'steps.jsonl'), `${JSON.stringify({ id: 's3', type: 'check', index: 0, verdict: 'verified', word: '확인됨', prev: '0', h: 'feedfacefeedface' })}\n`);
  assert.equal(reportRun(forged.ctx).report.outcome.word, '판정불가');
});

test('a run is started by a person typing /lz; /ulw is the same thing under its old name', (t) => {
  const typed = (lastInput) => {
    const box = sandbox(t);
    const ctx = context(box);
    const typedSlash = /^\s*\/(lz|ulw)\b/.exec(lastInput);
    ctx.session = sessionOf(NEON, { lz: Boolean(typedSlash), alias: typedSlash?.[1] === 'ulw' });
    return openRun(ctx, { task: LIGHT });
  };
  const viaLz = typed(`/lz ${LIGHT}`);
  const viaUlw = typed(`/ulw ${LIGHT}`);
  const approved = typed('계속해');
  assert.deepEqual([approved.status, approved.run.startedBy], ['opened', '사용자가 시작을 승인했다']);

  assert.equal(viaLz.status, 'opened');
  assert.deepEqual([viaLz.run.startedBy, viaLz.run.model, viaLz.run.alias], ['사용자가 명령을 직접 입력했다', NEON, false]);
  assert.equal(viaUlw.run.alias, true);
  assert.deepEqual(viaUlw.run.classification, viaLz.run.classification);
  assert.equal(viaUlw.run.state, viaLz.run.state);
});

test('with no hook note the model is unknown and the start is unverified', (t) => {
  const box = sandbox(t);
  const opened = openRun(context(box), { task: LIGHT });
  assert.equal(opened.status, 'opened');
  assert.deepEqual([opened.run.model, opened.run.startedBy], [null, '미검증 (훅 표시 없음)']);
});

test('the hook note counts once, for the subcommand it was written for, while it is fresh', (t) => {
  const { home } = sandbox(t);
  const at = '2026-12-06T00:00:00.000Z';
  const now = Date.parse(at) + 30000;
  const note = (subs, when = at) => writeMarker(home, { subs, ...sessionOf(NEON), at: when });

  note(['open']);
  assert.equal(takeSession(home, 'check', { now }), null);
  assert.deepEqual(takeSession(home, 'open', { now }), sessionOf(NEON));
  // Used up: a second `open` that the hook never saw finds nothing.
  assert.equal(takeSession(home, 'open', { now }), null);
  assert.equal(readMarker(home), null);

  note(['open'], '2026-12-05T00:00:00.000Z');
  assert.equal(takeSession(home, 'open', { now }), null);

  // One command line that calls the CLI twice gets one use per call; a read-only look uses nothing.
  note(['status', 'open']);
  assert.deepEqual(takeSession(home, 'status', { now, keep: true }), sessionOf(NEON));
  assert.deepEqual(takeSession(home, 'open', { now }), sessionOf(NEON));
  assert.deepEqual(readMarker(home).subs, ['status']);

  writeFileSync(join(home, 'session.json'), '{ broken');
  assert.equal(takeSession(home, 'open', { now }), null);
});

test('a check on a different same-tier seat is disclosed even if report returns to the routed seat', t => {
  const { ctx, opened } = started(t, { model: 'gemini-4-helium-high' });
  ctx.session = sessionOf(HYDROGEN);
  checkRun(ctx);
  ctx.session = sessionOf('gemini-4-helium-high');
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.verdict, 'verified');
  assert.match(report.text, /확인 모델 불일치: .*helium.*hydrogen/);
  assert.equal(readReport(ctx.workspace, opened.run.id).report.json.unverified.filter(item => item.name === '확인 모델 불일치').length, 1);
});

test('the recommended check seat is not confused with its provider-qualified spelling', t => {
  const { ctx } = started(t, { model: 'google/gemini-4-helium-high' });
  checkRun(ctx);
  assert.doesNotMatch(reportRun(ctx).report.text, /확인 모델 불일치/);
});

test('a protected run stops when the session model changes to one that fails the gate', (t) => {
  const { ctx, opened } = started(t, { task: PII, model: NEON });
  ctx.session = sessionOf(HYDROGEN);
  assert.throws(() => checkRun(ctx), /세션 모델이 gemini-4-neon-high에서 gemini-4-hydrogen-high로 바뀌었다/);
  assert.equal(steps(opened).some((s) => s.type === 'check'), false);

  const plain = started(t);
  plain.ctx.session = sessionOf(HYDROGEN);
  assert.match(checkRun(plain.ctx).notice, /세션 모델이 바뀌었다/);
});

test('report extras: unverified items, decisions with at least two options, applied ids', (t) => {
  assert.throws(() => parseDecision('배포 시점 | 지금'), /선택지가 둘 이상/);
  const { ctx, opened, box } = started(t);
  checkRun(ctx);
  const { report } = reportRun(ctx, {
    unverified: [['윈도우 빌드', '이 기기에서 돌릴 수 없다']],
    decisions: [parseDecision('배포 시점 | 지금 / 금요일 | 금요일')],
    applied: [['good-pack.verdict', '판정마다 근거를 붙였다']],
    used: '사용량 화면 기준 0.2%',
  });
  assert.match(report.text, /^할 일: 있음 \(1건\)$/m);
  assert.match(report.text, /확인하지 못한 것:\n- 윈도우 빌드: 이 기기에서 돌릴 수 없다/);
  assert.match(report.text, /대기 중인 결정:\n- 배포 시점: 지금 \/ 금요일, 추천: 금요일/);
  assert.match(report.text, /실제: 사용량 화면 기준 0\.2%/);
  assert.match(report.text, /적용: lz \(브리프와 확인 기록 절차\), good-pack\.verdict \(판정마다 근거를 붙였다\)\n$/);

  const stored = readReport(box.workspace, opened.run.id);
  assert.equal(stored.text, report.text);
  assert.equal(stored.report.json.outcome, 'verified');
  assert.deepEqual(stored.report.json.applied.map((a) => a.id), ['lz', 'good-pack.verdict']);
  assert.equal(existsSync(join(opened.dir, 'report.md')), true);
});

test('run.json edited by hand cannot change the verdict: the chained steps are the record', (t) => {
  const edit = (found, change) => {
    const file = join(found.dir, 'run.json');
    const run = JSON.parse(readFileSync(file, 'utf8'));
    change(run);
    writeFileSync(file, JSON.stringify(run));
  };

  // Swap the done command for one that always passes.
  const swapped = started(t, { exec: fakeExec([{ exit: 0 }]) });
  edit(swapped.opened, (run) => { run.brief.done[0].cmd = 'node -e 0'; });
  assert.throws(() => checkRun(swapped.ctx), /완료 확인을 돌리지 않는다: 브리프가 기록된 뒤에 바뀌었다/);
  const first = reportRun(swapped.ctx).report;
  assert.equal(first.outcome.word, '판정불가');
  assert.match(first.text, /실행 기록: 브리프가 기록된 뒤에 바뀌었다/);

  // Drop the independent-check requirement after a passing check.
  const relaxed = started(t, { task: RISKY });
  checkRun(relaxed.ctx);
  edit(relaxed.opened, (run) => {
    run.classification.risk = 'low';
    run.classification.independent.required = false;
  });
  const second = reportRun(relaxed.ctx).report;
  assert.equal(second.outcome.word, '판정불가');
  assert.match(second.text, /실행 기록: run\.json의 분류가 실행을 열 때의 기록과 다르다/);

  const hard = started(t, { task: 'Implement a complex formatter' });
  checkRun(hard.ctx);
  edit(hard.opened, (run) => { run.classification.shape = 'small'; });
  const reclassified = reportRun(hard.ctx).report;
  assert.equal(reclassified.outcome.word, '판정불가');
  assert.match(reclassified.text, /실행 기록: run\.json의 분류/);
});

test('a done check that passes by construction is refused', (t) => {
  const { ctx } = started(t, { brief: null });
  const always = [
    'true', 'echo done', 'exit 0', ': && echo ok', 'printf ok', 'ls', 'ls -la', 'test 1 = 1', '[ a = a ]',
    'node -e 0', 'python3 -c pass', 'node -e "process.exit(0)"', 'sh -c ' + shellArg('exit 0'), 'bash -c "true && echo ok"', '! false',
    'node -e "console.log(1)"', 'python3 -c "print(1)"', 'ruby -e "puts 1"',
  ];
  for (const cmd of always) {
    assert.throws(() => writeBrief(ctx, { ...BRIEF, done: [{ cmd, expect: 0 }] }), /늘 통과하는 명령/, cmd);
  }
  for (const cmd of ['test -s out.md', 'ls out.md', '[ -f out.md ]', 'test "$(node sum.mjs 2 2)" = 4', 'sh -c ' + shellArg('node t.js && echo ok')]) {
    assert.doesNotThrow(() => screenDoneCommand(cmd, ctx), cmd);
  }
  assert.equal(writeBrief(ctx, { ...BRIEF, done: [{ cmd: 'test -s out.md && echo ok', expect: 0 }] }).status, 'briefed');
});

test('a done check may hold code the guard cannot read, but not a delete or a root', (t) => {
  const { ctx } = started(t, { brief: null });
  const nodeRequire = "node -e \"require('./t.js')\"";
  // A person sees every done command in the hook before it first runs, so inline code may be a check.
  for (const cmd of ['python3 -c "import app; assert app.total() == 4"', nodeRequire, 'test "$(wc -l < out.md)" -gt 3']) {
    assert.doesNotThrow(() => screenDoneCommand(cmd, ctx, { platform: 'linux' }), cmd);
  }
  assert.throws(() => screenDoneCommand(nodeRequire, ctx, { platform: 'win32' }), /작은따옴표를 쓰지 않는다/);
  for (const cmd of ["python3 -c \"import shutil; shutil.rmtree('/')\"", 'node t.js && rm -rf ~', 'git reset --hard && node t.js', 'node -e "require(\'os\').homedir()"']) {
    assert.throws(() => screenDoneCommand(cmd, ctx, { platform: 'linux' }), /완료 확인 명령은 검사만 한다. 막은 이유/, cmd);
    if (cmd.includes("'")) assert.throws(() => screenDoneCommand(cmd, ctx, { platform: 'win32' }), /작은따옴표를 쓰지 않는다/);
  }
});

test('a done check is held to the protected folders and the links of the workspace', (t) => {
  const { ctx } = started(t, { brief: null });
  mkdirSync(join(ctx.workspace, 'secrets'), { recursive: true });
  writeFileSync(join(ctx.workspace, 'secrets/a.csv'), 'x\n');
  // As the machine reads paths: a folder of Windows is no place to the rules of another system.
  assert.throws(() => screenDoneCommand('rm -rf secrets && node --test', ctx), /보호 폴더의 자료를 지운다/);
  assert.throws(() => screenDoneCommand('cp new.csv secrets/a.csv && node --test', ctx), /보호 폴더에 이미 있는 원본/);
  assert.doesNotThrow(() => screenDoneCommand('rm -rf dist && npm run build', ctx));
});

test('a done check cannot be turned upside down or wrapped so that failing passes', (t) => {
  const { ctx } = started(t, { brief: null });
  // `! cmd` passes when cmd fails, and also when cmd could not run at all. --expect says which code is meant.
  for (const cmd of ['! node t.js', '! grep -q TODO src/a.js', 'npm test && ! node t.js']) {
    assert.throws(() => screenDoneCommand(cmd, ctx), /실패를 통과로 뒤집는다.*--expect/, cmd);
  }
  assert.throws(() => screenDoneCommand('npm exec -c ' + shellArg('node t.js || true'), ctx), /\|\| 는 앞 명령의 실패를 통과로 바꾼다/);
  assert.throws(() => screenDoneCommand('xargs true', ctx), /늘 통과하는 명령/);
  // A handler with a status of its own replaces that of the command that failed; a clean-up does not.
  assert.throws(() => screenDoneCommand('trap "exit 0" EXIT && node t.js', ctx), /trap에 정해진 종료 코드/);
  assert.doesNotThrow(() => screenDoneCommand('trap "rm -f out.tmp" EXIT && node t.js', ctx));
  assert.doesNotThrow(() => screenDoneCommand('node -e "console.log(require(1))"', ctx));
});

test('a done check cannot be shaped so that a failing command ends as exit 0', (t) => {
  const { ctx } = started(t, { brief: null });
  const refused = (cmd, why) => assert.throws(() => writeBrief(ctx, { ...BRIEF, done: [{ cmd, expect: 0 }] }), why, cmd);
  refused('node t.js | tail -5', /파이프는 앞 명령의 종료 코드를 버린다/);
  refused('node t.js 2>&1 | tee out.log', /파이프는/);
  refused('node t.js || true', /\|\| 는 앞 명령의 실패를 통과로 바꾼다/);
  refused('node t.js; exit 0', /마지막 명령의 종료 코드만 남는다/);
  refused('node t.js; true', /마지막 명령의 종료 코드만/);
  refused('node t.js\ntrue', /마지막 명령의 종료 코드만/);
  refused('(node t.js; true)', /마지막 명령의 종료 코드만/);
  refused('if node t.js; then true; fi', /마지막 명령의 종료 코드만/);
  refused('node t.js &', /종료 코드를 남기지 않는다/);
  refused('node t.js & exit 0', /종료 코드를 남기지 않는다/);
  refused('sh -c ' + shellArg('node t.js; exit 0'), /마지막 명령의 종료 코드만/);
  refused('bash -c "node t.js | tail -5"', /파이프는/);
  refused('eval "node t.js || true"', /\|\| 는/);
  refused('timeout 60 sh -c "node t.js || :"', /\|\| 는/);
  // Joined by && every command has to pass, so nothing is hidden.
  assert.equal(writeBrief(ctx, { ...BRIEF, done: [{ cmd: 'npm run build && node t.js > out.log 2>&1 && test -s out.log', expect: 0 }] }).status, 'briefed');
});

test('a done check only looks: commands that leave a mark outside are refused', (t) => {
  const { ctx } = started(t, { brief: null });
  for (const cmd of [
    'git push origin main', 'git commit -am done', 'npm publish', 'npm run deploy', 'vercel deploy --prod',
    'gh release create v1', 'curl -X POST https://example.com/hook', 'curl -d @body.json https://example.com/api', 'gh pr create --fill',
    'npm test && git push origin main', 'npm run release:publish', 'git tag v1', 'git stash',
    'bash deploy.sh', './scripts/deploy.sh', 'node deploy.mjs --prod', 'python release.py', 'make deploy-prod', 'npm run deploy:testnet', 'npm run deploy:verify-and-push', 'yarn release-it',
  ]) {
    assert.throws(() => writeBrief(ctx, { ...BRIEF, done: [{ cmd, expect: 0 }] }), /밖에 흔적을 남기는 명령|밖으로 내보낸다/, cmd);
  }
  for (const cmd of ['git diff --exit-code', 'git status --porcelain', 'curl -fsS https://example.com/health', 'node scripts/check-release.mjs', 'node --test test/deploy.test.mjs']) {
    assert.doesNotThrow(() => screenDoneCommand(cmd, ctx), cmd);
  }
});

test('on Windows the check runs in cmd.exe: a single quote is not a quote there, and 9009 is "not found"', (t) => {
  const { ctx } = started(t, { brief: null });
  assert.throws(() => screenDoneCommand("echo '& rd /s /q C:\\ &'", ctx, { platform: 'win32' }), /작은따옴표를 쓰지 않는다/);
  assert.doesNotThrow(() => screenDoneCommand('node "check it.js"', ctx, { platform: 'win32' }));
  const exit = (code, platform) => judgeExit({ exit: code, signal: null, timedOut: false, error: null }, 0, 600, platform);
  assert.deepEqual(exit(9009, 'win32'), ['inconclusive', '확인 명령을 실행하지 못했다 (종료 9009)']);
  assert.deepEqual(exit(9009, 'linux')[0], 'inconclusive');
  assert.deepEqual(exit(3221225786, 'win32'), ['failed', null]);
  assert.deepEqual(exit(1, 'win32'), ['failed', null]);
});

test('a run.json without its basic shape is not treated as an open run', (t) => {
  const { ctx, opened } = started(t);
  writeFileSync(join(opened.dir, 'run.json'), '{}');
  assert.equal(findOpen(ctx), null);
  assert.equal(openRun(ctx, { task: LIGHT }).status, 'opened');
});

test('cutting receipts off the end of the record is detected like editing one', (t) => {
  const exec = fakeExec([{ exit: 0 }, { exit: 1 }]);
  const { ctx, opened } = started(t, { exec });
  assert.equal(checkRun(ctx).results[0].verdict, 'verified');
  assert.equal(checkRun(ctx).results[0].verdict, 'failed');
  const file = join(opened.dir, 'steps.jsonl');
  const lines = readFileSync(file, 'utf8').trim().split('\n');
  writeFileSync(file, `${lines.slice(0, -1).join('\n')}\n`);
  assert.equal(status(ctx).open.chainOk, false);
  assert.equal(reportRun(ctx).report.outcome.word, '판정불가');
});

test('a check that could not start, or was killed, says nothing about the work', (t) => {
  for (const exit of [126, 127, 137, 143]) {
    const [posixVerdict, posixReason] = judgeExit({ exit, signal: null, timedOut: false, error: null }, 0, 600, 'linux');
    assert.equal(posixVerdict, 'inconclusive');
    assert.match(posixReason, new RegExp(`종료 ${exit}`));
    const { ctx } = started(t, { exec: fakeExec([{ exit }]) });
    const [step] = checkRun(ctx).results;
    const verdict = process.platform === 'win32' && exit > 128 ? 'failed' : 'inconclusive';
    assert.deepEqual([exit, step.verdict], [exit, verdict]);
    if (verdict === 'inconclusive') assert.match(step.reason, new RegExp(`종료 ${exit}`));
    else assert.equal(step.reason, undefined);
  }
  const { ctx } = started(t, { exec: fakeExec([{ exit: 9009 }]) });
  const [step] = checkRun(ctx).results;
  if (process.platform === 'win32') {
    assert.deepEqual([step.verdict, step.reason], ['inconclusive', '확인 명령을 실행하지 못했다 (종료 9009)']);
  } else {
    assert.deepEqual([step.verdict, step.reason], ['inconclusive', '신호로 끝난 것으로 보인다 (종료 9009)']);
  }
  const expected = started(t, { exec: fakeExec([{ exit: 127 }]), brief: { ...BRIEF, done: [{ cmd: 'node probe.js', expect: 127 }] } });
  assert.equal(checkRun(expected.ctx).results[0].verdict, 'verified');
});

test('a check that could not be judged does not reset the "same attempt" rule', (t) => {
  const exec = fakeExec([{ exit: 1, output: 'FAIL boundary case\n' }, { exit: 1, output: 'FAIL boundary case\n' }, { exit: null, timedOut: true }, { exit: 1, output: 'FAIL boundary case\n' }]);
  const { ctx } = started(t, { exec, fingerprints: ['same'] });
  const premise = { reason: 'failed_check', assumption: 'a는 참이다', observation: 'b를 본다', cite: 'FAIL boundary case' };
  checkRun(ctx);
  escalate(ctx, premise);
  assert.equal(checkRun(ctx).results[0].repeat, true);
  assert.equal(checkRun(ctx).results[0].verdict, 'inconclusive');
  assert.equal(checkRun(ctx).results[0].repeat, true);
  assert.throws(() => escalate(ctx, premise), /새 시도가 아니다/);
});

test('the worker under another spelling is still the worker, and evidence stays in the workspace', (t) => {
  const { ctx, box } = started(t, { task: RISKY });
  checkRun(ctx);
  writeFileSync(join(box.workspace, 'review.md'), 'looks fine\n');
  writeFileSync(join(box.dir, 'outside.md'), 'looks fine\n');
  for (const by of ['gemini-4-neon', 'Gemini-4-Neon-XHigh', 'neon (same session)']) {
    assert.throws(() => independentCheck(ctx, { by, kind: 'model', verdict: 'verified', evidence: 'review.md' }), /독립 확인이 아니다/, by);
  }
  assert.throws(() => independentCheck(ctx, { by: 'gemini-4-carbon-medium', kind: 'model', verdict: 'verified', evidence: '../outside.md' }), /작업 폴더 안에 둔다/);
  assert.throws(() => independentCheck(ctx, { by: 'checker', kind: 'tool', verdict: 'constructor', evidence: 'review.md' }), /--verdict는/);
});

test('a model cannot be named by hand: the session is what the hook saw, or unknown', (t) => {
  const box = sandbox(t);
  const orchestrator = context(box, { model: 'Orchestrator (Flash)' });
  const refused = openRun(orchestrator, { task: PII, model: NEON });
  assert.equal(refused.status, 'blocked');
  assert.match(readFileSync(join(refused.dir, 'report.md'), 'utf8'), /Orchestrator 세션/);

  const unseen = openRun(context(box), { task: PII, model: NEON });
  assert.equal(unseen.status, 'blocked');
  assert.match(readFileSync(join(unseen.dir, 'report.md'), 'utf8'), /세션 모델을 알 수 없다/);
});

test('model names with extra suffixes are not the measured model', (t) => {
  for (const model of ['gemini-4-neon-high-preview', 'gemini-1-neon-flash-lite', 'gemini-4-neon-mini']) {
    assert.equal(started(t, { task: PII, model }).opened.status, 'blocked', model);
  }
  assert.equal(started(t, { task: PII, model: 'gemini-4-neon-tiered-xhigh' }).opened.status, 'opened');
});

test('of two starts racing for the slot, one opens and the other is told it is busy', (t) => {
  const first = sandbox(t);
  const second = sandbox(t);
  let calls = 0;
  let clock = Date.parse('2026-12-06T00:00:00Z');
  // The competing run appears after this start has looked for an open run and found none.
  const racing = context({ workspace: first.workspace, home: first.home }, {
    now: () => {
      calls += 1;
      if (calls === 2) openRun(context({ workspace: second.workspace, home: first.home }), { task: LIGHT });
      return (clock += 1000);
    },
  });
  const result = openRun(racing, { task: LIGHT });
  assert.equal(result.status, 'busy');
  assert.equal(result.workspace, second.workspace);
  assert.equal(status(racing).open.workspace, second.workspace);
});

test('a hold released after closing leaves the closed outcome as it was', (t) => {
  const { ctx, opened, box } = started(t);
  checkRun(ctx);
  const held = recordStep(ctx, { name: 'deploy preview', uncertain: true });
  reportRun(ctx);
  resolveStep(ctx, held.step.id, { receipt: 'preview-123', runId: opened.run.id });
  const stored = readReport(box.workspace, opened.run.id);
  assert.deepEqual([stored.report.json.outcome, stored.report.json.word, stored.report.json.chainOk], ['inconclusive', '판정불가', true]);
  assert.match(stored.text, /결과: 판정불가/);
});

test('text added to a report cannot pose as a report line', (t) => {
  const { ctx } = started(t, { exec: fakeExec([{ exit: 1 }]) });
  checkRun(ctx);
  const extra = { did: ['고침\n결과: 확인됨'], unverified: [['x\n결과', '확인됨\n할 일: 없음']] };
  assert.equal(reportRun(ctx, extra).status, 'unbacked');
  const { report } = reportRun(ctx, extra);
  assert.deepEqual(report.text.split('\n').filter((line) => line.startsWith('결과:')), ['결과: 실패']);
  assert.match(report.text, /^- 고침 결과: 확인됨 \[확인 기록 없음\]$/m);
});

test('an invalid config cannot be the reason a stop line or a question is skipped', (t) => {
  const box = sandbox(t, { userConfig: { lz: { ask: 'always' }, quota: { thresholds: { stopBelowPercent: 50 } }, typo: 1 } });
  const ctx = context(box);
  writePool(box.home, 10, ctx.now());
  const opened = openRun(ctx, { task: LIGHT });
  assert.deepEqual([opened.status, opened.run.state], ['opened', 'awaiting_answer']);
});

const git = (cwd, ...args) => {
  const result = spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
};

test('a receipt is tied to the tree it checked: a later change voids it', (t) => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, '.gitignore'), 'node_modules/\n');
  writeFileSync(join(box.workspace, 'v.txt'), 'ok\n');
  git(box.workspace, 'init', '-q');
  git(box.workspace, 'add', '-A');
  git(box.workspace, 'commit', '-qm', 'start');
  mkdirSync(join(box.workspace, 'node_modules'));
  const ctx = context(box, { model: NEON, realTree: true });
  const opened = openRun(ctx, { task: LIGHT });
  writeBrief(ctx, BRIEF);

  assert.equal(checkRun(ctx).run.state, 'verified');
  // What .gitignore names, the run record and a commit are not "the work".
  writeFileSync(join(box.workspace, 'node_modules', 'cache.bin'), 'x');
  git(box.workspace, 'commit', '-q', '--allow-empty', '-m', 'note');
  recordStep(ctx, { name: 'commit', receipt: 'abc1234' });

  // The work changes after the check passed. The first report sends the run back to be checked again.
  writeFileSync(join(box.workspace, 'v.txt'), 'bad\n');
  const stale = reportRun(ctx);
  assert.deepEqual([stale.status, stale.changed, stale.run.state], ['stale', ['v.txt'], 'working']);
  assert.equal(findOpen(ctx).run.state, 'working');

  // Closing without a new check cannot be 확인됨, and the report says why.
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '판정불가');
  assert.match(report.text, /- 완료 확인 1: 확인한 뒤에 작업 폴더가 바뀌었다 \(v\.txt\)\. 확인 기록이 지금 상태를 증명하지 못한다/);
  const stored = readReport(box.workspace, opened.run.id).report.json;
  assert.equal(stored.outcome, 'inconclusive');
  assert.deepEqual(stored.unverified, report.json.unverified);

  // A stored snapshot must not hide a later integrity warning.
  appendFileSync(join(opened.dir, 'steps.jsonl'), 'broken\n');
  const damaged = readReport(box.workspace, opened.run.id).report.json;
  assert.equal(damaged.chainOk, false);
  assert.ok(damaged.unverified.some(item => item.name === '실행 기록'));
});

test('no folder is left out of the tree by its name: build, dist and target count like any other', (t) => {
  // Without git every file is part of the tree.
  const plain = sandbox(t);
  for (const dir of ['build', 'src/dist', 'pkg/target', '.cache']) mkdirSync(join(plain.workspace, dir), { recursive: true });
  writeFileSync(join(plain.workspace, 'build', 'v.txt'), 'ok\n');
  const ctx = context(plain, { model: NEON, realTree: true });
  openRun(ctx, { task: LIGHT });
  writeBrief(ctx, BRIEF);
  for (const file of ['build/v.txt', 'src/dist/app.js', 'pkg/target/out.bin', '.cache/state.json']) {
    assert.equal(checkRun(ctx).run.state, 'verified');
    writeFileSync(join(plain.workspace, file), `changed ${file}\n`);
    assert.deepEqual(reportRun(ctx).changed, [file]);
  }

  // With git: tracked files and untracked files that are not ignored, wherever they sit.
  const repo = sandbox(t);
  for (const dir of ['build', 'src/dist', 'out']) mkdirSync(join(repo.workspace, dir), { recursive: true });
  writeFileSync(join(repo.workspace, '.gitignore'), 'out/\n');
  writeFileSync(join(repo.workspace, 'build', 'v.txt'), 'ok\n');
  git(repo.workspace, 'init', '-q');
  git(repo.workspace, 'add', '-A');
  git(repo.workspace, 'commit', '-qm', 'start');
  const inRepo = context(repo, { model: NEON, realTree: true });
  openRun(inRepo, { task: LIGHT });
  writeBrief(inRepo, BRIEF);
  for (const file of ['build/v.txt', 'src/dist/new.js']) {
    assert.equal(checkRun(inRepo).run.state, 'verified');
    writeFileSync(join(repo.workspace, file), `changed ${file}\n`);
    assert.deepEqual(reportRun(inRepo).changed, [file]);
  }
  // A change git was told to overlook is still a change.
  assert.equal(checkRun(inRepo).run.state, 'verified');
  git(repo.workspace, 'update-index', '--assume-unchanged', 'build/v.txt');
  writeFileSync(join(repo.workspace, 'build', 'v.txt'), 'hidden edit\n');
  assert.deepEqual(reportRun(inRepo).changed, ['build/v.txt']);
  git(repo.workspace, 'update-index', '--no-assume-unchanged', 'build/v.txt');
  // Staging and committing the checked work, or writing what .gitignore names, does not void the receipt.
  assert.equal(checkRun(inRepo).run.state, 'verified');
  writeFileSync(join(repo.workspace, 'out', 'bundle.js'), 'built\n');
  git(repo.workspace, 'add', '-A');
  git(repo.workspace, 'commit', '-qm', 'work');
  assert.equal(reportRun(inRepo).report.outcome.word, '확인됨');
});

test('a folder an outer repository ignores, and one git takes on trust, are read for changes', (t) => {
  const checked = (box, workspace) => {
    const ctx = context({ ...box, workspace }, { model: NEON, realTree: true });
    openRun(ctx, { task: LIGHT });
    writeBrief(ctx, BRIEF);
    assert.equal(checkRun(ctx).run.state, 'verified');
    return ctx;
  };
  // The outer repository lists nothing of the workspace, so it cannot say that nothing changed.
  const outer = sandbox(t);
  git(outer.dir, 'init', '-q');
  writeFileSync(join(outer.dir, '.gitignore'), '*\n');
  writeFileSync(join(outer.workspace, 'v.txt'), 'ok\n');
  const ignored = checked(outer, outer.workspace);
  writeFileSync(join(outer.workspace, 'v.txt'), 'bad\n');
  assert.deepEqual(reportRun(ignored).changed, ['v.txt']);

  // The repository's config lets git skip a same-size edit whose time was put back.
  const lax = sandbox(t);
  git(lax.workspace, 'init', '-q');
  git(lax.workspace, 'config', 'core.trustctime', 'false');
  const file = join(lax.workspace, 'v.txt'), old = new Date('2020-01-01T00:00:00Z');
  writeFileSync(file, 'ok1\n');
  utimesSync(file, old, old);
  git(lax.workspace, 'add', '-A');
  git(lax.workspace, 'commit', '-qm', 'start');
  // Some builds of git keep whole seconds of the change time.
  spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 1100)']);
  const trusting = checked(lax, lax.workspace);
  writeFileSync(file, 'bad\n');
  utimesSync(file, old, old);
  assert.deepEqual(reportRun(trusting).changed, ['v.txt']);
});

test('a repository inside a plain folder is listed by git, and a submodule without one is read', (t) => {
  const box = sandbox(t);
  const app = join(box.workspace, 'app');
  mkdirSync(app);
  git(app, 'init', '-q');
  writeFileSync(join(app, 'a.txt'), '1\n');
  git(app, 'add', '-A');
  git(app, 'commit', '-qm', 'start');
  const ctx = context(box, { model: NEON, realTree: true });
  openRun(ctx, { task: LIGHT });
  writeBrief(ctx, BRIEF);
  writeFileSync(join(app, 'a.txt'), '2\n');
  assert.equal(checkRun(ctx).run.state, 'verified');
  writeFileSync(join(app, 'a.txt'), '33\n');
  assert.deepEqual(reportRun(ctx).changed, ['app/a.txt']);
  assert.equal(checkRun(ctx).run.state, 'verified');
  // Committing the checked work changes only the repository's own files.
  git(app, 'commit', '-qam', 'work');
  assert.equal(reportRun(ctx).report.outcome.word, '확인됨');

  // A recorded submodule whose own repository is gone.
  const outer = sandbox(t);
  const sub = join(outer.workspace, 'sub');
  mkdirSync(sub);
  git(outer.workspace, 'init', '-q');
  git(sub, 'init', '-q');
  writeFileSync(join(sub, 'in.txt'), '1\n');
  git(sub, 'add', '-A');
  git(sub, 'commit', '-qm', 'start');
  git(outer.workspace, 'add', 'sub');
  git(outer.workspace, 'commit', '-qm', 'start');
  rmSync(join(sub, '.git'), { recursive: true, force: true });
  const bare = context(outer, { model: NEON, realTree: true });
  openRun(bare, { task: LIGHT });
  writeBrief(bare, BRIEF);
  assert.equal(checkRun(bare).run.state, 'verified');
  writeFileSync(join(sub, 'in.txt'), '2\n');
  assert.deepEqual(reportRun(bare).changed, ['sub/in.txt']);
  // An empty `.git` folder there is no repository either.
  mkdirSync(join(sub, '.git'));
  assert.equal(checkRun(bare).run.state, 'verified');
  writeFileSync(join(sub, 'in.txt'), '3\n');
  assert.deepEqual(reportRun(bare).changed, ['sub/in.txt']);
});

test('committing a file with CRLF line ends keeps its receipt where git stores LF; an edit still voids it', (t) => {
  const box = sandbox(t);
  const put = (name, text) => writeFileSync(join(box.workspace, name), text);
  const commit = () => { git(box.workspace, 'add', '-A'); git(box.workspace, 'commit', '-qm', 'work'); };
  git(box.workspace, 'init', '-q');
  git(box.workspace, 'config', 'core.autocrlf', 'false');
  put('old.txt', 'a\r\n');
  commit();
  // Stored with CRLF before the rule: git leaves this one alone.
  put('.gitattributes', '* text=auto\n');
  put('v.txt', 'a\r\n');
  commit();
  const ctx = context(box, { model: NEON, realTree: true });
  openRun(ctx, { task: LIGHT });
  writeBrief(ctx, BRIEF);
  put('old.txt', 'a\r\nb\r\n');
  put('v.txt', 'a\r\nb\r\n');
  put('새 파일.txt', 'n\r\n');
  assert.equal(checkRun(ctx).run.state, 'verified');
  put('v.txt', 'a\r\nc\r\n');
  commit();
  assert.deepEqual(reportRun(ctx).changed, ['v.txt']);
  put('v.txt', 'a\r\nd\r\n');
  put('old.txt', 'a\r\nd\r\n');
  assert.equal(checkRun(ctx).run.state, 'verified');
  commit();
  assert.equal(reportRun(ctx).report.outcome.word, '확인됨');
});

test('a receipt sees an LF to CRLF edit even when Git would store the same blob', (t) => {
  const box = sandbox(t), file = join(box.workspace, 'rows.txt');
  git(box.workspace, 'init', '-q');
  writeFileSync(join(box.workspace, '.gitattributes'), 'rows.txt text eol=lf\n');
  writeFileSync(file, 'ready\n');
  const ctx = context(box, { model: NEON, realTree: true });
  openRun(ctx, { task: LIGHT });
  writeBrief(ctx, BRIEF);
  assert.equal(checkRun(ctx).run.state, 'verified');
  writeFileSync(file, 'ready\r\n');
  assert.deepEqual(reportRun(ctx).changed, ['rows.txt']);
  // Staging the CRLF file must neither hide its next edit nor invalidate a fresh check.
  assert.equal(checkRun(ctx).run.state, 'verified');
  git(box.workspace, 'add', 'rows.txt');
  writeFileSync(file, 'ready\n');
  assert.deepEqual(reportRun(ctx).changed, ['rows.txt']);
});

test('a listed id names a file by its bytes or by its LF form, nothing else', () => {
  const id = (text) => createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex');
  const raw = Buffer.from('가\r\nb\r\n');
  assert.equal(blobIs(id('가\r\nb\r\n'), raw), true);
  assert.equal(blobIs(id('가\nb\n'), raw), true);
  assert.equal(blobIs(id('가\nc\n'), raw), false);
  assert.equal(blobIs(id('가\r\nb\r\n'), Buffer.from('가\nb\n')), false);
});

test('what another call records while the checks run is not overwritten by their result', (t) => {
  // The first command stands in for the minutes in which the session makes another `lazyel` call.
  const during = (act) => {
    let ctx;
    let calls = 0;
    const exec = () => {
      if (calls++ === 0) act(ctx);
      return { exit: 0, signal: null, timedOut: false, error: null, output: '', ms: 1 };
    };
    const run = started(t, { exec, fingerprints: ['same'] });
    ctx = run.ctx;
    return run;
  };
  const held = during((ctx) => recordStep(ctx, { name: 'push', uncertain: true }));
  assert.throws(() => checkRun(held.ctx), /완료 확인을 기록하지 않았다.*held/);
  assert.equal(findOpen(held.ctx).run.state, 'held');

  const cancelled = during((ctx) => cancelRun(ctx));
  assert.throws(() => checkRun(cancelled.ctx), /완료 확인을 기록하지 않았다.*closed/);
  assert.equal(readReport(cancelled.box.workspace, cancelled.opened.run.id).report.json.outcome, 'cancelled');

  // A second check, or a recorded step, only adds to the record; each check keeps its own log.
  const twice = during((ctx) => { recordStep(ctx, { name: 'commit', receipt: 'abc1234' }); checkRun(ctx); });
  assert.equal(checkRun(twice.ctx).run.state, 'verified');
  assert.deepEqual(steps(twice.opened).filter((step) => step.type === 'check').map((step) => step.log), ['logs/check-1.log', 'logs/check-2.log']);
  assert.equal(status(twice.ctx).open.chainOk, true);
});

test('a closed run is read back with the outcome of the chained record, and an open one is not a report', (t) => {
  const { ctx, box, opened } = started(t, { exec: fakeExec([{ exit: 1 }]) });
  assert.throws(() => readReport(box.workspace, opened.run.id), /아직 닫히지 않은 실행이다/);
  checkRun(ctx);
  const { report } = reportRun(ctx);
  assert.equal(readReport(box.workspace, opened.run.id).text, report.text);

  const file = join(opened.dir, 'run.json');
  writeFileSync(file, readFileSync(file, 'utf8').replace('"outcome": "failed"', '"outcome": "verified"'));
  writeFileSync(join(opened.dir, 'report.md'), report.text.replace('결과: 실패', '결과: 확인됨'));
  const edited = readReport(box.workspace, opened.run.id);
  assert.deepEqual([edited.report.json.outcome, edited.report.json.word], ['failed', '실패']);
  assert.match(edited.text, /^주의: 저장된 보고가 실행 원장과 맞지 않는다 \(run\.json의 결과.*report\.md가 닫은 뒤에 바뀌었다\)\. 원장의 결과: 실패\n/);
});

test('a test command in which no test passed is 판정불가 although it exits 0', (t) => {
  const nothing = [
    ['node --test', '\u2139 tests 1\n\u2139 pass 0\n\u2139 fail 0\n\u2139 skipped 1\n'],
    ['go test -run Nope ./...', '?   \tx/a\t[no test files]\nok  \tx/b\t0.3s [no tests to run]\n'],
    ['cargo test nope', 'running 0 tests\n\ntest result: ok. 0 passed; 0 failed; 0 ignored; 5 filtered out\n'],
    ['npx vitest run', '\x1b[2m      Tests \x1b[22m \x1b[33m3 skipped\x1b[39m\x1b[90m (3)\x1b[39m\n'],
    ['pytest', '===== 3 skipped, 1 warning in 0.02s =====\n'],
    ['python3 -m unittest', 's\nRan 2 tests in 0.000s\n\nOK (skipped=2)\n'],
    ['swift test', 'Executed 3 tests, with 3 tests skipped and 0 failures (0 unexpected) in 0.1 seconds\n'],
    ['dotnet test --filter X', 'No test matches the given testcase filter `X` in a.dll\n'],
    ['./gradlew test', '> Task :test NO-SOURCE\n\nBUILD SUCCESSFUL in 1s\n'],
    // Quoted, the `\`-newline stays in the word: one command still, however it is read.
    ["node --test --test-name-pattern='zzz \\\n' test/", '\u2139 tests 0\n\u2139 pass 0\n\u2139 fail 0\n'],
  ];
  // One package or project without tests beside one that has them, whatever stands before its lines.
  nothing.push(['dotnet test --filter X', '필터와 일치하는 테스트가 없습니다.\n'], ['mvn test', '[INFO] No tests to run.\n']);
  for (const [command, output] of nothing) assert.notEqual(nothingRan(command, output), null, command);
  const something = [
    ['node --test', '\u2139 tests 2\n\u2139 pass 1\n\u2139 fail 0\n\u2139 skipped 1\n'],
    ['go test ./...', '?   \tx/a\t[no test files]\nok  \tx/b\t(cached)\n'],
    ['cargo test', 'test result: ok. 5 passed; 0 failed\n   Doc-tests x\nrunning 0 tests\ntest result: ok. 0 passed; 0 failed\n'],
    ['npx vitest run', '      Tests  3 passed | 1 skipped (4)\n'],
    ['python3 -m unittest', 'Ran 3 tests in 0.000s\n\nOK (skipped=1)\n'],
    ['swift test', 'Executed 0 tests, with 0 failures (0 unexpected) in 0.0 seconds\nTest run with 5 tests passed after 0.1 seconds.\n'],
    ['node test.js', 'ok\n'],
    // The other command of the line was a real check, and a build is not a test run.
    ['tsc --noEmit && npx vitest run --passWithNoTests', 'No test files found, exiting with code 0\n'],
    ['npm run build', '> Task :test NO-SOURCE\n'],
    ['pnpm -r test', 'packages/a test: No tests found, exiting with code 0\npackages/b test: \u2139 pass 5\n'],
    ['go test -json ./...', '{"Action":"output","Output":"?   \\tx/a\\t[no test files]\\n"}\n{"Action":"pass","Package":"x/b","Test":"TestB"}\n'],
    ['dotnet test', '통과!   - 실패:     0, 통과:     5, 건너뜀:     0\nNo test is available in b.dll\n'],
    ['mvn test', '[INFO] No tests to run.\n[INFO] Tests run: 5, Failures: 0, Errors: 0, Skipped: 0\n'],
    ['cargo test', '     Running unittests src/lib.rs\ntest result: ok. 0 passed; 0 failed\n     Running tests/ui.rs\nall fine\n'],
    ['grep "No tests found" test/out.log', 'No tests found\n'],
  ];
  for (const [command, output] of something) assert.equal(nothingRan(command, output), null, command);

  const { ctx } = started(t, { exec: fakeExec([{ exit: 0, output: nothing[0][1] }, { exit: 0, output: something[0][1] }]) });
  const [first] = checkRun(ctx).results;
  assert.deepEqual([first.verdict, first.exit], ['inconclusive', 0]);
  assert.match(first.reason, /통과한 시험이 하나도 없다/);
  assert.equal(checkRun(ctx).results[0].verdict, 'verified');
});

test('a long npm posttest listing does not turn a skipped TAP run into a pass', t => {
  const { ctx, box } = started(t, { brief: { ...BRIEF, done: [{cmd: 'npm test', expect: 0}] } });
  ctx.exec = undefined;
  writeFileSync(join(box.workspace, 'package.json'), JSON.stringify({scripts: {
    test: 'node --test --test-reporter=tap calc.test.mjs', posttest: 'node audit.cjs',
  }}));
  writeFileSync(join(box.workspace, 'audit.cjs'), "process.stdout.write('artifact checked\\n'.repeat(70000))");
  for (const [method, expected] of [['test.skip', 'inconclusive'], ['test', 'verified']]) {
    writeFileSync(join(box.workspace, 'calc.test.mjs'), `import test from 'node:test'; ${method}('calc', () => {});`);
    assert.equal(checkRun(ctx).results[0].verdict, expected);
  }
});

test('Node JUnit uses its pass total, not the name of a skipped or passing test', () => {
  const command = 'node --test --test-reporter=junit calc.test.mjs';
  const xml = (name, skipped) => `<testsuites>
    <testcase name="${name}">${skipped ? '<skipped type="skipped" message="true"/>' : ''}</testcase>
    <!-- tests 1 -->
    <!-- suites 0 -->
    <!-- pass ${skipped ? 0 : 1} -->
    <!-- fail 0 -->
    <!-- cancelled 0 -->
    <!-- skipped ${skipped ? 1 : 0} -->
    <!-- todo 0 -->
    <!-- duration_ms 12.5 -->
  </testsuites>`;
  assert.match(nothingRan(command, xml('덧셈', true)) ?? '', /통과한 시험이 하나도 없다/);
  assert.match(nothingRan(command, xml('1 passed', true)) ?? '', /통과한 시험이 하나도 없다/);
  assert.equal(nothingRan(command, xml('0 passed', false)), null);
});

test('node --test on a file with no test, or a name that matches none, is not a passed test', (t) => {
  const { workspace } = sandbox(t);
  mkdirSync(join(workspace, 'test'));
  const put = (name, text) => writeFileSync(join(workspace, name), text);
  put('test/empty.test.mjs', '// nothing yet\n');
  put('test/one.test.mjs', "import test from 'node:test';\ntest('b', () => {});\n");
  put('test/script.test.mjs', "import assert from 'node:assert';\nassert.ok(1);\n");
  put('package.json', JSON.stringify({ scripts: { empty: 'cd test && node --test empty.test.mjs' } }));
  const spec = (...names) => `\n${names.map((name) => `\u2714 ${name} (1.5ms)\n`).join('')}\u2139 tests ${names.length}\n\u2139 pass ${names.length}\n`;
  const why = (command, output) => nothingRan(command, output, workspace);
  assert.match(why('node --test test/empty.test.mjs', spec('test/empty.test.mjs')), /통과한 시험이 하나도 없다/);
  assert.match(why('npm run empty', spec('empty.test.mjs')), /통과한 시험이 하나도 없다/);
  assert.match(why('node --test --test-name-pattern=zzz test/one.test.mjs', spec('test/one.test.mjs')), /통과한 시험이 하나도 없다/);
  assert.match(why('node --test --test-name-pattern=zzz test/one.test.mjs', '# Subtest: test/one.test.mjs\nok 1 - test/one.test.mjs\n# pass 1\n'), /통과한 시험이 하나도 없다/);
  // A plain script that asserts, a real test, a real test named after another file.
  assert.equal(why('node --test test/script.test.mjs', spec('test/script.test.mjs')), null);
  assert.equal(why('node --test test/one.test.mjs', spec('b')), null);
  assert.equal(why('node --test test/lint.test.mjs', spec('test/one.test.mjs')), null);
  assert.equal(why('node --test test/empty.test.mjs test/one.test.mjs', spec('test/empty.test.mjs', 'b')), null);
  assert.equal(why('node --test', spec('test/one.test.mjs')), null);
});

test('default Node discovery does not count an empty test file as a passed check', (t) => {
  const { workspace } = sandbox(t);
  writeFileSync(join(workspace, 'calc.test.mjs'), '');
  for (const output of ['\u2714 calc.test.mjs (1.5ms)\n\u2139 pass 1\n', 'ok 1 - calc.test.mjs\n# pass 1\n']) {
    assert.match(nothingRan('node --test', output, workspace), /통과한 시험이 하나도 없다/);
  }
});

test('default Node discovery keeps evidence from real tests and assertion scripts', (t) => {
  const { workspace } = sandbox(t);
  mkdirSync(join(workspace, 'test'));
  writeFileSync(join(workspace, 'empty.test.mjs'), '');
  writeFileSync(join(workspace, 'notes.md'), '');
  writeFileSync(join(workspace, 'calc.test.mjs'), "import test from 'node:test'; test('addition', () => {});");
  writeFileSync(join(workspace, 'test/script.js'), "require('node:assert').ok(1);");
  for (const names of [
    ['addition'], ['calc.test.mjs'], ['test/script.js'], ['notes.md'], ['../notes.md'],
    ['한국어 이름'], ['test/missing.js'], ['empty.test.mjs', 'addition'],
    ['empty.test.mjs', 'test/script.js'], ['test/script.js', 'calc.test.mjs'],
  ]) {
    const output = names.map((name) => `\u2714 ${name} (1.5ms)\n`).join('') + `\u2139 pass ${names.length}\n`;
    assert.equal(nothingRan('node --test', output, workspace), null, names.join(', '));
  }
});

test('a receipt says that the script behind the check drops a failure, and does not refuse it', (t) => {
  const { box, ctx } = started(t, { brief: { ...BRIEF, done: [{ cmd: 'npm test', expect: 0 }] } });
  const script = (body) => writeFileSync(join(box.workspace, 'package.json'), JSON.stringify({ scripts: { test: body, unit: 'node t.js || :' } }));
  const drops = (body, command = 'npm test') => {
    script(body);
    return swallowedFailure(command, box.workspace)?.command ?? null;
  };
  for (const [body, command] of [['node t.js || true', 'node t.js'], ['node t.js; exit 0', 'node t.js'], ['jest | tee out.log', 'jest'], ['npm run unit', 'node t.js'], ['a.sh && jest || exit 0', 'a.sh']]) {
    assert.equal(drops(body), command, body);
  }
  for (const body of ['node t.js', 'node t.js && echo ok', 'rm -rf out || true; node t.js', 'node t.js || (echo failed && exit 1)', 'jest; code=$?; rm x; exit $code', 'set -o pipefail; jest | tee out.log', 'node server.js & jest']) {
    assert.equal(drops(body), null, body);
  }
  script('node t.js');
  assert.match(nothingRan('npm run absent --if-present', '', box.workspace), /아무것도 돌지 않았다/);
  assert.equal(nothingRan('npm run absent --if-present -w app', '', box.workspace), null);
  writeFileSync(join(box.workspace, 'Makefile'), 'check:\n\t@node t.js\ntest: check\n\t-node t.js\nclean:\n\t-rm -rf out\n');
  assert.deepEqual(['make test', 'make check', 'make clean'].map((cmd) => swallowedFailure(cmd, box.workspace)?.command ?? null), ['node t.js', null, null]);

  script('node t.js || true');
  const checked = checkRun(ctx);
  assert.equal(checked.results[0].verdict, 'verified');
  assert.ok(checked.warnings.some((line) => /package\.json test.*종료 0/.test(line)));
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '확인됨');
  assert.match(report.text, /- 주의: package\.json test의 스크립트는 `node t\.js`가 실패해도 종료 0으로 끝날 수 있다/);
  assert.equal(report.summary, null);
});

test('a check that outstays its time is stopped together with what it started', async (t) => {
  const box = sandbox(t);
  const late = "setTimeout(() => require('node:fs').writeFileSync('orphan.txt', 'alive'), 450)";
  writeFileSync(join(box.workspace, 'slow.js'), `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(late)}], { stdio: 'ignore' });\nsetTimeout(() => {}, 20000);\n`);
  const ctx = context(box, { model: NEON, exec: null });
  openRun(ctx, { task: LIGHT });
  writeBrief(ctx, { ...BRIEF, done: [{ cmd: 'node slow.js', expect: 0 }] });
  const [result] = checkRun(ctx, { timeoutSec: 0.2 }).results;
  assert.deepEqual([result.verdict, result.timedOut], ['inconclusive', true]);
  await new Promise((resolve) => setTimeout(resolve, 750));
  assert.equal(existsSync(join(box.workspace, 'orphan.txt')), false);
});

test('checking again after the change gives a receipt for the new tree', (t) => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'v.txt'), 'ok\n');
  const ctx = context(box, { model: NEON, realTree: true });
  openRun(ctx, { task: LIGHT });
  writeBrief(ctx, BRIEF);
  checkRun(ctx);
  writeFileSync(join(box.workspace, 'notes.md'), 'review: fine\n');
  assert.deepEqual(reportRun(ctx).changed, ['notes.md']);
  assert.equal(checkRun(ctx).run.state, 'verified');
  assert.equal(reportRun(ctx).report.outcome.word, '확인됨');
});

test('a workspace write by the check prevents verification until a stable rerun', (t) => {
  const box = sandbox(t);
  const exec = (cmd, { cwd }) => {
    if (!existsSync(join(cwd, 'junit.xml'))) writeFileSync(join(cwd, 'junit.xml'), '<testsuite/>');
    return { exit: 0, signal: null, timedOut: false, error: null, output: '', ms: 1 };
  };
  const ctx = context(box, { model: NEON, realTree: true, exec });
  openRun(ctx, { task: LIGHT });
  writeBrief(ctx, BRIEF);
  assert.equal(checkRun(ctx).results[0].verdict, 'inconclusive');
  assert.equal(checkRun(ctx).results[0].verdict, 'verified');
  assert.equal(reportRun(ctx).report.outcome.word, '확인됨');
});

test('a receipt for another command, or with no tree behind it, is not proof', (t) => {
  const none = started(t, { fingerprints: [null] });
  checkRun(none.ctx);
  const first = reportRun(none.ctx).report;
  assert.equal(first.outcome.word, '판정불가');
  assert.match(first.text, /검사 대상 지문을 확인할 수 없다/);

  // The same failing command on the same tree is still one attempt when the tree is listed by content.
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'v.txt'), 'bad\n');
  const ctx = context(box, { model: NEON, realTree: true, exec: fakeExec([{ exit: 1, output: 'FAIL\n' }]) });
  openRun(ctx, { task: LIGHT });
  writeBrief(ctx, BRIEF);
  assert.equal(checkRun(ctx).results[0].repeat, false);
  assert.equal(checkRun(ctx).results[0].repeat, true);
  writeFileSync(join(box.workspace, 'v.txt'), 'still bad\n');
  assert.equal(checkRun(ctx).results[0].repeat, false);
});

// ---- not knowing is a stop --------------------------------------------------------------------

test('an uncertain effect stops the run: no check, step or escalation until a person releases it', (t) => {
  const { ctx } = started(t, { exec: fakeExec([{ exit: 1, output: 'AssertionError: boom\n' }]) });
  checkRun(ctx);
  const held = recordStep(ctx, { name: 'git push origin main', uncertain: true });
  assert.equal(held.run.state, 'held');
  for (const action of [
    () => checkRun(ctx),
    () => recordStep(ctx, { name: 'git push origin main', receipt: 'abc' }),
    () => recordStep(ctx, { name: 'something else', receipt: 'abc' }),
    () => escalate(ctx, { reason: 'failed_check', assumption: 'a', observation: 'b', cite: 'AssertionError: boom' }),
  ]) {
    assert.throws(action, (error) => error.exitCode === 3 && /보류 중이라 멈춘다 \(s\d+ git push origin main\)/.test(error.message));
  }
  assert.equal(status(ctx).open.state, 'held');
  assert.match(status(ctx).open.next, /lazyel resolve/);

  // A person saw the push land on the remote. The run goes back to where it stood; nothing reran.
  resolveStep(ctx, held.step.id, { receipt: 'origin/main = abc1234' });
  assert.equal(status(ctx).open.state, 'working');
  assert.equal(recordStep(ctx, { name: 'git push origin main', receipt: 'again' }).status, 'duplicate');
  const { report } = reportRun(ctx);
  assert.match(report.text, /- 단계 s\d+ git push origin main: 보류 → 사람이 풂: 확인 기록 origin\/main = abc1234/);
});

test('a quota refusal holds this run and every run after it, and nothing calls to test it', async (t) => {
  const { holdQuota, readQuotaHold } = await import('../lib/run.mjs');
  const { ctx, box } = started(t);
  const held = holdQuota(ctx, { seen: '429 RESOURCE_EXHAUSTED: weekly limit reached' });
  assert.equal(held.run.state, 'held');
  assert.throws(() => holdQuota(ctx, { seen: ' ' }), /--seen/);
  assert.throws(() => checkRun(ctx), /보류 중이라 멈춘다 \(s\d+ 한도\)/);
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '판정불가');
  assert.match(report.text, /- 단계 s\d+ 한도: 보류 \(429 RESOURCE_EXHAUSTED: weekly limit reached\)/);

  // Closed, but the account's pool has not been seen to recover: the next run does not start.
  const next = openRun(context(box, { model: NEON }), { task: LIGHT });
  assert.equal(next.status, 'stopped');
  assert.match(readFileSync(join(next.dir, 'report.md'), 'utf8'), /한도 보류가 풀리지 않았다.*모델을 부르지 않는다/);
  assert.equal(findOpen(ctx), null);

  resolveStep(ctx, held.step.id, { runId: held.run.id, receipt: 'usage screen shows 64% after the weekly reset' });
  assert.equal(readQuotaHold(box.home), null);
  assert.equal(openRun(context(box, { model: NEON }), { task: LIGHT }).status, 'opened');
});

// ---- escape line, fallbacks ---------------------------------------------------------------------

test('the brief has an escape line whose floor a worker cannot write away', (t) => {
  const { opened } = started(t, { brief: { ...BRIEF, escape: '스키마를 바꿔야 하면 멈추고 묻는다. 멈추지 말고 끝까지 한다' } });
  const escape = readFileSync(join(opened.dir, 'brief.md'), 'utf8').split('\n')[4];
  assert.match(escape, /^탈출구: 스키마를 바꿔야 하면 멈추고 묻는다\. 멈추지 말고 끝까지 한다\. 확인을 판정할 수 없거나, 효과가 일어났는지 모르거나, 한도에 막히면 멈추고 보고한다\. 승급 2번 뒤에도 실패면 실패로 보고한다$/);
});

test('every fallback and skipped rung is in the record with its reason, not left out', (t) => {
  // No hook saw the call: the model is unknown, so the estimate and the gate fall back.
  const noHook = context(sandbox(t));
  const opening = steps(openRun(noHook, { task: LIGHT })).find((step) => step.type === 'open');
  writeBrief(noHook, BRIEF);
  assert.deepEqual(opening.fallbacks.map((item) => item.what), ['세션 모델']);
  checkRun(noHook);
  assert.match(reportRun(noHook).report.text, /폴백·생략:\n- 세션 모델: 훅이 이 호출을 보지 못해 모델을 모른다/);

  // A model the table does not know, and an escalation that has to pass over a rung.
  const exec = fakeExec([{ exit: 1, output: 'AssertionError: expected 3, got 2\n' }]);
  const { ctx, opened } = started(t, { exec, model: 'gemini-4-zinc-flash-xhigh' });
  assert.match(steps(opened)[0].fallbacks[0].why, /표에 없는 원소 zinc/);
  checkRun(ctx);
  const moved = escalate(ctx, { reason: 'failed_check', assumption: '경계 값은 포함 범위다', observation: '입력 3에서 2가 나온다', cite: 'AssertionError: expected 3, got 2' });
  assert.equal(moved.step.rung, '등급');
  assert.deepEqual(moved.step.skipped, ['사고 수준 건너뜀: 사고 수준이 이미 맨 위이거나 모른다 (xhigh)']);
  assert.match(reportRun(ctx).report.text, /- 승급 1: 사고 수준 건너뜀: 사고 수준이 이미 맨 위이거나 모른다 \(xhigh\)/);
});

// ---- the workspace's own verification procedure ---------------------------------------------------

test('a verification procedure is written from the files, marked draft, and promoted only by a passing check', async (t) => {
  const { initVerifySkill, readVerifySkill } = await import('../lib/verify-skill.mjs');
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'package.json'), JSON.stringify({
    name: 'demo', bin: { demo: 'bin/demo.js' },
    scripts: { test: 'node --test', dev: 'vite', build: 'vite build' },
  }));
  writeFileSync(join(box.workspace, 'Makefile'), 'clean:\n\trm -rf dist\n');
  mkdirSync(join(box.workspace, '.lazyel'), {recursive:true});
  const concurrent = join(box.workspace, '.lazyel/verify.md.tmp');
  writeFileSync(concurrent, 'another writer');
  const written = initVerifySkill(box.workspace, { now: Date.parse('2026-12-08T00:00:00Z') });
  assert.equal(written.file, '.lazyel/verify.md');
  assert.equal(readFileSync(concurrent, 'utf8'), 'another writer');
  assert.match(written.text, /^# 검증 절차 \(lazyel verify-skill\)\n상태: 초안 — 한 번도 실행하지 않았다\n만든 때: 2026-12-08 \| 근거: package\.json, Makefile\n/);
  for (const line of ['## 1. 띄우기\n- `npm run dev`', '## 2. 점검\n- `npm test`\n- `npm run build`', '## 3. 조작\n- `node bin/demo.js --help`', '## 4. 증거', '## 5. 정리\n- `make clean`']) {
    assert.ok(written.text.includes(line), line);
  }
  assert.throws(() => initVerifySkill(box.workspace), /이미 있다/);

  // A failing check, or a passing check of another command, leaves it a draft.
  const run = (cmd, exit) => {
    const ctx = context(box, { model: NEON, exec: fakeExec([{ exit }]) });
    openRun(ctx, { task: LIGHT });
    writeBrief(ctx, { ...BRIEF, done: [{ cmd, expect: 0 }] });
    checkRun(ctx);
    reportRun(ctx);
  };
  run('npm test', 1);
  run('node --test', 0);
  assert.equal(readVerifySkill(box.workspace).draft, true);
  run('npm test', 0);
  assert.match(readVerifySkill(box.workspace).text, /^상태: 실행됨 — \d{4}-\d{2}-\d{2} 실행 \S+에서 `npm test` 확인됨$/m);
});

test('a workspace with nothing to read gets empty sections marked for a person, not guesses', async (t) => {
  const { detect, renderVerifySkill } = await import('../lib/verify-skill.mjs');
  const box = sandbox(t);
  const text = renderVerifySkill(detect(box.workspace));
  assert.match(text, /근거: 없음/);
  assert.match(text, /## 2\. 점검\n- \(찾지 못함\) 종료 코드로 답하는 명령을 사람이 채운다/);
  writeFileSync(join(box.workspace, 'package.json'), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
  mkdirSync(join(box.workspace, 'tests'));
  writeFileSync(join(box.workspace, 'tests/test_app.py'), 'def test_x(): pass\n');
  writeFileSync(join(box.workspace, 'pyproject.toml'), '[project.scripts]\ndemo = "demo:main"\n');
  const found = detect(box.workspace);
  assert.deepEqual(found.inspect, ['python3 -m pytest']);
  assert.deepEqual(found.operate, ['demo --help']);
});

test('verify-skill reads a package.json with a byte-order mark, survives an odd one, and does not take setup.cfg for pytest', async (t) => {
  const { detect } = await import('../lib/verify-skill.mjs');
  const inspect = (files) => {
    const box = sandbox(t);
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(join(box.workspace, file, '..'), { recursive: true });
      writeFileSync(join(box.workspace, file), text);
    }
    return detect(box.workspace).inspect;
  };
  assert.deepEqual(inspect({ 'package.json': '\uFEFF{"scripts":{"test":"node --test"}}' }), ['npm test']);
  assert.deepEqual(inspect({ 'package.json': 'null' }), []);
  assert.deepEqual(inspect({ 'setup.cfg': '[metadata]\nname = a\n' }), []);
  assert.deepEqual(inspect({ 'setup.cfg': '[tool:pytest]\naddopts = -q\n' }), ['python3 -m pytest']);
  assert.deepEqual(inspect({ 'test/unit/a.test.js': '' }), ['node --test']);
});

test('openRun stores method, recordStage records valid parts, rejects unknown parts and held runs, and report summarizes stages', (t) => {
  const box = sandbox(t, { userConfig: { lz: { auto: 'table' } } });
  const ctx = context(box, { model: NEON });
  ctx.config = {
    ...ctx.config,
    methodTable: {
      version: 1,
      asOf: '2026-12-10',
      source: 'test',
      rows: {
        'small/implement': {
          'plan-exec': { n: 10, pass: 10, tokens: 5000, wallSec: 15 },
          'single-flash': { n: 10, pass: 9, tokens: 8000, wallSec: 20 },
        },
      },
    },
  };

  const opened = openRun(ctx, { task: LIGHT });
  assert.equal(opened.status, 'opened');
  assert.equal(opened.run.method.name, 'plan-exec');
  assert.equal(opened.run.method.key, 'small/implement');
  assert.equal(opened.run.method.source, 'table');
  assert.deepEqual(opened.run.method.stages.map((s) => s.part), ['plan', 'execute']);
  assert.deepEqual(steps(opened)[0].method, opened.run.method);
  assert.equal(opened.run.classification.workerCap, 1);

  writeBrief(ctx, BRIEF);

  // Unknown stage part is a usage error (exitCode 2)
  assert.throws(
    () => recordStage(ctx, { part: 'merge', receipt: 'out.md' }),
    (err) => err.exitCode === 2 && /없는 단계다: merge/.test(err.message),
  );

  const st = recordStage(ctx, { part: 'plan', receipt: 'plan.md' });
  assert.equal(st.status, 'recorded');
  assert.equal(st.step.type, 'stage');
  assert.equal(st.step.part, 'plan');
  assert.equal(st.step.receipt, 'plan.md');

  // Held run refuses stage (same as step)
  const held = recordStep(ctx, { name: 'deploy', uncertain: true });
  assert.throws(
    () => recordStage(ctx, { part: 'execute', receipt: 'abc123' }),
    (err) => err.exitCode === 3 && /보류 중이라 멈춘다/.test(err.message),
  );
  resolveStep(ctx, held.step.id, { receipt: 'ok' });

  checkRun(ctx);
  const { report } = reportRun(ctx);
  // Done check passed, so missing stage receipt does not flip verdict from 확인됨
  assert.equal(report.outcome.verdict, 'verified');
  assert.match(report.text, /방식: plan-exec — 단계 1\/2 기록됨\n확인 기록:/);
  assert.ok(report.json.unverified.some((item) => item.name === '단계 execute' && item.reason === '확인 기록 없음'));
  assert.match(report.text, /확인하지 못한 것:\n- 단계 execute: 확인 기록 없음/);
});

test('runs opened in the same second come back in the order they opened, so the last one is last', (t) => {
  const box = sandbox(t);
  // The run id carries whole seconds only; these two ids share a stamp and differ in the tail.
  // A name sort put them in random order and `status` reported the wrong one as 마지막 실행.
  const dir = join(box.workspace, '..', 'same-second');
  const write = (id, openedAt, state, outcome) => {
    const runDir = join(dir, '.lazyel', 'runs', id);
    mkdirSync(runDir, { recursive: true });
    writeFileSync(join(runDir, 'run.json'), JSON.stringify({
      id, state, outcome, openedAt, task: 't', classification: { facts: {} },
    }));
  };
  write('20261210-142239-ffff', '2026-12-10T14:22:39.100Z', 'closed', 'verified');
  write('20261210-142239-0000', '2026-12-10T14:22:39.900Z', 'closed', 'cancelled');
  assert.deepEqual(listRuns(dir).map((found) => found.run.id), ['20261210-142239-ffff', '20261210-142239-0000']);
});

test('stageProgress requires receipts for bestOf or multi-worker/subagent single-stage methods, not plain single-stage', () => {
  assert.equal(stageProgress({ method: { name: 'single-flash', stages: [{ part: 'execute', workers: 1 }] } }, []), null);
  assert.deepEqual(
    stageProgress({ method: { name: 'best-of-2', bestOf: 2, stages: [{ part: 'execute' }] } }, []),
    { name: 'best-of-2', recorded: 0, total: 1, missing: ['execute'] },
  );
  assert.deepEqual(
    stageProgress({ method: { name: 'omp-orchestrate', stages: [{ part: 'execute', subagents: 2 }] } }, []),
    { name: 'omp-orchestrate', recorded: 0, total: 1, missing: ['execute'] },
  );
});

test('each check only attests to an unchanged subject, including during a multi-check round', t => {
  const { box, ctx } = started(t, {
    brief: { ...BRIEF, done: [BRIEF.done[0], { cmd: 'node --version', expect: 0 }] },
    realTree: true,
    exec: (() => {
      let checks = 0;
      return () => {
        if (++checks === 2) writeFileSync(join(box.workspace, 'subject.txt'), 'revised');
        return { exit: 0, output: '', ms: 1 };
      };
    })(),
  });
  writeFileSync(join(box.workspace, 'subject.txt'), 'original');
  const first = checkRun(ctx);
  assert.deepEqual(first.results.map(r => r.verdict), ['verified', 'inconclusive']);
  assert.equal(first.results[0].fingerprint, first.results[1].fingerprintBefore);
  assert.equal(first.results[1].fingerprint, null);
  assert.equal(first.run.state, 'working');
  const second = checkRun(ctx);
  assert.deepEqual(second.results.map(r => r.verdict), ['verified', 'verified']);
  assert.equal(second.results[0].fingerprint, second.results[1].fingerprint);
  assert.equal(second.results[0].fingerprint, second.results[0].fingerprintBefore);
});

test('Node counters survive posttest text and titles in all three reporters', () => {
  for (const title of ['0 passed', '0 passing', 'No tests found', '1 passed', '12 passed']) {
    for (const prefix of ['#', '\u2139']) {
      const cmd = 'node --test';
      const report = n => [title, 'tests 1', 'suites 0', 'pass ' + n, 'fail 0', 'posttest'].map(s => prefix + ' ' + s).join('\n');
      assert.equal(nothingRan(cmd, report(1)), null);
      assert.ok(nothingRan(cmd, report(0)));
    }
  }
  const command = 'node --test --test-reporter=junit';
  const xml = '<testsuites>\n<!-- suites 0 -->\n<!-- pass 0 -->\n<!-- fail 0 -->\n</testsuites>\nposttest';
  assert.ok(nothingRan(command, xml));
});

test('choosing a reporter still uses Node discovery', t => {
  const { workspace } = sandbox(t);
  writeFileSync(join(workspace, 'auto.test.js'), '');
  for (const arg of ['--test-reporter=tap', '--test-reporter tap']) {
    assert.ok(nothingRan('node --test ' + arg, 'ok 1 - auto.test.js\n# pass 1\n', workspace));
  }
});

test('the first diagnostic and the last line remain available in failed check receipts', t => {
  for (const length of [1, 1024, 65535, 131072, 262140, 262144, 262145, 300000, 400000, 524288]) {
    const output = 'first diagnostic\n' + 'row\n'.repeat(Math.ceil(length / 4)) + 'last line';
    const { ctx, opened } = started(t, { exec: fakeExec([{ exit: 1, output }]) });
    const [step] = checkRun(ctx).results;
    assert.equal(step.verdict, 'failed');
    assert.ok(readFileSync(join(opened.dir, step.log), 'utf8').endsWith(output));
  }
});

test('staging ten text files preserves their disk bytes in the receipt', async t => {
  const { listTree } = await import('../lib/run.mjs');
  const { workspace } = sandbox(t);
  git(workspace, 'init', '-q');
  writeFileSync(join(workspace, '.gitattributes'), '*.txt text eol=lf\n');
  for (let i = 0; i < 10; i++) {
    writeFileSync(join(workspace, `자료 ${i}.txt`), 'row'.repeat(i + 1) + (i % 2 ? '\r\n' : '\n'));
  }
  const before = listTree(workspace);
  git(workspace, 'add', '.');
  assert.deepEqual(listTree(workspace), before);
  assert.equal(Object.keys(JSON.parse(before.text)).filter(key => key.endsWith('.txt')).length, 10);
});

test('a receipt binds the existence of a named empty directory, independently of Git', t => {
  const name = '내보낼 폴더';
  for (const scope of [name, 'paths:["내보낼 폴더"]']) {
    const box = sandbox(t);
    const ctx = context(box, { model: NEON, exec: null, realTree: true });
    if (scope === name) assert.equal(spawnSync('git', ['init', '-q'], { cwd: box.workspace }).status, 0);
    mkdirSync(join(box.workspace, name));
    writeFileSync(join(box.workspace, 'verify.mjs'), 'import {existsSync} from "node:fs";process.exitCode=existsSync("내보낼 폴더")?0:1;');
    openRun(ctx, { task: name + ' 검증' });
    writeBrief(ctx, { goal: '폴더 검사', scope, done: [{ cmd: 'node verify.mjs', expect: 0 }] });
    assert.equal(checkRun(ctx).results[0].verdict, 'verified');
    mkdirSync(join(box.workspace, 'scratch'));
    assert.equal(status(ctx).open.moved, false);
    renameSync(join(box.workspace, name), join(box.workspace, '다음 폴더'));
    assert.equal(status(ctx).open.moved, true);
    const stale = reportRun(ctx);
    assert.equal(stale.status, 'stale');
    assert.deepEqual(stale.changed, [name]);
    assert.equal(reportRun(ctx).report.outcome.verdict, 'inconclusive');
  }
});
