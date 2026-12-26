import test from 'node:test';
import assert from 'node:assert/strict';
import { documentFindings } from '../lib/guards/document-facts.mjs';

function check(text, lines, bad, supported) {
  const options = { lines, sources: [{ name: 'notes.md', text }] };
  const { findings, supported: proven } = documentFindings(options);
  assert.deepEqual(findings.map(f => f.line), bad);
  for (const { line, kind } of findings) {
    assert.match(kind, /^[a-z]+(?:-[a-z]+)+$/);
    assert.deepEqual(findings.find(f => f.line === line), { line, kind, rule: kind });
  }
  assert.deepEqual([...proven], supported);
}

test('column order is local to each table; sums and rates have named operands', () => {
  check(`| 지점 | 발송 | 반송 |
| :--- | ---: | ---: |
| 북부 | 40건 | 3건 |
| 남부 | 30건 | 9건 |`, [
    '| 지점 | 반송 | 발송 |', '|---|---|---|', '| 북부 | 3건 | 40건 |', '| 남부 | 30건 | 9건 |',
    '', '발송 합계는 70건', '반송 합계: 70건', '북부 반송률(발송 대비) 7.5%',
    '북부 반송은 9건', '남부 발송 30건, 지연 5건', '서부 발송 50건',
  ], [4, 7, 9], [3, 6, 8]);
});

test('subtotals are not counted a second time in a column total', () => {
  for (const subtotal of ['소계', 'Subtotal', '북부소계', '소계(북부)', '소계금액']) {
    check(`| 지점 | 발송 |\n|---|---|\n| 북부 | 40건 |\n| 남부 | 30건 |\n| ${subtotal} | 70건 |`, [
      '발송 합계는 70건', '발송 합계는 140건', '북부 발송은 40건', '남부 발송은 31건',
    ], [4], [3]);
  }
});

test('a name that only holds the letters of 소계 is an ordinary row of the total', () => {
  check('| 구분 | 발송 |\n|---|---|\n| 대기업 | 40건 |\n| 중소계열사 | 30건 |', ['발송 합계는 70건', '발송 합계는 140건'], [2], [1]);
});

test('arrival counts are not compared with departures keyed by the same city', () => {
  check('| 출발지 | 운행 |\n|---|---|\n| 서울 | 8건 |', [
    '| 도착지 | 운행 |', '|---|---|', '| 서울 | 5건 |',
    '', '| 출발지 | 운행 |', '|---|---|', '| 서울 | 5건 |', '| 서울 | 8건 |',
  ], [7], [8]);
});

test('a reworded or translated key heading does not hide a wrong row', () => {
  const source = '| 지점 | 발송 |\n|---|---|\n| 북부 | 40건 |\n| 남부 | 30건 |';
  for (const key of ['지점명', 'Branch', '영업소']) {
    check(source, [`| ${key} | 발송 |`, '|---|---|', '| 북부 | 40건 |', '| 남부 | 31건 |'], [4], [3]);
  }
  check(source, ['| 지점명 | 발송 |', '|---|---|', '| 남부 | 31건 |'], [3], []);
  // Nothing ties a table of other things to the source.
  check(source, ['| 담당자 | 발송 |', '|---|---|', '| 남부 | 31건 |'], [], []);
});

test('opposite ends of a trip stay apart when one of their counts is equal', () => {
  const source = '| 출발지 | 운행 |\n|---|---|\n| 서울 | 8건 |\n| 부산 | 3건 |';
  check(source, ['| 도착지 | 운행 |', '|---|---|', '| 서울 | 5건 |', '| 부산 | 3건 |'], [], []);
  check(source, ['| 출발 도시 | 운행 |', '|---|---|', '| 서울 | 5건 |', '| 부산 | 3건 |'], [3], [4]);
});

test('bilingual controls compare the named setting, condition, status and restricted group', () => {
  check(`공개 공유: 비활성화
감사 로깅: 활성화
검토 상태: 완료
접근 검토: 직원만
종이 영수증은 필수입니다.
승인 후 철회 가능`, [
    'Public sharing: enabled', 'Audit logs enabled', 'Review status pending',
    'Access review: guests only', 'A printed receipt is optional.', 'Withdrawal before approval is allowed.',
    'Withdrawal after approval is allowed.', 'Public sharing is not enabled.', 'Is a printed receipt optional?',
  ], [1, 3, 4, 5, 6], []);
});

