// Deterministic grader for self-test answers. The model never grades. Its hash is pinned in each
// pack manifest, so an ingest under a changed grader fails the integrity audit.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { types } from 'node:util';

const TFU = { t: 'T', true: 'T', 참: 'T', f: 'F', false: 'F', 거짓: 'F', u: 'U', unknown: 'U', '알 수 없음': 'U', 알수없음: 'U' };

// Level-3 OCR tells 0/O and 1/l/I apart, so case is part of the answer.
export const normalizeExactCase = (text) => String(text ?? '').replace(/[\s`"']/g, '').replace(/\.$/, '');
export const normalizeExact = (text) => normalizeExactCase(text).toUpperCase();
export const normalizeTfu = (text) => TFU[String(text ?? '').trim().toLowerCase().replace(/[.。!]$/, '')] ?? null;
// Amounts: the whole answer is one number ("12,000원" and "12000" are the same answer; a sign is
// kept). A decimal, a hedge ("62000원 아니면 0") or stray commas are not a number notation.
const NUMBER = /^-?\d{1,3}(?:,\d{3})*(?:원)?$|^-?\d+(?:원)?$/;
export const normalizeNumber = (text) => {
  if (typeof text !== 'string' && !Number.isSafeInteger(text)) return null;
  const trimmed = String(text).trim();
  return NUMBER.test(trimmed) ? trimmed.replace(/[,원]/g, '').replace(/^(-?)0+(?=\d)/, '$1') : null;
};

// Compiles only; nothing runs.
function parses(code) {
  try { new vm.Script(code); return true; } catch { return false; }
}
const FENCES_MAX = 100;
// Model code may come fenced; the body is what runs. Backticks in a string or a comment of the code
// do not close the fence: the first ones that leave whole JavaScript do. In a line comment a stray
// `)` changes nothing; after whole code it is an error.
export function codeBody(text) {
  const source = String(text ?? '');
  const open = /```[a-z]*[ \t]*\r?\n/i.exec(source);
  if (!open) return source.trim();
  const start = open.index + open[0].length, first = source.indexOf('```', start);
  if (first < 0) return source.trim();
  for (let end = first, n = 0; end >= 0 && n < FENCES_MAX; end = source.indexOf('```', end + 3), n++) {
    const body = source.slice(start, end);
    if (parses(body) && !parses(`${body})`)) return body.trim();
  }
  return source.slice(start, first).trim();
}

// Canonical text of a JSON-like value; key order is not part of an answer. It reads own data
// properties only and refuses proxies, getters, functions and cycles, so walking a value never runs
// code that came with it. The harness below embeds this same function.
export function canonical(value, isProxy = types.isProxy) {
  const seen = [];
  const walk = (v) => {
    if (v === null) return 'null';
    const type = typeof v;
    // JSON writes NaN and the infinities as `null`, which is another answer.
    if (type === 'number' && !Number.isFinite(v)) return String(v);
    if (type === 'string' || type === 'boolean' || type === 'number') return JSON.stringify(v);
    if (type === 'undefined') return 'undefined';
    if (type !== 'object' || isProxy(v) || seen.includes(v)) throw new TypeError('not plain data');
    seen.push(v);
    const own = (key) => {
      const descriptor = Object.getOwnPropertyDescriptor(v, key);
      if (descriptor && !Object.hasOwn(descriptor, 'value')) throw new TypeError('accessor');
      return descriptor;
    };
    let out;
    if (Array.isArray(v)) {
      const parts = [];
      for (let i = 0, length = own('length').value; i < length; i++) { const entry = own(String(i)); parts.push(entry ? walk(entry.value) : 'undefined'); }
      out = `[${parts.join(',')}]`;
    } else {
      const keys = Reflect.ownKeys(v).filter((key) => typeof key === 'string' && Object.getOwnPropertyDescriptor(v, key).enumerable).sort();
      out = `{${keys.map((key) => `${JSON.stringify(key)}:${walk(own(key).value)}`).join(',')}}`;
    }
    seen.pop();
    return out;
  };
  return walk(value);
}

