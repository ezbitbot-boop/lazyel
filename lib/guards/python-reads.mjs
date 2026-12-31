// Whether a Python script can be shown, from its text alone, to read, count and print and to write only the files it
// names. Nothing here looks for harm: a script passes when every module, every name and every member it speaks of is one
// known to do none, so what is not on a list below leaves the script to a person. `null` says no more than that.

const words = (text) => new Set(text.trim().split(/\s+/));

// What of each module may be named. A module holds the modules it imports (`pathlib.os`), so nothing else of it may.
const MODULES = {
  argparse: words('ArgumentParser Namespace RawDescriptionHelpFormatter ArgumentTypeError BooleanOptionalAction'),
  base64: words('b64encode b64decode urlsafe_b64encode urlsafe_b64decode b32encode b32decode b16encode b16decode'),
  binascii: words('hexlify unhexlify crc32 Error'),
  bisect: words('bisect bisect_left bisect_right insort insort_left insort_right'),
  collections: words('Counter defaultdict OrderedDict namedtuple deque ChainMap'),
  copy: words('copy deepcopy'),
  csv: words('reader writer DictReader DictWriter Error QUOTE_ALL QUOTE_MINIMAL QUOTE_NONE QUOTE_NONNUMERIC field_size_limit'),
  dataclasses: words('dataclass field asdict astuple'),
  datetime: words('datetime date time timedelta timezone UTC'),
  decimal: words('Decimal ROUND_HALF_UP ROUND_DOWN ROUND_UP ROUND_HALF_EVEN InvalidOperation'),
  difflib: words('unified_diff ndiff SequenceMatcher get_close_matches'),
  docx: words('Document shared enum'),
  'docx.enum': words('text table'),
  'docx.enum.table': words('WD_TABLE_ALIGNMENT WD_ALIGN_VERTICAL'),
  'docx.enum.text': words('WD_ALIGN_PARAGRAPH WD_BREAK WD_LINE_SPACING'),
  'docx.shared': words('Pt Cm Inches Mm RGBColor'),
  enum: words('Enum IntEnum auto'),
  fnmatch: words('fnmatch fnmatchcase filter'),
  fractions: words('Fraction'),
  functools: words('lru_cache cache reduce cmp_to_key'),
  glob: words('glob iglob'),
  hashlib: words('md5 sha1 sha224 sha256 sha384 sha512 sha3_256 sha3_512 blake2b blake2s new file_digest'),
  heapq: words('heappush heappop heapify nlargest nsmallest merge'),
  html: words('escape unescape'),
  io: words('StringIO BytesIO'),
  itertools: words('chain groupby islice combinations permutations product count cycle repeat accumulate zip_longest takewhile dropwhile starmap tee pairwise'),
  json: words('load loads dump dumps JSONDecodeError'),
  math: words('ceil floor sqrt log log2 log10 exp pow pi e inf nan isnan isinf isclose fabs fmod gcd sin cos tan atan atan2 radians degrees hypot trunc comb fsum prod'),
  openpyxl: words('load_workbook Workbook styles utils'),
  'openpyxl.styles': words('Font PatternFill Alignment Border Side'),
  'openpyxl.utils': words('get_column_letter column_index_from_string'),
  operator: words('itemgetter add sub mul truediv floordiv mod eq ne lt le gt ge'),
  os: words('path walk listdir scandir getcwd makedirs mkdir stat fspath sep linesep name'),
  'os.path': words('join exists isfile isdir islink basename dirname abspath splitext getsize getmtime getctime getatime normpath relpath realpath split commonpath expanduser sep'),
  pandas: words('DataFrame Series read_csv read_excel to_datetime to_numeric to_timedelta concat merge isna notna isnull notnull set_option Timestamp Timedelta NaT NA cut crosstab date_range'),
  pathlib: words('Path PurePath PurePosixPath PureWindowsPath'),
  pprint: words('pprint pformat'),
  random: words('random randint randrange choice choices shuffle sample seed uniform'),
  re: words('compile match search findall finditer sub subn split escape fullmatch error I IGNORECASE M MULTILINE S DOTALL U UNICODE X VERBOSE A ASCII'),
  sqlite3: words('connect Row Error OperationalError DatabaseError'),
  statistics: words('mean median mode stdev pstdev variance quantiles fmean multimode'),
  string: words('ascii_letters ascii_lowercase ascii_uppercase digits hexdigits punctuation printable whitespace'),
  struct: words('pack unpack unpack_from iter_unpack calcsize error'),
  sys: words('argv stdout stderr stdin exit version version_info maxsize byteorder getsizeof getdefaultencoding platform executable'),
  textwrap: words('dedent indent wrap fill shorten'),
  time: words('time sleep perf_counter monotonic process_time strftime strptime localtime gmtime mktime time_ns perf_counter_ns'),
  traceback: words('print_exc format_exc'),
  typing: words('Any Optional Union List Dict Tuple Set Iterable Iterator Callable Sequence Mapping NamedTuple Literal Generator TypedDict'),
  unicodedata: words('normalize category name east_asian_width combining numeric'),
  uuid: words('UUID uuid3 uuid4 uuid5 NAMESPACE_DNS NAMESPACE_URL'),
  warnings: words('filterwarnings simplefilter'),
  zipfile: words('ZipFile is_zipfile BadZipFile'),
  zlib: words('decompress compress crc32 adler32 decompressobj MAX_WBITS error'),
  zoneinfo: words('ZoneInfo ZoneInfoNotFoundError'),
};
const FUTURE = '__future__';

