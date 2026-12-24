// Files a delete inside the workspace would lose for good: not in Git, or changed since the index took
// them, or original material in a folder Git does not keep. What a tool makes again (`dist`, caches)
// and what appeared during this conversation is not among them. Read-only; for the delete guard.

import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { gitExecutable } from './win-acl.mjs';

const GIT = gitExecutable();

const MADE_AGAIN = /^(?:node_modules|bower_components|dist|build|out|output|target|coverage|tmp|temp|\.?cache|__pycache__|\.?venv|\.next|\.nuxt|\.turbo|\.parcel-cache|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.tox|\.gradle|\.nyc_output|DerivedData)$|(?:cache|\.egg-info)$|\.(?:log|tmp|temp|pyc|pyo|o|obj|class|tsbuildinfo|swp)$|^(?:\.DS_Store|Thumbs\.db)$/i;
// Kept out of Git on purpose and still nowhere else.
const KEPT_OUT = /^\.env(?!.*(?:example|sample|template))|\.(?:pem|key|p12|pfx)$/i;
const ENTRIES_MAX = 5000;

const statOf = (path) => { try { return lstatSync(path); } catch { return null; } };
const madeAgain = (path, workspace) => relative(workspace, path).split(sep).some((part) => MADE_AGAIN.test(part));

// Neither command reads a file's content, so no filter the repository defines is run.
function git(cwd, args) {
  const run = spawnSync(GIT, ['--no-optional-locks', '--no-replace-objects', '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', ...args], {
    cwd, env: { PATH: process.env.PATH, HOME: process.env.HOME, SystemRoot: process.env.SystemRoot, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
    encoding: 'utf8', timeout: 2000, maxBuffer: 4 * 1024 * 1024, windowsHide: true,
  });
  return run.status === 0 ? run.stdout.split('\0').filter(Boolean) : null;
}

function filesUnder(path, workspace, wanted) {
  const stack = [path];
  for (let seen = 0; stack.length && seen < ENTRIES_MAX; seen += 1) {
    const at = stack.pop(), stat = statOf(at);
    if (!stat || madeAgain(at, workspace)) continue;
    if (!stat.isDirectory()) { if (wanted(stat)) return at; continue; }
    try { for (const name of readdirSync(at)) stack.push(join(at, name)); } catch { /* not readable: rm cannot either */ }
  }
  return null;
}

const named = (dir, pattern) => {
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.')}$`, 'u');
  // The shell's `*` leaves dot files out.
  try { return readdirSync(dir).filter((name) => (pattern.startsWith('.') || !name.startsWith('.')) && re.test(name)).map((name) => join(dir, name)); } catch { return []; }
};

// `targets`: `{ path, pattern, recursive }` of the delete. `since`: when the conversation began, in ms.
// Returns `{ path, why }` of the first such file, or null.
export function unsaved(targets, { workspace, since = Infinity }) {
  const old = (stat) => !(stat.birthtimeMs > since);
  for (const { path, pattern, recursive } of targets) {
    let places;
    try { places = pattern ? named(path, pattern) : [path]; } catch { continue; }
    for (const place of places.slice(0, 200)) {
      const stat = statOf(place);
      // A link is not what it points at.
      if (!stat || stat.isSymbolicLink() || madeAgain(place, workspace) || (stat.isDirectory() && !recursive)) continue;
      const cwd = stat.isDirectory() ? place : dirname(place), spec = stat.isDirectory() ? '.' : basename(place);
      const loose = git(cwd, ['ls-files', '-z', '-o', ...(KEPT_OUT.test(basename(place)) ? [] : ['--exclude-standard']), '--', spec]);
      if (loose === null) {
        const file = filesUnder(place, workspace, old);
        if (file) return { path: file, why: 'Git에 없는 파일' };
        continue;
      }
      for (const name of loose) {
        const file = filesUnder(join(cwd, name), workspace, old);
        if (file) return { path: file, why: 'Git에 없는 파일' };
      }
      const changed = (git(cwd, ['diff-files', '-z', '--name-only', '--relative', '--diff-filter=MT', '--', spec]) ?? []).find((name) => !madeAgain(join(cwd, name), workspace));
      if (changed) return { path: join(cwd, changed), why: '커밋하지 않은 변경' };
    }
  }
  return null;
}