// 200,000 words over 20,000 kinds. The frequent words and their counts (`top`, [id, count] pairs)
// are chosen first when the pack is made, so the expected answer is known without counting; the
// rest is filler, each filler word fewer times than any chosen one. Only the hidden tests carry
// `seed` and `top`. Built inside the model's context for its input.
export function perfWords(seed, top) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  const words = [];
  const chosen = new Set(top.map((pair) => pair[0]));
  for (const [id, count] of top) for (let i = 0; i < count; i++) words.push('w' + id);
  for (let id = 0; words.length < 200000; id = (id + 1) % 20000) if (!chosen.has(id)) words.push('w' + id);
  for (let i = words.length - 1; i > 0; i--) {
    const j = next() % (i + 1);
    const swap = words[i];
    words[i] = words[j];
    words[j] = swap;
  }
  return words;
}
export const PERF_TOPK = '__perf_topk__:';
const PERF_CPU_US = 1_500_000;
// Tasks whose input must come back unchanged: every test also compares the input after the call.
const WATCHED = ['latestStatus', 'mergeRanges'];

// The fresh context below needs vm.constants.DONT_CONTEXTIFY (Node 22.8+). Without it
// createContext silently makes an ordinary contextified sandbox whose global links back to the
// harness realm, so code is not graded at all.
export function codeGraderProblem(constants = vm.constants) {
  return constants?.DONT_CONTEXTIFY === undefined ? '이 Node에는 vm.constants.DONT_CONTEXTIFY가 없어 코드 답을 채점하지 않는다(0점 처리, Node 22.8 이상 필요)' : null;
}

// The child only runs the model's function and reports what it returned; it never sees an expected
// value, so it has nothing to forge. Each test gets a fresh V8 context that has no `process`,
// `require` or Node globals: model code cannot reach stdout, IPC or the harness. Inputs are built
// in that context before the model code loads, the call goes through a function of that context
// (so a proxy trap never receives an object of the harness realm), and the return value is read
// as plain data only. The report is the last stdout line, prefixed with a nonce that came on stdin
// and lives only in this module's scope.
const HARNESS = `import vm from 'node:vm';
import { readFileSync, writeSync } from 'node:fs';
import { types } from 'node:util';
if (vm.constants?.DONT_CONTEXTIFY === undefined) process.exit(3);
const nonce = readFileSync(0, 'utf8').trim();
const { code, name, inputs, spread } = JSON.parse(readFileSync(new URL('./input.json', import.meta.url), 'utf8'));
const cpuUsage = process.cpuUsage.bind(process);
const exit = process.exit.bind(process);
const isProxy = types.isProxy;
${canonical}
${perfWords}
function runOne(input) {
  const ctx = vm.createContext(vm.constants.DONT_CONTEXTIFY);
  const parse = vm.runInContext('JSON.parse', ctx);
  const call = vm.runInContext('(() => { const apply = Reflect.apply; return (f, a) => apply(f, undefined, a); })()', ctx);
  const data = (value) => parse(JSON.stringify(value));
  const perf = typeof input === 'string' && input.startsWith(${JSON.stringify(PERF_TOPK)}) ? JSON.parse(input.slice(${PERF_TOPK.length})) : null;
  const args = perf ? [vm.runInContext('(' + perfWords + ')(' + (perf.seed >>> 0) + ', ' + JSON.stringify(perf.top.map((pair) => [pair[0] >>> 0, pair[1] >>> 0])) + ')', ctx), 10]
    : spread ? input.map(data) : [data(input)];
  const watch = ${JSON.stringify(WATCHED)}.includes(name);
  try {
    vm.runInContext(code, ctx);
    const fn = vm.runInContext('typeof ' + name + " === 'function' ? " + name + ' : undefined', ctx);
    if (typeof fn !== 'function') return { ok: false };
    const start = perf && cpuUsage();
    const result = call(fn, args);
    const spent = perf && cpuUsage(start);
    return { ok: true, value: canonical(result, isProxy), after: watch ? canonical(args[0], isProxy) : null,
      cpuUs: spent ? spent.user + spent.system : undefined };
  } catch { return { ok: false }; }
}
const reports = inputs.map(runOne);
writeSync(1, '\\n' + nonce + JSON.stringify(reports) + '\\n');
exit(0);
`;

const PERMISSION = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission';

const perfTest = (test) => typeof test[0] === 'string' && test[0].startsWith(PERF_TOPK);
function passes([input, expected], report, name) {
  if (!report || report.ok !== true || typeof report.value !== 'string') return false;
  if (perfTest([input])) return Number.isSafeInteger(report.cpuUs) && report.cpuUs >= 0
    && report.cpuUs < PERF_CPU_US && report.value === canonical(expected);
  if (WATCHED.includes(name) && report.after !== canonical(input)) return false;
  return report.value === canonical(expected);
}

