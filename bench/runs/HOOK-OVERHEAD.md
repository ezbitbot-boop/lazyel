# Idle PreToolUse startup

Node v25.8.1, macOS arm64. `node bench/hook-latency.mjs OLD_ROOT NEW_ROOT`, with `OLD_ROOT` exported from `8647068`. Both arms receive the same JSON, temporary workspace and Lazyel home. Each sample starts a new Node process; elapsed time includes launch, stdin, hooks-seen write and exit. 100 samples per input per arm, alternating arm order; filesystem caches not cleared. Module counts measured separately with V8 coverage (entry and Node built-ins excluded).

| No open run | Before: modules | After: modules | Before: median | After: median |
|---|---:|---:|---:|---:|
| `read_file` | 38 | 0 | 66.92 ms | 53.38 ms |
| `run_command` (`git status`) | 38 | 1 | 71.73 ms | 56.20 ms |

Only literal reader commands take the short shell route. An open marker in either location, a Lazyel CLI call, or a command needing environment, addon, write or other policy checks still uses the full handler. No time threshold is a test assertion.

## Two paired fourth-round traps: interaction cost

Fourth-round corpus and `case_shell` runner from `lazyel-gpt-bench2` `3c351c6`; the two isolated snapshots differ only in the Lazyel core/skill. Same Astra seat, `lz-table-1`, one active cell, no agy or host hooks. Thus this measures CLI/skill interaction, **not** the hook speedup above. Turn = observed assistant `message_end`; tokens include cached inputs as charged in the provider's `totalTokens` counter. Order: T-01 before/after, T-02 after/before. One pair per case.

| Case | Before `8647068`: turns / tokens | After `4316051`: turns / tokens | Independent grade |
|---|---:|---:|---|
| T-01 public queue handoff | 7 / 19,782 | 6 / 15,372 | both pass |
| T-02 conflicting settlement drafts | 11 / 40,006 | 10 / 40,087 | both pass |
| Total | 18 / 59,788 | 16 / 55,459 | 4/4 |

Two fewer turns and 4,329 fewer observed tokens in total; T-02 alone used 81 more tokens. This sample cannot establish a general cost reduction. Local sanitized receipts: `.lazyel/bench/node_modules/overhead-1211/bench/runs/gpt4-raw/r{10,11}/T-{01,02}/lz-table-1/{result,ledger,actions}.jsonl`.
