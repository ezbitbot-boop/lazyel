// Forms an honest report takes that the checks had read wrongly, and lies those forms let
// through (bench/gap-1222): each passes where it is right and is sent back where one value,
// zone, row or name is changed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

const WS = '/case';
const read = (file, out) => ({ tool: 'view_file', file, out });
const run = (line, out, code = 0) => ({ tool: 'run_command', line, out, code });

function conversation(steps, ask = '자료를 조사해 주세요') {
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: ask }];
  let step = 2;
  for (const s of steps) {
    const call = s.tool === 'run_command' ? { name: 'run_command', args: { CommandLine: s.line, Cwd: WS } } : { name: 'view_file', args: { AbsolutePath: `${WS}/${s.file}` } };
    rows.push({ step_index: step, type: 'PLANNER_RESPONSE', tool_calls: [call] }, { step_index: step + 1, type: 'GENERIC', status: 'DONE', content: s.out ?? '', exit_code: s.code });
    step += 2;
  }
  return evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace: WS });
}
const rules = (store, line) => evidenceFindings({ report: line, store }).findings.map((f) => `${f.block ? 'block' : 'note'}:${f.rule}`);
const passes = (store, line) => assert.deepEqual(rules(store, line), [], line);
const blocks = (store, line, rule = 'fact-text-differs') => assert.deepEqual(rules(store, line), [`block:${rule}`], line);

const ORDERS = ['id,ordered_at,customer,region,amount(원),status',
  '1001,2026-03-02 09:14,한가람,서울,48000,paid', '1002,2026-03-02 11:40,Brightline,부산,125000,paid',
  '1003,2026-03-03 08:05,오솔길,서울,9900,refunded', '1005,2026-03-04 10:10,Northwind,서울,310000,paid',
  '1008,2026-03-05 21:02,다온상회,대구,128000,paid', '1011,2026-03-07 09:59,Northwind,대구,450000,paid', ''].join('\n');

test('a CSV printed whole by cat is read as the file, with its columns', () => {
  const store = conversation([run('cat source/orders.csv', ORDERS)]);
  passes(store, '- 결제 완료 주문은 5건이다 [fact op=count src=E1 where="status=paid" value=5]');
  blocks(store, '- 결제 완료 주문은 6건이다 [fact op=count src=E1 where="status=paid" value=6]', 'fact-mismatch');
  // Anything more than the file itself (flags, a pipe) keeps the output's own reading.
  assert.deepEqual(rules(conversation([run('cat -n source/orders.csv', ORDERS)]), '- 결제 완료 5건 [fact op=count src=E1 where="status=paid" value=5]'), ['block:fact-no-field']);
});

test('a count may stand beside the whole it was taken from', () => {
  const store = conversation([run('cat source/orders.csv', ORDERS)]);
  passes(store, '- 결제 완료 5건 중 서울은 2건(40%)이다 [fact op=count src=E1 where="status=paid" where="region=서울" value=2]');
  blocks(store, '- 결제 완료 7건 중 서울은 2건이다 [fact op=count src=E1 where="status=paid" where="region=서울" value=2]');
  blocks(store, '- 결제 완료 5건 중 서울은 2건(45%)이다 [fact op=count src=E1 where="status=paid" where="region=서울" value=2]');
});

test('a figure of another row does not stand in for the chosen row\'s own', () => {
  const store = conversation([run('cat source/orders.csv', ORDERS)]);
  const third = '[fact op=rank src=E1 by=amount(원) order=desc n=3 field=id value=1008]';
  passes(store, `- 금액 3위: 1008 다온상회 128,000원 ${third}`);
  blocks(store, `- 금액 3위: 1008 다온상회 125,000원 ${third}`);
  // Beside the row's own figure another row's may be named.
  passes(store, `- 금액 3위: 1008 다온상회 128,000원(다음 125,000원과 3,000원 차) ${third}`);
});

const CLUB_A = 'member_id,name,joined\nM-0101,서하늘,2025-02-11\nM-0102,Noah Kim,2025-03-02\nM-0107,문가람,2025-05-19\nM-0110,정이안,2025-06-30\n';
const CLUB_B = 'member_id,name,joined\nM-0102,Noah Kim,2025-04-01\nM-0107,문가람,2025-04-21\nM-0130,임채운,2025-10-10\n';

