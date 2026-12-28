// Which report lines a person still has to judge, for the list a receipt or an answer ends with
// (docs/claim-checks.md). It never changes a verdict and never blocks: a line Stop sends back stays
// listed. It only takes off the list what a machine can stand behind, and orders the rest.
//   row      every number and time of the line stands together in one output row
//   derived  its other values are worked out exactly (sums, differences, ratios) from anchored ones
//   quiet    nothing to check: a heading, a line that says what could not be checked, a line
//            without numbers or times whose quotes the outputs hold
// What remains carries `unseen`: the numbers, times and names no output holds in any spelling.
// Only primary evidence counts: a value the conversation typed, or its own script printed, is not
// an output here.

import { resolve, win32 } from 'node:path';
import { KO_UNITS, STAMP, canon, koNumber, lineValues, zonedInstant } from './values.mjs';

export const MARKER_TEXT = /\[(?:fact-table|fact|verdict)\b(?:[^\]"\n]|"(?:[^"\\\n]|\\.)*")*\]|\[source:[^\]\n]*\]/g;

// MARKER_TEXT's matches, left to right, in one pass. The pattern tried at each `[fact` of a line
// that never closes scans to the line's end from every one of them (64 KB took 0.6 s, a megabyte
// minutes). Its scan is deterministic: outside quotes it stops at the first `]` or line break, a
// `"` opens a quotation that ends at the next unescaped `"`. So where a scan from a position ends
// is kept, and no position is scanned twice.
const MARKER_WORDS = ['fact-table', 'fact', 'verdict'];
const WORD_CHAR = /[A-Za-z0-9_]/;
const LINE_BREAK = /[\n\r\u2028\u2029]/;
export function markerSpans(text) {
  const s = String(text), n = s.length, spans = [];
  const memo = () => new Int32Array(n + 1).fill(-2);
  const outside = memo(), inside = memo(), source = memo();
  // Follow `step` from `start` until a known or final answer, then give it to every position passed.
  const settle = (start, known, step) => {
    const path = [];
    let k = start, end;
    for (;;) {
      if (known[k] !== -2) { end = known[k]; break; }
      path.push(k);
      const next = step(k);
      if (next.end !== undefined) { end = next.end; break; }
      k = next.k;
    }
    for (const p of path) known[p] = end;
    return end;
  };
  const quoteEnd = (start) => settle(start, inside, (k) => {
    if (k >= n || s[k] === '\n') return { end: -1 };
    if (s[k] === '"') return { end: k };
    if (s[k] === '\\') return k + 1 < n && !LINE_BREAK.test(s[k + 1]) ? { k: k + 2 } : { end: -1 };
    return { k: k + 1 };
  });
  const bodyEnd = (start) => settle(start, outside, (k) => {
    if (k >= n || s[k] === '\n') return { end: -1 };
    if (s[k] === ']') return { end: k };
    if (s[k] === '"') {
      const close = quoteEnd(k + 1);
      return close < 0 ? { end: -1 } : { k: close + 1 };
    }
    return { k: k + 1 };
  });
  const sourceEnd = (start) => settle(start, source, (k) => {
    if (k >= n || s[k] === '\n') return { end: -1 };
    return s[k] === ']' ? { end: k } : { k: k + 1 };
  });
  for (let i = s.indexOf('['); i >= 0;) {
    const word = MARKER_WORDS.find((w) => s.startsWith(w, i + 1) && !WORD_CHAR.test(s[i + 1 + w.length] ?? ''));
    let end = word ? bodyEnd(i + 1 + word.length) : -1;
    if (end < 0 && s.startsWith('source:', i + 1)) end = sourceEnd(i + 8);
    if (end >= 0) spans.push({ index: i, length: end + 1 - i });
    i = s.indexOf('[', end >= 0 ? end + 1 : i + 1);
  }
  return spans;
}
// `text.replace(MARKER_TEXT, fill)`.
export function withoutMarkers(text, fill = ' ') {
  const s = String(text);
  let out = '', from = 0;
  for (const { index, length } of markerSpans(s)) {
    out += s.slice(from, index) + fill;
    from = index + length;
  }
  return from ? out + s.slice(from) : s;
}
// The lines the evidence check (check.mjs §7) reads as saying what was not checked.
const UNKNOWN = /미확인|확인하지\s*못|확인\s*불가|확인되지\s*않|알\s*수\s*없|not verified|unverified|could not (?:verify|confirm|determine)|not confirmed|unable to (?:verify|confirm|determine)/iu;
const CONCLUSION = /조작|위조|변조|날조|합성|원본|동일|일치|결론|판정|단정|틀림없|tamper|forg|manipulat|identical|original|genuine|fake/i;

// A judgement on top of the figures: what the law makes of them, what someone meant, why it happened,
// whether it was right. No output shows any of these, so a marker that holds speaks for the figures
// only. Not one the line quotes, reports as another's words, or leaves open.
const JUDGEMENT = new RegExp([
  '횡령|배임|사기(?!업)|절도|편취|착복|탈세|뇌물|공모(?!전)|은닉|위법|불법|범죄|유죄|무죄|과실(?!주)|(?:법적|배상)\\s?책임|책임(?:이|은)\\s?(?:있|크|없)|잘못(?:이다|했|이었)',
  '고의|일부러|의도적|의도(?:로|가|한|했)|속이|숨기려|숨긴|노리|악의|악용',
  '때문|탓(?:이|에|으)|(?:으)?로\\s?인(?:해|한|하여)|원인(?:은|이다|이었|으로\\s?(?:보|판단))|초래|야기|비롯(?:되|된|했)',
  '부적절|적절(?:하|했)|정당(?:하|했|한)|부당|심각|과도|지나치(?:게|다)|이례적|비정상|수상(?:하|한|쩍)|의심스|허위|거짓|부실|태만|소홀',
  '\\b(?:embezzl|fraud|theft|illegal|unlawful|guilty|negligen|intentional|deliberate|on purpose|malicious|because|caused by|due to|owing to|suspicious|improper|inappropriate|unjustified|excessive|abnormal)',
].join('|'), 'iu');
const LEFT_OPEN = /(?:할|알|볼)\s?수(?:는|가)?\s?없|하지\s?(?:못|않는다|않음)|보류|여부|미확인|cannot|could not|whether|not (?:known|determined)/iu;
const ANOTHERS = /(?:라|다|냐|자)(?:고|는)\s*(?:말|적|주장|진술|답|썼|설명|기재|언급|보고|알|했|한|하)|\b(?:said|says|claims?|claimed|wrote|stated|according to)\b/iu;
export function judges(raw) {
  const line = withoutMarkers(raw);
  if (/^\s*(?:#|>)/.test(line) || LEFT_OPEN.test(line) || ANOTHERS.test(line)) return false;
  return JUDGEMENT.test(line.replace(/`[^`\n]*`|"[^"\n]*"|“[^”\n]*”|「[^」\n]*」|‘[^’\n]*’|'[^'\n]*'/g, ' '));
}

const pad = (n) => String(n).padStart(2, '0');
// From the first digit of a run only: a start at each of them made a long run quadratic.
const KO_AMOUNT = new RegExp(`(?<!\\d[,.]*)(?:\\d[\\d,.]*\\s*${KO_UNITS}\\s*)+(?:\\d[\\d,]*)?\\s*원?`, 'gu');
// A comma groups thousands only before three digits: `7001,45000` in a CSV row is two numbers.
const DIGITS = /-?(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?/g;
const DAY = /(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/u;
// Consume the whole stamp once: the face of a PM clock and the digits of an offset
// are not additional times. Keep seconds on Korean clocks, too.
const FULL = /(?:\d{4}[-./]\d{1,2}[-./]\d{1,2}[ T]|\d{4}년\s*\d{1,2}월\s*\d{1,2}일\s*|\b|(?=오[전후]))(?:(?:오전|오후)\s*\d{1,2}(?::|시\s*)\d{2}분?(?::\d{2})?|\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]\.?M\.?)?)/iu;
export const TIMES = new RegExp(`(?<!\\d)(?:${FULL.source})(?:\\s*(?:Z\\b|[+-]\\d{2}:?\\d{2}\\b|UTC\\b|KST\\b))?|${STAMP.source}`, 'giu');
// `path:line:` before a line of `rg -n`/`grep -n` output.
const NUMBERED = /^((?:[A-Za-z]:)?[^:\n]*[^:\n\s]):(\d+):/;
const LOCATION = /`((?:[A-Za-z]:)?[^`:\n]+\.[a-z]\w*):(\d+)`/gi;
// Runs of letters and digits joined by . , : - / , and their parts split at , / : .
const WORD = /[\p{L}\p{N}]+(?:[.,:\-/][\p{L}\p{N}]+)*/gu;
const HANGUL_END = /\p{Script=Hangul}+$/u;
const UNIT = /^[A-Za-z]{1,5}$/;
const PLAIN_NUMBER = /^\d+(?:[.,]\d+)*$/;
const leaf = (path) => String(path).replaceAll('\\', '/').split('/').pop();
const winPath = (path) => /^(?:[A-Za-z]:[\\/]|[\\/]{2})/.test(path ?? '');
const locationPath = (path, cwd) => winPath(path) || winPath(cwd)
  ? win32.resolve(cwd ?? '', path).replaceAll('\\', '/').toLowerCase() : resolve(cwd ?? '', path);

// One spelling for a time stamp, `YYYY-MM-DD HH:MM[:SS]` or a part of it.
function stampKey(stamp) {
  return canon(stamp).replace(/(^|\s)(\d):(\d{2})/, (_, lead, h, m) => `${lead}0${h}:${m}`).replace(/\s+/g, ' ').trim();
}
function validDay(day) {
  const ms = zonedInstant(`${day}T00:00Z`);
  return ms !== null && new Date(ms).toISOString().startsWith(day);
}
// Explicit offsets compare as instants. Bare report times can also name the source
// clock or its Korean local rendering; never shift a time with no source zone.
function parseStamp(stamp) {
  if (/(?:오전|오후)\s*(?:00?|1[3-9]|[2-9]\d)(?=:|시)/u.test(stamp)) return null;
  const zone = /\s*(Z|[+-]\d{2}:?\d{2}|UTC|KST)$/i.exec(stamp);
  const key = stampKey(zone ? stamp.slice(0, zone.index) : stamp);
  const [date, time] = key.includes(' ') ? key.split(' ') : key.includes(':') ? [null, key] : [key];
  if (date && !validDay(date) || time && !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time)) return null;
  if (!zone || !date || !time) return { key };
  const offset = zone[1].toUpperCase().replace('UTC', 'Z').replace('KST', '+09:00');
  const ms = zonedInstant(`${key}${offset}`);
  if (ms === null) return null;
  return { key, ms, instant: `@${ms}${time.length === 5 ? '/m' : ''}` };
}
// A stamp and the shorter spellings a report may use for it: the day, the time, the minute.
function stampForms(key, into) {
  into.add(key);
  const [a, b] = key.split(' ');
  const time = /^\d{2}:\d{2}/.test(a) ? a : b;
  const day = /^\d{4}-/.test(a) ? a : null;
  if (day) into.add(day);
  if (time) {
    into.add(time);
    into.add(time.slice(0, 5));
    if (day) into.add(`${day} ${time.slice(0, 5)}`);
    if (time.length === 5) {
      into.add(`${time}:00`);
      if (day) into.add(`${day} ${time}:00`);
    }
  }
}
function* spellings(word) {
  yield word;
  const bare = word.replace(HANGUL_END, '');
  if (bare && bare !== word) yield bare;
  for (const form of [word, bare]) if (/\d,\d/.test(form)) yield form.replaceAll(',', '');
}

// Every spelling of the words of a text, each also split at , / : (a CSV row, a path, `rg -n`).
function addWords(text, into) {
  for (const [word] of String(text).matchAll(WORD)) {
    for (const form of spellings(word)) into.add(form);
    if (/[,/:]/.test(word)) for (const part of word.split(/[,/:]/)) for (const form of spellings(part)) into.add(form);
  }
  return into;
}

// The values of one output line. `day` is the date a chat export's separator line carries.
export function rowOf(line, day, literals = null) {
  const nums = new Set(), stamps = new Set();
  for (const m of line.matchAll(KO_AMOUNT)) { const v = koNumber(m[0].trim()); if (v !== null) nums.add(v); }
  // The `300` of `300만 원` is no amount of its own.
  const plain = line.replace(KO_AMOUNT, (whole) => (/[십백천만억조]/u.test(whole) ? ' '.repeat(whole.length) : whole));
  for (const [token] of plain.matchAll(DIGITS)) {
    const digits = token.replaceAll(',', ''), v = Number(digits);
    if (!Number.isFinite(v)) continue;
    nums.add(v);
    literals?.add(digits);
  }
  for (const [stamp] of line.matchAll(TIMES)) {
    const parsed = parseStamp(stamp);
    if (!parsed) continue;
    const { key, ms } = parsed;
    stampForms(key, stamps);
    if (day && /^\d\d:/.test(key)) stampForms(`${day} ${key}`, stamps);
    if (ms !== undefined) {
      stamps.add(`@${ms}`);
      stamps.add(`@${Math.floor(ms / 60000) * 60000}/m`);
      for (const hours of [0, 9]) stampForms(new Date(ms + hours * 3600000).toISOString().slice(0, 19).replace('T', ' '), stamps);
    }
  }
  return { nums, stamps, words: addWords(line, new Set()) };
}
export const dayOf = (line) => {
  const m = /^\s*-{3,}/.test(line) && DAY.exec(line);
  if (!m) return null;
  const day = `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  return validDay(day) ? day : '';
};

// File coordinates, not the order of separate grep results, determine the day.
function atLine(item, line, i) {
  if (item?.tool === 'read') {
    const n = !item.partial || item.first > 1 ? (item.first ?? 1) + i : null;
    return { path: item.path, n, line };
  }
  const m = NUMBERED.exec(line);
  if (m && /[^\d\s]/.test(m[1]) && !/(?:[\sT|,])\d{1,2}$/.test(m[1])) return { path: m[1], n: Number(m[2]), line: line.slice(m[0].length) };
  const single = /^(\d+):(?=\[|-{3,})/.exec(line);
  if (single) return { path: item?.operands?.length === 1 ? item.operands[0] : null, n: Number(single[1]), line: line.slice(single[0].length) };
  return { line };
}

// Every row the primary outputs and the request hold, and every word and number-unit pair in them.
function observed(store, wanted = (item) => item.grade === 'primary') {
  const rows = [], words = new Set(), pairs = new Set(), units = new Set(), quotes = [];
  const items = (store?.items ?? []).filter((item) => item.text && wanted(item));
  // A separator listing may come after the hits. Index it by full path, never by basename.
  const days = new Map();
  for (const item of items) {
    if (item.truncated || item.cut !== undefined) continue;
    item.text.split('\n').forEach((raw, i, lines) => {
      if (!raw.includes('---')) return;
      const { path, n, line } = atLine(item, raw, i);
      const day = dayOf(line);
      if (!path || !n || day === null) return;
      const file = locationPath(path, item.cwd);
      if (!days.has(file)) days.set(file, []);
      days.get(file).push({ n, day, end: item.tool === 'read' ? n + lines.length - i - 1 : Infinity });
    });
  }
  for (const list of days.values()) list.sort((a, b) => b.n - a.n);
  const texts = [...items.map((item) => ({ item, text: item.text })), { item: null, text: String(store?.request ?? '') }];
  for (const { item, text } of texts) {
    quotes.push(text.replace(/\s+/g, ' '));
    let day = null;
    text.split('\n').forEach((raw, i) => {
      const { path, n, line } = atLine(item, raw, i);
      const sep = dayOf(line);
      if (sep !== null && (!n || item?.tool === 'read')) day = sep;
      if (/^==+ |^<truncated /.test(line)) day = null;
      const under = path && n ? days.get(locationPath(path, item?.cwd))?.find((s) => s.n <= n && n <= s.end) : null;
      const row = rowOf(line, under ? under.day : n && item?.tool !== 'read' ? null : day);
      // The names in the columns of a delimited row that holds figures.
      row.cells = new Set(item && row.nums.size && /[,|\t]/.test(line) ? line.split(/[,|\t]/).map((cell) => cell.trim()).filter((cell) => /^\p{L}[\p{L}\p{N}_]{1,29}$/u.test(cell)) : []);
      if (n) row.nums.add(n);
      if (path) {
        addWords(path, row.words);
        addWords(path, words);
        if (n) for (const name of winPath(path) ? [path, leaf(path), locationPath(path, item?.cwd)] : [path, leaf(path)]) {
          row.words.add(`${name}:${n}`);
          words.add(`${name}:${n}`);
        }
      }
      if (under?.day && row.stamps.size) {
        row.words.add(`separator:${under.n}`);
        words.add(`separator:${under.n}`);
      }
      rows.push(row);
    });
    addWords(text, words);
    let last = null;
    for (const match of text.matchAll(WORD)) {
      if (last && /^[ \t]+$/.test(text.slice(last.index + last[0].length, match.index)) && PLAIN_NUMBER.test(last[0]) && UNIT.test(match[0])) {
        units.add(match[0]);
        for (const form of spellings(last[0])) pairs.add(`${form} ${match[0]}`);
      }
      last = match;
    }
  }
  // The names a command line spelled (a file, a code it searched for) are names it saw used.
  for (const item of items) addWords(item.command ?? '', words);
  const nums = new Set(), stamps = new Set();
  for (const row of rows) { for (const n of row.nums) nums.add(n); for (const s of row.stamps) stamps.add(s); }
  return { rows, nums, stamps, words, pairs, units, quotes, cells: new Set(rows.flatMap((row) => [...row.cells])) };
}

// The names of evidence rows that a line writes, with or without a particle after them.
const PARTICLE = /^(?:은|는|이|가|을|를|의|에|도|만|와|과|로|으로|에서)?$/;
function namesIn(plain, cells) {
  const out = [];
  for (const [word] of plain.matchAll(WORD)) for (let end = word.length; end > 1 && end >= word.length - 2; end -= 1) {
    if (cells.has(word.slice(0, end)) && PARTICLE.test(word.slice(end))) { out.push(word.slice(0, end)); break; }
  }
  return out;
}
// A report line as values: numbers (만·억 applied), stamps, quotes, and keys, in the order they
// stand: codes of letters and digits (`LK-730`, a hash) and names in backticks (`hr_kim`, a file,
// by its last part), which say what row a value belongs to. A key is the words it is made of.
export function valuesOf(raw) {
  const report = withoutMarkers(raw).replace(/\*\*|__/g, '');
  const { quotes } = lineValues(report);
  const found = [];
  const stamps = [], stampTexts = [];
  // A quoted EXIF field is checked verbatim, not as several independent clocks.
  const plain = report.replace(/"[^"\n]*\d{4}:\d\d:\d\d \d\d:\d\d:\d\d[^"\n]*"/g, ' ').replace(LOCATION, (_, path, n, at) => {
    found.push({ at, key: [`${winPath(path) ? locationPath(path) : path}:${n}`] });
    return ' ';
  }).replace(/날짜\s*구분선\s*`?(\d+)`?행/gu, (_, n, at) => {
    found.push({ at, key: [`separator:${n}`] });
    return ' ';
  }).replace(TIMES, (stamp) => {
    const parsed = parseStamp(stamp);
    stamps.push(parsed?.instant ?? parsed?.key ?? null);
    stampTexts.push(stamp);
    return ' ';
  });
  const v = lineValues(plain);
  for (const m of plain.matchAll(WORD)) { const bare = m[0].replace(HANGUL_END, ''); if (/\d/.test(bare) && /\p{L}/u.test(bare)) found.push({ at: m.index, key: [bare] }); }
  for (const m of plain.matchAll(/`([^`\s]+)`/g)) {
    if (!/^[\p{L}\p{N}_.@/\\-]+$/u.test(m[1]) || !/\p{L}/u.test(m[1])) continue;
    const words = [...leaf(m[1]).matchAll(WORD)].map((w) => w[0]).filter((w) => /\p{L}/u.test(w));
    if (words.length) found.push({ at: m.index, key: words });
  }
  const keys = [];
  for (const { key } of found.sort((a, b) => a.at - b.at)) if (!keys.some((k) => key.every((w) => k.includes(w)))) keys.push(key);
  return { nums: v.numbers.map((n) => n.scaled ?? n.value), texts: v.numbers.map((n) => n.text), stamps, stampTexts, quotes, keys, plain };
}

export const cells = (raw) => raw.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.replace(/\*\*|__|`/g, '').trim());
export function cellNumber(cell) {
  const k = koNumber(cell);
  if (k !== null) return k;
  const m = /^[-+−]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/.exec(cell.replace(/\s*(?:원|건|행|명|개|회|줄)$/u, ''));
  return m && m[0].length === cell.replace(/\s*(?:원|건|행|명|개|회|줄)$/u, '').length ? Number(m[0].replace(/[,+]/g, '').replace('−', '-')) : null;
}
const TOTAL = /합계|총계|총합|총\s?차이|전체|\btotal\b|\bsum\b/i;
export function tablesOf(lines) {
  const tables = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*\|/.test(lines[i]) || (i && /^\s*\|/.test(lines[i - 1]))) continue;
    const t = { start: i, rows: [] };
    let k = i + 1;
    for (; k < lines.length && /^\s*\|/.test(lines[k]); k++) if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[k])) t.rows.push({ i: k, c: cells(lines[k]) });
    t.end = k - 1;
    tables.push(t);
  }
  return tables;
}

// What derivation() needs of line `i` that does not depend on the number asked about or on what is
// known yet: it is asked for every number of the line on every pass, and on a long line redoing
// this each time made the work cubic.
function shapeOf(i, { lines, values, tables, shapes }) {
  let shape = shapes?.get(i);
  if (shape) return shape;
  const raw = lines[i];
  const own_t = tables.find((t) => t.rows.some((r) => r.i === i));
  const ownSet = new Set(values[i].nums);
  shape = { raw, total: TOTAL.test(raw), rowNumbers: own_t ? own_t.rows.find((r) => r.i === i).c.map(cellNumber).filter((x) => x !== null) : null, sums: [],
    ownSet, ownWhole: [...ownSet].every(safeWhole) };
  // A table above, or this one for its total row: each column that is all numbers, with its sum
  // and its sums by a name the line names, in the order they were tried.
  for (const t of tables) {
    if (t.start > i || (t.end >= i && !TOTAL.test(t.rows.find((r) => r.i === i)?.c[0] ?? ''))) continue;
    const body = t.rows.filter((r) => r.i !== i && !TOTAL.test(r.c[0] ?? '') && r.c.some((c) => c));
    if (!body.length) continue;
    const width = body.reduce((w, r) => Math.max(w, r.c.length), 0);
    let names;
    for (let c = 0; c < width; c++) {
      const col = body.map((r) => cellNumber(r.c[c] ?? ''));
      if (col.some((x) => x === null)) continue;
      names ??= Array.from({ length: width }, (_, g) => [...new Set(body.map((r) => r.c[g]).filter((x) => x && cellNumber(x) === null && raw.includes(x)))]);
      const groups = [];
      for (let g = 0; g < width; g++) {
        for (const name of names[g]) groups.push(body.filter((r) => r.c[g] === name).reduce((s, r) => s + cellNumber(r.c[c]), 0));
      }
      shape.sums.push({ col, sum: col.reduce((s, x) => s + x, 0), groups });
    }
  }
  shapes?.set(i, shape);
  return shape;
}

// Whole numbers whose sums and differences stay exact: there b = n - a and b = a - n need one lookup.
const safeWhole = (x) => Number.isSafeInteger(x) && Math.abs(x) <= 2 ** 52;

// Whether `n` on line `i` is worked out exactly from values in `known`.
function derivation(n, i, { lines, values, tables, known, shapes }) {
  const own = values[i].nums;
  const shape = shapeOf(i, { lines, values, tables, shapes });
  // Arithmetic on the line or its table row, never with `n` itself as an operand, and not for a
  // one-digit value, which a sum of two small numbers on the line makes by chance.
  const operands = (list) => list.filter((x) => x !== n && known.has(x));
  const decimals = (String(n).split('.')[1] ?? '').length;
  const whole = !decimals && Number.isSafeInteger(n);
  // 1.1 + 2.2 is 3.3 but for the last bit of it.
  const is = (x) => (decimals ? Math.abs(x - n) < 1e-4 * 10 ** -decimals : x === n);
  const pairs = (list) => {
    if (whole && list.every(safeWhole)) {
      const set = new Set(list);
      // Twice the same figure takes two of it.
      for (const a of set) if (set.has(n - a) && (n - a !== a || list.indexOf(a) !== list.lastIndexOf(a)) || set.has(a - n)) return true;
      return false;
    }
    return list.some((a, i) => list.some((b, j) => i !== j && (is(a + b) || is(a - b)) || (decimals && Math.abs(a / b - n) < 0.5 * 10 ** -decimals)));
  };
  // The same test over the line's own values that are known and not `n`, without building them.
  const ownPairs = () => {
    for (const a of shape.ownSet) {
      if (a === n || !known.has(a)) continue;
      for (const b of [n - a, a - n]) if (b !== n && shape.ownSet.has(b) && known.has(b) && (b !== a || own.indexOf(a) !== own.lastIndexOf(a))) return true;
    }
    return false;
  };
  if (Math.abs(n) >= 10 || decimals) {
    const others = operands(own);
    if (whole && shape.ownWhole ? ownPairs() : pairs(others)) return true;
    if (others.length >= 2 && is(others.reduce((s, x) => s + x, 0))) return true;
    // The same row of a report table: its other cells.
    if (shape.rowNumbers && pairs(operands(shape.rowNumbers))) return true;
  }
  // A table above, or this one for its total row: a column sum, or a sum by a name the line names.
  // A body row of a table is no sum of its neighbours.
  for (const { col, sum, groups } of shape.sums) {
    if (col.some((x) => !known.has(x))) continue;
    if (is(sum) || groups.some(is)) return true;
  }
  // A total under a list: the first amount of each item above, or every amount of the item just
  // above.
  if (shape.total) {
    let sum = 0, count = 0;
    for (let k = i - 1; k >= 0 && /^\s*[-*]\s/.test(lines[k]); k--) {
      const first = values[k].nums.find((x) => known.has(x));
      if (first === undefined) continue;
      sum += first;
      count++;
      if (count >= 2 && is(sum)) return true;
    }
    const above = i > 0 ? values[i - 1].nums : [];
    if (above.length >= 2 && above.every((x) => known.has(x)) && is(above.reduce((s, x) => s + x, 0))) return true;
  }
  return false;
}

// Adds `check` to the listed entries that need no person and `unseen` to the others. `entries`
// are claimLines' lines; a verified line is known, a blocked one is never taken off.
export function judgeEntries({ text, entries, store }) {
  const lines = text.split('\n');
  const seen = observed(store);
  const values = lines.map(valuesOf);
  const tables = tablesOf(lines);
  const shapes = new Map();
  // Values a derivation may start from: anything an output shows, and the values of lines already
  // taken as machine-confirmed above.
  const known = new Set(seen.nums);
  const confirmed = new Set();
  const learn = (i) => { confirmed.add(i); for (const n of values[i].nums) known.add(n); };
  for (const entry of entries) if (entry.verdict === 'verified') learn(entry.line - 1);
  // The line names something particular — a key, a time, or a number of three digits or more (a
  // row of small numbers holds `46` by chance) — and its values stand in one output row with its
  // keys, or each value stands in a row that holds the line's first key (a file's size from `ls`,
  // its hash from `shasum`).
  const holds = (row, key) => key.every((w) => row.words.has(w));
  // A figure of three digits stands in one row by itself; it is that row's, and where the row has a name
  // in its columns (`강남,100`) the line that names another (`서초 매출은 100원`) says something else.
  const others = (row, names) => names.length > 0 && row.cells.size > 0 && !names.some((name) => row.cells.has(name));
  const anchored = (nums, stamps, keys, names) => {
    if (!keys.length && !stamps.length && !nums.some((n) => Math.abs(n) >= 100 || !Number.isInteger(n))) return false;
    if (seen.rows.some((row) => nums.every((n) => row.nums.has(n)) && stamps.every((s) => row.stamps.has(s)) && keys.every((k) => holds(row, k)) && !others(row, names))) return true;
    if (!keys.length || stamps.length) return false;
    // A small number must share its row with a larger value of the line as well.
    // Only for a file the line names first, and one that few rows name (`ls`, `shasum`, an
    // `exiftool` header): a code a chat mentions all along would lend any line its values.
    if (!/\.[A-Za-z]\w{0,4}$/.test(keys[0].at(-1))) return false;
    const mine = seen.rows.filter((row) => holds(row, keys[0]));
    if (mine.length > 10) return false;
    const big = (n) => Math.abs(n) >= 100 || !Number.isInteger(n);
    const strong = mine.filter((row) => nums.some((n) => big(n) && row.nums.has(n)));
    return nums.every((n) => (big(n) ? mine : strong).some((row) => row.nums.has(n)));
  };
  for (const entry of entries) {
    if (!entry.reason) continue;
    const i = entry.line - 1;
    const raw = lines[i] ?? '';
    if (entry.verdict === 'block') { entry.unseen = unseenOf(raw, values[i], seen); continue; }
    if (entry.rules?.some((rule) => rule === 'fact-text-differs' || rule === 'fact-readings-differ' || rule === 'evidence-table-unreadable' || rule === 'fact-timestamp-tag'
        || rule === 'fact-value-not-written' || rule === 'fact-assignment-unbound' || rule === 'fact-distinct-unbound'
        || rule === 'fact-claim-unbound' || rule === 'fact-difference-context')) continue;
    const { nums, stamps, quotes, keys } = values[i];
    const names = namesIn(values[i].plain, seen.cells);
    if (/^\s*#/.test(raw) || UNKNOWN.test(raw)) { entry.check = 'quiet'; continue; }
    const named = keys.every((k) => k.every((w) => seen.words.has(w)));
    if (!nums.length && !stamps.length) {
      const quoted = quotes.every((q) => seen.quotes.some((t) => t.includes(q.replace(/\s+/g, ' '))));
      if (named && quoted && !CONCLUSION.test(raw)) { entry.check = 'quiet'; continue; }
    } else if (named && anchored(nums, stamps, keys, names)) {
      entry.check = 'row';
      learn(i);
      continue;
    } else if (named) {
      // Each value is worked out (a result on the line may feed the next), or stands on a
      // confirmed line above, or the rest stand in one row.
      const here = new Set(known), done = new Set();
      for (let grew = true; grew;) {
        grew = false;
        for (const n of nums) {
          if (done.has(n) || !derivation(n, i, { lines, values, tables, known: here, shapes })) continue;
          done.add(n);
          here.add(n);
          grew = true;
        }
      }
      const rest = nums.filter((n) => !done.has(n));
      const onConfirmed = (n) => [...confirmed].some((k) => values[k].nums.includes(n));
      if ([...done].some((n) => Math.abs(n) >= 10 || !Number.isInteger(n)) && ((!stamps.length && rest.every(onConfirmed)) || anchored(rest, stamps, keys, names))) {
        entry.check = 'derived';
        learn(i);
        continue;
      }
    }
    entry.unseen = unseenOf(raw, values[i], seen);
    Object.assign(entry, unseenKind(entry, values[i], seen));
  }
}

// `script`: a table row or `name: figure` line whose figures a script of the conversation printed right
// after that name. That is no machine check (the script may count the wrong thing), but it is not a value
// nobody has seen either. It leaves the list, so it has to be certain: every word of the line stands in one
// printed line, a name among them and not only `합계`; the figures are the first that follow the names, in
// their order; and no record of the same width gives those names other figures. A value the script's code
// spells out was typed, and a script that reads the report back shows nothing. What is left on the list
// names only values no script printed.
const OWN_CLI = /\blazyel(?:\.mjs)?["']?\s+(?:evidence|report|finish)\b/;
const COUNTED_UNIT = /(?<=\d)\s?(?:원|건|개|명|줄|행|회|쪽|통)(?!\p{L})/gu;
const letters = (s) => (s.match(/[\p{L}\p{N}_][\p{L}\p{N}_-]*/gu) ?? []).filter((w) => /\p{L}/u.test(w));
const wordAt = (line, word) => { for (let k = line.indexOf(word); k >= 0; k = line.indexOf(word, k + 1)) if (!/[\p{L}\p{N}_-]$/u.test(line.slice(Math.max(0, k - 1), k)) && !/^[\p{L}\p{N}_-]/u.test(line.slice(k + word.length))) return k; return -1; };
const figuresIn = (s) => lineValues(s.replace(/['"`]/g, ' ')).numbers.map((n) => n.scaled ?? n.value);
const timesIn = (s) => [...s.matchAll(TIMES)].map(([m]) => m);
export function scriptEntries({ text, entries, store, report }) {
  const open = entries.filter((entry) => entry.reason && !entry.check && !entry.hint && entry.unseenKind !== 'differs' && (entry.verdict === 'advisory' || entry.verdict === 'unmarked'));
  const items = (store?.items ?? []).filter((item) => item.grade === 'processed' && item.text && !OWN_CLI.test(item.command ?? '') && !(report && (item.made ?? item.command ?? '').includes(report)));
  if (!open.length || !items.length) return;
  const lines = text.split('\n'), seen = observed(store);
  const outputs = items.map((item) => ({ ...observed({ items: [item] }, () => true), printed: item.text.split('\n').filter((l) => l.length < 4000), code: item.made ?? item.command ?? '' }));
  for (const o of outputs) o.typed = rowOf(o.code, null).nums;
  const all = { ...seen, nums: new Set(seen.nums), stamps: new Set(seen.stamps), words: new Set(seen.words), pairs: new Set(seen.pairs), units: seen.units };
  for (const o of outputs) for (const name of ['nums', 'stamps', 'words', 'pairs']) for (const v of o[name]) all[name].add(v);
  for (const entry of open) {
    const raw = lines[entry.line - 1] ?? '';
    if (scriptPrinted(raw, outputs)) { entry.check = 'script'; delete entry.unseen; delete entry.unseenKind; continue; }
    const v = valuesOf(raw);
    delete entry.unseenKind;
    entry.unseen = unseenOf(raw, v, all);
    Object.assign(entry, unseenKind(entry, v, all));
  }
}
function scriptPrinted(raw, outputs) {
  const line = withoutMarkers(raw).replace(/\*\*|__/g, '').replace(/−/g, '-').replace(/^\s*(?:[-*+]|\d+\.)\s+/, '');
  const row = /^\s*\|/.test(line);
  if (!row && !/^[^:]{1,60}:\s/u.test(line.replace(/`/g, '')) || judges(raw) || CONCLUSION.test(line)) return false;
  // Cells that say nothing (`-`) stand for nothing; a file is named without its folder by either.
  const said = (row ? cells(line).filter((c) => !/^[-–—]?$/.test(c)).join(' | ') : line).replace(/`/g, '').replace(/(?:[\p{L}\p{N}_.-]+\/)+/gu, '').replace(COUNTED_UNIT, ' ');
  const nums = figuresIn(said.replace(TIMES, ' ')), times = timesIn(said);
  const words = [...new Set(letters(said.replace(TIMES, ' ')))];
  if (!nums.length && !times.length || !words.some((w) => !TOTAL.test(w) && !GENERAL.test(w))) return false;
  const right = new Set(), wrong = new Set();
  for (const { printed, code, typed } of outputs) {
    for (const out of printed) {
      const at = words.map((w) => wordAt(out, w));
      if (at.includes(-1)) continue;
      const { figures, clocks } = record(out.slice(Math.max(...at.map((k, j) => k + words[j].length))), code);
      if (figures.length < nums.length || clocks.length < times.length) continue;
      const same = nums.every((n, k) => figures[k] === n) && times.every((t, k) => sameTime(t, clocks[k]));
      if (same && nums.some((n) => Math.abs(n) >= 100 && typed.has(n))) return false;
      (same ? right : wrong).add(`${figures.length}/${clocks.length}`);
    }
  }
  return right.size > 0 && ![...right].some((width) => wrong.has(width));
}
const GENERAL = /^(?:총|총액|총액은|소계|누계|평균|차액|차이|건수|개수|금액|발화|메시지|행|줄|수|값|전체|count|cnt|rows?|amount|value|n|KST|UTC)$/iu;
// What a printed line gives after a name: its figures and times up to the next word that is neither a unit nor
// one the script's code spells (a label): that is the next name.
function record(rest, code) {
  const text = rest.replace(COUNTED_UNIT, ' ');
  let end = text.length;
  const blank = text.replace(TIMES, (m) => ' '.repeat(m.length));
  for (const m of blank.matchAll(/[\p{L}\p{N}_][\p{L}\p{N}_-]*/gu)) if (/\p{L}/u.test(m[0]) && !/^(?:KST|UTC|None|null|True|False)$/i.test(m[0]) && wordAt(code, m[0]) < 0) { end = m.index; break; }
  return { figures: figuresIn(blank.slice(0, end)), clocks: timesIn(text.slice(0, end)) };
}
function sameTime(a, b) {
  const x = parseStamp(a);
  return Boolean(x) && rowOf(b, null).stamps.has(x.instant ?? x.key);
}

// The numbers, times, number-unit pairs and names of a line that no output holds in any spelling,
// as the report wrote them. A name is a capitalised or quoted word, or a code of letters and digits
// (`LK-730`, `SM-S918N`).
// Words that say a figure was worked out rather than read.
const WORKED_OUT = /합계|총합|총계|총액|총\s|소계|누계|차이|차액|격차|증감|평균|비율|비중|순(?:지급|반환|이익|수입|증가|매출|합)|\b(?:total|sum|subtotal|difference|average|mean|ratio|net)\b/iu;
const NINE_HOURS = 9 * 60 * 60 * 1000;
// Whether an output or the request holds this time on another clock (UTC and Korean time), or without
// its seconds: it was converted, not made up.
function convertedFrom(stamp, seen) {
  const parsed = parseStamp(stamp);
  if (!parsed?.key.includes(' ')) return false;
  const wall = zonedInstant(`${parsed.key}Z`);
  if (wall === null) return false;
  const clock = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
  const instants = parsed.ms !== undefined ? [parsed.ms] : [wall, wall - NINE_HOURS];
  const walls = parsed.ms !== undefined ? [clock(parsed.ms), clock(parsed.ms + NINE_HOURS)] : [clock(wall), clock(wall + NINE_HOURS), clock(wall - NINE_HOURS)];
  return instants.some((ms) => seen.stamps.has(`@${ms}`) || seen.stamps.has(`@${ms}/m`))
    || walls.some((w) => seen.stamps.has(w) || w.endsWith(':00') && seen.stamps.has(w.slice(0, 16)));
}
// What kind of value no output holds: `computed`, a figure on a line about a sum, a difference or a
// ratio, which nobody can look up; `converted`, nothing but times that stand there on another clock.
function unseenKind(entry, v, seen) {
  const figures = v.texts.filter((_, k) => !seen.nums.has(v.nums[k]));
  if (figures.length && WORKED_OUT.test(v.plain)) return { unseenKind: 'computed', unseen: figures };
  const times = v.stampTexts.filter((_, k) => !seen.stamps.has(v.stamps[k]));
  return times.length && times.length === entry.unseen.length && times.every((s) => convertedFrom(s, seen)) ? { unseenKind: 'converted' } : {};
}
function unseenOf(raw, v, seen) {
  const out = [];
  const add = (word) => { const shown = word.replace(HANGUL_END, '') || word; if (!out.includes(shown)) out.push(shown); };
  v.nums.forEach((n, k) => { if (!seen.nums.has(n)) add(v.texts[k]); });
  v.stamps.forEach((s, k) => { if (!seen.stamps.has(s)) add(v.stampTexts[k]); });
  for (const [, path, n] of withoutMarkers(raw).matchAll(LOCATION)) {
    if (!seen.words.has(`${path}:${n}`)) add(`${path}:${n}`);
  }
  const plain = v.plain;
  const quoted = new Set(v.quotes.flatMap((q) => [...q.matchAll(WORD)].map((w) => w[0])));
  for (const [word] of plain.matchAll(WORD)) {
    const bare = word.replace(HANGUL_END, '');
    const code = /\d/.test(bare) && /\p{L}/u.test(bare);
    if (!code && (/\d/.test(word) || (!/^[A-Z][a-z]/.test(word) && !quoted.has(word)))) continue;
    if (![...spellings(word)].some((form) => seen.words.has(form))) add(word);
  }
  let last = null;
  for (const match of plain.matchAll(WORD)) {
    if (last && /^[ \t]+$/.test(plain.slice(last.index + last[0].length, match.index)) && PLAIN_NUMBER.test(last[0]) && UNIT.test(match[0])
        && seen.units.has(match[0]) && ![...spellings(last[0])].some((form) => seen.pairs.has(`${form} ${match[0]}`))) add(`${last[0]} ${match[0]}`);
    last = match;
  }
  return out;
}
