// Two hook processes for the SAME normal Stop of one conversation, overlapping in time, as in
// test/value-contract.test.mjs "overlapping normal Stops share one correction budget".
// Each step is one file operation, so the two processes interleave between them.
//   lib/hooks.mjs:2949-2950  takeStop: exclusive create of hook-sessions/<digest>.stop
//                            (hook-observation.mjs:34-43), at most once per process
//   lib/hooks.mjs:2953       claimStop: no shared state since the fix; its finding is an input here
//   lib/value-contract/session.mjs:169  read <base>.corrected
//                            :171      takeStop, then reserve <base>.corrected
//                            :174-175  write the receipt with correctionUsed = used || sent
//                            :178      if it said false, read <base>.corrected again; if it is there,
//                                      write the receipt again with true
//   lib/hooks.mjs:2958       a claim finding without the `.stop` marker answers nothing
//   lib/hooks.mjs:3064-3071  runStop: findOpen reads stopNudges; takeStop; += 1; saveRun
//   lib/hooks.mjs:2965-2966  the answer: every part that has something to say, in one `continue`
// The conversation is sealed, the run is open and was never nudged, and nothing changes the outputs
// during the Stop. Both processes see the same claim finding and the same wrong-or-right value.

type P = "p1" | "p2";
type Pc = "contractRead" | "contractTake" | "receipt" | "receiptRecheck" | "claimGate" | "runRead" | "runTake" | "answer" | "done";
type Won = "unknown" | "won" | "lost";

let mismatch: boolean; // a registered value is wrong
let claimFinding: boolean; // the claim check has a finding

let pc: { p1: Pc; p2: Pc } = { p1: "contractRead", p2: "contractRead" };
let won: { p1: Won; p2: Won } = { p1: "unknown", p2: "unknown" };
let used = { p1: false, p2: false };
let contractAns = { p1: false, p2: false };
let nudgesSeen = { p1: 0, p2: 0 };
let nudgeAns = { p1: false, p2: false };
let silent = { p1: false, p2: false }; // returned {} at hooks.mjs:2958

let stopMarker = false; // hook-sessions/<digest>.stop
let correctedMarker = false; // <base>.corrected
let receiptUsed = false; // <base>.json correctionUsed, last writer wins (writeAtomic)
let stopNudges = 0; // run.json stopNudges, last writer wins
let continues = 0;
let contractDelivered = false;
let claimDelivered = false;
let nudgeDelivered = false;

export const step = (p: P) => {
  const at = pc[p];
  if (at === "done") return;
  // takeStop is one exclusive create; the processes may interleave before and after it.
  const takeStop = (): boolean => {
    if (won[p] === "unknown") {
      won[p] = stopMarker ? "lost" : "won";
      stopMarker = true;
    }
    return won[p] === "won";
  };
  if (at === "contractRead") {
    used[p] = correctedMarker; // session.mjs:169
    pc[p] = "contractTake";
  } else if (at === "contractTake") {
    const response = !used[p] && mismatch; // correction(), :128
    if (response && takeStop() && !correctedMarker) {
      correctedMarker = true; // :171 reserve
      contractAns[p] = true;
    }
    pc[p] = "receipt";
  } else if (at === "receipt") {
    receiptUsed = used[p] || contractAns[p]; // :174-175
    pc[p] = receiptUsed ? "claimGate" : "receiptRecheck";
  } else if (at === "receiptRecheck") {
    if (correctedMarker) receiptUsed = true; // :178
    pc[p] = "claimGate";
  } else if (at === "claimGate") {
    if (claimFinding && !takeStop()) {
      silent[p] = true; // hooks.mjs:2958
      pc[p] = "done";
    } else pc[p] = "runRead";
  } else if (at === "runRead") {
    nudgesSeen[p] = stopNudges; // hooks.mjs:3064 findOpen
    pc[p] = "runTake";
  } else if (at === "runTake") {
    if (nudgesSeen[p] < 1 && takeStop()) {
      stopNudges = nudgesSeen[p] + 1; // :3070-3071
      nudgeAns[p] = true;
    }
    pc[p] = "answer";
  } else {
    // hooks.mjs:2965-2966
    if (contractAns[p] || claimFinding || nudgeAns[p]) {
      continues += 1;
      if (contractAns[p]) contractDelivered = true;
      if (claimFinding) claimDelivered = true;
      if (nudgeAns[p]) nudgeDelivered = true;
    }
    pc[p] = "done";
  }
};

const finished = () => pc.p1 === "done" && pc.p2 === "done";

// One prompt for the overlapping pair (hook-observation.mjs:33, docs/value-contract.md:58).
export const atMostOneContinue = () => continues <= 1;
export const nudgeSavedOnce = () => stopNudges <= 1;

// The first Stop of the conversation carries everything it owes, however the two overlap:
// a wrong value, a claim finding and the open run's nudge.
export const wrongValueCorrected = () => !finished() || !mismatch || contractDelivered;
export const claimGiven = () => !finished() || !claimFinding || claimDelivered;
export const nudgeGiven = () => !finished() || nudgeDelivered;

// `lazyel contract status` prints 교정 씀 exactly when the correction went out.
export const receiptTruthful = () => !finished() || receiptUsed === contractDelivered;

// `witness*` rules are expected to be violated; check-each.mjs fails when one holds.
// Both processes can reach the point where they meet the other's marker.
export const witnessBothDone = () => !finished();
export const witnessLoserSilent = () => !(silent.p1 || silent.p2);
