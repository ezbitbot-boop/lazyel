#!/usr/bin/env node
// Hook entry: `node ./scripts/hook.mjs <Event>`. Reads the event JSON on stdin, prints the response
// JSON, and always exits 0: the host treats a non-zero exit as "no opinion", which would fail open.

import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

// Only absence proves an idle workspace. A stale pointer, symlink, or inaccessible
// parent must go through findOpen and its normal cleanup/error handling.
function absent(path) {
  try { return !lstatSync(path, { throwIfNoEntry: false }); }
  catch { return false; }
}

async function idlePreTool(input) {
  const name = input?.toolCall?.name;
  if (!['view_file', 'read_file', 'run_command'].includes(name)) return null;
  // Multiple slash requests have a higher-priority gate, even on reads.
  if (String(input.lastUserInput ?? '').includes('/lz') || String(input.lastUserInput ?? '').includes('/ulw')) return null;
  const home = process.env.LAZYEL_HOME ? resolve(process.env.LAZYEL_HOME) : join(homedir(), '.lazyel');
  const cwd = input.cwd || input.workspacePaths?.[0];
  if (cwd && typeof cwd !== 'string') return null;
  if (!absent(join(home, 'open-run.json')) || (cwd && !absent(resolve(cwd, '.lazyel/open.json')))) return null;
  if (name === 'run_command') {
    const line = input.toolCall.args?.CommandLine;
    // Literal reader invocations only: no redirections, environment, wrappers,
    // subcommands with variable effects, or other syntax needing the full policy.
    if (typeof line !== 'string' || !/^(?:git status|(?:ls|cat|head|tail|wc|stat)(?: [a-zA-Z0-9._/-]+)*)$/.test(line)
        || /[\r\n]|LAZYEL_|\bagy\b/.test(line)
        || (input.workspacePaths != null && !(Array.isArray(input.workspacePaths) && input.workspacePaths.every(p => typeof p === 'string')))) return null;
    const { assessCommand } = await import('../lib/guards/destructive.mjs');
    if (assessCommand(line, { cwd, workspaces: input.workspacePaths }).decision !== 'allow') return null;
  }
  // Keep doctor's real-host observation even on this dependency-free path.
  try {
    const file = join(home, 'hooks-seen.json');
    let seen;
    try { seen = JSON.parse(readFileSync(file, 'utf8')); } catch { seen = {}; }
    const version = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8')).version;
    const modelPath = typeof input.modelName === 'string' && input.modelName.trim() ? 'modelName' : null;
    const previous = seen.PreToolUse;
    if (previous?.root === root && previous.version === version && previous.modelPath === modelPath) {
      const age = Date.now() - Date.parse(previous.at);
      if (age >= 0 && age < 300_000) return { decision: 'allow' };
    }
    seen.PreToolUse = { at: new Date().toISOString(), root, version, modelPath };
    mkdirSync(home, { recursive: true });
    writeFileSync(file, `${JSON.stringify(seen)}\n`);
  } catch { /* Observability is best effort, just as in handle(). */ }
  return { decision: 'allow' };
}

const event = process.argv[2] ?? '';
const fallback = event === 'PreToolUse' ? { decision: 'ask', reason: 'Lazyel guard could not load' } : {};

// A host may leave stdin open after it has written the event (seen with CLI 1.4.12): reading to EOF
// would hang the tool call. Stop as soon as the bytes form one JSON value, and give up after a
// bounded wait or size. A PreToolUse that could not be read is asked about, never allowed.
const WAIT_MS = 1500;
const MAX_BYTES = 8 * 1024 * 1024;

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
      if (!/[}\]]\s*$/.test(chunk.toString('utf8', Math.max(0, chunk.length - 64)))) return;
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
try {
  let input = null;
  try {
    input = JSON.parse(raw || '{}');
  } catch {
    input = null;
  }
  // Cut short, the bytes are not the event: nothing received is not `{}`.
  if (cut) {
    const why = cut === 'size' ? `${MAX_BYTES / 1024 / 1024} MiB를 넘었다` : `${WAIT_MS / 1000}초 안에 끝나지 않았다`;
    output = event === 'PreToolUse' ? { decision: 'ask', reason: `Lazyel: 훅 입력이 ${why}. 이 호출은 사람이 확인한다` } : {};
  } else {
    output = event === 'PreToolUse' ? await idlePreTool(input) : null;
    if (!output) {
      const { handle } = await import('../lib/hooks.mjs');
      output = handle(event, input ?? {}, process.env);
    }
  }
} catch {
  output = fallback;
}
process.stdout.write(`${JSON.stringify(output)}\n`);
process.exitCode = 0;
