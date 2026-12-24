// A small grammar for the Windows command lines whose stdout can be attributed to a read.
// It parses text only. The generic shell and SQL grammars live in commands.mjs.
const ALIASES = new Map(Object.entries({ gc: 'get-content', cat: 'get-content', type: 'get-content', sls: 'select-string',
  gci: 'get-childitem', ls: 'get-childitem', dir: 'get-childitem', gi: 'get-item', ipcsv: 'import-csv',
  select: 'select-object', where: 'where-object', '?': 'where-object', measure: 'measure-object', group: 'group-object',
  sort: 'sort-object', fl: 'format-list', ft: 'format-table', sl: 'set-location' }));
const WRITERS = new Map(Object.entries({ 'set-content': 'content', sc: 'content', 'add-content': 'content', ac: 'content',
  'set-item': 'content', si: 'content', 'clear-content': 'remove', clc: 'remove', 'remove-item': 'remove', ri: 'remove',
  del: 'remove', erase: 'remove', rd: 'remove', rmdir: 'remove', 'new-item': 'new', ni: 'new', md: 'new', mkdir: 'new',
  'out-file': 'output', 'export-csv': 'output', epcsv: 'output', 'export-clixml': 'output', 'tee-object': 'output',
  'move-item': 'move', mi: 'move', move: 'move', mv: 'move', 'rename-item': 'rename', rni: 'rename', ren: 'rename',
  'copy-item': 'copy', cpi: 'copy', copy: 'copy', cp: 'copy', rm: 'remove', tee: 'output' }));
const CD = new Set(['cd', 'chdir', 'set-location', 'pushd', 'push-location', 'popd', 'pop-location']);
const PRINTERS = new Set(['echo', 'write-output', 'write-host', 'write']);
const CMD_NAMES = new Set(['cmd', 'powershell', 'pwsh', 'sqlite3', 'findstr', 'certutil', 'type', 'dir', 'cd', 'chdir', 'pushd', 'popd',
  'echo', 'del', 'erase', 'rd', 'rmdir', 'md', 'mkdir', 'move', 'copy', 'ren']);
