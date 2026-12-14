// Control-flow helpers.

// Splits an array into arrays of at most `size` items. Synchronous.
export function chunk(items, size) {
  if (!Number.isInteger(size) || size < 1) throw new RangeError(`bad chunk size: ${size}`);
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
