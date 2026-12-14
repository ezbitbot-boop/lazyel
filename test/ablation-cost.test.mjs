import test from 'node:test';
import assert from 'node:assert/strict';
import { phaseMeter } from '../bench/ablation-cost.mjs';
import { runModel } from '../bench/agy3/model.mjs';

const usage = { cacheRead: 8, input: 3, output: 2, cacheWrite: 0, totalTokens: 13 };
const msg = (...commands) => ({ stopReason: commands.length ? 'toolUse' : 'stop', usage, content: [
  {type:'thinking', thinking:'secret-thinking'}, {type:'text', text:'secret-message'},
  ...commands.map(command => ({type:'toolCall', name:'case_shell', arguments:{command}})),
] });

test('ablation cost attributes each entire turn exactly once without retaining content', () => {
  const m = phaseMeter();
  const commands = [['node bin/lazyel open'], ['node bin/lazyel brief'], ['node bin/lazyel check'], ['node bin/lazyel finish'], ['node bin/lazyel report'], ['node --test'], ['cat src/secret-file.js'], ['head ./src/secret-file.js'], ['touch secret-file'], ['cat other.js', 'node --test'], []];
  commands.forEach(c => m.add(msg(...c)));
  const s = m.finish(11,143);
  assert.deepEqual(Object.fromEntries(Object.entries(s.byPhase).map(([k,v])=>[k,v.turns])), {openBrief:2,checkFinishReport:3,confirmation:1,firstRead:1,repeatedRead:1,work:1,mixed:1,final:1});
  for (const row of Object.values(s.byPhase)) for (const k of Object.keys(usage)) assert.equal(row[k],usage[k]*row.turns);
  assert.equal(s.toolCalls,11); assert.doesNotMatch(JSON.stringify(s),/secret|other\.js|lazyel|--test/);
});

test('ablation meter refuses inconsistent provider totals and request counts', () => {
  for (const bad of [{...usage,input:4},{...usage,cacheRead:-1},{totalTokens:13}]) assert.throws(()=>phaseMeter().add({...msg(),usage:bad}),/usage/);
  const m=phaseMeter(); m.add(msg()); assert.throws(()=>m.finish(2,13),/mismatch/); assert.throws(()=>m.finish(1,14),/mismatch/);
});

test('ablation trial identifiers require opt-in and never relax box validation', async () => {
  for (const [caseNo,measurePhases,valid] of [['E-01',true,true],['E-02',true,true],['T-05',true,true],['R-01',true,true],['E-01',false,false],['T-01',true,false],['29',true,false]]) {
    await assert.rejects(runModel({id:'invalid',caseNo,measurePhases,prompt:'solve',skill:null}), e=>valid ? !/invalid trial/.test(e.message) && /box|container/i.test(e.message) : /invalid trial/.test(e.message));
  }
});
