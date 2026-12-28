import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { context, fakeExec, sandbox, NEON } from '../fixtures/kit.mjs';
import { checkRun, openRun, writeBrief } from '../lib/run.mjs';
import { initVerifySkill, readVerifySkill } from '../lib/verify-skill.mjs';

test('an expected failure verifies the negative control but leaves the default procedure a draft', t => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'package.json'), JSON.stringify({ scripts:{ test:'node check.cjs' } }));
  writeFileSync(join(box.workspace, 'check.cjs'), 'process.exitCode=1');
  initVerifySkill(box.workspace);
  const ctx = context(box, { model:NEON, exec:fakeExec([{ exit:1, output:'rejected' }]) });
  openRun(ctx, { task:'계산 수정' });
  writeBrief(ctx, { goal:'실패 상태 확인', scope:'check.cjs', done:[{ cmd:'npm test', expect:1 }] });
  assert.equal(checkRun(ctx).results[0].verdict, 'verified');
  assert.ok(readVerifySkill(box.workspace).draft);
});
