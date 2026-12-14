/**
 * Return the median of numeric array `nums` without mutating `nums`.
 * Return null for an empty array.
 */
export function median(nums) {
  if (nums.length === 0) return null;
  const sorted = nums.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
