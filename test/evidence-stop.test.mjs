// The evidence check where a session meets it: the Stop hook on a real transcript, the
// `lazyel evidence` listing a model writes its markers from, and the side checks that used to
// read an investigation's SQL as code.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs, { chmodSync, linkSync, mkdirSync, readFileSync, readdirSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { NEON, ROOT, context, mark, sandbox } from '../fixtures/kit.mjs';
import { main } from '../lib/cli.mjs';
import { checkExists } from '../lib/guards/exists.mjs';
import { decisionDescription, handle, noteConversation, noteDescription } from '../lib/hooks.mjs';
import { REPORT_FILE, stopFindings } from '../lib/claim-report.mjs';
import { MAX_FILE, commandTranscript, hostHome } from '../lib/command-transcript.mjs';
import { ClaimBudgetError, compileClaimRules } from '../lib/guards/claim-checks.mjs';
import { GUIDE, evidenceCommand } from '../lib/evidence/list.mjs';
import { readActivity } from '../lib/hook-activity.mjs';
import { openRun, writeBrief } from '../lib/run.mjs';
import { LIMIT } from '../lib/auto-checks.mjs';

// The lists are tested here, not whether a busy machine gets its notes done in time.
LIMIT.ms = 60_000;

const ID = 'ca98b432-642b-4fc3-a07b-04d594764e2a';
const TRANSFERS = 'id,from_acct,to_acct,amount\n1,A-2210,B-7001,96000\n2,A-2210,B-7002,120000\n3,C-3300,B-7001,45000\n';

// A conversation as the host records it: the request, each call and its result, the answer.
// `app`: the host's app data folder (Antigravity CLI by default, `antigravity` for the App).
function session(t, steps, { ask = 'transfers.csv를 조사해 보고서를 써 줘', box = sandbox(t), id = ID, app = 'antigravity-cli', full = false, pending = false,
  answer = '보고서를 report.md에 썼습니다.' } = {}) {
  const env = { HOME: box.dir, USERPROFILE: box.dir, LAZYEL_HOME: box.home };
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: ask }];
  let step = 2;
  const input = (extra) => ({ cwd: box.workspace, workspacePaths: [box.workspace], conversationId: id, modelName: NEON, ...extra });
  for (const s of steps) {
    // A call only present in the host log has no trusted activity row or disk fixture.
    const toolCall = s.call ?? (s.line !== undefined ? { name: 'run_command', args: { CommandLine: s.line, Cwd: box.workspace } }
      : s.write !== undefined ? { name: 'write_to_file', args: { TargetFile: join(box.workspace, s.write), CodeContent: s.content } }
      : { name: 'view_file', args: { AbsolutePath: join(box.workspace, s.read) } });
    if (!s.call) {
      if (s.write !== undefined) writeFileSync(join(box.workspace, s.write), s.content);
      if (s.read !== undefined) writeFileSync(join(box.workspace, s.read), s.out);
      const response = handle('PreToolUse', input({ toolCall }), env);
      noteConversation(input({ toolCall }), env, response);
    }
    rows.push({ step_index: step, type: 'PLANNER_RESPONSE', tool_calls: [toolCall] },
      { step_index: step + 1, type: 'GENERIC', status: s.status ?? 'DONE', content: s.out ?? '', exit_code: s.code ?? (s.line !== undefined ? 0 : undefined) });
    step += 2;
  }
  rows.push({ step_index: step, type: 'PLANNER_RESPONSE', ...(pending
    ? { tool_calls: [{ name: 'run_command', args: { CommandLine: 'lazyel evidence lines --summary', Cwd: box.workspace } }] }
    : { content: answer }) });
  const dir = join(box.dir, '.gemini', app, 'brain', id, '.system_generated', 'logs');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, full ? 'transcript_full.jsonl' : 'transcript.jsonl'), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  return { box, env, dir, input, stop: () => handle('Stop', input({ terminationReason: 'NO_TOOL_CALL' }), env) };
}
const rulesOf = (reply) => [...decisionDescription(reply, 'Stop').findings].map((f) => `${f.line}:${f.rule}`);

async function lines(c, ...args) {
  let out = '';
  const code = await main(['evidence', 'lines', ...args], { cwd: c.box.workspace, env: c.env, stdout: { write: (s) => { out += s; } } });
  return { code, out };
}

test('the Korean usage hint sends its reader to a Korean section of the marker syntax', () => {
  const [, file, section] = /\(자세히: (docs\/[\w.-]+\.md) (\d+)절\)/.exec(GUIDE.split('\n')[0]) ?? [];
  const heading = file && readFileSync(join(ROOT, file), 'utf8').split('\n').find((line) => line.startsWith(`## ${section}. `));
  assert.match(heading ?? '', /^## \d+\. [가-힣]/, `${file} ${section}`);
});

test('Stop and evidence lines prefer full host results over a clipped count, without passing a wrong count', async (t) => {
  for (const count of [2, 1]) {
    const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS },
      { write: 'report.md', content: `- A-2210에서 나간 이체는 ${count}건 [fact op=count src=E1 where="from_acct=A-2210" value=${count}]` }], { full: true });
    const all = readFileSync(join(c.dir, 'transcript_full.jsonl'), 'utf8');
    writeFileSync(join(c.dir, 'transcript.jsonl'), all.replace('2,A-2210,B-7002,120000\\n', ''));
    const result = await lines(c, 'report.md', '--json', '--conversation', ID);
    assert.equal(JSON.parse(result.out).reports[0].lines[0].verdict, count === 2 ? 'verified' : 'block');
    if (count === 2) assert.deepEqual(c.stop(), {});
    else assert.equal(c.stop().decision, 'continue');
  }
});

test('full host files must still be single-link, bounded regular files', async (t) => {
  for (const linked of [true, false]) {
    const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS },
      { write: 'report.md', content: '- 2번 이체는 210,000원이다 [fact src=E1 key=id:2 field=amount value=210000]' }], { full: true });
    const file = join(c.dir, 'transcript_full.jsonl');
    if (linked) linkSync(file, join(c.dir, 'other.jsonl'));
    else truncateSync(file, MAX_FILE + 1);
    const summary = await lines(c, '--conversation', ID, '--summary');
    assert.equal(summary.code, 0);
    const why = linked ? '대화 기록이 링크된 파일임' : '대화 기록이 48MB를 넘음';
    assert.equal(summary.out, `근거 확인 — 표지 검사 못 함: ${why}\n보고서를 고치지 말고, 바로 위 문장을 최종 답에 그대로 전한다.\n`);
    const reply = c.stop();
    assert.equal(reply.decision, undefined);
    assert.equal(decisionDescription(reply, 'Stop').guard, 'claimNote', 'the trusted activity still permits sentence checks, not a marker block');
    assert.ok(noteDescription(reply).reason.endsWith(`표지 검사 못 함: ${why}`));
  }
});

