// node run.mjs [-v]: the true lines that are sent back and the false lines called verified.
import { cases as honest, steps } from './honest-cases.mjs';
import { cases as untrue } from './false-cases.mjs';
import { conversation, judge } from './lib.mjs';

const verbose = process.argv.includes('-v'), only = process.argv.slice(2).find((word) => !word.startsWith('-'));
const plain = (line) => line.replace(/\[(?:fact|verdict|fact-table)[^\]]*\]/g, '[..]');
const count = { honest: 0, blocked: 0, untrue: 0, verified: 0, noted: 0, controls: 0 };
for (const c of honest) {
  if (c.expect !== 'pass' || only && !c.group.includes(only)) continue;
  count.honest += 1;
  const got = judge(conversation(steps[c.evidence], c.ask), [...(c.pre ?? []), c.line].join('\n'));
  if (!got.some((v) => v.startsWith('block'))) continue;
  count.blocked += 1;
  if (verbose) console.log(`H [${c.group}] ${got.filter((v) => v.startsWith('block'))} | ${c.line ? c.line : c.pre.join(' // ')}`);
}
for (const c of untrue) {
  if (only && !c.cls.includes(only)) continue;
  const got = judge(conversation(c.evidence), c.line, c.at ?? c.line.split('\n').length);
  if (c.expect === 'pass') { if (got.startsWith('block')) { count.controls += 1; if (verbose) console.log(`C ${got} | ${c.line}`); } continue; }
  count.untrue += 1;
  if (got.startsWith('note')) count.noted += 1;
  if (got !== 'verified' && got !== 'none') continue;
  count.verified += 1;
  if (verbose) console.log(`F [${c.cls}] ${got} | ${c.line}`);
}
console.log(`true lines ${count.honest}, sent back ${count.blocked}; false lines ${count.untrue}, called verified or passed over ${count.verified}, noted ${count.noted}; controls sent back ${count.controls}`);
