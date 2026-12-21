import test from 'node:test';
import assert from 'node:assert/strict';
import { failPrint, failureGroups } from '../lib/guards/stagnation.mjs';
import { cancelRun, checkRun, openRun, writeBrief,reportRun } from '../lib/run.mjs';
import { context, fakeExec, sandbox } from '../fixtures/kit.mjs';

const BRIEF = { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' };
const failing = (ms) => ({ exit: 1, output: `not ok 1 - parser keeps the tail (${ms}ms)\n  expected 3, got 2 at 0x1f3a9c2\n# fail 1\n` });

test('a failure fingerprint ignores numbers and hashes but not the words', () => {
  assert.equal(failPrint(failing(12).output).print, failPrint(failing(48).output).print);
  assert.notEqual(failPrint(failing(12).output).print, failPrint('not ok 1 - lexer drops a token\n# fail 1\n').print);
  assert.equal(failPrint(failing(12).output).line, '# fail N');
});

test('the third identical failure and an A·B·A·B tree are said; failures groups them across runs', (t) => {
  const box = sandbox(t);
  const ctx = context(box, { exec: fakeExec([failing(10), failing(20), failing(30), failing(40)]), fingerprints: ['A', 'B', 'A', 'B'] });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, BRIEF);
  assert.deepEqual(checkRun(ctx).warnings, []);
  assert.match(checkRun(ctx).warnings.join('\n'), /같은 실패가 2번째.*판별 검사/);
  const third = checkRun(ctx).warnings;
  assert.equal(third.length, 1);
  assert.match(third[0], /^같은 실패가 3번째다 \(지문 [0-9a-f]{12}\)/);
  const fourth = checkRun(ctx).warnings;
  assert.match(fourth.join('\n'), /같은 실패가 4번째다/);
  assert.match(fourth.join('\n'), /두 상태 사이를 오간다 \(A·B·A·B\)/);
  cancelRun(ctx, '시험');

  const groups = failureGroups(box.workspace);
  assert.equal(groups.length, 1);
  assert.deepEqual([groups[0].cmd, groups[0].count, groups[0].runs.length, groups[0].line], ['node --test', 4, 1, '# fail N']);
});

test('two failures leave one discriminating-check hint on the closing receipt',t=>{
  const ctx=context(sandbox(t),{exec:fakeExec([failing(5),failing(15)])});
  openRun(ctx,{task:'Fix parser.'});writeBrief(ctx,BRIEF);
  checkRun(ctx);checkRun(ctx);
  assert.equal((reportRun(ctx).report.text.match(/같은 실패가 2번째.*판별 검사/g)??[]).length,1);
});

test('colour codes and random temporary folders do not make the same failure a new one', () => {
  const print = (text) => failPrint(text).print;
  assert.equal(print('\x1b[31mfail 1\x1b[0m'), print('fail 1'));
  assert.equal(print('at /tmp/app-abCdEf/x.js:3'), print('at /tmp/app-ZyXwVu/x.js:3'));
  assert.notEqual(print('at /srv/one/x.js'), print('at /srv/two/x.js'));
});