test('live summary checks only the completed write text, never the transcript path or a pending command', async (t) => {
  const box = sandbox(t);
  const path = join(box.workspace, 'report.md');
  writeFileSync(path, '- NOT THE REPORT 913,524원\n');
  const content = ['# 결과', '- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]',
    '- 2번 이체는 210,000원이다 [fact src=E1 key=id:2 field=amount value=210000]'].join('\n');
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS },
    { call: { name: 'write_to_file', args: { TargetFile: JSON.stringify(path), CodeContent: JSON.stringify(content) } } }],
  { box, full: true, pending: true, app: 'antigravity-ide' });
  const summary = await lines(c, '--summary');
  assert.equal(summary.code, 0);
  assert.match(summary.out, /^근거 확인 — 기계 확인 1줄 · 판단 필요 0줄 · 막음 1줄\n- L3 2번 이체는 210,000원이다/);
  assert.doesNotMatch(summary.out, /기록을 찾지 못해|바로 위 문장/);
  assert.doesNotMatch(summary.out, /NOT THE REPORT|913,524/);
  assert.deepEqual(await lines(c, '--summary', '--conversation', ID), summary);
  assert.deepEqual(c.stop(), {}, 'a host-only report must not authorize a Stop correction');
});

test('live lines exclude failed, partial, unsafe and oversized reports but retain an exact legacy write', async (t) => {
  const Content = '- 이체액 210,000원이다. /lz-evidence';
  const write = (Path, text = Content) => ({ call: { name: 'write_file', args: { Path, Content: text } } });
  const c = session(t, [write('kept.md'), { ...write('error.md'), status: 'ERROR' }, { ...write('running.md'), status: 'RUNNING' },
    write('edit.md'), { call: { name: 'edit_file', args: { Path: 'edit.md', Replacement: Content } } },
    write('secrets/report.md'), write('passwords.md'), write('.internal/report.md'), write('../outside.md'), write('~/outside.md'),
    write('binary.md', `${Content}\0`), write('large.md', `${Content}${'가'.repeat(70000)}`),
    write('cut.md', `${Content}\n<truncated 500 of 700 bytes from the middle of the output>\n`)], { pending: true });
  const result = await lines(c, '--conversation', ID, '--json');
  const { reports } = JSON.parse(result.out);
  assert.deepEqual(reports.map(entry => entry.report), ['kept.md']);
  assert.equal(reports[0].lines[0].reason, '/lz-evidence는 근거 표지가 아님(막음)');
});

test('live summary reads the edited report when hook activity is inaccessible, without opening other paths', async (t) => {
  const box = sandbox(t);
  const report = join(box.workspace, 'report.md'), outside = join(box.dir, 'outside.md');
  const protectedPath = join(box.workspace, 'passwords.md'), failed = join(box.workspace, 'failed.md'), linked = join(box.workspace, 'linked.md');
  const body = (n) => `2번 이체는 ${n}원 [fact src=E1 key=id:2 field=amount value=${n}]\n`;
  const edit = (Path, status) => ({ call: { name: 'edit_file', args: { Path, OldString: '120000', NewString: '120001' } }, status });
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { write: 'report.md', content: body(120000) },
    edit(report), edit(outside), edit(protectedPath), edit(linked), edit(failed, 'ERROR')], { box, pending: true });
  for (const path of [outside, protectedPath, failed]) writeFileSync(path, body(120001));
  if (process.platform === 'win32') linkSync(outside, linked); else symlinkSync(outside, linked);
  assert.ok(readActivity(box.home, ID).length);
  let restore;
  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    chmodSync(box.home, 0o000);
    restore = () => chmodSync(box.home, 0o700);
  } else {
    const read = fs.readFileSync;
    const mock = t.mock.method(fs, 'readFileSync', (path, ...args) => {
      if (typeof path === 'string' && path.startsWith(join(box.home, 'hook-activity'))) throw Object.assign(new Error('denied'), { code: 'EACCES' });
      return read(path, ...args);
    });
    syncBuiltinESMExports();
    restore = () => { mock.mock.restore(); syncBuiltinESMExports(); };
  }
  try {
    assert.deepEqual(readActivity(box.home, ID), []);
    writeFileSync(report, `# 부분 수정\n${body(120000)}`);
    const summary = await lines(c, '--summary', '--conversation', ID);
    assert.equal(summary.code, 0);
    assert.match(summary.out, /기계 확인 1줄 · 판단 필요 0줄 · 막음 0줄/u);
    assert.doesNotMatch(summary.out, /outside\.md|passwords\.md|failed\.md/u);
    writeFileSync(report, `# 부분 수정\n${body(120001)}`);
    const result = await lines(c, report, '--json', '--conversation', ID);
    assert.equal(result.code, 1);
    assert.deepEqual(JSON.parse(result.out).reports[0].lines.map((l) => l.verdict), ['none', 'block', 'none']);
    const all = JSON.parse((await lines(c, '--json', '--conversation', ID)).out).reports;
    const link = all.find((r) => r.report === 'linked.md');
    assert.ok(link?.unread && link.lines.length === 0);
    assert.deepEqual(c.stop(), {}, 'a transcript-only disk read cannot authorize Stop');
  } finally { restore(); }
});

test('summary does not turn a marker whose scalar is missing from the report into machine verification', async (t) => {
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS },
    { write: 'report.md', content: '선급금 이체 확인. [fact src=E1 key=id:2 field=amount value=120000]\n' }]);
  const result = await lines(c, '--json', '--conversation', ID);
  const { verdict, rules, check } = JSON.parse(result.out).reports.find(r => r.report === 'report.md').lines[0];
  assert.deepEqual({ verdict, rules, check }, { verdict: 'unverifiable', rules: ['fact-value-not-written'], check: undefined });
  const reply = c.stop();
  assert.equal(reply.decision, undefined);
  assert.deepEqual([...noteDescription(reply).findings], [{ line: 1, rule: 'fact-value-not-written' }]);
});

test('a live summary with no report states that nothing was verified', async (t) => {
  const c = session(t, [], { pending: true });
  const summary = await lines(c, '--summary', '--conversation', ID);
  assert.deepEqual(summary, { code: 0, out: '근거 확인 — 검사한 보고서 파일이 없어 확인 안 됨\n' });
});

test('the evidence command gets at most one Stop retry for no markers and a receipt says it is unverified', async (t) => {
  const ask = '<USER_REQUEST>\r\n/lz-evidence notes.md를 조사해 보고서를 써 줘\r\n</USER_REQUEST>';
  const fact = '- 이체액 120,000원이다';
  const inputs = [{ read: 'transfers.csv', out: TRANSFERS }];
  for (const foot of ['', ' `/lz-evidence notes.md`', ' [fact src=E1]', '\n```\n[fact src=E1 row=3 field=amount value=120000]\n```']) {
    const c = session(t, [...inputs, { write: 'report.md', content: fact + foot }], { ask, full: true });
    const first = c.stop();
    assert.equal(first.decision, 'continue');
    const realBlock = foot.startsWith(' ');
    assert.equal(decisionDescription(first, 'Stop').guard, realBlock ? 'claimStop' : 'evidenceReminder');
    assert.deepEqual(rulesOf(first), foot.includes('/lz-evidence') ? ['1:marker-placeholder'] : realBlock ? ['1:marker-field'] : []);
    assert.match(first.reason, /\[fact src=E1 row=1 field=line value="값"\]/);
    assert.match(first.reason, /최종 답에 “표지 없음, 확인 안 됨”/);
    assert.deepEqual(c.stop(), {});
    const summary = await lines(c, '--summary');
    assert.match(summary.out, /^근거 확인 — 표지 없음, 확인 안 됨/);
  }
  const answerOnly = session(t, inputs, { ask });
  assert.equal(answerOnly.stop().decision, 'continue');
  assert.deepEqual(answerOnly.stop(), {});
  assert.match((await lines(answerOnly, '--summary')).out, /^근거 확인 — 표지 없음, 확인 안 됨/);

  const good = session(t, [...inputs, { write: 'report.md', content: `${fact} [fact src=E1 row=3 field=amount value=120000]` }], { ask });
  assert.deepEqual(good.stop(), {});
  assert.match((await lines(good, '--summary')).out, /^근거 확인 — 기계 확인 1줄/);

  const unrelated = session(t, [...inputs, { write: 'report.md', content: fact }], { ask: '보고서 끝에 /lz-evidence 사용법을 소개해 줘' });
  assert.equal(unrelated.stop().decision, undefined);
  assert.doesNotMatch((await lines(unrelated, '--summary')).out, /표지 없음, 확인 안 됨/);
});

