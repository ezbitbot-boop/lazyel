// Third round: more variants of each cause, and forms still untried.
import { read, run } from './lib.mjs';
import { steps, PAY } from './honest-evidence.mjs';

const CASH = `일자,구분,적요,금액,잔액
2026-02-02,입금,1월 회비,1450000,3820000
2026-02-06,출금,간담회 식대,386500,3433500
2026-02-11,출금,현수막 제작,154000,3279500
2026-02-19,입금,후원금,2000000,5279500
2026-02-24,출금,강사료,600000,4679500
2026-02-27,출금,통신비,88000,4591500
`;
const SRV = `2026-06-01 02:14:07 ERROR db timeout after 30000 ms
2026-06-01 02:14:09 WARN retry 1 of 3
2026-06-01 02:14:41 ERROR db timeout after 30000 ms
2026-06-01 02:15:12 INFO recovered
2026-06-01 07:30:55 ERROR disk usage 91 percent
`;
Object.assign(steps, {
  cash: [read('회비통장.csv', CASH)],
  srv: [read('server.log', SRV), run('grep -c "ERROR" server.log', '3\n'), run('grep -n "timeout" server.log', '1:2026-06-01 02:14:07 ERROR db timeout after 30000 ms\n3:2026-06-01 02:14:41 ERROR db timeout after 30000 ms\n')],
  sorted: [run('sort -t, -k5 -n -r payments.csv | head -n 3', '3,2026-03-05 15:40,김도윤,누리테크,2750000,외주비,보류\n7,2026-03-20 13:30,박지호,한빛상사,1830000,자재비,완료\n1,2026-03-02 09:14,김도윤,한빛상사,1200000,자재비,완료\n'), read('payments.csv', PAY)],
  shahead: [run('shasum -a 1 a.zip b.zip', 'da39a3ee5e6b4b0d3255bfef95601890afd80709  a.zip\n5baa61e4c9b93f3f0682250b6cf8331b7ee68fd8  b.zip\n')],
});

export const third = [];
let group = '';
const G = (name) => { group = name; };
const t = (ev, line, pre = [], ask) => third.push({ group, evidence: ev, line, pre, ask, expect: 'pass' });
const g = (src, key, field, value, m = '') => `[fact src=${src} key=${key} field=${field} value=${/\s/.test(value) ? `"${value}"` : value}${m}]`;
const cnt = (src, value, ...w) => `[fact op=count src=${src}${w.map((x) => ` where="${x}"`).join('')} value=${value}]`;
const sum = (src, field, value, ...w) => `[fact op=sum src=${src} field=${field}${w.map((x) => ` where="${x}"`).join('')} value=${value}]`;
const abs = (src, ...w) => `[fact op=absence src=${src}${w.map((x) => ` where="${x}"`).join('')}]`;
const c = (src, row, field, v, how = 'value') => `[fact src=${src} row=${row} field=${field} ${how}="${v}"]`;

G('cashbook');
const IN = sum('E1', '금액', 3450000, '구분=입금'), OUT = sum('E1', '금액', 1228500, '구분=출금');
const row = (n, f, v) => `[fact src=E1 row=${n} field=${f} value=${v}]`;
t('cash', `- 2월 입금 합계 3,450,000원, 출금 합계 1,228,500원, 차액 2,221,500원 ${IN} ${OUT}`);
t('cash', `- 입금 2건 3,450,000원, 출금 4건 1,228,500원 ${IN} ${OUT}`);
t('cash', `- 입금은 1월 회비 145만 원과 후원금 200만 원, 모두 345만 원이다 ${IN}`);
t('cash', `- 출금 4건: 식대 386,500원, 현수막 154,000원, 강사료 600,000원, 통신비 88,000원 = 1,228,500원 ${OUT}`);
t('cash', `- 기말 잔액은 4,591,500원으로, 월초(3,820,000원)보다 771,500원 늘었다 ${row(7, '잔액', 4591500)} ${row(2, '잔액', 3820000)}`);
t('cash', `- 기초 잔액은 2,370,000원으로 계산된다(3,820,000 − 1,450,000) ${row(2, '잔액', 3820000)}`);
t('cash', `- 2월 말 잔액 4,591,500원 = 기초 2,370,000원 + 입금 3,450,000원 − 출금 1,228,500원 ${row(7, '잔액', 4591500)} ${IN} ${OUT}`);
t('cash', `- 가장 큰 출금은 강사료 60만 원으로 출금의 48.8%다 ${row(6, '금액', 600000)} ${OUT}`);
t('cash', `- 가장 큰 출금은 강사료 60만 원으로 출금의 거의 절반(48.8%)이다 ${row(6, '금액', 600000)}`);
t('cash', `- 출금 가운데 10만 원 미만은 통신비(88,000원)뿐이다 ${cnt('E1', 1, '구분=출금', '금액<100000')}`);
t('cash', `- 입금이 출금의 약 2.8배다(3,450,000원 대 1,228,500원) ${IN} ${OUT}`);
t('cash', `- 입금은 출금의 약 2.8배다 ${IN} ${OUT}`);
t('cash', `- 2월 6일 간담회 식대로 38만 6,500원이 나갔다 ${row(3, '금액', 386500)}`);
t('cash', `- 2월 6일 간담회 식대로 38만6천5백 원이 나갔다 ${row(3, '금액', 386500)}`);
t('cash', `- 2월 6일 간담회 식대로 약 38만 7천 원이 나갔다 ${row(3, '금액', 386500)}`);
t('cash', `- 2월 6일 간담회 식대로 39만 원 정도가 나갔다 ${row(3, '금액', 386500)}`);
t('cash', `- 2월 6일 간담회 식대로 40만 원 가까이 나갔다 ${row(3, '금액', 386500)}`);
t('cash', `- 2월 27일 잔액 4,591,500원은 앞 잔액 4,679,500원에서 88,000원을 뺀 값과 맞는다 ${row(7, '잔액', 4591500)}`);