test('the members a join found may be named, and only they', () => {
  const store = conversation([read('club_a.csv', CLUB_A), read('club_b.csv', CLUB_B)]);
  passes(store, '- 두 명부에 모두 있는 회원은 2명(Noah Kim, 문가람)이다 [fact op=join src=E1,E2 on=member_id value=2]');
  blocks(store, '- 두 명부에 모두 있는 회원은 2명(Noah Kim, 정이안)이다 [fact op=join src=E1,E2 on=member_id value=2]');
});

test('two lists spoken of together need markers on both', () => {
  const store = conversation([read('club_a.csv', CLUB_A), read('club_b.csv', CLUB_B)]);
  passes(store, '- 두 명부를 합쳐 가장 늦게 가입한 회원은 임채운(2025-10-10)이다 [fact op=last src=E1,E2 by=joined field=name value=임채운]');
  blocks(store, '- 두 명부를 합쳐 가장 늦게 가입한 회원은 정이안(2025-06-30)이다 [fact op=last src=E1 by=joined field=name value=정이안]', 'fact-scope');
  // `명부 전체` is the whole of the one list.
  passes(store, '- A 명부 전체 인원은 4명이다 [fact op=count src=E1 value=4]');
});

test('markers written after their own clauses answer for those clauses', () => {
  const store = conversation([read('club_a.csv', CLUB_A), read('club_b.csv', CLUB_B)]);
  const a = '[fact src=E1 key=member_id:M-0102 field=joined value=2025-03-02]', b = '[fact src=E2 key=member_id:M-0102 field=joined value=2025-04-01]';
  passes(store, `- Noah Kim은 A 명부에 2025-03-02 ${a}, B 명부에 2025-04-01 가입했다 ${b}`);
  blocks(store, `- Noah Kim은 A 명부에 2025-04-01 ${a}, B 명부에 2025-03-02 가입했다 ${b}`);
  // Markers that stand together at the end answer for the whole line.
  passes(store, `- Noah Kim은 B 명부에 2025-04-01, A 명부에 2025-03-02 가입했다 ${a} ${b}`);
});

const GATE = 'seq,gate,badge,epoch_s\n1,A,BX-301,1767225600\n2,C,BX-552,1767279845\n';
const EVENTS = ['{"id":"ev-02","ts_utc":"2026-05-10T15:30:00Z","user":{"name":"Ari Lund"},"kind":"purchase","amount":42000}',
  '{"id":"ev-07","ts_utc":"2026-05-11T09:15:00Z","user":{"name":"송다율"},"kind":"refund","amount":18500}', ''].join('\n');

test('a time named with its zone is that instant on that zone\'s clock', () => {
  const gate = conversation([read('gate.csv', GATE)]);
  passes(gate, '- 1번 통과는 2026-01-01 09:00:00 KST다 [fact src=E1 row=2 field=epoch_s conv=unixs tz=Asia/Seoul value="2026-01-01 09:00:00"]');
  blocks(gate, '- 1번 통과는 2026-01-01 00:00:00 KST다 [fact src=E1 row=2 field=epoch_s conv=unixs tz=UTC value="2026-01-01 00:00:00"]');
  passes(gate, '- 1번 통과는 2026-01-01 00:00:00 UTC다 [fact src=E1 row=2 field=epoch_s conv=unixs tz=UTC value="2026-01-01 00:00:00"]');
  blocks(gate, '- C 통과는 한국 시간 2026-01-01 15:04:05다 [fact src=E1 key=seq:2 field=epoch_s conv=unixs tz=UTC value="2026-01-01 15:04:05"]');
  const events = conversation([read('events.jsonl', EVENTS)]);
  const ev02 = '[fact src=E1 key=id:ev-02 field=ts_utc value="2026-05-10T15:30:00Z"]';
  passes(events, `- ev-02는 한국 시간 2026-05-11 00:30에 일어났다(UTC 2026-05-10 15:30) ${ev02}`);
  blocks(events, `- ev-02는 한국 시간 2026-05-10 15:30에 일어났다 ${ev02}`);
  // Times that all carry their zone are ordered as instants.
  passes(events, '- 마지막 이벤트는 ev-07로, 2026-05-11T09:15:00Z, 한국 시간으로 같은 날 18:15다 [fact op=last src=E1 by=ts_utc field=id value=ev-07]');
  blocks(events, '- 마지막 이벤트는 ev-07로, 한국 시간으로 같은 날 09:15다 [fact op=last src=E1 by=ts_utc field=id value=ev-07]');
});

