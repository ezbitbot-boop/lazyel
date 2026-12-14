/**
 * Parse a single CSV line into an array of string fields.
 * Supports double-quoted fields containing commas and escaped double quotes ("").
 * Example: 'a,"b,c","d""e"' -> ['a', 'b,c', 'd"e']
 */
export function parseCsvLine(line) {
  throw new Error('not implemented');
}

/**
 * Format an array of values as a single CSV line.
 * Quote any field containing ',', '"', '\n', or '\r', escaping '"' as '""'.
 */
export function formatCsvLine(fields) {
  throw new Error('not implemented');
}
