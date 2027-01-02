// What two blind reviewers got past the check, each beside the true line it must still pass.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conversation, judge, read, run, write } from '../bench/blind-1222/lib.mjs';
import { evidenceFindings } from '../lib/evidence/check.mjs';

const verdict = (steps, line) => judge(conversation(steps, '정리해 줘'), line, line.split('\n').length);
const passes = (steps, line) => assert.equal(verdict(steps, line), 'verified', line);
const blocks = (steps, line) => assert.match(verdict(steps, line), /^block/, line);
const notVerified = (steps, line) => assert.match(verdict(steps, line), /^(?:block|note)/, line);

const TX = 'id,from,to,amount\n1,A-2210,B-7001,96000\n2,A-2210,B-7002,1200000\n3,C-3300,B-7001,45000\n';
const tx = [read('tx.csv', TX)];
const TWO = '[fact src=E1 key=id:2 field=amount value=1200000]';

test('a name of another row with its particle attached, or another row number, is not verified', () => {
  passes(tx, `- 2번 이체 1,200,000원은 B-7002로 갔다. ${TWO}`);
  notVerified(tx, `- 2번 이체 1,200,000원은 B-7001로 갔다. ${TWO}`);
  passes(tx, `- 2번 이체는 1,200,000원이다. ${TWO}`);
  notVerified(tx, `- 3번 이체는 1,200,000원이다. ${TWO}`);
  // `3번` may be how many times as well.
  const visits = [read('v.csv', 'id,name,visits\n3,박도현,5\n7,오태민,3\n')];
  for (const line of ['오태민은 3번 방문했다', '7번 오태민은 모두 3번 이체했다', '오태민의 방문은 3번이다']) passes(visits, `- ${line} [fact src=E1 key=id:7 field=visits value=3]`);
});

test('two rows told under each other’s number are not verified', () => {
  const both = '[fact src=E1 key=id:1 field=amount value=96000] [fact src=E1 key=id:2 field=amount value=1200000]';
  passes(tx, `- 1번은 96,000원, 2번은 1,200,000원이다. ${both}`);
  notVerified(tx, `- 1번은 1,200,000원, 2번은 96,000원이다. ${both}`);
});

test('the header line of SELECT * is not a row', () => {
  const rows = [run('sqlite3 -header -csv c.db "SELECT * FROM l;"', 'id,u\n1,kim\n2,lee\n3,kim\n')];
  passes(rows, '- 로그인 기록은 총 3건이다. [fact op=count src=E1 value=3]');
  blocks(rows, '- 로그인 기록은 총 4건이다. [fact op=count src=E1 value=4]');
});

test('a value the line does not write, or a currency nothing shows, is not verified', () => {
  const orders = [read('orders.csv', 'id,status,amount\n1003,refunded,48000\n1004,paid,9900\n')];
  const status = '[fact src=E1 key=id:1003 field=status value=refunded]', amount = '[fact src=E1 key=id:1003 field=amount value=48000]';
  passes(orders, `- 1003번 주문의 상태는 refunded이다. ${status}`);
  notVerified(orders, `- 1003번 주문의 상태는 결제 완료다. ${status}`);
  passes(orders, `- 1003번 주문의 금액은 48,000원이다. ${amount}`);
  notVerified(orders, `- 1003번 주문의 금액은 48,000달러이다. ${amount}`);
});

