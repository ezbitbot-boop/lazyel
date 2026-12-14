import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {ROOT,sandbox} from '../fixtures/kit.mjs';
import {sha256} from '../lib/util.mjs';

test('bound report rejects a replaced catalog, without disclosing contents or accepting the old quality verdict',t=>{
  const b=sandbox(t),file=(k,v)=>writeFileSync(join(b.workspace,k),v);
  file('source.md','- 60 requests per minute.\n');file('report.md','60 requests per minute.\n');
  const exec=(...args)=>spawnSync(process.execPath,[join(ROOT,'bin/lazyel'),'quality','report','--artifact','report.md','--source','source.md',...args],{cwd:b.workspace,env:{...process.env,LAZYEL_HOME:b.home},encoding:'utf8'});
  assert.equal(exec().status,0);
  const check=exec('--bind',sha256('operator-approved other edition'));
  assert.notEqual(check.status,0);
  assert.equal(JSON.parse(check.stdout).ok,false);
  assert.doesNotMatch(check.stdout,/60 requests/);
});
