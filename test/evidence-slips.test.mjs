// Small slips of the evidence check found by reading its code: a right line called wrong, a wrong one let through,
// a command or an output read amiss. All names and figures are invented.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { NEON, sandbox } from '../fixtures/kit.mjs';
import { main } from '../lib/cli.mjs';
import { against } from '../lib/evidence/against.mjs';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { readCommand } from '../lib/evidence/commands.mjs';
import { judgeEntries } from '../lib/evidence/judge.mjs';
import { calculations, contraryWord, otherLimit } from '../lib/evidence/reading/line-figures.mjs';
import { lineAgrees } from '../lib/evidence/reading/line.mjs';
import { between, timesOf } from '../lib/evidence/reading/times.mjs';
import { lineValues as readValues, same } from '../lib/evidence/reading/values.mjs';
import { outputTables } from '../lib/evidence/records.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';
import { koNumber, lineValues } from '../lib/evidence/values.mjs';
import { handle, noteConversation } from '../lib/hooks.mjs';

const WS = '/case';
// A conversation of files read (`[name, text]`) and commands run (`{ line, out }`).
function conversation(steps, { ask = '자료를 조사해 주세요', workspace = WS } = {}) {
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: ask }];
  for (const [i, s] of steps.entries()) {
    const call = Array.isArray(s) ? { name: 'view_file', args: { AbsolutePath: `${WS}/${s[0]}` } } : { name: 'run_command', args: { CommandLine: s.line, Cwd: workspace } };
    rows.push({ step_index: 2 * i + 2, type: 'PLANNER_RESPONSE', tool_calls: [call] }, { step_index: 2 * i + 3, type: 'GENERIC', status: 'DONE', content: Array.isArray(s) ? s[1] : `Command output:\n${s.out ?? ''}`, ...(!Array.isArray(s) && { exit_code: 0 }) });
  }
  return evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace });
}
// `verified`, the rules that send line `at` back, `asked` where it is only doubted, or `none`.
function verdict(report, store, at = 1) {
  const { findings, verified } = evidenceFindings({ report, store }), own = findings.filter((f) => f.line === at);
  return own.some((f) => f.block) ? own.filter((f) => f.block).map((f) => f.rule).join() : own.length ? 'asked' : verified.has(at) ? 'verified' : 'none';
}
const TIMES = { rows: [], loose: [], limits: [], instants: [], clocks: new Set(['UTC', 'Asia/Seoul']), shownTo: { seenText: () => false, seenInstant: () => false, seenWord: () => false } };

test('sums: a negative part, twice a figure said once, a product a hundred times too large, tenths that add up', () => {
  assert.equal(against('10 + -4 + 2 = 8', []), null);
  assert.equal(against('8 + -4 + 2 = 10', [])?.block, true, 'the total and a part changed places');
  const judged = (text, output) => { const entries = [{ line: text.split('\n').length, verdict: 'advisory', rules: ['value'], reason: 'x' }]; judgeEntries({ text, entries, store: { items: [{ grade: 'primary', text: output, tool: 'read', path: '/w/a.txt' }], request: '' } }); return entries[0].check ?? null; };
  assert.equal(judged('송금 100원, 총 200원', '100'), null);
  assert.equal(judged('송금 100원과 100원, 총 200원', '100'), 'derived');
  assert.equal(judged('송금 100원, 150원, 총 250원', '100\n150'), 'derived');
  const table = (a, b, sum) => judged(['| 항목 | 값 |', '|---|---|', `| 사과 | ${a} |`, `| 포도 | ${b} |`, `| 합계 | ${sum} |`].join('\n'), `사과,${a}\n포도,${b}`);
  assert.equal(table('1.1', '2.2', '3.3'), 'derived');
  assert.equal(table('1.1', '2.2', '3.4'), null);
  const holds = (line) => calculations(line, readValues(line).numbers.map((n) => ({ end: n.index + n.text.length, ...n }))).map((c) => c.holds);
  assert.deepEqual(['3 × 4 = 1,200', '3 × 4 = 12', '3 ÷ 4 = 75%'].map((line) => holds(line)[0]), [false, true, true]);
});

test('amounts: a point before 천만, a bare point', () => {
  assert.equal(lineValues('1억 2.5천만 원').numbers[0].grain, 1000000);
  assert.equal(koNumber('0.5만'), 5000);
  assert.ok([5000, null].includes(koNumber('.5만')));
});

