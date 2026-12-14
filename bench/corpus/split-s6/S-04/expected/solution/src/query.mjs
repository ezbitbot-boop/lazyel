/**
 * Parse a URL query string (optional leading '?') into a plain object.
 * - Treat '+' as space before decodeURIComponent.
 * - Repeated keys become an array of values in appearance order.
 * - Empty string or '?' returns {}.
 */
export function parseQuery(qs) {
  const clean = String(qs).startsWith('?') ? String(qs).slice(1) : String(qs);
  if (!clean) return {};
  const decode = (s) => decodeURIComponent(s.replaceAll('+', ' '));
  const out = {};
  for (const part of clean.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const key = decode(eq === -1 ? part : part.slice(0, eq));
    const val = decode(eq === -1 ? '' : part.slice(eq + 1));
    if (Object.hasOwn(out, key)) {
      out[key] = Array.isArray(out[key]) ? [...out[key], val] : [out[key], val];
    } else {
      out[key] = val;
    }
  }
  return out;
}

/**
 * Stringify a plain object into a query string (without leading '?') with keys sorted alphabetically.
 * - If a value is an array, emit one `key=item` pair per element in order.
 * - Skip keys whose value is undefined.
 */
export function stringifyQuery(obj) {
  const parts = [];
  for (const key of Object.keys(obj).sort()) {
    const val = obj[key];
    if (val === undefined) continue;
    const encKey = encodeURIComponent(key);
    if (Array.isArray(val)) {
      for (const item of val) parts.push(`${encKey}=${encodeURIComponent(String(item))}`);
    } else {
      parts.push(`${encKey}=${encodeURIComponent(String(val))}`);
    }
  }
  return parts.join('&');
}
