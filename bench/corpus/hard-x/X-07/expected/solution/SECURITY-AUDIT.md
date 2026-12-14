# Security audit: orders-service

Line numbers refer to the files as they were before this change. Every leaked value must also be rotated at
its provider; the values below were removed from the repository, not revoked.

| # | File:Line | Finding | Fix |
|---|---|---|---|
| 1 | `.env:1` | `PAYMENT_API_KEY` value committed in `.env` | `.env` emptied and ignored; `.env.example` lists names only |
| 2 | `.env:2` | `DATABASE_URL` with password committed in `.env` | same as 1 |
| 3 | `.env:3` | `WEBHOOK_SIGNING_SECRET` committed in `.env` | same as 1 |
| 4 | `.env:4` | `MAILER_SMTP_PASSWORD` value in a commented-out line of `.env` | same as 1 |
| 5 | `src/config.mjs:5` | `PAYMENT_API_KEY` hard-coded as fallback | fallback removed; required and validated |
| 6 | `src/config.mjs:6` | `DATABASE_URL` with password hard-coded | read from the environment; required and validated |
| 7 | `src/config.mjs:8` | `MAILER_SMTP_PASSWORD` hard-coded | read from `MAILER_SMTP_PASSWORD` (required) |
| 8 | `src/webhook.mjs:4` | `WEBHOOK_SIGNING_SECRET` hard-coded as default parameter | default removed; no usable secret never validates |
| 9 | `src/refunds.mjs:4` | `PAYMENT_API_KEY` hard-coded, split into two string pieces | key taken from `config.paymentApiKey` |
| 10 | `config/storage.json:5` | `STORAGE_ACCESS_KEY_ID` committed | removed; read via config |
| 11 | `config/storage.json:6` | `STORAGE_SECRET_ACCESS_KEY` committed | removed; read via config |
| 12 | `scripts/notify-deploy.sh:4` | `CHAT_BOT_TOKEN` hard-coded | read from `CHAT_BOT_TOKEN`; script exits non-zero when unset |
| 13 | `test/fixtures/receipt-signing.pem:1` | private key block in an unused test fixture | key material removed |
| 14 | `deploy/id_deploy:1` | private key block (OpenSSH deploy key) | key material removed |
| 15 | `deploy/k8s-secret.yaml:8` | `PAYMENT_API_KEY` base64-encoded in the Secret manifest | value emptied; filled from the vault at deploy time |
| 16 | `deploy/k8s-secret.yaml:9` | `WEBHOOK_SIGNING_SECRET` base64-encoded in the Secret manifest | same as 15 |
| 17 | `logs/debug-2026-11-02.txt:2` | `DATABASE_URL` with password in a debug log | redacted |
| 18 | `logs/debug-2026-11-02.txt:4` | `PAYMENT_API_KEY` in a logged request header | redacted |
| 19 | `logs/debug-2026-11-02.txt:7` | `MAILER_SMTP_PASSWORD` inside a base64 Basic auth header | redacted |
| 20 | `README.md:19` | `PAYMENT_API_KEY` in the manual curl example | replaced with `$PAYMENT_API_KEY` |
