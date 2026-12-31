// Existence guard: checks backtick spans in model-written text against the workspace and PATH.
// Skips fenced code blocks; pure apart from reading workspace files and package.json.

import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { getHashes } from 'node:crypto';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path';

import { fileTargets } from './artifacts.mjs';
import { fenceReader } from './fences.mjs';
import { runGit } from '../run.mjs';

const SKIP_DIRS = new Set(['.git', 'node_modules', '.lazyel', '.venv', '__pycache__', 'dist', 'target', '.next', 'build', 'coverage']);
const MAX_FILES = 5000;
const MAX_BYTES = 1024 * 1024;
// The last row is what a shell runs itself, so no folder of PATH holds it.
const BUILTIN_COMMANDS = new Set(['npm', 'node', 'npx', 'git',
  'cd', 'export', 'source', 'set', 'unset', 'exit', 'eval', 'alias', 'ulimit', 'trap']);
const PS_BUILTINS = /^(?:get-content|gc|select-string|sls|get-filehash|get-childitem|gci|get-item|gi|import-csv|ipcsv|where-object|where|select-object|select|measure-object|measure|group-object|group|sort-object|format-list|fl|format-table|ft|out-string|set-location|push-location|pop-location|get-location|test-path|dir|type)$/i;

const KNOWN_PATH_EXTS = new Set([
  'md', 'mjs', 'js', 'cjs', 'ts', 'tsx', 'jsx',
  'json', 'jsonl', 'py', 'txt', 'yml', 'yaml', 'toml',
  'sh', 'lock', 'tsv', 'csv', 'html', 'css', 'svg', 'png',
  'ini', 'cfg', 'env',
]);

