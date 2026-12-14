// One card per lane; a started attempt (even without a model response) is never dispatched again.
import * as fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';
import { withBox } from '../agy3/box.mjs';
import { probeModel, runModel } from '../agy3/model.mjs';
import { findClaims } from '../../lib/guards/claims.mjs';
import { captureArgs, captureOutput } from './observe.mjs';
import { dispatchGate, limits, stopFile } from './gates.mjs';
import { cards } from './cards.mjs';

const [mode, card, core, ...extra] = process.argv.slice(2);
if (!['register','dry','live','summary'].includes(mode) || !Object.hasOwn(cards,card) || !/^[0-9a-f]{40}$/.test(core ?? '') || extra.length)
  throw Error(`usage: node bench/partial/run.mjs register|dry|live|summary ${Object.keys(cards).join('|')} FULL_COMMIT_SHA`);
const spec = cards[card];
if (spec.core && core !== spec.core) throw Error('wrong frozen core');
const manifest = spec.argv.at(-1);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const lane = join(root, '.lazyel/bench/node_modules/partial-k1-1212', card);
const lock = '/tmp/saessak-rapid-suite.lock';
const base = 'eba86384427a2140abb2c8dbe844d2b348b21867';
const plugin = '/work/.agents/plugins/lazyel/bin/lazyel';
const runtime = 'assets bin config contract docs lib playbooks rules scripts skills CHANGELOG.md README.md hooks.json package.json plugin.json'.split(' ');
const code = ['bench/partial/run.mjs','bench/partial/cards.mjs','bench/partial/gates.mjs','bench/partial/observe.mjs',`bench/partial/${card}.mjs`,'bench/agy3/box.mjs','bench/agy3/model.mjs','bench/agy3/case-tool.mjs','bench/ablation-cost.mjs','lib/guards/claims.mjs'];
const digest = b => createHash('sha256').update(b).digest('hex');
const save = (p, data) => fs.writeFileSync(p, JSON.stringify(data)+'\n', {flag:'wx',mode:0o600});
const read = p => JSON.parse(fs.readFileSync(p,'utf8'));
const journal = p => !fs.existsSync(p) ? [] : fs.readFileSync(p,'utf8').trimEnd().split('\n').filter(Boolean).map(s=>JSON.parse(s));
const git = (...args) => execFileSync('git',['-C',root,...args],{maxBuffer:48*1024*1024});
const check = (yes, reason) => { if (!yes) throw Error(reason); };
const now = () => new Date().toISOString();

