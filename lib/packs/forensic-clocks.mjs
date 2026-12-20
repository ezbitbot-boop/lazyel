import { decodedTimeFindings } from '../guards/query-claims.mjs';

// Never infer an epoch from a number's magnitude. A named column supplies
// both the origin and the unit. Keep sub-millisecond counters exact until
// after shifting the origin; in particular WebKit values can exceed 2^53.
const formats = [
  { column: /^unix_(?:s|sec|seconds)$/, label: /\bunix\s*(?:초|seconds?\b)/i, origin: 1970, scale: 1n },
  { column: /^unix_(?:ms|millis|milliseconds)$/, label: /\bunix\s*(?:밀리초|ms\b|milliseconds?\b)/i, origin: 1970, scale: 1000n },
  { column: /^(?:mac_s|mac_absolute_time|cf_absolute_time)$/, label: /\b(?:mac\s+absolute\s+time|cfabsolutetime)\b/i, origin: 2001, scale: 1n },
  { column: /^webkit_(?:us|micros|microseconds)$/, label: /\bwebkit\b/i, origin: 1601, scale: 1000000n },
];

function epochMillis(line, row) {
  const keys = Object.keys(row);
  const candidates = formats.filter(format => keys.some(key => format.column.test(key)));
  const explicit = formats.find(format => format.label.test(line));
  const format = explicit ?? (candidates.length === 1 ? candidates[0] : undefined);
  if (!format) return;
  const raw = row[keys.find(key => format.column.test(key))];
  if (!/^-?\d{1,20}$/.test(raw)) return;
  const numerator = BigInt(Date.UTC(format.origin, 0)) * format.scale + BigInt(raw) * 1000n;
  const millis = numerator / format.scale;
  return Number(numerator % format.scale < 0n ? millis - 1n : millis);
}

export function clockFindings(input) {
  return decodedTimeFindings(input, epochMillis);
}
