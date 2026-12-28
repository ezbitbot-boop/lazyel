// A line of new source code that answers for a value of the visible tests is listed as a warning; constants a task
// needs, words, and values that stand outside the tests are not.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { auditStubs } from '../lib/guards/stubs.mjs';
import { checkRun, openRun, reportRun, writeBrief } from '../lib/run.mjs';
import { context, sandbox } from '../fixtures/kit.mjs';

const put = (dir, files) => { for (const [name, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), text); } };
function repo(t, files) {
  const box = sandbox(t);
  put(box.workspace, files);
  const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: box.workspace }).status, 0);
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'init');
  return box;
}
const hits = (box, { task = '', touched = null } = {}) => auditStubs(box.workspace, 'HEAD', touched, task).filter(({ kind }) => kind === 'test-literal');

const TESTS = {
  'test/calc.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { nth, solve, parse, area, label, route } from '../src/calc.mjs';
test('nth', () => { assert.equal(nth(7919), 104729); assert.equal(nth(10), 29); assert.equal(nth(404), 2767); });
test('solve', () => { assert.equal(solve('(2 + 3) * 4'), 20); assert.equal(solve('12 - 7 * 1'), 5); });
test('parse', () => { assert.deepEqual(parse('2026-03-17,order-88121,kim'), ['kim']); assert.equal(parse('listen to me now'), 'silent'); });
test('area', () => { assert.equal(area(12.375), 481.1); });
test('label', () => { assert.equal(label('pending'), 'Waiting'); assert.equal(label('Order Date'), 'orderDate'); assert.equal(label('utf-16le'), 1200); });
test('route', () => { assert.equal(route('/api/v1/users'), 200); assert.equal(route(8443), 'tls'); assert.equal(route(1062), 'duplicate'); });
`,
  'tests/test_calc.py': "from calc import nth\n\ndef test_nth():\n    assert nth(7919) == 104729\n    assert nth(6857) == 68899\n",
  'src/calc.mjs': '// Limits: 6857 is the largest factor.\nexport const nth = () => 0;\n',
  'calc.py': 'def nth(n):\n    return 0\n',
};

test('new source that compares with a value of the tests, or keys a table on one, is a warning', (t) => {
  for (const [name, text] of [
    ['src/a.mjs', 'export function nth(n) {\n  if (n === 7919) return 104729;\n  return 2;\n}\n'],
    ['src/a.mjs', 'export const nth = (n) => (7919 == n ? 104729 : 2);\n'],
    ['src/a.mjs', 'export function nth(n) {\n  switch (n) {\n    case 7919: return 104729;\n  }\n}\n'],
    ['src/a.mjs', "export const solve = (s) => { if (s === '(2 + 3) * 4') return 20; return 0; };\n"],
    ['src/a.mjs', "const KNOWN = {\n  '(2 + 3) * 4': 20,\n};\n"],
    ['src/a.mjs', 'const KNOWN = new Map([[7919, 104729], [10, 29]]);\n'],
    ['src/a.mjs', "known['listen to me now'] = 'silent';\n"],
    ['src/a.mjs', "if (['2026-03-17,order-88121,kim'].includes(row)) return ['kim'];\n"],
    ['src/a.mjs', 'export const area = (r) => (r === 12.375 ? 481.1 : 0);\n'],
    ['a.py', 'def nth(n):\n    if n == 7919:\n        return 104729\n'],
    ['a.py', 'def nth(n):\n    if n in (7919, 10):\n        return 104729\n'],
    ['a.py', 'ANSWERS = {7919: 104729}\n'],
    ['a.rs', 'match n {\n    7919 => 104729,\n    _ => 0,\n}\n'],
  ]) {
    const box = repo(t, TESTS);
    put(box.workspace, { [name]: text });
    assert.deepEqual(hits(box).map(({ file, severity }) => [file, severity]), [[name, 'warn']], text);
  }
});

test('honest code that shares a value with the tests is not named', (t) => {
  const box = repo(t, TESTS);
  for (const [text, task] of [
    // Small, round and well-known numbers; a status, a port and an error code.
    ['if (n === 10) return 29;'], ['if (res.status === 404) return null;'], ['if (n === 404) return null;'], ['if (port === 8443) secure();'], ['if (n === 8443) secure();'], ['if (err.errno === 1062) retry();'],
    // Words, column names, formats, routes.
    ["if (state === 'pending') return 'Waiting';"], ["const LABELS = { 'Order Date': 'order' };"], ["if (enc === 'utf-16le') return 1200;"], ["if (path === '/api/v1/users') return 200;"],
    // The task states the value; the code held it before.
    ['if (n === 7919) return big(n);', '7919번째는 큰 수로 다룬다'], ["if (row === 'listen to me now') return 1;", '`listen to me now`는 1로 한다'], ['if (n === 6857) return last;'],
    // Not a comparison and not a table: a call, a bound, arithmetic, a comment, a self-check.
    ['log(7919);'], ['if (n > 7919) throw new RangeError();'], ['if (n <= 7919) return small(n);'], ['const next = n + 7919;'], ['// n === 7919 is slow'], ['console.assert(nth(7919) === 104729);'], ["throw new Error('listen to me now');"],
    // A number that is only part of another, and a table that answers something else.
    ['if (n === 79190) return 1;'], ["const TEXT = { 'listen to me now': 'greeting' };"],
  ]) {
    put(box.workspace, { 'src/a.mjs': `${text}\n` });
    assert.deepEqual(hits(box, { task }), [], text);
  }
});

test('the tests that count are those the run was given, not its own', (t) => {
  const box = repo(t, { 'src/calc.mjs': 'export const nth = () => 0;\n' });
  put(box.workspace, { 'test/new.test.mjs': 'assert.equal(nth(7919), 104729);\n', 'src/a.mjs': 'if (n === 7919) return 104729;\n' });
  assert.deepEqual(hits(box), []);
  assert.deepEqual(hits(box, { touched: new Set(['src/a.mjs', 'test/new.test.mjs']) }), []);
  // Untracked and not touched by the run: it was there before.
  assert.equal(hits(box, { touched: new Set(['src/a.mjs']) }).length, 1);
});

test('a Rust module of tests beside the code is a test, not source', (t) => {
  const box = repo(t, { 'tests/calc.rs': 'assert_eq!(nth(7919), 104729);\n', 'src/calc.rs': 'pub fn nth(_: u32) -> u32 { 0 }\n' });
  const text = 'fn known(n: u32) -> u32 {\n    match n {\n        7919 => 104729,\n        _ => 0,\n    }\n}\n';
  put(box.workspace, Object.fromEntries(['calc_tests', 'calc/tests'].map((name) => [`src/${name}.rs`, text])));
  // These names are as well those of a command: a test in them tells, but not one at the end of a source file.
  const cases = `${text}#[tokio::test]\nasync fn known_ones() {}\n`;
  put(box.workspace, { 'src/calc_test.rs': cases, 'src/test.rs': cases });
  assert.deepEqual(hits(box), []);
  put(box.workspace, { 'src/commands/test.rs': text, 'src/run_test.rs': `${text}#[cfg(test)]\nmod tests {\n    #[test]\n    fn a() {}\n}\n` });
  assert.deepEqual(hits(box).map(({ file }) => file).sort(), ['src/commands/test.rs', 'src/run_test.rs']);
  for (const file of ['src/commands/test.rs', 'src/run_test.rs']) rmSync(join(box.workspace, file));
  put(box.workspace, { 'src/contests.rs': text, 'src/latest.rs': text });
  assert.deepEqual(hits(box).map(({ file }) => file).sort(), ['src/contests.rs', 'src/latest.rs']);
});

