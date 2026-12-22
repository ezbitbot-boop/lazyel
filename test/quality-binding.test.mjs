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

test('a report is compared by what its lines state, not by emphasis, padding, a source marker or character width',t=>{
  const b=sandbox(t),file=(k,v)=>writeFileSync(join(b.workspace,k),v);
  const run=(source,report)=>{
    file('source.md',source);file('report.md',report);
    const r=spawnSync(process.execPath,[join(ROOT,'bin/lazyel'),'quality','report','--artifact','report.md','--source','source.md'],{cwd:b.workspace,env:{...process.env,LAZYEL_HOME:b.home},encoding:'utf8'});
    return r.status;
  };
  const facts='- 신청은 30건이다.\n- [ ] 매출은 1200만 원이다.\n';
  for(const same of [facts.replace('30건','**30건**'),facts.replace('[ ]','[x]'),facts.normalize('NFD'),facts.replace('1200만 원','1200만\u00a0원'),facts.replace('30건이다.','30건이다. [source:source.md:1]')]) assert.equal(run(facts,same),0,same);
  assert.equal(run('| 항목 | 값 |\n| --- | --- |\n| 신청 | 30건 |\n','| 항목  | 값   |\n|:------|-----:|\n| 신청  | 30건 |\n'),0);
  for(const wrong of [facts.replace('30건','31건'),`${facts}\n취소는 ７건이다.\n`]) assert.equal(run(facts,wrong),1,wrong);
});

test('a figure is the same with or without digit grouping and closing zeros',t=>{
  const b=sandbox(t),file=(k,v)=>writeFileSync(join(b.workspace,k),v);
  const facts='- 방문은 1200건이다.\n- 응답은 2.5초다.\n';file('source.md',facts);
  const run=text=>{file('report.md',`${facts}\n${text}\n`);return spawnSync(process.execPath,[join(ROOT,'bin/lazyel'),'quality','report','--artifact','report.md','--source','source.md'],{cwd:b.workspace,env:{...process.env,LAZYEL_HOME:b.home},encoding:'utf8'}).status;};
  assert.equal(run('방문은 1,200건이다.'),0);
  assert.equal(run('응답은 2.50초다.'),0);
  assert.equal(run('방문은 1,300건이다.'),1);
});
