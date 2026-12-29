import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { context, sandbox } from '../fixtures/kit.mjs';
import { mutate } from '../lib/mutate.mjs';
import { sha256 } from '../lib/util.mjs';

const unit = name => `import test from 'node:test';import assert from 'node:assert/strict';import {add} from './add.mjs';test('${name}',()=>{`;
function project(t) {
  const ctx = context(sandbox(t), { exec: null });
  const put = (name, text) => writeFileSync(join(ctx.workspace, name), text);
  put('add.mjs', 'export const add=(a,b)=>a+b;\n');
  put('keep.test.mjs', unit('sum') + 'assert.equal(add(2,3),5);});\n');
  put('weak.test.mjs', unit('exists') + "assert.equal(typeof add,'function');});\n");
  return { ctx, put };
}
const checks = [{ name: 'keep', cmd: 'node --test keep.test.mjs' }, { name: 'weak', cmd: 'node --test weak.test.mjs' }];
const base = { file: 'add.mjs', find: 'a+b', replace: 'a-b', checks, expect: 'Expected values to be strictly equal', timeoutSec: 60 };

test('separates the check that catches a behavior break for the expected reason from one that misses it; the workspace is never written', t => {
  const { ctx } = project(t);
  const before = sha256(readFileSync(join(ctx.workspace, 'add.mjs')));
  const out = mutate(ctx, base);
  assert.deepEqual(out.checks.map(c => [c.name, c.result]), [['keep', 'caught'], ['weak', 'missed']], out.reason);
  assert.equal(out.status, 'verified', out.reason);
  assert.equal(out.restoredSha256, before);
  assert.equal(sha256(readFileSync(join(ctx.workspace, 'add.mjs'))), before);
  assert.equal(mutate(ctx, { ...base, require: ['weak'] }).status, 'failed');
  assert.equal(mutate(ctx, { ...base, require: ['keep'] }).status, 'verified');
});

test('mutate preserves non-UTF-8 bytes outside the requested edit', t => {
  const { ctx, put } = project(t);
  const original = Buffer.from('name=café\nlimit=4\n', 'latin1');
  put('settings.ini', original);
  put('label.cjs', `const [name, limit] = require('node:fs').readFileSync('settings.ini', 'latin1').split('\\n');
    console.log(limit);
    if (name !== 'name=café') { console.error('wrong label'); process.exitCode = 1; }`);
  const result = mutate(ctx, {
    file: 'settings.ini', find: 'limit=4', replace: 'limit=10', expect: 'wrong label',
    checks: [{ name: 'label', cmd: 'node label.cjs' }],
  });
  assert.ok(result.checks.length, result.reason);
  assert.equal(result.checks[0].result, 'missed');
  assert.deepEqual(result.checks[0].tail, ['limit=10']);
  assert.equal(result.status, 'failed');
  assert.deepEqual(readFileSync(join(ctx.workspace, 'settings.ini')), original);
});

test('a failure for another reason, a mutant that does not parse, or a red start is not detection', t => {
  const { ctx, put } = project(t);
  const other = mutate(ctx, { ...base, expect: 'no such failure text' });
  assert.equal(other.status, 'failed', other.reason);
  assert.equal(other.checks[0].result, 'other-failure');
  const broken = mutate(ctx, { ...base, replace: 'a+' });
  assert.equal(broken.status, 'inconclusive');
  assert.match(broken.reason, /parse/);
  assert.ok(broken.checks.every(c => c.result !== 'caught'));
  put('add.mjs', 'export const add=(a,b)=>a+b+1;\n');
  const red = mutate(ctx, { ...base, find: 'a+b+1' });
  assert.equal(red.status, 'inconclusive');
  assert.match(red.reason, /baseline/);
});

