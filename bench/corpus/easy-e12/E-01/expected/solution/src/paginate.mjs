/**
 * Return the slice of `items` for a 1-based `page` of length `pageSize`.
 * Returns an empty array if `page < 1` or `pageSize <= 0`.
 */
export function paginate(items, page, pageSize) {
  if (page < 1 || pageSize <= 0) return [];
  const start = (page - 1) * pageSize;
  return items.slice(start, start + pageSize);
}
