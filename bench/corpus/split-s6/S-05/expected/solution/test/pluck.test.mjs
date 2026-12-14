import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pluck } from '../src/pluck.mjs';

test('pluck extracts nested paths safely', () => {
  assert.deepEqual(pluck([{ a: { b: 1 } }, { a: null }, {}], 'a.b'), [1, undefined, undefined]);
});
