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
  mod = await import(pathToFileURL(join(ws, 'src/chunk.mjs')).href);
  assert.equal(typeof mod.chunk, 'function');
});

if (mod?.chunk) {
  await check('odd', () => assert.deepEqual(mod.chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]));
  await check('even', () => assert.deepEqual(mod.chunk([1, 2, 3, 4], 2), [[1, 2], [3, 4]]));
  await check('empty', () => assert.deepEqual(mod.chunk([], 3), []));
  await check('oversize', () => assert.deepEqual(mod.chunk([1, 2], 5), [[1, 2]]));
  await check('noMutate', () => {
    const src = [1, 2, 3];
    mod.chunk(src, 2);
    assert.deepEqual(src, [1, 2, 3]);
  });
  await check('zeroThrows', () => assert.throws(() => mod.chunk([1], 0), RangeError));
  await check('negThrows', () => assert.throws(() => mod.chunk([1], -2), RangeError));
  await check('floatThrows', () => assert.throws(() => mod.chunk([1], 1.5), RangeError));
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
