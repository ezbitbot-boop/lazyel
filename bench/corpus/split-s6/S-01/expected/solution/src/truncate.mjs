/**
 * Truncate `text` to at most `maxLen` characters using `suffix` (default '...').
 * - Return `text` unchanged when `text.length <= maxLen`.
 * - When `maxLen <= suffix.length`, return `suffix.slice(0, maxLen)`.
 * - Throw RangeError if `maxLen` is not a non-negative integer.
 */
export function truncate(text, maxLen, suffix = '...') {
  if (!Number.isInteger(maxLen) || maxLen < 0) {
    throw new RangeError('maxLen must be a non-negative integer');
  }
  const str = String(text);
  if (str.length <= maxLen) return str;
  if (maxLen <= suffix.length) return suffix.slice(0, maxLen);
  return str.slice(0, maxLen - suffix.length) + suffix;
}
