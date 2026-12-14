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
  mod = await import(pathToFileURL(join(ws, 'src/slugify.mjs')).href);
  assert.equal(typeof mod.slugify, 'function');
});

if (mod?.slugify) {
  await check('simple', () => assert.equal(mod.slugify('Hello World'), 'hello-world'));
  await check('symbols', () => assert.equal(mod.slugify('  Foo__Bar!!  '), 'foo-bar'));
  await check('collapse', () => assert.equal(mod.slugify('A---B   C'), 'a-b-c'));
  await check('digits', () => assert.equal(mod.slugify('Node 20 LTS'), 'node-20-lts'));
  await check('blank', () => assert.equal(mod.slugify('   '), ''));
  await check('dashesOnly', () => assert.equal(mod.slugify('---!!!---'), ''));
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
