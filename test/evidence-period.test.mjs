// A figure whose query left out the period the request gave (lib/evidence/period.mjs): the marker is
// right and the count is not what was asked for. Only rows really outside the period are told of.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../fixtures/kit.mjs';
import { askDatabase } from '../lib/evidence/ask-database.mjs';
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
  const check = (line, asked = ask) => askDatabase(line, evidenceStore(rows(asked), { workspace }), { workspace, timeout: 60_000 }).map(({ code, state, others }) => [code, state, ...others.flat()]);
  for (const line of ['| 1 | `LK-7` | 500 | 기간 내 반환 `보류` 1건만 존재 |', '- LK-7은 보류 1건 500원만 있다', '- LK-7: 반환이 보류 상태 1건뿐이다', '- LK-7(보류 1건 500원만 존재), LK-9', '- LK-7 (차이 -500원): 500원을 신고했으나 기간 내 원장은 보류 1건만 존재']) {
    assert.deepEqual(check(line), [['LK-7', '보류', '실패', 1]], line);
  }
  for (const line of ['- LK-7은 반환이 실패·보류 각 1건뿐이다', '- LK-7은 예치 확정 1건만 존재', '- LK-8은 보류 1건만 존재', '- LK-9는 회수 보류 1건만 존재', '- LK-7의 보류는 1건뿐이다', '- LK-7은 보류만 있는 것이 아니다',
    '- LK-7은 보류이며 원장 사본만 존재', '- LK-7은 기간 밖까지 보면 보류만 존재', '- 보류 1건만 존재', '- LK-7은 보류 1건이 있다', '- LK-7은 보류 1건만 남았다']) assert.deepEqual(check(line), [], line);
  // Which records were meant is not known where the period is said in words that are not read.
  const only = '- LK-8은 보류 1건만 존재', book = '/lz-evidence label이 QUAY-7인 접수만 본다.';
  assert.deepEqual(check(only, book), [['LK-8', '보류', '확정', 1]]);
  for (const words of ['2034년 2월 기록만', '3분기 기록만', '지난주 기록만', '2월분만', 'February only', '2034-02-20부터 2034-02-25까지와 2034-03-01부터 2034-03-05까지']) assert.deepEqual(check(only, `${book} ${words}`), [], words);
  // The claim is of less than the whole entry, or of what another record says.
  for (const line of [
    '- LK-7의 마지막 거래는 보류뿐이다', '- LK-7의 T-2는 보류만 있다', '- LK-7과 달리 T-3은 보류만 있다', '- LK-7의 재신청분은 보류만 있다', '- LK-7의 재신청분(보류만 존재)', '- LK-7의 재신청분: 보류만 존재', '- LK-7의 대화방 기록에는 보류만 있다',
    '- Pier.txt에는 LK-7이 보류만 있다', '- LK-7 담당자 화면에는 보류만 있다', '- LK-7에서 취소할 수 있는 것은 보류뿐이다', '- LK-7의 사유가 적힌 건은 보류뿐이다', '- LK-7의 미결 건은 보류뿐이다', '- LK-7의 두 번째 반환은 보류만 있다', '- LK-7의 오후 거래는 보류만 있다',
    '- LK-7은 신고서에 보류만 있다', '- LK-7처럼 보류만 있는 접수는 따로 모았다', '- LK-7에 대해 담당자는 보류만 언급했고 보류만 있다고 했다', '- LK-7의 돈이 묶인 거래는 보류뿐이다', '- LK-7은 처리 중인 상태가 보류뿐이다', '- LK-7: 영수증이 있는 것은 보류만 존재',
    '| LK-7 | 재신청 | 보류만 존재 |', '| LK-7 | 회신에 보류만 있음 |', '- LK-7에 확정이 없는 까닭은 보류만 있기 때문이 아니라 실패가 겹쳐서다', '- LK-7의 반환 2건 중 확인서가 붙은 건은 보류뿐이다', '- LK-7은 되살릴 수 있는 반환이 보류 1건뿐이다',
    '- LK-7은 승인자가 붙은 것이 보류뿐이다', '- LK-7은 이번에 본 자료로는 보류만 있다', '- LK-7은 2차 반환이 보류만 있다', '- LK-7의 반환 가운데 살아 있는 것은 보류뿐이다', '- LK-7은 큰 금액 거래가 보류만 있다', '- LK-7 창구 장부 기록에는 보류만 있다',
    '- LK-7은 자동 처리 이력이 보류만 있다', '- LK-7(재처리분은 보류만 존재)', '- LK-7: 다시 넣은 반환은 보류만 존재', '- LK-7은 반환 신청서에 보류만 있다', '- LK-7의 수동 거래 기록은 보류뿐이다', '| LK-7 | 재신청분 원장은 보류만 있음 |',
    '| LK-7 | 솔 | 기간 내 살아 있는 거래는 보류뿐 |', '- 메모 기준: LK-7은 보류만 있다', '- 신고 내용대로면 LK-7은 보류만 있다', '- LK-7의 T-1을 빼면 보류만 있다', '- LK-7은 돈이 나가지 않은 반환이 보류 1건뿐이다', '- LK-7의 상태 표시는 보류만 있다',
    '- LK-7은 유효한 거래가 보류만 있다',
  ]) assert.deepEqual(check(line), [], line);
  // The line, or the one beside it, names the other state, tells of one time, or repeats what somebody said.
  for (const line of ['- LK-7은 실패 1건이 있고, 나머지는 보류만 있다', '- LK-7의 실패 1건은 재처리되었다. 현재는 보류만 있다', '| LK-7 | 실패 1건 | 이후 보류만 존재 |', '- LK-7은 보류만 존재한다는 회의록의 말은 틀렸다',
    '- LK-7은 보류만 있는 줄 알았으나 실패도 1건 있다', '- LK-7은 보류만 있는 줄 알았다', '- LK-7은 보류만 있다고 들었다', '- LK-7은 3월 5일에는 보류만 있다', '- LK-7: 실패한 뒤 다시 신청해 보류만 존재', '- LK-7의 실패 1건은 재처리됨\n- LK-7은 보류만 존재']) assert.deepEqual(check(line), [], line);
});

