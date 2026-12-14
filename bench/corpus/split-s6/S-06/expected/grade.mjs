import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ws = resolve(process.argv[2]);
const modules = ['temperature', 'distance', 'rect'];
const failed = [];

async function check(name, fn) {
  try {
    await fn();
  } catch (err) {
    failed.push(`${name}: ${err.message}`);
  }
}

await check('temperature', async () => {
  const { cToF, fToC, cToK, kToC } = await import(pathToFileURL(join(ws, 'src/temperature.mjs')).href);
  assert.equal(cToF(0), 32);
  assert.equal(cToF(100), 212);
  assert.equal(fToC(32), 0);
  assert.equal(fToC(212), 100);
  assert.ok(Math.abs(cToK(0) - 273.15) < 1e-9);
  assert.ok(Math.abs(kToC(373.15) - 100) < 1e-9);
  assert.throws(() => cToF(-274), RangeError);
  assert.throws(() => fToC(-460), RangeError);
  assert.throws(() => cToK(-274), RangeError);
  assert.throws(() => kToC(-0.1), RangeError);
});

await check('distance', async () => {
  const { manhattan, euclidean, midpoint } = await import(pathToFileURL(join(ws, 'src/distance.mjs')).href);
  assert.equal(manhattan({ x: -1, y: 2 }, { x: 3, y: -2 }), 8);
  assert.equal(euclidean({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
  assert.deepEqual(midpoint({ x: 1, y: 3 }, { x: 5, y: 7 }), { x: 3, y: 5 });
});

await check('rect', async () => {
  const { area, contains, intersects } = await import(pathToFileURL(join(ws, 'src/rect.mjs')).href);
  const a = { x: 0, y: 0, width: 10, height: 4 };
  assert.equal(area(a), 40);
  assert.equal(contains(a, { x: 0, y: 0 }), true);
  assert.equal(contains(a, { x: 10, y: 4 }), true);
  assert.equal(contains(a, { x: 11, y: 2 }), false);
  assert.equal(intersects(a, { x: 10, y: 4, width: 3, height: 3 }), true);
  assert.equal(intersects(a, { x: 11, y: 0, width: 3, height: 3 }), false);
  assert.throws(() => area({ x: 0, y: 0, width: -1, height: 4 }), RangeError);
  assert.throws(() => intersects(a, { x: 0, y: 0, width: 1, height: -2 }), RangeError);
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
