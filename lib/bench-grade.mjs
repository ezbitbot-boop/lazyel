// Deterministic grader for self-test answers. The model never grades. Its hash is pinned in each
// pack manifest, so an ingest under a changed grader fails the integrity audit.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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

const HARNESS = `import { readFileSync } from 'node:fs';
const { code, name, tests, spread } = JSON.parse(readFileSync(new URL('./input.json', import.meta.url), 'utf8'));
let fn;
try { fn = new Function(code + '\\n;return typeof ' + name + " === 'function' ? " + name + ' : undefined;')(); } catch {}
// Key order is not part of an answer.
const canon = (v) => Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}' : JSON.stringify(v);
const same = (a, b) => canon(a) === canon(b);
// 200,000 words over 20,000 kinds, a few of them frequent; the reference answer is computed here.
function perfTopK() {
  const words = [];
  for (let i = 0; i < 200000; i++) words.push('w' + (i % 3 === 0 ? i % 50 : (i * 7919) % 20000));
  const counts = new Map();
  for (const w of words) counts.set(w, (counts.get(w) || 0) + 1);
  const expected = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 10).map((e) => e[0]);
  const start = performance.now();
  const got = fn(words.slice(), 10);
  return performance.now() - start < 1500 && same(got, expected);
}
const out = tests.map(([input, expected]) => {
  if (typeof fn !== 'function') return false;
  try {
    if (input === '__immutable__') {
      const list = [[3, 4], [1, 2]];
      const before = JSON.stringify(list);
      fn(list);
      return JSON.stringify(list) === before;
    }
    if (input === '__perf_topk__') return perfTopK();
    const args = structuredClone(input);
    if (name === 'latestStatus') {
      const before = JSON.stringify(args);
      const result = fn(args);
      return JSON.stringify(args) === before && same(result, expected);
    }
    return same(spread ? fn(...args) : fn(args), expected);
  } catch { return false; }
});
process.stdout.write(JSON.stringify(out));
`;

const PERMISSION = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission';

// Runs model code in a child Node with the permission model on: it may read only its own folder,
// and cannot write files, spawn processes or load addons. A batch that runs past its time limit
// fails every test in it, so a performance test runs in a batch of its own.
function runBatch(code, name, tests, spread, timeoutMs) {
  // The permission model compares real paths; macOS /tmp is a link to /private/tmp.
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'lz-grade-')));
  try {
    writeFileSync(join(dir, 'input.json'), JSON.stringify({ code: codeBody(code), name, tests, spread: spread === true }));
    writeFileSync(join(dir, 'harness.mjs'), HARNESS);
    const result = spawnSync(process.execPath, [PERMISSION, `--allow-fs-read=${dir}`, join(dir, 'harness.mjs')], {
      encoding: 'utf8', timeout: timeoutMs, env: {},
    });
    try {
      const parsed = JSON.parse(result.stdout);
      if (Array.isArray(parsed) && parsed.length === tests.length) return parsed.map(Boolean);
    } catch { /* a crash or timeout fails every test */ }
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
