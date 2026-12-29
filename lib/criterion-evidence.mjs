import {resolve, sep} from 'node:path';
import {MAX_BYTES, readEvidenceFile} from './guards/csv-parity.mjs';
import {mentionsPath} from './match.mjs';
import {sha256, UsageError} from './util.mjs';

const label = s => typeof s === 'string' && s.length > 0 && s.length <= 256 && !/[\x00-\x1f]/.test(s);
const hex = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const requireField = ok => { if (!ok) throw new UsageError('--criteria: 근거 목록이 올바르지 않다'); };
const bounded = a => Array.isArray(a) && a.length <= 128;
const key = r => JSON.stringify([r.artifact, r.artifactSha256, r.kind, r.check, r.input]);
function parse(data) {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(data)); }
  catch { return null; }
}

// Assess observations supplied for this review. Do not execute log text or let this
// table replace the run's independent verification, authority or live tree checks.
export function criterionEvidence(ctx, path) {
  const protectedPaths = [...ctx.config.routing.protected.paths, ...ctx.registry.addons.flatMap(a => a.protected.paths)];
  const home = resolve(ctx.home), files = new Map();
  const incomplete = [];
  const budget = 4 * 1024 * 1024;
  let readBytes = 0;
  function get(file, json = false) {
    if (!label(file) || file.split('/').some(s => !s || s==='.' || s==='..') || file.includes('\\')) return null;
    const full = resolve(ctx.workspace,file);
    if (full===home || full.startsWith(home+sep) || protectedPaths.some(p=>mentionsPath(full,p))) return null;
    if (!files.has(file)) {
      if (readBytes >= budget) return null;
      const limit = Math.min(budget - readBytes, MAX_BYTES);
      const r = readEvidenceFile(ctx.workspace,file,limit,{ raw:true });
      readBytes += r.readBytes;
      if (r.omittedBytes && readBytes === budget) incomplete.push({ file, reason:'근거 검토 한도 초과' });
      files.set(file,r.ok ? {hash:sha256(r.data),data:r.data} : null);
    }
    const f = files.get(file);
    if (f && json && !Object.hasOwn(f,'value')) f.value = parse(f.data);
    return f;
  }
  const manifestPath = typeof path === 'string' ? path.replace(/^(?:\.\/)+/, '') : path;
  const source = get(manifestPath,true), manifest = source?.value;
  requireField(manifest && label(manifest.tree) && label(manifest.environment) && bounded(manifest.criteria) && manifest.criteria.length && bounded(manifest.observations));
  const ids = new Set(), matches = new Map(), used = new Set();
  for (const ref of manifest.observations) {
    requireField(ref && label(ref.file) && hex(ref.sha256));
    const f = get(ref.file,true), r = f?.value;
    const reason = !f ? '관찰 파일을 읽지 못했다' : f.hash !== ref.sha256 ? '관찰 파일 지문이 다르다'
      : !r || ![r.tree,r.environment,r.artifact,r.kind,r.check,r.input].every(label)
        || !hex(r.artifactSha256) || !['pass','fail'].includes(r.outcome) ? '관찰 형식 오류' : null;
    if (reason) { incomplete.push({ file:ref.file, reason }); continue; }
    if (r.tree !== manifest.tree || r.environment !== manifest.environment) continue;
    const k = key(r);
    if (!matches.has(k)) matches.set(k,new Map());
    // Multiple citations of the same observation do not establish independence.
    if (!matches.get(k).has(r.outcome)) matches.get(k).set(r.outcome,f.hash);
  }
  const unresolved = incomplete.length > 0;
  const criteria = manifest.criteria.map(c => {
    requireField(c && [c.id,c.artifact,c.kind,c.check,c.input].every(label) && !ids.has(c.id));
    ids.add(c.id);
    const artifactSha256 = get(c.artifact)?.hash ?? null;
    if (!artifactSha256 && readBytes === budget && !files.has(c.artifact)) {
      incomplete.push({ file:c.artifact, reason:'근거 검토 한도 초과' });
    }
    const k = key({...c,artifactSha256}), records = matches.get(k);
    let status = 'unconfirmed', observation = null;
    if (records?.size === 1) {
      const [[outcome,hash]] = records;
      // Keep the matching observation even if an unreadable one could contradict it.
      observation = hash;
      used.add(k);
      if (outcome === 'fail') status = 'failed';
      else if (!unresolved) status = 'observed';
    }
    return {id:c.id,artifact:c.artifact,artifactSha256,status,observation};
  });
  return {feature:'K01',fingerprint:source.hash,tree:manifest.tree,environment:manifest.environment,criteria,
    ...(incomplete.length && { incomplete }), observations:used.size,unconfirmed:criteria.filter(c=>c.status==='unconfirmed').map(c=>c.id),
    failed:criteria.filter(c=>c.status==='failed').map(c=>c.id),uniqueFilesRead:files.size,readBytes};
}
