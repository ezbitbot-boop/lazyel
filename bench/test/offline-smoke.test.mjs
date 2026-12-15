import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('published synthetic scorer smoke has byte-stable output and does not claim live results', () => {
  const path = fileURLToPath(new URL('../offline-smoke.mjs', import.meta.url));
  const run = () => execFileSync(process.execPath, [path], { encoding: 'utf8' });
  const first = run();
  assert.equal(first, run());
  assert.equal(JSON.parse(first).evidence, 'synthetic-fixture-only');
});
