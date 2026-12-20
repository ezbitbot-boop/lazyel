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

for (const [name, text] of [
  ['chat.txt', '[2025-03-04 09:31] 모래별: 안전, 확인\n[2025-03-05 09:32] 구름돌: 도착했어'],
  ['chat.csv', 'sent_at,author,body\n2025-03-04 09:31,모래별,"안전, 확인"\n2025-03-05 09:32,구름돌,도착했어'],
  ['chat.jsonl', '{"sender":"모래별","timestamp":"2025-03-04T09:31:00","message":"안전, 확인"}\n{"sender":"구름돌","timestamp":"2025-03-05T09:32:00","message":"도착했어"}'],
]) {
  test(`${name}: attribution, day, time and literal must have one common witness`, () => {
    const calls = [read(name, text)];
    assert.deepEqual(review(calls, '모래별은 2025-03-04 09:31에 “안전, 확인”이라고 말했다.'), []);
    for (const bad of ['구름돌은 09:31에 “안전, 확인”이라고 말했다.', '09:32 모래별: "안전, 확인"',
      '2025-03-05 모래별: “안전, 확인”', '모래별: "내일 만나"', '구름돌: “안전, 확인”']) {
      for (const report of [true, false]) assert.ok(review(calls, bad, undefined, { report }).includes('message-record'), bad);
    }
  });
}

test('display forms preserve the calendar, clock half, count and dimension in both directions', () => {
  for (const [given, same, falseClaim] of [
    ['입장 2026-04-25 14:06', '입장 04-25 오후 2시 6분', '입장 04-25 오전 2시 6분'],
    ['입장 2026년 4월 25일 오후 12:10', '입장 4월 25일 12:10', '입장 2025-04-25 12:10'],
    ['개장 04-25 오전 12시 05분', '개장 4월 25일 00:05', '개장 4월 25일 12:05'],
    ['신청 1,234건', '신청 천이백삼십사 개', '신청 천이백삼십오 개'],
    ['방문자 열두 명', '방문자 12명', '방문자 12원'],
    ['입금액 32,000원', '입금액 삼만 이천 원', '입금액 삼만 삼천 원'],
    ['취소 45개', '취소 45건', '취소 45명'],
    ['방문자 1,200명', '방문자 1200명', '방문자 1,201명'],
  ]) {
    const source = [read('record.txt', given)];
    assert.deepEqual(review(source, same), [], same);
    assert.ok(review(source, falseClaim).length, falseClaim);
  }
});

test('export date separators and localized timestamps retain the day and speaker', () => {
  const input = [read('room.txt', '----- 2026년 4월 25일 토요일 -----\n[별 모래] [오후 1:34] 점심 약속\n[솔하늘] [오전 1:34] 늦은 시간')];
  for (const good of ['4월 25일 13:34 별모래님: “점심 약속”', '별 모래 님이 오후 1시 34분에 “점심 약속”이라고 했다.']) {
    assert.deepEqual(review(input, good), [], good);
  }
  for (const bad of ['04-26 13:34 별모래님: “점심 약속”', '솔하늘: “점심 약속”', '오전 1:34 별 모래: “점심 약속”']) {
    assert.ok(review(input, bad).includes('message-record'), bad);
  }
});
