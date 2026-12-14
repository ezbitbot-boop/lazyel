/**
 * Parse INI text into `{ [section]: { [key]: value } }`.
 * - Skip blank lines and comment lines starting with ';' or '#' (after trimming).
 * - Section headers look like `[name]` (trimmed).
 * - Keys appearing before any section header belong to section `'default'`.
 * - Trim whitespace around keys and values; split on the first '='.
 */
export function parseIni(text) {
  throw new Error('not implemented');
}
