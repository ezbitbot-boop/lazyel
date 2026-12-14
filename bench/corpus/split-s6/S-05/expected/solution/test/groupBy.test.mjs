import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupBy } from '../src/groupBy.mjs';

test('groupBy preserves order inside groups', () => {
  assert.deepEqual(groupBy(['ant', 'ape', 'bee'], (s) => s[0]), { a: ['ant', 'ape'], b: ['bee'] });
  assert.deepEqual(groupBy([], (x) => x), {});
});
