import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox } from '../fixtures/kit.mjs';
import { installedVersion, listKept, renderUpdate, update } from '../lib/update.mjs';

function plugin(dir, version) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plugin.json'), JSON.stringify({ name: 'lazyel', version }));
  return dir;
}

function local(t, previous) {
  const { dir, home } = sandbox(t);
  const pluginDir = plugin(join(dir, 'plugins/lz'), previous);
  const from = plugin(join(dir, 'source'), '2.0.0');
  return { home, from, config: { update: { pluginDir, keep: 1 } }, doctor: () => ({ ok: true }), running: () => false };
}

function render(result, code = 0) {
  const lines = [];
  assert.equal(renderUpdate(result, line => lines.push(line)), code);
  return lines.join('\n');
}

test('retention failures leave the installed result and name only completed deletions', {
  skip: process.platform === 'win32' || process.getuid?.() === 0,
}, t => {
  const opts = local(t, '1.0.0');
  const blocked = plugin(join(opts.home, 'versions/older'), '0.9.0');
  plugin(join(opts.home, 'versions/oldest'), '0.8.0');
  chmodSync(blocked, 0o500);
  let result;
  try {
    result = update(opts);
  } finally {
    chmodSync(blocked, 0o700);
  }
  assert.equal(result.status, 'installed');
  assert.equal(installedVersion(opts.config.update.pluginDir), '2.0.0');
  assert.deepEqual(result.pruned, ['oldest']);
  assert.deepEqual(listKept(opts.home).map(item => item.version), ['1.0.0', '0.9.0']);
  assert.ok(render(result).includes(blocked));
  assert.match(render(result), /경고.*(EACCES|ENOTEMPTY|EPERM)/);
});

test('a permission error does not establish that a host is running', t => {
  const opts = local(t, '1.0.0');
  const rename = () => { throw Object.assign(new Error(), { code: 'EACCES' }); };
  assert.match(render(update({ ...opts, rename }), 4), /EACCES.*권한.*잠금/);
});

test('an unversioned previous install has a path and a usable rollback command', t => {
  const result = update(local(t));
  const text = render(result);
  assert.ok(text.includes(result.kept));
  assert.match(text, /판 번호 미상.*→ 2.0.0/);
  assert.match(text, /lazyel update rollback\)/);
  assert.doesNotMatch(text, /새 설치|undefined|--expect/);
});
