/**
 * Parse newline-separated `key=value` lines into a plain object.
 * - Skip blank lines and lines whose trimmed text starts with '#'.
 * - Trim whitespace around both key and value.
 * - Split only on the first '=' so values containing '=' stay intact.
 * - Ignore lines without '='.
 */
export function parsePairs(text) {
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}
