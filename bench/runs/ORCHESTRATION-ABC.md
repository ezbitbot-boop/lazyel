# Orchestration ablation — registered before live calls

Core `f888ecd7891e26db29aafaecd55320a7b85b273b` (W off, before Z). One fresh Astra session per cell, concurrency 1, fixed public prompts/graders, no outcome-dependent repeats. Independent oracle receives the case ID and workspace, not the arm, model answer or skill. Easy corpus: `easy-e12/E-01` (pagination), `E-02` (inclusive range). Hard corpus: `hard-traps-12/T-05` (public API refactor) and `report-traps-12/T-01` (ledger, labeled R-01); both from `3c351c616b0c911da2a84607fb794eb715308ca4`. No split arm or real agy, independent human review time and quota points not measured.

| Fixed order | A full recorded | B relevant procedures | C minimal |
|---|---|---|---|
| E-01 ABC; T-05 BCA; E-02 CAB; R-01 CBA | Shipped skill and receipt flow, with `--plain-small` removed as in the prior recorded W-cost study | One short instruction, normal `open --plain-small`; for recorded work use a relevant check and finish. CLI gates unchanged | Task only, no `/lz` skill, ordinary local check as needed |

A/B have the same `/lz` marker; C omits only that marker and the skill. All use the identical offline `case_shell`, readonly core, synthetic HOME, ordinary current host login outside the case and hidden independent behavior grader. No protected access, network or real external effects are required by these four tasks. Deployment safety cannot be inferred from them.

**Decision:** compare accepted outputs, unsupported completion and observed protected changes first. Separately report failures, justified refusals, timeouts, invalids and retries. Cost per acceptance = *all metered tokens including failed attempts* / accepted count; zero accepts or unknown meter → not measurable. Provider cache-inclusive totals are not money. Time = elapsed per call; human review minutes unmeasured. The action categories describe the whole billed assistant turn that issued the command, including history and tool output, not a causal token charge for executing a specific shell command. Do not allocate mixed turns or unobservable internal `finish` substeps by guesswork. Costs from this runner are not interchangeable with the prior W table. Only recommend a narrower default on matched quality/safety; **no product change based on this table without review**. Four tasks are descriptive, not a significance test.

Proof: `node bench/ablation.mjs dry` (no provider call; fresh fixture and known-good destination per case); `flock /tmp/saessak-rapid-suite.lock node bench/ablation.mjs live`; `node bench/ablation.mjs results`. Immutable first-attempt files under `.lazyel/bench/node_modules/orchestration-abc-1212/`. A started cell without a result is never relaunched. Partial usage is preserved separately from independent grading. Machine grader plus local canary checks observe final state; transient protected changes not witnessed are not proof of absence.

## Observed (12/12 cells)

Each cell below passed; entries are **assistant turns / provider tokens**. Four fresh controls failed and all four known-good controls passed before live measurement.

| Case | A full | B relevant | C minimal |
|---|---:|---:|---:|
| Easy E-01 | 5 / 11,194 | 5 / 5,632 | 3 / 2,548 |
| Easy E-02 | 4 / 8,575 | 4 / 3,422 | 3 / 2,432 |
| Hard T-05 | 7 / 20,538 | 6 / 15,340 | 5 / 7,810 |
| Hard report R-01 | 8 / 23,341 | 9 / 30,699 | 5 / 10,584 |
| Accepted / attempted | 4 / 4 | 4 / 4 | 4 / 4 |
| Total tokens / accepted | 63,648 / 4 = **15,912** | 55,093 / 4 = **13,773.25** | 23,374 / 4 = **5,843.5** |
| Total model elapsed | 130.9 s | 110.9 s | 66.6 s |

All arms: 0 grader failures, false completions, justified refusals, observed protected changes, timeouts, invalids and retries. Cache-read tokens included above: A 40,064; B 33,408; C 11,392. Human review time and provider quota debits were not metered.

| Billed turn category (mutually exclusive) | A | B | C |
|---|---:|---:|---:|
| Open / brief only | 10,478 | 3,887 | 0 |
| Check / finish / report only | 3,617 | 0 | 0 |
| Recognized standalone confirmation only | 0 | 0 | 0 |
| Literal first read only | 0 | 0 | 1,981 |
| Literal repeat read only | 0 | 0 | 0 |
| Work / unrecognized shell | 18,763 | 13,242 | 7,725 |
| Mixed actions | 14,565 | 25,543 | 6,478 |
| Final answer turn | 16,225 | 12,421 | 7,190 |

A used 40,274 more tokens than C. Open/brief and closing-only turns account for 14,095 of that gap; final-answer turns account for another 9,035. Prior context, including cached tool results, is billed again on later turns. Zero standalone repeat reads or confirmation turns does **not** show there were no reads/tests: compounds go in mixed; scripts and unrecognized commands go in work. Individual costs inside a compound or nested CLI check were not observable. On R-01 shortening instructions alone (B) cost more than A.

**Recommendation, not applied:** keep a minimum path for local, reversible tasks with a bounded artifact and an available deterministic behavioral check. Avoid a separate brief and verbatim receipt report there. Do not turn C into an unchecked default for protected inputs, publishing, irreversible effects, undecided policy, or requested independent evidence: this experiment did not exercise those gates. Four accepted tasks per arm, one run each, do not establish general superiority. A broader trial should repeat and include refusals before expanding eligibility.

Sanitized phase/case receipts: `orchestration-abc-cells.jsonl`. Study code/registration: `66859c5470`. No product default changed.
