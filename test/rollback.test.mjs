import '../fixtures/isolated-git.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {sandbox, ROOT, NEON, mark} from '../fixtures/kit.mjs';
import {main} from '../lib/cli.mjs';
import {handle} from '../lib/hooks.mjs';
import {context} from '../fixtures/kit.mjs';
import {openRun,writeBrief,checkRun,readSteps,rollbackRun,findOpen} from '../lib/run.mjs';
import {applyRollback, captureCheckpoint, planRollback} from '../lib/rollback.mjs';

for (const change of ['normalized line endings', 'staged line endings', 'clean index', 'staged addition deleted from disk']) {
  test(`rollback refuses an incomplete backup or restores the exact state: ${change}`, t => {
    const box = sandbox(t), {workspace} = box;
    const git = (...args) => execFileSync('git', ['-c','user.name=Fixture','-c','user.email=test@example.org',...args], {cwd:workspace,encoding:'utf8'}).trimEnd();
    const file = join(workspace, 'file'), added = join(workspace, 'added');
    git('init','-q');
    git('config','core.autocrlf','input');
    writeFileSync(file, 'base\n');
    git('add','file');
    git('commit','-qm','base');
    if (change === 'clean index') {
      writeFileSync(file, 'opening\n');
      const ctx = context(box,{model:NEON,realTree:true});
      const {run} = openRun(ctx,{task:'edit file'});
      writeFileSync(file, 'base\r\n');
      git('add','file');
      assert.match(rollbackRun(ctx,run.id,{}), /"file"/);
      ctx.session.rollbackApproval = {workspace,command:`rollback ${run.id} --yes`};
      assert.throws(() => rollbackRun(ctx,run.id,{yes:true}), /백업 실패/);
      assert.equal(readFileSync(file,'utf8'), 'base\r\n');
      return;
    }
    const run = {id:'trial', openHead:git('rev-parse','HEAD')};
    const start = captureCheckpoint(workspace, run.id, run.openHead, []);
    assert.ok(start);
    if (change.endsWith('line endings')) {
      writeFileSync(file, 'first\r\nsecond\r\n');
      if (change === 'staged line endings') git('add','file');
    } else {
      writeFileSync(added, 'staged');
      git('add','added');
      unlinkSync(added);
    }
    const before = readFileSync(file), index = git('ls-files','--stage');
    const backup = captureCheckpoint(workspace, run.id, run.openHead, []);
    if (backup) {
      applyRollback(workspace, planRollback(workspace, run, start, []));
      applyRollback(workspace, planRollback(workspace, run, backup, []));
    }
    assert.equal(git('ls-files','--stage'), index);
    assert.equal(existsSync(added), false);
    assert.deepEqual(readFileSync(file), before);
  });
}

test('rollback previews, requires human consent, restores index and worktree independently and can undo itself', async t => {
  const box = sandbox(t), cwd = box.workspace, env = {LAZYEL_HOME:box.home,LAZYEL_ADDONS_DIR:box.dir};
  const git = (...args) => execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.org',...args],{cwd,encoding:'utf8'}).trim();
  const put = (name,text) => writeFileSync(join(cwd,name),text);
  const get = name => readFileSync(join(cwd,name),'utf8');
  const cli = async (...args) => { let out=''; const code=await main(args,{cwd,env,stdout:{write:s=>{out+=s;}}}); return {code,out}; };
  git('init','-q'); put('file','base'); git('add','file'); git('commit','-qm','base');
  put('file','index-before'); git('add','file'); put('file','work-before');
  mark(box,'open',NEON);
  const opened=await cli('open','file을 고쳐 줘');
  const id=/^실행 (\S+) 열림/m.exec(opened.out)[1];
  assert.match(JSON.parse(get(`.lazyel/runs/${id}/run.json`)).rollback?.hash ?? '', /^[0-9a-f]{40,64}$/);
  assert.equal(git('show',':file'),'index-before'); assert.equal(get('file'),'work-before');
  put('file','index-after'); git('add','file'); put('file','work-after'); put('private.tmp','leave me');
  const hook=(tail, human)=>handle('PreToolUse',{cwd,workspacePaths:[cwd],conversationId:'c-1',lastUserInput:human,
    toolCall:{name:'run_command',args:{CommandLine:`node "${ROOT}/bin/lazyel" rollback ${tail}`}}},env);
  for (const undo of [false,true]) {
    const flags=undo?['--undo']:[];
    const preview=await cli('rollback',id,...flags); assert.equal(preview.code,0,preview.out);
    assert.match(preview.out,/file/); assert.match(preview.out,/private\.tmp/);
    const tail=[id,...flags,'--yes'].join(' ');
    assert.equal(hook(tail,'continue').decision,'deny');
    assert.notEqual((await cli('rollback',id,...flags,'--yes')).code,0);
    assert.equal(get('file'), undo?'work-before':'work-after');
    assert.equal(hook(tail,`/lz rollback ${tail}`).decision,'force_ask');
    const restored=await cli('rollback',id,...flags,'--yes'); assert.equal(restored.code,0,restored.out);
    assert.equal(get('private.tmp'),'leave me'); assert.equal(get('file'),undo?'work-after':'work-before');
    assert.equal(git('show',':file'),undo?'index-after':'index-before');
  }
  git('rm','--cached','-f','file');
  put('file','untracked occupant');
  const collision = await cli('rollback', id);
  assert.match(collision.out,/충돌: "file"/);
  hook(`${id} --yes`,`/lz rollback ${id} --yes`);
  assert.notEqual((await cli('rollback',id,'--yes')).code,0);
  assert.equal(get('file'),'untracked occupant');
});

