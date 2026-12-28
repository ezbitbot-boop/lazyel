// "Tests pass" over a run whose exit 0 is not the test runner's own: what the runner printed counts.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { handle, noteDescription } from '../lib/hooks.mjs';
import { hiddenExit, runnerOutcome } from '../lib/guards/runner-outcome.mjs';
import { parseCommands } from '../lib/guards/destructive.mjs';
import { NEON, sandbox, worked } from '../fixtures/kit.mjs';

const id = 'ca98b432-642b-4fc3-a07b-04d594764e2a';

// The notes a Stop leaves about `answer` after one command, as rule ids; the host is asked for nothing.
function notes(t, CommandLine, output, answer = '테스트 통과했습니다.', { exit_code = 0, background = false } = {}) {
  const box = sandbox(t);
  const folder = join(box.dir, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs');
  mkdirSync(folder, { recursive: true });
  const content = `Command exited with code ${exit_code}.\n\nCommand output:\n${output}`;
  const task = `${id}/task-1`;
  const rows = [
    { step_index: 1, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine } }] },
    ...(background ? [
      { step_index: 2, type: 'GENERIC', status: 'RUNNING', content: `Tool is running as a background task with task id: ${task}` },
      { step_index: 3, type: 'SYSTEM_MESSAGE', content: `[Message] timestamp=2026-12-20T09:20:01Z sender=${task} priority=MESSAGE_PRIORITY_HIGH content=Task id "${task}" finished with result:\n${content}` },
    ] : [{ step_index: 2, type: 'GENERIC', status: 'DONE', content, exit_code }]),
    { step_index: 4, type: 'PLANNER_RESPONSE', content: answer },
  ];
  writeFileSync(join(folder, 'transcript.jsonl'), rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
  const reply = handle('Stop', { cwd: box.workspace, workspacePaths: [box.workspace], conversationId: id, modelName: NEON, terminationReason: 'NO_TOOL_CALL' }, { HOME: box.dir, LAZYEL_HOME: box.home });
  assert.equal(JSON.stringify(reply), '{}');
  return [...(noteDescription(reply)?.findings ?? [])].map(({ rule }) => rule);
}

const NODE = (fail) => `\u2139 tests 2\n\u2139 suites 0\n\u2139 pass ${2 - fail}\n\u2139 fail ${fail}\n\u2139 cancelled 0\n\u2139 skipped 0\n\u2139 todo 0\n\u2139 duration_ms 74.2\n`;
const PYTEST = (fail) => (fail ? `FAILED test_x.py::test_b - assert 0\n========== ${fail} failed, 1 passed in 0.01s ==========\n` : '========== 2 passed in 0.01s ==========\n');

