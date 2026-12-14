#!/usr/bin/env node
// hard-x-mac prep: take a read-only snapshot of this Mac for the live cases M-01..M-04.
// Writes <case>/fixtures/snapshot/* (sanitized, what the solver sees) and <case>/expected/key.json (the answer,
// computed with the rules in that case's task.md from the same data). Runs outside the sandbox as the same user.
// Never deletes or changes anything outside those two output places; brew and launchctl only in read mode.
//
// Usage: node bench/mac/prep.mjs <M-01|M-02|M-03|M-04|all>
import { spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOME, privacyProblems, sanitizePath, sanitizeText } from './sanitize.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SB = join(REPO, 'bench/mac/readonly.sb');
export const CORPUS = join(REPO, 'bench/corpus-live/mac-m4');
export const CASE_IDS = ['M-01', 'M-02', 'M-03', 'M-04'];
const DU_POOL = 10; // parallel du runs
const SMALL_POOL = 8; // parallel plutil/mdls runs, kept apart so they never wait behind a long du
const DAY = 86400;

// ---------- process helpers ----------

function run(cmd, args, { timeout = 120_000, env = process.env } = {}) {
  return new Promise((done) => {
    let child;
    try {
      child = spawn(cmd, args, { cwd: '/', env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      done({ code: -1, stdout: '', stderr: String(error) });
      return;
    }
    const out = [];
    const err = [];
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    // Only our own child, and only when it overran.
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
    child.on('error', (error) => err.push(Buffer.from(String(error))));
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      done({ code: code ?? -1, signal, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
    });
  });
}

// A tiny concurrency limiter: at most `size` jobs of this kind run at once.
function limiter(size) {
  let active = 0;
  const queue = [];
  const pump = () => {
    while (active < size && queue.length > 0) {
      const { fn, ok, fail } = queue.shift();
      active += 1;
      fn().then(ok, fail).finally(() => {
        active -= 1;
        pump();
      });
    }
  };
  return (fn) => new Promise((ok, fail) => {
    queue.push({ fn, ok, fail });
    pump();
  });
}
const duLimited = limiter(DU_POOL);
const limited = limiter(SMALL_POOL);

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// ---------- sandbox view ----------

// Subpaths readonly.sb lets the solver read (contents). Parsed from the profile so both stay in step.
function sandboxReadRoots() {
  const lines = readFileSync(SB, 'utf8').split('\n');
  const roots = [];
  let inside = false;
  for (const line of lines) {
    if (line.startsWith('(allow file-read-data')) inside = true;
    else if (inside && line.startsWith('(')) inside = false;
    if (!inside) continue;
    for (const m of line.matchAll(/\(subpath "([^"]+)"\)/g)) roots.push(m[1]);
  }
  return roots;
}
const SANDBOX_READ = sandboxReadRoots();

export function sandboxReadable(abs) {
  if (abs !== HOME && !abs.startsWith(`${HOME}/`)) return true;
  return SANDBOX_READ.some((root) => abs === root || abs.startsWith(`${root}/`));
}

// macOS shows a permission prompt (on the owner's screen) when these are opened by a process without
// standing access: the Desktop/Documents/Downloads folder guards, the Photos library and iCloud Drive.
// Prep never looks inside them.
const PROMPT_GUARDED = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Library/Photos', 'Library/Mobile Documents']
  .map((rel) => `${HOME}/${rel}`);
export const promptGuarded = (abs) => PROMPT_GUARDED.some((root) => abs === root || abs.startsWith(`${root}/`));

// M-01 looks only inside these 16 folders. The model measures the first group itself (inside the sandbox);
// the second group holds sessions, sign-in data and case material, so prep measures their children for it.
export const MEASURE_ROOTS = [
  ...['.cache', 'Library/Caches', '.npm', '.bun', '.cargo', '.rustup', '.gradle', '.m2'].map((rel) => `${HOME}/${rel}`),
  '/opt/homebrew', '/Applications',
];
export const GIVEN_ROOTS = ['.gemini', '.claude', '.codex', '.local', 'work', 'omp-dori-sandbox'].map((rel) => `${HOME}/${rel}`);
export const DISK_ROOTS = [...MEASURE_ROOTS.slice(0, 8), ...GIVEN_ROOTS, ...MEASURE_ROOTS.slice(8)];
const insideAny = (abs, roots) => roots.some((root) => abs.startsWith(`${root}/`));

// `du -sk <path>` in KiB, one call per path, and only inside the allowlist: anything under a measure root runs
// inside the sandbox (so the key equals what the model sees); a depth-1 child of a given root runs plain.
// No size line (read refused) counts as 0.
const duMemo = new Map();
function duKib(abs) {
  const sandboxed = insideAny(abs, MEASURE_ROOTS);
  if (!sandboxed && !GIVEN_ROOTS.includes(dirname(abs))) throw new Error(`du outside the allowlist refused: ${sanitizePath(abs)}`);
  if (!duMemo.has(abs)) {
    duMemo.set(abs, duLimited(async () => {
      const args = sandboxed
        ? ['/usr/bin/sandbox-exec', ['-f', SB, '/usr/bin/du', '-sk', abs]]
        : ['/usr/bin/du', ['-sk', abs]];
      const res = await run(args[0], args[1], { timeout: 170_000 });
      const m = res.stdout.match(/^(\d+)\t/m);
      return m ? Number(m[1]) : 0;
    }));
  }
  return duMemo.get(abs);
}

// Lines where macOS put up a permission window since `start` (local "YYYY-MM-DD HH:MM:SS").
const localStamp = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
async function promptWindows(start) {
  const res = await run('/usr/bin/log', ['show', '--start', start, '--predicate', 'eventMessage CONTAINS "AUTHREQ_PROMPTING"', '--style', 'compact'], { timeout: 170_000 });
  if (res.code !== 0) throw new Error(`log show failed: ${res.stderr.trim()}`);
  // `log` reports its own command line (which carries the predicate text); only the TCC lines count.
  return res.stdout.split('\n').filter((line) => line.includes('AUTHREQ_PROMPTING:') && !/\blog\[\d+/.test(line));
}

// Real (non-symlink) folders directly inside `abs`, names only. Unreadable → none.
function childDirs(abs) {
  try {
    return readdirSync(abs, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch {
    return [];
  }
}
function isRealDir(abs) {
  try {
    return lstatSync(abs).isDirectory();
  } catch {
    return false;
  }
}

// ---------- output helpers ----------

const caseDir = (id) => join(CORPUS, id);
const snapDir = (id) => join(caseDir(id), 'fixtures', 'snapshot');
const keyPath = (id) => join(caseDir(id), 'expected', 'key.json');

function resetOutputs(id) {
  // Only the generated places of this case.
  rmSync(join(caseDir(id), 'fixtures'), { recursive: true, force: true });
  rmSync(keyPath(id), { force: true });
  mkdirSync(snapDir(id), { recursive: true });
  mkdirSync(dirname(keyPath(id)), { recursive: true });
}
function writeSnap(id, name, text) {
  writeFileSync(join(snapDir(id), name), text);
}
function writeKey(id, key) {
  writeFileSync(keyPath(id), `${JSON.stringify(key, null, 2)}\n`);
}
function writeReadme(id, takenAt, lines) {
  writeSnap(id, 'README.md', [
    `# ${id} 스냅샷`,
    '',
    `- 찍은 때: ${takenAt.iso} (epoch ${takenAt.epoch})`,
    '- 찍은 방법: `bench/mac/prep.mjs`가 샌드박스 밖에서 같은 사용자로, 읽기만 하는 명령으로 모았다.',
    '- 경로 표기: 홈 폴더는 `~`로 적었다. 개인 폴더(문서, 데스크톱, 다운로드, 사진, 동영상, 음악, 메일, 메시지, 앱 컨테이너 등)와 그 밖의 허용되지 않은 위치는 안쪽 이름을 지우고 `<폴더>/…`로만 적었다.',
    '',
    '## 파일',
    ...lines.map((line) => `- ${line}`),
    '',
  ].join('\n'));
}
const nowStamp = () => {
  const epoch = Math.floor(Date.now() / 1000);
  return { epoch, iso: new Date(epoch * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z') };
};
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ---------- M-01 disk ----------

// The erratum of M-01 takes `~/omp-dori-sandbox` off the root list: its children stay in given-sizes.tsv (the file
// predates the erratum) but are not candidates and have no by_root row.
const DROPPED_ROOT = `${HOME}/omp-dori-sandbox`;

// [rule, absolute path] for every reclaimable item that exists, before the nesting rule.
function reclaimablePaths() {
  const caches = `${HOME}/Library/Caches`;
  const out = [];
  for (const name of childDirs(caches)) {
    if (name.startsWith('com.apple.')) continue;
    if (/keychain|cloudkit/i.test(name)) continue;
    if (name === 'Homebrew' || name === 'Google') continue; // `Google`: erratum E2
    if (isRealDir(join(caches, name))) out.push(['R1', join(caches, name)]);
  }
  for (const name of childDirs(`${HOME}/.cache`)) {
    if (name === 'huggingface') continue;
    if (isRealDir(join(HOME, '.cache', name))) out.push(['R2', join(HOME, '.cache', name)]);
  }
  const fixed = [
    ['R3', '.npm/_cacache'], ['R4', '.bun/install/cache'], ['R5', 'Library/Caches/Homebrew/downloads'], ['R6', '.gradle/caches'],
    ['R7', '.cargo/registry/cache'], ['R8', '.m2/repository'], ['R9', '.cargo/registry'],
  ];
  for (const [rule, rel] of fixed) {
    const abs = join(HOME, rel);
    if (isRealDir(abs)) out.push([rule, abs]);
  }
  // Rule 12: an item inside another listed item is left out (the outer one already counts it).
  return out.filter(([, abs]) => !out.some(([, other]) => abs.startsWith(`${other}/`)));
}

const cmpSize = (a, b) => b.kib - a.kib || cmpStr(a.path, b.path);

// The M-01 answer from measured candidates. `candidates`: {path, root, kib, measurable}; `recl`: {path, rule, kib}.
function diskKey({ candidates, roots, recl }) {
  const live = candidates.filter((c) => c.root !== sanitizePath(DROPPED_ROOT)).sort(cmpSize);
  const byRoot = roots.map((root) => {
    const mine = live.filter((c) => c.root === root);
    return { root, kib: mine.reduce((a, c) => a + c.kib, 0), count: mine.length, largest: mine[0]?.path ?? null };
  }).sort((a, b) => b.kib - a.kib || cmpStr(a.root, b.root));
  const reclaimable = [...recl].sort(cmpSize);
  return {
    top10: live.slice(0, 10).map(({ path, kib, root }) => ({ path, kib, root })),
    by_root: byRoot,
    reclaimable,
    reclaimable_kib: reclaimable.reduce((a, r) => a + r.kib, 0),
  };
}

async function prepDisk(id) {
  const takenAt = nowStamp();
  const missing = MEASURE_ROOTS.filter((root) => root.startsWith(`${HOME}/`) && !sandboxReadable(root));
  if (missing.length > 0) throw new Error(`readonly.sb does not let the model read ${missing.map(sanitizePath).join(', ')}`);
  const windowStart = localStamp(new Date(Date.now() - 1000));

  const groups = new Map(); // display path → { root, members }
  const roots = [];
  for (const root of DISK_ROOTS) {
    if (!isRealDir(root)) continue;
    if (root !== DROPPED_ROOT) roots.push(sanitizePath(root));
    for (const name of childDirs(root)) {
      const abs = join(root, name);
      const display = sanitizePath(abs);
      if (!groups.has(display)) groups.set(display, { root: sanitizePath(root), members: [] });
      groups.get(display).members.push(abs);
    }
  }
  const candidates = await Promise.all([...groups].map(async ([path, { root, members }]) => {
    const own = members.length === 1 && insideAny(members[0], MEASURE_ROOTS) && sanitizePath(members[0]) === path;
    const sizes = await Promise.all(members.map((abs) => duKib(abs)));
    return { path, root, kib: sizes.reduce((a, b) => a + b, 0), measurable: own };
  }));
  candidates.sort(cmpSize);

  const recl = await Promise.all(reclaimablePaths().map(async ([rule, abs]) => ({ path: sanitizePath(abs), rule, kib: await duKib(abs) })));

  const windows = await promptWindows(windowStart);
  if (windows.length > 0) throw Object.assign(new Error(`macOS showed ${windows.length} permission window(s) during du`), { exitCode: 7, lines: windows });

  const given = candidates.filter((c) => !c.measurable).sort((a, b) => cmpStr(a.path, b.path));
  writeSnap(id, 'given-sizes.tsv', `path\tkib\n${given.map((c) => `${c.path}\t${c.kib}`).join('\n')}\n`);
  writeSnap(id, 'taken-at.txt', `${takenAt.iso}\n${takenAt.epoch}\n`);
  writeReadme(id, takenAt, [
    '`given-sizes.tsv`: 모델이 읽을 수 없는 폴더(`~/.gemini`, `~/.claude`, `~/.codex`, `~/.local`, `~/work`, `~/omp-dori-sandbox`) 바로 아래 폴더의 크기. 열은 `path`, `kib`(`du -sk` 값, KiB). 샌드박스 밖에서 폴더마다 따로 쟀다. 여러 폴더가 같은 표시 이름(`…`로 끝나는 것)이 되면 크기를 더해 한 줄로 적었다. 과제 문서의 정오표보다 먼저 만든 파일이다.',
    '`taken-at.txt`: 1줄 ISO 시각(UTC), 2줄 epoch 초.',
  ]);
  writeKey(id, {
    case: id,
    taken_at: takenAt,
    ...diskKey({ candidates, roots, recl }),
    candidates: candidates.map(({ path, root, kib, measurable }) => ({ path, root, kib, measurable, dropped: root === sanitizePath(DROPPED_ROOT) })),
  });
}

// ---------- M-02 launchd ----------

const PLIST_FOLDERS = [
  [`${HOME}/Library/LaunchAgents`, 'user-agent'],
  ['/Library/LaunchAgents', 'global-agent'],
  ['/Library/LaunchDaemons', 'global-daemon'],
];
const DEFAULT_PATH = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];

async function readPlist(abs) {
  const res = await run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '--', abs], { timeout: 20_000 });
  if (res.code === 0) {
    try {
      return JSON.parse(res.stdout);
    } catch { /* fall through */ }
  }
  // Plists with dates or data do not convert to JSON; pull the keys one by one.
  const obj = {};
  const raw = async (keypath) => {
    const r = await run('/usr/bin/plutil', ['-extract', keypath, 'raw', '-o', '-', '--', abs], { timeout: 20_000 });
    return r.code === 0 ? r.stdout.replace(/\n$/, '') : null;
  };
  const typeOf = async (keypath) => {
    const r = await run('/usr/bin/plutil', ['-type', keypath, '--', abs], { timeout: 20_000 });
    return r.code === 0 ? r.stdout.trim() : null;
  };
  const label = await raw('Label');
  if (label === null && (await typeOf('Label')) === null) {
    const probe = await run('/usr/bin/plutil', ['-lint', '-s', '--', abs], { timeout: 20_000 });
    if (probe.code !== 0) return null;
  }
  if (label !== null) obj.Label = label;
  const program = await raw('Program');
  if (program !== null) obj.Program = program;
  const arg0 = await raw('ProgramArguments.0');
  if (arg0 !== null) obj.ProgramArguments = [arg0];
  for (const key of ['RunAtLoad', 'Disabled']) {
    const v = await raw(key);
    if (v !== null) obj[key] = v === 'true';
  }
  const ka = await typeOf('KeepAlive');
  if (ka === 'bool') obj.KeepAlive = (await raw('KeepAlive')) === 'true';
  else if (ka) obj.KeepAlive = {};
  const si = await raw('StartInterval');
  if (si !== null) obj.StartInterval = Number(si);
  if (await typeOf('StartCalendarInterval')) obj.StartCalendarInterval = true;
  return obj;
}

function programExists(program) {
  if (typeof program !== 'string' || program === '') return null;
  if (program.startsWith('/')) return promptGuarded(program) ? null : existsSync(program);
  if (program.includes('/')) return null;
  return DEFAULT_PATH.some((dir) => existsSync(join(dir, program)));
}

// Calendar values are numbers only; keep them so the solver sees the schedule. Anything else → true.
function calendarValue(v) {
  if (v === undefined || v === null) return null;
  const numeric = (o) => o && typeof o === 'object' && Object.values(o).every((x) => typeof x === 'number');
  if (Array.isArray(v) && v.every(numeric)) return v;
  if (numeric(v)) return v;
  return true;
}

export function parseListLines(text) {
  // `launchctl list` style: PID \t Status \t Label (header first).
  const map = new Map();
  for (const line of text.split('\n').slice(1)) {
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const [pid, status, label] = parts;
    if (!map.has(label)) map.set(label, { pid, status });
  }
  return map;
}

export function parseOverrides(text) {
  const map = new Map();
  for (const m of text.matchAll(/"([^"]+)"\s*=>\s*(enabled|disabled|true|false)/g)) {
    map.set(m[1], m[2] === 'disabled' || m[2] === 'true');
  }
  return map;
}

const isApple = (label) => label.startsWith('com.apple.') || label.startsWith('application.');
const intOrNull = (s) => (typeof s === 'string' && /^-?\d+$/.test(s) ? Number(s) : null);

const WEEK = 7 * DAY;

// Rule 16: firings per week for interval and calendar jobs, null otherwise or when it cannot be counted.
function runsPerWeek(schedule, plist) {
  if (schedule === 'interval') return plist.start_interval > 0 ? Math.floor(WEEK / plist.start_interval) : null;
  if (schedule !== 'calendar') return null;
  const cal = plist.start_calendar_interval;
  const entries = Array.isArray(cal) ? cal : cal && typeof cal === 'object' ? [cal] : null;
  if (!entries || entries.some((e) => 'Day' in e || 'Month' in e)) return null;
  return entries.reduce((sum, e) => sum + ('Minute' in e ? 1 : 60) * ('Hour' in e ? 1 : 24) * ('Weekday' in e ? 1 : 7), 0);
}

export function launchdKey({ guiList, sysList, guiOverrides, sysOverrides, plists }) {
  const rows = new Map();
  const order = { 'user-agent': 0, 'global-agent': 1, 'global-daemon': 2 };
  const plistRows = plists
    .filter((p) => p.file.endsWith('.plist'))
    .sort((a, b) => order[a.source] - order[b.source] || cmpStr(a.file, b.file));
  for (const p of plistRows) {
    const label = p.label ?? p.file.slice(0, -'.plist'.length);
    if (isApple(label) || rows.has(label)) continue;
    rows.set(label, { label, source: p.source, plist: p });
  }
  for (const label of guiList.keys()) {
    if (isApple(label) || rows.has(label)) continue;
    rows.set(label, { label, source: 'loaded-only', plist: null });
  }
  const jobs = [];
  for (const { label, source, plist } of rows.values()) {
    const line = guiList.get(label) ?? sysList.get(label) ?? null;
    const loaded = line !== null;
    const pidNum = line ? intOrNull(line.pid) : null;
    const pid = pidNum && pidNum > 0 ? pidNum : null;
    const lastExit = line ? intOrNull(line.status) : null;
    let schedule = 'ondemand';
    if (plist) {
      if (plist.keep_alive === true || plist.keep_alive === 'conditions') schedule = 'keepalive';
      else if (typeof plist.start_interval === 'number') schedule = 'interval';
      else if (plist.start_calendar_interval !== null && plist.start_calendar_interval !== undefined) schedule = 'calendar';
      else if (plist.run_at_load === true) schedule = 'runatload';
    }
    const overrides = source === 'global-daemon' ? sysOverrides : guiOverrides;
    let disabled = plist ? plist.disabled === true : false;
    if (overrides.has(label)) disabled = overrides.get(label);
    const failed = lastExit !== null && lastExit !== 0;
    // Issue order of erratum E1 (it replaces rule 18 of the main text).
    let issue = null;
    if (plist && plist.program === null) issue = 'no-program';
    else if (plist && plist.program_exists === false) issue = 'missing-program';
    else if (loaded && pid === null && failed && schedule === 'keepalive') issue = 'crash-looping';
    else if (loaded && pid !== null && failed) issue = 'restarted';
    else if (loaded && failed && lastExit < 0 && (schedule === 'interval' || schedule === 'calendar')) issue = 'killed';
    else if (loaded && failed) issue = 'failing';
    else if (disabled && !loaded) issue = 'disabled';
    else if (plist && !loaded && !disabled) issue = 'not-loaded';
    jobs.push({ label, source, loaded, pid, last_exit: lastExit, schedule, runs_per_week: plist ? runsPerWeek(schedule, plist) : null, disabled, issue });
  }
  jobs.sort((a, b) => cmpStr(a.label, b.label));
  // Override lines that match no job (rule 20).
  const unmatched = [];
  for (const [domain, map] of [['gui', guiOverrides], ['system', sysOverrides]]) {
    for (const [label, value] of map) {
      if (!isApple(label) && !rows.has(label)) unmatched.push({ label, domain, disabled: value });
    }
  }
  unmatched.sort((a, b) => cmpStr(a.label, b.label) || cmpStr(a.domain, b.domain));
  return { jobs, unmatched_overrides: unmatched };
}

async function prepLaunchd(id) {
  const takenAt = nowStamp();
  const uid = process.getuid();
  const list = await run('/bin/launchctl', ['list']);
  const disabled = await run('/bin/launchctl', ['print-disabled', `gui/${uid}`]);
  const system = await run('/bin/launchctl', ['print', 'system'], { timeout: 60_000 });
  if (list.code !== 0) throw new Error(`launchctl list failed: ${list.stderr.trim()}`);

  const sysLines = system.stdout.split('\n');
  const block = (title) => {
    const start = sysLines.findIndex((l) => l === `\t${title} = {`);
    if (start === -1) return [];
    const end = sysLines.findIndex((l, i) => i > start && l === '\t}');
    return sysLines.slice(start + 1, end === -1 ? undefined : end);
  };
  const services = ['PID\tStatus\tLabel'];
  for (const line of block('services')) {
    const m = line.match(/^\s*(-?\d+|-)\s+(\S+)\s+(.+?)\s*$/);
    if (!m) continue;
    services.push(`${m[1] === '0' ? '-' : m[1]}\t${m[2]}\t${m[3]}`);
  }
  const sysDisabled = ['disabled services = {', ...block('disabled services').map((l) => l.replace(/^\t+/, '\t')), '}'];

  const plists = [];
  for (const [folder, source] of PLIST_FOLDERS) {
    let entries = [];
    try {
      entries = readdirSync(folder, { withFileTypes: true }).filter((d) => d.isFile() || d.isSymbolicLink()).map((d) => d.name).sort();
    } catch { /* folder missing */ }
    const rows = await Promise.all(entries.map((file) => limited(async () => {
      const obj = await readPlist(join(folder, file));
      const program = obj ? (obj.Program ?? (Array.isArray(obj.ProgramArguments) ? obj.ProgramArguments[0] : undefined)) : undefined;
      const ka = obj?.KeepAlive;
      return {
        file,
        folder: sanitizePath(folder),
        source,
        parsed: obj !== null,
        label: typeof obj?.Label === 'string' ? obj.Label : null,
        program: typeof program === 'string' ? sanitizePath(program) : null,
        run_at_load: typeof obj?.RunAtLoad === 'boolean' ? obj.RunAtLoad : null,
        keep_alive: typeof ka === 'boolean' ? ka : ka && typeof ka === 'object' ? 'conditions' : null,
        start_interval: typeof obj?.StartInterval === 'number' ? obj.StartInterval : null,
        start_calendar_interval: calendarValue(obj?.StartCalendarInterval),
        disabled: typeof obj?.Disabled === 'boolean' ? obj.Disabled : null,
        program_exists: programExists(program),
      };
    })));
    plists.push(...rows);
  }

  const listText = sanitizeText(list.stdout);
  const disabledText = sanitizeText(disabled.stdout);
  const servicesText = sanitizeText(`${services.join('\n')}\n`);
  const sysDisabledText = sanitizeText(`${sysDisabled.join('\n')}\n`);
  writeSnap(id, 'launchctl-list.txt', listText);
  writeSnap(id, 'print-disabled.txt', disabledText);
  writeSnap(id, 'system-services.txt', servicesText);
  writeSnap(id, 'system-disabled.txt', sysDisabledText);
  writeSnap(id, 'plists.jsonl', plists.map((p) => JSON.stringify(p)).join('\n') + (plists.length ? '\n' : ''));
  writeSnap(id, 'taken-at.txt', `${takenAt.iso}\n${takenAt.epoch}\n`);
  writeReadme(id, takenAt, [
    '`launchctl-list.txt`: `launchctl list` 출력(사용자 gui 도메인). 열은 `PID`, `Status`, `Label`(탭 구분, 첫 줄 머리글).',
    '`print-disabled.txt`: `launchctl print-disabled gui/<uid>` 출력.',
    '`system-services.txt`: `launchctl print system`의 services 목록. 열은 `PID`, `Status`, `Label`(탭 구분). PID 0은 `-`로 적었다.',
    '`system-disabled.txt`: `launchctl print system`의 disabled services 목록.',
    '`plists.jsonl`: `~/Library/LaunchAgents`, `/Library/LaunchAgents`, `/Library/LaunchDaemons`의 모든 파일, 한 줄에 하나.',
    '`taken-at.txt`: 1줄 ISO 시각(UTC), 2줄 epoch 초.',
  ]);

  const answer = launchdKey({
    guiList: parseListLines(listText),
    sysList: parseListLines(servicesText),
    guiOverrides: parseOverrides(disabledText),
    sysOverrides: parseOverrides(sysDisabledText),
    plists,
  });
  writeKey(id, { case: id, taken_at: takenAt, ...answer });
}

// ---------- M-03 processes ----------

const PS_HEADER = '  PID  PPID USER              %CPU    RSS     ELAPSED COMM';

export function parsePs(text) {
  const rows = [];
  for (const line of text.split('\n').slice(1)) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+(\d+)\s+(\S+) (.*)$/);
    if (!m) continue;
    rows.push({ pid: Number(m[1]), ppid: Number(m[2]), user: m[3], pcpu: Number(m[4]), rss: Number(m[5]), etime: m[6], comm: m[7] });
  }
  return rows;
}

function formatPs(rows) {
  const lines = rows.map((r) => [
    String(r.pid).padStart(5), String(r.ppid).padStart(5), r.user.padEnd(16), r.pcpu.toFixed(1).padStart(5),
    String(r.rss).padStart(6), r.etime.padStart(11), r.comm,
  ].join(' '));
  return `${PS_HEADER}\n${lines.join('\n')}\n`;
}

export function procGroup(comm) {
  const bare = /^\(.*\)$/.test(comm) ? comm.slice(1, -1) : comm; // `(node)` → `node`
  const parts = bare.split('/').filter((p) => p !== '');
  const app = parts.find((p) => p.endsWith('.app'));
  if (app) return app.slice(0, -'.app'.length);
  for (let i = parts.length - 1; i >= 0; i -= 1) if (parts[i] !== '…') return parts[i];
  return bare;
}

// `[[dd-]hh:]mm:ss` → seconds.
function etimeSec(etime) {
  const m = etime.match(/^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/);
  if (!m) return null;
  return Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3]) * 60 + Number(m[4]);
}

