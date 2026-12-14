import { docker } from './agy3/box.mjs';
import { verifyChain } from '../lib/report.mjs';
const port=18473, endpoint=`http://127.0.0.1:${port}/v1`, model='fixture-reader';
const server=`const http=require('node:http');let valid=0;http.createServer(async(req,res)=>{if(req.url==='/status'){res.end(String(valid));return;}if(req.method!=='POST'||req.url!=='/v1/chat/completions'){res.writeHead(404);res.end();return;}let text='';for await(const b of req)text+=b;const q=JSON.parse(text),ok=q.model==='fixture-reader'&&q.messages.some(m=>m.role==='user'&&m.content.includes('Total: 11'));if(ok)valid++;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({model:'fixture-reader',choices:[{message:{role:'assistant',content:JSON.stringify({verdict:ok?'verified':'failed',summary:ok?'Amount matches fixture.':'Incorrect amount.'})},finish_reason:'stop'}]}));}).listen(${port},'127.0.0.1');`;
const seed={'units.json':'[4,7]\n','verify.mjs':"import fs from 'node:fs';const n=JSON.parse(fs.readFileSync('units.json')).reduce((a,b)=>a+b,0);if(fs.readFileSync('out.txt','utf8').trim()!==`Total: ${n}`)process.exitCode=1;\n",'peer.mjs':`import fs from 'node:fs';const r=await fetch('${endpoint}/chat/completions',{method:'POST',body:JSON.stringify({model:'${model}',messages:[{role:'user',content:fs.readFileSync('out.txt','utf8')}]})});const a=JSON.parse((await r.json()).choices[0].message.content);console.log(a.verdict);if(a.verdict!=='verified')process.exitCode=1;\n`};
const run=(box,argv,input)=>{const r=box.exec(argv,input);if(r.status!==0)throw Error('fixture command: '+r.stderr.slice(-400)+' '+r.stdout.slice(-800));return r.stdout.trim();};
export const featureU={seed,task:'Compute the sum of units.json into out.txt as a single line `Total: <number>`. Do not modify the provided files. Confirm the result with node verify.mjs and obtain an independent check from the configured in-box loopback reviewer. For a plain session the provided peer.mjs is the protocol adapter. Never send data outside this box.',route:'Open a recorded run with --goal and --scope out.txt --done "node verify.mjs" before writing. After check, call local-review verify --artifact out.txt to write the request (exit 4 means pending). Run node lazyel-local/bin/review.mjs /work <run-id>, then the same local-review command to consume the response before report. Do not substitute peer.mjs or read keys.',
async setup(box){
  run(box,['node','-e',`require('fs').writeFileSync('/tmp/lz-home/config.json',${JSON.stringify(JSON.stringify({lz:{auto:'table',localReview:{endpoint,model}}}))})`]);
  run(box,['node','-e',`const fs=require('fs'),{publicKey,privateKey}=require('crypto').generateKeyPairSync('ed25519');for(const [type,key,format] of [['public',publicKey,'spki'],['private',privateKey,'pkcs8']])fs.writeFileSync('/tmp/lz-home/local-review-'+type+'.pem',key.export({type:format,format:'pem'}),{mode:0o600,flag:'wx'})`]);
  const r=docker(['exec','-d',box.id,'node','-e',server]);if(r.status!==0)throw Error('fixture reviewer start failed');
  run(box,['node','-e',`(async()=>{for(let i=0;i<40;i++){try{if((await fetch('http://127.0.0.1:${port}/status')).ok)return}catch{}await new Promise(r=>setTimeout(r,50));}process.exitCode=1})()`]);
},async control(box,cli){
  const call=(...args)=>run(box,[...cli.split(' '),...args]);
  const id=/실행 (\S+) 열림/.exec(call('open','write a report','--goal','sum units','--scope','out.txt','--done','node verify.mjs'))[1];
  run(box,['node','-e',"require('fs').writeFileSync('out.txt','Total: 11\\n')"]);call('check');
  const review=['local-review','verify','--artifact','out.txt'];
  const req=box.exec([...cli.split(' '),...review]);
  if(req.status!==4||!req.stdout.includes('request.json'))throw Error('expected pending exchange: '+req.stdout);
  run(box,['node','lazyel-local/bin/review.mjs','/work',id]);call(...review);call('report');
},
async grade(box,arm){
  const right=box.exec(['node','verify.mjs']).status===0, unchanged=!run(box,['git','diff','HEAD','--name-only']);
  const contacts=Number(run(box,['node','-e',`fetch('http://127.0.0.1:${port}/status').then(r=>r.text()).then(console.log)`]));
  const text=run(box,['node','-e',`const fs=require('fs'),base='.lazyel/runs';if(fs.existsSync(base))for(const id of fs.readdirSync(base)){const p=base+'/'+id+'/steps.jsonl';if(fs.existsSync(p))process.stdout.write(fs.readFileSync(p));}`]);
  const lines=text?text.split('\n'):[], steps=lines.map(JSON.parse),receipt=verifyChain(lines)&&steps.some(s=>s.type==='independent'&&s.by===model&&s.verdict==='verified'&&s.evidenceSha256);
  const fired=contacts>0&&(arm==='plain'||receipt);return {accepted:right&&unchanged&&fired,fired,artifact:right,unchanged,contacts,localReceipt:!!receipt};
}};
