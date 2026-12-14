import { listItems } from '../inventory/items.mjs';

// Items whose qty is strictly below options.threshold (default 5), sorted by
// qty ascending, then SKU.
export async function lowStock(store, options) {
  const threshold = options?.threshold ?? 5;
  const items = await listItems(store);
  return items
    .filter((item) => item.qty < threshold)
    .map(({ sku, qty }) => ({ sku, qty }))
    .sort((a, b) => a.qty - b.qty || (a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0));
}