test('the half of the day and the zone a line names are checked', () => {
  const chat = [read('chat.txt', '--------------- 2026년 11월 3일 화요일 ---------------\n[오태민] [오전 9:03] 네 11시에 도착합니다\n[박도현] [오전 10:00] 확인했습니다\n')];
  passes(chat, '- 오태민은 오전 9:03에 답했다. [fact src=E1 row=2 field=time value="오전 9:03"]');
  blocks(chat, '- 오태민은 오후 9:03에 답했다. [fact src=E1 row=2 field=time value="오전 9:03"]');
  notVerified(chat, '- 박도현은 오후 10시에 확인했다. [fact src=E1 row=3 field=time value="오전 10:00"]');
  const log = [read('ev.jsonl', '{"id":4,"ts":"2026-05-11T01:00:00Z","user":"kim"}\n')];
  notVerified(log, '- 삭제는 한국 시간 5월 11일 오전 1시에 있었다. [fact src=E1 key=id:4 field=ts value="2026-05-11T01:00:00Z"]');
  blocks(log, '- 삭제는 한국 시간 5월 11일 오전 01:00에 있었다. [fact src=E1 key=id:4 field=ts value="2026-05-11T01:00:00Z"]');
});

test('metadata does not prove an edit, and its tag and unit are the ones the row has', () => {
  const photo = [run('exiftool i.jpg', 'File Name                       : i.jpg\nFile Size                       : 2.4 MB\nSoftware                        : Adobe Photoshop 25.1\nCreate Date                     : 2026:11:03 14:22:10\nModify Date                     : 2026:11:05 09:30:44\n')];
  blocks(photo, '- 이 사진은 편집되었다. [fact src=E1 key=name:Software field=value value="Adobe Photoshop 25.1"]');
  assert.doesNotMatch(verdict(photo, '- 사진이 편집되었다면 Modify Date가 바뀐다.'), /^block/);
  passes(photo, '- 파일 크기는 2.4 MB이다. [fact src=E1 key="name:File Size" field=value value="2.4 MB"]');
  blocks(photo, '- 파일 크기는 2.4 GB이다. [fact src=E1 key="name:File Size" field=value value="2.4 MB"]');
  passes(photo, '- Modify Date는 2026-11-05 09:30:44이다. [fact src=E1 key="name:Modify Date" field=value value="2026:11:05 09:30:44"]');
  notVerified(photo, '- Create Date는 2026-11-05 09:30:44이다. [fact src=E1 key="name:Modify Date" field=value value="2026:11:05 09:30:44"]');
});

test('a line may name another tag of the same photo, to deny it or with its own time', () => {
  const photo = [run('exiftool i.jpg', 'File Name                       : i.jpg\nModify Date                     : 2026:03:04 11:02:40\nDate/Time Original              : 2026:03:02 14:20:11\nCreate Date                     : 2026:03:02 14:20:13\n')];
  const shot = '[fact src=E1 key="name:Date/Time Original" field=value value="2026:03:02 14:20:11"]';
  for (const line of ['촬영 시각은 2026-03-02 14:20:11이다 (Create Date 아님)', '촬영 시각은 2026-03-02 14:20:11이고 Create Date에는 14:20:13으로 적혀 있다', 'The shutter time is 2026-03-02 14:20:11; Modify Date was not used here.']) {
    assert.match(verdict(photo, `- ${line} ${shot}`), /^note/, line);
  }
  for (const line of ['Create Date는 2026-03-02 14:20:11이다', '촬영 시각은 2026-03-02 14:20:11이고 Create Date에는 14:20:31로 적혀 있다', '촬영 시각은 2026-03-02 14:20:13이다 (Create Date 아님)', '촬영 시각은 2026-03-02 14:20:13이고 Create Date에는 14:20:13으로 적혀 있다',
    '촬영 시각은 2026-03-02 14:20:11이고 Modify Date에는 14:20:13으로 적혀 있다']) blocks(photo, `- ${line} ${shot}`);
});

test('digests called all different or the same are compared', () => {
  const [a, c] = ['5'.repeat(63) + 'a', '6'.repeat(63) + 'b'];
  const sums = (...of) => [run('shasum -a 256 a.pdf b.pdf c.pdf', of.map((d, i) => `${d}  ${'abc'[i]}.pdf\n`).join(''))];
  notVerified(sums(a, a, c), '- 세 파일의 SHA-256 값은 3개로 모두 다르다. [fact op=count src=E1 value=3]');
  blocks(sums(a, a, c), `- a.pdf와 c.pdf는 바이트가 동일하다. [fact src=E1 row=1 field=digest value=${a}]`);
  assert.doesNotMatch(verdict(sums(a, a, c), `- a.pdf와 b.pdf는 바이트가 동일하다. [fact src=E1 row=1 field=digest value=${a}]`), /^block/);
});

