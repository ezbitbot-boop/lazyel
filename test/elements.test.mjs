import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCore } from '../lib/config.mjs';
import { contrast, normalizeModelId, parseModel, renderStone, seatFor, stoneInfo, stoneSvg } from '../lib/elements.mjs';
import { fixture } from '../fixtures/kit.mjs';

const table = loadCore().elements;

test('model names resolve to element, tier and verified state', () => {
  for (const want of fixture('models.json')) {
    const got = parseModel(want.name, table);
    const view = { name: want.name, kind: got.kind, element: got.element, tier: got.tier, verified: got.verified, level: got.level };
    assert.deepEqual(view, want);
  }
});

test('every relay spelling of one model resolves to the same element', () => {
  // Provider prefixes, ":free" tags, "@date" pins, ".0" minors, spacing and underscores all fall away.
  const spellings = [
    'google/gemini-4-neon', 'th/gemini-4-neon', 'models/gemini-4-neon', 'vertex_ai/gemini-4-neon',
    'openrouter/google/gemini-4-neon:free', 'gemini-4-neon@20261118', 'gemini-4.0-neon',
    'Gemini 4 Neon', 'gemini_4_neon',
  ];
  for (const name of spellings) {
    const got = parseModel(name, table);
    assert.deepEqual(
      { name, kind: got.kind, element: got.element, tier: got.tier, verified: got.verified, level: got.level },
      { name, kind: 'element', element: 'neon', tier: 'pro', verified: true, level: null },
    );
  }
});

test('a thinking level in a parenthesised note is kept when the name carries it nowhere else', () => {
  const got = parseModel('GEMINI-4-NEON (thinking: high)', table);
  assert.equal(got.element, 'neon');
  assert.equal(got.level, 'high');
  assert.equal(got.verified, true);
});

test('a thinking level spelled inside a name and a variant tag behave as before', () => {
  const high = parseModel('gemini-4-neon-high', table);
  assert.equal(high.level, 'high');
  assert.equal(high.verified, true);

  const preview = parseModel('gemini-4-neon-preview-1118', table);
  assert.equal(preview.element, 'neon');
  assert.equal(preview.known, true);
  assert.equal(preview.verified, false);
  assert.equal(preview.variant, 'preview-1118');
});

test('a build tag the grammar rejects still finds the element, unverified', () => {
  const got = parseModel('gemini-4-neon-1.5-high', table);
  assert.equal(got.element, 'neon');
  assert.equal(got.tier, 'pro');
  assert.equal(got.level, 'high');
  assert.equal(got.known, true);
  assert.equal(got.verified, false);
  assert.equal(got.variant, '1.5');
});

test('normalizeModelId is pure, bounded and safe on hostile input', () => {
  assert.deepEqual(normalizeModelId('openrouter/google/gemini-4-neon:free'), { id: 'gemini-4-neon', level: null });
  assert.deepEqual(normalizeModelId('GEMINI-4-NEON (thinking: high)'), { id: 'gemini-4-neon', level: 'high' });
  assert.deepEqual(normalizeModelId('vertex_ai/gemini-4.0-neon'), { id: 'gemini-4-neon', level: null });
  assert.deepEqual(normalizeModelId(null), { id: '', level: null });
  assert.deepEqual(normalizeModelId('a;rm -rf b'), { id: 'arm-rf-b', level: null });
  assert.ok(normalizeModelId('a'.repeat(10000)).id.length <= 200);
});

test('hostile model names never resolve to a seat or a verified mark', () => {
  for (const name of ['../', 'a;rm -rf b', 'a'.repeat(10000), 'constructor', '__proto__']) {
    const got = parseModel(name, table);
    assert.equal(got.kind, 'unknown');
    assert.equal(got.element, null);
    assert.equal(got.known, false);
    assert.equal(got.verified, false);
    assert.equal(got.level, null);
  }
});

test('an element outside the table is never verified, whatever its name claims', () => {
  const got = parseModel('gemini-9-pro-high', table);
  assert.equal(got.tier, 'pro');
  assert.equal(got.known, false);
  assert.equal(got.verified, false);
});

test('an empty seat is filled from the tier above, never below', () => {
  assert.deepEqual(seatFor('flash-lite', table), { tier: 'flash', element: table.seats.flash, fallback: true });
  assert.deepEqual(seatFor('pro', table), { tier: 'pro', element: 'neon', fallback: false });
});

test('stones print the owner colours, in 24-bit colour only when asked', () => {
  assert.equal(renderStone('neon', table), '◆ Ne neon #FF4E1A (pro)');
  assert.match(renderStone('neon', table, { color: true, level: 'high' }), /^\u001b\[38;2;255;78;26m◆\u001b\[0m Ne neon #FF4E1A \(pro·high\)$/);
  assert.equal(renderStone('hydrogen', table), '◆ H hydrogen #FF5FA2 (flash)');
  assert.equal(renderStone('helium', table), '◆ He helium #FFB58A (flash)');
  assert.match(renderStone('krypton', table), /미확인$/);
  assert.equal(renderStone('quark', table), '◆ ? quark #8A93A6 (other) 미확인');
});

test('every stone can be told apart without colour', () => {
  const names = Object.keys(table.elements);
  const symbols = names.map((name) => stoneInfo(name, table).symbol);
  const colors = names.map((name) => stoneInfo(name, table).color);
  assert.equal(new Set(symbols).size, names.length);
  assert.equal(new Set(colors).size, names.length);
});

test('stones too dark for the dark background get an outline', () => {
  const outlined = Object.keys(table.elements).filter((name) => stoneInfo(name, table).outline);
  assert.deepEqual(outlined.sort(), ['carbon', 'cobalt']);
  assert.ok(contrast('#4A5160', table.background) < 3);
  assert.match(stoneSvg('carbon', table), /stroke="#CFC4FF"/);
  assert.match(stoneSvg('neon', table), /fill="#FF4E1A"[^>]*stroke="#FF4E1A"/);
});

// Model differences are data. Renaming the family or a tier word in the table is all it takes.
test('the family, the orchestrator and the tier words come from the table, not the code', () => {
  const table = loadCore().elements;
  const renamed = { ...table, names: { ...table.names, family: 'acme', composite: 'conductor', tierWords: { 'flash-lite': 'tiny', flash: 'quick', pro: 'max' } } };
  assert.equal(parseModel('acme-4-neon-high', renamed).element, 'neon');
  assert.equal(parseModel('acme-4-neon-high', renamed).verified, true);
  assert.equal(parseModel('conductor (neon)', renamed).kind, 'composite');
  assert.equal(parseModel('orchestrator (neon)', renamed).kind, 'unknown');
  assert.equal(parseModel('acme-5-zinc-quick', renamed).tier, 'flash');
  assert.equal(parseModel('acme-5-zinc-quick-tiny', renamed).tier, 'flash-lite');
  assert.equal(parseModel('acme-5-zinc-flash', renamed).tier, 'other');
});
