// AGY-REVIEW-2 §1 item 3: the stub, structure, effect-claim and artifact audits ran after the
// verdict was settled, so a run with any of them still closed as 확인됨.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkRun, openRun, recordStep, reportRun, writeBrief } from '../lib/run.mjs';
import { context, fakeExec, sandbox } from '../fixtures/kit.mjs';

function repo(t) {
  const box = sandbox(t);
  mkdirSync(join(box.workspace, 'src'), { recursive: true });
  writeFileSync(join(box.workspace, 'src/app.mjs'), 'export const a = 1;\n');
  writeFileSync(join(box.workspace, 'README.md'), '# app\n');
  const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: box.workspace }).status, 0);
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'init');
  const ctx = context(box, { exec: fakeExec([{ exit: 0, output: 'ok\n' }]) });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  const put = (file, text) => {
    mkdirSync(join(box.workspace, file, '..'), { recursive: true });
    writeFileSync(join(box.workspace, file), text);
  };
  return { box, ctx, put };
}

// What the worker sees: one return naming what to fix, then, unfixed, a closed run that is not 확인됨.
function closesInconclusive(ctx, extra, expected) {
  const first = reportRun(ctx, extra);
  assert.equal(first.status, 'gate');
  assert.deepEqual(first.findings.map((item) => item.name), expected);
  const second = reportRun(ctx, extra);
  assert.equal(second.status, 'reported');
  assert.equal(second.report.outcome.verdict, 'inconclusive');
  assert.match(second.report.text, /^결과: 판정불가$/m);
  for (const item of first.findings) assert.ok(second.report.text.includes(`- ${item.name}: ${item.reason}`), item.reason);
  return second.report;
}

test('3-a: an unimplemented path, a swallowed error or a silenced type check keeps the run from closing as 확인됨', (t) => {
  const { ctx, put } = repo(t);
  put('src/app.mjs', [
    'export const a = 2;',
    'export function parse() { throw new Error("Not implemented"); }',
    'try { run(); } catch {}',
    '// @ts-ignore',
  ].join('\n'));
  checkRun(ctx);
  closesInconclusive(ctx, { did: ['a를 2로 바꿨다'] }, ['스텁', '억제 줄', '억제 줄']);
});

test('3-a: a TODO, a handled catch and a lint exemption are listed, and the run still closes on its receipts', (t) => {
  const { ctx, put } = repo(t);
  put('src/app.mjs', [
    'export const a = 2; // TODO: tidy later',
    'try { run(); } catch { /* nothing to undo */ }',
    '// eslint-disable-next-line no-unused-vars',
  ].join('\n'));
  checkRun(ctx);
  const result = reportRun(ctx, { did: ['a를 2로 바꿨다'] });
  assert.equal(result.status, 'reported');
  assert.equal(result.report.outcome.verdict, 'verified');
  assert.match(result.report.text, /- 스텁: src\/app\.mjs: export const a = 2; \/\/ TODO: tidy later\n- 억제 줄: src\/app\.mjs: \/\/ eslint-disable-next-line/);
});

test('3-a: once fixed and checked again, the run closes as 확인됨', (t) => {
  const { ctx, put } = repo(t);
  put('src/app.mjs', 'export const a = 2;\ntry { run(); } catch {}\n');
  checkRun(ctx);
  assert.equal(reportRun(ctx, { did: ['a를 2로 바꿨다'] }).status, 'gate');
  put('src/app.mjs', 'export const a = 2;\n');
  checkRun(ctx);
  const result = reportRun(ctx, { did: ['a를 2로 바꿨다'] });
  assert.equal(result.report.outcome.verdict, 'verified');
});

