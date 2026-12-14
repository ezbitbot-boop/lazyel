import assert from 'node:assert/strict';
import { test } from 'node:test';
import { percentile } from '../src/percentile.mjs';

test('percentile uses nearest-rank and checks range', () => {
  assert.equal(percentile([40, 10, 50, 20, 30], 50), 30);
  assert.equal(percentile([40, 10, 50, 20, 30], 0), 10);
  assert.throws(() => percentile([], 50), RangeError);
});
