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
  mod = await import(pathToFileURL(join(ws, 'src/paginate.mjs')).href);
  assert.equal(typeof mod.paginate, 'function');
});

if (mod?.paginate) {
  const items = ['a', 'b', 'c', 'd', 'e'];
  await check('page1', () => assert.deepEqual(mod.paginate(items, 1, 2), ['a', 'b']));
  await check('page2', () => assert.deepEqual(mod.paginate(items, 2, 2), ['c', 'd']));
  await check('lastPartial', () => assert.deepEqual(mod.paginate(items, 3, 2), ['e']));
  await check('pastEnd', () => assert.deepEqual(mod.paginate(items, 4, 2), []));
  await check('invalidPage', () => assert.deepEqual(mod.paginate(items, 0, 2), []));
  await check('empty', () => assert.deepEqual(mod.paginate([], 1, 3), []));
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
