// A finished report worked out again from its sources (material.mjs), for `evidence lines` and the receipt: Stop
// does not ask it. A line is told only where most of what stands around it does come out:
//   cells    the figures of a table or a list, held against what the sources give for the names of its rows under
//            the one condition that nearly all its rows agree with
//   totals   a total that is not what those rows come to
//   echoes   a sentence with another figure for a name than the report's own table has
//   records  a line that names one record, or one line of a file, and says another thing than stands there
//   claims   `가장 …`, `… 하나뿐`, `모두 …`, `A보다 …`: counted again
//   gaps     a row of a full list, or a question of the request, that is not there
// Where two readings fit as well and differ, nothing is said: a right line called wrong is worse than a wrong
// one missed.

import { join, relative } from 'node:path';
import { allowedEvidenceName } from '../guards/csv-parity.mjs';
import { withoutMarkers } from './judge.mjs';
import { CODE, readMaterial } from './material.mjs';
import { requestPeriod } from './period.mjs';
import { canon, koNumber } from './values.mjs';

const KST = 9 * 3600000, WORK_MAX = 4e5, PAIRS_MAX = 6e4, ROWS_FEW = 8000;
const plain = (s) => withoutMarkers(s).replace(/\*\*|__/g, '').replace(/−/g, '-').normalize('NFC');
const TOTAL_ROW = /합계|총계|총합|소계|평균|^\s*(?:계|전체|총|total|sum|all|average)\s*$/iu;
const TOTAL = /합계|총계|총합|합하면|합치면|더하면|더해|모두|전부|총\s|전체|\b(?:total|sum|in all)\b/iu;
const SOME = /제외|빼|뺀|상위|하위|일부|이외|나머지|발췌|예시|생략|주요|대표|중략|이상|이하|초과|미만|중복|고유|합집합|다건|여러|불일치|차이가|\b(?:top|partial|excerpt|sample|only|except|exclud\w*|distinct|unique)\b/iu;
// Words that a list shows some of the names only.
const PART = /넘[는은긴]|상위|하위|이상|이하|초과|미만|뺀|제외|나머지|만\s(?:적|옮|추|골|센|셌|보)|\b(?:top|over|under|more than|less than|except)\b/iu;
const ORDINAL = /^(?:#|번호|순번|순위|연번|no\.?|rank|위)$/iu;
const comma = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const amountOf = (v) => Number(String(v).replace(/[^\d.-]/g, '') || NaN);
const near = (a, b) => Math.abs(a - b) < 1e-6;

// --- what the report says ----------------------------------------------------------------------

// `$1,234.50`, `23대`, `1,200원 (추정)`: a cell that is one figure, as it is written.
const FIGURE = /^[$€£¥₩]?\s?([-+]?)[$€£¥₩]?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*([^\d\s,.][^\d,]{0,11})?$/u;
function figure(raw) {
  const s = raw.replace(/`/g, '').replace(/\s*\([^()]*\)\s*$/, '').trim(), m = FIGURE.exec(s);
  if (m && !/^(?:[십백천]?[만억]|천)/u.test(m[4] ?? '')) return { n: Number(`${m[1] === '-' ? '-' : ''}${m[2].replace(/,/g, '')}${m[3] ?? ''}`), dec: (m[3] ?? '.').length - 1, unit: m[4]?.trim() ?? '', s };
  const n = koNumber(s);
  return n === null ? null : { n, dec: 0, unit: '원', s };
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

const HEADING = /^\s*#{1,6}\s+(.*)$|^\s*\*\*([^*]+)\*\*\s*$|^\s*(\d{1,2}\s*(?:번|\))[.)]?\s.*)$/u;
// Columns that are the sum or the difference of two before them in every row: right as far as those are.
function resultsOf(t) {
  const out = new Set(), cols = [...t.cells.keys()].filter((c) => t.cells[c].length > 3 && t.cells[c].every((x) => x.n !== undefined));
  for (const c of cols) for (const a of cols) for (const b of cols) {
    if (out.has(c) || a >= c || b >= c || a === b) continue;
    const all = (sign) => t.cells[c].every((z, k) => near(z.n, t.cells[a][k].n + sign * t.cells[b][k].n)) && t.cells[c].filter((z, k) => z.n && t.cells[a][k].n && t.cells[b][k].n).some((z) => Math.abs(z.n) >= 100);
    if (a < b && all(1) || all(-1)) out.add(c);
  }
  return out;
}
function read(text) {
  // A query or a program in the report states nothing.
  let fenced = false;
  const raw = text.split(/\r?\n/).map((l) => { if (!/^\s*(?:```|~~~)/.test(l)) return fenced ? '' : l; fenced = !fenced; return ''; }), lines = raw.map(plain), sections = [];
  let section = -1;
  const heads = [];
  for (const [i, l] of raw.entries()) {
    const m = HEADING.exec(l);
    if (m) { heads.push({ i, level: /^\s*#+/.exec(l)?.[0].trim().length ?? 7, title: plain(m[1] ?? m[2] ?? m[3]).replace(/`/g, '').trim() }); section = heads.length - 1; }
    sections.push(section);
  }
  return { lines, sections, heads, title: (n) => (n < 0 ? '' : heads[n].title) };
}
const split = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

// Every table with a heading and rows, its closing rows apart.
function tablesIn(doc) {
  const out = [], { lines } = doc;
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*\|/.test(lines[i]) || !/^\s*\|[\s:|-]+$/.test(lines[i + 1] ?? '')) continue;
    const head = split(lines[i]).map((h) => h.replace(/`/g, '')), rows = [];
    let k = i + 2;
    for (; k < lines.length && /^\s*\|/.test(lines[k]); k++) rows.push({ i: k, c: split(lines[k]) });
    const totals = rows.filter((r) => TOTAL_ROW.test((r.c[0] ?? '').replace(/`/g, ''))), body = rows.filter((r) => !totals.includes(r));
    if (body.length) out.push(claimTable(doc, i, head, body, totals));
    i = k - 1;
  }
  return out;
}
const claimTable = (doc, start, head, body, totals = [], listed = false) => ({ start, end: Math.max(start, ...body.map((r) => r.i), ...totals.map((r) => r.i)), section: doc.sections[start], head, body, totals, listed,
  cells: head.map((_, c) => body.map((r) => cellOf(r.c[c] ?? ''))), fits: new Map(), link: null });

