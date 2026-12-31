// A PowerShell line said in plainer words: `$py = "python"; & $py a.py` runs `python a.py`, and `[IO.File]::ReadAllText("a")`
// only works out a value. The delete guard asks about both, as it follows neither names nor calls. Here such a line is
// put in words the guard reads, where every statement on it is one of the few kinds below, read to its end. One word that
// is on no list leaves the whole line as it is. Nothing is allowed here: what is told goes through every check of the hook.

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
const OPERATORS = /-(?:[ci]?(?:eq|ne|gt|lt|ge|le|like|notlike|match|notmatch|contains|notcontains|in|notin|replace|split|join)|f|and|or|xor|is|isnot|band|bor|bxor|shl|shr)(?![\w-])/iy;
// The cmdlets that read, sort and show, by their full names, and the options they may be given, written out. An alias may be
// anybody's, and a shortened option may be one that puts a value into a name (`-OutV`).
const READS = words(`get-content get-childitem get-item get-date get-location get-filehash import-csv convertfrom-json convertfrom-csv select-string
  measure-object select-object sort-object group-object compare-object out-string format-table format-list write-host write-output test-path join-path split-path resolve-path`);
const OPTIONS = words(`path literalpath raw encoding totalcount tail first last skip filter include exclude recurse file directory depth name format algorithm delimiter header
  line word character sum average maximum minimum property expandproperty unique descending pattern allmatches simplematch casesensitive context quiet childpath parent leaf
  autosize wrap nonewline separator foregroundcolor asutc force referenceobject differenceobject noelement date`);
const OPENS = words('get-content get-childitem get-item get-filehash import-csv select-string test-path resolve-path');
// The types and cmdlets among them that look at a file: they are told which, in so many words.
const LOOKS = words('io.file io.directory io.compression.zipfile');
const AUTOMATIC = words('_ psitem args input matches home error this host profile pid foreach switch myinvocation psscriptroot pscommandpath shellid executioncontext psversiontable ofs');
const GIVEN = words('true false null pwd lastexitcode');
const VALUE = '(Get-Date).Year';

