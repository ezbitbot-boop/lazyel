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
  const csv = 'code,x\n007,300\n009,400\n';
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
