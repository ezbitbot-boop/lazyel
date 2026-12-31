import test from 'node:test';
import assert from 'node:assert/strict';

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox, context, NEON, fakeExec } from '../fixtures/kit.mjs';
import { rollback, finishStaged, installedVersion, update } from '../lib/update.mjs';

const busy = () => { throw Object.assign(Error(), {code:'EBUSY'}); };
function install(path, version) {
  mkdirSync(path, {recursive:true});
  writeFileSync(join(path, 'plugin.json'), JSON.stringify({name:'lazyel', version}));
}

test('a damaged pending record cannot discard the only rollback copy', t => {
  const {workspace:pluginDir, home} = sandbox(t), config = {update:{pluginDir}};
  install(pluginDir, '2.0.0');
  install(join(home, 'versions', '1.0.0'), '1.0.0');
  const pending = rollback({home, config, rename:busy});
  assert.equal(pending.status, 'staged');
  writeFileSync(join(home, 'update-pending.json'), '{');
  assert.equal(finishStaged({home, config}).status, 'broken');
  assert.equal(installedVersion(pending.staged), '1.0.0');
  assert.equal(installedVersion(pluginDir), '2.0.0');
});

import { openRun, answerRun, writeBrief, checkRun, reportRun, independentCheck, shellExec } from '../lib/run.mjs';

function start(t, task, cmd, exec) {
  const ctx = context(sandbox(t), {model:NEON, realTree:true, exec});
  const found = openRun(ctx, {task});
  if (found.run.state === 'awaiting_answer') answerRun(ctx, '진행');
  writeBrief(ctx, {goal:task, done:[{cmd, expect:0}], scope:'.'});
  return {ctx, dir:found.dir, put:(file, value) => writeFileSync(join(ctx.workspace, file), value)};
}

test('a human review cannot survive replacement of its evidence after a passing check', t => {
  const {ctx, put} = start(t, '결제 코드를 리뷰해 줘', 'node check.mjs', fakeExec([{exit:0, output:'ok'}]));
  put('review.txt', 'v1 OK');
  independentCheck(ctx, {by:'tester', kind:'human', verdict:'verified', evidence:'review.txt'});
  assert.equal(checkRun(ctx).independentDone, true);
  put('review.txt', 'withdrawn');
  assert.notEqual(reportRun(ctx).report?.outcome.word, '확인됨');
});

test('dot alone cannot turn skipped Node cases into a verified receipt', t => {
  const cmd = 'node --test --test-reporter=dot sample.test.mjs';
  const {ctx, put} = start(t, '실패하는 테스트를 고쳐 줘', cmd, shellExec);
  put('sample.test.mjs', "import test from 'node:test'; test.skip('pending',()=>{})");
  assert.equal(checkRun(ctx).results[0].verdict, 'inconclusive');
  put('sample.test.mjs', "import test from 'node:test'; test('ready',()=>{})");
  assert.equal(checkRun(ctx).results[0].verdict, 'verified');
});

test('dot checks keep quoted paths and patterns separate from reporter options', t => {
  const file = '정산 검증.test.mjs';
  const name = 'only --test-reporter=dot here';
  const cmd = `node --test --test-name-pattern "${name}" --test-reporter dot "${file}"`;
  const {ctx, put} = start(t, '계산 시험 통과', cmd, shellExec);
  put(file, `import test from 'node:test'; test.skip('${name}',()=>{})`);
  assert.equal(checkRun(ctx).results[0].verdict, 'inconclusive');
  put(file, `import test from 'node:test'; test('${name}',()=>{})`);
  assert.equal(checkRun(ctx).results[0].verdict, 'verified');
});

test('a different staged version does not replace the installation', t => {
  const {workspace:pluginDir, dir, home} = sandbox(t), config = {update:{pluginDir}};
  const from = join(dir, 'src'), doctor = () => ({ok:true});
  install(pluginDir, '1.0.0');
  install(from, '2.0.0');
  const pending = update({home,config,from,doctor,rename:busy});
  assert.equal(pending.status, 'staged');
  install(pending.staged,'3.0.0');
  assert.equal(finishStaged({home,config,doctor}).status, 'failed');
  assert.equal(installedVersion(pluginDir), '1.0.0');
});

import { mutate } from '../lib/mutate.mjs';

