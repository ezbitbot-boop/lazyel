/**
 * Format an integer number of cents as a dollar string: -1234 -> "-$12.34".
 */
export function formatCents(cents) {
  if (typeof cents !== 'number' || !Number.isInteger(cents)) {
    throw new TypeError(`formatCents expects an integer number of cents, got ${String(cents)}`);
  }
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const dollars = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const rest = String(abs % 100).padStart(2, '0');
  return `${sign}$${dollars}.${rest}`;
}
