// The figures a report works out itself (lib/evidence/recount.mjs): each is worked out again from
// the report's own items, and only one that comes to something else, or stands nowhere, is asked about.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recount } from '../lib/evidence/recount.mjs';

const store = (...texts) => ({ request: '', dropped: false, items: texts.map((text) => ({ grade: 'primary', tool: 'command', command: 'cat a.csv', text })) });
const found = (text, s = store('A-1 1,000 A-2 2,500 A-3 4,000')) => recount(text, s).map((f) => [f.line, f.text, f.right]);
const TABLE = ['| 번호 | 담당 | 금액(원) | 차이 |', '|---|---|---:|---:|', '| A-1 | 가람 | 1,000 | -300 |', '| A-2 | 나루 | 2,500 | +50 |', '| A-3 | 가람 | 4,000 | 0 |'];

test('a total that its own table does not come to is asked about with what the items add up to', () => {
  assert.deepEqual(found([...TABLE, '', '- 전체 금액 합계: **7,600원** (3건)'].join('\n')), [[7, '7,600', 7500]]);
  assert.deepEqual(found([...TABLE, '| **합계** | | **7,600** | -250 |'].join('\n')), [[6, '7,600', 7500]]);
  // Only the rows the line names, in the column it names.
  assert.deepEqual(found([...TABLE, '', '- **차이 불일치**: 2건 (A-1, A-2), 차이 합계 `-350원`'].join('\n')), [[7, '-350', -250]]);
});

test('a figure the report itself gives, or any output shows, is not asked about', () => {
  for (const line of ['- 전체 금액 합계: 7,500원', '- 차이 합계는 -250원', '- 차이 절댓값 합계 350원', '- 담당 가람 금액 합계 5,000원', '- A-2와 A-3 금액 합계 6,500원',
    '- 금액 합계 1만 원 (`4,000 + 6,000`)', '- 각 6,000건씩 총 18,000건', '- 차액은 4,000원 − 2,500원 = 1,500원', '- 합계는 약 9,000원']) assert.deepEqual(found([...TABLE, '', line].join('\n')), [], line);
  // A script of the conversation printed it: a program worked it out.
  const s = store('A-1 1,000');
  s.items.push({ grade: 'processed', tool: 'command', command: 'python3 sum.py', text: 'total 8123.0' });
  assert.deepEqual(found('- 합계 8,123원', s), []);
  // Lazyel's own listing repeats the report: it shows nothing.
  s.items = [{ grade: 'processed', tool: 'command', command: 'node "/x/bin/lazyel" evidence lines --summary', text: '계산값, 근거에 없음: 8,123' }];
  assert.deepEqual(found('- 합계 8,123원', s), [[1, '8,123', null]]);
});

test('a count beside a list of another length and an equation that does not come out are asked about', () => {
  assert.deepEqual(found('- 초과 7건(`A-1`, `A-2`, `A-3`) 중 승인 2건'), [[1, '7건', 3]]);
  assert.deepEqual(found('- 순지급 `4,000 - 1,000 = 3,100원`'), [[1, '3,100원', 3000]]);
  for (const line of ['- 초과 3건(`A-1`, `A-2`, `A-3`)', '- 초과 7건(`A-1`, `A-2` 등)', '- 초과 7건(예: `A-1`, `A-2`)', '- 각각 7건(`A-1`, `A-2`)', '- 초과 7건(`A-1` 300원, `A-2` 200원)',
    '- 순지급 `4,000 - 1,000 = 3,000원`', '- 약 1/3 = 33%', '- `2034-02-20 = 시작`']) assert.deepEqual(found(line), [], line);
});

test('a line that says it was not checked, a quotation and a code block are left alone', () => {
  for (const text of ['- 합계 9,999원은 확인하지 못했다', '- 원문: "합계 9,999원으로 알고 있습니다"', '> 합계 9,999원', '```\n합계 9,999\n```']) assert.deepEqual(found(text), [], text);
  assert.deepEqual(recount('- 합계 9,999원', store(''), { skip: new Set([1]) }), []);
});
