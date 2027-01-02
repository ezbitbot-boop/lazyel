// A picture of the project folder before a command nobody could read to the end, and the way back to it.
// Every file is kept whole under the Lazyel home, by its SHA-256, and every folder as a list of what is in it: a
// second picture stores only what changed. Nothing in the project is written to, and Git is only asked what it
// ignores: index, HEAD, stash and refs are files of the picture like any other.
// What is not in a picture: folders a tool makes again and Git does not hold (`node_modules`, a large `dist` beside its
// build file), extended attributes, owners and times. Taking one is strict: what cannot be kept is an error (`CannotKeep`), and the hook then
// asks as before. Going back is not: whatever the folder looks like now, what the picture holds comes back, and what
// cannot be kept of the present is named before a person says yes.
//
// A folder is kept as rows `[name, type, mode, ref, …]`: `f` a file (ref: its hash; then, for one of several names of
// the same file in the project, the first of those names), `l` a link (where to), `d` a folder (the hash of its rows),
// `x` something that is there and is not kept (what it looked like; then why).
import { constants, copyFileSync, chmodSync, closeSync, existsSync, fchmodSync, fstatSync, ftruncateSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, statfsSync, symlinkSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, dirname, join, parse, relative, resolve, sep } from 'node:path';
import { redactSecrets } from './guards/redact.mjs';
import { person, turnKey } from './assist.mjs';
import { LIMITS, changeRequests, clearRequests, recordRequest, requestsOf, rootsOf, storeOf, undoDir } from './undo-requests.mjs';
import { onlyUndoOrNote } from './lz-conversation.mjs';
import { sessionDigest } from './hook-observation.mjs';
import { canonical, findOpen, runGit } from './run.mjs';
import { temporary, within } from './contained.mjs';
import { mendWaiting } from './mask/waiting.mjs';
import { ROOT, UsageError, alive, oneLine, readJson, sha256, writeAtomic } from './util.mjs';

export { LIMITS, rootsOf };
const GIB = 1024 ** 3, MIB = 1024 ** 2;
// What a hook gives a picture. A first one of a large project takes longer: that is the work of `warm`.
export const HOOK_MS = 1000;
const WHOLE_MAX = 256 * 1024, PART = 2 * MIB, SETTLED_MS = 2000, HOUR = 60 * 60_000, STALE_MS = 10 * 60_000;
const SHOT = /^\d{8}-\d{6}-[a-f0-9]{4}$/;
const CLONE = constants.COPYFILE_FICLONE;

