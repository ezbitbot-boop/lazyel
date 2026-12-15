import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('offline reproducibility reports matching executions and a digest', () => {
  const path = fileURLToPath(new URL('../offline-reproduce.mjs', import.meta.url));
  const result = JSON.parse(execFileSync(process.execPath, [path], { encoding: 'utf8' }));
  assert.equal(result.evidence, 'synthetic-fixture-only');
  assert.equal(result.identicalRuns, 2);
  assert.match(result.stdoutSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(result.observed, {
    A: { records:25, graded:25, falseDone:2 }, B: { records:25, graded:25, falseDone:0 },
  });
});
