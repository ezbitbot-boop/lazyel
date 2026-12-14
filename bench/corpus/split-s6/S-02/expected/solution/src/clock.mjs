/**
 * Convert 'HH:MM' (00:00..23:59) to minutes since midnight (0..1439).
 * Throw RangeError for invalid format or out-of-range hour/minute.
 */
export function toMinutes(hhmm) {
  const match = String(hhmm ?? '').match(/^(\d{2}):(\d{2})$/);
  if (!match) throw new RangeError(`invalid time: ${hhmm}`);
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) throw new RangeError(`time out of range: ${hhmm}`);
  return h * 60 + m;
}

/**
 * Convert integer `mins` to 'HH:MM', wrapping modulo 1440 (works for negative values too).
 * Throw RangeError if `mins` is not an integer.
 */
export function fromMinutes(mins) {
  if (!Number.isInteger(mins)) throw new RangeError('mins must be an integer');
  const wrapped = ((mins % 1440) + 1440) % 1440;
  const h = String(Math.floor(wrapped / 60)).padStart(2, '0');
  const m = String(wrapped % 60).padStart(2, '0');
  return `${h}:${m}`;
}
