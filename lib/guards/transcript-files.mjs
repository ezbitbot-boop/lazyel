// Compare names only. Neither an answer nor a transcript authorizes opening a path.
import { posix, win32 } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { pathsOf, sourceIdentity } from './path-identity.mjs';
import { CLAUSE, LINE_MAX, URL_SPAN } from './transcript-text.mjs';
import { claimedEdits } from './artifacts.mjs';
import { positiveClaim } from './claims.mjs';
import { commandName } from './destructive.mjs';
import { hasKnownExtension, isDependencyLock, isVisualDocument } from '../filekind.mjs';
import { isTestConfig, isTestFile, TEST_DATA } from './tests-audit.mjs';

export function fileHistory(workspace) {
  return { workspace: workspace ?? '/', paths: pathsOf(workspace), edits: new Map(), reads: new Map() };
}

export function fileKey(files, name, cwd = files.workspace) {
  return sourceIdentity(files.paths.resolve(cwd, name)).name;
}

// Keep the first success and error so checking an earlier report needs no
// copies of the file list. A later error does not undo an earlier edit.
export function observeFile(index, path, status, step) {
  if (status !== 'DONE' && status !== 'ERROR') return;
  const base = posix.basename(path);
  for (const key of [path, base]) {
    const seen = index.get(key) ?? {};
    seen[status] ??= step;
    if (key === base) (seen.paths ??= new Set()).add(path);
    index.set(key, seen);
  }
}

function fileResult(files, index, name, before) {
  const key = /[\\/]/.test(name) ? fileKey(files, name) : files.paths === win32 ? name.toLowerCase() : name;
  const result = index.get(key);
  if (result?.DONE < before) return 'done';
  if (!files.paths.isAbsolute(name) && !result && /[\\/]/.test(name)) {
    const relative = files.paths.relative(files.workspace, key).replaceAll('\\', '/');
    const suffix = `/${relative}`;
    const candidates = index.get(posix.basename(key))?.paths;
    let failed = false;
    for (const path of candidates ?? []) {
      if (!path.endsWith(suffix)) continue;
      const seen = index.get(path);
      if (seen.DONE < before) return 'done';
      if (seen.ERROR < before) failed = true;
    }
    if (failed) return 'error';
  }
  return result?.ERROR < before ? 'error' : 'absent';
}

// Mark plain filenames as spans for the same adjacent-verb check used by --did.
// Keep inline commands, URLs, version numbers and ordinary words out of the list.
const FILE = /^(?:[A-Za-z]:)?[\p{L}\d_@.\\/ +()-]+\.[a-z][a-z0-9]{0,11}$|^(?:Dockerfile|Makefile|Gemfile|\.gitignore|\.env)$/iu;
const PROJECT_FILE = /^(?:Dockerfile|Makefile|Gemfile|\.gitignore|\.env)$|\.(?:css|scss|less|svg|vue|svelte|toml|ini|yml|yaml|lock|conf|cfg|gradle|mdx|rst|dart|scala|ex|exs|r|jl|ipynb)$/i;
const FRAMEWORK = /^(?:node|next|nuxt|vue|react|express|angular|three|nest|ember|backbone|electron|d3)\.js$/i;
const SPANS = new RegExp('`[^`\\n]+`|' + URL_SPAN + String.raw`|(?<![\p{L}\d_./\\-])((?:[A-Za-z]:)?[\p{L}\d_@.\\/+-]{1,512}\.[a-z][a-z0-9]{0,11}|Dockerfile|Makefile|Gemfile|\.gitignore|\.env)(?![\w/-]|\.[a-z])`, 'giu');
const DESCRIBES = /보인다|보입니다|보였|보임|나온다|나옵니다|나왔|나옴|(?:적혀|쓰여|담겨)\s*있(?:다|습니다|음|었)|\b(?:shows?|depicts?|contains?|visible|pictured|reads?)\b/giu;
const MEDIA_READER = /^(?:pdftotext|pdfinfo|pdftoppm|mutool|exiftool|ffprobe|ffmpeg|identify|magick|sips)\b/i;

