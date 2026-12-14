import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flatten } from '../src/flatten.mjs';

test('flatten supports depth and validates negative depth', () => {
  assert.deepEqual(flatten([1, [2, [3]]], 1), [1, 2, [3]]);
  assert.deepEqual(flatten([1, [2, [3]]], Infinity), [1, 2, 3]);
  assert.throws(() => flatten([1], -1), RangeError);
});