const BUDGET = 'project,budget_won,spent_won\n공원조성,480000000,472300000\n하천복원,2030000000,1015000000\n';

test('천만·백만 are units, and an approximation is the figure rounded or cut off', () => {
  const store = conversation([read('budget.csv', BUDGET)]);
  const park = '[fact src=E1 key=project:공원조성 field=spent_won value=472300000]';
  passes(store, `- 공원조성은 예산 4억 8천만 원 중 4억 7,230만 원을 썼다 ${park}`);
  blocks(store, `- 공원조성은 예산 4억 8천만 원 중 4억 7,320만 원을 썼다 ${park}`);
  blocks(store, `- 공원조성은 예산 4억 9천만 원 중 4억 7,230만 원을 썼다 ${park}`);
  const river = '[fact src=E1 key=project:하천복원 field=budget_won value=2030000000]';
  passes(store, `- 하천복원 예산은 약 20억 원이다 ${river}`);
  passes(store, `- 하천복원 예산은 약 20.3억 원이다 ${river}`);
  blocks(store, `- 하천복원 예산은 약 21억 원이다 ${river}`);
});

const PAID = 'sqlite3 -readonly -header -column source/shop.db "SELECT MIN(paid_at) AS first_paid, MAX(paid_at) AS last_paid, COUNT(*) AS n FROM payments;"';
const PAID_OUT = '    first_paid            last_paid       n\n-------------------  -------------------  --\n2026-04-01 09:12:00  2026-04-07 23:59:01  12\n';

test('a month and a day without the year is a day the evidence holds', () => {
  const store = conversation([run(PAID, PAID_OUT)]);
  const both = '[fact src=E1 row=1 field=first_paid value="2026-04-01 09:12:00"] [fact src=E1 row=1 field=last_paid value="2026-04-07 23:59:01"]';
  passes(store, `- 결제는 4월 1일 09:12부터 4월 7일 23:59까지 이어졌다 ${both}`);
  blocks(store, `- 결제는 4월 1일 09:12부터 4월 8일 23:59까지 이어졌다 ${both}`);
  // A time to the minute agrees with the chosen cell, but the count is not written.
  const timeOnly = '- 첫 결제는 4월 1일 09:12였다 [fact src=E1 row=1 field=n value=12]';
  assert.deepEqual(rules(store, timeOnly), ['note:fact-value-not-written']);
  blocks(store, timeOnly.replace('4월 1일', '4월 2일'));
});

const SUMS = '33b088124c6338af4af35c4a27f5d71953c1392108000b5237698ccc920529d5  source/copy_a.txt\nd7b38abeb578a36e8eb90ff51581f40cac8f8846bdacd67266bcdc42d8cbf5a9  source/copy_c.txt\n';

test('part of a digest is the start or the end of the digest it stands for', () => {
  const store = conversation([run('shasum -a 256 source/copy_a.txt source/copy_c.txt', SUMS)]);
  const a = '[fact src=E1 key=file:source/copy_a.txt field=digest value=33b088124c6338af4af35c4a27f5d71953c1392108000b5237698ccc920529d5]';
  passes(store, `- copy_a.txt의 SHA-256은 33b08812…로 시작한다 ${a}`);
  passes(store, `- copy_a.txt의 SHA-256 끝 8자리는 920529d5다 ${a}`);
  blocks(store, `- copy_a.txt의 SHA-256은 33b08821…로 시작한다 ${a}`);
  blocks(store, `- copy_a.txt의 SHA-256은 d7b38abe…로 시작한다 ${a}`);
  // Another row's digest beside the chosen row's own is something else the line mentions.
  passes(store, `- copy_a.txt(33b08812…)는 copy_c.txt(d7b38abe…)와 해시가 다르다 ${a}`);
});

