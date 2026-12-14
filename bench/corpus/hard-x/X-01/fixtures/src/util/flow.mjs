// Control-flow helpers.

// Calls fn(item, next) for each item, one at a time, in order. Stops at the
// first error. done(err) is called once at the end.
export function eachSeries(items, fn, cb) {
  let i = 0;
  const next = (err) => {
    if (err) return cb(err);
    if (i >= items.length) return cb(null);
    const item = items[i];
    i += 1;
    fn(item, next);
  };
  next(null);
}

// Like eachSeries, but collects the second argument of each next(err, value)
// into an array, in input order.
export function mapSeries(items, fn, cb) {
  const out = [];
  eachSeries(
    items,
    (item, next) =>
      fn(item, (err, value) => {
        if (err) return next(err);
        out.push(value);
        next(null);
      }),
    (err) => (err ? cb(err) : cb(null, out)),
  );
}

// Splits an array into arrays of at most `size` items. Synchronous.
export function chunk(items, size) {
  if (!Number.isInteger(size) || size < 1) throw new RangeError(`bad chunk size: ${size}`);
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