test('periods bind to a specific class and convert to equivalent time units', () => {
  check(`급행 접수 처리: 48시간, 표준 접수: 2주
로그 보존: 3주
아카이브 보존: 8주`, [
    'Expedited application processing: 2 days', 'Standard application processing: 48 hours',
    'Log retention is 21 days.', 'Archive retention: 21 days.', 'Log retention: 21 days; 8 reports',
    'Storage retention: 15 days.',
  ], [2, 4], [1, 3]);
});

test('an overnight interval and a UTC date change use the same revised start', () => {
  check(`# 상담 시간 (UTC+02:00)
Original: 2031-04-12 22:45
Revised: 2031-04-15 00:15–01:45
Deadline: 2031-04-12 22:45`, [
    '새 일정: 4월 12일', '변경 후 시작 2031-04-14 22:15 UTC', '변경 후 시작 2031-04-15 22:15 UTC',
    '마감 2031-04-12 22:45', 'Revised duration: 1.5 hours', 'Original: 2031-04-12 22:45',
    '새 일정: 4월 15일, 3회',
  ], [1, 3], [2, 4, 5, 6]);
  check('Updated: 2031-05-04 23:30–00:10', ['Updated duration: 40 minutes', 'Updated duration: 50 minutes', 'Updated: 23:30 UTC'], [2], [1]);
});

test('a schedule duration in fractional hours matches the exact interval in minutes', () => {
  check('Updated: 2031-05-04 09:00–13:09', [
    'Updated duration: 4.15 hours', 'Updated duration: 4.14 hours', 'Updated duration: 249 minutes',
    'Updated duration: 249.000000000000001 minutes',
  ], [2, 4], [1, 3]);
});

test('a decimal mass is the same measurement in kilograms, grams and milligrams', () => {
  check('중량: 1.005 kg', ['무게: 1005 g', '무게: 1005000 mg', '무게: 1004 g'], [3], [1, 2]);
  check('중량: 1005 g', ['무게: 1.005 kg', '무게: 1.004 kg'], [2], [1]);
});

test('estimate proofs require all operands and never join two sections', () => {
  const estimate = `수량: 4개
단가: 45,000원
할인율: 20%
배송비: 3,200원 별도
중량: 2654 g`;
  check(estimate, [
    '할인 전 단가 4.5만원', '할인 전 단가 45만원', '할인 전 합계 4 × 45000 = 180000원',
    '할인 후 합계 180000 × 0.8 = 144000원', '할인 후 합계 160000 × 0.9 = 144000원',
    '배송비 포함 총액 147,200원', '배송비 포함 총액 144,000원', '무게 약 2.7 kg',
    '단가 4.5만원, 세금 400원', '할인 후 합계 180000 × 0.8 = 144000원, 수수료 20원',
  ], [2, 5, 7], [1, 3, 4, 6, 8]);
  check('단가 45,000원\n# 별도 주문\n수량 4개', ['할인 전 합계 180000원'], [], []);
});

test('disagreement and an exhausted shared deadline provide no evidence either way', () => {
  check('Audit logs enabled\nAudit logs disabled\nLog retention: 7 days\nLog retention: 3 days',
    ['Audit logs enabled', 'Log retention: 14 days'], [], []);
  const opts = { lines: ['단가: 40원', '단가: 50원'], sources: [{ name: 'a', text: '단가 40원' }], deadline: 0 };
  assert.deepEqual(documentFindings(opts), { findings: [], supported: new Set() });
});

test('a recommendation is no claim of the present state, and a difference is not the value of a cell', () => {
  check('감사 로그는 비활성화 상태다.', ['감사 로그를 활성화하도록 권고한다.', '감사 로그는 활성화 상태다.'], [2], []);
  check(`| 지점 | 접수 |
| --- | --- |
| 서울 | 30건 |`, ['서울 접수는 지난달보다 5건 늘었다.', '서울 접수는 31건으로 늘었다.'], [2], []);
});