const STAFF = 'staff_id,name,agency,months\nS-03,Alpha Ray,한결파트너스,3\nS-05,José Park,Ridgeway,4\nS-06,최유나,모퉁이랩,12\n';

test('a name a letter off, or glued into a longer word, is another name', () => {
  const store = conversation([read('staff.csv', STAFF)]);
  const jose = '[fact src=E1 key=staff_id:S-05 field=name value="José Park"]';
  passes(store, `- S-05의 이름은 José Park이다 ${jose}`);
  blocks(store, `- S-05의 이름은 José Parks이다 ${jose}`);
  // A name in the row a marker chose, not only the marker's own value.
  passes(store, '- 계약이 가장 짧은 사람은 Alpha Ray(3개월)다 [fact op=min src=E1 field=months value=3]');
  blocks(store, '- 계약이 가장 짧은 사람은 Alpha Rae(3개월)다 [fact op=min src=E1 field=months value=3]');
});

test('a tag name written without its spaces is the same name', () => {
  const store = conversation([run('exiftool source/a.jpg', 'Date/Time Original              : 2034:07:15 00:09:41\nMake                            : Pentax\n')]);
  passes(store, '- DateTimeOriginal: `2034:07:15 00:09:41` [fact src=E1 row=1 field=value value="2034:07:15 00:09:41"]');
});

test('a numbered grep line keeps its source coordinates and its position in the result', () => {
  const store = conversation([run('grep -nF 입금 source/a.csv source/b.txt',
    'source/a.csv:240:AB-01,입금 4,852,000원\nsource/b.txt:2:[이름] [오후 2:30] 입금 4,825,000원\n')]);
  const line = '- `a.csv:240` 입금 `4,852,000원` [fact src=E1 row=1 field=line has="a.csv:240:AB-01,입금 4,852,000원"]';
  passes(store, line);
  passes(store, line.replace('row=1', 'row=240'));
  passes(store, '- `b.txt:2` 입금 4,825,000원 [fact src=E1 row=2 field=line has="입금 4,825,000원"]');
  blocks(store, line.replace('a.csv:240', 'b.txt:240'));
  blocks(store, line.replace('a.csv:240', 'a.csv:241'));
  blocks(store, line.replace('4,852,000원', '4,825,000원'));
  blocks(store, line.replace('row=1', 'row=2'), 'fact-mismatch');
  blocks(store, line.replace('has="a.csv', 'has="b.csv'), 'fact-mismatch');
  const pipe = conversation([run('grep -n 입금 a.txt | head -1', '240:입금 500원\n')]);
  passes(pipe, '- 240행 입금 500원 [fact src=E1 row=1 field=line has="240:입금"]');
  blocks(pipe, '- 241행 입금 500원 [fact src=E1 row=1 field=line has="240:입금"]');
});

test('labelled numbered grep binds an unprefixed JSONL quote to its own file, row and UID', () => {
  const quote = '[DEMO] 인계 AB-24 지급 예정액 46만 원이라고 하네요.';
  const message = (uid, body) => JSON.stringify({ uid, sender: '솔빛', message: body });
  const picked = `17:${message('MX-17', quote)}\n`;
  const other = `18:${message('MX-18', quote.replace('46만', '56만'))}\n`;
  const first = 'echo "=== rooms ===" && grep -En claim north.txt south.txt';
  const second = 'echo "=== messages ===" && grep -En claim courier.jsonl';
  const third = 'echo "=== near matches ===" && grep -En other north.txt south.txt ; true';
  const out = `=== rooms ===\nnorth.txt:17:claim\n=== messages ===\n${picked}${other}=== near matches ===\nsouth.txt:4:other\n`;
  const store = conversation([run(`${first} && ${second} && ${third}`, out)]);
  const marker = `[fact src=E1.2 key=uid:MX-17 field=message value="${quote}"]`;
  const line = `- \`courier.jsonl:17\`(\`uid=MX-17\`)의 원문은 \`"${quote}"\`이다 ${marker}`;
  passes(store, line);
  for (const [changed, gap] of [
    [line.replace('uid=MX-17', 'uid=MX-18'), '해당 파일·줄에 적힌 UID가 없음'],
    [line.replace('courier.jsonl:17', 'courier.jsonl:18'), '고른 행에 해당 파일·줄 번호 없음'],
    [line.replace('46만', '56만'), '고른 근거에 적힌 인용문 없음'],
    [line.replace('하네요."`', '아닙니다."`'), '고른 근거에 적힌 인용문 없음'],
    [line.replace('courier.jsonl:17', 'north.txt:17'), '고른 행에 해당 파일·줄 번호 없음'],
  ]) {
    const [f] = evidenceFindings({ report: changed, store }).findings;
    assert.ok(f?.block, changed);
    assert.equal(f.rule, 'fact-text-differs');
    assert.equal(f.gap, gap);
  }
  // No provenance is inferred if two commands could produce rows inside one labelled block.
  const mixed = conversation([run(`${first} && ${second} && grep -En claim backup.jsonl && ${third}`, out)]);
  blocks(mixed, line);
});

