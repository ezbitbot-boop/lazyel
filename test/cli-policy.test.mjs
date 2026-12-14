import test from 'node:test';
import assert from 'node:assert/strict';
import { cliPolicy } from '../lib/cli-policy.mjs';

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
