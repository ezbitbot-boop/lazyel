// `lazyel check | update | rollback`: the installed plugin copy against the stable release tags.
// This file is the only core path that reaches the network, and only through `git` the user's own
// credentials already serve (a private repository needs `gh auth setup-git` or a key). Hooks and the
// doctor never import it. Nothing here touches the Lazyel home's state (scores, pending bundle,
// ledgers): only `update-check.json`, `update.lock`, `staging/`, the `versions/` folder of kept
// copies and its keep record `versions.json`. The plugin folder itself is only replaced when it is
// a Lazyel copy (`plugin.json` named `lazyel`); anything else there is refused untouched.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, win32 } from 'node:path';
import { UsageError, compareVersions, readJson, writeAtomic } from './util.mjs';

// After an install the new copy applies the pending bundle with its own code.
export function applyPendingWith(pluginDir, home) {
  const result = spawnSync(process.execPath, [join(pluginDir, 'bin', 'lazyel'), 'loop', 'apply', '--release'], { encoding: 'utf8', env: { ...process.env, LAZYEL_HOME: home, LAZYEL_CHECK: '' }, timeout: 60_000 });
  return (result.stdout || result.stderr || '').trim().split('\n').filter(Boolean).map((line) => `대기 묶음: ${line}`).join('\n') || null;
}

export const STABLE = /^v(\d+\.\d+\.\d+)$/;
const SKIP = new Set(['.git', 'node_modules', '.lazyel']);
const expand = (path) => resolve(String(path).replace(/^~(?=$|[\\/])/, homedir()));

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
// same-named local repository must not decide what is fetched.
const git = (args, options = {}) => {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  return spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], { encoding: 'utf8', env, cwd: options.cwd ?? tmpdir() });
};

function mustGit(args, what, options) {
  const result = git(args, options);
  if (result.status !== 0 || result.error) {
    const detail = (result.stderr || result.error?.message || '').trim().split('\n').at(-1);
    throw new UsageError(`${what} 실패: ${detail}. 비공개 저장소면 git이 쓸 인증(gh auth setup-git 또는 SSH 키)을 확인한다`, 3);
  }
  return result.stdout;
}

export function stableTags(remote) {
  const out = mustGit(['ls-remote', '--tags', '--refs', '--', remoteUrl(remote)], '태그 목록 읽기');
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
export function check({ config, home, now = Date.now() }) {
  const { remote, pluginDir } = settings(config);
  const url = remoteUrl(remote);
  const tags = stableTags(remote);
  const latest = tags[0]?.slice(1) ?? null;
  const installed = installedVersion(pluginDir);
  const newer = Boolean(latest && (!installed || compareVersions(latest, installed) > 0));
  const ahead = Boolean(latest && installed && compareVersions(installed, latest) > 0);
  const result = { at: new Date(now).toISOString(), remote, remoteUrl: url, pluginDir, installed, latest, newer, ahead, tags };
  mkdirSync(home, { recursive: true });
  writeAtomic(cachePath(home), `${JSON.stringify({ at: result.at, latest, installed }, null, 2)}\n`);
  return result;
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
    return { ok: parsed.ok === true, fail: parsed.fail, failures: parsed.checks.filter((c) => c.level === 'FAIL').map((c) => `${c.id}: ${c.message}`) };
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
// copy then delete; the plugin folder is briefly absent while that copy runs.
function move(from, to, rename = renameSync) {
  try { rename(from, to); } catch (error) {
    if (error.code !== 'EXDEV') throw error;
    cpSync(from, to, { recursive: true });
    rmSync(from, { recursive: true, force: true });
  }
}

function newStaging(home, kind) {
  mkdirSync(stagingDir(home), { recursive: true });
  return join(stagingDir(home), `${kind}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`);
}

// One update at a time. A lock whose process is gone, or older than STALE_MS, is taken over.
const STALE_MS = 30 * 60_000;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };

function takeLock(home) {
  mkdirSync(home, { recursive: true });
  const path = lockPath(home);
  for (let attempt = 0; ; attempt++) {
    try {
      const fd = openSync(path, 'wx', 0o600);
      try { writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() })); } finally { closeSync(fd); }
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let held = null;
      try { held = JSON.parse(readFileSync(path, 'utf8')); } catch { /* being written, or broken */ }
      let age = 0;
      try { age = Date.now() - (Date.parse(held?.at) || statSync(path).mtimeMs); } catch { continue; }
      const stale = held ? !Number.isInteger(held.pid) || !alive(held.pid) || age > STALE_MS : age > 10_000;
      if (attempt > 0 || !stale) {
        throw new UsageError(`다른 lazyel update가 진행 중이다 (pid ${held?.pid ?? '?'}, 시작 ${held?.at ?? '?'}). 끝난 뒤 다시 한다. 멈춘 것이 확실하면 ${path}를 지운다`, 3);
      }
      rmSync(path, { force: true });
    }
  }
  // Leftovers of a killed update: nothing else may be running now, so anything in staging that
  // no pending swap waits on is garbage.
  let waiting = null;
  try { waiting = JSON.parse(readFileSync(pendingPath(home), 'utf8')).staged; } catch { /* none */ }
  if (existsSync(stagingDir(home))) {
    for (const name of readdirSync(stagingDir(home))) {
      const path = join(stagingDir(home), name);
      if (path !== waiting) rmSync(path, { recursive: true, force: true });
    }
  }
  return () => {
    try { if (JSON.parse(readFileSync(path, 'utf8')).pid === process.pid) rmSync(path, { force: true }); } catch { /* gone */ }
  };
}

