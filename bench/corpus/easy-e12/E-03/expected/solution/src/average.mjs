/**
 * Return the arithmetic mean of `nums`.
 * Returns 0 for an empty array. Throws TypeError if `nums` is not an Array.
 */
export function average(nums) {
  if (!Array.isArray(nums)) throw new TypeError('nums must be an array');
  if (nums.length === 0) return 0;
  let sum = 0;
  for (const n of nums) sum += n;
  return sum / nums.length;
}
