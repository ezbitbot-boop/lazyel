import { formatCents } from './money.mjs';

/**
 * lines: [{ description, cents }]
 * Returns one text line per entry, e.g. "Hosting: $1,000.00", joined with "\n".
 */
export function invoiceText(lines) {
  return lines.map((line) => `${line.description}: ${formatCents(line.cents)}`).join('\n');
}
