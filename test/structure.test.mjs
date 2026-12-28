import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { changedDocStructure, lintJson, lintMarkdown } from '../lib/guards/structure.mjs';
import { checkRun, openRun, reportRun, writeBrief } from '../lib/run.mjs';
import { context, fakeExec, sandbox } from '../fixtures/kit.mjs';

test('markdown structure: empty heading, empty link text, short table row, unclosed fence', () => {
  const md = [
    '# 제목',
    '##',
    '[](https://example.com) 와 ![](img.png) 와 [글](a.md)',
    '',
    '| a | b | `x|y` |',
    '| --- | --- | --- |',
    '| 1 | 2 | 3 |',
    '| 1 | 2 |',
    '',
    '```js',
    '| 이것은 | 표가 아니다 |',
    '##',
    '```',
    '~~~',
    'never closed',
  ].join('\n');
  assert.deepEqual(lintMarkdown(md).map((h) => [h.line, h.rule]), [
    [2, 'heading-empty'], [3, 'link-empty'], [8, 'table-cells'], [14, 'fence-unclosed'],
  ]);
  assert.deepEqual(lintMarkdown('# ok\n\n| a |\n|---|\n| 1 |\n\n```\ncode\n```\n'), []);
});

test('a closing fence outside a list may indent by three spaces but not four', () => {
  const lint = close => lintMarkdown('```md\n' + close + '\n## 다음 단계').map(h => h.rule);
  assert.deepEqual(lint('   ```'), []);
  assert.deepEqual(lint('    ```'), ['fence-unclosed']);
  assert.deepEqual(lintMarkdown('- 예시\n  ```md\n    ```\n'), []);
});

test('a quoted fence shown inside a code example does not close the example', () => {
  assert.deepEqual(lintMarkdown('```md\n> ```\n```\n## 다음 단계'), []);
  assert.deepEqual(lintMarkdown('```md\n> ```\n## 다음 단계').map(h => [h.line, h.rule]), [[1, 'fence-unclosed']]);
});

test('json structure: empty and broken files only', () => {
  assert.deepEqual(lintJson('{"a": 1}'), []);
  assert.deepEqual(lintJson('  \n').map((h) => h.rule), ['json-empty']);
  assert.deepEqual(lintJson('{"a": 1,}').map((h) => h.rule), ['json-broken']);
});

test('the report checks the Markdown and JSON files the run changed', (t) => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'README.md'), '# app\n');
  const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: box.workspace }).status, 0);
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'init');

  const ctx = context(box, { exec: fakeExec([{ exit: 0, output: 'ok\n' }]) });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '문서가 맞다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'README.md' });
  writeFileSync(join(box.workspace, 'README.md'), '# app\n\n```sh\nnpm test\n');
  writeFileSync(join(box.workspace, 'data.json'), '{"a": }');
  checkRun(ctx);
  assert.equal(reportRun(ctx, { did: ['README.md를 고쳤다'] }).status, 'gate');
  const { report } = reportRun(ctx, { did: ['README.md를 고쳤다'] });
  assert.match(report.text, /, 글 구조 2건\n/);
  assert.match(report.text, /\n- 글 구조 README\.md:3 fence-unclosed: 닫히지 않은 코드 울타리\n- 글 구조 data\.json:1 json-broken: /);
});

test('settings files may hold comments, a byte-order mark is no fault, and a code span is not a fence', () => {
  const jsonc = '{\n  // strict\n  "url": "http://a/b", /* c */\n  "list": [1, 2,],\n}\n';
  for (const file of ['tsconfig.json', 'app/tsconfig.build.json', '.vscode/settings.json']) assert.deepEqual(lintJson(jsonc, file), [], file);
  assert.deepEqual(lintJson(jsonc, 'data.json').map((h) => h.rule), ['json-broken']);
  assert.deepEqual(lintJson('{\n  // strict\n  "a": }\n', 'tsconfig.json').map((h) => h.rule), ['json-broken']);
  assert.deepEqual(lintJson('\uFEFF{"a": 1}'), []);
  assert.deepEqual(lintMarkdown('```npm test``` 를 돌린다\n\n다음 줄\n'), []);
});

test('a file that was already broken, or test data broken on purpose, is not a fault of the run', (t) => {
  const box = sandbox(t);
  const put = (name, text) => writeFileSync(join(box.workspace, name), text);
  mkdirSync(join(box.workspace, 'test/fixtures'), { recursive: true });
  put('old.md', '# 전\n\n```sh\nnpm test\n');
  put('ok.json', '{"a": 1}');
  const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: box.workspace }).status, 0);
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'init');
  put('old.md', '# 후\n\n```sh\nnpm test\n');
  put('test/fixtures/broken.json', '{"a":');
  assert.deepEqual(changedDocStructure(box.workspace, 'HEAD'), []);
  put('ok.json', '{"a": }');
  assert.deepEqual(changedDocStructure(box.workspace, 'HEAD').map((h) => [h.file, h.rule]), [['ok.json', 'json-broken']]);
});

test('a fence closes only inside its own quotation and indentation', () => {
  for (const prefix of ['', '> ', '> > ', '>> ', '   > ']) {
    for (const marker of ['~~~', '```']) {
      const example = [prefix + marker + 'md', prefix + '> ' + marker, prefix + '   ' + marker];
      assert.deepEqual(lintMarkdown(example.join('\n')), []);
    }
  }
  assert.deepEqual(lintMarkdown('- item\n  ~~~\n      ~~~').map(x => x.rule), ['fence-unclosed']);
});

test('nested fences use their own item content column, including tab stops', () => {
  for (const prefix of ['    - ', '    2. ', '\t- ', '    + ', '    * ', '    - - ', '      - ', '\t\t+ ', '    10) ', '  -\t']) {
    const indent = prefix.replace(/[^\t]/g, ' ');
    const open = '1. 설치\n' + prefix + '```sh\n' + indent + 'npm ci\n';
    assert.deepEqual(lintMarkdown(open + indent + '``` '), [], prefix);
    assert.deepEqual(lintMarkdown(open + indent + '    ```').map(h => h.rule), ['fence-unclosed'], prefix);
  }
  assert.deepEqual(lintMarkdown('- a\n    - b\n        - c\n          ~~~\n          ~~~\n  ~~~\n     ~~~'), []);
});
