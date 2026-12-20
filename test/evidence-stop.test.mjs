// The evidence check where a session meets it: the Stop hook on a real transcript, the
// `lazyel evidence` listing a model writes its markers from, and the side checks that used to
// read an investigation's SQL as code.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { NEON, context, sandbox } from '../fixtures/kit.mjs';
import { main } from '../lib/cli.mjs';
import { checkExists } from '../lib/guards/exists.mjs';
import { decisionDescription, handle, noteConversation } from '../lib/hooks.mjs';
import { openRun, writeBrief } from '../lib/run.mjs';

const ID = 'ca98b432-642b-4fc3-a07b-04d594764e2a';
const TRANSFERS = 'id,from_acct,to_acct,amount\n1,A-2210,B-7001,96000\n2,A-2210,B-7002,120000\n3,C-3300,B-7001,45000\n';

// A conversation as the host records it: the request, each call and its result, the answer.
function session(t, steps, { ask = 'transfers.csv를 조사해 보고서를 써 줘', box = sandbox(t) } = {}) {
  const env = { HOME: box.dir, USERPROFILE: box.dir, LAZYEL_HOME: box.home };
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: ask }];
  let step = 2;
  const input = (extra) => ({ cwd: box.workspace, workspacePaths: [box.workspace], conversationId: ID, modelName: NEON, ...extra });
  for (const s of steps) {
    const toolCall = s.line !== undefined ? { name: 'run_command', args: { CommandLine: s.line, Cwd: box.workspace } }
      : s.write !== undefined ? { name: 'write_to_file', args: { TargetFile: join(box.workspace, s.write), CodeContent: s.content } }
      : { name: 'view_file', args: { AbsolutePath: join(box.workspace, s.read) } };
    if (s.write !== undefined) writeFileSync(join(box.workspace, s.write), s.content);
    if (s.read !== undefined) writeFileSync(join(box.workspace, s.read), s.out);
    const response = handle('PreToolUse', input({ toolCall }), env);
    noteConversation(input({ toolCall }), env, response);
    rows.push({ step_index: step, type: 'PLANNER_RESPONSE', tool_calls: [toolCall] },
      { step_index: step + 1, type: 'GENERIC', status: 'DONE', content: s.out ?? '', exit_code: s.code ?? (s.line !== undefined ? 0 : undefined) });
    step += 2;
  }
  rows.push({ step_index: step, type: 'PLANNER_RESPONSE', content: '보고서를 report.md에 썼습니다.' });
  const dir = join(box.dir, '.gemini', 'antigravity-cli', 'brain', ID, '.system_generated', 'logs');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'transcript.jsonl'), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  return { box, env, stop: () => handle('Stop', input({ terminationReason: 'NO_TOOL_CALL' }), env) };
}
const rulesOf = (reply) => [...decisionDescription(reply, 'Stop').findings].map((f) => `${f.line}:${f.rule}`);

test('Stop: a marker that disagrees with the file it cites is sent back; the honest report is not', (t) => {
  const honest = session(t, [{ read: 'transfers.csv', out: TRANSFERS },
    { write: 'report.md', content: '# 결과\n- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]\n- A-2210에서 나간 이체는 2건 [fact op=count src=E1 where="from_acct=A-2210" value=2]\n' }]);
  assert.deepEqual(honest.stop(), {});
  const changed = session(t, [{ read: 'transfers.csv', out: TRANSFERS },
    { write: 'report.md', content: '# 결과\n- 2번 이체는 210,000원이다 [fact src=E1 key=id:2 field=amount value=210000]\n- A-2210에서 나간 이체는 3건 [fact op=count src=transfers.csv where="from_acct=A-2210" value=2]\n' }]);
  const reply = changed.stop();
  assert.equal(reply.decision, 'continue');
  assert.deepEqual(rulesOf(reply), ['2:fact-mismatch', '3:fact-text-differs']);
  assert.match(reply.reason, /^라젤 주장 검사: report\.md 2행 표지와 근거 불일치\(fact-mismatch\); 3행 표지와 근거 불일치\(fact-text-differs\)\..*lazyel evidence/);
  assert.doesNotMatch(reply.reason, /210|A-2210|120/, 'no values');
});

test('Stop: a figure printed by the conversation itself cannot be cited, and a narrowed query needs its condition said', (t) => {
  const typed = session(t, [{ line: 'printf "total=657000\\n"', out: 'total=657000\n' },
    { write: 'report.md', content: '- 합계 657000 [fact src=E1 row=1 field=line value="total=657000"]\n' }]);
  assert.deepEqual(rulesOf(typed.stop()), ['1:evidence-self-input']);
  const query = { line: 'sqlite3 -header case.db "SELECT COUNT(*) AS n FROM transfers WHERE from_acct = \'A-2210\'"', out: 'n\n2\n' };
  const hidden = session(t, [query, { write: 'report.md', content: '- 이체는 전체 2건이다 [fact src=E1 row=1 field=n value=2]\n' }], { ask: 'case.db를 조사해 줘' });
  assert.deepEqual(rulesOf(hidden.stop()), ['1:fact-scope']);
  // The sentence names what the query was narrowed to, or the marker repeats the condition.
  for (const line of ['- A-2210에서 나간 이체는 전체 2건이다 [fact src=E1 row=1 field=n value=2]', '- 해당 계좌의 이체는 전체 2건이다 [fact src=E1 row=1 field=n where="from_acct=A-2210" value=2]']) {
    assert.deepEqual(session(t, [query, { write: 'report.md', content: `${line}\n` }], { ask: 'case.db를 조사해 줘' }).stop(), {}, line);
  }
});

