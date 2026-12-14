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
  mod = await import(pathToFileURL(join(ws, 'src/clamp.mjs')).href);
  assert.equal(typeof mod.isWithinRange, 'function');
  assert.equal(typeof mod.clamp, 'function');
});

if (mod?.isWithinRange) {
  await check('minBound', () => assert.equal(mod.isWithinRange(0, 0, 10), true));
  await check('maxBound', () => assert.equal(mod.isWithinRange(10, 0, 10), true));
  await check('inside', () => assert.equal(mod.isWithinRange(5, 0, 10), true));
  await check('below', () => assert.equal(mod.isWithinRange(-1, 0, 10), false));
  await check('above', () => assert.equal(mod.isWithinRange(11, 0, 10), false));
  await check('singleton', () => assert.equal(mod.isWithinRange(7, 7, 7), true));
  await check('clampStillWorks', () => assert.equal(mod.clamp(15, 0, 10), 10));
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
