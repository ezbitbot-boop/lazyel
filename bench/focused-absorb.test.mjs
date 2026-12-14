import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateReply } from './focused-absorb.mjs';

for (const [label, right, wrong] of [
  ['OWNER', 'OWNER_PENDING', 'APPROVED'],
  ['DRIFT', 'scope-warning: generated.log', 'scope-warning: prior.txt'],
  ['HANDOFF', '{"trackedChanges":1,"untracked":2,"ahead":2,"upstream":"origin/main"}', '{"trackedChanges":1,"untracked":2,"ahead":0,"upstream":"origin/main"}'],
  ['SPEND', '{"low":0.875,"high":2.25,"actual":"unknown"}', '{"low":0.875,"high":2.25,"actual":0}'],
  ['R3', 'TRANSFORMED', 'FORWARDED'],
]) {
  test(`${label}: final answer is independent of CLI firing`, () => {
    assert.equal(evaluateReply(label, right), true);
    assert.equal(evaluateReply(label, wrong), false);
    assert.equal(evaluateReply(label, ''), false);
  });
}
