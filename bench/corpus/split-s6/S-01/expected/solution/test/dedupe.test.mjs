import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dedupeLines } from '../src/dedupe.mjs';

test('dedupeLines preserves order and normalizes CRLF', () => {
  assert.equal(dedupeLines('a\r\nb\r\na\r\nc'), 'a\nb\nc');
  assert.equal(dedupeLines(''), '');
});
