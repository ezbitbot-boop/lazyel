// The figures a report works out itself (lib/evidence/recount.mjs): one its own items contradict is asked
// about with what they come to. Where some items may be meant and others not, nothing is said.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { worked } from '../fixtures/kit.mjs';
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
  const time = (text) => { const began = worked(); recount(text, store('x')); gaveUp(text); return worked() - began; };
  assert.ok(time(`${[...TABLE, '', ...Array(6).fill('- 전체 금액 합계: 9,999원')].join('\n')}\n`.repeat(600)) < 2000);
  assert.ok(time('합계 123원 '.repeat(15000)) < 2000);
  assert.ok(time('| 1 |\n'.repeat(130000)) < 2000);
  // A long run of digits right above a table.
  assert.ok(time(`\`\`\`\n${'1,234'.repeat(90000)}\n\`\`\`\n${TABLE.join('\n')}\n| 합계 | | 9,999 | |\n`) < 2000);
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

test('a total row beside words about a part is left alone, whatever its other columns come to', () => {
  const rows = (total) => ['기간 외 기록은 제외했다.', '', ...table('방 | 전체 줄 | 발화 | 1개 이상 포함', '가 | 1,635 | 327 | 38', '나 | 1,425 | 281 | 40', '다 | 1,532 | 320 | 34', `방별 합계 | ${total}`)];
  for (const total of ['4,592 | 928 | 112', '4,692 | 928 | 112', '4,592 | 928 | 109', '4,592 | 928 | 122']) assert.deepEqual(found(rows(total)), [], total);
  assert.deepEqual(found(['상위 방만 옮긴다.', '', ...table('방 | 줄', '가 | 1,635', '나 | 1,425', '합계 | 9,060')]), []);
});

test('a column that adds up its rows: the one row that does not come out', () => {
  const rows = (third, total) => table('발신자 | 1월 | 2월 | 합계', '가 | 80 | 40 | 120', '나 | 50 | 60 | 110', `다 | 70 | 90 | ${third}`, `합계 | 200 | 190 | ${total}`);
  assert.deepEqual(found(rows(160, 390)), []);
  assert.deepEqual(found(rows(150, 390)), [[5, '150', 160]]);
  assert.deepEqual(found(rows(160, 480)), [[6, '480', 390]]);
  quiet([
    // People of both months are counted once; what is given back is taken away; the last stock is the stock.
    table('항목 | 1월 | 2월 | 합계', '발화 | 100 | 200 | 300', '파일 | 50 | 60 | 110', '참여자 | 12 | 15 | 18'),
    table('항목 | 입금 | 출금 | 합계', '가 | 100 | 0 | 100', '나 | 200 | 0 | 200', '다 | 300 | 50 | 250'),
    table('항목 | 1월 | 2월 | 합계', '매출 | 10,000 | 20,000 | 30,000', '구매 | 5,000 | 6,000 | 11,000', '재고 | 80,000 | 90,000 | 90,000'),
  ]);
});

test('a total after a list or after items in brackets is not worked out: which of them it is of is not known', () => {
  quiet([
    ['- 숙박비: 120,000원', '- 교통비: 45,000원', '  (왕복 기차)', '- 식비: 30,000원', '- 합계: 195,000원'],
    ['- 상품: 50,000원', '- 쿠폰: 5,000원', '- 포인트: 3,000원', '- 합계: 42,000원'],
    ['- 사과 3개: 개당 1,000원', '- 배 2개: 개당 2,000원', '- 합계: 7,000원'],
    '- 고액 2건(CY-1 1,000원, CY-2 300원) 포함 합계 9,300원',
    '- 고액(CY-1 1,000원, CY-2 300원), 합계 9,300원(나머지 8,000원 포함)',
    [...table('화물 | 순지급 | 인정액', 'CY-1 | 100 | 200', 'CY-2 | 500 | 200'), '', '- 순지급과 인정액 불일치 2건(CY-1, CY-2), 차이 합계 200원'],
  ]);
});