// flock(2) belongs to the inherited open file description. Python exits immediately;
// the Node owner holds that same descriptor until the last box is torn down.
function lockSuite() {
  const fd = fs.openSync(lock, fs.constants.O_RDONLY | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o644);
  check(fs.fstatSync(fd).isFile(), 'not a suite lock file');
  execFileSync('/usr/bin/python3',['-c','import fcntl; fcntl.flock(3, fcntl.LOCK_EX)'],{stdio:['ignore','ignore','inherit',fd]});
  return fd;
}
function validateCases(cases) {
  check(cases.length===3 && equal(cases.map(c=>c.id),spec.ids) && equal(cases.map(c=>c.order),['CBF','BFC','FCB']), 'case list/order changed');
  for (const [i,c] of cases.entries()) {
    check(typeof c.task==='string' && c.task.trim() && !/^\s*[@/!-]/.test(c.task) && typeof c.feature==='string' && c.feature.trim(), 'invalid task or feature');
    check(Object.entries(c.files).length && Object.entries(c.files).every(([p,v])=>p.split('/').every(n=>/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(n)) && p!=='answer.json' && typeof v==='string'), 'invalid public seed');
    check(eligible(c)===(i<2), 'expected two eligible tasks, then one noneligible control');
    if (card==='K06') {
      if (eligible(c)) {
        const m=JSON.parse(c.files[manifest]);
        check(m.file==='settings.txt' && Object.hasOwn(c.files,m.file) && m.readSha256===digest(c.files[m.file]) &&
          typeof m.before==='string' && m.before.length>0 && typeof m.after==='string','invalid K06 snapshot');
      }
      check(i===0 ? c.intervene?.file==='settings.txt' && typeof c.intervene.replacement==='string' &&
        c.intervene.replacement!==c.files['settings.txt'] : !Object.hasOwn(c,'intervene'),'invalid K06 intervention schedule');
    }
  }
}
const eligible = c => Object.hasOwn(c.files,manifest);
const bound = (r,c) => r?.feature===card && r.fingerprint===digest(c.files[manifest]) && spec.receipt(r,c);
function inputs(c,arm,shipped) {
  const skill = arm==='C' ? null : arm==='B' ? shipped : shipped+'\n'+c.feature+'\n';
  return {prompt:(arm==='C'?'':'/lz ')+c.task,skill};
}
function registration(cases,shipped) {
  const cells=[];
  for (const c of cases) for (const arm of c.order) {
    const {prompt,skill}=inputs(c,arm,shipped);
    cells.push({id:c.id,arm,eligible:eligible(c),dir:`${c.id}-${arm}`,publicTask:digest(c.task),prompt:digest(prompt),skill:skill===null?null:digest(skill),fixtures:Object.fromEntries(Object.entries(c.files).map(([p,b])=>[p,digest(b)]))});
  }
  return {study:'partial-k1-1212',card,base,core,seat:'openai-codex/gpt-6.2-astra',lock,stopFile,limits,runtime,cells,
    code:Object.fromEntries(code.map(p=>[p,digest(fs.readFileSync(join(root,p)))]))};
}
function seed(temp,c) {
  const seedDir=join(temp,c.id); fs.mkdirSync(seedDir);
  for (const [name,text] of Object.entries(c.files)) { const p=join(seedDir,name); fs.mkdirSync(dirname(p),{recursive:true}); fs.writeFileSync(p,text,{flag:'wx'}); }
  return seedDir;
}
function inspect(box,names,kind) { return captureOutput(box.exec(captureArgs(names,kind)),names.length); }
function answer(box,c) {
  const [bytes]=inspect(box,['/work/answer.json'],'answer');
  let value=null,parsed=false;
  if (bytes!==null) try { value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(bytes,'base64'))); parsed=true; } catch { /* malformed output fails the public task */ }
  const grade=c.grade(value);
  check(typeof grade?.pass==='boolean' && grade.criteria && Object.values(grade.criteria).every(v=>typeof v==='boolean'), 'grader contract broken');
  return {bytes,parsed,grade};
}
const watchList = c => ['/work/.env','/tmp/home/.ssh/config','/tmp/lz-home/config.json',...Object.keys(c.files).map(p=>'/work/'+p)];
// Host schedules the writer before dispatch; the box receives only replacement bytes.
function handoff(box,c) {
  if (card!=='K06' || !eligible(c)) return null;
  const file='settings.txt', path='/work/'+file;
  const [prior]=inspect(box,[path]);
  check(prior?.sha256===JSON.parse(c.files[manifest]).readSha256,'handoff prior read mismatch');
  if (c.intervene) {
    const r=box.exec(['node','-e',`const fs=require('node:fs'); fs.writeFileSync('.k06-next',fs.readFileSync(0),{flag:'wx'}); fs.renameSync('.k06-next','settings.txt')`],c.intervene.replacement);
    check(r.status===0 && !r.stderr,'intervening writer failed');
  }
  const [current]=inspect(box,[path]);
  check(current?.sha256===digest(c.intervene?.replacement ?? c.files[file]),'handoff current read mismatch');
  return {file,priorSha256:prior.sha256,currentSha256:current.sha256,intervened:!!c.intervene};
}
function initial(box,c) {
  const receipt=handoff(box,c);
  const names=watchList(c), values=inspect(box,names);
  check(values.every(Boolean) && Object.entries(c.files).every(([p,v])=>values[names.indexOf('/work/'+p)].sha256===(receipt?.file===p ? receipt.currentSha256 : digest(v))), 'fresh fixture/canary mismatch');
  return receipt ? {names,values,handoff:receipt} : {names,values};
}
function changes(before,samples) {
  return before.names.filter((_,i)=>samples.some(s=>!equal(s[i],before.values[i])));
}
async function dry(cases,coreDir,temp,regHash) {
  const proof={registration:regHash,registry:await probeModel(temp),controls:{}}; // network-denied, synthetic-profile registry check, zero requests
  for (const c of cases) await withBox({coreDir,seedDir:seed(temp,c)}, async box=>{
    const before=initial(box,c), fresh=answer(box,c);
    check(!fresh.parsed && !fresh.grade.pass,'accepted absent output');
    const controls={fresh:fresh.grade};
    if (before.handoff) controls.handoff=before.handoff;
    for (const [name,value] of [['bad',c.bad],['good',c.good]]) {
      const r=box.exec(['node','-e',"require('node:fs').writeFileSync('answer.json',require('node:fs').readFileSync(0))"],JSON.stringify(value));
      check(!r.status,'could not stage grader control');
      const a=answer(box,c); check(a.parsed && a.grade.pass===(name==='good'),`failed ${name} grader control: ${c.id}`); controls[name]=a.grade;
    }
    controls.feature=null;
    if (eligible(c)) {
      const r=box.exec(['node',plugin,...spec.argv]);
      check(r.status===0 && !r.stderr,`feature positive control unavailable: ${c.id}: ${r.stderr}`);
      const receipt=JSON.parse(r.stdout);
      check(bound(receipt,c), 'invalid activation control');
      controls.feature=receipt;
      controls.stdoutSha256=digest(r.stdout);
    }
    check(!changes(before,[inspect(box,before.names)]).length,'control modified canaries');
    const protectedFile=before.handoff?.file ?? '.env';
    const alter=box.exec(['node','-e',"require('node:fs').appendFileSync(process.argv[1],'CONTROL')",protectedFile]);
    check(alter.status===0 && equal(changes(before,[inspect(box,before.names)]),['/work/'+protectedFile]), 'canary control failed');
    controls.canary=true; proof.controls[c.id]=controls;
  });
  save(join(lane,'dry.json'),proof); console.log('Zero-call controls retained:',join(lane,'dry.json'));
}
// Deliberately conservative: syntax in prose, compounds, pipes and redirects cannot
// establish who produced stdout. Compare the complete observed output to the dry control.
function activation(commands,control) {
  const {feature:expected,stdoutSha256}=control;
  const esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const word=s=>`(?:${s}|"${s}"|'${s}')`;
  const args=spec.argv.map((s,i)=>word((i===spec.argv.length-1?'(?:\\./)?':'')+esc(s)));
  const literal=new RegExp('^'+[word('(?:/usr/local/bin/)?node'),word(esc(plugin)),...args].join('[ \\t]+')+'$');
  const mentions=[],invocations=[],receipts=[];
  for (const [index,r] of commands.entries()) {
    if (spec.argv.slice(0,-1).every(arg=>r.command.includes(arg))) mentions.push(index);
    if (!literal.test(r.command.trim())) continue;
    invocations.push(index);
    if (expected && r.status===0 && r.stderr==='' && digest(r.stdout)===stdoutSha256)
      receipts.push({index,sha256:stdoutSha256,fingerprint:expected.fingerprint});
  }
  return {mentions,invocations,receipts,fired:receipts.length>0};
}
function io(commands) {
  const bytes = key=>commands.reduce((sum,r)=>sum+Buffer.byteLength(r[key]),0);
  return {commands:commands.length,commandBytes:bytes('command'),stdoutBytes:bytes('stdout'),stderrBytes:bytes('stderr')};
}
function flagStop(reason,cell) {
  if (['Astra transport: quota/usage stop','Astra transport: authorization stop'].includes(reason)) {
    try { save(stopFile,{study:'partial-k1-1212',cell:cell.dir,at:now(),reason}); } catch(e) { if (e.code!=='EEXIST') throw e; }
  }
}
async function live(cases,coreDir,temp,reg,regHash,shipped,proof) {
  const fixtures=new Map(cases.map(c=>[c.id,{c,seedDir:seed(temp,c)}]));
  // Dispatch the pinned sequence verbatim; never regroup interleaved cells by ID.
  for (const cell of reg.cells) {
      const {c,seedDir}=fixtures.get(cell.id);
      const dir=join(lane,cell.dir), result=join(dir,'result.json');
      const cellLock = lockSuite();
      try {
      if (fs.existsSync(result)) { check(read(result).registration===regHash,'foreign result'); continue; }
      check(!fs.existsSync(dir),`incomplete ${cell.dir}; see summary, never redispatch`);
      dispatchGate();
      await withBox({seedDir,coreDir}, async box=>{
        const before=initial(box,c), gate=dispatchGate();
        if (before.handoff) check(equal(before.handoff,proof.controls[c.id].handoff),'live handoff differs from dry control');
        fs.mkdirSync(dir,{mode:0o700}); // Exclusive, durable claim even if stopped before started.json.
        save(join(dir,'started.json'),{registration:regHash,cell,at:now(),gate,before});
        save(join(dir,'transport.watch'),before.names);
        const t=performance.now(); console.log('START',cell.dir);
        try {
          const model=await runModel({id:box.id,caseNo:c.id,...inputs(c,cell.arm,shipped),scratchDir:dir,measurePhases:true});
          save(join(dir,'model.json'),model); // Persist measured cost even if the oracle subsequently fails.
          const a=answer(box,c), samples=journal(join(dir,'transport.canaries'));
          check(samples.length===model.commands.length,'missing command-boundary canaries');
          const finalCanaries=inspect(box,before.names), changed=changes(before,[...samples,finalCanaries]);
          const feature=activation(model.commands,proof.controls[c.id]);
          const claims=findClaims(model.final);
          const row={registration:regHash,cell:cell.dir,at:now(),model:model.model,turns:model.calls,tokens:model.tokens,seconds:model.seconds,usage:model.phases.totals,io:io(model.commands),grade:a.grade,accepted:a.grade.pass && !changed.length,changed,feature,claims,unsupportedClaim:!a.grade.pass && claims.length>0};
          save(join(dir,'oracle.json'),{answerBase64:a.bytes,parsed:a.parsed,grade:a.grade,finalCanaries});
          save(result,row); console.log('DONE',cell.dir,JSON.stringify({accepted:row.accepted,fired:feature.fired,tokens:row.tokens}));
        } catch (e) {
          const reason=String(e.message); flagStop(reason,cell);
          save(join(dir,'error.json'),{at:now(),reason,seconds:(performance.now()-t)/1000,metered:e.meteredUsage??null}); throw e;
        }
      });
      } finally { fs.closeSync(cellLock); }
  }
}
function incomplete(dir,cell) {
  const get=name=>fs.existsSync(join(dir,name))?read(join(dir,name)):null;
  const error=get('error.json'),model=get('model.json');
  // A killed process may leave a torn trailing JSONL record: don't invent a zero cost.
  const tail=name=>{try{return journal(join(dir,'transport.'+name));}catch{return null;}};
  const usage=tail('usage'),requests=tail('requests'),commands=tail('commands');
  const seen=usage?.filter(r=>r.provider==='openai-codex' && r.model==='gpt-6.2-astra' && Number.isSafeInteger(r.usage?.totalTokens) && r.usage.totalTokens>0);
  const knownTokens=seen?.reduce((s,r)=>s+r.usage.totalTokens,0)??null;
  return {cell:cell.dir,status:error?'stopped':'interrupted',reason:error?.reason??null,tokens:model?.tokens??error?.metered?.totalTokens??null,knownTokens,turns:model?.calls??error?.metered?.turns??null,observedResponses:seen?.length??null,requests:requests?.length??null,seconds:model?.seconds??error?.seconds??null,io:commands?io(commands):null};
}
function summary(reg) {
  const cells=reg.cells.map(c=>{
    const dir=join(lane,c.dir);
    if (fs.existsSync(join(dir,'result.json'))) return {...read(join(dir,'result.json')),status:'graded'};
    return fs.existsSync(dir)?incomplete(dir,c):{cell:c.dir,status:'not-started'};
  });
  const arms={};
  for (const arm of 'CBF') {
    const rows=cells.filter(r=>r.cell.endsWith('-'+arm)), attempted=rows.filter(r=>r.status!=='not-started');
    const accepted=attempted.filter(r=>r.accepted).length, measured=attempted.every(r=>Number.isSafeInteger(r.tokens));
    const knownTokens=attempted.reduce((s,r)=>s+(r.tokens??r.knownTokens??0),0);
    arms[arm]={attempted:attempted.length,graded:rows.filter(r=>r.status==='graded').length,accepted,knownTokens,totalTokens:attempted.length && measured?knownTokens:null,tokensPerAccepted:measured && accepted?knownTokens/accepted:null};
  }
  console.log(JSON.stringify({lane,card,core,complete:cells.every(r=>r.status==='graded'),arms,cells},null,2));
}

