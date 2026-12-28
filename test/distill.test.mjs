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

test('a short write never exposes a partial approved script and a retry can finish', async t => {
  const { default:fs } = await import('node:fs');
  const { syncBuiltinESMExports } = await import('node:module');
  const { saveProposal } = await import('../lib/distill.mjs');
  const { makeProposals } = await import('../lib/distill-template.mjs');
  const b = sandbox(t);
  const [p] = makeProposals([1,2,3].map(i => ({ id:'20261111-111111-000' + i, commands:['node --test smoke.test.mjs','node --check main.mjs'] })));
  writeFileSync(join(b.home, 'distill-approvals.json'), JSON.stringify({ approvals:[{ workspace:b.workspace, pin:p.digest }] }));
  const write = fs.writeFileSync;
  const mock = t.mock.method(fs, 'writeFileSync', (fd, body) => {
    write(fd, body.slice(0, body.lastIndexOf('node --check')));
    throw Object.assign(new Error('disk full'), { code:'ENOSPC' });
  });
  syncBuiltinESMExports();
  try { assert.throws(() => saveProposal(b, p), { code:'ENOSPC' }); }
  finally { mock.mock.restore(); syncBuiltinESMExports(); }
  assert.deepEqual(fs.readdirSync(join(b.workspace, 'scripts')), []);
  assert.equal(saveProposal(b, p), p.path);
  assert.equal(readFileSync(join(b.workspace, p.path), 'utf8'), p.body);
});
