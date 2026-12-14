// Money is stored as integer cents.

export function formatMoney(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

// "2.5" -> 250, "3" -> 300, "0.07" -> 7. Returns NaN for anything else.
export function parseMoney(text) {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(text ?? ''));
  if (!m) return NaN;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}
