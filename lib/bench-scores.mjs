// Benchmark score table: kind -> measured records -> the model and level a kind goes to.
// Model names live only in config/bench-scores.json (catalog) and the Lazyel home overlay; this
// code holds none. An unmeasured model is never picked, whatever its name suggests.

import { existsSync, mkdirSync, readFileSync, appendFileSync, openSync, fstatSync, readSync, closeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ROOT, UsageError, readJson, writeAtomic } from './util.mjs';
import { validate, formatErrors } from './schema.mjs';

const WORDS = { type: 'array', items: { type: 'string', minLength: 1 } };
const SIGNALS = { type: 'object', additionalProperties: false, properties: { ko: WORDS, en: WORDS } };
const NAME = '^[a-z][a-z0-9]*$';
const DATE = '^\\d{4}-\\d{2}-\\d{2}(?:T(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z|[+-]\\d{2}:?\\d{2}))?$';
function timestamp(value) {
  if (typeof value !== 'string' || !new RegExp(DATE).test(value)) return NaN;
  const day = value.slice(0, 10);
  if (!Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) return NaN;
  return Date.parse(value);
}

export const RECORD_SCHEMA = {
  type: 'object',
  required: ['model', 'level', 'env', 'score', 'max', 'date', 'source'],
  additionalProperties: false,
  properties: {
    model: { type: 'string', pattern: NAME },
    level: { type: 'string', pattern: '^[a-z]+$' },
    levelRecorded: { type: 'boolean' },
    env: { type: 'string', pattern: '^[a-z0-9-]{1,32}$' },
    score: { type: 'number', minimum: 0 },
    max: { type: 'number', minimum: 0.000001 },
    n: { type: ['integer', 'null'], minimum: 0 },
    time_s: { type: ['number', 'null'], minimum: 0 },
    date: { type: 'string', pattern: DATE },
    at: { type: 'string', pattern: DATE },
    source: { type: 'string', minLength: 3 },
    range: { type: 'array', items: { type: 'number' } },
    falseAccusations: { type: ['integer', 'null'], minimum: 0 },
    track: { enum: ['workflow', 'swarm', 'manual'] },
    pack: { type: 'string' },
  },
};

const KIND_SCHEMA = {
  type: 'object',
  required: ['ko', 'metric', 'margin', 'fileKinds', 'records'],
  additionalProperties: false,
  properties: {
    ko: { type: 'string' },
    metric: { type: 'string' },
    margin: { type: 'number', minimum: 0, maximum: 1 },
    gate: { type: 'boolean' },
    role: { type: 'string' },
    fileKinds: WORDS,
    words: SIGNALS,
    routingKind: { type: 'string' },
    selftest: { enum: ['ocr', 'doc_fact', 'coding', 'value_contract'] },
    ownerPick: {
      type: 'object', required: ['model', 'level', 'source'], additionalProperties: false,
      properties: { model: { type: 'string', pattern: NAME }, level: { type: 'string' }, source: { type: 'string' } },
    },
    records: { type: 'array', items: RECORD_SCHEMA },
  },
};

const BENCH_SCHEMA = {
  type: 'object',
  required: ['version', 'catalog', 'kinds', 'fileKinds', 'loop'],
  additionalProperties: false,
  properties: {
    version: { const: 1 },
    asOf: { type: 'string' },
    note: { type: 'string' },
    catalog: {
      type: 'object', required: ['models'], additionalProperties: false,
      properties: {
        note: { type: 'string' },
        models: {
          type: 'object',
          additionalProperties: {
            type: 'object', required: ['slug', 'levels', 'defaultLevel'], additionalProperties: false,
            properties: { slug: { type: 'string', pattern: '\\{level\\}' }, levels: WORDS, defaultLevel: { type: 'string' } },
          },
        },
        ignore: { type: 'object', additionalProperties: { type: 'string' } },
        releases: { type: 'string' },
      },
    },
    speedPrior: {
      type: 'object', additionalProperties: false,
      properties: { note: { type: 'string' }, seconds: { type: 'object', additionalProperties: { type: 'number', minimum: 0 } } },
    },
    broad: SIGNALS,
    fileKinds: {
      type: 'object',
      additionalProperties: {
        type: 'object', required: ['ko', 'kind'], additionalProperties: false,
        properties: { ko: { type: 'string' }, kind: { type: ['string', 'null'] }, words: SIGNALS },
      },
    },
    kinds: { type: 'object', additionalProperties: KIND_SCHEMA },
    loop: { type: 'object' },
  },
};

export const benchDir = (home) => join(home, 'bench');
export const label = (model, level) => `${model}:${level}`;
const cap = (word) => word.charAt(0).toUpperCase() + word.slice(1);
export const display = (model, level) => `${cap(model)} ${level}`;

export function readState(home, name, fallback) {
  const path = join(benchDir(home), name);
  if (!existsSync(path)) return structuredClone(fallback);
  try { return readJson(path); } catch { return structuredClone(fallback); }
}

