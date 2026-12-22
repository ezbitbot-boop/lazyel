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

const KO_TIME = /(오전|오후)\s*(\d{1,2})(?::(\d{2})(?::(\d{2}))?|시\s*(\d{1,2})분?)/u;
const MONTHS = 'Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec';
// `Mon Mar  2 14:20:11 2026`, `Mar 18 21:10` (this year's, as `ls -l` prints it), `March 5, 2026`.
const EN_DATE = new RegExp(`(?:\\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,?\\s+)?\\b(${MONTHS})[a-z]*\\.?\\s+(\\d{1,2})(?!\\d|:)(?:,?\\s+(\\d{4})(?!\\d|:))?(?:,?\\s+(\\d{1,2}:\\d{2}(?::\\d{2})?)(?:\\s+(\\d{4})\\b)?)?`, 'i');
const EN_TIME = /\b(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP])\.?M\.?/i;
const KO_DATE = /(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/u;
const ISO_DATE = /(?<!\d)(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?!\d)/;

// EXIF writes a date with colons: `2026:10:14 09:12:33`.
const EXIF_DATE = /(?<!\d)(\d{4}):(\d{2}):(\d{2})(?=[ T]\d{2}:\d{2})/g;

// One spelling for dates and clock times: `YYYY-MM-DD`, `HH:MM[:SS]`, joined by a space.
// The cells of the rows a line cites are compared with each of its words: each is spelled once.
const CANON = new Map();
export function canon(value) {
  const key = String(value ?? '');
  let out = CANON.get(key);
  if (out === undefined) {
    out = spell(key);
    if (CANON.size >= 20000) CANON.clear();
    if (key.length <= 256) CANON.set(key, out);
  }
  return out;
}
function spell(value) {
  let t = text(value).replace(EXIF_DATE, '$1-$2-$3');
  t = t.replace(KO_DATE, (_, y, m, d) => `${y}-${pad(m)}-${pad(d)}`).replace(ISO_DATE, (_, y, m, d) => `${y}-${pad(m)}-${pad(d)}`);
  t = t.replace(KO_TIME, (_, half, h, m, s, min) => `${pad(half === '오전' ? Number(h) % 12 : (Number(h) % 12) + 12)}:${pad(m ?? min)}${s ? `:${s}` : ''}`);
  t = t.replace(EN_TIME, (_, h, m, s, half) => `${pad(half.toUpperCase() === 'A' ? Number(h) % 12 : (Number(h) % 12) + 12)}:${m}${s ? `:${s}` : ''}`);
  if (/[A-Z][a-z]{2}/.test(t)) {
    t = t.replace(EN_DATE, (_, mon, d, y, time, late) => `${y ?? late ? `${y ?? late}-` : ''}${pad(MONTHS.split('|').findIndex((m) => m.toLowerCase() === mon.toLowerCase()) + 1)}-${pad(d)}${time ? ` ${time.padStart(5, '0')}` : ''}`);
  }
  return t.replace(/(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/, '$1 $2');
}

// --- amounts in Korean units -----------------------------------------------------------------

const SMALL = { 십: 10n, 백: 100n, 천: 1000n }, LARGE = { 만: 10000n, 억: 100000000n, 조: 1000000000000n };
// Digits with the units that follow them: `8천만`, `9천6백만`, `1억 2,000만`, `57만 1,097`, `32.1억`.
export const KO_RUN = '\\d[\\d,]*(?:\\.\\d+)?\\s?[십백천만억조]+(?:\\s?\\d[\\d,]*(?:\\.\\d+)?\\s?[십백천만억조]+)*(?:\\s?\\d[\\d,]*)?';
const KO_WHOLE = new RegExp(`^${KO_RUN}$`, 'u');
const toNumber = (d) => { const by = 10n ** BigInt(d.scale); return d.digits % by === 0n ? Number(d.digits / by) : Number(d.digits) / Number(by); };

// The amount as a number, null for anything else. 십·백·천 add up before 만·억 multiplies them, in
// whole numbers: `32.1억` is 3,210,000,000.
export function koNumber(value) {
  const t = text(value).replace(/\s*원$/u, '');
  if (!KO_WHOLE.test(t)) return null;
  const times = (d, n) => ({ digits: d.digits * n, scale: d.scale }), one = { digits: 1n, scale: 0 };
  let total = [], section = [], open = null;
  for (const [part] of t.matchAll(/[\d,.]+|[십백천만억조]/gu)) {
    if (/\d/.test(part)) {
      open = decimal(part) ?? decimal(part.replace(/,/g, ''));
      if (open === null) return null;
    } else if (SMALL[part]) { section.push(times(open ?? one, SMALL[part])); open = null; } else {
      if (open) section.push(open);
      total.push(times(section.length ? sumDecimals(section) : one, LARGE[part]));
      section = []; open = null;
    }
  }
  if (open) section.push(open);
  return toNumber(sumDecimals([...total, ...section]));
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

// A value for ordering: numbers as numbers, ISO-like times as text, times that all carry their
// zone (`…Z`, `+09:00`) as instants; null when it is neither.
export function ordered(values) {
  const nums = values.map(number);
  if (nums.every((n) => n !== null)) return nums;
  const instants = values.map(zonedInstant);
  if (instants.every((t) => t !== null)) return instants;
  const times = values.map(canon);
  if (times.every((t) => /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}(?::\d{2})?)?$|^\d{2}:\d{2}(?::\d{2})?$/.test(t)) && new Set(times.map((t) => t.length)).size === 1) return times;
  return null;
}

// --- time zones ------------------------------------------------------------------------------

// A date and time written with its zone, as milliseconds since the epoch; null for any other.
const ZONED = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)\s*(Z|[+-]\d{2}:?\d{2})$/i;
export function zonedInstant(value) {
  const m = ZONED.exec(canon(value));
  if (!m) return null;
  const zone = m[3].toUpperCase() === 'Z' ? 'Z' : m[3].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
  const ms = Date.parse(`${m[1]}T${m[2]}${zone}`);
  return Number.isNaN(ms) ? null : ms;
}
// The zone a report names beside a time: `KST`, `한국 시간`, `UTC`, `Z`, `+09:00`. An IANA name or
// an offset that Intl reads; null for a word that names no zone known here.
const ABBREVIATED = { EST: '-05:00', EDT: '-04:00', CST: '-06:00', CDT: '-05:00', MST: '-07:00', MDT: '-06:00', PST: '-08:00', PDT: '-07:00', CET: '+01:00', CEST: '+02:00', BST: '+01:00', IST: '+05:30', SGT: '+08:00', HKT: '+08:00' };
export function zoneOf(label) {
  const l = text(label).replace(/\s+/g, '');
  if (/^(?:KST|(?:한국(?:표준)?|서울|우리)시(?:간|각)?|Asia\/Seoul)$/i.test(l)) return 'Asia/Seoul';
  if (/^(?:UTC|GMT|Z|협정세계시|세계표준시|Etc\/UTC|UTC[+-]0{1,2}(?::?00)?)$/i.test(l)) return 'UTC';
  if (/^(?:JST|일본(?:표준)?시(?:간|각)?|Asia\/Tokyo)$/i.test(l)) return 'Asia/Tokyo';
  if (ABBREVIATED[l.toUpperCase()]) return ABBREVIATED[l.toUpperCase()];
  const offset = /^(?:UTC|GMT)?([+-])(\d{1,2})(?::?(\d{2}))?$/i.exec(l);
  if (offset) return `${offset[1]}${offset[2].padStart(2, '0')}:${offset[3] ?? '00'}`;
  return /^[A-Za-z]+\/[A-Za-z_]+$/.test(l) ? l : null;
}
// `YYYY-MM-DD HH:MM:SS` of an instant on the clocks of `zone`; null where the zone is unknown.
const CLOCKS = new Map();
export function wallClock(ms, zone) {
  try {
    if (!CLOCKS.has(zone)) CLOCKS.set(zone, new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }));
    const parts = Object.fromEntries(CLOCKS.get(zone)
      .formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
  } catch { return null; }
}

