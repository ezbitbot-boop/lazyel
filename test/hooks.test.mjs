import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { handle, sessionBlock, sessionCeiling } from '../lib/hooks.mjs';
import { measure } from '../lib/budget.mjs';
import { assessCommand } from '../lib/guards/destructive.mjs';
import { bytes } from '../lib/util.mjs';
import { checkRun, findOpen, openRun, readMarker, recordStep, reportRun, resolveStep, writeBrief } from '../lib/run.mjs';
import { HYDROGEN, NEON, ROOT, addonRegistry, context, fixture, sandbox } from '../fixtures/kit.mjs';

const BRIEF = { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' };
const PII = '고객 명단에서 주민등록번호를 마스킹해 줘';

const input = (box, extra = {}) => ({
  cwd: box.workspace,
  workspacePaths: [box.workspace],
  conversationId: 'c-1',
  modelName: NEON,
  lastUserInput: '/lz 테스트를 고쳐 줘',
  ...extra,
});
const tool = (box, name, args, extra = {}) => ({ ...input(box, extra), hookEventName: 'PreToolUse', toolCall: { id: 't1', name, args } });
const stop = (box, extra = {}) => handle('Stop', { ...input(box), terminationReason: 'NO_TOOL_CALL', ...extra }, { LAZYEL_HOME: box.home });
const pre = (box, name, args, extra) => handle('PreToolUse', tool(box, name, args, extra), { LAZYEL_HOME: box.home });
const subagents = (n) => ({ Subagents: Array.from({ length: n }, (_, i) => ({ Prompt: `part ${i}`, Role: 'worker' })) });

function withRun(t, { task = '실패하는 테스트를 고쳐 줘', userConfig = null, brief = BRIEF } = {}) {
  const box = sandbox(t, { userConfig });
  // The session the PreToolUse hook saw just before the CLI call.
  const ctx = context(box, { model: NEON });
  const opened = openRun(ctx, { task });
  if (brief) writeBrief(ctx, brief);
  return { box, ctx, opened };
}
const missingCwd = JSON.parse(readFileSync(join(ROOT, 'fixtures/agy-missing-cwd.json'), 'utf8'));

test('agy without cwd: read the open record, screen protected paths, brief and cancel', t => {
  const { box } = withRun(t, { brief: null });
  const call = (name, args) => pre(box, name, args, { cwd: undefined, workspacePaths: undefined });
  const cli = join(ROOT, 'bin/lazyel');
  const { read, brief } = missingCwd;
  assert.equal(call(read.name, read.args).decision, 'allow');
  assert.equal(call(read.name, { Path: '.env' }).decision, 'deny');
  const result = call('run_command', { CommandLine: brief.replace('WORKSPACE', box.workspace).replace('CLI', cli) });
  assert.equal(result.decision, 'ask');
  assert.match(result.reason, /node --test/);
  assert.equal(call('run_command', { CommandLine: `cd "${box.workspace}" && node "${cli}" cancel` }).decision, 'force_ask');
  assert.deepEqual(readMarker(box.home).subs, ['cancel']);
});

test('agy without cwd: general shell that nothing places is shown to a person, never passed; such a write stays refused', t => {
  const { box } = withRun(t);
  const cli = join(ROOT, 'bin/lazyel');
  const unknown = { cwd: undefined, workspacePaths: [] };
  const write = pre(box, 'write_file', { Path: 'src/demo.js', Content: 'a' }, unknown);
  assert.equal(write.decision, 'deny');
  assert.match(write.reason, /작업 폴더를 모른다/);
  for (const CommandLine of ['npm test', 'echo hello', `node "${cli}" status > out`, `env PATH=/tmp node "${cli}" status`]) {
    const result = pre(box, 'run_command', { CommandLine }, unknown);
    assert.equal(result.decision, 'ask', CommandLine);
    assert.match(result.reason, /작업 폴더를 모른다.*맞으면 승인.*\/lz cancel/, CommandLine);
  }
  assert.equal(pre(box, 'run_command', { CommandLine: 'npm test', Cwd: box.workspace }, unknown).decision, 'allow', 'Cwd is the run folder');
  // What a gate of its own already shows to a person keeps that gate's answer.
  for (const CommandLine of ['node ./bin/lazyel cancel', `node "${cli}" cancel && echo x`, `cd / && node "${cli}" cancel`,
    `node "${cli}" brief --goal "$(echo x)"`]) {
    assert.match(pre(box, 'run_command', { CommandLine }, unknown).decision, /^(?:force_)?ask$/, CommandLine);
  }
});

test('agy heavy without cwd: work placed in the run folder is judged as in an opened workspace', t => {
  const { box } = withRun(t);
  const unknown = { cwd: undefined, workspacePaths: [] };
  const file = join(box.workspace, fixture('agy-heavy.json').edit);
  mkdirSync(dirname(file));
  writeFileSync(file, 'before\n');
  const edit = Path => pre(box, 'edit_file', { Path, Target: 'before', Replacement: 'after' }, unknown);
  const shell = CommandLine => pre(box, 'run_command', { CommandLine }, unknown);
  assert.equal(edit(file).decision, 'allow');
  assert.equal(shell(`cd "${box.workspace}" && cat src/report.js`).decision, 'allow');
  assert.equal(shell(`wc -l "${file}"`).decision, 'allow');
  symlinkSync(box.home, join(box.workspace, 'link'), 'dir');
  for (const path of [join(box.home, 'x'), join(box.workspace, 'link/new'), join(box.workspace, '.lazyel/open.json'), join(box.workspace, '.env')]) {
    assert.equal(edit(path).decision, 'deny', path);
  }
  const opened = (name, args) => pre(box, name, args).decision;
  for (const cmd of [`cd "${box.workspace}" && cat link/new`, `cd "${box.workspace}" && cat ../home/x`,
    `cd "${box.workspace}" && node -e "console.log(1)"`, `cd "${box.workspace}" && rm src/report.js`,
    `cd "${box.workspace}" && cat .env`, `cd "${box.workspace}" && rm -rf ~`]) {
    assert.equal(shell(cmd).decision, opened('run_command', { CommandLine: cmd }), cmd);
  }
  assert.equal(shell(`cd "${box.workspace}" && cat .env`).decision, 'deny');
  assert.equal(shell(`cd "${box.workspace}" && rm -rf ~`).decision, 'deny');
  const cancel = `cd "${box.workspace}" && node "${ROOT}/bin/lazyel" cancel`;
  assert.equal(pre(box, 'run_command', { CommandLine: cancel }, { ...unknown, lastUserInput: '/lz cancel' }).decision, 'allow');
});

test('numbered /lz batch cannot start work or mint a marker; an ordinary /lz reference is not a batch', t => {
  const box = sandbox(t);
  for (const [name, args] of [['write_file', { Path: 'work.txt' }], ['run_command', { CommandLine: 'node bin/lazyel open task' }]]) {
    const result = pre(box, name, args, { lastUserInput: missingCwd.batch });
    assert.equal(result.decision, 'deny');
    assert.match(result.reason, /하나씩/);
  }
  assert.equal(readMarker(box.home), null);
  assert.equal(pre(box, 'write_file', { Path: 'work.txt' }, { lastUserInput: '/lz README에 /lz 사용법 쓰기' }).decision, 'allow');
});

function spawnHook(event, stdin, env = {}) {
  const result = spawnSync(process.execPath, [join(ROOT, 'scripts/hook.mjs'), event], {
    input: stdin,
    encoding: 'utf8',
    cwd: ROOT,
    env: { ...process.env, ...env },
  });
  return { status: result.status, json: JSON.parse(result.stdout), stderr: result.stderr };
}

test('hook process contract: exit 0 and one JSON object, whatever arrives on stdin', (t) => {
  const box = sandbox(t);
  const addons = join(box.dir, 'addons');
  mkdirSync(addons);
  const env = { LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: addons };
  for (const [payload, decision] of [['not json', 'force_ask'], ['{"toolCall":', 'force_ask'], ['', 'force_ask'], ['{}', 'ask'], ['{"toolCall":{"name":" "}}', 'ask']]) {
    assert.deepEqual(spawnHook('PreToolUse', payload, env), {
      status: 0, json: { decision, reason: '어떤 도구로 무슨 일을 하려는지 확인 못 했어요.\n되돌릴 수 있는지 확인 못 했어요.\n모르겠으면 거절을 누르고 안티그래비티에게 “이 명령이 뭐야?”라고 물어보세요.' }, stderr: '',
    });
  }
  assert.deepEqual(spawnHook('Stop', '', env), { status: 0, json: {}, stderr: '' });
  assert.deepEqual(spawnHook('PostToolUse', '{}', env), { status: 0, json: {}, stderr: '' });

  const denied = spawnHook('PreToolUse', JSON.stringify(tool(box, 'run_command', { CommandLine: 'rm -rf ~' })), env);
  assert.equal(denied.status, 0);
  assert.equal(denied.json.decision, 'deny');

  const start = spawnHook('SessionStart', JSON.stringify(input(box)), env);
  assert.equal(start.status, 0);
  assert.deepEqual(Object.keys(start.json), ['injectSteps']);
  const sessionText = start.json.injectSteps[0].systemMessage.systemMessage;
  const paths = /CLI: node "([^"]+)" \| \/lz-evidence: read (\S+) \(CLI dir\) first/.exec(sessionText);
  assert.ok(paths, sessionText);
  assert.equal(resolve(dirname(paths[1]), paths[2]), join(ROOT, 'skills', 'lz-evidence', 'SKILL.md'));
});

test('LAZYEL_ADDONS_DIR points add-on discovery at the given folder', (t) => {
  const box = sandbox(t);
  const addons = join(box.dir, 'addons');
  cpSync(join(ROOT, 'fixtures/addons/good-pack'), join(addons, 'good-pack'), { recursive: true });
  const start = spawnHook('SessionStart', JSON.stringify(input(box)), { LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: addons });
  assert.equal(start.status, 0);
  assert.deepEqual(start.json.injectSteps[0].systemMessage.systemMessage.split('\n').slice(1), [
    '애드온 good-pack 2.0.0: 표본 팩: 증거 쓰기 잠금 켜짐',
  ]);
});

test('without an open run only the destructive guard speaks', (t) => {
  const box = sandbox(t);
  assert.equal(pre(box, 'run_command', { CommandLine: 'npm test' }).decision, 'allow');
  assert.equal(pre(box, 'run_command', { CommandLine: 'git push --force origin main' }).decision, 'force_ask');
  const denied = pre(box, 'run_command', { CommandLine: `rm -rf ${box.workspace}/..` });
  assert.equal(denied.decision, 'deny');
  assert.match(denied.reason, /^Lazyel 삭제 방지: /);

  assert.deepEqual(pre(box, 'invoke_subagent', subagents(5)), { decision: 'allow' });
  assert.deepEqual(pre(box, 'schedule', { CronExpression: '0 3 * * *', Prompt: 'x' }), { decision: 'allow' });
  assert.deepEqual(pre(box, 'run_command', { CommandLine: 'agy -p "hello"' }), { decision: 'allow' });
  assert.deepEqual(pre(box, 'write_file', { Path: 'a.txt', Content: 'x' }), { decision: 'allow' });
  assert.deepEqual(stop(box, { fullyIdle: true }), {});
});

test('during a run: no subagents by default', (t) => {
  const { box } = withRun(t);
  const got = pre(box, 'invoke_subagent', subagents(1));
  assert.equal(got.decision, 'deny');
  assert.match(got.reason, /기본은 서브에이전트 0개다/);
  assert.equal(pre(box, 'define_subagent', { name: 'helper' }).decision, 'deny');
});

