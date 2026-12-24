// Figures a report worked out itself: a sum, a difference, an average, a ratio, or a count beside its
// own list. No marker backs them and no output has to hold them, so nothing else checks them.
// Each one is worked out again from the report's own tables, lists and lines. It is reported when
//   - the items are all there and come to something else (`right` is what they come to), or
//   - nothing in the report gives it and no output of the conversation shows it either.
// A figure any output shows, the conversation's own scripts included, was worked out by a program and
// is left alone. A report holding a wrong item with a right sum is not this check's business.

import { cellNumber, tablesOf, withoutMarkers } from './judge.mjs';
import { wordIn } from './reading/names.mjs';
import { lineValues } from './values.mjs';

const TOTAL = /합계|총계|총합|총액|소계|누계|\b(?:sub)?total\b|\bsum\b/iu;
const LABEL = '합계|총계|총합|총액|소계|누계|차이|차액|격차|평균|비율|비중|\\b(?:sub)?total|\\bsum|\\bdifference|\\baverage|\\bmean|\\bratio';
// `합계: 1,200원`, `차이 합계는 **-300원**`: up to a few characters between the word and its figure, and
// no other clause. `1,200원 차이`: the figure first.
const BEFORE = new RegExp(`(?:${LABEL})[^\\d.;,|\\n]{0,14}$|(?<!\\p{L})(?:총|전체)\\s*$`, 'iu');
const AFTER = /^\s?(?:원|건|명|개|줄|행|회)?\s*(?:의\s*)?(?:차이|차액|격차)(?!\p{L}*\s*(?:없|아니))/u;
const OPERATOR_AFTER = /^\s?(?:원|건|명|개|줄|행|회|만|억)*\s*[)\s]*(?:[+−×÷/*]|-\s|에서)/u;
const SEARCH_MS = 400;
const UNION = /합집합|중복|고유|\b(?:union|distinct|unique)\b/iu;
const UNKNOWN = /미확인|확인하지\s*못|확인\s*불가|확인되지\s*않|알\s*수\s*없|not verified|unverified|could not/iu;
const plain = (line) => withoutMarkers(line).replace(/\*\*|__/g, '').replace(/−/g, '-');
const amount = (n) => n.scaled ?? n.value;
const squeeze = (s) => s.replace(/\([^)]*\)/g, '').replace(/[\s`*−-]/g, '').toLowerCase();
const shown = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 6 });
const near = (a, b) => Math.abs(a - b) < 1e-6;
const sum = (list) => list.reduce((s, x) => s + x, 0);

// `7건(`A-1`, `A-2`)`: a count whose brackets hold nothing but that many names of one shape. An
// `등`, `외`, `예:` or a value among them makes it something else.
const LISTED = /(?<![\d.,-])(\d{1,3})\s?(?:건|개|명|곳|종|행)?\s?\(([^()\n]+)\)/gu;
const CODE = /^`?((?:[A-Za-z]+[-_])+\d+)`?$/;
function listed(line) {
  const out = [];
  for (const m of line.matchAll(LISTED)) {
    const names = m[2].split(/\s*(?:→|=>|⇒)/)[0].split(/\s*[,、·]\s*/).map((s) => CODE.exec(s.trim())?.[1]);
    if (names.length < 2 || names.includes(undefined) || /(?:각각?|매|중|당)\s*$/u.test(line.slice(0, m.index))) continue;
    if (new Set(names.map((n) => n.replace(/\d+$/, ''))).size !== 1) continue;
    const right = new Set(names).size;
    if (right !== Number(m[1])) out.push({ text: m[0].slice(0, m[0].indexOf('(')).trim(), right, why: 'list' });
  }
  return out;
}

