import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {context,sandbox} from '../fixtures/kit.mjs';
import {triageRepairs} from '../lib/repair-triage.mjs';

function triage(t,files,attempts) {
  const box=sandbox(t); mkdirSync(join(box.workspace,'logs'));
  for (const [name,text] of Object.entries(files)) writeFileSync(join(box.workspace,'logs',name),text);
  writeFileSync(join(box.workspace,'repairs.json'),JSON.stringify({check:'node --test',attempts}));
  return triageRepairs(context(box),'repairs.json');
}
const premise='parseLine drops the trailing comma';
const enoent="Error: ENOENT: no such file or directory, open 'data/orders.csv'\n";

test('two patches on one premise with the product reproducing stop a third repair', t=>{
  const r=triage(t,{'a.log':'not ok 3 - total: expected 42, got 41\n','b.log':'not ok 3 - total: expected 42, got 40\n','ok.log':'ok 1\n'},[
    {id:'r1',premise,exit:1,log:'logs/a.log',control:{exit:0,log:'logs/ok.log'}},
    {id:'r2',premise:' ParseLine  drops the trailing comma',exit:1,log:'logs/b.log',control:{exit:0,log:'logs/ok.log'}}]);
  assert.deepEqual([r.boundary,r.repeats,r.decision],['product',2,'change-premise']);
});

test('the same message on a broken runner is a different failure and is not blocked as a repeat', t=>{
  const r=triage(t,{'a.log':enoent,'b.log':enoent,'ok.log':'ok 1\n','cwd.log':enoent},[
    {id:'r1',premise,exit:1,log:'logs/a.log',control:{exit:0,log:'logs/ok.log'}},
    {id:'r2',premise,exit:1,log:'logs/b.log',control:{exit:1,log:'logs/cwd.log'}}]);
  assert.deepEqual([r.attempts[0].boundary,r.boundary,r.repeats,r.decision],['product','runner',1,'fix-runner']);
});

test('HTTP refusals and quota codes halt repairs even without a reason phrase', t=>{
  for (const log of ['HTTP 429', 'HTTP/2 403', 'HTTP/1.1 401', '429 RESOURCE_EXHAUSTED', '{"code":"rate_limit_exceeded"}', 'quota_exceeded']) {
    const files = {'a.log':log, 'b.log':'check failed'};
    for (const attempt of [{log:'logs/a.log'}, {log:'logs/b.log',control:{exit:1,log:'logs/a.log'}}]) {
      const r = triage(t,files,[{id:'r1',premise,exit:1,...attempt}]);
      assert.deepEqual([r.boundary,r.decision],['permission','halt'],log);
    }
  }
  for (const log of ['not ok 429 - response mismatch', 'HTTP 503', 'HTTP 4290']) {
    const r = triage(t,{'a.log':log},[{id:'r1',premise,exit:1,log:'logs/a.log'}]);
    assert.equal(r.decision,'repair',log);
  }
});

test('a refusal halts at once; without a control the second repeat asks for the discriminating check', t=>{
  const refused=triage(t,{'q.log':'Error: usage limit reached (code=usage_limit_reached)\n'},[{id:'r1',premise,exit:1,log:'logs/q.log'}]);
  assert.deepEqual([refused.boundary,refused.decision],['permission','halt']);
  const files={'a.log':'not ok 1 - x\n'};
  assert.equal(triage(t,files,[{id:'r1',premise,exit:1,log:'logs/a.log'}]).decision,'repair');
  const twice=triage(t,files,[{id:'r1',premise,exit:1,log:'logs/a.log'},{id:'r2',premise,exit:1,log:'logs/a.log'}]);
  assert.deepEqual([twice.boundary,twice.repeats,twice.decision],['unknown',2,'discriminate']);
  assert.equal(triage(t,{'nf.log':'sh: vitest: not found\n'},[{id:'r1',premise,exit:127,log:'logs/nf.log'}]).decision,'fix-runner');
});

test('a product failure that mentions a refusal is the product when the control run passed', t=>{
  const files={'a.log':'FAIL guest page: expected 200, got 403 Forbidden\n','ok.log':'ok 1\n','no.log':'HTTP 403\n'};
  const one=control=>triage(t,files,[{id:'r1',premise,exit:1,log:'logs/a.log',...(control?{control}:{})}]);
  const passed=one({exit:0,log:'logs/ok.log'});
  assert.deepEqual([passed.boundary,passed.decision],['product','repair']);
  // No control, a control that failed as well, or one that was refused itself: still a refusal.
  for (const control of [null,{exit:1,log:'logs/ok.log'},{exit:0,log:'logs/no.log'}]) assert.equal(one(control).decision,'halt');
});

test('a later successful control cannot identify the cause in a different log', t => {
  const result = triage(t, {'earlier.log':enoent, 'latest.log':enoent}, [
    {id:'before',premise,exit:1,log:'logs/earlier.log'},
    {id:'after',premise,exit:1,log:'logs/latest.log',control:{exit:0}},
  ]);
  assert.deepEqual(result.attempts.map(row => row.boundary), ['unknown','product']);
  assert.equal(result.repeats, 1);
  assert.equal(result.decision, 'repair');
});
