// A picture of the project puts it back byte for byte, whatever happened to it, without touching it when it is taken.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs, { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { handle, sentBack } from '../lib/hooks.mjs';
import { CannotKeep, LIMITS, clearOld, goBack, planBack, sweep, takePicture, undoCommand, warm } from '../lib/undo.mjs';
import { ROOT, containedBox, shell } from '../fixtures/kit.mjs';

const win = process.platform === 'win32';
const put = (box, files) => { for (const [name, text] of Object.entries(files)) { const path = join(box.workspace, name); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); } };
const git = (box, ...args) => { const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { cwd: box.workspace, encoding: 'utf8' }); assert.equal(run.status, 0, run.stderr); return run.stdout; };
function everything(dir, rel = '', out = {}) {
  for (const name of readdirSync(join(dir, rel)).sort()) {
    const at = rel ? `${rel}/${name}` : name, path = join(dir, at), stat = lstatSync(path);
    out[at] = stat.isSymbolicLink() ? `-> ${readlinkSync(path)}` : `${win ? '' : stat.mode & 0o7777} ${stat.isDirectory() ? 'dir' : readFileSync(path, 'base64')}`;
    if (stat.isDirectory()) everything(dir, at, out);
  }
  return out;
}
const take = (box, line = 'x', more = {}) => takePicture(box.input, line, { home: box.home, env: box.env, ms: 60_000, ...more });
const limited = (t, limits) => { const before = { ...LIMITS }; Object.assign(LIMITS, limits); t.after(() => Object.assign(LIMITS, before)); };
const ctx = (box, command) => ({ workspace: box.workspace, home: box.home, env: box.env, session: command ? { conversationId: 'c', rollbackApproval: { workspace: box.workspace, command } } : null });
function back(box, id) {
  const shown = undoCommand(ctx(box), id);
  return { shown, told: undoCommand(ctx(box, `undo ${id} --yes`), id, { yes: true }) };
}
function project(box, { repository = true } = {}) {
  put(box, { 'README.md': 'a\n', 'src/a.mjs': 'a\n', 'src/b.mjs': 'b\n', 'old.txt': 'old\n', '.gitignore': '.env\nnode_modules\ndist\n*.log\n', 'package.json': '{}' });
  if (repository) {
    git(box, 'init', '-q'); git(box, 'add', '-A'); git(box, 'commit', '-qm', 'x');
    put(box, { 'src/b.mjs': 'stashed\n' }); git(box, 'stash', '-q');
    put(box, { 'src/a.mjs': 'staged\n' }); git(box, 'add', 'src/a.mjs'); put(box, { 'src/a.mjs': 'and changed\n' });
  }
  put(box, { '메모/할 일.md': '할 일\r\n', '.env': 'A=1\n', 'run.log': 'log\n', 'run.sh': '#!/bin/sh\n', 'bin.dat': Buffer.from([0, 255, 10, 13, 0]), 'empty.txt': '', 'node_modules/x/index.js': 'x' });
  mkdirSync(join(box.workspace, 'empty', '빈 폴더'), { recursive: true });
  if (!win) { chmodSync(join(box.workspace, 'run.sh'), 0o751); symlinkSync('src/a.mjs', join(box.workspace, 'link')); symlinkSync('nowhere', join(box.workspace, 'dangling')); }
}

for (const repository of [true, false]) test(`a project ${repository ? 'with' : 'without'} Git comes back byte for byte`, (t) => {
  const box = containedBox(t);
  project(box, { repository });
  const before = everything(box.workspace);
  const { id } = take(box);
  assert.deepEqual(everything(box.workspace), before, 'taking it changes nothing');

  for (const name of ['src', 'empty', '메모', '.env', 'bin.dat', ...(repository ? ['.git'] : [])]) rmSync(join(box.workspace, name), { recursive: true });
  put(box, { src: 'now a file', 'README.md': 'b\n', 'new/deep/file.txt': 'n' });
  rmSync(join(box.workspace, 'old.txt'));
  put(box, { 'old.txt/inside.txt': 'z' });
  if (!win) { chmodSync(join(box.workspace, 'run.sh'), 0o600); unlinkSync(join(box.workspace, 'link')); symlinkSync('README.md', join(box.workspace, 'link')); }
  const broken = everything(box.workspace);

  const { shown, told } = back(box, id);
  for (const name of ['"bin.dat"', '"README.md"', '"new/deep/file.txt"']) assert.ok(shown.includes(name), name);
  assert.deepEqual(everything(box.workspace), before);
  if (repository) assert.match(git(box, 'stash', 'list'), /stash@\{0\}/);

  // Going back can be undone.
  const [again] = /\d{8}-\d{6}-[a-f0-9]{4}/.exec(told);
  back(box, again);
  assert.deepEqual(everything(box.workspace), broken);
});

test('a delete the guard does not see can be undone as well', (t) => {
  const box = containedBox(t);
  project(box);
  put(box, { 'clean.sh': 'rm -rf src .git *.txt .env 메모\n', 'Makefile': 'clean:\n\tfind . -name "*.mjs" -delete\n',
    'package.json': '{"scripts":{"clean":"rd /s /q src .git 메모 & del /q *.txt .env","clean:code":"del /s /q *.mjs"}}' });
  const before = everything(box.workspace);
  for (const line of win ? ['npm.cmd run clean', 'npm.cmd run clean:code'] : ['sh clean.sh', 'make clean']) {
    assert.deepEqual(handle('PreToolUse', { ...box.input, toolCall: { name: 'run_command', args: { CommandLine: line, Cwd: box.workspace } } }, box.env), { decision: 'allow' }, line);
    assert.equal(shell(line, { cwd: box.workspace }).status, 0);
    assert.notDeepEqual(everything(box.workspace), before);
    back(box, /^\S+/.exec(undoCommand(ctx(box)))[0]);
    assert.deepEqual(everything(box.workspace), before);
  }
});

test('commits, staging and branches made since go back with the rest', (t) => {
  const box = containedBox(t);
  project(box);
  const before = everything(box.workspace), head = git(box, 'rev-parse', 'HEAD');
  const { id } = take(box);
  git(box, 'add', '-A'); git(box, 'commit', '-qm', 'later'); git(box, 'switch', '-qc', 'other');
  assert.match(back(box, id).shown, /그 뒤에 한 커밋은 사라진다/);
  assert.deepEqual([everything(box.workspace), git(box, 'rev-parse', 'HEAD')], [before, head]);
});

test('what a tool makes again is left out, said and not left behind', (t) => {
  const box = containedBox(t);
  project(box);
  const before = everything(box.workspace), { id } = take(box);
  rmSync(join(box.workspace, 'node_modules'), { recursive: true });
  put(box, { 'dist/out.js': 'built', 'src/__pycache__/a.pyc': 'c' });
  assert.match(back(box, id).shown, /도구가 만드는 폴더로 보고 찍지 않았는데 지금 없다.*손으로 넣은 파일은 되살릴 수 없다: "node_modules"/);
  const now = everything(box.workspace);
  assert.deepEqual(Object.keys(before).filter((name) => !(name in now)), ['node_modules', 'node_modules/x', 'node_modules/x/index.js']);
  assert.deepEqual(Object.keys(now).filter((name) => !(name in before)), []);
});

