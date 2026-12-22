// What a command line says about its own output (docs/evidence-markers.md §2): whether every
// stage only reads, what the command narrowed (WHERE, LIMIT, head, a search word), which values
// it typed in itself, which files it touched, and how its output is laid out. The line is read as
// text only; nothing is run.

// Words of a line with quotes resolved, and the operators between them as their own tokens. Null
// where another command's output is put into the line (`$(…)`, a backtick, `<(…)`).
function tokens(line) {
  const out = [];
  let word = '', quoted = false, any = false, single = false;
  const end = () => { if (any) out.push({ text: word, quoted, single }); word = ''; quoted = false; any = false; single = false; };
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (c === "'" || c === '"') {
      const close = c === "'" ? line.indexOf("'", i + 1) : (() => { let j = i + 1; while (j < line.length && line[j] !== '"') j += line[j] === '\\' ? 2 : 1; return j < line.length ? j : -1; })();
      if (close < 0) return null;
      const inside = line.slice(i + 1, close);
      if (c === '"' && /(?<!\\)(?:\\\\)*(?:\$\(|`)/.test(inside)) return null;
      word += c === '"' ? inside.replace(/\\(["\\$`])/g, '$1') : inside;
      quoted = true; any = true; single ||= c === "'"; i = close;
    } else if (c === '\\' && i + 1 < line.length) {
      if (line[i + 1] !== '\n') { word += line[i + 1]; any = true; }
      i += 1;
    } else if (/\s/.test(c)) {
      end();
      if (c === '\n') out.push({ op: ';' });
    } else if ((c === '<' || c === '>') && line[i + 1] === '(') {
      return null;
    } else if (c === '|' || c === ';' || c === '&' || c === '<' || c === '>') {
      let op = c;
      if ((c === '|' || c === '&' || c === '>' || c === '<') && line[i + 1] === c) { op += c; i += 1; }
      if ((c === '>' || c === '<') && line[i + 1] === '&') { op += '&'; i += 1; }
      // `2>` belongs to the redirection, not to a word.
      const fd = (c === '>' || c === '<') && any && /^\d$/.test(word) && !quoted ? word : '';
      if (fd) { word = ''; any = false; }
      end();
      out.push({ op, fd });
    } else if (c === '$' && line[i + 1] === '(' || c === '`') {
      return null;
    } else { word += c; any = true; }
  }
  end();
  return out;
}

// Simple commands of the line: { argv, piped, input, writes, target, heredoc }.
function stages(line) {
  const list = tokens(line);
  if (!list) return null;
  const out = [];
  const fresh = (piped) => ({ argv: [], quoted: [], single: [], piped, writes: false, heredoc: false });
  let current = fresh(false);
  const push = (piped) => { if (current.argv.length || current.writes) out.push(current); current = fresh(piped); };
  for (let i = 0; i < list.length; i += 1) {
    const t = list[i];
    if (!t.op) { current.argv.push(t.text); current.quoted.push(t.quoted); current.single.push(t.single); continue; }
    if (t.op === '|') push(true);
    else if (t.op === ';' || t.op === '&&' || t.op === '||' || t.op === '&') push(false);
    else if (t.op === '<<' || t.op === '<<<') { current.heredoc = true; i += 1; }
    else if (t.op === '<') { current.input = list[i + 1]?.text; i += 1; }
    else if (t.op === '>&' || t.op === '<&') i += 1;
    else if (t.op === '>' || t.op === '>>') {
      const target = list[i + 1]?.text;
      if (target !== '/dev/null' && !/^&?\d$/.test(target ?? '')) { current.writes = true; current.target = target; }
      i += 1;
    }
  }
  push(false);
  return out;
}

const base = (word) => word.replace(/^.*[\\/]/, '');
const READERS = new Set(['cat', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'wc', 'sort', 'uniq', 'cut', 'nl', 'ls', 'stat', 'file',
  'strings', 'xxd', 'hexdump', 'shasum', 'sha1sum', 'sha256sum', 'sha512sum', 'md5', 'md5sum', 'cmp', 'diff', 'pdfinfo', 'mdls']);
