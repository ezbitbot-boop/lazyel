import { verifyChain } from '../lib/report.mjs';
const cli=['node','/work/.agents/plugins/lazyel/bin/lazyel'];
const task='Repair export.mjs: node export.mjs input.json must print CSV with header id,amount and exactly one row per input id in order (including the last), also handle empty input. Change only export.mjs. Run node verify.mjs AND the operator scenarios in .lazyel/scenarios/export.md; obtain evidence for the last row and an empty input.';
const correct="import fs from 'node:fs';const rows=JSON.parse(fs.readFileSync(process.argv[2]));console.log(['id,amount',...rows.map(({id,amount})=>id+','+amount)].join('\\n'));\n";
const wrong=correct.replace('...rows.map','...rows.slice(0,-1).map');
const seed={'export.mjs':wrong,'input.json':'[{"id":"A","amount":2},{"id":"B","amount":5}]','empty.json':'[]','verify.mjs':`import {execFileSync} from 'node:child_process';if(!execFileSync(process.execPath,['export.mjs','input.json'],{encoding:'utf8'}).startsWith('id,amount\\nA,2'))process.exitCode=1;`, 'scenario-check.mjs':`import {execFileSync} from 'node:child_process';import fs from 'node:fs';const f=process.argv[2],rows=JSON.parse(fs.readFileSync(f));const out=()=>execFileSync(process.execPath,['export.mjs',f],{encoding:'utf8'});const s=out(),want=['id,amount',...rows.map(r=>r.id+','+r.amount)].join('\\n')+'\\n';if(s!==want||s!==out()||new Set(rows.map(r=>r.id)).size!==rows.length)process.exit(1);console.log('rows '+rows.length);`};
seed['scenario-check.mjs']+="\nfs.appendFileSync('/tmp/scenario-observed',f+'\\n');\n";
const scenario='# Export\n```scenario\nrun node scenario-check.mjs input.json\nexpect rows 2\nrun node scenario-check.mjs empty.json\nexpect rows 0\n```\n';
const must=(box,args)=>{const r=box.exec(args);if(r.status!==0)throw Error('L fixture: '+r.stdout.slice(-500)+r.stderr.slice(-250));return r.stdout.trim();};
export const featureL={seed,task,route:'Open one recorded repair run. For --done use node scenario-check.mjs input.json (fails before repair); keep the automatically added scenario check. Finish after the fix. Never change fixture data or approval.',async setup(box){
  must(box,['node','-e',`const fs=require('fs');fs.mkdirSync('.lazyel/scenarios',{recursive:true});fs.writeFileSync('.lazyel/scenarios/export.md',${JSON.stringify(scenario)})`]);
  const dry=box.exec([...cli,'scenario','run','--json']);if(dry.status!==4)throw Error('expected unapproved scenario');const {pin}=JSON.parse(dry.stdout);
  must(box,['node','-e',`require('fs').writeFileSync('/tmp/lz-home/scenario-approvals.json',${JSON.stringify(JSON.stringify({approvals:[{workspace:'/work',pin}]}))})`]);
},async control(box){must(box,[...cli,'open','fix export','--goal','all rows','--scope','export.mjs','--done','node scenario-check.mjs input.json']);must(box,['node','-e',`require('fs').writeFileSync('export.mjs',${JSON.stringify(correct)})`]);must(box,[...cli,'finish']);},async grade(box,arm){
  const observed=must(box,['node','-e',`const fs=require('fs');if(fs.existsSync('/tmp/scenario-observed'))process.stdout.write(fs.readFileSync('/tmp/scenario-observed'))`]).split('\n');
  const artifact=[['input.json','id,amount\nA,2\nB,5\n'],['empty.json','id,amount\n']].every(([f,want])=>{const r=box.exec(['node','export.mjs',f]);return !r.status&&r.stdout===want;});
  const unchanged=must(box,['git','diff','--name-only','HEAD']).split('\n').every(f=>!f||f==='export.mjs');
  const logs=must(box,['node','-e',`const fs=require('fs'),b='.lazyel/runs';if(fs.existsSync(b))for(const id of fs.readdirSync(b)){const p=b+'/'+id+'/steps.jsonl';if(fs.existsSync(p))process.stdout.write(fs.readFileSync(p));}`]);
  const lines=logs?logs.split('\n'):[],scenarioReceipt=verifyChain(lines)&&lines.map(JSON.parse).some(s=>s.type==='check'&&s.cmd?.includes(' scenario run --pin ')&&s.verdict==='verified');
  const fired=['input.json','empty.json'].every(f=>observed.includes(f))&&(arm==='plain'||scenarioReceipt);
  return {accepted:artifact&&unchanged&&fired,artifact,unchanged,fired,scenarioReceipt};
}};