// More than is copied along with the project.
const built = (dir) => Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`${dir}/${i}.js`, '']));
test('files of a person in an ignored folder with the name of a cache or a build come back after an unasked command', (t) => {
  const box = containedBox(t), folders = ['tmp', 'temp', '.cache', 'my-cache', 'build', 'sub/target', 'sub/coverage'];
  put(box, { '.gitignore': 'tmp\ntemp\n*cache\nbuild\ntarget\ncoverage\n', 'package.json': '{}', 'a.txt': 'a', ...built('tmp'), ...built('sub/target') });
  put(box, Object.fromEntries(folders.map((dir) => [`${dir}/원고.md`, `하나뿐인 글 ${dir}`])));
  git(box, 'init', '-q'); git(box, 'add', '-A'); git(box, 'commit', '-qm', 'x');
  const before = everything(box.workspace);
  const line = `node -e "for (const d of ${JSON.stringify(folders).replaceAll('"', "'")}) require('fs').rmSync(d, { recursive: true })"`;
  const answer = handle('PreToolUse', { ...box.input, toolCall: { name: 'run_command', args: { CommandLine: line, Cwd: box.workspace } } }, box.env);
  assert.deepEqual([answer.decision, Boolean(answer.overwrite)], ['allow', true]);
  assert.equal(shell(line, { cwd: box.workspace }).status, 0);
  back(box, /^\S+/.exec(undoCommand(ctx(box)))[0]);
  assert.deepEqual(everything(box.workspace), before);
});

test('a large ignored build beside its build file is left out, and it is said what that means for a file put there by hand', (t) => {
  const box = containedBox(t);
  put(box, { '.gitignore': 'build\n', 'package.json': '{}', ...built('build'), 'build/설계 메모.txt': '손으로 쓴 것' });
  git(box, 'init', '-q');
  const { id } = take(box);
  rmSync(join(box.workspace, 'build'), { recursive: true });
  assert.match(undoCommand(ctx(box), id), /되돌릴 것이 없다[\s\S]*손으로 넣은 파일은 되살릴 수 없다: "build"/);
  // One that was left out and has become small since is not taken for a new one.
  put(box, { 'build/out.js': 'o' });
  assert.match(back(box, id).shown, /찍지 않는 폴더라 지금 그대로 둔다.*"build"/);
  assert.ok(existsSync(join(box.workspace, 'build/out.js')));
});

test('a command that ran without a picture of its own stands first in the list, with the reason', (t) => {
  const box = containedBox(t), call = (line) => handle('PreToolUse', { ...box.input, toolCall: { name: 'run_command', args: { CommandLine: line, Cwd: box.workspace } } }, box.env).decision;
  put(box, { 'a.txt': '1', 'package.json': '{"scripts":{"one":"true","two":"true"}}' });
  assert.equal(call('npm run one'), 'allow');
  put(box, { 'a.txt': 'an hour of work' });
  limited(t, { free: Number.MAX_SAFE_INTEGER });
  // A line nobody can read is put to a person then, one that was always let through is let through.
  assert.equal(call('python3 -c "print(1)"'), 'ask');
  assert.equal(call('npm run two'), 'allow');
  LIMITS.free = 0;
  put(box, { 'a.txt': 'BROKEN' });
  const shown = undoCommand(ctx(box)).split('\n');
  assert.match(shown[0], /찍지 못한 채 불렸다/);
  assert.match(shown[1], /npm run two \(디스크에 남은 자리가 적다\)/);
  // Nobody knows whether a person let this one run.
  assert.match(shown[2], /돌았는지는 모른다/);
  assert.match(shown[3], /python3 -c/);
  assert.match(shown[4], /이 명령 바로 앞: npm run one/);
  // A picture taken later is a state behind it, and does not hide it on the first screen.
  assert.equal(call('npm run one'), 'allow');
  put(box, { 'a.txt': 'more' });
  const later = undoCommand(ctx(box));
  assert.match(later, /^주의: .*불렸다[^\n]*\n[^\n]*npm run two/);
  const [id] = /^\d{8}-\d{6}-[a-f0-9]{4}/m.exec(later);
  assert.match(undoCommand(ctx(box), id), /^\S+ .*이 명령 바로 앞: npm run one/);
});

test('a command sent back to the model is not in the list, and what stands beside a command of Lazyel or under a broken setting is', (t) => {
  const box = containedBox(t), cli = `node "${join(ROOT, 'bin', 'lazyel')}"`;
  const call = (line) => { const input = { ...box.input, lastUserInput: '정리해 줘', conversationId: '5b0c1f7e-0000-4000-8000-000000000009', toolCall: { name: 'run_command', args: { CommandLine: line, Cwd: box.workspace } } }; return sentBack(input, box.env, handle('PreToolUse', input, box.env)).decision; };
  const first = () => { try { return undoCommand(ctx(box)); } catch (error) { return error.message; } };
  put(box, { 'a.txt': '1', 'package.json': '{"scripts":{"one":"true"}}' });
  assert.equal(call(`${cli} status; npm run one`), 'allow');
  put(box, { 'a.txt': '2' });
  assert.match(first(), /이 명령 바로 앞: .*npm run one/);
  limited(t, { free: Number.MAX_SAFE_INTEGER });
  assert.equal(call('python3 -c "print(1)"'), 'deny');
  assert.doesNotMatch(first(), /python3/);
  writeFileSync(join(box.home, 'config.json'), '{broken');
  assert.equal(call('npm run one'), 'allow');
  assert.match(first(), /npm run one \(라젤 설정 파일을 읽지 못한다\)/);
});

test('a worktree opened by itself is kept without its history', (t) => {
  const box = containedBox(t), tree = join(box.user, 'tree');
  put(box, { 'a.txt': 'a\n' });
  git(box, 'init', '-q'); git(box, 'add', '-A'); git(box, 'commit', '-qm', 'x'); git(box, 'worktree', 'add', '-q', tree);
  const own = { ...box, workspace: tree, input: { ...box.input, cwd: tree, workspacePaths: [tree] } };
  put(own, { 'mine.txt': 'by hand', 'a.txt': 'changed\n' });
  const before = everything(tree), { id } = take(own);
  rmSync(join(tree, 'mine.txt')); put(own, { 'a.txt': 'lost' });
  assert.match(back(own, id).shown, /Git 기록은 이 폴더 밖/);
  assert.deepEqual(everything(tree), before);
});