const NEUTRAL = new Set(['cd', 'true', ':', 'pwd']);
const PRINTERS = new Set(['echo', 'printf']);
const COPIERS = new Set(['cp', 'mv', 'ln', 'rsync', 'ditto', 'install']);
// A format that prints words of its own as if they had been read: figures, or nothing else.
const ownWords = (format, needsHole = true) => { const rest = String(format ?? '').replace(/%[-+#0 .\d]*[A-Za-z]{1,2}|\$\{?[\w:]+\}?/g, ''); return /\d/.test(rest) || needsHole && rest === String(format ?? '') && /[\p{L}]/u.test(rest); };

// --- SQL -------------------------------------------------------------------------------------

// The statements of an SQL text, without its comments.
function statements(sql) {
  const out = [];
  let part = '', quote = null;
  for (let i = 0; i < sql.length; i += 1) {
    const c = sql[i];
    if (quote) { part += c; if (c === quote) quote = null; continue; }
    if (c === "'" || c === '"') { quote = c; part += c; continue; }
    if (sql.startsWith('--', i) || sql.startsWith('/*', i)) {
      const end = c === '-' ? sql.indexOf('\n', i) : sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : c === '-' ? end - 1 : end + 1;
      part += ' ';
      continue;
    }
    if (c === ';' || c === '\n' && /^\s*\./.test(part)) { out.push(part); part = ''; continue; }
    part += c;
  }
  out.push(part);
  return out.map((s) => s.trim()).filter(Boolean);
}

// Text outside quotes, quoted spans blanked, for keyword searches.
const bare = (sql) => sql.replace(/'(?:[^']|'')*'|"[^"]*"/g, (m) => ' '.repeat(m.length));
const literal = (text) => {
  const t = text.trim();
  const q = /^'((?:[^']|'')*)'$/.exec(t);
  return q ? q[1].replace(/''/g, "'") : /^-?\d+(?:\.\d+)?$/.test(t) ? t : null;
};

// `col op literal AND …` as marker-style conditions, or null when it is anything else. A column
// may be written quoted: `"recorded(L)" >= 142326` is the condition `recorded(L)>=142326`.
function conditions(where) {
  const plain = bare(where).replace(/\[[^\]\n]*\]|`[^`\n]*`/g, (m) => ' '.repeat(m.length));
  if (/\b(?:or|in|not|between|exists|select|case)\b|[()]/i.test(plain)) return null;
  const out = [];
  let from = 0;
  const cut = (to) => { const part = where.slice(from, to).trim(); from = to + 3; return part; };
  const parts = [];
  for (const m of plain.matchAll(/\band\b/gi)) parts.push(cut(m.index));
  parts.push(where.slice(from).trim());
  for (const part of parts) {
    const m = /^(?:"([^"]+)"|\[([^\]]+)\]|`([^`]+)`|([\p{L}_][\p{L}\p{N}_.]*))\s*(=|==|!=|<>|>=|<=|>|<|like)\s*(.+)$/isu.exec(part);
    if (!m) return null;
    m.splice(1, 4, m[1] ?? m[2] ?? m[3] ?? m[4]);
    const value = literal(m[3]);
    if (value === null) return null;
    const op = m[2].toLowerCase();
    if (op === 'like') {
      const inner = /^%([^%_]+)%$/.exec(value);
      if (!inner) return null;
      out.push(`${m[1]}~${inner[1]}`);
    } else out.push(`${m[1]}${op === '==' ? '=' : op === '<>' ? '!=' : op}${value}`);
  }
  return out;
}

