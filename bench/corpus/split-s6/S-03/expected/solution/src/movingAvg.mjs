/**
 * Compute the simple moving average over every full window of length `windowSize`.
 * - Return [] if `nums.length < windowSize`.
 * - Throw RangeError if `windowSize` is not a positive integer.
 */
export function movingAverage(nums, windowSize) {
  if (!Number.isInteger(windowSize) || windowSize < 1) {
    throw new RangeError('windowSize must be a positive integer');
  }
  if (nums.length < windowSize) return [];
  const out = [];
  let sum = 0;
  for (let i = 0; i < nums.length; i++) {
    sum += nums[i];
    if (i >= windowSize) sum -= nums[i - windowSize];
    if (i >= windowSize - 1) out.push(sum / windowSize);
  }
  return out;
}
