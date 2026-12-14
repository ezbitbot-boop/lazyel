import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adjust, addItem, getItem, listItems, removeItem, runReport } from '../src/index.mjs';
import { freshStore, SAMPLE } from './helpers.mjs';

test('list is sorted by sku', async () => {
  const store = await freshStore(SAMPLE);
  const items = await listItems(store);
  assert.deepEqual(items.map((i) => i.sku), ['BOLT-M4', 'GEAR-12', 'NUT-M4']);
});

test('duplicate sku is rejected', async () => {
  const store = await freshStore(SAMPLE);
  await assert.rejects(addItem(store, SAMPLE[0]), { code: 'DUPLICATE' });
});

test('adjust changes qty and refuses negative stock', async () => {
  const store = await freshStore(SAMPLE);
  const item = await adjust(store, 'NUT-M4', 7);
  assert.equal(item.qty, 10);
  await assert.rejects(adjust(store, 'NUT-M4', -11), { code: 'NEGATIVE_STOCK' });
  const again = await getItem(store, 'NUT-M4');
  assert.equal(again.qty, 10);
});

test('remove of a missing item fails with NOT_FOUND', async () => {
  const store = await freshStore([]);
  await assert.rejects(removeItem(store, 'NOPE-1'), { code: 'NOT_FOUND' });
});

test('summary report', async () => {
  const store = await freshStore(SAMPLE);
  const result = await runReport('summary', store, {});
  assert.deepEqual(result, { skus: 3, units: 123, valueCents: 1815, value: '18.15' });
});