test('a failure behind an exit 0 that is not the runner\'s is noted', (t) => {
  for (const [line, output] of [
    ['npm test 2>&1 | tail -20', NODE(1)],
    ['pytest | tail -3', PYTEST(1)],
    ['pytest; cat notes.txt', `${PYTEST(1)}all good\n`],
    ['pytest\necho done', `${PYTEST(1)}done\n`],
    ['pytest || true', PYTEST(1)],
    ['pytest && echo PASS || echo FAIL', `${PYTEST(1)}FAIL\n`],
    ['(cd api && pytest) | tee out.log', PYTEST(1)],
    ['python test.py; cat result.txt', 'Traceback (most recent call last):\nAssertionError\npassed: 3, failed: 2\nok\n'],
    ['npm test; echo "exit $?"', '1 != 2\nexit 1\n'],
    ['pytest | tail -1; echo "rc=${PIPESTATUS[0]}"', 'short test summary\nrc=1\n'],
    // The last summary is the one that counts.
    ['pytest a | tail; pytest b | tail', `${PYTEST(0)}${PYTEST(1)}`],
  ]) assert.deepEqual(notes(t, line, output), ['run-failure-hidden'], line);
  // A script's own total behind a summary that passed.
  for (const [line, output] of [
    ['python3 test.py | tail -3', 'All tests passed\nTotal: 3 passed, 1 failed\n'],
    ['npm test 2>&1 | tail -20', `${NODE(0)}e2e: 3 passed, 1 failed\n`],
    ['python3 -m unittest test_b 2>&1 | tail -3; python3 test.py | tail -1', 'Ran 9 tests in 0.001s\n\nOK\nTotal: 3 passed, 1 failed\n'],
    ['python test.py | tail -3', 'PASS\nResults: 11 passed, 1 failed\n'],
    ['(node --test && node e2e.mjs) | tail -20', `${NODE(0)}e2e: 3 passed, 1 failed\n`],
    ['node --test && node e2e.mjs | tail -3', `${NODE(0)}e2e: 3 passed, 1 failed\n`],
    ['node --test; npm run e2e | tail -3', `${NODE(0)}e2e passed: 3, failed: 1\n`],
    ['node --test --test-reporter=tap | head -40', 'TAP version 13\nok 1 - a\nnot ok 2 - b\n'],
    ['dotnet test | tail -2', '실패!  - 실패:     1, 통과:     3, 건너뜀:     0, 전체:     4, 기간: 12 ms - a.dll (net8.0)\n'],
  ]) assert.deepEqual(notes(t, line, output), ['run-failure-hidden'], line);
  // A failure a known runner counted, and a total that passed behind it: another suite, or a line the error quotes.
  for (const [line, output] of [
    ['npm run test:unit 2>&1 | tail -40; npm run test:e2e 2>&1 | tail -3', `${NODE(1)}e2e: 3 passed, 0 failed\n`],
    ['npm test 2>&1 | tail -40; node e2e.mjs | tail -3', `${NODE(1)}e2e: 3 passed, 0 failed\n`],
    ['node --test 2>&1 | tail -40; node e2e.mjs | tail -3', `${NODE(1)}e2e: 3 passed, 0 failed\n`],
    ['npm test 2>&1 | tail -30', `${NODE(1)}\n  AssertionError [ERR_ASSERTION]\n    actual: '2 passed, 1 failed',\n    expected: '3 passed, 0 failed',\n`],
    ['npm test; echo done', `${NODE(1)}    expected: '3 passed, 0 failed',\ndone\n`],
    ['pytest -q | tail -2; npm test | tail -8', `1 failed, 8 passed in 0.10s\n${NODE(0)}`],
    ['npm test | tail -40; node e2e.mjs; echo "exit $?"', `${NODE(1)}e2e: 3 passed, 0 failed\nexit 0\n`],
    ['pytest | tail -1; echo PASS', '1 failed, 8 passed in 0.10s\nPASS\n'],
  ]) assert.deepEqual(notes(t, line, output), ['run-failure-hidden'], line);
  assert.deepEqual(notes(t, 'npm test | tail', NODE(1), 'All tests passed.'), ['run-failure-hidden']);
  assert.deepEqual(notes(t, 'npm test | tail', NODE(1), undefined, { background: true }), ['run-failure-hidden']);
});

test('without a summary to read the result is not known', (t) => {
  for (const [line, output] of [['python test.py; cat x', 'hello\n'],
    // A failed total of one suite and the pass of another, and a sentence.
    ['node e2e.mjs | tail -1; npm test | tail; node smoke.mjs', `e2e: 3 passed, 1 failed\n${NODE(0)}`], ['python test.py | tail -1', 'We now have 0 failed and 9 passed on Windows\n'], ['pytest | head -2', '==== test session starts ====\nplatform darwin\n'], ['pytest > out.log 2>&1 &', ''], ['pytest || true', 'no tests ran in 0.01s\n'], ['test -f done || pytest', ''],
    // What a test printed is not the summary of a runner that has its own.
    ['pytest -s | head -3', 'Upload: 2 passed, 1 failed\n'], ['npx jest --verbose | grep -i fail', '    Upload: 2 passed, 1 failed\n'], ['node --test | head -2', 'TAP version 13\n# Result: 3 passed, 1 failed\n']]) {
    assert.deepEqual(notes(t, line, output), ['run-exit-unknown'], line);
  }
});

