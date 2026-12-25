// `보류 1건만 존재`: a report line that names an entry of the database and says its records have one state
// only. The marker beside it can show the one record it names, never that there is no other, so the entry's
// records are read again (inside the period the request gave) and those of another state are counted.
//
// `entry`: a code in the line that one row of a table has. The same code may stand in several books: then the
// row is the one whose book the request names (`runs.label`), and without that nothing is said. Its records:
// the rows of another table that carry the row's own key under the same column name. A state: a value of a column
// that holds a few words and nothing else.

import { resolve } from 'node:path';
import { SAID, askedPeriod, askedText, database, outsideOf, plainDatabase, quoted, timesOf } from './period.mjs';

const ONLY = /(?:만\s*(?:존재|있)|뿐)(?![^.|]{0,16}(?:않|아니|아님|다는|라는|다고|라고|줄\s?(?:알|로)|는지|으면|하면|이면|해야|어야|던))/gu;
// The line tells of one time (`3월 5일에는`, `현재는`), of what is left over, or that something said is wrong.
const OF_A_TIME = /\d{1,2}월|\d{1,2}일(?!\p{L})|\d{4}[-./]\d{1,2}|(?<![\d.,])\d{1,2}[/.]\d{1,2}(?![\d.,]|\s?%)|\d{1,2}:\d{2}|현재|지금|당시|그때|시점|이후|이전|나머지|남은|그\s?밖|외에|틀렸|틀린|잘못|사실이\s?아니/u;
const CODE = /(?<![\p{L}\p{N}_-])[A-Za-z]{1,8}[-_]?\d[\w-]*/gu;
// A period said in words `requestPeriod` does not read: which records were meant is not known then.
const TIME_WORDS = /\d{4}\s?[-./년]|\d{1,2}\s?[월일](?!\p{L}{0,2}\d)|\d{1,2}\/\d{1,2}|분기|반기|기간|(?:지난|이번|다음|최근|작년|올해|금년|전년|내년|어제|오늘|당일|당월|전월|금월)|\d\s?(?:주|달|개월|년)|이전|이후|\b(?:Q[1-4]|quarters?|period|since|until|(?:last|this|past|next)\s+(?:\w+\s+)?(?:day|week|month|year)s?|yesterday|today|january|february|march|april|may|june|july|august|september|october|november|december|(?:jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.?\s?\d)\b/iu;
const STATES_MAX = 12, BOOKS_MAX = 50, RECORDS_MAX = 200, LINES_MAX = 40;

// `[{ line, said, codes, own, beside }]`: `said` is the phrase that ends in 만/뿐, `codes` the codes before it, nearest first,
// `own` the line and `beside` its neighbours.
// The words of the claim itself, from the entry's code to 만/뿐, or null where they may be about less than the entry:
// `LK-7의 재신청분(보류만 존재)`, `마지막 거래는 보류뿐`.
function clauseOf(before, code) {
  if (!code) return null;
  const cell = before.split('|').at(-1), at = cell.lastIndexOf(code);
  if (at < 0) {
    // Another cell of the row may say which records are meant, unless this one speaks of the ledger or the period.
    return before.includes('|') ? ledgerPart(cell) : null;
  }
  // `Pier.txt에는 LK-7이 보류만 있다`: what another record says.
  const lead = cell.slice(0, at);
  if (ELSEWHERE.test(lead) || lead.split(/[:;]|[.,]\s/).at(-1).replace(/^\s*(?:[-*+>]|\d+[.)])\s*/, '').trim()) return null;
  const rest = cell.slice(at + code.length), cut = Math.max(rest.lastIndexOf('('), rest.lastIndexOf(':'));
  if (cut < 0) return rest;
  // `LK-7(보류만 …`, `LK-7: 보류만 …`; `LK-7: 500원을 신고했으나 기간 내 원장은 보류만 …`.
  if (rest.slice(0, cut).trim()) return null;
  const said = rest.slice(cut + 1);
  return ledgerPart(said) ?? said;
}
// The last part of a text, where it speaks of the ledger or of the period.
function ledgerPart(text) {
  const said = text.split(/[(;:]|[.,]\s|(?:나|지만|는데)\s/).at(-1);
  return /기간\s?내|원장/.test(said) ? said : null;
}
const ELSEWHERE = /\.\p{L}{2,5}(?!\p{L}{3})|대화|채팅|신고|회신|문서|사진|화면|메모|영수증|기준/u;
// What may stand before the state beside the names of kinds and states.
const PLAIN = /^(?:\s|[·/,]|(?:은|는|이|가|의|에|에는|상)(?=\s|$)|기간\s?내|원장|거래|기록|이력|내역|상태|전체)*$/u;
const bare = (raw) => raw.replace(/\[(?:fact|verdict)[^\]]*\]/g, '').replace(/[`*]/g, '');
function claims(text) {
  const out = [];
  const lines = text.split('\n');
  for (const [i, raw] of lines.entries()) {
    if (!/만\s*[존있]|뿐/.test(raw) || SAID.test(raw)) continue;
    const line = bare(raw);
    if (OF_A_TIME.test(line)) continue;
    for (const m of line.matchAll(ONLY)) {
      const before = line.slice(0, m.index), codes = [...before.matchAll(CODE)].map(([code]) => code).reverse();
      // `실패(VX-1) 및 보류(VX-2)만`: what stands in brackets says which, not what.
      const said = clauseOf(before.replace(/\([^()]*\)/g, ' '), codes[0]);
      if (said) out.push({ line: i + 1, codes, said, own: line, beside: [lines[i - 1], lines[i + 1]].filter(Boolean).map(bare) });
    }
  }
  return out.slice(0, LINES_MAX);
}

// What there is to ask the databases, or null: `{ lines, paths, asked, period }`.
export function onlyJob(text, store, { workspace, allowed = () => true }) {
  const lines = claims(text);
  if (!lines.length) return null;
  const asked = askedText(store), period = askedPeriod(store);
  if (!period && TIME_WORDS.test(asked)) return null;
  // Every database a command of the conversation names, a script's too.
  const paths = [...new Set(store.items.filter((item) => item.tool === 'command').flatMap((item) => [...item.command.matchAll(/[\p{L}\p{N}_./~-]+\.(?:db3?|sqlite3?)(?![\p{L}\p{N}])/giu)].map(([p]) => resolve(item.cwd || workspace, p))))].filter(allowed);
  return paths.length ? { lines, paths, asked, period } : null;
}

// Hands `{ line, code, table, state, others: [[state, count]] }` to `tell` as each is found. Runs in a process of its own
// (lib/evidence/ask-database.mjs).
export function onlyRun({ lines, paths, asked, period }, workspace, tell) {
  const told = new Set();
  for (const path of paths) {
    if (!plainDatabase(path, workspace)) continue;
    let db;
    try {
      db = database(path);
      if (!db) return;
      const book = shapeOf(db);
      for (const claim of lines) {
        const found = told.has(claim.line) ? null : otherStates(db, book, claim, asked, period);
        if (found) { told.add(claim.line); tell({ line: claim.line, ...found }); }
      }
    } catch { /* a database this reads wrong says nothing */ } finally { db?.close(); }
  }
}

function shapeOf(db) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map(({ name }) => ({
    name, columns: db.prepare(`PRAGMA table_info(${quoted(name)})`).all().map((c) => c.name),
  }));
  for (const table of tables) {
    table.states = table.columns.flatMap((column) => {
      const few = (from) => {
        const values = db.prepare(`SELECT DISTINCT ${quoted(column)} AS v FROM ${from} WHERE ${quoted(column)} IS NOT NULL LIMIT ${STATES_MAX + 1}`).all().map((r) => r.v);
        return values.length <= STATES_MAX && values.every((v) => typeof v === 'string' && /^\p{L}{2,}$/u.test(v)) && values;
      };
      // Most columns show in their first rows that they are not one of these.
      const values = few(`(SELECT ${quoted(column)} FROM ${quoted(table.name)} LIMIT 500)`) && few(quoted(table.name));
      return values && values.length > 1 ? [{ column, values }] : [];
    });
  }
  return tables;
}

const rowsOf = (db, table, column, value, most) => db.prepare(`SELECT * FROM ${quoted(table)} WHERE ${quoted(column)} = ? LIMIT ${most + 1}`).all(value);
// Whether no other row of the table has this value there.
const alone = (db, table, column, value) => rowsOf(db, table, column, value, 1).length === 1;

// The one row a code names, `{ table, row }`.
function entryOf(db, tables, records, code, asked) {
  // Only a table whose rows the records can point back to.
  for (const table of tables) {
    if (table === records || !table.columns.some((c) => records.columns.includes(c))) continue;
    for (const column of table.columns) {
      let rows = rowsOf(db, table.name, column, code, BOOKS_MAX);
      if (!rows.length || rows.length > BOOKS_MAX) continue;
      for (const book of rows.length > 1 ? tables : []) {
        const link = book !== table && book.columns.find((c) => table.columns.includes(c));
        if (!link) continue;
        const named = db.prepare(`SELECT * FROM ${quoted(book.name)} LIMIT ${BOOKS_MAX + 1}`).all();
        if (named.length > BOOKS_MAX || new Set(named.map((row) => row[link])).size < named.length) continue;
        const keys = named.filter((row) => Object.values(row).some((v) => typeof v === 'string' && v.length > 3 && new RegExp(`(?<![\\w-])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(asked))).map((row) => row[link]);
        if (keys.length) rows = rows.filter((row) => keys.includes(row[link]));
      }
      if (rows.length === 1) return { table, row: rows[0] };
    }
  }
  return null;
}

