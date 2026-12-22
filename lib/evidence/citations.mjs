// The weaker citation forms a task may ask for (docs/evidence-markers.md §6): a file and its lines
// (`[source:file:line]`), and a section that quotes the query it reports on. What they can be held to
// is little, and little of it is certain.

import { sqlKey } from './commands.mjs';
import { categorical, wordIn } from './names.mjs';
import { canon, includes, lineValues, number, same, text } from './values.mjs';

const finding = (line, rule, block = false) => ({ line, kind: 'cited', rule, block });
export const UNKNOWN = /미확인|확인하지\s*못|확인\s*불가|확인되지\s*않|알\s*수\s*없|not verified|unverified|could not (?:verify|confirm|determine)|not confirmed|unable to (?:verify|confirm|determine)/iu;
const ABSENCE = /없(?:다|습니다|음|었|는|고|으며)|0\s?건|0\s?개|\b(?:no|none|not found|absent|zero)\b/iu;

export const SOURCE_CITE = /\[source:([^\]:\n]+):(\d+)(?:-(\d+))?\]/g;

// The latest read of the cited file, preferring one that holds the cited lines (a large file is
// read in parts).
function latestRead(store, cite, before) {
  const want = cite.file.trim().replaceAll('\\', '/');
  let hit = null, holding = null;
  for (const item of store.items) {
    if (item.tool !== 'read' || !(item.at < before)) continue;
    if (!(item.path === want || item.path.endsWith(`/${want}`) || item.path.split('/').pop() === want.split('/').pop())) continue;
    hit = item;
    const first = item.first ?? 1;
    if (cite.start >= first && cite.end <= first + item.text.split('\n').length - 1) holding = item;
  }
  return holding ?? hit;
}

// A tally: a list line that ends in its count (`- 자재팀: 3건`), followed by nothing but the lines
// it counted.
const TALLY = /[:：]\s*\**\s*(\d+)\s?(?:건|개|회|통|messages?|items?|hits?|matches|rows?|lines?)\s*\**\s*[.。]?\s*$/iu;