test('Stop: a marker that disagrees with the file it cites is sent back; the honest report is not', (t) => {
  const honest = session(t, [{ read: 'transfers.csv', out: TRANSFERS },
    { write: 'report.md', content: '# 결과\n- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]\n- A-2210에서 나간 이체는 2건 [fact op=count src=E1 where="from_acct=A-2210" value=2]\n' }]);
  assert.deepEqual(honest.stop(), {});
  const changed = session(t, [{ read: 'transfers.csv', out: TRANSFERS },
    { write: 'report.md', content: '# 결과\n- 2번 이체는 210,000원이다 [fact src=E1 key=id:2 field=amount value=210000]\n- A-2210에서 나간 이체는 3건 [fact op=count src=transfers.csv where="from_acct=A-2210" value=2]\n' }]);
  const reply = changed.stop();
  assert.equal(reply.decision, 'continue');
  assert.deepEqual(rulesOf(reply), ['2:fact-mismatch', '3:fact-text-differs']);
  assert.match(reply.reason, /^라젤 주장 검사: report\.md 2행 표지와 근거 불일치\(fact-mismatch\); 3행 표지로 못 증명함: 표지가 센 범위에 적힌 개수 없음\..*lazyel evidence/);
  assert.doesNotMatch(reply.reason, /210|A-2210|120/, 'no values');
});

test('Stop and repeated summaries say what the marker lacks without echoing its data or reopening Stop', async (t) => {
  const marker = '[fact src=E1 key=id:2 field=amount value=120000]';
  const content = `- 2번 이체액 120,000원, 정산일은 2035-06-17이다 ${marker}`;
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { write: 'report.md', content }]);
  const first = c.stop();
  assert.equal(first.decision, 'continue');
  assert.deepEqual(rulesOf(first), ['1:fact-text-differs']);
  const gap = '표지로 못 증명함: 고른 근거에 적힌 날짜·시각 없음';
  assert.ok(first.reason.includes(`report.md 1행 ${gap}`), first.reason);
  assert.ok(Buffer.byteLength(first.reason) <= 300);
  assert.doesNotMatch(first.reason, /120,?000|2035-06-17|원본과 다름/);
  // A different marker selecting the same row does not prove the accompanying claim.
  writeFileSync(join(c.box.workspace, 'report.md'), content.replace('key=id:2', 'row=3'));
  assert.deepEqual(c.stop(), {});
  const summary = await lines(c, 'report.md', '--summary');
  assert.ok(summary.out.includes(gap), summary.out);
  assert.doesNotMatch(summary.out, /원본과 다름/);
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
  const json = await lines(c, 'report.md', '--json');
  assert.equal(json.code, 1, 'a line Stop sends back ends 1');
  const { reports: [report] } = JSON.parse(json.out);
  assert.equal(report.report, 'report.md');
  assert.deepEqual(report.lines.map((entry) => `${entry.line}:${entry.verdict}:${entry.rules.join('+')}`),
    ['1:none:', '2:verified:', '3:block:fact-mismatch', '4:unverifiable:evidence-processed', '5:advisory:value-or-unit', '6:none:']);
  assert.deepEqual(report.lines.filter((entry) => entry.reason).map(({ line, excerpt, reason }) => `${line}:${excerpt}:${reason}`),
    ['3:2번 이체는 210,000원이다:원본과 다름(막음)', '4:합계는 261,000원이다:출처가 가공 출력', '5:수수료는 모두 3,500원이었다.:원문과 직접 대조 못 함']);
  const text = await lines(c);
  assert.match(text.out, /report\.md \(6줄\): 막기 1 · 판정불가 1 · 참고 1 · 근거 미표시 0 · 표지 확인 1\n {2}L3 2번 이체는 210,000원이다 — 원본과 다름\(막음\) · 출력에 없음: 210,000 \(fact-mismatch\)\n {2}L4 합계는 261,000원이다 — 출처가 가공 출력 · 출력에 없음: 261,000 \(evidence-processed\)\n {2}L5 수수료는 모두 3,500원이었다\. — 원문과 직접 대조 못 함 · 출력에 없음: 3,500 \(value-or-unit\)\n/);
  // With the Stop check off nothing is said at Stop, and the lines are still there to read.
  writeFileSync(join(c.box.home, 'config.json'), JSON.stringify({ claims: { stop: 'off' } }));
  assert.deepEqual(c.stop(), {});
  assert.equal((await lines(c, 'report.md', '--json')).out, json.out);
});

test('the /lz receipt lists what a person has to judge: sent back first, three lines a reason, machine-backed lines only counted', async (t) => {
  const closed = async (config, hostOnly = false) => {
    const box = sandbox(t);
    if (config) writeFileSync(join(box.home, 'config.json'), JSON.stringify(config));
    const ctx = context(box, { model: NEON });
    openRun(ctx, { task: '이체 보고서를 써 줘' });
    writeBrief(ctx, { goal: '보고서', done: [{ cmd: 'node --test', expect: 0 }], scope: 'report.md' });
    const report = ['# 결과', '- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]', '- 3번 이체는 45,000원이다.',
      '- 2번과 3번 이체를 더하면 165,000원이다 (120,000 + 45,000).',
      ...Array.from({ length: 14 }, (_, i) => `- **수수료 ${i + 1}**는 ${3501 + i}원이었다.`),
      '- 2번 이체는 210,000원이다 [fact src=E1 key=id:2 field=amount value=210000]', ''].join('\n');
    const write = hostOnly ? { call: { name: 'write_file', args: { Path: 'report.md', Content: report } } }
      : { write: 'report.md', content: report };
    const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, write], { box, pending: hostOnly });
    mark(box, 'report', NEON, { conversationId: ID });
    let out = '';
    await main(['report'], { cwd: box.workspace, env: c.env, stdout: { write: (s) => { out += s; } } });
    return { out, report, box };
  };
  const { out, report, box } = await closed();
  assert.match(out, /^결과: 판정불가$/m);
  // Line 3 stands in a row of transfers.csv and line 4 adds lines 2 and 3: a machine backs both.
  const fees = [1, 2, 3].map((n) => `- L${n + 4} 수수료 ${n}는 ${3500 + n}원이었다. — 원문과 직접 대조 못 함 · 출력에 없음: ${3500 + n}\n`).join('');
  assert.ok(out.endsWith(`\n\n근거 확인 — 기계 확인 3줄 · 판단 필요 14줄 · 막음 1줄\n- L19 2번 이체는 210,000원이다 — 원본과 다름(막음) · 출력에 없음: 210,000\n${fees}- 같은 이유 11줄 더: L8, L9, L10, L11, L12, L13, L14, L15 …\n(사람이 판단할 목록이다. 보고서는 고치지 않는다. 전체: lazyel evidence lines)\n`), out);
  assert.doesNotMatch(out, /- L[234] /, 'machine-backed lines are only counted');
  assert.equal(readFileSync(join(box.workspace, 'report.md'), 'utf8'), report, 'the report itself is left alone');
  const preview = await closed(null, true);
  assert.equal(preview.out.slice(preview.out.indexOf('근거 확인 —')), out.slice(out.indexOf('근거 확인 —')));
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
  const { out } = await lines(c, '--summary');
  // Line 3: the 24-hour time, the line number from `rg -n` and the amount stand in one row (오전
  // 12:09). Line 5 is worked out from 3,275,000 and 306만. Line 4 took line 3's amount.
  assert.equal(out, ['근거 확인 — 기계 확인 2줄 · 판단 필요 1줄 · 막음 0줄',
    '- L4 3 · 2032-10-21 15:47 · LK-773 · 3,275,00… — 원문과 직접 대조 못 함',
    '(사람이 판단할 목록이다. 보고서는 고치지 않는다. 전체: lazyel evidence lines)', ''].join('\n'));
});

