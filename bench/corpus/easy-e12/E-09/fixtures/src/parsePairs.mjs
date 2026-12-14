/**
 * Parse newline-separated `key=value` lines into a plain object.
 * - Skip blank lines and lines whose trimmed text starts with '#'.
 * - Trim whitespace around both key and value.
 * - Split only on the first '=' so values containing '=' stay intact.
 * - Ignore lines without '='.
 */
export function parsePairs(text) {
  throw new Error('not implemented');
}
