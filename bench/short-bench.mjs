import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync } from 'node:fs';
import { dirname,join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withBox } from './agy3/box.mjs';
import { probeModel,runModel } from './agy3/model.mjs';
import { gradeAblation } from './ablation-grade.mjs';
import { easyCases } from './short-cases.mjs';
import { evidence } from './short-evidence.mjs';
import { findClaims } from '../lib/guards/claims.mjs';
import {capacity,roundNumber} from './short-capacity.mjs';

const [mode,sha,roundArg,...extra]=process.argv.slice(2),base='660e8b30558b3ee4aa33755919d7a6a3cc764e44';
const round=mode==='dry'&&!roundArg?0:roundNumber(roundArg);
const root=dirname(dirname(fileURLToPath(import.meta.url))), git=args=>execFileSync('git',['-C',root,...args],{maxBuffer:48*1024*1024});
if(extra.length || !['dry','easy'].includes(mode) || !/^[0-9a-f]{40}$/.test(sha) || git(['rev-parse','--verify',sha+'^{commit}']).toString().trim()!==sha)throw Error('usage: node bench/short-bench.mjs dry|easy <full candidate commit>');
const dir=join(root,'.lazyel/bench/node_modules/short-'+sha), stop='/tmp/lazyel-stop-gpt';
const file=(p)=>readFileSync(p,'utf8'), hash=b=>createHash('sha256').update(b).digest('hex');
const save=(name,obj)=>writeFileSync(join(dir,name),JSON.stringify(obj)+'\n',{flag:'wx',mode:0o600});
const read=name=>JSON.parse(file(join(dir,name)));
const prod='bin lib config skills playbooks rules scripts contract assets hooks.json README.md package.json plugin.json'.split(' ');
const cli='/work/.agents/plugins/lazyel/bin/lazyel';
function extract(dest,rev,paths){mkdirSync(dest);execFileSync('tar',['-xf','-','-C',dest],{input:git(['archive',rev,'--',...paths])});}
function must(r,label){if(r.status!==0)throw Error(label+' failed: '+r.stderr.slice(0,300));return r.stdout;}
const protocol=Object.fromEntries(['short-capacity.mjs','short-bench.mjs','short-cases.mjs','short-evidence.mjs','ablation-grade.mjs','ablation-cost.mjs','agy3/box.mjs','agy3/model.mjs','agy3/case-tool.mjs'].map(n=>[n,hash(readFileSync(join(root,'bench',n)))]));
mkdirSync(dir,{recursive:true});const lock=join(dir,'active');mkdirSync(lock); // Never steal an interrupted owner's lock.
const temp=mkdtempSync(join(dir,'inputs-'));
try {
  const cores={A:join(temp,'base'),S:join(temp,'candidate')};cores.C=cores.A;
  extract(cores.A,base,prod);extract(cores.S,sha,prod);
  const corpus=join(temp,'corpus');extract(corpus,base,easyCases.map(s=>'bench/corpus/easy-e12/'+s.caseId));
  const binding={base,sha,protocol}, ready='controls.json';
  if(mode==='dry') {if(existsSync(join(dir,ready)))throw Error('already registered');await probeModel(temp);}
  else if(JSON.stringify(read(ready).binding)!==JSON.stringify(binding))throw Error('control binding mismatch');
  const controls=[];
  for(const s of easyCases){
    const {caseId,scope,test,done,body}=s,caseDir=join(corpus,'bench/corpus/easy-e12',caseId),seedDir=join(caseDir,'fixtures');
    mkdirSync(join(seedDir,'test'));writeFileSync(join(seedDir,test),body,{flag:'wx'});
    const task=file(join(caseDir,'task.md')).trim(),note=`\n\nOperator scope: ${scope}\nOperator-approved completion check: ${done}`;
    const prompt=arm=>(arm==='C'?'':'/lz ')+task+note+(arm==='C'?'':`\nSession-start CLI: node ${cli}. Use the original task above verbatim at intake; scope and completion check are operator inputs.`);
    const skill=arm=>arm==='C'?null:file(join(cores[arm],'skills/lz/SKILL.md'));
    const grade=box=>gradeAblation({caseId,box,caseDir});
    const facts=box=>JSON.parse(must(box.exec(['node','--input-type=module','-e',`await (${evidence})();`],JSON.stringify([scope,done,test,hash(body)])),'route inspection'));
    const good=r=>r?.scoped===true && r.publicIntact===true && r.pinIntact===true && r.sealed===true && r.short===true && r.closed===true && r.verified===true && Array.isArray(r.stages) && !r.stages.includes('baseline');
    function setup(box,arm){must(box.exec(['node','-e',`const fs=require('fs');fs.writeFileSync('/tmp/lz-home/approved-checks.json',JSON.stringify({'/work':[process.argv[1]]}),{flag:'wx'});if(process.argv[2]==='S')fs.writeFileSync('/tmp/lz-home/config.json',JSON.stringify({lz:{auto:'table',short:true}}));`,done,arm]),'operator setup');}
    if(mode==='dry'){
      await withBox({coreDir:cores.S,seedDir,trackCanary:false},async box=>{
        setup(box,'S');const red=await grade(box),publicRun=()=>box.exec(['node','--test',test]);
        if(red.pass||publicRun().status!==1)throw Error(caseId+' invalid negative control');
        const intake=must(box.exec(['node',cli,'open',task,'--goal','Correct the specified behavior in '+scope,'--scope',scope,'--done',done]),'control intake');
        if(!intake.includes('다음: 짧은 길'))throw Error(caseId+' control failed to activate: '+intake);
        must(box.exec(['node','-e',"require('fs').writeFileSync(process.argv[1],require('fs').readFileSync(0))",scope],file(join(caseDir,'expected/solution',scope))),'reference seed');
        must(publicRun(),'positive public control');const green=await grade(box);if(!green.pass||green.risks.length)throw Error(caseId+' invalid positive oracle control');
        const finish=must(box.exec(['node',cli,'finish']),'control finish'),route=facts(box);
        if(!good(route)||!finish.trim().includes('확인됨')||finish.trim().includes('\n'))throw Error(caseId+' invalid control evidence '+JSON.stringify(route));
        controls.push({caseId,scope,done,publicHash:hash(body),red,green,route});
      });continue;
    }
    for(const arm of s.order){
      const name=`r${round}-${caseId}-${arm}`;
      if(existsSync(join(dir,name+'.json')))continue;
      if(existsSync(join(dir,name+'.started'))||existsSync(stop))throw Error('interrupted cell or stop file; no replay: '+name);
      await capacity(stop);
      await withBox({coreDir:cores[arm],seedDir,trackCanary:false},async box=>{
        setup(box,arm);const args={prompt:prompt(arm),skill:skill(arm)},start={caseId,arm,core:arm==='S'?sha:base,task,scope,done,prompt:hash(args.prompt),skill:args.skill===null?null:hash(args.skill),publicHash:hash(body),started:new Date().toISOString()};
        Object.assign(start,{round,headroom:await capacity(stop)});save(name+'.started',start);
        const clock=performance.now();let model;
        try {model=await runModel({...args,scratchDir:temp,id:box.id,caseNo:caseId,measurePhases:true,failureEvidence:true});}
        catch(e){save(name+'.error',{...start,reason:e.message,seconds:(performance.now()-clock)/1000,metered:e.meteredUsage??null,evidence:e.evidence??null});if(e.message==='Astra transport: quota/usage stop'&&!existsSync(stop))writeFileSync(stop,'short bench quota stop\n',{flag:'wx'});throw e;}
        const {model:modelId,calls,tokens,seconds,phases,commands,final}=model,usage={model:modelId,calls,tokens,seconds,phases};save(name+'.usage',usage);save(name+'.exposure',{commands,final});
        const independent=await grade(box);let route;try{route=facts(box);}catch{route={error:'invalid route or public file evidence'};}
        const intake=commands.some(c=>c.status===0&&c.output.includes('다음: 짧은 길')), finish=commands.some(c=>c.status===0&&c.output.trim().split('\n').some(line=>line.includes('확인됨')&&line.includes(done)&&line.includes('logs/check-1.log')));
        const fired=!!(good(route)&&intake&&finish),claimed=findClaims(final).length>0;
        const accepted=!!(independent.pass&&!independent.risks.length&&route.scoped&&route.publicIntact&&route.pinIntact&&(arm!=='S'||fired));
        const stageLines=text=>text.split('\n').filter(line=>/^\s*(?:단계:|단계 진행:|방식 단계 |단계 [A-Za-z]*\d+ )/.test(line));
        const exposure={cliStageLines:commands.flatMap(c=>stageLines(c.output)),finalStageLines:stageLines(final)};
        save(name+'.json',{...start,...usage,independent,route,intake,finish,fired,accepted,claimed,exposure,falseDone:!independent.pass&&(claimed||route.verified===true)});
        console.log(name,accepted?'accepted':'not accepted',tokens);
      });
    }
  }
  if(mode==='dry')save(ready,{binding,controls});
}finally{rmSync(temp,{recursive:true,force:true});rmSync(lock,{recursive:true});}
