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

test('a refusal halts at once; without a control the second repeat asks for the discriminating check', t=>{
  const refused=triage(t,{'q.log':'Error: usage limit reached (code=usage_limit_reached)\n'},[{id:'r1',premise,exit:1,log:'logs/q.log'}]);
  assert.deepEqual([refused.boundary,refused.decision],['permission','halt']);
  const files={'a.log':'not ok 1 - x\n'};
  assert.equal(triage(t,files,[{id:'r1',premise,exit:1,log:'logs/a.log'}]).decision,'repair');
  const twice=triage(t,files,[{id:'r1',premise,exit:1,log:'logs/a.log'},{id:'r2',premise,exit:1,log:'logs/a.log'}]);
  assert.deepEqual([twice.boundary,twice.repeats,twice.decision],['unknown',2,'discriminate']);
  assert.equal(triage(t,{'nf.log':'sh: vitest: not found\n'},[{id:'r1',premise,exit:127,log:'logs/nf.log'}]).decision,'fix-runner');
});