// A table whose rows take some 10 s each to read, and nothing stops SQLite in the middle of one.
function slowCase(workspace) {
  const path = join(workspace, 'case.db'), db = new sqlite.DatabaseSync(path), slow = Array(400).fill("length(replace(hex(zeroblob(300000 + won)), '00', '1'))").join(' + ');
  db.exec(`CREATE TABLE claims(cid INTEGER, slip TEXT); INSERT INTO claims VALUES (1,'LK-7'); CREATE TABLE ledger(cid INTEGER, state TEXT, won INTEGER); INSERT INTO ledger VALUES (1,'실패',7), (1,'보류',8);`);
  // Added once the rows are there: writing a row works it out as well.
  for (let i = 0; i < 10; i += 1) db.exec(`ALTER TABLE ledger ADD COLUMN s${i} INTEGER AS (${slow})`);
  db.close();
  return path;
}
const locked = (path) => { const db = new sqlite.DatabaseSync(path); try { db.exec('BEGIN EXCLUSIVE; ROLLBACK'); return false; } catch { return true; } finally { db.close(); } };
const until = async (done, most) => { const end = Date.now() + most; while (!done()) { if (Date.now() > end) return false; await new Promise((r) => { setTimeout(r, 50); }); } return true; };

test('a slow database does not hold back the wrong line already found', { skip: !sqlite && 'node:sqlite is not in this Node' }, (t) => {
  const { workspace, dir, home } = sandbox(t);
  slowCase(workspace);
  const id = '00000000-0000-4000-8000-0000000000aa', env = { HOME: dir, USERPROFILE: dir, LAZYEL_HOME: home };
  const input = (extra) => ({ cwd: workspace, workspacePaths: [workspace], conversationId: id, ...extra });
  const report = '- 1번은 8이다 [fact src=E1 key=cid:1 field=won value=8]\n- LK-7은 보류 1건만 존재\n';
  const write = { name: 'write_to_file', args: { TargetFile: join(workspace, 'report.md'), CodeContent: report } };
  writeFileSync(join(workspace, 'report.md'), report);
  noteConversation(input({ toolCall: write }), env, handle('PreToolUse', input({ toolCall: write }), env));
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: '/lz-evidence case.db를 정리해 줘' },
    { step_index: 2, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: 'sqlite3 -header case.db "SELECT cid, won FROM ledger WHERE won = 7"', Cwd: workspace } }] }, { step_index: 3, type: 'GENERIC', status: 'DONE', content: 'cid|won\n1|7\n', exit_code: 0 },
    { step_index: 4, type: 'PLANNER_RESPONSE', tool_calls: [write] }, { step_index: 5, type: 'GENERIC', status: 'DONE', content: '' }, { step_index: 6, type: 'PLANNER_RESPONSE', content: 'report.md에 썼습니다.' }];
  const logs = join(dir, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs');
  mkdirSync(logs, { recursive: true });
  writeFileSync(join(logs, 'transcript.jsonl'), rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
  const began = Date.now(), reply = handle('Stop', input({ terminationReason: 'NO_TOOL_CALL' }), env);
  assert.match(reply.reason ?? '', /report\.md 1행/);
  // It was asked, and ended.
  assert.ok(Date.now() - began > 1900 && Date.now() - began < 10_000, `${Date.now() - began} ms`);
});

test('the process that reads the database ends by itself when the hook is killed', { skip: !sqlite && 'node:sqlite is not in this Node' }, async (t) => {
  const { workspace } = sandbox(t), path = slowCase(workspace);
  const items = [{ tool: 'command', command: 'sqlite3 case.db .dump', cwd: workspace }];
  const code = `import { askDatabase } from ${JSON.stringify(new URL('../lib/evidence/ask-database.mjs', import.meta.url).href)};
    askDatabase('- LK-7은 보류 1건만 존재', { items: ${JSON.stringify(items)}, request: '' }, { workspace: ${JSON.stringify(workspace)}, timeout: 5000 });`;
  const hook = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], { stdio: 'ignore' });
  t.after(() => hook.kill('SIGKILL'));
  // The short queries before the slow one hold it for a moment only.
  let held = 0;
  assert.ok(await until(() => (held = locked(path) ? held + 1 : 0) >= 6, 4500), 'the database is being read');
  const gone = once(hook, 'exit');
  hook.kill('SIGKILL');
  await gone;
  // Windows ends the reader together with the hook.
  if (process.platform !== 'win32') assert.ok(locked(path), 'its reader is still there');
  assert.ok(await until(() => !locked(path), 8000), 'and ends when its time is up');
});
