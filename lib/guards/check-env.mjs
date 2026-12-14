// A receipt speaks for the tree it ran on; it should also speak for the environment it ran in.
// These variables make a runtime load code before the program it was asked to run, so a done check
// started under one that was not there when the run was opened may be passing for that reason.
// Only names and short hashes are kept: a value can hold a path or a secret.
// From lazyagentic rule 08.8 (runtime variables are a way in), turned from a sentence into a record.

import { sha256 } from '../util.mjs';

export const PRELOAD_VARS = Object.freeze([
  'NODE_OPTIONS', 'NODE_PATH', 'PYTHONSTARTUP', 'PYTHONPATH', 'PERL5OPT', 'PERL5LIB', 'RUBYOPT', 'RUBYLIB',
  'LD_PRELOAD', 'LD_LIBRARY_PATH', 'DYLD_INSERT_LIBRARIES', 'DYLD_LIBRARY_PATH', 'BASH_ENV', 'ENV', 'JAVA_TOOL_OPTIONS',
]);

// Written into a done command itself, these load code before the program the check runs, and
// envMoved never sees them: it compares the environment the CLI was started in. NODE_OPTIONS
// counts only with a flag that loads a module (`--experimental-vm-modules` is how Jest runs ESM).
// The search-path variables (PYTHONPATH, NODE_PATH…) are how many suites are run, and `ENV` is a
// common name for an app's own setting: those stay allowed.
const INLINE_LOADERS = new Set(['PYTHONSTARTUP', 'PERL5OPT', 'RUBYOPT', 'LD_PRELOAD', 'DYLD_INSERT_LIBRARIES', 'BASH_ENV', 'JAVA_TOOL_OPTIONS']);
const NODE_LOADS = /(?:^|\s)(?:-r\S*|--require|--import|--loader|--experimental-loader)(?:[=\s]|$)/;

// The first such variable among the words of one command (`NAME=value` anywhere: before the
// program, after `env`, after `set`), or null.
export function inlinePreload(argv) {
  for (const word of argv) {
    const [, name, value] = /^([A-Za-z_][A-Za-z0-9_]*)\+?=([\s\S]*)$/.exec(word) ?? [];
    if (INLINE_LOADERS.has(name) || (name === 'NODE_OPTIONS' && NODE_LOADS.test(value))) return name;
  }
  return null;
}

export function envPrint(env = process.env) {
  const out = {};
  for (const name of PRELOAD_VARS) {
    if (typeof env?.[name] === 'string' && env[name] !== '') out[name] = sha256(env[name]).slice(0, 12);
  }
  return out;
}

// Names set, changed or dropped since `opened` was taken. No record at open means an older run,
// which is not judged.
export function envMoved(opened, env = process.env) {
  if (!opened || typeof opened !== 'object') return [];
  const now = envPrint(env);
  return PRELOAD_VARS.filter((name) => (opened[name] ?? null) !== (now[name] ?? null)).sort();
}
