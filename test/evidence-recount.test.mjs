// The figures a report works out itself (lib/evidence/recount.mjs): one its own items contradict is asked
// about with what they come to. Where some items may be meant and others not, nothing is said.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gaveUp } from '../lib/evidence/gave-up.mjs';
import { recount } from '../lib/evidence/recount.mjs';

const store = (...texts) => ({ request: '', dropped: false, items: texts.map((text) => ({ grade: 'primary', tool: 'command', command: 'cat a.csv', text })) });
const found = (lines, s = store('A-1 1,000 A-2 2,500 A-3 4,000')) => recount([lines].flat().join('\n'), s).map((f) => [f.line, f.text, f.right]);
const TABLE = ['| 번호 | 담당 | 금액(원) | 차이 |', '|---|---|---:|---:|', '| A-1 | 가람 | 1,000 | -300 |', '| A-2 | 나루 | 2,500 | +50 |', '| A-3 | 가람 | 4,000 | 0 |'];

test('a total that its own table does not come to is asked about with what the items add up to', () => {
  assert.deepEqual(found([...TABLE, '', '- 전체 금액 합계: **7,600원** (3건)']), [[7, '7,600', 7500]]);
  assert.deepEqual(found([...TABLE, '| **합계** | | **7,600** | -250 |']), [[6, '7,600', 7500]]);
  // Only the rows the line names, in the column it names.
  assert.deepEqual(found([...TABLE, '', '- **차이 불일치**: 2건 (A-1, A-2), 차이 합계 `-350원`']), [[7, '-350', -250]]);
});

test('a right total is never given another value, however the table and the line are put', () => {
  const rows = ['| 월 | 금액 |', '|---|---:|', '| 1월 | 200,000 |', '| 2월 | 250,000 |', '| 3월 | 300,000 |'];
  assert.deepEqual(found([...rows, '| 합계 | 750,000 |', '| 평균 | 250,000 |']), []);
  assert.deepEqual(found([...rows, '| 평균 | 250,000 |', '| 합계 | 750,000 |']), []);
  assert.deepEqual(found(['| 항목 | 금액 |', '|---|---:|', '| 가 | 100,000 |', '| 나 | 250,000 |', '| 소계 | 350,000 |', '| 다 | 450,000 |', '| 소계 | 450,000 |', '| 합계 | 800,000 |']), []);
  assert.deepEqual(found(['| 방 | 발화 | 발신자 |', '|---|---|---|', '| A | 100 | 12 |', '| B | 200 | 15 |', '| 합계 | 300 | 18 |']), []);
  assert.deepEqual(found(['| 구분 | 금액 |', '|---|---:|', '| 지급 | 100,000 |', '| 환수 | 25,000 |', '| 합계 | 75,000 |']), []);
  assert.deepEqual(found(['| 구분 | 금액 |', '|---|---:|', '| 입금 | 1,000,000 |', '| 출금 | 300,000 |', '| 합계 | 700,000 |']), []);
  assert.deepEqual(found(['| 항목 | 금액(천원) |', '|---|---:|', '| 가 | 1,235 |', '| 나 | 2,346 |', '| 합계 | 3,580 |']), []);
  assert.deepEqual(found(['| 번호 | 금액(천원) |', '|---|---:|', '| A-1 | 1,000 |', '| A-2 | 2,000 |', '', '- 전체 금액 합계: 3,000,000원']), []);
  for (const line of ['- 나루를 제외한 금액 합계: 5,000원', '- 상위 2건 금액 합계: 6,500원', '- 가람 금액 합계: 5,000원', '- 유효 금액 합계: 3,500원', '- 1,000원 이상 금액 합계: 9,100원', '- 금액 합계 4,900원(2건)', '- 전체 금액 합계: 7,500원',
    '- 전체 금액 합계는 약 7,000원', '- 차이 절댓값 합계 350원', '- 중복 없는 금액 합계: 3,500원']) assert.deepEqual(found([...TABLE, '', line]), [], line);
  assert.deepEqual(found(['| 상위 거래 | 금액 |', '|---|---|', '| A | 1,000,000 |', '| B | 500,000 |', '', '- 전체 금액 합계: 3,200,000원']), []);
  // Part of the material above, or a second table: which items are meant is not known.
  assert.deepEqual(found(['주요 항목만 옮긴다.', ...TABLE, '', '- 전체 금액 합계: 9,100원']), []);
  assert.deepEqual(found([...TABLE, '', ...TABLE, '', '- 전체 금액 합계: 15,100원']), []);
});

