// Value contract in the host's hooks. SessionStart (or, if the host never sent one, the first
// PreToolUse of the conversation) seals the selected contract while no output exists. Stop
// recomputes every registered value and asks for at most one correction per conversation.
// Ported from lean Lazyel 2.0 (hook.mjs, lib/measure.mjs). Nothing is written in the work folder;
// receipts go to a folder outside it, each file atomically and 0600.

import { randomUUID } from 'node:crypto';
import { accessSync, constants, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { bytes, lazyelHome, writeAtomic } from '../util.mjs';
import { NOT_CHECKED, check, readContract, sealable } from './check.mjs';
import { digest, json, object, outside, requireThat, snapshot } from './inputs.mjs';

export const SEALED_LINE = '라젤: 계약에 등록된 JSON 값만 원본에서 재계산합니다.';
export const OFF_LINE = `값 계약: ${NOT_CHECKED}`;
export const LINE_MAX = Math.max(bytes(SEALED_LINE), bytes(OFF_LINE));
const REASON_MAX = 1200;

// Contracts chosen with `lazyel contract use`, by work folder. The env pair the lean plugin read
// (LAZYEL_SPEC, LAZYEL_RECEIPTS) still wins when either is set.
export const contractHome = (home) => join(home, 'contract');
const selectedFile = (home) => join(contractHome(home), 'selected.json');
export const recordedReceipts = (home) => join(contractHome(home), 'receipts');
// `contract use` keeps a copy of the chosen contract here, named by its SHA-256. Seal, Stop, status
// and check read only that copy, so rewriting the original file after `use` changes nothing.
export const pinnedSpecs = (home) => join(contractHome(home), 'specs');
const pinnedPath = (home, sha) => join(pinnedSpecs(home), `${sha}.json`);
const SHA = /^[a-f0-9]{64}$/u;

// Copies the contract bytes that `readContract` just accepted into the Lazyel home. Returns the
// entry `selected.json` records: the original path (for people and for the hook's write guard) and
// the pinned SHA-256.
export function pinContract(home, spec, contract, root) {
  for (const path of [contractHome(home), pinnedSpecs(home), recordedReceipts(home)]) {
    const dir = outside(root, path, {planned:true});
    const stat = lstatSync(dir, {throwIfNoEntry:false});
    requireThat(!stat || stat.isDirectory(), '계약·확인 기록의 경로가 폴더가 아니다');
  }
  const bytes = readFileSync(spec);
  requireThat(digest(bytes) === contract.sha256, '고정하는 동안 계약 파일이 바뀌었다');
  mkdirSync(pinnedSpecs(home), { recursive: true, mode: 0o700 });
  writeAtomic(pinnedPath(home, contract.sha256), bytes);
  return { spec, sha256: contract.sha256, at: new Date().toISOString() };
}

// The pinned contract of a selection, refused when the copy is missing or not the recorded bytes.
// An environment selection (LAZYEL_SPEC) has no pin and reads the file itself.
export function readPicked(root, picked) {
  requireThat(!picked.unreadable, picked.unreadable);
  requireThat(!picked.unpinned, '계약이 고정되지 않았다: lazyel contract use로 다시 고른다');
  requireThat(isAbsolute(picked.spec ?? ''), '계약 파일은 절대 경로다');
  const contract = readContract(root, picked.spec);
  requireThat(!picked.sha256 || contract.sha256 === picked.sha256, '고정한 계약 사본이 기록과 다르다');
  return contract;
}

export function readSelections(home) {
  let data;
  try {
    data = JSON.parse(readFileSync(selectedFile(home), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, workspaces: {} };
    throw new Error(`값 계약 선택 기록을 읽지 못했다: ${selectedFile(home)}`);
  }
  if (data?.version !== 1 || !object(data.workspaces)) throw new Error(`값 계약 선택 기록 형식 오류: ${selectedFile(home)}`);
  return data;
}

export function writeSelections(home, data) {
  mkdirSync(contractHome(home), { recursive: true, mode: 0o700 });
  writeAtomic(selectedFile(home), `${JSON.stringify(data, null, 2)}\n`);
}

// The contract this work folder is held to, or null. `root` is the folder's real path.
export function selection(env, home, root) {
  if (env.LAZYEL_SPEC || env.LAZYEL_RECEIPTS) {
    return { source: 'env', spec: env.LAZYEL_SPEC ?? null, receipts: env.LAZYEL_RECEIPTS ?? null };
  }
  if (!root) return null;
  let entry;
  try {
    entry = readSelections(home).workspaces[root];
  } catch (error) {
    // Whether this folder chose a contract is not known. That is 검사 안 함, never "none chosen".
    return { source: 'recorded', original: null, receipts: recordedReceipts(home), at: null, spec: null, unreadable: error.message };
  }
  if (!entry || typeof entry.spec !== 'string') return null;
  const base = { source: 'recorded', original: entry.spec, receipts: recordedReceipts(home), at: entry.at ?? null };
  // A record without a pin (written before pinning) is not trusted: the file at that path may differ.
  if (typeof entry.sha256 !== 'string' || !SHA.test(entry.sha256)) return { ...base, spec: null, unpinned: true };
  return { ...base, spec: pinnedPath(home, entry.sha256), sha256: entry.sha256 };
}

const realRoot = (path) => {
  try {
    return isAbsolute(path ?? '') ? realpathSync.native(path) : null;
  } catch {
    return null;
  }
};

const workspaceId = (root) => {
  const { dev, ino } = lstatSync(root, { bigint: true });
  return `${dev}:${ino}`;
};

// The receipt files of one conversation in one folder. The raw conversation id is never stored.
const receiptBase = (receipts, root, conversationId) => join(receipts, digest(JSON.stringify([root, conversationId])));

// Lean `store(…, exclusive)`: the first complete seal wins; a racing second one fails.
function publishOnce(path, data) {
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(temp, `${JSON.stringify(data)}\n`, { mode: 0o600, flag: 'wx' });
  try {
    linkSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

// Reserved before a continuation is returned, so a killed process strands no lock and an already
// reserved correction is never issued twice.
function reserve(path) {
  try {
    writeFileSync(path, '', { mode: 0o600, flag: 'wx' });
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}

// The files and JSON Pointers that differ, never the recomputed values.
export function correction(receipt, used) {
  if (used || receipt.s4?.status !== '정상' || !receipt.mismatches?.length) return {};
  const list = receipt.mismatches;
  const text = (n) => `결과 값 불일치: ${JSON.stringify(list.slice(0, n))}${n < list.length ? ` 외 ${list.length - n}개` : ''}`;
  let shown = 0;
  while (shown < list.length && bytes(text(shown + 1)) <= REASON_MAX) shown++;
  return { decision: 'continue', reason: shown ? text(shown) : `결과 값 불일치: ${list.length}개 (전체 목록은 값 계약 확인 기록 참고)` };
}

function measure(phase, { root, picked }, input, takeStop) {
  const stop = phase === 'stop';
  const off = () => (phase === 'start' ? { line: OFF_LINE } : {});
  if (stop && input.terminationReason === 'NO_TOOL_CALL' && input.fullyIdle === false) return {};
  requireThat(isAbsolute(picked.receipts ?? ''), NOT_CHECKED);
  if (picked.source === 'recorded') mkdirSync(picked.receipts, { recursive: true, mode: 0o700 });
  const receipts = outside(root, picked.receipts);
  const workspace = workspaceId(root);
  const base = receiptBase(receipts, root, input.conversationId);
  // A publisher killed between link and cleanup leaves a second name on a complete seal.
  const prior = snapshot(`${base}.seal`, 4096, 2n);
  const state = prior && json(prior.bytes);
  // A later tool call only has work when nothing sealed this conversation, and tries once.
  if (phase === 'first' && (state || !reserve(`${base}.first`))) return {};
  let contract;
  if (isAbsolute(picked.spec ?? '')) {
    try {
      contract = readPicked(root, picked);
    } catch {
      // No usable contract: said once, never blocks.
    }
  }
  if (!state) {
    if (stop || !contract) return off();
    sealable(root, contract);
    publishOnce(`${base}.seal`, { workspace, seal: contract.sha256 });
    return phase === 'start' ? { line: SEALED_LINE } : {};
  }
  requireThat(state.workspace === workspace, NOT_CHECKED);
  if (state.seal !== contract?.sha256) contract = undefined;
  if (!stop) return contract ? {} : off();
  const receipt = check(root, contract, { event: input });
  const corrected = () => Boolean(lstatSync(`${base}.corrected`, { throwIfNoEntry: false }));
  const used = corrected();
  const response = correction(receipt, used);
  const allowed = Boolean(receipt.tasks) && response.decision === 'continue' && takeStop() && reserve(`${base}.corrected`);
  try {
    const store = (correctionUsed) => writeAtomic(`${base}.json`, `${JSON.stringify({ receipt, correctionUsed })}\n`);
    const sent = used || allowed;
    store(sent);
    // A sibling can publish its correction between our first read and our
    // rename. Never leave its true flag overwritten by a stale false.
    if (!sent && corrected()) store(true);
  } catch (error) {
    // A receipt that cannot be written is said, never swallowed: `contract status` recomputes anyway.
    process.stderr.write(`라젤: 값 계약 확인 기록을 쓰지 못했다 (${error.code ?? error.message}): ${base}.json\n`);
  }
  return allowed ? response : {};
}

// One hook event. Returns `{ line }` for SessionStart (a line for the session block), `{}` or a
// `continue` decision for Stop, and `{}` for PreToolUse. Without a selected contract it does nothing.
export function contractEvent(event, input, env, takeStop) {
  const phase = event === 'SessionStart' ? 'start' : event === 'Stop' ? 'stop' : 'first';
  let picked = null;
  try {
    // A subagent's turn is not the conversation the contract was sealed for.
    if (input?.rootConversationId && input.rootConversationId !== input.conversationId) return {};
    const cwd = input?.cwd || (Array.isArray(input?.workspacePaths) && input.workspacePaths.length === 1 ? input.workspacePaths[0] : '');
    const root = realRoot(cwd);
    picked = selection(env, lazyelHome(env), root);
    if (!picked) return {};
    requireThat(root && typeof input.conversationId === 'string' && input.conversationId, NOT_CHECKED);
    return measure(phase, { root, picked }, input, takeStop);
  } catch {
    return picked && phase === 'start' ? { line: OFF_LINE } : {};
  }
}

// What a folder's contract looks like right now, read only: where it comes from, whether it reads,
// whether a new conversation would seal it, and the conversations already sealed here.
export function contractStatus({ env, home, workspace }) {
  const root = realRoot(workspace);
  const picked = selection(env, home, root);
  const out = { workspace: root ?? workspace, source: picked?.source ?? null, spec: picked?.original ?? picked?.spec ?? null, receipts: picked?.receipts ?? null };
  if (picked?.sha256) Object.assign(out, { pinned: picked.spec, pinnedSha256: picked.sha256 });
  if (!picked) return { ...out, status: NOT_CHECKED, reason: '이 폴더에 고른 값 계약이 없다' };
  if (!root) return { ...out, status: NOT_CHECKED, reason: '작업 폴더를 찾지 못했다' };
  let contract;
  try {
    contract = readPicked(root, picked);
  } catch (error) {
    return { ...out, status: NOT_CHECKED, reason: error.message };
  }
  if (picked.sha256) out.originalChanged = originalDrift(picked);
  Object.assign(out, { runId: contract.data.runId, specSha256: contract.sha256, tasks: contract.data.batch.map((entry) => entry.dir) });
  try {
    requireThat(isAbsolute(picked.receipts ?? ''), '확인 기록 폴더는 절대 경로다');
    // Only recorded selections create their receipts directory at SessionStart. Keep status read-only.
    const pending = picked.source === 'recorded' && !lstatSync(picked.receipts, { throwIfNoEntry: false });
    const dir = outside(root, pending ? contractHome(home) : picked.receipts);
    requireThat(lstatSync(dir).isDirectory(), '폴더가 아니다');
    accessSync(dir, constants.W_OK | constants.X_OK);
  } catch (error) {
    out.receiptsWarning = `확인 기록 폴더에 쓸 수 없다 (${error.code ?? error.message}): Stop의 확인 기록이 남지 않는다`;
  }
  try {
    requireThat(!out.receiptsWarning, '확인 기록 폴더를 확인하세요');
    sealable(root, contract);
    Object.assign(out, { sealReady: true, seal: '새 대화에서 봉인된다' });
  } catch (error) {
    Object.assign(out, { sealReady: false, seal: `새 대화에서 봉인되지 않는다: ${error.message}` });
  }
  out.sealed = isAbsolute(picked.receipts ?? '') ? sealedHere(picked.receipts, root, contract) : [];
  return { ...out, status: 'ready' };
}

// Whether the file `contract use` was given still holds the pinned bytes. Only said, never used.
function originalDrift(picked) {
  let bytes;
  try {
    bytes = readFileSync(picked.original);
  } catch {
    return '계약 원본 파일이 없다 (고정한 사본으로 검사한다)';
  }
  return digest(bytes) === picked.sha256 ? null : `계약이 use 이후 바뀜: 원본 sha256 ${digest(bytes).slice(0, 12)}…, 검사는 고정한 사본으로 한다`;
}

// Today's verdict and digests, computed once for every receipt of the current contract.
function recompute(root, contract) {
  const now = check(root, contract);
  const outputs = Object.fromEntries((now.tasks ?? []).map((t) => [t.dir, t.digests?.outputs ?? null]));
  return { status: now.status, outputs };
}

// A stored verdict is shown only when the outputs it judged are byte-for-byte today's outputs and
// today's recomputation agrees; otherwise the entry says 바뀜 (changed after the receipt).
function verdict(kept, sealSha, contract, today) {
  const stored = kept?.receipt?.status ?? null;
  if (!stored) return { status: null, stored };
  if (sealSha !== contract.sha256 || !Array.isArray(kept.receipt.tasks)) return { status: NOT_CHECKED, stored, note: '확인 기록을 지금 계약으로 다시 계산할 수 없다' };
  const then = Object.fromEntries(kept.receipt.tasks.map((t) => [t.dir, t.digests?.outputs ?? null]));
  const same = Object.keys(today.outputs).length === Object.keys(then).length
    && Object.entries(today.outputs).every(([dir, now]) => JSON.stringify(now) === JSON.stringify(then[dir] ?? null) && now !== null);
  if (!same) return { status: '바뀜', stored, note: '산출물이 확인 기록 뒤에 바뀜' };
  if (today.status !== stored) return { status: '바뀜', stored, note: `지금 재계산은 ${today.status}` };
  return { status: stored, stored };
}

function sealedHere(receipts, root, contract) {
  let dir;
  let names;
  try {
    dir = outside(root, receipts);
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const workspace = workspaceId(root);
  const found = [];
  let today;
  for (const name of names.filter((file) => /^[a-f0-9]{64}\.seal$/u.test(file))) {
    const base = join(dir, name.slice(0, -'.seal'.length));
    let seal;
    try {
      seal = json(snapshot(`${base}.seal`, 4096, 2n).bytes);
      if (seal.workspace !== workspace) continue;
    } catch {
      // Without a readable seal the conversation cannot be tied to this workspace.
      continue;
    }
    // Only an absent file means that Stop has not run. None of the auxiliary
    // files can invalidate a seal we have already tied to this workspace.
    let kept, result, at = null, correctionUsed = false;
    try {
      at = lstatSync(`${base}.json`, { throwIfNoEntry: false })?.mtime.toISOString() ?? null;
      correctionUsed = Boolean(lstatSync(`${base}.corrected`, { throwIfNoEntry: false }));
      const last = snapshot(`${base}.json`, 32 * 1024 ** 2);
      if (last) {
        kept = json(last.bytes);
        requireThat(typeof kept?.receipt?.status === 'string' && kept.receipt.status, 'Stop 확인 기록 형식 오류');
      }
      correctionUsed = kept?.correctionUsed ?? correctionUsed;
      if (kept && !today) today = recompute(root, contract);
      result = verdict(kept, seal.seal, contract, today);
    } catch {
      result = { status: NOT_CHECKED, stored: null, note: 'Stop 확인 기록을 읽지 못했다' };
    }
    found.push({ seal: seal.seal, at, ...result, correctionUsed });
  }
  return found.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
}
