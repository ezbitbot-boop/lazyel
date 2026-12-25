// Writing over a file by `cp`, `mv`, Copy-Item or Move-Item, or by a command that reads the very file it
// writes: asked about only where what was in the file is nowhere else and nobody made it in this conversation.
import assert from 'node:assert/strict';
import childProcess, { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { sandbox, unhurried, worked } from '../fixtures/kit.mjs';
import { assessCommand } from '../lib/guards/destructive.mjs';
import { handle } from '../lib/hooks.mjs';
import { overwritten } from '../lib/overwritten.mjs';

const ID = 'ca98b432-642b-4fc3-a07b-04d594764e2a';
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function place(t, { git = true, id = ID } = {}) {
  const box = sandbox(t), ws = realpathSync.native(box.workspace);
  const put = (path, text = `${path}\n`) => { mkdirSync(dirname(join(ws, path)), { recursive: true }); writeFileSync(join(ws, path), text); };
  const run = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: ws, stdio: 'pipe' });
  if (git) run('init', '-q');
  const start = () => { wait(20); mkdirSync(join(box.dir, '.gemini', 'antigravity-cli', 'brain', ID), { recursive: true }); wait(20); };
  const env = { HOME: box.dir, USERPROFILE: box.dir, LAZYEL_HOME: box.home };
  const ask = (CommandLine) => handle('PreToolUse', { cwd: ws, workspacePaths: [ws], conversationId: id, toolCall: { name: 'run_command', args: { CommandLine, Cwd: ws } } }, env);
  return { put, run, start, ask, ws };
}

function project(t, more) {
  const c = place(t, more);
  c.put('.gitignore', '.env\nlocal/\n');
  for (const path of ['src/a.js', 'src/b.js', 'package.json', 'template.csv']) c.put(path);
  c.run('add', '-A');
  c.run('commit', '-qm', 'x');
  c.put('src/b.js', 'changed by a person\n');
  for (const path of ['data/raw.csv', 'data/other.csv', 'data/same.csv', 'data/kept.csv', 'data/kept.csv.old', 'data/raw.csv.bak', '.env', '.env.example', 'local/x.json', 'dist/app.js', 'public/app.js', 'in/raw.csv', 'app/[id].tsx', 'raw.csv', 'notes.md']) c.put(path);
  c.put('data/same.csv', 'template.csv\n');
  c.put('data/kept.csv.old', 'data/kept.csv\n');
  c.put('data/empty.csv', '');
  c.start();
  c.put('new.csv');
  c.put('made.csv');
  unhurried(t);
  return c;
}

test('one old file over another that is nowhere else is asked about', (t) => {
  const c = project(t);
  for (const [line, why] of [['cp template.csv data/raw.csv', 'Git에 없는 파일'], ['mv data/other.csv data/raw.csv', 'Git에 없는 파일'], ['cp -f in/raw.csv data/', 'Git에 없는 파일'], ['cp -t data in/raw.csv', 'Git에 없는 파일'],
    ['cp src/a.js src/b.js', '커밋하지 않은 변경'], ['mkdir -p data && cp template.csv data/raw.csv', 'Git에 없는 파일'], ['cd data && mv other.csv raw.csv', 'Git에 없는 파일'], ['sh -c "cp template.csv data/raw.csv"', 'Git에 없는 파일'],
    ['Copy-Item template.csv data/raw.csv', 'Git에 없는 파일'], ['Copy-Item -Path template.csv -Destination data/raw.csv -Force', 'Git에 없는 파일'], ['Move-Item -Force template.csv data/raw.csv', 'Git에 없는 파일'],
    ['cp template.csv "app/[id].tsx"', 'Git에 없는 파일'],
    ['sort data/raw.csv > data/raw.csv', 'Git에 없는 파일'], ['grep -v x notes.md > notes.md', 'Git에 없는 파일'], ['grep -f notes.md package.json > notes.md', 'Git에 없는 파일'], ['cp -u in/raw.csv data/raw.csv', 'Git에 없는 파일'], ['cp --update=all src/a.js data/raw.csv', 'Git에 없는 파일'], ['cat src/b.js | grep -v x > src/b.js', '커밋하지 않은 변경'], ['tr a b < data/raw.csv > ./data/raw.csv', 'Git에 없는 파일']]) {
    const got = c.ask(line);
    assert.equal(got.decision, 'force_ask', line);
    assert.ok(got.reason.includes(why) && got.reason.includes('덮어'), `${line}: ${got.reason}`);
  }
});

