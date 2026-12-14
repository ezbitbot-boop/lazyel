/**
 * Split `items` into `[matches, rest]` according to `predicate(item)`, preserving order.
 */
export function partition(items, predicate) {
  const yes = [];
  const no = [];
  for (const item of items) {
    if (predicate(item)) yes.push(item);
    else no.push(item);
  }
  return [yes, no];
}
