import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, sandbox } from '../fixtures/kit.mjs';

test('guide command reference runs against disposable offline examples', t => {
  const box = sandbox(t);
  for (const [name, content] of Object.entries({
    'example.md': '# Note\n\n- The total is two.\n',
    'report.md': '# Report\n\n- The total is two.\n',
    'approved-facts.md': '# Facts\n\n- The total is two.\n',
    'repairs.json': JSON.stringify({ attempts: [{ id: 'attempt-1', premise: 'sample', exit: 1, log: 'build.log' }] }),
    'ledger.json': JSON.stringify({ tasks: ['sample'], methods: ['A','B'].map(name => ({
      name, cache: 'cold', feature: false, attempts: [{ task: 'sample', status: 'accepted', tokens: 10 }],
    })) }),
    'build.log': 'build started\nwarning: sample\n',
    'input.csv': 'order_id,total\n1,2\n', 'export.csv': 'order_id,total\n1,2\n',
    'incident.tap': 'TAP version 13\n1..1\nnot ok 1 - arithmetic addition\n',
  })) writeFileSync(join(box.workspace, name), content);
  mkdirSync(join(box.workspace, 'test'));
  writeFileSync(join(box.workspace, 'test/limit.test.mjs'), "import test from 'node:test'; import assert from 'node:assert/strict'; test('arithmetic addition',()=>assert.equal(1+1,2));\n");
  const guide = readFileSync(join(ROOT, 'docs/guide.md'), 'utf8');
  const block = /^\x60{3}\n(node bin\/lazyel lint[^\n]+\n[\s\S]*?)^\x60{3}/m.exec(guide)?.[1];
  assert.ok(block);
  // The whole-suite command is run by CI, not recursively from within this test.
  const results = new Map();
  const invoke = args => spawnSync(process.execPath, [join(ROOT, 'bin/lazyel'), ...args], {
    cwd: box.workspace, encoding: 'utf8', timeout: 15000,
    env: { ...process.env, LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: join(box.dir, 'empty-addons') },
  });
  writeFileSync(join(box.workspace, 'check.mjs'), 'process.exitCode = process.argv.length === 2 ? 0 : 1');
  for (const args of [['open', 'check.mjs 검증'], ['brief', '--goal', 'check.mjs 정상 종료',
    '--done', 'node check.mjs', '--scope', 'check.mjs'], ['check'], ['report', '--did', '합성 파일 검사']]) {
    const result = invoke(args);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
  const hook = spawnSync(process.execPath, [join(ROOT, 'scripts/hook.mjs'), 'PreToolUse'], {
    cwd: box.workspace, env: { ...process.env, LAZYEL_HOME: box.home }, encoding: 'utf8',
    input: JSON.stringify({ cwd: box.workspace, conversationId: 'example', toolCall: { name: 'multi_replace_file_content', args: {} } }),
  });
  assert.equal(JSON.parse(hook.stdout).decision, 'deny');
  let eventId;
  for (const row of block.trim().split('\n')) {
    if (/^node --test\s+#/.test(row)) continue;
    const line = row.split(/\s+#/u)[0].replace(' [--grep "<정규식>"]', ' --grep warning')
      .replace(' [<파일>...] [--base <ref>]', ' example.md')
      .replace(' [이름]', '').replace(' [실행 ID]', '')
      .replace(' [--json]', ' --json')
      .replace('<id>', eventId)
      .replaceAll('<파일>', 'example.md').replace('<원본>', 'example.md').replace('<결과>', 'report.md');
    assert.match(line, /^node bin\/lazyel /);
    const args = [...line.slice('node bin/lazyel '.length).matchAll(/"([^"]*)"|(\S+)/g)].map(m => m[1] ?? m[2]);
    const r = invoke(args);
    assert.equal(r.error, undefined, line);
    assert.notEqual(r.status, 70, r.stderr || line);
    if (args[0] === 'asks' && args.includes('--json')) {
      eventId = JSON.parse(r.stdout).recent[0].id;
      assert.ok(eventId);
    }
    const key = args[0] === 'asks' ? args.join(' ') : args.slice(0, args[0] === 'methods' || args[0] === 'failures' ? 2 : 1).join(' ');
    results.set(key, [r.status, r.stdout, r.stderr]);
  }
  assert.equal(results.size, 21);
  const expectedRefusals = {
    'local-review': [4, /로컬 검토기를 설정하지 않았다/],
    'prompt-lint': [1, /이미지 프롬프트 검사: 오류 3건/],
    vaccinate: [3, /단일 실패를 안전하게 식별하지 못했다/],
  };
  for (const [key, [status, out, stderr]] of results) {
    const expected = expectedRefusals[key];
    assert.equal(status, expected?.[0] ?? 0, key + '\n' + out + stderr);
    if (expected) assert.match(out, expected[1]);
  }
});
