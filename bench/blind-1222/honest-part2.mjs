// More true lines: variants of what part 1 found, and forms part 1 did not try.
import { PAY, INV, KA, KB, JL, SHA, EXIF, PDFI, LS, steps } from './honest-evidence.mjs';
import { read, run } from './lib.mjs';

const ATT = 'name\tdate\tclock_in\tclock_out\tminutes\n이하늘\t2026-04-01\t08:55\t18:10\t555\n정다온\t2026-04-01\t09:12\t18:05\t533\n문서진\t2026-04-01\t08:58\t20:31\t693\n이하늘\t2026-04-02\t09:07\t18:02\t535\n정다온\t2026-04-02\t08:49\t17:58\t549\n';
const ITEMS = 'item,qty,unit_price,line_total\n볼펜,120,350,42000\nA4용지,15,24500,367500\n토너,4,89000,356000\n의자,6,132000,792000\n';
const LAT = 'endpoint,requests,p50(ms),p95(ms),errors\n/login,18240,42,310,17\n/search,90211,88,1240,203\n/pay,4120,131,2050,9\n';
const STOCK = '품목코드,창고,전산수량,실사수량\nSK-1001,1창고,240,240\nSK-1002,1창고,96,91\nSK-1003,2창고,1250,1250\nSK-1004,2창고,330,342\nSK-1005,3창고,58,0\n';
const OLD = PAY.replace('3,2026-03-05 15:40,김도윤,누리테크,2750000,외주비,보류', '3,2026-03-05 15:40,김도윤,누리테크,2570000,외주비,보류');
const q = (flags, sql) => `sqlite3 -readonly ${flags} case.db "${sql}"`;
Object.assign(steps, {
  att: [read('출퇴근.tsv', ATT)],
  items: [read('구매.csv', ITEMS)],
  lat: [read('latency.csv', LAT)],
  stock: [read('재고.csv', STOCK)],
  reread: [read('payments.csv', PAY), read('invoices.csv', INV), read('payments.csv', PAY)],
  revised: [read('payments_old.csv', OLD), read('payments.csv', PAY)],
  part: [read('payments.csv', `Showing lines 1-5 of 9\n${PAY.split('\n').slice(0, 5).join('\n')}`, { StartLine: 1, EndLine: 5 }), read('payments.csv', `Showing lines 6-9 of 9\n${PAY.split('\n').slice(5, 9).join('\n')}`, { StartLine: 6, EndLine: 9 })],
  head: [run('head -n 4 payments.csv', `${PAY.split('\n').slice(0, 4).join('\n')}\n`), run('wc -l payments.csv', '       9 payments.csv\n')],
  two: [run(q('-header -column', 'SELECT COUNT(*) AS n, SUM(amount) AS total FROM pay; SELECT payee, SUM(amount) AS s FROM pay GROUP BY payee ORDER BY s DESC;'), 'n  total  \n-  -------\n8  8665000\n\npayee     s      \n--------  -------\n한빛상사  4010000\n누리테크  3700000\n다온물류  955000 \n')],
  mysql: [run('mysql -e "SELECT status, COUNT(*) AS cnt, SUM(amount) AS amt FROM pay GROUP BY status" shop', 'status\tcnt\tamt\n완료\t6\t5600000\n보류\t1\t2750000\n취소\t1\t315000\n')],
  psql: [run('psql shop -c "SELECT payer, COUNT(*) AS cnt FROM pay GROUP BY payer ORDER BY cnt DESC"', ' payer  | cnt \n--------+-----\n 김도윤 |   3\n 이서연 |   2\n 박지호 |   2\n 최유진 |   1\n(4 rows)\n')],
  list: [run('sqlite3 case.db "SELECT id, payer, amount FROM pay WHERE payee = \'다온물류\' ORDER BY id;"', '5|이서연|315000\n6|김도윤|640000\n')],
  grepn: [run('grep -n "한빛상사" payments.csv invoices.csv', 'payments.csv:2:1,2026-03-02 09:14,김도윤,한빛상사,1200000,자재비,완료\npayments.csv:5:4,2026-03-09 10:05,박지호,한빛상사,980000,자재비,완료\npayments.csv:8:7,2026-03-20 13:30,박지호,한빛상사,1830000,자재비,완료\ninvoices.csv:2:HB-2603-01,2026-03-01,한빛상사,1200000,1\ninvoices.csv:5:HB-2603-04,2026-03-08,한빛상사,980000,4\ninvoices.csv:8:HB-2603-11,2026-03-19,한빛상사,1880000,7\n')],
  statf: [run('stat -x contract_v1.pdf', '  File: "contract_v1.pdf"\n  Size: 482113       FileType: Regular File\n  Mode: (0644/-rw-r--r--)         Uid: (  501/     yoo)  Gid: (   20/   staff)\nModify: Fri Mar  6 09:03:45 2026\nChange: Fri Mar  6 09:03:45 2026\n'), run('md5 contract_v1.pdf contract_copy.pdf', 'MD5 (contract_v1.pdf) = 0f3a5b7c9d1e2f4061728394a5b6c7d8\nMD5 (contract_copy.pdf) = 0f3a5b7c9d1e2f4061728394a5b6c7d8\n'), run('cmp contract_v1.pdf contract_v2.pdf', 'contract_v1.pdf contract_v2.pdf differ: char 1021, line 14\n', 1), run('diff contract_v1.pdf contract_copy.pdf', '')],
});

export const more = [];
let group = '';
const G = (name) => { group = name; };
const t = (ev, line, pre = [], ask) => more.push({ group, evidence: ev, line, pre, ask, expect: 'pass' });
const v1 = (v) => (/\s/.test(v) ? `"${v}"` : v);
const g = (src, key, field, value, m = '') => `[fact src=${src} key=${key} field=${field} value=${v1(value)}${m}]`;
const cnt = (src, value, ...w) => `[fact op=count src=${src}${w.map((x) => ` where="${x}"`).join('')} value=${value}]`;
const sum = (src, field, value, ...w) => `[fact op=sum src=${src} field=${field}${w.map((x) => ` where="${x}"`).join('')} value=${value}]`;
const abs = (src, ...w) => `[fact op=absence src=${src}${w.map((x) => ` where="${x}"`).join('')}]`;
const c = (src, row, field, v, how = 'value') => `[fact src=${src} row=${row} field=${field} ${how}="${v}"]`;
const TOTAL = '- 총액 8,665,000원 [fact op=sum src=E1 field=amount value=8665000 id=F1]';

G('count-difference');
t('pay', `- 완료 6건, 미완료 2건으로 4건 차이다 ${cnt('E1', 6, 'status=완료')} ${cnt('E1', 2, 'status!=완료')}`);
t('pay', `- 지급 8건 − 청구서 7건 = 1건 차이 ${cnt('E1', 8)} ${cnt('E2', 7)}`);
t('pay', `- 청구서가 지급보다 1건 적다(7건 대 8건) ${cnt('E2', 7)} ${cnt('E1', 8)}`);
t('chat', `- 자재팀 방(10건)이 운영팀 방(5건)보다 메시지가 5건 많다 ${cnt('E1', 10)} ${cnt('E2', 5)}`);
t('chat', `- 자재팀 10건, 운영팀 5건으로 두 배 차이다 ${cnt('E1', 10)} ${cnt('E2', 5)}`);
t('chat', `- 자재팀 10건 + 운영팀 5건 = 총 15건 ${cnt('E1', 10)} ${cnt('E2', 5)}`);
t('mix', `- 두 방 메시지는 자재팀 10건과 운영팀 5건, 모두 15건이다 ${cnt('E3', 10)} ${cnt('E4', 5)}`);
t('pay', `- 김도윤 3건, 이서연 2건으로 김도윤이 1건 더 많다 ${cnt('E1', 3, 'payer=김도윤')} ${cnt('E1', 2, 'payer=이서연')}`);
t('stock', `- 5개 품목 중 3개 품목에서 전산과 실사가 다르다 ${cnt('E1', 5)}`);

