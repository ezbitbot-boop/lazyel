// CLI input interpretation and command policy, independent of run and I/O.
import { UsageError } from './util.mjs';

const REPEATED = new Set(['kind', 'done', 'final-done', 'golden', 'owner-check', 'expect', 'did', 'unverified', 'decision', 'applied', 'target', 'check', 'require', 'step', 'source', 'assume', 'drop-assume', 'checked']);
const BOOLEAN = new Set(['renew', 'json', 'svg', 'color', 'uncertain', 'help', 'force', 'plain-small', 'research', 'yes', 'undo', 'plan', 'history', 'list', 'release', 'push', 'new-models', 'finish', 'summary']);
const SINGLE = new Set(['workspace', 'risk', 'files', 'needs', 'model', 'task-file', 'session',
  'goal', 'scope', 'limit', 'escape', 'no-check', 'skip-playbook', 'priority', 'empty', 'invariant', 'skeleton-a', 'skeleton-b', 'choose', 'why',
  'artifact', 'id', 'amount', 'bind', 'criteria', 'used', 'timeout', 'receipt', 'depends-on', 'file', 'issues', 'audit-id', 'seen',
  'by', 'verdict', 'evidence', 'reason', 'assumption', 'observation', 'cite', 'run', 'to', 'save', 'pin', 'test', 'find', 'replace', 'expect-fail',
  'snapshot', 'before', 'line', 'show', 'ledger', 'repairs', 'from', 'feature', 'addon', 'event', 'base', 'grep', 'context', 'tail', 'max-bytes',
  'tag', 'since', 'conversation', 'spec', 'task', 'retries', 'seconds', 'out', 'candidates', 'tiers', 'data', 'level', 'pack', 'repo']);
const known = (name) => BOOLEAN.has(name) || REPEATED.has(name) || SINGLE.has(name);

export function parseArgs(argv) {
  const positional = [];
  const flags = Object.create(null);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') { positional.push(...argv.slice(i + 1)); break; }
    const eq = arg.indexOf('=');
    const name = eq < 0 ? arg.slice(2) : arg.slice(2, eq);
    // Quoted words that merely begin with an option ("--force 옵션을 고쳐 줘") are text.
    if (!arg.startsWith('--') || /\s/.test(name)) {
      positional.push(arg);
      continue;
    }
    // A misspelled option would drop what it asked for (`--owner-chek`, `--riks high`) and still exit 0.
    if (!known(name)) throw new UsageError(`모르는 옵션: --${name}. lazyel help`);
    if (BOOLEAN.has(name)) {
      if (eq >= 0 && !['true', 'false'].includes(arg.slice(eq + 1))) throw new UsageError(`--${name}: true 또는 false`);
      flags[name] = eq < 0 || arg.slice(eq + 1) === 'true';
    }
    else {
      const value = eq < 0 ? argv[i + 1] : arg.slice(eq + 1);
      // An option in the value's place means the value was left out: `--receipt --uncertain`.
      if (value === undefined || (eq < 0 && value.startsWith('--') && known(value.slice(2).split('=')[0]))) {
        throw new UsageError(`--${name}에 값이 없다${value === undefined ? '' : `. 값이 "${value}"이면 --${name}=${value}로 쓴다`}`);
      }
      if (eq < 0) i += 1;
      if (REPEATED.has(name)) (flags[name] ??= []).push(value);
      // Only the last one would count: a second `--limit` erases the first constraint without a word.
      else if (name in flags) throw new UsageError(`--${name}은 한 번만 쓴다. 두 내용이면 한 값에 함께 적는다`);
      else flags[name] = value;
    }
  }
  return { positional, flags };
}

const MUTATING = new Set(['open', 'answer', 'brief', 'check', 'finish', 'step', 'stage', 'hold', 'verify', 'escalate', 'cancel', 'resolve', 'rollback', 'undo', 'plan', 'owner-approve', 'update', 'note']);

export function cliPolicy(command, positionalCount, criteria) {
  const report = command === 'report';
  const mutating = MUTATING.has(command);
  return {
    auditCriteria: report && criteria !== undefined,
    forbiddenInCheck: mutating || (report && positionalCount === 0),
    keepSession: !mutating && !report,
  };
}