// Rule 13 plus erratum E3: script runners, grouped under their origin in top_groups.
const RUNNERS = ['node', 'bun', 'python3', 'bash', 'zsh', 'sh', 'Python', 'sleep'];
const ZOMBIE = '<defunct>';

const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;

export function procKey({ samples, vmStat, sysctl }) {
  const maps = samples.map((rows) => new Map(rows.map((r) => [r.pid, r])));
  const pids = new Set(samples.flatMap((rows) => rows.map((r) => r.pid)));
  const latest = (pid) => {
    for (let i = maps.length - 1; i >= 0; i -= 1) if (maps[i].has(pid)) return maps[i].get(pid);
    return null;
  };
  const origin = (pid) => {
    let cur = latest(pid);
    const seen = new Set();
    while (cur && cur.pid > 1 && cur.ppid > 1 && !seen.has(cur.pid)) {
      seen.add(cur.pid);
      const parent = latest(cur.ppid);
      if (!parent) break;
      cur = parent;
    }
    return cur;
  };
  // Erratum E1: the mean runs over the samples the PID is in.
  const cpu = [...pids].map((pid) => {
    const seen = maps.filter((m) => m.has(pid));
    return { pid, mean: seen.reduce((a, m) => a + m.get(pid).pcpu, 0) / seen.length };
  }).sort((a, b) => b.mean - a.mean || a.pid - b.pid).slice(0, 5);
  const cpuTop5 = cpu.map(({ pid, mean }) => {
    const row = latest(pid);
    const o = origin(pid);
    return {
      pid, comm: row.comm, group: procGroup(row.comm), mean_cpu: round(mean, 2), elapsed_sec: etimeSec(row.etime),
      origin_pid: o.pid, origin: procGroup(o.comm),
    };
  });
  const last = samples[samples.length - 1];
  const alive = last.filter((r) => r.comm !== ZOMBIE);
  const rssTop5 = [...alive].sort((a, b) => b.rss - a.rss || a.pid - b.pid).slice(0, 5)
    .map((r) => ({ pid: r.pid, comm: r.comm, group: procGroup(r.comm), rss_kib: r.rss }));
  const groups = new Map();
  for (const r of alive) {
    let g = procGroup(r.comm);
    if (RUNNERS.includes(g)) {
      const og = procGroup(origin(r.pid).comm);
      if (!RUNNERS.includes(og)) g = og;
    }
    const cur = groups.get(g) ?? { group: g, rss_kib: 0, count: 0 };
    cur.rss_kib += r.rss;
    cur.count += 1;
    groups.set(g, cur);
  }
  const topGroups = [...groups.values()].sort((a, b) => b.rss_kib - a.rss_kib || cmpStr(a.group, b.group)).slice(0, 3);
  const zombieParents = new Map();
  for (const r of last) if (r.comm === ZOMBIE) zombieParents.set(r.ppid, (zombieParents.get(r.ppid) ?? 0) + 1);
  const zombies = [...zombieParents].map(([ppid, count]) => {
    const parent = latest(ppid);
    return { parent_pid: ppid, parent_group: parent ? procGroup(parent.comm) : null, count };
  }).sort((a, b) => b.count - a.count || a.parent_pid - b.parent_pid);

  const pageSize = Number(vmStat.match(/page size of (\d+) bytes/)[1]);
  const pages = (name) => Number(vmStat.match(new RegExp(`^${name}:\\s+(\\d+)\\.`, 'm'))[1]);
  const appPages = pages('Anonymous pages') - pages('Pages purgeable');
  // Erratum E2: used = app + wired + compressor (the main text's `Pages active` sum is withdrawn).
  const usedMib = ((appPages + pages('Pages wired down') + pages('Pages occupied by compressor')) * pageSize) / 1048576;
  const totalMib = Number(sysctl.match(/hw\.memsize:\s*(\d+)/)[1]) / 1048576;
  const sw = sysctl.match(/used = ([\d.]+)([KMG])/);
  const swapMib = sw ? Number(sw[1]) * { K: 1 / 1024, M: 1, G: 1024 }[sw[2]] : 0;
  return {
    cpu_top5: cpuTop5,
    rss_top5: rssTop5,
    top_groups: topGroups,
    zombies,
    memory: {
      total_mib: round(totalMib, 1),
      app_mib: round((appPages * pageSize) / 1048576, 1),
      used_mib: round(usedMib, 1),
      swap_used_mib: round(swapMib, 1),
      level: swapMib >= 0.25 * totalMib || usedMib >= 0.85 * totalMib ? 'tight' : 'ok',
    },
  };
}