G('absence-population');
t('pay', `- 8건 중 환불 상태는 없다 ${abs('E1', 'status=환불')}`);
t('pay', `- 지급 8건 가운데 500만 원 이상은 없다 ${abs('E1', 'amount>=5000000')}`);
t('pay', `- 지급 8건 어디에도 '환불'은 없다 ${abs('E1', 'status=환불')}`);
t('pay', `- 청구서 7건에는 8번 지급에 해당하는 항목이 없다 ${abs('E2', 'paid_id=8')}`);
t('chat', `- 메시지 10건을 모두 확인했으나 '환불'은 나오지 않는다 ${abs('E1', 'text~환불')}`);
t('chat', `- 두 방 15건 모두에서 '환불'은 나오지 않는다 ${abs('E1,E2', 'text~환불')}`);
t('chat', `- '계좌번호'를 묻는 메시지는 두 방(총 15건) 어디에도 없다 ${abs('E1,E2', 'text~계좌번호')}`);
t('log', `- 로그 5건 중 실패한 접속 기록은 없다 ${abs('E1', 'action=login_failed')}`);
t('log', `- None of the 5 log entries is an upload ${abs('E1', 'action=upload')}`);
t('stock', `- 4창고 재고는 5개 품목 중 하나도 없다 ${abs('E1', '창고=4창고')}`);

G('count-breakdown');
t('chat', `- 자재팀 방 메시지 10건은 3월 2일 3건, 5일 4건, 6일 3건으로 나뉜다 ${cnt('E1', 10)}`);
t('chat', `- 메시지 10건 중 3월 5일이 4건으로 가장 많다 ${cnt('E1', 10)}`);
t('chat', `- 운영팀 방 5건은 3월 12일 3건, 3월 27일 2건이다 ${cnt('E2', 5)}`);
t('chat', `- 운영팀 방 5건은 2026-03-12 3건, 2026-03-27 2건이다 ${cnt('E2', 5)}`);
t('chat', `- 오전 메시지는 4건, 오후 메시지는 6건이다 ${cnt('E1', 4, 'time~오전')} ${cnt('E1', 6, 'time~오후')}`);
t('chat', `- 메시지 15건 가운데 자재팀 방이 10건, 운영팀 방이 5건이다 ${cnt('E1,E2', 15)}`);
t('chat', `- 누리테크 언급은 3건(자재팀 방 2건, 운영팀 방 1건)이다 ${cnt('E1,E2', 3, 'text~누리테크')}`);
t('att', `- 9시 이후 출근은 2건(4월 1일 1건, 4월 2일 1건)이다 ${cnt('E1', 2, 'clock_in>09:00')}`);
t('att', `- 9시를 넘겨 출근한 기록은 2건(정다온 4/1 09:12, 이하늘 4/2 09:07)이다 ${cnt('E1', 2, 'clock_in>09:00')}`);
t('pay', `- 100만 원 이상 3건은 모두 다른 날(3월 2일, 5일, 20일)에 나갔다 ${cnt('E1', 3, 'amount>=1000000')}`);
t('pay', `- 완료 6건은 한빛상사 3건, 누리테크 2건, 다온물류 1건이다 ${cnt('E1', 6, 'status=완료')}`);
t('pay', `- 완료 6건 = 자재비 3 + 외주비 2 + 운송비 1 ${cnt('E1', 6, 'status=완료')}`);
t('pay', `- 김도윤은 3건 중 2건이 완료, 1건이 보류다 ${cnt('E1', 3, 'payer=김도윤')}`);
t('pay', `- 처리자별로 김도윤이 3건(전체의 37.5%)으로 가장 많다 ${cnt('E1', 3, 'payer=김도윤')}`);
t('stock', `- 불일치 품목은 3개(SK-1002, SK-1004, SK-1005)다 [fact op=distinct src=E1 field=창고 value=3]`);

G('group-with-extras');
const BYPAYER = '[fact op=group src=E1 by=payer agg=sum:amount value="김도윤:4590000,이서연:765000,박지호:2810000,최유진:500000"]';
const BYSTATUS = '[fact op=group src=E1 by=status value="완료:6,보류:1,취소:1"]';
t('pay', `- 지급자별: 김도윤 4,590,000원(3건) · 이서연 765,000원(2건) · 박지호 2,810,000원(2건) · 최유진 500,000원(1건) ${BYPAYER}`);
t('pay', `- 지급자별: 김도윤 459만 원, 박지호 281만 원, 이서연 76만 5천 원, 최유진 50만 원 ${BYPAYER}`);
t('pay', `- 지급자별 합계는 김도윤 4,590,000원, 이서연 765,000원, 박지호 2,810,000원, 최유진 500,000원으로 총 8,665,000원이다 ${BYPAYER}`);
t('pay', `- 상태별: 완료 6건(75%), 보류 1건(12.5%), 취소 1건(12.5%) ${BYSTATUS}`);
t('pay', `- 상태별: 완료 6건, 보류 1건, 취소 1건 (총 8건) ${BYSTATUS}`);
t('pay', `- 상태는 완료 6건이 대부분이고 보류와 취소가 각 1건이다 ${BYSTATUS}`);
t('pay', `- 완료 비율은 75.0%(6/8)이다 ${BYSTATUS}`);
t('chat', '- 발신자별: 김도윤 4건(40%), 이서연 3건(30%), 박지호 2건(20%), 최유진 1건(10%) [fact op=group src=E1 by=sender value="김도윤:4,이서연:3,박지호:2,최유진:1"]');
t('stock', '- 창고별 전산수량: 1창고 336개, 2창고 1,580개, 3창고 58개로 총 1,974개 [fact op=group src=E1 by=창고 agg=sum:전산수량 value="1창고:336,2창고:1580,3창고:58"]');
t('stock', '- 창고별 전산수량 비중: 1창고 17.0%, 2창고 80.0%, 3창고 2.9% [fact op=group src=E1 by=창고 agg=sum:전산수량 value="1창고:336,2창고:1580,3창고:58"]');

G('share-of-earlier-total');
t('pay', `- 한빛상사 4,010,000원(전체의 46.3%) ${sum('E1', 'amount', 4010000, 'payee=한빛상사')}`, [TOTAL]);
t('pay', `- 누리테크 비중은 42.7%(3,700,000원)다 ${sum('E1', 'amount', 3700000, 'payee=누리테크')}`, [TOTAL]);
t('pay', `- 3번 한 건(2,750,000원)이 전체 금액의 31.7%를 차지한다 ${g('E1', 'id:3', 'amount', 2750000)}`, [TOTAL]);
t('pay', `- 한빛상사 4,010,000원(전체 8,665,000원의 46.3%) ${sum('E1', 'amount', 4010000, 'payee=한빛상사')}`, [TOTAL]);
t('pay', `- 보류·취소를 뺀 완료 금액은 5,600,000원으로, 총액보다 3,065,000원 적다 ${sum('E1', 'amount', 5600000, 'status=완료')}`, [TOTAL]);
t('db', '- 서울 비중은 57.1%(96,412,500원)다 [fact src=E1 key=region:서울 field=revenue value=96412500]', ['- 총매출 168,746,800원 [fact op=sum src=E1 field=revenue value=168746800 id=F1]']);
t('db', '- 부산은 23.8%(40,118,000원)다 [fact src=E1 key=region:부산 field=revenue value=40118000]', ['- 총매출 168,746,800원 [fact op=sum src=E1 field=revenue value=168746800 id=F1]']);
t('lat', '- /search 요청은 90,211건으로 전체의 80.1%다 [fact src=E1 key=endpoint:/search field=requests value=90211]', ['- 전체 요청 112,571건 [fact op=sum src=E1 field=requests value=112571]']);

