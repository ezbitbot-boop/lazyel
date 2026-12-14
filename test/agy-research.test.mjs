// agy conversation 9f556251 (2026-12-12): `/lz-research` on third-party Antigravity plugins. The
// report was written and the run closed as 실패, for four reasons that were all Lazyel's own.

import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../lib/cli.mjs';
import { handle } from '../lib/hooks.mjs';
import { checkRun, openRun, recordStage, reportRun, writeBrief } from '../lib/run.mjs';
import { NEON, context, fakeExec, sandbox } from '../fixtures/kit.mjs';

// The owner's words: they classify as `implement`, which is what brought the baseline in.
const TASK = '다른사람들이 만들어놓은 안티그레비티 전용 플러그인을 모두찾아서분석해봐';
const REPORT = [
  '# 조사', '',
  '`agy`는 `search_marketplace`와 `AUX_PANE`을 쓴다. 설정은 `plugin/SKILL.md`와 `sidecar.json`에 둔다.',
  '출처: https://a.example/plugins , https://b.example/review', '',
].join('\n');

function research(t, { flags = { research: true }, task = TASK } = {}) {
  const box = sandbox(t);
  const ctx = context(box, { model: NEON, realTree: true, exec: fakeExec([{ exit: 0, output: 'ok\n' }]) });
  const opened = openRun(ctx, { task, flags });
  const pre = (name, args) => handle('PreToolUse', {
    cwd: box.workspace, workspacePaths: [box.workspace], conversationId: 'c-1', modelName: NEON,
    lastUserInput: `/lz-research ${task}`, hookEventName: 'PreToolUse', toolCall: { id: 't1', name, args },
  }, { LAZYEL_HOME: box.home });
  return { box, ctx, opened, pre };
}
const brief = (ctx) => writeBrief(ctx, { goal: '출처가 검증된 보고서', done: [{ cmd: 'node --test', expect: 0 }], scope: 'report.md' });

test('① a research report names things outside the workspace: its identifiers are not looked up in local code', async (t) => {
  const { box, ctx, opened } = research(t);
  assert.equal(opened.run.method.name, 'research-verify');
  brief(ctx);
  writeFileSync(join(box.workspace, 'report.md'), REPORT);
  checkRun(ctx);
  const closed = reportRun(ctx, { did: ['report.md에 조사 결과를 정리했다'] });
  assert.equal(closed.status, 'reported');
  assert.doesNotMatch(closed.report.text, /문서 식별자/);

  // The same page written in an ordinary run is about this workspace, and is still checked.
  const plain = research(t, { flags: {}, task: '사용법 문서를 정리해 줘' });
  brief(plain.ctx);
  writeFileSync(join(plain.box.workspace, 'report.md'), REPORT);
  checkRun(plain.ctx);
  assert.equal(reportRun(plain.ctx, { did: ['report.md를 정리했다'] }).status, 'doc-symbols');
});

test('① lazyel lint inside a research run shows what is not in the workspace without failing on it', async (t) => {
  const lint = async (box, ...args) => {
    let out = '';
    const code = await main(['lint', 'report.md', ...args], { cwd: box.workspace, env: { LAZYEL_HOME: box.home, PATH: '' }, stdout: { write(chunk) { out += chunk; } } });
    return { code, out };
  };
  const { box, ctx } = research(t);
  brief(ctx);
  writeFileSync(join(box.workspace, 'report.md'), REPORT);
  const inRun = await lint(box);
  assert.equal(inRun.code, 0, inRun.out);
  assert.match(inRun.out, /없음 path `sidecar\.json`/);
  assert.match(inRun.out, /조사 실행/);
  // Slop still fails it: the exemption is for names, not for the writing.
  writeFileSync(join(box.workspace, 'report.md'), `${REPORT}\n단순한 플러그인 찬양을 넘어, 실제 도입·개발 시 반드시 짚어야 할 반대 근거와 한계를 정리한다.\n`);
  const sloppy = await lint(box);
  assert.equal(sloppy.code, 1, sloppy.out);
  assert.match(sloppy.out, /슬롭 stock-phrase/);

  const outside = sandbox(t);
  writeFileSync(join(outside.workspace, 'report.md'), REPORT);
  assert.equal((await lint(outside)).code, 1);
});

test('② research-verify may start its one auditor, once the draft is recorded', (t) => {
  const { box, ctx, pre } = research(t);
  brief(ctx);
  writeFileSync(join(box.workspace, 'report.md'), REPORT);
  const one = { Subagents: [{ Prompt: '출처 감사', Role: 'verifier' }] };
  assert.equal(pre('invoke_subagent', one).decision, 'deny', 'no draft to audit yet');
  recordStage(ctx, { part: 'research', file: 'report.md', receipt: '관점별 근거' });
  assert.equal(pre('invoke_subagent', one).decision, 'allow');
  assert.equal(pre('invoke_subagent', { Model: 'inherit', Prompt: '출처 감사' }).decision, 'allow', 'the argument shape the host sent');
  const two = pre('invoke_subagent', { Subagents: [...one.Subagents, ...one.Subagents] });
  assert.equal(two.decision, 'deny');
  assert.match(two.reason, /1개까지/);
  assert.equal(pre('swarm', {}).decision, 'deny');
  assert.equal(pre('define_subagent', { name: 'auditor' }).decision, 'deny');

  // Any other run keeps the default of none.
  const plain = research(t, { flags: {}, task: '실패하는 테스트를 고쳐 줘' });
  brief(plain.ctx);
  assert.equal(plain.pre('invoke_subagent', one).decision, 'deny');
});

test('③ gh api with an explicit GET reads; the same call that sends fields without it still publishes', (t) => {
  const { ctx, pre } = research(t);
  brief(ctx);
  const shell = (CommandLine) => pre('run_command', { CommandLine });
  for (const line of [
    `gh api -X GET search/repositories -f q='topic:antigravity-plugin' -f sort=stars -f per_page=100`,
    'gh api --method GET search/repositories -f q=topic:agy-plugin',
    'gh api --method=get repos/google/antigravity -F per_page=1',
    'gh api -XGET repos/google/antigravity/contents -f ref=main',
    'gh api repos/google/antigravity',
  ]) assert.equal(shell(line).decision, 'allow', line);
  for (const line of [
    'gh api repos/a/b/issues -f title=x',
    'gh api -X POST repos/a/b/issues -f title=x',
    'gh api -X GET repos/a/b/issues --input body.json',
    'gh api -X GET repos/a/b -X DELETE',
    'gh issue comment 1 --body x',
  ]) {
    const result = shell(line);
    assert.equal(result.decision, 'deny', line);
    assert.match(result.reason, /게시·전송/);
  }
});

test('④ a research run has no starting state to fail in: no baseline is run or held against it', (t) => {
  const { box, ctx } = research(t);
  ctx.baseline = true;
  writeFileSync(join(box.workspace, 'report.md'), REPORT);
  const briefed = brief(ctx);
  assert.equal(briefed.baseline, null);
  checkRun(ctx);
  const closed = reportRun(ctx, { did: ['report.md에 조사 결과를 정리했다'] });
  assert.doesNotMatch(closed.report.text, /시작 상태/);

  // An ordinary fix is still held to it.
  const plain = research(t, { flags: {}, task: '실패하는 테스트를 고쳐 줘' });
  plain.ctx.baseline = true;
  writeFileSync(join(plain.box.workspace, 'a.js'), 'x\n');
  assert.deepEqual(brief(plain.ctx).baseline, { skipped: '열 때와 작업 폴더가 달라 시작 상태가 아니다' });
});
