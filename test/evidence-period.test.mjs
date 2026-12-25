// A figure whose query left out the period the request gave (lib/evidence/period.mjs): the marker is
// right and the count is not what was asked for. Only rows really outside the period are told of.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../fixtures/kit.mjs';
import { onlyClaims } from '../lib/evidence/only.mjs';
import { outsidePeriod, requestPeriod } from '../lib/evidence/period.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';
import { handle, noteConversation } from '../lib/hooks.mjs';

const sqlite = process.getBuiltinModule?.('node:sqlite');
const iso = (p) => p && [p.from, p.to].map((list) => new Date(list[0]).toISOString().slice(0, 16));

test('the period of a request: its clock, whole days and minutes, one of them only', () => {
  assert.deepEqual(iso(requestPeriod('한국 시각 2034-02-20 00:00:00 이상, 2034-03-08 00:00:00 미만')), ['2034-02-19T15:00', '2034-03-07T15:00']);
  assert.deepEqual(iso(requestPeriod('UTC 2034-02-20부터 2034-03-07까지')), ['2034-02-20T00:00', '2034-03-08T00:00']);
  assert.deepEqual(iso(requestPeriod('UTC 2034년 2월 20일부터 3월 7일까지')), ['2034-02-20T00:00', '2034-03-08T00:00']);
  assert.deepEqual(iso(requestPeriod('UTC 2034년 12월 20일부터 1월 7일까지')), ['2034-12-20T00:00', '2035-01-08T00:00']);
  assert.deepEqual(iso(requestPeriod('UTC 2034-02-20부터 2034-03-07 전까지')), ['2034-02-20T00:00', '2034-03-07T00:00']);
  // No clock named: both are kept, and only a row outside on either is outside.
  assert.equal(requestPeriod('2034년 2월 20일부터 2034년 3월 7일까지').from.length, 2);
  for (const text of ['2034-02-20 회의록을 정리해 줘', '2034-02-20부터 2034-03-07까지와 2035-01-01부터 2035-02-01까지', '기간은 지난달이다']) assert.equal(requestPeriod(text), null, text);
});

test('a cited count over rows outside the period is told of with how many there are', { skip: !sqlite && 'node:sqlite is not in this Node' }, (t) => {
  const { workspace } = sandbox(t);
  const path = join(workspace, 'case.db');
  const db = new sqlite.DatabaseSync(path);
  db.exec(`CREATE TABLE lots(lot TEXT, line TEXT); CREATE TABLE samples(id INTEGER, lot TEXT, sampled_utc TEXT, v INTEGER);
    INSERT INTO lots VALUES ('C-1','F'), ('C-2','F'), ('C-3','G');
    INSERT INTO samples VALUES (1,'C-1','2034-02-19T13:15:00Z',77), (2,'C-1','2034-02-19T14:59:00Z',80), (3,'C-1','2034-02-19T15:00:00Z',81), (4,'C-2','2034-03-07T14:59:00Z',70), (5,'C-2','2034-03-07T15:00:00Z',70), (6,'C-3','2030-01-01T00:00:00Z',1);`);
  db.close();
  const FROM = 'FROM samples s JOIN lots l ON s.lot = l.lot';
  const check = (sql, line = '- C-1 센서 3건 [fact src=E1 key=lot:C-1 field=n value=3]', ask = '한국 시각 2034-02-20 00:00 이상 2034-03-08 00:00 미만의 기록만 본다') => {
    const rows = [{ step_index: 1, type: 'USER_INPUT', content: ask },
      { step_index: 2, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: `sqlite3 -header case.db "${sql}"`, Cwd: workspace } }] },
      { step_index: 3, type: 'GENERIC', status: 'DONE', content: 'lot|n\nC-1|3\nC-2|2\n', exit_code: 0 }];
    return outsidePeriod(line, evidenceStore(rows, { workspace }), { workspace });
  };
  const COUNT = `SELECT l.lot, COUNT(*) AS n ${FROM} WHERE l.line = 'F' GROUP BY l.lot;`;
  assert.deepEqual(check(COUNT), [{ id: 'E1', column: 'samples.sampled_utc', count: 3, lines: [1] }]);
  assert.deepEqual(check(COUNT.replace("'F'", "'F' AND s.sampled_utc >= '2034-02-19T15:00:00Z' AND s.sampled_utc < '2034-03-07T15:00:00Z'")), [], 'the period is in the query');
  assert.deepEqual(check(COUNT.replace("'F'", "'F' AND s.v > 80")), [], 'no such row is outside');
  assert.deepEqual(check('SELECT COUNT(*) AS n FROM samples;'), [], 'the size of a table');
  assert.deepEqual(check(`SELECT MIN(s.sampled_utc) AS a, COUNT(*) AS n ${FROM} WHERE l.line = 'F';`), [], 'how far the rows reach');
  assert.deepEqual(check(COUNT, '- 기간 밖까지 센 전체는 3건 [fact src=E1 key=lot:C-1 field=n value=3]'), [], 'the line says so');
  assert.deepEqual(check(COUNT, '- 센서는 3건'), [], 'the output is not cited');
  assert.deepEqual(check(COUNT, undefined, '센서 기록을 세어 줘'), [], 'no period was given');
  assert.deepEqual(check(COUNT.replace('COUNT(*)', 'COUNT(*)').replace(FROM, FROM.replace('samples s', 'missing s'))), []);
  // Opening a database in WAL mode, or with a journal beside it, could change the original.
  writeFileSync(`${path}-wal`, '');
  assert.deepEqual(check(COUNT), []);
  assert.equal(existsSync(`${path}-shm`), false);
});

