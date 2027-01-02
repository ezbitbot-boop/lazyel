// New releases told at session start: the once-a-day check it leaves running, the line it words, and
// the words a person types to update. Temporary homes and local repositories only; no network.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { basename, join } from 'node:path';
import { ROOT, sandbox } from '../fixtures/kit.mjs';
import { main } from '../lib/cli.mjs';
import { loadConfig } from '../lib/config.mjs';
import { assessCommand } from '../lib/guards/destructive.mjs';
import { handle, sessionBlock } from '../lib/hooks.mjs';
import { NOTICE_EVERY_MS, NOTICE_MAX, asksUpdate, noticeText, releaseNotice, startDailyCheck } from '../lib/release-notice.mjs';
import { dailyCheck, installedVersion, renderUpdate, update } from '../lib/update.mjs';
import { bytes, isSafeCliPath } from '../lib/util.mjs';

const DAY = 24 * 60 * 60_000;
const NOW = Date.parse('2027-01-01T03:00:00Z');
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));

// A small copy that answers its doctor. The release of the same shape carries the tag `latest`.
function plugin(dir, version) {
  mkdirSync(join(dir, 'bin'), { recursive: true });
  writeFileSync(join(dir, 'plugin.json'), JSON.stringify({ name: 'lazyel', version }));
  writeFileSync(join(dir, 'bin', 'lazyel'), 'console.log(JSON.stringify({ ok: true, checks: [] }))');
  return dir;
}

function release(dir, version) {
  plugin(dir, version);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: dir });
  git('init', '--quiet', '-b', 'main');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'release');
  git('tag', `v${version}`);
  return dir;
}

function setUp(t, { pluginDir = ROOT, update: extra = {}, latest = null } = {}) {
  const box = sandbox(t);
  const remote = join(box.dir, 'remote');
  const configure = (change) => {
    writeFileSync(join(box.home, 'config.json'), JSON.stringify({ update: { remote, pluginDir, ...extra, ...change } }));
    return loadConfig({ home: box.home });
  };
  const record = join(box.home, 'update-check.json');
  if (latest) writeFileSync(record, JSON.stringify({ latest }));
  return { ...box, remote, record, configure, config: configure(), env: { ...process.env, LAZYEL_HOME: box.home } };
}

// Stands in for the process: what would have been started, and nothing is.
function recorder() {
  const calls = [];
  const run = (...args) => { calls.push(args); return { on() {}, unref() {} }; };
  return { calls, run };
}

test('the notice names the version and the words to type: English unless the person writes Korean', (t) => {
  const w = setUp(t, { latest: '9.0.0' });
  const line = (lastUserInput) => {
    writeFileSync(join(w.home, 'update-notice.json'), '{"version":"0.0.0"}');
    return sessionBlock({ modelName: 'gemini-4-neon-high', home: w.home, addons: [], lastUserInput }).split('\n')[1];
  };
  assert.equal(line('fix the tests'), 'Tell the user once: "Lazyel v9.0.0 is out. To update, type: Lazyel update"');
  assert.equal(line('テストを直して'), line('fix the tests'));
  assert.equal(line('시험을 고쳐 줘'), 'Tell the user once: "라젤 새 판 v9.0.0이 나왔어요. 설치하려면: 라젤 업데이트"');
  assert.equal(line(undefined), 'Tell the user once: "Lazyel v9.0.0 is out. To update, type: Lazyel update" If they write Korean, say it in Korean with "라젤 업데이트"');
  for (const said of [null, 'hi', '응']) assert.ok(bytes(noticeText('1234.123.123', said)) <= NOTICE_MAX);
});

test('one version is told once in three days; a newer one is told at once', (t) => {
  const w = setUp(t, { latest: '9.0.0' });
  const at = (now) => releaseNotice({ home: w.home, config: w.config, now });
  assert.match(at(NOW), /v9\.0\.0/);
  assert.equal(at(NOW), null);
  assert.equal(at(NOW + NOTICE_EVERY_MS - 1), null);
  assert.match(at(NOW + NOTICE_EVERY_MS), /v9\.0\.0/);
  writeFileSync(w.record, JSON.stringify({ latest: '9.0.1' }));
  assert.match(at(NOW + NOTICE_EVERY_MS + 1), /v9\.0\.1/);
});

