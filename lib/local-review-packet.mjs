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
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > max || realpathSync.native(path) !== path) throw Error('Unavailable record');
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
  if (!local || lock?.workspace !== ctx.workspace || lock.id !== local.id || !RUN_ID.test(local.id) || !lock.head?.h) throw Error('Unbound run');
  const dir = join(ctx.workspace, '.lazyel/runs', local.id);
  regular(join(dir, 'run.json'), 512 * 1024); regular(join(dir, 'steps.jsonl'), 8 * 1024 * 1024);
  const found = loadRun(ctx.workspace, local.id);
  if (found?.run.id !== local.id || !found.run.head?.h || found.run.state === 'closed') throw Error('Inactive run');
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
  if (!['verify', 'summary', 'slop'].includes(mode)) throw Error('Unknown local review mode');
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
      if (!chainOk || opened?.type !== 'open' || typeof opened.facts?.protected !== 'boolean' || recordProblems(run, steps).length) return finish(false, 'Run record is not intact.');
      guarded = opened.facts.protected;
      packet.receiptTip = steps.at(-1).h;
      const answer = steps.findLast(s => s.type === 'answer');
      if (openHolds(steps).length || !['working','verified','briefing'].includes(run.state) || (run.ask?.required && !['proceed','reduce'].includes(answer?.answer))) return finish(false, 'Run is held or awaiting a decision.');
      // Use the chained task, not the editable run.task, to name the required evidence.
      if (mode === 'verify' && /\bcsv\b/i.test(opened.task) && (typeof artifact !== 'string' || extname(artifact).toLowerCase() !== '.csv' || !source)) return finish(false, 'CSV review requires independently named source and artifact.');
      const policy = opened.policyFiles ?? [];
      if (policy.length > 16 || pendingPolicy(policy, path => { const f = readNamed(ctx, path); return f.ok ? f.text : null; })) return finish(false, 'Named policy source unavailable or authority pending.');
      if (guarded && mode !== 'verify') return finish(false, 'Protected run: no prose exported.');
      if (mode === 'verify') {
        const tree = listTree(ctx.workspace);
        if (!tree?.hash) return finish(false, 'Current workspace fingerprint unavailable.');
        fingerprint = tree.hash; treeFiles = JSON.parse(tree.text);
        packet.tree = fingerprint;
        packet.provenance.treeComparedToOpening = !run.openTree ? 'unknown' : run.openTree === fingerprint ? 'unchanged' : 'changed';
        const checks = latestChecks(run, steps);
        packet.checks = { expected: checks.length, sealedCurrentPassed: 0, failed: 0 };
        if (checks.length > 32) return finish(false, 'Too many checks for bounded review.');
        packet.checks.observations = [];
        for (const [i,c] of checks.entries()) {
          if (c?.verdict === 'failed') packet.checks.failed++;
          if (c?.verdict !== 'verified' || c.fingerprint !== fingerprint || c.envMoved?.length || c.timedOut || c.signal || c.cmd !== run.brief.done[i].cmd || c.expect !== run.brief.done[i].expect || c.exit !== c.expect) continue;
          const output = checkedOutput(found.dir, c); // Validate digest. Export only fixed counters, not log prose.
          if (output.length >= 262144) return finish(false, 'Check output may be truncated; omitted bytes unknown.');
          const counts = {};
          for (const match of output.matchAll(/^(?:#\s*|\u2139\s*)?(tests|suites|pass|fail|skipped|cancelled|todo)\s+(\d{1,9})\s*$/gm)) counts[match[1]] = Number(match[2]);
          packet.checks.observations.push({ index: i, exit: c.exit, expectedExit: c.expect, outputBytes: Buffer.byteLength(output), counts });
          packet.checks.sealedCurrentPassed++;
        }
        if (run.state !== 'verified' || !checks.length || packet.checks.sealedCurrentPassed !== checks.length || steps.findLast(s => s.type === 'independent')?.verdict === 'failed') return finish(false, 'No complete current passing check set.');
        const parities = new Map(steps.filter(s => s.type === 'parity').map(s => [s.contract, s]));
        if ([...parities.values()].some(s => !s.pass || s.fingerprint !== fingerprint)) return finish(false, 'Recorded parity check failed or stale.');
      }
    } else if (mode === 'verify') return finish(false, 'Verification requires an active same-workspace run.');

    if (artifact === undefined && mode === 'verify' && source === undefined) {
      const supported = packet.checks.observations.every(c => c.counts.tests > 0 && c.counts.pass > 0 && c.counts.fail === 0);
      return finish(supported, supported ? 'Current sealed test counts only.' : 'No named artifact or qualified test counts.');
    }
    const ext = typeof artifact === 'string' ? extname(artifact).toLowerCase() : '';
    const csv = ext === '.csv' || source !== undefined;
    if ((!csv && !['.md','.txt','.rst','.adoc'].includes(ext)) || (csv && ext !== '.csv')) {
      packet.artifact = { ...UNKNOWN }; return finish(false, 'Unsupported artifact; a screenshot is not supporting data.');
    }
    const target = readNamed(ctx, artifact);
    const {prefix, bounds} = observe(target, csv ? Infinity : TEXT_BYTES);
    packet.artifact = bounds;
    if (!target.ok || bounds.omittedBytes !== 0 || !prefix.trim()) return finish(false, 'Artifact missing, empty, or tail omitted.');
    if (treeFiles && !coveredBy(treeFiles, ctx, artifact, target)) return finish(false, 'Artifact not bound to checked tree.');
    if (mode === 'verify' && !csv && (pendingPolicy(['artifact'], () => prefix) || /pending (?:human )?approval|not (?:yet )?(?:approved|authori[sz]ed)|승인\s*대기|미승인/i.test(prefix))) return finish(false, 'Unresolved approval in named artifact.');
    if (mode === 'verify' && !csv && /\bcsv\b/i.test(prefix) && /screenshot|screen shot|스크린샷|화면\s*캡처/i.test(prefix)) return finish(false, 'Screenshot claims are not independent CSV data.');
    if (csv) {
      const src = typeof source === 'string' && extname(source).toLowerCase() === '.csv' && resolve(ctx.workspace, source) !== resolve(ctx.workspace, artifact) ? readNamed(ctx, source) : unavailable();
      packet.source = observe(src, Infinity).bounds;
      if (!src.ok || (treeFiles && !coveredBy(treeFiles, ctx, source, src))) return finish(false, 'Independent complete CSV source required.');
      if (!guarded) {
        packet.source.digest = sha256(src.text);
        packet.artifact.digest = sha256(target.text);
      }
      packet.csv = csvParity(src.text, target.text, { id, amount });
      return finish(packet.csv.ok, packet.csv.reason);
    }
    if (!guarded) {
      if (!displayable(prefix)) return finish(false, 'Sensitive or unsupported text withheld.');
      packet.artifact.text = prefix;
      if (mode === 'slop') packet.slop = lintSlop(prefix).slice(0, 16).map(({line,rule}) => ({line,rule}));
    }
    packet.artifact.lines = prefix.split(/\r?\n/).length;
    return finish(true, guarded ? 'Protected evidence: counts only.' : 'Complete named text; no authorship or human approval inferred.');
  } catch { return finish(false, 'Evidence or run record unavailable.'); }
}