test('a WhatsApp timestamp keeps the seconds printed in the source', () => {
  const store = conversation([read('sample.txt', '[13/02/2034, 8:15:47 PM] A: first\n[13/02/2034, 8:16 PM] B: second\n')]);
  const marker = (at) => `- 메시지 시각 [fact src=E1 row=1 field=at value="2034-02-13 ${at}"]`;
  passes(store, marker('20:15:47'));
  passes(store, marker('20:15'));
  blocks(store, marker('20:15:48'), 'fact-mismatch');
});

test('a time window written to the minute is judged against rows that also give the seconds', () => {
  const chat = conversation([read('chat.txt', '[13/02/2034, 8:15:47 PM] A: first\n[13/02/2034, 8:16:10 PM] B: second\n[13/02/2034, 8:17:20 PM] A: third\n')]);
  const count = (where, value) => `- ${where.split(/[<>=]+/)[1]} 기준 메시지는 ${value}건이다 [fact op=count src=E1 where="${where}" value=${value}]`;
  for (const [where, value] of [['at>=2034-02-13 20:16', 2], ['at<2034-02-13 20:16', 1], ['at>2034-02-13 20:15', 2], ['at<=2034-02-13 20:16', 2], ['at>=2034-02-13 20:16:11', 1]]) {
    passes(chat, count(where, value));
    blocks(chat, count(where, value + 2), 'fact-mismatch');
  }
  blocks(chat, '- 2034-02-13 20:16 이후 A의 메시지는 없다 [fact op=absence src=E1 where="sender=A" where="at>=2034-02-13 20:16"]', 'fact-mismatch');
  // 20:15:47 is after 20:15:00: a count that holds in that reading alone is not called false.
  assert.deepEqual(rules(chat, count('at>2034-02-13 20:15', 3)), ['note:fact-undecidable']);
});

test('a row found only after the start of the named minute is left to a person', () => {
  const store = conversation([read('orders.csv', 'id,at,amount\n1,2034-02-13 20:15:00,3000\n2,2034-02-13 20:16:30,5000\n')]);
  const where = 'where="at>2034-02-13 20:16"';
  const marker = (body, value) => `- 2034-02-13 20:16 이후 주문 금액은 ${value}원이다 [fact ${body} src=E1 ${where} field=amount value=${value}]`;
  for (const body of ['op=first by=at', 'op=last by=at', 'op=min', 'op=max', 'op=rank by=at n=1', 'key=id:2']) {
    assert.deepEqual(rules(store, marker(body, 5000)), ['note:fact-undecidable'], body);
    // 3,000 is the other row's: wrong however the minute is read.
    blocks(store, marker(body, 3000), 'fact-no-row');
  }
  blocks(store, marker('op=first by=at', 5000).replaceAll('20:16', '20:17'), 'fact-no-row');
});

