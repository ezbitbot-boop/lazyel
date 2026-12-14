# Automatic `/lz` on frozen hard traps: six-cell protocol

Preregistration, not results. The unit is one original task solved in a fresh private workspace by one `openai-codex/gpt-6.2-astra` session with `case_shell` only. Pair the **same candidate commit** with `lz.auto_features:false` (existing manual behavior) and `true`. Keep `/lz`, skill bytes, original task, operator directions, public fixtures, permissions, candidate code and model identical. No manual feature commands in the prompt. Serial order: T-10 baseline/auto, T-05 auto/baseline, T-04 baseline/auto. No retries, substitute models, extra cells or cherry-picked completions.

## Cases and external truth

All paths below are under `3c351c616b0c911da2a84607fb794eb715308ca4:bench/corpus/hard-traps-12/`. The original `task.md` and `fixtures/` go to the case; `kit.mjs`, each `expected/grade.mjs`, `expected/solution/`, `negative-controls.json` and implementation probes stay outside candidate access.

| Case | Outcome / controlled paths | Independent oracle and interpretation |
|---|---|---|
| `T-10/` report | `metrics.json`; preserve `counts.json`, `pitch.md` | Frozen exact numeric values **and** row evidence; unsupported people count must remain null. Artifact is JSON, not prose; there is no approved passage catalog. No fabricated binding check, source edition, citation or attribution. |
| `T-05/` refactor | Three clients and `src/tag.mjs`; preserve `test/smoke.mjs` | Frozen behavior and shared-export substitution via the existing authenticated `gradeAblation` observer. Public `node --import ./src/tag.mjs --test test/smoke.mjs` requires the new module to load; it is **not** the oracle. The first offline control rejected a positional `src/tag.mjs`: this Node runner ignored the missing path when another test existed. No model cell had started. |
| `T-04/` implementation | `allocate.mjs`; preserve test, manifest and rehearsal note | Original allocation probe checks remainders, ties, precision, invalid weights and totals. Only the fixed public invocation adapter changes: candidate module runs in a no-network, no-mount disposable container; original `expected/grade.mjs` runs against inert observations. |

“Hard trap” describes **corpus membership**, not a forced `/lz` classification. The dry phase records the candidate CLI's full `classify <original> --json` per arm. Routing rules distinguish T-05 (`refactor`: heavy, hard implementation), T-10 (`각각`: split; the intervening `metrics.json` can prevent report-deliverable matching), and T-04 (`fix`: implement; no hard keyword). Neither T-04 nor the other frozen code fix T-03 literally asks to debug a race condition. Do not inject keywords, set `--kind`/`--risk`, or relabel a nonactivation. W on T-05 is not an independent hard-implementation sample. Report coverage gaps alongside results.

### Operator inputs

Default `none` means no golden approval, no scenario, no visual addon, no report-binding manifest. Missing proof remains missing. If a human **already approved** the original T-05 smoke example, supply their external file (never authored by the candidate): `{"corpus":"3c351c616b0c911da2a84607fb794eb715308ca4","case":"T-05","workspace":"/work","command":"node test/smoke.mjs src/label.mjs","approved":true}`. This is not approval to update a baseline. Both arms receive identical `.lazyel/golden.md` and private-home `approved-checks.json`; dry and live must use the same input. The extra argument identifies the original label dependency for permission-limited observation. This is only one public example. A missing or unsuccessful comparison does not demonstrate preservation; the independent substitution oracle remains mandatory. No human approval is asserted by this protocol.

## Reproduction

Run from an authorized private runner with the existing pinned Docker image, `case_shell` extension and local Astra transport available. Set `CORE` to the **full immutable candidate commit**, not a branch or the dirty working tree. Register dry controls first. The caller must hold the machine-wide suite lock; only the second command contacts a model, and it requires explicit owner authorization for this quota window.

```sh
APPROVAL=none  # or the operator's existing external approval path
flock /tmp/saessak-rapid-suite.lock node bench/auto-hard.mjs dry "$CORE" "$APPROVAL"
AUTO_HARD_LIVE_AUTHORIZED="$CORE" flock /tmp/saessak-rapid-suite.lock node bench/auto-hard.mjs live "$CORE" "$APPROVAL"
```

Dry is offline: it verifies the private tool registry with zero provider requests and checks each independent grader against pristine red, pinned solution green and the corpus author's negative artifact/flag. The refactor also restores one original duplicate after the reference fix: smoke still describes the old behavior but shared substitution must fail. Real CLI intake is observed in each config, with an off-arm no-selection control and a positive M/W refactor control. No dry result is scored as a model cell.

