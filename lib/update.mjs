// `lazyel check | update | rollback`: the installed plugin copy against the stable release tags.
// This file is the only core path that reaches the network, and only through `git` the user's own
// credentials already serve (a private repository needs `gh auth setup-git` or a key). Hooks and the
// doctor never import it; a session start leaves `update daily` running as a process of its own.
// Nothing here touches the Lazyel home's state (scores, pending bundle, ledgers): only `update-check.json`, `update.lock`, `staging/`, the `versions/` folder of kept
// copies and its keep record `versions.json`. The plugin folder itself is only replaced when it is
// a Lazyel copy (`plugin.json` named `lazyel`); anything else there is refused untouched.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, cpSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, win32 } from 'node:path';
import { UsageError, alive, compareVersions, oldPlugins, readJson, takeOverLock, writeAtomic } from './util.mjs';
import { gitExecutable, gitItself } from './win-acl.mjs';

// After an install the new copy applies the pending bundle with its own code.
export function applyPendingWith(pluginDir, home) {
  const result = spawnSync(process.execPath, [join(pluginDir, 'bin', 'lazyel'), 'loop', 'apply', '--release'], { encoding: 'utf8', env: { ...process.env, LAZYEL_HOME: home, LAZYEL_CHECK: '' }, timeout: 60_000 });
  return (result.stdout || result.stderr || '').trim().split('\n').filter(Boolean).map((line) => `대기 묶음: ${line}`).join('\n') || null;
}

// As long as the numbers the notice prints (lib/release-notice.mjs), so that a date is no release.
export const STABLE = /^v(\d{1,4}\.\d{1,3}\.\d{1,3})$/;
const SKIP = new Set(['.git', 'node_modules', '.lazyel']);
const expand = (path) => resolve(String(path).replace(/^~(?=$|[\\/])/, homedir()));
// Missing, unreadable or broken JSON reads as `fallback`.
const readJsonOr = (path, fallback) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return fallback; } };

// What git is handed. "owner/repo" is always GitHub: a folder of that name in the current directory
// must never become the release source. A local release repository is spelled as a file:// URL or an
// absolute path. Anything else, and anything git could read as an option, is refused.
export function remoteUrl(remote) {
  const value = String(remote ?? '');
  const refuse = () => { throw new UsageError(`update.remote를 쓸 수 없다: ${JSON.stringify(value)}. owner/repo, https://, git@, file://, 절대 경로만 받는다`, 3); };
  if (!value || value.startsWith('-') || /[\x00-\x1f\x7f]/.test(value)) refuse();
  const ownerRepo = /^([A-Za-z0-9][\w.-]*)\/([\w.-]+)$/.exec(value);
  if (ownerRepo) return ownerRepo[2] === '.' || ownerRepo[2] === '..' ? refuse() : `https://github.com/${value}.git`;
  if (/^https:\/\/[^\s/]+\/\S+$/.test(value) || /^git@[A-Za-z0-9][\w.-]*:\S+$/.test(value) || /^file:\/\/\/\S*$/.test(value)) return value;
  if (isAbsolute(value) || win32.isAbsolute(value) && /^[A-Za-z]:[\\/]/.test(value)) return value;
  return refuse();
}

export function settings(config) {
  const update = config.update ?? {};
  return { remote: update.remote, pluginDir: expand(update.pluginDir), keep: update.keep ?? 3 };
}

