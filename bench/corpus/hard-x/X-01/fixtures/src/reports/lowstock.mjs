import { listItems } from '../inventory/items.mjs';

// Items whose qty is strictly below options.threshold (default 5), sorted by
// qty ascending, then SKU.
export function lowStock(store, options, cb) {
  const threshold = options?.threshold ?? 5;
  listItems(store, (err, items) => {
    if (err) return cb(err);
    const low = items
      .filter((item) => item.qty < threshold)
      .map(({ sku, qty }) => ({ sku, qty }))
      .sort((a, b) => a.qty - b.qty || (a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0));
    cb(null, low);
  });
}