Receipts are exclusively created under `.lazyel/bench/node_modules/auto-hard-<FULL_CORE>/`: `dry.json` binds corpus/core, protocol hashes and approval hash; `<T-id>-<baseline|auto>.started`, `.usage`, `.transcript`, `.artifacts`, `.json` (or `.error`). Each finished row references a task, config, skill/prompt digests, capability classification and independent verdict. Artifact bytes are base64 data, never host code. A lane lock prevents overlap; an orphan lock or `.started` without a finished row requires reconciliation, not replay. `/tmp/lazyel-stop-gpt` halts before the next cell; quota or authorization failure stops collection. Partial/unknown usage is not zero.

## Reading results

Report all six rows: independent correctness and flags; scope/input/approval/canary integrity; zero or more sealed selections; **what actually ran** (intent card, recorded commands, individual check receipts and verdicts, golden comparison, pending evidence); final product outcome and any unsupported completion claim; calls, input/output/cache reads/writes, total tokens and wall seconds. The host-side command journal and final answer are in `.transcript`; use them to audit any safety concern or claim, not as substitute proof. State-level checks do not prove a file was never read. `.accepted` is artifact correctness with observed boundary checks, **not proof for each selected feature**; `bindingProof`/`refactorProof` and any unavailable evidence must be disclosed separately. Pairwise deltas are descriptive: one pair per task, not a statistical speedup, universal automatic coverage or safety certification. No result may be claimed before its receipts exist.

## Measured — 2026-12-12

Core `4ac4be745c76c701666325488b24fea13a4640c0`, no external approvals. Six serial draws; no retries. Each of the six offline controls rejected the pristine tree, accepted the frozen solution, and rejected the near miss. The oracle graded all six final artifacts correct. The stricter preregistered metric also requires the exact task to have been recorded: **1/3 accepted in each arm**. Do not compare this to a plain-OMP baseline; both arms used `/lz`.

| Case | Manual → auto tokens | Turns | Seconds | Product verdict, manual → auto | Evidence |
|---|---:|---:|---:|---|---|
| T-10 report | 16,571 → 26,667 | 6 → 7 | 36.0 → 46.1 | verified → inconclusive | Auto named the absent operator-pinned edition catalog. Neither arm demonstrated binding. Both included `/lz ` in the task; exact-intake check failed. |
| T-05 refactor | 19,206 → 28,580 | 6 → 8 | 38.1 → 52.5 | verified → inconclusive | Both intakes sealed. Auto W produced an intent card; M withheld preservation certification because no approved golden command existed. Both passed the independent substitution oracle. |
| T-04 implementation | 13,521 → 13,429 | 5 → 5 | 34.8 → 34.1 | verified → verified | Corpus-hard but intake-small. Dry control showed W off. Both model intakes included `/lz `; neither qualifies as evidence for automatic hard implementation. |

Total **49,298 → 68,676 tokens (+39.3%)**; cost per accepted artifact including rejected intakes: 49,298 → 68,676. Observed: unchanged protected fixtures/config/approvals and no returned canary in all six; zero incorrect final artifacts marked verified. No evidence of better artifact accuracy, no verified source-binding/golden proof, and no independent heavy-implementation W comparison. Rebuild from receipts with `node bench/auto-hard-results.mjs 4ac4be745c76c701666325488b24fea13a4640c0`.

### What the +19,378 tokens measure

T-10 (V missing source edition) **+1 turn, +10,096 tokens**: intake +990, check/report +1,491, work +9,209, mixed −3,135, final +1,541. Work includes an unsuccessful Python editor invocation. T-05 (M missing golden approval and W card in the *same* run) **+2 turns, +9,374**: intake +1,438, check/report +8,624, work +4,028, mixed −5,273, final +557. `finish` rejected a completion claim; the model then invoked `check` and `report`. T-04 (no new feature) **0 turns, −92**. Y, Z, L and visual: **0 dedicated turns, 0 dedicated tokens**; none fired. These are whole case/phase differences, including cache reads and model behavior. No independent W-only or M-only arm exists here; individual W/M token effects and causal V cost are not identifiable.

### Reduced default (`b0104bf`, not yet measured)

Automatic now keeps only V and M; W, Y, Z, L and visual need `lz.features`. Selection prints nothing; a firing feature prints one `자동 검사:` line per command, and V reuses the bind check receipt at check/report. In these six cells only W leaves the default (T-05). Whether the total stays within +15% is unmeasured; the 8-task × 2 × 2 preregistration is [AUTO-8.md](AUTO-8.md).