// `late`: may well go better in a moment, or with more time. `clock`: the time was up. `big`: one file is the reason.
// `need`: so much room is missing in the store.
export class CannotKeep extends Error {
  constructor(message, late = false, more = {}) { super(message); Object.assign(this, { late, ...more }); }
}
const SOON = '뒤에서 찍고 있으니 잠시 뒤에는 된다';
// Nothing there, also where a folder on the way is a file by now.
const lstatOf = (path) => { try { return lstatSync(path, { throwIfNoEntry: false }); } catch (error) { if (error.code === 'ENOTDIR') return undefined; throw error; } };
const slashed = (rel, name) => (rel === '' ? name : `${rel}/${name}`);
const at = (root, rel) => (rel === '' ? root : join(root, rel));
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const inGit = (rel) => /(?:^|\/)\.git(?:\/|$)/.test(rel);
// What a file looks like from outside. The second leaves out what a change to another name of the same file moves.
const stampOf = (stat) => `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
const looseStamp = (stat) => `${stat.ino}:${stat.size}:${stat.mtimeMs}`;
const statOfMs = (path) => { try { return statSync(path).mtimeMs; } catch { return 0; } };
const sizeOf = (path) => { try { return statSync(path).size; } catch { return 0; } };

// ---- the store ----
const objectAt = (store, hash) => join(store, 'objects', hash.slice(0, 2), hash.slice(2));
const readMaybe = (file) => { try { return readJson(file); } catch { return null; } };
const newFile = (store) => join(store, `new-${process.pid}-${randomBytes(6).toString('hex')}`);

// Whole or not at all: a name in the store always holds what it says.
function settle(store, hash, temp) {
  const file = objectAt(store, hash);
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    renameSync(temp, file);
  } catch (error) { if (!existsSync(file)) throw error; }
}
function keepBytes(store, bytes, { spend }) {
  const hash = sha256(bytes);
  if (existsSync(objectAt(store, hash))) return hash;
  spend(bytes.length);
  const temp = newFile(store);
  try {
    writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600 });
    settle(store, hash, temp);
  } finally { rmSync(temp, { force: true }); }
  return hash;
}
// Going back must not hang on room for the lists: those that find none are held here.
const unwritten = new Map();
function keepTree(store, text, look) {
  try { return keepBytes(store, Buffer.from(text), look); } catch (error) {
    if (!look.back) throw error;
    const hash = sha256(text);
    unwritten.set(hash, text);
    return hash;
  }
}
const readTree = (store, hash) => JSON.parse(unwritten.get(hash) ?? readFileSync(objectAt(store, hash), 'utf8'));

// The hash of what `from` holds, and a copy of it on the way where `to` is given. `late` may end it after any part.
function hashOf(from, late = () => {}, to = null) {
  const hash = createHash('sha256'), part = Buffer.allocUnsafe(PART);
  for (let pos = 0, size; (size = readSync(from, part, 0, part.length, pos)) > 0; pos += size) {
    const bytes = part.subarray(0, size);
    hash.update(bytes);
    if (to !== null) for (let done = 0; done < size;) done += writeSync(to, bytes, done, size - done);
    late();
  }
  return hash.digest('hex');
}
const withFile = (path, flags, work, mode) => { const fd = openSync(path, flags, mode); try { return work(fd); } finally { closeSync(fd); } };
const sameFile = (a, b) => stampOf(a) === stampOf(b);

// `{ hash, stat }` of a file that is in the store now.
function keepFile(store, path, look) {
  const { late, spend, big } = look;
  for (let tries = 0; tries < 3; tries += 1) {
    const kept = withFile(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), (fd) => {
      const before = fstatSync(fd);
      if (!before.isFile()) throw new CannotKeep(`${JSON.stringify(basename(path))}이 찍는 사이에 바뀌었다`, true);
      if (before.size > big) throw new CannotKeep(`큰 파일이 바뀌었다(${JSON.stringify(basename(path))}). ${SOON}`, true, { big: true });
      if (before.size <= WHOLE_MAX) {
        const bytes = readFileSync(fd);
        return sameFile(before, fstatSync(fd)) && bytes.length === before.size ? { hash: look.compare ? sha256(bytes) : keepBytes(store, bytes, look), stat: before } : null;
      }
      if (look.compare) {
        const hash = hashOf(fd, late);
        return sameFile(before, fstatSync(fd)) ? { hash, stat: before } : null;
      }
      // A clone costs no room where the disk can make one, and holds still while it is read.
      const temp = newFile(store);
      try {
        let hash;
        try {
          copyFileSync(path, temp, constants.COPYFILE_FICLONE_FORCE | constants.COPYFILE_EXCL);
          chmodSync(temp, 0o600);
        } catch {
          rmSync(temp, { force: true });
          // No room for a copy: what the store holds already needs none.
          if (look.short(before.size)) {
            hash = hashOf(fd, late);
            if (!existsSync(objectAt(store, hash))) throw new CannotKeep('디스크 자리가 모자란다');
            return sameFile(before, fstatSync(fd)) ? { hash, stat: before } : null;
          }
          hash = withFile(temp, 'wx', (to) => hashOf(fd, late, to), 0o600);
        }
        hash ??= withFile(temp, 'r', (from) => hashOf(from, late));
        const now = lstatOf(path);
        if (!now || !sameFile(before, now) || statSync(temp).size !== before.size) return null;
        if (!existsSync(objectAt(store, hash))) { spend(before.size); settle(store, hash, temp); }
        return { hash, stat: before };
      } finally { rmSync(temp, { force: true }); }
    });
    if (kept) return kept;
  }
  throw new CannotKeep(`${JSON.stringify(basename(path))}이 찍는 사이에 계속 바뀐다`, true);
}

// ---- who is at work in a store ----
// Whoever takes a picture leaves a note while its files are in the store and no list names them yet, and whoever
// clears up leaves one as well: each looks for the other after its own is there, so never do both go on.
const liveNotes = (store, prefix) => {
  let names;
  try { names = readdirSync(store); } catch { return []; }
  return names.filter((name) => name.startsWith(prefix)).filter((name) => {
    const pid = Number(name.slice(prefix.length));
    if (pid !== process.pid && alive(pid) && Date.now() - statOfMs(join(store, name)) < STALE_MS) return true;
    if (pid !== process.pid) rmSync(join(store, name), { force: true });
    return false;
  });
};
const atWork = new Set();
// `wait`: how long to wait for one who clears up, in ms.
function taking(store, wait, work) {
  if (atWork.has(store)) return work();
  const note = join(store, `taking-${process.pid}`);
  mkdirSync(store, { recursive: true, mode: 0o700 });
  atWork.add(store);
  try {
    for (const until = performance.now() + wait; ; pause(20)) {
      writeFileSync(note, '', { mode: 0o600 });
      if (!liveNotes(store, 'sweeping-').length) break;
      // The other goes first: it waits for every such note to be gone.
      rmSync(note, { force: true });
      if (performance.now() > until) throw new CannotKeep('찍어 둔 것을 치우는 중이다. 잠시 뒤에는 된다', true);
    }
    return work();
  } finally { atWork.delete(store); rmSync(note, { force: true }); }
}

// ---- what may be pictured at all ----
function refuseRoots(home, roots, env) {
  if (!roots.length) throw new CannotKeep('프로젝트 폴더를 모른다');
  const real = canonical(home), user = canonical(homedir());
  for (const root of roots) {
    if (!lstatOf(root)?.isDirectory()) throw new CannotKeep('프로젝트 폴더가 없다');
    if (root === parse(root).root || within(root, user)) throw new CannotKeep('프로젝트가 홈 폴더나 드라이브 전체다');
    if (within(root, real) || within(real, root)) throw new CannotKeep('라젤 홈이 프로젝트와 겹친다');
  }
  if (temporary(env).some((dir) => within(canonical(dir), real))) throw new CannotKeep('라젤 홈이 임시 폴더 안에 있다');
}

// ---- taking one ----
// Which of these folders a tool made: Git ignores them, or they show it by themselves, and Git holds nothing in them.
// Each is asked of the repository it stands in: Git answers nothing at all where one of them is in a submodule.
function toolMade(root, repos, rels, { gitMs }) {
  const out = new Set(), by = new Map();
  for (const rel of rels) {
    let repo = rel;
    do repo = repo.includes('/') ? repo.slice(0, repo.lastIndexOf('/')) : ''; while (repo !== '' && !repos.has(repo));
    if (!repos.has(repo)) { if (madeBy(at(root, rel))) out.add(rel); continue; }
    if (!by.has(repo)) by.set(repo, []);
    by.get(repo).push(rel);
  }
  const ask = (repo, args, options) => {
    const said = runGit(at(root, repo), args, { ...options, timeout: gitMs?.() });
    if (!said.ok && /ETIMEDOUT/.test(said.reason)) throw new CannotKeep(`Git이 제때 답하지 않았다. ${SOON}`, true, { clock: true });
    return said;
  };
  for (const [repo, all] of by) {
    const inside = (rel) => (repo === '' ? rel : rel.slice(repo.length + 1));
    const asked = ask(repo, ['check-ignore', '-z', '--stdin'], { input: all.map((rel) => `${inside(rel)}\0`).join('') });
    const ignored = new Set(asked.ok ? asked.stdout.split('\0') : []);
    const found = all.filter((rel) => ignored.has(inside(rel)) || madeBy(at(root, rel)));
    if (!found.length) continue;
    const held = ask(repo, ['--literal-pathspecs', 'ls-files', '-z', '--', ...found.map(inside)]), files = held.stdout.split('\0');
    for (const rel of found) if (held.ok ? !files.some((file) => file.startsWith(`${inside(rel)}/`)) : madeBy(at(root, rel))) out.add(rel);
  }
  return out;
}
// What the output of a build is called. Anybody may put a file of their own in a folder of that name: it is left out only
// where a build file stands beside it, Git ignores it and it is too large to be copied along (`isSmall`).
const BUILT = /^(?:dist|build|target|coverage|htmlcov|test-results|playwright-report|bower_components|\.next|\.nuxt|\.svelte-kit|\.turbo|\.tox|\.gradle|\.nyc_output|DerivedData)$/i;
const BUILD_FILE = /^(?:(?:package|bower|composer|deno)\.jsonc?|(?:GNU)?makefile|CMakeLists\.txt|meson\.build|pyproject\.toml|setup\.(?:py|cfg)|tox\.ini|noxfile\.py|Cargo\.toml|go\.mod|pom\.xml|build\.(?:gradle(?:\.kts)?|xml|sbt)|(?:WORKSPACE|BUILD)(?:\.bazel)?|.+\.(?:sln|csproj|xcodeproj|xcworkspace))$/i;
const SMALL = { entries: 500, bytes: 20 * MIB };
function isSmall(path) {
  let entries = 0, bytes = 0;
  // What cannot be read is looked at with the rest, which says so.
  try { for (const queue = [path]; queue.length;) {
    const dir = queue.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const child = join(dir, entry.name);
      if ((entries += 1) > SMALL.entries) return false;
      if (entry.isDirectory()) queue.push(child); else if ((bytes += lstatOf(child)?.size ?? 0) > SMALL.bytes) return false;
    }
  } } catch { /* above */ }
  return true;
}
// Folders that show by themselves that a tool made them, with Git or without.
function madeBy(path) {
  const name = basename(path);
  return (name === 'node_modules' && existsSync(join(dirname(path), 'package.json'))) || name === '__pycache__' || (/^\.?venv$/.test(name) && existsSync(join(path, 'pyvenv.cfg')));
}

// Where the file `.git` of a worktree or a submodule says its history is, or null.
function historyAt(file) {
  try { const [, to] = /^gitdir: (.+?)\s*$/.exec(readFileSync(file, 'utf8')) ?? []; return to ? resolve(dirname(file), to) : null; } catch { return null; }
}
// The repository a folder is a part of without holding it: its history is in no picture of the folder.
export function gitOutside(root) {
  const own = join(root, '.git');
  if (lstatOf(own)?.isFile()) { const to = historyAt(own); return to && !within(root, to) ? to : null; }
  if (existsSync(own)) return null;
  for (let last = root, dir = dirname(root); dir !== last; last = dir, dir = dirname(dir)) if (existsSync(join(dir, '.git'))) return dir;
  return null;
}

// What Git's own clearing up, which starts by itself behind a commit, puts beside its objects and takes away again. No
// picture has it: put back, such a lock would keep Git from ever clearing up, and one that is there now is a running Git's.
// Below `refs` and `logs` such a name is a branch.
const passing = (rel, name) => inGit(rel) && !/\/(?:refs|logs)(?:\/|$)/.test(rel)
  && (/^gc\.pid(?:\.lock)?$/.test(name) || /\/objects(?:\/|$)/.test(rel) && /^(?:maintenance\.lock|tmp_(?:obj|pack|idx|rev)_\w+)$/.test(name));
// `look` says how: `late()` ends it when the time is up, `count(size)` when there is too much, `was` is an earlier picture
// to compare with (what it left out stays out, and what it holds is looked at). `back`: nothing ends it, and what is in
// the way of reading is opened for that long (`open`).
function listFolders(root, look) {
  const { late, count, was, back } = look, folders = [], left = [], queue = [''], repos = new Set(), vanished = new Set();
  const refuse = (...why) => { if (!back) throw new CannotKeep(...why); };
  let doubtful = [];
  while (queue.length || doubtful.length) {
    if (!queue.length) {
      const asked = doubtful;
      doubtful = [];
      const made = toolMade(root, repos, asked.filter((rel) => !was || !(was.left.has(rel) || was.has(rel))), look);
      for (const rel of asked) (made.has(rel) || was?.left.has(rel) ? left : queue).push(rel);
      continue;
    }
    late();
    const rel = queue.pop(), path = at(root, rel), own = lstatOf(path);
    if (!own?.isDirectory()) { refuse('폴더가 찍는 사이에 바뀌었다', true, { moved: true }); vanished.add(rel); continue; }
    const folder = { rel, mode: own.mode & 0o7777, files: [], links: [], dirs: [], odd: [] }, history = inGit(rel);
    let entries;
    try { entries = back ? look.open(path, own, () => readdirSync(path, { withFileTypes: true })) : readdirSync(path, { withFileTypes: true }); } catch (error) {
      if (!back) throw error;
      vanished.add(rel);
      look.unread.set(rel, [own, '읽을 권한이 없다']);
      continue;
    }
    for (const entry of entries) {
      const { name } = entry, child = slashed(rel, name);
      late();
      if (passing(rel, name)) continue;
      if (name.includes('\uFFFD')) refuse('읽을 수 없는 파일 이름이 있다');
      if (name === '.git') repos.add(rel);
      if (look.compare && name === '.git') continue;
      if (entry.isDirectory()) {
        folder.dirs.push(name);
        (was?.left.has(child) || !history && (madeBy(join(path, name)) || BUILT.test(name) && entries.some((one) => BUILD_FILE.test(one.name)) && !isSmall(join(path, name))) ? doubtful : queue).push(child);
        continue;
      }
      const stat = lstatOf(join(path, name));
      if (!stat) { refuse('파일이 찍는 사이에 사라졌다', true, { moved: true }); continue; }
      if (entry.isSymbolicLink()) {
        if (name === '.git') refuse('Git 폴더가 링크다');
        folder.links.push([name, stat]);
      } else if (entry.isFile()) {
        if (history && name === 'index.lock') refuse('Git이 일하는 중이다', true);
        count(stat.size);
        folder.files.push([name, stat]);
        // A submodule's history is in another folder, which has to be in the picture too. That of a worktree opened by itself
        // is outside, as where the project is a folder of a larger repository (`gitOutside`).
        if (name === '.git' && !back && rel) {
          const to = historyAt(join(path, name));
          if (!to || !within(root, to)) refuse('Git 기록이 프로젝트 밖에 있다');
        }
      } else if (back || !history) {
        refuse(`파일도 폴더도 아닌 것이 있다: ${JSON.stringify(name)}`);
        folder.odd.push([name, stat, '파일도 폴더도 아니다']);
      }
    }
    folders.push(folder);
  }
  const out = new Set([...left, ...vanished]);
  for (const folder of folders) {
    for (const name of folder.dirs) { const why = look.unread?.get(slashed(folder.rel, name)); if (why) folder.odd.push([name, ...why]); }
    folder.dirs = folder.dirs.filter((name) => !out.has(slashed(folder.rel, name)));
  }
  return { folders, left: left.sort() };
}

// Names that are one file. `group` gives each the first of them; `outer` are those with a name that is not in the picture.
function sameFiles(root, folders) {
  const by = new Map(), group = new Map(), outer = new Set();
  for (const { rel, files } of folders) for (const [name, stat] of files) {
    if (stat.nlink < 2) continue;
    const child = slashed(rel, name), exact = lstatSync(at(root, child), { bigint: true, throwIfNoEntry: false });
    if (!exact) continue;
    const key = `${exact.dev}:${exact.ino}`;
    if (!by.has(key)) by.set(key, { links: stat.nlink, rels: [] });
    by.get(key).rels.push(child);
  }
  for (const { links, rels } of by.values()) {
    rels.sort();
    if (rels.length > 1) for (const rel of rels) group.set(rel, rels[0]);
    if (links > rels.length) for (const rel of rels) outer.add(rel);
  }
  return { group, outer };
}

// What one root holds now: `{ root, tree, left }`, with everything it names in the store. Beside it, for going back,
// how each file looked (`stamps`), and what is there and not kept (`unkept`).
function keepRoot(store, root, number, look) {
  const { late, back, partial, was } = look, stamps = new Map(), unkept = [];
  const there = Boolean(lstatOf(root));
  const { folders, left } = there || !back ? listFolders(root, { ...look, was: was?.[number] }) : { folders: [{ rel: '', mode: 0o755, files: [], links: [], dirs: [], odd: [] }], left: [] };
  const { group, outer } = sameFiles(root, folders);
  const file = join(store, `seen-${number}.json`);
  const seen = new Map(readMaybe(file) ?? []), fresh = new Map(), trees = new Map();
  let changed = seen.size !== folders.length;
  const save = () => {
    if (look.compare) return;
    const temp = `${file}.${process.pid}`;
    try { writeFileSync(temp, JSON.stringify([...fresh]), { mode: 0o600 }); renameSync(temp, file); } catch (error) { rmSync(temp, { force: true }); if (!back) throw error; }
  };
  try {
    // The deepest first: a folder names its folders by what they hold.
    for (const { rel, mode, files, links, dirs, odd } of folders.toReversed()) {
      const [tree, known] = seen.get(rel) ?? [], before = new Map();
      for (let i = 0; i < (known?.length ?? 0); i += 3) before.set(known[i], i);
      const rows = [], seenFiles = [];
      const leaveOut = (name, stat, why) => { const child = slashed(rel, name); rows.push([name, 'x', stat.mode & 0o7777, looseStamp(stat), why]); stamps.set(child, stampOf(stat)); unkept.push(child); };
      for (const [name, stat] of files) {
        const child = slashed(rel, name), path = at(root, child), i = before.get(name);
        let now = stat, stamp = stampOf(stat), hash = null;
        if (i !== undefined && known[i + 1] === stamp) hash = known[i + 2];
        else {
          late();
          changed = true;
          try { ({ hash, stat: now } = back ? look.open(path, stat, () => keepFile(store, path, look)) : keepFile(store, path, look)); } catch (error) {
            if (back && error.code === 'ENOENT') continue;
            if (!back && !(partial && error.big)) throw error;
            leaveOut(name, lstatOf(path) ?? stat, back ? WHY[error.code] ?? error.message : '커서 아직 찍지 못했다');
            continue;
          }
          // Written again within the same tick, a file could look as it does now. Who has the time waits that long rather
          // than read a large one again.
          if (look.patient && now.size > look.hookBig && Date.now() - now.ctimeMs <= SETTLED_MS) { pause(SETTLED_MS + 50 - (Date.now() - now.ctimeMs)); if (!sameFile(now, lstatOf(path) ?? { })) now = { ...now, ctimeMs: Infinity }; }
          stamp = Date.now() - now.ctimeMs > SETTLED_MS ? stampOf(now) : '';
          // Opened for reading and closed again it looks otherwise.
          if (back) now = lstatOf(path) ?? now;
        }
        rows.push([name, 'f', (now.mode ?? stat.mode) & 0o7777, hash, ...(group.has(child) ? [group.get(child)] : [])]);
        stamps.set(child, stampOf(back ? now : stat));
        seenFiles.push(name, stamp, hash);
      }
      for (const [name, stat] of links) {
        try { rows.push([name, 'l', 0, readlinkSync(at(root, slashed(rel, name)))]); stamps.set(slashed(rel, name), stampOf(stat)); } catch (error) { if (!back) throw error; }
      }
      for (const [name, stat, why] of odd) leaveOut(name, stat, why);
      for (const name of dirs) rows.push([name, 'd', ...trees.get(slashed(rel, name))]);
      rows.sort(([a], [b]) => (a < b ? -1 : 1));
      const text = JSON.stringify(rows), hash = sha256(text);
      if (look.compare) look.compare.set(hash, rows);
      else if (hash !== tree || !existsSync(objectAt(store, hash))) { changed = true; keepTree(store, text, look); }
      trees.set(rel, [mode, hash]);
      fresh.set(rel, [hash, seenFiles]);
    }
  } catch (error) {
    // What was kept so far is not read a second time.
    for (const [rel, row] of seen) if (!fresh.has(rel)) fresh.set(rel, row);
    save();
    throw error;
  }
  if (changed) save();
  const [mode, tree] = trees.get('');
  // Whether a link of the project leads out of it.
  const astray = !back && !look.compare && folders.some(({ rel, links }) => !inGit(rel) && links.some(([name]) => { const path = at(root, slashed(rel, name)); let to; try { to = realpathSync.native(path); } catch { try { to = resolve(dirname(path), readlinkSync(path)); } catch { return false; } } return !look.roots.some((one) => within(one, to)); }));
  return { kept: { root, mode, tree, left }, stamps, outer, unkept, there, astray };
}
const WHY = { EBUSY: '다른 프로그램이 쓰고 있어 읽지 못하는 파일이 있다', EACCES: '읽을 권한이 없는 파일이 있다', EPERM: '읽을 권한이 없는 파일이 있다', ENOSPC: '디스크가 꽉 찼다', ENOENT: '파일이 찍는 사이에 사라졌다' };

// `back`: for going back, see above. `partial`: a large file that changed is named and left out instead of ending it.
// `patient`: nobody waits for this one.
function keepAll(store, home, roots, { ms, env, limits = LIMITS, was = null, back = false, partial = false, patient = false, compare }) {
  if (!back) refuseRoots(home, roots, env);
  mkdirSync(join(store, 'shots'), { recursive: true, mode: 0o700 });
  if (!existsSync(join(store, 'roots.json'))) writeAtomic(join(store, 'roots.json'), JSON.stringify(roots));
  const free = () => { const { bavail, bsize } = statfsSync(store); return bavail * bsize; };
  if (!back && free() < limits.free) throw new CannotKeep('디스크에 남은 자리가 적다');
  const until = performance.now() + ms, before = Number(readMaybe(join(store, 'size')) ?? 0), opened = new Map();
  let files = 0, bytes = 0, added = 0;
  const look = {
    roots, was, back, partial, patient, compare, hookBig: limits.big, unread: new Map(), big: back || patient ? Infinity : limits.big,
    gitMs: back ? undefined : () => Math.max(1, Math.ceil(until - performance.now())),
    late() { if (!back && performance.now() > until) throw new CannotKeep(said(store) ?? `아직 다 찍지 못했다. ${SOON}`, true, { clock: true }); },
    count(size) {
      files += 1; bytes += size;
      if (back) return;
      if (files > limits.files) throw new CannotKeep(`파일이 ${limits.files.toLocaleString('en')}개를 넘는다`);
      if (bytes > limits.bytes) throw new CannotKeep(`크기가 ${(limits.bytes / GIB).toFixed(1)}GB를 넘는다`);
    },
    // Before anything is added to the store.
    spend(size) {
      if (back) { if (size > MIB && free() < limits.spare) throw new CannotKeep('디스크 자리가 모자란다'); }
      else if (before + added + size > limits.store) throw new CannotKeep('찍어 둘 자리가 찼다. 뒤에서 오래된 것을 치우고 있으니 잠시 뒤에는 된다', true, { need: size });
      added += size;
    },
    short: (size) => back && free() - size < limits.spare,
    // What its owner shut is opened while it is read: a folder until all is read, a file with one name for itself.
    open(path, stat, read) {
      try { return read(); } catch (error) {
        if (!['EACCES', 'EPERM'].includes(error.code) || (stat.isFile() && stat.nlink > 1)) throw error;
        chmodSync(path, stat.mode & 0o7777 | (stat.isFile() ? 0o400 : 0o700));
        if (!stat.isFile()) { opened.set(path, stat.mode & 0o7777); return read(); }
        try { return read(); } finally { chmodSync(path, stat.mode & 0o7777); }
      }
    },
  };
  try {
    const all = roots.map((root, i) => keepRoot(store, root, i, look));
    return { roots: all.map(({ kept }) => kept), files, bytes, now: all, unkept: all.flatMap(({ unkept }) => unkept), astray: all.some(({ astray }) => astray) };
  } catch (error) {
    if (error instanceof CannotKeep) throw error;
    throw new CannotKeep(WHY[error.code] ?? `찍지 못했다 (${error.code ?? error.name})`, error.code === 'ENOENT', { moved: error.code === 'ENOENT' });
  } finally {
    for (const [path, mode] of [...opened].reverse()) try { chmodSync(path, mode); } catch { /* gone */ }
    if (added) try { writeFileSync(join(store, 'size'), String(before + added), { mode: 0o600 }); } catch { /* the next clearing counts again */ }
  }
}

const shotsOf = (store) => {
  try {
    return readdirSync(join(store, 'shots')).filter((name) => SHOT.test(name.replace(/\.json$/, '')))
      .map((name) => readMaybe(join(store, 'shots', name))).filter((shot) => shot && SHOT.test(shot.id) && Array.isArray(shot.roots)).sort((a, b) => a.at - b.at);
  } catch { return []; }
};

// Compare at Stop, before a later edit without a picture. Only the count is saved.
export function finishRequest(input, home, env) {
  if (input.terminationReason !== 'NO_TOOL_CALL' || !person(input) || input.continuationActive || input.fullyIdle === false || typeof input.lastUserInput !== 'string' || onlyUndoOrNote(input.lastUserInput)) return;
  const session = sessionDigest(input.conversationId);
  if (!session) return;
  const roots = rootsOf(input), store = storeOf(home, roots);
  const row = requestsOf(store).findLast((one) => one.session === session);
  if (!row || row.ended || row.key !== turnKey(input)) return;
  const shot = SHOT.test(row.first) && readMaybe(join(store, 'shots', `${row.first}.json`));
  let files;
  if (shot) {
    const compare = new Map(), was = shot.roots.map((root) => holding(store, root));
    const end = keepAll(store, home, roots, { ms: 600, env, was, compare });
    files = fileCount(store, shot, end, compare);
  }
  // Another request may have started while the files were read.
  changeRequests(store, (rows) => {
    const current = rows.findLast((one) => one.session === session);
    if (current?.at !== row.at || current.key !== row.key || current.first !== row.first) return;
    current.ended = true;
    current.files = files;
    return true;
  });
}

function newId(now) {
  const two = (n) => String(n).padStart(2, '0'), d = new Date(now);
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}-${randomBytes(2).toString('hex')}`;
}
const sameState = (a, b) => JSON.stringify(a.roots) === JSON.stringify(b.roots);
// The same state twice is one picture, with the time and the line of the later.
function record(store, { roots, files, bytes }, line, now = Date.now()) {
  const [newest] = readdirSync(join(store, 'shots')).filter((name) => name.endsWith('.json')).sort().slice(-1);
  const last = newest && readMaybe(join(store, 'shots', newest)), id = last?.roots && sameState(last, { roots }) ? last.id : newId(now);
  const shot = { id, at: now, line: oneLine(redactSecrets(line).text, 160), roots, files, bytes };
  writeAtomic(join(store, 'shots', `${id}.json`), JSON.stringify(shot));
  return shot;
}

