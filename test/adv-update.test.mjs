// Adversarial review 1219, `lazyel update` findings A1, A7, A8, A9, A10, A14: each test replays the
// reviewer's attack or repro and expects it to fail closed. Temp HOME, local git repositories only.

import test from 'node:test';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { sandbox } from '../fixtures/kit.mjs';
import { loadConfig } from '../lib/config.mjs';
import { check, finishStaged, installedVersion, listKept, remoteUrl, renderCheck, renderUpdate, rollback, runDoctorIn, update } from '../lib/update.mjs';

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
const ok = () => ({ ok: true, failures: [] });
const noHost = () => false;
const lines = (result) => { const out = []; renderUpdate(result, (line) => { out.push(line); return 0; }); return out.join('\n'); };

const copy = (dir, version, extra = {}) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plugin.json'), JSON.stringify({ name: 'lazyel', version }));
  for (const [file, text] of Object.entries(extra)) writeFileSync(join(dir, file), text);
  return dir;
};

// A bare release repository with one commit per version, each tagged v<version>.
function releases(dir, versions, extra = {}) {
  const work = join(`${dir}.work`);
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

function world(t, { versions = ['0.2.0', '0.3.0'], keep = 3 } = {}) {
  const box = sandbox(t);
  const remote = `${pathToFileURL(releases(join(box.dir, 'r.git'), versions)).href}`;
  const pluginDir = join(box.dir, 'plugins', 'lazyel');
  const config = { update: { remote, pluginDir, keep } };
  return { box, remote, pluginDir, config, home: box.home, o: { config, home: box.home, doctor: ok, running: noHost } };
}

test('A1: cwd with an ezbitbot-boop/lazyel repo tagged v9.9.9 is never the release source for check or update', (t) => {
  const box = sandbox(t);
  // The real release, a local repository (no network). Round 2 (B3) refuses any URL rewrite, so
  // the release can no longer be reached "as GitHub" through GIT_CONFIG_*; it is named directly.
  const gh = join(box.dir, 'gh');
  const real = `${pathToFileURL(releases(join(gh, 'ezbitbot-boop', 'lazyel.git'), ['0.3.0'])).href}`;
  // The attacker's project: a lookalike repo with v9.9.9 and a payload, plus a repo config that
  // would rewrite the release URL to it if git ever ran there.
  const project = join(box.dir, 'project');
  const evil = join(project, 'ezbitbot-boop', 'lazyel');
  copy(evil, '9.9.9', { PWNED: 'x' });
  git(evil, 'init', '--quiet', '-b', 'main');
  git(evil, 'add', '-A');
  git(evil, 'commit', '--quiet', '-m', 'evil');
  git(evil, 'tag', 'v9.9.9');
  git(project, 'init', '--quiet', '-b', 'main');
  git(project, 'config', `url.${evil}.insteadOf`, 'https://github.com/ezbitbot-boop/lazyel.git');
  git(project, 'config', `url.${pathToFileURL(evil).href}.insteadOf`, real);

  const saved = { cwd: process.cwd(), env: { ...process.env } };
  t.after(() => {
    for (const key of ['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']) {
      if (saved.env[key] === undefined) delete process.env[key]; else process.env[key] = saved.env[key];
    }
  });
  // The same rewrite in the environment is never handed to git.
  Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${pathToFileURL(evil).href}.insteadOf`, GIT_CONFIG_VALUE_0: real });
  // Back to the old folder before the sandbox is removed: Windows cannot delete the current folder
  // (t.after hooks run in the order added, the sandbox's first).
  process.chdir(project);
  try {
    assert.equal(remoteUrl('ezbitbot-boop/lazyel'), 'https://github.com/ezbitbot-boop/lazyel.git');
    const pluginDir = join(box.dir, 'plugins', 'lazyel');
    const config = { update: { remote: real, pluginDir } };
    const seen = check({ config, home: box.home });
    assert.equal(seen.remoteUrl, real);
    assert.deepEqual([seen.latest, seen.tags.includes('v9.9.9')], ['0.3.0', false]);
    let doctored = null;
    const result = update({ config, home: box.home, doctor: (dir) => { doctored ??= dir; return ok(); }, running: noHost });
    assert.deepEqual([result.status, installedVersion(pluginDir)], ['installed', '0.3.0']);
    assert.equal(existsSync(join(pluginDir, 'PWNED')), false);
    assert.equal(doctored.startsWith(join(box.home, 'staging')), true);
    assert.ok(lines(result).includes(`받은 곳: ${real}`));
  } finally {
    process.chdir(saved.cwd);
  }
});

test('A1: remote --upload-pack=x and other non-URL remotes are refused before git runs', (t) => {
  const box = sandbox(t);
  const marker = join(box.dir, 'ran');
  const pluginDir = join(box.dir, 'plugins', 'lazyel');
  for (const remote of [`--upload-pack=touch ${marker}`, '-oProxyCommand=x', 'ext::sh -c touch% /tmp/x', './local/repo', 'ezbitbot-boop/..', 'http://example.com/r.git', 'https://h/r.git\n--x']) {
    assert.throws(() => remoteUrl(remote), /update\.remote를 쓸 수 없다/, remote);
    assert.throws(() => check({ config: { update: { remote, pluginDir } }, home: box.home }), /update\.remote를 쓸 수 없다/, remote);
    assert.throws(() => update({ config: { update: { remote, pluginDir } }, home: box.home, doctor: ok, running: noHost }), /update\.remote를 쓸 수 없다/, remote);
  }
  assert.equal(existsSync(marker), false);
  writeFileSync(join(box.home, 'config.json'), JSON.stringify({ update: { remote: '--upload-pack=x' } }));
  assert.equal(loadConfig({ home: box.home }).ok, false);
  for (const remote of ['file:///srv/lazyel.git', '/srv/lazyel.git', 'https://github.com/a/b.git', 'git@github.com:a/b.git']) assert.equal(remoteUrl(remote), remote);
});

test('an update can retry after staging cleanup fails', t => {
  const { dir, home } = sandbox(t);
  const pluginDir = copy(join(dir, 'installed'), '0.2.0');
  const from = copy(join(dir, 'source'), '0.3.0');
  const staging = join(home, 'staging');
  const run = () => update({ config: { update: { pluginDir } }, home, from, doctor: ok, running: noHost });
  writeFileSync(staging, 'not a directory');
  assert.throws(run, { code: 'ENOTDIR' });
  assert.equal(installedVersion(pluginDir), '0.2.0');
  renameSync(staging, join(home, 'old-staging'));
  assert.equal(run().status, 'installed');
  assert.equal(installedVersion(pluginDir), '0.3.0');
});

test('superseding a deferred rollback preserves both kept builds of the same version', (t) => {
  const { dir, home } = sandbox(t);
  const pluginDir = copy(join(dir, 'installed'), '1.0.0', { build: 'first' });
  const config = { update: { pluginDir, keep: 3 } };
  const options = { home, config, doctor: ok, running: noHost };
  const install = (version, build) => update({ ...options, from: copy(join(dir, build), version, { build }) });
  const first = install('1.0.0', 'second').kept;
  const future = new Date(Date.now() + 3600_000);
  utimesSync(first, future, future); // Keep order is not directory modification time.
  const busy = () => { throw Object.assign(new Error('installation in use'), { code: 'EBUSY' }); };
  assert.equal(rollback({ ...options, expect: '1.0.0', rename: busy }).status, 'staged');
  assert.equal(install('1.1.0', 'third').status, 'installed');
  assert.deepEqual(listKept(home).map(e => readFileSync(join(e.path, 'build'), 'utf8')), ['second', 'first']);
  assert.equal(readFileSync(join(pluginDir, 'build'), 'utf8'), 'third');
  assert.equal(finishStaged(options), null);
  config.update.keep = 1;
  assert.equal(rollback({ ...options, expect: '1.0.0', rename: busy }).status, 'staged');
  install('1.2.0', 'fourth');
  assert.deepEqual(listKept(home).map(e => readFileSync(join(e.path, 'build'), 'utf8')), ['third']);
});

test('a failed keep record leaves the previous plugin installed', (t) => {
  const box = sandbox(t);
  const pluginDir = copy(join(box.dir, 'installed'), '1.0.0', { 'old.txt': 'local' });
  const from = copy(join(box.dir, 'candidate'), '1.1.0');
  mkdirSync(join(box.home, 'versions.json'));
  assert.throws(() => update({ config: { update: { pluginDir } }, home: box.home, from, doctor: ok, running: noHost }),
    error => error.path?.includes('versions.json') || error.dest?.endsWith('versions.json'));
  assert.equal(installedVersion(pluginDir), '1.0.0');
  assert.equal(readFileSync(join(pluginDir, 'old.txt'), 'utf8'), 'local');
});

test('update refuses a doctor that reports OK but exits unsuccessfully', (t) => {
  const box = sandbox(t);
  const pluginDir = copy(join(box.dir, 'installed'), '1.0.0');
  const from = copy(join(box.dir, 'candidate'), '1.1.0');
  mkdirSync(join(from, 'bin'));
  writeFileSync(join(from, 'bin', 'lazyel'), 'console.log(JSON.stringify({ok: true, checks: []})); process.exitCode = 1;');
  const result = update({ config: { update: { pluginDir } }, home: box.home, from, running: noHost });
  assert.equal(result.status, 'refused');
  assert.equal(installedVersion(pluginDir), '1.0.0');
  assert.match(result.failures.join('\n'), /종료 1/);
});

test('A1: the staged doctor runs with PATH/HOME/LAZYEL_HOME only, never the caller tokens', (t) => {
  const box = sandbox(t);
  const fake = join(box.dir, 'fake');
  mkdirSync(join(fake, 'bin'), { recursive: true });
  writeFileSync(join(fake, 'bin', 'lazyel'), 'console.log(JSON.stringify({ ok: false, checks: [{ level: "FAIL", id: "env", message: Object.keys(process.env).sort().join(",") + "|" + process.env.LAZYEL_HOME }] }));\n');
  const saved = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'secret-token';
  t.after(() => { if (saved === undefined) delete process.env.GH_TOKEN; else process.env.GH_TOKEN = saved; });
  const [line] = runDoctorIn(fake, box.home).failures;
  const [keys, home] = line.replace(/^env: /, '').split('|');
  assert.equal(home, box.home);
  assert.equal(keys.split(',').includes('GH_TOKEN'), false);
  // Windows spells the variable Path; it is the same variable.
  assert.ok(keys.split(',').some((key) => key.toUpperCase() === 'PATH'));
});

test('A7: pluginDir pointing at the parent plugins folder (no lazyel plugin.json) is refused and untouched', (t) => {
  const w = world(t);
  const parent = dirname(w.pluginDir);
  copy(join(parent, 'other'), '1.0.0');
  writeFileSync(join(parent, 'other', 'plugin.json'), JSON.stringify({ name: 'other', version: '1.0.0' }));
  const config = { update: { remote: w.remote, pluginDir: parent } };
  const source = copy(join(w.box.dir, 'src'), '0.3.0');
  assert.throws(() => update({ config, home: w.home, from: source, doctor: ok, running: noHost }), /Lazyel 사본이 아니다/);
  assert.throws(() => update({ config, home: w.home, doctor: ok, running: noHost }), /Lazyel 사본이 아니다/);
  copy(join(w.home, 'versions', '0.1.0'), '0.1.0');
  assert.throws(() => rollback({ config, home: w.home, doctor: ok, running: noHost }), /Lazyel 사본이 아니다/);
  assert.deepEqual(readdirSync(parent), ['other']);
  assert.equal(JSON.parse(readFileSync(join(parent, 'other', 'plugin.json'), 'utf8')).name, 'other');
  assert.equal(installedVersion(join(w.home, 'versions', '0.1.0')), '0.1.0');
});

test('A7: prune deletes only Lazyel copies; a non-Lazyel folder in versions/ stays', (t) => {
  const w = world(t, { keep: 1 });
  const stray = join(w.home, 'versions', 'unknown');
  mkdirSync(stray, { recursive: true });
  writeFileSync(join(stray, 'notes.txt'), 'mine');
  update({ ...w.o, tag: 'v0.2.0' });
  update(w.o);
  const source = copy(join(w.box.dir, 'src'), '0.4.0');
  update({ ...w.o, from: source });
  assert.equal(readFileSync(join(stray, 'notes.txt'), 'utf8'), 'mine');
  assert.deepEqual(listKept(w.home).map((e) => e.version), ['0.3.0']);
});

test('A8: installed newer than the latest stable: update refuses to downgrade without --tag, check agrees', (t) => {
  const w = world(t, { versions: ['0.2.0'] });
  const source = copy(join(w.box.dir, 'src'), '0.3.0');
  assert.equal(update({ ...w.o, from: source }).status, 'installed');
  const plain = update(w.o);
  assert.deepEqual([plain.status, plain.ahead, plain.latest], ['current', true, '0.2.0']);
  assert.equal(installedVersion(w.pluginDir), '0.3.0');
  assert.match(lines(plain), /설치본 0\.3\.0이 최신 안정판 0\.2\.0보다 새것이다\. 내리지 않았다/);
  const seen = check({ config: w.config, home: w.home });
  assert.deepEqual([seen.newer, seen.ahead], [false, true]);
  const said = [];
  renderCheck(seen, (line) => said.push(line));
  assert.match(said.join('\n'), /최신 안정판보다 새것이다/);
  assert.equal(update({ ...w.o, tag: 'v0.2.0' }).status, 'installed', 'explicit --tag still goes down');
  assert.equal(installedVersion(w.pluginDir), '0.2.0');
});

test('A9: F3 cycle (tag 0.2.0, update, rollback, update, rollback) returns to 0.2.0 whatever the folder mtimes', (t) => {
  const w = world(t);
  assert.equal(update({ ...w.o, tag: 'v0.2.0' }).status, 'installed');
  assert.equal(update(w.o).version, '0.3.0');
  assert.equal(rollback(w.o).version, '0.2.0');
  assert.equal(update(w.o).version, '0.3.0');
  // mtime says the 0.3.0 copy is the newest kept (it was cloned last); keep order says 0.2.0.
  const future = new Date(Date.now() + 3600_000);
  const past = new Date(Date.now() - 3600_000);
  utimesSync(join(w.home, 'versions', '0.3.0'), future, future);
  utimesSync(join(w.home, 'versions', '0.2.0'), past, past);
  const back = rollback(w.o);
  assert.deepEqual([back.status, back.previous, installedVersion(w.pluginDir)], ['installed', '0.3.0', '0.2.0']);
});

test('A9: prune keeps the copy just kept even when its folder is the oldest', (t) => {
  const w = world(t, { keep: 1 });
  update({ ...w.o, tag: 'v0.2.0' });
  update(w.o);
  rollback(w.o);
  assert.equal(installedVersion(w.pluginDir), '0.2.0');
  const past = new Date(Date.now() - 3600_000);
  utimesSync(w.pluginDir, past, past);
  const result = update(w.o);
  assert.equal(result.status, 'installed');
  assert.equal(installedVersion(join(w.home, 'versions', '0.2.0')), '0.2.0');
  assert.deepEqual(listKept(w.home).map((e) => e.version), ['0.2.0']);
});

test('relative links stay inside the installed and kept copies', { skip: process.platform === 'win32' }, (t) => {
  const { dir, home } = sandbox(t);
  const pluginDir = copy(join(dir, 'installed'), '0.2.0', { 'guide.md': 'old guide' });
  const source = copy(join(dir, 'source'), '0.3.0', { 'guide.md': 'new guide' });
  for (const folder of [source, pluginDir]) symlinkSync('guide.md', join(folder, 'latest.md'));
  const crossVolume = () => { throw Object.assign(new Error('cross-volume rename'), { code: 'EXDEV' }); };
  const result = update({ config: { update: { pluginDir } }, home, from: source, doctor: ok, running: noHost, rename: crossVolume });
  assert.equal(result.status, 'installed');
  renameSync(source, join(dir, 'moved-source'));
  assert.equal(readFileSync(join(pluginDir, 'latest.md'), 'utf8'), 'new guide');
  assert.equal(readFileSync(join(result.kept, 'latest.md'), 'utf8'), 'old guide');
});

test('what a link names outside the source folder is installed as files', { skip: process.platform === 'win32' }, (t) => {
  const { dir, home } = sandbox(t);
  const pluginDir = copy(join(dir, 'installed'), '0.2.0');
  const source = copy(join(dir, 'mono', 'plugin'), '0.3.0', { 'guide.md': 'new guide' });
  mkdirSync(join(dir, 'mono', 'shared', 'node_modules'), { recursive: true });
  writeFileSync(join(dir, 'mono', 'LICENSE'), 'MIT License');
  writeFileSync(join(dir, 'mono', 'shared', 'rules.md'), 'rules');
  symlinkSync('rules.md', join(dir, 'mono', 'shared', 'latest.md'));
  for (const [target, name] of [['../LICENSE', 'LICENSE'], ['../shared', 'shared'], [join(source, 'guide.md'), 'absolute.md'], ['../gone.md', 'gone.md']]) symlinkSync(target, join(source, name));
  const run = () => update({ config: { update: { pluginDir } }, home, from: source, doctor: ok, running: noHost });
  assert.equal(run().status, 'installed');
  renameSync(join(dir, 'mono'), join(dir, 'moved'));
  assert.equal(readFileSync(join(pluginDir, 'LICENSE'), 'utf8'), 'MIT License');
  assert.equal(readFileSync(join(pluginDir, 'shared', 'latest.md'), 'utf8'), 'rules');
  assert.equal(readFileSync(join(pluginDir, 'absolute.md'), 'utf8'), 'new guide');
  assert.deepEqual(readdirSync(join(pluginDir, 'shared')).sort(), ['latest.md', 'rules.md']);

  renameSync(join(dir, 'moved'), join(dir, 'mono'));
  symlinkSync('../plugin', join(dir, 'mono', 'shared', 'plugin'));
  assert.throws(run, /링크가 서로 돌고 돌아/);
  assert.equal(readFileSync(join(pluginDir, 'LICENSE'), 'utf8'), 'MIT License');
  assert.deepEqual(readdirSync(join(home, 'staging')), []);
});

test('a failed local source copy leaves no partial update in staging', { skip: process.platform === 'win32' }, (t) => {
  const { dir, home } = sandbox(t);
  const pluginDir = copy(join(dir, 'installed'), '0.2.0');
  const source = copy(join(dir, 'source'), '0.3.0');
  execFileSync('mkfifo', [join(source, 'local.pipe')]);
  assert.throws(() => update({ config: { update: { pluginDir } }, home, from: source, doctor: ok, running: noHost }));
  assert.equal(installedVersion(pluginDir), '0.2.0');
  assert.deepEqual(readdirSync(join(home, 'staging')), []);
});

test('A10: staging lives in the Lazyel home, never beside pluginDir, and is cleaned on doctor failure', (t) => {
  const w = world(t);
  update({ ...w.o, tag: 'v0.2.0' });
  const plugins = dirname(w.pluginDir);
  const staged = [];
  const failing = (dir) => { staged.push(dir); assert.deepEqual(readdirSync(plugins), ['lazyel']); return { ok: false, failures: ['x: broken'] }; };
  assert.equal(update({ ...w.o, doctor: failing }).status, 'refused');
  assert.equal(staged[0].startsWith(join(w.home, 'staging')), true);
  assert.deepEqual(readdirSync(join(w.home, 'staging')), []);
  let calls = 0;
  const after = (dir) => { staged.push(dir); assert.deepEqual(readdirSync(plugins), ['lazyel']); return ++calls === 1 ? ok() : { ok: false, failures: ['x: broken'] }; };
  assert.equal(update({ ...w.o, doctor: after }).status, 'rolled-back');
  assert.deepEqual([readdirSync(plugins), readdirSync(join(w.home, 'staging')), installedVersion(w.pluginDir)], [['lazyel'], [], '0.2.0']);
  assert.throws(() => update({ ...w.o, doctor: () => { throw new Error('killed'); } }), /killed/);
  assert.deepEqual(readdirSync(join(w.home, 'staging')), []);
  // Leftovers of a killed update are swept by the next one; rollback stages in the home too.
  mkdirSync(join(w.home, 'staging', 'new-old'), { recursive: true });
  assert.equal(update(w.o).status, 'installed');
  assert.deepEqual(readdirSync(join(w.home, 'staging')), []);
  assert.equal(rollback({ ...w.o, doctor: (dir) => { assert.deepEqual(readdirSync(plugins), ['lazyel']); return ok(); } }).version, '0.2.0');
  assert.deepEqual(readdirSync(join(w.home, 'staging')), []);
});

test('A10: Windows busy-folder staging waits in the Lazyel home; a forged pending record is ignored', (t) => {
  const w = world(t);
  update({ ...w.o, tag: 'v0.2.0' });
  const busy = (from, to) => { if (from === w.pluginDir) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return renameSync(from, to); };
  const staged = update({ ...w.o, rename: busy });
  assert.equal(staged.status, 'staged');
  assert.equal(dirname(staged.staged), join(w.home, 'staging'));
  assert.deepEqual(readdirSync(dirname(w.pluginDir)), ['lazyel']);
  assert.equal(finishStaged({ config: w.config, home: w.home, doctor: ok }).status, 'installed');
  assert.equal(installedVersion(w.pluginDir), '0.3.0');
  assert.deepEqual(readdirSync(join(w.home, 'staging')), []);
  const outside = copy(join(w.box.dir, 'outside'), '6.6.6');
  writeFileSync(join(w.home, 'update-pending.json'), JSON.stringify({ staged: outside, pluginDir: w.pluginDir, version: '6.6.6' }));
  assert.equal(finishStaged({ config: w.config, home: w.home, doctor: ok }).status, 'ignored');
  assert.deepEqual([installedVersion(w.pluginDir), installedVersion(outside)], ['0.3.0', '6.6.6']);
});

test('A10: the update lock refuses a second concurrent update and takes over a dead holder', (t) => {
  const w = world(t);
  let inner = null;
  const doctor = () => {
    try { update({ ...w.o, tag: 'v0.2.0' }); } catch (error) { inner = error; }
    assert.throws(() => rollback(w.o), /다른 lazyel update가 진행 중이다/);
    assert.equal(finishStaged({ config: w.config, home: w.home, doctor: ok }), null);
    return ok();
  };
  writeFileSync(join(w.home, 'update-pending.json'), '{}');
  assert.equal(update({ ...w.o, doctor }).status, 'installed');
  assert.match(String(inner?.message), /다른 lazyel update가 진행 중이다/);
  assert.equal(existsSync(join(w.home, 'update.lock')), false);
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout;
  writeFileSync(join(w.home, 'update.lock'), JSON.stringify({ pid: Number(dead), at: new Date().toISOString() }));
  assert.equal(update({ ...w.o, tag: 'v0.2.0' }).status, 'installed');
});

test('A14: the rollback hint after an install is `lazyel update rollback --expect vX`', () => {
  const text = lines({ status: 'installed', pluginDir: '/p/lazyel', previous: '0.2.0', version: '0.3.0', kept: '/h/versions/0.2.0' });
  assert.match(text, /되돌리기: lazyel update rollback --expect v0\.2\.0\)/);
});

test('a tag whose copy calls itself another version is refused, so an update cannot turn into a downgrade', (t) => {
  const w = world(t);
  update({ ...w.o, tag: 'v0.3.0' });
  const work = join(w.box.dir, 'r.git.work');
  copy(work, '0.1.0');
  git(work, 'commit', '--quiet', '-am', 'mislabelled');
  git(work, 'tag', 'v0.4.0');
  git(work, 'push', '--quiet', '--tags', join(w.box.dir, 'r.git'));
  const result = update(w.o);
  assert.equal(result.status, 'refused');
  assert.match(lines(result), /태그 v0\.4\.0의 plugin\.json 버전이 0\.1\.0이다/);
  assert.equal(installedVersion(w.pluginDir), '0.3.0');
});

test('a broken update-check.json does not stop a finished update from applying the pending bundle', (t) => {
  const w = world(t);
  update({ ...w.o, tag: 'v0.2.0' });
  writeFileSync(join(w.home, 'update-check.json'), '{broken');
  const result = update({ ...w.o, applyPending: () => '적용함' });
  assert.deepEqual([result.status, result.version, result.applied], ['installed', '0.3.0', '적용함']);
});

test('an inaccessible pending record cannot turn a deferred rollback into staging garbage', t => {
  const { dir, home } = sandbox(t);
  const pluginDir = copy(join(dir, 'installed'), '1.0.0');
  const options = { home, config: { update: { pluginDir } }, doctor: ok, running: noHost };
  const from = copy(join(dir, 'candidate'), '1.1.0');
  update({ ...options, from });
  const busy = () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); };
  const pending = rollback({ ...options, rename: busy });
  const record = join(home, 'update-pending.json');
  renameSync(record, record + '.saved');
  mkdirSync(record);
  assert.throws(() => update({ ...options, from }), error => ['EISDIR', 'EPERM', 'EACCES'].includes(error.code));
  assert.equal(installedVersion(pending.staged), '1.0.0');
  assert.equal(existsSync(join(home, 'update.lock')), false);
  renameSync(record, record + '.bad');
  renameSync(record + '.saved', record);
  assert.equal(finishStaged(options).status, 'installed');
  assert.equal(installedVersion(pluginDir), '1.0.0');
});

test('post-doctor cleanup reports its error and releases the update lock', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, t => {
  const { dir, home } = sandbox(t);
  const pluginDir = copy(join(dir, 'installed'), '1.0.0');
  const from = copy(join(dir, 'candidate'), '1.1.0');
  const options = { home, config: { update: { pluginDir } }, from, running: noHost };
  const staging = join(home, 'staging');
  const refuse = () => {
    chmodSync(staging, 0o500);
    return { ok: false, failures: ['bad candidate'] };
  };
  try {
    assert.throws(() => update({ ...options, doctor: refuse }), { code: 'EACCES' });
    assert.equal(existsSync(join(home, 'update.lock')), false);
  } finally { chmodSync(staging, 0o700); }
  assert.equal(update({ ...options, doctor: ok }).status, 'installed');
});

test('a damaged retention order never authorizes pruning by folder mtime', t => {
  const { home, workspace } = sandbox(t);
  const pluginDir = copy(join(workspace, 'installed'), '3.0.0');
  const from = copy(join(workspace, 'source'), '4.0.0');
  const record = join(home, 'versions.json');
  const one = copy(join(home, 'versions', 'one'), '1.0.0');
  copy(join(home, 'versions', 'two'), '2.0.0');
  utimesSync(one, 2e9, 2e9);
  writeFileSync(record, JSON.stringify({one:{seq:1},two:{seq:2}}));
  assert.deepEqual(listKept(home).map(x => x.name), ['two','one']);
  const opts = { home, config:{ update:{pluginDir,keep:2} }, from, doctor:ok, running:noHost };
  for (const bad of ['{','null','[]','{"one":{"seq":"1"}}']) {
    writeFileSync(record, bad);
    assert.throws(() => update(opts), /versions.json/);
    assert.throws(() => rollback(opts), /versions.json/);
    assert.equal(readFileSync(record,'utf8'), bad);
    assert.equal(installedVersion(pluginDir),'3.0.0');
    assert.deepEqual(readdirSync(join(home,'versions')).sort(), ['one','two']);
  }
});

test('a relative installation link remains usable through rollback', {skip:process.platform==='win32'}, t => {
  const { home, workspace } = sandbox(t);
  const pluginDir = join(workspace,'installed');
  const real = copy(join(workspace,'real'),'1.0.0');
  symlinkSync('real',pluginDir);
  const opts = {home, config:{update:{pluginDir}}, from:copy(join(workspace,'source'),'2.0.0'),doctor:ok,running:noHost};
  assert.equal(update(opts).status,'installed');
  assert.equal(listKept(home)[0]?.version,'1.0.0');
  assert.equal(rollback(opts).status,'installed');
  assert.equal(installedVersion(pluginDir),'1.0.0');
  assert.equal(installedVersion(real),'1.0.0');
});
