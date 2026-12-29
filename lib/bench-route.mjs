// `lazyel route`: a request plus a file or folder -> subtasks -> the measured best model and level
// for each, shown before anything runs. Inputs are opened read-only and hashed; nothing is written
// next to them. Disk images (E01 and the like) are not parsed: give the folder they were
// extracted to.

import { createHash, randomBytes } from 'node:crypto';
import { closeSync, lstatSync, openSync, readSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { UsageError } from './util.mjs';
import { matchSignals } from './match.mjs';
import { seatFor } from './elements.mjs';
import { classifyFile } from './filekind.mjs';
import { catalogOf, display, label, rankKind, recordsOf, readState, slugFor, writeState } from './bench-scores.mjs';
import { currentEnv, editionSince } from './bench-selftest.mjs';

const MAX_FILES = 20_000;

export function sha256File(path) {
  const hash = createHash('sha256');
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    let read;
    while ((read = readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, read));
  } finally { closeSync(fd); }
  return hash.digest('hex');
}

// Regular files only; links are listed and not followed, so a link cannot pull in files from
// outside the folder that was given.
function walk(input) {
  let root, stat;
  try {
    stat = lstatSync(input);
    root = stat.isSymbolicLink() ? join(realpathSync.native(dirname(input)), basename(input)) : realpathSync.native(input);
  } catch (error) { throw new UsageError(`입력이 없다: ${input} (${error.code})`); }
  const files = [], links = [], errors = [], stack = [];
  const name = path => stat.isDirectory() ? relative(root, path).split(sep).join('/') || '.' : basename(path);
  const problem = (path, code) => errors.push({ path: name(path), code });
  function visit(path, type) {
    if (type.isSymbolicLink()) links.push(name(path));
    else if (type.isDirectory()) stack.push(path);
    else if (type.isFile()) files.push(path);
    else problem(path, 'NOT_REGULAR_FILE');
    if (files.length > MAX_FILES) throw new UsageError(`파일이 너무 많다 (${MAX_FILES}개 초과). 하위 폴더 단위로 나눠 본다`);
  }
  visit(root, stat);
  while (stack.length) {
    const dir = stack.pop();
    let children;
    try { children = readdirSync(dir, { withFileTypes: true }); }
    catch (error) { problem(dir, error.code); continue; }
    for (const entry of children) visit(join(dir, entry.name), entry);
  }
  const entries = [];
  for (const path of files.sort()) {
    try {
      const current = lstatSync(path);
      if (!current.isFile()) { problem(path, 'NOT_REGULAR_FILE'); continue; }
      const info = classifyFile(path);
      entries.push({ path: name(path), size: current.size, sha256: sha256File(path), ...info });
    } catch (error) {
      if (!error.syscall) throw error;
      problem(path, error.code);
    }
  }
  return { root, stat, entries, links: links.sort(), errors };
}

function kindWords(bench, config, kind) {
  const spec = bench.kinds[kind];
  if (spec.words) return spec.words;
  return spec.routingKind ? config.routing.kinds[spec.routingKind] ?? {} : {};
}

export function explicitKinds(bench, config, task) {
  if (!task) return [];
  return Object.keys(bench.kinds).filter((kind) => matchSignals(task, kindWords(bench, config, kind)).length);
}

const accepts = (spec, fileKind) => spec.fileKinds.includes('*') || spec.fileKinds.includes(fileKind);

// Where a kind goes, and why. Gate kinds sit on their routing.json role whatever the scores say.
export function assign(bench, config, home, kind, { env, catalog = catalogOf(bench, home), since = editionSince(home) } = {}) {
  const spec = bench.kinds[kind];
  if (spec.gate) {
    const role = config.routing.roles[spec.role];
    const seat = seatFor(role.tier, config.elements);
    return { kind, model: seat.element, level: role.level, label: seat.element ? label(seat.element, role.level) : null, basis: 'gate', role: spec.role, tier: seat.tier };
  }
  const records = recordsOf(bench, home, kind);
  const pin = readState(home, 'active.json', { picks: {} }).picks[`${kind}@${env}`];
  const options = { env, catalog, editionSince:since };
  // A first local measurement for a different seat must not erase the
  // incumbent's cross-environment evidence. Apply the same tiers to it alone.
  if (pin && Object.hasOwn(catalog, pin.model) && catalog[pin.model].levels.includes(pin.level)) {
    const evidence = records.filter(record => record.model === pin.model && record.level === pin.level);
    const pinned = rankKind(bench, home, kind, { ...options, records:evidence });
    if (pinned.pick) return { kind, model:pin.model, level:pin.level, label:pinned.pick.label, basis:'applied', bundle:pin.bundle,
      row:pinned.pick, fallback:pinned.fallback ? pinned.basis : null };
    if (spec.ownerPick?.model === pin.model && spec.ownerPick.level === pin.level) {
      return { kind, model:pin.model, level:pin.level, label:label(pin.model, pin.level), basis:'owner', source:spec.ownerPick.source };
    }
  }
  const ranked = rankKind(bench, home, kind, { ...options, records });
  if (ranked.pick) {
    return { kind, model: ranked.pick.model, level: ranked.pick.level, label: ranked.pick.label, basis: 'score', by: ranked.by, row: ranked.pick, tie: ranked.tie.map((row) => row.label), fallback: ranked.fallback ? ranked.basis : null };
  }
  if (spec.ownerPick && catalog[spec.ownerPick.model]?.levels.includes(spec.ownerPick.level)) {
    return { kind, model: spec.ownerPick.model, level: spec.ownerPick.level, label: label(spec.ownerPick.model, spec.ownerPick.level), basis: 'owner', source: spec.ownerPick.source };
  }
  return { kind, model: null, level: null, label: null, basis: 'none' };
}

