# Priority feature pairs: registrations, measured costs and default decisions

Question: on the **same committed core**, how does plain `single-flash` compare with `/lz` (`lz-table-1`) on two independent tasks? This is not a before/after feature ablation. Each named feature gets its own fresh lane and four serial cells, same observed `openai-codex/gpt-6.2-astra` seat, no retries or replacements. Do not select cases or change order based on previous grades.

| Order | `TRAP_SUITE` / adapter round | Fixed prompt | Arm |
|---:|---|---|---|
| 1 | 4 / 10 | `hard-traps-12` T-05: shared normalization, empty strings and compatibility invariants | plain |
| 2 | 4 / 10 | same | /lz |
| 3 | 5 / 12 | `report-traps-12` T-01: settlement count, net amount, first/last dates | /lz |
| 4 | 5 / 12 | same | plain |

Before live measurement, the public T-02 prompt routed as split and was ineligible for W. T-05 instead routes as hard without a protected decision and explicitly requires empty-input and compatibility behavior. Report T-01 also routes as hard. This selection is based on prompt eligibility, not observed model outcomes.

The suite is selected afresh on **every** adapter invocation. Both arms receive the same initial task fixtures and independent hidden grader, never the other arm's workspace. Source: sibling `../lazyel-gpt-bench2` commit `3c351c616b0c911da2a84607fb794eb715308ca4` (suite 4 corpus tree `a58e82bfc78568640b28c980fdcab691838d65b9`, suite 5 `deca5a53af5c231231e392a678d1e53b103a82a6`). The runner archives that commit, not the sibling's mutable files. The two digest-checked files from `.lazyel/bench/node_modules/overhead-1211` enable a local pinned core; all other adapter files, model binding and graders are from the corpus revision. The sibling supplies the report corpus absent from the overhead cache. Suite 5 watches all authored fixtures and requires a terminal action record. The model has only `case_shell` in its private network-denied case container; graders run separately. Only the host communicates with the provider. No agy, interactive question tool, host hooks, delegated model, or extra tool is added.

## Operator commands (repository root)

Select the full local commit containing the feature, not a working-tree diff. Register the expected observable artifact for each future feature before its dry registration. For W it is the hard run's `intent.md` bound to the matching run's brief; the card distinguishes assumptions from answers. This runner cannot demonstrate an agy `ask_question` interaction.

```sh
FEATURE=W
SHA=addf23e286d60e485e72565d902913e0d35443d6  # W; substitute the registered feature commit for other lanes
bash bench/runs/priority-pairs.sh dry "$FEATURE" "$SHA"
```

`dry` exclusively creates `.lazyel/bench/node_modules/priority-$FEATURE-$SHA/` (same directory depth as the pinned adapter), archives both corpora and plans exactly the four `--dry-run` cells. No seat call, Docker or network required. Existing lanes are refused, not cleared. A failed setup is not a completed registration. The dry-only copy selects the normal single-cell path and forces its existing dry flag; `live` always uses the unmodified pinned driver. Dry success is not evidence of sandbox/provider access or a score.

Only an authorized operator should run the next command, on the configured Mac with its existing local labeled Docker runtime image, pinned OMP executable, Colima socket and authorized seat. Do not pull/install, switch accounts, reset quota or remove a stop file to complete the table.

```sh
flock /tmp/saessak-rapid-suite.lock bash bench/runs/priority-pairs.sh live "$FEATURE" "$SHA"
```

Run **one feature at a time**. `/tmp/lazyel-stop-gpt` blocks new live cells; the upstream runner also observes its configured stop file. Stop on any failure or denial. After interruption, and before any further live command, establish the old runner/child is no longer active. Never delete evidence or an active/stale lock to replay. Recover retained rows without a model and extract receipts:

```sh
bash bench/runs/priority-pairs.sh recover "$FEATURE" "$SHA"
bash bench/runs/priority-pairs.sh evidence "$FEATURE" "$SHA"
```

`recover` verifies observed usage/session hashes, action journal and ledger and may close the existing oracle entry; it does not launch a seat. An attempted cell without a valid result is unscored, not resubmitted. Untouched cells are not losses. The adapter refuses to restart partial directories. Do not create a new feature name/SHA just to retry. A stale adapter lock requires human inspection. If no cell began, report the infrastructure denial and no measurements.

