// A PowerShell line said in plainer words: `$py = "python"; & $py a.py` runs `python a.py`, and `[IO.File]::ReadAllText("a")`
// only works out a value. The delete guard asks about both, as it does not follow names and calls. Here the few that can be
// followed for certain are put in words it reads, and it judges those. Nothing is allowed here: a line that is not wholly
// understood stays as it is, and what is told goes through every check of the hook like any line.

const words = (text) => new Set(text.trim().split(/\s+/));

// What a value may be asked of a type. None of these writes, starts or loads anything.
const STATIC = {
  'io.file': words('readalltext readallbytes readalllines readlines exists getlastwritetime getlastwritetimeutc getcreationtime getcreationtimeutc openread'),
  'io.path': words('combine getfullpath getfilename getfilenamewithoutextension getextension getdirectoryname gettemppath ispathrooted directoryseparatorchar'),
  'io.directory': words('exists getfiles getdirectories getcurrentdirectory'),
  convert: words('tobase64string frombase64string toint32 toint64 touint32 touint64 tostring todatetime todouble tobyte tohexstring fromhexstring'),
  bitconverter: words('tostring toint16 toint32 toint64 touint16 touint32 touint64 todouble getbytes islittleendian'),
  'text.encoding': words('utf8 unicode ascii default bigendianunicode utf32 getencoding'),
  'text.utf8encoding': words('new'), 'text.unicodeencoding': words('new'), 'text.stringbuilder': words('new'),
  datetime: words('now utcnow today parse parseexact fromfiletime fromfiletimeutc fromoadate specifykind new minvalue maxvalue unixepoch'),
  datetimeoffset: words('now utcnow parse fromunixtimeseconds fromunixtimemilliseconds'),
  timespan: words('fromseconds fromminutes fromhours fromdays frommilliseconds fromticks parse zero new'),
  timezoneinfo: words('converttimebysystemtimezoneid converttimefromutc converttimetoutc findsystemtimezonebyid utc local'),
  math: words('round floor ceiling abs max min pow sqrt truncate log log10 exp pi e sign'),
  regex: words('match matches replace split ismatch escape unescape'),
  string: words('join format isnullorempty isnullorwhitespace concat empty compare equals'),
  char: words('isdigit isletter isletterordigit iswhitespace isupper islower'),
  int: words('parse maxvalue minvalue'), long: words('parse maxvalue minvalue'), double: words('parse maxvalue minvalue'), decimal: words('parse'),
  guid: words('newguid empty parse'),
  environment: words('getenvironmentvariable getfolderpath machinename username osversion newline processorcount is64bitoperatingsystem version currentdirectory'),
  'security.cryptography.sha256': words('create hashdata'), 'security.cryptography.sha1': words('create hashdata'), 'security.cryptography.md5': words('create hashdata'),
  'security.cryptography.sha384': words('create hashdata'), 'security.cryptography.sha512': words('create hashdata'),
  'io.compression.zipfile': words('openread'),
  'globalization.cultureinfo': words('invariantculture currentculture getcultureinfo'),
  console: words('outputencoding inputencoding'),
};
STATIC['text.regularexpressions.regex'] = STATIC.regex;
const CASTS = words('int int32 int64 long double decimal single float string char byte bool datetime timespan xml array string[] int[] byte[] char[] void');
// The methods that only work out a value, whatever they are called on. `Replace` is one on a text; a file's own moves it.
const METHODS = words(`tostring substring split trim trimstart trimend contains startswith endswith indexof lastindexof tolower toupper tolowerinvariant toupperinvariant
  padleft padright tochararray insert equals compareto adddays addhours addminutes addseconds addmonths addyears addmilliseconds subtract touniversaltime tolocaltime
  tofiletime tofiletimeutc toshortdatestring tolongdatestring toshorttimestring computehash getstring getbytes getbytecount append appendline appendformat add addrange toarray
  containskey containsvalue getenumerator dispose close readtoend readline match matches ismatch getentry selectnodes selectsinglenode getattribute getelementsbytagname normalize`);
