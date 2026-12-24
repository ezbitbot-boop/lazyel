// Lines whose figures and names all stand in the evidence and that may still say something else
// (docs/evidence-markers.md §4.5): the scale or the unit of a figure, the figures and the denial in the
// words a marker quotes. Nothing is certain enough here to send a line back; it is left for a person.

import { leastOf, one } from './markers.mjs';
import { PROSE_COLUMN } from './names.mjs';
import { canon, lineValues, number, text, unitKey } from './values.mjs';

const KINDS = [['time', { ms: 1, s: 1e3, min: 6e4, h: 36e5, d: 864e5, week: 6048e5 }], ['size', { b: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4 }],
  ['weight', { mg: 1, g: 1e3, kg: 1e6, t: 1e9 }], ['length', { mm: 1, cm: 10, m: 1e3, km: 1e6 }]];
const kindOf = (unit) => KINDS.find(([, units]) => unit in units) ?? null;

// `48,000만 원` beside 48000: the digits are the marker's and the amount is not. A column may be kept
// in 만 원 without saying so, and that is for a person to know.
function scaled(numbers, facts, known) {
  return numbers.some((n) => n.scaled !== null && !n.approx && (facts.some((f) => f.v !== null && number(f.v) === n.value && !/^(?:krw-|천|백만|만|억)/u.test(f.unit ?? '')) || n.value >= 1000 && known.includes(n.value) && !facts.some((f) => /^(?:krw-|천|백만|만|억)/u.test(f.unit ?? '')))
    && !known.some((v) => v === n.scaled) && !facts.some((f) => f.v !== null && Math.abs(number(f.v)) === Math.abs(n.scaled)));
}

// The unit a figure is kept in, as its marker, its cell or its column says it (`late_min`, `지연(초)`).
const WORDS = /ms|milliseconds?|mins?|minutes?|secs?|seconds?|hrs?|hours?|days?|bytes?|kb|mb|gb|kib|mib|gib|kg|mg|밀리초|초|분|시간|바이트/giu;
function keptIn(f) {
  const own = unitKey(f.unit ?? '') ?? unitKey(one(f.marker, 'unit') ?? '');
  if (own) return own;
  if (leastOf(f.field, f.r.tables)) return null;
  const short = /_(ms|s|h)$/.exec(f.field ?? '')?.[1];
  if (short) return short;
  const parts = String(f.field ?? '').split(/[^\p{L}]+|(?<=[a-z])(?=[A-Z])/u).filter((w) => new RegExp(`^(?:${WORDS.source})$`, 'iu').test(w));
  return parts.length === 1 ? unitKey(parts[0]) : null;
}
// `340 hours` beside 340 of a column of minutes, or `2,411,724KB` where nothing by it says KB.
function otherUnit(line, numbers, facts) {
  return numbers.some((n) => {
    const written = unitKey(n.unit ?? /^\s?([A-Za-z]{2,})/.exec(line.slice(n.end))?.[1] ?? ''), kind = written && kindOf(written);
    const mine = kind ? facts.filter((f) => f.v !== null && f.op !== 'count' && f.op !== 'absence' && number(f.v) === (n.scaled ?? n.value)) : [];
    if (!mine.length) return false;
    // A difference is in the unit of the two it is taken from.
    const units = mine.flatMap((f) => (f.op === 'diff' && !keptIn(f) ? facts.filter((x) => x.op === 'get') : [f])).map(keptIn);
    if (units.includes(written)) return false;
    if (units.some((unit) => unit && unit in kind[1])) return true;
    const beside = mine.flatMap((f) => (f.r.rows ?? []).slice(0, 1).flatMap((r) => Object.entries(r.fields).flat())).join(' ');
    return kind[0] === 'size' && written !== 'b' && units.every((unit) => !unit) && !/[KMGT]i?B|킬로|메가|기가/i.test(beside);
  });
}

// `낮 11시 50분` of 23:50: the hour of the clock fits and the part of the day does not.
const PART_OF_DAY = { 새벽: [0, 6], 아침: [5, 11], 낮: [10, 17], 저녁: [16, 23], 밤: [18, 28] };
function otherPart(line, facts) {
  const hours = facts.map((f) => /(?:^|[T ])(\d{2}):\d{2}/.exec(canon(f.r.value ?? ''))?.[1]).filter(Boolean).map(Number);
  return hours.length === facts.length && [...line.matchAll(/(새벽|아침|낮|저녁|밤)\s*(\d{1,2})(?:시|:\d{2})/gu)].some(([, part, h]) => {
    const [from, to] = PART_OF_DAY[part], same = hours.filter((x) => x % 12 === Number(h) % 12);
    return same.length > 0 && !same.some((x) => [x, x + 24].some((y) => y >= from && y <= to));
  });
}

