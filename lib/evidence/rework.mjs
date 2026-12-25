// The figures of a report's tables, held against the sources they were taken from (material.mjs), for `evidence
// lines` and the receipt: Stop does not ask it. A column is held against what the sources give for the names of
// its rows under the one condition nearly all its rows agree with, and a cell is told only where the others come
// out. Where two readings fit as well and differ, nothing is said: a right line called wrong is worse than a
// wrong one missed.

import { join, relative } from 'node:path';
import { allowedEvidenceName } from '../guards/csv-parity.mjs';
import { withoutMarkers } from './judge.mjs';
import { CODE, readMaterial } from './material.mjs';
import { requestPeriod } from './period.mjs';
import { canon, koNumber, koStep } from './values.mjs';

const KST = 9 * 3600000, WORK_MAX = 4e5, ROWS_FEW = 8000;
const plain = (s) => withoutMarkers(s).replace(/\*\*|__/g, '').replace(/−/g, '-').normalize('NFC');
const TOTAL_ROW = /합계|총계|총합|소계|평균|^\s*(?:계|전체|총|total|sum|all|average)\s*$/iu;
const SOME = /제외|빼|뺀|상위|하위|일부|이외|나머지|발췌|예시|생략|주요|대표|중략|이상|이하|초과|미만|중복|고유|합집합|다건|여러|불일치|차이가|\b(?:top|partial|excerpt|sample|only|except|exclud\w*|distinct|unique)\b/iu;
const ORDINAL = /^(?:#|번호|순번|순위|연번|no\.?|rank|위)$/iu;
const comma = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const near = (a, b) => Math.abs(a - b) < 1e-6;

// `$1,234.50`, `23대`, `1,200원 (추정)`: a cell that is one figure, as it is written.
const FIGURE = /^[$€£¥₩]?\s?([-+]?)[$€£¥₩]?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*([^\d\s,.][^\d,]{0,11})?$/u;
function figure(raw) {
  const s = raw.replace(/`/g, '').replace(/\s*\([^()]*\)\s*$/, '').trim(), m = FIGURE.exec(s);
  if (m && !/^(?:[십백천]?[만억]|천)/u.test(m[4] ?? '')) return { n: Number(`${m[1] === '-' ? '-' : ''}${m[2].replace(/,/g, '')}${m[3] ?? ''}`), dec: (m[3] ?? '.').length - 1, s };
  const n = koNumber(s);
  // `57만` is written to the ten thousands: four places before the point.
  return n === null ? null : { n, dec: -Math.round(Math.log10(koStep(s))), s };
}
const STAMP = /\d{4}-\d{1,2}-\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?(?:\s*(?:Z|UTC|KST|\+\d\d:?\d\d))?/g;
function moment(raw) {
  const s = raw.replace(/`/g, '').replace(/[()]/g, ' ').trim(), m = /^(\d{4}-\d{1,2}-\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?)\s*(Z|UTC|KST|\+\d\d:?\d\d)?$/.exec(s);
  return m ? { clock: canon(m[1]), utc: /^(?:Z|UTC)$/.test(m[2] ?? ''), s: m[0] } : null;
}
const wall = (ms, utc = false) => new Date(ms + (utc ? 0 : KST)).toISOString().slice(0, 19).replace('T', ' ');
// A time without its zone may be on either clock.
const tells = (m, ms) => wall(ms, m.utc).startsWith(m.clock) || !/KST/.test(m.s) && wall(ms, true).startsWith(m.clock);

function cellOf(raw) {
  const s = raw.replace(/`/g, '').trim(), time = moment(raw), fig = time ? null : figure(raw);
  return time ? { time, s } : fig ? { ...fig, s } : { s, none: /^(?:[-–—]|없음|null|n\/a|미확인|해당\s*없음|)$/iu.test(s) };
}

function linesOf(text) {
  // A query or a program in the report states nothing.
  let fenced = false;
  return text.split(/\r?\n/).map((l) => { if (!/^\s*(?:```|~~~)/.test(l)) return fenced ? '' : plain(l); fenced = !fenced; return ''; });
}
const split = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