// The project with the values back in every file that was written with tokens in their place (lib/mask/waiting.mjs), also where
// such a write lands while the files are read. Going back does not wait for one that hangs.
function keepMended(store, home, roots, given) {
  const until = performance.now() + given.ms;
  let kept = null;
  for (let tries = 0; tries < 3; tries += 1) {
    if (mendWaiting(home, roots).stuck && !given.back) break;
    // A file that went while the folders were read may have come back under another name: they are read again.
    try { kept = keepAll(store, home, roots, { ...given, ms: until - performance.now() }); } catch (error) { if (error.moved && tries < 2) continue; throw error; }
    const { changed, stuck } = mendWaiting(home, roots);
    if (stuck && !given.back) break;
    if (!changed) return kept;
  }
  if (given.back) return kept;
  throw new CannotKeep('쓰는 중인 파일에 가린 표가 아직 남아 있다', true, { pendingMask: true });
}

// A picture of the project as it is now. Throws CannotKeep. With `partial` it may lack large files that just changed; it
// names them, and they are read in the background.
export function takePicture(input, line, { home, env = process.env, ms = HOOK_MS, limits = LIMITS, partial = false } = {}) {
  const roots = rootsOf(input), store = storeOf(home, roots);
  const kept = taking(store, Math.min(300, ms / 2), () => { const all = keepMended(store, home, roots, { ms, env, limits, partial }); return { ...record(store, all, line), unkept: all.unkept, astray: all.astray }; });
  recordRequest(input, home, { roots, shot: kept });
  const swept = Date.now() - statOfMs(join(store, 'swept'));
  if (swept > HOUR || (kept.unkept.length && swept > 60_000)) startWarm(roots, { home, env });
  return kept;
}