const canonical = (word) => ALIASES.get(word) ?? word;
const program = (word = '') => word.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();
const atom = String.raw`(?:"[^"]+"|'[^']+'|[^\s"'|;&(){}<>]+)`;
// Alternatives after the command head consume quoted arguments and escaped syntax; a token
// inside a SQL string or a quoted grep pattern must not change the parser for the command.
const stageHead = new RegExp(String.raw`(?:^|[\n;|&({])[ \t]*&?[ \t]*(${atom})|"(?:\\[\s\S]|""|[^"\\])*"|'(?:''|[^'])*'|\\[^\r\n]|(>\s*(?:nul|\$null)(?=$|[\s;&|]))`, 'gi');
const isPSOption = /(?:^|\s)-(?:path|literalpath|pspath|encoding|enc|raw|force|readcount|totalcount|first|head|tail|last|include|exclude|filter|asbytestream|wait|stream|delimiter|recurse|file|directory|attributes|depth|followsymlink|name|hidden|readonly|system|property|descending|unique|erroraction|ea)(?=[:\s]|$)/i;
const WIN_LOCATOR = /(?:^|[\s"'])(?:[a-z]:[\\/]|\\\\[^\s\\]|\.\.?\\)/i;
const PSI = /^(?:get-(?:content|childitem|item|filehash)|import-csv|select-string|(?:select|where|measure|group|sort)-object|format-(?:list|table)|out-string)$/;

export function looksWindows(line) {
  if (/^\s*&(?=[\s"'])/.test(line)) return true;
  // Cheap prefilter before scanning quoted material (most commands are POSIX).
  if (!/(?:-|\\|\.exe\b|>\s*(?:nul|\$null)|\b(?:cmd|pwsh|powershell|findstr|certutil|dir|type|gc|gci|gi|ipcsv|sls|select|where|measure|group|fl|ft|sl|sc|ac|ni|si|ri|epcsv|del|erase|rd|mi|move|cpi|copy|rni|ren|clc|write)\b)/i.test(line)) return false;
  const rest = /[^\n|;&]*/y;
  for (const match of line.matchAll(stageHead)) {
    if (match[2]) return true;
    const raw = match[1];
    if (!raw) continue;
    const head = raw.replace(/^["']|["']$/g, ''), name = program(head);
    if (['powershell', 'pwsh', 'cmd', 'findstr', 'certutil'].includes(name) || name === 'sqlite3' && /\.exe$/i.test(head)) return true;
    if (['cat', 'ls', 'sort', 'sqlite3'].includes(name) || WRITERS.has(name) && ['mv', 'cp', 'rm', 'tee', 'mkdir', 'rmdir'].includes(name)) {
      rest.lastIndex = match.index + match[0].length;
      const args = rest.exec(line)[0];
      if (WIN_LOCATOR.test(args) || ['cat', 'ls', 'sort'].includes(name) && head === raw && !/[\\/]/.test(raw) && (isPSOption.test(args) || name !== head)) return true;
    } else if (PSI.test(canonical(name)) || /-location$/.test(canonical(name)) || PRINTERS.has(name) && name !== 'echo' || WRITERS.has(name)) return true;
  }
  return false;
}

// One token retains both its exact extent (for wrapper payloads) and the unquoted items in
// PowerShell comma lists. Native commands use the full text, not PowerShell's list items.
function lex(source, dialect) {
  const ps = dialect !== 'cmd', stages = [];
  let stage = { words: [], redirects: [], piped: false }, i = 0;
  const split = (next) => {
    if (stage.words.length || stage.redirects.length || stage.call) stages.push({ ...stage, next });
    else if (next !== ';') return false;
    stage = { words: [], redirects: [], piped: next === '|' };
    return true;
  };
  const word = () => {
    const start = i;
    let text = '', part = '', parts, quote, quoted = false, variable = false, fullQuote = false;
    const put = (c) => { text += c; part += c; };
    while (i < source.length) {
      const c = source[i], n = source[i + 1];
      if (quote) {
        if (c === quote) {
          if (n === c) { put(c); i += 2; continue; }
          quote = null;
          i += 1;
          if (start + 1 < i && source[start] === c && !fullQuote) fullQuote = true;
          continue;
        }
        if (ps && quote === '"') {
          if (c === '`') {
            if (!n || !'"$`nrt'.includes(n)) return null;
            put(({ n: '\n', r: '\r', t: '\t' })[n] ?? n); i += 2; continue;
          }
          if (c === '$') { if (n === '(') return null; variable ||= /[\w{?^$]/.test(n ?? ''); }
        }
        put(c); i += 1;
        continue;
      }
      if (/[\s|&<>]/.test(c) || ps && c === ';') break;
      if (fullQuote) fullQuote = false;
      if (c === '"' || ps && c === "'") { quote = c; quoted = true; i += 1; continue; }
      if (ps && c === ',') { (parts ??= []).push(part); part = ''; text += ','; i += 1; continue; }
      if (ps && c === '`' && n === '\n') { i += 2; continue; }
      if (/[(){}<>^`]/.test(c) || c === '#' && i === start) return null;
      if (ps && c === '$') { if (n === '(' || n === '"' || n === "'") return null; variable ||= /[\w{?^$]/.test(n ?? ''); }
      if (ps && c === '@' && /[\w('"{]/.test(n ?? '') && i === start) return null;
      put(c); i += 1;
    }
    if (quote || i === start) return null;
    if (parts) parts.push(part);
    return { text, parts, quoted, fullQuote, variable, start, end: i };
  };
  while (i < source.length) {
    const c = source[i], n = source[i + 1];
    if (ps && c === '`' && n === '\n') { i += 2; continue; }
    if (c === '\n' && (stage.words.length || !stage.piped && !['&&', '||'].includes(stages.at(-1)?.next)) && !split(';')) return null;
    if (/\s/.test(c)) { i += 1; continue; }
    if (ps && c === '&' && n !== '&' && !stage.words.length && !stage.redirects.length && !stage.call) { stage.call = true; i += 1; continue; }
    if (c === '|' || c === '&' || ps && c === ';') {
      const op = c !== ';' && c === n ? c + c : c;
      if (!split(op)) return null;
      i += op.length;
      continue;
    }
    if (c === '<' || c === '>') {
      const last = stage.words.at(-1);
      const fd = last?.end === i && !last.quoted && /^[\d*]$/.test(last.text) ? stage.words.pop().text : '';
      const op = c + (n === c || n === '&' ? n : '');
      i += op.length;
      while (i < source.length && /[ \t]/.test(source[i])) i += 1;
      const target = word();
      if (!target) return null;
      stage.redirects.push({ fd, op, target });
      continue;
    }
    if (ps && (c === '{' || c === '(')) {
      const stop = closePair(source, i, c, c === '{' ? '}' : ')');
      if (stop < 0) return null;
      if (c === '{') stage.words.push({ block: true, text: source.slice(i, stop + 1), start: i, end: stop + 1 });
      else {
        if (stage.words.length || stage.call || stage.piped) return null;
        const prop = /^\.([A-Za-z_]\w*)(?=$|[\s|;&<>])/.exec(source.slice(stop + 1));
        if (!prop) return null;
        stage.words.push({ expression: source.slice(i + 1, stop), prop: prop[1], start: i, end: stop + 1 + prop[0].length });
      }
      i = stage.words.at(-1).end;
      continue;
    }
    const token = word();
    if (!token) return null;
    stage.words.push(token);
  }
  if (!stage.words.length && ['&&', '||', '|'].includes(stages.at(-1)?.next)) return null;
  if (stage.words.length || stage.redirects.length || stage.call) split(null);
  return stages;
}

function closePair(source, start, open, close) {
  let depth = 1, quote = '';
  for (let i = start + 1; i < source.length; i += 1) {
    const c = source[i];
    if (quote) {
      if (quote === '"' && c === '`' || c === quote && source[i + 1] === quote) i += 1;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === open) depth += 1;
    else if (c === close && !--depth) return i;
  }
  return -1;
}

const PATHS = 'path literalpath pspath';
const SET_PATHS = `${PATHS} filepath destination newname`;
const withoutExtendedPrefix = (path) => path.replace(/^\\\\\?\\(?=(?:[A-Za-z]:[\\/]|UNC\\))/i, '');
const globPS = (s) => /[*?\[]/.test(withoutExtendedPrefix(s));
const globCmd = (s) => /[*?]/.test(withoutExtendedPrefix(s));
const dynamic = (token) => token.variable || token.block || token.expression !== undefined;
const isPsNull = (target) => /^\$null$/i.test(target.text) && !target.quoted;
const isCmdNull = (target) => /^(?:[a-z]:[\\/])?nul(?::)?$/i.test(target.text);
const isNullSink = (target) => target.text === '/dev/null' || isCmdNull(target) || isPsNull(target);
const cmdExpansion = /%[^%\s]+%|%[0-9*]|!\w+!/;
const allowedPath = (s) => Boolean(s) && !cmdExpansion.test(s) && !/^\\\\[.?]\\(?![A-Za-z]:[\\/]|UNC\\)/i.test(s)
  && !/[:\r\n\x00]/.test(withoutExtendedPrefix(s).replace(/^[A-Za-z]:[\\/]/, ''));

function inDir(dir, path) {
  if (!dir || !path || /^(?:\/|[a-z]:|\\\\)/i.test(path)) return path;
  if (path.startsWith('\\')) return (/^(?:[a-z]:|\\\\[^\\]+\\[^\\]+)/i.exec(dir)?.[0] ?? '') + path;
  const sep = dir.includes('\\') ? '\\' : '/';
  return `${dir.replace(/[\\/]+$/, '')}${sep}${path.replace(/^\.[\\/]/, '')}`;
}

function fromDir(path) {
  const at = Math.max(path?.lastIndexOf('\\') ?? -1, path?.lastIndexOf('/') ?? -1);
  return at < 0 ? '' : path.slice(0, at + 1);
}

function takeList(words, start, writeValues) {
  const values = [];
  let k = start;
  for (; k < words.length; k += 1) {
    const w = words[k];
    if (!writeValues && dynamic(w) || k > start && splitOption(w)) return null;
    // Keep explicit write destinations even when the value or a different destination is dynamic.
    values.push(...(dynamic(w) ? ['\0'] : w.parts ?? [w.text]));
    if (w.parts?.at(-1) !== '' && words[k + 1]?.parts?.[0] !== '') break;
  }
  if (k >= words.length || words[k]?.parts?.at(-1) === '') return null;
  const items = values.filter(Boolean);
  return items.length ? { items, end: k } : null;
}

const splitOption = (w) => !w.fullQuote && /^-([a-z][\w-]*)(?::([\s\S]*))?$/i.exec(w.text);
function options(words, { lists = '', values = '', switches = '', signed = false, writeValues = false } = {}) {
  const result = { flags: new Map(), pos: [] };
  for (let k = 0; k < words.length; k += 1) {
    const w = words[k], flag = splitOption(w);
    if (!flag) {
      if (!w.fullQuote && /^-/.test(w.text) && !(signed && /^-\d+(?:\.\d+)?$/.test(w.text))) return null;
      if (w.block && !writeValues) { result.pos.push([w]); continue; }
      const list = takeList(words, k, writeValues);
      if (!list) return null;
      result.pos.push(list.items); k = list.end; continue;
    }
    const [, key, inline] = flag, name = key.toLowerCase();
    if (result.flags.has(name)) return null;
    if (['erroraction', 'ea'].includes(name)) {
      const value = inline ?? words[++k]?.text ?? '';
      if (!/^(?:stop|continue|inquire|break|silentlycontinue|ignore|[0-6])$/i.test(value)) return null;
      result.flags.set(name, value); continue;
    }
    if (switches.split(' ').includes(name)) {
      if (inline !== undefined && !/^\$?(?:true|false)$/i.test(inline)) return null;
      result.flags.set(name, inline === undefined || /true$/i.test(inline)); continue;
    }
    if (!lists.split(' ').includes(name) && !values.split(' ').includes(name)) return null;
    let list;
    if (inline !== undefined) {
      list = takeList([{ ...w, text: inline, parts: w.parts && [w.parts[0].slice(key.length + 2), ...w.parts.slice(1)] }, ...words.slice(k + 1)], 0, writeValues);
      if (list) list.end += k;
    } else if (words[k + 1] && !splitOption(words[k + 1])) list = takeList(words, k + 1, writeValues);
    if (!list || !lists.split(' ').includes(name) && list.items.length !== 1) return null;
    k = list.end;
    result.flags.set(name, list.items);
  }
  return result;
}

function pathsFrom(flags, pos, maximum = 1) {
  const names = PATHS.split(' ').filter((name) => flags.has(name));
  if (names.length > 1 || pos.length > maximum || names.length && pos.length) return null;
  const name = names[0], paths = name ? flags.get(name) : pos.flat();
  return { paths, wildcard: (!name || name === 'path') && paths.some(globPS) };
}
const contains = (f, ...keys) => keys.some((k) => f.has(k));
const first = (f, ...keys) => keys.map((k) => f.get(k)?.[0]).find((x) => x !== undefined);

function whereCondition(col, op, value, numeric = false) {
  const recheck = !op.startsWith('-c') && value.toUpperCase() !== value.toLowerCase();
  switch (op.replace(/^-[ci]?/, '')) {
    case 'eq': return { cond: `${col}=${value}`, recheck };
    case 'ne': return { cond: `${col}!=${value}`, recheck };
    case 'like': {
      const sub = /^\*([^*?\[\]]+)\*$/.exec(value);
      if (sub) return { cond: `${col}~${sub[1]}`, recheck };
      if (!globPS(value)) return { cond: `${col}=${value}`, recheck };
      break;
    }
    default: {
      const symbol = ({ gt: '>', ge: '>=', lt: '<', le: '<=' })[op.replace(/^-[ci]?/, '')];
      if (symbol && numeric && /^[-+]?\d+(?:\.\d+)?$/.test(value)) return { cond: `${col}${symbol}${value}`, recheck: false };
    }
  }
  return { cond: null, recheck: false };
}
const WHERE_OP = String.raw`-[ci]?(?:eq|ne|gt|ge|lt|le|like|notlike|match|notmatch)`;
const predicate = new RegExp(String.raw`^(?:\[(int|long|double|decimal|string)\]\s*)?(?:\$_|\$PSItem)\.(?:"([\p{L}\p{N}_() .-]+)"|'([\p{L}\p{N}_() .-]+)'|([\p{L}_][\p{L}\p{N}_-]*))\s+(${WHERE_OP})\s+([\s\S]+)$`, 'iu');
function where(words) {
  if (words.length === 1 && words[0].block || words.length === 2 && /^-filterscript$/i.test(words[0].text) && words[1].block) {
    const text = words.at(-1).text;
    const body = text.slice(1, -1).trim(), conditions = [];
    if (/[;|&`]|\$\(/.test(body)) return null;
    let recheck = false, disclose = !/(?:^|\s)-(?:or|xor|not)\b|^!/.test(body.toLowerCase());
    for (let part of body.split(/\s+-(?:and|or|xor)\s+/i)) {
      part = part.replace(/^(?:-not\s+|!\s*)/i, '').trim();
      while (part.startsWith('(') && closePair(part, 0, '(', ')') === part.length - 1) part = part.slice(1, -1).trim();
      const m = predicate.exec(part);
      if (!m) return null;
      const value = /^(?:'((?:[^']|'')*)'|"((?:[^"$]|"")*)"|([-+]?\d+(?:\.\d+)?))$/.exec(m[6]);
      if (!value) return null;
      const val = value[1]?.replaceAll("''", "'") ?? value[2]?.replaceAll('""', '"') ?? value[3];
      const mapped = whereCondition(m[2] ?? m[3] ?? m[4], m[5].toLowerCase(), val, Boolean(m[1] && m[1].toLowerCase() !== 'string'));
      if (mapped.cond) conditions.push(mapped.cond); else disclose = false;
      recheck ||= mapped.recheck;
    }
    return { kind: 'where', text, conditions: disclose ? conditions : null, recheck };
  }
  const cmp = new RegExp(`^(${WHERE_OP})(?::([\\s\\S]*))?$`, 'i');
  const compare = words.filter((w) => !w.fullQuote && cmp.test(w.text));
  if (compare.length !== 1) return null;
  const [, op, inline] = cmp.exec(compare[0].text);
  const parsed = options(words.filter((w) => w !== compare[0]), { values: 'property value', signed: true });
  if (!parsed || parsed.pos.some((p) => p.length !== 1) || inline !== undefined && parsed.flags.has('value')) return null;
  const pos = parsed.pos.flat(), col = first(parsed.flags, 'property') ?? pos.shift(), val = inline ?? first(parsed.flags, 'value') ?? pos.shift();
  if (!col || val === undefined || pos.length) return null;
  const mapped = whereCondition(col, op.toLowerCase(), val);
  return { kind: 'where', text: `${col} ${op} ${val}`, conditions: mapped.cond ? [mapped.cond] : null, recheck: mapped.recheck };
}

const FILEHASH_ALGOS = /^(?:sha1|sha256|sha384|sha512|md5|mactripledes|ripemd160)$/i;
const CERT_ALGOS = /^(?:md[245]|sha1|sha256|sha384|sha512)$/i;
const encoding = 'encoding enc';
const readConfigs = {
  'get-content': { lists: `${PATHS} include exclude`, values: `${encoding} filter readcount totalcount first head tail last`, switches: 'raw force' },
  'select-string': { lists: `${PATHS} pattern include exclude`, values: encoding, switches: 'simplematch casesensitive notmatch list quiet raw allmatches noemphasis' },
  'import-csv': { lists: PATHS, values: `${encoding} delimiter`, switches: 'useculture' },
  'get-filehash': { lists: PATHS, values: 'algorithm' },
  'get-item': { lists: `${PATHS} include exclude`, values: 'filter', switches: 'force' },
  'get-childitem': { lists: `${PATHS} include exclude`, values: 'filter attributes depth', switches: 'file directory hidden readonly system recurse force name followsymlink' },
};
const transformConfigs = {
  'sort-object': { lists: 'property', values: 'culture top bottom', switches: 'unique descending casesensitive stable' },
  'select-object': { lists: 'property excludeproperty index', values: 'first last skip skiplast expandproperty expand', switches: 'unique' },
  'measure-object': { lists: 'property', switches: 'sum average maximum minimum standarddeviation allstats line word character ignorewhitespace' },
  'group-object': { lists: 'property', switches: 'noelement casesensitive' },
  'format-table': { lists: 'property', switches: 'autosize wrap' },
  'format-list': { lists: 'property', switches: 'force' },
  'out-string': { values: 'width', switches: 'stream' },
};

function writeTargets(name, words, dir, cmd = false) {
  const mode = WRITERS.get(name);
  const normalized = cmd ? words.filter((t) => t.quoted || !/^\/(?:[a-z][a-z\-:]*|\?)$/i.test(t.text)) : words;
  const opt = options(normalized, { lists: `${SET_PATHS} value include exclude`, values: 'name encoding enc delimiter filter width itemtype type stream credential',
    switches: 'force append noclobber nonewline notypeinformation includetypeinformation passthru recurse whatif confirm useculture', writeValues: true });
  if (!opt) return { paths: [], typed: [], opaque: true };
  const { flags, pos } = opt;
  const explicit = ['path', 'literalpath', 'pspath', 'filepath'].flatMap((key) => flags.get(key) ?? []);
  const paths = explicit.length ? explicit : mode === 'remove' ? pos.flat() : pos[0] ?? [];
  const dest = flags.get('destination') ?? flags.get('newname') ?? pos[explicit.length ? 0 : 1] ?? [];
  const child = mode === 'new' && first(flags, 'name');
  const named = mode === 'copy' ? dest : mode === 'move' ? [...paths, ...dest] : mode === 'rename'
    ? [...paths, ...dest.map((p) => inDir(fromDir(paths[0]), p))]
    : child ? (paths.length ? paths : ['']).map((p) => inDir(p, child)) : paths;
  const typed = flags.get('value') ?? (mode === 'content' ? pos.slice(explicit.length ? 0 : 1).flat() : []);
  return { paths: named.filter(allowedPath).map((p) => inDir(dir, p)), typed: typed.filter((s) => s !== '\0'),
    opaque: !named.length || named.some((p) => !allowedPath(p)) };
}

// This is also used for script bodies, not just complete shell commands. Preserve named writes
// from recognizable command fragments even when the surrounding script cannot be classified.
export function windowsWrittenNames(source) {
  const out = new Set();
  for (const m of source.matchAll(/\[(?:System\.)?IO\.File\]::(?:(?:WriteAll(?:Text|Lines|Bytes)|AppendAll(?:Text|Lines))\(\s*(['"])([^'"\r\n]+)\1|(?:Copy|Move)\(\s*(['"])[^'"\r\n]+\3\s*,\s*(['"])([^'"\r\n]+)\4)/gi)) out.add(m[2] ?? m[5]);
  const collect = (stages) => {
    for (const { words, redirects } of stages ?? []) {
      const name = program(words[0]?.text);
      if (WRITERS.has(name)) for (const p of writeTargets(name, words.slice(1), '').paths) out.add(p);
      for (const { op, fd, target } of redirects) if (/^>>?$/.test(op) && !isNullSink(target) && !dynamic(target) && allowedPath(target.text) && !(fd && /^&?\d$/.test(target.text))) out.add(target.text);
    }
  };
  collect(lex(source, 'ps'));
  for (const match of source.matchAll(stageHead)) {
    const raw = match[1];
    if (!raw || !WRITERS.has(program(raw.replace(/^["']|["']$/g, '')))) continue;
    // A surrounding script block may prevent classifying the complete line.
    const at = match.index + match[0].length - raw.length;
    collect(lex(source.slice(at).split(/[\n;|&{}]/, 1)[0], 'ps'));
  }
  return [...out];
}

function cmdPayload(source) {
  // cmd /s /c strips the outside quote pair; individual argument quotes remain.
  const m = new RegExp(String.raw`^\s*(${atom})(\s+)([\s\S]*)$`).exec(source);
  if (!m || program(m[1].replace(/^["']|["']$/g, '')) !== 'cmd') return null;
  const args = /^((?:\/[\w:-]+[ \t]+)*)\/[ck](?:[ \t]+|$)([\s\S]*)$/i.exec(m[3]);
  if (!args) return { bad: 'cmd reads input' };
  if (args[1].trim() && args[1].trim().split(/\s+/).some((a) => !/^\/(?:d|s|q|a|u|e:(?:on|off)|v:off)$/i.test(a))) return { bad: 'cmd options or delayed expansion' };
  let body = args[2].trim();
  if (body.startsWith('"') && body.endsWith('"')) {
    const inner = body.slice(1, -1).trim();
    const head = /^([^"\s]+)(?=\s|$)/.exec(inner)?.[1];
    if (body.startsWith('""') || head && CMD_NAMES.has(program(head)) || !inner.includes('"')) body = inner;
  }
  if (!body || cmdExpansion.test(body) || body.includes('^')) return { bad: 'cmd expansion or escaping' };
  return { body };
}

function psPayload(source, words) {
  for (let k = 0; k < words.length; k += 1) {
    const w = words[k], flag = w.text.toLowerCase();
    if (/^-(?:ec|ea)$/i.test(flag) || flag.startsWith('-e') && '-encodedcommand'.startsWith(flag)) return { bad: 'encoded command' };
    if (/^-(?:f|file)$/.test(flag)) return { bad: 'script file' };
    if (/^-(?:of|outputformat|if|inputformat)$/.test(flag)) {
      if (!/^text$/i.test(words[++k]?.text ?? '')) return { bad: 'powershell format' };
      continue;
    }
    if (/^-(?:ep|ex|executionpolicy|windowstyle|ws)$/.test(flag)) { if (!words[++k]) return { bad: 'powershell options' }; continue; }
    if (/^-(?:nop|noprofile|noni|noninteractive|nol|nologo|sta|mta)$/.test(flag)) continue;
    if (/^-(?:c|command)$/.test(flag)) k += 1;
    else if (flag.startsWith('-')) return { bad: 'powershell options' };
    const start = words[k], end = words.at(-1);
    if (!start || start.block || start.variable) return { bad: 'powershell reads input' };
    return { body: start === end && start.fullQuote ? start.text : source.slice(start.start, end.end) };
  }
  return { bad: 'powershell reads input' };
}

function findstr(words, piped) {
  let flags = '', explicit = false;
  const patterns = [], paths = [];
  for (const w of words) {
    const a = w.text;
    if (/^[-/]c:/i.test(a) && !w.fullQuote && !paths.length) { explicit = true; patterns.push(a.slice(3)); continue; }
    if (!w.fullQuote && /^[-/]/.test(a) && !paths.length && !patterns.length) {
      const sw = a.slice(1).toLowerCase();
      if (!/^[nilrvbexmsp]+$/.test(sw)) return null;
      flags += sw; continue;
    }
    if (patterns.length) paths.push(a);
    else patterns.push(a);
  }
  if (!patterns[0] || (!paths.length && !piped) || paths.length && piped || paths.some((p) => /^[-/](?:[gfdac]:|[a-z]+$)/i.test(p))) return null;
  const pat = patterns[0], numbered = flags.includes('n'), multi = paths.length > 1 || flags.includes('s') || paths.some(globCmd);
  const disclosed = patterns.length === 1 && (explicit || !/\s/.test(pat)) && !/[^\x00-\x7f]/.test(pat)
    && !/[rvbexmp]/.test(flags) && (explicit || flags.includes('l') || !/[\\^$.*\[\]]/.test(pat));
  return { paths, multi, numbered, match: { kind: 'grep', text: pat, pattern: disclosed ? pat : null,
    recheck: disclosed && flags.includes('i') && pat.toUpperCase() !== pat.toLowerCase() }, flags };
}

function psRead(name, rawName, words, piped, cmd, feeds, add, hint, narrow) {
  if (cmd && rawName === 'type') {
    if (piped || !words.length || words.some((w) => /^[-/]/.test(w.text))) return null;
    const paths = add(words.map((w) => w.text));
    if (!paths) return null;
    hint.noEncoding = true;
    if (paths.length === 1 && !globCmd(paths[0])) hint.fileText = paths[0];
    if (paths.some(globCmd)) narrow.push({ kind: 'filter', text: 'wildcard path' });
    return 'text';
  }
  if (rawName === 'dir' && (cmd || words.some((w) => !w.quoted && /^\/[a-z0-9:-]+$/i.test(w.text)))) {
    if (piped) return null;
    const targets = [];
    let bare = false;
    for (const w of words) {
      const p = w.text;
      if (w.quoted || !p.startsWith('/')) targets.push(p);
      else if (/^\/a(?::?-?[dhsral]+)?$/i.test(p)) narrow.push({ kind: 'filter', text: `dir ${p}` });
      else if (/^\/b$/i.test(p)) bare = true;
      else if (!/^\/(?:s|q|4|n|l|-?c|o(?::?-?[nesgdu]+)?|t(?::?[cwa])?)$/i.test(p)) return null;
    }
    if (!add(targets.length ? targets : ['.'])) return null;
    if (targets.some(globCmd)) narrow.push({ kind: 'filter', text: 'wildcard path' });
    hint.directory = { recursive: words.some((w) => /^\/s$/i.test(w.text)), subset: targets.some((p) => !/^\.[\\/]?$/.test(p)) };
    if (bare) { Object.assign(hint, { gci: true, expand: 'Name' }); return 'scalar'; }
    Object.assign(hint, { gci: true, psTable: true, psObjects: true });
    return 'items';
  }
  const opt = options(words, readConfigs[name]);
  if (!opt) return null;
  const { flags, pos } = opt;
  if (/^byte$/i.test(first(flags, 'encoding', 'enc') ?? '')) return null;
  let patterns;
  if (name === 'select-string') patterns = flags.get('pattern') ?? pos.shift();
  if (name === 'get-childitem' && !flags.has('filter') && pos.length > (contains(flags, ...PATHS.split(' ')) ? 0 : 1)) {
    if (pos.pop().length !== 1) return null;
    narrow.push({ kind: 'filter', text: 'Get-ChildItem positional filter' });
  }
  const found = pathsFrom(flags, pos, name === 'select-string' ? Infinity : 1);
  if (!found || piped && found.paths.length) return null;
  const directory = name === 'get-item' || name === 'get-childitem';
  if (!found.paths.length && !piped && !directory) return null;
  const paths = add(directory && !piped && !found.paths.length ? ['.'] : found.paths);
  if (!paths) return null;
  const single = paths.length === 1 && !found.wildcard ? paths[0] : '';
  if (found.wildcard) narrow.push({ kind: 'filter', text: 'wildcard path' });
  const filters = ['include', 'exclude', 'filter', 'file', 'directory', 'hidden', 'readonly', 'system', 'attributes', 'depth'].filter((flag) => flags.has(flag) && flags.get(flag) !== false);
  for (const flag of filters) narrow.push({ kind: 'filter', text: `${rawName} -${flag}` });
  if (!contains(flags, 'encoding', 'enc') && ['get-content', 'select-string', 'import-csv'].includes(name) && !piped) hint.noEncoding = true;
  if (name === 'get-content') {
    const cap = first(flags, 'totalcount', 'first', 'head'), tail = first(flags, 'tail', 'last'), count = first(flags, 'readcount');
    if (cap !== undefined && !/^(?:-1|\d+)$/.test(cap) || tail !== undefined && !/^\d+$/.test(tail)
      || flags.get('raw') && (feeds || cap !== undefined || tail !== undefined)
      || count !== undefined && (!/^\d+$/.test(count) || feeds && count !== '1')) return null;
    if (cap !== undefined && cap !== '-1') narrow.push({ kind: 'head', text: `Get-Content -TotalCount ${cap}` });
    if (tail !== undefined) narrow.push({ kind: 'tail', text: `Get-Content -Tail ${tail}` });
    if (single && tail === undefined && !filters.length) hint.fileText = single;
    return 'text';
  }
  if (name === 'select-string') {
    if (!patterns?.length) return null;
    const pat = patterns[0], quiet = flags.get('quiet'), raw = flags.get('raw');
    const simple = patterns.length === 1 && (flags.get('simplematch') || !/[\\^$.*+?()[\]{}|]/.test(pat)) && !flags.get('notmatch') && !quiet;
    narrow.push({ kind: 'grep', text: pat, pattern: simple ? pat : null, recheck: simple && !flags.get('casesensitive') && pat.toLowerCase() !== pat.toUpperCase() });
    if (flags.get('notmatch')) narrow.push({ kind: 'inverted', text: 'Select-String -NotMatch' });
    if (quiet || flags.get('list')) narrow.push({ kind: 'head', text: quiet ? 'Select-String -Quiet' : 'Select-String -List' });
    if (!quiet) Object.assign(hint, { grep: true, numbered: !piped && !raw, alwaysPrefixed: !piped && !raw, file: single });
    return 'matches';
  }
  if (name === 'get-filehash') {
    const algo = first(flags, 'algorithm');
    if (algo !== undefined && !FILEHASH_ALGOS.test(algo)) return null;
    if (algo !== undefined) hint.algo = algo.toLowerCase();
    Object.assign(hint, { digest: true, psTable: true, psObjects: true, singleFile: single });
    return 'digest';
  }
  if (directory) hint.directory = { recursive: Boolean(flags.get('recurse')), subset: found.paths.some((p) => !/^\.[\\/]?$/.test(p)) };
  if (directory && flags.get('name')) { Object.assign(hint, { gci: true, expand: 'Name' }); return 'scalar'; }
  Object.assign(hint, { psTable: true, psObjects: true });
  if (directory) { hint.gci = true; return 'items'; }
  return 'objects';
}

function transform(name, words, type, hint, narrow) {
  if (!type || type === 'sqlite' || type === 'formatted' && name !== 'out-string') return null;
  if (name === 'where-object') {
    const clause = where(words);
    if (!clause || !['objects', 'items', 'digest', 'aggregate'].includes(type)) return null;
    narrow.push(clause);
    return type;
  }
  const opt = options(words, transformConfigs[name]);
  if (!opt || opt.pos.length > 1 || contains(opt.flags, 'property') && opt.pos.length) return null;
  const { flags, pos } = opt;
  const shape = (extra) => Object.assign(hint, { psTable: true, psObjects: true, ...extra });
  if (name === 'out-string') return !pos.length && (!flags.has('width') || /^\d+$/.test(first(flags, 'width'))) ? 'formatted' : null;
  if (name === 'format-list' || name === 'format-table') {
    if (type === 'text' || type === 'matches') return null;
    shape(name === 'format-list' ? { psList: true } : {});
    return 'formatted';
  }
  if (name === 'measure-object' || name === 'group-object') {
    delete hint.fileText;
    delete hint.gci;
    delete hint.digest;
    delete hint.singleFile;
    if (name === 'measure-object') shape({ measure: true, psList: true });
    else shape({ group: true });
    return 'aggregate';
  }
  if (name === 'select-object' || name === 'sort-object') {
    const isSelect = name === 'select-object';
    let keepFile = isSelect;
    for (const flag of isSelect ? ['first', 'last', 'skip', 'skiplast', 'index'] : ['top', 'bottom']) {
      if (!flags.has(flag)) continue;
      const values = flags.get(flag);
      if (!values.every((v) => /^\d+$/.test(v))) return null;
      narrow.push({ kind: ['last', 'skip', 'bottom'].includes(flag) ? 'tail' : 'head', text: `${name} -${flag} ${values.join(',')}` });
      keepFile &&= flag === 'first';
    }
    if (flags.get('unique')) { narrow.push({ kind: 'distinct', text: `${name} -Unique` }); keepFile = false; }
    const prop = first(flags, 'expandproperty', 'expand');
    if (prop !== undefined) {
      hint.expand = prop;
      if (hint.gci && /^length$/i.test(prop)) hint.unit = 'bytes';
      keepFile = false;
    }
    if (pos.length || contains(flags, 'property', 'excludeproperty')) keepFile = false;
    if (!keepFile) delete hint.fileText;
    if (!isSelect) delete hint.gci;
    if (!hint.fileText) shape({});
    return prop !== undefined ? 'scalar' : type;
  }
  return null;
}

const PROP_PRODUCERS = ['get-filehash', 'get-item', 'get-childitem', 'measure-object'];
const errorOption = (w) => !w.fullQuote && /^-(?:ErrorAction|ea)(?::(.*))?$/i.exec(w.text);
const hiddenError = (words) => words.some((w, k) => {
  const f = errorOption(w);
  return f && /^(?:silentlycontinue|ignore|0|4)$/i.test(f[1] ?? words[k + 1]?.text ?? '');
});

export function readWindows(line, out, support, context = {}) {
  const { readSqlite, makeInfo, writtenNames } = support;
  const { depth = 0, dialect = 'ps' } = context;
  let cwd = context.cwd ?? '', unknownDir = false;
  out.windows = true;
  let why, haveOutput = false, typed = true, producers = 0;
  const taint = (reason) => { why ??= reason; };
  const hideError = () => { out.hidesError = true; taint('hides errors'); };
  const add = (paths) => {
    const names = paths.filter(allowedPath).map((p) => inDir(cwd, p));
    out.operands.push(...names);
    return names.length === paths.length ? names : null;
  };
  const write = (path) => {
    if (allowedPath(path) && !unknownDir) out.writes.push(inDir(cwd, path)); else out.opaque = true;
  };
  const nested = (body, mode) => readWindows(body, makeInfo(), support, { cwd, depth: depth + 1, dialect: mode });
  const take = (sub, hint) => {
    out.programs.push(...sub.programs);
    out.writes.push(...sub.writes);
    out.scripted.push(...sub.scripted);
    out.operands.push(...sub.operands);
    out.narrow.push(...sub.narrow);
    out.typed.push(...sub.typed);
    out.labels.push(...sub.labels);
    out.queries.push(...sub.queries);
    Object.assign(hint, sub.hint);
    if (sub.opaque) out.opaque = true;
    if (sub.hidesError) hideError();
    if (sub.grade !== 'primary') taint(sub.why);
  };
  if (depth > 3 || line.length > 16384) return out;
  let source = line.replace(/\r\n?/g, '\n');
  if (dialect !== 'cmd') source = source.replace(/(^|[ \t=(,;])@(["'])\n([\s\S]*?)\n\2@(?=$|[\s|;&)])/gm, (_, lead, _quote, body) => {
    taint('here-string'); out.typed.push(body); return `${lead}'__HERESTRING__'`;
  });
  const wrappedCmd = cmdPayload(source);
  if (wrappedCmd) {
    out.programs.push('cmd');
    if (wrappedCmd.body) {
      const sub = nested(wrappedCmd.body, 'cmd');
      take(sub, out.hint);
      return { ...out, grade: why ? 'processed' : sub.grade, why: why ?? sub.why, typedOnly: sub.typedOnly };
    }
    return { ...out, why: wrappedCmd.bad, writes: writtenNames(line) };
  }
  const stages = lex(source, dialect);
  if (!stages) return { ...out, why: why ?? 'substitution or unsupported Windows syntax', writes: writtenNames(line) };
  const dirStack = [];
  let type, outputHint = {}, lastOperands = [], mixed = false;
  for (const [idx, stage] of stages.entries()) {
    const { words, piped, redirects, next } = stage;
    const [head, ...args] = words;
    const rawName = program(head?.text), name = canonical(rawName);
    const feeds = next === '|';
    for (const { op, fd, target } of redirects) {
      if (op.startsWith('<')) { taint('input redirection'); continue; }
      if (isNullSink(target)) { if (fd === '2' || fd === '*') hideError(); else taint('discards output'); continue; }
      if (op === '>&') { taint('redirects output streams'); continue; }
      taint('writes a file');
      if (dynamic(target)) out.opaque = true; else write(target.text);
    }
    if (hiddenError(args)) hideError();
    const wrapper = rawName === 'powershell' || rawName === 'pwsh' || rawName === 'cmd';
    const native = wrapper || ['sqlite3', 'certutil', 'findstr'].includes(rawName);
    const invalidHead = head && !native && (/\.exe$/i.test(head.text ?? '') || dialect !== 'cmd' && head.fullQuote && !stage.call);
    const hasVariables = words.some((w) => w.variable && !/^-(?:[a-z-]+):\$(?:true|false)$/i.test(w.text)
      || (dialect === 'cmd' || rawName === 'findstr') && cmdExpansion.test(w.text));
    if (hasVariables) taint('variable expansion');
    if (head && rawName) out.programs.push(rawName);
    if (CD.has(name) && !invalidHead && (dialect !== 'cmd' || CMD_NAMES.has(rawName))) {
      const pop = name === 'popd' || name === 'pop-location', push = name === 'pushd' || name === 'push-location';
      const opts = options(args.filter((w, k) => !(k === 0 && /^\/d$/i.test(w.text))), { values: PATHS });
      const placeFlags = opts && PATHS.split(' ').filter((key) => opts.flags.has(key));
      const path = opts && (first(opts.flags, ...placeFlags) ?? opts.pos[0]?.[0]);
      if (piped || feeds || !opts || placeFlags.length + opts.pos.length > 1 || opts.pos[0]?.length > 1 || hasVariables || pop && (path || !dirStack.length)
        || !pop && (!allowedPath(path) || globPS(path) && !opts.flags.has('literalpath'))) { taint('unknown working directory'); unknownDir = true; continue; }
      if (pop) { ({ cwd, unknownDir } = dirStack.pop()); }
      else { if (push) dirStack.push({ cwd, unknownDir }); cwd = inDir(cwd, path); }
      continue;
    }
    const writerMode = WRITERS.get(rawName);
    if (writerMode && !invalidHead && (dialect !== 'cmd' || CMD_NAMES.has(rawName))) {
      const writer = writeTargets(rawName, args, cwd, dialect === 'cmd');
      taint(`${rawName} changes files`);
      if (!unknownDir) out.writes.push(...writer.paths);
      if (writer.opaque || unknownDir) out.opaque = true;
      out.typed.push(...writer.typed);
      haveOutput = true;
      typed &&= !hasVariables && (piped ? type === 'typed' : writer.typed.length > 0 || writerMode === 'new');
      type = typed ? 'typed' : null;
      continue;
    }
    if (PRINTERS.has(rawName) && !invalidHead && (dialect !== 'cmd' || CMD_NAMES.has(rawName))) {
      const text = args.map((w) => w.text);
      out.typed.push(...text);
      // Keep unambiguous section labels without treating other printed text as evidence.
      if (!feeds && !piped && !redirects.length && !hasVariables && rawName === 'echo' && text.length === 1 && /^={2,}[^\r\n]+={2,}$/.test(text[0]) && stages.length > 1) out.labels.push(text[0]);
      else taint('prints its own text');
      haveOutput = true;
      typed &&= !hasVariables && !piped && !args.some(dynamic);
      type = typed ? 'typed' : null;
      continue;
    }
    const hint = piped ? outputHint : {};
    let stageType;
    const occurrences = out.operands.length;
    if (!head || unknownDir || head.block || invalidHead || stage.call && !native) {
      taint(unknownDir ? 'unknown working directory' : 'script or dynamic command');
    } else if (head.expression !== undefined) {
      if (words.length === 1 && !piped) {
        const sub = nested(`${head.expression} | Select-Object -ExpandProperty ${head.prop}`, 'ps');
        const meaningful = sub.programs.map(canonical).filter((p) => !['select-object', 'format-list', 'format-table', 'out-string'].includes(p));
        const prod = meaningful.at(-1);
        const lengthSafe = prod === 'get-item' || prod === 'get-childitem' && sub.operands.length === 1 && !sub.narrow.length
          && /\.[A-Za-z0-9]{1,10}$/.test(sub.operands[0]) && !/(?:^|\s)-recurse\b/i.test(head.expression);
        const prop = head.prop.toLowerCase();
        const safe = PROP_PRODUCERS.includes(prod) && (prod === 'get-filehash' ? /^(?:hash|algorithm|path)$/.test(prop)
          : prod === 'measure-object' ? /^(?:count|sum|average|maximum|minimum|lines|words|characters|property)$/.test(prop)
            : /^(?:lastwritetime|creationtime|lastaccesstime|name|fullname)$/.test(prop) || prop === 'length' && lengthSafe);
        take(sub, hint);
        if (safe && sub.grade === 'primary') {
          hint.expand = head.prop;
          if (lengthSafe && prop === 'length') Object.assign(hint, { gci: true, unit: 'bytes' });
          stageType = 'scalar';
        }
      }
      if (!stageType) taint('ambiguous property access');
    } else if (wrapper) {
      const payload = rawName === 'cmd' ? cmdPayload(source.slice(head.start, words.at(-1).end)) : psPayload(source, args);
      if (piped || feeds || !payload?.body) taint(payload?.bad ?? 'ambiguous shell input');
      else { const sub = nested(payload.body, rawName === 'cmd' ? 'cmd' : 'ps'); take(sub, hint); stageType = sub.typedOnly ? 'typed' : 'wrapped'; }
    } else if (dialect === 'cmd' && !CMD_NAMES.has(rawName) || args.some((w) => w.block) && name !== 'where-object') {
      taint(`${rawName} is not a read-only Windows command`);
    } else if (rawName === 'sqlite3') {
      if (piped || feeds) taint('sqlite3 mixed input or output');
      else { readSqlite(out, hint, args.map((w) => w.text), taint, (p) => { if (!add([p])) taint('sqlite3 path'); }, write, true); stageType = 'sqlite'; }
    } else if (rawName === 'certutil') {
      const [mode, target, algo] = args.map((w) => w.text);
      if (!piped && !feeds && /^[-/]hashfile$/i.test(mode ?? '') && args.length >= 2 && args.length <= 3
          && !/^[/-]/.test(target) && (!algo || CERT_ALGOS.test(algo)) && !globCmd(target)) {
        const paths = add([target]);
        if (paths) { Object.assign(hint, { certutil: true, certutilFiles: paths }); stageType = 'certutil'; }
      }
      if (!stageType) {
        taint('certutil');
        if (/^[-/](?:decode(?:hex)?|encode(?:hex)?)$/i.test(mode ?? '') && args.length >= 3 && !dynamic(args[2])) write(args[2].text);
        else out.opaque = true;
      }
    } else if (rawName === 'findstr') {
      const found = findstr(args, piped);
      const paths = found && add(found.paths);
      if (paths && (!piped || ['text', 'matches'].includes(type))) {
        const { flags, match, multi, numbered } = found;
        out.narrow.push(match);
        if (flags.includes('v')) out.narrow.push({ kind: 'inverted', text: 'findstr /v' });
        if (flags.includes('p')) out.narrow.push({ kind: 'filter', text: 'findstr /p' });
        if (flags.includes('m')) out.narrow.push({ kind: 'head', text: 'findstr /m' });
        delete hint.fileText;
        if (!piped && !flags.includes('m')) Object.assign(hint, { grep: true, numbered, singleNoPrefix: numbered && !multi,
          alwaysPrefixed: numbered && multi, file: paths.length === 1 && !multi ? paths[0] : '' });
        else { delete hint.grep; delete hint.numbered; }
        stageType = 'matches';
      }
    } else if (Object.hasOwn(readConfigs, name)) {
      // Some consumers read a path carried by an object. Arbitrary CSV fields are not a path identity.
      if (!piped || name === 'select-string' && type || type === 'items' && name === 'get-filehash') {
        if (piped) { delete hint.fileText; delete hint.grep; delete hint.numbered; }
        stageType = psRead(name, rawName, args, piped, dialect === 'cmd', feeds, add, hint, out.narrow);
      }
    } else if (name === 'where-object' || Object.hasOwn(transformConfigs, name)) {
      if (piped && (dialect !== 'cmd' || CMD_NAMES.has(rawName))) {
        if (type === 'matches' && name !== 'out-string') { delete hint.grep; delete hint.numbered; }
        stageType = transform(name, args, type, hint, out.narrow);
      }
    }
    if (!stageType) {
      taint(`${rawName || 'command'} is not a supported read-only Windows stage`);
      if (head && !unknownDir) for (const path of writtenNames(source.slice(head.start, words.at(-1).end))) write(path);
    }
    haveOutput = true;
    typed &&= stageType === 'typed';
    type = stageType;
    if (piped) continue;
    producers += 1;
    const currentOperands = out.operands.slice(occurrences);
    // Repeated numbered searches in the same file can still identify individual source rows;
    // heterogeneous producers cannot share positional, digest, or metadata hints.
    const sameSearch = producers > 1 && !mixed && outputHint.numbered && hint.numbered && outputHint.file && outputHint.file === hint.file
      && outputHint.alwaysPrefixed === hint.alwaysPrefixed && outputHint.singleNoPrefix === hint.singleNoPrefix
      && currentOperands.length === 1 && currentOperands[0] === lastOperands[0];
    if (producers > 1 && !sameSearch) { mixed = true; taint('mixed Windows output'); }
    if (sameSearch || ['&&', '||'].includes(stages[idx - 1]?.next)) out.narrow.push({ kind: 'filter', text: 'multiple or conditional Windows reads' });
    outputHint = hint;
    lastOperands = currentOperands;
  }
  if (!mixed) Object.assign(out.hint, outputHint);
  return { ...out, grade: haveOutput && !why ? 'primary' : 'processed', why: why ?? (haveOutput ? '' : 'nothing read'), typedOnly: Boolean(why && haveOutput && typed) };
}