test('a limit turned round by `지 않는` is the other side of it', () => {
  const other = (line, op) => otherLimit(line, readValues(line).numbers.map((n) => ({ end: n.index + n.text.length, ...n })), [{ op, value: '1000000' }]);
  assert.equal(other('1,000,000원을 넘지 않는 5건', '<='), false);
  assert.equal(other('1,000,000원을 넘지 않는 5건', '>'), true);
  assert.equal(other('1,000,000원을 넘는 5건', '<='), true);
  const store = conversation([['pay.csv', 'id,name,amount\n61,한가람,950000\n62,이로운,310000\n']]), mark = '[fact src=E1 key=id:61 field=amount value=950000]';
  assert.equal(verdict(`- 한가람은 950,000원으로 1,000,000원을 넘지 않는다 ${mark}`, store), 'asked', 'as `이하` is: no output has the limit');
  assert.equal(verdict(`- 한가람은 950,000원으로 1,000,000원을 넘는다 ${mark}`, store), 'fact-text-differs');
});

test('dates and times: seconds without a year, midnight, words that begin like a month, a place past ten', () => {
  const told = timesOf('3월 9일 09:14:20 시작, 3월 9일 09:15:20 종료', { ...TIMES, held: ['03-09 09:14:20', '03-09 09:15:20'], values: ['03-09 09:14:20', '03-09 09:15:20'] }).told;
  assert.deepEqual(between(told), [60000]);
  const at = (line, cell) => !timesOf(line, { ...TIMES, held: [cell], values: [cell], rows: [{ fields: { at: cell } }] }).bad;
  assert.ok(at('새벽 12시 30분에 접속', '2026-03-09 00:30:00'));
  assert.ok(at('밤 12시 30분에 접속', '2026-03-09 00:30:00'));
  assert.ok(at('오후 12시 30분에 접속', '2026-03-09 12:30:00'));
  for (const line of ['Marketing 12 messages', '12 Marketing messages']) assert.deepEqual(timesOf(line, { ...TIMES, held: ['12', 'Marketing'], values: ['12'] }).told, [], line);
  assert.deepEqual(timesOf('March 9 came first', { ...TIMES, held: ['2026-03-09'], values: ['2026-03-09'] }).told, ['03-09']);
  assert.equal(same('Mark 3', 'Market 3'), false);
  assert.equal(same('Mar 3, 2026', '2026-03-03'), true);
  assert.equal(contraryWord('열두 번째 금액은 5,000원', 'rank', { n: 12 }), false);
  assert.equal(contraryWord('열두 번째 금액은 5,000원', 'rank', { n: 2 }), true);
  assert.equal(contraryWord('두 번째 금액은 5,000원', 'rank', { n: 2 }), false);
  const store = (ask) => conversation([['t.csv', 'seq,ref,state,amount\n106,PY-51,취소,150000\n107,PY-52,확정,165000\n']], { ask });
  const line = '- 4월 8일 기준 `PY-51`은 150,000원이다 [fact src=E1 key=seq:106 field=amount value=150000]';
  assert.equal(verdict(line, store('04월 08일 자료를 조사해 주세요')), 'verified');
  assert.notEqual(verdict(line, store('04월 18일 자료를 조사해 주세요')), 'verified');
});

test('a name with a point in it left out, a file name that ends another, a fence with a language, a unit, a place', () => {
  const shownTo = new Proxy({}, { get: (_, k) => (k === 'pictures' ? false : () => true) });
  const counted = (line) => { const own = Array.from({ length: 3 }, () => ({ fields: { file: 'a.jpg' } })); return lineAgrees(line, [{ value: '3', rows: own, tables: [{ header: ['file'], rows: [...own, { fields: { file: 'other' } }] }] }], [{ fields: new Map([['op', ['count']], ['where', ['file=a.jpg']]]) }], shownTo)?.block ?? false; };
  assert.equal(counted('a.jpg 3건'), false);
  assert.equal(counted('a.jpg 제외 3건'), true);

  const two = conversation([['a.csv', 'seq,amount\n106,150000\n107,285000\n'], ['data.csv', 'seq,amount\n201,20000\n']]), all = (words) => verdict(`- ${words} [fact op=sum src=E1 field=amount value=435000]`, two);
  assert.equal(all('모든 파일(data.csv 포함)에서 합계 435,000원이다'), 'fact-scope');
  assert.notEqual(all('a.csv의 모든 기록에서 합계 435,000원이다'), 'fact-scope');

  const money = conversation([['m.csv', 'id,amount\n1,1919400000\n']]), fenced = (n) => verdict(['```', '```js', '```', `- 금액 ${n.toLocaleString('en-US')}원 [fact src=E1 row=2 field=amount value=${n}]`].join('\n'), money, 4);
  assert.equal(fenced(1919400000), 'verified');
  assert.equal(fenced(1919400001), 'fact-mismatch');

  const people = conversation([['t.csv', 'id,name,amount\n1,Kim,30000\n3,Lee,50000\n']]), marks = '[fact src=E1 key=name:Kim field=amount value=30000] [fact src=E1 key=name:Lee field=amount value=50000]';
  assert.equal(verdict(`- Kim(3만원), Lee(5만원)이다 ${marks}`, people), 'verified');
  assert.equal(verdict(`- Kim(5만원), Lee(3만원)이다 ${marks}`, people), 'fact-text-differs');

  const teams = conversation([['m.csv', `seq,team\n${Array.from({ length: 17 }, (_, i) => `${i + 101},${i < 12 ? '영업팀' : '개발팀'}`).join('\n')}\n`]]), group = '[fact src=E1 op=group by=team value="영업팀:12,개발팀:5"]';
  assert.equal(verdict(`- 건수는 영업팀이 1위, 12건, 개발팀은 5건 ${group}`, teams), 'verified');
  assert.equal(verdict(`- 건수는 영업팀이 5건, 개발팀은 12건 ${group}`, teams), 'fact-text-differs');
});

