import { StoreError } from '../store/errors.mjs';
import { runHooks } from '../plugins/hooks.mjs';
import { getItem, itemKey } from './items.mjs';

export function adjustStock(store, sku, delta, cb) {
  if (!Number.isInteger(delta)) {
    return setImmediate(() => cb(new StoreError('BAD_DELTA', `delta must be an integer: ${delta}`)));
  }
  getItem(store, sku, (err, item) => {
    if (err) return cb(err);
    if (!item) return cb(new StoreError('NOT_FOUND', `no such item: ${sku}`));
    const qty = item.qty + delta;
    if (qty < 0) return cb(new StoreError('NEGATIVE_STOCK', `stock for ${sku} would go negative (${qty})`));
    const updated = { ...item, qty };
    store.set(itemKey(sku), updated, (err2) => {
      if (err2) return cb(err2);
      runHooks('adjust', store, { sku, delta, qty }, (err3) => (err3 ? cb(err3) : cb(null, updated)));
    });
  });
}
