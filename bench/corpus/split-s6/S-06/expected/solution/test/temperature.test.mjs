import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cToF, cToK, fToC, kToC } from '../src/temperature.mjs';

test('temperature conversions and absolute zero guards', () => {
  assert.equal(cToF(0), 32);
  assert.equal(fToC(212), 100);
  assert.equal(cToK(0), 273.15);
  assert.equal(kToC(273.15), 0);
  assert.throws(() => kToC(-1), RangeError);
});
