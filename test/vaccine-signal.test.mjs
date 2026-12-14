import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { vaccineGreen, vaccineSignal } from '../lib/vaccine-signal.mjs';

function tap(t, body) {
  const dir = mkdtempSync(join(tmpdir(), 'vaccine-signal-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'case.mjs'), `import test from 'node:test'; import assert from 'node:assert/strict';\n${body}`);
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'case.mjs'], { cwd: dir, env: {...process.env,NODE_TEST_CONTEXT:undefined}, encoding: 'utf8' });
  assert.ok([0, 1].includes(run.status));
  return run.stdout;
}
const name = 'enforces limit 17';
const named = (body, label = name) => `test(${JSON.stringify(label)}, async () => { ${body} });`;
for (const [category, violation, valid, other] of [
  ['assertion-mismatch', 'assert.equal(3, 4)', 'assert.equal(4, 4)', 'throw Error("assertion mismatch")'],
  ['missing-expected-rejection', 'await assert.rejects(Promise.resolve(3))', 'await assert.rejects(Promise.reject(Error("failure")))', 'await assert.rejects(Promise.reject(Error("wrong")), /right/)'],
]) {
  test(`${category}: promote only the supported violation`, t => {
    const failed = tap(t, named(violation));
    const s = vaccineSignal(failed);
    assert.deepEqual(s, { id: s?.id, name, category });
    assert.ok(s.id);
    assert.deepEqual(vaccineSignal(tap(t, named(violation.replace('3', '999')))), s);
    const pass = tap(t, named(valid));
    assert.equal(vaccineGreen(pass, name), true);
    assert.equal(vaccineGreen(failed, name), false);
    assert.equal(vaccineSignal(pass), null);
    assert.equal(vaccineSignal(tap(t, named(other))), null);
    assert.notEqual(vaccineSignal(tap(t, named(violation, 'enforces limit 18')))?.id, s.id);
  });
}
test('identity controls do not promote adjacent or ambiguous evidence', t => {
  const fail = named('assert.equal(1,2)');
  const mismatch = vaccineSignal(tap(t, fail));
  const missing = vaccineSignal(tap(t, named('await assert.rejects(Promise.resolve())')));
  assert.notEqual(mismatch.id, missing.id);
  for (const text of [`FAIL ${name}\nAssertionError [ERR_ASSERTION]`, `log: not ok 1 - ${name}`, tap(t, fail + fail), tap(t, `test.todo('${name}');`), tap(t, `test.skip('${name}');`)]) {
    assert.equal(vaccineSignal(text), null);
    assert.equal(vaccineGreen(text, name), false);
  }
  for (const body of [named('') + named(''), named('', 'adjacent'), named('') + named('throw Error()', 'other')]) {
    assert.equal(vaccineGreen(tap(t, body), name), false);
  }
});
