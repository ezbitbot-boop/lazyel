// The files a report was written from, as tables to work its figures out again with (rework.mjs): CSV, TSV, JSON,
// chat exports and SQLite below the workspace. Read-only; each file is held in columns, a column read when asked for.

import { readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { readEvidenceFile } from '../guards/csv-parity.mjs';
import { databaseTables } from './period.mjs';
import { clean, fileTable } from './records.mjs';
import { canon, koNumber, number, zonedInstant } from './values.mjs';

const FILE_MAX = 32 * 1024 * 1024, ENTRIES_MAX = 4000, ROWS_MAX = 60000, COLUMNS_MAX = 40, PARTED_MAX = 20000;
const TEXT = /\.(?:txt|csv|tsv|jsonl|json|log)$/i, DATABASE = /\.(?:db|sqlite3?)$/i;
const TIMED = /time|date|stamp|utc|kst|epoch|(?:^|_)(?:at|ts)$|시각|일시|날짜|시간/iu;
const SENDER = /^(?:sender|from|author|name|nick(?:name)?|user(?:_?name)?|speaker|발신자?|보낸\s*(?:이|사람)|작성자|이름|닉네임|말한\s*이)$/iu;
const HOUR = 3600000, KST = 9 * HOUR;
export const CODE = /(?<![\p{L}\p{N}_-])(?:[A-Za-z]{1,8}[-_]\d{2,}|[A-Za-z]{1,4}\d{4,})(?![\p{N}_-]*[A-Za-z\d])/gu;
const AMOUNT = /(?<![\d,.])(?:(?:\d[\d,.]*\s*(?:[십백천]?[억만]|천)\s*)+(?:\d[\d,]*)?\s*원?|\d{1,3}(?:,\d{3})+(?![\d,])(?:\s*원)?|\d{4,}(?=\s?원))/gu;
export const amounts = (text) => [...new Set([...text.matchAll(AMOUNT)].map(([m]) => Math.abs(koNumber(m.trim()) ?? Number(m.replace(/[^\d.]/g, '')))).filter((n) => n >= 1000))];
const ISO = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d)(?:\.0+)?)?(Z?)$/;
const wall = (ms) => new Date(ms + KST).toISOString();

// When a cell says something was. A clock without a zone is Korean unless its column says UTC; so is a day.
function instant(value, name) {
  if (typeof value === 'number' || /^\d{10}(?:\d{3})?$/.test(value)) {
    const n = Number(value);
    return !TIMED.test(name) ? null : n > 9e8 && n < 4e9 ? n * 1000 : n > 9e11 && n < 4e12 ? n : null;
  }
  const s = String(value).trim(), utc = /utc|gmt/i.test(name), iso = ISO.exec(s);
  if (iso && iso[2] < 13 && iso[3] < 32 && iso[4] < 24) return Date.UTC(iso[1], iso[2] - 1, iso[3], iso[4], iso[5], iso[6] ?? 0) - (iso[7] || utc ? 0 : KST);
  if (s.length < 10 || s.length > 40 || !/^\d{4}[-./]/.test(s)) return null;
  const zoned = zonedInstant(s);
  if (zoned !== null) return zoned;
  const key = canon(s), day = /^\d{4}-\d\d-\d\d$/.test(key);
  const ms = day || /^\d{4}-\d\d-\d\d \d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(key) ? zonedInstant(`${day ? `${key}T00:00` : key.replace(' ', 'T')}Z`) : null;
  return ms === null ? null : utc ? ms : ms - KST;
}

