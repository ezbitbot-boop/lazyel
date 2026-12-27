// The days and times a report line writes, and whether they are the ones its markers stand on
// (docs/evidence-markers.md §4.4-4.5).

import { MONTHS, STAMP, canon, monthOf, same, text, wallClock, zonedInstant, zoneOf } from './values.mjs';

const SEOUL = '한국\\s*(?:표준)?\\s*시(?:간|각)?|서울\\s*시(?:간|각)|우리\\s*시(?:간|각)|(?:in\\s+)?(?:Seoul|Korea)(?:\\s+time)?(?![A-Za-z])', TOKYO = '일본\\s*(?:표준)?\\s*시(?:간|각)?';
const UTC = '협정\\s*세계시|세계\\s*표준시', LETTERS = 'KST|JST|[ECMP][SD]T|CES?T|BST|IST|SGT|HKT';
// The zone a line names right after a time (`09:00 KST`, `…Z`, `(UTC+9)`, `한국 시간`) or just before
// it (`한국 시간 18:15`, `UTC 2026-05-10 15:30`, `한국 시간으로 같은 날 18:15`).
const NAMED = `(?:${LETTERS})(?![A-Za-z])|(?:UTC|GMT)(?:\\s*[+-]\\s*\\d{1,2}(?::?\\d{2})?)?(?![A-Za-z])|${SEOUL}|${TOKYO}|${UTC}`;
const ZONE_AFTER = new RegExp(`^[\`*]*\\s*(?:\\(\\s*(${NAMED}|[+-]\\d{2}:?\\d{2})\\s*\\)|(Z(?![A-Za-z])|${NAMED}|[+-]\\d{2}:?\\d{2}(?!\\d))|,\\s*(${NAMED})(?=\\s*(?:기준|$|[)\\].]))(?!\\s*(?:기준\\s*)?\\d))`, 'u');
const ZONE_BEFORE = new RegExp(`(${NAMED})\\s*(?:으로는|으로|로는|로|기준(?:으로)?|상)?\\s*[,(]?\\s*(?:같은\\s*날|당일|다음\\s*날|이튿날|전날)?\\s*[\`*]*$`, 'u');
const ZONE_WORD = new RegExp(`(?<![A-Za-z])(?:${NAMED})`, 'gu');
const zoneNamed = (label) => zoneOf(label.replace(/\s+/g, ''));
function zoneNear(line, at, length) {
  const after = ZONE_AFTER.exec(line.slice(at + length, at + length + 24));
  const label = after ? after[1] ?? after[2] ?? after[3] : ZONE_BEFORE.exec(line.slice(Math.max(0, at - 28), at))?.[1];
  return label ? zoneNamed(label) : null;
}

// Whether a time as a line writes it (a date and time, a date, or a time of day) is the wall
// clock `wall` (`YYYY-MM-DD HH:MM:SS`), to the precision it is written with.
function stampFits(wall, stamp) {
  if (!wall) return false;
  const s = canon(stamp);
  if (/^\d{4}-\d{2}-\d{2} \d/.test(s)) return same(wall, s);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return wall.slice(0, 10) === s;
  if (/^\d{2}-\d{2}(?: \d|$)/.test(s)) return same(wall.slice(5), s) || wall.slice(5, 10) === s;
  if (/^\d{1,2}:\d{2}/.test(s)) return same(wall.slice(11), s.replace(/^(\d):/, '0$1:'));
  return false;
}

