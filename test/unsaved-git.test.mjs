// Where Git's own notes of a file are not the whole answer: a change in the second of the commit, the
// history of a repository deleted by itself, repositories side by side in a plain folder, and line ends
// that Git converts.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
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
  const lost = (path, { pattern = null, recursive = true, since } = {}) => unsaved([{ path: join(ws, path), pattern, recursive }], { workspace: ws, budget: 30_000, since });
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
  // A worktree keeps its index elsewhere.
  c.git('p', 'worktree', 'add', '-q', '../w', '-b', 'w');
  assert.equal(c.lost('w/a.txt'), null);
  c.put('w/a.txt', 'eeee\n');
  assert.equal(c.lost('w/a.txt')?.why, '커밋하지 않은 변경');
});

test('the history of an inner repository goes with its `.git`, and with a commit no branch holds', (t) => {
  const c = place(t);
  c.repo('lib/proj');
  for (const path of ['lib/proj/.git', 'lib/proj']) assert.equal(c.lost(path)?.why, '다른 곳에 없는 커밋', path);
  c.git('lib/proj', 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  for (const path of ['lib/proj/.git', 'lib/proj']) assert.equal(c.lost(path), null, path);
  c.put('lib/proj/.git/index.lock', '');
  assert.equal(c.lost('lib/proj/.git/index.lock', { recursive: false }), null, 'a lock is not the history');
  rmSync(join(c.ws, 'lib/proj/.git/index.lock'));

  c.git('lib/proj', 'checkout', '-q', '--detach');
  assert.equal(c.lost('lib/proj'), null, 'detached where the remote is');
  c.git('lib/proj', 'commit', '-q', '--allow-empty', '-m', 'alone');
  for (const path of ['lib/proj/.git', 'lib/proj']) assert.equal(c.lost(path)?.why, '다른 곳에 없는 커밋', path);
});

test('a checkout of a fetched tag or commit has no branch and is still somewhere else', (t) => {
  const c = place(t);
  c.repo('up');
  c.git('up', 'tag', 'v1');
  c.git('.', '-c', 'advice.detachedHead=false', 'clone', '-q', '--depth', '1', '--branch', 'v1', `file://${c.ws.replaceAll('\\', '/')}/up`, 'tagged');
  assert.equal(c.lost('tagged'), null);
  mkdirSync(join(c.ws, 'ci'));
  c.git('ci', 'init', '-q');
  c.git('ci', 'fetch', '-q', '--depth', '1', '../up', 'main');
  c.git('ci', 'checkout', '-q', '--detach', 'FETCH_HEAD');
  assert.equal(c.lost('ci'), null);
  mkdirSync(join(c.ws, 'empty'));
  c.git('empty', 'init', '-q');
  assert.equal(c.lost('empty'), null, 'nothing committed yet');
});

test('repositories that are elsewhere go with the plain folder they lie in; what lies beside them does not', (t) => {
  const c = place(t);
  for (const dir of ['repos/one', 'repos/deep/two']) {
    c.repo(dir);
    c.git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  }
  assert.equal(c.lost('repos'), null);
  c.put('repos/deep/two/new.js');
  assert.deepEqual(c.lost('repos'), { path: join(c.ws, 'repos/deep/two/new.js'), why: 'Git에 없는 파일' });
  c.git('repos/deep/two', 'add', '-A');
  c.git('repos/deep/two', 'commit', '-qm', 'new');
  assert.equal(c.lost('repos')?.why, '다른 곳에 없는 커밋');
  c.git('repos/deep/two', 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  c.put('repos/notes.txt');
  assert.deepEqual(c.lost('repos'), { path: join(c.ws, 'repos/notes.txt'), why: 'Git에 없는 파일' });
});

test('a touched file whose line ends Git converts is not a change; other line ends and other text are', (t) => {
  const c = place(t), crlf = 'a\r\nb\r\n';
  c.repo('auto', { 'a.txt': crlf, 'b.txt': crlf }, ['core.autocrlf', 'true']);
  c.repo('attr', { '.gitattributes': '*.txt text\n*.bin -text\n', 'a.txt': crlf });
  c.repo('plain', { 'a.txt': 'a\nb\n' });
  for (const path of ['auto/a.txt', 'auto/b.txt', 'attr/a.txt']) { c.touch(path); assert.equal(c.lost(path), null, path); }
  c.put('auto/b.txt', 'a\r\nc\r\n');
  c.touch('auto/b.txt');
  assert.equal(c.lost('auto')?.path, join(c.ws, 'auto/b.txt'));
  // Without conversion the line ends are the change.
  c.put('plain/a.txt', crlf);
  assert.equal(c.lost('plain/a.txt')?.why, '커밋하지 않은 변경');
  c.repo('raw', { '.gitattributes': '*.bin -text\n', 'a.bin': 'a\nb\n' }, ['core.autocrlf', 'true']);
  c.put('raw/a.bin', crlf);
  assert.equal(c.lost('raw/a.bin')?.why, '커밋하지 않은 변경');
});

// The commit is on a remote as far as this repository knows.
const sent = (c, dir) => c.git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');

test('a commit only a worktree is on goes with the worktree and with its repository', (t) => {
  const c = place(t);
  c.repo('wt/two');
  sent(c, 'wt/two');
  c.git('wt/two', 'worktree', 'add', '-q', '--detach', '../two-wt');
  for (const path of ['wt', 'wt/two', 'wt/two-wt']) assert.equal(c.lost(path), null, path);
  c.put('wt/two-wt/work.txt');
  c.git('wt/two-wt', 'add', '-A');
  c.git('wt/two-wt', 'commit', '-qm', 'only');
  for (const path of ['wt', 'wt/two', 'wt/two/.git', 'wt/two-wt']) assert.equal(c.lost(path)?.why, '다른 곳에 없는 커밋', path);
  // On a branch the repository keeps it when the worktree goes, and loses it when it goes itself.
  c.git('wt/two-wt', 'checkout', '-q', '-b', 'kept');
  assert.equal(c.lost('wt/two-wt'), null);
  for (const path of ['wt', 'wt/two']) assert.equal(c.lost(path)?.why, '다른 곳에 없는 커밋', path);
});

test('the commits of a submodule go with the repository that keeps them', (t) => {
  const c = place(t);
  c.repo('up');
  c.repo('sub/three');
  c.git('sub/three', '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', `file://${c.ws.replaceAll('\\', '/')}/up`, 's');
  c.git('sub/three', 'commit', '-qm', 's');
  sent(c, 'sub/three');
  for (const path of ['sub', 'sub/three', 'sub/three/.git']) assert.equal(c.lost(path), null, path);
  c.put('sub/three/s/w.txt');
  c.git('sub/three/s', 'add', '-A');
  c.git('sub/three/s', 'commit', '-qm', 'only');
  for (const path of ['sub', 'sub/three', 'sub/three/.git']) assert.equal(c.lost(path)?.why, '다른 곳에 없는 커밋', path);
  assert.equal(c.lost('sub/three/s'), null, 'kept in .git/modules');
});

test('old files in a repository made during the conversation are nowhere else until they are sent', (t) => {
  const c = place(t);
  c.put('fresh/proj/thesis.txt');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
  const since = Date.now();
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
  c.git('fresh/proj', 'init', '-q');
  c.git('fresh/proj', 'add', '-A');
  for (const path of ['fresh', 'fresh/proj']) assert.equal(c.lost(path, { since })?.why, 'Git에 없는 파일', `${path}: added, not committed`);
  c.git('fresh/proj', 'commit', '-qm', 'x');
  for (const path of ['fresh', 'fresh/proj']) assert.equal(c.lost(path, { since })?.why, '다른 곳에 없는 커밋', path);
  assert.equal(c.lost('fresh/proj/.git', { since }), null, 'the files stay');
  sent(c, 'fresh/proj');
  for (const path of ['fresh', 'fresh/proj']) assert.equal(c.lost(path, { since }), null, path);
  c.repo('made/proj');
  for (const path of ['made', 'made/proj']) assert.equal(c.lost(path, { since }), null, 'all of it made in the conversation');
});

test('what a repository ignores is asked about when the plain folder above it goes, but for what is made again', (t) => {
  const c = place(t);
  c.repo('ign/one', { '.gitignore': 'data/\nnode_modules/\n', 'a.txt': 'a\n' });
  sent(c, 'ign/one');
  c.put('ign/one/node_modules/m/i.js');
  assert.equal(c.lost('ign'), null);
  c.put('ign/one/data/raw.csv');
  assert.deepEqual(c.lost('ign'), { path: join(c.ws, 'ign/one/data/raw.csv'), why: 'Git에 없는 파일' });
});

test('a stash is on no branch and on no remote', (t) => {
  const c = place(t);
  c.repo('up');
  c.repo('box/one');
  c.git('box/one', '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', `file://${c.ws.replaceAll('\\', '/')}/up`, 's');
  c.git('box/one', 'commit', '-qm', 's');
  sent(c, 'box/one');
  for (const dir of ['box/one/s', 'box/one']) {
    c.put(`${dir}/x.js`, 'stashed\n');
    c.git(dir, 'stash', '-q');
    for (const path of ['box', 'box/one', 'box/one/.git']) assert.equal(c.lost(path)?.why, '다른 곳에 없는 커밋', `${dir}: ${path}`);
    c.git(dir, 'stash', 'drop', '-q');
    for (const path of ['box', 'box/one', 'box/one/.git']) assert.equal(c.lost(path), null, `${dir}: ${path}`);
  }
});

test('a commit only a tag holds is asked about when the plain folder above goes', (t) => {
  const c = place(t);
  c.repo('box/one');
  sent(c, 'box/one');
  c.git('box/one', 'tag', 'sent');
  assert.equal(c.lost('box'), null, 'the tag is on what the remote has');
  c.git('box/one', 'checkout', '-q', '--detach');
  c.git('box/one', 'commit', '-q', '--allow-empty', '-m', 'only');
  c.git('box/one', 'tag', 'keep');
  assert.equal(c.lost('box')?.why, '다른 곳에 없는 커밋', 'checked out');
  c.git('box/one', 'checkout', '-q', 'main');
  assert.equal(c.lost('box')?.why, '다른 곳에 없는 커밋', 'left behind');
  // By itself a fetched tag looks the same: not asked about.
  assert.equal(c.lost('box/one'), null);
});

test('a submodule taken out of the tree is read without its folder, and a Git that fails is not one that is late', (t) => {
  const c = place(t);
  c.repo('up');
  c.repo('box/one');
  c.git('box/one', '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', `file://${c.ws.replaceAll('\\', '/')}/up`, 's');
  c.git('box/one', 'commit', '-qm', 's');
  c.git('box/one', 'rm', '-qf', 's');
  c.git('box/one', 'commit', '-qm', 'out');
  sent(c, 'box/one');
  for (const path of ['box', 'box/one', 'box/one/.git']) assert.equal(c.lost(path), null, path);
  const module = 'box/one/.git/modules/s';
  c.git('.', `--git-dir=${module}`, '--work-tree=.', 'update-ref', '-d', 'refs/remotes/origin/main');
  assert.equal(c.lost('box/one')?.why, '다른 곳에 없는 커밋');
  writeFileSync(join(c.ws, 'box/one/.git/index'), 'broken');
  assert.match(c.lost('box/one').why, /Git이 답하지 않아/);
});
