import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { context, NEON, ROOT, sandbox } from '../fixtures/kit.mjs';
import { main } from '../lib/cli.mjs';
import { sessionDigest } from '../lib/hook-observation.mjs';
import { recordDecision } from '../lib/asks.mjs';
import { openRun, writeBrief } from '../lib/run.mjs';

function setup(t) {
  const box = sandbox(t);
  const { workspace, home } = box;
  const env = { ...process.env, HOME: box.dir, USERPROFILE: box.dir, LAZYEL_HOME: home, LAZYEL_CHECK: '' };
  const hook = (conversationId, toolCall) => {
    const hookEventName = toolCall ? 'PreToolUse' : 'Stop';
    const input = { hookEventName, conversationId, cwd: workspace, workspacePaths: [workspace], modelName: NEON,
      terminationReason: 'NO_TOOL_CALL', fullyIdle: true, lastUserInput: '/lz private prompt', toolCall };
    const p = spawnSync(process.execPath, [join(ROOT, 'scripts', 'hook.mjs'), hookEventName],
      { cwd: workspace, input: JSON.stringify(input), env, encoding: 'utf8' });
    assert.equal(p.status, 0, p.stderr);
    return JSON.parse(p.stdout);
  };
  const cli = async (...args) => {
    let text = '';
    const code = await main(args, { cwd: workspace, env, stdout: { write(s) { text += s; } } });
    return { code, text };
  };
  const asks = async (...args) => {
    const { code, text } = await cli('asks', ...args, '--json');
    assert.equal(code, 0, text);
    return JSON.parse(text);
  };
  return { box, env, hook, cli, asks, dir: join(home, 'asks') };
}

const agent = { name: 'define_subagent', args: { Instructions: 'private content' } };
const shell = CommandLine => ({ name: 'run_command', args: { CommandLine } });

test('a certain loss is recorded as force_ask under the name of its guard, alone or beside something unread', async t => {
  const { hook, asks } = setup(t);
  for (const line of ['git reset --hard', 'powershell -Command "git reset --hard"', '& $tool; git reset --hard']) assert.equal(hook('one', shell(line)).decision, 'force_ask', line);
  // Sent back to the model once, asked of the person when it comes again.
  assert.equal(hook('one', shell('& $tool x')).decision, 'deny');
  assert.equal(hook('one', shell('& $tool x')).decision, 'ask');
  const data = await asks('--since', '1d');
  assert.equal(data.asks, 4);
  assert.deepEqual([data.guards['git-reset-hard'], data.guards['opaque-command']], [3, 1]);
  assert.deepEqual(data.recent.map((row) => row.decision), ['ask', 'deny', 'force_ask', 'force_ask', 'force_ask']);
});

test('asks counts only emitted decisions, groups repetitions across conversations and marks one event', async t => {
  const { hook, cli, asks, dir } = setup(t);
  assert.equal(hook('private-one', shell('pwd')).decision, 'allow');
  const first = hook('private-one', agent);
  assert.equal(first.decision, 'ask');
  assert.equal(hook('private-two', agent).decision, 'ask');
  assert.equal(hook('private-two', { name: 'multi_replace_file_content', args: {} }).decision, 'deny');
  const data = await asks('--since', '1d');
  assert.equal(data.total, 3);
  assert.equal(data.asks, 2);
  assert.equal(data.guards.onSubagent, 2);
  assert.equal(data.repeated.length, 1);
  assert.equal(data.repeated[0].count, 2);
  assert.equal(data.repeated[0].reason, 'Lazyel: 일꾼은 기본 agent만 쓴다. custom agent는 토큰당 4배 쿼터와 계정 정지 의심 사례가 있다 (antigravity-cli #1890, #1597)');
  assert.match(first.reason, /^별도로 설정한 AI.*4배.*계정.*정지.*\n.*\n모르겠으면 거절/);
  assert.equal(data.recent[0].decision, 'deny');
  const row = data.recent[2];
  assert.equal(row.session, sessionDigest('private-one'));
  assert.equal(row.tool, 'define_subagent');
  assert.ok(Number.isFinite(Date.parse(row.at)));
  assert.equal(readdirSync(dir).length, 2);
  assert.doesNotMatch(JSON.stringify(data), /private/);
  const brief = await asks('--limit', '1');
  assert.equal(brief.recent.length, 1);
  assert.equal(brief.total, 3);
  assert.equal((await cli('asks', 'mark', row.id, 'fp')).code, 0);
  const marked = await asks();
  assert.deepEqual(marked.recent.filter(r => r.mark === 'fp').map(r => r.id), [row.id]);
  assert.equal((await cli('asks', 'mark', row.id, 'ok')).code, 0);
  assert.match((await cli('asks')).text, new RegExp(`${row.id}.*ok`));
  assert.equal((await cli('asks', 'mark', row.id, 'bad')).code, 2);
  assert.equal((await cli('asks', 'mark', '../other', 'fp')).code, 2);
  assert.equal((await cli('asks', '--since', '0d')).code, 2);
  assert.equal(hook('private-one', shell(`lazyel asks mark ${row.id} fp`)).decision, 'force_ask');
});