// Text that writes the time `stamp` in one of the usual spellings.
function stampPattern(stamp) {
  const [, year, md, time] = /^(?:(\d{4})-)?(\d{2}-\d{2})?\s?(\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(canon(stamp)) ?? [];
  if (!md && !time) return /(?!)/;
  const [m, d] = md?.split('-') ?? [], [h, min, s] = time?.split(':') ?? [];
  const date = md && `(?:${year ? `${year}[-./:]` : '(?<!\\d)(?:\\d{4}[-./:])?'}${m}[-./:]${d}(?!\\d)|${year ? `${year}년\\s*` : '(?<!\\d)'}0?${Number(m)}월\\s*0?${Number(d)}일)`;
  const clock = time && `(?:${h.padStart(2, '0')}:${min}(?!\\d)${s ? `(?::${s}(?!\\d)${s === '00' ? '|(?!:\\d)' : ''})` : ''}|${Number(h) < 12 ? '오전' : '오후'}\\s*${Number(h) % 12 || 12}(?::|시\\s*)${min}(?!\\d))`;
  return new RegExp([date, clock].filter(Boolean).join('[T\\s]*'), 'u');
}

const HAS_DAY = /^\d{4}-\d{2}-\d{2}(?:[ T]|$)|^\d{2}-\d{2}(?: \d|$)/, TIME_ONLY = /^\d{2}:\d{2}(?::\d{2})?$/;
export const isTime = (cell) => HAS_DAY.test(canon(cell)) || TIME_ONLY.test(canon(cell)) || zonedInstant(cell) !== null;
const dayOf = (c) => /^(?:\d{4}-)?(\d{2}-\d{2})/.exec(c)?.[1] ?? null;
const WEEKDAY = /(\d{4}-\d{2}-\d{2}|\d{4}년\s*\d{1,2}월\s*\d{1,2}일)[`*]*\s*(?:\(\s*([일월화수목금토])(?:요일)?\s*\)|([일월화수목금토])요일)/gu;
// `2034-03-08 00:00:00 미만`, `… ~ …`, `3월 16일부터 31일까지`: a limit or a period.
const BOUND_AFTER = /^[`*]*\s*(?:KST|UTC|\([^)]{1,8}\))?\s*(?:미만|이상|이하|초과|이전|이후|전(?![가-힣])|까지|부터|[~∼–-]\s*[`\d])/u, BOUND_BEFORE = /[~∼–]\s*[`*]*$/u;
// '' for a day the calendar does not have (`2034-13-07`).
const before = (day, step) => { const ms = Date.parse(`${day}T00:00:00Z`); return Number.isNaN(ms) ? '' : new Date(ms + step * 86400000).toISOString().slice(0, 10); };

// Reads the days and times out of `shown` (the line). `held`: the markers' values and the cells of
// the rows they chose; `loose`: cells of the rows they counted; `limits`: the times their conditions
// compare with; `instants`: times known with their zone; `zones`: clocks the markers convert to.
// Returns { bad, rest, spans }: `bad` where a time is another than the evidence's, `rest` the line
// without its times, `told`: the times it gives.
export function timesOf(shown, { held, values, rows, loose, limits, instants, clocks, shownTo }) {
  for (const m of shown.matchAll(WEEKDAY)) {
    if ('일월화수목금토'[new Date(`${canon(m[1])}T00:00:00Z`).getUTCDay()] !== (m[2] ?? m[3])) return { bad: true };
  }
  // `15:30:00Z(KST)`: one time under two zones.
  for (const m of shown.matchAll(new RegExp(`:\\d{2}(?:\\.\\d+)?(Z|[+-]\\d{2}:\\d{2})\\s*\\(\\s*(${NAMED})\\s*\\)`, 'gu'))) if (Date.parse(`2026-01-01T00:00:00${m[1]}`) !== zonedInstant(`2026-01-01 00:00:00${{ 'Asia/Seoul': '+09:00', 'Asia/Tokyo': '+09:00', UTC: 'Z' }[zoneNamed(m[2])] ?? zoneNamed(m[2])}`)) return { bad: true };
  let open = false, apartOnly = false;
  const tokens = [], dayHeld = held.some((v) => HAS_DAY.test(canon(v)) || zonedInstant(v) !== null);
  const take = (re, stampOf = (m) => m[0].replace(/(?<=:\d{2})\.\d+/, ''), kind = 'time') => { shown = shown.replace(re, (...args) => { const m = args.slice(0, -2), at = args.at(-2); const s = stampOf(m, at); if (!s) return m[0]; tokens.push({ s, index: at, end: at + m[0].length, kind: typeof kind === 'function' ? kind(m) : kind }); return ' '.repeat(m[0].length); }); };
  const line = shown;
  // `09:41+09:00`, `+09:00`: an offset is no time of its own.
  let strange = false;
  shown = shown.replace(/(?<![\p{L}\d])[+-]\d{2}:\d{2}(?!\d)|(?<=\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s?)[+-]\d{2}:\d{2}(?!\d)/gu, (m) => {
    strange ||= ![...held, ...loose].some((v) => text(v).includes(m)) && !zoneNamed(m).startsWith('Asia') && !clocks.has(m) && !shownTo.seenWord(m);
    return ' '.repeat(m.length);
  });
  const two = (v) => String(v).padStart(2, '0');
  // A day without its year: `3월 9일 09:14`, `3/9 09:14`, `03-09`.
  const clock = '(?:\\s*(?:(오전|오후)\\s*)?(\\d{1,2})(?::(\\d{2}(?::\\d{2})?)(?!\\d)|시\\s*(\\d{1,2})분))?';
  const withClock = (m, d, half, h, min) => (Number(m) > 12 || Number(d) > 31 ? null : `${two(m)}-${two(d)}${h ? ` ${two(half === '오후' && Number(h) < 12 ? Number(h) + 12 : half === '오전' && Number(h) === 12 ? 0 : h)}:${two(min)}` : ''}`);
  take(new RegExp(`(?<!년\\s{0,3})(?<![\\d.\\-/])(\\d{1,2})월\\s*(\\d{1,2})일${clock}`, 'gu'), (m) => withClock(m[1], m[2], m[3], m[4], m[5] ?? m[6]));
  take(/(?<![\d./-])(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})(?!\d)/g, (m) => withClock(m[1], m[2], '', m[3], m[4]));
  // `March 9th, 2026 at 7:02 PM`, `Mar 2`, `2 March 2026`.
  const MONTH = `(${MONTHS})(?![a-z])\\.?`, EN_CLOCK = '(?:,?\\s+(?:at\\s+)?(\\d{1,2}):(\\d{2})(?::\\d{2})?(?:\\s*([AP])\\.?M\\.?)?)?';
  const english = (mon, d, y, h, min, half) => { const day = withClock(monthOf(mon), d, half === 'P' ? '오후' : half === 'A' ? '오전' : '', h, min); return day && `${y ? `${y}-` : ''}${day}`; };
  take(new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?${EN_CLOCK}(?!\\d)`, 'gu'), (m) => english(m[1], m[2], m[3], m[4], m[5], m[6]));
  take(new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?:,?\\s+(\\d{4}))?${EN_CLOCK}(?!\\d)`, 'gu'), (m) => english(m[2], m[1], m[3], m[4], m[5], m[6]));
  take(new RegExp(STAMP.source, 'giu'));
  take(/(?<![\p{L}\d./_-])(0[1-9]|1[0-2])-([0-2]\d|3[01])(?![A-Za-z\d/_-])/gu, (m) => `${m[1]}-${m[2]}`);
  if (dayHeld) {
    take(/(?<![\d./-])(\d{2})\.\s?(\d{1,2})\.\s?(\d{1,2})(?![\d/-]|\.\d)/g, (m) => (withClock(m[2], m[3]) ? `20${m[1]}-${withClock(m[2], m[3])}` : null));
    take(/(?<![\d./-])(\d{2})([/-])(\d{1,2})\2(\d{1,2})(?![\d/-]|\.\d)/g, (m) => (withClock(m[3], m[4]) ? `20${m[1]}-${withClock(m[3], m[4])}` : null));
    take(/(?<![\d./-])(\d{2})\/(\d{1,2})\/(\d{1,2})(?![\d/-]|\.\d)/g, (m) => (withClock(m[2], m[3]) ? `20${m[1]}-${withClock(m[2], m[3])}` : null));
    take(/(?<![\d./-])(\d{1,2})\/(\d{1,2})(?![\d/%-]|\s*(?:회차|회|차|쪽|페이지))/g, (m, at) => (/%\s*\(\s*$/.test(line.slice(0, at)) ? null : withClock(m[1], m[2])));
    take(/(?<![\d./-])((?:19|20)\d{2})(?:-|년\s*)(0?[1-9]|1[0-2])(?:월|(?![\d-]))/g, (m) => `${m[1]}-${two(m[2])}`, 'month');
  }
  // `16일부터 31일까지`, `16~31일` beside a day or a month.
  const month = /(\d{1,2})월/u.exec(line)?.[1] ?? /^(?:\d{4}-)?(\d{2})-\d{2}/.exec(canon(tokens.at(-1)?.s ?? ''))?.[1];
  if (month) {
    take(/(?<![\d월.,]\s{0,3})(\d{1,2})일?(?=\s*[~∼–-]\s*\d{1,2}일)|(?<=[~∼–-]\s*)(\d{1,2})일|(?<![\d월]\s{0,3})(\d{1,2})일(?=까지|부터)/gu, (m) => withClock(month, m[1] ?? m[2] ?? m[3]));
  }
  // `15시 40분` on a 24-hour or a 12-hour clock, `저녁 9시`.
  const HALF = { 오전: 'A', 새벽: 'A', 아침: 'A', 오후: 'P', 저녁: 'P', 밤: 'P' };
  // `밤 12시` and `밤 1시` are past midnight.
  const half = (m) => (Number(m[2]) > 12 ? '' : m[1] === '밤' && (Number(m[2]) === 12 || Number(m[2]) < 6) ? 'A' : HALF[m[1]] ?? '');
  // `5시 반` is half past.
  take(/(?:(오전|오후|새벽|아침|저녁|밤)\s*)?(?<!\d)(\d{1,2})시\s*(?:(\d{1,2})분|반)/gu, (m) => (Number(m[2]) < 24 && Number(m[3] ?? 30) < 60 ? `${two(half(m) === 'P' ? (Number(m[2]) % 12) + 12 : half(m) === 'A' ? Number(m[2]) % 12 : m[2])}:${two(m[3] ?? 30)}` : null), (m) => (half(m) ? 'halved' : 'time'));
  take(/(?:(오전|오후|새벽|아침|저녁|밤)\s*)?(?<!\d)(\d{1,2})시(?!간|[가-힣]*\s*\d+\s*분)/gu, (m) => (Number(m[2]) < 25 ? `${half(m)}${two(m[2])}` : null), 'hour');
  if (strange) return { bad: true };
  if (!tokens.length) return { rest: shown, told: [], line };

  const cells = held.map(canon), wide = loose.map(canon);
  const zones = [...new Set([...line.matchAll(ZONE_WORD)].map((m) => zoneNamed(m[0])).filter(Boolean))];
  const noon = (s) => (/^(?:0\d|1[01]):/.test(s) ? [s, s.replace(/^\d{2}/, (h) => String(Number(h) + 12))] : [s]);
  const inCell = (c, s) => same(c, s) || c.startsWith(s) && /^(?:\s|Z|[+-]\d{2}:?\d{2}$|:\d{2})/.test(c.slice(s.length)) || c.includes(` ${s}`) || (/^\d{2}-\d{2}/.test(s) && (c.slice(5) === s || c.slice(5).startsWith(`${s} `) || c.slice(5).startsWith(`${s}:`) || c.includes(`-${s}`)));
  const holds = (list, s) => list.some((c) => inCell(c, s));
  // The separator above a message and the time beside it give one time together.
  // Two cells of different rows are joined by the first reading, which knows whose separator it is.
  const joined = (s) => { const [day, time] = s.split(' '); return Boolean(time) && [cells, wide].some((list) => list.some((c) => c.includes(day)) && list.some((c) => TIME_ONLY.test(c) && same(c, time))); };
  const hourIs = (cell, s) => { const h = /(?:^|\s)(\d{2}):\d{2}/.exec(canon(cell))?.[1], want = Number(s.replace(/\D/g, '')); return h !== undefined && (s.startsWith('P') ? (want % 12) + 12 === Number(h) : s.startsWith('A') ? want % 12 === Number(h) : Number(h) === want || Number(h) === want + 12 && want < 12); };
  const status = tokens.map(({ s, index, end, kind }) => {
    if (kind === 'month') return cells.some((c) => c.startsWith(`${s}-`)) || wide.some((c) => c.startsWith(`${s}-`)) ? 'near' : 'other';
    if (kind === 'hour') return !(zones.length && instants.length) && held.some((v) => hourIs(v, s)) || instants.some((ms) => (zones.length ? zones : [...clocks]).some((z) => hourIs(wallClock(ms, z), s))) ? 'near' : 'other';
    const c = canon(s).replace(/^(\d):/, '0$1:'), zone = zoneNear(line, index, end - index);
    if (zone && instants.length) {
      if (instants.some((ms) => stampFits(wallClock(ms, zone), c))) return 'held';
      // The instant's time on another clock, under this zone's name.
      if (instants.some((ms) => [...clocks].some((other) => other !== zone && stampFits(wallClock(ms, other), c)))) return 'wrong';
    }
    const apart = !values.some((v) => canon(v) === c) && !holds(cells, c) && joined(c);
    if (apart && !rows.some((r) => { const own = Object.values(r.fields).map(canon), [day, time] = c.split(' '); return own.some((v) => v.includes(day)) && own.some((v) => TIME_ONLY.test(v) && same(v, time)); })) { apartOnly = true; return 'wrong'; }
    if (apart || values.some((v) => canon(v) === c) || holds(cells, c)) {
      // The line speaks of one zone and gives the instant as another writes it.
      if (!zone && zones.length === 1 && c.includes(':') && instants.some((ms) => stampFits(wallClock(ms, 'UTC'), c)) && zones[0] !== 'UTC' && !instants.some((ms) => stampFits(wallClock(ms, zones[0]), c))) open = true;
      return 'held';
    }
    // Beside a time under its zone's name, the same on another clock (`09:12:41(UTC 00:12:41)`).
    if (!zone && zones.length && instants.some((ms) => [...clocks].some((z) => stampFits(wallClock(ms, z), c)))) return 'held';
    if (instants.some((ms) => zones.some((z) => stampFits(wallClock(ms, z), c)))) return 'held';
    if (TIME_ONLY.test(c) && !/오전|오후|AM|PM/i.test(s) && (kind === 'halved' ? [c] : noon(c)).some((t) => holds(cells, t))) return 'held';
    if (holds(wide, c)) return 'held';
    const bound = BOUND_AFTER.test(line.slice(end)) || BOUND_BEFORE.test(line.slice(0, index));
    // The last or first day of what a condition lets through, and the end of that month.
    if (bound && limits.some((limit) => { const day = canon(limit).slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false; const own = dayOf(c); return [day, before(day, 1), before(day, -1)].some((d) => d.slice(5) === own); })) return 'held';
    if (bound && before(`${cells.find((v) => /^\d{4}-/.test(v))?.slice(0, 4) ?? '2000'}-${dayOf(c) ?? '01-02'}`, 1).endsWith('-01')) return 'bound';
    const shownIt = shownTo.seenText(stampPattern(c)) || shownTo.seenInstant((ms) => zones.some((z) => stampFits(wallClock(ms, z), c)));
    return shownIt ? (bound ? 'bound' : 'extra') : 'unknown';
  });
  if (status.includes('wrong') || status.includes('unknown')) return { bad: true, unknown: apartOnly && status.filter((s) => s === 'wrong').length === 1 && !status.includes('unknown') };
  // An hour or a month that is not the verified time's, where the line gives that time nowhere.
  if (status.includes('other')) {
    const exact = values.filter(isTime), given = tokens.filter((_, i) => status[i] === 'held').map(({ s }) => canon(s).replace(/^(\d):/, '0$1:'));
    if (exact.length && !given.some((s) => s.includes(':')) && exact.length === values.filter((v) => isTime(v)).length) return { bad: true };
    // An hour that is not the hour of the chosen row's time, where the line gives that time nowhere (`오후 3시 송금` of a
    // transfer at 14:30).
    const bounds = (t) => /^\)?\s?(?:전|후|이전|이후|까지|부터|직전|직후|무렵|대|[~∼–-])/u.test(line.slice(t.end)) || /[~∼–-]\s?$/u.test(line.slice(0, t.index)) || /24$/.test(t.s);
    if (tokens.some((t, k) => status[k] === 'other' && t.kind === 'hour' && !bounds(t)) && !given.some((s) => s.includes(':'))
      && rows.some((r) => Object.values(r.fields).some((cell) => /(?:^|[ T])\d{2}:\d{2}/.test(canon(cell))))) return { bad: true };
    open = true;
  }
  if (status.includes('extra')) {
    // Another time the conversation was shown may be told beside the verified ones, but not in
    // place of a time a marker verified or the chosen row holds.
    const told = tokens.map(({ s }) => canon(s).replace(/^(\d):/, '0$1:'));
    const tells = (cell, by) => { const c = canon(cell), ms = zonedInstant(cell); return by.some((s) => inCell(c, s) || TIME_ONLY.test(c) && s.endsWith(c) || ms !== null && zones.some((z) => stampFits(wallClock(ms, z), s))); };
    const dayed = told.filter((s) => HAS_DAY.test(s));
    const untold = (list) => {
      const days = list.filter((cell) => HAS_DAY.test(canon(cell)) || zonedInstant(cell) !== null);
      if (!list.length) return false;
      if (!days.length || !dayed.length) return !list.some((cell) => tells(cell, told));
      return !days.some((cell) => tells(cell, dayed) || tells(cell, told) && dayed.some((s) => dayOf(canon(cell)) === dayOf(s)));
    };
    if (untold(values.filter(isTime)) || rows.some((r) => untold(Object.values(r.fields).filter(isTime)))) return { bad: true };
  }
  return { rest: shown, told: tokens.filter((_, i) => status[i] === 'held').map(({ s }) => canon(s).replace(/^(\d):/, '0$1:')), line, open };
}