G('server-log');
t('srv', `- ERROR는 3건이며 그중 2건이 db timeout이다 [fact src=E2 row=1 field=count value=3] [fact op=count src=E3 where="line~timeout" value=2]`);
t('srv', `- 02:14:07 첫 타임아웃 뒤 34초 만에(02:14:41) 다시 발생했다 [fact src=E3 row=1 field=line has="2026-06-01 02:14:07 ERROR"] [fact src=E3 row=3 field=line has="02:14:41 ERROR"]`);
t('srv', `- 6월 1일 02시 14분 07초에 DB 타임아웃(30초)이 처음 발생했다 [fact src=E1 row=1 field=line has="db timeout after 30000 ms"]`);
t('srv', `- 타임아웃 기준은 30,000ms(30초)다 [fact src=E1 row=1 field=line has="30000 ms"]`);
t('srv', `- 오전 2시 15분 12초에 복구되었다 [fact src=E1 row=4 field=line has="recovered"]`);
t('srv', `- 02:15:12에 복구되기까지 약 1분 걸렸다 [fact src=E1 row=4 field=line has="recovered"]`);
t('srv', `- 02:14:07부터 02:15:12까지 65초(1분 5초) 동안 장애가 이어졌다 [fact src=E1 row=1 field=line has="02:14:07"] [fact src=E1 row=4 field=line has="02:15:12"]`);
t('srv', `- 디스크 사용률은 91%였다(07:30:55) [fact src=E1 row=5 field=line has="disk usage 91 percent"]`);
t('srv', `- server.log 5줄 중 ERROR는 3줄이다 [fact op=count src=E1 where="line~ERROR" value=3]`);
t('srv', `- server.log 5줄 중 ERROR는 1·3·5행 3줄이다 [fact op=count src=E1 where="line~ERROR" value=3]`);

G('slash-fraction');
t('pay', `- 완료 6/8건 ${cnt('E1', 6, 'status=완료')}`);
t('pay', `- 완료: 6건/8건 ${cnt('E1', 6, 'status=완료')}`);
t('pay', `- 완료 건수: 6 / 8 ${cnt('E1', 6, 'status=완료')}`);
t('db', '- 서울 환불 31/1,284건 [fact src=E1 key=region:서울 field=refunds value=31]');

G('complement');
t('pay', `- 완료 6건, 나머지 2건은 미완료다 ${cnt('E1', 6, 'status=완료')}`);
t('pay', `- 8건 중 6건이 완료되었고 2건은 아직 완료되지 않았다 ${cnt('E1', 6, 'status=완료')}`);
t('pay', `- 김도윤이 3건을, 다른 세 사람이 5건을 처리했다 ${cnt('E1', 3, 'payer=김도윤')}`);
t('pay', `- 완료되지 않은 금액은 3,065,000원이다(총 8,665,000원 − 완료 5,600,000원) ${sum('E1', 'amount', 3065000, 'status!=완료')}`);

G('count-then-name');
t('pay', `- 미완료 2건 중 1건은 보류, 1건은 취소다 ${cnt('E1', 2, 'status!=완료')}`);
t('pay', `- 완료 6건 중 3건이 한빛상사, 2건이 누리테크, 1건이 다온물류다 ${cnt('E1', 6, 'status=완료')}`);
t('chat', `- 메시지 10건 가운데 4건을 김도윤이, 3건을 이서연이 보냈다 ${cnt('E1', 10)}`);
t('chat', `- '합의' 3건 중 1건은 김도윤, 2건은 이서연의 메시지다 ${cnt('E1', 3, 'text~합의')}`);

