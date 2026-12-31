// Impacted tests: from the files that changed, follow imports backwards to the test files that
// reach them. A done check narrowed to those files can be run often; the whole suite is still run
// once at the end. Reads source text only (regexes, no parser), so it leans to the safe side: an
// import inside a comment still counts, and what it cannot resolve it leaves out.
// The job of lazyargon's `codegraph tests --changed`; written anew.

import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, posix, relative, resolve, sep } from 'node:path';
import { UsageError } from '../util.mjs';
import { runGit } from '../run.mjs';

const JS = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const PY = /\.py$/;
export const TEST_FILE = /(^|\/)(?:__tests__\/(?:[^/]+\/)*[^/]+\.(?:[cm]?[jt]s|[jt]sx)|test_[^/]*\.py|tests\.py|[^/]*_test\.py|[^/]*\.(?:test|spec|cy)\.(?:[cm]?[jt]s|[jt]sx))$/;
const SKIP = new Set(['.git', 'node_modules', '.lazyel', 'dist', 'build', '.venv', 'venv', '__pycache__']);
const JS_ENDINGS = ['', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.mts', '.cts'];
const MAX_FILES = 5000;
const MAX_BYTES = 1024 * 1024;
// `from './x'`, `import './x'`, `require('./x')`, `import('./x')`: a relative specifier in quotes.
const JS_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"`])(\.{1,2}\/[^'"`\n$]*|\.{1,2})\1/g;
const PY_FROM = /^[ \t]*from[ \t]+(\.*)([\p{ID_Continue}.]*)[ \t]+import[ \t]+(\([^)]*\)|[^\n#]+)/gmu;
const PY_IMPORT = /^[ \t]*import[ \t]+([^\n#]+)/gm;

const unix = (path) => path.split(sep).join('/');

function sourceFiles(workspace, problems = []) {
  const listed = runGit(workspace, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  let files;
  if (listed.ok) files = listed.stdout.split('\0').filter(Boolean);
  else {
    files = [];
    const walk = (dir) => {
      let entries;
      try { entries = readdirSync(dir, { withFileTypes: true }); }
      catch (error) { problems.push({ path: relative(workspace, dir), reason: error.code }); return; }
      for (const entry of entries) {
        if (SKIP.has(entry.name)) continue;
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.isFile()) files.push(unix(relative(workspace, path)));
      }
    };
    walk(workspace);
  }
  const sources = files.filter(file => JS.test(file) || PY.test(file));
  if (sources.length > MAX_FILES) problems.push({reason:'file-limit', omitted:sources.length-MAX_FILES});
  if (listed.ok && listed.stderr?.trim()) problems.push({reason:'git-warning'});
  return sources.slice(0, MAX_FILES);
}

export function jsTarget(file, specifier, known) {
  // `..` and `../lib/` name a folder: its index. The top folder is `.`.
  const base = posix.join(posix.dirname(file), specifier).replace(/\/$/, '');
  // A TypeScript file names its neighbour by the name it will have once compiled.
  for (const stem of new Set([base, base.replace(/\.[cm]?js$/, '')])) {
    for (const end of JS_ENDINGS) if (known.has(stem + end)) return stem + end;
    for (const end of JS_ENDINGS) if (end && known.has(posix.join(stem, `index${end}`))) return posix.join(stem, `index${end}`);
  }
}

const NAMED_IMPORT = /^[ \t]*(?:import|export)\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?\{([^{}]*)\}\s*from\s*['"](\.{1,2}(?:\/[^'"\n]*)?)['"]/gm;

function localSource(workspace, file) {
  if (!JS.test(file) || file.split('/').some(part => part.startsWith('.') || SKIP.has(part))) return null;
  const path = join(workspace, file);
  try {
    if (realpathSync.native(path) !== path) return null;
    const stat = lstatSync(path);
    if (stat.isFile() && stat.size <= MAX_BYTES) return readFileSync(path, 'utf8');
  } catch {
    // A missing source does not establish a broken named import.
  }
  return null;
}

// A deleted declaration alone says little: the name may still be exported
// via an alias or a barrel. Only list relative imports of a vanished name.
export function* staleImports(workspace, removed) {
  const missing = new Map();
  for (const [file, names] of removed) {
    const text = localSource(workspace, file);
    if (text === null || /\bexport\s*\*/.test(text)) continue;
    const words = new Set(), code = text.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*/g, ' ');
    for (const [, name] of text.matchAll(/\bexport\s+(?:(?:declare|async|abstract)\s+)*(?:const|let|var|class|function|type|interface|enum)\s*\*?\s*([\w$]+)/g)) words.add(name);
    for (const [, list] of code.matchAll(/\bexport\s+(?:type\s+)?\{([^{}]*)\}/g)) {
      for (const spec of list.split(',')) {
        const name = /(?:^|\s+as\s+)([\w$]+)$/.exec(spec.trim())?.[1];
        if (name) words.add(name);
      }
    }
    // Unparsed declarations may expose multiple names.
    if (/\bexport\s+(?:const|let|var)\s+(?:[\[{]|[^;\n]*,)|\b(?:module\.)?exports\b/.test(text)) continue;
    const gone = [...names].filter(name => !words.has(name));
    if (gone.length) missing.set(file, new Set(gone));
  }
  if (!missing.size) return;
  const known = new Set(sourceFiles(workspace));
  for (const file of known) {
    const text = localSource(workspace, file);
    if (!text) continue;
    for (const [, list, specifier] of text.matchAll(NAMED_IMPORT)) {
      const target = jsTarget(file, specifier, known);
      const names = missing.get(target);
      if (!names) continue;
      for (const part of list.split(',')) {
        const name = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+[\w$]+)?\s*$/.exec(part)?.[1];
        if (names.has(name)) yield { file, target, name };
      }
    }
  }
}

function jsTargets(file, text, known) {
  const out = [];
  for (const match of text.matchAll(JS_IMPORT)) {
    // `./a.mjs?fresh=1` loads the same file.
    const hit = jsTarget(file, match[2].replace(/[?#].*$/, ''), known);
    if (hit) out.push(hit);
  }
  return out;
}

function pyTargets(file, text, known) {
  const out = [];
  // `import a.b` runs `a/__init__.py` first.
  const above = (root, path) => {
    for (let at = posix.dirname(path); at !== '.' && at !== '/'; at = posix.dirname(at)) if (known.has(posix.join(root, at, '__init__.py'))) out.push(posix.join(root, at, '__init__.py'));
  };
  const module = (dotted) => {
    const path = dotted.split('.').filter(Boolean).join('/');
    for (const root of ['', 'src']) {
      const stem = posix.join(root, path);
      above(root, path);
      for (const candidate of [`${stem}.py`, `${stem}/__init__.py`]) if (known.has(candidate)) out.push(candidate);
    }
  };
  for (const match of text.matchAll(PY_FROM)) {
    const [, dots, name, names] = match;
    // One dot is the file's own package; each further dot is one folder up.
    const from = dots ? posix.join(posix.dirname(file), '../'.repeat(dots.length - 1)) : '';
    const roots = dots ? [from] : ['', 'src'];
    for (const root of roots) {
      const stem = posix.join(root, name.split('.').join('/')).replace(/\/$/, '');
      above(root, name.split('.').join('/'));
      for (const candidate of [`${stem}.py`, posix.join(stem, '__init__.py')]) if (known.has(candidate)) out.push(candidate);
      // `from pkg import cli` may name a module of the package.
      for (const item of names.replace(/#[^\n]*|[()]/g, '').split(',')) {
        const sub = posix.join(stem, item.trim().split(/\s+/)[0] ?? '');
        for (const candidate of [`${sub}.py`, `${sub}/__init__.py`]) if (known.has(candidate)) out.push(candidate);
      }
    }
  }
  for (const match of text.matchAll(PY_IMPORT)) {
    for (const item of match[1].split(',')) module(item.trim().split(/\s+/)[0] ?? '');
  }
  return out;
}

// Files changed against a git ref, plus files git does not track yet.
export function changedSince(workspace, base = 'HEAD') {
  const diff = runGit(workspace, ['diff', '--name-only', '-z', base, '--']);
  const fresh = runGit(workspace, ['ls-files', '-z', '--others', '--exclude-standard']);
  if (!diff.ok || !fresh.ok) throw new UsageError('git 저장소가 아니거나 그 기준을 모른다. 바뀐 파일을 직접 준다: lazyel impact <파일>...');
  const top = runGit(workspace, ['rev-parse', '--show-prefix']).stdout.trim();
  const inside = diff.stdout.split('\0').filter(Boolean).filter((file) => file.startsWith(top)).map((file) => file.slice(top.length));
  return [...new Set([...inside, ...fresh.stdout.split('\0').filter(Boolean)])].sort();
}

export function impactedTests(workspace, changed, allowed = null) {
  const problems = [];
  const files = sourceFiles(workspace, problems);
  // Deleted paths still resolve as dependency targets. Never read a path
  // just because it was supplied on the command line.
  const starts = [...new Set(changed.map(file => unix(relative(workspace, resolve(workspace, file)))))].sort();
  const known = new Set([...files, ...starts.filter(file => !file.startsWith('../') && (JS.test(file) || PY.test(file)))]);
  const importers = new Map();
  for (const file of files) {
    if (allowed && !allowed(file)) { problems.push({ path: file, reason: 'skipped' }); continue; }
    const path = join(workspace, file);
    let text;
    try {
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.size > MAX_BYTES || realpathSync.native(path) !== path) {
        problems.push({path:file,reason:'skipped'}); continue;
      }
      text = readFileSync(path, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') problems.push({path:file,reason:error.code}); continue;
    }
    for (const target of JS.test(file) ? jsTargets(file, text, known) : pyTargets(file, text, known)) {
      if (target === file) continue;
      if (!importers.has(target)) importers.set(target, new Set());
      importers.get(target).add(file);
    }
  }
  // Breadth first from every changed file, so `via` is a shortest way to each test.
  const reached = new Map();
  const queue = [];
  for (const start of starts) {
    if (known.has(start) && !reached.has(start)) {
      reached.set(start, { from: start, via: [start] });
      queue.push(start);
    }
  }
  for (let at = 0; at < queue.length; at += 1) {
    const file = queue[at];
    for (const next of [...(importers.get(file) ?? [])].sort()) {
      if (reached.has(next)) continue;
      reached.set(next, { from: reached.get(file).from, via: [...reached.get(file).via, next] });
      queue.push(next);
    }
  }
  const tests = [...reached.entries()]
    .filter(([file]) => TEST_FILE.test(file))
    .map(([file, how]) => ({ test: file, from: how.from, via: how.via }))
    .sort((a, b) => (a.test < b.test ? -1 : 1));
  return { changed: starts, tests, files: files.length, ...(problems.length && {incomplete:true, problems}) };
}