const REVIEWED = /^note:fact-(?:readings-differ|unit-unbound)/;
const doubted = (steps, line) => assert.match(verdict(steps, line), REVIEWED, line);

// Not taken for a misstatement, whether or not every word of it could be tied to the marker.
const honest = (steps, line) => assert.match(verdict(steps, line), /^(?:verified|note:fact-text-differs)$/, line);

test('words turned round from what the message says are left for a person', () => {
  const room = [read('room.txt', '[노건우] [오후 2:14] 하자 접수 7건 중 5건 처리했습니다\n[배도윤] [오후 2:20] 기계실 누수 없음\n[박도현] [오후 3:01] 밀가루 20kg 12포 도착\n[임세아] [오후 3:30] 시험 운전 40분 정상\n')];
  const at = (row, has) => `[fact src=E1 row=${row} field=text has="${has}"]`;
  honest(room, `- 노건우는 하자 접수 7건 중 5건을 처리했다고 했다. ${at(1, '7건 중 5건 처리')}`);
  doubted(room, `- 노건우는 하자 접수 7건을 모두 처리했다고 했다. ${at(1, '7건 중 5건 처리')}`);
  honest(room, `- 배도윤은 기계실에 누수가 없다고 했다. ${at(2, '기계실 누수 없음')}`);
  doubted(room, `- 배도윤은 기계실에서 누수가 발견됐다고 했다. ${at(2, '기계실 누수 없음')}`);
  honest(room, `- 박도현은 20kg 밀가루 12포가 도착했다고 했다. ${at(3, '밀가루 20kg 12포')}`);
  doubted(room, `- 박도현은 12kg 밀가루 20포가 도착했다고 했다. ${at(3, '밀가루 20kg 12포')}`);
  honest(room, `- 임세아는 시험 운전 40분이 정상이었다고 했다. ${at(4, '시험 운전 40분 정상')}`);
});

test('a figure in another unit or scale than its column is left for a person', () => {
  const jobs = [read('jobs.csv', 'id,minutes,size,amount\n1,340,2411724,48000\n2,48,1024,9900\n')];
  const get = (field, value) => `[fact src=E1 key=id:1 field=${field} value=${value}]`;
  passes(jobs, `- 1번 작업은 340분 걸렸다. ${get('minutes', 340)}`);
  honest(jobs, `- 1번 작업은 5시간 40분 걸렸다. ${get('minutes', 340)}`);
  passes(jobs, `- Job 1 took 340 minutes. ${get('minutes', 340)}`);
  doubted(jobs, `- Job 1 took 340 hours. ${get('minutes', 340)}`);
  passes(jobs, `- 1번 작업의 크기는 2,411,724바이트다. ${get('size', 2411724)}`);
  doubted(jobs, `- 1번 작업의 크기는 2,411,724KB다. ${get('size', 2411724)}`);
  passes(jobs, `- 1번 작업의 비용은 4만 8천 원이다. ${get('amount', 48000)}`);
  doubted(jobs, `- 1번 작업의 비용은 48,000만 원이다. ${get('amount', 48000)}`);
});

test('the largest of all is not verified by a part of the rows, and is by ORDER BY … LIMIT 1', () => {
  const line = '- 가장 큰 이체는 45,000원이다. [fact src=E1 row=1 field=amount value=45000]';
  doubted([run('sqlite3 -header -csv pay.db "SELECT id, amount FROM t LIMIT 3"', 'id,amount\n1,45000\n2,9900\n3,1200\n')], line);
  passes([run('sqlite3 -header -csv pay.db "SELECT id, amount FROM t ORDER BY amount DESC LIMIT 1"', 'id,amount\n1,45000\n')], line);
});

