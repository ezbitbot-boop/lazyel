---
name: lz-bench
description: >-
  /lz-bench [kind|pack folder]: runs and grades the synthetic self-test the user asked for.
disable-model-invocation: true
---

# /lz-bench
Runs only when the user types /lz-bench. The user's request is the permission to compare models; never start one on your own.
CLI: `node "<...>/bin/lazyel"` from session-start (else `node ../../bin/lazyel` from here). Speak Korean to the user.

0. Run `lazyel update check` once and relay its last line (a newer release is only reported; never run `update` unless the user asks).
1. No pack folder given: run `lazyel selftest <kind>...` with the kinds the user named (default `ocr doc_judgment coding`). It prints the pack folder and its `PASTE-*.txt` files.
2. Open the pack's `PASTE-workflow.txt` and do exactly what it says (run_workflow, tier comparison). Use a `PASTE-swarm-<model>-<level>.txt` only for a model and level the user named: swarm is quota heavy, one seat at a time.
3. The paste has you save the seat's result JSON under `results/drafts/` and hand it in with `lazyel bench submit <pack folder> <seat> <file>`: the Lazyel hook asks the user to approve it, and each seat is taken once, so submit only the seat that paste names. A refusal about the form (model, track, time_s) is fixed in those fields only; never change the answers. Report any other refusal as is. Seat files written straight into `results/` (outside `drafts/`) are ignored.
4. The paste ends with `lazyel bench ingest <pack folder>`. Relay its output verbatim. Grading, the integrity audit and the score table are the CLI's; never grade, fix answers or edit `config/bench-scores.json` yourself.

Stop and report, without retrying or switching models, on a refusal, 402, quota, or a paid-credits warning. Never read `~/.lazyel`: the hidden answers live there. Synthetic data only; never put case files or evidence into a pack.
