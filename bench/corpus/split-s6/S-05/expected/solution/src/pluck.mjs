/**
 * Extract a nested property from each object in `items` using dot-separated `path` (e.g. 'a.b').
 * Return undefined for an item if any segment along the path is missing or nullish.
 */
export function pluck(items, path) {
  const parts = String(path).split('.');
  return items.map((item) => {
    let cur = item;
    for (const part of parts) {
      if (cur === null || cur === undefined) return undefined;
      cur = cur[part];
    }
    return cur;
  });
}