// Runs model code in a child Node with the permission model on: it may read only its own folder,
// and cannot write files, spawn processes or load addons; strings never become code in the harness
// realm. A batch that runs past its time limit fails every test in it, so a performance test runs
// in a batch of its own. The parent holds the expected values and compares.
function runBatch(code, name, tests, spread, timeoutMs) {
  // The permission model compares real paths; macOS /tmp is a link to /private/tmp.
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'lz-grade-')));
  const nonce = randomBytes(16).toString('hex');
  try {
    writeFileSync(join(dir, 'input.json'), JSON.stringify({ code: codeBody(code), name, inputs: tests.map(([input]) => input), spread: spread === true }));
    writeFileSync(join(dir, 'harness.mjs'), HARNESS);
    const result = spawnSync(process.execPath, [PERMISSION, `--allow-fs-read=${dir}`, '--disallow-code-generation-from-strings', join(dir, 'harness.mjs')], {
      encoding: 'utf8', timeout: timeoutMs, env: {}, input: nonce,
    });
    if (result.status === 0 && !result.error) {
      const line = String(result.stdout).split('\n').findLast(Boolean) ?? '';
      try {
        const reports = line.startsWith(nonce) ? JSON.parse(line.slice(nonce.length)) : null;
        if (Array.isArray(reports) && reports.length === tests.length) return tests.map((test, index) => passes(test, reports[index], name));
      } catch { /* an unreadable report fails every test */ }
    }
    return tests.map(() => false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// A null expectation is what an empty function returns, and what a lookup table answers for every
// input it does not know. So null cases count only when the same code also passed at least half of
// the cases whose expected value is not null: `function f(){return null}` scores 0, and a table that
// happens to know one small case ("2h") scores that one case, not every null case besides.
export function countPassed(tests, passed) {
  const real = tests.flatMap((test, index) => (test[1] === null ? [] : [index]));
  const solved = real.filter((index) => passed[index]).length;
  const nullsCount = solved > 0 && solved * 2 >= real.length;
  return tests.filter((test, index) => passed[index] && (test[1] !== null || nullsCount)).length;
}

export function runHiddenTests(code, { name, tests, spread = false }, { timeoutMs = 10_000, vmConstants = vm.constants } = {}) {
  const problem = codeGraderProblem(vmConstants);
  if (problem) return { passed: 0, total: tests.length, reason: problem };
  const passed = tests.map(() => false);
  const plain = tests.flatMap((test, index) => (perfTest(test) ? [] : [index]));
  if (plain.length) runBatch(code, name, plain.map((index) => tests[index]), spread, timeoutMs).forEach((ok, at) => { passed[plain[at]] = ok; });
  // Limit elapsed time independently of CPU: startup, input construction,
  // blocking inside the answer and returning the result all fit in this cap.
  tests.forEach((test, index) => { if (perfTest(test)) passed[index] = runBatch(code, name, [test], spread, 5_000)[0]; });
  return { passed: countPassed(tests, passed), total: tests.length };
}

// One item: returns {points, max}, and `reason` when a code answer could not be graded at all.
export function gradeItem(item, answer, options = {}) {
  if (answer !== null && typeof answer === 'object' &&
      (item.answerType === 'exact' || item.answerType === 'exact-cs' || item.answerType === 'tfu')) return { points: 0, max: 1 };
  if (item.answerType === 'exact') return { points: normalizeExact(answer) === normalizeExact(item.answer) ? 1 : 0, max: 1 };
  if (item.answerType === 'exact-cs') return { points: normalizeExactCase(answer) === normalizeExactCase(item.answer) ? 1 : 0, max: 1 };
  if (item.answerType === 'number') return { points: normalizeNumber(answer) !== null && normalizeNumber(answer) === normalizeNumber(item.answer) ? 1 : 0, max: 1 };
  if (item.answerType === 'tfu') return { points: normalizeTfu(answer) === item.answer ? 1 : 0, max: 1 };
  if (item.answerType === 'code') {
    const problem = codeGraderProblem(Object.hasOwn(options, 'vmConstants') ? options.vmConstants : vm.constants);
    if (problem) return { points: 0, max: item.answer.tests.length, reason: problem };
    if (typeof answer !== 'string' || !answer.trim()) return { points: 0, max: item.answer.tests.length };
    const { passed, total } = runHiddenTests(answer, item.answer, options);
    return { points: passed, max: total };
  }
  throw new Error(`모르는 답 종류다: ${item.answerType}`);
}