// The commands that ran without a picture of their own, the latest last. Nobody is told at the time: the list says it.
const MISSED = 20;
const missedLine = (line) => oneLine(redactSecrets(line).text, 160);
// `asked`: a person was asked about it, and no hook hears whether it ran then.
export function noteMissed(roots, line, why, { home, asked = false, now = Date.now() }) {
  if (!roots.length) return;
  const store = storeOf(home, roots), file = join(store, 'missed.json');
  try {
    mkdirSync(store, { recursive: true, mode: 0o700 });
    if (!existsSync(join(store, 'roots.json'))) writeAtomic(join(store, 'roots.json'), JSON.stringify(roots));
    writeAtomic(file, JSON.stringify([...(readMaybe(file) ?? []).slice(1 - MISSED), { at: now, line: missedLine(line), why, ...(asked && { asked }) }]));
  } catch { /* it decides nothing */ }
}
// The call just written down went back to the model instead.
export function neverRan(roots, line, { home }) {
  if (!roots.length) return;
  const file = join(storeOf(home, roots), 'missed.json'), rows = readMaybe(file) ?? [], last = rows.at(-1);
  if (last?.asked && last.line === missedLine(line)) try { writeAtomic(file, JSON.stringify(rows.slice(0, -1))); } catch { /* it decides nothing */ }
}
const missedIn = (stores, since = 0) => stores.flatMap((store) => readMaybe(join(store, 'missed.json')) ?? []).filter(({ at: when }) => when > since).sort((a, b) => b.at - a.at);
const missedRows = (head, rows) => (rows.length ? [head, ...rows.slice(0, 5).map(({ at: when, line, why }) => `  ${ago(Date.now() - when)}: ${line} (${oneLine(why, 120)})`), ...(rows.length > 5 ? [`  … 외 ${rows.length - 5}번`] : [])] : []);
const missedLines = (missed) => [...missedRows('주의: 아래 명령은 바로 앞 상태를 찍지 못한 채 불렸다. 그 명령만 물릴 수는 없고, 더 앞에 찍은 것으로만 돌아간다:', missed.filter(({ asked }) => !asked)),
  ...missedRows('사람에게 물은 명령이라 돌았는지는 모른다. 돌았다면 바로 앞 상태를 찍은 것이 없다:', missed.filter(({ asked }) => asked))];

// Why the last reading in the background came to nothing, which nobody else would be told.
const said = (store) => { try { return `뒤에서도 못 찍었다: ${readFileSync(join(store, 'failed'), 'utf8')}`; } catch { return null; } };

// ---- the slow part, in a process of its own ----
// `--clear` alone: nothing is read, the old ones go.
export function startClearing({ home, env = process.env, run = spawn } = {}) {
  return existsSync(undoDir(home)) ? inBackground(['--clear'], { home, env, run }) : null;
}
export function startWarm(roots, { home, env = process.env, run = spawn } = {}) {
  try { refuseRoots(home, roots, env); } catch { return null; }
  return inBackground(roots, { home, env, run });
}
function inBackground(words, { home, env, run }) {
  try {
    // Windows lets nobody move or remove the folder a process stands in: it stands in none of theirs.
    const child = run(process.execPath, [join(ROOT, 'scripts', 'undo-warm.mjs'), ...words], { cwd: parse(home).root, env: { ...env, LAZYEL_HOME: home }, detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
    child.unref();
    return child;
  } catch { return null; }
}
export function warm(roots, { home, env = process.env, limits = LIMITS }) {
  const store = storeOf(home, roots), lock = join(store, 'warm.lock');
  mkdirSync(store, { recursive: true, mode: 0o700 });
  try { writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 }); } catch {
    if (alive(Number(readFileSync(lock, 'utf8'))) && Date.now() - statOfMs(lock) < STALE_MS) return false;
    writeFileSync(lock, String(process.pid));
  }
  try {
    let failed = null;
    for (let tries = 0, cleared = 0; tries < 5;) {
      try { taking(store, 30_000, () => keepAll(store, home, roots, { ms: 5 * 60_000, env, limits, patient: true })); failed = null; break; } catch (error) {
        failed = error instanceof CannotKeep ? error.message : `오류 (${oneLine(error.message, 120)})`;
        if (error.need) {
          const left = sweep(store, { ...limits, store: Math.max(0, limits.store - Math.max(error.need, limits.store / 10)) });
          if (left && left.size + error.need <= limits.store && (cleared += 1) < 50) continue;
          failed = '찍어 둘 자리가 모자란다';
          break;
        }
        if (!error.late) break;
        // Git tidying up after a large commit takes a while.
        pause(1000 * 2 ** tries);
        tries += 1;
      }
    }
    if (failed === null) rmSync(join(store, 'failed'), { force: true }); else writeFileSync(join(store, 'failed'), failed, { mode: 0o600 });
    sweep(store, limits);
    clearRequests(store, Date.now(), limits);
    writeFileSync(join(store, 'swept'), '');
    sweepStores(home, store, limits);
    return true;
  } finally { rmSync(lock, { force: true }); }
}

// Whatever is switched on or off: pictures that are older than their days, and what is over the limit.
export function clearOld(home, limits = LIMITS, now = Date.now()) {
  if (!existsSync(undoDir(home))) return;
  sweepStores(home, null, limits, now);
  for (const name of readdirSync(undoDir(home))) {
    const store = join(undoDir(home), name), [oldest] = shotsOf(store);
    clearRequests(store, now, limits);
    if (!(oldest && now - oldest.at > limits.days * 24 * HOUR || Number(readMaybe(join(store, 'size')) ?? 0) > limits.store)) continue;
    try { sweep(store, limits, now); } catch { /* somebody else is at work in it, or it is gone */ }
  }
}

