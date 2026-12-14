/**
 * Format non-negative integer `totalSeconds` as space-separated 'Xh Ym Zs', omitting zero units.
 * Return '0s' for 0. Throw RangeError if not a non-negative integer.
 * Examples: 0 -> '0s', 60 -> '1m', 3665 -> '1h 1m 5s'.
 */
export function formatDuration(totalSeconds) {
  throw new Error('not implemented');
}

/**
 * Parse a duration string like '1h 30m', '45s', '2h 5s' into total seconds.
 * Supported units: h, m, s (case-insensitive), separated by whitespace.
 * Throw RangeError on empty or invalid input.
 */
export function parseDuration(str) {
  throw new Error('not implemented');
}
