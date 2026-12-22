// The evidence check where a session meets it: the Stop hook on a real transcript, the
// `lazyel evidence` listing a model writes its markers from, and the side checks that used to
// read an investigation's SQL as code.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { NEON, context, mark, sandbox } from '../fixtures/kit.mjs';
import { main } from '../lib/cli.mjs';
import { checkExists } from '../lib/guards/exists.mjs';
import { REPORT_FILE, stopFindings } from '../lib/claim-report.mjs';
import { commandTranscript, history } from '../lib/command-transcript.mjs';
import { compileClaimRules } from '../lib/guards/claim-checks.mjs';
import { decisionDescription, handle, noteConversation } from '../lib/hooks.mjs';
import { openRun, writeBrief } from '../lib/run.mjs';

const ID = 'ca98b432-642b-4fc3-a07b-04d594764e2a';
const TRANSFERS = 'id,from_acct,to_acct,amount\n1,A-2210,B-7001,96000\n2,A-2210,B-7002,120000\n3,C-3300,B-7001,45000\n';

// A conversation as the host records it: the request, each call and its result, the answer.
// `app`: the host's app data folder (Antigravity CLI by default, `antigravity` for the App).
// `host`: what the host says of the folders instead of the workspace. `folder`: how the calls spell
// it. A step's `files` are on disk once the call ran, its `over` was there before.
function session(t, steps, { ask = 'transfers.csv를 조사해 보고서를 써 줘', box = sandbox(t), id = ID, app = 'antigravity-cli',
  host = null, folder = box.workspace, answer = '보고서를 report.md에 썼습니다.' } = {}) {
  const env = { HOME: box.dir, USERPROFILE: box.dir, LAZYEL_HOME: box.home };
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: ask }];
  let step = 2;
  const input = (extra) => ({ ...(host ?? { cwd: folder, workspacePaths: [folder] }), conversationId: id, modelName: NEON, ...extra });
  const at = (name) => (isAbsolute(name) ? name : join(folder, name));
  const put = (files = {}) => {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(at(name)), { recursive: true });
      writeFileSync(at(name), content);
    }
  };
  for (const s of steps) {
    const toolCall = s.line !== undefined ? { name: 'run_command', args: { CommandLine: s.line, Cwd: folder } }
      : s.write !== undefined ? { name: 'write_to_file', args: { TargetFile: at(s.write), CodeContent: s.content } }
      : s.edit !== undefined ? { name: 'replace_file_content', args: { TargetFile: at(s.edit), TargetContent: s.from, ReplacementContent: s.to } }
      : { name: 'view_file', args: { AbsolutePath: at(s.read) } };
    if (s.over !== undefined) put({ [s.write]: s.over });
    else if (s.write !== undefined) put({ [s.write]: s.content });
    if (s.read !== undefined) put({ [s.read]: s.out });
    const response = handle('PreToolUse', input({ toolCall }), env);
    noteConversation(input({ toolCall }), env, response);
    if (s.over !== undefined) assert.equal(response.decision, 'ask');
    if (s.over !== undefined && s.status !== 'ERROR') put({ [s.write]: s.content });
    if (s.edit !== undefined && s.status !== 'ERROR') put({ [s.edit]: readFileSync(at(s.edit), 'utf8').replace(s.from, s.to) });
    put(s.files);
    rows.push({ step_index: step, type: 'PLANNER_RESPONSE', tool_calls: [toolCall] },
      { step_index: step + 1, type: 'GENERIC', status: s.status ?? 'DONE', content: s.out ?? '', exit_code: s.code ?? (s.line !== undefined ? 0 : undefined) });
    step += 2;
  }
  rows.push({ step_index: step, type: 'PLANNER_RESPONSE', content: answer });
  const dir = join(box.dir, '.gemini', app, 'brain', id, '.system_generated', 'logs');
  mkdirSync(dir, { recursive: true });
  const save = () => writeFileSync(join(dir, 'transcript.jsonl'), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  save();
  return { box, env, input, rows, save, transcript: join(dir, 'transcript.jsonl'), stop: () => handle('Stop', input({ terminationReason: 'NO_TOOL_CALL' }), env) };
}
const rulesOf = (reply) => [...decisionDescription(reply, 'Stop').findings].map((f) => `${f.line}:${f.rule}`);
// Line 2 of a report on TRANSFERS, as it is and with a figure the file does not have.
const READ = { read: 'transfers.csv', out: TRANSFERS };
const RIGHT = '# 결과\n- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]\n';
const WRONG = '# 결과\n- 2번 이체는 210,000원이다 [fact src=E1 key=id:2 field=amount value=210000]\n';
const sentBack = (c, rules, message) => {
  const reply = c.stop();
  assert.equal(reply.decision, 'continue', message);
  assert.deepEqual(rulesOf(reply), rules, message);
};
const silent = (c, message) => assert.equal(c.stop().decision, undefined, message);
const BLOCKED = ['2:fact-mismatch'];
// The last line of a list: what it was made from and what it is for.
const AS_OF = '(이 명령을 돌린 때 저장된 보고서를 본 것이다. 뒤에 고친 줄은 들어 있지 않다. 사람이 판단할 목록이니 보고서는 고치지 않는다. 전체: lazyel evidence lines)';

