/**
 * Flatten nested arrays up to `depth` levels (default 1) without mutating `items`.
 * - Support depth = Infinity for full flattening and depth = 0 for a shallow copy.
 * - Throw RangeError if `depth` is negative or NaN.
 */
export function flatten(items, depth = 1) {
  if (typeof depth !== 'number' || Number.isNaN(depth) || depth < 0) {
    throw new RangeError('depth must be a non-negative number');
  }
  if (depth === 0) return items.slice();
  const out = [];
  for (const item of items) {
    if (Array.isArray(item)) out.push(...flatten(item, depth - 1));
    else out.push(item);
  }
  return out;
}
