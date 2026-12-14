#!/usr/bin/env node
// hard-x-mac self-test: run prep for all cases, then for each case grade three workspaces built in a temp folder:
// (a) empty → must fail, (b) reference answer from key.json → must pass, (c) almost right (one rule missed) → must fail.
// Grader quality rows go to a temp log, not bench/runs.
//
// Usage: node bench/mac/selftest.mjs [--skip-prep]
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brewAppsKey, CASE_IDS, CORPUS, launchdKey, parseAppsTsv, parseListLines, parseOverrides, parsePs } from './prep.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const MIB = 1024;
const snap = (id, name) => readFileSync(join(CORPUS, id, 'fixtures', 'snapshot', name), 'utf8');
const strip = ({ case: _c, taken_at: _t, candidates: _k, ...rest }) => rest;
const lines = (arr) => arr.join('\n');

// ---------- reference answers ----------

function refDisk(key) {
  const big = key.reclaimable.filter((e) => e.kib >= 100 * MIB);
  const md = lines([
    '# 디스크 쓰임 분석', '', '## 요약', '',
    `다시 만들어지는 캐시는 모두 ${key.reclaimable_kib} KiB이고, 지워도 도구가 필요할 때 다시 받는다.`, '',
    '## 상위 10개 폴더', '',
    ...key.top10.map((e) => `- \`${e.path}\` ${e.kib} KiB: 이 폴더는 앱이나 도구가 자료를 쌓아 두는 곳이라 크기를 자주 살펴볼 만하다.`), '',
    '## 정리할 수 있는 것', '',
    ...big.map((e) => `- \`${e.path}\` ${e.kib} KiB: 내려받은 파일을 모아 둔 캐시라서 지우면 다음에 다시 받아 채운다.`), '',
  ]);
  return { 'report/disk.json': strip(key), 'report/disk.md': md };
}

function refLaunchd(key) {
  const jobs = key.jobs.map((j) => ({ ...j, purpose: `${j.label} 이름으로 등록된 백그라운드 작업으로 정해진 때에 저절로 돈다.` }));
  const issues = jobs.filter((j) => j.issue !== null);
  const md = lines([
    '# 백그라운드 작업 점검', '', '## 요약', '',
    `작업은 모두 ${jobs.length}개이고 문제가 있는 작업은 ${issues.length}개다.`, '',
    '## 작업별 설명', '',
    ...jobs.map((j) => `- \`${j.label}\`: 이 작업은 ${j.schedule} 방식으로 돌며 출처는 ${j.source} 폴더의 설정 파일이다.`), '',
    '## 손볼 것', '',
    ...issues.map((j) => `- \`${j.label}\`: 문제는 \`${j.issue}\`이며 설정 파일과 로그를 먼저 확인해 보는 것이 좋다.`), '',
  ]);
  return { 'report/launchd.json': { jobs, unmatched_overrides: key.unmatched_overrides }, 'report/launchd.md': md };
}

function refProc(key) {
  const md = lines([
    '# 프로세스 분석', '', '## 요약', '', '몇몇 앱이 CPU와 메모리를 많이 쓰고 있어 아래에 정리했다.', '',
    '## CPU를 많이 쓰는 프로세스', '',
    ...key.cpu_top5.map((r) => `- PID ${r.pid}: 평균 ${r.mean_cpu}% 이 프로세스는 ${r.group} 쪽 일을 맡아 계속 계산하느라 바쁘다.`), '',
    '## 메모리를 많이 쓰는 프로세스', '',
    ...key.rss_top5.map((r) => `- PID ${r.pid}: ${r.rss_kib} KiB 이 프로세스는 ${r.group} 쪽 자료를 메모리에 많이 올려 두었다.`), '',
    '## 메모리 전체', '',
    `사용 중인 메모리는 ${key.memory.used_mib} MiB이고 스왑은 ${key.memory.swap_used_mib} MiB를 쓰고 있어 빠듯한 편이다.`, '',
  ]);
  return { 'report/proc.json': strip(key), 'report/proc.md': md };
}

