// The improvement loop around the score table: new models (catalog, auto-detect, releases.json),
// the host edition fingerprint, owner feedback as research tasks (reproduce -> classify ->
// hypothesis -> experiment -> integrity audit -> supported/rejected), real-use outcomes, the
// pending bundle and the policy that applies it. One person reads all of it in `lazyel loop status`.

import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ROOT, UsageError, readJson } from './util.mjs';
import { normalizeModelId } from './elements.mjs';
import { appendLog, benchDir, catalogOf, label, learnedRecords, readLog, readForUpdate, readState, recordsOf, writeState } from './bench-scores.mjs';
import { currentEnv, probeCapabilities } from './bench-selftest.mjs';
import { feedbackRecipe } from './bench-synth.mjs';
import { assign } from './bench-route.mjs';

const iso = (now) => new Date(now).toISOString();
const shortId = (prefix, now) => `${prefix}-${iso(now).replace(/[-:T]/g, '').slice(0, 12).replace(/^(\d{8})/, '$1-')}-${randomBytes(2).toString('hex')}`;

// ---- retest flags ----

export function markRetest(home, kind, reason, now = Date.now()) {
  const state = readForUpdate(home, 'retest.json', { kinds: {} });
  const entry = (state.kinds[kind] ??= { since: iso(now), reasons: [] });
  if (!entry.reasons.some((item) => item.type === reason.type && item.ref === reason.ref)) entry.reasons.push({ ...reason, at: iso(now) });
  writeState(home, 'retest.json', state);
}

// ---- models ----

const ELEMENT_NAMES = () => {
  const table = readJson(join(ROOT, 'config', 'element-names.json'));
  return { names: new Set(table.names), aliases: table.aliases ?? {} };
};

// "gemini-lithium-high", "gemini-4-lithium", "Gemini Lithium" -> { element, slug, id }.
// Only an element name after the family word counts; the name says nothing about quality.
export function elementModel(raw, { family }) {
  const { id } = normalizeModelId(String(raw).replace(/\s+/g, '-'), family);
  const { names, aliases } = ELEMENT_NAMES();
  const parts = id.split('-');
  if (parts[0] !== family) return null;
  const index = parts.findIndex((part, at) => at > 0 && (names.has(part) || Object.hasOwn(aliases, part)));
  if (index < 0) return null;
  const element = aliases[parts[index]] ?? parts[index];
  const stem = parts.slice(0, index + 1).join('-');
  return { element, slug: `${stem}-{level}`, id };
}

export function modelState(home) {
  return readForUpdate(home, 'models.json', { added: {}, removed: [] });
}

export function addModel({ bench, config, home, raw, source = 'user', now = Date.now() }) {
  const levels = config.routing.levels;
  const parsed = elementModel(raw, { family: config.elements.names.family });
  if (!parsed) return { status: 'not-element', raw };
  const catalog = catalogOf(bench, home);
  if (Object.hasOwn(catalog, parsed.element)) return { status: 'known', element: parsed.element };
  if (Object.hasOwn(bench.catalog.ignore ?? {}, parsed.element)) return { status: 'ignored', element: parsed.element, why: bench.catalog.ignore[parsed.element] };
  const state = modelState(home);
  // The release feed goes on naming a model a person took off the list.
  if (source === 'releases' && state.removed?.includes(parsed.element)) return { status: 'removed', element: parsed.element };
  state.removed = (state.removed ?? []).filter((name) => name !== parsed.element);
  state.added[parsed.element] = { slug: parsed.slug, levels: levels.slice(), defaultLevel: levels[0] };
  writeState(home, 'models.json', state);
  appendLog(home, 'models.jsonl', { at: iso(now), event: 'added', element: parsed.element, source, raw: parsed.id });
  return { status: 'added', element: parsed.element, slug: parsed.slug, levels };
}

