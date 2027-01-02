import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { containedBox } from '../fixtures/kit.mjs';
import { assessCommand } from '../lib/guards/destructive.mjs';
import { risk } from '../lib/hook-message.mjs';
import { decisionDescription, forHost, handle, sentBack } from '../lib/hooks.mjs';

function command(box, CommandLine) {
  const input = { ...box.input, toolCall: { name: 'run_command', args: { CommandLine, Cwd: box.workspace, BypassSandbox: true } } };
  const notice = {};
  const result = handle('PreToolUse', input, box.env, { notice });
  const answer = sentBack(input, box.env, result);
  const shown = forHost(answer, input, box.env, notice);
  assert.equal(shown.decision, answer.decision);
  if (shown.decision.endsWith('ask')) {
    const lines = shown.reason.split('\n');
    assert.equal(lines.length, 3);
    assert.match(lines[2], /거절.*안티그래비티.*이 명령이 뭐야/);
  }
  return { answer, shown, lines: shown.reason?.split('\n') };
}

test('the Python prompt distinguishes a file read from printed text and a missing copy from a saved one', t => {
  const box = containedBox(t);
  box.configure({ sandbox: 'settings', send_back: false });
  writeFileSync(join(box.workspace, 'a.txt'), 'sample');
  const read = command(box, `python3 -c "print(open('a.txt').read())"`);
  assert.equal(read.shown.decision, 'ask');
  assert.match(read.lines[0], /파이썬.*파일을 읽는.*지우.*확인 못 했어요/);
  assert.match(read.lines[1], /사본.*파일만.*\/lz undo/);
  assert.doesNotMatch(read.shown.reason, /인터프리터|옵션/);
  box.configure({ sandbox: 'off', send_back: false });
  const print = command(box, `python3 -c "print('open(a.txt)')"`);
  assert.doesNotMatch(print.lines[0], /파일을 읽/);
  assert.doesNotMatch(print.lines[1], /\/lz undo/);
  box.configure({ sandbox: 'settings', send_back: false });
  mkdirSync(join(box.workspace, '.git'));
  writeFileSync(join(box.workspace, '.git/index.lock'), '');
  const failed = command(box, 'node -e "process.exit(1)"');
  assert.match(failed.lines[0], /자바스크립트.*확인 못 했어요/);
  assert.match(failed.lines[1], /사본을 만들지 못했어요/);
  assert.doesNotMatch(failed.shown.reason, /\/lz undo/);
});

test('sending and losing work are both visible, a refusal has no reject button, and instructions to the model stay unchanged', t => {
  const box = containedBox(t);
  for (const line of ['git reset --hard && npm publish', 'npm publish && git reset --hard']) {
    const both = command(box, line);
    assert.equal(both.shown.decision, 'force_ask');
    assert.match(both.lines[0], /사라질/);
    assert.match(both.lines[0], /공개/);
    assert.match(both.lines[1], /외부.*되돌릴 수 없어요/);
  }
  const blocked = command(box, 'rm -rf ~');
  assert.equal(blocked.shown.decision, 'deny');
  assert.match(blocked.shown.reason, /지울.*\n실행을 막았어요.*\n.*물어보세요/);
  assert.doesNotMatch(blocked.shown.reason, /거절을 누르|\/lz undo/);
  const retry = command(box, '& $tool x');
  assert.equal(decisionDescription(retry.answer, 'run_command').guard, 'sentBack');
  assert.deepEqual(retry.shown, retry.answer);
});

test('a remote command cannot hide publication or promise a local undo for remote changes', t => {
  const box = containedBox(t);
  for (const line of ['ssh host "git reset --hard && npm publish"', 'git reset --hard; ssh host "npm publish"', 'ssh host "npm publish"; git reset --hard']) {
    const { lines, shown } = command(box, line);
    assert.equal(shown.decision, 'force_ask', line);
    assert.match(lines[0], /사라질/, line);
    assert.match(lines[0], /공개/, line);
    assert.match(lines[1], /외부.*되돌릴 수 없어요/, line);
  }
  const remote = command(box, 'ssh host "git reset --hard"');
  assert.match(remote.lines[1], /다른 컴퓨터.*되돌릴 수 없어요/);
  assert.doesNotMatch(remote.lines[1], /\/lz undo/);
  mkdirSync(join(box.workspace, '.git'));
  writeFileSync(join(box.workspace, '.git/index.lock'), '');
  const failed = command(box, 'git reset --hard && npm publish');
  assert.match(failed.lines[1], /사본을 만들지 못했어요.*외부.*되돌릴 수 없어요/);
});

