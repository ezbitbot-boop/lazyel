// A done check that names its test files vouches for those files. When what changed since the
// run opened reaches other tests through imports, say which ones: the narrow check was for
// running often, and the tests it left out have not been run by anything on record.
// Nothing is said when any done command is wide (`node --test`, `npm test`, a task runner or a
// shell script): what such a command runs cannot be read from its words.

import { statSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { commandName, parseCommands, splitCommands } from './destructive.mjs';
import { nodeTotals } from './node-totals.mjs';
import { TEST_FILE, impactedTests } from './impact.mjs';

const SCRIPT_RUNNERS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'npx', 'make', 'just', 'task', 'sh', 'bash', 'zsh', 'tox', 'nox', 'gradle', 'mvn']);
const TEST_RUNNERS = new Set(['go', 'cargo', 'dotnet', 'pytest', 'jest', 'vitest', 'mocha']);
export const impactSource = file => /\.(?:[cm]?[jt]s|[jt]sx|py)$/.test(file) && !file.startsWith('.lazyel/');

// `tests/test_a.py::test_x` is a test of that file.
const testFile = (word) => word.replace(/(\.py)::.*$/, '$1');
const clean = (word, workspace) => {
  const original = testFile(word);
  let file = original;
  if (workspace && isAbsolute(file)) {
    const local = relative(workspace, file);
    if (!isAbsolute(local) && !/^\.\.(?:[\\/]|$)/.test(local)) file = local || '.';
  }
  // A dot path component is the same directory. The pytest parameter after :: is literal text.
  return file.replace(/\\/g, '/').replace(/(^|\/)(?:\.\/)+/g, '$1').replace(/\/+$/, '') + word.slice(original.length);
};

// Programs and Python modules that look at the files they are given and run none of them.
const READERS = new Set(['test', '[', '[[', 'ls', 'stat', 'file', 'find', 'cat', 'head', 'tail', 'less', 'wc', 'grep', 'egrep', 'rg', 'ag', 'sed', 'awk',
  'jq', 'diff', 'cmp', 'git', 'echo', 'printf', 'cp', 'mv', 'rm', 'touch', 'chmod', 'eslint', 'prettier', 'tsc', 'ruff', 'flake8', 'pylint', 'mypy', 'black']);
const READING_MODULES = new Set(['py_compile', 'compileall', 'ast', 'tokenize', 'pyflakes', 'isort', 'ruff', 'flake8', 'pylint', 'mypy', 'black']);
const WITH_VALUE = new Set(['-r', '--require', '--import', '--loader', '--test-name-pattern', '--test-skip-pattern', '--test-reporter',
  '--test-reporter-destination', '-k', '--config', '--ignore', '--deselect', '-m', '-W', '-X']);

// The words of a command that may name what it runs, or null when it runs none of the files it names. A program
// not known here may be a runner of the project's own, so its arguments count.
function runWords(program, argv) {
  if (READERS.has(program)) return null;
  const node = program === 'node', python = /^python(?:3(?:\.\d+)?)?$/.test(program), words = [];
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    // Options in front of the script are the interpreter's; behind it they are the script's.
    if (!words.length) {
      if (node && ['--check', '-c', '--eval', '-e', '-p', '--print'].includes(arg) || python && arg === '-c') return null;
      if (python && arg === '-m') {
        if (READING_MODULES.has(argv[i + 1])) return null;
        words.push(argv[++i]);
        continue;
      }
    }
    if (WITH_VALUE.has(arg)) { i++; continue; }
    if (arg.startsWith('-')) continue;
    words.push(arg);
    // What follows a test file started directly is that file's own input.
    if ((python || node && !argv.includes('--test')) && words.length === 1 && TEST_FILE.test(clean(arg))) break;
  }
  return words;
}

// The test files and test folders the done commands name, or null when the commands do not
// narrow anything: one of them is wide, or none of them names a test. A package or task runner
// takes script names, so `npm test` names no folder.
export function namedTests(done, isDir, keepSelectors = false, workspace = null) {
  const files = new Set();
  const dirs = new Set();
  for (const item of done) {
    for (const { argv } of parseCommands(item.cmd)) {
      const program = commandName(argv[0]);
      const run = runWords(program, argv);
      if (!run) continue;
      const words = run.map(word => clean(word, workspace)).filter(Boolean);
      const named = words.filter((word) => TEST_FILE.test(testFile(word)));
      const folders = SCRIPT_RUNNERS.has(program) ? [] : words.filter((word) => !TEST_FILE.test(testFile(word)) && isDir(word));
      // `pytest .` runs them all.
      if (folders.includes('.')) return null;
      for (const file of named) files.add(keepSelectors ? file : testFile(file));
      for (const dir of folders) dirs.add(dir);
      if (named.length || folders.length) continue;
      const runsTests = argv.includes('--test') || argv.some((word) => /^(?:pytest|unittest)$/.test(word));
      if (SCRIPT_RUNNERS.has(program) || TEST_RUNNERS.has(program) || runsTests) return null;
    }
  }
  if (!files.size && !dirs.size) return null;
  return { files: [...files].sort(), dirs: [...dirs].sort() };
}

const isFolder = (workspace) => (word) => {
  try {
    return !isAbsolute(word) && !word.split('/').includes('..') && statSync(join(workspace, word)).isDirectory();
  } catch {
    return false;
  }
};

const nodeSuite = ({ argv }) => commandName(argv[0] ?? '') === 'node' && argv.includes('--test');

