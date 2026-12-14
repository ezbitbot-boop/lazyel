// Reorder alerts. When an adjustment leaves an item below the reorder point
// ("meta:reorder-point", default 2), "reorder:<sku>" is set to { sku, qty };
// when stock is back at or above the point, or the item is removed, the alert
// is deleted.
const POINT_KEY = 'meta:reorder-point';

function alertKey(sku) {
  return `reorder:${sku}`;
}

export function onAdjust(store, { sku, qty }, cb) {
  store.get(POINT_KEY, (err, point) => {
    if (err) return cb(err);
    if (qty < (point ?? 2)) return store.set(alertKey(sku), { sku, qty }, cb);
    store.del(alertKey(sku), (err2) => cb(err2));
  });
}

export function onRemove(store, { sku }, cb) {
  store.del(alertKey(sku), (err) => cb(err));
}