// --- the visible values of a report line -----------------------------------------------------

const QUOTED = /"([^"\n]{2,})"|“([^”\n]{2,})”|「([^」\n]{2,})」|『([^』\n]{2,})』|(?<![\p{L}\p{N}])'([^'\n]{2,})'(?![A-Za-z0-9])|‘([^’\n]{2,})’/gu;
export const STAMP = /(?:Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}(?:,?\s+\d{1,2}:\d{2}(?::\d{2})?)?|\d{4}:\d{2}:\d{2} \d{2}:\d{2}(?::\d{2})?|\d{4}[-./]\d{1,2}[-./]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?|\d{4}년\s*\d{1,2}월\s*\d{1,2}일(?:\s*(?:오전|오후)\s*\d{1,2}(?::\d{2}|시\s*\d{1,2}분))?|(?:오전|오후)\s*\d{1,2}(?::\d{2}|시\s*\d{1,2}분)|\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]\.?M\.?)?/giu;
export const COUNT_UNIT = /^\s?(?:건|개|명|회|곳|줄|행|통|번|messages?|rows?|items?|lines?|entries|records?|files?|times|hits?|matches)(?![\p{L}])/iu;
const UNIT_AFTER = /^\s?\(?\s?(천\s?원|만\s?원|억\s?원|원|달러|불(?=이|을|은|로|[^가-힣]|$)|엔|유로|위안|파운드|마일|miles?|won\b|dollars?|KRW|USD|EUR|JPY|GBP|CNY|%p|%|퍼센트포인트|퍼센트|bytes?|바이트|[kKmMgGtT]i?[bB](?!ps)|[kKmMgGtT]?bps|밀리초|ms|초|분(?!기|의|류)|시간|일(?=간|이|동안|만에|로|은|을|[^가-힣]|$)|개월|주(?=[\s.,)]|$|간|일)|mg|kg|g(?![A-Za-z])|톤|킬로그램|그램|밀리그램|km|cm|mm|m(?![A-Za-z²2])|킬로미터|센티미터|미터|[℃℉]|°[CF]|kWh|MWh|Wh|kW|MW|rpm|[kMG]?Hz)(?![A-Za-z])/u;
const UNIT_KEYS = [
  [/^(?:원|krw|₩|won)$/, 'krw'], [/^천원$/, 'krw-thousand'], [/^만원$/, 'krw-ten-thousand'], [/^억원$/, 'krw-hundred-million'],
  [/^(?:달러|불|usd|\$|dollars?)$/, 'usd'], [/^(?:엔|jpy|¥)$/, 'jpy'], [/^(?:유로|eur|€)$/, 'eur'], [/^(?:위안|cny)$/, 'cny'], [/^(?:파운드|gbp|£)$/, 'gbp'],
  [/^(?:%|퍼센트|percent|pct)$/, 'percent'], [/^(?:b|bytes?|바이트)$/, 'b'],
  // 1 kB is 1000 bytes and 1 KiB is 1024: two units, not two spellings of one.
  [/^kb$/, 'kb'], [/^mb$/, 'mb'], [/^gb$/, 'gb'], [/^tb$/, 'tb'], [/^kib$/, 'kib'], [/^mib$/, 'mib'], [/^gib$/, 'gib'], [/^tib$/, 'tib'],
  [/^(?:%p|퍼센트포인트)$/, 'percent-point'], [/^(?:kbps|mbps|gbps|tbps|bps)$/, null], [/^개월$/, 'month'], [/^주$/, 'week'], [/^(?:℃|°c)$/, 'celsius'], [/^(?:℉|°f)$/, 'fahrenheit'],
  [/^(?:mg|밀리그램)$/, 'mg'], [/^(?:g|그램)$/, 'g'], [/^(?:kg|킬로그램)$/, 'kg'], [/^(?:t|톤)$/, 't'], [/^(?:mm)$/, 'mm'], [/^(?:cm|센티미터)$/, 'cm'], [/^(?:m|미터)$/, 'm'], [/^(?:km|킬로미터)$/, 'km'],
  [/^(?:kwh|mwh|wh|kw|mw|rpm|hz|khz|mhz|ghz)$/, null],
  [/^(?:ms|밀리초)$/, 'ms'], [/^(?:s|secs?|seconds?|초)$/, 's'], [/^(?:mins?|minutes?|분)$/, 'min'], [/^(?:h|hrs?|hours?|시간)$/, 'h'], [/^(?:d|days?|일)$/, 'd'], [/^(?:마일|miles?)$/, 'mile'],
];
// One name for a unit however it is spelled; null for a word that is no unit known here.
export function unitKey(unit) {
  const u = text(unit).replace(/\s+/g, '').toLowerCase();
  const hit = UNIT_KEYS.find(([re]) => re.test(u));
  return hit ? hit[1] ?? u : null;
}