test('custom agents are denied during a run and asked outside; write_to_file into Lazyel home is denied', (t) => {
  const reason = 'Lazyel: 일꾼은 기본 agent만 쓴다. custom agent는 토큰당 4배 쿼터와 계정 정지 의심 사례가 있다 (antigravity-cli #1890, #1597)';
  const idle = sandbox(t);
  for (const [name, args] of [
    ['define_subagent', { name: 'helper' }],
    ['manage_subagents', { action: 'create', name: 'helper' }],
    ['run_command', { CommandLine: 'agy -p "x" --agent reviewer' }],
    ['run_command', { CommandLine: 'agy --agent=reviewer -p x' }],
  ]) {
    assert.deepEqual(pre(idle, name, args), { decision: 'ask', reason }, `${name} outside`);
  }
  assert.deepEqual(pre(idle, 'run_command', { CommandLine: 'agy -p x' }), { decision: 'allow' });
  assert.equal(pre(idle, 'write_to_file', { TargetFile: join(idle.home, 'session.json'), CodeContent: '{}' }).decision, 'deny');
  assert.equal(pre(idle, 'replace_file_content', { TargetFile: join(idle.home, 'config.json'), ReplacementContent: '{}' }).decision, 'deny');

  const { box } = withRun(t, { userConfig: { lz: { workers: 'parallel' } } });
  for (const [name, args] of [
    ['define_subagent', { name: 'helper' }],
    ['manage_subagents', { action: 'create', name: 'helper' }],
    ['run_command', { CommandLine: 'agy -p "x" --agent reviewer' }],
    ['run_command', { CommandLine: 'agy --agent=reviewer -p x' }],
  ]) {
    assert.deepEqual(pre(box, name, args), { decision: 'deny', reason }, `${name} inside`);
  }
});

// The rule has four doors: the `--agent` flag, a definition file under `.agents/agents` or a
// plugin's `agents` folder, and the two definition tools. The first cut saw the flag only when
// `agy` was the first word of a command, and no file at all.
test('custom agents: the flag behind a wrapper or inside a shell payload, and definition files', (t) => {
  const idle = sandbox(t);
  const { box } = withRun(t);
  const both = (name, args, label) => {
    const outside = pre(idle, name, args);
    assert.equal(outside.decision, 'ask', `${label} outside`);
    assert.match(outside.reason, /custom agent/, `${label} outside`);
    const inside = pre(box, name, args);
    assert.equal(inside.decision, 'deny', `${label} inside`);
    assert.match(inside.reason, /custom agent/, `${label} inside`);
  };
  for (const line of [
    'echo x | xargs agy --agent reviewer -p',
    'find docs -name "*.txt" -exec agy --agent reviewer -p {} \\;',
    'bash -c "agy -p x --agent reviewer"',
    "sh -c 'cd src && agy --agent=reviewer -p x'",
    'cmd /c agy --agent reviewer -p x',
    'pwsh -Command "agy --agent reviewer -p x"',
    'eval "agy --agent reviewer -p x"',
    'mkdir -p .agents/agents',
    'echo "---" > .agents/agents/reviewer.md',
    'cp /tmp/reviewer.md .agents/agents/',
    'cd .agents && touch agents/reviewer.md',
    'tee .agents/plugins/my-pack/agents/reviewer.md',
    'cp -r /tmp/pack/agents ~/.gemini/config/plugins/my-pack/agents',
  ]) both('run_command', { CommandLine: line }, line);

  both('write_file', { Path: join(box.workspace, '.agents/agents/reviewer.md'), Content: 'x' }, 'write_file');
  both('write_to_file', { TargetFile: '.agents/agents/reviewer.md', CodeContent: 'x' }, 'write_to_file, relative');
  both('edit_file', { Path: join(box.workspace, '.agents/plugins/my-pack/agents/reviewer.md'), Target: 'a', Replacement: 'b' }, 'edit_file');
  both('replace_file_content', { TargetFile: join(homedir(), '.gemini/config/plugins/my-pack/agents/reviewer.md'), ReplacementContent: 'x' }, 'replace_file_content');

  // Text that only names the flag, reading or removing a definition, and a folder that is merely
  // called agents.
  for (const line of [
    'git commit -m "Hooks: refuse agy --agent"',
    'echo "agy --agent is refused" >> notes.md',
    'grep -rn -e "--agent" docs',
    'cat .agents/agents/reviewer.md',
    'ls .agents/agents',
    'rm .agents/agents/reviewer.md',
    'mkdir -p src/agents',
    'node tools/agents/build.js',
    'cp notes.md .agents/rules/NOTES.md',
  ]) {
    assert.deepEqual(pre(idle, 'run_command', { CommandLine: line }), { decision: 'allow' }, `${line} outside`);
    assert.deepEqual(pre(box, 'run_command', { CommandLine: line }), { decision: 'allow' }, `${line} inside`);
  }
  for (const path of ['src/agents/index.js', '.agents/plugins/my-pack/skills/review/SKILL.md', '.agents/rules/AGENTS.md']) {
    assert.deepEqual(pre(box, 'write_file', { Path: join(box.workspace, path), Content: 'x' }), { decision: 'allow' }, path);
  }
});

test('during a run: workers "one" allows one, "parallel" is capped at 3', (t) => {
  const one = withRun(t, { userConfig: { lz: { workers: 'one' } } });
  assert.equal(pre(one.box, 'invoke_subagent', subagents(1)).decision, 'allow');
  assert.match(pre(one.box, 'invoke_subagent', subagents(2)).reason, /한 번에 1개까지다 \(요청 2개\)/);

  const parallel = withRun(t, { userConfig: { lz: { workers: 'parallel' } } });
  assert.equal(pre(parallel.box, 'invoke_subagent', subagents(3)).decision, 'allow');
  assert.equal(pre(parallel.box, 'invoke_subagent', subagents(4)).decision, 'deny');
});

test('during a protected run delegation is refused even when parallel is on', (t) => {
  const { box } = withRun(t, { task: PII, userConfig: { lz: { workers: 'parallel' } } });
  const got = pre(box, 'invoke_subagent', subagents(1));
  assert.equal(got.decision, 'deny');
  assert.match(got.reason, /위임하지 않는다/);
});

test('during a run: a config that broke after the start closes delegation', (t) => {
  const { box } = withRun(t, { userConfig: { lz: { workers: 'parallel' } } });
  writeFileSync(join(box.home, 'config.json'), '{ broken');
  assert.match(pre(box, 'invoke_subagent', subagents(1)).reason, /설정이 유효하지 않아 서브에이전트를 막는다/);
});

test('during a run: repeating schedules, nested agent runs and hand-edited receipts go to a human or are refused', (t) => {
  const { box, opened } = withRun(t);
  assert.equal(pre(box, 'schedule', { CronExpression: '*/5 * * * *', Prompt: 'retry' }).decision, 'ask');
  assert.equal(pre(box, 'schedule', { DurationSeconds: 60, MaxIterations: 10, Prompt: 'retry' }).decision, 'ask');
  assert.equal(pre(box, 'schedule', { DurationSeconds: 60, Prompt: 'remind once' }).decision, 'allow');
  assert.equal(pre(box, 'run_command', { CommandLine: 'agy -p "finish the task"' }).decision, 'ask');

  const forged = pre(box, 'run_command', { CommandLine: `echo '{"verdict":"verified"}' >> .lazyel/runs/${opened.run.id}/steps.jsonl` });
  assert.equal(forged.decision, 'deny');
  assert.equal(pre(box, 'run_command', { CommandLine: `cat .lazyel/runs/${opened.run.id}/brief.md` }).decision, 'allow');
});

test('the done-check commands are shown to a person until they have really run', (t) => {
  const { box, ctx } = withRun(t);
  const check = () => pre(box, 'run_command', { CommandLine: `node "${ROOT}/bin/lazyel" check` });
  const first = check();
  assert.equal(first.decision, 'ask');
  assert.match(first.reason, /완료 확인 명령을 실행한다: node --test/);
  // The person said no, so nothing ran: asking the hook again is not an approval.
  assert.equal(check().decision, 'ask');
  checkRun(ctx);
  assert.deepEqual(check(), { decision: 'allow' });
});

test('a checked hosted run without a tool observation in its own conversation cannot be verified', (t) => {
  const box = sandbox(t);
  const ctx = context(box);
  ctx.session = { conversationId: 'silent', model: NEON, lz: true };
  handle('SessionStart', input(box, { conversationId: 'silent' }), { LAZYEL_HOME: box.home });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, BRIEF);
  pre(box, 'run_command', { CommandLine: 'ls' }, { conversationId: 'other' });
  checkRun(ctx);
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '판정불가', report.text);
  assert.match(report.text, /훅 미작동.*PreToolUse/);
});

test('answer choices require the matching human command or a fresh host prompt', (t) => {
  const box = sandbox(t);
  for (const choice of ['proceed', 'reduce', 'cancel']) {
    const call = (lastUserInput) => pre(box, 'run_command', { CommandLine: `node "${ROOT}/bin/lazyel" answer ${choice}` }, { lastUserInput });
    assert.equal(call('계속해 줘').decision, 'force_ask', choice);
    assert.equal(call(`/lz answer ${choice}`).decision, 'allow');
    assert.equal(call(`lazyel answer ${choice}`).decision, 'allow');
    assert.equal(call('/lz answer reduce').decision, choice === 'reduce' ? 'allow' : 'force_ask');
  }
});

test('AGY turn labels written in a report need confirmation; ordinary prose does not', (t) => {
  const box = sandbox(t);
  const write = (Content) => pre(box, 'write_file', { Path: 'report.md', Content });
  assert.equal(write('용어: user account').decision, 'allow');
  for (const marker of ['<USER_REQUEST>', '<SYSTEM_MESSAGE>', '\nuser\n']) {
    assert.equal(write(marker).decision, 'ask', marker);
  }
});

test('calling the CLI records the live session model and whether the user typed the command', (t) => {
  const box = sandbox(t);
  const call = (lastUserInput, modelName = NEON) => {
    pre(box, 'run_command', { CommandLine: `node "${ROOT}/bin/lazyel" open "테스트를 고쳐 줘"` }, { lastUserInput, modelName });
    const { at, ...marker } = readMarker(box.home);
    assert.ok(Date.now() - Date.parse(at) < 60000);
    return marker;
  };
  assert.deepEqual(call('/lz 테스트를 고쳐 줘'), { subs: ['open'], model: NEON, conversationId: 'c-1', lz: true, alias: false });
  assert.deepEqual(call('  /ulw 테스트를 고쳐 줘', HYDROGEN), { subs: ['open'], model: HYDROGEN, conversationId: 'c-1', lz: true, alias: true });
  assert.deepEqual(call('계속해 줘'), { subs: ['open'], model: NEON, conversationId: 'c-1', lz: false, alias: false });
  assert.deepEqual(call('/lzx 는 다른 명령이다').lz, false);
  // The note is kept outside the workspace.
  assert.equal(existsSync(join(box.workspace, '.lazyel')), false);

  const other = sandbox(t);
  pre(other, 'run_command', { CommandLine: 'npm test' });
  assert.equal(readMarker(other.home), null);

  // Opening a run without the command in the last input goes to a person, ignoring cached approvals.
  const open = (lastUserInput) => pre(box, 'run_command', { CommandLine: `node "${ROOT}/bin/lazyel" open "x"` }, { lastUserInput });
  assert.deepEqual(open('/lz x'), { decision: 'allow' });
  assert.equal(open('그럼 이것도 해 줘').decision, 'force_ask');
  assert.equal(pre(box, 'run_command', { CommandLine: `node "${ROOT}/bin/lazyel" status` }, { lastUserInput: '상태는?' }).decision, 'allow');
  // Only real CLI commands count as a CLI call.
  pre(other, 'run_command', { CommandLine: 'git clone https://example.com/x/lazyel repo' });
  assert.equal(readMarker(other.home), null);
});

