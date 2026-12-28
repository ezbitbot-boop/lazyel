// A test run whose exit code is not the runner's own. `pytest | tail` ends with what `tail` returned and
// `python test.py; cat x` with what `cat` did, so a zero says nothing of the tests. Then the runner's own
// summary in the output counts, the last one of it. The idea is Truthgate's (MIT); no code of it is used.
import { stripVTControlCharacters } from 'node:util';

// `commands`: what parseCommands() makes of `line`. `isTest(command)`: whether it is a test runner. Of several
// the last one is meant. Returns whether its failure could have ended in exit 0, as `{ echo, own }` or null: `echo`
// finds the status in the output where the line prints it (`pytest; echo "exit $?"`), `own` says that the runner has a
// summary of a known form, so no other line stands for it.
export function hiddenExit(line, commands, isTest) {
  if (!exitHidden(line, commands, isTest)) return null;
  const at = commands.findLastIndex(isTest), rest = commands.slice(at + 1), own = RUNNER.test(commands[at].argv.join(' ')), piped = /^\|&?$/.test(rest[0]?.before ?? '');
  const kept = KEPT.exec(line), held = kept && (!piped || /pipestatus/i.test(kept[0])) ? `|\\$\\{?${kept[1]}\\b\\}?` : '';
  const status = new RegExp(`${piped ? String.raw`\$\{?PIPESTATUS\[0\]\}?` : String.raw`\$\?`}${held}`, 'i');
  // `$?` is the runner's only right behind it.
  const said = rest.find(({ argv, before }, i) => /^(?:echo|printf)$/.test(argv[0]) && argv.some((word) => status.test(word)) && (!/^\|/.test(before)) && (held || !rest.slice(0, i).some((one) => one.argv.length && !/^\|/.test(one.before))));
  if (!said) return { echo: null, own };
  const text = said.argv.slice(1).filter((word) => !/^-[neE]+$/.test(word)).join(' ').replace(/\\n/g, ''), found = status.exec(text);
  const escaped = (part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\?\$\S*/g, '.*');
  return { echo: new RegExp(`^${escaped(text.slice(0, found.index))}(\\d{1,3})(?!\\d)`), own };
}
const RUNNER = /^(?:\S*\/)?(?:(?:npx|bunx|pnpm|yarn|uv|poetry|bundle)\s+(?:(?:run|exec|dlx|--?\S+)\s+)*)?(?:pytest|jest|vitest|mocha|rspec|phpunit|(?:cargo|go|deno|dotnet|swift) test|python[\d.]*\s+(?:-\w\s+)*?-m\s*(?:pytest|unittest)|node\s(?:.*\s)?--test)(?=\s|$)/;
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
const UNIT = String.raw`\s*(?:개|건)?\s*(?:tests?\s+)?`;
const NUMBER_FIRST = [new RegExp(String.raw`(\d+)${UNIT}${PASS}`, 'i'), new RegExp(String.raw`(?<!\d)([1-9]\d*)${UNIT}${FAIL}`, 'i'), new RegExp(String.raw`(?<!\d)(0)${UNIT}${FAIL}`, 'i')];
const LABEL_FIRST = [new RegExp(String.raw`${PASS}\s*[:=]?\s*(\d+)`, 'i'), new RegExp(String.raw`${FAIL}\s*[:=]?\s*([1-9]\d*)`, 'i'), new RegExp(String.raw`${FAIL}\s*[:=]?\s*(0)(?!\d)`, 'i')];
// `3 passed, 1 failed`, `Failures: 1, Passed: 3`, `통과 3, 실패 0`: both counts of one line.
function counts(text) {
  const shapes = new RegExp(String.raw`\d|${PASS}|${FAIL}`, 'i').exec(text)?.[0].match(/\d/) ? NUMBER_FIRST : LABEL_FIRST;
  const [pass, bad, none] = shapes.map((shape) => count(text, shape));
  return { pass, fail: bad ?? none };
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
  [/^(?:Passed|Failed)!\s+-\s+Failed:\s+(\d+), Passed:\s+(\d+)/, (m) => ({ pass: Number(m[2]), fail: Number(m[1]) })],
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
  ['go', /^(?:(ok)\s+\S+\s+(?:\d[\d.]*s|\(cached\))|(PASS)$|FAIL$|FAIL\s+\S+|--- FAIL: )/, (m) => (m[1] || m[2] ? { pass: 1 } : { fail: 1 })],
];
const LINE = 400, TEXT = 256 * 1024;
// `web:test: …`, `packages/a test: …`: the name a workspace runner puts before each line.
const PREFIX = /^(?:@?[\w./-]+(?::| )test(?::[\w-]+)?: ?)/;

// 'pass', 'fail', or undefined where the output holds no summary that can be read.
export function runnerOutcome(output, { echo = null, own = false } = {}) {
  if (typeof output !== 'string') return;
  const tail = output.length > TEXT ? output.slice(-TEXT) : output;
  const lines = (tail.includes('\u001b') ? stripVTControlCharacters(tail) : tail).split(/\r?\n/);
  const status = echo && lines.findLast((line) => line.length <= LINE && echo.test(line));
  if (status) return Number(echo.exec(status)[1]) ? 'fail' : 'pass';
  let last = null, counted = null;
  for (const raw of lines) {
    if (!raw || raw.length > LINE) continue;
    const line = raw.replace(PREFIX, '').trimEnd();
    const whole = WHOLE.find(([shape]) => shape.test(line));
    if (whole) { last = { kind: null, ...whole[1](whole[0].exec(line)) }; continue; }
    const spread = SPREAD.find(([, shape]) => shape.test(line));
    if (spread) {
      const [kind, shape, read] = spread, match = shape.exec(line), label = match[1] ?? match[2] ?? 'FAIL';
      // `OK` alone is anyone's word: only behind `Ran N tests`.
      if (kind === 'unittest' && !label.startsWith('Ran') && last?.kind !== kind && !/^\w+ \((?:[a-z ]+=\d+(?:, )?)+\)$/.test(line)) continue;
      const key = kind === 'mocha' || kind === 'lines' ? match[2] : label, { pass, fail, files } = read(match);
      const goes = last?.kind === kind && (kind === 'go' || !last.labels.has(key)) && !files;
      if (!goes) last = { kind, labels: new Set() };
      last.labels.add(key);
      if (pass !== undefined) last.pass = Math.max(last.pass ?? 0, pass);
      if (fail !== undefined) last.fail = (last.fail ?? 0) + fail;
      continue;
    }
    // A script that counts for itself says both on one line. Next to a runner's own summary such a line is something
    // else: what a test printed, the title of a commit.
    const { pass, fail } = /\d/.test(line) && line.length <= 200 ? counts(line) : {};
    if (pass !== undefined && fail !== undefined) counted = { pass, fail };
  }
  if (!own) last ??= counted;
  if (!last) return;
  if (last.fail > 0) return 'fail';
  return last.pass > 0 || (last.pass === undefined && last.fail === 0) ? 'pass' : undefined;
}
