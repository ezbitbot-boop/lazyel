export function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Return true if `value` is between `min` and `max`, inclusive.
 */
export function isWithinRange(value, min, max) {
  return value >= min && value <= max;
}
