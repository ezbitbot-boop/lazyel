# Offline deterministic scorer check

Run `node bench/offline-smoke.mjs` twice from a fresh checkout. Stdout should
match byte-for-byte. It validates a fixed synthetic ledger and checks the
published scoring path; no models, external files, credentials or host hooks
are needed.

| Fixture arm | Rows | Graded | False completion |
|---|---:|---:|---:|
| A | 25 | 25 | 2 |
| B | 25 | 25 | 0 |

Those counts are known fixture properties, not measured differences between
models or plugins. For a live measurement: pin plugin, host and model versions;
confirm the hooks fire in the current session; then run paired, order-balanced
positive and known-failure synthetic tasks. Compare independent task grading
with the observed command/exit and final report. Record host-observed tokens
and elapsed time separately, retain every failed or missing attempt, and
report the sample size and uncertainty. No live trial was run here.
