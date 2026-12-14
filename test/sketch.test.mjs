import test from 'node:test';
import assert from 'node:assert/strict';
import { sketchCard } from '../lib/sketch.mjs';
import { UsageError } from '../lib/util.mjs';

const pair = {
  a: 'Buffer all rows\nSort by timestamp', b: 'Merge ordered iterators',
  choose: 'B', why: 'Keeps memory bounded by the number of streams.',
};

test('card aligns unequal skeletons and records the chosen trade-off', () => {
  assert.equal(sketchCard(pair), [
    '| A | B |', '| --- | --- |', '| Buffer all rows | Merge ordered iterators |',
    '| Sort by timestamp |  |', '', 'Chosen: B — Keeps memory bounded by the number of streams.',
  ].join('\n'));
  assert.equal(sketchCard({ ...pair, a: pair.a.replace('\n', '\r\n') }), sketchCard(pair));
  const ten = Array.from({ length: 10 }, (_, i) => `stage ${i}`).join('\n');
  assert.match(sketchCard({ ...pair, b: ten, choose: 'A' }), /stage 9[\s\S]+Chosen: A/);
});

test('reject missing, duplicate, empty, oversized and ambiguous fields without coercion', () => {
  for (const field of Object.keys(pair)) {
    const input = { ...pair };
    delete input[field];
    assert.throws(() => sketchCard(input), UsageError);
  }
  for (const patch of [
    { b: '  Buffer all   rows  sort by TIMESTAMP ' }, { a: 'parse\n \ncommit' },
    { b: 'step\n'.repeat(10) + 'overflow' }, { a: '가'.repeat(1100) },
    { b: 7 }, { a: ['not', 'text'] }, { choose: 'a' }, { choose: 'both' },
    { why: '   ' }, { why: 'one reason\nanother' }, { why: 'x'.repeat(500) },
  ]) assert.throws(() => sketchCard({ ...pair, ...patch }), UsageError);
  assert.throws(() => sketchCard(null), UsageError);
});

test('reject credential and control inputs without reflecting them in diagnostics', () => {
  for (const value of ['password=synthetic-example', 'step\rspoof', 'step\u001b[2J', 'why\u202erun', 'one\u2028two']) {
    for (const field of Object.keys(pair)) {
      assert.throws(() => sketchCard({ ...pair, [field]: value }), error =>
        error instanceof UsageError && !error.message.includes(value));
    }
  }
  assert.throws(() => sketchCard({ ...pair, choose: '$(do-not-run)' }), error =>
    error instanceof UsageError && !error.message.includes('do-not-run'));
});

test('renders pipes, HTML and Markdown as data, not columns, embeds or links', () => {
  const card = sketchCard({ ...pair, a: 'stream | batch', b: '<img src=x>', why: '![sample](file:///x)' });
  assert.equal(card.split('\n')[2].split('|').length, 4);
  assert.doesNotMatch(card, /<img|!\[sample\]\(/);
});
