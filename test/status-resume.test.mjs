import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cancelRun, checkRun, findOpen, openRun, status, writeBrief } from '../lib/run.mjs';
import { main } from '../lib/cli.mjs';
import { handle } from '../lib/hooks.mjs';
import { NEON, context, fakeExec, fixture, sandbox } from '../fixtures/kit.mjs';

test('status gives what a resumed session needs: brief, last check per command, and whether the tree moved', (t) => {
  const box = sandbox(t);
  mkdirSync(join(box.workspace, 'src'));
  writeFileSync(join(box.workspace, 'src/app.mjs'), 'export const a = 1;\n');
  const ctx = context(box, { exec: fakeExec([{ exit: 1, output: 'not ok\n' }]), realTree: true });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }, { cmd: 'npm run lint', expect: 0 }], scope: 'src/' });

  const before = status(ctx).open;
  assert.deepEqual(before.brief, { goal: '테스트가 통과한다', done: ['node --test', 'npm run lint'], scope: 'src/' });
  assert.deepEqual(before.checks.map((c) => c.word), [null, null]);
  assert.equal(before.moved, null);

  checkRun(ctx);
  const after = status(ctx).open;
  assert.deepEqual(after.checks.map((c) => [c.cmd, c.word, c.exit]), [['node --test', '실패', 1], ['npm run lint', '실패', 1]]);
  assert.equal(after.moved, false);

  writeFileSync(join(box.workspace, 'src/app.mjs'), 'export const a = 2;\n');
  assert.equal(status(ctx).open.moved, true);
});

test('agy restart asks once in SessionStart; inspection does not consume the run or reset its idle time', async (t) => {
  const box = sandbox(t);
  const scenario = fixture('agy-restart.json');
  const minutes = scenario.minutesBeforeUserCancelled;
  const ctx = context(box, { model: NEON, now: () => Date.now() - minutes * 60000 });
  const opened = openRun(ctx, { task: 'Implement a complex formatter' });
  assert.equal(opened.run.method.name, scenario.method);
  assert.equal(opened.run.state, scenario.stateAtRestart);
  const env = { LAZYEL_HOME: box.home };
  const start = conversationId => handle('SessionStart', { cwd: box.workspace, conversationId }, env).injectSteps[0].systemMessage.systemMessage;
  const cli = async cmd => {
    let text = '';
    assert.equal(await main([cmd], { cwd: box.workspace, env, stdout: { write: s => { text += s; } } }), 0);
    return text;
  };
  const ledger = () => readFileSync(join(opened.dir, 'steps.jsonl'), 'utf8');
  const before = ledger();
  assert.doesNotMatch(start('c-1'), /끊긴 실행/);
  assert.doesNotMatch(start(undefined), /끊긴 실행/);
  const question = start('replacement').split('\n').filter(s => s.includes('끊긴 실행'));
  assert.equal(question.length, 1);
  assert.ok(question[0].includes(opened.run.id));
  assert.match(question[0], /이어.*lazyel status.*취소.*lazyel cancel.*\?$/);
  for (const cmd of ['status', 'doctor']) assert.match(await cli(cmd), new RegExp(`오래 열린 실행.*세션 ID 다름.*${minutes}분 무활동`));
  assert.equal(findOpen(ctx).run.state, 'briefing');
  assert.equal(ledger(), before);
  assert.deepEqual(handle('Stop', { cwd: box.workspace, conversationId: 'replacement', terminationReason: 'NO_TOOL_CALL' }, env), {});
  cancelRun(ctx, 'user chose cancel');
  assert.doesNotMatch(start('replacement') + await cli('status') + await cli('doctor'), /끊긴 실행|오래 열린 실행/);
});

test('idle minutes count from the last recorded action, not from open or status', (t) => {
  const box = sandbox(t);
  let clock = Date.parse('2026-12-11T13:00:00Z');
  const ctx = context(box, { model: NEON, now: () => clock });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  clock += 55 * 60000;
  writeBrief(ctx, { goal: '회귀 시험', done: [{ cmd: 'node --test' }], scope: 'src/' });
  clock += 2 * 60000;
  const other = { ...ctx, session: { conversationId: 'replacement' } };
  assert.match(status(other).open.notice, /세션 ID 다름.*2분 무활동/);
  clock += 60000;
  assert.match(status(other).open.notice, /3분 무활동/);
  assert.equal(status(ctx).open.notice, null);
});
