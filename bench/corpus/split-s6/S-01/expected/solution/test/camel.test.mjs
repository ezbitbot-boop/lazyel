import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toCamelCase } from '../src/camel.mjs';

test('toCamelCase converts mixed separators', () => {
  assert.equal(toCamelCase('hello_world'), 'helloWorld');
  assert.equal(toCamelCase('  Foo-BAR  '), 'fooBar');
  assert.equal(toCamelCase(''), '');
});