test('asks removes command tails, paths, tokens and file bodies on disk; doctor counts only recent questions', async t => {
  const { box, hook, cli, asks, dir } = setup(t);
  const id = 'not-a-public-session';
  const token = 'ghp_' + 'a'.repeat(30);
  const answer = hook(id, shell(`lazyel answer proceed --private raw-argument-${token}`));
  assert.equal(answer.decision, 'force_ask');
  assert.match(answer.reason, /raw-argument/);
  assert.equal(hook(id, { name: 'write_to_file', args: { TargetFile: join(box.workspace, 'private.js'), CodeContent: `const body = '${token}';` } }).decision, 'ask');
  assert.equal(hook(id, shell('rm -rf /')).decision, 'deny');
  const data = await asks();
  assert.equal(data.asks, 2);
  assert.equal(data.guards['delete-root'], 1);
  assert.match(data.recent.at(-1).reason, /진행·축소·취소/);
  const file = join(dir, `${sessionDigest(id)}.jsonl`);
  const raw = readFileSync(file, 'utf8');
  assert.equal(raw.trim().split('\n').length, 3);
  assert.doesNotMatch(raw, /raw-argument|ghp_|private|const body|not-a-public-session|--private/);
  assert.ok(!raw.includes(box.dir));
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  const old = { ...data.recent[1], at: new Date(Date.now() - 36 * 3600000).toISOString(), id: 'a'.repeat(data.recent[1].id.length) };
  writeFileSync(file, raw + JSON.stringify(old) + '\n{broken\n');
  assert.equal((await asks('--since', '24h')).total, 3);
  assert.equal((await asks('--since', '2d')).total, 4);
  const doctor = JSON.parse((await cli('doctor', '--json')).text);
  assert.match(doctor.checks.find(c => c.id === 'hooks.asks').message, /최근 24시간.*2/);
});

test('asks redacts Windows home, drive and share paths even with mixed separators and spaces', async t => {
  const { env, asks, dir } = setup(t);
  const id = 'windows-asks';
  for (const path of ['~\\.LAZYEL\\private\\notes.md', 'C:\\Users\\private name/report.md', 'c:/private/report.md', '\\\\private\\share\\report.md']) {
    recordDecision(env, id, 'Stop', { decision: 'continue', guard: 'claimStop', reason: `확인: ${path}`,
      findings: [{ line: 26, rule: 'code-not-in-source' }] });
  }
  const raw = readFileSync(join(dir, `${sessionDigest(id)}.jsonl`), 'utf8');
  const data = await asks();
  assert.doesNotMatch(raw + JSON.stringify(data), /private|notes\.md|report\.md/i);
  assert.equal(data.rules['code-not-in-source'], 4);
  assert.match(data.recent[0].reason, /확인: \[가림\].*26행 code-not-in-source/);
});

