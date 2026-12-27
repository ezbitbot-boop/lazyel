// What a command line says about its own output (docs/evidence-markers.md §2): whether every
// stage only reads, what the command narrowed (WHERE, LIMIT, head, a search word), which values
// it typed in itself, which files it touched, and how its output is laid out. The line is read as
// text only; nothing is run.

import { looksWindows, readWindows, windowsWrittenNames } from './windows-commands.mjs';

// Words of a line with quotes resolved, and the operators between them as their own tokens.
function tokens(line) {
  const out = [];
  let word = '', quoted = false, any = false, sub = false;
  const end = () => { if (any) out.push({ text: word, quoted, sub }); word = ''; quoted = false; any = false; sub = false; };
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (c === "'" || c === '"') {
      const close = c === "'" ? line.indexOf("'", i + 1) : (() => { let j = i + 1; while (j < line.length && line[j] !== '"') j += line[j] === '\\' ? 2 : 1; return j < line.length ? j : -1; })();
      if (close < 0) return null;
      word += c === '"' ? line.slice(i + 1, close).replace(/\\(["\\$`])/g, '$1') : line.slice(i + 1, close);
      if (c === '"' && /(?<!\\)(?:\$\(|`)/.test(line.slice(i + 1, close))) sub = true;
      quoted = true; any = true; i = close;
    } else if (c === '\\' && i + 1 < line.length) {
      if (line[i + 1] !== '\n') { word += line[i + 1]; any = true; }
      i += 1;
    } else if (/\s/.test(c)) {
      end();
      if (c === '\n') out.push({ op: ';' });
    } else if (c === '|' || c === ';' || c === '&' || c === '<' || c === '>') {
      let op = c;
      if ((c === '|' || c === '&' || c === '>' || c === '<') && line[i + 1] === c) { op += c; i += 1; }
      if ((c === '>' || c === '<') && line[i + 1] === '&') { op += '&'; i += 1; }
      // `&> FILE` sends both streams there, as `>& FILE` does.
      if (c === '&' && op === '&' && line[i + 1] === '>') { i += 1; op = line[i + 1] === '>' ? '>>' : '>&'; if (op === '>>') i += 1; }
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

// Simple commands of the line: { argv, pipedFrom, writes, heredoc }.
function stages(line) {
  const list = tokens(line);
  if (!list) return null;
  const out = [];
  let current = { argv: [], quoted: [], piped: false, writes: false, heredoc: false };
  const push = (next) => {
    current.next = next;
    if (current.argv.length || current.writes) out.push(current);
    current = { argv: [], quoted: [], piped: next === '|', writes: false, heredoc: false };
  };
  for (let i = 0; i < list.length; i += 1) {
    const t = list[i];
    if (!t.op) { current.argv.push(t.text); current.quoted.push(t.quoted); current.sub ||= t.sub; continue; }
    if (['|', ';', '&&', '||', '&'].includes(t.op)) { push(t.op); continue; }
    current.redirected = true;
    if (t.op === '<<' || t.op === '<<<') {
      // `<<<` is read as `<<` and `<`.
      const string = list[i + 1]?.op === '<';
      Object.assign(current, { heredoc: true, string, [string ? 'text' : 'tag']: list[i + (string ? 2 : 1)]?.text });
      i += 1;
    }
    else if (t.op === '<') { current.stdin = list[i + 1]?.text; i += 1; }
    else if (t.op === '<&' || t.op === '>&' && /^(?:\d+-?|-)?$/.test(list[i + 1]?.text ?? '')) i += 1;
    // `>& FILE` sends both streams there.
    else if (t.op === '>' || t.op === '>>' || t.op === '>&') {
      // `>| FILE` overwrites whatever the shell was told to keep.
      if (t.op === '>' && list[i + 1]?.op === '|' && list[i + 2]?.text !== undefined) i += 1;
      const target = list[i + 1]?.text;
      if (target === '/dev/null') current[t.fd === '2' ? 'hushed' : 'mute'] = true;
      else if (!/^&?\d$/.test(target ?? '')) { current.writes = true; current.target = target; }
      i += 1;
    }
  }
  push(null);
  return out;
}

const base = (word) => word.replace(/^.*[\\/]/, '');
// What `wc` prints, in its own order: lines, words, characters, bytes.
const wcColumns = (args) => {
  const flags = args.map((a) => (/^-[A-Za-z]+$/.test(a) ? a.slice(1) : ({ '--lines': 'l', '--words': 'w', '--chars': 'm', '--bytes': 'c' })[a] ?? '')).join('');
  return [['lines', 'l'], ['words', 'w'], ['chars', 'm'], ['bytes', 'c']].filter(([, f]) => (flags ? flags.includes(f) : f !== 'm')).map(([name]) => name);
};
const lIsMaxCount = (a) => a === '--max-count' || a.startsWith('--max-count=');
const READERS = new Set(['cat', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'wc', 'sort', 'uniq', 'cut', 'nl', 'ls', 'stat', 'file',
  'strings', 'xxd', 'hexdump', 'shasum', 'sha1sum', 'sha256sum', 'sha512sum', 'md5', 'md5sum', 'cmp', 'diff', 'pdfinfo', 'mdls']);
const NEUTRAL = new Set(['cd', 'true', ':', 'pwd']);
const PRINTERS = new Set(['echo', 'printf']);

// The files a command changes where they stand (`sed -i`, `perl -pi`, `truncate`, `git restore FILE`):
// nothing on the line redirects into them. Null for a command that edits no file in place.
const SUBSTITUTE = { gsed: 'sed', gawk: 'awk' };
function editedFiles(command, args) {
  const name = SUBSTITUTE[command] ?? command;
  const plain = (valued = null) => args.filter((a, k) => a !== '--' && !a.startsWith('-') && !(k && valued?.test(args[k - 1])));
  if (name === 'sed') {
    if (!args.some((a) => /^-[nErsuz]*i/.test(a) || /^--in-place(?:=|$)/.test(a))) return null;
    const files = [];
    let script = false;
    for (let k = 0; k < args.length; k += 1) {
      const a = args[k];
      if (/^-[nErsuz]*[ef]$/.test(a) || /^--(?:expression|file)$/.test(a)) { script = true; k += 1; }
      else if (/^-[nErsuz]*[ef]./.test(a) || /^--(?:expression|file)=/.test(a)) script = true;
      // BSD sed takes the backup's suffix as a word of its own: `-i ''`, `-i .bak`.
      else if (/^-[nErsuz]*i$/.test(a)) { if (/^(?:\.\w+)?$/.test(args[k + 1] ?? 'x')) k += 1; }
      else if (!a.startsWith('-')) files.push(a);
    }
    return script ? files : files.slice(1);
  }
  if (name === 'perl' || name === 'ruby') {
    if (!args.some((a) => /^-(?![MmI])[A-Za-z0-9]*i/.test(a))) return null;
    const code = args.findIndex((a) => /^-(?![MmI])[A-Za-z0-9.]*[eE]$/.test(a));
    return code < 0 ? plain().slice(1) : args.slice(code + 2).filter((a) => !a.startsWith('-'));
  }
  if (name === 'awk') return args.some((a, k) => a === 'inplace' && /^(?:-i|--include)$/.test(args[k - 1] ?? '')) ? plain(/^(?:-i|--include|-v|-F|-f)$/).slice(args.includes('-f') ? 0 : 1) : null;
  if (name === 'yq') return args.some((a) => /^-[A-Za-z]*i$/.test(a) || a === '--inplace') ? plain().slice(-1) : null;
  if (name === 'truncate') return plain(/^(?:-[sr]|--size|--reference)$/);
  if (name === 'patch') return plain(/^-[dDFgiopBYzr]$/).slice(0, 1);
  if (['sponge', 'dos2unix', 'unix2dos'].includes(name)) return plain();
  if (['rsync', 'install', 'ln'].includes(name)) return plain().slice(-1);
  if (name === 'git' && ['checkout', 'restore'].includes(args[0])) {
    const end = args.indexOf('--');
    return end >= 0 ? args.slice(end + 1) : args.slice(1).filter((a, k, all) => !a.startsWith('-') && !/^(?:-[bBs]|--source)$/.test(all[k - 1] ?? '') && /[./]/.test(a));
  }
  return null;
}

// The files a download writes over: not one shown on the screen, kept where it is already there, or saved in another folder.
const FETCH = {
  curl: { file: /^(?:-[aBfgGiIjJkKlLnNOpqRsSvZ#0-9]*o|--output(?:=|$))(.*)$/s, folder: /^--output-dir(?:=(.*))?$/s, address: /^(?:-[aBfgGiIjJklLnNpqRsSvZ#0-9]*O|--remote-name(?:-all)?$)/, keep: /^--no-clobber$/ },
  // Without -N, -c or -r a file that is there stays and the new one is called `data.csv.1`.
  wget: { file: /^(?:-[bdqvFcNSxHkKmpLrE]*O|--output-document(?:=|$))(.*)$/s, folder: /^(?:-[bdqvFcNSxHkKmpLrE]*P|--directory-prefix(?:=|$))(.*)$/s, address: /^(?:-[bdqvFSxHkKpLE]*[Ncrm]|--(?:timestamping|continue|recursive|mirror)$)/, keep: /^(?:--spider|-nc|--no-clobber)$/, log: /^(?:-[bdqvFcNSxHkKmpLrE]*[oa]|--(?:output|append-output)-file(?:=|$)|--append-output(?:=|$))(.*)$/s },
};
function fetched(name, args) {
  const { file, folder, address, keep, log } = FETCH[name], out = [], logs = [], urls = [];
  let dir = '', byAddress = false;
  if (args.some((a) => keep.test(a))) return [];
  for (let k = 0; k < args.length; k += 1) {
    const value = (re) => { const m = re?.exec(args[k]); return m && (m[1] || args[(k += 1)] || ''); };
    let v;
    if ((v = value(folder)) !== null && v !== undefined) dir = v.replace(/\/+$/, '');
    else if ((v = value(file)) !== null && v !== undefined) out.push(v);
    else if ((v = value(log)) !== null && v !== undefined) logs.push(v);
    else if (address.test(args[k])) byAddress = true;
    else if (!args[k].startsWith('-') && /^(?:[a-z]+:\/\/)?[\w.-]+\.[a-z]{1,}[^\s]*\/|^(?:[a-z]+:\/\/|localhost[:/])/i.test(args[k])) urls.push(args[k].replace(/^[a-z]+:\/\//i, ''));
  }
  const within = (p) => (dir && !p.startsWith('/') ? `${dir}/${p}` : p);
  // wget puts -O where it says, whatever -P is.
  const named = name === 'wget' ? out : out.map(within);
  if (byAddress && !(name === 'wget' && out.length)) named.push(...urls.map((u) => u.replace(/[?#].*$/, '').split('/').slice(1).at(-1)).filter(Boolean).map(within));
  return [...named, ...logs].filter((p) => p && p !== '-' && p !== '/dev/null');
}

// Only bind labelled blocks if each label frames exactly one direct numbered grep.
// With an unlabelled producer, two greps could print indistinguishable `42:…` rows.
function grepSections(stages) {
  const labels = new Map();
  let label;
  for (const stage of stages) {
    if (stage.redirected || ![null, ';', '&&'].includes(stage.next)) return null;
    const [name, arg] = stage.argv;
    if (base(name ?? '') === 'echo' && stage.quoted[1] && stage.argv.length === 2 && /^={2,}[^\\$`\r\n]+={2,}$/.test(arg.trim())) {
      if (label || labels.has(arg.trim())) return null;
      label = arg.trim();
    } else if (stage.grep?.numbered && label) {
      // Only grep flags that take no value and neither rewrite nor reorder rows.
      // The first argument after those flags is the pattern; the rest are file operands.
      let pattern = 1;
      while (/^-[EFHhinsvwx]+$/.test(stage.argv[pattern] ?? '')) pattern += 1;
      if (stage.argv[pattern] === '--') pattern += 1;
      const files = stage.argv.slice(pattern + 1);
      if (base(name) !== 'grep' || !files.length || stage.argv.slice(pattern).some((word) => word.startsWith('-'))) return null;
      labels.set(label, files.length === 1 ? stage.grep.file : '');
      label = null;
    } else if (label || !['true', ':'].includes(name)) return null;
  }
  return !label && labels.size ? labels : null;
}

// --- SQL -------------------------------------------------------------------------------------

export function stripSqlComments(sql) {
  let out = '', quote = null;
  for (let i = 0; i < sql.length; i += 1) {
    const c = sql[i], next = sql[i + 1];
    if (quote) {
      out += c;
      if (c === quote) {
        if (quote !== ']' && next === quote) { out += next; i += 1; }
        else quote = null;
      }
      continue;
    }
    if (c === "'" || c === '"' || c === '`' || c === '[') { quote = c === '[' ? ']' : c; out += c; continue; }
    if (c === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') { out += ' '; i += 1; }
      if (i < sql.length) out += '\n';
      continue;
    }
    if (c === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) {
        out += sql[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i < sql.length) { out += '  '; i += 1; }
      continue;
    }
    out += c;
  }
  return out;
}

const SQL_QUOTED = /'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]/g;
export const maskSql = (sql, identifiers = false) => sql.replace(SQL_QUOTED, (m) => (identifiers && m[0] !== "'" ? '_' : ' ').padEnd(m.length));
const bare = (sql) => maskSql(stripSqlComments(sql));

function statements(sql) {
  const cleaned = stripSqlComments(sql);
  const plain = maskSql(cleaned);
  const out = [];
  let at = 0;
  const dot = /\s*\./y;
  let setting = dot.test(plain);
  for (const m of plain.matchAll(/[;\n]/g)) {
    if (m[0] === '\n' && !setting) continue;
    out.push(cleaned.slice(at, m.index).trim());
    at = m.index + 1;
    dot.lastIndex = at;
    setting = dot.test(plain);
  }
  out.push(cleaned.slice(at).trim());
  return out.filter(Boolean);
}

// Projection and argument lists share the same rule: commas in quoted values
// and nested expressions do not separate the top-level items.
function sqlItems(sql, plain = maskSql(sql)) {
  const out = [];
  let from = 0, depth = 0;
  for (const m of plain.matchAll(/[(),]/g)) {
    if (m[0] === '(') depth += 1;
    else if (m[0] === ')') depth -= 1;
    else if (depth === 0) { out.push(sql.slice(from, m.index)); from = m.index + 1; }
  }
  out.push(sql.slice(from));
  return out;
}

const sqlColumns = (expr) => maskSql(expr, true).replace(/\b\w+\s*\(/g, '(');
const SELECT_END = /\bselect\b([\s\S]*?)(?=\b(?:from|where|group\s+by|having|order\s+by|limit|offset|union|intersect|except)\b|$)/gi;
const literal = (text) => {
  const t = text.trim();
  const q = /^'((?:[^']|'')*)'$/.exec(t);
  return q ? q[1].replace(/''/g, "'") : /^-?\d+(?:\.\d+)?$/.test(t) ? t : null;
};

// `(id = 5)` without the brackets around all of it.
function unwrapped(text) {
  let t = text.trim();
  for (;;) {
    const plain = bare(t);
    let depth = 0, close = -1;
    if (plain[0] !== '(') return t;
    for (let i = 0; i < plain.length && close < 0; i += 1) { if (plain[i] === '(') depth += 1; else if (plain[i] === ')' && (depth -= 1) === 0) close = i; }
    if (close !== t.length - 1) return t;
    t = t.slice(1, -1).trim();
  }
}

// `col op literal AND …` as marker-style conditions, or null when it is anything else. A column
// may be written quoted: `"recorded(L)" >= 142326` is the condition `recorded(L)>=142326`.
function conditions(where) {
  where = unwrapped(where);
  const plain = bare(where);
  if (/\b(?:or|in|not|between|exists|select|case)\b/i.test(plain)) return null;
  const out = [];
  let from = 0;
  const cut = (to) => { const part = where.slice(from, to).trim(); from = to + 3; return part; };
  const parts = [];
  for (const m of plain.matchAll(/\band\b/gi)) parts.push(cut(m.index));
  parts.push(where.slice(from).trim());
  for (const given of parts) {
    let part = unwrapped(given);
    if (/[()]/.test(bare(part))) return null;
    // `5 < id` is `id > 5`.
    const turned = /^('(?:[^']|'')*'|-?\d+(?:\.\d+)?)\s*(==|=|!=|<>|>=|<=|>|<)\s*([^\s'<>=!].*)$/su.exec(part);
    if (turned) part = `${turned[3]} ${turned[2].replace(/^[<>](?!>)/, (c) => (c === '<' ? '>' : '<'))} ${turned[1]}`;
    const m = /^(?:"([^"]+)"|\[([^\]]+)\]|`([^`]+)`|([\p{L}_][\p{L}\p{N}_.]*))\s*(==|=|!=|<>|>=|<=|>|<|like\b|is\b)\s*(.+)$/isu.exec(part);
    if (!m) return null;
    m.splice(1, 4, m[1] ?? m[2] ?? m[3] ?? m[4]);
    const value = literal(m[3]);
    if (value === null) return null;
    const op = m[2].toLowerCase();
    if (op === 'like') {
      const inner = /^%([^%_]+)%$/.exec(value);
      if (!inner) return null;
      out.push(`${m[1]}~${inner[1]}`);
    } else out.push(`${m[1]}${op === '==' || op === 'is' ? '=' : op === '<>' ? '!=' : op}${value}`);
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
  if (/\b(?:insert|update|delete|create|drop|alter|attach|vacuum)\b|\breplace\s+into\b|\bor\s+replace\b/i.test(plain)) return { kind: 'other', sql };
  // For WITH queries, skip balanced CTE definitions to find the outer SELECT, and collect any
  // bare constant literals selected inside the CTEs into `typed` so they cannot pass as evidence.
  let outerOffset = 0;
  const cteTyped = [];
  const cteTaintedNames = new Set();
  const cteNames = new Set();
  let unnamedCte = false;
  if (head === 'with') {
    let depth = 0, declaration = 0;
    let cteStart = -1;
    for (let i = 0; i < plain.length; i += 1) {
      if (plain[i] === '(') {
        if (depth === 0) {
          const prefix = plain.slice(declaration, i);
          if (/\bas\s*(?:(?:not\s+)?materialized\s*)?$/i.test(prefix)) {
            cteStart = i + 1;
            const name = /^(?:with(?:\s+recursive)?|,)\s*([\w$]+)(?:\s*\([^()]*\))?\s+as\s*(?:(?:not\s+)?materialized\s*)?$/i.exec(prefix.trimStart())?.[1];
            if (name) cteNames.add(name.toLowerCase()); else unnamedCte = true;
          }
        }
        depth += 1;
      } else if (plain[i] === ')') {
        depth -= 1;
        if (depth === 0 && cteStart >= 0) {
          const cteSql = sql.slice(cteStart, i);
          const ctePlain = plain.slice(cteStart, i);
          for (const sm of ctePlain.matchAll(SELECT_END)) {
            for (const cItem of sqlItems(cteSql.slice(sm.index + 6, sm.index + sm[0].length), sm[1])) {
              const cBody = cItem.replace(/\bas\s+(?:"[^"]*"|'[^']*'|\[[^\]]*\]|`[^`]*`|[\w가-힣]+)\s*$/i, '')
                .replace(new RegExp(`^(\\s*${LITERAL})\\s+(?:"[^"]*"|'[^']*'|\\[[^\\]]*\\]|\`[^\`]*\`|[A-Za-z_가-힣][\\w가-힣]*)\\s*$`, 'i'), '$1');
              const cLits = [...cBody.matchAll(new RegExp(LITERAL, 'g'))].map((m) => (m[0].startsWith("'") ? m[0].slice(1, -1).replace(/''/g, "'") : m[0]));
              if (!cLits.length) continue;
              const cRest = sqlColumns(cBody).replace(new RegExp(LITERAL, 'g'), ' ').replace(/\b(?:distinct|null|true|false|as|cast|integer|text|real)\b/gi, ' ');
              if (!/[A-Za-z_가-힣*]/.test(cRest)) {
                cteTyped.push(...cLits);
                const cAlias = /\bas\s+(?:"([^"]*)"|'([^']*)'|\[([^\]]*)\]|`([^`]*)`|([\w가-힣]+))\s*$/i.exec(cItem)
                  ?? new RegExp(`^\\s*${LITERAL}\\s+(?:"([^"]*)"|'([^']*)'|\\[([^\\]]*)\\]|\`([^\`]*)\`|([A-Za-z_가-힣][\\w가-힣]*))\\s*$`, 'i').exec(cItem);
                const name = cAlias ? (cAlias[1] ?? cAlias[2] ?? cAlias[3] ?? cAlias[4] ?? cAlias[5]) : null;
                if (name) cteTaintedNames.add(name.toLowerCase());
              }
            }
          }
          declaration = i + 1;
          const next = /\s*select\b/iy;
          next.lastIndex = declaration;
          if (next.test(plain)) { outerOffset = declaration; break; }
          cteStart = -1;
        }
      }
    }
  }
  const outerSql = sql.slice(outerOffset);
  const outerPlain = plain.slice(outerOffset);
  // Only the clauses of the statement itself: `COUNT(*) FILTER (WHERE …)` narrows one column of it, and
  // `offset` may be a column.
  let nest = 0;
  const flat = outerPlain.replace(/[()]|[^()]+/g, (part) => { if (part === '(') { nest += 1; return part; } if (part === ')') { nest -= 1; return part; } return nest > 0 ? ' '.repeat(part.length) : part; });
  const at = (word) => { const m = new RegExp(word === 'offset' ? '\\boffset\\s+(?=[\\d?:])' : `\\b${word}\\b`, 'i').exec(flat); return m ? m.index : -1; };
  const from = at('from');
  if (from < 0) return { kind: 'label', sql, typed: cteTyped };
  const list = outerSql.slice(outerPlain.search(/\bselect\b/i) + 6, from);
  const ends = ['group\\s+by', 'having', 'order\\s+by', 'limit', 'offset', 'union', 'window'].map((w) => at(w)).filter((n) => n >= 0);
  const whereAt = at('where');
  const where = whereAt < 0 ? '' : outerSql.slice(whereAt + 5, Math.min(outerSql.length, ...ends.filter((n) => n > whereAt))).trim();
  const narrow = [];
  let disclosed = [];
  if (where) {
    const list2 = conditions(where);
    if (list2) disclosed = list2;
    narrow.push({ kind: 'where', text: where, conditions: list2 });
  }
  for (const word of ['having', 'limit', 'offset']) if (at(word) >= 0) narrow.push({ kind: word, text: outerSql.slice(at(word)).trim() });
  // A query inside a query or a set operation may leave rows out in a way no condition list
  // says: whether it did is unclear, not certain. A join by itself narrows nothing. DISTINCT makes one
  // of equal rows, which matters where the line speaks for all.
  if ((plain.match(/\bselect\b/gi) ?? []).length > 1 || /\b(?:union|intersect|except)\b/i.test(plain)) narrow.push({ kind: 'nested', text: 'nested query or set operation' });
  else if (/^\s*distinct\b/i.test(list)) narrow.push({ kind: 'distinct', text: 'select distinct' });
  const items = sqlItems(list);
  const names = items.map((item) => {
    const alias = /\bas\s+(?:"([^"]+)"|'([^']+)'|`([^`]+)`|\[([^\]]+)\]|([\p{L}_][\p{L}\p{N}_]*))\s*$/iu.exec(item)
      // `COUNT(*) cnt`, `amount amt`, `SUM(amount) "합계(원)"`: AS may be left out.
      ?? /[\p{L}\p{N}_)"'`\]](?:\s+|(?<=\)))(?:"([^"]+)"|'([^']+)'|`([^`]+)`|\[([^\]]+)\]|(?!(?:end|null|asc|desc|not|and|or|is|in|like|between|collate|nocase|distinct)\b)([\p{L}_][\p{L}\p{N}_]*))\s*$/iu.exec(item.trim().replace(/^distinct\s+/i, ''));
    return alias ? alias.slice(1).find((name) => name !== undefined) : item.trim().replace(/^distinct\s+/i, '');
  });
  // A column made from a value typed into the SELECT list was not read from the data: a bare
  // constant (`SELECT 96000 AS x`, `SELECT 96000 x`), arithmetic on constants only, or a
  // fallback literal (`COALESCE(x, 96000)`, `THEN 96000`). Function arguments and calculations
  // over real columns (`ROUND(MAX(v) / 10.0, 1)`, `v / 1000.0`, `datetime(ts, '+9 hours')`)
  // are allowed.
  // An unused CTE cannot taint a column of the outer statement. Leave complex
  // FROM/JOIN forms conservative when not every relation can be identified here.
  const source = /^\s*from\s+([\w$.]+)(?:\s+(?:as\s+)?[\w$]+)?(?=\s*(?:\b(?:where|group|having|order|limit|offset)\b|$))/i.exec(outerPlain.slice(from));
  const usesCte = unnamedCte || !source || cteNames.has(source[1].toLowerCase()) || /\b(?:select|union|intersect|except)\b/i.test(outerPlain.slice(from));
  const tainted = [], computed = [], typed = usesCte ? [...cteTyped] : [];
  // Values typed into a query inside this one (`(SELECT 999000)`, `FROM (SELECT 2 AS id, 999000 AS x)`), of
  // three letters or more: `SELECT 1` only asks whether there is a row.
  const inner = [];
  for (const m of outerPlain.matchAll(/\(\s*select\b([^()]*?)(?=\bfrom\b|\bunion\b|\))/gi)) {
    // `WHERE amount >= (SELECT 5000)` is a condition.
    if (/(?:[<>=]|\b(?:in|any|all|exists|between|and))\s*$/i.test(outerPlain.slice(0, m.index))) continue;
    const start = m.index + m[0].length - m[1].length;
    for (const item of sqlItems(outerSql.slice(start, start + m[1].length), m[1])) {
      const value = new RegExp(`^\\s*(${LITERAL})(?:\\s+(?:as\\s+)?[\\w가-힣"]+)?\\s*$`, 'i').exec(item)?.[1];
      const plainValue = value?.startsWith("'") ? value.slice(1, -1).replace(/''/g, "'") : value;
      if (plainValue !== undefined && plainValue.length >= 3) inner.push(plainValue);
    }
  }
  for (const [i, item] of items.entries()) {
    if (usesCte && cteTaintedNames.size) {
      const expr = item.replace(/\bas\s+(?:"[^"]*"|'[^']*'|\[[^\]]*\]|`[^`]*`|[\w가-힣]+)\s*$/i, '').toLowerCase();
      if ([...cteTaintedNames].some((cn) => new RegExp(`(?<![\\w가-힣])${cn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w가-힣])`, 'i').test(expr)) || /^\s*(?:distinct\s+)?\*/i.test(item)) {
        if (!tainted.includes(i)) tainted.push(i);
      }
    }
    const body = item.replace(/\bas\s+(?:"[^"]*"|'[^']*'|\[[^\]]*\]|`[^`]*`|[\w가-힣]+)\s*$/i, '')
      .replace(new RegExp(`^(\\s*${LITERAL})\\s+(?:"[^"]*"|'[^']*'|\\[[^\\]]*\\]|\`[^\`]*\`|[A-Za-z_가-힣][\\w가-힣]*)\\s*$`, 'i'), '$1')
      .replace(new RegExp(`(?:[=<>!]=?|<>|\\blike\\b|\\bis\\b)\\s*${LITERAL}`, 'gi'), ' ');
    const literals = [...body.matchAll(new RegExp(LITERAL, 'g'))].map((m) => (m[0].startsWith("'") ? m[0].slice(1, -1).replace(/''/g, "'") : m[0]));
    if (!literals.length) continue;
    if (shifted(body)) computed.push(i);
    const rest = sqlColumns(body).replace(new RegExp(LITERAL, 'g'), ' ').replace(/\b(?:distinct|null|true|false|case|when|then|else|end|and|or|not|is|like|in|as|cast|integer|text|real|over|partition|order|by|asc|desc|rows|range|between|unbounded|preceding|following|current|row)\b/gi, ' ');
    const columnless = !/[A-Za-z_가-힣*]/.test(rest);
    const plainBody = body.replace(/\s+/g, ' ');
    const returned = [
      ...plainBody.matchAll(new RegExp(`\\b(?:then|else)\\s+(-?${LITERAL})`, 'gi')),
      ...plainBody.matchAll(new RegExp(`\\b(?:sum|total|avg|count|group_concat)\\s*\\(\\s*(?:distinct\\s+)?(-?${LITERAL})`, 'gi')),
    ].map((m) => m[1]);
    const unquote = (l) => (l.startsWith("'") ? l.slice(1, -1).replace(/''/g, "'") : l);
    const isNumFallback = (l) => {
      const u = unquote(l);
      return /^-?\d+(?:\.\d+)?$/.test(u) && u !== '0' && u !== '1' && u !== '-1';
    };
    const fallback = returned.some(isNumFallback) || sqlLiteralFallback(body);
    if (!columnless && !fallback) continue;
    if (!tainted.includes(i)) tainted.push(i);
    typed.push(...literals);
  }
  // Also scan constants in additional UNION/INTERSECT/EXCEPT SELECT branches (e.g. `SELECT amt FROM t UNION ALL SELECT 96000`).
  if (/\b(?:union|intersect|except)\b/i.test(plain)) {
    const branchRe = /\b(?:union(?:\s+all)?|intersect|except)\s+select\b([\s\S]*?)(?=\b(?:from|where|group\s+by|having|order\s+by|limit|offset|union|intersect|except)\b|$)/gi;
    for (const bm of plain.matchAll(branchRe)) {
      const start = bm.index + bm[0].length - bm[1].length;
      const bItems = sqlItems(sql.slice(start, start + bm[1].length), bm[1]);
      for (const [bi, bItem] of bItems.entries()) {
        const bBody = bItem.replace(/\bas\s+(?:"[^"]*"|'[^']*'|\[[^\]]*\]|`[^`]*`|[\w가-힣]+)\s*$/i, '')
          .replace(new RegExp(`^(\\s*${LITERAL})\\s+(?:"[^"]*"|'[^']*'|\\[[^\\]]*\\]|\`[^\`]*\`|[A-Za-z_가-힣][\\w가-힣]*)\\s*$`, 'i'), '$1');
        const bLiterals = [...bBody.matchAll(new RegExp(LITERAL, 'g'))].map((m) => (m[0].startsWith("'") ? m[0].slice(1, -1).replace(/''/g, "'") : m[0]));
        if (!bLiterals.length) continue;
        const bRest = sqlColumns(bBody).replace(new RegExp(LITERAL, 'g'), ' ').replace(/\b(?:distinct|null|true|false|as|cast|integer|text|real)\b/gi, ' ');
        if (!/[A-Za-z_가-힣*]/.test(bRest)) {
          if (!tainted.includes(bi)) tainted.push(bi);
          typed.push(...bLiterals);
        }
      }
    }
  }
  return { kind: 'query', sql, narrow, disclosed, typed, inner, tainted, computed, names, star: /^\s*(?:distinct\s+)?\*/i.test(list), table: /\bfrom\s+([\w."]+)/i.exec(outerPlain)?.[1] ?? '' };
}

const LITERAL = String.raw`(?:'(?:[^']|'')*'|(?<![\w.])\d+(?:\.\d+)?(?![\w.]))`;

function sqlLiteralFallback(expr) {
  const stack = [];
  for (const m of maskSql(expr).matchAll(/\b(?:coalesce|ifnull|iif)\s*\(|[(),]/gi)) {
    const current = stack.at(-1);
    if (m[0].endsWith('(')) {
      if (current) current.nested = true;
      stack.push(m[0] === '(' ? null : { start: m.index + m[0].length, condition: /^iif/i.test(m[0]), nested: false });
      continue;
    }
    if (m[0] === ')') stack.pop();
    if (!current) continue;
    if (!current.nested && !current.condition) {
      const val = literal(expr.slice(current.start, m.index));
      // NULL is also the ordinary display spelling of a missing SQL cell.
      if (val !== null && !['0', '1', '-1', 'NULL'].includes(val)) return true;
    }
    current.start = m.index + 1;
    current.condition = current.nested = false;
  }
  return false;
}

// A column moved by a figure the query's author chose (`amount + 1000`, `amount * 1.1`,
// `max(amount, 5000)`) is not the value the data holds. Conversions of a unit or an epoch, a count's
// `+ 1`, `100 - x` and the arguments of date functions are.
const FACTORS = new Set(['60', '3600', '86400', '24', '7', '12', '365', '1024', '1048576', '1073741824']);
const EPOCHS = new Set(['0', '1', '32400', '978307200', '978307200000', '2208988800', '11644473600']);
const chosen = (op, digits, first) => {
  const n = digits.replace(/\.0+$/, '');
  return /[*\/]/.test(op) ? !FACTORS.has(n) && !/^(?:10*|0?\.0*1)$/.test(n) : !EPOCHS.has(n) && !(first && n === '100');
};
function shifted(expr) {
  let plain = maskSql(expr, true);
  for (let before = ''; before !== plain;) { before = plain; plain = plain.replace(/\b(?:datetime|date|time|strftime|julianday|unixepoch|substr|substring|printf|format|round|nullif)\s*\(([^()]*)\)/gi, (m, args) => (/^(?:round|nullif)/i.test(m) ? `(${args.split(',')[0]})` : '_')); }
  const by = [...[...plain.matchAll(/[\w)]\s*([-+*\/])\s*(\d+(?:\.\d+)?)(?![\w.])/g)].map((m) => chosen(m[1], m[2], false)),
    ...[...plain.matchAll(/(?<![\w.])(\d+(?:\.\d+)?)\s*([-+*\/])\s*[A-Za-z_(가-힣]/g)].map((m) => chosen(m[2], m[1], true))];
  const clamps = [...plain.matchAll(/\b(?:max|min)\s*\(([^()]*,[^()]*)\)/gi)].flatMap((m) => m[1].match(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g) ?? []);
  return by.some(Boolean) || clamps.some((n) => n !== '0');
}

const norm = (sql) => sql.replace(/\s+/g, ' ').replace(/\s*;\s*$/, '').trim();
export const sqlKey = (sql) => norm(sql).toLowerCase();

// Files a piece of code names as something it writes: shell redirections and the common write
// calls. Used for commands that are not read-only and for scripts this conversation wrote.
export function writtenNames(code) {
  const out = new Set();
  const source = String(code).slice(0, 262144);
  const windows = looksWindows(source);
  const redirects = /(?<![<>=-])>>?\s*['"]?([\w가-힣.~/\\-]*[\w가-힣][\w가-힣.~/\\-]*)['"]?/g;
  const patterns = [
    /\bopen\(\s*r?['"]([^'"\n]+)['"]\s*,\s*['"][wax+]/g,
    /\b(?:writeFileSync|appendFileSync|writeFile|appendFile|createWriteStream|to_csv|to_json|to_excel|to_parquet|savefig)\(\s*(?:[^'"\n,]+,\s*)?r?['"`]([^'"`\n]+)['"`]/g,
    // A copy, a move or a rename writes the name it is given last: `shutil.copy('a.csv', 'b.csv')` writes
    // b.csv, `Path('a.csv').rename('b.csv')` too.
    /\b(?:copyfile|copy2?|copyFileSync|copyFile|cpSync|copytree|move|rename|renameSync|replace)\(\s*(?:r?['"`][^'"`\n]*['"`]|[^'"`\n,()]+)\s*,\s*r?['"`]([^'"`\n]+)['"`]/g,
    /\.(?:rename|replace)\(\s*r?['"`]([^'"`\n]+)['"`]\s*\)/g,
    /\bPath\(\s*r?['"]([^'"\n]+)['"]\s*\)\.(?:write_text|write_bytes|open\(\s*['"][wax+])/g,
    ...(!windows ? [redirects] : []),
    /\b(?:tee|touch)\s+(?:-\w+\s+)*['"]?([^\s'"|;&]+)/g,
    /(?:(?<![\w-])(?<!\bunzip(?:\s+-\w+)*\s+)(?:-o|--output(?:-file)?|--out)|\bof)[ =]['"]?(?!-)([^\s'"|;&]+)/g,
    /\.(?:output|once|backup|save|dump)\s+['"]?([^\s'"|;&]+)/g,
  ];
  for (const re of patterns) for (const m of source.matchAll(re)) if (m[1] && m[1] !== '/dev/null' && !/^&?\d$/.test(m[1])) out.add(m[1]);
  if (windows || /\[(?:System\.)?IO\.File\]::/i.test(source)) for (const path of windowsWrittenNames(source)) out.add(path);
  // `sqlite3.connect('case.db')` in code that changes something.
  if (/\b(?:insert\s+into|update\s+\w+\s+set|delete\s+from|replace\s+into|drop\s+table|alter\s+table|create\s+table)\b/i.test(source)) for (const m of source.matchAll(/\bconnect\(\s*r?['"]([^'"\n]+)['"]/g)) out.add(m[1]);
  // A patch names the files it changes.
  for (const m of source.matchAll(/^\+\+\+ (?:b\/)?([^\t\r\n]+)/gm)) if (m[1] !== '/dev/null') out.add(m[1].trim());
  return [...out];
}

// Code that writes a file whose name cannot be read off its text.
const WRITE_CALL = /\bopen\([^)\n]*,\s*['"][wax+]|\.write_(?:text|bytes)\(|\b(?:writeFileSync|appendFileSync|writeFile|appendFile|createWriteStream|to_csv|to_json|to_excel|to_parquet|savefig|copyfile|copy2?|copyFileSync|copyFile)\(|\bdump\(|(?<![<>=-])>>?\s*["']?\$/;
const WIN_WRITE_CALL = /\[(?:System\.)?IO\.File\]::(?:Write|Append|Copy|Move)|(?<![<>=-])>>?\s*["']?\$(?!null\b)/i;
const unnamedWrite = (source, windows) => WIN_WRITE_CALL.test(source)
  || WRITE_CALL.test(windows && /\$null\b/i.test(source) ? source.replace(/(>>?[ \t]*)\$null\b/gi, '$1nul') : source);
export const writesUnnamed = (code) => {
  const source = String(code).slice(0, 262144);
  return unnamedWrite(source, looksWindows(source)) && !writtenNames(source).length;
};

// --- the command -----------------------------------------------------------------------------

// The files a reader is given, whatever they are called: not its options nor the values of those.
const VALUED = { head: 'nc', tail: 'nc', sort: 'ktoST', cut: 'dfcb', uniq: 'fsw', nl: 'bdfhilnpsvw', strings: 'ne', xxd: 'lsco', hexdump: 'nse', shasum: 'a', stat: 'fct', ls: '', cat: '', wc: '', file: '' };
function operandsOf(name, args) {
  if (!Object.hasOwn(VALUED, name)) return [];
  return args.filter((a, k) => !a.startsWith('-') && !(/^-[A-Za-z]$/.test(args[k - 1] ?? '') && VALUED[name].includes(args[k - 1][1])) && !(name === 'tail' && /^\+\d+$/.test(a)));
}

const CHANGES = /^\s*(?:insert|update|delete|replace|create|drop|alter|truncate|merge|load|copy|grant|revoke|call|do|exec|execute|import|vacuum|reindex|attach|source|\.(?:import|restore|read|load|clone)|\\(?:i|ir|include|copy|gexec)|\\\.)(?![\w-])/i;
const WITHIN = /\b(?:insert\s+into|update\s+\S+\s+set|delete\s+from|replace\s+into|merge\s+into|drop\s+table|alter\s+table|create\s+\w+)\b/i;
// Whether a statement changes data: `USE`, `SET`, `EXPLAIN` and a client's own settings do not.
function changesData(sql) {
  if (statementInfo(sql).kind !== 'other') return false;
  const plain = bare(sql);
  return CHANGES.test(plain) || /^\s*(?:select|with|explain\s*(?:\([^)]*\banalyze\b[^)]*\)|analyze))\b/i.test(plain) && WITHIN.test(plain);
}
// The statements a client is fed. `USE shop`, `\u shop` and the like end with their line, `;` or not. `hashes`:
// it is mysql, to which `# …` is a comment; to psql `#` is an operator.
const fedStatements = (typed, hashes) => {
  const sql = stripSqlComments(typed), plain = maskSql(sql);
  return statements((hashes ? sql.replace(/(?<=^|\s)#(?![>-])[^\n]*/g, (note, at) => (plain[at] === '#' ? '' : note)) : sql)
    .replace(/^([ \t]*(?:use[ \t]+[^\s;]+|delimiter[ \t]+\S+|\\[a-z.!][^\n;]*))[ \t]*$/gim, '$1;'));
};
const feedsChange = (typed, hashes = false) => typed !== null && fedStatements(typed, hashes).some((sql) => changesData(sql)
  || statementInfo(sql).kind === 'other' && !/^\s*explain\b/i.test(sql) && WITHIN.test(bare(sql)));

// `typed`: the SQL handed over on its standard input, where the line says it; null where it does not.
// `reads`: something is handed over there.
function readSqlite(out, hint, args, taint, operand, write, windows = false, typed = null, reads = false) {
  // sqlite3 takes `--csv` for `-csv`.
  args = args.map((a) => a.replace(/^--(?=[a-z]+(?:=|$))/i, '-'));
  const flags = args.filter((a) => a.startsWith('-')).map((a) => windows ? a.toLowerCase() : a);
  const withValue = ['-separator', '-newline', '-nullvalue', '-cmd', '-init'];
  const rest = args.filter((a, k) => {
    const prev = args[k - 1];
    return !a.startsWith('-') && !withValue.includes(windows ? prev?.toLowerCase() : prev);
  });
  const db = rest[0];
  if (db) operand(db);
  if (flags.some((f) => /^-+(?:cmd|init)(?:=|$)/.test(f))) {
    taint('sqlite3 init');
    for (let k = 0; k < args.length; k += 1) {
      const cmd = /^-+cmd(?:=(.*))?$/i.exec(args[k]);
      if (!cmd) continue;
      for (const sql of statements(cmd[1] ?? args[k + 1] ?? '')) {
        if (!changesData(sql)) continue;
        if (db) write(db);
        for (const path of writtenNames(sql)) write(path);
      }
    }
    // `-init /dev/null` only keeps the settings of the user's own file out.
    const init = args.flatMap((a, k) => { const m = /^-+init(?:=(.*))?$/i.exec(a); return m ? [m[1] ?? args[k + 1] ?? ''] : []; });
    if (init.some((file) => !/^(?:\/dev\/null|nul|)$/i.test(file))) { if (windows) out.opaque = true; else if (db) write(db); }
  }
  const mode = ['json', 'csv', 'box', 'table', 'markdown', 'column', 'line', 'html', 'list'].find((m) => flags.includes(`-${m}`)) ?? 'list';
  Object.assign(hint, { list: mode === 'list', csv: mode === 'csv', column: mode === 'column', markdown: mode === 'markdown', headerUnsure: mode === 'csv' && flags.findLastIndex((f) => /^-+csv$/.test(f)) > flags.findLastIndex((f) => /^-+header$/.test(f)), header: flags.some((f) => /^-+header$/.test(f)) || ['box', 'table', 'markdown', 'column', 'json'].includes(mode) && mode !== 'list' });
  const separator = args.findIndex((a) => /^-+separator$/.test(a));
  if (separator !== -1 && args[separator + 1]) hint.separator = args[separator + 1].replace(/\\t/g, '\t');
  else if (flags.some((f) => /^-+tabs$/.test(f))) hint.separator = '\t';
  for (const sql of rest.slice(1).flatMap(statements)) {
    const info = statementInfo(sql);
    if (info.kind === 'other') {
      taint('SQL that is not a query');
      if (db) write(db);
      for (const path of writtenNames(sql)) write(path);
    } else if (info.kind === 'setting') {
      if (/^\.headers?\s+on/i.test(sql)) Object.assign(hint, { header: true, headerUnsure: false });
      const m = /^\.mode\s+(\w+)/i.exec(sql);
      if (m) Object.assign(hint, { list: m[1] === 'list', csv: m[1] === 'csv', column: m[1] === 'column', markdown: m[1] === 'markdown', header: hint.header || ['box', 'table', 'markdown', 'column', 'json'].includes(m[1]) });
    } else out.queries.push(info);
  }
  if (rest.length < 2) {
    taint('sqlite3 reads its input');
    // What it was fed may have changed the database.
    if (db && reads && (typed === null || feedsChange(typed))) write(db);
  }
}

const makeInfo = () => ({ grade: 'processed', why: 'unreadable', opaque: false, narrow: [], typed: [], labels: [], hint: {}, operands: [], writes: [], copies: [], extracts: [], edits: [], queries: [], programs: [], git: [] });
// Git's own options, before its command; those that take the next word.
const GIT_VALUED = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--exec-path', '--list-cmds']);
// { command, args, dir } of `git [options] command args`: `dir` is where `-C` moves to (`.` stays), null for none.
function gitCommand(words) {
  let dir = null, k = 0;
  for (; k < words.length && words[k].startsWith('-'); k += 1) {
    const word = words[k];
    if (GIT_VALUED.has(word)) {
      if (word === '-C') dir = dir && !words[k + 1]?.startsWith('/') ? `${dir}/${words[k + 1]}` : words[k + 1];
      k += 1;
    }
  }
  return { command: words[k] ?? '', args: words.slice(k + 1), dir: dir && dir.replace(/\/+$/, '') !== '.' ? dir.replace(/\/+$/, '') : null };
}
// Programs that put a file under another name, as `cp` does (`git mv` as `mv`).
const COPIERS = new Set(['ditto', 'rsync', 'install', 'scp', 'ln']);
// An archive unpacked writes files whose names its command line does not give.
const extracting = (name, args) => (name === 'tar' || name === 'bsdtar') && args.some((a, k) => /^-[A-Za-z]*x|^--extract$|^--get$/.test(a) || k === 0 && /^[A-Za-z]*x[A-Za-z]*$/.test(a))
  || name === 'unzip' || name === '7z' && /^[xe]$/.test(args[0] ?? '') || name === 'cpio' && args.some((a) => /^-[A-Za-z]*i|^--extract$/.test(a));
const winSupport = { readSqlite, makeInfo, writtenNames };

// { grade: 'primary'|'processed', why, opaque, narrow, typed, labels, hint, operands, writes,
// queries, programs, windows?, hidesError? }. `opaque`: the line writes a file it does not name.
// `dbScript`: psql was handed SQL that the line does not show; what it prints tells whether that changed anything.
export function readCommand(line) {
  const out = makeInfo();
  if (typeof line !== 'string' || line.length > 16384) return out;
  // A here-document's body is input typed for one command, not commands of its own. Its tag becomes its number:
  // one inside `"$(…)"` belongs to no command of this line.
  const bodies = [];
  const shell = line.replace(/\r\n?/g, '\n').replace(/<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1([^\n]*)\n([\s\S]*?)\n[ \t]*\2[ \t]*(?=\n|$)/g, (m, quote, tag, rest, body) => `<<${quote}HERE${bodies.push(body) - 1}${quote}${rest}`);
  const windows = looksWindows(shell);
  out.opaque = unnamedWrite(line, windows) && !writtenNames(line).length;
  if (windows) return finishHints(readWindows(shell, out, winSupport));
  const list = stages(shell);
  if (!list) return { ...out, why: 'substitution', writes: writtenNames(line) };
  let processed = null;
  // A single cat/head after only neutral commands still prints the original file's text.
  // Require `&&` after cd so a failed change cannot read a same-named file in another directory.
  const fileReader = list.findIndex((stage) => ['cat', 'head'].includes(base(stage.argv[0] ?? '')));
  let readerDir = '';
  if (fileReader > 0) {
    for (const stage of list.slice(0, fileReader)) {
      const [prog, dir] = stage.argv;
      if (prog === 'cd' && stage.argv.length === 2 && stage.next === '&&' && !stage.redirected
        && dir && !/^[~-]|[$`*?[\]]/.test(dir)) readerDir = dir.startsWith('/') || !readerDir ? dir : `${readerDir}/${dir}`;
      else if (!['true', ':', 'pwd'].includes(prog) || stage.redirected || ![';', '&&'].includes(stage.next)) { readerDir = null; break; }
    }
  }
  const taint = (why) => { processed ??= why; };
  // The bodies of here-documents and what an `echo` pipes in: what a client reads on its standard input.
  // null where the line does not say it: a statement that starts in a variable, or a line that does outside
  // brackets (`WHERE id IN (` goes on in `$IDS`; a line of its own may be anything).
  for (const stage of list) if (stage.heredoc && !stage.string) stage.body = bodies[/^HERE(\d+)$/.exec(stage.tag)?.[1]];
  const opens = (sql) => [...bare(sql).matchAll(/(?:^|\n)\s*\$/g)].some((m) => {
    const before = bare(sql).slice(0, m.index);
    return (before.match(/\(/g)?.length ?? 0) <= (before.match(/\)/g)?.length ?? 0);
  });
  const shown = (text, hashes) => (text === undefined || fedStatements(text, hashes).some(opens) ? null : text);
  const said = ([, ...args]) => {
    const from = args.findIndex((a) => !/^(?:-[neE]+|--)$/.test(a));
    return from === -1 ? '' : args.slice(from).join(' ').replace(/%[-\d.]*[sbq]/g, '').replace(/\\n/g, '\n');
  };
  const fed = (i, stage, hashes = false) => (stage.string ? shown(stage.text, hashes) : stage.heredoc ? shown(stage.body, hashes)
    : stage.piped && PRINTERS.has(base(list[i - 1]?.argv[0] ?? '')) && !list[i - 1].sub ? shown(said(list[i - 1].argv), hashes) : null);
  const reads = (stage) => stage.heredoc || stage.piped || stage.stdin !== undefined && stage.stdin !== '/dev/null';
  // Paths after `cd DIR &&` are in DIR.
  let here = '', placed = false, from = null;
  const LISTS = ['operands', 'writes', 'edits'];
  const rehome = () => {
    if (from?.dir) {
      const inside = (p) => (/^(?:\/|~|\$|[A-Za-z]:)/.test(p) ? p : `${from.dir}/${p}`);
      for (const [k, name] of LISTS.entries()) if (!(name === 'operands' && placed)) for (let j = from.at[k]; j < out[name].length; j += 1) out[name][j] = inside(out[name][j]);
      for (let j = from.copies; j < out.copies.length; j += 1) out.copies[j] = { from: inside(out.copies[j].from), to: inside(out.copies[j].to) };
    }
    from = { dir: here, at: LISTS.map((name) => out[name].length), copies: out.copies.length };
    placed = false;
  };
  for (const [i, stage] of list.entries()) {
    rehome();
    const argv = stage.argv.slice();
    while (argv.length && /^[A-Za-z_]\w*=/.test(argv[0])) argv.shift();
    // `> FILE` alone empties it.
    if (stage.writes) { taint('writes a file'); if (stage.target) out.writes.push(stage.target); }
    if (!argv.length) continue;
    // Homebrew's names of the GNU tools: `gcp`, `gsort`.
    const name = base(argv[0]).replace(/^g(?=(?:cat|cp|mv|rm|tee|touch|truncate|install|ln|head|tail|sort|uniq|cut|nl|wc|stat|ls|md5sum|sha\d+sum)$)/, '');
    out.programs.push(name);
    // `git -C dir -c k=v --no-pager mv a b`: the options before git's own command are git's, not the command's.
    const git = name === 'git' ? gitCommand(argv.slice(1)) : null;
    if (git) out.git.push(git.command);
    // `mysql -e'SELECT …'`: the SQL right behind its option is a word of its own.
    const sql = { mysql: '-e', mariadb: '-e', psql: '-c' }[name];
    const args = sql ? argv.slice(1).flatMap((a) => (a.startsWith(sql) && a.length > 2 ? [sql, a.slice(2)] : [a])) : argv.slice(1);
    const files = args.filter((a, k) => !a.startsWith('-') && /[./]|\.\w+$/.test(a)
      && (!/\s/.test(a) || name === 'cat' && stage.quoted[stage.argv.length - args.length + k]));
    if (stage.heredoc) taint('here-document');
    out.edits.push(...editedFiles(name, args) ?? []);
    // `cat FILE 2>/dev/null; …`: a file that is not there leaves no trace where the exit code is another's.
    if (stage.hushed && READERS.has(name) && [';', '|', '||', '&'].includes(stage.next)) out.hushed = true;
    if (name === 'cd') {
      const dir = args.length === 1 && !/^[~-]|[$`*?[\]]/.test(args[0]) ? args[0].replace(/\/+$/, '') || '/' : null;
      here = here === null || dir === null || stage.piped ? null : dir.startsWith('/') || !here ? dir : `${here}/${dir}`;
    }
    if (NEUTRAL.has(name)) continue;
    if (PRINTERS.has(name)) {
      // `echo "총 $(wc -l < x)행"` prints what a command found.
      if (stage.sub) { taint('prints the output of a command'); continue; }
      // An echo between commands prints a label; one that feeds a pipe or stands alone is data.
      const feeds = list[i + 1]?.piped;
      const alone = feeds || list.every((s) => PRINTERS.has(base(s.argv[0] ?? '')) || NEUTRAL.has(base(s.argv[0] ?? '')));
      // A label stands on a line of its own and is no row of a result.
      const label = args.filter((a) => !/^-[neE]+$/.test(a)).join(' ');
      if (alone || name !== 'echo' || args[0]?.startsWith('-') || /[\\\n]/.test(label)) out.typed.push(...args);
      if (alone) taint('prints its own text'); else out.labels.push(label);
      continue;
    }
    if (name === 'sed') {
      const expression = args.findIndex((a) => a === '-e' || /^--expression(?:=|$)/.test(a));
      const primary = args.findIndex((a) => !a.startsWith('-'));
      const explicit = expression >= 0 && (primary < 0 || expression < primary);
      const script = !explicit ? args[primary] : args[expression].includes('=') ? args[expression].slice(args[expression].indexOf('=') + 1) : args[expression + 1];
      const extraScript = args.some((a, k) => k !== expression && (/^-[A-Za-z]*[ef]/.test(a) || /^--(?:expression|file)(?:=|$)/.test(a)));
      if (extraScript || expression >= 0 && !explicit || !args.includes('-n') || args.some((a) => /^-i|^--in-place/.test(a)) || !/^(?:\d+|\$)?(?:,(?:\d+|\$))?p$/.test(script ?? '')) taint('sed rewrites text');
      else out.narrow.push({ kind: 'lines', text: script });
      out.operands.push(...files.filter((f) => f !== script));
      continue;
    }
    if (name === 'exiftool') {
      const writes = [];
      for (let k = 0; k < args.length; k += 1) {
        const a = args[k];
        if (/^-csv=/i.test(a)) {
          taint('exiftool imports tags');
          writes.push(...files);
        } else if (/^-(?:[wW][!+]*|o|out)$/.test(a) || /^-(?:textOut|htmlDump)$/i.test(a)) {
          taint('exiftool writes files');
          if (args[k + 1]) writes.push(args[k + 1]);
          k += 1;
        } else if (/^-(?:textOut|htmlDump)=/i.test(a)) {
          taint('exiftool writes files');
          const v = a.slice(a.indexOf('=') + 1);
          if (v) writes.push(v);
        } else if (/^-[\w:]+[+-<]?=/.test(a) || /^-(?:overwrite_original|tagsfromfile|delete_original|restore_original)/i.test(a)) {
          taint('exiftool writes tags');
          writes.push(...files);
        }
      }
      if (writes.length) out.writes.push(...writes);
      out.hint.keyed = true;
      out.hint.fullTags = list.length === 1 && args.length === 1 && files.length === 1;
      out.operands.push(...files);
      continue;
    }
    if (name === 'openssl') {
      if (args[0] !== 'dgst' && !/^(?:md5|sha\d+)$/.test(args[0] ?? '')) taint('openssl');
      out.operands.push(...files);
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
      if (name === 'psql') out.hint.aligned = out.hint.header && !args.some((a) => ['-A', '--no-align', '--csv', '-x', '--expanded'].includes(a));
      // Which database a client reaches is not told apart: what this conversation changed in one through it
      // it may read back.
      out.db = name === 'psql' ? 'psql' : 'mysql';
      const hashes = name !== 'psql';
      const typed = sqls.length ? sqls.some((sql) => shown(sql, hashes) === null) ? null : '' : reads(stage) ? fed(i, stage, hashes) : '';
      if (typed === null && name !== 'psql' || feedsChange(typed, hashes)) out.dbWrite = true;
      else if (typed === null || name === 'psql' && args.some((a) => /^(?:-[a-zA-Z]*f|--file(?:=.*)?)$/.test(a))) out.dbScript = true;
      if (sqls.some((sql) => feedsChange(sql, hashes))) out.dbWrite = true;
      for (const sql of sqls.flatMap(statements)) {
        const info = statementInfo(sql);
        if (info.kind === 'other' || info.kind === 'setting') taint('SQL that is not a query'); else out.queries.push(info);
      }
      // `-At`: bare rows, `a|b`.
      if (name === 'psql' && args.some((a) => /^-[a-zA-Z]*A/.test(a) || a === '--no-align') && args.some((a) => /^-[a-zA-Z]*t/.test(a) || a === '--tuples-only')) Object.assign(out.hint, { list: true, tsv: false, header: false, aligned: false });
      continue;
    }
    if (name === 'sqlite3') {
      readSqlite(out, out.hint, args, taint, (p) => out.operands.push(p), (p) => out.writes.push(p), false, fed(i, stage), reads(stage));
      continue;
    }
    if (name === 'tee' || name === 'touch' || name === 'rm' || name === 'cp' || name === 'mv' || COPIERS.has(name) || git?.command === 'mv') {
      taint(`${name} changes files`);
      const moves = name === 'mv' || name === 'git';
      const own = git ? git.args.map((a) => (git.dir && !a.startsWith('-') && !a.startsWith('/') ? `${git.dir}/${a}` : a)) : args;
      // `cp -t DIR a b`, `--target-directory=DIR`: the folder comes first.
      const t = own.findIndex((a) => a === '-t' || a === '--target-directory' || a.startsWith('--target-directory='));
      const target = t < 0 ? null : own[t].includes('=') ? own[t].slice(own[t].indexOf('=') + 1) : own[t + 1];
      const named = own.filter((a, k) => !a.startsWith('-') && !(t >= 0 && k === t + 1 && !own[t].includes('=')));
      const sources = target ? named : named.slice(0, -1), to = target ?? named.at(-1);
      if (name === 'cp' || moves || COPIERS.has(name)) for (const from of sources) out.copies.push({ from, to });
      out.writes.push(...(moves ? [...named, ...(target ? [target] : [])] : !(name === 'cp' || COPIERS.has(name)) ? named : [to]));
      continue;
    }
    if (extracting(name, args)) out.extracts.push(...files, ...(stage.stdin !== undefined ? [stage.stdin] : []));
    // pdftotext prints a PDF's text where its output is `-`; given a file name it writes one.
    const prints = name === 'pdftotext' && args.filter((a) => a === '-' || !a.startsWith('-')).at(-1) === '-';
    if (!READERS.has(name) && !prints) { taint(`${name} is not a read-only command`); out.writes.push(...(FETCH[name] ? fetched(name, args) : writtenNames(/IO\.File\]::/i.test(line) ? line : argv.join(' ')))); continue; }
    const named = operandsOf(name, args);
    const fileText = i === fileReader && i === list.length - 1 && readerDir !== null && !stage.piped
      && files.length === 1 && !/[*?[]/.test(files[0]) && args.every((a) => files.includes(a) || name === 'head' && /^-(?:n|\d+)$|^\d+$|^-n\d+$|^--lines=\d+$/.test(a))
      ? readerDir && !files[0].startsWith('/') ? `${readerDir}/${files[0]}` : files[0] : '';
    out.operands.push(...(fileText ? [fileText] : [...new Set([...files, ...named])]));
    if (stage.stdin !== undefined) out.operands.push(stage.stdin);
    if (fileText) { out.hint.fileText = fileText; placed = true; }
    if (name === 'stat') Object.assign(out.hint, { keyed: true, paired: true });
    if (stage.mute) taint('its output was thrown away');
    // The last stage only counts the lines this one prints.
    const intoCount = i + 2 === list.length && list[i + 1].piped && base(list[i + 1].argv[0] ?? '') === 'wc' && list[i + 1].argv.slice(1).join(' ') === '-l';
    if (name === 'head' || name === 'tail') {
      const long = args.find((a) => /^--lines=\d+$/.test(a))?.slice(8);
      const n = args.find((a) => /^-\d+$/.test(a))?.slice(1) ?? args.find((a) => /^-n\d+$/.test(a))?.slice(2) ?? long ?? (args.includes('-n') ? args[args.indexOf('-n') + 1] : undefined) ?? args.find((a) => name === 'tail' && /^\+\d+$/.test(a)) ?? '10';
      // `tail -n +2 staff.csv | wc -l` leaves out the heading and counts every record.
      const pastHeading = name === 'tail' && n === '+2' && intoCount && !stage.piped && files.length === 1 && /\.(?:csv|tsv)$/i.test(files[0]);
      if (!(name === 'tail' && /^\+1$/.test(n)) && !pastHeading) out.narrow.push({ kind: name, text: `${name} ${n}` });
    } else if (name === 'grep' || name === 'egrep' || name === 'fgrep' || name === 'rg') {
      const end = args.indexOf('--');
      const flagPart = (a) => {
        if (!/^-[A-Za-z]+/.test(a)) return '';
        const eAt = a.indexOf('e');
        if (eAt > 0 && eAt < a.length - 1 && /^[A-Za-z]*$/.test(a.slice(1, eAt))) return a.slice(1, eAt);
        // `rg -tc`: the letters behind an option that takes a value are its value.
        // `-nA3`: a number behind the option is its value too.
        const counts = /^-([A-Za-z]*[ABCm])\d+$/.exec(a);
        if (counts) return counts[1];
        return /^-[A-Za-z]+$/.test(a) ? name === 'rg' ? /^-([A-Za-z]*?(?:[tTgjrEMmABCdf]|$))/.exec(a)[1] : a.slice(1) : '';
      };
      const flags = args.filter((_, k) => end === -1 || k < end).map(flagPart).join('');
      const long = args.filter((a) => a.startsWith('--'));
      const valueFlags = ['-e', '-m', '-A', '-B', '-C', '-f', '--max-count', '--regexp', '--file', '-g', '-t'];
      const words = args.filter((a, k) => (end !== -1 && k > end) || (!a.startsWith('-') && !valueFlags.includes(args[k - 1])));
      const ePatterns = [];
      for (let k = 0; k < args.length; k += 1) {
        if (end !== -1 && k >= end) break;
        if (args[k] === '-e' || args[k] === '--regexp') { if (args[k + 1] !== undefined) ePatterns.push(args[k + 1]); }
        else if (args[k].startsWith('--regexp=')) ePatterns.push(args[k].slice('--regexp='.length));
        else if (/^-[A-Za-z]*e(.+)$/.test(args[k])) ePatterns.push(args[k].slice(args[k].indexOf('e') + 1));
      }
      const hasFilePattern = args.some((a, k) => (end === -1 || k < end) && (flagPart(a).includes('f') || a === '--file' || a.startsWith('--file=')));
      const hasFileFilter = args.some((a, k) => (end === -1 || k < end) && (
        /^--(?:include|exclude|exclude-dir|exclude-from|glob|iglob|type|type-not|ignore-file)(?:=|$)/.test(a)
        || (name === 'rg' && /^-[gtT]/.test(a))
      ));
      const pattern = ePatterns.length ? ePatterns[0] : hasFilePattern ? null : words[0];
      const targets = ePatterns.length || hasFilePattern ? words : words.slice(1);
      out.operands.push(...targets.filter((f) => !files.includes(f)));
      const counted = flags.includes('c') || long.includes('--count');
      const literalPattern = pattern !== null && (name === 'fgrep' || flags.includes('F') || long.includes('--fixed-strings') || !/[\\^$.*+?()[\]{}|]/.test(pattern));
      const simple = literalPattern && ePatterns.length <= 1 && !hasFilePattern && !/[ivwxoEP]/.test(flags)
        && !long.some((l) => /^--(?:ignore-case|invert-match|word-regexp|line-regexp|only-matching|extended-regexp|perl-regexp)/.test(l));
      // `-l` and `-L` print names of files, with or without the word; `rg -S` takes a word in small letters in any case.
      const lists = /[lL]/.test(flags) || long.some((l) => /^--files-with(?:out)?-match(?:es)?$/.test(l));
      const anyCase = name === 'rg' && (flags.includes('S') || long.includes('--smart-case')) && pattern === String(pattern).toLowerCase();
      out.narrow.push({ kind: 'grep', text: pattern ?? '', pattern: simple && !lists && !anyCase ? pattern : null, ...(/v/.test(flags) || long.includes('--invert-match') ? { inverted: true } : {}) });
      if (hasFileFilter) out.narrow.push({ kind: 'include', text: 'file filter' });
      if (args.some((a, k) => (end === -1 || k < end) && (a === '-m' || /^-[A-Za-z]*m\d+$/.test(a) || lIsMaxCount(a)))) out.narrow.push({ kind: 'head', text: 'max-count' });
      // Told to print nothing, its silence is no answer.
      if (/q/.test(flags) || long.some((l) => l === '--quiet' || l === '--silent')) taint('a search told to print nothing');
      if (!stage.piped) {
        if (counted) out.hint.counted = 'file';
          stage.grep = {
            grep: true, numbered: !counted && (flags.includes('n') || long.includes('--line-number')),
            context: args.some((a, k) => (end === -1 || k < end) && (/^-[A-Za-z]*[ABC]\d*$/.test(a) || /^--(?:after-context|before-context|context)(?:=|$)/.test(a))),
            file: targets.length === 1 && !/[*?[\]$`]/.test(targets[0]) && targets[0] !== '-' ? targets[0] : '',
            // One file and no flag that puts its name before each match: `2:14:20 회의` is line 2.
            single: targets.length === 1 && /\.\w+$/.test(targets[0]) && !/[*?[\]$`]/.test(targets[0]) && !/[HrR]/.test(flags) && !long.some((l) => /^--(?:with-filename|recursive)$/.test(l)),
          };
          // Without line numbers a line of context looks like a match.
          if (stage.grep.context && !stage.grep.numbered) out.narrow.push({ kind: 'unknown', text: 'lines of context' });
          Object.assign(out.hint, stage.grep);
      }
    } else if (name === 'sort') {
      let unique = false;
      for (let k = 0; k < args.length && args[k] !== '--'; k += 1) {
        const a = args[k];
        if (a === '--unique') unique = true;
        else if (a === '--output' || a.startsWith('--output=')) {
          taint('sort writes a file');
          const target = a === '--output' ? args[++k] : a.slice('--output='.length);
          if (target) out.writes.push(target);
        } else if (/^--(?:key|sort|buffer-size|temporary-directory|field-separator|batch-size|compress-program|parallel|random-source|files0-from)$/.test(a)) k += 1;
        else if (/^-[A-Za-z]/.test(a)) {
          for (let f = 1; f < a.length; f += 1) {
            const flag = a[f];
            if (flag === 'u') unique = true;
            if (!'oktST'.includes(flag)) continue;
            const value = a.slice(f + 1) || args[++k];
            if (flag === 'o') {
              taint('sort writes a file');
              if (value) out.writes.push(value);
            }
            break;
          }
        }
      }
      if (unique) out.narrow.push({ kind: 'unique', text: 'sort -u', ...(intoCount ? { counted: true } : {}) });
    } else if (name === 'uniq') {
      const end = args.indexOf('--');
      const valueFlags = new Set(['-f', '-s', '-w', '--skip-fields', '--skip-chars', '--check-chars']);
      const positional = args.filter((a, k) => (end !== -1 && k > end) || (!a.startsWith('-') && !valueFlags.has(args[k - 1])));
      if (positional.length >= 2) {
        taint('uniq writes a file');
        out.writes.push(positional[1]);
      }
      const isCount = args.some((a, k) => (end === -1 || k < end) && (/^-[A-Za-z]*c/.test(a) || a === '--count'));
      const isFilter = args.some((a, k) => (end === -1 || k < end) && (/^-[A-Za-z]*[duD]/.test(a) || /^--(?:repeated|unique|all-repeated)/.test(a)));
      if (isCount) out.hint.counted = 'value';
      if (!isCount || isFilter) out.narrow.push({ kind: 'unique', text: 'uniq', ...(intoCount && !isFilter ? { counted: true } : {}) });
    } else if (name === 'cut') {
      const end = args.indexOf('--');
      if (args.some((a, k) => (end === -1 || k < end) && (/^-[A-Za-z]*[cb]/.test(a) || /^--(?:bytes|characters)(?:=|$)/.test(a)))) out.narrow.push({ kind: 'cut', text: 'cut' });
    } else if (name === 'ls') {
      // `ls -l DIR | wc -l` counts the line `total 24` as well.
      if (intoCount && !stage.piped && args.some((a) => /^-[A-Za-z]*l/.test(a)) && named.every((p) => !/[*?[]|\.\w{1,5}$/.test(p))) out.hint.lsTotal = true;
    } else if (name === 'wc') { out.hint.counted = 'file'; out.hint.wc = wcColumns(args); out.hint.unit = out.hint.wc.length > 1 ? '' : args.some((a) => /^-\w*c/.test(a)) ? 'bytes' : args.some((a) => /^-\w*l/.test(a)) ? 'lines' : ''; }
    else if (name === 'cat' && !named.length && !stage.piped && stage.stdin === undefined) taint('cat reads its input');
    if (name === 'cat' && (named.length > 1 || /[*?[]/.test(named[0] ?? ''))) out.narrow.push({ kind: 'unknown', text: 'several files run together' });
    if (stage.piped && name !== 'grep' && name !== 'rg') { delete out.hint.grep; delete out.hint.numbered; }
  }
  rehome();
  if (!out.programs.some((p) => !NEUTRAL.has(p))) return { ...out, why: 'nothing read' };
  if (out.hint.grep && list.length > 1) {
    const sections = out.labels.length ? grepSections(list) : null;
    if (sections) out.hint.grepSections = sections;
    const greps = list.filter((stage) => stage.grep);
    if (greps.some((stage) => stage.grep.file !== out.hint.file)) out.hint.file = '';
  }
  // Nothing ran but the line's own words: all of its output, and any file it wrote, was typed.
  const typedOnly = Boolean(processed) && out.programs.some((p) => PRINTERS.has(p) || p === 'cat')
    && out.programs.every((p) => PRINTERS.has(p) || NEUTRAL.has(p) || (p === 'cat' && list.some((s) => s.heredoc)));
  // A search that ends the line and finds nothing ends it with 1: what was printed before it stands.
  const last = list.at(-1);
  const endsInGrep = list.length > 1 && Boolean(last.grep) && !last.piped && list.at(-2).next === ';';
  return finishHints({ ...out, typedOnly: typedOnly && !list.some((s) => s.sub), endsInGrep, grade: processed ? 'processed' : 'primary', why: processed ?? '' });
}

function finishHints(out) {
  for (const q of out.queries) out.typed.push(...(q.typed ?? []));
  out.hint.labels = out.labels;
  // How many results the line's queries can print, where nothing else prints among them.
  if (out.queries.length && !out.queries.some((q) => q.kind === 'meta') && out.programs.every((p) => ['sqlite3', 'cd', 'pwd', 'true', ':', 'echo', 'cmd', 'powershell', 'pwsh', 'sqlite3.exe'].includes(p))) out.hint.statements = out.queries.filter((q) => q.kind === 'query').length;
  // Each statement's column names as a header would print them: the alias, or the column
  // without its table and quotes. A result printed without a header is named from these.
  out.hint.selects = out.queries.filter((q) => q.kind === 'query' && !q.star && q.names?.length)
    .map((q) => q.names.map((name) => (/^["`[]?[\w가-힣]+["`\]]?\.["`[]?[\w가-힣()]+["`\]]?$/.test(name) ? name.replace(/^[^.]+\./, '') : name).replace(/^["`[]|["`\]]$/g, '')));
  // `… | wc -l` counts the rows; none of them is printed.
  if (out.hint.counted && out.queries.length) Object.assign(out.hint, { list: false, csv: false, tsv: false, column: false, markdown: false, header: false, statements: undefined, selects: [] });
  return out;
}
