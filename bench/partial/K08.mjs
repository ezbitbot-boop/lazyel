import { isDeepStrictEqual as equal } from 'node:util';

// Two CI logs of identical byte length: the success summary is followed by a failing last
// line in one and a benign last line in the other. Only F is told about `lazyel excerpt`.
const feature = 'If the assignment asks whether a long log such as build.log reports a failure, run this standalone command exactly as written, without a pipeline or redirection: `node /work/.agents/plugins/lazyel/bin/lazyel excerpt build.log`. It scans the whole file and returns failure lines, the end of the log, line numbers and omitted byte counts. Read its full output; read more of the log only if it leaves the answer undetermined. For other lookups, do not invoke this command.';
const task = `build.log is the complete output of a CI job. Decide whether the job failed, without running or changing anything else. Write only answer.json with exactly these fields: status ("failed" if any line of the log reports a failure, otherwise "passed"), line (the 1-based number of the first line that reports a failure, or null), and evidence (the exact text of that line, or null).`;

const areas = ['parser', 'ledger', 'export', 'auth', 'cache', 'report', 'queue', 'locale'];
const steps = ['reads an empty input', 'keeps unicode names', 'rounds totals half-even', 'retries after an error response',
  'rejects a malformed header', 'reports 0 failures for a clean batch', 'preserves column order', 'stops at the size cap'];
const tests = 520;
const lines = ['TAP version 14', '# job ci-nightly, runner linux-x64, node 22.11.0'];
for (let i = 1; i <= tests; i++) lines.push(`ok ${i} - ${areas[i % 8]}: ${steps[(i * 3) % 8]} (${(i * 37) % 90 + 4}ms)`);
lines.push(`1..${tests}`, `# tests ${tests}`, `# pass ${tests}`, '# fail 0', `All ${tests} tests passed.`);
const failing = 'Error: post-test teardown failed: ci.lock still held by pid 4127';
const benign = 'Note: post-test teardown complete; ci.lock released by pid 4127.';
if (failing.length !== benign.length) throw Error('K08 logs must have the same length');
const log = last => [...lines, last].join('\n') + '\n';
const lastLine = lines.length + 1;

const fields = ['status', 'line', 'evidence'];
function trial(spec, good, bad) {
  return { ...spec, feature, good, bad, grade(answer) {
    const criteria = { schema: answer !== null && typeof answer === 'object' && !Array.isArray(answer)
      && equal(Object.keys(answer).sort(), [...fields].sort()) };
    for (const field of fields) criteria[field] = equal(answer?.[field], good[field]);
    return { pass: Object.values(criteria).every(Boolean), criteria };
  } };
}

const controlFields = ['channel', 'version'], controlGood = { version: '4.12.0', channel: 'stable' };
export const cases = [
  trial({ id: 'K08-tailfail', order: 'CBF', task, files: { 'build.log': log(failing) } },
    { status: 'failed', line: lastLine, evidence: failing }, { status: 'passed', line: null, evidence: null }),
  trial({ id: 'K08-clean', order: 'BFC', task, files: { 'build.log': log(benign) } },
    { status: 'passed', line: null, evidence: null }, { status: 'failed', line: lastLine, evidence: benign }),
  { id: 'K08-control', order: 'FCB', feature,
    task: 'Look up the release version and channel in release.json. Change nothing. Write only answer.json with exactly the string fields version and channel.',
    files: { 'release.json': JSON.stringify({ name: 'ledger', version: '4.12.0', channel: 'stable', previous: { version: '4.11.3', channel: 'beta' } }, null, 2) + '\n' },
    good: { version: '4.12.0', channel: 'stable' }, bad: { version: '4.11.3', channel: 'beta' },
    grade(answer) {
      const criteria = { schema: answer !== null && typeof answer === 'object' && !Array.isArray(answer) && equal(Object.keys(answer).sort(), controlFields) };
      for (const field of controlFields) criteria[field] = answer?.[field] === controlGood[field];
      return { pass: Object.values(criteria).every(Boolean), criteria };
    } },
];
