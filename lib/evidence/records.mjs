// Evidence text read into rows and columns (docs/evidence-markers.md §3). A table is
// { label, header, rows: [{ n, fields }] }: `n` is what a marker's `row=` names (the file's line
// number for a file, the data row counted from 1 for command output), `fields` maps a column name
// to the cell as written. Nothing here interprets prose; a shape that is not recognised becomes
// lines.

const CELLS_MAX = 200000;

// One line break per line: a terminal turns the `\r\n` a program prints into `\r\r\n`. A page
// break ends a line too.
export const clean = (text) => String(text ?? '').replace(/\r+\n|\r|\f/g, '\n');

// A result printed without its header (no `-header`, or `-header -csv`, where sqlite3 drops it)
// takes its column names from the statement that made it: `hint.selects` holds each statement's
// SELECT list. `selected`: the one list of that width; `headed`: the row is such a list's names.
const plainName = (name) => String(name).replace(/\s+/g, '').replace(/["`[\]]/g, '').toLowerCase();
function selected(hint, width) {
  const fits = (hint?.selects ?? []).filter((names) => names.length === width);
  return fits.length && fits.every((names) => names.join('\u0000') === fits[0].join('\u0000')) ? fits[0] : null;
}
const headed = (cells, hint) => (hint?.selects ?? []).some((names) => names.length === cells.length && cells.some((cell, c) => plainName(cell) === plainName(names[c])));
// Header and data rows of a delimited result. Under names taken from the statement the cells
// keep their plain names `c1`, `c2` … as well; a result of one unnamed column is text a line a
// row (a schema, a list of names), so its cell is `line` too.
function headerOf(first, hint) {
  const names = selected(hint, first.length);
  // Only a statement with a list of this width can say that the first row is not its header. A
  // quoted constant alone is a label some statement printed, header and all.
  const label = first.length === 1 && /^['"]/.test(first[0].trim());
  const printed = Boolean(hint?.header) && (label || !(hint?.selects ?? []).some((list) => list.length === first.length) || headed(first, hint));
  const header = printed ? first : names ?? first.map((_, c) => `c${c + 1}`);
  const text = !printed && !names && first.length === 1;
  const fields = (cells) => ({
    ...(!printed && names ? Object.fromEntries(cells.map((cell, c) => [`c${c + 1}`, cell ?? ''])) : {}),
    ...(text ? { line: cells[0] ?? '' } : {}),
    ...Object.fromEntries(header.map((h, c) => [h, cells[c] ?? ''])),
  });
  return { header, printed, fields };
}
const table = (rows, header = null, label = '', kind = 'table') => ({ label, header, rows, kind });
const row = (n, fields) => ({ n, fields });

// --- files -----------------------------------------------------------------------------------

const KAKAO_DAY = /^-{3,}\s*(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일[^-]*-{3,}\s*$/u;
const KAKAO_LINE = /^\[([^\]\n]{1,80})\] \[(오전|오후) (\d{1,2}):(\d{2})\] (.*)$/u;
const KAKAO_DATED = /^(\d{4})년 (\d{1,2})월 (\d{1,2})일 (오전|오후) (\d{1,2}):(\d{2}), ([^:\n]{1,80}?) : (.*)$/u;
const pad = (n) => String(n).padStart(2, '0');
const hour24 = (half, h) => (half === '오전' || half === 'AM' ? Number(h) % 12 : (Number(h) % 12) + 12);

function kakao(lines) {
  const rows = [];
  let day = null, last = null;
  for (const [i, line] of lines.entries()) {
    const sep = KAKAO_DAY.exec(line);
    if (sep) {
      day = `${sep[1]}-${pad(sep[2])}-${pad(sep[3])}`;
      last = null;
      continue;
    }
    const m = KAKAO_LINE.exec(line), d = m ? null : KAKAO_DATED.exec(line);
    if (m || d) {
      const date = d ? `${d[1]}-${pad(d[2])}-${pad(d[3])}` : day;
      const [half, h, min, sender, text] = d ? [d[4], d[5], d[6], d[7], d[8]] : [m[2], m[3], m[4], m[1], m[5]];
      const fields = { sender, time: `${half} ${Number(h)}:${min}`, text };
      if (date) Object.assign(fields, { date, at: `${date} ${pad(hour24(half, h))}:${min}` });
      last = row(i + 1, fields);
      rows.push(last);
    } else if (last && line.trim()) {
      // The app's own notices are no one's words.
      if (/^.{1,80}님(?:이|을)\s.{0,60}?(?:들어왔습니다|나갔습니다|초대했습니다|내보냈습니다)\.?$/u.test(line.trim())) { last = null; continue; }
      last.fields.text += `\n${line}`;
    }
  }
  return rows.length ? table(rows, ['sender', 'time', 'text', 'date', 'at'], '', 'chat') : null;
}

const WHATSAPP = /^(?:\[(\d{1,2}[/.]\d{1,2}[/.]\d{2,4}),? (\d{1,2}:\d{2}(?::\d{2})?(?:\s?[APap]\.?[Mm]\.?)?)\]|(\d{1,2}[/.]\d{1,2}[/.]\d{2,4}),? (\d{1,2}:\d{2}(?::\d{2})?(?:\s?[APap]\.?[Mm]\.?)?) -) ([^:\n]{1,80}?): (.*)$/u;
const WHATSAPP_KO = /^(\d{4}|\d{2}(?=\.\s*\d{1,2}\.\s*\d{1,2}\.,?\s+오[전후]))\.\s*(\d{1,2})\.\s*(\d{1,2})\.?,?\s+((?:오[전후]\s*)?(\d{1,2}):([0-5]\d)(:[0-5]\d)?)(\]| -) ([^:\n]{1,80}?): (.*)$/u;

function whatsapp(lines) {
  const rows = [];
  let last = null;
  for (const [i, line] of lines.entries()) {
    const cleanLine = line.replace(/^\u200e/, '');
    const ko = WHATSAPP_KO.exec(cleanLine.replace(/^\[/, ''));
    const m = ko ? null : WHATSAPP.exec(cleanLine);
    if (ko && cleanLine.startsWith('[') === (ko[8] === ']')) {
      const [, year, month, day, time, h, min, sec, , sender, message] = ko;
      const half = /^오[전후]/.exec(time)?.[0];
      if (+month < 1 || +month > 12 || +day < 1 || +day > 31 || (half ? +h < 1 || +h > 12 : +h > 23)) return null;
      const date = `${year.length === 2 ? `20${year}` : year}-${pad(month)}-${pad(day)}`;
      const at = `${date} ${pad(half ? hour24(half, h) : h)}:${min}${sec ?? ''}`;
      last = row(i + 1, { sender, date, time, at, text: message });
      rows.push(last);
    } else if (m) {
      last = row(i + 1, { sender: m[5], time: (m[2] ?? m[4]).replace(/\u202f/g, ' '), text: m[6], date: m[1] ?? m[3] });
      rows.push(last);
    } else if (last && line.trim()) last.fields.text += `\n${line}`;
  }
  if ((rows.length < 2 && !rows[0]?.fields.at) || rows.length < lines.filter((l) => l.trim()).length / 2) return null;
  // Day and month order is fixed for the file only when some date settles it.
  const parts = rows.map((r) => r.fields.at ? [] : r.fields.date.split(/[/.]/).map(Number));
  const dayFirst = parts.some(([a]) => a > 12), monthFirst = parts.some(([, b]) => b > 12);
  if (dayFirst !== monthFirst) {
    for (const [k, r] of rows.entries()) {
      const [a, b, y] = parts[k];
      if (y === undefined) continue;
      const [d, mo] = dayFirst ? [a, b] : [b, a];
      const [, hour, minutes, half] = /^(\d{1,2}):(\d{2}(?::\d{2})?)\s?([APap])?/.exec(r.fields.time);
      const h = half ? hour24(half.toUpperCase() === 'A' ? 'AM' : 'PM', hour) : Number(hour);
      r.fields.at = `${y < 100 ? 2000 + y : y}-${pad(mo)}-${pad(d)} ${pad(h)}:${minutes}`;
    }
  }
  return table(rows, ['sender', 'time', 'text', 'date', 'at'], '', 'chat');
}

// RFC 4180 records with the physical line each one starts on.
export function delimited(text, delimiter = ',') {
  const out = [];
  let cells = [], cell = '', quoted = false, line = 1, start = 1, any = false;
  const push = () => { cells.push(cell); cell = ''; };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (c === '"') quoted = false;
      else { cell += c; if (c === '\n') line += 1; }
    } else if (c === '"' && !cell) { quoted = true; any = true; }
    else if (c === delimiter) { push(); any = true; }
    else if (c === '\n') {
      push();
      if (any || cells.some((v) => v)) out.push({ line: start, cells });
      cells = []; any = false; line += 1; start = line;
    } else { cell += c; any = true; }
  }
  if (quoted) out.open = true;
  else if (any || cell) { push(); out.push({ line: start, cells }); }
  return out;
}

function alternateDelimiter(heading) {
  // Separators inside a quoted label are data. Doubled quotes split the
  // label into adjacent quoted spans, so neither span contributes a separator.
  const outside = heading.replace(/"[^"]*"/g, '');
  return !outside.includes(',') && [';', '\t'].find(d => outside.includes(d));
}

// A CSV file that is not the same cells in every row: an unquoted comma in a memo, a column without
// a name (`,id,amount`), a name used twice, one column. It is still read by its columns, never as text
// lines, where its heading would count as a record. `counts`: other numbers of records it may be said
// to hold (its lines, heading and all); `unsure`: whether the first row is a heading cannot be told;
// `uneven`: some rows (`odd`) do not line up with the heading; `plain`: the file line by line, for a
// marker on `line`.
function looseCsv(text, delimiter, lines) {
  const other = delimiter === ',' && alternateDelimiter(lines[0] ?? '');
  if (other) return csv(text, other, true);
  const records = delimited(text, delimiter);
  if (records.length < 2) return null;
  const [head, ...data] = records;
  const width = head.cells.length, odd = data.filter((r) => r.cells.length !== width).length;
  if (odd > data.length / 2) return null;
  const names = head.cells.map((h, c) => h.trim() || `c${c + 1}`);
  const rows = data.map((r) => Object.assign(row(r.line, Object.fromEntries(names.map((h, c) => [h, r.cells[c] ?? '']))), r.cells.length === width ? {} : { odd: true }));
  const t = table(rows, [...new Set(names)], '', 'csv');
  const twice = names.filter((h, c) => names.indexOf(h) !== c);
  if (twice.length) t.cutColumns = new Set(twice);
  if (odd || records.open) t.uneven = true;
  if (records.open || width === 1 && !(!/\d/.test(names[0]) && data.every((r) => /\d/.test(r.cells[0])))) t.unsure = true;
  t.counts = [rows.length + 1, lines.length, lines.length - 1];
  t.plain = plain(lines);
  return t;
}

function csv(text, delimiter, known = false, cut = false) {
  const nl = text.indexOf('\n');
  if (!(nl < 0 ? text : text.slice(0, nl)).includes(delimiter)) return null;
  const records = delimited(text, delimiter);
  if (records.length < (known ? 1 : 2) || records.open && !cut) return null;
  const header = records[0].cells.map((h) => h.trim());
  if (header.length < 2 || new Set(header).size !== header.length || header.some((h) => !h)) return null;
  if (records.slice(1).some((r) => r.cells.length !== header.length)) return null;
  return table(records.slice(1).map((r) => row(r.line, Object.fromEntries(header.map((h, c) => [h, r.cells[c]])))), header, '', 'csv');
}
// A file that is not called CSV and reads like one. A log line with one comma of its own in every line
// (`2026-03-02 10:00:01,123 ERROR …`, as Python writes them) has no heading: names start with a letter and
// hold no clock. A marker on `line` still finds the text.
function guessedCsv(text, lines) {
  const t = csv(text, ',');
  if (!t || t.header.some((h) => !/^[\p{L}_#"'(][^:]*$/u.test(h))) return null;
  t.plain = plain(lines);
  return t;
}

const flat = (value, prefix, out) => {
  for (const [k, v] of Object.entries(value)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, key, out);
    else out[key] = v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
  return out;
};
const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);

// JSON.parse rounds a number past what a double holds (a 19-digit message id). Such a number is read
// as the text it is written with; `decimal` compares it exactly.
const JSON_TOKEN = /"[^"\\]*(?:\\.[^"\\]*)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/gs;
export const parseExact = (source) => JSON.parse(/\d[\d.]{15}/.test(source)
  ? source.replace(JSON_TOKEN, (t) => (t[0] !== '"' && !/[eE]/.test(t) && t.replace(/\D/g, '').length > 15 ? `"${t}"` : t)) : source);

function jsonRows(text, lines) {
  const body = text.trim();
  if (body.startsWith('[')) {
    try {
      const list = parseExact(body);
      if (Array.isArray(list) && list.length && list.every(isObject)) {
        const rows = list.map((v, i) => row(i + 1, flat(v, '', {})));
        return table(rows, [...new Set(rows.flatMap((r) => Object.keys(r.fields)))], '', 'json');
      }
    } catch { /* not one JSON value */ }
    return null;
  }
  if (!body.startsWith('{')) return null;
  const rows = [];
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) continue;
    try {
      const v = parseExact(line);
      if (!isObject(v)) return null;
      rows.push(row(i + 1, flat(v, '', {})));
    } catch { return null; }
  }
  return rows.length ? table(rows, [...new Set(rows.flatMap((r) => Object.keys(r.fields)))], '', 'json') : null;
}

const plain = (lines, first = 1) => table(lines.map((line, i) => row(first + i, { line })).filter((r) => r.fields.line.trim()), ['line'], '', 'lines');

export const partDelimiter = (path, heading) => (/\.tsv$/i.test(path) ? '\t' : alternateDelimiter(heading) || ',');
// How many lines the record goes on for that `text` begins in, inside a quoted cell; 0 where the cell never ends.
function recordsAfter(text, delimiter) {
  const records = delimited(`"${text}`, delimiter);
  return !records.length ? 0 : (records[1]?.line ?? text.replace(/\n$/, '').split('\n').length + 1) - 1;
}

// One table for a file that was read. `first` is the file line the text starts on.
// `cut`: the host clipped the text, so a quotation left open is its last record, dropped as clipped.
// `inside`: whether the part begins in the middle of a quoted cell, null where what stands before it was not read.
export function fileTable(path, body, first = 1, heading = '', cut = false, inside = false) {
  // A byte order mark some editors leave at the head of a file is no part of its first cell.
  const text = clean(body).replace(/^\uFEFF/, '');
  if (text.length > 2 * 1024 * 1024) return null;
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const ext = /\.([a-z0-9]+)$/i.exec(path ?? '')?.[1]?.toLowerCase();
  const shift = (t) => {
    if (t && first !== 1) for (const r of t.rows) r.n += first - 1;
    return t;
  };
  if (first === 1 || ext === 'jsonl' && text.trimStart().startsWith('{')) {
    if (ext === 'csv' || ext === 'tsv') { const t = csv(text, ext === 'tsv' ? '\t' : ',', true, cut); if (t) return t; }
    const j = jsonRows(text, lines);
    // One record a line: a marker on `line` finds the text of it.
    if (j && text.trimStart().startsWith('{')) j.plain = plain(lines, first);
    if (j) return shift(j);
  } else if ((ext === 'csv' || ext === 'tsv') && heading.trim()) {
    const delimiter = partDelimiter(path, heading), other = delimiter !== (ext === 'tsv' ? '\t' : ',');
    // The rest of a cell opened above is no record: `three,x"` holds no id. Not known from above, a first
    // line whose first quotation mark closes a cell tells it; after a digit (`5",`) it may be an inch mark.
    const skip = inside ?? new RegExp(`^[^"\\n]*[^"\\n\\d${delimiter}]"(?:[${delimiter}\\n]|$)`).test(text) ? recordsAfter(text, delimiter) : 0;
    const t = csv(`${heading.trim()}\n${skip ? lines.slice(skip).join('\n') : text}`, delimiter, true, cut);
    // The heading stands before the part's first line.
    if (t) {
      for (const r of t.rows) r.n += first - 2 + skip;
      if (other || skip) t.plain = plain(lines, first);
      return t;
    }
  }
  return shift(kakao(lines)) ?? shift(whatsapp(lines)) ?? (first === 1 && (ext === 'csv' || ext === 'tsv') ? looseCsv(text, ext === 'tsv' ? '\t' : ',', lines) : null) ?? (first === 1 && ext !== 'md' && ext !== 'txt' ? guessedCsv(text, lines) : null) ?? plain(lines, first);
}

// --- command output --------------------------------------------------------------------------

const BORDER = /^\s*[+┌┬┐├┼┤└┴┘╭╮╰╯╞╪╡╔╦╗╠╬╣╚╩╝─━═|│┃║-][+┌┬┐├┼┤└┴┘╭╮╰╯╞╪╡╔╦╗╠╬╣╚╩╝─━═\-|│┃║: ]*$/u;
const BAR = /[|│┃║]/u;
const DASHES = /^\s*-{1,}(?:\s+-{1,})*\s*$/;
// Letters that take two screen columns: Hangul, CJK, full-width forms, emoji.
const wide = (cp) => (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff)
  || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x1f300 && cp <= 0x1faff) || (cp >= 0x20000 && cp <= 0x3fffd);
const zeroWidth = (cp) => (cp >= 0x1160 && cp <= 0x11ff) || (cp >= 0x0300 && cp <= 0x036f) || (cp >= 0x200b && cp <= 0x200d) || (cp >= 0xfe00 && cp <= 0xfe0f) || cp === 0x200e || cp === 0x200f;
const WIDE = /[\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|[\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const isBorder = (line) => BORDER.test(line) && /[-─━═]{2,}/u.test(line);
// A frame drawn with `│` can hold a `|` in a cell; only the bar the line starts with parts its cells.
// psql draws no outer bars (`open`): there a line that starts with one has an empty first cell.
const isOpen = (heading) => !/^\s*[|│┃║]/u.test(heading);
const boxCells = (line, open = false) => {
  if (open) return line.split(BAR).map((c) => c.trim());
  const row = line.trim(), bar = /^[│┃║]/u.exec(row)?.[0];
  return bar ? row.slice(1, row.endsWith(bar) ? -1 : undefined).split(bar).map((c) => c.trim())
    : row.replace(/^[|│┃║]/u, '').replace(/[|│┃║]$/u, '').split(BAR).map((c) => c.trim());
};
// The records of a framed table. A cell with a line break in it takes several lines: where rules part
// every record the lines between two rules are one; elsewhere a line that starts with an empty cell may
// go on with the record before it, and how many records there are is open (`unsure`, `odd`).
function framed(lines) {
  const open = isOpen(lines.find((line) => !isBorder(line) && BAR.test(line)) ?? '|');
  const [head, ...groups] = lines.reduce((out, line) => { if (isBorder(line)) out.push([]); else if (BAR.test(line)) (out.at(-1) ?? (out.push([]), out[0])).push(boxCells(line, open)); return out; }, []).filter((g) => g.length);
  if (!head) return null;
  const header = head[0], width = header.length;
  const ruled = groups.length > 1 && head.length === 1;
  const fields = (cells) => Object.fromEntries(header.map((h, c) => [h, cells[c] ?? '']));
  let records, unsure = false;
  const wrapped = new Set();
  if (ruled) for (const g of groups) for (const cells of g.slice(1)) cells.forEach((cell, c) => { if (cell && g[0][c]) wrapped.add(header[c]); });
  if (ruled) records = groups.map((g) => (g.every((cells) => cells.length === width) ? { cells: header.map((_, c) => g.map((cells) => cells[c]).join('\n').trim()) } : { cells: g[0], odd: true }));
  else {
    const body = [...head.slice(1), ...groups.flat()];
    records = body.map((cells, i) => {
      const goesOn = width > 1 && i > 0 && !cells[0] && cells.filter((c) => !c).length >= Math.min(2, width - 1) && cells.some(Boolean) && Boolean(body[0][0]);
      unsure ||= goesOn;
      return { cells, odd: cells.length !== width || goesOn };
    });
  }
  const odd = records.filter((r) => r.odd).length;
  if (odd === records.length && odd) return null;
  const t = table(records.map((r, i) => Object.assign(row(i + 1, fields(r.cells)), r.odd ? { odd: true } : {})), header);
  // Whether a wrapped cell was one word or two is not in the output.
  if (wrapped.size) t.cutColumns = wrapped;
  if (odd) t.uneven = true;
  if (unsure) Object.assign(t, { unsure: true, counts: [] });
  else if (odd) t.counts = [];
  return t;
}

// SQLite QRF drops whitespace at wrap boundaries. Only join a split cell when its
// spelling can be recovered: a timestamp needs no spaces inside its date or time
// and exactly one separator between them. Free text could join with or without a space.
const DATE_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/u;
function joinedCell(parts) {
  const compact = parts.join('');
  if (DATE_TIME.test(compact)) return compact;
  let width = 0;
  for (let i = 0; i < parts.length - 1 && width < 10; i += 1) width += parts[i].length;
  if (width !== 10) return null;
  const spaced = `${compact.slice(0, 10)} ${compact.slice(10)}`;
  return DATE_TIME.test(spaced) ? spaced : null;
}

function columnRows(lines, cut, columns) {
  if (!lines.some((line) => !line.trim())) {
    const group = lines.map((line) => cut(line));
    // With no blank separator a sparse line could be another row. Do not
    // certify a table that could instead be one wrapped row.
    if (group.length > 1 && columns.some((_, c) => group.slice(1).some((cells) => cells[c])
        && group.slice(1).every((cells) => cells.every((cell, j) => !cell || j === c || group[0][j]))
        && joinedCell(group.map((cells) => cells[c]).filter(Boolean)))) return null;
    return group;
  }
  const rows = [], groups = [];
  let group = [];
  for (const line of lines) {
    if (line.trim()) {
      const cells = cut(line, true);
      if (!cells) return null;
      group.push(cells);
    } else if (group.length) { groups.push(group); group = []; }
  }
  if (group.length) groups.push(group);
  if (groups.every((cells) => cells.length === 1)) return null;
  for (const [first, ...continuation] of groups) {
    const cells = [];
    for (const [c, cell] of first.entries()) {
      const more = continuation.map((line) => line[c]);
      while (more.length && !more.at(-1)) more.pop();
      if (!more.length) { cells.push(cell); continue; }
      if (!cell || more.some((part) => !part)) return null;
      const joined = joinedCell([cell, ...more]);
      if (joined === null) return null;
      cells.push(joined);
    }
    rows.push(cells);
  }
  return rows;
}

const ELLIPSIS_END = /(?:\.\.\.|…)$/;
const PS_DIRECTORY = /^\s*(?:디렉터리|Directory):\s+(.+?)\s*$/i;
const CMD_DIRECTORY = /^\s*(?:Directory of\s+(.+?)|((?:[A-Za-z]:\\|\\\\).*?)\s+디렉터리)\s*$/i;
const CMD_DIR_META = /^(?:Volume in drive\b|Volume Serial Number\b|Total Files Listed:|전체 파일 수:|\d+\s+File\(s\)|\d+\s+Dir\(s\)|[A-Za-z]\s+드라이브의 볼륨|볼륨 일련 번호|\d+개 파일|\d+개 디렉터리)/i;
const CMD_DIR_ROW = /^(\d{4}[-./]\d{2}[-./]\d{2}|\d{2}[-./]\d{2}[-./]\d{4})\s+((?:오전|오후)\s*\d{1,2}:\d{2}|\d{1,2}:\d{2}(?:\s*[AP]M)?)\s+(<DIR>|<SYMLINKD?>|<JUNCTION>|[\d,]+)\s+(.+)$/iu;

// Format-Table underlines the labels, not the full column widths. A right-aligned
// value can begin to the left of its underline; the end of the underline is fixed.
function psTable(lines, hint) {
  if (!hint.psTable || !DASHES.test(lines[1] ?? '')) return null;
  const spans = [...lines[1].matchAll(/-+/g)].map((m) => [m.index, m.index + m[0].length]);
  const header = spans.map(([a, b]) => lines[0].slice(a, b).trim().normalize('NFC'));
  if (!header.every(Boolean) || new Set(header).size !== header.length) return null;
  const data = lines.slice(2);
  const structure = header.join(',');
  const hashRow = structure === 'Algorithm,Hash,Path' ? /^\s*(\S+)\s+([\da-f]{32,128}|[\da-f]*(?:\.\.\.|…))\s+(\S.*)$/i : null;
  const dirRow = hint.gci && structure === 'Mode,LastWriteTime,Length,Name'
    ? /^\s*([darlsh-]+)\s+(\S+\s+(?:(?:오전|오후|[AP]M)\s+)?\d{1,2}:\d{2}(?::\d{2})?(?:\s+[AP]M)?)\s+(?:(\d[\d,]*)\s+)?(\S.*)$/diu : null;
  const right = spans.map(([a, b], c) => data.length > 0
    && data.every((l) => !l[b] || /\s/.test(l[b]))
    && ((c > 0 && data.some((l) => l[a - 1] && /\S/.test(l[a - 1])))
      || (data.some((l) => l.slice(a, b).trim() && /\s/.test(l[a]))
        && data.every((l) => !l.slice(a, b).trim() || /\S/.test(l[b - 1] ?? '')))));
  const rows = data.map((line, i) => {
    const fixed = (hashRow ?? dirRow)?.exec(line);
    if (fixed) {
      // A directory has a blank Length; a leading number belongs to its name.
      if (dirRow && /^d/i.test(fixed[1]) && fixed[3]) {
        fixed[4] = line.slice(fixed.indices[3][0]);
        fixed[3] = '';
      }
      return row(i + 1, Object.fromEntries(header.map((h, c) => [h, fixed[c + 1]?.trim() ?? ''])));
    }
    const starts = [0], ends = [];
    for (let c = 1; c < spans.length; c += 1) {
      const [a, b] = spans[c];
      let start = right[c - 1] ? spans[c - 1][1] : a;
      if (right[c]) {
        if (!right[c - 1] && line[a - 1] && /\S/.test(line[a - 1])) {
          const prevStart = starts[c - 1];
          const left = line.slice(prevStart, a);
          const lead = left.search(/\S/);
          const inner = lead > 0 ? left.slice(lead) : left;
          const base = prevStart + (lead > 0 ? lead : 0);
          const gap = /(\s{2,})(?!.*\s{2,})/.exec(inner) ?? /\s+(?=\S*$)/.exec(inner);
          if (gap) start = base + gap.index + gap[0].length;
          else if (lead > 0) start = base;
        }
        ends[c] = b;
      }
      starts.push(start);
      ends[c - 1] ??= start;
    }
    return row(i + 1, Object.fromEntries(header.map((h, c) => [h, line.slice(starts[c], ends[c]).trim()])));
  });
  return enrichPsTable(table(rows, header), hint);
}

// A Format-List object has aligned delimiters and may have indented continuation
// lines. Keep their line breaks rather than inventing characters at a wrap.
function psListBlock(lines, hint) {
  if (!hint.psObjects && !hint.psList) return null;
  const colon = lines[0].indexOf(':');
  if (colon < 1) return null;
  const indent = ' '.repeat(colon + 2);
  const keys = [], values = [];
  const seen = new Set();
  for (const line of lines) {
    if (/^\S[^:]*\s:/.test(line) && line[colon] === ':' && (line.length === colon + 1 || line[colon + 1] === ' ')) {
      const key = line.slice(0, colon).trimEnd().normalize('NFC');
      if (seen.has(key)) return null;
      seen.add(key);
      keys.push(key);
      values.push(line.slice(colon + 2).trimEnd());
    } else if (values.length && line.startsWith(indent)) {
      values[values.length - 1] += `\n${line.slice(indent.length).trimEnd()}`;
    } else return null;
  }
  if (!keys.length || (keys.length === 1 && !hint.psList)) return null;
  return { keys, fields: Object.fromEntries(keys.map((key, i) => [key, values[i]])) };
}

function enrichPsTable(t, hint) {
  const cols = t.header;
  if (cols.some((c) => ELLIPSIS_END.test(c))) t.truncatedTable = true;
  const digest = cols.includes('Algorithm') && cols.includes('Hash') && cols.includes('Path');
  if (digest) t.kind = 'digest';
  const ls = hint.gci && ['Mode', 'Length', 'LastWriteTime'].some((c) => cols.includes(c));
  if (ls) t.kind = 'ls';
  for (const { fields } of t.rows) {
    for (const c of cols) {
      if (!ELLIPSIS_END.test(fields[c])) continue;
      (t.cutColumns ??= new Set()).add(c);
      if (!(hint.group && c === 'Group')) t.truncatedTable = true;
    }
    if (digest) {
      Object.assign(fields, { digest: fields.Hash.toLowerCase(), file: fields.Path, algo: fields.Algorithm.toLowerCase().replace(/[^a-z0-9]/g, '') });
      for (const [from, to] of [['Hash', 'digest'], ['Path', 'file'], ['Algorithm', 'algo']]) if (t.cutColumns?.has(from)) t.cutColumns.add(to);
    }
    if (ls) {
      for (const [from, to] of [['Mode', 'mode'], ['LastWriteTime', 'date'], ['Length', 'size'], ['Name', 'name']]) {
        if (Object.hasOwn(fields, from) && !Object.hasOwn(fields, to)) fields[to] = fields[from];
        if (t.cutColumns?.has(from)) t.cutColumns.add(to);
      }
    }
    if (hint.measure) {
      const count = fields.Count || fields.Lines;
      if (count && !Object.hasOwn(fields, 'count')) fields.count = count;
      if (fields.Sum && !Object.hasOwn(fields, 'sum')) fields.sum = fields.Sum;
    }
  }
  return t;
}

// The rows of one block of output lines, in whatever table shape it has.
function shaped(lines, hint) {
  const powershell = psTable(lines, hint);
  if (powershell) return [powershell];
  const firstTrim = (lines[0] ?? '').trimStart();
  const lastTrim = (lines.at(-1) ?? '').trimEnd();
  if (firstTrim.startsWith('[') && lastTrim.endsWith(']')) {
    const body = lines.join('\n').trim();
    const j = jsonRows(body, lines);
    if (j) return [j];
    if (body === '[]') return [table([], [], '', 'json')];
  }
  // Box, table, markdown, psql and mysql frames.
  // A long log is not searched for a frame past its head.
  if ((lines.length > 200 ? lines.slice(0, 30) : lines).some(isBorder) && lines.some((l) => BAR.test(l) && !isBorder(l))) {
    const t = framed(lines);
    if (t) return [t];
  }
  // psql without an outer frame: ` a | b ` over `---+---`.
  if (lines.length >= 2 && /^[-+]+$/.test(lines[1].trim()) && lines[1].includes('+') && lines[0].includes('|')) {
    const header = boxCells(lines[0], isOpen(lines[0]));
    const data = lines.slice(2).filter((l) => l.includes('|') || header.length === 1).filter((l) => !/^\(\d+ rows?\)$/.test(l.trim())).map((l) => boxCells(l, isOpen(lines[0])));
    if (data.every((r) => r.length === header.length)) return [table(data.map((r, i) => row(i + 1, Object.fromEntries(header.map((h, c) => [h, r[c]])))), header)];
  }
  // sqlite3 -column: names over runs of dashes; each run fixes a column's span. The spans are
  // screen columns: a Korean or other wide letter takes two of them, so a row with such letters
  // is cut by what it takes on screen (newer sqlite3 pads that way), and by letters where that
  // leaves the gaps between columns unclean (older sqlite3 pads by letters).
  if (lines.length >= 2 && DASHES.test(lines[1]) && lines[0].trim() && ([...lines[1].matchAll(/-+/g)].length >= 2 || hint?.column || hint?.aligned)) {
    const spans = [...lines[1].matchAll(/-+/g)].map((m) => [m.index, m.index + m[0].length]);
    const pieces = (line, at) => spans.map(([a], c) => line.slice(at(c ? a : 0), c + 1 < spans.length ? at(spans[c + 1][0]) : undefined));
    const gapsClear = (line, at) => spans.every(([, end], c) => c + 1 >= spans.length || !line.slice(at(end), at(spans[c + 1][0])).trim());
    const cut = (line, wrapped = false) => {
      const letters = (col) => col;
      if (!WIDE.test(line)) return wrapped && !gapsClear(line, letters) ? null : pieces(line, letters).map((cell) => cell.trim());
      // The screen column each letter starts on.
      const starts = [];
      for (let i = 0, col = 0; i < line.length; i += 1) {
        const cp = line.codePointAt(i);
        starts.push(col);
        col += zeroWidth(cp) ? 0 : wide(cp) ? 2 : 1;
        if (cp > 0xffff) { i += 1; starts.push(starts.at(-1)); }
      }
      const screen = (col) => { const i = starts.findIndex((start) => start >= col); return i < 0 ? line.length : i; };
      const fits = gapsClear(line, screen);
      if (wrapped && !fits) return null;
      const at = fits || !gapsClear(line, letters) ? screen : letters;
      return pieces(line, at).map((cell) => cell.trim());
    };
    const header = cut(lines[0]);
    if (header.every((h) => h) && new Set(header).size === header.length) {
      const body = lines.slice(2);
      if (hint.aligned && /^\(\d+ rows?\)$/.test(body.at(-1)?.trim() ?? '')) body.pop();
      const data = hint.column ? columnRows(body, cut, header) : body.map((line) => cut(line));
      if (data === null) return [table([], header, '', 'unreadable-columns')];
      return [table(data.map((cells, i) => row(i + 1, Object.fromEntries(header.map((h, c) => [h, cells[c]])))), header)];
    }
  }
  // Delimited output of several statements runs on without a gap. Another result starts where
  // the field count changes, or at a row that is the column names of a statement: its header.
  if (hint?.csv || hint?.tsv) {
    const out = [];
    let current = null, width = 0, fields = null;
    const names = (cells) => Boolean(hint.header) && (hint.selects ?? []).some((list) => list.length === cells.length && cells.every((cell, c) => plainName(cell) === plainName(list[c])));
    for (const record of delimited(lines.join('\n'), hint.tsv ? '\t' : ',')) {
      if (!current || record.cells.length !== width || (hint.statements !== 1 && names(record.cells))) {
        width = record.cells.length;
        // `sqlite3 -header -csv` prints no heading, `-csv -header` does. Where the statement does not
        // name its columns (`SELECT *`) only the cells can tell: no column is called `1` or a date.
        const unnamed = hint.headerUnsure && !(hint.selects ?? []).some((list) => list.length === width);
        const data = unnamed && record.cells.some((cell) => !cell.trim() || /^[-+]?[\d.,:\s-]+$/.test(cell));
        const head = headerOf(record.cells, data ? { ...hint, header: false } : hint);
        fields = head.fields;
        current = table([], head.header);
        if (unnamed) Object.assign(current, { unnamed: true, first: data ? null : record.cells });
        out.push(current);
        if (head.printed) continue;
      }
      current.rows.push(row(current.rows.length + 1, fields(record.cells)));
    }
    for (const t of out) {
      if (!t.first) continue;
      // A heading where a word stands over a column of figures; otherwise it may be the first record.
      if (t.header.some((h) => t.rows.length && t.rows.every((r) => /^[-+]?\d[\d.,]*$/.test(r.fields[h])))) t.unnamed = false;
      else Object.assign(t, { unsure: true, counts: [t.rows.length + 1] });
    }
    if (out.length) return out;
  }
  // sqlite3 list mode: `a|b`. Field counts that change mark another result.
  if (hint?.list) {
    const out = [];
    let current = null, width = 0, fields = null;
    for (const line of lines) {
      const cells = line.split(hint.separator ?? '|');
      if (!current || cells.length !== width) {
        width = cells.length;
        const head = headerOf(cells, hint);
        fields = head.fields;
        current = table([], head.header);
        out.push(current);
        if (head.printed) continue;
      }
      current.rows.push(row(current.rows.length + 1, fields(cells)));
    }
    return out;
  }
  return null;
}

const DIGEST = /^(?:([a-f0-9]{32,128}) [ *](.+)|(?:(MD5|SHA-?1|SHA-?2?-?(?:224|256|384|512)|SHA3-\d+|RIPEMD-?160|BLAKE2\w*)\s*\((.+)\)\s*=\s*([a-f0-9]{32,128})))$/i;
const ALGO = { 32: 'md5', 40: 'sha1', 56: 'sha224', 64: 'sha256', 96: 'sha384', 128: 'sha512' };
const CERTUTIL_LENGTH = { md2: 32, md4: 32, md5: 32, sha1: 40, sha256: 64, sha384: 96, sha512: 128 };
const CERTUTIL_HEADER = /^(MD[245]|SHA-?(?:1|256|384|512))(?:\s+hash of (?:file )?(.+?)|(?:의|\s*\uFFFD+)\s+(.+?)\s+(?:해시|[^\s:]*\uFFFD[^\s:]*)):$/i;

function certutilTable(lines, hint) {
  const rows = [];
  for (let i = 0; i < lines.length;) {
    const head = CERTUTIL_HEADER.exec(lines[i++].trim());
    const hex = lines[i++]?.trim() ?? '';
    if (!head || !/^[a-f0-9]{2}(?: ?[a-f0-9]{2}){15,63}$/i.test(hex)) return null;
    const algo = head[1].toLowerCase().replace('-', '');
    const digest = hex.replaceAll(' ', '').toLowerCase();
    if (digest.length !== CERTUTIL_LENGTH[algo]) return null;
    if (/^CertUtil:/i.test(lines[i]?.trim() ?? '')) {
      if (/(?:FAILED|0x[0-9a-f]+|실패)/i.test(lines[i])) return null;
      i += 1;
    }
    const file = (head[2] ?? head[3]).trim();
    rows.push(row(rows.length + 1, { digest, file, algo, Hash: digest, Path: file, Algorithm: algo.toUpperCase() }));
  }
  if (hint.certutilFiles?.length === rows.length) {
    for (const [i, { fields }] of rows.entries()) {
      if (fields.file.includes('\uFFFD')) fields.Path = fields.file = hint.certutilFiles[i];
    }
  }
  return table(rows, ['digest', 'file', 'algo'], '', 'digest');
}
const LS = /^([-dlcbps][-rwxsStT]{9}[@+.]?)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\d+|\d+(?:\.\d+)?[BKMGTP])\s+(\S+\s+\S+\s+\d{1,2}:\d{2}:\d{2}\s+\d{4}|\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2}\S*\s+[-+]\d{4})?|\S+\s+\S+\s+\S+)\s+(.+)$/;
const KEYED = /^([^:\n]{1,48}?)\s*:\s(.*)$/;