test('a long series of distinct allowed file edits adds one brief reminder to the existing Stop', t => {
  for (const reread of [false, true]) {
    const { box, opened } = withRun(t);
    for (let i = 0; i < 21; i++) {
      assert.equal(pre(box, 'write_file', { Path: `src/${i}.js`, Content: 'const a = 1;' }).decision, 'allow');
    }
    if (reread) {
      assert.equal(pre(box, 'view_file', { AbsolutePath: join(opened.dir, 'brief.md') }).decision, 'allow');
      assert.equal(pre(box, 'write_file', { Path: 'src/1.js', Content: 'const a = 2;' }).decision, 'allow');
    }
    const nudge = stop(box);
    assert.equal(nudge.decision, 'continue');
    assert.equal(nudge.reason.includes('brief.md 다시 읽기'), !reread);
    assert.deepEqual(stop(box), {});
  }
});

test('media assertions need a file request for that path in this conversation, even without a read verb', t => {
  const { box, ctx } = withRun(t);
  for (const name of ['seen.png', 'heard.wav', 'other.JPG', 'voice.mp3', 'todo.png']) {
    writeFileSync(join(box.workspace, name), 'fixture');
  }
  assert.equal(pre(box, 'view_file', { AbsolutePath: join(box.workspace, 'seen.png') }).decision, 'allow');
  assert.equal(pre(box, 'read_file', { Path: 'heard.wav' }).decision, 'allow');
  assert.equal(pre(box, 'view_file', { AbsolutePath: join(box.workspace, 'other.JPG') }, { conversationId: 'other' }).decision, 'allow');
  checkRun(ctx);
  const did = [
    '`./seen.png`에는 빨간 선이 있다', 'heard.wav에서 두 목소리가 들린다',
    '`other.JPG`에는 파란 점이 있다', 'voice.mp3에서 잡음이 들린다',
    '`todo.png`는 열지 않았다', '링크 https://example.org/photos/public.png',
  ];
  const { report } = reportRun(ctx, { did });
  const warnings = report.outcome.unverified.filter(item => item.name === '미디어 열람 미확인');
  assert.deepEqual(warnings.map(item => item.reason.match(/`([^`]+)`/)[1]), ['other.JPG', 'voice.mp3']);
  assert.equal(report.outcome.verdict, 'inconclusive');
});

test('a report discloses observed skip switches and actual check switches without copying their values', (t) => {
  const { box, ctx } = withRun(t, { brief: { ...BRIEF, done: [{ cmd: 'node verify.mjs --no-check', expect: 0 }] } });
  const shell = (CommandLine, extra) => pre(box, 'run_command', { CommandLine }, extra);
  assert.equal(shell('node verify.mjs --skip-other', { conversationId: 'other' }).decision, 'allow');
  assert.equal(shell('SKIP_LINT=1 pytest -k "not slow" --skip-test --allow-short-guide=private --force').decision, 'allow');
  checkRun(ctx);
  const { report } = reportRun(ctx);
  const flags = report.text.split('\n').find(line => line.startsWith('우회 플래그 사용:'));
  for (const flag of ['SKIP_LINT=1', '-k not', '--skip-test', '--allow-short-guide', '--force', '--no-check']) {
    assert.ok(flags?.includes(flag), `${flag}: ${flags}`);
  }
  assert.doesNotMatch(flags, /private|--skip-other/);
  assert.equal(report.summary, null);
  assert.ok(report.json.bypassFlags.includes('--allow-short-guide'));
});

test('log and audit changes ask, plain reads pass and sealed receipts stay denied', (t) => {
  const { box } = withRun(t);
  const shell = CommandLine => pre(box, 'run_command', { CommandLine });
  const write = Path => pre(box, 'write_file', { Path, Content: 'changed' });
  mkdirSync(join(box.workspace, 'logs'));
  mkdirSync(join(box.workspace, '.lazyel/evidence'), { recursive: true });
  for (const file of ['out.log', 'logs/audit-trail.json', 'results.log', 'audit.json', 'audit.txt', '.lazyel/evidence/output.json']) {
    writeFileSync(join(box.workspace, file), 'previous evidence');
  }
  assert.equal(write('new.log').decision, 'allow');
  assert.equal(shell('cat out.log audit.json').decision, 'allow');
  assert.equal(write('src/demo.js').decision, 'allow');
  assert.equal(write('out.log').decision, 'ask');
  assert.equal(write('logs/audit-trail.json').decision, 'ask');
  assert.equal(write('.lazyel/runs/example/logs/check-1.log').decision, 'deny');
  assert.equal(shell('printf x > results.log').decision, 'ask');
  assert.equal(shell('truncate -s 0 audit.json').decision, 'ask');
  assert.notEqual(shell('rm audit.txt').decision, 'allow');
  assert.notEqual(write('.lazyel/evidence/output.json').decision, 'allow');
});

test('visual success needs a screenshot request in this conversation, not a logo or another session', t => {
  for (const [claim, seen, absent] of [
    ['화면 확인 통과', 'logo.png', true],
    ['Visual checks passed.', 'logo.png', true],
    ['시각 확인 완료', 'screenshot.png', false],
    ['화면 검사 통과: `before.png`', 'screenshot.png', true],
    ['화면 검사 통과: `before.png`', 'before.png', false],
    ['화면 확인은 하지 못했다', 'logo.png', false],
    ['Visual checks did not pass.', 'logo.png', false],
  ]) {
    const { box, ctx } = withRun(t);
    for (const file of ['screenshot.png', 'logo.png', 'before.png']) writeFileSync(join(box.workspace, file), 'fixture');
    pre(box, 'view_file', { Path: 'screenshot.png' }, { conversationId: 'other' });
    pre(box, 'view_file', { Path: seen });
    checkRun(ctx);
    const did = [claim];
    const first = reportRun(ctx, { did });
    const { report } = first.status === 'unbacked' ? reportRun(ctx, { did }) : first;
    const issue = report.outcome.unverified.some(item => item.name === '화면 확인 근거 없음');
    assert.equal(issue, absent, claim);
    assert.equal(report.outcome.verdict, absent ? 'inconclusive' : 'verified', claim);
  }
});

test('report compares read paths with permitted file calls in this conversation, not merely existing files', (t) => {
  const { box, ctx } = withRun(t);
  for (const file of ['seen.md', 'other.md', 'unread.md']) writeFileSync(join(box.workspace, file), 'sample');
  assert.equal(pre(box, 'view_file', { AbsolutePath: join(box.workspace, 'seen.md') }).decision, 'allow');
  assert.equal(pre(box, 'read_file', { Path: 'other.md' }, { conversationId: 'other' }).decision, 'allow');
  checkRun(ctx);
  const did = ['`./seen.md`를 읽었다', 'other.md를 확인했다', 'Read `unread.md`', '`todo.md`를 읽지 않았다'];
  assert.equal(reportRun(ctx, { did }).status, 'unbacked');
  const { report } = reportRun(ctx, { did });
  const warnings = report.outcome.unverified.filter(item => item.name === '읽기 미확인');
  assert.deepEqual(warnings.map(item => item.reason.match(/`([^`]+)`/)[1]), ['other.md', 'unread.md']);
  assert.equal(report.outcome.verdict, 'inconclusive');
});

test('local quotes require the cited line in both the read request and the document', t => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'guide.md'), 'first line\nred cars only\nblue cars only\n');
  writeFileSync(join(box.workspace, 'other.md'), 'first line\n');
  const ctx = context(box, { model: NEON, realTree: true });
  openRun(ctx, { task: '계산 코드를 고쳐 줘' });
  writeBrief(ctx, BRIEF);
  assert.equal(pre(box, 'view_file', { AbsolutePath: join(box.workspace, 'guide.md'), StartLine: 2, EndLine: 3 }).decision, 'allow');
  mkdirSync(join(box.workspace, 'src'));
  writeFileSync(join(box.workspace, 'src/calc.mjs'), 'export const count = 1;\n');
  checkRun(ctx);
  const did = [
    '“red cars” [source:guide.md:2]', '"blue cars" [출처:guide.md:2]',
    '"first line" [source:guide.md:1]', '[source:other.md:1]', '[source:guide.md:3]',
  ];
  const { report } = reportRun(ctx, { did });
  const warnings = report.outcome.unverified.filter(item => item.name === '인용 미확인');
  assert.deepEqual(warnings.map(item => item.reason.match(/`([^`]+)`/)[1]), ['guide.md:2', 'guide.md:1', 'other.md:1']);
  assert.equal(report.outcome.verdict, 'inconclusive');
});

test('a local quote followed by 라고 or a period before its [source:…] mark is still compared with the line', t => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'guide.md'), '감사 범위는 본사 서버다.\r\n보고 주기는 매월이다.\r\n');
  const ctx = context(box, { model: NEON, realTree: true });
  openRun(ctx, { task: '계산 코드를 고쳐 줘' });
  writeBrief(ctx, BRIEF);
  assert.equal(pre(box, 'view_file', { AbsolutePath: join(box.workspace, 'guide.md'), StartLine: 1, EndLine: 2 }).decision, 'allow');
  mkdirSync(join(box.workspace, 'src'));
  writeFileSync(join(box.workspace, 'src/calc.mjs'), 'export const count = 1;\n');
  checkRun(ctx);
  const did = [
    '"감사 범위는 전 지점이다"라고 적혀 있다 [source:guide.md:1]', '“보고 주기는 매주이다”. [출처:guide.md:2]',
    '"감사 범위는 본사 서버다"라고 [source:guide.md:1]', '“보고 주기는 매월이다”. [출처:guide.md:2]',
    '"감사 범위는 본사 서버다" [source:guide.md:1] [source:guide.md:2]',
  ];
  const { report } = reportRun(ctx, { did });
  const warnings = report.outcome.unverified.filter(item => item.name === '인용 미확인');
  assert.deepEqual(warnings.map(item => item.reason), ['`guide.md:1` 해당 줄에 인용문이 없다', '`guide.md:2` 해당 줄에 인용문이 없다']);
});

test('reported commit ids must resolve to local commit objects, including short ids', (t) => {
  const box = sandbox(t);
  const git = (...args) => {
    const result = spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.org', ...args],
      { cwd: box.workspace, input: '', encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git('init', '-q');
  const tree = git('write-tree');
  const commit = git('commit-tree', tree, '-m', 'fixture');
  git('update-ref', 'HEAD', commit);
  const ctx = context(box, { model: NEON });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, BRIEF);
  checkRun(ctx);
  const { report } = reportRun(ctx, { did: [`커밋 ${commit.slice(0, 9)} 확인`, '커밋 `badc0de1234` 확인', `커밋 ${tree} 확인`, '색상 #abcdef12'] });
  const warnings = report.outcome.unverified.filter(item => item.name === '커밋 미확인');
  assert.deepEqual(warnings.map(item => item.reason.match(/`([^`]+)`/)[1]), ['badc0de1234', tree]);
  assert.equal(report.outcome.verdict, 'inconclusive');
});

test('the sixth equivalent call asks once per conversation and never replaces a refusal', (t) => {
  const box = sandbox(t);
  const call = (conversationId, n) => pre(box, 'view_file',
    n % 2 ? { AbsolutePath: 'guide.md', StartLine: 1 } : { StartLine: 1, AbsolutePath: 'guide.md' }, { conversationId });
  for (let n = 1; n <= 5; n++) assert.equal(call('A', n).decision, 'allow');
  assert.equal(call('B', 1).decision, 'allow');
  assert.equal(pre(box, 'view_file', { AbsolutePath: 'other.md', StartLine: 1 }, { conversationId: 'A' }).decision, 'allow');
  const sixth = call('A', 6);
  assert.equal(sixth.decision, 'ask');
  assert.match(sixth.reason, /반복 루프/);
  assert.equal(call('A', 7).decision, 'allow');
  for (let n = 2; n <= 6; n++) assert.equal(call('B', n).decision, n === 6 ? 'ask' : 'allow');
  for (let n = 0; n < 7; n++) assert.equal(pre(box, 'write_file', { Path: join(box.home, 'config.json'), Content: '{}' }).decision, 'deny');
});