test('hard checks preserve the passing tracked state, not a failed or arbitrary step; restoration requires the exact stage approval',t=>{
  const b=sandbox(t),cwd=b.workspace,c=context(b,{realTree:true,model:NEON});c.env={...c.env,LAZYEL_HEADLESS:'1'};
  const git=(...a)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.org',...a],{cwd});
  const put=v=>writeFileSync(join(cwd,'value'),v);
  git('init','-q');put('opening');git('add','value');git('commit','-qm','base');
  const f=openRun(c,{task:'Implement a parser.',flags:{kinds:['implement'],risk:'high'}});
  writeBrief(c,{goal:'parse',scope:'value',done:[{cmd:'node verify.mjs',expect:0}]});
  put('green');const green=checkRun(c).results[0].id;put('later');
  c.exec=()=>({exit:1,ms:1,output:'red'});const red=checkRun(c).results[0].id;
  const points=readSteps(findOpen(c),c.home).steps.filter(s=>s.type==='checkpoint');
  assert.deepEqual(points.map(p=>p.check),[green]);assert.match(points[0].point.hash,/^[a-f0-9]{40,64}$/);
  assert.throws(()=>rollbackRun(c,f.run.id,{to:red}),/단계/);
  assert.throws(()=>rollbackRun(c,f.run.id,{undo:true,to:green}),/함께/);
  assert.match(rollbackRun(c,f.run.id,{to:green}),new RegExp('--to '+green+' --yes'));
  const tail=`rollback ${f.run.id} --to ${green} --yes`,env={LAZYEL_HOME:b.home};
  const hook=human=>handle('PreToolUse',{cwd,workspacePaths:[cwd],conversationId:'c-1',lastUserInput:human,toolCall:{name:'run_command',args:{CommandLine:`node \"${ROOT}/bin/lazyel\" ${tail}`}}},env);
  assert.equal(hook(`/lz rollback ${f.run.id} --yes`).decision,'deny');
  assert.throws(()=>rollbackRun(c,f.run.id,{to:green,yes:true}),/사람/);
  assert.equal(hook('/lz '+tail).decision,'force_ask');
  c.session.rollbackApproval={workspace:c.workspace,command:tail};
  rollbackRun(c,f.run.id,{to:green,yes:true});assert.equal(readFileSync(join(cwd,'value'),'utf8'),'green');
  assert.match(rollbackRun(c,f.run.id,{undo:true}),/value/);
});

test('a file whose stored name is decomposed can be backed up and restored',t=>{
  const box=sandbox(t),cwd=box.workspace,file=join(cwd,'문서.txt'.normalize('NFD'));
  const git=(...a)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.org',...a],{cwd,encoding:'utf8'});
  git('init','-q');writeFileSync(file,'before');git('add','-A');git('commit','-qm','base');
  const c=context(box,{model:NEON,realTree:true}),{run}=openRun(c,{task:'edit file'});
  writeFileSync(file,'after');
  rollbackRun(c,run.id,{});
  c.session.rollbackApproval={workspace:c.workspace,command:`rollback ${run.id} --yes`};
  rollbackRun(c,run.id,{yes:true});
  assert.equal(readFileSync(file,'utf8'),'before');
});