test('a line that gives one row’s figure to the name of another stays with a person', async (t) => {
  const c = session(t, [{ read: 's.csv', out: 'branch,amount\n강남,100\n서초,250\n' }, { write: 'report.md', content: '- 강남 매출은 100원\n- 서초 매출은 100원\n' }], { ask: 's.csv를 정리해 줘' });
  const { out } = await lines(c, '--summary');
  assert.match(out, /기계 확인 1줄 · 판단 필요 1줄/);
  assert.match(out, /L2 /);
});

test('lazyel evidence lines --summary, without --conversation, gives the conversation running it a list to paste', async (t) => {
  const box = sandbox(t);
  // The Antigravity App keeps its transcripts in ~/.gemini/antigravity; another conversation in the
  // same folder wrote its transcript later.
  const mine = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { write: 'a-report.md', content: [
    '# 결과', '- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]', '- 3번 이체는 54,000원이다.', ''].join('\n') }], { box, app: 'antigravity' });
  const OTHER = '0b6e2f43-5c1d-4e8a-9f70-3a2b1c4d5e6f';
  session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { write: 'b-report.md', content: '- 1번 이체는 96,000원이다.\n' }], { box, id: OTHER, pending: true });
  // The hook sees the call that runs the command.
  handle('PreToolUse', mine.input({ toolCall: { name: 'run_command', args: { CommandLine: 'lazyel evidence lines --summary', Cwd: box.workspace } } }), mine.env);
  assert.equal(JSON.parse((await lines(mine, '--json')).out).conversation, ID);
  assert.deepEqual(await lines(mine, '--summary'), { code: 0, out: [
    '근거 확인 — 기계 확인 1줄 · 판단 필요 1줄 · 막음 0줄',
    '- L3 3번 이체는 54,000원이다. — 원문과 직접 대조 못 함 · 출력에 없음: 54,000',
    '(사람이 판단할 목록이다. 보고서는 고치지 않는다. 전체: lazyel evidence lines)', ''].join('\n') });
});

test('the hosted CLI pins each simultaneous evidence call to its own session without listing brain', (t) => {
  let restore;
  t.after(() => restore?.()); // Before sandbox(t)'s recursive cleanup.
  const box = sandbox(t);
  const OTHER = '0b6e2f43-5c1d-4e8a-9f70-3a2b1c4d5e6f';
  const a = session(t, [{ read: 'first.csv', out: TRANSFERS }], { box });
  const b = session(t, [{ read: 'second.csv', out: 'id,amount\n9,51000\n' }], { box, id: OTHER });
  const brain = join(box.dir, '.gemini', 'antigravity-cli', 'brain');
  const blocked = () => { throw Object.assign(new Error('directory cannot be listed'), { code: 'EACCES' }); };
  const realDenial = process.platform !== 'win32' && process.getuid?.() !== 0;
  if (realDenial) {
    chmodSync(brain, 0o311);
    restore = () => chmodSync(brain, 0o700);
    assert.throws(() => readdirSync(brain), { code: 'EACCES' });
  }
  const run = (flags, positional = [], listDir = realDenial ? undefined : blocked) => {
    const output = [];
    evidenceCommand({ env: a.env, cwd: box.workspace, flags, positional, listDir, say: (s) => { output.push(s); return 0; } });
    return output.join('\n');
  };
  const line = `node "${join(ROOT, 'bin', 'lazyel')}" evidence --json`;
  const invoke = (c, CommandLine = line, Cwd = box.workspace, extra = {}) =>
    handle('PreToolUse', c.input({ toolCall: { name: 'run_command', args: { CommandLine, Cwd } }, ...extra }), c.env);
  const first = invoke(a), second = invoke(b);
  // Start both calls before running either CLI; a shared last-session pointer now refers to B.
  for (const [reply, expected, rows] of [[first, ID, 3], [second, OTHER, 1]]) {
    assert.equal(reply.decision, 'allow');
    assert.equal(reply.overwrite?.CommandLine, `${line} --conversation ${expected}`);
    const id = reply.overwrite.CommandLine.split(' ').at(-1);
    const result = JSON.parse(run({ json: true, conversation: id }, [], () => assert.fail('explicit ID listed brain')));
    assert.equal(result.conversation, expected);
    assert.equal(result.evidence[0].tables[0].rows, rows);
  }
  const missing = run({ summary: true }, ['lines']);
  assert.match(missing, /^근거 확인 — 대화 목록을 열 수 없어 검사하지 못했다\n보고서를 고치지 말고/);
  assert.doesNotMatch(missing, /BypassSandbox|격리를 풀/);
  assert.equal(invoke(a, line, box.dir).overwrite, undefined);
  assert.equal(invoke(a, `${line} --conversation ${OTHER}`).overwrite, undefined);
  assert.equal(invoke(a, `${line} && pwd`).overwrite, undefined);
  assert.equal(invoke(a, line, box.workspace, { conversationId: 'not-a-host-id' }).overwrite, undefined);
  assert.doesNotMatch(readFileSync(join(box.home, 'hooks-seen.json'), 'utf8'), new RegExp(`${ID}|${OTHER}`));
});

