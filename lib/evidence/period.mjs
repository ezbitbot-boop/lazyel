// A count over the whole table when the request gave a period. The marker beside such a figure is
// right, the query is what left the period out, so nothing that recomputes the figure can see it.
// Where the request states one period, a query of the conversation chose its rows with a WHERE that
// says nothing of time, and the report cites its output, the same rows are read from the database
// and those outside the period are counted. A person is told. Stop asks once about a row of the report that
// comes out another way without them (outsideJob, outsideRun).
//
// The database is only opened when that cannot change it: a plain file of the workspace, not in WAL
// mode, no journal beside it. Without node:sqlite (Node 22.13 or later) nothing is said.

import { closeSync, existsSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { allowedEvidenceName } from '../guards/csv-parity.mjs';
import { maskSql, stripSqlComments } from './commands.mjs';
import { STAMP, canon, zonedInstant } from './values.mjs';

const MB = 1024 * 1024, DB_MAX = 64 * MB, ROWS_MAX = 200000, SHOWN = 3;
const KST = 9 * 60 * 60 * 1000, DAY = 24 * 60 * 60 * 1000;
const PERIOD = new RegExp(`(${STAMP.source})\\s*(?:\\([^)\\n]{0,12}\\)\\s*)?(?:이상|이후|부터|[~～–—-]|to\\b|until\\b)[\\s,부터까지~]*(${STAMP.source}|\\d{1,2}월\\s*\\d{1,2}일)\\s*(미만|이전|전까지|전(?!\\p{L})|이하|까지)?`, 'giu');

// The days or minutes a stamp may stand for on the clocks named beside it: `[first instant, …]`.
function instants(stamp, zone) {
  const zoned = zonedInstant(stamp);
  if (zoned !== null) return [zoned];
  const key = canon(stamp).trim();
  const wall = zonedInstant(`${key.includes(':') ? key.replace(' ', 'T').replace(/T(\d):/, 'T0$1:') : `${key.slice(0, 10)}T00:00`}Z`);
  if (wall === null) return [];
  return zone === 'utc' ? [wall] : zone === 'kst' ? [wall - KST] : [wall, wall - KST];
}
const zoneNear = (text) => (/한국\s*(?:시각|시간|표준시)|\bKST\b/i.test(text) ? 'kst' : /\bUTC\b|\bGMT\b|협정\s*세계시/i.test(text) ? 'utc' : null);

// The one period a request states, or null: none, or several that differ.
export function requestPeriod(text) {
  const found = new Map();
  for (const m of String(text).matchAll(PERIOD)) {
    const [first, , word] = [m[1], m[2], m[3]];
    // `2034년 12월 20일부터 1월 7일까지`: the year is the first day's, or the one after.
    let last = m[2];
    if (/^\d{1,2}월/.test(last)) {
      const [year, month] = canon(first).split('-').map(Number), [to] = last.match(/\d+/);
      last = `${year + (Number(to) < month ? 1 : 0)}년 ${last}`;
    }
    const zone = zoneNear(text.slice(Math.max(0, m.index - 24), m.index + m[0].length + 8));
    const from = instants(first, zone), to = instants(last, zone);
    if (!from.length || !to.length) continue;
    const dayOnly = !/:/.test(canon(last));
    // `3월 7일까지` takes the whole day in, `23:59까지` the whole minute.
    const past = /미만|이전|^전/u.test(word ?? '') ? 0 : dayOnly ? DAY : 60 * 1000;
    const end = to.map((ms) => ms + past);
    if (end[0] > from[0]) found.set(`${from}|${end}`, { from, to: end });
  }
  return found.size === 1 ? [...found.values()][0] : null;
}

// What a conversation was asked: its request, and the files it read that the request names. And the period of that.
export const askedPeriod = (store) => requestPeriod(askedText(store));
export function askedText(store) {
  const asked = store.items.filter((item) => item.tool === 'read' && item.text && store.request.includes(item.path.split('/').pop())).map((item) => item.text);
  return [store.request, ...asked].join('\n');
}

const WORDS = 'on|using|left|right|full|inner|outer|cross|natural|join|where|group|order|having|limit|window|as|not|indexed';
const RELATION = new RegExp(`(?:\\bfrom|\\bjoin|,)\\s*("[^"]+"|[\\w$가-힣]+)(?:\\s+(?:as\\s+)?(?!(?:${WORDS})\\b)("[^"]+"|[\\w$가-힣]+))?`, 'giu');
const DATED = /\d{4}[-./년]\s?\d{1,2}|\b(?:strftime|julianday|unixepoch)\s*\(|'now'|\b\d{9,13}\b/i;
export const SAID = /기간\s*(?:외|밖|이전|이후|전(?!체)|무관|구분\s*없)|경계\s*포함|전\s?기간|(?:시작|마감)\s*(?:전|후)|out(?:side)?\s+(?:of\s+)?(?:the\s+)?(?:period|window)/iu;
export const quoted = (name) => `"${name.replace(/^"|"$/g, '').replaceAll('"', '""')}"`;

// The rows an aggregate counts, as `FROM … WHERE …`, or null when the query is not one plain SELECT that
// chose its rows without a word about time.
function chosen(sql) {
  const text = stripSqlComments(sql).replace(/;\s*$/, ''), plain = maskSql(text);
  if (!/^\s*select\b/i.test(plain) || (plain.match(/\bselect\b/gi) ?? []).length > 1 || /\bover\s*\(|\b(?:union|intersect|except)\b/i.test(plain) || DATED.test(text)) return null;
  const from = plain.search(/\bfrom\b/i), where = plain.search(/\bwhere\b/i);
  if (from < 0 || where < from) return null;
  const rest = /\b(?:group\s+by|having|order\s+by|limit|window)\b/i.exec(plain.slice(where));
  const end = rest ? where + rest.index : text.length;
  return { list: text.slice(0, from), from: text.slice(from, where), where: text.slice(where + 5, end), relations: [...text.slice(from, where).matchAll(RELATION)].map((m) => ({ table: m[1], as: m[2] ?? m[1] })) };
}

export function plainDatabase(path, workspace) {
  const rel = path && workspace ? relative(workspace, path) : '';
  if (!allowedEvidenceName(rel)) return false;
  try {
    const st = lstatSync(path);
    if (!st.isFile() || st.nlink !== 1 || st.size > DB_MAX || st.size < 100 || realpathSync.native(path) !== join(realpathSync.native(workspace), rel)) return false;
    if (['-wal', '-journal', '-shm'].some((tail) => existsSync(path + tail))) return false;
    const head = Buffer.alloc(20), fd = openSync(path, 'r');
    try { readSync(fd, head, 0, 20, 0); } finally { closeSync(fd); }
    return head.toString('latin1', 0, 16) === 'SQLite format 3\0' && head[18] === 1 && head[19] === 1;
  } catch { return false; }
}

let sqlite;
export function database(path) {
  if (sqlite === undefined) {
    // Loading it prints a warning that it is experimental, which is nobody's concern here.
    const warn = process.emitWarning;
    process.emitWarning = () => {};
    try { sqlite = process.getBuiltinModule?.('node:sqlite') ?? null; } catch { sqlite = null; } finally { process.emitWarning = warn; }
  }
  return sqlite ? new sqlite.DatabaseSync(path, { readOnly: true }) : null;
}

// Every table of a database, its rows as arrays in the order of `columns` (none where it has more than `most`), or
// null where it is not opened or not read.
export function databaseTables(path, workspace, most = ROWS_MAX) {
  if (!plainDatabase(path, workspace)) return null;
  let db;
  try {
    db = database(path);
    if (!db) return null;
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
    return names.map((table) => {
      const columns = db.prepare(`PRAGMA table_info(${quoted(table)})`).all().map((c) => c.name), size = db.prepare(`SELECT count(*) AS n FROM ${quoted(table)}`).get().n;
      if (size > most) return { table, size, columns, rows: null };
      const query = db.prepare(`SELECT * FROM ${quoted(table)}`);
      let rows;
      // Node 22 has no arrays of its own.
      if (query.setReturnArrays) { query.setReturnArrays(true); rows = query.all(); } else rows = query.all().map((r) => columns.map((c) => r[c]));
      return { table, size, columns, rows };
    });
  } catch { return null; } finally { db?.close(); }
}

// `[{ id, column, count, lines }]`: the outputs `text` cites that count rows outside the period.
export function outsidePeriod(text, store, { workspace, deadline = Infinity, allowed = () => true }) {
  const period = askedPeriod(store);
  if (!period) return [];
  const lines = text.split('\n'), out = [];
  for (const item of store.items) {
    if (Date.now() > deadline || out.length >= SHOWN) break;
    if (item.tool !== 'command' || item.grade !== 'primary' || !item.info.queries.length || store.standing(item) !== 'current') continue;
    // A line that says itself that it goes past the period is no surprise to its reader.
    const cites = new RegExp(`(?<![A-Za-z0-9])${item.id}(?!\\d)(?:\\.(\\d+))?`, 'g');
    const cited = [], parts = new Set();
    for (const [i, line] of lines.entries()) {
      const at = SAID.test(line) ? [] : [...line.matchAll(cites)];
      if (at.length) cited.push(i + 1);
      for (const m of at) parts.add(m[1] ? Number(m[1]) - 1 : null);
    }
    const path = item.operands.find((p) => !/\.(?:sql|txt|csv)$/i.test(p));
    if (!cited.length || !allowed(path ?? '') || !plainDatabase(path, workspace)) continue;
    // `E20.1`: only the first of the queries, where each printed one table.
    const one = !parts.has(null) && store.tablesOf(item).length === item.info.queries.length;
    const found = item.info.queries.filter((_, k) => !one || parts.has(k)).map((query) => chosen(query.sql)).filter(Boolean);
    if (!found.length) continue;
    let db;
    try {
      db = database(path);
      if (!db) return out;
      const best = found.map((query) => counted(db, query, period)).filter((r) => r?.count).sort((a, b) => b.count - a.count)[0];
      if (best) out.push({ id: item.id, ...best, lines: cited });
    } catch { /* a query this reads wrong is not reported */ } finally { db?.close(); }
  }
  return out;
}

// A stamp outside the period on every clock the value and the period could be read on. `name`: its column.
export function outsideOf(period, name) {
  const zone = /utc|gmt/i.test(name) ? 'utc' : /kst/i.test(name) ? 'kst' : null;
  return (v) => {
    const at = typeof v === 'string' ? instants(v, zone) : [];
    return at.length > 0 && at.every((ms) => period.from.every((x, k) => ms < x || ms >= period.to[k]));
  };
}
// The columns of a table that hold times.
export function timesOf(db, table) {
  return db.prepare(`PRAGMA table_info(${quoted(table)})`).all().map((c) => c.name).filter((name) => {
    const value = db.prepare(`SELECT ${quoted(name)} AS v FROM ${quoted(table)} WHERE ${quoted(name)} IS NOT NULL LIMIT 1`).get()?.v;
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}\S*)?$/.test(value);
  });
}

function counted(db, { list, from, where, relations }, period) {
  // The one column of the tables that holds times. With two of them, which one the period is about
  // is not for this check to say.
  const times = [];
  for (const { table, as } of relations) times.push(...timesOf(db, table).map((name) => ({ table: table.replace(/"/g, ''), as, name })));
  if (times.length !== 1) return null;
  const [{ table, as, name }] = times;
  const named = new RegExp(`(?<![\\w$])"?${name.replace(/[^\p{L}\p{N}_]/gu, '.')}"?(?![\\w$])`, 'iu');
  // `MIN(sampled_utc), MAX(sampled_utc)` looks at how far the rows reach.
  if ([...list.matchAll(/\b(?:min|max)\s*\(\s*[\w$."]+\s*\)/gi)].some(([m]) => named.test(m))) return null;
  if (named.test(where) || !/\b(?:count|sum|total|avg|min|max|group_concat)\s*\(/i.test(maskSql(list))) return null;
  const outside = outsideOf(period, name);
  let count = 0;
  for (const { v } of db.prepare(`SELECT ${quoted(as)}.${quoted(name)} AS v ${from} WHERE (${where}) LIMIT ${ROWS_MAX}`).iterate()) if (outside(v)) count += 1;
  return { column: `${table}.${name}`, count };
}

// A figure of the report that changes when the rows outside the period are left out. The counts above are
// only read from one plain SELECT; here the query itself, joins, WITH and all, is run again over a view of the table
// it counts that holds only the rows inside the period.
// Said only of a table row of the report that writes the row's name and two or more of the figures that change, where
// neither it, the head of the table nor the text around it speaks of the period: `[{ line, id, column, name, was, now }]`.
const ROWS_SHOWN = 500;
const AROUND = new RegExp(`${SAID.source}|기간\\s*(?:경계|내|안)|\\b(?:in|with)in\\s+(?:the\\s+)?period`, 'iu');
// `기간 밖 기록은 제외했다` over a table is no word that it holds them.
const LEFT_OUT = /제외|빼|뺀|뺐|않|없|\b(?:exclud|without|not)/iu;
const AGGREGATE = /\b(?:count|sum|total|avg|min|max)\s*\(/i;
const rowOf = (raw, line) => {
  const cells = raw.replace(/\[(?:fact|verdict)[^\]]*\]/g, '').split(/(?<!\\)\|/).map((c) => c.replace(/[`*]/g, '').trim());
  return { line, cells, figures: cells.flatMap((c) => { const m = /^(-?\d[\d,]*(?:\.\d+)?)(?:\s?\p{L}{1,3})?$/u.exec(c); return m ? [Number(m[1].replaceAll(',', ''))] : []; }) };
};

// What there is to ask the database, or null: `{ period, rows, queries: [{ id, path, sql }] }`.
export function outsideJob(text, store, { allowed = () => true } = {}) {
  const period = askedPeriod(store);
  if (!period) return null;
  const lines = text.split('\n'), includes = (line) => SAID.test(line) && !LEFT_OUT.test(line);
  // The table rows that may be told of: what follows them, up to the next heading, does not speak of the period.
  const rows = lines.flatMap((line, i) => {
    if (!/^\s*\|/.test(line) || SAID.test(line)) return [];
    let end = i + 1, top = i;
    while (end < lines.length && /^\s*\|/.test(lines[end])) end += 1;
    while (top > 0 && /^\s*\|/.test(lines[top - 1])) top -= 1;
    // The head of the table, and what is said over it: up to its heading or the table before.
    if (includes(lines[top])) return [];
    for (let k = top - 1; k >= 0 && !/^\s*\|/.test(lines[k]); k -= 1) { if (includes(lines[k])) return []; if (/^#/.test(lines[k])) break; }
    const after = lines.slice(end), stop = after.findIndex((l) => /^#/.test(l));
    return (stop < 0 ? after : after.slice(0, stop)).some((l) => AROUND.test(l)) ? [] : [rowOf(line, i + 1)];
  });
  const queries = new Map();
  for (const item of rows.length ? store.items : []) {
    if (item.tool !== 'command' || item.grade !== 'primary' || !item.info.queries.length || store.standing(item) !== 'current') continue;
    const path = item.operands.find((p) => !/\.(?:sql|txt|csv)$/i.test(p));
    if (!path || !allowed(path)) continue;
    for (const query of item.info.queries) {
      const sql = stripSqlComments(query.sql);
      if (targetOf(sql) && !queries.has(`${path}\n${sql}`)) queries.set(`${path}\n${sql}`, { id: item.id, path, sql });
    }
  }
  return queries.size ? { period, rows, queries: [...queries.values()] } : null;
}

// Hands each finding to `tell` as it is made. Runs in a process of its own (lib/evidence/ask-database.mjs).
export function outsideRun({ period, rows, queries }, workspace, tell) {
  const told = new Set();
  for (const { id, path, sql } of queries) {
    if (!plainDatabase(path, workspace)) continue;
    let db;
    try {
      db = database(path);
      if (!db) return;
      for (const hit of changed(db, sql, period, rows)) if (!told.has(hit.line)) { told.add(hit.line); tell({ id, ...hit }); }
    } catch { /* a query this cannot run again is not reported */ } finally { db?.close(); }
  }
}

// The SELECTs of a query, each without those inside it.
function selects(plain) {
  const open = [], out = [];
  let depth = 0;
  const close = (end) => { while (open.length && open.at(-1).depth >= depth) { const s = open.pop(); out.push({ ...s, end }); } };
  for (const m of plain.matchAll(/[()]|\bselect\b|\b(?:union|intersect|except)\b|;/gi)) {
    if (m[0] === '(') depth += 1;
    else if (m[0] === ')') { close(m.index); depth -= 1; }
    else if (/^select$/i.test(m[0])) open.push({ start: m.index, depth });
    else close(m.index);
  }
  depth = 0;
  close(plain.length);
  return out.map((s) => {
    let body = plain.slice(s.start, s.end);
    for (const o of out) if (o.start > s.start && o.end <= s.end) body = body.slice(0, o.start - s.start) + ' '.repeat(o.end - o.start) + body.slice(o.end - s.start);
    return body;
  });
}

const CLAUSE_END = /\b(?:group\s+by|having|order\s+by|limit|window)\b/i;
// The one SELECT that counts or adds up: `{ relations, args, tied }`, `args` what its aggregates are given and `tied` its
// joins and conditions. Null where there are several, or one that picks its values apart (DISTINCT, OVER).
function targetOf(sql) {
  const plain = maskSql(sql);
  // Without a WHERE it is the size of a table.
  if (!/^\s*(?:select|with)\b/i.test(plain) || !/\bwhere\b/i.test(plain) || /\brecursive\b/i.test(plain)) return null;
  const bodies = selects(plain).filter((body) => AGGREGATE.test(body));
  if (bodies.length !== 1) return null;
  const [body] = bodies, from = body.search(/\bfrom\b/i);
  if (from < 0) return null;
  const rest = body.slice(from), end = CLAUSE_END.exec(rest)?.index ?? rest.length, tied = rest.slice(0, end), args = [];
  for (const m of body.matchAll(new RegExp(AGGREGATE.source, 'gi'))) {
    let depth = 1, k = m.index + m[0].length;
    const start = k;
    for (; k < body.length && depth; k += 1) depth += body[k] === '(' ? 1 : body[k] === ')' ? -1 : 0;
    if (/^\s*(?:filter\b|over\b)/i.test(body.slice(k))) return null;
    args.push(body.slice(start, k - 1));
  }
  if (args.some((arg) => /\bdistinct\b/i.test(arg)) || /["`\[]/.test(tied + args.join(' '))) return null;
  const where = tied.search(/\bwhere\b/i);
  return { args, tied, relations: [...(where < 0 ? tied : tied.slice(0, where)).matchAll(RELATION)].map((m) => ({ table: m[1].toLowerCase(), as: (m[2] ?? m[1]).toLowerCase() })) };
}

// The table whose rows the aggregates count or add up and that says when each happened, or null where that is not
// certain. A date of a table joined to it (when a customer signed up) is no date of what is counted, and neither is one of
// a table whose rows others point to: those are things, not events.
function eventsOf(db, sql) {
  const found = targetOf(sql);
  if (!found) return null;
  const { args, tied, relations } = found, tables = new Map();
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) tables.set(name.toLowerCase(), { name, columns: db.prepare(`PRAGMA table_info(${quoted(name)})`).all().map((c) => c.name.toLowerCase()) });
  const byAlias = new Map(relations.map((r) => [r.as, r.table])), owners = new Set();
  for (const arg of args) {
    for (const [, as, column] of arg.toLowerCase().matchAll(/(?:([\p{L}_][\p{L}\p{N}_$]*)\s*\.\s*)?([\p{L}_][\p{L}\p{N}_$]*)(?![\p{L}\p{N}_$]|\s*[(.])/gu)) {
      if (as) { if (!byAlias.has(as)) return null; owners.add(as); continue; }
      const own = relations.filter((r) => tables.get(r.table)?.columns.includes(column));
      if (own.length > 1) return null;
      if (own.length) owners.add(own[0].as);
      // A column of a WITH table, whose rows are not looked into.
      else if (relations.some((r) => !tables.has(r.table)) && !/^(?:case|when|then|else|end|is|not|null|and|or|in|like|between|as|integer|real|text)$/.test(column)) return null;
    }
  }
  if (!owners.size && relations.length === 1) owners.add(relations[0].as);
  if (owners.size !== 1) return null;
  const [as] = owners, table = tables.get(byAlias.get(as));
  if (!table || relations.filter((r) => r.table === byAlias.get(as)).length > 1) return null;
  const repeats = (column) => Boolean(db.prepare(`SELECT 1 FROM ${quoted(table.name)} WHERE ${quoted(column)} IS NOT NULL GROUP BY ${quoted(column)} HAVING count(*) > 1 LIMIT 1`).get());
  if (relations.length > 1) {
    const keys = [];
    for (const [, a, x, b, y] of tied.toLowerCase().matchAll(/([\p{L}_][\p{L}\p{N}_$]*)\.([\p{L}\p{N}_$]+)\s*={1,2}\s*([\p{L}_][\p{L}\p{N}_$]*)\.([\p{L}\p{N}_$]+)/gu)) { if (a === as && b !== as) keys.push(x); else if (b === as && a !== as) keys.push(y); }
    for (const [, list] of tied.toLowerCase().matchAll(/\busing\s*\(([^)]*)\)/g)) keys.push(...list.split(',').map((c) => c.trim()).filter((c) => table.columns.includes(c)));
    if (!keys.length || keys.some((c) => !table.columns.includes(c) || !repeats(c))) return null;
  }
  // Another table of the same SELECT is held to a time: that is what the query took the period to be about.
  const conditions = tied.replace(RELATION, ' ');
  if ([...new Set(relations.map((r) => r.table))].some((t) => tables.has(t) && timesOf(db, tables.get(t).name).some((c) => word(c).test(conditions)))) return null;
  // `orders.user_id` or a declared key points at `users`.
  // An amount may happen to be another in every row.
  const keyed = (c) => /(?:id|key|no|code)$/.test(c) || typeof db.prepare(`SELECT ${quoted(c)} AS v FROM ${quoted(table.name)} WHERE ${quoted(c)} IS NOT NULL LIMIT 1`).get()?.v === 'string';
  const single = table.name.toLowerCase().replace(/ies$/, 'y').replace(/s$/, '');
  for (const [key, other] of tables) {
    if (other === table) continue;
    if (db.prepare(`PRAGMA foreign_key_list(${quoted(other.name)})`).all().some((f) => f.table.toLowerCase() === table.name.toLowerCase())) return null;
    if (key && other.columns.some((c) => (c === `${single}_id` || c === `${single}id` || c !== 'id' && table.columns.includes(c) && keyed(c) && !repeats(c)))) return null;
  }
  return table.name;
}

function changed(db, sql, period, lines) {
  const table = eventsOf(db, sql);
  if (!table) return [];
  const times = timesOf(db, table);
  if (times.length !== 1) return [];
  const [name] = times, outside = outsideOf(period, name);
  // A query that sets the column against a time of its own chose what it counts.
  if (new RegExp(`${word(name).source}[^,]{0,24}?(?:[<>=]|\\bbetween\\b)[^,]{0,16}\\d{4}`, 'iu').test(sql)) return [];
  const all = () => { const list = []; for (const row of db.prepare(sql).iterate()) if (list.push(row) > ROWS_SHOWN) return null; return list; };
  const told = written(all() ?? [], lines);
  if (!told.rows.length) return [];
  db.function('lazyel_inside', (v) => (outside(v) ? 0 : 1));
  db.exec(`CREATE TEMP VIEW ${quoted(table)} AS SELECT * FROM main.${quoted(table)} WHERE lazyel_inside(${quoted(name)})`);
  const inside = all();
  // The same rows in the same order, some figures of them others.
  if (inside?.length !== told.size) return [];
  return told.rows.flatMap(({ line, i, name: row, cells }) => {
    const hit = cells.filter(([k, was]) => inside[i][k] !== was);
    return hit.length > 1 && Object.values(inside[i]).includes(row) ? [{ line, column: `${table}.${name}`, name: row, was: hit.map(([, was]) => was), now: hit.map(([k]) => inside[i][k]) }] : [];
  });
}

const word = (name) => new RegExp(`(?<![\\w$])${name.replace(/[^\p{L}\p{N}_]/gu, '.')}(?![\\w$])`, 'iu');

// The rows of an output that a line of the report writes: by a name no other row has, and two figures or more (one
// can stand there for something else).
function written(output, lines) {
  const owner = new Map();
  for (const [i, row] of output.entries()) for (const v of Object.values(row)) if (typeof v === 'string' && /\p{L}/u.test(v)) owner.set(v, owner.has(v) && owner.get(v) !== i ? null : i);
  const rows = lines.flatMap(({ line, cells, figures }) => {
    const name = cells.find((c) => Number.isInteger(owner.get(c)));
    if (name === undefined) return [];
    const i = owner.get(name), own = Object.entries(output[i]).filter(([, v]) => typeof v === 'number' && figures.includes(v));
    return own.length > 1 ? [{ line, i, name, cells: own }] : [];
  });
  return { rows, size: output.length };
}
