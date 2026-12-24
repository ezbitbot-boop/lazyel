// bench/blind-1224f: cases by a reviewer who read the code with no knowledge of earlier reviews. What each
// should give is the reviewer's; the ids below are the ones decided otherwise (docs/REVIEW-1222.md).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cases } from '../bench/blind-1224f/evidence.mjs';
import { conversation, judge, read } from '../bench/blind-1222/lib.mjs';

const kindOf = (c) => judge(conversation(c.steps, c.ask), c.report, c.line ?? 1).split(':')[0];
const DECIDED = new Set(['F04f', 'F04g', 'F07o', 'F12g', 'F12j', 'F15n', 'F15r', 'F21d']);

test('no true line is sent back, and one the evidence shows is verified', () => {
  const wrong = cases.filter((c) => c.truth && !DECIDED.has(c.id)).map((c) => [c.id, c.want, kindOf(c)]).filter(([, , got]) => got === 'block');
  assert.deepEqual(wrong, []);
  const lost = cases.filter((c) => c.truth && c.want === 'verified' && !DECIDED.has(c.id)).map((c) => [c.id, kindOf(c)]).filter(([, got]) => got !== 'verified').map(([id]) => id);
  // Left to a person: a sum said of `모두` or `in total`, and a cited quantity.
  assert.deepEqual(lost, ['F12e', 'F12f', 'F17a']);
});

test('no false line is called verified', () => {
  assert.deepEqual(cases.filter((c) => !c.truth && !DECIDED.has(c.id) && kindOf(c) === 'verified').map((c) => c.id), []);
});

test('a column named in quotes is the marker’s own, and a heading in brackets needs its column on the line', () => {
  const at = (out, line) => judge(conversation([read('t.csv', out)], '정리해 줘'), `- ${line}`, 1);
  const sales = '지역,수량,금액\n서울,3,200000\n부산,2,150000\n대구,5,175000\n', sum = '[fact op=sum src=E1 field=금액 value=525000]';
  assert.equal(at(sales, `'금액' 합계는 525,000원이다 ${sum}`), 'verified');
  for (const other of ['수량', '지역']) assert.match(at(sales, `'${other}' 합계는 525,000원이다 ${sum}`), /^block/, other);
  const pay = '이름,급여(세전),세금\n김하나,3200000,300000\n이서준,2900000,250000\n', cell = '[fact src=E1 key=이름:김하나 field=급여(세전) value=3200000 unit=원]';
  assert.equal(at(pay, `김하나의 세전 급여는 3,200,000원이다 ${cell}`), 'verified');
  assert.match(at(pay, `김하나의 세금은 3,200,000원이다 ${cell}`), /^block/);
});
