// Files a delete inside the workspace would lose for good: not in Git, or changed since the index took
// them, or original material in a folder Git does not keep, or commits only the deleted repository has.
// What a tool makes again (`dist`, caches) and what appeared during this conversation is not among them.
// Read-only; for the delete guard, which has a few seconds for everything: Git is asked once per
// repository, not once per file, and where it does not answer in time that is what a person is told.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { findFiles } from './find-files.mjs';
import { gitExecutable } from './win-acl.mjs';

const GIT = gitExecutable();
const MADE_AGAIN = /^(?:node_modules|bower_components|dist|build|target|coverage|htmlcov|test-results|playwright-report|tmp|temp|\.?cache|__pycache__|\.?venv|\.next|\.nuxt|\.svelte-kit|\.turbo|\.parcel-cache|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.tox|\.gradle|\.nyc_output|DerivedData)$|(?:cache|\.egg-info)$|\.(?:log|tmp|temp|pyc|pyo|o|obj|class|tsbuildinfo|swp)$|^(?:\.DS_Store|Thumbs\.db)$/i;
// Kept out of Git on purpose and still nowhere else.
const KEPT_OUT = /^\.env(?!.*(?:example|sample|template))|\.(?:pem|key|p12|pfx)$/i;
export const BUDGET_MS = 900;
const ENTRIES_MAX = 5000, SPECS_MAX = 100, SAME_MAX = 8 * 1024 * 1024;
const NOT_IN_GIT = 'Git에 없는 파일', CHANGED = '커밋하지 않은 변경', UNPUSHED = '다른 곳에 없는 커밋';
const LATE = '되살릴 수 있는지 제때 확인하지 못함', UNREAD = 'Git이 답하지 않아 되살릴 수 있는지 확인하지 못함';

// Whether a tool makes what is at `path`, in the workspace `top`, again.
export const madeAgain = (path, top) => relative(top, path).split(sep).some((part) => MADE_AGAIN.test(part));

const statOf = (path) => { try { return lstatSync(path); } catch { return null; } };