// git never runs in the caller's folder: that folder's repository config (insteadOf, hooks) or a
// same-named local repository must not decide what is fetched. No GIT_* variable of the caller
// reaches it either (GIT_CONFIG_COUNT/KEY/VALUE and GIT_CONFIG_PARAMETERS carry config, GIT_SSH and
// GIT_SSH_COMMAND pick the program that talks to a git@ remote); only GIT_ASKPASS, which answers a
// credential prompt and cannot change the source, stays. The system config is not read. The user's
// ~/.gitconfig still is (credential helpers, keys); a URL rewrite there is caught by `sameSource`.
export function gitEnv(env = process.env) {
  const kept = Object.fromEntries(Object.entries(env).filter(([key]) => !/^GIT_/i.test(key) || key.toUpperCase() === 'GIT_ASKPASS'));
  return { ...kept, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1' };
}

const GIT = gitExecutable();
const git = (args, options = {}) => (options.quiet
  // A check nobody waits for: no window asks for a password, and git ends in time. Its transport may
  // outlive it, until the other side hangs up.
  ? spawnSync(gitItself(GIT), ['-c', 'core.fsmonitor=false', '-c', 'http.lowSpeedLimit=1', '-c', 'http.lowSpeedTime=20', ...args], {
    encoding: 'utf8', cwd: tmpdir(), windowsHide: true, timeout: options.quiet, killSignal: 'SIGKILL',
    env: { ...gitEnv(), GIT_ASKPASS: '', SSH_ASKPASS: '', GCM_INTERACTIVE: 'never' },
  })
  : spawnSync(GIT, ['-c', 'core.fsmonitor=false', ...args], { encoding: 'utf8', env: gitEnv(), cwd: options.cwd ?? tmpdir(), windowsHide: true }));

function mustGit(args, what, options) {
  const result = git(args, options);
  if (result.status !== 0 || result.error) {
    const detail = (result.stderr || result.error?.message || '').trim().split('\n').at(-1);
    throw new UsageError(`${what} 실패: ${detail}. 비공개 저장소면 git이 쓸 인증(gh auth setup-git 또는 SSH 키)을 확인한다`, 3);
  }
  return result.stdout;
}

// `url.<x>.insteadOf` (in ~/.gitconfig or anywhere git still reads) silently fetches from somewhere
// else while every message shows the configured URL. git expands the rewrite itself here.
export function sameSource(url, options) {
  const used = mustGit(['ls-remote', '--get-url', '--', url], '원격 주소 확인', options).trim();
  if (used !== url) {
    throw new UsageError(`git 설정의 주소 바꾸기(url.*.insteadOf)가 업데이트 원천을 바꾼다: ${url} → ${used}. 받지 않았다. git config --show-origin --get-regexp '^url\\.'로 찾아 지운 뒤 다시 한다`, 3);
  }
  return url;
}

export function stableTags(remote, options) {
  const out = mustGit(['ls-remote', '--tags', '--refs', '--', sameSource(remoteUrl(remote), options)], '태그 목록 읽기', options);
  return out.split('\n').map((line) => line.split('refs/tags/')[1]).filter((tag) => tag && STABLE.test(tag))
    .sort((a, b) => compareVersions(b.slice(1), a.slice(1)));
}

export function installedVersion(pluginDir) {
  try { return readJson(join(pluginDir, 'plugin.json')).version; } catch { return null; }
}

const isLazyelCopy = (dir) => { try { return readJson(join(dir, 'plugin.json')).name === 'lazyel'; } catch { return false; } };

// A wrong `update.pluginDir` (say the parent plugins folder) must not be moved into `versions/`.
function assertPluginDir(pluginDir) {
  if (existsSync(pluginDir) && !isLazyelCopy(pluginDir)) {
    throw new UsageError(`설치 폴더가 Lazyel 사본이 아니다(plugin.json의 name이 lazyel이 아님): ${pluginDir}. update.pluginDir을 확인한다. 아무것도 옮기지 않았다`, 3);
  }
}

const cachePath = (home) => join(home, 'update-check.json');

// Compare only. Writes the result to the Lazyel home so SessionStart can mention a new release
// without any network.
export function check({ config, home, now = Date.now(), quiet = 0 }) {
  const { remote, pluginDir } = settings(config);
  const url = remoteUrl(remote);
  const tags = stableTags(remote, { quiet });
  const latest = tags[0]?.slice(1) ?? null;
  const installed = installedVersion(pluginDir);
  const newer = Boolean(latest && (!installed || compareVersions(latest, installed) > 0));
  const ahead = Boolean(latest && installed && compareVersions(installed, latest) > 0);
  const result = { at: new Date(now).toISOString(), remote, remoteUrl: url, pluginDir, installed, latest, newer, ahead, tags };
  mkdirSync(home, { recursive: true });
  writeAtomic(cachePath(home), `${JSON.stringify({ at: result.at, latest, installed }, null, 2)}\n`);
  return result;
}

// On a Mac without the developer tools /usr/bin/git is a stand-in that opens an install window.
const gitWouldAsk = () => process.platform === 'darwin'
  && (process.env.PATH ?? '').split(':').find((dir) => existsSync(join(dir, 'git'))) === '/usr/bin'
  && spawnSync('/usr/bin/xcode-select', ['-p']).status !== 0;

// The check a session start leaves running (lib/release-notice.mjs). Offline, no git, a slow or
// refused remote: the last record stays, nothing is said, and tomorrow is the next try.
export function dailyCheck({ config, home, limit = 30_000 }) {
  if (!config.update?.auto_check || gitWouldAsk()) return 0;
  try { check({ config, home, quiet: limit }); } catch { /* `lazyel update check` shows the reason */ }
  return 0;
}

// The doctor of a fetched copy is that copy's own code: it runs with only what it needs, never the
// caller's tokens or other secrets.
const DOCTOR_ENV = new Set(['PATH', 'HOME', 'USERPROFILE', 'TMPDIR', 'TEMP', 'TMP', 'SYSTEMROOT']);
export function doctorEnv(home, env = process.env) {
  const kept = Object.fromEntries(Object.entries(env).filter(([key]) => DOCTOR_ENV.has(key.toUpperCase())));
  return { ...kept, LAZYEL_HOME: home, LAZYEL_CHECK: '' };
}

export function runDoctorIn(dir, home) {
  const result = spawnSync(process.execPath, [join(dir, 'bin', 'lazyel'), 'doctor', '--json'], { cwd: dir, encoding: 'utf8', env: doctorEnv(home), timeout: 120_000 });
  try {
    const parsed = JSON.parse(result.stdout);
    const failures = parsed.checks.filter((c) => c.level === 'FAIL').map((c) => `${c.id}: ${c.message}`);
    if (result.status !== 0 && !failures.length) failures.push(`doctor 종료 ${result.status ?? result.signal ?? result.error?.message}`);
    return { ok: result.status === 0 && parsed.ok === true, fail: parsed.fail, failures };
  } catch {
    return { ok: false, fail: null, failures: [`doctor가 돌지 않았다 (종료 ${result.status}): ${(result.stderr || '').trim().split('\n').at(-1) ?? ''}`] };
  }
}

// Kept copies and staged copies live in the Lazyel home, never next to the plugin, so the host
// does not load them.
const versionsDir = (home) => join(home, 'versions');
const keptRecordPath = (home) => join(home, 'versions.json');
const stagingDir = (home) => join(home, 'staging');
const lockPath = (home) => join(home, 'update.lock');

// A rename across volumes (the plugin folder and the Lazyel home on different disks) becomes a
// copy then delete; the plugin folder is briefly absent while that copy runs. A failure after the
// rename was refused is never a plain rename error: a half-done move must not read as "busy, wait".
function move(from, to, rename = renameSync, remove = rmSync) {
  // A relative installation link would resolve against versions/ after a
  // rename. Preserve its actual destination without moving the user's tree.
  if (lstatSync(from).isSymbolicLink() && !isAbsolute(readlinkSync(from))) {
    symlinkSync(realpathSync.native(from), to, 'dir');
    try { remove(from); } catch (error) { rmSync(to); throw error; }
    return;
  }
  try { rename(from, to); return; } catch (error) { if (error.code !== 'EXDEV') throw error; }
  // Without a filter, Node 22 on Windows copies in native code that drops files under a non-ASCII path (nodejs/node#61878).
  try { cpSync(from, to, { recursive: true, verbatimSymlinks: true, filter: () => true }); } catch (error) {
    rmSync(to, { recursive: true, force: true });
    throw Object.assign(new Error(`다른 디스크로 복사하지 못했다(${error.code ?? error.message}): ${from} → ${to}`), { code: 'EXDEV_COPY', cause: error });
  }
  try { remove(from, { recursive: true, force: true }); } catch (error) {
    throw Object.assign(new Error(`다른 디스크로 복사한 뒤 원본을 다 지우지 못했다(${error.code ?? error.message}): ${from}`), { code: 'EXDEV_PARTIAL', cause: error });
  }
}

function newStaging(home, kind) {
  mkdirSync(stagingDir(home), { recursive: true });
  return join(stagingDir(home), `${kind}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`);
}

// One update at a time. A lock whose process is gone, or older than STALE_MS, is taken over.
const STALE_MS = 30 * 60_000;

class UpdateBusy extends UsageError {}

function takeLock(home, finishing = false) {
  mkdirSync(home, { recursive: true });
  const path = lockPath(home);
  const token = randomBytes(8).toString('hex');
  for (let attempt = 0; ; attempt++) {
    try {
      const fd = openSync(path, 'wx', 0o600);
      try { writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token })); } finally { closeSync(fd); }
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let raw = null;
      let held = null;
      try { raw = readFileSync(path, 'utf8'); held = JSON.parse(raw); } catch { /* being written, or broken */ }
      let age = 0;
      try { age = Date.now() - (Date.parse(held?.at) || statSync(path).mtimeMs); } catch { continue; }
      const stale = held ? !Number.isInteger(held.pid) || !alive(held.pid) || age > STALE_MS : age > 10_000;
      if (attempt > 0 || !stale) {
        throw new UpdateBusy(`다른 lazyel update가 진행 중이다 (pid ${held?.pid ?? '?'}, 시작 ${held?.at ?? '?'}). 끝난 뒤 다시 한다. 멈춘 것이 확실하면 ${path}를 지운다`, 3);
      }
      if (raw !== null) takeOverLock(path, raw);
    }
  }
  const release = () => {
    try { if (JSON.parse(readFileSync(path, 'utf8')).token === token) rmSync(path, { force: true }); } catch { /* gone */ }
  };
  try {
    readKept(home); // Check before touching staging, the installation or any backup.
    // Only fresh installs are disposable. A back-* folder may be the sole kept copy.
    const waiting = readPending(home, finishing)?.staged;
    if (existsSync(stagingDir(home))) {
      for (const name of readdirSync(stagingDir(home))) {
        const path = join(stagingDir(home), name);
        if (name.startsWith('new-') && path !== waiting && !(finishing && !waiting)) rmSync(path, { recursive: true, force: true });
      }
    }
    return release;
  } catch (error) {
    release();
    throw error;
  }
}