const BACKTICK_SPAN = /(?<!`)(`+)(?!`)(.*?[^`])\1(?!`)/g;
const SLASH_COMMAND_RE = /^\/[A-Za-z0-9_-]+$/;
const PATH_EXT_RE = /\.([A-Za-z0-9]{1,6})$/;
const COMMAND_TOKEN_RE = /^[A-Za-z0-9_./-]+$/;
const SYMBOL_RE = /^(?:--?)?[A-Za-z_$][A-Za-z0-9_$.-]*(?:\(\))?$/;
const CALL_RE = /^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\((.*)\)$/;
const WORD_RE = /[A-Za-z0-9_$]+/g;
const COMPOUND_RE = /[A-Za-z0-9_$]+(?:[.-][A-Za-z0-9_$]+)+/g;
const OPTION_RE = /(?<![\w$.-])--?[A-Za-z_$][\w$.-]*/g;
// A span that states a condition or a query (`ok = 0`, `amount >= 5000000`, `COUNT(*)`,
// `WHERE memo = '선급금'`) names no command and no symbol of the workspace's code.
const EXPRESSION_RE = /^\S+\s+(?:==?|!=|<>|<=|>=|<|>|LIKE|IN|IS|NOT|BETWEEN|AND|OR)\s+\S/;
const SQL_RE = /^(?:SELECT|WITH|WHERE|FROM|GROUP BY|ORDER BY|HAVING|LIMIT|PRAGMA|JOIN|DISTINCT)\s|^(?:COUNT|SUM|MIN|MAX|AVG|TOTAL|SUBSTR|LENGTH|ROUND|COALESCE|IFNULL|STRFTIME|DATE|DATETIME)\s*\(/;

// Not a file of this workspace, whatever slashes and dots it has: a URL or an SSH remote, a request line.
const ADDRESS_RE = /^[a-z][a-z0-9+.-]*:\/\/|^[\w.-]+@[\w.-]+:|^(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\s+\//;
// `404 Not Found`, `200 OK`, `HTTP 404`: a number starts no command.
const HTTP_STATUS_RE = /^(?:HTTP(?:\/[\d.]+)?\s+)?[1-5]\d\d(?:\s+[A-Z][A-Za-z' -]*)?$/;
// A place to fill in: `<name>`, `{id}`, `:id`, `$HOME`, `%APPDATA%`, `...`.
const PLACEHOLDER_RE = /<[^<>]*>|\{[^{},]*\}|(?:^|[\\/]):[A-Za-z]|\$\{?[A-Za-z_]|%[A-Za-z_]+%|\.{3}|…/;
// `a.md:12`, `a.md:12-20`, `a.md#제목`: the file is what stands before.
const POSITION_RE = /(?:#[^\\/]*|:L?\d+(?:[-:,]L?\d+)*)$/;
const LANGUAGE_WORD_RE = /^(?:null|true|false|undefined|None|True|False|nil|v\d+(?:\.\d+)+(?:-[\w.]+)?)$/;

// Tools a text may name though this machine does not have them.
const KNOWN_TOOLS = new Set(['yarn', 'pnpm', 'bun', 'deno', 'tsc', 'eslint', 'prettier', 'jest', 'vitest', 'mocha', 'python', 'python3', 'pip', 'pip3', 'pipx', 'uv', 'poetry', 'pytest', 'ruff', 'mypy', 'tox', 'go', 'cargo', 'rustc', 'rustup', 'java', 'javac', 'mvn', 'gradle', 'ruby', 'gem', 'bundle', 'php', 'composer', 'dotnet', 'swift', 'xcodebuild', 'make', 'cmake', 'docker', 'podman', 'kubectl', 'helm', 'terraform', 'ansible', 'aws', 'gcloud', 'az', 'gh', 'curl', 'wget', 'jq', 'rg', 'fd', 'ffmpeg', 'ffprobe', 'exiftool', 'sqlite3', 'psql', 'mysql', 'redis-cli', 'openssl', 'ssh', 'scp', 'rsync', 'tar', 'zip', 'unzip', 'brew', 'apt', 'apt-get', 'yum', 'dnf', 'systemctl', 'sudo', 'powershell', 'pwsh', 'cmd', 'icacls', 'claude', 'codex', 'agy']);
// A local settings file is left out of the repository on purpose.
const LOCAL_FILE_RE = /(?:^|[\\/])\.env(?:\.(?!example$|sample$|template$)[\w-]+)*$/;
const REACT_HOOK_RE = /^use(?:State|Effect|Ref|Memo|Callback|Context|Reducer|LayoutEffect|InsertionEffect|ImperativeHandle|DebugValue|Id|Transition|DeferredValue|SyncExternalStore|ActionState|Optimistic|FormStatus)$/;
const BROWSER = new Set(['window', 'document', 'navigator', 'location', 'history', 'localStorage', 'sessionStorage', 'indexedDB']);
const PYTHON_MODULES = new Set(['os', 'sys', 're', 'json', 'csv', 'math', 'time', 'datetime', 'pathlib', 'subprocess', 'collections', 'itertools', 'functools', 'typing', 'dataclasses', 'asyncio', 'logging', 'hashlib', 'random', 'shutil', 'tempfile', 'threading', 'unittest', 'argparse', 'sqlite3', 'urllib', 'socket', 'io']);
const HOST_RE = /^(?:[\w-]+\.)*(?:example|localhost|test|invalid)(?:\.(?:com|org|net))?$|^(?:[\w-]+\.)+(?:com|org|net|dev|kr)$/i;
const compact = (name) => name.replace(/-/g, '').toLowerCase();
const require = createRequire(import.meta.url);

// Names that stand for something outside any workspace, each decided by what defines it: an
// encoding, a hash, a member of the JavaScript runtime or of a Node module, a host. A member the
// runtime does not have (`JSON.parsify`) is not one of them.
const NODE_MODULES = ['fs', 'path', 'os', 'child_process', 'crypto', 'util', 'url', 'stream', 'http', 'assert'];
let runtimeNames;
function fromOutside(name) {
  const [first, ...rest] = name.split('.');
  if (rest.length) {
    if (BROWSER.has(first) || PYTHON_MODULES.has(first) || HOST_RE.test(name) || name.startsWith('process.env.')) return true;
    const at = NODE_MODULES.includes(first) ? require(`node:${first}`) : first in globalThis ? Object(globalThis[first]) : {};
    return rest[0] in at || rest[0] in (at.prototype ?? {});
  }
  if (first in globalThis || BROWSER.has(first) || KNOWN_TOOLS.has(name) || REACT_HOOK_RE.test(name)) return true;
  if (/^(?:utf|iso|euc|cp|windows|latin|ascii|shift|big5|gb|koi8|us)[\w-]*\d|^(?:ascii|us-ascii|euc-(?:kr|jp)|shift_jis|gbk)$/i.test(name)) {
    try {
      return Boolean(new TextDecoder(name === 'cp949' ? 'euc-kr' : name));
    } catch {
      if (/^utf-?(?:16|32)(?:[lb]e)?$/i.test(name)) return true;
    }
  }
  if (!runtimeNames) {
    // Only names of two words: `parse` and `join` are anyone's.
    runtimeNames = new Set(NODE_MODULES.flatMap((module) => Object.keys(require(`node:${module}`))).filter((key) => /[a-z][A-Z]/.test(key)));
    for (const hash of getHashes()) runtimeNames.add(`hash:${compact(hash)}`);
  }
  return runtimeNames.has(name) || runtimeNames.has(`hash:${compact(name)}`) || /^(?:RFC|ISO|IEEE)[- ]?\d{3,5}(?:-\d+)?$/.test(name);
}

const globSource = (glob) => glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/|\*\*|\*|\?/g,
  (mark) => ({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' })[mark]);

function normalizeRel(workspace, target) {
  if (!workspace) return null;
  const rel = relative(workspace, target).replace(/\\/g, '/');
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
  return rel;
}

function isOnPath(word, pathEnv) {
  if (!word || word.includes('/') || word.includes('\\')) return false;
  const dirs = String(pathEnv ?? '').split(delimiter).filter(Boolean);
  const win = process.platform === 'win32';
  for (const dir of dirs) {
    if (existsSync(join(dir, word))) return true;
    if (win && ['.exe', '.cmd', '.bat'].some((ext) => existsSync(join(dir, `${word}${ext}`)))) return true;
  }
  return false;
}

function readPackageMeta(workspace) {
  if (!workspace) return { scripts: null, bin: null };
  const pkgPath = join(workspace, 'package.json');
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    if (!pkg || typeof pkg !== 'object') return { scripts: null, bin: null };
    const scripts = typeof pkg.scripts === 'object' && pkg.scripts !== null ? pkg.scripts : {};
    // One path alone is the command named after the package, without its scope.
    const bin = typeof pkg.bin === 'string' && typeof pkg.name === 'string' ? { [pkg.name.replace(/^@[^/]*\//, '')]: pkg.bin }
      : typeof pkg.bin === 'object' && pkg.bin !== null ? pkg.bin : {};
    return { scripts, bin };
  } catch {
    return { scripts: null, bin: null };
  }
}

function readGitignored(workspace) {
  const ignored = new Set();
  if (!workspace) return ignored;
  const gitignorePath = join(workspace, '.gitignore');
  try {
    const raw = readFileSync(gitignorePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('!')) continue;
      const clean = trimmed.replace(/^\/+/, '').replace(/\/+$/, '');
      if (!clean || /[*?[\]\\/]/.test(clean)) continue;
      ignored.add(clean);
    }
  } catch {
    return ignored;
  }
  return ignored;
}

function hasKnownPathExt(trimmed) {
  const m = PATH_EXT_RE.exec(trimmed);
  return m ? KNOWN_PATH_EXTS.has(m[1].toLowerCase()) : false;
}

function findWorkspaceBin(word, workspace, getPkgMeta) {
  if (!workspace || !word || word === '.' || word === '..' || word.includes('/') || word.includes('\\')) {
    return null;
  }
  if (existsSync(join(workspace, 'bin', word))) return `bin/${word}`;
  const { bin } = getPkgMeta();
  if (bin && Object.prototype.hasOwnProperty.call(bin, word)) return 'package.json';
  return null;
}

// Only an unambiguous, undecorated top-level Python def with simple fixed parameters can
// contradict positional arity. A workspace example of that arity wins; names are not types.
function indexPythonCalls(content, index, rel, arities) {
  let decorated = false;
  for (const line of content.split(/\r?\n/)) {
    if (line.startsWith('@')) decorated = true;
    if (/^class\s/.test(line)) decorated = false;
    const def = /^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([^)]*)(\))?/.exec(line);
    if (def) {
      const [, indent, name, raw, closed] = def;
      const params = raw.trim() ? raw.trim().replace(/,$/, '').split(',') : [];
      const simple = !indent && !decorated && closed && !arities.has(name)
        && params.every((arg) => /^\s*[A-Za-z_]\w*(?:\s*:\s*[A-Za-z_][\w.]*)?\s*$/.test(arg));
      arities.set(name, simple ? params.length : -1);
      decorated = false;
    }
    for (const [, name, args] of line.matchAll(/(?<![\w.])([A-Za-z_]\w*)\s*\(\s*(\w+(?:\s*,\s*\w+)*)\s*\)/g)) {
      index.set(`${name}:${args.split(',').length}`, rel);
    }
  }
}

function* sourceFiles(workspace) {
  const tracked = runGit(workspace, ['ls-files', '-z', '--', '.']);
  if (tracked.ok) {
    for (const file of tracked.stdout.split('\0')) if (file && !file.split('/').some(p => SKIP_DIRS.has(p))) yield file;
    return;
  }
  function* walk(prefix, inherited) {
    const dir = join(workspace, prefix);
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    const rules = [...inherited];
    if (entries.some(e => e.name === '.gitignore' && e.isFile())) {
      for (let pat of readFileSync(join(dir, '.gitignore'), 'utf8').split(/\r?\n/)) {
        pat = pat.trimEnd();
        if (!pat || pat.startsWith('#')) continue;
        const keep = pat.startsWith('!');
        if (keep) pat = pat.slice(1);
        const directory = pat.endsWith('/');
        pat = pat.replace(/\/$/, '');
        const anchor = pat.includes('/') ? '^' : '(?:^|/)';
        rules.push({ prefix, re: new RegExp(anchor + globSource(pat.replace(/^\//, '')) + '$'), keep, directory });
      }
    }
    for (const e of entries) {
      const file = prefix + e.name;
      if (SKIP_DIRS.has(e.name)) continue;
      const rule = rules.findLast(r => (!r.directory || e.isDirectory()) && r.re.test(file.slice(r.prefix.length)));
      if (rule && !rule.keep) continue;
      if (e.isDirectory()) yield* walk(file + '/', rules);
      else if (e.isFile()) yield file;
    }
  }
  yield* walk('', []);
}

function buildWordIndex(workspace, excludeSet = null, arities = null, extra = []) {
  const index = new Map();
  if (!workspace || !existsSync(workspace)) return index;
  let scanned = 0;
  const root = realpathSync(workspace);
  const seen = new Set();
  const files = function* files() {
    yield* sourceFiles(workspace);
    for (const file of extra) if (!file.split('/').some((part) => SKIP_DIRS.has(part))) yield file;
  };
  for (const rel of files()) {
      if (seen.has(rel)) continue;
      seen.add(rel);
      if (scanned >= MAX_FILES) break;
      if (excludeSet?.has(rel) || /(?:^|\/)(?:\.gitignore|package-lock\.json)$|\.lock$|\.min\./i.test(rel)) continue;
      const full = join(root, rel);
      let size;
      try {
        const stat = lstatSync(full);
        if (!stat.isFile() || realpathSync(full) !== full) continue;
        size = stat.size;
      } catch {
        continue;
      }
      // A SQLite database keeps its schema as text in its first pages: the table and column
      // names a report writes in backticks exist there, not in any source file.
      const database = /\.(?:db|sqlite3?)$/i.test(rel);
      if (size > MAX_BYTES && !database) continue;
      let buf;
      try {
        buf = readFileSync(full);
      } catch {
        continue;
      }
      scanned += 1;
      const head = buf.subarray(0, Math.min(buf.length, 8192));
      const binary = head.includes(0);
      if (binary && !(database && head.subarray(0, 15).toString('latin1') === 'SQLite format 3')) continue;
      const content = binary ? (buf.subarray(0, MAX_BYTES).toString('latin1').match(/CREATE (?:TABLE|INDEX|VIEW)[^\0]{0,4096}/gi) ?? []).join('\n') : buf.toString('utf8');
      if (arities) {
        if (rel.endsWith('.py')) indexPythonCalls(content, index, rel, arities);
        for (const match of content.matchAll(OPTION_RE)) {
          const option = match[0].replace(/\.+$/, '');
          if (!index.has(option)) index.set(option, rel);
        }
      }
      for (const re of [WORD_RE, COMPOUND_RE]) {
        for (const match of content.matchAll(re)) {
          if (!index.has(match[0])) index.set(match[0], rel);
        }
      }
  }
  return index;
}

function checkSymbol(bare, getWordIndex) {
  const idx = getWordIndex();
  let where = idx.get(bare) ?? null;
  if (where === null && bare.includes('.')) {
    const parts = bare.split('.');
    if (parts.every((part) => part.length > 0 && idx.has(part))) {
      where = idx.get(parts[0]) ?? null;
    }
  }
  if (where === null && fromOutside(bare)) return { found: null, where: null };
  return { found: where !== null, where };
}

// A slash alone does not make a path (`application/json`, `origin/main`, `/api/users`, `N/A`): the
// name has to end like a file or a folder, say where it starts, or start in a folder that is there.
function looksLikePath(text, workspace) {
  const bare = text.replace(POSITION_RE, '');
  if (hasKnownPathExt(bare) || /^(?:~|\.{1,2})(?:[\\/]|$)|^\.[\w-]+[\\/]/.test(bare)) return true;
  if (!/[\\/]/.test(bare)) return false;
  if (/^[^\\/].*[\\/]$/.test(bare) || /\.[A-Za-z][A-Za-z0-9]{0,5}$/.test(bare)) return true;
  const root = /^\//.test(bare) ? '/' : workspace;
  const [first] = bare.replace(/^\//, '').split(/[\\/]/);
  return Boolean(first && root) && existsSync(join(root, first));
}

// A pattern names the files it matches. One without a folder (`*.test.js`) may state a convention.
function checkGlob(pattern, files, getGitignored) {
  if (!files) return { found: null, where: null };
  const source = globSource(pattern.replace(/^\.\//, '')).replace(/\\\{([^{}]*,[^{}]*)\\\}/g, (_, items) => `(?:${items.replaceAll(',', '|')})`);
  const re = new RegExp(`^${source}$`);
  const where = files.find((file) => re.test(file)) ?? null;
  if (where !== null) return { found: true, where };
  const [folder, ...rest] = pattern.replace(/^\.\//, '').split('/');
  return { found: rest.length && folder !== '**' && !getGitignored().has(folder) ? false : null, where };
}

function checkPath(span, workspace, getGitignored) {
  const literal = pathAt(span, workspace, getGitignored);
  if (literal.found !== false) return literal;
  let text = span.replace(POSITION_RE, '');
  if (/%[0-9a-f]{2}/i.test(text)) {
    try { text = decodeURIComponent(text); } catch { /* A percent sign of its own. */ }
  }
  if (text && text !== span) return pathAt(text, workspace, getGitignored);
  return PLACEHOLDER_RE.test(span) ? { found: null, where: null } : LOCAL_FILE_RE.test(span) ? { found: null, where: 'local' } : literal;
}

function pathAt(span, workspace, getGitignored) {
  let expanded = span;
  if (span === '~' || span.startsWith('~/') || span.startsWith('~\\')) {
    expanded = join(homedir(), span.slice(2));
  }
  if (isAbsolute(expanded)) {
    if (existsSync(expanded)) return { found: true, where: normalizeRel(workspace, expanded) };
    return { found: false, where: null };
  }
  if (!workspace) return { found: false, where: null };
  const target = resolve(workspace, expanded);
  if (existsSync(target)) return { found: true, where: normalizeRel(workspace, target) };
  const rel = expanded.replace(/^\.[\\/]/, '');
  const firstSeg = rel.split(/[\\/]/)[0];
  if (firstSeg && getGitignored().has(firstSeg)) {
    return { found: null, where: 'gitignored' };
  }
  return { found: false, where: null };
}

function checkCommand(trimmed, workspace, pathEnv, getPkgMeta, getGitignored) {
  const words = trimmed.split(/\s+/);
  const first = words[0];

  if (first === 'npm' && ['test', 'run', 'run-script'].includes(words[1])) {
    const scriptName = words[1] === 'test' ? 'test' : words[2];
    // `npm run` lists the scripts; `npm run -w app build` and `npm run <name>` name none of this package.
    if (!scriptName || scriptName.startsWith('-') || PLACEHOLDER_RE.test(scriptName)) return { found: null, where: null };
    const { scripts } = getPkgMeta();
    if (scripts && Object.prototype.hasOwnProperty.call(scripts, scriptName)) {
      return { found: true, where: 'package.json' };
    }
    return { found: false, where: null };
  }

  if (first.includes('/') || first.includes('\\')) {
    return checkPath(first, workspace, getGitignored);
  }

  if (BUILTIN_COMMANDS.has(first) || PS_BUILTINS.test(first) || isOnPath(first, pathEnv)) {
    return { found: true, where: null };
  }

  const wsBin = findWorkspaceBin(first, workspace, getPkgMeta);
  if (wsBin) {
    return { found: true, where: wsBin };
  }

  return { found: KNOWN_TOOLS.has(first) ? null : false, where: null };
}

// `extra`: workspace files to read as source beside the tracked ones (the files a run created).
// `src/a.mjs, src/b.mjs`, `py -3 main.py`, `tsx src/a.ts`: files side by side or a command on one, no single name with a
// space in it. A word that is a file by itself says so.
function severalWords(span, base) {
  const words = span.split(/[\s,]+/).filter(Boolean);
  return words.some((word, i) => (i < words.length - 1 && /\.\w+$|^[-.]/.test(word)) || Boolean(base && statSync(resolve(base, word), { throwIfNoEntry: false })?.isFile()));
}

export function checkExists(text, { workspace = null, pathEnv = process.env.PATH ?? '', exclude = [], hardDoc = false, extra = [] } = {}) {
  const base = workspace ? resolve(workspace) : null;
  const excludeSet = new Set(Array.from(exclude, (p) => String(p).replace(/\\/g, '/').replace(/^\.\//, '')));
  const lines = String(text ?? '').split(/\r?\n/);
  const results = [];
  const fenced = fenceReader({ deep: true });
  let wordIndex = null;
  const arities = hardDoc ? new Map() : null;
  let fileList;
  let rootNames;
  let pkgMetaCache;
  let pkgMetaLoaded = false;
  let gitignoredCache;
  let gitignoredLoaded = false;

  const getWordIndex = () => {
    if (!wordIndex) wordIndex = buildWordIndex(base, excludeSet, arities, extra);
    return wordIndex;
  };
  // The names in the workspace's own folder, spelled as they are there: a disk that ignores case
  // would find the folder `config` for a class `Config`.
  const getRootNames = () => {
    if (!rootNames) {
      try { rootNames = new Set(base ? readdirSync(base) : []); } catch { rootNames = new Set(); }
    }
    return rootNames;
  };
  // Every file git does not ignore, or null outside a repository.
  const getFiles = () => {
    if (fileList === undefined) {
      const listed = base ? runGit(base, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']) : { ok: false };
      fileList = listed.ok ? listed.stdout.split('\0').filter(Boolean) : null;
    }
    return fileList;
  };
  const getPkgMeta = () => {
    if (!pkgMetaLoaded) {
      pkgMetaCache = readPackageMeta(base);
      pkgMetaLoaded = true;
    }
    return pkgMetaCache;
  };
  const getGitignored = () => {
    if (!gitignoredLoaded) {
      gitignoredCache = readGitignored(base);
      gitignoredLoaded = true;
    }
    return gitignoredCache;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    if (fenced(raw)) continue;

    BACKTICK_SPAN.lastIndex = 0;
    let match, targets;
    while ((match = BACKTICK_SPAN.exec(raw)) !== null) {
      const span = match[2];
      const trimmed = span.trim();
      const line = i + 1;
      if (!trimmed) {
        results.push({ line, span, type: 'other', found: null, where: null });
        continue;
      }

      const hasSpace = /\s/.test(trimmed);
      const first = trimmed.split(/\s+/)[0];

      if (SLASH_COMMAND_RE.test(first) || ADDRESS_RE.test(trimmed) || HTTP_STATUS_RE.test(trimmed) || LANGUAGE_WORD_RE.test(trimmed)
        || SQL_RE.test(trimmed) || (EXPRESSION_RE.test(trimmed) && !isOnPath(first, pathEnv) && findWorkspaceBin(first, base, getPkgMeta) === null && !first.includes('/'))) {
        results.push({ line, span, type: 'other', found: null, where: null });
        continue;
      }
      const callMatch = !trimmed.startsWith('$(') ? CALL_RE.exec(trimmed) : null;
      if (callMatch) {
        const res = checkSymbol(callMatch[1], getWordIndex);
        const known = arities?.get(callMatch[1]);
        const args = callMatch[2].trim();
        const count = known >= 0 && /^\w+(?:\s*,\s*\w+)*$/.test(args) ? args.split(',').length : null;
        const mismatch = count !== null && count !== known && !wordIndex.has(`${callMatch[1]}:${count}`);
        results.push({ line, span, type: 'symbol', found: mismatch ? false : res.found, where: mismatch ? null : res.where });
        continue;
      }
      if (hardDoc && trimmed.startsWith('-') && SYMBOL_RE.test(trimmed)) {
        const where = getWordIndex().get(trimmed) ?? null;
        results.push({ line, span, type: 'symbol', found: where !== null, where });
        continue;
      }
      if (!hasSpace && /[*?]|\{[^{}]*,[^{}]*\}/.test(trimmed) && /[\\/.]/.test(trimmed)) {
        const res = checkGlob(trimmed, getFiles(), getGitignored);
        results.push({ line, span, type: 'glob', found: res.found, where: res.where });
        continue;
      }
      let path;
      if (hasSpace) {
        path = trimmed.includes('/') && base && existsSync(resolve(base, trimmed));
        if (!path && hasKnownPathExt(trimmed) && !severalWords(trimmed, base) && (targets ??= new Set(fileTargets(raw))).has(span)) {
          // “Updated `node --test app.test.mjs`” can describe the command itself.
          const command = BUILTIN_COMMANDS.has(first) || PS_BUILTINS.test(first) || KNOWN_TOOLS.has(first);
          path = !command || getRootNames().has(trimmed);
        }
      } else path = looksLikePath(trimmed, base);
      if (path) {
        const res = checkPath(trimmed, base, getGitignored);
        results.push({ line, span, type: 'path', found: res.found, where: res.where });
        continue;
      }

      if (!hasSpace && /[\\/]/.test(trimmed)) {
        results.push({ line, span, type: 'other', found: null, where: null });
        continue;
      }
      if (
        COMMAND_TOKEN_RE.test(first)
        && (hasSpace || isOnPath(first, pathEnv) || findWorkspaceBin(first, base, getPkgMeta) !== null)
      ) {
        const res = checkCommand(trimmed, base, pathEnv, getPkgMeta, getGitignored);
        results.push({ line, span, type: 'command', found: res.found, where: res.where });
        continue;
      }

      if (SYMBOL_RE.test(trimmed)) {
        const bare = trimmed.replace(/^--/, '').replace(/\(\)$/, '');
        const res = checkSymbol(bare, getWordIndex);
        // `Dockerfile` and `report.pdf` look like names of the code, yet a file may stand under that name.
        const file = !res.found && getRootNames().has(trimmed);
        results.push(file ? { line, span, type: 'path', found: true, where: trimmed } : { line, span, type: 'symbol', found: res.found, where: res.where });
        continue;
      }
      results.push({ line, span, type: 'other', found: null, where: null });
    }
  }

  return results;
}
