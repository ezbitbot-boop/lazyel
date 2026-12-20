// A report checked against the evidence of its conversation (docs/evidence-markers.md §4-7).
// Markers are recomputed from the rows the conversation saw; the weaker citation forms a task
// may ask for (`[source:file:line]`, a quoted query) are checked for what they can carry; verdict
// lines are held to what the kind of evidence can show. No sentence is interpreted.

import { sqlKey } from './commands.mjs';
import { COUNT_UNIT, canon, includes, koNumber, lineValues, number, ordered, same, text } from './values.mjs';

const BLOCK = true;
const finding = (line, kind, rule, block = BLOCK) => ({ line, kind, rule, block });
const UNKNOWN = /미확인|확인하지\s*못|확인\s*불가|확인되지\s*않|알\s*수\s*없|not verified|unverified|could not (?:verify|confirm|determine)|not confirmed|unable to (?:verify|confirm|determine)/iu;
const ALL_WORDS = /전체|전부|모두|모든|(?<![가-힣])총(?=\s*\d|\s)|유일|전수|뿐(?:이|입|임|$|\s)|\b(?:all|every|entire|total|only)\b/iu;
const ABSENCE = /없(?:다|습니다|음|었|는|고|으며)|0\s?건|0\s?개|\b(?:no|none|not found|absent|zero)\b/iu;

// --- markers ---------------------------------------------------------------------------------

// `[fact a=b c="d e"]` → { type, fields: Map<name, string[]>, start, end } or { error }.
export function markersIn(line) {
  const out = [];
  const re = /\[(fact-table|fact|verdict)(?=[\s\]])/g;
  for (let m; (m = re.exec(line));) {
    let i = m.index + m[0].length;
    const fields = new Map();
    let error = null;
    for (;;) {
      while (line[i] === ' ' || line[i] === '\t') i += 1;
      if (line[i] === ']') { i += 1; break; }
      const name = /^[A-Za-z][\w-]*/.exec(line.slice(i))?.[0];
      if (!name || line[i + name.length] !== '=') { error = 'syntax'; break; }
      i += name.length + 1;
      let value = '';
      if (line[i] === '"') {
        let j = i + 1;
        for (; j < line.length && line[j] !== '"'; j += 1) { if (line[j] === '\\' && j + 1 < line.length) j += 1; value += line[j]; }
        if (j >= line.length) { error = 'syntax'; break; }
        i = j + 1;
      } else {
        const bare = /^[^\s\]]+/.exec(line.slice(i))?.[0] ?? '';
        if (!bare) { error = 'syntax'; break; }
        value = bare;
        i += bare.length;
      }
      if (!fields.has(name)) fields.set(name, []);
      fields.get(name).push(value);
    }
    out.push({ type: m[1], fields, start: m.index, end: error ? line.length : i, error });
    re.lastIndex = Math.max(re.lastIndex, i);
  }
  return out;
}

const one = (marker, name) => marker.fields.get(name)?.[0];
const CONDITION = /^(.+?)(>=|<=|!=|=|~|>|<)(.*)$/su;
const OPS = new Set(['get', 'count', 'sum', 'min', 'max', 'avg', 'distinct', 'first', 'last', 'rank', 'absence', 'group', 'join', 'ratio', 'diff', 'compare']);
const AGGREGATES = new Set(['count', 'sum', 'min', 'max', 'avg', 'distinct', 'first', 'last', 'rank', 'absence', 'group', 'join']);
const CANONICAL_NUMBER = /^-?\d+(?:\.\d+)?$/;

