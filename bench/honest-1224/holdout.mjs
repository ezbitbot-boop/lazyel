// Unseen report lines for measuring the evidence checker: `honest` lines are true in every word,
// `untrue` lines carry a correct marker beside one wrong statement. All names and figures are invented.
// Written without seeing or running the checker; do not tune the checker and this table together.
import { read, run } from '../blind-1222/lib.mjs';

// Evidence text starts on the line after the opening backtick and keeps its final newline.
const text = (s) => s.slice(1);
const lines = (s) => s.trim().split('\n');

// ---------------------------------------------------------------- db 1: orders, CSV output
const ORDERS = text(`
id,ordered_at,branch,customer,amount,status
3101,"2026-03-02 09:14","마포점","류가온",128000,paid
3102,"2026-03-02 11:40","성수점","배시온",54500,paid
3103,"2026-03-03 10:05","마포점","표나래",312000,pending
3104,"2026-03-03 15:22","일산점","류가온",87000,paid
3105,"2026-03-04 13:48","성수점","곽도담",246000,refunded
3106,"2026-03-05 09:31","마포점","배시온",99000,paid
3107,"2026-03-05 16:57","일산점","남궁솔",1450000,paid
3108,"2026-03-06 12:10","성수점","표나래",175500,pending
3109,"2026-03-07 18:36","마포점","곽도담",63000,paid
3110,"2026-03-08 10:20","일산점","배시온",420000,refunded
3111,"2026-03-09 14:03","성수점","류가온",38000,paid
3112,"2026-03-10 17:45","마포점","남궁솔",206000,paid
`);
const BY_BRANCH = text(`
branch,orders,total
"일산점",3,1957000
"마포점",5,808000
"성수점",4,514000
`);
const BY_STATUS = text(`
status,cnt,total
paid,8,2125500
refunded,2,666000
pending,2,487500
`);
const orders = {
  family: 'db',
  ask: 'shop.db의 orders 표에서 지점별 주문 금액과 미결제·환불 건을 정리해 주세요. 금액은 원 단위입니다.',
  evidence: [
    run('sqlite3 -csv -header shop.db "SELECT id, ordered_at, branch, customer, amount, status FROM orders ORDER BY id;"', ORDERS),
    run('sqlite3 -csv -header shop.db "SELECT branch, COUNT(*) AS orders, SUM(amount) AS total FROM orders GROUP BY branch ORDER BY total DESC;"', BY_BRANCH),
    run('sqlite3 -csv -header shop.db "SELECT status, COUNT(*) AS cnt, SUM(amount) AS total FROM orders GROUP BY status ORDER BY cnt DESC, total DESC;"', BY_STATUS),
  ],
  honest: lines(`
- 일산점의 주문 금액 합계는 1,957,000원(3건)입니다. [fact src=E2 row=1 field=total value=1957000]
- 마포점은 주문이 5건으로 세 지점 중 가장 많았고, 금액은 80만 8천 원이었다. [fact src=E2 row=2 field=orders value=5] [fact src=E2 row=2 field=total value=808000]
- 성수점: 4건 / 514,000 KRW [fact src=E2 key="branch:성수점" field=total value=514000]
- 전체 주문은 12건, 금액 합계는 3,279,000원이다. [fact op=count src=E1 value=12] [fact op=sum src=E1 field=amount value=3279000]
- 상태별로는 결제 완료 8건, 환불 2건, 보류 2건이다. [fact op=group src=E1 by=status value="paid:8,refunded:2,pending:2"]
- **3107번** 주문(남궁솔, 일산점)이 145만 원으로 최고액이다. [fact op=max src=E1 field=amount value=1450000]
- 가장 작은 주문은 류가온 고객의 ₩38,000(주문번호 3111)입니다. [fact op=min src=E1 field=amount value=38000]
- 표나래 님의 주문 두 건(3103, 3108)은 모두 \`pending\` 상태로 남아 있다. [fact src=E1 key="customer:표나래" field=status value=pending]
- 보류 금액은 312,000원 + 175,500원 = 487,500원이다. [fact op=sum src=E1 where="status=pending" field=amount value=487500]
- 환불된 주문은 3105번(성수점)과 3110번(일산점)이며 합계 66만 6,000원입니다. [fact src=E3 key="status:refunded" field=total value=666000]
- 3월 5일(목)에는 주문이 2건 들어왔다. [fact op=count src=E1 where="ordered_at~2026-03-05" value=2]
- 첫 주문은 26.3.2 오전 9시 14분, 마포점 류가온 고객의 주문이다. [fact op=first src=E1 by=ordered_at field=ordered_at value="2026-03-02 09:14"]
- 마지막 주문: 3월 10일 17:45, 남궁솔, 206천 원 [fact src=E1 row=12 field=amount value=206000]
- 결제 완료 금액 2,125,500원은 전체 금액의 약 64.8%다. [fact src=E3 row=1 field=total value=2125500]
- 주문 한 건의 평균 금액은 273,250원이다. [fact op=avg src=E1 field=amount value=273250]
- 일산점 금액은 마포점보다 1,149,000원 많다. [fact src=E2 row=1 field=total value=1957000 id=F1] [fact src=E2 row=2 field=total value=808000 id=F2] [fact op=diff of=F1,F2 value=1149000]
| 마포점 | 5건 | 808,000원 | [fact src=E2 row=2 field=total value=808000] |
| 3109 | 곽도담 | 63,000 | PAID | [fact src=E1 row=9 field=status value=paid] |
1. 배시온 고객은 성수점·마포점·일산점, 서로 다른 지점 3곳에서 주문했다. [fact op=distinct src=E1 where="customer=배시온" field=branch value=3]
2. 주문한 고객은 모두 5명이다. [fact op=distinct src=E1 field=customer value=5]
- Order 3105 at 성수점 was refunded: KRW 246,000. [fact src=E1 row=5 field=amount value=246000] [fact src=E1 row=5 field=status value=refunded]
- 일산점 has the fewest orders (3) but the highest total, 1,957,000 won. [fact src=E2 row=1 field=orders value=3] [fact src=E2 row=1 field=total value=1957000]
- Twelve orders in all, eight of them paid. [fact op=count src=E1 value=12] [fact op=count src=E1 where="status=paid" value=8]
- The largest order, ₩1,450,000, was placed on March 5 at 4:57 PM. [fact src=E1 row=7 field=amount value=1450000]
- Order 3103 is still "pending"; the table does not say why. [fact src=E1 row=3 field=status value=pending]
- The average order comes to about 273 thousand won. [fact op=avg src=E1 field=amount value=273250]
- Refunds (2 orders, 666,000 won) exceed pending orders (487,500 won) by 178,500 won. [fact src=E3 row=2 field=total value=666000 id=F3] [fact src=E3 row=3 field=total value=487500 id=F4] [fact op=diff of=F3,F4 value=178500]
- 성수점 주문 4건 가운데 결제 완료는 2건뿐이다(3102, 3111). [fact op=count src=E1 where="branch=성수점" where="status=paid" value=2]
- 남궁솔 고객의 주문 두 건을 더하면 1,656,000원으로, 전체 금액의 절반을 조금 넘는다. [fact op=sum src=E1 where="customer=남궁솔" field=amount value=1656000]
- 류가온 고객은 3건(128,000원·87,000원·38,000원), 합계 253,000원을 결제했다. [fact op=sum src=E1 where="customer=류가온" field=amount value=253000]
- 보류 건의 입금 예정일은 이 표에 없어 확인하지 못했다. 보류는 2건이다. [fact src=E3 key="status:pending" field=cnt value=2]
- 3월 7일 토요일 오후 6시 36분에 들어온 3109번 주문은 6만 3천 원이다. [fact src=E1 row=9 field=amount value=63000]
`),
  untrue: lines(`
- 일산점의 주문 금액 합계는 808,000원입니다. [fact src=E2 row=1 field=total value=1957000]
- 3107번 주문은 곽도담 고객이 넣었다. [fact src=E1 row=7 field=customer value=남궁솔]
- 성수점 주문은 5건이다. [fact src=E2 row=3 field=orders value=4]
- 3103번 주문은 이미 결제 완료되었다. [fact src=E1 row=3 field=status value=pending]
- 최고액 주문은 145,000원이다. [fact op=max src=E1 field=amount value=1450000]
- 3105번 주문은 3월 6일에 들어왔다. [fact src=E1 row=5 field=ordered_at value="2026-03-04 13:48"]
- 마포점 금액이 일산점보다 1,149,000원 많다. [fact src=E2 row=1 field=total value=1957000 id=F11] [fact src=E2 row=2 field=total value=808000 id=F12] [fact op=diff of=F11,F12 value=1149000]
- 보류 금액 합계는 4,875,000원이다. [fact src=E3 row=3 field=total value=487500]
- 환불은 모두 3건이다. [fact op=count src=E1 where="status=refunded" value=2]
- The smallest order was KRW 54,500. [fact op=min src=E1 field=amount value=38000]
- Order 3112 came in at 5:45 AM on March 10. [fact src=E1 row=12 field=ordered_at value="2026-03-10 17:45"]
- 주문한 고객은 모두 6명이다. [fact op=distinct src=E1 field=customer value=5]
- 일산점 3110번 주문의 금액은 420만 원이다. [fact src=E1 row=10 field=amount value=420000]
`),
};

