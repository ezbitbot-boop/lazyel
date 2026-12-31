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
  assert.match(report.text, /\n- app\.mjs를 고치고 커밋했다 \[확인 기록 없음\]\n- 원격에 푸시했다\n/);
});

test('naming a commit, a push event or two merged helpers claims no commit and no push', () => {
  const at = { openHead: 'a', head: 'a' };
  for (const line of ['커밋을 만들지 않았다', '커밋했는지 확인하는 검사를 넣었다', 'Updated the commit message template', 'Compared the output with commit 4637692',
    'push 이벤트 처리를 고쳤다', '`list.push(x)`를 반복문으로 바꿨다', 'Merged the two helpers into one', 'Nothing was pushed', 'Not yet deployed']) assert.equal(effectClaim(line, at), null, line);
  for (const line of ['`git commit`을 실행했다', 'Made a commit with the fix', '커밋 완료']) assert.equal(effectClaim(line, at), 'commit', line);
  for (const line of ['`git push`를 실행했다', 'Merged feature/login into main', 'Pushed to origin/main', '배포 완료']) assert.equal(effectClaim(line, at), 'outward', line);
});

test('passive effect statements need evidence, unlike questions, conditions and quoted messages', () => {
  const at = { openHead: 'a', head: 'a' };
  assert.equal(effectClaim('변경 사항이 커밋됐다.', at), 'commit');
  assert.equal(effectClaim('변경 사항이 커밋됐다.', { ...at, head: 'b' }), null);
  for (const line of ['운영 서버에 배포되었습니다.', '수정 사항이 원격에 푸시됐습니다.', 'PR이 머지되었다.',
    '스테이징에 배포됨', '새 버전이 배포됐어요.', '배포됐다. 이후 작업은 보류했다.']) {
    assert.equal(effectClaim(line, at), 'outward', line);
  }
  assert.equal(effectClaim('운영 서버에 배포되었습니다.', { effects: [{ status: 'done', receipt: 'fixture-42' }] }), null);
  for (const line of ['배포되었는지 모릅니다.', '배포됐다고 단정할 수 없다.', '아직 배포되지 않았습니다.',
    '아직 안 배포됐습니다.', 'PR이 머지됐다면 알립니다.', '“배포되었습니다.” 문구를 수정했다.',
    '원격에 푸시됐어요?', '배포됨 상태를 추가했다.', '커밋됐는지 확인하지 못했다.']) {
    assert.equal(effectClaim(line, at), null, line);
  }
});

test('distinguish completed external work from edits to completion messages', () => {
  for (const line of ['배포를 완료했다.', '배포가 완료되었습니다.', '푸시를 마쳤다.', 'Opened a pull request.',
    'Neither pushed nor deployed, but opened the PR.']) assert.equal(effectClaim(line), 'outward', line);
  for (const line of ['배포 완료 안내 문구를 수정했다.', '배포 완료 토스트를 추가했다.', '배포를 완료하지 않았다.',
    '배포가 완료되지 않았다.', 'Neither pushed nor deployed.', '배포를 완료하려면 승인이 필요하다.', '배포가 완료되면 알린다.',
    '배포가 완료된 뒤의 절차를 적었다.', '배포가 완료되었는지 모른다.', '푸시를 마쳤다고 볼 수 없다.', '배포를 완료해야 보인다.']) assert.equal(effectClaim(line), null, line);
});

test('됨 that tells what will happen, or names a state, is no claim that it was done', () => {
  for (const line of ['배포 설정을 고쳤다. main에 머지되면 자동으로 배포됨.', '태그를 푸시하면 배포됨', '테스트 통과 시 자동 배포됨.', 'PR은 사람이 승인한 뒤 머지됨.', '상태 표시: 배포됨', '라벨은 상태에 따라 대기 또는 배포됨']) assert.equal(effectClaim(line, {}), null, line);
  for (const line of ['배포됨', '새 판이 배포됨.', 'PR이 머지됨', '설정을 고치고 배포되었습니다.']) assert.equal(effectClaim(line, {}), 'outward', line);
});