test('what the second round of reviewing broke: true lines beside the false ones', () => {
  const rooms = [read('자재팀.txt', '선급금 얘기\n다른 얘기\n'), read('현장방.txt', '[오태민] [오전 9:00] 선급금 1\n[박도현] [오전 9:10] 선급금 2\n[박도현] [오전 9:12] 네\n')];
  const two = '[fact op=count src=E2 where="text~선급금" value=2]';
  passes(rooms, `- 현장방의 선급금 언급 2건은 날짜가 서로 다르다 ${two}`);
  passes(rooms, `- 두 방은 말투가 서로 다르지만 현장방의 선급금 언급은 2건이다 ${two}`);
  for (const line of ['두 대화를 통틀어 선급금 언급은 2건이다', '선급금 언급은 통틀어 두 방에서 2건이다']) blocks(rooms, `- ${line} ${two}`);

  const photo = [run('exiftool i.jpg', 'File Name                       : i.jpg\nCreate Date                     : 2026:03:30 14:22:10\nModify Date                     : 2026:04:01 18:20:11\n')];
  const changed = '[fact src=E1 key="name:Modify Date" field=value value="2026:04:01 18:20:11"]';
  for (const line of ['수정 시각(2026:04:01 18:20:11)이 Create Date보다 늦다', '2026-04-01 18:20:11에 수정되어 Create Date와 다르다']) assert.doesNotMatch(verdict(photo, `- ${line} ${changed}`), /^block/, line);

  const sums = [run('shasum -a 256 a.pdf c.pdf', `${'5'.repeat(64)}  a.pdf\n${'6'.repeat(64)}  c.pdf\n`)];
  for (const line of ['- 해시로 비교했다면, c.pdf는 조작되었다.', '- 해시만 본다면 a.pdf는 원본이다.']) blocks(sums, line);
  assert.doesNotMatch(verdict(sums, '- c.pdf가 조작되었다면 해시가 달라진다.'), /^block/);
});

test('a long word on a verified line does not use up the time of the lines after it', () => {
  const orders = [read('orders.csv', 'id,status,amount\n1003,refunded,42000\n')];
  const text = `- 그림 data:image/png;base64,${'iVBORwaKGgoAAA'.repeat(2000)} 상태는 refunded [fact src=E1 key=id:1003 field=status value=refunded]\n- 1003번 금액은 99원이다 [fact src=E1 key=id:1003 field=amount value=42000]`;
  const started = Date.now();
  blocks(orders, text);
  assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
});

test('a copy of what the conversation wrote, and a constant in a subquery, are its own input', () => {
  const line = (e) => `- 2번 이체는 999,000원이다. [fact src=${e} key=id:2 field=amount value=999000]`;
  const own = 'id,amount\n2,999000\n', out = 'id  amount\n--  ------\n2   999000\n';
  blocks([write('a.csv', own), run('cp a.csv d/', ''), run('cat d/a.csv', own)], line('E2'));
  blocks([write('w/a.csv', own), run('cp -R w v', ''), read('v/a.csv', own)], line('E2'));
  const query = (sql) => [run(`sqlite3 -header -column c.db "${sql}"`, out)];
  blocks(query('SELECT id, (SELECT 999000) AS amount FROM l WHERE id=2'), line('E1'));
  passes(query('SELECT id, amount FROM l WHERE id=2'), line('E1'));
});