// Readers may show a best-effort view. A writer must never turn an unreadable
// predecessor into a fresh ledger. Only absence permits the initial value.
export function readForUpdate(home, name, initial) {
  const path = join(benchDir(home), name);
  try {
    const raw = readFileSync(path);
    const bom = raw.length >= 2 ? raw.readUInt16BE() : 0;
    const encoding = bom === 0xfeff ? 'utf-16be' : bom === 0xfffe ? 'utf-16le' : 'utf-8';
    const state = JSON.parse(new TextDecoder(encoding, { fatal: true }).decode(raw));
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw new TypeError();
    for (const [key, value] of Object.entries(initial)) {
      if (Array.isArray(value) && !Array.isArray(state[key])) throw new TypeError();
      if (value && !Array.isArray(value) && (!state[key] || typeof state[key] !== 'object' || Array.isArray(state[key]))) throw new TypeError();
    }
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') return structuredClone(initial);
    throw new UsageError(`기존 기록을 읽지 못했다: ${path} (${error.code ?? 'JSON 형식 오류'})`, 3);
  }
}

export function writeState(home, name, value) {
  const path = join(benchDir(home), name);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
}

export function appendLog(home, name, entry) {
  mkdirSync(benchDir(home), { recursive: true, mode: 0o700 });
  const path = join(benchDir(home), name);
  let prefix = '';
  try {
    const fd = openSync(path, 'r');
    try {
      const { size } = fstatSync(fd), tail = Buffer.alloc(1);
      if (size && (readSync(fd, tail, 0, 1, size - 1) !== 1 || tail[0] !== 10)) prefix = '\n';
    } finally { closeSync(fd); }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  appendFileSync(path, `${prefix}${JSON.stringify(entry)}\n`, { mode: 0o600 });
}

// A torn row was never finished; the rows around it still count. `problems` names it.
export function readLog(home, name, problems = []) {
  const path = join(benchDir(home), name);
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').flatMap((line, index) => {
    if (!line.trim()) return [];
    try { return [JSON.parse(line)]; }
    catch { problems.push(`${path}:${index + 1}`); return []; }
  });
}

export function benchProblems(bench, { routing, levels }) {
  const out = formatErrors(validate(BENCH_SCHEMA, bench));
  if (out.length) return out;
  const allowed = levels ?? routing?.levels ?? ['medium', 'high', 'xhigh'];
  for (const [model, spec] of Object.entries(bench.catalog.models)) {
    for (const level of spec.levels) if (!allowed.includes(level)) out.push(`catalog.${model}: 단계 "${level}"는 배정 하한보다 낮거나 모르는 단계다`);
    if (!spec.levels.includes(spec.defaultLevel)) out.push(`catalog.${model}: defaultLevel이 levels에 없다`);
  }
  for (const [name, kind] of Object.entries(bench.kinds)) {
    for (const record of kind.records) {
      if (!Number.isFinite(timestamp(record.date)) || !Number.isFinite(timestamp(record.at ?? record.date))) out.push(`kinds.${name}: 측정 날짜가 올바르지 않다`);
      if (!allowed.includes(record.level)) out.push(`kinds.${name}: ${record.model} 단계 "${record.level}"는 허용되지 않는다 (하한 ${allowed[0]})`);
      if (record.score > record.max) out.push(`kinds.${name}: ${record.model}:${record.level} 점수가 max보다 크다`);
    }
    if (kind.gate && (!kind.role || !routing?.roles?.[kind.role])) out.push(`kinds.${name}: 게이트 종류에는 routing.json 역할이 있어야 한다`);
    if (kind.routingKind && routing && !routing.kinds?.[kind.routingKind]) out.push(`kinds.${name}: 모르는 routingKind "${kind.routingKind}"`);
    for (const fileKind of kind.fileKinds) if (fileKind !== '*' && !bench.fileKinds[fileKind]) out.push(`kinds.${name}: 모르는 파일 종류 "${fileKind}"`);
  }
  for (const [fileKind, spec] of Object.entries(bench.fileKinds)) {
    if (spec.kind !== null && !bench.kinds[spec.kind]) out.push(`fileKinds.${fileKind}: 모르는 종류 "${spec.kind}"`);
  }
  return out;
}

// The shipped table plus what this home has applied, with the user's `bench` settings on top.
export function loadBench({ root = ROOT, home, config } = {}) {
  const bench = readJson(join(root, 'config/bench-scores.json'));
  const problems = benchProblems(bench, { routing: config?.routing });
  const user = config?.bench ?? {};
  // apply_policy merges one level deep: a user policy without `schedule` keeps the shipped one.
  const loop = { ...bench.loop, ...(user.selftestDir !== undefined && { selftestDir: user.selftestDir }) };
  if (user.apply_policy) loop.apply_policy = { ...bench.loop.apply_policy, ...user.apply_policy };
  if (user.publish) loop.publish = { ...bench.loop.publish, ...user.publish };
  return { ...bench, loop, problems, userEnv: user.env ?? null };
}

