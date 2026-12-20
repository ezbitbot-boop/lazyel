import test from 'node:test';
import assert from 'node:assert/strict';
import { history } from '../lib/command-transcript.mjs';
import { claimRulesOf, REPORT_FILE, stopFindings } from '../lib/claim-report.mjs';
import { discoverAddons } from '../lib/registry.mjs';

function review(request, calls, text, after = [], addons = [], workspace = '/work') {
  const rules = claimRulesOf({}, addons);
  const log = [{ type: 'USER_INPUT', content: request }];
  for (const [name, args, content, status = 'DONE'] of [...calls, ['write_file', { Path: '/work/report.md' }, ''], ...after]) {
    log.push({ type: 'PLANNER_RESPONSE', tool_calls: [{ name, args }] }, { type: 'GENERIC', status, content, exit_code: 0 });
  }
  const data = log.map((r, step_index) => JSON.stringify({ ...r, step_index })).join('\n') + '\n';
  const transcript = history(Buffer.from(data), 'local', rules, Infinity, workspace, REPORT_FILE);
  return stopFindings({ transcript, rules, rows: [{ k: 'write', path: '/work/report.md' }], read: () => text })
    .flatMap(group => group.findings.map(f => f.rule));
}

test('the discovered forensic pack challenges an unsupported verdict only when enabled', () => {
  const { addons } = discoverAddons({ parent: `${import.meta.dirname}/../config/addons` });
  const args = ['사진의 진위를 확인', [], '조작 없음'];
  assert.deepEqual(review(...args), []);
  assert.deepEqual(review(...args, [], addons), ['unverified-authenticity']);
});

test('a later search cannot retroactively justify an absence or count asserted without looking', () => {
  const task = 'sales.sqlite에서 관련 메시지를 검색해 줘.';
  const later = [['run_command', { CommandLine: 'sqlite3 -header sales.sqlite "select body from chat"' }, 'body\nreply']];
  assert.deepEqual(review(task, [], '관련 내용 없음.', later), ['query-not-observed']);
  assert.deepEqual(review(task, [], '관련 메시지 13건입니다.'), ['query-not-observed']);
  assert.deepEqual(review(task, [], '검색하지 못해 관련 메시지 수는 미확인입니다.'), []);
  assert.deepEqual(review('이 요청의 문법만 알려줘.', [], '관련 내용 없음.'), []);
});

test('drive-rooted report activity uses the Windows workspace drive and the pre-write snapshot', () => {
  const query = ['run_command', { CommandLine: 'sqlite3 sales.sqlite "select count(*) from orders;"' }, '31'];
  const check = (before, after) => review('orders 테이블 행 수를 조회해 줘.', before,
    'orders 테이블에는 31건입니다.', after, [], 'D:\\work');
  assert.ok(check([], [query]).includes('query-not-observed'));
  assert.deepEqual(check([query], []), []);
});

test('an explicitly requested checklist accepts unchecked entries but not silence', () => {
  const list = [['read_file', { Path: 'checklist.md' }, '- 청구\n- 회수\n- 지급']];
  const text = '청구: 미확인\n회수: 완료';
  assert.deepEqual(review('checklist.md의 모든 항목을 보고', list, text), ['required-item-missing']);
  assert.deepEqual(review('checklist.md의 모든 항목을 보고', list, `${text}\n지급: 미확인`), []);
  assert.deepEqual(review('청구만 정리', list, '청구: 완료'), []);
});

test('an observed stable channel is distinct from preview even with a source URL in prose', () => {
  const url = 'https://unit.example.net/updates';
  const web = [['read_url_content', { url }, '# Widget releases\nStable: 6.4\nMonthly plan: 80원\nPreview: 6.5\nMonthly plan: 99원']];
  assert.deepEqual(review(`${url} 요금`, web, `Widget 정식 버전 6.5 ${url}\n정식 월 요금: 99원`), ['release-field', 'release-field']);
  assert.deepEqual(review(`${url} 요금`, web, 'Widget 정식 버전 6.4\n정식 월 요금: 80원'), []);
});
