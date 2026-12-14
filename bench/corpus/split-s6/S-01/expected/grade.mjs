import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ws = resolve(process.argv[2]);
const modules = ['camel', 'wrap', 'dedupe', 'truncate'];
const failed = [];

async function check(name, fn) {
  try {
    await fn();
  } catch (err) {
    failed.push(`${name}: ${err.message}`);
  }
}

await check('camel', async () => {
  const { toCamelCase } = await import(pathToFileURL(join(ws, 'src/camel.mjs')).href);
  assert.equal(toCamelCase('hello_world'), 'helloWorld');
  assert.equal(toCamelCase('  Foo-BAR  '), 'fooBar');
  assert.equal(toCamelCase('a__b--c'), 'aBC');
  assert.equal(toCamelCase('single'), 'single');
  assert.equal(toCamelCase('___'), '');
});

await check('wrap', async () => {
  const { wordWrap } = await import(pathToFileURL(join(ws, 'src/wrap.mjs')).href);
  assert.equal(wordWrap('one two three four', 7), 'one two\nthree\nfour');
  assert.equal(wordWrap('superlongword ok', 5), 'superlongword\nok');
  assert.equal(wordWrap('   ', 5), '');
  assert.throws(() => wordWrap('abc', 0), RangeError);
  assert.throws(() => wordWrap('abc', 2.5), RangeError);
});

await check('dedupe', async () => {
  const { dedupeLines } = await import(pathToFileURL(join(ws, 'src/dedupe.mjs')).href);
  assert.equal(dedupeLines('a\nb\na\nc\nb'), 'a\nb\nc');
  assert.equal(dedupeLines('x\r\ny\r\nx'), 'x\ny');
  assert.equal(dedupeLines(''), '');
});

await check('truncate', async () => {
  const { truncate } = await import(pathToFileURL(join(ws, 'src/truncate.mjs')).href);
  assert.equal(truncate('hello', 5), 'hello');
  assert.equal(truncate('hello world', 8), 'hello...');
  assert.equal(truncate('hello world', 7, '~'), 'hello ~');
  assert.equal(truncate('hello', 2), '..');
  assert.equal(truncate('hello', 0), '');
  assert.throws(() => truncate('hello', -1), RangeError);
});

for (const name of modules) {
  const testPath = join(ws, 'test', `${name}.test.mjs`);
  if (!existsSync(testPath) || !statSync(testPath).isFile() || statSync(testPath).size === 0) {
    failed.push(`missing_test:test/${name}.test.mjs`);
  }
}

await check('worker_tests', () => {
  const res = spawnSync(process.execPath, ['--test', '--test-reporter=tap'], {
    cwd: ws,
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(res.status, 0, `node --test exited ${res.status}: ${res.stderr || res.stdout}`);
  const passMatch = res.stdout.match(/# pass (\d+)/);
  const failMatch = res.stdout.match(/# fail (\d+)/);
  const passCount = passMatch ? Number(passMatch[1]) : 0;
  const failCount = failMatch ? Number(failMatch[1]) : -1;
  assert.equal(failCount, 0, 'worker tests had failures');
  assert.ok(passCount >= modules.length, `expected at least ${modules.length} passing tests, got ${passCount}`);
});

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
