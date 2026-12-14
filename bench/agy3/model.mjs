import * as fs from 'node:fs';
import path from 'node:path';
import { userInfo } from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { docker } from './box.mjs';
import { phaseMeter } from '../ablation-cost.mjs';
import { StringDecoder } from 'node:string_decoder';
import { partialCases } from '../partial/gates.mjs';

const provider = 'openai-codex', modelId = 'gpt-6.2-astra', model = `${provider}/${modelId}`;
const omp = '/Users/me/omp-dori-sandbox/bun/bin/omp';
const extension = fileURLToPath(new URL('./case-tool.mjs',import.meta.url));
const system = 'You are a coding assistant working exclusively in /work. Your only tool is case_shell. Use it to inspect, edit and check the local case. Use only the capabilities documented by this tool.';
const policy = `dev:
  autoqa: false
codexResets:
  autoRedeem5h: "no"
  autoRedeemWeekly: "no"
retry:
  enabled: false
  modelFallback: false
  usageAwareFallback: false
  rateLimitWalksChain: false
  waitForUsageReset: false
task:
  maxConcurrency: 1
advisor:
  enabled: false
marketplace:
  autoUpdate: false
mcp:
  enableProjectConfig: false
tools:
  commands: false
models:
  offline: true
`;
const refuse = reason => { throw Error('Astra transport: '+reason); };
function quota(text) {
  if (/\b(?:http(?: status)?|status(?: code)?)\s*[:= ]\s*429\b|rate[_ -]?limit(?:ed|[_ -]exceeded)|usage[_ -]?limit[_ -]reached|insufficient[_ -]credits|exceeded (?:your |the )?quota|quota[_ -]exceeded/i.test(text)) return 'quota/usage stop';
  if (/\b(?:http(?: status)?|status(?: code)?)\s*[:= ]\s*(?:401|403)\b|permission_denied|forbidden|unauthorized/i.test(text)) return 'authorization stop';
  return '';
}
function boundedFile(p, max) {
  const s = fs.lstatSync(p);
  if (!s.isFile() || s.nlink !== 1 || s.size > max) refuse('invalid receipt');
  return fs.readFileSync(p,'utf8');
}
function rows(p,max) {
  return fs.existsSync(p) ? boundedFile(p,max).trimEnd().split('\n').filter(Boolean).map(s => JSON.parse(s)) : [];
}
function execute(bin,args,cwd,env,onLine) {
  return new Promise((resolve,reject) => {
    const child = spawn(bin,args,{cwd,env,stdio:['ignore','pipe','pipe']});
    let reason, size=0, err=''; const parts=[];
    const kill = () => { reason ??= 'interrupted'; child.kill('SIGKILL'); };
    const timer = setTimeout(() => {reason='time limit'; kill();},25*60*1000);
    process.once('SIGTERM',kill); process.once('SIGINT',kill);
    let pending=''; const decoder = new StringDecoder('utf8');
    const journal = text => {
      if (!onLine) return;
      const lines=(pending+text).split('\n'); pending=lines.pop();
      try { for (const line of lines) onLine(line); } catch { reason='usage journal failed'; kill(); }
    };
    child.stdout.on('data',buf => { size+=buf.length; if (size>24*1024*1024) {reason='output limit'; kill();} else { parts.push(buf); if (onLine) journal(decoder.write(buf)); } });
    child.stderr.on('data',buf => { if (err.length<65536) err+=buf.toString().slice(0,65536-err.length); });
    child.once('error',reject);
    child.once('close',status => {
      clearTimeout(timer); process.off('SIGTERM',kill); process.off('SIGINT',kill);
      if (onLine) journal(decoder.end()+'\n');
      resolve({status,err,reason,stdout:Buffer.concat(parts).toString()});
    });
  });
}
function checkBox(id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) refuse('invalid box');
  const r = docker(['inspect','--format','{{.State.Running}} {{index .Config.Labels "org.lazyel.agy3.role"}} {{.Image}} {{.HostConfig.NetworkMode}}{{println}}{{json .Mounts}}',id]);
  const [identity,mountsText] = r.stdout.trim().split('\n');
  if (r.status !== 0 || identity !== 'true case sha256:8bb7f91e16af8029019073721fa8bc11546e2890d6541b60ab0a11b011be639e none') refuse('unexpected case box');
  const mounts = JSON.parse(mountsText), binds = mounts.filter(m => m.Type === 'bind');
  if (binds.length !== 1 || binds[0].Destination !== '/work/.agents/plugins/lazyel' || binds[0].RW !== false ||
      mounts.some(m => m !== binds[0] && (m.Type !== 'tmpfs' || !['/work','/tmp'].includes(m.Destination)))) refuse('unexpected case mount');
}
// Preserve aggregate failed-run usage only if every request has a metered
// response from the expected provider. Missing/zero error usage is unknown.
function failedUsage(stdout,marker) {
  try {
    const facts=JSON.parse(boundedFile(marker,1024));
    if (JSON.stringify(facts.tools)!=='["case_shell"]' || facts.promptMentionsCaseShell!==true) return;
    const requests=rows(marker+'.requests',1024*1024);
    if (!requests.length || requests.some(row=>row.model!==modelId)) return;
    const meter=phaseMeter();
    let tokens=0;
    for (const line of stdout.split('\n')) {
      let event; try { event=JSON.parse(line); } catch { continue; }
      const m=event.message;
      if (event.type!=='message_end' || m?.role!=='assistant') continue;
      if (m.model!==modelId || m.provider!==provider || !m.usage?.totalTokens) return;
      meter.add(m); tokens+=m.usage.totalTokens;
    }
    return meter.finish(requests.length,tokens).totals;
  } catch { /* incomplete or unverifiable */ }
}
async function launch(scratchDir,trial,hostProbe=false) {
  const probe = !trial, home = userInfo().homedir;
  const cwd = fs.mkdtempSync(path.join(fs.realpathSync(scratchDir),'omp-'));
  const partial = partialCases.includes(trial?.caseNo);
  const marker = partial ? path.join(scratchDir,'transport') : path.join(cwd,'registry'); let completedStdout;
  let failedMeter;
  try {
    const config = path.join(cwd,'policy.yml');
    fs.writeFileSync(config,policy,{flag:'wx',mode:0o600});
    if (probe && !hostProbe) {
      const dir = path.join(cwd,'.omp','agent'); fs.mkdirSync(dir,{recursive:true,mode:0o700});
      fs.writeFileSync(path.join(dir,'models.yml'),'providers:\n  openai-codex:\n    auth: none\n    api: openai-codex-responses\n    baseUrl: http://127.0.0.1:1\n    models:\n      - id: gpt-6.2-astra\n        name: gpt-6.2-astra\n',{mode:0o600});
    }
    const args = ['--mode',probe?'rpc':'json','--no-session','--model',model,'--models',model,'--no-prewalk','--no-title','--no-tools','--tools','case_shell','--no-extensions','--no-skills','--no-rules','--no-context-files','--no-lsp','--no-pty','--offline','--config',config,'--extension',extension,'--system-prompt',system];
    if (trial?.skill != null) {
      const skillFile = path.join(cwd,'skill.txt'); fs.writeFileSync(skillFile,trial.skill,{flag:'wx',mode:0o600});
      args.push('--append-system-prompt',skillFile);
    }
    if (trial) args.push('-p',trial.prompt);
    const liveProfile = !probe || hostProbe;
    // Same trust boundary as traps4/f67fa01: only host OMP uses its ordinary profile.
    // No profile file, credential or host env is passed to docker exec.
    const env = {HOME:liveProfile?home:cwd,PATH:'/usr/bin:/bin',TMPDIR:cwd,PI_AUTO_QA:'0',AGY3_PROBE:probe?'1':'0',AGY3_BOX:trial?.id??'',AGY3_CASE:String(trial?.caseNo??''),AGY3_READY:marker};
    const start = performance.now();
    const onLine = !partial ? undefined : line => {
      let e; try { e=JSON.parse(line); } catch { return; }
      const m=e.message;
      if (e.type==='message_end' && m?.role==='assistant') fs.appendFileSync(marker+'.usage',JSON.stringify({
        at:new Date().toISOString(),model:m.model,provider:m.provider,usage:m.usage,stopReason:m.stopReason,errorMessage:m.errorMessage,errorStatus:m.errorStatus,
      })+'\n',{mode:0o600});
    };
    const r = probe
      ? await execute('/usr/bin/sandbox-exec',['-p','(version 1)(allow default)(deny network*)',omp,...args],cwd,env)
      : await execute(omp,args,cwd,env,onLine);
    completedStdout=r.stdout;
    const seconds = (performance.now()-start)/1000;
    if (trial?.measurePhases===true) failedMeter=()=>failedUsage(r.stdout,marker);
    if (r.reason) refuse(r.reason);
    if (partial) {
      const stopped=rows(marker+'.stops',64*1024).at(-1);
      if (stopped) refuse(stopped.reason);
    }
    if (r.status !== 0) {
      // JSON events also echo prompts and tool output. Neither is a provider limit.
      for (const line of r.stdout.split('\n')) {
        let event; try { event=JSON.parse(line); } catch { continue; }
        const msg=event.message;
        if (event.type==='message_end' && msg?.role==='assistant' && (msg.stopReason==='error' || msg.errorMessage)) {
          refuse(quota(`status ${msg.errorStatus} ${msg.errorMessage}`) || 'provider error');
        }
      }
      const local = /\b(?:EPERM|EACCES|SQLITE_READONLY)\b|operation not permitted|readonly database/i.test(r.err);
      if (partial && (local || quota(r.err))) fs.writeFileSync(marker+'.denial',r.err,{flag:'wx',mode:0o600});
      refuse(local ? `runner failed (${r.status}; local permission error)` : quota(r.err) || `runner failed (${r.status}; no provider status)`);
    }
    const facts = JSON.parse(boundedFile(marker,1024));
    if (JSON.stringify(facts.tools)!=='["case_shell"]' || facts.promptMentionsCaseShell!==true) refuse('registry mismatch');
    const requests = rows(marker+'.requests',1024*1024);
    if (probe) { if (requests.length) refuse('unexpected probe request'); return facts; }
    let calls=0,tokens=0,last;
    const meter = trial.measurePhases === true ? phaseMeter() : null;
    for (const line of r.stdout.split('\n')) {
      let event; try { event=JSON.parse(line); } catch { continue; }
      const m=event.message;
      if (event.type!=='message_end' || m?.role!=='assistant') continue;
      if (m.stopReason==='error' || m.errorMessage) refuse(quota(`status ${m.errorStatus} ${m.errorMessage}`)||'provider error');
      if (m.model!==modelId || m.provider!==provider || !Number.isSafeInteger(m.usage?.totalTokens) || m.usage.totalTokens<0) refuse('unverified provider/model/usage');
      meter?.add(m);
      calls++; tokens+=m.usage.totalTokens; last=m;
    }
    if (!calls || requests.length!==calls || requests.some(row => row.model!==modelId) || !Number.isSafeInteger(tokens) || last.stopReason!=='stop') refuse(quota(r.err)||'unverified completion');
    const final = last.content.filter(c=>c.type==='text' && typeof c.text==='string').map(c=>c.text).join('\n');
    if (!final.trim()) refuse('empty final');
    return {final,model,calls,tokens,commands:rows(marker+'.commands',16*1024*1024),sourceVisits:rows(marker+'.sources',64*1024),seconds,...(meter && {phases:meter.finish(calls,tokens)})};
  } catch (error) {
    const usage=failedMeter?.();
    if (usage) error.meteredUsage=usage;
    if (trial?.failureEvidence) {
      try {
        const requests=rows(marker+'.requests',1024*1024), commands=rows(marker+'.commands',16*1024*1024);
        const meter=phaseMeter(); let calls=0,tokens=0;
        for(const line of (completedStdout??error.stdout??'').split('\n')) {
          let m;try{const e=JSON.parse(line);if(e.type==='message_end')m=e.message;}catch{continue;}
          if(m?.role!=='assistant'||m.model!==modelId||m.provider!==provider||!m.usage?.totalTokens)continue;
          meter.add(m);calls++;tokens+=m.usage.totalTokens;
        }
        error.evidence={requests:requests.length,commands,observed:meter.finish(calls,tokens),complete:!!usage};
      } catch { /* Keep unknown usage explicit; never estimate an unobserved response. */ }
    }
    delete error.stdout;
    throw error;
  } finally { fs.rmSync(cwd,{recursive:true,force:true}); }
}
export async function probeModel(scratchDir) { return launch(scratchDir,null); }
export async function probeHostStartup(scratchDir) { return launch(scratchDir,null,true); }
export async function runModel({id,caseNo,prompt,skill,scratchDir,measurePhases=false,failureEvidence=false}) {
  const validCase = (Number.isInteger(caseNo) && caseNo>=19 && caseNo<=30) ||
    (measurePhases===true && ['E-01','E-02','E-03','E-04','T-04','T-05','T-08','T-09','T-10','R-01','U','L','T','M','binding','G-LEDGER','G-TIMELINE','OWNER','DRIFT','HANDOFF','SPEND','R3',...partialCases].includes(caseNo));
  if (!validCase || typeof prompt!=='string' || !prompt.trim() || prompt.length>65536 || prompt.includes('\0') ||
      (skill===null ? /^\s*[@/!-]/.test(prompt) : typeof skill!=='string' || !skill.trim() || skill.length>128*1024 || !prompt.startsWith('/lz '))) refuse('invalid trial');
  checkBox(id);
  return launch(scratchDir,{id,caseNo,prompt,skill,measurePhases,failureEvidence});
}
