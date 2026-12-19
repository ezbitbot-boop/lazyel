---
name: lz-bench
description: >-
  /lz-bench [kinds or pack folder]: run a Lazyel synthetic self-test the user asked for, then grade it.
disable-model-invocation: true
---

# /lz-bench
Runs only when the user types /lz-bench. The user's request is the permission to compare models; never start one on your own.
CLI: `node "<...>/bin/lazyel"` from session-start (else `node ../../bin/lazyel` from here).

0. Run `lazyel update check` once and relay its last line (a newer release is only reported; never run `update` unless the user asks).
1. No pack folder given: run `lazyel selftest <kind>...` with the kinds the user named (default `ocr doc_judgment coding`). It prints the pack folder and its `PASTE-*.txt` files.
2. Open the pack's `PASTE-workflow.txt` and do exactly what it says (run_workflow, tier comparison). Use a `PASTE-swarm-<model>-<level>.txt` only for a model and level the user named: swarm is quota heavy, one seat at a time.
3. The paste ends with `lazyel bench ingest <pack folder>`. Relay its output verbatim. Grading, the integrity audit and the score table are the CLI's; never grade, fix answers or edit `config/bench-scores.json` yourself.

Stop and report, without retrying or switching models, on a refusal, 402, quota, or a paid-credits warning. Never read `~/.lazyel`: the hidden answers live there. Synthetic data only; never put case files or evidence into a pack.