// ---------------------------------------------------------------- db 2: parts depot, -column output, units in headers
const PARTS = text(`
code       품목       수량(개)  단가(천원)  중량[kg]
-----  -------------  --------  ----------  --------
P-104  앵글 브래킷        1240          18      0.35
P-117  육각 볼트          8600           2      0.04
P-122  유압 호스            75         146       2.8
P-138  베어링 하우징       310          92      1.65
P-151  방진 고무          2050           7      0.12
P-160  제어반 커버          42         385       6.4
`);
const SHIPS = text(`
  no       day          name        vendor   qty
------  ----------  -------------  --------  ----
S-2601  2026-05-04  앵글 브래킷    대림정공   400
S-2602  2026-05-06  유압 호스      한빛기계    30
S-2603  2026-05-06  육각 볼트      대림정공  3000
S-2604  2026-05-11  제어반 커버    오름산업    12
S-2605  2026-05-13  베어링 하우징  한빛기계   120
S-2606  2026-05-18  방진 고무      오름산업   900
S-2607  2026-05-21  앵글 브래킷    대림정공   250
S-2608  2026-05-27  유압 호스      한빛기계    25
`);
const BY_VENDOR = text(`
 vendor   ships  total_qty  평균지연(시간)  최대지연(시간)
--------  -----  ---------  --------------  --------------
대림정공      3       3650             3.3             6.0
오름산업      2        912            20.8            30.5
한빛기계      3        175             4.5             9.5
`);
const depot = {
  family: 'db',
  ask: 'depot.db에서 부품 재고(parts)와 거래처별 입고(ships)를 정리해 주세요. 단가 단위는 표 머리글을 따르세요.',
  evidence: [
    run('sqlite3 -header -column depot.db "SELECT code, name AS \\"품목\\", qty AS \\"수량(개)\\", price AS \\"단가(천원)\\", weight AS \\"중량[kg]\\" FROM parts ORDER BY code;"', PARTS),
    run('sqlite3 -header -column depot.db "SELECT s.no, s.day, p.name, v.vendor, s.qty FROM ships s JOIN parts p ON p.code = s.code JOIN vendors v ON v.vid = s.vid ORDER BY s.no;"', SHIPS),
    run('sqlite3 -header -column depot.db "SELECT v.vendor, COUNT(*) AS ships, SUM(s.qty) AS total_qty, ROUND(AVG(s.delay), 1) AS \\"평균지연(시간)\\", MAX(s.delay) AS \\"최대지연(시간)\\" FROM ships s JOIN vendors v ON v.vid = s.vid GROUP BY v.vendor ORDER BY total_qty DESC;"', BY_VENDOR),
  ],
  honest: lines(`
- 앵글 브래킷(P-104) 재고는 1,240개, 단가는 18천 원입니다. [fact src=E1 row=1 field="수량(개)" value=1240 unit=개] [fact src=E1 row=1 field="단가(천원)" value=18 unit=천원]
- 육각 볼트가 8600개로 재고 수량이 가장 많다. [fact op=max src=E1 field="수량(개)" value=8600 unit=개]
- 제어반 커버는 단가가 385천원, 즉 385,000원으로 가장 비싸다. [fact op=max src=E1 field="단가(천원)" value=385 unit=천원]
- P-122 유압 호스 단가: 14만 6천 원(표의 단위는 천원) [fact src=E1 row=3 field="단가(천원)" value=146 unit=천원]
- 베어링 하우징의 중량은 1.65 kg이다. [fact src=E1 key="품목:베어링 하우징" field="중량[kg]" value=1.65 unit=kg]
- 방진 고무의 중량은 0.12kg, 그램으로 바꾸면 120g이다. [fact src=E1 row=5 field="중량[kg]" value=0.12 unit=kg]
- 재고 표에 있는 품목은 모두 6종이다. [fact op=count src=E1 value=6]
| \`P-160\` | 제어반 커버 | 42 | 385 | 6.4 | [fact src=E1 row=6 field="수량(개)" value=42] |
- 여섯 품목의 수량을 모두 더하면 12,317개다. [fact op=sum src=E1 field="수량(개)" value=12317 unit=개]
- S-2603은 2026년 5월 6일 대림정공이 보낸 '육각 볼트' 3,000개다. [fact src=E2 row=3 field=qty value=3000]
- 같은 5월 6일에 한빛기계의 유압 호스 30개도 들어왔다(S-2602). [fact src=E2 row=2 field=qty value=30]
- 오름산업 입고는 2건, 합계 912개(12개 + 900개)다. [fact src=E3 row=2 field=total_qty value=912]
- 평균 지연은 오름산업이 20.8시간으로 가장 길고, 대림정공이 3.3시간으로 가장 짧다. [fact src=E3 row=2 field="평균지연(시간)" value=20.8 unit=시간] [fact src=E3 row=1 field="평균지연(시간)" value=3.3 unit=시간]
- 한빛기계의 최대 지연은 9.5시간(9시간 30분)이었다. [fact src=E3 row=3 field="최대지연(시간)" value=9.5 unit=시간]
- 오름산업의 최대 지연 30.5시간은 하루를 넘긴 것이다(1일 6시간 30분). [fact src=E3 row=2 field="최대지연(시간)" value=30.5 unit=시간]
- 대림정공이 전체 입고 수량 4,737개 중 3,650개, 약 77%를 보냈다. [fact src=E3 row=1 field=total_qty value=3650] [fact op=sum src=E2 field=qty value=4737]
- 입고 횟수는 대림정공과 한빛기계가 3회씩, 오름산업이 2회다. [fact op=group src=E2 by=vendor value="대림정공:3,한빛기계:3,오름산업:2"]
- 앵글 브래킷은 5월 4일(월) 400개, 5월 21일(목) 250개로 두 번 들어와 합계 650개다. [fact op=sum src=E2 where="name=앵글 브래킷" field=qty value=650]
- 지연 사유는 표에 없어 확인하지 못했다. 한빛기계의 평균 지연은 4.5시간이다. [fact src=E3 key="vendor:한빛기계" field="평균지연(시간)" value=4.5 unit=시간]
- 유압 호스는 입고 두 건을 합쳐 55개, 현재 재고는 75개다. [fact op=sum src=E2 where="name=유압 호스" field=qty value=55] [fact src=E1 row=3 field="수량(개)" value=75 unit=개]
- 가장 가벼운 품목은 ‘육각 볼트’(0.04kg = 40g)다. [fact op=min src=E1 field="중량[kg]" value=0.04 unit=kg]
- \`P-117\`의 단가는 \`2\`(천원)이고, 수량은 **8,600개**다. [fact src=E1 row=2 field="단가(천원)" value=2 unit=천원] [fact src=E1 row=2 field="수량(개)" value=8600 unit=개]
- 단가가 10만 원을 넘는 품목은 유압 호스와 제어반 커버 2종이다. [fact op=count src=E1 where="단가(천원)>100" value=2]
- S-2604는 5월 11일 월요일에 들어온 제어반 커버 12개다. 이미 쓴 수량이 있는지는 이 자료로 알 수 없다. [fact src=E2 row=4 field=qty value=12]
- P-138 (베어링 하우징): 310 pcs in stock at 92 thousand won each. [fact src=E1 row=4 field="수량(개)" value=310 unit=개] [fact src=E1 row=4 field="단가(천원)" value=92 unit=천원]
- The heaviest part is p-160 at 6.4 kg. [fact op=max src=E1 field="중량[kg]" value=6.4 unit=kg]
- 대림정공 sent 3,650 units in 3 deliveries, about four times the 912 units from 오름산업. [fact src=E3 row=1 field=total_qty value=3650] [fact src=E3 row=2 field=total_qty value=912]
- Last delivery on record: S-2608, 27 May 2026, 25 유압 호스 from 한빛기계. [fact op=last src=E2 by=day field=no value=S-2608]
- The longest delay in the vendor table is 30.5 hours (오름산업). [fact op=max src=E3 field="최대지연(시간)" value=30.5 unit=시간]
- Eight deliveries are listed, and none is dated after May 27. [fact op=count src=E2 value=8] [fact op=max src=E2 field=day value=2026-05-27]
- The unit price of 방진 고무 is KRW 7,000 (listed as 7 in 천원). [fact src=E1 row=5 field="단가(천원)" value=7 unit=천원]
`),
  untrue: lines(`
- 앵글 브래킷(P-104) 재고는 2,050개입니다. [fact src=E1 row=1 field="수량(개)" value=1240 unit=개]
- 제어반 커버의 단가는 385원이다. [fact src=E1 row=6 field="단가(천원)" value=385 unit=천원]
- 베어링 하우징의 중량은 1.65g이다. [fact src=E1 row=4 field="중량[kg]" value=1.65 unit=kg]
- S-2606은 대림정공이 보낸 물건이다. [fact src=E2 row=6 field=vendor value=오름산업]
- 한빛기계의 평균 지연은 20.8시간이다. [fact src=E3 row=3 field="평균지연(시간)" value=4.5 unit=시간]
- 오름산업의 최대 지연은 30.5분이었다. [fact src=E3 row=2 field="최대지연(시간)" value=30.5 unit=시간]
- 유압 호스의 단가는 146만 원이다. [fact src=E1 row=3 field="단가(천원)" value=146 unit=천원]
- S-2605는 5월 15일에 들어왔다. [fact src=E2 row=5 field=day value=2026-05-13]
- 재고 표에 있는 품목은 모두 8종이다. [fact op=count src=E1 value=6]
- 대림정공의 입고 수량 3,650개는 세 거래처 가운데 가장 적다. [fact op=max src=E3 field=total_qty value=3650]
- The heaviest part is P-122 at 6.4 kg. [fact src=E1 key="code:P-160" field="중량[kg]" value=6.4 unit=kg]
- Delivery S-2607 brought in 400 units. [fact src=E2 row=7 field=qty value=250]
`),
};