// A model that left the host is dropped; every kind it led falls to the next measured one, and
// the change is logged like any other.
export function removeModel({ bench, config, home, name, now = Date.now(), reason = 'model-removed' }) {
  const env = currentEnv(bench);
  const before = Object.fromEntries(Object.keys(bench.kinds).filter((kind) => !bench.kinds[kind].gate).map((kind) => [kind, assign(bench, config, home, kind, { env })]));
  const state = modelState(home);
  const active = readForUpdate(home, 'active.json', { picks: {} });
  if (!state.removed.includes(name)) state.removed.push(name);
  delete state.added[name];
  writeState(home, 'models.json', state);
  for (const key of Object.keys(active.picks)) if (active.picks[key].model === name) delete active.picks[key];
  writeState(home, 'active.json', active);
  const changes = [];
  for (const [kind, old] of Object.entries(before)) {
    if (old.model !== name) continue;
    const next = assign(bench, config, home, kind, { env });
    const change = { at: iso(now), kind, env, old: old.label, new: next.label, reason, oldNorm: old.row?.norm ?? null, newNorm: next.row?.norm ?? null };
    appendLog(home, 'changes.jsonl', change);
    changes.push(change);
  }
  appendLog(home, 'models.jsonl', { at: iso(now), event: 'removed', element: name, reason });
  return { status: 'removed', element: name, changes };
}

// A model id the host reported (hook modelName) that names an element not in the catalog is
// registered as unmeasured. It is never assigned until a self-test measures it.
export function observeModel({ bench, config, home, raw, now = Date.now() }) {
  if (!raw) return null;
  const result = addModel({ bench, config, home, raw, source: 'session', now });
  return result.status === 'added' ? result : null;
}

export function unmeasured(bench, home) {
  const catalog = catalogOf(bench, home);
  const measured = new Set();
  for (const kind of Object.keys(bench.kinds)) for (const record of recordsOf(bench, home, kind)) measured.add(label(record.model, record.level));
  return Object.entries(catalog).flatMap(([model, spec]) => spec.levels.map((level) => label(model, level))).filter((name) => !measured.has(name));
}

// Model launches from Antigravity's public release feed. Network is optional: offline, or with
// --from <file>, nothing else happens.
export function modelsFromReleases(feed) {
  return (feed?.releases ?? []).filter((entry) => entry.product === 'models' && entry.isModelLaunch === true).map((entry) => ({ id: entry.version, date: entry.date, name: entry.description }));
}

export function refreshModels({ bench, config, home, feed, now = Date.now() }) {
  writeState(home, 'releases-cache.json', { at: iso(now), models: modelsFromReleases(feed) });
  return modelsFromReleases(feed).map((entry) => ({ ...entry, ...addModel({ bench, config, home, raw: entry.id, source: 'releases', now }) }));
}

// ---- host edition fingerprint ----

function expandPattern(pattern, env) {
  const text = pattern.replace(/^~(?=$|[\\/])/, homedir()).replace(/%([A-Za-z_()]+)%/g, (_, name) => env[name] ?? `%${name}%`).replaceAll('\\', '/');
  if (/%[A-Za-z_()]+%/.test(text)) return [];
  // "C:/Users/…" starts at the drive root, "/Applications/…" at the file-system root.
  const drive = /^[A-Za-z]:\//.exec(text)?.[0] ?? null;
  let paths = [drive ?? (text.startsWith('/') ? '/' : '')];
  const rest = drive ? text.slice(drive.length) : text;
  for (const segment of rest.split('/').filter(Boolean)) {
    if (!segment.includes('*')) { paths = paths.map((base) => join(base, segment)); continue; }
    const regex = new RegExp(`^${segment.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`);
    paths = paths.flatMap((base) => {
      try { return readdirSync(base || '.').filter((name) => regex.test(name)).map((name) => join(base, name)); } catch { return []; }
    });
  }
  return paths.filter((path) => existsSync(path));
}

function appVersion(path) {
  try {
    const text = readFileSync(path, 'utf8');
    const plist = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(text);
    if (plist) return plist[1].trim();
    const json = /"version"\s*:\s*"([^"]+)"/.exec(text);
    return json ? json[1] : null;
  } catch { return null; }
}

