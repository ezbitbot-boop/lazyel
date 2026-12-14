import assert from 'node:assert/strict';
import { test } from 'node:test';
import { movingAverage } from '../src/movingAvg.mjs';

test('movingAverage computes full windows and checks windowSize', () => {
  assert.deepEqual(movingAverage([2, 4, 6, 8], 2), [3, 5, 7]);
  assert.deepEqual(movingAverage([1, 2], 3), []);
  assert.throws(() => movingAverage([1, 2], 0), RangeError);
});
