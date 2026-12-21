import test from 'node:test';
import assert from 'node:assert/strict';
import { sweepingClaims } from '../lib/guards/sweeping.mjs';
import { checkRun, openRun, reportRun, writeBrief } from '../lib/run.mjs';
import { context, fakeExec, sandbox } from '../fixtures/kit.mjs';

test('scope and absence claims with no count and no named thing are marked', () => {
  const text = [
    '모든 테스트를 고쳤다',
    '테스트 12개 모두 통과',
    '`src/` 아래 전부 바꿨다',
    '100% 끝냈다',
    '회귀 없음',
    'grep으로 찾아봤지만 호출하는 곳이 없다',
    '`grep -rn retry src` 결과 호출하는 곳 0건',
    'All callers updated.',
    'No errors.',
    'Fixed the parser.',
    '설명서를 고쳤다',
  ].join('\n');
  assert.deepEqual(sweepingClaims(text).map((c) => [c.line, c.kind]), [
    [1, 'scope'], [4, 'scope'], [5, 'absence'], [6, 'absence'], [8, 'scope'], [9, 'absence'],
  ]);
});

test('the report marks unbacked sweeping claims beside the other machine checks', (t) => {
  const box = sandbox(t);
  const ctx = context(box, { exec: fakeExec([{ exit: 0, output: '# pass 3\n' }]) });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  checkRun(ctx);
  const { report } = reportRun(ctx, { did: ['모든 호출부를 고쳤다', '남은 오류 없음'] });
  assert.match(report.text, /기계 확인: 존재 0개 중 0개 없음, 슬롭 0건, 근거 없는 범위·부재 주장 2건\n- 근거 없는 범위 주장: 모든 호출부를 고쳤다\n- 근거 없는 부재 주장: 남은 오류 없음\n/);
});

test('전부터, 전체적인 and a condition claim neither scope nor absence', () => {
  assert.deepEqual(sweepingClaims('전부터 있던 버그를 고쳤다\n전체적인 구조를 적었다\n오류가 없다면 저장한다'), []);
});
