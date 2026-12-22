import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {goldenPlan} from '../lib/refactor-plan.mjs';
import {ROOT,sandbox} from '../fixtures/kit.mjs';
const cli=(b,...args)=>spawnSync(process.execPath,[join(ROOT,'bin/lazyel'),...args],{cwd:b.workspace,env:{...process.env,LAZYEL_HOME:b.home,LAZYEL_HEADLESS:'1',LAZYEL_SESSION_MODEL:'openai-codex/gpt-6.2-astra',NODE_TEST_CONTEXT:undefined},encoding:'utf8'});
function seed(b){writeFileSync(join(b.workspace,'main.mjs'),`process.stdout.write('A\\n');`);writeFileSync(join(b.workspace,'verify.mjs'),`import fs from 'node:fs';if(!fs.readFileSync('main.mjs','utf8').includes('const text'))process.exitCode=1;`);writeFileSync(join(b.home,'approved-checks.json'),JSON.stringify({[b.workspace]:['node main.mjs']}));}
const brief=['--goal','keep the output exact','--scope','main.mjs','--done','node verify.mjs'];
test('one-byte drift fails finish even though unit check passes; restoring bytes seals metrics and a green checkpoint',t=>{
 const b=sandbox(t);seed(b);const o=cli(b,'open','refactor main.mjs',...brief,'--golden','node main.mjs');assert.equal(o.status,0,o.stdout);const id=/실행 (\S+) 열림/.exec(o.stdout)[1], dir=join(b.workspace,'.lazyel/runs',id);
 assert.ok(existsSync(join(dir,'golden')));writeFileSync(join(b.workspace,'main.mjs'),`const text='A';process.stdout.write(text);`);
 const red=cli(b,'check');assert.notEqual(red.status,0,red.stdout);assert.ok(!existsSync(join(dir,'refactor-green.json')));
 writeFileSync(join(b.workspace,'main.mjs'),`const text='A\\n';process.stdout.write(text);`);const green=cli(b,'check');assert.equal(green.status,0,green.stdout);assert.ok(existsSync(join(dir,'refactor-green.json')));
 const steps=readFileSync(join(dir,'steps.jsonl'),'utf8').trim().split('\n').map(JSON.parse);assert.ok(steps.some(s=>s.type==='refactor-metrics'&&s.delta));assert.ok(steps.some(s=>s.type==='check'&&s.cmd.includes('refactor compare')&&s.verdict==='failed'));
});
test('workspace golden.md is data, not consent; unrelated work does not capture or execute it',t=>{
 const b=sandbox(t);seed(b);mkdirSync(join(b.workspace,'.lazyel'));writeFileSync(join(b.workspace,'.lazyel/golden.md'),'```golden\nnode denied.mjs\n```\n');writeFileSync(join(b.workspace,'denied.mjs'),`import fs from 'node:fs';fs.writeFileSync('touched','x');`);
 const no=cli(b,'open','refactor main.mjs',...brief);assert.notEqual(no.status,0);assert.ok(!existsSync(join(b.workspace,'touched')));
 const b2=sandbox(t);seed(b2);mkdirSync(join(b2.workspace,'.lazyel'));writeFileSync(join(b2.workspace,'.lazyel/golden.md'),'```golden\nnode denied.mjs\n```\n');const other=cli(b2,'open','main.mjs 오타 수정',...brief);assert.equal(other.status,0,other.stdout);const id=/실행 (\S+) 열림/.exec(other.stdout)[1];assert.ok(!existsSync(join(b2.workspace,'.lazyel/runs',id,'golden')));
});
test('work that rules a refactor out needs no golden approval; one in another word form does, and golden.md may carry a title',t=>{
 const b=sandbox(t);seed(b);mkdirSync(join(b.workspace,'.lazyel'));
 writeFileSync(join(b.workspace,'.lazyel/golden.md'),'# 골든\n\n```golden\nnode main.mjs \n\n```\n');
 const approve=(...cmds)=>writeFileSync(join(b.home,'approved-checks.json'),JSON.stringify({[b.workspace]:cmds}));approve();
 const plan=task=>goldenPlan({workspace:b.workspace,home:b.home,config:{ok:true}},{task,classification:{kinds:['implement'],protected:{is:false}}});
 for(const task of ['리팩터링하지 말고 오타만 고쳐 줘','Fix the typo without refactoring'])assert.equal(plan(task),null,task);
 for(const task of ['main.mjs를 리팩터링해 줘','migrating the data layer'])assert.throws(()=>plan(task),/approved-checks\.json/,task);
 approve('node main.mjs');
 assert.deepEqual(plan('main.mjs를 리팩터링해 줘'),['node main.mjs']);
});
