import { StoreError } from '../store/errors.mjs';
import { runHooks } from '../plugins/hooks.mjs';
import { mapSeries } from '../util/flow.mjs';

const PREFIX = 'item:';

export function itemKey(sku) {
  return PREFIX + sku;
}

// Returns a StoreError describing the first problem, or null.
export function validateItem(item) {
  if (!item || typeof item !== 'object') return new StoreError('BAD_ITEM', 'item must be an object');
  if (typeof item.sku !== 'string' || !/^[A-Z0-9-]{2,20}$/.test(item.sku)) {
    return new StoreError('BAD_ITEM', `bad sku: ${JSON.stringify(item.sku)}`);
  }
  if (typeof item.name !== 'string' || item.name.trim() === '') return new StoreError('BAD_ITEM', 'name is required');
  if (!Number.isInteger(item.qty) || item.qty < 0) return new StoreError('BAD_ITEM', `bad qty: ${item.qty}`);
  if (!Number.isInteger(item.priceCents) || item.priceCents < 0) {
    return new StoreError('BAD_ITEM', `bad price: ${item.priceCents}`);
  }
  return null;
}

export function addItem(store, item, cb) {
  const bad = validateItem(item);
  if (bad) return setImmediate(() => cb(bad));
  store.get(itemKey(item.sku), (err, existing) => {
    if (err) return cb(err);
    if (existing) return cb(new StoreError('DUPLICATE', `item already exists: ${item.sku}`));
    const record = { sku: item.sku, name: item.name.trim(), qty: item.qty, priceCents: item.priceCents };
    store.set(itemKey(item.sku), record, (err2) => {
      if (err2) return cb(err2);
      runHooks('add', store, record, (err3) => {
        if (err3) return cb(err3);
        cb(null, record);
      });
    });
  });
}

// Resolves to undefined (not an error) when the item does not exist.
export function getItem(store, sku, cb) {
  store.get(itemKey(sku), cb);
}

export function removeItem(store, sku, cb) {
  store.del(itemKey(sku), (err, existed) => {
    if (err) return cb(err);
    if (!existed) return cb(new StoreError('NOT_FOUND', `no such item: ${sku}`));
    runHooks('remove', store, { sku }, (err2) => (err2 ? cb(err2) : cb(null, true)));
  });
}

// All items, sorted by SKU.
export function listItems(store, cb) {
  store.keys(PREFIX, (err, keys) => {
    if (err) return cb(err);
    mapSeries(keys, (key, next) => store.get(key, next), cb);
  });
}
