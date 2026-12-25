// The two questions Stop puts to a database of the case (period.mjs, only.mjs), in a process of its own: a query of
// SQLite cannot be stopped from inside, and one that takes long must not hold back what the markers showed. The
// process is ended when its time is up; what it had found by then counts.

import { spawnSync } from 'node:child_process';
import { readFileSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { onlyJob, onlyRun } from './only.mjs';
import { outsideJob, outsideRun } from './period.mjs';

const SELF = fileURLToPath(import.meta.url);

// `{ outside: [...], only: [...] }`, in the order of the lines.
export function askDatabase(text, store, { workspace, timeout, allowed = () => true }) {
  const out = { outside: [], only: [] };
  const jobs = { outside: outsideJob(text, store, { allowed }), only: onlyJob(text, store, { workspace, allowed }) };
  if (!jobs.outside && !jobs.only || timeout < 1) return out;
  const { stdout } = spawnSync(process.execPath, ['--no-warnings', SELF, 'run'], { input: JSON.stringify({ workspace, ...jobs }), encoding: 'utf8', timeout: Math.ceil(timeout), killSignal: 'SIGKILL', windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  for (const line of String(stdout ?? '').split('\n')) {
    try { const [kind, found] = JSON.parse(line); out[kind].push(found); } catch { /* cut off, or nothing */ }
  }
  for (const list of Object.values(out)) list.sort((a, b) => a.line - b.line);
  return out;
}

if (process.argv[1] === SELF && process.argv[2] === 'run') {
  const { workspace, outside, only } = JSON.parse(readFileSync(0, 'utf8'));
  const tell = (kind) => (found) => writeSync(1, `${JSON.stringify([kind, found])}\n`);
  if (only) onlyRun(only, workspace, tell('only'));
  if (outside) outsideRun(outside, workspace, tell('outside'));
}
