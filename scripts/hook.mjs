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

// Also works if none of the plugin modules could be loaded.
const unchecked = why => ({ decision: 'force_ask', reason: `${why}
되돌릴 수 있는지 확인 못 했어요.
모르겠으면 거절을 누르고 안티그래비티에게 “이 명령이 뭐야?”라고 물어보세요.` });
const fallback = event === 'PreToolUse' ? unchecked('안전 검사 기능을 불러오지 못해 명령을 확인 못 했어요.') : {};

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
const TOO_LATE = unchecked(`${JUDGE_MS / 1000}초 안에 명령을 끝까지 확인 못 했어요.`);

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

// Stop work where it stands when the time is up. The guards are synchronous, so no
// timer of this process would ever fire; the time limit of `node:vm` also holds for what the script calls.
function withinTime(work, ms) {
  try {
    runInNewContext('work()', { work }, { timeout: Math.max(1, Math.floor(ms)) });
  } catch (error) {
    if (error?.code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw error;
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

let reply;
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
    const why = cut === 'size' ? `받은 내용이 ${MAX_BYTES / 1024 / 1024} MiB를 넘어` : `${WAIT_MS / 1000}초 안에 내용을 다 받지 못해`;
    output = event === 'PreToolUse' ? unchecked(`${why} 명령을 확인 못 했어요.`) : {};
  } else {
    hooks = await import('../lib/hooks.mjs');
    loaded();
    const notice = {};
    const judge = () => hooks.handle(event, input ?? {}, process.env, { spent: performance.now(), alone: true, notice });
    if (event !== 'PreToolUse') output = judge();
    else {
      output = TOO_LATE;
      withinTime(() => {
        const answer = hooks.sentBack(input ?? {}, process.env, judge());
        // No JSON at all: nobody knows what the call is.
        if ((input === null || !raw) && answer.decision === 'ask') answer.decision = 'force_ask';
        // Formatting may read code and mask values. Keep the decision if that work runs out of time.
        output = answer;
        try { reply = hooks.forHost(answer, input ?? {}, process.env, notice); } catch { /* Keep the original decision. */ }
      }, JUDGE_MS - performance.now());
    }
  }
} catch {
  output = fallback;
}
// Neither diagnostic can delay or change the decision. Keep the fallback
// observable even when the event was unreadable or the guards failed to load.
process.stdout.write(`${JSON.stringify(reply ?? output)}\n`, async error => {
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