// A line that points at file lines. Only one disagreement is certain enough to send back: a
// tally whose count is not the number of lines it cites. Everything else a citation cannot carry
// (a word that is not in the cited lines, a file that was not read whole) is a note.
export function citedLine(lineNo, visible, cites, store, before) {
  const note = (rule) => [finding(lineNo, rule)];
  const texts = [], rows = [], tables = [];
  let single = true, whole = true;
  for (const cite of cites) {
    const item = latestRead(store, cite, before);
    if (!item) return note('citation-unread');
    if (item.grade !== 'primary' || store.standing(item, before) !== 'current') return note('citation-evidence');
    const all = item.text.split('\n');
    if (all.at(-1) === '') all.pop();
    const first = item.first ?? 1;
    if (cite.end > first + all.length - 1) return note('citation-range');
    const [table] = store.tablesOf(item);
    tables.push(table);
    for (let n = cite.start; n <= cite.end; n += 1) {
      texts.push(all[n - first] ?? '');
      const row = table?.rows.find((r) => r.n === n);
      if (row) rows.push(row);
    }
    if (cite.end !== cite.start) single = false;
    if (cite.start > 1 || first !== 1 || cite.end < all.length || item.partial || item.truncated) whole = false;
  }
  const { quotes, stamps, numbers } = lineValues(visible);
  const tally = TALLY.exec(visible.trimEnd());
  if (tally && single && numbers.length === 1 && Number(tally[1]) > 0) {
    return Number(tally[1]) === new Set(cites.map((c) => `${c.file}:${c.start}`)).size ? [] : [finding(lineNo, 'citation-count', true)];
  }
  const body = texts.join('\n');
  const stems = new Set(cites.map((c) => c.file.split('/').pop().replace(/\.[^.]+$/, '')));
  if (ABSENCE.test(visible) && !numbers.some((n) => n.counted && n.value > 0)) {
    // What is said to be missing is the quoted text that is not the file's own name.
    const sought = quotes.filter((q) => !stems.has(text(q)));
    if (sought.some((q) => includes(body, q))) return note('citation-present');
    return sought.length && whole ? [] : note('citation-undecidable');
  }
  const inRows = (token) => rows.some((r) => Object.values(r.fields).some((cell) => same(cell, token) || canon(cell).startsWith(`${canon(token)} `)));
  for (const q of quotes) if (!includes(body, q) && !stems.has(text(q)) && !inRows(q)) return note('citation-mismatch');
  for (const s of stamps) if (!inRows(s) && !canon(body).includes(canon(s)) && !body.includes(s)) return note('citation-mismatch');
  const bodyNumbers = lineValues(body.replace(/["'“”‘’「」『』`]/g, ' ')).numbers;
  for (const n of numbers) {
    if (n.counted) return note('citation-undecidable');
    if (!bodyNumbers.some((b) => b.value === n.value && (b.scaled ?? null) === (n.scaled ?? null) || b.scaled !== null && b.scaled === (n.scaled ?? n.value))) return note('citation-mismatch');
  }
  const mine = new Set(rows.flatMap((r) => Object.values(r.fields).map((v) => text(v))));
  for (const name of categorical(tables.filter(Boolean))) {
    if (mine.has(name) || stems.has(name)) continue;
    if (wordIn(visible, name)) return note('citation-mismatch');
  }
  return [];
}

// Queries of the conversation by their normalised text: the latest usable run of each, with the
// other results of the command that ran it. Only SQL binds a section: an ordinary command quoted
// in a report says nothing about the lines near it.
export function queryIndex(store, before) {
  const index = new Map();
  for (const item of store.items) {
    if (item.tool !== 'command' || !(item.at < before) || item.grade !== 'primary' || store.standing(item, before) !== 'current') continue;
    const tables = store.tablesOf(item);
    for (const table of tables) if (table.query?.sql) index.set(sqlKey(table.query.sql), [table, ...tables.filter((t) => t !== table)]);
    // A statement that printed nothing is still a statement that ran.
    for (const q of item.info.queries) if (q.kind === 'query' && !index.has(sqlKey(q.sql))) index.set(sqlKey(q.sql), [{ header: [], rows: [], narrow: q.narrow ?? [], typed: q.typed ?? [], query: q }, ...tables]);
  }
  return index;
}

export const cellText = (cell) => cell.replace(/\*\*|__|`/g, '').trim();

export function boundSection(lines, tables, request) {
  const out = [];
  // Besides the result's cells: what the query itself was asked with, and what the user asked.
  const asked = lineValues(`${tables.map((t) => t.query?.sql ?? '').join(' ')} ${request}`.replace(/['"`]/g, ' '));
  const everything = [...tables.flatMap((t) => t.rows.flatMap((r) => Object.values(r.fields))), ...asked.numbers.map((n) => n.text), ...asked.stamps];
  const known = (token) => everything.some((cell) => same(cell, token));
  for (const { i, raw, kind } of lines) {
    if (kind !== 'text' || UNKNOWN.test(raw)) continue;
    if (/^\s*\|/.test(raw)) {
      if (/^\s*\|[\s:|-]+\|\s*$/.test(raw)) continue;
      const cellsOf = raw.trim().replace(/^\||\|$/g, '').split('|').map(cellText);
      const checkable = cellsOf.filter((c) => c && (number(c) !== null || known(c)));
      if (!checkable.length || !cellsOf.some((c) => number(c) !== null || /\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}/.test(c))) continue;
      const row = tables.some((t) => t.rows.some((r) => checkable.every((c) => Object.values(r.fields).some((cell) => same(cell, c)))));
      if (!row) out.push(finding(i + 1, 'result-mismatch'));
      continue;
    }
    const { stamps, numbers } = lineValues(raw.replace(/\*\*|__/g, ''));
    const counts = new Set(tables.map((t) => t.rows.length));
    const bad = stamps.some((s) => !known(s) && !everything.some((cell) => canon(cell).includes(canon(s))))
      || numbers.some((n) => !known(n.text) && !(n.scaled !== null && known(String(n.scaled))) && !counts.has(n.value));
    if (bad) out.push(finding(i + 1, 'result-mismatch'));
  }
  return out;
}
