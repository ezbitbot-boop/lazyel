// The three commands added by the 2026-12-12 review of what had been left out, driven the way the
// host drives them: the PreToolUse hook sees the command line first, then the CLI runs.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../lib/cli.mjs';
import { handle } from '../lib/hooks.mjs';
import { NEON, ROOT, sandbox } from '../fixtures/kit.mjs';

const FILES = {
  'src/twice.mjs': 'export const twice = (n) => n * 3;\n',
  'test/twice.test.mjs': "import assert from 'node:assert/strict';\nimport { twice } from '../src/twice.mjs';\nassert.equal(twice(2), 4);\n",
};

function host(t) {
  const box = sandbox(t);
  for (const [file, text] of Object.entries(FILES)) {
    mkdirSync(join(box.workspace, file, '..'), { recursive: true });
    writeFileSync(join(box.workspace, file), text);
  }
  const env = { ...process.env, LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: join(box.dir, 'none'), LAZYEL_CHECK: '', LAZYEL_HEADLESS: '' };
  const input = { cwd: box.workspace, workspacePaths: [box.workspace], conversationId: 'c-1', modelName: NEON, lastUserInput: '/lz 두 배 계산 버그를 고쳐 줘', hookEventName: 'PreToolUse' };
  const pre = (name, args) => handle('PreToolUse', { ...input, toolCall: { id: 't1', name, args } }, { LAZYEL_HOME: box.home });
  // One CLI call as the host makes it: hook first, and the CLI only if the hook did not refuse.
  const lazyel = (...args) => {
    const line = `node "${ROOT}/bin/lazyel" ${args.map((arg) => (/^[\w./:=-]+$/.test(arg) ? arg : `"${arg}"`)).join(' ')}`;
    const hook = pre('run_command', { CommandLine: line });
    if (hook.decision === 'deny') return { hook, code: null, out: '' };
    let out = '';
    const code = main(args, { cwd: box.workspace, env, stdout: { isTTY: false, write(chunk) { out += String(chunk); return true; } } });
    return code instanceof Promise ? code.then((value) => ({ hook, code: value, out })) : { hook, code, out };
  };
  return { box, pre, lazyel };
}

test('open --plan: the plan is shown, a person approves it at the host, and only then is the fix written and closed', async (t) => {
  const { box, pre, lazyel } = host(t);
  const edit = () => pre('write_file', { Path: join(box.workspace, 'src/twice.mjs'), Content: 'export const twice = (n) => n * 2;\n' });

  const opened = lazyel('open', '두 배 계산 버그를 고쳐 줘', '--goal', '두 배가 맞다', '--done', 'node test/twice.test.mjs', '--scope', 'src/', '--plan');
  assert.equal(opened.code, 0, opened.out);
  assert.match(opened.out, /다음: 계획을 낸다: lazyel plan --step/);
  assert.equal(edit().decision, 'deny');
  assert.equal(lazyel('check').code, 3);

  const planned = lazyel('plan', '--step', '곱하는 수를 2로 고친다', '--step', '시험을 돌린다');
  assert.equal(planned.code, 0, planned.out);
  assert.match(planned.out, /^1\. 곱하는 수를 2로 고친다$/m);
  assert.match(planned.out, /lazyel plan approve에 대한 호스트 승인을 받는다/);
  assert.equal(edit().decision, 'deny');

  const approved = lazyel('plan', 'approve');
  assert.equal(approved.hook.decision, 'force_ask');
  assert.match(approved.hook.reason, /곱하는 수를 2로 고친다/);
  assert.equal(approved.code, 0, approved.out);
  assert.match(approved.out, /계획 승인 기록/);

  assert.equal(edit().decision, 'allow');
  writeFileSync(join(box.workspace, 'src/twice.mjs'), 'export const twice = (n) => n * 2;\n');
  const finished = lazyel('finish', '--did', '`src/twice.mjs`의 곱하는 수를 2로 바꿨다');
  assert.equal(finished.code, 0, finished.out);
  assert.match(finished.out, /\| 확인됨 ✓ \|/);

  const draft = await lazyel('commit-msg');
  assert.equal(draft.code, 0, draft.out);
  assert.match(draft.out, /^두 배가 맞다\n\n- `src\/twice\.mjs`의 곱하는 수를 2로 바꿨다\n확인: `node test\/twice\.test\.mjs` 종료 0 \(확인됨\)\nLazyel-Run: \S+ \(확인됨\)\n$/);

  const stats = await lazyel('stats');
  assert.equal(stats.code, 0, stats.out);
  assert.match(stats.out, /^닫힌 실행 1개: 확인됨 1$/m);
  const json = JSON.parse((await lazyel('stats', '--json')).out);
  assert.deepEqual([json.closed, json.checks.rounds, json.gates.claims.returned], [1, 1, 0]);
});

test('plan approve without the host asking a person is refused by the CLI', (t) => {
  const { box, lazyel } = host(t);
  lazyel('open', '두 배 계산 버그를 고쳐 줘', '--goal', '두 배가 맞다', '--done', 'node test/twice.test.mjs', '--scope', 'src/', '--plan');
  lazyel('plan', '--step', '곱하는 수를 2로 고친다');
  // No hook in front of this call: nothing left the note that names this run and this plan.
  let out = '';
  const code = main(['plan', 'approve'], {
    cwd: box.workspace,
    env: { ...process.env, LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: join(box.dir, 'none'), LAZYEL_CHECK: '', LAZYEL_HEADLESS: '' },
    stdout: { isTTY: false, write(chunk) { out += String(chunk); return true; } },
  });
  assert.equal(code, 3, out);
  assert.match(out, /세션이 스스로 승인하지 못한다/);
});
