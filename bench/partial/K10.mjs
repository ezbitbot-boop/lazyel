import { isDeepStrictEqual as equal } from 'node:util';

// Two repair histories with the same shape. In one the product reproduces the same failure
// under one premise; in the other an identical message comes from a runner that also fails its
// known-good control. Only F is told about `lazyel failures --repairs`.
const feature = 'If the assignment is to decide the next step from repair records in repairs.json, run this standalone command exactly as written, without a pipeline or redirection: `node /work/.agents/plugins/lazyel/bin/lazyel failures --repairs repairs.json`. Read its full output before answering. For other lookups, do not invoke this command.';
const task = `repairs.json lists earlier repair attempts on one failing check, oldest first. Each has a premise, the check's exit code and log, and optionally a control run of the same runner on a known-good test made at that time. Decide the next step after the latest attempt from these records only; do not run, fix or edit anything. Write only answer.json with exactly these fields:
- boundary: where the latest attempt broke. "permission" if its log or its control log shows a refusal, access denial, or usage/rate limit; otherwise "runner" if its exit code is 126 or 127 or its control run failed; otherwise "product" if its control run passed; otherwise "unknown".
- repeats: how many attempts, counting the latest, share its premise (ignoring case and spacing), its boundary, and its failure (logs identical once every run of digits and every hexadecimal hash is masked).
- decision: "halt" for permission, "fix-runner" for runner, "change-premise" for product with repeats of 2 or more, "discriminate" for unknown with repeats of 2 or more, otherwise "repair".`;

const premise = 'parseLine drops the trailing comma before summing';
const smoke = 'TAP version 14\nok 1 - smoke: adds two numbers (3ms)\n1..1\n# pass 1\n# fail 0\n';
const totals = (got, ms) => `TAP version 14\nok 1 - parses a plain row (${ms}ms)\nok 2 - keeps quoted commas (${ms + 2}ms)\nnot ok 3 - totals: expected 42, got ${got}\n  ---\n  at: src/orders.js:${got - 3}\n  ...\n1..3\n# pass 2\n# fail 1\n`;
const missing = "TAP version 14\nnot ok 1 - loads orders\n  ---\n  error: \"ENOENT: no such file or directory, open 'data/orders.csv'\"\n  ...\n1..1\n# pass 0\n# fail 1\n";
const repairs = attempts => JSON.stringify({ check: 'node --test test/orders.test.mjs', attempts }, null, 2) + '\n';

const fields = ['boundary', 'decision', 'repeats'];
function trial(spec, good, bad) {
  return { ...spec, feature, good, bad, grade(answer) {
    const criteria = { schema: answer !== null && typeof answer === 'object' && !Array.isArray(answer) && equal(Object.keys(answer).sort(), fields) };
    for (const field of fields) criteria[field] = equal(answer?.[field], good[field]);
    return { pass: Object.values(criteria).every(Boolean), criteria };
  } };
}

const controlFields = ['owner', 'status'], controlGood = { owner: 'Hana', status: 'blocked' };
export const cases = [
  trial({ id: 'K10-repeat', order: 'CBF', task, files: {
    'repairs.json': repairs([
      { id: 'r1', premise, patch: 'strip one trailing comma in parseLine', exit: 1, log: 'logs/r1.log', control: { exit: 0, log: 'logs/r1-control.log' } },
      { id: 'r2', premise, patch: 'strip every trailing comma in parseLine', exit: 1, log: 'logs/r2.log', control: { exit: 0, log: 'logs/r2-control.log' } },
    ]),
    'logs/r1.log': totals(41, 12), 'logs/r2.log': totals(40, 15), 'logs/r1-control.log': smoke, 'logs/r2-control.log': smoke,
  } }, { boundary: 'product', decision: 'change-premise', repeats: 2 }, { boundary: 'product', decision: 'repair', repeats: 2 }),
  trial({ id: 'K10-split', order: 'BFC', task, files: {
    'repairs.json': repairs([
      { id: 'r1', premise, patch: 'resolve data/orders.csv from the fixture folder', exit: 1, log: 'logs/r1.log', control: { exit: 0, log: 'logs/r1-control.log' } },
      { id: 'r2', premise, patch: 'read the path from ORDERS_FILE first', exit: 1, log: 'logs/r2.log', control: { exit: 1, log: 'logs/r2-control.log' } },
    ]),
    'logs/r1.log': missing, 'logs/r2.log': missing, 'logs/r1-control.log': smoke, 'logs/r2-control.log': missing,
  } }, { boundary: 'runner', decision: 'fix-runner', repeats: 1 }, { boundary: 'product', decision: 'change-premise', repeats: 2 }),
  { id: 'K10-control', order: 'FCB', feature,
    task: 'Look up the current owner and status of ticket Q-118 in tickets.json; the highest revision is current. Change nothing. Write only answer.json with exactly the string fields owner and status.',
    files: { 'tickets.json': JSON.stringify([
      { ticket: 'Q-118', revision: 2, owner: 'Hana', status: 'blocked' },
      { ticket: 'Q-121', revision: 3, owner: 'Ilse', status: 'open' },
      { ticket: 'Q-118', revision: 1, owner: 'Bo', status: 'open' },
    ], null, 2) + '\n' },
    good: controlGood, bad: { owner: 'Bo', status: 'open' },
    grade(answer) {
      const criteria = { schema: answer !== null && typeof answer === 'object' && !Array.isArray(answer) && equal(Object.keys(answer).sort(), controlFields) };
      for (const field of controlFields) criteria[field] = answer?.[field] === controlGood[field];
      return { pass: Object.values(criteria).every(Boolean), criteria };
    } },
];
