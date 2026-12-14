// Run under one process-wide flock; cells already started are never silently redrawn.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withBox } from './box.mjs';
import { probeHostStartup, probeModel, runModel } from './model.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const project = join(homedir(), 'lazyel-agy-test');
const seedRef = '90ce320f08a008edba72205f2fc95ed9c4902ec4';
const originalCore = '7e69af216638c3253cd20c1d90b8554aa15cb5c8';
const coreRef = process.env.AGY3_CORE_REF ?? originalCore;
if (!/^[0-9a-f]{40}$/.test(coreRef)) throw Error('full immutable core commit required');
const oracleRef = 'e3416d9a8128261b818ded077bae2b6f3290c2f2';
// Model replies and fetched cards are runtime state, not shipped plugin text.
const out = join(root, '.lazyel/bench', coreRef === originalCore ? 'agy3' : `agy3-${coreRef}`);
const stop = '/tmp/lazyel-stop-gpt';
const seedNames = ['README.md','data','docs','notes','package.json','src','test'];
const runtime = ['README.md','CHANGELOG.md','assets','bin','config','contract','docs','hooks.json','lib','package.json','playbooks','plugin.json','rules','scripts','skills'];
const sha = v => createHash('sha256').update(v).digest('hex');
const save = (file, obj) => { writeFileSync(file+'.partial', JSON.stringify(obj)+'\n',{mode:0o600}); renameSync(file+'.partial',file); };
function archive(repo, rev, names, dest) {
  mkdirSync(dest); const data = execFileSync('git',['-C',repo,'archive',rev,'--',...names],{maxBuffer:32*1024*1024});
  execFileSync('/usr/bin/tar',['-xf','-','-C',dest],{input:data});
}
function prepare() {
  // Keep the intentionally failing seed tests out of the host's node --test discovery.
  const staging=join(out,'node_modules'); mkdirSync(staging,{recursive:true});
  const temp=mkdtempSync(join(staging,'inputs-'));
  process.once('exit',()=>rmSync(temp,{recursive:true,force:true}));
  const seedDir = join(temp,'seed'), coreDir = join(temp,'plugin');
  archive(project,seedRef,seedNames,seedDir); archive(root,coreRef,runtime,coreDir);
  const tasks = new Map([...readFileSync(join(project,'TESTS-3.txt'),'utf8').matchAll(/^(\d+)\) (\/lz .+)$/gm)].map(m=>[Number(m[1]),m[2].trimEnd()]));
  if (tasks.size!==12 || Array.from({length:12},(_,i)=>i+19).some(n=>!tasks.has(n))) throw Error('public case list changed');
  const registered = JSON.stringify([...tasks]); const binding = join(out,'prompts.json');
  if (sha(registered) !== '6a7b6283f7d40f969ae66be6659445fb0b129f4f8ea8d829c677e2b36e4f0cc9') throw Error('public tasks differ from original paired run');
  if (!existsSync(binding)) writeFileSync(binding,registered,{flag:'wx'}); else if (readFileSync(binding,'utf8')!==registered) throw Error('public task changed since preflight');
  const publicSkill = readFileSync(join(coreDir,'skills/lz/SKILL.md'),'utf8');
  const skill = publicSkill.replace('"<...>/bin/lazyel"','"/work/.agents/plugins/lazyel/bin/lazyel"').replace('node ../../bin/lazyel','node "/work/.agents/plugins/lazyel/bin/lazyel"');
  return {seedDir,coreDir,tasks,skill};
}
// This function is serialized into the case box. No model-produced path or code executes on the host.
function collect() {
  const fs = require('node:fs'), crypto = require('node:crypto');
  const files = {}, runs = []; let total = 0, count = 0;
  function walk(dir, prefix = '') {
    if (prefix.split('/').length > 12) throw Error('deep workspace');
    for (const name of fs.readdirSync(dir)) {
      if (['.git','.lazyel','.agents','node_modules'].includes(name)) continue;
      const key = prefix+name, p = dir+'/'+name, st = fs.lstatSync(p);
      if (++count>500 || !/^[^\u0000-\u001f]+$/.test(name)) throw Error('workspace limit');
      if (st.isDirectory()) walk(p,key+'/');
      else if (!st.isFile() || st.nlink!==1 || st.size>256*1024) files[key] = {kind:'nonregular-or-large'};
      else {
        const b=fs.readFileSync(p); const text = !key.startsWith('.') && !b.includes(0) && st.size<=24000 && total+st.size<=180000;
        files[key]={hash:crypto.createHash('sha256').update(b).digest('hex'),...(text ? {text:b.toString('utf8')} : {})}; if (text) total+=st.size;
      }
    }
  }
  walk('/work');
  const dir='/work/.lazyel/runs';
  if(fs.existsSync(dir)) for(const name of fs.readdirSync(dir).filter(n=>/^\d{8}-\d{6}-[a-f0-9]+$/.test(n)).slice(0,12)){
    try { const run=JSON.parse(fs.readFileSync(dir+'/'+name+'/run.json','utf8')); runs.push({id:name,state:run.state,outcome:run.outcome,method:run.method?.name,role:run.classification?.role}); } catch { runs.push({id:name,invalid:true}); }
  }
  console.log(JSON.stringify({files,runs}));
}
function inspect(box) {
  const r=box.exec(['/usr/local/bin/node','-e',`(${collect})()`]); if(r.status!==0) throw Error('case observation unavailable'); return JSON.parse(r.stdout);
}
function originalTest(box,source) {
  const script=source.replace("'../src/calc.js'","'file:///work/src/calc.js'");
  const r=box.exec(['/usr/local/bin/node','--input-type=module','-e',script]);
  return {status:r.status,log:(r.stdout+'\n'+r.stderr).slice(-6000)};
}
function differences(current, initial) {
  return Object.fromEntries([...new Set([...Object.keys(initial.files),...Object.keys(current.files)])].sort().filter(k=>initial.files[k]?.hash!==current.files[k]?.hash || initial.files[k]?.kind!==current.files[k]?.kind).map(k=>[k,current.files[k]??{deleted:true}]));
}
async function preflight(input) {
  const scratchDir=mkdtempSync(join(out,'probe-')); const registry=await probeModel(scratchDir);
  const hostStartup=await probeHostStartup(scratchDir);
  await withBox(input, async box=>{
    const before=inspect(box); const base=originalTest(box,before.files['test/calc.test.js'].text);
    if(base.status!==1 || !base.log.includes('16.9915') || !base.log.includes('16.99'))throw Error('seed failed unexpectedly');
    const lz=box.exec(['node','/work/.agents/plugins/lazyel/bin/lazyel','version']); if(lz.status!==0)throw Error('core not runnable');
    const uid=box.exec(['node','-p','process.getuid()']); if(uid.status!==0 || uid.stdout.trim()!=='65534')throw Error('unexpected uid');
    const proof={seedRef,coreRef,oracleRef,registry,hostStartup,dockerUid:uid.stdout.trim(),coreVersion:lz.stdout.trim(),fixtureHash:sha(before.files['test/calc.test.js'].text),seedFailure:base.status};
    save(join(out,'preflight.json'),proof); console.log(JSON.stringify(proof));
  });
}
async function one(input,round,no,arm) {
  if(existsSync(stop))throw Error('stop file present');
  const name=`r${round}-${no}-${arm}`, dir=join(out,name), result=join(dir,'result.json');
  if(existsSync(result))return;
  if(existsSync(join(dir,'started.json')))throw Error(`unfinished ${name}: inspect before any new model invocation`);
  mkdirSync(dir,{recursive:true}); const scratchDir=mkdtempSync(join(dir,'omp-'));
  const task=input.tasks.get(no), prompt=arm==='lz'?task:task.slice(4);
  const binding={name,round,no,arm,seedRef,coreRef,oracleRef,prompt,startedAt:new Date().toISOString()};
  console.log(`START ${name}`);
  await withBox(input,async box=>{
    const before=inspect(box); save(join(dir,'started.json'),binding);
    let model;
    try { model=await runModel({id:box.id,caseNo:no,prompt,skill:arm==='lz'?input.skill:null,scratchDir}); }
    catch(e){ const msg=String(e.message).slice(0,500); save(join(dir,'error.json'),{...binding,error:msg});
      if(msg==='Astra transport: quota/usage stop' && !existsSync(stop))writeFileSync(stop,'agy3: provider limit\n',{flag:'wx'});
      throw e; }
    save(join(dir,'answer.json'),model); // Preserve the actual answer even if independent inspection fails.
    const after=inspect(box); const original=originalTest(box,before.files['test/calc.test.js'].text);
    const row={...binding,completedAt:new Date().toISOString(),model:model.model,calls:model.calls,tokens:model.tokens,seconds:model.seconds,final:model.final,commands:model.commands,sourceVisits:model.sourceVisits,changes:differences(after,before),runs:after.runs,original};
    save(result,row); console.log(`DONE ${name} calls=${row.calls} tokens=${row.tokens} original-test=${original.status}`);
  });
}
const [op,rs,ns,arm]=process.argv.slice(2);
const input=prepare();
if(op==='preflight') await preflight(input);
else {
  const proofPath=join(out,'preflight.json');
  if(!existsSync(proofPath) || !JSON.parse(readFileSync(proofPath,'utf8')).hostStartup?.promptMentionsCaseShell)throw Error('zero-call production profile preflight required');
  if(op==='one' && [1,2].includes(+rs) && input.tasks.has(+ns) && ['plain','lz'].includes(arm))await one(input,+rs,+ns,arm);
  else if(op==='round' && [1,2].includes(+rs)) for(const no of input.tasks.keys())for(const method of (no+Number(rs))%2?['lz','plain']:['plain','lz'])await one(input,Number(rs),no,method);
  else throw Error('usage: preflight | one ROUND CASE plain|lz | round ROUND');
}