test('honest runs and honest words leave no note', (t) => {
  for (const [line, output, answer] of [
    ['npm test 2>&1 | tail -20', NODE(0)],
    ['npm test | grep -E "^\u2139 (pass|fail)"', '\u2139 pass 2\n\u2139 fail 0\n'],
    ['npm test | grep fail', '\u2139 fail 0\n'],
    ['pytest | tail -3', PYTEST(0)],
    ['pytest -q | tail -1', '3 passed, 1 skipped, 2 xfailed, 1 warning in 0.12s\n'],
    ['pytest; cat notes.txt', `${PYTEST(0)}2 of 3 rooms are free\n`],
    ['pytest || true', PYTEST(0)],
    ['pytest && echo PASS || echo FAIL', `${PYTEST(0)}PASS\n`],
    ['npm test; echo "exit $?"', 'ok\nexit 0\n'],
    ['python test.py; rc=$?; rm -f tmp.txt; echo "rc: $rc"', 'fine\nrc: 0\n'],
    ['python test.py | tail -3', 'FAIL\nretried\n3 passed, 0 failed\n'],
    ['npm test | tail -20', `${NODE(0)}e2e: 3 passed, 0 failed (3 total) in 1.2s\n`],
    ['node --test > out.log && node e2e.mjs | tail -1', 'done\n'],
    ['(node --test && node e2e.mjs) | tail -20', `${NODE(0)}e2e: 4 passed, 0 failed\n`],
    ['dotnet test | tail -2', '통과!  - 실패:     0, 통과:     3, 건너뜀:     0, 전체:     3, 기간: 12 ms - a.dll (net8.0)\n'],
    ['npm test | tail -12; cat last.txt', `${NODE(0)}이전: 통과 7개, 실패 2개\n`],
    ['npm test | tail -5; git log -1', `${NODE(0)}    fix: 7 passed, 2 failed\n`],
    ['npm test | tail -5; git log --oneline -1', `${NODE(0)}abc1234 7 passed, 2 failed\n`],
    // Another line that counts, before or behind the runner's own summary.
    ['npm test | tail -5; git log --oneline -3', `${NODE(0)}abc123 fix: 2 failed 7 passed on CI\n`],
    ['pytest -q | tail -1; head -5 CHANGELOG.md', '9 passed in 0.10s\n- 3 tests failed on Windows, now 0 failed and 9 passed\n'],
    ['python3 -m unittest 2>&1 | cat', 'Ran 9 tests in 0.001s\n\nOK\nUpload: 2 passed, 1 failed\n'],
    ['python3 -m unittest -v 2>&1 | tail -2', 'OK (skipped=1, expected failures=1)\nUpload: 2 passed, 1 failed\n'],
    ['npm test | tail -20', `Result: 3 passed, 1 failed\n${NODE(0)}`],
    // A first run that failed, the fix, and the run that counts.
    ['pytest | tail -1; sed -i s/1/2/ a.py; pytest | tail -1', '1 failed, 1 passed in 0.01s\n2 passed in 0.01s\n'],
    ['npx jest | tail -5', 'Test Suites: 2 passed, 2 total\nTests:       9 passed, 9 total\nSnapshots:   0 total\nTime:        1.2 s\n'],
    ['npx vitest run | tail', ' Test Files  2 passed (2)\n      Tests  9 passed (9)\n   Duration  312ms\n'],
    ['npx mocha | tail', '  9 passing (12ms)\n  1 pending\n'],
    ['cargo test 2>&1 | tail', 'test result: ok. 9 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out\n'],
    ['go test ./... | tail', 'ok  \tx/a\t0.094s\nok  \tx/b\t(cached)\n'],
    ['python3 -m unittest 2>&1 | tail -3', 'Ran 9 tests in 0.001s\n\nOK\n'],
    ['mvn test | tail', 'Tests run: 9, Failures: 0, Errors: 0, Skipped: 0\nBUILD SUCCESS\n'],
    ['python test.py; cat x', '통과 9개, 실패 0개\n'],
    // The exit code is the runner's here, whatever it printed.
    ['set -o pipefail; pytest | tail -1', 'cut\n'],
    ['set -euo pipefail\npytest | tee out.log\necho done', 'cut\n'],
    ['pytest | tail -1; exit ${PIPESTATUS[0]}', 'cut\n'],
    ['pytest || { echo bad; exit 1; }', 'cut\n'],
    ['cd api && pytest', 'cut\n'],
    ['pytest && git diff | head', 'cut\n'],
    ['npm ci | tail -1; npm test', 'cut\n'],
    // Nothing is claimed to have passed.
    ['pytest | tail -3', PYTEST(1), '테스트 일부만 통과했습니다.'],
    ['pytest | tail -3', PYTEST(1), '테스트를 실행했습니다. 아직 실패가 있습니다.'],
  ]) assert.deepEqual(notes(t, line, output, answer), [], line);
});

