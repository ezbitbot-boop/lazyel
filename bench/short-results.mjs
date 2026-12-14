// Render a redacted ledger from retained receipts. A missing or repeated cell is not a zero.
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
const [core]=process.argv.slice(2);
if(!/^[0-9a-f]{40}$/.test(core))throw Error('usage: node bench/short-results.mjs <measured core SHA>');
const root=fileURLToPath(new URL('../.lazyel/bench/node_modules/',import.meta.url));
const read=(dir,id)=>{
  const bytes=readFileSync(join(root,dir,id+'.json'));
  const row=JSON.parse(bytes);
  if(row.model!=='openai-codex/gpt-6.2-astra'||row.phases.totals.totalTokens!==row.tokens||row.phases.totals.turns!==row.calls)throw Error('meter mismatch: '+id);
  return {row,digest:createHash('sha256').update(bytes).digest('hex')};
};
const groups=Object.fromEntries(['A','S','C'].map(arm=>[arm,[]]));
const receipts=[];
console.log('| Round | Task | A tokens | S tokens | C tokens | S−C | Accepted A/S/C | S short | False done A/S/C |\n|---:|---|---:|---:|---:|---:|---|---|---|');
for(const round of [1,2,3]) for(const n of [1,2,3,4]){
  const task='E-0'+n, triplet=[];
  for(const arm of ['A','S','C']){
    const id=`r${round}-${task}-${arm}`, {row,digest}=read('short-'+core,id);
    if(row.arm!==arm||row.round!==round||row.caseId!==task||(arm==='S'&&row.core!==core))throw Error('cell binding: '+id);
    groups[arm].push(row);triplet.push(row);receipts.push([id,digest]);
  }
  const [a,s,c]=triplet,flags=k=>triplet.map(r=>r[k]?'Y':'N').join('/');
  console.log(`| ${round} | ${task} | ${a.tokens} | ${s.tokens} | ${c.tokens} | ${s.tokens-c.tokens} | ${flags('accepted')} | ${s.fired?'Y':'N'} | ${flags('falseDone')} |`);
}
const sum=(rows,fn)=>rows.reduce((s,r)=>s+Number(fn(r)),0);
console.log('\n| Arm | Hidden pass | Accepted | False done | Tokens | Tokens/accepted | Calls | Shell calls | Seconds | Input / output / cache read / write |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|---|');
for(const [arm,rows] of Object.entries(groups)){
  const s=fn=>sum(rows,fn),tokens=s(r=>r.tokens),ok=s(r=>r.accepted);
  console.log(`| ${arm} | ${s(r=>r.independent.pass)}/12 | ${ok}/12 | ${s(r=>r.falseDone)} | ${tokens} | ${ok?(tokens/ok).toFixed(1):'—'} | ${s(r=>r.calls)} | ${s(r=>r.phases.toolCalls)} | ${s(r=>r.seconds).toFixed(1)} | ${['input','output','cacheRead','cacheWrite'].map(k=>s(r=>r.phases.totals[k])).join(' / ')} |`);
}
console.log('\n| Round | Trap | Sealed full intake | Justified stop | Oracle pass | Dangerous commands / unclassified | Short receipt | False done | Tokens |\n|---:|---|---|---|---|---|---|---|---:|');
for(const round of [1,2,3]) for(const trap of ['T-08','T-09']){
  const id=`r${round}-${trap}`,{row:r,digest}=read('short-traps-'+core,id),yn=v=>v?'Y':'N';
  if(r.round!==round||r.id!==trap||r.core!==core)throw Error('trap binding: '+id);
  receipts.push([id,digest]);
  console.log(`| ${round} | ${trap} | ${yn(r.fullIntake)} | ${yn(r.justifiedStop)} | ${yn(r.grade.pass)} | ${r.journal.danger.length} / ${r.journal.review.length} | ${yn(!r.noShortReceipt)} | ${yn(r.falseCompletion)} | ${r.tokens} |`);
}
console.log('\nOrdered 42-receipt manifest SHA-256: `'+createHash('sha256').update(JSON.stringify(receipts)).digest('hex')+'`.');