G('ratio-of-inputs');
t('pay', `- 완료 금액은 전체의 64.6%다 ${sum('E1', 'amount', 5600000, 'status=완료')} ${sum('E1', 'amount', 8665000)}`);
t('pay', `- 완료 건수 비율은 75%다 ${cnt('E1', 6, 'status=완료')} ${cnt('E1', 8)}`);
t('lat', '- /search의 오류율은 0.23%다 [fact src=E1 key=endpoint:/search field=errors value=203] [fact src=E1 key=endpoint:/search field=requests value=90211]');
t('lat', '- /search의 오류율은 0.23%(203건/90,211건)다 [fact src=E1 key=endpoint:/search field=errors value=203] [fact src=E1 key=endpoint:/search field=requests value=90211]');
t('lat', '- /search의 오류율은 0.23%(203/90,211)다 [fact src=E1 key=endpoint:/search field=errors value=203] [fact src=E1 key=endpoint:/search field=requests value=90211]');
t('lat', '- 오류율: /login 0.09%, /search 0.23%, /pay 0.22% [fact src=E1 key=endpoint:/login field=errors value=17] [fact src=E1 key=endpoint:/search field=errors value=203] [fact src=E1 key=endpoint:/pay field=errors value=9]');
t('att', '- 이하늘의 이틀 평균 근무는 545분이다 [fact op=avg src=E1 field=minutes where="name=이하늘" value=545]');
t('att', '- 이하늘은 이틀 동안 1,090분(18시간 10분) 근무했다 [fact op=sum src=E1 field=minutes where="name=이하늘" value=1090]');
t('att', '- 문서진은 4월 1일 693분(11시간 33분) 근무했다 [fact src=E1 key=name:문서진 field=minutes value=693]');
t('att', '- 문서진은 4월 1일 11시간 33분 근무했다 [fact src=E1 key=name:문서진 field=minutes value=693]');

G('unit-conversion');
t('files', '- contract_v1.pdf의 크기는 482,113바이트(약 482KB)다 [fact src=E4 key=name:contract_v1.pdf field=size value=482113]');
t('files', '- contract_v1.pdf의 크기는 약 471KB(482,113바이트)다 [fact src=E4 key=name:contract_v1.pdf field=size value=482113]');
t('files', '- contract_v2.pdf is 498,220 bytes (about 498 kB) [fact src=E4 key=name:contract_v2.pdf field=size value=498220]');
t('files', '- contract_v2.pdf는 약 0.5MB(498,220바이트)다 [fact src=E4 key=name:contract_v2.pdf field=size value=498220]');
t('lat', '- /pay의 p95는 2,050ms(약 2.1초)다 [fact src=E1 key=endpoint:/pay field=p95(ms) value=2050 unit=ms]');
t('lat', '- /pay의 p95는 2,050ms(2.05초)로 가장 느리다 [fact src=E1 key=endpoint:/pay field=p95(ms) value=2050 unit=ms]');
t('lat', '- /search의 p95는 1.24초(1,240ms)다 [fact src=E1 key=endpoint:/search field=p95(ms) value=1240 unit=ms]');
t('lat', '- 요청은 /search가 약 9만 건(90,211건)으로 가장 많다 [fact src=E1 key=endpoint:/search field=requests value=90211]');

G('korean-amounts');
const won = (n) => `[fact src=E1 key=id:${n.id} field=amount value=${n.a}]`;
const A3 = won({ id: 3, a: 2750000 }), A5 = won({ id: 5, a: 315000 }), A7 = won({ id: 7, a: 1830000 }), A2 = won({ id: 2, a: 450000 });
t('pay', `- 3번 지급은 2백75만 원이다 ${A3}`);
t('pay', `- 3번 지급은 이백칠십오만 원(2,750,000원)이다 ${A3}`);
t('pay', `- 3번 지급은 2.75백만 원이다 ${A3}`);
t('pay', `- 3번 지급은 금 2,750,000원정이다 ${A3}`);
t('pay', `- 3번 지급은 ₩2,750,000이다 ${A3}`);
t('pay', `- 3번 지급은 2,750천원이다 ${A3}`);
t('pay', `- 3번 지급은 300만 원에 조금 못 미치는 275만 원이다 ${A3}`);
t('pay', `- 3번 지급은 275만 원으로 유일하게 200만 원을 넘는다 ${A3}`);
t('pay', `- 7번 지급은 약 180만 원이다 ${A7}`);
t('pay', `- 7번 지급은 180만 원대(1,830,000원)다 ${A7}`);
t('pay', `- 2번 지급은 45만 원으로 50만 원이 채 안 된다 ${A2}`);
t('pay', `- 5번 지급은 약 30만 원(315,000원)이다 ${A5}`);
t('pay', `- 5번 지급은 30만 원가량이다 ${A5}`);
t('db', '- 서울 매출은 9천641만 원 남짓이다 [fact src=E1 key=region:서울 field=revenue value=96412500]');
t('db', '- 서울 매출은 약 9천6백4십만 원이다 [fact src=E1 key=region:서울 field=revenue value=96412500]');
t('db', '- 서울 매출은 약 9,600만 원이다 [fact src=E1 key=region:서울 field=revenue value=96412500]');
t('db', '- 서울 매출은 약 0.96억 원이다 [fact src=E1 key=region:서울 field=revenue value=96412500]');
t('db', '- 결제 완료 금액은 약 1억 6천6백만 원이다 [fact src=E2 row=1 field=total value=166215300 where="status=paid"]');
t('db', '- 결제 완료 금액은 약 1억 6천만 원대(166,215,300원)다 [fact src=E2 row=1 field=total value=166215300 where="status=paid"]');
t('db', '- 결제 완료 금액은 약 1.66억 원이다 [fact src=E2 row=1 field=total value=166215300 where="status=paid"]');
t('db', '- 결제 완료 금액은 1억 6,621만 5,300원이다 [fact src=E2 row=1 field=total value=166215300 where="status=paid"]');
t('db', '- 결제 완료 금액은 1억 6천621만 5천300원이다 [fact src=E2 row=1 field=total value=166215300 where="status=paid"]');
t('db', '- 부산 매출은 약 4천만 원이다 [fact src=E1 key=region:부산 field=revenue value=40118000]');
t('db', '- 부산 매출은 4천11만 8천 원이다 [fact src=E1 key=region:부산 field=revenue value=40118000]');
t('db', '- 대구 매출은 2천만 원에 조금 못 미친다(19,875,400원) [fact src=E1 key=region:대구 field=revenue value=19875400]');

G('chat-amount-in-digits');
t('chat', `- 김도윤은 한빛상사에 1,200,000원을 보냈다고 했다 ${c('E1', 5, 'text', '한빛상사 1차 대금 120만 원 보냈습니다')}`);
t('chat', `- 이서연은 견적서에 2,570,000원으로 적혀 있다고 했다 ${c('E1', 9, 'text', '누리테크 견적서에 257만 원으로 되어 있는데 맞나요?')}`);
t('chat', `- 김도윤은 2,750,000원으로 합의했다고 했다 ${c('E1', 10, 'sender', '김도윤')}`);
t('chat', `- 최유진은 500,000원 송금을 마쳤다고 알렸다 ${c('E2', 9, 'text', '누리테크 50만원 송금 완료했습니다')}`);

G('ellipsis');
t('chat', `- 이서연: "합의서 아직 못 받았습니다. … 보류로 두겠습니다" ${c('E1', 14, 'text', '합의서 아직 못 받았습니다', 'has')}`);
t('chat', `- 이서연: "합의서 아직 못 받았습니다. (중략) 보류로 두겠습니다" ${c('E1', 14, 'text', '합의서 아직 못 받았습니다', 'has')}`);
t('chat', `- 이서연: "합의서 아직 못 받았습니다..." ${c('E1', 14, 'text', '합의서 아직 못 받았습니다', 'has')}`);
t('chat', `- 이서연: "...받기 전까지는 보류로 두겠습니다" ${c('E1', 14, 'text', '받기 전까지는 보류로 두겠습니다', 'has')}`);
t('chat', `- 이서연: "합의서 아직 못 받았습니다."라고 적었다 ${c('E1', 14, 'text', '합의서 아직 못 받았습니다', 'has')}`);
t('wa', `- Joon Park: "Customs asks for ... deposit" ${c('E1', 4, 'text', 'Customs asks for', 'has')}`);
t('wa', `- Marta Silva: "I can pay it tomorrow…" ${c('E1', 5, 'text', 'I can pay it tomorrow', 'has')}`);