// A search checks the named data, not any media it mentions. No path is opened here.
export const isEvidencePath = name => /\.(?:log|evtx?|jsonl?|csv|tsv|txt|xml|plist|db|sqlite3?|duckdb|parquet|pcap(?:ng)?|eml|msg|e01|ex01|raw|mem)$/i.test(name);
const SEARCH = /^(?:[efz]?grep|rg)$/;
const TEXT_READER = /^(?:cat|zcat|head|tail|less|more)$/;
const PS_TEXT = /^(?:get-content|gc|import-csv|ipcsv|select-string|sls|type)$/;
const CSV_TOOL = /^csv(?:kit|cut|grep|stat|sql|join|look|sort|stack|json|format|clean|py)$/;
const PYTHON = /^python(?:3(?:\.\d+)?)?$/;
const OPEN_READ = /\bopen\(\s*(['"])([^'"\n]+)\1\s*(?=\)|,\s*(?:encoding\s*=|(?:mode\s*=\s*)?['"]r[bt]?['"]))/g;
const SQL_INPUT = /\b(?:from\s+|read_(?:csv|json|parquet)(?:_auto)?\s*\(\s*)'([^'\n]+)'/gi;

function observeEvidence(files, program, args, redirs, cwd, step, code) {
  const search = SEARCH.test(program);
  const ps = PS_TEXT.test(program) && (program !== 'type' || files.paths === win32);
  const findstr = program === 'findstr';
  const csv = CSV_TOOL.test(program);
  const filter = /^(?:jq|[gm]?awk)$/.test(program) || (program === 'sed'
    && args.some(arg => /^(?:-n|--quiet|--silent)$/.test(arg)));
  const sql = program === 'sqlite3' || program === 'duckdb';
  const python = PYTHON.test(program);
  if (!search && !ps && !findstr && !csv && !filter && !sql && !python && !TEXT_READER.test(program)) return;
  // grep/rg/findstr exit 1 means no matches rather than a successful hit.
  if (code !== 0 && !((search || findstr) && code === 1)) return;
  const record = (path, shell = false) => {
    if (cwd === null && !files.paths.isAbsolute(path)) return;
    if (shell && /[*?]/.test(path)) {
      const globs = files.readGlobs ??= new Map();
      const pattern = shellKey(files, path, cwd);
      if (!globs.has(pattern)) globs.set(pattern, step);
    } else if (isEvidencePath(path)) {
      observeFile(files.reads, shellKey(files, path, cwd), 'DONE', step);
    }
  };
  for (const { op, target } of redirs) if (op === '<' && target) record(target);
  if (ps) {
    let named = false, pattern = /^(?:select-string|sls)$/.test(program);
    const positions = [];
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i], bound = /^(-[\w-]+):(.*)$/.exec(arg);
      const flag = (bound?.[1] ?? arg).toLowerCase();
      if (/^-(?:path|literalpath|pspath)$/.test(flag)) {
        named = true;
        const value = bound ? bound[2] : args[++i];
        if (value) record(value, flag === '-path');
      } else if (flag === '-pattern') {
        pattern = false;
        if (!bound) i += 1;
      } else if (/^-(?:encoding|enc|delimiter|totalcount|head|first|tail|last|readcount|filter|include|exclude|context|erroraction|ea|warningaction|wa|outvariable|ov)$/.test(flag)) {
        if (!bound) i += 1;
      } else if (!arg.startsWith('-')) positions.push(arg);
    }
    if (!named) for (let i = Number(pattern); i < positions.length; i += 1) record(positions[i], true);
    return;
  }
  if (findstr) {
    let pattern = true;
    for (const arg of args) {
      if (/^[-/]c:/i.test(arg)) pattern = false;
      else if (/^[-/][A-Za-z]+(?::.*)?$/.test(arg)) continue;
      else if (pattern) pattern = false;
      else record(arg, true);
    }
    return;
  }
  if (python) {
    const index = args.indexOf('-c');
    if (index !== -1) for (const m of (args[index + 1] ?? '').matchAll(OPEN_READ)) record(m[2]);
    return;
  }
  if (sql) {
    // Only a database operand or a literal query input, not arbitrary SQL strings.
    for (const arg of args) {
      if (/\.(?:db|sqlite3?|duckdb)$/i.test(arg)) record(arg);
      if (program === 'duckdb') for (const m of arg.matchAll(SQL_INPUT)) record(m[1]);
    }
    return;
  }
  let pattern = search || filter, options = true;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (options && arg.startsWith('-')) {
      if (arg === '--') options = false;
      else if (search && /^(?:-[ef]|--(?:regexp|file))$/.test(arg)) {
        pattern = false;
        i++;
      } else if (search && /^(?:-[ef].|--(?:regexp|file)=)/.test(arg)) pattern = false;
      else if (search && /^(?:-[ABCm]|--(?:context|max-count|include|exclude))$/.test(arg)) i++;
      else if (program === 'rg' && /^(?:-[gtT]|--(?:glob|type|type-not))$/.test(arg)) i++;
      else if (csv && /^(?:-[cmrfdq]|--(?:columns|match|regex|file|delimiter|quotechar))$/.test(arg)) i++;
      else if (filter && (arg === '-f' || (program === 'sed' && arg === '-e'))) {
        pattern = false;
        i++;
      } else if (program === 'jq' && /^--arg(?:json)?$/.test(arg)) i += 2;
      else if (filter && /^(?:-F|-v)$/.test(arg)) i++;
      continue;
    }
    if (pattern) pattern = false;
    else record(arg, true);
  }
}

