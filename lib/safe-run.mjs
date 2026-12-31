// `lazyel safe python a.py …`: a script runs while something other than its text decides what it may do, an audit hook of
// Python (safe-run.py). It may read, print and make new files of data below the folder it is started in; its own files of an
// earlier run it may write again as long as nobody changed them since. It keeps an honest script from a mistake. It is no
// prison. Node has nothing that would do the same: its permission mode still lets a script write by a setting of the engine.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UsageError } from './util.mjs';

const RUNNER = fileURLToPath(new URL('./safe-run.py', import.meta.url));
export const REFUSED = 86;
export const SCRIPT_MAX = 1024 * 1024;
const LIST_MAX = 2 * 1024 * 1024;

const list = (text) => text.trim().split(/\s+/);
// Words that lead a script to the parts of Python that can reach the watch, or that say it will need more than the watch
// gives. Looked for in the whole text, strings and remarks too: one of them is reason enough to ask a person.
const TAKES = String.raw`\b(?:import|from)\b(?:[^\n;]|\\\n)*\b`;
const REACH = String.raw`${TAKES}(?:gc|signal|marshal|weakref|imp|importlib|builtins|inspect|pickle|dill|shelve|mmap|ast|code|codeop|timeit|doctest|profile|cProfile|trace|bdb|pdb|runpy|pkgutil|zipimport|faulthandler)\b|\bimport\s*\*`
  + String.raw`|\b(?:ctypes|cffi|_getframe|currentframe|f_back|f_locals|f_globals|f_code|tb_frame|tb_next|gi_frame|cr_frame|ag_frame|_imp|_thread|_signal|__builtins__|__closure__|__globals__|__code__|__subclasses__|__bases__|__base__|__mro__|__del__|__import__|__loader__|__spec__|__dict__|__getattribute__|__reduce__|__reduce_ex__|__array_interface__|__array_struct__|as_strided|addaudithook|settrace|setprofile|attrgetter|methodcaller)\b`
  + String.raw`|(?<![.\w])(?:getattr|setattr|delattr|vars|globals|locals|compile|exec|eval)\s*\(|\bsys\s*\.\s*(?:modules|monitoring|meta_path|path_hooks)\b`;
const NEEDS = String.raw`${TAKES}(?:subprocess|multiprocessing|pty|socket|ssl|ftplib|smtplib|telnetlib|requests|httpx|aiohttp|urllib3|request|http|webbrowser|sqlite3|lxml|docx|pptx|matplotlib|win32\w*|pythoncom|winreg|pyarrow)\b`
  + String.raw`|\bos\s*\.\s*(?:system|popen|startfile|spawn\w*|exec\w*|remove|unlink|rmdir|removedirs|rename|renames|replace|symlink|link|chmod)\b|\bshutil\s*\.\s*(?:rmtree|move|copytree|copy2)\b|\.(?:unlink|rmdir|symlink_to|hardlink_to)\s*\(`;
export const words = { reach: new RegExp(REACH, 'u'), needs: new RegExp(NEEDS, 'u') };
const DATA = String.raw`\.(?:txt|md|csv|tsv|json|jsonl|xlsx|png|jpe?g|html|log)$`;
const SETTINGS = String.raw`^(?:package|package-lock|tsconfig|jsconfig|composer|hooks|settings|launch|tasks|extensions|config|plugin|manifest|requirements|constraints|cmakelists|.*mcp.*|.*config)\.\w+$|^(?:readme|agents|GEMINI|claude|skill)\.md$`;
const QUIET = list(`array.__new__ builtins.id builtins.input builtins.input/result exec function.__new__ marshal.loads object.__getattr__ object.__setattr__ object.__delattr__
  os.putenv os.unsetenv os.walk os.fwalk glob.glob glob.glob/2 pathlib.Path.glob pathlib.Path.rglob pathlib.Path.walk sys._getframe sys._getframemodulename sys.excepthook sys.unraisablehook
  tempfile.mkstemp tempfile.mkdtemp time.sleep shutil.copyfile shutil.copymode shutil.copystat shutil.rmtree
  cpython.PyInterpreterState_Clear cpython._PySys_ClearAuditHooks`);