function otherStates(db, tables, { codes, said, own: line, beside }, asked, period) {
  // The state said last, right before 만/뿐: `지급 예약만`, `보류 1건 2,490,000원만`. `확정 반환은 1건뿐` counts those and says nothing of others.
  const spoken = tables.flatMap((table) => table.states.flatMap(({ column, values }) => values.map((value) => ({ table, column, value, at: said.lastIndexOf(value) })))).filter((s) => s.at >= 0);
  const last = spoken.sort((a, b) => b.at - a.at || b.value.length - a.value.length)[0];
  if (!last || !/^\s*(?:상태|처리)?\s*(?:각\s*)?(?:\d+\s*(?:건|개|회|행))?\s*(?:[\d,]+\s*원)?\s*$/u.test(said.slice(last.at + last.value.length))) return null;
  const { table } = last, own = spoken.filter((s) => s.table === table);
  if (!PLAIN.test(own.reduce((text, s) => text.replaceAll(s.value, ''), said.slice(0, last.at)))) return null;
  const states = new Set(own.filter((s) => s.column === last.column).map((s) => s.value));
  // Only the code next to the claim: `LK-7의 T-2는 보류만` is about T-2.
  const [code] = codes, entry = entryOf(db, tables, table, code, asked);
  if (!entry) return null;
  const link = entry.table.columns.find((c) => table.columns.includes(c) && alone(db, entry.table.name, c, entry.row[c]));
  if (!link) return null;
  let rows = rowsOf(db, table.name, link, entry.row[link], RECORDS_MAX);
  if (rows.length > RECORDS_MAX) return null;
  const times = period ? timesOf(db, table.name) : [];
  if (period && times.length !== 1) return null;
  if (period) { const outside = outsideOf(period, times[0]); rows = rows.filter((row) => !outside(row[times[0]])); }
  // `지급 예약만`: among the payments. Where the kind is not said, the kinds that have the state.
  for (const { column } of table.states) {
    if (column === last.column) continue;
    const kinds = own.filter((s) => s.column === column).map((s) => s.value), has = rows.filter((row) => states.has(row[last.column])).map((row) => row[column]);
    rows = rows.filter((row) => (kinds.length ? kinds : has).includes(row[column]));
  }
  // A state that is said and not there is for the marker to show.
  if (!rows.some((row) => states.has(row[last.column]))) return null;
  const others = new Map();
  for (const row of rows) { const state = row[last.column]; if (typeof state === 'string' && !states.has(state)) others.set(state, (others.get(state) ?? 0) + 1); }
  // The line names the other state itself, or the one beside it does for the same entry.
  if ([...others.keys()].some((state) => line.includes(state) || beside.some((l) => l.includes(code) && l.includes(state)))) return null;
  return others.size ? { code, table: table.name, state: [...states].join('·'), others: [...others] } : null;
}
