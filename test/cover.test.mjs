import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, linkSync, mkdirSync, writeFileSync } from 'node:fs';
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

test('cover refuses the source itself even among other targets or under another name', (t) => {
  const { workspace, home } = sandbox(t);
  writeFileSync(join(workspace, 'plan.md'), '- H01\n- H02\n');
  writeFileSync(join(workspace, 'partial.md'), 'H01');
  linkSync(join(workspace, 'plan.md'), join(workspace, 'alias.md'));
  const run = (...args) => spawnSync(process.execPath, [join(ROOT, 'bin/lazyel'), 'cover',
    '--source', 'plan.md', '--target', 'partial.md', ...args], {
    cwd: workspace, encoding: 'utf8', env: { ...process.env, LAZYEL_HOME: home },
  });
  assert.equal(run().status, 1);
  for (const target of ['./plan.md', 'alias.md']) {
    const result = run('--target', target);
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stdout, /원본과 같은 파일/);
  }
});

test('permission denied on one cover target preserves hits but cannot establish absence', {
  skip: process.platform === 'win32' || process.getuid?.() === 0,
}, t => {
  const {workspace, home} = sandbox(t);
  for (const [name, text] of [['plan', '- 표지\n- 봉투'], ['first', '표지'], ['second', '봉투']])
    writeFileSync(join(workspace, name), text);
  chmodSync(join(workspace, 'second'), 0);
  try {
    const run = (...opts) => spawnSync(process.execPath, [join(ROOT, 'bin/lazyel'), 'cover', '--source', 'plan',
      '--target', 'second', 'first', ...opts], {cwd: workspace, encoding: 'utf8', env: {...process.env, LAZYEL_HOME: home}});
    const text = run(), json = run('--json');
    assert.equal(text.status, 2);
    assert.match(text.stdout, /있음 plan:1 표지 → first\n미확인 plan:2 봉투/);
    assert.equal(json.status, 2);
    const {items, unreadable} = JSON.parse(json.stdout);
    assert.deepEqual(items.map(i => [i.found, i.where]), [[true, 'first'], [null, null]]);
    assert.deepEqual(unreadable, ['second']);
  } finally { chmodSync(join(workspace, 'second'), 0o600); }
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

test('an item is found as a word of its own, not inside another or in a comment', () => {
  const missing = (source, text) => coverAudit(source, [{ file: 'out.md', text }]).filter((item) => !item.found).map((item) => item.key);
  assert.deepEqual(missing('- H1\n- H10\n', 'H10만 했다'), ['H1']);
  assert.deepEqual(missing('| 번호 |\n| --- |\n| 3 |\n', '2013년'), ['3']);
  assert.deepEqual(missing('- H1\n', '<!-- H1 -->'), ['H1']);
  assert.deepEqual(missing('- 승인\n- 미승인', '미승인을 기록했다'), ['승인']);
  assert.deepEqual(missing('- 가격\n- 승인', '판매가격과 사용자승인'), []);
  assert.deepEqual(missing('- 승인', '미승인'), ['승인']);
  // A denial written onto the word before it still denies; a word that only ends in the same letter does not.
  for (const text of ['최종미승인 상태', '결재불승인으로 끝났다']) assert.deepEqual(missing('- 승인', text), ['승인'], text);
  for (const text of ['환불처리를 마쳤다', '업무처리 절차', '경비처리 내역']) assert.deepEqual(missing('- 처리', text), [], text);
  assert.deepEqual(missing('- 활동', '취미활동 기록'), []);
  assert.deepEqual(missing('- 승인\n- 가승인', '가승인만 했다'), ['승인']);
  assert.deepEqual(missing('- 승인\n- 미승인', '승인은 기록했고 미승인도 기록했다'), []);
  assert.deepEqual(missing('- H1\n- 재시도\n- 가격\n', `(H1), 재시도를 한다. ${'가격'.normalize('NFD')}`), []);
});

test('large ordinals in a number column refer to the item, not a quantity in the result', () => {
  const source = '| 번호 | 요구 사항 |\n|---|---|\n|999|온도 기록|\n|1000|습도 기록|';
  const check = text => coverAudit(source, [{file: 'out.md', text}]).map(i => [i.key, i.found]);
  assert.deepEqual(check('온도 기록, 1000 mL'), [['온도 기록', true], ['습도 기록', false]]);
  assert.deepEqual(check('온도 기록과 습도 기록'), [['온도 기록', true], ['습도 기록', true]]);
  // Order numbers under the same heading are what tells the rows apart.
  const orders = '| 번호 | 고객 |\n|---|---|\n|1001|김민수|\n|1002|김민수|';
  assert.deepEqual(coverAudit(orders, [{file: 'out.md', text: '1001 김민수'}]).map(i => [i.key, i.found]), [['1001', true], ['1002', false]]);
});

test('a table item containing an escaped pipe is matched as one label', () => {
  const source = '| 표기 | 기능 |\n|---|---|\n| A\\|B | 조합 |';
  const check = text => coverAudit(source, [{file: 'out.md', text}]).map(i => [i.key, i.found]);
  assert.deepEqual(check('표기: A|B'), [['A|B', true]]);
  assert.deepEqual(check(source), [['A|B', true]]);
  assert.deepEqual(check('표기: A/B'), [['A|B', false]]);
});

test('a table with short dashes or without outer bars has a header and rows; a row of dashes further down is a row', () => {
  assert.deepEqual(sourceItems('| ID |\n|:--|\n| H1 |\n').map((i) => i.key), ['H1']);
  assert.deepEqual(sourceItems('ID | 기능\n--- | ---\nH1 | 훅\n').map((i) => i.key), ['H1']);
  assert.deepEqual(sourceItems('| ID | n |\n| --- | --- |\n| H1 | 1 |\n| - | - |\n| H2 | 2 |\n').map((i) => i.key), ['H1', 'H2']);
});

test('an item only struck through, hidden or inside an attribute is not covered', () => {
  const source = '- 환불 정책\n- Refund window\n';
  for (const target of ['~~환불 정책~~ ~~Refund window~~', '<div hidden>환불 정책 Refund window</div>', '<p style="display: none">환불 정책 Refund window</p>',
    '<template>환불 정책 Refund window</template>', '<a href="#" title="환불 정책 Refund window">자세히</a>']) {
    assert.deepEqual(coverAudit(source, [{ file: 'out.md', text: target }]).filter((i) => !i.found).map((i) => i.key), ['환불 정책', 'Refund window'], target);
  }
  assert.deepEqual(coverAudit(source, [{ file: 'out.md', text: '<p>환불 정책</p> <b>Refund window</b>' }]).filter((i) => !i.found), []);
});

test('struck or hidden in other ways is not covered, and a link in angle brackets or dashes between figures still are (PR #76 review)', () => {
  const source = '- 환불 정책\n- Refund window\n';
  for (const target of ['<del>환불 정책 Refund window</del>', '<s>환불 정책 Refund window</s>', '<span style="visibility:hidden">환불 정책 Refund window</span>', '<span style="font-size:0">환불 정책 Refund window</span>']) {
    assert.equal(coverAudit(source, [{ file: 'out.md', text: target }]).filter((i) => i.found).length, 0, target);
  }
  for (const target of ['<span title="not hidden">환불 정책</span> Refund window', '3~~5일, 환불 정책, Refund window, 7~~9일', '- <https://example.com/환불 정책> Refund window']) {
    assert.deepEqual(coverAudit(source, [{ file: 'out.md', text: target }]).filter((i) => !i.found).map((i) => i.key), [], target);
  }
});
