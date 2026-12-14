import test from 'node:test';
import assert from 'node:assert/strict';
import { extractContract } from '../lib/transplant-contract.mjs';

const inspect = (text, feature = 'fold') => extractContract([{ path: 'example.test.ts', text }], feature);

test('contract: literal vectors are data with stable semantic identity and locations', () => {
  const source = `assert.deepStrictEqual(\n  fold([], [[], [-2, null]], {b: true, a: 'it\\\'s'}),\n  {items: []}, 'private prose');\nassert.throws(() => fold(false));`;
  const { cases, rules, unresolved } = inspect(source);
  assert.deepEqual(unresolved, []);
  assert.deepEqual(cases.map(({ id, ...data }) => data), [
    { path: 'example.test.ts', line: 1, args: [[], [[], [-2, null]], { a: "it's", b: true }], expected: { items: [] } },
    { path: 'example.test.ts', line: 4, args: [false], error: true },
  ]);
  assert.ok(rules.length && !JSON.stringify(rules).includes('private prose'));
  assert.equal(inspect('\n' + source.replace("b: true, a: 'it\\\'s'", "a: 'it\\\'s', b: true")).cases[0].id, cases[0].id);
  assert.notEqual(cases[0].id, cases[1].id);
});

test('contract: non-data expressions and unsupported assertions remain unresolved without execution', () => {
  const { cases, unresolved } = inspect(`// assert.equal(fold(1), 2)\n/* assert.equal(fold(3), 4) */\n"assert.equal(fold(5), 6)";\n\`assert.equal(fold(7), 8)\`;\nassert.ok(fold(1));\nassert.equal(fold(globalThis.contractTripwire = 19), true);\nassert.equal(fold(1), makeResult());\nassert.throws(() => fold(2), TypeError);\nassert.equal(renamed(2), 4);\nassert.strictEqual(fold(0), false);`);
  assert.deepEqual(cases.map(c => c.args), [[0]]);
  assert.deepEqual(unresolved.map(u => u.line), [5, 6, 7, 8]);
  assert.equal(globalThis.contractTripwire, undefined);
});

test('contract: prose requests identify possible assertions but never certify another name', () => {
  const result = inspect('assert.equal(foldItems([]), 0);\nassert.equal(subtract(2), 0);', 'fold items');
  assert.deepEqual(result.cases, []);
  assert.deepEqual(result.unresolved.map(u => u.line), [1]);
});

test('contract: bounded output never treats truncated evidence as complete', () => {
  const result = inspect(Array.from({ length: 1000 }, (_, i) => `assert.equal(fold(${i}), true);`).join('\n'));
  assert.ok(result.cases.length > 0 && result.cases.length < 1000);
  assert.ok(result.unresolved.some(u => /limit|bound/i.test(u.reason)));
});
