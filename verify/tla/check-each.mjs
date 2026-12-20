// Model-checks every rule of every model in this folder, one rule per run: TLC reports only the
// first rule a state breaks, so checking them together would hide the others.
// A rule named `witness*` is expected to be violated (its trace shows that a state is reachable);
// every other rule must hold. Exits 1 when any rule does not come out as expected.
// Usage: node verify/tla/check-each.mjs [model-x.ts ...]
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, 'node_modules', 'tla', 'dist', 'cli.js');
const OUT = join(HERE, '.out');
const RUN_MS = 600_000;
// A rule is an exported zero-argument arrow with an expression body; an action has a `{` body.
const RULE = /^export const (\w+) = \(\) => (?!\{)/gm;

const models = process.argv.length > 2
  ? process.argv.slice(2).map((file) => resolve(file))
  : readdirSync(HERE).filter((file) => /^model-.*\.ts$/.test(file)).sort().map((file) => join(HERE, file));
mkdirSync(OUT, { recursive: true });

let failed = 0;
for (const model of models) {
  const source = readFileSync(model, 'utf8');
  const name = basename(model, '.ts');
  console.log(name);
  for (const [, rule] of source.matchAll(RULE)) {
    // Only this rule stays exported; the others become helpers that the checker does not evaluate.
    const variant = join(OUT, `${name}--${rule}.ts`);
    writeFileSync(variant, source.replace(RULE, (line, id) => (id === rule ? line : line.replace('export const', 'const'))));
    const started = Date.now();
    let text;
    let status = 0;
    try {
      text = execFileSync(process.execPath, [CLI, variant, '-noGenerateSpecTE'], { cwd: HERE, encoding: 'utf8', timeout: RUN_MS, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      text = `${error.stdout ?? ''}${error.stderr ?? ''}`;
      status = error.status ?? 'killed';
    }
    writeFileSync(join(OUT, `${name}--${rule}.txt`), text);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const states = text.match(/([\d,]+) distinct states found/g)?.at(-1)?.split(' ')[0] ?? '?';
    const skipped = text.match(/^tla-ts (?:calls no|checks \d+ of|can't).*$/m)?.[0];
    const violated = status !== 0 && /is violated/.test(text);
    const passed = status === 0 && /No error has been found/.test(text) && !skipped;
    const expected = rule.startsWith('witness') ? violated : passed;
    const said = passed ? 'holds' : violated ? `violated (${(text.match(/^State \d+:/gm) ?? []).length} states in the trace)` : `error ${status}${skipped ? `: ${skipped}` : ''}`;
    if (!expected) failed += 1;
    console.log(`  ${expected ? 'ok  ' : 'FAIL'} ${rule.padEnd(26)} ${said.padEnd(34)} ${states.padStart(7)} states  ${seconds}s`);
  }
}
console.log(failed ? `${failed} rule(s) not as expected; output in ${OUT}` : 'every rule as expected');
process.exit(failed ? 1 : 0);
