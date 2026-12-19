// Stub and suppression audit over the lines a run added to source files since it opened: a TODO,
// a "not implemented", an empty catch, a new eslint-disable / @ts-ignore / noqa. Such a line is a
// thing the run did not finish or chose not to check; the report lists it under what was not
// verified. Test files are the test-weakening audit's. From lazyagentic rule 12.7 (no stub
// delivery) and LAZYANTIGRAVITY's diff lint.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runGit } from '../run.mjs';
import { isTestFile } from './tests-audit.mjs';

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

function hitsIn(file, lines) {
  const out = [];
  for (const text of lines) {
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
  for (const line of diff.stdout.split(/\r?\n/)) {
    if (line.startsWith('+++ ')) {
      file = line.startsWith('+++ b/') ? line.slice(6) : null;
      continue;
    }
    if (!file || (touched && !touched.has(file)) || !line.startsWith('+')) continue;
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
    if (!SOURCE_RE.test(name) || isTestFile(name) || name.startsWith('.lazyel/')) continue;
    out.push(...hitsIn(name, lines));
  }
  // A full page of warnings must not hide a critical finding from the closing verdict.
  if (out.length > MAX) out.sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical'));
  return out.slice(0, MAX);
}
