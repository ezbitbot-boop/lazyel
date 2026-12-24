// A line held against its own markers (lib/evidence/against.mjs): what contradicts them is sent back,
// and the same words where they are true are not.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

const WS = '/case';
function conversation(...files) {
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: '자료를 조사해 주세요' }];
  for (const [i, [name, out]] of files.entries()) {
    rows.push({ step_index: 2 * i + 2, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'view_file', args: { AbsolutePath: `${WS}/${name}` } }] },
      { step_index: 2 * i + 3, type: 'GENERIC', status: 'DONE', content: out });
  }
  return evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace: WS });
}
function verdict(store, report) {
  const { findings, verified } = evidenceFindings({ report, store });
  return findings.some((f) => f.block) ? 'block' : findings.length ? 'note' : verified.size ? 'pass' : 'none';
}
const judged = (store, marks, expected) => assert.deepEqual(Object.fromEntries(Object.keys(expected).map((words) => [words, verdict(store, `- ${words} ${marks}`)])), expected);
const CASE = conversation(['t.csv', 'seq,ref,state,amount,paid\n106,PY-51,취소,150000,2026-03-01 09:10\n107,PY-52,확정,165000,2026-03-01 09:25\n108,PY-53,확정,80000,2026-03-02 11:00\n109,PY-54,보류,40000,2026-03-02 12:00\n']);
const amount = (seq, value, id) => `[fact src=E1 key=seq:${seq} field=amount value=${value}${id ? ` id=${id}` : ''}]`;

test('two rows on a line keep their own figures and times, however the line is put together', () => {
  judged(CASE, `${amount(106, 150000)} ${amount(107, 165000)}`, {
    '`PY-51`은 150,000원, `PY-52`는 165,000원이다': 'pass',
    '`PY-51`은 165,000원, `PY-52`는 150,000원이다': 'block',
    '`seq=106`(150,000원)과 `seq=107`(165,000원)이다': 'pass',
    '`seq=106`(165,000원)과 `seq=107`(150,000원)이다': 'block',
    '150,000원(PY-51), 165,000원(PY-52)이다': 'pass',
    'PY-51과 PY-52는 각각 150,000원, 165,000원이다': 'pass',
    '**취소와 확정**: `seq=106`은 150,000원, `seq=107`은 165,000원이다': 'pass',
  });
  judged(CASE, '[fact src=E1 key=ref:PY-51 field=paid value="2026-03-01 09:10"] [fact src=E1 key=ref:PY-52 field=paid value="2026-03-01 09:25"]', {
    '`PY-51`(`2026-03-01 09:10`)에 이어 `PY-52`(`2026-03-01 09:25`)가 처리됐다': 'pass',
    '`PY-51`(`2026-03-01 09:25`)에 이어 `PY-52`(`2026-03-01 09:10`)가 처리됐다': 'block',
    '`PY-51`(`2026-03-01 09:25`)에 이어 `PY-52`(`2026-03-01 09:25`)가 처리됐다': 'block',
  });
});

test('operands, sums and ratios: figures that changed places and additions that do not come out', () => {
  const both = `${amount(106, 150000, 'F1')} ${amount(107, 165000, 'F2')}`;
  const line = (words, mark) => verdict(CASE, `- \`PY-51\`은 150,000원, \`PY-52\`는 165,000원이다 ${both}\n- ${words} ${mark}`);
  assert.equal(line('PY-52(165,000원)와 PY-51(150,000원)의 차이는 15,000원이다', '[fact op=diff of=F2,F1 value=15000]'), 'pass');
  assert.equal(line('PY-52(150,000원)와 PY-51(165,000원)의 차이는 15,000원이다', '[fact op=diff of=F2,F1 value=15000]'), 'block');
  assert.equal(line('합계(150,000 + 165,000)는 315,000원이다', '[fact op=sum of=F1,F2 value=315000]'), 'pass');
  assert.equal(line('합계(150,000 + 185,000)는 315,000원이다', '[fact op=sum of=F1,F2 value=315000]'), 'block');
  const ratio = '[fact op=ratio of=F2,F1 value=1.1]';
  assert.equal(line('PY-52는 PY-51의 1.1배다', ratio), 'pass');
  assert.equal(line('PY-52는 PY-51의 3배다', ratio), 'block');
  assert.equal(line('PY-52는 PY-51의 약 1배다', ratio), 'pass');
});

