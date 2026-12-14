import test from 'node:test';
import assert from 'node:assert/strict';
import { daysBetween, eachDay } from '../src/dateRange.mjs';

test('daysBetween across spring DST change', () => {
  assert.equal(daysBetween('2026-03-07', '2026-03-09'), 2);
  assert.equal(daysBetween('2026-03-09', '2026-03-07'), -2);
});

test('daysBetween across autumn DST change', () => {
  assert.equal(daysBetween('2026-10-31', '2026-11-02'), 2);
});

test('eachDay across spring DST change includes the last day', () => {
  assert.deepEqual(eachDay('2026-03-07', '2026-03-09'), ['2026-03-07', '2026-03-08', '2026-03-09']);
});

test('eachDay across autumn DST change has no duplicates', () => {
  assert.deepEqual(eachDay('2026-10-31', '2026-11-02'), ['2026-10-31', '2026-11-01', '2026-11-02']);
});

test('eachDay empty when reversed', () => {
  assert.deepEqual(eachDay('2026-01-02', '2026-01-01'), []);
});
