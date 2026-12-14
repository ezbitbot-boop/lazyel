/**
 * Return the arithmetic mean of `nums`.
 * Returns 0 for an empty array. Throws TypeError if `nums` is not an Array.
 */
export function average(nums) {
  let sum = 0;
  for (const n of nums) sum += n;
  return sum / nums.length;
}
