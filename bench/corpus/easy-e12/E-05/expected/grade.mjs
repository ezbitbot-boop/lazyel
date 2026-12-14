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
  mod = await import(pathToFileURL(join(ws, 'src/formatBytes.mjs')).href);
  assert.equal(typeof mod.formatBytes, 'function');
});

if (mod?.formatBytes) {
  await check('zero', () => assert.equal(mod.formatBytes(0), '0 B'));
  await check('bytes', () => assert.equal(mod.formatBytes(512), '512 B'));
  await check('oneKb', () => assert.equal(mod.formatBytes(1024), '1.0 KB'));
  await check('fracKb', () => assert.equal(mod.formatBytes(1536), '1.5 KB'));
  await check('oneMb', () => assert.equal(mod.formatBytes(1024 * 1024), '1.0 MB'));
  await check('fracMb', () => assert.equal(mod.formatBytes(2621440), '2.5 MB'));
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