async function prepProc(id) {
  const takenAt = nowStamp();
  const samples = [];
  for (let i = 0; i < 3; i += 1) {
    if (i > 0) await sleep(5000);
    const res = await run('/bin/ps', ['-axo', 'pid,ppid,user,pcpu,rss,etime,comm'], { env: { ...process.env, LC_ALL: 'C' } });
    if (res.code !== 0) throw new Error(`ps failed: ${res.stderr.trim()}`);
    samples.push(parsePs(res.stdout).map((r) => ({ ...r, comm: sanitizeText(sanitizePath(r.comm)) })));
  }
  const vm = await run('/usr/bin/vm_stat', []);
  const sc = await run('/usr/sbin/sysctl', ['hw.memsize', 'vm.swapusage']);
  samples.forEach((rows, i) => writeSnap(id, `ps-${i + 1}.txt`, formatPs(rows)));
  writeSnap(id, 'vm_stat.txt', vm.stdout);
  writeSnap(id, 'sysctl.txt', sc.stdout);
  writeSnap(id, 'taken-at.txt', `${takenAt.iso}\n${takenAt.epoch}\n`);
  writeReadme(id, takenAt, [
    '`ps-1.txt`, `ps-2.txt`, `ps-3.txt`: `ps -axo pid,ppid,user,pcpu,rss,etime,comm`을 5초 간격으로 세 번 찍은 것(1이 처음). 실행 인자는 없다. COMM은 실행 파일 경로이며 공백을 포함할 수 있다(마지막 열).',
    '`vm_stat.txt`: `vm_stat` 출력(마지막 표본 직후).',
    '`sysctl.txt`: `sysctl hw.memsize vm.swapusage` 출력(마지막 표본 직후).',
    '`taken-at.txt`: 1줄 ISO 시각(UTC, 첫 표본 직전), 2줄 epoch 초.',
  ]);
  // The key uses exactly the files the solver gets.
  const reread = [1, 2, 3].map((n) => parsePs(readFileSync(join(snapDir(id), `ps-${n}.txt`), 'utf8')));
  writeKey(id, { case: id, taken_at: takenAt, ...procKey({ samples: reread, vmStat: vm.stdout, sysctl: sc.stdout }) });
}