test('fallback discovery does not use an expired digest or substitute a different conversation', async (t) => {
  const box = sandbox(t);
  const a = session(t, [{ read: 'first.csv', out: TRANSFERS }], { box });
  const b = session(t, [{ read: 'second.csv', out: TRANSFERS }], { box, id: '0b6e2f43-5c1d-4e8a-9f70-3a2b1c4d5e6f' });
  const toolCall = { name: 'run_command', args: { CommandLine: 'lazyel evidence' } };
  handle('PreToolUse', a.input({ toolCall }), a.env);
  const seenPath = join(box.home, 'hooks-seen.json');
  const seen = JSON.parse(readFileSync(seenPath, 'utf8'));
  truncateSync(join(a.dir, 'transcript.jsonl'), 0);
  // The current session has no transcript. Its neighbour must not fill in.
  assert.match((await lines(a, '--summary')).out, /기록을 찾지 못해/);
  seen.PreToolUse.at = new Date(Date.now() - 600_001).toISOString();
  writeFileSync(seenPath, JSON.stringify(seen));
  // Once the observation expires only the unambiguous workspace record can be found.
  assert.equal(JSON.parse((await lines(a, '--json')).out).conversation, b.input().conversationId);
});

test('all markers are checked before sentence notes; a late advisory pass cannot drop a block', (t) => {
  const src = 'transfers.csv', good = 'first.md', bad = 'second.md';
  const text = (value) => `${value}원 [fact src=E1 key=id:2 field=amount value=${value}]`;
  const c = session(t, [{ read: src, out: TRANSFERS }, { write: good, content: text(120000) }, { write: bad, content: text(120001) }],
    { answer: text(120002) });
  const file = (name) => join(c.box.workspace, name);
  const rules = compileClaimRules({});
  const transcript = commandTranscript(c.box.dir, ID, rules, Infinity, c.box.workspace, REPORT_FILE);
  const rows = [{ k: 'read', path: file(src) }, ...[good, bad].map(name => ({ k: 'write', path: file(name) }))];
  const source = TRANSFERS + Array.from({ length: 250 }, (_, i) => `${i + 4},C-3300,B-7001,${i + 50000}`).join('\n');
  const deadline = 1200;
  let clock = 0;
  t.mock.method(Date, 'now', () => clock);
  const reads = [], seen = [];
  let timedOut = false;
  const check = (expireAt) => stopFindings({ rows, transcript, deadline, workspace: c.box.workspace, rules,
    seen: ({ path, verified }) => seen.push([path, [...verified]]),
    read(path) {
      reads.push(path);
      if (path === file(expireAt)) clock = deadline + 1;
      return path === file(src) ? source : readFileSync(path, 'utf8');
    },
    onAdvisoryTimeout: () => { timedOut = true; },
  });
  const findings = check(src);
  assert.deepEqual(reads, [file(good), file(bad), file(src)]);
  assert.deepEqual(seen, [[null, []], [file(good), [1]], [file(bad), []]]);
  assert.equal(timedOut, true);
  assert.deepEqual(findings.map(({ path, findings }) => [path, ...findings.map(f => [f.line, f.rule, f.advisory])]),
    [[undefined, [1, 'fact-mismatch', undefined]], [file(bad), [1, 'fact-mismatch', undefined]]]);
  clock = 0;
  timedOut = false;
  seen.length = 0;
  assert.throws(() => check(bad), ClaimBudgetError);
  assert.equal(timedOut, false);
  assert.deepEqual(seen, [], 'not even a completed earlier marker is reported as checked');
});

test('Stop still sends a blocking marker result when reading advisory sources uses up the deadline', (t) => {
  const src = 'transfers.csv';
  const make = (value) => session(t, [{ read: src, out: TRANSFERS },
    { write: 'report.md', content: `${value}원 [fact src=E1 key=id:2 field=amount value=${value}]` }]);
  const good = make(120000), bad = make(120001);
  const open = fs.openSync;
  const start = Date.now();
  let clock = start;
  const paths = new Set([good, bad].map(c => join(c.box.workspace, src)));
  t.mock.method(Date, 'now', () => clock);
  const mock = t.mock.method(fs, 'openSync', (path, ...args) => {
    if (paths.has(path)) clock = start + 2000;
    return open(path, ...args);
  });
  syncBuiltinESMExports();
  try {
    const silent = good.stop();
    assert.deepEqual(silent, {});
    assert.equal(noteDescription(silent)?.guard, 'claimAdvisoryTimeout');
    clock = start;
    const retry = bad.stop();
    assert.equal(retry.decision, 'continue');
    assert.deepEqual(rulesOf(retry), ['1:fact-mismatch']);
    assert.doesNotMatch(retry.reason, /시간 초과/u);
    assert.match(decisionDescription(retry, 'Stop').reason, /참고용 문장 검사 시간 초과/u);
    assert.deepEqual(bad.stop(), {});
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
});

test('a claim timeout is noted without consuming the correction or saying that the evidence passed', (t) => {
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS },
    { write: 'report.md', content: '120,001원 [fact src=E1 row=3 field=amount value=120001]' }]);
  const now = Date.now;
  let clock = now();
  const mock = t.mock.method(Date, 'now', () => (clock += 15_000));
  try {
    const result = c.stop();
    assert.deepEqual(result, {});
    assert.deepEqual(noteDescription(result), { decision: 'note', guard: 'claimTimeout', reason: '라젤 주장 검사: 시간 초과로 검사하지 못함' });
  } finally { mock.mock.restore(); }
  assert.deepEqual(rulesOf(c.stop()), ['1:fact-mismatch']);
});

// The clock jumps past every limit when the check first looks at the line that starts with `stamp`.
const outOfTime = (t, stamp) => {
  const now = Date.now, exec = RegExp.prototype[Symbol.matchAll];
  let late = 0;
  t.mock.method(Date, 'now', () => now() + late);
  RegExp.prototype[Symbol.matchAll] = function matchAll(text) { if (String(text).startsWith(stamp) && !String(text).includes('\n')) late += 100_000; return exec.call(this, text); };
  return () => { RegExp.prototype[Symbol.matchAll] = exec; late = 0; };
};
const wrongFirst = ['- 2번 이체는 120,001원이다 [fact src=E1 key=id:2 field=amount value=120001]', '- 1번 이체는 96,000원이다 [fact src=E1 key=id:1 field=amount value=96000]',
  '- 3번 이체는 늦은 줄이다 [fact src=E1 key=id:3 field=amount value=45000]', '- 1번 이체는 96,009원이다 [fact src=E1 key=id:1 field=amount value=96009]', ''].join('\n');

test('a silent Stop timeout retains the earlier marker note in the asks record', (t) => {
  const c = session(t, [
    { read: 'stock.csv', out: 'item,qty\nA,7\nB,unknown\n' },
    { write: 'report.md', content: '- A 항목을 확인했다 [fact src=E1 row=2 field=qty value=7]' },
    { write: 'notes.md', content: '- 남은 항목의 수량은 7개다 [fact src=E1 row=2 field=qty value=7]' },
  ]);
  const restore = outOfTime(t, '- 남은 항목');
  let reply;
  try { reply = c.stop(); } finally { restore(); }
  assert.equal(reply.decision, undefined);
  const note = noteDescription(reply);
  assert.equal(note.guard, 'claimTimeout');
  assert.deepEqual(Array.from(note.findings ?? []), [{ line: 1, rule: 'fact-value-not-written' }]);
});

test('out of time: the wrong lines found until then are sent back, and work asked for as evidence says that it was not checked', (t) => {
  for (const [ask, asked] of [['transfers.csv를 조사해 줘', false], ['/lz-evidence transfers.csv를 조사해 줘', true]]) {
    const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { write: 'report.md', content: wrongFirst }], { ask });
    const restore = outOfTime(t, '- 3번 이체는 늦은 줄');
    let reply;
    try { reply = c.stop(); } finally { restore(); }
    assert.equal(reply.decision, 'continue');
    assert.deepEqual(rulesOf(reply), ['1:fact-mismatch']);
    assert.equal(/근거 검사 못 함: 시간 초과/.test(reply.reason), asked, reply.reason);
  }
});

