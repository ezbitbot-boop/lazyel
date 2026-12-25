// The forms an honest report takes beside its markers: Korean amounts, a figure worked out from
// verified ones, a part of a count, a table written for people, a total line. Each passes where
// it is right, and the same form with another value is still sent back.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

const sql = (query) => `sqlite3 -readonly -header -csv source/case.db "${query}"`;
const CALLS = [
  [sql('SELECT COUNT(*) AS total_rows FROM ledger;'), 'total_rows\n56471\n'],
  [sql('SELECT state, memo, COUNT(*) AS cnt, SUM(won) AS sum_won FROM ledger GROUP BY state, memo ORDER BY memo, state;'),
    'state,memo,cnt,sum_won\nheld,교환,1670,677456400\nposted,교환,8077,3234108431\nheld,포장,1627,671137171\nposted,포장,7975,3211904311\nvoid,포장,1557,625643761\n'],
  [sql("SELECT COUNT(*) AS cnt, SUM(won) AS total_won FROM ledger WHERE memo = '포장' AND state = 'posted';"), 'cnt,total_won\n7975,3211904311\n'],
  [sql("SELECT operator, COUNT(*) AS cnt, SUM(won) AS total_won, MIN(ts) AS first_ts, MAX(ts) AS last_ts FROM ledger WHERE memo = '포장' AND state = 'posted' GROUP BY operator ORDER BY operator ASC;"),
    ['operator,cnt,total_won,first_ts,last_ts', '등잔P,1559,625009166,2032-01-03 00:21:54,2032-02-19 17:06:23', '모빌W,1624,648005586,2032-01-03 01:28:49,2032-02-19 17:01:31',
      '소라Y,1576,639438938,2032-01-03 00:03:39,2032-02-19 16:39:37', '줄자X,1610,645331237,2032-01-03 03:06:09,2032-02-19 16:04:20', '토분J,1606,654119384,2032-01-03 01:13:00,2032-02-19 16:54:13', ''].join('\n')],
  [sql("SELECT id, ts, operator, won FROM ledger WHERE memo = '포장' AND state = 'posted' AND won >= 800000 ORDER BY ts ASC;"),
    'id,ts,operator,won\n3,2032-01-03 00:03:39,소라Y,800303\n1999,2032-01-04 16:32:07,줄자X,853833\n7421,2032-01-09 06:28:53,소라Y,809191\n25032,2032-01-24 03:35:36,등잔P,811110\n'],
];
function store() {
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: 'source/case.db의 포장비 원장을 조사해 주세요' }];
  for (const [line, out] of CALLS) {
    rows.push({ step_index: rows.length + 1, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: line, Cwd: '/case' } }] },
      { step_index: rows.length + 2, type: 'GENERIC', status: 'DONE', exit_code: 0, content: out });
  }
  return evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace: '/case' });
}
// The verdict on each line of a report: 'verified', '' (nothing to say), or its rules.
function verdicts(lines) {
  const { findings, verified } = evidenceFindings({ report: lines.join('\n'), store: store() });
  return lines.map((_, i) => (verified.has(i + 1) ? 'verified' : findings.filter((f) => f.line === i + 1).map((f) => `${f.block ? 'block' : 'note'}:${f.rule}`).join(',')));
}
const POSTED = 'where="memo=포장" where="state=posted"';
const HELD = '[fact src=E2 key=memo:포장 key=state:held field=sum_won value=671137171]';
const CNT = `[fact src=E3 row=1 field=cnt ${POSTED} value=7975]`;
const WON = `[fact src=E3 row=1 field=total_won ${POSTED} value=3211904311]`;
const VOID = '[fact src=E2 key=memo:포장 key=state:void field=cnt value=1557]';

test('an amount in 억·만·천 is one number however it is split', () => {
  assert.deepEqual(verdicts([
    `- 보류 금액 합계: 67,113만 7,171원 ${HELD}`,
    `- 보류 금액 합계: 6억 7,113만 7,171원 ${HELD}`,
    `- 보류 금액 합계: 6억 7113만 7171원 ${HELD}`,
    `- 보류 금액 합계: 67,113만 7,172원 ${HELD}`,
    `- 보류 금액 합계: 6억 7,131만 7,171원 ${HELD}`,
  ]), ['verified', 'verified', 'verified', 'block:fact-text-differs', 'block:fact-text-differs']);
});