test('one state only, where the database has others of the entry: asked about once', { skip: !sqlite && 'node:sqlite is not in this Node' }, (t) => {
  const { workspace } = sandbox(t);
  const db = new sqlite.DatabaseSync(join(workspace, 'case.db'));
  db.exec(`CREATE TABLE books(book_id INTEGER, label TEXT); INSERT INTO books VALUES (1,'QUAY-7'), (2,'QUAY-71');
    CREATE TABLE claims(cid INTEGER, book_id INTEGER, slip TEXT); INSERT INTO claims VALUES (1,1,'LK-7'), (2,2,'LK-7'), (3,1,'LK-8'), (4,2,'LK-9'), (5,2,'LK-9');
    CREATE TABLE ledger(tx TEXT, cid INTEGER, at_kst TEXT, kind TEXT, state TEXT, won INTEGER);
    INSERT INTO ledger VALUES ('T-1',1,'2034-02-21 09:00:00','반환','실패',500), ('T-2',1,'2034-02-22 09:00:00','반환','보류',500), ('T-3',1,'2034-02-20 09:00:00','예치','확정',900),
      ('T-4',3,'2034-02-22 09:00:00','반환','보류',100), ('T-5',3,'2034-03-20 09:00:00','반환','확정',100), ('T-6',2,'2034-02-22 09:00:00','반환','보류',100), ('T-7',4,'2034-02-22 09:00:00','회수','보류',1), ('T-8',4,'2034-02-23 09:00:00','회수','확정',1);`);
  db.close();
  const ask = '/lz-evidence label이 QUAY-7인 접수만 본다. 한국 시각 2034-02-20 00:00 이상 2034-03-08 00:00 미만';
  const rows = (asked) => [{ step_index: 1, type: 'USER_INPUT', content: asked },
    { step_index: 2, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: 'sqlite3 case.db "SELECT * FROM ledger"', Cwd: workspace } }] },
    { step_index: 3, type: 'GENERIC', status: 'DONE', content: 'T-1|1\n', exit_code: 0 }];
  const check = (line, asked = ask, more = {}) => onlyClaims(line, evidenceStore(rows(asked), { workspace }), { workspace, ...more }).map(({ code, state, others }) => [code, state, ...others.flat()]);
  for (const line of ['| 1 | `LK-7` | 500 | 기간 내 반환 `보류` 1건만 존재 |', '- LK-7은 보류 1건 500원만 있다', '- LK-7: 반환이 보류 상태 1건뿐이다', '- LK-7 (보류 T-2만 존재, 반환 보류만 존재)']) {
    assert.deepEqual(check(line), [['LK-7', '보류', '실패', 1]], line);
  }
  for (const line of ['- LK-7은 반환이 실패·보류 각 1건뿐이다', '- LK-7은 예치 확정 1건만 존재', '- LK-8은 보류 1건만 존재', '- LK-9는 회수 보류 1건만 존재', '- LK-7의 보류는 1건뿐이다', '- LK-7은 보류만 있는 것이 아니다',
    '- LK-7은 보류이며 원장 사본만 존재', '- LK-7은 기간 밖까지 보면 보류만 존재', '- 보류 1건만 존재', '- LK-7은 보류 1건이 있다', '- LK-7은 보류 1건만 남았다']) assert.deepEqual(check(line), [], line);
  // Which records were meant is not known where the period is said in words that are not read.
  const only = '- LK-8은 보류 1건만 존재', book = '/lz-evidence label이 QUAY-7인 접수만 본다.';
  assert.deepEqual(check(only, book), [['LK-8', '보류', '확정', 1]]);
  for (const words of ['2034년 2월 기록만', '3분기 기록만', '지난주 기록만', '2월분만', 'February only', '2034-02-20부터 2034-02-25까지와 2034-03-01부터 2034-03-05까지']) assert.deepEqual(check(only, `${book} ${words}`), [], words);
  // No database is read once the time is over, and the tables of one only while there is time.
  let reads = 0;
  const now = Date.now;
  t.mock.method(Date, 'now', () => now() + (reads += 1) * 1000);
  assert.deepEqual(check(only, book, { deadline: now() + 8000 }), []);
  assert.ok(reads < 14, `${reads} looks at the clock`);
  t.mock.restoreAll();
});

