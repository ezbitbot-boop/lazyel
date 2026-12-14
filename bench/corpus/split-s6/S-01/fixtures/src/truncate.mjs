/**
 * Truncate `text` to at most `maxLen` characters using `suffix` (default '...').
 * - Return `text` unchanged when `text.length <= maxLen`.
 * - When `maxLen <= suffix.length`, return `suffix.slice(0, maxLen)`.
 * - Throw RangeError if `maxLen` is not a non-negative integer.
 */
export function truncate(text, maxLen, suffix = '...') {
  throw new Error('not implemented');
}