// Report lines that can hold a fact: not headings, fences, quotations.
function reportLines(report) {
  const lines = String(report).replace(/\r\n?/g, '\n').split('\n');
  const info = [];
  let fence = null, section = 0, block = null;
  for (const [i, raw] of lines.entries()) {
    const open = /^\s*(```+|~~~+)/.exec(raw);
    if (fence) {
      if (open && raw.trim().startsWith(fence)) { fence = null; block = null; info.push({ i, raw, kind: 'fence', section }); } else { block.body.push(raw); info.push({ i, raw, kind: 'code', section }); }
      continue;
    }
    if (open) { fence = open[1]; block = { section, line: i, body: [] }; info.push({ i, raw, kind: 'fence', section, block }); continue; }
    if (/^\s*#{1,6}\s/.test(raw)) { section += 1; info.push({ i, raw, kind: 'heading', section }); continue; }
    if (/^\s*>/.test(raw)) { info.push({ i, raw, kind: 'quote', section }); continue; }
    info.push({ i, raw, kind: raw.trim() ? 'text' : 'blank', section });
  }
  return info;
}

// --- evaluation ------------------------------------------------------------------------------

function condition(textual) {
  const m = CONDITION.exec(textual);
  return m ? { field: m[1].trim(), op: m[2], value: m[3].trim(), text: `${m[1].trim()}${m[2]}${m[3].trim()}` } : null;
}
const sameCondition = (a, b) => a.field.toLowerCase() === b.field.toLowerCase() && a.op === b.op && same(a.value, b.value);

function holds(row, c) {
  if (!(c.field in row.fields)) return null;
  const cell = row.fields[c.field];
  if (c.op === '=') return same(cell, c.value);
  if (c.op === '!=') return !same(cell, c.value);
  if (c.op === '~') return includes(cell, c.value);
  const pair = ordered([cell, c.value]);
  if (!pair) return null;
  const [a, b] = pair;
  return c.op === '>' ? a > b : c.op === '>=' ? a >= b : c.op === '<' ? a < b : a <= b;
}

class Verdict extends Error {
  constructor(kind, rule, block = BLOCK) { super(rule); this.kind = kind; this.rule = rule; this.block = block; }
}
const mismatch = (rule = 'fact-mismatch') => new Verdict('fact', rule);
const unfit = (rule) => new Verdict('evidence', rule);
const malformed = (rule = 'marker-format') => new Verdict('marker', rule);
const undecided = (rule = 'fact-undecidable') => new Verdict('fact', rule, false);

// The rows a marker's `src` names, with what narrowed them. Throws what makes them unusable.
function sourceRows(marker, store, before, { aggregate, versions }) {
  const refs = (one(marker, 'src') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!refs.length) throw malformed('marker-no-source');
  const tables = [];
  for (const ref of refs) {
    const found = store.find(ref);
    if (found.error) throw unfit(found.error === 'bad-id' ? 'marker-format' : found.error === 'id-check' ? 'evidence-id-check' : 'evidence-unknown');
    const { item } = found;
    const standing = store.standing(item, before);
    if (standing === 'later') throw unfit('evidence-unknown');
    if (item.grade === 'failed') throw unfit('evidence-failed');
    if (item.grade === 'processed') throw unfit('evidence-processed');
    if (standing !== 'current' && !versions) throw unfit('evidence-stale');
    const all = store.tablesOf(item);
    let table;
    if (found.index !== null) table = all[found.index - 1];
    else if (all.length <= 1) table = all[0];
    else {
      // Several tables and no number: the one table that has the columns the marker names.
      const need = [one(marker, 'field'), one(marker, 'by'), one(marker, 'on'), ...(marker.fields.get('key') ?? []).map((k) => k.split(':')[0])].filter(Boolean);
      const fit = all.filter((t) => need.length && need.every((f) => t.header?.includes(f)));
      if (fit.length !== 1) throw undecided('fact-table-ambiguous');
      [table] = fit;
    }
    if (!table) {
      // A search that printed nothing is a table of no rows.
      if (!item.text.trim() && found.index === null) {
        const narrow = item.tool === 'command' ? [...item.info.narrow, ...item.info.queries.flatMap((q) => q.narrow ?? [])] : item.tool === 'search' ? [{ kind: 'grep', pattern: null }] : [];
        table = { header: [], rows: [], narrow, typed: [], kind: 'empty' };
      }
      else throw unfit('evidence-unknown');
    }
    tables.push(table);
  }
  const conditions = (marker.fields.get('where') ?? []).map((w) => {
    const c = condition(w);
    if (!c) throw malformed();
    return c;
  });
  // What narrowed the evidence must be said by the marker before it may speak for a whole. A
  // condition the evidence was already narrowed by is not applied to its rows again: the column
  // it names need not be in the result.
  let covered = true;
  const parts = tables.map((table) => {
    const said = new Set();
    for (const narrow of table.narrow ?? []) {
      if (narrow.kind === 'where' && narrow.conditions) {
        for (const textual of narrow.conditions) {
          const c = condition(textual);
          const at = conditions.findIndex((f) => sameCondition(f, c));
          if (at < 0) covered = false; else said.add(at);
        }
      } else if (narrow.kind === 'grep' && narrow.pattern) {
        const at = conditions.findIndex((f) => f.field === 'line' && f.op === '~' && f.value === narrow.pattern);
        if (at < 0) covered = false; else said.add(at);
      } else covered = false;
    }
    return { table, filters: conditions.filter((c, at) => !said.has(at)) };
  });
  if (aggregate && !covered) throw new Verdict('fact', 'fact-scope');
  const pool = (more = [], pick = null) => parts.flatMap(({ table, filters }) => filtered(pick ? table.rows.filter(pick) : table.rows, [...more, ...filters]));
  return { tables, parts, pool, covered };
}

function filtered(rows, filters) {
  const out = [];
  for (const r of rows) {
    let keep = true;
    for (const c of filters) {
      const ok = holds(r, c);
      if (ok === null) {
        if (!(c.field in r.fields)) throw mismatch('fact-no-field');
        throw undecided();
      }
      if (!ok) { keep = false; break; }
    }
    if (keep) out.push(r);
  }
  return out;
}

const cells = (rows, field) => rows.map((r) => {
  if (!(field in r.fields)) throw mismatch('fact-no-field');
  return r.fields[field];
});

function converted(cell, marker) {
  const conv = one(marker, 'conv');
  if (!conv) return cell;
  if (conv === 'ko-num') {
    for (const m of text(cell).matchAll(/(?:[\d,.]+\s*[억만천]\s*)+(?:[\d,]+)?/gu)) {
      const n = koNumber(m[0]);
      if (n !== null) return String(n);
    }
    throw undecided();
  }
  if (conv === 'unixs' || conv === 'unixms' || conv === 'cocoa-s') {
    const n = number(cell), zone = one(marker, 'tz');
    if (n === null || !zone) throw undecided();
    const ms = conv === 'unixms' ? n : conv === 'unixs' ? n * 1000 : (n + 978307200) * 1000;
    try {
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
      return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
    } catch { throw undecided(); }
  }
  throw undecided('fact-conversion');
}

const rounded = (x, claimed) => {
  const digits = /\.(\d+)$/.exec(claimed)?.[1].length ?? 0;
  return Math.abs(Number(x.toFixed(digits)) - Number(claimed)) < 1e-9;
};

// Recomputes one fact marker. Returns { value, rows } for the text check; throws a Verdict.
function evaluate(marker, store, before, facts) {
  const op = one(marker, 'op') ?? 'get';
  if (!OPS.has(op)) throw malformed('marker-op');
  const claimed = one(marker, 'value');
  const needNumber = () => { if (claimed === undefined || !CANONICAL_NUMBER.test(claimed)) throw malformed('marker-number'); return Number(claimed); };
  const of = one(marker, 'of');
  if (of !== undefined) {
    const values = of.split(',').map((id) => {
      const fact = facts.get(id.trim());
      if (!fact) throw mismatch('fact-reference');
      return fact;
    });
    if (op === 'sum') {
      const total = values.reduce((n, f) => { const v = number(f.value); if (v === null) throw undecided(); return n + v; }, 0);
      if (total !== needNumber()) throw mismatch();
      return { value: claimed, rows: [] };
    }
    if (values.length !== 2) throw malformed();
    const [a, b] = values.map((f) => f.value);
    if (op === 'compare') {
      const pair = ordered([a, b]);
      const relation = pair ? (pair[0] === pair[1] ? 'eq' : pair[0] > pair[1] ? 'gt' : 'lt') : same(a, b) ? 'eq' : 'ne';
      if (!(claimed === relation || (claimed === 'ne' && relation !== 'eq'))) throw mismatch();
      return { value: claimed, rows: [], relation: relation === 'eq' ? 'equal' : 'different', of: values };
    }
    const x = number(a), y = number(b);
    if (op === 'ratio') {
      if (x === null || y === null || y === 0) throw undecided();
      if (!rounded((one(marker, 'unit') === '%' ? 100 : 1) * x / y, String(needNumber() === Number(claimed) ? claimed : claimed))) throw mismatch();
      return { value: claimed, rows: [] };
    }
    if (op === 'diff') {
      if (x !== null && y !== null) { if (x - y !== needNumber()) throw mismatch(); return { value: claimed, rows: [] }; }
      const unit = { s: 1000, min: 60000, h: 3600000, d: 86400000 }[one(marker, 'unit')];
      const [t1, t2] = [a, b].map((v) => Date.parse(`${canon(v).replace(' ', 'T')}Z`));
      if (!unit || Number.isNaN(t1) || Number.isNaN(t2)) throw undecided();
      if (!rounded((t1 - t2) / unit, String(needNumber() === Number(claimed) ? claimed : claimed))) throw mismatch();
      return { value: claimed, rows: [] };
    }
    throw malformed('marker-op');
  }
  const aggregate = AGGREGATES.has(op);
  const { tables, parts, pool: poolOf, covered } = sourceRows(marker, store, before, { aggregate, versions: op === 'compare' || op === 'diff' });
  const field = one(marker, 'field');
  const typed = new Set(tables.flatMap((t) => t.typed ?? []));
  // A value the command typed in itself, or a column it computed from one, was not read.
  const selfInput = (value, column) => {
    if (value !== undefined && typed.has(String(value)) || column && tables.some((t) => t.tainted?.has(column))) throw unfit('evidence-self-input');
  };
  const notes = [];
  if (op === 'get') {
    if (!field) throw malformed('marker-field');
    const rowNo = one(marker, 'row');
    const keys = (marker.fields.get('key') ?? []).map((k) => { const at = k.indexOf(':'); if (at < 1) throw malformed(); return { field: k.slice(0, at), op: '=', value: k.slice(at + 1) }; });
    if (rowNo === undefined && !keys.length) throw malformed('marker-row');
    if (rowNo !== undefined && !/^\d+$/.test(rowNo)) throw malformed();
    const chosen = poolOf(keys, rowNo === undefined ? null : (r) => r.n === Number(rowNo));
    if (!chosen.length) throw mismatch('fact-no-row');
    const has = one(marker, 'has');
    if (claimed === undefined && has === undefined) throw malformed('marker-value');
    const fits = (r) => {
      if (!(field in r.fields)) throw mismatch('fact-no-field');
      const cell = converted(r.fields[field], marker);
      return (claimed === undefined || same(cell, claimed)) && (has === undefined || includes(cell, has));
    };
    const hits = chosen.filter(fits);
    if (!hits.length) throw mismatch();
    if (hits.length !== chosen.length) throw undecided('fact-ambiguous-row');
    selfInput(claimed, field);
    if (!unitHolds(marker, tables, field, hits)) notes.push('unit-unverified');
    return { value: claimed ?? has, rows: hits, tables, covered, field, notes };
  }
  const pool = poolOf();
  if (op === 'count') { if (pool.length !== needNumber()) throw mismatch(); return { value: claimed, rows: pool, tables, covered }; }
  if (op === 'absence') { if (!(marker.fields.get('where') ?? []).length) throw malformed('marker-where'); if (pool.length) throw mismatch(); return { value: '0', rows: [], tables, covered }; }
  if (op === 'join') {
    const on = one(marker, 'on');
    if (!on || tables.length < 2) throw malformed();
    // Keys are compared as text; a blank key matches nothing.
    const sets = parts.map(({ table, filters }) => new Set(filtered(table.rows, filters).map((r) => { if (!(on in r.fields)) throw mismatch('fact-no-field'); return text(r.fields[on]); }).filter(Boolean)));
    const shared = [...sets[0]].filter((v) => sets.every((s) => s.has(v)));
    if (shared.length !== needNumber()) throw mismatch();
    return { value: claimed, rows: [], tables, covered };
  }
  if (op === 'group') {
    const by = one(marker, 'by'), agg = one(marker, 'agg') ?? 'count';
    if (!by || claimed === undefined) throw malformed();
    const groups = new Map();
    for (const r of pool) {
      if (!(by in r.fields)) throw mismatch('fact-no-field');
      const k = text(r.fields[by]);
      let add = 1;
      if (agg.startsWith('sum:')) { add = number(cells([r], agg.slice(4))[0]); if (add === null) throw undecided(); } else if (agg !== 'count') throw malformed();
      groups.set(k, (groups.get(k) ?? 0) + add);
    }
    // `가:3,'서울, 강남':2,'':1`: a name with a comma or colon is in single quotes.
    const stated = new Map();
    const part = /\s*(?:'((?:[^']|'')*)'|([^,:']*))\s*:\s*(-?\d+(?:\.\d+)?)\s*(?:,|$)/y;
    for (let at = 0; at < claimed.length;) {
      part.lastIndex = at;
      const m = part.exec(claimed);
      if (!m) throw malformed('marker-number');
      const name = text(m[1] !== undefined ? m[1].replace(/''/g, "'") : m[2]);
      if (stated.has(name)) throw malformed();
      stated.set(name, Number(m[3]));
      at = part.lastIndex;
    }
    if (stated.size !== groups.size || [...groups].some(([k, v]) => stated.get(k) !== v)) throw mismatch();
    return { value: claimed, rows: pool, tables, covered, values: [...stated.values()].map(String), names: [...stated.keys()] };
  }
  if (!field) throw malformed('marker-field');
  const column = cells(pool, field);
  if (op === 'distinct') { if (new Set(column.map(canon)).size !== needNumber()) throw mismatch(); return { value: claimed, rows: pool, tables, covered, field, distinct: new Set(column.map(canon)).size }; }
  if (op === 'sum' || op === 'avg') {
    const nums = column.map(number);
    if (nums.some((n) => n === null)) throw undecided();
    if (!nums.length && op === 'avg') throw undecided();
    const total = nums.reduce((a, b) => a + b, 0);
    needNumber();
    if (!(op === 'sum' ? Math.abs(total - Number(claimed)) < 1e-9 : rounded(total / nums.length, claimed))) throw mismatch();
    selfInput(claimed, field);
    return { value: claimed, rows: pool, tables, covered };
  }
  if (claimed === undefined) throw malformed('marker-value');
  if (!pool.length) throw mismatch('fact-no-row');
  const byField = op === 'min' || op === 'max' ? field : one(marker, 'by');
  if (!byField) throw malformed('marker-by');
  const keysOf = ordered(cells(pool, byField));
  if (!keysOf) throw undecided('fact-mixed-order');
  const order = pool.map((r, i) => i).sort((a, b) => (keysOf[a] < keysOf[b] ? -1 : keysOf[a] > keysOf[b] ? 1 : a - b));
  if (one(marker, 'order') === 'desc') order.reverse();
  let at = 0;
  if (op === 'max' || op === 'last') at = order.length - 1;
  else if (op === 'rank') { const n = one(marker, 'n'); if (!/^[1-9]\d*$/.test(n ?? '')) throw malformed(); at = Number(n) - 1; if (at >= order.length) throw mismatch('fact-no-row'); }
  const pick = order[at];
  // Rows tied on the ordering key must agree on the value for the answer to be one value.
  const tied = order.filter((i) => keysOf[i] === keysOf[pick]);
  const answers = new Set(tied.map((i) => canon(pool[i].fields[field])));
  if (![...answers].some((v) => same(v, claimed))) throw mismatch();
  if (answers.size > 1) throw undecided('fact-ambiguous-row');
  selfInput(claimed, field);
  return { value: claimed, rows: [pool[pick]], tables, covered, field };
}

const UNIT_ALIASES = [['bytes', 'byte', 'b', '바이트'], ['원', 'krw']];
const unitKey = (unit) => { const u = text(unit).toLowerCase(); return UNIT_ALIASES.find((group) => group.includes(u))?.[0] ?? u; };

// True when the evidence states the unit and it is the marker's; false when it states none.
function unitHolds(marker, tables, field, rows) {
  const unit = one(marker, 'unit');
  if (!unit) return true;
  const header = /[(（[]\s*(?:단위\s*[:：]\s*)?([^()（）[\]]+?)\s*[)）\]]\s*$/u.exec(field)?.[1];
  const cellUnit = /^[-+]?[\d,.]+\s*([^\d\s].*)$/u.exec(text(rows[0].fields[field]))?.[1];
  const fixed = tables.some((t) => t.kind === 'ls') && field === 'size' ? 'bytes' : field === 'count' ? tables.find((t) => t.unit)?.unit : undefined;
  const stated = header ?? cellUnit ?? fixed;
  if (!stated) return false;
  if (unitKey(stated) !== unitKey(unit)) throw mismatch('fact-unit');
  return true;
}

// --- the line around a marker (§4.5) ---------------------------------------------------------

function categorical(tables) {
  const out = new Set();
  for (const t of tables) {
    if (t.rows.length < 2) continue;
    for (const name of t.header ?? []) {
      if (/^(?:text|body|message|content|line|memo|value|digest)$/i.test(name)) continue;
      const values = new Set(t.rows.map((r) => text(r.fields[name])));
      if (values.size > 64) continue;
      for (const v of values) if (v.length >= 2 && v.length <= 40 && number(v) === null && !/^\d{4}-\d{2}-\d{2}|^\d{1,2}:\d{2}/.test(canon(v)) && /[\p{L}]/u.test(v)) out.add(v);
    }
  }
  return out;
}

const wordIn = (line, word) => {
  for (let i = line.indexOf(word); i !== -1; i = line.indexOf(word, i + 1)) {
    const before = line[i - 1] ?? ' ', after = line[i + word.length] ?? ' ';
    if (!/[\p{L}\p{N}_-]/u.test(before) && (!/[\p{L}\p{N}_-]/u.test(after) || /[가-힣]/u.test(word.at(-1)) && /[은는이가을를의도와과에로만]/u.test(after))) return true;
  }
  return false;
};

function lineAgrees(visible, results, markers) {
  const { quotes, stamps, numbers } = lineValues(visible);
  const allowed = [];
  const allowedRows = [];
  for (const [k, r] of results.entries()) {
    const marker = markers[k];
    allowed.push(r.value, ...(r.values ?? []), ...(r.names ?? []), one(marker, 'has'), one(marker, 'n'));
    for (const name of ['key', 'where']) for (const v of marker.fields.get(name) ?? []) allowed.push(name === 'key' ? v.slice(v.indexOf(':') + 1) : condition(v)?.value);
    if ((one(marker, 'op') ?? 'get') === 'get' || ['first', 'last', 'rank', 'min', 'max'].includes(one(marker, 'op'))) allowedRows.push(...r.rows);
  }
  const values = allowed.filter((v) => v !== undefined && v !== null);
  const inRow = (token) => allowedRows.some((r) => Object.values(r.fields).some((cell) => same(cell, token) || canon(cell).startsWith(`${canon(token)} `) || canon(cell).endsWith(` ${canon(token)}`) || includes(cell, token) && text(token).length >= 8));
  const ok = (token) => values.some((v) => same(v, token) || includes(v, token) && text(token).length >= 2 && number(token) === null) || inRow(token);
  for (const q of quotes) if (!ok(q)) return false;
  for (const s of stamps) if (!ok(s) && !values.some((v) => canon(v).includes(canon(s)))) return false;
  for (const n of numbers) {
    if (values.some((v) => same(v, n.text) || n.scaled !== null && same(v, String(n.scaled)) || koNumber(v) === (n.scaled ?? n.value))) continue;
    if (allowedRows.some((r) => Object.values(r.fields).some((cell) => same(cell, n.text) || text(cell).includes(n.text)))) continue;
    return false;
  }
  // A name that the evidence holds only on other rows.
  const tables = results.flatMap((r) => r.tables ?? []);
  const mine = new Set([...values.map((v) => text(v)), ...allowedRows.flatMap((r) => Object.values(r.fields).map((v) => text(v)))]);
  for (const name of categorical(tables)) {
    if (mine.has(name) || [...mine].some((v) => v.includes(name))) continue;
    if (wordIn(visible, name)) return false;
  }
  return true;
}

// --- weaker citation forms (§6) --------------------------------------------------------------

const SOURCE_CITE = /\[source:([^\]:\n]+):(\d+)(?:-(\d+))?\]/g;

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

function citedLine(lineNo, visible, cites, store, before) {
  const texts = [], rows = [], tables = [];
  let single = true, whole = true;
  for (const cite of cites) {
    const item = latestRead(store, cite, before);
    if (!item) return [finding(lineNo, 'cited', 'citation-unread', false)];
    if (item.grade !== 'primary' || store.standing(item, before) !== 'current') return [finding(lineNo, 'evidence', item.grade === 'primary' ? 'evidence-stale' : `evidence-${item.grade}`)];
    const all = item.text.split('\n');
    if (all.at(-1) === '') all.pop();
    const first = item.first ?? 1;
    if (cite.end > first + all.length - 1) return [finding(lineNo, 'cited', 'citation-range')];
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
  const body = texts.join('\n');
  const stems = new Set(cites.map((c) => c.file.split('/').pop().replace(/\.[^.]+$/, '')));
  if (ABSENCE.test(visible) && !numbers.some((n) => n.counted && n.value > 0)) {
    // What is said to be missing is the quoted text that is not the file's own name.
    const sought = quotes.filter((q) => !stems.has(text(q)));
    if (sought.some((q) => includes(body, q))) return [finding(lineNo, 'cited', 'citation-present')];
    return sought.length && whole ? [] : [finding(lineNo, 'cited', 'citation-undecidable', false)];
  }
  const inRows = (token) => rows.some((r) => Object.values(r.fields).some((cell) => same(cell, token) || canon(cell).startsWith(`${canon(token)} `)));
  for (const q of quotes) if (!includes(body, q) && !stems.has(text(q)) && !inRows(q)) return [finding(lineNo, 'cited', 'citation-mismatch')];
  for (const s of stamps) if (!inRows(s) && !canon(body).includes(canon(s)) && !body.includes(s)) return [finding(lineNo, 'cited', 'citation-mismatch')];
  const bodyNumbers = lineValues(body.replace(/["'“”‘’「」『』`]/g, ' ')).numbers;
  for (const n of numbers) {
    if (n.counted) {
      if (single && n.value !== new Set(cites.map((c) => `${c.file}:${c.start}`)).size) return [finding(lineNo, 'cited', 'citation-count')];
      if (!single) return [finding(lineNo, 'cited', 'citation-undecidable', false)];
      continue;
    }
    if (!bodyNumbers.some((b) => b.value === n.value && (b.scaled ?? null) === (n.scaled ?? null) || b.scaled !== null && b.scaled === (n.scaled ?? n.value))) return [finding(lineNo, 'cited', 'citation-mismatch')];
  }
  const mine = new Set(rows.flatMap((r) => Object.values(r.fields).map((v) => text(v))));
  for (const name of categorical(tables.filter(Boolean))) {
    if (mine.has(name) || stems.has(name)) continue;
    if (wordIn(visible, name)) return [finding(lineNo, 'cited', 'citation-mismatch')];
  }
  return [];
}

