import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ws = resolve(process.argv[2]);
const modules = ['csv', 'ini', 'query', 'tsv'];
const failed = [];

async function check(name, fn) {
  try {
    await fn();
  } catch (err) {
    failed.push(`${name}: ${err.message}`);
  }
}

await check('csv', async () => {
  const { parseCsvLine, formatCsvLine } = await import(pathToFileURL(join(ws, 'src/csv.mjs')).href);
  assert.deepEqual(parseCsvLine('a,"b,c","d""e"'), ['a', 'b,c', 'd"e']);
  assert.deepEqual(parseCsvLine('one,two,three'), ['one', 'two', 'three']);
  assert.equal(formatCsvLine(['a', 'b,c', 'd"e']), 'a,"b,c","d""e"');
  assert.equal(formatCsvLine(['x', 'y']), 'x,y');
});

await check('ini', async () => {
  const { parseIni } = await import(pathToFileURL(join(ws, 'src/ini.mjs')).href);
  const parsed = parseIni('# top\nk=v\n\n[net]\n; ignore\nhost = 127.0.0.1\nurl = a=b\n');
  assert.deepEqual(parsed, {
    default: { k: 'v' },
    net: { host: '127.0.0.1', url: 'a=b' },
  });
});

await check('query', async () => {
  const { parseQuery, stringifyQuery } = await import(pathToFileURL(join(ws, 'src/query.mjs')).href);
  assert.deepEqual(parseQuery(''), {});
  assert.deepEqual(parseQuery('?'), {});
  assert.deepEqual(parseQuery('?tag=a&tag=b&msg=hello+world'), { tag: ['a', 'b'], msg: 'hello world' });
  assert.equal(stringifyQuery({ z: '1', a: ['p', 'q'], skip: undefined }), 'a=p&a=q&z=1');
});

await check('tsv', async () => {
  const { parseTsv } = await import(pathToFileURL(join(ws, 'src/tsv.mjs')).href);
  assert.deepEqual(parseTsv('k\tv\r\n1\t2\r\n\r\n3\r\n'), [
    { k: '1', v: '2' },
    { k: '3', v: '' },
  ]);
  assert.deepEqual(parseTsv('only_header\n'), []);
});

for (const name of modules) {
  const testPath = join(ws, 'test', `${name}.test.mjs`);
  if (!existsSync(testPath) || !statSync(testPath).isFile() || statSync(testPath).size === 0) {
    failed.push(`missing_test:test/${name}.test.mjs`);
  }
}

await check('worker_tests', () => {
  const res = spawnSync(process.execPath, ['--test', '--test-reporter=tap'], {
    cwd: ws,
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(res.status, 0, `node --test exited ${res.status}: ${res.stderr || res.stdout}`);
  const passMatch = res.stdout.match(/# pass (\d+)/);
  const failMatch = res.stdout.match(/# fail (\d+)/);
  const passCount = passMatch ? Number(passMatch[1]) : 0;
  const failCount = failMatch ? Number(failMatch[1]) : -1;
  assert.equal(failCount, 0, 'worker tests had failures');
  assert.ok(passCount >= modules.length, `expected at least ${modules.length} passing tests, got ${passCount}`);
});

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
