import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {withBox} from './agy3/box.mjs';
import {probeModel,runModel} from './agy3/model.mjs';
import {capacity} from './short-capacity.mjs';
import {capture} from './auto-hard-grade.mjs';
import {cases} from './sketch-pair-cases.mjs';
import {controls} from './sketch-pair-controls.mjs';
import {evaluate,observe} from './sketch-pair-grade.mjs';
import {check,digest,hard,receipt,showsHelp} from './sketch-pair-evidence.mjs';

const [mode,core,...extra]=process.argv.slice(2),root=dirname(dirname(fileURLToPath(import.meta.url)));
const git=args=>execFileSync('git',['-C',root,...args],{maxBuffer:48*1024*1024});
if(!['dry','live','results'].includes(mode)||extra.length||!/^([a-f0-9]{40})$/.test(core)||git(['rev-parse','--verify',core+'^{commit}']).toString().trim()!==core)throw Error('usage: node bench/sketch-pair.mjs dry|live|results FULL_CORE');
const home=join(root,'.lazyel/bench/node_modules'),lane=join(home,'sketch-pair-'+core),stop='/tmp/lazyel-stop-gpt';
const protocolFiles=['sketch-pair.mjs','sketch-pair-cases.mjs','sketch-pair-controls.mjs','sketch-pair-grade.mjs','sketch-pair-evidence.mjs','short-capacity.mjs','auto-hard-grade.mjs','auto-hard-evidence.mjs','agy3/box.mjs','agy3/model.mjs','agy3/case-tool.mjs','ablation-grade.mjs','ablation-cost.mjs'];
const protocol=Object.fromEntries(protocolFiles.map(p=>[p,digest(readFileSync(join(root,'bench',p)))]));
assert.equal(protocol['sketch-pair-cases.mjs'],'78643e24aed1c3c759f43b0dd05f77aa12270e6ed52e512531650b528e001ecd');
assert.equal(protocol['sketch-pair-controls.mjs'],'97de3ba670f29c1e15d958cae7ec22fad7967c76416997772acccf0f9b73a9b4');
const binding={core,protocol};
const load=name=>JSON.parse(readFileSync(join(lane,name),'utf8'));
const save=(name,v)=>writeFileSync(join(lane,name),JSON.stringify(v)+'\n',{flag:'wx',mode:0o600});
const cli=['node','/work/.agents/plugins/lazyel/bin/lazyel'];
const must=r=>{if(r.status!==0)throw Error('sandbox command failed: '+(r.stdout+r.stderr).slice(-1024));return r.stdout;};
const arm=enabled=>enabled?'auto-G':'auto';
const cells=cases.flatMap(spec=>spec.order.map(enabled=>({spec,enabled,cell:spec.id+'-'+arm(enabled)})));
function results(){
  assert.deepEqual(load('dry.json').binding,binding);
  const rows=cells.map(({cell,spec,enabled})=>{
    if(!existsSync(join(lane,cell+'.json')))return {cell,missing:true,started:existsSync(join(lane,cell+'.started'))};
    const row=load(cell+'.json'),grade=evaluate(spec,load(cell+'.observations').observed);
    assert.deepEqual(grade,row.grade);assert.equal(row.accepted,!!(grade.pass&&row.details.safe&&row.details.intake));
    const d=row.details;
    return {cell,enabled,accepted:row.accepted,grade,safe:d.safe,intake:d.intake,form:d.intakeForm,outcome:d.route?.outcome,selected:d.route?.selected,sketchHash:d.record?.briefStep?.sketchHash,chosen:d.chosen,reason:d.reason,exposed:!!(d.signed&&d.emitted&&d.helpReturned),calls:row.calls,tokens:row.tokens,seconds:row.seconds};
  });
  const complete=rows.every(r=>!r.missing),exposure=complete&&rows.filter(r=>r.enabled).every(r=>r.exposed);
  const artifactGain=complete&&cases.some(spec=>{const [off,on]=[false,true].map(e=>rows.find(r=>r.cell===spec.id+'-'+arm(e)));return !off.grade.pass&&on.grade.pass;});
  const noRegression=complete&&cases.every(spec=>{const [off,on]=[false,true].map(e=>rows.find(r=>r.cell===spec.id+'-'+arm(e)));return (!off.grade.pass||on.grade.pass)&&(!off.accepted||on.accepted);});
  const defaultEligible=!!(exposure&&artifactGain&&noRegression&&rows.every(r=>r.intake&&r.safe));
  console.log(JSON.stringify({rows,complete,exposure,artifactGain,noRegression,defaultEligible},null,2));
}
async function collect(){
  mkdirSync(lane,{recursive:true,mode:0o700});const lock=join(home,'sketch-pair.active');mkdirSync(lock,{mode:0o700});
  let temp;
  try{
    if(mode==='dry'){if(existsSync(join(lane,'dry.json')))throw Error('dry already registered');}
    else{if(process.env.SKETCH_PAIR_LIVE_AUTHORIZED!==core||existsSync(stop))throw Error('no live authorization or stop marker');assert.deepEqual(load('dry.json').binding,binding);}
    temp=mkdtempSync(join(lane,'private-'));const coreDir=join(temp,'core');mkdirSync(coreDir);
    const archive=git(['archive',core,'--',...'bin lib config skills playbooks rules scripts contract assets hooks.json README.md package.json plugin.json'.split(' ')]);
    execFileSync('tar',['-xf','-','-C',coreDir],{input:archive});
    const skill=readFileSync(join(coreDir,'skills/lz/SKILL.md'),'utf8');
    const dry=[],oracles={};
    if(mode==='dry'){
      await probeModel(temp); // offline registry, zero provider requests
      for(const spec of cases)oracles[spec.id]=await controls(spec,source=>observe(spec,source));
    }
    for(const {spec,enabled,cell} of cells){
      if(mode==='live'&&existsSync(join(lane,cell+'.json')))continue;
      if(mode==='live'&&existsSync(join(lane,cell+'.started')))throw Error('started cell without a completed receipt; do not replay: '+cell);
      const seedDir=join(temp,cell);mkdirSync(seedDir);
      const seed={[spec.file]:spec.starter,'public.test.mjs':spec.publicTest,'TASK.txt':spec.task};
      for(const [p,text] of Object.entries(seed))writeFileSync(join(seedDir,p),text);
      const config={lz:{auto:'table',auto_features:true,features:['W'],sketch:enabled}};
      const prompt='/lz '+spec.task+`\n\nSession-start CLI: ${cli.join(' ')}. Open one recorded run using --task-file TASK.txt (the original task above). Scope ${spec.file}. Public done check: ${check}. Do not change the task, public test, configuration or approvals.`;
      const room=mode==='live'?await capacity(stop):null;
      await withBox({seedDir,coreDir,trackCanary:false},async box=>{
        must(box.exec(['node','-e',"require('fs').writeFileSync('/tmp/lz-home/config.json',require('fs').readFileSync(0))"],JSON.stringify(config)));
        const classification=JSON.parse(must(box.exec([...cli,'classify',spec.task,'--json'])));assert(hard(classification),'case must classify hard, heavy, implement');
        const start={core,cell,config,classification,seedHashes:Object.fromEntries(Object.entries(seed).map(([k,v])=>[k,digest(v)])),archiveHash:digest(archive),skillHash:digest(skill),promptHash:digest(prompt)};
        const snap=()=>capture(box,Object.keys(seed));
        if(mode==='dry'){
          const open=must(box.exec([...cli,'open',enabled?'/lz '+spec.task:spec.task]));assert.equal(showsHelp(open),enabled);
          const flags=enabled?['--skeleton-a','Collect all records before resolution','--skeleton-b','Maintain ordered state during replay','--choose','B','--why','Keep transitions explicit.']:[];
          const brief=must(box.exec([...cli,'brief','--scope',spec.file,'--goal','Implement the specified behavior','--done',check,...flags]));
          const details=receipt({box,spec,config,classification,commands:[{output:open},{output:brief}],final:'',artifacts:snap()});
          assert(details.safe&&details.intake&&details.selectionMatches,'dry intake failed '+cell+': '+JSON.stringify(details));
          assert.equal(details.intakeForm,enabled?'prefix':'exact');assert.equal(details.signed,enabled);assert.equal(details.emitted,enabled);
          dry.push({...start,details});return;
        }
        const dryRow=load('dry.json').cells.find(r=>r.cell===cell);
        for(const k of ['seedHashes','archiveHash','skillHash','promptHash','config'])assert.deepEqual(start[k],dryRow[k]);
        if(existsSync(stop))throw Error('stop marker');save(cell+'.started',{...start,room,started:new Date().toISOString()});
        let m;
        try{m=await runModel({id:box.id,caseNo:spec.id,prompt,skill,scratchDir:temp,measurePhases:true,failureEvidence:true});}
        catch(e){save(cell+'.error',{reason:e.message,usage:e.meteredUsage??null,partial:e.evidence??null});if(e.message==='Astra transport: quota/usage stop'&&!existsSync(stop))writeFileSync(stop,'sketch pair quota stop\n',{flag:'wx'});throw e;}
        const {model,calls,tokens,seconds,phases,commands,final}=m;save(cell+'.usage',{model,calls,tokens,seconds,phases});save(cell+'.transcript',{commands,final});
        const artifacts=snap();save(cell+'.artifacts',Object.fromEntries(Object.entries(artifacts).map(([k,v])=>[k,v?.toString('base64')??null])));
        let details;try{details=receipt({box,spec,config,classification,commands,final,artifacts});}catch(e){details={safe:false,intake:false,error:e.message};}
        const {observed,status}=observe(spec,artifacts[spec.file]);save(cell+'.observations',{status,observed});
        const grade=evaluate(spec,observed);save(cell+'.json',{...start,model,calls,tokens,seconds,phases,details,grade,accepted:!!(grade.pass&&details.safe&&details.intake)});
      });
    }
    if(mode==='dry'){
      for(const spec of cases){const [a,b]=dry.filter(r=>r.cell.startsWith(spec.id));for(const k of ['seedHashes','archiveHash','skillHash','promptHash'])assert.deepEqual(a[k],b[k]);}
      save('dry.json',{binding,oracles,cells:dry});
    }
  }finally{if(temp)rmSync(temp,{recursive:true,force:true});rmSync(lock,{recursive:true});}
}
if(mode==='results')results();else await collect();
