// `lazyel check | update | rollback`: the installed plugin copy against the stable release tags.
// This file is the only core path that reaches the network, and only through `git` the user's own
// credentials already serve (a private repository needs `gh auth setup-git` or a key). Hooks and the
// doctor never import it. Nothing here touches the Lazyel home's state (scores, pending bundle,
// ledgers): only `update-check.json` and the `versions/` folder of kept copies.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { UsageError, compareVersions, readJson, writeAtomic } from './util.mjs';

// After an install the new copy applies the pending bundle with its own code.
export function applyPendingWith(pluginDir, home) {
  const result = spawnSync(process.execPath, [join(pluginDir, 'bin', 'lazyel'), 'loop', 'apply', '--release'], { encoding: 'utf8', env: { ...process.env, LAZYEL_HOME: home, LAZYEL_CHECK: '' }, timeout: 60_000 });
  return (result.stdout || result.stderr || '').trim().split('\n').filter(Boolean).map((line) => `대기 묶음: ${line}`).join('\n') || null;
}

export const STABLE = /^v(\d+\.\d+\.\d+)$/;
const SKIP = new Set(['.git', 'node_modules', '.lazyel']);
const expand = (path) => resolve(String(path).replace(/^~(?=$|[\\/])/, homedir()));

// "owner/repo" is a GitHub repository; anything else (a URL, a path) is given to git as is.
export function remoteUrl(remote) {
  return /^[\w.-]+\/[\w.-]+$/.test(remote) && !existsSync(remote) ? `https://github.com/${remote}.git` : remote;
}

export function settings(config) {
  const update = config.update ?? {};
  return { remote: update.remote, pluginDir: expand(update.pluginDir), keep: update.keep ?? 3 };
}

const git = (args, options = {}) => spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], { encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...options.env }, cwd: options.cwd });

function mustGit(args, what, options) {
  const result = git(args, options);
  if (result.status !== 0 || result.error) {
    const detail = (result.stderr || result.error?.message || '').trim().split('\n').at(-1);
    throw new UsageError(`${what} 실패: ${detail}. 비공개 저장소면 git이 쓸 인증(gh auth setup-git 또는 SSH 키)을 확인한다`, 3);
  }
  return result.stdout;
}

export function stableTags(remote) {
  const out = mustGit(['ls-remote', '--tags', '--refs', remoteUrl(remote)], '태그 목록 읽기');
  return out.split('\n').map((line) => line.split('refs/tags/')[1]).filter((tag) => tag && STABLE.test(tag))
    .sort((a, b) => compareVersions(b.slice(1), a.slice(1)));
}

export function installedVersion(pluginDir) {
  try { return readJson(join(pluginDir, 'plugin.json')).version; } catch { return null; }
}

const cachePath = (home) => join(home, 'update-check.json');

// Compare only. Writes the result to the Lazyel home so SessionStart can mention a new release
// without any network.
export function check({ config, home, now = Date.now() }) {
  const { remote, pluginDir } = settings(config);
  const tags = stableTags(remote);
  const latest = tags[0]?.slice(1) ?? null;
  const installed = installedVersion(pluginDir);
  const result = { at: new Date(now).toISOString(), remote, pluginDir, installed, latest, newer: Boolean(latest && (!installed || compareVersions(latest, installed) > 0)), tags };
  mkdirSync(home, { recursive: true });
  writeAtomic(cachePath(home), `${JSON.stringify({ at: result.at, latest, installed }, null, 2)}\n`);
  return result;
}

export function runDoctorIn(dir, home) {
  const result = spawnSync(process.execPath, [join(dir, 'bin', 'lazyel'), 'doctor', '--json'], { cwd: dir, encoding: 'utf8', env: { ...process.env, LAZYEL_HOME: home, LAZYEL_CHECK: '' }, timeout: 120_000 });
  try {
    const parsed = JSON.parse(result.stdout);
    return { ok: parsed.ok === true, fail: parsed.fail, failures: parsed.checks.filter((c) => c.level === 'FAIL').map((c) => `${c.id}: ${c.message}`) };
  } catch {
    return { ok: false, fail: null, failures: [`doctor가 돌지 않았다 (종료 ${result.status}): ${(result.stderr || '').trim().split('\n').at(-1) ?? ''}`] };
  }
}

// Kept copies live in the Lazyel home, never next to the plugin, so the host does not load them.
const versionsDir = (home) => join(home, 'versions');

function move(from, to) {
  try { renameSync(from, to); } catch (error) {
    if (error.code !== 'EXDEV') throw error;
    cpSync(from, to, { recursive: true });
    rmSync(from, { recursive: true, force: true });
  }
}