// Old pictures go, and the oldest others until all that is left takes no more than it may; then every object that no
// picture and no list of what was last seen names. Returns null where somebody is taking a picture all the while.
export function sweep(store, limits = LIMITS, now = Date.now()) {
  const note = join(store, `sweeping-${process.pid}`);
  writeFileSync(note, '', { mode: 0o600 });
  try {
    for (const until = performance.now() + 20_000; liveNotes(store, 'taking-').length; pause(50)) if (performance.now() > until) return null;
    const sizes = new Map(), uses = new Map();
    let size = 0;
    const use = (refs, by) => {
      for (const hash of refs) {
        const count = (uses.get(hash) ?? 0) + by;
        if (!sizes.has(hash)) sizes.set(hash, sizeOf(objectAt(store, hash)));
        if (by > 0 && count === 1) size += sizes.get(hash);
        if (count === 0) { size -= sizes.get(hash); uses.delete(hash); } else uses.set(hash, count);
      }
    };
    const refsOf = ({ roots }) => {
      const refs = new Set(), walk = (hash) => {
        if (refs.has(hash)) return;
        refs.add(hash);
        for (const [, type, , ref] of readTree(store, hash)) if (type === 'd') walk(ref); else if (type === 'f') refs.add(ref);
      };
      for (const { tree } of roots) try { walk(tree); } catch { /* a picture with a part missing is found when it is asked for */ }
      return refs;
    };
    const shots = shotsOf(store).map((shot) => ({ shot, refs: refsOf(shot) }));
    for (const { refs } of shots) use(refs, 1);
    // The one a person is just looking at is not taken away from under them.
    const shown = now - statOfMs(join(store, 'preview')) < HOUR ? readMaybe(join(store, 'preview'))?.id : null;
    const drop = () => { const [{ shot, refs }] = shots.splice(shots[0].shot.id === shown && shots.length > 1 ? 1 : 0, 1); rmSync(join(store, 'shots', `${shot.id}.json`), { force: true }); use(refs, -1); };
    const lists = readdirSync(store).filter((name) => /^seen-\d+\.json$/.test(name)), seen = new Set();
    for (const name of lists) for (const [, [tree, files]] of readMaybe(join(store, name)) ?? []) { seen.add(tree); for (let i = 2; i < files.length; i += 3) seen.add(files[i]); }
    use(seen, 1);
    while (shots.length && (shots.length > limits.shots || now - shots[0].shot.at > limits.days * 24 * HOUR)) drop();
    while (size > limits.store && shots.length > 1) drop();
    // The list only saves reading again.
    if (size > limits.store && lists.length) { for (const name of lists) rmSync(join(store, name), { force: true }); use(seen, -1); }
    for (const name of readdirSync(store)) if (name.startsWith('new-')) rmSync(join(store, name), { force: true });
    const objects = join(store, 'objects');
    for (const head of existsSync(objects) ? readdirSync(objects) : []) for (const rest of readdirSync(join(objects, head))) if (!uses.has(head + rest)) rmSync(join(objects, head, rest), { force: true });
    writeFileSync(join(store, 'size'), String(size), { mode: 0o600 });
    return { shots: shots.length, size };
  } finally { rmSync(note, { force: true }); }
}
// Projects nobody worked in for a while, and the longest unused of them while all take too much.
function sweepStores(home, own, limits, now = Date.now()) {
  let size = 0;
  const stores = readdirSync(undoDir(home)).map((name) => join(undoDir(home), name)).filter((dir) => lstatOf(dir)?.isDirectory())
    .map((dir) => ({ dir, at: dir === own ? Infinity : Math.max(shotsOf(dir).at(-1)?.at ?? 0, statOfMs(join(dir, 'swept')), statOfMs(join(dir, 'roots.json'))) })).sort((a, b) => b.at - a.at);
  for (const { dir, at: last } of stores) {
    size += Number(readMaybe(join(dir, 'size')) ?? 0);
    if (dir !== own && (size > limits.all || now - last > limits.days * 24 * HOUR) && !liveNotes(dir, 'taking-').length) rmSync(dir, { recursive: true, force: true });
  }
}

// ---- looking and going back ----
// Every picture that has this folder in it, the oldest first, also those taken while other folders were open beside it.
function storesFor(home, workspace) {
  let names;
  try { names = readdirSync(undoDir(home)); } catch { return []; }
  return names.map((name) => join(undoDir(home), name)).filter((dir) => (readMaybe(join(dir, 'roots.json')) ?? []).some((root) => within(root, workspace)));
}
function shotsFor(home, workspace) {
  return storesFor(home, workspace).flatMap((store) => shotsOf(store).map((shot) => ({ ...shot, store }))).sort((a, b) => a.at - b.at);
}
export function pictureIds(home, workspace) {
  return shotsFor(home, workspace).map(shot => shot.id);
}

const editNotice = '첫 사본 뒤에 편집 도구나 다른 창에서 고친 파일도 함께 돌아간다. 그 전에 고친 내용은 남는다.';
const noRequest = '이 부탁의 첫 사본이 없어 되돌릴 것이 없다. 편집 도구로만 고치면 사본이 없을 수 있다.';
// A CLI call can arrive without the hook's one-use marker. Only a person's own terminal
// can fall back to the whole project. Host IDs here select labels, never approvals.
function requestSession({ session, env }) {
  const id = env?.ANTIGRAVITY_ROOT_CONVERSATION_ID || env?.ANTIGRAVITY_CONVERSATION_ID || session?.conversationId;
  return sessionDigest(id) ?? (env?.ANTIGRAVITY_AGENT ? 'unknown' : null);
}
function requestsFor(ctx, session = requestSession(ctx)) {
  return storesFor(ctx.home, ctx.workspace).flatMap((store) => {
    const rows = requestsOf(store);
    return rows.map((row, i) => ({ ...row, store, next: rows[i + 1] })).filter((row) => !session || row.session === session);
  }).sort((a, b) => a.at - b.at).reverse();
}

function fileCount(store, shot, end, compare = new Map()) {
  let count = 0;
  for (const [i, { tree }] of shot.roots.entries()) {
    for (const [, was, now] of differences(store, tree, end.roots[i].tree, '', [], compare)) {
      if ([was, now].some((side) => side && side[1] !== 'd')) count += 1;
    }
  }
  return count;
}

function requestLine(row, shots, plan) {
  const { at, title, first, store, next } = row;
  const date = new Date(at), time = `${date.toLocaleDateString('ko-KR')} ${date.toTimeString().slice(0, 8)}`;
  const label = `${time}  ${JSON.stringify(title)}`;
  const shot = shots.find((s) => s.store === store && s.id === first);
  if (!shot) return `${label}  첫 사본 없음 · 되돌릴 것이 없다`;
  const end = next ? shots.find((s) => s.store === store && s.id === next.first) : plan.store === store && plan.now;
  let files = row.files;
  if (files === undefined && end) try { files = fileCount(store, shot, end); } catch { /* A missing tree is not a count of zero. */ }
  const count = files === undefined ? '파일 수 확인 불가' : `파일 ${files}개`;
  return `${label}  ${count} · /lz undo ${first}`;
}

// What is different between two trees, as `[rel, was, now]`; each side is a row or null.
function differences(store, was, now, rel = '', out = [], compare) {
  if (was === now) return out;
  const a = new Map((was ? readTree(store, was) : []).map((row) => [row[0], row])), b = new Map((now ? compare?.get(now) ?? readTree(store, now) : []).map((row) => [row[0], row]));
  for (const name of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    if (compare && name === '.git') continue;
    const x = a.get(name) ?? null, y = b.get(name) ?? null, path = slashed(rel, name);
    const same = x && y && x[1] === y[1];
    if (!same || x[2] !== y[2] || (x[1] !== 'd' && x[3] !== y[3]) || (x[1] === 'f' && x[4] !== y[4])) out.push([path, x, y]);
    if (x?.[1] === 'd' || y?.[1] === 'd') differences(store, x?.[1] === 'd' ? x[3] : null, y?.[1] === 'd' ? y[3] : null, path, out, compare);
  }
  return out;
}
const holding = (store, { tree, left }) => ({
  left: new Set(left),
  has(rel) {
    let hash = tree;
    for (const name of rel.split('/')) {
      const row = readTree(store, hash).find(([other, type]) => other === name && type === 'd');
      if (!row) return false;
      hash = row[3];
    }
    return true;
  },
});
// What a folder no picture holds looks like, to see whether anybody wrote in it meanwhile.
function looksOf(path) {
  const hash = createHash('sha256'), walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const child = join(dir, entry.name), stat = lstatOf(child);
      hash.update(`${child}\0${stat ? looseStamp(stat) : ''}\0`);
      if (entry.isDirectory()) walk(child);
    }
  };
  try { walk(path); } catch (error) { hash.update(error.code ?? 'x'); }
  return hash.digest('hex');
}

