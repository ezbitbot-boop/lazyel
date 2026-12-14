import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,writeFileSync,readFileSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {ROOT,sandbox} from '../fixtures/kit.mjs';
const cli=(b,...args)=>spawnSync(process.execPath,[join(ROOT,'bin/lazyel'),...args],{cwd:b.workspace,env:{...process.env,LAZYEL_HOME:b.home,LAZYEL_HEADLESS:'1',NODE_TEST_CONTEXT:undefined},encoding:'utf8'});
test('preview never writes; applying requires the independently pinned proposal and cannot overwrite',async t=>{
  const b=sandbox(t);const preview=cli(b,'distill','--json');assert.equal(preview.status,0,preview.stdout);assert.deepEqual(JSON.parse(preview.stdout).proposals,[]);
  const {saveProposal}=await import('../lib/distill.mjs');const ctx={home:b.home,workspace:b.workspace};
  const {makeProposals}=await import('../lib/distill-template.mjs');const [p]=makeProposals(['20261111-111111-0001','20261111-111111-0002','20261111-111111-0003'].map(id=>({id,commands:['node --test smoke.test.mjs','node --check main.mjs']})));assert.ok(p);
  const path=join(b.workspace,p.path);assert.throws(()=>saveProposal(ctx,p));assert.ok(!existsSync(path));
  writeFileSync(join(b.home,'distill-approvals.json'),JSON.stringify({approvals:[{workspace:b.workspace,pin:p.digest}]}));
  assert.equal(saveProposal(ctx,p),p.path);assert.equal(readFileSync(path,'utf8'),p.body);assert.throws(()=>saveProposal(ctx,p));
  const b2=sandbox(t);writeFileSync(join(b2.home,'distill-approvals.json'),JSON.stringify({approvals:[{workspace:b2.workspace,pin:p.digest}]}));mkdirSync(join(b2.home,'elsewhere'));symlinkSync(join(b2.home,'elsewhere'),join(b2.workspace,'scripts'),'dir');assert.throws(()=>saveProposal({home:b2.home,workspace:b2.workspace},p));
});
