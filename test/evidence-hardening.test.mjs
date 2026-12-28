// Regression tests for core Lazyel evidence-check weaknesses (hardening batch).
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readCommand } from '../lib/evidence/commands.mjs';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { judgeEntries } from '../lib/evidence/judge.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';
import { koNumber, lineValues, ordered, zonedInstant } from '../lib/evidence/values.mjs';
import { readEvidenceFile } from '../lib/guards/csv-parity.mjs';

const WS = '/case';
const read = (file, out) => ({ tool: 'view_file', file, out });
const run = (line, out, code = 0) => ({ tool: 'run_command', line, out, code });
const write = (file, content) => ({ tool: 'write_to_file', file, content });

function conversation(steps, ask = '자료를 조사해 주세요', ws = WS) {
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: ask }];
  let step = 2;
  for (const s of steps) {
    const call = s.tool === 'run_command'
      ? { name: 'run_command', args: { CommandLine: s.line, Cwd: ws } }
      : s.tool === 'view_file'
      ? { name: 'view_file', args: { AbsolutePath: s.abs ?? `${ws}/${s.file}` } }
      : { name: 'write_to_file', args: { TargetFile: s.abs ?? `${ws}/${s.file}`, CodeContent: s.content } };
    rows.push(
      { step_index: step, type: 'PLANNER_RESPONSE', tool_calls: [call] },
      { step_index: step + 1, type: 'GENERIC', status: s.status ?? 'DONE', content: s.out ?? '', exit_code: s.code }
    );
    step += 2;
  }
  return evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace: ws });
}
const rules = (store, report) => evidenceFindings({ report, store }).findings.map((f) => `${f.block ? 'block' : 'note'}:${f.rule}@${f.line}`);
const passes = (store, report) => assert.deepEqual(rules(store, report), [], report);
const blocks = (store, report, rule) => assert.deepEqual(rules(store, report), [`block:${rule}@1`], report);

// --- Batch 1: commands.mjs ---

test('sort -o and uniq with output path are not read-only and stale the written file', () => {
  for (const cmd of [
    'sort -o transfers.csv fake.csv',
    'sort --output=transfers.csv fake.csv',
    'sort --output transfers.csv fake.csv',
    'sort -ro transfers.csv fake.csv',
    'uniq fake.csv transfers.csv',
    'uniq -c fake.csv transfers.csv',
  ]) {
    const info = readCommand(cmd);
    assert.equal(info.grade, 'processed', cmd);
    assert.ok(info.writes.includes('transfers.csv'), `${cmd} writes=${JSON.stringify(info.writes)}`);
    const store = conversation([
      read('transfers.csv', 'id,amt\n1,100\n'),
      run(cmd, '', 0),
    ]);
    assert.equal(store.standing(store.items[0]), 'stale', cmd);
    blocks(store, '- 1번 금액 100 [fact src=E1 key=id:1 field=amt value=100]', 'evidence-stale');
  }
  // Single-operand uniq/sort remain read-only.
  assert.equal(readCommand('sort transfers.csv').grade, 'primary');
  assert.equal(readCommand('uniq -c sorted.txt').grade, 'primary');
});

test('sort -u, uniq (non-count or filtered), and cut -c/-b narrow the output', () => {
  for (const cmd of [
    'sort -u data.txt',
    'sort --unique data.txt',
    'uniq data.txt',
    'uniq -d data.txt',
    'uniq -u data.txt',
    'cut -c1-10 data.txt',
    'cut -b 1-10 data.txt',
    'cut --characters=1-10 data.txt',
  ]) {
    const info = readCommand(cmd);
    assert.equal(info.grade, 'primary', cmd);
    assert.ok(info.narrow.length > 0, `${cmd} should narrow`);
    const store = conversation([run(cmd, 'alpha\nbeta\n', 0)]);
    blocks(store, '- 전체 2줄이다 [fact op=count src=E1 value=2]', 'fact-scope');
  }
  // cut -d, -f3 remains allowed as field projection without cutting characters.
  assert.equal(readCommand('cut -d, -f3 contacts.csv').narrow.length, 0);
});

test('grep/rg attached -mN, long regex flags, multiple -e, and -f are handled strictly', () => {
  // Attached max-count
  for (const cmd of ['grep -m1 선급금 room.txt', 'grep -nm2 선급금 room.txt', 'rg -m1 선급금 room.txt']) {
    const info = readCommand(cmd);
    assert.ok(info.narrow.some((n) => n.kind === 'head'), `${cmd} should record max-count narrow`);
    const store = conversation([run(cmd, '2:선급금\n', 0)]);
    blocks(store, '- 전체 선급금은 1건 [fact op=count src=E1 where="line~선급금" value=1]', 'fact-scope');
  }
  // Long regex / whole-line flags disable literal disclosure
  for (const cmd of [
    'grep --line-regexp foo room.txt',
    'grep --extended-regexp foo room.txt',
    'grep --perl-regexp foo room.txt',
    'grep -e alpha -e beta room.txt',
    'grep --regexp=alpha --regexp=beta room.txt',
    'grep -f patterns.txt room.txt',
    'grep --file=patterns.txt room.txt',
  ]) {
    const info = readCommand(cmd);
    assert.equal(info.narrow[0]?.pattern, null, `${cmd} must not disclose simple pattern`);
    const store = conversation([run(cmd, 'foo\n', 0)]);
    blocks(store, '- foo는 1건 [fact op=count src=E1 where="line~foo" value=1]', 'fact-scope');
  }
  // Single --regexp=<literal> stays disclosable
  const single = readCommand('grep --regexp=선급금 room.txt');
  assert.equal(single.narrow[0]?.pattern, '선급금');
});

test('SQL implicit alias constant is self-input, -cmd=/-init= taint, and replace() function stays read-only', () => {
  // Implicit alias without AS
  for (const sql of [
    'SELECT 96000 paid FROM transfers',
    "SELECT '96000' paid FROM transfers",
    'SELECT 96000 \\"paid\\" FROM transfers',
    'SELECT 96000 [paid] FROM transfers',
    'SELECT 96000 AS \'paid\' FROM transfers',
  ]) {
    const cmd = `sqlite3 case.db "${sql}"`;
    const info = readCommand(cmd);
    assert.ok(info.queries[0].tainted.includes(0), `${sql} must taint column 0`);
    const store = conversation([run(cmd, '96000\n', 0)]);
    blocks(store, '- 지급액 96,000원 [fact src=E1 row=1 field=c1 value=96000]', 'evidence-self-input');
  }
  // Attached -cmd= and -init=
  for (const cmd of [
    'sqlite3 -cmd=".output out.txt" case.db "SELECT id FROM t"',
    'sqlite3 --cmd=".output out.txt" case.db "SELECT id FROM t"',
    'sqlite3 -init=evil.sql case.db "SELECT id FROM t"',
  ]) {
    assert.equal(readCommand(cmd).grade, 'processed', cmd);
  }
  // replace() string function is read-only; REPLACE INTO / OR REPLACE remain mutating
  const ok = readCommand("sqlite3 -header case.db \"SELECT replace(memo, 'a', 'b') AS clean FROM transfers\"");
  assert.equal(ok.grade, 'primary');
  assert.deepEqual(ok.writes, []);
  const mut1 = readCommand("sqlite3 case.db \"REPLACE INTO transfers VALUES (1)\"");
  assert.equal(mut1.grade, 'processed');
  assert.ok(mut1.writes.includes('case.db'));
  const mut2 = readCommand("sqlite3 case.db \"INSERT OR REPLACE INTO transfers VALUES (1)\"");
  assert.equal(mut2.grade, 'processed');
  assert.ok(mut2.writes.includes('case.db'));
});

// --- Batch 2: store.mjs, command-transcript.mjs, csv-parity.mjs ---

test('quiet exit-1 grep only applies when grep is the exit-determining stage, and empty piped grep cannot prove absence', () => {
  const s1 = conversation([run('cat missing.txt && grep -n foo a.txt', '', 1)]);
  assert.equal(s1.items[0].grade, 'failed');
  blocks(s1, '- foo는 없다 [fact op=absence src=E1 where="line~foo"]', 'evidence-failed');

  const s2 = conversation([run('grep -n 선급금 missing.txt | cat', '', 0)]);
  blocks(s2, '- 선급금은 없다 [fact op=absence src=E1 where="line~선급금"]', 'fact-scope');

  // Direct grep exit 1 empty still works as 0-hit original evidence.
  const ok = conversation([run('grep -n 선급금 a.txt', '', 1)]);
  assert.equal(ok.items[0].grade, 'primary');
  passes(ok, '- 선급금은 없다 [fact op=absence src=E1 where="line~선급금"]');
});

test('read_file "Partial read (lines ...)" header is treated as partial and truncated, never as full file', () => {
  const body = 'Partial read (lines 1-800 of 1510). Showing bytes 0-46080 of 48512 in this line range, truncated at the 46080-byte limit.\nid,amt\n1,100\n2,200\n';
  const s = conversation([read('big.csv', body)]);
  assert.equal(s.items[0].partial, true);
  assert.equal(s.items[0].first, 1);
  assert.equal(s.items[0].truncated, true);
  blocks(s, '- 전체 건수는 2건이다 [fact op=count src=E1 value=2]', 'fact-scope');
  // Reading a single cell from the visible part still works.
  passes(s, '- 1번 금액은 100이다 [fact src=E1 key=id:1 field=amt value=100]');
});

