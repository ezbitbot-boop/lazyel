/**
 * Parse a URL query string (optional leading '?') into a plain object.
 * - Treat '+' as space before decodeURIComponent.
 * - Repeated keys become an array of values in appearance order.
 * - Empty string or '?' returns {}.
 */
export function parseQuery(qs) {
  throw new Error('not implemented');
}

/**
 * Stringify a plain object into a query string (without leading '?') with keys sorted alphabetically.
 * - If a value is an array, emit one `key=item` pair per element in order.
 * - Skip keys whose value is undefined.
 */
export function stringifyQuery(obj) {
  throw new Error('not implemented');
}
