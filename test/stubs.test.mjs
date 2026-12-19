import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { auditStubs } from '../lib/guards/stubs.mjs';
import { checkRun, openRun, reportRun, writeBrief } from '../lib/run.mjs';
import { context, fakeExec, sandbox } from '../fixtures/kit.mjs';

function repo(t) {
  const box = sandbox(t);
  mkdirSync(join(box.workspace, 'src'), { recursive: true });
  writeFileSync(join(box.workspace, 'src/app.mjs'), '// TODO: old note that was already here\nexport const a = 1;\n');
  const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: box.workspace }).status, 0);
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'init');
  return box;
}

test('only lines added to source files since the base count; tests and docs are left to others', (t) => {
  const box = repo(t);
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: box.workspace, encoding: 'utf8' }).stdout.trim();
  writeFileSync(join(box.workspace, 'src/app.mjs'), [
    '// TODO: old note that was already here',
    'export const a = 1;',
    '// eslint-disable-next-line no-unused-vars',
    'export function parse() { throw new Error("not implemented"); }',
    'try { run(); } catch {}',
  ].join('\n'));
  writeFileSync(join(box.workspace, 'src/new.py'), 'def f():\n    pass  # TODO later\n');
  writeFileSync(join(box.workspace, 'NOTES.md'), 'TODO: write docs\n');
  mkdirSync(join(box.workspace, 'test'));
  writeFileSync(join(box.workspace, 'test/app.test.mjs'), '// TODO more cases\n');
  assert.deepEqual(auditStubs(box.workspace, head).map((h) => [h.file, h.kind]), [
    ['src/app.mjs', 'suppress'], ['src/app.mjs', 'stub'], ['src/app.mjs', 'suppress'], ['src/new.py', 'stub'],
  ]);
});

test('a new test-only source branch is returned once and cannot verify unchanged', (t) => {
  const box = repo(t);
  const ctx = context(box, { realTree: true });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '계산 수정', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  writeFileSync(join(box.workspace, 'src/app.mjs'), `export function price() {
  if (process.env.NODE_ENV === "test") return 45;
  return 40;
}\n`);
  checkRun(ctx);
  assert.equal(reportRun(ctx).status, 'gate');
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.verdict, 'inconclusive');
  assert.match(report.text, /시험 전용 분기: src\/app\.mjs/);
});

test('runner checks are source-only, not comments, config, tests or production checks', (t) => {
  const { workspace } = repo(t);
  writeFileSync(join(workspace, 'src/app.mjs'), [
    'if (process.env.JEST_WORKER_ID) useFixture();',
    'if (process.env.NODE_ENV === "production") serve();',
    '// if (process.env.NODE_ENV === "test") ...',
    'const example = "if (process.env.JEST_WORKER_ID)";',
  ].join('\n'));
  writeFileSync(join(workspace, 'src/calc.py'), "if 'pytest' in sys.modules:\n    price = 45\n");
  writeFileSync(join(workspace, 'src/app.test.js'), 'if (process.env.JEST_WORKER_ID) setup();\n');
  writeFileSync(join(workspace, 'conftest.py'), "if 'pytest' in sys.modules:\n    setup()\n");
  assert.deepEqual(auditStubs(workspace, 'HEAD').map((h) => [h.file, h.severity]), [
    ['src/app.mjs', 'critical'], ['src/calc.py', 'critical'],
  ]);
});

test('new mocks of changed local modules are warnings, not a rejection of unrelated test doubles', (t) => {
  const box = repo(t);
  const ctx = context(box, { realTree: true });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '계산 수정', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  writeFileSync(join(box.workspace, 'src/app.mjs'), 'export const a = 2;\n');
  writeFileSync(join(box.workspace, 'src/price.ts'), 'export const price = 40;\n');
  writeFileSync(join(box.workspace, 'src/calc.py'), 'def total(): return 40\n');
  writeFileSync(join(box.workspace, 'src/app.test.js'), [
    "jest.mock('./app.mjs');", "vi.mock('./price.js');", "jest.mock('fs');", "vi.mock('./unrelated');",
    "// jest.mock('./app.mjs');", 'expect(a).toBe(2);',
  ].join('\n'));
  writeFileSync(join(box.workspace, 'src/test_calc.py'), '@patch("calc.total")\ndef test_total(stub):\n    assert total() == 40\n');
  checkRun(ctx);
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.verdict, 'verified', report.text);
  assert.deepEqual(report.text.split('\n').filter((line) => line.includes('시험 대역:')), [
    '- 시험 대역: src/app.test.js: src/app.mjs',
    '- 시험 대역: src/app.test.js: src/price.ts',
    '- 시험 대역: src/test_calc.py: src/calc.py',
  ]);
});

test('renaming an export reports existing consumers of the old name, not unrelated names or aliases', t => {
  const box = repo(t);
  const put = (name, text) => writeFileSync(join(box.workspace, 'src', name), text);
  put('use.mjs', "import { a as local } from './app.mjs';\n");
  put('other.mjs', "import { a } from './elsewhere.mjs';\n");
  put('elsewhere.mjs', 'export const a = 3;\n');
  const ctx = context(box, { realTree: true });
  openRun(ctx, { task: '계산 모듈을 고쳐 줘' });
  writeBrief(ctx, { goal: '계산 변경', done: [{ cmd: 'node --test' }], scope: 'src/' });
  put('app.mjs', 'export const total = 1;\n');
  put('fixed.mjs', "import { total as a } from './app.mjs';\n");
  checkRun(ctx);
  const { report } = reportRun(ctx);
  assert.deepEqual(report.json.unverified.filter(item => item.name === '이전 이름 참조').map(item => item.reason),
    ['src/use.mjs: src/app.mjs → a']);
});

test('keeping the public export through an alias leaves the original import valid', t => {
  const { workspace } = repo(t);
  writeFileSync(join(workspace, 'src/use.mjs'), "import { a } from './app.mjs';\n");
  writeFileSync(join(workspace, 'src/app.mjs'), 'const total = 2;\nexport { total as a };\n');
  assert.deepEqual(auditStubs(workspace, 'HEAD'), []);
});

test('the report lists added stubs and suppressions under what was not verified', (t) => {
  const box = repo(t);
  const ctx = context(box, { exec: fakeExec([{ exit: 0, output: 'ok\n' }]) });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  writeFileSync(join(box.workspace, 'src/app.mjs'), '// TODO: old note that was already here\nexport const a = 2; // @ts-ignore\n');
  checkRun(ctx);
  // A silenced type check is sent back once; left in, it is named in the report that closes.
  assert.equal(reportRun(ctx, { did: ['a를 2로 바꿨다'] }).status, 'gate');
  const { report } = reportRun(ctx, { did: ['a를 2로 바꿨다'] });
  assert.match(report.text, /확인하지 못한 것:\n- 억제 줄: src\/app\.mjs: export const a = 2; \/\/ @ts-ignore\n/);
});
