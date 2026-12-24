// Where Git's own notes of a file are not the whole answer: a change in the second of the commit, the
// history of a repository deleted by itself, repositories side by side in a plain folder, and line ends
// that Git converts.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../fixtures/kit.mjs';
import { unsaved } from '../lib/unsaved.mjs';

function place(t) {
  const ws = sandbox(t).workspace;
  const put = (path, text = 'x\n') => { mkdirSync(join(ws, path, '..'), { recursive: true }); writeFileSync(join(ws, path), text); };
  const git = (dir, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'init.defaultBranch=main', ...args], { cwd: join(ws, dir), stdio: 'pipe', encoding: 'utf8' }).trim();
  const repo = (dir, files = { 'x.js': 'x\n' }, ...config) => {
    mkdirSync(join(ws, dir), { recursive: true });
    git(dir, 'init', '-q');
    git(dir, 'config', 'core.autocrlf', 'false');
    for (const [key, value] of config) git(dir, 'config', key, value);
    for (const [name, text] of Object.entries(files)) put(join(dir, name), text);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'x');
  };
  const lost = (path, { pattern = null, recursive = true } = {}) => unsaved([{ path: join(ws, path), pattern, recursive }], { workspace: ws, budget: 30_000 });
  const touch = (path, ahead = 5000) => utimesSync(join(ws, path), new Date(), new Date(Date.now() + ahead));
  return { ws: realpathSync.native(ws), put, git, repo, lost, touch };
}

test('a change of the same size in the second of the commit is a change', (t) => {
  const c = place(t);
  // A second with room left in it for the commit and the change.
  while (Date.now() % 1000 > 300) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  c.repo('p', { 'a.txt': 'aaaa\n', 'b.txt': 'bbbb\n' });
  c.put('p/a.txt', 'cccc\n');
  assert.equal(c.lost('p/a.txt')?.why, '커밋하지 않은 변경');
  assert.equal(c.lost('p/b.txt'), null);
  // The time put back to the very second Git noted.
  c.put('p/b.txt', 'dddd\n');
  const noted = Number(/mtime: (\d+)/.exec(c.git('p', 'ls-files', '--debug', 'b.txt'))[1]);
  utimesSync(join(c.ws, 'p/b.txt'), noted, noted);
  assert.equal(c.lost('p/b.txt')?.why, '커밋하지 않은 변경');
});
