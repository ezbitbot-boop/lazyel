// Overlay the two public prompts in a fresh moonshot research/corpus; reuse the upstream graders in place.
// node bench/research-explicit/stage.mjs <original moonshot/research> <new corpus directory>
import { cpSync, mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [, , original, dest] = process.argv;
if (!original || !dest) throw new Error('expected original research directory and new corpus directory');
const source = realpathSync(join(original, 'corpus'));
const here = dirname(fileURLToPath(import.meta.url));
mkdirSync(resolve(dest)); // Never overwrite either original cases or earlier trials.
for (const base of ['R4-swarm-vs-single', 'R5-ai-shorts-sustainability']) {
  const id = base.replace('-', 'b-');
  const out = join(dest, id);
  cpSync(join(here, id), out, { recursive: true });
  cpSync(join(source, base, 'fixtures'), join(out, 'fixtures'), { recursive: true });
  symlinkSync(join(source, base, 'expected'), join(out, 'expected'), 'dir');
}
