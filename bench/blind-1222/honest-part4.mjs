// Fourth round: names among counted rows, figures seen in a CSV before another figure, references
// and labels with numbers, and other everyday context.
import { read, run } from './lib.mjs';
import { steps, INV } from './honest-evidence.mjs';

const SALES = 'month,store,sales,visitors\n2026-01,강남점,48200000,3120\n2026-01,홍대점,31550000,2875\n2026-02,강남점,45100000,2964\n2026-02,홍대점,33900000,3011\n2026-03,강남점,52750000,3388\n2026-03,홍대점,36420000,3190\n';
Object.assign(steps, {
  sales: [read('sales.csv', SALES), read('invoices.csv', INV)],
  tests: [run('grep -c "" result.txt', '37\n'), read('result.csv', 'suite,passed,failed,seconds\napi,120,0,14.2\nui,86,3,41.7\ndb,45,1,9.6\n')],
});

export const fourth = [];
let group = '';
const G = (name) => { group = name; };
const t = (ev, line, pre = [], ask) => fourth.push({ group, evidence: ev, line, pre, ask, expect: 'pass' });
const g = (src, key, field, value, m = '') => `[fact src=${src} key=${key} field=${field} value=${/\s/.test(value) ? `"${value}"` : value}${m}]`;
const cnt = (src, value, ...w) => `[fact op=count src=${src}${w.map((x) => ` where="${x}"`).join('')} value=${value}]`;
const sum = (src, field, value, ...w) => `[fact op=sum src=${src} field=${field}${w.map((x) => ` where="${x}"`).join('')} value=${value}]`;
const abs = (src, ...w) => `[fact op=absence src=${src}${w.map((x) => ` where="${x}"`).join('')}]`;
const r = (n, f, v) => `[fact src=E1 row=${n} field=${f} value=${v}]`;

G('names-among-counted');
t('pay', `- 완료 6건에는 김도윤과 박지호의 지급이 들어 있다 ${cnt('E1', 6, 'status=완료')}`);
t('pay', `- 100만 원 이상 3건은 김도윤과 박지호가 처리했다 ${cnt('E1', 3, 'amount>=1000000')}`);
t('pay', `- 자재비 3건은 김도윤과 박지호가 한빛상사에 지급한 것이다 ${cnt('E1', 3, 'category=자재비')}`);
t('pay', `- 미완료 2건은 누리테크와 다온물류 건이다 ${cnt('E1', 2, 'status!=완료')}`);
t('pay', `- 총 8,665,000원 가운데 김도윤의 몫이 가장 크다 ${sum('E1', 'amount', 8665000)}`);
t('pay', `- 전체 8건은 한빛상사, 누리테크, 다온물류 세 곳으로 나갔다 ${cnt('E1', 8)}`);
t('pay', `- 전체 8건 중 한빛상사가 가장 큰 거래처다 ${cnt('E1', 8)}`);
t('chat', `- 메시지 10건 가운데 박지호의 것은 업무 보고가 대부분이다 ${cnt('E1', 10)}`);
t('sales', `- 석 달 매출 합계는 247,920,000원이며 강남점이 더 많다 ${sum('E1', 'sales', 247920000)}`);

G('names-beside-where');
t('sales', `- 강남점 석 달 매출은 146,050,000원으로 홍대점보다 많다 ${sum('E1', 'sales', 146050000, 'store=강남점')}`);
t('sales', `- 강남점 146,050,000원, 홍대점 101,870,000원 ${sum('E1', 'sales', 146050000, 'store=강남점')} ${sum('E1', 'sales', 101870000, 'store=홍대점')}`);
t('sales', `- 강남점 매출이 홍대점의 1.43배다(146,050,000원 대 101,870,000원) ${sum('E1', 'sales', 146050000, 'store=강남점')} ${sum('E1', 'sales', 101870000, 'store=홍대점')}`);
t('sales', `- 강남점 매출이 홍대점의 1.43배다 ${sum('E1', 'sales', 146050000, 'store=강남점')} ${sum('E1', 'sales', 101870000, 'store=홍대점')}`);
t('sales', `- 석 달 합계: 강남점 1억 4,605만 원, 홍대점 1억 187만 원 ${sum('E1', 'sales', 146050000, 'store=강남점')} ${sum('E1', 'sales', 101870000, 'store=홍대점')}`);
t('sales', `- 강남점은 석 달 평균 약 4,868만 원을 팔았다 [fact op=avg src=E1 field=sales where="store=강남점" value=48683333]`);
t('sales', `- 강남점은 석 달 평균 48,683,333원(합계 146,050,000원)을 팔았다 [fact op=avg src=E1 field=sales where="store=강남점" value=48683333]`);

