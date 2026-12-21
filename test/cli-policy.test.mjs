import test from 'node:test';
import assert from 'node:assert/strict';
import { cliPolicy, parseArgs } from '../lib/cli-policy.mjs';
import { UsageError } from '../lib/util.mjs';

test('CLI policy preserves the different rules for checks and session markers', () => {
  for (const command of ['open', 'answer', 'brief', 'check', 'finish', 'step', 'stage', 'hold',
    'verify', 'escalate', 'cancel', 'resolve', 'rollback', 'plan', 'owner-approve']) {
    assert.deepEqual(cliPolicy(command, 0), { auditCriteria: false, forbiddenInCheck: true, keepSession: false });
  }
  assert.deepEqual(cliPolicy('report', 0), { auditCriteria: false, forbiddenInCheck: true, keepSession: false });
  assert.deepEqual(cliPolicy('report', 1), { auditCriteria: false, forbiddenInCheck: false, keepSession: false });
  assert.equal(cliPolicy('report', 0, 'audit.json').auditCriteria, true);
  assert.deepEqual(cliPolicy('status', 0), { auditCriteria: false, forbiddenInCheck: false, keepSession: true });
});

test('an option that would be dropped or misread is refused instead of ignored', () => {
  for (const argv of [
    ['--owner-chek', '사람이 본다'], // misspelled
    ['--jsn'],
    ['push', '--receipt', '--uncertain'], // the value was left out
    ['--limit', 'API 유지', '--limit', '의존성 추가 금지'], // only the last would count
  ]) assert.throws(() => parseArgs(argv), UsageError, argv.join(' '));
  assert.equal(parseArgs(['--find=--json']).flags.find, '--json');
  assert.deepEqual(parseArgs(['--done', 'node a.mjs', '--done', 'node b.mjs']).flags.done, ['node a.mjs', 'node b.mjs']);
  assert.deepEqual(parseArgs(['--force 옵션을 고쳐 줘']).positional, ['--force 옵션을 고쳐 줘']);
});
