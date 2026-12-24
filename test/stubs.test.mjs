import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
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

const criticalIn = (t, before, after) => {
  const { workspace } = repo(t);
  const put = (files) => Object.entries(files).forEach(([name, text]) => (text === null ? rmSync(join(workspace, name)) : writeFileSync(join(workspace, name), text)));
  const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: workspace }).status, 0);
  put(before);
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', 'before');
  put(after);
  return auditStubs(workspace, 'HEAD').filter((hit) => hit.severity === 'critical').map((hit) => [hit.file, hit.kind]);
};

test('a method that subclasses fill in is not a stub; a function, or a method nobody overrides, is', (t) => {
  const abstract = 'class Store(ABC):\n    @abstractmethod\n    def load(self):\n        raise NotImplementedError\n';
  const base = 'class Store:\n    def load(self):\n        raise NotImplementedError\n';
  assert.deepEqual(criticalIn(t, {}, { 'src/a.py': abstract }), []);
  assert.deepEqual(criticalIn(t, {}, { 'src/a.py': base, 'src/b.py': 'from a import Store\nclass Disk(Store):\n    def load(self):\n        return 1\n' }), []);
  assert.deepEqual(criticalIn(t, {}, { 'src/a.js': "class A {\n  load() {\n    throw new Error('not implemented');\n  }\n}\nclass B extends A {\n  load() {\n    return 1;\n  }\n}\n" }), []);
  assert.deepEqual(criticalIn(t, {}, { 'src/a.py': `${base}class Disk(Store):\n    pass\n` }), [['src/a.py', 'stub']]);
  assert.deepEqual(criticalIn(t, {}, { 'src/a.py': 'def load():\n    raise NotImplementedError\n' }), [['src/a.py', 'stub']]);
});

test('catching the error, prose, a status table and generated code are not stubs', (t) => {
  assert.deepEqual(criticalIn(t, {}, {
    'src/a.py': 'try:\n    run()\nexcept NotImplementedError:\n    other()\n',
    'src/a.js': "// AbortSignal.any is not implemented in Safari 16\nexport const S = {\n  501: 'Not Implemented',\n};\n",
    'src/b.js': '// The proxy answers 501 Not Implemented for PATCH.\nexport const n = 1;\n',
    'src/x_pb2_grpc.py': "class S(object):\n    def Get(self, request, context):\n        raise NotImplementedError('Method not implemented!')\n",
    'src/b.py': 'import yaml  # type: ignore[import-untyped]\n',
  }), []);
});

test('a stub in the words of each language and an empty catch over two lines are critical', (t) => {
  for (const [name, text, kind] of [
    ['src/a.kt', 'fun f(): Int = TODO("later")\n', 'stub'],
    ['src/a.cs', 'int F() => throw new NotImplementedException();\n', 'stub'],
    ['src/a.go', 'func F() { panic("unimplemented") }\n', 'stub'],
    ['src/a.js', "export function f() { throw new Error('TODO'); }\n", 'stub'],
    ['src/b.js', "export function f() { throw new Error('아직 구현되지 않았습니다'); }\n", 'stub'],
    ['src/c.js', 'try {\n  run();\n} catch (error) {\n}\n', 'suppress'],
    ['src/e.js', "export const list = (req, res) => res.status(501).json({ error: 'not implemented' });\n", 'stub'],
    ['src/d.js', 'if (process.env.VITEST) fake();\n', 'test-branch'],
  ]) assert.deepEqual(criticalIn(t, {}, { [name]: text }), [[name, kind]], name);
  assert.deepEqual(criticalIn(t, {}, { 'src/c.js': 'try {\n  run();\n} catch {\n  // already gone\n}\n' }), []);
});

test('a line that was there before is not added by moving, indenting or editing it', (t) => {
  const old = 'step();\ntry { run(1); } catch {}\n';
  assert.deepEqual(criticalIn(t, { 'src/a.js': old }, { 'src/a.js': null, 'src/b.js': old }), []);
  assert.deepEqual(criticalIn(t, { 'src/a.js': old }, { 'src/a.js': 'if (ready) {\n  step();\n  try { run(1); } catch {}\n}\n' }), []);
  assert.deepEqual(criticalIn(t, { 'src/a.js': old }, { 'src/a.js': old.replace('run(1)', 'run(2)') }), []);
  assert.deepEqual(criticalIn(t, { 'src/a.js': old }, { 'src/a.js': `${old}try { more(); } catch {}\n` }), [['src/a.js', 'suppress']]);
});

test('a stub added to a file with a Korean name or a space in its name is found', (t) => {
  for (const name of ['src/가격.js', 'src/my price.js']) {
    assert.deepEqual(criticalIn(t, { [name]: 'export const a = 1;\n' }, { [name]: "export const a = 1;\nexport function f() { throw new Error('not implemented'); }\n" }), [[name, 'stub']]);
  }
});

test('a promise or an exception swallowed whole is listed, not critical; one that is handled or narrow is not listed', (t) => {
  const { workspace } = repo(t);
  const hits = (name, text) => {
    writeFileSync(join(workspace, name), text);
    const found = auditStubs(workspace, 'HEAD').map((hit) => [hit.kind, hit.severity]);
    rmSync(join(workspace, name));
    return found;
  };
  for (const text of ['save().catch(() => {});\n', 'save().catch((error) => { });\n', 'save().catch(function () {});\n']) assert.deepEqual(hits('src/a.js', text), [['suppress', 'warn']], text);
  for (const text of ['try:\n    run()\nexcept:\n    pass\n', 'try:\n    run()\nexcept Exception as error:\n    pass\n']) assert.deepEqual(hits('src/a.py', text), [['suppress', 'warn']], text);
  assert.deepEqual(hits('src/a.js', 'save().catch((error) => log(error));\nsave().catch(() => { /* gone already */ });\n'), []);
  assert.deepEqual(hits('src/a.py', 'try:\n    run()\nexcept KeyError:\n    pass\nexcept Exception:\n    log()\n'), []);
});
