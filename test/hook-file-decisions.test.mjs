import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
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

test('a large overwrite or exact replacement asks about lost lines, not a short edit or a new file', t => {
  const { home, workspace } = sandbox(t);
  const call = (name, args, lastUserInput = '오타만 고쳐 줘') => handle('PreToolUse',
    { cwd: workspace, lastUserInput, toolCall: { name, args } }, { LAZYEL_HOME: home });
  const TargetFile = 'chapter.md';
  const rows = Array.from({ length: 10 }, (_, i) => `paragraph ${i}\r\n`);
  writeFileSync(join(workspace, TargetFile), rows.join(''));
  const CodeContent = rows.slice(0, 6).join('');
  const rewrite = call('write_to_file', { TargetFile, CodeContent, Overwrite: true });
  assert.equal(rewrite.decision, 'ask');
  assert.match(rewrite.reason, /내용 대량 삭제.*10줄.*6줄/);
  assert.doesNotMatch(rewrite.reason, /paragraph/);
  const chunk = { TargetContent: rows.slice(6).join(''), ReplacementContent: '' };
  const intended = call('replace_file_content', { TargetFile, ...chunk }, '중복 문단을 삭제하고 정리해 줘');
  assert.equal(intended.decision, 'ask');
  assert.match(intended.reason, /정리 요청 있음/);
  const chunks = [rows.slice(0, 2), rows.slice(5, 7)].map(part => ({ TargetContent: part.join(''), ReplacementContent: '' }));
  assert.equal(call('multi_replace_file_content', { TargetFile, ReplacementChunks: chunks }).decision, 'ask');
  assert.equal(call('write_file', { Path: TargetFile, Content: rows.slice(0, 7).join('') }).decision, 'allow');
  assert.equal(call('write_to_file', { TargetFile: 'new.md', CodeContent }).decision, 'allow');
  assert.equal(call('replace_file_content', { TargetFile, TargetContent: rows[0], ReplacementContent: 'intro\n' }).decision, 'allow');
});

test('missing functions or headings still ask when filler keeps the line count unchanged', t => {
  const { home, workspace } = sandbox(t);
  for (const [file, text] of [['page.md', '# A\n## B\n## C\n'], ['app.js', 'function a() {}\nfunction b() {}\nfunction c() {}\n']]) {
    writeFileSync(join(workspace, file), text);
    const result = handle('PreToolUse', {
      cwd: workspace, lastUserInput: '삭제하지 마', toolCall: { name: 'write_file', args: { Path: file, Content: 'a\nb\nc\n' } },
    }, { LAZYEL_HOME: home });
    assert.equal(result.decision, 'ask', file);
    assert.match(result.reason, /내용 대량 삭제/);
    assert.doesNotMatch(result.reason, /정리 요청 있음/);
  }
});
