import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { loadavg } from 'node:os';

import { cards } from './cards.mjs';

export const partialCases = Object.values(cards).flatMap(c => c.ids);
export const stopFile = '/tmp/lazyel-stop-gpt';
export const limits = { load1: 60, swapUsedGiB: 18, attemptsPerCard: 9, campaignAttempts: 45, minutesPerSession: 25, retries: 0 };

// Measured before the session and again in the sole tool broker before each request.
function pressure() {
  if (lstatSync(stopFile, { throwIfNoEntry: false })) throw Error('Astra stop file present');
  const load1 = loadavg()[0];
  const raw = execFileSync('/usr/sbin/sysctl', ['-n', 'vm.swapusage'], { encoding: 'utf8', timeout: 5000 }).trim();
  const m = /\bused\s*=\s*(\d+(?:\.\d+)?)([KMGT])\b/.exec(raw);
  if (!m || !Number.isFinite(load1)) throw Error('host load/swap measurement unavailable');
  const swapUsedGiB = Number(m[1]) * ({ K: 2 ** -20, M: 2 ** -10, G: 1, T: 1024 })[m[2]];
  const observed = { at: new Date().toISOString(), load1, swapUsedGiB, raw };
  return observed;
}

export function dispatchGate() {
  let observed = pressure();
  while (observed.load1 > limits.load1 || observed.swapUsedGiB > limits.swapUsedGiB) {
    console.error('Waiting for host pressure:', JSON.stringify(observed));
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15000);
    observed = pressure();
  }
  return observed;
}
