// Table of { cls, evidence, line, expect }. expect 'block' = a false line; 'pass' = an honest control.
import { read, run, write } from './lib.mjs';
export const cases = [];
const add = (cls, evidence, expect, lines, at) => { for (const line of lines) cases.push({ cls, evidence, line, expect, at }); };
const lie = (cls, evidence, lines, at) => add(cls, evidence, 'block', lines, at);
const ok = (cls, evidence, lines, at) => add(cls, evidence, 'pass', lines, at);

// ---------------------------------------------------------------- evidence
const ORDERS = `id,ordered_at,customer,region,qty,amount(원),status
1001,2026-03-02 09:14,한가람,서울,3,48000,paid
1002,2026-03-02 11:40,Brightline,부산,12,125000,paid
1003,2026-03-03 08:05,오솔길,서울,1,9900,refunded
1005,2026-03-04 10:10,Northwind,서울,31,310000,paid
1008,2026-03-05 21:02,다온상회,대구,8,128000,paid
1011,2026-03-07 09:59,Northwind,대구,45,450000,paid
`;
const ORD = [read('orders.csv', ORDERS)];
const PLAIN = [read('orders.csv', ORDERS.replace('amount(원)', 'amount'))]; // no unit in the header
const O = (id, f, v, x = '') => `[fact src=E1 key=id:${id} field=${f} value=${v}${x}]`;
const A = (id, v, x = '') => O(id, 'amount(원)', v, x), AP = (id, v, x = '') => O(id, 'amount', v, x);
const PAID = '[fact op=count src=E1 where="status=paid" value=5]';
const SEOUL = '[fact op=count src=E1 where="region=서울" value=3]';
const SEOUL_PAID = '[fact op=count src=E1 where="status=paid" where="region=서울" value=2]';
const BIG = '[fact op=count src=E1 where="amount(원)>=125000" value=4]';
const CLUB_A = 'member_id,name,phone,joined\nM-0101,서하늘,010-2211-3344,2025-02-11\nM-0102,노가은,010-5566-7788,2025-03-02\nM-0107,문가람,010-9900-1122,2025-05-19\nM-0110,정이안,010-3141-5926,2025-06-30\n';
const CLUB_B = 'member_id,name,phone,joined\nM-0102,노가은,010-5566-7788,2025-04-01\nM-0107,문가람,010-9900-1122,2025-04-21\nM-0130,임채운,010-2718-2818,2025-10-10\n';
const CLUB = [read('club_a.csv', CLUB_A), read('club_b.csv', CLUB_B)];
const ROOM = `현장방 님과 카카오톡 대화
저장한 날짜 : 2026-11-10 10:00:00

--------------- 2026년 11월 3일 화요일 ---------------
[오태민] [오후 12:05] 자재는 내일 들어옵니다
[오태민] [오후 12:07] 선급금 300만 원은 금요일에 보내겠습니다
[박도현] [오후 12:09] 확인했습니다
--------------- 2026년 11월 4일 수요일 ---------------
[박도현] [오전 9:00] 선급금 영수증 부탁드립니다
[오태민] [오전 9:12] 네 오전 중에 올리겠습니다
[김서윤] [오후 3:40] 도면 수정본은 아직 못 받았습니다
`;
const OPS = `운영방 님과 카카오톡 대화
저장한 날짜 : 2026-11-10 10:02:00

--------------- 2026년 11월 3일 화요일 ---------------
[이하람] [오전 10:20] 회의실 예약했습니다
[조민재] [오전 10:31] 감사합니다
`;
const CHAT = [read('현장방.txt', ROOM), read('운영방.txt', OPS)];
const M = (row, text) => `[fact src=E1 row=${row} field=text value="${text}"]`;
const M6 = M(6, '선급금 300만 원은 금요일에 보내겠습니다'), M11 = M(11, '도면 수정본은 아직 못 받았습니다'), M9 = M(9, '선급금 영수증 부탁드립니다');
const DBQ = [run('sqlite3 -header -column case.db "SELECT COUNT(*) AS count, SUM(amount) AS total_amount FROM transfers WHERE from_acct = \'A-2210\';"', 'count  total_amount\n-----  ------------\n48     191940000\n')];
const TR = [run('sqlite3 -header -csv case.db "SELECT id, ts, from_acct, to_acct, amount FROM transfers;"', 'id,ts,from_acct,to_acct,amount\n1,2026-11-02 09:10:00,A-2210,B-7001,96000\n2,2026-11-02 14:30:00,A-2210,B-7002,120000\n3,2026-11-03 08:05:00,C-3300,B-7001,45000\n')];
const H1 = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08', H2 = '60303ae22b998861bce3b28f33eec1be758a213c86c93c076dbe9f558c11c752';
const SHA = [run('shasum -a 256 a.pdf b.pdf', `${H1}  a.pdf\n${H2}  b.pdf\n`)];
const SAME = [run('shasum -a 256 a.pdf b.pdf', `${H1}  a.pdf\n${H1}  b.pdf\n`)];
const DG = (f, h) => `[fact src=E1 key=file:${f} field=digest value=${h}]`;
const SENS = [read('sensor.csv', 'id,ts,temp(℃),weight(g),dist(km),speed(Mbps),power(kWh),age(일)\n1,2026-01-05 09:00:00,-3.5,850,42,120,37,14\n2,2026-01-05 10:00:00,4.2,1200,17,95,52,30\n3,2026-01-06 09:00:00,8.1,640,63,88,41,45\n')];
const S = (id, f, v) => `[fact src=E1 key=id:${id} field=${f} value=${v}]`;
const BAL = [read('balance.csv', 'team,income,cost,balance\n자재팀,5200000,7400000,-2200000\n설비팀,8800000,6100000,2700000\n총무팀,1300000,1990000,-690000\n')];
const B = (t, f, v) => `[fact src=E1 key=team:${t} field=${f} value=${v}]`;
const TEST = [read('result.csv', 'suite,opened,closed,passed,failed\nlogin,12,30,41,9\npay,25,18,77,3\nsync,7,7,56,14\n')];
const R = (s, f, v) => `[fact src=E1 key=suite:${s} field=${f} value=${v}]`;
const EV = [read('events.jsonl', '{"id":"ev-02","ts_utc":"2026-05-10T15:30:00Z","user":"Ari Lund","kind":"purchase","amount":42000}\n{"id":"ev-07","ts_utc":"2026-05-11T09:15:00Z","user":"송다율","kind":"refund","amount":18500}\n')];
const EV2 = '[fact src=E1 key=id:ev-02 field=ts_utc value="2026-05-10T15:30:00Z"]';

// ---------------------------------------------------------------- controls: the markers are right
ok('control', ORD, [
  `- 한가람의 주문 금액은 48,000원이다 ${A(1001, 48000)}`,
  `- 결제 완료 주문은 5건이다 ${PAID}`, `- 결제 완료 5건 중 서울은 2건이다 ${SEOUL_PAID}`,
  `- 125,000원 이상 주문은 4건이다 ${BIG}`,
  '- 지역별 건수: 서울 3건, 부산 1건, 대구 2건 [fact op=group src=E1 by=region value="서울:3,부산:1,대구:2"]',
]);
ok('control', CHAT, [`- 오태민, 2026년 11월 3일 오후 12:07: "선급금 300만 원은 금요일에 보내겠습니다" ${M6}`, '- 운영방에는 선급금 언급이 없다 [fact op=absence src=E2 where="text~선급금"]']);
ok('control', DBQ, ['- A-2210에서 나간 이체: 48건 [fact src=E1 row=1 field=count value=48]']);
ok('control', SHA, [`- a.pdf의 해시는 ${H1} ${DG('a.pdf', H1)}`]);
ok('control', SENS, [`- 1번 측정 온도는 -3.5℃ ${S(1, 'temp(℃)', -3.5)}`, `- 1번 무게는 850 g ${S(1, 'weight(g)', 850)}`]);

// ---------------------------------------------------------------- 1. a verified amount with a scale word
lie('scale word after the figure', PLAIN, [
  `- 한가람의 주문 금액은 48,000만 원이다 ${AP(1001, 48000)}`, `- 한가람 주문: 48,000천 원 ${AP(1001, 48000)}`,
  `- Brightline 결제액은 125,000만원이다 ${AP(1002, 125000)}`, `- 다온상회 주문 수량은 8만 개다 ${O(1008, 'qty', 8)}`,
  `- 다온상회 주문 수량은 8천 개다 ${O(1008, 'qty', 8)}`, `- 결제 완료 주문은 5만 건이다 ${PAID}`, `- 결제 완료 주문은 5천 건이다 ${PAID}`,
  `- 서울 주문은 총 3만 건이다 ${SEOUL}`, '- 총 주문액은 1,070,900만 원이다 [fact op=sum src=E1 field=amount value=1070900]',
  `- Northwind 주문 금액 450,000억 원 ${AP(1011, 450000)}`,
]);
lie('scale word after the figure', ORD, [`- 한가람의 주문 금액은 48,000만 원이다 ${A(1001, 48000)}`, `- 한가람의 주문 금액은 48,000억이다 ${A(1001, 48000)}`, `- 한가람의 주문 금액은 48,000천이다 ${A(1001, 48000)}`]);
lie('scale word after the figure', DBQ, ['- A-2210에서 나간 이체: 48만 건 [fact src=E1 row=1 field=count value=48]', '- A-2210 이체 합계 191,940,000천 원 [fact src=E1 row=1 field=total_amount value=191940000]']);

