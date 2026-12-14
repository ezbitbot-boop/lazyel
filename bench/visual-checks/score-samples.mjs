import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
const root=resolve(process.argv[2] || '.lazyel/visual');
const read=path=>JSON.parse(readFileSync(path));
const oracle=read(new URL('./oracle.json',import.meta.url)), old=read(join(root,'old.json')), observations={};
for (const [mode,expected] of Object.entries(oracle)) {
  const obs=read(join(root,mode,'observed.json'));
  assert.deepEqual(Object.fromEntries(obs.rows.map(r=>[r.id,r.status])),expected);
  observations[mode]=obs;
}
console.log(JSON.stringify({base:'eba8638',old,observations},null,2));
