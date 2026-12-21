import '../fixtures/isolated-git.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {parseStatus} from '../lib/handoff.mjs';
import {main} from '../lib/cli.mjs';
import {context, sandbox} from '../fixtures/kit.mjs';
import {openRun, writeBrief, checkRun, reportRun, readReport} from '../lib/run.mjs';
import {missingGoals, newInputs, outsideScope, scopePaths, taskScopeIssue} from '../lib/work-scope.mjs';

const invoke = async (b,...argv) => {
  let text=''; const code=await main(argv,{cwd:b.workspace,env:{LAZYEL_HOME:b.home,LAZYEL_ADDONS_DIR:b.dir},stdout:{write:s=>{text+=s;}}});
  assert.equal(code,0,text); return JSON.parse(text);
};

test('handoff separates index/work/untracked paths from cached upstream reachability without changing them', async t => {
  const b=sandbox(t), put=(name,s)=>writeFileSync(join(b.workspace,name),s);
  const git=(...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.org',...args],{cwd:b.workspace,encoding:'utf8'}).trim();
  git('init','-qb','main');put('file','seed');git('add','file');git('commit','-qm','seed');
  const seed=git('rev-parse','HEAD');
  assert.equal((await invoke(b,'handoff','--json')).ahead,null);
  git('remote','add','origin','https://invalid.example/never');git('update-ref','refs/remotes/origin/main',seed);git('branch','--set-upstream-to=origin/main');
  put('committed','local');git('add','committed');git('commit','-qm','local');
  put('file','stage');git('add','file');put('file','work');put(process.platform === 'win32' ? 'new name' : 'new\nname','new');mkdirSync(join(b.workspace,'.lazyel'));put('.lazyel/data','internal');
  const state=await invoke(b,'handoff','--json');
  assert.deepEqual([state.trackedChanges,state.untracked,state.upstream,state.ahead],[1,1,'origin/main',1]);
  assert.equal(git('show',':file'),'stage');assert.equal(git('rev-parse','refs/remotes/origin/main'),seed);
  git('config','filter.lfs.process','git-lfs filter-process');
  const blocked=await invoke(b,'handoff','--json');
  assert.deepEqual([blocked.trackedChanges,blocked.untracked,blocked.upstream,blocked.ahead],[null,null,null,null]);
});

test('handoff counts a filename with an embedded newline as one untracked path', () => {
  assert.equal(parseStatus('? new\n? name\0').untracked, 1);
});

test('spend totals retained estimates without a pool snapshot; a torn or repeated row is not cheap usage', async t => {
  const b=sandbox(t), p=join(b.home,'pool-ledger.jsonl');
  const row=(id,low,high)=>JSON.stringify({ts:'2026-12-12T00:00:00Z',id,low,high,assumed:true});
  const rows=[row('r1',0.25,1.5),row('r2',2,3.5)].join('\n');writeFileSync(p,rows+'\n');
  let r=await invoke(b,'spend','--json');assert.deepEqual([r.runs,r.low,r.high,r.actual,r.complete],[2,2.25,5,null,true]);
  for (const bad of ['{"ts":',row('r1',0.25,1.5),row('r3',5,1)]) {
    writeFileSync(p,rows+'\n'+bad+'\n');r=await invoke(b,'spend','--json');assert.deepEqual([r.low,r.high,r.complete],[null,null,false]);
  }
});

for (const scenario of ['outside','inside','unknown']) test(`explicit path scope compares against opening bytes: ${scenario}`, t=>{
  const b=sandbox(t),ctx=context(b,{realTree:true}), put=(n,v)=>writeFileSync(join(b.workspace,n),v);
  put('previous','existing dirty file');mkdirSync(join(b.workspace,'src'));put('old','before');
  const {dir,run}=openRun(ctx,{task:'작은 설정 파일 고쳐 줘'});
  const brief={goal:'설정 수정',done:[{cmd:'test -s src/ok'}],scope:'paths:["src"]'};
  writeBrief(ctx,brief);put('src/ok','result');
  if(scenario==='outside'){rmSync(join(b.workspace,'old'));put('src2','not src/');}
  if(scenario==='unknown')writeFileSync(join(dir,'tree-open.json'),'{}');
  checkRun(ctx);const {report}=reportRun(ctx);
  assert.equal(report.outcome.verdict,scenario==='inside'?'verified':'inconclusive');
  const stored=readReport(b.workspace,run.id);
  if(scenario==='outside'){
    const issue=stored.report.json.unverified.find(x=>x.name==='범위 밖 변경');assert.ok(issue);assert.match(issue.reason,/src2/);assert.match(issue.reason,/old/);assert.doesNotMatch(issue.reason,/previous/);assert.match(readFileSync(join(dir,'report.md'),'utf8'),/범위 밖 변경/);
  }
});

test('explicit scope rejects traversal and cannot be broadened during a rebrief', t=>{
  const b=sandbox(t),ctx=context(b,{realTree:true});openRun(ctx,{task:'작은 파일 고쳐 줘'});
  const brief={goal:'수정',done:[{cmd:'test -s ok'}]};
  for (const scope of ['paths:["../elsewhere"]','paths:[]','paths:["/tmp"]','paths:["."]']) assert.throws(()=>writeBrief(ctx,{...brief,scope}),/범위/);
  writeBrief(ctx,{...brief,scope:'paths:["ok"]'});
  assert.throws(()=>writeBrief(ctx,{...brief,scope:'anywhere'}),/범위/);
});

test('a closed natural-language path list is sealed and checked, mixed prose is not guessed', t => {
  const b = sandbox(t), ctx = context(b, { realTree: true });
  const scope = 'src/와 `test/app.js`만 수정';
  openRun(ctx, { task: '테스트를 고쳐 줘', scope });
  const brief = { goal: '테스트 수정', done: [{ cmd: 'test -s src/ok' }], scope };
  const { run } = writeBrief(ctx, brief);
  assert.equal(run.brief.scope, 'paths:["src","test/app.js"]');
  assert.throws(() => writeBrief(ctx, { ...brief, scope: 'only src/, test/' }), /범위/);
  mkdirSync(join(b.workspace, 'src'));
  writeFileSync(join(b.workspace, 'src/ok'), 'ok');
  writeFileSync(join(b.workspace, 'unrelated.js'), 'unexpected');
  checkRun(ctx);
  const { report } = reportRun(ctx);
  assert.equal(report.outcome.verdict, 'inconclusive');
  assert.match(report.text, /범위 밖 변경: .*unrelated\.js/);
  openRun(ctx, { task: '설정을 고쳐 줘' });
  const prose = 'src/ 구현과 관련 문서만 수정';
  assert.equal(writeBrief(ctx, { ...brief, scope: prose }).run.brief.scope, prose);
});

test('dropping a named task from the goal stays visible unless a check or report accounts for it', t => {
  for (const covered of ['missing', 'check', 'report', 'unverified']) {
    const b = sandbox(t), ctx = context(b, { realTree: true });
    openRun(ctx, { task: '검색과 정렬을 고쳐 줘' });
    const cmd = covered === 'check' ? 'test -s 정렬.js' : 'test -s app.js';
    const brief = writeBrief(ctx, { goal: '검색 수정', done: [{ cmd }], scope: '기능 구현' });
    for (const file of ['app.js', '정렬.js']) writeFileSync(join(b.workspace, file), 'ok');
    checkRun(ctx);
    const { report } = reportRun(ctx, {
      did: covered === 'report' ? ['정렬 순서를 바로잡음'] : [],
      unverified: covered === 'unverified' ? [['정렬', '테스트 미실행']] : [],
    });
    const missing = covered === 'missing' || covered === 'unverified';
    assert.equal(report.outcome.verdict, missing ? 'inconclusive' : 'verified', covered);
    if (covered === 'missing') {
      assert.match(brief.goalWarning, /정렬/);
      assert.match(report.text, /목표 축소.*정렬/);
    }
    if (covered === 'unverified') assert.match(report.text, /정렬: 테스트 미실행/);
  }
});

test('creating the named input during the run does not establish a result from the original', t => {
  for (const existing of [false, true]) {
    const box = sandbox(t), ctx = context(box, { realTree: true });
    const put = path => writeFileSync(join(box.workspace, path), 'value\n');
    mkdirSync(join(box.workspace, 'data'));
    if (existing) put('data/input.csv');
    const { run } = openRun(ctx, { task: '`data/input.csv`를 읽고 result.csv를 생성해 줘' });
    writeBrief(ctx, { goal: '변환', done: [{ cmd: 'test -s result.csv' }], scope: '작업 폴더' });
    if (!existing) put('data/input.csv');
    put('result.csv');
    checkRun(ctx);
    const { report } = reportRun(ctx);
    assert.equal(report.outcome.verdict, existing ? 'verified' : 'inconclusive');
    const issue = readReport(box.workspace, run.id).report.json.unverified.find(item => item.name === '입력 파일 신규 생성');
    if (existing) assert.equal(issue, undefined);
    else {
      assert.match(issue.reason, /data\/input\.csv/);
      assert.doesNotMatch(issue.reason, /result\.csv/);
    }
  }
});

test('a broad brief cannot erase an explicit path limit or exclusion in the original task', t => {
  for (const task of [
    '`src/app.js`만 고쳐 줘.', 'Fix only src/app.js.', '버그를 고쳐 줘. test/는 건드리지 마.', 'Fix the bug. Do not modify `test/`.',
    '요청:\n- `src/app.js`만 수정해 줘', '버그를 고쳐 줘\n* test/는 건드리지 마.', 'Fix the bug\n2) Do not edit test/',
  ]) {
    const box = sandbox(t), ctx = context(box, { realTree: true });
    mkdirSync(join(box.workspace, 'src'));
    mkdirSync(join(box.workspace, 'test'));
    openRun(ctx, { task });
    writeBrief(ctx, { goal: '버그 수정', done: [{ cmd: 'test -s src/app.js' }], scope: 'paths:["src","test"]' });
    writeFileSync(join(box.workspace, 'src/app.js'), 'changed\n');
    writeFileSync(join(box.workspace, 'test/data.txt'), 'extra\n');
    checkRun(ctx);
    const { report } = reportRun(ctx);
    assert.equal(report.outcome.verdict, 'inconclusive', task);
    assert.match(report.text, /원문 범위 밖 변경: .*test\/data\.txt/, task);
  }
});

test('one named thing whose word ends like a list particle is not two, and a real list still is', () => {
  const brief = { goal: 'summary', done: [{ cmd: 'node --test' }] };
  for (const task of ['다음과 같이 수정해 줘', '결과 페이지를 고쳐 줘', '효과 버튼을 추가해 줘', 'README와 함께 수정해 줘']) assert.deepEqual(missingGoals(task, brief), [], task);
  assert.deepEqual(missingGoals('로그인과 결제를 고쳐 줘', brief), ['로그인', '결제']);
  assert.deepEqual(missingGoals('지도와 `a.js`를 고쳐 줘', brief), ['지도', 'a.js']);
});

test('a path scope matches a file under either Unicode form and ends at the sentence', () => {
  const stored = '문서/보고.md'.normalize('NFD');
  assert.equal(outsideScope(['문서'], [stored]), null);
  assert.match(outsideScope(['문서'], ['문서2/a.md']), /1개/);
  assert.match(taskScopeIssue('문서/보고.md는 수정하지 마세요', [stored]), /1개/);
  assert.deepEqual(scopePaths('only README.md.'), ['README.md']);
});

test('a test the task asks for is inside `only this file`, any other file is not', () => {
  for (const task of ['src/a.js만 고쳐 줘. 회귀 시험도 추가해 줘', 'Fix only src/a.js. Add a regression test.']) {
    assert.equal(taskScopeIssue(task, ['src/a.js', 'test/a.test.js']), null, task);
    assert.match(taskScopeIssue(task, ['src/a.js', 'src/b.js']), /src\/b\.js/, task);
  }
  assert.match(taskScopeIssue('src/a.js만 고쳐 줘. 테스트는 추가하지 마', ['test/a.test.js']), /test\/a/);
  assert.match(taskScopeIssue('Fix only src/a.js. Add a test. Do not modify test/old.test.js.', ['test/old.test.js']), /old/);
});

test('a file the run was told to write and read back is not a missing input', () => {
  const after = { 'out.json': '1' };
  assert.deepEqual(newInputs('결과를 out.json에 저장하고 out.json을 읽고 검증해 줘', {}, after), []);
  assert.deepEqual(newInputs('out.json에 저장된 값을 요약해 줘. out.json을 읽고 보고해 줘', {}, after), ['out.json']);
});

test('a document whose stored name is decomposed is audited like any other', t => {
  const box = sandbox(t), ctx = context(box, { realTree: true });
  openRun(ctx, { task: '설명 문서를 고쳐 줘' });
  writeBrief(ctx, { goal: '문서', done: [{ cmd: 'test -s ok' }], scope: '문서' });
  writeFileSync(join(box.workspace, '문서.md'.normalize('NFD')), 'Call `madeUpFunctionName()` first.\n');
  checkRun(ctx);
  const result = reportRun(ctx);
  assert.equal(result.status, 'doc-symbols');
  assert.equal(result.missing[0].span, 'madeUpFunctionName()');
});