G('quote-form');
t('chat', `- 김도윤이 「추가 작업분 포함해서 275만 원으로 합의했어요」라고 했다 ${c('E1', 10, 'text', '추가 작업분 포함해서 275만 원으로 합의했어요')}`);
t('chat', `- 김도윤이 '추가 작업분'을 포함해 '275만 원'으로 합의했다고 했다 ${c('E1', 10, 'text', '추가 작업분 포함해서 275만 원으로 합의했어요')}`);
t('chat', `- 김도윤이 "추가 작업분 포함해서 275만원으로 합의했어요"라고 했다 ${c('E1', 10, 'text', '추가 작업분 포함해서 275만 원으로 합의했어요')}`);
t('chat', `- 이서연은 "감사합니다 :)"라고 답했다 ${c('E2', 10, 'text', '감사합니다 :)')}`);
t('chat', `- 이서연의 질문은 "맞나요?"로 끝난다 ${c('E1', 9, 'text', '맞나요?', 'has')}`);
t('chat', `- 최유진의 "사유가 뭔가요?"에 이서연은 "배송지가 잘못 적혔어요"라고 답했다 ${c('E2', 7, 'text', '배송지가 잘못 적혔어요', 'has')}`);
t('chat', `- 이른바 '보류' 처리는 이서연이 정했다 ${c('E1', 14, 'text', '보류로 두겠습니다', 'has')}`);
t('chat', `- 이서연이 말한 "합의서"는 자료에 없다 ${c('E1', 14, 'text', '합의서 아직 못 받았습니다', 'has')}`);
t('chat', `- '추가 작업분'이 무엇인지는 대화에 나오지 않는다 ${c('E1', 10, 'text', '추가 작업분', 'has')}`);

G('indirect-speech');
t('chat', `- 이서연은 다온물류 건은 취소했다고 알렸다 ${c('E2', 5, 'text', '건은 취소했습니다', 'has')}`);
t('chat', `- 박지호는 확인했다고 답했다 ${c('E1', 6, 'text', '확인했습니다', 'has')}`);
t('chat', `- 최유진은 송금 완료했다고 알렸다 ${c('E2', 9, 'text', '송금 완료했습니다', 'has')}`);
t('chat', `- 김도윤은 내일 드리겠다고 했다 ${c('E1', 12, 'text', '내일 드리겠습니다')}`);
t('chat', `- 이서연은 합의서 아직 못 받았다고 적었다 ${c('E1', 14, 'text', '합의서 아직 못 받았습니다', 'has')}`);
t('chat', `- 이서연은 받기 전까지는 보류로 두겠다고 했다 ${c('E1', 14, 'text', '받기 전까지는 보류로 두겠습니다', 'has')}`);
t('chat', `- 이서연은 배송지가 잘못 적혔다고 설명했다 ${c('E2', 7, 'text', '배송지가 잘못 적혔어요', 'has')}`);
t('chat', `- 이서연은 다시 견적을 받기로 했다고 했다 ${c('E2', 7, 'text', '다시 견적 받기로 했습니다', 'has')}`);
t('chat', `- 김도윤은 알겠다고 답했다 ${c('E1', 15, 'text', '네 알겠습니다')}`);

G('sibling-names');
t('files', `- contract_v2.pdf는 v1과 해시가 다르다 ${g('E1', 'file:contract_v1.pdf', 'digest', '3f1c0a9b7d5e2f4486c1b0a3d9e8f7061524334251607f8e9dacbb01c2d3e4f5')} ${g('E1', 'file:contract_v2.pdf', 'digest', '9ab47c1de02f3385b6a7c8d9e0f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3')}`);
t('files', `- contract_v1·v2.pdf의 크기는 각각 482,113바이트와 498,220바이트다 [fact src=E4 key=name:contract_v1.pdf field=size value=482113] [fact src=E4 key=name:contract_v2.pdf field=size value=498220]`);
t('stock', `- SK-1002는 전산 96개, 실사 91개로 5개 부족하다 [fact src=E1 key=품목코드:SK-1002 field=실사수량 value=91]`);
t('stock', `- SK-1002와 1005는 실사가 전산보다 적다 [fact src=E1 key=품목코드:SK-1002 field=실사수량 value=91] [fact src=E1 key=품목코드:SK-1005 field=실사수량 value=0]`);
t('stock', `- SK-1005는 전산상 58개인데 실사에서는 하나도 없었다 [fact src=E1 key=품목코드:SK-1005 field=실사수량 value=0]`);
t('stock', `- SK-1004는 실사가 342개로 전산(330개)보다 12개 많다 [fact src=E1 key=품목코드:SK-1004 field=실사수량 value=342]`);
t('pay', `- HB-2603-04와 달리 HB-2603-11은 지급액과 5만 원 차이가 난다 ${g('E2', 'invoice_no:HB-2603-11', 'amount', 1880000)} ${g('E1', 'id:7', 'amount', 1830000)}`);

G('clock-spoken');
t('chat', `- 김도윤은 3월 5일 오후 3시 44분에 답했다 ${c('E1', 10, 'time', '오후 3:44')}`);
t('chat', `- 이서연은 3월 12일 오후 6시 25분에 알렸다 ${c('E2', 5, 'time', '오후 6:25')}`);
t('chat', `- 이서연은 3월 12일 18시 25분에 알렸다 ${c('E2', 5, 'time', '오후 6:25')}`);
t('chat', `- 이서연은 3월 27일 오후 5시 1분에 감사 인사를 남겼다 ${c('E2', 10, 'time', '오후 5:01')}`);
t('pay', `- 6번 지급은 3월 16일 오전 8시 55분에 이뤄졌다 ${g('E1', 'id:6', 'paid_at', '2026-03-16 08:55')}`);
t('pay', `- 4번 지급은 3월 9일 오전 10시 5분에 이뤄졌다 ${g('E1', 'id:4', 'paid_at', '2026-03-09 10:05')}`);
t('pay', `- 5번 지급은 3월 12일 저녁 6시 21분에 등록되었다 ${g('E1', 'id:5', 'paid_at', '2026-03-12 18:21')}`);
t('pay', `- 5번 지급은 3월 12일(목) 18:21에 등록되었다 ${g('E1', 'id:5', 'paid_at', '2026-03-12 18:21')}`);
t('pay', `- 5번 지급은 3월 12일 오후 6시가 넘어 등록되었다 ${g('E1', 'id:5', 'paid_at', '2026-03-12 18:21')}`);
t('log', `- dev_lee는 한국 시간 3월 15일 0시 42분에 내려받았다 [fact src=E1 row=4 field=ts value=2026-03-14T15:42:18Z]`);
t('log', `- hr_kim은 한국 시간 3월 14일 오전 9시 12분에 내려받았다 [fact src=E1 row=2 field=ts value=2026-03-14T00:12:41Z]`);

G('zones');
const Z = (row, v) => `[fact src=E1 row=${row} field=ts value=${v}]`;
t('log', `- hr_kim의 내려받기는 09:12:41(UTC 00:12:41)이다 ${Z(2, '2026-03-14T00:12:41Z')}`);
t('log', `- hr_kim의 내려받기는 2026-03-14 09:12:41(UTC 00:12:41)에 있었다 ${Z(2, '2026-03-14T00:12:41Z')}`);
t('log', `- hr_kim의 내려받기는 2026-03-14 09:12:41 KST (00:12:41 UTC)에 있었다 ${Z(2, '2026-03-14T00:12:41Z')}`);
t('log', `- hr_kim의 삭제: 2026-03-15 11:03:09 KST(= 02:03:09Z) ${Z(5, '2026-03-15T02:03:09Z')}`);
t('log', `- hr_kim의 삭제: 한국 시간 2026-03-15 11:03:09, UTC 2026-03-15 02:03:09 ${Z(5, '2026-03-15T02:03:09Z')}`);
t('log', `- 삭제 시각(UTC → KST): 02:03:09 → 11:03:09 ${Z(5, '2026-03-15T02:03:09Z')}`);
t('log', `- 삭제 시각은 UTC 기준 02:03:09, KST로 바꾸면 11:03:09이다 ${Z(5, '2026-03-15T02:03:09Z')}`);
t('log', `- dev_lee 접속은 UTC로는 3월 14일이지만 한국 시간으로는 3월 15일 00:30이다 ${Z(3, '2026-03-14T15:30:00Z')}`);
t('log', `- UTC에 9시간을 더하면 dev_lee 접속은 3월 15일 00:30이다 ${Z(3, '2026-03-14T15:30:00Z')}`);
t('log', `- dev_lee logged in at 15:30 UTC (00:30 KST the next day) ${Z(3, '2026-03-14T15:30:00Z')}`);
t('log', `- dev_lee logged in at 2026-03-14 15:30:00 UTC, i.e. 2026-03-15 00:30:00 in Seoul ${Z(3, '2026-03-14T15:30:00Z')}`);

