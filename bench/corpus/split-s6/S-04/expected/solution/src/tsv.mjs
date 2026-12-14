/**
 * Parse tab-separated text with a header row into an array of plain objects.
 * - Normalize '\r\n' to '\n' and skip blank lines.
 * - Return [] if there are fewer than 2 non-empty lines.
 * - Missing trailing cells default to ''.
 */
export function parseTsv(text) {
  const lines = String(text)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => line.length > 0);
  if (lines.length < 2) return [];
  const headers = lines[0].split('\t');
  return lines.slice(1).map((line) => {
    const cells = line.split('\t');
    const row = {};
    headers.forEach((h, i) => {
      row[h] = cells[i] ?? '';
    });
    return row;
  });
}