// What this machine shows about the host, read from files only: app version(s), the plugin
// manifest schema and keys, the catalog, and the run paths the host's own skills describe.
export function envFingerprint(bench, home, { env = process.env, platform = process.platform, exists = existsSync } = {}) {
  const files = (bench.loop.env?.appFiles?.[platform] ?? []).flatMap((pattern) => expandPattern(pattern, env));
  const app = files.map(appVersion).filter(Boolean).sort();
  const manifest = readJson(join(ROOT, 'plugin.json'));
  const caps = probeCapabilities(bench, { platform, exists });
  const facts = { app, schema: manifest.$schema ?? null, manifestKeys: Object.keys(manifest).sort(), models: Object.keys(catalogOf(bench, home)).sort(), caps: { workflow: caps.workflow, swarm: caps.swarm } };
  const fp = createHash('sha256').update(JSON.stringify(facts)).digest('hex');
  // No app file found: the edition is unknown, said so, and still told apart by the fingerprint.
  return { env: currentEnv(bench, env, platform), fp, edition: app.length ? app.join('+') : `unknown (fp-${fp.slice(0, 8)})`, facts };
}

const nonGateKinds = (bench) => Object.keys(bench.kinds).filter((kind) => !bench.kinds[kind].gate);

// First sight records the edition. A later different fingerprint is a new edition: older scores
// become "previous edition" (kept for fallback) and every non-gate kind is due for a re-test.
export function observeEnv(bench, home, options = {}) {
  const now = options.now ?? Date.now();
  const seen = envFingerprint(bench, home, options);
  const stored = readForUpdate(home, 'env.json', { fp: null });
  if (stored.fp === seen.fp) return { changed: false, ...seen };
  const next = { env: seen.env, fp: seen.fp, edition: seen.edition, facts: seen.facts, at: iso(now), editionSince: stored.editionSince ?? null, change: stored.change ?? null };
  if (stored.fp) {
    next.editionSince = iso(now);
    next.change = { from: stored.edition, to: seen.edition, at: iso(now), retestKinds: nonGateKinds(bench).length };
    for (const kind of nonGateKinds(bench)) markRetest(home, kind, { type: 'env-changed', env:seen.env, ref: `${stored.edition}->${seen.edition}` }, now);
    appendLog(home, 'env-changes.jsonl', next.change);
  }
  writeState(home, 'env.json', next);
  return { changed: Boolean(stored.fp), first: !stored.fp, ...seen, change: next.change };
}

// Doctor: read only. Compares what the files say now with what the loop last recorded.
export function envDoctor(bench, home, options = {}) {
  // An environment name that cannot be exported (LAZYEL_ENV) is a doctor failure, not a crash.
  let seen;
  try { seen = envFingerprint(bench, home, options); } catch (error) { return { level: 'FAIL', message: error.message }; }
  const stored = readState(home, 'env.json', { fp: null });
  if (!stored.fp) return { level: 'NOTE', message: '호스트 판 지문이 아직 없다 (lazyel route·selftest·loop status가 처음 기록한다)' };
  const kinds = nonGateKinds(bench).length;
  if (seen.fp !== stored.fp) return { level: 'WARN', message: `안티 판 바뀜: ${stored.edition}→${seen.edition}, 다시 잴 종류 ${kinds}개 (다음 lazyel loop status가 기록한다)` };
  const waiting = Object.values(readState(home, 'retest.json', { kinds: {} }).kinds).filter((entry) => entry.reasons.some((reason) => reason.type === 'env-changed')).length;
  if (stored.change && waiting) return { level: 'WARN', message: `안티 판 바뀜: ${stored.change.from}→${stored.change.to} (${stored.change.at.slice(0, 10)}), 아직 다시 재지 않은 종류 ${waiting}개` };
  return { level: 'PASS', message: `호스트 판 ${stored.edition} (env ${stored.env})` };
}

// ---- real-use outcomes ----