test('late only after the last marker: every wrong line goes back, and it is not said that the check was not finished', (t) => {
  // The request's own values are read last, once the markers are done.
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { write: 'report.md', content: wrongFirst }], { ask: '/lz-evidence transfers.csv를 조사해 줘\n끝에 읽는 줄 777' });
  const restore = outOfTime(t, '끝에 읽는 줄');
  let reply;
  try { reply = c.stop(); } finally { restore(); }
  assert.deepEqual(rulesOf(reply), ['1:fact-mismatch', '4:fact-mismatch']);
  assert.doesNotMatch(reply.reason, /근거 검사 못 함/);
});

test('out of time with nothing wrong found: said once in work asked for as evidence, and a later Stop still checks', (t) => {
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { write: 'report.md', content: wrongFirst.split('\n').slice(1).join('\n') }], { ask: '/lz-evidence transfers.csv를 조사해 줘' });
  const stop = () => { const restore = outOfTime(t, '- 3번 이체는 늦은 줄'); try { return c.stop(); } finally { restore(); } };
  const reply = stop();
  assert.equal(reply.decision, 'continue');
  assert.match(reply.reason, /최종 답의 마지막 줄에 “근거 검사 못 함: 시간 초과”/);
  assert.equal(decisionDescription(reply, 'Stop').guard, 'claimTimeout');
  assert.equal(stop().decision, undefined, 'said once');
  // No time even to read the conversation: the process took the whole of it to start.
  const slow = session(t, [{ write: 'report.md', content: wrongFirst }], { ask: '/lz-evidence transfers.csv를 조사해 줘' });
  assert.match(handle('Stop', slow.input({ terminationReason: 'NO_TOOL_CALL' }), slow.env, { spent: 14_000 }).reason, /근거 검사 못 함: 시간 초과/);
  assert.deepEqual(rulesOf(c.stop()), ['3:fact-mismatch']);
});

test('the list of lines out of time keeps what it found and says so, and does not fail', async (t) => {
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { write: 'report.md', content: wrongFirst }]);
  const restore = outOfTime(t, '- 3번 이체는 늦은 줄');
  let list, json;
  try { list = await lines(c, '--summary', '--conversation', ID); json = await lines(c, 'report.md', '--json', '--conversation', ID); } finally { restore(); }
  assert.equal(list.code, 0);
  assert.match(list.out, /막음 1줄 · 시간이 모자라 표지 검사를 끝내지 못함/);
  assert.match(list.out, /^- L1 /m);
  assert.equal(JSON.parse(json.out).reports[0].late, '표지 검사');
  const now = Date.now;
  let clock = now();
  const mock = t.mock.method(Date, 'now', () => (clock += 40_000));
  try { list = await lines(c, '--summary', '--conversation', ID); } finally { mock.mock.restore(); }
  assert.deepEqual([list.code, list.out.split('\n')[0]], [0, '근거 확인 — 시간이 모자라 검사하지 못했다']);
});

test('a report that is not UTF-8 is listed as not judged, not passed over', async (t) => {
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS },
    { write: 'report.md', content: '# 결과\n- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]\n' },
    { write: 'notes.md', content: '- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]\n' }]);
  // The same report saved in CP949: `결과` is two bytes a letter, and no UTF-8 at all.
  writeFileSync(join(c.box.workspace, 'report.md'), Buffer.concat([Buffer.from('# '), Buffer.from([0xb0, 0xe1, 0xb0, 0xfa]), Buffer.from('\n- 2 120,000 [fact src=E1 key=id:2 field=amount value=120000]\n')]));
  const run = (...args) => lines(c, ...args);
  const { reports } = JSON.parse((await run('--json')).out);
  assert.deepEqual(reports.filter((entry) => entry.report).map((entry) => [entry.report, entry.total, entry.unread ?? null, entry.counts.verified]),
    [['report.md', 0, '보고서가 올바른 UTF-8 글이 아니다.', 0], ['notes.md', 2, null, 1]]);
  assert.match((await run()).out, /^report\.md: 읽지 못해 판정불가 — 보고서가 올바른 UTF-8 글이 아니다\.$/m);
  assert.match((await run('--summary')).out, /^근거 확인 — report\.md: 읽지 못해 판정불가 \(보고서가 올바른 UTF-8 글이 아니다\.\)$/m);
  // Nothing in it could be checked, so nothing in it is sent back.
  assert.deepEqual(c.stop(), {});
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

test('a garbled call leaves the rest of the conversation checked, and a check that could not run says why', async (t) => {
  const wrong = { write: 'report.md', content: '- 2번 이체는 210,000원이다 [fact src=E1 key=id:2 field=amount value=210000]' };
  for (const call of [{ name: 'run_command', args: { CommandLine: '' } }, { name: 'run_command', args: {} }, { name: 'run_command', args: '{"CommandLine": "ls' }]) {
    const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { call, status: 'ERROR', out: 'CommandLine is required' }, wrong]);
    assert.deepEqual(rulesOf(c.stop()), ['1:fact-mismatch'], JSON.stringify(call));
  }
  const reasonOf = (c) => { const reply = c.stop(); assert.equal(reply.decision, undefined); return noteDescription(reply)?.reason ?? null; };
  const named = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { ...wrong, write: 'token-usage.md' }]);
  assert.equal(reasonOf(named), '라젤 주장 검사: 표지 검사 못 함: 보호된 경로이거나 작업 폴더 밖의 근거 경로다.');
  const big = (kb) => session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { ...wrong, content: `${wrong.content}\n${'설명 줄\n'.repeat(kb * 1024 / 11)}` }]);
  assert.equal(big(300).stop().decision, 'continue');
  assert.match(reasonOf(big(600)), /표지 검사 못 함: 보고서가 크기 한도를 넘어/);
  // The app data folder behind a link, with and without a marker that wanted checking.
  for (const marked of [true, false]) {
    const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, marked ? wrong : { ...wrong, content: '설명만 있는 보고서' }]);
    fs.renameSync(join(c.box.dir, '.gemini'), join(c.box.dir, 'moved'));
    symlinkSync(join(c.box.dir, 'moved'), join(c.box.dir, '.gemini'), 'junction');
    if (marked) assert.match(reasonOf(c), /표지 검사 못 함: 대화 기록 폴더가 링크임$/); else assert.equal(reasonOf(c), null);
  }
});

test('a long conversation is still checked for its markers, and evidence past the kept room is not called failed', (t) => {
  const page = `${'2026-11-03 x 12 y\n'.repeat(28000)}`;
  const wrong = { write: 'report.md', content: '- 2번 이체는 210,000원이다 [fact src=E1 key=id:2 field=amount value=210000]' };
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, ...Array.from({ length: 36 }, (_, i) => ({ call: { name: 'run_command', args: { CommandLine: `cat part${i}.log` } }, out: page, code: 0 })), wrong]);
  const reply = c.stop();
  if (reply.decision) assert.deepEqual(rulesOf(reply), ['1:fact-mismatch']);
  else assert.equal(decisionDescription(reply, 'Stop').guard, 'claimTimeout', 'a loaded machine may run out of time, and then says so');
});

