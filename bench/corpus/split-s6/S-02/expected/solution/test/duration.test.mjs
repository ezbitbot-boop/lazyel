import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatDuration, parseDuration } from '../src/duration.mjs';

test('formatDuration and parseDuration handle round-trips and errors', () => {
  assert.equal(formatDuration(3665), '1h 1m 5s');
  assert.equal(formatDuration(0), '0s');
  assert.equal(parseDuration('1h 30m'), 5400);
  assert.throws(() => parseDuration('bad'), RangeError);
});