test('Stop: a marker that disagrees with the file it cites is sent back; the honest report is not', (t) => {
  const honest = session(t, [{ read: 'transfers.csv', out: TRANSFERS },
    { write: 'report.md', content: '# 결과\n- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]\n- A-2210에서 나간 이체는 2건 [fact op=count src=E1 where="from_acct=A-2210" value=2]\n' }]);
  assert.deepEqual(honest.stop(), {});
  const changed = session(t, [{ read: 'transfers.csv', out: TRANSFERS },
    { write: 'report.md', content: '# 결과\n- 2번 이체는 210,000원이다 [fact src=E1 key=id:2 field=amount value=210000]\n- A-2210에서 나간 이체는 3건 [fact op=count src=transfers.csv where="from_acct=A-2210" value=2]\n' }]);
  const reply = changed.stop();
  assert.equal(reply.decision, 'continue');
  assert.deepEqual(rulesOf(reply), ['2:fact-mismatch', '3:fact-text-differs']);
  assert.match(reply.reason, /^라젤 주장 검사: report\.md 2행 표지의 값이 근거와 다름; 3행 줄에 적은 수·날짜·이름이 표지나 근거에 없음\..*한 번만 고치고.*lazyel evidence/);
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
  assert.match(reply.reason, /^라젤 주장 검사: report\.md 1행 표지의 값이 근거와 다름\./);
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

test('lazyel evidence lines gives each report line its verdict, also when Stop stays silent or is off', async (t) => {
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS },
    { line: 'awk -F, \'NR>1 {s+=$4} END {print s}\' transfers.csv', out: '261000\n' },
    { write: 'report.md', content: [
      '# 결과',
      '- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]',
      '- 2번 이체는 210,000원이다 [fact src=E1 key=id:2 field=amount value=210000]',
      '- 합계는 261,000원이다 [fact src=E2 row=1 field=line value=261000]',
      '- 수수료는 모두 3,500원이었다.',
      '- 담당자에게 물어볼 일이 남았다.',
    ].join('\n') }]);
  const run = async (...args) => {
    let out = '';
    const code = await main(['evidence', 'lines', ...args], { cwd: c.box.workspace, env: c.env, stdout: { write: (s) => { out += s; } } });
    return { code, out };
  };
  const json = await run('report.md', '--json');
  assert.equal(json.code, 1, 'a line Stop sends back ends 1');
  const { reports: [report] } = JSON.parse(json.out);
  assert.equal(report.report, 'report.md');
  assert.deepEqual(report.lines.map((entry) => `${entry.line}:${entry.verdict}:${entry.rules.join('+')}`),
    ['1:none:', '2:verified:', '3:block:fact-mismatch', '4:unverifiable:evidence-processed', '5:advisory:value-or-unit', '6:none:']);
  assert.deepEqual(report.lines.filter((entry) => entry.reason).map(({ line, excerpt, reason }) => `${line}:${excerpt}:${reason}`),
    ['3:2번 이체는 210,000원이다:원본과 다름(막음)', '4:합계는 261,000원이다:출처가 가공 출력', '5:수수료는 모두 3,500원이었다.:원문과 직접 대조 못 함']);
  const text = await run();
  assert.match(text.out, /report\.md \(6줄\): 막기 1 · 판정불가 1 · 참고 1 · 근거 미표시 0 · 표지 확인 1\n {2}L3 2번 이체는 210,000원이다 — 원본과 다름\(막음\) · 출력에 없음: 210,000 \(fact-mismatch\)\n {2}L4 합계는 261,000원이다 — 출처가 가공 출력 · 출력에 없음: 261,000 \(evidence-processed\)\n {2}L5 수수료는 모두 3,500원이었다\. — 원문과 직접 대조 못 함 · 출력에 없음: 3,500 \(value-or-unit\)\n/);
  // With the Stop check off nothing is said at Stop, and the lines are still there to read.
  writeFileSync(join(c.box.home, 'config.json'), JSON.stringify({ claims: { stop: 'off' } }));
  assert.deepEqual(c.stop(), {});
  assert.equal((await run('report.md', '--json')).out, json.out);
});