test('a total any output shows is left alone, but not one only Lazyel\'s own listing repeats', () => {
  const wrong = [...TABLE, '', '- 전체 금액 합계: 8,123원'];
  const s = store('A-1 1,000');
  s.items.push({ grade: 'processed', tool: 'command', command: 'python3 sum.py', text: 'total 8123.0' });
  assert.deepEqual(found(wrong, s), []);
  s.items = [{ grade: 'processed', tool: 'command', command: 'node "/x/bin/lazyel" evidence lines --summary', text: '계산값, 근거에 없음: 8,123' }];
  assert.deepEqual(found(wrong, s), [[7, '8,123', 7500]]);
});

test('a count beside a longer list and an equation that does not come out are asked about', () => {
  assert.deepEqual(found('- 초과 7건(`A-1`, `A-2`, `A-3`, `A-4`, `A-5`, `A-6`, `A-7`, `A-8`) 중 승인 2건'), [[1, '7건', 8]]);
  assert.deepEqual(found('- 순지급: `4,000 - 1,000 = 3,100원`'), [[1, '3,100원', 3000]]);
  for (const line of ['- 초과 3건(`A-1`, `A-2`, `A-3`)', '- 초과 7건(`A-1`, `A-2`)', '- 중복 1건(PY-1, PY-2)', '- 같은 시각 2건(PY-1, PY-2, PY-3)', '- 맞바뀐 2건(PY-1, PY-2, PY-3, PY-4)', '- 초과 2건(`A-1` 300원, `A-2` 200원, `A-3`)',
    '- 순지급: `4,000 - 1,000 = 3,000원`', '- 시작 09:10 + 15 = 09:25', '- `09:10 + 15 = 09:25`', '- 비율: `33.3 + 33.3 + 33.3 = 100.0`', '- 약 1/3 = 33%', '- `2034-02-20 = 시작`']) assert.deepEqual(found(line), [], line);
});

test('a line that says it was not checked, a quotation and a code block are left alone', () => {
  for (const line of ['- 전체 금액 합계 9,999원은 확인하지 못했다', '- 원문: "전체 금액 합계 9,999원"', '> 전체 금액 합계 9,999원', '```\n전체 금액 합계 9,999\n```']) assert.deepEqual(found([...TABLE, '', line]), [], line);
  assert.deepEqual(recount([...TABLE, '', '- 전체 금액 합계 9,999원'].join('\n'), store(''), { skip: new Set([7]) }), []);
});

test('a report of any shape is gone through in little time', () => {
  const time = (text) => { const began = Date.now(); recount(text, store('x')); gaveUp(text); return Date.now() - began; };
  assert.ok(time(`${[...TABLE, '', ...Array(6).fill('- 전체 금액 합계: 9,999원')].join('\n')}\n`.repeat(600)) < 2000);
  assert.ok(time('합계 123원 '.repeat(15000)) < 2000);
  assert.ok(time('| 1 |\n'.repeat(130000)) < 2000);
  assert.ok(time('확인하지 못했다 발화 수 '.repeat(9000)) < 2000);
});

test('lines left uncounted: not one that says nothing was, nor what was deleted', () => {
  for (const line of ['- 도구 제한으로 확인하지 못한 항목은 없다.', '- 방별 건수가 확인되지 않은 방은 없다', '- 삭제된 메시지의 건수는 확인할 수 없다.', '- 출력 제한으로 읽지 못한 줄은 0건이다.', '- 지워진 로그의 줄 수는 확인하지 못했다.', '- 출력 한도는 10장이며 인쇄자는 확인하지 못했다.', '- 처음 스크립트는 차단되었지만 되지 않은 부분은 sqlite3로 다시 셌다.', '- 다른 방의 메시지 수는 이 자료로 확인할 수 없다.', '- 접근 코드가 차단되어 있어 출입자를 확인하지 못했다.', '- 다른 단톡방의 메시지 수는 이 파일로 확인할 수 없다.', '- 그 밖의 방 메시지 수는 확인할 수 없다.']) assert.deepEqual(gaveUp(line), [], line);
  for (const line of ['- 대화 파일의 뒷부분은 읽지 못했다.', '- 바이트 제한으로 단어별 발화 수는 확인하지 못했다.', '- 방별 건수는 확인되지 않았다']) assert.deepEqual(gaveUp(line), [1], line);
});