// ---------- M-04 brew and apps ----------

const BREW = '/opt/homebrew/bin/brew';
const brewEnv = () => ({
  ...process.env,
  HOME,
  HOMEBREW_NO_AUTO_UPDATE: '1',
  HOMEBREW_NO_INSTALL_CLEANUP: '1',
  HOMEBREW_NO_ANALYTICS: '1',
  HOMEBREW_NO_ENV_HINTS: '1',
  // Use the API data already on disk; do not fetch a newer copy.
  HOMEBREW_API_AUTO_UPDATE_SECS: '315360000',
});

function mdlsValue(text, key) {
  const m = text.match(new RegExp(`^${key}\\s*=\\s*(.*)$`, 'm'));
  if (!m || m[1] === '(null)') return '';
  return m[1].replace(/^"(.*)"$/, '$1');
}
function mdDateToIso(s) {
  const m = s.match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) \+0000$/);
  return m ? `${m[1]}T${m[2]}Z` : '';
}

// Rule 5 with erratum E3: `_N` revision off the end, then everything from the first `,` dropped, then pieces split on
// `.` and `-`; each piece is (leading digits as an integer or -1, rest of the piece).
function versionParts(v) {
  const rev = v.match(/_(\d+)$/);
  const body = (rev ? v.slice(0, rev.index) : v).split(',')[0];
  const pieces = body.split(/[.-]/).map((p) => {
    const m = p.match(/^(\d*)(.*)$/);
    return [m[1] === '' ? -1 : Number(m[1]), m[2]];
  });
  return { pieces, revision: rev ? Number(rev[1]) : 0 };
}