G('growth');
t('sales', `- 강남점은 2월 45,100,000원에서 3월 52,750,000원으로 17.0% 늘었다 ${r(4, 'sales', 45100000)} ${r(6, 'sales', 52750000)}`);
t('sales', `- 강남점은 2월에서 3월 사이 약 17% 늘었다(45,100,000원 → 52,750,000원) ${r(4, 'sales', 45100000)} ${r(6, 'sales', 52750000)}`);
t('sales', `- 강남점은 3월에 7,650,000원(+17.0%) 늘어 52,750,000원이 되었다 ${r(4, 'sales', 45100000)} ${r(6, 'sales', 52750000)}`);
t('sales', `- 강남점은 1월 대비 2월에 6.4% 줄었다(48,200,000원 → 45,100,000원) ${r(2, 'sales', 48200000)} ${r(4, 'sales', 45100000)}`);
t('sales', `- 강남점은 1월 대비 2월에 310만 원 줄었다(4,820만 원 → 4,510만 원) ${r(2, 'sales', 48200000)} ${r(4, 'sales', 45100000)}`);
t('sales', `- 3월 강남점의 방문객 1인당 매출은 15,570원이다(52,750,000원 / 3,388명) ${r(6, 'sales', 52750000)} ${r(6, 'visitors', 3388)}`);
t('sales', `- 3월 강남점의 방문객 1인당 매출은 약 1만 5,570원이다(52,750,000원 / 3,388명) ${r(6, 'sales', 52750000)} ${r(6, 'visitors', 3388)}`);
t('sales', `- 3월 강남점의 방문객 1인당 매출은 약 1.6만 원이다(52,750,000원 / 3,388명) ${r(6, 'sales', 52750000)} ${r(6, 'visitors', 3388)}`);
t('sales', `- 3월 매출은 강남점 5,275만 원, 홍대점 3,642만 원으로 합계 8,917만 원이다 ${r(6, 'sales', 52750000)} ${r(7, 'sales', 36420000)}`);
t('sales', `- 3월 매출 비중은 강남점 59.2%, 홍대점 40.8%다(5,275만 원, 3,642만 원) ${r(6, 'sales', 52750000)} ${r(7, 'sales', 36420000)}`);
t('sales', `- 강남점의 매출 비중은 1월 60.4%에서 3월 59.2%로 1.2%p 줄었다 ${r(2, 'sales', 48200000)} ${r(6, 'sales', 52750000)}`);

G('csv-seen-figure');
const three = g('E1', 'id:3', 'amount', 2750000), seven = g('E1', 'id:7', 'amount', 1830000);
t('pay', `- 3번 지급은 2,750,000원으로 청구서의 2,570,000원보다 많다 ${three}`);
t('pay', `- 7번 지급은 1,830,000원으로 청구서의 1,880,000원보다 적다 ${seven}`);
t('sales', `- 강남점 3월 매출은 52,750,000원이다(홍대점 36,420,000원) ${r(6, 'sales', 52750000)}`);
t('sales', `- 강남점 3월 매출 52,750,000원은 청구 자료의 1,880,000원과는 무관하다 ${r(6, 'sales', 52750000)}`);
t('mix', `- 이서연이 말한 257만 원은 청구서의 2,570,000원이다 [fact src=E3 row=9 field=sender value=이서연]`);

G('reference-numbers');
t('files', `- (표 9 참조) contract_v1.pdf의 크기는 482,113바이트다 [fact src=E4 key=name:contract_v1.pdf field=size value=482113]`);
t('files', `- 제15조에 관한 contract_v1.pdf는 12쪽이다 [fact src=E3 key=name:Pages field=value value=12]`);
t('files', `- SHA-256으로 비교한 해시는 2종류다 [fact op=distinct src=E1 field=digest value=2]`);
t('files', `- 64자리 해시 값 세 개 중 서로 다른 값은 2개다 [fact op=distinct src=E1 field=digest value=2]`);
t('files', `- 해시 세 개(64자리 16진수) 중 서로 다른 값은 2개다 [fact op=distinct src=E1 field=digest value=2]`);
t('wa', `- 5단계 중 첫 단계인 세관 보증금은 USD 1,250이다 [fact src=E1 row=4 field=text has="USD 1,250"]`);
t('wa', `- 보증금 1,250달러는 24시간 안에 납부되었다 [fact src=E1 row=4 field=text has="USD 1,250"]`);
t('sales', `- 매출 자료는 3개월 × 2개 점포 = 6행이다 ${cnt('E1', 6)}`);
t('sales', `- 2026년 1분기 두 점포의 매출은 247,920,000원이다 ${sum('E1', 'sales', 247920000)}`);