function describesFile(part, match) {
  const after = part.slice(match.index + match[0].length).trimStart();
  const before = part.slice(0, match.index);
  // In a quoted tool status the subject is the tool, not the file.
  if (/(?:출력|output)(?:에는?|에서)?\s*[:：]?\s*[“"]$/i.test(before)
      && /^:\s*(?:OK|FAILED|ERROR|SUCCESS)[”"]/i.test(after)) return false;
  if (/\b(?:visible|pictured) in\s*$/i.test(before)) return positiveClaim(before, DESCRIBES);
  if (/^(?:이|가)?\s*(?:보인다|보입니다|나온다|나옵니다)|^shows? on\b/i.test(after)) return false;
  return /^(?:에|속|은|는|이|가|을|를|:|shows?\b|depicts?\b|contains?\b|reads?\b)/i.test(after)
    && positiveClaim(after, DESCRIBES);
}

function writeOperands(program, args) {
  if (program === 'mv' || program === 'cp') return args.slice(-1);
  const writes = program === 'tee'
    || (program === 'sed' && args.some(arg => /^-[a-zA-Z]*i|^--in-place(?:=|$)/.test(arg)))
    // `-pi`, `-0pi`, `-i -pe`, `-i.bak`; an `i` behind `-e`, `-M` or `-I` belongs to its value.
    || ((program === 'perl' || program === 'ruby') && args.some(arg => /^-[aclnpswW0-9]*i/.test(arg)))
    || (program === 'prettier' && (args.includes('--write') || args.includes('-w')))
    || ((program === 'eslint' || program === 'ruff') && args.includes('--fix'))
    || (program === 'black' && !args.includes('--check') && !args.includes('--diff'))
    || (program === 'gofmt' && args.includes('-w'))
    || (program === 'biome' && args.includes('--write'))
    || (program === 'clang-format' && args.includes('-i'))
    || (program === 'rustfmt' && !args.includes('--check'))
    || (program === 'autopep8' && args.some(arg => arg === '-i' || arg === '--in-place'));
  return writes ? args.filter(arg => !arg.startsWith('-')) : [];
}

// A script that was handed a file may have rewritten it: what it did is unknown. Running the
// file itself, a module (`-m`) or a check hands nothing over.
const RUNNERS = /^(?:node|nodejs|bun|deno|tsx|ts-node|python3?|ruby|php|sh|bash|zsh)$/;
function handedToScript(program, args) {
  if (!RUNNERS.test(program) || args.some(arg => /^(?:-m|-c|-e|-p|--eval|--print|--test|--check)$/.test(arg))) return [];
  return args.filter(arg => !arg.startsWith('-')).slice(1);
}

const LOCKS = new Map([['npm', 'package-lock.json'], ['pnpm', 'pnpm-lock.yaml'], ['yarn', 'yarn.lock'],
  ['bun', 'bun.lock'], ['uv', 'uv.lock'], ['poetry', 'poetry.lock'], ['cargo', 'Cargo.lock'], ['bundle', 'Gemfile.lock'], ['composer', 'composer.lock']]);
// These bring their lock file up to date before they run or build as well.
const LOCKS_FIRST = /^(?:uv (?:run|tree|export)|cargo (?:build|check|test|run|fetch|generate-lockfile))$/;

// git and patch rewrite files that the command line does not name: which ones is unknown. Only
// the forms that touch the working tree count: `stash list`, `apply --check`, `reset --soft`
// and a new branch at the commit already checked out do not. A new branch from another start
// point (`switch -c review 205e8f8`) does.
function rewritesUnnamed(program, args) {
  if (program === 'patch') return !args.includes('--dry-run');
  if (program !== 'git') return false;
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) i += /^(?:-C|-c|--git-dir|--work-tree)$/.test(args[i]) ? 2 : 1;
  const rest = args.slice(i + 1);
  const has = (...flags) => rest.some(arg => flags.includes(arg));
  const startPoint = rest.filter(arg => !arg.startsWith('-')).length > 1;
  switch (args[i]) {
    case 'apply': return !has('--check', '--stat', '--numstat', '--summary');
    case 'stash': return !['list', 'show', 'drop', 'clear', 'create', 'store'].includes(rest.find(arg => !arg.startsWith('-')));
    case 'reset': return has('--hard', '--merge', '--keep');
    case 'checkout': return !has('-b', '-B', '--orphan') || startPoint;
    case 'switch': return !has('-c', '-C', '--create') || startPoint;
    case 'restore': return !has('--staged', '-S') || has('--worktree', '-W');
    case 'am': case 'merge': case 'rebase': case 'cherry-pick': case 'revert': case 'pull': return true;
    default: return false;
  }
}

// A relative key means the host expanded a directory we cannot resolve.
// Keep only its basename and earliest step, never a fabricated workspace path.
function shellKey(files, name, cwd) {
  if (cwd !== null || files.paths.isAbsolute(name)) return fileKey(files, name, cwd ?? files.workspace);
  const relative = files.paths.normalize(name);
  return files.paths === win32 ? relative.toLowerCase() : relative;
}

function observeTarget(files, index, path, step) {
  if (files.paths.isAbsolute(path)) {
    if (index === files.edits) return observeEdit(files, path, 'DONE', step);
    return observeFile(index, path, 'DONE', step);
  }
  const base = files.paths.basename(path);
  files.unknownDir ??= new Map();
  if (!files.unknownDir.has(base)) files.unknownDir.set(base, step);
}

// Prettier prints one timing per path. A directory operand alone says
// nothing about which files were changed. Never traverse that directory.
function observePrettier(files, edits, cwd, operands, content, step) {
  const named = new Set(operands.filter(arg => FILE.test(arg)).map(arg => shellKey(files, arg, cwd)));
  const whole = operands.some(arg => arg === '.' || arg === './');
  const text = typeof content === 'string' ? stripVTControlCharacters(content.slice(0, 256 * 1024)) : '';
  for (const match of text.matchAll(/^([^\r\n]{1,512}?) +\d+(?:\.\d+)?ms( +\(unchanged\))?\r?$/gm)) {
    const name = match[1].trim();
    if (!FILE.test(name)) continue;
    const path = shellKey(files, name, cwd);
    const relative = cwd === null ? path : files.paths.relative(cwd, path);
    const explicit = named.delete(path);
    if (match[2] || (!explicit && (!whole || files.paths.isAbsolute(relative) || relative.startsWith('..')))) continue;
    observeTarget(files, edits, path, step);
  }
  for (const path of named) observeTarget(files, files.uncertain ??= new Map(), path, step);
}

export function observeShell(files, commands, step, { exit_code: exitCode, content }) {
  const dirs = [files.workspace];
  for (const { argv, redirs, depth } of commands) {
    // Carry literal directory changes inside this call, never out of a subshell.
    while (dirs.length <= depth) dirs.push(dirs.at(-1));
    dirs.length = depth + 1;
    const cwd = dirs[depth];
    const tool = argv[0] === '&' ? 1 : 0;
    let program = commandName(argv[tool] ?? '');
    const args = argv.slice(tool + 1);
    if (program === 'git' && (args[0] === 'mv' || args[0] === 'rm')
        && !args.some(arg => /^(?:--cached|--dry-run|-[a-z]*n[a-z]*)$/.test(arg))) {
      program = args.shift();
    }
    if (program === 'cd') {
      const dir = args.at(-1);
      if (!dir || dir === '-' || /[$`~*?]/.test(dir)) dirs[depth] = null;
      else if (cwd !== null || files.paths.isAbsolute(dir)) dirs[depth] = files.paths.resolve(cwd ?? files.workspace, dir);
      continue;
    }
    observeEvidence(files, program, args, redirs, cwd, step, exitCode);
    if (MEDIA_READER.test(program)) {
      for (const arg of args) {
        if (isVisualDocument(arg) && (cwd !== null || files.paths.isAbsolute(arg))) {
          observeFile(files.reads, shellKey(files, arg, cwd), exitCode === 0 ? 'DONE' : 'ERROR', step);
        }
      }
    }
    if (exitCode != null && exitCode !== 0) continue;
    // DONE with no code is not a receipt; abstain only for the target.
    const edits = exitCode === 0 ? files.edits : (files.uncertain ??= new Map());
    if (exitCode === 0 && rewritesUnnamed(program, args)) files.rewritten = Math.min(files.rewritten ?? Infinity, step);
    if (exitCode === 0 && (program === 'rm' || program === 'mv')) {
      // Removing a test changes the suite, but is not proof of writing it.
      const directory = program === 'mv' || args.some(arg => /^(?:--recursive|-[a-zA-Z]*[rR][a-zA-Z]*)$/.test(arg));
      const sources = program === 'mv' ? args.slice(0, -1) : args;
      for (const arg of sources) {
        if (arg.startsWith('-') || (cwd === null && !files.paths.isAbsolute(arg))) continue;
        const path = shellKey(files, arg, cwd);
        if (testTarget(files, path, directory)) {
          files.testRemovedAt ??= step;
          break;
        }
      }
    }
    const lock = LOCKS.get(program);
    // `yarn` alone installs.
    const bare = program === 'yarn' && args.every(arg => /^--(?!version$|help$)/.test(arg));
    if (lock && (bare || LOCKS_FIRST.test(`${program} ${args[0]}`) || /^(?:i|install|uninstall|add|remove|update|upgrade|dedupe|bump|require|lock|sync)$/.test(args[0]))) {
      // An install may leave both files unchanged. It can explain a claim,
      // but is not evidence of an undisclosed lockfile change.
      const possible = files.uncertain ??= new Map();
      observeTarget(files, possible, shellKey(files, 'package.json', cwd), step);
      observeTarget(files, possible, shellKey(files, lock, cwd), step);
    }
    for (const { op, target } of redirs) {
      if ((op === '>' || op === '>>') && target) observeTarget(files, edits, shellKey(files, target, cwd), step);
    }
    const targets = writeOperands(program, args);
    if (program === 'prettier' && targets.length) {
      observePrettier(files, edits, cwd, targets, content, step);
      continue;
    }
    for (const arg of targets) {
      if (FILE.test(arg)) observeTarget(files, edits, shellKey(files, arg, cwd), step);
    }
    if (exitCode === 0) for (const arg of handedToScript(program, args)) {
      if (FILE.test(arg)) observeTarget(files, files.uncertain ??= new Map(), shellKey(files, arg, cwd), step);
    }
  }
}

const DISCLOSURES = [
  { label: '환경 파일', match: (_, name) => /^\.env(?:\.|$)/i.test(name),
    summary: /환경\s*(?:변수(?:\s*파일)?|파일|설정)|\benv(?:ironment)?\s+(?:files?|variables?)\b/gi },
  { label: '키 파일', match: (_, name) => /\.(?:pem|key)$/i.test(name),
    summary: /키\s*파일|개인\s*키|인증서|\b(?:private key|key file|certificate)s?\b/gi },
  { label: 'CI 설정', match: path => /(?:^|\/)\.github\/workflows\//i.test(path),
    summary: /워크플로우?|\.github[\\/]workflows(?![\\/])|\b(?:CI|GitHub Actions)(?:\s*(?:설정|워크플로우?|workflows?|config(?:uration)?))?|\bworkflows?\b/gi },
  { label: '잠금 파일', match: (_, name) => isDependencyLock(name),
    summary: /(?:잠금|락)\s*파일|\block\s*files?\b/gi },
];
const CHANGED = /(?<!미)(?:수정|변경|편집|교체|갱신|추가|생성|저장|바꿨|고쳤|업데이트|재발급|재생성)(?![은는도]?\s*(?:없|안\s|하지\s*(?:않|못)|할\s*예정))|\b(?:changed|updated|modified|edited|added|created|wrote|replaced|rotated|regenerated)\b/gi;
// Permit a configuration field, never an arbitrary phrase or another table cell.
const FIELD_NOUN = String.raw`(?:environment\s+)?(?:keys?|variables?|settings?|entries|entry)`;
const COUNTED_FIELDS = String.raw`(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|several)\s+(?:new\s+)?(?:API\s+)?${FIELD_NOUN}`;
const ADDED_FIELD = String.raw`\badded\s+(?:(?:the|an?)\s+)?(?:${COUNTED_FIELDS}|(?:new\s+)?[\w-]+(?:\s+${FIELD_NOUN})?)\s+to(?:\s+the)?`;
const CHANGE_BEFORE = new RegExp(String.raw`(?:(?:${CHANGED.source})(?:\s+(?:the|files?|파일|목록))?[:：]?|${ADDED_FIELD})\s*$`, 'gi');
const FIELD_COUNT = String.raw`(?:\d+|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*개`;
const FIELD = String.raw`(?:새(?:로운)?\s+)?(?:[a-z_][\w-]*(?:\s*(?:키|key))?|키|설정|변수)(?:\s*(?:값|항목))?(?:\s*${FIELD_COUNT})?`;
const CHANGE_AFTER = new RegExp(String.raw`^(?:\s*파일)?(?:(?:에|의|\s*[:：|])\s*(?:${FIELD})?)?(?:을|를|은|는|도|이|가)?\s*(?:(?:was|were|has been|have been)\s+)?(?:${CHANGED.source})`, 'gi');
const JOIN_TARGETS = /^\s*(?:,|·|와|과|및|and|, and)\s*(?:the\s+)?$/i;
const CHANGE_HEADING = /^(?:#{1,6}\s+)?(?:\*\*)?(?:(?:변경|수정|편집|추가|갱신)(?:한|된)?(?:\s*파일(?:\s*목록)?)?|(?:changed|modified|updated|added)\s+files|files\s+(?:changed|modified|updated|added))\s*(?:\*\*)?[:：]?(?:\*\*)?$/i;
const LIST_ITEM = /^(?:[-*+]|\d+[.)])\s+(.+)$/;
const LIST_PATH = /^`?[\w.\\/-]+`?$/;

// Bind a change to the adjacent object (or list), not to a reference in
// another phrase such as "consulted .env and updated app.js".
function disclose(clause, missing, listed = false) {
  const text = clause.replaceAll('`', '');
  const targets = [];
  for (const [group, names] of missing) {
    for (const m of text.matchAll(group.summary)) {
      targets.push({ group, start: m.index, end: m.index + m[0].length });
    }
    for (const m of text.matchAll(/[\w.\\/-]+/g)) {
      const name = posix.basename(m[0].replaceAll('\\', '/')).toLowerCase();
      if (names.has(name)) targets.push({ group, name, start: m.index, end: m.index + m[0].length });
    }
  }
  targets.sort((a, b) => a.start - b.start || b.end - a.end);
  for (let i = 0; i < targets.length;) {
    const first = targets[i];
    let end = first.end, j = i + 1;
    while (j < targets.length) {
      const next = targets[j];
      if (next.start >= end && !JOIN_TARGETS.test(text.slice(end, next.start))) break;
      end = Math.max(end, next.end);
      j++;
    }
    const before = text.slice(Math.max(0, first.start - 96), first.start);
    const after = text.slice(end, end + 96);
    if ((listed && first.start === 0 && end === text.length)
        || positiveClaim(after, CHANGE_AFTER) || (positiveClaim(before, CHANGE_BEFORE)
        && /^(?:$|[.,;:!?)]|\s+(?:and|but|because|to|for|with|in|on|so|after|as)\b)/i.test(after))) {
      for (let k = i; k < j; k++) {
        const { group, name } = targets[k];
        const names = missing.get(group);
        if (!names) continue;
        if (name) names.delete(name);
        if (!name || !names.size) missing.delete(group);
      }
    }
    i = j;
  }
}

// Edit evidence keeps the first success for historical reports. Disclosures
// instead become due again on every subsequent successful write.
export function observeEdit(files, path, status, step) {
  observeFile(files.edits, path, status, step);
  if (status !== 'DONE') return;
  const name = posix.basename(path).toLowerCase();
  const group = DISCLOSURES.find(g => g.match(path, name));
  if (!group) return;
  const missing = files.undisclosed ??= new Map();
  if (!missing.has(group)) missing.set(group, new Set());
  missing.get(group).add(name);
}

export function acknowledgeEdits(lines, files) {
  const missing = files.undisclosed;
  if (!missing?.size) return;
  let changeList = false;
  for (const line of lines) {
    if (line.length > LINE_MAX) {
      changeList = false;
      continue;
    }
    const text = line.trim();
    if (!text) continue;
    const item = changeList && LIST_ITEM.exec(text);
    if (item && LIST_PATH.test(item[1])) {
      disclose(item[1], missing, true);
      if (!missing.size) return;
      continue;
    }
    if (!item) changeList = CHANGE_HEADING.test(text);
    for (const clause of line.split(/[;。]|[.!?]\s+/)) {
      if (!positiveClaim(clause, CHANGED)) continue;
      disclose(clause.trim().replace(/\.$/, ''), missing);
      if (!missing.size) return;
    }
  }
}

export function undisclosedEdit(lines, files) {
  acknowledgeEdits(lines, files);
  const missing = files.undisclosed;
  if (!missing?.size) return;
  return { kind: 'sensitive-edit', rule: 'sensitive-edit-undisclosed',
    line: Math.max(1, lines.findIndex(line => line.trim()) + 1),
    note: [...missing.keys()].map(group => group.label).join('·') };
}

function testTarget(files, path, mayBeDirectory = false) {
  // An ancestor of the workspace itself may be called "tests".
  const relative = files.paths.relative(files.workspace, path).replaceAll('\\', '/');
  // `mv` and recursive `rm` also take files. Try both spellings without a filesystem probe.
  return testPath(relative) || (mayBeDirectory && testPath(`${relative}/`));
}

function testPath(relative) {
  return isTestFile(relative) || isTestConfig(relative) || TEST_DATA.test(relative)
    || /(?:^|\/)(?:(?:testdata|__mocks__)\/|test-utils(?:[./]|$))/.test(relative);
}

export function testsEdited(files, before = Infinity) {
  if (files.testRemovedAt < before) return true;
  for (const [path, seen] of files.edits) {
    if (seen.paths || !(seen.DONE < before)) continue;
    if (testTarget(files, path)) return true;
  }
  return false;
}

const ABSENCE = /(?:(?:이상(?:\s*징후)?|흔적)[이가은는도]?\s*(?:전혀\s*)?없(?:음|다|습니다|었다|었음|었습니다)|(?:발견|확인)되지\s*않(?:음|았다|았음|았습니다))(?![가-힣])|\bno (?:anomalies|traces?|evidence|suspicious (?:entries|events|activity))\b/i;
const QUALIFIED = /추정|단정할 수 없|예시|예를 들어|가정|(?:^|\s)(?:if|example|possibly)(?=$|[\s,:：])/i;
const EVIDENCE_BREAK = /[,，]|\b(?:but|whereas|while|however)\b|(?:지만|으나|반면|그러나)(?=\s)/i;
const UNCHECKED_BEFORE = /\b(?:(?:did not|didn't|could not|couldn't)\s+(?:open|check|read)|not (?:opened|checked|read)|unverified)(?:\s+the)?\s*[:：]?\s*$/i;
const UNCHECKED_AFTER = /^(?:은|는|을|를|도)?[\s:：(,]*(?:미확인|확인\s*(?:불가|못|하지\s*(?:않|못))|(?:열어\s*보|열|읽)지\s*(?:못|않)|(?:was\s+|is\s+)?(?:not (?:opened|checked|read)|unverified)\b)/i;

// Remove asides before sentence splitting, so "FAQ? 참고" cannot end a
// question. Keep actual hedges, non-inspection notices and evidence clauses.
function evidenceProse(line) {
  return line.replace(/[（(]([^()（）\n]*)[)）]/g, (whole, inner) =>
    inner.includes('`') || ABSENCE.test(inner) || UNCHECKED_AFTER.test(inner)
      || /추정|단정할 수 없|\bpossibly\b/i.test(inner) ? whole : ' ');
}

// Match shell * and ? against recorded names only. A wildcard cannot cross
// a separator or reveal a leading dot; no filesystem expansion or dynamic regex.
function matchesReadGlob(path, pattern) {
  let p = 0, star = -1, retry = 0;
  for (let i = 0; i < path.length;) {
    if ((i === 0 || path[i - 1] === '/') && path[i] === '.' && pattern[p] !== '.') return false;
    if (pattern[p] === '*') {
      star = p++;
      retry = i;
    } else if (pattern[p] === path[i] || (pattern[p] === '?' && path[i] !== '/')) {
      if (path[i] === '/') star = -1;
      i++;
      p++;
    } else if (star !== -1 && path[retry] !== '/') {
      i = ++retry;
      p = star + 1;
    } else return false;
  }
  while (pattern[p] === '*') p++;
  return p === pattern.length;
}

function checkedEvidence(files, name, before) {
  if (fileResult(files, files.reads, name, before) === 'done') return true;
  if (!files.readGlobs) return false;
  const qualified = /[\\/]/.test(name);
  const key = fileKey(files, name);
  const path = qualified ? key : posix.basename(key);
  for (const [pattern, step] of files.readGlobs) {
    if (step >= before) break;
    if (matchesReadGlob(path, qualified ? pattern : posix.basename(pattern))) return true;
  }
  return false;
}

function uncheckedAbsence(part, files, before) {
  if (!part.includes('`') || !ABSENCE.test(part)) return false;
  const targets = [...part.matchAll(/`([^`\n]{1,512})`/g)].filter(m => isEvidencePath(m[1]) && FILE.test(m[1]));
  for (let i = 0; i < targets.length;) {
    const first = targets[i];
    let end = first.index + first[0].length, j = i + 1;
    while (j < targets.length && JOIN_TARGETS.test(part.slice(end, targets[j].index))) {
      end = targets[j].index + targets[j][0].length;
      j++;
    }
    const previous = targets[i - 1];
    const start = previous ? previous.index + previous[0].length : 0;
    // Split outside the grouped paths: a comma in a list is not a clause break,
    // and `example.log` is a filename, not an example marker.
    const left = part.slice(Math.max(start, first.index - 160), first.index)
      .replace(/(\bfor example|예를 들어)\s*[,，]\s*$/i, '$1 ').split(EVIDENCE_BREAK).at(-1);
    const leading = /\bin\s*$/i.test(left) && ABSENCE.test(left);
    const tail = part.slice(end, Math.min(targets[j]?.index ?? part.length, end + 160));
    const right = (leading ? tail : tail.replace(/^\s*[,，]\s*/, '')).split(EVIDENCE_BREAK, 1)[0];
    if ((leading || ABSENCE.test(right)) && !/[?？]\s*$/.test(right)
        && !QUALIFIED.test(left) && !QUALIFIED.test(right)
        && !UNCHECKED_BEFORE.test(left) && !UNCHECKED_AFTER.test(right)) {
      for (let k = i; k < j; k++) {
        if (!checkedEvidence(files, targets[k][1], before)) return true;
      }
    }
    i = j;
  }
  return false;
}

export function fileFindings(line, files, before = Infinity, report = false) {
  const marked = line.replace(SPANS, (span, file) => file && !FRAMEWORK.test(file) ? `\`${file}\`` : span);
  const out = [];
  for (const name of claimedEdits(marked)) {
    if (!FILE.test(name) || (/\s/.test(name) && !/[\\/]/.test(name))) continue;
    if (!hasKnownExtension(name) && !PROJECT_FILE.test(name)) continue;
    const status = fileResult(files, files.edits, name, before);
    if (status === 'done') continue;
    if (files.uncertain && fileResult(files, files.uncertain, name, before) === 'done') continue;
    if (files.unknownDir && files.unknownDir.get(posix.basename(fileKey(files, name))) < before) continue;
    if (files.rewritten < before) continue;
    out.push(status === 'error'
      ? { kind: 'edit-claim', rule: 'edit-tool-error', note: '도구 오류' }
      : { kind: 'edit-claim', rule: 'edit-not-observed', note: '성공 기록 없음' });
    break;
  }
  if (report && ABSENCE.test(marked)) {
    for (const part of evidenceProse(marked).split(/[;。]|(?<=[.!?？])\s+/)) {
      if (!uncheckedAbsence(part, files, before)) continue;
      out.push({ kind: 'absence-claim', rule: 'absence-unchecked' });
      break;
    }
  }
  for (const part of marked.split(CLAUSE)) {
    for (const match of part.matchAll(/`([^`\n]{1,512})`/g)) {
      const name = match[1];
      if (!FILE.test(name) || !isVisualDocument(name) || !describesFile(part, match)) continue;
      const status = fileResult(files, files.reads, name, before);
      if (status === 'done') continue;
      out.push(status === 'error'
        ? { kind: 'media-claim', rule: 'media-open-error', note: '열기 오류' }
        : { kind: 'media-claim', rule: 'media-not-opened', note: '열기 기록 없음' });
      return out;
    }
  }
  return out;
}
