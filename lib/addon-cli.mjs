// Only the program word of a single literal call. Match the original line: shell parsing
// discards assignments, wrappers and PowerShell's call operator.
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { within } from './contained.mjs';
import { placeOf, statOf } from './places.mjs';
import { ROOT } from './util.mjs';
import { sessionHooks } from './hook-observation.mjs';
import { writtenFiles } from './hook-writes.mjs';

const CALL = /^[ \t]*(?:(node|python3?|py(?: -3)?|&)[ \t]+)?(?:"([^"]+)"|'([^']+)'|([^ \t"']+))((?:[ \t]+.*)?)$/u;
const ARGUMENTS = /^(?:[ \t]+(?:(?:--[\w-]+=|-o)?(?:"[\p{L}\p{M}\p{N}_.,:=+ ~\/\\-]*"|'[\p{L}\p{M}\p{N}_.,:=+ ~\/\\-]*')|[\p{L}\p{M}\p{N}_.,:=+~\/\\-]+))*$/u;
const INJECT = /^(?:NODE_OPTIONS|NODE_PATH|PYTHONPATH|PYTHONHOME|PYTHONSTARTUP|PYTHONINSPECT|BASH_ENV|ENV|LD_PRELOAD|DYLD_INSERT_LIBRARIES|LAZYEL_OTHERS_PYTHON|LAZYEL_\w+_STATE_DIR|PY)$/i;

// Directory timestamps also catch deletions. Include caches and installed dependencies,
// which can supply imported code. Bound the walk even for a broken installation.
function unchanged(dir, since) {
  if (!Number.isFinite(since)) return false;
  const pending = [dir];
  let left = 10000;
  while (pending.length) {
    const path = pending.pop();
    const stat = lstatSync(path);
    if (Math.max(stat.ctimeMs, stat.mtimeMs) > since) return false;
    if (stat.isDirectory()) {
      const names = readdirSync(path);
      if ((left -= names.length) < 0) return false;
      for (const name of names) pending.push(join(path, name));
    } else if (!stat.isFile() || stat.nlink !== 1) return false;
  }
  return true;
}

// The first operand of selected subcommands is an input. All other operands
// must stay local, even for a positional destination or an attached flag.
export function addonOperands({ file, entry }, commands, workspace, cwd, side, expandHome) {
  if (!workspace || !cwd || side.at(cwd, cwd) || !within(workspace, cwd)) return false;
  return commands.length > 0 && commands.every(({ argv, redirs }) => {
    const at = argv.indexOf(file);
    if (at < 0 || redirs.length) return false;
    const args = argv.slice(at + 1);
    if (entry.commands && !entry.commands.includes(args[0])) return false;
    return args.every((word, i) => {
      const value = word.replace(/^--?[\w-]+=|^-o/, '').replaceAll('\\', '/');
      if (side.at(word, cwd) || (value !== word && side.at(value, cwd)) || value.split('/').includes('..')) return false;
      // An unknown tilde prefix or a bundled short option can hide the start of a path.
      if (/^~[^/]|^-[a-z].*\//i.test(value) || (/^[a-z]:\//i.test(value) && !isAbsolute(value))) return false;
      const path = resolve(cwd, expandHome(value));
      if (placeOf(path)?.normalize() !== path.normalize()) return false;
      const stat = statOf(path);
      if (stat?.isFile() && stat.nlink !== 1) return false;
      if (within(workspace, path)) return true;
      return i === 1 && !word.startsWith('-') && entry.firstInput?.includes(args[0]) && stat?.isFile();
    });
  });
}

export function addonCall(line, { addons, installs, home, input, env, expandHome, startedAt }) {
  if (line.length > 8192) return null;
  const match = CALL.exec(line.trimEnd());
  if (!match || /[\r\n]/.test(line)) return null;
  const [, program, double, single, bare, raw] = match;
  // Limit variable expansion to a home prefix at the start of a literal path.
  const rest = raw.replace(/([ \t]"?)(?:\$HOME|\$\{HOME\}|\$env:USERPROFILE|%USERPROFILE%)(?=[\\/])/g,
    (_, lead) => lead + expandHome('~'));
  if (!ARGUMENTS.test(rest)) return null;
  const word = double ?? single ?? bare;
  if (single && /[$%~]/.test(word) || !bare && word.startsWith('~')) return null;
  if (/[$%]/.test(word) && !/^(?:\$HOME|\$\{HOME\}|\$env:USERPROFILE|%USERPROFILE%)[\\/][^$%]+$/.test(word)) return null;
  const runtime = !program || program === '&' ? 'direct' : program === 'node' ? 'node' : 'python';
  const path = expandHome(word).replaceAll('\\', '/');
  if (!isAbsolute(path) || /[^\p{L}\p{M}\p{N}_ .:+\/-]/u.test(path) || path.split('/').includes('..')) return null;
  const file = resolve(path), dir = dirname(dirname(file));
  const addon = addons.find(a => a.dir === dir && a.dir === join(dirname(dir), a.id));
  if (!addon?.cli || !installs.some(core => dirname(core) === dirname(dir)) || installs.includes(dir) || dir === ROOT) return null;
  if (Object.keys(env).some(key => INJECT.test(key) && env[key]) ||
      Object.keys(input.toolCall.args).some(key => /^env/i.test(key))) return null;
  try {
    const entry = [addon.cli].flat().find(e => e.runtime === runtime && join(dir, e.file) === file);
    if (!entry || realpathSync(file) !== file) return null;
    const launcher = lstatSync(file);
    if (!launcher.isFile() || launcher.size > 4 * 1024 * 1024) return null;
    const first = Date.parse(sessionHooks(home, input.conversationId).first);
    const start = Math.min(first || Infinity, startedAt(env, input.conversationId));
    const written = writtenFiles(home, input.conversationId);
    const root = dir.normalize().toLowerCase();
    if (written.all || [...written.files, ...(input.pendingWrites ?? [])].some(p => within(root, p.normalize().toLowerCase()))) return null;
    if (!unchanged(dir, start)) return null;
    // Internal spelling only. The host receives the original line, including its quoting.
    const prefix = runtime === 'direct' ? '' : program + ' ';
    return { file, rest, entry, line: prefix + '"' + file + '"' + rest };
  } catch {
    return null;
  }
}
