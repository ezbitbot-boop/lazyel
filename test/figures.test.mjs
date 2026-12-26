import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { handle } from '../lib/hooks.mjs';
import { extractFigures, figureInLogs } from '../lib/guards/figures.mjs';
import { checkRun, openRun, reportRun, writeBrief } from '../lib/run.mjs';
import { NEON, context, fakeExec, fixture, sandbox } from '../fixtures/kit.mjs';

test('figures are numbers with a unit; dates, versions, ids and code spans are not', () => {
  const text = [
    '테스트 505개 통과, 1,234줄 읽음, 2.5초 걸렸다. 커버리지 98%.',
    'v0.1.0 에서 2026-12-10 에 #1890 을 보고 `retry(3)` 와 `node --test`를 돌렸다. 12 tests passed.',
  ].join('\n');
  assert.deepEqual(extractFigures(text).map((f) => [f.text, f.number]), [
    ['505개', '505'], ['1,234줄', '1234'], ['2.5초', '2.5'], ['98%', '98'], ['12 tests', '12'],
  ]);
});

test('a figure is found only as a number of its own in the logs', () => {
  const logs = '# tests 1,505\n# pass 505\nduration_ms 2.53';
  assert.equal(figureInLogs({ number: '505' }, logs), true);
  assert.equal(figureInLogs({ number: '1505' }, logs), true);
  assert.equal(figureInLogs({ number: '50' }, logs), false);
  assert.equal(figureInLogs({ number: '2.5' }, logs), false);
});

test('a grouped log measurement keeps its full value beside an ASCII unit', () => {
  const logs = 'elapsed: 1,250ms';
  assert.equal(figureInLogs({ number: '1250' }, logs), true);
  assert.equal(figureInLogs({ number: '250' }, logs), false);
});

test('the report says which stated figures the check logs do not contain', (t) => {
  const box = sandbox(t);
  const ctx = context(box, { exec: fakeExec([{ exit: 0, output: '# tests 42\n# pass 42\n# fail 0\n' }]) });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  checkRun(ctx);
  const { report } = reportRun(ctx, { did: ['테스트 42개가 통과했고 실패 0건', '응답 시간을 37% 줄였다'] });
  assert.match(report.text, /기계 확인: 존재 0개 중 0개 없음, 슬롭 0건, 수치 3개 중 1개 로그에 없음\n- 로그에 없는 수치: 37%\n/);
});

test('a figure that only vanished into a masked value is not called an unbacked measurement', (t) => {
  const box = sandbox(t);
  // The check prints a token; masking removes it from the log before the figure lookup reads it.
  const ctx = context(box, { exec: fakeExec([{ exit: 0, output: 'token: 17500\n# pass 3\n' }]) });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  checkRun(ctx);
  const { report } = reportRun(ctx, { did: ['토큰 17500개를 처리했다', '테스트 3개 통과'] });
  assert.match(report.text, /수치 2개 중 1개 로그에 없음 \(이 중 1개는 가린 값 자리일 수 있다\)/);
});

test('agy report backs exact source figures only from the observed read and its line range', (t) => {
  const box = sandbox(t);
  const source = fixture('agy-round2.json').implementation.source;
  const path = join(box.workspace, source);
  mkdirSync(dirname(path));
  writeFileSync(path, 'A: 27%\nB: 41%\nC: 63%\n');
  writeFileSync(join(box.workspace, 'unread.md'), 'D: 82%\n');
  const ctx = context(box, { model: NEON, realTree: true });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  const read = handle('PreToolUse', { cwd: box.workspace, conversationId: 'c-1',
    toolCall: { name: 'view_file', args: { AbsolutePath: path, StartLine: 1, EndLine: 1 } } }, { LAZYEL_HOME: box.home });
  assert.equal(read.decision, 'allow');
  const agy = handle('PreToolUse', { cwd: box.workspace, conversationId: 'c-1',
    toolCall: { name: 'read_file', args: { Path: path, ByteOffset: 7, StartLine: 1, EndLine: 2 } } }, { LAZYEL_HOME: box.home });
  assert.equal(agy.decision, 'allow');
  checkRun(ctx);
  const { report } = reportRun(ctx, { did: ['27% 및 41%, 27초, 63%, 82%'] });
  assert.match(report.text, /원문 대조: notes\/meeting\.md.*27%.*41%/);
  for (const figure of ['27초', '63%', '82%']) assert.match(report.text, new RegExp(`없는 수치: ${figure}`));
  assert.doesNotMatch(report.text, /없는 수치: (27|41)%/);
});

test('structured source witnesses require the opening version, not just the file name', t => {
  const box = sandbox(t);
  for (const ext of ['csv','tsv','json','yaml','yml']) writeFileSync(join(box.workspace, `measure.${ext}`), '27%\n');
  const ctx = context(box, { model: NEON, realTree: true });
  openRun(ctx, {task:'실패하는 테스트를 고쳐 줘'});
  writeBrief(ctx, {goal:'통과', done:[{cmd:'node --test',expect:0}],scope:'src/'});
  writeFileSync(join(box.workspace,'measure.yml'), '82%\n');
  for (const ext of ['csv','tsv','json','yaml','yml']) handle('PreToolUse', {cwd:box.workspace, conversationId:'c-1',
    toolCall:{name:'read_file',args:{Path:join(box.workspace,`measure.${ext}`)}}}, {LAZYEL_HOME:box.home});
  checkRun(ctx);
  const {report} = reportRun(ctx,{did:['27% 및 82%']});
  assert.match(report.text,/원문 대조: measure\.csv.*27%/);
  assert.match(report.text,/없는 수치: 82%/);
});

test('top receipt card counts worktree changes since opening rather than the last check', t => {
  const box = sandbox(t);
  const ctx = context(box, {model:NEON, realTree:true});
  openRun(ctx,{task:'테스트를 고쳐 줘'});
  writeBrief(ctx,{goal:'정답',done:[{cmd:'node --test',expect:0}],scope:'src/'});
  for (const file of ['one.js','two.js']) writeFileSync(join(box.workspace,file),'export default 7;\n');
  checkRun(ctx);
  const {report} = reportRun(ctx);
  assert.match(report.text.split('\n')[0],/^◆ neon \| 확인됨 ✓ \| .*변경 2파일 · 확인 1회/);
  if (report.summary) assert.equal(report.summary.split('\n')[0],report.text.split('\n')[0]);
});

test('a month, a quarter or an ordinal is no figure, and a date, a clock or a TAP number backs none', () => {
  assert.deepEqual(extractFigures('5개월 동안 3분기 실적을 2번째로 4회차에 봤다. 10분의 1이다'), []);
  assert.deepEqual(extractFigures('5개를 3번, 10분 동안 2회의 시도로').map((f) => f.text), ['5개', '3번', '10분', '2회']);
  const backed = (number, logs) => figureInLogs({ number }, logs);
  for (const [number, logs] of [['12', '2026-12-10 ok'], ['30', '12:30:01 done'], ['3', 'ok 3 - name\n# pass 9'], ['32', '\x1b[32mok\x1b[0m'], ['505', 'v505']]) assert.equal(backed(number, logs), false, logs);
  for (const [number, logs] of [['2.50', 'took 2.5 s'], ['2.5', 'took 2.50 s'], ['3', '3.0s'], ['505', '\x1b[32m505\x1b[0m pass'], ['9', '1..9\nok 1 - a'], ['505', 'tests:505']]) assert.equal(backed(number, logs), true, logs);
});