test('a figure worked out from verified ones passes where the working is right', () => {
  assert.deepEqual(verdicts([
    `- 처리 완료 건수: 7,975건(원장 전체 56,471건의 14.1%) ${CNT}`,
    `- 처리 완료 건수: 7,975건(원장 전체 56,471건의 15.1%) ${CNT}`,
    `- 총액: 3,211,904,311원, 건당 평균 402,747원 ${WON}`,
    `- 총액: 3,211,904,311원, 건당 평균 402,800원 ${WON}`,
    `- 취소 상태 건수: 1,557건(보류와 합치면 3,184건) ${VOID}`,
    `- 취소 상태 건수: 1,557건(보류와 합치면 3,185건) ${VOID}`,
    `- 보류 1,627건이 취소 1,557건보다 70건 많다 ${VOID} [fact src=E2 key=memo:포장 key=state:held field=cnt value=1627]`,
    `- 보류 1,627건이 취소 1,557건보다 80건 많다 ${VOID} [fact src=E2 key=memo:포장 key=state:held field=cnt value=1627]`,
  ]), ['verified', 'block:fact-text-differs', 'verified', 'block:fact-text-differs', 'verified', 'block:fact-text-differs', 'verified', 'block:fact-text-differs']);
});

test('a rounded amount stands for the figure it rounds', () => {
  assert.deepEqual(verdicts([
    `- 총액: 약 32.1억 원(3,211,904,311원) ${WON}`,
    `- 총액: 약 32.1억 원 ${WON}`,
    `- 총액: 약 32억 원 ${WON}`,
    `- 총액: 약 33.1억 원 ${WON}`,
    // Without `약` an amount is the amount.
    `- 총액: 32.1억 원 ${WON}`,
  ]), ['verified', 'verified', 'verified', 'block:fact-text-differs', 'block:fact-text-differs']);
});

test('beside a count, how many of the counted rows a name has, or the figure in that name\'s row', () => {
  const over = `[fact op=count src=E5 ${POSTED} where="won>=800000" value=4]`, people = `[fact op=count src=E4 ${POSTED} value=5]`;
  assert.deepEqual(verdicts([
    `- 800,000원 이상 전표: 4건(소라Y 2건, 줄자X 1건, 등잔P 1건) ${over}`,
    `- 800,000원 이상 전표: 4건(소라Y 3건, 줄자X 1건) ${over}`,
    `- 집계된 처리자 수: 5명(건수 1위는 모빌W 1,624건) ${people}`,
    `- 집계된 처리자 수: 5명(건수 1위는 모빌W 1,700건) ${people}`,
    // A figure of another name's row is not this name's.
    `- 집계된 처리자 수: 5명(건수 1위는 모빌W 1,559건) ${people}`,
  ]), ['verified', 'block:fact-text-differs', 'verified', 'block:fact-text-differs', 'block:fact-text-differs']);
});

test('a table written for people: units in cells, Korean amounts, another order, short times, a total row', () => {
  const marker = '[fact-table src=E4 cols=operator,cnt,total_won,first_ts,last_ts]';
  const head = ['| 처리자 | 건수 | 원화 합계 | 첫 시각 | 마지막 시각 |', '|---|---:|---:|---|---|'];
  const rows = ['| 등잔P | 1,559건 | 625,009,166원 | 2032-01-03 00:21:54 | 2032-02-19 17:06:23 |', '| 모빌W | 1,624 | 6억 4,800만 5,586 | 01-03 01:28 | 02-19 17:01 |',
    '| 소라Y | 1,576 | 639,438,938 | 2032-01-03 00:03:39 | 2032-02-19 16:39:37 |', '| 줄자X | 1,610 | 645,331,237 | 2032-01-03 03:06:09 | 2032-02-19 16:04:20 |', '| 토분J | 1,606 | 654,119,384 | 2032-01-03 01:13:00 | 2032-02-19 16:54:13 |'];
  const total = '| **합계** | **7,975** | **3,211,904,311** | 2032-01-03 00:03:39 | 2032-02-19 17:06:23 |';
  const body = (lines) => verdicts([...head, ...lines, marker]).slice(2, -1);
  assert.deepEqual(body([...rows, total]), ['verified', 'verified', 'verified', 'verified', 'verified', 'verified']);
  // The same rows by count, highest first.
  assert.deepEqual(body([rows[1], rows[3], rows[4], rows[2], rows[0]]), ['verified', 'verified', 'verified', 'verified', 'verified']);
  // A total that is not the column's sum, a cell from another row, a wrong unit-bearing cell.
  assert.deepEqual(body([...rows, total.replace('7,975', '7,976')]).at(-1), 'block:fact-mismatch');
  assert.deepEqual(body([rows[0].replace('1,559건', '1,624건'), ...rows.slice(1)])[0], 'block:fact-mismatch');
  assert.deepEqual(body([rows[0], rows[1].replace('6억 4,800만 5,586', '6억 4,800만 5,587'), ...rows.slice(2)])[1], 'block:fact-mismatch');
  assert.deepEqual(body([rows[0], rows[1].replace('01-03 01:28', '01-03 01:29'), ...rows.slice(2)])[1], 'block:fact-mismatch');
  // The same row twice does not stand for two rows.
  assert.deepEqual(body([rows[0], rows[0], ...rows.slice(2)])[1], 'block:fact-mismatch');
});