const TEXTS = words('tostring substring trim trimstart trimend tolower toupper tolowerinvariant toupperinvariant padleft padright getstring readtoend replace');
const TEXT_STATIC = new Set(['io.file readalltext', 'convert tobase64string', 'convert tohexstring', 'bitconverter tostring', 'text.encoding getstring', 'string join', 'string format', 'string concat', 'regex replace', 'io.path getfilename', 'io.path getextension', 'io.path getfilenamewithoutextension']);
const TEXT_MEMBERS = words('name basename extension fullname');
const OPERATORS = /-(?:[ci]?(?:eq|ne|gt|lt|ge|le|like|notlike|match|notmatch|contains|notcontains|in|notin|replace|split|join)|f|and|or|xor|is|isnot|band|bor|bxor|shl|shr)(?![\w-])/iy;
// Cmdlets that read, by their full names, for the brackets inside a value.
const READS = words('get-content get-childitem get-item get-date get-location import-csv convertfrom-json convertfrom-csv measure-object select-object sort-object out-string test-path join-path split-path resolve-path get-filehash');

// Ways a line can fill a name out of sight. With one of them on it no name is followed.
const HIDDEN = /set-variable|new-variable|clear-variable|remove-variable|get-variable|(?<![\w-])(?:sv|nv|clv|rv|gv|iex|icm|ipmo|function|filter|param|using|class|trap|data|workflow)(?![\w-])|invoke-expression|invoke-command|import-module|import-pssession|variable:|-(?:out|error|warning|information|pipeline)variable|(?<![\w-])-(?:ov|ev|wv|iv|pv)(?![\w-])|\[ref\]|psvariable|sessionstate|(?:^|[\s;{(&|])\.\s|\$\{|\$(?:global|script|local|private|using|variable|function|alias):/i;
const AUTOMATIC = words('_ psitem args input matches home pwd error this true false null host profile pid lastexitcode foreach switch myinvocation psscriptroot pscommandpath shellid executioncontext outputencoding psversiontable ofs');
const HARMFUL = /(?<![\w-])(?:rm|del|rd|rmdir|ri|erase|shred|unlink|format|mkfs|dd|remove-item|clear-content|iex|invoke-\w+|start-process|shutdown|reg|curl|wget|iwr|irm)(?![\w-])/i;
const VALUE = '(Get-Date).Year';

// ---- Reading a value ----
class Unread extends Error {}
const stop = () => { throw new Unread(); };

// `texts`: names known to hold a text. `said`: the paths and texts a value names, for the caller to show the guard.
function reader(src, start, texts, said) {
  let at = start;
  const space = () => { while (/[ \t]/.test(src[at] ?? '')) at += 1; };
  const take = (re) => { re.lastIndex = at; const found = re.exec(src); if (found) at = re.lastIndex; return found; };
  const need = (ch) => { space(); if (src[at] !== ch) stop(); at += 1; };
  const quoted = () => {
    const from = at, mark = src[at];
    at += 1;
    for (;;) {
      const ch = src[at];
      if (ch === undefined || ch === '\n' || ch === '\r') stop();
      if (ch === mark) { if (src[at + 1] === mark) stop(); at += 1; break; }
      if (mark === '"' && ch === '`') { if (!/[nrt0"$`]/.test(src[at + 1] ?? '')) stop(); at += 2; continue; }
      if (mark === '"' && ch === '$' && src[at + 1] === '(') { at += 2; body(); need(')'); continue; }
      at += 1;
    }
    said.push(src.slice(from, at));
    return true;
  };
  // What stands in brackets: a value, or cmdlets that only read.
  const body = (depth = 0) => {
    space();
    if (/[A-Za-z]/.test(src[at] ?? '')) {
      let text = false;
      for (;;) {
        space();
        const name = take(/[A-Za-z]+-[A-Za-z]+/y)?.[0].toLowerCase();
        if (!READS.has(name ?? '')) stop();
        text = name === 'get-content' || name === 'out-string';
        for (;;) {
          space();
          if (src[at] === undefined || /[)|]/.test(src[at])) break;
          if (take(/-[A-Za-z]+(?=[\s)|]|$)/y)) continue;
          if (/["'$(]/.test(src[at])) { value(depth + 1, true); continue; }
          const bare = take(/[\p{L}\p{N}_.\\/:*?,+-]+/uy);
          if (!bare) stop();
          said.push(`"${bare[0]}"`);
        }
        if (src[at] !== '|') break;
        at += 1;
      }
      return text;
    }
    return value(depth + 1);
  };
  const args = () => {
    need('('); space();
    if (src[at] === ')') { at += 1; return; }
    for (;;) { value(1, false, true); space(); if (src[at] === ',') { at += 1; continue; } need(')'); return; }
  };
  // One value with what is asked of it. Says whether it is a text for certain.
  const one = (depth) => {
    if (depth > 12) stop();
    space();
    const ch = src[at];
    let text = false;
    if (ch === '"' || ch === "'") text = quoted();
    else if (ch === '(') { at += 1; text = body(depth + 1); need(')'); }
    else if (ch === '$' && src[at + 1] === '(') { at += 2; body(depth + 1); need(')'); }
    else if (ch === '@' && src[at + 1] === '(') { at += 2; space(); if (src[at] !== ')') body(depth + 1); need(')'); }
    else if (ch === '$') {
      const name = take(/\$(env:[A-Za-z_]\w*|[\p{L}_][\p{L}\p{N}_]*)/uy);
      if (!name) stop();
      text = name[1].toLowerCase().startsWith('env:') || texts.has(name[1].toLowerCase());
    } else if (ch === '[') {
      const type = take(/\[([A-Za-z][\w.]*(?:\[\])?)\]/y)?.[1].toLowerCase().replace(/^system\./, '');
      if (!type) stop();
      if (src.startsWith('::', at)) {
        at += 2;
        const member = take(/[A-Za-z]\w*/y)?.[0].toLowerCase(), known = STATIC[type === 'int32' ? 'int' : type];
        if (!member || !Object.hasOwn(STATIC, type === 'int32' ? 'int' : type) || !known.has(member)) stop();
        if (src[at] === '(') args();
        else if (member === 'new') stop();
        text = TEXT_STATIC.has(`${type} ${member}`);
      } else {
        if (!CASTS.has(type)) stop();
        one(depth + 1);
        return type === 'string';
      }
    } else if (/[\d.]/.test(ch ?? '')) { if (!take(/(?:0x[\da-f]+|\d+(?:\.\d+)?|\.\d+)(?:[kmgt]b|[ld])?(?![\w])/iy)) stop(); }
    else if (ch === '-' || ch === '!' || ch === '+') { if (!take(/-not(?![\w-])|-(?=[\d$(])|!|\+(?=\d)/iy)) stop(); one(depth + 1); return false; }
    else stop();
    for (;;) {
      if (src[at] === '[') { at += 1; value(depth + 1, false); need(']'); text = false; continue; }
      if (src[at] === '.' && /[\p{L}_]/u.test(src[at + 1] ?? '')) {
        at += 1;
        const member = take(/[\p{L}_][\p{L}\p{N}_]*/uy)[0].toLowerCase();
        if (src[at] === '(') {
          if (!(METHODS.has(member) || (member === 'replace' && text))) stop();
          args(); text = TEXTS.has(member);
        } else text = TEXT_MEMBERS.has(member);
        continue;
      }
      if (src.startsWith('::', at)) stop();
      break;
    }
    return text;
  };
  // `single`: one word of a command, where an operator would be the next word. `inArgs`: a comma ends it.
  const value = (depth = 0, single = false, inArgs = false) => {
    let text = one(depth);
    if (single) return text;
    for (;;) {
      space();
      const op = take(OPERATORS) ?? take(/\.\.|[+*/%]|-(?=[\s\d$(])/y) ?? (inArgs ? null : take(/,/y));
      if (!op) return text;
      const right = one(depth + 1);
      text = (op[0] === '+' && text && right) || /^-(?:[ci]?replace|f|[ci]?join)$/i.test(op[0]);
    }
  };
  return { value, end: () => { space(); return at; } };
}

// The statements of a line at its top, with where each stands: `[{ from, to }]`, and the names outside of texts with the
// depth of brackets they stand in. null for a line with a here-string, a comment, a lone backtick or an open quote.
function outline(line) {
  const statements = [], names = [], stack = [];
  let from = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '`') return null;
    if (ch === '#' && (i === 0 || /[\s;({|&]/.test(line[i - 1]))) return null;
    if (ch === '@' && /["']/.test(line[i + 1] ?? '')) return null;
    if (ch === "'" || ch === '"') {
      const end = closing(line, i);
      if (end === -1) return null;
      i = end;
    } else if (/[({[]/.test(ch)) stack.push(ch);
    else if (/[)}\]]/.test(ch)) { if (stack.pop() !== { ')': '(', '}': '{', ']': '[' }[ch]) return null; }
    else if ((ch === ';' || ch === '\n') && !stack.length) { statements.push({ from, to: i }); from = i + 1; }
    else if (ch === '$') {
      const name = /^\$([\p{L}_][\p{L}\p{N}_]*)(?![\p{L}\p{N}_:])/u.exec(line.slice(i, i + 200));
      if (name) { names.push({ name: name[1].toLowerCase(), from: i, to: i + name[0].length, depth: stack.length }); i += name[0].length - 1; }
    }
  }
  if (stack.length) return null;
  statements.push({ from, to: line.length });
  return { statements, names };
}
function closing(line, i) {
  const mark = line[i];
  for (let k = i + 1; k < line.length; k += 1) {
    if (mark === '"' && line[k] === '`') { k += 1; continue; }
    if (mark === '"' && line[k] === '$' && line[k + 1] === '(') {
      let depth = 1;
      for (k += 2; k < line.length && depth; k += 1) {
        if (/["']/.test(line[k])) { k = closing(line, k); if (k === -1) return -1; } else if (line[k] === '(') depth += 1; else if (line[k] === ')') depth -= 1;
      }
      k -= 1;
      continue;
    }
    if (line[k] !== mark) continue;
    if (line[k + 1] === mark) { k += 1; continue; }
    return k;
  }
  return -1;
}

const pad = (n, width) => String(n).padStart(width, '0');
// `Get-Date -Format yyyyMMdd` as it answers now. Only figures and marks can come of such a format.
function dated(format, now) {
  if (!/^(?:yyyy|yy|MM|dd|HH|mm|ss|fff|[-_. ])+$/.test(format)) return null;
  const parts = { yyyy: pad(now.getFullYear(), 4), yy: pad(now.getFullYear() % 100, 2), MM: pad(now.getMonth() + 1, 2), dd: pad(now.getDate(), 2), HH: pad(now.getHours(), 2), mm: pad(now.getMinutes(), 2), ss: pad(now.getSeconds(), 2), fff: pad(now.getMilliseconds(), 3) };
  return format.replace(/yyyy|yy|MM|dd|HH|mm|ss|fff/g, (part) => parts[part]);
}

// `python tools\check.py $f.FullName`: what the names hold are words for that script, whatever they are. It is the script that
// counts, and it is judged by its name as ever.
const RUNS_FILE = /((?:^|[;|\n{(])\s*(?:&\s*)?(?:"[^"$`\n]*[\\/](?:python3?|node)(?:\.exe)?"|"?(?:python3?|py|node)(?:\.exe)?"?)(?:\s+-(?:u|B|3|X\s+utf8))*\s+(?:"[^"$`\n]+\.(?:py|[cm]?js)"|[^\s"'$`;|&<>(){}]+\.(?:py|[cm]?js))(?=\s))((?:[ \t]+(?:"[^"`\n]*"|[^\s"'`;|&<>(){}]+))+)/giu;

const PLAIN = String.raw`"([^"$\x60\r\n]*)"|'([^'\r\n]*)'`;
const LITERAL = new RegExp(String.raw`^(?:${PLAIN}|\(\s*(?:Get-Command|gcm)\s+["']?([\w.-]+)["']?\s*\)\.(?:Source|Path))$`, 'i');
const TOO_MANY = 8;

// The lines a PowerShell line comes to, one for each value its names may hold, or null where it says nothing plainer.
// `folders`: what `$env:NAME` holds for the names of folders.
export function toldLines(line, { folders = {}, now = new Date() } = {}) {
  if (line.length > 8000 || /[\uE000-\uF8FF\0]/.test(line)) return null;
  let text = line.replace(/\r\n/g, '\n');
  // In single quotes nothing is worked out.
  if (/'[^'\n]*\$\([^'\n]*'/.test(text)) return null;
  // `$(Get-Date -Format yyyyMMdd)`, `$((Get-Date).ToString("yyyyMMdd"))`: what it answers now.
  text = text.replace(/\$\(\s*(?:Get-Date\s+-Format\s+(["']?)([\w. -]+?)\1|\(Get-Date\)\.ToString\((["'])([\w. -]+)\3\))\s*\)/gi, (all, q, bare, r, called) => (q === '' && /\s/.test(bare) ? all : dated(bare ?? called, now) ?? all));
  // A text that is one member of a name (`"$($f.FullName)"`), and one inside a longer text: as unknown as the name itself.
  text = text.replace(/(?<=[\s,(=]|^)"\$\((\$[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{N}_]*)+)\)"(?=[\s,);}]|$)/gu, '$1');
  text = text.replace(/\$\(\$[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{N}_]*)+\)/gu, (all, at, whole) => (/[\p{L}\p{N}_:.[(]/u.test(whole[at + all.length] ?? '') ? `$lz_told-` : '$lz_told'));
  const read = outline(text);
  if (!read) return null;
  // The folders of the user, where a program is named by its place in one: `& "$env:LOCALAPPDATA\…\python.exe"`.
  if (!/\$env:\w+\s*[-+]?=/i.test(text)) text = text.replace(/((?:^|[;{(|\n])\s*&\s*")\$env:(\w+)(?=\\[^"$`]+\.exe"(?:\s|$))/gi, (all, lead, name) => (folders[name.toUpperCase()] ? lead + folders[name.toUpperCase()] : all));
  const lines = named(text) ?? [text];
  const told = lines.map((one) => valued(one).replace(RUNS_FILE, (all, run, given) => run + given.replace(/(?<=\s)("?)\$[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}_][\p{L}\p{N}_]*)*\1(?=\s|$)/gu, '"lz_told"')));
  return told.every((one) => one === line) ? null : [...new Set(told)];
}

// The line with every name that only ever holds a plain text put as that text, once for each text.
function named(text) {
  if (HIDDEN.test(text)) return null;
  const names = outline(text)?.names;
  if (!names?.length) return null;
  const held = new Map();
  for (const { name, from, to, depth } of names) {
    const after = /^(?:\s*(\+=|-=|\*=|\/=|%=|\?\?=|=(?!=)|\+\+|,[^;\n]*=)|(--)(?![\w-]))/.exec(text.slice(to, to + 400))?.slice(1).find(Boolean);
    const lead = text.slice(0, from), loop = /(?:foreach|for)\s*\(\s*$/i.test(lead) || /\]\s*$/.test(lead);
    if (after === undefined && !loop) continue;
    if (AUTOMATIC.has(name) || after !== '=' || loop) { held.set(name, null); continue; }
    const start = to + /^\s*=\s*/.exec(text.slice(to))[0].length, rest = text.slice(start);
    const value = /^(?:"[^"]*"|'[^']*'|\([^()]*\)\.\w+)(?=\s*(?:[;\n}]|$))/.exec(rest)?.[0], plain = value && LITERAL.exec(value);
    const word = plain && (plain[1] ?? plain[2] ?? plain[3]);
    // An assignment stands alone: at the top, or as a statement of a block.
    const alone = /(?:^|[;\n{])\s*$/.test(lead);
    if (!word || !alone || /["'`$;&|<>\r\n]/.test(word)) held.set(name, null);
    else if (held.get(name) !== null) held.set(name, [...held.get(name) ?? [], { word, at: from, depth }]);
  }
  const used = [...held].filter(([name, values]) => values && names.some((one) => one.name === name && one.from !== values[0].at && !values.some(({ at }) => at === one.from)));
  if (!used.length || used.some(([name, values]) => names.some((one) => one.name === name && one.from < values[0].at))) return null;
  if (used.reduce((n, [, values]) => n * values.length, 1) > TOO_MANY) return null;
  let ways = [new Map()];
  for (const [name, values] of used) ways = values.flatMap(({ word }) => ways.map((way) => new Map([...way, [name, word]])));
  return ways.map((way) => {
    let out = '', last = 0;
    for (const { name, from, to } of names) {
      if (!way.has(name) || held.get(name).some(({ at }) => at === from) || /[.[:\w(]/.test(text[to] ?? '') || /[\w\\/.:-]/.test(text[from - 1] ?? '')) continue;
      out += `${text.slice(last, from)}"${way.get(name)}"`;
      last = to;
    }
    return out + text.slice(last);
  });
}

// The line with every statement that only works out a value put as a plain one. What the value names is said behind it.
function valued(text) {
  const read = outline(text);
  if (!read) return text;
  const texts = new Set(), said = [];
  let out = '', last = 0;
  for (const { from, to } of read.statements) {
    const whole = text.slice(from, to), lead = /^\s*/.exec(whole)[0].length;
    const kept = /^(?:(?:\$[\p{L}_][\p{L}\p{N}_]*|\[(?:System\.)?Console\]::(?:Output|Input)Encoding)\s*=\s*)*/iu.exec(whole.slice(lead))[0];
    const name = /^\$([\p{L}_][\p{L}\p{N}_]*)/u.exec(kept)?.[1].toLowerCase();
    if (name && /^(?:Get-Content|gc)\s[^|;]*$/i.test(whole.slice(lead + kept.length))) texts.add(name);
    const mine = [];
    try {
      const parser = reader(whole, lead + kept.length, texts, mine), isText = parser.value(), end = parser.end();
      const rest = whole.slice(end);
      if (rest.trim() && !/^\|(?!\|)/.test(rest)) continue;
      const value = whole.slice(lead + kept.length, end).trim();
      if (name) { if (isText && !rest.trim()) texts.add(name); else texts.delete(name); }
      // A plain text, a number or a name is read as it stands.
      if (/^(?:"[^"]*"|'[^']*'|[\d.]+|\$[\p{L}\p{N}_:]+(?:\.[\p{L}\p{N}_]+)*)$/u.test(value) || mine.some((one) => HARMFUL.test(one))) continue;
      said.push(...mine);
      out += `${text.slice(last, from)}${whole.slice(0, lead)}${/^\$[\p{L}\p{N}_]+\s*=\s*/u.exec(kept)?.[0] ?? ''}${VALUE}${rest ? ` ${rest}` : ''}`;
      last = to;
    } catch (error) {
      if (!(error instanceof Unread)) throw error;
      if (name) texts.delete(name);
    }
  }
  if (!last) return text;
  out += text.slice(last);
  const paths = [...new Set(said)].filter((one) => /[\\/~]|\.\w{1,5}["']$/.test(one) && /^["'][\p{L}\p{N} $_.\\/:~-]+["']$/u.test(one));
  return [out, ...paths.map((one) => `Get-Content ${one}`)].join('; ');
}
