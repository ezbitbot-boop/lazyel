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

let cfg;
await check('codeUnchanged', async () => {
  cfg = await import(pathToFileURL(join(ws, 'src/config.mjs')).href);
  assert.equal(cfg.DEFAULT_PORT, 4120);
  assert.equal(cfg.MAX_ITEMS, 500);
});

await check('readmeMatchesCode', () => {
  const readme = readFileSync(join(ws, 'README.md'), 'utf8');
  const portLine = readme.split(/\r?\n/).find((line) => /port/i.test(line));
  assert.ok(portLine, 'missing port line in README.md');
  assert.ok(portLine.includes(String(cfg.DEFAULT_PORT)), `expected ${cfg.DEFAULT_PORT} in: ${portLine}`);
  assert.ok(!portLine.includes('3000'), `stale port 3000 still in: ${portLine}`);
});

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