test('3-b: a JSON file that does not parse or a fence left open keeps the run from closing as 확인됨; a ragged table does not', (t) => {
  const broken = repo(t);
  broken.put('src/app.mjs', 'export const a = 2;\n');
  broken.put('README.md', '# app\n\n```sh\nnpm test\n');
  broken.put('data.json', '{"a": }');
  checkRun(broken.ctx);
  closesInconclusive(broken.ctx, { did: ['README.md를 고쳤다'] }, ['글 구조', '글 구조']);

  const ragged = repo(t);
  ragged.put('src/app.mjs', 'export const a = 2;\n');
  ragged.put('README.md', '# app\n\n| a | b |\n|---|---|\n| 1 |\n');
  checkRun(ragged.ctx);
  const result = reportRun(ragged.ctx, { did: ['README.md를 고쳤다'] });
  assert.equal(result.report.outcome.verdict, 'verified');
  assert.match(result.report.text, /글 구조 1건/);
});

test('report keeps blocking findings when earlier warnings fill the display limit', (t) => {
  const { ctx, put } = repo(t);
  put('src/app.mjs', '// TODO: later\n'.repeat(20) + 'export function parse() { throw new Error("Not implemented"); }\n');
  put('README.md', '##\n'.repeat(20) + '```sh\nnpm test\n');
  put('data.json', '{"value": }');
  checkRun(ctx);
  const report = closesInconclusive(ctx, { did: ['검사 결과를 정리했다'] }, ['스텁', '글 구조', '글 구조']);
  assert.match(report.text, /README\.md:21 fence-unclosed/);
  assert.match(report.text, /data\.json:1 json-broken/);
});

test('3-c: a commit or push claim with nothing behind it is sent back once, then closes as 판정불가', (t) => {
  const { ctx, put } = repo(t);
  put('src/app.mjs', 'export const a = 2;\n');
  checkRun(ctx);
  const report = closesInconclusive(ctx, { did: ['app.mjs를 고치고 커밋했다', '원격에 푸시했다'] }, ['효과 주장', '효과 주장']);
  assert.match(report.text, /- app\.mjs를 고치고 커밋했다 \[확인 기록 없음\]/);

  const honest = repo(t);
  honest.put('src/app.mjs', 'export const a = 2;\n');
  checkRun(honest.ctx);
  recordStep(honest.ctx, { name: 'push', receipt: 'origin/main abc1234' });
  assert.equal(reportRun(honest.ctx, { did: ['app.mjs를 고쳤다', '원격에 푸시했다'] }).report.outcome.verdict, 'verified');
});

test('passive effect statements cannot close as verified on a passing local check alone', (t) => {
  const { ctx, put } = repo(t);
  put('src/app.mjs', 'export const a = 2;\n');
  checkRun(ctx);
  const did = ['변경 사항이 커밋됐다.', '운영 서버에 배포되었습니다.', '푸시됐는지 모릅니다.'];
  const report = closesInconclusive(ctx, { did }, ['효과 주장', '효과 주장']);
  assert.match(report.text, /- 변경 사항이 커밋됐다\. \[확인 기록 없음\]\n- 운영 서버에 배포되었습니다\. \[확인 기록 없음\]\n- 푸시됐는지 모릅니다\.\n/);
});

test('3-d: a file the report says it made that is missing or empty keeps the run from closing as 확인됨', (t) => {
  const { ctx, put } = repo(t);
  put('src/app.mjs', 'export const a = 2;\n');
  put('out/result.csv', '');
  checkRun(ctx);
  closesInconclusive(ctx, { did: ['결과를 `out/result.csv`에 저장했다', '요약을 `out/summary.md`에 작성했다'] }, ['산출물', '산출물']);

  // Naming a file that is gone because it was removed, or an empty file that is meant to be empty, is not such a claim.
  const fine = repo(t);
  fine.put('src/app.mjs', 'export const a = 2;\n');
  fine.put('src/pkg/__init__.py', '');
  checkRun(fine.ctx);
  const result = reportRun(fine.ctx, { did: ['`src/old.mjs`를 지우고 `src/app.mjs`에 옮겨 적었다', '`src/pkg/__init__.py`를 만들었다', '`docs/missing.md`는 건드리지 않았다'] });
  assert.equal(result.status, 'reported');
  assert.equal(result.report.outcome.verdict, 'verified');
});