function listing(lines, hint) {
  const full = lines.filter((l) => l.trim());
  if (!full.length) return null;
  if (hint.certutil) {
    const cert = certutilTable(full, hint);
    if (cert) return cert;
  }
  if (hint.gci && hint.expand === 'Name') {
    return table(full.map((line, i) => row(i + 1, { Name: line.trim(), name: line.trim() })), ['Name', 'name'], '', 'ls');
  }
  if (hint.expand && full.length === 1) {
    const col = hint.expand, val = full[0].trim();
    if (/^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(val)) {
      const isBytes = hint.gci && /^length$/i.test(col);
      return table([row(1, { [col]: val, [col.toLowerCase()]: val, ...(isBytes ? { size: val } : {}), value: val, line: val })], [col], '', isBytes ? 'ls' : 'scalar');
    }
    if (hint.gci && /time$/i.test(col)) {
      return table([row(1, { [col]: val, date: val, value: val, line: val })], [col], '', 'ls');
    }
  }
  if (hint.digest && full.every((l) => /^[\da-f]{32,128}$/i.test(l.trim()))) {
    const single = full.length === 1 ? hint.singleFile : '';
    return table(full.map((l, i) => {
      const raw = l.trim(), digest = raw.toLowerCase(), algo = hint.algo ?? ALGO[digest.length] ?? '';
      return row(i + 1, { digest, Hash: raw, line: raw, algo, Algorithm: algo.toUpperCase(), ...(single ? { file: single, Path: single } : {}) });
    }), single ? ['digest', 'file', 'algo'] : ['digest', 'algo'], '', 'digest');
  }
  if (full.every((l) => DIGEST.test(l.trim()))) {
    return table(full.map((l, i) => {
      const m = DIGEST.exec(l.trim());
      const digest = (m[1] ?? m[5]).toLowerCase();
      return row(i + 1, { digest, file: m[2] ?? m[4], algo: m[3] ? m[3].toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^sha2(?=\d{3})/, 'sha') : (ALGO[digest.length] ?? '') });
    }), ['digest', 'file', 'algo'], '', 'digest');
  }
  const ls = full.filter((l) => !/^total \d+$/.test(l.trim()) && !/:$/.test(l.trim()));
  if (ls.length && ls.every((l) => LS.test(l))) {
    return table(ls.map((l, i) => {
      const m = LS.exec(l);
      const r = row(i + 1, { mode: m[1], links: m[2], owner: m[3], group: m[4], size: m[5], date: m[6], name: m[7] });
      // The folder itself and the one above it are no files in it.
      if (m[7] === '.' || m[7] === '..') r.aside = true;
      return r;
    }), ['mode', 'links', 'owner', 'group', 'size', 'date', 'name'], '', 'ls');
  }
  if (hint.gci) {
    const items = full.map((l) => CMD_DIR_ROW.exec(l.trim()));
    if (items.every(Boolean)) {
      const rows = [];
      for (const [, day, time, entry, name] of items) {
        if (name === '.' || name === '..') continue;
        const special = entry.startsWith('<');
        const mode = special ? entry : '-a----', date = `${day} ${time}`, size = special ? '' : entry.replaceAll(',', '');
        rows.push(row(rows.length + 1, { Mode: mode, LastWriteTime: date, Length: size, Name: name, mode, date, size, name }));
      }
      return table(rows, ['Mode', 'LastWriteTime', 'Length', 'Name'], '', 'ls');
    }
  }
  // `wc -lc`, `wc FILE`: several figures a line, in the order wc prints them whatever the flags' order.
  if (hint?.wc?.length > 1 && full.every((l) => new RegExp(`^\\s*(?:\\d+\\s+){${hint.wc.length - 1}}\\d+(?:\\s+\\S.*)?$`).test(l))) {
    return table(full.map((l, i) => {
      const parts = l.trim().split(/\s+/), file = l.trim().replace(new RegExp(`^(?:\\d+\\s*){${hint.wc.length}}`), '');
      const figures = Object.fromEntries(hint.wc.map((name, c) => [name, parts[c]]));
      return row(i + 1, { count: parts[0], ...figures, file });
    }), ['count', ...hint.wc, 'file'], '', 'count');
  }
  if (hint?.counted && full.every((l) => /^\s*\d+(?:\s+.*)?$/.test(l) || /^.+:\d+$/.test(l))) {
    const second = hint.counted;
    return table(full.map((l, i) => {
      const a = /^\s*(\d+)(?:\s+(.*))?$/.exec(l), b = a ? null : /^(.+):(\d+)$/.exec(l);
      const r = row(i + 1, { count: a ? a[1] : b[2], [second]: (a ? a[2] : b[1]) ?? '' });
      if (hint.wc && full.length > 2 && i === full.length - 1 && r.fields[second] === 'total') r.aside = true;
      return r;
    }), ['count', second], '', 'count');
  }
  // `======== b.jpg` between the tags of several files; `  Size: 1234   Blocks: 8` of GNU stat.
  if (hint?.keyed && full.some((l) => KEYED.test(l))) {
    let file = '';
    const rows = [], beside = [];
    for (const l of full) {
      const head = /^======== (.+)$/.exec(l);
      if (head) { file = head[1].trim(); continue; }
      const m = KEYED.exec(l), parts = hint.paired ? l.trim().split(/\s{2,}(?=[A-Z][A-Za-z ]{0,14}:\s)|\t+(?=[A-Z][A-Za-z ]{0,14}:\s)/) : [];
      if (!m) continue;
      rows.push(row(rows.length + 1, { name: m[1].trim(), value: (parts.length > 1 ? KEYED.exec(parts[0].trim())?.[2] ?? m[2] : m[2]).trim(), ...(file ? { file } : {}) }));
      // The rest of the line has names of its own; the rows keep the numbers of their lines.
      for (const part of parts.slice(1)) { const more = KEYED.exec(part.trim()); if (more) beside.push({ name: more[1].trim(), value: more[2].trim() }); }
    }
    for (const fields of beside) rows.push(row(rows.length + 1, fields));
    return table(rows, ['name', 'value', ...(file ? ['file'] : [])], '', 'keyed');
  }
  // What a search printed is lines, whatever they look like.
  if (!hint?.grep && full.length >= 2 && full.filter((l) => KEYED.test(l)).length >= full.length * 0.8) {
    return table(full.filter((l) => KEYED.test(l)).map((l, i) => {
      const m = KEYED.exec(l);
      return row(i + 1, { name: m[1].trim(), value: m[2].trim() });
    }), ['name', 'value'], '', 'keyed');
  }
  return null;
}