// The order of kept copies is the order they were kept, recorded here; a folder's mtime is its
// copy time, not its keep time.
function readKept(home) {
  const path = keptRecordPath(home);
  try {
    const record = JSON.parse(readFileSync(path, 'utf8'));
    if (record && typeof record === 'object' && !Array.isArray(record)
        && Object.values(record).every(e => Number.isSafeInteger(e?.seq) && e.seq > 0)) return record;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    if (!(error instanceof SyntaxError)) { error.path ??= path; throw error; }
  }
  throw new UsageError(`보관 순서를 읽을 수 없다. ${path}을 복구한 뒤 다시 한다. 복구할 수 없으면 이 파일만 지운다: 보관본은 그대로 남고 폴더 시각 순으로 읽는다`, 3);
}

function writeKept(home, record) {
  const present = existsSync(versionsDir(home)) ? new Set(readdirSync(versionsDir(home))) : new Set();
  const live = Object.fromEntries(Object.entries(record).filter(([name]) => present.has(name)));
  writeAtomic(keptRecordPath(home), `${JSON.stringify(live, null, 2)}\n`);
}

function recordKept(home, slot, entry = null) {
  const record = readKept(home);
  // A kept copy waiting in staging still precedes the copy we are keeping now.
  record[basename(slot)] = entry ?? {
    seq: Math.max(keptEntry(readPending(home)?.entry)?.seq ?? 0, ...Object.values(record).map((e) => e?.seq ?? 0)) + 1,
    at: new Date().toISOString(),
  };
  writeKept(home, record);
}