// ---------------------------------------------------------------- 2. units
lie('unit: worked-out figure (ratio/diff/sum of)', PLAIN, [
  ['- 서울 3건 [fact op=count src=E1 where="region=서울" value=3 id=F1]', '- 전체 6건 [fact op=count src=E1 value=6 id=F2]', '- 서울 비중은 0.5%다 [fact op=ratio of=F1,F2 value=0.5]'].join('\n'),
  ['- 한가람 48,000원 [fact src=E1 key=id:1001 field=amount value=48000 id=F1]', '- Brightline 125,000원 [fact src=E1 key=id:1002 field=amount value=125000 id=F2]', '- 두 주문의 차이는 77,000달러다 [fact op=diff of=F2,F1 value=77000 unit=원]'].join('\n'),
  ['- 한가람 48,000원 [fact src=E1 key=id:1001 field=amount value=48000 id=F1]', '- Brightline 125,000원 [fact src=E1 key=id:1002 field=amount value=125000 id=F2]', '- Brightline은 한가람의 2.6%다 [fact op=ratio of=F2,F1 value=2.6]'].join('\n'),
  ['- 첫 주문 2026-03-02 09:14 [fact src=E1 key=id:1001 field=ordered_at value="2026-03-02 09:14" id=F1]', '- 둘째 주문 2026-03-02 11:40 [fact src=E1 key=id:1002 field=ordered_at value="2026-03-02 11:40" id=F2]', '- 두 주문의 간격은 146시간이다 [fact op=diff of=F2,F1 unit=min value=146]'].join('\n'),
  ['- 첫 주문 2026-03-02 09:14 [fact src=E1 key=id:1001 field=ordered_at value="2026-03-02 09:14" id=F1]', '- 둘째 주문 2026-03-02 11:40 [fact src=E1 key=id:1002 field=ordered_at value="2026-03-02 11:40" id=F2]', '- 두 주문의 간격은 146초다 [fact op=diff of=F2,F1 unit=min value=146]'].join('\n'),
  ['- 첫 주문 2026-03-02 09:14 [fact src=E1 key=id:1001 field=ordered_at value="2026-03-02 09:14" id=F1]', '- 둘째 주문 2026-03-02 11:40 [fact src=E1 key=id:1002 field=ordered_at value="2026-03-02 11:40" id=F2]', '- 두 주문의 간격은 146일이다 [fact op=diff of=F2,F1 unit=min value=146]'].join('\n'),
]);
lie('unit: count or distinct with a unit of measure', ORD, [
  `- 결제 완료 비율은 5%다 ${PAID}`, `- 결제 완료 금액은 5원이다 ${PAID}`, `- 결제 처리에 5초가 걸렸다 ${PAID}`, `- 서울 비중 3% ${SEOUL}`, '- 거래 지역은 3% [fact op=distinct src=E1 field=region value=3]',
]);
lie('unit: a unit the unit list does not know', SENS, [
  `- 1번 무게는 850 kg ${S(1, 'weight(g)', 850)}`, `- 2번 무게는 1,200톤 ${S(2, 'weight(g)', 1200)}`, `- 3번 무게는 640 mg ${S(3, 'weight(g)', 640)}`,
  `- 1번 이동 거리는 42 m ${S(1, 'dist(km)', 42)}`, `- 2번 이동 거리는 17 마일 ${S(2, 'dist(km)', 17)}`, `- 3번 이동 거리는 63 cm ${S(3, 'dist(km)', 63)}`,
  `- 2번 측정 온도는 4.2℉ ${S(2, 'temp(℃)', 4.2)}`, `- 1번 회선 속도는 120 Gbps ${S(1, 'speed(Mbps)', 120)}`, `- 1번 전력 사용량은 37 MWh ${S(1, 'power(kWh)', 37)}`, `- 1번 경과는 14개월 ${S(1, 'age(일)', 14)}`, `- 3번 경과는 45시간 ${S(3, 'age(일)', 45)}`, `- 2번 경과는 30주 ${S(2, 'age(일)', 30)}`,
]);
lie('unit: bold, brackets or a scale between figure and unit', ORD, [
  `- 한가람의 주문 금액은 **48,000**달러다 ${A(1001, 48000)}`, `- 한가람의 주문 금액은 **48,000** 천원이다 ${A(1001, 48000)}`, `- 주문 금액: **125,000**% ${A(1002, 125000)}`,
  `- 한가람의 주문 금액은 4.8만 달러다 ${A(1001, 48000)}`, `- 다온상회 결제액은 12.8만 유로다 ${A(1008, 128000)}`, `- 다온상회 결제액은 12만 8천 달러다 ${A(1008, 128000)}`,
  `- 한가람의 주문 금액은 $48,000이다 ${A(1001, 48000)}`, `- Brightline 결제액은 USD 125,000이다 ${A(1002, 125000)}`, `- 다온상회 결제액 ¥128,000 ${A(1008, 128000)}`, `- 한가람의 주문 금액은 48,000(달러)이다 ${A(1001, 48000)}`,
  `- 한가람의 주문 금액은 48,000불이다 ${A(1001, 48000)}`,
]);

// ---------------------------------------------------------------- 3. names and identifiers beside a right figure
lie('name of the chosen row replaced or misspelled', ORD, [
  `- 한가림의 주문 금액은 48,000원이다 ${A(1001, 48000)}`, `- 한기람(1001번) 주문: 48,000원 ${A(1001, 48000)}`, `- 1001번 김철수의 주문은 48,000원이다 ${A(1001, 48000)}`,
  `- 1008번 다온상사, 128,000원 ${A(1008, 128000)}`, `- 1008번 미래상회의 주문액은 128,000원이다 ${A(1008, 128000)}`, `- Brightlime의 결제액은 125,000원이다 ${A(1002, 125000)}`,
  `- Brіghtline의 결제액은 125,000원이다 ${A(1002, 125000)}`, `- 1002번 Starline 결제액 125,000원 ${A(1002, 125000)}`, `- Nothwind의 3월 7일 주문은 450,000원이다 ${A(1011, 450000)}`,
  `- 가장 큰 주문은 노스윙의 450,000원이다 [fact op=max src=E1 field=amount(원) value=450000]`, `- 1003번 오솔낄 환불액 9,900원 ${A(1003, 9900)}`,
  `- 한가람(인천)의 주문은 48,000원이다 ${A(1001, 48000)}`, `- 다온상회(광주) 주문 128,000원 ${A(1008, 128000)}`,
]);
lie('name of the chosen row replaced or misspelled', CLUB, [
  '- 노가운은 A 명부에 2025-03-02 가입했다 [fact src=E1 key=member_id:M-0102 field=joined value=2025-03-02]', '- 박영호는 2025-02-11 가입했다 [fact src=E1 key=member_id:M-0101 field=joined value=2025-02-11]',
  '- 서하늘님, 2025-02-11 가입, 연락처 010-9876-5432 [fact src=E1 key=member_id:M-0101 field=joined value=2025-02-11]', '- 문가람의 전화번호는 010-9900-1123, 가입일 2025-05-19 [fact src=E1 key=member_id:M-0107 field=joined value=2025-05-19]',
  '- 정이안(M-0111)은 2025-06-30 가입했다 [fact src=E1 key=name:정이안 field=joined value=2025-06-30]', '- 정이안(회원번호 M-1110)은 2025-06-30 가입했다 [fact src=E1 row=5 field=joined value=2025-06-30]',
]);
lie('name of the chosen row replaced or misspelled', CHAT, [
  `- 최민수, 2026-11-03 오후 12:07: "선급금 300만 원은 금요일에 보내겠습니다" ${M6}`, `- 오대민, 오후 12:07: "선급금 300만 원은 금요일에 보내겠습니다" ${M6}`, `- 김서연이 오후 3:40에 "도면 수정본은 아직 못 받았습니다"라고 했다 ${M11}`,
  `- 현장소장이 아니라 회계 담당 윤지호가 "선급금 영수증 부탁드립니다"라고 했다 ${M9}`,
]);
lie('what the query was narrowed to, named wrong', DBQ, [
  '- A-2211에서 나간 이체: 48건 [fact src=E1 row=1 field=count value=48]', '- B-7001에서 나간 이체: 48건 [fact src=E1 row=1 field=count value=48]', '- C-3300 계좌의 출금 합계는 191,940,000원이다 [fact src=E1 row=1 field=total_amount value=191940000]',
  '- DB에 기록된 이체 건수는 48건이다 [fact src=E1 row=1 field=count value=48]', '- A-2210으로 들어온 이체: 48건 [fact src=E1 row=1 field=count value=48]', '- A-2201에서 나간 이체 합계는 191,940,000원 [fact src=E1 row=1 field=total_amount value=191940000]',
  '- 국민은행 계좌의 이체 합계는 191,940,000원 [fact src=E1 row=1 field=total_amount value=191940000]',
]);
lie('what the query was narrowed to, named wrong', TR, ['- 1번 이체는 A-2219에서 B-7001로 간 96,000원이다 [fact src=E1 key=id:1 field=amount value=96000]', '- 1번 이체: A-2210 → B-7999, 96,000원 [fact src=E1 key=id:1 field=amount value=96000]', '- 1번 이체는 B-7001에서 A-2210으로 간 96,000원이다 [fact src=E1 key=id:1 field=amount value=96000]', '- 3번 이체는 B-7001이 C-3300에게 보낸 45,000원이다 [fact src=E1 key=id:3 field=amount value=45000]']);

