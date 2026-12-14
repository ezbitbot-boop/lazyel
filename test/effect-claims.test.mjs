import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { effectClaim } from '../lib/guards/effect-claims.mjs';
import { checkRun, openRun, recordStep, reportRun, writeBrief } from '../lib/run.mjs';
import { context, fakeExec, sandbox } from '../fixtures/kit.mjs';

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
};

test('commit and push claims are judged by HEAD and recorded effects; negated lines are not claims', () => {
  const effects = [{ type: 'effect', status: 'done', receipt: 'abc1234' }];
  assert.equal(effectClaim('변경을 커밋했다', { openHead: 'a', head: 'a' }), 'commit');
  assert.equal(effectClaim('변경을 커밋했다', { openHead: 'a', head: 'b' }), null);
  assert.equal(effectClaim('Committed the fix', { openHead: null, head: null }), null);
  assert.equal(effectClaim('브랜치를 푸시했다', {}), 'outward');
  assert.equal(effectClaim('브랜치를 푸시했다', { effects }), null);
  assert.equal(effectClaim('Opened the PR and pushed', { effects: [{ status: 'uncertain', receipt: null }] }), 'outward');
  assert.equal(effectClaim('아직 커밋하지 않았다', { openHead: 'a', head: 'a' }), null);
  assert.equal(effectClaim('Did not push', {}), null);
});

test('the report marks a commit claim when HEAD has not moved since the run opened', (t) => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'app.mjs'), 'export const a = 1;\n');
  git(box.workspace, 'init', '-q');
  git(box.workspace, 'add', '-A');
  git(box.workspace, 'commit', '-qm', 'init');

  const ctx = context(box, { exec: fakeExec([{ exit: 0, output: 'ok\n' }]) });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'app.mjs' });
  writeFileSync(join(box.workspace, 'app.mjs'), 'export const a = 2;\n');
  checkRun(ctx);
  recordStep(ctx, { name: 'push', receipt: 'origin/main abc1234' });
  const did = ['app.mjs를 고치고 커밋했다', '원격에 푸시했다'];
  assert.equal(reportRun(ctx, { did }).status, 'gate');
  const { report } = reportRun(ctx, { did });
  assert.match(report.text, /\n- app\.mjs를 고치고 커밋했다 \[영수증 없음\]\n- 원격에 푸시했다\n/);
});
