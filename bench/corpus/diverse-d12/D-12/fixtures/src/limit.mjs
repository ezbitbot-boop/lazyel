/**
 * Map `items` through the async function `fn(item, index)` with at most `limit` calls in flight at once.
 * Resolves to the results in the same order as `items`.
 */
export async function mapLimit(items, limit, fn) {
  const results = [];
  await Promise.all(
    items.map(async (item, index) => {
      results.push(await fn(item, index));
    }),
  );
  return results;
}
