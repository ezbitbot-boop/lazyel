// A second reading of the words on a marked line (docs/evidence-markers.md §4.5). The first (../check.mjs)
// sends a line back for words it cannot tie to the marker, and true lines are written in more ways than
// it knows. This one accounts for every figure, time, name and quotation in its own way, and a line it
// finds right is not sent back for its words. It sends nothing back itself.

import { lineAgrees } from './line.mjs';
import { condition, one } from './markers.mjs';
import { otherFile, wrongFile } from './names.mjs';
import { onlyLineNumber, saidOtherwise } from './senses.mjs';
import { shownTo } from './shown.mjs';
import { misplaced } from './swaps.mjs';
import { decimal, includes, number, ordered, same, sumDecimals } from './values.mjs';

const CHOOSING = new Set(['get', 'first', 'last', 'rank', 'min', 'max']);
const EPOCH_MS = { unixs: (n) => n * 1000, unixms: (n) => n, 'cocoa-s': (n) => (n + 978307200) * 1000 };

function holds(row, c) {
  const cell = row.fields[c.field];
  if (cell === undefined) return false;
  if (c.op === '=' || c.op === '!=') return same(cell, c.value) === (c.op === '=');
  if (c.op === '~') return includes(cell, c.value);
  const [a, b] = ordered([cell, c.value]) ?? [NaN, NaN];
  return c.op === '>' ? a > b : c.op === '>=' ? a >= b : c.op === '<' ? a < b : a <= b;
}
// How many rows the evidence holds under fewer of a marker's conditions, and what their column adds up
// to: the whole a count or a sum is part of. The marker's own rows are in `sums` alone.
function wholes(result, marker) {
  const filters = (marker.fields.get('where') ?? []).map(condition).filter(Boolean).slice(0, 4), field = one(marker, 'field'), op = one(marker, 'op');
  const wider = new Set(), sums = [];
  const rows = (result.tables ?? []).flatMap((t) => t.rows);
  if (!['count', 'absence', 'sum', 'avg'].includes(op) || rows.length > 20000) return { wider, sums };
  for (let mask = 0; mask < 1 << filters.length; mask += 1) {
    const kept = rows.filter((r) => filters.every((c, i) => !(mask & (1 << i)) || holds(r, c)));
    if (mask < (1 << filters.length) - 1) wider.add(kept.length);
    const figures = field ? kept.map((r) => decimal(r.fields[field])) : [];
    if (figures.length && figures.every(Boolean)) sums.push(sumDecimals(figures));
  }
  return { wider, sums };
}

// A currency written on the line that nothing the conversation was shown names.
const CURRENCIES = [[/\d\s?(?:천|만|억)?\s?(?:달러|dollars?\b|USD\b)|\$\s?\d/iu, /달러|dollar|USD|\$/i], [/\d\s?(?:천|만|억)?\s?(?:유로|euros?\b|EUR\b)|€\s?\d/iu, /유로|euro|EUR|€/i], [/\d\s?(?:천|만|억)?\s?(?:엔(?!\p{L}{2})|yen\b|JPY\b)/iu, /엔|yen|JPY|¥/i]];
const strangeMoney = (visible, shown) => CURRENCIES.some(([written, named]) => written.test(visible) && !shown.seenText(named));

// The list items a nested item stands under, nearest first.
function above(lines, i, strip) {
  const depth = (raw) => /^\s*/.exec(raw)[0].length, out = [];
  let own = depth(lines[i].raw);
  if (!/^\s*(?:[-*+]|\d+[.)])\s/.test(lines[i].raw)) return out;
  for (let k = i - 1; k >= 0 && own > 0 && lines[k].kind !== 'heading'; k -= 1) {
    if (lines[k].kind === 'text' && depth(lines[k].raw) < own) { own = depth(lines[k].raw); out.push(strip(lines[k].raw)); }
  }
  return out;
}
// The heading, or the line of bold text alone, a line stands under.
function titleOf(lines, i, strip) {
  for (let k = i - 1; k >= 0; k -= 1) if (lines[k].kind === 'heading' || lines[k].kind === 'text' && /^\s*\*\*[^*\n]+\*\*\s*:?\s*$/.test(lines[k].raw)) return strip(lines[k].raw);
  return '';
}

// What line `i` says beside what its markers verified: 'right' where every value it writes is accounted
// for, 'otherwise' where one is another value, 'open' where that cannot be told,
// 'beside' where a figure stands beside another name, 'compared' where the row it was asked about is told whole and compared with others that are named, 'doubtful' where it may be said otherwise than the evidence has it, 'unwritten' where the words a marker verified are not among the line's, 'unknown' where it writes something this reading has no account of, 'numbered' where that is only the number of the row's line, 'unsure' where it may be said otherwise as well. `results` are the
// first reading's (evaluate), one a marker.
export function secondReading({ visible, raw, results, markers, store, before, facts, lines, i, strip }) {
  const own = (result) => {
    const { marker } = result, toMs = EPOCH_MS[one(marker, 'conv')];
    const of = (one(marker, 'of') ?? '').split(',').map((id) => facts.get(id.trim())).filter((f) => f && !f.open);
    for (const ref of (one(marker, 'src') ?? '').split(',')) {
      const { item } = store.find(ref.trim(), before);
      for (const table of item ? store.tablesOf(item) : []) origins.set(table, item.path ?? item.operands?.[0] ?? '');
    }
    return { ...result, ...wholes(result, marker), of, instants: toMs ? (result.rows ?? []).map((r) => number(r.fields[one(marker, 'field')])).filter((n) => n !== null).map(toMs) : [] };
  };
  const origins = new Map(), read = results.map(own);
  const chosen = read.flatMap((r) => (CHOOSING.has(one(r.marker, 'op') ?? 'get') ? r.rows ?? [] : []));
  const shown = shownTo(store, before, facts);
  const differs = lineAgrees(visible, read, markers, shown, { parents: above(lines, i, strip), title: titleOf(lines, i, strip), fileOf: (t) => origins.get(t) ?? '' });
  if (differs?.unknown) return differs.unsure ? 'unsure' : onlyLineNumber(visible, read) ? 'numbered' : 'unknown';
  if (differs?.beside) return differs.compared ? 'compared' : 'beside';
  if (differs?.block || misplaced(raw, markers, read, strip) || wrongFile(visible, markers, chosen, store, before)) return 'otherwise';
  const elsewhere = otherFile(visible, markers, read.flatMap((r) => (r.rows ?? []).slice(0, 2000)), store, before);
  // `a.jpg, c.jpg 2개에 없음` beside markers on other files.
  if (elsewhere && markers.every((m) => one(m, 'op') === 'absence')) return 'otherwise';
  if (strangeMoney(visible, shown)) return 'otherwise';
  if (differs?.unwritten) return 'unwritten';
  if (differs?.doubtful) return 'doubtful';
  return differs || elsewhere ? 'open' : 'right';
}

// What a line that both readings are content with says its figures are of, where that is not what its
// markers stand on (senses.mjs): a few words for a person, or null. `whole`: the line speaks for all.
export function otherSense({ visible, results, store, before, facts, lines, i, strip, whole }) {
  const recordsOf = (file) => {
    const hit = store.readsOf(file, before).at(-1), [table] = hit && !hit.item.partial && !hit.item.truncated ? store.tablesOf(hit.item) : [];
    return table?.kind === 'csv' && !table.unsure ? table.rows.length : null;
  };
  return saidOtherwise(visible, results, { whole, above: [...above(lines, i, strip), titleOf(lines, i, strip)].join(' '), recordsOf, seenText: (form) => shownTo(store, before, facts).seenText(form) });
}
