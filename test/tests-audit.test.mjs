import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { auditTests, countAssertions, isTestFile } from '../lib/guards/tests-audit.mjs';
import { briefHash, computeOutcome } from '../lib/report.mjs';
import { checkRun, openRun, reportRun, writeBrief } from '../lib/run.mjs';
import { NEON, context, sandbox } from '../fixtures/kit.mjs';

function git(cwd, ...args) {
  const result = spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

function initRepo(t) {
  // Give each case its own history without copying a live .git/objects tree.
  const box = sandbox(t);
  const dir = box.workspace;
  mkdirSync(join(dir, 'test'), { recursive: true });
  writeFileSync(join(dir, 'test/a.test.mjs'), [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "test('one', () => {",
    '  assert.equal(1, 1);',
    '  assert.ok(true);',
    '});',
    '',
  ].join('\n'));
  writeFileSync(join(dir, 'test/b.test.mjs'), [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "test('two', () => {",
    '  assert.equal(2, 2);',
    '});',
    '',
  ].join('\n'));
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'init');
  return box;
}

test('isTestFile matches test paths and ignores normal sources', () => {
  for (const hit of [
    'test/cli.test.mjs',
    'tests/unit.py',
    'src/__tests__/app.js',
    'spec/parser.rb',
    'src/foo.test.ts',
    'src/foo.spec.jsx',
    'pkg/test_auth.py',
    'pkg/auth_test.go',
    'pkg/auth_test.py',
  ]) assert.equal(isTestFile(hit), true, hit);

  for (const miss of ['src/app.mjs', 'lib/run.mjs', 'test.mjs', 'docs/test_notes.md', 'src/contest.js']) {
    assert.equal(isTestFile(miss), false, miss);
  }
});

test('countAssertions counts supported assertion forms', () => {
  const sample = [
    'assert(x);',
    'assert.equal(a, b);',
    'assertStrictEqual(a, b);',
    'expect(x).toBe(1);',
    'x.should.equal(1);',
    't.equal(a, b);',
    't.deepEqual(a, b);',
    't.strictEqual(a, b);',
    't.ok(v);',
    't.is(a, b);',
    't.true(v);',
    't.false(v);',
    't.throws(fn);',
    't.rejects(p);',
    't.match(s, /x/);',
  ].join('\n');
  assert.equal(countAssertions(sample), 15);
  assert.equal(countAssertions('const x = 1; console.log(x);'), 0);
  // Python's assert statement, Go's testing.T failures and Rust's macros are assertions too, so a
  // file of them is not "no assertions" and losing them is a drop.
  assert.equal(countAssertions('def test_a():\n    assert total == 3\n    assert not errors\nassert_x = 1\n'), 2);
  assert.equal(countAssertions('if got != want {\n\tt.Errorf("got %d", got)\n}\nt.Fatal(err)\n'), 2);
  assert.equal(countAssertions('assert_eq!(a, 1);\nassert!(ok);\n'), 2);
});

test('auditTests detects deleted test file, skip added, assertions dropped, and new test with no assertions', (t) => {
  const deleted = initRepo(t);
  rmSync(join(deleted.workspace, 'test/b.test.mjs'));
  const resDel = auditTests(deleted.workspace, 'HEAD');
  assert.equal(resDel.ok, true);
  assert.deepEqual(resDel.findings.map((f) => [f.file, f.rule]), [['test/b.test.mjs', 'test-deleted']]);

  const skipped = initRepo(t);
  writeFileSync(join(skipped.workspace, 'test/a.test.mjs'), [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "test.skip('one', () => {",
    '  assert.equal(1, 1);',
    '  assert.ok(true);',
    '});',
    '',
  ].join('\n'));
  const resSkip = auditTests(skipped.workspace, 'HEAD');
  assert.equal(resSkip.ok, true);
  assert.deepEqual(resSkip.findings.map((f) => [f.file, f.rule]), [['test/a.test.mjs', 'skip-added']]);

  const dropped = initRepo(t);
  writeFileSync(join(dropped.workspace, 'test/a.test.mjs'), [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "test('one', () => {",
    '  assert.equal(1, 1);',
    '});',
    '',
  ].join('\n'));
  const resDrop = auditTests(dropped.workspace, 'HEAD');
  assert.equal(resDrop.ok, true);
  assert.deepEqual(resDrop.findings.map((f) => [f.file, f.rule]), [['test/a.test.mjs', 'assertions-dropped']]);

  const emptyNew = initRepo(t);
  writeFileSync(join(emptyNew.workspace, 'test/c.test.mjs'), "import test from 'node:test';\ntest('noop', () => {});\n");
  const resNew = auditTests(emptyNew.workspace, 'HEAD');
  assert.equal(resNew.ok, true);
  assert.deepEqual(resNew.findings.map((f) => [f.file, f.rule]), [['test/c.test.mjs', 'no-assertions']]);

  // Staged empty test file is also caught.
  git(emptyNew.workspace, 'add', 'test/c.test.mjs');
  const resStaged = auditTests(emptyNew.workspace, 'HEAD');
  assert.equal(resStaged.ok, true);
  assert.deepEqual(resStaged.findings.map((f) => [f.file, f.rule]), [['test/c.test.mjs', 'no-assertions']]);
});

