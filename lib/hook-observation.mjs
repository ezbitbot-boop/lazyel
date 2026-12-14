// Best-effort diagnostics, never an authorization or a completion receipt.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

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
export function hookContext(root, input) {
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


export const SEEN_FILE = 'hooks-seen.json';
export function recordHookObservation(root, home, event, input, { coalesce = false, annotate } = {}) {
  const file = join(home, SEEN_FILE);
  let seen;
  try { seen = JSON.parse(readFileSync(file, 'utf8')); } catch { seen = {}; }
  if (!seen || typeof seen !== 'object' || Array.isArray(seen)) seen = {};
  const context = hookContext(root, input);
  const now = Date.now();
  if (coalesce && sameHookContext(seen[event], context)) {
    const age = now - Date.parse(seen[event].at);
    if (age >= 0 && age < 300_000) return;
  }
  const at = new Date(now).toISOString();
  const version = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8')).version;
  seen[event] = { at, ...context, version };
  if (event !== 'PreToolUse') delete seen[event].modelPath;
  annotate?.(seen, at);
  mkdirSync(home, { recursive: true });
  writeFileSync(file, `${JSON.stringify(seen)}\n`);
}