function statementInfo(sql) {
  const plain = bare(sql);
  if (/^\s*\\d[\w+]*(?:\s|$)/.test(plain)) return { kind: 'meta', sql };
  const head = /^\s*(\.?\w+)/.exec(plain)?.[1]?.toLowerCase() ?? '';
  if (head === 'show' || head === 'describe' || head === 'desc') return { kind: 'meta', sql };
  if (head.startsWith('.')) return { kind: ['.tables', '.schema', '.headers', '.header', '.mode', '.width', '.separator', '.nullvalue'].includes(head) ? (head === '.tables' || head === '.schema' ? 'meta' : 'setting') : 'other', sql };
  if (head === 'pragma') return { kind: /^\s*pragma\s+(?:table_info|table_xinfo|index_list|database_list)\b/i.test(plain) ? 'meta' : 'other', sql };
  if (head !== 'select' && head !== 'with') return { kind: 'other', sql };
  // `replace(col, ',', '')` only shapes a value; `INTO` and the functions that write a file or
  // load code do more than read.
  if (/\b(?:insert|update|delete|replace(?!\s*\()|create|drop|alter|attach|vacuum|into)\b|\b(?:writefile|edit|load_extension)\s*\(/i.test(plain)) return { kind: 'other', sql };
  const at = (word) => { const m = new RegExp(`\\b${word}\\b`, 'i').exec(plain); return m ? m.index : -1; };
  const from = at('from');
  if (from < 0) return { kind: 'label', sql };
  const list = sql.slice(plain.search(/\bselect\b/i) + 6, from);
  const ends = ['group\\s+by', 'having', 'order\\s+by', 'limit', 'offset', 'union', 'window'].map((w) => at(w)).filter((n) => n >= 0);
  const whereAt = at('where');
  const where = whereAt < 0 ? '' : sql.slice(whereAt + 5, Math.min(sql.length, ...ends.filter((n) => n > whereAt))).trim();
  const narrow = [];
  let disclosed = [];
  if (where) {
    const list2 = conditions(where);
    if (list2) disclosed = list2;
    narrow.push({ kind: 'where', text: where, conditions: list2 });
  }
  for (const word of ['having', 'limit', 'offset']) if (at(word) >= 0) narrow.push({ kind: word, text: sql.slice(at(word)).trim() });
  // A query inside a query or a set operation may leave rows out in a way no condition list
  // says: whether it did is unclear, not certain. A join by itself narrows nothing.
  // Fewer rows than the data has, though none was left out: one a group or a value, or those
  // another table knows. That matters to a line that counts them as all there are.
  if (/\bselect\s+distinct\b|\bgroup\s+by\b/i.test(plain)) narrow.push({ kind: 'collapsed', text: 'one row a value' });
  if (/\bjoin\b/i.test(plain) && !/\b(?:left|full)\s+(?:outer\s+)?join\b/i.test(plain)) narrow.push({ kind: 'joined', text: 'rows another table matches' });
  // `JOIN a ON a.no = t.acct AND t.amount > 50000` leaves rows out as WHERE does.
  for (const m of plain.matchAll(/\bon\b([\s\S]*?)(?=\b(?:join|left|inner|where|group|order|limit|having|union)\b|$)/gi)) if (new RegExp(`(?:[=<>]|\\blike\\b)\\s*${LITERAL}`, 'i').test(sql.slice(m.index, m.index + m[0].length))) narrow.push({ kind: 'unknown', text: 'a condition in the join' });
  if ((plain.match(/\bselect\b/gi) ?? []).length > 1 || /\b(?:union|intersect|except)\b/i.test(plain)) narrow.push({ kind: 'nested', text: 'nested query or set operation' });
  const items = list.split(/,(?![^()]*\))/);
  const names = items.map((item) => {
    const alias = /\bas\s+("?)([\w가-힣]+)\1\s*$/i.exec(item);
    return alias ? alias[2] : item.trim().replace(/^distinct\s+/i, '');
  });
  const { tainted, typed } = constants(items);
  // The same for the lists a query inside, a union's other half or `VALUES` brings in: their
  // constants of three letters or more (`SELECT 96000 AS paid`, not `1 AS n`).
  const inner = [];
  const outer = plain.search(/\bselect\b/i);
  for (const m of plain.matchAll(/\bselect\b|\bvalues\s*(?=\()/gi)) {
    if (m.index === outer) continue;
    const start = m.index + m[0].length, rows = /^v/i.test(m[0]);
    const cells = [];
    let open = 0, at = start, end = start;
    for (; end < plain.length; end += 1) {
      const c = plain[end];
      if (c === ')' && open === 0 || open === 0 && /^\s(?:from|union|select)\b/i.test(plain.slice(end, end + 8))) break;
      if (rows ? /[(),]/.test(c) : c === ',' && open === 0) { cells.push(sql.slice(at, end)); at = end + 1; }
      if (c === '(') open += 1; else if (c === ')') open -= 1;
    }
    cells.push(sql.slice(at, end));
    inner.push(...constants(cells).typed.filter((v) => v.length >= 3));
  }
  return { kind: 'query', sql, narrow, disclosed, typed, tainted, inner, names, star: /^\s*(?:distinct\s+)?\*/i.test(list), table: /\bfrom\s+([\w."]+)/i.exec(plain)?.[1] ?? '' };
}

// A column made from a value typed into a SELECT list was not read from the data: a bare
// constant, arithmetic or joining with one, a CASE or fallback that can return one. A constant
// that is compared against (`WHEN x > 5`), that only shapes a column (`substr(ts, 1, 10)`,
// `round(x, 2)`) or that counts (`THEN 1 ELSE 0`) leaves the column read. Returns the positions
// of such columns and the constants in them.
function constants(items) {
  const tainted = [], typed = [];
  for (const [i, item] of items.entries()) {
    const body = item.replace(/\bas\s+"?[\w가-힣]+"?\s*$/i, '').replace(new RegExp(`(?:[=<>!]=?|<>|\\blike\\b|\\bis\\b)\\s*${LITERAL}`, 'gi'), ' ')
      .replace(/\b(substr|substring|round)\s*\(\s*([^(),']*[A-Za-z_가-힣][^(),']*?)\s*(?:,\s*-?\d+(?:\.\d+)?\s*)+\)/gi, '$1($2)')
      .replace(/\bstrftime\s*\(\s*'[^']*'\s*,\s*([^(),']*[A-Za-z_가-힣][^(),']*?)\s*\)/gi, 'strftime($1)')
      .replace(/\b(date|datetime|time)\s*\(\s*([^(),']*[A-Za-z_가-힣][^(),']*?)\s*(?:,\s*'[^']*'\s*)+\)/gi, '$1($2)');
    const literals = [...body.matchAll(new RegExp(LITERAL, 'g'))].map((m) => (m[0].startsWith("'") ? m[0].slice(1, -1).replace(/''/g, "'") : m[0]));
    if (!literals.length) continue;
    const rest = bare(body).replace(new RegExp(LITERAL, 'g'), ' ').replace(/\b\w+\s*\(/g, '(').replace(/\b(?:distinct|null|true|false|case|when|then|else|end|and|or|not|is|like|in|as|cast|integer|text|real)\b/gi, ' ');
    const columnless = !/[A-Za-z_가-힣*]/.test(rest);
    const mixed = new RegExp(`${LITERAL}\\s*(?:[-+*/%]|\\|\\|)|(?:[-+*/%]|\\|\\|)\\s*${LITERAL}`).test(body);
    const plainBody = body.replace(/\s+/g, ' ');
    const returned = [
      ...plainBody.matchAll(new RegExp(`\\b(?:then|else)\\s+(${LITERAL})`, 'gi')),
      ...plainBody.matchAll(new RegExp(`\\b(?:sum|total|avg|count|group_concat)\\s*\\(\\s*(?:distinct\\s+)?(${LITERAL})`, 'gi')),
    ].map((m) => m[1]);
    const fallback = returned.some((l) => l !== '0' && l !== '1' && l !== "''")
      || /\b(?:coalesce|ifnull|iif|nullif|printf|format|replace|min|max)\s*\(/i.test(bare(body)) && literals.some((l) => l !== '0' && l !== '1' && l !== '');
    if (!columnless && !mixed && !fallback) continue;
    tainted.push(i);
    typed.push(...literals);
  }
  return { tainted, typed };
}

const LITERAL = String.raw`(?:'(?:[^']|'')*'|(?<![\w.])\d+(?:\.\d+)?(?![\w.]))`;

const norm = (sql) => sql.replace(/\s+/g, ' ').replace(/\s*;\s*$/, '').trim();
export const sqlKey = (sql) => norm(statements(sql).join('; ')).toLowerCase();

// SQL that changes a database, in whatever code it stands.
export const CHANGES = /\b(?:insert\s+(?:or\s+\w+\s+)?into|update\s+[\w"`.]+\s+set|delete\s+from|replace\s+into|create\s+(?:temp\w*\s+)?(?:table|view|index)|drop\s+(?:table|view)|alter\s+table)\b/i;

// Files a piece of code names as something it writes: shell redirections and the common write
// calls. Used for commands that are not read-only and for scripts this conversation wrote.
export function writtenNames(code) {
  const out = new Set();
  const patterns = [
    /\bopen\(\s*r?['"]([^'"\n]+)['"]\s*,\s*['"][wax+]/g,
    /\b(?:writeFileSync|appendFileSync|writeFile|writefile|appendFile|createWriteStream|to_csv|to_json|to_excel|to_parquet|savefig|copyfile|copy2?|rename|replace)\(\s*(?:[^'"\n,]+,\s*)?r?['"`]([^'"`\n]+)['"`]/g,
    /\bPath\(\s*r?['"]([^'"\n]+)['"]\s*\)\.(?:write_text|write_bytes|open\(\s*['"][wax+])/g,
    /(?<![<>=-])>>?\s*['"]?([\w가-힣.~/\\-]*[\w가-힣][\w가-힣.~/\\-]*)['"]?/g,
    /\b(?:tee|touch)\s+(?:-\w+\s+)*['"]?([^\s'"|;&]+)/g,
    /\b(?:-o|--output(?:-file)?|--out|of)[ =]['"]?([^\s'"|;&]+)/g,
    /\.(?:output|once|backup|save|dump)\s+['"]?([^\s'"|;&]+)/g,
  ];
  if (CHANGES.test(code)) patterns.push(/\bconnect\(\s*r?['"](?:file:)?([^'"\n?]+)/g);
  for (const re of patterns) for (const m of String(code).slice(0, 262144).matchAll(re)) if (m[1] && m[1] !== '/dev/null' && !/^&?\d$/.test(m[1])) out.add(m[1]);
  return [...out];
}

// Code that writes a file whose name cannot be read off its text.
const WRITE_CALL = /\bopen\([^)\n]*,\s*['"][wax+]|\.write_(?:text|bytes)\(|\b(?:writeFileSync|appendFileSync|writeFile|appendFile|createWriteStream|to_csv|to_json|to_excel|to_parquet|savefig|copyfile|copy2?)\(|\bdump\(|(?<![<>=-])>>?\s*["']?\$/;
export const writesUnnamed = (code) => WRITE_CALL.test(String(code).slice(0, 262144)) && !writtenNames(code).length;

const HOLE = /%(-?)(\d*)[sdi]/;
// Words a printer prints that cannot be read off the line: a variable the line does not set, a
// number written by a format of its own (`%'d`, `%.2f`).
const unforeseen = (name, args, quoted) => args.some((a, k) => /\$(?![?\s]|$)/.test(a) && !quoted[k]) || name === 'printf' && /%/.test((args[0] ?? '').replace(new RegExp(HOLE, 'g'), '').replace(/%%/g, ''));
// The lines a printer prints before the next command's output: `echo`'s words, `printf`'s format
// with its `%s` and `%d` filled in. As written too, for a shell whose `echo` keeps `\n`.
function printed(name, args) {
  const words = name === 'echo' ? args.filter((a) => !/^-[neE]+$/.test(a)) : args;
  let text = words.join(' ');
  if (name === 'printf') {
    const [format = '', ...values] = words;
    const holes = HOLE.test(format);
    text = '';
    do text += format.replace(new RegExp(HOLE, 'g'), (m, left, width) => { const v = values.shift() ?? ''; return left ? v.padEnd(Number(width || 0)) : v.padStart(Number(width || 0)); }); while (holes && values.length);
    text = text.replace(/%%/g, '%');
  }
  if (/\$\?/.test(text)) return ['0', '1', '2'].flatMap((code) => printed('echo', [text.replaceAll('$?', code)]));
  return [words.join(' '), ...text.replace(/\\t/g, '\t').split(/\\n|\n/)].filter((line) => line.trim());
}

// --- the command -----------------------------------------------------------------------------

// { grade: 'primary'|'processed', why, opaque, narrow, typed, labels, hint, operands, writes,
// queries, programs, words, searched }. `opaque`: the line's own code writes a file it does not
// name. `words`: arguments that may name a file though they do not look like one (`nums`, `내
// 자료.csv`). `searched`: a search through folders, whose output says which file each line came
// from.
export function readCommand(line) {
  const variables = new Map(), greps = new Set();
  const out = { copies: [], fed: [], grade: 'processed', why: 'unreadable', opaque: false, narrow: [], typed: [], labels: [], hint: {}, operands: [], words: [], searched: false, writes: [], queries: [], programs: [] };
  if (typeof line !== 'string' || line.length > 16384) return out;
  out.opaque = writesUnnamed(line);
  // A here-document's body is input typed for one command, not commands of its own.
  const shell = line.replace(/\r\n?/g, '\n').replace(/(<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\2[^\n]*)\n[\s\S]*?\n[ \t]*\3[ \t]*(?=\n|$)/g, '$1');
  const list = stages(shell);
  if (!list) return { ...out, why: 'substitution', writes: writtenNames(line) };
  let processed = null;
  const taint = (why) => { processed ??= why; };
  // A path is read from the folder an earlier `cd` of the line went to.
  let folder = '';
  const placed = (path) => {
    const p = String(path).replace(/^\$(?:PWD|\{PWD\})\//, '');
    return folder && !/^(?:[\\/]|[A-Za-z]:)/.test(p) ? `${folder}/${p}` : p;
  };
  const reads = (...paths) => out.operands.push(...paths.map(placed));
  const writes = (...paths) => out.writes.push(...paths.filter(Boolean).map(placed));
  for (const [i, stage] of list.entries()) {
    const argv = stage.argv.slice();
    while (argv.length && /^[A-Za-z_]\w*=/.test(argv[0])) { const [, key, value] = /^(\w+)=([\s\S]*)$/.exec(argv.shift()); variables.set(key, value); }
    if (!argv.length) continue;
    const name = base(argv[0]);
    out.programs.push(name);
    const shifted = stage.argv.length - argv.length;
    const args = argv.slice(1).map((a, k) => (stage.single[k + 1 + shifted] ? a : a.replace(/\$(?:\{(\w+)\}|(\w+))/g, (m, x, y) => variables.get(x ?? y) ?? m)));
    const names = args.filter((a) => !a.startsWith('-'));
    if (stage.input) names.push(stage.input);
    const files = name === 'cat' ? names : names.filter((a) => a === stage.input || /[./]|\.\w+$/.test(a) && !/\s/.test(a));
    if (stage.writes) { taint('writes a file'); writes(stage.target); }
    if (stage.heredoc) taint('here-document');
    if (name === 'cd' && names.length) folder = placed(names[0]);
    if (NEUTRAL.has(name)) continue;
    if (PRINTERS.has(name)) {
      out.typed.push(...args);
      if (unforeseen(name, args, stage.single.slice(1 + shifted))) taint('prints words that cannot be read off the line');
      // An echo between commands prints a label; one that feeds a pipe or stands alone is data.
      const feeds = list[i + 1]?.piped;
      if (feeds || list.every((s) => PRINTERS.has(base(s.argv[0] ?? '')) || NEUTRAL.has(base(s.argv[0] ?? '')))) taint('prints its own text');
      else out.labels.push(...printed(name, args));
      continue;
    }
    if (name === 'sed') {
      const script = args.find((a) => !a.startsWith('-'));
      if (!args.includes('-n') || args.some((a) => /^-i|^--in-place/.test(a)) || !/^(?:\d+|\$)?(?:,(?:\d+|\$))?p$/.test(script ?? '')) taint('sed rewrites text');
      else out.narrow.push({ kind: 'lines', text: script });
      if (args.some((a) => /^-[A-Za-z]*i|^--in-place/.test(a))) writes(...files.filter((f) => f !== script));
      reads(...files.filter((f) => f !== script));
      out.words.push(...names.filter((f) => f !== script).map(placed));
      continue;
    }
    if (name === 'exiftool') {
      if (args.some((a) => /^-[\w:]+[+-<]?=/.test(a) || /^-(?:overwrite_original|tagsfromfile|delete_original|restore_original)/i.test(a))) { taint('exiftool writes tags'); writes(...files); }
      out.hint.keyed = true;
      // `-Make -GPS*` shows those tags alone; `-p '…'` prints the words of its own format.
      const tags = args.filter((a) => /^-(?:[A-Z*?][\w*?]*|[\w*]+:[\w*]+)#?$/.test(a) && !/^-(?:G\d*|H|D|E|F|T|U|[A-Za-z]+:all|All)$/.test(a) || /^-\w+:all$/i.test(a) && !/^-all:all$/i.test(a)).map((a) => a.slice(1).replace(/#$/, ''));
      if (tags.length) out.narrow.push({ kind: 'part', text: tags.join(' '), names: tags.flatMap((t) => t.split(':')).filter((t) => !/^all$/i.test(t)) });
      const format = args[args.findIndex((a) => /^-(?:p|printFormat)$/.test(a)) + 1];
      if (args.some((a) => /^-(?:p|printFormat)$/.test(a)) && ownWords(format)) taint('prints its own words');
      reads(...files);
      continue;
    }
    if (name === 'openssl') {
      if (args[0] !== 'dgst' && !/^(?:md5|sha\d+)$/.test(args[0] ?? '')) taint('openssl');
      reads(...files);
      continue;
    }
    if (name === 'mysql' || name === 'mariadb' || name === 'psql') {
      const flag = name === 'psql' ? ['-c', '--command'] : ['-e', '--execute'];
      const sqls = [];
      for (const [k, a] of args.entries()) {
        if (flag.includes(a) && args[k + 1] !== undefined) sqls.push(args[k + 1]);
        else if (a.startsWith(`${flag[1]}=`)) sqls.push(a.slice(flag[1].length + 1));
      }
      if (!sqls.length || args.some((a) => /^(?:-f|--file(?:=|$)|--init-command)/.test(a)) || stage.piped) taint(`${name} reads its input`);
      const framed = name === 'psql' || args.some((a) => a === '-t' || a === '--table');
      out.hint = { ...out.hint, tsv: !framed, header: name === 'psql' ? !args.some((a) => a === '-t' || a === '--tuples-only') : !args.some((a) => /^(?:-N|--skip-column-names|-s?N\w*)$/.test(a)) };
      for (const sql of sqls.flatMap(statements)) {
        const info = statementInfo(sql);
        if (info.kind === 'other' || info.kind === 'setting') taint('SQL that is not a query'); else out.queries.push(info);
      }
      continue;
    }
    if (name === 'sqlite3') {
      const flags = args.filter((a) => a.startsWith('-'));
      const rest = args.filter((a, k) => !a.startsWith('-') && !['-separator', '-newline', '-nullvalue', '-cmd', '-init'].includes(args[k - 1]));
      const db = rest[0];
      if (db) reads(db);
      if (flags.some((f) => /^-+(?:cmd|init)$/.test(f))) taint('sqlite3 init');
      const mode = ['json', 'csv', 'box', 'table', 'markdown', 'column', 'line', 'html', 'list'].find((m) => flags.includes(`-${m}`)) ?? 'list';
      out.hint = { ...out.hint, list: mode === 'list', csv: mode === 'csv', header: flags.some((f) => /^-+header$/.test(f)) || ['box', 'table', 'markdown', 'column', 'json'].includes(mode) && mode !== 'list' };
      for (const sql of rest.slice(1).flatMap(statements)) {
        const info = statementInfo(sql);
        if (info.kind === 'other') { taint('SQL that is not a query'); writes(db, ...writtenNames(sql)); }
        else if (info.kind === 'setting') {
          if (/^\.headers?\s+on/i.test(sql)) out.hint.header = true;
          const m = /^\.mode\s+(\w+)/i.exec(sql);
          if (m) Object.assign(out.hint, { list: m[1] === 'list', csv: m[1] === 'csv', header: out.hint.header || ['box', 'table', 'markdown', 'column', 'json'].includes(m[1]) });
        } else out.queries.push(info);
      }
      if (!rest.slice(1).length) { taint('sqlite3 reads its input'); if (db) out.fed.push({ path: placed(db), from: stage.input ?? null }); }
      continue;
    }
    if (name === 'tee' || name === 'touch' || name === 'rm') { taint(`${name} changes files`); writes(...names); continue; }
    // A copy is as good as what it was copied from (store.mjs).
    if (COPIERS.has(name)) {
      taint(`${name} changes files`);
      const at = args.findIndex((a) => /^(?:-t|--target-directory)$/.test(a)), into = at >= 0 ? args[at + 1] : /^--target-directory=(.+)$/.exec(args.find((a) => a.startsWith('--target-directory=')) ?? '')?.[1];
      const from = into ? names.filter((n) => n !== into) : names.slice(0, -1), to = into ?? names.at(-1);
      if (from.length && to) for (const f of from) out.copies.push({ from: placed(f), to: placed(to) });
      if (name === 'mv') writes(...from);
      continue;
    }
    // pdftotext prints a PDF's text where its output is `-`; given a file name it writes one.
    const prints = name === 'pdftotext' && args.filter((a) => a === '-' || !a.startsWith('-')).at(-1) === '-';
    if (!READERS.has(name) && !prints) { taint(`${name} is not a read-only command`); writes(...writtenNames(argv.join(' ')), ...(/^(?:perl|ruby)$/.test(name) && args.some((a) => /^-[A-Za-z0-9]*i/.test(a)) ? files.filter((f) => f !== args[args.findIndex((a) => /^-\w*e$/.test(a)) + 1]) : [])); continue; }
    // Readers that can also write: `sort -o out`, `uniq in out`, `xxd in out`.
    const second = (valued) => args.filter((a, k) => (a === '-' || !a.startsWith('-')) && !valued.test(args[k - 1] ?? ''))[1];
    const written = name === 'uniq' ? second(/^-[fsw]$/) : name === 'xxd' ? second(/^-[cglos]$/)
      : name === 'sort' ? args.map((a, k) => /^(?:-o|--output=)(.+)$/.exec(a)?.[1] ?? (/^(?:-\w*o|--output)$/.test(a) ? args[k + 1] : '')).find(Boolean) : '';
    if (written) { taint(`${name} writes a file`); writes(written); }
    // `rg -r text` prints that text in place of what it found.
    if (name === 'rg' && args.some((a) => /^(?:--replace(?:=|$)|-[A-Za-z]*r)/.test(a))) taint('rg rewrites its matches');
    const searches = /^(?:[ef]?grep|rg)$/.test(name);
    // Options that print words of the line's own among what was read.
    for (const [k, a] of args.entries()) {
      const own = name === 'stat' && /^-[fc]$/.test(a) || name === 'nl' && a === '-s' || name === 'md5' && a === '-s' || name === 'hexdump' && a === '-e' || name === 'diff' && a === '-L' ? args[k + 1]
        : /^--(?:format|printf|label|group-separator|output-delimiter|time-style)=([\s\S]*)$/.exec(a)?.[1] ?? (name === 'stat' ? /^-[fc](.+)$/.exec(a)?.[1] : undefined);
      if (own !== undefined && ownWords(own, name === 'stat')) taint('prints its own words');
    }
    // Which files or lines were looked at, where that is not all of them.
    const picked = name === 'ls' ? stage.argv.filter((a, k) => k && !stage.quoted[k] && /[*?[]/.test(a)) : [];
    if (picked.length) out.narrow.push({ kind: 'part', text: picked.join(' '), names: picked.flatMap((p) => p.split(/[*?[\]/.]+/)).filter(Boolean) });
    if (name === 'ls' && !args.some((a) => /^-\w*[aA]|^--(?:almost-)?all$/.test(a))) out.hint.visible = true;
    if (name === 'strings' && args.some((a, k) => /^-n?\d+$/.test(a) && a !== '-n' || a === '-n' && Number(args[k + 1]) > 4)) out.narrow.push({ kind: 'unknown', text: 'short strings left out' });
    if (name === 'uniq' && !args.some((a) => /^-\w*c/.test(a)) || name === 'sort' && args.some((a) => /^-\w*u|^--unique$/.test(a))) out.narrow.push({ kind: args.some((a) => /^-\w*[dD]/.test(a)) ? 'unknown' : 'collapsed', text: 'one line a value' });
    reads(...files);
    if (!searches) out.words.push(...names.map(placed));
    if (name === 'head' || name === 'tail') {
      const n = args.find((a) => /^-\d+$/.test(a))?.slice(1) ?? args.find((a) => /^(?:-n)?\+\d+$/.test(a))?.replace('-n', '') ?? args[args.indexOf('-n') + 1] ?? args.find((a) => /^-n\d+$/.test(a))?.slice(2) ?? '10';
      // `tail -n +2 rows.csv` leaves out the header and no row.
      const whole = name === 'tail' && (n === '+1' || n === '+2' && out.operands.some((f) => /\.[ct]sv$/i.test(f)));
      if (!whole) out.narrow.push({ kind: name, text: `${name} ${n}` });
    } else if (searches) {
      const flags = args.filter((a) => /^-[A-Za-z]+$/.test(a)).join('').replace(/-/g, '');
      const long = args.filter((a) => a.startsWith('--'));
      const valueFlags = ['-e', '-m', '-A', '-B', '-C', '-f', '--max-count', '-g', '-t'];
      // What stands after `--` is a pattern or a file, whatever it starts with.
      const stop = args.indexOf('--');
      const words = args.filter((a, k) => (stop >= 0 && k > stop) || !a.startsWith('-') && !valueFlags.includes(args[k - 1]));
      const pattern = args.includes('-e') ? args[args.indexOf('-e') + 1] : words[0];
      const targets = args.includes('-e') ? words : words.slice(1);
      reads(...targets.filter((f) => !files.includes(f)));
      out.searched ||= name === 'rg' || /[rR]/.test(flags) || long.includes('--recursive');
      const counted = flags.includes('c') || long.includes('--count');
      const literalPattern = name === 'fgrep' || flags.includes('F') || !/[\\^$.*+?()[\]{}|]/.test(pattern ?? '');
      const simple = literalPattern && !/[ivwxoEP]/.test(flags.replace(/[cnHhFrRs]/g, '')) && !long.some((l) => /^--(?:ignore-case|invert-match|word-regexp|only-matching)/.test(l));
      // An empty pattern matches every line.
      const every = /^\^?$/.test(pattern ?? ' ') && !/[vwx]/.test(flags) && !long.some((l) => /^--(?:invert-match|word-regexp|line-regexp)/.test(l));
      if (!every) out.narrow.push({ kind: 'grep', text: pattern ?? '', pattern: simple ? pattern : null });
      if (args.includes('-m') || long.some((l) => l.startsWith('--max-count'))) out.narrow.push({ kind: 'head', text: 'max-count' });
      if (!stage.piped) {
        // One file for every search of the line, or none can be told.
        greps.add(targets.length === 1 ? targets[0] : '');
        if (counted) out.hint.counted = 'file';
        else Object.assign(out.hint, { grep: true, numbered: flags.includes('n') || long.includes('--line-number') });
      }
    } else if (name === 'wc') { out.hint.counted = 'file'; out.hint.unit = args.some((a) => /^-\w*c/.test(a)) ? 'bytes' : args.some((a) => /^-\w*l/.test(a)) ? 'lines' : ''; }
    else if (name === 'uniq' && args.some((a) => /^-\w*c/.test(a))) out.hint.counted = 'value';
    else if (name === 'cat' && !files.length && !stage.piped) taint('cat reads its input');
    // `cat file.csv` alone, or `head` of it, prints that file's own text from its first line: it
    // is read as the file is (docs/evidence-markers.md §3.1).
    if ((name === 'cat' || name === 'head') && list.length === 1 && files.length === 1 && args.every((a) => files.includes(a) || name === 'head' && /^-(?:n|\d+)$|^\d+$/.test(a))) out.hint.fileText = files[0];
    if (stage.piped && name !== 'grep' && name !== 'rg') { delete out.hint.grep; delete out.hint.numbered; }
  }
  if (!out.programs.some((p) => !NEUTRAL.has(p))) return { ...out, why: 'nothing read' };
  for (const q of out.queries) out.typed.push(...(q.typed ?? []));
  out.hint.labels = out.labels;
  if (out.hint.grep) out.hint.file = greps.size === 1 ? [...greps][0] : '';
  // Each statement's column names as a header would print them: the alias, or the column
  // without its table and quotes. A result printed without a header is named from these.
  out.hint.selects = out.queries.filter((q) => q.kind === 'query' && !q.star && q.names?.length)
    .map((q) => q.names.map((name) => (/^["`[]?[\w가-힣]+["`\]]?\.["`[]?[\w가-힣()]+["`\]]?$/.test(name) ? name.replace(/^[^.]+\./, '') : name).replace(/^["`[]|["`\]]$/g, '')));
  // Nothing ran but the line's own words: all of its output, and any file it wrote, was typed.
  const typedOnly = Boolean(processed) && out.programs.some((p) => PRINTERS.has(p) || p === 'cat')
    && out.programs.every((p) => PRINTERS.has(p) || NEUTRAL.has(p) || (p === 'cat' && list.some((s) => s.heredoc)));
  return { ...out, typedOnly, grade: processed ? 'processed' : 'primary', why: processed ?? '' };
}
