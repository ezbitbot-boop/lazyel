import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ROOT, sandbox } from '../fixtures/kit.mjs';

test('update --from passes the real doctor in staging and after installation', t => {
  const { dir, workspace } = sandbox(t);
  const git = (...args) => spawnSync('git', args, { cwd: ROOT, maxBuffer: 32 << 20 });
  const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard');
  assert.equal(files.status, 0);
  for (const file of files.stdout.toString().split('\0').filter(Boolean)) {
    mkdirSync(dirname(join(workspace, file)), { recursive: true });
    cpSync(join(ROOT, file), join(workspace, file));
  }
  for (const version of ['fresh', '828da4a', '26a33be', 'link']) {
    const home = join(dir, version);
    const plugin = join(home, '.gemini/config/plugins/lazyel');
    mkdirSync(dirname(plugin), { recursive: true });
    if (version === 'link') symlinkSync(workspace, plugin, 'junction');
    else if (version !== 'fresh') {
      // Release archives and shallow CI clones need not contain historical objects.
      if (git('cat-file', '-e', version + '^{commit}').status) {
        t.diagnostic('history unavailable for ' + version);
        continue;
      }
      const archive = git('archive', version);
      assert.equal(archive.status, 0);
      mkdirSync(plugin);
      const unpack = spawnSync('tar', ['-xf', '-', '-C', plugin], { input: archive.stdout });
      assert.equal(unpack.status, 0, unpack.stderr.toString());
    }
    const env = { ...process.env, HOME: home, USERPROFILE: home, LAZYEL_HOME: join(home, '.lazyel'), LAZYEL_CHECK: '' };
    const run = spawnSync(process.execPath, [join(workspace, 'bin/lazyel'), 'update', '--from', workspace],
      { cwd: home, env, encoding: 'utf8' });
    assert.equal(run.status, 0, version + run.stdout + run.stderr);
    assert.match(run.stdout, /doctor 통과/);
    if (version !== 'fresh') assert.match(run.stdout, /이전 판 보관/);
    t.diagnostic(version + ' installed');
  }
});