// `42,740,000 - 41,382,000 = 1,358,000`: a sum the line writes out, and what it says it comes to.
const TERM = '\\d[\\d,]*(?:\\.\\d+)?(?:\\s?[원건명개줄행회])?';
const EQUATION = new RegExp(`(?<![\\p{L}\\p{N}.,)+*×/÷-]\\s*|[(]\\s*[-+]\\s*)([-+]?${TERM}(?:\\s+[+-]\\s+${TERM})+)[\\s\`]*=[\\s\`]*([-+]?${TERM})(?![\\d만억천%.]|\\s*[-+*×/÷]\\s*\\d)`, 'gu');
const worth = (expression) => sum((expression.replace(/\s|,(?=\d{3})/g, '').match(/[+-]?\d+(?:\.\d+)?/g) ?? []).map(Number));
function equations(line) {
  return [...line.matchAll(EQUATION)].flatMap(([, left, said]) => (near(Math.abs(worth(left)), Math.abs(worth(said))) || !/[1-9]/.test(said) ? [] : [{ text: said.trim(), right: worth(left), why: 'sum' }]));
}

// The column of `table` a prose line speaks of: the one whose heading the line repeats, else the only
// one of large numbers.
function columnFor(table, line, columns) {
  const said = squeeze(line);
  const named = columns.filter((c) => { const h = squeeze(table.head[c] ?? ''); return h.length >= 2 && said.includes(h); });
  // `순지급-인정액` also names `순지급` and `인정액`: the longest heading is the one meant.
  if (named.length) return named.sort((a, b) => squeeze(table.head[b]).length - squeeze(table.head[a]).length)[0];
  const large = columns.filter((c) => table.rows.some((r) => Math.abs(cellNumber(r.c[c] ?? '')) >= 1000));
  return large.length === 1 ? large[0] : null;
}

