// Generate fresh, neutral case inputs; never replace a previous benchmark workspace.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { map, reflow, pixels, chart } from './samples.mjs';
const root=resolve(process.argv[2] || '.lazyel/visual');
mkdirSync(root,{recursive:true});
for (const generate of [map,reflow,pixels,chart]) {
  const dir=join(root,generate.name); mkdirSync(dir);
  writeFileSync(join(dir,'plan.json'),JSON.stringify(await generate(dir),null,2));
}
