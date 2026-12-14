function formatAmount(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100);
  const rest = abs % 100;
  return `${sign}$${dollars.toLocaleString('en-US')}.${rest}`;
}

/**
 * lines: [{ description, cents }]
 * Returns one text line per entry, e.g. "Hosting: $1,000.00", joined with "\n".
 */
export function invoiceText(lines) {
  return lines.map((line) => `${line.description}: ${formatAmount(line.cents)}`).join('\n');
}
