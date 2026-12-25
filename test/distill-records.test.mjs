import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, linkSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { context, fakeExec, NEON, sandbox } from '../fixtures/kit.mjs';
import { openRun, writeBrief, checkRun, reportRun } from '../lib/run.mjs';
import { sha256 } from '../lib/util.mjs';
import { distillRecords } from '../lib/distill-records.mjs';

const cmd = 'node --test';
function completed(ctx, command = cmd) {
  const found = openRun(ctx, {task:'실패하는 테스트를 고쳐 줘'});
  writeBrief(ctx, {goal:'repair tests', scope:'src/', done:[{cmd:command,expect:0}]});
  checkRun(ctx);
  assert.equal(reportRun(ctx).report.outcome.verdict,'verified');
  return found;
}

test('a later verified round supersedes an earlier failure and preserves brief order', t=>{
  const ctx=context(sandbox(t),{model:NEON,exec:fakeExec([{exit:1},{exit:0}])});
  const {run}=openRun(ctx,{task:'실패하는 테스트를 고쳐 줘'});
  const commands=['node --test a.test.mjs','node --test b.test.mjs'];
  writeBrief(ctx,{goal:'repair tests',scope:'src/',done:commands.map(cmd=>({cmd,expect:0}))});
  checkRun(ctx);
  checkRun(ctx);
  assert.equal(reportRun(ctx).report.outcome.verdict,'verified');
  assert.deepEqual(distillRecords(ctx),[{id:run.id,commands}]);
});
function rewrite(dir, edit) {
  const file = join(dir,'steps.jsonl'), meta = join(dir,'run.json');
  const steps = readFileSync(file,'utf8').trimEnd().split('\n').map(JSON.parse);
  const run = JSON.parse(readFileSync(meta,'utf8'));
  edit(steps,run);
  let prev = '0';
  for (const step of steps) {
    delete step.h;
    step.prev = prev;
    prev = step.h = sha256(prev + JSON.stringify(step)).slice(0,16);
  }
  run.head = {n:steps.length,h:prev};
  writeFileSync(file,steps.map(s=>JSON.stringify(s)).join('\n')+'\n');
  writeFileSync(meta,JSON.stringify(run));
}

test('only distinctly identified closed runs from this workspace supply check commands', t => {
  const ctx = context(sandbox(t),{model:NEON});
  const first = completed(ctx), second = completed(ctx);
  const foreign = completed(context(sandbox(t),{model:NEON}));
  cpSync(foreign.dir,join(ctx.workspace,'.lazyel/runs',foreign.run.id),{recursive:true});
  cpSync(first.dir,join(ctx.workspace,'.lazyel/runs','20000101-000000-abcd'),{recursive:true});
  openRun(ctx,{task:'실패하는 테스트를 고쳐 줘'});
  assert.deepEqual(distillRecords(ctx),[first,second].map(({run})=>({id:run.id,commands:[cmd]})));
});

for (const [reason, edit] of [
  ['missing close',steps=>steps.pop()],
  ['unverified close',steps=>{steps.at(-1).outcome='failed';}],
  ['unbound legacy open',steps=>{delete steps[0].workspaceDigest;}],
  ['protected opening',(steps,run)=>{steps[0].facts.protected=run.classification.protected.is=true;}],
  ['mismatched brief',(steps,run)=>{run.brief.done[0].cmd='node different.mjs';}],
  ['mismatched check',steps=>{steps.find(s=>s.type==='check').cmd='node different.mjs';}],
  ['nonlocal log path',steps=>{steps.find(s=>s.type==='check').log='../outside';}],
  ['redacted receipt',steps=>{steps.find(s=>s.type==='check').redacted=1;}],
  ['later failed check',steps=>{const i=steps.length-1; steps.splice(i,0,{...steps[i-1],id:`s${i+1}`,exit:1,verdict:'failed',log:'logs/check-2.log'});steps.at(-1).id=`s${i+2}`;}],
]) test(`rejects ${reason} even with a matching chain tip`,t=>{
  const ctx=context(sandbox(t),{model:NEON}), {dir}=completed(ctx);
  rewrite(dir,edit);
  assert.deepEqual(distillRecords(ctx),[]);
});

for (const kind of ['broken chain','log tamper','symlink','hardlink','linked ancestor']) test(`rejects ${kind}`,t=>{
  const box=sandbox(t), ctx=context(box,{model:NEON}), {dir}=completed(ctx);
  const file=join(dir,'steps.jsonl'), outside=join(box.dir,'outside');
  if(kind==='broken chain') writeFileSync(file,readFileSync(file,'utf8').replace('"type":"check"','"type":"altered"'));
  if(kind==='log tamper') writeFileSync(join(dir,'logs/check-1.log'),'changed');
  if(kind==='hardlink') linkSync(file,outside);
  if(kind==='symlink') {renameSync(file,outside);symlinkSync(outside,file);}
  if(kind==='linked ancestor') {const state=join(ctx.workspace,'.lazyel');renameSync(state,outside);symlinkSync(outside,state);}
  assert.deepEqual(distillRecords(ctx),[]);
});

test('a record too large to be read whole supplies nothing, the same record of a readable size does',t=>{
  for (const [size,found] of [[1024,1],[2*1024*1024,0]]) {
    const ctx=context(sandbox(t),{model:NEON}), {dir}=completed(ctx);
    rewrite(dir,steps=>{steps[0].note='x'.repeat(size);});
    assert.equal(distillRecords(ctx).length,found,`${size}`);
  }
});
