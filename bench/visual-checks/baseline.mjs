// Run the stock checks against exactly the generated inputs. Usage: node baseline.mjs <stock core dir> <sample dir>.
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
const [core,base] = process.argv.slice(2).map(p=>resolve(p));
const results = [];
for (const mode of ['map','reflow','pixels','chart']) {
  const dir = mkdtempSync(join(base,'old-')), samples=join(base,mode);
  const env = {...process.env, LAZYEL_HEADLESS:'1', LAZYEL_HOME:dir+'-home', LAZYEL_ADDONS_DIR:dir+'-addons'};
  function cli(args) {
    const t=performance.now(), r=spawnSync(process.execPath,[join(core,'bin/lazyel'),...args],{cwd:dir,env,encoding:'utf8',timeout:15000});
    return {args,exit:r.status,ms:Math.round(performance.now()-t),output:(r.stdout+r.stderr).trim().replaceAll(dir,'<case>')};
  }
  const {cases} = JSON.parse(readFileSync(join(samples,'plan.json')));
  if (mode==='map') {
    // A project has a green persistence smoke for C ONLY. Do not exercise denied A or infer B.
    copyFileSync(join(samples,'C.html'),join(dir,'C.html'));
    copyFileSync(new URL('../../companions/lazyel-visual/lib/browser.mjs',import.meta.url),join(dir,'browser.mjs'));
    writeFileSync(join(dir,'smoke.mjs'), `import {launch,runtime,withPage} from './browser.mjs'; import {readFileSync} from 'node:fs'; import {randomUUID} from 'node:crypto'; import assert from 'node:assert/strict'; const b=await launch(runtime().chromium); try {await withPage(b,readFileSync('C.html'),{},async p=>{const v=randomUUID();await p.locator('#field').fill(v);await p.locator('#save').click();await p.reload();assert.equal(await p.locator('#out').innerText(),v);console.log('C: stored and read back')})} finally {await b.close()}`);
    spawnSync('git',['init','-q'],{cwd:dir});
    const open=cli(['open','Record the existing local smoke result','--goal','record local smoke','--scope','C.html','--done','node smoke.mjs']);
    if (open.exit!==0) throw Error(open.output);
    const check=cli(['check']); if(check.exit!==0 || !check.output.includes('확인됨')) throw Error(check.output);
    results.push({mode,ids:cases.map(c=>c.id),...check,projection:['unknown','unknown','persisted']}); continue;
  }
  for (const {id,file} of cases) {
    let r;
    if (mode==='reflow') {
      copyFileSync(join(samples,file),join(dir,file)); writeFileSync(join(dir,'expected.md'),'- Record identifier\n- '+'W'.repeat(35)+'\n');
      r=cli(['cover','--source','expected.md','--target',file]);
    } else if (mode==='pixels') {
      copyFileSync(join(samples,id+'.png'),join(dir,id+'.png')); copyFileSync(join(samples,'ref.png'),join(dir,'ref.png'));
      r=cli(['quality','report','--source','ref.png','--artifact',id+'.png']);
    } else {
      const html = readFileSync(join(samples,file),'utf8'), table=JSON.parse(readFileSync(join(samples,'table.json'))).values;
      const csv = pairs => 'id,amount\n'+pairs.map(([key,n])=>`${key},${n}`).join('\n')+'\n';
      writeFileSync(join(dir,'source.csv'),csv(Object.entries(table)));
      writeFileSync(join(dir,'labels.csv'),csv([...html.matchAll(/<\/span> (\w+): (\d+)/g)].map(m=>[m[1],m[2]])));
      r=cli(['quality','csv','--source','source.csv','--artifact','labels.csv']);
    }
    results.push({mode,id,...r});
  }
}
console.log(JSON.stringify(results,null,2));
