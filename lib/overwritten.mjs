// Files a copy or a move would write over and nothing could bring back. Narrower than a delete: writing over
// a file is everyday work, so anything that may be a result, a backup or this conversation's own doing is
// passed over, and so is what could not be settled in time. Read-only.

import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { BUDGET_MS, UNSURE, madeAgain, realPath, unsaved } from './unsaved.mjs';

const BACKUP = /(?:\.(?:bak|backup|orig|old|save|prev|copy)\d*|~)$/i;
const SAME_MAX = 8 * 1024 * 1024;

const statOf = (path) => { try { return lstatSync(path); } catch { return null; } };
// Whether two files hold the same; two of one size too large to read are taken to.
function alike(a, b) {
  const size = statOf(a)?.size;
  if (size === undefined || size !== statOf(b)?.size) return false;
  try { return size > SAME_MAX || readFileSync(a).equals(readFileSync(b)); } catch { return false; }
}

// `targets`: `{ path, by, newer }` of overwrites.mjs. The rest is as for `unsaved`.
export function overwritten(targets, { workspace, since = Infinity, budget = BUDGET_MS, ...rest }) {
  // Without the start of the conversation nobody can say whose file it is.
  if (since === Infinity) return null;
  const until = Date.now() + budget, late = () => Date.now() > until, top = realPath(workspace);
  // A file as it was before the conversation: not made, changed, moved or put back in it.
  const old = (path) => { const stat = statOf(path); return Boolean(stat?.isFile() && stat.size && Math.max(stat.birthtimeMs, stat.mtimeMs, stat.ctimeMs) < since); };
  const saved = (path) => {
    let names = [];
    try { names = readdirSync(dirname(path)); } catch { /* not readable: no copy to see */ }
    return names.some((name) => late() || name !== basename(path) && name.startsWith(basename(path)) && alike(join(dirname(path), name), path));
  };
  const lost = [];
  for (const { path, by, newer } of targets) {
    const pairs = statOf(path)?.isDirectory() ? by.map((from) => [join(path, basename(from)), from]) : by.length > 1 ? [] : [[path, by[0]]];
    for (const [to, from] of pairs) {
      if (late()) return null;
      if (newer && from !== undefined && !(statOf(from)?.mtimeMs > statOf(to)?.mtimeMs)) continue;
      if (!old(to) || BACKUP.test(to) || saved(to)) continue;
      if (from !== undefined && (!old(from) || madeAgain(realPath(from), top) || alike(from, to))) continue;
      lost.push({ path: to, pattern: null, recursive: false });
    }
  }
  const found = lost.length ? unsaved(lost, { workspace, since, budget: until - Date.now(), ...rest, ignored: false }) : null;
  return found?.why === UNSURE ? null : found;
}
