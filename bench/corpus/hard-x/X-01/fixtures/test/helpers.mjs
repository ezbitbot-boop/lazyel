import { addItem } from '../src/inventory/index.mjs';
import { createMemoryStore } from '../src/store/index.mjs';
import { eachSeries } from '../src/util/flow.mjs';

export const SAMPLE = [
  { sku: 'BOLT-M4', name: 'M4 bolt', qty: 120, priceCents: 15 },
  { sku: 'NUT-M4', name: 'M4 nut', qty: 3, priceCents: 5 },
  { sku: 'GEAR-12', name: '12-tooth gear', qty: 0, priceCents: 450 },
];

// Adds items one after another, in order.
export function seed(store, items, cb) {
  eachSeries(items, (item, next) => addItem(store, item, (err) => next(err)), cb);
}

// A fresh memory store seeded with `items`.
export function freshStore(items, cb) {
  const store = createMemoryStore();
  seed(store, items, (err) => cb(err, store));
}

// Collects CLI output lines. Synchronous.
export function collect() {
  const lines = [];
  return { lines, out: (line) => lines.push(line) };
}