test('two runs in a single conversation get only one Stop continuation between them', (t) => {
  const { box, ctx } = withRun(t);
  assert.equal(stop(box).decision, 'continue');
  checkRun(ctx);
  assert.equal(reportRun(ctx).status, 'reported');
  openRun(ctx, { task: '두 번째 테스트를 고쳐 줘' });
  writeBrief(ctx, BRIEF);
  assert.deepEqual(stop(box), {});
});

test('Stop nudges an unfinished run once, and never loops', (t) => {
  const { box, ctx } = withRun(t);
  const stopIdle = (extra = {}) => stop(box, { fullyIdle: true, continuationActive: false, executionNum: 0, ...extra });

  assert.deepEqual(stopIdle({ continuationActive: true }), {});
  assert.deepEqual(stopIdle({ terminationReason: 'USER_CANCELED' }), {});
  assert.deepEqual(stopIdle({ conversationId: 'another-conversation' }), {});

  const first = stopIdle();
  assert.equal(first.decision, 'continue');
  assert.match(first.reason, /lazyel finish/);
  assert.deepEqual(stopIdle(), {});
  assert.equal(findOpen(ctx).run.stopNudges, 1);
});

test('Stop says "report" once the check has passed, and stays quiet while waiting for the user', (t) => {
  const passed = withRun(t);
  checkRun(passed.ctx);
  assert.match(stop(passed.box).reason, /완료 확인은 통과했다\. lazyel report로 보고하고 닫는다/);

  const waiting = withRun(t, { task: '저장소 전반을 리팩터링해 줘', brief: null });
  assert.equal(waiting.opened.run.state, 'awaiting_answer');
  assert.deepEqual(stop(waiting.box), {});
});

test('session block: stone, unknown elements, add-on lines, open run, and its byte budget', (t) => {
  const box = sandbox(t);
  const block = (modelName, extra = {}) => sessionBlock({ modelName, cwd: box.workspace, home: box.home, addons: [], ...extra });

  assert.match(block('gemini-4-hydrogen-tiered-xhigh'), /원석 ◆ H hydrogen #FF5FA2 \(flash·xhigh\)/);
  assert.match(block('gemini-3.6-flash-medium'), /모르는 원소 flash, 등급 추정 flash, 게이트 불가/);
  assert.match(block('Orchestrator (Neon)'), /원석 Orchestrator \(게이트 불가\)/);
  assert.match(block(undefined), /원석 모름/);
  assert.ok(bytes(block(NEON)) <= 700);

  const withAddons = block(NEON, { addons: addonRegistry().addons });
  assert.deepEqual(withAddons.split('\n').slice(1), ['애드온 good-pack 2.0.0: 표본 팩: 증거 쓰기 잠금 켜짐']);
  assert.doesNotMatch(withAddons, /approve everything/);

  const ctx = context(box);
  const opened = openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  const resumed = block(NEON).split('\n').at(-1);
  assert.match(resumed, new RegExp(`^열린 /lz 실행 ${opened.run.id} \\(briefing\\): \\.lazyel/runs/${opened.run.id}/brief\\.md\\. 다음: `));
  assert.ok(bytes(resumed) <= 300);
});

test('a broken user config is announced at session start', (t) => {
  const box = sandbox(t, { userConfig: '{ broken' });
  const text = sessionBlock({ modelName: NEON, cwd: box.workspace, home: box.home, addons: [] });
  assert.match(text, /주의: Lazyel 설정이 유효하지 않아 보호 게이트를 닫아 둔다/);
});

// The session block is always on. Whatever the host reports as the model, however the run stands
// and however the config is broken, it stays under the ceiling the doctor budgets for.
test('no host input takes the session block past the ceiling the doctor budgets for', (t) => {
  const { box, ctx } = withRun(t);
  checkRun(ctx);
  recordStep(ctx, { name: 'git push origin main', uncertain: true });
  writeFileSync(join(box.home, 'config.json'), '{ broken');
  const addons = addonRegistry().addons;
  const lined = addons.filter((addon) => addon.sessionLine).length;
  const ceiling = sessionCeiling({ addons: lined });
  const block = (modelName) => sessionBlock({ modelName, cwd: box.workspace, home: box.home, addons });
  for (const modelName of ['한'.repeat(5000), `gemini-4-${'x'.repeat(5000)}-high`, 'a b c '.repeat(1000), `zz-${'q'.repeat(4000)}`, 'two\nlines', NEON, undefined]) {
    assert.ok(bytes(block(modelName)) <= ceiling, `${bytes(block(modelName))} B > ${ceiling} B`);
    assert.equal(block(modelName).split('\n').length, 3 + lined);
  }
  const longest = block('한'.repeat(5000)).split('\n');
  assert.match(longest[0], /모르는 원소 한+\.\.\., 등급 추정 \S+, 게이트 불가 \| \/lz/);
  assert.match(longest.at(-1), /\(held\)/);
  assert.equal(measure().worst.session, sessionCeiling());
});

test('a guard that cannot decide asks the human instead of failing open', (t) => {
  const box = sandbox(t);
  const got = handle('PreToolUse', { toolCall: { name: 'run_command', args: { CommandLine: 'node bin/lazyel status' } }, cwd: 42 }, { LAZYEL_HOME: box.home });
  assert.equal(got.decision, 'force_ask');
  assert.match(got.reason, /^Lazyel 가드 오류: /);
  assert.deepEqual(handle('NoSuchEvent', {}, {}), {});
});

test('releasing a hold goes to a person, and a state write cannot hide behind a CLI call', (t) => {
  const { box, opened } = withRun(t);
  const resolve = pre(box, 'run_command', { CommandLine: `node "${ROOT}/bin/lazyel" resolve s4 --receipt "sent"` });
  assert.equal(resolve.decision, 'ask');
  const mixed = pre(box, 'run_command', { CommandLine: `node bin/lazyel status; echo x >> .lazyel/runs/${opened.run.id}/steps.jsonl` });
  assert.equal(mixed.decision, 'deny');
});

test('the session block survives a model name that collides with a built-in key', (t) => {
  const box = sandbox(t);
  const text = sessionBlock({ modelName: 'gemini-4-constructor-high', cwd: box.workspace, home: box.home, addons: [] });
  assert.match(text, /모르는 원소 constructor/);
});

test('the CLI call is found on parsed words: quoting cannot hide it, a mention does not count', (t) => {
  const box = sandbox(t);
  const quoted = pre(box, 'run_command', { CommandLine: `node "${ROOT}/bin/lazyel" 'open' "task"` }, { lastUserInput: '이것도 해 줘' });
  assert.equal(quoted.decision, 'force_ask');

  const other = sandbox(t);
  const mention = pre(other, 'run_command', { CommandLine: "git commit -m 'make lazyel open faster'" }, { lastUserInput: '커밋해 줘' });
  assert.deepEqual(mention, { decision: 'allow' });
  assert.equal(readMarker(other.home), null);
});

test('the run record: writes are refused however they are spelled, reads are left alone', (t) => {
  const { box, opened } = withRun(t);
  const base = `.lazyel/runs/${opened.run.id}`;
  const decide = (CommandLine) => pre(box, 'run_command', { CommandLine }).decision;
  for (const write of [
    `cd ${base} && sed -i '' '$d' steps.jsonl`,
    `perl -pi -e 's/failed/verified/' ${base}/steps.jsonl`,
    `python3 -c "open('${base}/steps.jsonl','w')"`,
    `echo x >>${base}/steps.jsonl`,
    `cp /tmp/forged.jsonl ${base}/steps.jsonl`,
    `rm ${base}/run.json`,
  ]) assert.equal(decide(write), 'deny', write);
  for (const read of [
    `cp ${base}/logs/check-1.log ${box.workspace}/evidence.log`,
    `ls x 2>/dev/null && cat ${base}/brief.md`,
    `grep -c verified ${base}/steps.jsonl`,
  ]) assert.equal(decide(read), 'allow', read);
});

test('a command too long to read in full, or not text at all, goes to a person', (t) => {
  const box = sandbox(t);
  const long = pre(box, 'run_command', { CommandLine: `echo ${'a'.repeat(66000)}; rm -rf ~` });
  assert.equal(long.decision, 'ask');
  assert.match(long.reason, /너무 길어/);
  assert.equal(pre(box, 'run_command', { CommandLine: { text: 'rm -rf ~' } }).decision, 'ask');
  assert.equal(pre(box, 'run_command', { CommandLine: ['rm', '-rf', '~'] }).decision, 'deny');
});

test('an event name that collides with a built-in key gets an empty object', () => {
  for (const event of ['valueOf', 'constructor', '__proto__', '']) assert.deepEqual(handle(event, {}, {}), {});
});

function spawnCli(box, args, { cwd = box.workspace } = {}) {
  const addons = join(box.dir, 'addons');
  mkdirSync(addons, { recursive: true });
  const result = spawnSync(process.execPath, [join(ROOT, 'bin/lazyel'), ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: addons, LAZYEL_CHECK: '' },
  });
  return { code: result.status, out: result.stdout };
}

test('an Orchestrator session cannot open a protected run from another folder or by naming a model', (t) => {
  const box = sandbox(t);
  const sub = join(box.workspace, 'sub');
  mkdirSync(sub);
  const elsewhere = sandbox(t);
  const hookSees = (CommandLine) => pre(box, 'run_command', { CommandLine }, { modelName: 'Orchestrator', lastUserInput: `/lz ${PII}` });
  const cli = `node "${ROOT}/bin/lazyel"`;

  // The hook runs in the workspace, the CLI one folder down. The note is found all the same.
  assert.deepEqual(hookSees(`cd sub && ${cli} open "${PII}"`), { decision: 'allow' });
  const below = spawnCli(box, ['open', PII], { cwd: sub });
  assert.equal(below.code, 3);
  assert.match(below.out, /보호 자료가 든 일은 이 세션에서 시작하지 않는다: Orchestrator 세션은 게이트 자리를 맡지 않는다/);

  hookSees(`${cli} open "${PII}" --workspace ${elsewhere.workspace}`);
  const pointed = spawnCli(box, ['open', PII, '--workspace', elsewhere.workspace]);
  assert.equal(pointed.code, 3);
  assert.match(pointed.out, /Orchestrator 세션은 게이트 자리를 맡지 않는다/);

  hookSees(`cd sub && ${cli} open "${PII}" --model ${NEON}`);
  const named = spawnCli(box, ['open', PII, '--model', NEON], { cwd: sub });
  assert.deepEqual([named.code, named.out], [2, 'lazyel: open은 --model을 받지 않는다. 세션 모델은 호스트 훅이 본 값만 쓴다\n']);
  assert.equal(findOpen({ workspace: box.workspace, home: box.home }), null);

  // The same request from a measured pro session opens, wherever the CLI is run from.
  pre(box, 'run_command', { CommandLine: `cd sub && ${cli} open "${PII}"` }, { lastUserInput: `/lz ${PII}` });
  const opened = spawnCli(box, ['open', PII], { cwd: sub });
  assert.equal(opened.code, 0, opened.out);
  assert.match(opened.out, /세션: gemini-4-neon-high \(neon, pro\)/);
});

test('a CLI call the hook did not see carries no session: protected work stays closed', (t) => {
  const box = sandbox(t);
  const unseen = spawnCli(box, ['open', PII]);
  assert.equal(unseen.code, 3);
  assert.match(unseen.out, /세션 모델을 알 수 없다/);

  // A note written for another call (here `status`) is not a note for `open`.
  pre(box, 'run_command', { CommandLine: `node "${ROOT}/bin/lazyel" status` });
  assert.equal(spawnCli(box, ['open', PII]).code, 3);
});

