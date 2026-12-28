import test from 'node:test';
import assert from 'node:assert/strict';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

function table(unit, summary, value) {
  const field = `금액(${unit})`;
  const rows = [{ type: 'USER_INPUT', content: '품목별 금액' },
    { type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'view_file', args: { AbsolutePath: '/case/stock.csv' } }] },
    { type: 'GENERIC', status: 'DONE', content: `품목,${field}\n용지,96000\n색지,120000\n봉투,45000\n` }];
  const store = evidenceStore(Buffer.from(rows.map((r, i) => JSON.stringify({ ...r, step_index: i + 1 })).join('\n') + '\n'), { workspace: '/case' });
  const report = [`[fact-table src=E1 cols=품목,${field}]`, `| 품목 | ${field} |`, '|---|---:|',
    '| 용지 | 96,000 |', '| 색지 | 120,000 |', '| 봉투 | 45,000 |', `| ${summary} | ${value} |`].join('\n');
  const { verified, findings } = evidenceFindings({ store, report });
  return verified.has(7) ? 'verified' : findings.find(f => f.line === 7)?.rule;
}

test('a table mean respects the scale of the written amount', () => {
  for (const [unit, amount] of [['원','87000'], ['KRW','87,000원'], ['원','87000.0'], ['원','87,000 원'],
    ['만원','87,000만원'], ['천원','87000천원'], ['억원','87000억원'], ['USD','87000 USD'], ['개','87,000개'], ['kg','87000 kg']]) {
    assert.equal(table(unit, '평균', amount), 'verified', `${unit}: ${amount}`);
  }
  assert.equal(table('원', '평균', '87,000만원'), 'fact-claim-unbound');
  assert.equal(table('원', '평균', '8.7만원'), 'verified');
  // A note beside the unit, or another name of it, is no other scale.
  for (const [unit, amount] of [['원', '87,000원 (반올림)'], ['원', '87,000 (평균)'], ['원', '87,000원/월'], ['원', '87,000 won'], ['kg', '87,000킬로그램'], ['kg', '87,000*']]) {
    assert.equal(table(unit, '평균', amount), 'verified', `${unit}: ${amount}`);
  }
  for (const [unit, amount] of [['원', '87,000달러'], ['분', '87,000시간'], ['kg', '87,000 g'], ['만원', '87,000원']]) assert.equal(table(unit, '평균', amount), 'fact-claim-unbound', `${unit}: ${amount}`);
  // A word that is not the column's unit is another unit, known or not.
  for (const [unit, amount] of [['원', '87,000킬로그램'], ['원', '87,000 kg'], ['원', '87,000원/kg'], ['개', '87,000상자'], ['kg', '87,000근']]) {
    assert.equal(table(unit, '평균', amount), 'fact-claim-unbound', `${unit}: ${amount}`);
  }
});

test('a table total keeps the currency of its source column', () => {
  for (const [unit, amount] of [['원','261000'], ['원','261,000원'], ['KRW','₩261,000'], ['원','26만 1,000원'],
    ['USD','$261,000'], ['달러','$261000'], ['EUR','€261,000'], ['GBP','£261000'], ['JPY','¥261000'], ['CNY','¥261000']]) {
    assert.equal(table(unit, '합계', amount), 'verified', `${unit}: ${amount}`);
  }
  assert.equal(table('원', '합계', '$261,000'), 'fact-mismatch');
});
