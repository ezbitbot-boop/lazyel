// How a value written in a report is compared with a cell of evidence
// (docs/evidence-markers.md §4.4), and which tokens of a line count as values.

const pad = (n) => String(n).padStart(2, '0');
const NON_ASCII = /[^\x00-\x7f]/;
// Signs that show nothing (a soft hyphen, zero-width spaces and joiners, a word joiner, variation selectors, Hangul
// fillers, tag letters): `선\u200b급금` reads `선급금`.
const INVISIBLE = /[\u00ad\u034f\u115f\u1160\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\u3164\ufe00-\ufe0f\ufeff\u{1d173}-\u{1d17a}\u{e0000}-\u{e007f}]/gu;
export const text = (value) => {
  const s = String(value ?? '');
  return (NON_ASCII.test(s) ? s.normalize('NFC').replace(INVISIBLE, '') : s).replace(/\s+/g, ' ').trim();
};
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
const DOTTED_DATE = /(?<!\d)(\d{4})\.[ \t]+(\d{1,2})\.[ \t]*(\d{1,2})\.(?!\d)/;

// EXIF uses colons in the date as well as in the clock. Require the full clock so IDs such
// as `2034:02:20` alone are not normalized as dates.
export const exifClock = (s) => s.replace(/(?<![\p{L}\p{N}_:])(\d{4}):(\d{2}):(\d{2})(?= \d{2}:\d{2}:\d{2}(?!\d))/gu, '$1-$2-$3');

