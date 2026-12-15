import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, sandbox } from '../fixtures/kit.mjs';

// V8 records the actual scripts in a fresh process, not the imports spelled in the entry's source.
function measured(t, name, args, { marker, lastUserInput } = {}) {
  const box = sandbox(t);
  if (marker === 'home') writeFileSync(join(box.home, 'open-run.json'), '{}');
  if (marker === 'workspace') {
    mkdirSync(join(box.workspace, '.lazyel'));
    writeFileSync(join(box.workspace, '.lazyel/open.json'), '{}');
  }
  const coverage = join(box.dir, 'v8');
  const run = spawnSync(process.execPath, [join(ROOT, 'scripts/hook.mjs'), 'PreToolUse'], {
    input: JSON.stringify({ cwd: box.workspace, toolCall: { name, args }, modelName: 'fixture', lastUserInput }), encoding: 'utf8',
    env: { ...process.env, LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: box.dir, NODE_V8_COVERAGE: coverage },
  });
  assert.equal(run.status, 0, run.stderr);
  const prefix = pathToFileURL(ROOT + '/').href;
  const files = JSON.parse(readFileSync(join(coverage, readdirSync(coverage)[0]))).result
    .map(s => s.url).filter(url => url.startsWith(prefix)).map(url => url.slice(prefix.length)).filter(path => path !== 'scripts/hook.mjs');
  assert.equal(JSON.parse(readFileSync(join(box.home, 'hooks-seen.json'))).PreToolUse.modelPath, 'modelName');
  return { decision: JSON.parse(run.stdout).decision, files };
}

test('idle read and shell load the same policy entry point', t => {
  for (const [name, args, verdict] of [
    ['read_file', { Path: 'notes.txt' }, 'allow'],
    ['read_file', {}, 'ask'],
    ['run_command', { CommandLine: 'git status' }, 'allow'],
    ['run_command', {}, 'ask'],
  ]) {
    const actual = measured(t, name, args);
    assert.equal(actual.decision, verdict, name);
    assert.ok(actual.files.includes('lib/hooks.mjs'));
    assert.ok(actual.files.includes('lib/guards/destructive.mjs'));
  }
});

test('either open marker and Lazyel CLI select full handling; multi-request deny precedes idle read', t => {
  for (const marker of ['workspace', 'home']) assert.ok(measured(t, 'view_file', {}, { marker }).files.includes('lib/run.mjs'));
  const cli = measured(t, 'run_command', { CommandLine: 'lazyel open task' });
  assert.equal(cli.decision, 'force_ask');
  assert.ok(cli.files.includes('lib/run.mjs'));
  assert.equal(measured(t, 'read_file', {}, { lastUserInput: '/lz one\n/lz two' }).decision, 'deny');
});

test('read and write events coalesce recent matching observations but refresh stale or changed ones', t => {
  const box = sandbox(t);
  const file = join(box.home, 'hooks-seen.json');
  for (const name of ['read_file', 'edit_file']) {
    const call = model => {
      const p = spawnSync(process.execPath, [join(ROOT, 'scripts/hook.mjs'), 'PreToolUse'], {
        input: JSON.stringify({ cwd: box.workspace, toolCall: { name, args: {} }, modelName: model }),
        env: { ...process.env, LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: box.dir },
      });
      assert.equal(p.status, 0);
      return JSON.parse(readFileSync(file)).PreToolUse;
    };
    const initial = call('model');
    const recent = new Date(Date.now() - 240_000).toISOString();
    writeFileSync(file, JSON.stringify({ PreToolUse: { ...initial, at: recent } }));
    assert.equal(call('model').at, recent);
    assert.equal(call(null).modelPath, null);
    const stale = new Date(Date.now() - 360_000).toISOString();
    writeFileSync(file, JSON.stringify({ PreToolUse: { ...initial, at: stale } }));
    assert.notEqual(call('model').at, stale);
  }
});

test('recognized tool payloads ask instead of treating incomplete input as a known effect', t => {
  for (const [name, args] of [
    ['read_file', { StartLine: '1' }],
    ['view_file', { Path: 'notes.txt', AbsolutePath: null }],
    ['write_file', { Path: 'notes.txt', AbsolutePath: null, Content: 'sample' }],
    ['run_command', { CommandLine: ['git', null] }],
  ]) assert.equal(measured(t, name, args).decision, 'ask', name);
});
