import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {loadavg} from 'node:os';
import {setTimeout as pause} from 'node:timers/promises';

// This preregistered collection is authorized for the current quota window only.
const end = Date.parse('2026-12-12T13:00:00+09:00');
export function roundNumber(raw) {
  if (!['1','2','3'].includes(raw)) throw Error('expected round 1, 2 or 3');
  return Number(raw);
}
export async function capacity(stop) {
  for (;;) {
    if (existsSync(stop) || Date.now() >= end) throw Error('stop file or end of authorized quota window');
    const out = execFileSync('/usr/sbin/sysctl',['-n','vm.swapusage'],{encoding:'utf8'});
    const m = /\bused\s*=\s*(\d+(?:\.\d+)?)([MGT])\b/.exec(out);
    const load = loadavg()[0];
    if (!m || !Number.isFinite(load)) throw Error('cannot verify machine headroom');
    const swapGiB = Number(m[1]) * ({M:1/1024,G:1,T:1024}[m[2]]);
    if (swapGiB <= 18 && load <= 60) return {swapGiB,load};
    console.log('headroom pause', {swapGiB,load});
    await pause(60000);
  }
}
