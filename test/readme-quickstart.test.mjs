import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, sandbox } from '../fixtures/kit.mjs';

test('README commands from a blank profile create a verified receipt', t => {
  const box = sandbox(t);
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const guide = readFileSync(join(ROOT, 'docs/guide.md'), 'utf8');
  for (const text of [readme, guide]) assert.doesNotMatch(text, /\/(?:Users|home)\/[a-z0-9_.-]+\/|[A-Z]:\\Users\\[a-z0-9_.-]+\\/i);
  // README makes the practice file; the guide continues with it in a terminal.
  const section = [readme.split('\n## 처음 써 보기\n')[1], guide.split('\n## 터미널에서 같은 확인 기록 보기\n')[1]].map(text => text.split('\n## ')[0]).join('\n');
  const lines = [...section.matchAll(/^\x60{3}sh\n([\s\S]*?)^\x60{3}/gm)].flatMap(m => m[1].trim().split('\n'));
  assert.equal(lines.length, 6);
  const results = lines.map(line => {
    assert.match(line, /^node /);
    const args = [...line.slice(5).matchAll(/"([^"]*)"|(\S+)/g)].map(m =>
      (m[1] ?? m[2]).replace('<LAZYEL>', join(ROOT, 'bin/lazyel')));
    const result = spawnSync(process.execPath, args, {
      cwd: box.workspace, encoding: 'utf8',
      env: { ...process.env, LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: join(box.dir, 'empty-addons') },
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout;
  });
  assert.equal(JSON.parse(results[1]).ok, true);
  assert.match(results[4], /완료 확인 1: 확인됨/);
  assert.match(results[5], /결과: 확인됨/);
  const log = /\.lazyel\/runs\/[\w-]+\/logs\/check-1\.log/.exec(results[5])?.[0];
  assert.ok(log && existsSync(join(box.workspace, log)));
});

test('public doctor CLI binds observations from each hook event to the named session', t => {
  const box = sandbox(t);
  const env = { ...process.env, LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: join(box.dir, 'empty-addons') };
  const run = (file, args, input) => {
    const result = spawnSync(process.execPath, [join(ROOT, file), ...args], {
      cwd: box.workspace, env, encoding: 'utf8', input,
    });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    return JSON.parse(result.stdout);
  };
  const payload = { cwd: box.workspace, conversationId: 'example-current', modelName: 'example-model',
    toolCall: { name: 'run_command', args: { CommandLine: 'git status' } } };
  const level = (id, session) => run('bin/lazyel', ['doctor', '--json', ...(session ? ['--session', session] : [])])
    .checks.find(c => c.id === id)?.level;
  assert.equal(level('hooks.fired', 'example-current'), 'WARN');
  run('scripts/hook.mjs', ['PreToolUse'], JSON.stringify(payload));
  assert.equal(level('hooks.fired', 'example-current'), 'WARN');
  for (const event of ['SessionStart', 'PreToolUse', 'Stop']) run('scripts/hook.mjs', [event], JSON.stringify(payload));
  assert.equal(level('hooks.fired', 'example-current'), 'PASS');
  assert.equal(level('hooks.model', 'example-current'), 'PASS');
  assert.equal(level('hooks.fired', 'example-other'), 'WARN');
  assert.equal(level('hooks.fired'), 'WARN');
});
