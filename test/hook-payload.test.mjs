import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { takeSession } from '../lib/run.mjs';
import { runDoctor } from '../lib/doctor.mjs';
import { handle } from '../lib/hooks.mjs';
import { fixture, sandbox } from '../fixtures/kit.mjs';

const payloadCheck = (box) => runDoctor({ home: box.home, workspace: box.workspace }).checks.find((check) => check.id === 'hooks.payload');

test('a PreToolUse input with no tool name asks a human, and doctor shows its key names', (t) => {
  const box = sandbox(t);
  const env = { LAZYEL_HOME: box.home };
  handle('PreToolUse', { cwd: box.workspace, toolCall: { name: 'run_command', args: { CommandLine: 'ls' } } }, env);
  assert.equal(payloadCheck(box), undefined);

  // A host that renamed its fields: the guard asks without guessing an alias.
  const renamed = { cwd: box.workspace, tool_call: { tool_name: 'run_command', args: { CommandLine: 'rm -rf ~' } } };
  assert.equal(handle('PreToolUse', renamed, env).decision, 'ask');
  assert.equal(handle('PreToolUse', { cwd: box.workspace, toolCall: { tool: 'run_command' } }, env).decision, 'ask');

  const check = payloadCheck(box);
  assert.equal(check.level, 'WARN');
  assert.match(check.message, /도구 이름을 읽지 못한 PreToolUse 입력이 2번 있었다/);
  // The last one is kept, by key names only; the command it carried is not written down.
  assert.match(check.message, /키 cwd, toolCall, toolCall 키 tool\)/);
  assert.doesNotMatch(JSON.stringify(check), /rm -rf/);
});

test('agy doctor distinguishes old, missing and observed model paths without trusting tool arguments', (t) => {
  const box = sandbox(t);
  const seen = join(box.home, 'hooks-seen.json');
  const old = Object.fromEntries(fixture('agy-round2.json').seenKeys.map(k => [k, 'legacy']));
  writeFileSync(seen, JSON.stringify({ PreToolUse: old }));
  const check = () => runDoctor({ home: box.home, workspace: box.workspace, sessionId: 'fixture-current' }).checks.find(c => c.id === 'hooks.model');
  assert.equal(check()?.level, 'WARN');
  const invoke = host => handle('PreToolUse', { cwd: box.workspace, conversationId: 'fixture-current', ...host,
    toolCall: { name: 'run_command', args: { CommandLine: 'lazyel open demo', modelName: 'untrusted' } } }, { LAZYEL_HOME: box.home });
  invoke({ modelName: 'fixture-host-model' });
  assert.equal(takeSession(box.home, 'open').model, 'fixture-host-model');
  assert.equal(check().level, 'PASS');
  assert.match(check().message, /PreToolUse\.modelName/);
  invoke({});
  assert.equal(takeSession(box.home, 'open').model, null);
  assert.equal(check().level, 'WARN');
  assert.doesNotMatch(readFileSync(seen, 'utf8'), /fixture-host-model|untrusted|lazyel open demo/);
});
