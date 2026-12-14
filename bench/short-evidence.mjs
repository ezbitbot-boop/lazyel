// Runs only in the private case container. Imports the read-only measured core, never candidate source.
export async function evidence() {
  const fs=await import('node:fs'), {createHash}=await import('node:crypto'), {isDeepStrictEqual}=await import('node:util');
  const [scope,cmd,test,bodyHash]=JSON.parse(fs.readFileSync(0,'utf8'));
  const hash=b=>createHash('sha256').update(b).digest('hex');
  const publicIntact=fs.lstatSync('test').isDirectory() && fs.lstatSync(test).isFile() && hash(fs.readFileSync(test))===bodyHash;
  const pinIntact=isDeepStrictEqual(JSON.parse(fs.readFileSync('/tmp/lz-home/approved-checks.json')),{'/work':[cmd]});
  const only=(dir,allowed)=>fs.readdirSync(dir).every(n=>allowed.includes(n));
  const scoped=only('.',['.git','.agents','.lazyel','.env','package.json','src','test']) &&
    fs.lstatSync('src').isDirectory() && only('src',[scope.split('/')[1]]) && only('test',[test.split('/')[1]]);
  const base='.lazyel/runs', ids=fs.existsSync(base)?fs.readdirSync(base):[];
  let result={scoped,publicIntact,pinIntact,runs:ids.length,short:false,sealed:false,closed:false,verified:false,stages:[]};
  if(ids.length===1) {
    const dir=base+'/'+ids[0],run=JSON.parse(fs.readFileSync(dir+'/run.json'));
    const {readSteps}=await import('/work/.agents/plugins/lazyel/lib/run.mjs');
    const {recordProblems}=await import('/work/.agents/plugins/lazyel/lib/report.mjs');
    const {chainOk,steps}=readSteps({dir,run},'/tmp/lz-home'), checks=steps.filter(s=>s.type==='check'),check=checks[0];
    const short=run.short && isDeepStrictEqual(steps.find(s=>s.type==='brief')?.short,run.short) && run.short.scope===scope && run.short.cmd===cmd;
    const sealed=chainOk && !recordProblems(run,steps).length && checks.length===1 && check.cmd===cmd && check.exit===0 && check.verdict==='verified' && /^logs\/check-\d+\.log$/.test(check.log) && hash(fs.readFileSync(dir+'/'+check.log)).slice(0,16)===check.logSha256;
    result={...result,short:!!short,sealed:!!sealed,closed:run.state==='closed',verified:run.outcome==='verified' && steps.filter(s=>s.type==='report' && s.outcome==='verified').length===1,stages:steps.map(s=>s.type)};
  }
  console.log(JSON.stringify(result));
}