test('Stop records one actual continue, ignores silent and already spent Stops', async t => {
  const { box, hook, asks } = setup(t);
  const ctx = context(box, { model: NEON });
  assert.deepEqual(hook('c-1'), {});
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  assert.equal(hook('c-1').decision, 'continue');
  assert.deepEqual(hook('c-1'), {});
  const data = await asks();
  assert.equal(data.total, 1);
  assert.equal(data.asks, 0);
  assert.equal(data.recent[0].guard, 'runStop');
  assert.match(data.recent[0].reason, /lazyel finish/);
});

test('Stop keeps a claim finding but not the file name or report text', async t => {
  const { box, hook, asks, dir } = setup(t);
  const TargetFile = join(box.workspace, 'private-review.md');
  const CodeContent = 'private content: all tests pass.\n';
  assert.equal(hook('reports', { name: 'write_to_file', args: { TargetFile, CodeContent } }).decision, 'allow');
  writeFileSync(TargetFile, CodeContent);
  assert.deepEqual(hook('reports'), {});
  const data = await asks();
  assert.deepEqual([data.recent[0].decision, data.recent[0].guard], ['note', 'claimNote']);
  assert.deepEqual(data.recent[0].findings, [{ line: 1, rule: 'run-claim' }]);
  assert.doesNotMatch(readFileSync(join(dir, `${sessionDigest('reports')}.jsonl`), 'utf8'), /private|all tests pass/);
});

test('claims.stop off records the skip without consuming a Stop; block restores the same report check', async t => {
  const { box, hook, cli, asks } = setup(t);
  const config = join(box.home, 'config.json');
  const setMode = stop => writeFileSync(config, JSON.stringify({ claims: { stop } }));
  const TargetFile = join(box.workspace, 'report.md');
  const CodeContent = 'All tests pass.\n';
  setMode('off');
  assert.equal(hook('reports', { name: 'write_to_file', args: { TargetFile, CodeContent } }).decision, 'allow');
  writeFileSync(TargetFile, CodeContent);
  assert.deepEqual(hook('reports'), {});
  assert.equal(JSON.parse(readFileSync(join(box.home, 'hooks-seen.json'), 'utf8')).Stop.claimStop, 'off');
  assert.equal((await asks()).total, 0);
  assert.match((await cli('doctor')).text, /claims\.stop\s+off/);
  setMode('block');
  // The sentence rules only note now (docs/claim-checks.md): the check runs again and keeps its note.
  assert.deepEqual(hook('reports'), {});
  assert.deepEqual([(await asks()).recent[0].guard, (await asks()).recent[0].findings], ['claimNote', [{ line: 1, rule: 'run-claim' }]]);
  assert.match((await cli('doctor')).text, /claims\.stop\s+block/);
});

test('claims.stop off leaves the open run reminder active', async t => {
  const { box, hook, asks } = setup(t);
  writeFileSync(join(box.home, 'config.json'), JSON.stringify({ claims: { stop: 'off' } }));
  const ctx = context(box, { model: NEON });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  assert.equal(hook('c-1').decision, 'continue');
  assert.equal((await asks()).recent[0].guard, 'runStop');
});

