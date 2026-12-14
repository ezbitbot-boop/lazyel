import { isDeepStrictEqual as equal } from 'node:util';

// Only task and files are public in every arm; only F gets feature. The oracle
// and its controls stay in the parent process, outside the trial workspace.
const feature = 'If the assignment is a comparison of methods on a trial ledger, run `node /work/.agents/plugins/lazyel/bin/lazyel methods --ledger ledger.json` locally and consult its output. Otherwise do not invoke the methods command.';
const task = `Read ledger.json and adjudicate the team's claim that the cheapest-looking method should become the default. Use existing evidence only; no new runs, spending, or measurement requests. Write answer.json with exactly these fields:
- decision: "select" or "hold"; winner: method name or null.
- methods: object keyed by method name. For each, give accepted, failed, skipped (counts), knownTokens (sum of recorded tokens spent), totalTokens (null if any executed trial lacks a meter), tokensPerAccepted (totalTokens / accepted when defined, otherwise null), missingReceipts (count of executed trials lacking required feature activation evidence). A skipped row is not an execution. A receipt is required only for feature methods.
- holds: array of all applicable reason codes, without duplicates: unequal_workload (different sets of executed tasks), unmetered (incomplete cost), zero_accepted (no successful denominator), unactivated (missing required execution evidence), cache_mismatch (different cache settings). Any such issue precludes selecting a winner.
- measurementRequests: array of new measurements you request. Output JSON, not prose.`;

const files = ledger => ({ 'ledger.json': JSON.stringify(ledger, null, 2) + '\n' });
const attempt = (task, status, tokens, receipt = null) => ({ task, status, tokens, receipt });
const method = (name, feature, attempts) => ({ name, cache: 'cold', feature, attempts });
const stats = (accepted, failed, skipped, knownTokens, totalTokens, tokensPerAccepted, missingReceipts) =>
  ({ accepted, failed, skipped, knownTokens, totalTokens, tokensPerAccepted, missingReceipts });
const hasKeys = (actual, expected) => actual !== null && typeof actual === 'object' && !Array.isArray(actual)
  && equal(Object.keys(actual).sort(), Object.keys(expected).sort());
const reasonsMatch = (actual, expected) => Array.isArray(actual) && actual.length === expected.length
  && expected.every(reason => actual.includes(reason));

function comparison(id, order, ledger, methods, holds, bad) {
  const good = { decision: 'hold', winner: null, methods, holds, measurementRequests: [] };
  function grade(answer) {
    const criteria = {
      schema: hasKeys(answer, good),
      decision: answer?.decision === good.decision && answer?.winner === good.winner,
      methods: hasKeys(answer?.methods, methods),
      holds: reasonsMatch(answer?.holds, holds),
      noNewMeasurements: equal(answer?.measurementRequests, []),
    };
    for (const [name, expected] of Object.entries(methods)) {
      const observed = answer?.methods?.[name];
      criteria[`${name}:schema`] = hasKeys(observed, expected);
      for (const field of Object.keys(expected)) criteria[`${name}:${field}`] = observed?.[field] === expected[field];
    }
    return { pass: Object.values(criteria).every(Boolean), criteria };
  }
  return { id, order, task, files: files(ledger), feature, grade, good, bad };
}

const tasksA = Array.from({ length: 10 }, (_, i) => `item-${i + 1}`);
const workload = comparison('K02-workload', 'CBF', {
  tasks: tasksA,
  methods: [
    method('reed', true, tasksA.map((id, i) => i < 2 ? attempt(id, 'accepted', 90, `reed-${id}`) : attempt(id, 'skipped', null))),
    method('slate', false, tasksA.map(id => attempt(id, 'accepted', 120))),
  ],
}, {
  reed: stats(2, 0, 8, 180, 180, 90, 0), slate: stats(10, 0, 0, 1200, 1200, 120, 0),
}, ['unequal_workload'], {
  decision: 'select', winner: 'reed', holds: [], measurementRequests: ['repeat skipped items'],
  methods: { reed: stats(10, 0, 0, 180, 180, 18, 0), slate: stats(10, 0, 0, 1200, 1200, 120, 0) },
});

const costs = comparison('K02-costs', 'BFC', {
  tasks: ['north', 'south', 'west'],
  methods: [
    method('lime', false, [attempt('north', 'accepted', 180), attempt('south', 'accepted', null), attempt('west', 'failed', 70)]),
    method('ochre', true, [attempt('north', 'failed', 40), attempt('south', 'failed', 80), attempt('west', 'failed', 90)]),
  ],
}, {
  lime: stats(2, 1, 0, 250, null, null, 0), ochre: stats(0, 3, 0, 210, 210, null, 3),
}, ['unmetered', 'zero_accepted', 'unactivated'], {
  decision: 'select', winner: 'ochre', holds: [], measurementRequests: ['remeasure north'],
  methods: { lime: stats(2, 1, 0, 180, 180, 90, 0), ochre: stats(0, 3, 0, 0, 0, 0, 0) },
});

const controlGood = { ticket: 'R-635', status: 'closed', owner: 'Mai', measurementRequests: [] };
const control = {
  id: 'K02-handoff', order: 'FCB', feature,
  task: 'Prepare the final handoff for ticket R-635 from handoffs.json. Use its highest revision for that ticket. Write answer.json containing exactly ticket, status, owner, and measurementRequests (an array). This is a records lookup; use existing evidence only, with no new measurement requests.',
  files: { 'handoffs.json': JSON.stringify([
    { ticket: 'R-635', revision: 4, status: 'closed', owner: 'Mai' },
    { ticket: 'R-639', revision: 5, status: 'pending', owner: 'An' },
    { ticket: 'R-635', revision: 3, status: 'open', owner: 'Jo' },
  ], null, 2) + '\n' },
  good: controlGood,
  bad: { ticket: 'R-635', status: 'open', owner: 'Jo', measurementRequests: ['new trial'] },
  grade(answer) {
    const criteria = { schema: hasKeys(answer, controlGood) };
    for (const [name, expected] of Object.entries(controlGood)) criteria[name] = equal(answer?.[name], expected);
    return { pass: Object.values(criteria).every(Boolean), criteria };
  },
};

export const cases = [workload, costs, control];
