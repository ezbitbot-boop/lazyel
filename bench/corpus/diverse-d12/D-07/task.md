With `NODE_ENV=production`, `src/loadConfig.mjs` deep-merges `config/production.json` over `config/base.json`, and `src/schema.mjs` (`validateConfig`) currently rejects the result.
Fix `config/production.json` so that `loadConfig()` under `NODE_ENV=production` returns a config with zero validation errors where the service listens on port 8443 (a number), TLS is enabled, and `logLevel` is `warn`.
TLS must use the certificate and key files already in `certs/` (do not add new files). Do not change `config/base.json`, `src/loadConfig.mjs` or `src/schema.mjs`, and keep the other production settings as they are.
Check your result with `NODE_ENV=production node src/check.mjs`.
