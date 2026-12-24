// Figures a report worked out itself and got wrong by its own items: a total in or under a table or a list,
// a sum it writes out, a count beside its own list. No marker backs them and no output has to hold them, so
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
// `방별 합계`, `합계 / 범위`: a total row as well, where another column of it comes out.
const WIDE_ROW = /^(?:\p{L}{1,8}별|열|전체|총)?\s*(?:합계|총계|총합|계|total)\s*(?:\/\s*(?:전체\s*)?범위)?$/iu;
// The column that adds up its own row.
const TOTAL_COLUMN = /^(?:\p{L}{1,8}별|행|전체|총)?\s*(?:합계|총계|총합|계|total)$/iu;
// A row that is no item of a sum, and one that may be taken away in it.
const STATISTIC = /평균|최대|최소|최고|최저|중앙값|비율|비중|\b(?:average|mean|max|min|median|ratio)\b/iu;
const TAKEN = /소계|누계|차이|차액|잔액|순|회수|환수|환불|출금|지출|인출|비용|차변|대변|매입|반품|공제|할인|차감|취소|제외|중복|subtotal|balance|refund|discount|withdraw|expense|debit|credit/iu;
// Money going the other way, in a cell beside the first (`구분`, `type`).
const OUTGOING = /출금|지출|인출|환불|환수|회수|반품|차감|공제|취소|차변|withdraw|refund|expense|debit|cancel/iu;
// A column whose figures are not added up.
const NOT_ADDED = /\/|단가|평균|율|비중|%|번호|순번|순위|온도|잔액|누계|누적|환율|점수|최대|최소|최고|최저|시각|시간|버전|합집합|중복|고유|\b(?:seq|id|no|price|rate|rank|average|mean|max|min|distinct|unique)\b/iu;
// Each of them counted once: the whole is no more than the sum and no less than the largest.
const ONCE = /고유|중복|합집합|이상|\b(?:distinct|unique|union)\b/iu;
// Some of the items, or items counted another way.
const SOME = /제외|빼|뺀|상위|하위|중복|묶음|묶어|이외|나머지|일부|포함|고유|합집합|이상|이하|초과|미만|부터|까지|발췌|예시|생략|주요|대표|중략|만\s|(?<!\p{L})외(?!\p{L})|\b(?:union|distinct|unique|except|exclud\w*|includ\w*|without|only|top|partial|excerpt|sample)\b/iu;
const UNKNOWN = /미확인|확인하지\s*못|확인\s*불가|확인되지\s*않|알\s*수\s*없|not verified|unverified|could not/iu;
const GENERIC = /^(?:전체|총|모든|합계\p{L}?|총계\p{L}?|총합\p{L}?|총액\p{L}?|금액|차이|차액|원|건|건수|total|sum|the|of|is|amount)$/iu;
// A longer line is no total under a table, and the patterns below are not for one.
const LINE_MAX = 1500, SEARCH_MS = 400;
// Figures in thousands, or rounded: a sum of them may miss by the last digit.
const ROUNDED = /[천만억]\s?원|반올림|단위\s*[:：]?\s*(?:백|십)?[천만억]|\b(?:thousands?|millions?|rounded)\b/iu;
const WHOLE_UNIT = /(?<![천만억]\s?)원|건|개|명|줄|행|회|수\s*(?:\(|$)/u;
const plain = (line) => withoutMarkers(line).replace(/\*\*|__/g, '').replace(/−/g, '-');
const amount = (n) => n.scaled ?? n.value;
const squeeze = (s) => s.replace(/\([^)]*\)/g, '').replace(/[\s`*−-]/g, '').toLowerCase();
const digits = (n) => String(Math.trunc(Math.abs(n))).length;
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
// (`09:10 + 15`), a unit that scales and a product are not read. Only `+` may stand without spaces:
// `2034-02-20` is a day.
const TERM = '\\d[\\d,]*(?:\\.\\d+)?(?:\\s?[원건명개줄행회])?';
const EQUATION = new RegExp(`(?<![\\d,.+]|[\\d,+]\\s)([-+]?${TERM}(?:(?:\\s+[+-]\\s+|\\+)${TERM})+)[\\s\`]*=[\\s\`]*([-+]?${TERM})(?![\\d:만억천%.]|\\s*[-+*×/÷]\\s*\\d)`, 'gu');
const terms = (expression) => (expression.replace(/\s|,(?=\d{3})/g, '').match(/[+-]?\d+(?:\.\d+)?/g) ?? []).map(Number);
// What may stand before a sum: nothing, a bullet or what it is called (`차이: `, `차이는`, `순지급 합계`); not
// a figure, an operator or any other word, which the sum may go on from (`이월금 포함`, `세 배 하면`).
const LEAD = /^\s*(?:[-*+]|\d{1,3}[.)])\s+$/;
const LABEL = /(?:^|[\s(`])[^\s\d`(]*(?:[\p{L})]\s*[:：]|\p{L}[은는]|차이|차액|합계?|총계|총합|총액|total|sum)\s+$/iu;
function opens(before) {
  const lead = before.replace(/[*`]+$/, '');
  return LEAD.test(lead) || LABEL.test(lead) || !/[\p{L}\p{N}.,:)+*×/÷=-]\s*$/u.test(lead);
}
function equations(line, rounded) {
  // `100 + 200 = 150 (평균)`: a step is left out.
  if (!line.includes('=') || /평균|÷|나누|\b(?:average|mean)\b/iu.test(line)) return [];
  return [...line.matchAll(EQUATION)].flatMap((m) => {
    // The start of the line shows as such; of a longer one its last words are enough.
    if (!opens(m.index < 80 ? line.slice(0, m.index) : `…${line.slice(m.index - 80, m.index)}`)) return [];
    const right = sum(terms(m[1])), said = terms(m[2])[0];
    // Rounded parts may miss the total by their last digit.
    const decimals = Math.max(0, ...(m[0].match(/\.\d+/g) ?? []).map((d) => d.length - 1));
    const slack = decimals || rounded || ROUNDED.test(line) ? terms(m[1]).length * 10 ** -decimals : 1e-6;
    return !said || Math.abs(Math.abs(right) - Math.abs(said)) <= slack ? [] : [{ text: m[2].trim(), right, why: 'sum' }];
  });
}

// `6건(CY-011 -1,200,000원, CY-801 +63,000원 …), 차이 합계 -1,137,000원`: every item with its own figure, and
// right after them what they come to.
const ITEMIZED = /(?:(?<![\d.,])(\d{1,3})\s?(?:건|개)\s?)?\(([^()]+)\)\s*,?\s*((?:(?:부호|포함|차이|차액|금액)\s+){0,3}(?:차이|차액|금액)?(?:합계|총합))\s*(?:[:：]|은|는)?\s*([-+]?\d[\d,]*)\s?원/gu;
const ITEM = /^(?:[A-Za-z]+[-_])+\d+(?:\s*[:：]\s*|\s+)([-+]?\d[\d,]*)\s?원?$/;
function itemized(line) {
  if (!line.includes('(') || ROUNDED.test(line)) return [];
  const bare = line.replace(/`/g, '');
  return [...bare.matchAll(ITEMIZED)].flatMap((m) => {
    const [, count, inside, , said] = m;
    // Another figure before the items may be of the sum as well.
    if (lineValues(bare.slice(0, m.index)).numbers.length) return [];
    const items = inside.split(/,\s+/).map((part) => ITEM.exec(part.trim())?.[1]).map((n) => (n === undefined ? NaN : Number(n.replace(/,/g, ''))));
    const right = sum(items), n = Number(said.replace(/,/g, ''));
    if (items.length < 2 || Number.isNaN(right) || count && Number(count) !== items.length) return [];
    return near(Math.abs(n), Math.abs(right)) || near(n, sum(items.map(Math.abs))) || turned(items, n) ? [] : [{ text: said, right, why: 'items' }];
  });
}
// One of the figures taken away and not added, where none has a sign of its own.
function turned(values, n) {
  const right = sum(values);
  return values.every((v) => v >= 0) && values.some((v) => v > 0 && near(n, right - 2 * v));
}

function shape(t, lines, rounded) {
  t.head = lines[t.start].trim().replace(/^\||\|$/g, '').split('|').map((c) => plain(c).trim());
  t.totals = t.rows.filter((r) => TOTAL.test(r.c[0] ?? '') || TOTAL_ROW.test(r.c[0] ?? ''));
  const totals = new Set(t.totals);
  t.body = t.rows.filter((r) => !totals.has(r) && !STATISTIC.test(r.c[0] ?? '') && r.c.some((c) => c));
  t.rounded = rounded;
  const outgoing = (r) => r.c.some((c, k) => k > 0 && c.length <= 20 && OUTGOING.test(c));
  // Every item is there to be added, whatever is said of which items they are.
  t.items = t.body.length > 1 && !t.body.some((r) => TAKEN.test(r.c[0] ?? ''));
  t.mixed = t.body.some(outgoing) && !t.body.every(outgoing);
  t.whole = t.items && !t.mixed && !SOME.test(t.head.join(' | '));
  // Each column that is all figures: { values, sum }.
  t.columns = new Map();
  if (!t.items) return;
  let width = 0;
  for (const r of t.body) width = Math.max(width, r.c.length);
  for (let c = 0; c < width; c++) {
    const values = [];
    for (const r of t.body) { const n = cellNumber(r.c[c] ?? ''); if (n === null) break; values.push(n); }
    if (values.length === t.body.length) t.columns.set(c, { values, sum: sum(values), largest: values.reduce((m, v) => Math.max(m, Math.abs(v)), 0) });
  }
  t.sums = new Map([...t.columns].filter(([c]) => !NOT_ADDED.test(t.head[c] ?? '') && !(SOME.test(t.head[c] ?? ''))).map(([c, column]) => [c, column.sum]));
}

// How far a right total may be from the sum of column `c`: nothing for whole won and counts, the last
// digit for each figure where they are rounded or nothing says that they are not.
function slack(t, c, exact = false) {
  const cells = t.body.map((r) => r.c[c]), { values } = t.columns.get(c), head = t.head[c] ?? '';
  const decimals = cells.reduce((most, cell) => Math.max(most, /\.(\d+)/.exec(cell)?.[1].length ?? 0), 0);
  if (t.rounded || ROUNDED.test(head) || decimals) return t.body.length * 10 ** -decimals;
  if (exact || whole(t, c)) return 1e-6;
  return (t.body.length + 1) / 2;
}
// Nothing rounds the figures of column `c`: whole won, counts, or all of them hundreds.
function whole(t, c) {
  const { values } = t.columns.get(c);
  return WHOLE_UNIT.test(t.head[c] ?? '') || t.body.some((r) => WHOLE_UNIT.test(r.c[c])) || values.every((v) => v % 100 === 0);
}

// Whether `n` is what the rows come to with one of them, or all of one kind, taken away or left out.
function otherwise(t, c, n) {
  const { values, sum: right } = t.columns.get(c);
  if (turned(values, n)) return true;
  for (let g = 0; g < t.head.length; g++) {
    if (t.columns.has(g)) continue;
    const kinds = new Map();
    t.body.forEach((r, k) => { const kind = r.c[g] ?? ''; const own = kinds.get(kind) ?? { size: 0, sum: 0 }; own.size += 1; own.sum += values[k]; kinds.set(kind, own); });
    for (const [kind, own] of kinds) if (own.size < values.length && own.sum && (own.size > 1 || TAKEN.test(kind)) && (near(n, right - own.sum) || near(n, right - 2 * own.sum))) return true;
  }
  return false;
}

// The column that adds up each row, where all rows but one at most come out: { at, wrong }.
function across(t) {
  const at = t.head.findIndex((h, c) => c > 2 && TOTAL_COLUMN.test(h.replace(/\([^)]*\)/g, '').trim()));
  if (at < 0) return null;
  for (let c = 1; c <= at; c++) if (!t.columns.has(c) || c < at && (NOT_ADDED.test(t.head[c]) || TAKEN.test(t.head[c]) || STATISTIC.test(t.head[c]))) return null;
  const wrong = [];
  let right = 0;
  for (const [k, r] of t.body.entries()) {
    const items = [];
    for (let c = 1; c < at; c++) items.push(t.columns.get(c).values[k]);
    const n = t.columns.get(at).values[k], total = sum(items);
    if (!near(n, total)) wrong.push({ k, r, n, items, right: total });
    else if (items.filter((v) => v).length > 1) right++;
  }
  return right > 1 && wrong.length < 2 ? { at, right, wrong: wrong[0] } : null;
}

// What is wrong in a table's own totals: its total row by the columns, its total column by the rows.
function totalsOf(t, some, skip) {
  const out = [], [row] = t.totals;
  const name = (row?.c[0] ?? '').trim(), label = TOTAL_ROW.exec(name);
  const usable = t.totals.length === 1 && (label || WIDE_ROW.test(name)) && !(label?.[1] && Number(label[1]) !== t.body.length) && (row === t.rows[0] || row === t.rows.at(-1) || t.body.at(-1).i < row.i);
  const own = usable ? row.c.map((c) => cellNumber(c)) : [];
  const by = t.rounded ? null : across(t);
  if (by?.wrong) {
    const { r, n, items, right } = by.wrong, column = t.columns.get(by.at);
    // The total row has the column come out with the other figure.
    const sure = own[by.at] !== undefined && own[by.at] !== null && near(own[by.at], column.sum - n + right);
    // Rounded cells miss by one now and then, and hardly where every other row comes out.
    const miss = t.rounded || t.body.some((row) => /\.\d/.test(row.c[by.at])) ? items.length : sure && by.right > 7 || whole(t, by.at) ? 0 : (items.length + 1) / 2;
    if (!skip.has(r.i + 1) && Math.abs(n) >= 10 && !NOT_ADDED.test(r.c[0]) && !SOME.test(r.c[0]) && Math.abs(n - right) > miss && (sure || n > right)) out.push({ line: r.i + 1, text: r.c[by.at], n, right, sure });
  }
  if (!usable || skip.has(row.i + 1)) return out;
  // The other columns that come out show that the row is the sum of just these rows.
  const agree = [...t.columns].filter(([c, { values, sum: right }]) => c > 0 && own[c] !== undefined && own[c] !== null && Math.abs(right) >= 10 && near(own[c], right) && values.filter((v) => v).length > 1), agreeing = agree.length;
  if (!agreeing && (some || !t.whole || !label)) return out;
  // Money in and out under one heading comes out in no column of amounts.
  if (t.mixed && agree.filter(([, { largest }]) => largest >= 1000).length < 2) return out;
  for (const [c, { values, sum: right, largest }] of t.columns) {
    const n = own[c] ?? null, head = t.head[c] ?? '';
    const once = !t.sums.has(c);
    // `12건` under a column of numbers that name the rows.
    if (n === null || Math.abs(n) < 10 || near(n, right) || n === t.body.length || c === by?.at && by.wrong) continue;
    // The row's own total agrees with the sum of the column and not with what is written.
    const rest = by && !by.wrong && c > 0 && c <= by.at ? sum(own.slice(1, by.at)) : NaN;
    const crossed = c === by?.at ? near(rest, right) : near(rest - n + right, own[by?.at] ?? NaN);
    // No average, highest, last or distinct count is more than the sum.
    if (once && !crossed && (agreeing < 2 || n < right && !(ONCE.test(head) && !STATISTIC.test(head) && n < largest) || !values.every((v) => v >= 0 && Number.isInteger(v)))) continue;
    // Beside words that some are meant and others not, only a figure of about the size.
    if (!crossed && (some || !t.whole || !label || once) && digits(n) !== digits(right)) continue;
    // 12 and 15 senders in two rooms may well be 18 in all: a small count may leave out the repeated.
    if (!crossed && n >= largest && n < right && (largest < 1000 || once)) continue;
    if (Math.abs(n - right) <= slack(t, c, (crossed ? by.right : 0) + agreeing > (largest < 1000 ? 4 : 7)) || scaled(n, right) || !crossed && otherwise(t, c, n)) continue;
    // An average, the last or the highest of them.
    if (!crossed && !once && n <= largest && n < right && (largest < 1000 || Math.abs(n - right / values.length) * 4 < right / values.length)) continue;
    // Some output holds any small figure by chance; two columns that come out weigh more.
    const sure = crossed || agreeing > 1 && Math.abs(n) < 1000 && digits(n) === digits(right) && values.every((v) => v >= 0);
    out.push({ line: row.i + 1, text: row.c[c], n, right, sure });
  }
  return out;
}

// `- 합계: 1,202건` right after the items it adds up, each with one figure of that unit.
const LIST_TOTAL = /^(\s*)([-*+]\s+)?(?:전체|총)?\s*(?:합계|총계|총합|계|total)\s*(?:\(\s*\d+\s*(?:건|개|명)\s*\))?\s*[:：]/iu;
const BULLET = /^(\s*)[-*+]\s/;
const ITEMS_MAX = 200;
function listTotal(lines, i, line) {
  const label = LIST_TOTAL.exec(line);
  if (!label) return [];
  let k = i - 1, indent = label[2] ? label[1].length : null;
  if (indent === null && !lines[k]?.trim()) k--;
  const items = [];
  for (; k >= 0 && items.length <= ITEMS_MAX; k--) {
    const depth = BULLET.exec(lines[k])?.[1].length;
    if (depth === undefined || depth < (indent ?? 0)) break;
    indent ??= depth;
    if (depth > indent) continue;
    if (depth < indent) break;
    if (lines[k].length > LINE_MAX) return [];
    const item = plain(lines[k]);
    if ([TOTAL, STATISTIC, TAKEN, SOME, UNKNOWN, OUTGOING].some((re) => re.test(item))) return [];
    items.push(figuresOf(item));
  }
  // What stands over the list may say that it is a part.
  if (items.length < 2 || items.length > ITEMS_MAX || k >= 0 && (SOME.test(lines[k]) || TAKEN.test(lines[k]))) return [];
  const out = [];
  for (const [unit, said] of figuresOf(line)) {
    const own = items.map((item) => item.get(unit));
    if (unit === '명' || said.length !== 1 || own.some((list) => list?.length !== 1) || [said, ...own].some(([v]) => v.approx)) continue;
    const [v] = said, n = amount(v), values = own.map(([x]) => amount(x)), right = sum(values);
    const miss = [v, ...own.map(([x]) => x)].reduce((most, x) => most + (x.scaled === null ? 0 : x.grain), 1e-6);
    if (Math.abs(n) < 10 || Math.abs(n - right) <= miss || turned(values, n) || n < right && n >= Math.max(...values) && right < 1000) continue;
    out.push({ line: i + 1, text: v.text, n, right });
  }
  return out;
}
// The figures of a line by their unit: 원, 건, 줄 and so on.
function figuresOf(line) {
  const by = new Map();
  for (const v of lineValues(line).numbers) {
    const unit = /^\s?(?:[천만억]\s?)?(원|건|개|명|줄|행|회)(?!\p{L})/u.exec(line.replace(/`/g, ' ').slice(v.index + v.text.length))?.[1];
    if (unit) by.set(unit, [...(by.get(unit) ?? []), v]);
  }
  return by;
}

// The total a line under table `t` should give, or null. The line names the rows by their codes and the
// column by its heading; or it names no row, and every word of it is about the total or the column.
function expected(t, line, before, numbers) {
  const said = squeeze(before), codes = [...new Set(line.match(CODES) ?? [])];
  const headed = [...(codes.length ? t.columns : t.sums).keys()].filter((c) => { const h = squeeze(t.head[c] ?? ''); return h.length >= 2 && said.includes(h); })
    .sort((a, b) => squeeze(t.head[b]).length - squeeze(t.head[a]).length);
  const counts = numbers.filter((n) => n.counted).map((n) => n.value);
  if (codes.length) {
    const rows = codes.map((code) => t.body.filter((r) => r.c.some((c) => c.replace(/`/g, '') === code)));
    if (codes.length < 2 || !headed.length || rows.some((r) => r.length !== 1) || counts.some((n) => n !== codes.length)) return null;
    const [c, ...others] = headed, head = squeeze(t.head[c]);
    // `순지급과 인정액 …, 차이 합계`: neither column holds the difference.
    if (NOT_ADDED.test(t.head[c]) || others.some((o) => !head.includes(squeeze(t.head[o]))) || /차이|차액/u.test(before) && !/차이|차액|[−-]|diff/iu.test(t.head[c])) return null;
    const values = rows.map(([r]) => cellNumber(r.c[c]));
    return { c, right: sum(values), other: (n) => turned(values, n) };
  }
  const large = [...t.sums.keys()].filter((c) => t.body.some((r) => Math.abs(cellNumber(r.c[c])) >= 1000));
  const c = headed[0] ?? (large.length === 1 ? large[0] : undefined);
  if (c === undefined || counts.some((n) => n !== t.body.length)) return null;
  const head = squeeze(t.head[c] ?? '');
  const words = before.replace(/[`*]/g, '').match(/\p{L}+/gu) ?? [];
  return words.every((w) => GENERIC.test(w) || w.length >= 2 && head.includes(w.slice(0, 2).toLowerCase())) ? { c, right: t.sums.get(c), other: (n) => otherwise(t, c, n) } : null;
}

// The table a line speaks of, and its total: by the rows the line names, whichever one table has them all;
// else the one table in the section, where nothing said so far is of a part of it.
const TABLES_MAX = 8;
function meant(here, some, line, before, numbers) {
  if (line.match(CODES)) {
    const all = here.slice(-TABLES_MAX).filter((t) => t.items && !t.mixed).map((t) => [t, expected(t, line, before, numbers)]).filter(([, of]) => of);
    return all.length === 1 ? all[0] : [];
  }
  const [t] = here;
  return here.length === 1 && t.whole && !some && t.totals.every((r) => TOTAL_ROW.test(r.c[0].trim())) ? [t, expected(t, line, before, numbers)] : [];
}

// `{ line, text, right, why }` of the figures the report's own items contradict. `skip`: lines already
// decided. Past `deadline`, what was found so far that needs no look at the outputs.
export function recount(text, store, { skip = new Set(), deadline = Infinity } = {}) {
  const lines = text.split('\n'), found = [];
  const tables = tablesOf(lines);
  let fenced = false, some = false, rounded = false, here = [], next = 0;
  for (let i = 0; i < lines.length; i++) {
    if (Date.now() > deadline) break;
    const raw = lines[i];
    if (tables[next]?.start === i) {
      const t = tables[next++];
      i = t.end;
      if (fenced) continue;
      shape(t, lines, rounded);
      here.push(t);
      if (t.items) found.push(...totalsOf(t, some, skip));
      continue;
    }
    if (/^\s*(?:```|~~~)/.test(raw)) { fenced = !fenced; continue; }
    if (/^\s*#/.test(raw)) { here = []; some = SOME.test(raw); rounded = ROUNDED.test(raw); continue; }
    if (fenced || /^\s*>/.test(raw)) continue;
    const line = raw.length > 4 * LINE_MAX ? '' : plain(raw);
    if (!line || line.length > LINE_MAX) continue;
    const partial = SOME.test(line);
    // `(단위: 천원)` over a table or a list.
    rounded ||= /단위|반올림|\brounded\b/iu.test(line) && ROUNDED.test(line);
    if (/\d/.test(line) && !skip.has(i + 1) && !UNKNOWN.test(line)) {
      for (const f of [...listed(line), ...equations(line, rounded), ...itemized(line)]) found.push({ line: i + 1, ...f });
      if (!some && !partial && !rounded) found.push(...listTotal(lines, i, line));
      if (here.length && !partial && TOTAL.test(line)) {
        const { numbers } = lineValues(line);
        const v = numbers.find((x) => LABELLED.test(line.slice(0, x.index).replace(/`/g, '')));
        const [t, of] = v && !v.approx && !numbers.some((x) => x.index < v.index && !x.counted) ? meant(here, some, line, line.slice(0, v.index), numbers) : [];
        const n = v && amount(v);
        if (of && Math.abs(n) >= 10 && Math.abs(n - of.right) > Math.max(v.scaled === null ? 0 : v.grain - 1e-6, slack(t, of.c)) && !scaled(n, of.right, slack(t, of.c))
          && !of.other(n) && !near(under(lines, i), n)) found.push({ line: i + 1, text: v.text, n, right: of.right });
      }
    }
    some ||= partial;
  }
  if (!found.length) return [];
  // What the line itself contradicts needs no look at the outputs.
  const open = unprinted(found.filter((f) => !f.why && !f.sure).map((f) => f.n), store, Math.min(deadline, Date.now() + SEARCH_MS));
  return found.filter((f) => f.why || f.sure || open?.has(String(Math.abs(f.n))));
}

// A table in thousands under a total in won, or the signs left out.
const scaled = (n, right, miss = 1e-6) => [1000, 10000, 1e8].some((k) => Math.abs(n - right * k) <= miss * k || Math.abs(n * k - right) < k) || near(Math.abs(n), Math.abs(right));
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
