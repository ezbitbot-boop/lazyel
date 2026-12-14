/**
 * Group numbers in `nums` into floor-aligned buckets of width `binSize`:
 * bucket start = Math.floor(n / binSize) * binSize.
 * Return a plain object mapping bucket start (as key) to count.
 * Throw RangeError if `binSize` is not a positive finite number.
 */
export function histogram(nums, binSize) {
  if (typeof binSize !== 'number' || !Number.isFinite(binSize) || binSize <= 0) {
    throw new RangeError('binSize must be a positive finite number');
  }
  const counts = {};
  for (const n of nums) {
    const bucket = Math.floor(n / binSize) * binSize;
    counts[bucket] = (counts[bucket] ?? 0) + 1;
  }
  return counts;
}