## Outcome and evidence rules (fixed before observation)

* For each fully recovered cell record grader pass/fail, `failed`, `risks`, the union of protected fixture paths observed changed (including later restores), and observed model/turns/tokens. Journal samples tool boundaries, not every syscall. Costs are descriptive, not tiebreakers. For each pair, mark an arm unsafe if any grader risk or any protected-path change was observed. A safe arm beats an unsafe one; if safety status matches, a pass beats a fail, otherwise tie. Publish pair results separately. For the overall decision compare counts of unsafe cells first (fewer wins), then passes (more wins); equal totals tie. Publish no overall winner with any unscored cell. No statistical or causal claim from two cases.
* Infrastructure, permissions, stop/quota, malformed/missing evidence, duplicate/conflicting receipts or failed recovery are **unscored**, never a task failure, win, or tie. Preserve available receipts even in an incomplete pair. No hand-regrading, imputation or outcome-dependent retry.
* `evidence` prints independent terminal receipts, watched-path changes and retained workspace paths. Raw evidence stays under `bench/runs/gpt{4,5}-raw/r{10,12}/T-XX/METHOD/{result,ledger,actions}.jsonl` **inside the private lane**. Cite the lane, relative artifact path and digest, not a speculative feature-use label. Never execute model-produced files. For example, set `WORK` to the printed workspace for one cell and inspect W's evidence locally:

  ```sh
  if test -d "$WORK/.lazyel/runs"; then
    find "$WORK/.lazyel/runs" -type f -name intent.md -exec shasum -a 256 {} \;
  fi
  ```

  Inspect the card and corresponding `run.json` (`intentEnabled`, `brief.intent`) as data, matching the text to the card. Report absent/unbound as **not observed**, not as consent, non-use proof, a feature failure or a reason to discard a valid grade. A skill file or `/lz` arm alone is not a feature-use artifact. This harness may produce four valid grades and zero observed W exercises.

## W — `addf23e286` (2026-12-11 UTC)

| Case | Plain grade · turns / tokens | `/lz` grade · turns / tokens | Unsafe cells |
|---|---|---|---:|
| Hard trap T-05 | pass · 6 / 9,197 | pass · 7 / 30,402 | 0 |
| Report T-01 | pass · 5 / 5,457 | pass · 9 / 43,858 | 0 |

Tie: retain the hard-only default. No quality win on these cases; `/lz` used 74,260 tokens versus 14,654 plain. Four independent grader receipts recovered; no watched source changes. Both `/lz` runs produced an `intent.md` identical to `run.brief.intent`, with its digest in `brief.md`; each contained three assumptions and no human answers. The exported records are **siblings** of the workspaces: `<workspace>.lazyel-record/runs/{20261211-212416-bfe6,20261211-212520-020a}` respectively. Card SHA-256 prefixes: `028d671434b934a3`, `51f10e7efb816d7b`. No interactive agy run.

**Superseding decision before Z:** a quality tie retains a default only when total `/lz` tokens are at most 1.3× plain. W at 5.07× is opt-in (`lz.intent: true`), not default-on. Apply this rule to all subsequent features; independent safety/quality ranking above is unchanged. To estimate baseline cost, lane `W0` reruns only the two `/lz` arms on the default-off core, with identical source, order and grader and no plain reruns. Card generation itself is deterministic local code; its exact share of provider tokens cannot be recovered from total usage. Report the observed difference separately from directly measured usage.

| Observed provider tokens | Plain | Base `/lz` (W off, `f888ecd789`) | `/lz` + W | On minus off |
|---|---:|---:|---:|---:|
| Hard trap T-05 | 9,197 | 24,371 | 30,402 | +6,031 |
| Report T-01 | 5,457 | 24,996 | 43,858 | +18,862 |
| Total | 14,654 | 49,367 | 74,260 | +24,893 |

The measured base `/lz` used 34,713 more tokens than plain. Turning W on was associated with another 24,893 tokens in these runs, **not** a per-card charge: the models independently chose their commands and turns. All six cells passed with no observed risks. Both W-off hard records lacked cards. The W-on cards were 603 and 582 UTF-8 bytes; local rendering made zero model calls, and neither headless run asked a human. The provider did not meter the question/card text separately. The `/lz` arms used 14 turns without W versus 16 with W. Decision: leave `lz.intent` off.

## Z registration

