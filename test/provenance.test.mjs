import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { coreProvenance } from '../lib/provenance.mjs';
import { openRun } from '../lib/run.mjs';
import { context, sandbox } from '../fixtures/kit.mjs';

const git = (cwd, ...args) => assert.equal(spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd }).status, 0);

test('the commit is told only when the plugin folder is the top of its own repository', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lazyel-prov-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const own = join(dir, 'own');
  mkdirSync(own);
  writeFileSync(join(own, 'plugin.json'), '{"version": "9.9.9"}');
  git(own, 'init', '-q');
  git(own, 'add', '-A');
  git(own, 'commit', '-qm', 'init');
  const clean = coreProvenance(own);
  assert.match(clean.commit, /^[0-9a-f]{12}$/);
  assert.deepEqual([clean.version, clean.dirty], ['9.9.9', false]);
  writeFileSync(join(own, 'plugin.json'), '{"version": "9.9.9", "x": 1}');
  assert.equal(coreProvenance(own).dirty, true);

  // A copy installed inside a bigger repository (dotfiles, monorepo) does not borrow its commit.
  const nested = join(own, 'plugins', 'lazyel');
  mkdirSync(nested, { recursive: true });
  cpSync(join(own, 'plugin.json'), join(nested, 'plugin.json'));
  assert.deepEqual(coreProvenance(nested), { version: '9.9.9', commit: null, dirty: null });
});

test('a run records the provenance of the core that opened it', (t) => {
  const box = sandbox(t);
  const opened = openRun(context(box), { task: '실패하는 테스트를 고쳐 줘' });
  assert.equal(opened.run.provenance.version, opened.run.version);
  assert.ok('commit' in opened.run.provenance && 'dirty' in opened.run.provenance);
});
