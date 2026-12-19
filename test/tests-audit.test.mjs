import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

let templateRepo = null;
function getTemplateRepo() {
  if (templateRepo) return templateRepo;
  const dir = mkdtempSync(join(tmpdir(), 'lazyel-audit-tpl-'));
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
  process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
  templateRepo = dir;
  return dir;
}

function initRepo(t) {
  const box = sandbox(t);
  cpSync(getTemplateRepo(), box.workspace, { recursive: true });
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
