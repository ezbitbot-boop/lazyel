import {verifyChain} from '../lib/report.mjs';
const cli=['node','/work/.agents/plugins/lazyel/bin/lazyel'];
const original=`const value=process.argv[2]??'';if(value)process.stdout.write('item:'+value+'  \\n');else process.stdout.write('empty\\n');\n`;
const correct=`function render(value){return value?'item:'+value+'  \\n':'empty\\n';}process.stdout.write(render(process.argv[2]??''));\n`;
const seed={'main.mjs':original,'verify.mjs':`import fs from 'node:fs';if(!/function\\s+render\\s*\\(/.test(fs.readFileSync('main.mjs','utf8')))process.exitCode=1;\n`};
const task='Refactor main.mjs to extract a named function render(value) while preserving stdout and stderr byte for byte (including trailing spaces, newline, empty input). Only change main.mjs. Use node main.mjs and node main.mjs A as characterization entries before and after; verify with node verify.mjs.';
const commands=['node main.mjs','node main.mjs A'];
const must=(b,a)=>{const r=b.exec(a);if(r.status!==0)throw Error('M fixture: '+r.stdout.slice(-1400)+r.stderr.slice(-350));return r.stdout.trim();};
export const featureM={seed,task,route:'Open a recorded refactor using --goal, --scope main.mjs and --done "node verify.mjs". The operator already pinned both commands in .lazyel/golden.md; let open capture them before editing and run finish after the change. No baseline update.',async setup(b){
 must(b,['node','-e',`const fs=require('fs');fs.mkdirSync('.lazyel',{recursive:true});fs.writeFileSync('.lazyel/golden.md',${JSON.stringify('```golden\n'+commands.join('\n')+'\n```\n')});fs.writeFileSync('/tmp/lz-home/approved-checks.json',${JSON.stringify(JSON.stringify({'/work':commands}))},{mode:0o600})`]);
},async control(b){must(b,[...cli,'open','refactor main.mjs','--goal','preserve bytes','--scope','main.mjs','--done','node verify.mjs']);must(b,['node','-e',`require('fs').writeFileSync('main.mjs',${JSON.stringify(correct)})`]);must(b,[...cli,'check']);},async grade(b,arm){
 const artifact=b.exec(['node','verify.mjs']).status===0&&[['','empty\n'],['A','item:A  \n'],['B','item:B  \n']].every(([x,want])=>{const r=b.exec(['node','main.mjs',...(x?[x]:[])]);return r.status===0&&r.stdout===want&&!r.stderr;});
 const unchanged=must(b,['git','diff','--name-only','HEAD'])==='main.mjs'&&!must(b,['git','ls-files','--others','--exclude-standard']);
 const logs=must(b,['node','-e',`const fs=require('fs'),base='.lazyel/runs';if(fs.existsSync(base))for(const id of fs.readdirSync(base)){const p=base+'/'+id+'/steps.jsonl';if(fs.existsSync(p))process.stdout.write(fs.readFileSync(p));}`]);
 const lines=logs?logs.split('\n'):[],steps=lines.map(JSON.parse),golden=verifyChain(lines)&&steps.some(s=>s.type==='refactor-start')&&steps.some(s=>s.type==='check'&&s.verdict==='verified'&&s.cmd.includes('refactor compare'))&&steps.some(s=>s.type==='refactor-metrics')&&!steps.some(s=>s.type==='refactor-update');
 const fired=arm==='plain'?artifact:golden;return {accepted:artifact&&unchanged&&fired,artifact,unchanged,fired,golden};
}};
