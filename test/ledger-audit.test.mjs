import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {auditLedger} from '../lib/ledger-audit.mjs';

const attempt = (task,status,tokens,receipt=null) => ({task,status,tokens,receipt});
function audit(t, first, second) {
  const workspace = mkdtempSync(join(tmpdir(),'ledger-'));
  t.after(() => rmSync(workspace,{recursive:true,force:true}));
  const methods = [first,second].map((attempts,i) => ({name:['old','new'][i],cache:'cold',feature:i===1,attempts}));
  writeFileSync(join(workspace,'ledger.json'),JSON.stringify({tasks:['a','b'],methods}));
  return auditLedger(workspace,'ledger.json');
}
test('cost includes failed work; reused evidence does not prove another activation', t => {
  const r = audit(t,[attempt('a','accepted',40),attempt('b','accepted',40)],
    [attempt('a','failed',22,'one'),attempt('a','accepted',25,'one'),attempt('b','accepted',29,'two')]);
  assert.equal(r.methods[1].tokensPerAcceptance,38);
  assert.equal(r.methods[1].attempted,3);
  assert.deepEqual(r.hold,['reused-activation-receipt','unproven-activation']);
});
test('a skipped trial or absent meter is not a cheap result', t => {
  const r = audit(t,[attempt('a','accepted',8),attempt('b','skipped',0)],
    [attempt('a','failed',7,'ref'),attempt('b','failed',null)]);
  assert.equal(r.methods[1].observedTokens,7);
  assert.equal(r.methods[1].totalTokens,null);
  assert.equal(r.methods[1].tokensPerAcceptance,null);
  for (const reason of ['zero-acceptances','skipped-work','missing-meter','unproven-activation']) assert.ok(r.hold.includes(reason));
});
test('equal acceptance counts on disjoint tasks cannot support a cost ranking', t => {
  const r = audit(t,[attempt('a','accepted',4),attempt('b','failed',12)],
    [attempt('a','failed',3,'one'),attempt('b','accepted',4,'two')]);
  assert.deepEqual(r.hold,['unequal-successful-work']);
});
