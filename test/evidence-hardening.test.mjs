// Regression tests for core Lazyel evidence-check weaknesses (hardening batch).
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readCommand } from '../lib/evidence/commands.mjs';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';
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
      assert.equal(readEvidenceFile(dir, 'sub\\a.md').ok, true);
      assert.equal(readEvidenceFile(dir, 'sub\\..\\a.md').ok, false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
