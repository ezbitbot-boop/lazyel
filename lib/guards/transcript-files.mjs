// Compare names only. Neither an answer nor a transcript authorizes opening a path.
import { posix, win32 } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { pathsOf, sourceIdentity } from './path-identity.mjs';
import { CLAUSE, URL_SPAN } from './transcript-text.mjs';
import { claimedEdits } from './artifacts.mjs';
import { positiveClaim } from './claims.mjs';
import { commandName } from './destructive.mjs';
import { hasKnownExtension, isVisualDocument } from '../filekind.mjs';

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

function describesFile(part, match) {
  const after = part.slice(match.index + match[0].length).trimStart();
  const before = part.slice(0, match.index);
  if (/\b(?:visible|pictured) in\s*$/i.test(before)) return positiveClaim(before, DESCRIBES);
  if (/^(?:이|가)?\s*(?:보인다|보입니다|나온다|나옵니다)|^shows? on\b/i.test(after)) return false;
  return /^(?:에|속|은|는|이|가|을|를|:|shows?\b|depicts?\b|contains?\b|reads?\b)/i.test(after)
    && positiveClaim(after, DESCRIBES);
}

function writeOperands(program, args) {
  if (program === 'mv' || program === 'cp') return args.slice(-1);
  const writes = (program === 'sed' && args.some(arg => /^-[a-zA-Z]*i|^--in-place(?:=|$)/.test(arg)))
    || (program === 'perl' && args.some(arg => /^-[a-z]*pi/.test(arg)))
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

const LOCKS = new Map([['npm', 'package-lock.json'], ['pnpm', 'pnpm-lock.yaml'], ['yarn', 'yarn.lock']]);

// git and patch rewrite files that the command line does not name: which ones is unknown. Only
// the forms that touch the working tree count: `stash list`, `apply --check`, `reset --soft`
// and making a branch do not.
function rewritesUnnamed(program, args) {
  if (program === 'patch') return !args.includes('--dry-run');
  if (program !== 'git') return false;
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) i += /^(?:-C|-c|--git-dir|--work-tree)$/.test(args[i]) ? 2 : 1;
  const rest = args.slice(i + 1);
  const has = (...flags) => rest.some(arg => flags.includes(arg));
  switch (args[i]) {
    case 'apply': return !has('--check', '--stat', '--numstat', '--summary');
    case 'stash': return !['list', 'show', 'drop', 'clear', 'create', 'store'].includes(rest.find(arg => !arg.startsWith('-')));
    case 'reset': return has('--hard', '--merge', '--keep');
    case 'checkout': return !has('-b', '-B', '--orphan');
    case 'switch': return !has('-c', '-C', '--create', '--orphan');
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
  if (files.paths.isAbsolute(path)) return observeFile(index, path, 'DONE', step);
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
    const program = commandName(argv[0] ?? '');
    const args = argv.slice(1);
    if (program === 'cd') {
      const dir = args.at(-1);
      if (!dir || dir === '-' || /[$`~*?]/.test(dir)) dirs[depth] = null;
      else if (cwd !== null || files.paths.isAbsolute(dir)) dirs[depth] = files.paths.resolve(cwd ?? files.workspace, dir);
      continue;
    }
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
    const lock = LOCKS.get(program);
    if (lock && /^(?:i|install|uninstall|add|remove|update|upgrade|dedupe|bump)$/.test(args[0])) {
      observeTarget(files, edits, shellKey(files, 'package.json', cwd), step);
      observeTarget(files, edits, shellKey(files, lock, cwd), step);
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

export function fileFindings(line, files, before = Infinity) {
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
