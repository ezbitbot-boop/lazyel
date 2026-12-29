// Reference repositories are data. Only the destination's normal, approved --done command runs.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { UsageError, sha256 } from './util.mjs';
import { mentionsPath } from './match.mjs';
import { redactSecrets } from './guards/redact.mjs';
import { extractContract } from './transplant-contract.mjs';
import { assessFit } from './transplant-fit.mjs';

const OMIT = new Set(['node_modules','vendor','dist','target','build','coverage','__pycache__']);
const META = /^(?:package\.json|LICENSE(?:[.-][\w-]+)?|COPYING(?:[.-][\w-]+)?)$/i;
const LOCK = /^(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/;
const CODE = /\.(?:[cm]?[jt]sx?|py|go|rs)$/;
const TEST = /(?:^|\/)(?:test|tests|spec|__tests__)\/|(?:\.test|\.spec|_test)\.|(?:^|\/)test_/;
const below = (root, path) => { const rel = relative(root, path); return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)); };

function inputs(root, protectedNames, source, unresolved = []) {
  if (realpathSync(root) !== root || !lstatSync(root).isDirectory() || below(root, homedir()) || root.split(sep).some(part => part.startsWith('.')) || protectedNames.some(p => mentionsPath(root + '/', p))) throw new UsageError('transplant: 보호·홈·링크 경로를 원본 또는 대상으로 쓸 수 없다');
  const out = [];
  let count = 0, bytes = 0;
  function walk(at, depth) {
    if (depth > 24) throw new UsageError('transplant: 참고 폴더를 더 좁힌다 (깊이 상한)');
    for (const entry of readdirSync(at, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name))) {
      if (++count > 20000) throw new UsageError('transplant: 참고 폴더를 더 좁힌다 (파일 수 상한)');
      const file = join(at,entry.name), path = relative(root,file).split(sep).join('/');
      if (entry.name.startsWith('.') || OMIT.has(entry.name) || /[\x00-\x1f\x7f]/.test(path) || protectedNames.some(p => mentionsPath(file + '/',p))) continue;
      if (entry.isDirectory()) { if (realpathSync(file) === file) walk(file,depth+1); continue; }
      if (!entry.isFile()) continue;
      const meta = depth === 0 && META.test(entry.name), lock = depth === 0 && LOCK.test(entry.name);
      if (!meta && !lock && !CODE.test(entry.name)) continue;
      // Lock names signal package managers. Read only headers outside reference tests/manifests.
      const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const st = fstatSync(fd);
        if (!st.isFile() || st.nlink !== 1 || realpathSync(file) !== file) continue;
        const full = meta || (source && TEST.test(path));
        if (full && st.size > 512*1024) {
          unresolved.push({path,line:1,reason:'큰 원문 파일은 별도 검토가 필요하다'});
          continue;
        }
        const size = lock ? 0 : Math.min(full ? st.size : 2048, st.size);
        if ((bytes += size) > 12*1024*1024) throw new UsageError('transplant: 원문 범위를 더 좁힌다 (읽기 상한)');
        const buf = Buffer.alloc(size); let n = 0;
        while (n < size) { const read = readSync(fd,buf,n,size-n,n); if (!read) throw new UsageError('transplant: 읽는 중 원문이 달라졌다'); n += read; }
        out.push({path,text:buf.toString('utf8')});
      } finally { closeSync(fd); }
    }
  }
  walk(root,0);
  return out;
}

export function inspectTransplant(ctx, from, feature, addon, event) {
  if (!from || !feature?.trim() || feature.length > 160 || /[\x00-\x1f]/.test(feature)) throw new UsageError('transplant --from <참고 폴더> --feature <기능>');
  const bound = addon !== undefined || event !== undefined;
  if (bound && ![addon,event].every(v => typeof v === 'string' && /^[\w.-]{1,100}$/.test(v))) throw new UsageError('애드온 발화 대조는 --addon <정확한 ID> --event <정확한 이름>을 함께 준다');
  const root = resolve(ctx.workspace,from), target = ctx.workspace;
  if (root === target || below(root,target)) throw new UsageError('transplant: 참고 폴더와 대상 구현을 구분한다');
  const protectedNames = [...ctx.config.routing.protected.paths,...ctx.registry.addons.flatMap(a => a.protected.paths)];
  const unresolved = [];
  const source = inputs(root,protectedNames,true,unresolved), dest = inputs(target,protectedNames,false,unresolved);
  const contract = extractContract(source.filter(f => TEST.test(f.path)),feature);
  contract.unresolved.push(...unresolved);
  const fit = assessFit(source,dest);
  const shared = JSON.stringify({feature,contract,fit});
  if (redactSecrets(shared).count || Object.values(ctx.config.routing.protected.patterns).some(pattern => new RegExp(pattern,'i').test(shared))) throw new UsageError('transplant: 계약에 보호 값이 있어 내보내지 않는다. 비식별 예시를 준비한다');
  const host = bound ? {addon,event,discovered:ctx.registry.addons.some(a => a.id === addon)} : null;
  return { feature, contract, fit, host, digest:sha256(JSON.stringify(host ? [contract,addon,event] : contract)) };
}

// Only stdout of the current verified destination checks is passed in. An exit code, an
// unsigned observations.json or a source test title alone cannot match a single scenario.
export function compareObservations(contract, logs, host = null) {
  const seen = new Map(), duplicates = new Set();
  let invalid = false;
  let fired = false;
  for (const log of logs) for (const line of log.split(/\r?\n/)) {
    if (!line.startsWith('LZ-PARITY ')) continue;
    try {
      const obs = JSON.parse(line.slice(10));
      if (!Array.isArray(obs.args) || typeof obs.id !== 'string' || (Object.hasOwn(obs,'value') === (obs.error === true))) { invalid = true; continue; }
      if (host) {
        if (obs.addon !== host.addon || obs.event !== host.event) { invalid = true; continue; }
        fired = true;
      }
      if (seen.has(obs.id)) duplicates.add(obs.id);
      seen.set(obs.id,obs);
    } catch { invalid = true; }
  }
  const matched = [], mismatched = [], missing = [];
  for (const v of contract.cases) {
    const o = seen.get(v.id);
    if (!o) missing.push(v.id);
    else if (!duplicates.has(v.id) && isDeepStrictEqual(v.args,o.args) && (v.error ? o.error === true : Object.hasOwn(o,'value') && (v.loose ? (o.value === null || typeof o.value !== 'object') && v.expected == o.value : isDeepStrictEqual(v.expected,o.value)))) matched.push(v.id);
    else mismatched.push(v.id);
    seen.delete(v.id);
  }
  const behavior = !!matched.length && !invalid && !missing.length && !mismatched.length && !seen.size && !contract.unresolved.length;
  return { pass:behavior && (!host || (host.discovered && fired)), matched,mismatched,missing,invalid,foreign:seen.size,unresolved:contract.unresolved.length,
    ...(host ? {host:{...host,fired,behavior,liveConfirmed:false}} : {}) };
}
