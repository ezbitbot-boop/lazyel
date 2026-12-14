/**
 * Group `items` into an object keyed by `String(keyFn(item))`, preserving item order within each group.
 * Return an empty object for empty `items`.
 */
export function groupBy(items, keyFn) {
  const out = {};
  for (const item of items) {
    const key = String(keyFn(item));
    if (!Object.hasOwn(out, key)) out[key] = [];
    out[key].push(item);
  }
  return out;
}