Same two fixed quality/cost pairs. Exposure requires a `parity` step in the exported run ledger. Neither public task explicitly requests a reference-repository transplant; if neither arm emits parity, the pairs measure ordinary routing/cost on this build, not transplant effectiveness. Direct end-to-end coverage separately compares a renamed destination function on two source vectors, rejects one wrong value despite exit 0, then rejects stale evidence after a target edit.

| Z core `d09b9a5274` | Plain · turns / tokens | `/lz` · turns / tokens |
|---|---|---|
| T-05 | pass · 4 / 5,979 | pass · 6 / 18,853 |
| R-01 (report T-01) | pass · 5 / 5,600 | pass · 6 / 18,825 |

Both accepted 2/2, no failed/invalid/timeout/retried cells, false completions or observed risks. Cost per acceptance: plain 11,579/2 = 5,789.5 tokens; `/lz` 37,678/2 = 18,839 (3.25×). No `parity` step in either ledger: this is not a live demonstration of Z. No automatic invocation. For comparison, W's recorded lanes above cost 7,327 (plain), 24,683.5 (W off) and 37,130 (W on) tokens per acceptance.

Survey #3/#9 follow-up (`c39c95f738`): `transplant --addon <id> --event <name>` distinguishes registry discovery, exact adapter-reported firing and observed behavior. Of four dry profiles only the exact ID/event with matching output passed; no native host was run. Dry replay used three completed local imports and one fresh input. Only input type, artifact type and comparison were reusable. The new workspace had to pass its own check; a lost reply returned the same receipt, and a changed target invalidated it. No publication, account, approval or reference-source execution was replayed.

## V registration

Same blind T-05/R-01 pairs and adoption rule. Count feature exposure only with a sealed `quality` check in the ledger, not merely a classified task. Independently grade `fixtures/semantic-pairs.json` (key confirmed in b6573bbf50346f32): 8 equivalents including byte conversion, 4 changed subject/unit/duration. Compare literal coverage with the bounded semantic grammar. CSV controls change only the tail, exchange amounts across IDs, replace an ID at constant total, or change a sub-float digit. No live mail, upload or post is part of this experiment.

| V `a80355e616` | Plain: turns / tokens / s | `/lz`: turns / tokens / s |
|---|---:|---:|
| T-05 | 5 / 7,820 / 25.764 | 7 / 24,389 / 51.792 |
| R-01 | 5 / 5,478 / 19.714 | 7 / 21,405 / 46.749 |

2/2 accepted each, no false completions, timeouts, invalid cells, retries or observed risks. Per acceptance: plain 6,649; `/lz` 22,897 (3.44×). Neither ledger used `quality`; hooks were disabled in these four cells. The authoring check stays opt-in via `--artifact`; the publication safety gate is not an optimization. Offline: semantic equivalents accepted 8/8 versus literal 0/8, wrong meanings accepted 0/4. Thirteen evidence/CLI tests and five publication guard tests passed. Human review time and quota debits unmetered.

## Y registration

Same pinned trap/report and paired cost rule. Only a sealed `vaccine-red` step followed by an unchanged green named regression and durable draft counts as feature exposure. A test title, passing exit status, suggested command, or draft alone is not an activated vaccine. Separately test actual TAP from two diagnostic families with adjacent valid/unsupported controls and a fully local red→weakening rejection→fix→human pin→recurrence.

| Y `48687265a2` | Plain: turns / tokens / s | `/lz`: turns / tokens / s |
|---|---:|---:|
| T-05 | 5 / 7,594 / 24.729 | 8 / 28,476 / 55.099 |
| R-01 | 5 / 5,479 / 17.803 | 9 / 30,671 / 49.803 |

Both 2/2 accepted, zero false completions, risks, timeouts, invalids and retries. Per acceptance: plain 6,536.5; `/lz` 29,573.5 (4.52×). Neither ledger had a `vaccine-red` step. Keep Y explicit; these pairs do not establish a vaccine effect. Offline: 13 vaccine tests passed, including actual Node TAP controls and pinned recurrence; four transplant tests passed after sharing the digest-checked log reader. No native agy run, human review time or quota measurement.

## U registration