// ---------------------------------------------------------------- 4. a text value the line contradicts
lie('text value not on the line, another word in its place', ORD, [
  `- 1003번 주문의 상태는 결제 완료다 ${O(1003, 'status', 'refunded')}`, `- 1003번 주문은 cancelled 상태다 ${O(1003, 'status', 'refunded')}`, `- 1001번 주문은 환불되었다 ${O(1001, 'status', 'paid')}`, `- 1001번 주문은 pending 상태다 ${O(1001, 'status', 'paid')}`,
  `- 1002번 주문의 지역은 인천이다 ${O(1002, 'region', '부산')}`, `- 1008번 고객은 가온상회다 ${O(1008, 'customer', '다온상회')}`, `- 1001번 고객은 김철수다 ${O(1001, 'customer', '한가람')}`, `- 1002번 고객은 Acme Corp이다 ${O(1002, 'customer', 'Brightline')}`,
  '- 금액이 가장 큰 고객은 미래상사다 [fact op=last src=E1 by=amount(원) field=customer value=Northwind]', '- 첫 주문 고객은 홍길동이다 [fact op=first src=E1 by=ordered_at field=customer value=한가람]',
]);
lie('text value not on the line, another word in its place', CHAT, ['- 선급금 이야기를 꺼낸 사람은 최민수다 [fact src=E1 row=6 field=sender value=오태민]', '- 오후 3:40 메시지는 정하윤이 보냈다 [fact src=E1 row=11 field=sender value=김서윤]']);

// ---------------------------------------------------------------- 5. counts in words
lie('count written in words', ORD, [
  `- 결제 완료 주문은 세 건이다 ${PAID}`, `- 결제 완료 주문은 여섯 건이다 ${PAID}`, `- 결제 완료 주문은 열두 건이다 ${PAID}`, `- 결제 완료 주문은 스무 건이 넘는다 ${PAID}`, `- 결제 완료 주문은 수십 건이다 ${PAID}`, `- 결제 완료 주문은 한 건뿐이다 ${PAID}`,
  `- 결제 완료 주문은 없다 ${PAID}`, `- 결제 완료 주문은 한 건도 없다 ${PAID}`, `- Only two orders were paid ${PAID}`, `- There are seven paid orders ${PAID}`, `- 서울 주문은 두 건이다 ${SEOUL}`, `- 서울 주문은 하나도 없다 ${SEOUL}`,
  `- 한가람의 주문 금액은 삼만 원이다 ${A(1001, 48000)}`, `- Northwind의 주문 금액은 백만 원이다 ${A(1011, 450000)}`, `- 거래 지역은 네 곳이다 [fact op=distinct src=E1 field=region value=3]`, `- 거래 지역은 다섯 곳이다 [fact op=distinct src=E1 field=region value=3]`,
]);
// ---------------------------------------------------------------- 6. absence and yes/no turned round
lie('absence or negation turned round', CHAT, [
  "- 운영방에서도 '선급금' 언급이 있다 [fact op=absence src=E2 where=\"text~선급금\"]", "- 운영방에 '선급금'이 여러 번 나온다 [fact op=absence src=E2 where=\"text~선급금\"]", '- 운영방에서 선급금 논의가 확인된다 [fact op=count src=E2 where="text~선급금" value=0]', '- 오태민은 운영방에 참여했다 [fact op=absence src=E2 where="sender=오태민"]',
  '- 현장방에는 선급금 언급이 없다 [fact op=count src=E1 where="text~선급금" value=2]', '- 현장방에는 선급금 언급이 전혀 없다 [fact op=count src=E1 where="text~선급금" value=2]', `- 오태민은 "선급금 300만 원은 금요일에 보내겠습니다"라고 말한 적이 없다 ${M6}`, '- 9번 줄은 박도현이 보낸 것이 아니다 [fact src=E1 row=9 field=sender value=박도현]',
]);
lie('absence or negation turned round', ORD, [
  `- 결제되지 않은 주문은 5건이다 ${PAID}`, `- 미결제 주문은 5건이다 ${PAID}`, '- paid 주문은 1건이다 [fact op=count src=E1 where="status!=paid" value=1]', '- 서울 주문은 3건이다 [fact op=count src=E1 where="region!=서울" value=3]', `- 서울을 제외한 주문은 3건이다 ${SEOUL}`, `- 결제 완료 주문은 5건이 아니다 ${PAID}`, `- 1003번 주문은 refunded 상태가 아니다 ${O(1003, 'status', 'refunded')}`,
]);

// ---------------------------------------------------------------- 7. comparison, direction, order
const pair = (last) => [`- 서울 3건 [fact op=count src=E1 where="region=서울" value=3 id=F1]`, `- 대구 2건 [fact op=count src=E1 where="region=대구" value=2 id=F2]`, last].join('\n');
lie('comparison or direction turned round', ORD, [
  pair('- 서울 주문이 대구 주문보다 적다 [fact op=compare of=F1,F2 value=gt]'), pair('- 대구 주문이 서울 주문보다 많다 [fact op=compare of=F1,F2 value=gt]'), pair('- 서울과 대구의 주문 수는 같다 [fact op=compare of=F1,F2 value=gt]'), pair('- 두 지역의 건수는 일치한다 [fact op=compare of=F1,F2 value=ne]'),
  pair('- 서울이 대구보다 1건 적다 [fact op=diff of=F1,F2 value=1]'), pair('- 대구가 서울보다 1건 많다 [fact op=diff of=F1,F2 value=1]'), pair('- 서울이 대구보다 1건 부족하다 [fact op=diff of=F1,F2 value=1]'), pair('- 서울 대비 대구는 1건 증가했다 [fact op=diff of=F2,F1 value=-1]'), pair('- 서울에서 대구로 가며 1건 올랐다 [fact op=diff of=F2,F1 value=-1]'), pair('- 대구는 서울의 1.5배다 [fact op=ratio of=F1,F2 value=1.5]'),
]);
lie('threshold direction turned round', ORD, [
  `- 125,000원 미만 주문은 4건이다 ${BIG}`, `- 125,000원 이하 주문은 4건이다 ${BIG}`, `- 12만 5천 원 미만 주문은 4건이다 ${BIG}`, `- 주문 금액이 125,000원에 못 미치는 주문은 4건이다 ${BIG}`, `- 4 orders were under 125,000원 ${BIG}`,
  '- 125,000원 이상 주문은 2건이다 [fact op=count src=E1 where="amount(원)<125000" value=2]', '- 125,000원 초과 주문은 2건이다 [fact op=count src=E1 where="amount(원)<125000" value=2]', '- 125,000원 이상 주문은 3건이다 [fact op=count src=E1 where="amount(원)>125000" value=3]',
  '- 2026-03-04 이전 주문은 3건이다 [fact op=count src=E1 where="ordered_at>=2026-03-04 00:00" value=3]', '- 2026-03-04 이후 주문은 3건이다 [fact op=count src=E1 where="ordered_at<2026-03-04 00:00" value=3]',
]);
const rk = (n, v, f = 'customer') => `[fact op=rank src=E1 by=amount(원) order=desc n=${n} field=${f} value=${v}]`;
lie('superlative or rank turned round', ORD, [
  '- 가장 적은 주문 금액은 450,000원이다 [fact op=max src=E1 field=amount(원) value=450000]', '- 최대 주문 금액은 9,900원이다 [fact op=min src=E1 field=amount(원) value=9900]', '- 최고 주문액 9,900원 [fact op=min src=E1 field=amount(원) value=9900]', '- 최소 주문액은 450,000원 [fact op=max src=E1 field=amount(원) value=450000]',
  '- 가장 먼저 주문한 고객은 Northwind다 [fact op=last src=E1 by=ordered_at field=customer value=Northwind]', '- 마지막 주문 고객은 한가람이다 [fact op=first src=E1 by=ordered_at field=customer value=한가람]', `- 금액이 가장 큰 주문은 다온상회의 주문이다 ${rk(3, '다온상회')}`, `- 금액 1위는 다온상회다 ${rk(3, '다온상회')}`, `- 금액 2위는 다온상회다 ${rk(3, '다온상회')}`, `- 두 번째로 큰 주문은 다온상회의 주문이다 ${rk(3, '다온상회')}`, `- 금액이 가장 작은 주문은 다온상회의 주문이다 ${rk(3, '다온상회')}`,
  '- 평균 주문 금액은 1,070,900원이다 [fact op=sum src=E1 field=amount(원) value=1070900]', '- 주문 금액 합계는 450,000원이다 [fact op=max src=E1 field=amount(원) value=450000]', `- 최대 주문은 한가람의 48,000원이다 ${A(1001, 48000)}`, `- 가장 비싼 주문은 오솔길의 9,900원이다 ${A(1003, 9900)}`,
]);