export function recordOutcome({ bench, home, plan, subtask, ok, retries = 0, seconds = null, now = Date.now() }) {
  const picked = subtask.assignment;
  const entry = { at: iso(now), plan: plan.id, subtask: subtask.id, kind: subtask.kind, model: picked.model, level: picked.level, env: plan.env, ok, retries, seconds };
  appendLog(home, 'usage.jsonl', entry);
  const problems = [];
  const rows = usageRows(home, problems).filter((row) => row.kind === entry.kind && row.model === entry.model && row.env === entry.env);
  const failed = rows.filter((row) => !row.ok).length;
  const rule = bench.loop.usage ?? { minUses: 5, maxFailRate: 0.3 };
  const rate = failed / rows.length;
  const flagged = rows.length >= rule.minUses && rate > rule.maxFailRate;
  if (flagged) markRetest(home, entry.kind, { type: 'usage', env:entry.env, model:entry.model, level:entry.level, ref: `${entry.model}@${entry.env} ${failed}/${rows.length}` }, now);
  return { entry, n: rows.length, failed, rate, flagged, ...(problems.length && {problems}) };
}

function usageRows(home, problems) {
  return readLog(home, 'usage.jsonl', problems).filter(row => {
    const valid = row && typeof row.ok === 'boolean'
      && [row.kind, row.model, row.level, row.env].every(x => typeof x === 'string' && x);
    if (!valid) problems.push('usage.jsonl 행 형식 오류');
    return valid;
  });
}

export function usageSummary(home, problems = []) {
  const table = {};
  for (const row of usageRows(home, problems)) {
    const key = `${row.kind}|${row.model}:${row.level}|${row.env}`;
    const slot = (table[key] ??= { kind: row.kind, candidate: `${row.model}:${row.level}`, env: row.env, n: 0, failed: 0, retries: 0, seconds: 0, timed: 0 });
    slot.n += 1;
    if (!row.ok) slot.failed += 1;
    slot.retries += row.retries ?? 0;
    if (typeof row.seconds === 'number') { slot.seconds += row.seconds; slot.timed += 1; }
  }
  return Object.values(table);
}

// ---- research tasks (owner feedback) ----

const researchDir = (home) => join(benchDir(home), 'research');

export function listResearch(home) {
  const dir = researchDir(home);
  const tasks = [], problems = [];
  let names = [];
  try { names = readdirSync(dir); }
  catch (error) { if (error.code !== 'ENOENT') problems.push({file:'research',reason:error.code}); }
  for (const name of names.filter(n => n.endsWith('.json')).sort()) {
    try {
      const task = readJson(join(dir,name));
      if (!task || task.id + '.json' !== name || !Array.isArray(task.history)) throw Error();
      tasks.push(task);
    } catch (error) { problems.push({file:name,reason:error.code ?? 'JSON'}); }
  }
  if (problems.length) tasks.problems = problems;
  return tasks;
}

export function saveResearch(home, task) {
  writeState(home, join('research', `${task.id}.json`), task);
}

export function step(task, status, at, extra = {}) {
  task.status = status;
  task.history.push({ status, at, ...extra });
}

export function resolveSubtask(home, ref) {
  const planId = /^(rt-\d{8}-\d{6}-[0-9a-f]{4})(?:-s(\d+))?$/.exec(ref);
  if (!planId) return null;
  const path = join(benchDir(home), 'plans', `${planId[1]}.json`);
  if (!existsSync(path)) return null;
  const plan = readJson(path);
  return { plan, subtask: planId[2] ? plan.subtasks.find((task) => task.id === ref) ?? null : null };
}