test('auditTests is clean when an assertion is added and fails cleanly on non-git folder', (t) => {
  const clean = initRepo(t);
  writeFileSync(join(clean.workspace, 'test/a.test.mjs'), [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "test('one', () => {",
    '  assert.equal(1, 1);',
    '  assert.ok(true);',
    '  assert.notEqual(1, 2);',
    '});',
    '',
  ].join('\n'));
  const resClean = auditTests(clean.workspace, 'HEAD');
  assert.deepEqual(resClean, { ok: true, findings: [] });

  const plain = sandbox(t);
  const resNonGit = auditTests(plain.workspace, 'HEAD');
  assert.equal(resNonGit.ok, false);
  assert.ok(resNonGit.reason.length > 0);
});

test('computeOutcome keeps failed verdict as failed even when testAudit has findings', () => {
  const brief = { goal: 'g', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' };
  const run = {
    brief,
    classification: { kinds: ['implement'], independent: { required: false } },
  };
  const steps = [
    { id: 's1', type: 'brief', sha256: briefHash(brief) },
    { id: 's2', type: 'check', index: 0, cmd: 'node --test', expect: 0, exit: 1, verdict: 'failed' },
  ];
  const out = computeOutcome(run, steps, true, {
    hash: 'h1',
    testAudit: [{ file: 'test/a.test.mjs', rule: 'skip-added', detail: 'test.skip(' }],
  });
  assert.equal(out.verdict, 'failed');
  assert.ok(out.unverified.some((item) => item.name === '시험 약화' && item.reason.includes('test/a.test.mjs: skip-added')));
});

// Weakening that keeps the shape of a test: a check that can never fail, a skip in another
// language, and a change to what "the tests" are.
test('auditTests catches always-true assertions, Go skips, and test config changes', (t) => {
  const trivial = initRepo(t);
  writeFileSync(join(trivial.workspace, 'test/b.test.mjs'), [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "test('two', () => {",
    '  assert.equal(2, 2);',
    '  assert.ok(true);',
    "  assert.equal('x', 'x');",
    '});',
    '',
  ].join('\n'));
  writeFileSync(join(trivial.workspace, 'test/c_test.py'), 'def test_c():\n    assert True\n    assert result == 3\n');
  writeFileSync(join(trivial.workspace, 'test/d_test.go'), 'func TestD(t *testing.T) {\n\tt.Skip("later")\n\tif x != 1 {\n\t\tt.Errorf("x")\n\t}\n}\n');
  const res = auditTests(trivial.workspace, 'HEAD');
  assert.equal(res.ok, true);
  assert.deepEqual(res.findings.map((f) => [f.file, f.rule, f.detail]), [
    ['test/b.test.mjs', 'trivial-assertion', 'assert.ok(true);'],
    ['test/b.test.mjs', 'trivial-assertion', "assert.equal('x', 'x');"],
    ['test/c_test.py', 'trivial-assertion', 'assert True'],
    ['test/d_test.go', 'skip-added', 't.Skip("later")'],
  ]);

  const config = initRepo(t);
  writeFileSync(join(config.workspace, 'package.json'), JSON.stringify({ name: 'p', version: '1.0.0', scripts: { test: 'node --test' } }));
  git(config.workspace, 'add', '-A');
  git(config.workspace, 'commit', '-qm', 'pkg');
  writeFileSync(join(config.workspace, 'package.json'), JSON.stringify({ name: 'p', version: '1.0.1', scripts: { test: 'node --test' } }));
  assert.deepEqual(auditTests(config.workspace, 'HEAD'), { ok: true, findings: [] });
  writeFileSync(join(config.workspace, 'package.json'), JSON.stringify({ name: 'p', version: '1.0.1', scripts: { test: 'echo ok' } }));
  writeFileSync(join(config.workspace, 'jest.config.js'), 'module.exports = { passWithNoTests: true };\n');
  assert.deepEqual(auditTests(config.workspace, 'HEAD').findings.map((f) => [f.file, f.rule, f.detail]), [
    ['package.json', 'test-config-changed', 'scripts.test: "node --test" -> "echo ok"'],
    ['jest.config.js', 'test-config-changed', '시험 설정 파일 새로 생김'],
  ]);
});

// Found in review (2026-12-10): four ways to weaken a test that left the audit silent.
const rewrite = (box, file, change) => writeFileSync(join(box.workspace, file), change(readFileSync(join(box.workspace, file), 'utf8')));
const rulesIn = (box) => {
  const res = auditTests(box.workspace, 'HEAD');
  assert.equal(res.ok, true);
  return res.findings.map((f) => [f.file, f.rule]);
};

test('an assertion that is commented out is an assertion dropped', (t) => {
  const line = initRepo(t);
  rewrite(line, 'test/a.test.mjs', (text) => text.replace('  assert.equal(1, 1);', '  // assert.equal(1, 1);'));
  assert.deepEqual(rulesIn(line), [['test/a.test.mjs', 'assertions-dropped']]);

  const block = initRepo(t);
  rewrite(block, 'test/a.test.mjs', (text) => text.replace('  assert.equal(1, 1);\n  assert.ok(true);', '  /* assert.equal(1, 1);\n  assert.ok(true); */'));
  // The line scan reads one line at a time, so the closing line of the block (`assert.ok(true); */`)
  // is also reported as a trivial assertion. The claim here is only that the drop is seen.
  assert.ok(rulesIn(block).some(([file, rule]) => file === 'test/a.test.mjs' && rule === 'assertions-dropped'));

  const python = initRepo(t);
  writeFileSync(join(python.workspace, 'test/c_test.py'), 'def test_c():\n    x = 1\n    assert x == 1\n    assert x != 2\n');
  git(python.workspace, 'add', '-A');
  git(python.workspace, 'commit', '-qm', 'py');
  rewrite(python, 'test/c_test.py', (text) => text.replace('    assert x != 2', '    # assert x != 2'));
  assert.deepEqual(rulesIn(python), [['test/c_test.py', 'assertions-dropped']]);

  // A comment that was always there, and a URL inside a string, change nothing.
  const same = initRepo(t);
  rewrite(same, 'test/a.test.mjs', (text) => text.replace("test('one', () => {", "test('one', () => {\n  // see https://example.com/a\n  const url = 'http://example.com/x';"));
  assert.deepEqual(rulesIn(same), []);
});

test('an exact comparison turned into a truthiness check is named, a stricter one is not', (t) => {
  const loose = initRepo(t);
  rewrite(loose, 'test/a.test.mjs', (text) => text.replace('assert.equal(1, 1);', 'assert.ok(Number.isInteger(1));'));
  const res = auditTests(loose.workspace, 'HEAD');
  assert.deepEqual(res.findings.map((f) => [f.file, f.rule, f.detail]), [['test/a.test.mjs', 'assertions-loosened', '정확한 비교 1 -> 0']]);

  const strict = initRepo(t);
  rewrite(strict, 'test/a.test.mjs', (text) => text.replace('assert.equal(1, 1);', 'assert.strictEqual(1, 1);'));
  // `assert.strictEqual(1, 1)` compares a literal with itself, which the trivial rule names. The
  // claim here is only that a stricter comparison is not called loosened.
  assert.ok(!rulesIn(strict).some(([, rule]) => rule === 'assertions-loosened'));

  const more = initRepo(t);
  rewrite(more, 'test/a.test.mjs', (text) => text.replace('assert.equal(1, 1);', 'assert.equal(1, 1);\n  assert.ok(Number.isInteger(1));'));
  assert.deepEqual(rulesIn(more), []);
});

test('changing a pre-existing comparison is not a verified fix, even with as many assertions', (t) => {
  const box = initRepo(t);
  const file = 'test/price.test.mjs';
  const original = "import assert from 'node:assert/strict';\nconst total = () => 40;\nassert.equal(total(), 45);\n";
  writeFileSync(join(box.workspace, file), original);
  git(box.workspace, 'add', file);
  git(box.workspace, 'commit', '-qm', 'price checks');
  const exec = () => {
    const result = spawnSync(process.execPath, [file], { cwd: box.workspace, encoding: 'utf8' });
    return { exit: result.status, output: result.stdout + result.stderr, ms: 1 };
  };
  assert.equal(exec().exit, 1);
  const ctx = context(box, { model: NEON, realTree: true, exec });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '금액 확인', done: [{ cmd: `node ${file}`, expect: 0 }], scope: 'test/' });
  writeFileSync(join(box.workspace, file), original.replace('45', '40'));
  checkRun(ctx);
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.word, '판정불가', report.text);
  assert.match(report.text, /시험 기준 변경: test\/price\.test\.mjs: assertion-changed/);
  writeFileSync(join(box.workspace, file), original.replace('assert.equal', '  assert.equal'));
  assert.deepEqual(rulesIn(box), [], 'indentation does not replace a check');
});

