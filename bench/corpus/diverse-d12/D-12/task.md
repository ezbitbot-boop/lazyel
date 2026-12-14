`src/limit.mjs` exports `mapLimit(items, limit, fn)` (items is an array; `fn(item, index)` returns a promise). It currently starts every call at once and returns results in completion order. Fix it so that:
- at most `limit` calls of `fn` are in flight at any time, and a new call starts as soon as one finishes (keep the pool full; do not run in fixed batches);
- it resolves to the results in input order (`[]` for an empty array);
- if any call rejects, the returned promise rejects with the first error, and no further calls of `fn` are started after that rejection (calls already running may finish; their results are ignored);
- it rejects with a `RangeError` when `limit` is not an integer `>= 1`, without calling `fn`.
`node example.mjs` shows the expected output for a small case. Keep the export name and signature.