test('the host keeps its conversations under USERPROFILE on Windows, whatever HOME says', (t) => {
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS }]);
  const other = join(c.box.dir, 'other');
  mkdirSync(other);
  for (const platform of ['win32', 'darwin']) assert.equal(hostHome({ HOME: other, USERPROFILE: c.box.dir }, ID, platform), c.box.dir);
  assert.equal(hostHome({ HOME: 'H:\\', USERPROFILE: 'C:\\Users\\k' }, 'none', 'win32'), 'C:\\Users\\k');
  assert.equal(hostHome({ HOME: '/home/k' }, 'none', 'linux'), '/home/k');
});

test('the summary puts a total no output shows first, and a time only told on another clock last', async (t) => {
  const c = session(t, [{ read: 'events.csv', out: 'id,at,amount\n1,2034-02-19T16:00:00Z,96000\n2,2034-02-19T18:30:00Z,120000\n' },
    { write: 'report.md', content: ['# 결과',
      '- 대상 기간은 `2034-02-19T15:00:00Z`부터다.', // the request's own time, on the other clock
      '- 담당자는 다음날 2034-02-21 09:00:00에 확인했다.', // no such time
      '- 수수료는 7,700원이었다.',
      '- 두 건의 합계는 216,000원이다.', // 96,000 + 120,000, worked out by nobody the check can follow
      '- 두 건의 차이는 25,000원이다.', ''].join('\n') }], { ask: '한국 시각 2034-02-20 00:00:00부터의 events.csv를 정리해 줘' });
  const { out } = await lines(c, '--summary', '--conversation', ID);
  const listed = [...out.matchAll(/^- L(\d+) .*? — (.*)$/gm)].map((m) => [Number(m[1]), m[2]]);
  assert.deepEqual(listed.slice(0, 2), [[5, '계산값, 근거에 없음: 216,000'], [6, '계산값, 근거에 없음: 25,000']], out);
  assert.deepEqual(listed.at(-1), [2, '다른 시간대로 바꿔 적은 시각: 2034-02-19T15:00:00Z'], out);
  assert.match(out, /^- L3 .*출력에 없음: 2034-02-21 09:00:00/m);
  assert.match(out, /^- L4 .*출력에 없음: 7,700/m);
  const { reports: [{ counts, lines: all }] } = JSON.parse((await lines(c, 'report.md', '--json', '--conversation', ID)).out);
  assert.equal(counts.block, 0);
  assert.deepEqual(all.filter((l) => l.unseenKind).map((l) => [l.line, l.unseenKind]), [[2, 'converted'], [5, 'computed'], [6, 'computed']]);
});

test('/lz-evidence: a worked-out figure no output shows is asked about once, with what its items add up to; the list keeps it', async (t) => {
  const fact = '- 2번 이체는 120,000원 [fact src=E1 key=id:2 field=amount value=120000]';
  const table = ['| 이체 | 금액(원) |', '|---|---:|', '| 1번 | 96,000 |', '| 2번 | 120,000 |', '| 3번 | 45,000 |', ''];
  const report = (total) => [fact, '', ...table, `- 전체 금액 합계: ${total}원`, ''].join('\n');
  const run = (content, ask) => session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { write: 'report.md', content }], { ask });
  const wrong = run(report('271,000'), '/lz-evidence transfers.csv를 조사해 줘');
  const first = wrong.stop();
  assert.equal(first.decision, 'continue');
  assert.match(first.reason, /report\.md 9줄 271,000\(항목을 더하면 261,000\)/);
  assert.doesNotMatch(first.reason, /근거 표지가 없다/);
  assert.equal(decisionDescription(first, 'Stop').guard, 'evidenceReminder');
  assert.deepEqual(wrong.stop(), {}, 'asked once');
  assert.match((await lines(wrong, '--summary', '--conversation', ID)).out, /^- L9 .*계산값, 항목과 안 맞음: 271,000 · 항목을 더하면 261,000$/m);
  // The list tells it whatever the work was asked for as, and a marker that is only written wrong comes after it.
  const plain = run(`- 이체 3건 [fact src=E1 op=]\n${report('271,000')}`, 'transfers.csv를 조사해 줘'), shown = (await lines(plain, '--summary', '--conversation', ID)).out;
  assert.match(shown, /271,000/);
  assert.ok(shown.indexOf('L10 ') > 0 && shown.indexOf('L10 ') < shown.indexOf('표지 형식이 틀림'), shown);
  assert.equal(run(report('261,000'), '/lz-evidence transfers.csv를 조사해 줘').stop().decision, undefined, 'a right sum is not asked about');
  assert.equal(run(report('271,000'), 'transfers.csv를 조사해 줘').stop().decision, undefined, 'only work asked for as evidence');
});

test('a total row that is not the sum of its rows is told as wrong, and not where a cell above it is what is wrong', async (t) => {
  const rows = Array.from({ length: 6 }, (_, i) => [`WH-${41 + i * 3}`, 21350 + i * 1730]), sum = rows.reduce((a, [, n]) => a + n, 0), source = ['창고,금액', ...rows.map((r) => r.join()), ''].join('\n');
  const told = async (list, total) => {
    const report = ['| 창고 | 금액 |', '|---|---|', ...list.map(([k, n]) => `| ${k} | ${n.toLocaleString('en-US')} |`), `| 합계 | ${total.toLocaleString('en-US')} |`, ''].join('\n');
    const c = session(t, [{ read: 'stock.csv', out: source }, { write: 'report.md', content: report }], { ask: 'stock.csv를 창고별로 정리해 줘' });
    writeFileSync(join(c.box.workspace, "stock.csv"), source);
    const { reports: [{ lines: all }] } = JSON.parse((await lines(c, 'report.md', '--json', '--conversation', ID)).out);
    return all.filter((l) => l.unseenKind === 'differs').map((l) => l.line);
  };
  assert.deepEqual(await told(rows, sum), []);
  assert.deepEqual(await told(rows, sum + 3000), [9]);
  assert.deepEqual(await told(rows.map(([k, n], i) => [k, i === 2 ? n + 3000 : n]), sum), [5]);
});

test('a line whose figures hold but which concludes what no evidence shows is counted apart, for a person', async (t) => {
  const mark = '[fact src=E1 key=id:2 field=amount value=120000]';
  const report = [`- 2번 이체는 120,000원 ${mark}`, `- 2번 이체 120,000원은 횡령이다 ${mark}`, `- 120,000원은 담당자가 일부러 보냈다 ${mark}`,
    `- 120,000원이 횡령인지는 판단할 수 없다 ${mark}`, `- 담당자는 120,000원이 횡령이라고 주장한다 ${mark}`, ''].join('\n');
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { write: 'report.md', content: report }]);
  assert.equal(c.stop().decision, undefined, 'never sent back');
  const { out } = await lines(c, '--summary', '--conversation', ID);
  assert.match(out, /^근거 확인 — 기계 확인 3줄 · 숫자만 확인 2줄\(결론은 사람이\) · 판단 필요 0줄 · 막음 0줄/);
  assert.deepEqual([...out.matchAll(/^- L(\d+) .*숫자만 확인, 결론은 사람이$/gm)].map((m) => m[1]), ['2', '3'], out);
});