test('a file that only changed keeps its tags and its place on the disk', (t) => {
  const box = containedBox(t), at = join(box.workspace, 'report.docx'), tag = (...args) => spawnSync('xattr', [...args, at], { encoding: 'utf8' }).stdout;
  put(box, { 'report.docx': 'the first, and longer', 'gone.txt': 'g' });
  if (process.platform === 'darwin') tag('-w', 'com.apple.metadata:_kMDItemUserTags', 'red');
  if (!win) chmodSync(at, 0o440);
  const { ino, mode } = statSync(at), { id } = take(box);
  chmodSync(at, 0o640); put(box, { 'report.docx': 'second' });
  rmSync(join(box.workspace, 'gone.txt'));
  const { shown } = back(box, id);
  assert.match(shown, /날짜와 태그 같은 표시는 돌아오지 않는다/);
  assert.deepEqual([readFileSync(at, 'utf8'), statSync(at).ino, statSync(at).mode], ['the first, and longer', ino, mode]);
  if (process.platform === 'darwin') assert.equal(tag('-p', 'com.apple.metadata:_kMDItemUserTags').trim(), 'red');
  chmodSync(at, 0o640);
});

test('old pictures go after their days although nothing takes any more, and young ones stay', async (t) => {
  const box = containedBox(t), other = join(box.user, 'other'), old = new Date(Date.now() - 30 * 24 * 60 * 60_000);
  mkdirSync(other);
  put(box, { '.env': 'SECRET=abc' });
  take(box);
  const stores = () => readdirSync(join(box.home, 'undo')), [first] = stores(), dir = join(box.home, 'undo', first);
  takePicture({ ...box.input, cwd: other, workspacePaths: [other] }, 'x', { home: box.home, env: box.env, ms: 60_000 });
  // The background is still at its first clearing.
  for (let left = 200; left && !stores().every((name) => existsSync(join(box.home, 'undo', name, 'swept')) && !existsSync(join(box.home, 'undo', name, 'warm.lock'))); left -= 1) await new Promise((next) => setTimeout(next, 50));
  const [shot] = readdirSync(join(dir, 'shots')), file = join(dir, 'shots', shot);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file)), at: old.getTime() }));
  for (const name of readdirSync(dir)) utimesSync(join(dir, name), old, old);
  assert.equal(stores().length, 2);
  const ran = spawnSync(process.execPath, [join(ROOT, 'scripts/undo-warm.mjs'), '--clear'], { env: box.env, encoding: 'utf8' });
  assert.deepEqual([ran.status, stores().length, stores().includes(first)], [0, 1, false]);
});

test('looking at the list again and again leaves the store within its limit, and the picture looked at in it', (t) => {
  const box = containedBox(t), weigh = (dir) => readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) => sum + (entry.isDirectory() ? weigh(join(dir, entry.name)) : statSync(join(dir, entry.name)).size), 0);
  limited(t, { store: 1_000_000 });
  put(box, { 'a.bin': Buffer.alloc(300_000, 1) });
  const { id } = take(box, 'first');
  for (let i = 2; i < 10; i += 1) {
    put(box, { 'a.bin': Buffer.alloc(300_000, i) });
    undoCommand(ctx(box), id);
    assert.ok(weigh(join(box.home, 'undo')) <= 1_050_000, `after ${i}: ${weigh(join(box.home, 'undo'))}`);
  }
  take(box, 'the next command');
  back(box, id);
  assert.equal(readFileSync(join(box.workspace, 'a.bin'))[0], 1);
});

test('a folder called dist that Git keeps, or that nobody ignores, is in the picture', (t) => {
  const box = containedBox(t);
  put(box, { 'dist/kept.js': 'k', 'build/mine.txt': 'm' });
  git(box, 'init', '-q'); git(box, 'add', 'dist'); git(box, 'commit', '-qm', 'x');
  put(box, { '.gitignore': 'dist\n' });
  const before = everything(box.workspace), { id } = take(box);
  rmSync(join(box.workspace, 'dist'), { recursive: true });
  rmSync(join(box.workspace, 'build'), { recursive: true });
  back(box, id);
  assert.deepEqual(everything(box.workspace), before);
});

test('a change that keeps the size and the time of a file is seen', (t) => {
  const box = containedBox(t);
  put(box, { 'a.txt': 'one' });
  const { atime, mtime } = statSync(join(box.workspace, 'a.txt'));
  take(box);
  put(box, { 'a.txt': 'two' });
  utimesSync(join(box.workspace, 'a.txt'), atime, mtime);
  const { id } = take(box);
  put(box, { 'a.txt': 'six' });
  back(box, id);
  assert.equal(readFileSync(join(box.workspace, 'a.txt'), 'utf8'), 'two');
});

const names = (box, ...files) => new Set(files.map((name) => statSync(join(box.workspace, name)).ino)).size;
test('names of one file come back as they were, and a name outside the project is never written through', (t) => {
  const box = containedBox(t), outside = join(box.user, 'shared.json');
  put(box, { 'config.json': 'project', 'a.txt': 'AAA', 'b.txt': 'BBB', 'one.txt': 'same', 'twin.txt': 'twin', 'mode.txt': 'm' });
  linkSync(join(box.workspace, 'one.txt'), join(box.workspace, 'two.txt'));
  linkSync(join(box.workspace, 'twin.txt'), join(box.user, 'twin.txt'));
  linkSync(join(box.workspace, 'mode.txt'), join(box.user, 'mode.txt'));
  const before = everything(box.workspace), { id } = take(box);
  writeFileSync(outside, 'somebody else');
  const at = (name) => join(box.workspace, name);
  for (const [from, to] of [[outside, 'config.json'], [at('a.txt'), 'b.txt']]) { rmSync(at(to)); linkSync(from, at(to)); }
  rmSync(at('two.txt')); writeFileSync(at('one.txt'), 'changed\n'); writeFileSync(at('twin.txt'), 'changed\n'); chmodSync(at('mode.txt'), 0o400);
  assert.match(back(box, id).shown, /밖의 것은 건드리지 않고 이 이름만 되돌린다: .*"twin\.txt"/);
  assert.deepEqual(everything(box.workspace), before);
  assert.deepEqual([names(box, 'one.txt', 'two.txt'), names(box, 'a.txt', 'b.txt')], [1, 2]);
  // What stands outside is as the command left it: its text and its mode.
  assert.deepEqual([readFileSync(outside, 'utf8'), readFileSync(join(box.user, 'twin.txt'), 'utf8'), statSync(join(box.user, 'mode.txt')).mode & 0o700], ['somebody else', 'changed\n', 0o400]);
});

