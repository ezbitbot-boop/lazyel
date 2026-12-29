import { buildReport } from '../lib/report.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkExists } from '../lib/guards/exists.mjs';
import { execFileSync } from 'node:child_process';

test('word evidence excludes generated, ignored and untracked-only symbols', t => {
  const workspace = makeWorkspace(t);
  writeFileSync(join(workspace, '.gitignore'), 'local-*.js\n');
  for (const file of ['local-cache.js','package-lock.json','app.min.js','tmp.lock']) writeFileSync(join(workspace, file), 'NOT_SOURCE');
  mkdirSync(join(workspace, '.venv'));
  writeFileSync(join(workspace, '.venv', 'mod.py'), 'NOT_SOURCE');
  const flags = () => checkExists('`parseConfig` `NOT_SOURCE` `UNTRACKED_ONLY`', {workspace}).map(r => r.found);
  assert.deepEqual(flags(), [true, false, false]);
  execFileSync('git', ['init','-q'], {cwd: workspace});
  execFileSync('git', ['add','src/app.mjs','app.min.js'], {cwd: workspace});
  writeFileSync(join(workspace, 'scratch.js'), 'UNTRACKED_ONLY');
  assert.deepEqual(flags(), [true, false, false]);
});

function makeWorkspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'lazyel-exists-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', 'app.mjs'), [
    'export function parseConfig(input) {',
    '  const dryFlag = "--dry-run";',
    '  return process.env.APP_PORT || dryFlag || input;',
    '}',
    '',
  ].join('\n'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'sample',
    scripts: { test: 'node --test', build: 'node src/app.mjs' },
  }, null, 2));
  return dir;
}

test('existing and missing paths are classified and checked', (t) => {
  const workspace = makeWorkspace(t);
  const text = 'Read `src/app.mjs` and skip `src/missing.mjs` on line 1.';
  const res = checkExists(text, { workspace, pathEnv: '' });
  assert.deepEqual(res, [
    { line: 1, span: 'src/app.mjs', type: 'path', found: true, where: 'src/app.mjs' },
    { line: 1, span: 'src/missing.mjs', type: 'path', found: false, where: null },
  ]);
});

test('existing and missing symbols are checked against the workspace word index', (t) => {
  const workspace = makeWorkspace(t);
  const text = [
    'Call `parseConfig()` or `parseConfig` with `--dry-run` and `APP_PORT`.',
    'Do not call `missingHelper()` or `GHOST_VAR` or `--unknown-flag`.',
    'Partial prefix `parse` should not match `parseConfig`.',
  ].join('\n');
  const res = checkExists(text, { workspace, pathEnv: '' });
  assert.deepEqual(
    res.map((r) => [r.line, r.span, r.type, r.found, r.where]),
    [
      [1, 'parseConfig()', 'symbol', true, 'src/app.mjs'],
      [1, 'parseConfig', 'symbol', true, 'src/app.mjs'],
      [1, '--dry-run', 'symbol', true, 'src/app.mjs'],
      [1, 'APP_PORT', 'symbol', true, 'src/app.mjs'],
      [2, 'missingHelper()', 'symbol', false, null],
      [2, 'GHOST_VAR', 'symbol', false, null],
      [2, '--unknown-flag', 'symbol', false, null],
      [3, 'parse', 'symbol', false, null],
      [3, 'parseConfig', 'symbol', true, 'src/app.mjs'],
    ],
  );
});

test('npm run <x> and npm test check package.json scripts, and PATH commands resolve', (t) => {
  const workspace = makeWorkspace(t);
  const binDir = join(workspace, 'fake-bin');
  mkdirSync(binDir, { recursive: true });
  writeFileSync(join(binDir, 'mytool'), '#!/bin/sh\n');

  const text = [
    'Run `npm run build`, `npm test`, and `npm run deploy`.',
    'Also run `mytool --check` and `missingcmd --flag` and `mytool`.',
  ].join('\n');
  const res = checkExists(text, { workspace, pathEnv: binDir });
  assert.deepEqual(
    res.map((r) => [r.span, r.type, r.found, r.where]),
    [
      ['npm run build', 'command', true, 'package.json'],
      ['npm test', 'command', true, 'package.json'],
      ['npm run deploy', 'command', false, null],
      ['mytool --check', 'command', true, null],
      ['missingcmd --flag', 'command', false, null],
      ['mytool', 'command', true, null],
    ],
  );
});