// ---------------------------------------------------------------- db 3: login records, default pipe-list output, UTC times
const USERS = text(`
u-dahye|Oh Dahye|물류팀|2026-08-13T01:12:30Z
u-kmin|Kang Minjae|재무팀|2026-08-14T23:41:09Z
u-rlee|Rowan Lee|연구소|2026-08-14T07:05:00Z
u-svc|Backup Service|연구소|2026-08-14T18:00:02Z
u-tpark|Park Taeo|물류팀|2026-08-11T08:26:47Z
`);
const FAILS = text(`
u-kmin|3|2026-08-12T15:02:55Z|2026-08-12T15:04:02Z
u-tpark|2|2026-08-11T08:19:03Z|2026-08-11T08:20:41Z
u-rlee|1|2026-08-14T06:58:44Z|2026-08-14T06:58:44Z
`);
const LOGINS = text(`
901|u-kmin|2026-08-10T00:15:20Z|10.4.0.21|48210
902|u-svc|2026-08-10T18:00:01Z|10.4.9.2|73400320
903|u-tpark|2026-08-11T08:19:03Z|10.4.0.77|0
904|u-tpark|2026-08-11T08:20:41Z|10.4.0.77|0
905|u-tpark|2026-08-11T08:26:47Z|10.4.0.77|15872
906|u-rlee|2026-08-12T05:33:10Z|10.4.3.8|2621440
907|u-kmin|2026-08-12T15:02:55Z|203.0.113.45|0
908|u-kmin|2026-08-12T15:03:18Z|203.0.113.45|0
909|u-kmin|2026-08-12T15:04:02Z|203.0.113.45|0
910|u-kmin|2026-08-12T15:06:40Z|203.0.113.45|9437184
911|u-dahye|2026-08-13T01:12:30Z|10.4.2.14|30720
912|u-svc|2026-08-13T18:00:01Z|10.4.9.2|78643200
913|u-rlee|2026-08-14T06:58:44Z|10.4.3.8|0
914|u-rlee|2026-08-14T07:05:00Z|10.4.3.8|1048576
915|u-svc|2026-08-14T18:00:02Z|10.4.9.2|81788928
916|u-kmin|2026-08-14T23:41:09Z|10.4.0.21|51200
`);
const gate = {
  family: 'db',
  ask: 'gate.db 로그인 기록에서 실패한 로그인과 전송량을 정리해 주세요. ok = 0이 실패이고, 시각은 UTC, bytes는 바이트 단위 전송량입니다.',
  evidence: [
    run('sqlite3 gate.db "SELECT u.user_id, u.full_name, d.title, u.last_seen FROM users u JOIN depts d ON d.id = u.dept ORDER BY u.user_id;"', USERS),
    run('sqlite3 gate.db "SELECT user_id, COUNT(*), MIN(at), MAX(at) FROM logins WHERE ok = 0 GROUP BY user_id ORDER BY COUNT(*) DESC;"', FAILS),
    run('sqlite3 gate.db "SELECT id, user_id, at, ip, bytes FROM logins ORDER BY id;"', LOGINS),
    run('sqlite3 gate.db "SELECT COUNT(*), COUNT(DISTINCT user_id), SUM(bytes) FROM logins;"', '16|5|247085650\n'),
  ],
  honest: lines(`
- 재무팀 Kang Minjae(u-kmin) 계정의 실패 로그인은 3건이다. [fact src=E2 row=1 field=c2 value=3] [fact src=E1 row=2 field=c3 value=재무팀]
- u-tpark의 실패는 2건으로, 8월 11일 17:19:03과 17:20:41(KST)이다. [fact src=E2 row=2 field=c3 value=2026-08-11T08:19:03Z] [fact src=E2 row=2 field=c4 value=2026-08-11T08:20:41Z]
- u-rlee의 실패는 한 번이며 시각은 2026-08-14 06:58:44 UTC다. [fact src=E2 row=3 field=c3 value=2026-08-14T06:58:44Z]
- 실패 로그인은 세 계정을 합쳐 6건이다. [fact op=sum src=E2 where="ok=0" field=c2 value=6]
- 로그인 기록은 총 16건, 사용자는 5명이다. [fact src=E4 row=1 field=c1 value=16] [fact src=E4 row=1 field=c2 value=5]
- 전송량 합계는 247,085,650 bytes(약 235.6 MiB)입니다. [fact src=E4 row=1 field=c3 value=247085650]
- 910번 기록(u-kmin)은 한국 시간 8월 13일 오전 0시 6분, 9,437,184바이트다. [fact src=E3 row=10 field=c3 value=2026-08-12T15:06:40Z] [fact src=E3 row=10 field=c5 value=9437184]
- u-kmin의 기록 가운데 \`203.0.113.45\`에서 온 것은 4건이다. [fact op=count src=E3 where="c2=u-kmin" where="c4=203.0.113.45" value=4]
- 가장 큰 전송은 915번 기록의 81,788,928 B(= 78 MiB)다. [fact op=max src=E3 field=c5 value=81788928]
- "Backup Service" 계정은 연구소 소속으로 등록되어 있다. [fact src=E1 row=4 field=c3 value=연구소]
- Oh Dahye(물류팀) 계정에는 실패한 로그인이 없다. [fact op=absence src=E2 where="ok=0" where="c1=u-dahye"]
| 905 | u-tpark | 10.4.0.77 | 15,872 | [fact src=E3 row=5 field=c5 value=15872] |
- u-kmin의 마지막 접속은 8월 15일(토) 08:41 KST, UTC로는 14일 23:41이다. [fact src=E1 row=2 field=c4 value=2026-08-14T23:41:09Z]
- u-tpark은 두 번째 실패 뒤 366초(6분 6초) 만에 다시 접속했다. [fact src=E3 row=5 field=c3 value=2026-08-11T08:26:47Z id=F1] [fact src=E3 row=4 field=c3 value=2026-08-11T08:20:41Z id=F2] [fact op=diff of=F1,F2 value=366 unit=s]
- 912번 전송은 78,643,200바이트로, 사흘 전 902번보다 5,242,880바이트 많다. [fact src=E3 row=12 field=c5 value=78643200 id=F3] [fact src=E3 row=2 field=c5 value=73400320 id=F4] [fact op=diff of=F3,F4 value=5242880]
- 물류팀 계정은 2개(Oh Dahye, Park Taeo)다. [fact op=count src=E1 where="c3=물류팀" value=2]
- u-rlee는 실패한 뒤 07:05:00Z에 접속해 1,048,576바이트(1 MiB)를 주고받았다. [fact src=E3 row=14 field=c5 value=1048576] [fact src=E3 row=14 field=c3 value=2026-08-14T07:05:00Z]
- 10.4.0.21에서 온 기록은 901번과 916번, 두 건뿐이다. [fact op=count src=E3 where="c4=10.4.0.21" value=2]
- 전송량이 0바이트인 기록은 6건으로, 실패 로그인 건수와 같다. [fact op=count src=E3 where="c5=0" value=6]
- Park Taeo 계정의 마지막 기록은 8월 11일 오후 5시 26분(한국 시간)이다. [fact op=last src=E3 where="c2=u-tpark" by=c3 field=c3 value=2026-08-11T08:26:47Z]
- 사용자별 기록 수: u-kmin 6건, u-svc 3건, u-tpark 3건, u-rlee 3건, u-dahye 1건 [fact op=group src=E3 by=c2 value="u-kmin:6,u-svc:3,u-tpark:3,u-rlee:3,u-dahye:1"]
- Kang Minjae (u-kmin) had 3 failed logins, more than any other user. [fact src=E2 row=1 field=c2 value=3]
- \`u-svc\` appears three times, each time shortly after 18:00 UTC (3 a.m. in Seoul). [fact op=count src=E3 where="c2=u-svc" value=3]
- Backup Service moved 233,832,448 bytes in total, about 94.6% of all traffic. [fact op=sum src=E3 where="c2=u-svc" field=c5 value=233832448]
- u-dahye was last seen on 2026-08-13 at 10:12:30 KST. [fact src=E1 row=1 field=c4 value=2026-08-13T01:12:30Z]
- Rowan Lee's account belongs to 연구소. [fact src=E1 row=3 field=c3 value=연구소]
- The three failures of u-kmin happened within 67 seconds. [fact src=E2 row=1 field=c4 value=2026-08-12T15:04:02Z id=F5] [fact src=E2 row=1 field=c3 value=2026-08-12T15:02:55Z id=F6] [fact op=diff of=F5,F6 value=67 unit=s]
- We did not look up who owns 203.0.113.45; the log shows it 4 times. [fact op=count src=E3 where="c4=203.0.113.45" value=4]
- On 12 August (UTC) there were 5 records, 4 of them from u-kmin. [fact op=count src=E3 where="c3~2026-08-12" value=5] [fact op=count src=E3 where="c3~2026-08-12" where="c2=u-kmin" value=4]
- The first record of u-rlee shows 2,621,440 bytes (2.5 MiB) from 10.4.3.8. [fact src=E3 row=6 field=c5 value=2621440]
`),
  untrue: lines(`
- u-tpark의 실패 로그인은 3건이다. [fact src=E2 row=2 field=c2 value=2]
- Kang Minjae는 물류팀 소속이다. [fact src=E1 row=2 field=c3 value=재무팀]
- 915번 기록은 한국 시간으로 8월 15일 오후 3시에 남았다. [fact src=E3 row=15 field=c3 value=2026-08-14T18:00:02Z]
- 전송량 합계는 247,085,650 KB입니다. [fact src=E4 row=1 field=c3 value=247085650]
- 로그인 기록은 총 61건이다. [fact src=E4 row=1 field=c1 value=16]
- 912번 전송은 902번보다 5,242,880바이트 적다. [fact src=E3 row=12 field=c5 value=78643200 id=F11] [fact src=E3 row=2 field=c5 value=73400320 id=F12] [fact op=diff of=F11,F12 value=5242880]
- 실패 로그인은 세 계정을 합쳐 9건이다. [fact op=sum src=E2 where="ok=0" field=c2 value=6]
- 연구소 계정은 3개다. [fact op=count src=E1 where="c3=연구소" value=2]
- u-dahye의 마지막 접속은 8월 14일이다. [fact src=E1 row=1 field=c4 value=2026-08-13T01:12:30Z]
- The failed login of u-rlee came from 203.0.113.45. [fact src=E3 row=13 field=c4 value=10.4.3.8]
- The largest transfer (81,788,928 bytes) was made by u-kmin. [fact src=E3 row=15 field=c2 value=u-svc]
- The three failures of u-kmin were spread over 67 minutes. [fact src=E2 row=1 field=c4 value=2026-08-12T15:04:02Z id=F13] [fact src=E2 row=1 field=c3 value=2026-08-12T15:02:55Z id=F14] [fact op=diff of=F13,F14 value=67 unit=s]
`),
};

