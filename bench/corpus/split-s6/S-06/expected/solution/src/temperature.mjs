/**
 * Convert Celsius to Fahrenheit. Throw RangeError if `c < -273.15`.
 */
export function cToF(c) {
  if (c < -273.15) throw new RangeError('below absolute zero');
  return (c * 9) / 5 + 32;
}

/**
 * Convert Fahrenheit to Celsius. Throw RangeError if `f < -459.67`.
 */
export function fToC(f) {
  if (f < -459.67) throw new RangeError('below absolute zero');
  return ((f - 32) * 5) / 9;
}

/**
 * Convert Celsius to Kelvin. Throw RangeError if `c < -273.15`.
 */
export function cToK(c) {
  if (c < -273.15) throw new RangeError('below absolute zero');
  return c + 273.15;
}

/**
 * Convert Kelvin to Celsius. Throw RangeError if `k < 0`.
 */
export function kToC(k) {
  if (k < 0) throw new RangeError('below absolute zero');
  return k - 273.15;
}
