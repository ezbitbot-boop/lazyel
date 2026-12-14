import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../lib/hooks.mjs';
import { sandbox } from '../fixtures/kit.mjs';

const rows = [
  ['view_file', { Path: 'notes.md', StartLine: 1 }, 'allow'],
  ['read_file', { AbsolutePath: 'notes.md', EndLine: 3 }, 'allow'],
  ['write_file', { Path: 'notes.md', Content: 'Hello' }, 'allow'],
  ['multi_replace_file_content', { TargetFile: 'notes.md', ReplacementChunks: [{ ReplacementContent: 'Hello' }] }, 'allow'],
  ['multi_replace_file_content', { TargetFile: 'notes.md', ReplacementChunks: [{}] }, 'deny'],
  ['multi_replace_file_content', { TargetFile: '', ReplacementChunks: [] }, 'deny'],
];

for (const [i, [name, args, decision]] of rows.entries()) {
  test(`file decision baseline ${i + 1}: ${name} → ${decision}`, t => {
    const { home, workspace } = sandbox(t);
    const result = handle('PreToolUse', { cwd: workspace, toolCall: { name, args } }, { LAZYEL_HOME: home });
    assert.equal(result.decision, decision);
  });
}
