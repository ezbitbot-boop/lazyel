// Recomputes what a fact marker says from the evidence it names (docs/evidence-markers.md §3-4): the
// rows its `src` and conditions choose, and the figure its `op` makes of them.

import { condition, columnKey, one } from './markers.mjs';
import { KO_RUN, canon, decimal, includes, koNumber, negated, number, ordered, roundsTo, same, sameDecimal, sumDecimals, text, unitKey, wallClock, zonedInstant } from './values.mjs';

const BLOCK = true;

const OPS = new Set(['get', 'count', 'sum', 'min', 'max', 'avg', 'distinct', 'first', 'last', 'rank', 'absence', 'group', 'join', 'ratio', 'diff', 'compare']);
const AGGREGATES = new Set(['count', 'sum', 'min', 'max', 'avg', 'distinct', 'first', 'last', 'rank', 'absence', 'group', 'join']);
const CANONICAL_NUMBER = /^-?\d+(?:\.\d+)?$/;

const sameCondition = (a, b) => (columnKey(a.field) === columnKey(b.field) || columnKey(a.field).replace(/^[\p{L}\p{N}_]+\./u, '') === columnKey(b.field).replace(/^[\p{L}\p{N}_]+\./u, '')) && a.op === b.op && same(a.value, b.value);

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

export class Verdict extends Error {
  constructor(kind, rule, block = BLOCK) { super(rule); this.kind = kind; this.rule = rule; this.block = block; }
}
export const mismatch = (rule = 'fact-mismatch') => new Verdict('fact', rule);
export const unfit = (rule) => new Verdict('evidence', rule);
export const malformed = (rule = 'marker-format') => new Verdict('marker', rule);
export const undecided = (rule = 'fact-undecidable') => new Verdict('fact', rule, false);

// A narrowing the sentence itself states: the name it was narrowed to stands on the line. A
// number does not count: the line's own figures would stand in for it.
function stated(visible, value) {
  const v = text(value);
  return Boolean(visible) && v.length >= 2 && number(v) === null && text(visible).includes(v);
}

