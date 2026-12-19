import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../lib/cli.mjs';
import { NEON, mark, sandbox } from '../fixtures/kit.mjs';
import { compareObservations } from '../lib/transplant.mjs';

const trial = async (box, args) => {
  let text = '';
  const code = await main(args, { cwd: box.workspace, env: { LAZYEL_HOME: box.home, LAZYEL_HEADLESS: '1' }, stdout: { write(s) { text += s; } } });
  return { code, text };
};

test('transplant maps source cases onto local behavior; a successful unrelated check cannot certify parity', async t => {
  const box = sandbox(t), ref = join(box.dir, 'reference');
  mkdirSync(ref);
  writeFileSync(join(ref, 'fold.test.mjs'), 'assert.strictEqual(fold(3), 6);\nassert.strictEqual(fold(0), 0);\n');
  const flags = ['transplant', '--from', ref, '--feature', 'fold', '--json'];
  const inspected = await trial(box, flags);
  assert.equal(inspected.code, 0, inspected.text);
  const { contract } = JSON.parse(inspected.text);
  assert.equal(contract.cases.length, 2);
  mark(box, 'open', NEON);
  const opened = await trial(box, ['open', 'implement a complex numeric mapper', '--goal', 'map values', '--scope', 'target.mjs', '--done', 'node check.mjs']);
  assert.equal(opened.code, 0, opened.text);
  const id = /실행 (\S+) 열림/.exec(opened.text)[1];
  const cases = contract.cases.map(({ id, args }) => ({ id, args }));
  writeFileSync(join(box.workspace, 'check.mjs'), `import { target } from './target.mjs';\nfor(const {id,args} of ${JSON.stringify(cases)}) console.log('LZ-PARITY '+JSON.stringify({id,args,value:target(...args)}));`);
  const run = async body => {
    writeFileSync(join(box.workspace, 'target.mjs'), `export const target = x => ${body};`);
    assert.equal((await trial(box, ['check'])).code, 0);
    return trial(box, [...flags, '--run', id]);
  };
  const wrong = await run('x');
  assert.equal(wrong.code, 1, wrong.text);
  assert.equal(JSON.parse(wrong.text).parity.mismatched.length, 1);
  const right = await run('x * 2');
  assert.equal(right.code, 0, right.text);
  assert.equal(JSON.parse(right.text).parity.matched.length, 2);
  assert.match(readFileSync(join(box.workspace, '.lazyel/runs', id, 'steps.jsonl'), 'utf8'), /"type":"parity"/);
  const again = await trial(box,[...flags,'--run',id]);
  assert.equal(JSON.parse(again.text).parity.id,JSON.parse(right.text).parity.id,'lost reply: recover receipt, do not repeat an effect');
  const bound = await trial(box,[...flags,'--run',id,'--addon','not-installed','--event','normalize']);
  assert.equal(bound.code,1,bound.text);
  assert.deepEqual(JSON.parse(bound.text).parity.host,{addon:'not-installed',event:'normalize',discovered:false,fired:false,behavior:false,liveConfirmed:false});
  writeFileSync(join(box.workspace, 'target.mjs'), 'export const target = x => -1;');
  assert.notEqual((await trial(box, [...flags, '--run', id])).code, 0, 'a stale target tree is not evidence');
});

test('transplant emits one observable vector for repeated equivalent assertions', async t => {
  const box = sandbox(t), ref = join(box.dir, 'reference');
  mkdirSync(ref);
  writeFileSync(join(ref, 'first.test.mjs'), 'assert.equal(fold(3), 6);\n');
  writeFileSync(join(ref, 'second.test.mjs'), 'assert.strictEqual(fold(3), 6, "again");\nassert.equal(fold(4), 8);\n');
  const inspected = await trial(box, ['transplant', '--from', ref, '--feature', 'fold', '--json']);
  assert.equal(inspected.code, 0, inspected.text);
  const { contract } = JSON.parse(inspected.text);
  const logs = contract.cases.map(({ id, args }) => 'LZ-PARITY ' + JSON.stringify({ id, args, value: args[0] * 2 }));
  const parity = compareObservations(contract, logs);
  assert.equal(parity.pass, true, JSON.stringify(parity));
  assert.deepEqual(contract.cases.map(c => [c.path, c.args]), [['first.test.mjs', [3]], ['second.test.mjs', [4]]]);
  assert.equal(compareObservations(contract, [...logs, logs[0]]).pass, false);
});