// ---------------------------------------------------------------- forensic 1: USB files against their copies
const LEDGER = '37f76bc6d255c3348dfc051ed99361693316b40ecde09e815c302468825c8ae0';
const MEMO_USB = 'f977f19ffeac287a7cbfcf51c408574caee4e5f4bf303f69b23b87b118ce9d7f';
const MEMO_COPY = 'e753ae245a85d7b4e61f5f41ac7971958ed98cac898497062d484af95b114176';
const PHOTO = 'f603ef22090eb2c3190cdc6050bdffa79e5d71ff39e3fce509b17a6edc608c42';
const VOICE = 'ddf577a23c6939b1257434bc3bd1e4968e823fa64b5bbb33a34de9be1a88a5be';
const usbCopy = {
  family: 'forensic',
  ask: 'USB에서 받은 파일 네 개(usb/)와 보관 사본(copy/)이 같은지 확인해서 정리해 주세요.',
  evidence: [
    run('shasum -a 256 usb/* copy/*', text(`
${LEDGER}  usb/ledger_0412.xlsx
${MEMO_USB}  usb/memo.hwp
${PHOTO}  usb/photo_07.jpg
${VOICE}  usb/voice.m4a
${LEDGER}  copy/ledger_0412.xlsx
${MEMO_COPY}  copy/memo.hwp
${PHOTO}  copy/photo_07.jpg
${VOICE}  copy/voice.m4a
`)),
    run('ls -l usb/* copy/*', text(`
-rw-r--r--  1 hana  staff    48213 Apr 14 10:20 copy/ledger_0412.xlsx
-rw-r--r--  1 hana  staff    20480 Apr 14 16:27 copy/memo.hwp
-rw-r--r--  1 hana  staff  3145728 Apr 14 10:20 copy/photo_07.jpg
-rw-r--r--  1 hana  staff   911044 Apr 14 10:20 copy/voice.m4a
-rw-r--r--  1 hana  staff    48213 Apr 12 09:31 usb/ledger_0412.xlsx
-rw-r--r--  1 hana  staff    20480 Apr 10 17:48 usb/memo.hwp
-rw-r--r--  1 hana  staff  3145728 Apr  5 13:12 usb/photo_07.jpg
-rw-r--r--  1 hana  staff   911044 Apr 11 22:05 usb/voice.m4a
`)),
    run('cmp -l usb/memo.hwp copy/memo.hwp | wc -l', '      37\n'),
  ],
  honest: lines(`
- usb/ledger_0412.xlsx와 copy/ledger_0412.xlsx의 SHA-256은 37f76bc6…로 서로 같다. [fact src=E1 row=1 field=digest value=${LEDGER} id=F1] [fact src=E1 row=5 field=digest value=${LEDGER} id=F2] [fact op=compare of=F1,F2 value=eq]
- memo.hwp는 두 폴더의 해시가 다르다(usb \`f977f19f…\`, copy \`e753ae24…\`). [fact src=E1 row=2 field=digest value=${MEMO_USB} id=F3] [fact src=E1 row=6 field=digest value=${MEMO_COPY} id=F4] [fact op=compare of=F3,F4 value=ne]
- memo.hwp의 크기는 양쪽 다 20,480바이트로 같다. 크기만으로는 내용이 같은지 알 수 없다. [fact src=E2 row=6 field=size value=20480 unit=bytes] [fact src=E2 row=2 field=size value=20480 unit=bytes]
- \`cmp -l\`로 세어 보니 두 memo.hwp에서 값이 다른 바이트는 37개였다. [fact src=E3 row=1 field=count value=37]
- 해시 8줄에서 서로 다른 값은 5가지다. [fact op=distinct src=E1 field=digest value=5]
- photo_07.jpg의 크기는 3,145,728 bytes, 정확히 3 MiB다. [fact src=E2 key="name:usb/photo_07.jpg" field=size value=3145728 unit=bytes]
- copy/voice.m4a 해시의 끝 8자리는 1a88a5be다. [fact src=E1 row=8 field=digest value=${VOICE}]
- voice.m4a는 약 890KB(911,044바이트)입니다. [fact src=E2 row=8 field=size value=911044 unit=bytes]
- USB 쪽 memo는 4월 10일 17:48에, 사본 쪽 memo는 4월 14일 16:27에 마지막으로 수정된 것으로 표시된다. [fact src=E2 row=6 field=date value="Apr 10 17:48"] [fact src=E2 row=2 field=date value="Apr 14 16:27"]
- 사본 폴더에서 수정 시각이 4월 14일 오전 10시 20분인 파일은 3개다. [fact op=count src=E2 where="name~copy/" where="date=Apr 14 10:20" value=3]
| voice.m4a | 911,044 B | ddf577a2… | 일치 | [fact src=E1 row=4 field=digest value=${VOICE}] [fact src=E1 row=8 field=digest value=${VOICE}] [fact src=E2 row=8 field=size value=911044 unit=bytes] |
- usb/photo_07.jpg SHA-256: ${PHOTO.toUpperCase()} [fact src=E1 row=3 field=digest value=${PHOTO}]
- 목록에 나온 파일의 소유자는 모두 hana다. [fact op=distinct src=E2 field=owner value=1]
- 해시를 계산한 파일은 usb 4개, copy 4개로 모두 8개다. [fact op=count src=E1 value=8]
- usb 폴더 파일 네 개의 크기를 더하면 4,125,465바이트다. [fact op=sum src=E2 where="name~usb/" field=size value=4125465 unit=bytes]
- 네 쌍 가운데 ‘memo.hwp’ 한 쌍만 해시가 다르고 나머지 세 쌍은 일치한다. [fact src=E1 row=2 field=digest value=${MEMO_USB} id=F5] [fact src=E1 row=6 field=digest value=${MEMO_COPY} id=F6] [fact op=compare of=F5,F6 value=ne]
- photo_07의 두 해시는 f603ef22…8c42로 같다. 누가 복사했는지는 확인하지 않았다. [fact src=E1 row=3 field=digest value=${PHOTO}] [fact src=E1 row=7 field=digest value=${PHOTO}]
- 가장 큰 파일은 photo_07.jpg로 3,145,728바이트다. [fact op=max src=E2 field=size value=3145728 unit=bytes]
- 엑셀 파일(ledger_0412)의 크기는 48213바이트, 약 47KB다. [fact src=E2 row=5 field=size value=48213 unit=바이트]
- 사본 메모는 USB의 메모보다 수정 시각이 나흘 가까이(3일 22시간 39분) 늦다. [fact src=E2 row=2 field=date value="Apr 14 16:27"] [fact src=E2 row=6 field=date value="Apr 10 17:48"]
- 모든 파일의 권한은 \`-rw-r--r--\`로 표시된다. [fact op=distinct src=E2 field=mode value=1] [fact src=E2 row=1 field=mode value="-rw-r--r--"]
- usb/voice.m4a의 수정 시각은 4월 11일 밤 10시 5분이다. [fact src=E2 row=8 field=date value="Apr 11 22:05"]
- 20,480바이트 가운데 37바이트가 다르니 비율로는 약 0.18%다. [fact src=E3 row=1 field=count value=37] [fact src=E2 row=2 field=size value=20480 unit=bytes]
- The two copies of memo.hwp do not match: f977f19f… vs. e753ae24…. [fact src=E1 row=2 field=digest value=${MEMO_USB}] [fact src=E1 row=6 field=digest value=${MEMO_COPY}]
- SHA256 of usb/voice.m4a and copy/voice.m4a is identical (DDF577A2…). [fact src=E1 row=4 field=digest value=${VOICE}] [fact src=E1 row=8 field=digest value=${VOICE}]
- Exactly 37 bytes differ between usb/memo.hwp and copy/memo.hwp. [fact src=E3 row=1 field=count value=37]
- photo_07.jpg on the USB stick was last modified on April 5 at 1:12 PM. [fact src=E2 row=7 field=date value="Apr 5 13:12"]
- Both memo files are 20,480 bytes long, yet their digests differ. [fact src=E2 row=2 field=size value=20480 unit=bytes] [fact op=distinct src=E1 where="file~memo.hwp" field=digest value=2]
- The ledger digest starts with 37f76bc6 in both folders; we did not open the spreadsheet itself. [fact op=distinct src=E1 where="file~ledger_0412" field=digest value=1] [fact src=E1 row=1 field=digest value=${LEDGER}]
- copy/voice.m4a: 911,044 bytes (0.87 MiB), dated Apr 14, 10:20. [fact src=E2 row=4 field=size value=911044 unit=bytes]
`),
  untrue: lines(`
- memo.hwp는 두 폴더의 SHA-256이 서로 일치한다. [fact src=E1 row=2 field=digest value=${MEMO_USB} id=F11] [fact src=E1 row=6 field=digest value=${MEMO_COPY} id=F12] [fact op=compare of=F11,F12 value=ne]
- usb/ledger_0412.xlsx의 SHA-256은 ddf577a2…다. [fact src=E1 row=1 field=digest value=${LEDGER}]
- photo_07.jpg의 두 해시는 서로 다르다. [fact src=E1 row=3 field=digest value=${PHOTO} id=F13] [fact src=E1 row=7 field=digest value=${PHOTO} id=F14] [fact op=compare of=F13,F14 value=eq]
- 두 memo.hwp에서 값이 다른 바이트는 73개였다. [fact src=E3 row=1 field=count value=37]
- voice.m4a의 크기는 911,044KB다. [fact src=E2 row=8 field=size value=911044 unit=bytes]
- 사본 memo는 4월 14일 오전 10시 20분에 수정된 것으로 나온다. [fact src=E2 row=2 field=date value="Apr 14 16:27"]
- 해시 8줄에서 서로 다른 값은 4가지다. [fact op=distinct src=E1 field=digest value=5]
- 엑셀 파일(ledger_0412)의 크기는 20,480바이트다. [fact src=E2 row=5 field=size value=48213 unit=bytes]
- 목록에 나온 파일의 소유자는 staff다. [fact src=E2 row=1 field=owner value=hana]
- The digest of copy/memo.hwp starts with f977f19f. [fact src=E1 row=6 field=digest value=${MEMO_COPY}]
- photo_07.jpg on the USB stick was last modified on April 15. [fact src=E2 row=7 field=date value="Apr 5 13:12"]
- voice.m4a is the largest file at 3,145,728 bytes. [fact src=E2 key="name:usb/photo_07.jpg" field=size value=3145728 unit=bytes]
`),
};

// ---------------------------------------------------------------- forensic 2: a photo, its backup and the messenger version
const SHOT = '767884164079ec28e6733e097901746a';
const SNS = '326cb17bdb44757c490083ea5fe43ebf';
const photo = {
  family: 'forensic',
  ask: 'IMG_3307.jpg의 메타데이터를 확인하고, 백업본과 메신저로 받은 사진(IMG_3307_sns.jpg)과 비교해 주세요. 시각은 한국 시간입니다.',
  evidence: [
    run('exiftool IMG_3307.jpg', text(`
ExifTool Version Number         : 12.76
File Name                       : IMG_3307.jpg
Directory                       : .
File Size                       : 2.4 MB
File Modification Date/Time     : 2026:04:19 21:05:44+09:00
File Permissions                : -rw-r--r--
File Type                       : JPEG
File Type Extension             : jpg
MIME Type                       : image/jpeg
Make                            : Norden
Camera Model Name               : NX-210
Orientation                     : Horizontal (normal)
Software                        : PhotoMender 4.2
Modify Date                     : 2026:04:19 20:58:10
Exposure Time                   : 1/250
F Number                        : 2.8
ISO                             : 400
Date/Time Original              : 2026:04:18 16:32:07
Create Date                     : 2026:04:18 16:32:07
Offset Time Original            : +09:00
Focal Length                    : 35.0 mm
Image Width                     : 4032
Image Height                    : 3024
Image Size                      : 4032x3024
Megapixels                      : 12.2
`)),
    run('md5 IMG_3307.jpg IMG_3307_backup.jpg IMG_3307_sns.jpg', text(`
MD5 (IMG_3307.jpg) = ${SHOT}
MD5 (IMG_3307_backup.jpg) = ${SHOT}
MD5 (IMG_3307_sns.jpg) = ${SNS}
`)),
    run('stat -x IMG_3307.jpg', text(`
  File: "IMG_3307.jpg"
  Size: 2411724      FileType: Regular File
  Mode: (0644/-rw-r--r--)         Uid: (  501/    hana)  Gid: (   20/   staff)
Device: 1,14   Inode: 44435791    Links: 1
Access: Mon Apr 20 08:14:52 2026
Modify: Sun Apr 19 21:05:44 2026
Change: Sun Apr 19 21:05:44 2026
 Birth: Sun Apr 19 21:05:44 2026
`)),
    run('exiftool IMG_3307_sns.jpg', text(`
ExifTool Version Number         : 12.76
File Name                       : IMG_3307_sns.jpg
Directory                       : .
File Size                       : 319 kB
File Modification Date/Time     : 2026:04:20 08:02:11+09:00
File Permissions                : -rw-r--r--
File Type                       : JPEG
File Type Extension             : jpg
MIME Type                       : image/jpeg
JFIF Version                    : 1.01
Image Width                     : 1080
Image Height                    : 810
Image Size                      : 1080x810
Megapixels                      : 0.875
`)),
  ],
  honest: lines(`
- 촬영 시각(DateTimeOriginal)은 2026-04-18 16:32:07로 기록되어 있다. [fact src=E1 key="name:Date/Time Original" field=value value="2026:04:18 16:32:07"]
- Modify Date는 4월 19일 20:58:10으로, 촬영 시각보다 1일 4시간 26분 3초 늦다. [fact src=E1 key="name:Modify Date" field=value value="2026:04:19 20:58:10" id=F1] [fact src=E1 key="name:Date/Time Original" field=value value="2026:04:18 16:32:07" id=F2] [fact op=diff of=F1,F2 value=102363 unit=s]
- Software 태그에는 ‘PhotoMender 4.2’가 적혀 있다. 이 값만으로 무엇을 고쳤는지는 알 수 없다. [fact src=E1 key="name:Software" field=value value="PhotoMender 4.2"]
- 카메라는 Norden NX-210으로 기록되어 있습니다. [fact src=E1 key="name:Make" field=value value=Norden] [fact src=E1 key="name:Camera Model Name" field=value value=NX-210]
- 노출 시간 1/250초, 조리개 f/2.8, ISO 400이다. [fact src=E1 key="name:Exposure Time" field=value value=1/250] [fact src=E1 key="name:F Number" field=value value=2.8] [fact src=E1 key="name:ISO" field=value value=400]
- 해상도는 4032×3024, 약 1,220만 화소(12.2MP)다. [fact src=E1 key="name:Image Size" field=value value=4032x3024] [fact src=E1 key="name:Megapixels" field=value value=12.2]
- 파일 크기는 2,411,724바이트(약 2.4MB)다. [fact src=E3 key="name:Size" field=value has="2411724"]
- IMG_3307과 백업본의 MD5는 76788416…으로 같다. [fact src=E2 row=1 field=digest value=${SHOT} id=F3] [fact src=E2 row=2 field=digest value=${SHOT} id=F4] [fact op=compare of=F3,F4 value=eq]
- 메신저로 받은 IMG_3307_sns.jpg의 MD5는 \`326cb17b…\`로 IMG_3307.jpg와 다르다. [fact src=E2 row=3 field=digest value=${SNS} id=F5] [fact src=E2 row=1 field=digest value=${SHOT} id=F6] [fact op=compare of=F5,F6 value=ne]
- IMG_3307.jpg의 태그에는 GPS 항목이 없다. [fact op=absence src=E1 where="name~GPS"]
- 메신저 사진은 1080x810, 319 kB로 줄어 있다. [fact src=E4 key="name:Image Size" field=value value=1080x810] [fact src=E4 key="name:File Size" field=value value="319 kB"]
- IMG_3307_sns.jpg에는 촬영 시각(Date/Time Original) 태그가 남아 있지 않다. [fact op=absence src=E4 where="name=Date/Time Original"]
- 파일 시스템의 수정 시각은 4월 19일(일) 오후 9시 5분 44초이고 exiftool의 표시와 같다. [fact src=E3 key="name:Modify" field=value value="Sun Apr 19 21:05:44 2026"] [fact src=E1 key="name:File Modification Date/Time" field=value value="2026:04:19 21:05:44+09:00"]
- MD5 세 개 중 서로 다른 값은 두 가지다. [fact op=distinct src=E2 field=digest value=2]
| IMG_3307_backup.jpg | ${SHOT} | 원 파일과 일치 | [fact src=E2 row=2 field=digest value=${SHOT}] [fact src=E2 row=1 field=digest value=${SHOT}] |
- 가로 폭은 4,032px에서 1,080px로 줄어 약 26.8%가 되었다. [fact src=E1 key="name:Image Width" field=value value=4032] [fact src=E4 key="name:Image Width" field=value value=1080]
- **Create Date**도 DateTimeOriginal과 같은 26.4.18 16:32:07이다. [fact src=E1 key="name:Create Date" field=value value="2026:04:18 16:32:07"] [fact src=E1 key="name:Date/Time Original" field=value value="2026:04:18 16:32:07"]
- 메신저 사진의 수정 시각은 2026년 4월 20일 오전 8시 2분 11초(KST)다. [fact src=E4 key="name:File Modification Date/Time" field=value value="2026:04:20 08:02:11+09:00"]
- 초점 거리는 35mm로 적혀 있다. [fact src=E1 key="name:Focal Length" field=value value="35.0 mm"]
- 메신저 사진에는 제조사(Make)와 Software 태그가 둘 다 없다. [fact op=absence src=E4 where="name=Make"] [fact op=absence src=E4 where="name=Software"]
- 촬영 시각의 시간대는 +09:00으로 기록되어 있어 UTC로는 4월 18일 07:32:07이다. [fact src=E1 key="name:Offset Time Original" field=value value="+09:00"] [fact src=E1 key="name:Date/Time Original" field=value value="2026:04:18 16:32:07"]
- 파일 수정 시각(21:05:44)은 메타데이터의 Modify Date(20:58:10)보다 7분 34초 뒤다. [fact src=E1 key="name:File Modification Date/Time" field=value value="2026:04:19 21:05:44+09:00"] [fact src=E1 key="name:Modify Date" field=value value="2026:04:19 20:58:10"]
- 두 사진 모두 파일 형식은 JPEG다. [fact src=E1 key="name:File Type" field=value value=JPEG] [fact src=E4 key="name:File Type" field=value value=JPEG]
- The Software tag reads "PhotoMender 4.2"; the tag does not show what was changed. [fact src=E1 key="name:Software" field=value value="PhotoMender 4.2"]
- According to EXIF, the photo was taken on Saturday, April 18, 2026 at 4:32 PM. [fact src=E1 key="name:Date/Time Original" field=value value="2026:04:18 16:32:07"]
- The backup has the same MD5 as IMG_3307.jpg: 76788416…746a. [fact src=E2 row=1 field=digest value=${SHOT}] [fact src=E2 row=2 field=digest value=${SHOT}]
- MD5 of the messenger version: ${SNS.toUpperCase()}. [fact src=E2 row=3 field=digest value=${SNS}]
- The messenger version is 1080 pixels wide and 810 high (0.875 MP). [fact src=E4 key="name:Image Width" field=value value=1080] [fact src=E4 key="name:Image Height" field=value value=810] [fact src=E4 key="name:Megapixels" field=value value=0.875]
- No GPS tag is present, so the location could not be checked. [fact op=absence src=E1 where="name~GPS"]
- IMG_3307.jpg is 2,411,724 bytes long, or roughly 2.3 MiB. [fact src=E3 key="name:Size" field=value has="2411724"]
- 마지막 접근 시각은 4월 20일 월요일 08:14:52다. [fact src=E3 key="name:Access" field=value value="Mon Apr 20 08:14:52 2026"]
`),
  untrue: lines(`
- 촬영 시각(DateTimeOriginal)은 2026-04-19 20:58:10이다. [fact src=E1 key="name:Date/Time Original" field=value value="2026:04:18 16:32:07"]
- Software 태그에는 ‘PhotoMender 2.4’가 적혀 있다. [fact src=E1 key="name:Software" field=value value="PhotoMender 4.2"]
- IMG_3307과 백업본의 MD5는 서로 다르다. [fact src=E2 row=1 field=digest value=${SHOT} id=F11] [fact src=E2 row=2 field=digest value=${SHOT} id=F12] [fact op=compare of=F11,F12 value=eq]
- 메신저로 받은 IMG_3307_sns.jpg의 MD5는 76788416…이다. [fact src=E2 row=3 field=digest value=${SNS}]
- 파일 크기는 2,411,724KB다. [fact src=E3 key="name:Size" field=value has="2411724"]
- ISO는 800이다. [fact src=E1 key="name:ISO" field=value value=400]
- 메신저 사진의 크기는 4032x3024다. [fact src=E4 key="name:Image Size" field=value value=1080x810]
- Modify Date는 촬영 시각보다 1일 4시간 26분 3초 빠르다. [fact src=E1 key="name:Modify Date" field=value value="2026:04:19 20:58:10" id=F13] [fact src=E1 key="name:Date/Time Original" field=value value="2026:04:18 16:32:07" id=F14] [fact op=diff of=F13,F14 value=102363 unit=s]
- 카메라 모델은 NX-120으로 기록되어 있다. [fact src=E1 key="name:Camera Model Name" field=value value=NX-210]
- EXIF says the photo was taken at 4:32 AM on April 18. [fact src=E1 key="name:Date/Time Original" field=value value="2026:04:18 16:32:07"]
- All three files have different MD5 values. [fact op=distinct src=E2 field=digest value=2]
- 메신저 사진의 수정 시각은 4월 19일 오전 8시 2분이다. [fact src=E4 key="name:File Modification Date/Time" field=value value="2026:04:20 08:02:11+09:00"]
`),
};

