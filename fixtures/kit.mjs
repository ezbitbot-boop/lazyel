// Shared test helpers. Lives outside test/ so the runner does not treat it as a test file.

import childProcess from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../lib/config.mjs';
import { EMPTY_REGISTRY, discoverAddons } from '../lib/registry.mjs';
import { recordHookObservation } from '../lib/hook-observation.mjs';
import { makeContext, writeMarker } from '../lib/run.mjs';

export const FIXTURES = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(FIXTURES, '..');
export const NEON = 'gemini-4-neon-high';
export const HYDROGEN = 'gemini-4-hydrogen-high';

export const fixture = (name) => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'));
export const addonRegistry = () => discoverAddons({ coreRoot: ROOT, parent: join(FIXTURES, 'addons') });

// A throwaway workspace plus a throwaway LAZYEL_HOME. Nothing in a test touches the real home.
export function sandbox(t, { userConfig = null } = {}) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'lazyel-test-')));
  const workspace = join(dir, 'ws');
  const home = join(dir, 'home');
  mkdirSync(workspace);
  mkdirSync(home);
  if (userConfig !== null) {
    writeFileSync(join(home, 'config.json'), typeof userConfig === 'string' ? userConfig : JSON.stringify(userConfig));
  }
  // On Windows a program that has just ended may hold its folder a moment longer. `maxRetries` of Node 22 does not try
  // again for a folder inside `dir`.
  t?.after(async () => {
    for (let left = 40; ; left -= 1) {
      try { return rmSync(dir, { recursive: true, force: true }); } catch (error) {
        if (!left || !['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(error.code)) throw error;
        await new Promise((next) => setTimeout(next, 250));
      }
    }
  });
  return { dir, workspace, home };
}

// Gives the hooks all the time they need: the clock stands and no program is cut off. They leave a question
// open when Git takes longer than their budget, and how fast this machine is just now is not what a test asks.
export function unhurried(t) {
  const now = Date.now(), { spawnSync } = childProcess;
  t.mock.method(Date, 'now', () => now);
  childProcess.spawnSync = (file, args, options) => spawnSync(file, args, { ...options, timeout: undefined });
  syncBuiltinESMExports();
  t.after(() => { childProcess.spawnSync = spawnSync; syncBuiltinESMExports(); });
}

// How long this process itself has worked, in ms: a machine busy with other work does not count.
export const worked = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };

// Scripted stand-in for the shell: each call takes the next result from the queue.
export function fakeExec(results) {
  const calls = [];
  const queue = results.slice();
  const exec = (cmd) => {
    calls.push(cmd);
    const next = queue.length > 1 ? queue.shift() : queue[0];
    return { exit: 0, signal: null, timedOut: false, error: null, output: '', ms: 1, ...next };
  };
  exec.calls = calls;
  return exec;
}

// What the PreToolUse hook would have seen for a CLI call made in a session on `model`.
export const sessionOf = (model, extra = {}) => ({ model, conversationId: 'c-1', lz: true, alias: false, ...extra });

function observedSession(box, model, extra) {
  const session = sessionOf(model, extra);
  recordHookObservation(ROOT, box.home, 'PreToolUse', {
    cwd: box.workspace, conversationId: session.conversationId, modelName: model, toolCall: { name: 'run_command' },
  });
  return session;
}

// The note the hook leaves in the Lazyel home just before a CLI call, for tests that spawn the CLI.
export function mark(box, subs, model = NEON, extra = {}) {
  writeMarker(box.home, { subs: [].concat(subs), ...observedSession(box, model, extra), at: new Date().toISOString() });
}

// `model`: the session the hook saw (omit for "no hook ran"). `fingerprints`: the tree as each check
// round finds it. `realTree: true` hashes the real workspace instead.
export function context(box, { exec = fakeExec([{ exit: 0 }]), registry = EMPTY_REGISTRY, fingerprints = null, now = null, model, realTree = false } = {}) {
  let clock = Date.parse('2026-12-06T00:00:00Z');
  let round = 0;
  return makeContext({
    workspace: box.workspace,
    home: box.home,
    config: loadConfig({ home: box.home }),
    registry,
    now: now ?? (() => (clock += 1000)),
    exec,
    session: model === undefined ? null : observedSession(box, model),
    // By default the worker has changed something before every check round, so no attempt counts as
    // a repeat, and nothing changes between a round and the report, so its receipts stay good.
    fingerprint: realTree ? null : (workspace, phase) => {
      if (phase === 'before') round += 1;
      return fingerprints ? fingerprints[Math.max(0, Math.min(round, fingerprints.length) - 1)] : `tree-${round}`;
    },
  });
}