test('transplant never follows reference links or scans protected source folders', async t => {
  const box = sandbox(t), ref = join(box.dir, 'reference'), hidden = join(ref, 'secrets');
  mkdirSync(hidden, { recursive: true });
  writeFileSync(join(hidden, 'fold.test.js'), 'assert.equal(fold(175), 226);');
  symlinkSync(join(hidden, 'fold.test.js'), join(ref, 'link.test.js'));
  const a = await trial(box, ['transplant', '--from', ref, '--feature', 'fold', '--json']);
  assert.equal(a.code, 0, a.text);
  assert.deepEqual(JSON.parse(a.text).contract.cases, []);
  const b = await trial(box, ['transplant', '--from', hidden, '--feature', 'fold']);
  assert.notEqual(b.code, 0);
  assert.doesNotMatch(b.text, /226/);
});

test('add-on parity separates discovery, exact firing and behavior on four synthetic profiles', () => {
  const contract={cases:[{id:'sample',args:[0],expected:2}],unresolved:[]};
  const binding={addon:'pack',event:'normalize',discovered:true};
  for (const [observed,fired,pass] of [
    [{addon:'pack',event:'normalize'},true,true],
    [null,false,false],
    [{addon:'pack',event:'normalize-copy'},false,false],
    [{addon:'other',event:'normalize'},false,false],
  ]) {
    const log=observed ? `LZ-PARITY ${JSON.stringify({id:'sample',args:[0],value:2,...observed})}` : '';
    const out=compareObservations(contract,[log],binding);
    assert.equal(out.host.discovered,true);
    assert.equal(out.host.fired,fired);
    assert.equal(out.host.behavior,pass);
    assert.equal(out.host.liveConfirmed,false);
    assert.equal(out.pass,pass);
  }
});

test('three completed imports transfer only data to a new input, never the old check authority or artifact', async t => {
  const receipts=[];
  for (const n of [1,2,3,17]) {
    const box=sandbox(t), ref=join(box.dir,'reference');
    mkdirSync(ref);
    writeFileSync(join(ref,'double.test.mjs'),`assert.equal(double(${n}),${2*n});`);
    const flags=['transplant','--from',ref,'--feature','double','--json'];
    const inspection=JSON.parse((await trial(box,flags)).text);
    const [{id,args,expected}]=inspection.contract.cases;
    mark(box,'open',NEON);
    const opened=await trial(box,['open','implement the local numeric mapper','--goal','double numbers','--scope','target.mjs','--done','node verify.mjs']);
    const runId=/실행 (\S+) 열림/.exec(opened.text)[1];
    assert.notEqual((await trial(box,[...flags,'--run',runId])).code,0,'old approvals do not attest a new input');
    writeFileSync(join(box.workspace,'target.mjs'),'export const double=n=>2*n;');
    writeFileSync(join(box.workspace,'verify.mjs'),`import {double} from './target.mjs'; console.log('LZ-PARITY '+JSON.stringify({id:${JSON.stringify(id)},args:[${n}],value:double(${n})}));`);
    assert.equal((await trial(box,['check'])).code,0);
    const receipt=JSON.parse((await trial(box,[...flags,'--run',runId])).text).parity;
    const repeat=JSON.parse((await trial(box,[...flags,'--run',runId])).text).parity;
    assert.equal(receipt.pass,true);
    assert.equal(repeat.id,receipt.id);
    assert.equal((await trial(box,['report'])).code,0);
    receipts.push({input:args.map(a=>typeof a),artifact:'number',check:typeof expected});
  }
  assert.deepEqual(receipts,Array.from({length:4},()=>({input:['number'],artifact:'number',check:'number'})));
});