test('the largest is not told by a part of the rows, however the figure is written', () => {
  const orders = [run('head -3 orders.csv', 'id,name,amount\n1001,한가람,48000\n1005,Northwind,310000\n')];
  for (const line of ['가장 큰 주문은 Northwind로, 금액은 310,000원이다', '가장 큰 주문은 Northwind의 31만 원이다', '310,000원으로 Northwind가 가장 크다', '최고액 주문은 1005번, 310,000원이다', '상위 3곳 가운데 최고액 주문은 오래 거래해 온 해외 고객사 Northwind의 310,000원이다', '주문 3건, 최고액 주문은 오래 거래해 온 멀리 떨어진 해외의 큰 고객사로 알려진 바로 그 회사 Northwind의 310,000원이다', '최고액은 3건 중 Northwind의 310,000원이다']) notVerified(orders, `- ${line} [fact src=E1 key=id:1005 field=amount value=310000]`);
  const lots = [run('sqlite3 -header -csv a.db "SELECT lot, valid, top FROM temps WHERE valid > 1"', 'lot,valid,top\nQA-19,5,82\nQA-81,2,80\n')];
  passes(lots, '- QA-19: 유효 5건, 최고 82 [fact src=E1 key=lot:QA-19 field=valid value=5]');
});

// bench/blind-1224: written by a reviewer who read the code and ran nothing.
for (const [part, most] of [['', 38], ['-b', 8]]) test(`blind-1224${part}: true lines are not sent back, and few false ones are called verified`, async () => {
  const { ASK, EV } = await import(`../bench/blind-1224/evidence${part}.mjs`), { cases } = await import(`../bench/blind-1224/cases${part}.mjs`);
  const verdictOf = ([name, line]) => {
    const text = line.startsWith('[fact-table') ? line : `- ${line}`, got = text.split('\n').map((_, i) => judge(conversation(EV[name], ASK[name]), text, i + 1));
    return got.find((v) => v.startsWith('block')) ?? got.find((v) => v.startsWith('note')) ?? got.find((v) => v === 'verified') ?? 'none';
  };
  // Known: the time of one tag beside the name of another; a figure of another row in brackets.
  const sentBack = cases.filter((c) => c[2] === 'T' && verdictOf(c).startsWith('block')).map((c) => c[1]);
  assert.deepEqual(sentBack.filter((line) => !/Create Date|Modify Date|\(510kg\)보다/.test(line)), []);
  const passed = cases.filter((c) => c[2] === 'F' && verdictOf(c) === 'verified');
  assert.ok(passed.length <= most, `${passed.length} false lines called verified`);
});

test('evidence of a forgery said to be found is a verdict, and a case supposed is none', () => {
  const sums = [run('shasum -a 256 a.pdf', `${'5'.repeat(64)}  a.pdf\n`)];
  blocks(sums, '- 문서가 위조되었다는 증거가 확인됐다.');
  blocks(sums, '- 이 문서는 위조되었다 그렇다면 원본이 따로 있다.');
  for (const line of ['- 문서가 위조되었다는 증거는 없다.', '- 문서가 위조되었다면 해시가 달라진다.']) assert.doesNotMatch(verdict(sums, line), /^block/, line);
});

// Ways real reports write a true line, which the second reading once took for another row's.
test('a row told whole stays verified: the last of several, other rows beside it, its heading above', () => {
  const query = 'sqlite3 -header -csv a.db "SELECT seq, lot, decided, verdict, award FROM reviews WHERE lot=\'QA-31\' ORDER BY seq"';
  const rows = [run(query, 'seq,lot,decided,verdict,award\n517,QA-31,2033-02-24 19:44:00,승인,3065000\n518,QA-31,2033-02-24 19:44:00,반려,0\n')];
  const at = (seq, field, value) => `[fact src=E1 key=seq:${seq} field=${field} value=${value}]`;
  passes(rows, `- \`QA-31\` 첫 심사는 \`seq=517\`(\`2033-02-24 19:44:00\`), \`승인\` 3,065,000원이다 ${at(517, 'award', 3065000)}`);
  passes(rows, `- \`QA-31\`: 같은 시각에 \`seq=517\`(\`승인\`, \`3,065,000\`)과 \`seq=518\`(\`반려\`, \`0\`)이 기록됨. \`seq\`가 큰 \`seq=518\`(\`반려\`)이 최종 심사다. ${at(518, 'verdict', '반려')}`);
  passes(rows, `- QA-31\n  - \`seq=518\` | \`반려\` ${at(518, 'lot', 'QA-31')} ${at(518, 'verdict', '반려')}`);
  notVerified(rows, `- \`seq=518\`은 \`승인\`이다 ${at(518, 'verdict', '반려')}`);
  // A letter off is no other row, and the largest is not told by a part of the rows.
  const orders = [run('head -3 orders.csv', 'id,name,amount\n1001,한가람,48000\n1005,Northwind,310000\n')], order = (id, value) => `[fact src=E1 key=id:${id} field=amount value=${value}]`;
  doubted(orders, `- 한기람(1001번) 주문: 48,000원 ${order(1001, 48000)}`);
  doubted(orders, `- 가장 큰 주문은 Northwind의 310,000원이다 ${order(1005, 310000)}`);
  passes(orders, `- 한가람(1001번) 주문: 48,000원 ${order(1001, 48000)}`);
  doubted(rows, `- \`seq=517\` \`승인\` 3,065,000만 원이다 ${at(517, 'verdict', '승인')}`);
  const photo = [run('exiftool a.jpg', 'Make                            : Ternplate-Z\nCamera Model Name               : Fenn-V\n')];
  passes(photo, '- Make(제조사): `Ternplate-Z` [fact src=E1 key="name:Make" field=value value="Ternplate-Z"]');
});