test('a total no way of reading the rows gives is still asked about, beside a remark or among rows of another state', () => {
  // Figures with a sign, and rows with a word of money taken away or called off, are not added up.
  assert.deepEqual(found(table('번호 | 차이(원)', 'A | -300', 'B | +50', '합계 | -9,999')), []);
  for (const [head, word] of [['비고', '지출결의서 있음'], ['상태', '취소']]) assert.deepEqual(found(table(`번호 | ${head} | 금액(원)`, `A | ${word} | 1,000`, 'B | | 2,500', 'C | | 4,000', '합계 | | 9,999')), [], word);
  assert.deepEqual(found(table('번호 | 비고 | 금액(원)', 'A | 가람 접수 | 1,000', 'B | | 2,500', 'C | | 4,000', '합계 | | 9,999')), [[6, '9,999', 7500]]);
  // Who took a row in is no reason to leave it out; its state is.
  const rows = (head, a, b) => table(`번호 | ${head} | 금액(원)`, `A | ${a} | 1,000`, `B | ${b} | 2,500`, `C | ${a} | 4,000`, `D | ${b} | 3,000`, '합계 | | 5,000');
  assert.deepEqual(found(rows('담당', '가람', '나루')), [[7, '5,000', 10500]]);
  assert.deepEqual(found(rows('상태', '확정', '보류')), []);
});

test('an average under a total is not asked about: the plain one anywhere, one by size where the column says so', () => {
  quiet([
    table('팀 | 응시 | 합격률', '가 | 100 | 90', '나 | 300 | 70', '합계 | 400 | 75'),
    table('팀 | 인원 | 나이', '가 | 10 | 31', '나 | 30 | 45', '합계 | 40 | 42'),
    table('구간 | 거리(km) | 속도(km/h)', '가 | 100 | 80', '나 | 300 | 100', '합계 | 400 | 94'),
    table('품목 | 무게 | 값(원/kg)', '가 | 100 | 1,000', '나 | 300 | 2,000', '합계 | 400 | 1,750'),
    table('팀 | 인당 비용(원)', '가 | 50,000', '나 | 70,000', '합계 | 64,000'),
    table('Endpoint | Requests | Avg latency (ms)', 'A | 1,000 | 100', 'B | 3,000 | 140', 'Total | 4,000 | 130'),
    ...['단위당 원가', 'Unit cost (KRW)', 'p95', '평당 가격', 'kg당 가격', '회당 금액', '주당 금액', '분당 요청', '초당 요청', '가구당 금액', '1일당 금액'].map((head) => table(`품목 | 수량(개) | ${head}`, 'A | 100 | 1,000', 'B | 300 | 2,000', '합계 | 400 | 1,750')),
    ...['1인당 금액', 'Amount per person', '금액(원)'].map((head) => table(`팀 | ${head}`, '가 | 50,000원', '나 | 70,000원', '합계 | 60,000원')),
  ]);
  // A large row left out: between them too, and no name says that they are not added.
  for (const head of ['금액(원)', '매출', '해당 금액', '담당 금액', '배당 금액', '일당(원)', '부당 금액']) assert.deepEqual(found(table(`방 | ${head}`, '가 | 3,000,000', '나 | 500,000', '다 | 400,000', '합계 | 900,000')), [[6, '900,000', 3900000]], head);
  // One of two alike left out is their average too.
  assert.deepEqual(found(table('방 | 금액(원)', '가 | 330,000', '나 | 330,000', '합계 | 330,000')), [[5, '330,000', 660000]]);
});

test('what a row carries over from elsewhere may be in its total', () => {
  quiet([table('항목 | 1월 | 2월 | 합계', '가 | 100 | 200 | 300', '나 | 100 | 300 | 400', '다 | 200 | 100 | 350', '합계 | 400 | 600 | 1,050')]);
});

test('the result of an equation in another unit is not read by its first digits', () => {
  quiet(['- 합계: 8,000,000 + 3,000,000 = 1,100만 원', '8,000,000원 + 3,000,000원 = 1,100만 원', '- 합계: 1,500,000원 + 500,000원 = 2,000천원', '- 합계: 1,500,000 + 500,000 = 200 만 원', '- 합계: 1,500,000 + 500,000 = 2백만 원', '- 합계: 90 + 45 = 2시간 15분', '1.5 + 0.75 = 2시간 15분', '1.5 + 2 = 3일 12시간', '1.5 + 0.75 = 2h 15m', '1.5 + 0.75 = 2 hours 15 minutes', '90 + 45 = 2 hours 15 minutes', '1.5 + 2 = 3 days 12 hours', '- 합계: 0.5 + 1 = 1개월 15일', '- 합계: 1,500 + 500 = 2톤', '- 행사 가격: 1+1 = 2,000원', '- 합계: 3개 + 2,000원 = 5,000원']);
  for (const [line, text] of [['1,000 + 2,000 = 4,000 KRW', '4,000'], ['100 + 200 = 400kg', '400'], ['10 + 20 = 40일', '40'], ['4,000 - 1,000 = 3,100 KRW', '3,100'], ['1,000 + 2,000 = 4,000 일치', '4,000']]) assert.deepEqual(found(line).map((f) => f[1]), [text], line);
});