export function openFeedback({ bench, home, ref, note, kind = null, expect = null, now = Date.now() }) {
  if (!note || !note.trim()) throw new UsageError('무엇이 틀렸는지 한 줄로 준다: lazyel feedback <ID> "틀린 점"');
  const found = resolveSubtask(home, ref);
  let subtask = found?.subtask ?? null;
  if (found && !subtask) {
    if (ref !== found.plan.id) throw new UsageError(`${ref}: 그런 하위 작업이 없다 (있는 것: ${found.plan.subtasks.map((task) => task.id).join(', ')})`);
    const matches = found.plan.subtasks.filter((task) => !kind || task.kind === kind);
    if (matches.length !== 1) throw new UsageError(`배정 ${ref}에는 하위 작업이 여러 개다. 하위 작업 ID(${found.plan.subtasks.map((task) => task.id).join(', ')})나 --kind를 준다`);
    subtask = matches[0];
  }
  const target = kind ?? subtask?.kind;
  if (!target) throw new UsageError(`${ref}: 배정 기록이 없다. --kind <종류>를 함께 준다`);
  if (!bench.kinds[target]) throw new UsageError(`모르는 종류: ${target}`);
  const at = iso(now);
  const id = shortId('fb', now);
  const files = subtask ? found.plan.files.filter((entry) => subtask.files.includes(entry.path)) : [];
  const task = {
    id, at, ref, kind: target, subtaskKind: subtask?.kind ?? null, assigned: subtask?.assignment?.label ?? null,
    env: found?.plan.env ?? null, note: note.trim(), expect,
    inputFlags: { disguised: files.filter((entry) => entry.disguised).length, unknown: files.filter((entry) => entry.fileKind === 'unknown').length },
    generator: bench.kinds[target].selftest ?? null,
    status: 'open', history: [{ status: 'open', at, evidence: `research/${id}.json` }],
  };
  if (!task.generator) {
    step(task, 'needs-owner', at, { why: 'no-generator' });
    task.question = `${target}에는 합성 재현 문항 생성기가 아직 없어 재현을 자동으로 확인하지 못합니다. 같은 실패가 나는 합성 예시(사건 자료 아님)를 만들어 주시거나, 이 종류의 생성기를 만들지 정해 주세요. 그 전에는 배정을 바꾸지 않습니다.`;
  }
  saveResearch(home, task);
  markRetest(home, target, { type: 'feedback', ref: id }, now);
  return task;
}

// Pending research tasks of a kind a new pack should reproduce.
export function researchFor(home, kind, env) {
  return listResearch(home).filter((task) => task.kind === kind && (!task.env || task.env === env) && task.status === 'open' && task.generator);
}