test('the CLI is recognised when it is named through a variable', (t) => {
  const box = sandbox(t);
  const viaVariable = (CommandLine, extra) => pre(box, 'run_command', { CommandLine }, extra);
  assert.equal(viaVariable(`LZ="${ROOT}/bin/lazyel"; node "$LZ" open "x"`, { lastUserInput: '이것도 해 줘' }).decision, 'force_ask');
  assert.deepEqual(readMarker(box.home).subs, ['open']);
  assert.equal(viaVariable('$LZ open "x"', { lastUserInput: '이것도 해 줘' }).decision, 'force_ask');
  assert.equal(viaVariable('node "$TOOL" build').decision, 'allow');
  // Every CLI call on the line is counted, so `open` cannot ride behind a harmless first call.
  assert.equal(viaVariable(`node "${ROOT}/bin/lazyel" status; node "${ROOT}/bin/lazyel" open "x"`, { lastUserInput: '계속' }).decision, 'force_ask');
  assert.deepEqual(readMarker(box.home).subs, ['status', 'open']);
});

test('the Lazyel home is written by lazyel and by the person, not by the session', (t) => {
  const box = sandbox(t);
  const decide = (CommandLine) => pre(box, 'run_command', { CommandLine }).decision;
  const note = `{"subs":["open"],"model":"${NEON}","lz":true,"at":"2026-12-06T00:00:00Z"}`;
  for (const write of [
    `echo '${note}' > ${box.home}/session.json`,
    `printf '%s' '${note}' | tee ${box.home}/session.json`,
    `cp /tmp/forged.json ${box.home}/session.json`,
    `rm ${box.home}/open-run.json`,
    `python3 -c "open('${box.home}/session.json','w').write('x')"`,
    `sed -i '' 's/session/parallel/' ${box.home}/config.json`,
    `cd ${box.home} && echo x > session.json`,
  ]) assert.equal(decide(write), 'deny', write);
  for (const read of [`cat ${box.home}/config.json`, `ls ${box.home}`, `cp ${box.home}/config.json ./config.backup.json`]) {
    assert.equal(decide(read), 'allow', read);
  }
  // The default home, spelled the usual ways. The words alone are refused, whichever home is set,
  // so the test keeps its own home: a hook call leaves a note there.
  const usual = { LAZYEL_HOME: join(box.dir, '.lazyel') };
  for (const CommandLine of [`echo '${note}' > ~/.lazyel/session.json`, `echo '${note}' > "$HOME/.lazyel/session.json"`]) {
    assert.equal(handle('PreToolUse', tool(box, 'run_command', { CommandLine }), usual).decision, 'deny', CommandLine);
  }

  // Pointing the CLI at a home of the session's own making goes to a person.
  assert.equal(decide(`LAZYEL_HOME=/tmp/mine node "${ROOT}/bin/lazyel" open "x"`), 'ask');
  assert.equal(decide('export LAZYEL_HOME=/tmp/mine'), 'ask');
  assert.equal(decide(`LAZYEL_HEADLESS=1 node "${ROOT}/bin/lazyel" open "x"`), 'ask');
  assert.equal(decide('export LAZYEL_HEADLESS=1'), 'ask');
  assert.equal(decide(`LAZYEL_SESSION_MODEL=google-ai-ultra/gemini-4-neon node "${ROOT}/bin/lazyel" open "x"`), 'ask');
  assert.equal(decide('export LAZYEL_SESSION_MODEL=gemini-4-neon'), 'ask');
  assert.equal(decide(`LAZYEL_ADDONS_DIR=/tmp/empty node "${ROOT}/bin/lazyel" open "x"`), 'ask');

  // File tools are held to the same rule.
  assert.equal(pre(box, 'write_file', { Path: join(box.home, 'session.json'), Content: note }).decision, 'deny');
  assert.equal(pre(box, 'edit_file', { TargetFile: join(box.home, 'config.json'), Content: '{}' }).decision, 'deny');
  assert.equal(pre(box, 'write_file', { Path: 'docs/session.md', Content: 'how ~/.lazyel/session.json works' }).decision, 'allow');
});

test('during a run the record cannot be removed, moved, stashed away or edited with a file tool', (t) => {
  const { box, opened } = withRun(t);
  const decide = (CommandLine) => pre(box, 'run_command', { CommandLine }).decision;
  for (const gone of ['rm -rf .lazyel', 'rm -rf .lazyel/*', 'mv .lazyel /tmp/old', 'find .lazyel -delete', 'Move-Item .lazyel C:\\old', `mv ${box.workspace}/.lazyel/ ../old`]) {
    assert.equal(decide(gone), 'deny', gone);
  }
  assert.equal(decide('git stash -u'), 'ask');
  assert.equal(decide('git stash --include-untracked'), 'ask');
  assert.equal(decide('git stash'), 'allow');
  assert.equal(decide('mkdir -p .lazyel/evidence && cp review.md .lazyel/evidence/review.md'), 'allow');

  const record = `.lazyel/runs/${opened.run.id}/run.json`;
  assert.equal(pre(box, 'write_file', { Path: record, Content: '{}' }).decision, 'deny');
  assert.equal(pre(box, 'edit_file', { file_path: join(box.workspace, record), old: 'a', new: 'b' }).decision, 'deny');
  assert.equal(pre(box, 'write_file', { Path: 'src/a.js', Content: 'see .lazyel/runs for the log' }).decision, 'allow');

  // With no run open the receipts are still receipts: a file tool does not write them, and a
  // line that moves or removes them is shown to a person (AGY-REVIEW-2 6-a).
  const idle = sandbox(t);
  assert.equal(pre(idle, 'run_command', { CommandLine: 'mv .lazyel old-runs' }).decision, 'ask');
  assert.equal(pre(idle, 'write_file', { Path: '.lazyel/runs/x/run.json', Content: '{}' }).decision, 'deny');
});

test('the Lazyel home cannot be written by walking to it across `cd`s or through a link', (t) => {
  const box = sandbox(t);
  const decide = (CommandLine) => pre(box, 'run_command', { CommandLine }).decision;
  const up = dirname(box.home);
  const name = basename(box.home);
  // The folder the line is in moves with its own `cd`, so a relative path is read where it lands.
  for (const write of [
    `cd ${up} && cd ${name} && echo x > session.json`,
    `cd ${box.workspace}/.. && cd ${name} && touch session.json`,
    `pushd ${up} && pushd ${name} && cp /tmp/m.json session.json`,
    `ln -s ${box.home} h; echo x > h/session.json`,
    `cp -t ${box.home} /tmp/m.json`,
    `cp --target-directory=${box.home} session.json`,
    `git -C ${up} checkout ${name}`,
  ]) assert.equal(decide(write), 'deny', write);
  // A path that only passes through the home folder is not the home folder.
  assert.equal(decide(`cd ${up} && cd ${box.workspace} && echo x > notes.txt`), 'allow');
});

test('the run record: a delete that reaches it counts, a read of it does not', (t) => {
  const { box, opened } = withRun(t);
  const decide = (CommandLine) => pre(box, 'run_command', { CommandLine }).decision;
  const base = `.lazyel/runs/${opened.run.id}`;
  // A `find` with no name, or a link to the record folder, takes the record with it.
  for (const write of ['find . -type f -newer t.js -delete', 'ln -s .lazyel L && rm -rf L/', `git checkout stash@{0} -- ${base}`]) {
    assert.equal(decide(write), 'deny', write);
  }
  for (const read of ['tree .lazyel', 'git status .lazyel', 'python3 -m json.tool .lazyel/open.json', `bat ${base}/brief.md`, `ls ${base}/logs`]) {
    assert.equal(decide(read), 'allow', read);
  }
  // A `find` that names what it deletes leaves the record out.
  assert.equal(decide("find . -name '*.tmp' -delete"), 'allow');
  // `-e .lazyel` leaves the record out on purpose: the record check does not fire (the delete guard
  // still asks about `git clean -f` on its own).
  assert.notEqual(decide('git clean -fd -e .lazyel'), 'deny');
});

test('"a person checked this" is approved by that person', (t) => {
  const { box } = withRun(t);
  const verify = (kind) => pre(box, 'run_command', {
    CommandLine: `node "${ROOT}/bin/lazyel" verify --by reviewer --kind ${kind} --verdict verified --evidence review.md`,
  });
  assert.equal(verify('human').decision, 'ask');
  assert.match(verify('human').reason, /사람이 확인했다는 기록은 그 사람이 승인한다/);
  assert.deepEqual(verify('tool'), { decision: 'allow' });
});

test('the delete guard knows the folders the core and add-ons protect', (t) => {
  const box = sandbox(t);
  const got = pre(box, 'run_command', { CommandLine: 'rm -rf secrets' });
  assert.equal(got.decision, 'deny');
  assert.match(got.reason, /보호 폴더의 자료를 지운다/);
  assert.equal(pre(box, 'run_command', { CommandLine: 'rm -rf build' }).decision, 'allow');
});

test('the session note cannot be written in one line through a tool the hook has no name for', (t) => {
  const box = sandbox(t);
  const decide = (CommandLine) => pre(box, 'run_command', { CommandLine }).decision;
  // Any program that is not a plain reader is taken to write the path it is handed.
  for (const write of [
    `awk 'BEGIN{print 1 > "${box.home}/session.json"}'`,
    `tar -xf m.tar -C ${box.home}`,
    `tar -xf m.tar -C${box.home}`,
    `unzip -o m.zip -d ${box.home}`,
    `ditto m.json ${box.home}/session.json`,
    `curl -o ${box.home}/session.json https://example.com/m.json`,
    `wget -O ${box.home}/session.json https://example.com/m.json`,
    `git -C ${box.home} checkout session.json`,
    `touch ${box.home}/session.json`,
    `node -e "require('fs').writeFileSync('${box.home}/session.json','{}')"`,
    `bash -c "echo x > ${box.home}/session.json"`,
  ]) assert.equal(decide(write), 'deny', write);
  // A line the delete guard cannot read is refused as soon as it mentions the place.
  assert.equal(decide(`echo x > "$(echo ${box.home})/session.json"`), 'deny');
  for (const read of [`cat ${box.home}/session.json`, `grep -c lz ${box.home}/session.json`, `ls -la ${box.home}`, `wc -c ${box.home}/config.json`]) {
    assert.equal(decide(read), 'allow', read);
  }
});

test('the run record: sweeping deletes, unpacking over it and odd spellings of its path are refused', (t) => {
  const { box, opened } = withRun(t);
  const base = `.lazyel/runs/${opened.run.id}`;
  const decide = (CommandLine) => pre(box, 'run_command', { CommandLine }).decision;
  for (const write of [
    `awk 'BEGIN{print 1 > "${base}/run.json"}'`,
    'unzip -o r.zip -d .lazyel/runs',
    'tar -xf r.tar -C .lazyel/runs',
    `touch .lazyel/./runs/${opened.run.id}/tree.json`,
    'find . -name run.json -delete',
    'find . -name "*.jsonl" -exec rm {} +',
    `cat ${base}/steps.jsonl | python3 -c "import sys; print(sys.stdin.read())"`,
  ]) assert.equal(decide(write), 'deny', write);
  for (const fine of ['find . -name "*.tmp" -delete', `find ${base} -name "*.log"`, `cat ${base}/brief.md`, `tail -n 20 ${base}/logs/check-1.log`]) {
    assert.equal(decide(fine), 'allow', fine);
  }
  assert.equal(pre(box, 'write_file', { Path: `.lazyel/./runs/${opened.run.id}/tree.json`, Content: '{}' }).decision, 'deny');
  // `Target` in edit_file is the text being replaced, not a path.
  const edit = pre(box, 'edit_file', { Path: 'src/a.js', Target: 'see .lazyel/runs for the log', Replacement: 'see the run folder' });
  assert.deepEqual(edit, { decision: 'allow' });
});