// What a delegating session can actually ask for: run_workflow and subagents take a tier only;
// an exact model and level needs a swarm seat or a conversation the person opens.
export function delegation(config, catalog, picked) {
  if (!picked.model) return null;
  const tier = Object.entries(config.elements.seats).find(([seat, element]) => element === picked.model && !seat.startsWith('other.'))?.[0] ?? null;
  return { tier, level: picked.level, slug: slugFor(catalog, picked.model, picked.level) };
}

function planId(now) {
  const stamp = new Date(now).toISOString().replace(/[-:T]/g, '').slice(0, 14);
  return `rt-${stamp.slice(0, 8)}-${stamp.slice(8)}-${randomBytes(2).toString('hex')}`;
}

export function routePlan({ bench, config, home, input, task = '', env = process.env, now = Date.now() }) {
  const { root, stat, entries, links, errors } = walk(input);
  const envName = currentEnv(bench, env);
  const catalog = catalogOf(bench, home);
  const since = editionSince(home);
  const id = planId(now);
  const explicit = explicitKinds(bench, config, task);
  // A request that names file kinds ("사진들 진위", "audio only") covers only those files.
  const mentioned = new Map();
  for (const [kind, spec] of Object.entries(bench.fileKinds)) {
    const hits = matchSignals(task || '', spec.words ?? {});
    if (hits.length) mentioned.set(kind, hits);
  }
  // A format may span several categories (scanned and text PDFs). A separate
  // category signal still accepts the whole category, e.g. "PDF and documents".
  const requested = entry => !mentioned.size || mentioned.get(entry.fileKind)?.some(
    word => word !== 'pdf' || entry.magic === word);
  const broad = !task || !explicit.length || matchSignals(task, bench.broad ?? {}).length > 0;

  // A file-independent request (report, plan) does not compete for inputs.
  const fileTasks = explicit.filter(kind => bench.kinds[kind].fileKinds.length);
  const groups = new Map();
  const excluded = [];
  const add = (kind, entry) => {
    if (!groups.has(kind)) groups.set(kind, []);
    groups.get(kind).push(entry);
  };
  for (const entry of entries) {
    if (bench.fileKinds[entry.fileKind]?.kind === null) { excluded.push({ ...entry, reason: entry.fileKind }); continue; }
    if (!requested(entry)) { excluded.push({ ...entry, reason: 'unrelated' }); continue; }
    const wanted = fileTasks.filter((kind) => accepts(bench.kinds[kind], entry.fileKind) && !(bench.kinds[kind].fileKinds.includes('*') && fileTasks.length > 1));
    if (wanted.length) { for (const kind of wanted) add(kind, entry); continue; }
    if (!broad) { excluded.push({ ...entry, reason: 'unrelated' }); continue; }
    const kind = bench.fileKinds[entry.fileKind]?.kind ?? null;
    if (kind) add(kind, entry);
    else excluded.push({ ...entry, reason: entry.fileKind });
  }
  // A named kind no file fits (a report, a plan, a drawing) is one subtask for the request itself.
  for (const kind of explicit) if (!groups.has(kind)) groups.set(kind, []);

  const retest = readState(home, 'retest.json', { kinds: {} }).kinds;
  let n = 0;
  const subtasks = [...groups.entries()].map(([kind, list]) => {
    const picked = assign(bench, config, home, kind, { env: envName, catalog, since });
    const fileKinds = {};
    for (const entry of list) fileKinds[entry.fileKind] = (fileKinds[entry.fileKind] ?? 0) + 1;
    return {
      id: `${id}-s${++n}`, kind, source: explicit.includes(kind) ? 'task' : 'file', fileKinds,
      files: list.map((entry) => entry.path), assignment: picked, delegate: delegation(config, catalog, picked),
      retest: retest[kind] ?? null,
    };
  });
  const plan = {
    id, at: new Date(now).toISOString(), env: envName, root, input: stat.isDirectory() ? 'folder' : 'file', task: task || null,
    explicit, broad, files: entries, links, errors, incomplete: errors.length > 0, excluded, subtasks,
  };
  writeState(home, join('plans', `${id}.json`), plan);
  return plan;
}