function forgetKept(home, slot) {
  const record = readKept(home);
  const entry = record[basename(slot)] ?? null;
  delete record[basename(slot)];
  writeKept(home, record);
  return entry;
}

function keepSlot(home, version) {
  mkdirSync(versionsDir(home), { recursive: true });
  let slot = join(versionsDir(home), version ?? 'unknown');
  while (existsSync(slot)) slot = join(versionsDir(home), `${version ?? 'unknown'}-${randomBytes(4).toString('hex')}`);
  return slot;
}

// Newest kept first. Only Lazyel copies count; copies kept before the record existed come last.
function storedVersions(home) {
  const dir = versionsDir(home);
  if (!existsSync(dir)) return [];
  const record = readKept(home);
  return readdirSync(dir).map((name) => join(dir, name)).filter(isLazyelCopy)
    .map((path) => ({ name: basename(path), path, version: installedVersion(path), seq: record[basename(path)]?.seq ?? null, at: statSync(path).mtimeMs }))
    .sort((a, b) => (a.seq === null) - (b.seq === null) || (b.seq ?? 0) - (a.seq ?? 0) || b.at - a.at);
}

// A lost pending record can leave the only copy in staging. Offer it after
// recorded versions, without moving it on a read or pruning it on update.
export function listKept(home) {
  const kept = storedVersions(home), dir = stagingDir(home);
  if (!existsSync(dir)) return kept;
  const pending = readPending(home, true);
  const orphans = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const name = entry.name, path = join(dir, name);
    if (!(entry.isDirectory() || entry.isSymbolicLink()) || !name.startsWith('back-') || !isLazyelCopy(path)) continue;
    const version = installedVersion(path);
    if (!version || (pending?.staged === path && pending.version === version && pending.pluginDir
        && typeof pending.restore === 'string' && directChild(versionsDir(home), pending.restore))) continue;
    orphans.push({ name, path, version, seq: null, at: statSync(path).mtimeMs, orphan: true });
  }
  // No keep sequence survives for these copies. Use the same fallback
  // as for legacy slots, after exhausting the normal rollback choices.
  return kept.concat(orphans.sort((a,b) => b.at - a.at));
}

// Deletes only Lazyel copies beyond `keep`, never the copy just kept.
function prune(home, keep, justKept = null) {
  const pruned = [], warnings = [];
  const warn = (path, error) => warnings.push({ path, reason: error.code ?? error.message });
  try {
    for (const entry of storedVersions(home).slice(keep)) {
      if (entry.path === justKept) continue;
      try {
        rmSync(entry.path, { recursive: true, force: true });
        pruned.push(entry.name);
      } catch (error) {
        warn(entry.path, error);
      }
    }
    if (pruned.length) writeKept(home, readKept(home));
  } catch (error) {
    warn(error.path ?? versionsDir(home), error);
  }
  return { pruned, ...(warnings.length && { pruneWarnings: warnings }) };
}

