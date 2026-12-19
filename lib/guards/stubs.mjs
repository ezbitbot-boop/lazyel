// Stub and suppression audit over the lines a run added to source files since it opened: a TODO,
// a "not implemented", an empty catch, a new eslint-disable / @ts-ignore / noqa. Such a line is a
// thing the run did not finish or chose not to check; the report lists it under what was not
// verified. Test files are only checked here for mocks of changed source modules.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runGit } from '../run.mjs';
import { jsTarget, staleImports } from './impact.mjs';
import { isTestConfig, isTestFile } from './tests-audit.mjs';

const SOURCE_RE = /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|kts|rb|php|cs|c|cc|cpp|h|hpp|swift|sh|bash|zsh|ps1|lua|scala|dart)$/i;
// `critical`: the change says of itself that it is not done or not checked — a path that throws
// "not implemented", an error swallowed whole, a type check switched off. The report does not
// close as 확인됨 over one. The rest (`warn`) is listed for the reader: a note to self, a lint
// exemption.
const RULES = [
  ['stub', /not (?:yet )?implemented|NotImplementedError|unimplemented!\s*\(|todo!\s*\(|panic\(\s*["']TODO/i, 'critical'],
  ['suppress', /@ts-ignore|@ts-nocheck|#\s*type:\s*ignore/, 'critical'],
  ['suppress', /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/, 'critical'],
  ['stub', /\b(?:TODO|FIXME|XXX)\b/, 'warn'],
  ['suppress', /eslint-disable|@ts-expect-error|#\s*noqa|#\[allow\(|\/\/\s*nolint|@SuppressWarnings|istanbul ignore|c8 ignore|pragma: no cover/, 'warn'],
];
const MAX = 20;

const JS_BRANCH = /^\s*(?:}\s*)?(?:else\s+)?if\s*\(\s*process\.env\.(?:NODE_ENV\s*===?\s*['"]test['"]|JEST_WORKER_ID\b(?=\s*(?:\)|&&|\|\|)))/;
const PY_BRANCH = /^\s*(?:el)?if\s+['"]pytest['"]\s+in\s+sys\.modules\s*:/;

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

function hitsIn(file, lines) {
  const out = [];
  const branch = isTestConfig(file) ? null : file.endsWith('.py') ? PY_BRANCH : /\.[cm]?[jt]sx?$/.test(file) ? JS_BRANCH : null;
  for (const text of lines) {
    if (branch?.test(text)) {
      out.push({ file, kind: 'test-branch', severity: 'critical', line: text.trim().slice(0, 100) });
      continue;
    }
    for (const [kind, re, severity] of RULES) {
      if (re.test(text)) {
        out.push({ file, kind, severity, line: text.trim().slice(0, 100) });
        break;
      }
    }
  }
  return out;
}

export function auditStubs(workspace, base, touched = null) {
  if (!base) return [];
  const diff = runGit(workspace, ['diff', '-U0', '--no-color', base, '--']);
  const untracked = runGit(workspace, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (!diff.ok || !untracked.ok) return [];
  const out = [];
  let file = null;
  const added = new Map();
  const removed = new Map();
  for (const line of diff.stdout.split(/\r?\n/)) {
    if (line.startsWith('+++ ')) {
      file = line.startsWith('+++ b/') ? line.slice(6) : null;
      continue;
    }
    if (!file || (touched && !touched.has(file))) continue;
    if (line.startsWith('-')) {
      const name = /^-\s*export\s+(?:async\s+)?(?:const|let|var|class|function)\s+([\w$]+)/.exec(line)?.[1];
      if (name) {
        if (!removed.has(file)) removed.set(file, new Set());
        removed.get(file).add(name);
      }
    }
    if (!line.startsWith('+')) continue;
    if (!added.has(file)) added.set(file, []);
    added.get(file).push(line.slice(1));
  }
  for (const name of untracked.stdout.split('\0').filter(Boolean)) {
    if (touched && !touched.has(name)) continue;
    const path = join(workspace, name);
    if (!existsSync(path)) continue;
    try {
      added.set(name, readFileSync(path, 'utf8').split(/\r?\n/));
    } catch {
      // Unreadable: nothing to say about it.
    }
  }
  for (const [name, lines] of added) {
    if (!SOURCE_RE.test(name) || name.startsWith('.lazyel/')) continue;
    if (isTestFile(name)) {
      for (const line of lines) {
        const target = mockTarget(name, line, touched ?? added);
        if (target && !isTestFile(target) && SOURCE_RE.test(target)) out.push({ file: name, kind: 'mock', severity: 'warn', line: target });
      }
    } else {
      out.push(...hitsIn(name, lines));
    }
  }
  if (out.length < MAX) {
    for (const { file, target, name } of staleImports(workspace, removed)) {
      out.push({ file, kind: 'stale-import', severity: 'warn', line: `${target} → ${name}` });
      if (out.length === MAX) break;
    }
  }
  // A full page of warnings must not hide a critical finding from the closing verdict.
  if (out.length > MAX) out.sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical'));
  return out.slice(0, MAX);
}