const FALLBACK = {
  'previous-edition': '이 env의 이전 판 점수로 폴백',
  'all-env': '이 env 점수 없음 → 전체 점수로 폴백',
  'all-env-previous-edition': '이 env 점수 없음 → 전체(이전 판 포함) 점수로 폴백',
};
const BY = { time: '동점 → 잰 시간이 빠른 쪽', 'speed-prior': '동점 → 속도 기준(시간 미측정)이 빠른 쪽', score: '점수 1등' };
const pct = (norm) => `${Math.round(norm * 1000) / 10}%`;

function reasonOf(bench, picked) {
  const spec = bench.kinds[picked.kind];
  if (picked.basis === 'gate') return `게이트 종류: routing.json ${picked.role} 자리 고정(점수로 옮기지 않음)`;
  if (picked.basis === 'owner') return `점수 없음 → ${picked.source}`;
  if (picked.basis === 'none') return '측정 없음 → 배정하지 않는다 (lazyel selftest로 잰다)';
  const record = picked.row.record;
  const score = `${picked.kind} ${record.score}/${record.max} (${pct(picked.row.norm)}, ${record.origin === 'learned' ? record.source : spec.metric}, ${record.date})`;
  const tie = picked.tie?.length > 1 ? `; ${BY[picked.by]} [${picked.tie.join(' = ')}]` : '';
  const head = picked.basis === 'applied' ? `적용된 배정(묶음 ${picked.bundle})` : '점수 1등';
  return `${head}: ${score}${tie}${picked.fallback ? `; ${FALLBACK[picked.fallback]}` : ''}`;
}

function delegateText(config, picked, delegate) {
  if (!delegate) return '';
  const element = display(picked.model, '').trim();
  if (delegate.tier) return ` | 위임: 등급 ${delegate.tier}(=${element}) + 지시문에 권장 단계 ${delegate.level}; 정확한 단계가 필요하면 swarm 좌석 ${delegate.slug}`;
  return ` | 위임 등급 자리 없음: swarm 좌석 ${delegate.slug} 또는 사람이 연 ${element} 세션`;
}

export function renderPlan(bench, config, plan) {
  const lines = [];
  lines.push(`배정 미리보기 ${plan.id} (env ${plan.env}) — 아무것도 실행하지 않았다`);
  lines.push(`입력: ${plan.root} (파일 ${plan.files.length}개, 읽기 전용, SHA-256 ${plan.files.length}개 기록: Lazyel 홈 bench/plans/${plan.id}.json)`);
  if (plan.incomplete) {
    lines.push(`불완전한 배정 — 읽지 못한 항목 ${plan.errors.length}개`);
    for (const error of plan.errors) lines.push(`  ${error.path} (${error.code})`);
  }
  if (plan.task) lines.push(`요청: ${plan.task}${plan.explicit.length ? ` → 지정 종류: ${plan.explicit.join(', ')}${plan.broad ? ' (+ 파일 종류별 기본)' : ''}` : ' → 지정 종류 없음, 파일 종류별 기본'}`);
  for (const task of plan.subtasks) {
    const counts = Object.entries(task.fileKinds).map(([kind, count]) => `${bench.fileKinds[kind]?.ko ?? kind} ${count}개`).join(', ') || '요청 전체';
    const picked = task.assignment;
    const who = picked.model ? display(picked.model, picked.level) : '배정 없음';
    lines.push(`[${task.id}] ${task.kind} (${bench.kinds[task.kind].ko}; ${counts}) → ${who}`);
    lines.push(`    근거: ${reasonOf(bench, picked)}${delegateText(config, picked, task.delegate)}`);
    if (task.retest) lines.push(`    다시 재기 대기: ${task.retest.reasons.map((reason) => reason.type).join(', ')}`);
  }
  const disguised = plan.files.filter((entry) => entry.disguised);
  if (disguised.length) lines.push(`확장자 위장 ${disguised.length}개: ${disguised.map((entry) => `${entry.path} (확장자 ${entry.extKind} → 실제 ${entry.magic})`).join(', ')}`);
  const byReason = {};
  for (const entry of plan.excluded) (byReason[entry.reason] ??= []).push(entry.path);
  const WHY = {
    unrelated: '요청 종류와 무관',
    archive: '압축: 풀어서 그 폴더로 다시 route',
    disk_image: '디스크 이미지(E01 등): 순수 Node로 열지 않는다. 추출한 폴더를 준다',
  };
  for (const [reason, paths] of Object.entries(byReason)) lines.push(`제외 ${paths.length}개 — ${WHY[reason] ?? reason}: ${paths.slice(0, 8).join(', ')}${paths.length > 8 ? ` 외 ${paths.length - 8}개` : ''}`);
  if (plan.links.length) lines.push(`따라가지 않은 링크 ${plan.links.length}개: ${plan.links.slice(0, 5).join(', ')}`);
  lines.push(`피드백: lazyel feedback <${plan.subtasks[0]?.id ?? plan.id}> "무엇이 틀렸는지"`);
  return lines.join('\n');
}
