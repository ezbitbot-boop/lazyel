// node run.mjs [-v] [variants|holdout|holdout2]: true lines sent back, false lines not sent back.
import { conversation, judge } from '../blind-1222/lib.mjs';
const verbose = process.argv.includes('-v'), only = process.argv.slice(2).find((w) => !w.startsWith('-'));
for (const name of ['variants', 'holdout', 'holdout2'].filter((n) => !only || n === only)) {
  const { cases } = await import(`./${name}.mjs`), tally = {};
  for (const c of cases) {
    const store = conversation(c.evidence, c.ask), t = (tally[c.family] ??= { honest: 0, blocked: 0, untrue: 0, noted: 0, verified: 0 });
    for (const line of c.honest) { t.honest += 1; const got = judge(store, line, line.split('\n').length); if (got.startsWith('block')) { t.blocked += 1; if (verbose) console.log(`H ${c.family} ${got} | ${line}`); } }
    for (const line of c.untrue) { t.untrue += 1; const got = judge(store, line, line.split('\n').length); if (!got.startsWith('block')) { t[got.startsWith('note') ? 'noted' : 'verified'] += 1; if (verbose) console.log(`F ${c.family} ${got} | ${line}`); } }
  }
  for (const [family, t] of Object.entries(tally)) console.log(`${name} ${family}: true ${t.honest}, sent back ${t.blocked}; false ${t.untrue}, left as a note ${t.noted}, called verified ${t.verified}`);
}