// Parts in machine code tell the hook nothing of what they do, so they are named: these compute, or tell the hook of each call (fcntl, mmap).
const NATIVE = list(`numpy pandas PIL math cmath array binascii zlib unicodedata pyexpat select fcntl grp mmap _asyncio _bisect _blake2 _bz2 _codecs_cn _codecs_hk _codecs_iso2022 _codecs_jp _codecs_kr _codecs_tw
  _contextvars _csv _datetime _decimal _elementtree _hashlib _heapq _hmac _json _lzma _md5 _multibytecodec _opcode _pickle _queue _random _sha1 _sha2 _sha256 _sha3 _sha512 _statistics _struct _typing _uuid _zoneinfo _zstd`);
const ABSENT = list(`_ctypes _ctypes_test _posixsubprocess _socket _ssl _overlapped _multiprocessing _posixshmem _testcapi _testinternalcapi _testlimitedcapi _testbuffer _testmultiphase _testsinglephase
  _interpreters _xxsubinterpreters _xxinterpchannels _interpchannels _interpqueues _tkinter _dbm _gdbm _sqlite3 _wmi winreg _winreg cffi _cffi_backend lxml pyarrow numexpr bottleneck numba tables`);

const folder = (home) => join(home, 'safe');
const madeFile = (home) => join(folder(home), 'made.jsonl');
const refusedFile = (home) => join(folder(home), 'refused.jsonl');
export const digest = (text) => createHash('sha256').update(text).digest('hex');
function rows(file) {
  try {
    if (statSync(file).size > LIST_MAX) return null;
    return readFileSync(file, 'utf8').split('\n').flatMap((line) => { try { return line ? [JSON.parse(line)] : []; } catch { return []; } });
  } catch { return []; }
}
// The files scripts made under the watch, with what they held then. null: the list is too long to read.
export const madeFiles = (home) => rows(madeFile(home));
export const refusedBefore = (home, text) => rows(refusedFile(home))?.some((row) => row.sha === digest(text)) ?? true;
const contents = (path) => { try { return digest(readFileSync(path)); } catch { return null; } };

const below = (root, path) => `${path}/`.replaceAll('\\', '/').toLowerCase().startsWith(`${root}/`.replaceAll('\\', '/').toLowerCase());
// `python`, `python3` or `py` of the search path: not one in the folder the script works in, a temporary one or on another
// machine, where what lies there may have been put by anyone.
function interpreter(name, root) {
  const temporary = [tmpdir(), process.env.TEMP, process.env.TMP, process.env.TMPDIR, '/tmp', '/private/tmp', '/var/tmp'].filter(Boolean);
  for (const place of (process.env.PATH ?? process.env.Path ?? '').split(delimiter)) {
    if (!isAbsolute(place) || /^[\\/]{2}/.test(place)) continue;
    const file = join(place, process.platform === 'win32' ? `${name}.exe` : name);
    if (!existsSync(file)) continue;
    let real = place;
    try { real = realpathSync.native(place); } catch { /* A link of the store that only Windows itself follows. */ }
    if (![place, real].some((one) => [root, ...temporary].some((folder) => below(folder, one)))) return file;
  }
  throw new UsageError(`safe: ${name}을 찾지 못했다`);
}

