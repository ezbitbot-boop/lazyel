import assert from 'node:assert/strict';
import { test } from 'node:test';
import { partition } from '../src/partition.mjs';

test('partition splits matching and non-matching items', () => {
  assert.deepEqual(partition([1, 2, 3, 4], (n) => n % 2 === 0), [[2, 4], [1, 3]]);
});
