import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromMinutes, toMinutes } from '../src/clock.mjs';

test('toMinutes and fromMinutes handle wrapping and errors', () => {
  assert.equal(toMinutes('09:30'), 570);
  assert.equal(fromMinutes(-30), '23:30');
  assert.throws(() => toMinutes('25:00'), RangeError);
});