function planOf(ctx, id) {
  const shots = shotsFor(ctx.home, ctx.workspace);
  if (id !== undefined || !shots.length) return planTo(ctx, shots, shots.find((one) => one.id === id), id);
  // The last commands often changed nothing (a look at what went wrong): the newest picture that differs from now.
  let newest = null;
  for (const shot of shots.toReversed()) {
    const plan = planTo(ctx, shots, shot, shot.id);
    if (Object.keys(placesOf(plan)).length) return plan;
    newest ??= plan;
  }
  return newest;
}
function planTo(ctx, shots, shot, id) {
  if (!shot && id === undefined) {
    const missed = missedLines(missedIn(storesFor(ctx.home, ctx.workspace)));
    const requests = requestsFor(ctx).slice(0, 10).map((row) => requestLine(row, shots));
    throw new UsageError([...missed, ...requests, 'undo: 이 폴더를 찍어 둔 것이 없다. 편집 도구로만 고치면 사본이 없어 되돌릴 것이 없다. 안티의 격리 안에서는 찍어 둔 것이 보이지 않으니 격리 밖에서 부른다'].join('\n'));
  }
  if (!shot) throw new UsageError(shots.length ? 'undo: 그런 번호가 없다. lazyel undo로 목록을 본다' : 'undo: 찍어 둔 것이 하나도 보이지 않는다. 안티의 격리 안에서는 보이지 않으니, 같은 줄을 BypassSandbox: true로 한 번 더 부른다');
  const { store } = shot;
  for (const { root } of shot.roots) { const stat = lstatOf(root); if (stat && !stat.isDirectory()) throw new UsageError(`undo: ${JSON.stringify(root)} 자리에 폴더가 아닌 것이 있다. 그것을 옮기고 다시 한다`); }
  const all = taking(store, 30_000, () => keepMended(store, ctx.home, shot.roots.map(({ root }) => root), { ms: Infinity, env: ctx.env, back: true, was: shot.roots.map((root) => holding(store, root)) }));
  const open = findOpen({ workspace: ctx.workspace, home: ctx.home, cleanup: false });
  const parts = shot.roots.map((root, i) => {
    const { kept: now, stamps, outer, there } = all.now[i], rows = [], lost = [];
    if (there && now.mode !== root.mode) rows.push(['', ['', 'd', root.mode], ['', 'd', now.mode]]);
    let skipped = 0;
    for (const row of differences(store, root.tree, now.tree)) {
      const [rel, was, is] = row;
      // The record of a run that is open goes on: only what is gone from it comes back.
      if (open && open.workspace === root.root && (rel === '.lazyel' || rel.startsWith('.lazyel/')) && !(was && !is)) skipped += 1;
      // What the picture only names cannot come back.
      else if (was?.[1] === 'x') { if (!is || !stamps.get(rel)?.startsWith(`${was[3]}:`)) lost.push([rel, was[4], Boolean(is)]); }
      else rows.push(row);
    }
    // Folders a tool made since (`__pycache__`, `node_modules`): in no picture, and not there then.
    const made = new Map(now.left.filter((rel) => !root.left.includes(rel)).map((rel) => [rel, looksOf(at(root.root, rel))]));
    return { ...root, rows, made, lost, skipped, stamps, outer, gitOutside: gitOutside(root.root) };
  });
  return { store, shots, shot, now: all, parts };
}

const ago = (ms) => { const m = Math.round(ms / 60_000); return m < 1 ? '방금' : m < 60 ? `${m}분 전` : m < 48 * 60 ? `${Math.round(m / 60)}시간 전` : `${Math.round(m / 1440)}일 전`; };
const SHOWN = 40;
const few = (rels, most = 10) => `${rels.slice(0, most).map((rel) => JSON.stringify(rel)).join(', ')}${rels.length > most ? ` 외 ${rels.length - most}개` : ''}`;
// What the picture does not hold, and so neither comes back nor is compared.
function outside({ root, left, lost, skipped, gitOutside: repository }) {
  const lines = [], gone = left.filter((rel) => !existsSync(at(root, rel))), here = left.filter((rel) => !gone.includes(rel));
  if (here.length) lines.push(`찍지 않는 폴더라 지금 그대로 둔다. 그때와 다를 수 있다: ${few(here)}`);
  if (gone.length) lines.push(`도구가 만드는 폴더로 보고 찍지 않았는데 지금 없다. 설치하거나 빌드하면 도구가 만든 것은 다시 생기지만, 그 안에 손으로 넣은 파일은 되살릴 수 없다: ${few(gone)}`);
  for (const [rel, why, there] of lost) lines.push(`그때 것을 찍지 못했다(${why}). ${there ? '지금 것을 그대로 둔다' : '지금은 없고 되살릴 수 없다'}: ${JSON.stringify(rel)}`);
  if (skipped) lines.push(`열린 /lz 실행의 기록(.lazyel): ${skipped}곳은 그대로 둔다`);
  if (repository) lines.push(`Git 기록은 이 폴더 밖(${repository})에 있어 찍지 않았다. 그 뒤에 한 커밋, 브랜치, 스테이징은 그대로 남는다`);
  return lines;
}
function described(plan) {
  const content = ([, was, now]) => was && now && (was[1] !== now[1] || was[3] !== now[3]) && !(was[1] === 'd' && now[1] === 'd');
  const groups = [['지워짐, 되살린다', ([, was, now]) => was && !now], ['바뀜, 그때 내용으로 돌린다', content],
    ['권한이나 이어진 이름만 바뀜, 그때대로 돌린다', (row) => row[1] && row[2] && !content(row)], ['새로 생김, 지운다', ([, was, now]) => !was && now]];
  const lines = [];
  for (const part of plan.parts) {
    const { root, rows, made, outer } = part;
    if (plan.parts.length > 1) lines.push(`폴더 ${JSON.stringify(root)}`);
    for (const [title, fits] of groups) {
      const found = rows.filter(([rel]) => !inGit(rel)).filter(fits);
      if (!found.length) continue;
      lines.push(`${title}: ${found.length}개`, ...found.slice(0, SHOWN).map(([rel, was, now]) => `  ${JSON.stringify(rel || '.')}${(was ?? now)[1] === 'd' ? ' (폴더)' : ''}`), ...(found.length > SHOWN ? [`  … 외 ${found.length - SHOWN}개`] : []));
    }
    const history = rows.filter(([rel]) => inGit(rel)).length;
    if (history) lines.push(`Git 기록(.git): ${history}곳. 커밋, 브랜치, 스테이징, stash도 그때로 돌아간다. 그 뒤에 한 커밋은 사라진다`);
    if (rows.some(([rel, was]) => !was && /(?:^|\/)\.git\/index\.lock$/.test(rel))) lines.push('Git 잠금 파일(index.lock)이 있다. 지금 Git이 일하는 중이면 끝난 뒤에 되돌린다');
    if (made.size) lines.push(`다시 만들 수 있는 폴더가 새로 생김, 지운다(다시 물러도 안 돌아온다): ${few([...made.keys()])}`);
    const shared = rows.filter(([rel, was, now]) => was && now && outer.has(rel)).map(([rel]) => rel);
    if (shared.length) lines.push(`프로젝트 밖에도 이름이 있는 파일이다. 밖의 것은 건드리지 않고 이 이름만 되돌린다: ${few(shared)}`);
    for (const [rel, , now] of rows) if (now?.[1] === 'x') lines.push(`주의: 지금 것을 담아 둘 수 없다(${now[4]}). 되돌리면 사라지고 다시 무를 수 없다: ${JSON.stringify(rel)}`);
    if (rows.some(([, was, now]) => was?.[1] === 'f' && now?.[1] !== 'f')) lines.push('지워진 파일은 내용과 권한만 돌아온다. 날짜와 태그 같은 표시는 돌아오지 않는다');
    lines.push(...outside(part));
  }
  if (!backKept(plan)) lines.push('주의: 디스크 자리가 모자라 지금 상태를 찍지 못했다. 되돌리면 다시 무를 수 없다');
  return lines;
}
// The state before is a picture only if its lists are on the disk.
const backKept = ({ store, now }) => now.roots.every(({ tree }) => { const whole = (hash) => !unwritten.has(hash) && readTree(store, hash).every(([, type, , ref]) => type !== 'd' || whole(ref)); return unwritten.size === 0 || whole(tree); });

// What a person was shown of each place that would change. Later only a place that still is what it was is touched.
const placesOf = ({ parts }) => Object.fromEntries(parts.flatMap(({ root, rows, made }) => [
  ...rows.map(([rel, , now]) => [at(root, rel), now ? JSON.stringify(now[1] === 'd' ? [now[1], now[2]] : now.slice(1)) : '']), ...[...made].map(([rel, looks]) => [at(root, rel), looks])]));