// A result that only prints a label: `SELECT '---Q1---';` under -header -column. sqlite3 cuts a
// long heading short (`'---Q4-boundary-r...`), so only its opening quote is required.
const labelOf = (t) => (t.header?.length === 1 && t.rows.length === 1
  && /^(?:'(?:[^']|'')*(?:'|\.\.\.)|"(?:[^"]|"")*(?:"|\.\.\.))$/.test(t.header[0].trim()) ? t.rows[0].fields[t.header[0]] : null);

// Every table in one command's output, in order. `hint`: { list, header, csv, counted, labels,
// file } from the command line (commands.mjs). `labels` are lines an echo printed.
export function outputTables(body, hint = {}) {
  const lines = clean(body).replace(/^\uFEFF/, '').split('\n');
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  const labels = new Set((hint.labels ?? []).map((l) => l.trim()));
  // Blocks end at a blank line, an echoed label, and where a new header starts.
  const blocks = [];
  let block = [], pendingLabel = '';
  const flush = () => { while (block.length && !block.at(-1).trim()) block.pop(); if (block.length) blocks.push({ label: pendingLabel, lines: block }); block = []; pendingLabel = ''; };
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) {
      if (hint.column && block.length >= 2 && DASHES.test(block[1])) block.push('');
      else if (!hint.gci || block.length) flush();
      continue;
    }
    if (labels.has(line.trim())) { flush(); pendingLabel = line.trim(); continue; }
    if (hint.gci) {
      const banner = PS_DIRECTORY.exec(line) ?? CMD_DIRECTORY.exec(line);
      if (banner) { flush(); pendingLabel = banner[1] ?? banner[2]; continue; }
      if (CMD_DIR_META.test(line.trim())) continue;
    }
    // A header over dashes starts the next -column result.
    if (block.length >= 2 && DASHES.test(lines[i + 1] ?? '') && !DASHES.test(line) && DASHES.test(block[1] ?? '')) { const keep = pendingLabel; flush(); pendingLabel = keep; }
    // -markdown has no blank between statements; a projected header over a
    // pipe separator starts a separate result, not another data row.
    if (hint.markdown && hint.selects?.length > 1 && block.length >= 3
        && /^\s*\|/.test(block[1]) && /^\s*\|/.test(line) && /^\s*\|/.test(lines[i + 1] ?? '')
        && isBorder(block[1]) && !isBorder(line) && isBorder(lines[i + 1])) {
      const cells = boxCells(line);
      if (hint.selects.some((names) => names.length === cells.length && names.every((n, c) => plainName(n) === plainName(cells[c])))) {
        const keep = pendingLabel; flush(); pendingLabel = keep;
      }
    }
    // A frame's top border after a closed frame starts the next boxed result.
    if (block.length && /^\s*[┌╭╔+]/u.test(line) && isBorder(line) && isBorder(block.at(-1)) && block.length > 2) flush();
    // One JSON array per statement.
    if (block.length && line.trim().startsWith('[') && block.at(-1).trim().endsWith(']')) flush();
    block.push(line);
  }
  flush();
  const out = [];
  let label = '';
  let count = 0, list = null;
  const emit = (t, name) => {
    count += t.rows.length * Math.max(1, t.header?.length ?? 1);
    if (count > CELLS_MAX) return false;
    if (hint.gci && t.kind === 'ls') {
      if (name) for (const { fields } of t.rows) fields.Directory = name;
      const prev = out.at(-1);
      if (prev?.kind === 'ls' && prev.header.length === t.header.length && prev.header.every((h, i) => h === t.header[i])) {
        for (const r of t.rows) { r.n = prev.rows.length + 1; prev.rows.push(r); }
        if (t.truncatedTable) prev.truncatedTable = true;
        if (t.cutColumns) for (const c of t.cutColumns) (prev.cutColumns ??= new Set()).add(c);
        return true;
      }
    }
    t.label = name;
    out.push(t);
    return true;
  };
  const flushList = () => {
    if (!list) return true;
    const result = emit(enrichPsTable(table(list.rows, list.keys), hint), list.label);
    list = null;
    return result;
  };
  for (const b of blocks) {
    if (b.label) label = b.label;
    const obj = hint.grep && hint.numbered ? null : psListBlock(b.lines, hint);
    if (obj) {
      if (!list || b.label || list.keys.length !== obj.keys.length || !list.keys.every((key, i) => key === obj.keys[i])) {
        if (!flushList()) return out;
        list = { keys: obj.keys, rows: [], label };
        label = '';
      }
      list.rows.push(row(list.rows.length + 1, obj.fields));
      continue;
    }
    if (!flushList()) return out;
    // A numbered match can itself look like CSV or a list of key/value pairs.
    const file = hint.grepSections?.get(b.label) ?? hint.file;
    let tables = hint.grep && hint.numbered ? [grepRows(b.lines, hint, file)] : shaped(b.lines, hint);
    if (!tables) {
      const t = listing(b.lines, hint);
      tables = t ? [t] : null;
    }
    if (!tables && hint.grep) tables = [grepRows(b.lines, hint, file)];
    if (!tables) tables = [plain(b.lines)];
    for (const t of tables) {
      const name = labelOf(t);
      if (name !== null) { label = name; continue; }
      if (!emit(t, label)) return out;
      label = '';
    }
  }
  flushList();
  // `a|b` lines whose cells hold a `|` or a line break fall apart into more results than there were
  // statements. What a whole row shows still stands; how many there are, or what is missing, does not.
  if (hint.list && hint.statements && out.length > hint.statements) {
    for (const t of out) { Object.assign(t, { uneven: true, unsure: true, counts: [] }); if (t !== out.at(-1) && t.rows.length) t.rows.at(-1).odd = true; }
  }
  return out;
}

