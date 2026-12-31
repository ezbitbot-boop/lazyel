// Whether a Python script can be shown, from its text alone, to read files of this machine, count and print, and to write
// at most one new file of data. Nothing here looks for harm. Every word the script says has to stand on one of the lists
// below, in the one place the list is for: a module only in front of one of its functions, a function only where it is
// called, a path only in a form whose value is known. What is not listed leaves the script to a person.

const words = (text) => new Set(text.trim().split(/\s+/));

// The modules, all of Python's own library, and the functions a script may call of each. None of them touches a file.
const CALLS = {
  base64: words('b64encode b64decode urlsafe_b64encode urlsafe_b64decode'),
  collections: words('Counter defaultdict OrderedDict deque'),
  csv: words('reader writer DictReader DictWriter'),
  datetime: words('datetime date time timedelta timezone'),
  decimal: words('Decimal'),
  hashlib: words('md5 sha1 sha256 sha512'),
  itertools: words('chain groupby islice combinations product count accumulate zip_longest'),
  json: words('load loads dump dumps'),
  math: words('ceil floor sqrt log log2 log10 isnan isinf isclose fsum'),
  os: words(''),
  'os.path': words('basename dirname splitext'),
  pathlib: words('Path'),
  re: words('compile match search findall finditer sub split escape fullmatch'),
  statistics: words('mean median mode stdev pstdev'),
  string: words(''),
  struct: words('unpack unpack_from calcsize pack'),
  sys: words('exit'),
  textwrap: words('dedent shorten fill'),
  unicodedata: words('normalize category name'),
  zoneinfo: words('ZoneInfo'),
};
// What of them may be named without being called.
const NAMES = {
  csv: words('QUOTE_ALL QUOTE_MINIMAL QUOTE_NONE'), datetime: words('UTC'), json: words('JSONDecodeError'), math: words('pi inf nan'),
  re: words('IGNORECASE MULTILINE DOTALL UNICODE VERBOSE I M S U X'), string: words('digits ascii_letters ascii_lowercase ascii_uppercase punctuation'),
  sys: words('argv stdout stderr version'), os: words('linesep'),
};
// The functions that look at a file or a folder: what they are given has to be a path that is known.
const LOOKS = { os: words('walk listdir'), 'os.path': words('exists isfile isdir getsize getmtime join'), glob: words('glob') };
// The functions of a class of these modules (`datetime.strptime`).
const OF_CLASS = {
  'datetime.datetime': words('now utcnow today strptime fromtimestamp fromisoformat combine utcfromtimestamp'), 'datetime.date': words('today fromisoformat'), 'datetime.timezone': words('utc'),
};
// The built-in functions and types. Each may also be handed over (`map(int, xs)`, `key=len`).
const BUILTINS = words('print len range sum min max sorted enumerate zip abs round any all map filter isinstance reversed hex ord next iter divmod repr');
const TYPES = words('int float str bool list dict set tuple bytes bytearray frozenset');
const ERRORS = words('Exception ValueError KeyError IndexError TypeError OSError FileNotFoundError UnicodeDecodeError ZeroDivisionError StopIteration SystemExit');
const KEYWORDS = words('False None True and as assert break continue def del elif else except finally for from if import in is not or pass raise return try while with lambda');
// The members a value may be asked for: of a text, a list, a table of words, a date, a match, a sum of bytes, an open file.
const MEMBERS = words(`
  append extend insert index count sort reverse items keys values get setdefault update pop add discard union intersection difference
  most_common elements split rsplit splitlines strip lstrip rstrip join startswith endswith find rfind lower upper title capitalize casefold zfill ljust rjust
  center partition rpartition removeprefix removesuffix isdigit isalpha isalnum isnumeric isdecimal isspace encode decode format hex is_integer
  read readline readlines write writelines writerow writerows writeheader fieldnames line_num seek tell
  group groups groupdict start end span match search findall finditer fullmatch sub
  year month day hour minute second microsecond isoformat strftime date time timestamp total_seconds days seconds weekday isocalendar astimezone utcoffset
  digest hexdigest quantize name stem suffix parent parts st_size st_mtime reconfigure
`);
// The members that look at the file a path names.
const LOOKED = words('read_text read_bytes exists is_file is_dir stat');
const READ_MODE = /^(?:r|rb|rt|br)$/, WRITE_MODE = /^(?:w|x|wt|xt)$/;