// `targets`: `{ path, pattern, recursive }` of the delete, or `{ path, as, words }` of a `find` (find-files.mjs). `since`: when the conversation began, in ms.
// `ignored`: whether a key or `.env` kept out of Git on purpose counts.
// Returns `{ path, why }` of the first such file, or null; `unsure` where that could not be settled.
export function unsaved(targets, { workspace, since = Infinity, platform = process.platform, budget = BUDGET_MS, ignored = true }) {
  const until = Date.now() + budget, late = () => Date.now() >= until;
  const unsure = (path) => ({ path, why: late() ? LATE : UNREAD, unsure: true });
  const old = (stat) => !(stat.birthtimeMs > since);
  const top = realPath(workspace);

  // The places named, as the disk spells them: a delete of `raw.csv` takes `Raw.csv` where the two are one
  // file, and Git knows only the second.
  const listings = new Map(), files = [], folders = [];
  const listing = (dir) => {
    if (!listings.has(dir)) {
      const names = new Map(), real = realPath(dir);
      try { for (const name of readdirSync(real)) names.set(name, name); } catch { /* nothing there */ }
      listings.set(dir, { real, names, folded: null });
    }
    return listings.get(dir);
  };
  for (const { path, pattern, recursive, as, words } of targets) {
    if (words) {
      // Half the time is for Git. A search cut short is judged by what it found. A link named is not entered;
      // `.` is where the line already is.
      const stop = Date.now() + budget / 2, start = /(?:^|[\\/])\.{1,2}$/.test(as) ? realPath(path) : join(realPath(dirname(path)), basename(path));
      const found = madeAgain(start, top) ? null : findFiles({ path: start, as, words }, { skip: (dir) => basename(dir) === '.git' || madeAgain(dir, top), late: () => Date.now() > stop });
      for (const [places, into] of [[found?.files ?? [], files], [found?.folders ?? [], folders]]) {
        if (late()) return unsure(path);
        for (const place of places) if (!madeAgain(place, top)) into.push({ place, stat: statOf(place) ?? {} });
      }
      continue;
    }
    const { real, names } = listing(pattern ? path : dirname(path));
    let picked;
    if (pattern) {
      const re = globbed(pattern, platform === 'win32');
      // The shell's `*` leaves dot files out.
      picked = re ? [...names.keys()].filter((name) => (pattern.startsWith('.') || !name.startsWith('.')) && re.test(name)) : [];
    } else {
      const name = basename(path);
      if (names.has(name)) picked = [name];
      else {
        const at = listing(dirname(path));
        at.folded ??= new Map([...names.keys()].map((n) => [n.normalize('NFC').toLowerCase(), n]));
        const other = at.folded.get(name.normalize('NFC').toLowerCase());
        // Only where the disk takes the two spellings for one.
        picked = other !== undefined && statOf(path) ? [other] : [];
      }
    }
    for (const name of picked) {
      if (late()) return unsure(path);
      const place = join(real, name), stat = statOf(place);
      // A link is not what it points at.
      if (!stat || stat.isSymbolicLink() || madeAgain(place, top)) continue;
      if (!stat.isDirectory()) files.push({ place, stat });
      else if (recursive) folders.push({ place, stat });
    }
  }
  if (!files.length && !folders.length) return null;
  const first = (files[0] ?? folders[0]).place;

  // What the folders hold: repositories of their own, and the files kept out of Git. `null`: too many to see.
  const repos = new Set(), kept = files.filter(({ place, stat }) => ignored && KEPT_OUT.test(basename(place)) && old(stat)).map(({ place }) => place);
  const walk = (start, wanted) => {
    const stack = [start];
    for (let seen = 0; stack.length; seen += 1) {
      if (seen >= ENTRIES_MAX || late()) return null;
      const at = stack.pop();
      let entries;
      try { entries = readdirSync(at, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        const place = join(at, entry.name);
        const found = wanted(entry, place, at);
        if (found) return found;
        if (entry.isDirectory() && entry.name !== '.git' && !madeAgain(place, top)) stack.push(place);
      }
    }
    return false;
  };
  for (const { place } of folders) {
    if (basename(place) !== '.git') walk(place, (entry, at, dir) => {
      if (entry.name === '.git') repos.add(dir);
      else if (KEPT_OUT.test(entry.name) && entry.isFile() && old(statOf(at) ?? {})) kept.push(at);
      return false;
    });
  }

  // Everything by the repository it is in.
  const roots = new Map();
  const rootOf = (dir) => {
    if (roots.has(dir)) return roots.get(dir);
    const up = dirname(dir);
    const found = existsSync(join(dir, '.git')) ? dir : up === dir ? null : rootOf(up);
    roots.set(dir, found);
    return found;
  };
  const groups = new Map();
  const put = (root, place, dir) => { if (!groups.has(root)) groups.set(root, []); groups.get(root).push({ place, dir }); };
  for (const { place } of files) put(rootOf(dirname(place)), place, false);
  for (const { place } of folders) put(rootOf(place), place, true);
  for (const dir of repos) put(dir, dir, true);

  const plain = groups.get(null) ?? [];
  for (const { place, dir } of plain) if (!dir && old(statOf(place) ?? {})) return { path: place, why: NOT_IN_GIT };
  groups.delete(null);
  const tracked = new Set();
  for (const [root, members] of groups) {
    const ask = asks(root, until);
    // Past a hundred names, or a command line's length, their folders are listed and picked from.
    // Git may give a name composed (`가`) that the disk holds in parts.
    const places = new Set(members.filter((m) => !m.dir).map((m) => m.place.normalize('NFC'))), dirs = new Set(members.filter((m) => m.dir).map((m) => m.place.normalize('NFC')));
    let specs = members.map((m) => m.place);
    if (specs.length > SPECS_MAX) specs = [...new Set(members.map((m) => (m.dir ? m.place : dirname(m.place))))];
    if (specs.length > SPECS_MAX) specs = [root];
    specs = specs.map((place) => relative(root, place).split(sep).join('/') || '.');
    const ours = (given) => {
      const place = given.normalize('NFC');
      if (places.has(place)) return true;
      for (let at = place; dirs.size; at = dirname(at)) {
        if (dirs.has(at)) return true;
        if (at.length <= root.length) return false;
      }
      return false;
    };

    // One look for the files Git does not have (`?`) and those it does. `--debug` adds what the index noted of
    // each. Git itself is never asked to compare one: that can run a program the repository names as a filter.
    const listed = ask('ls-files', '-z', '-t', '-o', '-c', '-s', '--debug', '--exclude-standard', '--', ...specs);
    if (listed === null) return unsure(first);
    const written = timeOf(indexOf(root)), fields = listed.split('\0');
    let k = 0, oldest = null;
    for (; fields[k]?.startsWith('? '); k += 1) {
      if (late()) return unsure(first);
      const place = join(root, fields[k].slice(2));
      // `proj/`: a repository of its own, looked at by itself.
      if (!ours(place) || repos.has(place.replace(/[\\/]$/, '')) || madeAgain(place, top)) continue;
      const stat = statOf(place);
      if (stat && old(stat)) return { path: place, why: NOT_IN_GIT };
    }
    // Files that differ from what Git has in nothing but `\r\n` for `\n`.
    const ends = [];
    for (; k + 1 < fields.length; k += 1) {
      // What stands between two names: the notes of the one before, then the next one's entry.
      const [, mode, hash, name] = /(\d{6}) ([0-9a-f]{40,64}) \d\t([^\n]*)$/.exec(fields[k]) ?? [], note = fields[k + 1];
      if (!mode) return unsure(first);
      const place = join(root, name);
      if (!ours(place)) continue;
      tracked.add(place.normalize('NFC'));
      if (!mode.startsWith('100') || madeAgain(place, top)) continue;
      if (late()) return unsure(place);
      const stat = statOf(place);
      if (!stat?.isFile()) continue;
      if (old(stat)) oldest ??= place;
      const time = /mtime: (\d+):(\d+)/.exec(note), size = /size: (\d+)/.exec(note), now = timeOf(place);
      // As Git reads its notes: a file written no earlier than the index may have changed after it was noted.
      const asNoted = time && size && Number(size[1]) === stat.size && now !== null && written !== null
        && BigInt(time[1]) === now / NS && (time[2] === '0' ? now / NS < written / NS : BigInt(time[2]) === now % NS && now < written);
      const same = asNoted ? 'bytes' : sameAs(place, stat, hash);
      if (!same) return { path: place, why: CHANGED };
      if (same === 'text') ends.push(name);
    }
    if (ends.length) {
      const kept = keptEnds(ends, ask);
      if (kept === null) return unsure(join(root, ends[0]));
      if (kept !== undefined) return { path: join(root, kept), why: CHANGED };
    }
    const only = kept.find((place) => ours(place) && !tracked.has(place.normalize('NFC')));
    if (only) return { path: only, why: NOT_IN_GIT };
    // The repository goes with the folder, or by itself: with it what only it has. One made in this conversation
    // may hold files that were there before.
    const goes = (dir) => dirs.has(dir.normalize('NFC')), history = join(root, '.git'), own = statOf(history);
    if (!own || !(old(own) || oldest)) continue;
    let lost = false;
    if (own.isDirectory() && [root, history, join(history, 'objects'), join(history, 'refs')].some(goes)) {
      // A tag fetched and a tag made here look alike. Below a plain folder both count, as all else there does.
      lost = onlyHere(asks(root, until), history, until, plain.some(({ place, dir }) => dir && root.startsWith(place + sep)));
      if (lost === false && goes(root) && oldest && neverCommitted(history, ask)) return { path: oldest, why: NOT_IN_GIT };
    } else if (own.isFile() && goes(root) && existsSync(join(dirname(indexOf(root)), 'commondir'))) {
      // A worktree: the repository stays and keeps its branches. A submodule's commits stay in `.git/modules`.
      const { heads, fetched } = looseHeads([dirname(indexOf(root))]);
      lost = heads.length > 0 && found(ask('rev-list', '--ignore-missing', '-n', '1', ...heads, '--not', '--branches', '--remotes', '--tags', ...fetched));
    }
    if (lost === null) return unsure(root);
    if (lost) return { path: root, why: UNPUSHED };
  }
  // Beside the repositories in a plain folder, and what they ignore: Git answered for none of it.
  for (const { place, dir } of plain) {
    const hit = dir && walk(place, (entry, at) => entry.isFile() && entry.name !== '.git' && !madeAgain(at, top) && !tracked.has(at.normalize('NFC')) && old(statOf(at) ?? {}) && at);
    if (hit) return { path: hit, why: NOT_IN_GIT };
    // Too many folders to see is a matter of time as well.
    if (hit === null) return { path: place, why: LATE, unsure: true };
  }
  return null;
}

const asks = (dir, until, options = []) => (...args) => run(dir, [...options, ...args], until - Date.now());
// What `rev-list -n 1` says: whether there is such a commit, or null when it did not say.
const found = (answer) => (answer === null ? null : answer.trim() !== '');

// The commits checked out on no branch in these folders of a repository, and those last fetched: a commit
// fetched by name is checked out that way too.
function looseHeads(dirs) {
  const heads = dirs.map((dir) => textOf(join(dir, 'HEAD'))).filter((head) => /^[0-9a-f]{40,64}$/.test(head));
  const fetched = dirs.flatMap((dir) => textOf(join(dir, 'FETCH_HEAD')).match(/^[0-9a-f]{40,64}/gm) ?? []);
  return { heads, fetched: fetched.slice(0, SPECS_MAX) };
}

// Whether the repository kept in `history` has commits no other has: on its branches, in its stash, checked out
// in it or in a worktree of it, or in a submodule it keeps. `ask`: Git, run for that repository. `tags`: whether
// a commit only a tag holds is one; otherwise it is taken to be fetched. null: Git did not say.
function onlyHere(ask, history, until, tags) {
  // `--glob=refs/stash` would look for `refs/stash/*`; the name itself is passed over where there is none.
  // Inside the repository that name is a file as well: `--` says that none of these is.
  const commits = found(ask('rev-list', '--ignore-missing', '-n', '1', '--branches', 'refs/stash', '--not', '--remotes', '--'));
  if (commits !== false) return commits;
  const { heads, fetched } = looseHeads([history, ...namesIn(join(history, 'worktrees'))]);
  const loose = (tags || heads.length > 0) && found(ask('rev-list', '--ignore-missing', '-n', '1', ...heads, ...(tags ? ['--tags', '--not'] : ['--not', '--tags']), '--remotes', ...fetched, '--'));
  if (loose !== false) return loose;
  // A submodule may be named with a `/` in it, and may hold more of them. The folder it was checked out in,
  // which its settings name, may be gone: it is read without one.
  const stack = namesIn(join(history, 'modules'));
  while (stack.length) {
    const dir = stack.pop();
    if (!existsSync(join(dir, 'HEAD'))) { if (statOf(dir)?.isDirectory()) stack.push(...namesIn(dir)); continue; }
    const lost = onlyHere(asks(dir, until, ['--git-dir=.', '--work-tree=.']), dir, until, tags);
    if (lost !== false) return lost;
  }
  return false;
}

// Whether a repository with files in its index has no commit at all.
function neverCommitted(history, ask) {
  const [, ref] = /^ref: (.+)/.exec(textOf(join(history, 'HEAD'))) ?? [];
  return Boolean(ref) && !existsSync(join(history, ref)) && found(ask('rev-list', '-n', '1', '--all')) !== true;
}

// When a file was last written, in ns, or null.
const NS = 1_000_000_000n;
function timeOf(path) {
  try { return lstatSync(path, { bigint: true }).mtimeNs; } catch { return null; }
}
// The index of a repository. The `.git` of a worktree or a submodule is a file that says where it is kept.
function indexOf(root) {
  const at = join(root, '.git');
  try { return join(lstatSync(at).isDirectory() ? at : resolve(root, /^gitdir: (.+)/.exec(readFileSync(at, 'utf8'))[1].trim()), 'index'); } catch { return at; }
}

const namesIn = (dir) => { try { return readdirSync(dir).map((name) => join(dir, name)); } catch { return []; } };
const textOf = (path) => { try { return readFileSync(path, 'utf8').trim(); } catch { return ''; } };

export function realPath(path) { try { return realpathSync.native(path); } catch { return path; } }

// A shell pattern for one name, or null for one this does not read.
function globbed(pattern, folded) {
  const source = pattern.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\[!/g, '[^').replace(/\*+/g, '.*').replace(/\?/g, '.');
  try { return new RegExp(`^${source}$`, folded ? 'iu' : 'u'); } catch { return null; }
}

function run(cwd, args, timeout) {
  if (timeout <= 0) return null;
  const { status, stdout } = spawnSync(GIT, ['--no-optional-locks', '--no-replace-objects', '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', ...args], {
    cwd, env: { PATH: process.env.PATH, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, SystemRoot: process.env.SystemRoot, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
    encoding: 'utf8', timeout, killSignal: 'SIGKILL', maxBuffer: 32 * 1024 * 1024, windowsHide: true,
  });
  return status === 0 ? stdout : null;
}

// How a file holds what the index has of it, though its time says otherwise: its very `bytes`, its `text`
// but for the line ends, or null.
function sameAs(path, stat, hash) {
  if (stat.size > SAME_MAX) return null;
  const is = (data) => createHash(hash.length === 64 ? 'sha256' : 'sha1').update(`blob ${data.length}\0`).update(data).digest('hex') === hash;
  try {
    const data = readFileSync(path);
    if (is(data)) return 'bytes';
    return data.includes('\r\n') && is(Buffer.from(data.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')) ? 'text' : null;
  } catch { return null; }
}

// The first of these files whose line ends Git keeps as they are, so that they are a change; undefined when it
// converts them all (`core.autocrlf`, `text` and `eol` in .gitattributes), null when it did not say.
function keptEnds(names, ask) {
  let told = '';
  for (let k = 0; k < names.length; k += SPECS_MAX) {
    const some = ask('check-attr', '-z', 'text', 'eol', '--', ...names.slice(k, k + SPECS_MAX));
    if (some === null) return null;
    told += some;
  }
  // `config` ends with 1 where nothing is set.
  const auto = /^(?:true|input|yes|on|1)$/i.test(ask('config', '--get', 'core.autocrlf')?.trim() ?? '');
  const fields = told.split('\0'), set = new Map();
  for (let k = 0; k + 2 < fields.length; k += 3) set.set(`${fields[k + 1]} ${fields[k]}`, fields[k + 2]);
  return names.find((name) => {
    const text = set.get(`text ${name}`), eol = set.get(`eol ${name}`);
    return text === 'unset' || !(['set', 'auto'].includes(text) || ['lf', 'crlf'].includes(eol) || auto);
  });
}
