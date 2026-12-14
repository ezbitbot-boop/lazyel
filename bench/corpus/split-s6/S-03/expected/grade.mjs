import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ws = resolve(process.argv[2]);
const modules = ['median', 'histogram', 'percentile', 'movingAvg'];
const failed = [];

async function check(name, fn) {
  try {
    await fn();
  } catch (err) {
    failed.push(`${name}: ${err.message}`);
  }
}

await check('median', async () => {
  const { median } = await import(pathToFileURL(join(ws, 'src/median.mjs')).href);
  const src = [10, 2, 8];
  assert.equal(median(src), 8);
  assert.deepEqual(src, [10, 2, 8]);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), null);
});

await check('histogram', async () => {
  const { histogram } = await import(pathToFileURL(join(ws, 'src/histogram.mjs')).href);
  assert.deepEqual(histogram([0, 4, 5, 9, 10], 5), { 0: 2, 5: 2, 10: 1 });
  assert.deepEqual(histogram([-3, -1, 0], 5), { '-5': 2, 0: 1 });
  assert.deepEqual(histogram([], 5), {});
  assert.throws(() => histogram([1], 0), RangeError);
  assert.throws(() => histogram([1], -5), RangeError);
});

await check('percentile', async () => {
  const { percentile } = await import(pathToFileURL(join(ws, 'src/percentile.mjs')).href);
  const vals = [50, 10, 40, 20, 30];
  assert.equal(percentile(vals, 0), 10);
  assert.equal(percentile(vals, 50), 30);
  assert.equal(percentile(vals, 90), 50);
  assert.equal(percentile(vals, 100), 50);
  assert.deepEqual(vals, [50, 10, 40, 20, 30]);
  assert.throws(() => percentile([], 50), RangeError);
  assert.throws(() => percentile([1, 2], 101), RangeError);
});

await check('movingAvg', async () => {
  const { movingAverage } = await import(pathToFileURL(join(ws, 'src/movingAvg.mjs')).href);
  assert.deepEqual(movingAverage([2, 4, 6, 8], 2), [3, 5, 7]);
  assert.deepEqual(movingAverage([1, 2, 3], 3), [2]);
  assert.deepEqual(movingAverage([1, 2], 4), []);
  assert.throws(() => movingAverage([1, 2], 0), RangeError);
  assert.throws(() => movingAverage([1, 2], 1.5), RangeError);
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