const blank = (v) => v === null || v === undefined || v === '';
class Column {
  constructor(name, size, read) { Object.assign(this, { name, size, read }); }
  get raw() { return this.cells ??= this.read(); }
  // One cell; of a column made from another only that one is worked out.
  cell(i) { return this.pick && !this.cells ? this.pick(i) : this.raw[i]; }
  // Told from up to 60 cells spread over the column.
  get kind() {
    if (this.known) return this.known;
    if (this.part) return this.known = 'text';
    if (this.base) return this.known = this.base.kind;
    const some = [], step = Math.max(1, Math.floor(this.size / 60));
    for (let i = 0; i < this.size; i += step) if (!blank(this.raw[i])) some.push(this.raw[i]);
    for (let i = 0; !some.length && i < this.size; i++) if (!blank(this.raw[i])) some.push(this.raw[i]);
    const all = (parse) => some.length > 0 && some.every((v) => parse(v) !== null);
    return this.known = !some.length ? 'empty' : all((v) => instant(v, this.name)) ? 'time' : all(number) ? 'number' : 'text';
  }
  // The value of row `i`: a figure, an instant or the words; null where the cell says nothing.
  at(i) {
    const v = this.cell(i);
    if (blank(v)) return null;
    if (this.kind === 'text') return String(v).trim();
    if (this.kind === 'number') return typeof v === 'number' ? v : number(v);
    // An instant is asked for again and again: kept by its row.
    this.instants ??= new Float64Array(this.size).fill(Infinity);
    if (this.instants[i] === Infinity) this.instants[i] = instant(v, this.name) ?? NaN;
    return Number.isNaN(this.instants[i]) ? null : this.instants[i];
  }
  // A column taken from a smaller table says which names it has without a look at every row.
  has(key) { return (this.base ?? this).index.has(key); }
  // The row of each value, or null where one stands in two rows or in none.
  get rowOf() {
    if (this.sole !== undefined) return this.sole;
    const at = new Map();
    for (let i = 0; i < this.size; i++) { if (blank(this.raw[i]) || at.has(this.raw[i])) return this.sole = null; at.set(this.raw[i], i); }
    return this.sole = at;
  }
  // The rows of some of its names, without a word made for every row.
  rowsFor(keys) {
    if (this.rows || !this.via) return keys.map((key) => (key === null ? [] : this.index.get(key) ?? []));
    const out = keys.map(() => []), which = new Map(keys.map((key, k) => [key, k])), mine = new Map();
    for (const [v, row] of this.dim.rowOf) { const name = this.dim.of.cell(row), k = blank(name) ? undefined : which.get(String(name).trim()); if (k !== undefined) mine.set(v, k); }
    const { raw } = this.via;
    for (let i = 0; i < this.size; i++) { const k = mine.get(raw[i]); if (k !== undefined) out[k].push(i); }
    return out;
  }
  // The rows of each value, as it is written.
  get index() {
    if (this.rows) return this.rows;
    this.rows = new Map();
    for (let i = 0; i < this.size; i++) {
      if (blank(this.raw[i])) continue;
      const key = String(this.raw[i]).trim(), at = this.rows.get(key);
      if (at) at.push(i); else this.rows.set(key, [i]);
    }
    return this.rows;
  }
}

export class Table {
  constructor(name, size, columns, extra = {}) { Object.assign(this, { name, size, ...extra, columns: new Map() }); for (const [key, read] of columns) this.add(key, read); }
  add(name, read, extra) { if (!this.columns.has(name)) this.columns.set(name, Object.assign(new Column(name, this.size, read), extra)); }
  get times() { return this.when ??= [...this.columns.values()].filter((c) => !c.part && c.kind === 'time'); }
}
const ofRows = (name, rows, header, extra) => new Table(name, rows.length, header.map((h) => [h, () => rows.map((r) => r.fields[h])]), extra);

// The messages of a chat: who, when, and the one code and the one amount the words name.
function chatTable(rel, rows, header, words) {
  const who = header.find((h) => SENDER.test(h.trim())), said = rows.map((r) => String(r.fields[words] ?? ''));
  const timed = header.filter((h) => h !== words && rows.slice(0, 20).some((r) => !blank(r.fields[h]) && instant(r.fields[h], h) !== null)), when = timed.find((h) => rows.slice(0, 20).some((r) => /\d:\d\d/.test(r.fields[h]))) ?? timed[0];
  const at = (row) => { const ms = when && !blank(row.fields[when]) ? instant(row.fields[when], when) : null; return ms === null ? null : wall(ms).slice(0, 19).replace('T', ' '); };
  const one = (list) => (list.length === 1 ? list[0] : null);
  return new Table(rel, rows.length, [['line', () => rows.map((r) => r.n)], ['place', () => rows.map((r) => `${rel.split('/').pop()}:${r.n}`)], ['sender', () => rows.map((r) => (who ? r.fields[who] : null))], ['at', () => rows.map(at)],
    ['tag', () => said.map((s) => /^\s*(\[[^\]]{1,30}\])/.exec(s)?.[1] ?? null)], ['word', () => said.map((s) => /^\s*(?:\[[^\]]{1,30}\]\s*)?(\p{L}+)/u.exec(s)?.[1] ?? null)],
    ['code', () => said.map((s) => one([...new Set(s.replace(/^\s*\[[^\]]*\]/, '').match(CODE) ?? [])]))], ['amount', () => said.map((s) => one(amounts(s)))]], { said });
}

