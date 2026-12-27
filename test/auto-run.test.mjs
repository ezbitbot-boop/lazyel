import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {sandbox,context, fakeExec} from '../fixtures/kit.mjs';
import {openRun,writeBrief,readSteps,reportRun,checkRun} from '../lib/run.mjs';
import {computeOutcome} from '../lib/report.mjs';

const spec={goal:'preserve behavior',scope:'src/',done:[{cmd:'node --test',expect:0}]};
test('W is opt-in: a hard implementation gets the intent card only when lz.features lists W',t=>{
 for(const [cfg,on] of [[{},false],[{features:['W']},true],[{auto_features:false,features:['W']},false]]){
  const b=sandbox(t,{userConfig:{lz:cfg}});const c=context(b);c.env={...c.env,LAZYEL_HEADLESS:'1'};
  const f=openRun(c,{task:'Implement the parser in one file.',flags:{kinds:['implement'],risk:'high'}});
  assert.equal(f.run.classification.shape,'hard');
  const r=writeBrief(c,spec);assert.equal(existsSync(join(f.dir,'intent.md')),on);assert.equal(!!r.run.autoFeatures?.W,on);
  assert.ok(!r.run.autoFeatures?.T&&!r.run.autoFeatures?.U);
 }
});
test('an automatic refactor with no approved golden entry points cannot claim preserved behavior',t=>{
 const b=sandbox(t),c=context(b,{exec:fakeExec([{exit:0,output:'pass'}])});c.env={...c.env,LAZYEL_HEADLESS:'1'};
 const f=openRun(c,{task:'Refactor the parser, preserve behavior.'});writeBrief(c,spec);
 assert.ok(f.run.autoFeatures.M);checkRun(c);const r=reportRun(c);
 assert.notEqual(r.report.outcome.verdict,'verified');assert.match(r.report.text,/golden|골든/);
});
test('L is opt-in: existing scenarios are selected only when lz.features lists L',t=>{
 for(const [cfg,on] of [[{},false],[{features:['L']},true]]){
  const b=sandbox(t,{userConfig:{lz:cfg}});mkdirSync(join(b.workspace,'.lazyel/scenarios'),{recursive:true});writeFileSync(join(b.workspace,'.lazyel/scenarios','cli.md'),'```scenario\nrun node --version\nexpect v\n```\n');
  const c=context(b),f=openRun(c,{task:'Fix a typo in src/value.mjs.'});assert.equal(!!f.run.autoFeatures?.L,on);
  assert.equal(readSteps(f,c.home).steps.some(s=>s.type==='auto-features'&&s.selected.L),on);
 }
});
test('default automatic selection keeps only V and M; Y and Z need lz.features',t=>{
 const task='Refactor the parser and write a quantitative report in result.md. Reproduce the failure from incident.tap using the reference repo ../ref';
 for(const [cfg,keys] of [[{},['M','V']],[{features:['Y','Z']},['M','V','Y','Z']]]){
  const c=context(sandbox(t,{userConfig:{lz:cfg}}));c.env={...c.env,LAZYEL_HEADLESS:'1'};
  const f=openRun(c,{task});assert.deepEqual(Object.keys(f.run.autoFeatures??{}).sort(),keys);
 }
});
test('a green command without its sealed feature review is not proof of a report',t=>{
 const c=context(sandbox(t));c.env={...c.env,LAZYEL_HEADLESS:'1'};
 const f=openRun(c,{task:'Write a quantitative report in result.md.'});
 writeBrief(c,{goal:'report facts',scope:'result.md',done:[{cmd:'node verify.mjs',expect:0}]});
 const {run,results}=checkRun(c), steps=readSteps({dir:f.dir,run},c.home).steps.filter(s=>s.type!=='feature-review');
 const result=computeOutcome(run,steps);
 assert.ok(results.length);assert.notEqual(result.verdict,'verified');
 assert.ok(result.unverified.some(item=>item.name==='자동 기능'&&item.reason.includes('확인 기록')));
});

test('G requires a sealed comparison before hard implementation only when selected',t=>{
 for (const [sketch,hard] of [[true,true],[true,false],[false,true]]) {
  const b=sandbox(t,{userConfig:{lz:{sketch}}}),c=context(b,{realTree:true});c.env={...c.env,LAZYEL_HEADLESS:'1'};
  const f=openRun(c,{task:'Implement a parser.',flags:{kinds:['implement'],risk:hard?'high':'low'}});
  assert.equal(!!f.run.autoFeatures?.G,sketch&&hard);
  if (!(sketch&&hard)) {assert.equal(writeBrief(c,spec).run.brief.sketch,undefined);continue;}
  assert.throws(()=>writeBrief(c,spec),/골격|skeleton/);
  const r=writeBrief(c,{...spec,sketch:{a:'tokenize all rows\nparse tokens',b:'stream each record\nparse incremental tokens',choose:'B',why:'Bounds working memory.'}});
  assert.match(r.run.brief.sketch,/Bounds working memory/);
  r.run.brief.sketch='changed';
  const outcome=computeOutcome(r.run,readSteps(r,c.home).steps);
  assert.notEqual(outcome.verdict,'verified');assert.match(JSON.stringify(outcome.unverified),/골격|브리프|원장/);
 }
});
test('G cannot backdate a comparison after editing the workspace',t=>{
 const b=sandbox(t,{userConfig:{lz:{sketch:true}}}),c=context(b,{realTree:true});c.env={...c.env,LAZYEL_HEADLESS:'1'};
 openRun(c,{task:'Implement a parser.',flags:{kinds:['implement'],risk:'high'}});
 writeFileSync(join(b.workspace,'parser.mjs'),'export const parse=()=>1;');
 assert.throws(()=>writeBrief(c,{...spec,sketch:{a:'parse all',b:'parse one',choose:'B',why:'Shorter buffer.'}}),/시작 상태/);
});
