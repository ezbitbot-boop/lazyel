/**
 * Compute exponential backoff delay in milliseconds for 1-based `attempt`.
 * Defaults: baseMs = 250, maxMs = 5000.
 */
export function retryDelay(attempt, { baseMs = 100, maxMs = 5000 } = {}) {
  const exp = Math.max(0, attempt - 1);
  return Math.min(baseMs * (2 ** exp), maxMs);
}
