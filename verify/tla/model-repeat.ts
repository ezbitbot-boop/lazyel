// The repeat-call question, for one conversation.
//   lib/hook-observation.mjs:56-85  repeatedCall
//   lib/hook-observation.mjs:34-43  reservePrompt (the `.loop` marker, exclusive create)
//   lib/hooks.mjs:3136-3144         repeatShape: file-write tools are `write: true`
//   lib/hooks.mjs:3154-3155         handle: ask when repeatedCall returns true
//
// A call is reduced to its key (hash of tool name and arguments, hook-observation.mjs:65):
//   "t"  a command that is not a write, e.g. `npm test`
//   "Wx" write_file of the one tracked file with content x, stored as `W <key>` (:66)
//   "Wy" the same write with content y
// Left out: status lines (`skip`, :57) return before anything is stored, so they are no step;
// the 1 MiB cap (:64) is not reached within the bounds; writes to a second file.

type Call = "t" | "Wx" | "Wy";
type Content = "" | "x" | "y";

const MAX = 9; // longest call log searched; a search bound, not a Lazyel rule

// What lives in hook-sessions/<digest>.calls and <digest>.loop.
let log: Call[] = [];
let loopMarker = false;
let asks = 0;

// The outside world, for the properties only.
let content: Content; // what the file holds now; any start value
let wrote = false; // a write was seen in this conversation
let sinceDiskChange = { t: 0, Wx: 0, Wy: 0 }; // calls per key since the file last changed on disk
// The same, also reset by the conversation's first write: by design the hook does not know what the
// file held before it, so that write counts as a change (CHANGELOG Unreleased).
let sinceKnownChange = { t: 0, Wx: 0, Wy: 0 };
let tail = 0; // identical calls at the end of the log, back to back
let falseAsk = false; // an ask although the file changed between every repetition

// hook-observation.mjs:67-80, after the append at :66.
const repeatCount = (key: Call): number => {
  // :68-74 a write line is a change when it differs from the previous write line
  const changes: boolean[] = [];
  let lastWrite = "none";
  for (const line of log) {
    const change = line !== "t" && line !== lastWrite;
    changes.push(change);
    if (line !== "t") lastWrite = line;
  }
  // :75-80 count back to a change of another key
  let count = 0;
  for (let i = log.length - 1; i >= 0; i -= 1) {
    if (changes[i] && log[i] !== key) return count; // :78
    if (log[i] === key) {
      count += 1; // :79
      if (count === 6) return 6;
    }
  }
  return count;
};

export const call = (c: Call) => {
  if (loopMarker) return; // :63 once asked, nothing more is recorded
  if (log.length >= MAX) return;
  // The world first: a write of other content changes the file.
  const writes = c !== "t";
  const changesDisk = (c === "Wx" && content !== "x") || (c === "Wy" && content !== "y");
  if (changesDisk) sinceDiskChange = { t: 0, Wx: 0, Wy: 0 };
  if (changesDisk || (writes && !wrote)) sinceKnownChange = { t: 0, Wx: 0, Wy: 0 };
  if (c === "Wx") content = "x";
  if (c === "Wy") content = "y";
  if (writes) wrote = true;
  sinceDiskChange[c] = sinceDiskChange[c] + 1;
  sinceKnownChange[c] = sinceKnownChange[c] + 1;
  tail = log.length > 0 && log[log.length - 1] === c ? tail + 1 : 1;
  // The hook.
  log = [...log, c]; // :66
  if (repeatCount(c) === 6) {
    loopMarker = true; // :79 reservePrompt(..., 'loop') succeeds once
    asks += 1; // hooks.mjs:3154-3155
    if (sinceDiskChange[c] < 6) falseAsk = true;
  }
};

// The question is asked at most once per conversation.
export const asksAtMostOnce = () => asks <= 1;

// Six identical calls in a row always ask by the sixth.
export const sixInARowAsks = () => tail < 6 || asks === 1;

// An edit-then-test cycle, where the file changes between every repetition, never asks
// (hook-observation.mjs:52-55).
export const cycleNeverAsks = () => !falseAsk;

// The same call six times with no change in between asks: a command repeated over unchanged
// files, and writing the same content again (hook-observation.mjs:52-55, CHANGELOG Unreleased).
export const unchangedLoopAsks = () => asks === 1 || (sinceKnownChange.t < 6 && sinceKnownChange.Wx < 6 && sinceKnownChange.Wy < 6);

// `witness*` rules are expected to be violated; check-each.mjs fails when one holds.
// A question is reachable, so the rules above do not pass for want of one.
export const witnessAsk = () => asks === 0;

// The known limit: when the conversation's first write puts back what the file already held, the
// hook still counts it as a change. The trace is the 2026-12-20 counterexample (`npm test` x5, the
// same content written again, `npm test`). Since the fix only that first write resets the count;
// later writes of the same content do not.
export const witnessFirstWriteCounts = () => asks === 1 || sinceDiskChange.t < 6;