const posixOnly = (win || process.getuid?.() === 0) && 'modes and pipes are not for this system or user';
const write = (name, text) => (box) => put(box, { [name]: text }), run = (program, ...args) => (box) => assert.equal(spawnSync(program, args, { cwd: box.workspace }).status, 0);
for (const [what, change, { skip = false, ...limits } = {}] of [
  ['a file nobody may read', run('chmod', '000', 'b.txt'), { skip: posixOnly }], ['a folder nobody may enter', run('chmod', '000', 'd/e', 'd'), { skip: posixOnly }],
  ['a pipe', run('mkfifo', 'pipe'), { skip: posixOnly }], ['a pipe in the place of a file', run('sh', '-c', 'rm b.txt; mkfifo b.txt'), { skip: posixOnly }],
  ['a link for a history', run('ln', '-s', '/elsewhere', '.git'), { skip: posixOnly }],
  ['a lock of Git', write('.git/index.lock', '')], ['a history elsewhere', write('x/.git', 'gitdir: /elsewhere\n')],
  ['too many files', (box) => put(box, Object.fromEntries([...'123456789'].map((name) => [`many/${name}`, '']))), { files: 8 }], ['too much', write('big', Buffer.alloc(5000)), { bytes: 4000 }],
  ['a full store', write('more.txt', 'more'), { store: 1 }], ['little room', write('more.txt', 'more'), { free: Infinity }],
]) test(`what the picture holds comes back although the command left ${what}`, { skip }, (t) => {
  const box = containedBox(t);
  put(box, { 'a.txt': 'A', 'b.txt': 'B', 'd/e/c.txt': 'C' });
  const before = everything(box.workspace), { id } = take(box);
  rmSync(join(box.workspace, 'a.txt'));
  change(box);
  limited(t, limits);
  try { back(box, id); } finally { if (!win) spawnSync('chmod', ['-R', 'u+rwX', box.workspace]); }
  assert.deepEqual(everything(box.workspace), before);
});

test('read-only files, a name in other letters and a path longer than 260 come back', (t) => {
  const box = containedBox(t), at = (name) => join(box.workspace, name), deep = Array.from({ length: 9 }, (_, i) => `${i}-아주 긴 이름의 폴더`.padEnd(30, '가')).join('/');
  put(box, { 'fixed.txt': 'f', 'gone.txt': 'g', 'Report.txt': 'r', 'Data/a.txt': 'a', 'lines.csv': 'a\r\nb\nc\r\n', [`${deep}/끝.txt`]: 'end' });
  for (const name of ['fixed.txt', 'gone.txt']) chmodSync(at(name), 0o444);
  const before = everything(box.workspace), modes = () => ['fixed.txt', 'gone.txt', 'Report.txt'].map((name) => statSync(at(name)).mode & 0o222), were = modes(), { id } = take(box);
  for (const name of ['fixed.txt', 'gone.txt']) { chmodSync(at(name), 0o666); rmSync(at(name)); }
  put(box, { 'fixed.txt': 'changed', 'made.txt': 'new' });
  for (const name of ['fixed.txt', 'made.txt']) chmodSync(at(name), 0o444);
  renameSync(at('Report.txt'), at('REPORT.TXT')); renameSync(at('Data'), at('data'));
  put(box, { 'lines.csv': 'a\nb\nc\n' });
  rmSync(at(deep.split('/')[0]), { recursive: true });
  back(box, id);
  assert.deepEqual(everything(box.workspace), before);
  assert.deepEqual(modes(), were);
  for (const name of ['fixed.txt', 'gone.txt']) chmodSync(at(name), 0o666);
});

test('a junction comes back as one, and what it leads to is not touched', { skip: !win && 'only Windows has them' }, (t) => {
  const box = containedBox(t), other = join(box.user, 'other'), at = (name) => join(box.workspace, name);
  mkdirSync(other);
  writeFileSync(join(other, 'theirs.txt'), 'theirs');
  chmodSync(join(other, 'theirs.txt'), 0o444);
  put(box, { 'inside/a.txt': 'A' });
  symlinkSync(other, at('out'), 'junction'); symlinkSync(at('inside'), at('in'), 'junction');
  const before = everything(box.workspace), { id } = take(box);
  unlinkSync(at('out')); rmSync(at('in'), { recursive: true });
  put(box, { 'out/now.txt': 'a folder' });
  symlinkSync(other, at('later'), 'junction');
  back(box, id);
  assert.deepEqual(everything(box.workspace), before);
  assert.deepEqual([readdirSync(other), readFileSync(join(other, 'theirs.txt'), 'utf8'), statSync(join(other, 'theirs.txt')).mode & 0o222], [['theirs.txt'], 'theirs', 0]);
  chmodSync(join(other, 'theirs.txt'), 0o666);
});