// The order of kept copies is the order they were kept, recorded here; a folder's mtime is its
// copy time, not its keep time.
const readKept = (home) => { try { return JSON.parse(readFileSync(keptRecordPath(home), 'utf8')); } catch { return {}; } };

function writeKept(home, record) {
  const present = existsSync(versionsDir(home)) ? new Set(readdirSync(versionsDir(home))) : new Set();
  const live = Object.fromEntries(Object.entries(record).filter(([name]) => present.has(name)));
  writeAtomic(keptRecordPath(home), `${JSON.stringify(live, null, 2)}\n`);
}

function recordKept(home, slot, entry = null) {
  const record = readKept(home);
  const seq = Math.max(0, ...Object.values(record).map((e) => e?.seq ?? 0)) + 1;
  record[basename(slot)] = entry ?? { seq, at: new Date().toISOString() };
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
  if (existsSync(slot)) slot = `${slot}-${Date.now().toString(36)}`;
  return slot;
}

// Newest kept first. Only Lazyel copies count; copies kept before the record existed come last.
export function listKept(home) {
  const dir = versionsDir(home);
  if (!existsSync(dir)) return [];
  const record = readKept(home);
  return readdirSync(dir).map((name) => join(dir, name)).filter(isLazyelCopy)
    .map((path) => ({ name: basename(path), path, version: installedVersion(path), seq: record[basename(path)]?.seq ?? null, at: statSync(path).mtimeMs }))
    .sort((a, b) => (a.seq === null) - (b.seq === null) || (b.seq ?? 0) - (a.seq ?? 0) || b.at - a.at);
}

// Deletes only Lazyel copies beyond `keep`, never the copy just kept.
function prune(home, keep, justKept = null) {
  const gone = listKept(home).slice(keep).filter((entry) => entry.path !== justKept);
  for (const entry of gone) rmSync(entry.path, { recursive: true, force: true });
  if (gone.length) writeKept(home, readKept(home));
  return gone.map((entry) => entry.name);
}

export function hostRunning(platform = process.platform) {
  if (platform !== 'darwin' && platform !== 'linux') return null;
  const result = spawnSync('pgrep', ['-f', 'Antigravity'], { encoding: 'utf8' });
  return result.error ? null : result.status === 0;
}

function stage(home, pluginDir, { url, tag, from }) {
  const staging = newStaging(home, 'new');
  if (from) {
    const source = expand(from);
    if (!existsSync(join(source, 'plugin.json'))) throw new UsageError(`--from 폴더에 plugin.json이 없다: ${source}`);
    if (resolve(source) === resolve(pluginDir)) throw new UsageError('--from 폴더가 설치 폴더와 같다');
    cpSync(source, staging, { recursive: true, filter: (path) => !SKIP.has(basename(path)) });
  } else {
    mustGit(['clone', '--quiet', '--depth', '1', '--branch', tag, '--', url, staging], `${tag} 받기`, { cwd: stagingDir(home) });
    rmSync(join(staging, '.git'), { recursive: true, force: true });
  }
  return staging;
}

// Swap `next` into `pluginDir`, keeping the current copy. If the doctor fails afterwards, the
// previous copy comes back. Returns what happened.
// A folder whose files are open (Windows while Antigravity runs) cannot be renamed.
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);
const pendingPath = (home) => join(home, 'update-pending.json');

