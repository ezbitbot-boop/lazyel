import { mapLimit } from './src/limit.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let inFlight = 0;
let maxInFlight = 0;

const out = await mapLimit([30, 10, 20, 5], 2, async (ms, i) => {
  inFlight += 1;
  maxInFlight = Math.max(maxInFlight, inFlight);
  await sleep(ms);
  inFlight -= 1;
  return `#${i}:${ms}`;
});

console.log(out, 'max in flight:', maxInFlight);
// expected: [ '#0:30', '#1:10', '#2:20', '#3:5' ] max in flight: 2
