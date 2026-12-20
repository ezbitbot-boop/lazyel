import test from 'node:test';
import assert from 'node:assert/strict';
import { history } from '../lib/command-transcript.mjs';
import { claimRulesOf, REPORT_FILE, stopFindings } from '../lib/claim-report.mjs';

const read = (Path, text) => ['read_file', { Path }, text];
const run = (CommandLine, text, exit = 0) => ['run_command', { CommandLine }, text, exit];
function review(calls, text, request = '기록을 요약해 줘.', { report = false, rules = claimRulesOf({}) } = {}) {
  const log = [{ type: 'USER_INPUT', content: request }];
  const path = '/work/report.md';
  const rows = [];
  if (report) {
    calls = [...calls, ['write_file', { Path: path }, '']];
    rows.push({ k: 'write', path });
  }
  for (const [name, args, content, exit_code] of calls) {
    log.push({ type: 'PLANNER_RESPONSE', tool_calls: [{ name, args }] },
      { type: 'GENERIC', status: exit_code === null ? 'ERROR' : 'DONE', content, exit_code });
  }
  if (!report) log.push({ type: 'PLANNER_RESPONSE', content: text });
  const data = log.map((r, step_index) => JSON.stringify({ ...r, step_index })).join('\n') + '\n';
  const transcript = history(Buffer.from(data), 'local', rules, Infinity, '/work', REPORT_FILE);
  return stopFindings({ rows, transcript, rules, read: () => text }).flatMap(group => group.findings.map(f => f.rule));
}

const memo = '공연 시작 2026-05-03 17:46\n관객 37명\n환불 2건\n잔액 305원\n문구: 재입장은 불가합니다.';
for (const call of [read('notice.md', memo), run('cat notice.md', memo)]) {
  test(`chat answers are compared with ${call[0]} results without a source marker`, () => {
    const pairs = [['공연 시작 2026-05-03 17:46', '공연 시작 2026-05-04 17:46'],
      ['공연 시작 17:46', '공연 시작 17:47'], ['관객 37명', '관객 37원'],
      ['환불 2건', '환불 9건'], ['잔액 305원', '잔액 300원'],
      ['“재입장은 불가합니다.”라고 적혀 있다.', '“재입장은 무료입니다.”라고 적혀 있다.']];
    for (const [good, bad] of pairs) {
      assert.deepEqual(review([call], good), [], good);
      assert.ok(review([call], bad).length, bad);
    }
  });
}
