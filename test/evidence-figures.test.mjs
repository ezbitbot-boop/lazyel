// Figures of a marker are compared and worked out exactly, as decimals, and a unit is the unit
// that is written (docs/evidence-markers.md §4.3–4.5).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

// A conversation that read one file, and the verdict on each line of a report about it.
function verdicts(file, lines) {
  const rows = [
    { step_index: 1, type: 'USER_INPUT', content: 'm.csv를 조사해 주세요' },
    { step_index: 2, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'view_file', args: { AbsolutePath: '/case/m.csv' } }] },
    { step_index: 3, type: 'GENERIC', status: 'DONE', content: file },
  ];
  const store = evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace: '/case' });
  const { findings, verified } = evidenceFindings({ report: lines.join('\n'), store });
  return lines.map((_, i) => (verified.has(i + 1) ? 'verified' : findings.filter((f) => f.line === i + 1).map((f) => `${f.block ? 'block' : 'note'}:${f.rule}`).join(',')));
}

test('a whole amount is that amount to the last won', () => {
  const amount = (n) => `- 금액 ${n.toLocaleString('en-US')}원 [fact src=E1 row=2 field=amount value=${n}]`;
  assert.deepEqual(verdicts('id,amount\n1,1919400000\n', [amount(1919400000), amount(1919400001), amount(1919399999)]),
    ['verified', 'block:fact-mismatch', 'block:fact-mismatch']);
  // The same number written another way is the same number.
  assert.deepEqual(verdicts('id,amount,rate\n1,"1,919,400,000",1.50\n', [
    '- 금액 1,919,400,000원 [fact src=E1 row=2 field=amount value=1919400000]',
    '- 비율 1.5 [fact src=E1 row=2 field=rate value=1.5]',
    '- 비율 1.51 [fact src=E1 row=2 field=rate value=1.51]',
  ]), ['verified', 'verified', 'block:fact-mismatch']);
});

test('kB and KiB are two units', () => {
  const size = (unit) => `- 크기 2048 ${unit} [fact src=E1 row=2 field=size(KB) value=2048 unit=${unit}]`;
  assert.deepEqual(verdicts('id,size(KB)\n1,2048\n', [size('KB'), size('kB'), size('KiB'), size('MB')]), ['verified', 'verified', 'block:fact-unit', 'block:fact-unit']);
  assert.deepEqual(verdicts('id,size(MiB)\n1,512\n', ['- 크기 512 MiB [fact src=E1 row=2 field=size(MiB) value=512 unit=MiB]', '- 크기 512 MB [fact src=E1 row=2 field=size(MiB) value=512 unit=MB]']),
    ['verified', 'block:fact-unit']);
});

test('a difference in time is exact in the unit it is given in', () => {
  const lines = [
    '- 시작 [fact src=E1 row=2 field=ts value="2026-04-01 09:00:00" id=F1]',
    '- 종료 [fact src=E1 row=3 field=ts value="2026-04-01 10:20:00" id=F2]',
    '- 차 80분 [fact op=diff of=F2,F1 unit=min value=80]',
    '- 차 4800초 [fact op=diff of=F2,F1 unit=s value=4800]',
    '- 차 1시간 [fact op=diff of=F2,F1 unit=h value=1]',
    '- 차 60분 [fact op=diff of=F2,F1 unit=min value=60]',
    '- 차 -80분 [fact op=diff of=F1,F2 unit=min value=-80]',
  ];
  assert.deepEqual(verdicts('id,ts\n1,2026-04-01 09:00:00\n2,2026-04-01 10:20:00\n', lines),
    ['verified', 'verified', 'verified', 'verified', 'block:fact-mismatch', 'block:fact-mismatch', 'verified']);
  // An hour and a half is 1.5 h.
  assert.deepEqual(verdicts('id,ts\n1,2026-04-01 09:00:00\n2,2026-04-01 10:30:00\n', [lines[0], '- 종료 [fact src=E1 row=3 field=ts value="2026-04-01 10:30:00" id=F2]', '- 차 1.5시간 [fact op=diff of=F2,F1 unit=h value=1.5]']),
    ['verified', 'verified', 'verified']);
});

test('an average is worked out in decimal and rounded once, half away from zero', () => {
  const avg = (v) => `- 평균 ${v} [fact src=E1 op=avg field=x value=${v}]`;
  // 1.00 and 1.01 average exactly 1.005.
  assert.deepEqual(verdicts('id,x\n1,1.00\n2,1.01\n', [avg('1.01'), avg('1.00'), avg('1.005'), avg('1.0')]), ['verified', 'block:fact-mismatch', 'verified', 'verified']);
  assert.deepEqual(verdicts('id,x\n1,1\n2,2\n3,2\n', [avg('1.67'), avg('1.7'), avg('2'), avg('1.66')]), ['verified', 'verified', 'verified', 'block:fact-mismatch']);
  assert.deepEqual(verdicts('id,x\n1,-1.00\n2,-1.01\n', [avg('-1.01'), avg('-1.00')]), ['verified', 'block:fact-mismatch']);
});

test('a sum is the same sum by a column and by its facts', () => {
  assert.deepEqual(verdicts('id,x\n1,0.1\n2,0.2\n', [
    '- A 0.1 [fact src=E1 row=2 field=x value=0.1 id=F1]',
    '- B 0.2 [fact src=E1 row=3 field=x value=0.2 id=F2]',
    '- 합계 0.3 [fact op=sum of=F1,F2 value=0.3]',
    '- 합계 0.3 [fact op=sum src=E1 field=x value=0.3]',
    '- 합계 0.31 [fact op=sum of=F1,F2 value=0.31]',
    '- 합계 0.31 [fact op=sum src=E1 field=x value=0.31]',
    '- 차 -0.1 [fact op=diff of=F1,F2 value=-0.1]',
    '- 비율 50% [fact op=ratio of=F1,F2 unit=% value=50]',
    '- 비율 0.5 [fact op=ratio of=F1,F2 value=0.5]',
  ]), ['verified', 'verified', 'verified', 'verified', 'block:fact-mismatch', 'block:fact-mismatch', 'verified', 'verified', 'verified']);
  // Sums by group are exact too.
  assert.deepEqual(verdicts('team,x\na,0.1\na,0.2\nb,0.7\n', ['- 팀별 합계 a 0.3, b 0.7 [fact op=group src=E1 by=team agg=sum:x value="a:0.3,b:0.7"]', '- 팀별 합계 a 0.4, b 0.7 [fact op=group src=E1 by=team agg=sum:x value="a:0.4,b:0.7"]']),
    ['verified', 'block:fact-mismatch']);
});

test('one figure with two units on a line: each unit is some marker\'s', () => {
  const size = '[fact src=E1 row=2 field=size(KB) value=25 unit=KB]', delay = '[fact src=E1 row=2 field=elapsed(ms) value=25 unit=ms]';
  assert.deepEqual(verdicts('id,size(KB),elapsed(ms)\n1,25,25\n', [
    `- 크기 25 KB, 지연 25 ms ${size} ${delay}`,
    `- 크기 25 KB ${size}`,
    `- 지연 25 ms ${delay}`,
    // A unit that is no marker's for that figure is still another unit.
    `- 크기 25 MB, 지연 25 ms ${size} ${delay}`,
    `- 크기 25 ms ${size}`,
  ]), ['verified', 'verified', 'verified', 'block:fact-unit', 'block:fact-unit']);
});