// One spelling for dates and clock times: `YYYY-MM-DD`, `HH:MM[:SS]`, joined by a space.
export function canon(value) {
  let t = exifClock(text(value));
  const date = (_, y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  t = t.replace(KO_DATE, date).replace(DOTTED_DATE, date).replace(ISO_DATE, date);
  t = t.replace(KO_TIME, (_, half, h, m, s) => `${pad(half === '오전' ? Number(h) % 12 : (Number(h) % 12) + 12)}:${m}${s ? `:${s}` : ''}`);
  t = t.replace(EN_TIME, (_, h, m, s, half) => `${pad(half.toUpperCase() === 'A' ? Number(h) % 12 : (Number(h) % 12) + 12)}:${m}${s ? `:${s}` : ''}`);
  // `9:14` is `09:14`.
  t = t.replace(/^((?:\d{4}-\d{2}-\d{2}[ T])?)(\d)(?=:[0-5]\d(?:$|[:\s]))/, '$10$2');
  return t.replace(/(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/, '$1 $2');
}

// `digits` in units of 천·만·억 (or of one), worked out in whole numbers: `32.1억` is 3,210,000,000.
// 십·백·천 also stand before 만 and 억 as one unit: `8천만` is 80,000,000.
const KO_UNIT = { 억: 100000000n, 만: 10000n, 천: 1000n, 십만: 100000n, 백만: 1000000n, 천만: 10000000n, 십억: 1000000000n, 백억: 10000000000n, 천억: 100000000000n, K: 1000n, k: 1000n, M: 1000000n,
  십: 10n, 백: 100n, 조: 1000000000000n, 千: 1000n, 万: 10000n, 萬: 10000n, 億: 100000000n, thousand: 1000n, million: 1000000n, billion: 1000000000n };
export const KO_UNITS = '(?:[십백천]?[억만]|천)';
function inUnitDecimal(digits, unit) {
  const d = decimal(digits);
  if (d === null) return null;
  return { digits: d.digits * (KO_UNIT[unit] ?? 1n), scale: d.scale };
}
function inUnit(digits, unit) {
  const d = inUnitDecimal(digits, unit);
  const by = 10n ** BigInt(d.scale);
  return d.digits % by === 0n ? Number(d.digits / by) : Number(d.digits) / Number(by);
}

// `300만 원`, `1억 2,000만`, `57만 1,097원`: exact decimal value, rejecting duplicate or
// ascending units (`1만 2만`) and bare tails at or above the preceding unit (`1만 20000`).
// `3천5백만` is 3,500만: thousands, hundreds and tens that stand before one 만 or 억.
const BEFORE_UNIT = /(?<![\d.,])(?:(\d)천)?(?:(\d)백)?(?:(\d)십)?(\d)?(?=[만억])/gu;
export function koDecimal(value) {
  const t = text(value).replace(/\s*원$/u, '').replace(BEFORE_UNIT, (all, ...d) => (d.slice(0, 4).filter((v) => v !== undefined).length > 1 ? String(d.slice(0, 4).reduce((n, v) => n * 10 + Number(v ?? 0), 0)) : all));
  if (!new RegExp(`^(?:[\\d,]+(?:\\.\\d+)?\\s*${KO_UNITS}\\s*)+(?:[\\d,]+)?$`, 'u').test(t)) return null;
  const parts = [];
  let prevUnit = null;
  for (const m of t.matchAll(new RegExp(`([\\d,]+(?:\\.\\d+)?)\\s*(${KO_UNITS})?`, 'gu'))) {
    const unit = m[2] ? KO_UNIT[m[2]] : 1n;
    const part = inUnitDecimal(m[1], m[2]);
    if (part === null) return null;
    if (prevUnit !== null) {
      if (unit >= prevUnit) return null;
      if (!m[2] && part.digits >= prevUnit * 10n ** BigInt(part.scale)) return null;
    }
    prevUnit = unit;
    parts.push(part);
  }
  return parts.length ? sumDecimals(parts) : null;
}

// The step such an amount is written to: 10,000 for `57만`, 10,000,000 for `1.2억`, 1 for `57만 1,097원`; 0 for
// one without such a unit, which says itself how exact it is.
const KO_STEP = new RegExp(`(?:\\.(\\d+))?\\s*(${KO_UNITS})\\s*원?$`, 'u');
export function koStep(value) {
  if (koNumber(value) === null) return 0;
  const [, decimals = '', unit] = KO_STEP.exec(text(value)) ?? [];
  return unit ? Number(KO_UNIT[unit]) / 10 ** decimals.length : 1;
}

export function koNumber(value) {
  const d = koDecimal(value);
  if (d === null) return null;
  const by = 10n ** BigInt(d.scale);
  if (d.digits % by === 0n) {
    const whole = d.digits / by;
    if (whole > BigInt(Number.MAX_SAFE_INTEGER) || whole < BigInt(Number.MIN_SAFE_INTEGER)) return null;
    return Number(whole);
  }
  const n = Number(d.digits) / Number(by);
  return Number.isFinite(n) ? n : null;
}

// Whether a number `n` of a line is `value`. One written with 천·만·억 or K·M (`3만 원`, `5K`) is the amount it
// stands for; its leading digits (`3`) are another number (a row's id, its place), except where `unit`, the unit
// the value is kept in, is that scale (`3` under `금액(만원)`).
export function isFigure(n, value, unit) {
  if (n.scaled === null) return same(value, n.text);
  return same(value, String(n.scaled)) || Boolean(n.scale && unit) && text(unit).replace(/\s+/g, '').startsWith(n.scale) && same(value, n.text);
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
// `0012` and `12` are one number and may be two codes.
const padded = (value) => /^0\d+$/.test(text(value));
export const otherCode = (a, b) => (padded(a) || padded(b)) && /^\d+$/.test(text(a)) && /^\d+$/.test(text(b)) && text(a) !== text(b);
export const includes = (cell, part) => canon(cell).includes(canon(part)) || text(cell).includes(text(part));

// Times to the minute beside times to the second are ordered by the minute, the part all of them hold.
export const toTheMinute = (value) => /^(?:\d{4}-\d{2}-\d{2} )?\d{2}:\d{2}$/.test(canon(value));
const sharedPrecision = (times) => (times.some(toTheMinute) ? times.map((t) => t.replace(/( |^)(\d{2}:\d{2}):[\d.]+$/, '$1$2')) : times);
// Whether `cell` gives only the minute of a time `value` gives to the second: which of them is
// earlier is then not known.
export const coarser = (cell, value) => toTheMinute(cell) && canon(value).startsWith(`${canon(cell)}:`);

// A value for ordering: exact BigInt-scaled decimals, ISO-like times as text, times that all
// carry their zone (`…Z`, `+09:00`) as instants; null when it is neither.
export function ordered(values) {
  const decs = values.map(decimal);
  if (decs.every((d) => d !== null)) {
    let scale = 0;
    for (const d of decs) if (d.scale > scale) scale = d.scale;
    return decs.map((d) => atScale(d, scale));
  }
  const instants = values.map(v => instantSeconds(v));
  if (instants.every(t => t !== null)) {
    const scale = instants.reduce((n, d) => Math.max(n, d.scale), 0);
    return instants.map(d => atScale(d, scale));
  }
  const raw = values.map(canon);
  if (!raw.every(t => {
    const [date, time] = t.split(' ');
    // `36:00` may be a duration: a clock alone is compared as it is written.
    return date.includes(':') || validStamp(date, time);
  })) return null;
  const times = sharedPrecision(raw);
  if (times.every((t) => /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$|^\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(t)) && new Set(times.map((t) => t.length)).size === 1) return times;
  return null;
}

// --- time zones ------------------------------------------------------------------------------

// True when YYYY-MM-DD is a real calendar date and HH:MM[:SS] is a real clock time.
export function validStamp(datePart, timePart = null) {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
  if (!dm) return false;
  const [y, mo, d] = [Number(dm[1]), Number(dm[2]), Number(dm[3])];
  const check = new Date(0);
  check.setUTCFullYear(y, mo - 1, d);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() + 1 !== mo || check.getUTCDate() !== d) return false;
  if (timePart !== null) {
    const tm = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(timePart);
    if (!tm) return false;
    const [h, mi, s] = [Number(tm[1]), Number(tm[2]), Number(tm[3] ?? 0)];
    if (h > 23 || mi > 59 || s > 59) return false;
  }
  return true;
}

// A date and time written with its zone, as milliseconds since the epoch; null for any other.
const ZONED = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)\s*(Z|[+-]\d{2}:?\d{2})$/i;
export function zonedInstant(value) {
  const m = ZONED.exec(exifClock(text(value)));
  if (!m || !validStamp(m[1], m[2])) return null;
  const zone = m[3].toUpperCase() === 'Z' ? 'Z' : m[3].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
  const ms = Date.parse(`${m[1]}T${m[2]}${zone}`);
  return Number.isNaN(ms) ? null : ms;
}
// Date.parse supplies only whole epoch seconds here. Keep every written
// fractional digit, including for instants before 1970.
export function instantSeconds(value, naive = false) {
  const stamp = naive ? canon(value) : exifClock(text(value));
  const parts = naive ? /^(\d{4}-\d{2}-\d{2})(?: (.+))?$/.exec(stamp) : ZONED.exec(stamp);
  if (!parts || !validStamp(parts[1], parts[2] ?? null)) return null;
  const [clock, fraction = ''] = (parts[2] ?? '00:00:00').split('.');
  const ms = zonedInstant(`${parts[1]}T${clock}${parts[3] ?? 'Z'}`);
  return ms === null ? null : sumDecimals([decimal(ms / 1000), { digits: BigInt('0' + fraction), scale: fraction.length }]);
}

// The zone a report names beside a time: `KST`, `한국 시간`, `UTC`, `Z`, `+09:00`. An IANA name or
// an offset that Intl reads; null for a word that names no zone known here.
export function zoneOf(label) {
  const l = text(label).replace(/\s+/g, '');
  if (/^(?:KST|한국(?:표준)?시(?:간|각)?|Asia\/Seoul)$/i.test(l)) return 'Asia/Seoul';
  if (/^(?:UTC|GMT|Z|협정세계시|세계표준시|Etc\/UTC|UTC[+-]0{1,2}(?::?00)?)$/i.test(l)) return 'UTC';
  if (/^(?:JST|일본(?:표준)?시(?:간|각)?|Asia\/Tokyo)$/i.test(l)) return 'Asia/Tokyo';
  const offset = /^(?:UTC|GMT)?([+-])(\d{1,2})(?::?(\d{2}))?$/i.exec(l);
  if (offset) return `${offset[1]}${offset[2].padStart(2, '0')}:${offset[3] ?? '00'}`;
  return /^[A-Za-z]+\/[A-Za-z_]+$/.test(l) ? l : null;
}
// `YYYY-MM-DD HH:MM:SS` of an instant on the clocks of `zone`; null where the zone is unknown.
export function wallClock(ms, zone) {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
  } catch { return null; }
}

