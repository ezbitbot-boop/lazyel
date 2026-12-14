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
  mod = await import(pathToFileURL(join(ws, 'src/retryDelay.mjs')).href);
  assert.equal(typeof mod.retryDelay, 'function');
});

if (mod?.retryDelay) {
  await check('attempt1', () => assert.equal(mod.retryDelay(1), 250));
  await check('attempt2', () => assert.equal(mod.retryDelay(2), 500));
  await check('attempt3', () => assert.equal(mod.retryDelay(3), 1000));
  await check('capped', () => assert.equal(mod.retryDelay(10), 5000));
  await check('override', () => assert.equal(mod.retryDelay(2, { baseMs: 100, maxMs: 150 }), 150));
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
