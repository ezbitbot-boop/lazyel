import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listTree } from '../lib/run.mjs';
import { refactorWrite, refactorShell, previewStalePatch } from '../lib/refactor-guard.mjs';

test('radius counts the projected union, permits recovery, and authenticates the latest green', t => {
  const workspace = mkdtempSync(join(tmpdir(), 'lz-radius-'));
  t.after(() => rmSync(workspace, {recursive:true, force:true}));
  const dir = join(workspace, '.lazyel');
  mkdirSync(dir);
  const baseline = listTree(workspace);
  writeFileSync(join(dir, 'tree-open.json'), baseline.text);
  const open = {workspace, dir, run:{openTree:baseline.hash, refactor:{}}};
  for (const name of ['a','b']) writeFileSync(join(workspace,name), name);
  assert.equal(refactorWrite(open,['a']), null);
  assert.equal(refactorWrite(open,['c']).decision, 'deny');
  const green = listTree(workspace);
  open.run.refactor.greenHash = green.hash;
  assert.equal(refactorWrite(open,['a']).decision, 'deny');
  writeFileSync(join(dir,'refactor-green.json'),green.text);
  open.run.refactor.radius = 1;
  assert.equal(refactorWrite(open,['c']), null);
  assert.equal(refactorWrite(open,['c','d']).decision, 'deny');
});

for (const [current, before, line, status] of [
  ['a','a',1,'unchanged'], ['a\nb','b',2,'unchanged'], ['a\nb','a\nb',1,'unchanged'],
  ['x\na','a',1,'shifted'], ['a','a',2,'shifted'], ['x\na\nb','a\nb',1,'shifted'],
  ['a\na','a',1,'ambiguous'], ['a\nb\na\nb','a\nb',2,'ambiguous'], ['a\nx\na','a',3,'ambiguous'],
  ['a changed','a',1,'stale'], ['b','a',1,'stale'], ['x','','1','stale'],
]) test(`preview ${status}: ${JSON.stringify([current,before,line])}`, () => {
  assert.equal(previewStalePatch(current,{before,startLine:line}).status,status);
});

test('literal reads and commits remain available; opaque writes do not', () => {
  const check = (line,argv) => refactorShell(line,[{argv,redirs:[]}],null);
  assert.equal(check('cat a',['cat','a']),null);
  assert.equal(check('git commit -m "batch one"',['git','commit','-m','batch one']),null);
  for (const [line,argv] of [['cat a > b',['cat','a']], ['rg --pre=script x',['rg','--pre=script','x']], ['git diff --output=out',['git','diff','--output=out']], ['node tool',['node','tool']]]) {
    assert.equal(check(line,argv).decision,'deny');
  }
});

test('reading the history, one file\'s diff or a range of lines is a read; writing through the same tools is not', () => {
  const decide = (line) => refactorShell(line, [{ argv: line.split(' '), redirs: [] }], null)?.decision ?? 'allow';
  for (const line of ['git log --oneline -5', 'git diff HEAD -- src/a.js', 'git show HEAD~1', 'sed -n 10,40p src/a.js']) assert.equal(decide(line), 'allow', line);
  for (const line of ['git log --output=x', 'git diff --ext-diff', 'sed -n 1,5w src/a.js', 'sed -n 1,5p src/a.js -i', 'sed -i 1,5p src/a.js']) assert.equal(decide(line), 'deny', line);
});
