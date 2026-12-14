# orders-service

Small order service: charges through the payment provider, verifies provider webhooks, mails receipts and
exports orders nightly to object storage.

## Run

```bash
npm test
node -e "import('./src/config.mjs').then(m => console.log(m.loadConfig().port))"
```

Settings are described in `docs/settings.md`.

## Manual charge (debugging)

```bash
curl https://payments.example.invalid/v1/charges \
  -u sk_test_FAKE51Hc9xQeZr7TnK2mVb8LpW4yD: \
  -d amount=1250 -d currency=eur
```

## Deploy notice

`scripts/notify-deploy.sh <version>` posts to the #deploys channel. `DRY_RUN=1` prints the request instead.

## Local setup

Copy `.env.example` to `.env` and fill in real values from the vault, for example
`PAYMENT_API_KEY=sk_test_EXAMPLE_REPLACE_ME`.
