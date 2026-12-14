import {isDeepStrictEqual as equal} from 'node:util';
import {docker} from './agy3/box.mjs';
import {probes} from './sketch-pair-controls.mjs';

// No model, mounts, credentials, network, reference, expected values, public test
// code or grading logic in this runtime. Only public API arguments and the final
// candidate bytes cross in. Treat ALL stdout (even a forged verdict) as data.
const image='sha256:8bb7f91e16af8029019073721fa8bc11546e2890d6541b60ab0a11b011be639e';
async function invoke(){
  const {readFileSync}=await import('node:fs');
  const {source,fn,inputs}=JSON.parse(readFileSync(0));
  const mod=await import('data:text/javascript;base64,'+source);
  const out=[];
  for(const input of inputs){try{out.push([mod[fn](input)]);}catch{out.push([]);}}
  process.stdout.write(JSON.stringify(out));
}
export function evaluate(spec,observed){
  const vectors=[{name:'public',want:spec.want},...probes[spec.id]];
  const valid=Array.isArray(observed)&&observed.length===vectors.length;
  const failed=vectors.filter(({want},i)=>!valid||!equal(observed[i],[want])).map(v=>v.name);
  return {pass:failed.length===0,publicPass:!failed.includes('public'),passed:vectors.length-failed.length,total:vectors.length,failed};
}
export function observe(spec,source){
  if(!source)return {observed:null,...evaluate(spec,null)};
  const input=JSON.stringify({source:Buffer.from(source).toString('base64'),fn:spec.fn,inputs:[spec.example,...probes[spec.id].map(v=>v.input)]});
  const r=docker(['run','--rm','--pull','never','-i','--network','none','--ipc','private','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--user','65534:65534','--memory','128m','--memory-swap','128m','--cpus','1','--pids-limit','16','--log-driver','none',image,'/usr/bin/timeout','-k','1','8','node','--input-type=module','-e',`await (${invoke})()`],15000,96*1024,input);
  if([125,126,127].includes(r.status)&&r.stderr.includes('docker:'))throw Error('observer infrastructure failure');
  let observed=null;
  if(r.status===0){try{observed=JSON.parse(r.stdout);}catch{/* malformed or missing answer */}}
  return {status:r.status,observed,...evaluate(spec,observed)};
}
