import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ws = resolve(process.argv[2]);
const modules = ['groupBy', 'zip', 'flatten', 'partition', 'pluck'];
const failed = [];

async function check(name, fn) {
  try {
    await fn();
  } catch (err) {
    failed.push(`${name}: ${err.message}`);
  }
}

await check('groupBy', async () => {
  const { groupBy } = await import(pathToFileURL(join(ws, 'src/groupBy.mjs')).href);
  assert.deepEqual(groupBy([1, 2, 3, 4], (n) => (n % 2 === 0 ? 'even' : 'odd')), {
    odd: [1, 3],
    even: [2, 4],
  });
  assert.deepEqual(groupBy([], (x) => x), {});
});

await check('zip', async () => {
  const { zip } = await import(pathToFileURL(join(ws, 'src/zip.mjs')).href);
  assert.deepEqual(zip([1, 2, 3], ['a', 'b']), [[1, 'a'], [2, 'b']]);
  assert.deepEqual(zip([1], [2], [3]), [[1, 2, 3]]);
  assert.deepEqual(zip([1, 2], []), []);
  assert.deepEqual(zip(), []);
});

await check('flatten', async () => {
  const { flatten } = await import(pathToFileURL(join(ws, 'src/flatten.mjs')).href);
  const src = [1, [2, [3, [4]]]];
  assert.deepEqual(flatten(src, 0), [1, [2, [3, [4]]]]);
  assert.deepEqual(flatten(src), [1, 2, [3, [4]]]);
  assert.deepEqual(flatten(src, 2), [1, 2, 3, [4]]);
  assert.deepEqual(flatten(src, Infinity), [1, 2, 3, 4]);
  assert.deepEqual(src, [1, [2, [3, [4]]]]);
  assert.throws(() => flatten([1], -1), RangeError);
  assert.throws(() => flatten([1], Number.NaN), RangeError);
});

await check('partition', async () => {
  const { partition } = await import(pathToFileURL(join(ws, 'src/partition.mjs')).href);
  assert.deepEqual(partition([1, 2, 3, 4, 5], (n) => n > 3), [[4, 5], [1, 2, 3]]);
  assert.deepEqual(partition([], () => true), [[], []]);
});

await check('pluck', async () => {
  const { pluck } = await import(pathToFileURL(join(ws, 'src/pluck.mjs')).href);
  assert.deepEqual(
    pluck([{ user: { name: 'A' } }, { user: null }, {}, { user: { name: 'B' } }], 'user.name'),
    ['A', undefined, undefined, 'B'],
  );
  assert.deepEqual(pluck([{ x: 10 }, { x: 20 }], 'x'), [10, 20]);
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