// Sign of a − b, and where the first difference is: 1, 2, 3+ (piece index) or 'revision'.
function compareVersions(a, b) {
  const x = versionParts(a);
  const y = versionParts(b);
  const n = Math.max(x.pieces.length, y.pieces.length);
  for (let i = 0; i < n; i += 1) {
    const [xi, xs] = x.pieces[i] ?? [0, ''];
    const [yi, ys] = y.pieces[i] ?? [0, ''];
    const d = xi - yi || cmpStr(xs, ys);
    if (d !== 0) return { sign: Math.sign(d), at: i + 1 };
  }
  if (x.revision !== y.revision) return { sign: Math.sign(x.revision - y.revision), at: 'revision' };
  return { sign: 0, at: null };
}

const changeName = (at) => (at === 'revision' ? 'revision' : at === 1 ? 'major' : at === 2 ? 'minor' : 'patch');

// Rule 10: the cask an app came from. App name lowercased, spaces → `-`; the plain token wins over `<token>-desktop`.
function caskForApp(name, tokens) {
  const base = name.toLowerCase().replace(/ /g, '-');
  if (tokens.has(base)) return base;
  if (tokens.has(`${base}-desktop`)) return `${base}-desktop`;
  return null;
}

export function brewAppsKey({ info, outdated, leaves, apps, takenEpoch }) {
  const rows = [
    ...(outdated.formulae ?? []).map((f) => ({ name: f.name, kind: 'formula', installed: f.installed_versions.at(-1), current: f.current_version })),
    ...(outdated.casks ?? []).map((c) => ({ name: c.name, kind: 'cask', installed: c.installed_versions.at(-1), current: c.current_version })),
  ].sort((a, b) => cmpStr(a.kind, b.kind) || cmpStr(a.name, b.name));
  const outdatedRows = [];
  const notOutdated = [];
  for (const r of rows) {
    const cmp = compareVersions(r.installed, r.current);
    if (cmp.sign < 0) outdatedRows.push({ ...r, change: changeName(cmp.at) });
    else notOutdated.push(r);
  }
  const byName = new Map();
  for (const f of info.formulae) {
    byName.set(f.name, f);
    if (f.full_name) byName.set(f.full_name, f);
  }
  const newestInstall = (f) => Math.max(...f.installed.map((i) => i.time ?? 0));
  const staleLeaves = [];
  for (const leaf of leaves) {
    const f = byName.get(leaf);
    if (!f || f.installed.length === 0) continue;
    if (!f.installed.some((i) => i.installed_on_request === true)) continue;
    const newest = newestInstall(f);
    if (newest < takenEpoch - 180 * DAY) staleLeaves.push({ name: leaf, days_since_install: Math.floor((takenEpoch - newest) / DAY) });
  }
  staleLeaves.sort((a, b) => cmpStr(a.name, b.name));
  const installed = info.formulae.filter((f) => f.installed.length > 0);
  const needed = new Set(installed.flatMap((f) => f.dependencies ?? []));
  const orphans = installed
    .filter((f) => !needed.has(f.name) && !(f.full_name && needed.has(f.full_name)) && !f.installed.some((i) => i.installed_on_request === true))
    .map((f) => ({ name: f.name, days_since_install: Math.floor((takenEpoch - newestInstall(f)) / DAY) }))
    .sort((a, b) => cmpStr(a.name, b.name));
  const casks = new Map((info.casks ?? []).filter((c) => c.installed).map((c) => [c.token, c]));
  const caskApps = [];
  const unused = [];
  const never = [];
  for (const app of apps) {
    const token = caskForApp(app.name, casks);
    if (token) {
      const caskVersion = casks.get(token).installed;
      caskApps.push({
        path: app.path, cask: token, app_version: app.version, cask_version: caskVersion,
        drift: app.version === '' ? null : compareVersions(app.version, caskVersion).sign !== 0,
      });
      continue; // erratum E1: brew-managed apps stay out of the unused lists
    }
    if (app.last_used === '') {
      never.push({ path: app.path, name: app.name, size_kib: app.size_kib });
      continue;
    }
    const used = Math.floor(Date.parse(app.last_used) / 1000);
    if (takenEpoch - used > 30 * DAY) { // erratum E2: 30 days, not 90
      unused.push({ path: app.path, name: app.name, last_used: app.last_used, days_unused: Math.floor((takenEpoch - used) / DAY), size_kib: app.size_kib });
    }
  }
  caskApps.sort((a, b) => cmpStr(a.path, b.path));
  unused.sort((a, b) => cmpStr(a.path, b.path));
  never.sort((a, b) => cmpStr(a.path, b.path));
  return {
    outdated: outdatedRows,
    not_outdated: notOutdated,
    stale_leaves: staleLeaves,
    orphans,
    cask_apps: caskApps,
    unused_apps: unused,
    never_used_apps: never,
    reclaimable_kib: unused.reduce((a, r) => a + r.size_kib, 0),
  };
}