// Models this home may assign: the shipped catalog, plus models the user or a detector added,
// minus models the user removed or that left the host catalog.
export function catalogOf(bench, home) {
  const state = readState(home, 'models.json', { added: {}, removed: [] });
  const models = { ...bench.catalog.models, ...state.added };
  // A local addition can predate the current catalog's exclusions.
  for (const name of Object.keys(bench.catalog.ignore ?? {})) delete models[name];
  for (const name of state.removed ?? []) delete models[name];
  return models;
}

export function learnedRecords(home) {
  return readState(home, 'scores.json', { records: [] }).records;
}

export function recordsOf(bench, home, kind) {
  const seed = (bench.kinds[kind]?.records ?? []).map((record) => ({ ...record, kind, origin: 'seed' }));
  const learned = learnedRecords(home).filter((record) => record.kind === kind).map((record) => ({ ...record, origin: 'learned' }));
  return [...seed, ...learned];
}

// Earlier local measurements omitted the zone, with either a space or T.
// Keep the original precision and offset when copying them for export.
export function learnedTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d/.test(value)) return value;
  const normalized = value.replace(' ', 'T');
  return /(?:Z|[+-]\d\d:?\d\d)$/.test(normalized) ? normalized : normalized + 'Z';
}

function instant(value, error) {
  const ms = timestamp(value);
  if (!Number.isFinite(ms)) throw new UsageError(error);
  // Date.parse truncates at milliseconds. Decimal tails without trailing
  // zeroes compare lexically, even when the input precisions differ.
  const tail = /\.(\d+)/.exec(value)?.[1].slice(3).replace(/0+$/, '') ?? '';
  return {ms, tail};
}

function when(record) {
  const value = record.at ?? record.date;
  return instant(record.origin === 'learned' ? learnedTime(value) : value, '측정 날짜가 올바르지 않다');
}

const atLeast = (a,b) => a.ms === b.ms ? a.tail >= b.tail : a.ms > b.ms;

function speedOf(bench, candidate) {
  const seconds = bench.speedPrior?.seconds ?? {};
  if (Object.hasOwn(seconds, candidate.label)) return seconds[candidate.label];
  const sameModel = Object.entries(seconds).find(([key]) => key.startsWith(`${candidate.model}:`));
  return sameModel ? sameModel[1] : null;
}

// Rank one kind. `env` prefers that environment's records; without any, every record is used and
// the result says so. Records taken before the last host edition change count only as fallback.
export function rankKind(bench, home, kind, { env = null, catalog = catalogOf(bench, home), editionSince = null, records = recordsOf(bench, home, kind) } = {}) {
  const spec = bench.kinds[kind];
  const usable = records.filter((record) => Object.hasOwn(catalog, record.model) && catalog[record.model].levels.includes(record.level));
  const since = editionSince ? instant(editionSince, '판 변경 날짜가 올바르지 않다') : {ms:-Infinity};
  const current = record => atLeast(when(record), since);
  const tiers = [
    { basis: 'env', list: usable.filter((record) => record.env === env && current(record)) },
    { basis: 'previous-edition', list: usable.filter((record) => record.env === env) },
    { basis: 'all-env', list: usable.filter(current) },
    { basis: 'all-env-previous-edition', list: usable },
  ];
  const chosen = tiers.find((tier) => tier.list.length) ?? { basis: 'none', list: [] };
  const latest = new Map();
  for (const record of chosen.list) {
    const key = label(record.model, record.level);
    if (!latest.has(key) || atLeast(when(record), when(latest.get(key)))) latest.set(key, record);
  }
  const ranking = [...latest.values()]
    .map((record) => ({ label: label(record.model, record.level), model: record.model, level: record.level, norm: record.score / record.max, record }))
    .sort((a, b) => b.norm - a.norm);
  const pickInfo = pickTop(bench, ranking, spec?.margin ?? 0);
  return { kind, basis: chosen.basis, fallback: chosen.basis !== 'env', ranking, ...pickInfo };
}

// Top normalised score; everything within `margin` of it ties, and the faster one wins: measured
// time when every tied candidate has one, then the speed prior, then the higher score.
export function pickTop(bench, ranking, margin) {
  if (!ranking.length) return { pick: null, tie: [] };
  const best = ranking[0].norm;
  const tie = ranking.filter((candidate) => best - candidate.norm <= margin + 1e-12);
  if (tie.length === 1) return { pick: tie[0], tie: [], by: 'score' };
  const measured = tie.every((candidate) => typeof candidate.record.time_s === 'number');
  const prior = tie.every((candidate) => speedOf(bench, candidate) !== null);
  const seconds = (candidate) => (measured ? candidate.record.time_s : speedOf(bench, candidate));
  if (measured || prior) {
    const sorted = tie.slice().sort((a, b) => seconds(a) - seconds(b) || b.norm - a.norm);
    return { pick: sorted[0], tie, by: measured ? 'time' : 'speed-prior' };
  }
  return { pick: tie[0], tie, by: 'score' };
}

export function slugFor(catalog, model, level) {
  const spec = catalog[model];
  return spec ? spec.slug.replace('{level}', level) : null;
}