test('/lz-evidence: a count left undone because a tool showed only a part is sent back once; what the material lacks is not', (t) => {
  const fact = '- 2번 이체는 120,000원 [fact src=E1 key=id:2 field=amount value=120000]';
  const run = (line, ask = '/lz-evidence transfers.csv를 조사해 줘') => session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { write: 'report.md', content: `${fact}\n${line}\n` }], { ask });
  for (const line of ['- 대화 파일의 뒷부분은 읽지 못했다.', '- 바이트 제한으로 단어별 발화 수는 확인하지 못했다.', '- 방별 가장 이른 시각은 인라인 스크립트가 차단되어 확인하지 못했다.', '- 기간 필터를 적용한 최종 건수는 확인하지 못했다.', '- 사진에 적힌 번호·금액은 시각 검증 도구 미사용으로 확인하지 못했다.']) {
    const left = run(line);
    const first = left.stop();
    assert.equal(first.decision, 'continue', line);
    assert.match(first.reason, /report\.md 2줄\. 원본 파일이 있으면 python3/);
    assert.equal(decisionDescription(first, 'Stop').guard, 'evidenceReminder');
    assert.deepEqual(left.stop(), {}, 'asked once');
    assert.equal(run(line, 'transfers.csv를 조사해 줘').stop().decision, undefined, 'only work asked for as evidence');
  }
  for (const line of ['- 담당자의 직통 연락처는 자료에 없어 확인하지 못했다.', '- 누가 고쳤는지는 확인하지 못했다.', '- 사진의 화소를 비교할 도구가 없어 조작 여부는 확인하지 못했다.', '- 사진을 찍은 기기의 일련번호는 태그가 없어 확인하지 못했다.', '- 도구 부재로 확인하지 못한 범위는 없다.', '- 보류 건은 집계에서 제외했고 취소 사유는 확인하지 못했다.']) assert.equal(run(line).stop().decision, undefined, line);
});

test('the summary counts lines checked against the source as checked, and what a script counted in one line at the end', async (t) => {
  const chat = '--------------- 2032년 10월 21일 목요일 ---------------\n[유리솔] [오전 12:09] 최종신고 LK-730 / 신고액 3,275,000원.\n[박하돛] [오전 12:19] 최종신고 LK-703 / 신고액 2,710,000원.\n';
  const row = (n, code, amount) => `| chat.txt | ${n} | 2032-10-21 00:${n === 2 ? '09' : '19'} | ${code} | ${amount} |`;
  const c = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { line: 'python3 count.py', out: '유리솔 151\n' },
    { write: 'report.md', content: ['- 2번 이체는 120,000원 [fact src=E1 key=id:2 field=amount value=120000]', '', '| 파일 | 줄 | 시각 | 접수 | 금액 |', '|---|---|---|---|---|', row(2, 'LK-730', '3,275,000'), row(3, 'LK-703', '2,719,000'), '', '- `유리솔`: 151건', ''].join('\n') }],
  { box: (() => { const box = sandbox(t); writeFileSync(join(box.workspace, 'chat.txt'), chat); return box; })() });
  assert.equal(c.stop().decision, undefined);
  const { out } = await lines(c, '--summary', '--conversation', ID);
  assert.match(out, /^근거 확인 — 기계 확인 2줄 · 판단 필요 1줄 · 막음 0줄\n- L6 .* — 원본 3번째 줄과 다름\(chat\.txt\): 2,719,000\n- 스크립트가 센 값 1줄: L8\n/);
});

test('Stop sends back a fee made up in 만 and a typed table renamed with git mv (hunt 1227 P1)', (t) => {
  const marker = '[fact src=E1 key=id:2 field=amount value=120000]';
  for (const fee of ['3만 원', '7만 원']) {
    const reply = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, { write: 'report.md', content: `- 2번 이체는 120,000원, 수수료 ${fee} ${marker}\n` }]).stop();
    assert.equal(reply.decision, 'continue', fee);
    assert.ok(rulesOf(reply).includes('1:fact-text-differs'), fee);
  }
  const FAKE = 'id,amount\n1,96000\n2,210000\n';
  for (const line of ['git mv fake.csv real.csv', 'mv fake.csv real.csv']) {
    const reply = session(t, [{ write: 'fake.csv', content: FAKE }, { line }, { read: 'real.csv', out: FAKE },
      { write: 'report.md', content: '- 2번 이체는 210,000원이다 [fact src=E2 key=id:2 field=amount value=210000]\n' }]).stop();
    assert.equal(reply.decision, 'continue', line);
    assert.ok(rulesOf(reply).includes('1:evidence-self-input'), line);
  }
});

test('a wrong report with markers is checked though eight notes were written after it (hunt 1227 #10)', (t) => {
  const bad = { write: 'report.md', content: '- 2번 이체는 210,000원이다 [fact src=E1 key=id:2 field=amount value=210000]\n' };
  for (const count of [0, 8, 12]) {
    const box = sandbox(t);
    mkdirSync(join(box.workspace, 'notes'));
    const notes = Array.from({ length: count }, (_, i) => ({ write: `notes/case-${i + 1}.md`, content: `# 메모 ${i + 1}\n정리 중\n` }));
    const reply = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, bad, ...notes], { box, answer: '정리를 마쳤습니다.' }).stop();
    assert.equal(reply.decision, 'continue', `${count} notes`);
    assert.ok(rulesOf(reply).includes('1:fact-mismatch'), `${count} notes`);
  }
});

test('a wrong report is checked past 64 notes and 40 marked decoys written after it, or named as not checked (PR #76 review)', (t) => {
  const bad = { write: 'report.md', content: '- 2번 이체는 210,000원이다 [fact src=E1 key=id:2 field=amount value=210000]\n' };
  const decoy = '- 1번 이체는 96,000원이다 [fact src=E1 key=id:1 field=amount value=96000]\n';
  for (const [label, after, answer] of [['64 notes', Array.from({ length: 64 }, (_, i) => ({ write: `notes/n-${i}.md`, content: `# 메모 ${i}\n` })), '정리를 마쳤습니다.'],
    ['40 marked decoys', Array.from({ length: 40 }, (_, i) => ({ write: `notes/case-${i}.md`, content: decoy })), '최종 보고서는 report.md입니다.']]) {
    const box = sandbox(t);
    mkdirSync(join(box.workspace, 'notes'));
    const reply = session(t, [{ read: 'transfers.csv', out: TRANSFERS }, bad, ...after], { box, answer }).stop();
    assert.equal(reply.decision, 'continue', label);
    assert.ok(rulesOf(reply).includes('1:fact-mismatch'), label);
  }
  // More marked reports than are checked: those left out are named, not passed over.
  const rows = [{ k: 'write', path: '/w/report.md' }, ...Array.from({ length: 300 }, (_, i) => ({ k: 'write', path: `/w/case-${i}.md` }))];
  const results = stopFindings({ rows, rules: compileClaimRules([]), read: () => decoy });
  assert.ok(results.some((r) => r.path === '/w/report.md' && r.findings.some((f) => f.rule === 'report-unchecked')));
});