const table = (head, ...rows) => [`| ${head} |`, `|${'---|'.repeat(head.split('|').length)}`, ...rows.map((r) => `| ${r} |`)];
const quiet = (cases) => { for (const lines of cases) for (const end of ['\n', '\r\n']) assert.deepEqual(found([lines].flat().join(end), store('')), [], [lines].flat().join('\n')); };

test('money in and out, rows left out and rounded figures: a right total is not asked about', () => {
  quiet([
    table('일자 | 구분 | 금액', '1일 | 입금 | 1,000,000', '2일 | 출금 | 300,000', '합계 | | 700,000'),
    [...table('일자 | 내용 | 금액', '1일 | 회비 입금 | 1,000,000', '2일 | 장비 구입(출금) | 300,000'), '', '합계: 700,000원'],
    // Not a word says which way the money went, or that a row was not counted.
    table('일자 | 구분 | 건수 | 금액 | 수수료', '1일 | 회비 | 10 | 1,000,000 | 1,000', '2일 | 장비 | 5 | 300,000 | 500', '합계 | | 15 | 700,000 | 1,500'),
    table('번호 | 상태 | 금액', '가 | 확정 | 150,000', '나 | 보류 | 165,000', '다 | 확정 | 80,000', '라 | 보류 | 20,000', '합계 | | 230,000'),
    ['(단위: 천원)', '', ...table('항목 | 금액', '가 | 1,235', '나 | 2,346', '합계 | 3,580')],
    table('항목 | 금액', '가 | 1,235', '나 | 2,346', '합계 | 3,580'),
    [...table('항목 | 금액(천원)', '가 | 1,235', '나 | 2,346'), '', '- 합계: 3,580천원'],
    table('항목 | 무게(톤)', '가 | 33.3', '나 | 66.6', '합계 | 100.0'),
    table('방 | 발화 | 일수 | 발화/일', 'A | 1,000 | 10 | 100', 'B | 2,000 | 10 | 200', '합계 | 3,000 | 20 | 150'),
  ]);
  assert.deepEqual(found(table('일자 | 금액(원)', '1일 | 1,235', '2일 | 2,346', '합계 | 3,580')), [[5, '3,580', 3581]]);
});

test('a total row beside words about a part is asked about where its other columns come out', () => {
  const rows = (total) => ['기간 외 기록은 제외했다.', '', ...table('방 | 전체 줄 | 발화 | 1개 이상 포함', '가 | 1,635 | 327 | 38', '나 | 1,425 | 281 | 40', '다 | 1,532 | 320 | 34', `방별 합계 | ${total}`)];
  assert.deepEqual(found(rows('4,592 | 928 | 112')), []);
  assert.deepEqual(found(rows('4,692 | 928 | 112')), [[8, '4,692', 4592]]);
  // Counted once each they may be fewer than the sum, and never more.
  assert.deepEqual(found(rows('4,592 | 928 | 109')), []);
  assert.deepEqual(found(rows('4,592 | 928 | 122')), [[8, '122', 112]]);
  // No other column vouches for the row.
  assert.deepEqual(found(['상위 방만 옮긴다.', '', ...table('방 | 줄', '가 | 1,635', '나 | 1,425', '합계 | 9,060')]), []);
});

