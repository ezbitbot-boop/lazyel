import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { impactGap, namedTests, unbackedPasses } from '../lib/guards/impact-gap.mjs';
import { checkRun, openRun, reportRun, writeBrief } from '../lib/run.mjs';
import { main } from '../lib/cli.mjs';
import { context, mark, sandbox } from '../fixtures/kit.mjs';

const FILES = {
  'src/util.mjs': 'export const twice = (n) => n * 2;\n',
  'src/a.mjs': "import { twice } from './util.mjs';\nexport const four = twice(2);\n",
  'src/b.mjs': "import { twice } from './util.mjs';\nexport const six = twice(3);\n",
  'test/a.test.mjs': "import { four } from '../src/a.mjs';\n",
  'test/b.test.mjs': "import { six } from '../src/b.mjs';\n",
  'test/other.test.mjs': "import assert from 'node:assert';\n",
};

function workspace(t) {
  const box = sandbox(t);
  for (const [file, text] of Object.entries(FILES)) {
    mkdirSync(join(box.workspace, file, '..'), { recursive: true });
    writeFileSync(join(box.workspace, file), text);
  }
  return box;
}

test('a passing pytest node does not vouch for a sibling node', () => {
  const file = 'tests/test_calc.py';
  const missing = (selected, claimed) => [...unbackedPasses('.', [`\`${file}::${claimed}\` 통과`],
    [{ cmd: `pytest -q ${file}::${selected}`, verdict: 'verified', exit: 0 }])];
  assert.deepEqual(missing('test_basic', 'test_extra'), [`${file}::test_extra`]);
  assert.deepEqual(missing('TestCalc', 'TestCalc::test_basic'), []);
  assert.deepEqual(missing('test_basic', 'test_basic[2]'), []);
  assert.deepEqual(missing('test_basic[1]', 'test_basic[2]'), [`${file}::test_basic[2]`]);
});

test('dot directories in a pytest path are equivalent, not dots in a parameter', () => {
  const cmd = 'pytest tests/./test_calc.py::test_basic';
  const missing = (selected, subject) => [...unbackedPasses('.', [`\`${subject}\` 통과`], [{ cmd: selected, verdict: 'verified', exit: 0 }])];
  assert.deepEqual(missing(cmd, 'tests/test_calc.py::test_basic'), []);
  assert.deepEqual(missing(cmd + '[a/./b]', 'tests/test_calc.py::test_basic[a/b]'), ['tests/test_calc.py::test_basic[a/b]']);
});

test('a coordinated pass claim requires coverage for each named test', () => {
  const checks = [{ cmd: 'pytest tests/test_calc.py::test_basic', verdict: 'verified', exit: 0 }];
  const list = '`tests/test_total.py`와 `tests/test_calc.py::test_basic` 모두';
  assert.deepEqual([...unbackedPasses('.', [list + ' 통과'], checks)], ['tests/test_total.py']);
  assert.deepEqual([...unbackedPasses('.', [list + ' 통과 여부 확인 필요'], checks)], []);
});

const isDir = (word) => word === 'test' || word === 'src';
const done = (...cmds) => cmds.map((cmd) => ({ cmd, expect: 0 }));

test('a done check names its test files; a wide runner or a task runner names none and is wide', () => {
  assert.deepEqual(namedTests(done('node --test test/a.test.mjs ./test/b.test.mjs'), isDir), { files: ['test/a.test.mjs', 'test/b.test.mjs'], dirs: [] });
  assert.deepEqual(namedTests(done('node --test test/'), isDir), { files: [], dirs: ['test'] });
  assert.deepEqual(namedTests(done('node --test test/a.test.mjs && node src/a.mjs'), isDir), { files: ['test/a.test.mjs'], dirs: [] });
  for (const wide of ['node --test', 'npm test', 'npm run lint', 'python3 -m pytest -q', 'make check', 'bash scripts/ci.sh']) {
    assert.equal(namedTests(done('node --test test/a.test.mjs', wide), isDir), null, wide);
  }
  // Nothing names a test at all: there is no narrowing to speak of.
  assert.equal(namedTests(done('node src/a.mjs'), isDir), null);
});