test('names of a figure, ranks and comparisons said the other way round', () => {
  judged(CASE, '[fact op=max src=E1 field=amount value=165000] [fact op=sum src=E1 field=amount value=435000]', {
    '최대 165,000원, 합계 435,000원이다': 'pass',
    '최대 435,000원, 합계 165,000원이다': 'block',
    '최대 165,000원, 최대 435,000원이다': 'block',
    '합계 대비 최대 165,000원의 비중이 크다(합계 435,000원)': 'pass',
  });
  judged(CASE, '[fact op=rank src=E1 by=amount order=desc n=2 field=ref value=PY-51]', {
    '금액 2위는 PY-51이다': 'pass',
    '금액 4위는 PY-51이다': 'block',
  });
  const files = conversation(['a.csv', 'k,v\nx,7\n'], ['b.csv', 'k,v\nx,7\ny,8\n']);
  const marks = (v) => `[fact src=E1 key=k:x field=v value=7 id=F1] [fact src=E2 key=k:${v === 'eq' ? 'x' : 'y'} field=v value=${v === 'eq' ? 7 : 8} id=F2] [fact op=compare of=F1,F2 value=${v}]`;
  judged(files, marks('eq'), { '두 값은 7로 같다': 'pass', '두 값은 7로 다르지 않다': 'pass', '두 값은 7로 일치하지 않는다': 'block' });
  judged(files, marks('ne'), { '두 값은 7과 8로 다르다': 'pass', '두 값은 7과 8로 같지 않다': 'pass', '두 값은 7과 8로 동일하다': 'block' });
});

test('a day the calendar does not have is sent back like any other wrong day, and the lines beside it are still checked', () => {
  const mark = '[fact src=E1 key=ref:PY-51 field=paid value="2026-03-01 09:10"]';
  for (const day of ['2026-13-01', '2026-02-30', '2026-00-01']) {
    const { findings, verified } = evidenceFindings({ report: `- PY-51은 \`${day} 09:10\` 이후 처리됐다 ${mark}\n- PY-51은 \`2026-03-01 09:10\`에 처리됐다 ${mark}`, store: CASE });
    assert.deepEqual([findings.map((f) => [f.line, f.block]), [...verified]], [[[1, true]], [2]], day);
  }
});

test('a row or a code the marker did not choose', () => {
  judged(CASE, amount(107, 165000), {
    '`seq=107` 금액은 165,000원이다': 'pass',
    '`seq=108` 금액은 165,000원이다': 'block',
    // Another row beside the chosen one, or the chosen one by its bare number.
    '`seq=106`은 빼고 `seq=107` 금액은 165,000원이다': 'pass',
    '`seq=106` 다음인 107번 금액은 165,000원이다': 'pass',
  });
  judged(CASE, '[fact src=E1 key=ref:PY-52 field=amount value=165000]', {
    'PY-52 금액은 165,000원이다': 'pass',
    'PY-58 금액은 165,000원이다': 'block',
    '이 건의 금액은 165,000원이다': 'pass',
  });
});

// Rows no marker of the line speaks of are held to the table the marked ones stand in.
test('two rows of one table keep their other columns, whatever column the marker is of', () => {
  const paid = '[fact src=E1 key=ref:PY-51 field=paid value="2026-03-01 09:10"] [fact src=E1 key=ref:PY-52 field=paid value="2026-03-01 09:25"]';
  judged(CASE, paid, {
    '`PY-51`(`2026-03-01 09:10`, 150,000원, 취소)과 `PY-52`(`2026-03-01 09:25`, 165,000원, 확정)이다': 'pass',
    '150,000원은 PY-51(`2026-03-01 09:10`), 165,000원은 PY-52(`2026-03-01 09:25`)이고 앞의 150,000원이 먼저다': 'pass',
    '`PY-51`(`2026-03-01 09:10`, 165,000원, 취소)과 `PY-52`(`2026-03-01 09:25`, 150,000원, 확정)이다': 'block',
    '`PY-51`(`2026-03-01 09:10`, 150,000원, 확정)과 `PY-52`(`2026-03-01 09:25`, 165,000원, 취소)이다': 'block',
  });
});

