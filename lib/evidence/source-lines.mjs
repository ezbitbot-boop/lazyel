// Report lines that name a source file and a line of it (`Pier.txt:2`, `| Pier.txt | 2 | … |`), held
// against that line in the file itself. A script counted the rows, so no output shows them; the file does.
//   source   every number, time, name and quotation of the report line is on the source line, the day
//            taken from the separator above it in a chat export
//   differs  the amounts, or the codes, of a table row are none of those the source line has
// For `evidence lines` and the receipt only: Stop opens no file. Read are plain files of the workspace that
// were there before the conversation and that it did not write. Each is gone through once.

import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { allowedEvidenceName, readEvidenceFile } from '../guards/csv-parity.mjs';
import { cells, cellNumber, dayOf, rowOf, tablesOf, valuesOf, withoutMarkers } from './judge.mjs';

const FILE_MAX = 32 * 1024 * 1024, ENTRIES_MAX = 4000;
const NAME = '[\\p{L}\\p{N}_./\\\\-]+\\.(?:txt|csv|tsv|jsonl|log|md|eml)';
const PLACE = new RegExp(`\`?(${NAME})\`?:L?(\\d+)(?![\\d,:~–-]|\\.\\d)\`?`, 'gu');
const FILE = new RegExp(`^${NAME}$`, 'u');
const LINE_HEAD = /^(?:물리적?\s*)?(?:줄|행|라인|line)\s*(?:번호|no\.?|number|#)?$/iu;
const ORDINAL_HEAD = /^(?:#|번호|순번|연번|no\.?)$/iu;
const CODE = /(?<![\w-])([A-Z]{1,6}-)(\d{2,})(?![\w-])/g;
const AMOUNT = /(?:\d[\d,.]*\s*(?:[십백천]?[억만]|천)\s*)+(?:\d[\d,]*)?\s*원?|\d{1,3}(?:,\d{3})+|\d{4,}(?=\s?원)/gu;
const bare = (cell) => cell.replace(/\([^)]*\)/g, '').trim();
const big = (n) => Math.abs(n) >= 1000;

// Where line `i` points: `{ name, n, rest, pure }`, `rest` the line without the pointers and `pure` the
// cells of a table row. Null where it points nowhere, or to more than one line.
function pointer(raw, row, head) {
  const plain = withoutMarkers(raw).replace(/\*\*|__/g, '');
  const found = new Map();
  for (const m of plain.matchAll(PLACE)) found.set(`${m[1]}:${m[2]}`, { name: m[1], n: Number(m[2]) });
  let own = row ? cells(plain) : null;
  if (row && !found.size) {
    const at = own.findIndex((c) => FILE.test(c)), of = head.findIndex((h) => LINE_HEAD.test(bare(h)));
    if (at >= 0 && of >= 0 && at !== of && /^\d+$/.test(own[of] ?? '')) {
      found.set('', { name: own[at], n: Number(own[of]) });
      own = own.filter((_, k) => k !== at && k !== of);
    }
  }
  if (found.size !== 1) return null;
  if (own && head) own = own.filter((_, k) => !(k === 0 && ORDINAL_HEAD.test(bare(head[0] ?? ''))));
  const cut = (s) => s.replace(PLACE, ' ');
  // The cells lost their backticks: the row is read as it was written, less its pointers.
  const rest = cut(row ? written(plain, found.has('') ? head : null, head) : plain);
  return { ...[...found.values()][0], rest, pure: own?.map((c) => cut(c).trim()) ?? null };
}
function written(plain, pointed, head) {
  const parts = plain.trim().replace(/^\||\|$/g, '').split('|');
  const at = pointed ? parts.findIndex((c) => FILE.test(c.replace(/`/g, '').trim())) : -1, of = pointed ? head.findIndex((h) => LINE_HEAD.test(bare(h))) : -1;
  return parts.filter((_, k) => !(pointed && (k === at || k === of)) && !(k === 0 && ORDINAL_HEAD.test(bare(head?.[0] ?? '')))).join(' | ');
}

// The one file of the workspace a report calls `name`, as a path below it, or null.
function finder(workspace, usable) {
  let files;
  return (name) => {
    const given = name.replaceAll('\\', '/').replace(/^\.\//, '');
    if (!files) {
      files = [];
      const stack = [''];
      for (let seen = 0; stack.length && seen < ENTRIES_MAX;) {
        const dir = stack.pop();
        let entries;
        try { entries = readdirSync(join(workspace, dir), { withFileTypes: true }); } catch { continue; }
        for (const entry of entries) {
          seen += 1;
          const rel = dir ? `${dir}/${entry.name}` : entry.name;
          if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
          if (entry.isDirectory()) stack.push(rel);
          else if (entry.isFile()) files.push(rel);
        }
      }
    }
    const hits = files.filter((rel) => rel === given || rel.endsWith(`/${given}`));
    return hits.length === 1 && usable(hits[0]) ? hits[0] : null;
  };
}

// The wanted lines of a file, each with the day above it: Map of n to `{ line, day }`.
function readLines(workspace, rel, wanted) {
  const file = readEvidenceFile(workspace, rel.split('/').join(sep), FILE_MAX);
  const out = new Map();
  if (!file.ok) return out;
  const csv = /\.[ct]sv$/i.test(rel), last = Math.max(...wanted) + 1, text = file.text;
  let day = null, open = false;
  for (let n = 1, from = 0; n <= last && from <= text.length; n += 1) {
    let end = text.indexOf('\n', from);
    if (end < 0) end = text.length;
    const line = text.slice(from, end).replace(/\r$/, '');
    from = end + 1;
    // A quoted cell that goes on in the next line: from here a line and a record are not the same.
    if (csv && (line.split('"').length - 1) % 2) open = true;
    if (open) break;
    day = dayOf(line) ?? day;
    if (wanted.has(n) || wanted.has(n - 1) || wanted.has(n + 1)) out.set(n, { line, day });
  }
  return out;
}

const spoken = (line) => {
  if (!line.startsWith('{')) return line.replaceAll('""', '"');
  try { return Object.values(JSON.parse(line)).map((v) => (typeof v === 'object' ? JSON.stringify(v) : String(v))).join(' '); } catch { return line; }
};
const amountsOf = (text) => new Set([...text.matchAll(AMOUNT)].flatMap(([m]) => [...rowOf(m, null).nums]).filter(big));
const codesOf = (text) => [...text.matchAll(CODE)].map((m) => m[0]);

function compare(p, { line, day }) {
  const said = spoken(line), source = rowOf(said, day), v = valuesOf(p.rest);
  const flat = said.replace(/\s+/g, ' ');
  const missing = { nums: v.texts.filter((_, k) => !source.nums.has(v.nums[k])), stamps: v.stampTexts.filter((_, k) => !source.stamps.has(v.stamps[k])),
    names: v.keys.filter((key) => !key.every((w) => source.words.has(w))).map((key) => key.join(' ')),
    quotes: v.quotes.filter((q) => !q.split(/…|\.{3}/).every((part) => flat.includes(part.replace(/\s+/g, ' ').trim()))) };
  // Words of a cell by themselves: a sender, a state. `-` says nothing.
  if (p.pure) for (const c of p.pure) if (/^[\p{L}_ ]{2,20}$/u.test(c) && !flat.includes(c)) missing.names.push(c);
  const telling = v.nums.some((n) => Math.abs(n) >= 100) || v.stamps.length > 0 || v.keys.length > 0 || v.quotes.length > 0;
  let differs = [];
  if (p.pure) {
    // A small figure of its own cell is not the minute of a clock or the tail of a code.
    const own = new Set(valuesOf(said).nums);
    for (const c of p.pure) { const n = cellNumber(c); if (n !== null && !big(n) && !own.has(n)) missing.nums.push(c); }
    const has = amountsOf(said), wrote = p.pure.filter((c) => cellNumber(c) !== null && big(cellNumber(c)));
    if (has.size && wrote.length && !wrote.some((c) => has.has(cellNumber(c)))) differs.push(...wrote);
    const codes = codesOf(said), named = p.pure.filter((c) => /^[A-Z]{1,6}-\d{2,}$/.test(c));
    for (const code of named) {
      const kin = codes.filter((c) => c.split('-')[0] === code.split('-')[0]);
      if (kin.length && !kin.includes(code) && !named.some((c) => kin.includes(c))) differs.push(code);
    }
  }
  return { missing, telling, differs };
}

// Adds to `entries` (claimLines' lines) what their own source line says of them. `since`: when the
// conversation began. `allowed` takes a full path.
export function sourceEntries({ text, entries, store, workspace, since = Infinity, allowed = () => true, statOf, deadline = Infinity }) {
  const open = entries.filter((entry) => entry.reason && !entry.check && !entry.hint && (entry.verdict === 'advisory' || entry.verdict === 'unmarked'));
  if (!open.length || !workspace) return;
  const lines = text.split('\n'), rows = new Map();
  for (const t of tablesOf(lines)) for (const r of t.rows) rows.set(r.i, cells(lines[t.start]));
  const written = new Set((store?.writes ?? []).map((w) => w.leaf));
  const find = finder(workspace, (rel) => {
    const path = join(workspace, rel), stat = allowedEvidenceName(relative(workspace, path)) && allowed(path) && !written.has(rel.split('/').pop()) ? statOf(path) : null;
    return Boolean(stat?.isFile()) && !(stat.birthtimeMs > since);
  });
  const wanted = new Map(), points = [];
  for (const entry of open) {
    const raw = lines[entry.line - 1] ?? '', head = rows.get(entry.line - 1);
    const p = pointer(raw, Boolean(head), head), rel = p && p.n > 0 ? find(p.name) : null;
    if (!rel) continue;
    points.push({ entry, p, rel });
    if (!wanted.has(rel)) wanted.set(rel, new Set());
    wanted.get(rel).add(p.n);
  }
  for (const [rel, numbers] of wanted) {
    if (Date.now() > deadline) return;
    const held = readLines(workspace, rel, numbers);
    for (const { entry, p } of points.filter((x) => x.rel === rel)) {
      const at = held.get(p.n);
      if (!at) continue;
      const { missing, telling, differs } = compare(p, at), name = rel.split('/').pop();
      if (differs.length) {
        // A record of a CSV may be counted without its heading line.
        if (/\.[ct]sv$/i.test(rel) && [p.n - 1, p.n + 1].some((n) => held.has(n) && !compare(p, held.get(n)).differs.length)) continue;
        Object.assign(entry, { unseenKind: 'differs', unseen: differs, reason: `원본 ${p.n}번째 줄과 다름(${name})` });
      } else if (telling && !missing.nums.length && !missing.names.length && !missing.quotes.length) {
        if (!missing.stamps.length) { entry.check = 'source'; delete entry.unseen; delete entry.unseenKind; }
        else { delete entry.unseenKind; Object.assign(entry, { unseen: missing.stamps, sourced: true, reason: `원본 ${p.n}번째 줄(${name})과 대조함, 날짜·시각은 못 맞춤` }); }
      }
    }
  }
}
