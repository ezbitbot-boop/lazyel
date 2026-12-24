// Figures, digests and names of a line that changed places (docs/evidence-markers.md §4.5): each is the
// evidence's, beside the name of another.

import { one, condition } from './markers.mjs';
import { PROSE_COLUMN, isName, placesOf, wordIn } from './names.mjs';
import { isDigest } from './shown.mjs';
import { isTime } from './times.mjs';
import { canon, decimal, lineValues, number, same, sameDecimal, text } from './values.mjs';

const amount = (n) => decimal(String(n.scaled ?? n.text));
// A digest in full or in part: `33b08812`, `33b0…29d5`, `9f86…`.
export const HEX_PART = /(?<![0-9A-Za-z])(?:([0-9a-fA-F]{2,64})(?:…|\.{3})([0-9a-fA-F]{2,64})?|([0-9a-fA-F]{6,128}))(?![0-9A-Za-z])/g;
export const partOf = (m, digest) => { const d = text(digest).toLowerCase(), [, head, tail, whole] = m.map?.((v) => v?.toLowerCase()) ?? []; return whole ? d.startsWith(whole) || d.endsWith(whole) : d.startsWith(head) && (!tail || d.endsWith(tail)); };
export const hexParts = (line) => [...line.matchAll(HEX_PART)].filter((m) => m[3] === undefined || /\d/.test(m[3]) && /[a-f]/i.test(m[3]));

