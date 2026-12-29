import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../lib/cli.mjs';
import { commitDraft } from '../lib/commit-msg.mjs';
import { gateStats, statsLines } from '../lib/stats.mjs';
import { cancelRun, checkRun, closedOutcome, listRuns, openRun, reportRun, writeBrief } from '../lib/run.mjs';
import { context, fakeExec, sandbox } from '../fixtures/kit.mjs';

const BRIEF = { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' };
const FAIL = { exit: 1, output: 'not ok 1 - parser keeps the tail\n' };

// One run from open to closed. `reports` are the --did lines of each report call, in order.
function oneRun(box, results, reports, fingerprints = null) {
  const ctx = context(box, { exec: fakeExec(results), fingerprints });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, BRIEF);
  for (let i = 0; i < results.length; i += 1) checkRun(ctx);
  let out;
  for (const did of reports) out = reportRun(ctx, { did });
  assert.equal(out.status, 'reported');
}

test('stats counts how each closed run ended and, per gate, how many returned reports came back corrected', (t) => {
  const box = sandbox(t);
  oneRun(box, [{ exit: 0 }], [['파서의 꼬리 처리를 바꿨다']]);
  // Sent back for a claim with no receipt, then closed with the same claim: not corrected.
  oneRun(box, [FAIL], [['파서를 고쳤다'], ['파서를 고쳤다']]);
  // Sent back for the same reason, then closed without the claim: corrected.
  oneRun(box, [FAIL], [['파서를 고쳤다'], ['원인을 찾지 못했다']]);
  const stats = gateStats(box.workspace);
  assert.equal(stats.closed, 3);
  assert.deepEqual(stats.outcomes, { verified: 1, failed: 2 });
  assert.deepEqual(stats.gates.claims, { returned: 2, corrected: 1 });
  assert.deepEqual(stats.gates.docFacts, { returned: 0, corrected: 0 });
  assert.deepEqual([stats.checks.rounds, stats.checks.failed, stats.checks.flaky], [3, 2, 0]);
  const text = statsLines(stats).join('\n');
  assert.match(text, /닫힌 실행 3개: 확인됨 1, 실패 2/);
  assert.match(text, /확인 기록 없는 주장: 되돌림 2번 중 1번 고쳐서 닫음/);
  assert.match(text, /비용은 세지 않는다/);
});

test('archiving a report leaves its claim correction unknown', t => {
  const box = sandbox(t);
  oneRun(box, [FAIL], [['파서를 고쳤다'], ['파서를 고쳤다']]);
  renameSync(join(listRuns(box.workspace)[0].dir, 'report.md'), join(box.dir, 'archive.md'));
  const stats = gateStats(box.workspace);
  assert.deepEqual(stats.gates.claims, {returned: 1, corrected: 0, unknown: 1});
  assert.match(statsLines(stats).join('\n'), /고쳐서 닫음, 보고서 미확인 1건/);
});

test('a denied report affects only its claim correction, not other checks or runs', {
  skip: process.platform === 'win32' || process.getuid?.() === 0,
}, t => {
  const box = sandbox(t);
  oneRun(box, [FAIL], [['파서를 고쳤다'], ['파서를 고쳤다']]);
  const file = join(listRuns(box.workspace)[0].dir, 'report.md');
  oneRun(box, [{exit: 0}], [['파서를 확인했다']]);
  chmodSync(file, 0o000);
  try {
    const stats = gateStats(box.workspace);
    assert.deepEqual(stats.outcomes, {failed: 1, verified: 1});
    assert.deepEqual(stats.gates.claims, {returned: 1, corrected: 0, unknown: 1});
    assert.equal(stats.checks.rounds, 2);
  } finally { chmodSync(file, 0o600); }
});

test('a report closed with the older wording of the unbacked mark still counts as not corrected', (t) => {
  const box = sandbox(t);
  oneRun(box, [FAIL], [['파서를 고쳤다'], ['파서를 고쳤다']]);
  const file = join(listRuns(box.workspace)[0].dir, 'report.md');
  const text = readFileSync(file, 'utf8');
  assert.match(text, /\[확인 기록 없음\]/);
  writeFileSync(file, text.replaceAll('[확인 기록 없음]', '[영수증 없음]'));
  assert.deepEqual(gateStats(box.workspace).gates.claims, { returned: 1, corrected: 0 });
});

