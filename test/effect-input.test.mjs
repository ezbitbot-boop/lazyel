import test from 'node:test';
import assert from 'node:assert/strict';
import { sandbox } from '../fixtures/kit.mjs';
import { handle } from '../lib/hooks.mjs';

test('recognized effect tools ask when their input does not describe a command or a path', t => {
  const { workspace, home } = sandbox(t);
  const call = (name, args) => handle('PreToolUse', {cwd: workspace, toolCall: {name, args}}, {LAZYEL_HOME: home}).decision;
  assert.equal(call('run_command', {}), 'ask');
  assert.equal(call('run_command', {CommandLine: ['ls', 1]}), 'ask');
  assert.equal(call('run_command', {CommandLine: ' '}), 'ask');
  assert.equal(call('write_file', {Content: 'synthetic'}), 'ask');
  assert.equal(call('write_file', {Path: 'note.txt', Content: 'synthetic'}), 'allow');
  assert.equal(call('run_command', {CommandLine: 'git status'}), 'allow');
});
