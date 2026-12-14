/**
 * Remove duplicate lines from `text` while keeping the first occurrence of each line in order.
 * - Normalize '\r\n' to '\n' before splitting and join the result with '\n'.
 * - Return '' for empty string.
 */
export function dedupeLines(text) {
  if (text === '') return '';
  const seen = new Set();
  const out = [];
  for (const line of String(text).replace(/\r\n/g, '\n').split('\n')) {
    if (!seen.has(line)) {
      seen.add(line);
      out.push(line);
    }
  }
  return out.join('\n');
}