// Every table with a heading and rows, its closing rows apart.
function tablesIn(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*\|/.test(lines[i]) || !/^\s*\|[\s:|-]+$/.test(lines[i + 1] ?? '')) continue;
    const head = split(lines[i]).map((h) => h.replace(/`/g, '')), rows = [];
    let k = i + 2;
    for (; k < lines.length && /^\s*\|/.test(lines[k]); k++) rows.push({ i: k, c: split(lines[k]) });
    const totals = rows.filter((r) => TOTAL_ROW.test((r.c[0] ?? '').replace(/`/g, ''))), body = rows.filter((r) => !totals.includes(r));
    if (body.length) out.push({ head, body, totals, cells: head.map((_, c) => body.map((r) => cellOf(r.c[c] ?? ''))) });
    i = k - 1;
  }
  return out;
}
const FIGURES = /(?<![\p{L}\p{N}_.,:-]|\d[./])([-+]?[$€£¥₩]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s?[십백천]?[만억](?:\s?\d[\d,]*)?)?)(?![\d:]|[-/]\d|\.\d|,\d{3})\s?([%℃]|°C|\p{L}{1,4})?/gu;
const blankOut = (s, re) => s.replace(re, (m) => ' '.repeat(m.length));
// The figures of a piece of text.
function figuresIn(text) {
  const s = blankOut(blankOut(text.replace(/`/g, ' '), /[\p{L}\p{N}_ .-]*\.(?:txt|csv|tsv|jsonl?|log):\d+/gu), STAMP);
  return [...blankOut(s, CODE).matchAll(FIGURES)].map((m) => figure(m[1].trim())?.n).filter((n) => n !== undefined);
}

// The value of column `c` a cell names, or null.
function keyOf(c, s, head = '') {
  const t = s.trim();
  if (!t || t.length > 80) return null;
  if (c.kind === 'number') {
    const m = /^(\d+)\s*(\p{L}{0,3})$/u.exec(t);
    return m && (m[2] || /^(?:1[89]|2[01])\d\d$/.test(m[1]) || head.toLowerCase() === c.name.toLowerCase()) && c.has(m[1]) && c.index.size <= 60 ? m[1] : null;
  }
  if (c.has(t)) return t;
  const bare = t.replace(/\s*\([^()]*\)\s*$/, ''), gloss = /\(([^()]+)\)\s*$/.exec(t)?.[1], codes = [...new Set(t.match(CODE) ?? [])];
  for (const x of [bare, gloss, codes.length === 1 ? codes[0] : null, /\.\w{2,5}$/.test(t) ? t.split('/').pop() : null]) if (x && c.has(x)) return x;
  return null;
}
const keyed = (c) => c.kind === 'text' || c.kind === 'number';

// Rounded, or cut off at a unit of 만 or 억.
const fits = (cell, v) => v !== null && (Math.abs(cell.n - v) <= (Number.isInteger(v) && !cell.dec ? 1e-6 : 0.5000001 * 10 ** -cell.dec) || cell.dec < 0 && Math.trunc(v * 10 ** cell.dec) === Math.round(cell.n * 10 ** cell.dec));
const digitsOf = (cell) => Math.min(6, String(Math.abs(cell.n)).replace('.', '').replace(/^0+/, '').replace(cell.dec > 0 ? /$^/ : /0+$/, '').length || 0.2);
// A digit written wrong, or two beside each other exchanged.
function slip(a, b, dec) {
  const written = (v) => (dec < 0 ? Math.abs(v) * 10 ** dec : Math.abs(v)).toFixed(Math.max(dec, 0)), x = written(a), y = written(b);
  if (x.length !== y.length || x === y) return false;
  const off = [...x].map((d, k) => (d === y[k] ? -1 : k)).filter((k) => k >= 0);
  return off.length === 1 || off.length === 2 && off[1] - off[0] <= 2 && x[off[0]] === y[off[1]] && x[off[1]] === y[off[0]];
}

// The rows of a source the request is about: by its period on each column of times. The
// last is every row.
function scopesOf(S, period) {
  const out = [];
  if (period) for (const c of S.times) out.push({ name: c.name, test: (i) => { const ms = c.at(i); return ms !== null && ms >= period.from.at(-1) && ms < period.to.at(-1); } });
  return [...out, { name: null, test: null }];
}

const HOW = ['sum', 'max', 'min', 'mean', 'first', 'last'];
// What each group of rows comes to: `{ how, name, kind, values, cost }`, `count` and each column every way.
function* aggregates(S, K, groups, want, names = true, just = null) {
  // The last record of each by its time; of two at one moment the one that stands later.
  const [when] = S.times, ends = when && groups.some((g) => g.length > 1) ? groups.map((g) => { let at = -1, best = -Infinity; for (const i of g) { const ms = when.at(i); if (ms !== null && ms >= best) { best = ms; at = i; } } return at; }) : null;
  if (want.number && !just) yield { how: 'count', name: '', kind: 'number', values: groups.map((g) => g.length), cost: 0 };
  for (const f of just ? [just] : S.columns.values()) {
    if (f === K || f.kind === 'empty') continue;
    if (ends && (f.kind === 'number' ? want.number : f.kind === 'time' ? want.time : want.text)) {
      const values = ends.map((i) => (i < 0 ? null : f.at(i)));
      yield { how: 'final', name: f.name, kind: f.kind, values, cost: 0.4 };
    }
    if (f.kind === 'number' && want.number) {
      const stats = groups.map((g) => { let n = 0, sum = 0, max = -Infinity, min = Infinity, first = null, last = null; for (const i of g) { const v = f.at(i); if (v === null) continue; n += 1; sum += v; if (v > max) max = v; if (v < min) min = v; first ??= v; last = v; } return n ? { n, sum, max, min, mean: sum / n, first, last } : { n: 0, sum: 0, max: null, min: null, mean: null, first: null, last: null }; });
      for (const how of HOW) yield { how, name: f.name, kind: 'number', values: stats.map((s) => s[how]), cost: how === 'sum' ? 0.1 : how === 'first' || how === 'last' ? 0.5 : 0.3 };
      if (stats.some((s, k) => s.n < groups[k].length)) yield { how: 'filled', name: f.name, kind: 'number', values: stats.map((s) => s.n), cost: 0.6 };
    } else if (f.kind === 'time' && want.time) {
      for (const how of ['first', 'last']) yield { how, name: f.name, kind: 'time', cost: 0.3, values: groups.map((g) => { let v = null; for (const i of g) { const ms = f.at(i); if (ms !== null && (v === null || (how === 'first' ? ms < v : ms > v))) v = ms; } return v; }) };
    } else if (f.kind === 'text' && names && (want.number || want.text)) {
      const sets = groups.map((g) => { const s = new Set(); if (g.length <= 500) for (const i of g) { const v = f.cell(i); if (v !== null && v !== undefined && v !== '') s.add(v); } return s; });
      if (want.number) yield { how: 'distinct', name: f.name, kind: 'number', values: sets.map((s) => s.size), cost: 0.8 };
      if (want.text) yield { how: 'only', name: f.name, kind: 'text', values: sets.map((s) => (s.size === 1 ? String([...s][0]).trim() : null)), cost: 0.3 };
    }
  }
}

// Most ways do not fit: three cells tell, before anything is made for it.
function hopeless(cells, keys, h) {
  const { values } = h;
  let off = 0;
  for (let k = 0; k < values.length; k++) {
    const cell = cells[k], v = values[k];
    if (cell.none || keys[k] === null || v === null && cell.n === 0) continue;
    if (v !== null && cell.n !== undefined && Math.abs(cell.n - v) <= (cell.dec ? (cell.dec < 0 ? 1 : 0.5000001) * 10 ** -cell.dec : 0.5)) continue;
    if ((off += 1) > 2) return true;
  }
  return false;
}
// How cells agree with values: what is right, what is not, and what a wrong one would have been.
function fit(cells, keys, h) {
  if (h.kind === 'number' && hopeless(cells, keys, h)) return null;
  const right = [], wrong = [], seen = new Map();
  let evidence = 0;
  for (const [k, cell] of cells.entries()) {
    const v = h.values[k];
    if (cell.none || keys[k] === null || v === null && cell.n === 0) continue;
    if (h.kind === 'number' ? cell.n === undefined : h.kind === 'time' ? !cell.time : cell.n !== undefined || cell.time) { if (h.kind === 'text' || cell.s) wrong.push(k); continue; }
    if (v !== null && (h.kind === 'number' ? fits(cell, v) : h.kind === 'time' ? tells(cell.time, v) : cell.s === v)) {
      right.push(k);
      const worth = h.kind === 'number' ? digitsOf(cell) : h.kind === 'time' ? 5 : 1.2, had = seen.has(v);
      seen.set(v, true);
      evidence += had ? worth * 0.2 : worth;
    } else wrong.push(k);
    if (wrong.length > 2) return null;
  }
  return right.length > 1 && wrong.length < right.length || wrong.length === 2 && (right.length && cells.length > 2 || h.how === 'count' || h.how === 'sum') ? { right, wrong, evidence } : null;
}

export function reworked({ text, request, material, outputs = [], deadline = Infinity }) {
  const said = new Map(), period = requestPeriod(request);
  // `off`: by how much each figure told of the line misses, whichever of them is shown.
  const tell = (i, words, why, right, off) => { const had = said.get(i); if (had) had.off.push(off); else said.set(i, { line: i + 1, said: words, why, right, off: [off] }); };
  const late = () => Date.now() > deadline;
  const { tables: sources, texts } = material;
  let spent = 0;
  const plans = new Map();
  // What the column a fit found comes to for other groups of rows.
  const comes = (x, groups) => {
    if (x.h.how === 'count') return groups.map((g) => g.length);
    for (const h of aggregates(x.link.S, x.link.K, groups, { number: true }, true, x.link.S.columns.get(x.h.name))) if (h.how === x.h.how) return h.values;
    return groups.map(() => null);
  };

  // Whether a source or an output has this figure on a line or a row of this name.
  const spoken = [...texts.values()].filter((t) => t.length < 4e6);
  const beside = (list, name, n) => list.some((t) => {
    const forms = [comma(Math.abs(n)), String(Math.abs(n))], may = (l) => forms.some((f) => l.includes(f)) || /[천만억]/u.test(l);
    for (let at = t.indexOf(name); at >= 0; at = t.indexOf(name, at + 1)) { const a = t.lastIndexOf('\n', at) + 1, b = t.indexOf('\n', at), l = t.slice(a, b < 0 ? t.length : b); if (l.length < 4000 && may(l) && figuresIn(l).some((v) => near(Math.abs(v), Math.abs(n)))) return true; if (b < 0) return false; at = b - 1; } return false; });
  const inRows = (name, n) => sources.some((S) => [...S.columns.values()].some((K) => K.kind === 'text' && (K.base || K.size < 20000) && K.has(name) && K.rowsFor([name])[0].slice(0, 2000).some((i) => [...S.columns.values()].some((f) => f.kind === 'number' && f.at(i) !== null && near(Math.abs(f.at(i)), Math.abs(n))))));
  const known = (name, n) => beside(spoken, name, n) || inRows(name, n);
  const printed = (name, n) => beside(outputs, name, n);

  for (const t of tablesIn(linesOf(text))) { if (late()) break; calibrate(t); }
  return [...said.values()];

  // Whether a source can tell a column at all: times where it has times, words where it has those words.
  function told(S, { list, kind }) {
    if (kind === 'number') return true;
    if (kind === 'time') return S.times.length > 0;
    const words = list.filter((x) => !x.none && x.n === undefined && !x.time);
    return [...S.columns.values()].some((c) => c.kind === 'text' && words.filter((x) => c.has(x.s)).length * 2 >= words.length);
  }
  function calibrate(t) {
    const open = t.cells.map((list, c) => ({ list, c, kind: ['number', 'time', 'text'].map((kind) => ({ kind, n: list.filter((x) => (kind === 'number' ? x.n !== undefined : kind === 'time' ? x.time : !x.none && x.n === undefined && !x.time)).length })).sort((a, b) => b.n - a.n)[0].kind })).filter(({ list, c }) => !ORDINAL.test(t.head[c]) && list.filter((x) => !x.none).length > 1), best = new Map(), seen = new Set(), searches = [];
    for (const S of sources) for (const K of S.columns.values()) {
      if (S.said && K.name === 'tag' || !keyed(K)) continue;
      for (const { list, c: k } of open) {
        if (k > 3) continue;
        const keys = list.map((x) => keyOf(K, x.s, t.head[k])), hits = keys.filter((x) => x !== null).length;
        if (hits < 2 || hits < keys.length * 0.8 || new Set(keys.filter((x) => x !== null)).size !== hits) continue;
        searches.push(search(t, S, K, k, keys, open.filter((x) => x.c !== k && told(S, x)), best, seen));
      }
    }
    // The plain ways of every source before the narrower ones of any: most columns come out at the first look.
    for (let left = searches; left.length;) left = left.filter((one) => !one.next().done);
    for (const [c, list] of best) settle(t, c, list);
  }

  // Holds the open columns against one source; it halts after each phase of `waysOf`.
  function* search(t, S, K, k, keys, open, best, seen) {
    const groups = K.rowsFor(keys), size = groups.reduce((n, g) => n + g.length, 0), scopes = scopesOf(S, period);
    // A column that comes out whole is not looked for any further.
    const left = () => { open = open.filter(({ c }) => !(best.get(c) ?? []).some((x) => !x.wrong.length && x.net >= 3)); return open.length > 0; };
    if (!left()) return;
    // Another column with the same names on the same rows.
    const id = groups.map((g) => `${g.length}:${g[0]}:${g.at(-1)}`).join();
    if (seen.has(`${S.name} ${k} ${id}`)) return;
    seen.add(`${S.name} ${k} ${id}`);
    const link = { S, K, k, keys, groups };
    // Tables of the same names are looked up in the same rows: what those come to is worked out once.
    const plan = plans.get(`${S.name} ${K.name} ${id}`) ?? { ways: [], more: waysOf(S, K, groups, size, scopes) };
    plans.set(`${S.name} ${K.name} ${id}`, plan);
    for (let n = 0, phase = 0; ; n++) {
      if (n === plan.ways.length) { const next = plan.more.next(); if (next.done) return; plan.ways.push(next.value); }
      const way = plan.ways[n], { scope, chosen, rows } = way;
      if (way.phase !== phase) { yield; if (!left() || late()) return; phase = way.phase; }
      const cost = 1.5 + chosen.reduce((sum, x) => sum + (x.asked ? 0.8 : 1.8), 0) + (scope.test || scopes.length === 1 ? 0 : 0.7);
      // A name without rows comes to nothing: a column that has something there for three of them is not this one.
      const bare = [...rows.keys()].filter((k) => !rows[k].length && keys[k] !== null), able = bare.length < 3 ? open : open.filter(({ list }) => bare.filter((k) => !list[k].none && list[k].n !== 0).length < 3);
      for (const kind of ['number', 'time', 'text']) {
        if (!able.some((x) => x.kind === kind)) continue;
        way[kind] ??= [...aggregates(S, K, rows, { [kind]: true }, chosen.length < 2)];
        for (const h of way[kind]) for (const { list, c, kind: own } of able) {
          if (own !== kind) continue;
          const f = fit(list, keys, h);
          if (!f || f.evidence - cost - h.cost < -1) continue;
          if (!best.has(c)) best.set(c, []);
          best.get(c).push({ ...f, h, link, scope, chosen, rows, cost: cost + h.cost, net: f.evidence - cost - h.cost });
        }
      }
    }
  }

  // The ways rows of a source may be chosen for these names: `{ scope, chosen, rows, phase }`, the plain ones first.
  // It ends where the work would grow past its bounds.
  function* waysOf(S, K, groups, size, scopes) {
    let work = 0, phase = 0;
    const chosenFrom = (rows, { c, v }) => rows.map((g) => g.filter((i) => c.cell(i) === v)), count = (rows) => rows.reduce((n, g) => n + g.length, 0);
    const way = (scope, chosen, rows) => { const n = count(rows) * (S.columns.size + 2); work += n; spent += n; return { scope, chosen, rows, phase }; };
    // Values of few kinds that rows may be chosen by, and of any others those the request itself names (`asked`).
    const ASKED = (v) => String(v).length > 2 && request.includes(v);
    const kindsOf = (rows) => {
      const one = [];
      for (const c of S.columns.values()) {
        if (c === K || c.kind === 'time' || c.kind === 'empty') continue;
        const kinds = new Set();
        for (const g of rows) for (const i of g) { const v = c.cell(i); if (v !== null && v !== undefined && v !== '' && kinds.add(v).size > 12 && c.kind !== 'text') break; }
        if (kinds.size > 12 && c.kind !== 'text' || kinds.size < 2) continue;
        for (const v of kinds) { const asked = c.kind === 'text' && ASKED(v); if (kinds.size <= 12 || asked && kinds.size < 200) one.push({ c, v, asked }); }
      }
      return one.sort((a, b) => b.asked - a.asked);
    };
    const within = (scope, rows) => (scope.test ? rows.map((g) => g.filter(scope.test)) : rows), sign = (rows) => rows.map((g) => `${g.length}:${g[0]}`).join();
    // First what the request keeps to by a word of its own (`label = 'Q7'`), told from the small table it stands in.
    const bases = [], known = new Set([sign(groups)]);
    for (const c of S.columns.values()) {
      const small = c.base ?? (S.said && c.name === 'tag' ? c : null);
      if (!small || c === K || c.kind !== 'text' || small.index.size > 60) continue;
      for (const v of small.index.keys()) if (ASKED(v)) { const a = { c, v, asked: true }, rows = chosenFrom(groups, a), id = sign(rows); if (count(rows) && !known.has(id)) { known.add(id); bases.push({ chosen: [a], rows }); } }
    }
    if (size <= ROWS_FEW || !bases.length) bases.push({ chosen: [], rows: groups });
    for (const { chosen, rows } of bases) {
      for (const scope of scopes) { const own = within(scope, rows); if (count(own)) yield way(scope, chosen, own); }
      phase += 1;
      const one = count(rows) > ROWS_FEW ? [] : kindsOf(rows).filter((x) => !chosen.some((y) => y.c === x.c));
      for (const a of one) {
        const some = chosenFrom(rows, a);
        for (const scope of scopes) {
          if (work > WORK_MAX || spent > 6 * WORK_MAX) return;
          const own = within(scope, some);
          if (!count(own)) continue;
          yield way(scope, [...chosen, a], own);
        }
      }
      phase += 1;
    }
  }

  // Whether the figure is what the name has once the records outside the period are counted too.
  function outside(x, k, cell) {
    const g = x.scope.test ? x.link.groups[k].filter((i) => x.chosen.every(({ c, v }) => c.cell(i) === v)) : [];
    return g.length > 0 && fits(cell, comes(x, [g])[0]);
  }

  // Whether the total row, or two other cells of the row, come out with the figure put right and not without it.
  function borne(t, c, k, right) {
    const n = t.cells[c][k].n, off = (a, b) => Math.abs(a - b) > 1e-6, rest = t.cells[c].reduce((s, x) => s + (x.n ?? 0), 0) - n;
    const total = t.totals.length === 1 ? cellOf(t.totals[0].c[c] ?? '').n : undefined;
    if (total !== undefined && !off(total, rest + right) && off(total, rest + n)) return 3;
    const row = t.cells.map((l) => l[k].n).filter((v, j) => v !== undefined && j !== c);
    const makes = (v) => row.some((x, i) => row.some((y, j) => i !== j && x && y && (!off(v, x + y) || !off(v, x - y))));
    return makes(n) ? (Math.abs(n) >= 100 ? -Infinity : 0) : makes(right) ? 2 : 0;
  }

  function settle(t, c, list) {
    const cells = t.cells[c], explained = [];
    const whole = Math.max(-Infinity, ...list.map((x) => (x.wrong.length ? -Infinity : x.net)));
    for (const x of list.sort((a, b) => b.net - a.net).slice(0, 60)) {
      if (!x.wrong.length) { x.total = x.net; explained.push(x); continue; }
      // A fault takes two and more off, and no more than three and the figure itself speak for it.
      if (x.net + 6 < whole || x.net < -1) continue;
      if (x.right.length + x.wrong.length < 3 && x.right.length) continue;
      x.faults = [];
      let cost = 0;
      const { values } = x.h, [a, b] = x.wrong, pairs = x.right.length <= x.wrong.length;
      const is = (k, v) => v !== null && (x.h.kind === 'number' ? cells[k].n !== undefined && fits(cells[k], v) : x.h.kind === 'time' ? Boolean(cells[k].time) && tells(cells[k].time, v) : cells[k].s === v);
      if (b !== undefined && is(a, values[b]) && is(b, values[a])) { if (!x.right.length && x.chosen.some((y) => !y.asked)) continue; cost = x.h.kind === 'number' ? 2.5 - digitsOf(cells[a]) - digitsOf(cells[b]) : 1; x.faults = [a, b].map((k) => ({ k, why: '다른 행의 값과 맞바뀜', kind: 'swap' })); }
      else if (pairs) continue;
      else for (const k of x.wrong) {
        const cell = cells[k], v = values[k];
        // A figure one of the name's own rows has is another choice among them, not a slip.
        const f = x.link.S.columns.get(x.h.name), own = f?.kind === 'number' && x.rows[k].length > 1 && x.rows[k].length < 500 && x.rows[k].some((i) => f.at(i) !== null && fits(cell, f.at(i)));
        if (x.h.kind !== 'number' || cell.n === undefined || v === null || !cell.n) { cost = Infinity; break; }
        const right = v, past = outside(x, k, cell), small = Math.max(Math.abs(cell.n), Math.abs(right)) * 10 ** cell.dec < 100;
        const kind = past ? 'scope' : own ? 'choice' : slip(cell.n, right, cell.dec) ? 'slip' : values.some((w, j) => j !== k && w !== null && fits(cell, w)) ? 'copied' : near(cell.n, -right) ? 'sign' : 'other';
        cost += { scope: 2 - digitsOf(cell) / 2, slip: small ? 3.5 : 2, copied: 3.5, sign: 3, other: 5, choice: Infinity }[kind];
        x.faults.push({ k, why: past ? '요청 기간 밖 기록까지 셈' : '원본에서 다시 센 값과 다름', kind });
        if (x.wrong.length === 1) cost -= borne(t, c, k, right);
      }
      x.total = x.net - cost;
      if (x.total > 0) explained.push(x);
    }
    if (!explained.length) return;
    explained.sort((p, q) => q.total - p.total || p.cost - q.cost);
    const [top] = explained, tied = explained.filter((x) => x.total > top.total - 0.6 || !x.wrong.length && x.total > top.total - 1);
    if (!top.wrong.length || tied.some((x) => !x.wrong.length)) return;
    if (top.total < 2 || SOME.test(t.head[c]) && top.faults.some((f) => f.kind === 'other')) return;
    for (const { k, why, kind } of top.faults) {
      const cell = cells[k], v = top.h.values[k], name = top.link.keys[k];
      const same = (x) => (x.h.kind === 'number' ? Math.abs((x.h.values[k] ?? NaN) - v) < 0.5 * 10 ** -cell.dec : x.h.values[k] === v);
      if (tied.some((x) => x.wrong.includes(k) && !same(x))) continue;
      if (kind !== 'scope' && top.h.kind === 'number' && Math.abs(cell.n) * 10 ** Math.max(cell.dec, 0) >= 1000 && (known(name, cell.n) || kind !== 'swap' && printed(name, cell.n))) continue;
      tell(t.body[k].i, cell.s, `${name}의 ${t.head[c] || '값'}: ${why}`, top.h.kind === 'number' ? comma(Number(v.toFixed(Math.max(cell.dec, 0)))) : top.h.kind === 'time' ? wall(v) : v, top.h.kind === 'number' ? cell.n - v : NaN);
    }
  }
}

// Adds to `entries` (claimLines' lines) what the report worked out again says of them. A marker that was recomputed
// and a line sent back keep their verdict. `excerptOf` shortens a line for the list. Returns what was found.
const OWN_CLI = /\blazyel(?:\.mjs)?["']?\s+(?:evidence|report|finish)\b/;
export function reworkEntries({ text, entries, store, workspace, report, since = Infinity, allowed = () => true, statOf, excerptOf, deadline = Infinity }) {
  if (!workspace || !/\d/.test(text)) return [];
  const written = new Set(store.writes.map((w) => w.leaf?.normalize('NFC'))), leaf = (path) => path.split('/').pop();
  const material = readMaterial(workspace, (rel) => {
    const path = join(workspace, rel), stat = allowedEvidenceName(relative(workspace, path)) && allowed(path) && !written.has(leaf(rel).normalize('NFC')) ? statOf(path) : null;
    return Boolean(stat?.isFile()) && !(stat.birthtimeMs > since);
  }, deadline);
  if (!material) return [];
  const items = store.items.filter((item) => item.text);
  const request = [store.request, ...items.filter((item) => item.tool === 'read' && store.request.includes(leaf(item.path))).map((item) => item.text)].join('\n');
  const outputs = items.filter((item) => !OWN_CLI.test(item.command ?? '') && !(report && (item.made ?? item.command ?? item.path ?? '').includes(report))).map((item) => item.text);
  const found = reworked({ text, request, material, outputs, deadline });
  for (const f of found) {
    const entry = entries[f.line - 1];
    if (!entry || entry.verdict === 'verified' ) continue;
    // Sent back for its marker already: that stays, and what is wrong with the line itself is said before it.
    const blocked = entry.verdict === 'block' ? ` · ${entry.reason}` : '';
    delete entry.check;
    Object.assign(entry, { verdict: entry.verdict === 'none' ? 'advisory' : entry.verdict, excerpt: excerptOf(text.split('\n')[f.line - 1]), unseenKind: 'differs', unseen: [f.said], reason: `${f.why}${f.right ? ` (다시 세면 ${f.right})` : ''}${blocked}` });
  }
  return found;
}