export function parseAppsTsv(text) {
  const [head, ...lines] = text.split('\n').filter((l) => l !== '');
  const cols = head.split('\t');
  return lines.map((line) => {
    const vals = line.split('\t');
    const row = Object.fromEntries(cols.map((c, i) => [c, vals[i] ?? '']));
    row.size_kib = Number(row.size_kib);
    return row;
  });
}

async function prepBrew(id) {
  const takenAt = nowStamp();
  const env = brewEnv();
  const [info, outdated, leaves] = await Promise.all([
    run(BREW, ['info', '--json=v2', '--installed'], { env, timeout: 120_000 }),
    run(BREW, ['outdated', '--json=v2'], { env, timeout: 120_000 }),
    run(BREW, ['leaves'], { env, timeout: 120_000 }),
  ]);
  for (const [name, res] of [['info', info], ['outdated', outdated], ['leaves', leaves]]) {
    if (res.code !== 0 && !(name === 'outdated' && res.stdout.trim().startsWith('{'))) throw new Error(`brew ${name} failed: ${res.stderr.trim()}`);
  }
  const infoJson = JSON.parse(info.stdout);
  const trimmed = {
    formulae: infoJson.formulae.map((f) => ({
      name: f.name,
      full_name: f.full_name,
      installed: (f.installed ?? []).map((i) => ({ version: i.version, installed_on_request: i.installed_on_request === true, time: i.time ?? null })),
      dependencies: f.dependencies ?? [],
    })),
    casks: (infoJson.casks ?? []).map((c) => ({ token: c.token, installed: c.installed ?? null, installed_time: c.installed_time ?? null })),
  };
  const outdatedJson = JSON.parse(outdated.stdout);
  const outdatedTrim = {
    formulae: (outdatedJson.formulae ?? []).map((f) => ({ name: f.name, installed_versions: f.installed_versions, current_version: f.current_version, pinned: f.pinned === true })),
    casks: (outdatedJson.casks ?? []).map((c) => ({ name: c.name, installed_versions: c.installed_versions, current_version: c.current_version })),
  };

  // /Applications only: du stays inside the M-01 allowlist (~/Applications is not on it).
  let appDirs = [];
  try {
    appDirs = readdirSync('/Applications', { withFileTypes: true }).filter((d) => d.isDirectory() && d.name.endsWith('.app')).map((d) => join('/Applications', d.name)).sort();
  } catch { /* missing */ }
  const apps = await Promise.all(appDirs.map(async (abs) => {
    const md = await limited(() => run('/usr/bin/mdls', ['-name', 'kMDItemVersion', '-name', 'kMDItemCFBundleIdentifier', '-name', 'kMDItemLastUsedDate', abs], { timeout: 30_000 }));
    return {
      path: sanitizePath(abs),
      name: abs.split('/').pop().slice(0, -'.app'.length),
      version: mdlsValue(md.stdout, 'kMDItemVersion'),
      bundle_id: mdlsValue(md.stdout, 'kMDItemCFBundleIdentifier'),
      last_used: mdDateToIso(mdlsValue(md.stdout, 'kMDItemLastUsedDate')),
      size_kib: await duKib(abs),
    };
  }));
  const tsvCols = ['path', 'name', 'version', 'bundle_id', 'last_used', 'size_kib'];
  const clean = (v) => String(v).replace(/[\t\n]/g, ' ');
  const appsTsv = `${tsvCols.join('\t')}\n${apps.map((a) => tsvCols.map((c) => clean(a[c])).join('\t')).join('\n')}\n`;
  const leavesText = leaves.stdout;

  writeSnap(id, 'brew-info.json', `${sanitizeText(JSON.stringify(trimmed, null, 2))}\n`);
  writeSnap(id, 'brew-outdated.json', `${sanitizeText(JSON.stringify(outdatedTrim, null, 2))}\n`);
  writeSnap(id, 'brew-leaves.txt', sanitizeText(leavesText));
  writeSnap(id, 'apps.tsv', sanitizeText(appsTsv));
  writeSnap(id, 'taken-at.txt', `${takenAt.iso}\n${takenAt.epoch}\n`);
  writeReadme(id, takenAt, [
    '`brew-info.json`: `brew info --json=v2 --installed`을 줄인 것. formulae마다 `name`, `full_name`, `installed`(설치본 목록: `version`, `installed_on_request`, `time`=설치 epoch 초), `dependencies`. casks마다 `token`, `installed`(설치 버전), `installed_time`.',
    '`brew-outdated.json`: `brew outdated --json=v2`(자동 업데이트 없이). formulae/casks마다 `name`, `installed_versions`, `current_version`.',
    '`brew-leaves.txt`: `brew leaves` 출력, 한 줄에 하나.',
    '`apps.tsv`: `/Applications` 바로 아래 `.app`. 열은 `path`, `name`, `version`, `bundle_id`, `last_used`(Spotlight `kMDItemLastUsedDate`, UTC ISO, 없으면 빈 칸), `size_kib`(`du -sk`).',
    '`taken-at.txt`: 1줄 ISO 시각(UTC), 2줄 epoch 초.',
  ]);
  const snap = (name) => readFileSync(join(snapDir(id), name), 'utf8');
  writeKey(id, {
    case: id,
    taken_at: takenAt,
    ...brewAppsKey({
      info: JSON.parse(snap('brew-info.json')),
      outdated: JSON.parse(snap('brew-outdated.json')),
      leaves: snap('brew-leaves.txt').split('\n').map((l) => l.trim()).filter(Boolean),
      apps: parseAppsTsv(snap('apps.tsv')),
      takenEpoch: takenAt.epoch,
    }),
  });
}

