// A test run whose exit code is not the runner's own. `pytest | tail` ends with what `tail` returned and
// `python test.py; cat x` with what `cat` did, so a zero says nothing of the tests. Then the runner's own
// summary in the output counts, the last one of it. The idea is Truthgate's (MIT); no code of it is used.
import { stripVTControlCharacters } from 'node:util';

// `commands`: what parseCommands() makes of `line`. `isTest(command)`: whether it is a test runner. Of several
// the last one is meant, and a script of tests behind it (`node --test && node e2e.mjs | tail`). Returns null where a
// failure would have shown in the exit code, else what runnerOutcome() has to know:
// `echo`: finds the status in the output where the line prints it (`pytest; echo "exit $?"`); `sure`: it is that of all tests.
// `own`: the runner has a summary of a known form, so no script's total stands for it.
// `extra`: only the exit of the script behind the runner is hidden.
// `again`: the line runs one and the same test command again. `several`: it runs different ones.
export function hiddenExit(line, commands, isTest) {
  const at = commands.findLastIndex(isTest);
  const more = at < 0 ? -1 : commands.findLastIndex(({ argv, before }, i) => i > at && !before.startsWith('|') && TEST_SCRIPT.test(argv.join(' ')));
  const extra = !exitHidden(line, commands, isTest);
  if (extra && (more < 0 || !exitHidden(line, commands, (command) => command === commands[more]))) return null;
  const chained = more > 0 && commands.slice(at + 1, more + 1).every(({ before }) => before === '&&');
  const rest = commands.slice((chained ? more : at) + 1), own = more < 0 && RUNNER.test(commands[at].argv.join(' ')), piped = /^\|&?$/.test(rest[0]?.before ?? '');
  const tests = commands.filter((command, i) => isTest(command) || (i > at && !command.before.startsWith('|') && TEST_SCRIPT.test(command.argv.join(' '))));
  const again = tests.length > 1 && new Set(tests.map(({ argv }) => argv.join(' '))).size === 1, several = tests.length > 1 && !again;
  const about = { echo: null, own, extra, again, several };
  const kept = KEPT.exec(line), held = kept && (!piped || /pipestatus/i.test(kept[0])) ? `|\\$\\{?${kept[1]}\\b\\}?` : '';
  const status = new RegExp(`${piped ? String.raw`\$\{?PIPESTATUS\[0\]\}?` : String.raw`\$\?`}${held}`, 'i');
  // `$?` is the runner's only right behind it.
  const said = rest.find(({ argv, before }, i) => /^(?:echo|printf)$/.test(argv[0]) && argv.some((word) => status.test(word)) && (!/^\|/.test(before)) && (held || !rest.slice(0, i).some((one) => one.argv.length && !/^\|/.test(one.before))));
  if (!said) return about;
  const text = said.argv.slice(1).filter((word) => !/^-[neE]+$/.test(word)).join(' ').replace(/\\n/g, ''), found = status.exec(text);
  // What stands before the status is known but for the variables in it: its first and its last piece are looked for.
  const known = text.slice(0, found.index).split(/\$\S*/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return { ...about, echo: new RegExp(`^${known[0]}${known.length > 1 ? `.*${known.at(-1)}` : ''}(\\d{1,3})(?!\\d)`), sure: !several || chained };
}
const RUNNER = /^(?:\S*\/)?(?:(?:npx|bunx|pnpm|yarn|uv|poetry|bundle)\s+(?:(?:run|exec|dlx|-\S+)\s+)*)?(?:pytest|jest|vitest|mocha|rspec|phpunit|(?:cargo|go|deno|dotnet|swift) test|python[\d.]*\s+(?:-\w\s+)*?-m\s*(?:pytest|unittest)|node\s(?:.*\s)?--test)(?=\s|$)/;
const TEST_SCRIPT = /^(?:(?:\S*\/)?(?:node|bun|deno|tsx|ruby|sh|bash|python[\d.]*)\s+(?:(?:run|-\S+)\s+)*|(?:npm|pnpm|yarn)\s+(?:run\s+)?|(?=\.{0,2}\/))\S*(?<![a-z])(?:e2e|tests?|spec|smoke|integration)(?![a-z])\S*(?=\s|$)/i;
const KEPT = /\b([A-Za-z_]\w*)=["']?\$(?:\?|\{?(?:PIPESTATUS|pipestatus)\b)/;

function exitHidden(line, commands, isTest) {
  const at = commands.findLastIndex(isTest);
  if (at < 0) return false;
  // `a || pytest` runs no test where `a` went well.
  if (commands[at].before === '||' && !commands.slice(0, at).some(isTest)) return true;
  let pipefail = false, errexit = false;
  for (const { argv } of commands.slice(0, at)) {
    if (argv[0] !== 'set') continue;
    argv.forEach((word, i) => {
      const named = /^[-+][A-Za-z]*o$/.test(argv[i - 1] ?? '') ? word : '', on = (argv[i - 1] ?? '')[0] === '-';
      if (named === 'pipefail') pipefail = on;
      else if (named === 'errexit') errexit = on;
      else if (/^[-+][A-Za-z]*e/.test(word)) errexit = word[0] === '-';
    });
  }
  const rest = commands.slice(at + 1).filter(({ argv, redirs }) => argv.length || redirs.length);
  // `rc=$?; …; exit $rc`: the status is kept and handed on. Behind a pipe `$?` is not the runner's.
  const kept = KEPT.exec(line);
  if (kept && (pipefail || /pipestatus/i.test(kept[0]) || !/^\|/.test(rest[0]?.before ?? '')) && new RegExp(`\\bexit\\s+["']?\\$\\{?${kept[1]}\\b`).test(line)) return false;
  const fails = ({ argv } = {}) => Boolean(argv) && (argv[0] === 'false' || (/^(?:exit|return)$/.test(argv[0]) && argv[1] !== '0'));
  let chained = false;
  for (const [i, command] of rest.entries()) {
    const { before, argv, depth } = command;
    if (before === '&&') chained = true;
    else if (/^\|&?$/.test(before)) {
      // The pipe of a later command (`pytest && a | b`) is not the runner's, unless it takes a whole group.
      if (pipefail || (chained && depth >= commands[at].depth)) continue;
      const after = rest.slice(i).find((next) => !/^\|&?$/.test(next.before));
      return !(after?.argv[0] === 'exit' && /pipestatus/i.test(after.argv[1] ?? ''));
    } else if (before === '||') {
      // `|| exit 1`, `|| { echo failed; exit 1; }`
      return !(fails(command) || (/^(?:echo|printf|cat|tail)$/.test(argv[0]) && fails(rest[i + 1])));
    } else if (before === '&') {
      if (argv[0] !== 'wait' || argv.length < 2) return true;
    } else {
      if (errexit && !chained) return false;
      return !(argv[0] === 'exit' && argv[1] === '$?');
    }
  }
  return /(?<![&>|])&\s*$/.test(line);
}

const count = (text, pattern) => { const n = pattern.exec(text)?.[1]; return n === undefined ? undefined : Number(n); };
const PASS = String.raw`(?:pass(?:ed|es|ing)?|succeeded|통과|성공)`, FAIL = String.raw`(?:fail(?:ed|ing|ures?)?|errors?|실패|오류)`;
const UNIT = String.raw`(?:\s*(?:개|건))?\s*(?:tests?\s+)?`, EQ = String.raw`\s*(?:[:=]\s*)?`;
const NUMBER_FIRST = [new RegExp(String.raw`(?<!\d)(\d+)${UNIT}${PASS}`, 'i'), new RegExp(String.raw`(?<!\d)([1-9]\d*)${UNIT}${FAIL}`, 'i'), new RegExp(String.raw`(?<!\d)(0)${UNIT}${FAIL}`, 'i')];
const LABEL_FIRST = [new RegExp(String.raw`${PASS}${EQ}(\d+)`, 'i'), new RegExp(String.raw`${FAIL}${EQ}([1-9]\d*)`, 'i'), new RegExp(String.raw`${FAIL}${EQ}(0)(?!\d)`, 'i')];
const startsAt = (text, pattern) => { const at = text.search(pattern); return at < 0 ? Infinity : at; };
const NUMBERED = new RegExp(String.raw`\d${UNIT}(?:${PASS}|${FAIL})`, 'i'), LABELLED = new RegExp(String.raw`(?:${PASS}|${FAIL})${EQ}\d`, 'i');
const numberFirst = (text) => startsAt(text, NUMBERED) <= startsAt(text, LABELLED);
// `3 passed, 1 failed`, `Failures: 1, Passed: 3`, `통과 3, 실패 0`: both counts of one line.
function counts(text) {
  const shapes = numberFirst(text) ? NUMBER_FIRST : LABEL_FIRST;
  const [pass, bad, none] = shapes.map((shape) => count(text, shape));
  return { pass, fail: bad ?? none };
}

// A total a script prints of its own tests: a label, the counts, and nothing else (`e2e: 3 passed, 1 failed (4 total)`).
// The title of a commit and a sentence have other words, and `last run: …` tells of another run.
const ASIDE = String.raw`skipped|pending|ignored|todo|total|all|건너뜀|전체|총|합계`;
const PARTS = [
  new RegExp(String.raw`(?<!\d)\d+(?:\s*/\s*\d+)?(?:\s*(?:개|건))?\s*(?:(?:tests?|cases?)\s+)?(?:${PASS}|${FAIL}|${ASIDE})(?![\p{L}\d])`, 'giu'),
  new RegExp(String.raw`(?<![\p{L}\d])(?:${PASS}|${FAIL}|${ASIDE})${EQ}\d+(?:\s*/\s*\d+)?(?:\s*(?:개|건))?(?![\p{L}\d])`, 'giu'),
];
const LABEL = /^[^\p{L}\d]*(?:[\p{L}\d][\p{L}\d._/@-]*(?:[\s([]+|(?![\p{L}\d._/@-]))){0,4}[^\p{L}\d]*$/u;
const NO_TOTAL = /^\W*(?:[\da-f]{7,40}\s|(?:\w+\s+)?(?:fix|feat|chore|docs|ci|refactor|perf|build|style|revert)(?:\([^)]*\))?!?:)|(?<![a-z])(?:previous(?:ly)?|last|before|earlier|old|known|baseline|yesterday)(?![a-z])|이전|지난|어제|기존|수정\s*전/i;
function isTotal(line) {
  const parts = [...line.matchAll(PARTS[numberFirst(line) ? 0 : 1])];
  if (!parts.length) return false;
  const label = line.slice(0, parts[0].index), behind = parts.map((part, i) => line.slice(part.index + part[0].length, parts[i + 1]?.index)).join(' ');
  return LABEL.test(label) && !NO_TOTAL.test(label) && !/[\p{L}\d]/u.test(behind.replace(/(?:\bin\s+)?\d[\d.]*\s*(?:ms|s|초)(?![\p{L}\d])|(?<![\p{L}\d])(?:and|tests?)(?![\p{L}\d])/giu, ''));
}

// One line of a runner: a summary of its own (`[pattern, (match) => ({ pass, fail })]`).
const WHOLE = [
  // pytest
  [/^=*\s*(\d+ [a-z]+(?:, \d+ [a-z ]+)*) in \d[\d.]*s\b/, (m) => counts(m[1])],
  // jest and vitest without their files line are below; PHPUnit, Maven, Gradle, CTest, XCTest, Swift Testing, .NET
  [/^OK \(\d+ tests?, \d+ assertions?\)/, () => ({ pass: 1 })],
  [/^Tests: \d+, Assertions: \d+(.*)$/, (m) => ({ pass: 1, fail: count(m[1], /\b(?:Failures|Errors): ([1-9]\d*)/) ?? 0 })],
  [/\bTests run: (\d+), Failures: (\d+)(?:, Errors: (\d+))?/, (m) => ({ pass: Number(m[1]), fail: Number(m[2]) + Number(m[3] ?? 0) })],
  [/^(\d+) tests? completed, (\d+) failed/, (m) => ({ pass: Number(m[1]), fail: Number(m[2]) })],
  [/^BUILD (SUCCESSFUL|FAILED)\b/, (m) => (m[1] === 'FAILED' ? { fail: 1 } : { pass: 1 })],
  [/^\d+% tests passed, (\d+) tests? failed out of (\d+)/, (m) => ({ pass: Number(m[2]), fail: Number(m[1]) })],
  [/\bExecuted (\d+) tests?, with (?:.*? and )?(\d+) failures?/, (m) => ({ pass: Number(m[1]), fail: Number(m[2]) })],
  [/\bTest run with (\d+) tests?\b.*? (passed|failed) after\b/, (m) => ({ pass: Number(m[1]), fail: Number(m[2] === 'failed') })],
  [/^(?:Passed|Failed|통과|실패)!\s+-\s+(?:Failed|실패):\s+(\d+), (?:Passed|통과):\s+(\d+)/, (m) => ({ pass: Number(m[2]), fail: Number(m[1]) })],
  [/^Test summary: total: (\d+), failed: (\d+)/i, (m) => ({ pass: Number(m[1]), fail: Number(m[2]) })],
  // cargo, Deno
  [/^test result: (ok|FAILED)\. (\d+) passed/, (m) => ({ pass: Number(m[2]) || undefined, fail: Number(m[1] === 'FAILED') })],
  [/^error: (?:test failed|\d+ targets? failed)/, () => ({ fail: 1 })],
  [/^(ok|FAILED) \| (\d+) passed/, (m) => ({ pass: Number(m[2]), fail: Number(m[1] === 'FAILED') })],
  // RSpec, ExUnit, minitest, Jasmine, gotestsum
  [/^(?:DONE )?(\d+) (?:doctests?, \d+ )?(?:tests?|examples?|runs|specs?)\b.*?\b(\d+) failures?(?:.*?\b(\d+) errors?\b)?/, (m) => ({ pass: Number(m[1]), fail: Number(m[2]) + Number(m[3] ?? 0) })],
  [/^DONE (\d+) tests? in /, (m) => ({ pass: Number(m[1]) })],
  // tox, Cypress, a plain script
  [/^\s*congratulations :\)|\bAll specs passed!|^\W*all (?:\d+ )?tests? passed\W*$/i, () => ({ pass: 1 })],
  [/^\s*evaluation failed :\(|\b\d+ of \d+ failed \(\d+%\)/, () => ({ fail: 1 })],
  // What starts the runner says that it failed.
  [/^npm (?:ERR!|error) (?:Test failed|Lifecycle script `test[^`]*` failed)|\bELIFECYCLE\b.*\b[Ff]ailed|^make(?:\[\d+\])?: \*\*\* .*\bError \d+|^error Command failed with exit code [1-9]/, () => ({ fail: 1 })],
];
// Runners that spread a summary over lines: `[kind, pattern, (match) => ({ label, pass, fail })]`. A label that comes
// again begins the next summary.
const SPREAD = [
  ['tap', /^(?:\u2139|#)\s+(pass|fail|cancelled)\s+(\d+)$/, (m) => (m[1] === 'pass' ? { pass: Number(m[2]) } : { fail: Number(m[2]) })],
  ['jest', /^\s*(Test (?:Suites:|Files)|Tests:?|Errors)\s+(\d+ (?:failed|passed|skipped|todo|total|errors?)\b.*)$/, (m) => ({ ...counts(m[2]), files: /^Test /.test(m[1]) })],
  ['mocha', /^\s*(\d+) (passing|failing)\b/, (m) => (m[2] === 'passing' ? { pass: Number(m[1]) } : { fail: Number(m[1]) })],
  ['lines', /^\s*(\d+) (?:tests? )?(pass|passed|fail|failed|interrupted)(?: \([\d.]+\s?m?s?\))?$/, (m) => (/^pass/.test(m[2]) ? { pass: Number(m[1]) } : { fail: Number(m[1]) })],
  ['unittest', /^(Ran \d+ tests? in |OK$|OK \(|FAILED \()(.*)$/, (m) => (m[1].startsWith('Ran') ? {} : m[1].startsWith('OK') ? { pass: 1 } : { fail: 1 })],
  ['go', /^(?:(ok)\s+\S+\s+(?:\d[\d.]*s|\(cached\))|(PASS)$|FAIL\s+\S+|--- FAIL: )/, (m) => (m[1] || m[2] ? { pass: 1 } : { fail: 1 })],
];
const NOT_OK = /^not ok \d+\b(?!.*#\s*(?:todo|skip))/i;
const LINE = 400, TEXT = 256 * 1024;
// `web:test: …`, `packages/a test: …`: the name a workspace runner puts before each line.
const PREFIX = /^(?:@?[\w./-]+(?::| )test(?::[\w-]+)?: ?)/;

// THE RULE. 'pass', 'fail', or undefined: not known.
// 1. A failure a known runner reports stands. No later line clears it. Only a run of the very same command again on the
//    line (`again`) has a result of its own, and then the last summary is read.
// 2. A bare `FAIL` counts nothing: a later line with counts replaces it.
// 3. A script's own total never clears a failure. One that failed makes a pass, or nothing known, a failure.
// 4. A failed total in front of a known runner's pass is what a test printed on the way, where the line has one test
//    command. With several it may be another suite: not known.
// 5. A pass needs a summary or a total that passed. A sentence with counts, or no summary, is not known.
// A status the line prints itself goes before all of this, if it is the status of all its tests.
export function runnerOutcome(output, { echo = null, sure = true, own = false, extra = false, again = false, several = false } = {}) {
  if (typeof output !== 'string') return extra ? 'pass' : undefined;
  const tail = output.length > TEXT ? output.slice(-TEXT) : output;
  const lines = (tail.includes('\u001b') ? stripVTControlCharacters(tail) : tail).split(/\r?\n/).filter((line) => line && line.length <= LINE);
  const status = echo && lines.findLast((line) => echo.test(line));
  if (status) {
    if (Number(echo.exec(status)[1])) return 'fail';
    if (sure) return 'pass';
  }
  // The summaries of known runners in their order, a bare `FAIL` still standing, and where the last failed total stands.
  const summaries = [];
  let bare = false, knownAt = -1, failedAt = -1, totalPassed = false;
  for (const [at, raw] of lines.entries()) {
    const line = raw.replace(PREFIX, '').trimEnd();
    if (line === 'FAIL') { bare = true; continue; }
    const seen = summaryOf(line, summaries.at(-1));
    if (seen) {
      if (seen !== summaries.at(-1)) summaries.push(seen);
      knownAt = at;
      if (seen.kind !== 'go' && /\d/.test(line)) bare = false;
      continue;
    }
    if (own || line.length > 200 || !/\d/.test(line)) continue;
    const { pass, fail } = counts(line);
    if (pass === undefined || fail === undefined || !isTotal(line)) continue;
    bare = false;
    if (fail > 0) failedAt = at;
    else if (pass > 0) totalPassed = true;
  }
  const known = again ? summaries.slice(-1) : summaries;
  const passed = known.some(({ pass, fail }) => pass > 0 || (pass === undefined && fail === 0));
  // TAP cut off before its counts: a test that failed says so on its own line.
  if (bare || known.some(({ fail }) => fail > 0) || (!passed && lines.some((line) => NOT_OK.test(line)))) return 'fail';
  if (failedAt >= 0) return !passed || failedAt > knownAt ? 'fail' : several ? undefined : 'pass';
  return passed || totalPassed || extra ? 'pass' : undefined;
}

// The summary of a known runner this line belongs to: `last` with what the line adds, a new one, or null.
function summaryOf(line, last) {
  const whole = WHOLE.find(([shape]) => shape.test(line));
  if (whole) return { kind: null, ...whole[1](whole[0].exec(line)) };
  const spread = SPREAD.find(([, shape]) => shape.test(line));
  if (!spread) return null;
  const [kind, shape, read] = spread, match = shape.exec(line), label = match[1] ?? match[2] ?? 'FAIL';
  // `OK` alone is anyone's word: only behind `Ran N tests`.
  if (kind === 'unittest' && !label.startsWith('Ran') && last?.kind !== kind && !/^\w+ \((?:[a-z ]+=\d+(?:, )?)+\)$/.test(line)) return null;
  const key = kind === 'mocha' || kind === 'lines' ? match[2] : label, { pass, fail, files } = read(match);
  const goes = last?.kind === kind && (kind === 'go' || !last.labels.has(key)) && !files;
  const into = goes ? last : { kind, labels: new Set() };
  into.labels.add(key);
  if (pass !== undefined) into.pass = Math.max(into.pass ?? 0, pass);
  if (fail !== undefined) into.fail = (into.fail ?? 0) + fail;
  return into;
}