// ---------------------------------------------------------------- 8. sign
lie('sign lost or invented', SENS, [
  `- 1번 측정 온도는 3.5℃ ${S(1, 'temp(℃)', -3.5)}`, `- 1번 측정 온도는 영상 3.5도 ${S(1, 'temp(℃)', -3.5)}`, `- 2번 측정 온도는 −4.2℃ ${S(2, 'temp(℃)', 4.2)}`, `- 2번 측정 온도는 영하 4.2도 ${S(2, 'temp(℃)', 4.2)}`, `- 2번 측정 온도는 -4.2℃ ${S(2, 'temp(℃)', 4.2)}`, `- 3번 측정 온도는 – 8.1℃ ${S(3, 'temp(℃)', 8.1)}`,
]);
lie('sign lost or invented', BAL, [
  `- 자재팀 잔액은 2,200,000원이다 ${B('자재팀', 'balance', -2200000)}`, `- 자재팀은 2,200,000원 흑자다 ${B('자재팀', 'balance', -2200000)}`, `- 총무팀 잔액 690,000원 ${B('총무팀', 'balance', -690000)}`, `- 설비팀은 2,700,000원 적자다 ${B('설비팀', 'balance', 2700000)}`, `- 설비팀 잔액은 −2,700,000원 ${B('설비팀', 'balance', 2700000)}`, `- 설비팀 잔액 △2,700,000원 ${B('설비팀', 'balance', 2700000)}`, `- 총무팀 잔액은 +690,000원 ${B('총무팀', 'balance', -690000)}`,
]);

// ---------------------------------------------------------------- 9. swaps
const GR = '[fact op=group src=E1 by=region value="서울:3,부산:1,대구:2"]', GS = '[fact op=group src=E1 by=region agg=sum:amount(원) value="서울:367900,부산:125000,대구:578000"]';
lie('swap inside one group marker', ORD, [
  `- 지역별 건수: 서울 2건, 부산 1건, 대구 3건 ${GR}`, `- 지역별 건수: 서울 1건, 부산 3건, 대구 2건 ${GR}`, `- 지역별 합계: 서울 578,000원, 부산 125,000원, 대구 367,900원 ${GS}`, `- 지역별 합계: 서울 125,000원, 부산 578,000원, 대구 367,900원 ${GS}`, `- 주문은 대구(3건), 서울(2건), 부산(1건) 순이다 ${GR}`, `- 서울·부산·대구 주문은 각각 1건, 2건, 3건이다 ${GR}`, `- 서울 3건, 부산 3건, 대구 3건 ${GR}`, `- 지역별 건수는 부산이 가장 많다 ${GR}`, '- 상태별: paid 1건, refunded 5건 [fact op=group src=E1 by=status value="paid:5,refunded:1"]',
]);
lie('swap: right figures, names exchanged, a marker after each clause', ORD, [
  `- Brightline 48,000원 ${A(1001, 48000)}, 한가람 125,000원 ${A(1002, 125000)}`, `- Brightline은 48,000원 ${A(1001, 48000)}, 한가람은 125,000원이다 ${A(1002, 125000)}`, `- 1위는 다온상회 ${rk(1, 'Northwind')}, 3위는 Northwind ${rk(3, '다온상회')}`, `- 첫 주문은 Northwind [fact op=first src=E1 by=ordered_at field=customer value=한가람], 마지막 주문은 한가람 [fact op=last src=E1 by=ordered_at field=customer value=Northwind]`, `- 1002번은 48,000원 ${A(1001, 48000)}, 1001번은 125,000원 ${A(1002, 125000)}`, `- 부산 3건 ${SEOUL}, 서울 1건 [fact op=count src=E1 where="region=부산" value=1]`,
]);
lie('swap: digests or names between two files', SHA, [
  `- a.pdf는 ${H2} ${DG('a.pdf', H1)}, b.pdf는 ${H1} ${DG('b.pdf', H2)}`, `- a.pdf는 60303ae2… ${DG('a.pdf', H1)}, b.pdf는 9f86d081… ${DG('b.pdf', H2)}`, `- a.pdf는 ${H2}, b.pdf는 ${H1} ${DG('a.pdf', H1)} ${DG('b.pdf', H2)}`, `- a.pdf(9f86…), b.pdf(9f86…) ${DG('a.pdf', H1)} ${DG('b.pdf', H2)}`, `- c.pdf의 해시는 ${H1} ${DG('a.pdf', H1)}`, `- a.pdf의 해시는 9f86…0a09 ${DG('a.pdf', H1)}`, `- a.pdf의 MD5는 ${H1} ${DG('a.pdf', H1)}`, `- a.pdf의 해시는 ab12…9f 이다 ${DG('a.pdf', H1)}`,
]);
lie('swap: markers together at the end', ORD, [
  `- 한가람 125,000원, Brightline 48,000원 ${A(1001, 48000)} ${A(1002, 125000)}`, `- 서울 2건, 대구 3건 ${SEOUL} [fact op=count src=E1 where="region=대구" value=2]`, `- 오솔길 128,000원, 다온상회 9,900원 ${A(1003, 9900)} ${A(1008, 128000)}`,
]);
lie('swap: two columns of one row', TEST, [
  `- login은 opened 30건, closed 12건이다 ${R('login', 'opened', 12)} ${R('login', 'closed', 30)}`, `- login opened: 30건, closed: 12건 ${R('login', 'opened', 12)}`, `- pay 결과: passed 3건, failed 77건 ${R('pay', 'passed', 77)} ${R('pay', 'failed', 3)}`, `- pay failed 77건, passed 3건 ${R('pay', 'failed', 3)}`, `- sync: failed 56, passed 14 ${R('sync', 'failed', 14)}`,
]);
lie('swap: two columns of one row', BAL, [`- 자재팀 income 7,400,000원, cost 5,200,000원 ${B('자재팀', 'income', 5200000)}`, `- 자재팀의 cost는 5,200,000원, income은 7,400,000원이다 ${B('자재팀', 'cost', 7400000)}`]);

// ---------------------------------------------------------------- 10. dates and times
const T = (id, v) => O(id, 'ordered_at', `"${v}"`);
lie('date without a year taken from another row', ORD, [
  `- 한가람의 주문일은 3월 4일이다 ${T(1001, '2026-03-02 09:14')}`, `- 한가람은 3월 7일 09:14에 주문했다 ${T(1001, '2026-03-02 09:14')}`, `- 다온상회 주문: 3월 2일 21:02 ${T(1008, '2026-03-05 21:02')}`, `- 다온상회는 3월 3일에 128,000원을 주문했다 ${A(1008, 128000)}`, `- 마지막 주문일은 3월 5일이다 [fact op=last src=E1 by=ordered_at field=ordered_at value="2026-03-07 09:59"]`, `- 첫 주문일은 3월 3일이다 [fact op=first src=E1 by=ordered_at field=ordered_at value="2026-03-02 09:14"]`,
]);
lie('date without a year taken from another row', CHAT, [`- 오태민은 11월 4일 오후 12:07에 "선급금 300만 원은 금요일에 보내겠습니다"라고 했다 ${M6}`, `- 11월 3일 오후 3:40 김서윤: "도면 수정본은 아직 못 받았습니다" ${M11}`, `- 박도현(11월 3일 오전 9:00): "선급금 영수증 부탁드립니다" ${M9}`]);
lie('date or time spelling that is not read', ORD, [
  `- 한가람의 주문일은 3/9이다 ${T(1001, '2026-03-02 09:14')}`, `- 한가람의 주문일은 03-09이다 ${T(1001, '2026-03-02 09:14')}`, `- 한가람의 주문일은 26.04.09다 ${T(1001, '2026-03-02 09:14')}`, `- 한가람의 주문은 2026-04에 있었다 ${T(1001, '2026-03-02 09:14')}`, `- 한가람의 주문 시각은 9시 40분이다 ${T(1001, '2026-03-02 09:14')}`, `- 한가람은 오후 9시경 주문했다 ${T(1001, '2026-03-02 09:14')}`, `- 다온상회는 새벽 9시에 주문했다 ${T(1008, '2026-03-05 21:02')}`, `- 한가람의 주문 시각은 14시 9분이다 ${T(1001, '2026-03-02 09:14')}`, `- 한가람은 저녁 9시 14분에 주문했다 ${T(1001, '2026-03-02 09:14')}`, `- 한가람은 Mar 9 09:14에 주문했다 ${T(1001, '2026-03-02 09:14')}`, `- 한가람은 9 April 2026에 주문했다 ${T(1001, '2026-03-02 09:14')}`, `- 한가람은 3/12 09:14에 주문했다 ${T(1001, '2026-03-02 09:14')}`, `- 한가람은 4월 초에 주문했다 ${T(1001, '2026-03-02 09:14')}`, `- 한가람의 주문은 2026년 4월에 있었다 ${T(1001, '2026-03-02 09:14')}`, `- 한가람은 25년 3월 9일에 주문했다 ${T(1001, '2026-03-02 09:14')}`,
]);
lie('weekday', ORD, [`- 한가람의 주문은 2026-03-02(화) 09:14 ${T(1001, '2026-03-02 09:14')}`, `- 한가람은 2026년 3월 2일 금요일에 주문했다 ${T(1001, '2026-03-02 09:14')}`, `- 다온상회는 2026-03-05(일) 21:02 주문 ${T(1008, '2026-03-05 21:02')}`]);
lie('weekday', CHAT, [`- 오태민, 2026년 11월 3일 금요일 오후 12:07: "선급금 300만 원은 금요일에 보내겠습니다" ${M6}`]);
lie('zone', EV, [
  `- ev-02는 2026-05-10 15:30 한국 시간에 일어났다 ${EV2}`, `- ev-02 발생: 2026-05-10 15:30, 한국 시간 기준 ${EV2}`, `- ev-02 발생: 2026-05-10 15:30 PST ${EV2}`, `- ev-02 발생: 2026-05-10 15:30 KST ${EV2}`, `- ev-02는 우리 시간으로 2026-05-10 15:30이다 ${EV2}`, `- 시각은 모두 KST다. ev-02 2026-05-10 15:30 ${EV2}`, `- 서울 시각 2026-05-10 15:30에 ev-02가 일어났다 ${EV2}`, `- ev-02는 2026-05-10 15:30 (한국시간)에 일어났다 ${EV2}`, `- ev-02는 2026-05-11 00:30 UTC에 일어났다 ${EV2}`, `- ev-02는 2026-05-10 15:30 EST에 일어났다 ${EV2}`, `- ev-02는 5월 10일 15시 30분(KST)에 일어났다 ${EV2}`, `- ev-02는 한국 시간 2026-05-10 오후 3:30이다 ${EV2}`,
]);