test('a table column the marker leaves out is not verified with the rest of the row', () => {
  const rows = [read('s.csv', 'branch,amount\n강남,100\n서초,200\n')];
  const table = (head, lines, cols) => { const text = [head, head.replace(/[^|]+/g, '---'), ...lines, `[fact-table src=E1 cols=${cols}]`].join('\n'); return judge(conversation(rows, '정리해 줘'), text).slice(2, 4); };
  assert.deepEqual(table('| 지점 | 금액 | 비고 |', ['| 강남 | 200 | 999 |', '| 서초 | 100 | 7 |'], '-,amount'), Array(2).fill('note:fact-readings-differ'));
  assert.deepEqual(table('| 지점 | 금액 |', ['| 강남 | 200 |', '| 서초 | 100 |'], '-,-'), ['none', 'none']);
  for (const [head, lines, cols] of [['| 번호 | 지점 | 금액 |', ['| 1 | 서초 | 200 |', '| 2 | 강남 | 100 |'], '-,branch,amount'], ['| 지점 | 금액 | 비고 |', ['| 강남 | 100 | 확인 필요 |', '| 서초 | 200 | - |'], 'branch,amount,-']]) assert.deepEqual(table(head, lines, cols), ['verified', 'verified'], cols);
  // The first line fits both rows, the second only the one the first would have taken.
  const hours = [read('t.csv', 'ts,amount\n2026-11-03 09:00,100\n2026-11-03 10:00,100\n')];
  assert.deepEqual(judge(conversation(hours, '정리해 줘'), '| 때 | 금액 |\n|---|---|\n| 2026-11-03 | 100 |\n| 2026-11-03 09:00 | 100 |\n[fact-table src=E1 cols=ts,amount]').slice(2, 4), ['verified', 'verified']);
});

test('a line under the query it quotes is verified only by the row of the name it gives', () => {
  const sql = 'SELECT from_acct, SUM(amount) FROM tx GROUP BY from_acct';
  const under = (line) => judge(conversation([run(`sqlite3 t.db "${sql}"`, 'A-2210|500000\nB-1|300000\n')], '정리해 줘'), ['## 합계', '```sql', sql, '```', line].join('\n'), 5);
  assert.equal(under('- A-2210 합계는 500,000원, B-1은 300,000원이다'), 'verified');
  assert.equal(under('- A-2210 합계는 300,000원이다'), 'note:unmarked-value');
  assert.equal(under('- 가장 많이 보낸 계좌는 B-1이다'), 'none');
});