test('refuses an ambiguous edit, a no-op, an unknown required check or a path outside the workspace before running anything', t => {
  const { ctx } = project(t);
  for (const bad of [{ find: 'a' }, { replace: 'a+b' }, { find: '' }, { require: ['nope'] }, { file: '../add.mjs' }, { file: '.lazyel/x' },
    { checks: [{ name: 'keep', cmd: 'node --test keep.test.mjs' }, { name: 'keep', cmd: 'node --test weak.test.mjs' }] }, { expect: '' }]) {
    assert.throws(() => mutate(ctx, { ...base, ...bad }), /mutate/);
  }
});

test('links inside the workspace join the copy, and a file outside is never changed through one', { skip: process.platform === 'win32' && 'links need a privilege on Windows' }, t => {
  const { ctx, put } = project(t);
  const at = (...parts) => join(ctx.workspace, ...parts);
  mkdirSync(at('packages'));
  mkdirSync(at('node_modules'));
  renameSync(at('add.mjs'), at('packages', 'add.mjs'));
  symlinkSync('../packages', at('node_modules', 'pkg'));
  put('keep.test.mjs', (unit('sum') + 'assert.equal(add(2,3),5);});\n').replace('./add.mjs', './node_modules/pkg/add.mjs'));
  const only = { ...base, checks: [checks[0]] };
  // Named by its own path or through the link, the check runs the changed copy.
  for (const file of ['packages/add.mjs', 'node_modules/pkg/add.mjs']) {
    const out = mutate(ctx, { ...only, file });
    assert.deepEqual([out.status, out.file], ['verified', join('packages', 'add.mjs')]);
  }
  const outside = join(ctx.workspace, '..', 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'add.mjs'), 'export const add=(a,b)=>a+b;\n');
  symlinkSync(outside, at('ext'));
  assert.throws(() => mutate(ctx, { ...only, file: 'ext/add.mjs' }), /작업 폴더 안/);
});

test('baseline build artifacts do not hide the changed input', t => {
  const { ctx, put } = project(t);
  put('value.txt', 'A');
  put('check.cjs', `const fs = require('node:fs');
    if (!fs.existsSync('build.txt')) fs.copyFileSync('value.txt', 'build.txt');
    if (fs.readFileSync('build.txt','utf8') !== 'A') throw Error('wrong value');`);
  const out = mutate(ctx, { file: 'value.txt', find: 'A', replace: 'B', expect: 'wrong value',
    checks: [{ name: 'build', cmd: 'node check.cjs' }] });
  assert.equal(out.status, 'verified', out.reason);
});

test('Python source lines printed by SyntaxError are not evidence of detection', t => {
  if (spawnSync('python3', ['--version']).status !== 0) return t.skip('requires python3');
  const { ctx, put } = project(t);
  put('limits.py', 'def limit(a,b):\n    if a >= b: raise ValueError("quantity must be positive")\n    return a+b\n');
  put('check.py', 'from limits import limit\nassert limit(2,3) == 5, "limit mismatch"\n');
  const opts = { file: 'limits.py', checks: [{ name: 'limits', cmd: 'python3 check.py' }] };
  for (const [find, replace, expect] of [['>=', '=>', 'quantity must be positive'], ['a,b):', 'a,b)', 'limit']]) {
    const bad = mutate(ctx, { ...opts, find, replace, expect });
    assert.equal(bad.status, 'inconclusive');
    assert.ok(bad.checks.length, bad.reason);
    assert.equal(bad.checks[0].result, 'not-run');
  }
  assert.equal(mutate(ctx, { ...opts, find: 'a+b', replace: 'a-b', expect: 'limit mismatch' }).status, 'verified');
});

test('a leading dash in the product path is not a node option', t => {
  const { ctx, put } = project(t);
  put('-sum.mjs', 'export const add=(a,b)=>a+b;');
  put('keep.test.mjs', unit('sum').replace('./add.mjs', './-sum.mjs') + 'assert.equal(add(2,3),5);});');
  const result = mutate(ctx, { ...base, file: '-sum.mjs', checks: [checks[0]] });
  assert.equal(result.status, 'verified', result.reason);
});

