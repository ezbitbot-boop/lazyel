import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseQuery, stringifyQuery } from '../src/query.mjs';

test('query parse and stringify handle repeated keys and sorting', () => {
  assert.deepEqual(parseQuery('?a=1&b=hi+there&a=2'), { a: ['1', '2'], b: 'hi there' });
  assert.equal(stringifyQuery({ b: 2, a: ['x', 'y'], c: undefined }), 'a=x&a=y&b=2');
});