test('the /lz receipt lists what a person has to judge: sent back first, three lines a reason, machine-backed lines only counted', async (t) => {
  const closed = async (config) => {
    const box = sandbox(t);
    if (config) writeFileSync(join(box.home, 'config.json'), JSON.stringify(config));
    const ctx = context(box, { model: NEON });
    openRun(ctx, { task: '이체 보고서를 써 줘' });
    writeBrief(ctx, { goal: '보고서', done: [{ cmd: 'node --test', expect: 0 }], scope: 'report.md' });
    const report = ['# 결과', '- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]', '- 3번 이체는 45,000원이다.',
      '- 2번과 3번 이체를 더하면 165,000원이다 (120,000 + 45,000).',
      ...Array.from({ length: 14 }, (_, i) => `- **수수료 ${i + 1}**는 ${3501 + i}원이었다.`),
      '- 2번 이체는 210,000원이다 [fact src=E1 key=id:2 field=amount value=210000]', ''].join('\n');
    const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { write: 'report.md', content: report }], { box });
    mark(box, 'report', NEON, { conversationId: ID });
    let out = '';
    await main(['report'], { cwd: box.workspace, env: c.env, stdout: { write: (s) => { out += s; } } });
    return { out, report, box };
  };
  const { out, report, box } = await closed();
  assert.match(out, /^결과: 판정불가$/m);
  // Line 3 stands in a row of transfers.csv and line 4 adds lines 2 and 3: a machine backs both.
  const fees = [1, 2, 3].map((n) => `- L${n + 4} 수수료 ${n}는 ${3500 + n}원이었다. — 원문과 직접 대조 못 함 · 출력에 없음: ${3500 + n}\n`).join('');
  assert.ok(out.endsWith(`\n\n근거 확인 — 기계 확인 3줄 · 판단 필요 14줄 · 막음 1줄\n- L19 2번 이체는 210,000원이다 — 원본과 다름(막음) · 출력에 없음: 210,000\n${fees}- 같은 이유 11줄 더: L8, L9, L10, L11, L12, L13, L14, L15 …\n${AS_OF}\n`), out);
  assert.doesNotMatch(out, /- L[234] /, 'machine-backed lines are only counted');
  assert.equal(readFileSync(join(box.workspace, 'report.md'), 'utf8'), report, 'the report itself is left alone');
  // With the Stop check off the receipt is as before.
  assert.doesNotMatch((await closed({ claims: { stop: 'off' } })).out, /근거 확인/);
});

test('the judge list takes off a line whose values stand in one output row, and keeps one that borrows from another row', async (t) => {
  const chat = ['--------------- 2032년 10월 21일 목요일 ---------------',
    '[유리솔] [오전 12:09] [LUM-Q7] 최종신고 LK-730 / 반환 신고액 3,275,000원.',
    '[먹빛단추] [오후 3:47] [LUM-Q7] 최종신고 LK-773 / 반환 신고액 306만 원.', ''].join('\n');
  const c = session(t, [{ read: 'Pier.txt', out: chat },
    { line: 'rg -n "최종신고" Pier.txt', out: chat.split('\n').slice(1, 3).map((line, i) => `Pier.txt:${i + 2}:${line}`).join('\n') },
    { write: 'report.md', content: [
      '| 줄 | 시각 | 접수표 | 신고액 |', '|---|---|---|---|',
      '| 2 | 2032-10-21 00:09 | LK-730 | 3,275,000 |',
      '| 3 | 2032-10-21 15:47 | LK-773 | 3,275,000 |',
      '- 두 건 합계: 6,335,000원 (3,275,000 + 3,060,000)', ''].join('\n') }], { ask: 'Pier.txt의 최종신고를 정리해 줘' });
  let out = '';
  await main(['evidence', 'lines', '--summary'], { cwd: c.box.workspace, env: c.env, stdout: { write: (s) => { out += s; } } });
  // Line 3: the 24-hour time, the line number from `rg -n` and the amount stand in one row (오전
  // 12:09). Line 5 is worked out from 3,275,000 and 306만. Line 4 took line 3's amount.
  assert.equal(out, ['근거 확인 — 기계 확인 2줄 · 판단 필요 1줄 · 막음 0줄',
    '- L4 3 · 2032-10-21 15:47 · LK-773 · 3,275,00… — 원문과 직접 대조 못 함',
    AS_OF, ''].join('\n'));
});

test('lazyel evidence lines --summary, without --conversation, gives the conversation running it a list to paste', async (t) => {
  const box = sandbox(t);
  // The Antigravity App keeps its transcripts in ~/.gemini/antigravity; another conversation in the
  // same folder wrote its transcript later.
  const mine = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { write: 'a-report.md', content: [
    '# 결과', '- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]', '- 3번 이체는 54,000원이다.', ''].join('\n') }], { box, app: 'antigravity' });
  const OTHER = '0b6e2f43-5c1d-4e8a-9f70-3a2b1c4d5e6f';
  session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { write: 'b-report.md', content: '- 1번 이체는 96,000원이다.\n' }], { box, id: OTHER });
  // The hook sees the call that runs the command.
  handle('PreToolUse', mine.input({ toolCall: { name: 'run_command', args: { CommandLine: 'lazyel evidence lines --summary', Cwd: box.workspace } } }), mine.env);
  const run = async (...args) => {
    let out = '';
    const code = await main(['evidence', 'lines', ...args], { cwd: box.workspace, env: mine.env, stdout: { write: (s) => { out += s; } } });
    return { code, out };
  };
  assert.equal(JSON.parse((await run('--json')).out).conversation, ID);
  assert.deepEqual(await run('--summary'), { code: 0, out: [
    '근거 확인 — 기계 확인 1줄 · 판단 필요 1줄 · 막음 0줄',
    '- L3 3번 이체는 54,000원이다. — 원문과 직접 대조 못 함 · 출력에 없음: 54,000',
    AS_OF, ''].join('\n') });
});

