import assert from 'node:assert/strict';
import { test } from 'node:test';
import { truncate } from '../src/truncate.mjs';

test('truncate handles short, long, and tiny maxLen', () => {
  assert.equal(truncate('hello', 10), 'hello');
  assert.equal(truncate('hello world', 8), 'hello...');
  assert.equal(truncate('hello', 2), '..');
  assert.throws(() => truncate('hello', -1), RangeError);
});