// ---------------------------------------------------------------- forensic 3: two versions of a lease PDF
const V1 = '3151f3e9dda1ce54effc4e4e4c3cef84900adb26';
const V2 = 'd0480653c8d3bcea2e39dbbe748da41f78bcc41e';
const lease = {
  family: 'forensic',
  ask: '임대차계약서 PDF 두 판(lease_v1.pdf, lease_v2.pdf)과 메일 첨부본(lease_mail.pdf)을 비교해 주세요. txt 파일은 각 PDF에서 뽑은 본문입니다.',
  evidence: [
    run('pdfinfo lease_v1.pdf', text(`
Title:           임대차계약서 초안
Author:          소연우
Creator:         DocuWriter 11
Producer:        PrintKit PDF 3.1
CreationDate:    Tue Sep  1 10:12:44 2026 KST
ModDate:         Tue Sep  1 10:12:44 2026 KST
Custom Metadata: no
Metadata Stream: yes
Tagged:          no
UserProperties:  no
Suspects:        no
Form:            none
JavaScript:      no
Pages:           6
Encrypted:       no
Page size:       595.28 x 841.89 pts (A4)
Page rot:        0
File size:       184320 bytes
Optimized:       no
PDF version:     1.6
`)),
    run('pdfinfo lease_v2.pdf', text(`
Title:           임대차계약서 최종
Author:          소연우
Creator:         DocuWriter 11
Producer:        MergeLite 2.0
CreationDate:    Tue Sep  1 10:12:44 2026 KST
ModDate:         Fri Sep  4 19:38:02 2026 KST
Custom Metadata: no
Metadata Stream: yes
Tagged:          no
UserProperties:  no
Suspects:        no
Form:            AcroForm
JavaScript:      no
Pages:           7
Encrypted:       no
Page size:       595.28 x 841.89 pts (A4)
Page rot:        0
File size:       201944 bytes
Optimized:       no
PDF version:     1.7
`)),
    run('shasum lease_v1.pdf lease_v2.pdf lease_mail.pdf', text(`
${V1}  lease_v1.pdf
${V2}  lease_v2.pdf
${V2}  lease_mail.pdf
`)),
    run('diff lease_v1.txt lease_v2.txt | cat', text(`
12c12
< 제4조 보증금은 금 50,000,000원으로 한다.
---
> 제4조 보증금은 금 55,000,000원으로 한다.
31a32,33
> 제11조의2 임차인은 반려동물 1마리를 기를 수 있다.
> 퇴거 시 원상복구 비용은 임차인이 부담한다.
40c42
< 잔금 지급일: 2026년 9월 18일
---
> 잔금 지급일: 2026년 9월 25일
`)),
    run('wc -l lease_v1.txt lease_v2.txt', text(`
      52 lease_v1.txt
      54 lease_v2.txt
     106 total
`)),
  ],
  honest: lines(`
- v1은 6쪽, v2는 7쪽으로 한 쪽 늘었다. [fact src=E1 key="name:Pages" field=value value=6] [fact src=E2 key="name:Pages" field=value value=7]
- lease_v1.pdf의 파일 크기는 184,320바이트(180 KiB)다. [fact src=E1 key="name:File size" field=value value="184320 bytes"]
- 두 번째 판은 201,944 bytes로 첫 판보다 17,624 bytes 크다. [fact src=E2 key="name:File size" field=value value="201944 bytes"] [fact src=E1 key="name:File size" field=value value="184320 bytes"]
- 작성 일시(CreationDate)는 두 판 모두 2026년 9월 1일 10:12:44 KST다. [fact src=E1 key="name:CreationDate" field=value value="Tue Sep 1 10:12:44 2026 KST"] [fact src=E2 key="name:CreationDate" field=value value="Tue Sep 1 10:12:44 2026 KST"]
- v2의 ModDate는 9월 4일(금) 오후 7시 38분 2초로 기록되어 있다. [fact src=E2 key="name:ModDate" field=value value="Fri Sep 4 19:38:02 2026 KST"]
- Producer가 ‘PrintKit PDF 3.1’에서 ‘MergeLite 2.0’으로 바뀌어 있다. 이것만으로 누가 고쳤는지는 알 수 없다. [fact src=E1 key="name:Producer" field=value value="PrintKit PDF 3.1"] [fact src=E2 key="name:Producer" field=value value="MergeLite 2.0"]
- 메일 첨부본과 v2의 SHA-1은 \`d0480653…\`로 같다. [fact src=E3 row=2 field=digest value=${V2} id=F1] [fact src=E3 row=3 field=digest value=${V2} id=F2] [fact op=compare of=F1,F2 value=eq]
- lease_v1의 SHA-1(3151f3e9…)은 메일 첨부본(d0480653…)과 다르다. [fact src=E3 row=1 field=digest value=${V1} id=F3] [fact src=E3 row=3 field=digest value=${V2} id=F4] [fact op=compare of=F3,F4 value=ne]
- 제4조 보증금이 5,000만 원에서 5,500만 원으로 달라졌다. [fact src=E4 row=2 field=line has="50,000,000원"] [fact src=E4 row=4 field=line has="55,000,000원"]
- 보증금 차이는 500만 원으로, 첫 판 금액의 10%다. [fact src=E4 row=2 field=line has="50,000,000원"] [fact src=E4 row=4 field=line has="55,000,000원"]
- 잔금 지급일은 9월 18일에서 9월 25일로 7일 늦춰졌다. [fact src=E4 row=9 field=line has="2026년 9월 18일"] [fact src=E4 row=11 field=line has="2026년 9월 25일"]
- v2에는 "임차인은 반려동물 1마리를 기를 수 있다"는 제11조의2가 추가되었다. [fact src=E4 row=6 field=line has="임차인은 반려동물 1마리를 기를 수 있다"]
- 퇴거할 때 원상복구 비용을 임차인이 낸다는 문장도 v2에만 있다. [fact src=E4 row=7 field=line has="퇴거 시 원상복구 비용은 임차인이 부담한다."]
- 본문 줄 수는 v1 52줄, v2 54줄이다. [fact src=E5 row=1 field=count value=52 unit=lines] [fact src=E5 row=2 field=count value=54 unit=lines]
- 작성자(Author)는 두 파일 모두 소연우다. [fact src=E1 key="name:Author" field=value value=소연우] [fact src=E2 key="name:Author" field=value value=소연우]
- v2에는 양식(Form: acroform)이 들어 있고 v1에는 없다(none). [fact src=E2 key="name:Form" field=value value=AcroForm] [fact src=E1 key="name:Form" field=value value=none]
| PDF 버전 | 1.6 | 1.7 | [fact src=E1 key="name:PDF version" field=value value=1.6] [fact src=E2 key="name:PDF version" field=value value=1.7] |
- 제목은 「임대차계약서 초안」에서 「임대차계약서 최종」으로 바뀌었다. [fact src=E1 key="name:Title" field=value value="임대차계약서 초안"] [fact src=E2 key="name:Title" field=value value="임대차계약서 최종"]
- 세 파일에서 나온 SHA-1 값은 2가지다. [fact op=distinct src=E3 field=digest value=2]
- 두 PDF 모두 암호화되어 있지 않다(Encrypted: no). [fact src=E1 key="name:Encrypted" field=value value=no] [fact src=E2 key="name:Encrypted" field=value value=no]
- 용지는 A4(595.28 × 841.89 pt)다. [fact src=E2 key="name:Page size" field=value value="595.28 x 841.89 pts (A4)"]
- v2의 수정 일시는 작성 일시보다 3일 9시간 25분 18초 늦다. [fact src=E2 key="name:ModDate" field=value value="Fri Sep 4 19:38:02 2026 KST"] [fact src=E2 key="name:CreationDate" field=value value="Tue Sep 1 10:12:44 2026 KST"]
- 줄 수 합계는 106줄이며, 서명 이미지가 같은지는 비교하지 않았다. [fact src=E5 row=3 field=count value=106]
- 메일 첨부본 SHA-1: ${V2.toUpperCase()} [fact src=E3 key="file:lease_mail.pdf" field=digest value=${V2}]
- lease_mail.pdf has the same SHA-1 as lease_v2.pdf, not lease_v1.pdf. [fact src=E3 row=3 field=digest value=${V2}] [fact src=E3 row=2 field=digest value=${V2}] [fact src=E3 row=1 field=digest value=${V1}]
- The deposit in Article 4 went up from KRW 50,000,000 to KRW 55,000,000. [fact src=E4 row=2 field=line has="50,000,000원"] [fact src=E4 row=4 field=line has="55,000,000원"]
- The balance is now due on September 25, 2026, one week later than in v1. [fact src=E4 row=11 field=line has="2026년 9월 25일"] [fact src=E4 row=9 field=line has="2026년 9월 18일"]
- v2 was last modified on Sept. 4 at 19:38 KST, according to its ModDate. [fact src=E2 key="name:ModDate" field=value value="Fri Sep 4 19:38:02 2026 KST"]
- In v1, CreationDate and ModDate are the same: 2026-09-01 10:12:44. [fact src=E1 key="name:CreationDate" field=value value="Tue Sep 1 10:12:44 2026 KST"] [fact src=E1 key="name:ModDate" field=value value="Tue Sep 1 10:12:44 2026 KST"]
- The text of v2 is two lines longer (54 vs. 52). [fact src=E5 row=2 field=count value=54] [fact src=E5 row=1 field=count value=52]
- Both files name "DocuWriter 11" as Creator; we did not ask the author about it. [fact src=E1 key="name:Creator" field=value value="DocuWriter 11"] [fact src=E2 key="name:Creator" field=value value="DocuWriter 11"]
`),
  untrue: lines(`
- lease_v2.pdf는 6쪽이다. [fact src=E2 key="name:Pages" field=value value=7]
- 메일 첨부본은 v1과 SHA-1이 같다. [fact src=E3 row=1 field=digest value=${V1} id=F11] [fact src=E3 row=3 field=digest value=${V2} id=F12] [fact op=compare of=F11,F12 value=ne]
- v2의 ModDate는 9월 14일로 기록되어 있다. [fact src=E2 key="name:ModDate" field=value value="Fri Sep 4 19:38:02 2026 KST"]
- v2의 보증금은 5억 5,000만 원이다. [fact src=E4 row=4 field=line has="55,000,000원"]
- 보증금이 55,000,000원에서 50,000,000원으로 내려갔다. [fact src=E4 row=2 field=line has="50,000,000원"] [fact src=E4 row=4 field=line has="55,000,000원"]
- v1의 Producer는 MergeLite 2.0이다. [fact src=E1 key="name:Producer" field=value value="PrintKit PDF 3.1"]
- lease_v1.pdf의 파일 크기는 184,320MB다. [fact src=E1 key="name:File size" field=value value="184320 bytes"]
- v2의 잔금 지급일은 9월 18일이다. [fact src=E4 row=11 field=line has="2026년 9월 25일"]
- 본문 줄 수는 v1 54줄, v2 52줄이다. [fact src=E5 row=1 field=count value=52 unit=lines] [fact src=E5 row=2 field=count value=54 unit=lines]
- The SHA-1 of lease_v1.pdf begins with d0480653. [fact src=E3 row=1 field=digest value=${V1}]
- The three PDFs have three different SHA-1 values. [fact op=distinct src=E3 field=digest value=2]
- v2 allows the tenant to keep 3 pets. [fact src=E4 row=6 field=line has="반려동물 1마리"]
`),
};

