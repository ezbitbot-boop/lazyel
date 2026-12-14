import assert from 'node:assert/strict';
import { test } from 'node:test';
import { euclidean, manhattan, midpoint } from '../src/distance.mjs';

test('distance helpers compute metrics and midpoint', () => {
  assert.equal(manhattan({ x: 1, y: 2 }, { x: 4, y: 6 }), 7);
  assert.equal(euclidean({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
  assert.deepEqual(midpoint({ x: 0, y: 2 }, { x: 4, y: 6 }), { x: 2, y: 4 });
});