// What a marker quotes from a message or a line of text, against what the line says of it.
const DENIAL = /(?<!틀림|어김|빠짐)없(?:다|었|음|습|는|이|고|어|네)|않|(?<!잘)못\s?[가-힣]|아니|아닙|안\s(?:했|됐|되|돼|나|왔|받)|\b(?:no|not|none|never|cannot|without)\b|n't\b/iu;
const ALL = /모두|전부|전량|\b(?:all|every)\b/iu;
function quoted(line, numbers, stamps, quotes, facts, all) {
  if (facts.length !== 1 || quotes.length) return false;
  const [f] = facts, said = one(f.marker, 'has') ?? f.r.value;
  if (f.op !== 'get' || said === undefined || !(f.field === undefined || PROSE_COLUMN.test(f.field) && !/^(?:value|digest)$/i.test(f.field)) || !/\p{L}/u.test(text(said))) return false;
  if (all.includes(text(said))) return false;
  const words = text(said), whole = text(f.r.rows?.[0]?.fields[f.field] ?? said);
  // `누수 없음` told as a leak that was found.
  if (DENIAL.test(words) && !DENIAL.test(line)) return true;
  // `균열 발견` told as none that was found.
  if (!DENIAL.test(words) && !DENIAL.test(whole) && (words.match(/[가-힣]{2,}/g) ?? []).some((w) => new RegExp(`${w}(?:이|가|은|는|을|를|도)?\\s*(?:없|발견되지|확인되지|나오지|되지|하지|못)`, 'u').test(line))) return true;
  // `not 08:30`
  if (!DENIAL.test(line) && stamps.some((s) => new RegExp(`(?:\\bnot\\s+|아니라\\s+)${canon(s).slice(-5).replace(/^0/, '0?')}`, 'iu').test(words))) return true;
  // The days and times in it are read elsewhere (times.mjs).
  const undated = (v) => v.replace(/\d{1,2}월(?:\s*\d{1,2}일)?|\d{1,2}시(?:\s*\d{1,2}분)?|(?<![\d/])\d{1,2}\/\d{1,2}(?![\d/])/gu, (m) => ' '.repeat(m.length));
  const figures = lineValues(undated(words)).numbers, held = lineValues(whole).numbers;
  if (!figures.length) return false;
  const base = (n) => { const unit = unitKey(n.unit ?? ''), kind = unit && kindOf(unit); return kind ? `${kind[0]}:${(n.scaled ?? n.value) * kind[1][unit]}` : null; };
  const alike = (a, b) => (base(a) === null || base(b) === null) && ((a.scaled ?? a.value) === (b.scaled ?? b.value) || a.value === b.value && a.scaled === b.scaled) || base(a) !== null && base(a) === base(b);
  const strange = numbers.filter((n) => !n.approx && !held.some((h) => alike(n, h)) && one(f.marker, 'row') !== String(n.value) && !(f.marker.fields.get('key') ?? []).some((k) => k.endsWith(`:${n.value}`)));
  const NATIVE = ['한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열'];
  const left = figures.filter((g) => !numbers.some((n) => alike(n, g)) && !(NATIVE[g.value - 1] && new RegExp(`(?<![가-힣])${NATIVE[g.value - 1]}\\s?[가-힣]`, 'u').test(line)));
  // One of its figures is gone and another stands in the line; `7건 중 5건` told as all seven.
  if (left.length && (strange.length || ALL.test(line) && !ALL.test(words))) return true;
  // `20kg 12포` told as `12kg 20포`: two figures, each with what follows the other.
  const after = (n, where) => /^\s?(\p{L}+)/u.exec(where.slice(n.end))?.[1] ?? '';
  const pairs = figures.map((g) => [g, after(g, words)]).filter(([, word]) => word);
  return pairs.some(([a, wordA]) => pairs.some(([b, wordB]) => a !== b && !wordA.startsWith(wordB) && !wordB.startsWith(wordA) && !alike(a, b)
    && [[a, wordB], [b, wordA]].every(([g, word]) => numbers.some((n) => alike(n, g) && after(n, line).startsWith(word)))));
}

// `line`: the words still to be read, `raw`: all of them, `all`: as they are marked up.
// `42,000원` of a column of dollars.
const ABROAD = /(?:^|[^a-z])(?:usd|eur|jpy|gbp|cny|dollars?|euros?)(?:$|[^a-z])|달러|유로|엔화/i;
function otherMoney(numbers, facts) {
  return numbers.some((n) => unitKey(n.unit ?? '') === 'krw' && facts.some((f) => f.v !== null && number(f.v) === (n.scaled ?? n.value) && ABROAD.test(String(f.field ?? '').replaceAll('_', ' '))));
}

export function doubtful({ line, raw, all, numbers, stamps, quotes, facts, cells }) {
  const known = cells.map((c) => number(c)).filter((v) => v !== null);
  return scaled(numbers, facts, known) || otherMoney(numbers, facts) || otherUnit(line, numbers, facts) || otherPart(raw, facts) || quoted(line, numbers, stamps, quotes, facts, all);
}
