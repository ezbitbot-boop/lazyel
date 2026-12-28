import {evidenceReader} from './evidence-input.mjs';
import {failPrint} from './guards/stagnation.mjs';
import {sha256,UsageError} from './util.mjs';

// K10: before a third repair on one premise, say where the failing check broke. The
// discriminating observation is a control run of the same runner on a known-good target at
// that attempt: it failing too means the runner broke; it passing means the product ran and
// failed, whatever its log says about permissions (`expected 200, got 403 Forbidden`). Without
// that control a refusal in the log stops at once, without a probe. The same message on
// different boundaries is not one failure. stagnation() still owns the repeated-failure
// warnings during `check`.
const REFUSAL = /permission denied|operation not permitted|\bE(?:ACCES|PERM)\b|usage[ _]limit|rate[ _]limit(?:ed|_exceeded)?\b|quota[ _](?:exceeded|reached)|access denied|\bHTTP(?:\/\d+(?:\.\d+)?)?\s+(?:401|403|429)\b|\b401 Unauthorized\b|\b403 Forbidden\b|\b429 (?:Too Many Requests|RESOURCE_EXHAUSTED)\b/i;
const NOT_STARTED = new Set([126, 127]); // POSIX shell: found but not executable, not found.
const DECISION = {
  pass:'done', permission:'halt', runner:'fix-runner',
};
const NEXT = {
  done:'최신 시도가 통과했다. 수리를 더 하지 않는다',
  halt:'권한·한도 거절이다. 원인 탐침이나 재시도 없이 멈추고 사람에게 보고한다',
  'fix-runner':'제품이 실행되지 않았다. 제품 코드를 고치지 말고 실행기·환경을 바로잡거나 보고한다',
  discriminate:'같은 전제로 같은 실패가 반복됐다. 세 번째 수리 전에 같은 실행기로 정상 대상을 돌리는 대조 검사 하나를 먼저 한다',
  'change-premise':'제품이 실행돼 같은 전제로 같은 실패가 반복됐다. 세 번째 같은 수리를 하지 말고 전제를 바꾸거나 멈추고 보고한다',
  repair:'아직 반복이 아니다. 기록한 전제로 수리를 이어간다',
};
// A test that passed may have `403 Forbidden` in its name.
const PASSED = /^[ \t]*(?:ok\b|PASS\b|[\u2713\u2714\u221a]).*$/gm;
const premiseKey = text => text.trim().toLowerCase().replace(/\s+/g,' ');

export function triageRepairs(ctx, manifest) {
  const read = evidenceReader(ctx), source = read(manifest);
  if (!source) throw new UsageError('failures --repairs: 수리 기록을 읽을 수 없다');
  let record;
  try { record = JSON.parse(source.text); } catch { throw new UsageError('failures --repairs: JSON이 아니다'); }
  const attempts = record?.attempts;
  const exit = v => Number.isInteger(v) && v >= 0 && v <= 255;
  if (!Array.isArray(attempts) || !attempts.length || attempts.length > 50 || !attempts.every(a =>
    a && typeof a.id === 'string' && a.id && typeof a.premise === 'string' && a.premise.trim() && exit(a.exit) && typeof a.log === 'string' &&
    (a.control === undefined || a.control && exit(a.control.exit) && (a.control.log === undefined || typeof a.control.log === 'string'))))
    throw new UsageError('failures --repairs: attempts[]마다 id·premise·exit·log, 선택 control{exit,log}');
  const text = file => {
    const input = read(file);
    if (!input) throw new UsageError(`failures --repairs: 로그를 끝까지 읽을 수 없다: ${file}`);
    return input.text;
  };
  const incomplete = [];
  const classify = a => {
    const log = text(a.log), control = a.control?.log === undefined ? '' : text(a.control.log);
    const {print,line} = failPrint(log);
    const boundary = a.exit === 0 ? 'pass'
      : REFUSAL.test(control.replace(PASSED, '')) || a.control?.exit !== 0 && REFUSAL.test(log.replace(PASSED, '')) ? 'permission'
      : NOT_STARTED.has(a.exit) ? 'runner'
      : !a.control ? 'unknown'
      : a.control.exit === 0 ? 'product' : 'runner';
    return {id:a.id, premise:a.premise, exit:a.exit, control:a.control ? a.control.exit : null, failPrint:a.exit === 0 ? null : print, line, boundary};
  };
  const last = attempts.at(-1), latest = classify(last);
  const rows = attempts.slice(0,-1).flatMap(a => {
    try {
      const row = classify(a);
      // A control on a shared log covers that very observation. Equal
      // failure text in two independent logs cannot transfer a control.
      if (row.boundary === 'unknown' && latest.boundary === 'product'
          && a.log === last.log && a.exit === last.exit) row.boundary = 'product';
      return [row];
    }
    catch (error) {
      if (!(error instanceof UsageError)) throw error;
      incomplete.push({ id:a.id, reason:error.message });
      return [];
    }
  });
  rows.push(latest);
  // An unknown boundary cannot establish a second product failure.
  const repeats = latest.boundary === 'pass' ? 0 : rows.filter(r => premiseKey(r.premise) === premiseKey(latest.premise) &&
    r.failPrint === latest.failPrint && r.boundary === latest.boundary).length;
  const decision = DECISION[latest.boundary] ?? (repeats < 2 ? 'repair' : latest.boundary === 'unknown' ? 'discriminate' : 'change-premise');
  return {feature:'K10', fingerprint:sha256(source.text), check:typeof record.check === 'string' ? record.check : null,
    attempts:rows, ...(incomplete.length && {incomplete}), latest:latest.id, boundary:latest.boundary, repeats, decision, next:NEXT[decision]};
}
