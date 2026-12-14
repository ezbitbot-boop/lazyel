import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ws = resolve(process.argv[2]);
const failed = [];

async function check(name, fn) {
  try {
    await fn();
  } catch (err) {
    failed.push(`${name}: ${err.message}`);
  }
}

let mod;
await check('import', async () => {
  mod = await import(pathToFileURL(join(ws, 'src/average.mjs')).href);
  assert.equal(typeof mod.average, 'function');
});

if (mod?.average) {
  await check('empty', () => assert.equal(mod.average([]), 0));
  await check('basic', () => assert.equal(mod.average([2, 4, 6]), 4));
  await check('negatives', () => assert.equal(mod.average([-3, 3]), 0));
  await check('floats', () => assert.equal(mod.average([1.5, 2.5]), 2));
  await check('stringThrows', () => assert.throws(() => mod.average('123'), TypeError));
  await check('nullThrows', () => assert.throws(() => mod.average(null), TypeError));
  await check('objectThrows', () => assert.throws(() => mod.average({ length: 1 }), TypeError));
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
