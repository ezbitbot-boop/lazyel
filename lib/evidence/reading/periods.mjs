// The months a line's markers cover (docs/evidence-markers.md §4.5). `N월`, `N분기` and `30대` name a
// period or a band; the digits of a bound (`일자<2026-08-01`, `나이<50`) name none.

import { columnKey } from './markers.mjs';
import { canon, text } from './values.mjs';

const DAY = /^(\d{4})-(\d{2})(?:-(\d{2})(?: (\d{2}):(\d{2})(?::\d{2})?)?)?$/;
const monthAt = (ms) => { const d = new Date(ms); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };

// The first and the last month (year × 12 + month) that conditions on one column let through, or null
// where they do not bound it on both sides within a year.
export function monthSpan(conditions) {
  const sides = new Map();
  for (const { field, op, value } of conditions) {
    const m = DAY.exec(canon(value));
    if (!m) continue;
    const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3] ?? 1), Number(m[4] ?? 0), Number(m[5] ?? 0));
    const key = columnKey(field), side = sides.get(key) ?? {};
    // A bound left out: `<2026-08-01` ends in July, `>2026-06-30` starts in July.
    if (op.startsWith('>')) side.from = monthAt(op === '>' && m[3] && !m[4] ? at + 86400000 : at);
    else if (op.startsWith('<')) side.to = monthAt(op === '<' ? at - 1 : at);
    else if (op !== '!=') side.from = side.to = monthAt(at);
    sides.set(key, side);
  }
  return [...sides.values()].find(({ from, to }) => from !== undefined && to >= from && to - from < 12) ?? null;
}

const blank = (s) => ' '.repeat(s.length);
// The line without the quarter or the run of months (`3분기`, `1~6월`, `1월부터 3월`) that is exactly what
// the markers cover: their digits are no figures and stand in no bound.
export function withoutPeriods(line, spans) {
  if (!spans.length || !/분기|월/u.test(line)) return line;
  const covers = (first, last) => spans.some(({ from, to }) => from % 12 === first - 1 && to - from === last - first);
  return line.replace(/(?<![\d./-])([1-4])(?=\s?분기)/gu, (m, q) => (covers(q * 3 - 2, q * 3) ? ' ' : m))
    .replace(/(?<![\d./-])(\d{1,2})(월)?(\s*(?:[~∼–-]|부터)\s*)(\d{1,2})(?=월)/gu, (m, a, unit = '', link, b) => (Number(b) > Number(a) && covers(Number(a), Number(b)) ? `${blank(a)}${unit}${link}${blank(b)}` : m));
}

// Whether the months or quarters the line names are all outside what its markers cover. `spans` as above;
// `dates`: the cells of the rows they stand on; `words`: headings, conditions and values, which may name a
// month or a quarter themselves. Without a span a month counts as another only where its digits are those
// of a day (`1월` of 2026-03-01).
export function otherPeriod(line, spans, dates, words) {
  if (!/\d\s?(?:월|분기)/u.test(line)) return false;
  const months = [...line.matchAll(/(?<![\d.])(\d{1,2})월/gu)].map((m) => Number(m[1])).filter((m) => m >= 1 && m <= 12);
  const quarters = [...line.matchAll(/(?<![\d./])([1-4])\s?분기/gu)].map((m) => Number(m[1]));
  const own = new Set(spans.flatMap(({ from, to }) => Array.from({ length: to - from + 1 }, (_, k) => (from + k) % 12 + 1))), days = new Set();
  for (const cell of dates) {
    const m = /^\d{4}-(\d{2})(?:-(\d{2}))?(?!\d)/.exec(canon(cell));
    if (m) { own.add(Number(m[1])); if (m[2]) days.add(Number(m[2])); }
  }
  if (!own.size) return false;
  const said = words.map(text).join(' ');
  if (months.length) return !months.some((m) => own.has(m) || new RegExp(`(?<!\\d)0?${m}월`, 'u').test(said)) && (spans.length > 0 || months.every((m) => days.has(m)));
  return quarters.length > 0 && spans.length > 0 && !/분기|\bQ[1-4]\b/iu.test(said) && !quarters.some((q) => [...own].some((m) => Math.ceil(m / 3) === q));
}