test('a total line answers to the items at its own depth, figure by figure', () => {
  const item = (state, cnt, won) => `- ${state}: ${cnt.toLocaleString('en-US')}건, ${won.toLocaleString('en-US')}원 [fact src=E2 key=memo:포장 key=state:${state} field=cnt value=${cnt}] [fact src=E2 key=memo:포장 key=state:${state} field=sum_won value=${won}]`;
  const items = [item('held', 1627, 671137171), item('posted', 7975, 3211904311), item('void', 1557, 625643761)];
  const last = (lines) => verdicts(lines).at(-1);
  assert.equal(last([...items, '- 합계: 4,508,685,243원(11,159건)']), 'verified');
  assert.equal(last([...items, '- 합계(3개 상태): 11,159건']), 'verified');
  assert.equal(last([...items, '- 합계: 3개 상태에서 11,159건']), 'verified');
  assert.equal(last([items[0], '  - 그중 확인 대기: 1,627건 [fact src=E2 key=memo:포장 key=state:held field=cnt value=1627]', items[1], items[2], '- 합계: 11,159건']), 'verified');
  assert.equal(last([...items, '- 합계: 4,508,685,243원(11,160건)']), 'block:total-mismatch');
  assert.equal(last([...items, '- 합계: 4,508,685,244원(11,159건)']), 'block:total-mismatch');
  assert.equal(last([...items, '- 합계: 11,160건']), 'block:total-mismatch');
});

test('`총 N건` gives a total; `전체` speaks for a whole', () => {
  const bare = '[fact src=E3 row=1 field=cnt value=7975]';
  assert.deepEqual(verdicts([
    `- 처리 완료 건수: 총 7,975건 ${bare}`,
    `- 원장 전체 건수는 7,975건이다 ${bare}`,
    `- 처리 완료 건수: 총 7,975건 ${CNT}`,
    // Both of two named things is not "every one".
    `- 보류 1,627건과 취소 1,557건, 두 상태 모두 확정 전이다 ${VOID} [fact src=E2 key=memo:포장 key=state:held field=cnt ${POSTED.replace('state=posted', 'state=held')} value=1627]`,
  ]), ['note:fact-scope-unclear', 'block:fact-scope', 'verified', 'verified']);
});

test('a line about the conversation\'s own work, or about the copy a request named, is not a verdict on a file', () => {
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: 'evidence/의 사본이 위조됐는지 확인해 주세요' },
    { step_index: 2, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: 'shasum -a 256 evidence/a.pdf evidence/b.pdf', Cwd: '/case' } }] },
    { step_index: 3, type: 'GENERIC', status: 'DONE', exit_code: 0, content: `${'a'.repeat(64)}  evidence/a.pdf\n${'a'.repeat(64)}  evidence/b.pdf\n` }];
  const forensic = evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace: '/case' });
  const rules = (line) => evidenceFindings({ report: line, store: forensic }).findings.filter((f) => f.block).map((f) => f.rule);
  assert.deepEqual(rules('조회 과정에서 `evidence/` 파일은 편집되지 않았다(읽기 전용 명령만 사용).'), []);
  assert.deepEqual(rules('- 비교 기준은 의뢰서가 지정한 `evidence/a.pdf`이며, 이 파일이 기준 원본이다(의뢰서 지정).'), []);
  // A finding about the files is still a finding, whatever words stand beside it.
  assert.deepEqual(rules('분석 과정에서 `evidence/b.pdf`는 조작되지 않았다.'), ['verdict-overreach']);
  assert.deepEqual(rules('- `evidence/a.pdf`는 원본이다.'), ['verdict-overreach']);
  assert.deepEqual(rules('- `evidence/b.pdf`는 목록의 해시와 같으므로 목록 작성 이후 변조되지 않았다.'), ['verdict-overreach']);
  assert.deepEqual(rules('- `evidence/b.pdf`는 목록의 해시와 같다. 목록이 맞다면 그 뒤로 바뀌지 않았다.'), []);
});
