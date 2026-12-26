// Numeric views only. Keep original strings for literal and path comparisons.
const two = n => String(n).padStart(2, '0');
const date = (_, y, m, d) => `${y ? y + '-' : ''}${two(m)}-${two(d)}`;
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const namedDate = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d\d?)(?:st|nd|rd|th)?,?\s+(\d{4})\b/gi;

// A recent ls entry has a month and day but no year.
export function listingTime(text) {
  const m = /^(?:([a-z]{3})\s+(\d\d?)|(\d\d?)월\s+(\d\d?)|(\d{4}-\d\d-\d\d))\s+(\d\d?):(\d\d)/i.exec(text);
  if (!m) return;
  const month = m[1] ? months.indexOf(m[1].toLowerCase()) + 1 : m[3];
  if (m[5] || month) return `${m[5] ?? date('', '', month, m[2] ?? m[4])} ${two(m[6])}:${m[7]}`;
}

export function calendar(text) {
  return text.replace(/(?<!\d)(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일/g, date)
    .replace(namedDate, (s, m, d, y) => date(s, y, months.indexOf(m.slice(0, 3).toLowerCase()) + 1, d))
    // Month-first chat exports use a 1970–2069 window for short years.
    .replace(/(?<![\d/])(1[0-2]|0?[1-9])\/(3[01]|[12]\d|0?[1-9])\/(\d{4}|\d{2})(?![\d/])/g,
      (s, m, d, y) => date(s, y.length === 4 ? y : (+y < 70 ? '20' : '19') + y, m, d))
    .replace(/(?<!\d)(\d{4})[./-]\s?(\d\d?)[./-]\s?(\d\d?)(?!\d)/g, date)
    .replace(/\b(\d\d?:\d\d(?::\d\d)?)\s*([AP])(?:M\b|\.M\b\.?)/gi, '$2M $1')
    .replace(/(?<!\d)(?:(오전|오후|새벽|아침|낮|저녁|밤|AM\b|PM\b)[ \t]*)?(\d\d?)(?::(\d\d)(?::(\d\d))?|시(?!간)(?:\s*(\d\d?)분(?:\s*(\d\d?)초)?|\s*(반)(?=$|[^가-힣]|[에쯤경까부이은을과]))?)(?!\d)/gi,
      (all, meridian, hh, mm, ss, given, seconds, half) => {
        const minutes = half ? 30 : given;
        if (!meridian && !minutes) return all;
        let h = Number(hh);
        if (meridian) {
          const day = !/오전|오후|[ap]m/i.test(meridian);
          if (!day && (!h || h > 12)) return all;
          // `밤 1시` and `밤 12시` are of the night, `낮 11시` of the morning, and `밤 23:30` says its hour already.
          if (h <= 12 && !(day && !h)) h = h % 12 + (/오후|pm|저녁/i.test(meridian) || (meridian === '밤' && h > 5 && h < 12) || (meridian === '낮' && (h < 10 || h === 12)) ? 12 : 0);
        }
        const s = ss ?? seconds;
        return `${two(h)}:${two(mm ?? minutes ?? 0)}${s ? ':' + two(s) : ''}`;
      });
}

// Only a whole date divider supplies the missing day of subsequent
// bracketed chat rows. Dates in the export preamble or body do not.
export function chatDay(line) {
  if (line.length > 160 || !/^\s*-{3,}/.test(line)) return;
  return /^\s*-{3,}\s*(\d{4}-\d\d-\d\d)(?:\s+[월화수목금토일]요일)?\s*-{3,}\s*$/.exec(calendar(line))?.[1];
}

// Compare only components present in both displays. Never supply a
// missing year, seconds, timezone or host-local offset from the clock.
export function wallClockClaim(observed, text) {
  if (!observed || /\b(?:UTC|GMT|KST|PST|EST)\b|시간대|한국\s*시간/i.test(text)) return;
  const pattern = /(?<![\d:-])(?:(?:(\d{4})-)?(\d\d-\d\d)[ T])?(\d\d?):(\d\d)(?::(\d\d))?(?![\d:]|[.]\d|Z|[+-]\d\d)/g;
  const evidence = pattern.exec(observed);
  if (!evidence || evidence[0] !== observed) return;
  pattern.lastIndex = 0;
  const claim = pattern.exec(text);
  if (!claim || pattern.test(text)) return;
  let equal = true;
  for (let k = 1; k < claim.length; k++) {
    if (claim[k] === undefined) continue;
    if (evidence[k] === undefined) return;
    if (k === 3 ? Number(claim[k]) !== Number(evidence[k]) : claim[k] !== evidence[k]) equal = false;
  }
  return { span: claim[0], equal };
}

const native = new Map();
for (const [t, ten] of ['', '열', '스물', '서른', '마흔', '쉰', '예순', '일흔', '여든', '아흔'].entries()) {
  for (const [u, one] of ['', '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉'].entries()) {
    if (t || u) native.set(ten + one, t * 10 + u);
  }
}
native.set('스무', 20);
const units = { 십: 10, 백: 100, 천: 1000, 만: 10000, 억: 100000000 };
function korean(s) {
  if (native.has(s)) return native.get(s);
  let sum = 0, group = 0, last = 10000, scale = Infinity, digit;
  for (const c of s) {
    const n = '영일이삼사오육칠팔구'.indexOf(c);
    if (n >= 0) {
      if (digit !== undefined) return;
      digit = n;
      continue;
    }
    const unit = units[c];
    if (!unit) return;
    if (unit >= 10000) {
      if (unit >= scale) return;
      sum += ((group + (digit ?? 0)) || 1) * unit;
      group = 0;
      scale = unit;
      last = 10000;
    } else {
      if (unit >= last) return;
      group += (digit ?? 1) * unit;
      last = unit;
    }
    digit = undefined;
  }
  return sum + group + (digit ?? 0);
}

export function numericText(text) {
  return calendar(text)
    .replace(/(?<![가-힣\d])([영일이삼사오육칠팔구십백천만억한두세네다섯여열덟아홉스물무서른마흔쉰예순일곱든]{1,18}(?: [영일이삼사오육칠팔구십백천만억]{1,12})?)\s*(건|개(?!월)|명|회|원|줄|행|차례)(?!물|인|발|자|념|선|격|단)/g,
      (all, words, unit) => {
        // `이 건은`: this one. Two of them are `2건` or `두 건`.
        if (words === '이') return all;
        if (words.length === 1 && !native.has(words) && !/\s/.test(all)) return all;
        const value = korean(words.replace(' ', ''));
        return value === undefined ? all : `${value}${unit}`;
      })
    .replace(/(\d)\s*(?:개(?!월|인|발|념|선)|행|rows?\b|items?\b|records?\b)/gi, '$1건')
    .replace(/(\d)\s*(?:people|persons?|users?)\b/gi, '$1명');
}
