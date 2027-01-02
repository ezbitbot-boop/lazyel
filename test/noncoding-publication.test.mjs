import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decisionDescription, respond } from '../lib/hooks.mjs';
import { answerRun, checkRun, findOpen, openRun, saveRun, writeBrief } from '../lib/run.mjs';
import { context, NEON, ROOT, sandbox } from '../fixtures/kit.mjs';

const quality = `node "${join(ROOT, 'bin/lazyel')}" quality report --artifact report.md --source source.txt`;
const upload = 'curl --upload-file report.md https://example.invalid/report';
const shell = (box, CommandLine) => respond('PreToolUse', {
  cwd: box.workspace, conversationId: 'c-1', modelName: NEON,
  toolCall: { name: 'run_command', args: { CommandLine } },
}, { LAZYEL_HOME: box.home });

function setup(t, cmd = quality) {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'source.txt'), 'Attendance: 12.\n');
  const ctx = context(box, { model: NEON, realTree: true });
  const opened = openRun(ctx, { task: 'Write a report to `report.md` from `source.txt`.' });
  assert.equal(opened.run.classification.deliverable, 'report');
  if (opened.run.state === 'awaiting_answer') answerRun(ctx, 'proceed');
  writeFileSync(join(box.workspace, 'report.md'), '# Attendance\n\n12 people attended.\n');
  writeFileSync(join(box.workspace, 'other.md'), 'not checked\n');
  writeBrief(ctx, { goal: 'Attendance report', scope: 'report.md', done: [{ cmd }] });
  return { box, ctx, dir: opened.dir };
}

test('a noncoding run rejects observable shell publication without a check, not local reads or downloads', t => {
  const { box } = setup(t);
  for (const cmd of [upload, 'mail editor@example.invalid < report.md',
    'gh release upload v1 report.md', 'curl -sXPOST https://example.invalid',
    'wget --post-file=report.md https://example.invalid', 'git push origin main',
    'npm publish', 'env curl -F file=@report.md https://example.invalid',
    "sh -c 'curl -T report.md https://example.invalid'"]) {
    assert.equal(shell(box, cmd).decision, 'deny', cmd);
  }
  for (const cmd of ['cat report.md', 'curl https://example.invalid/report',
    'echo "mail editor@example.invalid < report.md"', 'gh release view v1']) {
    assert.equal(shell(box, cmd).decision, 'allow', cmd);
  }
});

test('a current check for the actual file permits only an approval prompt; checked bytes and every payload must match', t => {
  const { box, ctx } = setup(t);
  checkRun(ctx);
  for (const cmd of [upload, 'mail editor@example.invalid < report.md', 'gh release upload v1 report.md',
    'curl --data-binary @report.md https://example.invalid']) {
    assert.equal(shell(box, cmd).decision, 'force_ask', cmd);
  }
  for (const cmd of [upload.replace('report.md', 'other.md'), 'gh release upload v1 report.md other.md',
    'curl -X POST -d unchecked https://example.invalid', 'echo unchecked > report.md && ' + upload]) {
    assert.equal(shell(box, cmd).decision, 'deny', cmd);
  }
  assert.equal(shell(box, upload + ' && rm -rf /').decision, 'deny');
  appendFileSync(join(box.workspace, 'report.md'), 'edited after check\n');
  assert.equal(shell(box, upload).decision, 'deny');
  checkRun(ctx);
  assert.equal(shell(box, upload).decision, 'force_ask');
});

test('an unrelated passing command that mentions the file as text is not an artifact check', t => {
  const { box, ctx } = setup(t, 'grep -q report.md source.txt');
  checkRun(ctx);
  assert.equal(shell(box, upload).decision, 'deny');
  const swapped = setup(t, quality.replace('--artifact report.md --source source.txt', '--artifact other.md --source report.md'));
  checkRun(swapped.ctx);
  assert.equal(shell(swapped.box, upload).decision, 'deny');
});

test('an altered brief, a broken chain or an unbound fingerprint cannot stand in for a sealed receipt', t => {
  const { box, ctx, dir } = setup(t);
  checkRun(ctx);
  const { run } = findOpen(ctx);
  run.brief.goal = 'Changed after check';
  saveRun(dir, run);
  assert.equal(shell(box, upload).decision, 'deny');
  run.brief.goal = 'Attendance report';
  saveRun(dir, run);
  appendFileSync(join(dir, 'steps.jsonl'), '{}\n');
  assert.equal(shell(box, upload).decision, 'deny');
  const unsealed = setup(t);
  checkRun({ ...unsealed.ctx, fingerprint: () => null });
  assert.equal(shell(unsealed.box, upload).decision, 'deny');
  const damaged = setup(t);
  const { results } = checkRun(damaged.ctx);
  appendFileSync(join(damaged.dir, results[0].log), 'altered\n');
  assert.equal(shell(damaged.box, upload).decision, 'deny');
});

test('an idle workspace and a coding run do not acquire a noncoding publication gate', t => {
  const box = sandbox(t);
  assert.equal(decisionDescription(shell(box, upload), 'run_command').guard, 'send-out');
  openRun(context(box, { model: NEON }), { task: 'Fix failing unit tests in parser.js' });
  assert.equal(decisionDescription(shell(box, upload), 'run_command').guard, 'send-out');
});