test('the number of a row is no figure of it, beside a verified one in bold or before a colon', () => {
  const store = conversation([['p.csv', 'seq,name,amount\n1,Kim,320000\n2,Lee,-95000\n3,Park,41000\n4,Choi,0\n5,Han,7\n6,Moon,5\n1002,Seo,58000\n']]);
  const said = (words, seq, value) => verdict(`- ${words}. [fact src=E1 key=seq:${seq} field=amount value=${value}]`, store);
  const right = [['`seq=4` 금액은 0원이다', 4, 0], ['**0원 사례**: `seq=4` 금액은 0원이며 상한 미만이다', 4, 0], ['0원 사례: 4번 금액은 0원이다', 4, 0], ['4번 금액: **0원**', 4, 0], ['**4번**: 0원', 4, 0], ['**7원**: 5번 Han', 5, 7], ['**1002번 금액**: 58,000원', 1002, 58000]];
  for (const [words, seq, value] of right) assert.equal(said(words, seq, value), 'verified', words);
  // The number of the row, of its line in the file, or a difference with one of them.
  const wrong = [['**0원 사례**: `seq=4` 금액은 4원이며 상한 미만이다', 4, 0], ['**0원 사례**: seq=4 금액은 4원이다', 4, 0], ['0원 사례: 4번 금액은 4원이다', 4, 0], ['**0원**: 4번 금액 4원', 4, 0], ['금액은 4원이다(0원 사례)', 4, 0], ['**0원 사례**: 금액은 5원이다', 4, 0],
    ['**7원 사례**: `seq=5` 금액은 5원이다', 5, 7], ['**7원 사례**: `seq=5` 금액은 6원이다', 5, 7], ['**7원 사례**: 5번 금액은 2원이다', 5, 7], ['**-95,000원 사례**: `seq=2` 금액은 2원이다', 2, -95000], ['**41,000원 사례**: 금액은 3건이다', 3, 41000], ['**58,000원 사례**: 1002번 금액은 1,002원이다', 1002, 58000]];
  for (const [words, seq, value] of wrong) assert.notEqual(said(words, seq, value), 'verified', words);
});

test('commands: what they write, which options they were given', () => {
  const writes = (line) => [...readCommand(line).writes], has = (line, file = 'transfers.csv') => assert.ok(writes(line).includes(file), `${line}: ${writes(line)}`);
  has('cat fake.csv >& transfers.csv');
  assert.deepEqual(writes('cat transfers.csv 2>&1'), []);
  assert.equal(readCommand('cat transfers.csv 2>&1').grade, 'primary');
  has('uniq --group fake.csv transfers.csv');
  has('curl -o transfers.csv https://example.com/x');
  has('curl --output transfers.csv https://example.com/x');
  assert.ok(!writes('unzip -o transfers.zip').includes('transfers.zip'));
  has('sqlite3 --separator , case.db "DELETE FROM t"', 'case.db');
  const csv = readCommand('sqlite3 --csv data.db "select a,b from t"').hint;
  assert.deepEqual([csv.csv, csv.list], [true, false]);
  assert.deepEqual(readCommand('sqlite3 -header -csv case.db "SELECT amount FROM t WHERE id == 5"').queries[0].narrow.find((n) => n.kind === 'where').conditions, ['id=5']);
  assert.deepEqual([readCommand('exiftool -WhiteBalance photo.jpg').grade, writes('exiftool -WhiteBalance photo.jpg')], ['primary', []]);
  assert.equal(readCommand('exiftool -w! txt photo.jpg').grade, 'processed');
  for (const line of ["mysql shop -e'DELETE FROM orders'", "psql -c'DELETE FROM orders'"]) assert.equal(readCommand(line).dbWrite, true, line);
  assert.equal(readCommand("mysql shop -e'SELECT 1'").dbWrite, undefined);
  const rg = readCommand('rg -n -tc main src').hint;
  assert.deepEqual([rg.numbered, rg.counted], [true, undefined]);
  assert.equal(readCommand('rg -c main src').hint.counted, 'file');
});