const UNIT_MS = { s: 1000, min: 60000, h: 3600000, d: 86400000 };
const SPAN = /(?<![\p{L}\p{N}.,])(?:(\d+)\s?(?:일(?!요)|days?|d)(?:간)?\s*)?(?:(\d+)\s?(?:시간|hours?|hrs?|h)\s*)?(?:(\d+)\s?(?:분(?!기)|minutes?|mins?|m)\s*)?(?:(\d+)\s?(?:초|seconds?|secs?|s))?(?![A-Za-z\d])/giu;
const DECIMAL_SPAN = /(?<![\p{L}\p{N}.,])(\d+)\.(\d+)\s?(일|시간|분|초|days?|hours?|minutes?|seconds?)(?![A-Za-z])/giu;
const NAMED_UNIT = { 일: 'd', 시: 'h', 분: 'min', 초: 's', d: 'd', h: 'h', m: 'min', s: 's' };
// Blanks the lengths of time in `shown` that are one of `lengths` (milliseconds) as people write
// them: `1시간 20분` for 80 minutes, `25일간`. `loosely`: to the smallest unit written, cut off or
// rounded (`약 30시간 35분`, `16.5 hours`). Returns [the rest, the lengths found].
export function spansOut(shown, lengths, loosely = false) {
  const found = [];
  const blank = (m, ms, step) => {
    const hit = lengths.find((l) => Math.abs(l) === ms) ?? (loosely && ms ? lengths.find((l) => Math.abs(l) > ms - step / 2 - 1 && Math.abs(l) < ms + step) : undefined);
    if (hit === undefined) return m;
    found.push(hit);
    return ' '.repeat(m.length);
  };
  let rest = shown.replace(DECIMAL_SPAN, (m, whole, part, unit) => { const ms = UNIT_MS[NAMED_UNIT[unit[0].toLowerCase()]]; return loosely ? blank(m, Number(`${whole}.${part}`) * ms, ms / 10 ** part.length) : m; });
  rest = rest.replace(SPAN, (m, d, h, min, s) => {
    if (!m.trim() || ![d, h, min, s].some(Boolean)) return m;
    const ms = Number(d ?? 0) * UNIT_MS.d + Number(h ?? 0) * UNIT_MS.h + Number(min ?? 0) * UNIT_MS.min + Number(s ?? 0) * UNIT_MS.s;
    // Days alone are counted by the calendar (between()).
    return blank(m, ms, s ? UNIT_MS.s : min ? UNIT_MS.min : h ? UNIT_MS.h : 0);
  });
  return [rest, found];
}
export const inMs = (value, unit) => (UNIT_MS[unit] ? Number(text(value).replace(/,/g, '')) * UNIT_MS[unit] : null);
// The lengths between any two of the times `list` (canonical, both with a day or both without).
export function between(list) {
  const at = (s) => (/^\d{4}-/.test(s) ? Date.parse(`${s.slice(0, 19).replace(' ', 'T')}${s.length > 10 ? 'Z' : 'T00:00:00Z'}`) : /^\d{2}-\d{2}/.test(s) ? Date.parse(`2000-${s.slice(0, 14).trim().replace(' ', 'T')}${s.length > 11 ? 'Z' : s.length > 5 ? ':00Z' : 'T00:00:00Z'}`) : TIME_ONLY.test(s) ? Date.parse(`2000-01-01T${s}Z`) : NaN);
  const out = new Set();
  for (const [i, a] of list.entries()) for (const b of list.slice(i + 1)) {
    if (HAS_DAY.test(a) !== HAS_DAY.test(b)) continue;
    const ms = Math.abs(at(a) - at(b));
    if (Number.isNaN(ms) || !ms) continue;
    out.add(ms);
    const days = Math.abs(Date.parse(`${/^\d{4}/.test(a) ? a.slice(0, 10) : `2000-${a.slice(0, 5)}`}T00:00:00Z`) - Date.parse(`${/^\d{4}/.test(b) ? b.slice(0, 10) : `2000-${b.slice(0, 5)}`}T00:00:00Z`));
    // Days between two dates, and counted with both of them.
    if (HAS_DAY.test(a) && days) { out.add(days); out.add(days + UNIT_MS.d); }
  }
  return [...out];
}
