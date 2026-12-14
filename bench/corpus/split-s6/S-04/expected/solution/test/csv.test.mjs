import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatCsvLine, parseCsvLine } from '../src/csv.mjs';

test('csv parse and format handle quotes and commas', () => {
  assert.deepEqual(parseCsvLine('a,"b,c","d""e"'), ['a', 'b,c', 'd"e']);
  assert.equal(formatCsvLine(['a', 'b,c', 'd"e']), 'a,"b,c","d""e"');
});
