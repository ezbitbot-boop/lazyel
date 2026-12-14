import assert from 'node:assert/strict';
import { test } from 'node:test';
import { area, contains, intersects } from '../src/rect.mjs';

test('rect computes area, containment, and intersection', () => {
  const r = { x: 0, y: 0, width: 10, height: 5 };
  assert.equal(area(r), 50);
  assert.equal(contains(r, { x: 10, y: 5 }), true);
  assert.equal(intersects(r, { x: 10, y: 0, width: 2, height: 2 }), true);
  assert.throws(() => area({ x: 0, y: 0, width: -1, height: 2 }), RangeError);
});