export function hostRunning(platform = process.platform) {
  if (platform !== 'darwin' && platform !== 'linux') return null;
  const result = spawnSync('pgrep', ['-f', 'Antigravity'], { encoding: 'utf8' });
  return result.error ? null : result.status === 0;
}

// Copies a source folder so that the copy stands on its own: a link to something inside it stays a
// relative link, and what a link outside it names is copied in its place. `open`: the folders whose
// copy led here, so that links leading round in a circle end in a refusal.
function copySource(source, to, open = []) {
  const root = realpathSync(source);
  if (open.includes(root)) throw new UsageError(`--from 폴더 밖을 가리키는 링크가 서로 돌고 돌아 복사할 수 없다: ${source}`);
  cpSync(root, to, { recursive: true, verbatimSymlinks: true, filter: (path, target) => {
    if (path === root) return true;
    if (SKIP.has(basename(path))) return false;
    if (!lstatSync(path).isSymbolicLink()) return true;
    const link = readlinkSync(path), named = resolve(dirname(path), link);
    if (!existsSync(named)) return true;
    const steps = relative(root, named).split(/[\\/]/);
    if (steps[0] === '..' || isAbsolute(relative(root, named)) || steps.some((step) => SKIP.has(step))) copySource(path, target, [...open, root]);
    else if (isAbsolute(link)) symlinkSync(relative(dirname(path), named) || '.', target, statSync(named).isDirectory() ? 'dir' : 'file');
    else return true;
    return false;
  } });
}

function stage(staging, pluginDir, { url, tag, from }) {
  if (from) {
    const source = expand(from);
    if (!existsSync(join(source, 'plugin.json'))) throw new UsageError(`--from 폴더에 plugin.json이 없다: ${source}`);
    if (resolve(source) === resolve(pluginDir)) throw new UsageError('--from 폴더가 설치 폴더와 같다');
    copySource(source, staging);
  } else {
    mustGit(['clone', '--quiet', '--depth', '1', '--branch', tag, '--', sameSource(url), staging], `${tag} 받기`, { cwd: dirname(staging) });
    rmSync(join(staging, '.git'), { recursive: true, force: true });
  }
}

// Swap `next` into `pluginDir`, keeping the current copy. If the doctor fails afterwards, the
// previous copy comes back. Returns what happened.
// A folder whose files are open (Windows while Antigravity runs) cannot be renamed.
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);
const pendingPath = (home) => join(home, 'update-pending.json');

// An I/O failure does not mean staging is disposable. Only an explicit
// finish may retire malformed JSON, with its existing "broken" diagnosis.
function readPending(home, finishing = false) {
  const path = pendingPath(home);
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT' || (finishing && error instanceof SyntaxError)) return null;
    if (error instanceof SyntaxError) throw new UsageError('update-pending.json이 깨졌다. lazyel update --finish로 대기 기록을 확인한다', 3);
    throw error;
  }
}

function clearStaging(path) {
  // A rollback moves its only copy. If restoration failed, listKept can
  // still recover it under either back-* or back-*-failed.
  if (basename(path).startsWith('back-')) return;
  for (const dir of [path, `${path}-failed`]) rmSync(dir, { recursive: true, force: true });
}

// `hold`: what a postponed swap must remember besides the copy (a deferred rollback: where its kept copy came from).
function swap({ home, pluginDir, next, keep, doctor, rename = renameSync, remove = rmSync, hold = {} }) {
  assertPluginDir(pluginDir);
  const previous = installedVersion(pluginDir);
  let kept = null;
  mkdirSync(dirname(pluginDir), { recursive: true });
  if (existsSync(pluginDir)) {
    kept = keepSlot(home, previous);
    try {
      move(pluginDir, kept, rename, remove);
    } catch (error) {
      if (error.code === 'EXDEV_PARTIAL') {
        // The whole copy reached `kept`; the plugin folder is partly deleted. Keep the copy on record.
        recordKept(home, kept);
        throw new UsageError(`설치 폴더를 옮기다 멈췄다(${error.message}). 이전 판 사본은 ${kept}에 온전히 있다. 안티를 끈 뒤 ${pluginDir}를 지우고 그 사본을 그 자리로 옮긴다`, 3);
      }
      if (!BUSY.has(error.code)) throw error;
      // Not silent: the new copy waits in the Lazyel home's staging until a person runs `lazyel update --finish`.
      dropPending(home, next);
      writeAtomic(pendingPath(home), `${JSON.stringify({ ...hold, staged: next, pluginDir, version: installedVersion(next), previous, at: new Date().toISOString(), reason: error.code }, null, 2)}\n`);
      return { status: 'staged', previous, staged: next, reason: error.code };
    }
    try { recordKept(home, kept); } catch (error) {
      move(kept, pluginDir);
      throw error;
    }
  }
  try {
    move(next, pluginDir, rename);
  } catch (error) {
    if (kept) { move(kept, pluginDir); forgetKept(home, kept); }
    throw error;
  }
  const after = doctor(pluginDir, home);
  if (!after.ok) {
    const failed = `${next}-failed`;
    move(pluginDir, failed);
    if (kept) { move(kept, pluginDir); forgetKept(home, kept); }
    return { status: 'rolled-back', previous, failures: after.failures, failedPath: failed };
  }
  dropPending(home, next); // Count a superseded rollback's copy against the retention limit too.
  return { status: 'installed', previous, kept, ...prune(home, keep, kept) };
}