test('an equation after a label or a bullet is worked out, and one that goes on from a figure is not', () => {
  for (const lead of ['- 차이: ', '차이: ', '- **차이**: ', '- ', '* ', '1. ', '- 차이는 ', '- 순지급(원장): ', '- 방별 합 ']) assert.deepEqual(found(`${lead}4,000 - 1,000 = 3,100원`), [[1, '3,100원', 3000]], lead);
  assert.deepEqual(found('- 방별 합(`38+42+40+34 = 164`)'), [[1, '164', 154]]);
  quiet(['- 차이: 4,000 - 1,000 = 3,000원', '- 총액은 3개 × 1,000 + 500 = 3,500', '- 잔액 10,000에서 4,000 - 1,000 = 7,000', '- 이월금 포함 4,000 - 1,000 = 5,000', '- 3 x 4 + 5 = 17', '- 100 + 200 = 150 (평균)', '- 총 A + 4,000 - 1,000 = 9,000', '- (단위: 천원) 1,235 + 2,346 = 3,580', '- 방별 합(`38+42+40+34 = 154`)']);
  for (const [line, text] of [['- 나머지 항목: 120,000 + 80,000 + 50,000 + 30,000 = 300,000원', '300,000원'], ['- 3회에 나눠 지급: 1,000,000 + 1,000,000 + 500,000 = 3,000,000원', '3,000,000원']]) assert.deepEqual(found(line).map((f) => f[1]), [text], line);
  quiet(['- 이월금 포함 `4,000 - 1,000 = 5,000`', '- 합산하면 약 `12,400 + 8,700 = 21,000`', '- 요일: 5 + 4 = 2 (7로 나눈 나머지)']);
  assert.deepEqual(found('- 구조가 같다. 즉 `5,975,000 - 55,000 = 5,930,000원`이다'), [[1, '5,930,000원', 5920000]]);
});

test('long lines and long tables of sums take little time', () => {
  const s = store('x');
  for (const text of ['1+', '+1', '4,000 - 1,000 = ', '(A-1 1,000원, ', '차이: 1,'].map((part) => `${part.repeat(Math.floor(1400 / part.length))}= 합계\n`.repeat(90))
    .concat([...table('번호 | 금액 | 상태', ...Array(4300).fill('A-1 | 1,000 | 확정'), '합계 | 9,300,000 | ')].join('\n'),
      table(['이름', ...Array(1600).fill('열')].join(' | '), ...['가', '나', '다', '라', '마', '바', '사', '합계'].map((name) => [name, ...Array.from({ length: 1600 }, (_, c) => (c % 2 ? 'k' : name === '합계' ? '99999999' : '3000'))].join(' | '))).join('\n'), `${table('번호 | 금액', 'A-1 | 5', 'A-2 | 6').join('\n')}\n\n`.repeat(2000) + '- A-1 A-2 금액 합계: 99원\n'.repeat(300))) {
    const began = worked();
    recount(text, s);
    assert.ok(worked() - began < 1000, `${worked() - began} ms: ${text.slice(0, 40)}`);
  }
});

test('for the list, a total row that is not the sum of its rows is told whatever an output shows; Stop is not told', () => {
  const table = (total, { head = '| 창고 | 건수 | 금액 |', rows = ['| 가람 | 31 | 4,120,500 |', '| 나래 | 18 | 2,310,250 |', '| 다솜 | 27 | 3,005,000 |'], title = '## 창고별' } = {}) => [title, '', head, '|---|---|---|', ...rows, total, ''].join('\n');
  const told = (text, rows = true) => recount(text, store('86 9,435,750'), { rows }).filter((f) => f.why === 'row').map((f) => [f.line, f.text, f.right]);
  assert.deepEqual(told(table('| 합계 | 76 | 9,435,750 |')), []);
  assert.deepEqual(told(table('| 합계 | 86 | 9,435,750 |')), [[8, '86', 76]]);
  assert.deepEqual(told(table('| **전체** | 76 | 9,535,750 |')), [[8, '9,535,750', 9435750]]);
  assert.deepEqual(told(table('| 합계 | 86 | 9,435,750 |'), false), []);
  // Some rows only, an average, a count that may meet one person twice, a total rounded to another unit.
  assert.deepEqual(told(table('| 합계 | 186 | 19,435,750 |', { title: '## 상위 3곳' })), []);
  assert.deepEqual(told(table('| 평균 | 25 | 3,145,250 |')), []);
  assert.deepEqual(told(table('| 합계 | 60 | 9,435,750 |', { head: '| 창고 | 발신자 | 금액 |' })), []);
  assert.deepEqual(told(table('| 합계 | 86 | 9,435,750 |', { rows: ['| 가람 | 31 | 4,120,500 |', '| 소계 | 31 | 4,120,500 |', '| 다솜 | 27 | 3,005,000 |'] })), []);
  // One list folded into two halves side by side: the total is of both.
  const folded = (total, head = '| 창고 | 금액 | 창고 | 금액 |') => [head, '|---|---|---|---|', '| 가람 | 1,180,000 | 마루 | 4,120,000 |', '| 나래 | 8,375,000 | 바다 | 2,207,000 |', '| 다솜 | 1,694,000 | 사랑 | 1,540,000 |', `| 합계 | ${total} | | |`, ''].join('\n');
  for (const head of [undefined, '| 창고(1) | 금액 | 창고(2) | 액수 |']) {
    assert.deepEqual(told(folded('19,116,000', head)), [], head);
    assert.deepEqual(recount(folded('19,116,000', head), store(''), { rows: true }), [], head);
  }
});

