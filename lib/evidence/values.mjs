// How a value written in a report is compared with a cell of evidence
// (docs/evidence-markers.md §4.4), and which tokens of a line count as values.

const pad = (n) => String(n).padStart(2, '0');
export const text = (value) => String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
export const number = (value) => {
  const t = text(value);
  return /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(t) ? Number(t.replace(/[,+]/g, '')) : null;
};

// A written number as an exact decimal, `digits` × 10^-`scale`; null where it is not a number.
// Figures are compared and added as they are written, never through binary floating point: an
// amount one won off is another amount, and 0.1 + 0.2 is 0.3.
export function decimal(value) {
  const t = text(value);
  if (!/^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(t)) return null;
  const [whole, fraction = ''] = t.replace(/[,+]/g, '').split('.');
  return { digits: BigInt(whole + fraction), scale: fraction.length };
}
const atScale = (d, scale) => d.digits * 10n ** BigInt(scale - d.scale);
export const sameDecimal = (a, b) => { const scale = Math.max(a.scale, b.scale); return atScale(a, scale) === atScale(b, scale); };
export function sumDecimals(list) {
  const scale = Math.max(0, ...list.map((d) => d.scale));
  return { digits: list.reduce((total, d) => total + atScale(d, scale), 0n), scale };
}
export const negated = (d) => ({ digits: -d.digits, scale: d.scale });
// Whether a/b, rounded half away from zero to the places `claimed` is written with, is `claimed`.
export function roundsTo(a, b, claimed) {
  const scale = Math.max(a.scale, b.scale);
  let numerator = atScale(a, scale) * 10n ** BigInt(claimed.scale), denominator = atScale(b, scale);
  if (denominator === 0n) return false;
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  const quotient = (2n * (numerator < 0n ? -numerator : numerator) + denominator) / (2n * denominator);
  return (numerator < 0n ? -quotient : quotient) === claimed.digits;
}

const KO_TIME = /(오전|오후)\s*(\d{1,2})(?::|시\s*)(\d{2})(?:분)?(?::(\d{2}))?/u;
const EN_TIME = /\b(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP])\.?M\.?/i;
const KO_DATE = /(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/u;
const ISO_DATE = /(?<!\d)(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?!\d)/;

// One spelling for dates and clock times: `YYYY-MM-DD`, `HH:MM[:SS]`, joined by a space.
export function canon(value) {
  let t = text(value);
  t = t.replace(KO_DATE, (_, y, m, d) => `${y}-${pad(m)}-${pad(d)}`).replace(ISO_DATE, (_, y, m, d) => `${y}-${pad(m)}-${pad(d)}`);
  t = t.replace(KO_TIME, (_, half, h, m, s) => `${pad(half === '오전' ? Number(h) % 12 : (Number(h) % 12) + 12)}:${m}${s ? `:${s}` : ''}`);
  t = t.replace(EN_TIME, (_, h, m, s, half) => `${pad(half.toUpperCase() === 'A' ? Number(h) % 12 : (Number(h) % 12) + 12)}:${m}${s ? `:${s}` : ''}`);
  return t.replace(/(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/, '$1 $2');
}

// `300만 원`, `1억 2,000만`: digits with 천·만·억 only.
export function koNumber(value) {
  const t = text(value).replace(/\s*원$/u, '');
  if (!/^(?:[\d,.]+\s*[억만천]\s*)+(?:[\d,]+)?$/u.test(t)) return null;
  let total = 0;
  for (const m of t.matchAll(/([\d,]+(?:\.\d+)?)\s*([억만천])?/gu)) {
    if (!m[1]) continue;
    total += Number(m[1].replace(/,/g, '')) * ({ 억: 1e8, 만: 1e4, 천: 1e3 }[m[2]] ?? 1);
  }
  return Number.isFinite(total) ? total : null;
}

// Whether `cell` (as evidence wrote it) is the value `claimed`. Numbers are compared exactly, as
// decimals: `1,919,400,000` is `1919400000` and `1.50` is `1.5`, and nothing else is.
export function same(cell, claimed) {
  const a = decimal(cell), b = decimal(claimed);
  if (a !== null && b !== null) return sameDecimal(a, b);
  const x = canon(cell), y = canon(claimed);
  if (x === y) return true;
  // A time given to the minute matches a cell that also has seconds.
  return /\d{2}:\d{2}$/.test(y) && x.startsWith(`${y}:`) || /\d{2}:\d{2}$/.test(x) && y.startsWith(`${x}:`);
}
export const includes = (cell, part) => canon(cell).includes(canon(part)) || text(cell).includes(text(part));

// A value for ordering: numbers as numbers, ISO-like times as text; null when it is neither.
export function ordered(values) {
  const nums = values.map(number);
  if (nums.every((n) => n !== null)) return nums;
  const times = values.map(canon);
  if (times.every((t) => /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}(?::\d{2})?)?$|^\d{2}:\d{2}(?::\d{2})?$/.test(t)) && new Set(times.map((t) => t.length)).size === 1) return times;
  return null;
}

// --- the visible values of a report line -----------------------------------------------------