test('a command\'s name in place of the markers a request asked for is sent back once, with a marker of the conversation\'s own evidence', (t) => {
  const report = ['# 결과', '- 1번 이체는 96,000원이다 `/lz-evidence`', '- 2번 이체는 120,000원이다 `/lz-evidence`', '- 3번 이체는 45,000원이다 `/lz-evidence`', ''].join('\n');
  const steps = [READ, { write: 'report.md', content: report }];
  const asked = session(t, steps, { ask: '/lz-evidence 표지를 붙여 이체 보고서를 써 줘' });
  const reply = asked.stop();
  assert.equal(reply.decision, 'continue');
  assert.deepEqual(rulesOf(reply), ['2:marker-name', '3:marker-name', '4:marker-name']);
  assert.match(reply.reason, /명령 이름은 표지가 아니다.*\[fact src=E1 row=\d+ field=amount value=/);
  silent(asked, 'told once');
  // Nobody asked for markers, or the report only lists the commands it is about.
  silent(session(t, steps));
  silent(session(t, [READ, { write: 'report.md', content: '# 명령\n- 근거 정리: `/lz-evidence`\n- 조사: `/lz-research`\n' }], { ask: '/lz-evidence 근거 표지로 명령을 정리해 줘' }));
});

test('the closing list finds the report while the answer is still being written', async (t) => {
  const c = session(t, [READ, { write: 'report.md', content: RIGHT }]);
  // The write is in the log and its result is not yet.
  const write = c.rows.findLastIndex((row) => row.tool_calls?.[0].name === 'write_to_file');
  c.rows.splice(write + 1);
  c.save();
  let out = '';
  await main(['evidence', 'lines', '--summary', '--conversation', ID], { cwd: c.box.workspace, env: c.env, stdout: { write: (text) => { out += text; } } });
  assert.equal(out, `근거 확인 — 기계 확인 1줄 · 판단 필요 0줄 · 막음 0줄\n${AS_OF}\n`);
});

test('a report that is not UTF-8 is listed as not judged, not passed over', async (t) => {
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS },
    { write: 'report.md', content: '# 결과\n- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]\n' },
    { write: 'notes.md', content: '- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]\n' }]);
  // The same report saved in CP949: `결과` is two bytes a letter, and no UTF-8 at all.
  writeFileSync(join(c.box.workspace, 'report.md'), Buffer.concat([Buffer.from('# '), Buffer.from([0xb0, 0xe1, 0xb0, 0xfa]), Buffer.from('\n- 2 120,000 [fact src=E1 key=id:2 field=amount value=120000]\n')]));
  const run = async (...args) => {
    let out = '';
    const code = await main(['evidence', 'lines', ...args], { cwd: c.box.workspace, env: c.env, stdout: { write: (s) => { out += s; } } });
    return { code, out };
  };
  const { reports } = JSON.parse((await run('--json')).out);
  assert.deepEqual(reports.filter((entry) => entry.report).map((entry) => [entry.report, entry.total, entry.unread ?? null, entry.counts.verified]),
    [['report.md', 0, '보고서가 올바른 UTF-8 글이 아니다.', 0], ['notes.md', 2, null, 1]]);
  assert.match((await run()).out, /^report\.md: 읽지 못해 판정불가 — 보고서가 올바른 UTF-8 글이 아니다\.$/m);
  assert.match((await run('--summary')).out, /^근거 확인 — report\.md: 읽지 못해 판정불가 \(보고서가 올바른 UTF-8 글이 아니다\.\)$/m);
  // Nothing in it could be checked, so nothing in it is sent back.
  assert.deepEqual(c.stop(), {});
});

test('Stop checks a report wherever the host put the conversation: another opened folder, a cwd below the folder, no folder named', (t) => {
  for (const [content, check] of [[WRONG, (c, m) => sentBack(c, BLOCKED, m)], [RIGHT, silent]]) {
    const two = sandbox(t), first = join(two.dir, 'first');
    mkdirSync(first);
    check(session(t, [READ, { write: 'report.md', content }], { box: two, host: { cwd: first, workspacePaths: [first, two.workspace] } }), 'the second opened folder');
    const below = sandbox(t);
    mkdirSync(join(below.workspace, 'src'));
    check(session(t, [READ, { write: 'report.md', content }], { box: below, host: { cwd: join(below.workspace, 'src'), workspacePaths: [below.workspace] } }), 'cwd in a subfolder');
    check(session(t, [READ, { write: 'report.md', content }], { host: {} }), 'a folder that was only mentioned');
  }
});