// The figures of `text` that are wrong by its own items or stand nowhere: `{ line, text, right }`,
// `right` null where the report does not hold the items. `skip`: lines already decided.
export function recount(text, store, { skip = new Set(), deadline = Infinity } = {}) {
  const lines = text.split('\n');
  const tables = tablesOf(lines);
  const rowOf = new Map();
  for (const t of tables) {
    t.head = lines[t.start].trim().replace(/^\||\|$/g, '').split('|').map((c) => plain(c).trim());
    t.body = t.rows.filter((r) => !TOTAL.test(r.c[0] ?? '') && r.c.some((c) => c));
    t.width = Math.max(0, ...t.body.map((r) => r.c.length));
    t.columns = Array.from({ length: t.width }, (_, c) => c).filter((c) => t.body.length > 1 && t.body.every((r) => cellNumber(r.c[c] ?? '') !== null));
    for (const r of t.rows) rowOf.set(r.i, { t, r });
  }
  const column = (t, c, rows = t.body) => sum(rows.map((r) => cellNumber(r.c[c])));
  const found = [];
  let fenced = false, section = 0;
  for (const [i, raw] of lines.entries()) {
    if (/^\s*(?:```|~~~)/.test(raw)) { fenced = !fenced; continue; }
    if (/^\s*#/.test(raw)) { section = i; continue; }
    if (fenced || /^\s*>/.test(raw) || skip.has(i + 1) || UNKNOWN.test(raw)) continue;
    const line = plain(raw);
    const at = rowOf.get(i);
    if (at && !at.t.body.includes(at.r)) {
      if (!at.t.body.length) continue;
      const own = at.r.c.map((c) => cellNumber(c));
      for (const [c, n] of own.entries()) {
        if (n === null || Math.abs(n) < 10) continue;
        const right = at.t.columns.includes(c) && !UNION.test(at.t.head[c] ?? '') ? column(at.t, c) : null;
        const others = own.filter((x, k) => k !== c && x !== null);
        if (right !== null && near(right, n) || works(n, others)) continue;
        // `1,350줄 (1–1,350)`: a column of amounts with a remark.
        if (right === null && near(sum(at.t.body.map((r) => { const v = lineValues(plain(r.c[c] ?? '')).numbers[0]; return v ? amount(v) : NaN; })), n)) continue;
        found.push({ line: i + 1, text: at.r.c[c], n, right });
      }
      continue;
    }
    if (!/\d/.test(line)) continue;
    for (const f of [...listed(line), ...equations(line)]) found.push({ line: i + 1, ...f });
    const { numbers } = lineValues(line);
    // Where the figure stands under its items: the nearest table of this section, and the list below.
    const above = tables.filter((t) => t.start >= section && t.end < i);
    const indent = /^\s*/.exec(raw)[0].length;
    const items = [];
    for (let k = i + 1; k < lines.length && /^\s*[-*+]\s/.test(lines[k]) && /^\s*/.exec(lines[k])[0].length > indent; k++) items.push(lineValues(plain(lines[k])).numbers.map(amount));
    for (const v of numbers) {
      const before = line.slice(0, v.index), after = line.slice(v.index + v.text.length), n = amount(v);
      if (!(BEFORE.test(before.replace(/`/g, '')) && !OPERATOR_AFTER.test(after) || AFTER.test(after.replace(/`/g, ' ')))) continue;
      if (Math.abs(n) < 10 && Number.isInteger(n) || v.approx) continue;
      const others = numbers.filter((x) => x !== v).map(amount);
      if (works(n, others) || runs(n, numbers.map(amount)) || spelled(line, n) || each(line, n) || items.length > 1 && [0, 1].some((k) => items.every((x) => x.length > k) && near(sum(items.map((x) => x[k])), n))) continue;
      let right = null, done = false;
      for (const t of tables) {
        if (done) break;
        const rows = t.body.filter((r) => r.c.some((c) => /\d/.test(c) && c.length < 24 && cellNumber(c) === null && wordIn(line, c)));
        for (const c of t.columns) {
          const whole = column(t, c);
          if (near(whole, n) || rows.length > 1 && near(column(t, c, rows), n) || near(sum(t.body.map((r) => Math.abs(cellNumber(r.c[c])))), n)) done = true;
          else for (let g = 0; !done && g < t.width; g++) {
            const names = new Set(t.body.map((r) => r.c[g]).filter((x) => x && cellNumber(x) === null && line.includes(x)));
            for (const name of names) if (near(column(t, c, t.body.filter((r) => r.c[g] === name)), n)) done = true;
          }
        }
        // Totals of one table added or taken from each other.
        if (!done) done = works(n, [...others, ...t.columns.map((c) => column(t, c))]);
        // The items are named only where nothing else on the line could be meant: no other amount before
        // it, and not a count of distinct things, which the parts do not add up to.
        if (done || t !== above.at(-1) || !TOTAL.test(before) || UNION.test(line) || numbers.some((x) => x.index < v.index && Math.abs(amount(x)) >= 1000)) continue;
        const c = columnFor(t, before, t.columns);
        if (c !== null && (rows.length === 0 || rows.length > 1)) right = column(t, c, rows.length ? rows : t.body);
      }
      if (done) continue;
      if (right === null && items.length > 1 && !UNION.test(line) && TOTAL.test(before) && items.every((x) => x.length)) right = sum(items.map((x) => x[0]));
      found.push({ line: i + 1, text: v.text, n, right });
    }
  }
  if (!found.length) return [];
  // What the report itself contradicts needs no look at the outputs.
  const open = unprinted(found.filter((f) => !f.why).map((f) => f.n), store, Math.min(deadline, Date.now() + SEARCH_MS));
  return found.filter((f) => f.why || open?.has(String(Math.abs(f.n))));
}

// Whether `n` is a sum or a difference of two of `list`, all of it added, or a ratio of two.
function works(n, list) {
  if (list.length < 2) return false;
  const decimals = (String(n).split('.')[1] ?? '').length;
  const set = new Set(list);
  for (const a of set) for (const b of [n - a, a - n, a + n]) if (set.has(b) && (b !== a || list.indexOf(a) !== list.lastIndexOf(a))) return true;
  if (near(sum(list), n)) return true;
  return decimals > 0 && list.some((a) => list.some((b) => b && [a / b, 100 * a / b, 100 * (a - b) / b].some((x) => Math.abs(x - n) <= 0.51 * 10 ** -decimals)));
}

// Whether neighbours among the figures of a line add up to `n`, with their signs or without.
function runs(n, list) {
  for (let a = 0; a < list.length; a++) {
    let signed = list[a], size = Math.abs(list[a]);
    for (let b = a + 1; b < list.length; b++) {
      signed += list[b];
      size += Math.abs(list[b]);
      if (near(signed, n) || near(size, n)) return true;
    }
  }
  return false;
}
// Whether the line writes the sum out: `38 + 52 + 8 = 98`.
const CHAIN = /\d[\d,.]*(?:\s?[원건명개줄행회])?(?:\s*[+-]\s*\d[\d,.]*(?:\s?[원건명개줄행회])?)+/gu;
const spelled = (line, n) => [...line.matchAll(CHAIN)].some(([m]) => near(worth(m), n));
// `각 6,000건씩 총 18,000건`: how many there are of them may stand in words.
const each = (line, n) => [...line.matchAll(/(\d[\d,]*)\s?\p{L}{0,2}씩/gu)].some(([, x]) => n % Number(x.replaceAll(',', '')) === 0);

// Those of `figures` that no output and no request shows, with or without its commas, decimals or 만.
// One pass over the texts for all of them: a long record holds tens of megabytes. Null when `until` came first.
const LAZYEL = /\blazyel(?:\.mjs)?["']?\s+(?:evidence|report|finish)\b/;
const commas = (digits) => digits.replace(/^\d+/, (whole) => Number(whole).toLocaleString('en-US'));
function unprinted(figures, store, until) {
  const left = new Map();
  for (const n of figures) {
    const digits = String(Math.abs(n)), forms = [digits, commas(digits)];
    if (Math.abs(n) >= 10000 && n % 10000 === 0) forms.push(`${Math.abs(n) / 10000}만`, `${commas(String(Math.abs(n) / 10000))}만`);
    // `33.33333` rounds to `33.3`.
    if (digits.includes('.')) forms.push(digits.slice(0, -1));
    for (const form of forms) left.set(form, [...(left.get(form) ?? []), digits]);
  }
  const shown = (text, at, form, digits) => {
    const end = text.slice(at + form.length, at + form.length + 24), back = text.slice(Math.max(0, at - 2), at);
    if (/[\d.]$/.test(back) || /\d,$/.test(back) && form.includes(',')) return false;
    if (digits.includes('.') && form === digits.slice(0, -1)) {
      const m = /^\d+/.exec(end);
      return m !== null && Number(form + m[0]).toFixed(digits.length - digits.indexOf('.') - 1) === digits;
    }
    return !/^\d/.test(end) && !(form.includes(',') && /^,\d{3}/.test(end)) && !(!digits.includes('.') && /^\.\d*[1-9]/.test(end));
  };
  for (const item of [{ text: store.request }, ...store.items]) {
    if (!item.text || item.grade === 'typed' || LAZYEL.test(item.command ?? '')) continue;
    if (!left.size) break;
    if (Date.now() > until) return null;
    const any = () => new RegExp([...left.keys()].sort((a, b) => b.length - a.length).map((form) => form.replace('.', '\\.')).join('|'), 'g');
    let re = any();
    for (let m; left.size && (m = re.exec(item.text));) {
      const at = m.index;
      const digits = (left.get(m[0]) ?? []).find((d) => shown(item.text, at, m[0], d));
      // A form may begin inside a longer number that is no figure of ours.
      re.lastIndex = at + 1;
      if (digits === undefined) continue;
      for (const [form, of] of [...left]) { const rest = of.filter((d) => d !== digits); if (rest.length) left.set(form, rest); else left.delete(form); }
      if (left.size) { re = any(); re.lastIndex = at + 1; }
    }
  }
  return new Set([...left.values()].flat());
}