test('MCP and the journal keep the guard reason while the person sees the explanation', t => {
  const box = containedBox(t);
  const input = { ...box.input, toolCall: { name: 'mcp_filesystem_write_file', args: { path: '~/.ssh/config', content: 'Host example' } } };
  const answer = handle('PreToolUse', input, box.env);
  const shown = forHost(answer, input, box.env);
  assert.equal(shown.decision, 'ask');
  assert.match(shown.reason, /로그인.*접속 설정.*\n.*\n모르겠으면 거절/);
  assert.match(answer.reason, /^MCP: Lazyel: 로그인 열쇠 폴더/);
  assert.equal(decisionDescription(answer, input.toolCall.name).reason, answer.reason);
});

test('PowerShell retains the program name even when the executable path contains spaces', () => {
  const win = { platform: 'win32', cwd: 'C:\\work', workspaces: ['C:\\work'], home: 'C:\\Users\\홍길동' };
  for (const [line, expected] of [
    [String.raw`& "C:\Program Files\Python\python.exe" -c "print(open('a.txt').read())"`, /파이썬.*파일을 읽는/],
    [String.raw`& "C:\Program Files\nodejs\node.exe" -e "console.log(1)"`, /자바스크립트/],
  ]) {
    const result = assessCommand(line, win);
    assert.equal(result.decision, 'ask');
    assert.match(risk(result, line), expected);
  }
});

test('a running task with both shell and SQL input keeps its guard and its refusal level', t => {
  const box = containedBox(t);
  const input = { ...box.input, toolCall: { name: 'manage_task', args: { Action: 'send_input', Input: 'git reset --hard\nDROP TABLE t;' } } };
  const answer = handle('PreToolUse', input, box.env);
  assert.equal(answer.decision, 'force_ask');
  assert.equal(decisionDescription(answer, 'manage_task').guard, 'git-reset-hard');
  assert.match(forHost(answer, input, box.env).reason, /^실행 중인 작업.*Git.*사라질/);
});

test('uncertain folders explain what to check without guessing the file or promising recovery', t => {
  const box = containedBox(t);
  writeFileSync(join(box.workspace, 'a.txt'), 'before');
  const file = { name: 'write_file', args: { Path: 'a.txt', Content: 'after' } };
  const show = (workspacePaths, toolCall) => {
    const input = { ...box.input, cwd: undefined, workspacePaths, toolCall };
    const answer = handle('PreToolUse', input, box.env);
    const shown = forHost(answer, input, box.env);
    assert.equal(shown.reason.split('\n').length, 3);
    assert.doesNotMatch(shown.reason, /Lazyel|가드 오류|절대 경로/);
    return shown;
  };
  const blocked = show([box.workspace, box.temp], file);
  assert.equal(blocked.decision, 'deny');
  assert.match(blocked.reason, /여러 개.*전체 경로.*\n실행을 막았어요/);
  const edit = show([null, box.workspace], file);
  assert.equal(edit.decision, 'force_ask');
  assert.match(edit.reason, /파일.*폴더.*\n.*\n.*거절/);
  const run = show([null, box.workspace], { name: 'run_command', args: { CommandLine: 'npm test' } });
  assert.equal(run.decision, 'force_ask');
  assert.match(run.reason, /어느 폴더.*\n.*\n.*거절/);
});

test('the host warns about writes outside the copy and shows how to uninstall a plugin', t => {
  const box = containedBox(t);
  box.configure({ sandbox: 'settings', send_back: false });
  const outside = command(box, 'python3 -c "open(\'../outside.txt\', \'w\')"');
  assert.match(outside.lines[1], /프로젝트 밖은 되돌릴 수 없어요/);
  const Path = join(box.workspace, 'write.py'), Content = "open('../outside.txt', 'w')";
  handle('PreToolUse', { ...box.input, toolCall: { name: 'write_file', args: { Path, Content } } }, box.env);
  writeFileSync(Path, Content);
  assert.match(command(box, 'python3 write.py').lines[1], /프로젝트 밖은 되돌릴 수 없어요/);
  const plugins = join(box.user, '.gemini', 'config', 'plugins');
  mkdirSync(join(plugins, 'other'), { recursive: true });
  const plugin = command(box, 'rm -rf ~/.gemini/config/plugins/other');
  assert.equal(plugin.shown.decision, 'force_ask');
  assert.match(plugin.lines[0], /agy plugin uninstall other/);
  assert.match(plugin.lines[1], /되돌릴 수 없어요/);
});