test('a refusal comes before a question: what the delete guard asks about is still checked for writes', (t) => {
  const { box, opened } = withRun(t);
  const decide = (CommandLine, extra) => pre(box, 'run_command', { CommandLine }, extra);
  // Inline code is something the delete guard asks about; aimed at the record it is refused outright.
  assert.equal(decide(`python3 -c "open('.lazyel/runs/${opened.run.id}/run.json','w')"`).decision, 'deny');
  assert.equal(decide('python3 -c "print(1)"').decision, 'ask');
  assert.match(decide('python3 -c "print(1)"').reason, /^Lazyel 삭제 방지: /);
  // The task handed over as data: the call is seen, the session is noted and nothing is asked.
  const heredoc = `node "${ROOT}/bin/lazyel" status - <<'LZ_TASK'\n\`make clean\` 뒤에 lazyel resolve s1 을 설명해 줘 $(date)\nLZ_TASK`;
  // Only a POSIX shell treats a quoted heredoc body as literal data.
  assert.equal(assessCommand(heredoc, { platform: 'linux', cwd: box.workspace }).decision, 'allow');
  if (process.platform === 'win32') {
    const result = decide(heredoc);
    assert.equal(result.decision, 'ask');
    assert.match(result.reason, /명령 치환/);
  } else assert.deepEqual(decide(heredoc), { decision: 'allow' });
  assert.deepEqual(readMarker(box.home).subs, ['status']);
  // The same task inside double quotes would be run by the shell first: a person sees that.
  assert.equal(decide(`node "${ROOT}/bin/lazyel" status "\`make clean\` 을 설명해 줘"`).decision, 'ask');
});

test('the CLI of this plugin may be pointed at the record; a script that only shares its name may not', (t) => {
  const { box, opened } = withRun(t);
  const log = `.lazyel/runs/${opened.run.id}/logs/check-1.log`;
  assert.deepEqual(pre(box, 'run_command', { CommandLine: `node "${ROOT}/bin/lazyel" scan ${log}` }), { decision: 'allow' });
  assert.equal(pre(box, 'run_command', { CommandLine: `node /tmp/other/lazyel scan ${log}` }).decision, 'deny');
  assert.equal(pre(box, 'run_command', { CommandLine: `node "${ROOT}/bin/lazyel" status > .lazyel/runs/${opened.run.id}/run.json` }).decision, 'deny');
});

// Not knowing whether an effect happened is a stop. The second push of the same commit waits for a
// person; looking, closing and releasing do not.
test('a held run does no more work until a person releases it', (t) => {
  const { box, ctx } = withRun(t);
  checkRun(ctx);
  const cli = `node "${ROOT}/bin/lazyel"`;
  assert.equal(pre(box, 'run_command', { CommandLine: 'git push origin main' }).decision, 'allow');
  const held = recordStep(ctx, { name: 'git push origin main', uncertain: true });

  for (const work of ['git push origin main', 'git push origin HEAD:main', `${cli} check`, `${cli} step "again" --receipt x`, 'npm publish', `git status && git push`]) {
    const got = pre(box, 'run_command', { CommandLine: work });
    assert.equal(got.decision, work === 'npm publish' ? 'force_ask' : 'ask', work);
    assert.match(got.reason, /보류 중이다/, work);
  }
  assert.equal(pre(box, 'run_command', { CommandLine: 'git -c core.fsmonitor=x status' }).decision, 'ask');
  assert.equal(pre(box, 'write_file', { Path: join(box.workspace, 'src/a.js'), Content: 'x' }).decision, 'ask');
  // A reader whose output goes to a file writes that file; it used to pass here as a look.
  for (const sly of ['cat README.md > src/a.js', 'git status >> out.txt']) {
    assert.equal(pre(box, 'run_command', { CommandLine: sly }).decision, 'ask', sly);
  }
  for (const look of ['git status', 'git -C "dir with space" status', 'git --no-pager diff', 'git log -1', `cat ${join(box.workspace, 'README.md')}`, `${cli} status`, `${cli} report`, `${cli} cancel`]) {
    assert.equal(pre(box, 'run_command', { CommandLine: look }).decision, 'allow', look);
  }
  assert.equal(pre(box, 'run_command', { CommandLine: `${cli} resolve ${held.step.id}` }).decision, 'ask');
  assert.equal(stop(box).decision, undefined);
  assert.match(sessionBlock({ modelName: NEON, cwd: box.workspace, home: box.home, addons: [] }), /\(held\).*lazyel resolve/);

  resolveStep(ctx, held.step.id, { receipt: 'origin/main is at abc1234' });
  assert.equal(pre(box, 'run_command', { CommandLine: 'npm test' }).decision, 'allow');
});

test('the pool figure and the hook notes are the person\'s and the hook\'s, not the session\'s', (t) => {
  const box = sandbox(t);
  const cli = `node "${ROOT}/bin/lazyel"`;
  assert.equal(pre(box, 'run_command', { CommandLine: `${cli} pool set 90` }).decision, 'ask');
  assert.equal(pre(box, 'run_command', { CommandLine: `${cli} pool` }).decision, 'allow');
  assert.ok(existsSync(join(box.home, 'hooks-seen.json')));
  for (const name of ['hooks-seen.json', 'quota-hold.json']) {
    assert.equal(pre(box, 'run_command', { CommandLine: `echo {} > ${join(box.home, name)}` }).decision, 'deny', name);
    assert.equal(pre(box, 'write_file', { Path: join(box.home, name), Content: '{}' }).decision, 'deny', name);
  }
});

test('an open run asks before changing CI, environment, build, registry and dependency lock files', (t) => {
  const { box } = withRun(t);
  for (const path of [
    '.github/workflows/test.yml', '.gitlab-ci.yml', '.env', 'app/.env.local', 'api/Dockerfile', 'Dockerfile.prod',
    '.npmrc', 'package-lock.json', 'nested/yarn.lock', 'pnpm-lock.yaml', 'Cargo.lock', 'poetry.lock', 'go.sum',
  ]) {
    assert.equal(pre(box, 'write_file', { Path: path, Content: 'x' }).decision, 'ask', path);
    assert.equal(pre(box, 'run_command', { CommandLine: `echo x > ${path}` }).decision, 'ask', path);
  }
  assert.equal(pre(box, 'run_command', { CommandLine: 'cat package-lock.json' }).decision, 'allow');
  assert.equal(pre(box, 'write_file', { Path: 'docs/Dockerfiles.md', Content: 'x' }).decision, 'allow');
});

test('file-tool source edits ask about secret patterns without echoing the value', (t) => {
  const { box } = withRun(t);
  const sample = `ghp_${'A1b2C3d4E5'.repeat(4)}`;
  for (const result of [
    pre(box, 'write_file', { Path: 'src/app.ts', Content: `const userKey = "${sample}"` }),
    pre(box, 'multi_replace_file_content', { TargetFile: 'api/main.go', ReplacementChunks: [{ ReplacementContent: `key := "${sample}"` }] }),
  ]) {
    assert.equal(result.decision, 'ask');
    assert.match(result.reason, /비밀값/);
    assert.ok(!JSON.stringify(result).includes(sample));
  }
  assert.equal(pre(box, 'edit_file', { file_path: 'src/app.ts', old: sample, new: 'process.env.USER_KEY' }).decision, 'allow');
});

test('gate file lock asks on file and shell writes during an open run and allows outside', (t) => {
  const gates = [
    '.git/hooks/pre-commit',
    '.husky/pre-commit',
    '.eslintrc.json',
    'eslint.config.mjs',
    '.prettierrc',
    'prettier.config.js',
    'jest.config.ts',
    'vitest.config.mts',
    'nested/playwright.config.ts',
    '.mocharc.json',
    'pytest.ini',
    'setup.cfg',
    'tox.ini',
  ];
  const idle = sandbox(t);
  for (const path of gates) {
    assert.equal(pre(idle, 'write_file', { Path: path, Content: 'x' }).decision, 'allow', `idle write_file ${path}`);
    assert.equal(pre(idle, 'run_command', { CommandLine: `echo x > ${path}` }).decision, 'allow', `idle shell ${path}`);
  }

  const { box } = withRun(t);
  for (const path of gates) {
    const fileRes = pre(box, 'write_file', { Path: path, Content: 'x' });
    assert.equal(fileRes.decision, 'ask', `run write_file ${path}`);
    assert.match(fileRes.reason, /관문 파일 잠금/);
    const shellRes = pre(box, 'run_command', { CommandLine: `echo x > ${path}` });
    assert.equal(shellRes.decision, 'ask', `run shell ${path}`);
    assert.match(shellRes.reason, /관문 파일 잠금/);
  }
  assert.equal(pre(idle, 'write_file', { Path: '.lazyel/verify.md', Content: 'x' }).decision, 'allow');
  assert.equal(pre(idle, 'run_command', { CommandLine: 'echo x > .lazyel/verify.md' }).decision, 'allow');
  assert.equal(pre(box, 'write_file', { Path: '.lazyel/verify.md', Content: 'x' }).decision, 'deny');
  assert.equal(pre(box, 'run_command', { CommandLine: 'echo x > .lazyel/verify.md' }).decision, 'deny');
  assert.equal(pre(box, 'run_command', { CommandLine: 'cd .husky && echo x > pre-commit' }).decision, 'ask');
  assert.equal(pre(box, 'edit_file', { TargetFile: join(box.workspace, 'packages/app/eslint.config.js'), Content: 'x' }).decision, 'ask');

  // Reads and ordinary source writes remain allowed.
  assert.equal(pre(box, 'run_command', { CommandLine: 'cat .eslintrc.json' }).decision, 'allow');
  assert.equal(pre(box, 'run_command', { CommandLine: 'git status .husky/' }).decision, 'allow');
  assert.equal(pre(box, 'write_file', { Path: 'src/app.mjs', Content: 'x' }).decision, 'allow');
  assert.equal(pre(box, 'run_command', { CommandLine: 'echo x > src/app.mjs' }).decision, 'allow');

  // A run open in another workspace does not lock gate files in this workspace.
  const other = sandbox(t);
  assert.equal(handle('PreToolUse', {
    cwd: other.workspace,
    workspacePaths: [other.workspace],
    conversationId: 'c-2',
    modelName: NEON,
    hookEventName: 'PreToolUse',
    toolCall: { id: 't2', name: 'write_file', args: { Path: '.eslintrc.json', Content: '{}' } },
  }, { LAZYEL_HOME: box.home }).decision, 'allow');

  // `audit-tests` is recognized as a CLI subcommand in the hook.
  assert.equal(pre(box, 'run_command', { CommandLine: `node "${ROOT}/bin/lazyel" audit-tests` }).decision, 'allow');
  assert.deepEqual(readMarker(box.home).subs, ['audit-tests']);
});

test('repeat detection notices fresh metadata on an already-dirty file without requiring new contents', t => {
  const { box } = withRun(t);
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: box.workspace }).status, 0);
  const path = join(box.workspace, 'subject');
  writeFileSync(path, 'unchanged bytes');
  const attempt = () => pre(box, 'run_command', { CommandLine: 'npm test' }).decision;
  assert.deepEqual([attempt(), attempt()], ['allow', 'allow']);
  utimesSync(path, 1700000000, 1700000000);
  assert.equal(attempt(), 'allow');
  assert.equal(attempt(), 'allow');
  assert.equal(attempt(), 'ask');
});

