/**
 * Wrap space-separated words in `text` so no line exceeds `width` characters.
 * - Collapse multiple spaces into a single space between words and trim outer whitespace.
 * - If a single word is longer than `width`, place it intact on its own line.
 * - Return '' for empty or whitespace-only text.
 * - Throw RangeError if `width` is not a positive integer.
 */
export function wordWrap(text, width) {
  if (!Number.isInteger(width) || width < 1) {
    throw new RangeError('width must be a positive integer');
  }
  const words = String(text).trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const lines = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const word = words[i];
    if (current.length + 1 + word.length <= width) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  lines.push(current);
  return lines.join('\n');
}
