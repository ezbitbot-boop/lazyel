// A plan rests on beliefs about the problem. Only a directly checked one is a fact: `--assume`
// writes the rest into the brief as unchecked, the report keeps each open one under
// 확인하지 못한 것 (판정불가, never 확인됨), and `--checked "N: <근거>"` closes one with its evidence.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkRun, openRun, reportRun, writeBrief } from '../lib/run.mjs';
import { main } from '../lib/cli.mjs';
import { context, fakeExec, mark, sandbox } from '../fixtures/kit.mjs';

const BRIEF = { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' };
const steps = (dir) => readFileSync(join(dir, 'steps.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));

function started(t, assumptions) {
  const box = sandbox(t);
  const ctx = context(box, { exec: fakeExec([{ exit: 0 }]), model: 'gemini-4-neon-high' });
  const opened = openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  const briefed = writeBrief(ctx, { ...BRIEF, assumptions });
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

test('--checked closes an assumption with its evidence, recorded in the chained ledger', (t) => {
  const { ctx, opened } = started(t, ['입력은 UTF-8이다', '빈 줄은 오지 않는다']);
  checkRun(ctx);
  assert.throws(() => reportRun(ctx, { checked: [['3', 'file -I data.txt']] }), /가정 3/);
  const half = reportRun(ctx, { checked: [['1', '`file -I data.txt` → charset=utf-8']] }).report;
  assert.equal(half.outcome.word, '판정불가');
  assert.match(half.text, /- 가정 1 확인: 입력은 UTF-8이다 — 근거 `file -I data\.txt` → charset=utf-8/);
  assert.match(half.text, /확인하지 못한 것:\n- 가정 2: 확인하지 않은 전제다 \(빈 줄은 오지 않는다\)/);
  assert.doesNotMatch(half.text, /- 가정 1: /);
  assert.deepEqual(steps(opened.dir).filter((s) => s.type === 'assumption').map((s) => s.n), [1]);
});

test('with every assumption checked the run can close 확인됨', (t) => {
  const { ctx } = started(t, ['입력은 UTF-8이다']);
  checkRun(ctx);
  const { report } = reportRun(ctx, { checked: [['1', 'file -I → utf-8']] });
  assert.equal(report.outcome.word, '확인됨');
  assert.match(report.text, /확인하지 못한 것: 없음/);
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

test('CLI: open --assume (repeatable) flows to the brief, finish --checked closes one, the other stays open', (t) => {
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
  const finished = cli(box, ['finish', '--checked', '1: check.mjs 원문에 입력이 없다']);
  assert.match(finished.out, /결과: 판정불가/);
  assert.match(finished.out, /- 가정 1 확인: 답은 상수다 — 근거 check\.mjs 원문에 입력이 없다/);
  assert.match(finished.out, /- 가정 2: 확인하지 않은 전제다 \(다른 파일은 check\.mjs를 읽지 않는다\)/);
});
