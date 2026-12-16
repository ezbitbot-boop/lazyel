import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const smoke = fileURLToPath(new URL('./offline-smoke.mjs', import.meta.url));
const run = () => execFileSync(process.execPath, [smoke]);
const first = run(), second = run();
assert.deepEqual(first, second, 'offline benchmark stdout differs');
const { evidence, observed } = JSON.parse(first);
assert.equal(evidence, 'synthetic-fixture-only');
console.log(JSON.stringify({ evidence, identicalRuns: 2,
  stdoutSha256: createHash('sha256').update(first).digest('hex'), observed }, null, 2));
