import test from 'node:test';
import assert from 'node:assert/strict';
import { commitDraft } from '../lib/commit-msg.mjs';
import { checkRun, openRun, reportRun, writeBrief } from '../lib/run.mjs';
import { context, fakeExec, sandbox } from '../fixtures/kit.mjs';

const BRIEF = { goal: '반올림이 은행가 방식으로 맞다', done: [{ cmd: 'node --test test/round.test.mjs', expect: 0 }], scope: 'src/' };

function closed(t, results, did) {
  const box = sandbox(t);
  const ctx = context(box, { exec: fakeExec(results) });
  openRun(ctx, { task: '반올림 버그를 고쳐 줘' });
  writeBrief(ctx, BRIEF);
  checkRun(ctx);
  let out = reportRun(ctx, { did });
  // A report sent back once (a claim with no receipt) closes on the second call.
  if (out.status !== 'reported') out = reportRun(ctx, { did });
  assert.equal(out.status, 'reported');
  return { box, id: out.run.id };
}

test('the draft is built from the closed run: goal, what was done, and the receipt of each done check', (t) => {
  const { box, id } = closed(t, [{ exit: 0 }], ['`src/round.mjs`의 절반 올림을 짝수 쪽으로 바꿨다']);
  const text = commitDraft(box.workspace);
  const lines = text.split('\n');
  assert.equal(lines[0], '반올림이 은행가 방식으로 맞다');
  assert.equal(lines[1], '');
  assert.ok(lines.includes('- `src/round.mjs`의 절반 올림을 짝수 쪽으로 바꿨다'));
  assert.ok(lines.includes('확인: `node --test test/round.test.mjs` 종료 0 (확인됨)'));
  assert.equal(lines.at(-1), `Lazyel-Run: ${id} (확인됨)`);
  assert.equal(commitDraft(box.workspace, id), text);
});

test('a run that did not end verified says so in the subject, and a token never reaches the draft', (t) => {
  const { box, id } = closed(t, [{ exit: 1, output: 'not ok 1\n' }], ['토큰 ghp_abcdefghijklmnopqrstuvwxyz0123456789 을 넣어 돌렸다']);
  const text = commitDraft(box.workspace, id);
  assert.match(text.split('\n')[0], /^\[실패\] 반올림이 은행가 방식으로 맞다$/);
  assert.match(text, /확인: `node --test test\/round\.test\.mjs` 종료 1 \(실패\)/);
  assert.doesNotMatch(text, /ghp_abcdefghijklmnopqrstuvwxyz0123456789/);
});

test('there is no draft for an open run or for a workspace with no closed run', (t) => {
  const box = sandbox(t);
  assert.throws(() => commitDraft(box.workspace), /닫힌 실행이 없다/);
  const ctx = context(box);
  const { run } = openRun(ctx, { task: '반올림 버그를 고쳐 줘' });
  writeBrief(ctx, BRIEF);
  assert.throws(() => commitDraft(box.workspace, run.id), /아직 열려 있다/);
});

test('a check that was to end in another exit code says which one was expected', (t) => {
  const box = sandbox(t);
  const ctx = context(box, { exec: fakeExec([{ exit: 1 }]) });
  openRun(ctx, { task: '반올림 버그를 고쳐 줘' });
  writeBrief(ctx, { ...BRIEF, done: [{ cmd: 'node bad.mjs', expect: 1 }] });
  checkRun(ctx);
  while (reportRun(ctx).status !== 'reported');
  assert.match(commitDraft(box.workspace), /확인: `node bad\.mjs` 종료 1 \(기대 1, 확인됨\)/);
});
