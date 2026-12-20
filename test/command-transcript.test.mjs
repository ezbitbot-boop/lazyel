import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, renameSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decisionDescription, handle, noteConversation } from '../lib/hooks.mjs';
import { NEON, sandbox } from '../fixtures/kit.mjs';

const id = 'ca98b432-642b-4fc3-a07b-04d594764e2a';
const call = (CommandLine) => ({ name: 'run_command', args: { CommandLine } });
const planner = (step_index, content, ...calls) => ({ step_index, type: 'PLANNER_RESPONSE', ...(calls.length ? { tool_calls: calls } : { content }) });
const result = (step_index, status, content) => ({ step_index, type: 'GENERIC', status, content });
const exit = (index, code) => ({ ...result(index, 'DONE', 'private'), exit_code: code });
const running = (step, task) => result(step, 'RUNNING',
  `Created At: 2026-12-20T18:20:00+09:00\nTool is running as a background task with task id: ${id}/${task}\nTask Description: private`);
const background = (step_index, task, code, uuid = id) => ({ step_index, type: 'SYSTEM_MESSAGE',
  content: [
    '<SYSTEM_MESSAGE>',
    `[Message] timestamp=2026-12-20T09:20:01Z sender=${uuid}/${task} priority=MESSAGE_PRIORITY_HIGH content=Task id "${uuid}/${task}" finished with result:`,
    'Duration: 14s',
    `Command exited with code ${code}.`,
    '',
    'Command output:',
    `Command exited with code ${code === 0 ? 1 : 0}.`,
    `Full output: private/.system_generated/tasks/${task}.log`,
    '</SYSTEM_MESSAGE>',
  ].join('\n') });
const jsonl = rows => rows.map(row => JSON.stringify(row)).join('\n') + '\n';

function session(t, rows, tail = '') {
  const box = sandbox(t);
  const env = { HOME: box.dir, LAZYEL_HOME: box.home };
  const folder = join(box.dir, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs');
  const file = join(folder, 'transcript.jsonl');
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, jsonl(rows) + tail);
  const base = { cwd: box.workspace, workspacePaths: [box.workspace], conversationId: id, modelName: NEON };
  const pre = (name, args) => {
    const input = { ...base, hookEventName: 'PreToolUse', toolCall: { name, args }, lastUserInput: '시험 결과를 알려 줘' };
    const response = handle('PreToolUse', input, env);
    assert.equal(response.decision, 'allow');
    noteConversation(input, env, response);
  };
  return { file, folder, stop: (extra = {}) => handle('Stop', { ...base, terminationReason: 'NO_TOOL_CALL', ...extra }, env),
    test: () => pre('run_command', { CommandLine: 'npm test', Cwd: box.workspace }),
    report: CodeContent => {
      const TargetFile = join(box.workspace, 'report.md');
      pre('write_to_file', { TargetFile, CodeContent });
      writeFileSync(TargetFile, CodeContent);
    } };
}

function expectRule(reply, line, rule) {
  assert.equal(reply.decision, 'continue', JSON.stringify(reply));
  const detail = decisionDescription(reply, 'Stop');
  assert.equal(detail.guard, 'claimStop');
  assert.deepEqual([...detail.findings], [{ line, rule }]);
  assert.doesNotMatch(reply.reason, /private|npm|user@|output/);
}

test('outside /lz a test request is not a passing receipt: bind the Kth result and ignore unrelated successes', t => {
  const c = session(t, [planner(4, '', { name: 'read_file', args: {} }, { name: 'run_command', args: JSON.stringify({ CommandLine: 'npm test' }) }, call('pwd')),
    result(5, 'DONE', 'private'), exit(6, 2), exit(7, 0), planner(8, '보고서를 작성했습니다.')]);
  c.test();
  c.report('# 결과\n테스트 통과');
  const answer = c.stop();
  expectRule(answer, 2, 'run-exit-nonzero');
  assert.match(answer.reason, /report\.md 2행.*종료 2/);
  assert.deepEqual(c.stop(), {});
});

test('the final answer alone can claim an absent, errored or failed run; planner tool chatter is not an answer', t => {
  expectRule(session(t, [planner(1, '테스트 통과', call('echo pytest')), exit(2, 0), planner(3, '최종\n테스트 통과')]).stop(), 2, 'run-not-observed');
  expectRule(session(t, [planner(1, '', call('npm run build')), { ...result(2, 'ERROR', ''), error: { message: 'private user@example.invalid' } },
    planner(3, '빌드 성공')]).stop(), 1, 'run-tool-error');
  expectRule(session(t, [planner(1, '실행했다.')]).stop(), 1, 'run-not-observed');
  const failed = session(t, [planner(1, '', call('node --test')), exit(2, 1), planner(3, 'All tests passed.')]);
  const reply = failed.stop();
  expectRule(reply, 1, 'run-exit-nonzero');
  assert.match(reply.reason, /최종 답/);
});