// The marker, the row and the figures are all what the query printed; only the period of the second table is missing.
test('a row that counts what lies outside the period is asked about once, unless the report says so', { skip: !sqlite && 'node:sqlite is not in this Node' }, (t) => {
  const { workspace, dir, home } = sandbox(t);
  const db = new sqlite.DatabaseSync(join(workspace, 'case.db'));
  db.exec(`CREATE TABLE lots(lot TEXT, line TEXT, state TEXT); CREATE TABLE calls(lot TEXT, called_utc TEXT); CREATE TABLE steps(lot TEXT, at_utc TEXT, verdict TEXT); INSERT INTO steps VALUES ('C-1','2034-02-21T00:00:00Z','승인'), ('C-1','2034-02-22T00:00:00Z','반려');
    CREATE TABLE samples(id INTEGER, lot TEXT, sampled_utc TEXT, v INTEGER);
    INSERT INTO lots VALUES ('C-1','F','ok'), ('C-2','F','ok'), ('C-3','F','ok'); INSERT INTO calls VALUES ('C-1','2034-02-21T00:00:00Z'), ('C-2','2034-02-21T00:00:00Z'), ('C-3','2034-02-21T00:00:00Z');
    INSERT INTO samples VALUES (1,'C-1','2034-02-19T13:15:00Z',NULL), (2,'C-1','2034-02-19T14:59:00Z',80), (3,'C-1','2034-02-19T15:00:00Z',81), (4,'C-2','2034-03-01T00:00:00Z',NULL), (5,'C-2','2034-03-02T00:00:00Z',70), (6,'C-2','2034-03-03T00:00:00Z',70), (7,'C-3','2034-03-03T00:00:00Z',70);`);
  db.close();
  const query = (where = '') => `WITH c AS (SELECT lot FROM calls WHERE called_utc >= '2034-02-19T15:00:00Z') SELECT l.lot, l.state, COUNT(s.v) AS valid, COUNT(*) - COUNT(s.v) AS missing FROM lots l JOIN c ON c.lot = l.lot JOIN samples s ON s.lot = l.lot WHERE l.line = 'F'${where} GROUP BY l.lot ORDER BY l.lot`;
  const table = '| 화물 | 상태 | 유효 | 빈 값 |\n|---|---|---|---|\n| `C-1` | ok | 2 | 1 |\n| `C-2` | ok | 2 | 1 |\n| `C-3` | ok | 1 | 0 |\n[fact-table src=E1 cols=lot,state,valid,missing]\n';
  const ask = '/lz-evidence case.db를 조사해 줘. 한국 시각 2034-02-20 00:00 이상 2034-03-08 00:00 미만의 기록만 본다';
  let n = 0;
  const stop = ({ report = table, sql = query(), request = ask } = {}) => {
    const id = `00000000-0000-4000-8000-${String(n += 1).padStart(12, '0')}`, env = { HOME: dir, USERPROFILE: dir, LAZYEL_HOME: home };
    const input = (extra) => ({ cwd: workspace, workspacePaths: [workspace], conversationId: id, ...extra });
    const write = { name: 'write_to_file', args: { TargetFile: join(workspace, 'report.md'), CodeContent: report } };
    writeFileSync(join(workspace, 'report.md'), report);
    noteConversation(input({ toolCall: write }), env, handle('PreToolUse', input({ toolCall: write }), env));
    const out = 'lot|state|valid|missing\nC-1|ok|2|1\nC-2|ok|2|1\nC-3|ok|1|0\n';
    const rows = [{ step_index: 1, type: 'USER_INPUT', content: request },
      { step_index: 2, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: `sqlite3 -header case.db "${sql}"`, Cwd: workspace } }] },
      { step_index: 3, type: 'GENERIC', status: 'DONE', content: out, exit_code: 0 },
      { step_index: 4, type: 'PLANNER_RESPONSE', tool_calls: [write] }, { step_index: 5, type: 'GENERIC', status: 'DONE', content: '' },
      { step_index: 6, type: 'PLANNER_RESPONSE', content: 'report.md에 썼습니다.' }];
    const logs = join(dir, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs');
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, 'transcript.jsonl'), rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
    return () => handle('Stop', input({ terminationReason: 'NO_TOOL_CALL' }), env);
  };
  const first = stop(), told = first();
  assert.match(told.reason ?? '', /^라젤 기간 확인\(한 번만\)[^;]*report\.md 3줄 2·1\(E1을 기간 안의 samples\.sampled_utc만으로 다시 세면 1·0\)\. 기간/);
  assert.equal(first().decision, undefined, 'asked once');
  assert.match(stop({ report: 'C-1은 승인만 존재한다.\n' })().reason ?? '', /^라젤 ‘~만’ 확인\(한 번만\)[^;]*report\.md 1줄 C-1 ‘승인’만\(steps에 반려 1건도 있음\)/m);
  // Said of another table, or that they were left out.
  for (const over of ['기간 밖 기록은 제외했다.\n\n', '| 기간 밖 |\n|---|\n| 1 |\n\n', '기간 밖 기록은 따로 적었다.\n\n## 집계\n\n']) assert.match(stop({ report: over + table })().reason ?? '', /라젤 기간 확인/, over);
  for (const [why, given] of Object.entries({
    'the report says so under the table': { report: `${table}\nC-1에는 기간 시작 전 기록 2건이 들어 있다.\n` },
    'the head of the table says so': { report: table.replace('유효 |', '기간 외 포함 유효 |') },
    'the text over the table says so': { report: `## 집계\n\n아래 표는 기간 밖 기록도 포함한 전체 집계다.\n\n${table}` },
    'the query names the period for that table too': { sql: query(" AND s.sampled_utc >= '2034-02-19T15:00:00Z' AND s.sampled_utc < '2034-03-07T15:00:00Z'") },
    'no period was given': { request: '/lz-evidence case.db를 조사해 줘' },
    'not work asked for as evidence': { request: ask.replace('/lz-evidence ', '') },
  })) assert.equal(stop(given)().decision, undefined, why);
});
