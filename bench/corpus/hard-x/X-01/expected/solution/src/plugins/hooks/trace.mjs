// Debug trace kept in memory (synchronous handlers).
export const events = [];

export function onAdd(store, item) {
  events.push(`add ${item.sku}`);
}

export function onRemove(store, { sku }) {
  events.push(`remove ${sku}`);
}

export function onAdjust(store, { sku, delta }) {
  if (!Number.isInteger(delta)) throw new RangeError(`trace: bad delta for ${sku}`);
  events.push(`adjust ${sku} ${delta}`);
}