const QUOTED = /"([^"\n]{2,})"|“([^”\n]{2,})”|「([^」\n]{2,})」|『([^』\n]{2,})』|(?<![\p{L}\p{N}])'([^'\n]{2,})'(?![A-Za-z0-9])|‘([^’\n]{2,})’/gu;
const STAMP = /\d{4}[-./]\d{1,2}[-./]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?|\d{4}년\s*\d{1,2}월\s*\d{1,2}일(?:\s*(?:오전|오후)\s*\d{1,2}(?::|시\s*)\d{2}분?)?|(?:오전|오후)\s*\d{1,2}(?::|시\s*)\d{2}분?|\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]\.?M\.?)?/giu;
const NUMBER = /(?<![\p{L}\p{N}_.\-/:#])[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?![\p{N}_]|[-/:.]\d|\.\w)/gu;
export const COUNT_UNIT = /^\s?(?:건|개|명|회|곳|줄|행|통|번|messages?|rows?|items?|lines?|entries|records?|files?|times|hits?|matches)(?![\p{L}])/iu;
const UNIT_AFTER = /^\s?(천\s?원|만\s?원|억\s?원|원|달러|엔|유로|위안|파운드|KRW|USD|EUR|JPY|GBP|CNY|%|퍼센트|bytes?|바이트|[kKmMgGtT]i?[bB]|밀리초|ms|초|분|시간)(?![A-Za-z])/u;
const UNIT_KEYS = [
  [/^(?:원|krw|₩)$/, 'krw'], [/^천원$/, 'krw-thousand'], [/^만원$/, 'krw-ten-thousand'], [/^억원$/, 'krw-hundred-million'],
  [/^(?:달러|usd|\$)$/, 'usd'], [/^(?:엔|jpy|¥)$/, 'jpy'], [/^(?:유로|eur|€)$/, 'eur'], [/^(?:위안|cny)$/, 'cny'], [/^(?:파운드|gbp|£)$/, 'gbp'],
  [/^(?:%|퍼센트|percent|pct)$/, 'percent'], [/^(?:b|bytes?|바이트)$/, 'b'],
  // 1 kB is 1000 bytes and 1 KiB is 1024: two units, not two spellings of one.
  [/^kb$/, 'kb'], [/^mb$/, 'mb'], [/^gb$/, 'gb'], [/^tb$/, 'tb'], [/^kib$/, 'kib'], [/^mib$/, 'mib'], [/^gib$/, 'gib'], [/^tib$/, 'tib'],
  [/^(?:ms|밀리초)$/, 'ms'], [/^(?:s|secs?|seconds?|초)$/, 's'], [/^(?:mins?|minutes?|분)$/, 'min'], [/^(?:h|hrs?|hours?|시간)$/, 'h'],
];
// One name for a unit however it is spelled; null for a word that is no unit known here.
export function unitKey(unit) {
  const u = text(unit).replace(/\s+/g, '').toLowerCase();
  return UNIT_KEYS.find(([re]) => re.test(u))?.[1] ?? null;
}

// Words in a code span that read as something said: several words, and either not plain ASCII
// or free of what a command, a path or a query is written with.
function spoken(span) {
  if (/^\[(?:source|fact|verdict)/.test(span) || !/\s/.test(span)) return false;
  if (/[^\x00-\x7f]/.test(span)) return !/^[\w./-]+\s+-{1,2}\w|[|<>=;$(){}]|^\s*(?:SELECT|WITH|WHERE|FROM|PRAGMA)\b/.test(span);
  return span.split(/\s+/).length >= 3 && /^[\w\s.,'’!?:%-]+$/.test(span) && !/(?:^|\s)-{1,2}\w|^\s*(?:SELECT|WITH|WHERE|FROM|PRAGMA)\b/.test(span);
}

// { quotes, stamps, numbers }: numbers carry `scaled` (만·억), `counted` (a unit of count follows)
// and `unit` (a unit of measure follows).
export function lineValues(line) {
  let rest = String(line);
  const quotes = [], stamps = [], numbers = [];
  const blank = (m) => ' '.repeat(m.length);
  // A code span is a value when it is one: a number, a time, or words someone said or wrote. A
  // column name, an identifier, a path, a command or a query in backticks names a thing; it is
  // not a value the line reports.
  rest = rest.replace(/`([^`\n]*)`/g, (m, inner, at) => {
    const t = inner.trim();
    // `숫자 \`0\``, `the digit \`1\``: a character that is being spelled out, not an amount.
    if (/^\d$/.test(t) && /(?:숫자|글자|문자|digit|numeral|character|letter)\s*$/iu.test(rest.slice(Math.max(0, at - 12), at))) return blank(m);
    if (number(t) !== null || koNumber(t) !== null) return ` ${t} `.padEnd(m.length);
    if (new RegExp(`^(?:${STAMP.source})$`, 'iu').test(t)) return ` ${t} `.padEnd(m.length);
    if (t.length >= 8 && spoken(t)) quotes.push(t);
    return blank(m);
  });
  rest = rest.replace(QUOTED, (m, ...groups) => { quotes.push(groups.slice(0, 6).find((g) => g !== undefined)); return blank(m); });
  rest = rest.replace(STAMP, (m) => { stamps.push(m); return blank(m); });
  rest = rest.replace(/^\s*(?:[-*+]\s+)?(?:\d{1,3}[.)]\s+)?/, blank);
  for (const m of rest.matchAll(NUMBER)) {
    const after = rest.slice(m.index + m[0].length);
    const scale = /^\s?([억만천])(?!\p{L})|^\s?([억만천])\s?원/u.exec(after);
    const value = Number(m[0].replace(/[,+]/g, ''));
    numbers.push({ text: m[0], index: m.index, value, scaled: scale ? value * { 억: 1e8, 만: 1e4, 천: 1e3 }[scale[1] ?? scale[2]] : null, counted: COUNT_UNIT.test(after), unit: UNIT_AFTER.exec(after)?.[1] ?? null });
  }
  return { quotes, stamps, numbers };
}