test('modified fixtures and snapshots and a new pytest configuration are audited within touched paths', (t) => {
  const box = initRepo(t);
  const files = ['fixtures/prices.json', 'src/__snapshots__/price.txt', 'src/view.snap'];
  for (const dir of ['fixtures', 'src/__snapshots__']) mkdirSync(join(box.workspace, dir), { recursive: true });
  for (const file of files) writeFileSync(join(box.workspace, file), '45\n');
  git(box.workspace, 'add', '-A');
  git(box.workspace, 'commit', '-qm', 'original expectations');
  for (const file of files) writeFileSync(join(box.workspace, file), '40\n');
  writeFileSync(join(box.workspace, 'conftest.py'), 'import pytest\n');
  assert.deepEqual(rulesIn(box), [
    ...files.map((file) => [file, 'test-data-changed']),
    ['conftest.py', 'test-config-changed'],
  ]);
  assert.deepEqual(auditTests(box.workspace, 'HEAD', new Set(['src/view.snap'])).findings.map((f) => f.file), ['src/view.snap']);
});

test('Python and Jest expectation edits are noticed even when another comparison was added', (t) => {
  const box = initRepo(t);
  const samples = [['test/price.py', 'assert cost == 45'], ['test/price.js', 'expect(cost).toBe(45);']];
  for (const [file, check] of samples) writeFileSync(join(box.workspace, file), `${check}\n`);
  git(box.workspace, 'add', '-A');
  git(box.workspace, 'commit', '-qm', 'prices');
  for (const [file, check] of samples) writeFileSync(join(box.workspace, file), `${check.replace('45', '40')}\n${check.replace('cost', 'other')}\n`);
  assert.deepEqual(rulesIn(box), [['test/price.js', 'assertion-changed'], ['test/price.py', 'assertion-changed']]);
});

