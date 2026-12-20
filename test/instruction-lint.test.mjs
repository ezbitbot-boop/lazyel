// `lazyel doctor` looks over the instruction files an AGY session loads for duplicate directive
// lines and for one narrow contradiction shape (the same words under always/must in one place and
// never/do-not in another). It names file:line pairs only, never the text, and only warns.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runDoctor } from '../lib/doctor.mjs';
import { lintInstructions } from '../lib/doctor-instructions.mjs';
import { ROOT, sandbox } from '../fixtures/kit.mjs';

const TYPICAL = `# Project notes

- Use pnpm, not npm, for installs.
- Always run \`pnpm test\` before you commit.
- Never commit secrets or .env files.
- Write commit messages in English.
- 항상 한국어로 답한다.

## Style

- Prefer small functions.
- Do not add new dependencies without asking.
`;

const lint = (box) => runDoctor({ home: box.home, workspace: box.workspace, env: { HOME: join(box.dir, 'userhome') } })
  .checks.find((check) => check.id === 'rules.lint');

function homeWith(box, text) {
  mkdirSync(join(box.dir, 'userhome', '.gemini'), { recursive: true });
  writeFileSync(join(box.dir, 'userhome', '.gemini', 'GEMINI.md'), text);
}

test('Lazyel rules plus a typical GEMINI.md: no duplicate, no contradiction', (t) => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'GEMINI.md'), TYPICAL);
  homeWith(box, '# Me\n\n- Answer briefly.\n- Never run `rm -rf` on my home folder.\n');
  const check = lint(box);
  assert.equal(check.level, 'PASS', check.message);
  assert.match(check.message, /지시 파일 3개/);
});

test('a duplicate directive across files is named by file:line, whitespace and case aside', (t) => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'GEMINI.md'), TYPICAL);
  writeFileSync(join(box.workspace, 'AGENTS.md'), '# Agents\n\n* prefer   SMALL functions\n');
  const check = lint(box);
  assert.equal(check.level, 'WARN');
  assert.match(check.message, /중복 1건: GEMINI\.md:11 = AGENTS\.md:3/);
  assert.doesNotMatch(check.message, /small functions/i);
});

test('a planted always/never contradiction across the user and workspace files is warned, text withheld', (t) => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'GEMINI.md'), TYPICAL);
  homeWith(box, '# Me\n\n- Never run pnpm test before you commit.\n- 반드시 커밋 전에 린트를 돌린다.\n');
  writeFileSync(join(box.workspace, 'AGENTS.md'), '- 커밋 전에 린트를 돌리는 것은 금지\n');
  const check = lint(box);
  assert.equal(check.level, 'WARN');
  assert.match(check.message, /상충 의심 2건/);
  assert.match(check.message, /~\/\.gemini\/GEMINI\.md:3 vs GEMINI\.md:4/);
  assert.match(check.message, /~\/\.gemini\/GEMINI\.md:4 vs AGENTS\.md:1/);
  assert.doesNotMatch(check.message, /pnpm|린트/);
});

test('the lint reads a bounded slice and stays quiet on the shipped rules alone', () => {
  const rules = { label: 'rules/AGENTS.md', text: readFileSync(join(ROOT, 'rules', 'AGENTS.md'), 'utf8') };
  assert.deepEqual(lintInstructions([rules]), { duplicates: [], conflicts: [], truncated: false });
  const big = { label: 'GEMINI.md', text: '- Always keep going on this line.\n'.repeat(50000) };
  const started = Date.now();
  const result = lintInstructions([big]);
  assert.ok(Date.now() - started < 2000);
  assert.equal(result.truncated, true);
});
