// Playbooks: a short procedure for one kind of work, printed by `open` only when the task's own
// words call for it. Nothing here is always-on: a session that never opens such a task never sees
// a byte of it. This is where the jobs the old LAZYANTIGRAVITY skills did come back, one file each
// (docs/HARVEST-1210.md).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, bytes, readJson } from './util.mjs';
import { validate, formatErrors } from './schema.mjs';
import { matchSignals } from './match.mjs';
import { commandName, parseCommands } from './guards/destructive.mjs';

// One playbook costs about a brief: it is read once, at open.
export const PLAYBOOK_LIMIT = 1500;
// CLI commands a playbook may name as its checker.
export const HELPER_COMMANDS = new Set(['prompt-lint', 'lint', 'scan', 'cover', 'audit-tests']);

const WORDS = { type: 'array', items: { type: 'string', minLength: 2 } };
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['version', 'playbooks'],
  properties: {
    version: { const: 1 },
    playbooks: {
      type: 'object',
      additionalProperties: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'file', 'ko', 'en'],
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 40 },
          from: { type: 'string', maxLength: 120 },
          file: { type: 'string', pattern: '^playbooks/[a-z0-9-]+\\.md$' },
          helper: { type: 'string', pattern: '^[a-z][a-z-]*$' },
          ko: WORDS,
          en: WORDS,
        },
      },
    },
  },
};

// A table that cannot be read gives no playbooks and says why; it never stops a run.
export function loadPlaybooks(root = ROOT) {
  let table;
  try {
    table = readJson(join(root, 'config', 'playbooks.json'));
  } catch (error) {
    return { root, playbooks: [], problems: [`playbooks.json: ${error.message}`] };
  }
  const errors = formatErrors(validate(SCHEMA, table));
  const problems = errors.map(text => `playbooks.json: ${text}`);
  const playbooks = [];
  if (table?.playbooks && typeof table.playbooks === 'object' && !Array.isArray(table.playbooks)) {
    for (const [name,spec] of Object.entries(table.playbooks)) {
      if (!errors.length || !validate(SCHEMA,{...table,playbooks:{[name]:spec}}).length) playbooks.push({name,root,...spec});
    }
  }
  return {root,playbooks,problems};
}

export function matchPlaybooks(task, table) {
  const out = [];
  for (const book of table.playbooks) {
    const hits = matchSignals(task, book);
    if (hits.length) out.push({ ...book, hits });
  }
  return out;
}

// Does a done command call this CLI with the playbook's checker? Read on parsed words, so a
// sentence that merely mentions the name does not count.
const CLI_WORDS = new Set(['lazyel', 'lazyel.mjs']);
export function runsHelper(command, helper) {
  const calls = parseCommands(String(command ?? ''));
  if (helper === 'prompt-lint' && calls.length === 1) {
    const {argv,redirs,depth} = calls[0];
    if (!depth && !redirs.length && argv.length === 6 && argv[0] === 'node' && argv[1] === join(ROOT,'bin','lazyel')
      && argv[2] === 'quality' && argv[3] === 'image-prompt' && argv[4] === '--artifact'
      && /^[\p{L}\p{N}_.][\p{L}\p{N} _./-]*$/u.test(argv[5])) return true;
  }
  return calls.some(({ argv }) => argv.some((word, index) => CLI_WORDS.has(commandName(word)) && argv[index + 1] === helper));
}

// The checkers a task's playbooks bring that no done command in the brief runs.
export function missingHelpers(task, done, table = loadPlaybooks()) {
  return matchPlaybooks(task, table)
    .filter((book) => book.helper && !done.some((item) => (item.expect ?? 0) === 0 && runsHelper(item.cmd, book.helper)))
    .map((book) => ({ name: book.name, helper: book.helper, root: book.root }));
}

export function playbookText(book) {
  const cli = `node "${join(book.root, 'bin', 'lazyel')}"`;
  return `${readFileSync(join(book.root, book.file), 'utf8').replaceAll('{lazyel}', cli).trimEnd()}\n`;
}

export function checkPlaybooks(root, add, { commands = HELPER_COMMANDS } = {}) {
  const table = loadPlaybooks(root);
  if (table.problems.length) return add('FAIL', 'playbooks', table.problems.join('; '));
  const issues = [];
  // Measured as written: the CLI path filled in at print time differs from install to install.
  const sizes = new Map();
  for (const book of table.playbooks) {
    if (!book.ko.length && !book.en.length) issues.push(`${book.name}: 신호 낱말이 없다`);
    if (book.helper && !commands.has(book.helper)) issues.push(`${book.name}: 없는 명령 ${book.helper}`);
    if (!existsSync(join(root, book.file))) {
      issues.push(`${book.name}: 파일 없음 ${book.file}`);
      continue;
    }
    const raw = readFileSync(join(root, book.file), 'utf8');
    sizes.set(book.name, bytes(raw));
    if (bytes(raw) > PLAYBOOK_LIMIT) issues.push(`${book.name}: ${bytes(raw)} B > ${PLAYBOOK_LIMIT} B`);
    if (book.helper && !raw.includes(`{lazyel} ${book.helper}`)) issues.push(`${book.name}: 길잡이 글이 검사 명령 ${book.helper}를 적지 않았다`);
  }
  if (issues.length) return add('FAIL', 'playbooks', issues.join('; '));
  const largest = Math.max(0, ...sizes.values());
  return add('PASS', 'playbooks', `길잡이 ${table.playbooks.length}개 (가장 큰 것 ${largest} B, 상한 ${PLAYBOOK_LIMIT} B). 일이 맞을 때 open이 한 번 보인다. 상시 0 B`);
}
