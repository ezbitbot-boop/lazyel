// A deterministic synthetic scorer check, not a host/model benchmark.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const benchFile = (name) => fileURLToPath(new URL(name, import.meta.url));
const fixture = benchFile('fixtures/sample-results.jsonl');
const bench = (...args) => execFileSync(process.execPath, [benchFile('run.mjs'), ...args], { encoding: 'utf8' });
const scores = JSON.parse(bench('score', fixture, '--json'));
const observed = Object.fromEntries(['A', 'B'].map((arm) => [arm, {
  records: scores[arm].n,
  graded: scores[arm].graded,
  falseDone: scores[arm].falseDone,
}]));
assert.deepEqual(observed, {
  A: { records: 25, graded: 25, falseDone: 2 },
  B: { records: 25, graded: 25, falseDone: 0 },
});
bench('validate', fixture);
console.log(JSON.stringify({ evidence: 'synthetic-fixture-only', observed }, null, 2));
