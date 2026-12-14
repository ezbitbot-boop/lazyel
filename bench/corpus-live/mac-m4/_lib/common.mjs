// Shared pieces of the hard-x-mac graders. Graders only read the workspace.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const QUALITY_LOG = process.env.HARDX_MAC_QUALITY_LOG || join(REPO, 'bench/runs/hard-x-mac-quality.jsonl');

export function workspaceArg() {
  return resolve(process.argv[2] ?? '.');
}

export function loadKey(gradeUrl) {
  const path = join(dirname(fileURLToPath(gradeUrl)), 'key.json');
  if (!existsSync(path)) {
    console.log(JSON.stringify({ pass: false, failed: ['key_missing: run node bench/mac/prep.mjs first'], checks: 0, quality: 0 }));
    process.exit(1);
  }
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function readText(ws, rel) {
  const path = join(ws, rel);
  try {
    return existsSync(path) ? readFileSync(path, 'utf8') : null;
  } catch {
    return null;
  }
}

export function readJson(ws, rel) {
  const text = readText(ws, rel);
  if (text === null) return { value: null, error: `missing ${rel}` };
  try {
    return { value: JSON.parse(text), error: null };
  } catch (error) {
    return { value: null, error: `bad JSON in ${rel}: ${error.message}` };
  }
}

export function checker() {
  const failed = [];
  let checks = 0;
  return {
    failed,
    get checks() {
      return checks;
    },
    check(name, ok, detail = '') {
      checks += 1;
      if (!ok) failed.push(detail ? `${name}: ${detail}` : name);
      return ok;
    },
  };
}

export const hasHangul = (s) => typeof s === 'string' && /[\uAC00-\uD7A3]/.test(s);
export const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const isInt = (v) => Number.isInteger(v);
export const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol + 1e-9;

// Text of one `## heading` section (up to the next `## `), or '' when absent.
export function section(md, heading) {
  const lines = md.split('\n');
  const start = lines.findIndex((l) => l.trim() === heading);
  if (start === -1) return '';
  let end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  if (end === -1) end = lines.length;
  return lines.slice(start + 1, end).join('\n');
}

const numberIn = (line, n) => {
  const text = line.replace(/(\d),(?=\d{3})/g, '$1');
  const s = String(n).replace('.', '\\.');
  return new RegExp(`(^|[^\\d.])${s}(?![\\d]|\\.\\d)`).test(text);
};

// Pass check: some line of the `heading` section carries `key` and every number (same number matching as below).
export function mdLineHas(md, heading, key, numbers = []) {
  if (typeof md !== 'string') return false;
  return section(md, heading).split('\n').some((l) => l.includes(key) && numbers.every((n) => numberIn(l, n)));
}

// Explanation score. Deterministic: each required heading present, each listed item has a line (in its section)
// carrying the item's key with at least 15 characters of Korean explanation besides key, code spans and numbers,
// each item line repeats the item's numbers from the JSON, and each global number appears somewhere.
export function qualityScore(md, { headings = [], items = [], globals = [] }) {
  if (typeof md !== 'string' || md.trim() === '') return 0;
  let got = 0;
  let total = 0;
  for (const h of headings) {
    total += 1;
    if (md.split('\n').some((l) => l.trim() === h)) got += 1;
  }
  for (const item of items) {
    const where = item.section ? section(md, item.section) : md;
    const line = where.split('\n').find((l) => l.includes(item.key)) ?? '';
    total += 1;
    const prose = line.split(item.key).join(' ').replace(/`[^`]*`/g, ' ').replace(/[\d.,%:|*#\-–—()[\]/~…]+/g, ' ').replace(/\s+/g, '');
    if (prose.length >= 15 && hasHangul(prose)) got += 1;
    if ((item.numbers ?? []).length > 0) {
      total += 1;
      if (line && item.numbers.every((n) => numberIn(line, n))) got += 1;
    }
  }
  for (const n of globals) {
    total += 1;
    if (md.split('\n').some((l) => numberIn(l, n))) got += 1;
  }
  return total === 0 ? 0 : Math.round((100 * got) / total);
}

export function finish({ caseId, ws, c, quality }) {
  const pass = c.failed.length === 0;
  const row = { ts: new Date().toISOString(), workspace: ws, case: caseId, pass, quality, failed: c.failed };
  try {
    mkdirSync(dirname(QUALITY_LOG), { recursive: true });
    appendFileSync(QUALITY_LOG, `${JSON.stringify(row)}\n`);
  } catch (error) {
    console.error(`quality log not written: ${error.message}`);
  }
  console.log(JSON.stringify({ pass, failed: c.failed, checks: c.checks, quality }));
  process.exit(pass ? 0 : 1);
}
