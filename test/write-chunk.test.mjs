import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { handle } from '../lib/hooks.mjs';
import { openRun, writeBrief } from '../lib/run.mjs';
import { context, sandbox } from '../fixtures/kit.mjs';

const write = (box, content, name = 'write_to_file') => handle('PreToolUse', {
  cwd: box.workspace,
  toolCall: { name, args: { TargetFile: join(box.workspace, 'src/big.mjs'), CodeContent: content } },
}, { LAZYEL_HOME: box.home });

test('during a run one oversized file write is refused and asked to be split; outside a run it passes', (t) => {
  const box = sandbox(t);
  const big = 'x'.repeat(30000);
  assert.equal(write(box, big).decision, 'allow');

  const ctx = context(box);
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  const refused = write(box, big);
  assert.equal(refused.decision, 'deny');
  assert.match(refused.reason, /30000 B, 상한 24000 B\)\. 나눠서 쓴다/);
  assert.match(write(box, 'line\n'.repeat(300)).reason, /300줄, 상한 250줄/);
  assert.equal(write(box, 'export const a = 1;\n').decision, 'allow');
});

test('edit_file sums all Replacement bytes and lines, not the matched targets', t => {
  const box = sandbox(t);
  openRun(context(box), { task: '실패하는 테스트를 고쳐 줘' });
  const edit = parts => handle('PreToolUse', { cwd: box.workspace, toolCall: { name: 'edit_file', args: {
    Path: join(box.workspace, 'src/a'), Edits: parts.map(Replacement => ({ Target: 'x'.repeat(25000), Replacement })),
  } } }, { LAZYEL_HOME: box.home });
  assert.equal(edit(['한'.repeat(4000), '한'.repeat(4000)]).decision, 'allow');
  assert.match(edit(['한'.repeat(4000), '한'.repeat(4001)]).reason, /24003 B/);
  assert.equal(edit(['a\n'.repeat(125), 'b\n'.repeat(125)]).decision, 'allow');
  assert.match(edit(['a\n'.repeat(125), 'b\n'.repeat(126)]).reason, /251줄/);
});

test('the limits come from lz.writeChunk in the user config', (t) => {
  const box = sandbox(t, { userConfig: { lz: { writeChunk: { bytes: 50000, lines: 1000 } } } });
  const ctx = context(box);
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  assert.equal(write(box, 'x'.repeat(30000)).decision, 'allow');
  assert.equal(write(box, 'x'.repeat(60000)).decision, 'deny');
});
