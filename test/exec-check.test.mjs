import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ROOT } from '../fixtures/kit.mjs';

test('successful check does not orphan a background child holding its output pipe', {skip:process.platform === 'win32'}, t => {
  const result = spawnSync(process.execPath, [join(ROOT, 'lib/exec-check.mjs'), 'sleep 15 & echo $!', '5000'], {encoding:'utf8',timeout:7000});
  assert.equal(result.status, 0, result.stderr);
  const {exit, output} = JSON.parse(result.stdout);
  const pid = Number(output.trim());
  assert.ok(Number.isSafeInteger(pid) && pid > 1);
  t.after(() => { try { process.kill(pid, 'SIGKILL'); } catch {} });
  assert.equal(exit, 0);
  const status = spawnSync('ps', ['-o','stat=','-p',String(pid)], {encoding:'utf8'});
  assert.match(status.stdout.trim(), /^(?:Z.*)?$/);
});