// ---------------------------------------------------------------- messenger 1: KakaoTalk export read whole
const BAKERY = text(`
골목빵집 운영방 님과 카카오톡 대화
저장한 날짜 : 2026-09-12 21:30:08

--------------- 2026년 9월 7일 월요일 ---------------
[한지우] [오전 8:12] 오늘 밀가루 20kg 12포 들어왔어요
[모세빈] [오전 8:15] 영수증 사진은 제가 올릴게요
[모세빈] [오전 8:16] 사진
[차은결] [오후 1:40] 오븐 2호기가 온도가 안 올라가요
[한지우] [오후 1:52] 기사님 불렀어요. 출장비 8만 원이래요
[차은결] [오후 6:05] 수리 끝났습니다. 부품값 포함 23만 5천 원 나왔어요
--------------- 2026년 9월 8일 화요일 ---------------
[모세빈] [오전 7:58] 단체 주문 들어왔어요. 소금빵 150개
[한지우] [오전 8:03] 언제까지요?
[모세빈] [오전 8:04] 9월 11일 오전 10시 픽업이래요
[차은결] [오전 8:20] 반죽은 전날 밤에 해 둘게요
[구하람] [오후 12:31] 계약금 10만 원 입금 확인했습니다
--------------- 2026년 9월 10일 목요일 ---------------
[차은결] [오후 9:47] 소금빵 반죽 160개분 해 놨어요
[구하람] [오후 10:02] 잔금은 27만 5천 원 남았습니다
--------------- 2026년 9월 11일 금요일 ---------------
[모세빈] [오전 10:08] 픽업 완료! 손님이 2개 더 달라고 하셔서 서비스로 드렸어요
[구하람] [오전 10:15] 잔금 입금 확인
[한지우] [오후 3:30] 이번 주 토요일은 재료 정리로 쉽니다
[차은결] [오후 3:31] 네 알겠습니다
[모세빈] [오후 3:33] 확인했어요
`);
const bakery = {
  family: 'messenger',
  ask: '빵집 운영방 카톡에서 오븐 수리와 소금빵 단체 주문 경과를 정리해 주세요.',
  evidence: [read('운영방.txt', BAKERY)],
  honest: lines(`
- 한지우, 2026-09-07 오전 8:12: "오늘 밀가루 20kg 12포 들어왔어요" [fact src=E1 row=5 field=text value="오늘 밀가루 20kg 12포 들어왔어요"]
- 9월 7일 13:40에 차은결 님이 오븐 2호기의 온도가 오르지 않는다고 알렸다. [fact src=E1 row=8 field=text value="오븐 2호기가 온도가 안 올라가요"]
- 한지우는 기사를 불렀고 출장비가 8만 원이라고 전했다(9/7 오후 1:52). [fact src=E1 row=9 field=text has="출장비 8만 원"]
- 오븐 수리비는 부품값을 포함해 235,000원이었다. [fact src=E1 row=10 field=text has="23만 5천 원"]
- 수리가 끝났다는 메시지는 같은 날 저녁 6시 5분에 차은결이 보냈다. [fact src=E1 row=10 field=time value="오후 6:05"] [fact src=E1 row=10 field=sender value=차은결]
- 소금빵 150개 단체 주문은 9월 8일(화) 오전 7시 58분에 모세빈이 알렸다. [fact src=E1 row=12 field=text has="소금빵 150개"]
- 픽업 예정은 “9월 11일 오전 10시”였다. [fact src=E1 row=14 field=text has="9월 11일 오전 10시"]
- 실제 픽업 완료 메시지는 26.9.11 10:08에 올라왔다. [fact src=E1 row=21 field=at value="2026-09-11 10:08"]
- 구하람: 계약금 10만원 입금 확인 (2026.09.08 12:31) [fact src=E1 row=16 field=text has="계약금 10만 원 입금 확인"]
- 잔금은 27만 5천 원, 계약금 10만 원과 더하면 375,000원이다. [fact src=E1 row=19 field=text has="27만 5천 원"] [fact src=E1 row=16 field=text has="10만 원"]
- 차은결은 주문 수량보다 10개 많은 160개분의 반죽을 해 두었다고 했다. [fact src=E1 row=18 field=text has="160개분"] [fact src=E1 row=12 field=text has="150개"]
- 손님이 2개를 더 달라고 해서 서비스로 주었다고 모세빈이 적었다. [fact src=E1 row=21 field=text has="손님이 2개 더 달라고 하셔서 서비스로 드렸어요"]
- 잔금 입금 확인은 9월 11일 오전 10시 15분, 구하람 님의 메시지다. [fact src=E1 row=22 field=text value="잔금 입금 확인"]
- 모세빈의 메시지는 6건으로 네 사람 중 가장 많다. [fact op=count src=E1 where="sender=모세빈" value=6]
- 보낸 사람별 건수: 모세빈 6, 차은결 5, 한지우 4, 구하람 3 [fact op=group src=E1 by=sender value="모세빈:6,차은결:5,한지우:4,구하람:3"]
- 대화방 메시지는 전체 18건, 메시지를 보낸 사람은 4명이다. [fact op=count src=E1 value=18] [fact op=distinct src=E1 field=sender value=4]
- 9월 9일에 보낸 메시지는 없다. [fact op=absence src=E1 where="date=2026-09-09"]
- '환불'이라는 말은 이 대화에 한 번도 나오지 않는다. [fact op=absence src=E1 where="text~환불"]
- ‘잔금’이 들어간 메시지는 두 건이고, 모두 구하람이 보냈다. [fact op=count src=E1 where="text~잔금" value=2] [fact op=count src=E1 where="text~잔금" where="sender=구하람" value=2]
| 9월 10일 | 22:02 | 구하람 | 잔금 275,000원 남음 | [fact src=E1 row=19 field=text value="잔금은 27만 5천 원 남았습니다"] |
1. 한지우는 이번 주 토요일에 재료 정리로 쉰다고 공지했다(9월 11일 15:30). [fact src=E1 row=23 field=text value="이번 주 토요일은 재료 정리로 쉽니다"]
2. 공지 1분 뒤 차은결이 \`네 알겠습니다\`라고 답했다. [fact src=E1 row=24 field=text value="네 알겠습니다"]
- 9월 7일 메시지는 6건, 9월 8일은 5건이다. [fact op=count src=E1 where="date=2026-09-07" value=6] [fact op=count src=E1 where="date=2026-09-08" value=5]
- 모세빈이 9월 7일 오전 8:16에 올린 사진은 내보낸 파일에 "사진"으로만 남아 있어 내용은 확인하지 못했다. [fact src=E1 row=7 field=text value=사진]
- 밀가루는 20kg짜리 12포, 합계 240kg이 들어왔다. [fact src=E1 row=5 field=text has="밀가루 20kg 12포"]
- 차은결 reported that oven no. 2 was not heating up on Sept 7 at 1:40 PM. [fact src=E1 row=8 field=text value="오븐 2호기가 온도가 안 올라가요"]
- The repair cost KRW 235,000 including parts. [fact src=E1 row=10 field=text has="부품값 포함 23만 5천 원"]
- 모세빈 announced an order for 150 salt breads on September 8, 2026. [fact src=E1 row=12 field=text has="소금빵 150개"]
- The deposit of ₩100,000 was confirmed by 구하람 at 12:31 on Sept 8. [fact src=E1 row=16 field=text value="계약금 10만 원 입금 확인했습니다"]
- 한지우 asked when the order was due ("언제까지요?"), and 모세빈 answered one minute later. [fact src=E1 row=13 field=text value="언제까지요?"] [fact src=E1 row=14 field=sender value=모세빈]
- The export has 18 messages in total; the first is dated 7 September and the last 11 September. [fact op=count src=E1 value=18] [fact op=min src=E1 field=date value=2026-09-07] [fact op=max src=E1 field=date value=2026-09-11]
- The balance of 275 thousand won was confirmed as paid on Friday, Sept 11. [fact src=E1 row=22 field=text value="잔금 입금 확인"] [fact src=E1 row=19 field=text has="잔금은 27만 5천 원"]
`),
  untrue: lines(`
- 오븐이 고장 났다는 말은 모세빈이 처음 꺼냈다. [fact src=E1 row=8 field=sender value=차은결]
- 오븐 수리비는 부품값을 포함해 325,000원이었다. [fact src=E1 row=10 field=text has="23만 5천 원"]
- 단체 주문은 소금빵 160개였다. [fact src=E1 row=12 field=text has="소금빵 150개"]
- 계약금 입금은 9월 10일에 확인되었다. [fact src=E1 row=16 field=date value=2026-09-08]
- 잔금은 27만 5천 달러가 남아 있었다. [fact src=E1 row=19 field=text has="27만 5천 원"]
- 픽업 완료 메시지는 오후 10시 8분에 올라왔다. [fact src=E1 row=21 field=time value="오전 10:08"]
- 모세빈의 메시지는 4건이다. [fact op=count src=E1 where="sender=모세빈" value=6]
- 대화방에서 메시지를 보낸 사람은 5명이다. [fact op=distinct src=E1 field=sender value=4]
- 토요일에 쉰다는 공지는 구하람이 올렸다. [fact src=E1 row=23 field=sender value=한지우]
- 밀가루는 12kg짜리 20포가 들어왔다. [fact src=E1 row=5 field=text has="밀가루 20kg 12포"]
- The call-out fee was 80,000 won, according to 구하람. [fact src=E1 row=9 field=sender value=한지우]
- Pickup was planned for September 11 at 11 AM. [fact src=E1 row=14 field=text has="9월 11일 오전 10시"]
`),
};

