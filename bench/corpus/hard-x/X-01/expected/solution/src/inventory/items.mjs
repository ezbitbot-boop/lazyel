import { StoreError } from '../store/errors.mjs';
import { runHooks } from '../plugins/hooks.mjs';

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

export async function addItem(store, item) {
  const bad = validateItem(item);
  if (bad) throw bad;
  const existing = await store.get(itemKey(item.sku));
  if (existing) throw new StoreError('DUPLICATE', `item already exists: ${item.sku}`);
  const record = { sku: item.sku, name: item.name.trim(), qty: item.qty, priceCents: item.priceCents };
  await store.set(itemKey(item.sku), record);
  await runHooks('add', store, record);
  return record;
}

// Resolves to undefined (not an error) when the item does not exist.
export async function getItem(store, sku) {
  return store.get(itemKey(sku));
}

export async function removeItem(store, sku) {
  const existed = await store.del(itemKey(sku));
  if (!existed) throw new StoreError('NOT_FOUND', `no such item: ${sku}`);
  await runHooks('remove', store, { sku });
  return true;
}

// All items, sorted by SKU.
export async function listItems(store) {
  const keys = await store.keys(PREFIX);
  const items = [];
  for (const key of keys) items.push(await store.get(key));
  return items;
}