// The names a line may put its figures under: [{ at, end, own, owner }], in the order they stand.
function labelsOf(line, ctx, groups) {
  const labels = [], singles = ctx.facts.filter((f) => f.v !== null && f.chooses && f.r.rows?.length === 1);
  const add = (word, own, owner) => { if (word.length >= 1) for (const at of placesOf(line, word)) labels.push({ at, end: at + word.length, own, owner }); };
  const rows = [...new Set(ctx.rows)];
  // `1번은 …, 2번은 …` where the markers chose the rows by those numbers.
  const byKey = singles.flatMap((f) => (f.marker.fields.get('key') ?? []).map((k) => [k.slice(k.indexOf(':') + 1), f])).filter(([k]) => /^\d{1,6}$/.test(k));
  if (new Set(byKey.map(([k]) => k)).size > 1 && new Set(byKey.map(([, f]) => f.r.rows[0])).size === new Set(byKey.map(([k]) => k)).size) {
    for (const [k, f] of byKey) for (const m of line.matchAll(new RegExp(`(?<![\\d.,])${k}번(?!째)`, 'gu'))) labels.push({ at: m.index, end: m.index + m[0].length, own: Object.values(f.r.rows[0].fields), owner: k });
  }
  if (groups.length > 1) for (const g of groups) add(text(g.name), [g.v], g.name);
  else if (rows.length > 1) {
    for (const row of rows) for (const [column, cell] of Object.entries(row.fields)) {
      const name = text(cell);
      if (PROSE_COLUMN.test(column) || !isName(name) && !(/^\d{3,}$/.test(name) && !singles.some((f) => same(f.v, name)))) continue;
      const holders = rows.filter((r) => Object.values(r.fields).some((v) => text(v) === name));
      // With the amounts said in the row's words (`257만 원으로 되어 있는데`).
      const own = holders.flatMap((r) => Object.values(r.fields)).flatMap((v) => (number(v) === null && text(v).length >= 4 && !isTime(v) && !isDigest(v) ? lineValues(v).numbers.map((n) => String(n.scaled ?? n.text)) : [v]));
      if (holders.length < rows.length) add(name, own, holders.map((r) => rows.indexOf(r)).join());
    }
  } else if (rows.length === 1) {
    for (const [column, cell] of Object.entries(rows[0].fields)) if (number(cell) !== null && /^[\p{L}_][\p{L}\p{N}_ ]*/u.test(column) && column.length > 1) add(column.replace(/\s*[(（].*$/, ''), [cell], column);
  } else {
    // `region=서울` 3, `region=대구` 2: counts told apart by one condition.
    const by = ctx.facts.filter((f) => f.v !== null && !f.chooses).map((f) => ({ f, on: (f.marker.fields.get('where') ?? []).map(condition).filter((c) => c?.op === '=') }));
    if (by.length > 1 && by.every(({ on }) => on.length)) for (const { f, on } of by) for (const c of on) {
      if (isName(text(c.value)) && !by.every((o) => o.on.some((x) => same(x.value, c.value)))) add(text(c.value), by.filter((o) => o.on.some((x) => same(x.value, c.value))).map((o) => o.f.v), text(c.value));
    }
  }
  return { labels: labels.sort((a, b) => a.at - b.at), all: groups.length > 1 ? groups.map((g) => g.v) : rows.length ? rows.flatMap((r) => Object.values(r.fields)) : ctx.facts.map((f) => f.v) };
}

// Two figures of the line changed places: the figure right after a name is another name's and not its
// own. Where the line puts its figures first the same is read the other way.
// null, 'swapped' where a figure stands under another's name, 'exchanged' where two stand under each other's.
export function swapped(line, numbers, { kinds, is, groups }, ctx) {
  const { labels, all } = labelsOf(line, ctx, groups);
  if (new Set(labels.map((l) => l.owner)).size < 2) return null;
  const values = all.filter((v) => v !== undefined && v !== null && number(v) !== null);
  const figures = numbers.filter((n) => ['claim', 'row'].includes(kinds.get(n)) && !labels.some((l) => n.index >= l.at && n.index < l.end) && !/^\s?(?:원|건|개|명)?\s?(?:더\s)?(?:많|적|차이|크|작|높|낮|more|less|fewer)/iu.test(line.slice(n.end)));
  if (!figures.length) return null;
  const fits = (n, l) => l.own.some((v) => is(n, v));
  const pairs = (forward) => labels.flatMap((l, i) => {
    const other = forward ? labels.slice(i + 1).find((o) => o.owner !== l.owner) : labels.slice(0, i).findLast((o) => o.owner !== l.owner);
    const inside = figures.filter((n) => (forward ? n.index >= l.end && (!other || n.index < other.at) : n.end <= l.at && (!other || n.index >= other.end)));
    return inside.length ? [[inside.at(forward ? 0 : -1), l, inside]] : [];
  });
  const wrong = (list) => list.length > 1 && list.some(([n, l, inside]) => !inside.some((m) => fits(m, l)) && values.some((v) => is(n, v)));
  // `서울·부산·대구는 각각 1건, 2건, 3건`.
  const listed = figures.filter((n) => n.index >= labels.at(-1).end);
  if (/각각|순(?:이|으|서|$)/u.test(line) && listed.length === labels.length && listed.length === figures.length) return listed.some((n, i) => !fits(n, labels[i])) ? 'exchanged' : null;
  const labelFirst = labels[0].at < figures[0].index && figures.at(-1).index > labels.at(-1).at;
  if (!wrong(pairs(true)) || !(labelFirst || wrong(pairs(false)) || pairs(false).length < 2)) return null;
  const under = (a, b) => !a[2].some((n) => fits(n, a[1])) && a[2].some((n) => fits(n, b[1]));
  return [pairs(true), pairs(false)].some((list) => list.some((a) => list.some((b) => a[1].owner !== b[1].owner && under(a, b) && under(b, a)))) ? 'exchanged' : 'swapped';
}

// A digest under the name of a file it is not of, or called by an algorithm of another length.
const ALGORITHM = [[/\bMD5\b/iu, 32], [/\bSHA-?1\b/iu, 40], [/\bSHA-?256\b/iu, 64], [/\bSHA-?512\b/iu, 128]];
export function digestsDiffer(line, ctx) {
  const rows = ctx.rows.map((r) => ({ names: Object.values(r.fields).map((v) => text(v)).filter((v) => isName(v)), digests: Object.values(r.fields).filter(isDigest) })).filter((r) => r.digests.length);
  const parts = hexParts(line).filter((m) => rows.some((r) => r.digests.some((d) => partOf(m, d))));
  if (parts.length && new Set(ctx.rows).size > 1) {
    const labels = rows.flatMap((r) => r.names.flatMap((name) => placesOf(line, name).map((at) => ({ at, r }))));
    for (const m of parts) {
      // Only the first digest after a name stands under it.
      const before = labels.filter((l) => l.at < m.index).sort((a, b) => b.at - a.at)[0];
      if (before && !parts.some((o) => o.index > before.at && o.index < m.index) && !rows.filter((r) => labels.some((l) => l.at === before.at && l.r === r)).some((r) => r.digests.some((d) => partOf(m, d)))) return true;
    }
  }
  const named = ALGORITHM.filter(([re]) => re.test(line)).map(([, length]) => length), lengths = new Set(rows.flatMap((r) => r.digests.map((d) => text(d).length)));
  return named.length === 1 && lengths.size === 1 && !lengths.has(named[0]);
}

// `A에서 B로 간` where the row's columns say it went from B to A.
const FROM = /^(?:from|sender|src|source|payer|보낸|출금|송금인|지급자|발신)/iu, TO = /^(?:to|receiver|recipient|dst|dest|payee|받는|받은|입금|수취인|수신)/iu;
export function reversed(line, rows) {
  if (rows.length !== 1) return false;
  const cell = (re) => { const hits = Object.entries(rows[0].fields).filter(([c]) => re.test(c)).map(([, v]) => text(v)).filter(Boolean); return hits.length === 1 && hits[0].length >= 2 ? hits[0] : null; };
  const from = cell(FROM), to = cell(TO);
  if (!from || !to || from === to) return false;
  const followed = (name, re) => placesOf(line, name).some((at) => re.test(line.slice(at + name.length)));
  return followed(to, /^\s?(?:에서|이|가|은|는)(?![가-힣])/u) && followed(from, /^\s?(?:으로|로|에게|께)(?![가-힣])(?!\s*(?:서\s*)?받)/u) && !followed(from, /^\s?(?:에서|이|가|은|는)(?![가-힣])/u);
}

// `A-2210으로 들어온 48건` where the count is of what left A-2210.
export function wrongSide(line, conditions) {
  return conditions.some((c) => c.op === '=' && text(c.value).length > 1 && placesOf(line, text(c.value)).some((at) => {
    const rest = line.slice(at + text(c.value).length);
    return FROM.test(c.field) && /^(?:으로|로|에게|이|가)\s*(?:들어온|입금된|받은|받았)/u.test(rest) || TO.test(c.field) && /^(?:에서|이|가)\s*(?:나간|출금된|보낸|보냈)/u.test(rest);
  }));
}

// Markers written each after its own clause (`A에 3월 2일 [fact …], B에 4월 1일 [fact …]`) answer
// each for the clause before it: a marker's figure or time written only in another marker's
// clause is the two swapped, and so is a name of its row that only another's clause holds. Markers
// that all stand together at the end answer for the line.
export function misplaced(raw, markers, results, strip) {
  if (markers.length < 2) return false;
  const order = markers.map((m, k) => ({ m, r: results[k] })).sort((a, b) => a.m.start - b.m.start);
  let from = 0;
  const clauses = order.map(({ m }) => { const clause = strip(raw.slice(from, m.start)); from = m.end; return clause; });
  if (clauses.slice(1).some((clause) => !/[\p{L}\p{N}]/u.test(clause))) return false;
  const holds = (clause, value) => {
    if (isDigest(value)) return hexParts(clause).some((m) => partOf(m, value));
    const { numbers, stamps } = lineValues(clause);
    if (number(value) !== null) return numbers.some((n) => amount(n) && sameDecimal(amount(n), decimal(value)));
    return stamps.some((s) => same(value, s) || canon(value).includes(canon(s)));
  };
  // What a marker's clause may call its rows by.
  const namesOf = ({ m, r }) => [...(r.rows?.length === 1 && !(m.fields.get('where') ?? []).length ? Object.entries(r.rows[0].fields).filter(([column]) => !PROSE_COLUMN.test(column)).map(([, v]) => text(v)).filter((v) => isName(v) || /^\d{3,}$/.test(v) && !same(v, r.value ?? '')) : []),
    ...(m.fields.get('where') ?? []).map(condition).filter((c) => c?.op === '=' && isName(text(c.value))).map((c) => text(c.value))];
  return order.some((o, k) => {
    const value = o.r.value;
    if (value !== undefined && (number(value) !== null || isTime(value) || isDigest(value)) && !holds(clauses[k], value) && clauses.some((clause, j) => j !== k && holds(clause, value))) return true;
    const own = namesOf(o), foreign = order.filter((x) => x.r !== o.r).flatMap(namesOf).filter((name) => !own.includes(name));
    return own.length > 0 && !own.some((name) => wordIn(clauses[k], name)) && foreign.some((name) => wordIn(clauses[k], name)) && clauses.some((clause, j) => j !== k && own.some((name) => wordIn(clause, name)));
  });
}
