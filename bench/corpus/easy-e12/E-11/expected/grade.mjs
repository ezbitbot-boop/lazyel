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

let limits;
await check('codeUnchanged', async () => {
  limits = await import(pathToFileURL(join(ws, 'src/limits.mjs')).href);
  assert.equal(limits.MAX_UPLOAD_MB, 25);
  assert.equal(limits.TIMEOUT_MS, 15000);
});

await check('readmeMatchesCode', () => {
  const readme = readFileSync(join(ws, 'README.md'), 'utf8');
  const uploadLine = readme.split(/\r?\n/).find((line) => /upload\s+size/i.test(line));
  assert.ok(uploadLine, 'missing upload line in README.md');
  assert.match(uploadLine, new RegExp(`\\b${limits.MAX_UPLOAD_MB}\\s*MB\\b`, 'i'));
  assert.doesNotMatch(uploadLine, /\b10\s*MB\b/i);
});

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
