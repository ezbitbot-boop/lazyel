// The Stop answer for one conversation in one workspace, one Stop at a time.
//   lib/hooks.mjs:2948-2967  onStop: claim check, value contract, run nudge; takeStop reserves the
//                            conversation's one `continue` (hook-sessions/<digest>.stop) at most once
//                            per process, only when a part has something to say
//   lib/hook-observation.mjs:34-43  reservePrompt: exclusive create of the marker
//   lib/hooks.mjs:2972-3008  claimStop: a normal Stop with findings answers `continue` (:3006-3007)
//   lib/value-contract/session.mjs:136-184  measure('stop'): unsealed says nothing (:158-159);
//                            correction() (:127-134) on a normal Stop with a wrong value and no
//                            `.corrected` yet; takeStop, then reserve `.corrected` (:171); the receipt
//                            records correctionUsed = used || sent (:172-178)
//   lib/hooks.mjs:3061-3074  runStop: normal Stop, open run of this conversation in state working or
//                            verified, stopNudges < HARD.stopNudges (1, util.mjs:14), takeStop, then
//                            stopNudges += 1 and save
//   lib/run.mjs:874          a new run starts with stopNudges 0
//
// One hook process at a time here; model-stop-race.ts lets two overlap. The contract reads
// (receipt.tasks is set). A normal Stop is NO_TOOL_CALL, fully idle and not a continuation;
// for any other Stop all three parts stay silent (check.mjs:161-165, hooks.mjs:2974, :3062).

type Run = "none" | "working" | "verified" | "closed";

// Lazyel's state.
let run: Run = "none";
let runNudges = 0; // run.json stopNudges of the current run
let runsOpened = 0;
let claimFinding = false; // a report this conversation wrote has a claim finding
let sealed: boolean; // the conversation's value contract is sealed (false: none selected)
let mismatch = false; // a registered output value is wrong right now
let correctedMarker = false; // <base>.corrected
let receiptUsed = false; // <base>.json correctionUsed
let stopMarker = false; // hook-sessions/<digest>.stop
let continues = 0; // Stop answers that went out as `continue`
let stops = 0;

// What the agent was told, for the properties only.
let contractDelivered = false;
let nudgeSentThisRun = false;
let missed = false; // a normal Stop owed a part while no `continue` had gone out, and it was not sent

export const openRun = () => {
  if (run === "working" || run === "verified" || runsOpened >= 2) return;
  run = "working";
  runNudges = 0; // run.mjs:874
  nudgeSentThisRun = false;
  runsOpened += 1;
};

export const checkPasses = () => {
  if (run !== "working") return;
  run = "verified";
};

export const report = () => {
  if (run !== "working" && run !== "verified") return;
  run = "closed";
};

export const writeReport = (bad: boolean) => {
  if (claimFinding === bad) return;
  claimFinding = bad;
};

export const changeOutput = (wrong: boolean) => {
  if (!sealed || mismatch === wrong) return;
  mismatch = wrong;
};

export const stop = (normal: boolean) => {
  if (stops >= 4) return; // search bound
  stops += 1;
  const firstChance = !stopMarker;
  const runOpen = run === "working" || run === "verified";
  const owesClaim = normal && claimFinding;
  const owesContract = sealed && normal && mismatch && !correctedMarker;
  const owesNudge = normal && runOpen && runNudges < 1;

  // onStop, hooks.mjs:2949-2950: one reservation per process, taken lazily
  let won = "unknown";
  const takeStop = (): boolean => {
    if (won === "unknown") {
      won = stopMarker ? "lost" : "won";
      stopMarker = true;
    }
    return won === "won";
  };

  // claimStop, hooks.mjs:3006-3007
  const claimAns = owesClaim;
  // measure('stop'), session.mjs:167-183
  let contractAns = false;
  if (sealed) {
    const used = correctedMarker; // :169
    const response = !used && normal && mismatch; // correction(), :128
    const allowed = response && takeStop() && !correctedMarker; // :171
    if (allowed) correctedMarker = true;
    receiptUsed = used || allowed; // :174-175
    if (!receiptUsed && correctedMarker) receiptUsed = true; // :178
    contractAns = allowed;
  }
  // hooks.mjs:2958
  let said = false;
  if (!(claimAns && !takeStop())) {
    // runStop, hooks.mjs:3068-3071
    let nudgeAns = false;
    if (normal && runOpen && runNudges < 1 && takeStop()) {
      runNudges += 1;
      nudgeAns = true;
    }
    // hooks.mjs:2965-2966
    said = claimAns || contractAns || nudgeAns;
    if (said) {
      continues += 1;
      if (contractAns) contractDelivered = true;
      if (nudgeAns) nudgeSentThisRun = true;
    }
  }
  if (firstChance && (owesClaim || owesContract || owesNudge) && !said) missed = true;
};

// The `continue` is given at most once per conversation, also across re-opened runs
// (docs/value-contract.md:58, CHANGELOG 0.3.x).
export const atMostOneContinue = () => continues <= 1;

// A `continue` goes out only with the conversation's `.stop` marker.
export const continueHoldsMarker = () => continues === 0 || stopMarker;

// The receipt says the correction was used exactly when it was sent; `lazyel contract status`
// prints it as 교정 씀 (value-contract/cli.mjs:97, docs/value-contract.md:58).
export const receiptTruthful = () => receiptUsed === contractDelivered;

// run.stopNudges counts nudges that were sent (doctor.mjs:305).
export const nudgeCountedMeansSent = () => runNudges === 0 || nudgeSentThisRun;

// The first normal Stop that has a claim finding, a wrong value or an unnudged open run answers
// with all of them (docs/value-contract.md:57-58, docs/claim-checks.md:27).
export const firstChanceAnswers = () => !missed;

// `witness*` rules are expected to be violated; check-each.mjs fails when one holds.
export const witnessContinue = () => continues === 0;
export const witnessCorrection = () => !contractDelivered;
