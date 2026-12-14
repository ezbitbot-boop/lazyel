import assert from 'node:assert/strict';
import { test } from 'node:test';
import { zip } from '../src/zip.mjs';

test('zip stops at shortest input', () => {
  assert.deepEqual(zip([1, 2, 3], ['a', 'b']), [[1, 'a'], [2, 'b']]);
  assert.deepEqual(zip(), []);
});
