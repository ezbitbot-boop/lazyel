import test from 'node:test';
import assert from 'node:assert/strict';

import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { sandbox } from '../fixtures/kit.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';
import { evidenceFindings } from '../lib/evidence/check.mjs';

function verified(workspace, content, report) {
  const rows = [
    {step_index:1, type:'USER_INPUT', content:'m.csv 조사'},
    {step_index:2, type:'PLANNER_RESPONSE', tool_calls:[{name:'view_file', args:{AbsolutePath:join(workspace,'m.csv')}}]},
    {step_index:3, type:'GENERIC', status:'DONE', content},
  ];
  const store = evidenceStore(Buffer.from(rows.map(row => JSON.stringify(row)).join('\n')+'\n'), {workspace});
  return [...evidenceFindings({report, store}).verified];
}

test('zero-padded keys stay distinct on lookup, filtering and returned values', t => {
  const {workspace} = sandbox(t);
  const months = 'code,x\n01,300\n02,400\n';
  for (const m of ['key=code:1 field=x value=300','op=sum where="code=1" field=x value=300','op=first by=x field=code value=1']) {
    assert.deepEqual(verified(workspace, months, '- 결과 '+m.split('value=')[1]+' [fact src=E1 '+m+']'), [1]);
  }
  const csv = 'code,x\n007,300\n07,300\n';
  for (const m of ['key=code:7 field=x value=300','op=sum where="code=7" field=x value=300','op=first by=x field=code value=7']) {
    assert.deepEqual(verified(workspace, csv, '- 결과 '+m.split('value=')[1]+' [fact src=E1 '+m+']'), []);
  }
  const both = 'code,x\n007,300\n7,400\n';
  assert.deepEqual(verified(workspace, both, '- 300 [fact src=E1 op=sum field=x where="code!=7" value=300]'), [1]);
  assert.deepEqual(verified(workspace, both, '- 0건 [fact src=E1 op=absence where="code!=7"]'), []);
});

test('timestamps in the same millisecond can be distinct', t => {
  const {workspace} = sandbox(t);
  const a = '2026-01-01T00:00:00.000900Z', b = '2026-01-01T00:00:00.000100Z';
  const report = [
    `- ${a} [fact id=F1 src=E1 row=2 field=t value=${a}]`,
    `- ${b} [fact id=F2 src=E1 row=3 field=t value=${b}]`,
    '- 차이는 0초 [fact op=diff of=F1,F2 unit=s value=0]',
    '- 같다 [fact op=compare of=F1,F2 value=eq]',
  ].join('\n');
  assert.deepEqual(verified(workspace, `id,t\nA,${a}\nB,${b}\n`, report), [1,2]);
});

import { readContract, check, sealable } from '../lib/value-contract/check.mjs';
import { digest } from '../lib/value-contract/inputs.mjs';

const cell = ['cell','s.csv',2,'v'];
function batch(workspace, ...proofs) {
  const src = 'v\n7\n';
  const entries = proofs.map((proof, i) => {
    const dir = 'd'+i;
    mkdirSync(join(workspace,dir));
    writeFileSync(join(workspace,dir,'s.csv'),src);
    const spec = {kind:'hard-v2',sources:{'s.csv':digest(src)},outputs:['o.json'],proof:{'o.json':proof}};
    return {dir,spec};
  });
  const file = join(workspace,'..','c');
  writeFileSync(file, JSON.stringify({version:1,runId:'a'.repeat(32),batch:entries}));
  return readContract(workspace, file);
}

test('one unavailable cell cannot hide a mismatch on another task', t => {
  const {workspace} = sandbox(t);
  const contract = batch(workspace, {'/x':cell}, {'/y':['cell','s.csv',3,'v']});
  writeFileSync(join(workspace,'d0/o.json'), '{"x":"9"}');
  const result = check(workspace, contract);
  assert.equal(result.status, '불일치');
  assert.deepEqual(result.mismatches, [{file:'d0/o.json',pointer:'/x'}]);
});

test('a scalar output cannot also contain another required pointer', t => {
  const {workspace} = sandbox(t);
  assert.throws(() => sealable(workspace, batch(workspace, {'/x':cell,'/x/y':cell})), /공식 오류/);
  const other = sandbox(t).workspace;
  sealable(other, batch(other, {'/x':cell,'/xx/y':cell}));
});