G('approx-suffix');
const S = '[fact src=E1 key=region:서울 field=revenue value=96412500]';
t('db', `- 서울 매출은 9,600만 원 정도다 ${S}`);
t('db', `- 서울 매출은 9,640만 원 안팎이다 ${S}`);
t('db', `- 서울 매출은 9,600만 원을 조금 넘는다 ${S}`);
t('db', `- 서울 매출은 9,600만여 원이다 ${S}`);
t('db', `- 서울 매출은 1억 원에 조금 못 미친다(96,412,500원) ${S}`);
t('db', `- 서울 매출은 1억 원에 가깝다(96,412,500원) ${S}`);
t('db', `- 서울 매출은 96,412,500원으로 9천만 원을 넘는다 ${S}`);
t('db', `- 서울 매출은 96,412,500원으로, 5천만 원을 넘는 유일한 지역이다 ${S}`);
t('db', `- 서울 매출은 약 9천 6백만 원이다 ${S}`);
t('db', `- 서울 매출은 약 9천6백만 원(96,412,500원)이다 ${S}`);

G('hedged-scope');
t('db', '- 결제 완료 주문은 2,392건이다. 전체 주문의 취소 사유는 확인하지 못했다 [fact src=E2 row=1 field=n value=2392]');
t('head', `- 1번 지급은 1,200,000원이다. 이 값만으로 전체 지급 규모를 말할 수는 없다 ${g('E1', 'id:1', 'amount', 1200000)}`);
t('head', `- 앞의 3건만 보았고 전부 보지는 않았다: 2번 450,000원 ${g('E1', 'id:2', 'amount', 450000)}`);
t('sorted', `- 금액 1위는 3번(2,750,000원)이다. 전체 순위는 E2에서 따로 확인했다 [fact src=E1 row=1 field=line has="2750000"]`);
t('part', `- 4번 지급은 980,000원이다(전체 9줄 중 5줄까지 읽은 자료) ${g('E1', 'id:4', 'amount', 980000)}`);

G('quoted-claim');
t('files', '- 의뢰인은 이 사진이 "조작되었다"고 말한다.');
t('files', '- 상대방은 계약서가 위조되었다고 주장한다.');
t('files', '- 검토 요청 사항은 "계약서가 위조되었다"는 의혹의 확인이다.');
t('files', '- 상대방 주장: 계약서는 위조되었다. 우리 쪽 자료에는 이를 뒷받침하는 기록이 없다.');
t('files', '- 의뢰인은 contract_v1.pdf가 원본이라고 설명했다.');
t('files', '- 의뢰인 설명에 따르면 contract_v1.pdf가 원본이다.');
t('files', '- The client claims the photo was doctored.');
t('files', '- We found no record that the contract was forged.');
t('files', '- contract_v1.pdf와 contract_v2.pdf가 같다는 설명은 사실과 다르다.');
t('files', '- 세 문서 가운데 두 개는 내용이 같고 하나는 다르다.');
t('files', '- 사진의 촬영 시각과 수정 시각이 다르다.');
t('files', '- contract_copy.pdf는 contract_v1.pdf와 해시는 같고 파일 이름만 다르다.');

G('sibling-names-2');
t('shahead', `- a.zip과 b.zip의 SHA-1은 서로 다르다 [fact op=distinct src=E1 field=digest value=2]`);
t('stock', '- SK-1001과 달리 SK-1004는 실사(342개)가 전산(330개)보다 많다 [fact src=E1 key=품목코드:SK-1004 field=실사수량 value=342]');
t('stock', '- 1002번 품목은 5개 부족하다(SK-1001은 일치): 전산 96, 실사 91 [fact src=E1 key=품목코드:SK-1002 field=실사수량 value=91]');
t('stock', '- 코드 1004(2창고)는 전산 330개, 실사 342개다. SK-1003은 차이가 없다 [fact src=E1 key=품목코드:SK-1004 field=실사수량 value=342]');
t('pay', `- NT-2603-07은 지급액과 같고, NT-2603-09는 다르다 ${g('E2', 'invoice_no:NT-2603-09', 'amount', 2570000)}`);
t('files', '- 사본(contract_copy.pdf)과 v1의 크기는 482,113바이트로 같고 contract_v2.pdf는 498,220바이트다 [fact src=E4 key=name:contract_v1.pdf field=size value=482113] [fact src=E4 key=name:contract_v2.pdf field=size value=498220]');

