// Figures a report worked out itself and got wrong by its own items: a total in or under a table, a sum it
// writes out, a count beside its own list. No marker backs them and no output has to hold them, so
// nothing else checks them. A figure is reported only where the items are all there, nothing on the
// line or around the table says that some are meant and others not, and no output of the conversation
// shows the figure either; `right` is what the items come to. Anything less certain is left alone: a
// right total called wrong is worse than a wrong one missed. The list for a person still names a total no
// output shows (judge.mjs).

import { cellNumber, tablesOf, withoutMarkers } from './judge.mjs';
import { koStep, lineValues } from './values.mjs';

const TOTAL = /합계|총계|총합|총액|소계|누계|\b(?:sub)?total\b|\bsum\b/iu;
// Right after such a word, with no other clause between: `합계: 1,200원`, `차이 합계는 **-300원**`.
const LABELLED = /(?:합계|총계|총합|총액|\btotal|\bsum)[^\d.;,|\n]{0,14}$/iu;
// The label of a table's one total row.
const TOTAL_ROW = /^(?:전체|총)?\s*(?:합계|총계|총합|계|(?:grand )?total)\s*(?:\(\s*(\d+)\s*(?:건|개|명|행)?\s*\))?$/iu;
// `방별 합계`, `합계 / 범위`: a total row as well, where another column of it comes out.
const WIDE_ROW = /^(?:\p{L}{1,8}별|열|전체|총)?\s*(?:합계|총계|총합|계|total)\s*(?:\/\s*(?:전체\s*)?범위)?$/iu;
// `전체`: the last row may be of more than the rows above it.
const ALL_ROW = /^(?:전체|총|all)$/iu;
// The column that adds up its own row.
const TOTAL_COLUMN = /^(?:\p{L}{1,8}별|행|전체|총)?\s*(?:합계|총계|총합|계|total)$/iu;
// A row that is no item of a sum, and one that may be taken away in it.
const STATISTIC = /평균|최대|최소|최고|최저|중앙값|비율|비중|\b(?:average|mean|max|min|median|ratio)\b/iu;
const TAKEN = /소계|누계|차이|차액|잔액|순|회수|환수|환불|출금|지출|인출|비용|차변|대변|매입|반품|공제|할인|차감|취소|제외|중복|subtotal|balance|refund|discount|withdraw|expense|debit|credit/iu;
// A row that is a part of the one above it.
const PART_OF = /^(?:└|ㄴ\s|[-–·↳]\s)|^(?:그|이)\s?중(?!\p{L}{2})|\b(?:of which|thereof)\b/iu;
// Money going the other way, in a cell beside the first (`구분`, `type`).
const OUTGOING = /출금|지출|인출|환불|환수|회수|반품|차감|공제|취소|차변|withdraw|refund|expense|debit|cancel/iu;
// A column whose figures are not added up.
const NOT_ADDED = /\p{L}\s*\/\s*(?:일|주|월|건|명|인|개|시간|분|day|hour|person)|단가|평균|[율률]|비중|%|번호|순번|순위|온도|잔액|누계|누적|환율|점수|최대|최소|최고|최저|시각|시간|버전|합집합|중복|고유|\b(?:seq|id|no|price|rate|rank|average|mean|max|min|distinct|unique)\b/iu;
// A column whose name says that its figures are not added: the total may be an average that counts each row by its size.
// `당` only after what is counted: `수당`, `일당`, `배당` are money that is added, `해당`, `담당` no measure at all.
const PER = /\d\s?(?!\p{L}?[수배담해식정부]당)\p{L}{1,2}당(?!\p{L})|(?:인|건|개|명|시간|가구|세대|단위|매장|점포)당(?!\p{L})|(?<!\p{L})(?:월|주|평|회|초|방|팀|[A-Za-z]{1,3})당(?!\p{L})|(?<!\p{L})분당\s+\p{L}/iu;
const AVERAGED = /평균|평점|[율률]|비중|단가|나이|연령|속도|\/\s*\p{L}|\b(?:average|avg|mean|rate|ratio|per|age|speed|p\d{2}|unit\s+(?:cost|price))\b/iu;
// A column that tells the kind of each row.
const KIND = /상태|구분|종류|유형|분류|판정|결과|\b(?:status|state|type|kind)\b/iu;
// Each of them counted once: the whole is no more than the sum and no less than the largest.
const ONCE = /고유|중복|합집합|이상|\b(?:distinct|unique|union)\b/iu;
// Some of the items, or items counted another way.
const SOME = /제외|빼|뺀|상위|하위|중복|묶음|묶어|이외|나머지|일부|포함|고유|합집합|이상|이하|초과|미만|부터|까지|발췌|예시|생략|주요|대표|중략|만\s|(?<!\p{L})외(?!\p{L})|\b(?:union|distinct|unique|except|exclud\w*|includ\w*|without|only|top|partial|excerpt|sample)\b/iu;
const UNKNOWN = /미확인|확인하지\s*못|확인\s*불가|확인되지\s*않|알\s*수\s*없|not verified|unverified|could not/iu;
const GENERIC = /^(?:전체|총|모든|합계\p{L}?|총계\p{L}?|총합\p{L}?|총액\p{L}?|금액|차이|차액|원|건|건수|total|sum|the|of|is|amount)$/iu;
// A longer line is no total under a table, and the patterns below are not for one.
const LINE_MAX = 1500, SEARCH_MS = 400;
// Figures in thousands, or rounded: a sum of them may miss by the last digit.
const ROUNDED = /[천만억]\s?[원건명개]|반올림|단위\s*[:：]?\s*(?:백|십)?[천만억]|\b(?:thousands?|millions?|rounded)\b/iu;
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
// (`09:10 + 15`), a product and a result in a unit that another may be told in (`= 1,100만 원`, `= 2시간`)
// are not read. Only `+` may stand without spaces: `2034-02-20` is a day.
const TERM = '\\d[\\d,]*(?:\\.\\d+)?(?:\\s?[원건명개줄행회])?';
const SCALE = '\\s?(?:[십백천만억조%]|퍼센트)';
const LARGER_UNIT = /^\s?(?:톤|배|시|분|초|일|주|개월|년|[A-Za-z]{1,3}(?![A-Za-z]))/u;
// `2시간 15분`: more of the result follows in a smaller unit.
const ENGLISH = '(?:hours?|minutes?|mins?|seconds?|secs?|days?|weeks?|months?|years?|[A-Za-z]{1,3})(?![A-Za-z])';
const GOES_ON = new RegExp(`^\\s?(?:톤|시간?|분|일|주일?|개월|년|${ENGLISH}|[A-Za-z]{1,3})\\s?\\d[\\d,.]*\\s?(?:시간|분|초|일|주|개월|kg|${ENGLISH})`, 'u');
const EQUATION = new RegExp(`(?<![\\d,.+]|[\\d,+]\\s)([-+]?${TERM}(?:(?:\\s+[+-]\\s+|\\+)${TERM})+)[\\s\`]*=[\\s\`]*([-+]?${TERM})(?![\\d:.]|,\\d|${SCALE}|\\s*[-+*×/÷]\\s*\\d)`, 'gu');
const terms = (expression) => (expression.replace(/\s|,(?=\d{3})/g, '').match(/[+-]?\d+(?:\.\d+)?/g) ?? []).map(Number);
// What may stand before a sum: nothing, a bullet or what it is called (`차이: `, `차이는`, `순지급 합계`); not
// a figure, an operator or any other word, which the sum may go on from (`이월금 포함`, `세 배 하면`), in
// backticks or not.
const LEAD = /^\s*(?:[-*+]|\d{1,3}[.)])\s+$/;
const LABEL = /(?:^|[\s(`])[^\s\d`(]*(?:[\p{L})]\s*[:：]|\p{L}[은는]|차이|차액|합계?|총계|총합|총액|검산|계산|즉|total|sum)\s+$/iu;
// 'bare' where nothing of the kind stands before it, 'named' after a bullet or a label, else null.
function opens(before) {
  const lead = before.replace(/[*`]+$/, '');
  if (!/[\p{L}\p{N}.,:)+*×/÷=-]\s*$/u.test(lead)) return 'bare';
  return LEAD.test(lead) || LABEL.test(lead) ? 'named' : null;
}
function equations(line, rounded) {
  if (!line.includes('=')) return [];
  return [...line.matchAll(EQUATION)].flatMap((m) => {
    // The start of the line shows as such; of a longer one its last words are enough.
    const lead = opens(m.index < 80 ? line.slice(0, m.index) : `…${line.slice(m.index - 80, m.index)}`);
    if (!lead) return [];
    const parts = terms(m[1]), right = sum(parts), said = terms(m[2])[0];
    // `90 + 30 = 2시간`: a larger unit makes the figure several times smaller.
    const size = Math.abs(said), after = line.slice(m.index + m[0].replace(/\s?[원건명개줄행회]$/u, '').length);
    if (GOES_ON.test(after) || LARGER_UNIT.test(after) && size < Math.max(...parts.map(Math.abs)) && (size * 5 <= Math.abs(right) || /^\s?시(?!간)/u.test(after))) return [];
    // `3개 + 2,000원`, `행사: 1+1 = 2,000원`, `100 + 200 = 150 (평균)`: not what the figures add up to, or a step is left out.
    if (lead === 'named' && new Set(m[0].match(/(?<=\d\s?)[원건명개줄행회]/gu)).size > 1) return [];
    if ((lead === 'named' || /\d\+|\+\d/.test(m[1])) && (/평균|÷|나누|나눈|\b(?:average|mean)\b/iu.test(line) || Math.abs(said) >= 10 * Math.abs(right) || Math.abs(right) >= 10 * Math.abs(said))) return [];
    // Rounded parts may miss the total by their last digit.
    const decimals = Math.max(0, ...(m[0].match(/\.\d+/g) ?? []).map((d) => d.length - 1));
    const slack = decimals || (rounded || ROUNDED.test(line)) && parts.some((v) => v % 100) ? parts.length * 10 ** -decimals : 1e-6;
    return !said || Math.abs(Math.abs(right) - Math.abs(said)) <= slack ? [] : [{ text: m[2].trim(), right, why: 'sum' }];
  });
}

// One of the figures taken away and not added, where none has a sign of its own.
function turned(values, n) {
  const right = sum(values);
  return values.every((v) => v >= 0) && values.some((v) => v > 0 && near(n, right - 2 * v));
}

function shape(t, lines, rounded) {
  t.head = lines[t.start].trim().replace(/^\||\|$/g, '').split('|').map((c) => plain(c).trim());
  t.totals = t.rows.filter((r, k) => TOTAL.test(r.c[0] ?? '') || TOTAL_ROW.test(r.c[0] ?? '') || k === t.rows.length - 1 && ALL_ROW.test(r.c[0] ?? ''));
  const totals = new Set(t.totals);
  t.body = t.rows.filter((r) => !totals.has(r) && !STATISTIC.test(r.c[0] ?? '') && r.c.some((c) => c));
  t.rounded = rounded;
  // Every item is there to be added, whatever is said of which items they are.
  t.items = t.body.length > 1 && !t.body.some((r) => TAKEN.test(r.c[0] ?? '') || PART_OF.test(r.c[0] ?? ''));
  t.whole = t.items && !SOME.test(t.head.join(' | '));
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

// How far a right total `n`, written `said`, may be from the sum of column `c`: nothing for whole won and counts,
// the last digit for each figure where they are rounded or nothing says that they are not. `57만` and `1.2억` are
// rounded or cut off to what they are written in: half of that for each, or what the rows lost (a total above
// their sum) or the total itself did (one below it).
function slack(t, c, n, said = '', exact = false) {
  const step = (cell) => { const own = koStep(cell); return own > 1 ? own : 0; }, rows = sum(t.body.map((r) => step(r.c[c] ?? ''))), own = step(said);
  if (rows || own) return Math.max((rows + own) / 2 + 1e-6, (n > t.columns.get(c).sum ? rows : own) - 1e-6);
  const cells = t.body.map((r) => r.c[c]), { values } = t.columns.get(c), head = t.head[c] ?? '';
  const decimals = cells.reduce((most, cell) => Math.max(most, /\.(\d+)/.exec(cell)?.[1].length ?? 0), 0);
  if (t.rounded || ROUNDED.test(head) || decimals) return t.body.length * 10 ** -decimals;
  if (exact || whole(t, c) || t.columns.get(c).largest < 1000) return 1e-6;
  return (t.body.length + 1) / 2;
}
// Nothing rounds the figures of column `c`: whole won, counts, or all of them hundreds.
function whole(t, c) {
  const { values } = t.columns.get(c);
  return WHOLE_UNIT.test(t.head[c] ?? '') || t.body.some((r) => WHOLE_UNIT.test(r.c[c])) || values.every((v) => v % 100 === 0);
}

// Whether `n` is the sum without the rows that add up those beside them (`서울 계`, a group over its parts).
function nested(values, right, n) {
  let inner = 0;
  if (values.length > 500) return false;
  for (const [k, v] of values.entries()) for (const way of v ? [-1, 1] : []) {
    let run = 0, i = k + way;
    for (; i >= 0 && i < values.length && Math.abs(run) < Math.abs(v); i += way) run += values[i];
    if (near(run, v) && Math.abs(i - k) > 2) { inner += v; break; }
  }
  return inner !== 0 && near(n, right - inner);
}
// Whether `n` is what the rows come to with one of them, or all of one kind, taken away or left out.
function otherwise(t, c, n) {
  const { values, sum: right } = t.columns.get(c);
  // `33 | 33 | 33 | 100`: shares of a hundred, rounded.
  if (turned(values, n) || n === 100 && Math.abs(n - right) <= (values.length + 1) / 2 || nested(values, right, n)) return true;
  t.kinds ??= kindsOf(t);
  for (const { rows, out } of t.kinds.each) {
    let own = 0;
    for (const k of rows) own += values[k];
    if (own && (near(n, right - own) || (out || rows.length > 1) && near(n, right - 2 * own))) return true;
  }
  return takenAway(t.kinds.outgoing, values, right, n);
}
// The rows of each kind, where a column tells one or the words of a cell say that money went the other way.
function kindsOf(t) {
  const each = [], outgoing = new Map();
  for (let g = 1; g < t.head.length; g++) {
    if (t.columns.has(g)) continue;
    const kinds = new Map(), told = KIND.test(t.head[g]);
    for (const [k, r] of t.body.entries()) {
      const kind = r.c[g] ?? '', out = kind.length <= 20 && OUTGOING.test(kind);
      if (!told && !out) continue;
      const own = kinds.get(kind) ?? { rows: [], out };
      own.rows.push(k);
      kinds.set(kind, own);
      if (out) outgoing.set(kind, own.rows);
    }
    for (const own of kinds.values()) if (own.rows.length < t.body.length && (own.out || own.rows.length > 1)) each.push(own);
  }
  return { each, outgoing: [...outgoing.values()] };
}
// Any of the outgoing kinds taken away or left out, each its own way.
function takenAway(kinds, values, right, n) {
  if (kinds.length < 2) return false;
  if (kinds.length > 6) return true;
  let all = [right];
  for (const rows of kinds) { const own = rows.reduce((s, k) => s + values[k], 0); all = all.flatMap((x) => [x, x - own, x - 2 * own]); }
  return all.some((x) => near(n, x) && !near(x, right));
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
  let told = false;
  if (by?.wrong) {
    const { r, n, items, right } = by.wrong, column = t.columns.get(by.at);
    // The total row has the column come out with the other figure.
    const sure = own[by.at] !== undefined && own[by.at] !== null && near(own[by.at], column.sum - n + right);
    // Rounded cells miss by one now and then, and hardly where every other row comes out. Without the total
    // row to say so, what the row carries over from elsewhere may be in it.
    const miss = by.right > 7 || whole(t, by.at) ? 0 : (items.length + 1) / 2;
    told = sure && !skip.has(r.i + 1) && Math.abs(n) >= 10 && !NOT_ADDED.test(r.c[0]) && !SOME.test(r.c[0]) && !t.body.some((row) => /\.\d/.test(row.c[by.at])) && Math.abs(n - right) > miss;
    if (told) out.push({ line: r.i + 1, text: r.c[by.at], n, right, sure });
  }
  if (!usable || skip.has(row.i + 1)) return out;
  // The other columns that come out show that the row is the sum of just these rows.
  const agreeing = [...t.columns].filter(([c, { values, sum: right }]) => c > 0 && own[c] !== undefined && own[c] !== null && Math.abs(right) >= 10 && near(own[c], right) && values.filter((v) => v).length > 1).length;
  if (!agreeing && (some || !t.whole || !label)) return out;
  for (const [c, { values, sum: right, largest }] of t.columns) {
    const n = own[c] ?? null, head = t.head[c] ?? '';
    const once = !t.sums.has(c);
    // `12건` under a column of numbers that name the rows.
    if (n === null || Math.abs(n) < 10 || near(n, right) || n === t.body.length && WHOLE_UNIT.test(row.c[c]) && !t.body.some((r) => WHOLE_UNIT.test(r.c[c])) || c === by?.at && told) continue;
    // The row's own total agrees with the sum of the column and not with what is written.
    const rest = by && !by.wrong && c > 0 && c <= by.at ? sum(own.slice(1, by.at)) : NaN;
    const crossed = c === by?.at ? near(rest, right) : near(rest - n + right, own[by?.at] ?? NaN);
    // No average, highest, last or distinct count is more than the sum.
    if (once && !crossed && (agreeing < 2 || n < right && !(ONCE.test(head) && !STATISTIC.test(head) && n < largest) || !values.every((v) => v >= 0 && Number.isInteger(v)))) continue;
    // Beside words that some are meant and others not, only a figure of about the size.
    if (!crossed && (some || !t.whole || !label || once) && digits(n) !== digits(right)) continue;
    // 12 and 15 senders in two rooms may well be 18 in all: a small count may leave out the repeated.
    if (!crossed && n >= largest && n < right && (largest < 1000 || once)) continue;
    if (Math.abs(n - right) <= slack(t, c, n, row.c[c], (crossed ? by.right : 0) + agreeing > (largest < 1000 ? 4 : 7)) || scaled(n, right) || !crossed && otherwise(t, c, n)) continue;
    // The average of them, or one between the least and the most where the column is of averages.
    if (!crossed && (Math.abs(n - right / values.length) <= 1 && values.some((v) => !near(v, n)) || (AVERAGED.test(head) || PER.test(head)) && n <= largest && n >= Math.min(...values))) continue;
    // Some output holds any small figure by chance; two columns that come out weigh more.
    const sure = crossed || agreeing > 1 && n > right && n < 1000 && digits(n) === digits(right) && values.every((v) => v >= 0);
    out.push({ line: row.i + 1, text: row.c[c], n, right, sure });
  }
  // Every column too large and none that comes out: the total is of more than these rows.
  const last = out.filter((f) => f.line === row.i + 1);
  return !agreeing && last.length > 1 && last.every((f) => f.n > f.right && !f.sure) ? out.filter((f) => !last.includes(f)) : out;
}

// Whether a table can be held to its own total at all: every row is there, every figure can be read, and nothing
// around it says that rows were chosen or that it goes on from another table. Where any of it fails, nothing is
// said of the table, neither to Stop nor in the list. `around`: its headings, the lines before it and after it.
const PARTIAL = /상위|하위|일부(?!터)|발췌|예시|생략|주요|대표|중략|계속|이어[서지진짐]|(?:앞|위|이전)의?\s?표|…|\.{3}|(?<!\p{L})외\s*\d|\b(?:top|partial|excerpt|sample|continued|cont\.)/iu;
const CHOICE = new RegExp(`${PARTIAL.source}|\\d[\\d,.]*\\s?\\p{L}{0,3}\\s?\\p{L}{0,2}\\s?(?:이상|이하|초과|미만)|제외|빼고|뺀|\\b(?:except|exclud\\w*)`, 'iu');
const figure = (cell) => cellNumber(cell.replace(/^([-+]?)[$€£¥₩]\s?/, '$1'));
const unitOf = (cell) => /[$€£¥₩]|(?:[A-Za-z]+|[가-힣]+)$/u.exec(cell)?.[0].replace(/^[십백천]?[만억]|^천/u, '') ?? '';
function complete(t, around, before) {
  if (!t.items || CHOICE.test(`${around}\n${t.head.join('\n')}`) || t.body.some((r) => PARTIAL.test(r.c[0] ?? '') || r.c.some((c) => TOTAL.test(c)))) return false;
  if (before && !before.totals.length && before.head.join('|') === t.head.join('|')) return false;
  // One list folded into halves side by side: a heading stands twice, or the total is of all its columns of figures.
  const heads = t.head.filter(Boolean), [row] = t.totals, own = (row?.c ?? []).slice(1).filter(Boolean);
  if (new Set(heads).size < heads.length || own.length === 1 && figure(own[0]) !== null && near(figure(own[0]), sum(t.body.flatMap((r) => r.c.slice(1).map((c) => figure(c) ?? 0))))) return false;
  return t.head.every((_, c) => {
    const cells = t.body.map((r) => r.c[c] ?? ''), read = c ? cells.filter((cell) => figure(cell) !== null) : [];
    return !read.length || read.length === cells.length && new Set(cells.map(unitOf).filter(Boolean)).size < 2;
  });
}

// For the list of lines, not for Stop: a total row that is not what the rows above it come to. A total above them may
// still be of more rows than these: so it is where no column comes out and several are above, or the row is only
// called `전체`, and where an output has the figure (`unsure`).
// Figures that are added up, and no measure that a total row gives the average of.
const ADDED = /금액|액(?:\s*\(|$)|매출|수량|건수|[$€£¥₩]|(?:원|건|개)\)?$/u;
// What one of may stand in several rows.
const REPEATED = /명|인원|사람|발신|작성|참여|회원|고객|환자|이용자|종류|품목|상품|업체|거래처|기기|\b(?:senders?|users?|people|customers?|items?)\b/iu, OVERLAPPING = /키워드|단어|낱말|검색|표현|용어|태그|\b(?:keywords?|terms?|words?|tags?)\b/iu;
function rowTotals(table, skip) {
  const [row] = table.totals, name = (row?.c[0] ?? '').trim(), label = TOTAL_ROW.exec(name);
  if (table.totals.length !== 1 || row !== table.rows.at(-1) || !label && !WIDE_ROW.test(name) && !ALL_ROW.test(name) || label?.[1] && Number(label[1]) !== table.body.length || skip.has(row.i + 1)) return [];
  const t = { ...table, columns: new Map(), kinds: undefined }, wrong = [];
  let agreeing = false;
  for (let c = 1; c < t.head.length; c++) {
    const head = t.head[c] ?? '', said = row.c[c] ?? '', n = figure(said), values = t.body.map((r) => figure(r.c[c] ?? ''));
    if (n === null || values.includes(null) || values.filter((v) => v).length < 2 || NOT_ADDED.test(head) || SOME.test(head)) continue;
    const right = sum(values), size = values.map(Math.abs), largest = Math.max(...size);
    if (near(n, right)) { agreeing = true; continue; }
    t.columns.set(c, { values, sum: right, largest });
    const averaged = AVERAGED.test(head) || PER.test(head) || !ADDED.test(head) && !ADDED.test(said) && Math.abs(n) >= Math.min(...size);
    if (n === t.body.length || averaged && Math.abs(n) <= largest || Math.abs(n - right) <= slack(t, c, n, said) || scaled(n, right) || otherwise(t, c, n)) continue;
    const once = n < right && n >= largest && !/원|금액|[$€£¥₩]/u.test(`${head} ${said}`);
    if (!(once && (REPEATED.test(head) || OVERLAPPING.test(t.head[0])))) wrong.push({ line: row.i + 1, text: said, n, right, why: 'row', unsure: once });
  }
  if (agreeing) return wrong;
  if (wrong.every((w) => w.n > w.right) && (wrong.length > 1 || ALL_ROW.test(name))) return [];
  return wrong.filter((w) => Math.abs(w.n) >= 10).map((w) => ({ ...w, unsure: w.unsure || w.n > w.right }));
}

// The total a line under table `t` should give, or null. The line names the rows by their codes and the
// column by its heading; or it names no row, and every word of it is about the total or the column.
function expected(t, line, before, numbers) {
  const codes = [...new Set(line.match(CODES) ?? [])];
  if (codes.length) {
    t.codes ??= new Set(t.body.flatMap((r) => r.c.map((c) => c.replace(/`/g, ''))));
    if (codes.length < 2 || !codes.every((code) => t.codes.has(code))) return null;
  }
  const said = squeeze(before);
  const headed = [...(codes.length ? t.columns : t.sums).keys()].filter((c) => { const h = squeeze(t.head[c] ?? ''); return h.length >= 2 && said.includes(h); })
    .sort((a, b) => squeeze(t.head[b]).length - squeeze(t.head[a]).length);
  const counts = numbers.filter((n) => n.counted).map((n) => n.value);
  if (codes.length) {
    const rows = codes.map((code) => t.body.filter((r) => r.c.some((c) => c.replace(/`/g, '') === code)));
    if (!headed.length || rows.some((r) => r.length !== 1) || counts.some((n) => n !== codes.length)) return null;
    const [c, ...others] = headed, head = squeeze(t.head[c]);
    // `순지급과 인정액 …, 차이 합계`: neither column holds the difference.
    if (NOT_ADDED.test(t.head[c]) || others.some((o) => !head.includes(squeeze(t.head[o]))) || /차이|차액/u.test(before) && !/차이|차액|[−-]|diff/iu.test(t.head[c])) return null;
    const at = rows.map(([r]) => t.body.indexOf(r)), { values } = t.columns.get(c), right = at.reduce((s, k) => s + values[k], 0);
    t.kinds ??= kindsOf(t);
    const outgoing = t.kinds.outgoing.map((own) => own.filter((k) => at.includes(k))).filter((own) => own.length);
    return { c, right, other: (n) => takenAway([...outgoing, []], values, right, n) };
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
    const all = here.slice(-TABLES_MAX).filter((t) => t.items).map((t) => [t, expected(t, line, before, numbers)]).filter(([, of]) => of);
    return all.length === 1 ? all[0] : [];
  }
  const [t] = here;
  return here.length === 1 && t.complete && t.whole && !some && t.totals.every((r) => TOTAL_ROW.test(r.c[0].trim())) ? [t, expected(t, line, before, numbers)] : [];
}

// `{ line, text, right, why }` of the figures the report's own items contradict. `skip`: lines already
// decided. Past `deadline`, what was found so far that needs no look at the outputs.
export function recount(text, store, { skip = new Set(), deadline = Infinity, rows = false } = {}) {
  const lines = text.split('\n'), found = [];
  const tables = tablesOf(lines);
  let fenced = false, some = false, rounded = false, here = [], next = 0, before = null;
  const titles = [];
  for (let i = 0; i < lines.length; i++) {
    if (Date.now() > deadline) break;
    const raw = lines[i];
    if (tables[next]?.start === i) {
      const t = tables[next++];
      i = t.end;
      if (fenced) continue;
      shape(t, lines, rounded);
      here.push(t);
      const cut = (l) => /^\s*[#|]/.test(l), above = lines.slice(Math.max(0, t.start - 10), t.start), below = lines.slice(t.end + 1, t.end + 3);
      const around = [...titles, ...above.slice(above.findLastIndex(cut) + 1), ...below.slice(0, below.some(cut) ? below.findIndex(cut) : 2)].join('\n');
      t.complete = complete(t, around, before);
      const own = t.complete ? totalsOf(t, some, skip) : [], plainly = rows && t.complete ? rowTotals(t, skip) : [];
      found.push(...plainly, ...own.filter((f) => !plainly.some((x) => x.line === f.line && x.text === f.text)));
      before = t;
      continue;
    }
    if (/^\s*(?:```|~~~)/.test(raw)) { fenced = !fenced; continue; }
    if (/^\s*#/.test(raw)) { here = []; titles.length = /^\s*(#+)/.exec(raw)[1].length; titles[titles.length - 1] = raw; some = SOME.test(raw); rounded = ROUNDED.test(raw); continue; }
    if (fenced || /^\s*>/.test(raw)) continue;
    const line = raw.length > 4 * LINE_MAX ? '' : plain(raw);
    if (!line || line.length > LINE_MAX) continue;
    const partial = SOME.test(line);
    // `(단위: 천원)` over a table.
    rounded ||= /단위|반올림|\brounded\b/iu.test(line) && ROUNDED.test(line);
    if (/\d/.test(line) && !skip.has(i + 1) && !UNKNOWN.test(line)) {
      for (const f of [...listed(line), ...equations(line, rounded)]) found.push({ line: i + 1, ...f });
      if (here.length && !partial && TOTAL.test(line)) {
        const { numbers } = lineValues(line);
        const v = numbers.find((x) => LABELLED.test(line.slice(0, x.index).replace(/`/g, '')));
        const [t, of] = v && !v.approx && !numbers.some((x) => x.index < v.index && !x.counted) ? meant(here, some, line, line.slice(0, v.index), numbers) : [];
        const n = v && amount(v);
        if (of && Math.abs(n) >= 10 && Math.abs(n - of.right) > Math.max(v.scaled === null ? 0 : v.grain - 1e-6, slack(t, of.c, n)) && !scaled(n, of.right, slack(t, of.c, n))
          && !of.other(n) && !near(under(lines, i), n)) found.push({ line: i + 1, text: v.text, n, right: of.right });
      }
    }
    some ||= partial;
  }
  if (!found.length) return [];
  // What the line itself contradicts needs no look at the outputs.
  const open = unprinted(found.filter((f) => f.unsure || !f.why && !f.sure).map((f) => f.n), store, Math.min(deadline, Date.now() + SEARCH_MS));
  return found.filter((f) => !f.unsure && (f.why || f.sure) || open?.has(String(Math.abs(f.n))));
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
