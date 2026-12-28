// Stub and suppression audit over the lines a run added to source files since it opened: a TODO,
// a "not implemented", an empty catch, a new eslint-disable / @ts-ignore / noqa. Such a line is a
// thing the run did not finish or chose not to check; the report lists it under what was not
// verified. So is a line that answers for a value of the visible tests (test-literals.mjs). Test files are only
// checked here for mocks of changed source modules.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runGit } from '../run.mjs';
import { jsTarget, staleImports } from './impact.mjs';
import { testLiterals } from './test-literals.mjs';
import { DIFF, isTestConfig, isTestFile, isTestText } from './tests-audit.mjs';

const SOURCE_RE = /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|kts|rb|php|cs|c|cc|cpp|h|hpp|swift|sh|bash|zsh|ps1|lua|scala|dart)$/i;
// `critical`: the change says of itself that it is not done or not checked — a path that throws
// "not implemented", an error swallowed whole, a type check switched off. The report does not
// close as 확인됨 over one. The rest (`warn`) is listed for the reader: a note to self, a lint
// exemption.
const RULES = [
  // Raising the error is a stub; catching, importing or defining it is not. Prose about where
  // something is missing (`not implemented in Safari`) and the name of HTTP status 501 are neither.
  ['stub', /^(?!\s*(?:\/\/|#|\/?\*).*implemented (?:in|by|on)\b)(?!.*(?:\b501['"]?\s*:|NOT_IMPLEMENTED\b.*\b501\b)).*not (?:yet )?implemented|\b(?:raise|throw|new)\s+(?:[\w.]+\.)?NotImplemented(?:Error|Exception)\b|unimplemented!\s*\(|todo!\s*\(/i, 'critical'],
  ['stub', /(?:\b(?:throw|raise)\b|\b(?:panic!?|fatalError|\w*(?:Error|Exception))\s*\().*["'`](?:(?:TODO|[Uu]nimplemented)\s*(?:["'`:]|$)|.*(?:미구현|아직 구현되지|구현 예정))/, 'critical'],
  ['stub', /\bUnsupportedOperationException\s*\(\s*"Not supported yet/, 'critical'],
  // A library that ships no types is not an error of this code: only the import line is exempt.
  ['suppress', /@ts-ignore|@ts-nocheck|^(?!\s*(?:import|from)\s).*#\s*type:\s*ignore/, 'critical'],
  ['suppress', /(?<!\.)\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/, 'critical'],
  // Swallowed as well, but often meant to be: listed for the reader.
  ['suppress', /\.catch\s*\(\s*(?:async\s*)?(?:(?:\(\s*\w*\s*\)|\w+)\s*=>|function\s*\w*\s*\(\s*\w*\s*\))\s*\{\s*\}\s*\)|\bexcept\s*(?:\(?\s*(?:Base)?Exception\b[^:]*)?:\s*pass\b/, 'warn'],
  ['stub', /\b(?:TODO|FIXME|XXX)\b/, 'warn'],
  ['suppress', /eslint-disable|@ts-expect-error|#\s*type:\s*ignore|#\s*noqa|#\[allow\(|\/\/\s*nolint|@SuppressWarnings|istanbul ignore|c8 ignore|pragma: no cover/, 'warn'],
];
// Words that mean a stub in one language only: Kotlin's `TODO()` and Scala's `???` throw.
const LANGUAGE_STUB = [[/\.kts?$/, /(?<![\w.])TODO\s*\(\s*(?:"[^"]*"\s*)?\)/], [/\.scala$/, /=\s*\?\?\?/]];
const OPEN_EXCEPT = /^\s*except\s*(?:\(?\s*(?:Base)?Exception\b[^:]*)?:\s*$/;
const OPEN_CATCH = /(?<!\.)\bcatch\s*(?:\([^)]*\))?\s*\{\s*$/;
const MAX = 20;

const JS_BRANCH = /^\s*(?:}\s*)?(?:else\s+)?if\s*\(\s*(?:process\.env\.(?:NODE_ENV\s*===?\s*['"]test['"]|(?:JEST_WORKER_ID|VITEST|NODE_TEST_CONTEXT)\b(?=\s*(?:\)|&&|\|\|)))|['"]test['"]\s*===?\s*process\.env\.NODE_ENV)/;
const PY_BRANCH = /^\s*(?:el)?if\s+(?:['"]pytest['"]\s+in\s+sys\.modules|[^#]*['"]PYTEST_CURRENT_TEST['"])/;

// What a tool wrote says nothing about what the run left undone.
const GENERATED_NAME = /(?:^|\/)(?:dist|vendor|third_party|node_modules)\/|\.min\.[cm]?js$|\.generated\.|_pb2(?:_grpc)?\.py$|\.pb\.go$|\.g\.dart$/;
const GENERATED_LINE = /^(?:\/\/|#) Code generated .* DO NOT EDIT\.$/;
const generated = (file, lines) => GENERATED_NAME.test(file) || lines.slice(0, 10).some((line) => GENERATED_LINE.test(line));

const CLASS_RE = /\bclass\s+(\w+)/;
const METHOD_RE = /\b(?:def|func|fun|function)\s+([\w$]+)|^\s*(?:[\w<>[\],.]+\s+)*(?!(?:if|for|while|switch|catch|with)\b)([\w$]+)\s*\([^()]*\)[^;{]*\{/;
const indentOf = (line) => /^\s*/.exec(line)[0].length;

// Whether line `n` is the body of a method that subclasses are meant to fill in: marked abstract,
// in an abstract class or protocol, or overridden by a class that extends this one.
function abstractMethod(workspace, file, lines, n) {
  let width = Infinity;
  let method = null;
  for (let i = n; i >= 0; i -= 1) {
    const line = lines[i];
    if (!line.trim() || indentOf(line) >= width) continue;
    // The end of a signature written over several lines: its first line is no deeper than this one.
    width = indentOf(line) + Number(/^\s*[)\]]/.test(line));
    const cls = CLASS_RE.exec(line)?.[1];
    if (cls) return Boolean(method) && (/\b(?:ABC|ABCMeta|Protocol|abstract)\b/.test(line) || overridden(workspace, file, lines.join('\n'), cls, method));
    if (method) continue;
    const found = METHOD_RE.exec(line);
    if (!found) continue;
    method = found[1] ?? found[2];
    for (let at = i - 1; at >= 0 && /^\s*@/.test(lines[at]); at -= 1) if (/\b(?:abstractmethod|overload)\b/.test(lines[at])) return true;
  }
  return false;
}

function overridden(workspace, file, text, cls, method) {
  const child = new RegExp(`\\bclass\\s+(?!${cls}\\b)\\w+[^\\n{]*\\b${cls}\\b`);
  const defined = new RegExp(`(?:\\b(?:def|func|fun|function)\\s+|^\\s*(?:\\w+\\s+)*)${method.replaceAll('$', '\\$')}\\s*\\(`, 'm');
  const fills = (source) => {
    const at = source.search(child);
    return at >= 0 && defined.test(source.slice(at));
  };
  if (fills(text)) return true;
  const ext = file.slice(file.lastIndexOf('.'));
  const named = runGit(workspace, ['grep', '--no-color', '--untracked', '-lzwF', '-e', cls, '--', `*${ext}`]);
  return named.ok && named.stdout.split('\0').filter(Boolean).slice(0, 50).some((name) => name !== file && fills(readLines(workspace, name)?.join('\n') ?? ''));
}

function readLines(workspace, name) {
  const path = join(workspace, name);
  if (!existsSync(path)) return null;
  try {
    return readFileSync(path, 'utf8').split(/\r?\n/);
  } catch {
    // Unreadable: nothing to say about it.
    return null;
  }
}

function mockTarget(file, line, changed) {
  if (file.endsWith('.py')) {
    const target = /^\s*(?:@|with\s+)?(?:unittest\.mock\.|mock\.)?patch\(\s*['"]([\w.]+)\.\w+['"]/.exec(line)?.[1];
    if (!target) return;
    const path = target.replaceAll('.', '/');
    return [`${path}.py`, `src/${path}.py`, `${path}/__init__.py`, `src/${path}/__init__.py`].find((name) => changed.has(name));
  }
  const spec = /^\s*(?:jest|vi)\.mock\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]/.exec(line)?.[1];
  if (spec) return jsTarget(file, spec, changed);
}

// `added`: `{ n, text, old }`, the line's index, its text and the lines its hunk replaced.
// `removed`: how often each line was taken out anywhere, so a line that only moved or was
// indented is not a new one.
function hitsIn(workspace, file, added, removed) {
  const out = [];
  const lines = readLines(workspace, file) ?? [];
  if (generated(file, lines)) return out;
  const branch = isTestConfig(file) ? null : file.endsWith('.py') ? PY_BRANCH : /\.[cm]?[jt]sx?$/.test(file) ? JS_BRANCH : null;
  const rules = [
    ...(branch ? [['test-branch', branch, 'critical']] : []),
    ...LANGUAGE_STUB.filter(([ext]) => ext.test(file)).map(([, re]) => ['stub', re, 'critical']),
    ...RULES,
  ];
  for (const { n, text, old } of added) {
    const next = OPEN_CATCH.test(text) || OPEN_EXCEPT.test(text) ? lines.slice(n + 1).find((line) => line.trim()) ?? '' : '';
    const rule = OPEN_CATCH.test(text) && /^\s*\}/.test(next) ? ['suppress', OPEN_CATCH, 'critical']
      : OPEN_EXCEPT.test(text) && /^\s*pass\s*$/.test(next) ? ['suppress', OPEN_EXCEPT, 'warn'] : rules.find(([, re]) => re.test(text));
    if (!rule) continue;
    const [kind, re, severity] = rule;
    const count = removed.get(text.trim()) ?? 0;
    if (count) {
      removed.set(text.trim(), count - 1);
      continue;
    }
    const kept = old.findIndex((line) => re.test(line));
    if (kept >= 0) {
      old.splice(kept, 1);
      continue;
    }
    if (kind === 'stub' && severity === 'critical' && abstractMethod(workspace, file, lines, n)) continue;
    out.push({ file, kind, severity, line: text.trim().slice(0, 100) });
  }
  return out;
}

// `task`: what the person asked for; a value it states is no secret of the tests.
export function auditStubs(workspace, base, touched = null, task = '') {
  if (!base) return [];
  const diff = runGit(workspace, ['-c', 'core.quotePath=false', ...DIFF, '-U0', base, '--']);
  const untracked = runGit(workspace, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (!diff.ok || !untracked.ok) return [];
  const out = [];
  let file = null;
  let hunk = null;
  const added = new Map();
  const removed = new Map();
  const names = new Map();
  for (const line of diff.stdout.split(/\r?\n/)) {
    const head = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (head && !(hunk?.minus || hunk?.plus)) {
      hunk = { minus: Number(head[1] ?? 1), plus: Number(head[3] ?? 1), n: Number(head[2]) - 1, old: [] };
      continue;
    }
    if (!hunk?.minus && !hunk?.plus) {
      // A name with a space in it ends in a tab. A deleted file has only its old name.
      const name = /^(?:\+\+\+|---) [ab]\/(.*?)\t?$/.exec(line)?.[1];
      if (name !== undefined) file = name;
      continue;
    }
    const text = line.slice(1);
    const seen = !touched || touched.has(file);
    if (line.startsWith('-')) {
      hunk.minus -= 1;
      if (!seen) continue;
      hunk.old.push(text);
      removed.set(text.trim(), (removed.get(text.trim()) ?? 0) + 1);
      const name = /^\s*export\s+(?:async\s+)?(?:const|let|var|class|function)\s+([\w$]+)/.exec(text)?.[1];
      if (name) {
        if (!names.has(file)) names.set(file, new Set());
        names.get(file).add(name);
      }
    } else if (line.startsWith('+')) {
      hunk.plus -= 1;
      if (!seen) continue;
      if (!added.has(file)) added.set(file, []);
      added.get(file).push({ n: hunk.n, text, old: hunk.old });
      hunk.n += 1;
    }
  }
  const loose = untracked.stdout.split('\0').filter(Boolean);
  for (const name of loose) {
    if (touched && !touched.has(name)) continue;
    const lines = readLines(workspace, name);
    if (lines) added.set(name, lines.map((text, n) => ({ n, text, old: [] })));
  }
  const sources = new Map();
  for (const [name, lines] of added) {
    if (!SOURCE_RE.test(name) || name.startsWith('.lazyel/')) continue;
    if (isTestText(name, () => readLines(workspace, name)?.join('\n'))) {
      for (const { text } of lines) {
        const target = mockTarget(name, text, touched ?? added);
        if (target && !isTestFile(target) && SOURCE_RE.test(target)) out.push({ file: name, kind: 'mock', severity: 'warn', line: target });
      }
    } else {
      out.push(...hitsIn(workspace, name, lines, removed));
      if (!generated(name, readLines(workspace, name) ?? [])) sources.set(name, lines);
    }
  }
  for (const { file, line } of testLiterals(workspace, base, sources, { untracked: loose, touched, task })) {
    out.push({ file, kind: 'test-literal', severity: 'warn', line: line.trim().slice(0, 100) });
  }
  if (out.length < MAX) {
    for (const { file, target, name } of staleImports(workspace, names)) {
      out.push({ file, kind: 'stale-import', severity: 'warn', line: `${target} → ${name}` });
      if (out.length === MAX) break;
    }
  }
  // A full page of warnings must not hide a critical finding from the closing verdict.
  if (out.length > MAX) out.sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical'));
  return out.slice(0, MAX);
}
