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

## Repeatability receipt

Run `node bench/offline-reproduce.mjs` from a fresh checkout. It runs the
published scoring path in two separate Node processes, fails if stdout differs,
and reports the SHA-256 of the matching stdout. No clock, model, OS snapshot or
credential is read by the scoring fixture.

| Evidence | Frozen fixture | Verified result |
|---|---|---|
| Two executions | same input rows and scorer | byte-identical stdout |
| Arm A | 25 rows, including 2 false-completion labels | 25 graded, 2 false completion |
| Arm B | 25 rows, no false-completion labels | 25 graded, 0 false completion |

Observed stdout digest in the Linux VM:
`011d2d01df711332964834b81cfb8665b9d8caf545645cf421616177f519791c`.
The fixture does not estimate live effect size or price.

## Live study protocol (not executed)

1. Pre-register the task set, explicit positive and known-failing controls,
   acceptance thresholds (including no increase in false completion), and
   number of pairs. Pin both trees, host version, model/version and effort.
2. Execute the paired synthetic tasks in fresh sessions, counterbalance A/B,
   and hold the hardware, task, accounting and median reporting fixed.
   Capture host-owned tool decisions, check exits, input (including cache),
   output tokens and wall seconds. Verify hooks on each run; keep missing
   telemetry separate rather than dropping the attempt.
3. Grade task correctness independently of the plugin's report. Publish pair
   counts, paired deltas with uncertainty, false completions and failures,
   and skips; publish no claim about unit price unless independently confirmed.
