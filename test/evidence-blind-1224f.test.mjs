// bench/blind-1224f: cases by a reviewer who read the code with no knowledge of earlier reviews. What each
// should give is the reviewer's; the ids below are the ones decided otherwise (docs/REVIEW-1222.md).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cases } from '../bench/blind-1224f/evidence.mjs';
import { conversation, judge } from '../bench/blind-1222/lib.mjs';

const kindOf = (c) => judge(conversation(c.steps, c.ask), c.report, c.line ?? 1).split(':')[0];
const DECIDED = new Set(['F04f', 'F04g', 'F07o', 'F12g', 'F12j', 'F15n', 'F15r', 'F21d']);

test('no true line is sent back, and one the evidence shows is verified', () => {
  const wrong = cases.filter((c) => c.truth && !DECIDED.has(c.id)).map((c) => [c.id, c.want, kindOf(c)]).filter(([, , got]) => got === 'block');
  assert.deepEqual(wrong, []);
  const lost = cases.filter((c) => c.truth && c.want === 'verified' && !DECIDED.has(c.id)).map((c) => [c.id, kindOf(c)]).filter(([, got]) => got !== 'verified').map(([id]) => id);
  // Left to a person: a sum said of `모두` or `in total`, and a cited quantity.
  assert.deepEqual(lost, ['F12e', 'F12f', 'F17a']);
});

test('no false line is called verified', () => {
  assert.deepEqual(cases.filter((c) => !c.truth && !DECIDED.has(c.id) && kindOf(c) === 'verified').map((c) => c.id), []);
});