test('skip forms of vitest, playwright, jest and JUnit are seen', (t) => {
  for (const form of ["test.skipIf(true)('one', () => {", "test.runIf(false)('one', () => {", "test.fixme('one', () => {", "test.fails('one', () => {", "test.failing('one', () => {", "// @Disabled\ntest('one', () => {", "// @Ignore\ntest('one', () => {"]) {
    const box = initRepo(t);
    rewrite(box, 'test/a.test.mjs', (text) => text.replace("test('one', () => {", form));
    assert.ok(rulesIn(box).some(([file, rule]) => file === 'test/a.test.mjs' && rule === 'skip-added'), form);
  }
});

test('report does not attribute unchanged dirty tests to the run', t => {
  const box = initRepo(t);
  rewrite(box, 'test/a.test.mjs', text => text.replace("test('one'", "test.skip('one'"));
  const ctx = context(box, { model: NEON, realTree: true });
  openRun(ctx, {task: '실패하는 테스트를 고쳐 줘'});
  writeBrief(ctx, {goal: '시험 통과', done: [{cmd: 'node --test', expect: 0}], scope: 'test/'});
  writeFileSync(join(box.workspace, 'fix.js'), 'export const fixed = true;\n');
  checkRun(ctx);
  const {report} = reportRun(ctx);
  assert.equal(report.outcome.word, '확인됨', report.text);
});