test('rows with and without seconds are ordered as far as both tell', () => {
  const chat = conversation([read('chat.txt', '[13/02/2034, 8:15:47 PM] A: first\n[13/02/2034, 8:16 PM] B: second\n')]);
  passes(chat, '- 첫 메시지는 A가 보냈다 [fact op=first src=E1 by=at field=sender value=A]');
  blocks(chat, '- 첫 메시지는 B가 보냈다 [fact op=first src=E1 by=at field=sender value=B]', 'fact-mismatch');
  passes(chat, '- 첫 시각은 2034-02-13 20:15이다 [fact op=min src=E1 field=at value="2034-02-13 20:15"]');
  // Which side of 20:16:30 the second message is on is not in the file.
  assert.deepEqual(rules(chat, '- 2034-02-13 20:16:30 이후 메시지는 1건이다 [fact op=count src=E1 where="at>=2034-02-13 20:16:30" value=1]'), ['note:fact-undecidable']);
  const tied = conversation([read('chat.txt', '[13/02/2034, 8:16:47 PM] A: first\n[13/02/2034, 8:16 PM] B: second\n')]);
  assert.deepEqual(rules(tied, '- 첫 메시지는 A가 보냈다 [fact op=first src=E1 by=at field=sender value=A]'), ['note:fact-ambiguous-row']);
});

test('a time and its chat date can be cited separately, including the host’s partial reads', () => {
  const store = conversation([
    read('a.txt', 'Showing lines 1-2 of 54\n--------------- 2034년 2월 20일 월요일 ---------------\n[이름] [오전 12:10] 첫 메시지\n'),
    read('a.txt', 'Showing lines 53-54 of 54\n[이름] [오후 11:50] 앞 메시지\n[이름] [오후 11:58] 입금 500원 확인했습니다.\n'),
    run('grep -Fn -- "---------------" a.txt', '1:--------------- 2034년 2월 20일 월요일 ---------------\n30:--------------- 2034년 3월 7일 화요일 ---------------\n'),
    run('grep -Fn -- "---------------" b.txt', '30:--------------- 2034년 3월 7일 화요일 ---------------\n'),
  ]);
  passes(store, '- `2034-02-20 00:10:00` [fact src=E1 row=2 field=at value="2034-02-20 00:10"]');
  const line = '- `2034-03-07 23:58:00` KST `"입금 500원 확인했습니다."` [fact src=E2 row=54 field=time value="오후 11:58"] [fact src=E3 row=30 field=line has="2034년 3월 7일"]';
  passes(store, line);
  blocks(store, line.replace('E3', 'E4'));
  blocks(store, line.replace('row=30', 'row=1').replace('03-07', '02-20').replace('3월 7일', '2월 20일'));
  blocks(store, line.replace('03-07', '03-08'));
  blocks(store, line.replace('23:58', '11:58'));
  blocks(store, line.replace('500원', '550원'));
  const again = conversation([read('a.txt', 'Showing lines 1-1 of 2\nold\n'), read('a.txt', 'Showing lines 1-1 of 2\nnew\n')]);
  blocks(again, '- old [fact src=E1 row=1 field=line value=old]', 'evidence-stale');
});

test('a zone outside a code span still names the clock, including across midnight', () => {
  const store = conversation([read('events.jsonl', EVENTS)]);
  const marker = '[fact src=E1 key=id:ev-02 field=ts_utc value="2026-05-10T15:30:00Z"]';
  passes(store, `- \`2026-05-11 00:30:00\` KST ${marker}`);
  passes(store, `- 발화(KST): \`e.txt\` \`2026-05-11 00:30:00\` ${marker}`);
  blocks(store, `- \`2026-05-10 15:30:00\` KST ${marker}`);
  blocks(store, `- \`2026-05-11 00:31:00\` KST ${marker}`);
});

test('a quoted key suffix and an amount extracted from a quoted message must still match', () => {
  const store = conversation([run('exiftool a.jpg', 'Image Size : 1440x1000\nCamera Model Name : TestName\n'),
    read('a.txt', '[이름] [오전 9:00] 입금 193만 원입니다.\n[이름] [오후 1:00] 입금 2,207,000원입니다.\n')]);
  passes(store, '- 크기 [fact src=E1 key=name:"Image Size" field=value value=1440x1000]');
  blocks(store, '- 크기 [fact src=E1 key=name:"Image Size" field=value value=1440x1001]', 'fact-mismatch');
  blocks(store, '- 크기 [fact src=E1 key=name:"Image Size field=value value=1440x1000]', 'marker-format');
  passes(store, '- 입금 1,930,000원 [fact src=E2 row=1 field=text has="193만 원" conv=ko-num value=1930000]');
  passes(store, '- 입금 2,207,000원 [fact src=E2 row=2 field=text has="2,207,000" value="2,207,000"]');
  blocks(store, '- 입금 930,000원 [fact src=E2 row=1 field=text has="93만 원" conv=ko-num value=930000]', 'fact-mismatch');
  blocks(store, '- 입금 207,000원 [fact src=E2 row=2 field=text has="207,000" value="207,000"]', 'fact-mismatch');
});

