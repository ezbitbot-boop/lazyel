import test from 'node:test';
import assert from 'node:assert/strict';
import { missingGoals } from '../lib/work-scope.mjs';

test('a longer requested filename or path cannot stand in for its suffix', () => {
  for (const [name,other] of [['정산.csv','미정산.csv'],['foo.js','dir/foo.js'],['file.js','팀.file.js']]) {
    const task = 'Fix '+name+', '+other;
    assert.deepEqual(missingGoals(task,{goal:other,done:[]}),[name]);
    assert.deepEqual(missingGoals(task,{goal:name+'와 '+other+'를 수정',done:[]}),[]);
  }
});

test('files joined by a particle, a slash or a list number are each named', () => {
  const task = 'Fix a.js, 정산.csv';
  for (const goal of ['정산.csv와a.js를 고친다', 'a.js/정산.csv 수정', '1.a.js 2.정산.csv', 'a.js.정산.csv.다음 배포']) {
    assert.deepEqual(missingGoals(task,{goal,done:[]}),[],goal);
  }
  assert.deepEqual(missingGoals('Fix src/a.js, b.js',{goal:'src\\a.js, b.js',done:[]}),[]);
  assert.deepEqual(missingGoals('Fix src/lib, docs',{goal:'docs',done:[{cmd:'node --test src/lib/a.test.js'}]}),[]);
});