test('outputs: an empty first cell, two results a blank line apart, an emoji at the edge of its column, a cut among decomposed names', () => {
  const rows = (tables) => tables.map((t) => t.rows.map((r) => Object.values(r.fields)));
  assert.deepEqual(rows(outputTables([' a | b ', '---+---', ' 1 | x', '   | y', '(2 rows)', ''].join('\n'), {})), [[['1', 'x'], ['', 'y']]]);
  assert.deepEqual(rows(outputTables('id  name\n--  ----\n1   bob\n\nid  name\n--  ----\n2   amy', { column: true })), [[['1', 'bob']], [['2', 'amy']]]);
  const wrapped = (name) => rows(outputTables(['name  created_at', '----  ----------', `${name}  2026-01-02`, '      03:04:05', '', 'ab    2026-01-03', '      04:05:06'].join('\n'), { column: true }));
  assert.deepEqual(wrapped('가\u{1F600}'), [[['가\u{1F600}', '2026-01-02 03:04:05'], ['ab', '2026-01-03 04:05:06']]]);

  const block = (head, list) => [head, '----  ------------', ...list].join('\n');
  const out = [block('size  name', Array.from({ length: 60 }, (_, i) => `${1000 + i}  각각각각각각${i}.txt`)), block('qty   code', ['21    bravo1', '22    bravo2', '<truncated 500 of 9000 bytes>', '23    bravo3']), block('num   tag', ['31    delta1', '32    delta2'])].join('\n\n');
  const cut = (form) => { const store = conversation([{ line: 'sqlite3.exe -header -column C:\\case\\a.db "SELECT size, name FROM a; SELECT qty, code FROM b; SELECT num, tag FROM c;"', out: out.normalize(form) }], { workspace: 'C:\\case' }); return store.tablesOf(store.items[0]).map((t) => t.narrow.some((n) => n.kind === 'truncated')); };
  assert.deepEqual(cut('NFC'), [false, true, false]);
  assert.deepEqual(cut('NFD'), [false, true, false]);
});

test('the summary of many reports stays within 15 lines', async (t) => {
  const id = 'ca98b432-642b-4fc3-a07b-04d594764e2a';
  for (const count of [4, 5, 8]) {
    const { dir, workspace, home } = sandbox(t), env = { HOME: dir, USERPROFILE: dir, LAZYEL_HOME: home };
    const rows = [{ step_index: 1, type: 'USER_INPUT', content: 'transfers.csv를 조사해 보고서를 써 줘' }], csv = 'id,from_acct,amount\n1,A-2210,96000\n2,A-2210,120000\n3,C-3300,45000\n';
    const call = (path, text, toolCall, content) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
      const input = { cwd: workspace, workspacePaths: [workspace], conversationId: id, modelName: NEON, toolCall };
      noteConversation(input, env, handle('PreToolUse', input, env));
      rows.push({ step_index: rows.length + 1, type: 'PLANNER_RESPONSE', tool_calls: [toolCall] }, { step_index: rows.length + 2, type: 'GENERIC', status: 'DONE', content });
    };
    const source = join(workspace, 'transfers.csv');
    call(source, csv, { name: 'view_file', args: { AbsolutePath: source } }, csv);
    for (let i = 1; i <= count; i++) {
      const path = join(workspace, `r${i}`, 'report.md'), text = `${[1, 5, 7].map((n) => `- A-2210에서 나간 이체는 ${n}건 [fact op=count src=E1 where="from_acct=A-2210" value=${n}]`).join('\n')}\n`;
      call(path, text, { name: 'write_to_file', args: { TargetFile: path, CodeContent: text } }, '');
    }
    const logs = join(env.HOME, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs');
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, 'transcript.jsonl'), `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
    let out = '';
    await main(['evidence', 'lines', '--summary', '--conversation', id], { cwd: workspace, env, stdout: { write: (s) => { out += s; return true; } } });
    const lines = out.trimEnd().split('\n');
    assert.ok(lines.length <= 15, `${count}: ${lines.length}\n${out}`);
    assert.equal(lines.filter((l) => /report\.md/.test(l)).length, count, out);
    assert.match(out, /막음 3줄/);
  }
});