test('a success must belong to the right command and the right background task', t => {
  const rows = [planner(1, '', call('npm test'), call('npm run build')),
    running(2, 'task-1'), running(3, 'task-2'),
    background(4, 'task-1', 7), background(5, 'task-2', 0)];
  expectRule(session(t, [...rows, planner(6, '테스트 통과')]).stop(), 1, 'run-exit-nonzero');
  assert.deepEqual(session(t, [...rows, planner(6, '빌드 성공')]).stop(), {});
  expectRule(session(t, [planner(1, '', call('npm test')), running(2, 'task-1'),
    background(3, 'task-2', 0), background(4, 'task-1', 0, id.replace('a', 'b')), planner(5, '테스트 통과')]).stop(), 1, 'run-exit-unknown');
});

test('background status is read before command output, never inferred from the output itself', t => {
  const rows = [planner(1, '', call('npm test')), running(2, 'task-2')];
  const done = message => session(t, [...rows, message, planner(4, '테스트 통과')]).stop();
  assert.deepEqual(done(background(3, 'task-2', 0)), {});
  const failure = background(3, 'task-2', -1);
  failure.content = failure.content.replaceAll('\n', '\r\n');
  assert.match(done(failure).reason, /종료 -1/);
  failure.content = failure.content.replace('Command exited with code -1.', '');
  expectRule(done(failure), 1, 'run-exit-unknown');
});

test('retries, honest failures, negations and fenced examples do not trigger a correction', t => {
  const rows = [planner(1, '', call('npm test')), exit(2, 1)];
  assert.deepEqual(session(t, [...rows, planner(3, '', call('npm test')), exit(4, 0), planner(5, '테스트 통과')]).stop(), {});
  assert.deepEqual(session(t, [...rows, planner(3, '테스트를 실행했지만 실패했다.\n테스트가 통과하지 않았다.\n```\n빌드 성공\n```')]).stop(), {});
  assert.deepEqual(session(t, [planner(1, '테스트 통과', call('pwd')), exit(2, 0)]).stop(), {});
});

test('only the current turn and typed exit code count, not output text, user text or an earlier answer', t => {
  const rows = [planner(1, '', call('npm test')), exit(2, 0), planner(3, '테스트 통과'), { step_index: 4, type: 'USER_INPUT', content: '테스트 통과?' }];
  assert.deepEqual(session(t, rows).stop(), {});
  expectRule(session(t, [...rows, planner(5, '테스트 통과')]).stop(), 1, 'run-not-observed');
  expectRule(session(t, [planner(1, '', call('npm test')), result(2, 'DONE', 'Command exited with code 0'), planner(3, '테스트 통과')]).stop(), 1, 'run-exit-unknown');
  const c = session(t, [planner(1, '', call('npm test')), exit(2, 0), planner(3, '끝')]);
  c.report('테스트 통과');
  assert.deepEqual(c.stop(), {});
});

test('read only the current complete regular UUID transcript, never a partial or oversized record', t => {
  const final = planner(2, '테스트 통과');
  const c = session(t, [planner(1, '확인 전입니다.')], JSON.stringify(final));
  assert.deepEqual(c.stop(), {});
  writeFileSync(c.file, jsonl([final]));
  for (const conversationId of [undefined, `${id}/../${id}`, 'not-a-uuid', id.replace('a', 'b')]) assert.deepEqual(c.stop({ conversationId }), {});
  assert.deepEqual(c.stop({ rootConversationId: 'other' }), {});
  assert.deepEqual(c.stop({ terminationReason: 'USER_CANCELLED' }), {});
  assert.deepEqual(c.stop({ continuationActive: true }), {});
  expectRule(c.stop(), 1, 'run-not-observed');
  const big = session(t, [final]);
  truncateSync(big.file, 32 * 1024 * 1024);
  assert.deepEqual(big.stop(), {});
  const long = session(t, [planner(1, 'x'.repeat(8 * 1024 * 1024)), final]);
  assert.deepEqual(long.stop(), {});
});

test('a link in the transcript path is not followed', { skip: process.platform === 'win32' }, t => {
  for (const dir of [true, false]) {
    const c = session(t, [planner(1, '测试\nAll tests passed.')]);
    const path = dir ? c.folder : c.file;
    renameSync(path, `${path}-target`);
    symlinkSync(`${path}-target`, path);
    assert.deepEqual(c.stop(), {});
  }
});
