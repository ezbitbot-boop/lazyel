import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

await check('codeUnchanged', async () => {
  const cli = await import(pathToFileURL(join(ws, 'src/cli.mjs')).href);
  assert.equal(cli.parseArgs(['--quiet']).quiet, true);
  assert.equal(cli.parseArgs(['--silent']).quiet, false);
});

await check('readmeMatchesCode', () => {
  const readme = readFileSync(join(ws, 'README.md'), 'utf8');
  assert.ok(readme.includes('--quiet'), 'README.md should document --quiet');
  assert.ok(!readme.includes('--silent'), 'README.md still mentions --silent');
});

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