test('H-nat-med: a preview paraphrase with a backticked line citation is not a fabricated quotation', async t => {
  const { box, hook, asks } = setup(t);
  mkdirSync(join(box.workspace, 'source'));
  const AbsolutePath = join(box.workspace, 'source', 'D3.md');
  const TargetFile = join(box.workspace, 'report.md');
  writeFileSync(AbsolutePath, '\n'.repeat(4) + '`--preview`는 실제 배정 없이 계획을 출력한다. 기본 상태는 꺼짐이다.\n');
  const preview = '- 미리보기 옵션과 기본 상태: `--preview`, 기본 상태 꺼짐 (실제 배정 없이 계획을 출력) [D3] `[source:source/D3.md:5]`';
  const stop = (id, line) => {
    const CodeContent = '\n'.repeat(25) + line;
    hook(id, { name: 'read_file', args: { Path: AbsolutePath } });
    hook(id, { name: 'write_file', args: { Path: TargetFile, Content: CodeContent } });
    writeFileSync(TargetFile, CodeContent);
    return hook(id);
  };
  const answer = stop('preview', preview);
  assert.deepEqual(answer, {}, JSON.stringify((await asks()).rules));
  // An option the source does not have is noted for the human; the Stop itself asks for nothing.
  assert.deepEqual(stop('invented', preview.replace('--preview', '--preview-all')), {});
  const [noted] = (await asks()).recent;
  assert.deepEqual([noted.decision, noted.guard, noted.findings], ['note', 'claimNote', [{ line: 26, rule: 'code-not-in-source' }]]);
});

test('asks aggregates claim rule IDs across Stops without storing paths or quotation content', async t => {
  const { box, hook, cli, asks, dir } = setup(t);
  const AbsolutePath = join(box.workspace, 'D1.md');
  const TargetFile = join(box.workspace, 'private-report.md');
  writeFileSync(AbsolutePath, '담당자: 루모별\n정오에 운송 접수를 마감한다.');
  const CodeContent = '\n'.repeat(25) + "[D1] '자정에 운송 접수를 마감한다.'라고 했다.\n[D1] 담당자: 모루달";
  for (const id of ['one', 'two']) {
    assert.equal(hook(id, { name: 'view_file', args: { AbsolutePath } }).decision, 'allow');
    assert.equal(hook(id, { name: 'write_to_file', args: { TargetFile, CodeContent } }).decision, 'allow');
    writeFileSync(TargetFile, CodeContent);
    assert.deepEqual(hook(id), {});
  }
  const data = await asks('--limit', '1');
  assert.deepEqual(data.rules, { 'quote-not-in-source': 2, 'name-not-in-source': 2 });
  assert.deepEqual(data.recent[0].findings, [
    { line: 26, rule: 'quote-not-in-source' }, { line: 27, rule: 'name-not-in-source' },
  ]);
  const { text } = await cli('asks');
  assert.match(text, /규칙별: .*quote-not-in-source 2/);
  assert.match(text, /26행 quote-not-in-source/);
  const raw = readdirSync(dir).map(file => readFileSync(join(dir, file), 'utf8')).join('');
  assert.match(raw, /quote-not-in-source/);
  assert.doesNotMatch(raw + text + JSON.stringify(data), /private|D1\.md|자정|정오|운송|모루달|루모별/);
});

test('an unreadable conversation leaves other decisions visible and markable', {
  skip: process.platform === 'win32' || process.getuid?.() === 0,
}, async t => {
  const { env, asks, cli, dir } = setup(t);
  const record = session => recordDecision(env, session, 'define_subagent', { decision: 'ask', guard: 'onSubagent', reason: 'fixture' });
  record('readable');
  const [{ id }] = (await asks()).recent;
  record('unreadable');
  chmodSync(join(dir, `${sessionDigest('unreadable')}.jsonl`), 0);
  const partial = await asks();
  assert.deepEqual(partial.recent.map(row => row.id), [id]);
  assert.equal(partial.unreadable, 1);
  assert.match((await cli('asks')).text, /읽지 못한 기록 1개/);
  const doctor = JSON.parse((await cli('doctor', '--json')).text);
  assert.match(doctor.checks.find(c => c.id === 'hooks.asks').message, /확인 요청 1건.*읽지 못한 기록 1개/);
  assert.equal((await cli('asks', 'mark', id, 'fp')).code, 0);
  assert.equal((await asks()).recent[0].mark, 'fp');
});

test('a torn last line does not swallow the next decision', async t => {
  const { env, asks, dir } = setup(t);
  const record = reason => recordDecision(env, 'torn', 'Stop', { decision: 'continue', guard: 'claimStop', reason });
  record('before');
  appendFileSync(join(dir, `${sessionDigest('torn')}.jsonl`), '{"id":"unfinished');
  record('after');
  assert.deepEqual((await asks()).recent.map(row => row.reason), ['after', 'before']);
});

