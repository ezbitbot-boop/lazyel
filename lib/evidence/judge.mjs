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

import { KO_UNITS, canon, koNumber, lineValues } from './values.mjs';

export const MARKER_TEXT = /\[(?:fact-table|fact|verdict)\b[^\]]*\]|\[source:[^\]\n]*\]/g;
// The lines the evidence check (check.mjs §7) reads as saying what was not checked.
const UNKNOWN = /미확인|확인하지\s*못|확인\s*불가|확인되지\s*않|알\s*수\s*없|not verified|unverified|could not (?:verify|confirm|determine)|not confirmed|unable to (?:verify|confirm|determine)/iu;
const CONCLUSION = /조작|위조|변조|날조|합성|원본|동일|일치|결론|판정|단정|틀림없|tamper|forg|manipulat|identical|original|genuine|fake/i;

const pad = (n) => String(n).padStart(2, '0');
const KO_AMOUNT = new RegExp(`(?:\\d[\\d,.]*\\s*${KO_UNITS}\\s*)+(?:\\d[\\d,]*)?\\s*원?`, 'gu');
// A comma groups thousands only before three digits: `7001,45000` in a CSV row is two numbers.
const DIGITS = /-?(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?/g;
const ISO_STAMP = /\d{4}[-./]\d{1,2}[-./]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?/g;
const KO_CLOCK = /(?:오전|오후)\s*\d{1,2}(?::|시\s*)\d{2}분?(?::\d{2})?/gu;
const CLOCK = /(?<![\d:])\d{1,2}:\d{2}(?::\d{2})?(?![\d:])/g;
const DAY = /(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/u;
// `path:line:` before a line of `rg -n`/`grep -n` output.
const NUMBERED = /^((?:[A-Za-z]:)?[^:\n]*[^:\n\s]):(\d+):/;
// Runs of letters and digits joined by . , : - / , and their parts split at , / : .
const WORD = /[\p{L}\p{N}]+(?:[.,:\-/][\p{L}\p{N}]+)*/gu;
const HANGUL_END = /\p{Script=Hangul}+$/u;
const UNIT = /^[A-Za-z]{1,5}$/;
const PLAIN_NUMBER = /^\d+(?:[.,]\d+)*$/;
const leaf = (path) => String(path).replaceAll('\\', '/').split('/').pop();

// One spelling for a time stamp, `YYYY-MM-DD HH:MM[:SS]` or a part of it.
function stampKey(stamp) {
  return canon(stamp).replace(/(^|\s)(\d):(\d{2})/, (_, lead, h, m) => `${lead}0${h}:${m}`).replace(/\s+/g, ' ').trim();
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
function rowOf(line, day) {
  const nums = new Set(), stamps = new Set();
  for (const m of line.matchAll(KO_AMOUNT)) { const v = koNumber(m[0].trim()); if (v !== null) nums.add(v); }
  for (const m of line.matchAll(DIGITS)) { const v = Number(m[0].replace(/,/g, '')); if (Number.isFinite(v)) { nums.add(v); nums.add(Math.abs(v)); } }
  for (const m of line.matchAll(ISO_STAMP)) stampForms(stampKey(m[0]), stamps);
  for (const m of line.matchAll(KO_CLOCK)) { const t = stampKey(m[0]); stampForms(t, stamps); if (day) stampForms(`${day} ${t}`, stamps); }
  for (const m of line.matchAll(CLOCK)) { const t = stampKey(m[0]); stampForms(t, stamps); if (day) stampForms(`${day} ${t}`, stamps); }
  return { nums, stamps, words: addWords(line, new Set()) };
}
const dayOf = (line) => {
  const m = /^\s*-{3,}/.test(line) && DAY.exec(line);
  return m ? `${m[1]}-${pad(m[2])}-${pad(m[3])}` : null;
};

// Every row the primary outputs and the request hold, and every word and number-unit pair in them.
function observed(store) {
  const rows = [], words = new Set(), pairs = new Set(), units = new Set(), quotes = [];
  const items = (store?.items ?? []).filter((item) => item.grade === 'primary' && item.text);
  // The date a line of a file read stands under, for the same line quoted by `rg -n` elsewhere.
  const days = new Map();
  for (const item of items.filter((i) => i.tool === 'read')) {
    let day = null;
    item.text.split('\n').forEach((line, i) => { day = dayOf(line) ?? day; if (day) days.set(`${leaf(item.path)}:${(item.first ?? 1) + i}`, day); });
  }
  const texts = [...items.map((item) => ({ item, text: item.text })), { item: null, text: String(store?.request ?? '') }];
  for (const { item, text } of texts) {
    quotes.push(text.replace(/\s+/g, ' '));
    let day = null;
    text.split('\n').forEach((line, i) => {
      const sep = dayOf(line);
      if (sep) { day = sep; return; }
      const numbered = NUMBERED.exec(line);
      const row = rowOf(line, numbered ? days.get(`${leaf(numbered[1])}:${numbered[2]}`) ?? null : day);
      // A line of a whole file read is that file's line: its number is a value of the row.
      if (item?.tool === 'read' && !item.partial) row.nums.add((item.first ?? 1) + i);
      if (numbered) row.nums.add(Number(numbered[2]));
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
  return { rows, nums, stamps, words, pairs, units, quotes };
}

// A report line as values: numbers (만·억 applied), stamps, quotes, and keys, in the order they
// stand: codes of letters and digits (`LK-730`, a hash) and names in backticks (`hr_kim`, a file,
// by its last part), which say what row a value belongs to. A key is the words it is made of.
function valuesOf(raw) {
  const plain = raw.replace(MARKER_TEXT, ' ');
  const v = lineValues(plain.replace(/\*\*|__/g, ''));
  const found = [];
  for (const m of plain.matchAll(WORD)) { const bare = m[0].replace(HANGUL_END, ''); if (/\d/.test(bare) && /\p{L}/u.test(bare)) found.push({ at: m.index, key: [bare] }); }
  for (const m of plain.matchAll(/`([^`\s]+)`/g)) {
    if (!/^[\p{L}\p{N}_.@/\\-]+$/u.test(m[1]) || !/\p{L}/u.test(m[1])) continue;
    const words = [...leaf(m[1]).matchAll(WORD)].map((w) => w[0]).filter((w) => /\p{L}/u.test(w));
    if (words.length) found.push({ at: m.index, key: words });
  }
  const keys = [];
  for (const { key } of found.sort((a, b) => a.at - b.at)) if (!keys.some((k) => key.every((w) => k.includes(w)))) keys.push(key);
  return { nums: v.numbers.map((n) => n.scaled ?? n.value), texts: v.numbers.map((n) => n.text), stamps: v.stamps.map(stampKey), stampTexts: v.stamps, quotes: v.quotes, keys };
}

const cells = (raw) => raw.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.replace(/\*\*|__|`/g, '').trim());
function cellNumber(cell) {
  const k = koNumber(cell);
  if (k !== null) return k;
  const m = /^[-+−]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/.exec(cell.replace(/\s*(?:원|건|행|명|개|회|줄)$/u, ''));
  return m && m[0].length === cell.replace(/\s*(?:원|건|행|명|개|회|줄)$/u, '').length ? Number(m[0].replace(/[,+]/g, '').replace('−', '-')) : null;
}
const TOTAL = /합계|총계|총합|총\s?차이|전체|\btotal\b|\bsum\b/i;
function tablesOf(lines) {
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

// Whether `n` on line `i` is worked out exactly from values in `known`.
function derivation(n, i, { lines, values, tables, known }) {
  const own = values[i].nums;
  // Arithmetic on the line or its table row, never with `n` itself as an operand, and not for a
  // one-digit value, which a sum of two small numbers on the line makes by chance.
  const operands = (list) => list.filter((x) => x !== n && known.has(x));
  const others = operands(own.filter((x, k) => k !== own.indexOf(n)));
  const decimals = (String(n).split('.')[1] ?? '').length;
  const pairs = (list) => list.some((a) => list.some((b) => a + b === n || a - b === n || (decimals && Math.abs(a / b - n) < 0.5 * 10 ** -decimals)));
  if (Math.abs(n) >= 10 || decimals) {
    if (pairs(others)) return true;
    if (others.length >= 2 && others.reduce((s, x) => s + x, 0) === n) return true;
    // The same row of a report table: its other cells.
    const own_t = tables.find((t) => t.rows.some((r) => r.i === i));
    if (own_t && pairs(operands(own_t.rows.find((r) => r.i === i).c.map(cellNumber).filter((x) => x !== null)))) return true;
  }
  // A table above, or this one for its total row: a column sum, or a sum by a name the line names.
  // A body row of a table is no sum of its neighbours.
  const raw = lines[i];
  for (const t of tables) {
    if (t.start > i || (t.end >= i && !TOTAL.test(t.rows.find((r) => r.i === i)?.c[0] ?? ''))) continue;
    const body = t.rows.filter((r) => r.i !== i && !TOTAL.test(r.c[0] ?? '') && r.c.some((c) => c));
    if (!body.length) continue;
    const width = Math.max(...body.map((r) => r.c.length));
    for (let c = 0; c < width; c++) {
      const col = body.map((r) => cellNumber(r.c[c] ?? ''));
      if (col.some((x) => x === null || !known.has(x))) continue;
      if (col.reduce((s, x) => s + x, 0) === n) return true;
      for (let g = 0; g < width; g++) {
        const names = new Set(body.map((r) => r.c[g]).filter((x) => x && cellNumber(x) === null && raw.includes(x)));
        for (const name of names) {
          const rows = body.filter((r) => r.c[g] === name);
          if (rows.reduce((s, r) => s + cellNumber(r.c[c]), 0) === n) return true;
        }
      }
    }
  }
  // A total under a list: the first amount of each item above, or every amount of the item just
  // above.
  if (TOTAL.test(raw)) {
    let sum = 0, count = 0;
    for (let k = i - 1; k >= 0 && /^\s*[-*]\s/.test(lines[k]); k--) {
      const first = values[k].nums.find((x) => known.has(x));
      if (first === undefined) continue;
      sum += first;
      count++;
      if (count >= 2 && sum === n) return true;
    }
    const above = i > 0 ? values[i - 1].nums : [];
    if (above.length >= 2 && above.every((x) => known.has(x)) && above.reduce((s, x) => s + x, 0) === n) return true;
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
  const anchored = (nums, stamps, keys) => {
    if (!keys.length && !stamps.length && !nums.some((n) => Math.abs(n) >= 100 || !Number.isInteger(n))) return false;
    if (seen.rows.some((row) => nums.every((n) => row.nums.has(n)) && stamps.every((s) => row.stamps.has(s)) && keys.every((k) => holds(row, k)))) return true;
    if (!keys.length) return false;
    // A small number must share its row with a larger value or a time of the line as well.
    // Only for a file the line names first, and one that few rows name (`ls`, `shasum`, an
    // `exiftool` header): a code a chat mentions all along would lend any line its values.
    if (!/\.[A-Za-z]\w{0,4}$/.test(keys[0].at(-1))) return false;
    const mine = seen.rows.filter((row) => holds(row, keys[0]));
    if (mine.length > 10) return false;
    const big = (n) => Math.abs(n) >= 100 || !Number.isInteger(n);
    const strong = mine.filter((row) => nums.some((n) => big(n) && row.nums.has(n)) || stamps.some((s) => row.stamps.has(s)));
    return nums.every((n) => (big(n) ? mine : strong).some((row) => row.nums.has(n))) && stamps.every((s) => mine.some((row) => row.stamps.has(s)));
  };
  for (const entry of entries) {
    if (!entry.reason) continue;
    const i = entry.line - 1;
    const raw = lines[i] ?? '';
    if (entry.verdict === 'block') { entry.unseen = unseenOf(raw, values[i], seen); continue; }
    const { nums, stamps, quotes, keys } = values[i];
    if (/^\s*#/.test(raw) || UNKNOWN.test(raw)) { entry.check = 'quiet'; continue; }
    const named = keys.every((k) => k.every((w) => seen.words.has(w)));
    if (!nums.length && !stamps.length) {
      const quoted = quotes.every((q) => seen.quotes.some((t) => t.includes(q.replace(/\s+/g, ' '))));
      if (named && quoted && !CONCLUSION.test(raw)) { entry.check = 'quiet'; continue; }
    } else if (named && anchored(nums, stamps, keys)) {
      entry.check = 'row';
      learn(i);
      continue;
    } else if (named) {
      // Each value is worked out (a result on the line may feed the next), or stands on a
      // confirmed line above, or the rest stand in one row.
      const here = new Set(known), worked = [];
      for (let grew = true; grew;) {
        grew = false;
        for (const n of nums) {
          if (worked.includes(n) || !derivation(n, i, { lines, values, tables, known: here })) continue;
          worked.push(n);
          here.add(n);
          grew = true;
        }
      }
      const rest = nums.filter((n) => !worked.includes(n));
      const onConfirmed = (n) => [...confirmed].some((k) => values[k].nums.includes(n));
      if (worked.some((n) => Math.abs(n) >= 10 || !Number.isInteger(n)) && stamps.every((s) => seen.stamps.has(s)) && (rest.every(onConfirmed) || anchored(rest, stamps, keys))) {
        entry.check = 'derived';
        learn(i);
        continue;
      }
    }
    entry.unseen = unseenOf(raw, values[i], seen);
  }
}

// The numbers, times, number-unit pairs and names of a line that no output holds in any spelling,
// as the report wrote them. A name is a capitalised or quoted word, or a code of letters and digits
// (`LK-730`, `SM-S918N`).
function unseenOf(raw, v, seen) {
  const out = [];
  const add = (word) => { const shown = word.replace(HANGUL_END, '') || word; if (!out.includes(shown)) out.push(shown); };
  v.nums.forEach((n, k) => { if (!seen.nums.has(n)) add(v.texts[k]); });
  v.stamps.forEach((s, k) => { if (!seen.stamps.has(s)) add(v.stampTexts[k]); });
  const plain = raw.replace(MARKER_TEXT, ' ');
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