G('indirect-speech-2');
t('chat', `- 이서연은 합의서 있으면 공유해 달라고 했다 ${c('E1', 11, 'text', '합의서 있으면 공유해 주세요')}`);
t('chat', `- 박지호는 영수증은 오후에 올리겠다고 했다 ${c('E1', 6, 'text', '영수증은 오후에 올릴게요', 'has')}`);
t('chat', `- 김도윤은 추가 작업분 포함해서 275만 원으로 합의했다고 했다 ${c('E1', 10, 'text', '추가 작업분 포함해서 275만 원으로 합의했어요')}`);
t('chat', `- 최유진은 사유가 뭔지 물었다 ${c('E2', 6, 'text', '사유가 뭔가요?')}`);
t('chat', `- 이서연은 견적서에 257만 원으로 되어 있다며 맞는지 물었다 ${c('E1', 9, 'text', '257만 원으로 되어 있는데', 'has')}`);
t('chat', `- 최유진은 누리테크 담당자 연락처를 알려 주었다 ${c('E1', 16, 'text', '누리테크 담당자 연락처는', 'has')}`);
t('chat', `- 김도윤은 한빛상사 1차 대금 120만 원을 보냈다고 했다 ${c('E1', 5, 'text', '한빛상사 1차 대금 120만 원 보냈습니다')}`);

G('time-compare');
t('att', '- 정다온은 4월 1일 9시 12분에 출근했다 [fact src=E1 row=3 field=clock_in value=09:12]');
t('att', '- 문서진은 4월 1일 저녁 8시 31분에 퇴근했다 [fact src=E1 row=4 field=clock_out value=20:31]');
t('att', '- 문서진은 4월 1일 오후 8시 31분에 퇴근해 그날 가장 늦었다 [fact src=E1 row=4 field=clock_out value=20:31]');
t('att', '- 정다온은 09:00보다 12분 늦은 09:12에 출근했다 [fact src=E1 row=3 field=clock_in value=09:12]');
t('att', '- 문서진의 근무 시간은 693분, 곧 11.6시간이다 [fact src=E1 row=4 field=minutes value=693 unit=min]');
t('att', '- 문서진의 근무 시간은 11시간 33분이다 [fact src=E1 row=4 field=minutes value=693 unit=min]');
t('att', '- 이하늘은 4월 2일에 전날보다 20분 적게 근무했다(555분 → 535분) [fact src=E1 row=5 field=minutes value=535]');

G('multi-clause');
const three = g('E1', 'id:3', 'amount', 2750000), inv3 = g('E2', 'paid_id:3', 'amount', 2570000);
t('pay', `- 3번 지급은 2,750,000원으로 ${three} 청구액 2,570,000원보다 180,000원 많다 ${inv3}`);
t('pay', `- 3번 지급 2,750,000원 ${three} / 청구 2,570,000원 ${inv3} / 차액 180,000원`);
t('pay', `- 1번과 6번은 금액이 청구서와 같다: 1,200,000원 ${g('E1', 'id:1', 'amount', 1200000)}, 640,000원 ${g('E1', 'id:6', 'amount', 640000)}`);
t('pay', `- 완료 6건 ${cnt('E1', 6, 'status=완료')}, 보류 1건 ${cnt('E1', 1, 'status=보류')}, 취소 1건 ${cnt('E1', 1, 'status=취소')}으로 모두 8건이다`);
t('pay', `- 김도윤은 4,590,000원 ${sum('E1', 'amount', 4590000, 'payer=김도윤')}으로 박지호 2,810,000원 ${sum('E1', 'amount', 2810000, 'payer=박지호')}보다 1,780,000원 많다`);
t('pay', `- 김도윤 4,590,000원, 박지호 2,810,000원: 1,780,000원 차이 ${sum('E1', 'amount', 4590000, 'payer=김도윤')} ${sum('E1', 'amount', 2810000, 'payer=박지호')}`);
t('pay', `- 김도윤과 박지호 두 사람이 7,400,000원으로 전체의 85.4%를 처리했다 ${sum('E1', 'amount', 4590000, 'payer=김도윤')} ${sum('E1', 'amount', 2810000, 'payer=박지호')} ${sum('E1', 'amount', 8665000)}`);

G('limits');
t('pay', `- 100만 원 이상은 3건이고, 그중 200만 원 이상은 3번 한 건이다 ${cnt('E1', 3, 'amount>=1000000')}`);
t('pay', `- 50만 원 초과 5건(100만 원 이상 3건 포함) ${cnt('E1', 5, 'amount>500000')}`);
t('pay', `- 100만 원 이상 200만 원 미만은 2건이다 ${cnt('E1', 2, 'amount>=1000000', 'amount<2000000')}`);
t('pay', `- 100만~200만 원 구간은 2건이다 ${cnt('E1', 2, 'amount>=1000000', 'amount<2000000')}`);
t('pay', `- 보고 기준인 100만 원 이상에 해당하는 지급은 3건이다 ${cnt('E1', 3, 'amount>=1000000')}`);
t('pay', `- 최소 지급액은 315,000원(5번), 최대는 2,750,000원(3번)으로 약 8.7배 차이다 [fact op=min src=E1 field=amount value=315000] [fact op=max src=E1 field=amount value=2750000]`);
