// The packet is an observation, not a verdict, an approval, or a run mutation.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';
import { csvParity, readEvidenceFile } from './guards/csv-parity.mjs';
import { pendingPolicy } from './guards/policy-source.mjs';
import { redactSecrets } from './guards/redact.mjs';
import { lintSlop } from './guards/slop.mjs';
import { mentionsPath } from './match.mjs';
import { latestChecks, openHolds, recordProblems } from './report.mjs';
import { checkedOutput, listTree, loadRun, readSteps } from './run.mjs';
import { sha256 } from './util.mjs';

const TEXT_BYTES = 4096;
const RUN_ID = /^\d{8}-\d{6}-[a-f\d]{4}$/;
const UNKNOWN = { readBytes: 0, omittedBytes: null, totalBytes: null, unit: 'bytes' };
const unavailable = () => ({ ok: false, text: '', ...UNKNOWN });
const beneath = (path, root) => path === root || path.startsWith(root + sep);

function regular(path, max) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > max || realpathSync.native(path) !== path) throw Error('기록을 쓸 수 없다');
}
function pointer(path) {
  try { regular(path, 8192); return JSON.parse(readFileSync(path, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

// findOpen cleans stale pointers. A reviewer may not remove or adopt anything.
function active(ctx) {
  const local = pointer(join(ctx.workspace, '.lazyel/open.json'));
  const lock = pointer(join(ctx.home, 'open-run.json'));
  if (!local && (!lock || lock.workspace !== ctx.workspace)) return null;
  if (!local || lock?.workspace !== ctx.workspace || lock.id !== local.id || !RUN_ID.test(local.id) || !lock.head?.h) throw Error('실행이 묶여 있지 않다');
  const dir = join(ctx.workspace, '.lazyel/runs', local.id);
  regular(join(dir, 'run.json'), 512 * 1024); regular(join(dir, 'steps.jsonl'), 8 * 1024 * 1024);
  const found = loadRun(ctx.workspace, local.id);
  if (found?.run.id !== local.id || !found.run.head?.h || found.run.state === 'closed') throw Error('활성 실행이 아니다');
  return found;
}

function readNamed(ctx, path) {
  if (typeof path !== 'string' || !path) return unavailable();
  const full = resolve(ctx.workspace, path);
  const locked = [...ctx.config.routing.protected.paths, ...ctx.registry.addons.flatMap(a => a.protected.paths)];
  if (beneath(full, resolve(ctx.home)) || locked.some(p => mentionsPath(full, p))) return unavailable();
  return readEvidenceFile(ctx.workspace, path);
}

// Never export code, command output, policy text, CSV rows or arbitrary structured configuration.
// For prose, withhold the entire passage on a credential marker (including multiline values).
function displayable(text) {
  return !redactSecrets(text).count && !/(?:password|passwd|비밀번호|암호|인증키|비밀키|secret|credential|token|authorization|bearer|private[ _-]?key|api[ _-]?key|access[ _-]?key|-----BEGIN |:\/\/[^\s/]+@|\/(?:Users|home)\/|(?:^|\s)~\/|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f])/i.test(text);
}
function coveredBy(tree, ctx, path, file) {
  const blob = tree[relative(ctx.workspace, resolve(ctx.workspace, path)).split(sep).join('/')];
  if (!file.ok || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(blob)) return false;
  return createHash(blob.length === 40 ? 'sha1' : 'sha256').update(`blob ${file.readBytes}\0`).update(file.text).digest('hex') === blob;
}
function observe(file, limit) {
  let prefix = file.text;
  if (file.readBytes > limit) {
    prefix = new TextDecoder('utf-8', { ignoreBOM: true }).decode(Buffer.from(prefix).subarray(0, limit), { stream: true });
  }
  const readBytes = Buffer.byteLength(prefix), totalBytes = file.totalBytes;
  return { prefix, bounds: { readBytes, omittedBytes: totalBytes === null ? null : totalBytes - readBytes, totalBytes, unit: 'bytes' } };
}

export function localReviewPacket(ctx, mode, { artifact, source, id = 'id', amount = 'amount' } = {}) {
  if (!['verify', 'summary', 'slop'].includes(mode)) throw Error('알 수 없는 로컬 검토 방식이다');
  const packet = { mode, verifierEvidence: false, provenance: { unrecordedDiffAuthorship: 'unknown' }, humanAuthority: false };
  let fingerprint = null, runId = null;
  const finish = (eligible, reason) => {
    packet.reason = reason;
    packet.verifierEvidence = eligible && mode === 'verify';
    return { packet, eligible, fingerprint, runId };
  };
  try {
    const found = active(ctx);
    let treeFiles, guarded = false;
    if (found) {
      const {run} = found;
      runId = run.id;
      const { steps, chainOk } = readSteps(found, ctx.home);
      const opened = steps[0];
      if (!chainOk || opened?.type !== 'open' || typeof opened.facts?.protected !== 'boolean' || recordProblems(run, steps).length) return finish(false, '실행 기록이 온전하지 않다.');
      guarded = opened.facts.protected;
      packet.receiptTip = steps.at(-1).h;
      const answer = steps.findLast(s => s.type === 'answer');
      if (openHolds(steps).length || !['working','verified','briefing'].includes(run.state) || (run.ask?.required && !['proceed','reduce'].includes(answer?.answer))) return finish(false, '실행이 멈춰 있거나 결정을 기다린다.');
      // Use the chained task, not the editable run.task, to name the required evidence.
      if (mode === 'verify' && /\bcsv\b/i.test(opened.task) && (typeof artifact !== 'string' || extname(artifact).toLowerCase() !== '.csv' || !source)) return finish(false, 'CSV 검토에는 따로 지정한 원본과 결과물이 필요하다.');
      const policy = opened.policyFiles ?? [];
      if (policy.length > 16 || pendingPolicy(policy, path => { const f = readNamed(ctx, path); return f.ok ? f.text : null; })) return finish(false, '지정한 정책 원본을 쓸 수 없거나 승인이 남았다.');
      if (guarded && mode !== 'verify') return finish(false, '보호된 실행이라 글을 내보내지 않는다.');
      if (mode === 'verify') {
        const tree = listTree(ctx.workspace);
        if (!tree?.hash) return finish(false, '현재 작업 폴더 지문을 구할 수 없다.');
        fingerprint = tree.hash; treeFiles = JSON.parse(tree.text);
        packet.tree = fingerprint;
        packet.provenance.treeComparedToOpening = !run.openTree ? 'unknown' : run.openTree === fingerprint ? 'unchanged' : 'changed';
        const checks = latestChecks(run, steps);
        packet.checks = { expected: checks.length, sealedCurrentPassed: 0, failed: 0 };
        if (checks.length > 32) return finish(false, '한정된 검토에 비해 확인이 너무 많다.');
        packet.checks.observations = [];
        for (const [i,c] of checks.entries()) {
          if (c?.verdict === 'failed') packet.checks.failed++;
          if (c?.verdict !== 'verified' || c.fingerprint !== fingerprint || c.envMoved?.length || c.timedOut || c.signal || c.cmd !== run.brief.done[i].cmd || c.expect !== run.brief.done[i].expect || c.exit !== c.expect) continue;
          const output = checkedOutput(found.dir, c); // Validate digest. Export only fixed counters, not log prose.
          if (output.length >= 262144) return finish(false, '확인 출력이 잘렸을 수 있고 빠진 바이트를 모른다.');
          const counts = {};
          for (const match of output.matchAll(/^(?:#\s*|\u2139\s*)?(tests|suites|pass|fail|skipped|cancelled|todo)\s+(\d{1,9})\s*$/gm)) counts[match[1]] = Number(match[2]);
          packet.checks.observations.push({ index: i, exit: c.exit, expectedExit: c.expect, outputBytes: Buffer.byteLength(output), counts });
          packet.checks.sealedCurrentPassed++;
        }
        if (run.state !== 'verified' || !checks.length || packet.checks.sealedCurrentPassed !== checks.length || steps.findLast(s => s.type === 'independent')?.verdict === 'failed') return finish(false, '현재 통과한 확인이 다 갖춰지지 않았다.');
        const parities = new Map(steps.filter(s => s.type === 'parity').map(s => [s.contract, s]));
        if ([...parities.values()].some(s => !s.pass || s.fingerprint !== fingerprint)) return finish(false, '기록된 대조 확인이 실패했거나 낡았다.');
      }
    } else if (mode === 'verify') return finish(false, '검증에는 같은 작업 폴더의 활성 실행이 필요하다.');

    if (artifact === undefined && mode === 'verify' && source === undefined) {
      const supported = packet.checks.observations.every(c => c.counts.tests > 0 && c.counts.pass > 0 && c.counts.fail === 0);
      return finish(supported, supported ? '현재 봉인된 시험 개수만 있다.' : '지정한 결과물도, 쓸 만한 시험 개수도 없다.');
    }
    const ext = typeof artifact === 'string' ? extname(artifact).toLowerCase() : '';
    const csv = ext === '.csv' || source !== undefined;
    if ((!csv && !['.md','.txt','.rst','.adoc'].includes(ext)) || (csv && ext !== '.csv')) {
      packet.artifact = { ...UNKNOWN }; return finish(false, '지원하지 않는 결과물이다. 스크린샷은 근거 자료가 아니다.');
    }
    const target = readNamed(ctx, artifact);
    const {prefix, bounds} = observe(target, csv ? Infinity : TEXT_BYTES);
    packet.artifact = bounds;
    if (!target.ok || bounds.omittedBytes !== 0 || !prefix.trim()) return finish(false, '결과물이 없거나 비었거나 끝이 빠졌다.');
    if (treeFiles && !coveredBy(treeFiles, ctx, artifact, target)) return finish(false, '결과물이 확인한 파일 상태와 묶이지 않았다.');
    if (mode === 'verify' && !csv && (pendingPolicy(['artifact'], () => prefix) || /pending (?:human )?approval|not (?:yet )?(?:approved|authori[sz]ed)|승인\s*대기|미승인/i.test(prefix))) return finish(false, '지정한 결과물에 풀리지 않은 승인이 있다.');
    if (mode === 'verify' && !csv && /\bcsv\b/i.test(prefix) && /screenshot|screen shot|스크린샷|화면\s*캡처/i.test(prefix)) return finish(false, '스크린샷 주장은 독립된 CSV 자료가 아니다.');
    if (csv) {
      const src = typeof source === 'string' && extname(source).toLowerCase() === '.csv' && resolve(ctx.workspace, source) !== resolve(ctx.workspace, artifact) ? readNamed(ctx, source) : unavailable();
      packet.source = observe(src, Infinity).bounds;
      if (!src.ok || (treeFiles && !coveredBy(treeFiles, ctx, source, src))) return finish(false, '독립된 완전한 CSV 원본이 필요하다.');
      if (!guarded) {
        packet.source.digest = sha256(src.text);
        packet.artifact.digest = sha256(target.text);
      }
      packet.csv = csvParity(src.text, target.text, { id, amount });
      return finish(packet.csv.ok, packet.csv.reason);
    }
    if (!guarded) {
      if (!displayable(prefix)) return finish(false, '민감하거나 지원하지 않는 글이라 내보내지 않는다.');
      packet.artifact.text = prefix;
      if (mode === 'slop') packet.slop = lintSlop(prefix).slice(0, 16).map(({line,rule}) => ({line,rule}));
    }
    packet.artifact.lines = prefix.split(/\r?\n/).length;
    return finish(true, guarded ? '보호된 근거라 개수만 있다.' : '지정한 글 전체다. 작성자나 사람 승인은 추정하지 않는다.');
  } catch { return finish(false, '근거나 실행 기록을 쓸 수 없다.'); }
}