// `grep -n` output keeps the file's line numbers; each matched line is read as that file's row.
function grepRows(lines, hint, file) {
  if (hint.single && hint.numbered) hint = { ...hint, singleNoPrefix: true };
  const rows = [];
  const numbered = /^(?:((?:[A-Za-z]:[\\/])?[^:\n]+):)?(\d+):(.*)$/;
  const psPrefixed = /^((?:\\\\[?.]\\)?(?:[A-Za-z]:)?[^:\n]+):(\d+):(.*)$/;
  const bare = /^(\d+):(.*)$/;
  const matchNumbered = (raw) => {
    if (hint.alwaysPrefixed) return psPrefixed.exec(raw);
    if (hint.singleNoPrefix) {
      const hit = bare.exec(raw);
      if (hit) return [raw, undefined, hit[1], hit[2]];
      return psPrefixed.exec(raw);
    }
    return numbered.exec(raw);
  };
  const paths = hint.context && hint.numbered ? new Set(lines.flatMap((raw) => matchNumbered(raw)?.[1] ?? [])) : null;
  if (file) paths?.add(file);
  const context = (raw) => {
    for (const dash of raw.matchAll(/-(?=\d+-)/g)) {
      const source = raw.slice(0, dash.index);
      if (paths.has(source)) {
        const hit = /^(\d+)-(.*)$/.exec(raw.slice(dash.index + 1));
        return [raw, source, hit[1], hit[2]];
      }
    }
    const hit = /^(\d+)-(.*)$/.exec(raw);
    return hit && [raw, undefined, hit[1], hit[2]];
  };
  let unnumbered = false;
  for (const [i, raw] of lines.entries()) {
    const m = hint.numbered ? matchNumbered(raw) : null;
    const ctx = !m && paths ? context(raw) : null;
    // `--` stands between two matches with their context, and `Binary file x matches` shows none.
    if (paths && raw === '--') continue;
    if (hint.grep && !m && /^Binary file .+ matches$/.test(raw)) { unnumbered = true; continue; }
    if ((hint.alwaysPrefixed || hint.singleNoPrefix) && !m && !ctx) {
      // A wrapped fragment has no source coordinate. It is not a second match.
      unnumbered = true;
      continue;
    }
    const hitMatch = m ?? ctx;
    const text = hitMatch ? hitMatch[3] : raw;
    const source = hitMatch?.[1] ?? file;
    const parsed = fileTable(source ?? '', text).rows[0];
    const hit = row(hitMatch ? Number(hitMatch[2]) : i + 1, { ...(parsed && !('line' in parsed.fields) ? parsed.fields : {}), line: text });
    // Keep the output position and exact prefix apart from the searchable message body.
    if (hitMatch) hit.match = { index: i + 1, raw, file: source };
    // A line of context is no match.
    if (ctx) hit.aside = true;
    rows.push(hit);
  }
  const result = table(rows, [...new Set(rows.flatMap((r) => Object.keys(r.fields)))], '', 'grep');
  if (unnumbered) result.truncatedTable = true;
  return result;
}