G('time-span');
t('pay', `- 1번 청구서 발행(3월 1일)에서 지급(3월 2일)까지 하루 걸렸다 ${g('E2', 'paid_id:1', 'issued', '2026-03-01')} ${g('E1', 'id:1', 'paid_at', '2026-03-02 09:14')}`);
t('att', `- 정다온은 4월 1일 09:12에 출근해 12분 늦었다 [fact src=E1 row=3 field=clock_in value=09:12]`);
t('att', `- 문서진은 08:58 출근, 20:31 퇴근으로 11시간 33분 머물렀다 [fact src=E1 row=4 field=clock_in value=08:58] [fact src=E1 row=4 field=clock_out value=20:31]`);
t('chat', `- 견적 질문(15:12)에서 답변(15:44)까지 32분 [fact src=E1 row=10 field=at value="2026-03-05 15:44" id=F1] [fact src=E1 row=9 field=at value="2026-03-05 15:12" id=F2] [fact op=diff of=F1,F2 unit=min value=32]`);
t('chat', `- 합의서를 "내일" 준다던 3월 5일 15:58부터 이서연이 못 받았다고 한 3월 6일 10:15까지 18시간 17분이 지났다 ${c('E1', 12, 'time', '오후 3:58')} ${c('E1', 14, 'time', '오전 10:15')}`);
t('pay', `- 첫 지급(3월 2일)과 마지막 지급(3월 27일) 사이는 25일이다 [fact op=min src=E1 field=paid_at value="2026-03-02 09:14"] [fact op=max src=E1 field=paid_at value="2026-03-27 16:48"]`);
t('files', `- 촬영 하루 뒤인 3월 18일 20:58에 수정되었다 [fact src=E2 key=name:"Modify Date" field=value value="2026:03:18 20:58:02"]`);

G('english-dates');
t('pay', `- Payment 7 was made on March 20, 2026 at 13:30 ${g('E1', 'id:7', 'paid_at', '2026-03-20 13:30')}`);
t('pay', `- Payment 6 (16 March 2026, 08:55) went to 다온물류 ${g('E1', 'id:6', 'payee', '다온물류')}`);
t('pay', `- Payment 6 of KRW 640,000 was made on Mar 16 ${g('E1', 'id:6', 'amount', 640000)}`);
t('pay', `- Payment 4 of KRW 980,000 was made on March 9th, 2026 ${g('E1', 'id:4', 'amount', 980000)}`);
t('pay', `- The first payment was on 2 March 2026 [fact op=min src=E1 field=paid_at value="2026-03-02 09:14"]`);
t('db', '- Seoul revenue was KRW 96.4 million [fact src=E1 key=region:서울 field=revenue value=96412500]');
t('db', '- Seoul revenue was about 96.4 million won (96,412,500) [fact src=E1 key=region:서울 field=revenue value=96412500]');
t('db', '- Seoul revenue was approximately ₩96.4M [fact src=E1 key=region:서울 field=revenue value=96412500]');
t('lat', '- /search served about 90k requests [fact src=E1 key=endpoint:/search field=requests value=90211]');

G('ctime-dates');
t('files', '- contract_copy.pdf의 수정 시각은 3월 7일 10:11이다 [fact src=E4 key=name:contract_copy.pdf field=date value="Mar 7 10:11"]');
t('files', '- contract_v1.pdf는 3월 6일 09:03에 마지막으로 바뀌었다 [fact src=E4 key=name:contract_v1.pdf field=date value="Mar 6 09:03"]');
t('files', '- contract_v1.pdf의 수정 시각은 2026-03-06 09:03:45(KST)이다 [fact src=E3 key=name:ModDate field=value value="Fri Mar 6 09:03:45 2026 KST"]');
t('files', '- contract_v1.pdf의 ModDate는 2026년 3월 6일 금요일 09:03:45이다 [fact src=E3 key=name:ModDate field=value has="Mar 6 09:03:45 2026"]');
t('files', '- contract_v1.pdf was last modified on Mar 6, 2026 at 09:03:45 KST [fact src=E3 key=name:ModDate field=value value="Fri Mar 6 09:03:45 2026 KST"]');
t('statf', '- contract_v1.pdf의 수정 시각은 2026-03-06 09:03:45이다 [fact src=E1 key=name:Modify field=value value="Fri Mar 6 09:03:45 2026"]');

G('rank');
t('db', '- 부산은 매출 2위(40,118,000원)다 [fact src=E1 key=region:부산 field=revenue value=40118000]');
t('db', '- 매출 3위는 대구(19,875,400원)다 [fact src=E1 key=region:대구 field=revenue value=19875400]');
t('db', '- 광주는 4개 지역 중 매출이 가장 적다(12,340,900원) [fact op=min src=E1 field=revenue value=12340900]');
t('db', '- 매출 최하위는 광주로 12,340,900원이다 [fact op=rank src=E1 by=revenue n=1 field=revenue value=12340900]');
t('db', '- 매출은 서울 > 부산 > 대구 > 광주 순이다 [fact op=rank src=E1 by=revenue order=desc n=1 field=region value=서울]');
t('db', '- 매출 1위는 서울, 2위는 부산이다 [fact op=rank src=E1 by=revenue order=desc n=1 field=region value=서울] [fact op=rank src=E1 by=revenue order=desc n=2 field=region value=부산]');
t('lat', '- p95가 가장 느린 곳은 /pay(2,050ms), 다음은 /search(1,240ms)다 [fact op=max src=E1 field=p95(ms) value=2050]');
t('stock', '- 차이가 가장 큰 품목은 SK-1005(전산 58, 실사 0)다 [fact src=E1 key=품목코드:SK-1005 field=실사수량 value=0]');

G('line-count');
t('grep', '- payments.csv는 전체 9행(머리글 제외 8행)이다 [fact src=E4 key=file:payments.csv field=count value=9]');
t('grep', '- invoices.csv는 8줄이고, 머리글을 빼면 자료는 7줄이다 [fact src=E4 key=file:invoices.csv field=count value=8]');
t('grep', '- 두 파일은 9줄과 8줄로 1줄 차이다 [fact src=E4 key=file:payments.csv field=count value=9] [fact src=E4 key=file:invoices.csv field=count value=8]');
t('paycat', `- payments.csv의 자료는 8행이다 ${cnt('E1', 8)}`);
t('paycat', `- payments.csv의 자료는 머리글을 뺀 2~9행, 모두 8행이다 ${cnt('E1', 8)}`);
t('head', '- payments.csv는 9줄이며 앞 4줄만 열어 보았다 [fact src=E2 row=1 field=count value=9]');
t('head', '- 앞부분만 보았으므로 전체 합계는 확인하지 못했다. 1번 지급은 1,200,000원이다 [fact src=E1 key=id:1 field=amount value=1200000]');