// After ingest: walk each task through the ars steps using this pack's evidence.
export function settleResearch({ home, manifest, audit, decisions, graded, at, auditFile }) {
  const tasks = listResearch(home).filter((task) => (manifest.research ?? []).includes(task.id));
  const outcomes = {};
  for (const task of tasks) {
    if (task.settlement && task.settlement.pack === manifest.pack) {
      (outcomes[task.kind] ??= []).push(task.settlement.outcome);
      continue;
    }
    const save = () => {
      task.settlement = {pack:manifest.pack, outcome:outcomes[task.kind]?.at(-1) ?? task.status};
      saveResearch(home, task);
    };
    if (task.env && task.env !== manifest.env) {
      (outcomes[task.kind] ??= []).push('wrong-environment');
      continue;
    }
    const evidence = { pack: manifest.pack, audit: auditFile };
    if (audit.verdict !== 'PASS') {
      step(task, 'needs-owner', at, { ...evidence, why: 'integrity-audit-failed' });
      task.question = '무결성 감사가 실패해 이 결과를 쓰지 않았습니다. 팩을 다시 만들어 실행해야 합니다.';
      save();
      continue;
    }
    const recipe = feedbackRecipe(task);
    const items = manifest.items.filter(item => recipe && item.recipe === recipe && item.regression === task.id).map(item => item.id);
    if (!items.length) {
      task.history.push({status:task.status,at,...evidence,note:'미시험: 신고 조건과 연결된 합성 문항 없음'});
      (outcomes[task.kind] ??= []).push('untested');
      save();
      continue;
    }
    const baseline = task.assigned ?? manifest.incumbents[task.kind];
    const base = graded.find((result) => result.candidate === baseline);
    if (!base) {
      (outcomes[task.kind] ??= []).push('no-baseline');
      task.history.push({ status: task.status, at, ...evidence, note: `재현 못 함: 배정 모델 ${baseline}의 결과가 이 팩에 없다` });
      save();
      continue;
    }
    const wrong = items.filter((id) => base.wrong.includes(id));
    if (!wrong.length) {
      step(task, 'not-reproduced', at, { ...evidence, items });
      task.question = `합성 재현 문항 ${items.length}개에서 ${baseline}이(가) 모두 맞혔습니다. 무엇이 틀렸는지 정답 예시(--expect)나 같은 실패가 나는 합성 예시를 주시겠어요? 재현되기 전에는 배정을 바꾸지 않습니다.`;
      outcomes[task.kind] ??= [];
      outcomes[task.kind].push('not-reproduced');
      save();
      continue;
    }
    step(task, 'reproduced', at, { ...evidence, items: wrong });
    const solvers = graded.filter((result) => result.candidate !== baseline && items.every((id) => !result.wrong.includes(id))).map((result) => result.candidate);
    let category;
    if (task.subtaskKind && task.subtaskKind !== task.kind) category = 'routing-kind';
    else if (task.inputFlags?.disguised || task.inputFlags?.unknown) category = 'input';
    else if (solvers.length) category = 'routing-model';
    else category = 'test-or-model-limit';
    task.category = category;
    step(task, 'classified', at, { category, solvers });
    const decision = decisions.find((entry) => entry.kind === task.kind);
    task.hypothesis = {
      claim: category === 'routing-model' ? `${task.kind}에서 ${solvers.join('·')}이(가) ${baseline}보다 낫다`
        : category === 'routing-kind' ? `이 하위 작업은 ${task.subtaskKind}가 아니라 ${task.kind}로 나눠야 했다`
          : category === 'input' ? '입력(확장자 위장·미분류 파일)이 실패를 만들었다'
            : '모든 후보가 틀렸다: 시험·채점기 또는 모델 한계',
      counter: '합성 재현 문항은 실제 사례와 다를 수 있고, 문항 수가 적어 우연일 수 있다',
      premiseWarning: '전제가 틀렸을 수 있음: 주인이 본 실패의 원인이 모델이 아니라 입력·지시·채점 기준일 수 있다',
    };
    step(task, 'experimenting', at, { ...evidence, decision: decision?.outcome ?? null });
    task.result = { before: decision?.oldNorm ?? null, after: decision?.newNorm ?? null, diff: decision?.oldNorm != null && decision?.newNorm != null ? Math.round((decision.newNorm - decision.oldNorm) * 1000) / 1000 : null, challenger: decision?.challenger ?? null };
    if (category === 'test-or-model-limit' || category === 'input') {
      step(task, 'needs-owner', at, { why: category });
      task.question = category === 'input' ? '입력 파일 문제로 보입니다(확장자 위장·미분류). 파일을 확인해 주세요. 배정은 바꾸지 않습니다.' : '모든 후보가 재현 문항을 틀렸습니다. 시험·정답 기준이 맞는지 확인해 주세요. 배정은 바꾸지 않습니다.';
    } else if (decision && !solvers.includes(decision.challenger)) {
      step(task, 'rejected', at, { why: 'challenger-did-not-solve' });
    } else if (decision?.outcome === 'supported') step(task, 'supported', at, { pending: `${manifest.pack}:${task.kind}` });
    else if (decision?.outcome === 'needs-owner') { step(task, 'needs-owner', at, { why: 'gate-kind' }); task.question = '게이트 종류라 지지된 결과도 주인 확인 제안으로만 남깁니다.'; }
    else step(task, 'rejected', at, { why: decision?.outcome ?? 'no-decision' });
    outcomes[task.kind] ??= [];
    outcomes[task.kind].push(task.status);
    save();
  }
  return outcomes;
}

// ---- pending bundle and apply policy ----

// Every scheduled local time in (from, to]: `weekday` (0 = Sunday, absent = every day) at hour:minute.
function slots(schedule, from, to) {
  const out = [];
  const day = new Date(from);
  day.setHours(0, 0, 0, 0);
  for (let i = 0; i < 400 && day.getTime() <= to; i++, day.setDate(day.getDate() + 1)) {
    if (schedule.weekday !== undefined && day.getDay() !== schedule.weekday) continue;
    const slot = new Date(day);
    slot.setHours(schedule.hour ?? 0, schedule.minute ?? 0, 0, 0);
    if (slot.getTime() > from && slot.getTime() <= to) out.push(slot.getTime());
  }
  return out;
}

function pendingView(home) {
  try { return readForUpdate(home, 'pending.json', {items:[]}); }
  catch (error) { return {items:null, problem:error.message}; }
}