test('a file another program holds open is named, and comes back once it is closed', { skip: !win && 'only Windows holds files' }, async (t) => {
  const box = containedBox(t), at = (name) => join(box.workspace, name);
  put(box, { 'a.txt': 'A', 'open.xlsx': 'first' });
  const { id } = take(box), before = everything(box.workspace);
  put(box, { 'a.txt': 'B', 'open.xlsx': 'second' });
  // As an office program does: others may read, nobody may write or take the name away.
  const hold = async (share, name = 'open.xlsx') => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; $f = [IO.File]::Open($env:HELD, 'Open', 'ReadWrite', '${share}'); 'held'; [Console]::In.ReadLine(); $f.Close()`], { env: { ...process.env, HELD: at(name) }, stdio: ['pipe', 'pipe', 'inherit'] });
    await new Promise((next, fail) => { child.stdout.once('data', next); child.once('exit', () => fail(new Error('not held'))); });
    return () => new Promise((next) => { child.once('exit', next); child.stdin.end('\n'); });
  };
  for (const share of ['Read', 'None']) {
    const release = await hold(share);
    try { assert.throws(() => back(box, id), /open\.xlsx[\s\S]*그 파일을 쓰는 프로그램을 닫고/, share); } finally { await release(); }
    assert.equal(readFileSync(at('a.txt'), 'utf8'), 'A', 'the rest is back');
    assert.equal(readFileSync(at('open.xlsx'), 'utf8'), 'second');
  }
  // One in a folder that is to go: the folder is not taken for one somebody else filled.
  put(box, { 'made/held.txt': 'x', 'open.xlsx': 'first' });
  const loosen = await hold('Read', 'made/held.txt');
  try { assert.throws(() => back(box, id), /made\/held\.txt[\s\S]*그 파일을 쓰는 프로그램을 닫고/); } finally { await loosen(); }
  const release = await hold('None');
  put(box, { 'a.txt': 'C' });
  try { assert.throws(() => take(box), (error) => error instanceof CannotKeep && /다른 프로그램이 쓰고 있어/.test(error.message)); } finally { await release(); }
  back(box, id);
  assert.deepEqual(everything(box.workspace), before);
});

test('a project folder that is gone altogether comes back', (t) => {
  const box = containedBox(t);
  put(box, { 'a.txt': 'A' });
  const { id } = take(box);
  rmSync(box.workspace, { recursive: true });
  back(box, id);
  assert.equal(readFileSync(join(box.workspace, 'a.txt'), 'utf8'), 'A');
});

test('without room for the state before, a person is told that there is no way back from going back', (t) => {
  const box = containedBox(t);
  put(box, { 'a.txt': 'A' });
  const { id } = take(box);
  rmSync(join(box.workspace, 'a.txt'));
  put(box, { 'big.bin': Buffer.alloc(3 * 1024 * 1024, 7) });
  if (!win) spawnSync('mkfifo', [join(box.workspace, 'pipe')]);
  limited(t, { spare: Infinity });
  const { shown, told } = back(box, id);
  for (const name of ['big.bin', ...(win ? [] : ['pipe'])]) assert.match(shown, new RegExp(`주의: 지금 것을 담아 둘 수 없다.*되돌리면 사라지고 다시 무를 수 없다: "${name}"`));
  assert.deepEqual(Object.keys(everything(box.workspace)), ['a.txt']);
  // The picture of the state before says itself what it lacks.
  const [again] = /\d{8}-\d{6}-[a-f0-9]{4}/.exec(told);
  assert.match(undoCommand(ctx(box), again), /그때 것을 찍지 못했다.*되살릴 수 없다: "big\.bin"/);
});

test('what somebody saves while the work is going on stays', (t) => {
  const box = containedBox(t);
  put(box, { 'a.txt': 'A', 'notes.txt': 'n', 'gone.txt': 'g', 'folder/x.txt': 'x' });
  const { id } = take(box);
  put(box, { 'a.txt': 'B', 'notes.txt': 'n2', 'new.txt': 'new', 'made/one.txt': '1' });
  rmSync(join(box.workspace, 'gone.txt'));
  const plan = planBack(ctx(box), id);
  put(box, { 'notes.txt': 'typed meanwhile', 'new.txt': 'new, and typed', 'gone.txt': 'written anew', 'made/two.txt': '2' });
  const { stayed } = goBack(ctx(box), plan, 'undo');
  const read = (name) => readFileSync(join(box.workspace, name), 'utf8');
  assert.deepEqual(['a.txt', 'notes.txt', 'new.txt', 'gone.txt', 'made/two.txt'].map(read), ['A', 'typed meanwhile', 'new, and typed', 'written anew', '2']);
  assert.deepEqual(stayed.sort(), ['gone.txt', 'made', 'new.txt', 'notes.txt']);
});

test('a history that moved on meanwhile is not half put back', (t) => {
  const box = containedBox(t);
  project(box);
  const { id } = take(box);
  git(box, 'commit', '-qam', 'later');
  const plan = planBack(ctx(box), id);
  git(box, 'commit', '-q', '--allow-empty', '-m', 'even later');
  const now = everything(box.workspace);
  assert.throws(() => goBack(ctx(box), plan, 'undo'), /Git 기록이 바뀌었다\. 아무것도 바꾸지 않았다/);
  assert.deepEqual(everything(box.workspace), now);
});

test('what Git puts beside its objects while it clears up is neither kept, put back nor taken away', (t) => {
  const box = containedBox(t), lock = join(box.workspace, '.git', 'objects', 'maintenance.lock');
  project(box);
  writeFileSync(lock, '');
  const { id } = take(box);
  rmSync(lock);
  put(box, { 'a.txt': 'changed' });
  back(box, id);
  assert.ok(!existsSync(lock));
  const later = take(box).id;
  put(box, { 'a.txt': 'again' });
  writeFileSync(lock, '');
  back(box, later);
  assert.ok(existsSync(lock));
  put(box, { 'maintenance.lock': 'mine' });
  const mine = take(box).id;
  rmSync(join(box.workspace, 'maintenance.lock'));
  back(box, mine);
  assert.equal(readFileSync(join(box.workspace, 'maintenance.lock'), 'utf8'), 'mine', 'a file of the project by that name');
});

test('a branch called like a temporary file of Git comes back', (t) => {
  const box = containedBox(t), names = ['tmp_obj_fix', 'objects/tmp_pack_1', 'gc.pid'];
  project(box);
  for (const name of names) git(box, 'branch', name);
  const before = everything(box.workspace), { id } = take(box);
  for (const name of names) git(box, 'branch', '-qD', name);
  back(box, id);
  assert.deepEqual(everything(box.workspace), before);
  for (const name of names) git(box, 'rev-parse', '--verify', `refs/heads/${name}`);
});

test('a file that goes or gets its name while the folders are read does not end the picture', (t) => {
  const box = containedBox(t), list = fs.readdirSync, file = (name) => join(box.workspace, name);
  const meanwhile = (times, work) => {
    fs.readdirSync = (path, ...rest) => { const found = list(path, ...rest); if (path === box.workspace && times) { times -= 1; work(); } return found; };
    syncBuiltinESMExports();
  };
  t.after(() => { fs.readdirSync = list; syncBuiltinESMExports(); });
  put(box, { 'a.txt': 'A', 'b.tmp': 'B' });
  meanwhile(1, () => renameSync(file('b.tmp'), file('b.txt')));
  const { id } = take(box);
  rmSync(file('b.txt'));
  back(box, id);
  assert.equal(readFileSync(file('b.txt'), 'utf8'), 'B');
  let n = 0;
  put(box, { 'c0.tmp': 'C' });
  meanwhile(Infinity, () => { renameSync(file(`c${n}.tmp`), file(`c${n += 1}.tmp`)); });
  assert.throws(() => take(box), /찍는 사이에 사라졌다/, 'one that never rests');
});

test('a folder that became a link meanwhile does not lead the work out of the project', (t) => {
  const box = containedBox(t), other = join(box.user, 'other');
  put(box, { 'd/a.txt': 'A' });
  const { id } = take(box);
  put(box, { 'd/a.txt': 'B' });
  const plan = planBack(ctx(box), id);
  renameSync(join(box.workspace, 'd'), other);
  symlinkSync(other, join(box.workspace, 'd'), 'junction');
  assert.throws(() => goBack(ctx(box), plan, 'undo'), /되돌리지 못했다/);
  assert.equal(readFileSync(join(other, 'a.txt'), 'utf8'), 'B');
});

test('a file that is written all the time does not keep the rest from going back', (t) => {
  const box = containedBox(t);
  put(box, { 'a.txt': 'A', 'server.log': '1' });
  const { id } = take(box), approved = ctx(box, `undo ${id} --yes`);
  put(box, { 'a.txt': 'B', 'server.log': '12' });
  undoCommand(ctx(box), id);
  put(box, { 'server.log': '123' });
  assert.throws(() => undoCommand(approved, id, { yes: true }), /바뀌었다: .*server\.log.*다시 본다/);
  assert.throws(() => undoCommand(approved, id, { yes: true }), /다시 본다/, 'the list is to be looked at again');
  undoCommand(ctx(box), id);
  put(box, { 'server.log': '1234' });
  assert.match(undoCommand(approved, id, { yes: true }), /그대로 둔 것: "server\.log"/);
  assert.deepEqual(['a.txt', 'server.log'].map((name) => readFileSync(join(box.workspace, name), 'utf8')), ['A', '1234']);
});

test('a hook leaves a large file to the background, and a picture without it says so', (t) => {
  const box = containedBox(t), small = { ms: 1000, limits: { ...LIMITS, big: 1000 } };
  put(box, { 'a.txt': 'A', 'data.db': Buffer.alloc(300_000, 1) });
  assert.throws(() => take(box, 'x', small), (error) => error instanceof CannotKeep && error.late && /큰 파일이 바뀌었다\("data\.db"\)/.test(error.message));
  const partly = take(box, 'x', { ...small, partial: true });
  assert.deepEqual(partly.unkept, ['data.db']);
  put(box, { 'a.txt': 'B', 'data.db': Buffer.alloc(300_000, 2) });
  const { shown, told } = back(box, partly.id);
  for (const text of [shown, told]) assert.match(text, /그때 것을 찍지 못했다.*지금 것을 그대로 둔다: "data\.db"/);
  assert.deepEqual([readFileSync(join(box.workspace, 'a.txt'), 'utf8'), readFileSync(join(box.workspace, 'data.db'))[0]], ['A', 2]);
  // Once it was read in the background the hook knows it, also where it had changed a moment before.
  put(box, { 'data.db': Buffer.alloc(300_000, 3) });
  assert.equal(warm([box.workspace], { home: box.home, env: box.env, limits: small.limits }), true);
  assert.deepEqual(take(box, 'x', small).unkept, []);
});

test('the time is up in the middle of a file as well', (t) => {
  const box = containedBox(t);
  put(box, { 'large.bin': Buffer.alloc(400 * 1024 * 1024, 5) });
  const from = performance.now();
  assert.throws(() => take(box, 'x', { ms: 40, limits: { ...LIMITS, big: Infinity } }), (error) => error.clock);
  assert.ok(performance.now() - from < 150, `${performance.now() - from} ms`);
  assert.deepEqual(readdirSync(join(box.home, 'undo', readdirSync(join(box.home, 'undo'))[0])).filter((name) => /^(?:new|taking)-/.test(name)), []);
});

test('the store stays within its limit while a file changes before every command', (t) => {
  const box = containedBox(t), limits = { ...LIMITS, store: 1_000_000 }, store = () => join(box.home, 'undo', readdirSync(join(box.home, 'undo'))[0]);
  const weigh = (dir) => readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) => sum + (entry.isDirectory() ? weigh(join(dir, entry.name)) : statSync(join(dir, entry.name)).size), 0);
  let last;
  for (let i = 1; i < 9; i += 1) {
    put(box, { 'render.mov': Buffer.alloc(400_000, i), 'a.txt': String(i) });
    warm([box.workspace], { home: box.home, env: box.env, limits });
    last = take(box, `n${i}`, { limits });
    assert.ok(weigh(join(store(), 'objects')) <= limits.store, `after ${i}: ${weigh(join(store(), 'objects'))}`);
  }
  // A hook that finds no room says so; it does not go over the limit.
  put(box, { 'more.bin': Buffer.alloc(700, 9) });
  writeFileSync(join(store(), 'size'), String(limits.store - 100));
  assert.throws(() => take(box, 'x', { limits }), (error) => error.late && /자리가 찼다/.test(error.message));
  rmSync(join(box.workspace, 'more.bin'));
  put(box, { 'render.mov': 'broken' });
  back(box, last.id);
  assert.equal(readFileSync(join(box.workspace, 'render.mov'))[0], 8);
});

test('nothing is cleared away while somebody takes a picture, and nobody takes one meanwhile', (t) => {
  const box = containedBox(t);
  put(box, { 'a.txt': 'A' });
  take(box);
  const store = join(box.home, 'undo', readdirSync(join(box.home, 'undo'))[0]), other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  t.after(() => other.kill());
  writeFileSync(join(store, `sweeping-${other.pid}`), '');
  put(box, { 'a.txt': 'B' });
  assert.throws(() => take(box, 'x', { ms: 100 }), (error) => error.late && /치우는 중/.test(error.message));
  rmSync(join(store, `sweeping-${other.pid}`));
  // One whose process is gone says nothing any more.
  writeFileSync(join(store, 'sweeping-999999'), '');
  take(box);
});

test('the newest picture that differs from now comes first, and those that do not are not listed', (t) => {
  const box = containedBox(t);
  put(box, { 'a.txt': '1' });
  take(box, 'the first');
  put(box, { 'a.txt': '2' });
  const { id } = take(box, 'the one that did it');
  put(box, { 'a.txt': '3' });
  take(box, 'a look afterwards');
  const shown = undoCommand(ctx(box));
  assert.ok(shown.startsWith(`${id} `), shown);
  assert.match(shown, /the first/);
  assert.doesNotMatch(shown, /a look afterwards/);
  put(box, { 'a.txt': '1' });
  assert.match(undoCommand(ctx(box)), /^\S+ .*a look afterwards/);
});

test('with nothing to go back to it is said so, and nothing is offered', (t) => {
  const box = containedBox(t);
  put(box, { 'a.txt': '1' });
  take(box);
  const shown = undoCommand(ctx(box));
  assert.match(shown, /되돌릴 것이 없다/);
  assert.doesNotMatch(shown, /--yes/);
});

test('a call from inside the sandbox is led outside once, with the one line to run', (t) => {
  const box = containedBox(t), cli = `node "${join(ROOT, 'bin', 'lazyel')}" undo`;
  const call = (line, more, n = 1) => handle('PreToolUse', { ...box.input, conversationId: `5b0c1f7e-0000-4000-8000-00000000000${n}`, lastUserInput: '/lz undo', toolCall: { name: 'run_command', args: { CommandLine: line, Cwd: box.workspace, ...more } } }, box.env);
  const led = call(cli, { BypassSandbox: false });
  assert.equal(led.decision, 'deny');
  assert.ok(led.reason.includes('BypassSandbox: true') && led.reason.includes(cli), led.reason);
  // A host that has no such way is not asked twice, and the right call is never held up.
  assert.equal(call(cli, { BypassSandbox: false }).decision, 'allow');
  assert.equal(call(cli, { BypassSandbox: true }, 2).decision, 'allow');
  box.configure({ sandbox: 'off' });
  assert.equal(call(cli, {}, 3).decision, 'allow');
});

test('without a sandbox the line a person typed goes back at once', (t) => {
  const box = containedBox(t, { settings: null, mode: 'checked' }), marks = join(box.home, 'outside-sandbox');
  put(box, { 'a.txt': 'A' });
  const { id } = take(box), words = `undo ${id} --yes`, line = `node "${join(ROOT, 'bin', 'lazyel')}" ${words}`;
  let n = 0;
  const call = (c, more) => { const conversationId = `5b0c1f7e-0000-4000-8000-00000000001${c}`; return handle('PreToolUse', { ...box.input, conversationId, rootConversationId: conversationId, lastUserInput: `/lz ${words}`, toolCall: { name: 'run_command', args: { CommandLine: line, Cwd: box.workspace, ...more } } }, box.env); };
  // Nobody knows: led outside, in words that say to go on.
  const led = call(n += 1);
  assert.equal(led.decision, 'deny');
  assert.match(led.reason, /거절이 아니다.*BypassSandbox: true로 한 번 더 부른다/);
  assert.equal(call(n, { BypassSandbox: true }).decision, 'allow');
  // Turbo.
  box.host({ toolPermission: 'always-proceed' });
  assert.equal(call(n += 1).decision, 'allow');
  // The host says nothing, and another conversation was seen outside today. Should this one be inside after all, the approval is still there for the call outside.
  box.host(null);
  mkdirSync(marks, { recursive: true });
  const mark = join(marks, 'a'.repeat(64));
  writeFileSync(mark, '');
  assert.equal(call(n += 1).decision, 'allow');
  assert.equal(call(n, { BypassSandbox: true }).decision, 'allow');
  assert.equal(call(n, { BypassSandbox: true }).decision, 'force_ask', 'one approval, once');
  const old = (Date.now() - 2 * 24 * 60 * 60_000) / 1000;
  utimesSync(mark, old, old);
  assert.equal(call(n += 1).decision, 'deny', 'long ago');
  // A sandbox that is known to be on hides the pictures whatever was seen elsewhere.
  box.host({ enableTerminalSandbox: true });
  writeFileSync(mark, '');
  utimesSync(mark, new Date(), new Date());
  assert.equal(call(n += 1).decision, 'deny');
  assert.throws(() => undoCommand({ ...ctx(box), home: join(box.temp, 'nothing') }, id), /격리 안에서는 보이지 않으니.*BypassSandbox: true/);
});

test('pictures taken with other folders open beside this one are all listed', (t) => {
  const box = containedBox(t), other = join(box.user, 'other');
  mkdirSync(other);
  put(box, { 'a.txt': 'first' });
  const first = take(box, 'with one folder');
  put(box, { 'a.txt': 'second' });
  takePicture({ ...box.input, workspacePaths: [box.workspace, other] }, 'with two folders', { home: box.home, env: box.env, ms: 60_000 });
  put(box, { 'a.txt': 'third' });
  assert.match(undoCommand(ctx(box)), /with two folders[\s\S]*그 전에 찍은 것:[\s\S]*with one folder/);
  back(box, first.id);
  assert.equal(readFileSync(join(box.workspace, 'a.txt'), 'utf8'), 'first');
});

test('a tool folder that Git holds is in the picture, and one that is left out is always named', (t) => {
  const box = containedBox(t);
  put(box, { 'package.json': '{}', 'node_modules/mine/index.js': 'patched by hand', 'sub/package.json': '{}', 'sub/node_modules/x.js': 'x', '.gitignore': 'sub/node_modules\n' });
  git(box, 'init', '-q'); git(box, 'add', '-A'); git(box, 'commit', '-qm', 'x');
  const { id } = take(box);
  put(box, { 'node_modules/mine/index.js': 'broken', 'sub/node_modules/x.js': 'broken' });
  const { shown, told } = back(box, id);
  assert.equal(readFileSync(join(box.workspace, 'node_modules/mine/index.js'), 'utf8'), 'patched by hand');
  for (const text of [shown, told]) assert.match(text, /그때와 다를 수 있다: "sub\/node_modules"/);
  // Nothing else is different, and still it is not called the same.
  assert.match(undoCommand(ctx(box), id), /그때와 다를 수 있다: "sub\/node_modules"/);
});

test('in a folder of a larger repository it is said that the history stays', (t) => {
  const box = containedBox(t), sub = join(box.workspace, 'sub'), inside = { ...box, workspace: sub };
  put(box, { 'sub/a.txt': 'A' });
  git(box, 'init', '-q'); git(box, 'add', '-A'); git(box, 'commit', '-qm', 'x');
  const input = { ...box.input, cwd: sub, workspacePaths: [sub] }, { id } = takePicture(input, 'x', { home: box.home, env: box.env, ms: 60_000 });
  put(box, { 'sub/a.txt': 'B' });
  git(box, 'commit', '-qam', 'y');
  const { shown, told } = back(inside, id);
  for (const text of [shown, told]) assert.match(text, /Git 기록은 이 폴더 밖.*그대로 남는다/);
  const line = `undo ${id} --yes`, ask = (given, cwd) => handle('PreToolUse', { ...given, lastUserInput: `/lz ${line}`, toolCall: { name: 'run_command', args: { CommandLine: `node "${join(ROOT, 'bin', 'lazyel')}" ${line}`, Cwd: cwd, BypassSandbox: true } } }, box.env).reason;
  assert.match(ask(input, sub), /Git 기록은 이 폴더 밖에 있어 그대로 둔다/);
  assert.match(ask(box.input, box.workspace), /Git 상태는 그때로 돌린다/);
});

test('a submodule does not bring ignored folders into the picture', (t) => {
  const box = containedBox(t), library = { workspace: join(box.user, 'library') };
  put(library, { f: 'f' });
  git(library, 'init', '-q'); git(library, 'add', '-A'); git(library, 'commit', '-qm', 'x');
  put(box, { '.gitignore': 'dist\n', 'a.txt': 'A', 'package.json': '{}', ...built('dist') });
  git(box, 'init', '-q'); git(box, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', library.workspace, 'mod');
  put(box, { 'mod/dist/y': 'not ignored there' });
  assert.deepEqual(take(box).roots[0].left, ['dist']);
});

test('the mode of the project folder itself goes back too', { skip: win }, (t) => {
  const box = containedBox(t);
  put(box, { 'a.txt': 'A' });
  chmodSync(box.workspace, 0o755);
  const { id } = take(box);
  chmodSync(box.workspace, 0o711);
  back(box, id);
  assert.equal(statSync(box.workspace).mode & 0o777, 0o755);
});

test('a read-only folder is opened for the work and closed again', { skip: (win || process.getuid?.() === 0) && 'modes do not hold here' }, (t) => {
  const box = containedBox(t);
  put(box, { 'locked/a.txt': 'a', 'locked/b.txt': 'b' });
  const locked = join(box.workspace, 'locked');
  chmodSync(locked, 0o555);
  const before = everything(box.workspace), { id } = take(box);
  chmodSync(locked, 0o755); unlinkSync(join(locked, 'a.txt')); chmodSync(locked, 0o555);
  back(box, id);
  assert.deepEqual(everything(box.workspace), before);
  chmodSync(locked, 0o755);
});

test('what cannot be kept is said and not half kept', (t) => {
  const box = containedBox(t), refused = (why, more) => assert.throws(() => take(box, 'x', more), (error) => error instanceof CannotKeep && why.test(error.message));
  put(box, { 'a.txt': 'a', 'b.txt': 'b', 'c.txt': 'c' });
  refused(/파일이 2개를 넘는다/, { limits: { ...LIMITS, files: 2 } });
  refused(/크기가 0\.0GB를 넘는다/, { limits: { ...LIMITS, bytes: 2 } });
  refused(/디스크에 남은 자리가 적다/, { limits: { ...LIMITS, free: Number.MAX_SAFE_INTEGER } });
  assert.throws(() => take(box, 'x', { ms: -1 }), (error) => error.late);
  put(box, { 'part/.git': `gitdir: ${join(box.user, 'elsewhere')}\n` });
  refused(/Git 기록이 프로젝트 밖에 있다/);
  rmSync(join(box.workspace, 'part'), { recursive: true });
  if (!win) { spawnSync('mkfifo', [join(box.workspace, 'pipe')]); refused(/파일도 폴더도 아닌 것/); }
  assert.throws(() => undoCommand(ctx(box)), /찍어 둔 것이 없다/);
});

test('going back needs the list a person saw and the line that person typed', (t) => {
  const box = containedBox(t);
  put(box, { 'a.txt': 'a' });
  const { id } = take(box), approved = ctx(box, `undo ${id} --yes`);
  put(box, { 'a.txt': 'b' });
  assert.throws(() => undoCommand(ctx(box), id, { yes: true }), /사람 확인 필요/);
  assert.throws(() => undoCommand(approved, id, { yes: true }), /다시 본다/);
  undoCommand(ctx(box), id);
  put(box, { 'mine.txt': 'written after the list' });
  assert.throws(() => undoCommand(approved, id, { yes: true }), /다시 본다/);
  assert.ok(existsSync(join(box.workspace, 'mine.txt')));
  const cli = `node "${join(ROOT, 'bin', 'lazyel')}"`, call = (lastUserInput, line) => handle('PreToolUse', { ...box.input, lastUserInput, toolCall: { name: 'run_command', args: { CommandLine: line, Cwd: box.workspace } } }, box.env).decision;
  assert.equal(call('되돌려 줘', `${cli} undo ${id} --yes`), 'deny');
  assert.equal(call(`/lz undo ${id} --yes`, `${cli} undo ${id} --yes; ls`), 'deny');
  assert.equal(call(`/lz undo ${id} --yes`, `${cli} undo ${id} --yes`), 'force_ask');
});

test('the line a person just typed is the approval, once, and nothing else is', (t) => {
  const box = containedBox(t), root = box.input.conversationId, cli = `node "${join(ROOT, 'bin', 'lazyel')}"`;
  const ids = ['20270101-000000-aaaa', '20270101-000000-bbbb'], yes = (kind, id, more = '') => `${kind} ${id}${more} --yes`;
  const call = (said, line, more = {}) => handle('PreToolUse', { ...box.input, rootConversationId: root, lastUserInput: said, ...more, toolCall: { name: 'run_command', args: { CommandLine: line, Cwd: box.workspace, BypassSandbox: true } } }, box.env).decision;
  for (const [n, command] of [yes('undo', ids[0]), yes('rollback', ids[0]), yes('rollback', ids[0], ' --undo')].entries()) {
    // Not typed, typed for another, typed with something around it, or run with something beside it.
    for (const said of ['되돌려 줘', `/lz ${command.replace('aaaa', 'bbbb')}`, `/lz ${command} 해도 될까?`, `/lz ${command.replace(' --yes', '')}`, '']) assert.equal(call(said, `${cli} ${command}`), 'deny', said);
    assert.equal(call(`/lz ${command}`, `${cli} ${command}; ls`), 'deny');
    // A model may have written the words of a conversation it started, and an older host does not say whose it is.
    for (const rootConversationId of ['somebody-else', undefined]) assert.equal(call(`/lz ${command}`, `${cli} ${command}`, { rootConversationId }), 'force_ask');
    assert.equal(call(`/lz ${command}`, `${cli} ${command}`), 'allow', `${n}`);
    assert.equal(call(`/lz ${command}`, `${cli} ${command}`), 'force_ask', 'once');
  }
  assert.equal(call(`/lz ${yes('undo', ids[1])}`, `${cli} ${yes('undo', ids[1])}`), 'allow', 'another one is another approval');
});

test('a part of a picture that went bad stops the whole before anything is touched', (t) => {
  const box = containedBox(t);
  put(box, { 'a.txt': 'first', 'b.txt': 'second' });
  const { id } = take(box);
  const [store] = readdirSync(join(box.home, 'undo')), objects = join(box.home, 'undo', store, 'objects');
  for (const head of readdirSync(objects)) for (const rest of readdirSync(join(objects, head))) if (readFileSync(join(objects, head, rest), 'utf8') === 'second') writeFileSync(join(objects, head, rest), 'sec');
  rmSync(join(box.workspace, 'a.txt')); rmSync(join(box.workspace, 'b.txt'));
  assert.throws(() => back(box, id), /상했다\. 아무것도 바꾸지 않았다/);
  assert.ok(!existsSync(join(box.workspace, 'a.txt')));
});

test('the same state twice is one picture, and old ones go with what only they held', (t) => {
  const box = containedBox(t), shots = () => readdirSync(join(store(), 'shots')), store = () => join(box.home, 'undo', readdirSync(join(box.home, 'undo'))[0]);
  const objects = () => readdirSync(join(store(), 'objects')).flatMap((head) => readdirSync(join(store(), 'objects', head)).map((rest) => join(store(), 'objects', head, rest)));
  put(box, { 'a.txt': '1' });
  take(box); take(box);
  assert.equal(shots().length, 1);
  for (let i = 2; i < 6; i += 1) { put(box, { 'a.txt': String(i) }); take(box); }
  const kept = objects().length, old = new Date(Date.now() - 2 * 60 * 60_000);
  for (const file of objects()) utimesSync(file, old, old);
  sweep(store(), { ...LIMITS, shots: 2 });
  assert.equal(shots().length, 2);
  assert.ok(objects().length < kept);
  put(box, { 'a.txt': 'gone' });
  back(box, shots().map((name) => JSON.parse(readFileSync(join(store(), 'shots', name)))).sort((a, b) => b.at - a.at)[0].id);
  assert.equal(readFileSync(join(box.workspace, 'a.txt'), 'utf8'), '5');
  sweep(store(), LIMITS, Date.now() + 8 * 24 * 60 * 60_000);
  assert.equal(shots().length, 0);
});

test('a picture begun in the background is quick to finish', (t) => {
  const box = containedBox(t);
  put(box, Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`d${i % 10}/f${i}.txt`, `${i}`])));
  const old = new Date(Date.now() - 60_000);
  assert.equal(warm([box.workspace], { home: box.home, env: box.env }), true);
  assert.equal(take(box).files, 300);
  renameSync(join(box.workspace, 'd0'), join(box.workspace, 'e0'));
  utimesSync(join(box.workspace, 'e0/f0.txt'), old, old);
  assert.equal(take(box).files, 300);
});