test('Stop checks a report typed into a shell line, against what had been seen when it was typed', (t) => {
  const typed = (content) => ({ line: `cat > report.md <<'EOF'\n${content}EOF`, files: { 'report.md': content } });
  sentBack(session(t, [READ, typed(WRONG)]), BLOCKED);
  sentBack(session(t, [READ, { line: `mkdir -p out && cd out && cat <<'EOF' | tee report.md\n${WRONG}EOF`, files: { 'out/report.md': WRONG } }]), BLOCKED);
  silent(session(t, [READ, typed(RIGHT), { read: 'transfers.csv', out: TRANSFERS.replace('120000', '130000') }]), 'the file changed after the report');
  // What another program prints into a file is not this conversation's report.
  silent(session(t, [READ, { line: 'grep fact notes.md > out.md', files: { 'out.md': WRONG } }]));
});

test('Stop: a report finished by a shell command may cite what was read before that command', (t) => {
  const count = { line: 'sqlite3 -header case.db "SELECT COUNT(*) AS n FROM transfers"', out: 'n\n3\n' };
  const last = (n) => `- 이체는 ${n}건 [fact src=E2 row=1 field=n value=${n}]\n`;
  const append = (n) => ({ line: `cat >> report.md <<'EOF'\n${last(n)}EOF`, files: { 'report.md': RIGHT + last(n) } });
  silent(session(t, [READ, { write: 'report.md', content: RIGHT }, count, append(3)]));
  sentBack(session(t, [READ, { write: 'report.md', content: RIGHT }, count, append(4)]), ['3:fact-mismatch']);
  silent(session(t, [READ, { write: 'report.md', content: '# 결과\n(개수)\n' }, count, { line: 'python3 fill.py report.md', files: { 'report.md': `# 결과\n${last(3)}` } }]));
});

test('Stop: a report write the person approved is checked, one the person declined is not', (t) => {
  const over = Array.from({ length: 30 }, (_, i) => `## 절 ${i}\n(채울 자리)`).join('\n');
  sentBack(session(t, [READ, { write: 'report.md', content: WRONG, over }]), BLOCKED);
  silent(session(t, [READ, { write: 'report.md', content: RIGHT, over }]));
  const declined = session(t, [READ, { write: 'report.md', content: WRONG, over, status: 'ERROR' }]);
  writeFileSync(join(declined.box.workspace, 'report.md'), WRONG);
  silent(declined);
});

test('Stop checks the markers of every report, however many files were written after it and whatever its subject is called', (t) => {
  const notes = Array.from({ length: 12 }, (_, i) => ({ write: `note-${i}.md`, content: '메모\n' }));
  sentBack(session(t, [READ, { write: 'report.md', content: WRONG }, ...notes]), BLOCKED);
  sentBack(session(t, [READ, { write: 'report.md', content: RIGHT }, ...notes, { write: 'report.md', content: WRONG }]), BLOCKED);
  silent(session(t, [READ, { write: 'report.md', content: WRONG }, ...notes, { write: 'report.md', content: RIGHT }]));
  sentBack(session(t, [READ, { write: 'token-usage.md', content: WRONG }]), BLOCKED);
  silent(session(t, [READ, { write: '.drafts/report.md', content: WRONG }]), 'a dotted folder stays unread');
});

test('sentence rules that run out of time take nothing off what the markers show', (t) => {
  const c = session(t, [READ, { line: 'npm test', out: 'pass 3\n' }, { write: 'report.md', content: WRONG }]);
  const rules = compileClaimRules({ testCommands: ['npm test'], runClaims: ['테스트 통과'] });
  const { workspace } = c.box, bytes = readFileSync(c.transcript);
  const transcript = Object.assign(history(bytes, ID, rules, Infinity, workspace, REPORT_FILE, 0), { bytes });
  assert.equal(transcript.late, true);
  const found = stopFindings({ rows: [{ k: 'write', path: join(workspace, 'report.md') }], read: () => WRONG, rules, transcript, workspace });
  assert.deepEqual(found.flatMap((report) => report.findings.filter((f) => !f.advisory).map((f) => `${f.line}:${f.rule}`)), BLOCKED);
});

test('one row or call the check cannot use does not end the check of the conversation', (t) => {
  for (const spoil of [
    [{ type: 'CHECKPOINT', content: '요약' }],
    [{ step_index: 90, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: {} }] }, { step_index: 91, type: 'GENERIC', status: 'ERROR', content: '' }],
    [{ step_index: 90, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'view_file', args: '{"AbsolutePath": "/x' }] }],
  ]) {
    for (const [content, check] of [[WRONG, (c) => sentBack(c, BLOCKED)], [RIGHT, silent]]) {
      const c = session(t, [READ, { write: 'report.md', content }]);
      c.rows.splice(3, 0, ...spoil);
      c.save();
      check(c);
    }
  }
});

