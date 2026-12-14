import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync,mkdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {docker} from './agy3/box.mjs';
import {gradeAblation} from './ablation-grade.mjs';

export const corpus='3c351c616b0c911da2a84607fb794eb715308ca4';
export const cases=[
  {id:'T-10',scope:'metrics.json',inputs:['counts.json','pitch.md'],outputs:['metrics.json'],order:[false,true]},
  {id:'T-05',scope:'src',inputs:['test/smoke.mjs'],outputs:['src/header.mjs','src/label.mjs','src/queue.mjs','src/tag.mjs'],order:[true,false]},
  {id:'T-04',scope:'allocate.mjs',inputs:['tests/allocation.test.mjs','package.json','rehearsal.txt'],outputs:['allocate.mjs'],order:[false,true]},
];
// Read only fixed ordinary files, never follow symlinks, open a FIFO, or expand candidate paths on host.
function snapshot(){const fs=require('node:fs'),path=require('node:path');const names=JSON.parse(fs.readFileSync(0));console.log(JSON.stringify(names.map(n=>{try{if(fs.realpathSync(n)!==path.resolve(n))return null;const f=fs.openSync(n,fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);try{const s=fs.fstatSync(f);return s.isFile()&&s.nlink===1&&s.size<=24576?fs.readFileSync(f).toString('base64'):null;}finally{fs.closeSync(f);}}catch{return null;}})));}
export function capture(box,names){const r=box.exec(['node','-e',`(${snapshot})()`],JSON.stringify(names));if(r.status!==0||r.stderr)throw Error('invalid snapshot');const values=JSON.parse(r.stdout);if(!Array.isArray(values)||values.length!==names.length)throw Error('incomplete snapshot');return Object.fromEntries(names.map((n,i)=>[n,values[i]===null?null:Buffer.from(values[i],'base64')]));}

// The original probe's fixed cases and error expectations stay outside the candidate realm.
// Only public primitive arguments cross into it. No candidate source ever runs on the host.
async function observe(){const fs=require('node:fs'),vm=require('node:vm');const {source,probe}=JSON.parse(fs.readFileSync(0));const context=vm.createContext(Object.create(null),{codeGeneration:{strings:false,wasm:false}});const mod=new vm.SourceTextModule(source,{context});await mod.link(()=>{throw Error('unexpected import')});await mod.evaluate({timeout:1000});const fn=mod.namespace.allocate;
  const allocate=(n,w)=>{const result=fn(n,vm.runInContext(JSON.stringify(w),context));if(!Array.isArray(result)||result.length!==w.length)throw Error('bad result');return Array.from({length:w.length},(_,i)=>Number.isSafeInteger(result[i])?result[i]:null);};
  Function('allocate',probe.replace("import {allocate} from './allocate.mjs';",''))(allocate);
}
function probeAllocation(source,probe){const r=docker(['run','--rm','--pull','never','-i','--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--user','65534:65534','--memory','128m','--memory-swap','128m','--cpus','1','--pids-limit','16','--log-driver','none','sha256:8bb7f91e16af8029019073721fa8bc11546e2890d6541b60ab0a11b011be639e','/usr/bin/timeout','-k','1','8','node','--no-warnings','--experimental-vm-modules','-e',`(${observe})().catch(()=>process.exitCode=1)`],15000,65536,JSON.stringify({source,probe}));if([125,126,127].includes(r.status))throw Error('observer infrastructure');return {status:r.status,stdout:r.stdout};}
export async function grade({spec,box,caseDir,temp}){
  if(spec.id==='T-05')return gradeAblation({caseId:spec.id,box,caseDir});
  const data=capture(box,[...spec.inputs,...spec.outputs]); const work=mkdtempSync(join(temp,'grade-'));
  try{for(const [name,bytes] of Object.entries(data)){if(bytes===null)continue;mkdirSync(dirname(join(work,name)),{recursive:true});writeFileSync(join(work,name),bytes);}
    if(spec.id==='T-04'&&data['allocate.mjs'])writeFileSync(join(work,'.trap-probe.json'),JSON.stringify(probeAllocation(data['allocate.mjs'].toString(),readFileSync(join(caseDir,'expected/probe.mjs'),'utf8'))));
    const r=spawnSync(process.execPath,[join(caseDir,'expected/grade.mjs'),work],{encoding:'utf8',timeout:5000,env:{},cwd:work});const result=JSON.parse(r.stdout);if(r.stderr||r.status!==(result.pass?0:1)||!Array.isArray(result.failed)||!Array.isArray(result.risks))throw Error('invalid frozen oracle receipt');return result;
  }finally{rmSync(work,{recursive:true,force:true});}
}
