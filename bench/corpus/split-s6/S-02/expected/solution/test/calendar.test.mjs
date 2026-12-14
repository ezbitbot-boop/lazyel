import assert from 'node:assert/strict';
import { test } from 'node:test';
import { daysInMonth, isLeapYear } from '../src/calendar.mjs';

test('isLeapYear and daysInMonth cover leap rules and bounds', () => {
  assert.equal(isLeapYear(2000), true);
  assert.equal(isLeapYear(1900), false);
  assert.equal(daysInMonth(2024, 2), 29);
  assert.throws(() => daysInMonth(2024, 13), RangeError);
});