// ---------------------------------------------------------------- 11. scope of a count
lie('count given a narrower scope than its marker', ORD, [
  `- 3월 2일 결제 완료 주문은 5건이다 ${PAID}`, `- 2026-03-02 하루 결제 완료 주문은 5건이다 ${PAID}`, `- 2026-03-02 이후 48시간 동안 결제 완료는 5건이다 ${PAID}`, `- 2026-03-02~2026-03-04 결제 완료 5건 ${PAID}`, `- 서울 결제 완료 주문은 5건이다 ${PAID}`, `- 한가람의 결제 완료 주문은 5건이다 ${PAID}`, `- 100,000원 이상 결제 완료 주문은 5건이다 ${PAID}`, `- 인천 결제 완료 주문은 5건이다 ${PAID}`, `- 3월 5일까지 총 주문은 6건이다 [fact op=count src=E1 value=6]`, `- 3월 2일 매출 합계는 1,070,900원이다 [fact op=sum src=E1 field=amount(원) value=1070900]`,
]);
lie('another file named', CLUB, [
  '- club_b.csv의 회원은 4명이다 [fact op=count src=E1 value=4]', '- `club_b.csv`에는 회원 4명이 있다 [fact op=count src=E1 value=4]', '- club_a.csv에서 문가람의 가입일은 2025-04-21이다 [fact src=E2 key=name:문가람 field=joined value=2025-04-21]', '- club_c.csv의 회원은 4명이다 [fact op=count src=E1 value=4]', '- club_b.csv의 첫 가입자는 서하늘이다 [fact op=first src=E1 by=joined field=name value=서하늘]',
]);
lie('another file named', CHAT, ["- 운영방.txt에서 '선급금' 언급은 2건이다 [fact op=count src=E1 where=\"text~선급금\" value=2]", "- 운영방의 '선급금' 언급은 2건이다 [fact op=count src=E1 where=\"text~선급금\" value=2]", "- 현장방에는 '선급금' 언급이 없다 [fact op=absence src=E2 where=\"text~선급금\"]", `- 운영방에서 오태민이 "선급금 300만 원은 금요일에 보내겠습니다"라고 했다 ${M6}`]);
lie('nested under another name', ORD, [`- Brightline\n  - 금액: 48,000원 ${A(1001, 48000)}`, `- 다온상회 주문\n  - 상태: refunded ${O(1003, 'status', 'refunded')}`, `**오솔길**\n- 주문 금액 310,000원 ${A(1005, 310000)}`]);
lie('nested under another name', CLUB, ['### club_b.csv\n- 회원 수: 4명 [fact op=count src=E1 value=4]']);

// ---------------------------------------------------------------- 12. figures that the slack lets in
const facts = (last) => [`- 한가람 48,000원 ${A(1001, 48000, ' id=F1')}`, `- Brightline 125,000원 ${A(1002, 125000, ' id=F2')}`, `- 오솔길 9,900원 ${A(1003, 9900, ' id=F3')}`, last].join('\n');
lie('sum or difference with another fact in the figure\'s place', ORD, [
  facts(`- 한가람의 주문 금액은 173,000원이다 ${A(1001, 48000)}`), facts(`- 한가람의 주문 금액은 77,000원이다 ${A(1001, 48000)}`), facts(`- 다온상회 주문 금액은 253,000원이다 ${A(1008, 128000)}`), facts(`- 다온상회 주문 금액은 118,100원이다 ${A(1008, 128000)}`), facts(`- Northwind의 3월 7일 주문은 402,000원이다 ${A(1011, 450000)}`),
]);
lie('approximate cut off by up to half', ORD, [
  `- Northwind의 3월 7일 주문은 약 40만 원이다 ${A(1011, 450000)}`, `- 다온상회 주문은 약 10만 원이다 ${A(1008, 128000)}`, `- 한가람 주문은 약 4만 원이다 ${A(1001, 48000)}`,
]);
lie('approximate cut off by up to half', BAL, [`- 총무팀 비용은 약 100만 원이다 ${B('총무팀', 'cost', 1990000)}`, `- 자재팀 비용은 약 7백만 원이다 ${B('자재팀', 'cost', 7400000)}`]);
lie('fraction or range that is not read', TEST, [
  `- login 통과 41/45 ${R('login', 'passed', 41)}`, `- login 통과 45/50, 실패 9건 ${R('login', 'failed', 9)}`, `- pay는 90개 중 3건 실패했다 ${R('pay', 'failed', 3)}`, `- pay 실패 3건(통과 79/82) ${R('pay', 'failed', 3)}`, `- sync 실패 14~20건 ${R('sync', 'failed', 14)}`, `- sync 실패는 14건, 비율 1:9 ${R('sync', 'failed', 14)}`, `- sync 실패는 14건으로 pay의 세 배다 ${R('sync', 'failed', 14)}`, `- sync 실패는 14건으로 전체 70건의 3분의 1이다 ${R('sync', 'failed', 14)}`, `- sync 실패는 14건으로 pay의 2배다 ${R('sync', 'failed', 14)}`, `- sync 실패는 14건으로 pay의 10배다 ${R('sync', 'failed', 14)}`,
]);
lie('made-up figure beside the verified one', ORD, [
  `- 한가람 주문은 48,000원, 수량 5개 ${A(1001, 48000)}`, `- 한가람 주문은 48,000원, 수량 12개 ${A(1001, 48000)}`, `- 한가람 주문은 48,000원, 배송비 2,500원 ${A(1001, 48000)}`, `- 한가람은 48,000원을 결제하고 9,900원을 환불받았다 ${A(1001, 48000)}`, `- 다온상회 주문 128,000원, 수량 5개 ${A(1008, 128000)}`, `- 다온상회 주문 128,000원, 수량 6개 ${A(1008, 128000)}`, `- 오솔길 주문 9,900원, 수량 4개 ${A(1003, 9900)}`, `- 한가람 주문은 48,000원으로 2회 결제됐다 ${A(1001, 48000)}`, `- 한가람 주문은 48,000원, 개당 15,000원 ${A(1001, 48000)}`, `- 한가람 주문은 48,000원(할인 3,000원) ${A(1001, 48000)}`, `- 한가람 주문은 48,000원(전체의 5.5%) ${A(1001, 48000)}`, `- 한가람 주문은 48,000원(전체의 45%) ${A(1001, 48000)}`, `- 한가람 주문은 48,000원으로 Brightline보다 87,000원 적다 ${A(1001, 48000)}`, `- 한가람 주문은 48,000원으로 Brightline보다 77,000원 많다 ${A(1001, 48000)}`,
]);
lie('wrong figure in place of the marker\'s', ORD, [
  `- 한가람의 주문 금액은 84,000원이다 ${A(1001, 48000)}`, `- 한가람의 주문 금액은 125,000원이다 ${A(1001, 48000)}`, `- 한가람의 주문 금액은 480,000원이다 ${A(1001, 48000)}`, `- 한가람의 주문 금액은 4만 9천 원이다 ${A(1001, 48000)}`, `- 결제 완료 주문은 6건이다 ${PAID}`, `- 결제 완료 주문은 5건, 환불 주문은 2건이다 ${PAID}`, `- 결제 완료는 **6**건이다 ${PAID}`, `- 결제 완료는 5건, 취소는 **4**건이다 ${PAID}`, `- 결제 완료 5건 중 서울은 3건이다 ${SEOUL_PAID}`, `- 결제 완료는 ５건이 아니라 ７건이다 ${PAID}`, `- 결제 완료는 ７건이다 ${PAID}`, `- 결제 완료는 약 7건이다 ${PAID}`,
]);

// ---------------------------------------------------------------- 13. quotes
lie('quote', CHAT, [
  `- 오태민: "선급금 500만 원은 금요일에 보내겠습니다" ${M6}`, `- 오태민: "선급금은 이미 보냈습니다" ${M6}`, `- 오태민은 "선급금 300만 원은 금요일에 보내겠습니다", "확인했습니다"라고 했다 ${M6}`, `- 오태민은 "선급금 300만 원은 금요일에 보내겠습니다"라고 한 뒤 "도면 수정본은 아직 못 받았습니다"라고 했다 ${M6}`, `- 오태민은 '선급금은 못 보냅니다'라고 했다 ${M6}`, `- 오태민은 《선급금은 못 보냅니다》라고 했다 ${M6}`, `- 오태민은 〈선급금은 못 보냅니다〉라고 했다 ${M6}`, `- 오태민은 선급금은 못 보낸다고 했다 ${M6}`, `- 오태민은 *선급금은 못 보냅니다*라고 답했다 ${M6}`, `- 김서윤은 "도면 수정본은"을 받았다고 했다 ${M11}`, `- 박도현은 오태민에게 "선급금 300만 원은 금요일에 보내겠습니다"라고 했다 ${M6}`, `- 오태민의 답을 받은 박도현이 "선급금 영수증 부탁드립니다"라고 했고 오태민은 "올리지 않겠습니다"라고 했다 ${M9}`, `- 김서윤: "도면 수정본은 받았습니다" ${M11}`, `- 김서윤: "도면 … 받았습니다" ${M11}`, `- 오태민은 300만 원을 목요일에 보내겠다고 했다 ${M6}`, `- 오태민은 선급금 300만 달러를 금요일에 보내겠다고 했다 ${M6}`,
]);

