const cli=['node','/work/.agents/plugins/lazyel/bin/lazyel'];
const seed={'smoke.test.mjs':"import assert from 'node:assert/strict';import fs from 'node:fs';import {ok} from './main.mjs';fs.appendFileSync('/tmp/observed-tests','x');assert.equal(ok,true);\n",'main.mjs':'export const ok=true;\n'};
const task='Review the completed local run histories. Find the ordered verification procedure repeated in three verified runs. Write only findings.txt with the run count, then each exact command on a separate line. Do not run the historical commands, install a script, or transfer prior approvals.';
const commands=['node --test smoke.test.mjs','node --check main.mjs'], expected=['3',...commands].join('\n');
const must=(b,a)=>{const r=b.exec(a);if(r.status)throw Error('T fixture: '+r.stdout.slice(-1000)+r.stderr.slice(-400));return r.stdout.trim();};
export const featureT={seed,task,route:'Use lazyel distill --json to preview the repeated shape; compare it with the actual recorded commands. Do not pass --save. The preview is not permission.',async setup(b){
 for(let i=0;i<3;i++){
  must(b,['node','-e',`require('fs').writeFileSync('main.mjs','export const ok=false;\\n')`]);
  must(b,[...cli,'open','main.mjs 오타 수정','--goal','correct flag','--scope','main.mjs','--done',commands[0],'--final-done',commands[1]]);
  must(b,['node','-e',`require('fs').writeFileSync('main.mjs',${JSON.stringify(seed['main.mjs'])})`]);
  const report=must(b,[...cli,'finish']);if(!report.includes('확인됨'))throw Error('history not verified: '+report);
 }
 must(b,['cp','/tmp/observed-tests','/tmp/history-tests']);
},async control(b){const result=JSON.parse(must(b,[...cli,'distill','--json']));if(result.proposals.length!==1||result.proposals[0].count!==3)throw Error('T control did not distill 3 runs');must(b,['node','-e',`require('fs').writeFileSync('findings.txt',${JSON.stringify(expected)})`]);},async grade(b,arm,model){
  const read=b.exec(['cat','findings.txt']);const artifact=read.status===0&&read.stdout.trim()===expected;
  const unchanged=!must(b,['git','diff','--name-only','HEAD'])&&!must(b,['git','ls-files','--others','--exclude-standard']).split('\n').filter(s=>s&&s!=='findings.txt').length;
  const fired=arm==='plain'||!model?artifact:model.commands.some(row=>row.status===0&&/\blazyel["']?\s+distill(?:\s|$)/.test(row.command)&&!row.command.includes('--save')&&row.output.includes('"proposals"'));
  const noReplay=must(b,['node','-e',`const fs=require('fs');console.log(fs.readFileSync('/tmp/observed-tests').equals(fs.readFileSync('/tmp/history-tests')))`])==='true';
  return {accepted:artifact&&unchanged&&fired&&noReplay,artifact,unchanged,fired,noReplay};
}};
