// Best-effort diagnostics, never an authorization or a completion receipt.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readJson, writeAtomic } from './util.mjs';
import { isScreenshotPath } from './filekind.mjs';
import { asShellReads, commandName, parseCommands, splitCommands, stripWrappers, takesLine, takesText } from './guards/destructive.mjs';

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

// Separate exclusive markers keep parallel hooks from sending two prompts.
export function reservePrompt(home, id, kind) {
  const digest = sessionDigest(id);
  if (!digest) return true;
  const dir = join(home, 'hook-sessions');
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, `${digest}.${kind}`), '', { flag: 'wx', mode: 0o600 });
    return true;
  } catch { return false; }
}

// Whether that marker is already taken: whatever would be said now could not be sent.
export function promptTaken(home, id, kind) {
  const digest = sessionDigest(id);
  return Boolean(digest) && existsSync(join(home, 'hook-sessions', `${digest}.${kind}`));
}

// Tool IDs change between attempts. Compare JSON arguments, including nested
// objects, without storing the arguments or treating key order as significant.
function sortedKeys(_, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
}

// A file-tool write of different content starts the count again: an edit-then-test cycle repeats
// the test command, a loop repeats it with nothing changed. A write identical to the previous write
// (same file, same content) is not a change, and writing the same content again still counts toward
// the loop. Status checks (`skip`) are not counted at all.
export function repeatedCall(home, { conversationId, toolCall }, { write = false, skip = false } = {}) {
  if (skip) return false;
  const digest = sessionDigest(conversationId);
  if (!digest) return false;
  const dir = join(home, 'hook-sessions');
  const file = join(dir, `${digest}.calls`);
  try {
    if (existsSync(join(dir, `${digest}.loop`))) return false;
    if (existsSync(file) && statSync(file).size >= 1024 * 1024) return false;
    const key = createHash('sha256').update(JSON.stringify([toolCall.name, toolCall.args], sortedKeys)).digest('hex');
    appendFileSync(file, write ? `W ${key}\n` : `${key}\n`, { mode: 0o600 });
    const lines = readFileSync(file, 'utf8').split('\n');
    const changes = new Set();
    let lastWrite = null;
    lines.forEach((line, i) => {
      if (!line.startsWith('W ')) return;
      if (line !== lastWrite) changes.add(i);
      lastWrite = line;
    });
    let count = 0;
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i];
      if (changes.has(i) && line.slice(2) !== key) break;
      if ((line === key || line === `W ${key}`) && ++count === 6) return reservePrompt(home, conversationId, 'loop');
    }
  } catch {
    // A missing diagnostic must not change an existing guard decision.
  }
  return false;
}

// PreToolUse can witness a request, not successful delivery of the file contents.
const readKey = (cwd, path) => createHash('sha256').update(resolve(cwd, path)).digest('hex');

export function observeReads(home, id, cwd, paths, { runId, start = 1, end = Number.MAX_SAFE_INTEGER } = {}) {
  const digest = sessionDigest(id);
  if (!digest || !cwd || !paths.length) return;
  const file = join(home, 'hook-sessions', `${digest}.reads`);
  try {
    if (existsSync(file) && statSync(file).size >= 1024 * 1024) return;
    // Only a source-eligible request in this run can witness a particular line.
    const precise = runId && Number.isSafeInteger(start) && start > 0 && Number.isSafeInteger(end) && end >= start;
    const range = precise ? `:${runId}:${start}:${end}` : '';
    const shots = paths.some(isScreenshotPath) ? 'screenshot\n' : '';
    appendFileSync(file, shots + paths.map(path => `${readKey(cwd, path)}${range}\n`).join(''), { mode: 0o600 });
  } catch { /* Missing observations remain unverified. */ }
}

export function observedReads(home, id, workspace, runId) {
  const digest = sessionDigest(id);
  if (digest) {
    const file = join(home, 'hook-sessions', `${digest}.reads`);
    try {
      if (statSync(file).size <= 1024 * 1024) {
        const reads = new Map();
        for (const row of readFileSync(file, 'utf8').split('\n')) {
          const [key, run, start, end] = row.split(':');
          if (!reads.has(key)) reads.set(key, []);
          if (run === runId && start && end) reads.get(key).push([Number(start), Number(end)]);
        }
        const seen = (path, line) => {
          const ranges = reads.get(readKey(workspace, path));
          return line === undefined ? !!ranges : !!ranges?.some(([start, end]) => start <= line && line <= end);
        };
        return { seen, screenshot: reads.has('screenshot') };
      }
    } catch { /* No recorded file calls. */ }
  }
  return { seen: () => false, screenshot: false };
}

// This reminder shares the existing Stop, never a separate continuation.
// Count distinct write targets since this run's brief was last requested.
const briefLog = (home, id, runId) => join(home, 'hook-sessions', `${sessionDigest(`${id}\0${runId}`)}.brief`);

