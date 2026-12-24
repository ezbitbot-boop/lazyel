// A figure whose query left out the period the request gave (lib/evidence/period.mjs): the marker is
// right and the count is not what was asked for. Only rows really outside the period are told of.
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../fixtures/kit.mjs';
import { outsidePeriod, requestPeriod } from '../lib/evidence/period.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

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
