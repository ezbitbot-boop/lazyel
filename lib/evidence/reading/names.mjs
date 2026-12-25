// The names a report line writes, against the names the evidence holds
// (docs/evidence-markers.md §4.5): another row's name, a name a letter off, another file.

import { one } from './markers.mjs';
import { plainText } from './line-figures.mjs';
import { isDigest } from './shown.mjs';
import { canon, number, text } from './values.mjs';

// Columns that hold running text rather than names.
export const PROSE_COLUMN = /^(?:text|body|message|content|line|memo|value|digest|본문|내용|메모)$/i;
export const isName = (v) => v.length >= 2 && v.length <= 40 && number(v) === null && !/^\d{4}-\d{2}-\d{2}|^\d{1,2}:\d{2}/.test(canon(v)) && /[\p{L}]/u.test(v) && !isDigest(v);

// The short values of the tables' name columns: who, where, which account, what state.
export function categorical(tables) {
  const out = new Set();
  for (const t of tables) {
    if (t.rows.length < 2) continue;
    for (const name of t.header ?? []) {
      if (PROSE_COLUMN.test(name)) continue;
      const values = new Set(t.rows.map((r) => text(r.fields[name])));
      if (values.size > 64) continue;
      for (const v of values) if (isName(v)) out.add(v);
    }
  }
  return out;
}

// What may follow a name in Korean: a title, particles, the copula.
const ENDING = /^(?:님|씨|측|쪽|들)?(?:께서|에게서|에게|에서|에|께|으로|로|까지|부터|보다|처럼|마다|만|도|과|와|이랑|랑|하고)?(?:은|는|이|가|을|를|의|도|만|이다|다|입니다|이며|이고|이었다|였다|인|이라|라고|이라고|뿐)?$/u;
const HANGUL = /^[가-힣]+/u;
// Where `word` stands in the line as a word of its own: [start, …].
export function placesOf(line, word) {
  const out = [];
  for (let i = line.indexOf(word); i !== -1; i = line.indexOf(word, i + 1)) {
    const before = line[i - 1] ?? ' ', rest = line.slice(i + word.length).replace(/^(?:번째|번|호)/u, (m) => (/\d$/.test(word) ? '' : m));
    if (/[\p{L}\p{N}_-]/u.test(before) || /^[\p{N}_]|^-[\p{L}\p{N}]/u.test(rest)) continue;
    const run = HANGUL.exec(rest)?.[0] ?? '';
    if (run ? ENDING.test(run) : !/^\p{L}/u.test(rest)) out.push(i);
  }
  return out;
}
export const wordIn = (line, word) => placesOf(line, word).length > 0;