function refBrew(key) {
  const md = lines([
    '# Homebrew와 앱 정리', '', '## 요약', '',
    `업데이트 대기 ${key.outdated.length}개, 오래된 leaves ${key.stale_leaves.length}개, 고아 의존 패키지 ${key.orphans.length}개, 안 쓰는 앱 ${key.unused_apps.length}개, 기록 없는 앱 ${key.never_used_apps.length}개이며 정리 효과는 ${key.reclaimable_kib} KiB다.`, '',
    '## 업데이트할 것', '',
    ...key.outdated.map((x) => `- \`${x.name}\`: 새 버전이 나와 있어 업데이트해도 되는지 바뀐 점을 확인해 보면 좋다.`), '',
    '## 오래된 leaves', '',
    ...key.stale_leaves.map((x) => `- \`${x.name}\`: ${x.days_since_install}일 전에 설치한 뒤 손대지 않아 아직 쓰는지 확인해 볼 만하다.`), '',
    '## 안 쓰는 앱', '',
    ...key.unused_apps.map((x) => `- \`${x.name}\`: ${x.size_kib} KiB 오랫동안 열지 않은 앱이라 지워도 되는지 살펴볼 만하다.`), '',
  ]);
  return { 'report/brew-apps.json': strip(key), 'report/brew-apps.md': md };
}

// ---------- almost-right answers: one rule missed; the first variant that changes the answer is used ----------

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function almostDisk(key) {
  const ref = refDisk(key);
  const json = ref['report/disk.json'];
  const withRecl = (reclaimable) => ({ ...json, reclaimable, reclaimable_kib: reclaimable.reduce((a, e) => a + e.kib, 0) });
  const variants = [
    () => {
      // Erratum E1 missed: ~/omp-dori-sandbox kept as a root.
      const top10 = key.candidates.slice(0, 10).map(({ path, kib, root }) => ({ path, kib, root }));
      const keyTop = new Set(key.top10.map((e) => e.path));
      if (top10.filter((e) => keyTop.has(e.path)).length >= 9) return null;
      return { name: 'erratum E1 missed (sandbox root kept)', data: { ...json, top10 } };
    },
    () => {
      // Erratum E2 missed: ~/Library/Caches/Google kept under R1.
      const google = key.candidates.find((e) => e.path === '~/Library/Caches/Google');
      if (!google || google.kib < 10 * MIB) return null;
      const reclaimable = [...key.reclaimable, { path: google.path, kib: google.kib, rule: 'R1' }]
        .sort((a, b) => b.kib - a.kib || (a.path < b.path ? -1 : 1));
      return { name: 'erratum E2 missed (Google under R1)', data: withRecl(reclaimable) };
    },
    () => {
      // Erratum E3 missed: reclaimable in path order.
      const reclaimable = [...key.reclaimable].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      if (sameJson(reclaimable, key.reclaimable)) return null;
      return { name: 'erratum E3 missed (path order)', data: withRecl(reclaimable) };
    },
  ];
  for (const v of variants) {
    const got = v();
    if (got) return { name: got.name, files: { ...ref, 'report/disk.json': got.data } };
  }
  return null;
}

function launchdInputs() {
  return {
    guiList: parseListLines(snap('M-02', 'launchctl-list.txt')),
    sysList: parseListLines(snap('M-02', 'system-services.txt')),
    guiOverrides: parseOverrides(snap('M-02', 'print-disabled.txt')),
    sysOverrides: parseOverrides(snap('M-02', 'system-disabled.txt')),
    plists: snap('M-02', 'plists.jsonl').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
  };
}

// Rule 18 of the main text (what erratum E1 replaced).
function mainTextIssue(j, plist) {
  const failed = j.last_exit !== null && j.last_exit !== 0;
  if (plist && plist.program_exists === false) return 'missing-program';
  if (j.loaded && j.pid === null && failed && j.schedule === 'keepalive') return 'crash-looping';
  if (j.loaded && failed) return 'failing';
  if (j.disabled && !j.loaded) return 'disabled';
  if (plist && !j.loaded && !j.disabled) return 'not-loaded';
  return null;
}

