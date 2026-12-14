/**
 * Convert snake_case, kebab-case, or space-separated words into lowerCamelCase.
 * - Ignore leading/trailing separators and collapse repeated separators.
 * - Return '' for empty or separator-only input.
 * Examples: 'hello_world' -> 'helloWorld', '  Foo-BAR  ' -> 'fooBar', 'a__b--c' -> 'aBC'
 */
export function toCamelCase(str) {
  const words = String(str)
    .trim()
    .split(/[\s_-]+/)
    .filter(Boolean);
  if (words.length === 0) return '';
  return words
    .map((w, i) => {
      const lower = w.toLowerCase();
      return i === 0 ? lower : lower[0].toUpperCase() + lower.slice(1);
    })
    .join('');
}
