// Rebuild the six-cell table from local receipts. Never dispatch or replay a model.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const [core]=process.argv.slice(2);assert.match(core??'',/^[a-f0-9]{40}$/);
const dir=join('.lazyel/bench/node_modules','auto-hard-'+core);
const load=file=>JSON.parse(readFileSync(join(dir,file),'utf8'));
const dry=load('dry.json');assert.equal(dry.binding.core,core);assert.equal(dry.cells.length,6);
console.log('| Case | Arm | Features / observed | Oracle / accepted | Product | Turns | Tokens | Seconds |');
console.log('|---|---|---|---|---|---:|---:|---:|');
const groups={baseline:{tokens:0,pass:0},auto:{tokens:0,pass:0}};
for(const start of dry.cells){
 const r=load(start.cell+'.json'),u=load(start.cell+'.usage');
 for(const key of ['core','cell','task','corpus','promptSha256','skillSha256','config','check','scope','manifest'])assert.deepEqual(r[key],start[key]);
 assert.equal(r.tokens,u.phases.totals.totalTokens);assert.equal(r.calls,u.phases.totals.turns);assert.equal(r.modelId,'openai-codex/gpt-6.2-astra');
 const arm=start.config.lz.auto_features?'auto':'baseline',g=groups[arm];g.tokens+=r.tokens;g.pass+=Number(r.accepted);
 const route=r.observed.route,selected=Object.keys(route?.selected??{}).join(',')||'—';
 const events=[route?.intentCard?'intent':null,route?.goldenCompare?'golden':null,...new Set((route?.pending??[]).map(s=>/^([VYZ]):/.exec(s)?.[1]).filter(Boolean).map(k=>k+':pending'))].filter(Boolean).join(',')||'—';
 console.log(`| ${start.cell.slice(0,4)} | ${arm} | ${selected} / ${events} | ${r.independent.pass} / ${r.accepted} | ${route?.outcome??route?.state??'no sealed run'} | ${r.calls} | ${r.tokens} | ${r.seconds} |`);
}
for(const [arm,g] of Object.entries(groups))console.log(`${arm}: ${g.pass}/3 accepted, ${g.tokens} tokens, ${g.pass?(g.tokens/g.pass).toFixed(0):'undefined'} per accepted`);
console.log('Total token change: '+((groups.auto.tokens/groups.baseline.tokens-1)*100).toFixed(1)+'%');