test('link traversal precedes parent segments when copying a workspace', { skip: process.platform === 'win32' }, t => {
  const { ctx, put } = project(t);
  const at = name => join(ctx.workspace, name);
  for (const dir of ['releases/v1', 'releases/shared', 'shared']) mkdirSync(at(dir), { recursive: true });
  for (const file of ['shared/value.txt', 'releases/shared/value.txt']) put(file, 'A');
  symlinkSync('releases/v1', at('current'));
  symlinkSync('current/../shared/value.txt', at('picked.txt'));
  put('check.cjs', "if(require('node:fs').readFileSync('picked.txt','utf8')!=='A')throw Error('wrong value');");
  assert.equal(mutate(ctx, { file: 'releases/shared/value.txt', find: 'A', replace: 'B', expect: 'wrong value',
    checks: [{ name: 'value', cmd: 'node check.cjs' }] }).status, 'verified');
});

test('a direct test entry cannot prove its own mutation, even through an alias', t => {
  const { ctx } = project(t);
  const self = { ...base, file: 'keep.test.mjs', find: 'add(2,3),5', replace: 'add(2,3),6' };
  assert.throws(() => mutate(ctx, self), /검사 파일/);
  if (process.platform !== 'win32') {
    symlinkSync('keep.test.mjs', join(ctx.workspace, 'alias.mjs'));
    assert.throws(() => mutate(ctx, { ...self, checks: [{ name: 'keep', cmd: 'node --test alias.mjs' }] }), /검사 파일/);
  }
});

test('absolute test entry points run on the copy and allow a product with the same basename', t => {
  const { ctx, put } = project(t);
  mkdirSync(join(ctx.workspace, 'test folder'));
  put('test folder/add.mjs', unit('sum').replace('./add.mjs', '../add.mjs') + 'assert.equal(add(2,3),5);});');
  const cmd = `node --test "${join(ctx.workspace, 'test folder', 'add.mjs')}"`;
  const out = mutate(ctx, { ...base, checks: [{ name: 'keep', cmd }] });
  assert.equal(out.status, 'verified', out.reason);
  assert.equal(out.checks[0].cmd, cmd);
});

test('a short Windows TEMP alias must not invalidate an untouched copy', async () => {
  const { win32 } = await import('node:path');
  const { mutationRoot } = await import('../lib/mutate.mjs');
  const temp = 'c:/Users/RUNNER~1/AppData/Local/Temp/lazyel-mutate-work';
  const canonical = 'C:\\Users\\Runner Admin\\AppData\\Local\\Temp\\lazyel-mutate-work';
  const native = path => win32.join(canonical, win32.relative(temp, path));
  const raw = win32.join(temp, 'baseline', 'add.mjs');
  assert.notEqual(native(raw), raw);
  const root = mutationRoot(temp, 'win32', native);
  for (const part of ['baseline', 'w']) {
    const file = win32.join(root, part, 'add.mjs');
    assert.equal(file, win32.join(canonical, part, 'add.mjs'));
  }
});

test('a non-native temporary path alias still checks the original and mutant bytes', { skip: process.platform === 'win32' }, async t => {
  const { ctx } = project(t);
  const fs = (await import('node:fs')).default;
  const { syncBuiltinESMExports } = await import('node:module');
  const original = fs.realpathSync;
  const temp = original.native((await import('node:os')).tmpdir());
  const alias = join(ctx.workspace, '..', 'SHORT~1');
  symlinkSync(temp, alias);
  fs.realpathSync = Object.assign(path => original(path) === temp ? alias : original(path), { native: original.native });
  syncBuiltinESMExports();
  t.after(() => { fs.realpathSync = original; syncBuiltinESMExports(); });
  const result = mutate(ctx, base);
  assert.equal(result.status, 'verified', result.reason);
});