test('fenced code blocks are skipped and non-identifier spans become other', (t) => {
  const workspace = makeWorkspace(t);
  const text = [
    'Before `src/app.mjs` and `42` and `a+b`.',
    '```js',
    'const x = `src/missing.mjs` + `ghostSymbol`;',
    '```',
    'After `src/missing.mjs`.',
  ].join('\n');
  const res = checkExists(text, { workspace, pathEnv: '' });
  assert.deepEqual(res, [
    { line: 1, span: 'src/app.mjs', type: 'path', found: true, where: 'src/app.mjs' },
    { line: 1, span: '42', type: 'other', found: null, where: null },
    { line: 1, span: 'a+b', type: 'other', found: null, where: null },
    { line: 5, span: 'src/missing.mjs', type: 'path', found: false, where: null },
  ]);
});

test('buildReport runs checkExists when workspace option is present and skips it otherwise', (t) => {
  const workspace = makeWorkspace(t);
  const baseRun = {
    id: '20261210-000001-abcd',
    task: 'fix parser',
    brief: { goal: 'fix parser', done: [] },
    classification: { independent: { required: false }, estimate: { text: '0.1%' } },
  };
  const steps = [{ type: 'open', fallbacks: [] }];

  const withWs = buildReport(
    baseRun,
    steps,
    { did: ['Changed `src/app.mjs` and `src/ghost.mjs`. It works. Ship it.'] },
    true,
    undefined,
    { workspace },
  );
  assert.match(withWs.text, /기계 확인: 존재 2개 중 1개 없음, 슬롭 1건\n- 없음: `src\/ghost\.mjs`\n- 슬롭 staccato:/);

  const withoutWs = buildReport(
    baseRun,
    steps,
    { did: ['Changed `src/ghost.mjs`. It works. Ship it.'] },
  );
  assert.match(withoutWs.text, /기계 확인: 존재 확인 안 함, 슬롭 1건\n- 슬롭 staccato:/);
});

