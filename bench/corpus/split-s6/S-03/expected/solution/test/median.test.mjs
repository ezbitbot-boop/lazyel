import assert from 'node:assert/strict';
import { test } from 'node:test';
import { median } from '../src/median.mjs';

test('median handles odd, even, empty without mutating', () => {
  const input = [9, 1, 5];
  assert.equal(median(input), 5);
  assert.deepEqual(input, [9, 1, 5]);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), null);
});