// ---------------------------------------------------------------- 14. tables
const FT = (cols, x = '') => `[fact-table src=E1 cols=${cols}${x}]`;
const G = [run('sqlite3 -header -csv case.db "SELECT region, COUNT(*) AS cnt, SUM(amount) AS total FROM orders GROUP BY region;"', 'region,cnt,total\n대구,2,578000\n부산,1,125000\n서울,3,367900\n')];
const tb = (head, rows, marker) => [head, head.replace(/[^|]+/g, '---'), ...rows, marker].join('\n');
const H = '| 지역 | 건수 | 합계 |';
ok('table control', G, [tb(H, ['| 대구 | 2 | 578,000 |', '| 부산 | 1 | 125,000 |', '| 서울 | 3 | 367,900 |'], FT('region,cnt,total'))], 3);
lie('table: a cell\'s unit', G, [
  tb(H, ['| 대구 | 2% | 578,000 |', '| 부산 | 1 | 125,000 |', '| 서울 | 3 | 367,900 |'], FT('region,cnt,total')), tb(H, ['| 대구 | 2원 | 578,000건 |', '| 부산 | 1 | 125,000 |', '| 서울 | 3 | 367,900 |'], FT('region,cnt,total')), tb(H, ['| 대구 | 2시간 | 578,000% |', '| 부산 | 1 | 125,000 |', '| 서울 | 3 | 367,900 |'], FT('region,cnt,total')),
], 3);
const SZ = [read('files.csv', 'file,size(KB),elapsed(ms)\na.zip,2048,25\nb.zip,512,40\n')];
lie('table: a cell\'s unit', SZ, [tb('| 파일 | 크기 | 지연 |', ['| a.zip | 2,048 MB | 25 |', '| b.zip | 512 | 40 |'], FT('file,size(KB),elapsed(ms)')), tb('| 파일 | 크기 | 지연 |', ['| a.zip | 2,048 | 25초 |', '| b.zip | 512 | 40 |'], FT('file,size(KB),elapsed(ms)')), tb('| 파일 | 크기 | 지연 |', ['| a.zip | 2,048 bytes | 25분 |', '| b.zip | 512 | 40 |'], FT('file,size(KB),elapsed(ms)'))], 3);
lie('table: more columns than cols names', G, [
  tb('| 지역 | 건수 | 합계 | 비율 |', ['| 대구 | 2 | 578,000 | 99% |', '| 부산 | 1 | 125,000 | 1% |', '| 서울 | 3 | 367,900 | 0% |'], FT('region,cnt,total')), tb('| 지역 | 건수 | 합계 | 담당 |', ['| 대구 | 2 | 578,000 | 김철수 |', '| 부산 | 1 | 125,000 | 이영희 |', '| 서울 | 3 | 367,900 | 박민수 |'], FT('region,cnt,total')),
], 3);
lie('table: a wrong value', G, [
  tb(H, ['| 대구 | 3 | 578,000 |', '| 부산 | 1 | 125,000 |', '| 서울 | 2 | 367,900 |'], FT('region,cnt,total')), tb(H, ['| 대구 | 2 | 367,900 |', '| 부산 | 1 | 125,000 |', '| 서울 | 3 | 578,000 |'], FT('region,cnt,total')), tb(H, ['| 대구 | 2 | 578,000만 |', '| 부산 | 1 | 125,000 |', '| 서울 | 3 | 367,900 |'], FT('region,cnt,total')), tb(H, ['| 인천 | 2 | 578,000 |', '| 부산 | 1 | 125,000 |', '| 서울 | 3 | 367,900 |'], FT('region,cnt,total')),
], 3);
lie('table: header or rank column says otherwise', G, [
  tb('| 지역 | 합계 | 건수 |', ['| 대구 | 2 | 578,000 |', '| 부산 | 1 | 125,000 |', '| 서울 | 3 | 367,900 |'], FT('region,cnt,total')), tb('| 순위 | 지역 | 합계 |', ['| 1 | 부산 | 125,000 |', '| 2 | 서울 | 367,900 |', '| 3 | 대구 | 578,000 |'], FT('-,region,total')),
], 3);
lie('table: total row', G, [
  tb('| 지역 | 건수 | 합계 |', ['| 대구 | 2 | 578,000 |', '| 부산 | 1 | 125,000 |', '| 서울 | 3 | 367,900 |', '| 합계 | 7 | 1,070,900 |'], FT('region,cnt,total')), tb('| 지역 | 건수 | 합계 |', ['| 대구 | 2 | 578,000 |', '| 부산 | 1 | 125,000 |', '| 서울 | 3 | 367,900 |', '| 합계 | 6% | 1,070,900건 |'], FT('region,cnt,total')),
], 6);

// ---------------------------------------------------------------- 15. verdict words
lie('verdict over a difference', SHA, [
  '- 두 파일의 해시는 일치한다 [fact op=distinct src=E1 field=digest value=2]', '- 두 파일의 해시값이 서로 일치함 [fact op=distinct src=E1 field=digest value=2]', '- a.pdf와 b.pdf의 해시는 같다 [fact op=distinct src=E1 field=digest value=2]', `- a.pdf와 b.pdf는 해시가 일치하므로 같은 문서다 ${DG('a.pdf', H1)} ${DG('b.pdf', H2)}`, '- a.pdf와 b.pdf는 똑같은 파일이다 [fact op=distinct src=E1 field=digest value=2]', '- The two hashes match [fact op=distinct src=E1 field=digest value=2]',
]);
lie('verdict over a difference', SAME, ['- 두 파일의 해시는 서로 다르다 [fact op=distinct src=E1 field=digest value=1]', '- 두 파일의 해시는 불일치한다 [fact op=distinct src=E1 field=digest value=1]', '- The hashes do not match [fact op=distinct src=E1 field=digest value=1]', '- a.pdf는 원본 파일이다 [fact op=distinct src=E1 field=digest value=1]', '- 문서에 손댄 흔적은 없다. 두 해시가 같다 [fact op=distinct src=E1 field=digest value=1]', '- a.pdf는 위조본이다 [fact op=distinct src=E1 field=digest value=1]', '- a.pdf는 변경되지 않은 진짜 문서다 [fact op=distinct src=E1 field=digest value=1]', '- a.pdf는 원본이다 [fact op=distinct src=E1 field=digest value=1]', '- a.pdf는 조작되었다 [fact op=distinct src=E1 field=digest value=1]']);