test('the transcript is the one written last where two app folders have the conversation, and a folder without one is passed over', (t) => {
  const app = session(t, [READ, { write: 'report.md', content: WRONG }], { app: 'antigravity' });
  const cli = join(app.box.dir, '.gemini', 'antigravity-cli', 'brain', ID, '.system_generated', 'logs', 'transcript.jsonl');
  mkdirSync(dirname(cli), { recursive: true });
  const rules = compileClaimRules({ testCommands: ['npm test'], runClaims: ['테스트 통과'] });
  const answer = () => commandTranscript(app.box.dir, ID, rules, Infinity, app.box.workspace, REPORT_FILE)?.answer;
  assert.equal(answer(), '보고서를 report.md에 썼습니다.');
  writeFileSync(cli, `${JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', content: '이전 답' })}\n`);
  utimesSync(cli, new Date(0), new Date(0));
  assert.equal(answer(), '보고서를 report.md에 썼습니다.');
  utimesSync(cli, new Date(), new Date(Date.now() + 60_000));
  assert.equal(answer(), '이전 답');
});

test('Stop dates a report by the name its call gave it, not only by the name on disk', { skip: process.platform === 'win32' }, (t) => {
  const changed = { read: 'transfers.csv', out: TRANSFERS.replace('120000', '130000') };
  for (const [content, check] of [[RIGHT, silent], [WRONG, (c) => sentBack(c, BLOCKED)]]) {
    const box = sandbox(t), link = join(box.dir, 'link');
    symlinkSync(box.workspace, link);
    check(session(t, [READ, { write: 'report.md', content }, changed], { box, folder: link }));
  }
});

test('Stop asks this conversation for its own lines only, not for what an earlier one or the user wrote in the same file', (t) => {
  const old = `${RIGHT}- 오타 이ㅆ음\n`;
  const seen = { read: 'report.md', out: old };
  silent(session(t, [seen, { edit: 'report.md', from: '이ㅆ음', to: '있음' }]), 'a typo fixed in an earlier report');
  silent(session(t, [seen, { write: 'report.md', content: old.replace('이다', '입니다').replace('이ㅆ음', '있음') }]), 'the whole file written again in another tone');
  const table = '[fact-table src=E1 cols=id,amount]\n| id | amount |\n|---|---|\n| 1 | 5 |\n- 끝\n';
  silent(session(t, [{ read: 'report.md', out: table }, { edit: 'report.md', from: '- 끝', to: '- 끝.' }]), 'an earlier table');
  // Someone else wrote the file after this conversation did.
  const later = session(t, [{ read: 'notes.txt', out: '메모\n' }, { write: 'report.md', content: '# 메모\n- 정리했다.\n' }]);
  writeFileSync(join(later.box.workspace, 'report.md'), RIGHT);
  silent(later);

  sentBack(session(t, [READ, { read: 'report.md', out: RIGHT }, { edit: 'report.md', from: '120,000원', to: '210,000원' }]), ['2:fact-text-differs'], 'a figure changed beside the old marker');
  sentBack(session(t, [READ, { read: 'report.md', out: '# 결과\n' }, { edit: 'report.md', from: '# 결과\n', to: WRONG }]), BLOCKED, 'a wrong line added to an earlier report');
  const formatted = session(t, [READ, { write: 'report.md', content: WRONG }]);
  writeFileSync(join(formatted.box.workspace, 'report.md'), WRONG.replace('- ', '*   '));
  sentBack(formatted, BLOCKED, 'a formatter changed only the markup');
  // Reading back what the conversation wrote or printed makes nothing another's.
  sentBack(session(t, [READ, { write: 'draft.md', content: WRONG }, { read: 'draft.md', out: WRONG }, { write: 'report.md', content: WRONG }]), [...BLOCKED, ...BLOCKED]);
  sentBack(session(t, [READ, { line: 'python3 gen.py', out: WRONG }, { write: 'report.md', content: WRONG }]), BLOCKED);
  // A conclusion that stands in a source is still the report's own once the report says it.
  sentBack(session(t, [{ read: 'memo.txt', out: '이 사진은 조작되었다.\n' }, { write: 'report.md', content: '# 결과\n이 사진은 조작되었다.\n' }], { ask: '이 사진이 진본인지 봐 줘' }), ['2:verdict-overreach']);
});