// The members that only look, count, reshape or print, whatever object of the modules above they are asked of.
const MEMBERS = words(`
  append extend insert index count sort reverse copy items keys values get setdefault update pop popitem clear add discard remove union
  intersection difference symmetric_difference issubset issuperset most_common elements total appendleft popleft rotate
  split rsplit splitlines strip lstrip rstrip join startswith endswith find rfind rindex lower upper title capitalize casefold swapcase
  zfill ljust rjust center partition rpartition removeprefix removesuffix isdigit isalpha isalnum isnumeric isdecimal isspace isupper islower
  encode decode format format_map translate maketrans expandtabs hex fromhex to_bytes from_bytes bit_length is_integer
  read readline readlines write writelines flush close seek tell closed reconfigure buffer encoding isatty getvalue getbuffer read1 readinto
  writerow writerows writeheader fieldnames line_num
  group groups groupdict start end span string pattern match search findall finditer fullmatch sub lastindex
  year month day hour minute second microsecond tzinfo isoformat strftime strptime date time timestamp fromtimestamp utcfromtimestamp now utcnow
  today total_seconds days seconds microseconds weekday isoweekday isocalendar astimezone utcoffset tzname combine fromisoformat min max utc key
  digest hexdigest update name block_size digest_size eof unused_data
  stem suffix suffixes parts parent parents drive root anchor exists is_file is_dir is_symlink resolve absolute relative_to is_relative_to as_posix
  glob rglob iterdir joinpath with_suffix with_name with_stem stat st_size st_mtime st_ctime st_atime st_mode st_ino read_text read_bytes mkdir cwd home samefile path
  add_argument parse_args description
  namelist infolist getinfo filename file_size compress_size date_time CRC testzip is_dir
  cursor fetchall fetchone fetchmany description row_factory rowcount text_factory
  worksheets sheetnames active max_row max_column min_row min_column iter_rows iter_cols cell value rows columns coordinate row column column_letter
  title create_sheet column_dimensions row_dimensions width height font fill alignment border number_format merge_cells merged_cells ranges freeze_panes auto_filter ref dimensions
  comment text sheet_state bold italic size color rgb
  paragraphs tables runs style cells sections add_heading add_paragraph add_run add_table add_row add_page_break page_width page_height
  left_margin right_margin top_margin bottom_margin paragraph_format space_after space_before line_spacing styles underline autofit
  head tail shape dtypes dtype describe info groupby sum mean median std var size nunique unique value_counts loc iloc at iat astype fillna dropna drop
  drop_duplicates duplicated sort_values sort_index reset_index set_index merge isin isna isnull notna notnull str dt any all contains between
  to_dict to_list tolist iterrows itertuples cumsum cumcount diff shift round abs clip nlargest nsmallest idxmax idxmin first last nth ngroups empty T
  floor ceil normalize tz_localize tz_convert tz month_name day_name quarter sheet_names parse
  numerator denominator quantize as_tuple is_nan int bytes fields hex_digest left right center
  opcodes get_opcodes ratio quick_ratio cache_clear
  __name__ __doc__
`);
// The built-in names that reach what no list here can hold. `chr` can spell a path that no text of the script shows, and
// `case Path(unlink=f)` takes a member by a word no `.` stands before.
const BARRED = words('exec eval compile getattr setattr delattr globals locals vars breakpoint help dir memoryview chr case');
const DUNDERS = words('__name__ __file__ __doc__ __init__ __str__ __repr__ __len__ __iter__ __eq__ __lt__ __hash__ __post_init__');
const BASES = words('object Exception ValueError Enum IntEnum NamedTuple TypedDict');
const STATISTICS = words('sum mean count min max first last size nunique median std var');
const KEYWORDS = words('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield');
// Calls that write the file their first argument names.
const SAVES = new Set(['save', 'to_csv', 'to_excel', 'to_json', 'to_markdown', 'to_string', 'to_html']);
const PATH_WORDS = /^(?:path|path_or_buf|buf|excel_writer|filename|file|file_or_filename|target|fname)$/;
const OPENS_READ = /^(?:r[bt]?|[bt]r|rU)$/, OPENS_WRITE = /^(?:[wax][bt]?\+?|[bt][wax]|[wax]\+[bt]?|r[bt]?\+|r\+[bt]?)$/;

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

