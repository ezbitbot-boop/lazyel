// Numeric views only. Keep original strings for literal and path comparisons.
const two = n => String(n).padStart(2, '0');
const date = (_, y, m, d) => `${y ? y + '-' : ''}${two(m)}-${two(d)}`;

export function calendar(text) {
  return text.replace(/(?<!\d)(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일/g, date)
    .replace(/(?<!\d)(\d{4})[./-]\s?(\d\d?)[./-]\s?(\d\d?)(?!\d)/g, date)
    .replace(/(?<!\d)(?:(오전|오후|AM\b|PM\b)[ \t]*)?(\d\d?)(?::(\d\d)(?::(\d\d))?|시(?!간)(?:\s*(\d\d?)분(?:\s*(\d\d?)초)?)?)(?!\d)/gi,
      (all, meridian, hh, mm, ss, minutes, seconds) => {
        if (!meridian && !minutes) return all;
        let h = Number(hh);
        if (meridian) {
          if (!h || h > 12) return all;
          h = h % 12 + (/오후|pm/i.test(meridian) ? 12 : 0);
        }
        const s = ss ?? seconds;
        return `${two(h)}:${two(mm ?? minutes ?? 0)}${s ? ':' + two(s) : ''}`;
      });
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
        if (words.length === 1 && !native.has(words) && !/\s/.test(all)) return all;
        const value = korean(words.replace(' ', ''));
        return value === undefined ? all : `${value}${unit}`;
      })
    .replace(/(\d)\s*(?:개(?!월|인|발|념|선)|행|rows?\b|items?\b|records?\b)/gi, '$1건')
    .replace(/(\d)\s*(?:people|persons?|users?)\b/gi, '$1명');
}