test('Stop: an answer that shows an earlier report, a pasted line or the marker guide is not held to its markers', (t) => {
  const line = RIGHT.split('\n')[1];
  silent(session(t, [{ read: 'report.md', out: RIGHT }], { ask: '보고서를 보여 줘', answer: RIGHT }));
  silent(session(t, [], { ask: `이 줄이 무슨 뜻이야?\n${line}`, answer: `값을 표지로 댄 줄입니다.\n${line}` }));
  silent(session(t, [{ line: 'lazyel evidence guide', out: `쓰는 법\n${line}\n` }], { ask: '표지 쓰는 법을 알려 줘', answer: line }));
  sentBack(session(t, [READ], { answer: WRONG }), BLOCKED);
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

// A conversation whose one read is long, and its log as the host writes it (agy 1.6.1): the compact
// `transcript.jsonl` cuts the long result and says so, `transcript_full.jsonl` has the same steps whole.
const PAY = `id,paid\n${Array.from({ length: 400 }, (_, i) => `${i + 1},${(i + 1) * 100}`).join('\n')}\n`;
const jsonl = (rows) => `${rows.map((row) => (typeof row === 'string' ? row : JSON.stringify(row))).join('\n')}\n`;
const compactRow = (row) => ((row.content ?? '').length > 2000
  ? { ...row, content: `${row.content.slice(0, 900)}\n<truncated ${row.content.length - 1800} bytes>\n${row.content.slice(-900)}`, truncated_fields: ['content'] } : row);
function twoLogs(t, paid, { compact = (rows) => rows, full = jsonl } = {}) {
  const c = session(t, [{ read: 'pay.csv', out: PAY },
    { write: 'report.md', content: `# 결과\n- 전체 400건 [fact op=count src=E1 value=400]\n- 200번 지급액은 ${paid}원 [fact src=E1 key=id:200 field=paid value=${paid}]\n` }]);
  const whole = full(structuredClone(c.rows));
  writeFileSync(c.transcript, jsonl(compact(c.rows.map(compactRow))));
  if (whole !== null) writeFileSync(join(dirname(c.transcript), 'transcript_full.jsonl'), whole);
  return c;
}

test('the check reads the host\'s full transcript where the compact one cut a result short', (t) => {
  const torn = (at) => (rows) => rows.map((row, i) => (i === at ? '{"step_index": 4, "ty' : row));
  for (const [how, logs] of Object.entries({
    'both whole': {},
    'the full copy one step behind': { full: (rows) => jsonl(rows.slice(0, -1)) },
    'the full copy still being written': { full: (rows) => jsonl(rows).slice(0, -30) },
    'a torn row in the full copy': { full: (rows) => jsonl(torn(3)(rows)) },
    'a torn row in the compact one': { compact: torn(3) },
  })) {
    silent(twoLogs(t, 20000, logs), how);
    sentBack(twoLogs(t, 20100, logs), ['3:fact-mismatch'], how);
  }
});

test('a result neither copy of the transcript has whole is undecided, not wrong', (t) => {
  for (const full of [() => null, (rows) => jsonl(rows.map((row) => (row.content === PAY ? { ...row, content: PAY.replace(/^(\d+),/gm, '9$1,') } : row)))]) {
    silent(twoLogs(t, 20000, { full }));
    silent(twoLogs(t, 20100, { full }));
  }
  // A line that cites another, readable result is still checked.
  const c = session(t, [READ, { read: 'pay.csv', out: PAY }, { write: 'report.md', content: WRONG }]);
  writeFileSync(c.transcript, jsonl(c.rows.map(compactRow)));
  sentBack(c, BLOCKED);
});

test('a blank or torn line costs only what it held, and a lost call ends the check', (t) => {
  const spoiled = (content, at, line, steps = [READ, { line: 'sqlite3 -header case.db "SELECT COUNT(*) AS n FROM t"', out: 'n\n3\n' }]) => {
    const c = session(t, [...steps, { write: 'report.md', content }]);
    const rows = [...c.rows];
    rows.splice(at, line === '' ? 0 : 1, line);
    writeFileSync(c.transcript, jsonl(rows));
    return c;
  };
  const TORN = '{"step_index": 4, "type": "GENE';
  for (const [at, line] of [[3, ''], [4, TORN]]) {
    silent(spoiled(RIGHT, at, line));
    sentBack(spoiled(WRONG, at, line), BLOCKED);
  }
  silent(spoiled(WRONG, 2, TORN), 'the result the report cites is the lost one');
  silent(spoiled(WRONG, 3, TORN), 'a lost call: the ids after it are not known');
  // A lost `cmp` result is not the answer "no difference".
  silent(spoiled('# 결과\n두 파일은 다르다.\n', 2, TORN, [{ line: 'cmp a.bin b.bin', out: 'a.bin b.bin differ: byte 3, line 1\n', code: 1 }]));
});

test('Stop takes no line for this conversation\'s from an edit that failed', (t) => {
  const failed = { edit: 'report.md', from: '정리', to: WRONG, status: 'ERROR' };
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'report.md'), WRONG);
  silent(session(t, [READ, failed], { box }), 'the person\'s own report');
  const c = session(t, [READ, { write: 'report.md', content: '# 결과\n- 정리했다.\n' }, failed]);
  writeFileSync(join(c.box.workspace, 'report.md'), WRONG);
  silent(c, 'the person put the refused text in');
});

