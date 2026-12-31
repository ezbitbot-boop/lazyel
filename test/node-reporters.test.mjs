import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox } from '../fixtures/kit.mjs';
import { shellExec } from '../lib/run.mjs';
import { nothingRan } from '../lib/guards/check-output.mjs';

function verdict(t, file, skip, reporter = '') {
  const {workspace:cwd} = sandbox(t);
  writeFileSync(join(cwd,file), `import test from 'node:test'; import assert from 'node:assert/strict';
    test${skip?'.skip':''}('${file}',()=>assert.equal(2+2,4));`);
  const cmd = ['node --test',reporter,file].filter(Boolean).join(' ');
  const run = shellExec(cmd,{cwd,timeoutMs:30000});
  assert.equal(run.exit,0,run.output);
  return nothingRan(cmd,run.output,cwd,run);
}

test('direct dot reporter collects skip totals for Unicode paths too', t => {
  assert.ok(verdict(t,'정산.test.mjs',true,'--test-reporter=dot'));
  assert.equal(verdict(t,'정산.test.mjs',false,'--test-reporter=dot'),null);
});

test('dot reports no passes for skipped tests in a quoted path with spaces', t => {
  const {workspace:cwd} = sandbox(t);
  writeFileSync(join(cwd,'정산 검증.test.mjs'), "import test from 'node:test'; test.skip('sum',()=>{});");
  for (const quote of process.platform === 'win32' ? ['"'] : ['"', "'"]) {
    const cmd = `node --test --test-reporter=dot ${quote}정산 검증.test.mjs${quote}`;
    const run = shellExec(cmd,{cwd,timeoutMs:30000});
    assert.equal(run.exit,0,run.output);
    assert.match(nothingRan(cmd,run.output,cwd,run) ?? '', /통과한 시험이 하나도 없다/);
  }
});

test('an unfiltered registered test can be named after its own file', t => {
  assert.equal(verdict(t,'z.test.mjs',false),null);
});

test('a file that registers a test under a condition and runs none proves nothing', t => {
  const {workspace:cwd} = sandbox(t);
  writeFileSync(join(cwd,'off.test.mjs'), "import test from 'node:test'; if (process.argv.includes('--never')) test('sum',()=>{});");
  const cmd = 'node --test off.test.mjs';
  const run = shellExec(cmd,{cwd,timeoutMs:30000});
  assert.equal(run.exit,0,run.output);
  assert.ok(nothingRan(cmd,run.output,cwd,run));
});
