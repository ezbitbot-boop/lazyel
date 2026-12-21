// What a command's output may stand for (docs/evidence-markers.md §2): words the conversation typed
// stay typed however they reach the output, and rereading the same thing takes nothing away.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

const WS = '/ws';
const run = (CommandLine, content, exit_code = 0) => ({ name: 'run_command', args: { CommandLine, Cwd: WS }, content, exit_code });
const read = (file, content, range = {}) => ({ name: 'view_file', args: { AbsolutePath: `${WS}/${file}`, ...range }, content });
const write = (file, CodeContent) => ({ name: 'write_to_file', args: { TargetFile: `${WS}/${file}`, CodeContent }, content: '' });

function store(steps) {
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: '지급 내역을 정리해 줘' }];
  for (const [i, { name, args, content, exit_code }] of steps.entries()) {
    rows.push({ step_index: 2 * i + 2, type: 'PLANNER_RESPONSE', tool_calls: [{ name, args }] },
      { step_index: 2 * i + 3, type: 'GENERIC', status: 'DONE', content, exit_code });
  }
  return evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace: WS });
}
const rules = (steps, report) => evidenceFindings({ store: store(steps), report }).findings.map((f) => `${f.block ? 'block' : 'note'}:${f.rule}`);

const ROWS = 'id,paid\n1,45000\n2,96000\n';
const PAID = (src) => `- 2번 지급액은 96,000원 [fact src=${src} key=id:2 field=paid value=96000]`;
const LINE = (src) => `- 2번 행 [fact src=${src} row=3 field=line value="2,96000"]`;
const sql = (query) => `sqlite3 -csv -header pay.db "${query}"`;

test('a value typed into a query inside a query, a union or VALUES was not read', () => {
  for (const query of [
    'WITH d(id, paid) AS (VALUES (2, 96000)) SELECT id, paid FROM d',
    'SELECT id, paid FROM (SELECT 2 AS id, 96000 AS paid)',
    'SELECT id, paid FROM pay UNION ALL SELECT 2, 96000',
  ]) assert.deepEqual(rules([run(sql(query), ROWS)], PAID('E1')), ['block:evidence-self-input'], query);
  assert.deepEqual(rules([run(sql("SELECT id, paid FROM (SELECT '지급' AS kind, id, paid FROM pay WHERE paid > 500)"), ROWS)], PAID('E1')), []);
});

test('a file this conversation wrote is its own however a command names it', () => {
  for (const [file, line] of [
    ['made.csv', 'head -5 < made.csv'],
    ['sub/made.csv', 'cd sub && sort made.csv'],
    ['made.csv', 'sort "$PWD/made.csv"'],
    ['my made.csv', 'sort "my made.csv"'],
    ['numbers', 'sort numbers'],
  ]) assert.deepEqual(rules([write(file, ROWS), run(line, ROWS)], LINE('E1')), ['block:evidence-self-input'], line);
  // Copied by a reader that can write.
  for (const copy of ['sort made.csv -o data.csv', 'uniq made.csv data.csv']) assert.deepEqual(rules([write('made.csv', ROWS), run(copy, ''), run('sort data.csv', ROWS)], LINE('E2')), ['block:evidence-self-input'], copy);
  // Among other files it cannot be told apart: a note.
  assert.deepEqual(rules([write('made.csv', ROWS), run('sort *.csv', ROWS)], LINE('E1')), ['note:evidence-processed']);
  const hits = (file) => [write('src/made.txt', '선급금 300'), run('grep -rn 선급금 src', `src/${file}:1:선급금 300\n`)];
  const hit = '- 1행에 선급금이 있다 [fact src=E1 row=1 field=line value="선급금 300"]';
  assert.deepEqual(rules(hits('made.txt'), hit), ['note:evidence-processed']);
  assert.deepEqual(rules(hits('given.txt'), hit), []);
});

