import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, sandbox } from '../fixtures/kit.mjs';

// Runs the real hook entry with a stdin the test controls: `feed` writes to it and may leave it open.
function runHook(t, event, feed) {
  const box = sandbox(t);
  const addons = join(box.dir, 'addons');
  mkdirSync(addons, { recursive: true });
  const child = spawn(process.execPath, [join(ROOT, 'scripts/hook.mjs'), event], {
    env: { ...process.env, LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: addons },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(() => child.kill());
  const closed = once(child, 'close');
  let out = '';
  child.stdout.on('data', (chunk) => { out += chunk; });
  child.stdin.on('error', () => {});
  feed(child.stdin, box);
  return closed.then(([code]) => ({ code, json: JSON.parse(out) }));
}

const call = (box, command) => JSON.stringify({ cwd: box.workspace, toolCall: { name: 'run_command', args: { CommandLine: command } } });

describe('hook stdin timeout and size contract', { concurrency: true }, () => {
  test('the hook answers once the event JSON is complete, even when the host leaves stdin open', { timeout: 5000 }, async (t) => {
    // No newline or EOF. Only processing this event yields deny; empty input and timeouts do not.
    const res = await runHook(t, 'PreToolUse', (stdin, box) => stdin.write(call(box, 'rm -rf ~')));
    assert.deepEqual([res.code, res.json.decision], [0, 'deny']);
  });

  test('trailing JSON whitespace does not make a complete read-only call time out', async (t) => {
    const res = await runHook(t, 'PreToolUse', (stdin, box) => stdin.write(call(box, 'pwd') + ' \t\r\n'.repeat(32)));
    assert.deepEqual([res.code, res.json.decision], [0, 'allow']);
  });

  test('a PreToolUse whose input never completes, or is too large, is asked about', async (t) => {
    const [silent, huge, stop] = await Promise.all([
      runHook(t, 'PreToolUse', (stdin) => stdin.write('{"toolCall": {"name": "run_')),
      runHook(t, 'PreToolUse', (stdin, box) => {
        stdin.write(`{"pad": "${'x'.repeat(9 * 1024 * 1024)}", `);
        stdin.end(`"cwd": ${JSON.stringify(box.workspace)}}`);
      }),
      // Other events have nothing to ask: they answer empty and let the turn go on.
      runHook(t, 'Stop', () => {}),
    ]);
    assert.equal(silent.code, 0);
    assert.equal(silent.json.decision, 'force_ask');
    assert.match(silent.json.reason, /훅 입력이 1\.5초 안에 끝나지 않았다/);
    assert.equal(huge.json.decision, 'force_ask');
    assert.match(huge.json.reason, /8 MiB를 넘었다/);
    assert.deepEqual([stop.code, stop.json], [0, {}]);
  });

  // Nothing at all within the wait is not an empty event. The first cut read "no bytes" as `{}`,
  // which names no tool, and let the call through.
  test('a PreToolUse whose input never arrives is asked about, not allowed', async (t) => {
    const quiet = await runHook(t, 'PreToolUse', () => {});
    assert.equal(quiet.code, 0);
    assert.equal(quiet.json.decision, 'force_ask');
    assert.match(quiet.json.reason, /훅 입력이 1\.5초 안에 끝나지 않았다/);
  });
});
