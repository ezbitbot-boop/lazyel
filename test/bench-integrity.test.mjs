import test from 'node:test';
import assert from 'node:assert/strict';

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox } from '../fixtures/kit.mjs';
import { appendLog, readLog, benchProblems, rankKind } from '../lib/bench-scores.mjs';

test('append preserves an unterminated record and a corrupt line is reported', t => {
  const {home} = sandbox(t), file = join(home,'bench','usage.jsonl');
  mkdirSync(join(home,'bench'));
  writeFileSync(file, '{"ok":true}');
  appendLog(home, 'usage.jsonl', {ok:false});
  assert.deepEqual(readLog(home, 'usage.jsonl'), [{ok:true},{ok:false}]);
  writeFileSync(file, '{}\n{');
  const problems = [];
  assert.deepEqual(readLog(home, 'usage.jsonl', problems), [{}]);
  assert.match(problems.join(), /usage.jsonl:2/);
});

const bench = {version:1,catalog:{models:{test:{levels:['high'],defaultLevel:'high',slug:'test-{level}'}}},fileKinds:{},kinds:{},loop:{}};
test('rank uses the latest instant across offsets', t => {
  const {home} = sandbox(t);
  const records = ['2026-12-01T12:00:00+09:00','2026-12-01T06:00:00Z'].map((date,i) =>
    ({date,score:i,max:1,source:'test',model:'test',level:'high',env:'mac'}));
  assert.equal(rankKind(bench,home,'ocr',{env:'mac',records}).pick.record.date,records[1].date);
});

import { saveResearch, researchFor, settleResearch } from '../lib/bench-loop.mjs';
import { feedbackRecipe } from '../lib/bench-synth.mjs';

test('feedback requires matching environment, reproducer, baseline and actual challenger', t => {
  const {home} = sandbox(t), kind = 'doc_judgment';
  const task = {id:'fb-a',env:'agy-mac',assigned:'N',kind,status:'open',generator:'doc_fact',note:'계약 날짜 계산을 틀렸다',history:[]};
  assert.equal(feedbackRecipe({...task,note:'윤년 2월 말일',expect:'2024-02-29'}),null);
  const manifest = {pack:'st-a',env:task.env,research:[task.id],items:[{id:'one',regression:task.id,recipe:'contract-date'}]};
  const check = graded => {
    saveResearch(home,structuredClone(task));
    assert.equal(researchFor(home,kind,'gemini-app').length,0);
    return settleResearch({home,manifest,graded,audit:{verdict:'PASS'},at:'2026-12-01T00:00:00Z',
      decisions:[{kind,challenger:'C',outcome:'supported'}],auditFile:'audit'})[kind];
  };
  const row = (candidate, wrong=[]) => ({candidate,wrong});
  assert.deepEqual(check([row('C')]),['no-baseline']);
  assert.deepEqual(check([row('N',['one']),row('C',['one']),row('H')]),['rejected']);
  assert.deepEqual(check([row('N',['one']),row('C')]),['supported']);
});

test('default must belong to the declared levels even below the routing floor', () => {
  const copy = structuredClone(bench);
  copy.catalog.models.test.defaultLevel = 'low';
  assert.ok(benchProblems(copy,{}).some(reason => reason.includes('defaultLevel')));
});
