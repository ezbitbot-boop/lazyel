// The /lz run: one human-started run at a time, a four-line brief, receipts for every check and
// external effect, and a closing report. State lives in <workspace>/.lazyel/runs/<id>/.

import { SEEN_FILE, bypassFlags, observedFlags, observedReads, observedTool } from './hook-observation.mjs';
import {
  accessSync, appendFileSync, closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, readlinkSync,
  realpathSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, sep } from 'node:path';
import { gitExecutable } from './win-acl.mjs';
import { HARD, ROOT, UsageError, VERDICT_WORD, bytes, coreVersion, homeClosed, isSafeCliPath, oneLine, readJson, sha256, writeAtomic } from './util.mjs';
import { classify } from './classify.mjs';
import {missingGoals, newInputs, outsideScope, scopePaths, sealScope, taskScopeIssue} from './work-scope.mjs';
import { parseModel, seatFor, tierRank } from './elements.mjs';
import { gateCheck } from './gates.mjs';
import { appendLedger, estimatePool, readPool } from './pool.mjs';
import { asShellReads, assessCommand, commandName, parseCommands, powershellCall, splitCommands } from './guards/destructive.mjs';
import { shellCall } from './guards/shell-call.mjs';
import { existsAs, leadsTo, namesIn } from './places.mjs';
import { assumptionKey, briefHash, briefText, buildReport, checkBinding, computeOutcome, factsOf, fallbacksOf, latestChecks, openHolds, ownerProof, recordProblems, reviewPolicy, settledEffects, stageProgress, swallowedText, verifyChain } from './report.mjs';
import { reportLines } from './guards/report-lines.mjs';
import { findClaims, positiveClaim } from './guards/claims.mjs';
import { auditTests, isTestFile, isTestConfig, uncommittedTests } from './guards/tests-audit.mjs';
import { BROKEN_STRUCTURE, changedDocStructure } from './guards/structure.mjs';
import { failedArtifacts, retraceArtifacts, staleRunEvidence, unbackedEdits } from './guards/artifacts.mjs';
import { isImagePath, isMediaPath } from './filekind.mjs';
import { effectClaim } from './guards/effect-claims.mjs';
import { envMoved, envPrint, inlinePreload } from './guards/check-env.mjs';
import { failPrint, stagnation } from './guards/stagnation.mjs';
import { auditStubs } from './guards/stubs.mjs';
import { gapLine, impactGap, unbackedPasses } from './guards/impact-gap.mjs';
import { nothingRan, swallowedFailure } from './guards/check-output.mjs';
import { FLAKY_RERUNS, flakyWarning, flipped, mixedReason } from './guards/flaky.mjs';
import { PLAN_MAX_STEPS, approvalKey, newPlan, planPending, planText, planWanted } from './plan-gate.mjs';
import { redactRecord, redactSecrets } from './guards/redact.mjs';
import { coreProvenance } from './provenance.mjs';
import { loadPlaybooks, matchPlaybooks, missingHelpers } from './playbooks.mjs';
import { approvedChecks, markTried, readVerifySkill } from './verify-skill.mjs';
import { checkExists } from './guards/exists.mjs';
import { makeDocContract } from './doc-contract.mjs';
import { missingDocRequirements } from './guards/doc-checklist.mjs';
import { researchCitations } from './guards/research-citations.mjs';
import { ompAuthor, ompAudit } from './omp-audit.mjs';
import { sourceDocument, sourceFigureIndex } from './guards/source-figures.mjs';
import { pendingPolicy, policySources } from './guards/policy-source.mjs';
import { applyRollback, captureCheckpoint, stagedAndGone, collisionText, planRollback } from './rollback.mjs';
import { approvedScenarios, scenarioFiles, scenarioPin } from './scenario-files.mjs';
import {shortPlan,shortCurrent} from './short-path.mjs';
import {goldenPlan} from './refactor-plan.mjs';
import {captureGolden,compareGolden,updateGolden} from './refactor-golden.mjs';
import {refactorMetrics,metricDelta} from './refactor-metrics.mjs';
import {selectEvidence,prepareEvidence,finishEvidence,auditEvidence} from './auto-evidence.mjs';
import {autoVisual} from './auto-visual.mjs';
import { previewImpact, reportChecks, transcriptStart } from './auto-checks.mjs';
import {sketchCard} from './sketch.mjs';