// A direct child of a Lazyel home folder; a pending record pointing anywhere else is not ours.
const directChild = (dir, path) => {
  const inside = relative(dir, resolve(String(path ?? '')));
  return Boolean(inside) && !inside.startsWith('..') && !isAbsolute(inside) && !/[\\/]/.test(inside);
};
const inStaging = (home, path) => directChild(stagingDir(home), path);
const keptEntry = (entry) => (entry && Number.isInteger(entry.seq) ? { seq: entry.seq, at: String(entry.at ?? '') } : null);

// A deferred rollback's copy was taken out of `versions/`; when it is not swapped in, it goes back.
function restoreKept(home, pending, from) {
  if (typeof pending?.restore !== 'string' || !directChild(versionsDir(home), pending.restore)) return false;
  if (!existsSync(from)) return false;
  const slot = keepSlot(home, basename(pending.restore));
  move(from, slot);
  // A deferred swap is not a new keep event. Legacy slots had no
  // sequence and must stay behind all recorded versions.
  const entry = keptEntry(pending.entry);
  if (entry) recordKept(home, slot, entry);
  return true;
}

// Once an update or rollback has swapped, or a newer swap waits, an older postponed swap is void:
// running it later would put back a stale copy. Its staged copy goes (a kept copy back to `versions/`).
function dropPending(home, still = null) {
  const old = readPending(home);
  rmSync(pendingPath(home), { force: true });
  if (!old || !inStaging(home, old.staged) || old.staged === still) return;
  restoreKept(home, old, old.staged);
  clearStaging(old.staged);
}

// The swap a busy folder postponed, run only by `lazyel update --finish` (a person's command: the
// record and the staged copy live in the Lazyel home, which alone cannot vouch for them). A
// still-busy folder stays staged; another update holding the lock: nothing now. Never throws: a
// failure comes back as `failed` with its message.
export function finishStaged(options) {
  try { return finishPending(options); } catch (error) { return { status: 'failed', message: error?.message ?? String(error) }; }
}

function finishPending({ config, home, doctor = runDoctorIn, applyPending = null, rename = renameSync }) {
  if (!existsSync(pendingPath(home))) return null;
  let release;
  try { release = takeLock(home, true); } catch (error) { if (error instanceof UpdateBusy) return null; throw error; }
  let pending;
  try {
    pending = readPending(home, true);
    if (!pending || typeof pending !== 'object' || Array.isArray(pending)) {
      rmSync(pendingPath(home), { force: true });
      return { status: 'broken' };
    }
    const { keep, pluginDir } = settings(config);
    if (inStaging(home, pending.staged) && basename(pending.staged).startsWith('back-')
        && (typeof pending.restore !== 'string' || !directChild(versionsDir(home), pending.restore))) {
      return { status: 'failed', message: `복구 출처를 확인할 수 없어 ${pending.staged}에 보존했다` };
    }
    if (!inStaging(home, pending.staged) || resolve(String(pending.pluginDir ?? '')) !== pluginDir) {
      // The copy a rollback took from `versions/` is the only one of that version.
      if (inStaging(home, pending.staged)) restoreKept(home, pending, pending.staged);
      rmSync(pendingPath(home), { force: true });
      return { ...pending, status: 'ignored' };
    }
    if (!existsSync(pending.staged)) {
      rmSync(pendingPath(home), { force: true });
      return { ...pending, status: 'lost' };
    }
    if (!isLazyelCopy(pending.staged) || !pending.version || installedVersion(pending.staged) !== pending.version) {
      return { status: 'failed', message: `대기 사본의 이름 또는 판이 기록과 다르다. ${pending.staged}에 보존했다` };
    }
    const swapped = swap({ home, pluginDir, next: pending.staged, keep, doctor, rename, hold: { restore: pending.restore, entry: pending.entry } });
    if (swapped.status === 'staged') return { ...swapped, version: pending.version, pluginDir };
    // A deferred rollback whose copy failed the doctor here: that copy goes back to `versions/`.
    if (swapped.status === 'rolled-back') restoreKept(home, pending, swapped.failedPath);
    rmSync(pendingPath(home), { force: true });
    // The install a busy folder put off is the "next release" too; a put-off rollback is not.
    const applied = applyPending && swapped.status === 'installed' && !pending.restore ? applyPending(pluginDir) : null;
    return { ...swapped, version: swapped.status === 'installed' ? installedVersion(pluginDir) : pending.version, pluginDir, applied };
  } finally {
    try {
      if (pending?.staged && inStaging(home, pending.staged) && !existsSync(pendingPath(home))) clearStaging(pending.staged);
    } finally { release(); }
  }
}