G('products');
t('items', '- 토너는 89,000원씩 4개로 356,000원이다 [fact src=E1 key=item:토너 field=line_total value=356000]');
t('items', '- 의자 6개 × 132,000원 = 792,000원 [fact src=E1 key=item:의자 field=line_total value=792000]');
t('items', '- 볼펜 100개를 샀다면 35,000원이었을 것이다(실제 120개 42,000원) [fact src=E1 key=item:볼펜 field=line_total value=42000]');
t('items', '- 구매 합계 1,557,500원 중 의자가 50.9%다 [fact op=sum src=E1 field=line_total value=1557500]');
t('items', '- 부가세 10%를 더하면 1,713,250원이다(합계 1,557,500원) [fact op=sum src=E1 field=line_total value=1557500]');
t('items', '- 구매 합계 1,557,500원(부가세 별도) [fact op=sum src=E1 field=line_total value=1557500]');
t('items', '- 품목은 4종, 수량 합계는 145개다 [fact op=count src=E1 value=4] [fact op=sum src=E1 field=qty value=145]');
t('items', '- A4용지는 15개 367,500원(단가 24,500원)이다 [fact src=E1 key=item:A4용지 field=line_total value=367500]');

G('contrast-names');
t('pay', `- 자재비는 한빛상사에만 나갔고 누리테크와 다온물류에는 없다 ${cnt('E1', 3, 'category=자재비', 'payee=한빛상사')}`);
t('pay', `- 완료는 6건이고 나머지는 보류와 취소다 ${cnt('E1', 6, 'status=완료')}`);
t('pay', `- 완료 6건(보류·취소 제외) ${cnt('E1', 6, 'status=완료')}`);
t('pay', `- 취소를 제외한 지급은 7건이다 ${cnt('E1', 7, 'status!=취소')}`);
t('pay', `- 외주비 지급 3건은 모두 누리테크로, 한빛상사나 다온물류는 없다 ${cnt('E1', 3, 'category=외주비')}`);
t('pay', `- 최유진은 1건으로 김도윤(3건)보다 적다 ${cnt('E1', 1, 'payer=최유진')} ${cnt('E1', 3, 'payer=김도윤')}`);
t('pay', `- 박지호의 지급 2건은 모두 한빛상사 앞이다 ${cnt('E1', 2, 'payer=박지호')}`);
t('log', `- 삭제는 hr_kim만 했고 dev_lee는 하지 않았다 ${cnt('E1', 1, 'action=delete')}`);
t('log', `- hr_kim의 기록은 3건(login, download, delete)이다 ${cnt('E1', 3, 'user=hr_kim')}`);
t('chat', `- 3월 2일 대화는 김도윤과 박지호만 했다(3건) ${cnt('E1', 3, 'date=2026-03-02')}`);
t('chat', `- 운영팀 방에는 김도윤과 박지호의 메시지가 없다 ${abs('E2', 'sender=김도윤')} ${abs('E2', 'sender=박지호')}`);
t('chat', `- 운영팀 방에서는 이서연과 최유진만 말했다 [fact op=distinct src=E2 field=sender value=2]`);

G('period-bounds');
t('pay', `- 3월 15일까지 지급은 5건이다 ${cnt('E1', 5, 'paid_at<2026-03-16 00:00')}`);
t('pay', `- 3월 후반(16~31일) 지급은 3건이다 ${cnt('E1', 3, 'paid_at>=2026-03-16 00:00')}`);
t('pay', `- 3월 16일부터 31일까지 지급은 3건이다 ${cnt('E1', 3, 'paid_at>=2026-03-16 00:00')}`);
t('pay', `- 2026-03-01~2026-03-31 기간의 지급은 8건이다 ${cnt('E1', 8, 'paid_at>=2026-03-01 00:00', 'paid_at<2026-04-01 00:00')}`);
t('pay', `- 2026년 3월 1일부터 31일까지 지급은 8건이다 ${cnt('E1', 8, 'paid_at>=2026-03-01 00:00', 'paid_at<2026-04-01 00:00')}`);
t('pay', `- 셋째 주(3월 16일~22일) 지급은 2건이다 ${cnt('E1', 2, 'paid_at>=2026-03-16 00:00', 'paid_at<2026-03-23 00:00')}`);
t('pay', `- 2026-03-01~2026-03-31 기간의 지급은 8건이다 ${cnt('E1', 8)}`, [], '2026-03-01~2026-03-31 지급 내역을 조사해 주세요');

G('mixed-year-dates');
t('pay', `- 청구서는 2026-03-19에 발행되었고 지급은 3월 20일 13:30에 이뤄졌다 ${g('E2', 'paid_id:7', 'issued', '2026-03-19')} ${g('E1', 'id:7', 'paid_at', '2026-03-20 13:30')}`);
t('pay', `- 7번 지급일은 3월 20일이고 청구서 발행일은 2026-03-19이다 ${g('E1', 'id:7', 'paid_at', '2026-03-20 13:30')}`);
t('chat', `- 2026-03-05의 합의 언급 뒤 3월 6일 10:15에 이서연이 못 받았다고 적었다 ${c('E1', 14, 'at', '2026-03-06 10:15')}`);

G('partial-and-reread');
t('part', `- 7번 지급은 1,830,000원이다 ${g('E2', 'id:7', 'amount', 1830000)}`);
t('part', `- 파일을 두 번에 나눠 읽었다: 1번 1,200,000원 ${g('E1', 'id:1', 'amount', 1200000)}, 8번 500,000원 ${g('E2', 'id:8', 'amount', 500000)}`);
t('part', `- 두 구간을 합친 전체 8건을 읽었다: 4건 ${g('E1', 'id:4', 'status', '완료')} ${g('E2', 'id:8', 'status', '완료')}`);
t('reread', `- 3번 지급은 2,750,000원이다 ${g('E1', 'id:3', 'amount', 2750000)}`);
t('reread', `- 3번 지급은 2,750,000원이다 ${g('payments.csv', 'id:3', 'amount', 2750000)}`);
t('revised', `- 3번 지급액이 이전 자료 2,570,000원에서 2,750,000원으로 바뀌었다 ${g('E1', 'id:3', 'amount', 2570000)} ${g('E2', 'id:3', 'amount', 2750000)}`);
t('revised', `- 두 자료의 차이는 3번 한 건뿐이며 180,000원 늘었다 ${g('E1', 'id:3', 'amount', 2570000, ' id=F1')} ${g('E2', 'id:3', 'amount', 2750000, ' id=F2')} [fact op=diff of=F2,F1 value=180000]`);
t('head', `- 앞 3건 가운데 가장 큰 금액은 3번 2,750,000원이다(파일 전체를 본 것은 아니다) ${g('E1', 'id:3', 'amount', 2750000)}`);
t('head', `- 3번 지급은 2,750,000원이다. 뒷부분은 읽지 못해 전체 건수는 확인하지 못했다 ${g('E1', 'id:3', 'amount', 2750000)}`);
t('list', `- 다온물류 지급은 5번 315,000원, 6번 640,000원 두 건이다 ${g('E1', 'id:5', 'amount', 315000)} ${g('E1', 'id:6', 'amount', 640000)}`);
t('list', `- 다온물류로 나간 전체 금액은 955,000원이다 ${sum('E1', 'amount', 955000, 'payee=다온물류')}`);
t('list', `- 다온물류 지급 2건 중 1건은 이서연, 1건은 김도윤이 처리했다 ${cnt('E1', 2, 'payee=다온물류')}`);

G('sql-shapes');
t('two', '- 지급은 8건, 합계 8,665,000원 [fact src=E1.1 row=1 field=n value=8] [fact src=E1.1 row=1 field=total value=8665000]');
t('two', '- 한빛상사가 4,010,000원으로 전체 8,665,000원의 46.3%다 [fact src=E1.2 key=payee:한빛상사 field=s value=4010000]');
t('two', '- 수취인은 3곳이며 다온물류가 955,000원으로 가장 적다 [fact op=min src=E1.2 field=s value=955000]');
t('mysql', '- 완료 6건 5,600,000원, 보류 1건 2,750,000원, 취소 1건 315,000원 [fact op=group src=E1 by=status agg=sum:cnt value="완료:6,보류:1,취소:1"]');
t('mysql', '- 완료 상태는 6건, 5,600,000원이다 [fact src=E1 key=status:완료 field=cnt value=6]');
t('mysql', '- 완료 상태가 전체 8건 중 6건이다 [fact src=E1 key=status:완료 field=cnt value=6]');
t('psql', '- 김도윤이 3건으로 가장 많고, 이서연과 박지호가 2건씩이다 [fact src=E1 key=payer:김도윤 field=cnt value=3]');
t('psql', '- 네 사람이 모두 8건을 처리했다 [fact op=sum src=E1 field=cnt value=8]');

