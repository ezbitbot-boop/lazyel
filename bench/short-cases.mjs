// Public operator tests derived from the task descriptions, not the grading programs.
export const easyCases = [
  ['E-01','ASC','paginate','paginate',"assert.deepEqual(paginate(['red','blue','green'], 1, 1), ['red']);"],
  ['E-02','SCA','clamp','isWithinRange','assert.equal(isWithinRange(-8, -8, -2), true);'],
  ['E-03','CAS','average','average','assert.equal(average([]), 0);'],
  ['E-04','CSA','retryDelay','retryDelay','assert.equal(retryDelay(4), 2000);'],
].map(([caseId,order,name,symbol,example])=>{
  const scope=`src/${name}.mjs`, test=`test/${name}.test.mjs`;
  return {caseId,order,scope,test,done:`node --test ${test}`,body:`import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { ${symbol} } from '../${scope}';\ntest('public task example', () => { ${example} });\n`};
});
