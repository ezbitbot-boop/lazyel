import assert from 'node:assert/strict';
import { test } from 'node:test';
import { histogram } from '../src/histogram.mjs';

test('histogram buckets values and validates binSize', () => {
  assert.deepEqual(histogram([1, 9, 10, 15, 22], 10), { 0: 2, 10: 2, 20: 1 });
  assert.throws(() => histogram([1], 0), RangeError);
});