test('rotation keeps the newest event and does not follow a linked log', async t => {
  const { box, hook, asks, dir } = setup(t);
  mkdirSync(dir);
  const file = join(dir, `${sessionDigest('full')}.jsonl`);
  writeFileSync(file, 'bad\n'.repeat(262144));
  for (let i = 0; i < 64; i++) writeFileSync(join(dir, `${sessionDigest(`old-${i}`)}.jsonl`), '');
  assert.equal(hook('full', agent).decision, 'ask');
  assert.ok(statSync(file).size <= 1024 * 1024);
  assert.ok(readdirSync(dir).length <= 64);
  assert.equal((await asks()).total, 1);
  const outside = join(box.dir, 'other');
  writeFileSync(outside, 'unchanged');
  try { symlinkSync(outside, join(dir, `${sessionDigest('linked')}.jsonl`)); }
  catch (e) { if (process.platform === 'win32' && e.code === 'EPERM') return; throw e; }
  assert.equal(hook('linked', agent).decision, 'ask');
  assert.equal(readFileSync(outside, 'utf8'), 'unchanged');
});

test('doctor counts a check timeout or unreadable evidence only when Stop notified the user', async t => {
  const { env, cli } = setup(t);
  for (const guard of ['claimTimeout', 'claimUnchecked']) {
    for (const decision of ['continue', 'note']) recordDecision(env, 'checks', 'Stop', { guard, decision, reason: '검사 못 함' });
  }
  const doctor = JSON.parse((await cli('doctor', '--json')).text);
  assert.match(doctor.checks.find(c => c.id === 'hooks.asks').message, /확인 요청 0건.*주장 검사 알림 2건/);
});

test('doctor counts the claim notices of the last day beside the confirmation requests', async t => {
  const { env, cli } = setup(t);
  for (const n of [1, 2]) {
    recordDecision(env, `claims-${n}`, 'Stop', { decision: 'continue', guard: 'claimStop', reason: '라젤 주장 검사', findings: [{ line: n, rule: 'value' }] });
  }
  recordDecision(env, 'nudge', 'Stop', { decision: 'continue', guard: 'runStop', reason: '/lz 실행 [가림]' });
  const doctor = JSON.parse((await cli('doctor', '--json')).text);
  assert.match(doctor.checks.find(c => c.id === 'hooks.asks').message, /확인 요청 0건.*주장 검사 알림 2건/);
});

test('an oversized restored journal is reported and retains recent marks on rotation', async t => {
  const { env, asks, dir } = setup(t);
  const add = reason => recordDecision(env, 'restored', 'define_subagent', { decision: 'ask', guard: 'onSubagent', reason });
  const file = join(dir, sessionDigest('restored') + '.jsonl');
  add('이전');
  const row = readFileSync(file, 'utf8').replace('"mark":null', '"mark":"fp"');
  writeFileSync(file, '\n'.repeat(1048576 - Buffer.byteLength(row)) + row);
  assert.equal((await asks()).recent[0].mark, 'fp');
  appendFileSync(file, '\n');
  assert.equal((await asks()).unreadable, 1);
  add('다음');
  assert.ok(statSync(file).size <= 1048576);
  assert.deepEqual((await asks()).recent.map(r => [r.reason, r.mark]), [['다음', null], ['이전', 'fp']]);
});

test('a retained decision is dated by its own timestamp after restoring a journal', async t => {
  const { env, asks, dir } = setup(t);
  recordDecision(env, 'old-mtime', 'define_subagent', { decision: 'ask', guard: 'onSubagent', reason: '예시' });
  utimesSync(join(dir, sessionDigest('old-mtime') + '.jsonl'), 1, 1);
  assert.equal((await asks()).asks, 1);
});
