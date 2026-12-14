import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wordWrap } from '../src/wrap.mjs';

test('wordWrap wraps lines and rejects bad width', () => {
  assert.equal(wordWrap('one two three four', 7), 'one two\nthree\nfour');
  assert.throws(() => wordWrap('hi', 0), RangeError);
});
