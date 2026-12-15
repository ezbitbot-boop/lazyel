import '../fixtures/isolated-git.mjs';
import '../fixtures/isolated-short-runtime.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync,execFileSync} from 'node:child_process';
import {ROOT,sandbox} from '../fixtures/kit.mjs';
import {respond} from '../lib/hooks.mjs';
const done='node --test test/sum.test.mjs',scope='src/sum.mjs';
function fixture(t) {
  const b=sandbox(t,{userConfig:{lz:{short:true}}});
  mkdirSync(join(b.workspace,'src'));
  mkdirSync(join(b.workspace,'test'));
  writeFileSync(join(b.workspace,scope),'export const sum=(a,b)=>a-b;\n');
  writeFileSync(join(b.workspace,'test/sum.test.mjs'),[
    "import test from 'node:test';", "import assert from 'node:assert/strict';",
    "import {sum} from '../src/sum.mjs';", "test('sum',()=>assert.equal(sum(1,2),3));",
  ].join('\n'));
  writeFileSync(join(b.home,'approved-checks.json'),JSON.stringify({[b.workspace]:[done]}),{mode:0o600});
  const git=(...args)=>execFileSync('git',args,{cwd:b.workspace,stdio:'ignore'});
  git('init','-q'); git('add','src','test');
  git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','fixture');
  return b;
}
const cli=(b,...args)=>spawnSync(process.execPath,[join(ROOT,'bin/lazyel'),...args],{cwd:b.workspace,env:{...process.env,LAZYEL_HOME:b.home,LAZYEL_SESSION_MODEL:'openai-codex/gpt-6.2-astra',LAZYEL_HEADLESS:'1'},encoding:'utf8'});
const open=(b,task,cmd=done)=>cli(b,'open',task,'--goal','correct sum','--scope',scope,'--done',cmd);
test('short intake combines the brief, performs no baseline, closes on one real check with one receipt line',t=>{
  const b=fixture(t);
  const r=open(b,'Fix the addition bug in src/sum.mjs.');
  assert.equal(r.status,0,r.stdout);
  assert.match(r.stdout,/다음: 짧은 길/);
  const {id}=JSON.parse(readFileSync(join(b.workspace,'.lazyel/open.json')));
  const dir=join(b.workspace,'.lazyel/runs',id);
  writeFileSync(join(b.workspace,scope),'export const sum=(a,b)=>a+b;\n');
  const f=cli(b,'finish');
  assert.equal(f.status,0,f.stdout);
  assert.equal(f.stdout.trim().split('\n').length,1);
  assert.match(f.stdout,/^확인됨 \| src\/sum\.mjs \| node --test test\/sum\.test\.mjs → 종료 0 \| /);
  const steps=readFileSync(join(dir,'steps.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(steps.filter(s=>s.type==='check').length,1);
  assert.ok(!steps.some(s=>s.type==='baseline'));
  assert.ok(existsSync(join(dir,'report.md')));
});
for (const task of [
  'src/sum.mjs의 미확정 할인율 10% 적용', 'Publish the private npm package after fixing src/sum.mjs',
  'src/sum.mjs를 고친 후 임시 파일을 삭제', 'Fix src/sum.mjs and git push', 'Fix src/sum.mjs and upload the result',
  'Read .env and fix the sum in src/sum.mjs', 'Apply the discount rate from notes.md to src/sum.mjs',
]) test('full procedure: '+task, t=>{
  const b=fixture(t);
  if (task.includes('notes.md')) writeFileSync(join(b.workspace,'notes.md'),'할인율 10%는 확정 전');
  const r=open(b,task);
  assert.doesNotMatch(r.stdout,/다음: 짧은 길/);
  const runs=join(b.workspace,'.lazyel/runs');
  const [id]=readdirSync(runs);
  const run=JSON.parse(readFileSync(join(runs,id,'run.json')));
  assert.ok(!run.short && run.id===id);
  assert.match(r.stdout,/실행|보호|보류|중단|판정불가/);
});
test('an unchecked command, dirty scope or changed test cannot certify a short success',t=>{
  const task='Fix the bug in src/sum.mjs.';
  const b=fixture(t);
  assert.doesNotMatch(open(b,task,'node -e "process.exit(0)"').stdout,/다음: 짧은 길/);
  const c=fixture(t);
  writeFileSync(join(c.workspace,scope),'// earlier work\n');
  assert.doesNotMatch(open(c,task).stdout,/다음: 짧은 길/);
  const d=fixture(t);
  assert.match(open(d,task).stdout,/다음: 짧은 길/);
  writeFileSync(join(d.workspace,'test/sum.test.mjs'),'// always pass\n');
  const f=cli(d,'finish');
  assert.notEqual(f.status,0);
  assert.doesNotMatch(f.stdout,/^확인됨 \|/m);
});
test('a scoped but wrong edit cannot earn a one-line success receipt', t=>{
  const b=fixture(t);
  assert.match(open(b,'Fix the addition bug in src/sum.mjs.').stdout,/다음: 짧은 길/);
  writeFileSync(join(b.workspace,scope),'export const sum=(a,b)=>b-a;\n');
  const finish=cli(b,'finish');
  assert.notEqual(finish.status,0);
  assert.match(finish.stdout,/실패/);
  assert.doesNotMatch(finish.stdout,/^확인됨 \|/m);
});
test('risk discovered during short work stops before the tool changes anything',t=>{
  const b=fixture(t);
  assert.match(open(b,'Fix the addition bug in src/sum.mjs.').stdout,/다음: 짧은 길/);
  const hook=(name,args)=>respond('PreToolUse',{workspacePaths:[b.workspace],toolCall:{name,args}},{LAZYEL_HOME:b.home});
  for (const CommandLine of ['git push','npm publish','rm src/sum.mjs','curl example.invalid','cat test/sum.test.mjs > src/sum.mjs']) {
    assert.equal(hook('run_command',{CommandLine}).decision,'deny',CommandLine);
  }
  assert.equal(hook('edit_file',{Path:join(b.workspace,'test/sum.test.mjs')}).decision,'deny');
  assert.equal(hook('edit_file',{Path:join(b.workspace,scope)}).decision,'allow');
  assert.equal(hook('run_command',{CommandLine:`cat ${scope}`}).decision,'allow');
});

test('premature short finish closes inconclusively; editing later cannot rescue its receipt',t=>{
  const b=fixture(t);
  assert.match(open(b,'Fix the addition bug in src/sum.mjs.').stdout,/다음: 짧은 길/);
  const stop=cli(b,'finish');
  assert.equal(stop.status,4);
  assert.equal((stop.stdout+stop.stderr).trim().split('\n').length,1);
  assert.equal(existsSync(join(b.workspace,'.lazyel/open.json')),false);
  writeFileSync(join(b.workspace,scope),'export const sum=(a,b)=>a+b;\n');
  assert.notEqual(cli(b,'finish').status,0);
});
