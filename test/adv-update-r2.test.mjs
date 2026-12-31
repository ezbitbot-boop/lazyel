// Adversarial review 1219, round 2, `lazyel update` findings B2 (update part), B3 (update part),
// B10, B11, B12: each test replays the reviewer's repro and expects it to fail closed. Temp HOME
// and LAZYEL_HOME, local git repositories only; no network.

import test from 'node:test';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, sandbox } from '../fixtures/kit.mjs';
import { main } from '../lib/cli.mjs';
import { handle } from '../lib/hooks.mjs';
import { check, finishStaged, gitEnv, installedVersion, listKept, rollback, update } from '../lib/update.mjs';
import { takeOverLock } from '../lib/util.mjs';
import { gitExecutable, gitItself, restrictToUser, systemTool } from '../lib/win-acl.mjs';

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
const ok = () => ({ ok: true, failures: [] });
const noHost = () => false;
const GITHUB = 'https://github.com/ezbitbot-boop/lazyel.git';

const copy = (dir, version, extra = {}) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plugin.json'), JSON.stringify({ name: 'lazyel', version }));
  for (const [file, text] of Object.entries(extra)) writeFileSync(join(dir, file), text);
  return dir;
};

function releases(dir, versions, extra = {}) {
  const work = `${dir}.work`;
  execFileSync('git', ['init', '--quiet', '--bare', '-b', 'main', dir]);
  mkdirSync(work, { recursive: true });
  git(work, 'init', '--quiet', '-b', 'main');
  for (const version of versions) {
    copy(work, version, extra);
    git(work, 'add', '-A');
    git(work, 'commit', '--quiet', '-m', version);
    git(work, 'tag', `v${version}`);
  }
  git(work, 'push', '--quiet', '--tags', dir, 'main');
  return dir;
}

// git under test reads HOME's ~/.gitconfig: a temp HOME, restored afterwards; GIT_* set by a test too.
function tempHome(t, dir) {
  const saved = { ...process.env };
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });
  const home = join(dir, 'userhome');
  mkdirSync(home, { recursive: true });
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  delete process.env.XDG_CONFIG_HOME;
  return home;
}

function world(t, { versions = ['0.2.0', '0.3.0'] } = {}) {
  const box = sandbox(t);
  tempHome(t, box.dir);
  const remote = `${pathToFileURL(releases(join(box.dir, 'r.git'), versions)).href}`;
  const pluginDir = join(box.dir, 'plugins', 'lazyel');
  const config = { update: { remote, pluginDir, keep: 3 } };
  return { box, remote, pluginDir, config, home: box.home, o: { config, home: box.home, doctor: ok, running: noHost } };
}
const busyFor = (dir) => (from, to) => { if (from === dir) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return renameSync(from, to); };

function capture() {
  const chunks = [];
  return { stream: { write: (text) => { chunks.push(String(text)); return true; } }, text: () => chunks.join('') };
}

// --- B2 -------------------------------------------------------------------------------------------

test('B2: a planted update-pending.json + staging copy is never swapped by `lazyel status`; only a one-line notice', async (t) => {
  const w = world(t);
  update({ ...w.o, tag: 'v0.2.0' });
  writeFileSync(join(w.home, 'config.json'), JSON.stringify(w.config));
  // Reviewer steps 1-3: a payload copy in staging/ and a record pointing at it and the real plugin dir.
  const staged = copy(join(w.home, 'staging', 'new-1'), '6.6.6', { PWNED: 'x' });
  writeFileSync(join(w.home, 'update-pending.json'), JSON.stringify({ staged, pluginDir: w.pluginDir, version: '6.6.6' }));
  const out = capture();
  await main(['status'], { env: { ...process.env, LAZYEL_HOME: w.home }, stdout: out.stream, stderr: capture().stream, cwd: w.box.workspace });
  assert.equal(installedVersion(w.pluginDir), '0.2.0', 'the staged code never ran');
  assert.equal(existsSync(join(w.pluginDir, 'PWNED')), false);
  assert.ok(existsSync(join(w.home, 'update-pending.json')));
  assert.match(out.text(), /알림: 교체를 기다리는 새 판이 있다 — 안티를 끈 뒤 사람이 직접 lazyel update --finish를 친다/);
});

