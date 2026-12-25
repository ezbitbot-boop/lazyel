// A delete inside the workspace stays routine unless it takes the only copy of something: a file Git
// does not have, a change not committed, original material where there is no Git. A publication is asked about.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../fixtures/kit.mjs';
import { unsaved } from '../lib/unsaved.mjs';
import { assessCommand } from '../lib/guards/destructive.mjs';
import { handle } from '../lib/hooks.mjs';
import { existsAs, leadsTo, namesIn } from '../lib/places.mjs';

const ID = 'ca98b432-642b-4fc3-a07b-04d594764e2a';
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function place(t, { git = true } = {}) {
  const box = sandbox(t), ws = box.workspace;
  const put = (path, text = 'x\n') => { mkdirSync(join(ws, path, '..'), { recursive: true }); writeFileSync(join(ws, path), text); };
  const run = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: ws, stdio: 'pipe' });
  if (git) {
    rmSync(join(ws, '.git'), { recursive: true, force: true });
    run('init', '-q');
    put('.gitignore', '.env\nignored/\n');
    for (const f of ['src/a.js', 'src/b.js', 'docs/c.md']) put(f);
    run('add', '-A');
    run('commit', '-qm', 'x');
  }
  const brain = join(box.dir, '.gemini', 'antigravity-cli', 'brain', ID);
  const start = () => { wait(20); mkdirSync(brain, { recursive: true }); wait(20); };
  // What the guard finds, given all the time it needs: how fast this machine is just now is not the matter here.
  const ask = (CommandLine) => assessCommand(CommandLine, { cwd: ws, workspaces: [ws], home: box.dir, exists: existsAs, real: leadsTo, list: namesIn,
    unsaved: (targets) => unsaved(targets, { workspace: ws, since: existsSync(brain) ? statSync(brain).birthtimeMs : Infinity, budget: 60_000 }) });
  // The same through the hook, which gives Git under a second and asks where that is not enough: on a busy
  // machine that is the right answer as well. `why`: the reason it asks for, or null where it lets the line go.
  const env = { HOME: box.dir, USERPROFILE: box.dir, LAZYEL_HOME: box.home };
  const hooked = (CommandLine, why) => {
    const got = handle('PreToolUse', { cwd: ws, workspacePaths: [ws], conversationId: ID, toolCall: { name: 'run_command', args: { CommandLine, Cwd: ws } } }, env);
    if (/ask$/.test(got.decision) && got.reason.includes('제때 확인하지 못함')) return;
    assert.equal(got.decision, why ? 'force_ask' : 'allow', CommandLine);
    if (why) assert.match(got.reason, why);
  };
  return { put, run, start, ask, hooked, ws, box };
}

test('in a repository: what Git has goes without a question, the only copy of a file does not', (t) => {
  const c = place(t);
  c.put('data/raw.csv');
  c.put('.env', 'K=1\n');
  c.put('ignored/x.bin');
  c.put('node_modules/m/i.js');
  c.put('dist/app.js');
  c.put('src/b.js', 'changed\n');
  utimesSync(join(c.ws, 'src/b.js'), new Date(), new Date(Date.now() + 5000));
  c.start();
  c.put('made/new.csv');
  for (const line of ['rm src/a.js', 'rm -rf docs', 'rm -rf node_modules dist', 'rm -rf ignored', 'rm -rf made', 'rm made/new.csv', 'rm none.txt', 'rm *.md']) assert.equal(c.ask(line).decision, 'allow', line);
  for (const [line, why] of [['rm -rf data', 'Git에 없는 파일'], ['rm data/raw.csv', 'Git에 없는 파일'], ['rm data/*.csv', 'Git에 없는 파일'], ['rm .env', 'Git에 없는 파일'],
    ['rm src/b.js', '커밋하지 않은 변경'], ['rm -rf src', '커밋하지 않은 변경'], ['sh -c "rm -rf data"', 'Git에 없는 파일']]) {
    const got = c.ask(line);
    assert.equal(got.decision, 'ask', line);
    assert.ok(got.reason.includes(why), `${line}: ${got.reason}`);
  }
  // The hook asks the same.
  c.hooked('rm src/a.js', null);
  c.hooked('rm data/raw.csv', /Git에 없는 파일/);
});

test('without Git: material that was there before the conversation is asked about, what it made is not', (t) => {
  const c = place(t, { git: false });
  rmSync(join(c.ws, '.git'), { recursive: true, force: true });
  c.put('output/report.docx');
  c.put('out/a.pdf');
  c.put('evidence2/chat.txt');
  c.put('build/x.js');
  c.start();
  c.put('work/out.csv');
  for (const line of ['rm -rf work', 'rm work/out.csv', 'rm -rf build']) assert.equal(c.ask(line).decision, 'allow', line);
  // `output` is where finished reports are kept as often as where a tool puts what it makes.
  for (const line of ['rm -rf output', 'rm output/report.docx', 'rm -rf out']) assert.equal(c.ask(line).decision, 'ask', line);
  for (const line of ['rm evidence2/chat.txt', 'rm -rf evidence2', 'unlink evidence2/chat.txt']) assert.equal(c.ask(line).decision, 'ask', line);
  // The hook asks the same.
  c.hooked('rm evidence2/chat.txt', /Git에 없는 파일/);
  c.hooked('rm -rf work', null);
});