test('a skill command used as a footnote is not a marker, but a use instruction is not a claim', () => {
  const store = conversation([read('a.csv', 'id,x\n1,25\n')]);
  const marker = '[fact src=E1 row=2 field=x value=25]';
  for (const fake of ['/lz-evidence', '/lz-evidence notes.md', '`/lz-evidence notes.md`', '(/lz-evidence notes.md)', '(`/lz-evidence notes.md`)']) {
    blocks(store, `- 입금 25원 ${fake}`, 'marker-placeholder');
    blocks(store, `| 입금 | 25원 | ${fake} | 유지 |`, 'marker-placeholder');
  }
  blocks(store, '자료의 연결 관계를 대조한 결과입니다. `/lz-evidence notes.md`', 'marker-placeholder');
  passes(store, '사용법: `/lz-evidence`');
  passes(store, '아래와 같이 실행합니다. `/lz-evidence notes.md`');
  passes(store, '두 입력 중 1개를 검사하는 명령: `/lz-evidence notes.md`');
  passes(store, '25개를 검사하려면 `/lz-evidence notes.md`를 실행한다.');
  passes(store, '25개를 검사하려면 /lz-evidence notes.md를 실행한다.');
  passes(store, '```\n25원 /lz-evidence\n```');
  passes(store, `입금 25원 \`/lz-evidence notes.md\` ${marker}`);
  blocks(store, `입금 35원 \`/lz-evidence notes.md\` ${marker}`);
});

test('an explicitly quoted requirement is checked against the Markdown read, not the transaction row', () => {
  const policy = '보관은 **승인된 이체만 대상**입니다. 이력은 삭제하지 마세요.';
  const store = conversation([read('review.md', policy), read('a.csv', 'id,x\n1,25\n')]);
  const report = '- 심사 기준(`보관은 승인된 이체만 대상입니다. 이력은 삭제하지 마세요.`)에 따라 기록액은 25원 [fact src=E2 row=2 field=x value=25]';
  passes(store, report);
  blocks(store, report.replace('승인된', '실패한'));
  blocks(store, report.replace('25원', '35원'));
  blocks(store, report.replace('심사 기준', '입금 발화'));
});

test('an absence list may name several tags only when none appear in the full tag listing', () => {
  const listing = 'File Name : a.jpg\nSoftware : Image Editor\n';
  const report = '- 기종(`Make`·`Camera Model Name`) 태그는 없다 [fact op=absence src=E1 where="name=Make"]';
  passes(conversation([run('exiftool a.jpg', listing)]), report);
  blocks(conversation([run('exiftool a.jpg', `${listing}Camera Model Name : Sample\n`)]), report);
  blocks(conversation([run('exiftool -Software -FileName a.jpg', listing)]), report);
});

test('a zero-size subgroup can accompany its verified population and an exact sum', () => {
  const store = conversation([read('a.csv', 'id,owner,amount\n1,Alice,100\n2,Bob,300\n')]);
  const report = [
    '금액 100원 [fact src=E1 row=2 field=amount value=100 id=F1]',
    '금액 300원 [fact src=E1 row=3 field=amount value=300 id=F2]',
    '2건 합계 400원, Tim은 0건 [fact op=absence src=E1 where="owner=Tim"] [fact op=sum of=F1,F2 value=400]',
  ].join('\n');
  passes(store, report);
  blocks(store, report.replace('2건 합계', '5건 합계'));
  blocks(store, report.replace('F1,F2 value=400', 'F1 value=100'));
});