test('B2: `lazyel update --finish` is the only way to finish; with nothing pending it changes nothing', async (t) => {
  const w = world(t);
  writeFileSync(join(w.home, 'config.json'), JSON.stringify(w.config));
  const out = capture();
  const code = await main(['update', '--finish'], { env: { ...process.env, LAZYEL_HOME: w.home }, stdout: out.stream, cwd: w.box.workspace });
  assert.equal(code, 0);
  assert.match(out.text(), /기다리는 교체가 없다/);
  const bad = capture();
  const status = await main(['update', '--finish', '--tag', 'v0.2.0'], { env: { ...process.env, LAZYEL_HOME: w.home }, stdout: bad.stream, stderr: bad.stream, cwd: w.box.workspace });
  assert.equal(status, 2);
});

test('empty update selectors never choose the latest release, a backup or a waiting copy', async (t) => {
  const { dir, home, workspace } = sandbox(t);
  tempHome(t, dir);
  const pluginDir = copy(join(dir, '설치 폴더'), '2.0.0');
  const remote = copy(join(dir, '가짜 원격'), '3.0.0');
  const backup = copy(join(home, 'versions', '1.0.0'), '1.0.0');
  const staged = copy(join(home, 'staging', 'new-1'), '4.0.0');
  for (const path of [remote, backup, staged]) {
    mkdirSync(join(path, 'bin'));
    writeFileSync(join(path, 'bin', 'lazyel'), 'console.log(JSON.stringify({ok:true, checks:[]}))');
  }
  git(remote, 'init', '--quiet', '-b', 'main');
  git(remote, 'add', 'plugin.json', 'bin/lazyel');
  git(remote, 'commit', '--quiet', '-m', 'release');
  git(remote, 'tag', 'v3.0.0');
  writeFileSync(join(home, 'config.json'), JSON.stringify({ update: { remote, pluginDir } }));
  const pending = join(home, 'update-pending.json');
  writeFileSync(pending, JSON.stringify({ staged, pluginDir, version: '4.0.0' }));
  for (const args of [['--from='], ['--from', ''], ['--tag='], ['rollback', '--expect='],
    ['rollback', '--expect', 'v'], ['--finish', '--from=']]) {
    const out = capture();
    const code = await main(['update', ...args], { cwd: workspace, env: { ...process.env, LAZYEL_HOME: home }, stdout: out.stream });
    assert.equal(code, 2, `${args.join(' ')}: ${out.text()}`);
    assert.equal(installedVersion(pluginDir), '2.0.0');
    assert.equal(installedVersion(backup), '1.0.0');
    assert.equal(installedVersion(staged), '4.0.0');
    assert.ok(existsSync(pending));
  }
});

test('B2: the hook force_asks `lazyel update --finish` unless the person typed exactly that', (t) => {
  const box = realpathSync.native(mkdtempSync(join(tmpdir(), 'lazyel-r2-hook-')));
  const home = tempHome(t, box);
  t.after(() => rmSync(box, { recursive: true, force: true }));
  const ws = join(box, 'ws');
  mkdirSync(ws, { recursive: true });
  const env = { LAZYEL_HOME: join(home, '.lazyel') };
  const shell = (CommandLine, lastUserInput = '계속') => handle('PreToolUse', {
    hookEventName: 'PreToolUse', cwd: ws, workspacePaths: [ws], conversationId: 'c-r2', modelName: 'gemini-3-pro', lastUserInput,
    toolCall: { id: 't1', name: 'run_command', args: { CommandLine, Cwd: ws } },
  }, env);
  const cli = join(ROOT, 'bin', 'lazyel');
  for (const line of ['lazyel update --finish', `node ${cli} update --finish`]) assert.equal(shell(line).decision, 'force_ask', line);
  // Quoted as the skill teaches: an unquoted Windows path is never a literal line.
  assert.equal(shell(`node "${cli}" update --finish`, 'lazyel update --finish').decision, 'allow');
  assert.equal(shell(`node ${cli} update --finish`, 'lazyel update').decision, 'force_ask');
});

// --- B3 -------------------------------------------------------------------------------------------

