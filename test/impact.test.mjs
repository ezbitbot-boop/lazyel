import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { impactedTests } from '../lib/guards/impact.mjs';
import { ROOT, sandbox } from '../fixtures/kit.mjs';

const FILES = {
  'src/util.mjs': 'export const twice = (n) => n * 2;\n',
  'src/a.mjs': "import { twice } from './util.mjs';\nexport const four = twice(2);\n",
  'src/barrel.mjs': "export * from './a.mjs';\n",
  'src/lazy.cjs': "const load = () => require('./util.mjs');\nmodule.exports = { load };\n",
  'src/late.mjs': "export const later = () => import('./barrel.mjs');\n",
  'src/c.ts': 'export const c: number = 1;\n',
  'src/b.ts': "import { c } from './c.js';\nexport const b = c + 1;\n",
  'src/widgets/index.ts': "export { b } from '../b';\n",
  'src/loop1.mjs': "import './loop2.mjs';\n",
  'src/loop2.mjs': "import './loop1.mjs';\n",
  'src/alone.mjs': 'export const alone = 1;\n',
  'test/a.test.mjs': "import { four } from '../src/a.mjs';\n",
  'test/barrel.test.mjs': "import { four } from '../src/barrel.mjs';\n",
  'test/lazy.test.cjs': "const { load } = require('../src/lazy.cjs');\n",
  'test/late.spec.mjs': "import { later } from '../src/late.mjs';\n",
  'test/b.test.ts': "import { b } from '../src/widgets';\n",
  'test/loop.test.mjs': "import '../src/loop1.mjs';\n",
  'test/other.test.mjs': "import assert from 'node:assert';\n",
  'pkg/__init__.py': '',
  'pkg/core.py': 'def base():\n    return 1\n',
  'pkg/api.py': 'from .core import base\n\ndef call():\n    return base()\n',
  'pkg/cli.py': 'import pkg.api\n',
  'tests/test_api.py': 'from pkg.api import call\n',
  'tests/test_cli.py': 'from pkg import cli\n',
};

function workspace(t) {
  const box = sandbox(t);
  for (const [file, text] of Object.entries(FILES)) {
    mkdirSync(join(box.workspace, file, '..'), { recursive: true });
    writeFileSync(join(box.workspace, file), text);
  }
  return box;
}
const tests = (box, changed) => impactedTests(box.workspace, changed).tests.map((item) => item.test);

test('a changed file reaches the tests that import it, directly or through other files', (t) => {
  const box = workspace(t);
  // util is used by a (static), lazy.cjs (require) and, through a → barrel (re-export) → late (dynamic import).
  assert.deepEqual(tests(box, ['src/util.mjs']), ['test/a.test.mjs', 'test/barrel.test.mjs', 'test/late.spec.mjs', 'test/lazy.test.cjs']);
  assert.deepEqual(tests(box, ['src/alone.mjs']), []);
  assert.deepEqual(tests(box, ['test/other.test.mjs']), ['test/other.test.mjs']);
  const [hit] = impactedTests(box.workspace, ['src/a.mjs']).tests;
  assert.deepEqual(hit, { test: 'test/a.test.mjs', from: 'src/a.mjs', via: ['src/a.mjs', 'test/a.test.mjs'] });
});

test('TypeScript: a ".js" specifier that means a .ts file, an extensionless import, a folder index', (t) => {
  const box = workspace(t);
  assert.deepEqual(tests(box, ['src/c.ts']), ['test/b.test.ts']);
});

test('Python: relative and package imports', (t) => {
  const box = workspace(t);
  assert.deepEqual(tests(box, ['pkg/core.py']), ['tests/test_api.py', 'tests/test_cli.py']);
});

test('an import cycle ends, and a file that is not there is passed over', (t) => {
  const box = workspace(t);
  assert.deepEqual(tests(box, ['src/loop2.mjs', 'src/gone.mjs']), ['test/loop.test.mjs']);
});

function cli(box, args) {
  const addons = join(box.dir, 'addons');
  mkdirSync(addons, { recursive: true });
  const result = spawnSync(process.execPath, [join(ROOT, 'bin/lazyel'), ...args], {
    cwd: box.workspace, encoding: 'utf8', env: { ...process.env, LAZYEL_HOME: box.home, LAZYEL_CHECK: '', LAZYEL_ADDONS_DIR: addons },
  });
  return { code: result.status, out: result.stdout };
}

test('impact resolves explicit paths against the workspace before tracing imports', (t) => {
  const box = workspace(t);
  const absolute = join(box.workspace, 'src/c.ts');
  const result = cli(box, ['impact', './src/c.ts', absolute, 'src/widgets/../c.ts', '--json']);
  assert.equal(result.code, 0, result.out);
  const { changed, tests } = JSON.parse(result.out);
  assert.deepEqual(tests.map(hit => [hit.from, hit.test]), [['src/c.ts', 'test/b.test.ts']]);
  assert.deepEqual(changed, ['src/c.ts']);
  assert.deepEqual(impactedTests(box.workspace, [join(box.dir, 'src/c.ts')]).tests, []);
});

test('the CLI takes files, or what changed since a git ref', (t) => {
  const box = workspace(t);
  assert.deepEqual(cli(box, ['impact', 'src/c.ts']), {
    code: 0,
    out: 'test/b.test.ts ← src/c.ts (src/c.ts → src/b.ts → src/widgets/index.ts → test/b.test.ts)\n영향받는 시험 1개 (바뀐 파일 1개에서). 완료 확인을 이 파일들로 좁혀 자주 돌리고, 전체 시험은 끝에 한 번 돌린다\n',
  });
  assert.match(cli(box, ['impact', 'src/alone.mjs']).out, /^닿는 시험 파일이 없다 \(바뀐 파일 1개\)/);
  assert.equal(cli(box, ['impact']).code, 2);

  const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: box.workspace }).status, 0);
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'init');
  writeFileSync(join(box.workspace, 'pkg/core.py'), 'def base():\n    return 2\n');
  writeFileSync(join(box.workspace, 'test/new.test.mjs'), "import '../src/alone.mjs';\n");
  const changed = JSON.parse(cli(box, ['impact', '--json']).out);
  assert.deepEqual(changed.changed, ['pkg/core.py', 'test/new.test.mjs']);
  assert.deepEqual(changed.tests.map((item) => item.test), ['test/new.test.mjs', 'tests/test_api.py', 'tests/test_cli.py']);
});

test('a Python import over several lines, a template or query specifier and a __tests__ folder are followed', (t) => {
  const box = workspace(t);
  const put = (file, text) => {
    mkdirSync(join(box.workspace, file, '..'), { recursive: true });
    writeFileSync(join(box.workspace, file), text);
  };
  put('tests/test_wide.py', 'from pkg import (\n    core,  # base\n    cli,\n)\n');
  put('test/fresh.test.mjs', "await import(`../src/alone.mjs`);\nawait import('../src/alone.mjs?fresh=1');\n");
  put('src/__tests__/alone.mjs', "import '../alone.mjs';\n");
  assert.ok(tests(box, ['pkg/core.py']).includes('tests/test_wide.py'));
  assert.deepEqual(tests(box, ['src/alone.mjs']), ['src/__tests__/alone.mjs', 'test/fresh.test.mjs']);
});