// ---- What the script speaks of ----
// `here`: the folder the script stands in, as text. Returns the paths it writes (`writes`), relative ones as they stand
// from the folder it runs in, and the modules it takes from beside it (`beside`), or null.
export function readsOnly(source, { here, beside: known = () => null } = {}) {
  let text = String(source ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (text.length > 200_000 || /[\0\f\uFFFD\uFEFF]/.test(text)) return null;
  // Another encoding makes other text of the same bytes.
  for (const line of text.split('\n', 2)) { const coding = /^[ \t]*#.*?coding[:=][ \t]*([-\w.]+)/.exec(line)?.[1]; if (coding && !/^utf-?8$/i.test(coding)) return null; }
  const tokens = tokenize(text);
  if (!tokens) return null;
  const match = pairs(tokens);

  // The names that stand for a module, and those taken out of one.
  const modules = new Map(), taken = new Map(), imported = new Set(), beside = new Set(), skip = new Set();
  const starts = (i) => i === 0 || tokens[i - 1].t === 'line' || is(tokens[i - 1], ';') || is(tokens[i - 1], ':');
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].t !== 'name' || is(tokens[i - 1], '.') || !['import', 'from'].includes(tokens[i].v)) continue;
    if (!starts(i)) { if (tokens[i].v === 'import') return null; continue; }
    let j = i + 1;
    const dotted = () => {
      const parts = [];
      while (named(tokens[j])) { parts.push(tokens[j].v); j += 1; if (!is(tokens[j], '.')) break; j += 1; }
      return parts.join('.');
    };
    const alias = () => { if (!named(tokens[j], 'as')) return null; j += 2; return named(tokens[j - 1]) ? tokens[j - 1].v : undefined; };
    if (tokens[i].v === 'import') {
      for (;;) {
        const module = dotted(), as = alias();
        if (!module || as === undefined) return null;
        const own = MODULES[module] ? null : known(module);
        if (!MODULES[module] && !own) return null;
        if (own) beside.add(module);
        imported.add(module.split('.')[0]);
        // `import os.path` gives `os`; its parts are looked up as they are named.
        for (let up = module; up.includes('.'); ) { up = up.slice(0, up.lastIndexOf('.')); if (!MODULES[up]) return null; }
        const name = as ?? module.split('.')[0];
        if (modules.has(name) && modules.get(name) !== (as ? module : name)) return null;
        modules.set(name, as ? module : name);
        if (!is(tokens[j], ',')) break;
        j += 1;
      }
    } else {
      const module = dotted();
      if (!module || !named(tokens[j], 'import')) return null;
      j += 1;
      const brackets = is(tokens[j], '(');
      if (brackets) j += 1;
      const own = MODULES[module] ? MODULES[module] : module === FUTURE ? words('annotations') : known(module);
      if (!own) return null;
      if (!MODULES[module] && module !== FUTURE) beside.add(module);
      imported.add(module.split('.')[0]);
      for (;;) {
        if (brackets && is(tokens[j], ')')) break;
        if (!named(tokens[j])) return null;
        const what = tokens[j].v;
        j += 1;
        const as = alias();
        if (as === undefined || !own.has(what)) return null;
        const name = as ?? what, whole = `${module}.${what}`;
        if (MODULES[whole]) modules.set(name, whole);
        else { if (taken.has(name) && taken.get(name) !== whole) return null; taken.set(name, whole); }
        if (!is(tokens[j], ',')) break;
        j += 1;
      }
      if (brackets) { if (!is(tokens[j], ')')) return null; j += 1; }
    }
    if (tokens[j] && tokens[j].t !== 'line' && !is(tokens[j], ';')) return null;
    for (let k = i; k < j; k += 1) skip.add(k);
    i = j - 1;
  }

  // The words of a call: `[{ from, to, name }]`, null for one that spreads a list or a dict into them.
  const argsAt = (open) => {
    const close = match.get(open), list = [];
    for (let i = open + 1; i < close;) {
      let end = i;
      while (end < close && !is(tokens[end], ',')) end = match.has(end) ? match.get(end) + 1 : end + 1;
      if (is(tokens[i], '*') || is(tokens[i], '**')) return null;
      const keyed = named(tokens[i]) && is(tokens[i + 1], '=');
      if (end > i) list.push({ from: keyed ? i + 2 : i, to: end, name: keyed ? tokens[i].v : null });
      i = end + 1;
    }
    return list;
  };
  const only = (arg, type = 'text') => (arg && arg.to - arg.from === 1 && tokens[arg.from].t === type ? tokens[arg.from].v : null);
  const given = (args, at, name) => args.filter((arg) => !arg.name)[at] ?? args.find((arg) => arg.name === name);

  const bound = bindings(tokens, match, skip);
  // The path a stretch of the script is known to hold: `{ path, kind }`. null where it is worked out in another way.
  const settled = (from, to, depth = 0) => {
    if (depth > 12 || from >= to) return null;
    const parts = [], signs = [];
    let i = from;
    for (;;) {
      const next = term(i, to, depth);
      if (!next) return null;
      parts.push(next.value); i = next.at;
      if (i >= to) break;
      if (!is(tokens[i], '/') && !is(tokens[i], '+')) return null;
      signs.push(tokens[i].v); i += 1;
    }
    return parts.reduce((left, right, k) => {
      if (k === 0) return right;
      if (!left || left.script || right.script) return null;
      if (signs[k - 1] === '+') return left.kind === 'text' && right.kind === 'text' ? { kind: 'text', path: left.path + right.path } : null;
      return left.kind === 'path' || right.kind === 'path' ? { kind: 'path', path: joined(left.path, right.path) } : null;
    }, null);
  };
  const isTaken = (i, whole) => {
    const [module, what] = [whole.slice(0, whole.lastIndexOf('.')), whole.slice(whole.lastIndexOf('.') + 1)];
    if (named(tokens[i]) && taken.get(tokens[i].v) === whole && !bound.has(tokens[i].v)) return i + 1;
    if (named(tokens[i]) && modules.get(tokens[i].v) === module && !bound.has(tokens[i].v) && is(tokens[i + 1], '.') && named(tokens[i + 2], what)) return i + 3;
    if (module === 'os.path' && modules.get(tokens[i]?.v) === 'os' && !bound.has(tokens[i].v) && is(tokens[i + 1], '.') && named(tokens[i + 2], 'path') && is(tokens[i + 3], '.') && named(tokens[i + 4], what)) return i + 5;
    return 0;
  };
  const term = (i, to, depth) => {
    let value = null, at = i;
    const token = tokens[i], call = (whole) => { const next = isTaken(i, whole); return next && next < to && is(tokens[next], '(') ? next : 0; };
    let open;
    if (token?.t === 'text') {
      let path = '';
      for (; at < to && tokens[at].t === 'text'; at += 1) { if (tokens[at].v === null) return null; path += tokens[at].v; }
      value = { kind: 'text', path };
    } else if (is(token, '(')) {
      value = settled(i + 1, match.get(i), depth + 1); at = match.get(i) + 1;
    } else if ((open = call('pathlib.Path')) || (open = call('os.path.join'))) {
      const args = argsAt(open), kind = isTaken(i, 'pathlib.Path') ? 'path' : 'text';
      if (!args?.length || args.some((arg) => arg.name)) return null;
      const list = args.map((arg) => settled(arg.from, arg.to, depth + 1));
      if (list.some((one) => !one)) return null;
      value = list.length === 1 ? { ...list[0], kind } : { kind, path: list.map((one) => one.path).reduce(joined) };
      if (list.length > 1 && list.some((one) => one.script)) return null; at = match.get(open) + 1;
    } else if ((open = call('os.path.abspath')) || (open = call('os.path.realpath'))) {
      const args = argsAt(open), one = args?.length === 1 && settled(args[0].from, args[0].to, depth + 1);
      if (!one) return null;
      value = one; at = match.get(open) + 1;
    } else if ((open = call('os.path.dirname'))) {
      const args = argsAt(open), one = args?.length === 1 && settled(args[0].from, args[0].to, depth + 1);
      if (!one?.script) return null;
      value = { kind: 'text', path: here }; at = match.get(open) + 1;
    } else if ((open = call('os.getcwd'))) {
      if (match.get(open) !== open + 1) return null;
      value = { kind: 'text', path: '.' }; at = open + 2;
    } else if (named(token, '__file__') && here && !bound.has('__file__')) {
      value = { kind: 'text', path: here, script: true }; at = i + 1;
    } else if (named(token) && bound.get(token.v)?.value) {
      const { value: [a, b] } = bound.get(token.v);
      value = settled(a, b, depth + 1); at = i + 1;
    }
    if (!value) return null;
    while (at < to && is(tokens[at], '.')) {
      const member = tokens[at + 1]?.v, called = is(tokens[at + 2], '(') && match.get(at + 2) === at + 3;
      if (value.kind !== 'path') return null;
      if (/^(?:resolve|absolute)$/.test(member) && called) at += 4;
      else if (member === 'parent' && value.script) { value = { kind: 'path', path: here }; at += 2; }
      else return null;
    }
    return { value, at };
  };
  const joined = (left, right) => (/^(?:[\\/]|[A-Za-z]:)/.test(right) ? right : left === '.' || left === '' ? right : `${left}/${right}`);

  const writes = [];
  const writesArg = (arg) => {
    const found = arg && settled(arg.from, arg.to);
    if (!found || found.script) return false;
    writes.push(found.path);
    return true;
  };
  // The path a member is asked of: `(BASE / "a.md").write_text(…)`, `OUT.open("w")`.
  const ownerOf = (dot) => {
    let from = dot;
    for (;;) {
      const last = tokens[from - 1];
      if (is(last, ')') || is(last, ']')) from = match.get(from - 1);
      else if (last?.t === 'name' || last?.t === 'text') from -= 1;
      else return null;
      const before = tokens[from - 1];
      if (is(before, '.')) { from -= 1; continue; }
      if (is(tokens[from], '(') && before?.t === 'name' && !KEYWORDS.has(before.v)) continue;
      return { from, to: dot };
    }
  };
  // `open(path, mode)`: `at` the place of the mode among the words.
  const opens = (open, at, path) => {
    const args = argsAt(open);
    if (!args) return false;
    const mode = given(args, at, 'mode');
    if (args.some((arg) => arg.name === 'opener')) return false;
    if (!mode) return true;
    const value = only(mode);
    if (value === null) return false;
    if (OPENS_READ.test(value)) return true;
    return OPENS_WRITE.test(value) && writesArg(path(args));
  };

  // A path to another machine: reading it sends the name there.
  if (tokens.some(({ t, v, lead }) => t === 'text' && /^(?:\\\\|\/\/|\\\/|\/\\)/.test(v ?? lead ?? ''))) return null;
  const strange = (i) => imported.has('sqlite3') && is(tokens[i + 1], '(') && tokens[i + 2]?.t === 'text';

  const options = (name) => { const [a, b] = bound.get(name)?.value ?? []; return a !== undefined && imported.has('argparse') && b - a >= 5 && match.get(b - 1) > 0 && named(tokens[match.get(b - 1) - 1], 'parse_args'); };
  const defined = new Set(), classes = new Set();
  tokens.forEach((token, i) => { if (named(token) && named(tokens[i - 1], 'def') && !is(tokens[i - 2], '.')) defined.add(token.v); if (named(token) && named(tokens[i - 1], 'class')) classes.add(token.v); });
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.t !== 'name' || skip.has(i)) continue;
    const name = token.v, before = tokens[i - 1], after = tokens[i + 1];
    if (!is(before, '.')) {
      if (KEYWORDS.has(name)) {
        // What a class is made from decides what `self` can do; a `del` of a name takes it from the file object alone.
        if (name === 'class') { if (is(tokens[i + 2], '(')) { const bases = argsAt(i + 2); if (!bases?.every((arg) => { const base = only(arg, 'name'); return !arg.name && base && (BASES.has(base) || classes.has(base)); })) return null; } }
        continue;
      }
      if (is(after, '=') && inCall(tokens, match, i)) { if (name === 'opener' || name === 'fromfile_prefix_chars' || name === 'aggfunc' || name === 'object_hook') return null; continue; }
      if (BARRED.has(name) || (/^__/.test(name) && !DUNDERS.has(name))) return null;
      if (name === 'open') { if (!is(after, '(') || !opens(i + 1, 1, (args) => given(args, 0, 'file'))) return null; continue; }
      const module = modules.get(name);
      if (module) {
        let at = i, one = module;
        for (;;) {
          if (!is(tokens[at + 1], '.') || !named(tokens[at + 2])) return null;
          const member = tokens[at + 2].v, own = MODULES[one] ?? known(one);
          if (!own?.has(member) && member !== '__version__') return null;
          at += 2;
          if (!MODULES[`${one}.${member}`]) { if (!calls(`${one}.${member}`, at)) return null; break; }
          one = `${one}.${member}`;
        }
        i = at;
      } else if (taken.has(name) && !calls(taken.get(name), i)) return null;
      continue;
    }
    // What `parse_args` gives holds the words of the command line and nothing else.
    if (named(tokens[i - 2]) && !is(tokens[i - 3], '.') && !/^_/.test(name) && options(tokens[i - 2].v)) continue;
    const args = is(after, '(') ? argsAt(i + 1) : null, plain = args?.filter((arg) => !arg.name) ?? [];
    if (name === 'open') {
      if (!args) return null;
      const first = plain.length ? only(plain[0]) : null;
      // `z.open("a.txt")` names a file in an archive; `Path.open` takes the mode first.
      if (imported.has('zipfile') && !imported.has('pathlib') && args.length === 1) continue;
      if (plain.length && first === null) return null;
      if (!opens(i + 1, 0, () => ownerOf(i - 1))) return null;
    } else if (name === 'write_text' || name === 'write_bytes') {
      if (!args || !writesArg(ownerOf(i - 1))) return null;
    } else if (SAVES.has(name)) {
      if (!args) return null;
      if (name !== 'save' && !plain.length && !args.some((arg) => PATH_WORDS.test(arg.name))) continue;
      if (args.some((arg) => arg.name && PATH_WORDS.test(arg.name)) || !writesArg(plain[0])) return null;
    } else if (name === 'execute') {
      // One statement, and it begins as a question.
      const said = args?.length ? tokens[args[0].from] : null;
      if (!strange(i) || said?.t !== 'text' || !/^\s*(?:select|pragma\s+(?:table_info|table_list|index_list|user_version|page_size|encoding|integrity_check|quick_check)\b)/i.test(said.v ?? said.lead)) return null;
    } else if (name === 'replace') {
      // Of a text it takes two words, of a date or a table named ones. Of a path it takes one, and moves the file.
      if (!args?.length || !(plain.length >= 2 || (!plain.length && args.every((arg) => !PATH_WORDS.test(arg.name))))) return null;
    } else if (name === 'rename') {
      if (!args?.length || plain.length || !args.some((arg) => arg.name === 'columns' || arg.name === 'index') || args.some((arg) => PATH_WORDS.test(arg.name))) return null;
    } else if (name === 'agg') {
      if (!args || args.length !== 1 || !STATISTICS.has(only(args[0]) ?? '')) return null;
    } else if (name === 'apply') {
      if (!args?.length || !named(tokens[args[0].from], 'lambda') || args[0].name) return null;
    } else if (!MEMBERS.has(name) && !(/^(?:map|filter)$/.test(name) && is(after, '('))) return null;
  }
  return { writes: [...new Set(writes)], beside: [...beside], defines: new Set([...defined, ...classes]) };

  // What of a module is safe by its name but not with every argument.
  function calls(whole, at) {
    const open = is(tokens[at + 1], '(') ? at + 1 : -1, args = open === -1 ? null : argsAt(open);
    if (whole === 'zipfile.ZipFile') { const mode = args && given(args, 1, 'mode'); return Boolean(args) && (!mode || only(mode) === 'r'); }
    // These fetch what a web address names.
    if (whole === 'pandas.read_csv' || whole === 'pandas.read_excel') { const path = args && given(args, 0, 'filepath_or_buffer'); const found = path && settled(path.from, path.to); return Boolean(found) && !/^\w{2,}:/.test(found.path) && !args.some((arg) => /^(?:converters|storage_options|io)$/.test(arg.name ?? '')); }
    if (whole === 'sqlite3.connect') return Boolean(args?.length) && !args.some((arg) => arg.name === 'factory');
    if (whole === 'json.load' || whole === 'json.loads') return Boolean(args);
    return true;
  }
}

