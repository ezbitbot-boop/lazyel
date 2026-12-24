// A delete inside the workspace stays routine unless it takes the only copy of something: a file Git
// does not have, a change not committed, original material where there is no Git. A publication is asked about.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../fixtures/kit.mjs';
import { assessCommand } from '../lib/guards/destructive.mjs';
import { handle } from '../lib/hooks.mjs';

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
  const start = () => { wait(20); mkdirSync(join(box.dir, '.gemini', 'antigravity-cli', 'brain', ID), { recursive: true }); wait(20); };
  const env = { HOME: box.dir, USERPROFILE: box.dir, LAZYEL_HOME: box.home };
  const ask = (CommandLine) => handle('PreToolUse', { cwd: ws, workspacePaths: [ws], conversationId: ID, toolCall: { name: 'run_command', args: { CommandLine, Cwd: ws } } }, env);
  return { put, run, start, ask, ws };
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
    ['rm src/b.js', '커밋하지 않은 변경'], ['rm -rf src', '커밋하지 않은 변경'], ["sh -c 'rm -rf data'", 'Git에 없는 파일']]) {
    const got = c.ask(line);
    assert.equal(got.decision, 'ask', line);
    assert.ok(got.reason.includes(why), `${line}: ${got.reason}`);
  }
});

test('without Git: material that was there before the conversation is asked about, what it made is not', (t) => {
  const c = place(t, { git: false });
  rmSync(join(c.ws, '.git'), { recursive: true, force: true });
  c.put('evidence2/chat.txt');
  c.put('build/x.js');
  c.start();
  c.put('work/out.csv');
  for (const line of ['rm -rf work', 'rm work/out.csv', 'rm -rf build']) assert.equal(c.ask(line).decision, 'allow', line);
  for (const line of ['rm evidence2/chat.txt', 'rm -rf evidence2', 'unlink evidence2/chat.txt']) assert.equal(c.ask(line).decision, 'ask', line);
});

test('putting a version, a release or a repository before the public asks; a push, a dry run and a script do not', () => {
  const decide = (line) => { const { decision, rule } = assessCommand(line, { cwd: '/work/p' }); return decision === 'ask' ? rule : decision; };
  for (const line of ['npm publish', 'npm publish --access public', 'pnpm -r publish', 'yarn npm publish', 'npx changeset publish', 'cargo publish', 'twine upload dist/x.whl', 'gem push x.gem',
    'gh release create v1 --notes x', 'gh repo create me/x --public --source .', 'gh repo edit --visibility public', 'npm test && npm publish']) assert.equal(decide(line), 'publish', line);
  for (const line of ['git push origin main', 'npm publish --dry-run', 'cargo publish --dry-run', 'npm run publish', 'npm view publish', 'gh release create v1 --draft', 'gh release view v1', 'gh repo create me/x --private',
    'git commit -m "npm publish"', 'echo npm publish', 'gh pr create --title "npm publish"']) assert.equal(decide(line), 'allow', line);
});