for (const [name, tracked] of [['tracked', true], ['untracked', false]]) test(`a file that became a folder of ${name} files is put back, or the refusal says what is in the way`, t=>{
  const box=sandbox(t),cwd=box.workspace,put=(file,text)=>writeFileSync(join(cwd,file),text);
  const git=(...a)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.org',...a],{cwd,encoding:'utf8'});
  git('init','-q');put('item','before');put('z','before');git('add','-A');git('commit','-qm','base');
  const c=context(box,{model:NEON,realTree:true}),{run}=openRun(c,{task:'edit file'});
  unlinkSync(join(cwd,'item'));mkdirSync(join(cwd,'item'));put('item/part','after');put('z','after');
  if(tracked) git('add','item');
  const apply=undo=>{
    const preview=rollbackRun(c,run.id,{undo});
    c.session.rollbackApproval={workspace:c.workspace,command:`rollback ${run.id}${undo?' --undo':''} --yes`};
    return [preview,()=>rollbackRun(c,run.id,{undo,yes:true})];
  };
  const [preview,go]=apply(false);
  if(!tracked) {
    assert.match(preview,/"item" 자리에 Git이 추적하지 않는.*git add로 추적에/);
    assert.throws(go,/"item" 자리에 Git이 추적하지 않는/);
    assert.equal(readFileSync(join(cwd,'item/part'),'utf8'),'after');
    return;
  }
  go();
  assert.deepEqual([readFileSync(join(cwd,'item'),'utf8'),readFileSync(join(cwd,'z'),'utf8')],['before','before']);
  apply(true)[1]();
  assert.deepEqual([readFileSync(join(cwd,'item/part'),'utf8'),readFileSync(join(cwd,'z'),'utf8')],['after','after']);
});

function trackedNote(t, attributes = '') {
  const box = sandbox(t), { workspace } = box;
  const git = (...args) => execFileSync('git', ['-c','user.name=Fixture','-c','user.email=test@example.org',...args], { cwd:workspace });
  const sub = join(workspace, 'sub'), file = join(sub, 'note.txt');
  git('init', '-q');
  mkdirSync(sub);
  writeFileSync(file, 'base\n');
  if (attributes) writeFileSync(join(workspace, '.gitattributes'), attributes);
  git('add', '.');
  git('commit', '-qm', 'base');
  const ctx = context(box, { model:NEON, realTree:true });
  const { run } = openRun(ctx, { task:'edit note' });
  function restore(undo = false) {
    const preview = rollbackRun(ctx, run.id, { undo });
    assert.match(preview, /note\.txt/);
    ctx.session.rollbackApproval = { workspace, command:`rollback ${run.id}${undo ? ' --undo' : ''} --yes` };
    return rollbackRun(ctx, run.id, { undo, yes:true });
  }
  return { file, sub, restore };
}

test('a failed undo leaves its original target available for another preview and retry', {
  skip: process.platform === 'win32' || process.getuid?.() === 0,
}, t => {
  const { file, sub, restore } = trackedNote(t);
  writeFileSync(file, 'edit\n');
  restore();
  chmodSync(file, 0o444);
  chmodSync(sub, 0o555);
  try { assert.throws(() => restore(true), /적용 직전 백업/); }
  finally { chmodSync(sub, 0o755); chmodSync(file, 0o644); }
  restore(true);
  assert.equal(readFileSync(file, 'utf8'), 'edit\n');
});

test('a lossy ident expansion is reported before overwriting the working copy', t => {
  const { file, restore } = trackedNote(t, '*.txt ident\n');
  const original = 'edited\n$Id: LOCAL-77 $\n';
  writeFileSync(file, original);
  assert.throws(() => restore(), /note\.txt.*속성 변환/);
  assert.equal(readFileSync(file, 'utf8'), original);
  writeFileSync(file, 'ordinary edit\n');
  restore();
  restore(true);
  assert.equal(readFileSync(file, 'utf8'), 'ordinary edit\n');
});
