import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captureGolden, compareGolden, updateGolden } from '../lib/refactor-golden.mjs';

function fixture(t) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'lz-golden-')));
  t.after(() => rmSync(root, { recursive:true, force:true }));
  const workspace = join(root,'repo'), home = join(root,'home'), id = '20260401-120000-1234';
  const dir = join(workspace,'.lazyel','runs',id);
  mkdirSync(dir,{recursive:true}); mkdirSync(home,{mode:0o700});
  const ctx = {workspace,home,config:{routing:{protected:{paths:['private/']}}},registry:{addons:[]}};
  const found = {workspace,dir,run:{id}};
  const source = body => writeFileSync(join(workspace,'probe.cjs'),body);
  return {ctx,found,source};
}
test('separate binary streams and termination bind the baseline; approved candidate is not rerun', t => {
  const {ctx,found,source} = fixture(t), commands = ['node probe.cjs'];
  source('process.stdout.write(Buffer.alloc(1100000,255));process.stderr.write(Buffer.from([0]));process.exitCode=3');
  const initial = captureGolden(ctx,found,commands);
  assert.equal(compareGolden(ctx,found,initial).verdict,'pass');
  source('process.stdout.write(Buffer.alloc(1100000,255));process.stderr.write(Buffer.from([1]));process.exitCode=3');
  const {pin,verdict} = compareGolden(ctx,found,initial);
  assert.equal(verdict,'fail'); assert.match(pin,/^[a-f0-9]{64}$/);
  assert.throws(() => updateGolden(ctx,found,initial,pin));
  const file = join(ctx.home,'refactor-approvals.json');
  writeFileSync(file,JSON.stringify({approvals:[{workspace:ctx.workspace,pin}]}),{mode:0o600});
  if (process.platform === 'win32') execFileSync('icacls.exe',[file,'/grant','*S-1-1-0:M']);
  else chmodSync(file,0o666);
  assert.throws(() => updateGolden(ctx,found,initial,pin));
  if (process.platform === 'win32') execFileSync('icacls.exe',[file,'/remove:g','*S-1-1-0']);
  else chmodSync(file,0o600);
  source('process.exitCode=7');
  const updated = updateGolden(ctx,found,initial,pin);
  assert.notEqual(updated.digest,initial.digest);
  assert.equal(compareGolden(ctx,found,updated).verdict,'fail');
  source('process.stdout.write(Buffer.alloc(1100000,255));process.stderr.write(Buffer.from([1]));process.exitCode=3');
  assert.equal(compareGolden(ctx,found,updated).verdict,'pass');
});
test('an uncaught Node permission error cannot stand in for running the golden module', t => {
  const {ctx,found,source} = fixture(t);
  writeFileSync(join(ctx.workspace,'fn.cjs'), 'module.exports = 1');
  source("console.log(require('./fn.cjs'))");
  assert.throws(() => captureGolden(ctx,found,['node probe.cjs']), /golden/);
  const baseline = captureGolden(ctx,found,['node probe.cjs fn.cjs']);
  assert.equal(compareGolden(ctx,found,baseline).verdict,'pass');
  writeFileSync(join(ctx.workspace,'other.cjs'), 'module.exports = 2');
  source("console.log(require('./other.cjs'))");
  const changed = compareGolden(ctx,found,baseline);
  assert.equal(changed.verdict,'fail');
  assert.equal(changed.pin,undefined);
});
test('unsafe or linked entries fail closed before execution', t => {
  const {ctx,found,source} = fixture(t); source('');
  const p = join(ctx.workspace,'probe.cjs'); symlinkSync(p,join(ctx.workspace,'sym.cjs'));
  for (const cmd of ['node --eval 1','node probe.cjs;whoami','node ../probe.cjs','node sym.cjs','node probe.cjs .env','node probe.cjs --require','node private/probe.cjs']) assert.throws(() => captureGolden(ctx,found,[cmd]));
  linkSync(p,join(ctx.workspace,'hard.cjs')); assert.throws(() => captureGolden(ctx,found,['node hard.cjs']));
});
test('wrapper can call an explicitly named module but cannot read protected contents', t => {
  const {ctx,found,source} = fixture(t);
  mkdirSync(join(ctx.workspace,'private'));
  writeFileSync(join(ctx.workspace,'private','data'),'must-not-leak');
  writeFileSync(join(ctx.workspace,'fn.cjs'),'module.exports=() => Buffer.from([0,128,255]);');
  source(`process.stdout.write(require('./fn.cjs')());try{process.stderr.write(require('node:fs').readFileSync('private/data'))}catch{process.exitCode=9}`);
  const {digest} = captureGolden(ctx,found,['node probe.cjs fn.cjs']);
  const {entries:[entry]} = JSON.parse(readFileSync(join(found.dir,'golden',digest)));
  assert.deepEqual(entry,{stdout:'AID/',stderr:'',exit:9,signal:null});
});
test('incomplete observations do not revive stale pins or publish partial snapshots', t => {
  const {ctx,found,source} = fixture(t);
  const end = join(ctx.workspace,'end.cjs'); writeFileSync(end,'');
  source('process.exitCode=1');
  const initial = captureGolden(ctx,found,['node probe.cjs','node end.cjs']);
  source('process.exitCode=2');
  const {pin} = compareGolden(ctx,found,initial);
  writeFileSync(join(ctx.home,'refactor-approvals.json'),JSON.stringify({approvals:[{workspace:ctx.workspace,pin}]}),{mode:0o600});
  rmSync(end);
  assert.deepEqual(compareGolden(ctx,found,initial),{verdict:'fail',reason:'골든 관찰을 쓸 수 없거나 안전하지 않다'});
  assert.throws(() => updateGolden(ctx,found,initial,pin));
});
test('output that differs by itself is refused at the start and never offered for approval', t => {
  const {ctx,found,source} = fixture(t), commands = ['node probe.cjs'];
  source('console.log(process.hrtime.bigint().toString())');
  assert.throws(() => captureGolden(ctx,found,commands),/실행마다 다르다/);
  source("console.log('same')");
  const initial = captureGolden(ctx,found,commands);
  source('console.log(Math.random())');
  const changed = compareGolden(ctx,found,initial);
  assert.equal(changed.verdict,'fail'); assert.match(changed.reason,/실행마다 다르다/); assert.equal(changed.pin,undefined);
});
test('a Korean argument is accepted; a missing input file is named as the reason', t => {
  const {ctx,found,source} = fixture(t);
  source('console.log(process.argv[2])');
  const initial = captureGolden(ctx,found,['node probe.cjs 가격']);
  writeFileSync(join(ctx.workspace,'fn.cjs'),'module.exports = 1');
  source("console.log(require('./fn.cjs'))");
  assert.match(compareGolden(ctx,found,initial).reason,/Node 권한 오류/);
});

test('permission startup warnings do not erase binary stderr or product warning text', t => {
  const {ctx,found,source} = fixture(t);
  const warning = '(node:0) ExperimentalWarning: Permission is an experimental feature\n';
  source(`process.stderr.write(Buffer.from([255,0]));process.stderr.write(${JSON.stringify(warning)})`);
  const {digest} = captureGolden(ctx,found,['node probe.cjs']);
  const {entries:[entry]} = JSON.parse(readFileSync(join(found.dir,'golden',digest)));
  assert.deepEqual(Buffer.from(entry.stderr,'base64'), Buffer.concat([Buffer.from([255,0]),Buffer.from(warning)]));
});