// ---- Tokens ----
// `{ t: 'name' | 'text' | 'number' | 'op' | 'line', v }`. A formatted text is a 'text' without a settled value (`v: null`,
// `lead` its plain beginning), followed by what stands in its braces, in brackets of their own. null: not read as Python.
const ESCAPES = { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', a: '\x07', b: '\b', f: '\f', v: '\v' };
function unescape(body) {
  let bad = false;
  const out = body.replace(/\\(?:\n|([0-7]{1,3})|x([\da-fA-F]{2})|u([\da-fA-F]{4})|U([\da-fA-F]{8})|N\{[^}]*\}|([\s\S]))/g, (all, oct, x, u, U, one) => {
    if (all === '\\\n') return '';
    const code = oct ? parseInt(oct, 8) : x || u || U ? parseInt(x ?? u ?? U, 16) : null;
    if (code !== null) { if (code > 0x10ffff) { bad = true; return ''; } return String.fromCodePoint(code); }
    if (one === undefined) { bad = true; return ''; }
    return ESCAPES[one] ?? all;
  });
  return bad ? null : out;
}

function tokenize(source) {
  const out = [], stack = [];
  let at = 0;
  const push = (t, v, more) => { out.push({ t, v, ...more }); };
  // The body of a text from `at` to its closing quote; `formatted` puts what stands in braces into `fields`.
  const textBody = (quote, raw, formatted, fields) => {
    let body = '', lead = null;
    for (;;) {
      if (at >= source.length) return null;
      if (source.startsWith(quote, at)) { at += quote.length; return { body, lead: lead ?? body }; }
      const ch = source[at];
      if (ch === '\n' && quote.length === 1) return null;
      if (ch === '\\' && !(formatted && /[{}]/.test(source[at + 1] ?? ''))) {
        // `\N{DASH}` holds braces that are no field.
        const named = !raw && /^\\N\{[^}\n]*\}/.exec(source.slice(at, at + 100))?.[0];
        const piece = named || source.slice(at, at + 2);
        body += piece; at += piece.length;
        continue;
      }
      if (formatted && (ch === '{' || ch === '}')) {
        if (source[at + 1] === ch) { body += ch; at += 2; continue; }
        if (ch === '}') return null;
        lead ??= body; at += 1;
        if (!field(quote, raw, fields)) return null;
        continue;
      }
      body += ch; at += 1;
    }
  };
  // One `{…}` of a formatted text: an expression, then `!r`, `=` and a format that may hold fields itself.
  const field = (quote, raw, fields) => {
    const from = out.length;
    push('op', '(');
    const depth = stack.length;
    stack.push('{');
    while (stack.length > depth) {
      if (at >= source.length) return false;
      if (stack.length === depth + 1) {
        const ch = source[at];
        if (ch === '!' && source[at + 1] !== '=') { if (!/^![rsa][:}]/.test(source.slice(at, at + 3))) return false; at += 2; continue; }
        if (ch === ':' ) {
          at += 1;
          for (;;) {
            const c = source[at];
            if (c === undefined || c === '\n' || source.startsWith(quote, at)) return false;
            if (c === '}') break;
            at += 1;
            if (c === '{' && !field(quote, raw, fields)) return false;
          }
          stack.pop(); at += 1;
          break;
        }
        if (ch === '}') { stack.pop(); at += 1; break; }
      }
      if (!step(true)) return false;
    }
    push('op', ')');
    fields.push(...out.splice(from));
    return true;
  };
  const step = (inField = false) => {
    const rest = source.slice(at, at + 200), ch = source[at];
    if (ch === '\n') { if (!stack.length) push('line', ''); else if (inField && !stack.includes('(') && !stack.includes('[')) { at += 1; return true; } at += 1; return true; }
    if (/[ \t\f]/.test(ch)) { at += 1; return true; }
    if (ch === '#') { const end = source.indexOf('\n', at); at = end === -1 ? source.length : end; return true; }
    if (ch === '\\') { if (source[at + 1] !== '\n') return false; at += 2; return true; }
    const opening = /^([rbuf]{0,2})("""|'''|"|')/i.exec(rest);
    if (opening) {
      const prefix = opening[1].toLowerCase(), raw = prefix.includes('r'), formatted = prefix.includes('f'), fields = [];
      if (!/^(?:|r|b|u|f|rb|br|rf|fr)$/.test(prefix)) return false;
      at += opening[0].length;
      const got = textBody(opening[2], raw, formatted, fields);
      if (!got) return false;
      const value = raw ? got.body : unescape(got.body), lead = raw ? got.lead : unescape(got.lead);
      if (value === null || lead === null) return false;
      push('text', fields.length ? null : value, { lead });
      out.push(...fields);
      return true;
    }
    const name = /^[\p{L}\p{Nl}_][\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}]*/u.exec(source.slice(at, at + 300))?.[0];
    if (name) {
      // `t"{…}"` runs what it holds as well, and no other word stands so close to a text.
      if (name.length > 250 || (/["']/.test(source[at + name.length] ?? '') && !KEYWORDS.has(name))) return false;
      // Python reads a name in its compatibility form: `ｏｓ` is `os`.
      push('name', name.normalize('NFKC')); at += name.length;
      return true;
    }
    const number = /^(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*)?\.?\d[\d_]*(?:[eE][+-]?\d+)?[jJ]?|\d[\d_]*\.?)/.exec(rest)?.[0];
    if (number) { push('number', number); at += number.length; return true; }
    const op = /^(?:\*\*=|\/\/=|>>=|<<=|\.\.\.|:=|->|==|!=|<=|>=|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|@=|\*\*|\/\/|>>|<<|[-+*/%@&|^~<>()[\]{},:.;=])/.exec(rest)?.[0];
    if (!op) return false;
    if (/^[([{]$/.test(op)) stack.push(op);
    else if (/^[)\]}]$/.test(op)) { if (stack.pop() !== { ')': '(', ']': '[', '}': '{' }[op]) return false; }
    push('op', op); at += op.length;
    return true;
  };
  while (at < source.length) if (!step()) return null;
  if (stack.length) return null;
  push('line', '');
  return out;
}

const is = (token, v) => token?.t === 'op' && token.v === v;
const named = (token, v) => token?.t === 'name' && (v === undefined || token.v === v);
const CLOSES = { '(': ')', '[': ']', '{': '}' };

// The new file the script writes, as it is spelled (`null` for none), or `null` for a script that is not shown to be
// harmless: `{ writes: 'out.csv' | null }`.
export function readsOnly(source) {
  // Marks other programs take for the end of a line, and a line that says how the bytes are to be read.
  const text = String(source ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (text.length > 100_000 || /[\0\f\v\r\x1a-\x1f\x7f-\x9f\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFFD\uE000-\uF8FF]/.test(text) || /coding[ \t]*[:=]/i.test(text.split('\n', 2).filter((line) => line.includes('#')).join('\n'))) return null;
  const tokens = tokenize(text);
  if (!tokens) return null;
  try {
    return new Script(tokens).read();
  } catch (error) {
    if (error instanceof Unshown) return null;
    throw error;
  }
}
class Unshown extends Error {}
const stop = () => { throw new Unshown(); };

class Script {
  constructor(tokens) {
    this.tokens = tokens;
    this.match = pairs(tokens);
    this.modules = new Map();
    this.taken = new Map();
    this.writes = null;
    this.functions = new Map();
  }

  read() {
    const from = this.imports();
    this.from = from;
    this.bind(from);
    for (let i = from; i < this.tokens.length; i += 1) i = this.word(i);
    return { writes: this.writes };
  }

  // The imports, all of them at the head of the script and each on a line of its own. Returns where the script goes on.
  imports() {
    const { tokens } = this;
    let i = 0;
    const eol = () => { if (tokens[i]?.t !== 'line') stop(); while (tokens[i]?.t === 'line') i += 1; };
    while (tokens[i]?.t === 'line') i += 1;
    if (tokens[i]?.t === 'text' && tokens[i].v !== null && tokens[i + 1]?.t === 'line') { i += 1; eol(); }
    for (;;) {
      const dotted = () => { let out = ''; for (;;) { if (!named(tokens[i])) stop(); out += tokens[i].v; i += 1; if (!is(tokens[i], '.')) return out; out += '.'; i += 1; } };
      const give = (map, name, value) => { if (this.modules.has(name) || this.taken.has(name) || BUILTINS.has(name) || TYPES.has(name) || name === 'open') stop(); map.set(name, value); };
      const alias = (name) => { if (!named(tokens[i], 'as')) return name; if (!named(tokens[i + 1])) stop(); i += 2; return tokens[i - 1].v; };
      if (named(tokens[i], 'import')) {
        do {
          i += 1;
          const module = dotted();
          if (!CALLS[module] && !LOOKS[module] || module === 'os.path') stop();
          give(this.modules, alias(module), module);
        } while (is(tokens[i], ','));
        eol();
      } else if (named(tokens[i], 'from')) {
        i += 1;
        const module = dotted();
        if (!named(tokens[i], 'import') || !(CALLS[module] || LOOKS[module])) stop();
        do {
          i += 1;
          if (!named(tokens[i])) stop();
          const what = tokens[i].v;
          i += 1;
          if (module === 'os' && what === 'path') give(this.modules, alias(what), 'os.path');
          else { if (!CALLS[module]?.has(what) && !LOOKS[module]?.has(what) && !NAMES[module]?.has(what)) stop(); give(this.taken, alias(what), `${module}.${what}`); }
        } while (is(tokens[i], ','));
        eol();
      } else return i;
    }
  }

  // Every name the script gives a value, with what it is given where that can be told. A name of a module, of a function
  // taken from one or of Python itself keeps its meaning: giving it another ends the reading.
  bind(from) {
    const { tokens, match } = this, bound = this.bound = new Map();
    const give = (name, value = null) => {
      if (this.modules.has(name) || this.taken.has(name) || BUILTINS.has(name) || TYPES.has(name) || ERRORS.has(name) || name === 'open' || /^__/.test(name)) stop();
      bound.set(name, bound.has(name) ? null : value ?? {});
    };
    const targets = (a, b, value) => {
      const list = [];
      for (let k = a; k < b; k += 1) {
        // `total[name] = …`: what stands in the brackets is looked up, not given a value.
        if (k > a && match.get(k) > k && !is(tokens[k], '{') && (match.has(k - 1) && match.get(k - 1) < k - 1 || (named(tokens[k - 1]) && !KEYWORDS.has(tokens[k - 1].v)))) { k = match.get(k); continue; }
        if (named(tokens[k]) && !is(tokens[k - 1], '.') && !KEYWORDS.has(tokens[k].v)) list.push(k);
      }
      for (const k of list) give(tokens[k].v, value && { ...value, place: list.indexOf(k), of: list.length });
    };
    let line = from;
    for (let i = from; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (token.t === 'line' || is(token, ';')) { if (!this.inside(i)) line = i + 1; continue; }
      if (named(token, 'def')) {
        const name = tokens[i + 1], open = i + 2;
        if (!named(name) || !is(tokens[open], '(')) stop();
        const params = [];
        for (const [a, b] of this.pieces(open)) {
          if (!named(tokens[a])) stop();
          const at = [...Array(b - a).keys()].map((k) => a + k).find((k) => is(tokens[k], '='));
          params.push({ name: tokens[a].v, value: at === undefined ? null : [at + 1, b] });
        }
        give(name.v, { def: params });
        params.forEach((param, place) => give(param.name, { param: name.v, place, value: param.value }));
        this.functions.set(name.v, i + 1);
      } else if (named(token, 'lambda')) {
        let k = i + 1;
        for (; !is(tokens[k], ':'); k += 1) { if (!named(tokens[k]) && !is(tokens[k], ',')) stop(); if (named(tokens[k])) give(tokens[k].v); }
      } else if (named(token, 'for')) {
        let k = i + 1;
        while (tokens[k] && !named(tokens[k], 'in')) k += 1;
        targets(i + 1, k, { loop: this.stretch(k + 1, this.inside(i) ? /^(?:for|if)$/ : null) });
      } else if (named(token, 'as')) {
        const open = i + 1;
        if (named(tokens[open])) give(tokens[open].v); else if (match.has(open)) targets(open, match.get(open)); else stop();
      } else if (is(token, ':=')) stop();
      else if (named(token, 'del')) stop();
      else if (is(token, '=') && !this.inside(i)) {
        const rest = this.stretch(i + 1, null, false), alone = i === line + 1 && !tokens.slice(rest[0], rest[1]).some((one, k) => is(one, '=') && !this.inside(rest[0] + k));
        // `x[i] = …`, `x.y = …` give no name a value.
        if (alone && named(tokens[line])) give(tokens[line].v, { value: rest });
        else targets(line, i);
        line = i + 1;
      } else if (token.t === 'op' && /^(?:[-+*/%&|^@]|\/\/|\*\*|>>|<<)=$/.test(token.v)) targets(line, i);
      else if (is(token, ':') && !this.inside(i) && named(tokens[line]) && /^(?:if|elif|else|for|while|try|except|finally|with|def)$/.test(tokens[line].v)) line = i + 1;
    }
  }

  // Whether a bracket is open at `i`. Between brackets no line ends.
  inside(i) {
    for (let k = i - 1; k >= 0 && this.tokens[k].t !== 'line'; k -= 1) {
      const other = this.match.get(k);
      if (other > i) return true;
      if (other < k) k = other;
    }
    return false;
  }

  // From `a` to the end of what stands there: of the statement, of the head of a block (`colon`), or, in brackets, up to a
  // word that begins the next part. All of it counts: `"a.csv" if x else y` is not `"a.csv"`.
  stretch(a, ends, colon = true) {
    let k = a;
    for (; k < this.tokens.length; k += 1) {
      const token = this.tokens[k];
      if (this.match.get(k) > k) { k = this.match.get(k); continue; }
      if (this.match.has(k) || token.t === 'line' || is(token, ';') || (colon && is(token, ':')) || (ends && named(token) && ends.test(token.v))) break;
    }
    return [a, k];
  }

  // What stands between the commas of the bracket at `open`.
  pieces(open) {
    const { tokens, match } = this, close = match.get(open), out = [];
    for (let a = open + 1; a < close;) {
      let b = a;
      while (b < close && !is(tokens[b], ',')) b = match.get(b) > b ? match.get(b) + 1 : b + 1;
      if (b > a) out.push([a, b]);
      a = b + 1;
    }
    return out;
  }
  // The words of a call. One that spreads a list into them is not read.
  args(open) {
    return this.pieces(open).map(([a, b]) => {
      if (is(this.tokens[a], '*') || is(this.tokens[a], '**')) stop();
      const keyed = named(this.tokens[a]) && is(this.tokens[a + 1], '=');
      return { from: keyed ? a + 2 : a, to: b, name: keyed ? this.tokens[a].v : null };
    });
  }
  text({ from, to } = {}) { return to - from === 1 && this.tokens[from].t === 'text' ? this.tokens[from].v : null; }

  // The function or value of a module that is named at `i`: `{ whole, end }`, `end` behind its last word.
  asked(i) {
    const { tokens } = this;
    if (!named(tokens[i]) || is(tokens[i - 1], '.')) return null;
    if (this.taken.has(tokens[i].v)) return { whole: this.taken.get(tokens[i].v), end: i + 1 };
    let module = this.modules.get(tokens[i].v);
    if (!module) return null;
    for (let k = i + 1; ; k += 2) {
      if (!is(tokens[k], '.') || !named(tokens[k + 1])) stop();
      if (module === 'os' && tokens[k + 1].v === 'path') { module = 'os.path'; continue; }
      return { whole: `${module}.${tokens[k + 1].v}`, end: k + 2 };
    }
  }

  // Judges the word at `i` and returns the last place it looked at.
  word(i) {
    const { tokens } = this, token = tokens[i], after = tokens[i + 1];
    if (is(token, '@')) stop();
    if (token.t !== 'name') return i;
    const name = token.v;
    if (is(tokens[i - 1], '.')) { this.member(i); return i; }
    if (name === 'import' || name === 'from') stop();
    if (KEYWORDS.has(name)) return i;
    if (is(after, '=') && this.inside(i)) { this.option(i); return i; }
    const found = this.asked(i);
    if (found) return this.ask(found);
    if (name === 'open') { if (!is(after, '(')) stop(); this.open(i + 1); return i + 1; }
    if (TYPES.has(name) || ERRORS.has(name) || BUILTINS.has(name)) { if (is(after, '.')) stop(); return i; }
    if (name === '__name__') return i;
    if (!this.bound.has(name)) stop();
    return i;
  }

  // The named words of a call that could do more than their function: a function to take a file open with, and the like.
  option(i) {
    if (!/^(?:encoding|errors|newline|mode|file|key|reverse|default|end|sep|flush|start|indent|ensure_ascii|sort_keys|separators|delimiter|quotechar|quoting|fieldnames|lineterminator|extrasaction|restkey|restval|maxsplit|strict|tz|tzinfo|hours|minutes|days|seconds|weeks|microseconds|milliseconds|flags|count|maxlen|width|placeholder|ndigits|timespec)$/.test(this.tokens[i].v)
      && !this.isParam(i)) stop();
    if (this.tokens[i].v === 'mode' && !this.opened?.has(i)) stop();
  }
  // `load(path="a.csv")`: a word of one of the script's own functions.
  isParam(i) {
    let k = i - 1;
    while (k >= 0 && !(this.match.get(k) > i)) k -= 1;
    return is(this.tokens[k], '(') && Boolean(this.bound.get(this.tokens[k - 1]?.v)?.def) && !is(this.tokens[k - 2], '.')
      || is(this.tokens[k], '(') && named(this.tokens[k - 2], 'def');
  }

  ask({ whole, end }) {
    const { tokens } = this, at = whole.lastIndexOf('.'), module = whole.slice(0, at), what = whole.slice(at + 1), called = is(tokens[end], '(');
    // The words of the command line are looked up one at a time: a list of them could be added to.
    if (whole === 'sys.argv' && !(is(tokens[end], '[') && this.match.get(end) === end + 2 && tokens[end + 1].t === 'number') && !(named(tokens[end - 5], 'len') && is(tokens[end], ')'))) stop();
    if (NAMES[module]?.has(what)) return end - 1;
    if (LOOKS[module]?.has(what)) {
      if (!called || (whole === 'os.path.join' ? false : !this.known(this.args(end)[0]))) stop();
      return end - 1;
    }
    if (OF_CLASS[whole] && is(tokens[end], '.')) {
      if (!OF_CLASS[whole].has(tokens[end + 1]?.v)) stop();
      return end + 1;
    }
    if (whole === 'pathlib.Path') { if (!called || !this.known({ from: end - (this.taken.get(tokens[end - 1].v) ? 1 : 3), to: this.match.get(end) + 1 })) stop(); return end - 1; }
    if (!CALLS[module]?.has(what)) stop();
    // `defaultdict(list)` aside, a function is named where it is called and nowhere else.
    if (!called) stop();
    return end - 1;
  }

  member(i) {
    const { tokens } = this, name = tokens[i].v, called = is(tokens[i + 1], '(');
    if (name === 'replace') {
      // Of a text it takes two words, of a date named ones. Of a path it takes one, and moves the file.
      const args = called ? this.args(i + 1) : [];
      if (!(args.length === 2 && args.every((arg) => !arg.name)) && !(args.length && args.every((arg) => /^(?:year|month|day|hour|minute|second|microsecond|tzinfo)$/.test(arg.name ?? '')))) stop();
    } else if (LOOKED.has(name)) {
      if (!called || !this.known(this.owner(i - 1))) stop();
    } else if (name === 'glob' || name === 'rglob' || name === 'iterdir') {
      if (!called || !this.known(this.owner(i - 1))) stop();
    } else if (name === 'open') {
      if (!called) stop();
      const owner = this.owner(i - 1), args = this.args(i + 1);
      this.mode(args, 0, owner);
    } else if (name === 'write_text') {
      const args = called ? this.args(i + 1) : [];
      if (!args.length) stop();
      this.write(this.owner(i - 1));
    } else if (!MEMBERS.has(name)) stop();
  }

  open(open) {
    const args = this.args(open);
    if (!args.length || args[0].name || args.some((arg) => arg.name && !/^(?:mode|encoding|errors|newline)$/.test(arg.name))) stop();
    this.mode(args, 1, args[0]);
  }
  mode(args, place, path) {
    const plain = args.filter((arg) => !arg.name), option = args.find((arg) => arg.name === 'mode');
    if (option) (this.opened ??= new Set()).add(option.from - 2);
    const given = plain[place] ?? option, mode = given ? this.text(given) : 'r';
    if (mode === null || (plain[place] && option)) stop();
    if (READ_MODE.test(mode)) { if (!this.known(path)) stop(); } else if (WRITE_MODE.test(mode)) this.write(path); else stop();
  }
  // One file, whose name stands written out.
  write(path) {
    const spelled = this.spelled(path);
    if (spelled === null || (this.writes !== null && this.writes !== spelled)) stop();
    this.writes = spelled;
  }

  // The path a member is asked of: `Path("a.md").write_text(…)`, `p.read_text()`.
  owner(dot) {
    const { tokens, match } = this;
    let from = dot;
    for (;;) {
      if (match.get(from - 1) < from - 1) from = match.get(from - 1);
      else if (named(tokens[from - 1]) || tokens[from - 1]?.t === 'text') from -= 1;
      else stop();
      const before = tokens[from - 1];
      if (is(before, '.')) from -= 1;
      else if (!(is(tokens[from], '(') && named(before) && !KEYWORDS.has(before.v))) return { from, to: dot };
    }
  }

  // The text a path is written out as: a text, `Path` of one, or a name that is given one and nothing else.
  spelled(piece, depth = 0) {
    if (!piece || depth > 6) return null;
    const { from, to } = piece, { tokens } = this;
    if (to - from === 1) {
      const token = tokens[from];
      if (token.t === 'text') return token.v !== null && local(token.v) ? token.v : null;
      const { value } = this.bound.get(token.v) ?? {};
      return named(token) && value && !this.bound.get(token.v).param ? this.spelled({ from: value[0], to: value[1] }, depth + 1) : null;
    }
    const call = this.asked(from);
    if (call?.whole !== 'pathlib.Path' || !is(tokens[call.end], '(') || this.match.get(call.end) !== to - 1) return null;
    const args = this.args(call.end);
    return args.length === 1 && !args[0].name ? this.spelled(args[0], depth + 1) : null;
  }

  // Whether a path is one this machine holds under a name nobody made up on the way: written out, given on the command
  // line, or found in a folder that is. A path put together of other texts could name another machine, and reading that
  // sends it the name.
  known(piece, depth = 0) {
    if (!piece || depth > 10) return false;
    if (this.spelled(piece) !== null) return true;
    const { tokens, match } = this, { from, to } = piece, token = tokens[from];
    const slash = (() => { for (let k = to - 1; k > from; k -= 1) { if (match.get(k) < k) { k = match.get(k); continue; } if (is(tokens[k], '/')) return k; } return -1; })();
    if (slash > from) return this.known({ from, to: slash }, depth + 1) && this.known({ from: slash + 1, to }, depth + 1);
    if (is(token, '(') && match.get(from) === to - 1) return this.known({ from: from + 1, to: to - 1 }, depth + 1);
    if (to - from === 1 && named(token)) {
      const given = this.bound.get(token.v);
      if (given?.param) return this.handed(given, depth);
      if (given?.value) return this.known({ from: given.value[0], to: given.value[1] }, depth + 1);
      return Boolean(given?.loop) && this.found(given, depth);
    }
    const call = this.asked(from);
    if (!call) return is(tokens[to - 2], '.') && named(tokens[to - 1], 'parent') && this.known({ from, to: to - 2 }, depth + 1);
    if (call.whole === 'sys.argv') return is(tokens[call.end], '[') && match.get(call.end) === to - 1 && to - call.end === 3 && /^[1-9]$/.test(tokens[call.end + 1].v);
    if (!is(tokens[call.end], '(') || match.get(call.end) !== to - 1) return false;
    const args = this.args(call.end);
    return ['pathlib.Path', 'os.path.join'].includes(call.whole) && args.length > 0 && args.every((arg) => !arg.name && this.known(arg, depth + 1));
  }
  // A word of a function: every call of it hands over a known path, or it stands on one by itself.
  handed({ param, place, value }, depth) {
    const { tokens } = this, name = [...this.bound].find(([, one]) => one?.param === param && one.place === place)[0];
    let calls = 0;
    for (let i = this.from; i < tokens.length; i += 1) {
      if (!named(tokens[i], param) || i === this.functions.get(param) || is(tokens[i - 1], '.')) continue;
      if (!is(tokens[i + 1], '(')) return false;
      const args = this.args(i + 1), arg = args.filter((one) => !one.name)[place] ?? args.find((one) => one.name === name) ?? (value && { from: value[0], to: value[1] });
      if (!arg || !this.known(arg, depth + 1)) return false;
      calls += 1;
    }
    return calls > 0;
  }
  // A name of a loop: over a folder that is known, or over paths written out.
  found({ loop: [from, to], place, of }, depth) {
    const { tokens, match } = this;
    if (is(tokens[from], '[') && match.get(from) === to - 1) return of === 1 && this.pieces(from).every(([a, b]) => this.known({ from: a, to: b }, depth + 1));
    if (named(tokens[from]) && /^(?:sorted|list)$/.test(tokens[from].v) && is(tokens[from + 1], '(') && match.get(from + 1) === to - 1) {
      const [first] = this.args(from + 1);
      return Boolean(first) && !first.name && this.found({ loop: [first.from, first.to], place, of }, depth + 1);
    }
    // `for root, dirs, files in os.walk("자료"): for n in files`
    if (to - from === 1 && named(tokens[from])) {
      const list = this.bound.get(tokens[from].v);
      // Named once where it is made and once here: nothing was put into it on the way.
      if (tokens.filter((one, k) => named(one, tokens[from].v) && !is(tokens[k - 1], '.')).length !== 2) return false;
      if (list?.value) return this.found({ loop: list.value, place, of }, depth + 1);
      return of === 1 && Boolean(list?.loop) && list.of === 3 && list.place > 0 && this.walks(list, depth);
    }
    const call = this.asked(from);
    if (call && is(tokens[call.end], '(') && match.get(call.end) === to - 1) {
      const [first] = this.args(call.end);
      if (!first || first.name || !this.known(first, depth + 1)) return false;
      return (['os.listdir', 'glob.glob'].includes(call.whole) && of === 1) || (call.whole === 'os.walk' && of === 3 && place === 0);
    }
    const open = match.get(to - 1);
    return of === 1 && open > from && named(tokens[open - 1]) && /^(?:glob|rglob|iterdir)$/.test(tokens[open - 1].v) && is(tokens[open - 2], '.') && this.known({ from, to: open - 2 }, depth + 1);
  }
  walks({ loop: [from, to] }, depth) {
    const call = this.asked(from);
    if (call?.whole !== 'os.walk' || !is(this.tokens[call.end], '(') || this.match.get(call.end) !== to - 1) return false;
    return this.known(this.args(call.end)[0], depth + 1);
  }
}
// A path on this machine, as it is written: `//host/share` and `\\\\host\\share` are on another.
const local = (path) => path.length > 0 && path.length < 250 && !/^[\\/]{2}|[\0-\x1f<>"|]|^\w{2,}:/.test(path);

function pairs(tokens) {
  const match = new Map(), stack = [];
  tokens.forEach((token, i) => {
    if (token.t !== 'op') return;
    if (CLOSES[token.v]) stack.push(i);
    else if (/^[)\]}]$/.test(token.v)) { const open = stack.pop(); match.set(open, i); match.set(i, open); }
  });
  return match;
}
