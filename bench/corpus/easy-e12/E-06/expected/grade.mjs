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
  mod = await import(pathToFileURL(join(ws, 'src/greeting.mjs')).href);
  assert.equal(typeof mod.formatStatus, 'function');
});

if (mod?.formatStatus) {
  await check('zero', () => assert.equal(mod.formatStatus('box', 0), 'box: 0 items'));
  await check('one', () => assert.equal(mod.formatStatus('box', 1), 'box: 1 item'));
  await check('two', () => assert.equal(mod.formatStatus('box', 2), 'box: 2 items'));
  await check('ten', () => assert.equal(mod.formatStatus('tray', 10), 'tray: 10 items'));
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