// How long the hook's note about a CLI call stays usable. A person may sit on an approval prompt
// between the hook and the command, so this is minutes, not seconds.
const SESSION_FRESH_MS = 600000;
const LEVELS = ['low', 'medium', 'high', 'xhigh'];
// Files this tool has to read and hash itself in one listing (changed, untracked, or everything when
// the workspace is not a git repository). Past this no receipt is tied to the tree.
const HASH_FILES_LIMIT = 200000;
const CHECK_RUNNER = fileURLToPath(new URL('./exec-check.mjs', import.meta.url));
const ESCALATION_REASONS = ['failed_check', 'interface_change', 'conflicting_evidence'];
// Commands whose exit code says nothing about the work, whatever the work did.
const CONSTANT = new Set(['true', 'false', ':', 'echo', 'printf', 'exit', 'pwd', 'date', 'whoami', 'hostname', 'sleep', 'cd', 'rem', 'ver']);
const SHELL_NAMES = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'eval']);
const CODE_NAMES = /^(python[\d.]*|node|nodejs|bun|deno|perl|ruby|php|lua)$/;
// Code that does nothing, or only prints a fixed value.
const EMPTY_CODE = /^(\d+|pass|true|false|null|undefined|1;|""|''|(process\.|sys\.|os\._?)?exit\(\s*0?\s*\);?|(?:(?:console\.log|print|puts|say|echo)\s*\(?\s*)?(?:"[^"$#{}]*"|'[^'$#{}]*'|\d+)\s*\)?\s*;?)?$/;
const JOINT_REASON = {
  '|': '파이프는 앞 명령의 종료 코드를 버린다',
  '||': '|| 는 앞 명령의 실패를 통과로 바꾼다',
  ';': '; 나 줄바꿈 뒤에서는 마지막 명령의 종료 코드만 남는다',
  '&': '& 로 뒤에 보낸 명령은 종료 코드를 남기지 않는다',
};
// A done check only looks. Anything that leaves a mark outside the workspace is work, recorded with `lazyel step`.
const EFFECTS = [
  /^git\s+(-[cC]\s+\S+\s+)*(push|commit|merge|rebase|tag|pull|stash|am|cherry-pick|revert)\b/,
  /^(npm|pnpm|yarn|bun|cargo|gem|twine|docker|podman|helm)\s+(publish|push|login|upload)\b/,
  // Looking into a folder of that name, or running the tests in it, is no release.
  /^(?!(?:test|\[\[?|ls|stat|file|wc|du|cat|head|tail|grep|diff|cmp|pytest|jest|vitest|mocha|node\s+--test)\s)(\S+\s+){0,2}(deploy|publish|release)\b/,
  /^(curl|wget|http|https|xh)\b.*\s(-X\s*|--request[=\s]+|--method[=\s]+)?(POST|PUT|PATCH|DELETE)\b/,
  /^(curl|wget)\b.*\s(-d|--data(-\w+)?|-F|--form|-T|--upload-file|--post-data|--post-file)\b/,
  /^(gh|glab)\s+\S+\s+(create|merge|close|delete|edit|comment|reopen|upload)\b/,
  // The same as a script: `./deploy.sh`, `sh scripts/release.sh`.
  /^((ba|z)?sh\s+(-[exu]+\s+)?|node\s+|python3?\s+|ruby\s+|bun\s+)?(?!(\S*\/)?tests?\/)\S*\/(deploy|publish|release)(?![\w-]*[-_](test|check|lint|dry|verify|spec|notes)\b)([-_.]\w+)*(?=\s|$)(?!.*\s--(check|verify|dry-run|help|version|test)\b)/,
];

export const NEXT = Object.freeze({
  awaiting_answer: '사용자에게 한 번 묻고(ask_question) 답을 기록한다: lazyel answer proceed|reduce|cancel',
  briefing: '브리프 5줄을 쓴다: lazyel brief --goal … --done "<명령>" --scope … --limit … [--escape …]',
  working: '일을 한 뒤 완료 확인을 돌린다: lazyel check',
  verified: '보고하고 닫는다: lazyel report',
  held: '멈춘다. 보류는 사람이 그 효과의 주인에서 본 뒤 lazyel resolve <단계 ID>로 푼다. 다시 하지 않는다. 닫으려면 lazyel report(판정불가)',
  closed: '닫힌 실행이다',
});
const policyNext = '사람 결정 필요. lazyel report로 보류를 보고하고, 승인된 원문으로 새 실행을 연다.';

const stateDir = (workspace) => join(workspace, '.lazyel');
const runDir = (workspace, id) => join(stateDir(workspace), 'runs', id);
const iso = (ctx) => new Date(ctx.now()).toISOString();

// Symlinked spellings of one folder (/var vs /private/var) must name the same workspace.
export function canonical(path) {
  const full = resolve(path);
  try {
    // The native call also settles letter case (/PRIVATE/TMP, c:\ vs C:\) on file systems that ignore it.
    return realpathSync.native(full);
  } catch {
    return full;
  }
}

// macOS finds a file by either Unicode form of its name but keeps the form it was made with, and git
// lists the composed one: a Korean name whose two spellings differ only in that is not an alias.
export const samePath = (a, b) => a.normalize('NFC') === b.normalize('NFC');

// `session` is what the hook saw for this very call: { model, conversationId, lz, alias }, or null.
// `baseline`: run the done checks once on the untouched tree when the brief is written. On by
// default only for a real run (no injected exec or fingerprint), so unit tests keep their queues.
export function makeContext({ workspace, home, config, registry, now = () => Date.now(), exec = null, fingerprint = null, session = null, env = process.env, baseline = exec === null && fingerprint === null }) {
  return { workspace: canonical(workspace), home, config, registry, now, exec, fingerprint, session, env, baseline };
}

// ---- storage -------------------------------------------------------------------------------


export function saveRun(dir, run) {
  writeAtomic(join(dir, 'run.json'), `${JSON.stringify(run, null, 2)}\n`);
}

function readPointer(file) {
  try {
    return readJson(file);
  } catch {
    return null;
  }
}

const lockFile = (home) => join(home, 'open-run.json');

// The record is intact when the hash chain holds and its tip is the one last written by this tool.
// The tip is kept twice, in run.json and in the lock outside the workspace, so cutting lines off the
// end of steps.jsonl shows up just like editing one.
export function readSteps(found, home = null) {
  const file = join(found.dir, 'steps.jsonl');
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
  const steps = [];
  for (const line of lines) {
    try {
      steps.push(JSON.parse(line));
    } catch {
      // Counted through chainOk; an unreadable line is never treated as a receipt.
    }
  }
  const tips = [found.run?.head];
  const lock = home ? readPointer(lockFile(home)) : null;
  if (lock?.id && lock.id === found.run?.id) tips.push(lock.head);
  const tipOk = tips.filter(Boolean).every((tip) => tip.n === lines.length && tip.h === steps.at(-1)?.h);
  return { lines, steps, chainOk: verifyChain(lines) && tipOk };
}

// Receipts are append-only and hash-chained, so an edit made outside this tool shows up in the report.
// The caller saves run.json afterwards; the lock is updated here.
function appendStep(ctx, found, fields) {
  const { lines, steps } = readSteps(found);
  const prev = lines.length ? steps.at(-1)?.h ?? 'broken' : '0';
  // A secret in a receipt, a reason or a command is masked before it is chained into the record.
  const { record: clean, count } = redactRecord(fields);
  const record = { id: `s${lines.length + 1}`, ts: iso(ctx), ...clean, ...(count ? { redacted: (clean.redacted ?? 0) + count } : {}), prev };
  const h = sha256(prev + JSON.stringify(record)).slice(0, 16);
  appendFileSync(join(found.dir, 'steps.jsonl'), `${JSON.stringify({ ...record, h })}\n`);
  found.run.head = { n: lines.length + 1, h };
  const lock = readPointer(lockFile(ctx.home));
  if (lock?.id === found.run.id) writeAtomic(lockFile(ctx.home), `${JSON.stringify({ ...lock, head: found.run.head })}\n`);
  return { ...record, h };
}

export function loadRun(workspace, id) {
  const dir = runDir(workspace, id);
  const file = join(dir, 'run.json');
  try {
    const run = readJson(file);
    // A run.json without its basic shape is treated as no run at all.
    if (typeof run?.id !== 'string' || typeof run.state !== 'string' || !run.classification) return null;
    return { dir, workspace, run };
  } catch {
    return null;
  }
}

// Runs in the order they opened. The id only carries whole seconds, so two runs opened in the same
// second share a prefix and differ in their random tail; sorting by name put them in random order.
// `openedAt` is the record of when a run started, and the id breaks a tie inside one millisecond.
export function listRuns(workspace, {problems = []} = {}) {
  const dir = join(stateDir(workspace), 'runs');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).sort().map((id) => {
    const found = loadRun(workspace, id);
    if (!found) problems.push(id);
    return found;
  }).filter(Boolean)
    .sort((a, b) => (Date.parse(a.run.openedAt) - Date.parse(b.run.openedAt)) || (a.run.id < b.run.id ? -1 : a.run.id > b.run.id ? 1 : 0));
}

// The single open run, wherever it is. Read-only callers leave stale pointers alone.
export function findOpen({ workspace, home, cleanup = true }) {
  const lock = readPointer(lockFile(home));
  if (lock?.workspace && lock?.id) {
    const found = loadRun(lock.workspace, lock.id);
    if (found && found.run.state !== 'closed') return found;
  }
  if (cleanup) rmSync(lockFile(home), { force: true });
  if (!workspace) return null;
  const pointerFile = join(stateDir(workspace), 'open.json');
  const pointer = readPointer(pointerFile);
  if (pointer?.id) {
    const found = loadRun(workspace, pointer.id);
    if (found && found.run.state !== 'closed') return found;
  }
  if (cleanup) rmSync(pointerFile, { force: true });
  return null;
}

// Exclusive create: of two `open` calls racing for the slot, exactly one gets it.
function acquire(ctx, run) {
  mkdirSync(ctx.home, { recursive: true });
  const pointer = { workspace: ctx.workspace, id: run.id, openedAt: run.openedAt, head: run.head };
  try {
    writeFileSync(lockFile(ctx.home), `${JSON.stringify(pointer)}\n`, { flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
  writeAtomic(join(stateDir(ctx.workspace), 'open.json'), `${JSON.stringify({ id: run.id })}\n`);
  return true;
}

function unlock(ctx) {
  rmSync(lockFile(ctx.home), { force: true });
  rmSync(join(stateDir(ctx.workspace), 'open.json'), { force: true });
}

const sessionFile = (home) => join(home, 'session.json');

export const readMarker = (home) => readPointer(sessionFile(home));

// The PreToolUse hook writes this just before a CLI call it recognised: the live session model, the
// conversation, and whether the user typed the command. It lives in the Lazyel home, not in the
// workspace, so a `cd` or --workspace cannot step around it.
export function writeMarker(home, marker) {
  mkdirSync(home, { recursive: true });
  writeAtomic(sessionFile(home), `${JSON.stringify(marker)}\n`);
}

// The hook's note for this call, used once. It counts only for a subcommand the hook saw on that
// command line and only while fresh. Anything else means the session is unknown, and an unknown
// session never holds a gate seat.
export function takeSession(home, sub, { now = Date.now(), keep = false } = {}) {
  const marker = readPointer(sessionFile(home));
  const subs = Array.isArray(marker?.subs) ? marker.subs : [];
  const age = now - Date.parse(marker?.at);
  if (!subs.includes(sub) || !(age >= -5000 && age <= SESSION_FRESH_MS)) return null;
  if (!keep) {
    const left = subs.filter((name, index) => index !== subs.indexOf(sub));
    if (left.length) writeMarker(home, { ...marker, subs: left });
    else rmSync(sessionFile(home), { force: true });
  }
  return {
    model: typeof marker.model === 'string' ? marker.model : null,
    conversationId: marker.conversationId ?? null,
    lz: marker.lz === true,
    ...(marker.readApproval ? { readApproval: marker.readApproval } : {}),
    ...(marker.rollbackApproval ? { rollbackApproval: marker.rollbackApproval } : {}),
    ...(marker.ownerApproval ? { ownerApproval: marker.ownerApproval } : {}),
    ...(marker.shownChecks ? { shownChecks: marker.shownChecks } : {}),
    ...(typeof marker.planApproval === 'string' ? { planApproval: marker.planApproval } : {}),
    alias: marker.alias === true,
  };
}

// When each hook event last reached this plugin, written by the hooks into the Lazyel home.
// `doctor` reads it as proof the host runs them; `open` reads it to tell such a host from a
// launcher that has none.
export { SEEN_FILE };

export function hookSeen(home) {
  const seen = readPointer(join(home, SEEN_FILE));
  return ['SessionStart', 'PreToolUse', 'Stop'].some((event) => typeof seen?.[event]?.at === 'string');
}

// Session identity is diagnostic only: never adopt the run or transfer its approvals.
export function differentConversation(run, id) {
  return typeof run.conversationId === 'string' && !!run.conversationId.trim()
    && typeof id === 'string' && !!id.trim() && id !== run.conversationId;
}

// A headless agent run (`-p --model <id>`) has no host hook, so no marker. Whoever launched the
// agent knows the model it passed and may say so in LAZYEL_SESSION_MODEL. That value is weaker
// than the hook's: it is used only when the hook saw nothing, is recorded as launcher-declared,
// and the gate judges it exactly as it judges a hook-seen name. The hook asks a person before a
// command inside the session sets it, but a script the hook does not read into can set it too. So
// in a Lazyel home where a hook has ever run (`hooked`) the value is refused: under such a host a
// call with no hook note is a call the hook did not see, and its model stays unknown.
export function withLauncherModel(session, env = {}, { hooked = false } = {}) {
  const declared = typeof env.LAZYEL_SESSION_MODEL === 'string' ? env.LAZYEL_SESSION_MODEL.trim() : '';
  if (!declared) return session;
  if (session) {
    return session.model && session.model !== declared ? { ...session, declaredModel: declared } : session;
  }
  if (hooked) return { model: null, conversationId: null, lz: false, alias: false, source: 'launcher-refused', declaredModel: declared };
  return { model: declared, conversationId: null, lz: false, alias: false, source: 'launcher-declared' };
}

function requireOpen(ctx, states) {
  const found = findOpen(ctx);
  if (!found) throw new UsageError('열린 실행이 없다. 사용자가 /lz <업무>로 시작한다');
  if (found.workspace !== ctx.workspace) {
    throw new UsageError(`열린 실행 ${found.run.id}은 다른 작업 폴더에 있다: ${found.workspace}`);
  }
  if (states && !states.includes(found.run.state)) {
    if (found.run.state === 'held') {
      const holds = openHolds(readSteps(found).steps);
      const next = holds.some(s => s.kind === 'policy') ? policyNext : NEXT.held;
      throw new UsageError(`보류 중이라 멈춘다 (${holds.map(s => `${s.id} ${s.name}`).join(', ')}). ${next}`, 3);
    }
    throw new UsageError(`지금 상태(${found.run.state})에서는 할 수 없다. 다음: ${NEXT[found.run.state]}`);
  }
  return found;
}

// A quota refusal holds every run that would follow it, not just this one: the pool is the
// account's. The note lives in the Lazyel home, where the session cannot write.
const quotaFile = (home) => join(home, 'quota-hold.json');
export const readQuotaHold = (home) => readPointer(quotaFile(home));

// ---- helpers -------------------------------------------------------------------------------

// What git names an object: the hash of `blob <size>\0` and the content, read in pieces so a large
// file costs no memory. A symbolic link is hashed as the path it holds, the way git stores it.
function blobId(path, algorithm, stat) {
  const hash = createHash(algorithm);
  if (stat.isSymbolicLink()) {
    const target = Buffer.from(readlinkSync(path));
    return hash.update(`blob ${target.length}\0`).update(target).digest('hex');
  }
  if (!stat.isFile()) return `other:${stat.mode}`;
  hash.update(`blob ${stat.size}\0`);
  const fd = openSync(path, 'r');
  try {
    const chunk = Buffer.allocUnsafe(Math.min(1 << 20, stat.size || 1));
    for (let read = readSync(fd, chunk); read > 0; read = readSync(fd, chunk)) {
      hash.update(chunk.subarray(0, read));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

// Absolute on Windows: a bare name would be looked up in the workspace first.
const GIT = gitExecutable();

// What git may take from the repository's own config as "unchanged" without looking: a size and a
// whole-second mtime (checkStat=minimal), or an mtime that was put back (trustctime=false).
const LOOK = ['-c', 'core.fsmonitor=false', '-c', 'core.checkStat=default', '-c', 'core.trustctime=true'];

// On Windows git takes a file's creation time for its change time, so an edit of the same size whose
// mtime was put back looks unchanged to it whatever the config says. Node reads the real change
// time there: a file changed well after its own mtime is read.
const TIME_BLIND = process.platform === 'win32';
function timePutBack(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  return Boolean(stat?.isFile()) && stat.ctimeMs - stat.mtimeMs > 1000;
}

function gitList(dir, args, env = {}) {
  const result = spawnSync(GIT, [...LOOK, 'ls-files', '-z', ...args], {
    cwd: dir,
    maxBuffer: 1 << 30,
    windowsHide: true,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', ...env },
  });
  return result.status === 0 ? result.stdout.toString('utf8').split('\0').filter(Boolean) : null;
}

// A clean index entry can name LF bytes even when the check read CRLF. Each converted CRLF
// shortens the stored blob by one byte. Ask for sizes in one local batch, not for blob contents.
function storedSizes(dir, ids) {
  const sizes = new Map();
  if (!ids.size) return sizes;
  const result = spawnSync(GIT, ['--no-replace-objects', '-c', 'protocol.allow=never', 'cat-file', '--batch-check=%(objectname) %(objectsize)'], {
    cwd: dir, encoding: 'utf8', maxBuffer: 1 << 30, windowsHide: true, input: [...ids].join('\n') + '\n',
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
  });
  for (const line of (result.stdout ?? '').trimEnd().split('\n')) {
    const [id, size] = line.split(' ');
    if (/^\d+$/.test(size)) sizes.set(id, Number(size));
  }
  return sizes;
}

export function canTrackRefactorTarget(workspace,key) {
  const git=spawnSync(GIT,['-c','core.fsmonitor=false','check-ignore','-q','--',key],{cwd:workspace,env:{...process.env,LC_ALL:'C',GIT_OPTIONAL_LOCKS:'0'}});
  return git.status===1 || (git.status===128 && /not a git repository/.test(String(git.stderr)));
}

// Node's Windows stat has neither an owner SID nor Unix permission bits.
// Inspect the DACL without interpolating filenames into a shell command.
// Only this account and the system's privileged principals may have access.
export function windowsPrivate(...paths) {
  if (!paths.length || paths.some(path => !/^[a-z]:\\/i.test(path) || path.includes('|'))) return false;
  const system = process.env.SystemRoot;
  if (!system || !/^[a-z]:\\/i.test(system)) return false;
  const powershell = join(system, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const script = `
    $ErrorActionPreference = 'Stop'
    $sid = [Security.Principal.SecurityIdentifier]
    $user = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $trusted = @($user, 'S-1-5-18', 'S-1-5-32-544')
    foreach ($path in $env:LAZYEL_ACL_PATHS.Split('|')) {
      $acl = if ([IO.Directory]::Exists($path)) { [IO.Directory]::GetAccessControl($path) } else { [IO.File]::GetAccessControl($path) }
      if ($acl.GetOwner($sid).Value -notin @($user, 'S-1-5-32-544')) { exit 1 }
      $rules = $acl.GetAccessRules($true, $true, $sid)
      if (!$rules.Count) { exit 1 }
      foreach ($rule in $rules) {
        if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin $trusted) { exit 1 }
      }
    }
    exit 0`;
  const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    cwd:system, windowsHide:true, timeout:20000, stdio:'ignore',
    env:{ SystemRoot:system, LAZYEL_ACL_PATHS:paths.join('|') },
  });
  return result.status === 0;
}

export function observeGoldenNode(workspace,permission,argv,timeout,maxBuffer) {
  return spawnSync(process.execPath,[permission,...argv],{cwd:workspace,env:{},shell:false,timeout,killSignal:'SIGKILL',maxBuffer,input:Buffer.alloc(0)});
}

export function runGit(dir, args, { encoding = 'utf8', input, timeout } = {}) {
  const result = spawnSync(GIT, ['-c', 'core.fsmonitor=false', ...args], {
    cwd: dir,
    encoding,
    input,
    timeout,
    maxBuffer: 1 << 30,
    windowsHide: true,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  });
  if (result.error) return { ok: false, reason: result.error.message, stdout: '' };
  if (result.status !== 0) {
    return {
      ok: false,
      reason: (String(result.stderr ?? '') || `git ${args[0]} exited ${result.status}`).trim(),
      stdout: result.stdout ?? '',
    };
  }
  return { ok: true, stdout: result.stdout ?? '', ...(result.stderr?.length ? { stderr: result.stderr } : {}) };
}

function hasGitDir(dir) {
  if (process.env.GIT_DIR) return true;
  let cur = resolve(dir);
  while (true) {
    if (existsSync(join(cur, '.git'))) return true;
    const parent = dirname(cur);
    if (parent === cur) return false;
    cur = parent;
  }
}

// Git is asked, because it passes by a `.git` that is empty or broken and answers for the
// repository above, where this folder may be one entry (a submodule) without an inside.
const hasOwnRepository = (dir) => {
  if (!existsSync(join(dir, '.git'))) return false;
  const inside = runGit(dir, ['rev-parse', '--show-prefix']);
  return inside.ok && inside.stdout.trim() === '';
};

// A workspace that lies inside a folder an outer repository ignores (`tmp/`, a dotfiles repository
// with `*`): that repository lists nothing of it, so it says nothing about what changed in here.
const ignoredByOuter = (dir) => !hasOwnRepository(dir) && runGit(dir, ['check-ignore', '-q', '.']).ok;

function gitHead(dir) {
  if (!hasGitDir(dir)) return null;
  const res = runGit(dir, ['rev-parse', 'HEAD']);
  return res.ok ? (res.stdout.trim() || null) : null;
}

// Only the repeat nudge uses metadata. A completion receipt must still use listTree.
export function repeatFingerprint(workspace) {
  const hash = createHash('sha256');
  let count = 0;
  const note = (dir, file) => {
    if (++count > HASH_FILES_LIMIT) throw new RangeError('반복 지문 한도를 넘었다');
    const st = lstatSync(join(dir, file), { throwIfNoEntry: false });
    hash.update(`${file}\0${st?.size}:${st?.mtimeMs}\0`);
  };
  try {
    const repo = hasGitDir(workspace) && !ignoredByOuter(workspace) ? runGit(workspace, ['rev-parse', '--show-toplevel']) : null;
    if (repo?.ok) {
      const root = repo.stdout.replace(/\r?\n$/, '');
      const res = runGit(workspace, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--', '.', ':(exclude).lazyel']);
      if (!res.ok) return null;
      hash.update(res.stdout);
      for (const entry of res.stdout.split('\0')) if (entry) note(root, entry.slice(3));
    } else {
      const walk = (prefix) => {
        for (const entry of readdirSync(join(workspace, prefix), { withFileTypes: true })) {
          if (!prefix && ['.git', '.lazyel'].includes(entry.name)) continue;
          const file = join(prefix, entry.name);
          if (entry.isDirectory()) walk(file); else note(workspace, file);
        }
      };
      walk('');
    }
    return hash.digest('hex').slice(0, 16);
  } catch { return null; }
}

// The state a check receipt vouches for: every file in the workspace that git tracks, plus every
// untracked file git would not ignore, each with the id of its content. No folder is left out by
// its name; what .gitignore names is left out, and so is the run record (.lazyel at the top).
// A tracked file that git reports unchanged keeps the id from the index, so only changed and
// untracked files are read. Where there is no git repository, or the one above ignores this whole
// folder, every file is read; a repository found inside such a folder is listed by git.
// null when the tree cannot be listed or holds more files to read than HASH_FILES_LIMIT.
const MODE_KEY = '\0mode';
export function listTree(root) {
  const files = {};
  let budget = HASH_FILES_LIMIT;
  let algorithm = 'sha1';
  const own = (key, path, id, storedSize) => {
    try {
      const stat = lstatSync(path);
      if (id && (!stat.isFile() || storedSize === stat.size)) files[key] = id;
      else {
        if (--budget < 0) throw new RangeError('읽을 파일이 너무 많다');
        files[key] = blobId(path, algorithm, stat);
      }
      if (process.platform !== 'win32' && stat.isFile() && (stat.mode & 0o777) !== 0o644) files[key + MODE_KEY] = (stat.mode & 0o777).toString(8);
    } catch (error) {
      // A file that is not there is left out, so committing its deletion changes nothing here.
      if (budget < 0) throw error;
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') files[key] = 'unreadable';
    }
  };
  const walk = (dir, prefix) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      files[prefix] = 'unreadable';
      return;
    }
    for (const entry of entries) {
      if (prefix === '' && (entry.name === '.git' || entry.name === '.lazyel')) continue;
      if (!entry.isDirectory()) own(prefix + entry.name, join(dir, entry.name));
      else inner(join(dir, entry.name), `${prefix}${entry.name}/`);
    }
  };
  const inner = (dir, prefix) => {
    if (!hasOwnRepository(dir) || !fromGit(dir, prefix)) walk(dir, prefix);
  };
  // false when `dir` is not inside a git work tree.
  const fromGit = (dir, prefix) => {
    if (!hasGitDir(dir)) return false;
    const scope = prefix === '' ? ['--', '.', ':(exclude).lazyel'] : [];
    const tracked = gitList(dir, ['-s', '-v', ...scope]);
    const changed = tracked && gitList(dir, ['-m', '-d', ...scope]);
    const untracked = changed && gitList(dir, ['-o', '--exclude-standard', ...scope]);
    if (!untracked) return false;
    const touched = new Set(changed);
    const ids = new Set();
    for (const line of tracked) {
      const id = /^H 100\d+ ([0-9a-f]+) 0\t/.exec(line)?.[1];
      if (id) ids.add(id);
    }
    const sizes = storedSizes(dir, ids);
    if (TIME_BLIND) for (const line of tracked) { const path = line.slice(line.indexOf('\t') + 1); if (timePutBack(join(dir, path))) touched.add(path); }
    for (const line of tracked) {
      const [, tag, mode, id, stage, path] = /^(\S) (\d+) ([0-9a-f]+) (\d)\t([\s\S]*)$/.exec(line) ?? [];
      if (path === undefined) continue;
      if (id.length === 64) algorithm = 'sha256';
      const key = prefix + path;
      // `H` is an ordinary index entry. Anything else (assume-unchanged, skip-worktree, unmerged) is
      // read from disk, because git would not report a change to it.
      if (mode === '160000') files[key] = id;
      else if (tag !== 'H' || stage !== '0' || touched.has(path)) own(key, join(dir, path));
      else own(key, join(dir, path), id, sizes.get(id));
      // A submodule's entry says which commit is recorded; what is in it is listed from the inside,
      // or read as plain files when its own repository is missing.
      if (mode === '160000' && existsSync(join(dir, path))) inner(join(dir, path), `${key}/`);
    }
    for (const path of untracked) {
      // A folder in this list is a repository of its own that this one does not track.
      if (!path.endsWith('/')) own(prefix + path, join(dir, path));
      else if (!fromGit(join(dir, path), prefix + path)) walk(join(dir, path), prefix + path);
    }
    return true;
  };
  try {
    if ((hasGitDir(root) && ignoredByOuter(root)) || !fromGit(root, '')) walk(root, '');
  } catch {
    return null;
  }
  const text = JSON.stringify(Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1))));
  return { hash: sha256(text).slice(0, 16), text };
}

// Git cannot describe empty folders. Bind only directory paths explicitly named
// by the brief, leaving unrelated build and cache directories out of receipts.
function scopedDirectories(workspace, scope) {
  if (!scope) return [];
  const paths = scopePaths(scope) ?? [scope.replace(/^\.\//, '').replace(/\/$/, '')];
  const named = paths.filter(path => {
    if (/[\\:\0]/.test(path)) return false;
    let dir = workspace;
    for (const part of path.split('/')) {
      if (!part || ['.', '..', '.git', '.lazyel'].includes(part)) return false;
      dir = join(dir, part);
      try { if (!lstatSync(dir).isDirectory()) return false; }
      catch { return false; }
    }
    return true;
  });
  // A build folder Git ignores comes and goes with the check itself.
  return named.filter(path => !runGit(workspace, ['check-ignore', '-q', '--', `${path}/`]).ok);
}

// Keep file hashes compatible with the opening tree and existing receipts. A
// separate directory observation on a check can invalidate that file proof.
export function receiptTree(workspace, run, steps, tree = listTree(workspace)) {
  if (!tree) return null;
  const dirs = new Set(scopedDirectories(workspace, run.brief?.scope));
  const changed = new Set();
  for (const check of latestChecks(run, steps)) {
    if (!Array.isArray(check?.directories) || check.fingerprint !== tree.hash) continue;
    const recorded = new Set(check.directories);
    for (const dir of recorded) if (!dirs.has(dir)) changed.add(dir);
    for (const dir of dirs) if (!recorded.has(dir)) changed.add(dir);
  }
  return changed.size ? { ...tree, hash: 'scope-changed', changed: [...changed] } : tree;
}

// phase: 'before' a check round, 'after' it, or at 'report'. Tests pass their own function.
function snapshot(ctx, phase) {
  if (!ctx.fingerprint) return listTree(ctx.workspace);
  const hash = ctx.fingerprint(ctx.workspace, phase);
  return hash ? { hash, text: null } : null;
}

function writeOpeningTree(dir, run, listing) {
  if (!listing?.text) return;
  writeAtomic(join(dir, 'tree-open.json'), listing.text);
  const sources = Object.entries(JSON.parse(listing.text)).filter(([file]) => sourceDocument(file));
  const text = JSON.stringify(Object.fromEntries(sources));
  writeAtomic(join(dir, 'source-tree.json'), text);
  run.sourceTree = sha256(text).slice(0, 16);
}

// The paths two listings differ in, by content or by permissions.
export const differing = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)].filter((key) => before[key] !== after[key]).map((key) => key.replace(MODE_KEY, '')))];

function changedPaths(beforeText, afterText) {
  try {
    const before = JSON.parse(beforeText);
    const after = JSON.parse(afterText);
    return differing(before, after).sort().slice(0, 5);
  } catch {
    return [];
  }
}

// Every path that differs from the sealed opening tree, or null when that tree cannot be trusted.
export function openChanges(dir, run, nowText) {
  if (!nowText) return null;
  try {
    const raw = readFileSync(join(dir, 'tree-open.json'), 'utf8');
    if (sha256(raw).slice(0, 16) !== run.openTree) return null;
    const before = JSON.parse(raw);
    const after = JSON.parse(nowText);
    return differing(before, after);
  } catch {
    return null;
  }
}

// The uncommitted tests as they were at open, or null when that record is gone or was edited.
function openingTests(dir, sealed) {
  try {
    const raw = readFileSync(join(dir, 'tests-open.json'), 'utf8');
    return sha256(raw) === sealed ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// The tree as it is now, set against what the last passing check round saw.
function treeNow(ctx, found, steps, now = snapshot(ctx, 'report')) {
  now = receiptTree(ctx.workspace, found.run, steps, now);
  if (now?.changed) return now;
  const sealed = latestChecks(found.run, steps).find((check) => check?.verdict === 'verified')?.fingerprint ?? null;
  const file = join(found.dir, 'tree.json');
  const stored = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const comparable = now?.text && stored && sealed && sha256(stored).slice(0, 16) === sealed;
  return { hash: now?.hash ?? null, changed: comparable && now.hash !== sealed ? changedPaths(stored, now.text) : [] };
}

// `docs 폴더의 README.md` is docs/README.md where that file is there, not the README at the top.
function folderSource(workspace, task, name) {
  if (name.includes('/')) return name;
  const at = String.raw`(?:/|\s*(?:폴더|디렉터리|디렉토리))\s*(?:(?:안|아래|밑)?의|(?:안|아래|밑)?에\s*있는)\s*["\x60]?(?:\./)?`;
  const folder = new RegExp(String.raw`([\p{L}\p{M}\w./-]*[\p{L}\p{M}\w])["\x60]?${at}${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u').exec(task)?.[1].replace(/^\.\//, '');
  return folder && researchText(workspace, `${folder}/${name}`) !== null ? `${folder}/${name}` : name;
}

// A quoted `more info.md` reads as the command `more` and its document `info.md` (classify.mjs MENTION); where the
// workspace holds a document of the whole quoted name, that is the one named.
function quotedSource(workspace, task, name) {
  const quoted = new RegExp(String.raw`([\x60"])([\p{L}\p{M}\w-]+ +${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\1`, 'u').exec(task)?.[2];
  return quoted && researchText(workspace, quoted) !== null ? quoted : name;
}

export const checkKey = (done) => sha256(JSON.stringify(done)).slice(0, 16);

// A run whose deliverable is a report on things outside the workspace: `--research`, or a task
// that asks for sources. Checks that compare a document with the local code or with the tree as
// it was at open do not apply to it.
export const researchRun = (run) => run?.method?.name === 'research-verify' || run?.classification?.deliverable === 'research';

// The command runs under a small runner of its own (exec-check.mjs) so that a check which times out
// is stopped together with everything it started.
export function shellExec(command, { cwd, timeoutMs, stdoutOnly = false, nodeTest = false, pythonSyntax = null }) {
  const started = Date.now();
  const mode = pythonSyntax ? ['python-syntax', pythonSyntax] : nodeTest ? ['node-test'] : stdoutOnly ? ['stdout'] : [];
  const result = spawnSync(process.execPath, [CHECK_RUNNER, command, String(timeoutMs), ...mode], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
    // A parent node:test process makes nested `node --test` skip every file and exit 0.
    env: { ...process.env, NODE_TEST_CONTEXT: undefined, LAZYEL_CHECK: '1' },
  });
  try {
    return { ...JSON.parse(result.stdout), ms: Date.now() - started };
  } catch {
    const why = result.error?.message ?? `검사 실행기가 ${result.status ?? result.signal}로 끝났다: ${oneLine(result.stderr, 200)}`;
    return { exit: null, signal: null, timedOut: false, error: why, output: '', ms: Date.now() - started };
  }
}

// The options that are the program's own: those before its script. `verify.mjs -p 3000` hands `-p` to the script.
// `CODE_VALUES`: options whose value is the next word.
const CODE_VALUES = /^(?:-[rCWXIM]|--(?:require|import|loader|experimental-loader|conditions|env-file(?:-if-exists)?|title))$/;
// A word behind any other option is taken for its value too, unless it looks like a file (`--input-type module`).
function own(args) {
  const end = args.findIndex((arg, i) => !arg.startsWith('-') && !(/^-(?!m$)/.test(args[i - 1] ?? '') && (CODE_VALUES.test(args[i - 1]) || !/^[^=]*[./\\]/.test(arg))));
  return end === -1 ? args : args.slice(0, end);
}

// Does this command's exit code depend on anything? `test 1 = 1`, a bare `ls` and `node -e 0` do not.
export function constantResult(argv) {
  if (!argv.length) return true;
  const name = commandName(argv[0]);
  const args = argv.slice(1);
  if (CONSTANT.has(name)) return true;
  if (name === 'ls') return !args.some((arg) => !arg.startsWith('-'));
  if (name === 'xargs') return constantResult(args.filter((arg) => !arg.startsWith('-')));
  if (name === 'test' || name === '[' || name === '[[') {
    // Only literals: no variable, no substitution, no pattern and no look at a file.
    return !args.some((arg) => /[$`*?]/.test(arg) || (/^-([a-zA-Z]|nt|ot|ef)$/.test(arg) && !/^-[nzao]$/.test(arg)));
  }
  if (CODE_NAMES.test(name)) {
    const at = own(args).findIndex((arg) => /^(-[A-Za-z]*[ceEp]|--eval|--print)$/.test(arg) || (name === 'php' && arg === '-r'));
    if (at !== -1) return EMPTY_CODE.test((args[at + 1] ?? '').trim());
    // Every one of them but Node's takes the code glued as well (`perl -e1`).
    const glued = /^node/.test(name) ? undefined : own(args).map((arg) => (name === 'php' ? /^-r(.+)$/ : /^-[a-z]*?[ce](.+)$/).exec(arg)?.[1]).find(Boolean);
    return glued !== undefined && EMPTY_CODE.test(glued.trim());
  }
  return false;
}

// The script text a command hands to another shell, if it does.
function nestedScript(argv) {
  const name = commandName(argv[0]);
  const args = argv.slice(1);
  const after = (test) => {
    const at = args.findIndex(test);
    return at === -1 || args[at + 1] === undefined ? null : args.slice(at + 1);
  };
  if (name === 'eval') return args.join(' ') || null;
  if (SHELL_NAMES.has(name)) return shellCall(args, name).text ?? null;
  if (name === 'cmd') return after((arg) => /^\/[ck]$/i.test(arg))?.join(' ') ?? null;
  if (name === 'powershell' || name === 'pwsh') {
    const { kind, at } = powershellCall(args);
    return kind === 'command' && args[at] !== undefined ? args.slice(at).join(' ') : null;
  }
  return null;
}

// A done check is one command, or commands joined by `&&`: then the exit code of the line is the
// exit code of the work. A pipe, `||`, `;` or `&` lets a failed command end as exit 0.
export function screenDoneCommand(command, ctx, { depth = 0, platform = process.platform } = {}) {
  if (!command?.trim()) throw new UsageError('완료 확인 명령(--done)이 비어 있다');
  // cmd.exe does not read ' as a quote: what is one quoted word here would run there as several commands.
  if (platform === 'win32' && command.includes("'")) {
    throw new UsageError("Windows에서는 완료 확인 명령에 작은따옴표를 쓰지 않는다. cmd가 따옴표로 읽지 않는다. 큰따옴표를 쓴다");
  }
  // Judged as the hook judges a command: what it would delete, overwrite or reach through a link counts here
  // as well, and an approved list lets it run with no further question.
  const protect = [...ctx.config?.routing?.protected?.paths ?? [], ...(ctx.registry?.addons ?? []).flatMap((addon) => addon.protected?.paths ?? [])].filter((path) => /[\\/]$/.test(path));
  const assessed = assessCommand(command, { cwd: ctx.workspace, workspaces: [ctx.workspace], platform, protect, exists: existsAs, real: leadsTo, list: namesIn });
  // A line the guard cannot read to the end (inline code, a substitution) may still be a check: the
  // host hook shows every done command to a person before it first runs. A known destructive
  // action, or an unreadable line that names a root, is refused here.
  if (assessed.decision === 'deny' || (assessed.decision === 'ask' && !assessed.unread && assessed.rule !== 'publish')) {
    throw new UsageError(`완료 확인 명령은 검사만 한다. 막은 이유: ${assessed.reason}`);
  }
  // Receipts and the brief keep the command as written (it is what a receipt is matched by), so a
  // secret in it would be stored for good.
  if (redactSecrets(command).count) {
    throw new UsageError('완료 확인 명령에 비밀값을 넣지 않는다. 명령은 브리프와 확인 기록에 그대로 남는다. 값은 환경 변수나 설정 파일에서 읽게 한다');
  }
  const read = asShellReads(command, platform);
  const preload = splitCommands(read).map(({ argv }) => inlinePreload(argv)).find(Boolean);
  if (preload) {
    throw new UsageError(`완료 확인 명령 안에서 ${preload}로 코드를 끼워 넣지 않는다. 그 환경 변수는 확인할 프로그램보다 먼저 다른 코드를 싣는다. 필요한 설정은 시험 설정 파일에 둔다`);
  }
  const items = parseCommands(read);
  if (items.some(({ argv }) => argv.some((word) => commandName(word) === 'agy'))) {
    throw new UsageError('완료 확인으로 agy를 실행하지 않는다. Lazyel은 agy를 감싸지 않는다');
  }
  const joint = items.find((item) => item.before && item.before !== '&&')?.before ?? (/(^|[^&])&\s*$/.test(command) ? '&' : null);
  if (joint) {
    throw new UsageError(`완료 확인 명령은 한 명령이거나 &&로만 이은 명령이다. ${JOINT_REASON[joint]}. 출력은 로그에 다 남으니 줄이지 않는다. 확인이 여럿이면 --done을 여러 번 쓴다`);
  }
  // An EXIT handler with a status of its own replaces that of the command that failed.
  if (items.some(({ argv }) => commandName(argv[0] ?? '') === 'trap' && /\bexit\s+\d/.test(argv[1] ?? ''))) {
    throw new UsageError('완료 확인 명령의 trap에 정해진 종료 코드(exit 0)를 쓰지 않는다. 실패한 명령의 종료 코드를 바꾼다');
  }
  // `true`, `echo ok`, `exit 0` or `test 1 = 1` pass by construction and prove nothing about the work.
  if (items.every(({ argv }) => constantResult(argv))) {
    throw new UsageError('완료 확인 명령은 결과를 실제로 살펴야 한다. 늘 통과하는 명령(true, echo, exit, 상수 비교)은 증명이 아니다');
  }
  // `! cmd` passes exactly when the work fails.
  if (splitCommands(read).some(({ argv }) => /^!/.test(argv[0] ?? ''))) {
    throw new UsageError('완료 확인 명령 앞의 ! 는 실패를 통과로 뒤집는다. 실패가 기대값이면 --expect N을 쓴다');
  }
  for (const { argv } of items) {
    if (assessed.rule === 'publish' || EFFECTS.some((pattern) => pattern.test(argv.join(' ')))) {
      throw new UsageError('완료 확인 명령은 검사만 한다. 밖에 흔적을 남기는 명령(push, commit, publish, deploy, 쓰기 요청)은 일로 하고 lazyel step으로 기록한다');
    }
    const script = nestedScript(argv);
    if (script !== null && depth < 3) screenDoneCommand(script, ctx, { depth: depth + 1, platform });
  }
}

// What the exit says about the check itself. "Command not found" or a kill is not a verdict on the work.
export function judgeExit(result, expect, timeoutSec, platform = process.platform) {
  if (result.timedOut) return ['inconclusive', `시간 초과 (${timeoutSec}초)`];
  if (result.error) return ['inconclusive', `실행하지 못했다: ${result.error}`];
  if (result.signal) return ['inconclusive', `신호로 끝났다: ${result.signal}`];
  // cmd.exe answers a name it cannot find with a plain 1 and says so in words.
  if (platform === 'win32' && result.exit === 1 && /^'[^'\n]+'(?: is not recognized as an internal or external command|은\(는\) 내부 또는 외부 명령)/m.test(result.output ?? '')) {
    return ['inconclusive', '확인 명령을 실행하지 못했다 (명령을 찾지 못함)'];
  }
  if (result.exit === expect) return ['verified', null];
  // 126 and 127 from a POSIX shell, 9009 from cmd.exe: the command was not found or could not start.
  if (result.exit === 126 || result.exit === 127 || (platform === 'win32' && result.exit === 9009)) {
    return ['inconclusive', `확인 명령을 실행하지 못했다 (종료 ${result.exit})`];
  }
  // A shell reports a signal as 128 plus its number, and no signal is above 64. 255 is a program's
  // own way to fail (PHP, Perl's die, exit(-1)).
  if (platform !== 'win32' && result.exit > 128 && (result.exit <= 192 || result.exit > 255)) return ['inconclusive', `신호로 끝난 것으로 보인다 (종료 ${result.exit})`];
  return ['failed', null];
}

// A model switch during a run is recorded. For protected material the new seat must pass the gate again.
function noteDrift(ctx, run) {
  const marker = ctx.session;
  if (!marker?.model || !run.model || marker.model === run.model || run.modelChanges.includes(marker.model)) return null;
  if (run.classification.protected.is) {
    const gate = gateCheck({
      required: true,
      minTier: run.classification.tier,
      session: parseModel(marker.model, ctx.config.elements),
      configOk: ctx.config.ok,
    });
    if (!gate.pass) {
      throw new UsageError(
        `세션 모델이 ${run.model}에서 ${marker.model}로 바뀌었다. 보호 자료 실행은 게이트를 통과한 세션에서만 계속한다 (${gate.reasons.join('; ')}). 모델을 되돌리거나 lazyel cancel`,
      );
    }
  }
  run.modelChanges.push(marker.model);
  return `세션 모델이 바뀌었다: ${run.model} → ${marker.model}`;
}

function summarize(classification) {
  const { task, signals, session, guard, ask, configOk, provisional, ...kept } = classification;
  return {
    ...kept,
    estimate: { low: kept.estimate.low, high: kept.estimate.high, text: kept.estimate.text },
    injection: kept.injection.map((finding) => finding.id),
  };
}

function closeRun(ctx, found, outcome, text) {
  const { dir, run } = found;
  run.state = 'closed';
  run.outcome = outcome;
  run.closedAt = iso(ctx);
  writeAtomic(join(dir, 'report.md'), text);
  saveRun(dir, run);
  unlock(ctx);
}

// A task that asks for the proof itself (a log, evidence, a receipt, a check that it works) asks
// for what only a recorded run leaves. Run bare, "leave a pass log" would end with no record at all.
const ASKS_FOR_PROOF = /로그[를을도]?\s*남|증거|영수증|확인\s*기록|증명|검증|확인(?:하고|해|하여|한\s*뒤)|통과\s*(?:로그|기록)|\b(?:evidence|receipt|proof|prove|verif(?:y|ied|ication)|pass(?:ing)?\s+log|leave\s+(?:a\s+|the\s+)?log)\b/i;
const REGRESSION_TASK = /(?:실패(?:하는|한|한\s+기존)\s*(?:테스트|시험)|(?:테스트|시험)(?:를|을)?\s*먼저|\bfailing\s+tests?\b|\btests?[- ]first\b)/i;

export function canRunPlainSmall(c, root, policyFiles = policySources(c.task)) {
  return c.configOk && c.shape === 'small' && c.risk === 'low' && c.guard.action === 'proceed'
    && !c.protected.is && !c.gate.required && c.delegation !== 'forbidden'
    && !c.capabilities.length && !c.rules.length && !c.injection.length
    && !policyFiles.length
    && !c.summarySource && !ASKS_FOR_PROOF.test(c.task) && !REGRESSION_TASK.test(c.task)
    && !matchPlaybooks(c.task, loadPlaybooks(root)).length;
}

// Automatic by default: V (report binding) and M (refactor golden), the two that caught an
// unsupported verdict on the frozen traps. W, Y, Z, L and visual run only when lz.features lists them.
function automaticSelection(ctx, task, c) {
  if (!ctx.config.ok || c.protected.is || c.blocked) return null;
  const implementation=c.shape==='hard' && c.kinds.includes('implement') && !c.documentTask;
  const sketch=implementation && ctx.config.lz.sketch;
  if (!ctx.config.lz.auto_features) return sketch ? {G:true} : null;
  const features=ctx.config.lz.features ?? [];
  const selected = selectEvidence(task,c,features);
  if (implementation && features.includes('W')) selected.W = true;
  if (sketch) selected.G = true;
  if (c.kinds.includes('refactor') || /리팩터|리팩토|마이그레이션|\b(?:refactor(?:ing)?|migrat(?:e|ion))\b/i.test(task)) selected.M = true;
  const visual = features.includes('visual') && autoVisual(task,ctx.registry);
  if (visual) selected.visual = visual;
  if (features.includes('L') && existsSync(join(ctx.workspace,'.lazyel/scenarios')) && scenarioFiles(ctx.workspace).length) selected.L = true;
  return Object.keys(selected).length ? selected : null;
}

function attachAutomatic(ctx,found,selected) {
  if (!selected) return;
  found.run.autoFeatures = selected;
  if (selected.W) found.run.intentEnabled = true;
  appendStep(ctx,found,{type:'auto-features',selected,taskHash:sha256(found.run.task)});
}

// ---- transitions ---------------------------------------------------------------------------

function ownerCriteria(values) {
  if (values.some(v => !oneLine(v) || oneLine(v) !== v || /[:\p{Cf}\u2028\u2029]/u.test(v) || bytes(v) > 240 || redactRecord({v}).count))
    throw new UsageError('--owner-check: 비밀값·콜론 없는 짧은 한 줄의 확인 항목이 필요하다');
  return [...new Set(values)];
}

export function openRun(ctx, { task, flags = {}, plainSmall = false, plan = false, ownerChecks = [], scope = null }) {
  const criteria = ownerCriteria(ownerChecks);
  const busy = findOpen(ctx);
  if (busy) return { status: 'busy', ...busy };
  const declaredPaths = scopePaths(scope);

  // The session is whatever the hook saw for this call. With no hook note, only a launcher that
  // started a headless agent may declare the model (withLauncherModel); there is no way to name
  // one from inside the session. With neither the model is unknown, which closes every protected
  // gate. The hook asks a person before `open` runs when the last input was not the command, so a
  // note with `lz: false` means a person approved the start.
  const session = ctx.session;
  const sessionSource = !session ? null : session.source ?? 'hook';
  const startedBy = !session || sessionSource !== 'hook'
    ? '미검증 (훅 표시 없음)'
    : session.lz ? '사용자가 명령을 직접 입력했다' : '사용자가 시작을 승인했다';
  const classification = classify(task, {
    config: ctx.config,
    registry: ctx.registry,
    model: session?.model ?? null,
    flags,
    pool: readPool(ctx.home, ctx.now()),
  });
  if (classification.summarySource) classification.summarySource = folderSource(ctx.workspace, task, quotedSource(ctx.workspace, task, classification.summarySource));
  const quota = readQuotaHold(ctx.home);
  // The names come from the task text alone. They are recorded for every run, protected or not:
  // left out of a protected run, its draft policy was never weighed at any later step either.
  const policyFiles = policySources(task);
  let selected;
  if (plainSmall && !quota && canRunPlainSmall(classification, ctx.config.root, policyFiles)
      && !(selected = automaticSelection(ctx,task,classification))) {
    return { status: 'plain', replyOnly: classification.replyOnly, evidence: classification.evidence };
  }

  // The open slot and the run's record live in the Lazyel home. Where it cannot be written (a
  // sandboxed shell), say so before a run folder is left behind in the workspace.
  try {
    mkdirSync(ctx.home, { recursive: true });
    accessSync(ctx.home, constants.W_OK);
  } catch (error) {
    throw new UsageError(homeClosed(error.code));
  }
  const stamp = iso(ctx).replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const id = `${stamp}-${randomBytes(2).toString('hex')}`;
  const dir = runDir(ctx.workspace, id);
  mkdirSync(join(dir, 'logs'), { recursive: true });
  const method = classification.method
    ? {
      name: classification.method.method,
      key: classification.method.key,
      stages: classification.method.stages,
      source: classification.method.source,
    }
    : null;
  const openListing = ctx.fingerprint || classification.protectedRead ? null : listTree(ctx.workspace);
  const author = method?.name === 'research-verify' && sessionSource === 'launcher-declared' && ctx.env?.LAZYEL_HEADLESS === '1'
    ? ompAuthor(ctx.env.LAZYEL_OMP_SESSION_DIR, ctx.workspace) : null;
  const run = {
    id,
    version: coreVersion(ctx.config.root),
    provenance: coreProvenance(ctx.config.root),
    // run.json keeps the task as the steps do: a pasted token is masked, the rest stays.
    task: redactSecrets(classification.task).text,
    openedAt: iso(ctx),
    closedAt: null,
    state: 'briefing',
    outcome: null,
    model: classification.session.raw,
    sessionSource,
    level: classification.session.level ?? classification.level,
    tierNow: classification.session.tier,
    workersNow: 1,
    conversationId: author?.id ?? session?.conversationId ?? null,
    startedBy,
    alias: session?.alias === true,
    method,
    classification: summarize(classification),
    ...(classification.shape === 'hard' && ctx.config.lz.intent ? { intentEnabled: true } : {}),
    ask: { required: classification.ask, text: null, answer: null, answeredAt: null },
    brief: null,
    escalations: 0,
    rungIndex: 0,
    stopNudges: 0,
    checkShown: null,
    modelChanges: [],
    reportExtra: null,
    head: null,
    openHead: gitHead(ctx.workspace),
    openTree: openListing?.hash ?? null,
    ...(plan ? { plan: newPlan() } : {}),
  };
  run.transcriptStart = transcriptStart(ctx, run);
  // Protected reads and blocked runs must not inspect files to make a backup.
  run.rollback = run.openHead && !classification.protected.is && !classification.blocked && !quota
    ? captureCheckpoint(ctx.workspace, id, run.openHead, rollbackProtected(ctx)) : null;
  const openTests = openListing && run.openHead && !classification.protected.is && !classification.blocked && !quota
    ? uncommittedTests(ctx.workspace, run.openHead, JSON.parse(openListing.text)) : null;
  const openTestsText = openTests && JSON.stringify(openTests);
  const headless = ctx.env?.LAZYEL_HEADLESS === '1';
  const headlessAsk = headless && classification.ask && !classification.protectedRead && !quota && !classification.blocked;
  const found = { dir, workspace: ctx.workspace, run };
  appendStep(ctx, found, {
    type: 'open', task: classification.task, model: run.model, sessionSource, startedBy: run.startedBy, facts: factsOf(classification),
    runId:id, workspaceDigest:sha256(ctx.workspace), checkBindingVersion: 1,
    ...(declaredPaths ? {pathScope:'paths:' + JSON.stringify(declaredPaths)} : {}),
    ...(openListing ? {openingHash:openListing.hash} : {}),
    ...(openTestsText ? {openTests:sha256(openTestsText)} : {}),
    ...(criteria.length ? {ownerChecks:criteria} : {}),
    ...(author ? { ompAuthor: author } : {}),
    ...(policyFiles.length ? { policyFiles } : {}),
    env: envPrint(ctx.env),
    fallbacks: fallbacksOf(classification, {
      headless: headlessAsk, sessionSource, declaredModel: session?.declaredModel ?? null, addonsLeftOut: ctx.registry?.leftOut ?? [],
    }),
    ...(classification.summarySource ? { summaryDigest: sha256(researchText(ctx.workspace, classification.summarySource) ?? '') } : {}),
    method,
  });

  const refuse = (status, lines) => {
    closeRun(ctx, found, status, [
      `# /lz 보고 ${id}`,
      '할 일: 있음 (1건)',
      `결과: ${VERDICT_WORD.inconclusive}`,
      ...lines,
      '',
    ].join('\n'));
    return { status, ...found, classification };
  };
  // A quota refusal nobody has released: no run starts, and nothing is called to see if it passed.
  if (quota) {
    return refuse('stopped', [
      `한도 보류가 풀리지 않았다 (${quota.at}, 실행 ${quota.run} 단계 ${quota.step}: ${quota.seen}). 됐는지 보려고 모델을 부르지 않는다.`,
      `대기 중인 결정: 사용량 화면에서 회복을 본 사람이 lazyel resolve ${quota.step} --run ${quota.run} --workspace "${quota.workspace}" / 기다린다`,
    ]);
  }
  if (classification.guard.action === 'stop') {
    return refuse('stopped', [classification.guard.text]);
  }
  if (classification.blocked) {
    const why = classification.gate.reasons.join('; ');
    const seat = classification.seat.element ?? '확인된 원소';
    return refuse('blocked', [
      `보호 자료가 든 일은 이 세션에서 시작하지 않는다: ${why}`,
      `대기 중인 결정: ${classification.tier} 등급의 ${seat} 단독 세션에서 /lz를 다시 시작한다 / 그만둔다`,
    ]);
  }

  // A protected read reads nothing before a person approves it; answerRun weighs the policy then.
  const policyHold = classification.protectedRead ? null : recordPendingPolicy(ctx, found, policyFiles);
  if (!policyHold && classification.ask) {
    run.ask.text = classification.protectedRead ? '보호 자료 읽기 전에 사람의 승인이 필요하다. 호스트에서 answer proceed를 승인하거나 cancel로 취소한다. 응답이 없으면 읽지 않는다' : [
      `한 번만 묻는다. ${classification.guard.text}`,
      `권장 등급 ${classification.tier}(${classification.seat.element ?? '자리 없음'}), 일꾼 1.`,
      '선택: 진행(proceed) / 줄여서(reduce) / 취소(cancel)',
    ].join(' ');
    if (headlessAsk) {
      run.ask.answer = 'proceed';
      run.ask.answeredAt = iso(ctx);
      appendStep(ctx, found, { type: 'answer', answer: 'proceed', by: 'headless default' });
    } else {
      run.state = 'awaiting_answer';
    }
  }
  if (!policyHold && run.state === 'briefing') attachAutomatic(ctx,found,selected ?? automaticSelection(ctx,task,classification));
  const docContract = classification.documentTask
    ? appendStep(ctx, found, { type: 'doc-contract', ...makeDocContract(task, ctx.workspace, openListing?.text) })
    : null;
  // run.json exists before the lock points at it, so a reader never finds a lock without its run.
  writeOpeningTree(dir, run, openListing);
  if (openTestsText) writeAtomic(join(dir, 'tests-open.json'), openTestsText);
  saveRun(dir, run);
  if (!acquire(ctx, run)) {
    // Someone else took the slot between the first look and now.
    rmSync(dir, { recursive: true, force: true });
    const other = findOpen(ctx);
    if (other) return { status: 'busy', ...other };
    throw new UsageError('다른 /lz 실행이 방금 시작됐다가 사라졌다. 다시 시도한다');
  }
  return { status: 'opened', ...found, classification, docContract, policyHold };
}

export function answerRun(ctx, answer) {
  const found = requireOpen(ctx, ['awaiting_answer']);
  const { dir, run } = found;
  if (!['proceed', 'reduce', 'cancel'].includes(answer)) throw new UsageError('답은 proceed, reduce, cancel 중 하나다');
  if (run.ask.answer) throw new UsageError('이 실행의 답은 이미 기록됐다. 같은 실행에서 다시 묻지 않는다');
  if (run.classification.protectedRead && answer !== 'cancel') {
    if (answer !== 'proceed' || ctx.session?.readApproval !== run.id || !ctx.session?.conversationId
        || ctx.session.conversationId !== run.conversationId) throw new UsageError('보호 자료 읽기는 이 실행의 호스트에서 사람이 먼저 승인해야 한다');
    noteDrift(ctx, run);
    const listing = ctx.fingerprint ? null : listTree(ctx.workspace);
    run.openTree = listing?.hash ?? null;
    writeOpeningTree(dir, run, listing);
  }
  run.ask.answer = answer;
  run.ask.answeredAt = iso(ctx);
  appendStep(ctx, found, { type: 'answer', answer, ...(run.classification.protectedRead && run.openTree ? {openingHash:run.openTree} : {}) });
  saveRun(dir, run);
  if (answer === 'cancel') return cancelRun(ctx, '사용자가 취소를 골랐다');
  if (answer === 'reduce') {
    const c = run.classification;
    c.size = 'light';
    const estimate = estimatePool({
      workers: 1,
      stages: 1 + Number(c.independent.required),
      size: 'light',
      element: parseModel(run.model, ctx.config.elements).element ?? c.seat.element,
      quota: ctx.config.quota,
    });
    c.estimate = { low: estimate.low, high: estimate.high, text: estimate.text };
  }
  run.state = 'briefing';
  attachAutomatic(ctx,found,automaticSelection(ctx,run.task,run.classification));
  saveRun(dir, run);
  // Nothing was read before the approval, the policy document the task names included: it is
  // weighed now, as an unprotected run's is at open.
  const policyHold = run.classification.protectedRead
    ? recordPendingPolicy(ctx, found, readSteps(found, ctx.home).steps.find((step) => step.type === 'open')?.policyFiles) : null;
  return { status: 'answered', ...found, ...(policyHold ? { policyHold } : {}) };
}

// The escape line says when to stop and report instead of pressing on. Its floor is fixed and is
// enforced by code (holds, the escalation cap); `--escape` can only add a condition of the task's own.
const ESCAPE_FLOOR = `확인을 판정할 수 없거나, 효과가 일어났는지 모르거나, 한도에 막히면 멈추고 보고한다. 승급 ${HARD.escalations}번 뒤에도 실패면 실패로 보고한다`;

// `--assume`: beliefs about the problem that nobody checked directly. Each stays open in the report
// until `--checked "N: <근거>"` closes it, and an open one keeps the run from 확인됨.
const ASSUMPTION_MAX = 5;
const ASSUMPTION_CHARS = 160;

// This is an export of the sealed brief, not an approval record or another source of commands.
function intentCard(brief, answers) {
  const line = value => oneLine(redactSecrets(value).text, 250);
  const response = (key, fallback) => {
    const value = line(answers?.[key] ?? '');
    return value ? `답변: ${value}` : `가정: ${fallback}`;
  };
  return [
    `목표: ${line(brief.goal)}`,
    `비목표: ${line(brief.scope)} 밖의 변경`,
    '수락 기준:',
    `- 완료 확인: ${brief.noCheck ? `판정불가 (${line(brief.noCheck)})` : '브리프에 명시한 모든 명령의 기대 종료 코드와 일치'}`,
    `- 우선순위 — ${response('priority', '속도보다 명세 정확성 우선')}`,
    `- 빈 입력 — ${response('empty', '빈 입력 정책을 새로 정하지 않고 기존 명세를 따른다')}`,
    `- 불변 동작 — ${response('invariant', '명시하지 않은 기존 동작은 유지한다')}`,
    '예상 함정: 미정인 경계값을 확정하지 않는다. 가정은 보호 자료 접근이나 외부 효과 승인이 아니다.',
  ].join('\n') + '\n';
}

const scenarioPrefix = `node "${join(ROOT, 'bin', 'lazyel')}" scenario run --pin `;
function currentScenario(workspace) {
  const files = scenarioFiles(workspace);
  return files.length ? scenarioPin(workspace, files) : null;
}

function scenarioChanged(ctx, done) {
  const pinned = done.find(item => item.expect === 0 && item.cmd.startsWith(scenarioPrefix));
  try {
    const pin = currentScenario(ctx.workspace);
    if (!pin) return Boolean(pinned);
    return pinned?.cmd !== scenarioPrefix + pin || !approvedScenarios(ctx.home, ctx.workspace, pin);
  } catch { return true; }
}

export function writeBrief(ctx, { goal, done = [], noCheck = null, scope, limit = null, escape = null, skipPlaybook = null, intent = null, golden = null, sketch = null, plan = false, ownerChecks = [], assumptions = [], dropAssumptions = [] }) {
  const found = requireOpen(ctx, ['briefing', 'awaiting_answer', 'working']);
  const { dir, run } = found;
  if (run.state === 'awaiting_answer') {
    throw new UsageError('답이 기록되기 전에는 다음 단계로 가지 않는다: lazyel answer proceed|reduce|cancel');
  }
  // A brief may be rewritten until the first done check has run, so a check that proved nothing at
  // the start can be replaced. After that the receipts belong to the brief they ran under.
  if (run.state === 'working' && readSteps(found, ctx.home).steps.some((step) => step.type === 'check')) {
    throw new UsageError('완료 확인을 한 번 돌린 뒤에는 브리프를 바꾸지 않는다');
  }
  if (!goal?.trim() || !scope?.trim()) throw new UsageError('브리프에는 목표(--goal)와 범위(--scope)가 있어야 한다');
  if (run.autoFeatures?.G && !sketch) throw new UsageError('G 골격 비교가 없다: --skeleton-a, --skeleton-b, --choose A|B, --why를 brief에 준다');
  const card=run.autoFeatures?.G ? sketchCard(sketch) : null;
  if (sketch && !card) throw new UsageError('두 골격은 G를 켠 어려운 구현에서만 사용한다');
  const sealedCard = card && run.brief?.sketch === card && (() => {
    const {steps,chainOk} = readSteps(found,ctx.home);
    const prior = steps.findLast(s => s.type === 'brief');
    return chainOk && prior?.sketchHash === sha256(card) && prior.sha256 === briefHash(run.brief);
  })();
  if (card && !sealedCard && (!run.openTree || listTree(ctx.workspace)?.hash!==run.openTree)) throw new UsageError('G: 시작 상태를 확인할 수 없어 구현 전 골격 비교로 기록하지 않는다');
  if (!done.length && !noCheck && run.classification.summarySource) noCheck = '결과에 실을 원문 행을 문서와 대조';
  if (!done.length && !noCheck) {
    const cmd = readVerifySkill(ctx.workspace)?.inspect[0];
    if (cmd) {
      if (!approvedChecks(ctx.home, ctx.workspace).includes(cmd)) {
        throw new UsageError(`verify.md 기본 확인: ${cmd}. 사전 승인되지 않았다. 명령을 검토해 --done으로 받거나 다른 검사로 바꾼다`);
      }
      done = [{ cmd, expect: 0 }];
    }
  }
  if (!done.length && !noCheck?.trim()) {
    throw new UsageError('완료 확인 명령(--done)이 있어야 한다. 정말 없으면 --no-check "<이유>"를 쓰고, 그 결과는 판정불가가 된다');
  }
  if (done.length && noCheck) throw new UsageError('--done과 --no-check는 함께 쓰지 않는다');
  if (done.length && done.every(item => item.finalOnly)) throw new UsageError('--final-done은 관련 검사(--done)에 추가한다');
  const entries=goldenPlan(ctx,run,golden);
  const ledger = readSteps(found,ctx.home);
  if (!ledger.chainOk || recordProblems(run,ledger.steps).length) throw new UsageError('브리프를 기록하지 않는다: 실행 원장과 맞지 않는다');
  const auto = run.autoFeatures;
  const evidence = auto && (auto.V || auto.Y || auto.Z)
    ? prepareEvidence(ctx,found,{goal,scope,done,noCheck},ctx.config.lz)
    : {done:[],notes:[],pending:[]};
  const missingGolden = !!auto?.M && !entries;
  if (missingGolden) evidence.notes.push('M: 승인된 골든 진입점(--golden 또는 .lazyel/golden.md)이 없어 동작 보존은 미확인');
  if (!noCheck) for (const item of evidence.done) {
    if (!done.some(d=>d.cmd===item.cmd && d.expect===0)) done=[...done,item];
  }
  if (run.refactor) throw new UsageError('골든 기준을 캡처한 브리프는 다시 쓰지 않는다. 의도한 출력 변경은 사람이 승인한다');
  if (entries) {
    if (!done.length || !isSafeCliPath(ROOT)) throw new UsageError('골든은 일반 검사(--done)에 추가하며 안전한 CLI 경로가 필요하다');
    done=[...done,{cmd:`node "${join(ROOT,'bin','lazyel')}" refactor compare`,expect:0,finalOnly:true}];
  }
  const pin = done.length && currentScenario(ctx.workspace);
  if (pin) {
    if (!isSafeCliPath(ROOT)) throw new UsageError('시나리오 CLI 경로를 안전하게 표시할 수 없다');
    const cmd = scenarioPrefix + pin;
    if (!done.some(item => item.cmd === cmd && item.expect === 0)) done = [...done, { cmd, expect:0, finalOnly:true }];
  }
  for (const item of done) screenDoneCommand(item.cmd, ctx);
  // A playbook's checker holds rules the worker cannot be expected to restate in a check of its
  // own: a prompt that reads well passed such a check and failed the checker (parity case L19).
  const unchecked = done.length ? missingHelpers(run.task, done) : [];
  if (unchecked.length && !skipPlaybook?.trim()) {
    const [first] = unchecked;
    throw new UsageError(`이 일은 길잡이 ${first.name}의 검사를 완료 확인에 넣는다: --done 'node "${join(first.root, 'bin', 'lazyel')}" ${first.helper} <파일>'. 그 검사에 맞지 않는 일이면 --skip-playbook "<이유>"를 쓰고, 그 이유는 보고에 남는다`);
  }
  noteDrift(ctx, run);

  const cap = run.classification.workerCap;
  const workers = cap === 0 ? '이 세션 하나' : `서브에이전트 ${cap}개까지`;
  const opened = readSteps(found, ctx.home).steps.find(s => s.type === 'open');
  const criteria = ownerCriteria([...(opened?.ownerChecks ?? []), ...(run.brief?.ownerChecks ?? []), ...ownerChecks]);
  const brief = {
    // What the caller writes goes into brief.md and run.json for good: a secret is masked first.
    goal: oneLine(redactSecrets(goal).text),
    ...(criteria.length ? {ownerChecks:criteria} : {}),
    done: done.map((item) => ({ cmd: item.cmd.trim(), expect: item.expect ?? 0, ...(item.finalOnly ? { finalOnly: true } : {}) })),
    noCheck: noCheck ? oneLine(redactSecrets(noCheck).text) : null,
    scope: sealScope(redactSecrets(scope).text, opened?.pathScope ?? run.brief?.scope),
    limit: oneLine(redactSecrets(limit ?? `승급 최대 ${HARD.escalations}번, 일꾼 ${workers}, 확인 제한 ${HARD.checkTimeoutSec}초`).text),
    escape: escape?.trim() ? `${oneLine(redactSecrets(escape).text)}. ${ESCAPE_FLOOR}` : ESCAPE_FLOOR,
  };
  if (run.intentEnabled) brief.intent = intentCard(brief, intent);
  if (card) brief.sketch=card;
  // The five lines have their byte cap; the unchecked beliefs the plan rests on are listed after it.
  const base = bytes(briefText(brief));
  if (base > HARD.briefBytes) {
    throw new UsageError(`브리프는 ${HARD.briefBytes} B 이하의 5줄이다 (지금 ${base} B). 줄여서 다시 쓴다`);
  }
  // A rewritten brief keeps the beliefs the earlier one rested on. Only a withdrawal with its
  // reason removes one, and the withdrawal stays in the brief and the report.
  const earlier = run.brief?.assumptions ?? [];
  const gone = new Map();
  for (const [n, why] of dropAssumptions) {
    if (!/^[1-9]\d*$/.test(n) || Number(n) > earlier.length) throw new UsageError(`--drop-assume: 가정 ${n}은 지금 브리프에 없다 (가정 ${earlier.length}개)`);
    const reason = oneLine(redactSecrets(why ?? '').text, ASSUMPTION_CHARS);
    // A reason says something: at least one word of two letters or more, not punctuation or a digit.
    if (!/\p{L}{2,}/u.test(reason)) throw new UsageError('--drop-assume에는 철회 이유가 있어야 한다: "N: <이유>" (두 글자 이상의 낱말)');
    gone.set(Number(n), reason);
  }
  const kept = earlier.filter((_, i) => !gone.has(i + 1));
  const added = assumptions.map((item) => oneLine(redactSecrets(item).text, ASSUMPTION_CHARS)).filter((item) => item && !kept.includes(item));
  const beliefs = [...new Set([...kept, ...added])];
  if (beliefs.length > ASSUMPTION_MAX) throw new UsageError(`가정은 ${ASSUMPTION_MAX}개까지다. 계획이 기대는 것만 남기고, 버릴 것은 --drop-assume "N: <이유>"로 철회한다`);
  if (beliefs.length) brief.assumptions = beliefs;
  const withdrawn = [...(run.brief?.withdrawn ?? []), ...[...gone].map(([n, why]) => ({ text: earlier[n - 1], why }))];
  if (withdrawn.length) brief.withdrawn = withdrawn;
  const text = briefText(brief);
  const short=ctx.shortIntake && !planWanted(ctx.config,run.classification,plan) && !entries && !skipPlaybook && !unchecked.length ? shortPlan(ctx,found,brief) : null;
  const baseline = short ? null : runBaseline(ctx, found, brief);
  const green = baseline?.results?.filter(item => item.verdict === 'verified');
  if (green?.length) {
    appendStep(ctx, found, { type: 'brief-rejected', sha256: briefHash(brief), ...baseline });
    saveRun(dir, run);
    throw new UsageError(`시작 상태에서 이미 통과한 완료 확인: ${green.map(item => item.cmd).join(' ; ')}. 빠진 시험을 포함하고, 변경 전에는 실패하는 검사로 brief를 다시 쓴다.`);
  }
  if (entries) {
    if (!run.openTree || listTree(ctx.workspace)?.hash!==run.openTree) throw new UsageError('골든 캡처 전 시작 트리가 바뀌었다. 현재 출력을 시작 상태로 간주하지 않는다');
    const golden=captureGolden(ctx,found,entries);
    if (listTree(ctx.workspace)?.hash!==run.openTree) throw new UsageError('골든 명령이 작업 폴더를 바꿨다. 기준으로 받지 않는다');
    run.refactor={golden,radius:ctx.config.lz.refactorRadius??2,before:refactorMetrics(ctx.workspace,rollbackProtected(ctx))};
    appendStep(ctx,found,{type:'refactor-start',digest:golden.digest,radius:run.refactor.radius});
  }
  writeAtomic(join(dir, 'brief.md'), text);
  if (brief.intent) writeAtomic(join(dir, 'intent.md'), brief.intent);
  run.brief = brief;
  if(short) run.short=short;
  else delete run.short;
  run.state = 'working';
  if (!run.plan && planWanted(ctx.config, run.classification, plan)) run.plan = newPlan();
  appendStep(ctx, found, {
    type: 'brief',
    sha256: briefHash(brief),
    ...(card ? {sketchHash:sha256(card)} : {}),
    ...(auto ? {autoNotes:evidence.notes,autoPending:evidence.pending,missingGolden} : {}),
    ...(short ? {short} : {}),
    ...(unchecked.length ? { skipPlaybook: unchecked.map((book) => ({ name: book.name, reason: oneLine(skipPlaybook, 200) })) } : {}),
  });
  if (baseline) {
    appendStep(ctx, found, { type: 'baseline', sha256: briefHash(brief), ...baseline });
    if (baseline.results) run.checkShown = checkKey(brief.done.filter(item => !item.finalOnly));
  }
  const shown = ctx.session?.shownChecks;
  if (shown?.workspace === ctx.workspace && ctx.session.conversationId === run.conversationId
      && shown.key === checkKey(brief.done)) run.checkShown = shown.key;
  saveRun(dir, run);
  const missing = missingGoals(opened.task, brief);
  const goalWarning = missing.length ? `목표 축소 의심: 원문 항목 ${oneLine(missing.join(', '), 240)}. 완료 확인·보고 또는 --unverified에 남긴다` : null;
  return { status: 'briefed', ...found, text, baseline, goalWarning, autoNotes:[...evidence.notes,...evidence.pending] };
}

const regressionFile = path => isTestFile(path) && !isTestConfig(path) && /\.(?:[cm]?[jt]sx?|py|go)$/i.test(path);
const testDigest = listing => sha256(JSON.stringify(Object.entries(listing).filter(([file]) => regressionFile(file))));

// The opening listing includes earlier uncommitted work. Allow a red check with newly written
// tests on that implementation; never substitute HEAD or rewind the user's files.
function preparedTests(found, now) {
  try {
    const text = readFileSync(join(found.dir, 'tree-open.json'), 'utf8');
    if (sha256(text).slice(0, 16) !== found.run.openTree) return null;
    const before = JSON.parse(text);
    const current = JSON.parse(now.text);
    for (const file of differing(before, current)) {
      const path = join(found.workspace, file);
      if (!regressionFile(file) || !current[file] || !lstatSync(path).isFile() || !samePath(realpathSync.native(path), path)) return null;
    }
    return testDigest(current);
  } catch { return null; }
}

function runBaseline(ctx, found, brief) {
  const { run } = found;
  // A research deliverable is a new document: there is no earlier state for its check to fail in.
  if (!ctx.baseline || !brief.done.length || !(run.classification.kinds ?? []).includes('implement') || researchRun(run)) return null;
  const now = listTree(ctx.workspace);
  const tests = now?.hash && now.hash !== run.openTree ? preparedTests(found, now) : null;
  if (!now?.hash || !run.openTree || (now.hash !== run.openTree && !tests)) {
    return { skipped: '열 때와 작업 폴더가 달라 시작 상태가 아니다' };
  }
  const exec = ctx.exec ?? shellExec;
  const timeoutSec = HARD.checkTimeoutSec;
  const results = brief.done.filter(item => !item.finalOnly).map((item, index) => {
    const result = exec(item.cmd, { cwd: ctx.workspace, timeoutMs: timeoutSec * 1000 });
    const [judged] = judgeExit(result, item.expect, timeoutSec);
    // A filter that matches no test yet has not passed. A file named here with no test in it is
    // refused as green: it stays so until the test is written.
    const empty = judged === 'verified' && item.expect === 0 && nothingRan(item.cmd, result.output ?? '', ctx.workspace, { files: false, tapPass: result.tapPass });
    const verdict = empty ? 'inconclusive' : judged;
    return { index, cmd: item.cmd, exit: result.exit, verdict };
  });
  return { ...(tests ? { tests } : {}), results };
}

function recordPendingPolicy(ctx, found, files) {
  if (!files?.length) return null;
  const reason = files.length > 16 ? '지정한 정책 원문이 너무 많아 승인 여부를 대조하지 못했다'
    : pendingPolicy(files, file => researchText(ctx.workspace, file));
  if (!reason) return null;
  const hold = appendStep(ctx, found, { type: 'hold', kind: 'policy', name: '사람 결정 필요', seen: reason });
  holdRun(found.run);
  saveRun(found.dir, found.run);
  return hold;
}

export function checkRun(ctx, { timeoutSec = HARD.checkTimeoutSec } = {}) {
  const found = requireOpen(ctx, ['working', 'verified']);
  const { dir, run } = found;
  if (planPending(run)) throw new UsageError(`계획 승인 전이다. ${PLAN_NEXT}`, 3);
  const { steps, chainOk } = readSteps(found, ctx.home);
  const mismatch = recordProblems(run, steps);
  const opening = steps.find(step => step.type === 'open');
  if (!chainOk) throw new UsageError('완료 확인을 돌리지 않는다: 실행 원장의 해시가 맞지 않는다. lazyel report로 닫는다');
  if (mismatch.length) throw new UsageError(`완료 확인을 돌리지 않는다: ${mismatch.join('; ')}. lazyel report로 닫는다`);
  const policy = openHolds(steps).find(step => step.kind === 'policy')
    ?? recordPendingPolicy(ctx, found, opening?.policyFiles);
  if (policy) throw new UsageError(`사람 결정 필요: ${policy.seen}. 확인 명령은 승인이 아니다. lazyel report로 보류를 보고한다`, 3);
  const moved = envMoved(opening?.env, ctx.env);
  if (run.short && (moved.length || !shortCurrent(ctx,found))) {
    const reason = '편집 완료·실행 환경·승인 검사·범위를 확인할 수 없어 검사를 실행하지 않았다';
    const closed = reportRun(ctx,{unverified:[['짧은 길',reason]]}).status === 'reported';
    throw new UsageError(`판정불가 | ${reason}. ${closed?'실행 종료':'사람 확인 필요'}; 재시도하지 않는다`,4);
  }
  const notice = [
    noteDrift(ctx, run),
    moved.length ? `실행을 연 뒤 환경 변수 ${moved.join(', ')}이 바뀌었다. 이 확인은 완료를 증명하지 못한다. 처음 환경에서 다시 돌린다` : null,
  ].filter(Boolean).join(' ') || undefined;
  const { done, noCheck } = run.brief;
  // The brief and its approval are sealed. A late scenario needs a new
  // brief, never an unrecorded extra command or a silently omitted one.
  if (done.length && !done.some(item => item.expect === 0 && item.cmd.startsWith(scenarioPrefix)) && currentScenario(ctx.workspace)) {
    const next = steps.some(step => step.type === 'check') ? '새 실행에서 브리프를 만든다' : '브리프를 다시 쓴다';
    throw new UsageError(`브리프 뒤에 시나리오가 추가됐다. 승인한 시나리오를 포함해 ${next}`, 4);
  }
  // The check's host may differ from both the opener and the reporter.
  // Compare known seats only; using a higher tier is already an allowed upgrade.
  const seat = run.classification.seat;
  const observed = ctx.session?.model && (ctx.session.source ?? 'hook') === 'hook'
    ? parseModel(ctx.session.model, ctx.config.elements) : null;
  const differentSeat = seat?.element && observed?.known && observed.element !== seat.element
    && tierRank(observed.tier) <= tierRank(seat.tier);
  const results = noCheck ? [appendStep(ctx, found, {
    type: 'check', index: 0, cmd: null, verdict: 'inconclusive', word: VERDICT_WORD.inconclusive, reason: noCheck,
    autoImpact: previewImpact(ctx, found, steps),
  })] : [];
  const failedTails = [];
  const exec = ctx.exec ?? shellExec;
  const options = { cwd: ctx.workspace, timeoutMs: Math.max(1, Math.round(timeoutSec * 1000)), nodeTest: !!run.short };
  let earlier = steps.filter(s => s.type === 'check');
  // Observe every command before any flaky reruns, keeping the order of all effects.
  const observeTree = phase => {
    const tree = snapshot(ctx, phase);
    return tree && { ...tree, directories: scopedDirectories(ctx.workspace, run.brief.scope) };
  };
  const sameDirs = (a, b) => a && b && JSON.stringify(a.directories) === JSON.stringify(b.directories);
  const stable = (a, b) => sameDirs(a, b) && a.hash === b.hash;
  const observe = ({ cmd, expect }, input = observeTree('check-before')) => {
    const result = exec(cmd, options);
    const output = observeTree('check-after');
    const judgment = judgeExit(result, expect, timeoutSec);
    if (judgment[0] === 'verified' && expect === 0) {
      const empty = nothingRan(cmd, result.output ?? '', ctx.workspace, { tapPass: result.tapPass });
      if (empty) return { input, output, result, judgment: ['inconclusive', empty] };
    }
    return { input, output, result, judgment };
  };
  const treeBefore = done.length ? observeTree('before') : null;
  const round = done.map((item, i) => observe(item, i === 0 ? treeBefore ?? undefined : undefined));
  for (const [i, entry] of round.entries()) {
    const hash = entry.input?.hash;
    if (!hash || !stable(entry.input, entry.output) || entry.judgment[0] !== 'verified'
        || !flipped(earlier, i, done[i].cmd, hash, 'verified')) continue;
    const again = Array.from({ length: FLAKY_RERUNS }, () => observe(done[i]));
    entry.retry = {
      reruns: again.length,
      passes: again.filter(a => a.judgment[0] === 'verified').length,
      exits: again.map(a => a.result.exit),
      inconclusive: again.find(a => a.judgment[0] === 'inconclusive')?.judgment[1],
      diagnostics: again.flatMap(({ result, judgment }, index) => judgment[0] === 'verified' ? [] : [
        `# 재실행 ${index + 1} exit=${result.exit} signal=${result.signal} timedOut=${result.timedOut} ${judgment[1] ?? ''}\n${result.output ?? ''}`,
      ]),
    };
    entry.retryMoved = again.some(a => !stable(entry.input, a.input) || !stable(entry.input, a.output));
  }
  const treeAfter = round.length ? observeTree('after') : null;
  // The commands may have run for minutes. What another call recorded meanwhile stands: a hold, a
  // cancel or a new brief ends this round unrecorded, and any other step is kept in the record.
  if (round.length) {
    const live = loadRun(ctx.workspace, run.id)?.run;
    if (!live || !['working', 'verified'].includes(live.state) || briefHash(live.brief) !== briefHash(run.brief)) {
      throw new UsageError(`완료 확인을 기록하지 않았다: 도는 동안 실행 ${run.id}의 상태나 브리프가 바뀌었다 (${live?.state ?? '없음'}). lazyel status로 본다`, 4);
    }
    Object.assign(run, live, { modelChanges: [...new Set([...live.modelChanges, ...run.modelChanges])] });
    earlier = readSteps(found).steps.filter(s => s.type === 'check');
  }
  const shortMoved = run.short && (treeBefore?.hash !== treeAfter?.hash || !shortCurrent(ctx, found));
  if (treeAfter?.text) writeAtomic(join(dir, 'tree.json'), treeAfter.text);

  for (const [index, item] of done.entries()) {
    const { input, output, result, judgment, retry, retryMoved } = round[index];
    const { exit, signal, timedOut, ms } = result;
    const { cmd, expect } = item;
    const subject = stable(input, output) && sameDirs(output, treeAfter) && !retryMoved ? input.hash : null;
    let unavailable;
    if (shortMoved || (input && !subject && judgment[0] === 'verified')) unavailable = '검사 중 작업 상태가 달라졌다';
    else if (!subject && judgment[0] === 'verified') unavailable = '검사 대상 지문을 확인할 수 없다';
    else if (exit === 4 && !signal && !timedOut) {
      const bin = `node "${join(ROOT, 'bin', 'lazyel')}"`;
      const scenario = `${bin} scenario run --pin `;
      const binding = `${bin} quality report `;
      if (item.finalOnly && cmd.startsWith(scenario) && /^[0-9a-f]{64}$/.test(cmd.slice(scenario.length)))
        unavailable = '시나리오를 돌릴 수 없다. 확인 로그를 보라';
      else if (run.autoFeatures?.V && cmd.startsWith(binding)
          && /^--artifact "[\p{L}\p{N}_ ./-]+" --bind [0-9a-f]{64} --source "[\p{L}\p{N}_ ./-]+"$/u.test(cmd.slice(binding.length)))
        unavailable = '원문 판본과 결속을 확인할 수 없다. 확인 로그를 보라';
    }
    const swallowed = !unavailable && judgment[0] === 'verified' && !run.classification.protected?.is ? swallowedFailure(cmd, ctx.workspace) : null;
    if (!unavailable && retry?.inconclusive) unavailable = `다시 ${retry.reruns}번 중 ${retry.passes}번 통과. 재실행 판정불가: ${retry.inconclusive}`;
    if (!unavailable && retry && retry.passes < retry.reruns) unavailable = mixedReason(retry);
    const [verdict, reason] = unavailable ? ['inconclusive', unavailable] : judgment;
    const log = `logs/check-${earlier.length + results.length + 1}.log`;
    // A token in the command's output stays out of the log; the step says how many were masked.
    const reran = retry ? `\n# 불안정 재실행 종료 코드: ${retry.exits.join(', ')}` : '';
    const retained = verdict === 'failed' ? result.output : result.output.slice(-262144);
    const { text, count } = redactSecrets(`$ ${cmd}\n# exit=${exit} expect=${expect} signal=${signal} timedOut=${timedOut}\n${retained}${reran}`);
    // Mask before clipping so a boundary cannot split a sensitive value.
    let body = text, masked = count;
    for (const diagnostic of retry?.diagnostics ?? []) {
      const clean = redactSecrets(diagnostic);
      masked += clean.count;
      const end = clean.text.indexOf('\n');
      body += '\n' + clean.text.slice(0, end + 1) + clean.text.slice(end + 1).slice(-16384);
    }
    writeFileSync(join(dir, log), body);
    // Bind all parity lines from stdout independently of the combined diagnostic tail.
    let parity;
    if (verdict === 'verified' && result.parity !== undefined) {
      const data = result.parity === null ? null : redactSecrets(result.parity);
      parity = !data || data.count ? null : sha256(data.text);
      if (parity && data.text) writeFileSync(join(dir, log + '.parity'), data.text, {flag:'wx'});
    }
    if (verdict === 'failed' && !run.classification.protected?.is) {
      const output = printed(body, cmd).trimEnd();
      failedTails[index] = Buffer.from(output).subarray(-4096).toString('utf8')
        .split(/\r?\n/).slice(-20).map(line => line.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ''));
    }
    // The same command on an unchanged tree is one attempt, not two. Checks that could not be
    // judged in between do not reset that.
    const lastFailed = earlier.findLast(step => step.index === index && step.verdict === 'failed');
    const repeat = verdict === 'failed' && treeBefore !== null && lastFailed !== undefined
      && lastFailed.fingerprint === input?.hash && lastFailed.cmd === cmd;
    const print = verdict === 'failed' ? failPrint(result.output) : null;
    results.push(appendStep(ctx, found, {
      type: 'check',
      index, cmd, expect, exit, signal, timedOut, ms,
      log,
      ...(differentSeat ? { observedSeat: observed.element } : {}),
      logSha256: sha256(body).slice(0, 16),
      ...(parity !== undefined && {parity}),
      fingerprint: subject,
      ...(input && run.brief.scope ? { directories: input.directories } : {}),
      fingerprintBefore: input?.hash ?? null,
      binding: checkBinding(run, index, subject),
      repeat,
      verdict,
      // Keep the command's exit verdict for the ledger. A pass in a changed environment is unusable.
      word: VERDICT_WORD[verdict === 'verified' && moved.length ? 'inconclusive' : verdict],
      ...(reason ? { reason } : {}),
      ...(print ? { failPrint: print.print, failLine: print.line } : {}),
      ...(masked ? { redacted: masked } : {}),
      ...(moved.length ? { envMoved: moved } : {}),
      ...(retry ? { flaky: { reruns: retry.reruns, passes: retry.passes } } : {}),
      ...(swallowed ? { swallowed: { where: oneLine(swallowed.where, 120), line: oneLine(swallowed.line, 200), command: oneLine(swallowed.command, 120) } } : {}),
    }));
  }
  const warnings = results.flatMap((step, i) => stagnation([...earlier, ...results.slice(0, i)], step));
  for (const step of results) {
    if (step.cmd === null) continue;
    if (step.swallowed) warnings.push(`완료 확인 ${step.index + 1}: ${swallowedText(step.swallowed)}`);
    const unstable = step.flaky || flipped(earlier, step.index, step.cmd, step.fingerprintBefore, step.verdict);
    const said = unstable ? flakyWarning(step.index, step.verdict, step.flaky ?? null) : null;
    if (said) warnings.push(said);
  }
  run.state = !moved.length && results.every((step) => step.verdict === 'verified' && step.fingerprint === treeAfter?.hash) ? 'verified' : 'working';
  const changed = run.state === 'verified' && !run.classification.protected?.is ? openChanges(dir, run, treeAfter?.text) : null;
  const gap = changed ? impactGap(ctx.workspace, done, changed) : null;
  const impactFirst = Boolean(gap) && !run.impactShown;
  if (gap) {
    warnings.push(`영향받는 시험 ${gapLine(gap, '가 완료 확인에 없다: ')}. 바뀐 파일에서 import로 닿는데 이름으로 좁힌 확인은 돌리지 않았다. 그 시험도 돌려 본다 (lazyel impact)`);
    run.impactShown = true;
  }
  if (run.refactor) {
    const after=refactorMetrics(ctx.workspace,rollbackProtected(ctx));
    appendStep(ctx,found,{type:'refactor-metrics',delta:metricDelta(run.refactor.before,after)});
    if (run.state==='verified'&&treeAfter?.text) {
      writeAtomic(join(dir,'refactor-green.json'),treeAfter.text);
      run.refactor.greenHash=treeAfter.hash;
    }
  }
  for (const step of results) if (step.verdict === 'verified' && !step.envMoved?.length && step.cmd) markTried(ctx.workspace, { cmd: step.cmd, expect: step.expect, runId: run.id, at: iso(ctx) });
  if (done.length) run.checkShown = checkKey(done);
  saveRun(dir, run);
  let autoNotes = [];
  if (run.autoFeatures && (run.autoFeatures.V || run.autoFeatures.Y || run.autoFeatures.Z)) {
    const outcome = finishEvidence(ctx,found,run.brief,ctx.config.lz,{checks:results,treeHash:treeAfter?.hash});
    const current = findOpen(ctx);
    if (current?.run.id !== run.id) throw new UsageError('자동 검사 도중 실행이 달라졌다',4);
    appendStep(ctx,current,{type:'feature-review',checks:results.map(s=>s.id),pending:outcome.pending});
    saveRun(dir,current.run);
    Object.assign(run,current.run);
    autoNotes = [...outcome.notes,...outcome.pending];
  }
  if (run.state==='verified' && run.rollback && treeAfter?.hash
      && (run.classification.shape==='hard' || run.classification.size==='heavy')
      && !run.classification.protected.is && !run.classification.blocked) {
    const check=results.at(-1).id;
    const point=gitHead(ctx.workspace)===run.openHead
      ? captureCheckpoint(ctx.workspace,run.id,run.openHead,rollbackProtected(ctx)) : null;
    appendStep(ctx,found,{type:'checkpoint',check,point,fingerprint:treeAfter.hash});
    saveRun(dir,run);
    warnings.push(point?`초록 단계 ${check}: lazyel rollback ${run.id} --to ${check} (미리보기)`:`초록 단계 ${check}: 되감기 지점을 보관할 수 없다`);
  }
  const lastIndependent = steps.findLast(step => step.type === 'independent') ?? null;
  const independentDone = Boolean(lastIndependent && lastIndependent.verdict !== 'failed' && reviewCurrent(ctx, run, lastIndependent, treeAfter));
  const review = reviewPolicy(run, run.state);
  return { status: 'checked', ...found, results, notice, warnings, autoNotes, independentDone,
    needsIndependentReview: review === 'sample' || review === 'required', failedTails, impactFirst };
}

// An intentional update selects previously observed bytes, never changes the application.
export function refactorObservation(ctx,action,pin) {
  const found=requireOpen(ctx,['working','verified']), {run}=found;
  const {steps,chainOk}=readSteps(found,ctx.home), sealed=steps.findLast(s=>['refactor-start','refactor-update'].includes(s.type));
  if(!run.refactor||run.classification.protected.is||!ctx.config.ok||!chainOk||recordProblems(run,steps).length||openHolds(steps).length||run.refactor.golden.digest!==sealed?.digest)throw new UsageError('현재 실행의 골든 기준을 확인할 수 없다',4);
  const record=run.refactor.golden;
  const authorized=approvedChecks(ctx.home,ctx.workspace);
  if(record.commands.some(cmd=>!authorized.includes(cmd)))throw new UsageError('골든 명령 승인이 없다',4);
  if (action === 'compare') {
    const details = [];
    const outcome = compareGolden(ctx,found,record,details);
    return details.some(d => d.status === 'unavailable') ? {...outcome,details} : outcome;
  }
  if(action!=='update'||ctx.env.LAZYEL_CHECK)throw new UsageError('refactor compare | update <사람이 승인한 지문>');
  const replacement=updateGolden(ctx,found,record,pin);
  run.refactor.golden=replacement;run.state='working';
  appendStep(ctx,found,{type:'refactor-update',previous:record.digest,digest:replacement.digest});
  saveRun(found.dir,run);
  return {verdict:'updated',reason:'승인된 관측값으로 갱신했다. 완료 확인을 다시 돌린다'};
}

export function parityOutput(dir,check) {
  const output = checkedOutput(dir,check);
  if (check.parity === undefined) return output;
  if (!check.parity) throw new UsageError('이식 대조: 표준 출력이 불완전하다');
  if (check.parity === sha256('')) return '';
  const path = join(dir,check.log + '.parity'), stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024*1024 || realpathSync(path) !== path) throw new UsageError('이식 대조: 출력 파일을 확인할 수 없다');
  const data = readFileSync(path,'utf8');
  if (sha256(data) !== check.parity) throw new UsageError('이식 대조: 출력 지문이 다르다');
  return data;
}

export function checkedOutput(dir,check) {
  if (!/^logs\/check-\d+\.log$/.test(check.log)) throw new UsageError('검사 로그 위치를 확인할 수 없다');
  const path=join(dir,check.log), stat=lstatSync(path);
  if (realpathSync(path)!==path||!stat.isFile()||stat.nlink!==1||stat.size>1024*1024) throw new UsageError('검사 로그를 확인할 수 없다');
  const log=readFileSync(path,'utf8');
  if (sha256(log).slice(0,16)!==check.logSha256) throw new UsageError('검사 로그 지문이 다르다');
  return printed(log, check.cmd);
}
// What a check printed: its log below the command, which may run over several lines, and how it ended.
const printed = (log, cmd) => log.split('\n').slice(cmd.split('\n').length + 1).join('\n');

export function recordVaccineRed(ctx,found,{id,testDigest,testPath,check,inputs}) {
  const step=appendStep(ctx,found,{type:'vaccine-red',signature:id,testDigest,testPath,check,...(inputs && {inputs})});
  saveRun(found.dir,found.run);
  return step;
}

export function recordParity(ctx, id, inspection, compare) {
  const found = requireOpen(ctx, ['verified']);
  const { run, dir } = found;
  const { steps, chainOk } = readSteps(found, ctx.home);
  if (run.id !== id || !chainOk || recordProblems(run, steps).length || openHolds(steps).length) throw new UsageError('transplant: 이 열린 실행의 온전한 검사 확인 기록이 필요하다');
  const hash = receiptTree(ctx.workspace, run, steps, snapshot(ctx, 'after'))?.hash;
  const checks = latestChecks(run, steps);
  if (!hash || !checks.length || checks.some((c,i) => !c || c.verdict !== 'verified' || c.envMoved?.length || c.fingerprint !== hash || c.cmd !== run.brief.done[i].cmd || !/^logs\/check-\d+\.log$/.test(c.log))) throw new UsageError('transplant: 현재 작업 폴더에서 lazyel check를 먼저 통과해야 한다');
  const logs = checks.map(check => parityOutput(dir,check));
  const result = compare(inspection.contract,logs,inspection.host);
  const ids = checks.map(c => c.id);
  const prior = steps.findLast(s => s.type === 'parity' && s.contract === inspection.digest && s.fingerprint === hash && s.host?.discovered === result.host?.discovered && s.checks.length === ids.length && ids.every((v,i) => v === s.checks[i]));
  if (prior) return prior;
  const receipt = appendStep(ctx, found, { type:'parity', feature:inspection.feature, contract:inspection.digest, fingerprint:hash, checks:ids, ...result });
  saveRun(dir, run);
  return receipt;
}

export function recordStep(ctx, { name, receipt = null, uncertain = false, dependsOn = null }) {
  const found = requireOpen(ctx, ['working', 'verified']);
  const { dir, run } = found;
  const label = oneLine(name ?? '', 120);
  if (!label) throw new UsageError('단계 이름이 있어야 한다: lazyel step "<이름>" --receipt "<증거>"');
  const { steps } = readSteps(found);
  // A hold released as not done leaves the step to be done, and recorded, after all.
  const dropped = new Set(steps.filter((step) => step.type === 'resolve' && step.status === 'abandoned').map((step) => step.target));
  const existing = steps.find((step) => step.type === 'effect' && step.name === label && !dropped.has(step.id));
  if (existing) return { status: 'duplicate', ...found, step: existing };
  if (!uncertain && !receipt?.trim()) {
    throw new UsageError('확인 기록(--receipt: 커밋, URL, ID)이 있어야 한다. 일어났는지 모르면 --uncertain으로 보류한다');
  }
  const notice = noteDrift(ctx, run);
  const step = appendStep(ctx, found, {
    type: 'effect',
    name: label,
    status: uncertain ? 'uncertain' : 'done',
    receipt: receipt ? oneLine(receipt, 300) : null,
    ...(dependsOn ? { depends_on: dependsOn } : {}),
  });
  // Not knowing is a stop: nothing more is done in this run until a person releases the hold.
  if (uncertain) holdRun(run);
  saveRun(dir, run);
  return { status: 'recorded', ...found, step, notice };
}

// Audit one submitted document, never the contents of a symlink or a scratch file.
function researchText(workspace, file, decode = (raw, decoder) => decoder.decode(raw)) {
  if (!file || !/\.(?:md|txt|rst|adoc)$/i.test(file) || file.split(/[\\/]/).some((p) => !p || p.startsWith('.'))) return null;
  const path = resolve(workspace, file);
  if (!path.startsWith(workspace + sep)) return null;
  try {
    const st = lstatSync(path);
    if (!st.isFile() || st.nlink !== 1 || st.size > DOC_MAX_BYTES || !samePath(realpathSync.native(path), path)) return null;
    const raw = readFileSync(path);
    const mark = raw.length >= 2 ? raw.readUInt16BE() : 0;
    const encoding = mark === 0xfffe ? 'utf-16le' : mark === 0xfeff ? 'utf-16be' : 'utf-8';
    // Preserve the historical UTF-8 digest. Consume a UTF-16 BOM only at byte zero.
    const width = encoding === 'utf-8' ? 1 : 2;
    return decode(width === 1 ? raw : raw.subarray(2), new TextDecoder(encoding, { fatal: true, ignoreBOM: true }), width);
  } catch { return null; }
}

// Split at aligned LF code units before decoding a damaged file. An invalid
// sequence cannot supply even a partial quote, or move later line numbers.
function citationLines(raw, decoder, width) {
  try { return decoder.decode(raw).split(/\r?\n/); } catch { /* isolate the damaged lines */ }
  const lines = [];
  const lf = Buffer.from('\n', width === 1 ? 'utf8' : 'utf16le');
  if (decoder.encoding === 'utf-16be') lf.swap16();
  let start = 0;
  while (start <= raw.length) {
    let end = raw.indexOf(lf, start);
    while (end >= 0 && end % width) end = raw.indexOf(lf, end + 1);
    if (end < 0) end = raw.length;
    try { lines.push(decoder.decode(raw.subarray(start, end)).replace(/\r$/, '')); }
    catch { lines.push(null); }
    start = end + width;
  }
  return lines;
}

export function recordStage(ctx, { part, receipt = null, file = null, issues = null, auditId = null }) {
  const found = requireOpen(ctx, ['working', 'verified']);
  const { dir, run } = found;
  const name = oneLine(part ?? '', 80);
  if (!name) throw new UsageError('단계 이름(<part>)이 있어야 한다: lazyel stage <part> --receipt "<증거>"');
  const stages = run.method?.stages ?? run.classification?.method?.stages ?? [];
  const allowed = [...new Set(stages.map((stage) => stage.part))];
  if (!allowed.includes(name)) {
    throw new UsageError(`이 실행 방식(${run.method?.name ?? '없음'})에 없는 단계다: ${name}. 가능한 단계: ${allowed.join(', ') || '없음'}`);
  }
  const investigation = run.method?.name === 'research-verify';
  let conversationId = ctx.session?.conversationId;
  let evidence;
  if (investigation) {
    // The headless author is pinned at open. Do not consult the shell's current
    // PI_SESSION_ID or accept an alternate ledger path at settlement.
    const { steps } = readSteps(found, ctx.home);
    const drafts = steps.filter((s) => s.type === 'stage' && s.part === 'research');
    const returns = steps.filter((s) => s.type === 'research-rejected');
    const opening = steps.find((s) => s.type === 'open');
    const headless = opening.sessionSource === 'launcher-declared';
    if (headless) conversationId = opening.ompAuthor?.id;
    if (!conversationId) throw new UsageError('조사·감사 세션을 원장이나 호스트 표식으로 확인하지 못했다');
    const task = opening.task;
    const named = [...new Set(Array.from(task.matchAll(/(?<![\p{L}\p{M}\p{N}_./-])([\p{L}\p{M}\p{N}_-]+(?:\/[\p{L}\p{M}\p{N}_.-]+)*\.(?:md|rst|adoc|txt))\b/giu), (m) => m[1]))];
    const target = drafts[0]?.file ?? (named.length === 1 ? named[0] : file ?? run.brief?.scope);
    if (file && file !== target) throw new UsageError(`원래 지정한 결과물 ${target}에서 출처를 대조한다`);
    if (returns.length >= 2) throw new UsageError('조사 보완 1회를 이미 썼다. 판정불가로 보고한다');
    const text = researchText(ctx.workspace, target);
    if (text === null) throw new UsageError('확인할 결과 문서가 없다. --file <작업 폴더 안의 결과 문서>를 지정한다');
    evidence = { file: target, conversationId, sessionSource: headless ? 'launcher-declared' : 'hook', digest: sha256(text) };
    if (name === 'research') {
      evidence.auditId = `Audit${randomBytes(12).toString('hex')}`;
      if (issues || drafts.length > returns.length || (run.conversationId && conversationId !== run.conversationId)) {
        throw new UsageError('작성자만 첫 초안과 감사 반려 후 한 번의 보완을 기록한다');
      }
    } else {
      if (drafts.length <= returns.length) throw new UsageError('자료 조사(research) 확인 기록을 먼저 남긴 뒤 출처를 검증한다');
      const draft = drafts.at(-1);
      if (auditId !== draft.auditId || !auditId || steps.some((s) => s.part === 'source-audit' && s.auditId === auditId)) {
        throw new UsageError('이 초안에서 발급한 미사용 --audit-id가 필요하다');
      }
      evidence.auditId = auditId;
      if (headless) {
        if (issues || receipt) throw new UsageError('감사 판정과 근거는 검증자의 최종 원장에서 읽는다. --receipt나 --issues를 대신 쓰지 않는다');
        if (evidence.digest !== draft.digest) throw new UsageError('발급 뒤 조사 문서가 바뀌어 감사할 초안과 다르다');
        const proof = ompAudit(opening.ompAuthor, draft, ctx.workspace);
        conversationId = evidence.conversationId = proof.id;
        evidence.sessionSource = 'omp-ledger';
        receipt = proof.receipt;
        issues = proof.issues;
      }
      if (!drafts.at(-1).conversationId || conversationId === drafts.at(-1).conversationId || conversationId === run.conversationId) {
        throw new UsageError('조사 작성자가 자신의 출처 감사를 기록할 수 없다. 별도 세션의 검증자가 직접 source-audit를 기록한다');
      }
      const counts = researchCitations(task, text);
      evidence.counts = counts;
      if (issues?.trim() || (counts.minUrls !== null && counts.urls < counts.minUrls)
          || (counts.minHosts !== null && counts.hosts < counts.minHosts)) {
        const reason = [counts.receipt, issues?.trim()].filter(Boolean).join('; ');
        const step = appendStep(ctx, found, { type: 'research-rejected', ...evidence, reason: oneLine(reason, 400) });
        run.state = 'working';
        saveRun(dir, run);
        return { status: returns.length ? 'exhausted' : 'retry', ...found, step };
      }
    }
  }
  if (!receipt?.trim()) throw new UsageError('확인 기록(--receipt: 파일, 커밋, 또는 subagent ID)이 있어야 한다');
  const notice = noteDrift(ctx, run);
  const step = appendStep(ctx, found, {
    type: 'stage',
    part: name,
    receipt: oneLine(receipt, 300),
    ...evidence,
  });
  saveRun(dir, run);
  return { status: 'recorded', ...found, step, notice };
}

function holdRun(run) {
  if (run.state !== 'held') run.heldFrom = run.state;
  run.state = 'held';
}

// A refusal for quota or a rate limit. The run stops and so does every run after it, until a person
// who has seen the pool recover releases it. Nothing calls a model to find out whether it has.
export function holdQuota(ctx, { seen }) {
  const found = requireOpen(ctx, ['briefing', 'working', 'verified', 'held']);
  const { dir, run } = found;
  const line = oneLine(seen ?? '', 300);
  if (!line) throw new UsageError('본 것(--seen: 거절 메시지 한 줄)이 있어야 한다');
  const step = appendStep(ctx, found, { type: 'hold', kind: 'quota', name: '한도', seen: line });
  holdRun(run);
  saveRun(dir, run);
  writeAtomic(quotaFile(ctx.home), `${JSON.stringify({ run: run.id, step: step.id, workspace: ctx.workspace, at: step.ts, seen: line })}\n`);
  return { status: 'held', ...found, step };
}

// Releases one hold. It records what a human or the owning system confirmed; it reruns nothing.
// A run that already closed keeps the outcome it closed with; the release is added as a note.
export function resolveStep(ctx, stepId, { receipt = null, runId = null } = {}) {
  const found = runId ? loadRun(ctx.workspace, runId) : findOpen(ctx) ?? listRuns(ctx.workspace).pop();
  if (!found) throw new UsageError('풀 보류가 있는 실행을 찾지 못했다');
  const { dir, run } = found;
  const hold = openHolds(readSteps(found).steps).find((step) => step.id === stepId);
  if (!hold) throw new UsageError(`보류 중인 단계가 아니다: ${stepId}`);
  if (hold.kind === 'policy') throw new UsageError('사람 결정 필요: 테스트나 임의 확인 기록으로 풀 수 없다. report로 닫고, 사람이 승인한 정책 원문으로 새 /lz를 시작한다', 3);
  if (receipt && !oneLine(receipt, 300)) throw new UsageError('확인 기록이 비어 있다. 확인한 것을 한 줄로 적는다');
  const step = appendStep(ctx, found, {
    type: 'resolve',
    target: stepId,
    status: receipt ? 'done' : 'abandoned',
    receipt: receipt ? oneLine(receipt, 300) : null,
  });
  saveRun(dir, run);
  if (run.state === 'closed') {
    appendFileSync(join(dir, 'report.md'), `추가 ${step.ts}: 단계 ${stepId} ${hold.name} 보류 풀림 (${receipt ? `확인 기록 ${step.receipt}` : '하지 않기로 함'})\n`);
  } else if (run.state === 'held' && !openHolds(readSteps(found).steps).length) {
    run.state = run.heldFrom ?? 'working';
    delete run.heldFrom;
    saveRun(dir, run);
  }
  const quota = readQuotaHold(ctx.home);
  if (hold.type === 'hold' && quota?.run === run.id && quota.step === stepId) rmSync(quotaFile(ctx.home), { force: true });
  return { status: 'resolved', ...found, step, hold };
}

export const PLAN_NEXT = '계획을 낸다: lazyel plan --step "<한 줄>"… 그 뒤 사람이 호스트에서 lazyel plan approve를 승인한다. 그만두려면 lazyel report나 cancel';

// The plan a run owes before it edits. Handing in a new one withdraws the approval of the old.
export function planRun(ctx, { steps = [] } = {}) {
  const found = requireOpen(ctx, ['working', 'verified']);
  const { dir, run } = found;
  if (!steps.length) throw new UsageError('계획의 단계를 준다: lazyel plan --step "<한 줄>" [--step …]');
  if (steps.length > PLAN_MAX_STEPS) throw new UsageError(`계획은 ${PLAN_MAX_STEPS}단계까지다. 더 길면 일을 나눠 /lz를 따로 연다`);
  const plan = planText(run, steps);
  if (!plan.count) throw new UsageError('계획의 단계가 비어 있다');
  writeAtomic(join(dir, 'plan.md'), plan.text);
  run.plan = { ...newPlan(), digest: plan.digest };
  // Receipts taken under the old plan do not vouch for work done under the new one.
  run.state = 'working';
  appendStep(ctx, found, { type: 'plan', sha256: plan.digest, steps: plan.count });
  // Nobody to ask: recorded as going ahead by default, the same as the heavy-task question.
  if (ctx.env?.LAZYEL_HEADLESS === '1') approve(ctx, found, 'headless default');
  saveRun(dir, run);
  return { status: 'planned', ...found, text: plan.text };
}

function approve(ctx, found, by) {
  found.run.plan.approvedAt = iso(ctx);
  found.run.plan.by = by;
  appendStep(ctx, found, { type: 'plan-approved', sha256: found.run.plan.digest, by });
}

// Only the note the hook leaves after asking a person names this run and this plan.
export function approvePlan(ctx) {
  const found = requireOpen(ctx, ['working']);
  const { dir, run } = found;
  if (!run.plan?.digest) throw new UsageError(`낸 계획이 없다. ${PLAN_NEXT}`);
  if (run.plan.approvedAt) throw new UsageError('이 계획은 이미 승인됐다');
  if (ctx.session?.planApproval !== approvalKey(run) || !ctx.session.conversationId || ctx.session.conversationId !== run.conversationId) {
    throw new UsageError('계획은 이 실행의 사람이 호스트에서 승인해야 한다. 세션이 스스로 승인하지 못한다', 3);
  }
  approve(ctx, found, 'host approval');
  saveRun(dir, run);
  return { status: 'approved', ...found };
}

// The hook sees the caller of `verify`, not necessarily the author of the
// evidence. Preserve --by separately and never promote a launcher declaration.
function verifierObservation(ctx, workers, requested) {
  const table = ctx.config.elements;
  const observedModel = ctx.session?.model && (ctx.session.source ?? 'hook') === 'hook'
    ? oneLine(ctx.session.model, 120) : null;
  const actual = parseModel(observedModel, table);
  const family = element => table.elements[element]?.lineage ?? element;
  const reasons = [];
  if (!actual.verified) reasons.push(observedModel ? '호출 모델 미확인' : '호출 모델 미관측');
  if (actual.known && workers.some(worker => family(worker.element) === family(actual.element))) {
    reasons.push('실행자와 같은 계열');
  }
  const rank = tierRank(actual.tier);
  if (actual.verified && rank >= 0 && [...workers, requested].some(model => model.verified && tierRank(model.tier) > rank)) {
    reasons.push('실행자 또는 요청 모델보다 낮은 등급');
  }
  return { observedModel, ...(reasons.length ? { independenceWarning: reasons.join(', ') } : {}) };
}

// A review attests to a specific brief, workspace and evidence file, even when
// the file itself is excluded from the workspace snapshot.
function reviewCurrent(ctx, run, step, tree) {
  if (!step?.reviewTree || step.reviewTree !== tree?.hash || step.reviewBrief !== sha256(JSON.stringify(run.brief))) return false;
  try {
    const file = canonical(resolve(ctx.workspace, step.evidence));
    return file.startsWith(ctx.workspace + sep) && statSync(file).isFile()
      && sha256(readFileSync(file)).slice(0, 16) === step.evidenceSha256;
  } catch { return false; }
}

export function independentCheck(ctx, { by, kind, verdict, evidence, localFingerprint = null }) {
  const found = requireOpen(ctx, ['working', 'verified']);
  const { dir, run } = found;
  if (!['model', 'tool', 'human'].includes(kind)) throw new UsageError('--kind는 model, tool, human 중 하나다');
  if (!Object.hasOwn(VERDICT_WORD, verdict ?? '')) throw new UsageError('--verdict는 verified, failed, inconclusive 중 하나다');
  if (!by?.trim()) throw new UsageError('누가 확인했는지(--by)가 있어야 한다');
  let observation;
  if (kind === 'model') {
    if (run.classification.protected.is && !localFingerprint) throw new UsageError('보호 자료의 모델 검토는 확인된 로컬 검토기로만 한다. 없으면 사람·결정적 검사를 쓴다');
    // The same element at another thinking level, or under another spelling, is still the worker.
    const table = ctx.config.elements;
    const worked = [run.model, ...run.modelChanges].filter(Boolean);
    const workers = worked.map(name => parseModel(name, table));
    const requested = parseModel(by, table);
    const reviewer = by.trim().toLowerCase();
    const reviewerElement = requested.element
      ?? Object.keys(table.elements).find((name) => new RegExp(`(^|[^a-z])${name}([^a-z]|$)`).test(reviewer));
    if (worked.some((name) => name.toLowerCase() === reviewer) || (reviewerElement && workers.some(worker => worker.element === reviewerElement))) {
      throw new UsageError('일한 모델과 같은 모델의 확인은 독립 확인이 아니다');
    }
    if (!localFingerprint) observation = verifierObservation(ctx, workers, requested);
  }
  const file = evidence ? canonical(resolve(ctx.workspace, evidence)) : null;
  if (!file || !existsSync(file) || !statSync(file).isFile()) {
    throw new UsageError('근거 파일(--evidence)이 있어야 한다. 확인 결과를 파일로 남긴 뒤 그 경로를 준다');
  }
  if (!file.startsWith(ctx.workspace + sep)) throw new UsageError('근거 파일은 작업 폴더 안에 둔다');
  noteDrift(ctx, run);
  const step = appendStep(ctx, found, {
    type: 'independent',
    by: oneLine(by, 120),
    ...observation,
    kind,
    verdict,
    word: VERDICT_WORD[verdict],
    evidence: file.slice(ctx.workspace.length + 1),
    reviewTree: localFingerprint ?? snapshot(ctx, 'review')?.hash ?? null,
    reviewBrief: sha256(JSON.stringify(run.brief)),
    ...(localFingerprint ? {localFingerprint} : {}),
    evidenceSha256: sha256(readFileSync(file)).slice(0, 16),
  });
  if (verdict === 'failed') run.state = 'working';
  saveRun(dir, run);
  return { status: 'recorded', ...found, step };
}

// Escalation happens only after a recorded failure, one rung at a time, at most twice, and only
// with the premise check written down: the assumption, the observation that tests it, the cited line.
export function escalate(ctx, { reason, assumption, observation, cite }) {
  const found = requireOpen(ctx, ['working']);
  const { dir, run } = found;
  if (!ESCALATION_REASONS.includes(reason)) throw new UsageError(`--reason은 ${ESCALATION_REASONS.join(', ')} 중 하나다`);
  if (run.escalations >= HARD.escalations) {
    throw new UsageError(`승급은 최대 ${HARD.escalations}번이다. 실패로 보고한다: lazyel report`);
  }
  const { steps } = readSteps(found);
  const since = steps.slice(steps.findLastIndex((step) => step.type === 'escalate') + 1);
  const failures = since.filter((step) => (
    (step.type === 'check' && step.verdict === 'failed' && !step.repeat)
    || (step.type === 'independent' && step.verdict === 'failed')
  ));
  if (!failures.length) {
    const repeats = since.some((step) => step.type === 'check' && step.repeat);
    throw new UsageError(repeats
      ? '같은 명령을 바뀐 것 없이 다시 돌린 것은 새 시도가 아니다. 방법을 바꿔 본 실패가 있어야 승급한다'
      : '실패한 확인이 없으면 승급하지 않는다');
  }
  if (!assumption?.trim() || !observation?.trim() || (cite ?? '').replace(/\s/g, '').length < 6) {
    throw new UsageError('승급 전 전제 확인이 필요하다: --assumption(지금까지의 시도가 당연하게 여긴 것) --observation(그것이 맞는지 가려 본 값싼 관찰과 그 결과) --cite(실패 로그에서 그대로 옮긴 한 줄)');
  }
  const last = failures.at(-1);
  const source = last.type === 'check' ? join(dir, last.log) : resolve(ctx.workspace, last.evidence);
  if (!existsSync(source) || !readFileSync(source, 'utf8').includes(cite.trim())) {
    throw new UsageError(`인용한 줄이 실패 기록(${last.type === 'check' ? last.log : last.evidence})에 없다. 결과에서 그대로 옮긴다`);
  }
  noteDrift(ctx, run);

  const c = run.classification;
  const { elements, lz } = ctx.config;
  const ladder = [
    ['사고 수준', () => {
      const at = LEVELS.indexOf(run.level);
      return at !== -1 && at < LEVELS.length - 1 ? { from: run.level, to: LEVELS[at + 1], apply: () => { run.level = LEVELS[at + 1]; } } : null;
    }],
    ['등급', () => {
      const rank = tierRank(run.tierNow);
      if (rank === -1) return null;
      const upper = elements.tiers.slice(rank + 1).find((tier) => elements.seats[tier]);
      if (!upper) return null;
      return { from: run.tierNow, to: `${upper}(${seatFor(upper, elements).element})`, apply: () => { run.tierNow = upper; } };
    }],
    ['일꾼', () => (
      c.delegation === 'allowed' && ctx.config.ok && lz.workers === 'parallel' && run.workersNow < lz.parallel.max
        ? { from: String(run.workersNow), to: String(run.workersNow + 1), apply: () => { run.workersNow += 1; } }
        : null
    )],
  ];
  let chosen = null;
  // A rung passed over is said, with why: the run does not climb past one silently.
  const why = { '사고 수준': `사고 수준이 이미 맨 위이거나 모른다 (${run.level ?? '모름'})`, 등급: `${run.tierNow} 위에 앉은 등급이 없다`, 일꾼: '위임 금지이거나 병렬이 꺼져 있다 (lz.workers)' };
  const skipped = [];
  for (let index = run.rungIndex; index < ladder.length && !chosen; index += 1) {
    const move = ladder[index][1]();
    if (move) chosen = { index, rung: ladder[index][0], ...move };
    else skipped.push(`${ladder[index][0]} 건너뜀: ${why[ladder[index][0]]}`);
  }
  if (!chosen) throw new UsageError('더 올릴 칸이 없다. 실패로 보고한다: lazyel report');
  chosen.apply();
  run.rungIndex = chosen.index + 1;
  run.escalations += 1;
  const step = appendStep(ctx, found, {
    type: 'escalate',
    n: run.escalations,
    rung: chosen.rung,
    from: chosen.from,
    to: chosen.to,
    reason,
    assumption: oneLine(assumption, 400),
    observation: oneLine(observation, 400),
    cite: oneLine(cite, 300),
    ...(skipped.length ? { skipped } : {}),
  });
  saveRun(dir, run);
  const how = chosen.rung === '일꾼'
    ? `일꾼을 ${chosen.to}로 늘려 이어 한다`
    : `${chosen.rung}을 ${chosen.from}에서 ${chosen.to}로 올린다. 모델과 사고 수준은 사용자가 선택기에서 바꾼다. 바꾼 뒤 이어 한다`;
  return { status: 'escalated', ...found, step, how, left: HARD.escalations - run.escalations };
}

// What the run's checks printed, for the report's figure lookup. Null when no check ran: then no
// figure is called unbacked, because there was nothing to back it with.
function checkLogs(dir, steps, outputs) {
  const texts = steps.filter((step) => step.type === 'check' && typeof step.log === 'string' && step.log.startsWith('logs/')).map((step) => {
    try {
      const text = checkedOutput(dir, step);
      outputs.set(step, text);
      return text;
    } catch {
      return '';
    }
  });
  return texts.length ? texts.join('\n') : null;
}

const DOC_EXT_RE = /\.(md|txt|rst|adoc)$/i;
const DOC_MAX_BYTES = 200 * 1024;

// `symbols`: look the document's identifiers up in the workspace's code. Off for a research run,
// whose document names what is out in the world.
function auditDocs(found, touched, before, after, hard, contract, symbols = true) {
  const result = { symbols: [], missing: contract?.requirements ?? [], stale: [] };
  if (!before || !after || !touched) return result;
  const changed = [...touched].filter(file=>after[file] && after[file]!=='unreadable'
    && !file.startsWith('.lazyel/') && DOC_EXT_RE.test(file)).sort();
  // A source file the run itself wrote is where the names of its new code are, though git does
  // not track it yet. An untracked file that was already there when the run opened stays out.
  const created = [...touched].filter((file) => !(file in before) && after[file] && after[file] !== 'unreadable'
    && !file.startsWith('.lazyel/') && !DOC_EXT_RE.test(file));
  for (const file of changed) {
    const full = join(found.workspace, file);
    let stat;
    try {
      if (!samePath(realpathSync.native(full), full)) continue;
      stat = lstatSync(full);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size >= DOC_MAX_BYTES) continue;
    let text;
    try {
      text = readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    if (result.missing.length && (!contract.targets.length || contract.targets.includes(file)) && !contract.references.includes(file)) {
      result.missing = missingDocRequirements(result.missing, text);
    }
    // The hard gate cannot use another document from the same change as its witness.
    const hits = symbols ? checkExists(text, { workspace: found.workspace, exclude: hard ? changed : [file], hardDoc: hard, extra: created }) : [];
    for (const hit of staleRunEvidence(text, hits, found)) {
      result.stale.push({ name: '보고서 근거', reason: `${file}:${hit.line} 실행을 열기 전 파일: \`${hit.span}\`` });
    }
    for (const hit of hits) {
      if (hit.type === 'symbol' && hit.found === false) {
        result.symbols.push({ file, span: hit.span, line: hit.line });
      }
    }
  }
  return result;
}

const stubLabels = { stub: '스텁', suppress: '억제 줄', 'test-branch': '시험 전용 분기', mock: '시험 대역', 'test-literal': '시험 값에 맞춘 줄', 'stale-import': '이전 이름 참조' };

// What a run cannot close over as 확인됨: a critical stub or suppression it added, a changed file
// that no longer parses, and a `--did` line that claims a commit, a push or a file with nothing
// behind it.
function closingFaults(found, steps, did, { stubs, structure, head, touched, outputs }) {
  const { run, workspace } = found;
  const faults = [];
  for (const hit of stubs) {
    if (hit.severity === 'critical') faults.push({ name: stubLabels[hit.kind], reason: `${hit.file}: ${hit.line}` });
  }
  for (const hit of structure) {
    if (BROKEN_STRUCTURE.has(hit.rule)) faults.push({ name: '글 구조', reason: `${hit.file}:${hit.line} ${hit.rule}: ${hit.detail}` });
  }
  const items = did.flatMap(reportLines).map(item => oneLine(redactSecrets(item).text, 300)).filter(Boolean);
  const effects = settledEffects(steps);
  for (const item of items) {
    const claim = effectClaim(item, { openHead: run.openHead ?? null, head, effects });
    if (claim) faults.push({ name: '효과 주장', reason: `${claim === 'commit' ? '커밋' : '푸시·머지·배포'}의 확인 기록이 없다: ${item}` });
  }
  const text = items.join('\n');
  const hits = checkExists(text, { workspace });
  if (run.state === 'verified') {
    for (const subject of unbackedPasses(workspace, items, latestChecks(run, steps), check => outputs.get(check) ?? '')) {
      faults.push({ name: '시험 통과 주장', reason: `이 대상을 통과한 확인 기록이 없다: \`${subject}\`` });
    }
    // What git ignores is left out of the listing on purpose, so only the file's own time shows its edit.
    const ignoredEdit = (path) => runGit(workspace, ['check-ignore', '-q', '--', path]).ok
      && (statSync(join(workspace, path), { throwIfNoEntry: false })?.mtimeMs ?? 0) >= Date.parse(run.openedAt);
    for (const path of unbackedEdits(text, hits, touched, ignoredEdit)) {
      const why = touched ? '시작 이후 변경 목록에 없다' : '시작 상태와 대조할 수 없다';
      faults.push({ name: '파일 변경 주장', reason: `${why}: \`${path}\`` });
    }
  }
  const context = { workspace, openedAt: run.openedAt };
  const suspect = retraceArtifacts(text, hits, context);
  for (const item of failedArtifacts(text, hits, context, suspect)) {
    faults.push({ name: '산출물', reason: `${item.why}: \`${item.span}\`` });
  }
  return { faults, inspection: { text, hits, suspect } };
}

const VISUAL_PASS = /(?:화면|시각|스크린샷|UI)\s*(?:확인|검사|검증|테스트)(?:을|를|에)?\s*(?:(?:통과|완료)(?:를|은|는)?(?!\s*(?:여부|[하되]?지|못|안\s|전(?!체)|예정|실패|[할하]\s?(?:것|예정|면|려)|해야))|했|함|됨)|\b(?:visual|screenshot|UI)\s+(?:checks?|tests?|verification)\s+(?:passed|succeeded|completed)\b/gi;

// Read predicates attach to the path, including a short noun phrase or
// the adjacent status cell. A negation must not hide a later positive read.
const READ_BEFORE = /\b(?:read|checked|reviewed|inspected|opened)\s+(?:the\s+)?(?:(?:entire|whole|full)\s+)?$/gi;
const READ_AFTER = /^(?:을|를|은|는)?\s*(?:직접\s*)?(?:읽었|읽음|읽고|확인했|확인함|열어\s*(?:봤|보았|봄)|검토했|검토함)/g;
const UNREAD_AFTER = /^(?:을|를|은|는|도)?\s*(?:\|\s*)?(?:미열람|미확인|(?:열|읽|보|듣|확인하)지\s*(?:않|못)|(?:열|읽을|볼|들을|확인할)\s*수\s*없|(?:was|is|has been)?\s*(?:not|never)\s+(?:opened|read|viewed|reviewed|checked)\b)/i;

// Audit explicit report references, not arbitrary numbers or every file in a
// sentence about a change. A read request is not proof the host returned data.
function referenceFaults(home, id, { workspace, run }, { did, unverified }, before, after) {
  const paths = new Set(), commits = new Set();
  const citations = [];
  const visualChecks = [];
  for (const item of (did ?? []).flatMap(reportLines)) {
    const line = oneLine(redactSecrets(item).text, 300);
    const images = positiveClaim(line, VISUAL_PASS) ? [] : null;
    for (const match of line.matchAll(/\[(?:source|출처):\s*([^\]:]+\.(?:md|txt|rst|adoc)):(\d+)\]/gi)) {
      // The quotation just before the mark, past a short tail such as `라고 적혀 있다` or `.`, never
      // past another mark (`"…" [source:a.md:1] [source:a.md:5]` quotes line 1 only).
      const quote = /["“]([^"“”]+)["”][^"“”[\]]{0,20}$/.exec(line.slice(0, match.index))?.[1];
      citations.push({ file: match[1].replace(/^\.\//, ''), number: Number(match[2]), quote });
    }
    for (const match of line.matchAll(/`([^`]+)`|(?<![\w/:])([\w./가-힣-]+\.[a-z0-9]{1,12})(?![\w/])/gi)) {
      const path = (match[1] ?? match[2]).replace(/:\d+(?:-\d+)?$/, '');
      if (!/[/.]/.test(path) || path.includes('://')) continue;
      const left = line.slice(0, match.index);
      const right = line.slice(match.index + match[0].length);
      if (/\bhttps?:\/\/\S*$/i.test(left)) continue;
      const predicate = right.replace(/^\s*(?:파일|의\s*내용)(?=[을를은는도]|\s)/, '');
      if (isMediaPath(path)) {
        if (UNREAD_AFTER.test(predicate)
            || /(?:not|never|n't)\s+(?:read|open|view|hear|listen to)\s+(?:the\s+)?$/i.test(left)) continue;
        paths.add(path);
        if (images && isImagePath(path)) images.push(path);
      } else if (positiveClaim(predicate, READ_AFTER) || positiveClaim(left, READ_BEFORE)) paths.add(path);
    }
    if (images) visualChecks.push(images);
    for (const match of line.matchAll(/(?<![\w#])([a-f0-9]{7,64})(?!\w)/gi)) {
      const hash = match[1];
      if (/(?:커밋|commit|HEAD|revision|sha)\s*[:=]?\s*`?$/i.test(line.slice(0, match.index))
          || /^`?\s*(?:커밋|commit\b)/i.test(line.slice(match.index + hash.length))
          || (/\d/.test(hash) && /[a-f]/i.test(hash) && (hash.length === 40 || hash.length === 64 || match.input[match.index - 1] === '`'))) {
        commits.add(hash.toLowerCase());
      }
    }
  }
  const faults = [];
  if (paths.size || citations.length || visualChecks.length) {
    const { seen, screenshot } = observedReads(home, id, workspace, run.id);
    if (visualChecks.some(images => images.length ? images.some(path => !seen(path)) : !screenshot)) {
      faults.push({ name: '화면 확인 근거 없음', reason: '이 대화에 해당 스크린샷을 연 요청 기록이 없다' });
    }
    for (const path of paths) {
      if (!seen(path)) faults.push({
        name: isMediaPath(path) ? '미디어 열람 미확인' : '읽기 미확인',
        reason: `이 대화에 파일 읽기 요청 기록이 없다: \`${path}\``,
      });
    }
    const documents = new Map();
    for (const { file, number, quote } of citations) {
      let reason;
      if (!seen(file, number)) reason = '이 줄을 포함한 읽기 요청이 없다';
      else if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(before?.[file]) || before[file] !== after?.[file]) reason = '시작 때의 원문과 대조할 수 없다';
      else {
        if (!documents.has(file)) {
          const lines = researchText(workspace, file, citationLines);
          documents.set(file, lines);
          const first = lines?.indexOf(null);
          if (first >= 0) unverified.push(['원문 해독', `\`${file}:${first + 1}\` 등 해독할 수 없는 줄은 대조에서 제외했다`]);
        }
        const source = documents.get(file)?.[number - 1];
        if (!source?.trim()) reason = '원문에서 해당 줄을 확인하지 못했다';
        else if (quote && !source.includes(quote)) reason = '해당 줄에 인용문이 없다';
      }
      if (reason) faults.push({ name: '인용 미확인', reason: `\`${file}:${number}\` ${reason}` });
    }
  }
  for (const hash of commits) {
    if (runGit(workspace, ['cat-file', '-t', hash]).stdout.trim() !== 'commit') {
      faults.push({ name: '커밋 미확인', reason: `저장소에서 커밋을 확인하지 못했다: \`${hash}\`` });
    }
  }
  return faults;
}

function runFlags(home, run, steps) {
  const flags = new Set(observedFlags(home, run.id));
  for (const step of steps) {
    const checks = step.type === 'check' ? [step] : step.type === 'baseline' ? step.results ?? [] : [];
    for (const { cmd } of checks) {
      if (cmd) for (const flag of bypassFlags(cmd, parseCommands(cmd))) flags.add(flag);
    }
  }
  return [...flags];
}

export function reportRun(ctx, extra = {}) {
  const found = requireOpen(ctx);
  const { run } = found;
  if (run.classification.protectedRead && run.state === 'awaiting_answer') throw new UsageError('보호 자료 읽기 승인 전이다. 읽지 않고 끝내려면 lazyel cancel');
  const { checked = [], ...rest } = extra;
  const beliefs = run.brief?.assumptions ?? [];
  const named = checked.map(([n]) => n.trim());
  const twice = named.find((n, i) => named.indexOf(n) !== i);
  // One call names each assumption once: otherwise the order of the flags would decide the verdict.
  if (twice !== undefined) throw new UsageError(`--checked: 가정 ${twice}을 두 번 주었다. 가정마다 한 번만 준다`);
  const closures = checked.map(([n, evidence]) => {
    if (!/^[1-9]\d*$/.test(n) || Number(n) > beliefs.length) throw new UsageError(`--checked: 가정 ${n}은 브리프에 없다 (가정 ${beliefs.length}개)`);
    // Only a done check Lazyel ran itself can close a belief. Any other text is the worker's word.
    const ref = /^(?:check|완료\s*확인)\s*(\d+)$/i.exec(evidence.trim());
    if (ref && !(Number(ref[1]) >= 1 && Number(ref[1]) <= run.brief.done.length)) {
      throw new UsageError(`--checked: 완료 확인 ${ref[1]}은 브리프에 없다 (완료 확인 ${run.brief.done.length}개)`);
    }
    const key = assumptionKey(run.brief, beliefs[Number(n) - 1]);
    return { type: 'assumption', n: Number(n), key, ...(ref ? { check: Number(ref[1]) } : { report: oneLine(evidence, 300) }) };
  });
  const { steps, chainOk } = readSteps(found, ctx.home);
  // A closure is chained into the record, bound to this brief and this assumption's wording.
  const same = (a, b) => a.n === b.n && a.key === b.key && a.check === b.check && a.report === b.report;
  const fresh = closures.filter((item) => !steps.some((step) => step.type === 'assumption' && same(step, item)));
  for (const item of fresh) steps.push(appendStep(ctx, found, item));
  if (fresh.length) saveRun(found.dir, run);
  if (chainOk && !openHolds(steps).length) {
    const hold = recordPendingPolicy(ctx, found, steps.find(step => step.type === 'open')?.policyFiles);
    if (hold) steps.push(hold);
  }
  const notes = { ...rest, unverified: [...(rest.unverified ?? [])] };
  const mismatches = new Set(steps.filter(step => step.type === 'check' && step.observedSeat).map(step => step.observedSeat));
  if (mismatches.size) {
    notes.unverified.push(['확인 모델 불일치', `권장 자리 ${run.classification.seat.element}, 완료 확인 때 관측한 다른 자리 ${[...mismatches].join(', ')}`]);
  }
  try {
    noteDrift(ctx, run);
  } catch (error) {
    // A run must still be closable; the gate failure becomes a named unverified item.
    notes.unverified.push(['세션 모델', oneLine(error.message, 200)]);
  }
  // A receipt speaks for the tree it ran on. If the tree has changed since, a run that had reached
  // `verified` goes back to work once, so the check can be run again instead of closing on a
  // receipt that no longer describes the workspace.
  const now = snapshot(ctx, 'report');
  const tree = { ...treeNow(ctx, found, steps, now), openHash: run.openTree ?? null };
  const reviewStep = steps.findLast(step => step.type === 'independent');
  if (reviewStep) tree.reviewStale = !reviewCurrent(ctx, run, reviewStep, tree);
  const hostId = (run.sessionSource === 'hook' && run.conversationId) || ctx.reportSessionId;
  if (hostId && steps.some(step => step.type === 'check') && !observedTool(ROOT, ctx.home, found.workspace, hostId)) {
    tree.hookMissing = true;
  }
  if (run.short) tree.shortStale = !shortCurrent(ctx, found);
  else if (run.brief?.done.length) tree.scenarioChanged = scenarioChanged(ctx, run.brief.done);
  const owner = ownerProof(run, steps, tree.hash, chainOk);
  const criteria = owner?.criteria ?? steps.find(s => s.type === 'open')?.ownerChecks;
  if (criteria?.length && !owner?.approved && !criteria.every(name => notes.unverified.some(([item]) => item === name)))
    return {status:'owner-pending', ...found, criteria, next:owner?.next ?? 'lazyel brief 또는 lazyel cancel'};
  const baseline = steps.findLast(s => s.type === 'baseline');
  if (baseline?.tests) tree.changedRedTests = !now?.text || testDigest(JSON.parse(now.text)) !== baseline.tests;
  if (run.brief?.noCheck && run.classification.summarySource) {
    const file = run.classification.summarySource;
    const source = researchText(ctx.workspace, file);
    const claims = notes.did ?? [];
    const lines = source?.split(/\r?\n/).map((s) => s.trim()) ?? [];
    const rows = claims.map((s) => lines.indexOf(s.trim()) + 1);
    const same = source && sha256(source) === steps.find(s => s.type === 'open')?.summaryDigest
      && tree.hash && tree.hash === run.openTree;
    if (same && rows.length && rows.every(Boolean) && claims.every(s => s.trim() && !s.trim().startsWith('#') && s === oneLine(s, 300))) {
      tree.docCompare = { file, rows };
    }
  }
  const audit = steps.findLast((step) => step.type === 'stage' && step.part === 'source-audit');
  if (audit?.file) {
    const text = researchText(ctx.workspace, audit.file);
    tree.staleResearchAudit = text === null || sha256(text) !== audit.digest;
  }
  const moved = tree.hash !== null && latestChecks(run, steps).some((check) => check?.verdict === 'verified' && check.fingerprint !== tree.hash);
  if (run.state === 'verified' && moved) {
    run.state = 'working';
    run.staleReturns = (run.staleReturns ?? 0) + 1;
    saveRun(found.dir, run);
    return { status: 'stale', ...found, changed: tree.changed };
  }
  // Missing or unsealed opening data must not turn an audit into an empty audit.
  let touched = null, before = null, after = null;
  if (now?.text) {
    try {
      const raw = readFileSync(join(found.dir, 'tree-open.json'), 'utf8');
      if (sha256(raw).slice(0, 16) === run.openTree && chainOk) {
        before=JSON.parse(raw);
        after=JSON.parse(now.text);
        touched = new Set(differing(before, after));
      }
    } catch { /* retain full audit */ }
  }
  const paths = scopePaths(run.brief?.scope);
  const openingHash = steps.find(s => (s.type === 'open' || s.type === 'answer') && s.openingHash)?.openingHash;
  const changes = openingHash && openingHash === run.openTree ? touched : null;
  if (paths) {
    tree.scopeIssue = outsideScope(paths, changes);
    if (tree.scopeIssue) notes.unverified.push(['범위 밖 변경', tree.scopeIssue]);
  }
  const requested = steps.find(step => step.type === 'open')?.task ?? run.task;
  const originalIssue = taskScopeIssue(requested, changes);
  if (originalIssue && originalIssue !== tree.scopeIssue) {
    tree.scopeIssue = originalIssue;
    notes.unverified.push(['원문 범위 밖 변경', originalIssue]);
  }
  const createdInputs = newInputs(requested, before, after);
  if (createdInputs.length) {
    tree.inputIssue = true;
    notes.unverified.push(['입력 파일 신규 생성', `시작 목록에 없던 입력이 실행 중 생겼다: ${oneLine(createdInputs.join(', '), 240)}`]);
  }
  const missingItems = missingGoals(requested, run.brief, notes.did);
  if (missingItems.length) {
    tree.goalIssue = true;
    const omitted = missingItems.filter(item => !notes.unverified.some(([name]) => name === item));
    if (omitted.length) notes.unverified.push(['목표 축소 의심', `원문 항목이 목표·확인·보고에 없다: ${oneLine(omitted.join(', '), 240)}`]);
  }
  if (run.openHead) {
    const sealed = steps.find((step) => step.type === 'open')?.openTests;
    const opened = sealed ? openingTests(found.dir, sealed) : null;
    const audit = sealed && !opened ? { ok: false, reason: '열 때 남긴 tests-open.json이 없거나 바뀌었다' }
      : auditTests(found.workspace, run.openHead, touched, opened);
    if (audit.ok) tree.testAudit = audit.findings;
    // That commit could be read when the run opened. If it cannot be read now, the audit did not
    // run, and a check that did not run is not a check that found nothing.
    else tree.testAuditError = oneLine(audit.reason, 160);
  }
  const hard = run.classification.shape === 'hard';
  const contract = steps.find((step) => step.type === 'doc-contract');
  const { symbols: missing, missing: omissions, stale } = auditDocs(found, touched, before, after, hard, contract, !researchRun(run));
  const absent = omissions.map((item) => item.label);
  if (contract?.incomplete) absent.push('명세 원본을 전부 읽지 못해 목록이 불완전하다');
  if (absent.length && !run.coverageReturned) {
    run.coverageReturned = true;
    saveRun(found.dir, run);
    return { status: 'doc-coverage', ...found, absent };
  }
  tree.missingDocFacts = absent.length > 0;
  for (const label of absent.slice(0, 20)) notes.unverified.push(['문서 필수 항목', label]);
  if (absent.length > 20) notes.unverified.push(['문서 필수 항목', `…외 ${absent.length - 20}개`]);
  if (missing.length > 0 && (run.docReturns ?? 0) < 1) {
    run.docReturns = 1;
    saveRun(found.dir, run);
    return { status: 'doc-symbols', ...found, missing };
  }
  tree.unsupportedDocSymbols = hard && missing.length > 0;
  for (const item of missing.slice(0, 10)) {
    notes.unverified.push(['문서 식별자', `${item.file}:${item.line} \`${item.span}\` 코드에서 못 찾음`]);
  }
  if (missing.length > 10) {
    notes.unverified.push(['문서 식별자', `…외 ${missing.length - 10}개`]);
  }
  // These audits used to run after the verdict was settled, so a run with any of their findings
  // still closed as 확인됨. What they find that cannot stand goes back to the worker once; left
  // in, it is part of the verdict.
  const stubs = auditStubs(found.workspace, run.rollback?.hash ?? run.openHead, touched, run.task);
  const structure = changedDocStructure(found.workspace, run.openHead, touched);
  const head = gitHead(found.workspace);
  const outputs = new Map();
  const logs = checkLogs(found.dir, steps, outputs);
  const { faults, inspection } = closingFaults(found, steps, notes.did ?? [], { stubs, structure, head, touched, outputs });
  for (const fault of stale) faults.push(fault);
  if (faults.length && (run.gateReturns ?? 0) < 1) {
    run.gateReturns = 1;
    // One return covers both: the same report is not sent back again for its completion claims.
    run.claimReturns = Math.max(run.claimReturns ?? 0, 1);
    saveRun(found.dir, run);
    return { status: 'gate', ...found, findings: faults };
  }
  tree.closingFaults = faults.concat(referenceFaults(ctx.home, hostId, found, notes, before, after));
  if (run.state === 'verified' && run.brief && chainOk && !openHolds(steps).length
      && !recordProblems(run,steps).length && (run.autoFeatures?.V || run.autoFeatures?.Y || run.autoFeatures?.Z)) {
    tree.featurePending = auditEvidence(ctx,found,run.brief,ctx.config.lz,{steps,treeHash:tree.hash}).pending;
  }
  const outcome = computeOutcome(run, steps, chainOk, tree);
  const claims = (notes.did ?? []).flatMap(reportLines).flatMap(findClaims);
  if (outcome.verdict !== 'verified' && claims.length > 0 && (run.claimReturns ?? 0) < 1) {
    run.claimReturns = (run.claimReturns ?? 0) + 1;
    saveRun(found.dir, run);
    return { status: 'unbacked', ...found, claims, word: outcome.word };
  }
  // Critical hits are in the verdict already (closingFaults); the rest is listed for the reader.
  for (const hit of stubs) {
    if (hit.severity !== 'critical') notes.unverified.push([stubLabels[hit.kind], `${hit.file}: ${hit.line}`]);
  }
  const gap = touched && run.brief?.done?.length && !run.classification.protected?.is ? impactGap(found.workspace, run.brief.done, [...touched]) : null;
  if (gap) notes.unverified.push(['영향 시험', `완료 확인에 없는 시험 ${gapLine(gap)}`]);
  if (run.plan?.required && !run.plan.approvedAt) {
    notes.unverified.push(['계획 승인', `승인 없이 닫았다${touched?.size ? `. 그 사이 파일 ${touched.size}개가 바뀌었다` : ''}`]);
  } else if (run.plan?.by === 'headless default') {
    notes.unverified.push(['계획 승인', '사람이 없어 기본 진행으로 기록했다 (LAZYEL_HEADLESS=1)']);
  }
  if (touched) tree.changedFiles = touched.size;
  const element = parseModel(run.model, ctx.config.elements).element;
  notes.bypassFlags = runFlags(ctx.home, run, steps);
  const autoChecks = reportChecks(ctx, run, steps, tree, changes);
  if (autoChecks.length) tree.autoChecks = autoChecks;
  const report = buildReport(run, steps, notes, chainOk, tree, {
    element,
    workspace: found.workspace,
    logs,
    inspection,
    sourceFor: sourceFigureIndex(found.dir),
    head,
    structure,
  });
  run.reportExtra = redactRecord(notes).record;
  const c = run.classification;
  const used = estimatePool({
    workers: run.workersNow,
    stages: 1 + Number(steps.some((step) => step.type === 'independent')) + run.escalations,
    size: c.size,
    element: element ?? c.seat.element,
    quota: ctx.config.quota,
  });
  appendLedger(ctx.home, { ts: iso(ctx), id: run.id, low: used.low, high: used.high, assumed: true });
  // These fields depend on the closing tree and cannot be reconstructed from checks alone.
  const { unverified, decisions, todo, review } = report.json;
  appendStep(ctx, found, { type: 'report', outcome: report.outcome.verdict, word: report.outcome.word, review, unverified, decisions, todo,
    ...(tree.autoChecks && { autoChecks: report.json.autoChecks }),
    reportSha256: sha256(report.text).slice(0, 16), ...(owner ? {ownerTree:tree.hash} : {}) });
  closeRun(ctx, found, report.outcome.verdict, report.text);
  return { status: 'reported', ...found, report };
}

function rollbackProtected(ctx) {
  return [...ctx.config.routing.protected.paths, ...ctx.registry.addons.flatMap(a => a.protected.paths)];
}

export function approveOwner(ctx, command) {
  const found = requireOpen(ctx, ['verified']);
  const approval = ctx.session?.ownerApproval;
  if (!ctx.session?.conversationId || approval?.workspace !== ctx.workspace || approval.command !== command)
    throw new UsageError('사용자가 호스트에서 status에 표시한 /lz 명령을 직접 입력해야 한다', 3);
  const {steps, chainOk} = readSteps(found, ctx.home);
  const proof = ownerProof(found.run, steps, receiptTree(ctx.workspace, found.run, steps, snapshot(ctx,'owner'))?.hash, chainOk);
  if (proof?.command !== command) throw new UsageError('사용자 확인 대상이 달라졌다. lazyel status로 다시 확인한다', 3);
  appendStep(ctx,found,{type:'owner-approval', token:proof.token, conversationId:ctx.session.conversationId});
  saveRun(found.dir,found.run);
  return '현재 제출물의 사용자 확인을 기록했다. 다음: lazyel report';
}

export function rollbackRun(ctx, requested, { yes, undo, to }) {
  if (to !== undefined && (undo || !/^s[1-9]\d*$/.test(to))) throw new UsageError('rollback: --to <단계 ID>, --undo와 함께 쓸 수 없다');
  const current = findOpen(ctx);
  const id = requested ?? current?.run.id ?? listRuns(ctx.workspace).at(-1)?.run.id;
  if (!/^\d{8}-\d{6}-[a-f0-9]{4}$/.test(id ?? '')) throw new UsageError('rollback: 실행 ID가 필요하다');
  if (current && (current.workspace !== ctx.workspace || current.run.id !== id)) throw new UsageError('rollback: 다른 실행이 열려 있다');
  const found = loadRun(ctx.workspace, id);
  const ledger=found && readSteps(found,ctx.home);
  if (!ledger?.chainOk || found.run.id !== id) throw new UsageError('rollback: 원장을 확인할 수 없다');
  const { run, dir } = found;
  const protectedNames = rollbackProtected(ctx);
  const stage = to && ledger.steps.find(s=>s.type==='checkpoint' && s.check===to);
  if (to && (!stage?.point || !ledger.steps.some(s=>s.id===to && s.type==='check' && s.verdict==='verified' && s.fingerprint===stage.fingerprint))) throw new UsageError('rollback: 보관된 초록 단계가 아니다');
  const plan = planRollback(ctx.workspace,run,stage ? stage.point : undo ? run.rollbackUndo : run.rollback,protectedNames);
  const command = `rollback ${id}${to ? ` --to ${to}` : undo ? ' --undo' : ''} --yes`;
  const gone = stagedAndGone(ctx.workspace);
  if (gone.length && plan.files.length) throw new UsageError(`rollback: git add로 올린 뒤 지운 새 파일이 있어 지금 상태를 보관할 수 없다: ${gone.slice(0, 5).map(f => JSON.stringify(f)).join(', ')}. 인덱스에서 빼고(git rm --cached -- <파일>) 다시 미리보기한다`);
  if (!yes) {
    run.rollbackPreview = plan.token;
    saveRun(dir, run);
    return [`되돌릴 추적 파일 ${plan.files.length}개:`, ...plan.files.map(f => '  ' + JSON.stringify(f)),
      `미추적 파일 ${plan.untracked.length}개 (삭제하지 않음):`, ...plan.untracked.map(f => '  ' + JSON.stringify(f)),
      plan.collision ? `충돌: ${JSON.stringify(plan.collision)} — 적용하지 않는다\n${collisionText(plan.collision)}` : `사람 확인 필요: 목록을 확인한 사람이 /lz ${command} 입력`].join('\n');
  }
  const approval = ctx.session?.rollbackApproval;
  if (!approval || approval.workspace !== ctx.workspace || approval.command !== command || !ctx.session.conversationId)
    throw new UsageError('rollback: 사람 확인 필요. 목록을 본 사람이 호스트에서 표시된 /lz rollback 명령을 직접 입력한다', 3);
  if (plan.token !== run.rollbackPreview) throw new UsageError('rollback: 먼저 최신 파일 목록을 확인한다 (다시 미리보기)');
  if (plan.collision) throw new UsageError(`rollback: ${collisionText(plan.collision)}`);
  if (!plan.files.length) return '되돌릴 추적 파일 없음';
  const backup = captureCheckpoint(ctx.workspace, id, run.openHead, protectedNames, plan.files);
  if (!backup) throw new UsageError('rollback: 현재 상태 백업 실패. 적용하지 않았다');
  // A partial restore must leave both the requested undo target and the
  // pre-attempt checkpoint reachable. Consume the preview before touching Git.
  run.rollbackBackup = backup;
  delete run.rollbackPreview;
  saveRun(dir, run);
  try { applyRollback(ctx.workspace, plan); }
  catch (error) {
    throw new UsageError(`${error.message}. 적용 직전 백업 ${backup.hash}. 파일 목록을 다시 미리보기한다`);
  }
  run.rollbackUndo = backup;
  delete run.rollbackBackup;
  saveRun(dir, run);
  return `추적 파일 ${plan.files.length}개 복원. 직전 상태 ${backup.hash}; 되돌림 미리보기: lazyel rollback ${id} --undo`;
}

export function cancelRun(ctx, reason = '사용자 요청') {
  const found = requireOpen(ctx);
  const { run } = found;
  run.outcome = 'cancelled';
  appendStep(ctx, found, { type: 'cancel', reason: oneLine(reason, 200) });
  const { steps, chainOk } = readSteps(found, ctx.home);
  run.reportExtra = { bypassFlags: runFlags(ctx.home, run, steps) };
  const report = buildReport(run, steps, run.reportExtra, chainOk, undefined, { workspace: found.workspace });
  closeRun(ctx, found, 'cancelled', report.text);
  return { status: 'cancelled', ...found, report };
}

// How a closed run ended, from the chained closing step: run.json is a plain file. A run refused at
// the start, and a record older than the closing step, have only what run.json says.
export function closedOutcome(run, steps) {
  const closing = steps.findLast(step => step.type === 'report' || step.type === 'cancel');
  return (closing?.type === 'cancel' ? 'cancelled' : closing?.outcome) ?? run.outcome;
}

// The word it closed with: a document comparison names its file (computeOutcome), which the outcome does not.
export function closedWord(run, steps) {
  const outcome = closedOutcome(run, steps);
  const closing = steps.findLast(step => step.type === 'report' || step.type === 'cancel');
  if (outcome === 'verified' && closing?.word) return closing.word;
  return VERDICT_WORD[outcome] ?? (outcome === 'cancelled' ? '취소' : VERDICT_WORD.inconclusive);
}

// A closed run is read back as it closed. A stored copy (run.json, report.md) that disagrees with
// the chained record is said, not shown as is.
export function readReport(workspace, id) {
  const ws = canonical(workspace);
  const found = loadRun(ws, id);
  if (!found) throw new UsageError(`실행을 찾지 못했다: ${id}`);
  const { run } = found;
  if (run.state !== 'closed') throw new UsageError(`아직 닫히지 않은 실행이다 (${run.state}): ${id}. 열린 실행은 lazyel status로 보고 lazyel report로 닫는다`);
  const { steps, chainOk } = readSteps(found);
  const report = buildReport(run, steps, run.reportExtra ?? {}, chainOk, undefined, { workspace: ws });
  const file = join(found.dir, 'report.md');
  const text = existsSync(file) ? readFileSync(file, 'utf8') : report.text;
  const closing = steps.findLast(step => step.type === 'report');
  const outcome = closedOutcome(run, steps);
  report.json.outcome = outcome;
  report.json.word = closedWord(run, steps);
  if (closing?.unverified && chainOk && !recordProblems(run, steps).length) {
    const { unverified, decisions, todo, review } = report.json.steps.findLast(step => step.type === 'report');
    Object.assign(report.json, { unverified: [...unverified], decisions, todo, review });
  }
  const problems = [];
  if (outcome !== run.outcome) problems.push('run.json의 결과가 닫을 때의 기록과 다르다');
  // Releasing a hold after the close adds its own line at the end (resolveStep).
  if (closing?.reportSha256 && sha256(text.replace(/(?:^추가 \d{4}-[^\n]*\n)+(?![\s\S])/m, '')).slice(0, 16) !== closing.reportSha256) problems.push('report.md가 닫은 뒤에 바뀌었다');
  report.json.unverified.push(...problems.map(reason => ({ name: '실행 기록', reason })));
  if (!chainOk) problems.push('steps.jsonl이 기록 도구 밖에서 바뀌었다');
  const warning = problems.length ? `주의: 저장된 보고가 실행 원장과 맞지 않는다 (${problems.join('; ')}). 원장의 결과: ${report.json.word}\n` : '';
  return { ...found, report, text: warning + text };
}

// What an open run still owes: method stages with no receipt, and done checks that have not passed.
// The Stop hook names them, the way LAZYANTIGRAVITY's continuation read a plan's open checkboxes.
export function leftOf(found) {
  const { steps } = readSteps(found);
  const checks = latestChecks(found.run, steps);
  return {
    stages: stageProgress(found.run, steps)?.missing ?? [],
    checks: checks.filter((check) => check?.verdict !== 'verified').length,
    of: checks.length,
  };
}

// A standalone CLI has no host identity; only reuse a SessionStart observation for this run.
// Count from the last recorded action. Looking at status/doctor leaves that clock alone.
export function interruptionNotice(found, home, conversationId, now = Date.now(), steps = null) {
  const live = typeof conversationId === 'string' && !!conversationId.trim();
  const mismatch = live ? differentConversation(found.run, conversationId)
    : readPointer(join(home, SEEN_FILE))?.SessionStart?.interruptedRun === found.run.id;
  if (!mismatch) return null;
  const last = Date.parse((steps ?? readSteps(found).steps).at(-1)?.ts ?? found.run.openedAt);
  const idle = Number.isFinite(last) ? `${Math.max(0, Math.floor((now - last) / 60000))}분 무활동` : '무활동 시간 모름';
  return `오래 열린 실행 (${live ? '현재 세션' : '마지막 SessionStart'}: 세션 ID 다름·${idle}, 실행 기록 기준)`;
}

// What a session needs to pick a run back up after a compaction or in a new conversation: the
// brief, the last result of each done check, and whether the workspace has moved since.
export function status(ctx) {
  const found = findOpen(ctx);
  if (!found) return { open: null };
  const { steps, chainOk } = readSteps(found, ctx.home);
  const here = found.workspace === ctx.workspace;
  const checks = latestChecks(found.run, steps);
  const ran = checks.filter(Boolean);
  const tree = here && ran.length ? receiptTree(ctx.workspace, found.run, steps, snapshot(ctx, 'status')) : null;
  const proof = ownerProof(found.run, steps, tree?.hash, chainOk);
  const criteria = proof?.criteria ?? steps.find(s => s.type === 'open')?.ownerChecks;
  return {
    open: {
      id: found.run.id,
      state: found.run.state,
      task: found.run.task,
      workspace: found.workspace,
      here,
      notice: interruptionNotice(found, ctx.home, ctx.session?.conversationId, ctx.now(), steps),
      ask: found.run.state === 'awaiting_answer' ? found.run.ask.text : null,
      brief: found.run.brief ? { goal: found.run.brief.goal, done: found.run.brief.done.map((item) => item.cmd), scope: found.run.brief.scope } : null,
      ...(criteria?.length ? {ownerChecks:criteria} : {}),
      checks: checks.map((check, index) => (check ? { index, cmd: check.cmd, word: check.word, exit: check.exit ?? null, at: check.ts } : { index, cmd: found.run.brief.done[index].cmd, word: null })),
      moved: tree?.hash ? ran.some((check) => check.fingerprint && check.fingerprint !== tree.hash) : null,
      holds: openHolds(steps).map((step) => ({ id: step.id, name: step.name })),
      next: found.run.state === 'held' && openHolds(steps).some(s => s.kind === 'policy') ? policyNext : proof?.next ?? NEXT[found.run.state],
      chainOk,
    },
  };
}