// True when the line does not hold `value` and does hold text one or two letters off it: the
// same word misspelled is another word. A value the line does not try to write at all (a
// paraphrase, a translation) is left alone. `loose`: only letters and digits count, so that a
// name written without its spaces or slashes (`DateTimeOriginal` for `Date/Time Original`) is
// the same name. `known`: other names of the evidence, which are themselves and no near miss.
const stem = (w) => w.toLowerCase().replace(/(?:ments?|ing|als?|ions?|ed|s|d|e)$/, '').replace(/(.)\1$/, '$1');
export function misspelled(visible, value, { loose = false, known = [] } = {}) {
  const plain = loose ? (s) => plainText(s).replace(/[^\p{L}\p{N}]/gu, '') : plainText;
  const v = plain(value);
  const bare = (s) => plainText(s).replace(/[^\p{L}\p{N}]/gu, '');
  // `DateTimeOriginal` for `Date/Time Original`.
  if (bare(value).length > 5 && bare(visible).includes(bare(value)) && !gluedLatin(visible, value)) return false;
  if (v.length < 3 || v.length > 48 || !/\p{L}{2}/u.test(v) || number(value) !== null || /^\d{4}-\d{2}-\d{2}|^\d{1,2}:\d{2}/.test(canon(value))) return false;
  // Glued into a longer Latin word (`José Parks` for `José Park`) the value is not written.
  if (plain(visible).includes(v) && !gluedLatin(visible, value)) return false;
  let line = visible;
  for (const other of known) if (text(other) !== text(value) && other.length >= 2) line = line.replaceAll(other, ' \u0000 ');
  line = plain(line);
  const limit = v.length <= 5 ? 1 : 2;
  for (let size = v.length - 1; size <= v.length + 1; size += 1) {
    for (let at = 0; at + size <= line.length; at += 1) {
      // The two ends must agree with one end of the value, or every window near it would count.
      const window = line.slice(at, at + size);
      if (window[0] !== v[0] && window.at(-1) !== v.at(-1)) continue;
      // `refund` of `Refunded`: the same word in another form.
      if (distance(window, v, limit) <= limit && !(/^[a-z]+$/i.test(v) && stem(window) === stem(v))) return true;
    }
  }
  return false;
}
// The same for a short Korean name (`한가림` for `한가람`), which only a whole word can be: one
// letter off, the first letter kept.
export function namesake(visible, value, known, shownTo) {
  const v = text(value);
  if (!/^[가-힣]{3,6}$/u.test(v) || visible.includes(v)) return false;
  for (const [word] of visible.matchAll(/[가-힣]+/gu)) {
    const head = word.slice(0, v.length);
    if (head[0] !== v[0] || head.length !== v.length || !ENDING.test(word.slice(v.length)) || known.includes(head)) continue;
    if ([...head].filter((c, i) => c !== v[i]).length === 1 && (sharesSound(head, v) || v.length > 3 && !shownTo.seenWord(head))) return true;
  }
  return false;
}
// The letter that differs has two of its three parts in common: a slip, not another word.
function sharesSound(a, b) {
  const parts = (c) => { const n = c.charCodeAt(0) - 0xac00; return [Math.floor(n / 588), Math.floor(n % 588 / 28), n % 28]; };
  const i = [...a].findIndex((c, k) => c !== b[k]);
  const [x, y] = [parts(a[i]), parts(b[i])];
  return x.filter((p, k) => p === y[k]).length === 2;
}

// True where `value`, a name of two words or more, stands in the line only as part of a longer
// Latin word: a Latin letter right before or after it (`José Parks` for `José Park`). One word
// alone may take an ending (`transfers`).
export function gluedLatin(visible, value) {
  const v = text(value);
  if (!/\S\s+\S/.test(v) || !/^[A-Za-zÀ-ɏ]|[A-Za-zÀ-ɏ]$/.test(v)) return false;
  const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const found = [...text(visible).matchAll(new RegExp(escaped, 'giu'))];
  const latin = /[A-Za-zÀ-ɏ]/;
  return found.length > 0 && found.every((m) => {
    const before = m.input[m.index - 1] ?? '', after = m.input[m.index + m[0].length] ?? '';
    return latin.test(v[0]) && latin.test(before) || latin.test(v.at(-1)) && latin.test(after);
  });
}

// Edit distance, given up once it passes `limit`.
export function distance(a, b, limit) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    let least = i;
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (next[j] < least) least = next[j];
    }
    if (least > limit) return limit + 1;
    row = next;
  }
  return row[b.length];
}

export const DATA_FILE = /\.(?:csv|tsv|txt|jsonl?|log|db|sqlite3?|xml|ya?ml|html?|pdf|jpe?g|png)$/i;
// A data file's name inside running text, however the names are strung together (`a.txt,b.csv`).
const NAMED_FILE = /(?<![\p{L}\p{N}_])[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,200}?\.(?:csv|tsv|txt|jsonl?|log|db|sqlite3?|xml|ya?ml|html?|pdf|jpe?g|png)(?![A-Za-z0-9])/giu;