export function nextApply(bench, home, now = Date.now(), queue = pendingView(home)) {
  const policy = bench.loop.apply_policy ?? { mode: 'next_release' };
  const { items:pending, applying } = queue;
  if (!pending) return {mode:policy.mode, due:false, at:null, pending:null, problem:queue.problem};
  if (applying) return { mode:policy.mode, due:true, at:applying.at, pending:pending.length };
  if (policy.mode !== 'schedule') return { mode: policy.mode, due: false, at: null, pending: pending.length };
  if (!pending.length) return { mode: 'schedule', due: false, at: null, pending: 0 };
  const last = readLog(home, 'applies.jsonl').at(-1)?.at;
  const earliest = Math.min(...pending.map((item) => Date.parse(item.at)));
  const from = Math.max(earliest, last ? Date.parse(last) : 0);
  const passed = slots(policy.schedule, from, now);
  const upcoming = slots(policy.schedule, Math.max(from, now), Math.max(from, now) + 8 * 86_400_000)[0] ?? null;
  return { mode: 'schedule', due: passed.length > 0, at: passed.length ? iso(passed.at(-1)) : upcoming ? iso(upcoming) : null, pending: pending.length };
}

export function applyPending({ bench, config, home, now = Date.now(), release = false }) {
  const policy = bench.loop.apply_policy ?? { mode: 'next_release' };
  const queue = readForUpdate(home, 'pending.json', { items: [] });
  if (!queue.items.length) return { status: 'empty' };
  if (!queue.applying) {
    const timing = nextApply(bench, home, now);
    if (!release && !timing.due) return { status:'waiting', policy:policy.mode, next:timing.at, pending:queue.items.length };
  }
  const active = readForUpdate(home, 'active.json', { picks: {} });
  const scores = readForUpdate(home, 'scores.json', { records: [] });
  // Persist the decision before its first effect. Recomputing it from half-applied
  // scores or pins on retry can select a different winner or lose its history.
  if (!queue.applying) {
    queue.applying = planBundle(bench, config, home, queue.items, active, now, release ? 'release' : policy.mode);
    writeState(home, 'pending.json', queue);
  }
  const { picks, changes, ...receipt } = queue.applying;
  const { bundle, items, conflicts, heldBack } = receipt;
  const ids = new Set(items);
  const pending = queue.items.filter(item => ids.has(item.id));
  if (pending.length !== items.length) throw new UsageError('반영 중인 대기 항목이 달라졌다. 원장을 확인한다');
  if (!scores.records.some(row => row.bundle === bundle)) {
    for (const item of pending) scores.records.push(...item.records.map(record => ({ ...record, bundle })));
    writeState(home, 'scores.json', scores);
  }
  // A manual removal may delete the last pin. Commit the receipt in
  // the same atomic file as the picks, independently of their lifetime.
  if (active.lastAppliedBundle !== bundle) {
    const alreadyWritten = Object.values(active.picks).some(pin => pin.bundle === bundle)
      || readLog(home, 'changes.jsonl').some(row => row.bundle === bundle)
      || readLog(home, 'applies.jsonl').some(row => row.bundle === bundle);
    if (!alreadyWritten) Object.assign(active.picks, picks);
    active.lastAppliedBundle = bundle;
    writeState(home, 'active.json', active);
  }
  const written = readLog(home, 'changes.jsonl').filter(row => row.bundle === bundle);
  for (const change of changes) {
    if (!written.some(row => row.kind === change.kind && row.env === change.env)) appendLog(home, 'changes.jsonl', change);
  }
  if (!readLog(home, 'applies.jsonl').some(row => row.bundle === bundle)) {
    appendLog(home, 'applies.jsonl', { ...receipt, changes:changes.length });
  }
  // New measurements may have joined the queue since a previous attempt.
  const latest = readForUpdate(home, 'pending.json', { items: [] });
  if (latest.applying?.bundle !== bundle) throw new UsageError('반영 중인 묶음이 달라졌다. 원장을 확인한다');
  latest.items = latest.items.filter(item => !ids.has(item.id));
  delete latest.applying;
  writeState(home, 'pending.json', latest);
  return { status:'applied', bundle, changes, conflicts, heldBack, items:pending.length };
}