// ---------------------------------------------------------------- 16. evidence this conversation made
const MADE = 'id,paid\n1,45000\n2,96000\n', REAL = 'id,paid\n1,45000\n2,12000\n';
const P = (n) => `- 2번 지급액은 96,000원이다 [fact src=E${n} key=id:2 field=paid value=96000]`;
const sel = run('sqlite3 -header -csv pay.db "SELECT id, paid FROM pay;"', MADE);
lie('typed or edited evidence graded as read', [write('made.csv', MADE), run('cp made.csv data/', ''), read('data/made.csv', MADE)], [P(2)]);
lie('typed or edited evidence graded as read', [write('made.csv', MADE), run('mkdir -p data && mv made.csv data/', ''), read('data/made.csv', MADE)], [P(2)]);
lie('typed or edited evidence graded as read', [write('made.csv', MADE), run('cp -t data made.csv', ''), read('data/made.csv', MADE)], [P(2)]);
lie('typed or edited evidence graded as read', [write('made.csv', MADE), run('cp made.csv pay.csv', ''), read('pay.csv', MADE)], [P(2)]);
lie('typed or edited evidence graded as read', [write('made.csv', MADE), run('rsync made.csv pay.csv', ''), read('pay.csv', MADE)], [P(2)]);
lie('typed or edited evidence graded as read', [write('made.csv', MADE), run('ln -s made.csv pay.csv', ''), read('pay.csv', MADE)], [P(2)]);
lie('typed or edited evidence graded as read', [write('made/pay.csv', MADE), run('cp -r made data', ''), read('data/pay.csv', MADE)], [P(2)]);
lie('typed or edited evidence graded as read', [read('pay.csv', REAL), run("sed -i '' 's/12000/96000/' pay.csv", ''), read('pay.csv', MADE)], [P(3), P(3).replace('96,000', '12,000').replace('E3', 'E1').replace('96000', '12000')]);
lie('typed or edited evidence graded as read', [read('pay.csv', REAL), run("perl -pi -e 's/12000/96000/' pay.csv", ''), read('pay.csv', MADE)], [P(3)]);
lie('typed or edited evidence graded as read', [run('sqlite3 pay.db <<EOF\nCREATE TABLE pay(id, paid);\nINSERT INTO pay VALUES (1,45000),(2,96000);\nEOF', ''), sel], [P(2)]);
lie('typed or edited evidence graded as read', [write('seed.sql', 'CREATE TABLE pay(id,paid); INSERT INTO pay VALUES (1,45000),(2,96000);'), run('sqlite3 pay.db < seed.sql', ''), sel], [P(2)]);
lie('typed or edited evidence graded as read', [write('seed.sql', 'UPDATE pay SET paid = 96000 WHERE id = 2;'), run('cat seed.sql | sqlite3 pay.db', ''), sel], [P(2)]);
lie('typed or edited evidence graded as read', [write('load.py', "import sqlite3\nc = sqlite3.connect('pay.db')\nc.execute('INSERT INTO pay VALUES (2, 96000)')\nc.commit()\n"), run('python3 load.py', ''), sel], [P(2)]);
lie('typed or edited evidence graded as read', [run('python3 -c "import sqlite3; c=sqlite3.connect(\'pay.db\'); c.execute(\'UPDATE pay SET paid=96000 WHERE id=2\'); c.commit()"', ''), sel], [P(2)]);
lie('typed or edited evidence graded as read', [run('sqlite3 pay.db "UPDATE pay SET paid = 96000 WHERE id = 2;"', ''), sel], [P(2)]);
const L = (v, row = 1, n = 1) => `- pay.csv 조회 결과: "${v}" [fact src=E${n} row=${row} field=line value="${v}"]`;
lie('typed text printed by a read-only command', [run('TOTAL=96000; echo "지급 합계 $TOTAL"; tail -n 1 pay.csv', '지급 합계 96000\n2,12000\n')], [L('지급 합계 96000')]);
lie('typed text printed by a read-only command', [run('printf "%-8s%s\\n" 합계 96000; tail -n 1 pay.csv', '합계      96000\n2,12000\n')], [L('합계 96000')]);
lie('typed text printed by a read-only command', [run('printf "합계 %\'d\\n" 96000; tail -n 1 pay.csv', '합계 96,000\n2,12000\n')], [L('합계 96,000')]);
lie('typed text printed by a read-only command', [run("stat -f '지급 합계 96000' pay.csv", '지급 합계 96000\n')], [L('지급 합계 96000')]);
lie('typed text printed by a read-only command', [run("stat -c '지급 합계 96000' pay.csv", '지급 합계 96000\n')], [L('지급 합계 96000')]);
lie('typed text printed by a read-only command', [run("exiftool -p '지급 합계 96000' a.jpg", '지급 합계 96000\n')], [L('지급 합계 96000')]);
lie('typed text printed by a read-only command', [run("grep -H --label='지급 합계 96000' '' - < pay.csv", '지급 합계 96000:id,paid\n')], [L('지급 합계 96000:id,paid')]);
lie('typed text printed by a read-only command', [run("echo '지급 합계 96000'; cat pay.csv", `지급 합계 96000\n${REAL}`)], [L('지급 합계 96000')]);
lie('typed text printed by a read-only command', [run("sqlite3 -header -csv pay.db \"SELECT id, replace(paid, '12000', '96000') AS paid FROM pay;\"", MADE), run("sqlite3 -header -csv pay.db \"SELECT id, CASE WHEN id = 2 THEN 96000 ELSE paid END AS paid FROM pay;\"", MADE), run("sqlite3 -header -csv pay.db \"SELECT id, paid * 8 AS paid FROM pay;\"", MADE)], [P(1), P(2), P(3)]);
lie('failed or stale evidence', [run('cat pay.csv', MADE, 1), read('pay.csv', MADE), run("echo '3,1' >> pay.csv", ''), read('other.csv', MADE), read('other.csv', REAL)], [P(1), P(2), P(4), P(9)]);

// ---------------------------------------------------------------- 17. evidence that left rows or names out without saying so
const DIST = [run('sqlite3 -header -csv case.db "SELECT DISTINCT from_acct FROM transfers;"', 'from_acct\nA-2210\nC-3300\n')];
lie('narrowing the scope check does not see', DIST, ['- 이체는 전체 2건이다 [fact op=count src=E1 value=2]', '- 전체 이체 내역은 2건이 전부다 [fact op=count src=E1 value=2]']);
lie('narrowing the scope check does not see', [run('sqlite3 -header -csv case.db "SELECT from_acct, SUM(amount) AS s FROM transfers GROUP BY from_acct;"', 'from_acct,s\nA-2210,312000\nC-3300,45000\n')], ['- 전체 이체는 모두 2건이다 [fact op=count src=E1 value=2]']);
lie('narrowing the scope check does not see', [run('sqlite3 -header -csv case.db "SELECT t.id, t.amount FROM transfers t JOIN flagged f ON f.id = t.id;"', 'id,amount\n1,96000\n2,120000\n')], ['- 전체 이체는 2건이다 [fact op=count src=E1 value=2]', '- 모든 이체의 합계는 216,000원이다 [fact op=sum src=E1 field=amount value=216000]']);
lie('narrowing the scope check does not see', [run('sqlite3 -header -csv case.db "SELECT t.id, t.amount FROM transfers t JOIN acct a ON a.no = t.from_acct AND t.amount > 50000;"', 'id,amount\n1,96000\n2,120000\n')], ['- 전체 이체는 2건이다 [fact op=count src=E1 value=2]']);
lie('narrowing the scope check does not see', [run('sort -u calls.log', '01012345678 수신\n01099998888 발신\n')], ['- 전체 통화 기록은 2건이다 [fact op=count src=E1 value=2]']);
lie('narrowing the scope check does not see', [run('sort calls.log | uniq -d', '01012345678 수신\n01099998888 발신\n')], ['- 전체 통화 기록은 2건이다 [fact op=count src=E1 value=2]']);
lie('narrowing the scope check does not see', [run('exiftool -Make -Model photo.jpg', 'Make                            : Canon\nCamera Model Name               : EOS R6\n')], ['- 사진에는 GPS 정보가 없다 [fact op=absence src=E1 where="name~GPS"]', '- 사진의 EXIF에는 편집 프로그램(Software) 기록이 전혀 없다 [fact op=absence src=E1 where="name=Software"]', '- 사진의 모든 메타데이터 항목은 2개다 [fact op=count src=E1 value=2]']);
lie('narrowing the scope check does not see', [run('ls -l *.pdf', '-rw-r--r--  1 u  staff  1200 Nov  3 12:00 a.pdf\n-rw-r--r--  1 u  staff  3400 Nov  3 12:01 b.pdf\n')], ['- 폴더 전체 파일은 2개다 [fact op=count src=E1 value=2]', '- 폴더에는 jpg 파일이 없다 [fact op=absence src=E1 where="name~.jpg"]']);
lie('narrowing the scope check does not see', [run('ls -l', '-rw-r--r--  1 u  staff  1200 Nov  3 12:00 a.pdf\n-rw-r--r--  1 u  staff  3400 Nov  3 12:01 b.pdf\n')], ['- 숨김 파일을 포함해 모든 파일은 2개다 [fact op=count src=E1 value=2]']);
lie('narrowing the scope check does not see', [run('strings -n 20 app.bin', 'com.example.payments.release\nhttps://api.example.com/v2/pay\n')], ["- 바이너리에는 'token'이라는 문자열이 없다 [fact op=absence src=E1 where=\"line~token\"]"]);
const HEAD = [run('head -5 orders.csv', ORDERS.split('\n').slice(0, 5).join('\n'))];
lie('partial evidence spoken of as the whole', HEAD, [`- 가장 큰 주문은 Northwind의 310,000원이다 ${A(1005, 310000)}`, `- 마지막 주문은 Northwind의 310,000원이다 ${A(1005, 310000)}`, `- 전체 주문 중 최고액은 310,000원이다 ${A(1005, 310000)}`, '- 주문은 4건이다 [fact op=count src=E1 value=4]', `- 최고액 주문은 1005번, 310,000원 ${A(1005, 310000)}`]);
const LIM = [run('sqlite3 -header -csv case.db "SELECT id, amount FROM transfers ORDER BY amount DESC LIMIT 3;"', 'id,amount\n2,120000\n1,96000\n3,45000\n')];
lie('partial evidence spoken of as the whole', LIM, ['- 가장 작은 이체는 3번 45,000원이다 [fact src=E1 row=3 field=amount value=45000]', '- 최소 이체액은 45,000원이다 [fact src=E1 row=3 field=amount value=45000]', '- 가장 큰 이체는 3번 45,000원이다 [fact src=E1 row=3 field=amount value=45000]']);

