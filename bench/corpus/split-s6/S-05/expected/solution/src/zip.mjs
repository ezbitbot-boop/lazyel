/**
 * Combine elements from `arrays` into tuples up to the length of the shortest input array.
 * Return [] when called with no arguments or if any array is empty.
 */
export function zip(...arrays) {
  if (arrays.length === 0) return [];
  const len = Math.min(...arrays.map((a) => a.length));
  const out = [];
  for (let i = 0; i < len; i++) {
    out.push(arrays.map((a) => a[i]));
  }
  return out;
}
