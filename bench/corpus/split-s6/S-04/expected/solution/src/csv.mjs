/**
 * Parse a single CSV line into an array of string fields.
 * Supports double-quoted fields containing commas and escaped double quotes ("").
 * Example: 'a,"b,c","d""e"' -> ['a', 'b,c', 'd"e']
 */
export function parseCsvLine(line) {
  const fields = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

/**
 * Format an array of values as a single CSV line.
 * Quote any field containing ',', '"', '\n', or '\r', escaping '"' as '""'.
 */
export function formatCsvLine(fields) {
  return fields
    .map((raw) => {
      const s = String(raw);
      return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    })
    .join(',');
}