function keepSlot(home, version) {
  mkdirSync(versionsDir(home), { recursive: true });
  let slot = join(versionsDir(home), version ?? 'unknown');
  if (existsSync(slot)) slot = `${slot}-${Date.now().toString(36)}`;
  return slot;
}

function prune(home, keep) {
  const dir = versionsDir(home);
  if (!existsSync(dir)) return [];
  const all = readdirSync(dir).map((name) => ({ name, at: statSync(join(dir, name)).mtimeMs })).sort((a, b) => b.at - a.at);
  const gone = all.slice(keep);
  for (const entry of gone) rmSync(join(dir, entry.name), { recursive: true, force: true });
  return gone.map((entry) => entry.name);
}

export function hostRunning(platform = process.platform) {
  if (platform !== 'darwin' && platform !== 'linux') return null;
  const result = spawnSync('pgrep', ['-f', 'Antigravity'], { encoding: 'utf8' });
  return result.error ? null : result.status === 0;
}

function stage(pluginDir, { remote, tag, from }) {
  const staging = join(dirname(pluginDir), `.${basename(pluginDir)}.new-${randomBytes(3).toString('hex')}`);
  if (from) {
    const source = expand(from);
    if (!existsSync(join(source, 'plugin.json'))) throw new UsageError(`--from 폴더에 plugin.json이 없다: ${source}`);
    if (resolve(source) === resolve(pluginDir)) throw new UsageError('--from 폴더가 설치 폴더와 같다');
    cpSync(source, staging, { recursive: true, filter: (path) => !SKIP.has(basename(path)) });
  } else {
    mustGit(['clone', '--quiet', '--depth', '1', '--branch', tag, remoteUrl(remote), staging], `${tag} 받기`);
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
  const previous = installedVersion(pluginDir);
  let kept = null;
  mkdirSync(dirname(pluginDir), { recursive: true });
  if (existsSync(pluginDir)) {
    kept = keepSlot(home, previous);
    try {
      rename(pluginDir, kept);
    } catch (error) {
      if (!BUSY.has(error.code)) throw error;
      // Not silent: the new copy waits next to the plugin and the next Lazyel command swaps it.
      writeAtomic(pendingPath(home), `${JSON.stringify({ staged: next, pluginDir, version: installedVersion(next), previous, at: new Date().toISOString(), reason: error.code }, null, 2)}\n`);
      return { status: 'staged', previous, staged: next, reason: error.code };
    }
  }
  try {
    rename(next, pluginDir);
  } catch (error) {
    if (kept) move(kept, pluginDir);
    throw error;
  }
  const after = doctor(pluginDir, home);
  if (!after.ok) {
    const failed = `${next}-failed`;
    renameSync(pluginDir, failed);
    if (kept) move(kept, pluginDir);
    return { status: 'rolled-back', previous, failures: after.failures, failedPath: failed };
  }
  return { status: 'installed', previous, kept, pruned: prune(home, keep) };
}

// The swap a busy folder postponed. Run before any Lazyel command; a still-busy folder stays staged.
export function finishStaged({ config, home, doctor = runDoctorIn, rename = renameSync }) {
  if (!existsSync(pendingPath(home))) return null;
  const pending = JSON.parse(readFileSync(pendingPath(home), 'utf8'));
  if (!existsSync(pending.staged)) {
    rmSync(pendingPath(home), { force: true });
    return { status: 'lost', ...pending };
  }
  const { keep } = settings(config);
  const swapped = swap({ home, pluginDir: pending.pluginDir, next: pending.staged, keep, doctor, rename });
  if (swapped.status === 'staged') return { ...swapped, version: pending.version, pluginDir: pending.pluginDir };
  rmSync(pendingPath(home), { force: true });
  if (swapped.status !== 'installed') rmSync(swapped.failedPath, { recursive: true, force: true });
  return { ...swapped, version: pending.version, pluginDir: pending.pluginDir };
}

export function update({ config, home, tag = null, from = null, doctor = runDoctorIn, applyPending = null, running = hostRunning, rename = renameSync }) {
  const { remote, pluginDir, keep } = settings(config);
  if (tag && !STABLE.test(tag) && !/^v\d+\.\d+\.\d+-[\w.]+$/.test(tag)) throw new UsageError(`--tag는 v<주>.<부>.<수> 꼴이다: ${tag}`);
  let target = tag;
  if (!from && !tag) {
    target = stableTags(remote)[0] ?? null;
    if (!target) throw new UsageError(`안정판 태그(v*)가 없다: ${remote}`, 3);
  }
  const current = installedVersion(pluginDir);
  if (!from && current && compareVersions(target.slice(1), current) === 0) return { status: 'current', version: current, pluginDir };
  const staging = stage(pluginDir, { remote, tag: target, from });
  const version = installedVersion(staging);
  const before = doctor(staging, home);
  if (!before.ok) {
    rmSync(staging, { recursive: true, force: true });
    return { status: 'refused', version, failures: before.failures, pluginDir };
  }
  const swapped = swap({ home, pluginDir, next: staging, keep, doctor, rename });
  if (swapped.status === 'staged') return { ...swapped, version, pluginDir };
  if (swapped.status !== 'installed') {
    rmSync(swapped.failedPath, { recursive: true, force: true });
    return { ...swapped, version, pluginDir };
  }
  const cache = cachePath(home);
  if (existsSync(cache)) {
    const seen = JSON.parse(readFileSync(cache, 'utf8'));
    writeAtomic(cache, `${JSON.stringify({ ...seen, installed: version }, null, 2)}\n`);
  }
  // "Apply at the next release": an installed update is that moment.
  const applied = applyPending ? applyPending(pluginDir) : null;
  return { ...swapped, version, pluginDir, applied, hostRunning: running() };
}

export function listKept(home) {
  const dir = versionsDir(home);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((name) => ({ name, path: join(dir, name), version: installedVersion(join(dir, name)), at: statSync(join(dir, name)).mtimeMs }))
    .filter((entry) => entry.version).sort((a, b) => b.at - a.at);
}

export function rollback({ config, home, expect = null, doctor = runDoctorIn, running = hostRunning }) {
  const { pluginDir, keep } = settings(config);
  const kept = listKept(home);
  const want = expect ? expect.replace(/^v/, '') : null;
  const pick = want ? kept.find((entry) => entry.version === want) : kept[0];
  if (!pick) throw new UsageError(want ? `보관한 판에 ${want}가 없다 (보관: ${kept.map((e) => e.version).join(', ') || '없음'})` : '되돌릴 보관 판이 없다', 3);
  const staging = join(dirname(pluginDir), `.${basename(pluginDir)}.back-${randomBytes(3).toString('hex')}`);
  move(pick.path, staging);
  const swapped = swap({ home, pluginDir, next: staging, keep: keep + 1, doctor });
  if (swapped.status !== 'installed') {
    // The kept copy did not pass the doctor here: it goes back to where it was kept.
    move(swapped.failedPath, pick.path);
    return { ...swapped, version: pick.version, pluginDir };
  }
  return { ...swapped, version: pick.version, pluginDir, hostRunning: running() };
}

export function renderUpdate(result, say) {
  const restart = result.hostRunning ? ' Antigravity가 실행 중이다: 안티를 재시작한 뒤 적용된다.' : ' 새 대화부터 적용된다(실행 중이면 안티 재시작 후).';
  switch (result.status) {
    case 'current': return say(`이미 최신 안정판 ${result.version}이 설치돼 있다 (${result.pluginDir})`);
    case 'staged':
      say(`설치 폴더를 바꾸지 못했다(${result.reason}: 실행 중인 Antigravity가 파일을 잡고 있다). 새 판 ${result.version}은 ${result.staged}에 받아 두었다`);
      say('다음 AGY 종료 후 적용: 안티를 끈 뒤 아무 lazyel 명령(예: lazyel update check)을 실행하면 교체·doctor·자동 되돌림을 마저 한다');
      return 4;
    case 'lost': return say(`대기 중이던 새 판 폴더가 없어 교체를 취소했다: ${result.staged}`);
    case 'refused':
      say(`설치하지 않았다: 새 판 ${result.version}의 doctor가 실패했다. 기존 설치는 그대로다`);
      for (const line of result.failures) say(`- ${line}`);
      return 1;
    case 'rolled-back':
      say(`설치 뒤 doctor가 실패해 이전 판 ${result.previous ?? '(없음)'}으로 자동 되돌렸다`);
      for (const line of result.failures) say(`- ${line}`);
      return 1;
    default:
      say(`${result.pluginDir}: ${result.previous ?? '(새 설치)'} → ${result.version}. doctor 통과.${restart}`);
      if (result.kept) say(`이전 판 보관: ${result.kept} (되돌리기: lazyel rollback --expect v${result.previous})`);
      if (result.pruned?.length) say(`오래된 보관 판 정리: ${result.pruned.join(', ')}`);
      if (result.applied) say(result.applied);
      return 0;
  }
}

export function renderCheck(result, say) {
  say(`설치본 ${result.installed ?? '없음'} (${result.pluginDir}), 최신 안정판 ${result.latest ?? '없음'} (${result.remote})`);
  return say(result.newer ? `새 판 v${result.latest} 있음 — lazyel update` : '최신이다. 아무것도 바꾸지 않았다');
}
