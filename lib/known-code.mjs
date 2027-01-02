// Whether a code can be left to run on the copy of the project alone, where no sandbox holds it in the folder. What a code can
// reach is in what it loads, and the list of services is without end: so it is asked the other way round. Everything it loads is
// one of the modules known to work on data and files only, or a module of the project that is read the same way; every place it
// puts together stays in the folder; and it names nothing that takes away, runs or hides something. Otherwise a person decides.
// Read off the text. A place that stands in a data file, and a name hidden on purpose, are not seen.
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { CODE_FILE, calls, goesOut, within, withValues } from './contained.mjs';

const words = (text) => new Set(text.trim().split(/\s+/));
const PYTHON = words(`
  __future__ abc argparse array ast asyncio base64 binascii bisect bz2 calendar cmath collections colorsys concurrent configparser contextlib copy csv
  dataclasses datetime decimal difflib email enum errno filecmp fnmatch fractions functools gc getopt glob graphlib gzip hashlib heapq hmac html
  inspect io ipaddress itertools json keyword linecache locale logging lzma math mimetypes mmap numbers operator os pathlib platform plistlib
  posixpath ntpath pprint queue quopri random re reprlib secrets shutil signal sqlite3 stat statistics string struct sys tarfile tempfile textwrap
  threading time timeit tokenize tomllib traceback types typing typing_extensions unicodedata unittest urllib uuid warnings wave weakref xml
  zipfile zlib zoneinfo codecs
  pandas numpy scipy sklearn statsmodels matplotlib seaborn polars pyarrow networkx sympy openpyxl xlrd xlsxwriter xlwt docx docxtpl pptx pypdf
  PyPDF2 pdfplumber pdfminer fitz pymupdf reportlab PIL cv2 imageio skimage piexif exifread mutagen olefile hwp5 bs4 lxml html5lib yaml ruamel
  toml tomli tomli_w chardet charset_normalizer dateutil pytz tzdata tqdm tabulate rich colorama regex jinja2 markdown pydantic attr attrs click
  typer pytest hexdump construct Evtx jsonschema jsonlines orjson ujson rapidfuzz unidecode holidays wcwidth prettytable`);
// The network, and what starts programs, inside a known one.
const PYTHON_NOT = /^(?:urllib\.(?:request|robotparser)|urllib$|logging\.(?:handlers|config)|email\.mime\.\w+_send|pyarrow\.(?:fs|flight)|xml\.sax\.saxutils_net|IPython)\b/;
const NODE = words(`
  assert buffer console crypto events fs os path perf_hooks querystring readline stream string_decoder test timers url util zlib
  csv csv-parse csv-parser csv-stringify fast-csv papaparse xlsx exceljs docx mammoth pizzip docxtemplater pdf-lib pdf-parse pdfjs-dist pdfkit jszip
  adm-zip yauzl archiver sharp jimp canvas chart.js lodash underscore ramda dayjs date-fns moment luxon iconv-lite jschardet cheerio jsdom yaml
  js-yaml toml ini xml2js fast-xml-parser marked markdown-it turndown handlebars mustache glob fast-glob globby minimatch chalk picocolors commander
  yargs minimist uuid nanoid zod ajv mathjs d3 simple-statistics cli-table3 sql.js better-sqlite3 typescript prettier`);
const MODULES_RUN = words('pytest unittest json.tool timeit compileall py_compile zipfile tarfile calendar venv pip black ruff mypy flake8 tabnanny');

