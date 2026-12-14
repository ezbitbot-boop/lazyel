import assert from 'node:assert/strict';
import { test } from 'node:test';
import { main, USAGE } from '../src/cli.mjs';
import { collect, freshStore, SAMPLE } from './helpers.mjs';

test('cli list', async () => {
  const store = await freshStore(SAMPLE);
  const io = collect();
  const code = await main(['list'], { store, out: io.out });
  assert.equal(code, 0);
  assert.deepEqual(io.lines, ['BOLT-M4\tM4 bolt\t120\t0.15', 'GEAR-12\t12-tooth gear\t0\t4.50', 'NUT-M4\tM4 nut\t3\t0.05']);
});

test('cli low-stock report', async () => {
  const store = await freshStore(SAMPLE);
  const io = collect();
  const code = await main(['report', 'low-stock'], { store, out: io.out });
  assert.equal(code, 0);
  assert.deepEqual(io.lines, ['GEAR-12\t0', 'NUT-M4\t3']);
});

test('cli unknown command prints usage', async () => {
  const store = await freshStore([]);
  const io = collect();
  const code = await main(['frobnicate'], { store, out: io.out });
  assert.equal(code, 2);
  assert.deepEqual(io.lines, [USAGE]);
});
