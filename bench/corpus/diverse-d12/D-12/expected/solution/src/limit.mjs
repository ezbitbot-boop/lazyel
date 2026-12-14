/**
 * Map `items` through the async function `fn(item, index)` with at most `limit` calls in flight at once.
 * Resolves to the results in the same order as `items`. Rejects with the first error and starts no
 * further calls after it. Rejects with RangeError if `limit` is not an integer >= 1.
 */
export function mapLimit(items, limit, fn) {
  if (!Number.isInteger(limit) || limit < 1) {
    return Promise.reject(new RangeError(`limit must be an integer >= 1, got ${limit}`));
  }
  return new Promise((resolve, reject) => {
    const results = new Array(items.length);
    let next = 0;
    let done = 0;
    let failed = false;
    if (items.length === 0) {
      resolve(results);
      return;
    }
    const launch = () => {
      if (failed || next >= items.length) return;
      const index = next;
      next += 1;
      Promise.resolve()
        .then(() => fn(items[index], index))
        .then(
          (value) => {
            if (failed) return;
            results[index] = value;
            done += 1;
            if (done === items.length) resolve(results);
            else launch();
          },
          (err) => {
            if (failed) return;
            failed = true;
            reject(err);
          },
        );
    };
    for (let i = 0; i < Math.min(limit, items.length); i += 1) launch();
  });
}