// The rows a marker's `src` names, with what narrowed them. Throws what makes them unusable.
export function sourceRows(marker, store, before, { aggregate, versions, visible = '' }) {
  const op = one(marker, 'op') ?? 'get';
  const refs = (one(marker, 'src') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!refs.length) throw malformed('marker-no-source');
  const tables = [];
  for (const ref of refs) {
    const found = store.find(ref, before);
    if (found.error) throw unfit(found.error === 'bad-id' ? 'marker-format' : found.error === 'id-check' ? 'evidence-id-check' : 'evidence-unknown');
    const { item } = found;
    const standing = store.standing(item, before);
    if (standing === 'later') throw unfit('evidence-unknown');
    // What the host showed of a binary file, or an output too large to keep, is not in the
    // record: it cannot be read back here.
    if (item.unseen || item.lost && item.status === 'DONE' && !item.exit) throw new Verdict('evidence', 'evidence-unseen', false);
    if (item.grade === 'failed') throw unfit('evidence-failed');
    // Every word of it was typed by this conversation: nothing was read.
    if (item.grade === 'typed') throw unfit('evidence-self-input');
    if (item.grade === 'processed') {
      // What this conversation's code worked out may be true and cannot be recomputed here. A
      // value that stands in that code as written was typed, not worked out: a longer value
      // anywhere in it, a short one where the code prints or writes it.
      const made = String(item.made ?? '');
      const typedIn = (value) => {
        const v = text(value);
        if (!v) return false;
        // `96000` may stand in the code as `96,000`.
        const spelled = [v, /^\d{4,}$/.test(v) ? v.replace(/\B(?=(\d{3})+$)/g, ',') : v].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
        const whole = `(?<![\\p{L}\\p{N}_.])(?:${spelled})(?![\\p{L}\\p{N}_]|\\.\\d|,\\d{3}(?!\\d))`;
        return new RegExp(v.length >= 3 ? whole : `\\b(?:print|printf|echo|puts|write|writeFileSync|console\\.log)\\b[^\\n;|]*${whole}`, 'u').test(made);
      };
      if ([one(marker, 'value'), one(marker, 'has')].some((v) => v !== undefined && typedIn(v))) throw unfit('evidence-self-input');
      throw new Verdict('evidence', 'evidence-processed', false);
    }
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
  // What narrowed the evidence must be said before the marker may speak for a whole: in `where=`,
  // or, for a value that is only carried over, by the sentence naming what it was narrowed to. A
  // count, a sum or an absence must repeat the condition itself. A condition the evidence was
  // already narrowed by is not applied to its rows again: the column it names need not be in the
  // result.
  // `covered`: false where the command certainly narrowed what it showed and that was not said;
  // 'unclear' where the query's shape (a query inside a query, a union, a result that could not
  // be matched to its statement) leaves it open whether rows were left out; else true. A join by
  // itself leaves nothing out.
  let covered = true;
  const parts = tables.map((table) => {
    const said = new Set();
    for (const narrow of table.narrow ?? []) {
      if (narrow.kind === 'where' && narrow.conditions) {
        for (const textual of narrow.conditions) {
          const c = condition(textual);
          const at = conditions.findIndex((f) => sameCondition(f, c));
          if (at >= 0) said.add(at); else if (aggregate || !stated(visible, c.value)) covered = false;
        }
      } else if (narrow.kind === 'grep' && narrow.pattern) {
        const at = conditions.findIndex((f) => f.field === 'line' && f.op === '~' && f.value === narrow.pattern);
        if (at >= 0) said.add(at); else if (aggregate || !stated(visible, narrow.pattern)) covered = false;
      } else if (narrow.kind === 'collapsed' || narrow.kind === 'joined') {
        // Nothing left out of what it says; a line that counts the rows as all there are is asked
        // about (evidenceFindings).
      } else if (narrow.kind === 'part') {
        // `exiftool -Make`, `ls *.pdf`: what else there is was not looked at.
        const key = (v) => text(v).replace(/[^\p{L}\p{N}*]/gu, '').toLowerCase(), about = [...conditions.map((c) => key(c.value)), key(visible)];
        const asked = narrow.names.map(key).some((n) => about.some((v) => v && (v.includes(n.replace(/\*/g, '')) || n.replace(/\*/g, '').includes(v))));
        if (!asked && op === 'absence') covered = false; else if (!asked && aggregate && covered) covered = 'unclear';
      } else if (narrow.kind === 'nested' || narrow.kind === 'unknown') {
        if (covered) covered = 'unclear';
      } else covered = false;
    }
    return { table, filters: conditions.filter((c, at) => !said.has(at)) };
  });
  if (aggregate && covered === false) throw new Verdict('fact', 'fact-scope');
  if (aggregate && covered === 'unclear') throw undecided('fact-scope-unclear');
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

// The instant a count of seconds or milliseconds stands for, under a `conv` that names its epoch.
const EPOCHS = new Set(['unixs', 'unixms', 'cocoa-s']);
function epochOf(cell, conv) {
  const n = number(cell);
  if (n === null) return null;
  return conv === 'unixms' ? n : conv === 'unixs' ? n * 1000 : (n + 978307200) * 1000;
}

function converted(cell, marker) {
  const conv = one(marker, 'conv');
  if (!conv) return cell;
  if (conv === 'ko-num') {
    // `has` says which amount of the cell is meant.
    const part = one(marker, 'has');
    for (const m of text(part !== undefined && includes(cell, part) ? part : cell).matchAll(new RegExp(KO_RUN, 'gu'))) {
      const n = koNumber(m[0]);
      if (n !== null) return String(n);
    }
    throw undecided();
  }
  if (EPOCHS.has(conv)) {
    const ms = epochOf(cell, conv), zone = one(marker, 'tz');
    const wall = ms === null || !zone ? null : wallClock(ms, zone);
    if (wall === null) throw undecided();
    return wall;
  }
  throw undecided('fact-conversion');
}

// Figures a marker works out are worked out in decimal, as they are written. `need(value)`: the
// decimal a value must be for arithmetic; undecided where it is not a number.
const need = (value) => { const d = decimal(value); if (d === null) throw undecided(); return d; };
const ONE = { digits: 1n, scale: 0 };

// How many rows the same evidence holds under fewer of a marker's conditions, and what their
// `field` adds up to: the whole a count is part of (`결제 완료 9건 중 서울 4건`), or one that leaves a
// name out (`14건 가운데 가온은 0건`). The marker's own rows are in `sums` alone.
function widerCounts(parts, field) {
  const filters = parts[0]?.filters ?? [], wider = new Set(), sums = [];
  const all = (1 << Math.min(filters.length, 4)) - 1;
  if (filters.length > 4 || parts.some((p) => p.filters.length !== filters.length)) return { wider, sums };
  for (let mask = 0; mask <= all; mask += 1) {
    try {
      const rows = parts.flatMap((p) => filtered(p.table.rows, p.filters.filter((_, i) => mask & (1 << i))));
      if (mask < all) wider.add(rows.length);
      const figures = field ? rows.map((r) => decimal(r.fields[field])) : [];
      if (figures.length && figures.every(Boolean)) sums.push(sumDecimals(figures));
    } catch (error) { if (!(error instanceof Verdict)) throw error; /* a condition this table cannot hold */ }
  }
  return { wider, sums };
}

// Recomputes one fact marker. Returns { value, rows } for the text check; throws a Verdict.
export function evaluate(marker, store, before, facts, visible) {
  const op = one(marker, 'op') ?? 'get';
  if (!OPS.has(op)) throw malformed('marker-op');
  const claimed = one(marker, 'value');
  const needNumber = () => { if (claimed === undefined || !CANONICAL_NUMBER.test(claimed)) throw malformed('marker-number'); return Number(claimed); };
  const of = one(marker, 'of');
  if (of !== undefined) {
    const values = of.split(',').map((id) => {
      const fact = facts.get(id.trim());
      if (!fact) throw mismatch('fact-reference');
      // A fact that could not be decided decides nothing that is worked out from it.
      if (fact.open) throw undecided();
      return fact;
    });
    if (op === 'sum') {
      needNumber();
      if (!sameDecimal(sumDecimals(values.map((f) => need(f.value))), decimal(claimed))) throw mismatch();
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
    const x = decimal(a), y = decimal(b);
    if (op === 'ratio') {
      if (x === null || y === null || y.digits === 0n) throw undecided();
      needNumber();
      // A ratio is rounded to the places it is written with; `unit=%` writes it as a percentage.
      if (!roundsTo(one(marker, 'unit') === '%' ? { digits: x.digits * 100n, scale: x.scale } : x, y, decimal(claimed))) throw mismatch();
      return { value: claimed, rows: [], of: values };
    }
    if (op === 'diff') {
      needNumber();
      if (x !== null && y !== null) { if (!sameDecimal(sumDecimals([x, negated(y)]), decimal(claimed))) throw mismatch(); return { value: claimed, rows: [], of: values }; }
      const unit = { s: 1000n, min: 60000n, h: 3600000n, d: 86400000n }[one(marker, 'unit')];
      // Two times that carry their zones are two instants; two that carry none are on one clock.
      const zoned = [a, b].map(zonedInstant), plain = [a, b].map((v) => Date.parse(`${canon(v).replace(' ', 'T')}Z`));
      const [t1, t2] = zoned.every((t) => t !== null) ? zoned : plain;
      if (!unit || Number.isNaN(t1) || Number.isNaN(t2)) throw undecided();
      // The difference in the unit the marker names, exactly: 80 minutes is not `1 h`.
      const said = decimal(claimed);
      if (!sameDecimal({ digits: said.digits * unit, scale: said.scale }, { digits: BigInt(t1 - t2), scale: 0 })) throw mismatch();
      return { value: claimed, rows: [], of: values };
    }
    throw malformed('marker-op');
  }
  const aggregate = AGGREGATES.has(op);
  const { tables, parts, pool: poolOf, covered } = sourceRows(marker, store, before, { aggregate, versions: op === 'compare' || op === 'diff', visible });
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
    let chosen = poolOf(keys, rowNo === undefined ? null : (r) => r.n === Number(rowNo));
    const has = one(marker, 'has');
    if (claimed === undefined && has === undefined) throw malformed('marker-value');
    const fits = (r) => {
      if (!(field in r.fields)) return false;
      const cell = converted(r.fields[field], marker);
      // `12 kB` holds the value 12 and the unit kB.
      const bare = claimed !== undefined && number(claimed) !== null ? CELL_WITH_UNIT.exec(text(cell))?.[1] : undefined;
      // `value` may only say again what `has` says is part of the cell.
      return (claimed === undefined || same(cell, claimed) || (bare !== undefined && number(bare) === number(claimed)) || has !== undefined && same(has, claimed))
        && (has === undefined || includes(r.fields[field], has) || field === 'line' && r.raw !== undefined && includes(r.raw, has));
    };
    let hits = chosen.filter(fits);
    if (!hits.length && rowNo !== undefined) {
      // A line of `grep -n` output may be named by its place in the output, not in the file.
      const placed = poolOf(keys, (r) => r.at === Number(rowNo));
      if (placed.some(fits)) { chosen = placed; hits = placed.filter(fits); }
      // The key finds the value and the row number is another row's: which is meant is open.
      else if (keys.length && poolOf(keys).some(fits)) throw undecided('fact-ambiguous-row');
    }
    if (!hits.length) throw mismatch(!chosen.length ? 'fact-no-row' : chosen.some((r) => field in r.fields) ? undefined : 'fact-no-field');
    // One line number in several searched files: the line of the report says which file it means.
    if (hits.length !== chosen.length && !(rowNo !== undefined && hits.length === 1 && hits[0].file && new Set(chosen.map((r) => r.file)).size === chosen.length
      && visible.includes(hits[0].file.replaceAll('\\', '/').split('/').pop()))) throw undecided('fact-ambiguous-row');
    selfInput(claimed, field);
    const unit = sourceUnit(marker, tables, field, hits);
    if (one(marker, 'unit') && !unit) notes.push('unit-unverified');
    const conv = one(marker, 'conv'), instants = EPOCHS.has(conv) ? hits.map((r) => epochOf(r.fields[field], conv)) : [];
    return { value: claimed ?? has, rows: hits, tables, covered, field, notes, unit, said: one(marker, 'unit'), instants };
  }
  const pool = poolOf();
  if (op === 'count') {
    if (pool.length !== needNumber()) throw mismatch();
    return { value: claimed, rows: pool, tables, covered, ...widerCounts(parts) };
  }
  if (op === 'absence') { if (!(marker.fields.get('where') ?? []).length) throw malformed('marker-where'); if (pool.length) throw mismatch(); return { value: '0', rows: [], tables, covered, ...widerCounts(parts) }; }
  if (op === 'join') {
    const on = one(marker, 'on');
    if (!on || tables.length < 2) throw malformed();
    // Keys are compared as text; a blank key matches nothing.
    const keyed = parts.map(({ table, filters }) => filtered(table.rows, filters).map((r) => { if (!(on in r.fields)) throw mismatch('fact-no-field'); return { r, key: text(r.fields[on]) }; }));
    const sets = keyed.map((list) => new Set(list.map((k) => k.key).filter(Boolean)));
    const shared = new Set([...sets[0]].filter((v) => sets.every((s) => s.has(v))));
    if (shared.size !== needNumber()) throw mismatch();
    // The rows that matched, of every source: what the line may name beside how many there are.
    return { value: claimed, rows: keyed.flatMap((list) => list.filter((k) => shared.has(k.key)).map((k) => k.r)), tables, covered };
  }
  if (op === 'group') {
    const by = one(marker, 'by'), agg = one(marker, 'agg') ?? 'count';
    if (!by || claimed === undefined) throw malformed();
    const groups = new Map();
    for (const r of pool) {
      if (!(by in r.fields)) throw mismatch('fact-no-field');
      const k = text(r.fields[by]);
      let add = ONE;
      if (agg.startsWith('sum:')) add = need(cells([r], agg.slice(4))[0]); else if (agg !== 'count') throw malformed();
      groups.set(k, sumDecimals([groups.get(k) ?? { digits: 0n, scale: 0 }, add]));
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
      stated.set(name, m[3]);
      at = part.lastIndex;
    }
    if (stated.size !== groups.size || [...groups].some(([k, v]) => !stated.has(k) || !sameDecimal(decimal(stated.get(k)), v))) throw mismatch();
    return { value: claimed, rows: pool, tables, covered, values: [...stated.values()], names: [...stated.keys()] };
  }
  if (!field) throw malformed('marker-field');
  const column = cells(pool, field);
  if (op === 'distinct') {
    const kinds = new Map(column.map((cell) => [canon(cell), cell]));
    if (kinds.size !== needNumber()) throw mismatch();
    // The few values the column takes may be written beside how many there are.
    return { value: claimed, rows: pool, tables, covered, field, distinct: kinds.size, values: kinds.size <= 8 ? [...kinds.values()] : [] };
  }
  if (op === 'sum' || op === 'avg') {
    const nums = column.map(decimal);
    if (nums.some((n) => n === null)) throw undecided();
    if (!nums.length && op === 'avg') throw undecided();
    needNumber();
    // A sum is exact; an average is rounded to the places it is written with.
    const total = sumDecimals(nums);
    if (!(op === 'sum' ? sameDecimal(total, decimal(claimed)) : roundsTo(total, { digits: BigInt(nums.length), scale: 0 }, decimal(claimed)))) throw mismatch();
    selfInput(claimed, field);
    return { value: claimed, rows: pool, tables, covered, unit: sourceUnit(marker, tables, field, pool), said: one(marker, 'unit'), ...widerCounts(parts, field) };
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
  return { value: claimed, rows: [pool[pick]], tables, covered, field, unit: sourceUnit(marker, tables, field, [pool[pick]]), said: one(marker, 'unit') };
}

const sameUnit = (a, b) => (unitKey(a) ?? text(a).toLowerCase()) === (unitKey(b) ?? text(b).toLowerCase());
const CELL_WITH_UNIT = /^([-+]?[\d,]+(?:\.\d+)?)\s*([\p{L}%₩$€£¥][\p{L}%/]*)$/u;

// The unit the evidence itself states for a column, or undefined: the end of the header in
// brackets, the text after the number in the cell, or the tool's fixed unit. The marker's own
// `unit` must agree with it.
function sourceUnit(marker, tables, field, rows) {
  if (!field) return undefined;
  const header = /[(（[]\s*(?:단위\s*[:：]\s*)?([^()（）[\]]+?)\s*[)）\]]\s*$/u.exec(field)?.[1];
  const cell = rows[0] ? CELL_WITH_UNIT.exec(text(rows[0].fields[field]))?.[2] : undefined;
  const fixed = tables.some((t) => t.kind === 'ls') && field === 'size' ? 'bytes' : field === 'count' ? tables.find((t) => t.unit)?.unit : undefined;
  const stated = header ?? cell ?? fixed;
  const unit = one(marker, 'unit');
  if (stated && unit && !sameUnit(stated, unit)) throw mismatch('fact-unit');
  return stated || undefined;
}
