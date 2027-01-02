// PreInvocation needs only the request list, even for a project with saved pictures.
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { person, requestText, stateOf, turnKey } from './assist.mjs';
import { within } from './contained.mjs';
import { redactProse } from './guards/redact.mjs';
import { sessionDigest } from './hook-observation.mjs';
import { onlyUndoOrNote } from './lz-conversation.mjs';
import { alive, canonical, oneLine, readJson, sha256, takeOverLock, writeAtomic } from './util.mjs';

const GIB = 1024 ** 3, MIB = 1024 ** 2;
// `big`: a hook reads no changed file larger than this; the reader in the background does. `spare`: what going back
// leaves free on the disk.
export const LIMITS = { files: 100_000, bytes: 2 * GIB, free: GIB, shots: 100, days: 7, store: 4 * GIB, all: 10 * GIB, big: 32 * MIB, spare: 64 * MIB };

export const undoDir = (home) => join(home, 'undo');
export const storeOf = (home, roots) => join(undoDir(home), sha256(JSON.stringify(roots)).slice(0, 32));

// The folders a sandboxed command can write to, or the reason why there is no safe place for the pictures of them.
export function rootsOf(input) {
  const given = [...(Array.isArray(input.workspacePaths) ? input.workspacePaths : []), input.cwd].filter((path) => typeof path === 'string' && path);
  // One that is not there holds nothing to lose.
  const all = [...new Set(given.map(canonical))].filter((root) => existsSync(root)).sort();
  return all.filter((root) => !all.some((other) => other !== root && within(other, root)));
}

export const pictureMode = (mode = 'off') => mode !== 'auto' ? mode : ['darwin', 'win32'].includes(process.platform) ? 'checked' : 'off';

// Keep the first ID even if the picture expires. A later command must never become the start of the request.
const requestsFile = (store) => join(store, 'requests.json');
function saved(store) {
  try {
    const rows = readJson(requestsFile(store));
    return Array.isArray(rows) ? rows : [];
  } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}
const recent = (rows, now, limits) => rows.filter((row) => Number.isFinite(row?.at) && row.at >= now - limits.days * 86400000).slice(-limits.shots);
export function requestsOf(store) {
  try { return recent(saved(store), Date.now(), LIMITS); } catch { return []; }
}

// Two windows can start at once. Lock only the short read-modify-write, never the file comparison.
export function changeRequests(store, change, now = Date.now(), limits = LIMITS) {
  const file = requestsFile(store), lock = file + '.lock';
  for (const until = performance.now() + 100; ; ) {
    try { writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 }); break; } catch (error) {
      if (error.code !== 'EEXIST' || performance.now() >= until) return;
      let held;
      try { held = readFileSync(lock, 'utf8'); } catch { continue; }
      const stale = held ? !alive(Number(held)) : now - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? now) > 10000;
      if (stale) takeOverLock(lock, held);
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
  try {
    const all = saved(store), rows = recent(all, now, limits);
    if (change(rows) || rows.length !== all.length) writeAtomic(file, JSON.stringify(rows.slice(-limits.shots)));
  } finally { rmSync(lock, { force: true }); }
}

export function clearRequests(store, now, limits) {
  try {
    if (existsSync(requestsFile(store))) changeRequests(store, () => false, now, limits);
  } catch { /* retry on the next clearing */ }
}

export function recordRequest(input, home, { start = false, shot, roots, mode } = {}) {
  try {
    const { conversationId, rootConversationId, lastUserInput: text } = input;
    const session = sessionDigest(rootConversationId || conversationId);
    const owner = person(input);
    if (!session || (!owner && !shot)) return;
    if (owner && (typeof text !== 'string' || !text.trim() || onlyUndoOrNote(text))) return;
    roots ??= rootsOf(input);
    if (!roots.length) return;
    const store = storeOf(home, roots);
    if (!shot && !existsSync(join(store, 'roots.json'))) return;
    const key = owner && turnKey(input);
    if (!start && !shot) {
      const last = requestsOf(store).findLast((one) => one.session === session);
      if (last?.key === key && !last.ended) return;
    }
    changeRequests(store, (rows) => {
      let row = rows.findLast((one) => one.session === session);
      if (owner) {
        if (start || row?.key !== key || row.ended) {
          const state = !start && !row?.ended && stateOf(home, conversationId);
          const at = state?.key === key ? state.at ?? Date.now() : Date.now();
          const title = !shot && pictureMode(mode) === 'off' ? '사본 기능 꺼짐'
            : oneLine(redactProse(requestText(input))).match(/^.{0,40}/u)[0];
          row = { at, session, key, title };
          rows.push(row);
        } else if (!shot || row.first) return;
      } else if (!row || row.first || row.ended) return;
      if (shot) row.first = shot.id;
      return true;
    });
  } catch { /* Request labels never decide whether a tool can run. */ }
}