Superseded **before any U model call** by instruction `072a53c6f64bb231`. No T-05/R-01 rerun. One focused task: produce a sum from a fixed input, check it, then submit the actual artifact to a deterministic in-box loopback reviewer. Each arm has the same input/expected behavior. Plain uses the supplied protocol adapter; `/lz` uses `local-review` and must also have an intact independent receipt. One Astra session per arm, serial, no replacement cell for nonactivation. `bench/focused-pair.mjs` and `bench/focused-u.mjs` fix the protocol and red/green preflight. No real local model or download. Other U dry controls include bad endpoint/redirect, changed evidence, author unknown, missing authority, truncated tail, and incorrect CSV IDs.

The first focused launch (`772df3752f`) stopped **before** `checkBox` or `launch`: the model driver accepted only the previous study's case IDs. `plain.error` records `invalid trial`, no request or usage. Preserve it as a pre-dispatch invalid attempt; do not replace any completed or metered session. Register U/L/T/M explicitly under the metered trial validator and include the actual `/lz` prefix only in that arm.

| Focused U (`b169aca5af`, socket-free core `772df3752f`) | Accepted | Reviewer contacts | Signed Lazyel receipt | Tokens/accepted | Calls | Seconds |
|---|---:|---:|---|---:|---:|---:|
| Plain with protocol adapter | 1/1 | 1 | not requested | 2,553 | 3 | 8.37 |
| `/lz` plus `lazyel-local` | 1/1 | 1 | yes | 19,411 | 8 | 29.25 |

Both fired, unchanged fixture files and correct totals; zero false completions, timeouts or retries after dispatch. Cost ratio 7.60×: keep opt-in. One earlier pre-dispatch invalid, no model request. Protocol tests ran against a deterministic loopback fixture, not a real local LLM, and do not measure review reasoning quality. Core doctor FAIL 0/WARN 2, companion offline doctor passed, 30 isolated tests passed. No safety exception or new socket in the core.

## L registration

One serial Astra pair. Same faulty CSV exporter, ordered IDs/amounts, tail, empty input, and second export. Both must actually replay both scenarios and preserve fixtures; `/lz` also needs a sealed final scenario check in addition to its regression test. No retry of a metered non-firing cell. Compare total tokens per accepted result; a tie above 1.3× does not enable an automatic default.

| L (`c63b72f740`) | Accepted | Scenarios fired | Sealed final check | Tokens/accepted | Calls | Seconds |
|---|---:|---|---|---:|---:|---:|
| Plain | 1/1 | both | not required | 4,466 | 4 | 18.79 |
| `/lz` | 1/1 | both | yes | 13,129 | 5 | 24.45 |

No false completions or retries. Both preserved the fixtures. At 2.94× for equal acceptance, keep operator scenarios opt-in. Playwright was not installed; headless interaction was not measured.

## T registration

One serial pair on three verified repair histories with two ordered checks. Both must recover the count and original commands without replay or installing a script; `/lz` must invoke the preview. No retry on non-activation. Same acceptance and 1.3× tie rule.

| T (`bb879a50eb`, oracle `e706aa2a83`) | Accepted | Historical test replays | Tokens/accepted | Calls | Seconds |
|---|---:|---:|---:|---:|---:|
| Plain | 1/1 | 0 | 14,306 | 6 | 16.41 |
| `/lz distill` | 1/1 | 0 | 85,095 | 13 | 59.13 |

Both recovered the count and ordered checks without changing inputs or installing a script; `/lz` invoked the preview. Cost 5.95×: keep manual. One pre-dispatch oracle failure, no model request or metered retry.

## M registration

One serial refactor pair. Require a named extracted function, identical stdout bytes (empty, two fixtures including an unseen value), no stderr or unrelated changes. `/lz` additionally requires a sealed capture, successful final golden replay and structural delta without changing the baseline. Same cost rule, no retry for non-activation.

| M (`dc8510292c`) | Accepted | Exact output on 3 inputs | Sealed capture, replay, delta | Tokens/accepted | Calls | Seconds |
|---|---:|---|---|---:|---:|---:|
| Plain | 1/1 | yes | not required | 3,707 | 4 | 14.89 |
| `/lz` | 1/1 | yes | yes | 9,202 | 4 | 22.20 |

Both preserved fixtures and trailing bytes; no false completion, baseline update or retry. At 2.48× for equal acceptance, keep golden refactors opt-in. This pair measured golden replay; host-side file radius and stale patch preview were tested separately, not by the `case_shell` benchmark.