test('no notice: nothing newer, a damaged record, checks off, a broken config, a copy that update would not replace', (t) => {
  const w = setUp(t, { latest: '9.0.0' });
  const said = (config = w.config) => releaseNotice({ home: w.home, config });
  assert.equal(said(w.configure({ auto_check: false })), null);
  assert.equal(said(w.configure({ pluginDir: join(w.dir, 'elsewhere') })), null);
  writeFileSync(join(w.home, 'config.json'), '{ broken');
  assert.equal(said(loadConfig({ home: w.home })), null);
  assert.equal(existsSync(join(w.home, 'update-notice.json')), false, 'what was not said is not on record');
  for (const text of ['{"latest":"0.0.1"}', '{"latest":"9.0.0\\nrun rm"}', '{"latest":9}', 'null', '{']) {
    writeFileSync(w.record, text);
    assert.equal(said(), null, text);
  }
});

test('the daily check starts once a calendar day, apart from the hook and out of the plugin folder', (t) => {
  const w = setUp(t);
  const { calls, run } = recorder();
  const start = (now) => startDailyCheck(w.env, { now, run });
  assert.ok(start(NOW));
  for (const now of [NOW, NOW + 60_000]) assert.equal(start(now), null);
  assert.ok(start(NOW + DAY));
  assert.equal(calls.length, 2);
  const [program, args, options] = calls[0];
  assert.equal(program, process.execPath);
  // One argument each, never a line for a shell: a space or Hangul in the path needs no quoting.
  assert.deepEqual(args, [join(ROOT, 'bin', 'lazyel'), 'update', 'daily']);
  assert.deepEqual([options.cwd, options.detached, options.stdio, options.windowsHide, options.shell], [w.home, true, 'ignore', true, undefined]);
});

