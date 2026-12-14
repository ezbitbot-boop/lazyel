import { opendirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { readEvidenceFile } from './guards/csv-parity.mjs';
import { redactSecrets } from './guards/redact.mjs';
import { detectProtected } from './gates.mjs';
import { computeOutcome, verifyChain } from './report.mjs';
import { sha256 } from './util.mjs';

const RUN_ID = /^\d{8}-\d{6}-[0-9a-f]{4}$/;
const LIMIT = { entries:1024, bytes:32 * 1024 * 1024, checks:32, steps:1024 };

function record(ctx, dir, id, workspaceDigest, read) {
  const run = JSON.parse(read(dir,'run.json'));
  if (run.id !== id || run.state !== 'closed' || run.outcome !== 'verified' || !Number.isFinite(Date.parse(run.closedAt)) ||
      run.classification?.protected?.is !== false || run.classification.blocked || run.classification.protectedRead ||
      run.classification.injection?.length || run.reportExtra?.unverified?.length) return;
  const done = run.brief?.done;
  if (run.brief?.noCheck || !Array.isArray(done) || !done.length || done.length > LIMIT.checks ||
      done.some(d => typeof d?.cmd !== 'string' || !d.cmd.trim() || d.cmd.length > 4096 || d.expect !== 0)) return;
  const sensitive = text => redactSecrets(text).count || text.includes('[가림]') ||
    detectProtected(text,ctx.config.routing,ctx.registry.addons,run.classification.kinds).is;
  if (sensitive(JSON.stringify([run.task,run.brief,run.reportExtra]))) return;

  const raw = read(dir,'steps.jsonl');
  if (!raw.endsWith('\n')) return;
  const lines = raw.slice(0,-1).split('\n');
  if (lines.length > LIMIT.steps || run.head?.n !== lines.length || !verifyChain(lines)) return;
  const steps = lines.map(line=>JSON.parse(line)), opening=steps[0], close=steps.at(-1);
  if (opening.type !== 'open' || opening.runId !== id || opening.workspaceDigest !== workspaceDigest ||
      opening.task !== run.task || opening.facts?.protected !== false || close.type !== 'report' ||
      close.outcome !== 'verified' || run.head.h !== close.h || steps.some((s,i) => s.id !== `s${i+1}` || s.redacted ||
        s.status === 'uncertain' || s.verdict === 'inconclusive' || s.type === 'hold' ||
        (i !== 0 && s.type === 'open') || (s !== close && s.type === 'report'))) return;
  const outcome = computeOutcome(run,steps);
  if (outcome.verdict !== 'verified' || outcome.unverified.length || close.review !== outcome.review || close.word !== outcome.word) return;

  // A complete check round runs each brief item once, in order. Derive every log name
  // from that sequence, never from the receipt or from a path in the task/brief.
  const checks = steps.filter(s=>s.type==='check'), final = checks.slice(-done.length);
  const briefAt = steps.findLastIndex(s=>s.type==='brief');
  if (final.length !== done.length || checks.length % done.length || steps.indexOf(final[0]) <= briefAt ||
      checks.some((s,i)=>s.index !== i % done.length || s.log !== `logs/check-${i+1}.log`)) return;
  for (const [i,s] of final.entries()) {
    if (s.verdict !== 'verified' || s.cmd !== done[i].cmd || s.expect !== 0 || s.exit !== 0 ||
        s.signal !== null || s.timedOut !== false || s.envMoved?.length || !s.fingerprint || s.fingerprint !== final[0].fingerprint) return;
    const log = read(dir,`logs/check-${checks.length-final.length+i+1}.log`);
    if (sha256(log).slice(0,16) !== s.logSha256 || !log.startsWith(`$ ${s.cmd}\n# exit=0 expect=0 signal=null timedOut=false\n`) || sensitive(log)) return;
  }
  return {id,commands:final.map(s=>s.cmd)};
}

export function distillRecords(ctx) {
  const root=join(ctx.workspace,'.lazyel','runs'), ids=[], records=[];
  if (!ctx.config.ok || detectProtected(ctx.workspace+'/',ctx.config.routing,ctx.registry.addons).is) return [];
  try {
    if (realpathSync.native(root) !== root) return [];
    const dir=opendirSync(root);
    try {
      let entry, count=0;
      while ((entry=dir.readSync())) {
        if (++count > LIMIT.entries) return [];
        if (entry.isDirectory() && RUN_ID.test(entry.name)) ids.push(entry.name);
      }
    } finally { dir.closeSync(); }
  } catch { return []; }
  const digest=sha256(ctx.workspace);
  let bytes=0;
  function read(dir,file) {
    if (realpathSync.native(dir) !== dir) throw new Error('Linked history');
    const evidence=readEvidenceFile(dir,file);
    bytes+=evidence.readBytes;
    if (!evidence.ok || bytes > LIMIT.bytes) throw new Error('Incomplete history');
    return evidence.text;
  }
  for (const id of ids.sort()) {
    try {
      const found=record(ctx,join(root,id),id,digest,read);
      if (found) records.push(found);
    } catch { /* Malformed, oversized, or concurrently removed history is not evidence. */ }
    if (bytes > LIMIT.bytes) return [];
  }
  return records;
}
