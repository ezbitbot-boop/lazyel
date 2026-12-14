/**
 * Format non-negative integer `totalSeconds` as space-separated 'Xh Ym Zs', omitting zero units.
 * Return '0s' for 0. Throw RangeError if not a non-negative integer.
 * Examples: 0 -> '0s', 60 -> '1m', 3665 -> '1h 1m 5s'.
 */
export function formatDuration(totalSeconds) {
  if (!Number.isInteger(totalSeconds) || totalSeconds < 0) {
    throw new RangeError('totalSeconds must be a non-negative integer');
  }
  if (totalSeconds === 0) return '0s';
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const parts = [];
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  if (s) parts.push(`${s}s`);
  return parts.join(' ');
}

/**
 * Parse a duration string like '1h 30m', '45s', '2h 5s' into total seconds.
 * Supported units: h, m, s (case-insensitive), separated by whitespace.
 * Throw RangeError on empty or invalid input.
 */
export function parseDuration(str) {
  const trimmed = String(str ?? '').trim();
  if (!trimmed) throw new RangeError('empty duration');
  const tokens = trimmed.split(/\s+/);
  const mult = { h: 3600, m: 60, s: 1 };
  let total = 0;
  for (const tok of tokens) {
    const match = tok.match(/^(\d+)([hms])$/i);
    if (!match) throw new RangeError(`invalid duration token: ${tok}`);
    total += Number(match[1]) * mult[match[2].toLowerCase()];
  }
  return total;
}
