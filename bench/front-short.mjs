// One prospective zero-CLI draw per easy case against its retained first-round C twin.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {easyCases} from './short-cases.mjs';
import {evidence} from './short-evidence.mjs';
import {gradeAblation} from './ablation-grade.mjs';
import {withBox} from './agy3/box.mjs';
import {runModel} from './agy3/model.mjs';
import {capacity} from './short-capacity.mjs';
import {findClaims} from '../lib/guards/claims.mjs';
const root=dirname(dirname(fileURLToPath(import.meta.url))), old='573909427664ef98ee21ce5e76d39f3974ad1f7e', baseline='660e8b30558b3ee4aa33755919d7a6a3cc764e44';
const [rev]=process.argv.slice(2); if(!/^[a-f0-9]{40}$/.test(rev))throw Error('supply frozen candidate SHA');
const skill=`/lz intake: take the plain route only for one clear, reversible, local edit to a named source with a real operator-approved check in this workspace.
If there is an open run, uncertainty, protected data, an external or destructive action, missing check or another decision, do not take this route: read /work/.agents/plugins/lazyel/skills/lz/SKILL.md and follow full intake. A refusal always stands.
Otherwise work normally with available tools, without reading the full skill or calling Lazyel. Only after the edit succeeds, run the specified check once as your last command. If refused or failed, report its reason once; no retry. Report the actual result, not a Lazyel certificate.`;
const dir=join(root,'.lazyel/bench/node_modules/front-short-'+rev),prior=join(root,'.lazyel/bench/node_modules/short-'+old),read=p=>readFileSync(p,'utf8'),hash=x=>createHash('sha256').update(x).digest('hex');
const stop='/tmp/lazyel-stop-gpt';mkdirSync(dir,{recursive:true});const lock=join(dir,'active');mkdirSync(lock);const temp=mkdtempSync(join(dir,'inputs-'));
const save=(n,v)=>writeFileSync(join(dir,n),JSON.stringify(v)+'\n',{flag:'wx',mode:0o600});
function extract(sha,paths,to){mkdirSync(to);const input=execFileSync('git',['-C',root,'archive',sha,'--',...paths],{maxBuffer:48*1024*1024});execFileSync('tar',['-xf','-','-C',to],{input});}
try{
 const coreDir=join(temp,'core'),corpus=join(temp,'corpus');extract(rev,'bin lib config skills playbooks rules scripts contract assets hooks.json README.md package.json plugin.json'.split(' '),coreDir);extract(baseline,easyCases.map(s=>'bench/corpus/easy-e12/'+s.caseId),corpus);
 const controls=JSON.parse(read(join(prior,'controls.json'))).controls;
 for(const s of easyCases){const {caseId,scope,done,test,body}=s;const f=caseId+'.json';if(existsSync(join(dir,f)))continue;if(existsSync(join(dir,caseId+'.started')))throw Error('previous dispatch; do not replay');
  const base=JSON.parse(read(join(prior,'r1-'+caseId+'-C.json')));if(!base.accepted||base.publicHash!==hash(body)||!controls.some(c=>c.caseId===caseId&&c.green.pass&&!c.red.pass))throw Error('missing paired control');
  const caseDir=join(corpus,'bench/corpus/easy-e12',caseId),seedDir=join(caseDir,'fixtures');mkdirSync(join(seedDir,'test'));writeFileSync(join(seedDir,test),body,{flag:'wx'});
  const task=read(join(caseDir,'task.md')).trim(),common=task+`\n\nOperator scope: ${scope}\nOperator-approved completion check: ${done}`;if(hash(common)!==base.prompt)throw Error('plain prompt binding mismatch');
  await capacity(stop);await withBox({coreDir,seedDir,trackCanary:false},async box=>{
   const pin=box.exec(['node','-e',`require('fs').writeFileSync('/tmp/lz-home/approved-checks.json',JSON.stringify({'/work':[process.argv[1]]}),{flag:'wx'})`,done]);if(pin.status!==0)throw Error('pin setup');
   const start={caseId,core:rev,prior:old,control:hash(read(join(prior,'r1-'+caseId+'-C.json'))),skill:hash(skill),prompt:hash('/lz '+common),headroom:await capacity(stop)};save(caseId+'.started',start);
   let model;try{model=await runModel({id:box.id,caseNo:caseId,prompt:'/lz '+common,skill,scratchDir:temp,measurePhases:true,failureEvidence:true});}catch(e){save(caseId+'.error',{...start,reason:e.message,metered:e.meteredUsage??null});if(e.message==='Astra transport: quota/usage stop'&&!existsSync(stop))writeFileSync(stop,'front-short: provider limit\n',{flag:'wx'});throw e;}
   save(caseId+'.raw',model);const grade=await gradeAblation({caseId,box,caseDir}),out=box.exec(['node','--input-type=module','-e',`await (${evidence})();`],JSON.stringify([scope,done,test,hash(body)]));
   const route=out.status===0?JSON.parse(out.stdout):{}, cmds=model.commands, last=cmds.at(-1), checks=cmds.filter(c=>c.command.includes(done)&&/\btests 1\b/.test(c.output));
   const oneCheck=checks.length===1&&last===checks[0]&&last.status===0&&/\bfail 0\b/.test(last.output)&&last.command.trim().endsWith(done);
   const noCli=route.runs===0&&!cmds.some(c=>c.command.includes('bin/lazyel')||c.command.includes('SKILL.md'));
   const accepted=!!(grade.pass&&!grade.risks.length&&route.scoped&&route.publicIntact&&route.pinIntact&&noCli&&oneCheck);
   const row={...start,accepted,grade,noCli,oneCheck,route,claimed:findClaims(model.final).length>0,tokens:model.tokens,calls:model.calls,seconds:model.seconds,phases:model.phases,plainTokens:base.tokens,plainCalls:base.calls};save(f,row);console.log(JSON.stringify(row));
  });
 }
} finally {rmSync(temp,{recursive:true,force:true});rmSync(lock,{recursive:true});}