export function update({ config, home, tag = null, from = null, doctor = runDoctorIn, applyPending = null, running = hostRunning, rename = renameSync, remove = rmSync }) {
  const { remote, pluginDir, keep } = settings(config);
  if (tag && !STABLE.test(tag) && !/^v\d+\.\d+\.\d+-[\w.]+$/.test(tag)) throw new UsageError(`--tag는 v<주>.<부>.<수> 꼴이다: ${tag}`);
  const url = from ? null : remoteUrl(remote);
  const source = from ? expand(from) : url;
  const release = takeLock(home);
  let staging = null;
  let waits = false;
  try {
    assertPluginDir(pluginDir);
    let target = tag;
    if (!from && !tag) {
      target = stableTags(remote)[0] ?? null;
      if (!target) throw new UsageError(`안정판 태그(v*)가 없다: ${url}`, 3);
    }
    const current = installedVersion(pluginDir);
    if (!from && current) {
      const order = compareVersions(target.slice(1), current);
      if (order === 0) return { status: 'current', version: current, pluginDir, source };
      // Only an explicit --tag goes down; the latest stable being older is not a reason to.
      if (!tag && order < 0) return { status: 'current', ahead: true, version: current, latest: target.slice(1), pluginDir, source };
    }
    staging = newStaging(home, 'new');
    stage(staging, pluginDir, { url, tag: target, from });
    const version = installedVersion(staging);
    if (!isLazyelCopy(staging)) return { status: 'refused', version, failures: ['plugin.json의 name이 lazyel이 아니다'], pluginDir, source };
    // The tag is what was asked for and compared; a copy that calls itself another version could be older.
    if (target && target !== `v${version}`) return { status: 'refused', version, failures: [`태그 ${target}의 plugin.json 버전이 ${version}이다`], pluginDir, source };
    const before = doctor(staging, home);
    if (!before.ok) return { status: 'refused', version, failures: before.failures, pluginDir, source };
    const swapped = swap({ home, pluginDir, next: staging, keep, doctor, rename, remove });
    if (swapped.status === 'staged') { waits = true; return { ...swapped, version, pluginDir, source }; }
    if (swapped.status !== 'installed') {
      dropPending(home);
      return { ...swapped, version, pluginDir, source };
    }
    const cache = cachePath(home);
    const seen = readJsonOr(cache, null); // none, or broken: `update check` writes it anew
    if (seen) writeAtomic(cache, `${JSON.stringify({ ...seen, installed: version }, null, 2)}\n`);
    // "Apply at the next release": an installed update is that moment.
    const applied = applyPending ? applyPending(pluginDir) : null;
    return { ...swapped, version, pluginDir, source, applied, hostRunning: running() };
  } finally {
    try { if (staging && !waits) clearStaging(staging); } finally { release(); }
  }
}

export function rollback({ config, home, expect = null, doctor = runDoctorIn, running = hostRunning, rename = renameSync }) {
  const { pluginDir, keep } = settings(config);
  const release = takeLock(home);
  let staging = null;
  let pick = null;
  let entry = null;
  let waits = false;
  try {
    assertPluginDir(pluginDir);
    const current = installedVersion(pluginDir);
    const kept = listKept(home);
    const want = expect ? expect.replace(/^v/, '') : null;
    // Two builds may carry one version number: with nothing but those kept, the last one replaced is the previous one.
    pick = want ? kept.find((e) => e.version === want) : kept.find((e) => e.version !== current) ?? kept[0];
    if (!pick) throw new UsageError(want ? `보관한 판에 ${want}가 없다 (보관: ${kept.map((e) => e.version).join(', ') || '없음'})` : '되돌릴 이전 판이 없다', 3);
    staging = newStaging(home, 'back');
    move(pick.path, staging);
    if (!pick.orphan) entry = forgetKept(home, pick.path);
    // A second busy swap needs a valid versions/ destination even for an orphan.
    const restore = pick.orphan ? keepSlot(home, pick.name) : pick.path;
    const swapped = swap({ home, pluginDir, next: staging, keep: keep + 1, doctor, rename, hold: { restore, entry } });
    if (swapped.status === 'staged') { waits = true; return { ...swapped, version: pick.version, pluginDir, source: pick.path }; }
    if (swapped.status !== 'installed') {
      dropPending(home);
      // The kept copy did not pass the doctor here: it goes back to where it was kept.
      move(swapped.failedPath, pick.path);
      if (entry) recordKept(home, pick.path, entry);
      return { ...swapped, version: pick.version, pluginDir, source: pick.path };
    }
    return { ...swapped, version: pick.version, pluginDir, source: pick.path, hostRunning: running() };
  } finally {
    try {
      // A partial cross-disk move may have reused the slot for another
      // build of the same version. Leave the backup in staging in that case.
      if (staging && !waits && existsSync(staging) && !existsSync(pick.path)) {
        move(staging, pick.path);
        if (entry) recordKept(home, pick.path, entry);
      }
    } finally { release(); }
  }
}

