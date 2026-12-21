// What the words around a marker's value say of it (docs/evidence-markers.md §4.5): whether the
// line states the value at all, in words or in another form, or writes a different one where it
// should stand. Only spellings are compared; no sentence is interpreted.

import { canon, decimal, number, sameDecimal, sumDecimals, negated, text } from './values.mjs';

// --- a figure stated without its digits ------------------------------------------------------

const COUNTER = '(?:개|건|명|곳|가지|종류?|번|회|장|쪽|줄|행|대|통|벌|편|분|시간|초|일|주|달|년|사람|파일|묶음|쌍)';
const KO_WORDS = [null, '한|하나|일', '두|둘|양|이', '세|셋|석|삼', '네|넷|넉|사', '다섯|오', '여섯|육', '일곱|칠', '여덟|팔', '아홉|구', '열|십'];
const EN_WORDS = [null, 'one|single|once|sole', 'two|both|twice|pair', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const NONE = /없|전무|않|일치|같|동일|\b(?:no|none|not|never|nothing|zero|without|same|identical|equal|match(?:es|ed)?|agree)\b/iu;
const ALIKE = /같|동일|하나|단일|유일|모두|전부|\b(?:same|identical|only|all|every)\b/iu;
const MORE = /많|높|크[다고며]|큰|늘|증가|초과|상회|남[는았]|\b(?:more|higher|greater|larger|above|increase[ds]?|rose|over)\b/iu;
const LESS = /적[다은어고었]|낮|작|줄|감소|부족|모자|하회|미달|빠[지졌]|\b(?:less|fewer|lower|smaller|below|decrease[ds]?|fell|short|under)\b/iu;

// `두 건`, `한 가지`, `차이가 없다`, `both files`: the figure `v` in words.
export function inWords(line, v) {
  const n = number(v);
  if (n === 0) return NONE.test(line);
  if (!Number.isInteger(n) || n < 1 || n > 10) return false;
  if (n === 1 && ALIKE.test(line)) return true;
  return new RegExp(`(?<![가-힣])(?:${KO_WORDS[n]})\\s?${COUNTER}|(?<![가-힣])(?:하나|둘|셋|넷|다섯|여섯|일곱|여덟|아홉|열)(?=[\\s은는이가을를과와의뿐,.)]|$)(?<=${KO_WORDS[n]})|\\b(?:${EN_WORDS[n]})\\b`, 'iu').test(line);
}

// `8,720원 적다`, `차이 8,720원` for a difference of -8720: the size of it, unless the line says it
// went the other way.
export function asSize(line, n, v) {
  const d = decimal(v), said = decimal(String(n.scaled ?? n.text));
  return d !== null && said !== null && d.digits < 0n && sameDecimal(negated(d), said) && (LESS.test(line) || !MORE.test(line));
}

const SPAN = /(?<![\p{L}\p{N}.,])(?:(\d+)\s?(?:일|days?|d)\s*)?(?:(\d+)\s?(?:시간|hours?|hrs?|h)\s*)?(?:(\d+)\s?(?:분|minutes?|mins?|m)\s*)?(?:(\d+)\s?(?:초|seconds?|secs?|s))?(?![A-Za-z\d])/giu;
const UNIT_MS = { s: 1000n, min: 60000n, h: 3600000n, d: 86400000n };
// Where the line writes a length of time as people do (`1시간 20분` for 80 `min`): [start, length]
// of each spelling of `value` `unit`.
export function spansOf(line, value, unit) {
  const d = decimal(value);
  if (d === null || !UNIT_MS[unit]) return [];
  const want = { digits: d.digits < 0n ? -d.digits * UNIT_MS[unit] : d.digits * UNIT_MS[unit], scale: d.scale };
  return [...line.matchAll(SPAN)].filter((m) => m[0].trim() && m.slice(1).some(Boolean)
    && sameDecimal(want, { digits: ['d', 'h', 'min', 's'].reduce((sum, u, k) => sum + BigInt(m[k + 1] ?? 0) * UNIT_MS[u], 0n), scale: 0 })).map((m) => [m.index, m[0].length]);
}

// Whether a code span of the line gives the figure as `name = 709`.
export const spanned = (line, v) => [...line.matchAll(/`[^`\n]*[=:]\s*([-+]?[\d,]+(?:\.\d+)?)\s*`/g)].some((m) => { const a = decimal(m[1]), b = decimal(v); return a !== null && b !== null && sameDecimal(a, b); });

// How many things the line lists right before the number (`a.jpg`, `b.jpg`, `c.jpg` 3개) or right
// after it in brackets (3개(`a`, `b`, `c`)); 0 where it lists none.
export function listedBefore(line, n) {
  // A comma inside a figure (`-1,200,000`) separates nothing.
  const flat = (s) => s.replace(/(?<=\d),(?=\d{3}(?!\d))/g, '');
  const ITEM = '(?:`[^`\\n]+`|[^\\s,·`()]+)';
  const before = new RegExp(`${ITEM}(?:\\s*[,·]\\s*${ITEM})+\\s*(?:등|의)?\\s*$`, 'u').exec(flat(line.slice(0, n.index)))?.[0];
  const after = /^[^()\n]{0,16}\(\s*([^()\n]*[,·][^()\n]*)\)/u.exec(flat(line.slice(n.index + n.text.length)))?.[1];
  const list = before ?? after;
  const items = list ? list.split(/\s*[,·]\s*/u).length : 0;
  return items > 1 ? items : 0;
}

// --- a different value in its place ----------------------------------------------------------

const DIGITS = /\d+(?:[.,]\d+)*/g;
// Letters only, for telling a name from a near miss of it: case, spacing, quoting, the kind of
// hyphen, `×` for `x` and thousands commas in figures are not part of a name.
const unquoted = (value) => text(value).toLowerCase().replace(/[`*_"'“”‘’「」『』]/g, '').replace(/[‐‑‒–—−]/g, '-').replace(/(?<=\d\s?)[×✕](?=\s?\d)/g, 'x').replace(/(?<=\d),(?=\d{3}(?!\d))/g, '');
export const plainText = (value) => unquoted(value).replace(/\s/g, '');
// The same words as `value` with other digits in them, and nowhere `value` itself: `Linocut 23.6`
// or `640x480` where the marker verified `Linocut 23.5` and `640x482`.
export function otherDigits(line, value) {
  const v = unquoted(value);
  if (number(value) !== null || !/\d/.test(v) || /^\d{4}-\d{2}-\d{2}|^\d{1,2}:\d{2}/.test(canon(value))) return false;
  const words = v.split(DIGITS);
  if (words.join('').trim().length < 2 && v.match(DIGITS).length < 2) return false;
  if (plainText(line).includes(plainText(value))) return false;
  const shape = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*')).join('\\d+(?:[.,]\\d+)*');
  // A Korean particle may follow (`Linocut 23.6으로`).
  return new RegExp(`(?<![\\p{L}\\p{N}])${shape}(?![\\d]|[.,]\\d|[^\\P{L}가-힣])`, 'u').test(unquoted(line));
}

const amount = (n) => decimal(String(n.scaled ?? n.text));
const LIMIT_AFTER = /^[`*]*\s?(?:원|건|개|명|회|점|도|℃|%|퍼센트|초|ms|분|시간|바이트|bytes?|[kmgt]i?b)?\s?(?:이상|이하|초과|미만|넘[는은어]|or\s+(?:more|less|fewer|above|below|over|under))/iu;
const LIMIT_BEFORE = /(?:at\s+least|at\s+most|more\s+than|less\s+than|fewer\s+than|over|under|above|below)\s*$/iu;
// Whether the line writes `n` as a limit (`8.0도 초과`, `at least 5`).
export const isLimit = (line, n) => LIMIT_AFTER.test(line.slice(n.index + n.text.length).replace(n.scaled !== null ? /^\s?[십백천]?[억만천]/u : /^/, '')) || LIMIT_BEFORE.test(line.slice(Math.max(0, n.index - 12), n.index));
// `limits`: the numbers the evidence was narrowed or counted by (`amount>=5000000`). A limit the
// line writes (`800만 원 이상`) must be one of them, give or take the one that `>` and `>=` differ by.
export function otherLimit(line, numbers, limits) {
  const wanted = limits.map(number).filter((n) => n !== null);
  if (!wanted.length) return false;
  return numbers.some((n) => {
    if (!isLimit(line, n)) return false;
    const x = n.scaled ?? n.value;
    return !wanted.some((w) => w === x || Number.isInteger(w) && Math.abs(w - x) === 1);
  });
}

const UNIT = /^\s?(?:건|개|명|회|곳|줄|행|통|번|[천만억]\s?원|원|달러|%|bytes?|바이트|[kmgt]i?b|ms|초|분|시간|(?:messages?|rows?|items?|lines?|entries|records?|files?|times)\b)/iu;
// A subtraction the line writes out with its result, `1건(신고 41건 − 내역 40건)`, `(41건 − 40건):
// 1건`, `41 − 40 = 1` or in words, that does not come out.
export function wrongSubtraction(line, numbers) {
  const between = (a, b) => line.slice(a.index + a.text.length, b.index);
  const unitless = (s) => s.replace(UNIT, '');
  const kind = (n) => (UNIT.exec(line.slice(n.index + n.text.length))?.[0] ?? '').replace(/\s/g, '').toLowerCase();
  for (let k = 0; k + 1 < numbers.length; k += 1) {
    const [a, b] = [numbers[k], numbers[k + 1]];
    if (a.approx || b.approx || kind(a) !== kind(b) || !/^[^\d,;()]*−[^\d,;()]*$/u.test(between(a, b))) continue;
    // One of a longer row of terms is not the whole subtraction.
    const c = numbers[k + 2], z = numbers[k - 1];
    if (c && /[−+×÷]/u.test(between(b, c).split(/[()=:]/u)[0]) || z && /[−+×÷]\s*[^\d()]*$/u.test(between(z, a).split('(').at(-1)) && !/\(/.test(between(z, a))) continue;
    const results = [];
    if (z && /^\s*\([^\d()]*$/u.test(unitless(between(z, a)))) results.push(z);
    if (c && /^\s*(?:=|\)\s*[:=]?\s*[은는이]?\s*)\s*$/u.test(unitless(between(b, c)))) results.push(c);
    const difference = sumDecimals([amount(a), negated(amount(b))]);
    const same = results.filter((r) => !r.approx && kind(r) === kind(a));
    if (same.length && !same.some((r) => sameDecimal(amount(r), difference) || sameDecimal(amount(r), negated(difference)))) return true;
  }
  // The same said in words: `신고 41건, 내역 40건으로 1건 차이`, `(41건)가 (40건)보다 1건 많다`.
  for (let k = 2; k < numbers.length; k += 1) {
    const [z, a, b, c] = [numbers[k - 3], numbers[k - 2], numbers[k - 1], numbers[k]];
    if ([a, b, c].some((n) => n.approx || kind(n) !== kind(c)) || z && kind(z) === kind(c) && !/[.;:]\s/.test(between(z, a))) continue;
    if (!/^[^.;\n]{0,40}$/u.test(between(a, b))) continue;
    const link = unitless(between(b, c)), said = unitless(line.slice(c.index + c.text.length));
    if (!(/^\)?\s*보다\s*$/u.test(link) && /^\s*(?:더\s*)?(?:많|적|크|작|높|낮)/u.test(said) || /^\)?\s*(?:으로|로|이므로)?,?\s*$/u.test(link) && /^\s*(?:의\s*)?차이/u.test(said))) continue;
    const difference = sumDecimals([amount(a), negated(amount(b))]);
    if (!sameDecimal(amount(c), difference) && !sameDecimal(amount(c), negated(difference))) return true;
  }
  return false;
}