function query(sql, out, answer) {
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: '자료를 조사해 주세요' },
    { step_index: 2, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: `sqlite3 -header -list case.db "${sql}"`, Cwd: WS } }] },
    { step_index: 3, type: 'GENERIC', status: 'DONE', content: out, exit_code: 0 }];
  return verdict(evidenceStore(rows, { workspace: WS }), answer);
}
test('a count and an amount of one row under each other\'s unit are sent back, by what the query counted', () => {
  const ask = (words) => query('SELECT state, COUNT(*) AS n, SUM(won) AS total FROM t GROUP BY state;', 'state|n|total\n확정|14|42920000\n취소|1|180000\n', `- ${words} [fact src=E1 key=state:확정 field=total value=42920000]`);
  assert.equal(ask('확정은 14건, 42,920,000원이다'), 'pass');
  assert.equal(ask('확정은 42,920,000원(14건)이다'), 'pass');
  assert.equal(ask('확정은 42,920,000건, 14원이다'), 'block');
});

test('columns called by their own words, a sum among its parts and an equation that does not come out', () => {
  const counts = (words) => query('SELECT (SELECT COUNT(*) FROM runs) AS runs_cnt, (SELECT COUNT(*) FROM rentals) AS rentals_cnt;', 'runs_cnt|rentals_cnt\n40|18012\n', `- ${words} [fact src=E1 row=1 field=runs_cnt value=40] [fact src=E1 row=1 field=rentals_cnt value=18012]`);
  assert.equal(counts('`runs` 40행, `rentals` 18,012행이다'), 'pass');
  assert.equal(counts('`runs` 18,012행, `rentals` 40행이다'), 'block');
  const both = `${amount(106, 150000, 'F1')} ${amount(107, 165000, 'F2')}`, sum = '[fact op=sum of=F1,F2 value=315000]';
  const line = (words) => verdict(CASE, `- \`PY-51\`은 150,000원, \`PY-52\`는 165,000원이다 ${both}\n- ${words} ${sum}`);
  assert.equal(line('지급 총액은 315,000원(앞 150,000원, 뒤 165,000원)이다'), 'pass');
  assert.equal(line('지급 총액은 150,000원(앞 315,000원, 뒤 165,000원)이다'), 'block');
  assert.equal(line('앞 150,000원과 뒤 165,000원으로 합계 315,000원이다'), 'pass');
  assert.equal(line('앞 150,000원과 뒤 315,000원으로 합계 165,000원이다'), 'block');
  assert.equal(line('합계 150,000원 + 165,000원 = 315,000원이다'), 'pass');
  for (const told of ['합계는 150,000원 더하기 165,000원, 즉 315,000원', '취소분 150,000원(두 건 315,000원에서 165,000원을 뺀 금액)', '취소 150,000원(누계 315,000원, 직전 확정 165,000원)', 'PY-51 150,000원(PY-51·PY-52 315,000원, PY-52 165,000원)']) assert.equal(line(told), 'pass', told);
  assert.equal(line('앞 150,000원(전체 315,000원 가운데 165,000원은 뒤)이다'), 'pass');
  // `2건` is how many the sum adds; three it does not add.
  for (const of of ['총 2건 중', '2건 중']) assert.notEqual(line(`${of} PY-51 150,000원(합계 315,000원, PY-52 165,000원)`), 'block', of);
  assert.equal(line('총 3건 중 PY-51 150,000원(합계 315,000원, PY-52 165,000원)'), 'block');
  for (const other of ['취소 2건, PY-51 150,000원과 PY-52 165,000원 합계 315,000원', 'PY-51 150,000원, PY-52 165,000원 합계 315,000원이며 전체 거래는 2건이다']) assert.notEqual(line(other), 'pass', other);
  judged(CASE, both, { 'PY-51(150,000원) + PY-52(165,000원) = 315,000원': 'pass', 'PY-51(315,000원) + PY-52(165,000원) = 150,000원': 'block' });
});
