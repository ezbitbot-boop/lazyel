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
  let day = null, last = null, seen = false;
  for (const [i, line] of lines.entries()) {
    const sep = KAKAO_DAY.exec(line);
    if (sep) {
      day = `${sep[1]}-${pad(sep[2])}-${pad(sep[3])}`;
      last = null;
      seen = true;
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
      seen = true;
    } else if (last && line.trim()) last.fields.text += `\n${line}`;
  }
  return seen && rows.length ? table(rows, ['sender', 'time', 'text', 'date', 'at'], '', 'chat') : null;
}

const WHATSAPP = /^(?:\[(\d{1,2}[/.]\d{1,2}[/.]\d{2,4}),? (\d{1,2}:\d{2}(?::\d{2})?(?:\s?[APap]\.?[Mm]\.?)?)\]|(\d{1,2}[/.]\d{1,2}[/.]\d{2,4}),? (\d{1,2}:\d{2}(?::\d{2})?(?:\s?[APap]\.?[Mm]\.?)?) -) ([^:\n]{1,80}?): (.*)$/u;

function whatsapp(lines) {
  const rows = [];
  let last = null;
  for (const [i, line] of lines.entries()) {
    const m = WHATSAPP.exec(line.replace(/^\u200e/, ''));
    if (m) {
      last = row(i + 1, { sender: m[5], time: (m[2] ?? m[4]).replace(/\u202f/g, ' '), text: m[6], date: m[1] ?? m[3] });
      rows.push(last);
    } else if (last && line.trim()) last.fields.text += `\n${line}`;
  }
  if (rows.length < 2 || rows.length < lines.filter((l) => l.trim()).length / 2) return null;
  // Day and month order is fixed for the file only when some date settles it.
  const parts = rows.map((r) => r.fields.date.split(/[/.]/).map(Number));
  const dayFirst = parts.some(([a]) => a > 12), monthFirst = parts.some(([, b]) => b > 12);
  if (dayFirst !== monthFirst) {
    for (const [k, r] of rows.entries()) {
      const [a, b, y] = parts[k];
      const [d, mo] = dayFirst ? [a, b] : [b, a];
      const t = /^(\d{1,2}):(\d{2})(?::\d{2})?\s?([APap])?/.exec(r.fields.time);
      const h = t[3] ? hour24(t[3].toUpperCase() === 'A' ? 'AM' : 'PM', t[1]) : Number(t[1]);
      r.fields.at = `${y < 100 ? 2000 + y : y}-${pad(mo)}-${pad(d)} ${pad(h)}:${t[2]}`;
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
  if (!quoted && (any || cell)) { push(); out.push({ line: start, cells }); }
  return out;
}

function csv(text, delimiter, known = false) {
  const records = delimited(text, delimiter);
  if (records.length < (known ? 1 : 2)) return null;
  const header = records[0].cells.map((h) => h.trim());
  if (header.length < 2 || new Set(header).size !== header.length || header.some((h) => !h)) return null;
  if (records.slice(1).some((r) => r.cells.length !== header.length)) return null;
  return table(records.slice(1).map((r) => row(r.line, Object.fromEntries(header.map((h, c) => [h, r.cells[c]])))), header, '', 'csv');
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

function jsonRows(text, lines) {
  const body = text.trim();
  if (body.startsWith('[')) {
    try {
      const list = JSON.parse(body);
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
      const v = JSON.parse(line);
      if (!isObject(v)) return null;
      rows.push(row(i + 1, flat(v, '', {})));
    } catch { return null; }
  }
  return rows.length ? table(rows, [...new Set(rows.flatMap((r) => Object.keys(r.fields)))], '', 'json') : null;
}

const plain = (lines, first = 1) => table(lines.map((line, i) => row(first + i, { line })).filter((r) => r.fields.line.trim()), ['line'], '', 'lines');

// One table for a file that was read. `first` is the file line the text starts on.
export function fileTable(path, body, first = 1) {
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
  if (first === 1) {
    if (ext === 'csv' || ext === 'tsv') { const t = csv(text, ext === 'tsv' ? '\t' : ',', true); if (t) return t; }
    const j = jsonRows(text, lines);
    if (j) return j;
  }
  return shift(kakao(lines)) ?? shift(whatsapp(lines)) ?? (first === 1 && ext !== 'md' && ext !== 'txt' ? csv(text, ',') : null) ?? plain(lines, first);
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
const boxCells = (line) => line.trim().replace(/^[|│┃║]/u, '').replace(/[|│┃║]$/u, '').split(BAR).map((c) => c.trim());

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

// The rows of one block of output lines, in whatever table shape it has.
function shaped(lines, hint) {
  const body = lines.join('\n').trim();
  if (body.startsWith('[') && body.endsWith(']')) {
    const j = jsonRows(body, lines);
    if (j) return [j];
    if (body === '[]') return [table([], [], '', 'json')];
  }
  // Box, table, markdown, psql and mysql frames.
  if (lines.some(isBorder) && lines.some((l) => BAR.test(l) && !isBorder(l))) {
    const cellsOf = lines.filter((l) => !isBorder(l) && BAR.test(l)).map(boxCells);
    const [header, ...data] = cellsOf;
    if (header && data.every((r) => r.length === header.length)) {
      return [table(data.map((r, i) => row(i + 1, Object.fromEntries(header.map((h, c) => [h, r[c]])))), header)];
    }
  }
  // psql without an outer frame: ` a | b ` over `---+---`.
  if (lines.length >= 2 && /^[-+]+$/.test(lines[1].trim()) && lines[1].includes('+') && lines[0].includes('|')) {
    const header = boxCells(lines[0]);
    const data = lines.slice(2).filter((l) => l.includes('|') || header.length === 1).filter((l) => !/^\(\d+ rows?\)$/.test(l.trim())).map(boxCells);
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
        if (cp > 0xffff) { i += 1; starts.push(col); }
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
      if (!current || record.cells.length !== width || names(record.cells)) {
        width = record.cells.length;
        const head = headerOf(record.cells, hint);
        fields = head.fields;
        current = table([], head.header);
        out.push(current);
        if (head.printed) continue;
      }
      current.rows.push(row(current.rows.length + 1, fields(record.cells)));
    }
    if (out.length) return out;
  }
  // sqlite3 list mode: `a|b`. Field counts that change mark another result.
  if (hint?.list) {
    const out = [];
    let current = null, width = 0, fields = null;
    for (const line of lines) {
      const cells = line.split('|');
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
const LS = /^([-dlcbps][-rwxsStT]{9}[@+.]?)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\d+)\s+(\S+\s+\S+\s+\S+)\s+(.+)$/;
const KEYED = /^([^:\n]{1,48}?)\s*:\s(.*)$/;

function listing(lines, hint) {
  const full = lines.filter((l) => l.trim());
  if (!full.length) return null;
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
      return row(i + 1, { mode: m[1], links: m[2], owner: m[3], group: m[4], size: m[5], date: m[6], name: m[7] });
    }), ['mode', 'links', 'owner', 'group', 'size', 'date', 'name'], '', 'ls');
  }
  if (hint?.counted && full.every((l) => /^\s*\d+(?:\s+.*)?$/.test(l) || /^.+:\d+$/.test(l))) {
    const second = hint.counted;
    return table(full.map((l, i) => {
      const a = /^\s*(\d+)(?:\s+(.*))?$/.exec(l), b = a ? null : /^(.+):(\d+)$/.exec(l);
      return row(i + 1, { count: a ? a[1] : b[2], [second]: (a ? a[2] : b[1]) ?? '' });
    }), ['count', second], '', 'count');
  }
  if (full.length >= 2 && full.filter((l) => KEYED.test(l)).length >= full.length * 0.8) {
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
  const flush = () => { if (block.length) blocks.push({ label: pendingLabel, lines: block }); block = []; pendingLabel = ''; };
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) {
      if (hint.column && block.length >= 2 && DASHES.test(block[1])) block.push('');
      else flush();
      continue;
    }
    if (labels.has(line.trim())) { flush(); pendingLabel = line.trim(); continue; }
    // A header over dashes starts the next -column result.
    if (block.length >= 2 && DASHES.test(lines[i + 1] ?? '') && !DASHES.test(line) && DASHES.test(block[1] ?? '')) { const keep = pendingLabel; flush(); pendingLabel = keep; }
    // A frame's top border after a closed frame starts the next boxed result.
    if (block.length && /^\s*[┌╭╔+]/u.test(line) && isBorder(line) && isBorder(block.at(-1)) && block.length > 2) flush();
    // One JSON array per statement.
    if (block.length && line.trim().startsWith('[') && block.at(-1).trim().endsWith(']')) flush();
    block.push(line);
  }
  flush();
  const out = [];
  let label = '';
  let count = 0;
  for (const b of blocks) {
    if (b.label) label = b.label;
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
      count += t.rows.length * Math.max(1, t.header?.length ?? 1);
      if (count > CELLS_MAX) return out;
      t.label = label;
      label = '';
      out.push(t);
    }
  }
  return out;
}

// `grep -n` output keeps the file's line numbers; each matched line is read as that file's row.
function grepRows(lines, hint, file) {
  const rows = [];
  const numbered = /^(?:((?:[A-Za-z]:[\\/])?[^:\n]+):)?(\d+):(.*)$/;
  const paths = hint.context && hint.numbered ? new Set(lines.flatMap((raw) => numbered.exec(raw)?.[1] ?? [])) : null;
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
  for (const [i, raw] of lines.entries()) {
    const m = hint.numbered ? numbered.exec(raw) : null;
    const ctx = !m && paths ? context(raw) : null;
    const hitMatch = m ?? ctx;
    const text = hitMatch ? hitMatch[3] : raw;
    const source = hitMatch?.[1] ?? file;
    const parsed = fileTable(source ?? '', text).rows[0];
    const hit = row(hitMatch ? Number(hitMatch[2]) : i + 1, { ...(parsed && !('line' in parsed.fields) ? parsed.fields : {}), line: text });
    // Keep the output position and exact prefix apart from the searchable message body.
    if (hitMatch) hit.match = { index: i + 1, raw, file: source };
    rows.push(hit);
  }
  return table(rows, [...new Set(rows.flatMap((r) => Object.keys(r.fields)))], '', 'grep');
}
