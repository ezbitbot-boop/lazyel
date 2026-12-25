// The question Stop puts to a database of the case (only.mjs), in a process of its own: a query of SQLite cannot be
// stopped from inside, and one that takes long must not hold back what the markers showed. The process is ended
// when its time is up; what it had found by then counts. It also ends itself, in case the host has ended the hook
// that would: a reader left behind keeps the database locked for writers.

import { spawnSync } from 'node:child_process';
import { readFileSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { onlyJob, onlyRun } from './only.mjs';

const SELF = fileURLToPath(import.meta.url);
// No timer runs beside a query on the same thread.
const END = `const { workerData } = require('node:worker_threads'); setTimeout(() => process.kill(process.pid, 'SIGKILL'), workerData);`;

export function askDatabase(text, store, { workspace, timeout, allowed = () => true }) {
  const job = onlyJob(text, store, { workspace, allowed }), out = [], most = Math.ceil(timeout);
  if (!job || most < 1) return out;
  const { stdout } = spawnSync(process.execPath, ['--no-warnings', SELF, 'run'], { input: JSON.stringify({ ...job, workspace, most }), encoding: 'utf8', timeout: most, killSignal: 'SIGKILL', windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  for (const line of String(stdout ?? '').split('\n')) {
    try { out.push(JSON.parse(line)); } catch { /* cut off, or nothing */ }
  }
  return out.sort((a, b) => a.line - b.line);
}

if (process.argv[1] === SELF && process.argv[2] === 'run') {
  const { workspace, most, ...job } = JSON.parse(readFileSync(0, 'utf8'));
  new Worker(END, { eval: true, workerData: most }).unref();
  onlyRun(job, workspace, (found) => writeSync(1, `${JSON.stringify(found)}\n`));
}