// Exit 0 of a chain says nothing passed in a Node suite of it whose own footer counts no pass. Footers are
// matched in the order of execution, and only when there is one for each suite. A suite in which something
// passed and something was skipped does not say which: it still vouches for the files it names.
function passEvidence(checks, outputFor) {
  const commands = new Set(), files = [];
  let emptied = false;
  for (const check of checks) {
    if (check?.verdict !== 'verified' || check.exit !== 0) continue;
    const parts = check.cmd.split('&&');
    const node = parts.filter(part => parseCommands(part).some(nodeSuite));
    const totals = node.length > 1 ? [...nodeTotals(outputFor(check))] : [];
    const empty = totals.length === node.length ? new Set(node.filter((_, i) => !totals[i])) : new Set();
    if (empty.size) emptied = true;
    commands.add(check.cmd);
    for (const cmd of parts) if (!empty.has(cmd)) {
      commands.add(cmd);
      files.push({ cmd });
    }
  }
  // An expected failure can verify the brief without passing a single test.
  // Only rule out every file if all suites reported zero passes.
  if (!commands.size && checks.length) {
    emptied = checks.every(check => {
      if (check?.verdict !== 'verified') return false;
      const suites = parseCommands(check.cmd);
      if (!suites.length || !suites.every(nodeSuite)) return false;
      const totals = [...nodeTotals(outputFor(check))];
      return totals.length === suites.length && !totals.some(Boolean);
    });
  }
  return { commands, files, emptied };
}

// Compare literal argv only. Keep shell syntax, option values and pytest
// selectors intact: a change to one of those can select a different test.
function commandKey(cmd) {
  const raw = cmd.trim().replace(/\s+/g, ' ');
  if (/[$`;&|<>*?{}\\]/.test(raw)) return raw;
  const parts = splitCommands(raw);
  if (parts.length !== 1 || parts[0].redirs.length) return raw;
  const argv = parts[0].argv.map((word, i, args) =>
    i && !word.startsWith('-') && !WITH_VALUE.has(args[i - 1]) && TEST_FILE.test(testFile(word))
      ? clean(word) : word);
  return JSON.stringify(argv);
}

const PASS_CLAIM = /(`[^`]+`(?:\s*(?:와|과|및|,(?:\s*and\b)?|\band\b)\s*`[^`]+`)*)(?:도|는|은|이|가)?\s*(?:(?:모두|전부|둘\s*다|both|all)\s*)?(?:\*\*|__)?(?:통과(?:했(?!는지|다면|다고\s*말할\s*수\s*없)|함|한다|합니다|(?!\s*(?:못|안|않|여부|실패|기준|조건|시\s|율))(?=\s|[.,;*]|$))|(?:(?:has|have)\s+)?(?:passed|passes|succeeded)\b(?!\s*여부))/gi;
// `If `npm test` passed, …` claims nothing, and in `skipped `c`, `a` passed` only the last name passed.
const CONDITION = /\b(?:if|once|whether|until|unless)\s+$/i;
const LEFT_OUT = /(?:\b(?:skipped|excluded|except|without|not run|did(?:n['’]t| not) run)|제외|미실행|건너뜀|안 돌림)\s*:?\s*$/i;

// A named passing command needs its own receipt. For a file, a narrow
// runner can rule out coverage; a wide suite's membership is unknown.
export function unbackedPasses(workspace, items, checks, outputFor = () => '') {
  const missing = new Set();
  const { commands, files, emptied } = passEvidence(checks, outputFor);
  const ran = new Set([...commands].map(commandKey));
  let named;
  const claimed = function* (line) {
    for (const { index, 1: group } of line.matchAll(PASS_CLAIM)) {
      const before = line.slice(0, index), names = [...group.matchAll(/`([^`]+)`/g)].map(match => match[1].trim());
      if (!CONDITION.test(before)) yield* LEFT_OUT.test(before) ? names.slice(-1) : names;
    }
  };
  for (const line of items) {
    for (const subject of claimed(line)) {
      if (ran.has(commandKey(subject))) continue;
      const program = commandName(subject.split(/\s+/, 1)[0]);
      if (TEST_RUNNERS.has(program) || SCRIPT_RUNNERS.has(program) || /^(?:node|python3?|deno)$/.test(program)) {
        missing.add(subject);
      } else if (TEST_FILE.test(testFile(clean(subject)))) {
        if (named === undefined) named = files.length || !emptied ? namedTests(files, isFolder(workspace), true, workspace) : { files: [], dirs: [] };
        const target = clean(subject, workspace);
        if (named && !named.files.some(selected => target === selected || target.startsWith(selected + '::') ||
            (selected.includes('::') && (testFile(selected) === target || target.startsWith(selected + '[')))) &&
            !named.dirs.some(dir => target.startsWith(`${dir}/`))) missing.add(subject);
      }
    }
  }
  return missing;
}

// `changed`: workspace-relative paths that differ from the tree the run opened on.
export function impactGap(workspace, done, changed) {
  const sources = changed.filter(impactSource);
  if (!sources.length || !done?.length) return null;
  const named = namedTests(done, isFolder(workspace), false, workspace);
  if (!named) return null;
  let reach;
  try {
    reach = impactedTests(workspace, sources);
  } catch {
    return null;
  }
  const missed = reach.tests.filter(({ test }) => !named.files.includes(test) && !named.dirs.some((dir) => test.startsWith(`${dir}/`)));
  return missed.length ? { missed, named } : null;
}

export function gapLine(gap, sep = ': ', limit = 5) {
  const names = gap.missed.slice(0, limit).map((item) => item.test).join(', ');
  return `${gap.missed.length}개${sep}${names}${gap.missed.length > limit ? ` …외 ${gap.missed.length - limit}개` : ''}`;
}
