// Best-effort diagnostics, never an authorization or a completion receipt.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { readJson, writeAtomic } from './util.mjs';

export const HOOK_FRESH_MS = 15 * 60_000;
export const sessionDigest = id => typeof id === 'string' && id.trim()
  ? createHash('sha256').update(id).digest('hex') : null;
const paths = ['plugin.json', 'hooks.json', 'scripts/hook.mjs', 'lib/hooks.mjs', 'lib/hook-observation.mjs'];
export function hookBuild(root) {
  const h = createHash('sha256');
  for (const path of paths) {
    const content = readFileSync(join(root, path));
    h.update(`${path}:${content.length}:`).update(content);
  }
  return h.digest('hex');
}
function hookContext(root, input) {
  const cwd = input?.cwd || input?.workspacePaths?.[0];
  return {
    root: realpathSync(root),
    build: hookBuild(root),
    workspace: typeof cwd === 'string' && cwd ? realpathSync(cwd) : null,
    session: sessionDigest(input?.conversationId),
    modelPath: typeof input?.modelName === 'string' && input.modelName.trim() ? 'modelName' : null,
  };
}
const sameHookContext = (a, b) => !!a &&
  ['root', 'build', 'workspace', 'session', 'modelPath'].every(key => a[key] === b[key]);


const sessionFile = (home, digest) => join(home, 'hook-sessions', `${digest}.json`);

export function sessionHooks(home, id) {
  const digest = sessionDigest(id);
  if (!digest) return {};
  try { return readJson(sessionFile(home, digest)) ?? {}; } catch { return {}; }
}

export function observedTool(root, home, workspace, id) {
  const pre = sessionHooks(home, id).PreToolUse;
  try {
    return !!pre?.named && pre.session === sessionDigest(id) && pre.root === realpathSync(root)
      && pre.build === hookBuild(root) && (!pre.workspace || pre.workspace === realpathSync(workspace));
  } catch { return false; }
}

export const SEEN_FILE = 'hooks-seen.json';
export function recordHookObservation(root, home, event, input, { coalesce = false, annotate } = {}) {
  const file = join(home, SEEN_FILE);
  let seen;
  try { seen = JSON.parse(readFileSync(file, 'utf8')); } catch { seen = {}; }
  if (!seen || typeof seen !== 'object' || Array.isArray(seen)) seen = {};
  const context = hookContext(root, input);
  const now = Date.now();
  const local = event === 'SessionStart' ? {} : sessionHooks(home, input?.conversationId);
  if (coalesce && sameHookContext(seen[event], context) && local[event]?.named && local[event].at === seen[event].at) {
    const age = now - Date.parse(seen[event].at);
    if (age >= 0 && age < 300_000) return;
  }
  const at = new Date(now).toISOString();
  const version = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8')).version;
  seen[event] = { at, ...context, version };
  if (event !== 'PreToolUse') delete seen[event].modelPath;
  annotate?.(seen, at);
  mkdirSync(home, { recursive: true });
  if (context.session) {
    mkdirSync(join(home, 'hook-sessions'), { recursive: true, mode: 0o700 });
    local[event] = { ...seen[event] };
    if (event === 'PreToolUse') local[event].named = Boolean(input.toolCall?.name?.trim?.());
    writeAtomic(sessionFile(home, context.session), `${JSON.stringify(local)}\n`);
  }
  writeAtomic(file, `${JSON.stringify(seen)}\n`);
}
