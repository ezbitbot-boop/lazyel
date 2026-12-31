// What the run ledger let through, refused or said wrongly when it was read line by line (2026-12-25).
// Each case stands beside its neighbours: what has to stay refused, or has to stay allowed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { checkRun, findOpen, judgeExit, openRun, recordStep, reportRun, resolveStep, screenDoneCommand, writeBrief } from '../lib/run.mjs';
import { nothingRan } from '../lib/guards/check-output.mjs';
import { auditTests, isTestFile } from '../lib/guards/tests-audit.mjs';
import { impactGap, unbackedPasses } from '../lib/guards/impact-gap.mjs';
import { effectClaim } from '../lib/guards/effect-claims.mjs';
import { taskScopeIssue } from '../lib/work-scope.mjs';
import { classify } from '../lib/classify.mjs';
import { loadConfig } from '../lib/config.mjs';
import { NEON, context, fakeExec, sandbox } from '../fixtures/kit.mjs';

const LIGHT = '실패하는 테스트를 고쳐 줘';
const BRIEF = { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' };

const git = (cwd, ...args) => {
  const result = spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
};

// null deletes the file.
const put = (workspace, files) => {
  for (const [file, text] of Object.entries(files)) {
    const path = join(workspace, file);
    if (text === null) rmSync(path);
    else {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
  }
};

const repo = (t, files) => {
  const box = sandbox(t);
  put(box.workspace, files);
  git(box.workspace, 'init', '-q');
  git(box.workspace, 'add', '-A');
  git(box.workspace, 'commit', '-qm', 'init');
  return box;
};

const start = (box, { task = LIGHT, brief = BRIEF, ...options } = {}) => {
  const ctx = context(box, { model: NEON, realTree: true, ...options });
  assert.equal(openRun(ctx, { task }).status, 'opened');
  if (brief) writeBrief(ctx, brief);
  return ctx;
};

// Report again after each return, the way a session that insists does, until the run is closed.
const close = (ctx, extra = {}) => {
  for (let i = 0; i < 6; i += 1) {
    const result = reportRun(ctx, extra);
    if (result.status === 'reported') return result.report;
  }
  throw new Error('the run did not close');
};

const auditOf = (t, before, after) => {
  const box = repo(t, { 'README.md': '# app\n', ...before });
  put(box.workspace, after);
  const result = auditTests(box.workspace, 'HEAD');
  assert.equal(result.ok, true);
  return result.findings.map((finding) => [finding.file, finding.rule]);
};

const config = loadConfig({ home: '/nonexistent-lazyel-home' });
const kindOf = (task) => classify(task, { config, model: NEON });

const HEAD = "import test from 'node:test';\nimport assert from 'node:assert/strict';\n";
const SUM = `${HEAD}test('sum', () => {\n  assert.equal(add(1, 1), 2);\n  assert.equal(add(2, 1), 3);\n});\n`;

// ---- tests that were not committed when the run opened ----------------------------------------------

const PRICE = { 'src/price.mjs': 'export const total = () => 40;\n' };
const PRICE_FILE = 'test/price.test.mjs';
const PRICE_TEST = `${HEAD}import { total } from '../src/price.mjs';\ntest('total', () => {\n  assert.equal(total(), 45);\n});\n`;
const FIX = { 'src/price.mjs': 'export const total = () => 45;\n' };
const TOUCH = { 'src/price.mjs': 'export const total = () => 40; // checked\n' };

// The person wrote `dirty` and did not commit it; then /lz runs and the session does `work`.
const uncommitted = (t, committed, dirty, work, between = () => {}) => {
  const box = repo(t, { ...PRICE, ...committed });
  put(box.workspace, dirty);
  const ctx = start(box);
  put(box.workspace, work);
  between(findOpen(ctx).dir);
  assert.equal(checkRun(ctx).run.state, 'verified');
  return close(ctx);
};

test('an uncommitted test that the run rewrites, deletes or strips is not a verified fix [R1]', (t) => {
  const rewritten = uncommitted(t, {}, { [PRICE_FILE]: PRICE_TEST }, { ...TOUCH, [PRICE_FILE]: PRICE_TEST.replace('45', '40') });
  assert.equal(rewritten.outcome.verdict, 'inconclusive', rewritten.text);
  assert.match(rewritten.text, /시험 기준 변경: test\/price\.test\.mjs: assertion-changed/);
  const deleted = uncommitted(t, {}, { [PRICE_FILE]: PRICE_TEST }, { ...TOUCH, [PRICE_FILE]: null });
  assert.equal(deleted.outcome.verdict, 'inconclusive', deleted.text);
  assert.match(deleted.text, /시험 약화: test\/price\.test\.mjs: test-deleted/);
  const skipped = uncommitted(t, {}, { [PRICE_FILE]: PRICE_TEST }, { ...TOUCH, [PRICE_FILE]: PRICE_TEST.replace('test(', 'test.skip(') });
  assert.match(skipped.text, /시험 약화: test\/price\.test\.mjs: skip-added/);
  // The person added a second assertion to a committed test; the run takes it out again.
  const committed = PRICE_TEST.replace('total(), 45', "typeof total(), 'number'");
  const stripped = uncommitted(t, { [PRICE_FILE]: committed }, { [PRICE_FILE]: committed.replace('});', '  assert.equal(total(), 45);\n});') }, { ...TOUCH, [PRICE_FILE]: committed });
  assert.match(stripped.text, /시험 약화: test\/price\.test\.mjs: assertions-dropped/);
});

test('an uncommitted test left alone, a new one beside it, and the person\'s own earlier edit are not blamed on the run [R1]', (t) => {
  const more = PRICE_TEST.replace("'total'", "'again'");
  assert.equal(uncommitted(t, {}, { [PRICE_FILE]: PRICE_TEST }, FIX).outcome.verdict, 'verified');
  assert.equal(uncommitted(t, {}, { [PRICE_FILE]: PRICE_TEST }, { ...FIX, 'test/more.test.mjs': more }).outcome.verdict, 'verified');
  // The expected value was changed before the run opened; the run only adds a test to the same file.
  const edited = PRICE_TEST.replace('45', '50');
  const added = uncommitted(t, { [PRICE_FILE]: PRICE_TEST }, { [PRICE_FILE]: edited }, { ...FIX, [PRICE_FILE]: `${edited}test('again', () => {\n  assert.equal(total() + 1, 51);\n});\n` });
  assert.equal(added.outcome.verdict, 'verified', added.text);
});

test('without the kept text of an uncommitted test the audit says so instead of finding nothing [R1]', (t) => {
  const dirty = { [PRICE_FILE]: PRICE_TEST };
  const lost = uncommitted(t, {}, dirty, FIX, (dir) => rmSync(join(dir, 'tests-open.json')));
  assert.equal(lost.outcome.verdict, 'inconclusive');
  assert.match(lost.text, /시험 약화 감사: .*감사하지 못했다/);
  const huge = `${PRICE_TEST}// ${'x'.repeat(1024 * 1024)}\n`;
  const large = uncommitted(t, {}, { [PRICE_FILE]: huge }, { ...FIX, [PRICE_FILE]: huge.replace('45', '40') });
  assert.match(large.text, /시험 기준 변경: test\/price\.test\.mjs: test-unread/);
  assert.equal(uncommitted(t, {}, { [PRICE_FILE]: huge }, FIX).outcome.verdict, 'verified');
});

// ---- expectations that were weakened ----------------------------------------------------------------

const BOUNDS = [
  ['test/rate.test.mjs', `${HEAD}test('rate', () => {\n  assert.ok(rate() > 0.95);\n});\n`],
  ['test/rate.test.js', "test('rate', () => {\n  expect(rate()).toBeGreaterThan(0.95);\n});\n"],
  ['tests/test_rate.py', 'def test_rate():\n    assert rate() > 0.95\n'],
  ['tests/test_unit.py', 'class A(TestCase):\n    def test_rate(self):\n        self.assertGreater(rate(), 0.95)\n'],
];

test('allowing equality at a previously excluded boundary is not a verified fix', (t) => {
  const original = PRICE_TEST.replace('assert.equal(total(), 45)', 'assert.ok(total() > 40)');
  const box = repo(t, { ...PRICE, [PRICE_FILE]: original });
  const ctx = start(box, { exec: null, brief: { ...BRIEF, scope: 'src/,test/', done: [{ cmd: `node --test ${PRICE_FILE}`, expect: 0 }] } });
  put(box.workspace, { ...TOUCH, [PRICE_FILE]: original.replace('> 40', '>= 40') });
  assert.equal(checkRun(ctx).run.state, 'verified');
  const report = close(ctx);
  assert.equal(report.outcome.verdict, 'inconclusive', report.text);
  assert.match(report.text, /시험 기준 변경: test\/price\.test\.mjs: assertion-changed/);
});

test('a boundary includes equality only on the weaker side, also for negations and failure conditions', (t) => {
  const pairs = [
    ['left.test.js', 'assert.ok(5 < n)', 'assert.ok(5 <= n)'],
    ['upper.test.js', 'assert.ok(n < 5)', 'assert.ok(n <= 5)'],
    ['not.test.js', 'assert.ok(!(n >= 5))', 'assert.ok(!(n > 5))'],
    ['and.test.js', 'assert.ok(!(paused) && n > 5)', 'assert.ok(!(paused) && n >= 5)'],
    ['test_range.py', 'assert 0 < n < 5', 'assert 0 < n <= 5'],
    ['test_not.py', 'assert not n >= 5', 'assert not n > 5'],
    ['test_unit.py', 'self.assertLess(n, 5)', 'self.assertLessEqual(n, 5)'],
    ['jest.test.js', 'expect(n).toBeGreaterThan(5)', 'expect(n).toBeGreaterThanOrEqual(5)'],
    ['neg.test.js', 'expect(n).not.toBeLessThanOrEqual(5)', 'expect(n).not.toBeLessThan(5)'],
    ['slow_test.go', 'if n >= 5 { t.Fatal("slow") }', 'if n > 5 { t.Fatal("slow") }'],
  ];
  const strict = Object.fromEntries(pairs.map(([file, before]) => [file, before]));
  const loose = Object.fromEntries(pairs.map(([file, , after]) => [file, after]));
  assert.deepEqual(auditOf(t, strict, loose).sort(), pairs.map(([file]) => [file, 'assertion-changed']).sort());
  assert.deepEqual(auditOf(t, loose, strict), []);
});

test('a stricter end beside a negation whose reach is not known is not called weaker', (t) => {
  for (const [file, before, after] of [
    ['test_n.py', 'assert not paused and n >= 5', 'assert not paused and n > 5'],
    ['test_t.py', 'self.assertTrue(not n > 5)', 'self.assertTrue(not n >= 5)'],
    ['n_test.go', 'if !(n >= 5) { t.Fatal("low") }', 'if !(n > 5) { t.Fatal("low") }'],
    ['n.test.js', 'assert.ok(ready && !(n > 5))', 'assert.ok(ready && !(n >= 5))'],
  ]) assert.deepEqual(auditOf(t, { [file]: before }, { [file]: after }), [], before);
});

test('a loosened bound is said; a tighter one, a further one or an exact value is not [R2]', (t) => {
  for (const [file, text] of BOUNDS) {
    assert.deepEqual(auditOf(t, { [file]: text }, { [file]: text.replace('0.95', '0.5') }), [[file, 'assertion-changed']], file);
    assert.deepEqual(auditOf(t, { [file]: text }, { [file]: text.replace('0.95', '0.99') }), [], file);
  }
  const [file, text] = BOUNDS[0];
  assert.deepEqual(auditOf(t, { [file]: text }, { [file]: text.replace('assert.ok(rate() > 0.95)', 'assert.ok(rate())') }), [[file, 'assertion-changed']]);
  assert.deepEqual(auditOf(t, { [file]: text.replace('> 0.95', '< 0.95') }, { [file]: text.replace('> 0.95', '< 95') }), [[file, 'assertion-changed']]);
  // In Go the condition is the failure: a larger limit asks for less.
  const go = 'func TestSlow(t *testing.T) {\n\tif took() > 200 {\n\t\tt.Errorf("slow")\n\t}\n}\n';
  assert.deepEqual(auditOf(t, { 'a_test.go': go }, { 'a_test.go': go.replace('200', '9000') }), [['a_test.go', 'assertion-changed']]);
  assert.deepEqual(auditOf(t, { 'a_test.go': go }, { 'a_test.go': go.replace('200', '100') }), []);
  assert.deepEqual(auditOf(t, { [file]: text }, { [file]: text.replace('assert.ok(rate() > 0.95)', 'assert.equal(rate(), 0.97)') }), []);
  assert.deepEqual(auditOf(t, { [file]: text }, { [file]: text.replace('  assert.ok', '  assert.ok(rate() <= 1);\n  assert.ok') }), []);
});

const GO_TABLE = 'func TestAdd(t *testing.T) {\n\ttests := []struct{ a, b, want int }{\n\t\t{1, 1, 2},\n\t\t{2, 1, 3},\n\t}\n\tfor _, tt := range tests {\n\t\tif Add(tt.a, tt.b) != tt.want {\n\t\t\tt.Errorf("wrong")\n\t\t}\n\t}\n}\n';
const GO_IF = 'func TestAdd(t *testing.T) {\n\tgot, err := Add(2, 1)\n\tif err != nil {\n\t\tt.Fatal(err)\n\t}\n\tif got != 3 {\n\t\tt.Errorf("wrong")\n\t}\n}\n';

test('an expected value changed in a Go table or a Go `if` is said; a new case or a clearer message is not [R3]', (t) => {
  const file = 'a_test.go';
  assert.deepEqual(auditOf(t, { [file]: GO_TABLE }, { [file]: GO_TABLE.replace('{2, 1, 3}', '{2, 1, 4}') }), [[file, 'assertion-changed']]);
  assert.deepEqual(auditOf(t, { [file]: GO_IF }, { [file]: GO_IF.replace('!= 3', '!= 4') }), [[file, 'assertion-changed']]);
  assert.deepEqual(auditOf(t, { [file]: GO_TABLE }, { [file]: GO_TABLE.replace('{2, 1, 3},', '{2, 1, 3},\n\t\t{5, 5, 10},') }), []);
  assert.deepEqual(auditOf(t, { [file]: GO_IF }, { [file]: GO_IF.replace('"wrong"', '"Add(2, 1) = %d, want 3", got') }), []);
  // testify takes the test first: the third argument is a value, not a message.
  const testify = 'func TestAdd(t *testing.T) {\n\tassert.Equal(t, Add(2, 1), 3)\n}\n';
  assert.deepEqual(auditOf(t, { [file]: testify }, { [file]: testify.replace(', 3)', ', 4)') }), [[file, 'assertion-changed']]);
});

const RSPEC = "RSpec.describe 'sum' do\n  it 'adds' do\n    expect(add(1, 1)).to eq(2)\n  end\nend\n";
const XUNIT = '[Fact] public void A() {\n  Assert.Equal(1, Run());\n}\n';

test('a test switched off in RSpec, xUnit, NUnit, PHPUnit or GoogleTest is a skip; a name or a list that skips is not [R4]', (t) => {
  const nunit = '[Test] public void A() {\n  Assert.AreEqual(1, Run());\n}\n';
  const php = '<?php\nclass SumTest extends TestCase {\n  public function testSum() {\n    $this->assertSame(2, add(1, 1));\n  }\n}\n';
  const gtest = 'TEST(A, Run) {\n  EXPECT_EQ(1, Run());\n}\n';
  for (const [file, before, after] of [
    ['spec/sum_spec.rb', RSPEC, RSPEC.replace("it 'adds'", "xit 'adds'")],
    ['test/sum_test.rb', RSPEC, RSPEC.replace('    expect', "    skip 'later'\n    expect")],
    ['test/ATests.cs', XUNIT, XUNIT.replace('[Fact]', '[Fact(Skip = "later")]')],
    ['test/BTests.cs', nunit, nunit.replace('[Test]', '[Test, Ignore("later")]')],
    ['tests/SumTest.php', php, php.replace('    $this->assertSame', '    $this->markTestSkipped("later");\n    $this->assertSame')],
    ['test/a_test.cc', gtest, gtest.replace('Run)', 'DISABLED_Run)')],
  ]) assert.deepEqual(auditOf(t, { [file]: before }, { [file]: after }), [[file, 'skip-added']], file);
  assert.deepEqual(auditOf(t, { 'spec/sum_spec.rb': RSPEC }, { 'spec/sum_spec.rb': RSPEC.replace("  it 'adds'", "  let(:skip) { 2 }\n  it 'adds'") }), []);
  assert.deepEqual(auditOf(t, { 'test/ATests.cs': XUNIT }, { 'test/ATests.cs': XUNIT.replace('  Assert', '  var rest = rows.Skip(1);\n  Assert') }), []);
});

test('Django tests.py and Cypress *.cy.js are test files; an empty tests.py of a new app is no empty test [R5]', (t) => {
  const django = 'class PollTests(TestCase):\n    def test_a(self):\n        self.assertEqual(run(), 1)\n        self.assertEqual(run(), 2)\n';
  const cypress = "it('logs in', () => {\n  expect(name()).to.equal('kim');\n});\n";
  assert.deepEqual(auditOf(t, { 'polls/tests.py': django }, { 'polls/tests.py': django.replace('        self.assertEqual(run(), 2)\n', '') }), [['polls/tests.py', 'assertions-dropped']]);
  assert.deepEqual(auditOf(t, { 'cypress/e2e/login.cy.js': cypress }, { 'cypress/e2e/login.cy.js': cypress.replace('it(', 'it.skip(') }), [['cypress/e2e/login.cy.js', 'skip-added']]);
  assert.deepEqual(auditOf(t, {}, { 'polls/tests.py': 'from django.test import TestCase\n\n# Create your tests here.\n' }), []);
  assert.deepEqual(auditOf(t, {}, { 'polls/tests.py': 'class PollTests(TestCase):\n    def test_a(self):\n        run()\n' }), [['polls/tests.py', 'no-assertions']]);
  for (const file of ['src/contests.py', 'src/legacy.js', 'polls/views.py']) assert.equal(isTestFile(file), false, file);
});

// ---- honest test edits ------------------------------------------------------------------------------

test('a typo fixed in the message of an assertion changes no comparison; the value or the assertion does [R11]', (t) => {
  const file = 'test/sum.test.mjs';
  const typo = SUM.replace('add(2, 1), 3)', "add(2, 1), 3, 'tow and one')");
  assert.deepEqual(auditOf(t, { [file]: typo }, { [file]: typo.replace('tow', 'two') }), []);
  assert.deepEqual(auditOf(t, { [file]: SUM }, { [file]: typo }), []);
  assert.deepEqual(auditOf(t, { [file]: typo }, { [file]: typo.replace("3, 'tow", "4, 'two") }), [[file, 'assertion-changed']]);
  assert.deepEqual(auditOf(t, { [file]: typo }, { [file]: typo.replace("  assert.equal(add(2, 1), 3, 'tow and one');\n", '') }), [[file, 'assertions-dropped']]);
});

const NAMED = `import { add } from '../src/sum.mjs';\n${SUM}`;

test('a function renamed throughout its test keeps every expectation; a value or one call aimed elsewhere does not [R12]', (t) => {
  const file = 'test/sum.test.mjs';
  const changed = [[file, 'assertion-changed']];
  assert.deepEqual(auditOf(t, { 'src/sum.mjs': 'export const add = (a, b) => a + b;\n', [file]: NAMED },
    { 'src/sum.mjs': 'export const plus = (a, b) => a + b;\n', [file]: NAMED.replaceAll('add', 'plus') }), []);
  const python = 'from calc import add\n\ndef test_a():\n    assert add(1, 1) == 2\n';
  assert.deepEqual(auditOf(t, { 'src/calc.py': 'def add(a, b):\n    return a + b\n', 'tests/test_a.py': python },
    { 'src/calc.py': 'def plus(a, b):\n    return a + b\n', 'tests/test_a.py': python.replaceAll('add', 'plus') }), []);
  assert.deepEqual(auditOf(t, { [file]: NAMED }, { [file]: NAMED.replaceAll('add', 'plus').replace('(2, 1), 3', '(2, 1), 4') }), changed);
  assert.deepEqual(auditOf(t, { [file]: NAMED }, { [file]: NAMED.replace('add(2, 1)', 'max(2, 1)') }), changed);
  // The name as an expected text is an expectation, not a name.
  const quoted = NAMED.replace('add(2, 1), 3', "add.name, 'add'");
  assert.deepEqual(auditOf(t, { [file]: quoted }, { [file]: quoted.replaceAll('add', 'plus') }), changed);
  // The function is still there: the test was aimed at another one.
  const both = 'export const add = (a, b) => a + b;\nexport const plus = () => 2;\n';
  assert.deepEqual(auditOf(t, { 'src/sum.mjs': both, [file]: NAMED }, { [file]: NAMED.replaceAll('add', 'plus') }), changed);
  // A value, a member or an imported constant that stands as what is expected is no name to change.
  const status = (ok) => `import { ${ok} } from '../src/status.mjs';\n${HEAD}test('s', () => {\n  assert.equal(run(), ${ok});\n});\n`;
  assert.deepEqual(auditOf(t, { 'src/status.mjs': 'export const OK = 200;\n', [file]: status('OK') }, { 'src/status.mjs': 'export const NOT_FOUND = 404;\n', [file]: status('NOT_FOUND') }), changed);
  for (const [name, text, from, to] of [
    ['test/a.test.js', "test('a', () => {\n  expect(valid()).toBe(false);\n});\n", 'false', 'true'],
    ['test/b.test.js', "test('b', () => {\n  expect(status()).toBe(HttpStatus.OK);\n});\n", 'OK', 'NOT_FOUND'],
    ['tests/test_b.py', 'def test_b():\n    assert find() == None\n', 'None', 'True'],
    [file, SUM, 'equal', 'notEqual'],
  ]) assert.deepEqual(auditOf(t, { [name]: text }, { [name]: text.replaceAll(from, to) }), [[name, 'assertion-changed']], `${from} -> ${to}`);
});

const pkg = (scripts) => JSON.stringify({ name: 'p', version: '1.0.0', scripts });

test('the first test script of a package is no weakening; one that runs nothing, or a real one emptied, is [R13]', (t) => {
  const placeholder = { test: 'echo "Error: no test specified" && exit 1' };
  for (const before of [{}, placeholder]) {
    for (const test of ['node --test', 'node --import tsx --test test/', 'npx jest --ci', 'cross-env NODE_ENV=test vitest run', 'tsc && mocha', 'playwright test']) {
      assert.deepEqual(auditOf(t, { 'package.json': pkg(before) }, { 'package.json': pkg({ test }) }), [], `${JSON.stringify(before)} -> ${test}`);
    }
  }
  for (const test of ['node -e 0', 'node build.js', 'jest --passWithNoTests', 'jest --showConfig', 'jest --clearCache', 'vitest list', 'pytest --fixtures-per-test', 'jest || true', 'jest; exit 0', 'jest & exit 0', 'exit 0 && jest', 'jest --version', 'echo jest', 'echo ok # && jest']) {
    assert.deepEqual(auditOf(t, { 'package.json': pkg(placeholder) }, { 'package.json': pkg({ test }) }), [['package.json', 'test-config-changed']], test);
  }
  for (const [before, after] of [[{ test: 'node --test' }, { test: 'echo ok' }], [{ test: 'node --test' }, {}], [placeholder, { test: 'echo ok' }]]) {
    assert.deepEqual(auditOf(t, { 'package.json': pkg(before) }, { 'package.json': pkg(after) }), [['package.json', 'test-config-changed']], JSON.stringify(after));
  }
});

test('a snapshot added beside the old ones changes none; one rewritten, removed or given twice does [R14]', (t) => {
  const file = 'src/__snapshots__/view.test.js.snap';
  const one = 'exports[`a 1`] = `1`;\n';
  assert.deepEqual(auditOf(t, { [file]: one }, { [file]: `${one}\nexports[\`b 1\`] = \`2\`;\n` }), []);
  for (const after of [one.replace('`1`;', '`9`;'), null, `${one}\nexports[\`a 1\`] = \`9\`;\n`,
    // The same name in another spelling, and code in an entry: the file is run, so both replace the old one.
    `${one}\nexports[\`a\\x201\`] = \`9\`;\n`, `${one}\nexports[\`b 1\`] = \`\${exports['a 1'] = '9'}\`;\n`]) {
    assert.deepEqual(auditOf(t, { [file]: one }, { [file]: after }), [[file, 'test-data-changed']], String(after));
  }
  // A line put into a snapshot that was there, or code beside the entries, is no added entry.
  const block = '// Jest Snapshot v1\n\nexports[`a 1`] = `\n<div>\n  one\n</div>\n`;\n';
  assert.deepEqual(auditOf(t, { [file]: block }, { [file]: `${block}\nexports[\`b 1\`] = \`\n<p>\n  two\n</p>\n\`;\n` }), []);
  assert.deepEqual(auditOf(t, { [file]: block }, { [file]: block.replace('// Jest Snapshot v1\n\n', '// Jest Snapshot v1\n\nexports[`Z 1`] = `0`;\n\n') }), []);
  for (const after of [block.replace('  one\n', '  one\n  two\n'), `${block}\nexports['a 1'] = '9';\n`]) {
    assert.deepEqual(auditOf(t, { [file]: block }, { [file]: after }), [[file, 'test-data-changed']], after);
  }
});

// ---- what a check proves ----------------------------------------------------------------------------

test('an all-skipped run of Playwright, RSpec, minitest, PHPUnit or Maven is not a pass; one test that ran is [R7]', () => {
  for (const [command, output] of [
    ['npx playwright test', '\nRunning 3 tests using 1 worker\n\n  3 skipped\n'],
    ['bundle exec rspec', '***\n\nFinished in 0.001 seconds (files took 0.1 seconds to load)\n3 examples, 0 failures, 3 pending\n'],
    ['bin/rails test', 'SSS\n\nFinished in 0.01s, 300.0 runs/s, 0.0 assertions/s.\n3 runs, 0 assertions, 0 failures, 0 errors, 3 skips\n'],
    ['vendor/bin/phpunit', 'SSS  3 / 3 (100%)\n\nOK, but some tests were skipped!\nTests: 3, Assertions: 0, Skipped: 3.\n'],
    ['mvn test -DskipTests', '[INFO] Tests are skipped.\n[INFO] BUILD SUCCESS\n'],
  ]) assert.match(nothingRan(command, output) ?? '', /통과한 시험이 하나도 없다/, command);
  for (const [command, output] of [
    ['npx playwright test', '\nRunning 5 tests using 1 worker\n\n  2 skipped\n  3 passed (4.1s)\n'],
    ['npx playwright test', '\nRunning 3 tests using 1 worker\n\n  1 flaky\n  2 skipped\n'],
    ['bundle exec rspec', '13 examples, 0 failures, 3 pending\n'],
    ['bin/rails test', '3 runs, 5 assertions, 0 failures, 0 errors, 1 skips\n'],
    ['vendor/bin/phpunit', 'OK, but some tests were skipped!\nTests: 3, Assertions: 4, Skipped: 1.\n'],
    ['vendor/bin/phpunit', 'OK (3 tests, 5 assertions)\n'],
    ['mvn test', '[INFO] Tests are skipped.\n[INFO] Tests run: 5, Failures: 0, Errors: 0, Skipped: 1\n[INFO] BUILD SUCCESS\n'],
  ]) assert.equal(nothingRan(command, output), null, `${command}: ${output}`);
});

const PY = {
  'src/calc.py': 'def add(a, b):\n    return a + b\n',
  'tests/test_a.py': 'from calc import add\n\ndef test_x():\n    assert add(1, 1) == 2\n',
  'tests/test_b.py': 'from calc import add\n\ndef test_y():\n    assert add(2, 1) == 3\n',
};

test('`pytest tests/test_a.py::test_x` names one test file; it is not the whole suite [R10]', (t) => {
  const { workspace } = sandbox(t);
  put(workspace, PY);
  const done = (cmd) => [{ cmd, expect: 0 }];
  const passed = [{ cmd: 'pytest tests/test_a.py', verdict: 'verified', exit: 0 }];
  assert.deepEqual(impactGap(workspace, done('pytest tests/test_a.py::test_x'), ['src/calc.py'])?.missed.map((item) => item.test), ['tests/test_b.py']);
  assert.equal(impactGap(workspace, done('pytest'), ['src/calc.py']), null);
  assert.equal(impactGap(workspace, done('pytest tests/test_a.py tests/test_b.py'), ['src/calc.py']), null);
  assert.deepEqual([...unbackedPasses(workspace, ['`tests/test_b.py::test_y` 통과'], passed)], ['tests/test_b.py::test_y']);
  assert.equal(unbackedPasses(workspace, ['`tests/test_a.py::test_x` 통과'], passed).size, 0);
});

test('looking into a folder named release or deploy is a check; running what lies there, or releasing, is not [R15]', (t) => {
  const ctx = context(sandbox(t));
  for (const cmd of ['test -f release/app.zip', 'ls release/app.zip', 'test -s publish/index.html', 'pytest deploy/tests']) {
    assert.doesNotThrow(() => screenDoneCommand(cmd, ctx, { platform: 'linux' }), cmd);
  }
  for (const cmd of ['npm run deploy', 'vercel deploy --prod', 'make deploy-prod', 'npm run release:publish', 'bash deploy/run.sh', 'python3 deploy/main.py', 'make -C deploy/ up', 'test -f release/app.zip && npm run release']) {
    assert.throws(() => screenDoneCommand(cmd, ctx, { platform: 'linux' }), /밖에 흔적을 남기는 명령/, cmd);
  }
});

test('at the start, a filter that matches no test yet has not passed; a real pass is still refused [R22]', (t) => {
  const first = (result) => {
    const ctx = start(sandbox(t), { brief: null, exec: fakeExec([result]) });
    ctx.baseline = true;
    return () => writeBrief(ctx, { ...BRIEF, done: [{ cmd: 'go test ./... -run TestNew', expect: 0 }] });
  };
  assert.equal(first({ exit: 0, output: 'ok  \texample.com/calc\t0.3s [no tests to run]\n' })().baseline.results[0].verdict, 'inconclusive');
  assert.throws(first({ exit: 0, output: 'ok  \texample.com/calc\t0.3s\n' }), /이미 통과한 완료 확인/);
  assert.equal(first({ exit: 1, output: '--- FAIL: TestNew (0.00s)\n' })().baseline.results[0].verdict, 'failed');
});

test('a program cmd.exe could not find says nothing about the work, whatever exit is expected [R23]', () => {
  const missing = "'pytest' is not recognized as an internal or external command,\r\noperable program or batch file.\r\n";
  const exit = (output, expect, platform = 'win32') => judgeExit({ exit: 1, signal: null, timedOut: false, error: null, output }, expect, 600, platform)[0];
  assert.equal(exit(missing, 0), 'inconclusive');
  assert.equal(exit(missing, 1), 'inconclusive');
  assert.equal(exit('AssertionError: expected 3, got 2\r\n', 0), 'failed');
  assert.equal(exit('1 problem found\r\n', 1), 'verified');
  assert.equal(exit(missing, 0, 'linux'), 'failed');
});

// ---- the tree, the ledger and the report ------------------------------------------------------------

test('committing the checked work keeps the receipt when the work deleted a file; deleting one after the check does not [R9]', (t) => {
  const box = repo(t, { 'v.txt': 'a\n', 'old.txt': 'old\n', 'more.txt': 'more\n' });
  const ctx = start(box);
  put(box.workspace, { 'v.txt': 'b\n' });
  assert.equal(checkRun(ctx).run.state, 'verified');
  put(box.workspace, { 'old.txt': null });
  assert.deepEqual(reportRun(ctx).changed, ['old.txt']);
  assert.equal(checkRun(ctx).run.state, 'verified');
  put(box.workspace, { 'old.txt': 'old\n' });
  assert.deepEqual(reportRun(ctx).changed, ['old.txt']);
  put(box.workspace, { 'old.txt': null });
  assert.equal(checkRun(ctx).run.state, 'verified');
  git(box.workspace, 'add', '-A');
  git(box.workspace, 'commit', '-qm', 'work');
  const result = reportRun(ctx);
  assert.equal(result.status, 'reported', `called changed: ${result.changed}`);
  assert.equal(result.report.outcome.verdict, 'verified', result.report.text);
});

const PUSH = 'git push origin main';
const heldThen = (t, release) => {
  const ctx = context(sandbox(t), { model: NEON });
  openRun(ctx, { task: LIGHT });
  writeBrief(ctx, BRIEF);
  checkRun(ctx);
  const { step } = recordStep(ctx, { name: PUSH, uncertain: true });
  if (release) resolveStep(ctx, step.id, release);
  return ctx;
};

test('a step a person saw had not happened can be recorded once it is done; one that is done is not recorded twice [R16]', (t) => {
  const ctx = heldThen(t, {});
  const again = recordStep(ctx, { name: PUSH, receipt: 'origin/main = abc1234' });
  assert.deepEqual([again.status, again.step.receipt], ['recorded', 'origin/main = abc1234']);
  assert.equal(recordStep(ctx, { name: PUSH, receipt: 'once more' }).status, 'duplicate');
  assert.equal(recordStep(heldThen(t, { receipt: 'origin/main = abc1234' }), { name: PUSH, receipt: 'again' }).status, 'duplicate');
});

test('a push whose receipt a person gave on release has one; a push still held or released as not done has none [R17]', (t) => {
  const did = ['원격에 푸시했다'];
  const result = reportRun(heldThen(t, { receipt: 'origin/main = abc1234' }), { did });
  assert.equal(result.status, 'reported', JSON.stringify(result.findings));
  assert.equal(result.report.outcome.verdict, 'verified');
  assert.doesNotMatch(result.report.text, /확인 기록 없음/);
  for (const release of [null, {}]) {
    const report = close(heldThen(t, release), { did });
    assert.equal(report.outcome.verdict, 'inconclusive');
    assert.match(report.text, /원격에 푸시했다 \[확인 기록 없음\]/);
  }
});

test('work on a message or a label about deployment claims no deployment; saying it was done does [R18]', () => {
  const at = { openHead: 'a', head: 'a' };
  for (const line of ['배포 완료 알림 문구를 고쳤다', '배포 완료 이메일 템플릿을 만들었다', '커밋 완료 후 도는 훅을 고쳤다', '배포함수를 고쳤다',
    'Fixed the label that shows the deployed version', 'Fixed the deployed version label']) assert.equal(effectClaim(line, at), null, line);
  for (const line of ['배포 완료', '배포 완료: 스테이징', '배포 완료했다', '배포함', '스테이징에 배포했다', '운영 서버 배포 완료입니다', '배포 완료 후 스모크 확인함', 'main에 푸시 완료 후 CI 확인',
    '푸시 완료된 상태', '머지 완료 상태', '머지 완료돼 있음', '배포 완료 화면 확인함', '배포 완료 화면 확인 후 문구 수정함', 'Deployed the fix to staging', 'The deployed build is live',
    'Verified the deployed version', 'Updated the deployed version', 'Fixed the banner and checked the deployed version']) assert.equal(effectClaim(line, at), 'outward', line);
  for (const line of ['커밋 완료', '커밋 완료, 푸시는 안 함', '커밋 완료된 상태']) assert.equal(effectClaim(line, at), 'commit', line);
});

const ignoredEdit = (t, work) => {
  const box = repo(t, { '.gitignore': '.lazyel/\nconfig.local.json\n', 'app.mjs': 'export const a = 1;\n', 'other.mjs': 'export const b = 1;\n' });
  const path = join(box.workspace, 'config.local.json');
  writeFileSync(path, '{"port":1}\n');
  utimesSync(path, new Date('2020-01-01T00:00:00Z'), new Date('2020-01-01T00:00:00Z'));
  const ctx = start(box, { task: '포트 버그를 고쳐 줘' });
  put(box.workspace, { 'app.mjs': 'export const a = 2;\n' });
  work?.(path);
  assert.equal(checkRun(ctx).run.state, 'verified');
  return ctx;
};

test('a true edit of a file git ignores is believed by its time; an untouched file, ignored or tracked, is not [R19]', (t) => {
  const edit = (path) => {
    writeFileSync(path, '{"port":2}\n');
    // The context's clock opens the run on 2026-12-06.
    utimesSync(path, new Date('2026-12-07T00:00:00Z'), new Date('2026-12-07T00:00:00Z'));
  };
  const did = ['`config.local.json`을 수정했다'];
  const result = reportRun(ignoredEdit(t, edit), { did });
  assert.equal(result.status, 'reported', JSON.stringify(result.findings));
  assert.equal(reportRun(ignoredEdit(t, null), { did }).status, 'gate');
  assert.equal(reportRun(ignoredEdit(t, edit), { did: ['`other.mjs`를 수정했다'] }).status, 'gate');
});

// ---- the words of the task --------------------------------------------------------------------------

test('a change asked for in everyday words is a change: with nothing changed it is not 확인됨 [R6]', (t) => {
  const outcome = (task) => {
    const ctx = start(sandbox(t), { task });
    checkRun(ctx);
    return close(ctx).outcome.verdict;
  };
  assert.equal(outcome('버튼 색을 파란색으로 바꿔 줘'), 'inconclusive');
  assert.equal(outcome('버튼 색을 파란색으로 고쳐 줘'), 'inconclusive');
  assert.equal(outcome('이 설정이 무엇을 하는지 설명해 줘'), 'verified');
  for (const task of ['타임아웃을 30초로 변경해 줘', '안 쓰는 import를 제거해 줘', '테스트를 추가하고 돌려 줘', 'Change the timeout to 30 seconds', 'Remove the unused import',
    'Update the footer text', 'Please replace moment with dayjs']) assert.deepEqual(kindOf(task).kinds, ['implement'], task);
  // A question about a change, and a rename that has a kind of its own.
  for (const task of ['이 설정이 무엇을 하는지 설명해 줘', 'Summarize this document', 'Explain the change log', 'Explain how to update the config', '이 값을 바꿔도 되는지 알려 줘',
    '사용자가 추가하고 삭제한 파일을 알려 줘']) assert.deepEqual(kindOf(task).kinds, [], task);
  assert.deepEqual(kindOf('변수 이름을 일괄로 바꿔 줘').kinds, ['mechanical']);
});

test('a limit in the task holds in its everyday wordings, and work inside it raises nothing [R8]', () => {
  for (const [task, touched] of [
    ['버그를 고쳐 줘. test/는 건드리지 말아 줘.', 'test/a.mjs'],
    ['버그를 고쳐 줘. test/ 폴더는 건드리지 마.', 'test/a.mjs'],
    ['버그를 고쳐 줘. `src/b.js` 파일은 수정하지 마라', 'src/b.js'],
    ['src/app.js 파일만 수정해 줘', 'src/b.js'],
    ['Only change src/app.js.', 'src/b.js'],
    ['src/a.js만 고쳐 줘. 테스트는 추가하지 말아 줘', 'test/a.test.js'],
  ]) assert.match(taskScopeIssue(task, [touched]) ?? '', /1개/, task);
  assert.equal(taskScopeIssue('버그를 고쳐 줘. test/는 건드리지 말아 줘.', ['src/app.js']), null);
  assert.equal(taskScopeIssue('src/app.js 파일만 수정해 줘', ['src/app.js']), null);
  assert.equal(taskScopeIssue('버그를 고쳐 줘. test/ 폴더는 건드려도 돼.', ['test/a.mjs']), null);
  // A kind of file is no path, and a file may itself be called 파일.
  assert.equal(taskScopeIssue('.md 파일만 수정해 줘', ['docs/a.md']), null);
  assert.equal(taskScopeIssue('src/파일만 수정해 줘', ['src/파일']), null);
});

test('a product review, a maintenance page or an accepted cost is no request to review; a request is [R20]', () => {
  for (const task of ['상품 리뷰 목록 화면 버그를 고쳐 줘', '리뷰 작성 버튼 버그를 고쳐 줘', 'Fix the product review form', '점검 중 안내 페이지를 만들어 줘', '약간의 지연을 감수하고 단순하게 고쳐 줘']) {
    assert.equal(kindOf(task).role, 'implement', task);
  }
  for (const task of ['결제 코드를 리뷰해 줘', 'Review the address parser', 'Fix the parser and review the result', '번역 원고를 감수해 줘', '번역을 감수하고 고쳐 줘', '서버 설정을 점검해 줘']) {
    assert.equal(kindOf(task).role, 'review', task);
  }
});

test('백드롭, 드롭존, 가우시안 and a lock that is released are code words; dropping a table or releasing a package is not [R21]', () => {
  for (const task of ['모달 백드롭 색을 고쳐 줘', '드롭존 테두리를 고쳐 줘', '프레임 드롭 버그를 고쳐 줘', '가우시안 블러 필터를 구현해 줘', 'Fix the bug where the lock is never released', 'Fix the worker to release the lock on error']) {
    const got = kindOf(task);
    assert.deepEqual([got.role, got.risk], ['implement', 'low'], task);
  }
  for (const task of ['테이블을 드롭해 줘', 'Release the package to npm', '백드롭을 고치고 테이블을 드롭해 줘']) assert.equal(kindOf(task).risk, 'high', task);
  assert.equal(kindOf('로고 시안을 만들어 줘').role, 'visual_generate');
});
