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

const clean = (word) => word.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');

// The test files and test folders the done commands name, or null when the commands do not
// narrow anything: one of them is wide, or none of them names a test. A package or task runner
// takes script names, so `npm test` names no folder.
export function namedTests(done, isDir) {
  const files = new Set();
  const dirs = new Set();
  for (const item of done) {
    for (const { argv } of parseCommands(item.cmd)) {
      const program = commandName(argv[0]);
      const words = argv.slice(1).filter((word) => !word.startsWith('-')).map(clean).filter(Boolean);
      const named = words.filter((word) => TEST_FILE.test(word));
      const folders = SCRIPT_RUNNERS.has(program) ? [] : words.filter((word) => !TEST_FILE.test(word) && isDir(word));
      for (const file of named) files.add(file);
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
