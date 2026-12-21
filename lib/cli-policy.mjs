// CLI input interpretation and command policy, independent of run and I/O.
import { UsageError } from './util.mjs';

const REPEATED = new Set(['kind', 'done', 'final-done', 'golden', 'owner-check', 'expect', 'did', 'unverified', 'decision', 'applied', 'target', 'check', 'require', 'step', 'source', 'assume', 'drop-assume', 'checked']);
const BOOLEAN = new Set(['json', 'svg', 'color', 'uncertain', 'help', 'force', 'plain-small', 'research', 'yes', 'undo', 'plan', 'history', 'list', 'release', 'push', 'new-models', 'finish', 'summary']);

export function parseArgs(argv) {
  const positional = [];
  const flags = Object.create(null);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') { positional.push(...argv.slice(i + 1)); break; }
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const name = eq < 0 ? arg.slice(2) : arg.slice(2, eq);
    if (BOOLEAN.has(name)) {
      if (eq >= 0 && !['true', 'false'].includes(arg.slice(eq + 1))) throw new UsageError(`--${name}: true 또는 false`);
      flags[name] = eq < 0 || arg.slice(eq + 1) === 'true';
    }
    else {
      const value = eq < 0 ? argv[i + 1] : arg.slice(eq + 1);
      if (value === undefined) throw new UsageError(`--${name}에 값이 없다`);
      if (eq < 0) i += 1;
      if (REPEATED.has(name)) (flags[name] ??= []).push(value);
      else flags[name] = value;
    }
  }
  return { positional, flags };
}

const MUTATING = new Set(['open', 'answer', 'brief', 'check', 'finish', 'step', 'stage', 'hold', 'verify', 'escalate', 'cancel', 'resolve', 'rollback', 'plan', 'owner-approve', 'update']);

export function cliPolicy(command, positionalCount, criteria) {
  const report = command === 'report';
  const mutating = MUTATING.has(command);
  return {
    auditCriteria: report && criteria !== undefined,
    forbiddenInCheck: mutating || (report && positionalCount === 0),
    keepSession: !mutating && !report,
  };
}