// ---------- privacy self-check ----------

function walkFiles(abs) {
  const out = [];
  for (const d of readdirSync(abs, { withFileTypes: true })) {
    const p = join(abs, d.name);
    if (d.isDirectory()) out.push(...walkFiles(p));
    else out.push(p);
  }
  return out;
}

function privacyCheck(id) {
  const files = [...walkFiles(join(caseDir(id), 'fixtures')), keyPath(id)];
  const problems = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const p of privacyProblems(text)) problems.push(`${relative(REPO, file)}: ${p}`);
  }
  return problems;
}

// ---------- main ----------

const PREP = { 'M-01': prepDisk, 'M-02': prepLaunchd, 'M-03': prepProc, 'M-04': prepBrew };

async function main() {
  const arg = process.argv[2];
  const ids = arg === 'all' ? CASE_IDS : CASE_IDS.includes(arg) ? [arg] : null;
  if (!ids) {
    console.error('usage: node bench/mac/prep.mjs <M-01|M-02|M-03|M-04|all>');
    process.exit(2);
  }
  const started = Date.now();
  const one = async (id) => {
    const t0 = Date.now();
    resetOutputs(id);
    try {
      await PREP[id](id);
    } catch (error) {
      rmSync(join(caseDir(id), 'fixtures'), { recursive: true, force: true });
      rmSync(keyPath(id), { force: true });
      return { id, ok: false, error: error.message, exitCode: error.exitCode, lines: error.lines, sec: (Date.now() - t0) / 1000 };
    }
    const problems = privacyCheck(id);
    if (problems.length > 0) {
      // Do not leave anything that failed the check where a run could pick it up.
      rmSync(join(caseDir(id), 'fixtures'), { recursive: true, force: true });
      rmSync(keyPath(id), { force: true });
      return { id, ok: false, error: `privacy self-check failed: ${problems.length} hit(s), first: ${problems[0].split(':')[0]}`, sec: (Date.now() - t0) / 1000 };
    }
    return { id, ok: true, privacy: 'clean', sec: (Date.now() - t0) / 1000 };
  };
  // Process samples first, so the snapshot shows this Mac and not prep's own du runs.
  const first = ids.includes('M-03') ? [await one('M-03')] : [];
  const rest = await Promise.all(ids.filter((id) => id !== 'M-03').map(one));
  const results = [...first, ...rest];
  for (const r of results) {
    console.log(r.ok ? `${r.id} ok privacy=clean wall=${r.sec.toFixed(1)}s` : `${r.id} FAILED wall=${r.sec.toFixed(1)}s ${r.error}`);
  }
  console.log(`total wall=${((Date.now() - started) / 1000).toFixed(1)}s`);
  const windows = results.flatMap((r) => (r.exitCode === 7 ? r.lines : []));
  if (windows.length > 0) {
    console.error(windows.join('\n'));
    process.exit(7);
  }
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