// Words in a code span that read as something said: several words, and either not plain ASCII
// or free of what a command, a path or a query is written with.
function spoken(span) {
  if (/^\[(?:source|fact|verdict)/.test(span) || !/\s/.test(span)) return false;
  if (/[^\x00-\x7f]/.test(span)) return !/^[\w./-]+\s+-{1,2}\w|[|<>=;$(){}]|\s[−×÷+]\s|^\s*(?:SELECT|WITH|WHERE|FROM|PRAGMA)\b/.test(span);
  // `INTEGER PRIMARY KEY`, `route_key REFERENCES routes`: a schema, not something said.
  return span.split(/\s+/).length >= 3 && /[a-z]/.test(span) && !/_/.test(span) && /^[\w\s.,'’!?:%-]+$/.test(span) && !/(?:^|\s)-{1,2}\w|^\s*(?:SELECT|WITH|WHERE|FROM|PRAGMA)\b/.test(span);
}

// What may follow 천·만·억 as their amount's unit or ending. `2 만기`, `3천안` hold no amount.
const AFTER_SCALE = /^(?:$|[^\p{L}]|\s?(?:원|건|개|명|회|주|점|줄|행|통|번|곳|장|권|대|달러|엔|유로|위안|바이트)|여(?!년)|쯤|가량|정도|짜리|이상|이하|초과|미만|씩|으로|이|가|을|를|은|는|의|에|과|와|도|까지|부터|보다|인)/u;
const AMOUNT = new RegExp(`(?<![\\p{L}\\p{N}_.\\-/:#])(?:[-+−△▲]\\s?)?(?:[₩$€£¥]\\s?)?(?:${KO_RUN}|(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?)(?![\\p{N}_]|[-/:.]\\d|\\.\\w)`, 'gu');
const EN_SCALE = /^\s?(thousand|million|billion|trillion)\b|^([kKMB])(?![A-Za-z])/;
const EN_UNIT = { thousand: 3, million: 6, billion: 9, trillion: 12, k: 3, m: 6, b: 9 };
const SIGN = { '₩': 'KRW', $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY' };
const BEFORE_ABOUT = /(?:약|대략|거의|about|approximately|approx\.?|roughly|around|nearly|almost|(?<!\d\s?)~|≈)\s*$/iu;
const AFTER_ABOUT = /^\s?(?:정도|가량|안팎|내외|쯤|남짓|여(?![\p{L}]*년)|대(?=[\s,.()]|의|로|에|다|이|$)|or so\b)/u;
const UNDER = /^[^\d,.]{0,8}(?:못\s?미|육박|가까|가깝)/u;

// { quotes, stamps, numbers }. A number carries `text`, where it stands (`index` to `end`), `value` (its
// digits), `scaled` (the amount, where 천·만·억 or a currency's sign or scale applies, else null),
// `counted` (a unit of count follows), `unit` (a unit of measure follows), `approx` (`약`, `정도`, `여`),
// `under` (`…에 못 미치는`) and `grain` (the step it is written to: 10,000,000 for `32.1억`).
// `prefer(amount)`: whether `1만 2,400건` is that one amount rather than `1만` and `2,400건`.
export function lineValues(line, prefer = () => false) {
  let rest = String(line);
  const quotes = [], stamps = [], numbers = [];
  const blank = (m) => ' '.repeat(m.length);
  // A code span is a value when it is one: a number, a time, or words someone said or wrote. A
  // column name, an identifier, a path, a command or a query in backticks names a thing; it is
  // not a value the line reports.
  rest = rest.replace(/`([^`\n]*)`/g, (m, inner, at) => {
    // Words said may stand in quotes inside the span as well.
    const t = inner.trim().replace(/^("|“)([^"“”]*)("|”)$/u, '$2');
    // `숫자 \`0\``, `the digit \`1\``: a character that is being spelled out, not an amount.
    if (/^\d$/.test(t) && /(?:숫자|글자|문자|digit|numeral|character|letter)\s*$/iu.test(rest.slice(Math.max(0, at - 12), at))) return blank(m);
    // `1,234`, `402,529원`, `12건`: with the unit it is written with.
    const unit = t.replace(/^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/, '');
    if (number(t) !== null || koNumber(t) !== null || unit !== t && [COUNT_UNIT, UNIT_AFTER].some((re) => re.exec(unit)?.[0] === unit)) return ` ${t} `.padEnd(m.length);
    if (new RegExp(`^(?:${STAMP.source})$`, 'iu').test(t)) return ` ${t} `.padEnd(m.length);
    // A calculation, and a time with a word or two after it (`2034-03-08 00:00:00 미만`), are read as
    // they would be outside the span.
    if (/\d/.test(t) && /\s[-−+×÷*/=]\s/.test(t) && /^[\d\s.,()+\-−×÷*/=원건개명%]+$/u.test(t) || new RegExp(`^(?:${STAMP.source})\\s[^\\d\\s]{1,6}$`, 'iu').test(t)) return ` ${t} `.padEnd(m.length);
    if (t.length >= 8 && spoken(t)) quotes.push(t);
    return blank(m);
  });
  rest = rest.replace(QUOTED, (m, ...groups) => { quotes.push(groups.slice(0, 6).find((g) => g !== undefined)); return blank(m); });
  rest = rest.replace(STAMP, (m) => { stamps.push(m); return blank(m); });
  rest = rest.replace(/^\s*(?:[-*+]\s+)?(?:\d{1,3}[.)]\s+)?/, blank);
  // `9/311`: two numbers. `3/15` may be a day and is left alone.
  rest = rest.replace(/(?<![\d/.\-])(\d{1,7})\/(\d{1,7})(?![\d/])/g, (m, a, b) => (Number(a) <= 12 && Number(b) <= 31 && !prefer(Number(a)) && !prefer(Number(b)) ? m : `${a} ${b}`));
  const push = (index, written) => {
    const lead = /^[-+−△▲]?\s?[₩$€£¥]?\s?/u.exec(written)[0], sign = /[-−△▲]/u.test(lead) ? '-' : '', currency = SIGN[/[₩$€£¥]/u.exec(lead)?.[0]] ?? null;
    let body = written.slice(lead.length), units = /[십백천만억조]/u.test(body);
    let after = rest.slice(index + written.length);
    if (units) {
      // A number right after the last unit with a count of its own (`3만 40건`) is another number.
      const tail = /[십백천만억조](\s?\d[\d,]*)$/u.exec(body)?.[1];
      if (tail && COUNT_UNIT.test(after) && !prefer(koNumber(body))) { body = body.slice(0, -tail.length); after = tail + after; }
      // Units that belong to the next word: `2 만기`, `3 천안`.
      if (/[십백천만억조]$/u.test(body) && !AFTER_SCALE.test(after)) {
        const bare = /^[\d,]+(?:\.\d+)?/.exec(body)[0];
        after = body.slice(bare.length) + after;
        body = bare; units = false;
      }
    }
    const amount = units ? koNumber(body) : null;
    if (units && amount === null) return written.length;
    const digits = /^[\d,]+(?:\.\d+)?/.exec(body)[0].replace(/,/g, ''), fraction = /\.(\d+)/.exec(body)?.[1].length ?? 0;
    const zeros = /[1-9](0*)$/.exec(digits)?.[1].length ?? 0;
    const word = !units && EN_SCALE.exec(after), power = word && (word[1] || currency || /k/i.test(word[2])) ? EN_UNIT[(word[1] ?? word[2]).toLowerCase()] : 0;
    if (power) after = after.slice(word[0].length);
    const last = units ? /(\d[\d,]*)?(?:\.\d+)?\s?([십백천만억조]+)$/u.exec(body) : null;
    const step = units ? (last ? Number(koNumber(`1${last[2]}`)) * (fraction ? 1 : 10 ** (/[1-9](0*)$/.exec((last[1] ?? '').replace(/,/g, ''))?.[1].length ?? 0)) : 1) : 10 ** power * (fraction ? 1 : 10 ** zeros);
    const code = /(?:^|[^A-Za-z])(KRW|USD|EUR|JPY|CNY|GBP)\s?$/u.exec(rest.slice(Math.max(0, index - 5), index))?.[1];
    const unit = UNIT_AFTER.exec(after)?.[1] ?? currency ?? code, beyond = after.slice(UNIT_AFTER.exec(after)?.[0].length ?? COUNT_UNIT.exec(after)?.[0].length ?? 0);
    numbers.push({ text: `${sign}${body}`, index, end: index + lead.length + body.length, value: Number(sign + digits),
      scaled: units ? (sign ? -amount : amount) : power ? Number(sign + digits) * 10 ** power : null,
      counted: COUNT_UNIT.test(after.replace(/^여\s?/u, '')), unit, approx: Boolean(power && fraction) || BEFORE_ABOUT.test(rest.slice(Math.max(0, index - 16), index)) || AFTER_ABOUT.test(after) || AFTER_ABOUT.test(beyond),
      under: UNDER.test(beyond) || /거의\s*$/u.test(rest.slice(Math.max(0, index - 4), index)), grain: step / 10 ** fraction });
    return lead.length + body.length;
  };
  for (AMOUNT.lastIndex = 0; ;) {
    const m = AMOUNT.exec(rest);
    if (!m) break;
    AMOUNT.lastIndex = m.index + Math.max(1, push(m.index, m[0]));
  }
  numbers.sort((a, b) => a.index - b.index);
  return { quotes, stamps, numbers };
}