test('output another command or the line itself typed is not a reading', () => {
  assert.deepEqual(rules([run("head -5 <(printf 'id,paid\\n1,45000\\n2,96000\\n')", ROWS)], LINE('E1')), ['note:evidence-processed']);
  assert.deepEqual(rules([run('cat <(python3 gen.py) pay.csv', ROWS)], LINE('E1')), ['note:evidence-processed']);
  assert.deepEqual(rules([run("rg -o paid -r '2,96000' pay.csv", '2,96000\n')], '- 값 [fact src=E1 row=1 field=line value="2,96000"]'), ['block:evidence-self-input']);
  assert.deepEqual(rules([run("printf 'id,paid\\n2,96000\\n'; tail -n 1 pay.csv", 'id,paid\n2,96000\n1,45000\n')], '- 값 [fact src=E1 row=2 field=line value="2,96000"]'), ['block:fact-no-row']);
});

test('the same command or file again with the same result leaves the first citable', () => {
  const query = run(sql('SELECT id, paid FROM pay'), ROWS);
  assert.deepEqual(rules([query, query], PAID('E1')), []);
  assert.deepEqual(rules([read('pay.csv', ROWS), read('pay.csv', ROWS)], PAID('E1')), []);
  assert.deepEqual(rules([query, { ...query, content: ROWS.replace('96000', '69000') }], PAID('E1')), ['block:evidence-stale']);
});

test('a query that only shapes values, or comments on itself, changes nothing in the database', () => {
  for (const later of ["SELECT SUM(REPLACE(paid, ',', '')) FROM pay", 'SELECT COUNT(*) FROM pay -- since the last update', 'SELECT COUNT(*) /* before delete */ FROM pay']) {
    assert.deepEqual(rules([run(sql('SELECT id, paid FROM pay'), ROWS), run(sql(later), 'n\n2\n')], PAID('E1')), [], later);
  }
  for (const later of ['UPDATE pay SET paid = 0', "SELECT writefile('pay.db', x) FROM pay"]) {
    assert.deepEqual(rules([run(sql('SELECT id, paid FROM pay'), ROWS), run(sql(later), '')], PAID('E1')), ['block:evidence-stale'], later);
  }
});

test('counting past the header, or every line, counts the whole file', () => {
  const all = '- 전체 40건 [fact src=E1 row=1 field=count value=40]';
  for (const line of ['tail -n +2 pay.csv | wc -l', 'tail +2 pay.csv | wc -l', 'grep -c "" pay.csv', 'wc -l < pay.csv']) assert.deepEqual(rules([run(line, '40\n')], all), [], line);
  for (const line of ['tail -n +20 pay.csv | wc -l', 'tail -n +2 notes.txt | wc -l', 'grep -vc "" pay.csv', 'grep -c 7 pay.csv']) assert.deepEqual(rules([run(line, '40\n')], all), ['block:fact-scope'], line);
});

test('a later part of a CSV file is read under the columns of its first line', () => {
  const part = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `${from + i - 1},${(from + i) * 100}`).join('\n');
  const steps = [
    read('pay.csv', `Showing lines 1-100 of 200\nid,paid\n${part(2, 100)}`, { StartLine: 1, EndLine: 100 }),
    read('pay.csv', `Showing lines 101-200 of 200\n${part(101, 200)}`, { StartLine: 101, EndLine: 200 }),
  ];
  assert.deepEqual(rules(steps, '- 119번 12,000원 [fact src=E2 key=id:119 field=paid value=12000]'), []);
  assert.deepEqual(rules(steps, '- 120행 12,000원 [fact src=E2 row=120 field=paid value=12000]'), []);
  assert.deepEqual(rules(steps, '- 119번 12,100원 [fact src=E2 key=id:119 field=paid value=12100]'), ['block:fact-mismatch']);
  assert.deepEqual(rules(steps, '- 전체 100건 [fact op=count src=E2 value=100]'), ['block:fact-scope']);
});

test('an output too large to keep is not decided, and a long conversation keeps its ids', () => {
  assert.deepEqual(rules([run('cat pay.csv', `${ROWS}${'x'.repeat(1100000)}`)], LINE('E1')), ['note:evidence-unseen']);
  const many = Array.from({ length: 600 }, (_, i) => read(`part-${i}.csv`, ROWS));
  assert.deepEqual(rules(many, PAID('E600')), []);
});