// Only an explicit picture ID can be approved. "last" always goes through the same preview.
export function undoCommand(ctx, id, { yes, show } = {}) {
  if (id === 'last' && !yes) {
    const [request] = requestsFor(ctx);
    if (!SHOT.test(request?.first) || !existsSync(join(request.store, 'shots', `${request.first}.json`))) return noRequest;
    const preview = undoCommand(ctx, request.first, { show });
    return show !== undefined ? preview : [`마지막 부탁 ${JSON.stringify(request.title)}의 첫 사본`, editNotice, preview].join('\n');
  }
  if (id !== undefined && !SHOT.test(id)) throw new UsageError('undo: 번호는 lazyel undo 목록에 나온 것을 쓴다');
  if (yes && id === undefined) throw new UsageError('undo: 번호가 필요하다. lazyel undo로 목록을 본다');
  const command = `undo ${id} --yes`, approval = ctx.session?.rollbackApproval;
  if (yes && (!approval || approval.workspace !== ctx.workspace || approval.command !== command || !ctx.session.conversationId)) {
    throw new UsageError('undo: 사람 확인 필요. 목록을 본 사람이 안티에서 표시된 /lz undo 명령을 직접 입력한다', 3);
  }
  let plan;
  try { plan = planOf(ctx, id); } catch (error) {
    if (error instanceof CannotKeep) throw new UsageError(`undo: ${error.message}`);
    throw error;
  }
  const told = taking(plan.store, 30_000, () => answered(ctx, plan, id, command, { yes, show }));
  // What is there now was kept whatever the limit says: the next command needs the room.
  if (Number(readMaybe(join(plan.store, 'size')) ?? 0) > LIMITS.store) sweep(plan.store);
  return told;
}
function answered(ctx, plan, id, command, { yes, show }) {
  if (show !== undefined) return shownChange(plan, show);
  const places = placesOf(plan), changes = Object.keys(places).length, preview = join(plan.store, 'preview'), before = readMaybe(preview);
  const sure = backKept(plan), shown = before?.id === plan.shot.id ? before : null;
  // The first screen names all that no picture stands before, also where later commands have one: as far back as pictures go.
  const missed = missedIn(storesFor(ctx.home, ctx.workspace), id === undefined ? Math.min(...plan.shots.map((shot) => shot.at)) : plan.shot.at);
  if (!yes) {
    const session = requestSession(ctx);
    const requests = id === undefined ? requestsFor(ctx, session).slice(0, 10) : [];
    const [latest] = requests;
    const first = latest && plan.shots.find((s) => s.store === latest.store && s.id === latest.first);
    // The newest command with a difference can belong to a previous request.
    // Keep it available by number, without treating the list as its approval preview.
    // The first picture can be taken before its request is recorded on a cold start.
    const older = id === undefined && (latest
      ? !first || Boolean(latest.next) || first.store !== plan.store || plan.shot.at < first.at
      : Boolean(session));
    if (!older) writeAtomic(preview, JSON.stringify({ id: plan.shot.id, places, sure, moving: shown?.moving ?? [] }));
    const now = new Map(plan.now.roots.map(({ root, tree }) => [root, tree]));
    const others = plan.shots.filter((shot) => shot.id !== plan.shot.id && !shot.roots.every(({ root, tree }) => now.get(root) === tree)).reverse();
    const list = requests.length ? ['최근 부탁 · 마지막 부탁 미리보기는 /lz undo last', ...requests.map((row) => requestLine(row, plan.shots, plan)), editNotice] : [];
    const chat = Boolean(session);
    const approval = older ? [`이 명령을 되돌리려면 /lz undo ${plan.shot.id}로 먼저 확인한다.`]
      : ['목록을 확인하고 되돌리려면 아래 한 줄을 직접 입력한다.', `/lz undo ${plan.shot.id} --yes`, '한 파일의 차이 보기: lazyel undo ' + plan.shot.id + ' --show <파일>'];
    return [...missedLines(missed), ...(chat && list.length ? [...list, '', '명령별 미리보기'] : []), `${plan.shot.id} (${ago(Date.now() - plan.shot.at)}), 이 명령 바로 앞: ${plan.shot.line}`,
      ...(changes ? described(plan) : ['찍어 둔 것은 모두 지금과 같다. 되돌릴 것이 없다', ...described(plan)]),
      ...(changes ? approval : []),
      ...(!chat ? list : []),
      ...(id === undefined && others.length ? ['그 전에 찍은 것:', ...others.slice(0, 10).map((shot) => `  ${shot.id} (${ago(Date.now() - shot.at)}) ${oneLine(shot.line, 80)}`)] : [])].join('\n');
  }
  if (!shown || (shown.sure && !sure)) throw new UsageError('undo: 먼저 지금의 목록을 본다. lazyel undo로 다시 본다');
  const changed = [...new Set([...Object.keys(places), ...Object.keys(shown.places)])].filter((path) => places[path] !== shown.places[path]);
  // One that changes by itself (a log of a running server) would never let anybody go back: found changed a second time it
  // is left as it is. Half a Git history is none.
  const known = new Set(shown.moving);
  if (changed.some((path) => !known.has(path) || inGit(path.replaceAll('\\', '/')))) {
    writeAtomic(preview, JSON.stringify({ ...shown, places: {}, moving: [...new Set([...known, ...changed])] }));
    throw new UsageError(`undo: 목록을 본 뒤에 파일이 바뀌었다: ${few(changed, 5)}. lazyel undo ${id}로 다시 본다. 쓰는 중인 파일이라 그 사이 또 바뀌면 그 파일은 그대로 두고 나머지를 되돌린다`);
  }
  if (!changes) return '찍어 둔 것은 모두 지금과 같다. 되돌린 것이 없다';
  const { id: back, stayed, done } = goBack(ctx, plan, command, new Set(changed));
  rmSync(preview, { force: true });
  const aside = [...(stayed.length ? [`그 사이 누가 바꾸어 그대로 둔 것: ${few(stayed)}`] : []), ...plan.parts.flatMap(outside)];
  return [`${done}곳을 되돌리고, 찍어 둔 내용과 권한이 그때와 같은지 다시 읽어 확인했다.${aside.length ? ' 아래는 거기에 들지 않는다.' : ''}`, ...aside.map((line) => `- ${line}`),
    back ? `이것을 다시 무르려면: /lz undo ${back}` : '바로 앞 상태를 찍지 못해 이것은 다시 무를 수 없다'].join('\n');
}

// Takes the state before, goes back, and looks whether it is the state that was asked for. `skip`: paths to leave alone.
// Returns the id of the state before (null where there was no room for it) and the places that were left as somebody else
// has made them meanwhile.
export function goBack(ctx, plan, why, skip = new Set()) {
  return taking(plan.store, 30_000, () => {
    let back = null;
    if (backKept(plan)) try { back = record(plan.store, plan.now, `${why} (되돌리기 바로 앞)`).id; } catch { /* no room: said in the list */ }
    checkObjects(plan);
    const work = plan.parts.map((part) => going(plan.store, part, skip));
    for (const one of work) one.checkGit();
    for (const one of work) one.run();
    const stayed = work.flatMap(({ stayed: rels }) => [...rels]), failed = work.flatMap(({ failed: rels }) => rels);
    const again = planOf(ctx, plan.shot.id);
    const left = again.parts.flatMap(({ rows, made }, i) => [...rows.map(([rel]) => rel), ...made.keys()].filter((rel) => !work[i].aside(rel)));
    if (left.length) throw new UsageError(`undo: ${left.length}곳을 되돌리지 못했다 (${few([...new Set([...failed, ...left])], 5)}). 그 파일을 쓰는 프로그램을 닫고 lazyel undo ${plan.shot.id}부터 다시 한다.${back ? ` 되돌리기 바로 앞: ${back}` : ''}`);
    return { id: back, stayed, done: Object.keys(placesOf(plan)).length - stayed.length };
  });
}
export const planBack = planOf;

// Nothing is touched unless all that is needed is there and is what it was.
function checkObjects({ store, parts }) {
  for (const { rows } of parts) for (const [rel, was, now] of rows) {
    if (was?.[1] !== 'f' || (now?.[1] === 'f' && now[3] === was[3])) continue;
    let hash = null;
    try { hash = withFile(objectAt(store, was[3]), 'r', (fd) => hashOf(fd)); } catch { /* gone */ }
    if (hash !== was[3]) throw new UsageError(`undo: 찍어 둔 ${JSON.stringify(rel)}이 상했다. 아무것도 바꾸지 않았다`);
  }
}

