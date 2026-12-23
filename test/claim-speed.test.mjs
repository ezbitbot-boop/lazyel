// Hostile long lines must cost linear time in the claim checks, and the faster forms must find
// exactly what the patterns they replace found.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { claimChecks, closedQuotes, compileClaimRules, mergeClaimRules, sourceIds } from '../lib/guards/claim-checks.mjs';
import { MARKER_TEXT, judgeEntries, markerSpans, withoutMarkers } from '../lib/evidence/judge.mjs';

const rules = compileClaimRules(mergeClaimRules(JSON.parse(readFileSync(new URL('../config/claim-rules.json', import.meta.url), 'utf8'))));
let seed = 7;
const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const randomText = (alphabet, max) => Array.from({ length: Math.floor(rnd() * max) }, () => alphabet[Math.floor(rnd() * alphabet.length)]).join('');
const seconds = (fn) => { const t = performance.now(); fn(); return (performance.now() - t) / 1000; };
const MB = 1 << 20;

test('closedQuotes finds what the closed-quotation pattern found, in the same order', () => {
  const CLOSED_QUOTE = /“[^”\n]*”|"[^"\n]*"|「[^」\n]*」|『[^』\n]*』|'[^'\n]*'|‘[^’\n]*’/gu;
  const alphabet = ['“', '”', '"', '「', '」', '『', '』', "'", '‘', '’', '\n', '\r', 'a', ' ', '가', '\uD83D\uDE00'];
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

test('withoutMarkers takes out exactly what the marker pattern took out', () => {
  const alphabet = ['[fact', '[fact-table', '[fact-tables', '[verdict', '[factx', '[source:', '[', ']', '"', '\\', '\\"', ' ', '\n', '\r', '\u2028', 'a', '=', 'src=E1', '가'];
  for (let k = 0; k < 20000; k++) {
    const text = randomText(alphabet, 14);
    assert.equal(withoutMarkers(text), text.replace(MARKER_TEXT, ' '), JSON.stringify(text));
    assert.deepEqual(markerSpans(text).map((m) => [m.index, m.length]), [...text.matchAll(MARKER_TEXT)].map((m) => [m.index, m[0].length]), JSON.stringify(text));
  }
  for (const unit of ['[fact ', '[fact "', '[source:a', '[verdict "a\\"', '[fact-table x']) {
    assert.ok(seconds(() => withoutMarkers(unit.repeat(MB / unit.length))) < 5, unit);
  }
});

test('the judge list does not redo per-line work for every number of a long line', () => {
  const judge = (line, store = line) => {
    const entries = [{ line: 1, verdict: 'advisory', rules: ['value'], reason: 'x' }];
    const s = seconds(() => judgeEntries({ text: line, entries, store: { items: [{ grade: 'primary', text: store, tool: 'read', path: '/w/a.txt' }], request: '' } }));
    return { s, entry: entries[0] };
  };
  // A report is read up to 200 KB. Each of these took minutes on one line before.
  for (const unit of ['1,', '$1', '1 ', '| 1 |', '1건 ']) assert.ok(judge(unit.repeat(200 * 1024 / unit.length)).s < 10, unit);
  // Distinct numbers that the outputs hold one per line: each is checked as a sum or difference of the others.
  const line = Array.from({ length: 1000 }, (_, k) => String(1000 + k * 7)).join(' ');
  const { s, entry } = judge(line, line.replaceAll(' ', '\n'));
  assert.ok(s < 10);
  assert.deepEqual(entry.unseen, []);
});

test('a line worked out from known values is still taken off the judge list, and one that is not stays', () => {
  const text = ['| 항목 | 금액 |', '|---|---|', '| 가 | 1,200 |', '| 나 | 3,400 |', '- 합계는 4,600원이다 (1,200 + 3,400)', '- 차이는 2,200원이다',
    '- 가와 나의 합은 4,600원', '| 합계 | 4,600 |'].join('\n');
  const entries = text.split('\n').map((_, i) => ({ line: i + 1, verdict: 'advisory', rules: ['value'], reason: 'x' }));
  judgeEntries({ text, entries, store: { items: [{ grade: 'primary', text: '가,1200\n나,3400', tool: 'read', path: '/w/a.csv' }], request: '' } });
  assert.deepEqual(entries.map((e) => e.check ?? e.unseen), ['quiet', 'quiet', 'row', 'row', 'derived', ['2,200'], 'derived', 'derived']);
});
