// A done check that names its test files vouches for those files. When what changed since the
// run opened reaches other tests through imports, say which ones: the narrow check was for
// running often, and the tests it left out have not been run by anything on record.
// Nothing is said when any done command is wide (`node --test`, `npm test`, a task runner or a
// shell script): what such a command runs cannot be read from its words.

import { statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { commandName, parseCommands } from './destructive.mjs';
import { TEST_FILE, impactedTests } from './impact.mjs';

const SCRIPT_RUNNERS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'npx', 'make', 'just', 'task', 'sh', 'bash', 'zsh', 'tox', 'nox', 'gradle', 'mvn']);
const TEST_RUNNERS = new Set(['go', 'cargo', 'dotnet', 'pytest', 'jest', 'vitest', 'mocha']);
const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx|py)$/;

// `tests/test_a.py::test_x` is a test of that file.
const testFile = (word) => word.replace(/(\.py)::.*$/, '$1');
const clean = (word) => {
  const file = testFile(word);
  // A dot path component is the same directory. The pytest parameter after :: is literal text.
  return file.replace(/\\/g, '/').replace(/(^|\/)(?:\.\/)+/g, '$1').replace(/\/+$/, '') + word.slice(file.length);
};

// The test files and test folders the done commands name, or null when the commands do not
// narrow anything: one of them is wide, or none of them names a test. A package or task runner
// takes script names, so `npm test` names no folder.
export function namedTests(done, isDir, keepSelectors = false) {
  const files = new Set();
  const dirs = new Set();
  for (const item of done) {
    for (const { argv } of parseCommands(item.cmd)) {
      const program = commandName(argv[0]);
      const words = argv.slice(1).filter((word) => !word.startsWith('-')).map(clean).filter(Boolean);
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

// A named passing command needs its own receipt. For a file, a narrow
// runner can rule out coverage; a wide suite's membership is unknown.
export function unbackedPasses(workspace, items, checks) {
  const missing = new Set();
  const passed = checks.filter(check => check?.verdict === 'verified' && check.exit === 0);
  // A chain joined by `&&` that ended with 0 passed every command in it.
  const words = cmd => cmd.trim().replace(/\s+/g, ' ');
  const ran = new Set(passed.flatMap(check => [check.cmd, ...check.cmd.split('&&')].map(words)));
  let named;
  for (const line of items) {
    const claims = line.matchAll(/(`[^`]+`(?:(?:와|과)\s*`[^`]+`)*)(?:도|는|은|이|가)?\s*(?:모두\s*)?(?:통과(?:했|함|한다|합니다|(?!\s*(?:못|안|않|여부|실패|기준|조건|시\s|율))(?=\s|[.,;]|$))|passed\b|passes\b)/gi);
    for (const [, group] of claims) for (const [, quoted] of group.matchAll(/`([^`]+)`/g)) {
      const subject = quoted.trim();
      if (ran.has(words(subject))) continue;
      const program = commandName(subject.split(/\s+/, 1)[0]);
      if (TEST_RUNNERS.has(program) || SCRIPT_RUNNERS.has(program) || /^(?:node|python3?|deno)$/.test(program)) {
        missing.add(subject);
      } else if (TEST_FILE.test(testFile(clean(subject)))) {
        if (named === undefined) named = namedTests(passed, isFolder(workspace), true);
        const target = clean(subject);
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
  const sources = changed.filter((file) => SOURCE.test(file) && !file.startsWith('.lazyel/'));
  if (!sources.length || !done?.length) return null;
  const named = namedTests(done, isFolder(workspace));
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
