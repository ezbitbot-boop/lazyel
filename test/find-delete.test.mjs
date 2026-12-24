// `find … -delete` and `find … -exec rm`: what the expression picks on the disk is looked at like any other
// delete. An expression that is not read, and what a tool makes again, bring no question.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { sandbox, worked } from '../fixtures/kit.mjs';
import { findFiles } from '../lib/find-files.mjs';
import { assessCommand } from '../lib/guards/destructive.mjs';
import { existsAs, leadsTo, namesIn } from '../lib/places.mjs';
import { unsaved } from '../lib/unsaved.mjs';

function place(t, { git = true } = {}) {
  const ws = realpathSync.native(sandbox(t).workspace);
  const put = (path, text = 'x\n') => { mkdirSync(dirname(join(ws, path)), { recursive: true }); writeFileSync(join(ws, path), text); };
  const run = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: ws, stdio: 'pipe' });
  if (git) run('init', '-q');
  const judge = (line, since = Infinity) => assessCommand(line, { cwd: ws, workspaces: [ws], exists: existsAs, list: namesIn, real: leadsTo, unsaved: (targets) => unsaved(targets, { workspace: ws, since, budget: 30_000 }) });
  return { ws, put, run, judge };
}

test('a file only this folder has is asked about when find would take it, and not when it would not', (t) => {
  const c = place(t);
  for (const path of ['src/a.js', 'src/b.test.js', 'docs/a.md']) c.put(path);
  c.put('.gitignore', '*.tmp\n__snap__/\n');
  c.run('add', '-A');
  c.run('commit', '-qm', 'x');
  c.put('data/raw.csv');
  c.put('data/deep/old.csv');
  c.put('data/empty.txt', '');
  c.put('src/x.tmp');
  c.put('src/__pycache__/a.pyc');
  c.put('node_modules/m/raw.csv');
  c.put('logs/a.log');
  for (const line of ["find . -name '*.csv' -delete", 'find data -type f -delete', "find data -iname 'RAW.*' -exec rm {} \\;", "find . -name '*.csv' -exec rm -f {} +", 'find data -name deep -exec rm -rf {} +',
    "find . \\( -name '*.csv' -o -name '*.tmp' \\) -type f -delete", "find . -path './data/*' ! -name '*.txt' -type f -delete", "find data -maxdepth 1 -name '*.csv' -delete", 'D=data; find "$D" -name "*.csv" -delete',
    "find . -path ./node_modules -prune -o -name '*.csv' -exec rm {} +", "cd data && find . -name '*.csv' -delete", "sh -c \"find data -size -5k -name '*.csv' -delete\""]) {
    const got = c.judge(line);
    assert.deepEqual([got.decision, got.rule], ['ask', 'delete-unsaved'], `${line}: ${got.reason}`);
    assert.match(got.reason, /Git에 없는 파일/);
  }
  for (const line of ["find . -name '*.pyc' -delete", "find . -type d -name __pycache__ -exec rm -rf {} +", "find . -name '*.log' -mtime +7 -delete", "find src -name '*.test.js' -delete", "find . -name '*.tmp' -delete",
    'find node_modules -type f -delete', "find . -name '*.csv' -mtime +30 -delete", 'find data -type d -empty -delete', 'find data -empty -type f -delete', "find data -mindepth 3 -name '*.csv' -delete", "find . -name '*.none' -delete",
    "find . -name '*.csv' -print", "find data -type d -exec rm {} \\;", "find data -path '*/old.csv' -prune -o -name '*.md' -exec rm {} +", "find data -name '*.csv' -regex 'x' -delete", 'find -L data -name "*.md" -delete', "find data -name '*.csv' -ok rm {} \\;"]) {
    assert.equal(c.judge(line).decision, 'allow', line);
  }
  assert.equal(c.judge("find . -name '*.csv' -delete", Date.now() - 60_000).decision, 'allow', 'made in this conversation');
});

test('links are not followed, an unfinished search says what it found, and an unread expression says nothing', (t) => {
  const c = place(t, { git: false });
  for (let i = 0; i < 30; i += 1) c.put(`d/${i}/f.txt`);
  symlinkSync(join(c.ws, 'd'), join(c.ws, 'link'), 'junction');
  const find = (as, words, more = {}) => findFiles({ path: join(c.ws, as), as, words }, more)?.files.map((file) => relative(c.ws, file)) ?? null;
  assert.equal(find('d', ['-type', 'f', '-delete']).length, 30);
  assert.deepEqual(find('link', ['-type', 'f', '-delete']), []);
  // Nor is the folder named itself, unless the name ends in `/`.
  c.put('linkless/a.txt');
  assert.equal(c.judge('find link -type f -delete').decision, 'allow');
  assert.equal(c.judge('find link/ -type f -delete').decision, 'ask');
  for (const line of ['cd link && find . -type f -delete', 'cd link && find ./ -type f -delete']) assert.equal(c.judge(line).decision, 'ask', line);
  let turns = 0;
  assert.ok(find('d', ['-type', 'f', '-delete'], { late: () => (turns += 1) > 10 }).length < 30);
  for (const words of [['-perm', '777', '-delete'], ['(', '-name', 'x', '-delete'], ['-name'], [')', '-delete'], ['-mtime', '+1h', '-delete']]) assert.equal(find('d', words), null, words.join(' '));
  c.put(`d/${'a'.repeat(200)}.한글`);
  for (const [glob, count] of [['*a*a*a*a*a*a*a*a*a*b', 0], ['*.한?', 1], ['*.[!x]글', 1], ['f.[a-t]xt', 30], ['F.TXT', 0], ['f\\.txt', 30]]) assert.equal(find('d', ['-name', glob, '-delete']).length, count, glob);
  assert.equal(find('d', ['-iname', 'F.T*', '-delete']).length, 30);
  utimesSync(join(c.ws, 'd/1/f.txt'), new Date(), new Date(Date.now() - 9 * 86_400_000));
  assert.deepEqual(find('d', ['-mtime', '+7', '-delete']), [join('d', '1', 'f.txt')]);
});

test('many files held against many folders are judged within the time given', (t) => {
  const c = place(t), dirs = Array.from({ length: 3000 }, (_, i) => join(c.ws, `m/${i}`));
  for (const dir of dirs) mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 12_000; i += 1) writeFileSync(join(dirs.at(-1), `${i}`), '');
  const began = worked();
  // All of it is new, so none of it is an answer before the last.
  const got = unsaved(dirs.map((path) => ({ path, pattern: null, recursive: true })), { workspace: c.ws, since: 1, budget: 900 });
  assert.ok(got === null || /제때/.test(got.why), got?.why);
  assert.ok(worked() - began < 1300, `${worked() - began}ms`);
});