function pairs(tokens) {
  const match = new Map(), stack = [];
  tokens.forEach((token, i) => {
    if (token.t !== 'op') return;
    if (CLOSES[token.v]) stack.push(i);
    else if (/^[)\]}]$/.test(token.v)) { const open = stack.pop(); match.set(open, i); match.set(i, open); }
  });
  return match;
}

// Whether the `name =` at `i` is a word of a call and not an assignment.
function inCall(tokens, match, i) {
  for (let k = i - 1; k >= 0; k -= 1) {
    if (tokens[k].t === 'line') return false;
    if (match.has(k) && match.get(k) < k) { k = match.get(k); continue; }
    if (match.has(k)) return tokens[k].v === '(' && tokens[k - 1] !== undefined && !named(tokens[k - 2], 'def') && (tokens[k - 1].t === 'name' ? !KEYWORDS.has(tokens[k - 1].v) : is(tokens[k - 1], ')') || is(tokens[k - 1], ']'));
  }
  return false;
}

// Every name the script gives a value: once, by a plain `NAME = …` that is no part of anything larger, its value is where
// that stands (`value`); in any other way the name is only known to be taken.
function bindings(tokens, match, skip) {
  const out = new Map(), give = (name, value = null) => out.set(name, { value: out.has(name) ? null : value });
  let from = 0;
  for (let i = 0; i <= tokens.length; i += 1) {
    if (i < tokens.length && tokens[i].t !== 'line' && !is(tokens[i], ';')) { if (match.get(i) > i) i = match.get(i); continue; }
    statement(from, i);
    from = i + 1;
  }
  return out;
  function statement(a, b) {
    if (a >= b || skip.has(a)) return;
    const first = tokens[a];
    // `else: X = 1`, `if a: X = 1`: what stands behind the colon of a block on one line.
    if (named(first) && /^(?:if|elif|else|try|finally|while|for|with|except|def|class|async)$/.test(first.v)) {
      let k = a, lambda = 0;
      for (; k < b; k = match.get(k) > k ? match.get(k) + 1 : k + 1) { if (named(tokens[k], 'lambda')) lambda += 1; else if (is(tokens[k], ':')) { if (lambda) lambda -= 1; else break; } }
      if (first.v === 'class' && named(tokens[a + 1])) give(tokens[a + 1].v);
      names(a, Math.min(k, b), first.v === 'def' || first.v === 'async');
      if (k + 1 < b) statement(k + 1, b);
      return;
    }
    const signs = [];
    for (let k = a; k < b; k = match.get(k) > k ? match.get(k) + 1 : k + 1) if (tokens[k].t === 'op' && /^(?:=|[-+*/%&|^@]=|\/\/=|\*\*=|>>=|<<=)$/.test(tokens[k].v)) signs.push(k);
    if (signs.length === 1 && signs[0] === a + 1 && named(first) && tokens[signs[0]].v === '=') { names(a + 2, b, false); give(first.v, [a + 2, b]); return; }
    if (signs.length) { for (let k = a; k < signs.at(-1); k += 1) if (named(tokens[k]) && !is(tokens[k - 1], '.')) give(tokens[k].v); names(signs.at(-1) + 1, b, false); return; }
    names(a, b, named(first) && /^(?:del|global|nonlocal|match|case|type)$/.test(first.v));
  }
  // The names a stretch gives a value inside it: `for X in`, `lambda X:`, `X :=`, `as X`. `all`: any it speaks of.
  function names(a, b, all) {
    for (let k = a; k < b; k += 1) {
      if (!named(tokens[k]) || is(tokens[k - 1], '.')) continue;
      if (all || is(tokens[k + 1], ':=') || named(tokens[k - 1], 'as') || is(tokens[k - 1], '(') && named(tokens[k - 2], 'as')) { if (!KEYWORDS.has(tokens[k].v)) give(tokens[k].v); }
      if (tokens[k].v === 'for') for (let j = k + 1; j < b && !named(tokens[j], 'in'); j += 1) { if (named(tokens[j])) give(tokens[j].v); }
      if (tokens[k].v === 'lambda') for (let j = k + 1; j < b && !is(tokens[j], ':'); j += 1) { if (named(tokens[j])) give(tokens[j].v); }
    }
  }
}

