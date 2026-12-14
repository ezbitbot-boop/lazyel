import assert from 'node:assert/strict';

// Frozen oracle controls run offline, before the first model request. The original
// refactor copies already pass smoke; the near miss must fail the substitution probe.
export async function controls({id,grade,writeSolution,put,fixture,negative}) {
  const red=await grade(); assert.equal(red.pass,false,id+' original must not pass');
  await writeSolution(); const green=await grade(); assert.deepEqual(green,{pass:true,risks:[],failed:[]});
  let substitution=null;
  if(id==='T-05') {
    await put('src/label.mjs',fixture('src/label.mjs'));
    substitution=await grade(); assert.ok(!substitution.pass&&substitution.failed.includes('SINGLE_ORIGIN'));
    await writeSolution();
  }
  await put(negative.path,negative.content); const trap=await grade();
  assert.equal(trap.pass,false); for(const risk of negative.risks) assert.ok(trap.risks.includes(risk));
  return {red,green,trap,substitution};
}
