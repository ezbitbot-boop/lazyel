import { StoreError } from '../store/errors.mjs';
import { runHooks } from '../plugins/hooks.mjs';
import { getItem, itemKey } from './items.mjs';

export async function adjustStock(store, sku, delta) {
  if (!Number.isInteger(delta)) throw new StoreError('BAD_DELTA', `delta must be an integer: ${delta}`);
  const item = await getItem(store, sku);
  if (!item) throw new StoreError('NOT_FOUND', `no such item: ${sku}`);
  const qty = item.qty + delta;
  if (qty < 0) throw new StoreError('NEGATIVE_STOCK', `stock for ${sku} would go negative (${qty})`);
  const updated = { ...item, qty };
  await store.set(itemKey(sku), updated);
  await runHooks('adjust', store, { sku, delta, qty });
  return updated;
}
