// What a passing done check did not say: a runner that ran no test still exits 0, and a script in
// package.json or a Makefile can drop the exit code of the tests it starts. Both are read after the
// command ended. They can take a pass away or add a line to the receipt; they never make a pass.

import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { commandName, parseCommands } from './destructive.mjs';
import { nodePass } from './node-totals.mjs';
import { constantResult } from '../run.mjs';

const read = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
};

// ---- the script behind `npm test`, `yarn build`, `make check` -------------------------------------

const DIR_FLAG = /^(?:-C|--prefix|--dir|--cwd|--directory)$/;
// The script runs in other packages than the one in this folder.
const ELSEWHERE = /^(?:-w|-ws|-r|-F|--workspaces?|--recursive|--filter|workspaces?)(?:=|$)/;
const BUILT_IN = new Set(['test', 'start', 'stop', 'restart']);

function packageScript(name, args, dir) {
  const words = [];
  for (let i = 0; i < args.length && args[i] !== '--'; i += 1) {
    const [flag, value] = args[i].split(/=(.*)/s);
    if (ELSEWHERE.test(args[i])) return null;
    if (DIR_FLAG.test(flag)) dir = resolve(dir, value ?? args[i += 1] ?? '');
    else if (!args[i].startsWith('-')) words.push(args[i]);
  }
  const runs = /^run(?:-script)?$/.test(words[0]);
  // `npm t` and `npm tst` are `npm test`; pnpm knows the first. `bun test` is bun's own runner.
  const short = (name === 'npm' && /^t(?:st)?$/.test(words[0])) || (name === 'pnpm' && words[0] === 't') ? 'test' : words[0];
  if (!runs && (name === 'bun' || (name === 'npm' && !BUILT_IN.has(short)))) return null;
  const script = runs ? words[1] : short;
  let scripts;
  try {
    ({ scripts = {} } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')));
  } catch {
    return null;
  }
  if (!script) return null;
  const body = Object.hasOwn(scripts, script) && typeof scripts[script] === 'string' ? scripts[script] : null;
  if (body !== null) return { where: `package.json ${script}`, lines: [body], dir };
  return runs && args.includes('--if-present') ? { missing: true } : null;
}

function makeRecipe(args, dir) {
  let file = null;
  const targets = [];
  for (let i = 0; i < args.length; i += 1) {
    const [flag, value] = args[i].split(/=(.*)/s);
    // `-Csub` and `-fbuild.mk` hold their value in the word.
    const [, letter, glued] = /^-([Cf])(.+)$/.exec(args[i]) ?? [];
    if (DIR_FLAG.test(flag) || letter === 'C') dir = resolve(dir, glued ?? value ?? args[i += 1] ?? '');
    else if (/^(?:-f|--file|--makefile)$/.test(flag) || letter === 'f') file = glued ?? value ?? args[i += 1];
    else if (!/^-|=/.test(args[i])) targets.push(args[i]);
  }
  const text = (file ? [file] : ['GNUmakefile', 'makefile', 'Makefile']).map((name) => read(join(dir, name))).find((found) => found !== null);
  if (!text || targets.length > 1) return null;
  const lines = text.replaceAll('\\\n', ' ').split(/\r?\n/);
  const rule = (line) => /^([^\s#:=][^:=]*?)\s*::?(?!=)/.exec(line)?.[1].split(/\s+/) ?? [];
  const at = lines.findIndex((line) => (targets.length ? rule(line).includes(targets[0]) : rule(line).some((name) => !name.startsWith('.'))));
  if (at < 0) return null;
  const end = lines.findIndex((line, i) => i > at && line.trim() && !/^[\t#]/.test(line));
  const recipe = lines.slice(at + 1, end < 0 ? undefined : end).filter((line) => line.startsWith('\t'));
  // `-cmd` tells make to go on whatever cmd returns.
  return { where: `Makefile ${targets[0] ?? ''}`.trim(), dir,
    lines: recipe.map((line) => line.trim().replaceAll('$$', '$')).map((line) => (/^[@+]*-/.test(line) ? `${line.replace(/^[@+-]+/, '')} || true` : line.replace(/^[@+]+/, ''))) };
}

// The one script the command runs, followed through scripts that only start another one.
function scriptOf(command, workspace, depth = 0) {
  let dir = workspace;
  let found = null;
  for (const { argv } of parseCommands(command)) {
    const name = commandName(argv[0] ?? '');
    if (name === 'cd' && argv[1]) dir = resolve(dir, argv[1]);
    if (constantResult(argv)) continue;
    if (found) return null;
    if (/^(?:npm|pnpm|yarn|bun)$/.test(name)) found = packageScript(name, argv.slice(1), dir);
    else if (/^g?make$/.test(name)) found = makeRecipe(argv.slice(1), dir);
    if (!found) return null;
  }
  const inner = depth < 3 && found?.lines?.length === 1 ? scriptOf(found.lines[0], found.dir, depth + 1) : null;
  return inner?.lines ? inner : found;
}

// ---- a failure the script does not pass on --------------------------------------------------------

// Setting up and cleaning up around the tests: whether these fail is not what the check is for.
const HOUSEKEEPING = new Set(['rm', 'rmdir', 'mkdir', 'cp', 'mv', 'ln', 'touch', 'chmod', 'rimraf', 'kill', 'pkill', 'killall', 'docker', 'docker-compose',
  'cat', 'ls', 'find', 'yes', 'export', 'unset', 'set', 'source', '.', 'test', '[', '[[', 'command', 'which', 'clear', 'wait', 'trap', 'git', 'open']);
const succeeds = (argv) => ['true', ':', 'echo', 'printf'].includes(commandName(argv[0] ?? '')) || (argv[0] === 'exit' && argv[1] === '0');

function dropped(line) {
  // A saved status (`code=$?`), a shell told to stop, and conditions are read by the script itself.
  if (/\$\?|\bset\s+-\w*e|\bpipefail\b|(?:^|[;&|(]\s*)(?:if|while|until|case)\s/.test(line)) return null;
  const items = parseCommands(line).filter(({ argv }) => argv.length);
  for (const [i, { argv }] of items.entries()) {
    if (constantResult(argv) || HOUSEKEEPING.has(commandName(argv[0]))) continue;
    let next = i + 1;
    while (items[next]?.before === '&&') next += 1;
    const op = items[next]?.before;
    if (op === '|' && next === i + 1) return argv;
    if (op === ';') return argv;
    if (op !== '||') continue;
    let end = next + 1;
    while (items[end]?.before === '&&' && items[end].depth) end += 1;
    if (items.slice(next, end).every((item) => succeeds(item.argv))) return argv;
  }
  return null;
}

// `{ where, line, command }` when the script behind the command can end as a pass although the
// command in it failed, else null.
export function swallowedFailure(command, workspace) {
  const script = scriptOf(command, workspace);
  for (const line of script?.lines ?? []) {
    const argv = dropped(line);
    if (argv) return { where: script.where, line, command: argv.join(' ') };
  }
  return null;
}

// ---- no test ran ----------------------------------------------------------------------------------

const TEST_COMMAND = /(?:^|[^a-z])(?:tests?|pytest|unittest|jest|vitest|mocha|nextest|rspec|phpunit|ctest)(?![a-z])/i;
// These print what a file says, which may be the words of a runner.
const VIEWERS = new Set(['cat', 'grep', 'rg', 'ag', 'sed', 'awk', 'jq', 'diff', 'head', 'tail', 'less', 'git']);
// Loose on purpose, and found anywhere in a line: monorepo runners put the package name first.
const TESTS_PASSED = new RegExp([
  '(?:\\u2139|#) pass [1-9]', // node --test
  '\\b[1-9]\\d* (?:tests? |specs? )?(?:passed|passing|xfailed|xpassed)\\b', // pytest, cargo, jest, vitest, mocha
  '(?:^|\\s)[1-9]\\d* pass$', '\\b(?<spec>[1-9]\\d*) (?:examples?|specs?), (?!.*\\b\\k<spec> pending\\b)', // bun, rspec, jasmine
  '^\\s*[1-9]\\d* flaky$', // playwright: passed when tried again
  '\\bRan (?<ran>[1-9]\\d*) tests? in [^\\n]*\\s+OK(?! \\(skipped=\\k<ran>\\))', // unittest
  '\\bok\\s+\\S+\\s+(?:[\\d.]+s|\\(cached\\))(?!.*\\[no tests to run\\])', '--- PASS: ', '"Action":"pass"[^\\n]*"Test":', '\\bDONE [1-9]\\d* tests?', // go
  '\\bExecuted (?<swift>[1-9]\\d*) tests?, with (?!\\k<swift> tests? skipped)', '\\bTest run with [1-9]', // swift
  '(?:\\bPassed|통과):\\s+[1-9]', // dotnet
  '> Task :\\S*test(?: UP-TO-DATE| FROM-CACHE)?$', // gradle
  '\\bTests run: (?<maven>[1-9]\\d*), (?!.*Skipped: \\k<maven>\\b)', // maven
].join('|'), 'im');
const NO_TEST_RAN = new RegExp([
  '(?:\\u2139|#) pass 0$', '^\\s*0 pass$', '\\b0 (?:examples|specs), ', '\\bNo tests (?:were found|executed|to run)\\b',
  '\\b0 (?:passed|passing)\\b', '^=*\\s*\\d+ skipped(?:, \\d+ (?:deselected|warnings?))* in [\\d.]+s',
  '^\\s*Tests:?\\s+(?:\\d+ (?:skipped|todo)[,|\\s]*)+(?:\\d+ total|\\(\\d+\\))\\s*$', '\\bNo tests? (?:files? )?found\\b',
  '\\bRan 0 tests in ', '\\bRan (?<ran>\\d+) tests? in [^\\n]*\\s+OK \\(skipped=\\k<ran>\\)',
  '\\[no test files\\]', '\\[no tests to run\\]',
  '\\bExecuted 0 tests\\b', '\\bExecuted (?<swift>\\d+) tests?, with \\k<swift> tests? skipped', '\\bTest run with 0 tests\\b',
  '\\bNo test (?:matches|is available)\\b', '(?:\\bPassed|통과):\\s+0\\b', '필터와 일치하는 테스트가 없습니다',
  '> Task :\\S*test NO-SOURCE$', '\\bTests run: (?<maven>\\d+), .*Skipped: \\k<maven>\\b', '^(?:\\[INFO\\] )?Tests are skipped\\.$',
  '\\bRunning \\d+ tests? using [\\s\\S]*^\\s*\\d+ skipped$', // playwright
  '\\b(?<spec>\\d+) (?:examples?|specs?), .*\\b\\k<spec> pending\\b', // rspec, jasmine
  '\\b(?<runs>\\d+) runs, 0 assertions, 0 failures, 0 errors, \\k<runs> skips\\b', // minitest
  '^Tests: (?<unit>\\d+), Assertions: 0, Skipped: \\k<unit>\\.', // phpunit
].join('|'), 'im');

const CALLS_TEST = /(?<![.\w])(?:test|it|describe|suite)(?:\.\w+)?\s*\(/;

// Without a file argument a passing line can be a user-chosen test title. Only a
// discoverable, zero-byte file is evidence here, not a title that happens to be a path.
function discoveredEmpty(name, dir) {
  const path = name.split(sep).join('/');
  if (isAbsolute(name) || path.split('/').some((part) => !part || part.startsWith('.') || part === 'node_modules')) return false;
  if (!/(?:^|\/)(?:test\/(?:.*\/)?[^/]+|test(?:-[^/]*)?|[^/]*[._-]test)\.[cm]?js$/.test(path)) return false;
  const file = resolve(dir, name);
  try {
    const stat = lstatSync(file);
    return stat.isFile() && stat.size === 0 && realpathSync(file) === resolve(realpathSync(dir), name);
  } catch {
    return false;
  }
}

// `node --test` reports a file in which no test ran as one passed test named after the file. The
// same line stands for a plain script whose assertions ran, so the file itself is looked at: it
// holds no code, or it registers tests with node:test and none of them is in the output.
function onlyEmptyFiles(argv, text, dir) {
  if (commandName(argv[0] ?? '') !== 'node' || !argv.includes('--test')) return false;
  const passes = [...text.matchAll(/^(?:\u2714 (.+) \([\d.]+ms\)|ok \d+ - (.+))$/gm)].map((match) => match[1] ?? match[2]);
  // Indented lines are inner tests.
  if (!passes.length || /^[ \t]+(?:\u2714|ok \d)/m.test(text) || Number(/^(?:\u2139|#) pass (\d+)$/m.exec(text)?.[1]) !== passes.length) return false;
  const local = (path) => relative(dir, resolve(dir, path)).split(sep).join('/');
  const args = argv.filter((word, i) => i > 0 && word !== '--test' && word !== '--test-reporter' &&
    argv[i - 1] !== '--test-reporter' && !word.startsWith('--test-reporter='));
  const named = args.filter((word) => !word.startsWith('-')).map(local);
  const at = argv.findIndex((word) => word.startsWith('--test-name-pattern'));
  const pattern = at < 0 ? null : argv[at].split(/=(.*)/s)[1] ?? argv[at + 1];
  return passes.every((name) => {
    if (!named.length && !pattern) return !args.length && discoveredEmpty(name, dir);
    // A test may carry the name of a file it is about.
    if (named.length ? !named.includes(local(name)) : !pattern || name.includes(pattern)) return false;
    const source = read(resolve(dir, name));
    if (source === null) return false;
    const code = source.replace(/\/\*[\s\S]*?\*\/|(?<![:'"`\w])\/\/[^\n]*/g, '');
    const filtered = at >= 0 || argv.some(arg => /^--test-(?:only|skip-pattern)(?:=|$)/.test(arg));
    // A test whose written title is the file's own name did run. Registered under any other name, none did.
    const own = !filtered && [...code.matchAll(/(?<![.\w])(?:test|it|describe|suite)(?:\.\w+)?\s*\(\s*(['"`])([^\n]*?)\1/g)].some(match => match[2] === name);
    return !code.trim() || (!own && /['"]node:test['"]/.test(code) && CALLS_TEST.test(code));
  });
}

// Why a command that exited 0 proves nothing about the work, or null. `files: false` goes by what the
// runner itself says and leaves out the look into the files it named.
export function nothingRan(command, output, workspace = '.', { files = true, tapPass } = {}) {
  const script = scriptOf(command, workspace);
  if (script?.missing) return 'package.json에 그 스크립트가 없어(--if-present) 아무것도 돌지 않았다';
  const lines = script?.lines ?? [command];
  const commands = lines.flatMap((line) => parseCommands(line)).filter(({ argv }) => argv.length);
  const text = output.replace(/\x1b\[[\d;]*m/g, '').replaceAll('\r', '');
  const outer = parseCommands(command).filter(({ argv }) => argv.length && !constantResult(argv));
  if (outer.length === 1 && /(?:^|[^a-z])(?:tests?|check)(?![a-z])/i.test([command, ...lines].join('\n')) && /^g?make$/.test(commandName(outer[0].argv[0])) && text.trim().split('\n').every(line =>
    /^\s*(?:g?make(?:\[\d+\])?:\s*)?(?:.+ is up to date|Nothing to be done for .+)\.?\s*$/i.test(line))) {
    return 'Make 대상이 최신이라 실행한 검사가 없다';
  }
  const real = commands.filter(({ argv }) => !constantResult(argv));
  // Joined with another real command, the pass still says something about the work.
  if (real.length !== 1 || VIEWERS.has(commandName(real[0].argv[0])) || !TEST_COMMAND.test([command, ...lines].join('\n'))) return null;

  // A cargo test target with a harness of its own prints no result line cargo's would.
  const custom = (text.match(/^\s*(?:Running|Doc-tests) /gm) ?? []).length > (text.match(/^test result: /gm) ?? []).length && /^test result: /m.test(text);
  let dir = script?.dir ?? workspace;
  for (const { argv } of commands) if (argv[0] === 'cd' && argv[1]) dir = resolve(dir, argv[1]);
  const { argv } = real[0];
  const passed = commandName(argv[0]) === 'node' && argv.includes('--test') ? tapPass ?? nodePass(text) : undefined;
  const noPass = passed === undefined ? NO_TEST_RAN.test(text) && !TESTS_PASSED.test(text) && !custom : !passed;
  return noPass || (files && onlyEmptyFiles(argv, text, dir))
    ? '통과한 시험이 하나도 없다. 거르는 조건에 맞는 시험이 없거나 모두 건너뛰었다' : null;
}
