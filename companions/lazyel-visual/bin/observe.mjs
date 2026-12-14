import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { runtime, launch } from '../lib/browser.mjs';
import { inputs, digest } from '../lib/input.mjs';

// Report observations, not a whole-product verdict. The consumer decides which outcomes it required.
const path = process.argv[2];
const bytes = readFileSync(path), { mode, cases } = JSON.parse(bytes);
if (!['map','reflow','pixels','chart'].includes(mode) || !Array.isArray(cases) || !cases.length || cases.length > 32 ||
    cases.some(c => !/^[A-Za-z0-9_-]{1,64}$/.test(c?.id ?? '')) || new Set(cases.map(c => c.id)).size !== cases.length) throw Error('Invalid observation plan');
const check = (await import(`../lib/${mode}.mjs`))[mode];
const files = Object.create(null), input = inputs(dirname(path), files), rows = [];
let pending;
const browser = () => pending ??= launch(runtime().chromium);
try {
  for (const row of cases) {
    const start = performance.now(); let observation;
    try { observation = await check({ browser, input }, row); }
    catch (error) { observation = { status: 'inconclusive', reason: String(error.message).split('\n')[0].slice(0,240) }; }
    rows.push({ id: row.id, ...observation, ms: Math.round(performance.now()-start) });
  }
} finally { if (pending) await pending.then(b => b.close(), () => {}); }
console.log(JSON.stringify({ version: 1, mode, planSha256: digest(bytes), files, rows }, null, 2));
if (rows.some(r => r.status === 'inconclusive')) process.exitCode = 2;