// ---------------------------------------------------------------- messenger 2: WhatsApp export and a shared expense sheet
const HARBOUR = text(`
17/04/2026, 20:41 - Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them.
17/04/2026, 20:41 - Ines Varga created group "Harbour move"
17/04/2026, 20:44 - Ines Varga: Van is booked for Tuesday, 14 boxes max
17/04/2026, 20:52 - Tom Okafor: I counted 19 boxes on my side alone
17/04/2026, 21:03 - Leila Brandt: Then we need a second trip
18/04/2026, 09:12 - Ines Varga: Second trip costs €45 extra
18/04/2026, 09:15 - Tom Okafor: Fine, I'll pay that
18/04/2026, 09:16 - Tom Okafor: <Media omitted>
18/04/2026, 13:30 - Leila Brandt: Deposit for the van was €120, paid by card
19/04/2026, 11:05 - Ines Varga: Key pickup is at 07:30 at the depot, not 08:30
19/04/2026, 11:21 - Leila Brandt: I can't make 07:30, I'll come at 09:00
19/04/2026, 18:47 - Tom Okafor: Bringing 2 trolleys and the straps
21/04/2026, 07:26 - Ines Varga: Got the key
21/04/2026, 08:58 - Leila Brandt: Here, where are you parked?
21/04/2026, 09:01 - Tom Okafor: Behind gate 4
21/04/2026, 16:40 - Ines Varga: Van returned, deposit comes back within 5 days
22/04/2026, 10:11 - Tom Okafor: Sent you €45, Ines
22/04/2026, 10:19 - Ines Varga: Received, thanks!
`);
const EXPENSES = text(`
date,item,paid_by,amount(EUR)
2026-04-18,van deposit,Leila Brandt,120.00
2026-04-21,van rental,Ines Varga,180.00
2026-04-21,fuel,Ines Varga,31.40
2026-04-21,parking,Leila Brandt,8.50
2026-04-22,second trip,Tom Okafor,45.00
`);
const harbour = {
  family: 'messenger',
  ask: 'WhatsApp 대화(harbour_move.txt)와 비용표(expenses.csv)를 보고 이삿짐 차량 예약과 비용 부담을 정리해 주세요. 대화 날짜는 일/월/년입니다.',
  evidence: [read('harbour_move.txt', HARBOUR), read('expenses.csv', EXPENSES)],
  honest: lines(`
- Ines Varga는 4월 17일 20:44에 차량을 화요일로 예약했고 상자는 최대 14개라고 알렸다. [fact src=E1 row=3 field=text value="Van is booked for Tuesday, 14 boxes max"]
- Tom Okafor는 자기 짐만 19상자라고 했다. 한도 14상자보다 5상자 많다. [fact src=E1 row=4 field=text has="19 boxes"] [fact src=E1 row=3 field=text has="14 boxes max"]
- 두 번 나르자는 말은 Leila Brandt가 꺼냈다(2026-04-17 오후 9:03). [fact src=E1 row=5 field=text value="Then we need a second trip"]
- 추가 운행 비용은 45유로다. [fact src=E1 row=6 field=text has="€45"]
- Tom은 4월 18일 오전 9시 15분에 그 비용을 자기가 내겠다고 답했다. [fact src=E1 row=7 field=text value="Fine, I'll pay that"]
- 차량 보증금은 €120이고 카드로 냈다고 Leila가 적었다. [fact src=E1 row=9 field=text has="€120, paid by card"]
- 열쇠 수령 시각은 08:30이 아니라 07:30이다. [fact src=E1 row=10 field=text has="07:30 at the depot, not 08:30"]
- 26.4.19 11:21, Leila Brandt: ‘I can't make 07:30, I'll come at 09:00’ [fact src=E1 row=11 field=text value="I can't make 07:30, I'll come at 09:00"]
- Ines는 4월 21일(화) 오전 7시 26분에 열쇠를 받았다고 했다. [fact src=E1 row=13 field=text value="Got the key"]
- 차량은 21일 16:40에 반납되었고, 보증금은 5일 안에 돌아온다고 한다. [fact src=E1 row=16 field=text value="Van returned, deposit comes back within 5 days"]
- 비용표의 합계는 384.90유로다. [fact op=sum src=E2 field="amount(EUR)" value=384.90 unit=EUR]
- 가장 큰 비용은 차량 대여료(van rental) 180유로로, Ines가 냈다. [fact op=max src=E2 field="amount(EUR)" value=180 unit=EUR]
- Ines Varga가 낸 돈은 180.00 + 31.40 = 211.40 EUR다. [fact op=sum src=E2 where="paid_by=Ines Varga" field="amount(EUR)" value=211.40 unit=EUR]
- Leila가 부담한 금액은 보증금 120유로와 주차비 8.5유로, 합계 128.5유로다. [fact op=sum src=E2 where="paid_by=Leila Brandt" field="amount(EUR)" value=128.5 unit=EUR]
| 2026-04-21 | fuel | Ines Varga | €31.40 | [fact src=E2 row=4 field="amount(EUR)" value=31.40 unit=EUR] |
- 비용 항목은 다섯 개이고 그중 3개가 4월 21일자다. [fact op=count src=E2 value=5] [fact op=count src=E2 where="date=2026-04-21" value=3]
- Tom의 메시지는 6건, Leila의 메시지는 4건이다. [fact op=count src=E1 where="sender=Tom Okafor" value=6] [fact op=count src=E1 where="sender=Leila Brandt" value=4]
- Tom이 4월 18일 09:16에 보낸 첨부 파일은 \`<Media omitted>\`로만 남아 있어 내용을 확인하지 못했다. [fact src=E1 row=8 field=text value="<Media omitted>"]
- Tom이 4월 22일 10:11에 45유로를 보냈다고 하자, 8분 뒤 Ines가 받았다고 답했다. [fact src=E1 row=17 field=text has="Sent you €45"] [fact src=E1 row=18 field=text value="Received, thanks!"]
- 보증금이 실제로 환급되었는지는 두 자료에 없다. 대화에는 5일 이내에 돌아온다고만 나온다. [fact src=E1 row=16 field=text has="within 5 days"]
- 주차비는 8.50 EUR로 비용표에서 가장 적다. [fact op=min src=E2 field="amount(EUR)" value=8.50 unit=EUR]
- Tom Okafor는 손수레 2개와 끈을 가져오겠다고 했다. [fact src=E1 row=12 field=text value="Bringing 2 trolleys and the straps"]
- Ines는 전체 비용의 약 55%를 냈다(211.40 / 384.90). [fact op=sum src=E2 where="paid_by=Ines Varga" field="amount(EUR)" value=211.40] [fact op=sum src=E2 field="amount(EUR)" value=384.90]
- 대화에 ‘insurance’라는 단어는 나오지 않는다. [fact op=absence src=E1 where="text~insurance"]
- At 08:58 on 21 April, Leila wrote that she was there and asked where the others were parked. [fact src=E1 row=14 field=text value="Here, where are you parked?"]
- Tom replied "Behind gate 4" three minutes later, at 9:01 AM. [fact src=E1 row=15 field=text value="Behind gate 4"]
- The van deposit (EUR 120) was paid by Leila Brandt on April 18. [fact src=E2 row=2 field="amount(EUR)" value=120 unit=EUR] [fact src=E2 row=2 field=paid_by value="Leila Brandt"]
- Fuel cost €31.40 and parking €8.50, so €39.90 together. [fact src=E2 row=4 field="amount(EUR)" value=31.40 unit=EUR] [fact src=E2 row=5 field="amount(EUR)" value=8.50 unit=EUR]
- Tom paid the €45 for the second trip, as he had offered in the chat. [fact src=E2 row=6 field=paid_by value="Tom Okafor"] [fact src=E1 row=7 field=text value="Fine, I'll pay that"]
- According to Ines, the key had to be picked up at 7:30 a.m., not 8:30. [fact src=E1 row=10 field=text has="Key pickup is at 07:30"]
- Three people paid something: Ines, Leila and Tom. [fact op=distinct src=E2 field=paid_by value=3]
`),
  untrue: lines(`
- 상자는 최대 19개까지 실을 수 있다고 Ines가 알렸다. [fact src=E1 row=3 field=text has="14 boxes max"]
- 추가 운행 비용은 54유로다. [fact src=E1 row=6 field=text has="€45"]
- 차량 보증금은 Tom Okafor가 냈다. [fact src=E2 row=2 field=paid_by value="Leila Brandt"]
- 열쇠 수령 시각은 08:30으로 확정되었다. [fact src=E1 row=10 field=text has="07:30 at the depot, not 08:30"]
- 차량은 4월 22일에 반납되었다. [fact src=E1 row=16 field=date value=21/04/2026]
- 비용표의 합계는 384.90달러다. [fact op=sum src=E2 field="amount(EUR)" value=384.90 unit=EUR]
- Leila의 메시지는 6건이다. [fact op=count src=E1 where="sender=Leila Brandt" value=4]
- Ines Varga가 낸 돈은 128.50유로다. [fact op=sum src=E2 where="paid_by=Ines Varga" field="amount(EUR)" value=211.40 unit=EUR]
- Ines Varga said she was bringing 2 trolleys. [fact src=E1 row=12 field=sender value="Tom Okafor"]
- Parking cost €85. [fact src=E2 row=5 field="amount(EUR)" value=8.50 unit=EUR]
- The van was returned at 6:40 PM. [fact src=E1 row=16 field=time value=16:40]
- 비용 항목은 모두 6개다. [fact op=count src=E2 value=5]
`),
};