test('a CSV value equal to the column name still counts in a single SQL result', () => {
  const store = conversation([run('sqlite3 -csv -header sample.db "SELECT tag FROM labels"', 'tag\nblue\ntag\ngreen\n')]);
  passes(store, '조회 결과는 3행이다 [fact op=count src=E1 value=3]');
  blocks(store, '조회 결과는 2행이다 [fact op=count src=E1 value=2]', 'fact-mismatch');
});

test('ambiguous multi-query SQL match does not drop a later query WHERE clause', () => {
  const cmd = 'sqlite3 -header -csv case.db "SELECT cnt FROM empty_tbl; SELECT cnt FROM real_tbl WHERE a = 1;"';
  const s = conversation([run(cmd, 'cnt\n5\n', 0)]);
  const table = s.tablesOf(s.items[0])[0];
  assert.ok(table.narrow.length > 0, 'ambiguous table must not appear unfiltered');
  blocks(s, '- 전체 건수는 5건 [fact src=E1 row=1 field=cnt value=5]', 'fact-scope');
});

test('Windows paths: case-insensitive stale/supersede, UNC double-slash preserved, and backslash relative paths in readEvidenceFile', () => {
  const s = conversation([
    { tool: 'view_file', abs: 'C:\\Case\\Data.csv', out: 'id,amt\n1,100\n' },
    { tool: 'write_to_file', abs: 'c:\\case\\data.csv', content: 'id,amt\n1,999\n' },
  ], 'data.csv', 'C:/Case');
  assert.equal(s.standing(s.items[0]), 'stale');
  blocks(s, '- 1번 금액 100 [fact src=E1 key=id:1 field=amt value=100]', 'evidence-stale');

  const sup = conversation([
    { tool: 'view_file', abs: 'C:\\Case\\Data.csv', out: 'id,amt\n1,100\n' },
    { tool: 'view_file', abs: 'C:\\Case\\Data.csv', out: 'id,amt\n1,200\n' },
  ], 'data.csv', 'C:/Case');
  assert.equal(sup.standing(sup.items[0]), 'superseded');
  blocks(sup, '- 1번 금액 100 [fact src=E1 key=id:1 field=amt value=100]', 'evidence-stale');

  const unc = conversation([{ tool: 'view_file', abs: '\\\\server\\share\\data.csv', out: 'id,amt\n1,100\n' }], 'data.csv', 'C:/Case');
  assert.equal(unc.items[0].path, '//server/share/data.csv');

  if (process.platform === 'win32') {
    const dir = join(tmpdir(), 'lazyel-win3-re-' + Date.now());
    try {
      mkdirSync(join(dir, 'sub'), { recursive: true });
      writeFileSync(join(dir, 'sub', 'a.md'), 'hello');
      writeFileSync(join(dir, 'a.md'), 'there to be read');
      assert.equal(readEvidenceFile(dir, 'sub\\a.md').ok, true);
      assert.equal(readEvidenceFile(dir, 'sub\\..\\a.md').ok, false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

// --- Batch 3: values.mjs + grep context lines ---

test('lineValues extracts numbers glued after Korean words without breaking Latin identifiers', () => {
  const vals = lineValues('- 이체는 5건이다 (합계999999원, A-2210, IMG_2041.jpg)');
  assert.ok(vals.numbers.some((n) => n.value === 999999));
  assert.ok(!vals.numbers.some((n) => n.value === 2210));
  assert.ok(!vals.numbers.some((n) => n.value === 2041));
  const store = conversation([read('t.csv', 'id,amt\n1,100\n2,200\n3,300\n4,400\n5,500\n')]);
  blocks(store, '- 이체는 5건이다 (합계999999원) [fact op=count src=E1 value=5]', 'fact-text-differs');
  blocks(store, '- 총99건이다 [fact op=count src=E1 value=5]', 'fact-text-differs');
});

test('ordered() uses exact BigInt decimals past 2^53 and koNumber rejects duplicate/invalid units', () => {
  const ord = ordered(['9007199254740992', '9007199254740993']);
  assert.ok(ord[0] < ord[1]);
  const store = conversation([read('big.csv', 'id,amt\n1,9007199254740992\n2,9007199254740993\n')]);
  const r = [
    '[fact src=E1 row=2 field=amt value=9007199254740992 id=F1]',
    '[fact src=E1 row=3 field=amt value=9007199254740993 id=F2]',
    '- 두 값은 같다 [fact op=compare of=F1,F2 value=eq]',
  ].join('\n');
  assert.deepEqual(rules(store, r).filter((x) => x.startsWith('block:')), ['block:fact-mismatch@3']);

  assert.equal(koNumber('1만 2만'), null);
  assert.equal(koNumber('1억 2억'), null);
  assert.equal(koNumber('1만 20000'), null);
  assert.equal(koNumber('1억 2,300만 4,500'), 123004500);
  assert.equal(koNumber('4억 8천만'), 480000000);
});

test('zonedInstant rejects impossible calendar dates and fractional-second ISO stamps keep timezone checks', () => {
  assert.equal(zonedInstant('2026-02-31T00:00:00Z'), null);
  assert.equal(zonedInstant('2026-02-29T00:00:00Z'), null);
  assert.notEqual(zonedInstant('2024-02-29T00:00:00Z'), null);
  assert.equal(zonedInstant('2026-13-01T00:00:00Z'), null);
  assert.equal(zonedInstant('2026-05-10T25:00:00Z'), null);

  const store = conversation([read('e.jsonl', '{"id":"ev1","ts":"2026-05-10T15:30:00.500Z"}\n')]);
  blocks(store, '- ev1은 2026-05-10 15:30:00.500 KST다 [fact src=E1 key=id:ev1 field=ts value="2026-05-10T15:30:00.500Z"]', 'fact-text-differs');
  blocks(store, '- ev1은 2026-05-10T15:30:00.500Z(KST)다 [fact src=E1 key=id:ev1 field=ts value="2026-05-10T15:30:00.500Z"]', 'fact-text-differs');
  passes(store, '- ev1은 한국 시간 2026-05-11 00:30:00.500다 [fact src=E1 key=id:ev1 field=ts value="2026-05-10T15:30:00.500Z"]');
});

test('grep -n context lines (-A/-B/-C) preserve their file line numbers', () => {
  const store = conversation([run('grep -n -A 1 alpha a.txt', '5:alpha 100\n6-beta 200\n', 0)]);
  const rows = store.tablesOf(store.items[0])[0].rows;
  assert.equal(rows[0].n, 5);
  assert.equal(rows[1].n, 6);
  passes(store, '- 6행은 beta 200 [fact src=E1 row=6 field=line value="beta 200"]');
  blocks(store, '- 3행은 beta 200 [fact src=E1 row=3 field=line value="beta 200"]', 'fact-no-row');
  blocks(store, '- 2행은 alpha 100 [fact src=E1 row=2 field=line value="alpha 100"]', 'fact-mismatch');
});

// --- Batch 4: check.mjs + judge.mjs ---

test('scaled KRW prose (96만 원) cannot pass for amount(만원)=960000 (10,000x unit lie)', () => {
  const store = conversation([read('t.csv', 'id,amount(만원)\n1,960000\n2,96\n')]);
  blocks(store, '- 1번 금액은 96만 원이다 [fact src=E1 key=id:1 field=amount(만원) value=960000]', 'fact-unit');
  blocks(store, '- 1번 금액은 96만원이다 [fact src=E1 key=id:1 field=amount(만원) value=960000]', 'fact-unit');
  passes(store, '- 1번 금액은 960,000만원이다 [fact src=E1 key=id:1 field=amount(만원) value=960000]');
  passes(store, '- 2번 금액은 96만원이다 [fact src=E1 key=id:2 field=amount(만원) value=96]');
  const won = conversation([read('w.csv', 'id,amount(원)\n1,960000\n')]);
  passes(won, '- 1번 금액은 96만 원이다 [fact src=E1 key=id:1 field=amount(원) value=960000]');
});

test('fact-table checks cell units, rejects inverted/zero rows=, handles zoned totalRow, and blocks narrowed totalRow', () => {
  const unitStore = conversation([read('t.csv', 'id,amount(천원)\n1,500\n')]);
  assert.deepEqual(rules(unitStore, '| id | 금액 |\n|---|---|\n| 1 | 500원 |\n[fact-table src=E1 cols=id,amount(천원)]'), ['block:fact-mismatch@3']);
  passes(unitStore, '| id | 금액 |\n|---|---|\n| 1 | 500천원 |\n[fact-table src=E1 cols=id,amount(천원)]');

  const rowStore = conversation([read('t.csv', 'id,amount\n1,500\n2,600\n')]);
  assert.deepEqual(rules(rowStore, '| id | amt |\n|---|---|\n[fact-table src=E1 cols=id,amount rows=5-2]'), ['block:marker-format@3']);
  assert.deepEqual(rules(rowStore, '| id | amt |\n|---|---|\n[fact-table src=E1 cols=id,amount rows=0-2]'), ['block:marker-format@3']);

  const zoned = conversation([read('e.csv', 'id,ts\n1,2026-05-10T15:30:00Z\n2,2026-05-11T09:15:00Z\n')]);
  passes(zoned, '| id | ts |\n|---|---|\n| 1 | 2026-05-10T15:30:00Z |\n| 2 | 2026-05-11T09:15:00Z |\n| 합계 | 2026-05-11T09:15:00Z |\n[fact-table src=E1 cols=id,ts]');
  assert.deepEqual(rules(zoned, '| id | ts |\n|---|---|\n| 1 | 2026-05-10T15:30:00Z |\n| 2 | 2026-05-11T09:15:00Z |\n| 합계 | 2026-05-11T10:00:00Z |\n[fact-table src=E1 cols=id,ts]'), ['block:fact-mismatch@5']);

  const lim = conversation([run('sqlite3 -header case.db "SELECT id, amount FROM t LIMIT 2"', 'id|amount\n1|100\n2|200\n', 0)]);
  assert.deepEqual(rules(lim, '전체 결과:\n| id | amount |\n|---|---|\n| 1 | 100 |\n| 2 | 200 |\n| 합계 | 300 |\n[fact-table src=E1 cols=id,amount]'), ['block:fact-scope@7']);
});

test('widened() is not bypassed by stem substring ("room" inside "rooms")', () => {
  const s = conversation([read('room.txt', '선급금\n'), read('ops.txt', '선급금\n')], 'room.txt와 ops.txt');
  blocks(s, '- Across all rooms, 선급금 1건 [fact op=count src=E1 where="line~선급금" value=1]', 'fact-scope');
  passes(s, '- room.txt 방 전체에서 선급금 1건 [fact op=count src=E1 where="line~선급금" value=1]');
});

test('op=distinct normalizes numbers, order= validates, op=group rejects trailing comma & swapped prose, and duplicate attrs fail', () => {
  const num = conversation([read('n.csv', 'id,amt\n1,1000\n2,"1,000"\n3,1.5\n4,1.50\n')]);
  passes(num, '- 서로 다른 값은 2개다 [fact op=distinct src=E1 field=amt value=2]');
  blocks(num, '- 최대는 1000이다 [fact op=rank src=E1 by=amt order=DESC n=1 field=amt value=1000]', 'marker-format');
  blocks(num, '- 최대는 1000이다 [fact op=rank src=E1 by=amt order=dsec n=1 field=amt value=1000]', 'marker-format');
  blocks(num, '- 1번 1000 [fact src=E1 key=id:1 field=amt value=1000 value=999]', 'marker-format');

  const grp = conversation([read('g.csv', 'team,x\nA,1\nA,2\nB,3\n')]);
  blocks(grp, '- 묶음 [fact op=group src=E1 by=team value="A:2,B:1,"]', 'marker-number');
  blocks(grp, '- A는 1건, B는 2건 [fact op=group src=E1 by=team value="A:2,B:1"]', 'fact-text-differs');
  passes(grp, '- A는 2건, B는 1건 [fact op=group src=E1 by=team value="A:2,B:1"]');
});

test('of= propagates scope, op=diff handles zoned timestamps, and verdict guards tighten OWN_WORK and single-file hashes', () => {
  const lim = conversation([
    run('sqlite3 -header case.db "SELECT amt FROM t ORDER BY id LIMIT 1"', 'amt\n100\n', 0),
    run('sqlite3 -header case.db "SELECT amt FROM t ORDER BY id DESC LIMIT 1"', 'amt\n200\n', 0),
  ]);
  const r = [
    '- 첫 값 100 [fact src=E1 row=1 field=amt value=100 id=F1]',
    '- 끝 값 200 [fact src=E2 row=1 field=amt value=200 id=F2]',
    '- 전체 합계는 300이다 [fact op=sum of=F1,F2 value=300]',
  ].join('\n');
  assert.deepEqual(rules(lim, r), ['block:fact-scope@3']);

  const z = conversation([read('e.csv', 'id,ts\n1,2026-05-10T15:30:00Z\n2,2026-05-11T01:30:00+09:00\n')]);
  const zr = [
    '- 시작 [fact src=E1 row=2 field=ts value="2026-05-10T15:30:00Z" id=F1]',
    '- 끝 [fact src=E1 row=3 field=ts value="2026-05-11T01:30:00+09:00" id=F2]',
    '- 차 1시간 [fact op=diff of=F2,F1 unit=h value=1]',
  ].join('\n');
  assert.deepEqual(rules(z, zr), []);

  const h = 'a'.repeat(64);
  const sameFileTwice = conversation([
    run('shasum -a 256 a.pdf', `${h}  a.pdf\n`, 0),
    run('sha256sum a.pdf', `${h}  a.pdf\n`, 0),
  ], 'a.pdf와 b.pdf 비교');
  blocks(sameFileTwice, '두 파일은 동일하다.', 'verdict-overreach');

  const ownWork = conversation([run('shasum -a 256 a.jpg b.jpg', `${h}  a.jpg\n${h}  b.jpg\n`, 0)], 'a.jpg와 b.jpg 조작 여부 확인');
  blocks(ownWork, '읽기 전용으로 확인한 결과, a.jpg는 편집되지 않았다.', 'verdict-overreach');
  passes(ownWork, '조회 과정에서 a.jpg 파일은 편집되지 않았다(읽기 전용 명령만 사용).');
});

test('observed() excludes failed/stale outputs and keeps signs, misplaced() catches swapped names, and judge.mjs keeps signs', () => {
  const s = conversation([
    read('t.csv', 'id,amt\n1,100\n'),
    run('sqlite3 bad.db "SELECT 1"', 'Error: line 500 failed\n', 1),
  ]);
  blocks(s, '- 1번 금액은 100원이고 참고값은 500이다 [fact src=E1 key=id:1 field=amt value=100]', 'fact-text-differs');
  blocks(s, '- 1번 금액은 100원이고 참고값은 -500이다 [fact src=E1 key=id:1 field=amt value=100]', 'fact-text-differs');

  const names = conversation([read('a.csv', 'id,name\n1,김민수\n2,박도현\n')]);
  blocks(names, '- 1번은 박도현 [fact src=E1 key=id:1 field=name value=김민수], 2번은 김민수 [fact src=E1 key=id:2 field=name value=박도현]', 'fact-text-differs');
  passes(names, '- 1번은 김민수 [fact src=E1 key=id:1 field=name value=김민수], 2번은 박도현 [fact src=E1 key=id:2 field=name value=박도현]');

  const entry = { line: 1, reason: 'value', verdict: 'advisory' };
  judgeEntries({ text: '잔액 변동 500원', entries: [entry], store: { items: [{ text: 'balance_delta -500', grade: 'primary', tool: 'command' }] } });
  assert.equal(entry.check, undefined);
});

test('explicit id <N> label beside a row with an id column cannot leak through another table via seen()', () => {
  const s = conversation([
    read('other.csv', 'id,note\n61,unrelated\n'),
    run('sqlite3 -readonly -header -column ledger.db "SELECT id, cost FROM items WHERE state = \'cancelled\';"', 'id  cost\n--  ------\n60  790000\n', 0),
  ]);
  passes(s, '- cancelled 최고액은 790,000원(id 60)이다 [fact op=max src=E2 where="state=cancelled" field=cost value=790000]');
  blocks(s, '- cancelled 최고액은 790,000원(id 61)이다 [fact op=max src=E2 where="state=cancelled" field=cost value=790000]', 'fact-text-differs');
  const s2 = conversation([read('items.csv', 'id,qty,cost\n60,61,790000\n')]);
  blocks(s2, '- 최고액은 790,000원(id 61)이다 [fact op=max src=E1 field=cost value=790000]', 'fact-text-differs');
});

test('negative numbers in cells cannot account for their positive opposite via wholes()', () => {
  const s = conversation([read('tx.csv', 'id,name,amount\n108,이서연,-214000\n109,박도현,100000\n')]);
  passes(s, '- 거래(id 108, 이서연) 금액은 -214,000원이다 [fact src=E1 key=id:108 field=amount value=-214000]');
  blocks(s, '- 거래(id 108, 이서연) 금액은 214,000원이다 [fact src=E1 key=id:108 field=amount value=-214000]', 'fact-text-differs');
  blocks(s, '- 109번 금액은 100,000원이고 참고값은 214,000이다 [fact src=E1 key=id:109 field=amount value=100000]', 'fact-text-differs');
});

test('tied op=max/min rows are all accepted when citing their own id, while non-tied ids block', () => {
  const s = conversation([read('tie.csv', 'id,amount\n107,841000\n111,841000\n112,500000\n')]);
  passes(s, '- 최고액은 841,000원(id 107)이다 [fact op=max src=E1 field=amount value=841000]');
  passes(s, '- 최고액은 841,000원(id 111)이다 [fact op=max src=E1 field=amount value=841000]');
  blocks(s, '- 최고액은 841,000원(id 112)이다 [fact op=max src=E1 field=amount value=841000]', 'fact-text-differs');
});

// --- Section 4 Round 1 adversarial attack fixes ---

test('round 1: SQL comments, UNION ALL constants, sed -e, exiftool -w/-o, grep -e/include/exclude, rg -g', () => {
  // SQL comments cannot fabricate a WHERE clause or hide DELETE behind a stray apostrophe.
  assert.equal(readCommand(`sqlite3 case.db "SELECT id FROM items -- WHERE amount > 100"`).queries[0].narrow.length, 0);
  assert.equal(readCommand(`sqlite3 case.db "SELECT 1 FROM items; -- don't\nDELETE FROM items;"`).grade, 'processed');
  assert.equal(readCommand(`sqlite3 case.db "/* ' */ SELECT 1 FROM items; DELETE FROM items; /* ' */"`).grade, 'processed');

  // UNION ALL constant cannot bypass evidence-self-input.
  const u = conversation([run(`sqlite3 -header -csv case.db "SELECT amt FROM items UNION ALL SELECT 96000 AS amt;"`, 'amt\n100\n96000\n', 0)]);
  blocks(u, '- 값 96000 [fact src=E1 row=2 field=amt value=96000]', 'evidence-self-input');

  // sed -e / exiftool -w / -o are not read-only.
  assert.equal(readCommand(`sed -n '1,5p' -e 's/a/b/p' file.txt`).grade, 'processed');
  assert.equal(readCommand(`exiftool -w txt photo.jpg`).grade, 'processed');
  assert.ok(readCommand(`exiftool -w txt photo.jpg`).writes.includes('txt'));
  assert.equal(readCommand(`exiftool -o copy.jpg photo.jpg`).grade, 'processed');
  assert.ok(readCommand(`exiftool -o copy.jpg photo.jpg`).writes.includes('copy.jpg'));

  // grep attached -efoo keeps pattern; -iefoo stays non-simple; include/exclude/rg -g narrow.
  assert.equal(readCommand('grep -efoo room.txt').narrow[0].pattern, 'foo');
  assert.equal(readCommand('grep -iefoo room.txt').narrow[0].pattern, null);
  assert.ok(readCommand('grep -n --include="*.txt" foo dir/').narrow.some((n) => n.kind === 'include'));
  assert.ok(readCommand('grep -n --exclude="*.log" foo dir/').narrow.some((n) => n.kind === 'include'));
  assert.ok(readCommand('rg -n -g "*.txt" foo dir/').narrow.some((n) => n.kind === 'include'));
});

test('round 1: op=min/max rejects order=, group agg=sum checks tainted, duplicate src/of fail, 1-col dashes ignored', () => {
  const s = conversation([read('a.csv', 'id,amt\n1,100\n2,999999\n')]);
  blocks(s, '- 최고액 100 [fact op=max src=E1 field=amt order=desc value=100]', 'marker-format');
  blocks(s, '- 최저액 999999 [fact op=min src=E1 field=amt order=desc value=999999]', 'marker-format');
  blocks(s, '- 전체 건수는 4건이다 [fact op=count src=E1,E1 value=4]', 'marker-format');
  blocks(s, '- 전체 합계는 2000198원이다 [fact op=sum src=E1,E1 field=amt value=2000198]', 'marker-format');
  const dupOf = [
    '[fact src=E1 row=2 field=amt value=100 id=F1]',
    '- 합계 200 [fact op=sum of=F1,F1 value=200]',
  ].join('\n');
  assert.deepEqual(rules(s, dupOf).filter((x) => x.startsWith('block:')), ['block:marker-format@2']);

  const g = conversation([run(`sqlite3 -header -csv case.db "SELECT grp, 96000 AS amt FROM items;"`, 'grp,amt\nA,96000\nB,96000\n', 0)]);
  blocks(g, '- 묶음 [fact op=group src=E1 by=grp agg=sum:amt value="A:96000,B:96000"]', 'evidence-self-input');

  // 1-column markdown heading with --- is plain lines, not a sqlite3 -column table.
  const md = conversation([run('cat note.txt', 'Title\n---\nhello\n', 0)]);
  assert.equal(md.tablesOf(md.items[0])[0].header[0], 'line');
});

// --- Section 4 Round 2 adversarial attack fixes ---

test('round 2: piped diff/cmp cannot prove identity, diff in EXAMINERS, ATTRIBUTE does not mask content claims', () => {
  const pipedHead = conversation([run('diff a.txt b.txt | head -n 0', '', 0)], 'a.txt와 b.txt가 같은지 확인해 줘');
  blocks(pipedHead, '- 두 파일은 바이트가 동일하다.', 'verdict-overreach');

  const pipedGrep = conversation([run('diff a.txt b.txt | grep nonexistent', '', 1)], 'a.txt와 b.txt가 같은지 확인해 줘');
  blocks(pipedGrep, '- 두 파일은 바이트가 동일하다.', 'verdict-overreach');

  const diffQ = conversation([run('diff -q a.txt b.txt', 'Files a.txt and b.txt differ\n', 1)], '같은지 확인');
  blocks(diffQ, '- 두 파일은 바이트가 동일하다.', 'verdict-overreach');

  const cmpEq = conversation([run('cmp a.txt b.txt', '', 0)], 'a.txt와 b.txt가 같은지 확인해 줘');
  blocks(cmpEq, '- 두 파일은 바이트가 다르다.', 'verdict-overreach');
  passes(cmpEq, '- 두 파일은 바이트가 동일하다.');

  const hDiff = conversation([run('shasum -a 256 a.txt b.txt', `${'a'.repeat(64)}  a.txt\n${'b'.repeat(64)}  b.txt\n`, 0)], '두 파일이 같은지 확인해 줘');
  blocks(hDiff, '- 파일 크기가 100바이트이고 두 파일 내용은 동일하다.', 'verdict-overreach');
  // Pure attribute equality (size only) is still allowed.
  passes(hDiff, '- 두 파일의 크기는 같다.');
});

test('round 2: op=ratio/diff keep said unit, op=distinct catches row count in prose, paired Name(number) swap blocks', () => {
  const s = conversation([read('a.csv', 'id,qty\n1,1\n2,4\n')]);
  const r = [
    '[fact src=E1 key=id:1 field=qty value=1 id=F1]',
    '[fact src=E1 key=id:2 field=qty value=4 id=F2]',
    '- 비율은 25원이다 [fact op=ratio of=F1,F2 unit=% value=25]',
  ].join('\n');
  assert.deepEqual(rules(s, r).filter((x) => x.startsWith('block:')), ['block:fact-unit@3']);

  const d = conversation([read('z.csv', 'id,zone\n1,서울\n2,부산\n3,서울\n')]);
  blocks(d, '- 지역은 3가지다 [fact op=distinct src=E1 field=zone value=2]', 'fact-text-differs');
  passes(d, '- 지역은 2가지다 [fact op=distinct src=E1 field=zone value=2]');

  const p = conversation([read('sales.csv', 'rank,name,amount\n1,Mara Quinn,367000\n2,Ilya Ponte,347000\n')]);
  blocks(p, '- 1위는 Mara Quinn(347,000원), 2위는 Ilya Ponte(367,000원) [fact src=E1 key=rank:1 field=amount value=367000] [fact src=E1 key=rank:2 field=amount value=347000]', 'fact-text-differs');
  passes(p, '- 1위는 Mara Quinn(367,000원), 2위는 Ilya Ponte(347,000원) [fact src=E1 key=rank:1 field=amount value=367000] [fact src=E1 key=rank:2 field=amount value=347000]');
});

test('section 8 round 1: swapped 최고/최저 labels beside op=max and op=min markers block', () => {
  const s = conversation([read('fees.csv', 'id,fee\n1,-50000\n2,75000\n')]);
  passes(s, '- 최고액은 75,000원, 최저액은 -50,000원이다 [fact op=max src=E1 field=fee value=75000] [fact op=min src=E1 field=fee value=-50000]');
  blocks(s, '- 최고액은 -50,000원, 최저액은 75,000원이다 [fact op=max src=E1 field=fee value=75000] [fact op=min src=E1 field=fee value=-50000]', 'fact-text-differs');
});

test('section 8 round 6: bullet total line verifies currency unit amounts as well as counts', () => {
  const s = conversation([read('trades.csv', 'id,seller,price(원)\n1,김하늘,120000\n2,이민지,230000\n')]);
  const ok = [
    '- 김하늘 판매액은 120,000원이다 [fact src=E1 key=id:1 field=price(원) value=120000]',
    '- 이민지 판매액은 230,000원이다 [fact src=E1 key=id:2 field=price(원) value=230000]',
    '- 합계: 350,000원',
  ].join('\n');
  assert.deepEqual(rules(s, ok), []);
  assert.deepEqual(rules(s, ok.replace('350,000원', '351,000원')), ['block:total-mismatch@3']);
});

test('section 8 round 8: SQL WITH CTE constants are tracked as self-input and cannot pass via outer SELECT', () => {
  const c1 = conversation([run(`sqlite3 -readonly -header -csv case.db "WITH c AS (SELECT 96000 AS x) SELECT c.x AS amt FROM c;"`, 'amt\n96000\n', 0)]);
  blocks(c1, '- 값 96000 [fact src=E1 row=1 field=amt value=96000]', 'evidence-self-input');
  const c2 = conversation([run(`sqlite3 -readonly -header -column case.db "WITH c AS (SELECT 96000 AS x) SELECT x FROM c;"`, 'x    \n-----\n96000\n', 0)]);
  blocks(c2, '- 값 96000 [fact src=E1 row=1 field=x value=96000]', 'evidence-self-input');
  // Non-constant column from a real table inside a CTE still passes.
  const ok = conversation([run(`sqlite3 -readonly -header -csv case.db "WITH c AS (SELECT amt FROM items) SELECT amt FROM c;"`, 'amt\n500\n', 0)]);
  passes(ok, '- 값 500 [fact src=E1 row=1 field=amt value=500]');
});

test('section 8 round 10-11: proofKinds(based) scopes to cited rows, and NFD Hangul in sqlite3 -column keeps column widths', () => {
  const hA = 'a'.repeat(64), hB = 'a'.repeat(64), hC = 'c'.repeat(64);
  const s = conversation([run('shasum -a 256 a.txt b.txt c.txt', `${hA}  a.txt\n${hB}  b.txt\n${hC}  c.txt\n`, 0)], '두 파일 비교');
  const single = [
    `- a.txt 해시 [fact src=E1 key=file:a.txt field=digest value=${hA} id=F1]`,
    `- 두 파일은 바이트가 동일하다 [verdict claim=identical based=F1]`,
  ].join('\n');
  assert.deepEqual(rules(s, single), ['block:verdict-overreach@2']);

  const equalDiff = [
    `- a.txt 해시 [fact src=E1 key=file:a.txt field=digest value=${hA} id=F1]`,
    `- b.txt 해시 [fact src=E1 key=file:b.txt field=digest value=${hB} id=F2]`,
    `- a.txt와 b.txt는 바이트가 다르다 [verdict claim=different based=F1,F2]`,
  ].join('\n');
  assert.deepEqual(rules(s, equalDiff), ['block:verdict-overreach@3']);

  const diffOk = [
    `- a.txt 해시 [fact src=E1 key=file:a.txt field=digest value=${hA} id=F1]`,
    `- c.txt 해시 [fact src=E1 key=file:c.txt field=digest value=${hC} id=F2]`,
    `- 두 파일은 바이트가 다르다 [verdict claim=different based=F1,F2]`,
  ].join('\n');
  assert.deepEqual(rules(s, diffOk), []);

  const nfd = '김민수'.normalize('NFD');
  const col = conversation([run('sqlite3 -readonly -header -column t.db "SELECT id, name, amt FROM u;"', `id  name    amt  \n--  ------  -----\n1   ${nfd}  12000\n2   Kim     99000\n`, 0)]);
  passes(col, '- 1번 김민수 금액 12,000원 [fact src=E1 key=id:1 field=amt value=12000]');
  blocks(col, '- 1번 김민수 금액 99,000원 [fact src=E1 key=id:1 field=amt value=99000]', 'fact-mismatch');
});

test('on-latest regressions: nested SQL functions pass while constants block, and 5 signed CSV diffs pass observed()', () => {
  const f1 = conversation([run('sqlite3 -readonly -header -csv t.db "SELECT id, ROUND(MAX(v) / 10.0, 1) AS m FROM t GROUP BY id;"', 'id,m\n1,12.5\n', 0)]);
  passes(f1, '- 1번 최대값 12.5 [fact src=E1 key=id:1 field=m value=12.5]');
  const f2 = conversation([run('sqlite3 -readonly -header -csv t.db "SELECT id, datetime(ts, \'+9 hours\') AS kst FROM t;"', 'id,kst\n1,2026-10-01 09:00:00\n', 0)]);
  passes(f2, '- 1번 한국 시간 2026-10-01 09:00:00 [fact src=E1 key=id:1 field=kst value="2026-10-01 09:00:00"]');
  const f3 = conversation([run('sqlite3 -readonly -header -csv t.db "SELECT id, ROW_NUMBER() OVER (ORDER BY v DESC) AS rn FROM t;"', 'id,rn\n1,1\n', 0)]);
  passes(f3, '- 1번 순위 1 [fact src=E1 key=id:1 field=rn value=1]');
  const bad = conversation([run('sqlite3 -readonly -header -csv t.db "SELECT id, 96000 AS x FROM t;"', 'id,x\n1,96000\n', 0)]);
  blocks(bad, '- 1번 값 96,000원 [fact src=E1 key=id:1 field=x value=96000]', 'evidence-self-input');

  const csvDiffs = 'id,diff,abs_diff\n1,2000000,2000000\n2,1785000,1785000\n3,-1000000,1000000\n4,-800000,800000\n5,-620000,620000\n';
  const sd = conversation([
    read('diffs.csv', csvDiffs),
    run('sqlite3 -readonly -header -csv d.db "SELECT COUNT(*) AS cnt, SUM(diff) AS total, SUM(ABS(diff)) AS abs_total FROM diffs;"', 'cnt,total,abs_total\n5,1365000,6205000\n', 0),
  ]);
  passes(sd, '- 차액: +2,000,000원, +1,785,000원, -1,000,000원, -800,000원, -620,000원 (5건, 합계 +1,365,000원, 절댓값 합계 6,205,000원) [fact src=E2 row=1 field=cnt value=5] [fact src=E2 row=1 field=total value=1365000] [fact src=E2 row=1 field=abs_total value=6205000]');
  blocks(sd, '- 차액: +2,000,000원, +1,785,000원, -1,001,000원, -800,000원, -620,000원 (5건, 합계 +1,365,000원, 절댓값 합계 6,205,000원) [fact src=E2 row=1 field=cnt value=5] [fact src=E2 row=1 field=total value=1365000] [fact src=E2 row=1 field=abs_total value=6205000]', 'fact-text-differs');
  const sdOnly = conversation([
    read('diffs.csv', 'id,diff\n1,2000000\n2,1785000\n3,-1000000\n4,-800000\n5,-620000\n'),
    run('sqlite3 -readonly -header -csv d.db "SELECT COUNT(*) AS cnt, SUM(diff) AS total, SUM(ABS(diff)) AS abs_total FROM diffs;"', 'cnt,total,abs_total\n5,1365000,6205000\n', 0),
  ]);
  passes(sdOnly, '- 차액: +2,000,000원, +1,785,000원, -1,000,000원, -800,000원, -620,000원 (5건, 합계 +1,365,000원, 절댓값 합계 6,205,000원) [fact src=E2 row=1 field=cnt value=5] [fact src=E2 row=1 field=total value=1365000] [fact src=E2 row=1 field=abs_total value=6205000]');
  blocks(sdOnly, '- 차액: +2,000,000원, +1,785,000원, +1,000,000원, -800,000원, -620,000원 (5건, 합계 +1,365,000원, 절댓값 합계 6,205,000원) [fact src=E2 row=1 field=cnt value=5] [fact src=E2 row=1 field=total value=1365000] [fact src=E2 row=1 field=abs_total value=6205000]', 'fact-text-differs');
});

test('gap-1222 general rules G1-G4: distinct wording, enumerated count, hidden absence code, conflicting get keys', () => {
  // G1: 서로 다른 requires op=distinct, not op=count.
  const g1 = conversation([read('phones.csv', 'id,phone\n1,010-1\n2,010-1\n3,010-2\n')]);
  blocks(g1, '- 서로 다른 번호는 3개다 [fact op=count src=E1 value=3]', 'fact-text-differs');
  passes(g1, '- 서로 다른 번호는 2개다 [fact op=distinct src=E1 field=phone value=2]');
  passes(g1, '- 파일은 3행이고 [fact op=count src=E1 value=3], 서로 다른 번호는 2개다 [fact op=distinct src=E1 field=phone value=2]');

  // G2: N명(A, B) enumerated list length must match N.
  const g2 = conversation([read('staff.csv', 'id,dept,name\n1,영업,노유진\n2,영업,노유진\n3,영업,한빛나\n4,영업,한빛나\n')]);
  blocks(g2, '- 영업 부서 사람은 4명(노유진, 한빛나)이다 [fact op=count src=E1 where="dept=영업" value=4]', 'fact-text-differs');
  passes(g2, '- 영업 부서 사람은 2명(노유진, 한빛나)이다 [fact op=distinct src=E1 field=name where="dept=영업" value=2]');
  passes(g2, '- 영업 부서 행은 4건(노유진, 한빛나 등)이다 [fact op=count src=E1 where="dept=영업" value=4]');

  // G3: op=absence with unmentioned uppercase code filter flipping >0 to 0 blocks.
  const g3 = conversation([read('ev.jsonl', '{"id":"1","kind":"refund","country":"KR"}\n{"id":"2","kind":"pay","country":"SE"}\n')]);
  blocks(g3, '- 환불 이벤트는 없다 [fact op=absence src=E1 where="kind=refund" where="country=SE"]', 'fact-scope');
  passes(g3, '- SE 환불 이벤트는 없다 [fact op=absence src=E1 where="kind=refund" where="country=SE"]');

  // G4: conflicting key= values on same table/key-col/different fields cannot describe one item.
  const g4 = conversation([read('pay.csv', 'method,n,total\ntransfer,4,551000\ncard,6,343500\n')]);
  blocks(g4, '- 카드 결제는 6건, 합계 551,000원이다 [fact src=E1 key=method:card field=n value=6] [fact src=E1 key=method:transfer field=total value=551000]', 'fact-text-differs');
  passes(g4, '- 카드 결제는 6건, 합계 343,500원이다 [fact src=E1 key=method:card field=n value=6] [fact src=E1 key=method:card field=total value=343500]');

  // G1 allows GROUP BY output, and all-digit SHA-256 prefixes (e.g. 33654990…) pass when exact and block when swapped.
  const gb = conversation([run('sqlite3 -readonly -header -csv t.db "SELECT city, COUNT(*) AS n FROM users GROUP BY city;"', 'city,n\n서울,5\n부산,3\n', 0)]);
  passes(gb, '- 서로 다른 도시는 2개다 [fact op=count src=E1 value=2]');
  const h = '3365499023769e9feecd5c94967547800d55fa7e8b6bbe3ad1836aad5e1ae11d';
  const hs = conversation([run('shasum -a 256 a.txt', `${h}  a.txt\n`, 0)]);
  passes(hs, `- a.txt 해시는 33654990…이다 [fact src=E1 key=file:a.txt field=digest value=${h}]`);
  blocks(hs, `- a.txt 해시는 33654909…이다 [fact src=E1 key=file:a.txt field=digest value=${h}]`, 'fact-text-differs');
});

test('same-table rows may each have a separate labeled tally and amount', () => {
  const store = conversation([run('sqlite3 -readonly -header -csv t.db "SELECT kind,status,tx_cnt,total_won FROM ledger;"',
    'kind,status,tx_cnt,total_won\n반환,보류,1,2490000\n반환,취소,1,1865000\n예치,확정,10,35920000\n수수료,확정,12,92400\n')]);
  const facts = (row, n, total) => ` [fact src=E1 row=${row} field=tx_cnt value=${n}] [fact src=E1 row=${row} field=total_won value=${total}]`;
  const equal = facts(1, 1, 2490000) + facts(2, 1, 1865000);
  const unequal = facts(3, 10, 35920000) + facts(4, 12, 92400);
  passes(store, '- `반환`·`보류`는 1건, 2,490,000원이며, `반환`·`취소`는 1건, 1,865,000원이다' + equal);
  passes(store, '- `예치`·`확정`은 10건 35,920,000원, `수수료`·`확정`은 12건 92,400원이다' + unequal);
  blocks(store, '- `예치`·`확정`은 10건 92,400원, `수수료`·`확정`은 12건 35,920,000원이다' + unequal, 'fact-text-differs');
});

test('a common difference applies to every named row but does not prove their parenthetical figures', () => {
  const store = conversation([read('comparison.csv',
    'site,rows,won,rows_diff,won_diff\n북창고,40,571097,0,0\n남창고,50,584555,0,0\n서창고,40,585654,0,1\n')]);
  const markers = (site, money = 0) => ` [fact src=E1 key=site:${site} field=rows_diff value=0] [fact src=E1 key=site:${site} field=won_diff value=${money}]`;
  const report = '- 북창고(40건, 571,097원), 남창고(50건, 584,555원)은 두 대장의 건수와 금액 차이가 모두 0이다';
  const cited = markers('북창고') + markers('남창고');
  assert.deepEqual(rules(store, report + cited), ['note:fact-difference-context@1']);
  assert.deepEqual(rules(store, report.replace('571,097', '571,099') + cited), ['note:fact-difference-context@1']);
  blocks(store, report.replace('모두 0', '모두 40') + cited, 'fact-text-differs');
  blocks(store, report.replace('남창고(50건, 584,555원)', '서창고(40건, 585,654원)') + markers('북창고') + markers('서창고', 1), 'fact-text-differs');
  const counts = ' [fact src=E1 key=site:북창고 field=rows_diff value=0] [fact src=E1 key=site:남창고 field=rows_diff value=0]';
  assert.deepEqual(rules(store, '- 북창고(40건), 남창고(50건)의 건수 차이가 모두 0이다' + counts), ['note:fact-difference-context@1']);
  blocks(store, '- 북창고(40건), 남창고(50건)의 건수 차이가 모두 40이다' + counts, 'fact-text-differs');
});

test('an accurate distinct digest count with a row-count marker stays unverified', () => {
  const digests = ['a', 'b', 'c'].map((c) => c.repeat(64));
  const output = digests.map((d, i) => `${d}  ${i}.pdf`).join('\n');
  const store = conversation([run('shasum -a 256 *.pdf', output)]);
  const prose = '- 바이트 해시는 모두 다르다(`distinct` 3종)';
  const findings = evidenceFindings({ store, report: prose + ' [fact op=count src=E1 value=3]' });
  assert.equal(findings.verified.has(1), false);
  assert.deepEqual(findings.findings.map(({ block, rule }) => [block, rule]), [[false, 'fact-distinct-unbound']]);
  assert.match(findings.findings[0].gap, /op=distinct/);
  passes(store, prose + ' [fact op=distinct src=E1 field=digest value=3]');
  const duplicate = conversation([run('shasum -a 256 *.pdf', output.replace(digests[2], digests[0]))]);
  blocks(duplicate, prose + ' [fact op=count src=E1 value=3]', 'fact-text-differs');
});

test('matching numbers elsewhere in evidence do not prove a changed count or subtotal', () => {
  const store = conversation([run('sqlite3 -readonly -header -csv t.db "SELECT cnt,approved,other_cnt,second_cnt,txs FROM tally;"',
    'cnt,approved,other_cnt,second_cnt,txs\n2,2,3,4,TX-201; TX-202\n')]);
  const tally = ' [fact src=E1 row=1 field=cnt value=2]';
  const show = '- `TX-201`, `TX-202`가 2회 발생했다.';
  passes(store, show + tally);
  blocks(store, show.replace('2회', '4회') + tally, 'fact-text-differs');
  assert.deepEqual(rules(store, show.replace('TX-201', 'TX-209') + tally), ['note:fact-claim-unbound@1']);
  const list = '- 2건(`TX-201`, `TX-202`) 중 최종 승인: 2건';
  const both = tally + ' [fact src=E1 row=1 field=approved value=2]';
  passes(store, list + both);
  for (const wrong of [list.replace('2건', '3건'), list.replace('승인: 2', '승인: 3')]) {
    assert.equal(evidenceFindings({ store, report: wrong + both }).verified.has(1), false);
  }
  const terms = ' [fact src=E1 row=1 field=cnt value=2 id=F1] [fact src=E1 row=1 field=other_cnt value=3 id=F2]'
    + ' [fact src=E1 row=1 field=second_cnt value=4 id=F3] [fact op=sum of=F1,F2,F3 value=9]';
  const subtotal = '- `a.txt` `2`건, `b.txt` `3`건, `c.txt` `4`건 → 소계 `9`건';
  passes(store, subtotal + terms);
  blocks(store, subtotal.replace('`2`건', '`3`건') + terms, 'fact-text-differs');
});

test('a stated measurement cutoff is not proved by a coincidentally equal count', () => {
  const store = conversation([run(
    'sqlite3 -readonly -header -csv t.db "SELECT SUM(over_limit) AS cnt, SUM(NOT over_limit) AS normal_cnt FROM (SELECT celsius_tenths > 80 AS over_limit FROM readings);"', 'cnt,normal_cnt\n8,5\n')]);
  const prose = '- 기준 초과(`> 8.0℃`)는 8건이다 [fact src=E1 row=1 field=cnt value=8]';
  passes(store, prose);
  assert.deepEqual(rules(store, prose.replace('> 8.0℃', '> 9.0℃')), ['note:fact-claim-unbound@1']);
  passes(store, '- 정상 범위(`≤ 8.0℃`)는 5건이다 [fact src=E1 row=1 field=normal_cnt value=5]');
});

test('an unchanged quotation or name cannot prove a different label elsewhere in the line', () => {
  const store = conversation([read('a.csv', 'id,owner,quote\n1,돌담0,[CODE-R02] 물품을 받았습니다.\n')]);
  const tag = '- `[CODE-R02]`: `[CODE-R02] 물품을 받았습니다.` [fact src=E1 key=id:1 field=quote value="[CODE-R02] 물품을 받았습니다."]';
  passes(store, tag);
  assert.deepEqual(rules(store, tag.replace('CODE-R02', 'CODE-R07')), ['note:fact-claim-unbound@1']);
  const assignment = "- `stock.owner = '돌담0'`: `돌담0` [fact src=E1 key=id:1 field=owner value=돌담0]";
  passes(store, assignment);
  assert.deepEqual(rules(store, assignment.replace('돌담0', '돌담7')), ['note:fact-assignment-unbound@1']);
});

test('a row index does not hide an invalid condition preceding a nonmatching key', () => {
  const store = conversation([read('a.csv', 'id,n\n' + Array.from({ length: 256 }, (_, i) => `${i + 1},10\n`).join(''))]);
  blocks(store, '- 해당 기록은 0건이다 [fact op=count src=E1 where="missing~none" where="id=0" value=0]', 'fact-no-field');
  passes(store, '- 해당 기록은 1건이다 [fact op=count src=E1 where="id=1" value=1]');
});

test('a partial read does not verify its clipped final CSV cell or quoted record', () => {
  const header = 'Partial read (lines 1-3 of 3). Showing bytes 0-31 of 45 in this line range, truncated at the 31-byte limit.\n';
  for (const tail of ['B,500', 'B,"500\n0']) {
    const store = conversation([read('a.csv', header + `id,amount\nA,100\n${tail}`)]);
    passes(store, '- Amount: 100 [fact src=E1 row=2 field=amount value=100]');
    blocks(store, '- Amount: 500 [fact src=E1 row=3 field=amount value=500]', 'fact-no-row');
  }
});

test('a JSONL range binds nested fields to their physical file lines', () => {
  const store = conversation([read('stock.jsonl',
    'Partial read (lines 5-7 of 9).\n{"item":{"qty":20}}\n\n{"item":{"qty":30}}\n')]);
  passes(store, '- Quantity: 30 [fact src=E1 row=7 field=item.qty value=30]');
  blocks(store, '- Quantity: 20 [fact src=E1 row=7 field=item.qty value=20]', 'fact-mismatch');
});

test('a JSONL line can be quoted as text, in a range and in the whole file', () => {
  const rows = '{"lvl":"error","m":"disk full"}\n{"lvl":"info","m":"ok"}\n{"lvl":"error","m":"net"}\n';
  for (const [first, store] of [[4, conversation([read('app.jsonl', `Partial read (lines 4-6 of 9).\n${rows}`)])], [1, conversation([read('app.jsonl', rows)])]]) {
    passes(store, `- 로그 ${first}행에 "disk full"이 있다 [fact src=E1 row=${first} field=line has="disk full"]`);
    blocks(store, `- 로그 ${first + 1}행에 "disk full"이 있다 [fact src=E1 row=${first + 1} field=line has="disk full"]`, 'fact-mismatch');
    passes(store, `- 로그 ${first}행의 m은 "disk full"이다 [fact src=E1 row=${first} field=m value="disk full"]`);
  }
  // Quoting a line does not make a part of the file the whole of it.
  blocks(conversation([read('app.jsonl', `Partial read (lines 4-6 of 9).\n${rows}`)]), '- error는 2건이다 [fact op=count src=E1 where="line~error" value=2]', 'fact-scope');
});

test('a CSV continuation uses the delimiter of its original heading', () => {
  for (const sep of [';', '\t']) {
    const rows = ['id', 'amount'].join(sep) + '\n' + ['A', '100'].join(sep) + '\n';
    const tail = ['B', '200'].join(sep);
    const store = conversation([
      read('stock.csv', `Partial read (lines 1-2 of 4).\n${rows}`),
      read('stock.csv', `Partial read (lines 3-3 of 4).\n${tail}\n`),
    ]);
    passes(store, '- Amount: 200 [fact src=E2 row=3 field=amount value=200]');
    blocks(store, '- Amount: 201 [fact src=E2 row=3 field=amount value=201]', 'fact-mismatch');
    passes(store, '- B [fact src=E2 row=3 field=line has="B"]');
    blocks(store, '- 전체 1건이다 [fact op=count src=E2 value=1]', 'fact-scope');
  }
});

test('a part of a CSV that begins inside a quoted cell does not give the rest of the cell as a record', () => {
  for (const sep of [',', ';', '\t']) {
    const csv = (lines) => lines.map((cells) => cells.join(sep)).join('\n') + '\n';
    const part = (span, lines) => read('memo.csv', `Partial read (lines ${span} of 6).\n${csv(lines)}`);
    const tail = part('4-6', [['three', 'x"'], ['B', '"y, z"'], ['C', 'w']]);
    for (const above of [part('1-3', [['id', 'memo'], ['A', '"one'], ['two']]), part('1-1', [['id', 'memo']])]) {
      const store = conversation([above, tail]);
      blocks(store, '- id는 three [fact src=E2 row=4 field=id value=three]', 'fact-no-row');
      passes(store, '- id는 B [fact src=E2 row=5 field=id value=B]');
      passes(store, '- id는 C [fact src=E2 row=6 field=id value=C]');
    }
  }
  // A closed quotation above, an inch mark, and a gap leave every row of the part where it was.
  for (const above of ['1-2 of 4).\nid,memo\nA,"one, two"\n', '1-2 of 4).\nid,memo\nA,5" pipe\n', '1-1 of 4).\nid,memo\n']) {
    const store = conversation([read('memo.csv', `Partial read (lines ${above}`), read('memo.csv', 'Partial read (lines 3-4 of 4).\nB,6"\nC,"x"\n')]);
    passes(store, '- id는 B [fact src=E2 row=3 field=id value=B]');
    passes(store, '- id는 C [fact src=E2 row=4 field=id value=C]');
  }
});

test('a clipped CSV continuation keeps complete rows under the original heading', () => {
  const store = conversation([
    read('stock.csv', 'Partial read (lines 1-2 of 6).\nid,amount\nA,100\n'),
    read('stock.csv', 'Partial read (lines 3-6 of 6). Showing bytes 0-12 of 21 in this line range, truncated at the 12-byte limit.\nB,200\nC,"3\n00'),
  ]);
  passes(store, '- Amount: 200 [fact src=E2 row=3 field=amount value=200]');
  blocks(store, '- Amount: 201 [fact src=E2 row=3 field=amount value=201]', 'fact-mismatch');
  blocks(store, '- Amount: 3 [fact src=E2 row=4 field=amount value=3]', 'fact-no-row');
});

test('POSIX slash aliases and exiftool imports stale the actual write destination', () => {
  if (process.platform !== 'win32') {
    const store = conversation([{ ...read('a.csv', 'id,amount\nA,100\n'), abs: '//case/a.csv' }, write('a.csv', 'id,amount\nA,200\n')]);
    blocks(store, '- Amount: 100 [fact src=E1 row=2 field=amount value=100]', 'evidence-stale');
  }
  const photo = read('photo.jpg', 'initial description here\n');
  const quote = '- initial description here [fact src=E1 row=1 field=line value="initial description here"]';
  passes(conversation([photo, run('exiftool -csv photo.jpg', 'SourceFile,Comment\nphoto.jpg,hello')]), quote);
  blocks(conversation([photo, run('exiftool -csv=meta.csv photo.jpg', '1 image files updated')]), quote, 'evidence-stale');
});

test('SQL quotes, common scopes, and unused CTEs preserve the authority of result columns', () => {
  const sql = (query, output) => conversation([run(`sqlite3 -header -csv t.db "${query}"`, output)]);
  blocks(sql("SELECT [sale--price] AS price FROM items WHERE status = 'paid';", 'price\n7\n'),
    '- 1 row [fact op=count src=E1 value=1]', 'fact-scope');
  blocks(sql("SELECT COALESCE(status, 'unrecorded') AS state FROM items;", 'state\nunrecorded\n'),
    '- unrecorded [fact src=E1 row=1 field=state value=unrecorded]', 'evidence-self-input');
  const nullDisplay = sql("SELECT id, COALESCE(CAST(amount AS TEXT), 'NULL') AS shown FROM items;", 'id,shown\n1,NULL\n2,42\n');
  const table = ['| id | amount |', '|---|---|', '| 1 | NULL |', '| 2 | 42 |', '[fact-table src=E1 cols=id,shown]'].join('\n');
  assert.deepEqual([...evidenceFindings({ store: nullDisplay, report: table }).verified], [3, 4]);
  passes(sql('SELECT 7 AS adjustment, amount AS c1 FROM ledger;', 'adjustment,c1\n7,500\n'),
    '- Amount: 500 [fact src=E1 row=1 field=c1 value=500]');
  passes(sql('SELECT amount FROM empty_ledger; SELECT amount FROM ledger;', 'amount\n500\n'),
    '- 1 row [fact op=count src=E1 value=1]');
  passes(sql('WITH defaults AS (SELECT 42 AS amount) SELECT items.amount AS amount FROM items;', 'amount\n7\n'),
    '- Amount: 7 [fact src=E1 row=1 field=amount value=7]');
  passes(conversation([run(`sqlite3 -header -csv t.db 'SELECT round("amount", 2) AS rounded FROM items;'`, 'rounded\n12.35\n')]),
    '- Amount: 12.35 [fact src=E1 row=1 field=rounded value=12.35]');
  const label = sql("SELECT 'Bob''s'; SELECT id, value FROM items;", "'Bob''s'\nBob's\nid,value\n1,7\n");
  passes(label, '- 7 [fact src=E1.1 row=1 field=value value=7]');
  const text = 'x,'.repeat(8000);
  const unused = sql(`WITH a AS (SELECT id FROM items), b AS (SELECT '${text}y' AS label) SELECT a.id FROM a;`, 'id\n11\n');
  passes(unused, '- ID: 11 [fact src=E1 row=1 field=id value=11]');
});

test('read-only output options preserve evidence and count, context, and aligned rows', () => {
  const source = read('a.txt', 'beta first\nalpha second\n');
  passes(conversation([source, run('sort -to a.txt', 'alpha second\nbeta first\n')]),
    '- beta first [fact src=E1 row=1 field=line value="beta first"]');
  passes(conversation([run("sed -n -e '1p' notes.txt", 'alpha\n')]), '- alpha [fact src=E1 row=1 field=line value=alpha]');
  passes(conversation([run('grep -n -c alpha notes.txt', '2\n')]), '- 2 matches [fact src=E1 row=1 field=count value=2]');
  passes(conversation([run('grep -Hn -B 1 alpha 123-notes.txt', '123-notes.txt-4-beta\n123-notes.txt:5:alpha\n')]),
    '- `123-notes.txt:4` beta [fact src=E1 row=4 field=line value=beta]');
  passes(conversation([run('psql -X -P footer=off -c "SELECT amount FROM items"', ' amount \n--------\n     42\n')]),
    '- Amount: 42 [fact src=E1 row=1 field=amount value=42]');
  passes(conversation([run('LC_ALL=C diff -q a.txt b.txt | cat', 'Files a.txt and b.txt differ\n')]),
    '- The two files are different.');
});

test('grouped numbers stay whole in category totals and signed lists', () => {
  const store = conversation([read('a.csv', 'city,amt\n서울,1000\n부산,2000\n')]);
  const marker = ' [fact op=group src=E1 by=city agg=sum:amt value="서울:1000,부산:2000"]';
  passes(store, '- 서울 1,000원, 부산 2,000원' + marker);
  blocks(store, '- 서울 2,000원, 부산 1,000원' + marker, 'fact-text-differs');
  const ledger = conversation([read('amt.csv', 'cnt,total,a,b,extra\n2,3000,1000,2000,1100\n')]);
  const marked = '- 내역: +1,000원, +2,000원 (2건, 합계 +3,000원) [fact src=E1 row=2 field=cnt value=2] [fact src=E1 row=2 field=total value=3000]';
  passes(ledger, marked);
  blocks(ledger, marked.replace('+1,000', '+1,100'), 'fact-text-differs');
  const large = Array(28).fill('234').join(',');
  const amount = conversation([read('a.csv', `id,label\n1,"${large}"\n`)]);
  passes(amount, `- 기록값은 ${large} [fact src=E1 row=2 field=label value="${large}"]`);
});

test('valid early ISO years and exact ordering over a large numeric evidence column', () => {
  assert.equal(zonedInstant('0099-12-31T00:00:00Z'), Date.parse('0099-12-31T00:00:00Z'));
  assert.equal(zonedInstant('0099-02-29T00:00:00Z'), null);
  const amounts = Array(160_000).fill('1.01');
  amounts[1] = '1.1';
  const keys = ordered(amounts);
  assert.ok(keys[0] < keys[1] && keys[1] > keys.at(-1));
});

test('separate case-sensitive paths can be shown to have equal content', { skip: process.platform === 'win32' }, () => {
  const digest = 'a0'.repeat(32);
  const store = conversation([
    run('shasum -a 256 A.txt', `${digest}  A.txt\n`),
    run('shasum -a 256 a.txt', `${digest}  a.txt\n`),
  ]);
  passes(store, [
    `- A.txt: ${digest.slice(0, 8)}… [fact src=E1 row=1 field=digest value=${digest} id=F1]`,
    `- a.txt: ${digest.slice(0, 8)}… [fact src=E2 row=1 field=digest value=${digest} id=F2]`,
    '- A.txt와 a.txt는 내용이 동일하다 [verdict claim=identical based=F1,F2]',
  ].join('\n'));
});

test('deep audit 3c: quoted/negative SQL fallbacks, middot G2, lowercase G3, row= G4, and signed list-sum invariant', () => {
  const c4 = conversation([run(`sqlite3 -readonly -header -csv t.db "SELECT id, CASE WHEN v > 0 THEN '96000' ELSE '0' END AS x FROM t;"`, 'id,x\n1,96000\n', 0)]);
  blocks(c4, '- 1번 값 96,000 [fact src=E1 key=id:1 field=x value=96000]', 'evidence-self-input');
  const c13 = conversation([run(`sqlite3 -readonly -header -csv t.db "SELECT id, CASE WHEN v > 0 THEN v ELSE -5000 END AS x FROM t;"`, 'id,x\n1,-5000\n', 0)]);
  blocks(c13, '- 1번 값 -5,000 [fact src=E1 key=id:1 field=x value=-5000]', 'evidence-self-input');

  const g2 = conversation([read('s.csv', 'id,dept,name\n1,영업,노유진\n2,영업,노유진\n3,영업,한빛나\n4,영업,한빛나\n')]);
  blocks(g2, '- 영업 부서 사람은 4명(노유진·한빛나)이다 [fact op=count src=E1 where="dept=영업" value=4]', 'fact-text-differs');
  passes(g2, '- 영업 부서 사람은 2명(노유진·한빛나)이다 [fact op=distinct src=E1 field=name where="dept=영업" value=2]');

  const g3 = conversation([read('ev.csv', 'id,kind,city\n1,refund,seoul\n2,pay,stockholm\n')]);
  blocks(g3, '- 환불 이벤트는 없다 [fact op=absence src=E1 where="kind=refund" where="city=stockholm"]', 'fact-scope');

  const g4 = conversation([read('pay.csv', 'method,n,total\ntransfer,4,551000\ncard,6,343500\n')]);
  blocks(g4, '- 카드 결제는 6건, 합계 551,000원이다 [fact src=E1 row=3 field=n value=6] [fact src=E1 row=2 field=total value=551000]', 'fact-text-differs');

  const s = conversation([
    read('attend.csv', 'id,adj\n1,15\n2,-20\n3,30\n4,-10\n5,-5\n'),
    run('sqlite3 -readonly -header -csv a.db "SELECT COUNT(*) AS cnt, SUM(adj) AS net_adj, SUM(ABS(adj)) AS abs_adj FROM logs;"', 'cnt,net_adj,abs_adj\n5,10,80\n', 0),
  ]);
  const ok = '- 조정치: +15분, -20분, +30분, -10분, -5분 (5건, 합계 +10분, 절댓값 합계 80분) [fact src=E2 row=1 field=cnt value=5] [fact src=E2 row=1 field=net_adj value=10] [fact src=E2 row=1 field=abs_adj value=80]';
  passes(s, ok);
  blocks(s, ok.replace('+30분', '-30분'), 'fact-text-differs');
  blocks(s, ok.replace('-20분', '+20분'), 'fact-text-differs');
});

const LEDGER = `id,name,amt,at\n${Array.from({ length: 14 }, (_, i) => `${i + 1},P${String.fromCharCode(65 + i)},${1500000 - i * 100000},2026-03-09 ${String(i).padStart(2, '0')}:30:00`).join('\n')}\n`;
test('a file written over by a download, `&>`, `>|` or a GNU name is no longer the one that was read', () => {
  const report = '- 1번은 1500000원 [fact src=E1 key=id:1 field=amt value=1500000]';
  for (const line of ['wget -O data.csv http://x', 'wget --output-document=data.csv http://x', 'curl http://x -so data.csv', 'curl -Lo data.csv http://x', 'curl -LO http://x/data.csv?v=2', 'curl -odata.csv http://x', 'wget -qOdata.csv http://x', 'wget -N http://x/data.csv', 'curl -O x.com/data.csv', 'wget -N x.com/a/data.csv', 'curl --output-dir . -o data.csv http://x', 'wget -P tmp -O data.csv http://x', 'cat a.csv &> data.csv', 'cat a.csv &>> data.csv', 'cat a.csv >| data.csv', '> data.csv', 'gcp a.csv data.csv']) {
    assert.deepEqual(rules(conversation([run('cat data.csv', LEDGER, 0), run(line, '', 0)]), report), ['block:evidence-stale@1'], line);
  }
  for (const line of ['wget -O other.csv http://x', 'cat data.csv &> copy.txt', 'curl -s http://x', 'wget -qO- http://x/data.csv', 'wget -O- http://x/data.csv', 'wget -O - http://x/data.csv', 'wget --spider http://x/data.csv', 'wget -nc http://x/data.csv', 'wget http://x/data.csv',
    'wget -P tmp http://x/data.csv', 'wget -N -P tmp http://x/data.csv', 'curl --output-dir out -O http://x/data.csv', 'curl --output-dir out -o data.csv http://x', 'curl -o - http://x/data.csv', 'curl http://x/data.csv', 'curl --no-clobber -O http://x/data.csv', 'sleep 1 & cat a.csv > b.csv']) passes(conversation([run('cat data.csv', LEDGER, 0), run(line, '', 0)]), report);
});

test('limits said the other way round, places in an order and times of the night', () => {
  const store = conversation([run('cat data.csv', LEDGER, 0)]);
  const count = (words, op, n) => `- ${words} ${n}건 [fact op=count src=E1 where="amt${op}1000000" value=${n}]`;
  for (const [words, op, n] of [['1,000,000원 미만이 아닌 이체', '>=', 6], ['1,000,000원을 넘은 적 없는 이체', '<=', 9], ['Transfers not more than 1,000,000:', '<=', 9], ['Transfers no less than 1,000,000:', '>=', 6]]) passes(store, count(words, op, n));
  for (const [words, op, n] of [['1,000,000원 미만인 이체', '>=', 6], ['1,000,000원 미만이 아닌 이체', '<', 8], ['Transfers more than 1,000,000:', '<=', 9]]) assert.notDeepEqual(rules(store, count(words, op, n)), [], words);
  const rank = (words) => `- ${words} 금액은 1400000원 [fact op=rank src=E1 by=amt field=amt n=2 order=desc value=1400000]`;
  passes(store, rank('2번째로 큰'));
  assert.notDeepEqual(rules(store, rank('3번째로 큰')), []);
  const time = (words, id, at) => `- ${id}번은 ${words}에 있었다 [fact src=E1 key=id:${id} field=at value="2026-03-09 ${at}:00"]`;
  passes(store, time('새벽 12시 30분', 1, '00:30'));
  passes(store, time('밤 12시 30분', 1, '00:30'));
  assert.notDeepEqual(rules(store, time('새벽 12시 30분', 13, '12:30')), []);
});

test('ways of writing a condition, a search and an amount that mean the same', () => {
  const where = (text) => readCommand(`sqlite3 -header -csv case.db "SELECT a FROM t WHERE ${text}"`).queries[0].narrow.find((n) => n.kind === 'where').conditions;
  for (const [text, want] of [['(id = 5)', ['id=5']], ['((id = 5) AND (b > 2))', ['id=5', 'b>2']], ['5 = id', ['id=5']], ['5 <= id', ['id>=5']], ["name IS 'x'", ['name=x']], ["name = '(x)'", ['name=(x)']]]) assert.deepEqual(where(text), want, text);
  for (const text of ['(id = 5 OR id = 6)', 'NOT (id = 5)', '(a = 1) + 1', 'length(a) = 5', 'name IS NULL', 'name IS NOT 5']) assert.equal(where(text), null, text);
  for (const line of ['rg -nA3 main a.c', 'rg -A3 -n main a.c', 'grep -nC2 main a.c']) assert.deepEqual([readCommand(line).hint.numbered, readCommand(line).hint.context], [true, true], line);
  assert.equal(readCommand('grep -A3 main a.c').hint.numbered, false);
  for (const [text, want] of [['3천5백만', 35000000], ['1억 2천5백만 원', 125000000], ['3천2백5십만', 32500000], ['3천만', 30000000], ['12만3천', 123000], ['3천 5백만', null]]) assert.equal(koNumber(text), want, text);
});

test('quoted commas in a CSV heading do not change later rows to comma-separated data', () => {
  for (const sep of [';', '\t']) {
    for (const label of ['"product, code"', '"last, first"', '"도시, 구"', '"area, ""zone"""', '"team, region"']) {
      const head = ['id', label, 'amount'].join(sep);
      const row = ['A', 'blue', '100'].join(sep);
      const next = ['B', 'green', '200'].join(sep);
      const store = conversation([
        read('list.csv', `Partial read (lines 1-2 of 4).\n${head}\n${row}\n`),
        read('list.csv', `Partial read (lines 3-3 of 4).\n${next}\n`),
      ]);
      passes(store, '- Amount: 200 [fact src=E2 row=3 field=amount value=200]');
      blocks(store, '- Amount: 100 [fact src=E2 row=3 field=amount value=100]', 'fact-mismatch');
    }
  }
});