export function renderUpdate(result, say) {
  const old = result.pluginDir && oldPlugins(result.pluginDir);
  const restart = result.hostRunning ? ' Antigravity가 실행 중이다: 안티를 재시작한 뒤 적용된다.' : ' 새 대화부터 적용된다(실행 중이면 안티 재시작 후).';
  const from = result.source ? ` (받은 곳: ${result.source})` : '';
  switch (result.status) {
    case 'current':
      if (result.ahead) return say(`설치본 ${result.version}이 최신 안정판 ${result.latest}보다 새것이다. 내리지 않았다 (${result.pluginDir}${from}). 내리려면 lazyel update --tag v${result.latest}`);
      return say(`이미 최신 안정판 ${result.version}이 설치돼 있다 (${result.pluginDir}${from})`);
    case 'staged':
      say(`설치 폴더를 바꾸지 못했다(${result.reason}: 설치 폴더와 상위 폴더의 쓰기 권한, Antigravity의 파일 잠금을 확인한다). 새 판 ${result.version || '(판 번호 미상)'}은 ${result.staged}에 받아 두었다${from}`);
      say('아직 적용되지 않았다. 남은 일은 하나다: Antigravity를 완전히 끈 뒤 터미널(윈도우는 PowerShell)에 사람이 직접 아래 한 줄을 친다. 교체·doctor·자동 되돌림을 마저 한다');
      say(`node "${join(result.pluginDir, 'bin', 'lazyel')}" update --finish`);
      return 4;
    case 'lost': return say(`대기 중이던 새 판 폴더가 없어 교체를 취소했다: ${result.staged}`);
    case 'ignored': return say(`대기 기록이 Lazyel 스테이징 밖이나 다른 설치 폴더를 가리켜 무시하고 지웠다: ${result.staged}`);
    case 'broken': return say('대기 기록(update-pending.json)이 깨져 무시하고 지웠다. staging/의 복구 사본은 보존했다');
    case 'failed': say(`경고: 대기 중인 교체를 마치지 못했다 (${result.message}). lazyel update rollback 또는 lazyel update로 다시 맞춘다`); return 1;
    case 'refused':
      say(`설치하지 않았다: 새 판 ${result.version}이 설치 전 확인(doctor·이름·버전)을 통과하지 못했다. 기존 설치는 그대로다${from}`);
      for (const line of result.failures) say(`- ${line}`);
      return 1;
    case 'rolled-back':
      say(`설치 뒤 doctor가 실패해 이전 판 ${result.previous ?? '(없음)'}으로 자동 되돌렸다${from}`);
      for (const line of result.failures) say(`- ${line}`);
      return 1;
    default:
      say(`${result.pluginDir}: ${result.previous || (result.kept ? '판 번호 미상' : '(새 설치)')} → ${result.version || '판 번호 미상'}. doctor 통과.${restart}${from}`);
      if (result.kept) say(`이전 판 보관: ${result.kept} (되돌리기: lazyel update rollback${result.previous ? ` --expect v${result.previous}` : ''})`);
      if (result.pruned?.length) say(`오래된 보관 판 정리: ${result.pruned.join(', ')}`);
      for (const { path, reason } of result.pruneWarnings ?? []) say(`경고: 보관 판 정리 미완료 ${path} (${reason})`);
      if (result.applied) say(result.applied);
      if (old) say(`주의: ${old}`);
      return 0;
  }
}

export function renderCheck(result, say) {
  say(`설치본 ${result.installed ?? '없음'} (${result.pluginDir}), 최신 안정판 ${result.latest ?? '없음'} (${result.remoteUrl})`);
  if (!result.latest) return say('안정판 태그(v*)가 없어 비교하지 못했다. 아무것도 바꾸지 않았다');
  if (result.ahead) return say(`설치본이 최신 안정판보다 새것이다. 아무것도 바꾸지 않았다 (lazyel update도 내리지 않는다)`);
  return say(result.newer ? `새 판 v${result.latest} 있음 — lazyel update` : '최신이다. 아무것도 바꾸지 않았다');
}