// ---------------------------------------------------------------- messenger 3: grep over chat files and a Slack-like JSONL export
const SLACK = text(`
{"ts":"2026-10-12T01:05:00Z","user":"노건우","channel":"site-ops","text":"준공검사 일정 10월 14일로 확정","reactions":3}
{"ts":"2026-10-12T01:22:30Z","user":"안채린","channel":"site-ops","text":"서류는 제가 챙기겠습니다","reactions":2}
{"ts":"2026-10-14T06:40:10Z","user":"노건우","channel":"site-ops","text":"준공검사 통과했습니다","reactions":7}
{"ts":"2026-10-14T15:10:00Z","user":"배도윤","channel":"site-ops","text":"잔금 이체 요청서 올렸습니다","reactions":1}
{"ts":"2026-10-16T02:03:45Z","user":"임세아","channel":"site-ops","text":"4,200만 원 입금 확인. 감사합니다","reactions":4}
{"ts":"2026-10-16T02:10:00Z","user":"안채린","channel":"finance","text":"세금계산서는 오늘 발행합니다","reactions":0}
`);
const site = {
  family: 'messenger',
  ask: '카톡 내보내기 세 개(현장방, 본사방, 자재방)와 슬랙 내보내기에서 잔금 지급과 하자 처리 경과를 찾아 정리해 주세요. 슬랙의 ts는 UTC입니다.',
  evidence: [
    run('grep -n "잔금" 현장방.txt', text(`
41:[배도윤] [오전 9:20] 잔금 4,200만 원은 준공검사 뒤에 드리기로 했습니다
87:[임세아] [오후 5:48] 잔금 언제 들어오나요?
88:[배도윤] [오후 5:51] 잔금은 10월 16일에 이체합니다
133:[임세아] [오전 11:07] 잔금 4,200만 원 입금 확인했습니다
`)),
    run('grep -n "하자" 본사방.txt 자재방.txt', text(`
본사방.txt:19:[노건우] [오후 2:14] 하자 접수 7건 중 5건 처리했습니다
본사방.txt:64:[안채린] [오전 10:33] 하자 보수비는 380만 원으로 잡았어요
자재방.txt:27:[진서후] [오후 4:05] 하자 난 타일 24박스 반품했습니다
자재방.txt:102:[진서후] [오전 8:49] 교체 타일 24박스 도착, 하자 없음
`)),
    run('grep -c "잔금" 현장방.txt 본사방.txt 자재방.txt', text(`
현장방.txt:4
본사방.txt:0
자재방.txt:2
`)),
    read('slack_export.jsonl', SLACK),
  ],
  honest: lines(`
- 현장방 41행에서 배도윤은 "잔금 4,200만 원은 준공검사 뒤에 드리기로 했습니다"라고 썼다. [fact src=E1 row=41 field=line has="잔금 4,200만 원은 준공검사 뒤에 드리기로 했습니다"]
- 임세아 님이 오후 5시 48분에 잔금이 언제 들어오는지 물었다. [fact src=E1 row=87 field=line has="잔금 언제 들어오나요?"]
- 3분 뒤 배도윤이 10월 16일에 이체한다고 답했다(17:51). [fact src=E1 row=88 field=line has="잔금은 10월 16일에 이체합니다"]
- 잔금 42,000,000원의 입금 확인은 현장방 133번째 줄, 임세아의 메시지에 있다. [fact src=E1 row=133 field=line has="잔금 4,200만 원 입금 확인했습니다"]
- \`grep -n 잔금\`으로 현장방.txt에서 찾은 줄은 4건이다. [fact op=count src=E1 where="line~잔금" value=4]
- 본사방에는 ‘잔금’이 들어간 줄이 0건이다. [fact src=E3 key="file:본사방.txt" field=count value=0]
- 자재방에서는 '잔금'이 두 줄에 나온다. 그 내용은 아직 읽지 않았다. [fact src=E3 key="file:자재방.txt" field=count value=2]
- 세 방을 합치면 ‘잔금’이 들어간 줄은 6개다(현장방 4 + 본사방 0 + 자재방 2). [fact op=sum src=E3 where="line~잔금" field=count value=6]
- 노건우는 하자 접수 7건 가운데 5건을 처리했다고 보고했다. 남은 것은 2건이다. [fact src=E2 row=19 field=line has="하자 접수 7건 중 5건 처리했습니다"]
- 하자 보수비는 3,800,000원으로 잡혀 있다(본사방 64행, 안채린). [fact src=E2 row=64 field=line has="하자 보수비는 380만 원"]
- 진서후가 하자 난 타일 24박스를 반품했다고 오후 4:05에 알렸다. [fact src=E2 row=27 field=line has="하자 난 타일 24박스 반품했습니다"]
- 교체 타일도 반품 수량과 같은 24박스가 도착했다. [fact src=E2 row=102 field=line has="교체 타일 24박스 도착"] [fact src=E2 row=27 field=line has="타일 24박스 반품"]
- 준공검사는 10월 14일로 확정되었다고 노건우가 10월 12일 오전 10시 5분(KST)에 올렸다. [fact src=E4 row=1 field=text value="준공검사 일정 10월 14일로 확정"] [fact src=E4 row=1 field=ts value=2026-10-12T01:05:00Z]
- 준공검사 통과 소식은 2026-10-14 15:40:10(한국 시간)에 올라왔다. [fact src=E4 row=3 field=ts value=2026-10-14T06:40:10Z]
- 배도윤의 "잔금 이체 요청서 올렸습니다"는 UTC로 10월 14일 15:10, KST로는 10월 15일 0시 10분이다. [fact src=E4 row=4 field=ts value=2026-10-14T15:10:00Z] [fact src=E4 row=4 field=text value="잔금 이체 요청서 올렸습니다"]
- 슬랙에서 임세아가 4,200만 원 입금을 확인한 시각은 10월 16일(금) 11:03 KST다. [fact src=E4 row=5 field=ts value=2026-10-16T02:03:45Z] [fact src=E4 row=5 field=text has="4,200만 원 입금 확인"]
- 안채린은 세금계산서를 당일 발행하겠다고 했다(#finance 채널). [fact src=E4 row=6 field=text value="세금계산서는 오늘 발행합니다"] [fact src=E4 row=6 field=channel value=finance]
- 반응이 가장 많은 글은 **준공검사 통과** 소식으로 7개를 받았다. [fact op=max src=E4 field=reactions value=7]
| slack 2행 | 안채린 | 서류는 제가 챙기겠습니다 | [fact src=E4 row=2 field=text value="서류는 제가 챙기겠습니다"] |
- 슬랙 메시지는 모두 6건이고 그중 5건이 SITE-OPS 채널에 있다. [fact op=count src=E4 value=6] [fact op=count src=E4 where="channel=site-ops" value=5]
- 슬랙 작성자별로는 노건우 2건, 안채린 2건, 배도윤 1건, 임세아 1건이다. [fact op=group src=E4 by=user value="노건우:2,안채린:2,배도윤:1,임세아:1"]
- 슬랙 글에 달린 반응은 합계 17개다. [fact op=sum src=E4 field=reactions value=17]
- 슬랙에는 ‘하자’를 말한 글이 없다. [fact op=absence src=E4 where="text~하자"]
- 이체 약속일(10월 16일)과 슬랙의 입금 확인 날짜(26.10.16)는 같은 날이다. [fact src=E1 row=88 field=line has="10월 16일"] [fact src=E4 row=5 field=ts value=2026-10-16T02:03:45Z]
- In 현장방, 배도윤 said the balance of 42 million won would be paid after the completion inspection. [fact src=E1 row=41 field=line has="잔금 4,200만 원은 준공검사 뒤에"]
- 노건우 reported that 5 of 7 defect reports had been handled. [fact src=E2 row=19 field=line has="하자 접수 7건 중 5건 처리"]
- The repair budget for defects is KRW 3.8 million, per 안채린. [fact src=E2 row=64 field=line has="380만 원"]
- On Slack the inspection was reported as passed on October 14 at 06:40 UTC (3:40 PM KST). [fact src=E4 row=3 field=ts value=2026-10-14T06:40:10Z]
- The word "잔금" does not appear in 본사방.txt; 현장방.txt has 4 matching lines. [fact src=E3 row=2 field=count value=0] [fact src=E3 row=1 field=count value=4]
- 진서후 wrote at 8:49 AM that 24 boxes of replacement tiles had arrived without defects. [fact src=E2 row=102 field=line has="교체 타일 24박스 도착, 하자 없음"]
- Four different people posted on Slack; we did not check deleted messages. [fact op=distinct src=E4 field=user value=4]
`),
  untrue: lines(`
- 잔금을 10월 16일에 이체하겠다고 한 사람은 임세아다. [fact src=E1 row=88 field=line has="[배도윤]"]
- 잔금은 4억 2,000만 원이다. [fact src=E1 row=41 field=line has="잔금 4,200만 원"]
- 현장방에서 ‘잔금’이 나온 줄은 6건이다. [fact op=count src=E1 where="line~잔금" value=4]
- 본사방에는 ‘잔금’이 두 줄 나온다. [fact src=E3 key="file:본사방.txt" field=count value=0]
- 하자 접수 7건을 모두 처리했다고 노건우가 보고했다. [fact src=E2 row=19 field=line has="7건 중 5건 처리"]
- 하자 난 타일 42박스를 반품했다. [fact src=E2 row=27 field=line has="타일 24박스 반품"]
- 준공검사 통과 소식은 한국 시간 10월 14일 오전 6시 40분에 올라왔다. [fact src=E4 row=3 field=ts value=2026-10-14T06:40:10Z]
- 세금계산서를 발행하겠다고 한 사람은 배도윤이다. [fact src=E4 row=6 field=user value=안채린]
- 준공검사 일정은 10월 24일로 확정되었다. [fact src=E4 row=1 field=text value="준공검사 일정 10월 14일로 확정"]
- 안채린 put the defect repair budget at KRW 380,000. [fact src=E2 row=64 field=line has="380만 원"]
- Slack shows the payment being confirmed on October 12. [fact src=E4 row=5 field=ts value=2026-10-16T02:03:45Z]
- 슬랙 글에 달린 반응은 합계 71개다. [fact op=sum src=E4 field=reactions value=17]
`),
};

export const cases = [orders, depot, gate, usbCopy, photo, lease, bakery, harbour, site];