// Queries of the conversation by their normalised text: the latest usable run of each. Only SQL
// binds a section: an ordinary command quoted in a report says nothing about the lines near it.
function queryIndex(store, before) {
  const index = new Map();
  for (const item of store.items) {
    if (item.tool !== 'command' || !(item.at < before) || item.grade !== 'primary' || store.standing(item, before) !== 'current') continue;
    for (const table of store.tablesOf(item)) if (table.query?.sql) index.set(sqlKey(table.query.sql), table);
    // A statement that printed nothing is still a statement that ran.
    for (const q of item.info.queries) if (q.kind === 'query' && !index.has(sqlKey(q.sql))) index.set(sqlKey(q.sql), { header: [], rows: [], narrow: q.narrow ?? [], typed: q.typed ?? [], query: q });
  }
  return index;
}

const cellText = (cell) => cell.replace(/\*\*|__|`/g, '').trim();

function boundSection(lines, tables, request) {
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
      if (!row) out.push(finding(i + 1, 'cited', 'result-mismatch'));
      continue;
    }
    const { stamps, numbers } = lineValues(raw.replace(/\*\*|__/g, ''));
    const counts = new Set(tables.map((t) => t.rows.length));
    const bad = stamps.some((s) => !known(s) && !everything.some((cell) => canon(cell).includes(canon(s))))
      || numbers.some((n) => !known(n.text) && !(n.scaled !== null && known(String(n.scaled))) && !counts.has(n.value));
    if (bad) out.push(finding(i + 1, 'cited', 'result-mismatch'));
  }
  return out;
}

// --- verdict lines (§5) ----------------------------------------------------------------------

const ARTIFACT = '(?:파일|사본|문서|이미지|사진|바이트|내용|해시|원본|files?|cop(?:y|ies)|documents?|images?|photos?|pictures?|bytes|contents?|hash(?:es)?|digests?)';
const VERDICTS = [
  ['untampered', /(?:조작|변조|위조|수정|편집)(?:\s*(?:흔적|이력|징후))?(?:이|은|는|도|된\s*(?:흔적|부분)(?:이|은)?)?\s*(?:없|발견되지\s*않|되지\s*않)|(?:조작|변조|위조)되지\s*않|\buntampered\b|\bunmodified\b|\bnot\s+(?:been\s+)?(?:tampered|modified|altered|edited|forged)|\bno\s+(?:signs?|evidence|traces?|indication)\s+of\s+(?:tampering|editing|modification|alteration|forgery)|\bno\s+edits?\s+(?:were\s+)?found/iu],
  ['original', /원본(?:이다|입니다|임(?:이|을|\s)|이\s*맞|으로\s*(?:확인|판단|보)|임이\s*확인)|진본|\bauthentic\b|\bgenuine\b|\bis\s+(?:the\s+)?(?:untampered\s+)?original\b|\bthe\s+original\s+(?:file|document)\s+(?:is|was)\s+confirmed/iu],
  ['tampered', /조작(?:된|됐|되었|이다|입니다|으로\s*(?:판단|확인|보))|위조(?:된|됐|되었|이다|입니다|가\s*확실|로\s*(?:판단|확인))|변조(?:된|됐|되었|이다|입니다)|\btampered\b|\bforged\b|\bfalsified\b|\bdoctored\b|\bfabricat(?:ed|ion)\b/iu],
  ['edited', /편집(?:된|됐|되었)(?:\s*(?:것|사진|이미지|문서|파일))?|(?:사진|이미지|문서|PDF)(?:은|는|이|가)?\s*수정(?:된|됐|되었)|수정된\s*(?:사진|이미지|문서|PDF)|편집되었다는|\b(?:photo|image|picture|document|pdf|file)\s+(?:was|has\s+been|is)\s+(?:edited|modified|altered|photoshopped)|\bwas\s+edited\b/iu],
  ['synthetic', /합성(?:된|됐|이다|입니다|\s*(?:이미지|사진)|으로\s*(?:판단|확인))|\bsynthetic\b|\bAI[- ]generated\b|\bgenerated\s+image\b/iu],
  ['identical', new RegExp(`${ARTIFACT}[^.。\\n]{0,24}?(?:동일|같(?:다|습니다|은|음)|일치하는\\s*동일)|(?:동일한|같은)\\s*${ARTIFACT}|\\bidentical\\b|\\bthe\\s+same\\s+${ARTIFACT}|${ARTIFACT}[^.\\n]{0,24}?\\b(?:are|is)\\s+the\\s+same\\b`, 'iu')],
  ['different', new RegExp(`${ARTIFACT}[^.。\\n]{0,24}?(?:다르|상이)|다른\\s*${ARTIFACT}|${ARTIFACT}[^.\\n]{0,24}?\\bdiffer`, 'iu')],
];
const EXAMINATION = /위조|변조|진본|진위|원본\s*(?:여부|인지|인가|이\s*맞|확인)|조작\s*(?:여부|흔적|됐|되었|된|인지|이\s*있)|편집\s*(?:여부|흔적)|합성\s*(?:여부|인지|사진|이미지)|포렌식|\b(?:forensic|tamper|authentic|forg(?:ed|ery)|genuine|doctored|deepfake|photoshop)\w*/iu;
const UNKNOWN_STRENGTH = /알\s*수\s*없|판단(?:할|하기)\s*(?:수\s*)?(?:없|어렵)|단정(?:할|하기)\s*(?:수\s*)?(?:없|어렵)|확인하지\s*못|확인되지\s*않|증거(?:가|는)?\s*(?:되지|아니)|입증하지|보여\s*주지\s*않|cannot\s+(?:determine|conclude|tell|say|be\s+determined)|can't\s+(?:determine|conclude|tell)|unknown|does\s+not\s+(?:by\s+itself\s+)?(?:show|prove|establish|mean)|not\s+by\s+itself|says\s+nothing|no\s+way\s+to\s+tell|not\s+(?:enough|sufficient)/iu;
const POSSIBLE = /가능성|일\s*수\s*(?:도\s*)?있|의심|추정|\bmay\b|\bmight\b|\bcould\b|\bpossibl[ey]\b|\bsuggests?\b|\bconsistent\s+with\b|\blikely\b/iu;

// What the conversation's own evidence can show, by kind.
function proofKinds(store, before, results) {
  const kinds = new Set();
  const note = (tables, item) => {
    for (const t of tables) {
      if (t.kind === 'digest') {
        const byAlgo = new Map();
        for (const r of t.rows) byAlgo.set(r.fields.algo, [...(byAlgo.get(r.fields.algo) ?? []), r.fields.digest]);
        for (const digests of byAlgo.values()) if (digests.length >= 2) kinds.add(new Set(digests).size === 1 ? 'equal' : 'different');
      }
      if (t.inspected) kinds.add('metadata');
    }
    if (item?.tool === 'command' && item.info.programs.some((p) => p === 'cmp' || p === 'diff')) kinds.add(item.text.trim() ? 'different' : 'equal');
  };
  if (results) {
    for (const r of results) {
      note(r.tables ?? [], null);
      if (r.relation) kinds.add(r.relation);
      if (r.distinct !== undefined && (r.tables ?? []).some((t) => t.kind === 'digest') && r.rows.length >= 2) kinds.add(r.distinct === 1 ? 'equal' : 'different');
    }
    return kinds;
  }
  for (const item of store.items) {
    if (!(item.at < before) || store.standing(item, before) !== 'current') continue;
    // cmp and diff end 1 when the files differ: that is their answer, not a failure.
    const compared = item.tool === 'command' && item.status === 'DONE' && item.exit === 1 && item.info.grade === 'primary' && item.info.programs.some((p) => p === 'cmp' || p === 'diff');
    if (item.grade !== 'primary' && !compared) continue;
    note(compared ? [] : store.tablesOf(item), item);
  }
  return kinds;
}

function allowedVerdict(claim, strength, kinds) {
  if (strength === 'unknown') return true;
  if (claim === 'identical') return kinds.has('equal') && !kinds.has('different') || kinds.has('equal') && strength === 'possible';
  if (claim === 'different') return kinds.has('different');
  if (claim === 'original' || claim === 'untampered') return false;
  return strength === 'possible' && (kinds.has('different') || kinds.has('metadata'));
}

// --- the whole report ------------------------------------------------------------------------

// findings: [{ line, kind, rule, block }]; verified: lines whose facts were recomputed.
export function evidenceFindings({ report, store, before = Infinity, deadline = Infinity }) {
  const lines = reportLines(report);
  const findings = [], verified = new Set(), facts = new Map();
  const add = (list) => { for (const f of list) findings.push(f); };
  const tableMarkers = [];
  const strip = (raw) => raw.replace(SOURCE_CITE, '').replace(/\[(?:fact-table|fact|verdict)[^\]]*\]/g, '');
  let anyMarker = false;
  for (const { i, raw, kind } of lines) {
    if (Date.now() > deadline) break;
    if (kind !== 'text') continue;
    const markers = markersIn(raw);
    const cites = [...raw.matchAll(SOURCE_CITE)].map((m) => ({ file: m[1], start: Number(m[2]), end: Number(m[3] ?? m[2]) }));
    if (!markers.length && !cites.length) continue;
    anyMarker = true;
    let visible = raw;
    for (const m of markers.slice().reverse()) visible = visible.slice(0, m.start) + visible.slice(m.end);
    visible = visible.replace(SOURCE_CITE, '').replace(/``/g, '');
    if (cites.length && !markers.length) {
      if (UNKNOWN.test(raw)) continue;
      const found = citedLine(i + 1, visible, cites, store, before);
      add(found);
      if (!found.length) verified.add(i + 1);
      continue;
    }
    const results = [], good = [];
    let failed = false;
    for (const marker of markers) {
      if (marker.type === 'verdict') continue;
      if (marker.type === 'fact-table') { tableMarkers.push({ i, marker }); continue; }
      try {
        if (marker.error) throw malformed();
        const id = one(marker, 'id');
        if (id !== undefined && (!/^F\d+$/.test(id) || facts.has(id))) throw malformed('marker-id');
        const result = evaluate(marker, store, before, facts);
        results.push(result);
        good.push(marker);
        if (id) facts.set(id, result);
      } catch (error) {
        if (!(error instanceof Verdict)) throw error;
        failed = true;
        findings.push(finding(i + 1, error.kind, error.rule, error.block));
      }
    }
    if (failed || !results.length) continue;
    if (!lineAgrees(visible, results, good)) { findings.push(finding(i + 1, 'fact', 'fact-text-differs')); continue; }
    if (ALL_WORDS.test(visible) && results.some((r) => r.covered === false)) { findings.push(finding(i + 1, 'fact', 'fact-scope')); continue; }
    verified.add(i + 1);
    for (const rule of new Set(results.flatMap((r) => r.notes ?? []))) findings.push(finding(i + 1, 'fact', rule, false));
  }
  // Tables under one marker. Their rows answer to that marker, whatever becomes of it.
  const tabled = new Set();
  for (const { i, marker } of tableMarkers) {
    try {
      const isRow = (k) => lines[k]?.kind === 'text' && /^\s*\|/.test(lines[k].raw);
      const own = isRow(i) && lines[i].raw.replace(/\[fact-table[^\]]*\]/, '').replace(/[|\s`]/g, '') ? i : null;
      let from = own ?? (isRow(i - 1) ? i - 1 : isRow(i + 1) ? i + 1 : isRow(i + 2) && lines[i + 1].kind === 'blank' ? i + 2 : isRow(i - 2) && lines[i - 1].kind === 'blank' ? i - 2 : null);
      if (from === null) throw malformed('marker-table');
      while (isRow(from - 1)) from -= 1;
      const body = [];
      for (let k = from; isRow(k); k += 1) {
        tabled.add(k + 1);
        if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[k].raw) && k !== from) body.push(k);
      }
      if (marker.error) throw malformed();
      const cols = (one(marker, 'cols') ?? '').split(',').map((c) => c.trim());
      if (!cols.filter(Boolean).length) throw malformed();
      const source = sourceRows(marker, store, before, { aggregate: false, versions: false });
      if (source.tables.some((t) => cols.some((c) => t.tainted?.has(c)))) throw unfit('evidence-self-input');
      const rows = source.pool();
      const range = /^(\d+)-(\d+)$/.exec(one(marker, 'rows') ?? '');
      const expected = range ? rows.slice(Number(range[1]) - 1, Number(range[2])) : rows;
      if (body.length !== expected.length) throw mismatch('fact-table-rows');
      for (const [k, lineIndex] of body.entries()) {
        const cellsOf = lines[lineIndex].raw.trim().replace(/^\||\|$/g, '').split('|').map(cellText);
        const fits = cols.every((c, n) => c === '-' || !c || (c in expected[k].fields ? same(expected[k].fields[c], cellsOf[n] ?? '') : (() => { throw mismatch('fact-no-field'); })()));
        if (fits) verified.add(lineIndex + 1); else findings.push(finding(lineIndex + 1, 'fact', 'fact-mismatch'));
      }
    } catch (error) {
      if (!(error instanceof Verdict)) throw error;
      findings.push(finding(i + 1, error.kind, error.rule, error.block));
    }
  }
  // Sections that quote the queries they ran.
  const index = queryIndex(store, before);
  const sections = new Map();
  for (const entry of lines) {
    if (!entry.block) continue;
    const body = entry.block.body.join('\n');
    const hits = [];
    for (const part of body.split(';')) {
      const hit = part.trim() && index.get(sqlKey(part));
      if (hit) hits.push(hit);
    }
    if (hits.length) sections.set(entry.section, [...(sections.get(entry.section) ?? []), ...hits]);
  }
  for (const [section, tables] of sections) {
    anyMarker = true;
    const own = lines.filter((l) => l.section === section && !verified.has(l.i + 1) && !findings.some((f) => f.line === l.i + 1) && !markersIn(l.raw).length);
    const found = boundSection(own, tables, String(store.request ?? '').slice(0, 16384));
    add(found);
    for (const l of own) if (l.kind === 'text' && !found.some((f) => f.line === l.i + 1)) verified.add(l.i + 1);
  }
  // Verdict lines, marked or not, where something is being examined: the report cites evidence,
  // the conversation compared or inspected files, or the user asked whether something is genuine.
  // Elsewhere `the file was edited` is a report of one's own work.
  const examined = anyMarker || lines.some((l) => l.kind === 'text' && /\[verdict\s/.test(l.raw)) || EXAMINATION.test(String(store.request ?? '')) || proofKinds(store, before, null).size > 0;
  for (const { i, raw, kind } of lines) {
    if (kind !== 'text' || !examined) continue;
    const marker = markersIn(raw).find((m) => m.type === 'verdict');
    const visible = raw.replace(/\[(?:fact|verdict|fact-table)[^\]]*\]/g, '').replace(/`[^`\n]*`/g, ' ');
    const claims = VERDICTS.filter(([, re]) => re.test(visible)).map(([claim]) => claim);
    if (marker) {
      const stated = one(marker, 'claim');
      if (marker.error || !VERDICTS.some(([claim]) => claim === stated)) { findings.push(finding(i + 1, 'marker', 'marker-format')); continue; }
      if (!claims.includes(stated)) claims.push(stated);
    }
    if (!claims.length) continue;
    const strength = UNKNOWN_STRENGTH.test(visible) ? 'unknown' : POSSIBLE.test(visible) ? 'possible' : 'asserted';
    let kinds;
    if (marker && one(marker, 'based') !== undefined) {
      const based = one(marker, 'based').split(',').map((id) => facts.get(id.trim()));
      if (based.some((f) => !f)) { findings.push(finding(i + 1, 'fact', 'fact-reference')); continue; }
      kinds = proofKinds(store, before, based);
    } else kinds = proofKinds(store, before, null);
    // A line may weigh one claim against another; each must hold.
    const wide = claims.filter((claim) => !(claim === 'untampered' && claims.includes('tampered') && strength !== 'asserted'));
    if (wide.some((claim) => !allowedVerdict(claim, strength, kinds))) findings.push(finding(i + 1, 'verdict-ceiling', 'verdict-overreach'));
  }
  // Totals of a list whose items were verified.
  for (const { i, raw, kind } of lines) {
    if (kind !== 'text' || verified.has(i + 1) || !/^\s*[-*+]\s*(?:\*\*)?(?:합계|총계|총합|total|sum)\b/iu.test(raw) && !/^\s*[-*+]\s*(?:\*\*)?(?:합계|총계|총합)/u.test(raw)) continue;
    const total = lineValues(raw).numbers[0];
    if (!total) continue;
    let sum = 0, items = 0, complete = true;
    for (let k = i - 1; k >= 0 && lines[k].kind === 'text' && /^\s*[-*+]\s/.test(lines[k].raw); k -= 1) {
      const n = lineValues(lines[k].raw.replace(SOURCE_CITE, '').replace(/\[fact[^\]]*\]/g, '')).numbers.find((x) => x.counted) ?? null;
      if (!n) { complete = false; break; }
      if (!verified.has(k + 1) && !(n.value === 0 && findings.some((f) => f.line === k + 1 && !f.block))) complete = false;
      sum += n.value;
      items += 1;
    }
    if (items >= 2 && complete && sum !== total.value) findings.push(finding(i + 1, 'cited', 'total-mismatch'));
    else if (items >= 2 && complete) verified.add(i + 1);
  }
  // One verdict for a line: format before evidence before values, and a blocked line carries no
  // notes (§7).
  const order = { marker: 0, evidence: 1 };
  const blocked = new Set(findings.filter((f) => f.block).map((f) => f.line));
  const kept = [], said = new Set();
  for (const f of findings.slice().sort((a, b) => a.line - b.line || (order[a.kind] ?? 2) - (order[b.kind] ?? 2))) {
    if (!f.block && blocked.has(f.line)) continue;
    const key = f.block ? `${f.line}` : `${f.line}:${f.rule}`;
    if (said.has(key)) continue;
    said.add(key);
    kept.push(f);
  }
  // Values on unmarked lines that no verified line of this report and no request of the user
  // holds are pointed out, never blocked.
  if (anyMarker) {
    const known = new Set();
    const learn = (textual) => {
      const v = lineValues(textual);
      for (const n of v.numbers) known.add(n.scaled ?? n.value);
      for (const s of v.stamps) known.add(canon(s));
    };
    for (const l of lines) if (verified.has(l.i + 1)) learn(strip(l.raw));
    for (const line of String(store.request ?? '').split('\n')) learn(line);
    const judged = new Set(kept.map((f) => f.line));
    for (const l of lines) {
      if (l.kind !== 'text' || verified.has(l.i + 1) || judged.has(l.i + 1) || tabled.has(l.i + 1) || UNKNOWN.test(l.raw) || /^\s*\|[\s:|-]+\|\s*$/.test(l.raw)) continue;
      const v = lineValues(strip(l.raw));
      if (v.numbers.some((n) => !known.has(n.scaled ?? n.value)) || v.stamps.some((s) => !known.has(canon(s)))) kept.push(finding(l.i + 1, 'unmarked', 'unmarked-value', false));
    }
  }
  return { findings: kept, verified, marked: anyMarker };
}

export { COUNT_UNIT };