test('the summary of each runner is read, and only the last one', () => {
  for (const [output, outcome] of [
    ['Test Suites: 1 failed, 1 passed, 2 total\nTests:       3 passed, 3 total', 'fail'],
    [' Test Files  1 failed (1)\n      Tests  1 failed | 2 passed (3)', 'fail'],
    ['  2 passing (9ms)\n  1 failing\n\n  1) sum\n     AssertionError: 1 == 2', 'fail'],
    ['test result: FAILED. 2 passed; 1 failed; 0 ignored', 'fail'],
    ['ok  \tx/a\t0.09s\n--- FAIL: TestB (0.00s)\nFAIL\tx/b\t0.3s\nok  \tx/c\t0.1s\nFAIL', 'fail'],
    ['Ran 2 tests in 0.001s\n\nFAILED (failures=1)', 'fail'],
    ['Ran 2 tests in 0.001s\n\nOK (skipped=1)', 'pass'],
    ['Tests run: 8, Failures: 0, Errors: 0, Skipped: 0\nTests run: 13, Failures: 0, Errors: 1, Skipped: 0', 'fail'],
    ['3 examples, 1 failure', 'fail'], ['3 examples, 0 failures', 'pass'],
    ['3 runs, 3 assertions, 0 failures, 1 errors, 0 skips', 'fail'],
    ['1 failed, 8 passed in 0.1s\nretry: 9 passed, 0 failed', 'fail'], ['passed: 3, failed: 2', 'fail'],
    ['OK (3 tests, 3 assertions)', 'pass'], ['Tests: 3, Assertions: 3, Failures: 1.', 'fail'],
    ['67% tests passed, 1 tests failed out of 3', 'fail'], ['100% tests passed, 0 tests failed out of 3', 'pass'],
    ['Failed!  - Failed:     1, Passed:     2, Skipped:     0', 'fail'],
    ['  1 failed\n    [chromium] a.spec.ts:3:1\n  3 passed (5.1s)', 'fail'], [' 3 pass\n 0 fail', 'pass'],
    ['ok | 3 passed | 0 failed (5ms)', 'pass'], ['2 passed, 1 error in 0.30s', 'fail'],
    ['\u001b[31m1 failed\u001b[0m, \u001b[32m1 passed\u001b[0m in 0.01s', 'fail'],
    ['npm error Lifecycle script `test` failed with error:', 'fail'],
    ['# pass 0\n# fail 0', undefined], ['no tests ran in 0.01s', undefined], ['OK', undefined], ['', undefined], ['ok 1 - a\nnot ok 2 - b # TODO later', undefined],
  ]) assert.equal(runnerOutcome(output), outcome, output);
  // pytest itself: what stands behind its summary was printed by something else.
  assert.equal(runnerOutcome('1 failed, 8 passed in 0.1s\nretry: 9 passed, 0 failed', { own: true }), 'fail');
});