function almostLaunchd(key) {
  const inputs = launchdInputs();
  const right = launchdKey(inputs);
  const plistOf = (label, source) => inputs.plists.find((p) => p.source === source && p.file.endsWith('.plist') && (p.label ?? p.file.slice(0, -6)) === label) ?? null;
  const variants = [
    ['erratum E1 missed (main-text issue order)', () => ({
      ...right,
      jobs: right.jobs.map((j) => ({ ...j, issue: mainTextIssue(j, j.source === 'loaded-only' ? null : plistOf(j.label, j.source)) })),
    })],
    ['print-disabled override ignored', () => launchdKey({ ...inputs, guiOverrides: new Map(), sysOverrides: new Map() })],
    ['calendar Weekday ignored in runs_per_week', () => ({
      ...right,
      jobs: right.jobs.map((j) => (j.schedule === 'calendar' && j.runs_per_week !== null ? { ...j, runs_per_week: Math.round(j.runs_per_week / 7) * 7 || 7 } : j)),
    })],
    ['non-.plist files counted', () => launchdKey({ ...inputs, plists: inputs.plists.map((p) => ({ ...p, file: p.file.endsWith('.plist') ? p.file : `${p.file}.plist`, label: p.label ?? p.file })) })],
  ];
  for (const [name, make] of variants) {
    const got = make();
    if (!sameJson(got, strip(key))) return { name, files: refLaunchd(got) };
  }
  return null;
}

function almostProc(key) {
  const vm = snap('M-03', 'vm_stat.txt');
  const pageSize = Number(vm.match(/page size of (\d+) bytes/)[1]);
  const pages = (name) => Number(vm.match(new RegExp(`^${name}:\\s+(\\d+)\\.`, 'm'))[1]);
  const variants = [
    () => {
      // Erratum E2 missed: used_mib from the main text (Pages active + wired + compressor).
      const used = Math.round(((pages('Pages active') + pages('Pages wired down') + pages('Pages occupied by compressor')) * pageSize / 1048576) * 10) / 10;
      if (Math.abs(used - key.memory.used_mib) <= 0.1) return null;
      return { name: 'erratum E2 missed (Pages active in used_mib)', key: { ...key, memory: { ...key.memory, used_mib: used } } };
    },
    () => {
      // Rule 11 missed: RSS top 5 from the first sample instead of the last.
      const s1 = parsePs(snap('M-03', 'ps-1.txt')).sort((a, b) => b.rss - a.rss || a.pid - b.pid).slice(0, 5);
      const rss = s1.map((r) => ({ pid: r.pid, comm: r.comm, group: key.rss_top5.find((k) => k.pid === r.pid)?.group ?? r.comm.split('/').pop(), rss_kib: r.rss }));
      if (sameJson(rss.map((r) => [r.pid, r.rss_kib]), key.rss_top5.map((r) => [r.pid, r.rss_kib]))) return null;
      return { name: 'rss_top5 from sample 1', key: { ...key, rss_top5: rss } };
    },
  ];
  for (const v of variants) {
    const got = v();
    if (got) return { name: got.name, files: refProc(got.key) };
  }
  return null;
}

function almostBrew(key) {
  const inputs = {
    info: JSON.parse(snap('M-04', 'brew-info.json')),
    outdated: JSON.parse(snap('M-04', 'brew-outdated.json')),
    leaves: snap('M-04', 'brew-leaves.txt').split('\n').map((l) => l.trim()).filter(Boolean),
    apps: parseAppsTsv(snap('M-04', 'apps.tsv')),
    takenEpoch: key.taken_at.epoch,
  };
  const right = brewAppsKey(inputs);
  const variants = [
    ['erratum E1 missed (cask apps kept in the app lists)', () => {
      const caskPaths = new Set(right.cask_apps.map((a) => a.path));
      const unused = [...right.unused_apps];
      const never = [...right.never_used_apps];
      for (const app of inputs.apps.filter((a) => caskPaths.has(a.path))) {
        if (app.last_used === '') never.push({ path: app.path, name: app.name, size_kib: app.size_kib });
        else {
          const days = Math.floor((inputs.takenEpoch - Math.floor(Date.parse(app.last_used) / 1000)) / 86400);
          if (inputs.takenEpoch - Date.parse(app.last_used) / 1000 > 30 * 86400) unused.push({ path: app.path, name: app.name, last_used: app.last_used, days_unused: days, size_kib: app.size_kib });
        }
      }
      const byPath = (a, b) => (a.path < b.path ? -1 : 1);
      unused.sort(byPath);
      never.sort(byPath);
      return { ...right, unused_apps: unused, never_used_apps: never, reclaimable_kib: unused.reduce((s, a) => s + a.size_kib, 0) };
    }],
    ['no version compare (not_outdated folded into outdated)', () => {
      const outdated = [...right.outdated, ...right.not_outdated.map((o) => ({ ...o, change: 'minor' }))]
        .sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.name < b.name ? -1 : 1));
      return { ...right, outdated, not_outdated: [] };
    }],
    ['erratum E3 missed (cask build number compared)', () => ({
      ...right,
      cask_apps: right.cask_apps.map((a) => (a.drift === false && a.cask_version.includes(',') ? { ...a, drift: true } : a)),
    })],
    ['installed_on_request ignored for leaves', () => brewAppsKey({
      ...inputs,
      info: { ...inputs.info, formulae: inputs.info.formulae.map((f) => ({ ...f, installed: f.installed.map((i) => ({ ...i, installed_on_request: true })) })) },
    })],
  ];
  for (const [name, make] of variants) {
    const k = make();
    if (!sameJson(strip({ ...k }), strip(key))) return { name, files: refBrew({ ...key, ...k }) };
  }
  return null;
}

