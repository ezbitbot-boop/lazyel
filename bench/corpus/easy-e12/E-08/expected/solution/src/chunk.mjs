/**
 * Split `items` into consecutive sub-arrays of length `size` (the last chunk may be shorter).
 * - Does not mutate `items`.
 * - Returns [] for an empty array.
 * - Throws RangeError if `size` is not a positive integer.
 */
export function chunk(items, size) {
  if (!Number.isInteger(size) || size <= 0) {
    throw new RangeError('size must be a positive integer');
  }
  const out = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}
