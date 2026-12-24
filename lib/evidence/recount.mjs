// Figures a report worked out itself and got wrong by its own items: a total under a table, a sum it
// writes out, a count beside its own list. No marker backs them and no output has to hold them, so
// nothing else checks them. A figure is reported only where the items are all there, nothing on the
// line or around the table says that some are meant and others not, and no output of the conversation
// shows the figure either; `right` is what the items come to. Anything less certain is left alone: a
// right total called wrong is worse than a wrong one missed. The list for a person still names a total no
// output shows (judge.mjs).

import { cellNumber, tablesOf, withoutMarkers } from './judge.mjs';
import { lineValues } from './values.mjs';

const TOTAL = /합계|총계|총합|총액|소계|누계|\b(?:sub)?total\b|\bsum\b/iu;
// Right after such a word, with no other clause between: `합계: 1,200원`, `차이 합계는 **-300원**`.
const LABELLED = /(?:합계|총계|총합|총액|\btotal|\bsum)[^\d.;,|\n]{0,14}$/iu;
// The label of a table's one total row.
const TOTAL_ROW = /^(?:전체|총)?\s*(?:합계|총계|총합|계|(?:grand )?total)\s*(?:\(\s*(\d+)\s*(?:건|개|명|행)?\s*\))?$/iu;
// A row that is no item of a sum, and one that may be taken away in it.
const STATISTIC = /평균|최대|최소|최고|최저|중앙값|비율|비중|\b(?:average|mean|max|min|median|ratio)\b/iu;
const TAKEN = /소계|누계|차이|차액|잔액|순|회수|환수|환불|출금|지출|인출|비용|차변|대변|매입|반품|공제|할인|차감|취소|제외|중복|subtotal|balance|refund|discount|withdraw|expense|debit|credit/iu;
// A column whose figures are not added up.
const NOT_ADDED = /단가|평균|율|비중|%|번호|순번|순위|온도|잔액|누계|누적|환율|점수|최대|최소|최고|최저|시각|시간|버전|합집합|중복|고유|\b(?:seq|id|no|price|rate|rank|average|mean|max|min|distinct|unique)\b/iu;
// Some of the items, or items counted another way.
const SOME = /제외|빼|뺀|상위|하위|중복|묶음|묶어|이외|나머지|일부|포함|고유|합집합|이상|이하|초과|미만|부터|까지|발췌|예시|생략|주요|대표|중략|만\s|(?<!\p{L})외(?!\p{L})|\b(?:union|distinct|unique|except|exclud\w*|includ\w*|without|only|top|partial|excerpt|sample)\b/iu;
const UNKNOWN = /미확인|확인하지\s*못|확인\s*불가|확인되지\s*않|알\s*수\s*없|not verified|unverified|could not/iu;
const GENERIC = /^(?:전체|총|모든|합계\p{L}?|총계\p{L}?|총합\p{L}?|총액\p{L}?|금액|차이|차액|원|건|건수|total|sum|the|of|is|amount)$/iu;
// A longer line is no total under a table, and the patterns below are not for one.
const LINE_MAX = 1500, SEARCH_MS = 400;
const plain = (line) => withoutMarkers(line).replace(/\*\*|__/g, '').replace(/−/g, '-');
const amount = (n) => n.scaled ?? n.value;
const squeeze = (s) => s.replace(/\([^)]*\)/g, '').replace(/[\s`*−-]/g, '').toLowerCase();
const near = (a, b) => Math.abs(a - b) < 1e-6;
const sum = (list) => list.reduce((s, x) => s + x, 0);
const CODES = /(?<![\w-])(?:[A-Za-z]+[-_])+\d+(?![\w-])/g;

// `7건(`A-1`, …)` with more names in the brackets than it counts. Fewer may be a part of them, twice as
// many may be pairs.
const LISTED = /(?<![\d.,-])(\d{1,3})\s?(?:건|개|명|곳|종|행)?\s?\(([^()\n]+)\)/gu;
const CODE = /^`?((?:[A-Za-z]+[-_])+\d+)`?$/;
const GROUPED = /중복|묶음|묶|쌍|짝|그룹|겹|동일|같은|각|매|당|\b(?:pairs?|groups?|duplicates?|same|each)\b/iu;
function listed(line) {
  const out = [];
  for (const m of line.matchAll(LISTED)) {
    const n = Number(m[1]), names = m[2].split(/\s*(?:→|=>|⇒)/)[0].split(/\s*[,、·]\s*/).map((s) => CODE.exec(s.trim())?.[1]);
    const right = new Set(names).size;
    if (names.includes(undefined) || right <= n || n < 2 || right % n === 0 || GROUPED.test(line.slice(0, m.index))) continue;
    if (new Set(names.map((name) => name.replace(/\d+$/, ''))).size === 1) out.push({ text: m[0].slice(0, m[0].indexOf('(')).trim(), right, why: 'list' });
  }
  return out;
}

// `42,740,000 - 41,382,000 = 1,358,000`: a sum the line writes out, and what it says it comes to. A clock
// (`09:10 + 15`), a unit that scales and a product are not read.
const TERM = '\\d[\\d,]*(?:\\.\\d+)?(?:\\s?[원건명개줄행회])?';
const EQUATION = new RegExp(`([-+]?${TERM}(?:\\s+[+-]\\s+${TERM})+)[\\s\`]*=[\\s\`]*([-+]?${TERM})(?![\\d:만억천%.]|\\s*[-+*×/÷]\\s*\\d)`, 'gu');
const terms = (expression) => (expression.replace(/\s|,(?=\d{3})/g, '').match(/[+-]?\d+(?:\.\d+)?/g) ?? []).map(Number);
function equations(line) {
  if (!line.includes('=')) return [];
  return [...line.matchAll(EQUATION)].flatMap((m) => {
    if (/[\p{L}\p{N}.,:)+*×/÷-]\s*$/u.test(line.slice(Math.max(0, m.index - 8), m.index))) return [];
    const right = sum(terms(m[1])), said = terms(m[2])[0];
    // Rounded parts may miss the total by their last digit.
    const decimals = Math.max(0, ...(m[0].match(/\.\d+/g) ?? []).map((d) => d.length - 1));
    const slack = decimals ? terms(m[1]).length * 10 ** -decimals : 1e-6;
    return !said || Math.abs(Math.abs(right) - Math.abs(said)) <= slack ? [] : [{ text: m[2].trim(), right, why: 'sum' }];
  });
}

function shape(t, lines) {
  t.head = lines[t.start].trim().replace(/^\||\|$/g, '').split('|').map((c) => plain(c).trim());
  t.totals = t.rows.filter((r) => TOTAL.test(r.c[0] ?? '') || TOTAL_ROW.test(r.c[0] ?? ''));
  const totals = new Set(t.totals);
  t.body = t.rows.filter((r) => !totals.has(r) && !STATISTIC.test(r.c[0] ?? '') && r.c.some((c) => c));
  t.whole = t.body.length > 1 && !SOME.test(t.head.join(' | ')) && !t.body.some((r) => TAKEN.test(r.c[0] ?? ''));
  t.sums = new Map();
  if (!t.whole) return;
  let width = 0;
  for (const r of t.body) width = Math.max(width, r.c.length);
  for (let c = 0; c < width; c++) {
    if (NOT_ADDED.test(t.head[c] ?? '')) continue;
    let total = 0;
    for (const r of t.body) { const n = cellNumber(r.c[c] ?? ''); if (n === null) { total = null; break; } total += n; }
    if (total !== null) t.sums.set(c, total);
  }
}

// The total a line under table `t` should give, or null. The line names the rows by their codes and the
// column by its heading; or it names no row, and every word of it is about the total or the column.
function expected(t, line, before, numbers) {
  const said = squeeze(before);
  const headed = [...t.sums.keys()].filter((c) => { const h = squeeze(t.head[c] ?? ''); return h.length >= 2 && said.includes(h); })
    .sort((a, b) => squeeze(t.head[b]).length - squeeze(t.head[a]).length);
  const codes = [...new Set(line.match(CODES) ?? [])];
  const counts = numbers.filter((n) => n.counted).map((n) => n.value);
  if (codes.length) {
    const rows = codes.map((code) => t.body.filter((r) => r.c.some((c) => c.replace(/`/g, '') === code)));
    if (codes.length < 2 || !headed.length || rows.some((r) => r.length !== 1) || counts.some((n) => n !== codes.length)) return null;
    return sum(rows.map(([r]) => cellNumber(r.c[headed[0]])));
  }
  const large = [...t.sums.keys()].filter((c) => t.body.some((r) => Math.abs(cellNumber(r.c[c])) >= 1000));
  const c = headed[0] ?? (large.length === 1 ? large[0] : undefined);
  if (c === undefined || counts.some((n) => n !== t.body.length)) return null;
  const head = squeeze(t.head[c] ?? '');
  const words = before.replace(/[`*]/g, '').match(/\p{L}+/gu) ?? [];
  return words.every((w) => GENERIC.test(w) || w.length >= 2 && head.includes(w.slice(0, 2).toLowerCase())) ? t.sums.get(c) : null;
}

// `{ line, text, right, why }` of the figures the report's own items contradict. `skip`: lines already
// decided. Past `deadline`, what was found so far that needs no look at the outputs.
export function recount(text, store, { skip = new Set(), deadline = Infinity } = {}) {
  const lines = text.split('\n'), found = [];
  const tables = tablesOf(lines);
  let fenced = false, some = false, here = [], next = 0;
  for (let i = 0; i < lines.length; i++) {
    if (Date.now() > deadline) break;
    const raw = lines[i];
    if (tables[next]?.start === i) {
      const t = tables[next++];
      i = t.end;
      if (fenced) continue;
      shape(t, lines);
      here.push(t);
      const [row] = t.totals, label = TOTAL_ROW.exec((row?.c[0] ?? '').trim());
      if (t.totals.length !== 1 || !label || some || skip.has(row.i + 1) || label[1] && Number(label[1]) !== t.body.length || row !== t.rows[0] && row !== t.rows.at(-1) && t.body.at(-1).i > row.i) continue;
      const own = row.c.map((c) => cellNumber(c));
      for (const [c, right] of t.sums) {
        const n = own[c] ?? null;
        // 12 and 15 senders in two rooms may well be 18 in all: a small count may leave out the repeated.
        const largest = t.body.reduce((m, r) => Math.max(m, Math.abs(cellNumber(r.c[c]))), 0);
        if (n !== null && n >= largest && n < right && largest < 1000) continue;
        // Rounded to thousands row by row, a total misses the sum by a little.
        if (n !== null && /[천만억]\s?원|반올림/u.test(t.head[c] ?? '') && Math.abs(n - right) <= t.body.length) continue;
        if (n !== null && !near(n, right) && !scaled(n, right) && Math.abs(n) >= 10) found.push({ line: row.i + 1, text: row.c[c], n, right });
      }
      continue;
    }
    if (/^\s*(?:```|~~~)/.test(raw)) { fenced = !fenced; continue; }
    if (/^\s*#/.test(raw)) { here = []; some = SOME.test(raw); continue; }
    if (fenced || /^\s*>/.test(raw)) continue;
    const line = raw.length > 4 * LINE_MAX ? '' : plain(raw);
    if (!line || line.length > LINE_MAX) continue;
    const partial = SOME.test(line);
    if (/\d/.test(line) && !skip.has(i + 1) && !UNKNOWN.test(line)) {
      for (const f of [...listed(line), ...equations(line)]) found.push({ line: i + 1, ...f });
      // One table in the section, and nothing said so far of a part of it.
      if (here.length === 1 && here[0].whole && here[0].totals.every((r) => TOTAL_ROW.test(r.c[0].trim())) && !some && !partial && TOTAL.test(line)) {
        const { numbers } = lineValues(line);
        const v = numbers.find((x) => LABELLED.test(line.slice(0, x.index).replace(/`/g, '')));
        const right = v && !v.approx && !numbers.some((x) => x.index < v.index && !x.counted) ? expected(here[0], line, line.slice(0, v.index), numbers) : null;
        const n = v && amount(v);
        if (right !== null && Math.abs(n) >= 10 && Math.abs(n - right) >= (v.scaled === null ? 1e-6 : v.grain) && !scaled(n, right)
          && !near(under(lines, i), n)) found.push({ line: i + 1, text: v.text, n, right });
      }
    }
    some ||= partial;
  }
  if (!found.length) return [];
  // What the line itself contradicts needs no look at the outputs.
  const open = unprinted(found.filter((f) => !f.why).map((f) => f.n), store, Math.min(deadline, Date.now() + SEARCH_MS));
  return found.filter((f) => f.why || open?.has(String(Math.abs(f.n))));
}

// A table in thousands under a total in won, or the signs left out.
const scaled = (n, right) => [1000, 10000, 1e8].some((k) => near(n, right * k) || near(n * k, right)) || near(Math.abs(n), Math.abs(right));
// What the first figures of the list under the line add up to.
function under(lines, i) {
  const indent = /^\s*/.exec(lines[i])[0].length;
  let total = 0, count = 0;
  for (let k = i + 1; k < lines.length && lines[k].length < LINE_MAX && /^\s*[-*+]\s/.test(lines[k]) && /^\s*/.exec(lines[k])[0].length > indent; k++, count++) total += amount(lineValues(plain(lines[k])).numbers[0] ?? { value: NaN });
  return count > 1 ? total : NaN;
}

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