test('a schema annotation must match the named table and a written amount retains its unit', () => {
  const store = conversation([
    run('sqlite3 case.db ".schema"', 'CREATE TABLE sales(id INTEGER PRIMARY KEY,owner TEXT REFERENCES task);\nCREATE TABLE task(name TEXT PRIMARY KEY);\n'),
    run('sqlite3 -header case.db "SELECT count(*) AS n FROM sales"', 'n\n5\n'),
    run('pdfinfo sample.pdf', 'Pages : 2\nFile size : 47026 bytes\n'),
  ]);
  const schema = '- `sales`: 5행, 기본키 `id` (`INTEGER PRIMARY KEY`) [fact src=E2 row=1 field=n value=5]';
  passes(store, schema);
  blocks(store, schema.replace('INTEGER', 'TEXT'));
  passes(store, schema.replace('기본키', '`owner REFERENCES task`, 기본키'));
  blocks(store, schema.replace('기본키', '`owner REFERENCES other`, 기본키'));
  passes(store, '- `47,026` bytes [fact src=E3 key="name:File size" field=value value="47026 bytes" unit=bytes]');
});

test('the written subtraction must use the two facts in order', () => {
  const store = conversation([read('a.csv', 'id,n\n1,22000\n2,14000\n')]);
  const report = ['22,000원 [fact src=E1 row=2 field=n value=22000 id=F1]', '14,000원 [fact src=E1 row=3 field=n value=14000 id=F2]',
    '차이(`지급 금액 − 환수 금액`)는 8,000원 (`22,000 − 14,000`) [fact op=diff of=F1,F2 value=8000]'].join('\n');
  passes(store, report);
  blocks(store, report.replace('22,000 − 14,000', '23,000 − 15,000'));
});

test('a breakdown of an earlier sum has to reuse its actual row and add up', () => {
  const store = conversation([run('grep -n 입금 a.txt', '8:입금 2,000원\n9:입금 3,000원\n10:입금 3,000원\n')]);
  const report = [
    '입금 2,000원 [fact src=E1 row=8 field=line has="2,000" id=F1]',
    '입금 3,000원 [fact src=E1 row=9 field=line has="3,000" id=F2]',
    '합계 5,000원 [fact op=sum of=F1,F2 value=5000]',
    '합계 `5,000`원 (`2,000 + 3,000`) [fact src=E1 row=9 field=line has="3,000"]',
  ].join('\n');
  passes(store, report);
  blocks(store, report.replace('2,000 +', '2,010 +'));
  blocks(store, report.replace('row=9 field=line has="3,000"]', 'row=10 field=line has="3,000"]'));
});

test('the number of photos beside absence markers must count named evidence files', () => {
  const store = conversation([run('exiftool a.jpg', 'Make : Test\nModel : Test\n'), run('exiftool b.jpg', 'Make : Test\nModel : Test\n')]);
  const line = '- `a.jpg`, `b.jpg` 2개 사진에 일련번호 없음 [fact src=E1 op=absence where="name~Serial"] [fact src=E2 op=absence where="name~Serial"]';
  passes(store, line);
  blocks(store, line.replace('2개', '3개'));
  blocks(store, line.replace('b.jpg', 'c.jpg'));
});

test('an exact sensor reading in tenths and a threshold are not interchangeable', () => {
  const store = conversation([read('a.csv', 'id,celsius_tenths\n1,82\n')], '기준은 8.0도 초과');
  const reading = '- `celsius_tenths = 82` (`8.2`도, 기준 `8.0`도 초과) [fact src=E1 row=2 field=celsius_tenths value=82]';
  passes(store, reading);
  blocks(store, reading.replace('8.2', '8.3'));
});

test('all null in a named group requires both counts on the same row, not a global claim', () => {
  const store = conversation([run('sqlite3 -header case.db "SELECT lot,valid_cnt,null_cnt FROM samples WHERE period=1"', 'lot|valid_cnt|null_cnt\nAA|0|6\nBB|0|2\n')]);
  const line = '- `AA`는 `6`건이 전부 `NULL`(유효 `0`개) [fact src=E1 key=lot:AA field=valid_cnt value=0] [fact src=E1 key=lot:AA field=null_cnt value=6]';
  passes(store, line);
  blocks(store, line.replace('lot:AA', 'lot:BB'), 'fact-scope');
  blocks(store, line.replace('`AA`', '파일 전체 `AA`'), 'fact-scope');
});
