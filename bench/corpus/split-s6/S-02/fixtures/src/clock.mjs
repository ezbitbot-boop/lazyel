/**
 * Convert 'HH:MM' (00:00..23:59) to minutes since midnight (0..1439).
 * Throw RangeError for invalid format or out-of-range hour/minute.
 */
export function toMinutes(hhmm) {
  throw new Error('not implemented');
}

/**
 * Convert integer `mins` to 'HH:MM', wrapping modulo 1440 (works for negative values too).
 * Throw RangeError if `mins` is not an integer.
 */
export function fromMinutes(mins) {
  throw new Error('not implemented');
}
