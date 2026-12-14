import test from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../src/config.mjs';

test('config has numeric port', () => {
  assert.equal(typeof config.port, 'number');
});
