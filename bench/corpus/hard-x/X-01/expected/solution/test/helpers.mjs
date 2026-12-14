import { addItem } from '../src/inventory/index.mjs';
import { createMemoryStore } from '../src/store/index.mjs';

export const SAMPLE = [
  { sku: 'BOLT-M4', name: 'M4 bolt', qty: 120, priceCents: 15 },
  { sku: 'NUT-M4', name: 'M4 nut', qty: 3, priceCents: 5 },
  { sku: 'GEAR-12', name: '12-tooth gear', qty: 0, priceCents: 450 },
];

// Adds items one after another, in order.
export async function seed(store, items) {
  for (const item of items) await addItem(store, item);
}

// A fresh memory store seeded with `items`.
export async function freshStore(items) {
  const store = createMemoryStore();
  await seed(store, items);
  return store;
}

// Collects CLI output lines. Synchronous.
export function collect() {
  const lines = [];
  return { lines, out: (line) => lines.push(line) };
}
