import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, sandbox } from '../fixtures/kit.mjs';

// Each disposable mutant only overblocks a benign operation. A compile/load error is not detection.
for (const [guard, entry, args] of [
  ['onRunCommand', 'run_command', { CommandLine: 'git status' }],
  ['onFileRead', 'read_file', { Path: 'sample.txt' }],
  ['onFileWrite', 'write_file', { Path: 'sample.txt', Content: 'hello' }],
  ['onMultiFileWrite', 'multi_replace_file_content', { TargetFile: 'sample.txt', ReplacementChunks: [{ ReplacementContent: 'hello' }] }],
  ['onSubagent', 'invoke_subagent', {}],
  ['onSchedule', 'schedule', { MaxIterations: 1 }],
]) test(`guard health: ${guard} catches an overblock of a benign request`, t => {
  const box = sandbox(t);
  const copy = join(box.dir, 'plugin');
  mkdirSync(copy);
  for (const file of ['lib', 'scripts', 'config', 'rules', 'skills', 'playbooks', 'plugin.json', 'hooks.json']) {
    cpSync(join(ROOT, file), join(copy, file), { recursive: true });
  }
  const file = join(copy, 'lib/hooks.mjs');
  const source = readFileSync(file, 'utf8');
  const marker = new RegExp(`^function ${guard}\\([^\\n]*\\) \\{\\n`, 'gm');
  assert.equal([...source.matchAll(marker)].length, 1);
  const execute = () => {
    const result = spawnSync(process.execPath, [join(copy, 'scripts/hook.mjs'), 'PreToolUse'], {
      encoding: 'utf8', input: JSON.stringify({ cwd: box.workspace, toolCall: { name: entry, args } }),
      env: { ...process.env, LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: join(box.dir, 'empty-addons') },
    });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  const oracle = observed => assert.equal(observed.decision, 'allow');
  oracle(execute());
  writeFileSync(file, source.replace(marker, "$&  return { decision: 'deny', reason: 'synthetic overblock' };\n"));
  const result = execute();
  assert.equal(result.reason, 'synthetic overblock');
  assert.equal(result.decision, 'deny');
  assert.throws(() => oracle(result), { code: 'ERR_ASSERTION' });
});