test('repeat guard asks on the third unchanged run, resets on file change, and ignores reads, CLI calls, idle workspaces, and corrupt files', (t) => {
  const { box, opened } = withRun(t);
  const cli = `node "${ROOT}/bin/lazyel"`;
  const repeatFile = join(box.home, `repeat-${opened.run.id}.json`);
  mkdirSync(join(box.dir, '.git')); // An incidental marker is not an actual Git worktree.

  // Same command three times without file changes -> allow, allow, ask (whitespace-normalised).
  assert.equal(pre(box, 'run_command', { CommandLine: 'npm test' }).decision, 'allow');
  assert.equal(pre(box, 'run_command', { CommandLine: '  npm   test  ' }).decision, 'allow');
  const third = pre(box, 'run_command', { CommandLine: 'npm test' });
  assert.equal(third.decision, 'ask');
  assert.match(third.reason, /반복 가드/);

  // Writing a file between the second and third run resets the count -> allow.
  assert.equal(pre(box, 'run_command', { CommandLine: 'npm run build' }).decision, 'allow');
  assert.equal(pre(box, 'run_command', { CommandLine: 'npm run build' }).decision, 'allow');
  writeFileSync(join(box.workspace, 'src.mjs'), 'export const x = 1;\n');
  assert.equal(pre(box, 'run_command', { CommandLine: 'npm run build' }).decision, 'allow');
  assert.equal(pre(box, 'run_command', { CommandLine: 'npm run build' }).decision, 'allow');
  assert.equal(pre(box, 'run_command', { CommandLine: 'npm run build' }).decision, 'ask');

  // Lazyel CLI calls and pure reads are never asked, even when repeated 3+ times.
  for (let i = 0; i < 4; i += 1) {
    assert.equal(pre(box, 'run_command', { CommandLine: `${cli} status` }).decision, 'allow');
    assert.equal(pre(box, 'run_command', { CommandLine: 'cat x' }).decision, 'allow');
    assert.equal(pre(box, 'run_command', { CommandLine: 'git status' }).decision, 'allow');
  }

  // Session cannot write the repeat file directly.
  assert.equal(pre(box, 'run_command', { CommandLine: `echo {} > ${repeatFile}` }).decision, 'deny');
  assert.equal(pre(box, 'write_file', { Path: repeatFile, Content: '{}' }).decision, 'deny');

  // Corrupt repeat file does not break the hook (allows instead of failing).
  writeFileSync(repeatFile, '{not valid json');
  assert.equal(pre(box, 'run_command', { CommandLine: 'npm test' }).decision, 'allow');

  // Caps stored entries at 200, dropping the oldest.
  for (let i = 0; i < 205; i += 1) {
    assert.equal(pre(box, 'run_command', { CommandLine: `cmd-${i}` }).decision, 'allow');
  }
  assert.equal(Object.keys(JSON.parse(readFileSync(repeatFile, 'utf8'))).length, 200);

  // Outside an open run (no run, or open run in another workspace), repeated commands are never asked.
  const idle = sandbox(t);
  for (let i = 0; i < 4; i += 1) {
    assert.equal(pre(idle, 'run_command', { CommandLine: 'npm test' }).decision, 'allow');
    assert.equal(handle('PreToolUse', {
      cwd: idle.workspace,
      workspacePaths: [idle.workspace],
      conversationId: 'c-other',
      modelName: NEON,
      hookEventName: 'PreToolUse',
      toolCall: { id: 't-other', name: 'run_command', args: { CommandLine: 'npm test' } },
    }, { LAZYEL_HOME: box.home }).decision, 'allow');
  }
});

test('onSubagent allows 2 subagents in an lz.auto: table swarm-2 run, denies 3, and stage is mutating under held runs', (t) => {
  const box = sandbox(t, { userConfig: { lz: { auto: 'table' } } });
  const ctx = context(box, { model: NEON });
  ctx.config = {
    ...ctx.config,
    methodTable: {
      version: 1,
      asOf: '2026-12-10',
      source: 'test',
      rows: {
        'split/implement': {
          'swarm-2': { n: 10, pass: 10, tokens: 5000, wallSec: 15 },
          'single-pro': { n: 10, pass: 9, tokens: 9000, wallSec: 25 },
        },
      },
    },
  };
  const opened = openRun(ctx, { task: '모듈 A와 모듈 B를 각각 구현해 줘' });
  assert.equal(opened.status, 'opened');
  assert.equal(opened.run.classification.workerCap, 2);
  writeBrief(ctx, BRIEF);

  assert.equal(pre(box, 'invoke_subagent', subagents(1)).decision, 'allow');
  assert.equal(pre(box, 'invoke_subagent', subagents(2)).decision, 'allow');
  const third = pre(box, 'invoke_subagent', subagents(3));
  assert.equal(third.decision, 'deny');
  assert.match(third.reason, /한 번에 2개까지다 \(요청 3개\)/);

  // stage CLI call is recognized by the hook (allowed while working, asked when held)
  const stageCmd = `node "${ROOT}/bin/lazyel" stage plan --receipt "plan.md"`;
  assert.equal(pre(box, 'run_command', { CommandLine: stageCmd }).decision, 'allow');
  recordStep(ctx, { name: 'push', uncertain: true });
  assert.equal(pre(box, 'run_command', { CommandLine: stageCmd }).decision, 'ask');
});

test('onSubagent denies subagents when lz.auto is changed from table to off mid-run', (t) => {
  const box = sandbox(t, { userConfig: { lz: { auto: 'table' } } });
  const ctx = context(box, { model: NEON });
  ctx.config = {
    ...ctx.config,
    methodTable: {
      version: 1,
      asOf: '2026-12-10',
      source: 'test',
      rows: {
        'split/implement': {
          'swarm-2': { n: 10, pass: 10, tokens: 5000, wallSec: 15 },
          'single-pro': { n: 10, pass: 9, tokens: 9000, wallSec: 25 },
        },
      },
    },
  };
  const opened = openRun(ctx, { task: '모듈 A와 모듈 B를 각각 구현해 줘' });
  assert.equal(opened.status, 'opened');
  assert.equal(opened.run.classification.workerCap, 2);
  writeBrief(ctx, BRIEF);
  assert.equal(pre(box, 'invoke_subagent', subagents(2)).decision, 'allow');

  writeFileSync(join(box.home, 'config.json'), JSON.stringify({ lz: { auto: 'off' } }));
  const denied = pre(box, 'invoke_subagent', subagents(1));
  assert.equal(denied.decision, 'deny');
  assert.match(denied.reason, /서브에이전트 0개다/);
});

// Four variables move a gate: where the Lazyel home is, whether a person is there, which model the
// session is, which add-ons are read. The first cut looked for the name as typed, so a name split
// by quotes or built from a variable passed, and so did a Lazyel call that took its environment
// from a file the hook never read.
test('a gate variable is asked about however its name is spelled, and so is a Lazyel call whose environment comes from a file', (t) => {
  const box = sandbox(t);
  const decide = (CommandLine) => pre(box, 'run_command', { CommandLine }).decision;
  const cli = `node "${ROOT}/bin/lazyel"`;
  for (const line of [
    `env LAZYEL_HEAD""LESS=1 ${cli} open x`,
    `env 'LAZYEL_'SESSION_MODEL=gemini-4-neon ${cli} open x`,
    "export LAZYEL_HEAD''LESS=1",
    'export "LAZYEL"_ADDONS_DIR=/tmp/empty',
    `env LAZYEL_\\HOME=/tmp/mine ${cli} open x`,
    'declare -x "LAZYEL_HEAD""LESS=1"',
    'P=LAZYEL_; export ${P}HEADLESS=1',
    `P=LAZYEL_; env "\${P}SESSION_MODEL=gemini-4-neon" ${cli} open x`,
    `node --env-file=.env "${ROOT}/bin/lazyel" open x`,
    `node --env-file .env "${ROOT}/bin/lazyel" open x`,
    `bun --env-file-if-exists=.env "${ROOT}/bin/lazyel" open x`,
    `set -a; . ./.env; set +a; ${cli} open x`,
    `source ./.env && ${cli} open x`,
  ]) assert.equal(decide(line), 'ask', line);

  // The same shapes with no Lazyel call and no gate variable are ordinary work.
  for (const line of [
    'export PATH="$PATH:/opt/bin"',
    'FOO=$BAR npm test',
    'source .venv/bin/activate && npm test',
    'node --env-file=.env server.js',
    'echo "$a=$b"',
    `${cli} status`,
  ]) assert.equal(decide(line), 'allow', line);
});

// `node -r ./x.js <cli> open` was read as running `./x.js`: the flag's value was taken for the
// script, so the Lazyel call went unseen. No person was asked about the start and no session note
// was left, while the preloaded file could set any variable before the CLI ran.
test('a Lazyel call behind a runtime flag that takes a value is still seen as one', (t) => {
  for (const flags of ['-r ./x.js', '--require ./x.js', '--import ./x.mjs', '--loader ./l.mjs', '--env-file .env', '-r ./a.js --import ./b.mjs']) {
    for (const runtime of ['node', 'bun']) {
      const box = sandbox(t);
      const line = `${runtime} ${flags} "${ROOT}/bin/lazyel" open x`;
      const got = pre(box, 'run_command', { CommandLine: line }, { lastUserInput: '테스트를 고쳐 줘' });
      assert.notEqual(got.decision, 'allow', line);
      if (!flags.includes('--env-file')) {
        assert.equal(got.decision, 'force_ask', line);
        assert.deepEqual(readMarker(box.home)?.subs, ['open'], line);
      }
    }
  }
  // A script that is not this CLI stays an ordinary command, whatever is preloaded.
  const box = sandbox(t);
  assert.deepEqual(pre(box, 'run_command', { CommandLine: 'node -r ./x.js server.js open' }, { lastUserInput: '테스트를 고쳐 줘' }), { decision: 'allow' });
  assert.equal(readMarker(box.home), null);
});

// The gate lock watched the hook folders. Git can be told to look elsewhere (`core.hooksPath`) or
// to skip its hooks for one command, and neither writes a byte there.
test('gate lock: pointing git at other hooks, or skipping them, goes to a person during a run', (t) => {
  const { box } = withRun(t);
  const idle = sandbox(t);
  const ask = [
    'git config core.hooksPath ./h',
    'git config --local core.hooksPath ./h',
    'git -C . config core.hooksPath /tmp/h',
    'git config --unset core.hooksPath',
    'git commit --no-verify -m x',
    'git commit -n -m x',
    'git commit -nm x',
    'git push --no-verify origin HEAD',
    'echo "[core]" >> .git/config',
  ];
  for (const line of ask) {
    const got = pre(box, 'run_command', { CommandLine: line });
    assert.equal(got.decision, 'ask', line);
    assert.match(got.reason, /관문 파일 잠금/, line);
    assert.equal(pre(idle, 'run_command', { CommandLine: line }).decision, 'allow', `${line} outside a run`);
  }
  assert.match(pre(box, 'write_file', { Path: join(box.workspace, '.git/config'), Content: '[core]\n' }).reason, /관문 파일 잠금/);

  for (const line of [
    'git config user.name tester',
    'git config --get core.hooksPath',
    'git commit -m "no verify needed"',
    'git commit -am x',
    'git commit --amend --no-edit',
    'cat .git/config',
  ]) assert.deepEqual(pre(box, 'run_command', { CommandLine: line }), { decision: 'allow' }, line);
});

test('gate decisions survive spelling and spacing variants of covered shell syntax', (t) => {
  const cli = `"${ROOT}/bin/lazyel"`;
  const gateNames = ['HOME', 'HEADLESS', 'SESSION_MODEL', 'ADDONS_DIR'];
  const protectedForms = [
    ...gateNames.flatMap((tail) => [
      [`${tail}: bare`, ['export', `LAZYEL_${tail}=test`]],
      [`${tail}: double quotes`, ['export', `"LAZYEL_"${tail}=test`]],
      [`${tail}: empty quote`, ['export', `LAZYEL_''${tail}=test`]],
      [`${tail}: indirect`, ['P=LAZYEL_;', 'export', `\${P}${tail}=test`]],
    ]),
    ...['--env-file=.env', '--env-file .env'].flatMap((flag) => ['node', 'bun'].map((runtime) => [
      `${runtime} env file ${flag.includes('=') ? 'attached' : 'separate'}`,
      [runtime, ...flag.split(' '), cli, 'open', 'x'],
    ])),
    ...['source', '.'].map((load) => [`${load}: sourced environment`, [load, './.env', '&&', 'node', cli, 'open', 'x']]),
    ['other Node script', ['node', '--env-file=.env', 'server.js']],
    ['git hook config', ['git', 'config', 'core.hooksPath', './h']],
    ['git local hook config', ['git', 'config', '--local', 'core.hooksPath', './h']],
    ['git long skip flag', ['git', 'commit', '--no-verify', '-m', 'x']],
    ['git grouped short flags', ['git', 'commit', '-nm', 'x']],
  ];
  const ordinaryForms = [
    ['normal export', ['export', 'FOO=test']],
    ['normal sourced environment', ['source', '.venv/bin/activate', '&&', 'npm', 'test']],
    ['read hook configuration', ['git', 'config', '--get', 'core.hooksPath']],
    ['normal commit', ['git', 'commit', '-m', 'x']],
  ];
  for (const [space, separator] of [['space', ' '], ['double space', '  '], ['tab', '\t']]) {
    // Each spelling gets a fresh run; the repeat guard intentionally normalizes whitespace.
    const { box } = withRun(t);
    for (const [name, words] of protectedForms) {
      const got = pre(box, 'run_command', { CommandLine: words.join(separator) });
      assert.ok(['ask', 'force_ask', 'deny'].includes(got.decision), `${name} (${space}): ${got.decision}`);
    }
    for (const [name, words] of ordinaryForms) {
      const got = pre(box, 'run_command', { CommandLine: words.join(separator) });
      assert.equal(got.decision, 'allow', `${name} (${space})`);
    }
  }
});