test('a fractional count cannot round to the row count', t => {
  assert.deepEqual(verified(sandbox(t).workspace,'a,x\nA,1\nB,2\n',
    '- 2.00000000000000001 [fact src=E1 op=count value=2.00000000000000001]'), []);
});

test('first by date cannot use a nonexistent calendar day', t => {
  assert.deepEqual(verified(sandbox(t).workspace,'id,t\nA,2026-02-31\nB,2026-03-01\n',
    '- 최초 A [fact src=E1 op=first by=t field=id value=A]'), []);
});

import { recount } from '../lib/evidence/recount.mjs';

test('equations preserve signs, zero and the limit of exact integer arithmetic', () => {
  for (const value of ['-300','0']) assert.equal(recount('100 + 200 = '+value, {items:[]})[0].right, 300);
  assert.deepEqual(recount('9007199254740991 + 2 + 1 = 9007199254740994', {items:[]}), []);
});

import { assessQuality } from '../lib/quality.mjs';
import { context } from '../fixtures/kit.mjs';

test('a marked list item needs its original state and multiplicity', t => {
  const box = sandbox(t);
  const quality = (source, artifact) => {
    writeFileSync(join(box.workspace,'source.md'),source);
    writeFileSync(join(box.workspace,'result.md'),artifact);
    return assessQuality(context(box),'report',{source:'source.md',artifact:'result.md'}).ok;
  };
  assert.equal(quality('- [ ] 결제 승인','- [x] 결제 승인'), true);
  assert.equal(quality('- [x] 주문 2건 승인','- [ ] 주문 2건 승인'), false);
  assert.equal(quality('- [ ] 방문은 30건이다.','- [x] 방문은 30건이다.'), true);
  assert.equal(quality('- 배송 2건\n- 배송 2건','- 배송 2건'), false);
  assert.equal(quality('- 배송 2건\n- 배송 2건','- 배송 2건\n- 배송 2건'), true);
});

import { sourceItems, coverAudit } from '../lib/guards/cover.mjs';

test('an empty leading cell cannot remove the rest of a row', () => {
  const table = '|날짜|항목|\n|---|---|\n|월|A|\n| |B|';
  assert.deepEqual(sourceItems(table).map(item => item.key), ['월','B']);
  assert.deepEqual(sourceItems(table + '\n| |소계|12|\n| | |1,200|').map(item => item.key), ['월','B']);
});

import { makeDocContract } from '../lib/doc-contract.mjs';

test('an unquoted Hangul filename can be a required source', t => {
  const {workspace} = sandbox(t), file = '요구사항.md';
  writeFileSync(join(workspace,file),'필수 항목: 복구 절차');
  const contract = makeDocContract(file+'를 읽고 guide.md를 작성해 줘',workspace,JSON.stringify({[file]:1}));
  assert.deepEqual(contract.references, [file]);
  assert.ok(contract.requirements.some(item => item.label.includes('복구 절차')));
});

import { missingDocRequirements } from '../lib/guards/doc-checklist.mjs';

test('a denied rate does not establish the requested rate', () => {
  const req = [{kind:'rate',terms:['100','minute']}];
  assert.equal(missingDocRequirements(req,'분당 100회가 아니다. 분당 10회다.').length, 1);
  assert.equal(missingDocRequirements(req,'분당 10회가 아니다. 분당 100회다.').length, 0);
});

import { impactedTests } from '../lib/guards/impact.mjs';

test('Python imports may use Unicode module names', t => {
  const {workspace} = sandbox(t);
  writeFileSync(join(workspace,'요금.py'),'rate = 3');
  writeFileSync(join(workspace,'test_rate.py'),'from 요금 import rate');
  assert.deepEqual(impactedTests(workspace,['요금.py']).tests.map(item => item.test),['test_rate.py']);
});

test('a Korean compound can contain a key but a denial cannot supply its last syllable', () => {
  const found = text => coverAudit('- 환불',[{file:'a',text}])[0].found;
  assert.equal(found('교환불가'),false);
  for (const text of ['전액환불가능','환불처리','교환불가. 환불 안내']) assert.equal(found(text),true);
});