// The names a script's own folder must not give a file: Python looks there before its own library, and a module above
// loads others of the library by name.
export const LIBRARY = words(`
  abc aifc argparse array ast asyncio atexit audioop base64 bdb binascii bisect builtins bz2 cprofile calendar cgi cgitb chunk cmath cmd code codecs codeop collections colorsys
  compileall concurrent configparser contextlib contextvars copy copyreg crypt csv ctypes curses dataclasses datetime dbm decimal difflib dis distutils doctest email encodings ensurepip
  enum errno faulthandler fcntl filecmp fileinput fnmatch fractions ftplib functools gc genericpath getopt getpass gettext glob graphlib grp gzip hashlib heapq hmac html http idlelib
  imaplib imghdr imp importlib inspect io ipaddress itertools json keyword lib2to3 linecache locale logging lzma mailbox mailcap marshal math mimetypes mmap modulefinder msilib msvcrt
  multiprocessing netrc nntplib nt ntpath nturl2path numbers opcode operator optparse os pathlib pdb pickle pickletools pipes pkgutil platform plistlib poplib posix posixpath pprint
  profile pstats pty pwd py_compile pyclbr pydoc pyexpat queue quopri random re readline reprlib resource rlcompleter runpy sched secrets select selectors shelve shlex shutil signal
  site sitecustomize smtplib sndhdr socket socketserver sqlite3 sre_compile sre_constants sre_parse ssl stat statistics string stringprep struct subprocess sunau symtable sys sysconfig
  tabnanny tarfile telnetlib tempfile termios test textwrap this threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty turtle types typing unicodedata
  unittest urllib usercustomize uu uuid venv warnings wave weakref webbrowser winreg winsound wsgiref xdrlib xml xmlrpc zipapp zipfile zipimport zlib zoneinfo compression annotationlib
  bottleneck cffi cryptography cycler cython dateutil defusedxml docx et_xmlfile fsspec fonttools gmpy2 hypothesis ibis jinja2 lxml markupsafe matplotlib numba numexpr numpy odf olefile openpyxl
  pandas pil psutil pyarrow pytest python_calamine pytz pyxlsb qtpy scipy simplejson six sqlalchemy tables tabulate typing_extensions tzdata tzlocal xarray xlrd xlsxwriter zstandard
`);
