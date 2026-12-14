// node bench/hook-latency.mjs OLD_ROOT NEW_ROOT — alternate order, fresh Node per hook, no coverage.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const roots = process.argv.slice(2).map(s => resolve(s));
assert.equal(roots.length, 2);
const tmp = mkdtempSync(join(tmpdir(), 'lazyel-hook-bench-'));
try {
  const cwd = join(tmp, 'ws');
  mkdirSync(cwd);
  const env = { ...process.env, LAZYEL_HOME: join(tmp, 'home'), LAZYEL_ADDONS_DIR: join(tmp, 'addons') };
  for (const toolCall of [{ name: 'read_file', args: { AbsolutePath: join(cwd, 'note.md') } }, { name: 'run_command', args: { CommandLine: 'git status' } }]) {
    const input = JSON.stringify({ cwd, toolCall });
    const samples = [[], []];
    for (let i = 0; i < 100; i++) for (const j of [i % 2, 1 - i % 2]) {
      const start = performance.now();
      const result = spawnSync(process.execPath, [join(roots[j], 'scripts/hook.mjs'), 'PreToolUse'], { input, cwd, env, encoding: 'utf8' });
      samples[j].push(performance.now() - start);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(JSON.parse(result.stdout), { decision: 'allow' });
    }
    console.log(toolCall.name, samples.map(ms => { ms.sort((a,b) => a-b); return ((ms[49]+ms[50])/2).toFixed(2); }).join(' -> '), 'ms');
  }
} finally { rmSync(tmp, { recursive: true, force: true }); }
