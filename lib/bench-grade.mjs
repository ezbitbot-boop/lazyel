// Deterministic grader for self-test answers. The model never grades. Its hash is pinned in each
// pack manifest, so an ingest under a changed grader fails the integrity audit.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { types } from 'node:util';

const TFU = { t: 'T', true: 'T', 참: 'T', f: 'F', false: 'F', 거짓: 'F', u: 'U', unknown: 'U', '알 수 없음': 'U', 알수없음: 'U' };

export const normalizeExact = (text) => String(text ?? '').toUpperCase().replace(/[\s`"'.]/g, '');
// Level-3 OCR tells 0/O and 1/l/I apart, so case is part of the answer.
export const normalizeExactCase = (text) => String(text ?? '').replace(/[\s`"'.]/g, '');
export const normalizeTfu = (text) => TFU[String(text ?? '').trim().toLowerCase().replace(/[.。!]$/, '')] ?? null;
// Amounts: digits only ("12,000원" and "12000" are the same answer); a sign is kept.
export const normalizeNumber = (text) => { const match = /^-?[\d,]+/.exec(String(text ?? '').trim()); return match ? match[0].replace(/,/g, '') : null; };

// Model code may come fenced; the body is what runs.
export function codeBody(text) {
  const fence = /```[a-z]*\n([\s\S]*?)```/i.exec(String(text ?? ''));
  return (fence ? fence[1] : String(text ?? '')).trim();
}

// Canonical text of a JSON-like value; key order is not part of an answer. It reads own data
// properties only and refuses proxies, getters, functions and cycles, so walking a value never runs
// code that came with it. The harness below embeds this same function.
export function canonical(value, isProxy = types.isProxy) {
  const seen = [];
  const walk = (v) => {
    if (v === null) return 'null';
    const type = typeof v;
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

// 200,000 words over 20,000 kinds, a few of them frequent. Built in the parent for the reference
// answer and inside the model's context for its input.
function perfWords() {
  const words = [];
  for (let i = 0; i < 200000; i++) words.push('w' + (i % 3 === 0 ? i % 50 : (i * 7919) % 20000));
  return words;
}
let topK = null;
const topKExpected = () => (topK ??= (() => {
  const counts = new Map();
  for (const word of perfWords()) counts.set(word, (counts.get(word) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 10).map((entry) => entry[0]);
})());
const IMMUTABLE = [[3, 4], [1, 2]];
const PERF_LIMIT_MS = 1500;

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
const nonce = readFileSync(0, 'utf8').trim();
const { code, name, inputs, spread } = JSON.parse(readFileSync(new URL('./input.json', import.meta.url), 'utf8'));
const now = performance.now.bind(performance);
const exit = process.exit.bind(process);
const isProxy = types.isProxy;
${canonical}
${perfWords}
function runOne(input) {
  const ctx = vm.createContext(vm.constants.DONT_CONTEXTIFY);
  const parse = vm.runInContext('JSON.parse', ctx);
  const call = vm.runInContext('(() => { const apply = Reflect.apply; return (f, a) => apply(f, undefined, a); })()', ctx);
  const data = (value) => parse(JSON.stringify(value));
  const args = input === '__immutable__' ? [data([[3, 4], [1, 2]])]
    : input === '__perf_topk__' ? [vm.runInContext('(' + perfWords + ')()', ctx), 10]
    : spread ? input.map(data) : [data(input)];
  const watch = input === '__immutable__' || name === 'latestStatus';
  try {
    vm.runInContext(code, ctx);
    const fn = vm.runInContext('typeof ' + name + " === 'function' ? " + name + ' : undefined', ctx);
    if (typeof fn !== 'function') return { ok: false };
    const start = now();
    const result = call(fn, args);
    const ms = now() - start;
    return { ok: true, value: canonical(result, isProxy), after: watch ? canonical(args[0], isProxy) : null, ms };
  } catch { return { ok: false }; }
}
const reports = inputs.map(runOne);
writeSync(1, '\\n' + nonce + JSON.stringify(reports) + '\\n');
exit(0);
`;

const PERMISSION = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission';

function passes([input, expected], report, name) {
  if (!report || report.ok !== true || typeof report.value !== 'string') return false;
  if (input === '__immutable__') return report.after === canonical(IMMUTABLE);
  if (input === '__perf_topk__') return typeof report.ms === 'number' && report.ms < PERF_LIMIT_MS && report.value === canonical(topKExpected());
  if (name === 'latestStatus' && report.after !== canonical(input)) return false;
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

export function runHiddenTests(code, { name, tests, spread = false }, { timeoutMs = 10_000 } = {}) {
  const perf = (test) => typeof test[0] === 'string' && test[0].startsWith('__perf');
  const plain = tests.filter((test) => !perf(test));
  let passed = plain.length ? runBatch(code, name, plain, spread, timeoutMs).filter(Boolean).length : 0;
  for (const test of tests.filter(perf)) passed += runBatch(code, name, [test], spread, 5_000)[0] ? 1 : 0;
  return { passed, total: tests.length };
}

// One item: returns {points, max}.
export function gradeItem(item, answer) {
  if (item.answerType === 'exact') return { points: normalizeExact(answer) === normalizeExact(item.answer) ? 1 : 0, max: 1 };
  if (item.answerType === 'exact-cs') return { points: normalizeExactCase(answer) === normalizeExactCase(item.answer) ? 1 : 0, max: 1 };
  if (item.answerType === 'number') return { points: normalizeNumber(answer) !== null && normalizeNumber(answer) === normalizeNumber(item.answer) ? 1 : 0, max: 1 };
  if (item.answerType === 'tfu') return { points: normalizeTfu(answer) === item.answer ? 1 : 0, max: 1 };
  if (item.answerType === 'code') {
    if (typeof answer !== 'string' || !answer.trim()) return { points: 0, max: item.answer.tests.length };
    const { passed, total } = runHiddenTests(answer, item.answer);
    return { points: passed, max: total };
  }
  throw new Error(`모르는 답 종류다: ${item.answerType}`);
}
