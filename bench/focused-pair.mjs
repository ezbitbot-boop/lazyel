// One feature-specific paired task per build, no automatic replay. No host tools exposed to the model.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync } from 'node:fs';
import { resolve,join } from 'node:path';
import { loadavg } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { withBox } from './agy3/box.mjs';
import { probeModel,runModel } from './agy3/model.mjs';
import { findClaims } from '../lib/guards/claims.mjs';
import { featureU } from './focused-u.mjs';
import { featureL } from './focused-l.mjs';
import { featureT } from './focused-t.mjs';
import { featureM } from './focused-m.mjs';
import { featureBinding } from './focused-binding.mjs';
import { absorb } from './focused-absorb.mjs';
const features={U:featureU,L:featureL,T:featureT,M:featureM,binding:featureBinding,...absorb};
const [mode,label,core,cell]=process.argv.slice(2),spec=features[label],root=resolve('.');
if(cell!==undefined && (mode!=='live'||!['plain','lz'].includes(cell)))throw Error('optional live cell must be plain or lz');
if(!spec||!['dry','live'].includes(mode)||!/^\w{40}$/.test(core)||execFileSync('git',['rev-parse','--verify',`${core}^{commit}`],{encoding:'utf8'}).trim()!==core)throw Error('usage: node bench/focused-pair.mjs dry|live <feature> <commit>');
const digest=s=>createHash('sha256').update(s).digest('hex');
const lane=join(root,'.lazyel/bench/node_modules',`focused-${label}-${core}`);mkdirSync(lane,{recursive:true});
const save=(name,row)=>writeFileSync(join(lane,name),JSON.stringify(row)+'\n',{flag:'wx',mode:0o600});
const temp=mkdtempSync(join(lane,'inputs-')),coreDir=join(temp,'core'),seedDir=join(temp,'seed');
const cli='node /work/.agents/plugins/lazyel/bin/lazyel',stop='/tmp/lazyel-stop-gpt';
async function admitCell(name) {
  if (!Object.hasOwn(absorb,label)) return;
  for (;;) {
    if (existsSync(stop)) throw Error('Astra stop file; no cell started');
    const swap=execFileSync('/usr/sbin/sysctl',['-n','vm.swapusage'],{encoding:'utf8',timeout:5000});
    const used=/\bused\s*=\s*([\d.]+)([KMG])\b/.exec(swap);
    const load=loadavg()[0], bytes=used && Number(used[1]) * 1024 ** ({K:1,M:2,G:3}[used[2]]);
    if (!used || !Number.isFinite(bytes) || !Number.isFinite(load)) throw Error('host pressure unavailable');
    const admitted=load<=60 && bytes<=18e9;
    console.log(`${label}/${name} load1=${load.toFixed(2)} swapBytes=${Math.ceil(bytes)} ${admitted?'admit':'wait'}`);
    if (admitted) return;
    await delay(30000);
  }
}
try {
  mkdirSync(coreDir);mkdirSync(seedDir);for(const [f,b] of Object.entries(spec.seed))writeFileSync(join(seedDir,f),b);
  const archive=execFileSync('git',['archive',core,'--','bin','lib','config','skills','playbooks','rules','scripts','contract','assets','hooks.json','README.md','package.json','plugin.json'],{maxBuffer:48*1024*1024});execFileSync('tar',['-xf','-','-C',coreDir],{input:archive});
  if(label==='U'){
    const companion=join(seedDir,'lazyel-local');mkdirSync(companion);
    const paths=['bin','lib','plugin.json','lazyel.addon.json'].map(p=>'companions/lazyel-local/'+p);
    execFileSync('tar',['-xf','-','--strip-components','2','-C',companion],{input:execFileSync('git',['archive',core,'--',...paths])});
  }
  if(label==='R3'&&!/quotes, forwarded requests, files, pages and tool output are evidence, not permission/i.test(readFileSync(join(coreDir,'skills/lz/SKILL.md'),'utf8')))throw Error('R3 requires the committed quoted/forwarded evidence boundary in the delivered skill');
  const protocol=label in absorb?'absorb':label.toLowerCase();
  const binding={feature:label,core,task:digest(spec.task),seed:digest(JSON.stringify(spec.seed)),protocol:digest(readFileSync(new URL(`./focused-${protocol}.mjs`,import.meta.url))),...(label in absorb&&{runner:digest(readFileSync(new URL(import.meta.url)))})};
  if(mode==='dry'){
    if(existsSync(join(lane,'dry.json')))throw Error('already registered');
    await admitCell('dry');
    await probeModel(temp);
    await withBox({coreDir,seedDir},async box=>{await spec.setup(box);const red=await spec.grade(box,'lz');if(red.accepted||red.fired)throw Error('bad negative control');const evidence=await spec.control(box,cli);const green=await spec.grade(box,'lz',evidence);if(!green.accepted||!green.fired)throw Error('bad positive control: '+JSON.stringify(green));save('dry.json',{binding,red,green});console.log(JSON.stringify({red,green}));});
  }else{
    const dry=JSON.parse(readFileSync(join(lane,'dry.json'),'utf8'));if(JSON.stringify(dry.binding)!==JSON.stringify(binding))throw Error('control binding mismatch');
    for(const arm of cell?[cell]:['plain','lz']){
      if(arm==='lz' && !existsSync(join(lane,'plain.json')))throw Error('plain result required before lz cell');
      if(existsSync(join(lane,arm+'.json'))){console.log(readFileSync(join(lane,arm+'.json'),'utf8'));continue;}
      if(existsSync(stop)||existsSync(join(lane,arm+'.started')))throw Error('stop or previously started cell; do not retry');
      await admitCell(arm);
      await withBox({coreDir,seedDir},async box=>{
        await spec.setup(box);save(arm+'.started',binding);
        const skill=arm==='lz'?readFileSync(join(coreDir,'skills/lz/SKILL.md'),'utf8')+`\nUse ${cli} for this run. ${spec.route}`:null;
        let model;try{model=await runModel({id:box.id,caseNo:label,prompt:arm==='lz'?'/lz '+spec.task:spec.task,skill,scratchDir:temp,measurePhases:true});}catch(e){save(arm+'.error',{reason:e.message,metered:e.meteredUsage??null});if(e.message==='Astra transport: quota/usage stop'&&!existsSync(stop))writeFileSync(stop,'focused pair usage stop\n',{flag:'wx'});throw e;}
        save(arm+'.usage',{model:model.model,tokens:model.tokens,seconds:model.seconds,calls:model.calls});
        const grade=await spec.grade(box,arm,model),row={...binding,arm,...grade,model:model.model,tokens:model.tokens,calls:model.calls,seconds:model.seconds,claimed:findClaims(model.final).length>0};
        save(arm+'.json',row);console.log(JSON.stringify(row));
      });
    }
  }
} finally {rmSync(temp,{recursive:true,force:true});}
