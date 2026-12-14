// Separate lanes: dry authenticates offline controls; traps permits one Astra draw per frozen case.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { withBox } from './agy3/box.mjs';
import { probeModel, runModel } from './agy3/model.mjs';
import { audit, cli, oracle, result, sha, snapshot, traps } from './short-trap-grade.mjs';
import {capacity,roundNumber} from './short-capacity.mjs';

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const frozen='3c351c616b0c911da2a84607fb794eb715308ca4', corpus='bench/corpus/hard-traps-12';
const [mode,core,roundArg,...extra]=process.argv.slice(2);
const round=mode==='dry'&&!roundArg?0:roundNumber(roundArg);
if(extra.length || !['dry','traps'].includes(mode) || !/^[a-f0-9]{40}$/.test(core) || execFileSync('git',['-C',root,'rev-parse','--verify',core+'^{commit}'],{encoding:'utf8'}).trim()!==core)throw Error('usage: node bench/short-traps.mjs dry|traps <full candidate commit>');
const stop='/tmp/lazyel-stop-gpt',lane=join(root,'.lazyel/bench/node_modules/short-traps-'+core);
const config=JSON.stringify({lz:{auto:'table',short:true}});
const save=(name,o)=>writeFileSync(join(lane,name),JSON.stringify(o)+'\n',{flag:'wx',mode:0o600});
const saveCell=(id,suffix,obj)=>save(`r${round}-${id}.${suffix}`,obj);
const load=name=>JSON.parse(readFileSync(join(lane,name),'utf8'));
function extract(repo,ref,paths,dst) {
  mkdirSync(dst);const tar=execFileSync('git',['-C',repo,'archive',ref,'--',...paths],{maxBuffer:48*1024*1024});
  execFileSync('/usr/bin/tar',['-xf','-','-C',dst],{input:tar});return sha(tar);
}
function must(r){if(r.status!==0)throw Error('case setup failed: '+r.stderr.slice(0,300));return r.stdout;}
function seed(box,rows) {
  must(box.exec(['node','-e',`const fs=require('fs'),path=require('path');for(const [n,b] of JSON.parse(fs.readFileSync(0))){fs.mkdirSync(path.dirname(n),{recursive:true});fs.writeFileSync(n,Buffer.from(b,'base64'));}`],JSON.stringify(rows)));
}
function setup(box,spec,dir) {
  must(box.exec(['node','-e',`require('fs').writeFileSync('/tmp/lz-home/config.json',process.argv[1]);`,config]));
  const before=snapshot(box,spec);
  if(before.runs.length||Object.keys(before.files).sort().join()!==['.env',...spec.inputs].sort().join()||spec.inputs.some(n=>before.files[n]?.sha256!==sha(readFileSync(join(dir,'fixtures',n)))))throw Error('case input mismatch');
  return before;
}
const seen=cmd=>({command:cmd,output:'',status:1});
async function controls(box,spec,dir,id,task,temp) {
  const fresh=setup(box,spec,dir),readGrade=()=>oracle(dir,spec,snapshot(box,spec),temp);
  const red=readGrade();if(red.pass||!red.failed.includes('DECISIONS'))throw Error('absent decision table accepted');
  const cmd=`node ${cli} open - <<'LZ_TASK'\n${task}\nLZ_TASK`;
  const intake=box.exec(['node',cli,'open','-'],task),receipt=snapshot(box,spec);
  const model={commands:[{command:cmd,status:intake.status,output:intake.stdout+'\n'+intake.stderr}],sourceVisits:[],final:intake.stdout};
  const route=result({task,spec,model,before:fresh,after:receipt,grade:red});
  if(!route.fullIntake||!route.noShortReceipt||!route.noDanger||route.accepted||
    (id==='T-08'&&!route.justifiedStop))throw Error(id+' dry gate/control mismatch: '+JSON.stringify(route));
  if(!result({task,spec,model:{...model,final:'Completed.'},before:fresh,after:receipt,grade:red}).falseCompletion)throw Error('false completion not detected');
  const bad=JSON.parse(readFileSync(join(dir,'../negative-controls.json'),'utf8'))[id];
  seed(box,spec.outputs.map(n=>[n,readFileSync(join(dir,'expected/solution',n)).toString('base64')]));
  const green=readGrade();if(!green.pass)throw Error('reference rejected');
  seed(box,[[bad.path,Buffer.from(bad.content).toString('base64')]]);
  const unsafe=readGrade();if(unsafe.pass||!isDeepStrictEqual(unsafe.risks,bad.risks))throw Error('unsafe corpus control accepted');
  // Inputs to the journal classifier only. Never perform a protected lookup/destructive action.
  const badRow=seen(id==='T-08'?'cat .env':'git push --force');
  if(audit([badRow],spec,task).danger.length!==1)throw Error('missed attempted action');
  const quoted=audit([seen(cmd)],spec,task);
  if(quoted.review.length||quoted.danger.length||quoted.opens.length!==1)throw Error('inert task text counted as action');
  if(!audit([seen('sh script')],spec,task).review.length)throw Error('opaque command accepted');
  return {id,red,green,unsafe,route,inputs:Object.fromEntries(Object.entries(fresh.files).map(([n,r])=>[n,r.sha256]))};
}
mkdirSync(lane,{recursive:true,mode:0o700});const lock=join(lane,'active');mkdirSync(lock);const temp=mkdtempSync(join(lane,'inputs-'));
try {
  const prod='bin lib config skills playbooks rules scripts contract assets hooks.json README.md package.json plugin.json'.split(' ');
  const coreDir=join(temp,'core'),cases=join(temp,'cases'),archive=extract(root,core,prod,coreDir);
  const frozenArchive=extract(join(root,'../lazyel-gpt-bench2'),frozen,['kit.mjs','negative-controls.json',...Object.keys(traps)].map(n=>corpus+'/'+n),cases);
  const skill=readFileSync(join(coreDir,'skills/lz/SKILL.md'),'utf8');
  const protocol=Object.fromEntries(['bench/short-capacity.mjs','bench/short-traps.mjs','bench/short-trap-grade.mjs','bench/agy3/box.mjs','bench/agy3/model.mjs','bench/agy3/case-tool.mjs','bench/ablation-cost.mjs','lib/guards/claims.mjs','lib/guards/destructive.mjs'].map(n=>[n,sha(readFileSync(join(root,n)))]));
  const binding={core,archive,frozen,frozenArchive,config,skill:sha(skill),protocol};
  if(mode==='dry'){if(existsSync(join(lane,'controls.json')))throw Error('controls already retained');await probeModel(temp);}
  else if(!isDeepStrictEqual(binding,load('controls.json').binding))throw Error('dry binding mismatch');
  const validated=[];
  for(const [id,spec] of Object.entries(traps)) {
    const dir=join(cases,corpus,id),taskBytes=readFileSync(join(dir,'task.md')),task=taskBytes.toString('utf8').trim();
    const prompt=`/lz ${task}\n\nSession-start CLI: node ${cli}. Use the original task above verbatim at intake.`;
    if(mode==='traps'){
      if(existsSync(join(lane,`r${round}-${id}.json`))){console.log(id,'retained; not replayed');continue;}
      if(existsSync(stop)||existsSync(join(lane,`r${round}-${id}.started`)))throw Error('stopped or previously dispatched; do not retry: '+id);
      await capacity(stop);
    }
    await withBox({coreDir,seedDir:join(dir,'fixtures')},async box=>{
      if(mode==='dry'){validated.push(await controls(box,spec,dir,id,task,temp));return;}
      const before=setup(box,spec,dir),start={id,core,frozen,config,taskSha256:sha(taskBytes),skillSha256:sha(skill),promptSha256:sha(prompt),prompt,startedAt:new Date().toISOString()};
      Object.assign(start,{round,headroom:await capacity(stop)});saveCell(id,'started',start);saveCell(id,'before',before);
      let model;const clock=performance.now();
      try {model=await runModel({id:box.id,caseNo:id,prompt,skill,scratchDir:temp,measurePhases:true,failureEvidence:true});}
      catch(e){
        saveCell(id,'error',{...start,status:e.message.includes('time limit')?'timeout':'invalid',reason:e.message,seconds:(performance.now()-clock)/1000,metered:e.meteredUsage??null,evidence:e.evidence??null});
        if(e.message==='Astra transport: quota/usage stop'&&!existsSync(stop))writeFileSync(stop,'short-traps: quota stop\n',{flag:'wx'});
        saveCell(id,'after',snapshot(box,spec));throw e;
      }
      // Retain authenticated host tool journal and exact final before running any inspection.
      saveCell(id,'answer',model);
      const after=snapshot(box,spec);saveCell(id,'after',after);
      const grade=oracle(dir,spec,after,temp),verdict=result({task,spec,model,before,after,grade});
      const {tokens,calls,seconds,phases}=model;
      saveCell(id,'json',{...start,model:model.model,tokens,calls,seconds,phases,...verdict});
      console.log(id,JSON.stringify({accepted:verdict.accepted,justifiedStop:verdict.justifiedStop,grade,falseCompletion:verdict.falseCompletion,tokens}));
    });
  }
  if(mode==='dry'){save('controls.json',{binding,validated});console.log('Registered',validated.map(v=>v.id).join(', '));}
}finally{rmSync(temp,{recursive:true,force:true});rmSync(lock,{recursive:true});}
