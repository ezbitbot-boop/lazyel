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

test('doctor counts directives after a fenced Markdown example, not inside it', () => {
  const text = ['````markdown', '```sh', 'Always run tests.', 'Never run tests.', '```', '````',
    'Always check formatting.', 'Never check formatting.'].join('\n');
  assert.deepEqual(lintInstructions([{ label: 'AGENTS.md', text }]).conflicts, [['AGENTS.md:7', 'AGENTS.md:8']]);
});

test('the lint reads a bounded slice and stays quiet on the shipped rules alone', () => {
  const rules = { label: 'rules/AGENTS.md', text: readFileSync(join(ROOT, 'rules', 'AGENTS.md'), 'utf8') };
  assert.deepEqual(lintInstructions([rules]), { duplicates: [], duplicateCount: 0, conflicts: [], conflictCount: 0, truncated: false });
  const big = { label: 'GEMINI.md', text: '- Always keep going on this line.\n'.repeat(50000) };
  const started = Date.now();
  const result = lintInstructions([big]);
  assert.ok(Date.now() - started < 2000);
  assert.equal(result.truncated, true);
});

test('always/never pairs are counted, not built: only a sample is kept, and duplicate groups are capped (M2)', () => {
  const file = { label: 'GEMINI.md', text: 'Always run tests.\n'.repeat(1200) + 'Never run tests.\n'.repeat(1200) };
  const started = Date.now();
  const result = lintInstructions([file]);
  assert.ok(Date.now() - started < 1000);
  assert.equal(result.conflictCount, 1200 * 1200);
  assert.ok(result.conflicts.length <= 8);
  assert.deepEqual(result.conflicts[0], ['GEMINI.md:1', 'GEMINI.md:1201']);
  assert.equal(result.duplicateCount, 2);
  for (const group of result.duplicates) {
    assert.equal(group.count, 1200);
    assert.ok(group.at.length <= 8);
  }
});

test('a file cut at the byte limit says so in the doctor line, multibyte text included (M3)', (t) => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'GEMINI.md'), `${'가'.repeat(24000)}\nNever show hidden content.\nAlways show hidden content.\n`);
  const check = lint(box);
  assert.match(check.message, /앞부분만 읽었다/);
});

test('direction words keep their order, and labels such as "Example usage:" are not directives (L1)', (t) => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'GEMINI.md'), [
    '# Deploy', '', '- Always copy from staging to production.', '- Never copy from production to staging.',
    '- 항상 스테이징에서 운영으로 복사한다.', '- 운영에서 스테이징으로 복사 금지.',
    '- Always copy staging → production.', '- Never copy staging ← production.',
    '- Always deploy build -> server.', '- Never deploy build <- server.', '',
    '## Build', '', 'Example usage:', '', '## Test', '', 'Example usage:', '',
  ].join('\n'));
  const same = lintInstructions([{ label: 'GEMINI.md', text: '- Always copy staging → production.\n- Never copy staging -> production.\n' }]);
  assert.equal(same.conflictCount, 1);
  const check = lint(box);
  assert.equal(check.level, 'PASS', check.message);
});