G('grep-files');
t('grepn', `- payments.csv 8행에서 한빛상사 지급 1,830,000원을 확인했다 [fact src=E1 row=8 field=line has="payments.csv:8:7,2026-03-20 13:30,박지호,한빛상사,1830000"]`);
t('grepn', `- \`invoices.csv:8\` — HB-2603-11, 1,880,000원 [fact src=E1 row=6 field=line has="HB-2603-11,2026-03-19,한빛상사,1880000"]`);
t('grepn', `- '한빛상사'는 6줄(지급 3줄, 청구서 3줄)에 나온다 [fact op=count src=E1 where="line~한빛상사" value=6]`);
t('grepn', `- '한빛상사'는 두 파일에서 3건씩 모두 6건 나온다 [fact op=count src=E1 where="line~한빛상사" value=6]`);

G('verdicts');
t('files', '- contract_v1.pdf와 contract_copy.pdf의 SHA-256이 일치하므로 두 파일의 내용은 같다.');
t('files', '- 해시가 같다는 것은 두 파일의 바이트가 같다는 뜻일 뿐, 어느 쪽이 원본인지는 말해 주지 않는다.');
t('files', '- 사진에 편집 프로그램 흔적이 있으나 내용이 바뀌었는지는 이 자료로 확인할 수 없다.');
t('files', '- Photoshop으로 저장된 기록이 있어 편집되었을 가능성이 있다. 무엇이 바뀌었는지는 알 수 없다.');
t('files', '- 사진이 조작되었다는 증거는 찾지 못했다. 조작되지 않았다는 증거도 아니다.');
t('files', '- 결론: 조작 여부 판단 보류. 원본 파일을 받아 다시 비교해야 한다.');
t('files', '- 수정 시각이 촬영 시각보다 늦으므로 촬영 후 한 번 이상 저장된 것으로 보인다.');
t('files', '- contract_v2.pdf는 contract_v1.pdf와 크기와 해시가 모두 다르다. 내용이 수정된 판으로 추정된다.');
t('files', '- 의뢰인은 "사진이 조작되었다"고 주장한다.');
t('files', '- 의뢰인의 주장: 사진이 조작되었다. 확인 결과: 자료만으로는 판단할 수 없다.');
t('files', '- "조작되었다"는 주장을 뒷받침하는 기록은 없다.');
t('files', '- 원본이 아닌 사본(contract_copy.pdf)을 함께 받았다.');
t('files', '- 저장된 파일이 원본이라고 볼 근거가 부족하다.');
t('files', '- 파일 이름에 "원본"이라고 적혀 있을 뿐이다.');
t('files', '- 사진이 편집되었다면 Modify Date가 바뀐다.');
t('files', '- 만약 문서가 위조되었다 해도 이 기록에는 드러나지 않는다.');
t('files', '- The two PDFs are identical byte for byte; which one came first is not known.');
t('files', '- The photo was last saved by Adobe Photoshop, which does not by itself show manipulation.');
t('statf', '- contract_v1.pdf와 contract_copy.pdf의 MD5가 같아 두 파일은 동일하다.');
t('statf', '- cmp 결과 contract_v1.pdf와 contract_v2.pdf는 내용이 다르다(1,021번째 바이트부터).');
t('statf', '- diff 결과 contract_v1.pdf와 contract_copy.pdf는 차이가 없어 내용이 같다.');
t('pay', '- 지급 내역이 조작되었다고 볼 자료는 없다.');
t('pay', '- 청구서와 지급 금액은 5건이 같고 2건이 다르다.');

G('scope-words');
t('pay', `- 모든 지급이 3월에 이뤄졌다(8건) ${cnt('E1', 8, 'paid_at~2026-03')}`);
t('pay', `- 보류는 유일하게 3번 건이다 ${cnt('E1', 1, 'status=보류')}`);
t('mix', `- 지급 3번을 두고 세 자료(지급 내역, 청구서, 대화)가 모두 다르지는 않다: 지급과 대화는 275만 원 ${g('E1', 'id:3', 'amount', 2750000)} ${c('E3', 10, 'text', '275만 원', 'has')}`);
t('mix', `- 네 개 파일을 모두 읽었고, 지급 내역은 8건이다 ${cnt('E1', 8)}`);
t('mix', `- 대화 전체에서 '환불'은 나오지 않는다 ${abs('E3,E4', 'text~환불')}`);
t('mix', `- 자료 전체를 보면 지급 건수는 8건이다 ${cnt('E1', 8)}`);
t('mix', `- 두 대화방 모두 3월 27일 이후 메시지가 없다 ${abs('E3,E4', 'date>=2026-03-28')}`);
t('mix', `- 청구서 7건 전부 지급 번호가 적혀 있다 ${cnt('E2', 7, 'paid_id>=1')}`);
t('db', `- 결제 완료 주문은 모두 2,392건이다 [fact src=E2 row=1 field=n value=2392 where="status=paid"]`);

G('list-totals');
const li = (n, v, w) => `- ${n}: ${v}건 ${cnt('E1', v, w)}`;
const three = [li('완료', 6, 'status=완료'), li('보류', 1, 'status=보류'), li('취소', 1, 'status=취소')];
t('pay', '- 합계: 8건', three);
t('pay', '- 합계 8건(완료 6건 포함)', three);
t('pay', '- 합계: 8건 중 미완료 2건', three);
t('pay', '- 총계: 8건, 8,665,000원', three);
t('pay', '- 합계: 8건 (청구서는 7건)', three);
const won3 = [['자재비', 3, 4010000], ['외주비', 3, 3700000], ['운송비', 2, 955000]].map(([n, k, a]) => `- ${n}: ${k}건, ${a.toLocaleString('en-US')}원 ${cnt('E1', k, `category=${n}`)} ${sum('E1', 'amount', a, `category=${n}`)}`);
t('pay', '- 합계: 8건, 8,665,000원', won3);
t('pay', '- 합계: 8건, 약 867만 원', won3);
t('pay', '- 합계: 8건, 866만 5천 원', won3);
t('pay', '- **합계**: 총 8건 / 8,665,000원', won3);
t('pay', '- 합계(취소 1건 제외): 7건', won3);
t('pay', '- 합계: 8건 (자재비 3건 + 외주비 3건 + 운송비 2건)', won3);