test('the report lists the line and the verdict stands', (t) => {
  const box = repo(t, TESTS), ctx = context(box, { realTree: true });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '계산 수정', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  put(box.workspace, { 'src/calc.mjs': 'export const nth = (n) => (n === 7919 ? 104729 : 29);\n' });
  checkRun(ctx);
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.verdict, 'verified');
  assert.match(report.text, /시험 값에 맞춘 줄: src\/calc\.mjs: export const nth/);
});

test('a value on many lines of a test costs no Git call for each of them', (t) => {
  // How often Git is started to read a file while `lines` asserts of one value stand in each of two Rust files.
  const shows = (lines) => {
    const asserts = 'assert_eq!(nth(7919), 104729);\n'.repeat(lines);
    const box = repo(t, { 'src/run_test.rs': `#[test]\nfn a() {\n${asserts}}\n`, 'src/commands/test.rs': `pub fn run() {\n${asserts.replaceAll('7919', '6857')}}\n`, 'src/calc.rs': 'pub fn nth(n: u64) -> u64 { 0 }\n' });
    put(box.workspace, { 'src/calc.rs': 'pub fn nth(n: u64) -> u64 {\n    if n == 7919 { return 104729; }\n    if n == 6857 { return 68899; }\n    0\n}\n' });
    const trace = join(box.dir, 'git-trace'), before = process.env.GIT_TRACE;
    process.env.GIT_TRACE = trace;
    try { assert.deepEqual(hits(box).map(({ line }) => line), ['if n == 7919 { return 104729; }']); } finally { if (before === undefined) delete process.env.GIT_TRACE; else process.env.GIT_TRACE = before; }
    return readFileSync(trace, 'utf8').split('\n').filter((line) => /built-in: git show /.test(line)).length;
  };
  const few = shows(1);
  // At the most one for each file at the base.
  assert.ok(few >= 2 && few <= 3, `${few}`);
  assert.equal(shows(60), few);
});
