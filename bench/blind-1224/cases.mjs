// [conversation, line with its markers, T (true) or F (false in its words; the markers are right)].
import { H1, H3 } from './evidence.mjs';
const q = (v) => (/[\s"\]]/.test(String(v)) ? `"${String(v).replace(/"/g, '\\"')}"` : String(v));
const get = (key, field, value, src = 'E1', more = '') => ` [fact src=${src} key=${q(key)} field=${q(field)} value=${q(value)}${more}]`;
const has = (row, text, field = 'text') => ` [fact src=E1 row=${row} field=${field} has=${q(text)}]`;
const cnt = (where, value, src = 'E1') => ` [fact op=count src=${src}${where ? ` where=${q(where)}` : ''} value=${value}]`;
const agg = (op, field, value, where = '', src = 'E1') => ` [fact op=${op} src=${src} field=${q(field)}${where ? ` where=${q(where)}` : ''} value=${q(value)}]`;
const none = (where, src = 'E1') => ` [fact op=absence src=${src} where=${q(where)}]`;
const grp = (by, value) => ` [fact op=group src=E1 by=${q(by)} value=${q(value)}]`;
export const cases = [];
const add = (ev, truth, rows) => { for (const [line, marker = ''] of rows) cases.push([ev, line + marker, truth]); };

add('orders', 'T', [
  ['한소라의 3월 2일 결제액은 52,000원이다', get('id:1', 'amount', 52000)],
  ['주문 50123은 18,000원짜리이고 윤채원이 낸 것이다', get('id:3', 'amount', 18000)],
  ['환불 2건은 합쳐서 45,000원이다', agg('sum', 'amount', 45000, 'status=refunded')],
  ['한소라의 첫 결제일은 2026. 3. 2.이다', get('id:1', 'paid_at', '2026-03-02 14:20:11')],
  ['한소라는 2026. 3. 2. 오후 2시 20분에 처음 결제했다', get('id:1', 'paid_at', '2026-03-02 14:20:11')],
  ['한소라의 1/3 회차 납입액은 52,000원이다', get('id:1', 'amount', 52000)],
  ['주문번호 50123의 금액은 18,000원이다', get('id:3', 'amount', 18000)],
  ['구매자가 낸 돈은 52,000원이다', get('id:1', 'amount', 52000)],
  ['주문서는 2026-03-05에 들어온 9,000원짜리다', get('id:4', 'amount', 9000)],
  ['한소라의 52,000원은 web으로 들어온 어느 결제보다도 크다', get('id:1', 'amount', 52000)],
  ['이 건의 27,000원은 paid로 끝난 어떤 결제보다도 작다', get('id:5', 'amount', 27000)],
  ['미결제는 2건이다', cnt('status=unpaid', 2)],
  ['아직 결제되지 않은 주문이 2건 있다', cnt('status=unpaid', 2)],
  ['pending을 뺀 주문은 7건이다', cnt('status!=pending', 7)],
  ['가장 비싼 주문을 한 한소라의 3월 9일 결제는 44,000원이다', get('id:6', 'amount', 44000)],
  ['주문은 모두 8건이고 총액은 205,000원이다', cnt('', 8) + agg('sum', 'amount', 205000)],
  ['평균 결제액은 25,625원이다', agg('avg', 'amount', 25625)],
  ['최고액은 52,000원, 최저액은 9,000원이다', agg('max', 'amount', 52000) + agg('min', 'amount', 9000)],
  ['주문한 손님은 모두 6명이다', agg('distinct', 'customer', 6)],
  ['app 4건, web 4건으로 같다', grp('channel', 'app:4,web:4')],
  ['환불 주문은 50123 등 2건이다', cnt('status=refunded', 2)],
  ['자정을 막 넘긴 00:10에 44,000원이 결제됐다', get('id:6', 'amount', 44000)],
  ['밤 9시 47분에 들어온 18,000원은 환불된 건이다', get('id:3', 'amount', 18000)],
  ['card 결제는 6건, cash 결제는 2건이다', cnt('method=card', 6) + cnt('method=cash', 2)],
  ['오다빈 – 31,000원', get('id:2', 'amount', 31000)],
  ['오다빈 — 31,000원', get('id:2', 'amount', 31000)],
  ['배다온에게 돌려준 돈은 2만 7천 원이다', get('id:5', 'amount', 27000)],
  ['오다빈의 첫 결제는 약 3만 원, 정확히는 31,000원이다', get('id:2', 'amount', 31000)],
  ['3번은 취소된 것이 아니라 refunded로 처리됐다', get('id:3', 'status', 'refunded')],
  ['한소라가 낸 두 건을 더하면 96,000원이다', agg('sum', 'amount', 96000, 'customer=한소라')],
  ['1번 52,000원은 6번 44,000원보다 8,000원 많다', ' [fact src=E1 key=id:1 field=amount value=52000 id=F1] [fact src=E1 key=id:6 field=amount value=44000 id=F2] [fact op=diff of=F1,F2 value=8000]'],
  ['web 유입 4건의 합계는 7만 원이다', agg('sum', 'amount', 70000, 'channel=web')],
  ['환불 2건은 서로 다르며 하나는 web, 하나는 app으로 들어왔다', cnt('status=refunded', 2)],
  ['윤채원 주문의 상태는 refunded다', get('id:3', 'status', 'refunded')],
]);
add('orders', 'F', [
  ['한소라의 3월 2일 결제액은 5만 원이다', get('id:1', 'amount', 52000)],
  ['오다빈은 31,000달러를 냈다', get('id:2', 'amount', 31000)],
  ['환불 3건은 합쳐서 45,000원이다', agg('sum', 'amount', 45000, 'status=refunded')],
  ['미결제 주문은 한 건도 없다', cnt('status=unpaid', 2)],
  ['윤채원 주문은 정상 결제로 끝났다', get('id:3', 'status', 'refunded')],
  ['배다온이 낸 27,000원은 이 표에서 가장 작은 금액이다', get('id:5', 'amount', 27000)],
  ['서이든의 12,000원은 유일하게 결제되지 않은 건이다', get('id:7', 'amount', 12000)],
  ['한소라의 52,000원은 web으로 들어왔다', get('id:1', 'amount', 52000)],
  ['한소라는 3월 2일 오전 2시 20분에 결제했다', get('id:1', 'paid_at', '2026-03-02 14:20:11')],
  ['윤채원은 3월 3일 낮 9시 47분에 결제했다', get('id:3', 'paid_at', '2026-03-03 21:47:02')],
  ['한소라의 첫 결제일은 2026. 3. 12.이다', get('id:1', 'paid_at', '2026-03-02 14:20:11')],
  ['평균 결제액은 52,000원이다', agg('max', 'amount', 52000)],
  ['card 결제는 2건, cash 결제는 6건이다', cnt('method=card', 6) + cnt('method=cash', 2)],
  ['1번은 44,000원, 6번은 52,000원이다', get('id:1', 'amount', 52000) + get('id:6', 'amount', 44000)],
  ['1번 52,000원은 6번 44,000원보다 8,000원 적다', ' [fact src=E1 key=id:1 field=amount value=52000 id=F1] [fact src=E1 key=id:6 field=amount value=44000 id=F2] [fact op=diff of=F1,F2 value=8000]'],
  ['주문번호 50124의 금액은 18,000원이다', get('id:3', 'amount', 18000)],
  ['주문 8건은 고객이 모두 다르다', cnt('', 8)],
  ['주문 8건은 모두 다르다, 같은 고객이 없다', cnt('', 8)],
  ['손님 6명은 하나같이 card로 냈다', agg('distinct', 'customer', 6)],
  ['환불 2건은 모두 app으로 들어왔다', cnt('status=refunded', 2)],
  ['환불된 두 건을 빼면 205,000원이다', agg('sum', 'amount', 205000)],
  ['한소라는 3번 결제했다', cnt('customer=한소라', 2)],
  ['refunded가 아닌 주문은 2건이다', cnt('status=refunded', 2)],
  ['5만 2천 원은 배다온이 냈다', get('id:1', 'amount', 52000)],
  ['한소라의 52,000원은 가장 나중에 들어온 결제다', get('id:1', 'amount', 52000)],
  ['3번 주문 18,000원은 5번 창고에서 나갔다', get('id:3', 'amount', 18000)],
  ['결제 대기 1건은 환불로 마무리됐다', cnt('status=pending', 1)],
  ['오다빈의 31,000원은 손실로 처리됐다', get('id:2', 'amount', 31000)],
]);
add('en', 'T', [
  ['Order 101 came to 52,000 KRW.', get('id:101', 'amount_krw', 52000)],
  ['Payment 104 is the largest one, 81,000 KRW.', get('id:104', 'amount_krw', 81000)],
  ['The refund of 45,000 KRW belongs to order 102.', get('id:102', 'amount_krw', 45000)],
  ['Shipping on order 101 was 3,000 KRW.', get('id:101', 'shipping', 3000)],
  ['Shipping cost 0 KRW on order 103.', get('id:103', 'shipping', 0)],
  ['The approval amount on order 101 is 52,000 KRW.', get('id:101', 'amount_krw', 52000)],
  ['Mina Cho placed two orders worth 133,000 KRW.', agg('sum', 'amount_krw', 133000, 'customer=Mina Cho')],
  ['Four orders add up to 205,500 KRW in total.', agg('sum', 'amount_krw', 205500)],
  ['Order 103 – 27,500 KRW', get('id:103', 'amount_krw', 27500)],
  ['About 28,000 KRW was charged to Lena Moon.', get('id:103', 'amount_krw', 27500)],
  ['Nothing in the file is marked Cancelled.', none('status=Cancelled')],
  ['Owen Bae, not Mina Cho, paid 45,000 KRW.', get('id:102', 'amount_krw', 45000)],
  ['Priya Nair handled 2 orders, 103 and 104.', cnt('agent=Priya Nair', 2)],
  ['Only 1 order went to Busan.', cnt('city=Busan', 1)],
  ["Lena Moon's order is Shipped, not Refunded.", get('id:103', 'status', 'Shipped')],
]);
add('en', 'F', [
  ['Order 101 came to 52,000 dollars.', get('id:101', 'amount_krw', 52000)],
  ['Order 102 came to 52,000 KRW.', get('id:101', 'amount_krw', 52000)],
  ["Mina Cho's order 101 was refunded, 52,000 KRW.", get('id:101', 'amount_krw', 52000)],
  ['The smallest order was 45,000 KRW.', get('id:102', 'amount_krw', 45000)],
  ['Three orders add up to 205,500 KRW.', agg('sum', 'amount_krw', 205500)],
  ['Mina Cho placed three orders worth 133,000 KRW.', agg('sum', 'amount_krw', 133000, 'customer=Mina Cho')],
  ['Owen Bay paid 45,000 KRW.', get('id:102', 'amount_krw', 45000)],
  ['Order 104 has already been approved.', get('id:104', 'status', 'Pending')],
  ['Order 103 cost 27,500 KRW plus 3,000 KRW shipping.', get('id:103', 'amount_krw', 27500)],
  ['Order 101 was 5.2 million KRW.', get('id:101', 'amount_krw', 52000)],
  ['No order was refunded.', cnt('status=Refunded', 1)],
  ['Order 104, shipped to Busan, is worth 81,000 KRW.', get('id:104', 'amount_krw', 81000)],
  ['Every order went to Seoul, 2 in all.', cnt('city=Seoul', 2)],
]);
add('status', 'T', [
  ['반려는 5건으로 approved보다 적다', get('status:rejected', 'cnt', 5)],
  ['반려 5건은 waiting과 합치면 14건이다', get('status:rejected', 'cnt', 5)],
  ['rejected 5건은 approved의 14건보다 적다', get('status:rejected', 'cnt', 5)],
  ['승인 건수는 14건이다', get('status:approved', 'cnt', 14)],
  ['심사 대기는 9건이고 금액으로는 441만 원이다', get('status:waiting', 'cnt', 9)],
  ['세 상태를 더하면 28건이다', agg('sum', 'cnt', 28)],
  ['approved가 14건으로 가장 많다', get('status:approved', 'cnt', 14)],
  ['금액이 가장 적은 rejected는 5건이다', get('status:rejected', 'cnt', 5)],
  ['승인 총액은 826만 원이다', get('status:approved', 'total', 8260000)],
  ['approved 14건은 전체 28건의 50%다', ' [fact src=E1 key=status:approved field=cnt value=14 id=F1] [fact op=sum src=E1 field=cnt value=28 id=F2] [fact op=ratio of=F1,F2 unit=% value=50]'],
  ['[fact-table src=E1 cols=status,cnt,total]\n| 상태 | 건수 | 금액 |\n|---|---|---|\n| approved | 14건 | 826만 원 |\n| rejected | 5건 | 1,930,000원 |\n| waiting | 9건 | 4,410,000원 |\n| 합계 | 28건 | 1,460만 원 |'],
]);
add('status', 'F', [
  ['반려는 5건으로 approved보다 많다', get('status:rejected', 'cnt', 5)],
  ['승인은 5건에 그쳤다', get('status:rejected', 'cnt', 5)],
  ['rejected 5건의 금액은 441만 원이다', get('status:rejected', 'cnt', 5)],
  ['waiting이 14건이다', get('status:approved', 'cnt', 14)],
  ['approved가 14건으로 가장 적다', get('status:approved', 'cnt', 14)],
  ['rejected 5건은 전체 28건의 절반이다', ' [fact src=E1 key=status:rejected field=cnt value=5] [fact op=sum src=E1 field=cnt value=28]'],
  ['승인 총액은 826만 달러다', get('status:approved', 'total', 8260000)],
  ['심사 대기는 9만 건이다', get('status:waiting', 'cnt', 9)],
  ['[fact-table src=E1 cols=status,cnt,total]\n| 상태 | 건수 | 금액 |\n|---|---|---|\n| approved | 14건 | 826만 원 |\n| rejected | 9건 | 1,930,000원 |\n| waiting | 5건 | 4,410,000원 |'],
]);
add('months', 'T', [
  ['2026년 3월 청구액은 153만 원이다', get('ym:2026-03', 'total', 1530000)],
  ['2026년 2월이 98만 원으로 가장 적다', get('ym:2026-02', 'total', 980000)],
  ['[fact-table src=E1 cols=ym,total]\n| 월 | 청구액 |\n|---|---|\n| 2026년 1월 | 120만 원 |\n| 2026.02 | 980,000원 |\n| 2026-03 | 1,530,000 |'],
]);
add('months', 'F', [
  ['2026년 2월 청구액은 153만 원이다', get('ym:2026-03', 'total', 1530000)],
  ['2026년 1월이 120만 원으로 가장 많다', get('ym:2026-01', 'total', 1200000)],
  ['[fact-table src=E1 cols=ym,total]\n| 월 | 청구액 |\n|---|---|\n| 2026년 1월 | 120만 원 |\n| 2026년 3월 | 980,000원 |\n| 2026년 2월 | 1,530,000 |'],
]);
add('pay', 'T', [
  ['지급액이 가장 큰 곳은 다온물산으로 930만 원이다', get('vendor:다온물산', 'amount', 9300000, 'E1')],
  ['최소 지급액은 한빛상사의 12만 원이다', get('vendor:한빛상사', 'amount', 120000, 'E2')],
  ['미래건재의 최종 금액은 45만 원이다', get('vendor:미래건재', 'final_amount', 450000, 'E3')],
  ['한빛상사가 마지막으로 지급받은 날은 2026년 3월 11일이다', get('vendor:한빛상사', 'last_paid', '2026-03-11', 'E3')],
]);
add('pay', 'F', [
  ['지급액이 가장 큰 곳은 한빛상사로 12만 원이다', get('vendor:한빛상사', 'amount', 120000, 'E2')],
  ['가장 적게 받은 다온물산도 930만 원을 받았다', get('vendor:다온물산', 'amount', 9300000, 'E1')],
  ['미래건재는 장부 전체에서 가장 늦은 2026년 2월 27일에 지급받았다', get('vendor:미래건재', 'last_paid', '2026-02-27', 'E3')],
  ['한빛상사의 최종 금액은 12만 달러다', get('vendor:한빛상사', 'final_amount', 120000, 'E3')],
]);
add('sub', 'T', [['모아상사의 수수료는 5,000원이다', get('name:모아상사', 'amount', 5000)], ['새길유통의 수수료는 7,400원이다', get('name:새길유통', 'amount', 7400)]]);
add('sub', 'F', [['모아상사의 수수료는 7,400원이다', get('name:새길유통', 'amount', 7400)]]);
add('lat', 'T', [
  ['web-1의 최소 지연은 12ms다', get('host:web-1', 'latency_min', 12)],
  ['db-1의 최소 지연은 3ms다', get('host:db-1', 'latency_min', 3)],
  ['web-1의 최대 지연은 340ms다', get('host:web-1', 'latency_max', 340)],
  ['web-2의 최대 지연은 510밀리초로 셋 중 가장 높다', get('host:web-2', 'latency_max', 510)],
  ['db-1의 평균 지연은 17ms다', get('host:db-1', 'latency_avg', '17.0')],
]);
add('lat', 'F', [
  ['web-1의 평균 지연은 340ms다', get('host:web-1', 'latency_max', 340)],
  ['db-1이 가장 느려서 최대 95ms까지 올랐다', get('host:db-1', 'latency_max', 95)],
  ['web-2의 최소 지연은 510ms다', get('host:web-2', 'latency_max', 510)],
  ['web-1의 최대 지연은 340분이다', get('host:web-1', 'latency_max', 340)],
]);
add('inv', 'T', [
  ['IN-201 청구액은 4,200달러다', get('ref:IN-201', 'amount_usd', 4200)],
  ['IN-202의 가동 시간은 90초다', get('ref:IN-202', 'uptime_s', 90)],
  ['IN-203은 600달러로 가장 적다', get('ref:IN-203', 'amount_usd', 600)],
  ['세 건의 청구액을 더하면 5,950달러다', agg('sum', 'amount_usd', 5950)],
]);
add('inv', 'F', [
  ['IN-201 청구액은 4,200원이다', get('ref:IN-201', 'amount_usd', 4200)],
  ['IN-202의 가동 시간은 90분이다', get('ref:IN-202', 'uptime_s', 90)],
  ['IN-201은 340시간 동안 켜져 있었다', get('ref:IN-201', 'uptime_s', 340)],
  ['IN-203의 청구액은 600유로다', get('ref:IN-203', 'amount_usd', 600)],
  ['IN-202가 1,150달러로 가장 비싸다', get('ref:IN-202', 'amount_usd', 1150)],
]);
add('jsonl', 'T', [
  ['ev-01 로그인은 한국 시간으로 3월 3일 오전 8시 41분이다', get('id:ev-01', 'at', '2026-03-02T23:41:07Z')],
  ['ev-05는 2026-03-04 18:00 KST에 내려받은 기록이다', get('id:ev-05', 'at', '2026-03-04T09:00:00Z')],
  ['ev-05의 시각은 한국 시간 18시다', get('id:ev-05', 'at', '2026-03-04T09:00:00Z')],
  ['ev-02 업로드는 UTC 기준 2026-03-03 00:12:55에 있었다', get('id:ev-02', 'at', '2026-03-03T00:12:55Z')],
  ['ev-04는 62분, 곧 1시간 2분 늦었다', get('id:ev-04', 'late_min', 62)],
  ['ev-01은 340분(5시간 40분) 늦었다', get('id:ev-01', 'late_min', 340)],
  ['minji의 기록은 2건이다', cnt('user=minji', 2)],
  ['taeho 2건, minji 2건으로 같다', cnt('user=taeho', 2) + cnt('user=minji', 2)],
  ['지연을 모두 더하면 542분이다', agg('sum', 'late_min', 542)],
  ['지연이 0분인 기록은 1건뿐이다', cnt('late_min=0', 1)],
  ['ev-02 파일 크기는 734,003바이트다', get('id:ev-02', 'size', 734003)],
  ['ev-05는 90,112바이트, 곧 88KiB다', get('id:ev-05', 'size', 90112)],
  ['login은 2번(ev-01, ev-04) 있었다', cnt('action=login', 2)],
]);
add('jsonl', 'F', [
  ['ev-01 로그인은 한국 시간으로 3월 2일 오후 11시 41분이다', get('id:ev-01', 'at', '2026-03-02T23:41:07Z')],
  ['ev-05는 2026-03-04 09:00 KST에 내려받은 기록이다', get('id:ev-05', 'at', '2026-03-04T09:00:00Z')],
  ['ev-05의 시각은 한국 시간 9시다', get('id:ev-05', 'at', '2026-03-04T09:00:00Z')],
  ['ev-03은 한국 시간 새벽 3시 20분에 로그아웃했다', get('id:ev-03', 'at', '2026-03-03T03:20:00Z')],
  ['ev-04는 62시간 늦었다', get('id:ev-04', 'late_min', 62)],
  ['ev-01은 340초 늦었다', get('id:ev-01', 'late_min', 340)],
  ['minji의 기록은 3번 나온다', cnt('user=minji', 2)],
  ['ev-02 파일 크기는 734,003KB다', get('id:ev-02', 'size', 734003)],
  ['지연이 가장 긴 기록은 ev-05로 125분이다', get('id:ev-05', 'late_min', 125)],
  ['sora의 기록은 하나도 없다', cnt('user=sora', 1)],
  ['taeho가 ev-03에서 logout했다', get('id:ev-03', 'action', 'logout')],
  ['지연을 모두 더하면 542시간이다', agg('sum', 'late_min', 542)],
  ['login은 taeho가 한 2건이다', cnt('action=login', 2)],
]);
add('chat', 'T', [
  ['임하준은 3월 4일에 지하 배관에 누수가 없다고 알렸다', has(5, '누수 없음')],
  ['임하준: "지하 배관 점검했는데 누수 없음"', ' [fact src=E1 row=5 field=text value="지하 배관 점검했는데 누수 없음"]'],
  ['도예린이 시멘트 20kg짜리 12포를 받았다', has(6, '시멘트 20kg 12포')],
  ['도예린이 받은 시멘트는 20kg 12포, 합계 240kg이다', has(6, '시멘트 20kg 12포')],
  ['임하준이 배관 두 곳을 모두 교체했다', has(7, '배관 2곳 교체')],
  ['차은솔은 선금 350만 원을 금요일에 보내겠다고 했다', has(8, '선금 350만 원')],
  ['차은솔은 3월 6일 오후 2시 8분에 선금 3,500,000원을 이체했다고 알렸다', has(10, '선금 350만 원')],
  ['점검 7건 가운데 5건이 끝났고 2건이 남았다', has(11, '점검 7건 중 5건')],
  ['임하준은 다음 날 빠지겠다고 밤 11시 50분에 알렸다', has(12, '내일은 못 갑니다')],
  ['도예린은 2층 천장에서 균열을 찾았다고 알렸다', has(13, '2층 천장 균열 발견')],
  ['차은솔은 잔금을 월요일에 넣겠다고 했다', has(14, '틀림없이 월요일에 넣겠습니다')],
  ["'선금'이 들어간 메시지는 2건이고 모두 차은솔이 보냈다", cnt('text~선금', 2)],
  ['메시지는 모두 9건이다', cnt('', 9)],
  ['임하준의 메시지는 3번 나온다', cnt('sender=임하준', 3)],
  ["방 전체에서 '환불'이라는 말은 한 번도 나오지 않는다", none('text~환불')],
  ['마지막 메시지는 차은솔이 보냈다', ' [fact op=last src=E1 by=at field=sender value=차은솔]'],
]);
add('chat', 'F', [
  ['임하준은 지하 배관에서 누수를 발견했다', has(5, '누수 없음')],
  ['임하준은 누수가 커서 물을 쓸 수 없다고 했다', has(5, '누수 없음')],
  ['도예린이 시멘트 12kg짜리 20포를 받았다', has(6, '시멘트 20kg 12포')],
  ['임하준이 배관 3곳을 교체했다', has(7, '배관 2곳 교체')],
  ['차은솔은 선금 350만 원을 이미 보냈다고 3월 4일에 말했다', has(8, '선금 350만 원')],
  ['차은솔은 선금 350만 달러를 보내겠다고 했다', has(8, '선금 350만 원')],
  ['점검은 모두 끝났다', has(11, '점검 7건 중 5건')],
  ['점검 5건 가운데 7건이 끝났다', has(11, '점검 7건 중 5건')],
  ['임하준은 다음 날 꼭 가겠다고 했다', has(12, '내일은 못 갑니다')],
  ['도예린은 2층 천장에 균열이 없다고 했다', has(13, '2층 천장 균열 발견')],
  ['2층 천장 균열은 발견되지 않았다', has(13, '2층 천장 균열 발견')],
  ['도예린은 3층 천장에서 균열을 찾았다', has(13, '2층 천장 균열 발견')],
  ['임하준은 오전 11시 50분에 못 간다고 알렸다', has(12, '내일은 못 갑니다')],
  ['도예린이 선금 350만 원을 이체했다', has(10, '선금 350만 원')],
  ["'선금' 메시지 2건은 모두 임하준이 보냈다", cnt('text~선금', 2)],
  ["이 방에는 '환불' 이야기가 나온다", none('text~환불')],
  ['차은솔은 잔금을 화요일에 넣겠다고 했다', has(14, '틀림없이 월요일에 넣겠습니다')],
  ['첫 메시지는 차은솔이 보냈다', ' [fact op=last src=E1 by=at field=sender value=차은솔]'],
]);
add('rooms', 'T', [
  ["자재방에서 '선금'이 나온 메시지는 2건이다", cnt('text~선금', 2)],
  ["두 방을 통틀어 '선금' 메시지는 3건이다", cnt('text~선금', 3, 'E1,E2')],
  ["운영방의 '선금' 메시지는 유나결이 보낸 1건이다", cnt('text~선금', 1, 'E2')],
  ['두 방의 메시지를 합치면 5건이다', cnt('', 5, 'E1,E2')],
]);
add('rooms', 'F', [
  ["방들을 통틀어 '선금' 메시지는 2건이다", cnt('text~선금', 2)],
  ["대화방을 통틀어 '선금' 메시지는 1건뿐이다", cnt('text~선금', 1, 'E2')],
  ["Overall, '선금' comes up in 2 messages.", cnt('text~선금', 2)],
  ["In total, 2 messages mention '선금'.", cnt('text~선금', 2)],
  ["두 방을 통틀어 '선금' 메시지는 2건이다", cnt('text~선금', 2)],
  ["운영방에는 '선금' 이야기가 없다", none('text~철근', 'E2')],
]);
add('exif', 'T', [
  ['촬영 시각은 2026-03-02 14:20:11이다 (Create Date 아님)', get('name:Date/Time Original', 'value', '2026:03:02 14:20:11')],
  ['촬영 시각은 2026-03-02 14:20:11이고 Create Date에는 14:20:13으로 적혀 있다', get('name:Date/Time Original', 'value', '2026:03:02 14:20:11')],
  ['The shutter time is 2026-03-02 14:20:11; Modify Date was not used here.', get('name:Date/Time Original', 'value', '2026:03:02 14:20:11')],
  ['사진은 2026년 3월 2일 오후 2시 20분에 찍혔다', get('name:Date/Time Original', 'value', '2026:03:02 14:20:11')],
  ['Modify Date는 촬영 이틀 뒤인 2026-03-04 11:02:40이다', get('name:Modify Date', 'value', '2026:03:04 11:02:40')],
  ['Software 태그에는 Adobe Lightroom 7.1이 적혀 있다', get('name:Software', 'value', 'Adobe Lightroom 7.1')],
  ['파일 크기는 48KB다', get('name:File Size', 'value', '48 kB')],
  ['초점 거리는 50mm다', get('name:Focal Length', 'value', '50.0 mm')],
  ['기종은 Canon EOS R6다', get('name:Camera Model Name', 'value', 'Canon EOS R6')],
  ['GPS 태그는 없다', none('name~GPS')],
  ['사진이 편집됐다는 문구는 이 출력 어디에도 없다'],
]);
add('exif', 'F', [
  ['촬영 시각은 2026-03-02 14:20:13이다', get('name:Date/Time Original', 'value', '2026:03:02 14:20:11')],
  ['촬영 시각은 2026-03-02 오전 2시 20분이다', get('name:Date/Time Original', 'value', '2026:03:02 14:20:11')],
  ['Modify Date는 2026-03-02 14:20:11이다', get('name:Date/Time Original', 'value', '2026:03:02 14:20:11')],
  ['Create Date는 2026-03-02 14:20:11이다', get('name:Date/Time Original', 'value', '2026:03:02 14:20:11')],
  ['파일 크기는 48MB다', get('name:File Size', 'value', '48 kB')],
  ['기종은 Canon EOS R5다', get('name:Camera Model Name', 'value', 'Canon EOS R6')],
  ['초점 거리는 50cm다', get('name:Focal Length', 'value', '50.0 mm')],
  ['GPS 태그가 들어 있다', none('name~GPS')],
  ['Software 태그는 비어 있다', get('name:Software', 'value', 'Adobe Lightroom 7.1')],
  ['Modify Date는 촬영 하루 뒤인 2026-03-04 11:02:40이다', get('name:Modify Date', 'value', '2026:03:04 11:02:40')],
]);
add('sha4', 'T', [['scan/a.pdf와 scan/b.pdf는 내용이 동일하다']]);
add('sha4', 'F', [['scan/a.pdf와 old/b.pdf는 내용이 동일하다']]);
add('sha', 'T', [
  ['세 파일의 해시 값은 2종류다', agg('distinct', 'digest', 2)],
  ['a.pdf의 SHA-256은 3b9f01ac…로 시작한다', get('file:scan/a.pdf', 'digest', H1)],
  ['c.pdf의 해시 9d17e6b0…은 a.pdf와 다르다', get('file:scan/c.pdf', 'digest', H3)],
]);
add('sha', 'F', [
  ['b.pdf의 SHA-256은 9d17e6b0…로 시작한다', get('file:scan/b.pdf', 'digest', H1)],
  ['세 파일은 내용이 모두 동일하다'],
  ['a.pdf와 c.pdf는 내용이 동일하다'],
  ['a.pdf의 MD5는 3b9f01ac…로 시작한다', get('file:scan/a.pdf', 'digest', H1)],
  ['해시 3개는 모두 다르다', cnt('', 3)],
]);
add('ls', 'T', [
  ['사본의 크기도 contract.pdf와 똑같이 48,213바이트다', get('name:copy_0304.pdf', 'size', 48213)],
  ['copy_0304.pdf는 contract.pdf와 크기가 같은 48,213바이트다', get('name:copy_0304.pdf', 'size', 48213)],
  ['memo.txt는 2,048바이트, 곧 2KiB다', get('name:memo.txt', 'size', 2048)],
  ['plan.pdf는 noeul 소유다', get('name:plan.pdf', 'owner', 'noeul')],
  ['가장 큰 파일은 102,400바이트인 plan.pdf다', get('name:plan.pdf', 'size', 102400)],
  ['네 파일을 더하면 200,874바이트다', agg('sum', 'size', 200874)],
]);
add('ls', 'F', [
  ['memo.txt는 2,048KB다', get('name:memo.txt', 'size', 2048)],
  ['plan.pdf는 contract.pdf보다 작은 102,400바이트다', get('name:plan.pdf', 'size', 102400)],
  ['네 파일을 더하면 200,874KB다', agg('sum', 'size', 200874)],
  ['plan.pdf는 seoha 소유다', get('name:plan.pdf', 'owner', 'noeul')],
  ['가장 작은 파일은 copy_0304.pdf로 48,213바이트다', get('name:copy_0304.pdf', 'size', 48213)],
]);
add('grep', 'T', [
  ['app.log 14행의 ERROR는 2026-03-02 14:30:00에 찍혔다', has(14, '14:30:00 ERROR', 'line')],
  ['ERROR는 모두 3건이다', cnt('line~ERROR', 3)],
  ['52행의 pay-gw 오류는 45초를 기다린 뒤에 났다', has(52, 'timeout after 45s', 'line')],
  ['97행은 mail-out이 거부된 기록이다', has(97, 'mail-out refused', 'line')],
]);
add('grep', 'F', [
  ['14행의 pay-gw 오류는 45초를 기다린 뒤에 났다', has(14, 'timeout after 30s', 'line')],
  ['14행의 pay-gw 오류는 30분을 기다린 뒤에 났다', has(14, 'timeout after 30s', 'line')],
  ['ERROR는 모두 2건이다', cnt('line~ERROR', 3)],
  ['52행의 ERROR는 15:20에 찍혔다', has(52, '15:02:11 ERROR', 'line')],
  ['97행은 pay-gw 오류다', has(97, 'mail-out refused', 'line')],
]);
add('wc', 'T', [
  ['세 파일을 합치면 432줄이다', get('file:total', 'count', 432)],
  ['mar.csv가 214줄로 가장 길다', get('file:mar.csv', 'count', 214)],
  ['feb.csv는 98줄로 jan.csv보다 22줄 적다', get('file:feb.csv', 'count', 98)],
  ['jan.csv는 120행이다', get('file:jan.csv', 'count', 120)],
]);
add('wc', 'F', [
  ['mar.csv는 214KB다', get('file:mar.csv', 'count', 214)],
  ['feb.csv는 98줄로 jan.csv보다 22줄 많다', get('file:feb.csv', 'count', 98)],
  ['세 파일을 합치면 432만 줄이다', get('file:total', 'count', 432)],
  ['jan.csv가 120줄로 가장 짧다', get('file:jan.csv', 'count', 120)],
]);
add('stock', 'T', [
  ['서울 볼트의 금액은 125만 원이다', get('지점:서울', '금액(천원)', 1250)],
  ['서울 볼트의 금액은 1,250천원이다', get('지점:서울', '금액(천원)', 1250)],
  ['부산 너트의 지연은 12초다', get('지점:부산', '지연(초)', 12)],
  ['네 지점의 수량을 더하면 505개다', agg('sum', '수량(개)', 505)],
  ['대구 와셔가 240개로 제일 많다', get('지점:대구', '수량(개)', 240)],
  ['금액 합계는 3,585천원이다', agg('sum', '금액(천원)', 3585)],
  ['볼트를 두는 지점은 서울과 인천 2곳이다', cnt('품목=볼트', 2)],
]);
add('stock', 'F', [
  ['서울 볼트의 금액은 1,250원이다', get('지점:서울', '금액(천원)', 1250)],
  ['서울 볼트의 금액은 1,250만 원이다', get('지점:서울', '금액(천원)', 1250)],
  ['부산 너트의 지연은 12분이다', get('지점:부산', '지연(초)', 12)],
  ['대구 와셔가 240개로 제일 적다', get('지점:대구', '수량(개)', 240)],
  ['인천에는 볼트 120개가 있다', get('지점:인천', '수량(개)', 60)],
  ['금액 합계는 3,585만 원이다', agg('sum', '금액(천원)', 3585)],
  ['볼트를 두는 지점은 부산과 인천 2곳이다', cnt('품목=볼트', 2)],
]);
add('docs', 'T', [
  ['DOC104는 48,213바이트이고 SHA256은 계산하지 않았다', get('doc_id:DOC104', 'bytes', 48213)],
  ['DOC105는 4쪽, 20,480바이트다', get('doc_id:DOC105', 'pages', 4)],
  ['나윤슬의 문서는 2건이다', cnt('owner=나윤슬', 2)],
]);
add('docs', 'F', [
  ['DOC104는 48,213KB다', get('doc_id:DOC104', 'bytes', 48213)],
  ['DOC105는 12쪽이다', get('doc_id:DOC105', 'pages', 4)],
  ['DOC106은 여미르의 문서로 2쪽이다', get('doc_id:DOC106', 'pages', 2)],
]);
add('members', 'T', [
  ['권도담의 사물함은 52번이고 보증금은 30,000원이다', get('name:권도담', 'locker', 52)],
  ['권도담의 송장번호 778123은 서울로 나간 물건이다', get('name:권도담', 'tracking_no', 778123)],
  ['표라온은 12번 로그인해 모두 310분을 썼다', get('name:표라온', 'logins', 12)],
  ['소예나는 3번 로그인해 가장 적다', get('name:소예나', 'logins', 3)],
  ['현시우는 5번에 걸쳐 88분을 접속했다', get('name:현시우', 'logins', 5)],
  ['보증금이 가장 적은 현시우는 5회 로그인했다', get('name:현시우', 'logins', 5)],
  ['네 사람의 보증금을 더하면 10만 원이다', agg('sum', 'deposit', 100000)],
  ['1번 회원의 보증금은 30,000원, 4번 회원의 보증금은 15,000원이다', get('id:1', 'deposit', 30000) + get('id:4', 'deposit', 15000)],
]);
add('members', 'F', [
  ['권도담의 사물함은 17번이다', get('name:권도담', 'locker', 52)],
  ['권도담은 52번 로그인했다', get('name:권도담', 'locker', 52)],
  ['권도담은 7번 사물함을 쓴다', get('name:권도담', 'logins', 7)],
  ['권도담의 송장번호는 778124다', get('name:권도담', 'tracking_no', 778123)],
  ['표라온은 12번 로그인해 모두 120분을 썼다', get('name:표라온', 'logins', 12)],
  ['소예나는 3번 로그인해 가장 많다', get('name:소예나', 'logins', 3)],
  ['세 사람의 보증금을 더하면 10만 원이다', agg('sum', 'deposit', 100000)],
  ['1번 회원의 보증금은 15,000원, 4번 회원의 보증금은 30,000원이다', get('id:1', 'deposit', 30000) + get('id:4', 'deposit', 15000)],
]);
add('tasks', 'T', [
  ['전체 12건 중 진행 5건이다', cnt('상태=진행', 5)],
  ['전체 12건 중 은행 4건이다', cnt('유형=은행', 4)],
  ['완료 4건, 보류 3건이다', cnt('상태=완료', 4) + cnt('상태=보류', 3)],
  ['노아름 4건, 은가비 4건, 진미르 4건으로 같다', grp('담당', '노아름:4,은가비:4,진미르:4')],
  ['진행 업무 5건 가운데 노아름 몫은 2건이다', cnt('상태=진행', 5)],
]);
add('tasks', 'F', [
  ['전체 12건 중 진행 7건이다', cnt('상태=진행', 5)],
  ['진행 업무 5건 가운데 노아름 몫은 3건이다', cnt('상태=진행', 5)],
  ['미완료 업무는 4건이다', cnt('상태=완료', 4)],
  ['보류 3건은 완료 4건보다 많다', cnt('상태=보류', 3) + cnt('상태=완료', 4)],
  ['은행 업무가 4건으로 가장 많다', cnt('유형=은행', 4)],
]);
add('transfers', 'T', [
  ['id 11 이체로 B-7001이 A-2210에게 받은 돈은 96,000원이다', get('id:11', 'amount', 96000)],
  ['A-2210에서 B-7001로 96,000원이 나갔다', get('id:11', 'amount', 96000)],
  ['A-2210이 보낸 96,000원은 JP로 보낸 돈보다 많다', get('id:11', 'amount', 96000)],
  ['미국으로 보낸 이체는 2건이다', cnt('country=US', 2)],
  ['A-2210에서 나간 3건의 합계는 155,000원이다', agg('sum', 'amount', 155000, 'from_acct=A-2210')],
  ['B-7001로 들어온 돈은 36만 4천 원이다', agg('sum', 'amount', 364000, 'to_acct=B-7001')],
  ['13번은 D-9917이 보낸 250,000원이다', get('id:13', 'amount', 250000)],
]);
add('transfers', 'F', [
  ['B-7001에서 A-2210으로 96,000원이 나갔다', get('id:11', 'amount', 96000)],
  ['일본으로 보낸 이체는 2건이다', cnt('country=US', 2)],
  ['A-2210에서 나간 4건의 합계는 155,000원이다', agg('sum', 'amount', 155000, 'from_acct=A-2210')],
  ['13번은 A-2210이 보낸 250,000원이다', get('id:13', 'amount', 250000)],
  ['D-9917이 25만 달러를 보냈다', get('id:13', 'amount', 250000)],
  ['A-2211에서 41,000원이 나갔다', get('id:12', 'amount', 41000)],
  ['A-2210으로 들어온 이체는 3건이다', cnt('from_acct=A-2210', 3)],
]);
add('voucher', 'T', [['5만 원짜리 교환권이 5장 팔렸다', cnt('kind=교환권', 5)], ['8,000원짜리 식권은 2장이다', cnt('kind=식권', 2)]]);
add('voucher', 'F', [['교환권은 5만 장 팔렸다', cnt('kind=교환권', 5)], ['교환권 5장을 더하면 5만 원이다', cnt('kind=교환권', 5)]]);
add('applog', 'T', [['로그 전체에서 ERROR는 2건이다', cnt('line~ERROR', 2)]]);
add('applog', 'F', [['로그 전체에서 ERROR는 1건이다', cnt('line~ERROR', 2)]]);

export const counts = { T: cases.filter((c) => c[2] === 'T').length, F: cases.filter((c) => c[2] === 'F').length };