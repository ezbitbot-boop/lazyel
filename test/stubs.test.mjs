import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { auditStubs } from '../lib/guards/stubs.mjs';
import { checkRun, openRun, reportRun, writeBrief } from '../lib/run.mjs';
import { context, fakeExec, sandbox } from '../fixtures/kit.mjs';

function repo(t) {
  const box = sandbox(t);
  mkdirSync(join(box.workspace, 'src'), { recursive: true });
  writeFileSync(join(box.workspace, 'src/app.mjs'), '// TODO: old note that was already here\nexport const a = 1;\n');
  const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: box.workspace }).status, 0);
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'init');
  return box;
}

test('only lines added to source files since the base count; tests and docs are left to others', (t) => {
  const box = repo(t);
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: box.workspace, encoding: 'utf8' }).stdout.trim();
  writeFileSync(join(box.workspace, 'src/app.mjs'), [
    '// TODO: old note that was already here',
    'export const a = 1;',
    '// eslint-disable-next-line no-unused-vars',
    'export function parse() { throw new Error("not implemented"); }',
    'try { run(); } catch {}',
  ].join('\n'));
  writeFileSync(join(box.workspace, 'src/new.py'), 'def f():\n    pass  # TODO later\n');
  writeFileSync(join(box.workspace, 'NOTES.md'), 'TODO: write docs\n');
  mkdirSync(join(box.workspace, 'test'));
  writeFileSync(join(box.workspace, 'test/app.test.mjs'), '// TODO more cases\n');
  assert.deepEqual(auditStubs(box.workspace, head).map((h) => [h.file, h.kind]), [
    ['src/app.mjs', 'suppress'], ['src/app.mjs', 'stub'], ['src/app.mjs', 'suppress'], ['src/new.py', 'stub'],
  ]);
});

test('the report lists added stubs and suppressions under what was not verified', (t) => {
  const box = repo(t);
  const ctx = context(box, { exec: fakeExec([{ exit: 0, output: 'ok\n' }]) });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  writeFileSync(join(box.workspace, 'src/app.mjs'), '// TODO: old note that was already here\nexport const a = 2; // @ts-ignore\n');
  checkRun(ctx);
  // A silenced type check is sent back once; left in, it is named in the report that closes.
  assert.equal(reportRun(ctx, { did: ['a를 2로 바꿨다'] }).status, 'gate');
  const { report } = reportRun(ctx, { did: ['a를 2로 바꿨다'] });
  assert.match(report.text, /확인하지 못한 것:\n- 억제 줄: src\/app\.mjs: export const a = 2; \/\/ @ts-ignore\n/);
});
