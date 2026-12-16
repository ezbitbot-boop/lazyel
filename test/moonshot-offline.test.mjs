import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkBinding, latestChecks } from '../lib/report.mjs';
import { ROOT, sandbox } from '../fixtures/kit.mjs';

test('receipt identity is scoped to the run, verification contract, slot, and subject', () => {
  const run = { id: 'synthetic-A', brief: { goal: 'deterministic check', done: [{ cmd: 'node --version', expect: 0 }] } };
  const actual = checkBinding(run, 0, 'subject-A');
  assert.equal(actual, checkBinding(structuredClone(run), 0, 'subject-A'));
  for (const value of [
    checkBinding({ ...run, id: 'synthetic-B' }, 0, 'subject-A'),
    checkBinding({ ...run, brief: { ...run.brief, done: [{ cmd: 'node --version', expect: 1 }] } }, 0, 'subject-A'),
    checkBinding(run, 1, 'subject-A'),
    checkBinding(run, 0, 'subject-B'),
  ]) assert.notEqual(actual, value);
  const receipt = { type: 'check', index: 0, fingerprint: 'subject-A', binding: actual };
  assert.deepEqual(latestChecks(run, [{ type: 'open', checkBindingVersion: 1 }, receipt]), [receipt]);
});

for (const [task, id] of [
  ['easy-e12', 'E-01'], ['split-s6', 'S-01'], ['diverse-d12', 'D-01'], ['hard-x', 'X-01'],
]) test(`offline benchmark admission works from a foreign cwd: ${task}`, t => {
  const { workspace, home } = sandbox(t);
  const dir = join(workspace, 'target');
  mkdirSync(dir);
  const p = spawnSync(process.execPath, [join(ROOT, 'bench/run.mjs'), 'methods-run',
    '--task', task, '--case', id, '--method', 'single-flash', '--round', '1', '--root', dir,
    '--results', join(workspace, 'results.jsonl'), '--ledger', join(workspace, 'ledger.jsonl'), '--dry-run',
  ], { cwd: workspace, encoding: 'utf8', env: { ...process.env, HOME: home } });
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, new RegExp(id));
  assert.match(p.stdout, /single-flash/);
});