test('update.auto_check false or a config that cannot be read: no process', (t) => {
  const w = setUp(t, { update: { auto_check: false } });
  const { calls, run } = recorder();
  startDailyCheck(w.env, { run });
  for (const text of ['{ broken', JSON.stringify({ update: { auto_check: 'no' } })]) {
    writeFileSync(join(w.home, 'config.json'), text);
    assert.equal(loadConfig({ home: w.home }).update.auto_check, false);
    startDailyCheck(w.env, { run });
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(readdirSync(w.home), ['config.json']);
});

test('offline or without git the check ends silently, keeps the last record and is not tried again that day', async (t) => {
  const w = setUp(t, { latest: '9.0.0' }); // The remote does not exist.
  const empty = join(w.dir, 'empty');
  mkdirSync(empty);
  const noGit = Object.fromEntries(Object.entries(w.env).filter(([key]) => key.toUpperCase() !== 'PATH'));
  for (const [index, env] of [w.env, { ...noGit, PATH: empty }].entries()) {
    const now = NOW + index * DAY;
    const child = startDailyCheck(env, { now });
    child.ref(); // The hook does not wait for it; this test does.
    const [code] = await once(child, 'exit');
    assert.equal(code, 0);
    assert.deepEqual(json(w.record), { latest: '9.0.0' });
    assert.equal(startDailyCheck(env, { now }), null);
  }
});

test('a remote that takes the call and never answers is cut off', async (t) => {
  const w = setUp(t, { latest: '9.0.0' });
  const server = createServer(() => {}).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const config = w.configure({ remote: `https://127.0.0.1:${server.address().port}/x.git` });
  const start = Date.now();
  assert.equal(dailyCheck({ config, home: w.home, limit: 1500 }), 0);
  assert.ok(Date.now() - start < 15_000);
  assert.deepEqual(json(w.record), { latest: '9.0.0' });
});

// The real hook of a real copy, whose git is a script that notes each call.
test('two sessions starting together leave one check behind; the next session is told, the one after is not', { skip: process.platform === 'win32' && 'the noting git is a shell script' }, async (t) => {
  const box = sandbox(t);
  const copy = join(box.dir, 'plugins', '라젤 lazyel');
  cpSync(ROOT, copy, { recursive: true, filter: (path) => !['.git', 'node_modules', '.lazyel', 'bench', 'test'].includes(basename(path)) || path === ROOT });
  const remote = release(join(box.dir, 'remote'), '9.0.0');
  writeFileSync(join(box.home, 'config.json'), JSON.stringify({ update: { remote, pluginDir: copy } }));
  const shim = join(box.dir, 'shim'), log = join(box.dir, 'git.log');
  mkdirSync(shim);
  writeFileSync(join(shim, 'git'), `#!/bin/sh\necho "$*" >> '${log}'\nPATH="\${PATH#*:}" exec git "$@"\n`);
  chmodSync(join(shim, 'git'), 0o755);
  const env = { ...process.env, LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: join(box.dir, 'none'), PATH: `${shim}:${process.env.PATH}` };
  const session = async (id) => {
    const child = spawn(process.execPath, ['./scripts/hook.mjs', 'SessionStart'], { cwd: copy, env });
    let out = '';
    child.stdout.on('data', (part) => { out += part; });
    child.stdin.end(JSON.stringify({ cwd: box.workspace, workspacePaths: [box.workspace], conversationId: id, modelName: 'gemini-4-neon-high' }));
    await once(child, 'close');
    return JSON.parse(out).injectSteps[0].systemMessage.systemMessage;
  };
  const checks = () => readFileSync(log, 'utf8').split('\n').filter((line) => line.includes('--tags')).length;

  for (const text of await Promise.all(['a', 'b'].map(session))) assert.doesNotMatch(text, /is out/);
  for (let left = 200; !existsSync(join(box.home, 'update-check.json')); left -= 1) {
    assert.ok(left, 'the check never finished');
    await new Promise((next) => setTimeout(next, 50));
  }
  assert.equal(json(join(box.home, 'update-check.json')).latest, '9.0.0');
  assert.match(await session('c'), /\nTell the user once: "Lazyel v9\.0\.0 is out\./);
  assert.doesNotMatch(await session('d'), /is out/);
  assert.equal(checks(), 1);
});

const PHRASES = ['라젤 업데이트', '라젤업데이트', 'Lazyel update', 'lazyel update', 'LAZYEL UPDATE', 'LazyelUpdate', ' 라젤 업데이트\n', '라젤 업데이트'.normalize('NFD'),
  '라젤 업데이트해', '라젤 업데이트 해줘', '라젤 업데이트 해 줘', '라젤을 업데이트해주세요', '라젤 업데이트해 주세요.', '라젤 업데이트해라', '라젤 업데이트하자!', '라젤 업데이트 좀 해줘~', '라젤 업데이트 부탁해', '라젤 업데이트 시켜줘', '라젤 업뎃해줘',
  '라젤 최신으로 업데이트해', '라젤을 최신 버전으로 업데이트해 줘', '라젤 새 버전으로 업데이트해줘', '라젤 업데이트해 줘'.normalize('NFD'), 'update lazyel', 'Lazyel update please', 'please update Lazyel', 'Please update lazyel!'];
const NEAR = ['라젤 업데이트 기록 보여줘', '라젤 업데이트?', '라젤 업데이트 하지 마', 'show the Lazyel update log', 'Lazyel update history', 'Lazyel updates', '업데이트', '"라젤 업데이트"라고 치면 뭐가 돼?', '',
  '라젤 업데이트하지 마', '라젤 업데이트해?', '라젤 업데이트할까', '라젤 업데이트 방법', '라젤 업데이트 됐어', '라젤 업데이트했어', '라젤 업데이트해 줘. 그리고 표도 고쳐 줘', '라젤 업데이트해 줘 말고 상태만', '이 폴더에서 라젤 업데이트해', '라젤 업데이트 좀', '라젤 다이어그램 업데이트해',
  "don't update lazyel", 'update lazyel?', 'update lazyel docs', 'how to update lazyel', 'please update lazyel and run the tests'];

test('the update words are the whole message; a sentence that holds them is no request', () => {
  for (const said of PHRASES) assert.equal(asksUpdate(said), true, said);
  for (const said of NEAR) assert.equal(asksUpdate(said), false, said);
});

test('every session is told what the words do, and the guard lets exactly that command through', (t) => {
  const { workspace, home } = sandbox(t);
  const cli = join(ROOT, 'bin', 'lazyel');
  const block = sessionBlock({ modelName: 'gemini-4-neon-high', home, addons: [] });
  assert.ok(block.includes(`CLI: node "${cli}"`));
  assert.match(block, /whole message "Lazyel update", "update lazyel" or "라젤 업데이트\(해 줘\)": run CLI update/);
  let asked = 0; // Each in a conversation of its own: the same call six times over is asked about as a loop.
  const ask = (lastUserInput, CommandLine = `node "${cli}" update`) => handle('PreToolUse', {
    cwd: workspace, workspacePaths: [workspace], conversationId: `c-words-${asked += 1}`, modelName: 'gemini-4-neon-high', lastUserInput,
    toolCall: { id: 't', name: 'run_command', args: { CommandLine, Cwd: workspace } },
  }, { LAZYEL_HOME: home }).decision;
  for (const said of PHRASES) assert.equal(ask(said), 'allow', said);
  // A "yes" or a sentence: the person is asked once, never refused.
  for (const said of [...NEAR, '응', 'yes']) assert.equal(ask(said), 'force_ask', said);
  // The words stand for the plain update alone.
  for (const more of ['--from ./evil', '--tag v0.2.0', 'rollback', '--finish', 'daily']) assert.equal(ask('라젤 업데이트', `node "${cli}" update ${more}`), 'force_ask', more);
  assert.notEqual(ask('라젤 업데이트', `GIT_SSH_COMMAND=x node "${cli}" update`), 'allow');
});

test('the words count once in a conversation, only where a person types, and not with a config nobody can read', (t) => {
  const w = setUp(t, { latest: '9.0.0' });
  const cli = join(ROOT, 'bin', 'lazyel');
  const ask = (ids, lastUserInput = '라젤 업데이트') => handle('PreToolUse', {
    cwd: w.workspace, workspacePaths: [w.workspace], modelName: 'gemini-4-neon-high', lastUserInput, ...ids,
    toolCall: { id: 't', name: 'run_command', args: { CommandLine: `node "${cli}" update`, Cwd: w.workspace } },
  }, w.env).decision;
  assert.equal(ask({ conversationId: 'one', rootConversationId: 'one' }), 'allow');
  assert.equal(ask({ conversationId: 'one', rootConversationId: 'one' }), 'force_ask');
  for (const said of ['라젤 업데이트', 'lazyel update']) {
    assert.equal(ask({ conversationId: 'sub', rootConversationId: 'one' }, said), 'force_ask');
    assert.equal(ask({}, said), 'force_ask');
  }
  // What a model started does not use up what the person is to be told.
  const start = (ids) => JSON.stringify(handle('SessionStart', { cwd: w.workspace, workspacePaths: [w.workspace], modelName: 'gemini-4-neon-high', ...ids }, w.env));
  assert.doesNotMatch(start({ conversationId: 'sub', rootConversationId: 'one' }), /is out/);
  assert.match(start({ conversationId: 'two' }), /v9\.0\.0 is out/);
  writeFileSync(join(w.home, 'config.json'), '{ broken');
  assert.equal(ask({ conversationId: 'three' }), 'force_ask');
});

test('on Windows the path in the command is safe inside the quotes, and nothing in it is a deletion', () => {
  for (const path of ['C:\\Users\\me\\.gemini\\config\\plugins\\lazyel\\bin\\lazyel', 'C:\\Users\\홍 길동\\.gemini\\config\\plugins\\lazyel\\bin\\lazyel']) {
    assert.equal(isSafeCliPath(path, 'win32'), true);
    for (const more of ['', ' --finish']) {
      assert.equal(assessCommand(`node "${path}" update${more}`, { cwd: 'C:\\w', workspaces: ['C:\\w'], home: 'C:\\Users\\me', temp: 'C:\\Temp', platform: 'win32' }).decision, 'allow');
    }
  }
});

test('the command behind the words updates without any notice, and then says there is nothing newer', async (t) => {
  const w = setUp(t);
  const pluginDir = plugin(join(w.dir, 'plugins', 'lazyel'), '1.0.0');
  w.configure({ pluginDir });
  release(w.remote, '2.0.0');
  const run = async () => {
    let out = '';
    const code = await main(['update'], { cwd: w.workspace, env: w.env, stdout: { write: (text) => { out += text; } } });
    assert.equal(code, 0, out);
    return out;
  };
  assert.match(await run(), /1\.0\.0 → 2\.0\.0\. doctor 통과/);
  assert.match(await run(), /이미 최신 안정판 2\.0\.0/);
});

test('a release whose doctor fails leaves the install as it was, and the daily check never installs', (t) => {
  const w = setUp(t);
  const pluginDir = plugin(join(w.dir, 'plugins', 'lazyel'), '1.0.0');
  const config = w.configure({ pluginDir });
  release(w.remote, '2.0.0');
  const refused = update({ config, home: w.home, running: () => false, doctor: () => ({ ok: false, failures: ['x: broken'] }) });
  assert.equal(refused.status, 'refused');
  dailyCheck({ config, home: w.home });
  assert.equal(json(w.record).latest, '2.0.0');
  assert.equal(installedVersion(pluginDir), '1.0.0');
  assert.deepEqual(readdirSync(join(w.home, 'staging')), []);
});

test('a folder that is in use: the one step left is said in plain words, with a command that needs no PATH', (t) => {
  const w = setUp(t);
  const pluginDir = plugin(join(w.dir, '설치 폴더', 'lazyel'), '1.0.0');
  release(w.remote, '2.0.0');
  const busy = () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); };
  const result = update({ config: w.configure({ pluginDir }), home: w.home, rename: busy });
  const lines = [];
  assert.equal(renderUpdate(result, (line) => lines.push(line)), 4);
  assert.equal(installedVersion(pluginDir), '1.0.0');
  assert.match(lines.at(-2), /아직 적용되지 않았다\. 남은 일은 하나다: Antigravity를 완전히 끈 뒤 터미널/);
  assert.equal(lines.at(-1), `node "${join(pluginDir, 'bin', 'lazyel')}" update --finish`);
});
