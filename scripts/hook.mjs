#!/usr/bin/env node
// Hook entry: `node ./scripts/hook.mjs <Event>`. Reads the event JSON on stdin, prints the response
// JSON, and always exits 0: the host treats a non-zero exit as "no opinion", which would fail open.

import { existsSync, readFileSync, writeSync } from 'node:fs';
import * as modules from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';

const event = process.argv[2] ?? '';

// After every tool: with nothing switched on there is nothing to read, and nothing more is loaded. Values are put back and results
// masked or counted only where the settings name `mask` or `tables`, or a list of masked values is there.
if (event === 'PostToolUse' && idle(process.env.LAZYEL_HOME ? resolve(process.env.LAZYEL_HOME) : join(homedir(), '.lazyel'))) {
  process.stdout.write('{}\n', () => process.exit(0));
  await new Promise(() => {});
}
function idle(home) {
  if (existsSync(join(home, 'mask'))) return false;
  let text;
  try { text = readFileSync(join(home, 'config.json'), 'latin1'); } catch (error) { return error.code === 'ENOENT'; }
  return !/mask|tables|\0/.test(text);
}

const fallback = event === 'PreToolUse' ? { decision: 'force_ask', reason: 'Lazyel: 가드를 불러오지 못했다. 이 호출은 사람이 확인한다' } : {};

// A host may leave stdin open after it has written the event (seen with CLI 1.4.12): reading to EOF
// would hang the tool call. Stop as soon as the bytes form one JSON value, and give up after a
// bounded wait or size. A PreToolUse that could not be read is asked about, never allowed: `force_ask`, as a host's
// "always allow" lets an `ask` through.
const WAIT_MS = 1500;
const MAX_BYTES = 8 * 1024 * 1024;

// The host ends this hook after 15 s (hooks.json) and then lets the call through. Judging has to be over well before:
// this is counted from the start of the process, so a slow start and the wait for the input are in it, and what is
// left of the 15 s is for writing the answer on a busy machine. One command of a few ten thousand characters can take
// the reader longer than that, and it may end in `rm -rf ~`.
const JUDGE_MS = 10_000;
const TOO_LATE = { decision: 'force_ask', reason: `Lazyel: ${JUDGE_MS / 1000}초 안에 다 읽지 못한 호출이다. 사람이 확인한다` };

// Loading the guards is one long step to this process as well, and with a virus scanner that looks at every file it can take
// longer than all of the judging. The clock is looked at before each file that is loaded (Node 22.15 and later can).
function loadingInTime() {
  const hooks = modules.registerHooks?.({
    load(url, context, next) {
      if (performance.now() > JUDGE_MS) { writeSync(1, `${JSON.stringify(TOO_LATE)}\n`); process.exit(0); }
      return next(url, context);
    },
  });
  return () => hooks?.deregister();
}

// What `work` answers, or null once the time is up: it is stopped where it stands. The guards are synchronous, so no
// timer of this process would ever fire; the time limit of `node:vm` also holds for what the script calls.
function withinTime(work, ms) {
  try {
    return runInNewContext('work()', { work }, { timeout: Math.max(1, Math.floor(ms)) });
  } catch (error) {
    if (error?.code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw error;
    return null;
  }
}

async function unguarded(input) {
  const { isQuietTool } = await import('../lib/tool-routes.mjs');
  return isQuietTool(String(input?.toolCall?.name ?? '')) && (await import('../lib/mask/events.mjs')).maskOff();
}

function readInput() {
  if (process.stdin.isTTY) return Promise.resolve({ raw: '', cut: null });
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const finish = (cut) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      process.stdin.destroy();
      resolve({ raw: Buffer.concat(chunks).toString('utf8'), cut });
    };
    const timer = setTimeout(() => finish('time'), WAIT_MS);
    process.stdin.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BYTES) return finish('size');
      chunks.push(chunk);
      // Try a parse only when the chunk could end a JSON object, so a large input is not re-parsed
      // on every chunk.
      let end = chunk.length - 1;
      while (end >= 0 && chunk[end] <= 0x20) end--;
      if (chunk[end] !== 0x7d && chunk[end] !== 0x5d) return; // } or ]
      try {
        JSON.parse(Buffer.concat(chunks).toString('utf8'));
        finish(null);
      } catch {
        // Not complete yet.
      }
    });
    process.stdin.on('end', () => finish(null));
    process.stdin.on('error', () => finish(null));
  });
}

const { raw, cut } = await readInput();

let output = fallback;
let hooks = null;
let input = null;
// What stands between tools, a person's words and the model. It needs none of the guards, which take most of a hook's time to
// load, and neither does a tool no guard has a rule for while the mask is off.
const loaded = event === 'PreToolUse' ? loadingInTime() : () => {};
const mask = ['PostToolUse', 'PreInvocation'].includes(event) ? await import('../lib/between.mjs') : null;
try {
  try {
    input = JSON.parse(raw || '{}');
  } catch {
    input = null;
  }
  // Cut short, the bytes are not the event: nothing received is not `{}`.
  if (mask) {
    output = await mask.between(event, cut ? null : input);
  } else if (event === 'PreToolUse' && !cut && await unguarded(input)) {
    output = { decision: 'allow' };
  } else if (cut) {
    const why = cut === 'size' ? `${MAX_BYTES / 1024 / 1024} MiB를 넘었다` : `${WAIT_MS / 1000}초 안에 끝나지 않았다`;
    output = event === 'PreToolUse' ? { decision: 'force_ask', reason: `Lazyel: 훅 입력이 ${why}. 이 호출은 사람이 확인한다` } : {};
  } else {
    hooks = await import('../lib/hooks.mjs');
    loaded();
    const judge = () => {
      const answer = hooks.handle(event, input ?? {}, process.env, { spent: performance.now(), alone: true });
      return event === 'PreToolUse' ? hooks.sentBack(input ?? {}, process.env, answer) : answer;
    };
    output = event !== 'PreToolUse' ? judge() : withinTime(judge, JUDGE_MS - performance.now())
      ?? TOO_LATE;
    // No JSON at all: nobody knows what the call is.
    if ((input === null || !raw) && output.decision === 'ask') output.decision = 'force_ask';
  }
} catch {
  output = fallback;
}
// Neither diagnostic can delay or change the decision. Keep the fallback
// observable even when the event was unreadable or the guards failed to load.
process.stdout.write(`${JSON.stringify(output)}\n`, async error => {
  if (error) return;
  if (mask) return mask.noted(event, input ?? {});
  if (hooks && event === 'SessionStart') {
    const { startDailyCheck } = await import('../lib/release-notice.mjs');
    startDailyCheck(process.env);
    try { hooks.prepareInside(input ?? {}, process.env); } catch { /* The first picture is then taken by the command that needs it. */ }
  }
  if (hooks && event === 'PreToolUse') hooks.noteConversation(input ?? {}, process.env, output);
  // A Stop that stayed silent may still have notes for the journal.
  const note = hooks && event === 'Stop' && !output.decision ? hooks.noteDescription(output) : null;
  if (!note && (!output.decision || output.decision === 'allow')) return;
  try {
    const { recordDecision } = await import('../lib/asks.mjs');
    const name = event === 'Stop' ? 'Stop' : input?.toolCall?.name;
    const detail = note ?? (hooks ? hooks.decisionDescription(output, name) : { ...output, guard: 'hookInput' });
    recordDecision(process.env, input?.conversationId, name, detail);
  } catch {
    // Missing or read-only journal: the host already has the decision.
  }
});
process.exitCode = 0;