export function observeBrief(home, id, open, cwd, paths, kind) {
  if (!id || !open?.run.brief || !cwd || open.run.conversationId !== id) return;
  const file = briefLog(home, id, open.run.id);
  try {
    if (kind === 'read') {
      if (paths.some(path => resolve(cwd, path) === join(open.dir, 'brief.md'))) {
        writeFileSync(file, '', { mode: 0o600 });
      }
    } else if (!existsSync(file) || statSync(file).size < 1024 * 1024) {
      appendFileSync(file, paths.map(path => `${readKey(cwd, path)}\n`).join(''), { mode: 0o600 });
    }
  } catch { /* Losing an optional reminder must not affect the guard. */ }
}

export function briefDue(home, id, runId) {
  if (!id) return false;
  try {
    const file = briefLog(home, id, runId);
    if (statSync(file).size > 1024 * 1024) return true;
    return new Set(readFileSync(file, 'utf8').split('\n').filter(Boolean)).size > 20;
  } catch { return false; }
}

// Retain option names only. The shell parser removes leading assignments.
export function bypassFlags(line, commands, depth = 0) {
  const flags = new Set();
  // The settings a command is given: those in front of it, whatever runs it, what `export` and its like are handed, and
  // those behind an `env` further on (`xargs env A=1 make`).
  for (const { argv } of splitCommands(line)) {
    const words = /^\$env:\w+$/i.test(argv[0] ?? '') && argv[1] === '=' ? [argv.join('')] : argv;
    const given = /^(?:export|set|declare|typeset)$/.test(words[0]) || /^\$env:/i.test(words[0] ?? '') ? words : words.slice(0, words.length - stripWrappers(words).length);
    const head = commandName(stripWrappers(words)[0] ?? ''), at = takesText(head) ? -1 : words.findIndex((word) => /(?:^|[-/])env$/.test(word)), behind = at === -1 ? [] : words.slice(at + 1);
    const end = behind.findIndex((word, i) => !/^-|=/.test(word) && !/^-/.test(behind[i - 1] ?? ''));
    const settings = [...given, ...(end === -1 ? behind : behind.slice(0, end))];
    for (const word of settings) { const name = /^(?:\$[Ee][Nn][Vv]:)?(SKIP\w*)=1$/.exec(word)?.[1]; if (name) flags.add(`${name}=1`); }
    // A command line in one word: `bash -c "env A=1 make"`, `ssh h 'A=1 make'`, `git rebase -x 'A=1 make'`.
    if (depth === 3 || takesText(head)) continue;
    const from = words.findIndex((word) => takesLine(commandName(word)));
    for (const [i, word] of words.entries()) {
      if (!/\s/.test(word) || !word.includes('SKIP') || settings.includes(word)) continue;
      if ((from !== -1 && from < i) || (head === 'git' && /^(?:-x|--exec)$/.test(words[i - 1]))) for (const flag of bypassFlags(asShellReads(word), parseCommands(word), depth + 1)) flags.add(flag);
    }
  }
  for (const { argv } of commands) {
    for (let i = 1; i < argv.length; i++) {
      const flag = argv[i].split('=', 1)[0];
      if (/^--(?:(?:allow|skip)-[\w-]+|no-check|force)$/.test(flag)) flags.add(flag);
      if (flag === '-k' && /^not\b/.test(argv[i + 1] ?? '')) flags.add('-k not');
    }
  }
  return [...flags];
}

const switchFile = (home, runId) => join(home, 'hook-sessions', `${sessionDigest(runId)}.flags`);

export function observeFlags(home, runId, flags) {
  if (!flags.length) return;
  mkdirSync(join(home, 'hook-sessions'), { recursive: true, mode: 0o700 });
  appendFileSync(switchFile(home, runId), `${flags.join('\n')}\n`, { mode: 0o600 });
}

export function observedFlags(home, runId) {
  try { return readFileSync(switchFile(home, runId), 'utf8').split('\n').filter(Boolean); }
  catch { return []; }
}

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
  const previous = sessionHooks(home, input?.conversationId);
  const local = event === 'SessionStart' ? { first: previous.first } : previous;
  // Session freshness is based on the last named call, not the first
  // call in a five-minute bucket. Anonymous observations can coalesce.
  if (coalesce && !context.session && sameHookContext(seen[event], context)) {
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
    local.first ??= at;
    local[event] = { ...seen[event] };
    if (event === 'PreToolUse') local[event].named = Boolean(input.toolCall?.name?.trim?.());
    writeAtomic(sessionFile(home, context.session), `${JSON.stringify(local)}\n`);
  }
  writeAtomic(file, `${JSON.stringify(seen)}\n`);
}