// ---- Reading a statement ----
class Unread extends Error {}
const stop = () => { throw new Unread(); };
// A file of this machine as it is written: one of them, no name in it but the folder the line runs in, no other machine and
// no drive but one of files.
const plainPath = (text) => !/^["']?[\\/]{2}|[,?]|[^"']{2}:|:.*:/.test(text) && !/[$\x60]/.test(text.replace(/^"\$PWD(?=[\\/])/i, '"'));

// `names`: what the line has given a value so far, `{ text, path }`. `said`: the files it names, for the guard to see.
function reader(src, start, names, said) {
  let at = start;
  const space = () => { while (/[ \t]/.test(src[at] ?? '')) at += 1; };
  const take = (re) => { re.lastIndex = at; const found = re.exec(src); if (found) at = re.lastIndex; return found; };
  const need = (ch) => { space(); if (src[at] !== ch) stop(); at += 1; };
  const known = (name) => { const one = names.get(name); if (!one && !GIVEN.has(name)) stop(); return one ?? {}; };
  const quoted = () => {
    const from = at, mark = src[at];
    at += 1;
    for (;;) {
      const ch = src[at];
      if (ch === undefined || ch === '\n' || ch === '\r') stop();
      if (ch === mark) { if (src[at + 1] === mark) stop(); at += 1; break; }
      if (mark === '"' && ch === '\x60') { if (!/[nrt0"$\x60]/.test(src[at + 1] ?? '')) stop(); at += 2; continue; }
      if (mark === '"' && ch === '$') {
        if (src[at + 1] === '(') { at += 2; body(); need(')'); continue; }
        const name = take(/\$(env:[A-Za-z_]\w*|[\p{L}_][\p{L}\p{N}_]*)/uy);
        if (name && !/^env:/i.test(name[1])) known(name[1].toLowerCase());
        if (name) continue;
      }
      at += 1;
    }
    return src.slice(from, at);
  };
  // Cmdlets that read, one after the other: `Get-Content a.txt | Measure-Object -Line`. Says whether a text comes of it.
  // `fed`: what comes in is a value worked out, which is no path a cmdlet may open.
  const pipeline = (depth, fed = false) => {
    let text = false;
    for (;;) {
      space();
      const name = take(/[A-Za-z]+-[A-Za-z]+(?![\w-])/y)?.[0].toLowerCase();
      if (!READS.has(name ?? '') || (fed && OPENS.has(name))) stop();
      text = name === 'out-string';
      let raw = false;
      for (;;) {
        space();
        if (src[at] === undefined || /[)|]/.test(src[at])) break;
        const option = take(/-([A-Za-z]+)(?=[\s)|]|$)/y)?.[1].toLowerCase();
        if (option) { if (!OPTIONS.has(option)) stop(); raw ||= option === 'raw'; continue; }
        if (/["']/.test(src[at])) { const one = quoted(); if (!/^write-|^select-|^format-|^sort-|^group-/.test(name)) { if (!plainPath(one)) stop(); said.push(one); } take(/[ \t]*,/y); continue; }
        if (/[$(\[]/.test(src[at])) {
          const from = at;
          value(depth + 1, true);
          // What a name holds may be shown, not opened: the name of a file is written out.
          if (!/^(?:write-|select-|format-|sort-|group-|measure-|out-)/.test(name) && !names.get(src.slice(from + 1, at).toLowerCase())?.path) stop();
          take(/[ \t]*,/y);
          continue;
        }
        const bare = take(/[\p{L}\p{N}_.\\/:*?,+=%-]+/uy);
        if (!bare || !plainPath(bare[0])) stop();
        if (!/^(?:write|select|format|sort|group|measure)-/.test(name)) said.push(`"${bare[0]}"`);
      }
      if (name === 'get-content') text = raw;
      if (src[at] !== '|') return text;
      at += 1;
    }
  };
  const body = (depth = 0) => { space(); return /[A-Za-z]/.test(src[at] ?? '') ? pipeline(depth) : value(depth + 1); };
  const args = (looks) => {
    need('('); space();
    if (src[at] === ')') { at += 1; return; }
    for (let first = true; ; first = false) {
      space();
      const from = at;
      value(1, false, true);
      if (looks && first) {
        const path = src.slice(from, at).trim(), held = names.get(path.slice(1).toLowerCase());
        if (!(/^(?:"[^"]*"|'[^']*')$/.test(path) && plainPath(path)) && !(path[0] === '$' && held?.path)) stop();
        said.push(held?.path ?? path);
      }
      space();
      if (src[at] === ',') { at += 1; continue; }
      need(')');
      return;
    }
  };
  // One value with what is asked of it. Says whether it is a text for certain.
  const one = (depth) => {
    if (depth > 12) stop();
    space();
    const ch = src[at];
    let text = false;
    if (ch === '"' || ch === "'") { quoted(); text = true; }
    else if (ch === '(') { at += 1; text = body(depth + 1); need(')'); }
    else if (ch === '@' && src[at + 1] === '(') { at += 2; space(); if (src[at] !== ')') body(depth + 1); need(')'); }
    else if (ch === '$') {
      const name = take(/\$(env:[A-Za-z_]\w*|[\p{L}_][\p{L}\p{N}_]*)(?!:)/uy);
      if (!name) stop();
      if (!/^env:/i.test(name[1])) text = Boolean(known(name[1].toLowerCase()).text);
    } else if (ch === '[') {
      const type = take(/\[([A-Za-z][\w.]*(?:\[\])?)\]/y)?.[1].toLowerCase().replace(/^system\./, '').replace(/^int32$/, 'int');
      if (!type) stop();
      if (src.startsWith('::', at)) {
        at += 2;
        const member = take(/[A-Za-z]\w*/y)?.[0].toLowerCase();
        if (!member || !Object.hasOwn(STATIC, type) || !STATIC[type].has(member)) stop();
        if (src[at] === '(') args(LOOKS.has(type)); else if (member === 'new') stop();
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
          args(false); text = TEXTS.has(member);
        } else { if (/^ps/.test(member)) stop(); text = false; }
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
    for (let first = true; ; first = false) {
      space();
      const op = take(OPERATORS) ?? take(/\.\.|[+*/%]|-(?=[\s\d$(])/y) ?? (inArgs ? null : take(/,/y));
      if (!op) return text;
      const right = one(depth + 1);
      text = (op[0] === '+' && text && right) || /^-(?:[ci]?replace|[ci]?join)$/i.test(op[0])
        // `-f` binds closer than `+`, `*` and `-ne`: behind one of them it makes a text of its own side only.
        || (first && /^-f$/i.test(op[0]));
    }
  };
  return { value, pipeline, end: () => { space(); return at; } };
}

// The statements of a line. null for a line with a here-string, a comment, a lone backtick or an open quote or bracket.
function statementsOf(line) {
  const out = [], stack = [];
  let from = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '\x60' || (ch === '@' && /["']/.test(line[i + 1] ?? '')) || (ch === '#' && (i === 0 || /[\s;({|&]/.test(line[i - 1])))) return null;
    if (ch === "'" || ch === '"') { i = closing(line, i); if (i === -1) return null; }
    else if (/[([]/.test(ch)) stack.push(ch);
    else if (/[)\]]/.test(ch)) { if (stack.pop() !== { ')': '(', ']': '[' }[ch]) return null; }
    else if (ch === ';' && !stack.length) { out.push(line.slice(from, i)); from = i + 1; }
  }
  if (stack.length) return null;
  return [...out, line.slice(from)].map((one) => one.trim()).filter(Boolean);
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


const INTERPRETER = String.raw`(?:[A-Za-z]:\\(?:[^"'$\x60;&|<>*?\r\n]*\\)?)?(?:python3?|py|node)(?:\.exe)?`;
const NAMED = new RegExp(String.raw`^\$([A-Za-z]\w*)\s*=\s*(?:"(${INTERPRETER})"|'(${INTERPRETER})'|\(\s*Get-Command\s+(python3?|py|node)(?:\.exe)?\s*\)\.(?:Source|Path))$`, 'i');
const WORD = String.raw`(?:"[^"$\x60\r\n]*"|'[^'\r\n]*'|[\p{L}\p{N}_.\\/:=+,-]+)`;
const TAIL = String.raw`((?:\s+${WORD})*(?:\s+2>&1)?(?:\s*\|\s*Select-Object\s+-(?:First|Last)\s+\d+)?)`;
const RUNS_NAME = new RegExp(String.raw`^&\s*\$([A-Za-z]\w*)${TAIL}$`, 'iu');
const RUNS_IN_FOLDER = new RegExp(String.raw`^&\s*"\$env:(LOCALAPPDATA|USERPROFILE)(\\(?:[^"'$\x60;&|<>*?\r\n]*\\)?(?:python3?|node)\.exe)"${TAIL}$`, 'iu');
const RUNS = new RegExp(String.raw`^(?:python3?|py|node)${TAIL}$`, 'iu');
const SETTING = /^(?:\$env:(?:PYTHONIOENCODING|PYTHONUTF8)\s*=\s*(?:"[\w:-]*"|'[\w:-]*')|\[(?:System\.)?Console\]::(?:Output|Input)Encoding\s*=\s*\[(?:System\.)?Text\.Encoding\]::UTF8)$/i;
const ENCODING = /^(?:\$OutputEncoding\s*=\s*)?\[(?:System\.)?Console\]::(?:Output|Input)Encoding\s*=\s*\[(?:System\.)?Text\.UTF8Encoding\]::new\((?:\$false|\$true)?\)$/i;

// The line in words the guard reads, or null where a statement of it is not known here, or where it goes on over a second
// line. `folders`: what `$env:NAME` holds for the folders of the user.
export function toldLine(line, { folders = {} } = {}) {
  const text = String(line ?? '');
  if (text.length > 8000 || /[\0-\x08\n-\x1f\x7f-\xa0\u1680\u2000-\u206F\u3000\uE000-\uF8FF\uFEFF]/.test(text)) return null;
  const statements = statementsOf(text);
  if (!statements?.length) return null;
  const names = new Map(), programs = new Map(), said = [], out = [];
  const give = (name, held) => { if (names.has(name) || programs.has(name) || AUTOMATIC.has(name) || GIVEN.has(name) || name === 'outputencoding') stop(); names.set(name, held); };
  const program = (name) => programs.get(name.toLowerCase()) ?? stop();
  const tell = (one) => {
    let found;
    if (SETTING.test(one)) return one;
    if (ENCODING.test(one)) return '';
    if ((found = NAMED.exec(one))) {
      const name = found[1].toLowerCase();
      give(name, {}); names.delete(name); programs.set(name, found[2] ?? found[3] ?? found[4]);
      return '';
    }
    if ((found = RUNS_NAME.exec(one))) return `& "${program(found[1])}"${found[2]}`;
    if ((found = RUNS_IN_FOLDER.exec(one))) return `& "${folders[found[1].toUpperCase()] ?? stop()}${found[2]}"${found[3]}`;
    if (RUNS.test(one)) return one;
    const [lead, name] = /^\$([\p{L}_][\p{L}\p{N}_]*)\s*=\s*/u.exec(one) ?? [''];
    const rest = one.slice(lead.length), parser = reader(rest, 0, names, said), mine = said.length;
    if (/^[A-Za-z]+-[A-Za-z]+(?![\w-])/.test(rest)) {
      const isText = parser.pipeline(0);
      if (parser.end() !== rest.length) stop();
      if (name) give(name.toLowerCase(), { text: isText });
      said.length = mine;
      return one;
    }
    const isText = parser.value();
    let end = parser.end();
    if (rest[end] === '|') { const more = reader(rest, end + 1, names, said); more.pipeline(0, true); end = more.end(); }
    if (end !== rest.length) stop();
    const whole = /^(?:"[^"$\x60]*"|'[^']*')$/.test(rest);
    if (name) give(name.toLowerCase(), { text: isText && !rest.includes('|'), path: whole && plainPath(rest) ? rest : undefined });
    // A plain text is read as it stands.
    return whole ? one : `${name ? `$${name} = ` : ''}${VALUE}`;
  };
  try {
    for (const one of statements) out.push(tell(one));
  } catch (error) {
    if (error instanceof Unread) return null;
    throw error;
  }
  const files = [...new Set(said)].map((one) => `Get-Content ${one}`);
  return [...out, ...files].filter(Boolean).join('; ') || VALUE;
}

// ---- Reading a script ----
// `Get-Content -Path "원본\a.csv" -TotalCount 5`: one file or folder below this one, and options with a plain word.
const LOOK = String.raw`(?:Get-Content|Get-ChildItem|Get-Item|Get-FileHash|Import-Csv|Test-Path)`;
const PLACE = String.raw`(?:\.[\\/])?(?:[\p{L}\p{N}_*][\p{L}\p{N}_.*-]*[\\/])*[\p{L}\p{N}_*][\p{L}\p{N}_.*-]*`;
const QUOTED_PLACE = PLACE.replaceAll('.*-]', '.* ()-]');
const HOW = String.raw`(?:[ \t]+-(?:Raw|Recurse|File|Directory|(?:TotalCount|Tail|First|Last|Depth)[ \t]+\d+|(?:Encoding|Algorithm)[ \t]+[A-Za-z\d]+))*`;
const SHOW = String.raw`(?:Measure-Object|Select-Object|Sort-Object|Group-Object|Format-Table|Format-List|Out-String)`
  + String.raw`(?:[ \t]+(?:-(?:Line|Word|Character|Sum|Average|Maximum|Minimum|Unique|Descending|AutoSize|NoElement|Property|First|Last|Skip)|[\p{L}\p{N}_]+))*`;
const LOOKING = new RegExp(String.raw`^(?:(?:${LOOK}${HOW}(?:[ \t]+-(?:Path|LiteralPath))?[ \t]+(?:${PLACE}|"${QUOTED_PLACE}"|'${QUOTED_PLACE}')${HOW}|Get-Date|Get-Location)(?:[ \t]*\|[ \t]*${SHOW})*`
  + String.raw`|Write-(?:Host|Output)[ \t]+(?:"[^"“”„$\x60]*"|'[^'‘’‚‛]*'))$`, 'iu');

// Whether every line of a PowerShell script is empty, a remark, or one cmdlet that looks at a file and shows it.
export function looksOnly(text) {
  return text.length < 100_000 && !/[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text)
    && text.split(/\r\n|\r|\n/).every((line) => /^[ \t]*(?:#(?!requires|>).*)?$/i.test(line) || LOOKING.test(line.replace(/^[ \t]+|[ \t]+$/g, '')));
}
