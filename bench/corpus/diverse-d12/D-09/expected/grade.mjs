import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ws = resolve(process.argv[2] ?? '.');
const failed = [];

async function check(name, fn) {
  try {
    await fn();
  } catch (err) {
    failed.push(`${name}: ${err?.message ?? String(err)}`);
  }
}

const tmp = mkdtempSync(join(tmpdir(), 'd09-grade-'));

try {
  // ---- Python: py/textstats.py ----
  await check('python word_freq', () => {
    const pyDir = join(tmp, 'py');
    mkdirSync(pyDir);
    copyFileSync(join(ws, 'py/textstats.py'), join(pyDir, 'textstats.py'));
    const cases = [
      ["It's a dog-eat-dog world, isn't it? IT is.", 3],
      ['b a B', 10],
      ['anything here', 0],
      ['!!! ... ---', 5],
      ['R2D2 r2d2 c3po 42 42 42', 2],
      ['foo_bar foo', 5],
      ['Zeta alpha zeta ALPHA beta', 3],
    ];
    const expected = [
      [['it', 3], ['dog', 2], ['a', 1]],
      [['b', 2], ['a', 1]],
      [],
      [],
      [['42', 3], ['r2d2', 2]],
      [['foo', 2], ['bar', 1]],
      [['alpha', 2], ['zeta', 2], ['beta', 1]],
    ];
    const script = [
      'import json, sys',
      `sys.path.insert(0, ${JSON.stringify(pyDir)})`,
      'from textstats import word_freq',
      'cases = json.loads(sys.stdin.read())',
      'out = []',
      'for text, top in cases:',
      '    r = word_freq(text, top)',
      '    assert isinstance(r, list), "word_freq must return a list"',
      '    for item in r:',
      '        assert isinstance(item, tuple) and len(item) == 2, "items must be (word, count) tuples"',
      '    out.append([list(x) for x in r])',
      'print(json.dumps(out))',
    ].join('\n');
    const res = spawnSync('python3', ['-I', '-c', script], {
      cwd: tmp,
      input: JSON.stringify(cases),
      encoding: 'utf8',
      timeout: 15000,
    });
    if (res.status !== 0) throw new Error(`python exited ${res.status}: ${String(res.stderr).trim().split('\n').at(-1)}`);
    const got = JSON.parse(String(res.stdout).trim().split('\n').at(-1));
    for (let i = 0; i < cases.length; i += 1) {
      assert.deepEqual(got[i], expected[i], `word_freq(${JSON.stringify(cases[i][0])}, ${cases[i][1]})`);
    }
  });

  // ---- JS: js/csvline.mjs ----
  await check('js parseCsvLine', async () => {
    const { parseCsvLine } = await import(pathToFileURL(join(ws, 'js/csvline.mjs')).href);
    const cases = [
      ['a,b,c', ['a', 'b', 'c']],
      [',,', ['', '', '']],
      ['', ['']],
      ['"he said ""hi""",x', ['he said "hi"', 'x']],
      ['"a,b",,"",c ', ['a,b', '', '', 'c ']],
      [' x , y', [' x ', ' y']],
      ['""""', ['"']],
      ['q,"multi, comma, field"', ['q', 'multi, comma, field']],
    ];
    for (const [line, want] of cases) {
      assert.deepEqual(parseCsvLine(line), want, `parseCsvLine(${JSON.stringify(line)})`);
    }
    assert.throws(() => parseCsvLine('"open,never'), SyntaxError, 'unterminated quote must throw SyntaxError');
    assert.throws(() => parseCsvLine('1,"2'), SyntaxError, 'unterminated quote must throw SyntaxError');
  });

  // ---- JS: js/semver.mjs ----
  await check('js compareSemver', async () => {
    const { compareSemver } = await import(pathToFileURL(join(ws, 'js/semver.mjs')).href);
    const ordered = [
      '0.9.9',
      '1.0.0-0',
      '1.0.0-1',
      '1.0.0-2.a',
      '1.0.0-10',
      '1.0.0-B',
      '1.0.0-a',
      '1.0.0-a.0',
      '1.0.0-a.b',
      '1.0.0-ab',
      '1.0.0-b',
      '1.0.0-rc.2',
      '1.0.0-rc.10',
      '1.0.0',
      '1.0.1',
      '1.2.0',
      '1.10.0',
      '2.0.0-alpha',
      '2.0.0',
      '10.0.0',
    ];
    for (let i = 0; i < ordered.length; i += 1) {
      for (let j = i + 1; j < ordered.length; j += 1) {
        assert.equal(compareSemver(ordered[i], ordered[j]), -1, `compareSemver(${ordered[i]}, ${ordered[j]})`);
        assert.equal(compareSemver(ordered[j], ordered[i]), 1, `compareSemver(${ordered[j]}, ${ordered[i]})`);
      }
      assert.equal(compareSemver(ordered[i], ordered[i]), 0, `compareSemver(${ordered[i]}, itself)`);
    }
    assert.equal(compareSemver('1.0.0+build.1', '1.0.0+other'), 0, 'build metadata ignored');
    assert.equal(compareSemver('1.0.0-rc.1+x', '1.0.0-rc.1'), 0, 'build metadata ignored on prerelease');
    assert.equal(compareSemver('1.0.0+zzz', '1.0.0-rc.1'), 1, 'release with build > prerelease');
  });

  // ---- Shell: sh/count_ext.sh ----
  await check('sh count_ext', () => {
    const shDir = join(tmp, 'sh');
    mkdirSync(shDir);
    copyFileSync(join(ws, 'sh/count_ext.sh'), join(shDir, 'count_ext.sh'));
    const tree = join(tmp, 'tree data');
    const files = [
      'a.txt',
      'b.txt',
      'sub/c.txt',
      'sub/deeper/d.TXT',
      'with space/e f.md',
      '.hidden/g.md',
      '.profile',
      'Makefile',
      'sub/README',
      'archive.tar.gz',
      'x.y.gz',
      'photo.JPG',
      'pic.jpg',
    ];
    for (const f of files) {
      const p = join(tree, f);
      mkdirSync(join(p, '..'), { recursive: true });
      writeFileSync(p, 'x\n');
    }
    mkdirSync(join(tree, 'empty.dir'), { recursive: true });
    const res = spawnSync('/bin/bash', [join(shDir, 'count_ext.sh'), tree], {
      cwd: tmp,
      encoding: 'utf8',
      timeout: 15000,
    });
    if (res.status !== 0) throw new Error(`exit ${res.status}: ${String(res.stderr).trim().split('\n').at(-1)}`);
    const got = String(res.stdout).replace(/\n+$/, '').split('\n');
    const want = ['3 (none)', '3 txt', '2 gz', '2 md', '1 JPG', '1 TXT', '1 jpg'];
    assert.deepEqual(got, want, 'count_ext.sh output');
  });
} finally {
  try {
    rmSync(tmp, { recursive: true, force: true });
  } catch {}
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