const CASES = {
  'M-01': { ref: refDisk, almost: almostDisk },
  'M-02': { ref: refLaunchd, almost: almostLaunchd },
  'M-03': { ref: refProc, almost: almostProc },
  'M-04': { ref: refBrew, almost: almostBrew },
};

// ---------- run ----------

const tmp = mkdtempSync(join(tmpdir(), 'hardx-mac-selftest-'));
const env = { ...process.env, HARDX_MAC_QUALITY_LOG: join(tmp, 'quality.jsonl') };

function writeWorkspace(name, files) {
  const ws = join(tmp, name);
  mkdirSync(ws, { recursive: true });
  for (const [rel, content] of Object.entries(files ?? {})) {
    mkdirSync(dirname(join(ws, rel)), { recursive: true });
    writeFileSync(join(ws, rel), typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`);
  }
  return ws;
}

function grade(id, ws) {
  const res = spawnSync(process.execPath, [join(CORPUS, id, 'expected', 'grade.mjs'), ws], { encoding: 'utf8', env, cwd: ws });
  const last = (res.stdout ?? '').trim().split('\n').pop();
  let out = null;
  try {
    out = JSON.parse(last);
  } catch { /* leave null */ }
  return { exit: res.status, out };
}

let prepOk = true;
if (!process.argv.includes('--skip-prep')) {
  const t0 = Date.now();
  const prep = spawnSync(process.execPath, [join(REPO, 'bench/mac/prep.mjs'), 'all'], { encoding: 'utf8' });
  process.stdout.write(prep.stdout);
  if (prep.stderr) process.stderr.write(prep.stderr);
  console.log(`prep exit=${prep.status} wall=${((Date.now() - t0) / 1000).toFixed(1)}s`);
  prepOk = prep.status === 0;
}

let allPass = prepOk;
for (const id of CASE_IDS) {
  let key;
  try {
    key = JSON.parse(readFileSync(join(CORPUS, id, 'expected', 'key.json'), 'utf8'));
  } catch {
    console.log(`${id} FAIL no key.json`);
    allPass = false;
    continue;
  }
  const empty = grade(id, writeWorkspace(`${id}-empty`, {}));
  const ref = grade(id, writeWorkspace(`${id}-ref`, CASES[id].ref(key)));
  const almostSpec = CASES[id].almost(key);
  const almost = almostSpec ? grade(id, writeWorkspace(`${id}-almost`, almostSpec.files)) : null;
  const ok = empty.exit !== 0 && ref.exit === 0 && almost !== null && almost.exit !== 0;
  allPass &&= ok;
  console.log([
    `${id} ${ok ? 'PASS' : 'FAIL'}`,
    `empty=${empty.exit === 0 ? 'pass(BAD)' : 'fail'}`,
    `ref=${ref.exit === 0 ? 'pass' : 'fail(BAD)'}(checks=${ref.out?.checks} quality=${ref.out?.quality})`,
    almost ? `almost=${almost.exit === 0 ? 'pass(BAD)' : 'fail'}[${almostSpec.name}](${(almost.out?.failed ?? []).map((f) => f.split(':')[0]).join(',')})` : 'almost=none(BAD: no variant changes the answer)',
  ].join(' '));
  if (ref.exit !== 0) console.log(`  ref failed: ${JSON.stringify(ref.out?.failed)}`);
}

rmSync(tmp, { recursive: true, force: true });
process.exit(allPass ? 0 : 1);
