// The first pass mark (SPIRIT 12): a clean install, then one /lz that ends 확인됨. Offline, the host
// is played by feeding each hook the JSON the host sends and then running the CLI call it approved.
// What this cannot show: that Antigravity loads the plugin and calls these hooks. That is the
// in-host half of the same mark, done by a person (bench/README.md, 합격 기준 0).

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fixture, ROOT } from '../fixtures/kit.mjs';
import { coreVersion } from '../lib/util.mjs';

const MODEL = 'gemini-4-neon-high';

// What `git clone` of this tree would put in the plugin folder: every file git would commit, which
// includes new files not yet committed, and nothing .gitignore leaves out.
function install(pluginDir) {
  const listed = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(listed.status, 0, listed.stderr);
  for (const file of listed.stdout.split('\0').filter(Boolean)) {
    mkdirSync(join(pluginDir, dirname(file)), { recursive: true });
    cpSync(join(ROOT, file), join(pluginDir, file));
  }
}

test('clean install, then one /lz from open to 확인됨', (t) => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'lazyel-install-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const plugin = join(dir, 'home', '.gemini', 'config', 'plugins', 'lazyel');
  const workspace = join(dir, 'project');
  const addons = join(dir, 'addons');
  mkdirSync(addons);
  const env = { ...process.env, LAZYEL_HOME: join(dir, 'home', '.lazyel'), LAZYEL_ADDONS_DIR: addons };
  install(plugin);
  mkdirSync(join(workspace, 'test'), { recursive: true });
  writeFileSync(join(workspace, 'package.json'), JSON.stringify({ name: 'project', scripts: { test: 'node --test' } }));
  writeFileSync(join(workspace, 'add.mjs'), 'export const add = (a, b) => a + b;\n');
  writeFileSync(join(workspace, 'test', 'add.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert';\nimport { add } from '../add.mjs';\ntest('adds', () => assert.equal(add(2, 3), 5));\n");

  const cli = join(plugin, 'bin', 'lazyel');
  const run = (args, input) => spawnSync(process.execPath, [cli, ...args], { cwd: workspace, env, encoding: 'utf8', input });
  const base = { cwd: workspace, workspacePaths: [workspace], conversationId: 'c-install', modelName: MODEL, lastUserInput: '/lz 2+3이 5가 되게 하고 테스트로 확인해 줘' };
  const hook = (event, extra = {}) => {
    const result = spawnSync(process.execPath, ['./scripts/hook.mjs', event], { cwd: plugin, env, encoding: 'utf8', input: JSON.stringify({ ...base, ...extra }) });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  // The host asks the hook first and runs the call only if it is not refused.
  const call = (args, input) => {
    const line = `node "${cli}" ${args.map((word) => (/\s/.test(word) ? `"${word}"` : word)).join(' ')}`;
    const verdict = hook('PreToolUse', { toolCall: { id: 't', name: 'run_command', args: { CommandLine: line } } });
    assert.notEqual(verdict.decision, 'deny', `${line}: ${verdict.reason}`);
    return run(args, input);
  };

  const first = run(['doctor']);
  assert.equal(first.status, 0, first.stdout);
  assert.match(first.stdout, /결과: FAIL 0/);
  assert.match(first.stdout, /WARN  hooks\.fired +현재 호스트 세션 ID 미제공/);

  assert.match(hook('SessionStart').injectSteps[0].systemMessage.systemMessage, new RegExp(`^Lazyel ${coreVersion().replaceAll('.', '\\.')} \\| 원석 ◆ Ne neon`));
  assert.equal(call(['verify-skill', 'init']).status, 0);
  const opened = call(['open', '-'], '2+3이 5가 되게 하고 테스트로 확인해 줘\n');
  assert.equal(opened.status, 0, opened.stdout + opened.stderr);
  assert.match(opened.stdout, /`npm test`/);
  const briefed = call(['brief', '--goal', 'add(2,3)이 5다', '--done', 'node --test', '--scope', 'add.mjs']);
  assert.equal(briefed.status, 0, briefed.stdout + briefed.stderr);
  assert.match(briefed.stdout, /\n탈출구: /);
  const checked = call(['check']);
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  assert.match(checked.stdout, /완료 확인 1: 확인됨/);
  const reported = call(['report', '--did', 'add를 확인했다']);
  assert.equal(reported.status, 0, reported.stderr);
  assert.match(reported.stdout, /^◆ neon \| 확인됨 ✓ \| .*변경 0파일 · 확인 1회$/m);
  assert.ok(reported.stdout.trim().split('\n').length <= 4, reported.stdout);
  assert.match(reported.stdout, /add를 확인했다/);
  assert.match(reported.stdout, /\.lazyel\/runs\/\S+\/report\.md/);
  assert.equal(hook('Stop', { terminationReason: 'NO_TOOL_CALL' }).decision, undefined);

  assert.match(run(['doctor']).stdout, /WARN  hooks\.fired/);
  const after = run(['doctor', '--session', base.conversationId]);
  assert.match(after.stdout, /PASS  hooks\.fired +현재 세션·작업 폴더·설치본/);
});

test('a clean core install discovers six companion contracts and routes their tasks', (t) => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'lazyel-companions-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const plugins = join(dir, 'plugins');
  const core = join(plugins, 'lazyel');
  const workspace = join(dir, 'workspace');
  mkdirSync(workspace);
  install(core);

  const env = { ...process.env, LAZYEL_HOME: join(dir, 'home') };
  delete env.LAZYEL_ADDONS_DIR; // Exercise default sibling discovery.
  delete env.LAZYEL_HEADLESS;
  delete env.LAZYEL_SESSION_MODEL;
  const call = (...args) => {
    const result = spawnSync(process.execPath, [join(core, 'bin/lazyel'), ...args], {
      cwd: workspace, env, encoding: 'utf8', timeout: 15_000,
    });
    assert.equal(result.status, 0, `${args.join(' ')}: ${result.stdout}${result.stderr}${result.error ?? ''}`);
    return result.stdout;
  };
  const classify = (task) => JSON.parse(call('classify', '--json', task));
  assert.match(call('addons'), /^애드온 없음/m);
  assert.equal(classify('기술 레이더').kinds.includes('lazyel-radar.lookup'), false);

  const contracts = fixture('companion-contracts.json');
  for (const [id, { manifest, routing }] of Object.entries(contracts)) {
    const folder = join(plugins, id);
    const fragment = join(folder, manifest.routing);
    mkdirSync(dirname(fragment), { recursive: true });
    writeFileSync(join(folder, 'lazyel.addon.json'), JSON.stringify(manifest));
    writeFileSync(fragment, JSON.stringify(routing));
  }
  const addons = call('addons');
  assert.deepEqual([...addons.matchAll(/^(lazyel-\S+) \S+: 능력 /gm)].map((m) => m[1]), Object.keys(contracts));
  // These pinned add-ons were declared for a core below 1.0.0. They still load, and nothing else is wrong with them.
  assert.deepEqual([...addons.matchAll(/^경고 .*$/gm)].map(([line]) => line),
    Object.keys(contracts).map((id) => `경고 ${id}: lazyel >=0.1.0 <1.0.0이 필요한데 코어는 ${coreVersion()}이다`));

  for (const [task, kind, role, tier] of [
    ['순서도', 'lazyel-diagram.diagram', 'lazyel-diagram.draw', 'pro'],
    ['위변조', 'lazyel-forensic.verdict', 'protected', 'pro'],
    ['법령 조회', 'lazyel-others.legal_lookup', 'lazyel-others.lookup', 'pro'],
    ['픽셀 아트', 'lazyel-pixel.art', 'lazyel-pixel.draw', 'pro'],
    ['기술 레이더', 'lazyel-radar.lookup', 'lazyel-radar.lookup', 'flash'],
    ['케이스 모드', 'lazyel-workspace.case', 'protected', 'pro'],
  ]) {
    const route = classify(task);
    assert.ok(route.kinds.includes(kind), `${task}: ${route.kinds.join(', ')}`);
    assert.equal(route.role, role, task);
    assert.equal(route.tier, tier, task);
    if (role === 'protected') {
      assert.equal(route.blocked, true, task); // No host model was supplied.
      assert.equal(route.delegation, 'forbidden', task);
    }
  }
  const shared = classify('고소장 초안');
  assert.deepEqual(shared.kinds.filter((kind) => kind.endsWith('.legal_draft')), [
    'lazyel-others.legal_draft', 'lazyel-workspace.legal_draft',
  ]);
  assert.equal(shared.blocked, true);

  const doctor = JSON.parse(call('doctor', '--json'));
  const checks = doctor.checks.filter((check) => check.id === 'addons');
  assert.deepEqual(checks.map((check) => check.level), [...Object.keys(contracts).map(() => 'WARN'), 'PASS']);
  const found = checks.at(-1).message;
  for (const { manifest } of Object.values(contracts)) {
    assert.ok(found.includes(`${manifest.id} ${manifest.version}`), found);
  }
});
