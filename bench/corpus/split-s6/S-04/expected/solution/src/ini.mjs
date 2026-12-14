/**
 * Parse INI text into `{ [section]: { [key]: value } }`.
 * - Skip blank lines and comment lines starting with ';' or '#' (after trimming).
 * - Section headers look like `[name]` (trimmed).
 * - Keys appearing before any section header belong to section `'default'`.
 * - Trim whitespace around keys and values; split on the first '='.
 */
export function parseIni(text) {
  const out = {};
  let section = 'default';
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      section = line.slice(1, -1).trim();
      out[section] ??= {};
      continue;
    }
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    out[section] ??= {};
    out[section][key] = val;
  }
  return out;
}