// Honest tables, each true of its own data. The total is in no output (`store('')`): nothing but the shape of the
// table keeps the list from calling it wrong.
const HONEST = {
  'thousands of won': '| 창고 | 금액(천원) |\n|---|---|\n| 가람 | 1,235 |\n| 나래 | 2,346 |\n| 합계 | 3,582 |',
  'a unit in the heading only, 억': '| 사업부 | 거래 건수 | 매출(억) |\n|---|---|---|\n| 가람 | 12 | 12 |\n| 나래 | 31 | 35 |\n| 다솜 | 9 | 8 |\n| 합계 | 52 | 56 |',
  'a unit in the heading only, 만': '| 사업부 | 거래 건수 | 매출(만) |\n|---|---|---|\n| 가람 | 12 | 12 |\n| 나래 | 31 | 35 |\n| 다솜 | 9 | 8 |\n| 합계 | 52 | 56 |',
  'a unit in the heading only, 백만': '| 사업부 | 거래 건수 | 매출(백만) |\n|---|---|---|\n| 가람 | 12 | 12 |\n| 나래 | 31 | 35 |\n| 다솜 | 9 | 8 |\n| 합계 | 52 | 56 |',
  'a unit in the heading only, $M': '| 사업부 | 거래 건수 | Revenue ($M) |\n|---|---|---|\n| 가람 | 12 | 12 |\n| 나래 | 31 | 35 |\n| 다솜 | 9 | 8 |\n| 합계 | 52 | 56 |',
  'a unit in the line below': '| 사업부 | 거래 건수 | 매출 |\n|---|---|---|\n| 가람 | 12 | 12 |\n| 나래 | 31 | 35 |\n| 다솜 | 9 | 8 |\n| 합계 | 52 | 56 |\n\n(단위: 억 원)',
  'a change up and down': '| 지역 | 2023 | 2024 | YoY |\n|---|---|---|---|\n| 서울 | 100 | 110 | +10.0 |\n| 부산 | 200 | 180 | -10.0 |\n| 합계 | 300 | 290 | -3.3 |',
  'a change in whole figures': '| 지역 | 2023 | 2024 | 증감 |\n|---|---|---|---|\n| 서울 | 100 | 110 | 10 |\n| 부산 | 200 | 260 | 30 |\n| 합계 | 300 | 370 | 23 |',
  'coupons and points taken off': '| 항목 | 금액 |\n|---|---|\n| 상품 | 50,000 |\n| 쿠폰 | 5,000 |\n| 포인트 | 3,000 |\n| 합계 | 42,000 |',
  'discounts in the words of a row': '| 일자 | 적요 | 금액 |\n|---|---|---|\n| 1일 | 상품 | 50,000 |\n| 2일 | 회원 할인 | 5,000 |\n| 3일 | 추가 할인 | 3,000 |\n| 합계 | | 42,000 |',
  'a subtotal of one row': '| 창고 | 금액 |\n|---|---|\n| 가람 1동 | 12,000 |\n| 가람 계 | 12,000 |\n| 나래 1동 | 25,000 |\n| 나래 2동 | 14,000 |\n| 나래 계 | 39,000 |\n| 합계 | 51,000 |',
  'a tax worked out on the total': '| 품목 | 공급가액(원) | 세액(원) |\n|---|---|---|\n| A | 12,345 | 1,234 |\n| B | 23,456 | 2,345 |\n| 합계 | 35,801 | 3,580 |',
  'a tax between the table and the total': '| 품목 | 금액 |\n|---|---|\n| A | 1,000,000 |\n| B | 500,000 |\n\n- 부가세: 150,000원\n- 총액: 1,650,000원',
  'two tables, a dash in the first': '| 창고 | 금액 |\n|---|---|\n| 가람 | 1,180,000 |\n| 나래 | - |\n\n| 창고 | 금액 |\n|---|---|\n| 다솜 | 1,694,000 |\n| 마루 | 4,120,000 |\n| 합계 | 6,994,000 |',
  'two tables of dollars': '| 창고 | 금액 |\n|---|---|\n| 가람 | $4,120.50 |\n| 나래 | $2,310.25 |\n\n| 창고 | 금액 |\n|---|---|\n| 다솜 | $3,005.00 |\n| 마루 | $1,000.00 |\n| 합계 | $10,435.75 |',
  'two tables cut off at 만': '| 창고 | 금액 |\n|---|---|\n| 가람 | 57만 |\n| 나래 | 44만 |\n\n| 창고 | 금액 |\n|---|---|\n| 다솜 | 38만 |\n| 마루 | 29만 |\n| 합계 | 171만 |',
  'a list that goes on, by its words': '앞 표에서 이어진다.\n\n| 이름 | 금액 |\n|---|---|\n| 다솜 | 1,694,000 |\n| 마루 | 4,120,000 |\n| 합계 | 15,369,000 |',
  'a cell not known': '| 창고 | 금액 |\n|---|---|\n| 가람 | 41,300 |\n| 나래 | 확인 중 |\n| 다솜 | 25,500 |\n| 합계 | 105,800 |',
  'a dash for what is not told': '| 창고 | 금액 |\n|---|---|\n| 가람 | 41,300 |\n| 나래 | - |\n| 다솜 | 25,500 |\n| 합계 | 105,800 |',
  'about a figure': '| 창고 | 금액 |\n|---|---|\n| 가람 | 41,300 |\n| 나래 | 약 39,000 |\n| 다솜 | 25,500 |\n| 합계 | 105,800 |',
  'chosen by the heading above': '## 1억 이상 거래\n\n### 북쪽\n\n| 창고 | 금액 |\n|---|---|\n| 가람 | 143,000,000 |\n| 나래 | 239,000,000 |\n| 합계 | 420,500,000 |',
  'a line under two tables': '### 북쪽\n\n| 창고 | 금액 |\n|---|---|\n| 가람 | 1,180,000 |\n| 나래 | 8,375,000 |\n\n### 남쪽\n\n| 창고 | 금액 |\n|---|---|\n| 다솜 | 1,694,000 |\n| 마루 | 4,120,000 |\n\n- 금액 합계: 15,369,000원',
  'an exact sum cut off to 만': '| 창고 | 금액 |\n|---|---|\n| 가람 | 574,120 |\n| 나래 | 443,310 |\n| 합계 | 101만 |',
  'rounded to 만': '| 창고 | 금액 |\n|---|---|\n| 가람 | 57만 |\n| 나래 | 44만 |\n| 합계 | 102만 |',
  'rounded to 만 원': '| 창고 | 금액 |\n|---|---|\n| 가람 | 57만 원 |\n| 나래 | 44만 원 |\n| 다솜 | 33만 원 |\n| 합계 | 136만 원 |',
  'rounded to a tenth of 억': '| 창고 | 금액 |\n|---|---|\n| 가람 | 1.2억 |\n| 나래 | 4.3억 |\n| 합계 | 5.6억 |',
  'cut off at 만': '| 창고 | 금액 |\n|---|---|\n| 가람 | 57만 |\n| 나래 | 44만 |\n| 다솜 | 38만 |\n| 라온 | 29만 |\n| 합계 | 171만 |',
  'rounded rows, an exact total': '| 창고 | 금액 |\n|---|---|\n| 가람 | 57만 |\n| 나래 | 44만 |\n| 합계 | 1,018,000 |',
  'exact rows, a rounded total': '| 창고 | 금액 |\n|---|---|\n| 가람 | 574,120 |\n| 나래 | 443,310 |\n| 합계 | 102만 |',
  'in 천원': '| 창고 | 금액 |\n|---|---|\n| 가람 | 1,235천원 |\n| 나래 | 2,346천원 |\n| 합계 | 3,582천원 |',
  'decimal places': '| 창고 | 무게 |\n|---|---|\n| 가람 | 12.4 |\n| 나래 | 33.4 |\n| 다솜 | 21.4 |\n| 합계 | 67.3 |',
  'percent cells': '| 창고 | 몫 |\n|---|---|\n| 가람 | 33.3% |\n| 나래 | 33.3% |\n| 다솜 | 33.3% |\n| 합계 | 100% |',
  'whole percents': '| 창고 | 몫 |\n|---|---|\n| 가람 | 33 |\n| 나래 | 33 |\n| 다솜 | 33 |\n| 합계 | 100 |',
  'subtotals named 소계': '| 창고 | 금액 |\n|---|---|\n| 가람 | 12,000 |\n| 나래 | 31,000 |\n| 소계 | 43,000 |\n| 다솜 | 25,000 |\n| 합계 | 68,000 |',
  'subtotals named 계': '| 창고 | 금액 |\n|---|---|\n| 가람 1동 | 12,000 |\n| 가람 2동 | 31,000 |\n| 가람 계 | 43,000 |\n| 나래 1동 | 25,000 |\n| 나래 2동 | 14,000 |\n| 나래 계 | 39,000 |\n| 합계 | 82,000 |',
  'one subtotal': '| 창고 | 금액 |\n|---|---|\n| 가람 1동 | 12,000 |\n| 가람 2동 | 31,000 |\n| 가람 | 43,000 |\n| 나래 | 39,000 |\n| 합계 | 82,000 |',
  'a group over its parts': '| 창고 | 금액 |\n|---|---|\n| 가람 | 43,000 |\n| 가람 1동 | 12,000 |\n| 가람 2동 | 31,000 |\n| 나래 | 39,000 |\n| 합계 | 82,000 |',
  'a part of the row above': '| 창고 | 금액 |\n|---|---|\n| 가람 | 43,000 |\n| └ 새벽 입고 | 12,000 |\n| 나래 | 39,000 |\n| 합계 | 82,000 |',
  'a subtotal in the second column': '| 구역 | 창고 | 금액 |\n|---|---|---|\n| 북 | 가람 | 12,000 |\n| 북 | 나래 | 31,000 |\n| 북 | 소계 | 43,000 |\n| 남 | 다솜 | 25,000 |\n| 합계 |  | 68,000 |',
  'the rest in 기타': '| 창고 | 금액 |\n|---|---|\n| 가람 | 43,000 |\n| 나래 | 39,000 |\n| 기타 | 8,500 |\n| 합계 | 90,500 |',
  'others left out, 외 5곳': '| 창고 | 금액 |\n|---|---|\n| 가람 | 43,000 |\n| 나래 | 39,000 |\n| 외 5곳 | - |\n| 합계 | 120,500 |',
  'the top of a list': '금액이 큰 상위 2곳만 적는다.\n\n| 창고 | 금액 |\n|---|---|\n| 가람 | 43,000 |\n| 나래 | 39,000 |\n| 합계 | 120,500 |',
  'chosen by an amount': '1억 이상 거래만 적었다.\n\n| 창고 | 금액 |\n|---|---|\n| 가람 | 143,000,000 |\n| 나래 | 239,000,000 |\n| 합계 | 420,500,000 |',
  'chosen in the heading': '### 취소 제외 목록\n\n| 창고 | 금액 |\n|---|---|\n| 가람 | 43,000 |\n| 나래 | 39,000 |\n| 합계 | 120,500 |',
  'chosen in a line below': '| 창고 | 금액 |\n|---|---|\n| 가람 | 43,000 |\n| 나래 | 39,000 |\n| 합계 | 120,500 |\n\n5만 원 미만은 뺀 목록이다.',
  'all of it beside a few': '| 창고 | 건수 |\n|---|---|\n| 가람 | 43 |\n| 나래 | 39 |\n| 전체 | 1,205 |',
  'all of it beside a few, two columns': '| 창고 | 건수 | 금액 |\n|---|---|---|\n| 가람 | 43 | 91,000 |\n| 나래 | 39 | 82,000 |\n| 합계 | 120 | 265,000 |',
  'a list in two tables': '| 창고 | 금액 |\n|---|---|\n| 가람 | 1,180,000 |\n| 나래 | 8,375,000 |\n\n| 창고 | 금액 |\n|---|---|\n| 다솜 | 1,694,000 |\n| 마루 | 4,120,000 |\n| 합계 | 15,369,000 |',
  'a list in two tables under headings': '### 북쪽\n\n| 창고 | 금액 |\n|---|---|\n| 가람 | 1,180,000 |\n| 나래 | 8,375,000 |\n\n### 남쪽\n\n| 창고 | 금액 |\n|---|---|\n| 다솜 | 1,694,000 |\n| 마루 | 4,120,000 |\n| 합계 | 15,369,000 |',
  'a rate and an average': '| 창고 | 건수 | 불량률 | 평균 무게 |\n|---|---|---|---|\n| 가람 | 40 | 2.5 | 12.1 |\n| 나래 | 60 | 5.0 | 14.3 |\n| 합계 | 100 | 4.0 | 13.4 |',
  'an average no heading tells': '| 창고 | 건수 | 만족도 |\n|---|---|---|\n| 가람 | 40 | 82 |\n| 나래 | 60 | 91 |\n| 합계 | 100 | 87 |',
  'people counted once': '| 방 | 메시지 | 발신자 |\n|---|---|---|\n| 가람방 | 120 | 12 |\n| 나래방 | 80 | 15 |\n| 합계 | 200 | 18 |',
  'records counted once': '| 낱말 | 건수 |\n|---|---|\n| 배송 | 61 |\n| 지연 | 58 |\n| 분실 | 40 |\n| 합계 | 104 |',
  'two currencies': '| 창고 | 금액 |\n|---|---|\n| 가람 | 1,200원 |\n| 나래 | 35달러 |\n| 합계 | 48,500원 |',
  'two halves': '| 창고 | 금액 | 창고 | 금액 |\n|---|---|---|---|\n| 가람 | 1,180,000 | 마루 | 4,120,000 |\n| 나래 | 8,375,000 | 바다 | 2,207,000 |\n| 합계 | 15,882,000 | | |',
  'two halves, two columns each': '| 창고 | 건수 | 금액 | 창고 | 건수 | 금액 |\n|---|---|---|---|---|---|\n| 가람 | 2 | 1,180,000 | 마루 | 4 | 4,120,000 |\n| 나래 | 3 | 8,375,000 | 바다 | 1 | 2,207,000 |\n| 합계 | 10 | 15,882,000 | | | |',
};
test('no honest table is called wrong, by the list or by Stop', () => {
  for (const [name, table] of Object.entries(HONEST)) for (const rows of [true, false]) assert.deepEqual(recount(`## 창고별\n\n${table}\n`, store(''), { rows }), [], `${name}, rows ${rows}`);
});