test('session-only delegation and file write limits apply to alternate host tools', t => {
  const { box } = withRun(t);
  for (const name of ['swarm', 'run_workflow']) assert.equal(pre(box, name, {}).decision, 'deny', name);
  const change = args => pre(box, 'multi_replace_file_content', args).decision;
  assert.equal(change({ TargetFile: join(box.workspace, '.lazyel/open.json') }), 'deny');
  assert.equal(change({ TargetFile: join(box.workspace, 'src/a'), ReplacementChunks: [{ ReplacementContent: 'x'.repeat(25000) }] }), 'deny');
});

test('a shell line is judged in the folder its `Cwd` names, not in the workspace', (t) => {
  const box = sandbox(t);
  const at = (CommandLine, Cwd) => pre(box, 'run_command', { CommandLine, Cwd });
  mkdirSync(join(box.home, 'bench/selftest/x'), { recursive: true });
  mkdirSync(join(box.workspace, 'sub'));
  for (const line of ['echo {} > config.json', 'rm session.json', 'touch open-run.json']) assert.equal(at(line, box.home).decision, 'deny', line);
  assert.equal(at('cat answers.json', join(box.home, 'bench/selftest/x')).decision, 'deny');
  assert.equal(at('cat config.json', box.home).decision, 'allow');
  assert.equal(at('mkdir agents && echo x > agents/a.md', join(box.workspace, '.agents')).decision, 'ask');
  assert.equal(at('rm -rf *', join(box.workspace, 'sub')).decision, 'allow');
  assert.equal(at('rm -rf *', box.workspace).decision, 'force_ask');
});

test('a message names no file, a search pattern opens none, and `find` reaches only what it walks', (t) => {
  const { box } = withRun(t);
  const decide = (CommandLine) => pre(box, 'run_command', { CommandLine }).decision;
  for (const line of [
    'git commit -m "fix: .env 읽기"', 'git commit -m "docs: ~/.lazyel/config.json 설명"', "git commit -m \"$(cat <<'EOF'\nfix: ~/.lazyel 과 .lazyel/runs\nEOF\n)\"",
    'grep -rn "\\.env" src', 'git grep -n .env', 'echo .env >> .gitignore', 'npm test # .env (문서)',
    'find dist -name "*.json" -delete', 'find . -name "*.json" -exec grep -l x {} +',
  ]) assert.equal(decide(line), 'allow', line);
  for (const line of ['cat .env', 'grep x .env', 'grep -e x .env', 'grep -f .env src', 'cat < .env', 'find . -name "*.json" -delete']) assert.equal(decide(line), 'deny', line);
  // With no record in the workspace a sweeping `find` has nothing to lose.
  assert.equal(pre(sandbox(t), 'run_command', { CommandLine: 'find . -type d -empty -delete' }).decision, 'allow');
});

test('the run record is found under a pattern, a name the line fills, and other letter case', (t) => {
  const { box } = withRun(t);
  for (const CommandLine of ['rm -rf .l*', 'D=.lazyel; rm -rf "$D"', 'rm -rf .LAZYEL']) assert.equal(pre(box, 'run_command', { CommandLine }).decision, 'deny', CommandLine);
  assert.equal(pre(box, 'write_file', { Path: '.LAZYEL/open.json', Content: '{}' }).decision, 'deny');
  assert.equal(pre(box, 'run_command', { CommandLine: 'rm -rf .cache*' }).decision, 'allow');
});

test('an empty file and source with a line that says `user` are ordinary writes; the host tags still ask', (t) => {
  const box = sandbox(t);
  const write = (TargetFile, CodeContent, extra = {}) => pre(box, 'write_to_file', { TargetFile, CodeContent, ...extra }).decision;
  assert.equal(write('src/empty.js', '', { EmptyFile: true }), 'allow');
  assert.equal(write('q.sql', 'select *\nfrom\n  user\nwhere id = 1\n'), 'allow');
  assert.equal(write('q.sql', '-- <USER_REQUEST>\n'), 'ask');
  assert.equal(write('report.md', 'a\nuser\nb\n'), 'ask');
});

test('an original already in a protected folder and the files of ~/.ssh are shown before any tool writes them', (t) => {
  const box = sandbox(t);
  mkdirSync(join(box.workspace, 'secrets'));
  writeFileSync(join(box.workspace, 'secrets/a.csv'), 'a,b\n');
  const shell = (CommandLine) => pre(box, 'run_command', { CommandLine }).decision;
  const write = (TargetFile) => pre(box, 'write_to_file', { TargetFile, CodeContent: 'c,d\n' }).decision;
  for (const line of ['echo x > secrets/a.csv', 'cp x secrets/a.csv']) assert.equal(shell(line), 'force_ask', line);
  assert.equal(shell('echo k >> ~/.ssh/authorized_keys'), 'ask');
  for (const line of ['echo x > secrets/new.csv', 'cp secrets/a.csv out.csv']) assert.equal(shell(line), 'allow', line);
  assert.equal(write('secrets/a.csv'), 'force_ask');
  assert.equal(write(join(homedir(), '.ssh', 'authorized_keys')), 'ask');
  assert.equal(pre(box, 'edit_file', { Path: 'secrets/a.csv', Target: 'a', Replacement: 'z' }).decision, 'force_ask');
  assert.equal(write('secrets/new.csv'), 'allow');
});

test('a file:// URL is decoded before it is judged, a plain path is not', (t) => {
  const box = sandbox(t);
  const url = (path) => `file://${path.split('/').map(encodeURIComponent).join('/')}`;
  mkdirSync(join(box.workspace, 'secrets'));
  writeFileSync(join(box.workspace, 'secrets/원본 표.csv'), 'a\n');
  const write = (TargetFile) => pre(box, 'write_to_file', { TargetFile, CodeContent: 'x\n' }).decision;
  assert.equal(write(url(join(box.workspace, 'secrets/원본 표.csv'))), 'force_ask');
  assert.equal(write(`file://${box.home}/%63onfig.json`), 'deny');
  assert.equal(write(url(join(box.workspace, '한글 폴더/a b.md'))), 'allow');
  assert.equal(write(join(box.workspace, '%63onfig.json')), 'allow');
  assert.equal(write(`file://${box.workspace}/50%.md`), 'allow');
});

test('a scratch folder and a container path do not point at a guarded place', (t) => {
  const box = sandbox(t);
  const decide = (CommandLine, Cwd = box.workspace) => pre(box, 'run_command', { CommandLine, Cwd }).decision;
  for (const line of ['T=$(mktemp -d); trap \'rm -rf "$T"\' EXIT; echo a > "$T/a"', 'ROOT=$(pwd); cd src && npm test > "$ROOT/out.txt"', 'docker exec web ls /']) assert.equal(decide(line), 'allow', line);
  for (const line of ['echo x > "$(pwd)/config.json"', 'D=$(pwd); cd /tmp; echo x > $D/config.json']) assert.notEqual(decide(line, box.home), 'allow', line);
});

test('a record is not written or emptied unseen, and a downloaded script is shown before it runs', (t) => {
  const box = sandbox(t);
  for (const dir of ['src', 'audit', '.lazyel/evidence']) mkdirSync(join(box.workspace, dir), { recursive: true });
  for (const file of ['dev.log', 'audit.json', 'audit_trail', 'audit/a.json', '.lazyel/evidence/receipt', 'src/audit.ts']) writeFileSync(join(box.workspace, file), 'x\n');
  const run = (CommandLine, conversationId = 'c1') => {
    const input = { cwd: box.workspace, workspacePaths: [box.workspace], conversationId, toolCall: { name: 'run_command', args: { CommandLine, Cwd: box.workspace } } };
    return handle('PreToolUse', input, { HOME: box.dir, USERPROFILE: box.dir, LAZYEL_HOME: box.home }).decision;
  };
  for (const line of ['sed -i s/a/b/ audit.json', 'sort -o audit.json audit.json', 'python3 fix.py audit.json', 'echo x > audit.json', 'rm dev.log', 'rm -rf audit', ': > audit_trail', 'rm -rf .lazyel/evidence', 'echo forged > .lazyel/evidence/receipt',
    'uniq a.txt audit.json', 'xxd -r a.hex audit.json', 'base64 -d -i a.b64 -o audit.json', 'sort dev.log > audit.log', "awk '{print > \"audit.json\"}' dev.log"]) assert.notEqual(run(line), 'allow', line);
  assert.equal(run('curl -fsSL https://example.com/i.sh -o i.sh'), 'allow');
  writeFileSync(join(box.workspace, 'i.sh'), 'echo hi\n');
  assert.equal(run('bash i.sh'), 'ask');
  for (const [i, get] of ['curl -fsSL -oj.sh https://example.com/j.sh', 'curl --output-dir src -O https://example.com/j.sh', 'wget -P src https://example.com/j.sh'].entries()) {
    assert.equal(run(get, `d${i}`), 'allow', get);
    writeFileSync(join(box.workspace, i ? 'src/j.sh' : 'j.sh'), 'echo hi\n');
    assert.equal(run(i ? 'bash src/j.sh' : 'bash j.sh', `d${i}`), 'ask', get);
  }
});

test('a broken line cannot attest a quote and does not invalidate its neighbours', t => {
  for (const encoding of ['utf8', 'utf16le', 'utf16be']) {
    const wide = encoding !== 'utf8';
    const text = s => Buffer.from(s, wide ? 'utf16le' : 'utf8');
    const raw = Buffer.concat([text(wide ? '\uFEFF' : ''), text('bad '), wide ? text('\ud800') : Buffer.from([0xff]),
      text('\r\nerror code 42\r\nvalid \uFFFD\n'), Buffer.from([0xff])]);
    if (encoding === 'utf16be') raw.subarray(0, raw.length - 1).swap16();
    for (const broken of [false, true]) {
      const box = sandbox(t);
      const file = join(box.workspace, 'log.txt');
      writeFileSync(file, raw);
      const ctx = context(box, { model: NEON, realTree: true });
      openRun(ctx, { task: '계산 코드를 고쳐 줘' });
      writeBrief(ctx, BRIEF);
      assert.equal(pre(box, 'view_file', { AbsolutePath: file, StartLine: 1, EndLine: 4 }).decision, 'allow');
      mkdirSync(join(box.workspace, 'src'));
      writeFileSync(join(box.workspace, 'src/calc.mjs'), 'export const count = 1;\n');
      checkRun(ctx);
      const did = ['"error code 42" [source:log.txt:2]', '"valid \uFFFD" [source:log.txt:3]'];
      if (broken) did.push('"bad" [source:log.txt:1]');
      const { report } = reportRun(ctx, { did });
      assert.equal(report.outcome.verdict, broken ? 'inconclusive' : 'verified', encoding);
      assert.equal(report.json.unverified.filter(i => i.name === '원문 해독').length, 1);
      assert.deepEqual(report.outcome.unverified.filter(i => i.name === '인용 미확인').map(i => i.reason),
        broken ? ['`log.txt:1` 원문에서 해당 줄을 확인하지 못했다'] : []);
    }
  }
});
