import '../fixtures/isolated-git.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { context, NEON, sandbox } from '../fixtures/kit.mjs';
import { nothingRan } from '../lib/guards/check-output.mjs';
import { failureGroups } from '../lib/guards/stagnation.mjs';
import { checkRun, openRun, reportRun, writeBrief } from '../lib/run.mjs';
import { commitDraft } from '../lib/commit-msg.mjs';
import { readPool, writePool } from '../lib/pool.mjs';

for (const [cmd, output] of [
  ['make build', "make: 'build' is up to date."],
  ['make all', "make: Nothing to be done for 'all'."],
  ['gmake docs', "gmake: 'docs' is up to date"],
  ['make -j4 dist', "make[1]: 'dist' is up to date."],
  ['make -C lib compile', "make[2]: Nothing to be done for 'compile'."],
  ['make', "make: 'app' is up to date."],
  ['make -s package', 'package is up to date.'],
  ['make a b', "make: 'a' is up to date.\nmake: 'b' is up to date."],
  ['make contest', "make: 'contest' is up to date."],
  ['make checklist', "make: 'checklist' is up to date."],
]) test('current build target ' + cmd, () => assert.equal(nothingRan(cmd, output), null));

test('a skipped make test or check cannot certify a run', () => {
  for (const target of ['test', 'tests', 'check', 'unit-test', 'check-all']) {
    assert.match(nothingRan('make ' + target, `make: Nothing to be done for '${target}'.`), /Make/);
  }
});

function folderCheck(t, path, ignore, create, scope = path + '/') {
  const box = sandbox(t), dir = join(box.workspace, path);
  execFileSync('git', ['init','-q'], {cwd:box.workspace});
  writeFileSync(join(box.workspace, '.gitignore'), ignore + '\n');
  mkdirSync(dirname(dir), {recursive:true});
  if (!create) mkdirSync(dir);
  const exec = () => {
    if (create) mkdirSync(dir);
    else rmSync(dir, {recursive:true});
    return {exit:0, output:'built', ms:1};
  };
  const ctx = context(box, {model:NEON, realTree:true, exec});
  openRun(ctx, {task:'빌드 폴더 검증'});
  writeBrief(ctx, {goal:'빌드 폴더 검증', scope, done:[{cmd:'make build', expect:0}]});
  return checkRun(ctx).results[0].verdict;
}
for (const args of [
  ['dist','dist/',true], ['dist','/dist/',false], ['build','build',true,'./build/'],
  ['out/a','out/*',false], ['tmp','/tmp',true,'paths:["tmp"]'],
  ['cache-v1','cache-*',false], ['docs/html','**/html/',true],
  ['내보내기','내보내기/',false], ['app output','app output/',true], ['bin','bin/',false,'paths:["bin","src"]'],
]) test('ignored folder ' + args.join(' '), t => assert.equal(folderCheck(t, ...args), 'verified'));

test('removing a named nonignored directory still invalidates the check', t => {
  assert.equal(folderCheck(t, 'public', 'dist/', false), 'inconclusive');
});

function closedRun(t) {
  const box = sandbox(t), ctx = context(box);
  const {dir, run} = openRun(ctx, {task:'반올림 버그를 고쳐 줘'});
  writeBrief(ctx, {goal:'반올림 수정', scope:'src/', done:[{cmd:'node verify.mjs', expect:0}]});
  checkRun(ctx);
  assert.equal(reportRun(ctx).status, 'reported');
  return {workspace:box.workspace, runs:dirname(dir), id:run.id};
}

const unrelated = [
  ['.DS_Store'], ['desktop.ini'], ['.gitkeep'], ['empty', null], ['archive', '{}'],
  ['20250101-000000-a', '{'], ['20251231-235959-b', ''], ['20260101-123456-c', null],
  ['20261201-020304-d', 'null'], ['20261205-235959-e', 'unfinished'],
];

function addEntry(runs, name, content) {
  const path = join(runs, name);
  if (content === undefined) writeFileSync(path, 'metadata');
  else {
    mkdirSync(path);
    if (content !== null) writeFileSync(join(path, 'run.json'), content);
  }
}

for (const [name, content] of unrelated) {
  test('draft skips unrelated entry ' + name, t => {
    const {workspace, runs, id} = closedRun(t);
    addEntry(runs, name, content);
    assert.equal(commitDraft(workspace), commitDraft(workspace, id));
  });

  test('failure groups skip missing steps in ' + name, t => {
    const {workspace} = sandbox(t), runs = join(workspace, '.lazyel/runs');
    mkdirSync(runs, {recursive:true});
    addEntry(runs, name, content);
    const problems = [];
    failureGroups(workspace, {problems});
    assert.deepEqual(problems, []);
  });
}

test('a newer unreadable run still needs an explicit draft id', t => {
  const {workspace, runs, id} = closedRun(t);
  mkdirSync(join(runs, '20270101-000000-broken'));
  assert.throws(() => commitDraft(workspace), /실행 기록/);
  assert.ok(commitDraft(workspace, id).includes(id));
});

test('a real gap is reported alongside readable failures', t => {
  const {workspace, runs, id} = closedRun(t), problems = [];
  const step = JSON.stringify({type:'check', verdict:'failed', cmd:'make', failPrint:'compile'});
  appendFileSync(join(runs, id, 'steps.jsonl'), `${step}\n{\n${step}\n`);
  assert.equal(failureGroups(workspace, {problems})[0].count, 2);
  assert.deepEqual(problems, [{id, reason:'JSON'}]);
});

const now = Date.parse('2026-12-22T10:00:00Z');
const charge = JSON.stringify({ts:new Date(now).toISOString(), high:2}) + '\n';
for (const prefix of [
  '{\n', '{"ts":\n', '{"한글"\n', '}\r\n', '\n[\n', 'partial\n{\n',
  charge + '{\n', '{\n' + charge, '{"ts":"2026-\n\n', '{"id":"x","high":2\n',
]) test('pool reset after ' + JSON.stringify(prefix), t => {
  const {home} = sandbox(t), ledger = join(home, 'pool-ledger.jsonl');
  writeFileSync(ledger, prefix);
  writePool(home, 60, now);
  appendFileSync(ledger, charge);
  assert.equal(readPool(home, now).remaining, 58);
});

test('pool cannot give a balance across a new torn charge', t => {
  const {home} = sandbox(t);
  writePool(home, 60, now);
  writeFileSync(join(home, 'pool-ledger.jsonl'), charge + '{');
  assert.equal(readPool(home, now).known, false);
  assert.equal(readPool(home, now).invalid, 1);
});