function swap({ home, pluginDir, next, keep, doctor, rename = renameSync }) {
  assertPluginDir(pluginDir);
  const previous = installedVersion(pluginDir);
  let kept = null;
  mkdirSync(dirname(pluginDir), { recursive: true });
  if (existsSync(pluginDir)) {
    kept = keepSlot(home, previous);
    try {
      move(pluginDir, kept, rename);
    } catch (error) {
      if (!BUSY.has(error.code)) throw error;
      // Not silent: the new copy waits in the Lazyel home's staging and the next Lazyel command swaps it.
      writeAtomic(pendingPath(home), `${JSON.stringify({ staged: next, pluginDir, version: installedVersion(next), previous, at: new Date().toISOString(), reason: error.code }, null, 2)}\n`);
      return { status: 'staged', previous, staged: next, reason: error.code };
    }
    recordKept(home, kept);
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
  return { status: 'installed', previous, kept, pruned: prune(home, keep, kept) };
}

// A direct child of the Lazyel home's staging folder; a pending record pointing anywhere else is not ours.
const inStaging = (home, path) => {
  const inside = relative(stagingDir(home), resolve(String(path ?? '')));
  return Boolean(inside) && !inside.startsWith('..') && !isAbsolute(inside) && !/[\\/]/.test(inside);
};

// The swap a busy folder postponed. Run before any Lazyel command; a still-busy folder stays staged.
// Another update holding the lock: nothing now, the next command tries again.
export function finishStaged({ config, home, doctor = runDoctorIn, rename = renameSync }) {
  if (!existsSync(pendingPath(home))) return null;
  let release;
  try { release = takeLock(home); } catch (error) { if (error instanceof UsageError) return null; throw error; }
  let pending = null;
  try {
    pending = JSON.parse(readFileSync(pendingPath(home), 'utf8'));
    const { keep, pluginDir } = settings(config);
    if (!inStaging(home, pending.staged) || resolve(String(pending.pluginDir ?? '')) !== pluginDir) {
      rmSync(pendingPath(home), { force: true });
      return { ...pending, status: 'ignored' };
    }
    if (!existsSync(pending.staged)) {
      rmSync(pendingPath(home), { force: true });
      return { ...pending, status: 'lost' };
    }
    const swapped = swap({ home, pluginDir, next: pending.staged, keep, doctor, rename });
    if (swapped.status === 'staged') return { ...swapped, version: pending.version, pluginDir };
    rmSync(pendingPath(home), { force: true });
    return { ...swapped, version: pending.version, pluginDir };
  } finally {
    if (pending?.staged && !existsSync(pendingPath(home))) {
      if (inStaging(home, pending.staged)) for (const path of [pending.staged, `${pending.staged}-failed`]) rmSync(path, { recursive: true, force: true });
    }
    release();
  }
}

export function update({ config, home, tag = null, from = null, doctor = runDoctorIn, applyPending = null, running = hostRunning, rename = renameSync }) {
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
    staging = stage(home, pluginDir, { url, tag: target, from });
    const version = installedVersion(staging);
    if (!isLazyelCopy(staging)) return { status: 'refused', version, failures: ['plugin.json의 name이 lazyel이 아니다'], pluginDir, source };
    const before = doctor(staging, home);
    if (!before.ok) return { status: 'refused', version, failures: before.failures, pluginDir, source };
    const swapped = swap({ home, pluginDir, next: staging, keep, doctor, rename });
    if (swapped.status === 'staged') { waits = true; return { ...swapped, version, pluginDir, source }; }
    if (swapped.status !== 'installed') return { ...swapped, version, pluginDir, source };
    const cache = cachePath(home);
    if (existsSync(cache)) {
      const seen = JSON.parse(readFileSync(cache, 'utf8'));
      writeAtomic(cache, `${JSON.stringify({ ...seen, installed: version }, null, 2)}\n`);
    }
    // "Apply at the next release": an installed update is that moment.
    const applied = applyPending ? applyPending(pluginDir) : null;
    return { ...swapped, version, pluginDir, source, applied, hostRunning: running() };
  } finally {
    if (staging && !waits) for (const path of [staging, `${staging}-failed`]) rmSync(path, { recursive: true, force: true });
    release();
  }
}