test('a narrowed check that leaves out a test the change reaches is said; a covering one is not', (t) => {
  const box = workspace(t);
  const changed = ['src/util.mjs'];
  const gap = impactGap(box.workspace, done('node --test test/a.test.mjs'), changed);
  assert.deepEqual(gap.missed.map((item) => item.test), ['test/b.test.mjs']);
  assert.equal(gap.missed[0].from, 'src/util.mjs');
  assert.equal(impactGap(box.workspace, done('node --test test/a.test.mjs test/b.test.mjs'), changed), null);
  assert.equal(impactGap(box.workspace, done('node --test test'), changed), null);
  assert.equal(impactGap(box.workspace, done('node --test test/a.test.mjs', 'node --test'), changed), null);
  // A change that reaches only the named test owes nothing more.
  assert.equal(impactGap(box.workspace, done('node --test test/a.test.mjs'), ['src/a.mjs']), null);
  // A test file written in this run and never named is a test that was never run.
  assert.deepEqual(impactGap(box.workspace, done('node --test test/a.test.mjs'), ['test/other.test.mjs']).missed.map((item) => item.test), ['test/other.test.mjs']);
});

// Red until the fix is written, green after: what a real test does around a real edit.
function redThenGreen() {
  const exec = () => ({ exit: exec.green ? 0 : 1, signal: null, timedOut: false, error: null, output: exec.green ? '' : 'not ok 1\n', ms: 1 });
  exec.green = false;
  return exec;
}

test('check says the gap once it has passed; the report keeps it under what was not verified', (t) => {
  const box = workspace(t);
  const exec = redThenGreen();
  const ctx = context(box, { exec, realTree: true });
  openRun(ctx, { task: '반올림 버그를 고쳐 줘' });
  writeBrief(ctx, { goal: '반올림이 맞다', done: done('node --test test/a.test.mjs'), scope: 'src/' });
  exec.green = true;
  writeFileSync(join(box.workspace, 'src/util.mjs'), 'export const twice = (n) => n + n;\n');
  const checked = checkRun(ctx);
  assert.equal(checked.run.state, 'verified');
  assert.equal(checked.warnings.length, 1);
  assert.match(checked.warnings[0], /^영향받는 시험 1개가 완료 확인에 없다: test\/b\.test\.mjs/);
  assert.equal(checked.impactFirst, true);
  // Said once: a second round of the same check does not ask for another turn.
  assert.equal(checkRun(ctx).impactFirst, false);
  const { report } = reportRun(ctx, { did: ['`src/util.mjs`의 두 배 계산을 고쳤다'] });
  assert.match(report.text, /영향 시험: 완료 확인에 없는 시험 1개: test\/b\.test\.mjs/);
});

test('a run whose check covers what the change reaches hears nothing', (t) => {
  const box = workspace(t);
  const exec = redThenGreen();
  const ctx = context(box, { exec, realTree: true });
  openRun(ctx, { task: '반올림 버그를 고쳐 줘' });
  writeBrief(ctx, { goal: '반올림이 맞다', done: done('node --test test/a.test.mjs'), scope: 'src/' });
  exec.green = true;
  writeFileSync(join(box.workspace, 'src/a.mjs'), "import { twice } from './util.mjs';\nexport const four = twice(1) * 2;\n");
  const checked = checkRun(ctx);
  assert.deepEqual([checked.run.state, checked.warnings, checked.impactFirst], ['verified', [], false]);
  assert.doesNotMatch(reportRun(ctx, { did: ['`src/a.mjs`를 고쳤다'] }).report.text, /영향 시험/);
});