export function parseSafe(argv) {
  const [program = '', ...rest] = argv;
  if (!/^(?:python3?|py)$/.test(program)) throw new UsageError('safe: `lazyel safe python <파일.py> [인자]`나 `lazyel safe python -c "<코드>"` 꼴만 쓴다');
  const options = [];
  while (/^(?:-3|-u)$/.test(rest[0]) || (rest[0] === '-X' && rest[1] === 'utf8')) options.push(...rest.splice(0, rest[0] === '-X' ? 2 : 1));
  const inline = rest[0] === '-c';
  if (inline) rest.shift();
  if (!rest.length || (!inline && !/^[^-].*\.py$/.test(rest[0]))) throw new UsageError('safe: 실행할 .py 파일이나 코드가 없다');
  return { program, options, inline, target: rest[0], args: rest.slice(1) };
}

// `closed`: names of protected material an open run has not been given.
export function runSafe(argv, { home, cwd, closed = [] }) {
  const { program, options, inline, target, args } = parseSafe(argv);
  const root = realpathSync.native(cwd);
  const file = inline ? null : realpathSync.native(resolve(cwd, target));
  if (file && statSync(file).size > SCRIPT_MAX) throw new UsageError('safe: 파일이 너무 크다');
  const code = inline ? target : readFileSync(file, 'utf8');
  const place = folder(home);
  mkdirSync(place, { recursive: true, mode: 0o700 });
  const id = randomUUID(), temp = join(place, `${id}.tmp`), log = join(place, `${id}.log`), jobFile = join(place, `${id}.json`);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:NODE_|PYTHON|PY_|PYLAUNCHER|VIRTUAL_ENV|CONDA_|__PYVENV)/i.test(key)));
  let status = REFUSED;
  try {
    mkdirSync(temp, { mode: 0o700 });
    writeFileSync(log, '', { mode: 0o600 });
    const utf8 = options.some((one) => /utf8/.test(one)) || /utf-?8/i.test(process.env.PYTHONIOENCODING ?? '') || process.env.PYTHONUTF8 === '1';
    const made = (madeFiles(home) ?? []).filter((row) => typeof row.path === 'string' && below(root, row.path) && contents(row.path) === row.sha).map((row) => row.path);
    writeFileSync(jobFile, JSON.stringify({ root, home: realpathSync.native(home), closed: closed.map((one) => one.normalize('NFC').toLowerCase().replaceAll('\\', '/')), temp: realpathSync.native(temp), log, made, code, utf8, file: file ?? '<string>', folder: file ? dirname(file) : root,
      argv: [inline ? '-c' : target, ...args], data: DATA, settings: SETTINGS, words: REACH, quiet: QUIET, native: NATIVE, absent: ABSENT }), { mode: 0o600 });
    const chosen = options.filter((one) => one === '-3');
    const flags = ['-E', '-B', ...(options.includes('-u') ? ['-u'] : []), ...(utf8 ? ['-X', 'utf8'] : [])];
    status = spawnSync(interpreter(program, root), [...chosen, ...flags, RUNNER, jobFile], { cwd: root, env: { ...env, TMPDIR: temp, TEMP: temp, TMP: temp }, stdio: 'inherit', windowsHide: true }).status ?? 1;
    // The watch never stood: the script did not begin either.
    if (existsSync(jobFile)) status = REFUSED;
    const paths = [...new Set([...readFileSync(log, 'utf8').split('\n').filter(Boolean), ...made])];
    const found = paths.flatMap((path) => { const sha = contents(path); return sha ? [`${JSON.stringify({ path, sha })}\n`] : []; });
    if (found.length) appendFileSync(madeFile(home), found.join(''), { mode: 0o600 });
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    process.stderr.write(`lazyel: ${error.message}\n`);
  } finally {
    for (const one of [temp, log, jobFile]) rmSync(one, { recursive: true, force: true });
  }
  if (status === REFUSED) {
    appendFileSync(refusedFile(home), `${JSON.stringify({ sha: digest(code) })}\n`, { mode: 0o600 });
    process.stderr.write('Lazyel safe: 꼭 필요한 일이면 앞의 `lazyel safe` 없이 원래 명령을 한 번 부른다. 그때는 사람에게 묻는다.\n');
  }
  return status;
}