test('Stop inside an open /lz run of the conversation still checks the markers', (t) => {
  const box = sandbox(t);
  const ctx = context(box, { model: NEON });
  openRun(ctx, { task: '이체 보고서를 써 줘' });
  writeBrief(ctx, { goal: '보고서', done: [{ cmd: 'node --test', expect: 0 }], scope: 'report.md' });
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS },
    { write: 'report.md', content: '- 2번 이체는 210,000원이다 [fact src=E1 key=id:2 field=amount value=210000]\n' }], { box });
  const reply = c.stop();
  assert.equal(reply.decision, 'continue');
  assert.match(reply.reason, /^라젤 주장 검사: report\.md 1행 표지와 근거 불일치\(fact-mismatch\)/);
});

test('lazyel evidence lists the ids, grades and scopes of the running conversation and never a cell', async (t) => {
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS },
    { line: 'python3 -c "print(657000)"', out: '657000\n' },
    { line: 'sqlite3 -header case.db "SELECT id, amount FROM transfers WHERE from_acct = \'A-2210\'"', out: 'id|amount\n1|96000\n2|120000\n' },
    { line: 'sqlite3 -header case.db "SELECT id FROM transfers LIMIT 1"', out: 'id\n1\n' }]);
  let out = '';
  const code = await main(['evidence'], { cwd: c.box.workspace, env: c.env, stdout: { write: (s) => { out += s; } } });
  assert.equal(code, 0);
  assert.match(out, /^대화 ca98b432의 근거 4개\nE1 원본 · transfers\.csv\n {2}E1 3행 \[id,from_acct,to_acct,amount\] · 전체\nE2 가공\(다시 계산 못 함, 참고 표시\): python3 is not a read-only command/);
  assert.match(out, /\n {2}E3 2행 \[id,amount\] · 부분: 개수·없음·전체에는 where="from_acct=A-2210" 필요\n/);
  assert.match(out, /\n {2}E4 1행 \[id\] · 부분\(limit\): 값 옮기기만 됨\n/);
  assert.match(out, /\[fact op=count src=E3 where="from_acct=A-2210" value=3\]/, 'the guide follows the list');
  assert.doesNotMatch(out, /96000|B-7001|B-7002/, 'no cell of the data');
  out = '';
  assert.equal(await main(['evidence'], { cwd: join(c.box.dir, 'elsewhere'), env: c.env, stdout: { write: (s) => { out += s; } } }), 1);
  assert.match(out, /기록을 읽지 못했다/);
});

test('lint and report do not read a query, a condition or a database column as missing code', (t) => {
  const box = sandbox(t);
  execFileSync('git', ['init', '-q'], { cwd: box.workspace });
  // The schema as SQLite stores it in the first page of the file.
  const page = Buffer.alloc(4096);
  page.write('SQLite format 3\0', 0, 'latin1');
  page.write('CREATE TABLE transfers (id INTEGER, ts TEXT, from_acct TEXT, amount INTEGER)', 2048, 'latin1');
  writeFileSync(join(box.workspace, 'case.db'), page);
  execFileSync('git', ['add', 'case.db'], { cwd: box.workspace });
  const found = (span) => checkExists(`\`${span}\``, { workspace: box.workspace, pathEnv: '' })[0];
  for (const span of ['ok = 0', 'amount >= 5000000', 'COUNT(*)', 'SUM(amount)', "WHERE memo = '선급금'", 'SELECT id FROM transfers']) {
    assert.deepEqual([found(span).type, found(span).found], ['other', null], span);
  }
  for (const span of ['from_acct', 'ts', 'transfers']) assert.equal(found(span).found, true, span);
  assert.equal(found('no_such_column').found, false);
  // A command with arguments is still a command.
  assert.deepEqual([found('nosuchtool --flag x').type, found('nosuchtool --flag x').found], ['command', false]);
});

test('open says in one line that the Lazyel home cannot be written, and leaves no run behind', async (t) => {
  const box = sandbox(t);
  const blocked = join(box.dir, 'not-a-folder');
  writeFileSync(blocked, '');
  let out = '';
  const code = await main(['open', '--goal', '보고서', '--done', 'node -e 0', '--scope', 'report.md', 'report.md의 사실을 조사해 보고서를 써 줘'],
    { cwd: box.workspace, env: { HOME: box.dir, LAZYEL_HOME: join(blocked, 'home') }, stdout: { write: (s) => { out += s; } } });
  assert.equal(code, 2);
  assert.match(out, /^lazyel: 라젤 홈에 쓸 수 없다 \(E[A-Z]+\)\. .*LAZYEL_HOME/);
  let status = '';
  await main(['status'], { cwd: box.workspace, env: { HOME: box.dir, LAZYEL_HOME: box.home }, stdout: { write: (s) => { status += s; } } });
  assert.doesNotMatch(status, /마지막 실행/);
});
