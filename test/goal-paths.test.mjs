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
