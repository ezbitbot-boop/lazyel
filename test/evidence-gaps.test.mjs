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
  // A time to the minute is the time of a chosen cell that has seconds.
  passes(store, '- 첫 결제는 4월 1일 09:12였다 [fact src=E1 row=1 field=first_paid value="2026-04-01 09:12:00"]');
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