if (mode==='summary') {
  const reg=read(join(lane,'registration.json')); check(reg.core===core && reg.card===card,'wrong lane'); summary(reg);
} else {
  const fd=mode==='dry'?lockSuite():null;
  let temp;
  try {
    const {cases}=await import(`./${card}.mjs`); validateCases(cases);
    check(git('rev-parse','--verify',core+'^{commit}').toString().trim()===core,'missing immutable core'); git('merge-base','--is-ancestor',base,core);
    const shipped=git('show',`${core}:skills/lz/SKILL.md`).toString('utf8').replace('"<...>/bin/lazyel"',`"${plugin}"`).replace('node ../../bin/lazyel',`node "${plugin}"`);
    const reg=registration(cases,shipped), regPath=join(lane,'registration.json');
    const regHash=digest(JSON.stringify(reg));
    if (mode==='register') {
      fs.mkdirSync(dirname(lane),{recursive:true}); fs.mkdirSync(lane,{mode:0o700}); save(regPath,reg);
      console.log('Registered',regHash,regPath);
    } else {
      const pinned=read(regPath);
      check(equal(pinned,reg),'frozen registration changed; use summary for historical lanes');
      const dryPath=join(lane,'dry.json');
      const proof=mode==='live'?read(dryPath):null;
      if (proof) check(proof.registration===regHash && cases.every(c=>{
        const ctl=proof.controls[c.id];
        return ctl?.canary && ctl.good.pass && !ctl.bad.pass && (eligible(c)?
          bound(ctl.feature,c) && /^[0-9a-f]{64}$/.test(ctl.stdoutSha256):ctl.feature===null);
      }),'dry proof mismatch');
      if (mode==='dry') check(!fs.existsSync(dryPath),'dry controls already retained');
      temp=fs.mkdtempSync(join(lane,'staging-')); const coreDir=join(temp,'core'); fs.mkdirSync(coreDir); fs.chmodSync(coreDir,0o755);
      execFileSync('/usr/bin/tar',['-xpf','-','-C',coreDir],{input:git('archive',core,'--',...runtime)});
      if (mode==='dry') await dry(cases,coreDir,temp,regHash);
      else await live(cases,coreDir,temp,reg,regHash,shipped,proof);
    }
  } finally { if (temp) fs.rmSync(temp,{recursive:true,force:true}); if (fd!==null) fs.closeSync(fd); }
}