test('a check that restores the mutated product invalidates the experiment', t => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace,'value.txt'),'OK');
  writeFileSync(join(box.workspace,'verify.cjs'),'');
  const exec = (cmd,{cwd}) => {
    writeFileSync(join(cwd,'value.txt'),'OK');
    return {exit:0,output:''};
  };
  const result = mutate(context(box,{exec}), {file:'value.txt',find:'OK',replace:'BAD',
    checks:[{name:'verify',cmd:'node verify.cjs'}],expect:'bad value'});
  assert.equal(result.status,'inconclusive');
});

import { nothingRan } from '../lib/guards/check-output.mjs';

test('unittest OK requires an executed test', () => {
  const none = (n, skipped) => nothingRan('python3 -m unittest', `Ran ${n} tests in 0.003s\n\nOK (skipped=${skipped})\n`);
  assert.ok(none(0, 0));
  assert.ok(none(3, 3));
  assert.equal(none(3, 2), null);
});

test('an up-to-date make target did not exercise its recipe', () => {
  assert.ok(nothingRan('make test',"make: 'test' is up to date."));
  assert.equal(nothingRan('make test','node suite.mjs\n10 tests passed'), null);
  assert.equal(nothingRan('make build',"make: 'build' is up to date."), null);
});

import { fixtureDigest } from '../lib/vaccinate.mjs';

test('changing an expected file changes the regression evidence', t => {
  const ctx = context(sandbox(t)), path = join(ctx.workspace,'expected.json');
  const digest = () => fixtureDigest(ctx,'test/sample.test.mjs',"readFileSync('expected.json','utf8')");
  writeFileSync(path,'0');
  const initial = digest();
  writeFileSync(path,'1');
  assert.notEqual(digest(),initial);
  assert.equal(fixtureDigest(ctx,'test/sample.test.mjs','readFileSync(which)'), null);
});

import { extractContract } from '../lib/transplant-contract.mjs';
import { compareObservations } from '../lib/transplant.mjs';

const contract = text => extractContract([{path:'a.test.mjs',text}],'fold');
const line = ({id,args},value) => 'LZ-PARITY '+JSON.stringify({id,args,value});

test('argument order survives vector fingerprinting', () => {
  const item = contract("assert.strictEqual(fold({b:0,a:0}), 'b');");
  assert.deepEqual(Object.keys(item.cases[0].args[0]), ['b','a']);
});

test('strict and non-strict assertion contracts retain their scalar comparison', () => {
  for (const [method,pass] of [['equal',true],['strictEqual',false]]) {
    const item = contract(`import assert from 'node:assert';assert.${method}(fold(1),2);`);
    assert.equal(compareObservations(item,[line(item.cases[0],'2')]).pass, pass);
  }
});

test('parity reads only complete stdout regardless of the diagnostic tail', t => {
  const {workspace:cwd} = sandbox(t);
  const run = code => {
    writeFileSync(join(cwd,'check.cjs'),code);
    return shellExec('node check.cjs',{cwd,timeoutMs:5000}).parity;
  };
  assert.equal(run("console.error('LZ-PARITY 1')"), '');
  assert.equal(run("console.log('LZ-PARITY 1');console.log('x'.repeat(270000));console.log('LZ-PARITY 2')"),
    'LZ-PARITY 1\nLZ-PARITY 2');
  assert.equal(run("console.log('x'.repeat(1100000));console.log('LZ-PARITY 1')"), null);
});

import { localReview } from '../lib/local-review.mjs';

test('review requests are stable until explicitly renewed without a response', async t => {
  const {ctx,dir,put} = start(t, '상태 보고서 작성', 'node --check a.cjs', fakeExec([{exit:0,output:'ok'}]));
  ctx.config.lz.localReview = {model:'fixture'};
  put('out.md','합계 2건.');
  put('a.cjs','1');
  checkRun(ctx);
  const request = async renew => {
    const result = await localReview(ctx,'verify',{artifact:'out.md',renew});
    assert.equal(result.status,'pending');
    return JSON.parse(readFileSync(join(dir,'local-review/request.json'))).id;
  };
  const first = await request(false);
  assert.equal(await request(false),first);
  assert.notEqual(await request(true),first);
  writeFileSync(join(dir,'local-review/response.json'),'{}');
  await assert.rejects(request(true),/기존 응답/);
});