// --- the visible values of a report line -----------------------------------------------------

const QUOTED = /"([^"\n]{2,})"|“([^”\n]{2,})”|「([^」\n]{2,})」|『([^』\n]{2,})』|(?<![\p{L}\p{N}])'([^'\n]{2,})'(?![A-Za-z0-9])|‘([^’\n]{2,})’/gu;
export const STAMP = /\d{4}[-./]\d{1,2}[-./]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?|(?:\d{4}년\s*\d{1,2}월\s*\d{1,2}일|\d{4}\.[ \t]+\d{1,2}\.[ \t]*\d{1,2}\.)(?:\s*(?:오전|오후)\s*\d{1,2}(?::|시\s*)\d{2}분?)?|(?:오전|오후)\s*\d{1,2}(?::|시\s*)\d{2}분?|\b\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s*[AP]\.?M\.?)?/giu;
const STAMP_SPAN = new RegExp(`^(?:${STAMP.source})$`, 'iu');
// Full-width digits and signs (`２０２６-１１-０９`), the digits of other scripts (`١٢٥`, `१२५`) and superscript digits
// after a digit (`125⁰⁰⁰`) as ASCII, and a dash between digits (`2026–11–09`) as `-`: one letter for one, so that
// what is found stands where it stands in the line.
const SUPERSCRIPT = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9' };
const digitOf = (c) => { const cp = c.charCodeAt(0); let zero = cp; while (/\p{Nd}/u.test(String.fromCharCode(zero - 1))) zero -= 1; return String((cp - zero) % 10); };
export const sameDigits = (line) => (NON_ASCII.test(line) ? line.replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/(?![\d])[\p{Nd}]/gu, (c) => (c.length === 1 ? digitOf(c) : c))
  .replace(/(?<=[\d,])[⁰¹²³⁴-⁹]+/gu, (run) => [...run].map((c) => SUPERSCRIPT[c]).join('')).replace(/(?<=\d)[\u2010-\u2015\u2212](?=\d)/g, '-') : line);
