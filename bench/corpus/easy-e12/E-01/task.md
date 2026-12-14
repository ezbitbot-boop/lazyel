`src/paginate.mjs` exports `paginate(items, page, pageSize)` using 1-based page numbers, but page 1 skips the first page of items.
Fix the off-by-one bug in `src/paginate.mjs` so page 1 starts at index 0 and page 2 starts at `pageSize`.
