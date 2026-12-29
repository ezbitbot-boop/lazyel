import '../fixtures/isolated-git.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { NEON, sandbox } from '../fixtures/kit.mjs';
import { impactedTests, staleImports } from '../lib/guards/impact.mjs';
import { classify } from '../lib/classify.mjs';
import { loadConfig } from '../lib/config.mjs';

function project(t) {
  const {workspace} = sandbox(t);
  const git = (...args) => execFileSync('git', args, {cwd:workspace});
  git('init', '-q');
  const put = (name, body) => {
    mkdirSync(dirname(join(workspace, name)), {recursive:true});
    writeFileSync(join(workspace, name), body);
  };
  return {workspace, git, put};
}

for (const list of [
  '/* public */ save', 'save /* stable */', '// keep\nsave', 'save // kept\n',
  'write /* rename */ as save // public\n', 'write as /* exposed */ save', 'save /* } */ , load',
  'load, /*\n next \n*/ save,', 'load, // next\n save', '/* { old } */ write as save /* alias */',
]) test('export with comment ' + list, t => {
  const {workspace, put} = project(t);
  put('api.js', `export {${list}} from './storage.js';`);
  put('user.js', "import {save} from './api.js';");
  assert.deepEqual([...staleImports(workspace, new Map([['api.js',['save']]]))], []);
});

test('a stale named import still points to the deleted export', t => {
  const {workspace, put} = project(t);
  put('api.js', 'export {save as store};');
  put('user.js', "import {save as persist} from './api.js';");
  assert.deepEqual([...staleImports(workspace, new Map([['api.js',['save']]]))],
    [{file:'user.js', target:'api.js', name:'save'}]);
});

for (const [file, consumer, code] of [
  ['api.js','a.test.js',"import './api.js'"], ['old.mjs','a.spec.mjs',"import('./old.mjs')"],
  ['x.cjs','a.test.cjs',"require('./x.cjs')"], ['store.ts','a.spec.ts',"import {x} from './store'"],
  ['lib/data.js','test/a.test.js',"import '../lib/data.js'"], ['ui.jsx','ui.test.jsx',"import './ui.jsx'"],
  ['모듈.js','한글.test.js',"import './모듈.js'"], ['space name.js','app.cy.js',"import './space name.js'"],
  ['view.tsx','__tests__/v.tsx',"import '../view.tsx'"], ['util.py','test_main.py','import util'],
]) test('tracked deletion ' + file, t => {
  const {workspace, git, put} = project(t);
  put(file, '');
  put(consumer, code);
  git('add', '--', file, consumer);
  unlinkSync(join(workspace, file));
  const result = impactedTests(workspace, [file]);
  assert.deepEqual(result.tests.map(row => row.via), [[file, consumer]]);
  assert.ok(!result.incomplete);
});

test('a skipped oversized source still makes impact incomplete', t => {
  const {workspace, put} = project(t);
  put('large.js', ' '.repeat(1024 * 1024 + 1));
  const result = impactedTests(workspace, ['large.js']);
  assert.equal(result.incomplete, true);
  assert.deepEqual(result.problems, [{path:'large.js', reason:'skipped'}]);
});

const config = loadConfig({home:'/nonexistent-lazyel-home'});
const source = task => classify(task, {config, model:NEON}).summarySource;
for (const task of [
  'Summarize what went into guide.md', 'Summarize what goes into "guide.md"',
  'Summarize the changes going into `guide.md`', 'Summarize what has gone into guide.md',
  'Summarize the output guide.md', '`guide.md`에 채워진 내용을 요약',
  '`guide.md`에 채워 넣은 내용을 요약해 줘', '`guide.md`에 채워 준 부분을 정리해 줘',
  '`guide.md`에 미리 채워 둔 내용을 요약', '`guide.md`에 채워 놓은 글을 요약해 줘',
]) test('summary input ' + task, () => assert.equal(source(task), 'guide.md'));

test('a summary destination cannot supply its own source', () => {
  for (const task of ['Summarize the meeting into out.md', 'Summarize the meeting, output "out.md"',
    '회의 요약으로 out.md를 채워 줘', '회의를 요약해서 out.md 파일로 줘']) assert.equal(source(task), null, task);
});

for (const task of [
  'guide.md에 채워진 내용을 요약', '"guide.md"에 채워진 항목을 정리해 줘',
  'guide.md에 미리 채워 둔 내용을 요약', '"guide.md"에 채워 준 내용을 요약해 줘',
  'guide.md에 채워 넣은 부분을 요약', 'guide.md에 채워 놓은 문구를 정리해 줘',
  'guide.md에 채워넣은 목록을 요약', '"guide.md"에 채워둔 글을 요약해 줘',
  'guide.md에 지난주에 채워준 기록을 요약', '"guide.md"에 채워놓은 표를 정리해 줘',
]) test('source particle in ' + task, () => assert.equal(source(task), 'guide.md'));

test('a request to fill a document still names the destination', () => {
  for (const task of ['guide.md에 요약을 채워 줘', '"guide.md"에 요약을 채워 넣어 줘', 'guide.md에 요약해 줘']) {
    assert.equal(source(task), null, task);
  }
});