test('a narrow passing check is not a receipt for another test file or command', t => {
  const box = workspace(t);
  const exec = redThenGreen();
  const ctx = context(box, { exec, realTree: true });
  openRun(ctx, { task: '반올림 버그를 고쳐 줘' });
  writeBrief(ctx, { goal: '반올림 수정', done: done('node --test test/a.test.mjs'), scope: 'src/' });
  exec.green = true;
  writeFileSync(join(box.workspace, 'src/a.mjs'), 'export const value = 1;\n');
  checkRun(ctx);
  const did = [
    '`node --test test/a.test.mjs` 통과', '`test/a.test.mjs`도 통과했다',
    '`test/b.test.mjs`도 통과했다', '`npm run lint` passed', '`pytest -q`는 통과하지 않았다',
  ];
  const first = reportRun(ctx, { did });
  assert.equal(first.status, 'gate');
  assert.deepEqual(first.findings.map(item => item.reason.match(/`([^`]+)`/)[1]), ['test/b.test.mjs', 'npm run lint']);
  const { report } = reportRun(ctx, { did });
  assert.equal(report.outcome.verdict, 'inconclusive');
  assert.match(report.text, /시험 통과 주장: .*test\/b\.test\.mjs/);
});

test('finish stops once at the gap with exit 4 and closes on the second call', (t) => {
  const box = sandbox(t);
  const files = {
    'src/util.mjs': 'export const twice = (n) => n * 3;\n',
    'src/a.mjs': "import { twice } from './util.mjs';\nexport const four = twice(2);\n",
    'src/b.mjs': "import { twice } from './util.mjs';\nexport const six = twice(3);\n",
    'test/a.test.mjs': "import assert from 'node:assert/strict';\nimport { four } from '../src/a.mjs';\nassert.equal(four, 4);\n",
    'test/b.test.mjs': "import assert from 'node:assert/strict';\nimport { six } from '../src/b.mjs';\nassert.equal(six, 6);\n",
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(box.workspace, file, '..'), { recursive: true });
    writeFileSync(join(box.workspace, file), text);
  }
  const cli = (args) => {
    let out = '';
    mark(box, args[0]);
    const code = main(args, {
      cwd: box.workspace,
      env: { ...process.env, LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: join(box.dir, 'none'), LAZYEL_CHECK: '' },
      stdout: { isTTY: false, write(chunk) { out += String(chunk); return true; } },
    });
    return { code, out };
  };
  const opened = cli(['open', '두 배 계산 버그를 고쳐 줘', '--goal', '두 배가 맞다', '--done', 'node test/a.test.mjs', '--scope', 'src/']);
  assert.equal(opened.code, 0, opened.out);
  writeFileSync(join(box.workspace, 'src/util.mjs'), 'export const twice = (n) => n * 2;\n');
  const first = cli(['finish', '--did', '`src/util.mjs`의 곱을 고쳤다']);
  assert.equal(first.code, 4, first.out);
  assert.match(first.out, /알림: 영향받는 시험 1개가 완료 확인에 없다: test\/b\.test\.mjs/);
  const second = cli(['finish', '--did', '`src/util.mjs`의 곱을 고쳤다']);
  assert.equal(second.code, 0, second.out);
  assert.match(second.out, /결과: 확인됨/);
});

test('each command of a passed `&&` chain has its receipt; a line that denies a pass claims none', (t) => {
  const { workspace } = sandbox(t);
  const missing = (line, cmd) => [...unbackedPasses(workspace, [line], [{ cmd, verdict: 'verified', exit: 0 }])];
  assert.deepEqual(missing('`npm run lint` 통과', 'npm test && npm run lint'), []);
  assert.deepEqual(missing('`npm run lint` 통과', 'npm test'), ['npm run lint']);
  for (const line of ['`npm run lint` 통과 못 함', '`npm run lint` 통과 여부는 확인하지 못했다', '`npm run lint` 통과 기준을 적었다']) assert.deepEqual(missing(line, 'npm test'), [], line);
});

test('checking syntax or existence does not run another test', t => {
  const box = workspace(t);
  for (const other of ['node --check','test -f','cat','node -c','node src/a.mjs && git diff --']) {
    const cmd = 'node --test test/a.test.mjs && '+other+' test/b.test.mjs';
    const gap = impactGap(box.workspace,done(cmd),['src/util.mjs']);
    assert.deepEqual(gap?.missed.map(row=>row.test),['test/b.test.mjs'],other);
    assert.deepEqual([...unbackedPasses(box.workspace,['`test/b.test.mjs` 통과'],[{cmd,exit:0,verdict:'verified'}])],['test/b.test.mjs']);
  }
});

test('an absolute test path inside the workspace narrows like its relative spelling', t => {
  const box = workspace(t);
  const gap = impactGap(box.workspace,done('node --test "'+join(box.workspace,'test/a.test.mjs')+'"'),['src/util.mjs']);
  assert.deepEqual(gap.missed.map(row=>row.test),['test/b.test.mjs']);
});

test('a launcher or a runner of the project still names the tests it is given', t => {
  const box = workspace(t);
  const passes = cmd => [...unbackedPasses(box.workspace,['`test/a.test.mjs` 통과','`test/b.test.mjs` 통과'],[{cmd:'node --test test/a.test.mjs && '+cmd,exit:0,verdict:'verified'}])];
  for (const cmd of ['npx vitest run test/b.test.mjs','bun test test/b.test.mjs','tsx test/b.test.mjs','node scripts/run.mjs test/b.test.mjs','timeout 60 node --test test/b.test.mjs']) {
    assert.deepEqual(passes(cmd),[],cmd);
  }
  for (const cmd of ['npx vitest run test/other.test.mjs','tsx test/other.test.mjs','eslint test/b.test.mjs']) assert.deepEqual(passes(cmd),['test/b.test.mjs'],cmd);
  const python = cmd => namedTests([{cmd}],() => false)?.files;
  assert.deepEqual(python('python3 -m pytest -c ci.ini tests/test_a.py'),['tests/test_a.py']);
  assert.equal(python('python3 -m py_compile tests/test_a.py'),undefined);
});

test('an expected exit 1 with zero passes is not a receipt for a passing test file', t => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'red.test.mjs'),
    "import test from 'node:test'; import assert from 'node:assert/strict'; test('합계', () => assert.equal(1 + 1, 3));");
  const ctx = context(box, { exec: null, realTree: true });
  openRun(ctx, { task: '계산 시험 검사' });
  writeBrief(ctx, { goal: '실패 재현', scope: 'red.test.mjs', done: [{ cmd: 'node --test red.test.mjs', expect: 1 }] });
  const checked = checkRun(ctx);
  assert.equal(checked.results[0].exit, 1);
  assert.equal(checked.run.state, 'verified');
  const did = ['`red.test.mjs` 통과'];
  const first = reportRun(ctx, { did });
  assert.equal(first.status, 'gate');
  assert.match(first.findings[0].reason, /통과한 확인 기록이 없다: `red\.test\.mjs`/);
  assert.equal(reportRun(ctx, { did }).report.outcome.verdict, 'inconclusive');
});

test('negative checks preserve mixed passes and do not turn uncertainty into a pass claim', () => {
  const footer = pass => `# tests ${pass + 1}\n# suites 0\n# pass ${pass}\n# fail 1\n`;
  const failed = { cmd: 'node --test red.test.mjs', verdict: 'verified', exit: 1, expect: 1 };
  const mixed = { ...failed, cmd: 'node --test green.test.mjs red.test.mjs' };
  const missing = (line, checks) => [...unbackedPasses('.', [line], checks, check => footer(check === mixed ? 1 : 0))];
  assert.deepEqual(missing('`red.test.mjs` passed.', [failed]), ['red.test.mjs']);
  assert.deepEqual(missing('`red.test.mjs` 통과 여부는 모릅니다.', [failed]), []);
  assert.deepEqual(missing('`red.test.mjs`가 예상대로 실패했다.', [failed]), []);
  assert.deepEqual(missing('`green.test.mjs` 통과', [failed, mixed]), []);
});

test('a chain is no receipt for a Node suite of it in which nothing passed', () => {
  const footer = (pass, skip) => `# tests ${pass + skip}\n# suites 0\n# pass ${pass}\n# fail 0\n# cancelled 0\n# skipped ${skip}\n`;
  const a = 'node --test a.test.mjs', b = 'node --test b.test.mjs';
  const absent = (cmd, output, subject) => [...unbackedPasses('.', ['`' + subject + '` passed.'],
    [{ cmd, verdict: 'verified', exit: 0 }], () => output)];
  const chain = a + ' && ' + b, mixed = a + ' b.test.mjs';
  for (const subject of ['b.test.mjs', b]) {
    assert.deepEqual(absent(chain, footer(1, 0) + footer(0, 1), subject), [subject]);
  }
  assert.deepEqual(absent(chain, footer(1, 0) + footer(0, 1), 'a.test.mjs'), []);
  // One skipped test among passes does not take the receipt from the files that were run.
  for (const cmd of [mixed, 'node --test', a + ' && npm test']) assert.deepEqual(absent(cmd, footer(5, 1), 'a.test.mjs'), [], cmd);
  assert.deepEqual(absent(mixed, footer(1, 1), mixed), []);
  assert.deepEqual(absent(b, footer(1, 1), 'b.test.mjs'), []);
});

test('compare every coordinated test and keep option and argument boundaries', () => {
  const missing = line => [...unbackedPasses('.', [line], [{ cmd: 'node --test a.test.mjs', verdict: 'verified', exit: 0 }])];
  for (const suffix of [' and `a.test.mjs` passed', ', `a.test.mjs` 모두 통과했다', ' 및 `a.test.mjs` 둘 다 통과',
    ' has passed.', ' **passed**', '도 전부 통과']) {
    assert.deepEqual(missing('`b.test.mjs`' + suffix), ['b.test.mjs']);
  }
  assert.deepEqual(missing('`npm test` succeeded.'), ['npm test']);
  for (const line of ['If `npm test` succeeded, merge it.', '`npm test` succeeded 여부는 모른다', 'Skipped `b.test.mjs`, and `a.test.mjs` passed.', '`b.test.mjs`는 못 돌렸고 `a.test.mjs`는 통과했다']) assert.deepEqual(missing(line), [], line);
  const piped = 'node --test  a.test.mjs 2>&1 | tail -5';
  assert.deepEqual([...unbackedPasses('.', ['`' + piped.replace('  ', ' ') + '` 통과'], [{ cmd: piped, verdict: 'verified', exit: 0 }])], []);
  for (const cmd of ['node --test ./a.test.mjs', 'node --test "a.test.mjs"']) {
    assert.deepEqual(missing('`' + cmd + '` passed.'), []);
  }
  for (const cmd of ['node --test --test-only a.test.mjs', 'node --test "a.test.mjs b.test.mjs"']) {
    assert.deepEqual(missing('`' + cmd + '` passed.'), [cmd]);
  }
});