// A table that names a thing by a key of another gets the names that one has for it: `device_id` 3 is of `3병동`.
function join2(tables) {
  const bare = (name) => name.toLowerCase().replace(/_?(?:id|no|key|code)$/, '').replace(/s$/, '');
  for (const S of tables) for (const from of [...S.columns.values()]) {
    if (from.part || from.via || from.kind === 'time' || from.kind === 'empty' || S.said) continue;
    for (const T of tables) for (const to of T === S || T.said ? [] : [...T.columns.values()]) {
      if (to.via || to.part || to.kind !== from.kind) continue;
      const named = from.name === to.name ? bare(from.name) : to.name.toLowerCase() === 'id' && bare(from.name) === bare(T.name.split(/의 |\//).pop());
      if (from.kind === 'number' && !named || T.size < 3) continue;
      // By the value as it stands: no word is made of a figure for each row. The key is there once for every row
      // of T, and every one S has is among them.
      const probe = from.raw.find((v) => !blank(v)), row = to.rowOf;
      if (!row || !row.has(probe) || from.raw.some((v) => !blank(v) && !row.has(v))) continue;
      for (const c of [...T.columns.values()]) {
        if (c === to || c.part || S.columns.size > COLUMNS_MAX || c.kind !== 'text') continue;
        const pick = (i) => { const v = from.raw[i]; return blank(v) ? null : c.cell(row.get(v)); };
        S.add(`${from.name}→${c.name}`, () => Array.from({ length: S.size }, (_, i) => pick(i)), { via: from, base: c.base ?? c, dim: { rowOf: row, of: c }, pick });
      }
    }
  }
}
// The month, the day and the hour of a time, for lists by them.
const PARTS = [['연도', 0, 4], ['월', 5, 7], ['일자', 0, 10], ['시', 11, 13]];
function parted(S) {
  for (const c of [...S.columns.values()]) if (!c.part && c.kind === 'time') for (const [part, a, b] of PARTS) {
    const pick = (i) => { const ms = c.at(i); return ms === null ? null : wall(ms).slice(a, b); };
    S.add(`${c.name}→${part}`, () => Array.from({ length: c.size }, (_, i) => pick(i)), { part, pick });
  }
}

// `usable` takes a path below the workspace: neither written by the conversation nor kept from it.
export function readMaterial(workspace, usable, deadline = Infinity) {
  const tables = [], texts = new Map(), stack = [''];
  let seen = 0, whole = true;
  const files = [];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = readdirSync(join(workspace, dir), { withFileTypes: true }); } catch { whole = false; continue; }
    for (const e of entries) {
      if ((seen += 1) > ENTRIES_MAX) return null;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      if (e.isDirectory()) stack.push(rel); else if (e.isFile() && (TEXT.test(rel) || DATABASE.test(rel))) files.push(rel);
    }
  }
  for (const rel of files.sort()) {
    if (Date.now() > deadline) return null;
    if (!usable(rel)) { whole = false; continue; }
    if (DATABASE.test(rel)) {
      const found = databaseTables(join(workspace, rel), workspace, ROWS_MAX);
      if (!found) { whole = false; continue; }
      for (const t of found) { if (!t.rows) { whole = false; continue; } tables.push(new Table(`${rel}의 ${t.table}`, t.size, t.columns.map((c, k) => [c, () => t.rows.map((r) => r[k])]))); }
      continue;
    }
    const file = readEvidenceFile(workspace, rel.split('/').join(sep), FILE_MAX, { utf16: true }), t = file.ok ? fileTable(rel, file.text) : null;
    if (!t || t.unsure) { whole = false; continue; }
    texts.set(rel, clean(file.text).normalize('NFC'));
    if (t.kind === 'lines' || !t.rows.length || t.rows.length > ROWS_MAX) continue;
    const width = (h) => t.rows.reduce((n, r) => n + String(r.fields[h] ?? '').length, 0), words = t.header.reduce((a, b) => (width(b) > width(a) ? b : a));
    // A name beside the words of each row, said by fewer than there are rows.
    const who = t.header.find((h) => h !== words && SENDER.test(h.trim())), speakers = who && new Set(t.rows.map((r) => r.fields[who])).size < t.rows.length / 2;
    const spoken = t.rows.filter((r) => /\p{L}+\s+\S/u.test(r.fields[words] ?? '')).length > t.rows.length / 2;
    tables.push(t.kind === 'chat' || spoken && speakers ? chatTable(rel, t.rows, t.header, words) : ofRows(rel, t.rows, t.header));
  }
  // The rooms of a chat are one list, each named by its file.
  const rooms = tables.filter((t) => t.said);
  if (rooms.length > 1) tables.splice(0, tables.length, ...tables.filter((t) => !t.said), new Table('대화', rooms.reduce((n, t) => n + t.size, 0), [...rooms[0].columns.keys()].map((h) => [h, () => rooms.flatMap((t) => t.columns.get(h).raw)]).concat([['file', () => rooms.flatMap((t) => Array(t.size).fill(t.name.split('/').pop()))]]), { said: rooms.flatMap((t) => t.said) }));
  join2(tables);
  join2(tables.filter((t) => ![...t.columns.values()].some((c) => c.via)));
  for (const t of tables) if (t.size <= PARTED_MAX) parted(t);
  return { tables, texts, whole };
}