test('false positive filters: slash commands, dotted symbols, ~ expansion, gitignore, non-ASCII commands, workspace bin', (t) => {
  const workspace = mkdtempSync(join(tmpdir(), 'lazyel-exists-fp-'));
  const fakeHome = mkdtempSync(join(tmpdir(), 'lazyel-home-'));
  const origHome = process.env.HOME;
  const origUserProfile = process.env.USERPROFILE;
  process.env.HOME = fakeHome;
  process.env.USERPROFILE = fakeHome;
  t.after(() => {
    if (origHome === undefined) delete process.env.HOME;
    else process.env.HOME = origHome;
    if (origUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = origUserProfile;
    rmSync(workspace, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  });

  mkdirSync(join(workspace, 'src'), { recursive: true });
  mkdirSync(join(workspace, 'bin'), { recursive: true });
  mkdirSync(join(fakeHome, '.lazyel'), { recursive: true });
  writeFileSync(join(fakeHome, '.lazyel', 'config.json'), '{}\n');
  writeFileSync(join(workspace, '.gitignore'), '.lazyel/\n');
  writeFileSync(join(workspace, 'bin', 'lazyel'), '#!/usr/bin/env node\n');
  writeFileSync(join(workspace, 'src', 'config.mjs'), [
    'export const lz = { ask: "always" };',
    'export const hooks = { fired: false };',
    '',
  ].join('\n'));
  writeFileSync(join(workspace, 'package.json'), JSON.stringify({
    name: 'sample',
    bin: { pkgtool: 'src/config.mjs' },
  }, null, 2));

  const text = [
    'Slash `/lz` and `/lz README의 오타 하나를 고치고` and `.0`.',
    'Config keys `lz.ask`, `hooks.fired`, and `lz.missing`.',
    'Home paths `~/.lazyel/config.json`, `~/.lazyel`, and `~/.lazyel/nope.json`.',
    'Gitignored `.lazyel/runs` and `.lazyel/...`.',
    'Non-commands `결과: 확인됨`, `(thinking: high)`, and `$(cat <<\'EOF\' … EOF)`.',
    'True positives `lazyel.addon.json` and `shared/lazy-lineage/FEATURES.tsv`.',
    'Workspace commands `lazyel check`, `lazyel`, and `pkgtool --help`.',
  ].join('\n');

  assert.equal(homedir(), fakeHome);
  const res = checkExists(text, { workspace, pathEnv: '' });
  assert.deepEqual(
    res.map((r) => [r.span, r.type, r.found, r.where]),
    [
      ['/lz', 'other', null, null],
      ['/lz README의 오타 하나를 고치고', 'other', null, null],
      ['.0', 'other', null, null],
      ['lz.ask', 'symbol', true, 'src/config.mjs'],
      ['hooks.fired', 'symbol', true, 'src/config.mjs'],
      ['lz.missing', 'symbol', false, null],
      ['~/.lazyel/config.json', 'path', true, null],
      ['~/.lazyel', 'path', true, null],
      ['~/.lazyel/nope.json', 'path', false, null],
      ['.lazyel/runs', 'path', null, 'gitignored'],
      ['.lazyel/...', 'path', null, 'gitignored'],
      ['결과: 확인됨', 'other', null, null],
      ['(thinking: high)', 'other', null, null],
      ["$(cat <<'EOF' … EOF)", 'other', null, null],
      ['lazyel.addon.json', 'path', false, null],
      ['shared/lazy-lineage/FEATURES.tsv', 'path', false, null],
      ['lazyel check', 'command', true, 'bin/lazyel'],
      ['lazyel', 'command', true, 'bin/lazyel'],
      ['pkgtool --help', 'command', true, 'package.json'],
    ],
  );
});

test('call-like spans with arguments are checked as symbol(s) before "("', (t) => {
  const workspace = makeWorkspace(t);
  writeFileSync(join(workspace, 'src', 'obj.mjs'), 'export const obj = { name(x) { return x; } };\n');
  const text = [
    'Call `parseConfig(input)` or `obj.name(a, b)`.',
    'Never call `nack(job, str)` or `obj.missing(a)`.',
  ].join('\n');
  const res = checkExists(text, { workspace, pathEnv: '' });
  assert.deepEqual(
    res.map((r) => [r.span, r.type, r.found, r.where]),
    [
      ['parseConfig(input)', 'symbol', true, 'src/app.mjs'],
      ['obj.name(a, b)', 'symbol', true, 'src/obj.mjs'],
      ['nack(job, str)', 'symbol', false, null],
      ['obj.missing(a)', 'symbol', false, null],
    ],
  );
});

test('hard docs flag unsupported positional arity, not different example variable names', (t) => {
  const workspace = makeWorkspace(t);
  writeFileSync(join(workspace, 'queue.py'), [
    'def nack(job): pass',
    'def release(job, delay=0): pass',
    'def notify(*args): pass',
    '@accept_extra',
    'def decorated(job): pass',
    'class Queue:',
    '    def put(self, job): pass',
    'def enqueue(job): pass',
    'def enqueue(job, delay): pass',
    'def ack(job): pass',
    'queue_result = ack(current, delay)',
  ].join('\n'));
  writeFileSync(join(workspace, 'src', 'take.js'), 'function take(){return arguments[0]}\n');
  const text = [
    '`nack(job, str)` `nack(job)` `nack(current)` `release(current)` `notify(a, b)`',
    '`take(current)` `decorated(job, delay)` `put(job, delay)` `enqueue(a, b, c)` `ack(job, delay)`',
  ].join('\n');
  const check = (options) => checkExists(text, { workspace, pathEnv: '', ...options }).map((hit) => hit.found);
  assert.deepEqual(check({}), Array(10).fill(true));
  assert.deepEqual(check({ hardDoc: true }), [false, ...Array(9).fill(true)]);
});

test('hard docs require the option with its dashes, not prose or a longer option', (t) => {
  const workspace = makeWorkspace(t);
  writeFileSync(join(workspace, 'src', 'options.mjs'), 'const help = ["--help-all", "-q"];\n');
  const text = '`--help` `--help-all` `--dry-run` `-q`';
  const check = (hardDoc) => checkExists(text, { workspace, pathEnv: '', hardDoc }).map((hit) => hit.found);
  assert.deepEqual(check(false), [true, true, true, false]);
  assert.deepEqual(check(true), [false, true, true, true]);
});

test('a position, an anchor or an encoded name still names its file, and a missing one is still missing', (t) => {
  const workspace = makeWorkspace(t);
  mkdirSync(join(workspace, 'docs'));
  writeFileSync(join(workspace, 'docs', '가이드.md'), '# 안내\n');
  const check = (span) => checkExists(`\`${span}\``, { workspace, pathEnv: '' }).map((r) => [r.type, r.found, r.where])[0];
  for (const span of ['src/app.mjs:12', 'src/app.mjs:1-3', 'src/app.mjs#L3']) assert.deepEqual(check(span), ['path', true, 'src/app.mjs'], span);
  assert.deepEqual(check(`docs/${encodeURIComponent('가이드')}.md#설치`), ['path', true, 'docs/가이드.md']);
  for (const span of ['src/none.mjs:12', 'docs/none.md#a', `docs/${encodeURIComponent('없음')}.md`]) assert.deepEqual(check(span), ['path', false, null], span);
});

test('URLs, placeholders, patterns and words with a slash are not missing files', (t) => {
  const workspace = makeWorkspace(t);
  execFileSync('git', ['init', '-q'], { cwd: workspace });
  const found = (span) => checkExists(`\`${span}\``, { workspace, pathEnv: '' })[0].found;
  for (const span of ['https://example.com/a.md', 'git@example.com:a/b.git', '<path>/a.md', 'out/{id}.csv', '$HOME/a.json', 'application/json', 'origin/main', 'N/A', '/api/users/:id', 'GET /api/users', '*.test.js', 'npm run <name>', 'null', 'console.log']) {
    assert.equal(found(span), null, span);
  }
  assert.equal(found('src/*.mjs'), true);
  writeFileSync(join(workspace, '.gitignore'), 'out/\n');
  assert.equal(found('out/*.md'), null);
  for (const span of ['src/*.py', 'lib/missing/', 'src/missing', 'npm run deploy', 'missingHelper()']) assert.equal(found(span), false, span);
});

test('a fence closes with a mark as long as its own, and backticks closed on one line open none', (t) => {
  const workspace = makeWorkspace(t);
  const lines = (text) => checkExists(text, { workspace, pathEnv: '' }).filter((r) => r.found === false).map((r) => r.line);
  assert.deepEqual(lines('````md\n```js\n`src/a.mjs`\n```\n````\n`src/b.mjs`'), [6]);
  assert.deepEqual(lines('```npm test``` 뒤\n`src/b.mjs`'), [2]);
});

test('an encoding, a hash, a runtime member, a hook, a local file and a known tool are outside the workspace', (t) => {
  const workspace = makeWorkspace(t);
  const found = (span) => checkExists(`\`${span}\``, { workspace, pathEnv: '' })[0].found;
  for (const span of ['UTF-8', 'euc-kr', 'SHA-256', 'ISO-8601', 'useState', 'readFileSync', 'fs.readFile', 'JSON.stringify', 'Map.size', 'document.querySelector', 'os.path.join', '.env', '.env.local', 'example.com', 'yarn', 'yarn build', 'docker compose up']) {
    assert.equal(found(span), null, span);
  }
  for (const span of ['UTF-9', 'useGhost', 'JSON.parsify', 'fs.readFileNow', 'parseThing', 'missingcmd --flag']) assert.equal(found(span), false, span);
  // A name the workspace does have is found there, whatever else it means.
  writeFileSync(join(workspace, 'src', 'own.mjs'), 'export const make = 1, useState = 2;\n');
  for (const span of ['make', 'useState']) assert.equal(found(span), true, span);
});

test('quoted examples hide identifiers only inside their own quote', t => {
  const workspace = makeWorkspace(t);
  const hits = checkExists('> ~~~js\n> `ghostFunction()`\n> ~~~\n`visible.mjs`', { workspace });
  assert.deepEqual(hits.map(hit => [hit.line, hit.span]), [[4, 'visible.mjs']]);
});

test('a different report cannot reuse the closing path inspection', t => {
  const workspace = makeWorkspace(t);
  const run = { id: 'demo', task: 'fix parser', brief: { goal: 'fix parser', done: [] },
    classification: { independent: { required: false }, estimate: { text: '0.1%' } } };
  const inspection = { text: 'Updated `src/app.mjs`.', hits: [], suspect: [] };
  const result = buildReport(run, [{ type: 'open', fallbacks: [] }], { did: ['Created `missing.md`.'] },
    true, undefined, { workspace, inspection });
  assert.match(result.text, /없음: `missing.md`/);
});
