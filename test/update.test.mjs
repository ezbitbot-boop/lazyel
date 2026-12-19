import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { ROOT, sandbox } from '../fixtures/kit.mjs';
import { loadConfig } from '../lib/config.mjs';
import { check, installedVersion, rollback, stableTags, update } from '../lib/update.mjs';
import { sessionBlock } from '../lib/hooks.mjs';
import { compareVersions } from '../lib/util.mjs';

const SKIP = new Set(['.git', 'node_modules', '.lazyel']);
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();

// A Lazyel copy at another version: package.json, plugin.json, the README status and the newest
// CHANGELOG heading move together, as the doctor's version check expects.
function setVersion(dir, version) {
  const edit = (file, change) => writeFileSync(join(dir, file), change(readFileSync(join(dir, file), 'utf8')));
  for (const file of ['package.json', 'plugin.json']) edit(file, (text) => text.replace(/"version": "[^"]+"/, `"version": "${version}"`));
  edit('README.md', (text) => text.replace(/상태: v[\d.]+\./, `상태: v${version}.`));
  edit('CHANGELOG.md', (text) => text.replace(/^## \d+\.\d+\.\d+/m, `## ${version}`));
}

// A bare "release" repository with stable tags v0.2.0 and v0.3.0, a pre-release v0.4.0-rc.1 and a
// broken stable v0.3.5 is not made here; tests that need a broken copy make it themselves.
function world(t, { tags = ['0.2.0', '0.3.0', '0.4.0-rc.1'] } = {}) {
  const box = sandbox(t);
  const remote = join(box.dir, 'lazyel.git');
  const work = join(box.dir, 'release');
  execFileSync('git', ['init', '--quiet', '--bare', '-b', 'main', remote]);
  cpSync(ROOT, work, { recursive: true, filter: (path) => !SKIP.has(basename(path)) });
  git(work, 'init', '--quiet', '-b', 'main');
  for (const version of tags) {
    setVersion(work, version);
    git(work, 'add', '-A');
    git(work, 'commit', '--quiet', '-m', `release ${version}`);
    git(work, 'tag', `v${version}`);
  }
  git(work, 'push', '--quiet', '--tags', remote, 'main');
  const pluginDir = join(box.dir, 'plugins', 'lazyel');
  writeFileSync(join(box.home, 'config.json'), JSON.stringify({ update: { remote, pluginDir } }));
  const config = loadConfig({ home: box.home });
  assert.equal(config.ok, true, config.problems.join('; '));
  return { box, remote, work, pluginDir, config, home: box.home };
}

const noHost = () => false;

test('check compares only: stable tags, pre-releases ignored, nothing installed or changed', (t) => {
  const w = world(t);
  assert.deepEqual(stableTags(w.remote), ['v0.3.0', 'v0.2.0']);
  const result = check({ config: w.config, home: w.home });
  assert.deepEqual([result.installed, result.latest, result.newer], [null, '0.3.0', true]);
  assert.equal(existsSync(w.pluginDir), false);
  assert.deepEqual(JSON.parse(readFileSync(join(w.home, 'update-check.json'), 'utf8')).latest, '0.3.0');
  assert.ok(compareVersions('0.10.0', '0.9.9') > 0 && compareVersions('1.0.0-rc.1', '1.0.0') < 0);
});

test('update installs the latest stable tag, keeps the previous copy, and rollback brings it back', (t) => {
  const w = world(t);
  const first = update({ config: w.config, home: w.home, tag: 'v0.2.0', running: noHost });
  assert.equal(first.status, 'installed');
  assert.equal(installedVersion(w.pluginDir), '0.2.0');
  assert.equal(existsSync(join(w.pluginDir, '.git')), false);
  // User state in the Lazyel home stays exactly as it was.
  mkdirSync(join(w.home, 'bench'), { recursive: true });
  writeFileSync(join(w.home, 'bench', 'scores.json'), '{"records":[{"mine":true}]}');
  writeFileSync(join(w.home, 'bench', 'pending.json'), '{"items":[]}');
  const second = update({ config: w.config, home: w.home, running: noHost });
  assert.deepEqual([second.status, second.previous, second.version], ['installed', '0.2.0', '0.3.0']);
  assert.equal(installedVersion(w.pluginDir), '0.3.0');
  assert.equal(installedVersion(join(w.home, 'versions', '0.2.0')), '0.2.0');
  assert.equal(readFileSync(join(w.home, 'bench', 'scores.json'), 'utf8'), '{"records":[{"mine":true}]}');
  assert.equal(update({ config: w.config, home: w.home, running: noHost }).status, 'current');
  const back = rollback({ config: w.config, home: w.home, expect: 'v0.2.0', running: noHost });
  assert.deepEqual([back.status, back.version], ['installed', '0.2.0']);
  assert.equal(installedVersion(w.pluginDir), '0.2.0');
  assert.equal(installedVersion(join(w.home, 'versions', '0.3.0')), '0.3.0');
  assert.throws(() => rollback({ config: w.config, home: w.home, expect: 'v0.9.0' }), /보관한 판에 0\.9\.0가 없다/);
});

test('a doctor failure after the swap rolls back automatically; a failing new copy is never swapped in', (t) => {
  const w = world(t);
  update({ config: w.config, home: w.home, tag: 'v0.2.0', running: noHost });
  let calls = 0;
  const flaky = () => (++calls === 1 ? { ok: true } : { ok: false, failures: ['config.core: broken'] });
  const result = update({ config: w.config, home: w.home, tag: 'v0.3.0', doctor: flaky, running: noHost });
  assert.equal(result.status, 'rolled-back');
  assert.equal(installedVersion(w.pluginDir), '0.2.0');
  assert.deepEqual(readdirSync(join(w.box.dir, 'plugins')), ['lazyel']);

  // A copy whose own doctor fails (broken routing table) is refused before anything moves.
  const broken = join(w.box.dir, 'broken');
  cpSync(w.pluginDir, broken, { recursive: true });
  setVersion(broken, '0.3.1');
  writeFileSync(join(broken, 'config', 'routing.json'), '{"version": 1}');
  const refused = update({ config: w.config, home: w.home, from: broken, running: noHost });
  assert.equal(refused.status, 'refused');
  assert.ok(refused.failures.some((line) => /config\.core/.test(line)));
  assert.equal(installedVersion(w.pluginDir), '0.2.0');
});

test('first install from a folder, and only the last three copies are kept', (t) => {
  const w = world(t, { tags: ['0.2.0'] });
  const source = join(w.box.dir, 'src');
  cpSync(w.work, source, { recursive: true, filter: (path) => !SKIP.has(basename(path)) });
  for (const version of ['0.2.1', '0.2.2', '0.2.3', '0.2.4', '0.2.5']) {
    setVersion(source, version);
    assert.equal(update({ config: w.config, home: w.home, from: source, running: noHost }).status, 'installed');
  }
  assert.equal(installedVersion(w.pluginDir), '0.2.5');
  assert.deepEqual(readdirSync(join(w.home, 'versions')).sort(), ['0.2.2', '0.2.3', '0.2.4']);
});

test('SessionStart mentions a newer release from the cache only', (t) => {
  const box = sandbox(t);
  writeFileSync(join(box.home, 'update-check.json'), JSON.stringify({ latest: '9.0.0' }));
  assert.match(sessionBlock({ modelName: 'gemini-4-neon-high', home: box.home }), /\n새 판 v9\.0\.0 있음 — lazyel update/);
  writeFileSync(join(box.home, 'update-check.json'), JSON.stringify({ latest: '0.0.1' }));
  assert.doesNotMatch(sessionBlock({ modelName: 'gemini-4-neon-high', home: box.home }), /새 판/);
});

test('only the update command and the bench publisher can reach the network; hooks and doctor never load them', () => {
  const read = (file) => readFileSync(join(ROOT, file), 'utf8');
  const network = /'(?:ls-remote|clone|fetch|push)'/;
  // Files that start programs and hand git a network subcommand. Guards only name those words.
  const reaching = readdirSync(join(ROOT, 'lib'), { recursive: true })
    .filter((file) => file.endsWith('.mjs') && /node:child_process/.test(read(join('lib', file))) && network.test(read(join('lib', file)))).sort();
  assert.deepEqual(reaching, ['bench-publish.mjs', 'update.mjs']);
  for (const file of ['lib/hooks.mjs', 'scripts/hook.mjs', 'lib/doctor.mjs', 'lib/run.mjs']) {
    assert.doesNotMatch(read(file), /update\.mjs|bench-publish\.mjs/, file);
  }
  assert.doesNotMatch(read('lib/update.mjs'), /\bfetch\s*\(|node:https?/);
});
