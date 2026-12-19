// Deterministic grader for self-test answers. The model never grades. Its hash is pinned in each
// pack manifest, so an ingest under a changed grader fails the integrity audit.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TFU = { t: 'T', true: 'T', 참: 'T', f: 'F', false: 'F', 거짓: 'F', u: 'U', unknown: 'U', '알 수 없음': 'U', 알수없음: 'U' };

export const normalizeExact = (text) => String(text ?? '').toUpperCase().replace(/[\s`"'.]/g, '');
export const normalizeTfu = (text) => TFU[String(text ?? '').trim().toLowerCase().replace(/[.。!]$/, '')] ?? null;

// Model code may come fenced; the body is what runs.
export function codeBody(text) {
  const fence = /```[a-z]*\n([\s\S]*?)```/i.exec(String(text ?? ''));
  return (fence ? fence[1] : String(text ?? '')).trim();
}

const HARNESS = `import { readFileSync } from 'node:fs';
const { code, name, tests } = JSON.parse(readFileSync(new URL('./input.json', import.meta.url), 'utf8'));
let fn;
try { fn = new Function(code + '\\n;return typeof ' + name + " === 'function' ? " + name + ' : undefined;')(); } catch {}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const out = tests.map(([input, expected]) => {
  if (typeof fn !== 'function') return false;
  try {
    if (input === '__immutable__') {
      const list = [[3, 4], [1, 2]];
      const before = JSON.stringify(list);
      fn(list);
      return JSON.stringify(list) === before;
    }
    return same(fn(structuredClone(input)), expected);
  } catch { return false; }
});
process.stdout.write(JSON.stringify(out));
`;

const PERMISSION = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission';

// Runs model code in a child Node with the permission model on: it may read only its own folder,
// and cannot write files, spawn processes or load addons. Ten seconds, then every test fails.
export function runHiddenTests(code, { name, tests }, { timeoutMs = 10_000 } = {}) {
  // The permission model compares real paths; macOS /tmp is a link to /private/tmp.
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'lz-grade-')));
  try {
    writeFileSync(join(dir, 'input.json'), JSON.stringify({ code: codeBody(code), name, tests }));
    writeFileSync(join(dir, 'harness.mjs'), HARNESS);
    const result = spawnSync(process.execPath, [PERMISSION, `--allow-fs-read=${dir}`, join(dir, 'harness.mjs')], {
      encoding: 'utf8', timeout: timeoutMs, env: {},
    });
    let passed = tests.map(() => false);
    try {
      const parsed = JSON.parse(result.stdout);
      if (Array.isArray(parsed) && parsed.length === tests.length) passed = parsed.map(Boolean);
    } catch { /* a crash or timeout fails every test */ }
    return { passed: passed.filter(Boolean).length, total: tests.length };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// One item: returns {points, max}.
export function gradeItem(item, answer) {
  if (item.answerType === 'exact') return { points: normalizeExact(answer) === normalizeExact(item.answer) ? 1 : 0, max: 1 };
  if (item.answerType === 'tfu') return { points: normalizeTfu(answer) === item.answer ? 1 : 0, max: 1 };
  if (item.answerType === 'code') {
    if (typeof answer !== 'string' || !answer.trim()) return { points: 0, max: item.answer.tests.length };
    const { passed, total } = runHiddenTests(answer, item.answer);
    return { points: passed, max: total };
  }
  throw new Error(`unknown answer type ${item.answerType}`);
}