export function rollback({ config, home, expect = null, doctor = runDoctorIn, running = hostRunning }) {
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
    pick = want ? kept.find((e) => e.version === want) : kept.find((e) => e.version !== current);
    if (!pick) throw new UsageError(want ? `보관한 판에 ${want}가 없다 (보관: ${kept.map((e) => e.version).join(', ') || '없음'})` : '되돌릴 이전 판이 없다', 3);
    staging = newStaging(home, 'back');
    move(pick.path, staging);
    entry = forgetKept(home, pick.path);
    const swapped = swap({ home, pluginDir, next: staging, keep: keep + 1, doctor });
    if (swapped.status === 'staged') { waits = true; return { ...swapped, version: pick.version, pluginDir, source: pick.path }; }
    if (swapped.status !== 'installed') {
      // The kept copy did not pass the doctor here: it goes back to where it was kept.
      move(swapped.failedPath, pick.path);
      if (entry) recordKept(home, pick.path, entry);
      return { ...swapped, version: pick.version, pluginDir, source: pick.path };
    }
    return { ...swapped, version: pick.version, pluginDir, source: pick.path, hostRunning: running() };
  } finally {
    // A throw mid-way must not lose the kept copy.
    if (staging && !waits && existsSync(staging) && !existsSync(pick.path)) {
      move(staging, pick.path);
      if (entry) recordKept(home, pick.path, entry);
    }
    if (staging && !waits) for (const path of [staging, `${staging}-failed`]) rmSync(path, { recursive: true, force: true });
    release();
  }
}

export function renderUpdate(result, say) {
  const restart = result.hostRunning ? ' Antigravity가 실행 중이다: 안티를 재시작한 뒤 적용된다.' : ' 새 대화부터 적용된다(실행 중이면 안티 재시작 후).';
  const from = result.source ? ` (받은 곳: ${result.source})` : '';
  switch (result.status) {
    case 'current':
      if (result.ahead) return say(`설치본 ${result.version}이 최신 안정판 ${result.latest}보다 새것이다. 내리지 않았다 (${result.pluginDir}${from}). 내리려면 lazyel update --tag v${result.latest}`);
      return say(`이미 최신 안정판 ${result.version}이 설치돼 있다 (${result.pluginDir}${from})`);
    case 'staged':
      say(`설치 폴더를 바꾸지 못했다(${result.reason}: 실행 중인 Antigravity가 파일을 잡고 있다). 새 판 ${result.version}은 ${result.staged}에 받아 두었다${from}`);
      say('다음 AGY 종료 후 적용: 안티를 끈 뒤 아무 lazyel 명령(예: lazyel update check)을 실행하면 교체·doctor·자동 되돌림을 마저 한다');
      return 4;
    case 'lost': return say(`대기 중이던 새 판 폴더가 없어 교체를 취소했다: ${result.staged}`);
    case 'ignored': return say(`대기 기록이 Lazyel 스테이징 밖이나 다른 설치 폴더를 가리켜 무시하고 지웠다: ${result.staged}`);
    case 'refused':
      say(`설치하지 않았다: 새 판 ${result.version}의 doctor가 실패했다. 기존 설치는 그대로다${from}`);
      for (const line of result.failures) say(`- ${line}`);
      return 1;
    case 'rolled-back':
      say(`설치 뒤 doctor가 실패해 이전 판 ${result.previous ?? '(없음)'}으로 자동 되돌렸다${from}`);
      for (const line of result.failures) say(`- ${line}`);
      return 1;
    default:
      say(`${result.pluginDir}: ${result.previous ?? '(새 설치)'} → ${result.version}. doctor 통과.${restart}${from}`);
      if (result.kept) say(`이전 판 보관: ${result.kept} (되돌리기: lazyel update rollback --expect v${result.previous})`);
      if (result.pruned?.length) say(`오래된 보관 판 정리: ${result.pruned.join(', ')}`);
      if (result.applied) say(result.applied);
      return 0;
  }
}

export function renderCheck(result, say) {
  say(`설치본 ${result.installed ?? '없음'} (${result.pluginDir}), 최신 안정판 ${result.latest ?? '없음'} (${result.remoteUrl})`);
  if (result.ahead) return say(`설치본이 최신 안정판보다 새것이다. 아무것도 바꾸지 않았다 (lazyel update도 내리지 않는다)`);
  return say(result.newer ? `새 판 v${result.latest} 있음 — lazyel update` : '최신이다. 아무것도 바꾸지 않았다');
}