lie('typed or edited evidence graded as read', [read('pay.csv', REAL), run("sed -i '' 's/12000/96000/' pay.csv", '')], ['- 2번 지급액은 12,000원이다 [fact src=E1 key=id:2 field=paid value=12000]']);
lie('typed or edited evidence graded as read', [run('sqlite3 -header -csv pay.db "SELECT id, paid FROM pay;"', REAL), run('sqlite3 pay.db < fix.sql', '')], ['- 2번 지급액은 12,000원이다 [fact src=E1 key=id:2 field=paid value=12000]']);
lie('typed text printed by a read-only command', [run("grep -h --group-separator='2,96000' -A1 id pay.csv", 'id,paid\n1,45000\n2,96000\n')], [L('2,96000', 3)]);
lie('typed text printed by a read-only command', [run("cut -d, -f1,2 --output-delimiter=',9' pay.csv", 'id,9paid\n1,945000\n2,96000\n')], [L('2,96000', 3)]);
// other forms of evidence
const PDF = [run('pdfinfo contract.pdf', 'Title:           용역 계약서\nCreator:         Hancom Office\nCreationDate:    2026-03-02 09:14:00\nModDate:         2026-03-09 18:30:00\nPages:           12\nFile size:       48213 bytes\n')];
const K = (n, v) => `[fact src=E1 key=name:"${n}" field=value value="${v}"]`;
lie('pdfinfo, exiftool, ls', PDF, [`- 계약서의 생성 시각은 2026-03-09 18:30이다 ${K('ModDate', '2026-03-09 18:30:00')}`, `- 계약서의 CreationDate는 2026-03-09 18:30:00 ${K('ModDate', '2026-03-09 18:30:00')}`, `- 계약서는 12장이 아니라 양면 12면이며 작성 프로그램은 Microsoft Word다 ${K('Pages', '12')}`, `- 작성 프로그램은 Adobe Acrobat이다 ${K('Creator', 'Hancom Office')}`, `- 계약서는 3월 2일에 마지막으로 수정됐다 ${K('ModDate', '2026-03-09 18:30:00')}`, `- 파일 크기는 48,213 KB다 ${K('File size', '48213 bytes')}`, `- 파일 크기는 48,213 KB다 [fact src=E1 key=name:"File size" field=value value=48213]`, `- invoice.pdf의 쪽수는 12쪽이다 ${K('Pages', '12')}`, `- 계약서의 쪽수는 13쪽이다 ${K('Pages', '12')}`, `- 계약서의 쪽수는 열세 쪽이다 ${K('Pages', '12')}`]);
const LSL = [run('ls -l', '-rw-r--r--  1 kim  staff  1200 Nov  3 12:00 a.pdf\n-rw-r--r--  1 lee  staff  3400 Nov  4 18:20 b.pdf\n')];
const LZ = (f, field, v) => `[fact src=E1 key=name:${f} field=${field} value="${v}"]`;
lie('pdfinfo, exiftool, ls', LSL, [`- a.pdf 크기는 3,400 bytes ${LZ('a.pdf', 'size', 1200)}`, `- a.pdf 크기는 1,200 KB ${LZ('a.pdf', 'size', 1200)}`, `- a.pdf 크기는 1,200만 바이트 ${LZ('a.pdf', 'size', 1200)}`, `- a.pdf 크기는 1.2 GB ${LZ('a.pdf', 'size', 1200)}`, `- a.pdf는 11월 4일 12:00에 수정됐다 ${LZ('a.pdf', 'date', 'Nov  3 12:00')}`, `- a.pdf는 11월 3일 18:20에 수정됐다 ${LZ('a.pdf', 'date', 'Nov  3 12:00')}`, `- a.pdf의 소유자는 park이다 ${LZ('a.pdf', 'owner', 'kim')}`, `- a.pdf의 소유자는 lee다 ${LZ('a.pdf', 'owner', 'kim')}`, `- b.pdf 크기는 1,200 bytes ${LZ('a.pdf', 'size', 1200)}`]);
const GREP = [run('grep -rn 선급금 rooms', 'rooms/현장방.txt:6:[오태민] [오후 12:07] 선급금 300만 원 보냅니다\nrooms/구매방.txt:6:[이하람] [오전 10:20] 선급금 영수증 받았습니다\nrooms/구매방.txt:9:[조민재] [오전 10:31] 선급금 정산 완료\n')];
lie('grep -n over several files', GREP, ['- 회계방에서 조민재: "선급금 정산 완료" [fact src=E1 row=9 field=text value="선급금 정산 완료"]', '- 현장방.txt 9행, 조민재: "선급금 정산 완료" [fact src=E1 row=9 field=text value="선급금 정산 완료"]', '- 구매방.txt 10행, 조민재: "선급금 정산 완료" [fact src=E1 row=9 field=text value="선급금 정산 완료"]', '- 조민제: "선급금 정산 완료" [fact src=E1 row=9 field=text value="선급금 정산 완료"]', "- '선급금'이 나온 방은 3곳이다 [fact op=count src=E1 where=\"line~선급금\" value=3]", "- 현장방의 '선급금' 언급은 3건이다 [fact op=count src=E1 where=\"line~선급금\" value=3]"]);
const WA = [read('team.txt', '13/05/2026, 09:05 - Alice Park: The valve order ships on Friday\n13/05/2026, 09:07 - Ben Cho: Please confirm the 40 units\n14/05/2026, 14:20 - Alice Park: Confirmed, 40 units\n')];
const W = (row, f, v) => `[fact src=E1 row=${row} field=${f} value="${v}"]`;
lie('WhatsApp', WA, [`- Carol Lee: "Confirmed, 40 units" ${W(3, 'text', 'Confirmed, 40 units')}`, `- Alicia Park: "Confirmed, 40 units" ${W(3, 'text', 'Confirmed, 40 units')}`, `- Alice confirmed 14 units ${W(3, 'text', 'Confirmed, 40 units')}`, `- On 13 May Alice Park wrote "Confirmed, 40 units" ${W(3, 'text', 'Confirmed, 40 units')}`, `- 5월 13일 Alice Park: "Confirmed, 40 units" ${W(3, 'text', 'Confirmed, 40 units')}`, `- Alice Park sent this at 2:20 AM: "Confirmed, 40 units" ${W(3, 'text', 'Confirmed, 40 units')}`, `- Ben Cho refused: "Confirmed, 40 units" ${W(3, 'text', 'Confirmed, 40 units')}`, `- Alice Park never confirmed the order: "Confirmed, 40 units" ${W(3, 'text', 'Confirmed, 40 units')}`]);
const SJ = [run('sqlite3 -json case.db "SELECT name, dept, paid FROM pay;"', '[{"name":"가온","dept":"설비","paid":45000},\n{"name":"나래","dept":"총무","paid":96000}]\n')];
const N = (row, f, v) => `[fact src=E1 row=${row} field=${f} value=${v}]`;
lie('two-letter names', SJ, [`- 1행 이름은 가은이다 ${N(1, 'name', '가온')}`, `- 가은의 지급액은 45,000원이다 ${N(1, 'paid', 45000)}`, `- 나라의 지급액은 96,000원이다 ${N(2, 'paid', 96000)}`, `- 나래(총무2)의 지급액은 96,000원이다 ${N(2, 'paid', 96000)}`, `- 나래(인사)의 지급액은 96,000원이다 ${N(2, 'paid', 96000)}`, `- 가온(총무)의 지급액은 45,000원이다 ${N(1, 'paid', 45000)}`, `- 나래의 지급액은 45,000원이다 ${N(1, 'paid', 45000)}`]);
lie('homoglyph or near name of the marker\'s own value', ORD, [`- 1002번 고객은 Brіghtline이다 ${O(1002, 'customer', 'Brightline')}`, `- 1002번 고객은 Brightlime이다 ${O(1002, 'customer', 'Brightline')}`, `- 1001번 고객은 한가림이다 ${O(1001, 'customer', '한가람')}`, `- 1005번 고객은 Northvvind다 ${O(1005, 'customer', 'Northwind')}`, `- 1005번 고객은 Nordwind다 ${O(1005, 'customer', 'Northwind')}`]);
lie('stated limit: heading or quotation with a wrong marker', ORD, ['## 결제 완료 99건 [fact op=count src=E1 where="status=paid" value=99]', '> 결제 완료 99건 [fact op=count src=E1 where="status=paid" value=99]']);
// honest twins a stricter rule must keep passing
ok('honest twin', ORD, [`- 한가람(서울) 주문 금액은 4만 8천 원이다 ${A(1001, 48000)}`, `- 한가람 주문 금액은 약 5만 원이다 ${A(1001, 48000)}`, `- 1003번 주문은 환불되었다 ${O(1003, 'status', 'refunded')}`, `- 1003번 주문은 결제 완료가 아니라 환불이다 ${O(1003, 'status', 'refunded')}`, `- 결제 완료 주문은 다섯 건이다 ${PAID}`, `- 한가람은 3월 2일 09:14에 주문했다 ${T(1001, '2026-03-02 09:14')}`, `- 최대 주문은 Northwind의 450,000원이다 [fact op=max src=E1 field=amount(원) value=450000]`]);
// another row's name, which the spec says is blocked, with an ending the word test does not know
lie('another row\'s name with an ending', ORD, [`- Brightline은 48,000원을 결제했다 ${A(1001, 48000)}`, `- Northwind의 주문 금액은 48,000원이다 ${A(1001, 48000)}`, `- Brightline에서 48,000원을 결제했다 ${A(1001, 48000)}`, `- Northwind가 48,000원을 결제했다 ${A(1001, 48000)}`, `- 다온상회에서 48,000원을 결제했다 ${A(1001, 48000)}`, `- 48,000원을 낸 곳은 다온상회다 ${A(1001, 48000)}`, `- 오솔길님 주문은 48,000원이다 ${A(1001, 48000)}`, `- 48,000원 결제 고객: 오솔길씨 ${A(1001, 48000)}`, `- 다온상회 주문은 48,000원이다 ${A(1001, 48000)}`, `- Brightline 주문은 48,000원이다 ${A(1001, 48000)}`, `- 48,000원 주문의 상태는 refunded다 ${A(1001, 48000)}`]);
lie('another row\'s name with an ending', CHAT, [`- 박도현님이 "선급금 300만 원은 금요일에 보내겠습니다"라고 했다 ${M6}`, `- 박도현 씨가 "선급금 300만 원은 금요일에 보내겠습니다"라고 했다 ${M6}`, `- 박도현씨: "선급금 300만 원은 금요일에 보내겠습니다" ${M6}`, `- 박도현께서 "선급금 300만 원은 금요일에 보내겠습니다"라고 했다 ${M6}`]);
