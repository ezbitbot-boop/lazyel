// A plan rests on beliefs about the problem. Only a directly checked one is a fact: `--assume`
// writes the rest into the brief as unchecked, the report keeps each open one under
// 확인하지 못한 것 (판정불가, never 확인됨). `--checked "N: check K"` closes one with the receipt of
// done check K, which Lazyel ran itself; any other text is a self-report and closes nothing.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkRun, openRun, reportRun, writeBrief } from '../lib/run.mjs';
import { main } from '../lib/cli.mjs';
import { context, fakeExec, mark, sandbox } from '../fixtures/kit.mjs';

const BRIEF = { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' };
// A second, final-only check that tests the belief (it may already pass on the untouched tree).
const PROBE = { ...BRIEF, done: [...BRIEF.done, { cmd: 'file -I data.txt', expect: 0, finalOnly: true }] };
const steps = (dir) => readFileSync(join(dir, 'steps.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));

function started(t, assumptions, brief = BRIEF) {
  const box = sandbox(t);
  const ctx = context(box, { exec: fakeExec([{ exit: 0 }]), model: 'gemini-4-neon-high' });
  const opened = openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  const briefed = writeBrief(ctx, { ...brief, assumptions });
  return { box, ctx, opened, briefed };
}

test('the brief lists each assumption as not yet checked', (t) => {
  const { opened, briefed } = started(t, ['입력은 UTF-8이다', '빈 줄은\n오지 않는다']);
  const text = readFileSync(join(opened.dir, 'brief.md'), 'utf8');
  assert.equal(briefed.text, text);
  assert.match(text, /\n가정\(확인 전, 사실 아님\):\n- 1\. 입력은 UTF-8이다\n- 2\. 빈 줄은 오지 않는다\n$/);
});

test('an open assumption keeps a passing run from 확인됨 and is named under 확인하지 못한 것', (t) => {
  const { ctx } = started(t, ['입력은 UTF-8이다']);
  assert.equal(checkRun(ctx).run.state, 'verified');
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '판정불가');
  assert.match(report.text, /확인하지 못한 것:\n- 가정 1: 확인하지 않은 전제다 \(입력은 UTF-8이다\)/);
  assert.equal(report.summary, null);
});

test('free text in --checked is a self-report: it never raises the verdict (H1)', (t) => {
  for (const evidence of ['확인 안 함', '.', '`file -I data.txt` → charset=utf-8']) {
    const { ctx } = started(t, ['입력은 UTF-8이다']);
    checkRun(ctx);
    const { report } = reportRun(ctx, { checked: [['1', evidence]] });
    assert.equal(report.outcome.word, '판정불가', evidence);
    assert.match(report.text, /확인하지 못한 것:\n- 가정 1: 자기 신고만 있다 \(입력은 UTF-8이다; 신고: /, evidence);
    assert.doesNotMatch(report.text, /가정 1 확인/, evidence);
  }
});

test('--checked "N: check K" closes an assumption with the receipt of done check K, kept in the ledger', (t) => {
  const { ctx, opened } = started(t, ['입력은 UTF-8이다', '빈 줄은 오지 않는다'], PROBE);
  checkRun(ctx);
  assert.throws(() => reportRun(ctx, { checked: [['3', 'check 2']] }), /가정 3/);
  assert.throws(() => reportRun(ctx, { checked: [['1', 'check 3']] }), /완료 확인 3/);
  // One call names each assumption once: otherwise the order of the flags would decide the verdict.
  for (const order of [[['1', '확인 안 함'], ['1', 'check 2']], [['1', 'check 2'], ['1', '확인 안 함']]]) {
    assert.throws(() => reportRun(ctx, { checked: order }), (error) => error.exitCode === 2 && /가정 1을 두 번/.test(error.message));
  }
  const half = reportRun(ctx, { checked: [['1', 'check 2']] }).report;
  assert.equal(half.outcome.word, '판정불가');
  assert.match(half.text, /- 가정 1 확인: 입력은 UTF-8이다 — 완료 확인 2 `file -I data\.txt` 종료 0/);
  assert.match(half.text, /확인하지 못한 것:\n- 가정 2: 확인하지 않은 전제다 \(빈 줄은 오지 않는다\)/);
  assert.doesNotMatch(half.text, /- 가정 1: /);
  assert.deepEqual(steps(opened.dir).filter((s) => s.type === 'assumption').map((s) => [s.n, s.check]), [[1, 2]]);
});

test('with every assumption closed by a passing check the run can close 확인됨', (t) => {
  const { ctx } = started(t, ['입력은 UTF-8이다'], PROBE);
  checkRun(ctx);
  const { report } = reportRun(ctx, { checked: [['1', '완료 확인 2']] });
  assert.equal(report.outcome.word, '확인됨');
  assert.match(report.text, /확인하지 못한 것: 없음/);
});

test('a closure belongs to the brief and the assumption it was given for (H2)', (t) => {
  const { ctx } = started(t, ['외부 입력 파일은 UTF-8이다'], PROBE);
  // Sent back for an unbacked completion claim: the run stays open and the brief may be rewritten.
  const rejected = reportRun(ctx, { did: ['모든 작업을 완료했습니다. All tests passed.'], checked: [['1', 'check 2']] });
  assert.equal(rejected.status, 'unbacked');
  writeBrief(ctx, { ...PROBE, assumptions: ['서비스가 모든 플랫폼에서 작동한다'], dropAssumptions: [['1', '잘못 적었다']] });
  checkRun(ctx);
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '판정불가');
  assert.match(report.text, /- 가정 1: 확인하지 않은 전제다 \(서비스가 모든 플랫폼에서 작동한다\)/);
  assert.doesNotMatch(report.text, /가정 1 확인/);
});

test('re-briefing keeps open assumptions; only --drop-assume with a reason withdraws one, and the report says so (M1)', (t) => {
  const { ctx, opened } = started(t, ['입력은 UTF-8이다', '빈 줄은 오지 않는다']);
  writeBrief(ctx, BRIEF);
  assert.match(readFileSync(join(opened.dir, 'brief.md'), 'utf8'), /- 1\. 입력은 UTF-8이다\n- 2\. 빈 줄은 오지 않는다\n/);
  assert.throws(() => writeBrief(ctx, { ...BRIEF, dropAssumptions: [['3', '없음']] }), /가정 3/);
  for (const why of ['.', ' -- ', '1', 'a.']) {
    assert.throws(() => writeBrief(ctx, { ...BRIEF, dropAssumptions: [['1', why]] }), /철회 이유/, why);
  }
  writeBrief(ctx, { ...BRIEF, assumptions: ['로그는 한 줄이다'], dropAssumptions: [['2', '입력 명세에 빈 줄이 있다']] });
  const text = readFileSync(join(opened.dir, 'brief.md'), 'utf8');
  assert.match(text, /- 1\. 입력은 UTF-8이다\n- 2\. 로그는 한 줄이다\n철회한 가정:\n- 빈 줄은 오지 않는다 \(이유: 입력 명세에 빈 줄이 있다\)\n$/);
  checkRun(ctx);
  const { report } = reportRun(ctx);
  assert.match(report.text, /철회한 가정:\n- 빈 줄은 오지 않는다: 입력 명세에 빈 줄이 있다/);
  assert.equal(report.outcome.word, '판정불가');
});

function cli(box, args) {
  const addons = join(box.dir, 'addons');
  mkdirSync(addons, { recursive: true });
  let out = '';
  const code = main(args, {
    cwd: box.workspace,
    env: { ...process.env, HOME: box.dir, LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: addons, LAZYEL_CHECK: '' },
    stdout: { isTTY: false, write(chunk) { out += String(chunk); return true; } },
  });
  return { code, out };
}

test('CLI: open --assume (repeatable) flows to the brief; finish --checked closes one by a check receipt, the self-report stays open', (t) => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'check.mjs'), 'process.exit(1);\n');
  mark(box, 'open');
  const opened = cli(box, ['open', '답이 42가 되도록 check.mjs를 고쳐 줘', '--goal', 'check.mjs가 종료 0으로 끝난다',
    '--done', 'node check.mjs', '--scope', 'check.mjs', '--assume', '답은 상수다', '--assume', '다른 파일은 check.mjs를 읽지 않는다']);
  assert.equal(opened.code, 0, opened.out);
  assert.match(opened.out, /가정\(확인 전, 사실 아님\):\n- 1\. 답은 상수다\n- 2\. 다른 파일은 check\.mjs를 읽지 않는다/);

  writeFileSync(join(box.workspace, 'check.mjs'), "process.stdout.write('ok 42\\n');\n");
  assert.equal(cli(box, ['report', '--checked', '7: 없음']).code, 2);
  // A completion claim on a run an open assumption holds at 판정불가 is sent back once; none here.
  const finished = cli(box, ['finish', '--checked', '1: check 1', '--checked', '2: 원문을 읽었다']);
  assert.match(finished.out, /결과: 판정불가/);
  assert.match(finished.out, /- 가정 1 확인: 답은 상수다 — 완료 확인 1 `node check\.mjs` 종료 0/);
  assert.match(finished.out, /- 가정 2: 자기 신고만 있다 \(다른 파일은 check\.mjs를 읽지 않는다; 신고: 원문을 읽었다\)/);
});

test('CLI: brief --drop-assume "N: <why>" withdraws an assumption', (t) => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'check.mjs'), 'process.exit(1);\n');
  mark(box, 'open');
  const args = ['--goal', 'check.mjs가 종료 0으로 끝난다', '--done', 'node check.mjs', '--scope', 'check.mjs'];
  assert.equal(cli(box, ['open', '답이 42가 되도록 check.mjs를 고쳐 줘', ...args, '--assume', '답은 상수다']).code, 0);
  const kept = cli(box, ['brief', ...args]);
  assert.match(kept.out, /- 1\. 답은 상수다/);
  const dropped = cli(box, ['brief', ...args, '--drop-assume', '1: 입력에 따라 다르다']);
  assert.equal(dropped.code, 0, dropped.out);
  assert.match(dropped.out, /철회한 가정:\n- 답은 상수다 \(이유: 입력에 따라 다르다\)/);
});