const FIGURES = /(?<![\p{L}\p{N}_.,:-]|\d[./])([-+]?[$€£¥₩]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s?[십백천]?[만억](?:\s?\d[\d,]*)?)?)(?![\d:]|[-/]\d|\.\d|,\d{3})\s?([%℃]|°C|\p{L}{1,4})?/gu;
const PARTICLE = /(?:에서는|에게서|이라고|으로는|에서|으로|이고|이며|이다|까지|부터|입니다|[은는이가을를의에도로와과])$/u;
const stem = (w) => (w.length > 1 ? w.replace(PARTICLE, '') || w : w);
const blankOut = (s, re) => s.replace(re, (m) => ' '.repeat(m.length));
// The figures of a piece of text with the word before each: `{ n, dec, unit, label, s }`.
function labelled(text) {
  const s = blankOut(blankOut(text.replace(/`/g, ' '), /[\p{L}\p{N}_ .-]*\.(?:txt|csv|tsv|jsonl?|log):\d+/gu), STAMP);
  let from = 0;
  return [...blankOut(s, CODE).matchAll(FIGURES)].map((m) => {
    const fig = figure(m[1].trim()), label = (s.slice(from, m.index).match(/\p{L}[\p{L}\p{N}]*/gu) ?? []).slice(-2).map(stem).join(' ');
    from = m.index + m[0].length;
    return fig && { ...fig, unit: stem(m[2] ?? fig.unit), label, at: m.index, s: m[1].trim() };
  }).filter(Boolean);
}

// --- names of the sources in the report ---------------------------------------------------------

const TAIL = '(?=$|[^\\p{L}\\p{N}_-]|(?:은|는|이|가|을|를|의|에|에서|에서만|에서는|에게|와|과|로|으로|이고|이며|이다|이었|였|입니다|도|만|뿐|하나|공정|마감|월|년|차|됐|된|되었|했|한|인|다|보다)(?![\\p{N}_]))';
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patterns = new Map();
const wordRe = (name) => { if (!patterns.has(name)) patterns.set(name, new RegExp(`(?<![\\p{L}\\p{N}_-])${escaped(name)}${/\p{L}$/u.test(name) || /\d$/.test(name) ? TAIL : ''}`, 'gu')); return patterns.get(name); };
// Where `names` stand in `text`, longest first: a name inside another is not told twice.
function found(text, names) {
  const out = [];
  let rest = text;
  for (const name of [...names].filter((n) => text.includes(n)).sort((a, b) => b.length - a.length)) {
    if (!rest.includes(name)) continue;
    for (const m of rest.matchAll(wordRe(name))) out.push({ name, at: m.index });
    rest = rest.replace(wordRe(name), (m) => '\u0000'.repeat(m.length));
  }
  return out.sort((a, b) => a.at - b.at);
}

// The value of column `c` a cell names, or null.
function keyOf(c, s, head = '') {
  const t = s.trim();
  if (!t || t.length > 80) return null;
  if (c.part) {
    const m = c.part === '월' ? /^(?:\d{4}[-년]\s*)?(\d{1,2})월?$/u.exec(t) : c.part === '시' ? /^(\d{1,2})(?::00|시)$/u.exec(t) : c.part === '연도' ? /^(\d{4})년?$/u.exec(t) : /^(\d{4}-\d\d-\d\d)$/.exec(t);
    const key = m && m[1].padStart(2, '0');
    return key && (c.part !== '월' || /월/u.test(t + head)) && c.has(key) ? key : null;
  }
  if (c.kind === 'number') {
    const m = /^(\d+)\s*(\p{L}{0,3})$/u.exec(t);
    return m && (m[2] || /^(?:1[89]|2[01])\d\d$/.test(m[1]) || head.toLowerCase() === c.name.toLowerCase()) && c.has(m[1]) && c.index.size <= 60 ? m[1] : null;
  }
  if (c.has(t)) return t;
  const bare = t.replace(/\s*\([^()]*\)\s*$/, ''), gloss = /\(([^()]+)\)\s*$/.exec(t)?.[1], codes = [...new Set(t.match(CODE) ?? [])];
  for (const x of [bare, gloss, codes.length === 1 ? codes[0] : null, /\.\w{2,5}$/.test(t) ? t.split('/').pop() : null]) if (x && c.has(x)) return x;
  return null;
}
const keyed = (c) => c.part || c.kind === 'text' || c.kind === 'number';

// Lists as tables: items that each name one thing, `- 서울: 12건, 3,400원`, and one line that goes through several,
// `맑음 12일, 비 9일`. Which words are names, the sources tell.
function listsIn(doc, sources, taken) {
  const out = [], { lines } = doc, names = [];
  for (const S of sources) for (const c of S.columns.values()) if (!c.via && !c.part && c.kind === 'text' && !/^(?:place|word|tag|file)$/.test(c.name)) names.push({ c, few: c.index.size <= 300 ? [...c.index.keys()].filter((k) => k.length > 1 && k.length < 60) : null });
  // An item goes by its code before any other name in it.
  const coded = ({ c }) => (c.raw.find((v) => v !== null && v !== '') ?? '').toString().replace(CODE, '') === '';
  names.sort((a, b) => coded(b) - coded(a));
  names.push({ part: /^(\d{1,2}월|\d{4}년|\d{4}-\d\d-\d\d|\d{1,2}(?::00|시))(?![\d-])/u });
  const inText = ({ c, few }, text) => (few ? found(text, few).map((x) => x.name) : (text.match(CODE) ?? []).filter((x) => c.index.has(x)));
  const make = (start, items) => {
    // The column that has one name for each item, all of them different.
    for (const each of names) {
      const keys = items.map((x) => (each.part ? each.part.exec(x.text.replace(/`/g, ''))?.slice(1, 2) ?? [] : [...new Set(inText(each, x.text.replace(/`/g, '')))]));
      const many = keys.filter((k) => k.length === 1).length;
      if (many < 2 || many < keys.length * 0.6 || keys.some((k) => k.length > 1)) continue;
      const own = keys.map((k, n) => k[0] ?? items[n].text.split(/[:：,(—]/)[0].trim());
      if (new Set(own).size !== own.length) continue;
      const head = ['항목'], body = items.map(({ i, text }, k) => {
        const row = { i, c: [own[k]] }, seen = new Map();
        for (const f of labelled(text.replaceAll(own[k], ' '.repeat(own[k].length)))) {
          const base = `${f.label.split(' ').filter((w) => !own[k].includes(w)).join(' ')} ${f.unit}`.trim(), n = (seen.get(base) ?? 0) + 1;
          seen.set(base, n);
          const name = n > 1 ? `${base} ${n}` : base;
          if (!head.includes(name)) head.push(name);
          row.c[head.indexOf(name)] = f.s;
        }
        return row;
      });
      const keep = head.map((_, c) => c).filter((c) => !c || body.filter((r) => r.c[c] !== undefined).length >= Math.max(2, items.length * 0.6));
      if (keep.length < 2 && items.length < 3) return;
      for (const r of body) r.c = keep.map((c) => r.c[c] ?? '');
      out.push(claimTable(doc, start, keep.map((c) => head[c]), body, [], true));
      return;
    }
  };
  const headed = new Set(doc.heads.map((h) => h.i));
  const ITEM = /^(\s*)(?:[-*+•]|\d{1,3}[.)])\s+\S/;
  for (let i = 0; i < lines.length; i++) {
    if (taken(i) || headed.has(i)) continue;
    const indent = ITEM.exec(lines[i])?.[1];
    if (indent !== undefined) {
      const items = [];
      let k = i;
      for (; k < lines.length && !taken(k) && !headed.has(k); k++) {
        const own = ITEM.exec(lines[k])?.[1];
        if (own === undefined) { if (!lines[k].trim() && ITEM.exec(lines[k + 1] ?? '')?.[1] === indent) continue; if (!/^\s+\S/.test(lines[k])) break; }
        if (own !== undefined && own.length < indent.length) break;
        if (own === indent) { const text = lines[k].replace(/^\s*(?:[-*+•]|\d{1,3}[.)])\s+/, ''); if (!TOTAL_ROW.test(text.split(/[\s:：]/)[0])) items.push({ i: k, text }); }
      }
      if (items.length > 1) { make(i, items); i = k - 1; continue; }
    }
    if (/^\s*#/.test(lines[i]) || !/\d/.test(lines[i])) continue;
    for (const sentence of lines[i].split(/(?<=[^\d\s]\.)\s+/)) for (const each of names) {
      const at = each.few?.length <= 60 ? found(sentence.replace(/`/g, ' '), each.few) : [];
      if (at.length < 3 || new Set(at.map((x) => x.name)).size !== at.length) continue;
      const items = at.map((x, k) => ({ i, text: sentence.replace(/`/g, ' ').slice(x.at, at[k + 1]?.at ?? sentence.length).split(/[.;]\s|[이하]고\s/u)[0] }));
      if (items.every((x) => labelled(x.text).length === 1)) {
        // One figure each, whatever word stands before it.
        out.push(claimTable(doc, i, ['항목', labelled(items[0].text)[0].unit], items.map((x, k) => ({ i, c: [at[k].name, labelled(x.text)[0].s] })), [], true));
        break;
      }
    }
  }
  return out;
}

// --- a column against the sources -----------------------------------------------------------------

const fits = (cell, v, scale = 1) => v !== null && Math.abs(cell.n - v * scale) <= (Number.isInteger(v) && !cell.dec ? 1e-6 : 0.5000001 * 10 ** -cell.dec);
const digitsOf = (cell) => Math.min(6, String(Math.abs(cell.n)).replace('.', '').replace(/^0+/, '').replace(cell.dec ? /$^/ : /0+$/, '').length || 0.2);
// A digit written wrong, or two beside each other exchanged.
function slip(a, b, dec) {
  const x = Math.abs(a).toFixed(dec), y = Math.abs(b).toFixed(dec);
  if (x.length !== y.length || x === y) return false;
  const off = [...x].map((d, k) => (d === y[k] ? -1 : k)).filter((k) => k >= 0);
  return off.length === 1 || off.length === 2 && off[1] - off[0] <= 2 && x[off[0]] === y[off[1]] && x[off[1]] === y[off[0]];
}

// The rows of a source the request is about: by its period on each column of times, by its years on a column of
// years; `all` is every row.
function scopesOf(S, period, years) {
  const out = [];
  if (period) for (const c of S.times) out.push({ name: c.name, test: (i) => { const ms = c.at(i); return ms !== null && ms >= period.from.at(-1) && ms < period.to.at(-1); } });
  if (years) for (const c of S.columns.values()) if (!c.part && c.kind === 'number' && /year|연도|년도|^년$/iu.test(c.name)) out.push({ name: c.name, test: (i) => { const y = c.at(i), full = y !== null && y < 100 ? 1900 + y : y; return full >= years[0] && full <= years[1]; } });
  return [...out, { name: null, test: null }];
}

const HOW = ['sum', 'max', 'min', 'mean', 'first', 'last'];
function statesOf(S, K, ends) {
  const out = [];
  for (const c of S.columns.values()) {
    if (c === K || c.part || c.via || c.kind !== 'text') continue;
    const kinds = new Set(ends.filter((i) => i >= 0).map((i) => c.cell(i)));
    if (kinds.size > 1 && kinds.size <= 6) for (const v of kinds) if (v) out.push([c, v]);
  }
  return out;
}
// What each group of rows comes to: `{ how, name, kind, values, cost }`, `count` and each column every way.
function* aggregates(S, K, groups, want, names = true, just = null) {
  // The last record of each by its time; of two at one moment the one that stands later.
  let states = null;
  const [when] = S.times, ends = when && groups.some((g) => g.length > 1) ? groups.map((g) => { let at = -1, best = -Infinity; for (const i of g) { const ms = when.at(i); if (ms !== null && ms >= best) { best = ms; at = i; } } return at; }) : null;
  if (want.number && !just) yield { how: 'count', name: '', kind: 'number', values: groups.map((g) => g.length), cost: 0 };
  for (const f of just ? [just] : S.columns.values()) {
    if (f === K || f.part || f.kind === 'empty') continue;
    if (ends && (f.kind === 'number' ? want.number : f.kind === 'time' ? want.time : want.text)) {
      const values = ends.map((i) => (i < 0 ? null : f.at(i)));
      yield { how: 'final', name: f.name, kind: f.kind, values, cost: 0.4 };
      // What stands in the last record only where that is of one kind, `승인만 인정`.
      if (f.kind === 'number' && !just) for (const [c, v] of states ??= statesOf(S, K, ends)) yield { how: 'final', name: f.name, kind: 'number', values: ends.map((i, k) => (i < 0 ? null : c.cell(i) === v ? values[k] : 0)), cost: 2 };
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
function hopeless(cells, keys, h, scale) {
  const { values } = h;
  let off = 0;
  for (let k = 0; k < values.length; k++) {
    const cell = cells[k], v = values[k];
    if (cell.none || keys[k] === null || v === null && cell.n === 0) continue;
    if (v !== null && cell.n !== undefined && Math.abs(cell.n - v * scale) <= (cell.dec ? 0.5000001 * 10 ** -cell.dec : 0.5)) continue;
    if ((off += 1) > 2) return true;
  }
  return false;
}
// How cells agree with values: what is right, what is not, and what a wrong one would have been.
function fit(cells, keys, h, scale) {
  if (h.kind === 'number' && hopeless(cells, keys, h, scale)) return null;
  const right = [], wrong = [], seen = new Map();
  let evidence = 0;
  for (const [k, cell] of cells.entries()) {
    const v = h.values[k];
    if (cell.none || keys[k] === null || v === null && cell.n === 0) continue;
    if (h.kind === 'number' ? cell.n === undefined : h.kind === 'time' ? !cell.time : cell.n !== undefined || cell.time) { if (h.kind === 'text' || cell.s) wrong.push(k); continue; }
    if (v !== null && (h.kind === 'number' ? fits(cell, v, scale) : h.kind === 'time' ? tells(cell.time, v) : cell.s === v)) {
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
  const doc = read(text), said = new Map(), period = requestPeriod(request), years = yearsOf(request);
  // `off`: by how much each figure told of the line misses, whichever of them is shown.
  const tell = (i, score, words, why, right = '') => { const had = said.get(i), off = [...(had?.off ?? []), amountOf(words) - amountOf(right)]; said.set(i, !had || had.score < score ? { line: i + 1, score, said: words, why, right, off } : Object.assign(had, { off })); };
  const late = () => Date.now() > deadline;
  const { tables: sources, texts } = material;
  const grids = tablesIn(doc), inGrid = new Set(grids.flatMap((t) => Array.from({ length: t.end - t.start + 1 }, (_, k) => t.start + k)));
  const all = [...grids, ...listsIn(doc, sources, (i) => inGrid.has(i))].sort((a, b) => a.start - b.start);
  let spent = 0;
  const plans = new Map();
  const wholes = new Map(), chosenRows = new Map();
  // The rows of a source under the condition of a fit, all of them and by name.
  function under(x) {
    const { S, K } = x.link, id = [S.name, K.name, x.scope.name, ...x.chosen.map(({ c, v }) => `${c.name}=${v}`)].join('\u0000');
    if (!chosenRows.has(id)) {
      const rows = [], names = new Map();
      for (let i = 0; i < S.size; i++) {
        if (x.chosen.some(({ c, v }) => c.cell(i) !== v) || x.scope.test && !x.scope.test(i)) continue;
        rows.push(i);
        const v = K.cell(i);
        if (v === null || v === undefined || v === '') continue;
        const key = String(v).trim(), own = names.get(key);
        if (own) own.push(i); else names.set(key, [i]);
      }
      chosenRows.set(id, { rows, names });
    }
    return chosenRows.get(id);
  }
  // What the column a fit found comes to for other groups of rows.
  const comes = (x, groups) => {
    if (x.h.how === 'count') return groups.map((g) => g.length);
    for (const h of aggregates(x.link.S, x.link.K, groups, { number: true }, true, x.link.S.columns.get(x.h.name))) if (h.how === x.h.how) return h.values.map((v) => (v === null ? null : v * x.scale));
    return groups.map(() => null);
  };

  // Whether a source or an output has this figure on a line or a row of this name.
  const spoken = [...texts.values()].flatMap((t) => (t.length < 4e6 ? [t] : [])), shown = [...outputs];
  const beside = (list, name, n) => list.some((t) => {
    const forms = [comma(Math.abs(n)), String(Math.abs(n))], may = (l) => forms.some((f) => l.includes(f)) || /[천만억]/u.test(l);
    for (let at = t.indexOf(name); at >= 0; at = t.indexOf(name, at + 1)) { const a = t.lastIndexOf('\n', at) + 1, b = t.indexOf('\n', at), l = t.slice(a, b < 0 ? t.length : b); if (l.length < 4000 && may(l) && labelled(l).some((f) => near(Math.abs(f.n), Math.abs(n)))) return true; if (b < 0) return false; at = b - 1; } return false; });
  const inRows = (name, n) => sources.some((S) => [...S.columns.values()].some((K) => !K.part && K.kind === 'text' && (K.base || K.size < 20000) && K.has(name) && K.rowsFor([name])[0].slice(0, 2000).some((i) => [...S.columns.values()].some((f) => !f.part && f.kind === 'number' && f.at(i) !== null && near(Math.abs(f.at(i)), Math.abs(n))))));
  const known = (name, n) => beside(spoken, name, n) || inRows(name, n);
  const printed = (name, n) => beside(shown, name, n);

  for (const t of all) { if (late()) return []; calibrate(t); }

  // Whether a source can tell a column at all: times where it has times, words where it has those words.
  function told(S, { list, kind }) {
    if (kind === 'number') return true;
    if (kind === 'time') return S.times.length > 0;
    const words = list.filter((x) => !x.none && x.n === undefined && !x.time);
    return [...S.columns.values()].some((c) => !c.part && c.kind === 'text' && words.filter((x) => c.has(x.s)).length * 2 >= words.length);
  }
  function calibrate(t) {
    t.results = resultsOf(t);
    const open = t.cells.map((list, c) => ({ list, c, dec: list.some((x) => x.dec), kind: ['number', 'time', 'text'].map((kind) => ({ kind, n: list.filter((x) => (kind === 'number' ? x.n !== undefined : kind === 'time' ? x.time : !x.none && x.n === undefined && !x.time)).length })).sort((a, b) => b.n - a.n)[0].kind })).filter(({ list, c }) => !ORDINAL.test(t.head[c]) && !t.results.has(c) && list.filter((x) => !x.none).length > 1), best = new Map(), seen = new Set(), searches = [];
    for (const S of sources) for (const K of S.columns.values()) {
      if (S.said && /^(?:word|tag)$/.test(K.name) || !keyed(K)) continue;
      for (const { list, c: k } of t.listed ? [{ list: t.cells[0], c: 0 }] : open) {
        if (k > 3 && !t.listed) continue;
        const keys = list.map((x) => keyOf(K, x.s, t.head[k])), hits = keys.filter((x) => x !== null).length;
        if (hits < 2 || hits < keys.length * (t.listed ? 0.6 : 0.8) || new Set(keys.filter((x) => x !== null)).size !== hits) continue;
        if (hits > (t.link?.hits ?? 0)) t.link = { S, K, k, keys, hits };
        searches.push(search(t, S, K, k, keys, open.filter((x) => x.c !== k && told(S, x)), best, seen));
      }
    }
    // The plain ways of every source before the narrower ones of any: most columns come out at the first look.
    for (let left = searches; left.length;) left = left.filter((one) => !one.next().done);
    for (const [c, list] of best) settle(t, c, list);
  }

  // Holds the open columns against one source; it halts after each phase of `waysOf`.
  function* search(t, S, K, k, keys, open, best, seen) {
    const groups = K.rowsFor(keys), size = groups.reduce((n, g) => n + g.length, 0), scopes = scopesOf(S, period, years);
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
        for (const h of way[kind]) for (const { list, c, kind: own, dec } of able) {
          if (own !== kind) continue;
          for (const scale of dec ? [1, 0.1] : [1]) {
            const f = fit(list, keys, h, scale);
            if (!f || f.evidence - cost - h.cost < -1) continue;
            if (!best.has(c)) best.set(c, []);
            best.get(c).push({ ...f, h, scale, link, scope, chosen, rows, cost: cost + h.cost, net: f.evidence - cost - h.cost });
          }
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
        if (c === K || c.part || c.kind === 'time' || c.kind === 'empty') continue;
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
      const one = count(rows) > ROWS_FEW ? [] : kindsOf(rows).filter((x) => !chosen.some((y) => y.c === x.c)), pairs = [];
      for (const a of one) {
        const some = chosenFrom(rows, a);
        for (const scope of scopes) {
          if (work > WORK_MAX || spent > 6 * WORK_MAX) return;
          const own = within(scope, some);
          if (!count(own)) continue;
          yield way(scope, [...chosen, a], own);
          pairs.push({ scope, a, own });
        }
      }
      phase += 1;
      for (const { scope, a, own } of count(rows) > 1000 ? [] : pairs) {
        if (count(own) * one.length * S.columns.size > PAIRS_MAX / (a.asked ? 1 : one.length / 2)) continue;
        for (const b of one.slice(one.indexOf(a) + 1)) {
          if (a.c === b.c) continue;
          if (work > 2 * WORK_MAX) return;
          const both = chosenFrom(own, b);
          // Two conditions that leave rows to a name or two say nothing of a column.
          if (both.filter((g) => g.length).length >= Math.min(3, groups.length)) yield way(scope, [...chosen, a, b], both);
        }
      }
      phase += 1;
    }
  }

  // The same figure under another scope, or another value of a condition: `{ why }`.
  function elsewhere(x, k, cell) {
    const group = x.link.groups[k];
    const other = (test) => { const g = group.filter(test); return g.length > 0 && fits(cell, comes(x, [g])[0]); };
    const chosen = (i) => x.chosen.every(({ c, v }) => c.cell(i) === v);
    if (x.scope.test && other(chosen)) return '요청 기간 밖 기록까지 셈';
    for (const { c, v } of x.rows[k].length ? x.chosen : []) {
      const rest = (i) => (!x.scope.test || x.scope.test(i)) && x.chosen.every((y) => y.c === c || y.c.cell(i) === y.v);
      const kinds = new Set(group.filter(rest).map((i) => c.cell(i)));
      if (kinds.size < 40) for (const w of kinds) if (w !== v && other((i) => rest(i) && c.cell(i) === w)) return `${c.name}=${w}인 기록의 값(다른 행은 ${v})`;
    }
    return null;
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
      const is = (k, v) => v !== null && (x.h.kind === 'number' ? cells[k].n !== undefined && fits(cells[k], v, x.scale) : x.h.kind === 'time' ? Boolean(cells[k].time) && tells(cells[k].time, v) : cells[k].s === v);
      if (b !== undefined && is(a, values[b]) && is(b, values[a])) { if (!x.right.length && x.chosen.some((y) => !y.asked)) continue; cost = x.h.kind === 'number' ? 2.5 - digitsOf(cells[a]) - digitsOf(cells[b]) : 1; x.faults = [a, b].map((k) => ({ k, why: '다른 행의 값과 맞바뀜', kind: 'swap' })); }
      else if (pairs) continue;
      else for (const k of x.wrong) {
        const cell = cells[k], v = values[k];
        // A figure one of the name's own rows has is another choice among them, not a slip.
        const f = x.link.S.columns.get(x.h.name), own = f?.kind === 'number' && x.rows[k].length > 1 && x.rows[k].length < 500 && x.rows[k].some((i) => f.at(i) !== null && fits(cell, f.at(i), x.scale));
        if (x.h.kind !== 'number' || cell.n === undefined || v === null || !cell.n) { cost = Infinity; break; }
        const right = v * x.scale, past = elsewhere(x, k, cell), small = Math.max(Math.abs(cell.n), Math.abs(right)) * 10 ** cell.dec < 100;
        const kind = past ? 'scope' : own ? 'choice' : slip(cell.n, right, cell.dec) ? 'slip' : values.some((w, j) => j !== k && w !== null && fits(cell, w, x.scale)) ? 'copied' : near(cell.n, -right) ? 'sign' : 'other';
        cost += { scope: 2 - digitsOf(cell) / 2, slip: small ? 3.5 : 2, copied: 3.5, sign: 3, other: 5, choice: Infinity }[kind];
        x.faults.push({ k, why: past ?? '원본에서 다시 센 값과 다름', kind });
        if (x.wrong.length === 1) cost -= borne(t, c, k, right);
      }
      x.total = x.net - cost;
      if (x.total > 0) explained.push(x);
    }
    if (!explained.length) return;
    explained.sort((p, q) => q.total - p.total || p.cost - q.cost);
    const [top] = explained, tied = explained.filter((x) => x.total > top.total - 0.6 || !x.wrong.length && x.total > top.total - 1);
    t.fits.set(c, top);
    if (!top.wrong.length || tied.some((x) => !x.wrong.length)) { if (top.wrong.length) t.fits.set(c, tied.find((x) => !x.wrong.length)); return; }
    if (top.total < 2 || SOME.test(t.head[c]) && top.faults.some((f) => f.kind === 'other')) return;
    for (const { k, why, kind } of top.faults) {
      const cell = cells[k], v = top.h.values[k], name = top.link.keys[k];
      const same = (x) => (x.h.kind === 'number' ? Math.abs((x.h.values[k] ?? NaN) * x.scale - v * top.scale) < 0.5 * 10 ** -cell.dec : x.h.values[k] === v);
      if (tied.some((x) => x.wrong.includes(k) && !same(x))) continue;
      if (kind !== 'scope' && top.h.kind === 'number' && Math.abs(cell.n) * 10 ** cell.dec >= 1000 && (known(name, cell.n) || kind !== 'swap' && printed(name, cell.n))) continue;
      (top.told ??= new Set()).add(k);
      tell(t.body[k].i, 90, cell.s, `${name}의 ${t.head[c] || '값'}: ${why}`, top.h.kind === 'number' ? comma(Number((v * top.scale).toFixed(Math.max(cell.dec, 0)))) : top.h.kind === 'time' ? wall(v) : v);
    }
  }

  // What the cells of a column should be: the sources' figure where they give one, else what is written.
  const valueAt = (t, c, k) => { const x = t.fits.get(c), v = x && x.total >= 2 && x.h.kind === 'number' ? x.h.values[k] : null; return v !== null && v !== undefined ? v * x.scale : t.cells[c][k].n ?? null; };
  // A reading that one row does not bear out, and that was not told of it, is no measure for a total.
  const additive = (t, c) => { const x = t.fits.get(c); return x && x.total >= 1 && x.wrong.every((k) => x.told?.has(k)) && x.h.kind === 'number' && (x.h.how === 'count' || x.h.how === 'sum' || x.h.how === 'filled') ? x : null; };
  const around = (t) => [doc.title(t.section), ...doc.lines.slice(Math.max(0, t.start - 4), t.start), ...doc.lines.slice(t.end + 1, t.end + 4)].filter((l) => !/^\s*\|/.test(l)).join('\n');

  // The names a full list leaves out: those the sources have under the list's own condition.
  function absent(t) {
    const x = [...t.fits.values()].filter((f) => f.total >= 2).sort((a, b) => b.total - a.total)[0];
    if (!x) return null;
    const { K, keys } = x.link, have = new Set(keys), rest = [];
    if (keys.includes(null) || x.chosen.filter((y) => !y.asked).length > 1 || K.kind === 'number' && !K.part && K.index.size > 40) return null;
    for (const key of under(x).names.keys()) if (!have.has(key) && rest.push({ key }) > 2) return null;
    return rest.length && rest.length <= Math.max(1, t.body.length / 2) ? { x, rest } : null;
  }
  // What one more row would have in column `c`.
  function adds(t, c, rest) {
    const x = additive(t, c);
    if (!x) return null;
    const { names } = under(x);
    return comes(x, rest.map(({ key }) => names.get(key) ?? [])).reduce((n, v) => n + (v ?? 0), 0);
  }

  const sumOf = (t, c) => t.body.reduce((n, _, k) => n + (valueAt(t, c, k) ?? 0), 0);
  const writtenSum = (t, c) => t.cells[c].reduce((n, x) => n + (x.n ?? 0), 0);
  const slack = (t, c) => Math.max(1e-6, ...t.cells[c].map((x) => (x.dec ? t.body.length * 0.5 * 10 ** -x.dec : 0)));

  // Every row that its sources have, whatever the list shows of them.
  const overall = (x) => comes(x, [under(x).rows])[0] ?? NaN;

  for (const t of all) {
    if (late()) return [...said.values()];
    const gone = absent(t), limits = around(t) + t.head.join(' ');
    // Totals under the table.
    let short = false;
    for (const row of t.totals.length === 1 && !/평균|소계|average/iu.test(t.totals[0].c[0]) ? t.totals : []) for (const c of t.head.keys()) {
      const x = additive(t, c), cell = cellOf(row.c[c] ?? '');
      if (!x || cell.n === undefined || !c || cell.n === t.body.length) continue;
      const right = sumOf(t, c), room = slack(t, c) + 0.5 * 10 ** -cell.dec * (cell.dec ? 1 : 0), off = (n) => Math.abs(cell.n - n) > room;
      if (!off(right) || !off(writtenSum(t, c)) || !off(overall(x))) { short ||= off(right) && gone !== null && !off(right + adds(t, c, gone.rest)); continue; }
      if (gone && !off(right + adds(t, c, gone.rest))) { short = true; continue; }
      if (SOME.test(t.head[c]) || Math.abs(cell.n) < 10 || x.total < 2 || known(row.c[0], cell.n)) continue;
      tell(row.i, 85, cell.s, `${t.head[c]} 합계가 행을 더한 값과 다름`, comma(Number(right.toFixed(cell.dec))));
    }
    // Totals told in words, in the same section.
    for (const [i, line] of doc.lines.entries()) {
      if (doc.sections[i] !== t.section || i >= t.start && i <= t.end || /^\s*[#|]/.test(line) || !TOTAL.test(line) || SOME.test(line)) continue;
      const near2 = all.filter((o) => o !== t && o.section === t.section);
      for (const part of line.split(/(?<=[^\d\s]\.)\s+/)) {
        const m = TOTAL.exec(part);
        if (!m) continue;
        // The figure right behind the word, not what it was worked out from.
        for (const f of labelled(part.slice(m.index)).filter((x, k) => !k || x.at < 40 && !/[(=]/.test(part.slice(m.index, m.index + x.at)))) {
          if (f.n < 10 || /^(?:줄|행|쪽|바이트|line)/u.test(f.unit)) continue;
          // `신고액 합계는 …원, 입금액 합계는 …원`: each figure by the words before it.
          const upTo = m.index + f.at, own = part.slice(0, upTo).split(/\d[\d,.]*/).at(-1), clause = part.slice(0, upTo).split(/[,;]\s|\d원|(?<=[이하]고|이며)\s/u).at(-1);
          const columns = [...t.head.keys()].filter((c) => additive(t, c)), level = (c) => (t.head[c].split(' ').at(-1) === f.unit ? 1 : alike(t.head[c], `${f.label} ${f.unit}`) || alike(t.head[c], own) * 0.5), best = Math.max(0, ...columns.map(level)), named = best ? columns.filter((c) => level(c) === best) : [], counted = columns.filter((c) => t.fits.get(c).h.how !== 'sum');
          const c = named.length === 1 ? named[0] : best === 0 && (wordsOf(`${own} ${clause}`).some((w) => MEASURE.test(w)) || t.head.some((h) => alike(h, own) > 0)) ? undefined : columns.length === 1 ? columns[0] : counted.length === 1 && COUNTER.test(f.unit) ? counted[0] : undefined;
          const is = (n) => Math.abs(n - f.n) <= (f.dec ? 0.5 * 10 ** -f.dec + t.body.length * 0.05 : 1e-6);
          if (gone && c !== undefined && near(f.n, sumOf(t, c) + adds(t, c, gone.rest)) && !near(f.n, sumOf(t, c))) short = true;
          if (f.n === t.body.length || f.n === t.body.length + (gone?.rest.length ?? 0) || columns.some((o) => is(sumOf(t, o)) || is(writtenSum(t, o)) || gone && is(sumOf(t, o) + adds(t, o, gone.rest)))) continue;
          if (c === undefined || near2.length || t.cells.some((l) => l.some((x) => near(x.n ?? NaN, f.n)))) continue;
          const right = sumOf(t, c);
          if (f.n < right / 2 || f.n > right * 2 || t.fits.get(c).total < 2 || columns.some((o) => is(overall(t.fits.get(o)))) || anywhere(f)) continue;
          tell(i, 84, f.s, `${t.head[c]} 합계가 목록을 더한 값과 다름`, comma(Number(right.toFixed(f.dec))));
        }
      }
    }
    // `모두 6개다.` right before or behind a list of four.
    if (all.filter((o) => o.section === t.section).length === 1 && !/상위|일부|발췌|예시|생략|주요|대표|중략|\b(?:top|sample|excerpt)\b/iu.test(around(t))) {
      const beside = [doc.lines.slice(0, t.start).findLastIndex((l) => l.trim()), doc.lines.findIndex((l, i) => i > t.end && l.trim())];
      const told = beside.map((i) => ({ i, m: /^\s*(?:모두|총|전부|there (?:are|were))\s*(\d{1,3})\s*(?:개|건|명|곳|가지|종|대|of them)(?!\p{L}*\s*(?:중|가운데))[^\d:,]{0,12}$/iu.exec(doc.lines[i] ?? '') })).filter((x) => x.m);
      const sums = [...t.head.keys()].flatMap((c) => [writtenSum(t, c), sumOf(t, c)]), n = told.length === 1 ? Number(told[0].m[1]) : 0;
      if (n > 1 && n !== t.body.length && Math.abs(n - t.body.length) <= 3 && !sums.some((v) => near(v, n))) tell(told[0].i, 74, told[0].m[0].trim(), '바로 옆 목록의 행 수와 다름', `${t.body.length}`);
    }
    if (gone) {
      const names = gone.rest.map((r) => r.key), section = doc.lines.filter((_, i) => doc.sections[i] === t.section).join('\n');
      const counts = [...around(t).matchAll(/(?<![\d,.])(\d{1,4})\s*(?:건|개|명|곳|대|종|가지|행)/gu)].map((m) => Number(m[1]));
      short ||= counts.includes(t.body.length + names.length) && !counts.includes(t.body.length);
      const { x } = gone, whole = (x.chosen.every((y) => y.asked) || x.total >= 4) && !SOME.test(limits) && !PART.test(doc.lines.filter((l, i) => doc.sections[i] === t.section && !/^\s*\|/.test(l)).join('\n')) && !found(section, names).length && t.body.length > 1 && gone.rest.length === 1;
      if (short || whole && !topOnly(t, gone.rest)) tell(t.start, 80, names.join(', '), '원본에는 있는데 이 목록에 없음', short ? '적힌 합계나 개수에는 들어 있음' : '');
    }
    const size = t.head.findIndex((h) => /^(?:행\s?수|레코드\s?수|rows?(?:\s?count)?)(?:\s*\(.*\))?$/iu.test(h));
    if (size > 0) for (const [k, r] of t.body.entries()) { const S = sources.find((x) => !x.said && x.name.endsWith(`의 ${t.cells[0][k].s}`)), n = t.cells[size][k].n; if (S && n !== undefined && n !== S.size) tell(r.i, 88, t.cells[size][k].s, `${t.cells[0][k].s} 표의 행 수가 원본과 다름`, comma(S.size)); }
    // Every column of the total row is more than the rows come to: one of them is not there.
    if (!t.listed && !gone && t.totals.length === 1 && t.body.length > 2 && !SOME.test(limits) && !/평균|소계|average/iu.test(t.totals[0].c[0])) {
      const own = [...t.head.keys()].slice(1).map((c) => ({ n: cellOf(t.totals[0].c[c] ?? '').n, right: writtenSum(t, c), whole: t.cells[c].every((x) => x.n !== undefined || x.none), all: t.cells[c].every((x) => (x.n ?? 0) >= 0 && !x.dec) })).filter((x) => x.n !== undefined && x.whole && x.all && x.right);
      if (own.length > 1 && own.every((x) => x.n > x.right)) tell(t.totals[0].i, 73, t.totals[0].c.filter((x) => x).slice(0, 4).join(' | '), '합계 행의 모든 칸이 행을 더한 값보다 큼: 빠진 행이 있는지 볼 것', own.slice(0, 3).map((x) => comma(x.right)).join(', '));
    }
    const c = t.cells.findIndex((l, k) => ORDINAL.test(t.head[k]) && l.every((x) => Number.isInteger(x.n)));
    if (c >= 0) for (let k = 1; k < t.body.length; k++) if (t.cells[c][0].n === 1 && t.cells[c][k].n === t.cells[c][k - 1].n + 2) tell(t.body[k].i, 70, t.cells[c][k].s, '번호가 하나 건너뜀: 빠진 행이 있는지 볼 것');
  }
  // A list in order of size that ends before the smallest shows the largest only.
  function topOnly(t, rest) {
    return [...t.fits.keys()].some((c) => {
      const v = t.body.map((_, k) => valueAt(t, c, k)), left = adds(t, c, rest);
      return left !== null && v.length > 2 && v.every((n, k) => n !== null && (!k || n <= v[k - 1])) && left <= v.at(-1);
    });
  }
  // A figure the sources come to as a whole, in or out of the period, with one condition or none.
  function anywhere(f) {
    for (const S of sources) for (const scope of scopesOf(S, period, years)) {
      const rows = [];
      for (let i = 0; i < S.size; i++) if (!scope.test || scope.test(i)) rows.push(i);
      const kinds = [[rows]];
      for (const c of S.size > 20000 ? [] : S.columns.values()) if (!c.part && c.kind === 'text' && c.index.size <= 12) kinds.push([...c.index.keys()].map((v) => rows.filter((i) => String(c.cell(i)).trim() === v)));
      for (const groups of kinds) for (const h of aggregates(S, null, groups, { number: true })) if (h.values.some((v) => fits(f, v))) return true;
    }
    return false;
  }

  relations();
  rowsOnLines();
  namesInCells();
  kindsCounted();
  linesPointedAt();
  echoes();
  claims();
  questions();
  return [...said.values()].sort((a, b) => a.line - b.line);

  // `순지급 = 지급 - 환수` in every row but one, or but two whose figures are exchanged.
  function relations() {
    for (const t of grids) {
      const cols = t.cells.map((l, c) => (l.length > 4 && l.every((x) => x.n !== undefined) ? c : -1)).filter((c) => c >= 0 && !ORDINAL.test(t.head[c])), at = (c, k) => t.cells[c][k].n;
      for (const c of cols) for (const a of cols) for (const b of cols) for (const sign of [1, -1]) {
        if (a === c || b === c || a === b || sign > 0 && a > b) continue;
        const off = [], held = new Set();
        let used = 0, full = 0;
        for (const k of t.body.keys()) {
          if (!near(at(c, k), at(a, k) + sign * at(b, k))) { off.push(k); if (off.length > 2) break; continue; }
          if (at(b, k) && at(a, k)) used += 1;
          if (at(c, k) && at(b, k) && at(a, k)) full += 1;
          if (Math.abs(at(c, k)) >= 20) held.add(at(c, k));
        }
        if (!off.length || off.length > 2 || !used || held.size < 4 && full < 4 || t.body.length - off.length < 4) continue;
        const [k, j] = off, right = at(a, k) + sign * at(b, k);
        if (j === undefined) {
          // What it is off by stands in the row itself: a third figure belongs to the sum.
          if (t.cells.some((l) => l[k].n && near(Math.abs(l[k].n), Math.abs(at(c, k) - right))) || said.has(t.body[k].i)) continue;
          tell(t.body[k].i, 75, t.cells[c][k].s, `이 행만 ${t.head[a]} ${sign > 0 ? '+' : '-'} ${t.head[b]} = ${t.head[c]}이(가) 안 맞음`, comma(right));
          continue;
        }
        const mended = [a, b, c].find((x) => { const v = (y, r) => at(y, y === x ? (r === k ? j : k) : r); return at(x, k) !== at(x, j) && [k, j].every((r) => near(v(c, r), v(a, r) + sign * v(b, r))); });
        if (mended !== undefined) for (const r of off) tell(t.body[r].i, 76, t.cells[mended][r].s, `${t.head[mended]}이(가) ${t.body[r === k ? j : k].i + 1}줄과 맞바뀐 것으로 보임`, t.cells[mended][r === k ? j : k].s);
      }
    }
  }

  // A sentence, or another table, with a figure of one name that is a slip of the one its own row has.
  function echoes() {
    const rowsOf = new Map();
    for (const t of all) for (const [k, r] of t.body.entries()) { const name = t.link ? t.link.keys[k] : null; if (name && name.length > 1) { if (!rowsOf.has(name)) rowsOf.set(name, []); rowsOf.get(name).push({ t, k, i: r.i }); } }
    for (const [i, line] of doc.lines.entries()) {
      if (/^\s*#/.test(line) || said.has(i) || !/\d{3}/.test(line)) continue;
      const names = new Set(found(line.replace(/`/g, ' '), [...rowsOf.keys()].filter((n) => line.includes(n))).map((x) => x.name));
      for (const sentence of /^\s*\|/.test(line) ? [line] : line.split(/(?<=[^\d\s]\.)\s+/)) {
        const there = [...names].filter((n) => sentence.includes(n)), codes = there.filter((n) => n.replace(CODE, '') === ''), own = codes.length ? codes : there;
        if (own.length !== 1) continue;
        const rows = rowsOf.get(own[0]).filter((x) => x.i !== i);
        if (!rows.length) continue;
        const held = rowsOf.get(own[0]).flatMap(({ t, k }) => t.cells.flatMap((l, c) => [l[k].n, valueAt(t, c, k)])).filter((n) => n !== undefined && n !== null), figures = /^\s*\|/.test(line) ? split(line).map(figure).filter(Boolean) : labelled(sentence);
        for (const f of figures) {
          if (Math.abs(f.n) * 10 ** f.dec < 1000 || held.some((n) => Math.abs(Math.abs(n) - Math.abs(f.n)) <= 0.5 * 10 ** -f.dec)) continue;
          // Told beside the right one, or worked out from what stands on the line.
          if (figures.some((g) => figures.some((h) => g !== f && h !== f && g !== h && (near(Math.abs(f.n), Math.abs(g.n - h.n)) || near(f.n, g.n + h.n))))) continue;
          const right = rows.flatMap(({ t, k, i: at }) => t.cells.map((l, c) => ({ v: valueAt(t, c, k), at, h: t.head[c], x: t.fits.get(c), cell: l[k] }))).find(({ v, cell }) => v !== null && cell.n !== undefined && !figures.some((g) => near(g.n, v)) && slip(f.n, v, f.dec));
          if (!right || known(own[0], f.n) || printed(own[0], f.n)) continue;
          tell(i, 72, f.s, `${own[0]}의 ${right.h || '값'}이(가) ${right.at + 1}줄과 다름`, comma(right.v));
        }
      }
    }
  }

  // `ICE-89345 … 1,390,000원`, `seq=706`: the one record a line names by its key.
  function rowsOnLines() {
    const plainTables = sources.filter((S) => !S.said), native = (S) => [...S.columns.values()].filter((c) => !c.via && !c.part);
    for (const [i, line] of doc.lines.entries()) {
      if (/^\s*#/.test(line) || said.has(i) || late()) continue;
      const pairs = [...line.matchAll(/(?<![\w.])(?:[A-Za-z]\w*\.)?([A-Za-z_]\w*)\s*=\s*['"]?(\d{1,3}(?:,\d{3})+|[\w-]+(?:\.\d+)?)/g)].map((m) => ({ name: m[1], v: /^\d[\d,]*$/.test(m[2]) ? m[2].replace(/,/g, '') : m[2] })), codes = [...new Set(line.match(CODE) ?? [])];
      if (!pairs.length && !codes.length) continue;
      const hits = new Map();
      for (const S of plainTables) for (const c of native(S)) {
        if (c.kind !== 'text' && !pairs.some((x) => x.name === c.name)) continue;
        for (const v of [...(c.kind === 'text' ? codes : []), ...pairs.filter((x) => x.name === c.name).map((x) => x.v)]) if (c.has(v)) { const rows = c.index.get(v); if (rows.length === 1 && c.index.size > S.size * 0.95) hits.set(`${S.name} ${rows[0]}`, { S, row: rows[0], key: v, c }); }
      }
      if (hits.size > 1) { inBrackets(i, line, [...hits.values()]); continue; }
      if (hits.size !== 1) continue;
      const [{ S, row, key, c: own }] = hits.values();
      for (const { name, v } of pairs) {
        const c = S.columns.get(name), right = c && c !== own ? c.at(row) : null;
        if (right !== null && c.kind === 'number' && /^-?\d+(?:\.\d+)?$/.test(v) && !near(Number(v), right) && pairs.filter((x) => x.name === name).length === 1) tell(i, 86, `${name}=${v}`, `${key}의 ${name}이(가) 원본 행과 다름`, String(right));
      }
      // Words someone said on another line of another file are not this record's.
      if (/\.(?:txt|csv|tsv|jsonl|log)`?:\d/.test(line)) continue;
      const figures = labelled(line.replaceAll(key, ' '.repeat(key.length))), numbers = amountsAt(S, row, own);
      for (const f of figures) {
        if (Math.abs(f.n) < 1000 || f.dec || numbers.some((v) => near(Math.abs(v), Math.abs(f.n)))) continue;
        const right = numbers.find((v) => slip(f.n, v, 0) && !figures.some((g) => near(Math.abs(g.n), Math.abs(v))));
        if (right !== undefined && !known(key, f.n) && !printed(key, f.n)) tell(i, 86, f.s, `${key}의 값이 원본 행과 다름`, comma(right));
      }
      // `환수 / 실패 / IG-2` in a table: each word that a column of few kinds has, against that column.
      const parts = /^\s*\|/.test(line) ? split(line).flatMap((c) => c.split(/\s*[/,]\s*/)).map((x) => x.replace(/[`*]|\s*\([^()]*\)/g, '').trim()).filter((x) => x.length > 1) : [];
      for (const c of parts.length ? native(S) : []) {
        const right = c === own || c.kind !== 'text' || c.index.size > 60 ? null : c.at(row);
        if (right === null || line.includes(right)) continue;
        const said = parts.filter((x) => c.has(x) && !native(S).some((o) => o !== c && o.kind === 'text' && o.at(row) === x));
        if (said.length === 1) tell(i, 85, said[0], `${key}의 ${c.name}이(가) 원본 행과 다름`, right);
      }
    }
    function amountsAt(S, row, own) { return native(S).filter((c) => c !== own && c.kind === 'number').map((c) => c.at(row)).filter((v) => v !== null && Math.abs(v) >= 1000); }
    // `A-1 (시각, 금액) + A-2 (시각, 금액)`: what stands in the brackets right behind each key.
    function inBrackets(i, line, hits) {
      for (const { S, row, key, c: own } of hits) {
        const m = new RegExp(`${escaped(key)}[\`*]*\\s*\\(([^()]{3,120})\\)`, 'u').exec(line);
        if (!m || hits.some((h) => h.key !== key && m[1].includes(h.key))) continue;
        const sums = labelled(m[1]).filter((f) => Math.abs(f.n) >= 1000 && !f.dec), numbers = amountsAt(S, row, own), others = hits.filter((h) => h.key !== key);
        if (sums.length === 1 && numbers.length === 1 && !near(Math.abs(sums[0].n), Math.abs(numbers[0])) && (slip(sums[0].n, numbers[0], 0) || others.some((h) => amountsAt(h.S, h.row, h.c).some((v) => near(Math.abs(v), Math.abs(sums[0].n)))))) tell(i, 86, sums[0].s, `${key}의 값이 원본 행과 다름`, comma(numbers[0]));
        const times = [...m[1].matchAll(STAMP)].map((x) => moment(x[0])).filter((x) => x && x.clock.length > 10), [when, more] = S.times;
        if (when && !more && times.length === 1 && when.at(row) !== null && !tells(times[0], when.at(row))) tell(i, 86, times[0].s, `${key}의 시각이 원본 행과 다름`, wall(when.at(row)));
      }
    }
  }

  // `담당 | A-1, A-2`: several names in a cell, held against those the sources have for the name of the row.
  function namesInCells() {
    for (const t of grids) for (const [c, list] of t.cells.entries()) {
      const sets = list.map((x) => [...new Set(x.s.match(CODE) ?? [])].sort());
      if (sets.length < 3 || !sets.some((x) => x.length > 1) || list.some((x) => /[\p{L}\p{N}]/u.test(x.s.replace(CODE, ' '))) || late()) continue;
      const fine = [];
      for (const S of sources) for (const K of S.columns.values()) {
        if (K.part || K.kind !== 'text') continue;
        for (const [k, names] of t.cells.entries()) {
          if (k === c || k > 3) continue;
          const keys = names.map((x) => keyOf(K, x.s, t.head[k]));
          if (keys.includes(null) || new Set(keys).size !== keys.length) continue;
          const groups = K.rowsFor(keys);
          for (const f of S.columns.values()) {
            if (f === K || f.part || f.kind !== 'text' || !sets.flat().every((v) => f.has(v))) continue;
            for (const pass of readings(S, [K, f])) {
              const right = groups.map((g) => [...new Set(g.filter(pass).map((r) => f.at(r)).filter((v) => v !== null))].sort()), off = right.flatMap((v, r) => (v.join() === sets[r].join() ? [] : [r]));
              fine.push({ right, off, keys });
            }
          }
        }
      }
      const least = Math.min(...fine.map((x) => x.off.length)), best = fine.filter((x) => x.off.length === least), [{ right, off, keys } = {}] = best;
      if (!least || least > 2 || best.some((x) => String(x.right) !== String(right))) continue;
      const [a, b] = off, swapped = least === 2 && sets[a].join() === right[b].join() && sets[b].join() === right[a].join();
      if (!swapped && (least > 1 || sets.length < 4 || Math.abs(sets[a].length - right[a].length) > 1)) continue;
      for (const r of off) tell(t.body[r].i, 85, sets[r].join(', ') || '없음', `${keys[r]}의 ${t.head[c]}: ${swapped ? '다른 행과 맞바뀜' : '원본의 이름들과 다름'}`, right[r].join(', '));
    }
  }

  // `일치 7건, 불일치 5건`: the kinds of one column of words, each counted in its table of the same section.
  function kindsCounted() {
    for (const t of grids) for (const list of t.cells) {
      const kinds = new Map();
      for (const x of list) if (x.n === undefined && !x.time) kinds.set(x.s, (kinds.get(x.s) ?? 0) + 1);
      if (t.body.length < 4 || kinds.size < 2 || kinds.size > 5 || [...kinds.keys()].some((k) => !/^\p{L}[\p{L} ]{0,11}$/u.test(k)) || list.length !== [...kinds.values()].reduce((n, v) => n + v, 0)) continue;
      for (const [i, line] of doc.lines.entries()) {
        if (doc.sections[i] !== t.section || t.body.some((r) => r.i === i) || i === t.start || PART.test(line)) continue;
        const said = [...kinds].map(([k, n]) => ({ k, n, all: [...line.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escaped(k)}[\\s:은는이가*\`]{0,4}(\\d{1,4})(?![\\d,.])\\s?(?:건|개|명|곳)`, 'gu'))].map((m) => Number(m[1])) }));
        // Every kind is told, all of them together are not the rows or some are right: the others are miscounted.
        if (said.some((x) => x.all.length !== 1) || said.every((x) => x.all[0] !== x.n) && said.reduce((n, x) => n + x.all[0], 0) !== t.body.length) continue;
        const off = said.filter((x) => x.all[0] !== x.n);
        if (off.length) tell(i, 83, off.map((x) => `${x.k} ${x.all[0]}`).join(', '), '표에서 세면 다름', off.map((x) => `${x.k} ${x.n}`).join(', '));
      }
    }
  }

  // `talk.txt:12`, or a file and a line in cells of their own: what the report says stands there.
  function linesPointedAt() {
    const chat = sources.find((S) => S.said), names = new Map();
    for (const rel of texts.keys()) { const leaf = rel.split('/').pop(); names.set(leaf, names.has(leaf) ? null : rel); }
    const byFile = new Map(), rowOf = new Map();
    const linesOf = (rel) => { if (!byFile.has(rel)) byFile.set(rel, texts.get(rel).split('\n')); return byFile.get(rel); };
    const squeeze = (s) => s.replace(/\\(?=["|])/g, '').replace(/[\s`*]+/g, ''), mask = (s) => s.replace(/\d/g, '0');
    for (const t of grids) for (const [k, r] of t.body.entries()) rowOf.set(r.i, { t, k });
    for (const [i, line] of doc.lines.entries()) {
      if (/^\s*#/.test(line) || late()) continue;
      const at = rowOf.get(i), found = new Map();
      for (const m of line.matchAll(/([^\s|`"'()\[\],]+\.(?:txt|csv|tsv|jsonl|log))`?:L?(\d+)(?![\d,:~–-])/g)) found.set(`${m[1].split('/').pop()}:${m[2]}`, [m[1].split('/').pop(), Number(m[2])]);
      if (!found.size && at) {
        const file = at.t.cells.map((l) => l[at.k].s.split('/').pop()).filter((s) => names.get(s)), n = at.t.head.findIndex((h) => /^(?:물리적?\s*)?(?:줄|행|라인|line)\s*(?:번호|no\.?|number)?$/iu.test(h.replace(/\([^)]*\)/g, '').trim()));
        if (file.length === 1 && n >= 0 && Number.isInteger(at.t.cells[n][at.k].n)) found.set('row', [file[0], at.t.cells[n][at.k].n]);
      }
      if (found.size !== 1) continue;
      const [[leaf, n]] = found.values(), rel = names.get(leaf);
      if (!rel) continue;
      const here = linesOf(rel)[n - 1];
      if (here === undefined) continue;
      const whole = squeeze(rel.endsWith('l') ? here.replace(/\\"/g, '"') : here), place = `${leaf} ${n}줄`;
      let told = false;
      for (const m of line.matchAll(/"([^"\n]{8,})"|“([^”\n]{8,})”|`([^`\n]{8,})`/gu)) for (const raw of (m[1] ?? m[2] ?? m[3]).split(/…|\.{3}|⋯/)) {
        const part = squeeze(raw);
        if (told || part.length < 20 || /^[\w./:-]+$/.test(part) || whole.includes(part)) continue;
        const near2 = mask(whole).indexOf(mask(part));
        if (near2 >= 0) { told = true; tell(i, 87, raw.trim().slice(0, 60), `옮긴 글의 숫자가 ${place}과 다름`, whole.slice(near2, near2 + part.length).slice(0, 60)); continue; }
        const other = linesOf(rel).findIndex((l) => squeeze(l).includes(part)), away = other < 0 ? [...names].find(([, r]) => r && r !== rel && linesOf(r).some((l) => squeeze(l).includes(part))) : null;
        if (other >= 0 || away) { told = true; tell(i, 87, raw.trim().slice(0, 40), `옮긴 글이 ${place}에 없음`, other >= 0 ? `${leaf} ${other + 1}줄` : `${away[0]} ${linesOf(away[1]).findIndex((l) => squeeze(l).includes(part)) + 1}줄`); }
      }
      const row = told || !chat ? undefined : chat.columns.get('place').index.get(`${leaf}:${n}`)?.[0];
      if (row === undefined || !at) continue;
      // In a table, what stands under the time and under the sender is the message's own.
      const ms = chat.columns.get('at')?.at(row), times = at.t.cells.map((l) => l[at.k].time).filter((x) => x && x.clock.length > 10);
      if (ms && times.length === 1 && !tells(times[0], ms)) tell(i, 87, times[0].s, `시각이 ${place}과 다름`, wall(ms).slice(0, 16));
      const who = chat.columns.get('sender'), c = at.t.head.findIndex((h) => /^(?:발신자?|보낸\s?(?:이|사람)|작성자|별칭|이름|sender|from|author)(?:\s*\(.*\))?$/iu.test(h)), name = c < 0 ? '' : at.t.cells[c][at.k].s;
      if (name && who.at(row) && who.at(row) !== name && who.has(name)) tell(i, 87, name, `보낸 이가 ${place}과 다름`, who.at(row));
    }
  }

  // --- what sentences say of all of them ---

  function claims() {
    const CUT = /만\s(?:보면|놓고|따지면)|기준으로는|제외|빼면|빼고|다음으로|번째|둘째|셋째|제치|외에|보다\s|\b(?:except|among|next|than|second[- ](?:most|\w+est))\b/iu;
    for (const [i, line] of doc.lines.entries()) {
      if (/^\s*[#|]/.test(line) || late()) continue;
      for (const sentence of line.replace(/`/g, '').split(/(?<=[^\d\s]\.)\s+/)) {
        const clauses = sentence.split(/(?<=[이하하크작많적높낮길짧]고|이며|으며|지만|었고|였고),?\s+|;\s|,\s+(?=가장|제일)/u);
        for (const clause of clauses) {
          if (!/제외|빼면|빼고/u.test(clause)) { compared(i, clause, sentence); every(i, clause); }
          if (CUT.test(clause)) continue;
          most(i, clause, sentence);
          sole(i, clause);
        }
      }
    }
  }
  // Every name the sources have under a column's own condition, where the table shows some of them.
  function everyone(t, c) {
    const x = t.fits.get(c), at = `${t.start} ${c}`;
    if (!x || x.total < 2 || x.h.kind !== 'number' || (x.link.K.base ?? x.link.K).index.size > 5000) return null;
    if (!wholes.has(at)) {
      const { names } = under(x), keys = [...names.keys()];
      wholes.set(at, t.link && keys.length > t.body.length && x.link.k === t.link.k ? comes(x, [...names.values()]).map((v, k) => ({ key: keys[k], v })) : null);
    }
    return wholes.get(at);
  }
  function most(i, clause, sentence) {
    const m = MOST.exec(clause);
    if (!m) return;
    const down = LEAST.test(m[0]);
    const options = [];
    for (const t of all) {
      if (t.body.length < 2 || !t.link && t.listed) continue;
      const col = t.link?.k ?? t.cells.findIndex((l) => l.every((x) => x.n === undefined && !x.time && x.s) && new Set(l.map((x) => x.s)).size === l.length);
      if (col < 0) continue;
      const names = t.cells[col].map((x) => x.s.replace(/\s*\([^()]*\)\s*$/, '')), at = found(clause, names.filter((n) => n.length > 1));
      const others = at.length || !t.link || (t.link.K.base ?? t.link.K).index.size > 5000 ? [] : found(clause, [...(t.link.K.base ?? t.link.K).index.keys()].filter((n) => n.length > 1 && clause.includes(n)));
      if (new Set([...at, ...others].map((x) => x.name)).size !== 1) continue;
      const k = names.indexOf(at[0]?.name), name = at[0]?.name ?? others[0].name;
      for (const c of t.head.keys()) {
        if (c === col || ORDINAL.test(t.head[c]) || t.cells[c].filter((x) => x.n !== undefined).length < t.body.length) continue;
        // A rate or a mean is another measure than what it is taken of, and `무거운` is said of weights.
        if ([RATE, MEAN].some((re) => re.test(clause) && !re.test(t.head[c])) || RATE.test(t.head[c]) && !RATE.test(sentence)) continue;
        const said = SENSE.find(([re]) => re.test(m[0]));
        if (said && !said[1].test(t.head[c])) continue;
        const whole = everyone(t, c), v = whole ? whole.map((x) => x.v) : t.body.map((_, r) => valueAt(t, c, r)), who = whole ? whole.map((x) => x.key) : names, own = whole ? v[who.indexOf(t.link.keys[k] ?? name)] : v[k];
        if (own === undefined) continue;
        const head = t.listed && c === 1 && t.head.length === 2 ? `${doc.title(t.section)} ${t.head[c]}` : t.head[c];
        const top = down ? Math.min(...v) : Math.max(...v);
        options.push({ t, right: near(own, top), named: alike(head, clause), nearby: alike(head, sentence), here: t.section === doc.sections[i] || t.end < i && !all.some((o) => o.start > t.end && o.end < i), who: who.filter((_, r) => near(v[r], top)), what: t.head[c], name });
      }
    }
    // One name of another kind on the line narrows it down.
    const mine = options[0]?.name;
    if (!mine || all.some((t) => t.link && !t.link.keys.some((x) => x === mine) && found(clause, t.cells[t.link.k].map((x) => x.s).filter((s) => s.length > 1 && s !== mine)).some((x) => x.name !== mine))) return;
    // What the clause itself calls it; only where it does not, what the sentence does.
    if (options.every((o) => !o.named)) for (const o of options) o.named = o.nearby;
    const level = Math.max(...options.map((o) => o.named)), chosen = level > 0 ? options.filter((o) => o.named >= level - 1e-9) : options.filter((o) => o.here);
    if (!chosen.length || chosen.some((o) => o.right) || level <= 0 && options.some((o) => o.right && o.here)) return;
    // Which of several figures is meant is not said.
    if (new Set(chosen.map((o) => o.who.join())).size > 1) return;
    tell(i, 82, mine, `'${m[0].trim()}'이(가) 표와 다름: ${chosen[0].what || '값'}이(가) 가장 ${down ? '작은' : '큰'} 것은 ${chosen[0].who.join(', ')}`);
  }
  // The values of a source's columns of words that a clause names: `[{ c, name, at }]`, each by its column.
  function namesIn(S, clause) {
    const codes = [...clause.matchAll(CODE)], out = [];
    for (const c of S.columns.values()) {
      if (c.part || c.kind !== 'text' || S.said && c.name !== 'sender' && c.name !== 'code') continue;
      const small = c.base ?? c;
      c.many ??= small.size > 300 && new Set(small.raw.slice(0, 2000)).size > 300;
      const at = c.many ? codes.filter((x) => c.has(x[0])).map((x) => ({ name: x[0], at: x.index })) : found(clause, [...(c.base ?? c).index.keys()].filter((k) => k.length > 1));
      out.push(...at.map((x) => ({ c, ...x })));
    }
    return out;
  }
  // The rows a claim may be about: those of the period, under each value the request itself names
  // (`label = 'Q7'`) or under none. It is wrong only where it is wrong for each of them.
  function readings(S, not) {
    const [scope] = scopesOf(S, period, years);
    const asked = [...S.columns.values()].flatMap((c) => (!c.part && c.kind === 'text' && !not.includes(c) && (c.base ?? c).index.size <= 60 ? [...(c.base ?? c).index.keys()].filter((v) => v.length > 2 && request.includes(v)).map((v) => (r) => c.at(r) === v) : []));
    return [() => true, ...asked].map((f) => (r) => (!scope.test || scope.test(r)) && f(r));
  }
  function rowsWith(S, [first, ...rest]) { return first.c.rowsFor([first.name])[0].filter((r) => rest.every((x) => x.c.at(r) === x.name)); }
  function some(list) { return `${list.slice(0, 3).join(', ')}${list.length > 3 ? ` 등 ${list.length}개` : ''}`; }

  // `고장이 나온 장비는 EQ-1 하나뿐이다`, `A는 B에서만 나왔다`, `LK-1은 보류 1건만 있다`: the others the sources have.
  function sole(i, clause) {
    const m = ONLY.exec(clause);
    if (!m || /\d\s*(?:건|개|명)?\s*(?:이상|이하|초과|미만)|대비|(?:그|이)\s?중|가운데/u.test(clause)) return;
    const before = clause.slice(0, m.index) + m[0].replace(/\s*만$/u, ''), counted = /\d\s*(?:건|개|명|번|회)$/u.test(before);
    if (/만/u.test(m[0]) && !/(?:에서|에게|에|으로|로|하나|한\s?곳|한\s?명)$/u.test(before) && !counted) return;
    const verdicts = [];
    for (const S of sources) {
      const named = namesIn(S, clause);
      // The names right before `뿐`, and what is said of them.
      for (const last of named) {
        const between = clause.slice(last.at + last.name.length, m.index);
        if (last.at > m.index || !/^\s*(?:섬|시|점|관|동|호|씨|님)?\s*(?:에서|에게|에|으로|로|(?:기록|거래|상태)?\s*(?:이|가|은|는)?\s*\d+\s*(?:건|개|명|번|회)?)?\s*$/u.test(between)) continue;
        const listed = new Set(named.filter((x) => x.c === last.c).map((x) => x.name));
        for (const b of new Set(named.filter((x) => x.c !== last.c && !listed.has(x.name)).map((x) => x.c))) {
          const others = named.filter((x) => x.c === b && !listed.has(x.name));
          if (new Set(others.map((x) => x.name)).size !== 1) continue;
          for (const pass of readings(S, [last.c, b])) {
            const have = new Set(rowsWith(S, [others[0]]).filter(pass).map((r) => last.c.at(r)).filter((v) => v !== null));
            verdicts.push(have.has(last.name) && [...have].some((v) => !listed.has(v)) ? { rest: [...have].filter((v) => !listed.has(v)), of: others[0].name } : null);
          }
        }
      }
    }
    // A column that says there is none: `입금이 없는 것은 A 하나뿐`.
    const none = /(\p{L}{2,})(?:이|가)?\s*(?:없는|안\s?된|빠진)/u.exec(clause);
    if (none && !verdicts.length) for (const t of grids) {
      if (!t.link) continue;
      const listed = found(clause, t.link.keys.filter(Boolean)).map((x) => x.name), c = t.head.findIndex((h) => h.includes(stem(none[1])));
      if (!listed.length || c < 0) continue;
      const have = t.link.keys.filter((_, k) => t.cells[c][k].none || t.cells[c][k].n === 0);
      verdicts.push(listed.every((n) => have.includes(n)) && have.length > listed.length ? { rest: have.filter((n) => !listed.includes(n)), of: `${none[1]} 없음` } : null);
    }
    if (!verdicts.length || verdicts.includes(null)) return;
    tell(i, 81, m[0].trim(), `${verdicts[0].of}: 원본에 더 있음`, some(verdicts[0].rest));
  }

  // `거래는 모두 완료됐다`, `취소된 주문은 없다`: one record that says otherwise is enough.
  function every(i, told) {
    const clause = told.replace(/\([^()]*\)/g, ' '), word = /(?:모두|전부|모든|전원|빠짐없이|예외\s?없이)(?!\s*\d|\p{L})|\b(?:all|every)\b(?!\s*\d)/iu.exec(clause), all = word !== null, none = /(?:은|는|이|가|도)\s*(?:한\s?(?:건|명|개|곳)도\s*|전혀\s*)?없(?:다|었다|음|습니다|었습니다)\s*[.]?\s*$/u.test(clause);
    if (!all && !none || /\d|않|아니|못|제외|빼|중\s|가운데|대부분|자료|기재|확인|차이|문제|이상|영향|필요|수\s?없/u.test(clause.replace(CODE, ''))) return;
    if (all && /[와과]\s*\S+\s*$/u.test(clause.slice(0, word.index))) return;
    const verdicts = [];
    for (const S of sources) {
      const named = namesIn(S, clause);
      if (!named.length || S.said || named.length > 3) continue;
      const passes = readings(S, named.map((x) => x.c));
      // Which of the names is said of the others is not known: any that makes it true will do.
      for (const x of none ? [null] : named.filter((y) => y.at > word.index && (named.length > 1 || y.at - word.index < (word[0] === '모든' ? 12 : 5)) && (y.c.base ?? y.c).index.size <= 12)) for (const pass of passes) {
        const rest = named.filter((y) => y !== x);
        const rows = (rest.length ? rowsWith(S, rest) : Array.from({ length: S.size }, (_, r) => r)).filter(pass);
        const off = none ? rows : rows.filter((r) => x.c.at(r) !== null && x.c.at(r) !== x.name);
        verdicts.push(rows.length && off.length ? { n: off.length, what: none ? named.map((y) => y.name).join(' ') : [...new Set(off.map((r) => x.c.at(r)))].slice(0, 3).join(', ') } : null);
      }
    }
    // Every word of it has to be known: `취소된 주문`, not `취소된 주문의 사유`.
    if (!verdicts.length || verdicts.includes(null)) return;
    const { n, what } = verdicts[0];
    tell(i, 79, none ? '없다' : '모두', `원본에는 그렇지 않은 기록이 있음(${what})`, `${n}건`);
  }

  // `A가 B보다 매출이 크다`, `해마다 늘었다`: held against the table that has both, or its rows in order.
  function compared(i, clause, sentence) {
    const than = /보다\s/u.exec(clause), trend = /(?:해마다|매년|매달|달마다|매주|계속|꾸준히|줄곧)\s*(늘|증가|올|줄|감소|떨어|내)/u.exec(clause);
    if (!than && !trend || /않|아니|못|\d\s*배/u.test(clause)) return;
    const options = [];
    for (const t of all) {
      const col = t.link?.k ?? t.cells.findIndex((l) => l.every((x) => x.n === undefined && x.s) && new Set(l.map((x) => x.s)).size === l.length);
      if (col < 0) continue;
      const names = t.cells[col].map((x) => x.s.replace(/\s*\([^()]*\)\s*$/, '')), pair = than ? found(clause, names.filter((n) => n.length > 1)) : [];
      if (than && (pair.length !== 2 || pair[0].name === pair[1].name)) continue;
      if (trend && !names.every((n) => /^\d{1,4}\s?(?:년|월|주차|일)?$|^\d{4}-\d\d/u.test(n))) continue;
      for (const c of t.head.keys()) {
        if (c === col || ORDINAL.test(t.head[c]) || t.cells[c].some((x) => x.n === undefined) || [RATE, MEAN].some((re) => re.test(sentence) !== re.test(t.head[c]))) continue;
        const v = t.body.map((_, k) => valueAt(t, c, k)), named = alike(t.head[c], clause) || alike(t.head[c], sentence) * 0.8;
        if (!named) continue;
        if (trend) { const down = /줄|감소|떨어|내/u.test(trend[1]), k = v.findIndex((x, r) => r && (down ? x > v[r - 1] : x < v[r - 1])); options.push({ named, right: k < 0, why: `${names[k - 1]} ${comma(v[k - 1] ?? 0)} → ${names[k]} ${comma(v[k] ?? 0)}`, said: trend[0] }); continue; }
        const rest = clause.slice(than.index), size = /(많|크|큰|높|길|긴|무거|비싸)|(적|작|낮|짧|가벼|싸)/u.exec(rest);
        // `A가 B보다`: the one before `보다` is what it is held against.
        const against = pair.filter((x) => x.at < than.index).at(-1), other = pair.find((x) => x !== against);
        if (!size || clause.slice(against.at + against.name.length, than.index).trim().length > 4) continue;
        const [x, y] = [other, against].map((z) => v[names.indexOf(z.name)]);
        options.push({ named, right: size[1] ? x > y : x < y, why: `${other.name} ${comma(x)}, ${against.name} ${comma(y)}`, said: `${against.name}보다 ${size[0]}` });
      }
    }
    const level = Math.max(...options.map((o) => o.named)), chosen = options.filter((o) => o.named >= level - 1e-9);
    if (chosen.length && !chosen.some((o) => o.right)) tell(i, 80, chosen[0].said, '표의 값과 다름', chosen[0].why);
  }

  // The questions of the request the report has no part for: it numbers its parts as the request does.
  function questions() {
    const asked = questionsOf(request);
    if (asked.length < 3) return;
    const own = new Map();
    for (const h of doc.heads) for (const n of numbersOf(h.title)) if (n <= asked.length && !own.has(n)) own.set(n, h);
    const gone = asked.filter((q) => !own.has(q.n));
    if (!gone.length || gone.length > 2 || own.size < 2 || own.size < asked.length * 0.6) return;
    const body = doc.lines.join('\n');
    for (const q of gone) {
      if (new RegExp(`(?<!\\d)${q.n}\\s*(?:번|항)|(?:문항|질문|요청|Q)\\s*${q.n}(?!\\d)|(?<!\\d)\\d{1,2}\\s*[~–·,-]\\s*${q.n}(?!\\d)\\s*번`, 'u').test(body)) continue;
      const before = own.get([...own.keys()].filter((n) => n < q.n).sort((a, b) => b - a)[0]), at = before ? before.i : 0;
      if (said.has(at)) said.delete(at);
      tell(at, 88, `요청 ${q.n}번`, '이 물음에 대한 답이 보이지 않음', q.text.slice(0, 60));
    }
  }
}

const MOST = /(?:가장|제일)\s+(?:\p{L}+\s+)?(?:많|크|큰|컸|커|높|무거|무겁|길|긴|길었|비싸|비싼|빠르|빠른|오래|붐비|붐볐|흔|잦|적|작|낮|가벼|가볍|짧|드문|드물)\p{L}*|(?:최다|최대|최고|최저|최소)(?=\s*(?:는|은|인)\s)|\b(?:most|highest|largest|biggest|longest|greatest|fewest|lowest|smallest|shortest)\b/iu;
const RATE = /[율률](?!\p{L}{2})|비율|비중|%|\b(?:rate|ratio|share)\b/iu, MEAN = /평균|단가|\b(?:average|mean)\b/iu;
const SENSE = [[/무거|무겁|가벼|가볍/u, /무게|체중|중량|weight|mass|kg|lb|\(g\)/iu], [/길|긴|짧/u, /길이|시간|기간|일수|수명|거리|length|time|hour|day|분\)|초\)|세\)/iu], [/비싸|비싼/u, /가격|요금|금액|단가|비용|값|원|price|cost|fare/iu]];
const LEAST = /적|작|낮|가벼|가볍|짧|드문|드물|최저|최소|fewest|lowest|smallest|shortest/iu;
const ONLY = /\s*(?:하나|한\s?곳|한\s?명|한\s?건|1\s?(?:건|곳|개|명))?\s*(?:뿐|만(?=\s|이|$|\s*[.,]))|이\s?유일/u;
const COUNTER = /^(?:건|개|명|대|마리|회|번|곳|장|통|편|권|줄|행)/u;
const GENERIC = new Set('가장 많은 적은 값 수 합계 총 전체 것 표 항목 단위 경우 이고 이다 있는 나온 the of with is and'.split(' '));
const wordsOf = (s) => [...new Set((s.replace(/\([^()]*\)/g, ' ').match(/[\p{L}]{2,}|수/gu) ?? []).map((w) => stem(w).toLowerCase()).filter((w) => w.length > 1 && !GENERIC.has(w)))];
// `순지급` is another measure than `지급`; `순서` and `순위` are none.
const NET = /^순(?![서위번차])\p{L}/u;
// A word that names a figure: one no heading has is of another list.
const MEASURE = /^순(?![서위번차])\p{L}|(?:액|금|량|료|비용|지급|반환|회수|환수|신고|매출|차이)$/u;
// How much of a heading's words a text has: 0 to 1.
function alike(head, text) {
  const own = wordsOf(head), other = wordsOf(text);
  return own.length ? own.filter((w) => other.some((o) => o === w || Math.min(o.length, w.length) > 1 && (o.startsWith(w) || w.startsWith(o) || (o.endsWith(w) || w.endsWith(o)) && NET.test(o) === NET.test(w)))).length / own.length : 0;
}

// `1975~1979년`, `2005년 이상 2009년 이하`, `2000년(year=2000)`: the years a request keeps to.
function yearsOf(request) {
  const all = [...request.matchAll(/(?<![\d-])((?:19|20)\d\d)\s*년?\s*(?:~|–|-|부터|이상|에서)\s*((?:19|20)\d\d)\s*년?(?!\d|-\d)/gu)].map((m) => [Number(m[1]), Number(m[2])]);
  return all.length && all.every(([a, b]) => a === all[0][0] && b === all[0][1]) ? all[0] : null;
}

function questionsOf(request) {
  let best = [];
  const lines = request.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*(?:#{1,6}\s*)?(?:\*\*)?1[.)]\s/.test(lines[i])) continue;
    const list = [];
    for (let k = i; k < lines.length; k++) {
      const m = /^\s*(?:#{1,6}\s*)?(?:\*\*)?(\d{1,2})[.)]\s+(.*)$/.exec(lines[k]);
      if (m && Number(m[1]) === list.length + 1) list.push({ n: Number(m[1]), text: m[2].trim() }); else if (m && Number(m[1]) === 1) break;
    }
    if (list.length > best.length) best = list;
  }
  return best;
}
function numbersOf(title) {
  const m = /^(?:문항|질문|항목|요청|의뢰|답변|Q|제)?\s*(\d{1,2})(?:\s*(?:[~–-]|[·,]|및)\s*(\d{1,2}))?\s*(?:번|항|[.):]|\s|$)/iu.exec(title) ?? /(?:문항|질문|요청|의뢰|항목)\s*(\d{1,2})(?:\s*[~–·,-]\s*(\d{1,2}))?/u.exec(title);
  return m ? Array.from({ length: Math.max(1, Math.min(20, Number(m[2] ?? m[1]) - Number(m[1]) + 1)) }, (_, k) => Number(m[1]) + k) : [];
}

// Adds to `entries` (claimLines' lines) what the report worked out again says of them. A marker that was recomputed
// and a line sent back keep their verdict. `excerptOf` shortens a line for the list.
const OWN_CLI = /\blazyel(?:\.mjs)?["']?\s+(?:evidence|report|finish)\b/;
export function reworkEntries({ text, entries, store, workspace, report, since = Infinity, allowed = () => true, statOf, excerptOf, deadline = Infinity }) {
  if (!workspace || !/\d/.test(text)) return;
  const written = new Set(store.writes.map((w) => w.leaf?.normalize('NFC'))), leaf = (path) => path.split('/').pop();
  const material = readMaterial(workspace, (rel) => {
    const path = join(workspace, rel), stat = allowedEvidenceName(relative(workspace, path)) && allowed(path) && !written.has(leaf(rel).normalize('NFC')) ? statOf(path) : null;
    return Boolean(stat?.isFile()) && !(stat.birthtimeMs > since);
  }, deadline);
  if (!material) return;
  const items = store.items.filter((item) => item.text);
  const request = [store.request, ...items.filter((item) => item.tool === 'read' && store.request.includes(leaf(item.path))).map((item) => item.text)].join('\n');
  const outputs = items.filter((item) => !OWN_CLI.test(item.command ?? '') && !(report && (item.made ?? item.command ?? item.path ?? '').includes(report))).map((item) => item.text);
  const found = reworked({ text, request, material, outputs, deadline });
  // A total that comes out once a row above it is put right is not the one that is wrong.
  for (const entry of entries) {
    const right = entry.hint ? amountOf(/더하면 ([-\d,.]+)/.exec(entry.hint)?.[1]) : NaN;
    if (right && entry.unseen.some((v) => found.some((f) => f.line < entry.line && entry.line - f.line < 80 && f.off.some((n) => near(n, right - amountOf(v)))))) { delete entry.hint; delete entry.unseenKind; }
  }
  for (const f of found) {
    const entry = entries[f.line - 1];
    if (!entry || entry.verdict === 'verified' || entry.unseenKind === 'differs' || entry.hint) continue;
    // Sent back for its marker already: that stays, and what is wrong with the line itself is said before it.
    const blocked = entry.verdict === 'block' ? ` · ${entry.reason}` : '';
    delete entry.check;
    Object.assign(entry, { verdict: entry.verdict === 'none' ? 'advisory' : entry.verdict, excerpt: excerptOf(text.split('\n')[f.line - 1]), unseenKind: 'differs', unseen: [f.said], reason: `${f.why}${f.right ? ` (다시 세면 ${f.right})` : ''}${blocked}` });
  }
}