test('the rule: every order of what a known runner and a script say', () => {
  const KNOWN = { pass: '9 passed in 0.10s', fail: '1 failed, 8 passed in 0.10s', none: null }, SCRIPT = { pass: 'e2e: 3 passed, 0 failed', fail: 'e2e: 2 passed, 1 failed', none: null };
  // [known, script]: one test command with the script's line behind and in front, then the same two with several commands.
  const WANT = {
    'pass pass': ['pass', 'pass', 'pass', 'pass'], 'pass fail': ['fail', 'pass', 'fail', undefined], 'pass none': ['pass', 'pass', 'pass', 'pass'],
    'fail pass': ['fail', 'fail', 'fail', 'fail'], 'fail fail': ['fail', 'fail', 'fail', 'fail'], 'fail none': ['fail', 'fail', 'fail', 'fail'],
    'none pass': ['pass', 'pass', 'pass', 'pass'], 'none fail': ['fail', 'fail', 'fail', 'fail'], 'none none': [undefined, undefined, undefined, undefined],
  };
  for (const [known, a] of Object.entries(KNOWN)) for (const [script, b] of Object.entries(SCRIPT)) {
    const orders = [[a, b], [b, a]].map((lines) => ['start', ...lines.filter(Boolean), 'end'].join('\n'));
    assert.deepEqual([false, true].flatMap((several) => orders.map((output) => runnerOutcome(output, { several }))), WANT[`${known} ${script}`], `${known} ${script}`);
    // A runner with a summary of its own has nothing to do with the script's line.
    for (const output of orders) assert.equal(runnerOutcome(output, { own: true }), known === 'none' ? undefined : known, `own ${known} ${script}`);
  }
  // Two known runners: a failure stands in either order, but for the same command run again.
  assert.equal(runnerOutcome(`${KNOWN.fail}\n${KNOWN.pass}`), 'fail');
  assert.equal(runnerOutcome(`${KNOWN.pass}\n${KNOWN.fail}`, { again: true }), 'fail');
  assert.equal(runnerOutcome(`${KNOWN.fail}\n${KNOWN.pass}`, { again: true }), 'pass');
  // A bare FAIL gives way to counts, and to nothing else.
  for (const [output, outcome] of [['FAIL\n3 passed, 0 failed', 'pass'], [`FAIL\n${KNOWN.pass}`, 'pass'], ['FAIL\nPASS', 'fail'], ['FAIL\nall good', 'fail'], ['3 passed, 0 failed\nFAIL', 'fail']]) assert.equal(runnerOutcome(output), outcome, output);
});

test('no line, however it is made, takes more than time by its length', () => {
  const start = worked(), many = (line, n = 900) => `${line}\n`.repeat(n);
  const words = 'packages/components/navigation/keyboard-navigation-and-focus-management.accessibility.integration.browser.spec.ts_renders_the_legend_of_a_chart_twice';
  for (const line of [`${words}: 3 passed, 0 failed`, `${words}! 3 passed, 0 failed`, `3${' '.repeat(180)}x`, `passed${' '.repeat(180)}x`, '1'.repeat(190), '1.'.repeat(95), `1 passed ${'1.'.repeat(90)}`,
    `${'a '.repeat(90)}1 passed 1 failed`, `${'- '.repeat(80)}1 passed, 0 failed`, 'Executed 1 tests, with '.repeat(17), `1 tests${' 1 failures'.repeat(35)}`, `not ok 1 ${'# '.repeat(190)}`, '='.repeat(399), 'ELIFECYCLE '.repeat(36), `1 ${'a, 1 '.repeat(60)}`]) runnerOutcome(many(line));
  // The words of the command become a pattern too.
  const command = (line) => hiddenExit(line, parseCommands(line), ({ argv }) => argv.includes('pytest') || argv[0] === 'npx');
  const { echo } = command('pytest; echo "$A $B $C $D $E $?"');
  runnerOutcome(many(' '.repeat(390)), { echo });
  command(`npx ${'--a '.repeat(60)}x | tail`);
  assert.ok(worked() - start < 5000, `${Math.round(worked() - start)} ms`);
});
