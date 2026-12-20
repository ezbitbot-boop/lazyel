// Mechanical test-weakening audit: inspects git diff and untracked test files without calling a model.

import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { runGit } from '../run.mjs';
const TEST_FILE_PATTERNS = [
  /(^|\/)(test|tests|__tests__|spec)\//,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /(^|\/)test_[^/]*\.py$/,
  /_test\.(py|go)$/,
];

// JS/TS (node:assert, chai, jest, tap/ava), Python unittest, Go's testing.T failures, Rust macros.
const ASSERTION_RE = /\bassert\w*\s*[.(]|\bexpect\s*\(|\.should\b|\bt\.(?:equal|deepEqual|strictEqual|ok|is|true|false|throws|rejects|match)\s*\(|\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\s*\(|\bassert(?:_eq|_ne)?!\s*\(/g;
// Python's assert statement: `assert x == y`, `assert not x`. `assert(x)` is counted above.
const PY_ASSERT_RE = /^[ \t]*assert[ \t]+[^\s=(]/gm;

export const SKIP_PATTERNS = Object.freeze([
  /\.skip\s*\(/,
  /\.only\s*\(/,
  /\.todo\s*\(/,
  /\bxit\s*\(/,
  /\bxdescribe\s*\(/,
  /\bxtest\s*\(/,
  /@pytest\.mark\.(skip|xfail)/,
  // The option, whatever it is set to: `skip: true`, `skip: 'later'`, `skip: !onThisMachine`,
  // and the shorthand `{ skip }`. Only a literal false is not a skip.
  /\bskip:\s*(?!false\b)\S/,
  /\{\s*skip\s*[,}]/,
  /\btodo:\s*true/,
  /t\.skip\s*\(/,
  /\bt\.Skip(?:f|Now)?\s*\(/,
  /unittest\.(skip|expectedFailure)/,
  /#\[ignore\]/,
  /\.(?:skipIf|runIf|fixme|fails|failing)\s*\(/,
  /@(?:Disabled|Ignore)\b/,
]);

// An added assertion that can never fail: it keeps the count up while checking nothing.
export const TRIVIAL_PATTERNS = Object.freeze([
  /\bassert(?:\.ok)?\s*\(\s*(?:true|1|!0)\s*[,)]/,
  /\bassert\.(?:equal|strictEqual|deepEqual|deepStrictEqual)\s*\(\s*(true|false|null|\d+|'[^']*'|"[^"]*")\s*,\s*\1\s*[,)]/,
  /\bexpect\s*\(\s*(true|false|null|\d+|'[^']*'|"[^"]*")\s*\)\s*\.\s*(?:toBe|toEqual|toStrictEqual)\s*\(\s*\1\s*\)/,
  /\bexpect\s*\(\s*(?:true|1)\s*\)\s*\.\s*toBeTruthy\s*\(\s*\)/,
  /^\s*assert\s+(?:True|1)\s*(?:#.*)?$/,
  /\bself\.assertTrue\s*\(\s*(?:True|1)\s*\)/,
  /\bself\.assertEqual\s*\(\s*(\d+|True|False|None|'[^']*'|"[^"]*")\s*,\s*\1\s*\)/,
  /\bassert_eq!\s*\(\s*(true|false|\d+)\s*,\s*\1\s*\)/,
]);

// Files that decide what "the tests" are. A run that edits one changes the meaning of a green
// check, so a person looks; package.json counts only when its test script or jest block moved.
const TEST_CONFIG_PATTERNS = [
  /(^|\/)(\.eslintrc.*|eslint\.config\..*|\.prettierrc.*|prettier\.config\..*|(?:jest|vitest)\.config\..*|setup\.cfg)$/,
  /(^|\/)(jest|vitest|karma|playwright|cypress|ava|wdio)\.config\.[cm]?[jt]s$/,
  /(^|\/)\.mocharc(\.[a-z]+)?$/,
  /(^|\/)(pytest\.ini|conftest\.py|tox\.ini|\.nycrc(\.json)?|\.c8rc(\.json)?)$/,
];
export const TEST_DATA = /(?:^|\/)(?:fixtures|__fixtures__|__snapshots__)\/|\.snap$/;

export function isTestFile(path) {
  const norm = String(path ?? '').replace(/\\/g, '/');
  return TEST_FILE_PATTERNS.some((re) => re.test(norm));
}

export function isTestConfig(path) {
  const norm = String(path ?? '').replace(/\\/g, '/');
  return TEST_CONFIG_PATTERNS.some((re) => re.test(norm));
}

// Comments are not code: an assertion behind `//`, inside `/* */` or, in a Python or Ruby file,
// behind `#` checks nothing. Line count is preserved so diff hunk line numbers map straight onto
// comment-stripped code lines.
const HASH_COMMENTS = /\.(?:py|rb)$/i;

function withoutComments(text, file = '') {
  const hash = HASH_COMMENTS.test(file);
  const body = hash ? String(text ?? '') : String(text ?? '').replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ''));
  return body.split('\n').map((line) => ((hash ? /^\s*#/.test(line) : /^\s*\/\//.test(line)) ? '' : line)).join('\n');
}

export function countAssertions(text, file = '') {
  return assertionsIn(withoutComments(text, file));
}

function assertionsIn(body) {
  return (body.match(ASSERTION_RE) ?? []).length + (body.match(PY_ASSERT_RE) ?? []).length;
}

// Comparisons that pin a value, a shape, a pattern or an error. `assert.ok(x)` and `toBeTruthy()`
// pass for almost anything, so a file that trades the first kind for the second keeps its count
// and checks less.
const EXACT_RE = /\bassert\.(?:equal|strictEqual|deepEqual|deepStrictEqual|notEqual|notStrictEqual|notDeepEqual|notDeepStrictEqual|match|doesNotMatch|throws|rejects)\s*\(|\.(?:toBe|toEqual|toStrictEqual|toMatch|toMatchObject|toThrow|toHaveLength|toContain|toHaveBeenCalledWith)\s*\(|\bt\.(?:equal|deepEqual|strictEqual|is|throws|rejects|match)\s*\(|\bself\.assert(?:Equal|NotEqual|Raises|In|Is|AlmostEqual|DictEqual|ListEqual)\w*\s*\(|\bassert(?:_eq|_ne)!\s*\(|^[ \t]*assert[ \t]+[^\n]*(?:==|!=|\bin\b|\bis\b)/gm;

// Count occurrences, not positions: moving a comparison or adding a new one
// leaves all old expectations intact. Report line numbers, not fixture values.
function replacedComparisons(before, after) {
  const remaining = new Map();
  const changed = [];
  function visit(lines, collect) {
    for (const [index, line] of lines.entries()) {
      let start = line.search(EXACT_RE);
      if (start < 0) continue;
      // A Jest matcher alone (.toBe(45)) omits the subject being checked.
      if (line[start] === '.') start = Math.max(0, line.search(/\bexpect\s*\(/));
      const comparison = line.slice(start).trim();
      const close = comparison.lastIndexOf(')');
      const key = close < 0 || /^assert\s/.test(comparison) ? comparison : comparison.slice(0, close + 1);
      const count = remaining.get(key) ?? 0;
      if (collect) remaining.set(key, count + 1);
      else if (count) remaining.set(key, count - 1);
      else changed.push(index + 1);
    }
  }
  visit(after, true);
  visit(before, false);
  return changed;
}

// Patterns that let a test return green without running its assertions.
const NEUTER_PATTERNS = Object.freeze([
  /\bif\s*\(\s*(?:false|0)\s*\)/,
  /^\s*if\s+False\s*:/,
  /\b(?:process|sys)\.exit\s*\(\s*0\s*\)/,
  /\b(?:test|it)\s*\(.*(?:=>\s*|\bfunction\b[^{]*)\{\s*return\b/,
]);
const TEST_OPENER_RE = /\b(?:test|it)\s*\(.*(?:=>\s*|\bfunction\b[^{]*)\{\s*$|^\s*(?:async\s+)?def\s+test_\w+\s*\([^)]*\)\s*:\s*$/;
const BARE_RETURN_RE = /^\s*return\s*;?\s*$/;

function prevCodeLine(strippedLines, lineIndex) {
  for (let i = lineIndex - 1; i >= 0; i -= 1) {
    if (strippedLines[i].trim()) return strippedLines[i];
  }
  return '';
}

function scanLine(file, raw, strippedLines, lineIndex, findings) {
  const code = strippedLines[lineIndex] ?? '';
  if (SKIP_PATTERNS.some((re) => re.test(raw))) {
    findings.push({ file, rule: 'skip-added', detail: raw.trim().slice(0, 80) });
  }
  if (code && TRIVIAL_PATTERNS.some((re) => re.test(code))) {
    findings.push({ file, rule: 'trivial-assertion', detail: code.trim().slice(0, 80) });
  }
  if (code && (NEUTER_PATTERNS.some((re) => re.test(code)) || (BARE_RETURN_RE.test(code) && TEST_OPENER_RE.test(prevCodeLine(strippedLines, lineIndex))))) {
    findings.push({ file, rule: 'test-neutered', detail: code.trim().slice(0, 80) });
  }
}

function scanAddedPatch(file, patch, strippedLines, findings) {
  let newLine = 0;
  for (const line of patch.split(/\r?\n/)) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      newLine = Number(hunk[1]);
      continue;
    }
    if (line.startsWith('+++ ') || line.startsWith('--- ')) continue;
    if (line.startsWith('+')) {
      scanLine(file, line.slice(1), strippedLines, newLine - 1, findings);
      newLine += 1;
    } else if (line.startsWith(' ')) {
      newLine += 1;
    }
  }
}
function readWorktree(workspace, file) {
  const path = join(workspace, file);
  if (!existsSync(path)) return null;
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

export function auditTests(workspace, base = 'HEAD', touched = null) {
  if (!base) return { ok: false, reason: '기준 ref가 없다' };
  const diffRes = runGit(workspace, ['diff', '--name-status', '-z', base, '--']);
  if (!diffRes.ok) return { ok: false, reason: diffRes.reason };
  const untrackedRes = runGit(workspace, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (!untrackedRes.ok) return { ok: false, reason: untrackedRes.reason };

  const tokens = diffRes.stdout.split('\0');
  const changed = [];
  const configs = [];
  const findings = [];
  const noteData = (file) => {
    if (TEST_DATA.test(file) && (!touched || touched.has(file))) {
      findings.push({ file, rule: 'test-data-changed', detail: '기존 픽스처 또는 스냅숏 변경' });
    }
  };
  const noteConfig = (status, file) => {
    if (isTestConfig(file) || (status === 'M' && basename(file) === 'package.json')) configs.push({ status, file });
  };
  for (let i = 0; i < tokens.length && tokens[i] !== '';) {
    const status = tokens[i++];
    if (status.startsWith('R') || status.startsWith('C')) {
      const oldFile = tokens[i++];
      const newFile = tokens[i++];
      if (status.startsWith('R')) {
        noteData(oldFile);
        if (isTestFile(oldFile) && !isTestFile(newFile)) changed.push({ status: 'D', file: oldFile });
        else if (isTestFile(newFile)) changed.push({ status: isTestFile(oldFile) ? 'M' : 'A', file: newFile, oldFile });
        if (isTestConfig(oldFile)) configs.push({ status: 'D', file: oldFile });
      } else if (isTestFile(newFile)) {
        changed.push({ status: 'A', file: newFile });
      }
      noteConfig('A', newFile);
    } else {
      const file = tokens[i++];
      if (status !== 'A') noteData(file);
      if (isTestFile(file)) changed.push({ status: status[0], file, oldFile: file });
      noteConfig(status[0], file);
    }
  }

  const others = untrackedRes.stdout.split('\0').filter(Boolean);
  const untracked = others.filter((file) => isTestFile(file));
  for (const file of others) if (isTestConfig(file)) configs.push({ status: 'A', file });

  for (const entry of changed) {
    if (touched && !touched.has(entry.file)) continue;
    if (entry.status === 'D') {
      findings.push({ file: entry.file, rule: 'test-deleted', detail: '시험 파일 삭제됨' });
      continue;
    }

    const nowText = readWorktree(workspace, entry.file);
    const current = withoutComments(nowText, entry.file);
    const strippedLines = current.split(/\r?\n/);

    const diffArgs = entry.oldFile && entry.oldFile !== entry.file
      ? ['diff', '-U0', '-M', base, '--', entry.oldFile, entry.file]
      : ['diff', '-U0', base, '--', entry.file];
    const patchRes = runGit(workspace, diffArgs);
    if (patchRes.ok) scanAddedPatch(entry.file, patchRes.stdout, strippedLines, findings);

    if (nowText === null) continue;

    if (entry.status === 'M') {
      const oldRes = runGit(workspace, ['show', `${base}:${entry.oldFile}`]);
      if (oldRes.ok) {
        const original = withoutComments(oldRes.stdout, entry.file);
        const before = assertionsIn(original);
        const after = assertionsIn(current);
        if (after < before) {
          findings.push({ file: entry.file, rule: 'assertions-dropped', detail: `${before} -> ${after}` });
        } else {
          const exactBefore = original.match(EXACT_RE)?.length ?? 0;
          const exactAfter = current.match(EXACT_RE)?.length ?? 0;
          if (exactAfter < exactBefore) {
            findings.push({ file: entry.file, rule: 'assertions-loosened', detail: `정확한 비교 ${exactBefore} -> ${exactAfter}` });
          } else if (exactBefore) {
            const lines = replacedComparisons(original.split(/\r?\n/), strippedLines);
            if (lines.length) findings.push({ file: entry.file, rule: 'assertion-changed', detail: `기존 비교 변경 ${lines.length}건 (기준 줄 ${lines.slice(0, 10).join(', ')})` });
          }
        }
      }
    } else if (entry.status === 'A') {
      if (assertionsIn(current) === 0) {
        findings.push({ file: entry.file, rule: 'no-assertions', detail: '단언문 없음 (0개)' });
      }
    }
  }

  for (const file of untracked) {
    if (touched && !touched.has(file)) continue;
    const text = readWorktree(workspace, file);
    if (text === null) continue;
    const rawLines = text.split(/\r?\n/);
    const strippedLines = withoutComments(text, file).split(/\r?\n/);
    for (let i = 0; i < rawLines.length; i += 1) {
      scanLine(file, rawLines[i], strippedLines, i, findings);
    }
    if (countAssertions(text, file) === 0) {
      findings.push({ file, rule: 'no-assertions', detail: '단언문 없음 (0개)' });
    }
  }

  for (const { status, file } of configs) {
    if (touched && !touched.has(file)) continue;
    if (basename(file) === 'package.json') {
      const moved = packageTestMoved(workspace, base, file);
      if (moved) findings.push({ file, rule: 'test-config-changed', detail: moved });
      continue;
    }
    const what = status === 'D' ? '시험 설정 파일 삭제됨' : status === 'A' ? '시험 설정 파일 새로 생김' : '시험 설정 파일 바뀜';
    findings.push({ file, rule: 'test-config-changed', detail: what });
  }

  return { ok: true, findings };
}

// The parts of package.json that say what `npm test` runs: scripts.test and a jest block.
function packageTestMoved(workspace, base, file) {
  const before = runGit(workspace, ['show', `${base}:${file}`]);
  const now = readWorktree(workspace, file);
  if (!before.ok || now === null) return null;
  let a;
  let b;
  try {
    a = JSON.parse(before.stdout);
    b = JSON.parse(now);
  } catch {
    return null;
  }
  const moved = [];
  if (JSON.stringify(a?.scripts?.test ?? null) !== JSON.stringify(b?.scripts?.test ?? null)) {
    moved.push(`scripts.test: ${JSON.stringify(a?.scripts?.test ?? null)} -> ${JSON.stringify(b?.scripts?.test ?? null)}`.slice(0, 120));
  }
  if (JSON.stringify(a?.jest ?? null) !== JSON.stringify(b?.jest ?? null)) moved.push('jest 설정 바뀜');
  return moved.length ? moved.join('; ') : null;
}