test('a column that adds up its rows: the one row that does not come out', () => {
  const rows = (third, total) => table('발신자 | 1월 | 2월 | 합계', '가 | 80 | 40 | 120', '나 | 50 | 60 | 110', `다 | 70 | 90 | ${third}`, `합계 | 200 | 190 | ${total}`);
  assert.deepEqual(found(rows(160, 390)), []);
  assert.deepEqual(found(rows(150, 390)), [[5, '150', 160]]);
  assert.deepEqual(found(rows(160, 380)), [[6, '380', 390]]);
  quiet([
    // People of both months are counted once; what is given back is taken away; the last stock is the stock.
    table('항목 | 1월 | 2월 | 합계', '발화 | 100 | 200 | 300', '파일 | 50 | 60 | 110', '참여자 | 12 | 15 | 18'),
    table('항목 | 입금 | 출금 | 합계', '가 | 100 | 0 | 100', '나 | 200 | 0 | 200', '다 | 300 | 50 | 250'),
    table('항목 | 1월 | 2월 | 합계', '매출 | 10,000 | 20,000 | 30,000', '구매 | 5,000 | 6,000 | 11,000', '재고 | 80,000 | 90,000 | 90,000'),
  ]);
});

test('a total right after its list, and one right after items in brackets', () => {
  assert.deepEqual(found(['- 가방: 1,200원', '- 나방: 1,500원', '- 합계: 2,800원']), [[3, '2,800', 2700]]);
  assert.deepEqual(found('- 불일치 2건(`CY-1` -1,000원, `CY-2` +300원), 차이 합계 **-900원**'), [[1, '-900', -700]]);
  quiet([
    ['- 가방: 1,200원', '  - 수수료 100원', '- 나방: 1,500원', '- 합계: 2,700원'],
    ['- 회비: 1,000,000원', '- 간식: 300,000원', '- 합계: 700,000원'],
    ['주요 항목은 다음과 같다.', '- 가방: 1,200원', '- 나방: 1,500원', '- 합계: 9,700원'],
    ['- 가방: 12명', '- 나방: 15명', '- 합계: 18명'],
    '- 불일치 2건(CY-1 -1,000원, CY-2 +300원), 차이 합계 -700원',
    '- 불일치 3건(CY-1 -1,000원, CY-2 +300원), 차이 합계 -900원',
    '- 2건(CY-1 1,000원, CY-2 300원), 전체 합계 9,300원',
    '- 반려 2건(CY-1 1,000원, CY-2 300원), 승인 합계 9,300원',
    [...table('화물 | 순지급 | 인정액', 'CY-1 | 100 | 200', 'CY-2 | 500 | 200'), '', '- 순지급과 인정액 불일치 2건(CY-1, CY-2), 차이 합계 200원'],
  ]);
});

test('an equation after a label or a bullet is worked out, and one that goes on from a figure is not', () => {
  for (const lead of ['- 차이: ', '차이: ', '- **차이**: ', '- ', '* ', '1. ', '- 차이는 ', '- 순지급(원장): ', '- 방별 합 ']) assert.deepEqual(found(`${lead}4,000 - 1,000 = 3,100원`), [[1, '3,100원', 3000]], lead);
  assert.deepEqual(found('- 방별 합(`38+42+40+34 = 164`)'), [[1, '164', 154]]);
  quiet(['- 차이: 4,000 - 1,000 = 3,000원', '- 총액은 3개 × 1,000 + 500 = 3,500', '- 잔액 10,000에서 4,000 - 1,000 = 7,000', '- 이월금 포함 4,000 - 1,000 = 5,000', '- 3 x 4 + 5 = 17', '- 100 + 200 = 150 (평균)', '- 총 A + 4,000 - 1,000 = 9,000', '- (단위: 천원) 1,235 + 2,346 = 3,580', '- 방별 합(`38+42+40+34 = 154`)']);
});

test('long lines and long tables of sums take little time', () => {
  const s = store('x');
  for (const text of ['1+', '+1', '4,000 - 1,000 = ', '(A-1 1,000원, ', '차이: 1,'].map((part) => `${part.repeat(Math.floor(1400 / part.length))}= 합계\n`.repeat(90))
    .concat([...table('번호 | 금액 | 상태', ...Array(4300).fill('A-1 | 1,000 | 확정'), '합계 | 9,300,000 | ')].join('\n'), `${table('번호 | 금액', 'A-1 | 5', 'A-2 | 6').join('\n')}\n\n`.repeat(2000) + '- A-1 A-2 금액 합계: 99원\n'.repeat(300))) {
    const began = Date.now();
    recount(text, s);
    assert.ok(Date.now() - began < 1000, `${Date.now() - began} ms: ${text.slice(0, 40)}`);
  }
});