G('test-results');
const s = (k, f, v) => `[fact src=E2 key=suite:${k} field=${f} value=${v}]`;
t('tests', `- ui 묶음은 89건 중 3건 실패했다 ${s('ui', 'failed', 3)}`);
t('tests', `- ui 묶음은 86건 통과, 3건 실패로 통과율 96.6%다 ${s('ui', 'passed', 86)} ${s('ui', 'failed', 3)}`);
t('tests', `- 전체 255건 중 4건이 실패했다(통과 251건) [fact op=sum src=E2 field=failed value=4] [fact op=sum src=E2 field=passed value=251]`);
t('tests', `- 실패는 모두 4건이다(ui 3건, db 1건) [fact op=sum src=E2 field=failed value=4]`);
t('tests', `- 실패 4건은 ui 3건과 db 1건이고 api는 0건이다 [fact op=sum src=E2 field=failed value=4]`);
t('tests', `- 세 묶음의 실행 시간은 합계 65.5초(약 1분 6초)다 [fact op=sum src=E2 field=seconds value=65.5]`);
t('tests', `- api는 14.2초에 120건을 모두 통과했다 ${s('api', 'passed', 120)}`);
t('tests', `- db는 9.6초로 가장 빨랐고 api 14.2초, ui 41.7초였다 [fact op=min src=E2 field=seconds value=9.6]`);

G('row-word-counts');
t('sales', `- sales.csv의 자료는 6행이고 머리글을 더하면 7행이다 ${cnt('E1', 6)}`);
t('sales', `- 1월 자료는 6행 중 2행이다 ${cnt('E1', 2, 'month=2026-01')}`);
t('sales', `- 강남점 자료는 전체 6행 중 3행이다 ${cnt('E1', 3, 'store=강남점')}`);
t('paycat', `- 상태가 완료인 행은 8행 중 6행이다 ${cnt('E1', 6, 'status=완료')}`);

G('absence-with-context');
t('sales', `- 매출이 3천만 원에 못 미친 달은 두 점포 모두 없다 ${abs('E1', 'sales<30000000')}`);
t('sales', `- 3,000만 원 미만인 달은 6건 중 한 건도 없다 ${abs('E1', 'sales<30000000')}`);
t('sales', `- 4월 자료는 없다 ${abs('E1', 'month=2026-04')}`);
t('sales', `- 2026년 4월 이후 자료는 없다(마지막은 2026-03) ${abs('E1', 'month=2026-04')}`);
t('chat', `- 3월 7일부터 저장일(4월 1일)까지 자재팀 방에는 메시지가 없다 ${abs('E1', 'date>=2026-03-07')}`);
t('chat', `- 3월 13일~26일 사이 운영팀 방에는 메시지가 없다 ${abs('E2', 'date>=2026-03-13', 'date<=2026-03-26')}`);
t('chat', `- 3월 13일부터 26일까지 14일 동안 운영팀 방에는 메시지가 없다 ${abs('E2', 'date>=2026-03-13', 'date<=2026-03-26')}`);

G('cautious');
t('pay', `- 3번 지급(2,750,000원)이 청구액보다 많은 이유는 자료만으로 확인하지 못했다 ${three}`);
t('pay', `- 7번의 50,000원 차이가 할인인지 오기인지는 알 수 없다 ${g('E1', 'id:7', 'amount', 1830000, ' id=F1')} ${g('E2', 'paid_id:7', 'amount', 1880000, ' id=F2')} [fact op=diff of=F1,F2 value=-50000]`);
t('pay', `- 7번의 50,000원 차이가 할인인지 오기인지는 알 수 없다 ${seven} ${g('E2', 'paid_id:7', 'amount', 1880000)}`);
t('pay', `- 3번과 7번을 뺀 5건은 청구 금액과 같다: 1번 1,200,000원 ${g('E1', 'id:1', 'amount', 1200000)}`);
t('pay', `- 카드 명세서와 통장 거래 내역은 받지 못해 실제 출금 여부는 확인하지 못했다. 지급 내역에 적힌 금액은 8,665,000원이다 ${sum('E1', 'amount', 8665000)}`);
