`src/average.mjs` exports `average(nums)`, which returns `NaN` on an empty array and fails with the wrong error on non-array input.
Update `src/average.mjs` so an empty array returns `0` and any non-array input throws a `TypeError`.