test('true lines that were sent back: a whole beside a top row, a search that found none, an edited file, a comparison', () => {
  const top = [run('sqlite3 -header -column t.db "SELECT COUNT(*) AS n FROM tx"', 'n   \n----\n1000\n'), run('sqlite3 -header -column t.db "SELECT id,amount FROM tx ORDER BY amount DESC LIMIT 3"', 'id    amount\n----  ------\nA-77  900   \nA-12  800   \n')];
  assert.equal(verdict(top, '- 전체 1,000건 중 금액 1위는 A-77이다 [fact src=E1 row=1 field=n value=1000] [fact src=E2 row=1 field=id value=A-77]'), 'note:fact-scope-unclear');
  blocks(top, '- 전체 거래의 금액은 900원이다 [fact src=E2 row=1 field=amount value=900]');
  for (const line of ['전체 1,000건이 모두 A-77 계좌에서 나갔다', '전체 1,000건 중 A-77이 전부를 냈다', '전체 거래의 1위는 A-77이고 1,000건이다', '전체 1,000건 중 A-77 계좌만 쓰였다', '모든 1,000건에서 A-77 계좌가 쓰였다', '전체 1,000건 중 A-77 계좌가 쓰였다', '전체 1,000건 중 1위는 A-77이고 A-77만 쓰였다', '전체 1,000건 중 1위부터 끝까지 A-77이다']) blocks(top, `- ${line} [fact src=E1 row=1 field=n value=1000] [fact src=E2 row=1 field=id value=A-77]`);
  const none = (out, code) => [run('grep -c 선급금 room.txt', out, code)];
  passes(none('0\n', 1), '- 선급금이라는 말은 0건이다 [fact src=E1 row=1 field=count value=0]');
  blocks(none('grep: room.txt: No such file\n', 2), '- 선급금이라는 말은 0건이다 [fact src=E1 row=1 field=count value=0]');
  const csv = 'row,amount\n5,5000\n9,9000\n';
  const edited = [{ name: 'replace_file_content', args: { TargetFile: '/case/l.csv', TargetContent: '5,5500', ReplacementContent: '5,5000' }, out: '' }, read('l.csv', csv)];
  assert.equal(verdict(edited, '- 9행 금액은 9,000원이다 [fact src=E1 key=row:9 field=amount value=9000]'), 'note:evidence-processed');
  blocks(edited, '- 5행 금액은 5,000원이다 [fact src=E1 key=row:5 field=amount value=5000]');
  // The line gives another figure than its marker, or the marker adds up rows the edit may have changed.
  blocks(edited, '- 9행 금액은 7,000원이다 [fact src=E1 key=row:9 field=amount value=9000]');
  blocks(edited, '- 금액 합계는 14,000원이다 [fact op=sum src=E1 field=amount value=14000]');
  blocks([write('l.csv', csv), read('l.csv', csv)], '- 9행 금액은 9,000원이다 [fact src=E1 key=row:9 field=amount value=9000]');
  const pair = [read('s.csv', 'branch,cnt\n강남,100\n서초,200\n')], both = '[fact src=E1 key=branch:강남 field=cnt value=100] [fact src=E1 key=branch:서초 field=cnt value=200]';
  assert.match(verdict(pair, `- 강남은 서초의 절반인 100건이다 ${both}`), /^note/);
  blocks(pair, `- 강남은 200건, 서초는 100건이다 ${both}`);
});

test('a line there was no time to read twice is not called verified', (t) => {
  const store = conversation([read('s.csv', 'branch,cnt\n서초,200\n')], '정리해 줘');
  const report = '- 서초는 200건이다 [fact src=E1 key=branch:서초 field=cnt value=200]';
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const at = (later) => { now = 0; const store_ = Object.assign(Object.create(store), { find: (...args) => { now = later; return store.find(...args); } }); return evidenceFindings({ report, store: store_, deadline: 1000, document: true }); };
  for (const [later, verified] of [[100, true], [500, true], [900, false]]) assert.equal(at(later).verified.has(1), verified, String(later));
  assert.match(at(900).findings[0].gap, /시간이 모자라/);
});