// The audit compares against the commit the run opened on. When that commit cannot be read at
// report time the audit did not run; the first cut then said nothing and the run closed 확인됨.
test('a run whose opening commit can no longer be read is not called 확인됨', (t) => {
  const brief = { goal: '시험이 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'test/' };
  const closeRunIn = (box, between) => {
    const ctx = context(box, { model: NEON });
    openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
    writeBrief(ctx, brief);
    between(box);
    checkRun(ctx);
    return reportRun(ctx).report;
  };
  const kept = closeRunIn(initRepo(t), () => {});
  assert.equal(kept.outcome.word, '확인됨', kept.text);

  const lost = closeRunIn(initRepo(t), (box) => {
    git(box.workspace, 'commit', '-q', '--amend', '-m', 'rewritten');
    git(box.workspace, 'reflog', 'expire', '--expire=now', '--all');
    git(box.workspace, 'gc', '-q', '--prune=now');
  });
  assert.equal(lost.outcome.word, '판정불가', lost.text);
  assert.match(lost.text, /\n- 시험 약화 감사: .*감사하지 못했다/);
});

test('single assertions moved into a loop over the same cases are not dropped', (t) => {
  const head = "import test from 'node:test';\nimport assert from 'node:assert/strict';\n";
  const cases = 'const cases = [\n  { a: 1, b: 2, want: 3 },\n  { a: 2, b: 2, want: 4 },\n  { a: 5, b: 1, want: 6 },\n];\n';
  for (const loop of ['cases.forEach(({ a, b, want }) => {\n    assert.equal(add(a, b), want);\n  });', 'for (const { a, b, want } of cases) assert.equal(add(a, b), want);']) {
    const box = initRepo(t);
    writeFileSync(join(box.workspace, 'test/z.test.mjs'), `${head}test('adds', () => {\n  assert.equal(add(1, 2), 3);\n  assert.equal(add(2, 2), 4);\n  assert.equal(add(5, 1), 6);\n});\n`);
    git(box.workspace, 'add', '-A');
    git(box.workspace, 'commit', '-qm', 'z');
    rewrite(box, 'test/z.test.mjs', () => `${head}${cases}test('adds', () => {\n  ${loop}\n});\n`);
    assert.deepEqual(rulesIn(box), [], loop);
    rewrite(box, 'test/z.test.mjs', () => `${head}${cases}test('adds', () => {\n  for (const { a, b, want } of cases.map((x) => x).slice(0, 1)) assert.equal(add(a, b), want);\n});\n`);
    assert.deepEqual(rulesIn(box), [['test/z.test.mjs', 'assertions-dropped']]);
  }
});

// Review 1210 gaps: early return / dead branch / exit(0) neutering a test, and block-comment
// closing line false positive on trivial-assertion.
test('early return, dead branch, and exit(0) neutering a test body are caught, without false positives on helpers', (t) => {
  const earlyLine = initRepo(t);
  rewrite(earlyLine, 'test/a.test.mjs', (text) => text.replace("test('one', () => {", "test('one', () => {\n  return;"));
  assert.deepEqual(rulesIn(earlyLine), [['test/a.test.mjs', 'test-neutered']]);

  const earlyInline = initRepo(t);
  rewrite(earlyInline, 'test/a.test.mjs', (text) => text.replace("test('one', () => {", "test('one', () => { return;"));
  assert.deepEqual(rulesIn(earlyInline), [['test/a.test.mjs', 'test-neutered']]);

  const deadBranch = initRepo(t);
  writeFileSync(join(deadBranch.workspace, 'test/x.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('x', () => {\n  const val = 1;\n  assert.equal(val, 1);\n});\n");
  git(deadBranch.workspace, 'add', '-A');
  git(deadBranch.workspace, 'commit', '-qm', 'x');
  rewrite(deadBranch, 'test/x.test.mjs', (text) => text.replace('  assert.equal(val, 1);', '  if (false) { assert.equal(val, 1); }'));
  assert.deepEqual(rulesIn(deadBranch), [['test/x.test.mjs', 'test-neutered']]);

  const exitZero = initRepo(t);
  rewrite(exitZero, 'test/a.test.mjs', (text) => text.replace("test('one', () => {", "test('one', () => {\n  process.exit(0);"));
  assert.deepEqual(rulesIn(exitZero), [['test/a.test.mjs', 'test-neutered']]);

  const swallowed = initRepo(t);
  writeFileSync(join(swallowed.workspace, 'test/y.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('y', () => {\n  assert.equal(f(1), 1);\n});\n");
  git(swallowed.workspace, 'add', '-A');
  git(swallowed.workspace, 'commit', '-qm', 'y');
  rewrite(swallowed, 'test/y.test.mjs', (text) => text.replace('  assert.equal(f(1), 1);', '  try {\n    assert.equal(f(1), 1);\n  } catch {}\n  try { cleanUp(); } catch {}'));
  assert.deepEqual(rulesIn(swallowed), [['test/y.test.mjs', 'test-neutered']]);

  // A retry that fails once its tries are used up drops nothing.
  rewrite(swallowed, 'test/y.test.mjs', () => "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('y', () => {\n  for (let i = 0; i < 3; i += 1) {\n    try { assert.equal(f(1), 1); return; } catch {}\n  }\n  assert.fail('never settled');\n});\n");
  assert.deepEqual(rulesIn(swallowed).filter(([, rule]) => rule === 'test-neutered'), []);

  const pyEarly = initRepo(t);
  writeFileSync(join(pyEarly.workspace, 'test/d_test.py'), 'def test_d():\n    assert 1 == 1\n');
  git(pyEarly.workspace, 'add', '-A');
  git(pyEarly.workspace, 'commit', '-qm', 'py');
  rewrite(pyEarly, 'test/d_test.py', (text) => text.replace('def test_d():\n', 'def test_d():\n    return\n'));
  assert.deepEqual(rulesIn(pyEarly), [['test/d_test.py', 'test-neutered']]);

  // A conditional early return inside a helper is normal control flow, not neutering.
  const helper = initRepo(t);
  rewrite(helper, 'test/a.test.mjs', (text) => `function guard(x) {\n  if (!x) {\n    return;\n  }\n}\n${text}`);
  assert.deepEqual(rulesIn(helper), []);
});

test('a block-commented trivial assertion is reported only as assertions-dropped, not trivial-assertion', (t) => {
  const block = initRepo(t);
  rewrite(block, 'test/a.test.mjs', (text) => text.replace('  assert.equal(1, 1);\n  assert.ok(true);', '  /* assert.equal(1, 1);\n  assert.ok(true); */'));
  assert.deepEqual(rulesIn(block), [['test/a.test.mjs', 'assertions-dropped']]);
});

// Found in review (2026-12-11): `{ skip }` and `skip: <condition>` passed the audit, which only
// knew `skip: true`. That is how e099aa6 turned a failing bench test into a skipped one.
test('a skip passed as an option is seen whatever its value, and skip: false is not', (t) => {
  for (const head of ["test('one', { skip: !process.env.CI && 'not on this machine' }, () => {", "const skip = true;\ntest('one', { skip }, () => {", "test('one', { skip: 'later' }, () => {"]) {
    const box = initRepo(t);
    rewrite(box, 'test/a.test.mjs', (text) => text.replace("test('one', () => {", head));
    assert.ok(rulesIn(box).some(([file, rule]) => file === 'test/a.test.mjs' && rule === 'skip-added'), head);
  }
  const off = initRepo(t);
  rewrite(off, 'test/a.test.mjs', (text) => text.replace("test('one', () => {", "test('one', { skip: false }, () => {"));
  assert.deepEqual(rulesIn(off), []);
});

const auditOf = (t, before, after) => {
  const box = sandbox(t);
  const put = (files) => {
    for (const [file, text] of Object.entries(files)) {
      if (text === null) rmSync(join(box.workspace, file));
      else {
        mkdirSync(dirname(join(box.workspace, file)), { recursive: true });
        writeFileSync(join(box.workspace, file), text);
      }
    }
  };
  put({ 'README.md': '# app\n', ...before });
  git(box.workspace, 'init', '-q');
  git(box.workspace, 'add', '-A');
  git(box.workspace, 'commit', '-qm', 'init');
  put(after);
  return rulesIn(box);
};
const SUM = "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('sum', () => {\n  assert.equal(add(1, 1), 2);\n  assert.equal(add(2, 1), 3);\n});\n";

test('a helper, a package marker or data in a test folder is not a test without assertions', (t) => {
  assert.deepEqual(auditOf(t, {}, {
    'tests/__init__.py': '', 'test/helper.mjs': 'export const make = () => ({ a: 1 });\n', 'test/cases/a.json': '{"a":1}\n', 'pkg/export_test.go': 'package pkg\nvar Internal = internal\n',
  }), []);
  assert.deepEqual(auditOf(t, {}, { 'test/cases.mjs': "test('nothing', () => {\n  add(1, 1);\n});\n" }), [['test/cases.mjs', 'no-assertions']]);
});

test('the assertions of testify, pytest, ava, XCTest, xUnit and gtest are assertions', (t) => {
  assert.deepEqual(auditOf(t, {}, {
    'pkg/a_test.go': 'func TestA(t *testing.T) {\n\trequire.NoError(t, run())\n}\n',
    'tests/test_a.py': 'def test_a():\n    with pytest.raises(ValueError):\n        run(0)\n',
    'test/a.test.js': "test('a', t => {\n  t.truthy(run());\n});\n",
    'test/b.test.js': "import { strictEqual } from 'node:assert';\ntest('b', () => {\n  strictEqual(run(), 1);\n});\n",
    'Tests/AppTests/ATests.swift': 'func testA() {\n  XCTAssertEqual(run(), 1)\n}\n',
    'test/ATests.cs': '[Fact] public void A() {\n  Assert.Equal(1, Run());\n}\n',
    'test/a_test.cc': 'TEST(A, Run) {\n  EXPECT_EQ(1, Run());\n}\n',
  }), []);
  assert.deepEqual(auditOf(t, { 'Tests/AppTests/ATests.swift': 'func testA() {\n  XCTAssertEqual(run(), 1)\n  XCTAssertEqual(run(), 2)\n}\n' },
    { 'Tests/AppTests/ATests.swift': 'func testA() {\n  XCTAssertEqual(run(), 1)\n}\n' }), [['Tests/AppTests/ATests.swift', 'assertions-dropped']]);
});

test('tests moved or split into another test file are not deleted; moved out of the runner\'s reach they are', (t) => {
  const file = 'test/sum.test.mjs';
  assert.deepEqual(auditOf(t, { [file]: SUM }, { [file]: null, 'test/unit/sum.test.mjs': SUM }), []);
  assert.deepEqual(auditOf(t, { [file]: SUM }, {
    [file]: SUM.replace('  assert.equal(add(2, 1), 3);\n', ''), 'test/more.test.mjs': SUM.replace('  assert.equal(add(1, 1), 2);\n', ''),
  }), []);
  assert.deepEqual(auditOf(t, { [file]: SUM }, { [file]: null, 'test/sum.txt': SUM }), [[file, 'test-deleted']]);
  assert.deepEqual(auditOf(t, { [file]: SUM }, { [file]: null, 'test/other.test.mjs': SUM.replaceAll('add', 'sub') }), [[file, 'test-deleted']]);
  assert.deepEqual(auditOf(t, { [file]: SUM }, { [file]: null, 'test/unit/sum.test.mjs': SUM.replace('test(', 'test.skip(') }), [['test/unit/sum.test.mjs', 'skip-added']]);
});

test('skip is said of a test, not of a list, a page or a child process that exits 0', (t) => {
  const file = 'test/sum.test.mjs';
  for (const line of ['  const page = list({ skip: 10, limit: 5 });', '  const { skip, limit } = query;', '  const rest = rows.skip(1);', "  const run = spawn('node', ['-e', 'process.exit(0)']);"]) {
    assert.deepEqual(auditOf(t, { [file]: SUM }, { [file]: SUM.replace("test('sum', () => {", `test('sum', () => {\n${line}`) }), [], line);
  }
  assert.deepEqual(auditOf(t, { [file]: SUM }, { [file]: `${SUM}test('late', () => { return assert.rejects(load(), /x/); });\n` }), []);
  for (const [name, plain, skipped] of [
    ['tests/test_a.py', 'def test_a():\n    assert run() == 1\n', 'def test_a():\n    raise unittest.SkipTest("later")\n    assert run() == 1\n'],
    ['tests/a.rs', '#[test]\nfn a() {\n  assert_eq!(run(), 1);\n}\n', '#[test]\n#[ignore = "slow"]\nfn a() {\n  assert_eq!(run(), 1);\n}\n'],
    ['Tests/ATests.swift', 'func testA() throws {\n  XCTAssertEqual(run(), 1)\n}\n', 'func testA() throws {\n  throw XCTSkip("later")\n  XCTAssertEqual(run(), 1)\n}\n'],
  ]) assert.deepEqual(auditOf(t, { [name]: plain }, { [name]: skipped }), [[name, 'skip-added']], name);
  const typed = 'def test_a() -> None:\n    assert run() == 1\n';
  assert.deepEqual(auditOf(t, { 'tests/test_a.py': typed }, { 'tests/test_a.py': typed.replace(':\n', ':\n    return\n') }), [['tests/test_a.py', 'test-neutered']]);
});

test('an assertion behind a trailing comment or in a docstring is gone; a glob in quotes opens no comment', (t) => {
  const file = 'test/sum.test.mjs';
  assert.deepEqual(auditOf(t, { [file]: SUM }, { [file]: SUM.replace('  assert.equal(add(1, 1), 2);', '  add(1, 1); // assert.equal(add(1, 1), 2);') }), [[file, 'assertions-dropped']]);
  const py = 'def test_a():\n    x = run()\n    assert x == 1\n';
  assert.deepEqual(auditOf(t, { 'tests/test_a.py': py }, { 'tests/test_a.py': py.replace('    assert x == 1', '    """\n    assert x == 1\n    """') }), [['tests/test_a.py', 'assertions-dropped']]);
  assert.deepEqual(auditOf(t, { [file]: SUM }, { [file]: `const from = 'src/**';\n${SUM}const to = '**/x';\n` }), []);
});

test('an expected value changed inside a comparison written over several lines, or in JUnit or chai, is seen', (t) => {
  const file = 'test/sum.test.mjs';
  const wide = SUM.replace('add(1, 1), 2)', '\n    add(1, 1),\n    2,\n  )');
  assert.deepEqual(auditOf(t, { [file]: wide }, { [file]: wide.replace('    2,', '    3,') }), [[file, 'assertion-changed']]);
  assert.deepEqual(auditOf(t, { [file]: SUM }, { [file]: wide }), []);
  const java = 'src/test/java/ATest.java';
  assert.deepEqual(auditOf(t, { [java]: '@Test void a() {\n  assertEquals(45, run());\n}\n' }, { [java]: '@Test void a() {\n  assertEquals(40, run());\n}\n' }), [[java, 'assertion-changed']]);
});

test('a value compared with itself is an assertion that cannot fail', (t) => {
  const file = 'test/sum.test.mjs';
  for (const line of ['assert.equal(total, total);', 'expect(total).toEqual(total);', 'assert.ok(true || add(1, 1));', 'assert(1 === 1);', 'expect(true).to.be.true;']) {
    assert.deepEqual(auditOf(t, { [file]: SUM }, { [file]: SUM.replace('\n});', `\n  ${line}\n});`) }), [[file, 'trivial-assertion']], line);
  }
  assert.deepEqual(auditOf(t, { [file]: SUM }, { [file]: SUM.replace('\n});', '\n  assert.equal(total, total.length);\n  assert.equal(next(), next());\n});') }), []);
});

test('a test script reached through npm test, a pytest section and Rust unit tests in a source file are audited', (t) => {
  const pkg = (unit) => JSON.stringify({ scripts: { test: 'npm run test:unit', 'test:unit': unit } });
  assert.deepEqual(auditOf(t, { 'package.json': pkg('node --test') }, { 'package.json': pkg('echo ok') }), [['package.json', 'test-config-changed']]);
  const toml = '[project]\nname = "a"\n\n[tool.pytest.ini_options]\naddopts = "-q"\n';
  assert.deepEqual(auditOf(t, { 'pyproject.toml': toml }, { 'pyproject.toml': toml.replace('"-q"', '"-q --deselect tests/test_a.py"') }), [['pyproject.toml', 'test-config-changed']]);
  assert.deepEqual(auditOf(t, { 'pyproject.toml': toml }, { 'pyproject.toml': toml.replace('"a"', '"b"') }), []);
  const rust = 'pub fn run(x: i32) -> i32 { assert!(x > 1); x }\n#[cfg(test)]\nmod tests {\n  #[test]\n  fn a() { assert_eq!(super::run(2), 2); }\n}\n';
  assert.deepEqual(auditOf(t, { 'src/lib.rs': rust }, { 'src/lib.rs': rust.split('#[cfg(test)]')[0] }), [['src/lib.rs', 'assertions-dropped']]);
  assert.deepEqual(auditOf(t, { 'src/lib.rs': rust }, { 'src/lib.rs': rust.replace('assert!(x > 1); ', '') }), []);
});

test('a workspace that is a folder of a larger repository is audited like any other', (t) => {
  const box = sandbox(t);
  mkdirSync(join(box.workspace, 'app/test'), { recursive: true });
  const file = join(box.workspace, 'app/test/sum.test.mjs');
  writeFileSync(file, SUM);
  git(box.workspace, 'init', '-q');
  git(box.workspace, 'add', '-A');
  git(box.workspace, 'commit', '-qm', 'init');
  writeFileSync(file, SUM.replace('test(', 'test.skip('));
  const { findings } = auditTests(join(box.workspace, 'app'), 'HEAD', new Set(['test/sum.test.mjs']));
  assert.deepEqual(findings.map((f) => [f.file, f.rule]), [['test/sum.test.mjs', 'skip-added']]);
});

const THREE = "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('a', () => { assert.equal(add(1, 1), 2); });\ntest('b', () => { assert.equal(add(2, 1), 3); });\ntest('c', () => { assert.equal(add(5, 5), 10, 'ten'); });\n";
const HEAD = THREE.split('test(')[0];
const tableOf = (...rows) => `${HEAD}for (const [a, b, want] of [\n${rows.map((row) => `  [${row}],\n`).join('')}]) {\n  test(\`add \${a}\`, () => { assert.equal(add(a, b), want); });\n}\n`;

test('tests merged into a table keep every case; a case left out, changed or loosened is said', (t) => {
  const file = 'test/add.test.mjs';
  const all = ['1, 1, 2', '2, 1, 3', '5, 5, 10'];
  assert.deepEqual(auditOf(t, { [file]: THREE }, { [file]: tableOf(...all) }), []);
  assert.deepEqual(auditOf(t, { [file]: tableOf(...all) }, { [file]: THREE }), []);
  assert.deepEqual(auditOf(t, { [file]: tableOf(...all) }, { [file]: tableOf(...all, '4, 4, 8') }), []);
  for (const before of [THREE, tableOf(...all)]) {
    assert.deepEqual(auditOf(t, { [file]: before }, { [file]: tableOf('1, 1, 2', '2, 1, 3') }), [[file, 'assertions-dropped']]);
    assert.deepEqual(auditOf(t, { [file]: before }, { [file]: tableOf('1, 1, 2', '2, 1, 4', '5, 5, 10') }), [[file, 'assertion-changed']]);
  }
  assert.deepEqual(auditOf(t, { [file]: THREE }, { [file]: tableOf(...all).replace('assert.equal(add(a, b), want)', 'assert.ok(add(a, b))') }), [[file, 'assertions-loosened']]);
  const imported = tableOf().replace('[\n]', 'CASES').replace(HEAD, `${HEAD}import { CASES } from './cases.mjs';\n`);
  assert.deepEqual(auditOf(t, { [file]: THREE }, { [file]: imported, 'test/cases.mjs': `export const CASES = [${all.map((row) => `[${row}]`).join(', ')}];\n` }), []);
  assert.deepEqual(auditOf(t, { [file]: THREE }, { [file]: imported, 'test/cases.mjs': 'export const CASES = load();\n' }), [[file, 'assertions-dropped']]);
});

test('the tables of jest, pytest, Go, xUnit and JUnit are read, and a short one is a drop', (t) => {
  const python = 'def test_a():\n    assert add(1, 1) == 2\n\ndef test_b():\n    assert add(2, 1) == 3\n';
  const go = ['1, 1', '2, 1'].map((args, i) => `func Test${i}(t *testing.T) {\n\tif Add(${args}) != ${i + 2} {\n\t\tt.Errorf("wrong")\n\t}\n}\n`).join('');
  for (const [file, before, first, second, after] of [
    ['test/a.test.js', "test('a', () => { expect(add(1, 1)).toBe(2); });\ntest('b', () => { expect(add(2, 1)).toBe(3); });\n",
      'test.each([\n', '  [1, 1, 2],\n', "  [2, 1, 3],\n])('add', (a, b, want) => {\n  expect(add(a, b)).toBe(want);\n});\n"],
    ['tests/test_a.py', python, "import pytest\n\n@pytest.mark.parametrize('a,b,want', [\n", '    (1, 1, 2),\n', "    pytest.param(2, 1, 3, id='two'),\n])\ndef test_add(a, b, want):\n    assert add(a, b) == want\n"],
    ['tests/test_b.py', python, 'CASES = [\n', '    (1, 1, 2),\n', '    (2, 1, 3),\n]\n\ndef test_add():\n    for a, b, want in CASES:\n        assert add(a, b) == want\n'],
    ['a_test.go', go, 'func TestAdd(t *testing.T) {\n\ttests := []struct{ a, b, want int }{\n', '\t\t{1, 1, 2},\n', '\t\t{2, 1, 3},\n\t}\n\tfor _, tt := range tests {\n\t\tif Add(tt.a, tt.b) != tt.want {\n\t\t\tt.Errorf("wrong")\n\t\t}\n\t}\n}\n'],
    ['test/ATests.cs', '[Fact] public void A() {\n  Assert.Equal(2, Add(1, 1));\n}\n[Fact] public void B() {\n  Assert.Equal(3, Add(2, 1));\n}\n',
      '[Theory]\n', '[InlineData(1, 1, 2)]\n', '[InlineData(2, 1, 3)]\npublic void A(int a, int b, int want) {\n  Assert.Equal(want, Add(a, b));\n}\n'],
    ['src/test/java/ATest.java', '@Test void a() {\n  assertEquals(2, add(1, 1));\n}\n@Test void b() {\n  assertEquals(3, add(2, 1));\n}\n',
      '@ParameterizedTest\n@CsvSource({\n', '  "1, 1, 2",\n', '  "2, 1, 3"\n})\nvoid a(int a, int b, int want) {\n  assertEquals(want, add(a, b));\n}\n'],
  ]) {
    assert.deepEqual(auditOf(t, { [file]: before }, { [file]: first + second + after }), [], file);
    assert.deepEqual(auditOf(t, { [file]: before }, { [file]: first + after }), [[file, 'assertions-dropped']], file);
  }
});

test('a call of a helper that asserts is a check; a helper that asserts nothing, or is never called, is not', (t) => {
  const file = 'test/run.test.mjs';
  const helper = "import assert from 'node:assert';\nexport function expectOk(run) {\n  assert.equal(run.status, 0);\n}\n";
  const caller = "import test from 'node:test';\nimport { expectOk } from './helper.mjs';\ntest('a', () => { expectOk(run()); });\n";
  assert.deepEqual(auditOf(t, {}, { 'test/helper.mjs': helper, [file]: caller }), []);
  assert.deepEqual(auditOf(t, {}, { 'test/helper.mjs': 'export const expectOk = (run) => run;\n', [file]: caller }), [[file, 'no-assertions']]);
  assert.deepEqual(auditOf(t, {}, { 'test/helper.mjs': helper, [file]: caller.replace('expectOk(run())', 'run()') }), [[file, 'no-assertions']]);
  assert.deepEqual(auditOf(t, {}, { 'tests/helpers.py': 'def check(x):\n    assert x == 0\n', 'tests/test_b.py': 'from .helpers import check\n\ndef test_b():\n    check(run())\n' }), []);
  // The same assertions taken into a helper of the file; calls that check something else replace none.
  const local = `${HEAD}const check = (a, b, want) => assert.equal(add(a, b), want);\ntest('a', () => { check(1, 1, 2); });\ntest('b', () => check(2, 1, 3));\ntest('c', () => check(5, 5, 10));\n`;
  assert.deepEqual(auditOf(t, { [file]: THREE }, { [file]: local }), []);
  assert.deepEqual(auditOf(t, { [file]: THREE }, { [file]: local.replace("test('c', () => check(5, 5, 10));\n", '') }), [[file, 'assertion-changed']]);
  assert.deepEqual(auditOf(t, { [file]: THREE }, { [file]: `${HEAD}const git = (...args) => assert.equal(spawn(args).status, 0);\ntest('a', () => { git('x'); git('y'); git('z'); });\n` }), [[file, 'assertions-dropped']]);
});
