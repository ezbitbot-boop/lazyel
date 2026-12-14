import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTsv } from '../src/tsv.mjs';

test('parseTsv parses rows and defaults missing trailing cells', () => {
  assert.deepEqual(parseTsv('name\tage\nKim\t30\nLee\n'), [
    { name: 'Kim', age: '30' },
    { name: 'Lee', age: '' },
  ]);
});