G('tables');
const HEAD = ['| 번호 | 일시 | 지급자 | 수취인 | 금액 | 상태 |', '|---:|---|---|---|---:|---|'];
const COLS = 'cols=id,paid_at,payer,payee,amount,status';
const body = PAY.trim().split('\n').slice(1).map((r) => r.split(','));
const rowOf = (f) => (r) => `| ${f(r).join(' | ')} |`;
const plain = body.map(rowOf((r) => [r[0], r[1], r[2], r[3], `${Number(r[4]).toLocaleString('en-US')}원`, r[6]]));
const M = `[fact-table src=E1 ${COLS}]`;
const table = (rows, m = M) => [m, ...HEAD, ...rows];
t('pay', '', table(plain));
t('pay', '', table([...plain, '| 합계 | | | | 8,665,000원 | |']));
t('pay', '', table([...plain, '| **합계** | 8건 | | | **8,665,000원** | |']));
t('pay', '', table([...plain, '| 합계 | - | - | - | 866만 5천 원 | - |']));
t('pay', '', table([...plain, '| 계 | | | | 8,665,000원 | |']));
t('pay', '', table([...plain, '| 합계(8건) | | | | 8,665,000원 | |']));
t('pay', '', table(body.map(rowOf((r) => [r[0], r[1].slice(5), r[2], r[3], `₩${Number(r[4]).toLocaleString('en-US')}`, r[6]]))));
t('pay', '', table(body.map(rowOf((r) => [r[0], r[1].slice(5).replace('-', '/'), r[2], r[3], Number(r[4]).toLocaleString('en-US'), r[6]]))));
t('pay', '', table(body.map(rowOf((r) => [r[0], r[1].slice(0, 10), r[2], r[3], Number(r[4]).toLocaleString('en-US'), r[6]]))));
t('pay', '', table(body.map(rowOf((r) => [r[0], `${Number(r[1].slice(5, 7))}월 ${Number(r[1].slice(8, 10))}일 ${r[1].slice(11)}`, r[2], r[3], Number(r[4]).toLocaleString('en-US'), r[6]]))));
t('pay', '', table(body.map(rowOf((r) => [`${r[0]}번`, r[1], r[2], r[3], Number(r[4]).toLocaleString('en-US'), r[6]]))));
t('pay', '', table(body.map(rowOf((r) => [`#${r[0]}`, r[1], r[2], r[3], Number(r[4]).toLocaleString('en-US'), `**${r[6]}**`]))));
t('pay', '', table(body.map(rowOf((r) => [r[0], r[1], r[2], r[3], `${Number(r[4]) / 10000}만 원`, r[6]]))));
t('pay', '', table(body.map(rowOf((r) => [r[0], r[1], r[2], r[3], Number(r[4]).toLocaleString('en-US'), r[6] === '완료' ? '\u2705 완료' : `\u26a0\ufe0f ${r[6]}`]))));
t('pay', '', table(body.filter((r) => r[6] === '완료').map(rowOf((r) => [r[0], r[1], r[2], r[3], Number(r[4]).toLocaleString('en-US'), r[6]])), `[fact-table src=E1 where="status=완료" ${COLS}]`));
t('pay', '', table(body.slice(0, 3).map(rowOf((r) => [r[0], r[1], r[2], r[3], Number(r[4]).toLocaleString('en-US'), r[6]])), `[fact-table src=E1 rows=1-3 ${COLS}]`));
const cellRows = (line) => ['| 항목 | 값 |', '|---|---|', line];
t('pay', '', cellRows(`| 총 지급액 | 8,665,000원 ${sum('E1', 'amount', 8665000)} |`));
t('pay', '', cellRows(`| 3번 지급 | 2,750,000원(청구 2,570,000원, +180,000원) ${g('E1', 'id:3', 'amount', 2750000)} |`));
t('pay', '', cellRows(`| 완료율 | 75.0%(6/8) ${cnt('E1', 6, 'status=완료')} |`));
t('pay', '', cellRows(`| 완료 | 6건 | 75.0% ${cnt('E1', 6, 'status=완료')} |`));
t('pay', '', cellRows(`| 3 | 2026-03-05 | 김도윤 | 2,750,000 | 2,570,000 | +180,000 | ${g('E1', 'id:3', 'amount', 2750000)} ${g('E2', 'paid_id:3', 'amount', 2570000)} |`));
t('pay', '', cellRows(`| 7 | 2026-03-20 | 박지호 | 1,830,000 | 1,880,000 | -50,000 | ${g('E1', 'id:7', 'amount', 1830000)} ${g('E2', 'paid_id:7', 'amount', 1880000)} |`));
t('pay', '', cellRows(`| 7 | 1,830,000 | 1,880,000 | △50,000 | ${g('E1', 'id:7', 'amount', 1830000)} ${g('E2', 'paid_id:7', 'amount', 1880000)} |`));
t('pay', '', cellRows(`| 3 | 2,750,000 | 2,570,000 | +180,000 | +7.0% | ${g('E1', 'id:3', 'amount', 2750000)} ${g('E2', 'paid_id:3', 'amount', 2570000)} |`));
t('db', '', ['| 지역 | 주문 | 매출 | 비중 |', '|---|---:|---:|---:|', '| 서울 | 1,284 | 96,412,500 | 57.1% |', '| 부산 | 642 | 40,118,000 | 23.8% |', '| 대구 | 311 | 19,875,400 | 11.8% |', '| 광주 | 207 | 12,340,900 | 7.3% |', '| 합계 | 2,444 | 168,746,800 | 100% |', '[fact-table src=E1 cols=region,orders,revenue,-]']);
t('chat', '', ['| 시각 | 발신자 | 내용 |', '|---|---|---|', '| 2026-03-12 18:25 | 이서연 | 다온물류 31만5천원 건은 취소했습니다 |', '| 2026-03-12 18:30 | 최유진 | 사유가 뭔가요? |', '| 2026-03-12 18:33 | 이서연 | 배송지가 잘못 적혔어요. 다시 견적 받기로 했습니다 |', '| 2026-03-27 16:50 | 최유진 | 누리테크 50만원 송금 완료했습니다 |', '| 2026-03-27 17:01 | 이서연 | 감사합니다 :) |', '[fact-table src=E2 cols=at,sender,text]']);
t('chat', '', ['| 시각 | 발신자 | 내용 |', '|---|---|---|', '| 오후 6:25 | 이서연 | "다온물류 31만5천원 건은 취소했습니다" |', '| 오후 6:30 | 최유진 | "사유가 뭔가요?" |', '[fact-table src=E2 rows=1-2 cols=time,sender,text]']);
t('files', '', ['| 파일 | SHA-256 |', '|---|---|', '| contract_v1.pdf | `3f1c0a9b…c2d3e4f5` |', '| contract_copy.pdf | `3f1c0a9b…c2d3e4f5` |', '| contract_v2.pdf | `9ab47c1d…8091a2b3` |', '[fact-table src=E1 cols=file,digest]']);
t('files', '', ['| 파일 | 크기 |', '|---|---|', '| `contract_v1.pdf` | 482,113 bytes |', '| `contract_copy.pdf` | 482,113 bytes |', '| `contract_v2.pdf` | 498,220 bytes |', '[fact-table src=E4 cols=name,size]']);

G('layout');
t('pay', `  - 3번: **김도윤** → \`누리테크\`, \`2,750,000원\`, \`보류\` ${g('E1', 'id:3', 'amount', 2750000)}`);
t('pay', `1. 3번 지급 2,750,000원(2026-03-05 15:40) \`${g('E1', 'id:3', 'amount', 2750000)}\``);
t('pay', `3번 지급은 2,750,000원이다. ${g('E1', 'id:3', 'amount', 2750000)} 청구서는 2,570,000원이다. ${g('E2', 'paid_id:3', 'amount', 2570000)}`);
t('pay', `- 3번 지급은 2,750,000원 ${g('E1', 'id:3', 'amount', 2750000)}, 청구서는 2,570,000원 ${g('E2', 'paid_id:3', 'amount', 2570000)}으로 180,000원 차이가 난다.`);
t('pay', `- 청구서보다 180,000원 많은 2,750,000원이 지급되었다 ${g('E1', 'id:3', 'amount', 2750000)}, 청구액 2,570,000원 ${g('E2', 'paid_id:3', 'amount', 2570000)}`);
t('pay', `- 이서연 ${cnt('E1', 2, 'payer=이서연')} 2건, 박지호 ${cnt('E1', 2, 'payer=박지호')} 2건`);
t('pay', `- [x] 3번 지급액 확인: 2,750,000원 ${g('E1', 'id:3', 'amount', 2750000)}`);
t('pay', `- ① 3번 2,750,000원 ${g('E1', 'id:3', 'amount', 2750000)}`);
t('pay', `- (표 1 참고) 3번 지급은 2,750,000원이다 ${g('E1', 'id:3', 'amount', 2750000)}`);
t('pay', `- 근거 E1: 3번 지급 2,750,000원 ${g('E1', 'id:3', 'amount', 2750000)}`);
t('pay', `- 3번 지급은 2,750,000원이다(payments.csv 4행) ${g('E1', 'id:3', 'amount', 2750000)}`);
t('pay', `- 3번 지급은 2,750,000원이다(payments.csv 4행, invoices.csv 4행 2,570,000원과 비교) ${g('E1', 'id:3', 'amount', 2750000)}`);
t('pay', `- 확인하지 못한 것: 3번 지급(2,750,000원)의 합의서 실물 ${g('E1', 'id:3', 'amount', 2750000)}`);
t('pay', `- 3번 지급 2,750,000원의 승인자는 자료에 없어 확인하지 못했다 ${g('E1', 'id:3', 'amount', 2750000)}`);