const TAKES_AWAY = [
  String.raw`\b(?:rmtree|unlink(?:Sync)?|rimraf|removedirs|rmdir(?:Sync)?|rm(?:Sync)?|rd|del|erase|ri|remove-item|clear-(?:content|item|disk)|format-volume|diskpart|mkfs|truncate|shred|trash|send2trash)\b`,
  String.raw`\b(?:os|fs|shutil|Path|File|Directory|FileUtils)\b[^\n]{0,80}\.\s*(?:remove|delete|move|rename)\w*\s*\(|\b(?:os|fs|fsp|promises)\s*\.\s*replace\s*\(|\.(?:Delete|MoveTo|Kill)\s*\(|::(?:Delete|Move|Replace)\b|\b(?:move|rename)-item\b|\bfrom\s+(?:os|shutil)\s+import\b[^\n]{0,200}\b(?:remove|rename|renames|replace|move|system|popen|exec\w*|spawn\w*|startfile|\*)|\bshutil\b[^\n]{0,20}\bimport\b`,
  String.raw`\b(?:DROP|DELETE\s+FROM|TRUNCATE)\b|\bgit\b[^\n]{0,80}\b(?:reset|clean|checkout|restore|stash|push|rebase|filter-\w+|reflog|gc|branch|tag|update-ref)\b`,
  String.raw`\b(?:drop_all|deleteMany|dropDatabase|dropTable)\b|\bsync\s*\(\s*\{[^}\n]{0,40}\bforce\b`,
];
const RUNS = [
  // `re.compile` and `/a/.exec` run no text.
  String.raw`(?<!\.)\b(?:exec|compile)\b|\bos\s*\.\s*(?:exec|spawn)\w+|\b(?:eval|execSync|execFile\w*|spawn\w*|popen|startfile|__import__|getattr|importlib|import_module|runpy|subprocess|child_process|ctypes)\b|\b(?:system|Function)\s*\(`,
  String.raw`\b(?:invoke-expression|iex|scriptblock|start-process|saps|start-job|forfiles|mklink|(?:set|new)-(?:alias|variable)|sal|nal|junction|encodedcommand|cscript|wscript|mshta|rundll32|regsvr32)\b|\.Invoke\s*\(|\.\$|&\s*\(|\b(?:cmd|powershell|pwsh|bash|sh|zsh)(?:\.exe)?["']?\s{1,8}(?:[-/]\w{1,40}\s{1,8}){0,8}[-/](?:c|k|e\w{0,20})\b`,
  // What loads by another way, and a saved object that runs what it says.
  String.raw`\b(?:getBuiltinModule|_load|read_pickle|allow_pickle|unsafe_load|symlink(?:_to|Sync)?|hardlink_to|link_to)\b|\bprocess\.(?:binding|dlopen)\b`,
];
// Languages nobody reads here.
const FOREIGN = /(?:^|[;&|\n({]|\$\()\s*(?:&\s*)?["']?(?:perl|ruby|php|lua|Rscript|deno|bun|java|go|swift|tclsh|osascript)(?:\.exe)?["']?\s/i;
// A place no path in the text spells.
const PLACES = [
  String.raw`\bexpandvars\b|\buserInfo\b|\bhomedir\b|\bDir\.home\b|\bgetsitepackages\b|\bUSER_SITE\b|\bshow-toplevel\b|\bpardir\b|\.anchor\b|\w\.__file__|\bgetfile\s*\(|\bsys\.(?:base_|exec_)?prefix\b|\bget_configdir\b|\bmatplotlib_fname\b|\bwalk\s*\(\s*["'][\\/]["']|["']file:\/`,
  // The folder above, cut out of the text of a path. `name.split('.')[:-1]` and `${f%.csv}` are none.
  String.raw`\bos\.path\.split\s*\((?![^()\n]{0,80}\)\s*\[\s*-?1\s*\])|\bGetParent\b|\bGetDirectoryName\b|\.parts\s*\[\s*:|split\s*\(\s*["'][\\/]{1,2}["'][^)\n]{0,20}\)\s*(?:\[|\.slice)|\bpath\.parse\s*\([^\n]{0,40}\)\s*\.dir\b|\$\{\w+%%?\/|cwd\(\)\s*\+|\bmake_archive\s*\([^,\n]{0,80}cwd\(`,
  String.raw`\b(?:join|Path|resolve)\s*\(\s*["'][\\/]["']|\bos\.sep\b|\bpath\.sep\b[^\n]{0,12}\+|\bcd\s+-(?=\s|$|[;&|])`,
];
const NETWORK = [String.raw`\b(?:globalThis|window|self)\s*(?:\.\s*(?:fetch|WebSocket|EventSource)|\[)|\bnew\s+(?:WebSocket|EventSource|Worker)\b`,
  // What a known module sends by itself: to a store or a database by its address, and the sockets of asyncio.
  String.raw`\b(?:to|read)_gbq\b|\b(?:read|write)_database\b|(?<![\w+.-])(?!(?:https?|file):|sqlite:\/{3}(?!\/))[a-z][\w+.-]{1,30}:\/\/|\b(?:open_(?:unix_)?connection|start_(?:unix_)?server|create_(?:unix_)?(?:connection|server|datagram_endpoint|subprocess_\w+)|create_subprocess_\w+|subprocess_(?:exec|shell)|sock_\w+)\b`];
const NAMED = new RegExp([...TAKES_AWAY, ...RUNS, ...PLACES, ...NETWORK].join('|'), 'i');

// Variables of the system that hold no place, or one a command may write to. Those of the home are judged as the paths they begin.
const ENV_OK = /^(?:PYTHON(?:IOENCODING|UTF8|UNBUFFERED|DONTWRITEBYTECODE|WARNINGS|HASHSEED)|LANG(?:UAGE)?|LC_\w+|TZ|PATH|TERM|COLUMNS|LINES|NO_COLOR|FORCE_COLOR|CI|DEBUG|NODE_ENV|PORT|HOSTNAME|LOG_LEVEL|VERBOSE|NODE_NO_WARNINGS|TEMP|TMP|TMPDIR|PWD|MPLBACKEND|OS|USERNAME|USER|COMPUTERNAME|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|LASTEXITCODE|ERRORLEVEL|PSHOME|HOST|RANDOM|SECONDS|LINENO|BASH_SOURCE|PIPESTATUS|IFS|EOF|UID)$/i;
const ENV_HOME = /^(?:HOME|USERPROFILE|APPDATA|LOCALAPPDATA)$/i;
const ENV_READ = /\b(?:os\.)?environ\b(?:\.get\s*\(|\.setdefault\s*\(|\s*\[)?\s*(?:["'](\w+)["'])?|\bgetenv\s*\(\s*(?:["'](\w+)["'])?|\bprocess\.env\b(?:\.(\w+)|\[\s*["'](\w+)["'])?|\bGetEnvironmentVariables?\s*\(\s*(?:["'](\w+)["'])?/gi;
const ENV_SHELL = /\$env:(\w+)|\$\{?([A-Z][A-Z0-9_]{2,})\b/g;
const ENV_LOADS = /\b(?:PYTHONPATH|PYTHONSTARTUP|PYTHONHOME|NODE_PATH|NODE_OPTIONS|BASH_ENV|LD_PRELOAD|DYLD_\w+)\b/;
function odd(text, kind) {
  if (ENV_LOADS.test(text)) return true;
  for (const [, ...names] of text.matchAll(ENV_READ)) if (!ENV_OK.test(names.find(Boolean) ?? '')) return true;
  if (kind === 'python' || kind === 'node') return false;
  for (const [, ps, sh] of text.matchAll(ENV_SHELL)) {
    const name = ps ?? sh;
    if (!ENV_OK.test(name) && !ENV_HOME.test(name) && !(sh && new RegExp(`\\b${sh}["']?\\s*=|\\b(?:for|read(?:\\s+-\\w+)*)\\s+${sh}\\b`).test(text))) return true;
  }
  return kind === 'cmd' && [...text.matchAll(/%([A-Za-z_]\w*)%/g)].some(([, name]) => !ENV_OK.test(name) && !ENV_HOME.test(name));
}

// Whether a place that is found by going up ends above the folder of the project: `Path(__file__).parent.parent` of a script at its
// top, the folder above the one the command stands in. `here`: how deep the script lies; `cwd`: how deep the command stands.
const UP = /\.parents\s*\[\s*(\d+)\s*\]|\.parent\b|\.parents\b|\bdirname\b|\bSplit-Path\b/gi;
const IN_FOLDER = /\b(?:cwd|getcwd|PWD|pwd|Get-Location|(?:abspath|Path|path\.resolve)\s*\(\s*(?:["']\.?["'])?\s*\))/i, SCRIPT_FOLDER = /\b(?:__dirname|PSScriptRoot)\b|\bimport\.meta\.dirname\b/, SCRIPT = /__file__|__filename|\bimport\.meta\b|\$0\b|BASH_SOURCE/;
function climbs(text, { here, cwd }) {
  const names = new Map();
  // A folder that is made, looked for or named loses nothing.
  for (const line of text.replace(/\\\r?\n/g, '').replace(/\n\s*\./g, '.').replace(/\.parent\.(?=(?:mkdir|name|stem|exists|is_dir)\b)|\bmakedirs\s*\(\s*(?:os\.)?path\.dirname\b/g, ' ').split(/[;\n]|&&/)) {
    const [, name, expr = line] = /(?:^|[\s"'({])\$?(?:\w+\.|\w+\[["'])?(\w+)(?:["']\])?[ \t]*(?::[ \t]*\w+[ \t]*)?=(?!=)[ \t]*(.*)$/.exec(line) ?? [];
    let ups = 0;
    for (const [word, nth] of expr.matchAll(UP)) ups += nth !== undefined ? Number(nth) + 1 : /parents$/i.test(word) ? Infinity : 1;
    const base = [...new Set(expr.match(/\w+/g) ?? [])].filter((word) => names.has(word)).map((word) => names.get(word));
    // `with_name` of a folder is beside it, of a file in its folder. Of what nobody saw being put together it is taken for the latter.
    if (/\.with_name\b/.test(expr) && (base.length || IN_FOLDER.test(expr) || SCRIPT_FOLDER.test(expr))) ups += 1;
    if (!ups && !base.length && !name) continue;
    if (ups && !base.length && ![IN_FOLDER, SCRIPT_FOLDER, SCRIPT].some((known) => known.test(expr))) return true;
    const from = IN_FOLDER.test(expr) ? cwd : SCRIPT_FOLDER.test(expr) ? here : here + 1;
    // `room`: how many steps up are still inside.
    const room = (base.length ? Math.min(...base) : from) - ups;
    if (ups && (room < 0 || name && new RegExp(`\\b${name}\\b`).test(expr))) return true;
    if (name) {
      const downs = (/\bjoin\b|\/\s*f?["']/i.test(expr) ? expr.match(/(?:,|\/)\s*f?["'](?!\.\.)[^"'\n]+["']/g) ?? [] : []).length;
      if (ups || base.length || IN_FOLDER.test(expr) || SCRIPT_FOLDER.test(expr) || SCRIPT.test(expr)) names.set(name, room + downs);
    }
  }
  return false;
}

const kindOf = (file) => ({ '.py': 'python', '.pyw': 'python', '.ps1': 'powershell', '.psm1': 'powershell', '.sh': 'shell', '.bash': 'shell', '.zsh': 'shell', '.bat': 'cmd', '.cmd': 'cmd' })[extname(file).toLowerCase()]
  ?? (/\.[cm]?[jt]sx?$/i.test(file) ? 'node' : 'other');

const isFile = (path) => Boolean(statSync(path, { throwIfNoEntry: false })?.isFile());
const first = (paths) => paths.find((path) => { try { return isFile(path); } catch { return false; } });
// The files of the project a Python module is read from, or null where it has none: those of its packages too.
function pythonFiles(module, names, from) {
  const [, dots, rest] = /^(\.*)(.*)$/.exec(module), steps = rest ? rest.split('.') : [];
  const bases = dots ? [resolve(from[0], ...Array(dots.length - 1).fill('..'))] : from;
  for (const base of bases) {
    const found = [];
    for (let n = dots ? 0 : 1; n <= steps.length; n += 1) { const at = join(base, ...steps.slice(0, n)), file = first([...(n ? [`${at}.py`] : []), join(at, '__init__.py')]); if (file) found.push(file); }
    for (const name of names) { const file = first([join(base, ...steps, `${name}.py`), join(base, ...steps, name, '__init__.py')]); if (file) found.push(file); }
    if (found.length) return found;
  }
  return null;
}
const ENDINGS = ['', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '/index.js', '/index.mjs', '/index.ts'];

// The files a text loads, or null where it loads something that is not known.
function loaded(text, kind, from) {
  const files = [], shown = kind === 'line' ? /["'\n]\s*import (\w+)\s*[;\n]\s*print\(\1\.__version__\)\s*(?:["']|\n|$)/.exec(text)?.[1] : null;
  const python = (module, names = []) => {
    const own = pythonFiles(module, names, from);
    if (own) { files.push(...own); return true; }
    const full = [module, ...names.map((name) => `${module}.${name}`)];
    // `import torch; print(torch.__version__)`
    if (module === shown && text.match(new RegExp(`\\b${shown}\\b`, 'g')).length === 2) return true;
    return PYTHON.has(module.split('.')[0]) && !(module === 'urllib' ? names.length && full.slice(1).some((one) => PYTHON_NOT.test(one)) : full.some((one) => PYTHON_NOT.test(one)));
  };
  const node = (given) => {
    const module = given.replace(/^node:/, '');
    if (/^\.{0,2}\//.test(module) || /^\.\.?$/.test(module)) { const file = first(ENDINGS.map((end) => resolve(from[0], module) + end)); if (file && !/\.json$/.test(file)) files.push(file); return Boolean(file); }
    return NODE.has(module.startsWith('@') ? module : module.split('/')[0]);
  };
  if (kind === 'python' || kind === 'line') {
    const rest = text.replace(/\bfrom[ \t]+(\.*[\p{L}\p{N}_.]*)[ \t]+import\b[ \t]*(\([^)]*\)|[^\n;#"']*)/gu, (whole, module, names) => {
      if (module && !python(module, names.replace(/[()]/g, ' ').replace(/#[^\n]*/g, ' ').split(',').map((one) => one.trim().split(/\s/)[0]).filter((one) => /^[\p{L}\p{N}_]+$/u.test(one)))) files.unknown = true;
      return ' ';
    });
    // In a file a statement begins a line or stands behind `;` or `:`; on a command line it may stand behind a quote as well.
    for (const found of rest.matchAll(kind === 'python' ? /(?<=(?:^|;|^[^"'\n]{0,200}:|^[ \t]*(?:if|elif|for|while|with|except)\b[^\n]{0,200}:)[ \t]*)import(?![\w-])/gm : /(?<![\w.$-])import(?![\w-])/g)) {
      const after = rest.slice(found.index + 6, found.index + 2000);
      if (kind === 'line' && /^\s*(?:[("'{*]|\.meta\b|[\w$]+\s*(?:,\s*\{[^}]*\}\s*)?from\s*["'])/.test(after)) continue;
      const [, list] = /^[ \t]+([\p{L}\p{N}_.]+(?:[ \t]+as[ \t]+[\p{L}\p{N}_]+)?(?:[ \t]*,[ \t]*[\p{L}\p{N}_.]+(?:[ \t]+as[ \t]+[\p{L}\p{N}_]+)?)*)/u.exec(after) ?? [];
      if (!list || !list.split(',').every((one) => python(one.trim().split(/\s/)[0]))) return null;
    }
  }
  if (kind === 'node' || (kind === 'line' && /\bnode|\brequire\s*\(/i.test(text))) {
    for (const [, module] of text.matchAll(/\bfrom\s*["']([^"'\n]+)["']/g)) if (!node(module)) return null;
    for (const [, called, module] of text.matchAll(/(?<![\w.$-])import\s*(\(?)\s*(?:["']([^"'\n]+)["'])?/g)) if (module ? !node(module) : called) return null;
    for (const [whole, module] of text.matchAll(/(?<![\w$])require\b(?:\s*=(?!=)|\.main\b|(?:\.resolve)?\s*\(\s*["']([^"'\n]+)["']\s*\))?/g)) if (module ? !node(module) : /require$/.test(whole)) return null;
    if (/\bcreateRequire\b/.test(text.replace(/\bimport\b[^\n;]*|\brequire\s*=\s*(?:\w+\.)?createRequire\b/g, ''))) return null;
  }
  // A program loaded by its name: `python -m`.
  if (kind !== 'python' && kind !== 'node') for (const [, module] of text.matchAll(/\bpy[\w."'}]*\s+(?:-(?!m)\w+\s+)*-m\s+([\w.]+)/gi)) {
    const own = pythonFiles(module, ['__main__'], from);
    if (own) files.push(...own); else if (!MODULES_RUN.has(module)) return null;
  }
  return files.unknown ? null : files;
}

// PowerShell: cmdlets that change something, objects of other programs, and the classes of .NET.
const CMDLET = /\b(add|clear|close|connect|copy|disable|disconnect|dismount|enable|enter|exit|expand|compress|export|import|initialize|install|invoke|mount|move|new|open|publish|push|pop|receive|register|remove|rename|reset|restart|restore|resume|save|send|set|start|stop|submit|suspend|sync|uninstall|unregister|update)-([a-z]{3,})\b/gi;
const CMDLET_OK = /^(?:add-(?:content|member|type)|clear-host|copy-item|(?:expand|compress)-archive|(?:export|import)-(?:csv|clixml|excel|localizeddata)|new-(?:item|object|timespan|guid)|(?:push|pop|set)-location|set-(?:content|strictmode)|start-sleep)$/i;
const CLASS = /\[(?:System\.)?([A-Za-z]\w*)(?:\.\w+)*(?:\[\])?\]\s*::|\bNew-Object\s+(?:-TypeName\s+)?["']?(?:System\.)?([A-Za-z]\w*)/gi;
const CLASS_OK = /^(?:IO|Text|Convert|BitConverter|Math|DateTime|DateTimeOffset|TimeSpan|TimeZoneInfo|Environment|Console|Guid|String|Char|Int\w*|UInt\w*|Long|Double|Decimal|Byte|Bool\w*|Array|Enum|Regex|Security|Globalization|Collections|Linq|Xml|Drawing|PSCustomObject|PSObject|Object)$/i;
const foreignShell = (text, kind) => {
  const own = kind === 'powershell';
  for (const [whole, verb, noun] of text.matchAll(CMDLET)) if (!CMDLET_OK.test(whole) && (own || /^[A-Z]/.test(verb) && /^[A-Z]/.test(noun))) return true;
  for (const [, a, b] of text.matchAll(CLASS)) if (!CLASS_OK.test(a ?? b)) return true;
  for (const [, com] of text.matchAll(/-ComObject\s+["']?([\w.]*)/gi)) if (!/^(?:Excel|Word|PowerPoint)\.Application$/i.test(com)) return true;
  return /\bPROFILE\b|[\s=(,]\\\\[\w.-]+\\[\w$]/.test(text);
};

// What a code says when it writes: where it does not, a link that leads out of the folder loses nothing.
const WRITES = /\w{0,40}write\w*\s*\(|\b(?:to|sink)_\w+\s*\(|\btofile\s*\(|\b(?:FileHandler|basicConfig|VideoWriter)\s*\(|\b(?:save|dump|append|extract|copy|create|update|insert|put)\w*\s*\(|\bopen\s*\(|\bconnect\s*\(|-(?:Content|Item|Csv|File|Archive)\b|::(?:Write|Append|Create|Copy|Open)|[^-=<]>|\b(?:cp|tee|touch|ln|sed|dd|install)\b/i;
const MOST_FILES = 40, MOST_BYTES = 1024 * 1024, ONE_FILE = 256 * 1024;

// `{ known, writes, read, shells }`. `read`: how many files were read for it; `shells`: the scripts of a shell among them. `dir`: where the command stands. `files`: what this conversation wrote.
export function knownCode(line, { dir, roots, env, files = [], history = true }) {
  const no = { known: false, writes: true }, shells = [];
  const depth = (path) => { const root = roots.find((one) => within(one, path)); return root === undefined ? -1 : relative(root, path).split(sep).filter(Boolean).length; };
  const cwd = dir ? depth(dir) : -1;
  if (cwd < 0) return no;
  const seen = new Set(), queue = [{ raw: line, kind: 'line', from: dir }];
  let bytes = 0, writes = false;
  while (queue.length) {
    const { raw, kind, from, file } = queue.pop();
    if (kind === 'other' || /^#[^\n]*coding[:=][ \t]*(?!utf-?8|ascii|latin|cp949|euc[-_]kr)\S/im.test(raw.split('\n', 2).join('\n'))) return no;
    const text = withValues(raw.replace(/\\\r?\n/g, '').replace(/^[ \t]*(?:#|\/\/).*$/gm, '')), here = depth(from);
    if (here < 0 || NAMED.test(text) || odd(text, kind) || climbs(text, { here, cwd })) return no;
    if (kind !== 'python' && kind !== 'node' && (FOREIGN.test(text) || foreignShell(text, kind))) return no;
    if (file && goesOut(raw, { dir, roots, env, history })) return no;
    const next = loaded(text, kind, [...new Set([from, dir, ...roots])]);
    if (next === null) return no;
    writes ||= WRITES.test(text);
    if (file && kind !== 'python' && kind !== 'node') shells.push(raw);
    // A file without an ending may be a script as well (`bash up`).
    for (const given of [...next, ...[...files].filter((one) => (CODE_FILE.test(one) || kind === 'line' && !extname(one)) && basename(one) !== basename(file ?? '') && calls(text, one))]) {
      if (!existsSync(given)) return no;
      const path = realpathSync(given);
      if (seen.has(path)) continue;
      seen.add(path);
      if (seen.size > MOST_FILES) return no;
      try {
        const { size } = statSync(path);
        if (size > ONE_FILE || (bytes += size) > MOST_BYTES) return no;
        queue.push({ raw: readFileSync(path, 'utf8'), kind: kindOf(path), from: dirname(path), file: path });
      } catch { return no; }
    }
  }
  return { known: true, writes, read: seen.size, shells };
}