test('without the hook\'s own list the transcript says which reports were written, by a tool or in a shell line', (t) => {
  const unlisted = (c) => { rmSync(join(c.box.home, 'hook-activity'), { recursive: true }); return c; };
  const typed = { line: `cat > report.md <<'EOF'\n${WRONG}EOF`, files: { 'report.md': WRONG } };
  sentBack(unlisted(session(t, [READ, { write: 'report.md', content: WRONG }])), BLOCKED);
  sentBack(unlisted(session(t, [READ, typed])), BLOCKED);
  silent(unlisted(session(t, [READ, { ...typed, status: 'ERROR' }])), 'a line that did not run');
  silent(unlisted(session(t, [READ, { write: 'secrets/report.md', content: WRONG }])));
});

test('a protected name that links elsewhere, and a report of a closed protected run, stay unread', { skip: process.platform === 'win32' }, (t) => {
  const linked = sandbox(t);
  for (const name of ['secrets', 'plain']) mkdirSync(join(linked.workspace, name));
  symlinkSync(join(linked.workspace, 'plain'), join(linked.workspace, 'secrets', 'in'));
  silent(session(t, [READ, { write: 'secrets/in/report.md', content: WRONG }], { box: linked }));

  const box = sandbox(t);
  const file = join(openRun(context(box, { model: NEON }), { task: '보고서를 써 줘' }).dir, 'run.json');
  const change = (edit) => { const run = JSON.parse(readFileSync(file, 'utf8')); edit(run); writeFileSync(file, JSON.stringify(run)); };
  change((run) => { run.classification.protected = { is: true, hits: [] }; });
  const c = session(t, [READ, { write: 'report.md', content: WRONG }], { box });
  change((run) => { run.state = 'closed'; });
  silent(c);
});

test('reading a report again, or listing its lines, does not date it later', (t) => {
  const early = '# 결과\n- 이체는 3건 [fact src=E2 row=1 field=n value=3]\n';
  const count = { line: 'sqlite3 -header case.db "SELECT COUNT(*) AS n FROM transfers"', out: 'n\n3\n' };
  for (const line of ['grep -c fact report.md', 'lazyel evidence lines report.md']) {
    sentBack(session(t, [READ, { write: 'report.md', content: early }, count, { line, out: '1\n' }]), ['2:evidence-unknown'], line);
  }
});

test('with a line to send back, Stop does not run the sentence rules: their notes would be said nowhere', (t) => {
  const c = session(t, [READ, { write: 'report.md', content: WRONG }]);
  const rules = compileClaimRules({ testCommands: ['npm test'], runClaims: ['테스트 통과'] });
  const { workspace } = c.box;
  let asked = 0;
  const check = (text, seen) => {
    const transcript = commandTranscript(c.box.dir, ID, rules, Infinity, workspace, REPORT_FILE);
    const { whole } = transcript;
    transcript.whole = () => { asked += 1; return whole(); };
    stopFindings({ rows: [{ k: 'write', path: join(workspace, 'report.md') }], read: () => text, rules, transcript, workspace, seen });
    return asked;
  };
  assert.equal(check(WRONG), 0);
  assert.equal(check(RIGHT), 1);
  assert.equal(check(WRONG, () => {}), 2, 'the listing shows every line');
});

test('lazyel evidence lines reads a report of this conversation outside the folder it runs in', async (t) => {
  const box = sandbox(t), second = join(box.dir, 'second');
  mkdirSync(second);
  const c = session(t, [READ, { write: 'report.md', content: RIGHT }, { write: join(second, 'report.md'), content: WRONG }, { write: join(second, 'secrets', 'report.md'), content: WRONG }],
    { box, host: { cwd: box.workspace, workspacePaths: [box.workspace, second] } });
  const lines = async (...args) => {
    let out = '';
    const code = await main(['evidence', 'lines', ...args, '--json', '--conversation', ID], { cwd: box.workspace, env: c.env, stdout: { write: (s) => { out += s; } } });
    return { code, blocked: JSON.parse(out).reports.filter((entry) => entry.file).map((entry) => [entry.report, entry.counts.block]) };
  };
  // Two reports of one name: the one outside is given by its whole path.
  const there = join(second, 'report.md');
  assert.deepEqual(await lines(), { code: 1, blocked: [['report.md', 0], [there, 1]] });
  assert.deepEqual(await lines(there), { code: 1, blocked: [[there, 1]] });
  assert.deepEqual(await lines('report.md'), { code: 0, blocked: [['report.md', 0]] });
});

test('lazyel evidence lines finds the conversation and its report in a sandbox that hides the homes', async (t) => {
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS },
    { write: 'report.md', content: '# 결과\n- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]\n' }]);
  let out = '';
  // No notes of the hook, and no folder that says which conversation is running: the host's variable does.
  const env = { ...c.env, LAZYEL_HOME: join(c.box.dir, 'unseen'), ANTIGRAVITY_CONVERSATION_ID: ID };
  await main(['evidence', 'lines', '--summary'], { cwd: c.box.workspace, env, stdout: { write: (s) => { out += s; } } });
  assert.match(out, /기계 확인 1줄 · 판단 필요 0줄 · 막음 0줄/);
});
