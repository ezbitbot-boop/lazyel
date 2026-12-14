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
  mod = await import(pathToFileURL(join(ws, 'src/parsePairs.mjs')).href);
  assert.equal(typeof mod.parsePairs, 'function');
});

if (mod?.parsePairs) {
  await check('basic', () => {
    assert.deepEqual(mod.parsePairs('host=localhost\nport=8080\n'), { host: 'localhost', port: '8080' });
  });
  await check('commentsAndBlanks', () => {
    assert.deepEqual(mod.parsePairs('\n  # comment\n a = 1 \n\n# another\nb = two\n'), { a: '1', b: 'two' });
  });
  await check('equalsInValue', () => {
    assert.deepEqual(mod.parsePairs('url = https://a.test?x=1&y=2\r\n'), { url: 'https://a.test?x=1&y=2' });
  });
  await check('empty', () => assert.deepEqual(mod.parsePairs(''), {}));
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