// The work in one root. Right before a place is changed it is looked at once more: what is no longer as the plan saw it
// was written by somebody else, and stays.
function going(store, { root, rows, made, mode, stamps, outer }, skip) {
  const win = process.platform === 'win32', opened = new Map(), stayed = new Set(), failed = [], own = new Set();
  // Every folder on the way is a folder and no link: a link would lead the work out of the project. One that was shut is
  // opened for the work and closed after it.
  const wayTo = (rel) => {
    const parts = rel.split('/').slice(0, -1);
    for (let n = 0; n <= parts.length; n += 1) {
      const dir = at(root, parts.slice(0, n).join('/')), stat = lstatOf(dir);
      if (!stat?.isDirectory()) throw Object.assign(new Error('no folder'), { code: 'ENOTDIR' });
      openFolder(dir, stat);
    }
  };
  // On Windows a folder has no mode but a mark that keeps it from being removed.
  const shut = (mode) => (win ? !(mode & 0o200) : (mode & 0o700) !== 0o700);
  const openFolder = (dir, stat) => { if (shut(stat.mode)) { opened.set(dir, opened.get(dir) ?? stat.mode & 0o7777); chmodSync(dir, stat.mode & 0o7777 | 0o700); } };
  const asPlanned = (rel, now) => {
    const stat = lstatOf(at(root, rel));
    // Gone meanwhile: nothing is there to be lost.
    if (!stat) return true;
    if (!now) return false;
    if (now[1] === 'd') return stat.isDirectory();
    const stamp = stamps.get(rel);
    return stamp === stampOf(stat) || (own.has(stat.ino) && stamp?.startsWith(`${looseStamp(stat)}:`));
  };
  // `work(path, fits)`: `fits()` is asked last before the change and ends the work with false where the place is not as planned.
  const attempt = (rel, now, work) => {
    if (skip.has(at(root, rel))) { stayed.add(rel); return false; }
    // What could not be cleared away is still in the way.
    if (failed.includes(rel)) return false;
    const fits = () => { if (asPlanned(rel, now)) { const stat = lstatOf(at(root, rel)); if (stat) own.add(stat.ino); return true; } stayed.add(rel); return false; };
    for (let tries = 0; ; tries += 1) {
      try { wayTo(rel); return work(at(root, rel), fits) !== false; } catch (error) {
        // A virus scanner or an editor on Windows lets go of a file a moment later.
        if (tries < 5 && ['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) { pause(20 * (tries + 1)); continue; }
        const full = error.code === 'ENOTEMPTY' || error.code === 'EEXIST';
        if (full && !failed.some((one) => one.startsWith(`${rel}/`))) stayed.add(rel);
        else if (error.code !== 'ENOENT') failed.push(rel);
        return false;
      }
    }
  };
  const relOf = (path) => relative(root, path).split(sep).join('/');
  const besides = (path) => join(dirname(path), `.lz-undo-${process.pid}-${randomBytes(4).toString('hex')}`);
  // A file with one name is written into: its tags, its other marks and its owner stay. One with several names is not, as
  // another name of it may be anywhere: a new file takes its place. So does it where writing ends half way.
  const swapIn = (path, fits, make, { into = false } = {}) => {
    const temp = besides(path);
    try {
      make(temp);
      if (!fits()) return false;
      const written = into ? writeInto(path, temp, fits) : null;
      if (written !== null) return written;
      const stat = win ? lstatOf(path) : null;
      if (!stat?.isFile() || stat.mode & 0o200) { renameSync(temp, path); return true; }
      // Windows puts nothing in the place of a read-only file, and lets its name be changed.
      const aside = besides(path);
      renameSync(path, aside);
      try { renameSync(temp, path); } catch (error) { renameSync(aside, path); throw error; }
      dropFixed(aside, stat);
      return true;
    } finally { rmSync(temp, { force: true }); }
  };
  // null where nothing was written, or not all of it; false where somebody else has made the file what it is.
  const writeInto = (path, temp, fits) => {
    const stat = lstatOf(path);
    if (!stat?.isFile() || stat.nlink !== 1) return null;
    try {
      if (!(stat.mode & 0o200)) chmodSync(path, stat.mode & 0o7777 | 0o600);
      return withFile(path, constants.O_RDWR | (constants.O_NOFOLLOW ?? 0), (fd) => {
        if (!fits()) return false;
        // Somebody who saves by putting a new file there keeps it: what is open here is then nobody's.
        if (fstatSync(fd).ino !== lstatOf(path)?.ino) { stayed.add(relOf(path)); return false; }
        withFile(temp, 'r', (from) => hashOf(from, () => {}, fd));
        ftruncateSync(fd, statSync(temp).size);
        fchmodSync(fd, statSync(temp).mode & 0o7777);
        return true;
      });
    } catch { return null; }
  };
  const putCopy = (was) => (path, fits) => swapIn(path, fits, (temp) => { copyFileSync(objectAt(store, was[3]), temp, CLONE | constants.COPYFILE_EXCL); chmodSync(temp, was[2]); }, { into: true });
  const putFile = (rel, was, now) => {
    const fresh = !now || now[3] !== was[3] || now[4] !== was[4] && now[4] !== undefined || outer.has(rel) && now[2] !== was[2];
    if (fresh) return putCopy(was);
    return (path, fits) => { if (now[2] === was[2]) return true; if (!fits()) return false; chmodSync(path, was[2]); return true; };
  };
  // Another name of a file that is back already.
  const joinTo = (first, was) => (path, fits) => {
    const from = at(root, first), a = lstatSync(from, { bigint: true, throwIfNoEntry: false }), b = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (a && b && a.ino === b.ino && a.dev === b.dev) return true;
    if (!a?.isFile()) return putCopy(was)(path, fits);
    return swapIn(path, fits, (temp) => linkSync(from, temp));
  };
  return {
    stayed, failed,
    aside: (rel) => [...stayed].some((one) => rel === one || rel.startsWith(`${one}/`) || one.startsWith(`${rel}/`)),
    // Half a history is none: it goes back as a whole or not at all.
    checkGit() {
      for (const [rel, , now] of rows) if (inGit(rel) && !asPlanned(rel, now)) throw new UsageError('undo: 그 사이에 Git 기록이 바뀌었다. 아무것도 바꾸지 않았다. lazyel undo로 다시 본다');
    },
    run() {
      if (!lstatOf(root)) mkdirSync(root, { recursive: true });
      for (const [rel, looks] of made) attempt(rel, ['', 'd'], (path) => { if (looksOf(path) !== looks) { stayed.add(rel); return false; } rmSync(path, { recursive: true, force: true }); return true; });
      const gone = rows.filter(([, was, now]) => now && was?.[1] !== now[1]);
      for (const [rel, , now] of gone) if (now[1] !== 'd') attempt(rel, now, (path, fits) => {
        if (!fits()) return false;
        const stat = lstatOf(path);
        if (stat?.isDirectory()) { openFolder(path, stat); rmdirSync(path); return true; }
        if (win && stat?.isFile() && !(stat.mode & 0o200)) dropFixed(path, stat); else unlinkSync(path);
        return true;
      });
      for (const [rel, , now] of gone.toReversed()) if (now[1] === 'd') attempt(rel, now, (path, fits) => { if (!fits()) return false; openFolder(path, lstatSync(path)); rmdirSync(path); return true; });
      for (const [rel, was, now] of rows) if (was?.[1] === 'd' && now?.[1] !== 'd') attempt(rel, null, (path, fits) => { if (!fits()) return false; mkdirSync(path, { mode: 0o700 }); return true; });
      // What is left of `now` once a thing of another type is out of the way.
      const still = (was, now) => (was[1] === now?.[1] ? now : null), files = rows.filter(([, was]) => was?.[1] === 'f'), bad = new Set();
      for (const [rel, was, now] of files) if ((was[4] ?? rel) === rel && !attempt(rel, still(was, now), putFile(rel, was, still(was, now)))) bad.add(rel);
      for (const [rel, was, now] of files) if ((was[4] ?? rel) !== rel) attempt(rel, still(was, now), bad.has(was[4]) ? putCopy(was) : joinTo(was[4], was));
      for (const [rel, was, now] of rows) if (was?.[1] === 'l') attempt(rel, still(was, now), (path, fits) => {
        if (!fits()) return false;
        if (lstatOf(path)) unlinkSync(path);
        symlinkSync(was[3], path, win ? linkKind(was[3], dirname(path)) : undefined);
        return true;
      });
      const modes = new Map(opened);
      for (const [rel, was] of rows) if (was?.[1] === 'd' && !stayed.has(rel)) modes.set(at(root, rel), was[2]);
      if (modes.has(root)) modes.set(root, mode);
      // Behind a folder that is shut nothing can be reached: all are opened from the top, and shut from the deepest.
      const deepest = [...modes].sort(([a], [b]) => b.length - a.length);
      for (const [dir] of deepest.toReversed()) try { openFolder(dir, lstatSync(dir)); } catch { /* said below */ }
      for (const [dir, bits] of deepest) try { if (lstatOf(dir)?.isDirectory()) chmodSync(dir, bits); } catch (error) { if (error.code !== 'ENOENT') failed.push(dir); }
    },
  };
}

// Windows removes no name of a read-only file. The mark is the file's: where it has other names it is put back.
function dropFixed(path, stat) {
  withFile(path, 'r', (fd) => {
    chmodSync(path, 0o600);
    unlinkSync(path);
    if (stat.nlink > 1) fchmodSync(fd, stat.mode & 0o7777);
  });
}

// Windows tells a junction, which anybody may make, from a link to a folder and a link to a file. A junction is read with a
// backslash at its end.
const linkKind = (to, from) => (/^[A-Za-z]:\\.*\\$/.test(to) ? 'junction' : statSync(resolve(from, to), { throwIfNoEntry: false })?.isDirectory() ? 'dir' : 'file');

const SHOW_MAX = 8 * MIB;
function shownChange({ store, parts }, file) {
  for (const { root, rows, lost } of parts) {
    const named = file.replaceAll('\\', '/').replace(/^\.\//, ''), row = rows.find(([rel]) => rel === named);
    const unkept = lost.find(([rel]) => rel === named);
    if (unkept) return `${JSON.stringify(named)}: 그때 것을 찍지 못했다(${unkept[1]})`;
    if (!row) continue;
    const [rel, was, now] = row;
    if (was?.[1] !== 'f') return was ? `${JSON.stringify(rel)}: 그때는 ${was[1] === 'd' ? '폴더' : `링크(${was[3]})`}였다` : `${JSON.stringify(rel)}: 그때는 없던 것이다`;
    const before = objectAt(store, was[3]);
    if (sizeOf(before) > SHOW_MAX) return `${JSON.stringify(rel)}: 그때 ${sizeOf(before).toLocaleString('en')}바이트였다. 커서 내용은 보이지 않는다`;
    if (now?.[1] !== 'f') return [`${JSON.stringify(rel)}: ${now ? '지금은 다른 것이거나 읽을 수 없다' : '지금은 없다'}. 그때 내용:`, shownText(readFileSync(before))].join('\n');
    const told = runGit(store, ['diff', '--no-index', '--no-color', '--no-ext-diff', '--no-textconv', '--', before, at(root, rel)]);
    const text = told.stdout.split('\n').slice(4).join('\n');
    return [`${JSON.stringify(rel)}: -는 그때, +는 지금`, text ? oneScreen(redactSecrets(text).text) : '내용의 차이를 보일 수 없다'].join('\n');
  }
  throw new UsageError('undo: 그 파일은 그때와 같거나 없다. lazyel undo 목록에 나온 이름을 쓴다');
}
const oneScreen = (text) => { const lines = text.split('\n'); return lines.length > 200 ? [...lines.slice(0, 200), `… 외 ${lines.length - 200}줄`].join('\n') : text; };
const shownText = (bytes) => (bytes.includes(0) ? `(글이 아닌 파일, ${bytes.length.toLocaleString('en')}바이트)` : oneScreen(redactSecrets(bytes.toString('utf8')).text));
