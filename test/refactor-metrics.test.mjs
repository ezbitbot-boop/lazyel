import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { refactorMetrics, metricDelta } from '../lib/refactor-metrics.mjs';

function tree(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'lz-metrics-')));
  t.after(() => rmSync(root, { recursive:true, force:true }));
  return root;
}

test('snapshot and signed per-file changes are estimates, never author attribution', t => {
  const root = tree(t), put = (p,s) => writeFileSync(join(root,p),s);
  const block = 'const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\n';
  put('helper.ts','export function live() {}\nexport const dead = () => 1;\n');
  put('main.ts',"import { live as use } from './helper';\nuse();\n");
  put('a.js',block); put('b.js',block);
  const before = refactorMetrics(root);
  assert.equal(before.complete,true); assert.equal(before.functionCount,2);
  assert.equal(before.unreferencedExports,1); assert.equal(before.duplicateBlocks,1);
  rmSync(join(root,'b.js')); put('helper.ts','export function live() {}\n');
  const delta = metricDelta(before,refactorMetrics(root));
  assert.equal(delta.contributor,'unknown'); assert.equal(delta.functionCount,-1);
  assert.equal(delta.duplicateBlocks,-1); assert.equal(delta.unreferencedExports,-1);
  assert.deepEqual(delta.fileLines,{'b.js':-4,'helper.ts':-1}); assert.equal(delta.lineCount,-5);
});

test('does not follow links or read excluded directories', t => {
  const root = tree(t);
  // Darwin's canonical temporary directory itself lives under /private.
  const protectedDir = 'lz-protected-fixture';
  for (const dir of ['dist','.hidden',protectedDir]) {
    mkdirSync(join(root,dir)); writeFileSync(join(root,dir,'secret.js'),'function secret() {}');
  }
  symlinkSync(join(root,protectedDir,'secret.js'),join(root,'alias.js'));
  writeFileSync(join(root,'ok.js'),'// function pretend() {}\n');
  const m = refactorMetrics(root,[protectedDir]); assert.deepEqual(m.fileLines,{'ok.js':1}); assert.equal(m.functionCount,0);
});

test('dynamic imports and graph-external public entry points abstain from unused estimates', t => {
  const root = tree(t);
  writeFileSync(join(root,'api.js'),'export function api() {}');
  for (const source of ['', 'import(someName);']) {
    writeFileSync(join(root,'entry.js'),source);
    const m = refactorMetrics(root); assert.equal(m.unreferencedExports,null); assert.ok(m.reason);
    assert.equal(metricDelta(m,m).unreferencedExports,null);
  }
});

test('exceeding the source bound yields no fabricated deltas', t => {
  const root = tree(t), before = refactorMetrics(root);
  writeFileSync(join(root,'big.js'),' '.repeat(1024*1024));
  const after = refactorMetrics(root); assert.equal(after.complete,false); assert.ok(after.reason);
  assert.equal(metricDelta(before,after).lineCount,null);
});
