// Hostile long lines must cost linear time in the claim checks, and the faster forms must find
// exactly what the patterns they replace found.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { claimChecks, closedQuotes, compileClaimRules, mergeClaimRules, sourceIds } from '../lib/guards/claim-checks.mjs';

const rules = compileClaimRules(mergeClaimRules(JSON.parse(readFileSync(new URL('../config/claim-rules.json', import.meta.url), 'utf8'))));
let seed = 7;
const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const randomText = (alphabet, max) => Array.from({ length: Math.floor(rnd() * max) }, () => alphabet[Math.floor(rnd() * alphabet.length)]).join('');
const seconds = (fn) => { const t = performance.now(); fn(); return (performance.now() - t) / 1000; };
const MB = 1 << 20;

test('closedQuotes finds what the closed-quotation pattern found, in the same order', () => {
  const CLOSED_QUOTE = /“[^”\n]*”|"[^"\n]*"|「[^」\n]*」|『[^』\n]*』|'[^'\n]*'|‘[^’\n]*’/gu;
  const alphabet = ['“', '”', '"', '「', '」', '『', '』', "'", '‘', '’', '\n', '\r', 'a', ' ', '가', '😀'];
  for (let k = 0; k < 5000; k++) {
    const text = randomText(alphabet, 40);
    const want = [...text.matchAll(CLOSED_QUOTE)].map((m) => [m.index, m[0]]);
    assert.deepEqual(closedQuotes(text).map((m) => [m.index, m[0]]), want, JSON.stringify(text));
  }
});

test('sourceIds keeps the IDs that line starts declared, across blank lines and line breaks', () => {
  const ID = '[A-Za-z]{1,6}-?\\d{1,5}';
  const old = (text) => new Set([...text.matchAll(new RegExp(`^\\s*(?:[-*+]\\s+)?(?:#{1,6}\\s*)?\\(?(${ID})\\)?(?=[\\s:.)\\]—–-]|$)`, 'gmu'))].map((m) => m[1].toUpperCase().replace('-', '')));
  const alphabet = [' ', '\t', '\n', '\r', '\u2028', '\u00a0', '-', '*', '+', '#', '(', ')', 'D', '1', '2', ':', '.', 'a', 'X-', '[', ']'];
  for (let k = 0; k < 5000; k++) {
    const text = randomText(alphabet, 30);
    // Only the line-start pattern sees text without brackets, quotes and ranges.
    if (/[[\]~–"]/.test(text)) continue;
    assert.deepEqual([...sourceIds([{ name: 'notes.txt', text }])].sort(), [...old(text)].sort(), JSON.stringify(text));
  }
});

test('a megabyte of openers or blank lines is checked in linear time', () => {
  const sources = [{ name: 'a.txt', text: 'x 1 2 3\n' }];
  assert.ok(seconds(() => claimChecks({ artifact: '“'.repeat(MB), sources, rules })) < 10, 'a line of unclosed quotation marks');
  assert.ok(seconds(() => claimChecks({ artifact: '「'.repeat(MB), sources, rules })) < 10);
  assert.ok(seconds(() => sourceIds([{ name: 'a.txt', text: '\n'.repeat(MB) }])) < 10, 'a run of blank lines');
  assert.ok(seconds(() => sourceIds([{ name: 'a.txt', text: '\r\n'.repeat(MB / 2) }])) < 10);
});