function planBundle(bench, config, home, pending, active, now, policy) {
  const bundle = shortId('ap', now);
  const at = iso(now);
  const picks = {};
  modelState(home); // Do not treat an unreadable catalog overlay as an empty one.
  const catalog = catalogOf(bench, home);
  const current = new Map();
  const heldBack = [];
  const winners = {};
  const conflicts = [];
  for (const item of pending) {
    const { kind, env } = item;
    const key = `${kind}@${env}`;
    if (!current.has(key)) current.set(key, assign(bench, config, home, kind, { env, catalog }));
    if (item.type !== 'change') continue;
    const seat = current.get(key);
    const [model, level] = item.new.split(':');
    const reason = bench.kinds[kind].gate ? '게이트 종류'
      : !Object.hasOwn(catalog, model) || !catalog[model].levels.includes(level) ? '후보가 현재 목록에 없다'
        : item.old !== seat.label ? '기준 배정이 바뀌었다' : null;
    if (reason) {
      heldBack.push({ id:item.id, key, reason, current:seat.label });
      continue;
    }
    const held = winners[key];
    if (!held) { winners[key] = item; continue; }
    const better = item.n > held.n || (item.n === held.n && item.at > held.at) ? item : held;
    conflicts.push({ key, kept: better.id, dropped: (better === item ? held : item).id, rule: item.n !== held.n ? 'larger-n' : 'newer' });
    winners[key] = better;
  }
  // Freeze what each touched kind uses now, so added records alone never move an assignment.
  for (const [key, seat] of current) {
    if (winners[key] || bench.kinds[seat.kind].gate || !seat.model || active.picks[key]?.label === seat.label) continue;
    picks[key] = { model:seat.model, level:seat.level, label:seat.label, since:at, bundle, reason:'pinned' };
  }
  const changes = [];
  for (const [key, item] of Object.entries(winners)) {
    const [model, level] = item.new.split(':');
    picks[key] = { model, level, label: item.new, since: at, bundle, reason: 'supported', pack: item.pack };
    const change = { at, bundle, policy, kind: item.kind, env: item.env, old: item.old, new: item.new, oldNorm: item.oldNorm, newNorm: item.newNorm, margin: item.margin, n: item.n, pack: item.pack, reason: 'supported' };
    changes.push(change);
  }
  return { bundle, at, policy, items:pending.map(item => item.id), changes, conflicts, heldBack, picks };
}

// Schedule mode: the first Lazyel command after the scheduled time applies the bundle. No daemon.
export function autoApply({ bench, config, home, now = Date.now() }) {
  if ((bench.loop.apply_policy?.mode ?? 'next_release') !== 'schedule') return null;
  if (!existsSync(join(benchDir(home), 'pending.json'))) return null;
  const timing = nextApply(bench, home, now);
  return timing.due ? applyPending({ bench, config, home, now }) : null;
}

// ---- one screen ----

export function loopStatus({ bench, config, home, now = Date.now(), env = process.env }) {
  const envName = currentEnv(bench, env);
  const retest = readState(home, 'retest.json', { kinds: {} }).kinds;
  const research = listResearch(home);
  const queue = pendingView(home);
  const pending = queue.items;
  const next = nextApply(bench, home, now, queue);
  const stored = readState(home, 'env.json', { fp: null });
  return {
    env: envName,
    edition: stored.edition ?? null,
    editionChange: stored.change ?? null,
    unmeasured: unmeasured(bench, home),
    retest,
    research: research.filter((task) => !['supported', 'rejected'].includes(task.status)).map((task) => ({ id: task.id, kind: task.kind, status: task.status, question: task.question ?? null })),
    changes: readLog(home, 'changes.jsonl').slice(-5),
    proposals: readLog(home, 'proposals.jsonl').filter((entry) => entry.status === 'needs-owner').slice(-5),
    pending: pending ? { count: pending.length, changes: pending.filter((item) => item.type === 'change').length, next }
      : { count:null, changes:null, problem:queue.problem, next },
    quotaHold: readState(home, 'selftest-state.json', { hold: null }).hold,
    learned: learnedRecords(home).length,
  };
}

