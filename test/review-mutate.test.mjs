import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { context, sandbox } from '../fixtures/kit.mjs';
import { mutate } from '../lib/mutate.mjs';

function experiment(t, file = 'cli.mjs') {
  const ctx = context(sandbox(t), {exec:null});
  const path = join(ctx.workspace, file);
  const source = 'console.log(Number(process.argv[2]) * 2);';
  writeFileSync(path, source);
  writeFileSync(join(ctx.workspace, 'verify.mjs'), [
    "import {execFileSync} from 'node:child_process';",
    `const out = execFileSync(process.execPath, [${JSON.stringify(file)}, '2']);`,
    "if (Number(out) !== 4) { console.error('wrong product'); process.exitCode = 1; }",
  ].join('\n'));
  const verify = {name:'verify', cmd:'node verify.mjs'};
  const run = cmd => mutate(ctx, {file, find:'* 2', replace:'* 3', expect:'wrong product',
    checks:[{name:'smoke', cmd}, verify], require:['verify']});
  return {path, run, source};
}

for (const [command, output] of [
  ['node cli.mjs 2', '6'], ['node ./cli.mjs 3', '9'], ['node "cli.mjs" -1', '-3'],
  ['node --no-warnings cli.mjs 0', '0'], ['node cli.mjs 2.5', '7.5'], ['node cli.mjs 4 --verbose', '12'],
  ['node cli.mjs 10 > result.txt', ''], ['node cli.mjs 2 && node cli.mjs 3', '6\n9'],
  ['node "ABS" 2', '6'], ['node --trace-warnings ./cli.mjs 9', '27'],
]) test('mutate allows product smoke check ' + command, t => {
  const {path, run, source} = experiment(t);
  const result = run(command.replace('ABS', () => path));
  assert.equal(result.status, 'verified', result.reason);
  assert.deepEqual(result.checks.map(c => c.result), ['missed','caught']);
  assert.equal(result.checks[0].tail.join('\n'), output);
  assert.equal(readFileSync(path, 'utf8'), source);
});

test('mutate still excludes direct test entries with or without test names', t => {
  assert.throws(() => experiment(t, 'cli.test.mjs').run('node cli.test.mjs 2'), /검사 파일/);
  assert.throws(() => experiment(t).run('node --test cli.mjs'), /검사 파일/);
});
