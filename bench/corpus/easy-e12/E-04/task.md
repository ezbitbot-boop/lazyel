In `src/retryDelay.mjs`, `retryDelay(attempt, options)` uses a default `baseMs` of `100` instead of `250`.
Fix the default `baseMs` in `src/retryDelay.mjs` to `250` while keeping the `maxMs` cap and explicit overrides working.