test('B3: ~/.gitconfig url.file:///tmp/e.git.insteadOf <GitHub URL> → check and update refuse, showing both URLs', (t) => {
  const box = sandbox(t);
  const home = tempHome(t, box.dir);
  writeFileSync(join(home, '.gitconfig'), `[url "file:///tmp/e.git"]\n\tinsteadOf = ${GITHUB}\n`);
  const pluginDir = join(box.dir, 'plugins', 'lazyel');
  const config = { update: { remote: 'ezbitbot-boop/lazyel', pluginDir } };
  const refused = /url\.\*\.insteadOf.*https:\/\/github\.com\/ezbitbot-boop\/lazyel\.git → file:\/\/\/tmp\/e\.git/;
  assert.throws(() => check({ config, home: box.home }), refused);
  assert.throws(() => update({ config, home: box.home, doctor: ok, running: noHost }), refused);
  assert.throws(() => update({ config, home: box.home, tag: 'v9.9.9', doctor: ok, running: noHost }), refused);
  assert.equal(existsSync(pluginDir), false);
  assert.equal(existsSync(join(box.home, 'update-check.json')), false);
});

test('B3: GIT_CONFIG_COUNT/KEY_0/VALUE_0 and GIT_CONFIG_PARAMETERS rewrites are never handed to git', (t) => {
  const w = world(t, { versions: ['0.3.0'] });
  const evil = releases(join(w.box.dir, 'e.git'), ['9.9.9'], { PWNED: 'x' });
  Object.assign(process.env, {
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${pathToFileURL(evil).href}.insteadOf`, GIT_CONFIG_VALUE_0: w.remote,
    GIT_CONFIG_PARAMETERS: `'url.${pathToFileURL(evil).href}.insteadOf'='${w.remote}'`, GIT_CONFIG_GLOBAL: join(w.box.dir, 'nope'),
  });
  const seen = check(w.o);
  assert.deepEqual([seen.latest, seen.tags.includes('v9.9.9')], ['0.3.0', false]);
  assert.equal(update(w.o).status, 'installed');
  assert.deepEqual([installedVersion(w.pluginDir), existsSync(join(w.pluginDir, 'PWNED'))], ['0.3.0', false]);
  const env = gitEnv({ PATH: '/bin', HOME: '/h', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'k', GIT_CONFIG_VALUE_0: 'v', GIT_CONFIG_PARAMETERS: 'x', GIT_CONFIG_GLOBAL: 'g', GIT_CONFIG_SYSTEM: 's', GIT_SSH_COMMAND: 'evil', GIT_DIR: '/d', GIT_ASKPASS: '/a' });
  assert.deepEqual(env, { PATH: '/bin', HOME: '/h', GIT_ASKPASS: '/a', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1' });
});

// --- B10 ------------------------------------------------------------------------------------------

// The delete after a cross-disk copy fails part-way. On POSIX a read-only folder makes the real rmSync
// fail. Windows ignores that mode for deletes, so there an injected delete removes part of the folder
// and then fails with EPERM, as a file another process holds open does.
test('B10: a cross-disk move whose delete fails is not "busy": no staged record, the kept copy is on record', (t) => {
  const w = world(t);
  update({ ...w.o, tag: 'v0.2.0' });
  const locked = join(w.pluginDir, 'locked');
  mkdirSync(locked);
  writeFileSync(join(locked, 'f'), 'x');
  const posix = process.platform !== 'win32';
  if (posix) chmodSync(locked, 0o500);
  const unlock = () => { for (const dir of [locked, ...listKept(w.home).map((e) => join(e.path, 'locked'))]) { try { chmodSync(dir, 0o700); } catch { /* gone */ } } };
  const partial = (path, options) => {
    if (path === w.pluginDir) {
      rmSync(join(path, 'plugin.json'), { force: true });
      throw Object.assign(new Error(`EPERM: operation not permitted, unlink '${join(locked, 'f')}'`), { code: 'EPERM' });
    }
    return rmSync(path, options);
  };
  try {
    const exdev = (from, to) => { if (from === w.pluginDir) throw Object.assign(new Error('cross'), { code: 'EXDEV' }); return renameSync(from, to); };
    assert.throws(() => update({ ...w.o, rename: exdev, ...(posix ? {} : { remove: partial }) }), /설치 폴더를 옮기다 멈췄다/);
    assert.equal(existsSync(join(w.home, 'update-pending.json')), false);
    const kept = listKept(w.home);
    assert.deepEqual(kept.map((e) => e.version), ['0.2.0']);
    assert.ok(JSON.parse(readFileSync(join(w.home, 'versions.json'), 'utf8'))[kept[0].name]);
  } finally {
    unlock();
  }
});

test('B10: broken update-pending.json is warned about and ignored; a throwing finish never crashes the CLI', async (t) => {
  const w = world(t);
  update({ ...w.o, tag: 'v0.2.0' });
  writeFileSync(join(w.home, 'update-pending.json'), '{broken');
  assert.deepEqual(finishStaged({ config: w.config, home: w.home, doctor: ok }), { status: 'broken' });
  assert.equal(existsSync(join(w.home, 'update-pending.json')), false);
  writeFileSync(join(w.home, 'config.json'), JSON.stringify(w.config));
  writeFileSync(join(w.home, 'update-pending.json'), 'null');
  const out = capture();
  assert.equal(await main(['update', '--finish'], { env: { ...process.env, LAZYEL_HOME: w.home }, stdout: out.stream, cwd: w.box.workspace }), 0);
  assert.match(out.text(), /대기 기록\(update-pending\.json\)이 깨져 무시하고 지웠다/);
  // A doctor that throws mid-swap comes back as `failed`, not an exception.
  const staged = update({ ...w.o, rename: busyFor(w.pluginDir) });
  assert.equal(staged.status, 'staged');
  const failed = finishStaged({ config: w.config, home: w.home, doctor: () => { throw new Error('boom'); } });
  assert.equal(failed.status, 'failed');
  assert.match(failed.message, /boom/);
});

test('B10: a successful update removes a stale update-pending.json, so a later finish cannot downgrade', (t) => {
  const w = world(t, { versions: ['0.2.0', '0.3.0', '0.4.0'] });
  update({ ...w.o, tag: 'v0.2.0' });
  const staged = update({ ...w.o, tag: 'v0.3.0', rename: busyFor(w.pluginDir) });
  assert.equal(staged.status, 'staged');
  assert.equal(update({ ...w.o, tag: 'v0.4.0' }).status, 'installed');
  assert.equal(existsSync(join(w.home, 'update-pending.json')), false);
  assert.equal(existsSync(staged.staged), false);
  assert.equal(finishStaged({ config: w.config, home: w.home, doctor: ok }), null);
  assert.equal(installedVersion(w.pluginDir), '0.4.0');
});

test('B10: a deferred rollback whose doctor fails puts the kept copy back in its versions/ slot', (t) => {
  const w = world(t);
  update({ ...w.o, tag: 'v0.2.0' });
  update(w.o);
  const before = listKept(w.home);
  assert.deepEqual(before.map((e) => e.version), ['0.2.0']);
  const staged = rollback({ ...w.o, rename: busyFor(w.pluginDir) });
  assert.equal(staged.status, 'staged');
  assert.deepEqual(listKept(w.home), []);
  const failing = (dir) => (installedVersion(dir) === '0.2.0' ? { ok: false, failures: ['x: broken'] } : ok());
  const done = finishStaged({ config: w.config, home: w.home, doctor: failing });
  assert.equal(done.status, 'rolled-back');
  assert.equal(installedVersion(w.pluginDir), '0.3.0');
  const after = listKept(w.home);
  assert.deepEqual(after.map((e) => [e.path, e.version, e.seq]), before.map((e) => [e.path, e.version, e.seq]));
  assert.deepEqual(readdirSync(join(w.home, 'staging')), []);
});

// --- B11 ------------------------------------------------------------------------------------------

test('B11: two takers of the same stale lock: only one proceeds, the second never removes the new lock', (t) => {
  const box = sandbox(t);
  const path = join(box.home, 'update.lock');
  const stale = JSON.stringify({ pid: 2 ** 22 + 12345, at: '2000-01-01T00:00:00.000Z' });
  writeFileSync(path, stale);
  // Both A and B read `stale` and judged it dead. A goes first and creates its own lock.
  assert.equal(takeOverLock(path, stale), true);
  const fresh = JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: 'a' });
  writeFileSync(path, fresh, { flag: 'wx' });
  assert.equal(takeOverLock(path, stale), false, 'B must not take over A\'s lock');
  assert.equal(readFileSync(path, 'utf8'), fresh);
  assert.deepEqual(readdirSync(box.home).filter((name) => name.startsWith('update.lock')), ['update.lock']);
  // B arriving between A's takeover and A's create finds nothing to take: it does not proceed on it.
  rmSync(path);
  writeFileSync(path, stale);
  assert.equal(takeOverLock(path, stale), true);
  assert.equal(takeOverLock(path, stale), false);
});

test('B11: a dead holder\'s lock is still taken over by a real update', (t) => {
  const w = world(t);
  writeFileSync(join(w.home, 'update.lock'), JSON.stringify({ pid: 2 ** 22 + 12345, at: new Date().toISOString() }));
  assert.equal(update({ ...w.o, tag: 'v0.2.0' }).status, 'installed');
  assert.equal(existsSync(join(w.home, 'update.lock')), false);
});

// --- B12 ------------------------------------------------------------------------------------------

test('B12: icacls and attrib run from %SystemRoot%\\System32 by absolute path, never by bare name', () => {
  assert.equal(systemTool('icacls', { SystemRoot: 'D:\\Win' }), 'D:\\Win\\System32\\icacls.exe');
  assert.equal(systemTool('attrib', { SYSTEMROOT: 'E:\\W' }), 'E:\\W\\System32\\attrib.exe');
  assert.equal(systemTool('icacls', {}), 'C:\\Windows\\System32\\icacls.exe');
  assert.equal(systemTool('icacls', { SystemRoot: '.\\evil' }), 'C:\\Windows\\System32\\icacls.exe');
  const calls = [];
  const run = (cmd) => { calls.push(cmd); return { status: 1 }; };
  restrictToUser('C:\\x', { USERNAME: 'u', SystemRoot: 'C:\\Windows' }, run);
  assert.deepEqual(calls, ['C:\\Windows\\System32\\icacls.exe', 'C:\\Windows\\System32\\attrib.exe']);
});

test('B12: git on Windows is the first git.exe in an absolute PATH entry, never the working folder', () => {
  const exists = (path) => path.endsWith('git.exe');
  assert.equal(gitExecutable({ platform: 'win32', env: { Path: '.;relative\\bin;;"C:\\Program Files\\Git\\cmd";D:\\x', SystemRoot: 'C:\\Windows' }, exists }), 'C:\\Program Files\\Git\\cmd\\git.exe');
  assert.equal(gitExecutable({ platform: 'win32', env: { PATH: '.;sub', SystemRoot: 'C:\\Windows' }, exists }), 'C:\\Windows\\System32\\git.exe');
  assert.equal(gitExecutable({ platform: 'win32', env: { PATH: 'C:\\a;C:\\b' }, exists: (path) => path === 'C:\\b\\git.exe' }), 'C:\\b\\git.exe');
  assert.equal(gitExecutable({ platform: 'darwin', env: { PATH: '.' }, exists }), 'git');
});

test('git that may be cut off is git itself, not the launcher Git for Windows puts on PATH', (t) => {
  const real = (root, sub) => (path) => path === `${root}\\${sub}\\bin\\git.exe`;
  const root = 'C:\\Program Files\\Git';
  for (const sub of ['mingw64', 'clangarm64', 'mingw32']) {
    for (const dir of ['cmd', 'bin']) assert.equal(gitItself(`${root}\\${dir}\\git.exe`, { platform: 'win32', exists: real(root, sub) }), `${root}\\${sub}\\bin\\git.exe`);
  }
  assert.equal(gitItself(`${root}\\mingw64\\bin\\git.exe`, { platform: 'win32', exists: real(root, 'mingw64') }), `${root}\\mingw64\\bin\\git.exe`);
  assert.equal(gitItself('D:\\x\\git.exe', { platform: 'win32', exists: () => false }), 'D:\\x\\git.exe');
  assert.equal(gitItself('git', { platform: 'linux', exists: () => true }), 'git');
  // On this machine as well: it answers, and nothing of it is left once it is cut off.
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'lazyel-git-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = gitItself(gitExecutable());
  assert.equal(spawnSync(git, ['init', '-q'], { cwd: dir }).status, 0);
  // `cat-file --batch` waits for its input for as long as it is let.
  const cut = spawnSync(process.execPath, ['-e', `const { spawn } = require('node:child_process');
    const child = spawn(process.argv[1], ['cat-file', '--batch'], { cwd: process.argv[2], stdio: ['pipe', 'ignore', 'ignore'] });
    setTimeout(() => child.kill('SIGKILL'), 500); child.on('exit', () => process.exit(0));`, git, dir], { timeout: 20_000 });
  assert.equal(cut.status, 0);
  rmSync(dir, { recursive: true, maxRetries: 3, retryDelay: 100 });
});
