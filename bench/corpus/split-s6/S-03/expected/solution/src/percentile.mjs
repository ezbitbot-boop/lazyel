/**
 * Compute the nearest-rank `p`-th percentile of `nums` (without mutating `nums`).
 * - `p` must be a finite number in [0, 100]; throw RangeError otherwise.
 * - Throw RangeError if `nums` is empty.
 * - For p === 0, return the minimum value; otherwise return sorted[Math.ceil((p / 100) * sorted.length) - 1].
 */
export function percentile(nums, p) {
  if (nums.length === 0) throw new RangeError('nums must not be empty');
  if (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 100) {
    throw new RangeError('p must be between 0 and 100');
  }
  const sorted = nums.slice().sort((a, b) => a - b);
  if (p === 0) return sorted[0];
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[idx];
}