test('a name in another case or another composition is the file on the disk, and a touched file is not a change', (t) => {
  const c = place(t);
  c.put('data/Raw.csv');
  c.put(`data/${'자료'.normalize('NFD')}.csv`);
  utimesSync(join(c.ws, 'src/a.js'), new Date(), new Date(Date.now() + 9000));
  c.start();
  assert.equal(c.ask('rm src/a.js').decision, 'allow', 'same bytes, newer time');
  assert.equal(c.ask('rm data/Raw.csv').decision, 'ask');
  assert.equal(c.ask(`rm data/${'자료'.normalize('NFD')}.csv`).decision, 'ask');
  // Where the disk takes the two for one file, the delete takes it too.
  assert.equal(c.ask('rm data/raw.csv').decision, existsSync(join(c.ws, 'data/raw.csv')) ? 'ask' : 'allow');
  const at = (pattern, platform) => unsaved([{ path: join(c.ws, 'data'), pattern, recursive: false }], { workspace: c.ws, platform })?.path;
  assert.equal(at('RAW.*', 'win32'), join(realpathSync.native(c.ws), 'data', 'Raw.csv'));
  assert.equal(at('RAW.*', 'linux'), undefined);
});

test('a name with brackets in it is a file as well as a pattern', (t) => {
  const c = place(t);
  c.put('app/[slug]/page.tsx');
  c.put('app/about/page.tsx');
  c.start();
  for (const line of ['rm "app/[slug]/page.tsx"', 'rm -rf "app/[slug]"', "rm -rf 'app/[slug]/'", 'rm app/about/page.tsx']) assert.equal(c.ask(line).decision, 'ask', line);
  c.run('add', '-A');
  c.run('commit', '-qm', 'app');
  assert.equal(c.ask('rm -rf "app/[slug]"').decision, 'allow');
});

test('a repository inside the folder: its own files and the commits nobody else has', (t) => {
  const c = place(t);
  const inner = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: join(c.ws, 'lib2/proj'), stdio: 'pipe' });
  c.put('lib2/proj/x.js');
  inner('init', '-q');
  inner('add', '-A');
  inner('commit', '-qm', 'x');
  c.start();
  for (const line of ['rm -rf lib2/proj', 'rm -rf lib2']) assert.match(c.ask(line).reason ?? '', /다른 곳에 없는 커밋/, line);
  inner('update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.equal(c.ask('rm -rf lib2').decision, 'allow', 'the commit is on a remote');
  c.put('lib2/proj/new.js');
  assert.equal(c.ask('rm -rf lib2').decision, 'allow', 'made in this conversation');
  c.put('lib2/proj/x.js', 'changed\n');
  assert.match(c.ask('rm -rf lib2').reason, /커밋하지 않은 변경/);
});

test('many files are one look at Git, no filter of the repository runs, and a Git that does not answer is said to be that', (t) => {
  const c = place(t), names = Array.from({ length: 300 }, (_, i) => `gen/f${i}.js`);
  for (const name of names) c.put(name);
  c.put('.gitattributes', '*.js filter=mark\n');
  c.run('add', '-A');
  c.run('commit', '-qm', 'gen');
  c.run('config', 'filter.mark.clean', `touch ${join(c.box.dir, 'ran')}; cat`);
  c.start();
  const targets = names.map((name) => ({ path: join(c.ws, name), pattern: null, recursive: false }));
  // Counted, not timed: how long Git takes is the machine's matter.
  const path = process.env.PATH, bin = join(c.box.dir, 'bin'), calls = join(c.box.dir, 'calls');
  if (process.platform !== 'win32') {
    const git = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    mkdirSync(bin);
    writeFileSync(join(bin, 'git'), `#!/bin/sh\necho x >> "${calls}"\nexec "${git}" "$@"\n`, { mode: 0o755 });
    t.after(() => { process.env.PATH = path; });
    process.env.PATH = `${bin}:${path}`;
  }
  assert.equal(c.ask(`rm ${names.join(' ')}`).decision, 'allow');
  process.env.PATH = path;
  if (process.platform !== 'win32') assert.ok(readFileSync(calls, 'utf8').length / 2 <= 4, readFileSync(calls, 'utf8'));
  utimesSync(join(c.ws, names[7]), new Date(), new Date());
  assert.equal(unsaved(targets, { workspace: c.ws, budget: 30_000 }), null);
  assert.equal(existsSync(join(c.box.dir, 'ran')), false);
  // The index cannot be read: that is said, not that the files are missing from Git.
  writeFileSync(join(c.ws, '.git/index'), 'broken');
  assert.match(unsaved(targets, { workspace: c.ws }).why, /확인하지 못함/);
  assert.match(unsaved(targets, { workspace: c.ws, budget: 0 }).why, /확인하지 못함/);
});

test('putting a version, a release or a repository before the public asks; a push, a dry run and a script do not', () => {
  const decide = (line) => { const { decision, rule } = assessCommand(line, { cwd: '/work/p' }); return decision === 'ask' ? rule : decision; };
  for (const line of ['npm publish', 'npm publish --access public', 'pnpm -r publish', 'yarn npm publish', 'npx changeset publish', 'cargo publish', 'twine upload dist/x.whl', 'gem push x.gem',
    'gh release create v1 --notes x', 'gh repo create me/x --public --source .', 'gh repo edit --visibility public', 'npm test && npm publish']) assert.equal(decide(line), 'publish', line);
  for (const line of ['git push origin main', 'npm publish --dry-run', 'cargo publish --dry-run', 'npm run publish', 'npm view publish', 'gh release create v1 --draft', 'gh release view v1', 'gh repo create me/x --private',
    'git commit -m "npm publish"', 'echo npm publish', 'gh pr create --title "npm publish"']) assert.equal(decide(line), 'allow', line);
});
