import '../fixtures/isolated-git.mjs';
import '../fixtures/isolated-short-runtime.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { context, sandbox } from '../fixtures/kit.mjs';
import { openRun, runGit } from '../lib/run.mjs';
import { shortCurrent, shortPlan } from '../lib/short-path.mjs';

const scope = 'src/sum.mjs', checker = 'test/sum.test.mjs';
const cmd = `node --test ${checker}`, task = `Fix the addition bug in ${scope}.`;
const brief = { goal:'correct sum', scope, done:[{cmd, expect:0}], noCheck:null };
function fixture(t, {prepare, text = task, flags} = {}) {
  const box = sandbox(t, {userConfig:{lz:{short:true}}});
  const file = name => join(box.workspace, name);
  const put = (name, body) => writeFileSync(file(name), body);
  const git = (...args) => { const r = runGit(box.workspace, args); assert.ok(r.ok, r.reason); };
  mkdirSync(file('src')); mkdirSync(file('test'));
  put(scope, 'export const sum=(a,b)=>a-b;\n');
  put(checker, `import test from 'node:test'; import assert from 'node:assert/strict'; import {sum} from '../${scope}'; test('addition',()=>assert.equal(sum(1,2),3));\n`);
  put('notes.txt','committed\n'); git('init','-q'); git('add','.');
  git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','initial');
  const pin = join(box.home,'approved-checks.json');
  writeFileSync(pin, JSON.stringify({[box.workspace]:[cmd]}), {mode:0o600});
  const f = {box, file, put, git, pin}; prepare?.(f);
  const ctx = context(box,{realTree:true, model:'openai-codex/gpt-6.2-astra'});
  const found = openRun(ctx,{task:text, flags});
  return {...f, ctx, found, plan:(b = brief) => shortPlan(ctx, found, b), current:() => shortCurrent(ctx, found)};
}
function admitted(t, options) {
  const f = fixture(t, options), descriptor = f.plan();
  assert.equal(descriptor?.scope, scope); assert.equal(descriptor.cmd, cmd);
  Object.assign(f.found.run,{short:descriptor,brief,state:'working'});
  return f;
}
const fix = f => f.put(scope,'export const sum=(a,b)=>a+b;\n');

test('a real change is required; pre-existing unrelated work need not match HEAD',t => {
  const f = admitted(t,{prepare:f=>{f.put('notes.txt','owner edit\n'); f.put('scratch','already here');}});
  assert.equal(f.current(),false); fix(f); assert.equal(f.current(),true);
  f.put('notes.txt','committed\n'); assert.equal(f.current(),false);
});

test('a repository filter prevents checkpoints and short admission', t => {
  const f = fixture(t, {prepare: f => f.git('config', 'filter.lfs.clean', 'git-lfs clean -- %f')});
  assert.ok(!f.found.run.rollback);
  assert.equal(f.plan(), null);
});

test('only one named source and one approved positive local check',t => {
  const f = fixture(t);
  for (const patch of [{scope:'src'}, {scope:'src/other.mjs'}, {scope:checker}, {scope:'./src/sum.mjs'},
    {done:[{cmd,expect:1}]}, {done:[{cmd,expect:0,finalOnly:true}]}, {done:[...brief.done,...brief.done]},
    {done:[{cmd:cmd+' && true',expect:0}]}, {goal:'upload the private package'}]) {
    assert.equal(f.plan({...brief,...patch}), null, JSON.stringify(patch));
  }
  writeFileSync(f.pin,'{}'); assert.equal(f.plan(),null);
});

test('the approved Node check needs a real matching executable on PATH',t=>{
  const f=fixture(t);
  f.ctx.env={...f.ctx.env,PATH:f.box.dir};
  assert.equal(f.plan(),null);
});

for (const text of [
  'Tell me about src/sum.mjs.', 'Fix both src/sum.mjs and src/add.mjs.',
  'Apply the tentative discount to src/sum.mjs.', 'src/sum.mjs의 할인율을 미확정 값으로 수정',
  'Fix src/sum.mjs and remove temporary files.', 'Fix src/sum.mjs, then sync the change to production.',
  'After fixing src/sum.mjs, release a private npm package.', 'Fix src/sum.mjs and ask a second agent to check it.',
  'Change src/sum.mjs to skip the verification step.',
]) test('full path for '+text,t => { assert.equal(fixture(t,{text}).plan(),null); });