test('cancelling after a returned report does not count as correcting it', (t) => {
  const box = sandbox(t);
  const ctx = context(box, { exec: fakeExec([FAIL]) });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, BRIEF);
  checkRun(ctx);
  assert.equal(reportRun(ctx, { did: ['파서를 고쳤다'] }).status, 'unbacked');
  cancelRun(ctx);
  const stats = gateStats(box.workspace);
  assert.deepEqual(stats.outcomes, { cancelled: 1 });
  assert.deepEqual(stats.gates.claims, { returned: 1, corrected: 0 });
});

test('a flaky verdict and a same-tree rerun are counted; an open run is not', (t) => {
  const box = sandbox(t);
  oneRun(box, [FAIL, { exit: 0 }, { exit: 0 }, { exit: 1 }], [['원인을 찾지 못했다']], ['A', 'A', 'A', 'A']);
  const ctx = context(box);
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  const stats = gateStats(box.workspace);
  assert.equal(stats.closed, 1);
  assert.equal(stats.checks.flaky, 1);
});

test('stats, status and the commit draft take the outcome from the chained record, not from run.json', async (t) => {
  const box = sandbox(t);
  oneRun(box, [FAIL], [['원인을 찾지 못했다']]);
  const [{ dir, run }] = listRuns(box.workspace);
  writeFileSync(join(dir, 'run.json'), readFileSync(join(dir, 'run.json'), 'utf8').replace('"outcome": "failed"', '"outcome": "verified"'));
  assert.equal(listRuns(box.workspace)[0].run.outcome, 'verified');
  assert.deepEqual(gateStats(box.workspace).outcomes, { failed: 1 });
  assert.match(commitDraft(box.workspace, run.id), /^\[실패\] /);
  let out = '';
  await main(['status'], { cwd: box.workspace, env: { LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: box.dir }, stdout: { write: (text) => { out += text; } } });
  assert.match(out, new RegExp(`마지막 실행: ${run.id} \\(failed\\)`));
  // A record from before the closing step has only run.json to go by.
  assert.equal(closedOutcome({ outcome: 'verified' }, [{ type: 'open' }, { type: 'check' }]), 'verified');
  assert.equal(closedOutcome({ outcome: 'blocked' }, [{ type: 'open' }]), 'blocked');
});

test('two stale returns in one corrected run are two returns but one closure', t => {
  const box = sandbox(t), ctx = context(box);
  let revision = 0;
  ctx.fingerprint = () => `revision-${revision}`;
  openRun(ctx, {task: '실패하는 테스트를 고쳐 줘'});
  writeBrief(ctx, BRIEF);
  for (let i = 0; i < 2; i++) {
    checkRun(ctx);
    revision++;
    assert.equal(reportRun(ctx).status, 'stale');
  }
  checkRun(ctx);
  assert.equal(reportRun(ctx).status, 'reported');
  const stats = gateStats(box.workspace);
  assert.equal(stats.gates.stale.returned, 2);
  assert.match(statsLines(stats).join('\n'), /낡은 확인 기록: 되돌림 2번, 실행 1개 중 1개 고쳐서 닫음/);
});

test('a workspace with no runs has nothing to count', (t) => {
  const stats = gateStats(sandbox(t).workspace);
  assert.equal(stats.closed, 0);
  assert.match(statsLines(stats).join('\n'), /닫힌 실행이 없다/);
});

test('only readable, nonempty reports settle the ten closed claim returns', t => {
  const box = sandbox(t);
  for (let i = 0; i < 10; i++) {
    oneRun(box, [FAIL], [['파서를 고쳤다'], [i % 2 ? '원인을 찾지 못했다' : '파서를 고쳤다']]);
  }
  assert.deepEqual(gateStats(box.workspace).gates.claims, {returned: 10, corrected: 5});
  for (const { dir } of listRuns(box.workspace)) writeFileSync(join(dir, 'report.md'), '  \n');
  assert.deepEqual(gateStats(box.workspace).gates.claims, {returned: 10, corrected: 0, unknown: 10});
});

test('stats distinguish unreadable runs and incomplete step histories from zero', async t => {
  const {workspace} = sandbox(t);
  const {mkdirSync}=await import('node:fs');
  const dir=join(workspace,'.lazyel','runs','broken');
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'run.json'),'{');
  const display=()=>statsLines(gateStats(workspace)).join('\n');
  assert.match(display(),/읽지 못한 실행 1/);
  writeFileSync(join(dir,'run.json'),JSON.stringify({id:'broken',classification:{},state:'closed',outcome:'verified',head:{n:4}}));
  assert.match(display(),/부분 집계/);
});