const leaf = (path) => plainText(String(path).replaceAll('\\', '/').split('/').pop());
const fileOf = (item) => (item.tool === 'read' || item.tool === 'search' ? [item.path] : item.operands).filter((p) => p && DATA_FILE.test(p)).map(leaf);
// The data files the markers' evidence was read from, by name.
function filesUnder(markers, store, before) {
  const covered = new Set();
  for (const marker of markers) {
    for (const ref of (one(marker, 'src') ?? '').split(',')) {
      const found = store.find(ref.trim(), before);
      if (found.item) for (const file of fileOf(found.item)) covered.add(file);
    }
  }
  return covered;
}
// Whether the line names a data file its markers do not stand on and none they do. `rows`: the
// rows they chose, which may say their own file (`grep -n` over several).
export function wrongFile(visible, markers, rows, store, before) {
  const named = (visible.match(NAMED_FILE) ?? []).map(leaf);
  if (!named.length) return false;
  const own = rows.map((r) => r.file).filter(Boolean).map(leaf);
  const files = own.length && own.length === rows.length ? new Set(own) : filesUnder(markers, store, before);
  const rawNames = new Set(
    (own.length && own.length === rows.length
      ? rows.map((r) => r.file).filter(Boolean)
      : markers.flatMap((m) => (one(m, 'src') ?? '').split(',').flatMap((ref) => {
        const found = store.find(ref.trim(), before);
        return found.item ? (found.item.tool === 'read' || found.item.tool === 'search' ? [found.item.path] : found.item.operands).filter((p) => p && DATA_FILE.test(p)) : [];
      }))).map((p) => String(p).replaceAll('\\', '/').split('/').pop().trim()),
  );
  if ([...rawNames].some((rn) => rn.includes(' ') && wordIn(visible, rn))) return false;
  const cells = rows.flatMap((r) => Object.values(r.fields)).map(plainText);
  // Another name for a file of the same kind; a name that stands in the evidence is a value.
  const kind = (file) => file.replace(/^.*\./, '');
  return files.size > 0 && !named.some((file) => files.has(file) || cells.some((cell) => cell.includes(file)))
    && named.some((file) => [...files].some((f) => kind(f) === kind(file)));
}

// Whether the line names a data file its markers do not stand on and no cell holds.
export function otherFile(visible, markers, rows, store, before) {
  const files = new Set([...rows.map((r) => r.file).filter(Boolean).map(leaf), ...filesUnder(markers, store, before)]), cells = rows.flatMap((r) => Object.values(r.fields)).map(plainText);
  return files.size > 0 && (visible.match(NAMED_FILE) ?? []).map(leaf).some((file) => !files.has(file) && !cells.some((cell) => cell.includes(file)));
}

// A code of the evidence's own shape (`A-2211` beside `A-2210`, a phone number) that nothing the
// conversation was shown holds.
const CODE = /(?<![\p{L}\p{N}_./-])(?:[A-Za-z]{1,6}-?\d{2,8}(?:-\d{2,8})*|\d{2,4}-\d{3,4}-\d{4}|[A-Za-z]{1,6}(?:-[A-Za-z0-9]{1,8}){1,3})(?![A-Za-z0-9_]|-\w|\.\w)/gu;
const shapeOf = (code) => code.replace(/\d/g, '9').replace(/[A-Z]/g, 'A').replace(/[a-z]/g, 'a');
export function strangeCode(visible, cells, shownTo) {
  const shapes = new Set(cells.flatMap((cell) => text(cell).match(CODE) ?? []).filter((code) => /\d/.test(code)).map(shapeOf));
  if (!shapes.size) return false;
  const own = new Set(cells.map((cell) => text(cell)));
  return (visible.match(CODE) ?? []).some((code) => /\d/.test(code) && !/^(?:SHA|MD|CRC|UTF|ISO|AES|RSA|MP|RFC)-?\d+$/i.test(code) && !own.has(code) && shapes.has(shapeOf(code)) && !shownTo.seenWord(code));
}