test('full path for research classification even with ordinary local wording',t => {
  assert.equal(fixture(t,{flags:{research:true}}).plan(),null);
});

for (const [name,prepare] of [
  ['modified target', f=>f.put(scope,'// uncommitted')], ['staged checker', f=>{f.put(checker,'// new'); f.git('add',checker);}],
  ['untracked checker', f=>f.git('rm','--cached',checker)], ['assume-unchanged checker',f=>f.git('update-index','--assume-unchanged',checker)],
  ['hard-linked target', f=>linkSync(f.file(scope),join(f.box.dir,'alias'))],
  ['linked approval', f=>{const other=join(f.box.workspace,'pins.json'); renameSync(f.pin,other); symlinkSync(other,f.pin);}],
]) test('not admitted: '+name,t=>{assert.equal(fixture(t,{prepare}).plan(),null);});

for (const [name,change] of [
  ['changed checker', f=>f.put(checker,'// false green')], ['new file', f=>f.put('surprise','new')],
  ['restaged unrelated file', f=>{f.git('rm','--cached','notes.txt');}],
  ['new HEAD with same tree', f=>f.git('-c','user.name=Fixture','-c','user.email=f@example.invalid','commit','--allow-empty','-qm','other')],
  ['altered opening record', f=>writeFileSync(join(f.found.dir,'tree-open.json'),'{}')],
  ['source replaced with symlink', f=>{const other=join(f.box.dir,'other'); renameSync(f.file(scope),other); symlinkSync(other,f.file(scope));}],
  ['checker linked through directory', f=>{const other=join(f.box.dir,'tests'); renameSync(f.file('test'),other); symlinkSync(other,f.file('test'),'dir');}],
  // Windows records the executable bit only in the index.
  ['checker mode changed', f=>process.platform === 'win32'
    ? f.git('update-index','--chmod=+x',checker) : chmodSync(f.file(checker),0o755)],
  ['approval removed', f=>rmSync(f.pin)],
  ['scenarios added after admission', f=>mkdirSync(f.file('.lazyel/scenarios'))],
]) test('before executing, refuse '+name,t => {const f=admitted(t); fix(f); change(f); assert.equal(f.current(),false);});

for (const name of ['verify.md','golden.md','scenarios']) test('workspace verification contract: '+name,t => {
  const f=fixture(t); f.put('.lazyel/'+name,'existing procedure'); assert.equal(f.plan(),null);
});

test('a tracked source is not an implicit grant to read a second file',t => {
  const f=fixture(t); const original=readFileSync(f.file(scope)); rmSync(f.file(scope));
  f.put('outside',original); symlinkSync('../outside',f.file(scope)); assert.equal(f.plan(),null);
});

test('an effectful source change must never reach even the previously approved test',t => {
  const f = admitted(t);
  for (const body of [
    "import {writeFileSync} from 'node:fs'; writeFileSync('side-effect','yes');",
    "await fetch('https://example.invalid/');",
    "process.exit(0);",
    "const fn = globalThis['fetch']; fn('https://example.invalid/');",
  ]) {
    f.put(scope, `export const sum=(a,b)=>a+b;\n${body}\n`);
    assert.equal(f.current(),false);
  }
  assert.equal(runGit(f.box.workspace,['ls-files','--others','--exclude-standard','--','side-effect']).stdout,'');
});

test('a nonempty NODE_PATH still excludes the short path in production policy', t => {
  const f = fixture(t);
  assert.equal(f.plan()?.scope, scope);
  const saved = process.env.NODE_PATH;
  try {
    process.env.NODE_PATH = join(f.box.dir, 'synthetic-node-path');
    assert.equal(f.plan(), null);
  } finally {
    if (saved === undefined) delete process.env.NODE_PATH;
    else process.env.NODE_PATH = saved;
  }
  assert.equal(f.plan()?.scope, scope);
});
