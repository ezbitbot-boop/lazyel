import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { sandbox } from '../fixtures/kit.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { recount } from '../lib/evidence/recount.mjs';

function verified(t, content, marker, value) {
  const {workspace} = sandbox(t);
  const rows = [
    {step_index:1, type:'USER_INPUT', content:'m.csv 조사'},
    {step_index:2, type:'PLANNER_RESPONSE', tool_calls:[{name:'view_file', args:{AbsolutePath:join(workspace,'m.csv')}}]},
    {step_index:3, type:'GENERIC', status:'DONE', content:content + '\n'},
  ];
  const store = evidenceStore(Buffer.from(rows.map(row => JSON.stringify(row)).join('\n') + '\n'), {workspace});
  const report = `- 결과 ${value} [fact src=E1 ${marker} value=${value}]`;
  return evidenceFindings({report, store}).verified.has(1);
}

const months = '월,x\n01,300\n02,400\n03,700';
for (const [marker, value] of [
  ['key=월:3 field=x', 700], ['op=sum where="월=1" field=x', 300],
  ['op=sum where="월!=1" field=x', 1100], ['op=count where="월=2"', 1],
  ['op=max where="월=2" field=x', 400], ['op=min where="월!=1" field=x', 400],
  ['op=first by=x field=월', 1], ['op=last by=x field=월', 3],
  ['op=first by=x where="x>=400" field=월', 2], ['op=last by=x where="x<700" field=월', 2],
  ['op=first by=x where="월!=1" field=x', 400],
]) test('single padded month ' + marker, t => assert.ok(verified(t, months, marker, value)));

test('competing codes cannot silently pick a spelling or merge tied answers', t => {
  const codes = 'id,x\n007,300\n07,300';
  assert.equal(verified(t, codes, 'key=id:7 field=x', 300), false);
  assert.equal(verified(t, codes, 'op=sum where="id=7" field=x', 600), false);
  assert.equal(verified(t, codes, 'op=first by=x field=id', 7), false);
  assert.equal(verified(t, 'id,x\n007,300\n7,400', 'op=sum where="id=7" field=x', 700), false);
});

for (const [a, b, op, value] of [
  ['01:00','99:59','max','99:59'], ['36:00:00','02:15:00','max','36:00:00'],
  ['23:59','24:00','max','24:00'], ['25:30','28:12','min','25:30'],
  ['24:01:02','24:01:01','min','24:01:01'], ['32:40:10.1','32:40:10.9','max','32:40:10.9'],
  ['00:00','48:00','first','A'], ['50:30','49:59','last','A'],
  ['27:30:59','27:30:59','max','27:30:59'], ['10:00:03','72:00:01','last','B'],
]) test(`duration ${op} of ${a} and ${b}`, t => {
  const marker = ['first','last'].includes(op) ? `op=${op} by=t field=id` : `op=${op} field=t`;
  assert.ok(verified(t, `id,t\nA,${a}\nB,${b}`, marker, value));
});

test('invalid days and clocks on a calendar date still prevent ordering', t => {
  for (const bad of ['2026-02-29', '2026-02-28 25:10', '2026-02-28 11:71']) {
    const end = bad.includes(' ') ? '2026-03-01 11:00' : '2026-03-01';
    assert.equal(verified(t, `id,t\nA,${bad}\nB,${end}`, 'op=first by=t field=id', 'A'), false);
  }
});

const corrections = line => recount(line, {items:[]}).map(f => f.right);
for (const line of [
  '300 - 420 = 120 감소', '5 - 8 = 3 차이', '격차: 70 - 85 = 15', '- 11 - 19 = 8 하락',
  '3.5 - 9.5 = 6.0 편차', '1,000 - 1,500 = 500 절감', '20 + 5 - 30 = 5 부족',
  'Difference: 10 - 25 = 15', '2 - 3 = 1 down', '90 - 110 = 20 drop',
]) test('direction given in words ' + line, () => assert.deepEqual(corrections(line), []));

test('recount still checks signed results and wrong magnitudes', () => {
  assert.deepEqual(corrections('5 - 8 = 3'), [-3]);
  assert.deepEqual(corrections('300 - 420 = 130 감소'), [-120]);
  assert.deepEqual(corrections('100 + 200 = -300'), [300]);
});