// A day without its year or with two digits of it (`11/09`, `26/11/09`, `26.11.09`), and a time told by its hour
// (`오후 5시`, `5시 반`, `저녁 7시`, `17시 30분`): read beside STAMP, compared by shortDay() and koClock().
const SHORT_DAY = /(?<![\d./:-])(?:\d{2}([./-])(?:0?[1-9]|1[0-2])\1(?:0?[1-9]|[12]\d|3[01])|(?<!의\s?)(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])(?=\s?(?:에|자|일|부터|까지|[(（]|\d{1,2}:\d{2})))(?![\d./:%-]|\s*(?:회차|회|차|쪽|페이지))/g;
// An hour that bounds something (`오후 3시 전`, `9시~18시`, `마감(16시) 전`, `24시 편의점`) is a limit, not a time told.
const HOUR = /(?:(?:오전|오후|새벽|아침|낮|저녁|밤)\s*)?(?<![\d.:]|[~∼–-]\s?)(?!24시)\d{1,2}시(?:\s*(?:반|\d{1,2}분))?(?!간|[가-힣]*\s*\d+\s*분|\)?\s?(?:전|후|이전|이후|까지|부터|직전|직후|무렵|대|[~∼–-]))/gu;
const NATIVE_HOUR = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10, 열한: 11, 열두: 12 };
// The times of day a text tells (`오후 3시 반에 합니다`, `다섯 시에 끝나요`, `15:30까지`), each as koClock() gives it.
export function toldHours(cell) {
  const t = text(cell), out = [];
  for (const [m] of t.matchAll(HOUR)) { const c = koClock(m); if (c) out.push(c); }
  for (const m of t.matchAll(/(?:(오전|오후|새벽|아침|낮|저녁|밤)\s*)?(?<![가-힣])(열한|열두|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s?시(?:\s*(반))?(?!간)/gu)) {
    const c = koClock(`${m[1] ?? ''} ${NATIVE_HOUR[m[2]]}시${m[3] ? ' 반' : ''}`.trim());
    if (c) out.push(c);
  }
  for (const m of t.matchAll(/(?<![\d:])(\d{1,2}):(\d{2})(?![\d:])/g)) if (Number(m[1]) < 24) out.push({ hours: [Number(m[1])], minute: Number(m[2]) });
  return out;
}
// { year, day: 'MM-DD' } of such a day; null for any other text.
export function shortDay(token) {
  const m = /^(?:(\d{2})([./-])(\d{1,2})\2(\d{1,2})|(\d{1,2})\/(\d{1,2}))$/.exec(text(token));
  return m ? { year: m[1] ? `20${m[1]}` : null, day: `${pad(m[3] ?? m[5])}-${pad(m[4] ?? m[6])}` } : null;
}
// { hours, minute } of such a time: the hours it may be on a 24-hour clock (`5시` is 5 or 17), its minute or null.
export function koClock(token) {
  const m = /^(?:(오전|오후|새벽|아침|낮|저녁|밤)\s*)?(\d{1,2})시(?:\s*(?:(반)|(\d{1,2})분))?$/u.exec(text(token));
  if (!m || Number(m[2]) > 24 || Number(m[4] ?? 0) > 59) return null;
  const h = Number(m[2]), minute = m[3] ? 30 : m[4] !== undefined ? Number(m[4]) : null;
  // `밤 12시` and `밤 1시` are past midnight; `낮 12시` is noon.
  const late = m[1] === '밤' && (h === 12 || h < 6), after = !late && /오후|저녁|밤/u.test(m[1] ?? '') || m[1] === '낮' && h < 6;
  const hours = h > 12 ? [h % 24] : late || /오전|새벽|아침/u.test(m[1] ?? '') ? [h % 12] : after ? [(h % 12) + 12] : m[1] === '낮' ? [h] : [h % 12, (h % 12) + 12];
  return { hours, minute };
}
const CLOCK_WITH_ZONE_SPAN = /^((?:\d{4}[-./]\d{1,2}[-./]\d{1,2}[ T])?\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)\s*(?:Z|KST|JST|(?:UTC|GMT)(?:[+-]\d{1,2}(?::?\d{2})?)?|[+-]\d{2}:?\d{2})$/iu;
const NUMBER = /(?<![A-Za-zÀ-ɏ\p{N}_.\-/:#])[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?![\p{N}_]|[-/:.]\d|\.\w)/gu;
export const COUNT_UNIT = /^\s?(?:건|개|명|회|곳|줄|행|통|번|messages?|rows?|items?|lines?|entries|records?|files?|times|hits?|matches)(?![\p{L}])/iu;
const UNIT_AFTER = /^\s?(천\s?원|만\s?원|억\s?원|원|달러|엔|유로|위안|파운드|KRW|USD|EUR|JPY|GBP|CNY|%|퍼센트|bytes?|바이트|[kKmMgGtT]i?[bB]|밀리초|ms|초|분|시간|hrs?|hours?|mins?|minutes?|secs?|seconds?|h)(?![A-Za-z])/u;
const UNIT_KEYS = [
  [/^(?:원|krw|₩|won)$/, 'krw'], [/^천원$/, 'krw-thousand'], [/^만원$/, 'krw-ten-thousand'], [/^억원$/, 'krw-hundred-million'],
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

// What a path, a command, a query, an identifier, a digest, a version, a line number or a sum in a code span is
// written with.
export const NAMES_THING = /[/\\=<>|;$(){}[\]#@'"`]|\d:\d|\s[+−×÷*]\s|(?:^|\s)-{1,2}[A-Za-z]|[A-Za-z_][\w-]*\.[A-Za-z]\w{0,7}\b|::|_|^\s*(?:SELECT|WITH|WHERE|FROM|PRAGMA|INSERT|UPDATE|DELETE|CREATE|DROP)\b|^[0-9a-f]{7,}$|^v?\d+(?:\.\d+){2,}$/i;
// A code span that tells an amount in words or signs around one figure: `7,000 KRW`, `fee=7000`, `7,000 (fee)`,
// `7,000원/건`, `7_000`. `Node 22`, `LIMIT 100`, `port 8080`, `ISO 8601`, a path or a command name things. Null for
// any other span.
const MONEY_WORD = /^(?:fee|fees|price|cost|amount|total|sum|paid|charge|balance|금액|수수료|요금|가격|비용|합계|잔액|단가|총액)(?![\p{L}])|^(?:fee|price|cost|amount|total)s?\s*[=:]/iu;
export function figureSpan(span) {
  const figure = span.replace(/(?<=\d)_(?=\d{3})/g, '').replace(/^[A-Za-z가-힣][\w가-힣]*\s*[=:]\s*(?=[-+₩$€£¥]?\d)/u, '')
    .replace(/\s*\([^()]*\)$/u, '').replace(/^([-+]?[\d,]+(?:\.\d+)?\s*[^\d\s/]*)\/(?:건|개|명|회|월|일|년|시간|개월|kg)$/u, '$1');
  if (NAMES_THING.test(figure) || /^[A-Z]{2,}[\s-]?\d+$/.test(figure)) return null;
  const digits = figure.match(/\d[\d,]*(?:\.\d+)?/g);
  if (digits?.length !== 1) return null;
  // Money says so: a currency, grouped digits (`7,000`, `7_000`) or a word for an amount (`fee 7000`). `port 8080`,
  // `build 19045`, `offset 4096` are settings and names.
  return /원|krw|won|usd|달러|엔|유로|[₩$€£¥]/iu.test(figure) || /,\d{3}/.test(digits[0]) || /\d_\d{3}/.test(span)
    || MONEY_WORD.test(span) ? figure : null;
}
// Words in a code span that read as something said: several words, and either not plain ASCII
// or free of what a command, a path or a query is written with.
function spoken(span) {
  if (/^\[(?:source|fact|verdict)/.test(span) || !/\s/.test(span)
      || /^(?:[A-Za-z]:)?[^:\n]+\.[A-Za-z0-9]{1,8}:\d+$/.test(span)) return false;
  // Two labels joined by a mathematical operator name a formula, not a quotation.
  if (/^[\p{L} ]+ [−+] [\p{L} ]+$/u.test(span)) return false;
  if (/[^\x00-\x7f]/.test(span)) return !/^[\w./-]+\s+-{1,2}\w|[|<>=;$(){}]|^\s*(?:SELECT|WITH|WHERE|FROM|PRAGMA)\b/.test(span);
  return span.split(/\s+/).length >= 3 && /^[\w\s.,'’!?:%-]+$/.test(span) && !/(?:^|\s)-{1,2}\w|^\s*(?:SELECT|WITH|WHERE|FROM|PRAGMA)\b/.test(span);
}

// An amount written across several units is one number: `57만 1,097`, `6억 7,113만 7,171`,
// `4,138만 2천`.
const COMPOSED = new RegExp(`(?<![A-Za-zÀ-ɏ\\p{N}_.\\-/:#]|\\d,)\\d[\\d,]*(?:\\.\\d+)?\\s?${KO_UNITS}(?:\\s?\\d[\\d,]*(?:\\.\\d+)?\\s?${KO_UNITS})*(?:\\s?\\d[\\d,]*)?`, 'gu');
const UNIT_AT_END = new RegExp(`${KO_UNITS}(?=\\s?$)`, 'u');
// The scale written after a number, and how many letters it takes: `3만`, `3만여`, `3백 원`, `5십`, `3조`, `3万`, `5K`,
// `3 K`, `3k원`; 조 only before 원 (`2조` of a shift, `12조` of a law are none). `3~4만`, `3,4만`: the scale of the range's other end. A unit of size (`5KB`) and `4K 영상`
// are none.
const ENDING = '(?=$|[^가-힣]|\\s?원|여|쯤|가량|정도|짜리|이상|이하|초과|미만|씩|[은는이가을를의에도와과로])';
const SCALES = [
  new RegExp(`^\\s?(${KO_UNITS})${ENDING}`, 'u'), new RegExp(`^\\s?([십백])${ENDING}`, 'u'), /^\s?(조)(?=\s?원)/u, /^([千万萬億])/u,
  /^\s?([kK])(?=\s?원)/u, /^\s?([kKM])(?![\p{L}\p{N}])(?!\s?(?:영상|해상도|화질|모니터|TV|UHD|카메라|촬영|디스플레이|스트리밍|케이블|선))/u,
];
// `3 thousand`, `8.7 million`: a scale the second reading works out (reading/values.mjs); here the figure is none
// that its digits alone stand for.
const WORD_SCALE = /^\s?(?:thousand|million|billion)\b/iu;
const RANGE_SCALE = new RegExp(`^\\s?[~∼–,-]\\s?\\d+(?:\\.\\d+)?\\s?(${KO_UNITS}|[십백])`, 'u');
function scaleAfter(after) {
  for (const re of SCALES) { const m = re.exec(after); if (m) return { word: m[1], length: m[0].length }; }
  const range = RANGE_SCALE.exec(after);
  return range ? { word: range[1], length: 0 } : null;
}
const APPROX = /(?:약|대략|거의|about|approximately|approx\.?|roughly|around|nearly|~|≈)\s*$/iu;

// An amount in Korean number words: `칠천 원`, `일만 이천 원`, `구십만원`, `오백만 원`, `십만 원`. Only before 원 (or
// `KRW`, `won`): `조사 건`, `구조 개선`, `이천 명`, `만일 원본` are no amount.
const HANGUL_DIGIT = { 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 };
const HANGUL_SMALL = { 십: 10, 백: 100, 천: 1000 }, HANGUL_BIG = { 만: 1e4, 억: 1e8 };
const HANGUL_NUMBER = /(?<![\p{N}가-힣])[일이삼사오육칠팔구십백천만억]+(?: [일이삼사오육칠팔구십백천만억]+)*(?=\s?원(?:$|[^가-힣]|[은는이가을를의에도과와만]|으로|짜리|씩|쯤|정도|가량)|\s?(?:KRW|won)\b)/gu;
// { value, grain } of such words, or null where they are no number: no 십·백·천·만·억 among them, or 만·억 first
// (`만일`).
function hangulNumber(words) {
  const letters = words.replace(/ /g, '');
  if (!/[십백천만억]/u.test(letters) || /^[만억]/u.test(letters)) return null;
  // `places`: the place of each word of the part before the next 만·억·조; `grain`, the smallest place written.
  let total = 0, section = 0, digit = null, small = Infinity, big = Infinity, places = [], grain = Infinity;
  for (const c of letters) {
    if (HANGUL_DIGIT[c]) { if (digit !== null) return null; digit = HANGUL_DIGIT[c]; continue; }
    if (HANGUL_SMALL[c]) {
      if (HANGUL_SMALL[c] >= small) return null;
      small = HANGUL_SMALL[c]; section += (digit ?? 1) * small; places.push(small); digit = null; continue;
    }
    if (HANGUL_BIG[c] >= big) return null;
    big = HANGUL_BIG[c];
    if (digit !== null) { section += digit; places.push(1); }
    total += (section || 1) * big;
    grain = Math.min(grain, ...(places.length ? places : [1]).map((p) => p * big));
    section = 0; digit = null; small = Infinity; places = [];
  }
  if (digit !== null) { section += digit; places.push(1); }
  grain = Math.min(grain, ...places);
  const value = total + section;
  return Number.isSafeInteger(value) && value > 0 ? { value, grain } : null;
}
// The number words of `rest`: each as { index, text, value, grain }, and `rest` with them blanked.
export function hangulNumbers(rest) {
  const found = [];
  for (const m of [...rest.matchAll(HANGUL_NUMBER)]) {
    // `이 칠천 원`: a word before the number words is no part of them.
    let index = m.index, words = m[0], read = hangulNumber(words);
    while (!read && words.includes(' ')) { const cut = words.indexOf(' ') + 1; index += cut; words = words.slice(cut); read = hangulNumber(words); }
    if (!read) continue;
    found.push({ index, text: words, ...read });
    rest = rest.slice(0, index) + ' '.repeat(words.length) + rest.slice(index + words.length);
  }
  return { rest, found };
}

// { quotes, stamps, numbers }: numbers carry `scaled` (the amount, where 천·만·억 follow or it is
// written across several of them), `counted` (a unit of count follows), `unit` (a unit of
// measure follows), `approx` (`약`, `about` stands before it) and `grain` (the smallest step it
// is written to: 10,000,000 for `32.1억`). `spans`: a figure in a code span with any unit or word beside it
// (`7,000 KRW`) is read as well, as a marked line's words are held to its markers.
export function lineValues(line, exif = false, spans = false) {
  let rest = sameDigits(String(line));
  const quotes = [], stamps = [], numbers = [];
  const blank = (m) => ' '.repeat(m.length);
  // A code span is a value when it is one: a number, a time, or words someone said or wrote. A
  // column name, an identifier, a path, a command or a query in backticks names a thing; it is
  // not a value the line reports.
  rest = rest.replace(/`([^`\n]*)`/g, (m, inner, at) => {
    const t = inner.trim();
    // `숫자 \`0\``, `the digit \`1\``: a character that is being spelled out, not an amount.
    if (/^\d$/.test(t) && /(?:숫자|글자|문자|digit|numeral|character|letter)\s*$/iu.test(rest.slice(Math.max(0, at - 12), at))) return blank(m);
    if (number(t) !== null || koNumber(t) !== null || /^[-+]?[\d,]+(?:\.\d+)?\s*(?:원|건|명|개|%)$/u.test(t)
      || /^[\d,]+(?:\.\d+)?\s*(?:천\s?원|만\s?원|억\s?원|bytes?|바이트|[kKmMgGtT]i?[bB]|ms|초|분|시간|hrs?|hours?|mins?|minutes?|secs?|seconds?|h)$/u.test(t)) return ` ${t} `.padEnd(m.length);
    const stamp = exif ? exifClock(t) : t;
    if (STAMP_SPAN.test(stamp)) return ` ${stamp} `.padEnd(m.length);
    const clock = CLOCK_WITH_ZONE_SPAN.exec(stamp);
    if (clock) return ` ${clock[1]} `.padEnd(m.length);
    if (/^\d{4}-\d\d-\d\d \d\d:\d\d(?::\d\d)? (?:미만|이상|이하|초과)$/u.test(t)) return ` ${t} `.padEnd(m.length);
    const quoted = /^"(.+)"$|^“(.+)”$/u.exec(t);
    if (quoted) quotes.push(quoted[1] ?? quoted[2]);
    else if (t.length >= 8 && spoken(t)) quotes.push(t);
    // `7,000 KRW`, `₩7,000`, `fee 7000`: a figure in a unit or with a word beside it is read as if it stood outside.
    else if (spans) { const figure = figureSpan(t); if (figure) return ` ${figure} `.padEnd(m.length); }
    return blank(m);
  });
  rest = rest.replace(QUOTED, (m, ...groups) => { quotes.push(groups.slice(0, 6).find((g) => g !== undefined)); return blank(m); });
  if (exif) rest = exifClock(rest);
  rest = rest.replace(STAMP, (m) => { stamps.push(m); return blank(m); });
  rest = rest.replace(SHORT_DAY, (m) => { stamps.push(m); return blank(m); }).replace(HOUR, (m) => { if (!koClock(m)) return m; stamps.push(m); return blank(m); });
  rest = rest.replace(/^\s*(?:[-*+]\s+)?(?:\d{1,3}[.)]\s+)?/, blank);
  const about = (at) => APPROX.test(rest.slice(Math.max(0, at - 14), at));
  const worded = hangulNumbers(rest);
  rest = worded.rest;
  for (const { index, text: words, value, grain } of worded.found) {
    const after = rest.slice(index + words.length);
    numbers.push({ text: words, index, value, scaled: value, scale: null, worded: true, counted: COUNT_UNIT.test(after), unit: UNIT_AFTER.exec(after)?.[1] ?? null, approx: about(index), grain });
  }
  for (const m of [...rest.matchAll(COMPOSED)]) {
    let found = m[0];
    // `1억 2천만` is not read here, and a count after the last unit is its own number (`3만 40건`).
    if (/^[억만천]/u.test(rest.slice(m.index + found.length))) continue;
    const tail = /[억만천](\s?\d[\d,]*)$/u.exec(found);
    if (tail && COUNT_UNIT.test(rest.slice(m.index + found.length))) found = found.slice(0, found.length - tail[1].length);
    const units = found.match(new RegExp(KO_UNITS, 'gu')).length, trailing = /[억만천]\s?\d[\d,]*$/u.test(found);
    if (units < 2 && !trailing) continue;
    const value = koNumber(found);
    if (value === null) continue;
    const after = rest.slice(m.index + found.length);
    numbers.push({ text: found, index: m.index, value, scaled: value, scale: null, counted: COUNT_UNIT.test(after), unit: UNIT_AFTER.exec(after)?.[1] ?? null,
      approx: about(m.index), grain: trailing ? 1 : Number(KO_UNIT[UNIT_AT_END.exec(found)[0]]) / 10 ** (/\.(\d+)\s?(?:[십백천]?[억만]|천)\s?$/u.exec(found)?.[1].length ?? 0) });
    rest = rest.slice(0, m.index) + blank(found) + rest.slice(m.index + found.length);
  }
  // `3-4만 원`: both ends of the range in the scale written after it.
  rest = rest.replace(/(?<![\d.,-])(\d+(?:\.\d+)?)(\s?[-–]\s?)(\d+(?:\.\d+)?)\s?(?=([십백천]?[만억조]|천))/gu, (all, a, dash, b, word, at) => {
    for (const [plain, index] of [[a, at], [b, at + a.length + dash.length]]) {
      const zeros = /^-?\d*?[1-9](0*)$/.exec(plain)?.[1].length ?? 0;
      numbers.push({ text: plain, index, value: Number(plain), scaled: inUnit(plain, word), scale: word, counted: false, unit: UNIT_AFTER.exec(rest.slice(at + all.length + word.length))?.[1] ?? null,
        approx: true, grain: Number(KO_UNIT[word]) * 10 ** zeros });
    }
    return blank(all);
  });
  for (const m of rest.matchAll(NUMBER)) {
    const after = rest.slice(m.index + m[0].length);
    const scale = scaleAfter(after);
    const plain = m[0].replace(/[,+]/g, ''), value = Number(plain);
    const fraction = /\.(\d+)$/.exec(plain)?.[1].length ?? 0;
    const word = scale?.word ?? null;
    const unit = scale ? Number(KO_UNIT[word] ?? KO_UNIT[word.toLowerCase()]) : 1;
    const zeros = /^-?\d*?[1-9](0*)$/.exec(plain)?.[1].length ?? 0;
    // `7천 건`: what follows the unit is what follows the amount.
    const beyond = scale ? after.slice(scale.length) : after;
    numbers.push({ text: m[0], index: m.index, value, scaled: scale ? inUnit(plain, KO_UNIT[word] ? word : word.toLowerCase()) : WORD_SCALE.test(after) ? NaN : null, scale: word, counted: COUNT_UNIT.test(beyond), unit: UNIT_AFTER.exec(after)?.[1] ?? (scale ? UNIT_AFTER.exec(beyond)?.[1] : null) ?? null,
      // `3만여 원`, `10만 원대` (100,000 to 199,999).
      approx: about(m.index) || Boolean(scale) && /^(?:여|\s?원?\s?대(?![가-힣]))/u.test(beyond), grain: fraction ? unit / 10 ** fraction : unit * 10 ** zeros });
  }
  numbers.sort((a, b) => a.index - b.index);
  return { quotes, stamps, numbers };
}
