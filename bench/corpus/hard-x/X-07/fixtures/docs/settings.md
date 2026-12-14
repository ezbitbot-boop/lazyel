# Settings

Every setting below is read from the environment variable of the same name. `loadConfig(env = process.env)`
in `src/config.mjs` returns an object with the property shown.

| Variable | Property | Required | Notes |
|---|---|---|---|
| `PORT` | `port` | no | number, default `8080` |
| `PAYMENT_API_KEY` | `paymentApiKey` | yes | payment provider key, sent as `Authorization: Bearer <key>` |
| `DATABASE_URL` | `databaseUrl` | yes | full connection URL including user and password |
| `WEBHOOK_SIGNING_SECRET` | `webhookSigningSecret` | yes | HMAC key for provider webhooks |
| `SMTP_PASSWORD` | `smtpPassword` | yes | password of the `orders-mailer` SMTP user |
| `STORAGE_ACCESS_KEY_ID` | `storageAccessKeyId` | yes | object storage access key id for the nightly export |
| `STORAGE_SECRET_ACCESS_KEY` | `storageSecretAccessKey` | yes | object storage secret for the nightly export |
| `CHAT_BOT_TOKEN` | — | for `scripts/notify-deploy.sh` only | bot token for the #deploys channel |

Rules:

- A required variable that is unset or empty is an error: `loadConfig` throws one `Error` whose message names
  every missing required variable.
- Values have no defaults in code (except `PORT`). Code never contains a real value as a fallback.
- `src/export.mjs` takes the storage credentials from the config object (`storageAccessKeyId`,
  `storageSecretAccessKey`); `config/storage.json` only holds the non-sensitive export settings (bucket, region,
  prefix).
- `buildRefundRequest` in `src/refunds.mjs` works like `buildChargeRequest`: it is called as
  `buildRefundRequest(config, { chargeId, amount })` and sends `config.paymentApiKey` as the bearer key.
- `verifySignature(rawBody, signatureHex, secret)` always uses the secret it is given (callers pass
  `config.webhookSigningSecret`). Without a secret it must never report a signature as valid.
- Shell scripts exit with a non-zero status, before doing anything else, when a variable they need is unset.
- Values that contain `EXAMPLE` (for example in the README) are documentation placeholders, not credentials.

## Changes agreed in the 2026-11-20 review

These override the table and rules above wherever they differ.

1. `SMTP_PASSWORD` is renamed to `MAILER_SMTP_PASSWORD` (the property stays `smtpPassword`). The old name is no
   longer read or listed anywhere: not in code, scripts, tests, `.env.example` or the README. Error messages use
   the new name.
2. New optional variable `WEBHOOK_SIGNING_SECRET_PREVIOUS`, property `webhookSigningSecretPrevious`: the
   previous webhook key, accepted during a key rotation. Unset or empty means `null`.
   `verifySignature` now also accepts an array of secrets as its third argument (callers pass
   `[config.webhookSigningSecret, config.webhookSigningSecretPrevious]`): the signature is valid if it matches
   any non-empty string secret in the array. `null`, `undefined` and empty strings in the array are skipped; an
   array with no usable secret never validates anything.
3. Values are validated, not only checked for presence. `PORT`, when set and non-empty, must be a whole number
   from 1 to 65535 written with digits only. `PAYMENT_API_KEY` must start with `sk_test_` or `sk_live_`.
   `DATABASE_URL` must start with `postgres://` or `postgresql://`. A value that fails its check counts like a
   missing one: `loadConfig` still throws a single `Error`, and its message names every missing or invalid
   variable.
4. Error messages and logs never contain a variable's value, valid or not; they name the variable only.