test('what is written over in ordinary work is not', (t) => {
  const c = project(t);
  for (const line of [
    // Git has it, or it holds the same, or it is made again, kept out of Git, empty, or a backup.
    'cp template.csv src/a.js', 'cp template.csv data/same.csv', 'cp template.csv dist/app.js', 'cp dist/app.js public/app.js', 'cp .env.example .env', 'cp template.csv local/x.json', 'cp template.csv data/empty.csv',
    'cp data/raw.csv data/raw.csv.bak', 'cp template.csv data/kept.csv', 'cp template.csv data/none.csv',
    // Made in this conversation, on either side.
    'cp new.csv data/raw.csv', 'mv new.csv src/b.js', 'cp template.csv made.csv', 'cp none.csv data/raw.csv',
    // The line saves it, tests for it or makes the source first.
    'cp data/raw.csv data/raw.csv.2 && cp template.csv data/raw.csv', 'mv data/raw.csv x.csv && mv template.csv data/raw.csv', '[ -f data/raw.csv ] || cp template.csv data/raw.csv', 'if [ ! -f data/raw.csv ]; then cp template.csv data/raw.csv; fi',
    'npm run gen && mv template.csv data/raw.csv', 'sort data/raw.csv > template.csv && mv template.csv data/raw.csv', 'git stash && cp src/a.js src/b.js',
    // Nothing is replaced, or a copy of it is kept.
    'cp -n template.csv data/raw.csv', 'mv -i template.csv data/raw.csv', 'cp -b template.csv data/raw.csv', 'Move-Item template.csv data/raw.csv', 'Copy-Item template.csv data/raw.csv -WhatIf',
    // Program output: not told apart from a result made again.
    'node gen.js > data/raw.csv', 'echo x > data/raw.csv', 'echo x >> data/raw.csv', 'sort data/raw.csv > data/other.csv', 'sort data/raw.csv -o data/raw.csv', 'Get-Date | Out-File data/raw.csv', 'Set-Content data/raw.csv x', 'sort src/a.js > src/a.js', 'cat data/raw.csv >> data/raw.csv',
    // An older file does not take the place under `-u`, and a word searched for is not a file read.
    'cp -u src/a.js data/raw.csv', 'mv --update src/a.js data/raw.csv', 'cp --update=older src/a.js data/raw.csv', 'grep raw.csv package.json > raw.csv', 'grep -e notes.md package.json > notes.md', 'rg -n "notes.md" src > notes.md', 'tr notes.md x < package.json > notes.md',
    'cp -r in/. data/', 'cp in/*.csv data/', 'echo "cp template.csv data/raw.csv"', 'git commit -m "cp template.csv data/raw.csv"',
  ]) assert.equal(c.ask(line).decision, 'allow', `${line}: ${c.ask(line).reason}`);
});

test('where only Git is too slow to answer, a person is asked and told so; where it fails at once, nothing is said', (t) => {
  const c = project(t), now = Date.now();
  // What a call of Git takes, on a clock of its own: the one `project` stopped, which it puts back.
  let passed = 0, takes = 1000;
  Date.now.mock.mockImplementation(() => now + passed);
  childProcess.spawnSync = () => { passed += takes; return { status: takes ? null : 128, stdout: '' }; };
  syncBuiltinESMExports();
  for (const line of ['cp template.csv data/raw.csv', 'mv data/other.csv data/raw.csv', 'sort data/raw.csv > data/raw.csv']) {
    const got = c.ask(line);
    assert.equal(got.decision, 'ask', line);
    assert.match(got.reason, /확인하지 못했다 \(Git 응답 늦음\)/, line);
  }
  // The same content, made again, a backup, or of this conversation: Git is not needed to let these go.
  for (const line of ['cp template.csv data/same.csv', 'cp template.csv dist/app.js', 'cp template.csv made.csv', 'cp new.csv data/raw.csv', 'cp data/raw.csv data/raw.csv.bak', 'cp template.csv data/none.csv']) assert.equal(c.ask(line).decision, 'allow', line);
  takes = 0;
  assert.equal(c.ask('cp template.csv data/raw.csv').decision, 'allow');
});

test('without Git an old file is the only copy; without a known start of the conversation nothing is said', (t) => {
  const c = place(t, { git: false });
  rmSync(join(c.ws, '.git'), { recursive: true, force: true });
  c.put('a.csv');
  c.put('b.csv');
  c.start();
  unhurried(t);
  assert.equal(c.ask('cp a.csv b.csv').decision, 'force_ask');
  const unknown = place(t, { id: '00000000-0000-4000-8000-000000000000' });
  unknown.put('a.csv');
  unknown.put('b.csv');
  assert.equal(unknown.ask('cp a.csv b.csv').decision, 'allow');
});

test('Windows: the paths a question is asked about, in each shell', () => {
  const asked = (line) => {
    const seen = new Set();
    assessCommand(line, { cwd: 'C:\\w\\p', workspaces: ['C:\\w\\p'], home: 'C:\\Users\\me', temp: 'C:\\t', platform: 'win32', unsaved: (targets) => { for (const { over, path, by } of targets) if (over) seen.add(`${by.join('+')} > ${path}`); return null; } });
    return [...seen];
  };
  for (const line of ['copy new\\a.csv data\\raw.csv', 'copy /Y new\\a.csv data\\raw.csv', 'move /y new\\a.csv data\\raw.csv', 'Copy-Item .\\new\\a.csv .\\Data\\raw.csv', 'Copy-Item -LiteralPath new\\a.csv -Destination data\\raw.csv -ErrorAction Stop',
    'Move-Item new\\a.csv data\\raw.csv -Force', 'cmd /c copy new\\a.csv data\\raw.csv']) assert.ok(asked(line).includes('c:\\w\\p\\new\\a.csv > c:\\w\\p\\data\\raw.csv'), `${line}: ${asked(line)}`);
  for (const line of ['move new\\a.csv data\\raw.csv', 'copy /-Y new\\a.csv data\\raw.csv', 'copy a.csv+b.csv c.csv', 'xcopy /s new data']) assert.deepEqual(asked(line), [], line);
});

test('looking for a copy of the file stops when the time is up', (t) => {
  const c = place(t, { git: false });
  // Sparse files: 8 MB to read, next to nothing on the disk.
  for (const name of ['part', ...Array.from({ length: 400 }, (_, i) => `part${i}`)]) { c.put(`frames/${name}`, name); truncateSync(join(c.ws, 'frames', name), 8 * 1024 * 1024); }
  c.put('src.bin');
  wait(20);
  const began = Date.now(), start = worked();
  assert.equal(overwritten([{ path: join(c.ws, 'frames/part'), by: [join(c.ws, 'src.bin')] }], { workspace: c.ws, since: began, budget: 100 }), null);
  // Given up when the time was up, not passed over at once as a file of the conversation.
  assert.ok(Date.now() - began >= 100, `${Date.now() - began}ms`);
  assert.ok(worked() - start < 700, `${worked() - start}ms`);
});
