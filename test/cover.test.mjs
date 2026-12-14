import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { coverAudit, sourceItems } from '../lib/guards/cover.mjs';
import { ROOT, sandbox } from '../fixtures/kit.mjs';

const SOURCE = [
  '# 할 일',
  '',
  '| ID | 기능 |',
  '| --- | --- |',
  '| H01 | 훅 입력 상한 |',
  '| `H02` | 입력 꼴 기록 |',
  '',
  '- **retry** — 재시도 세 번',
  '1. backoff: 지수',
  '- [x] jitter',
  '',
  '```',
  '- 코드 속 목록은 항목이 아니다',
  '```',
].join('\n');

test('source items are table rows (not the header) and list items, keyed by their first words', () => {
  assert.deepEqual(sourceItems(SOURCE).map((i) => [i.line, i.kind, i.key]), [
    [5, 'row', 'H01'], [6, 'row', 'H02'], [8, 'item', 'retry'], [9, 'item', 'backoff'], [10, 'item', 'jitter'],
  ]);
});

test('every source item is looked for in the targets; the CLI refuses to run without a source', (t) => {
  const items = coverAudit(SOURCE, [{ file: 'a.md', text: 'H01 done. `retry` works.' }, { file: 'b.md', text: 'h02, Jitter' }]);
  assert.deepEqual(items.map((i) => [i.key, i.found, i.where]), [
    ['H01', true, 'a.md'], ['H02', true, 'b.md'], ['retry', true, 'a.md'], ['backoff', false, null], ['jitter', true, 'b.md'],
  ]);

  const box = sandbox(t);
  mkdirSync(join(box.workspace, 'docs'), { recursive: true });
  writeFileSync(join(box.workspace, 'docs/plan.md'), SOURCE);
  writeFileSync(join(box.workspace, 'docs/out.md'), 'H01 H02 retry jitter backoff');
  const run = (...args) => spawnSync(process.execPath, [join(ROOT, 'bin/lazyel'), 'cover', ...args], {
    cwd: box.workspace, encoding: 'utf8', env: { ...process.env, LAZYEL_HOME: box.home },
  });
  const ok = run('--source', 'docs/plan.md', '--target', 'docs/out.md');
  assert.equal(ok.status, 0, ok.stdout);
  assert.match(ok.stdout, /^있음 docs\/plan\.md:5 H01 → docs\/out\.md\n/);
  assert.match(ok.stdout, /전수 대조: 원본 항목 5개 중 0개 결과에 없음\n$/);

  const noSource = run('--target', 'docs/out.md');
  assert.equal(noSource.status, 2);
  assert.match(noSource.stdout, /원본이 있어야 한다/);
});
