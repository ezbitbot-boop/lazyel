import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, sandbox } from '../fixtures/kit.mjs';

// Runs the real hook entry with a stdin the test controls: `feed` writes to it and may leave it open.
function runHook(t, event, feed, entry = join(ROOT, 'scripts/hook.mjs')) {
  const box = sandbox(t);
  const addons = join(box.dir, 'addons');
  mkdirSync(addons, { recursive: true });
  const child = spawn(process.execPath, [entry, event], {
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
    assert.match(silent.json.reason, /^1\.5초 안에 내용을 다 받지 못해 명령을 확인 못 했어요\.\n.*\n모르겠으면 거절/);
    assert.equal(huge.json.decision, 'force_ask');
    assert.match(huge.json.reason, /^받은 내용이 8 MiB를 넘어 명령을 확인 못 했어요\.\n.*\n모르겠으면 거절/);
    assert.deepEqual([stop.code, stop.json], [0, {}]);
  });

  // Nothing at all within the wait is not an empty event. The first cut read "no bytes" as `{}`,
  // which names no tool, and let the call through.
  test('a PreToolUse whose input never arrives is asked about, not allowed', async (t) => {
    const quiet = await runHook(t, 'PreToolUse', () => {});
    assert.equal(quiet.code, 0);
    assert.equal(quiet.json.decision, 'force_ask');
    assert.match(quiet.json.reason, /^1\.5초 안에 내용을 다 받지 못해 명령을 확인 못 했어요\.\n.*\n모르겠으면 거절/);
  });

  // The host lets a call through when its hook is cut off, so the answer has to come first.
  test('a command that takes too long to read is put to a person before the host stops waiting', async (t) => {
    const hooks = JSON.parse(readFileSync(join(ROOT, 'hooks.json'), 'utf8'))['lazyel-core'];
    const limit = hooks.PreToolUse[0].hooks[0].timeout * 1000;
    const start = performance.now();
    const slow = await runHook(t, 'PreToolUse', (stdin, box) => stdin.end(call(box, `${'}'.repeat(60000)}; rm -rf ~`)));
    assert.equal(slow.code, 0);
    assert.ok(['force_ask', 'deny'].includes(slow.json.decision), slow.json.decision);
    assert.ok(performance.now() - start < limit, `${Math.round(performance.now() - start)} ms of ${limit}`);
  });

  test('a guard that cannot be loaded puts the call to a person and exits 0', async (t) => {
    const { dir } = sandbox(t), alone = join(dir, 'scripts');
    mkdirSync(alone);
    copyFileSync(join(ROOT, 'scripts/hook.mjs'), join(alone, 'hook.mjs'));
    const res = await runHook(t, 'PreToolUse', (stdin, box) => stdin.end(call(box, 'rm -rf ~')), join(alone, 'hook.mjs'));
    assert.deepEqual([res.code, res.json.decision], [0, 'force_ask']);
  });

  test('a slow prompt formatter cannot outlive the guard deadline or weaken a refusal', async t => {
    const { dir } = sandbox(t), lib = join(dir, 'lib');
    mkdirSync(lib);
    mkdirSync(join(dir, 'scripts'));
    const script = join(dir, 'scripts', 'hook.mjs');
    copyFileSync(join(ROOT, 'scripts/hook.mjs'), script);
    writeFileSync(join(lib, 'tool-routes.mjs'), 'export const isQuietTool = () => false;');
    writeFileSync(join(lib, 'hooks.mjs'), `
      export const handle = () => ({ decision: 'deny', reason: 'blocked' });
      export const sentBack = (input, env, answer) => answer;
      export const noteConversation = () => {};
      export function forHost(answer) {
        const cell = new Int32Array(new SharedArrayBuffer(4));
        while (performance.now() < 12000) Atomics.wait(cell, 0, 0, 20);
        return { ...answer, reason: 'too late' };
      }
    `);
    const result = await runHook(t, 'PreToolUse', stdin => stdin.end('{}'), script);
    assert.deepEqual(result, { code: 0, json: { decision: 'deny', reason: 'blocked' } });
  });
});
