// Reorder alerts. When an adjustment leaves an item below the reorder point
// ("meta:reorder-point", default 2), "reorder:<sku>" is set to { sku, qty };
// when stock is back at or above the point, or the item is removed, the alert
// is deleted.
const POINT_KEY = 'meta:reorder-point';

function alertKey(sku) {
  return `reorder:${sku}`;
}

export async function onAdjust(store, { sku, qty }) {
  const point = await store.get(POINT_KEY);
  if (qty < (point ?? 2)) {
    await store.set(alertKey(sku), { sku, qty });
    return;
  }
  await store.del(alertKey(sku));
}

export async function onRemove(store, { sku }) {
  await store.del(alertKey(sku));
}