// Wrong totals, each in one place, and what is told of them. No output has the figure.
const one = (rows, total, head = '금액') => [`| 창고 | ${head} |`, '|---|---|', ...rows.map((v, i) => `| ${['가람', '나래', '다솜', '라온', '마루'][i]} | ${v} |`), `| 합계 | ${total} |`].join('\n');
const two = (rows, total, head = '공급가 | 세액') => [`| 창고 | ${head} |`, '|---|---|---|', ...rows.map((v, i) => `| ${['가람', '나래', '다솜', '라온'][i]} | ${v} |`), `| 합계 | ${total} |`].join('\n');
const WRONG = {
  'words of money taken away in a quoted message': ['| 창고 | 금액 | 원문 |\n|---|---|---|\n| 가람 | 465,000 | 입금 465,000원으로 확인합니다. 차액은 따로 연락 바랍니다. |\n| 나래 | 780,000 | 입금 780,000원으로 확인합니다. 차액은 따로 연락 바랍니다. |\n\n- 금액 합계: 1,235,000원', '1,235,000'],
  'ranges as names of rows': ['| 구간 | 건수 |\n|---|---|\n| 10만 원 미만 | 120 |\n| 10만~50만 원 | 340 |\n| 50만 원 이상 | 95 |\n| 합계 | 455 |', '455'],
  'a choice in the section before': [`- 1억 이상 거래만 적었다.\n## 매출\n${one(['41,300', '39,000'], '83,300')}`, '83,300'],
  'a closing 이상입니다': [`${one(['41,300', '39,000'], '83,300')}\n이상입니다.`, '83,300'],
  'a row left out of two columns': [two(['41,300 | 4,130', '39,000 | 3,900', '25,000 | 2,500'], '80,300 | 8,030'), '80,300'],
  'the sum again in 만 right under the table': [`${one(['570,000', '440,000'], '1,110,000')}\n합계는 111만 원이다.`, '1,110,000'],
  'after another table of 구분': ['## 기간\n\n| 구분 | 내용 |\n|---|---|\n| 시작 | 3월 2일 |\n| 끝 | 3월 9일 |\n\n## 매출\n\n| 구분 | 금액 |\n|---|---|\n| 본점 | 1,000,000 |\n| 지점 | 2,000,000 |\n| 합계 | 4,000,000 |', '4,000,000'],
  'one row of three left out': [one(['41,300', '39,000', '25,500'], '80,300'), '80,300'],
  'one row of two left out': [one(['41,300', '39,000'], '41,300'), '41,300'],
  'the last row of five left out': [one(['12건', '31건', '18건', '27건', '16건'], '88건', '건수'), '88건'],
  'a row added twice': [one(['41,300', '39,000', '25,500'], '147,100'), '147,100'],
  'two digits exchanged': [one(['41,300', '39,000', '25,500'], '108,500'), '108,500'],
  'the thousands exchanged': [one(['1,241,300', '2,339,000'], '3,508,300'), '3,508,300'],
  'one digit off, a count': [one(['143', '239', '118'], '510', '건수'), '510'],
  'a digit dropped': [one(['41,300', '39,000', '25,500'], '10,580'), '10,580'],
  'both columns off, one up and one down': [two(['41,300 | 4,130', '39,000 | 3,900'], '83,300 | 7,030'), '83,300'],
  'one column of two off': [two(['12 | 41,300', '17 | 39,000'], '29 | 83,300', '건수 | 금액'), '83,300'],
  'a period in the line above': [`3월 2일부터 9일까지 부가세를 포함해 적었다.\n\n${one(['41,300', '39,000'], '83,300')}`, '83,300'],
  'a choice under the next heading': [`${one(['41,300', '39,000'], '83,300')}\n\n## 취소 제외 목록`, '83,300'],
  'too little beside 전체': [one(['41,300', '39,000', '25,500'], '80,300').replace('합계', '전체'), '80,300'],
};
// Wrong as well and not told: in a larger unit, with decimals or a sign the figures may be rounded, or no sum.
const UNTOLD = {
  'thousands of won': [one(['1,235', '2,346'], '3,681', '금액(천원)'), '3,681'],
  'exact rows under a total in 만': [one(['574,120', '443,310'], '103만'), '103만'],
  'exact rows under a total in 억': [one(['143,000,000', '239,000,000'], '3.9억'), '3.9억'],
  '만 rows two steps too many': [one(['57만', '44만', '38만'], '144만'), '144만'],
  '만 rows too few': [one(['57만', '44만', '38만'], '136만'), '136만'],
  '억 and 만 together': [one(['1억 2,000만', '4,300만', '870만'], '1억 8,170만'), '1억 8,170만'],
  '만 rows under an exact total': [one(['57만', '44만'], '1,110,000'), '1,110,000'],
  '만 and exact rows': [one(['57만', '443,310', '389,200'], '1,502,510'), '1,502,510'],
  'dollars and cents': [one(['$41.30', '$39.00', '$25.50'], '$108.80'), '$108.80'],
};
test('wrong totals are told whatever stands around them', () => {
  for (const [name, [table, ...figures]] of Object.entries(WRONG)) assert.deepEqual(recount(`## 창고별\n\n${table}\n`, store(''), { rows: true }).map((f) => f.text), figures, name);
  for (const [name, [table]] of Object.entries(UNTOLD)) assert.deepEqual(recount(`## 창고별\n\n${table}\n`, store(''), { rows: true }), [], name);
  // After a table under the same headings it may be of both: not told, though here it is of neither.
  assert.deepEqual(recount(`### 북쪽\n\n| 창고 | 금액 |\n|---|---|\n| 마루 | 52,000 |\n| 바다 | 17,000 |\n\n### 남쪽\n\n${one(['41,300', '39,000'], '83,300')}\n`, store(''), { rows: true }), []);
  // Stop as well, where nothing about the section says that some rows are meant.
  for (const name of ['a row left out of two columns', 'the sum again in 만 right under the table', 'after another table of 구분', 'a choice in the section before', 'a closing 이상입니다']) assert.deepEqual(recount(`## 창고별\n\n${WRONG[name][0]}\n`, store('')).map((f) => f.text), WRONG[name].slice(1), name);
});

test('for the list, a total an output has is told only where another column comes out', () => {
  const told = (table, out = '') => recount(`## 창고별\n\n${table}\n`, store(out), { rows: true }).map((f) => f.text);
  assert.deepEqual(told(one(['41,300', '39,000'], '83,300')), ['83,300']);
  assert.deepEqual(told(one(['41,300', '39,000'], '83,300'), 'sum 83300'), []);
  assert.deepEqual(told('| 창고 | 건수 | 금액 |\n|---|---|---|\n| 가람 | 12 | 41,300 |\n| 나래 | 17 | 39,000 |\n| 합계 | 29 | 83,300 |', 'sum 83300'), ['83,300']);
});
