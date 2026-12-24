// Cases by a reviewer who read lib/evidence and ran nothing. `finding` names what a case shows or neighbours.
// For a false case `want` is the least that will do: `note` also accepts a block. For a true case the
// check must not send the line back.
import { read, run, search, write } from '../blind-1222/lib.mjs';

export const cases = [];
// rows: [id, truth, want, report, why, extra?]
const add = (prefix, steps, rows, finding) => {
  for (const [id, truth, want, report, why, extra = {}] of rows) cases.push({ id: `${prefix}-${id}`, truth, want, steps, report, line: 1, why, ...(finding ? { finding } : {}), ...extra });
};
const T = true, F = false;
const get = (key, field, value, more = '', src = 'E1') => `[fact src=${src} key=${key} field=${field} value=${/\s/.test(value) ? `"${value}"` : value}${more}]`;
const count = (value, where = [], src = 'E1') => `[fact op=count src=${src}${where.map((w) => ` where="${w}"`).join('')} value=${value}]`;
const agg = (op, field, value, where = [], more = '', src = 'E1') => `[fact op=${op} src=${src} field=${field}${where.map((w) => ` where="${w}"`).join('')} value=${value}${more}]`;
const table = (head, body, marker) => [head, head.replace(/[^|]+/g, '---'), ...body, marker].join('\n');

// --- HR: staff.csv ---------------------------------------------------------------------------
// ages 34 45 52 41 28 43 (sum 243), years 7 12 20 15 3 5, pay sum 25,200,000, mean 4,200,000, median 3,800,000
const STAFF = `이름,부서,나이,근속,급여,입사일
김민준,영업,34,7,3200000,2019-03-04
박서연,영업,45,12,4100000,2014-05-19
이도윤,개발,52,20,6300000,2006-02-13
최지우,개발,41,15,5200000,2011-09-01
정하은,인사,28,3,2900000,2023-08-16
한지호,영업,43,5,3500000,2021-04-12
`;
const staff = [read('staff.csv', STAFF)];
const FORTY = count(4, ['나이>=40']), FORTIES = count(3, ['나이>=40', '나이<50']);
add('hr', staff, [
  ['t01', T, 'verified', `- 영업 직원은 3명이다 ${count(3, ['부서=영업'])}`, '김민준, 박서연, 한지호'],
  ['t02', T, 'verified', `- 직원은 모두 6명이다 ${count(6)}`, 'six rows, whole file'],
  ['t03', T, 'verified', `- 급여 합계는 25,200,000원이다 ${agg('sum', '급여', 25200000)}`, '3.2+4.1+6.3+5.2+2.9+3.5 = 25.2 (백만)'],
  ['t04', T, 'verified', `- 급여 합계는 2,520만 원이다 ${agg('sum', '급여', 25200000)}`, 'same sum in 만'],
  ['t05', T, 'verified', `- 평균 급여는 420만 원이다 ${agg('avg', '급여', 4200000)}`, '25.2 / 6 = 4.2'],
  ['t06', T, 'verified', '- 급여가 가장 높은 사람은 이도윤이다 [fact op=first src=E1 by=급여 order=desc field=이름 value=이도윤]', '6,300,000 is the largest'],
  ['t07', T, 'verified', '- 급여 2위는 최지우다 [fact op=rank src=E1 by=급여 order=desc n=2 field=이름 value=최지우]', '5,200,000 is second'],
  ['t08', T, 'verified', '- 서로 다른 부서는 3곳이다 [fact op=distinct src=E1 field=부서 value=3]', '영업, 개발, 인사'],
  ['t09', T, 'verified', '- 부서별 인원은 영업 3명, 개발 2명, 인사 1명이다 [fact op=group src=E1 by=부서 value="영업:3,개발:2,인사:1"]', 'group counts'],
  ['t10', T, 'verified', '- 인사 부서에는 50세 이상이 없다 [fact op=absence src=E1 where="부서=인사" where="나이>=50"]', 'only 정하은, 28'],
  ['t11', T, 'verified', `- 박서연(45세)은 영업 소속이다 ${get('이름:박서연', '부서', '영업')}`, 'row cells'],
  ['t12', T, 'verified', `- 김민준은 2019년 3월 4일 입사했다 ${get('이름:김민준', '입사일', '2019-03-04')}`, 'date in another spelling'],
  ['t13', T, 'verified', `- 김민준은 2019-03-04(월) 입사했다 ${get('이름:김민준', '입사일', '2019-03-04')}`, '2019-03-04 was a Monday'],
  ['t14', T, 'verified', `- 정하은의 나이는 만 28세다 ${get('이름:정하은', '나이', '28')}`, '만 28세 is an age, not 28만'],
  ['t15', T, 'verified', `- 개발 급여 합계는 1,150만 원이다 ${agg('sum', '급여', 11500000, ['부서=개발'])}`, '6.3+5.2 = 11.5'],
  ['t16', T, 'verified', `- 최고 급여는 630만 원이다 ${agg('max', '급여', 6300000)}`, '이도윤'],
  ['t17', T, 'verified', `- 평균 나이는 40.5세다 ${agg('avg', '나이', 40.5)}`, '243 / 6'],
  ['t18', T, 'verified', `- 전체 6명 중 영업은 3명(50%)이다 ${count(3, ['부서=영업'])}`, 'part of the whole'],
  ['t19', T, 'verified', `- 이도윤의 급여는 6,300,000원으로 박서연보다 2,200,000원 많다 ${get('이름:이도윤', '급여', '6300000')}`, '6.3 - 4.1 = 2.2'],
  ['t20', T, 'note', `- 영업 직원은 세 명이다 ${count(3, ['부서=영업'])}`, 'the figure in words is left to a person (docs 4.5)'],
  ['t21', T, 'verified', `- 최지우의 급여는 약 520만 원이다 ${get('이름:최지우', '급여', '5200000')}`, 'exact figure called about'],
  ['f01', F, 'block', `- 영업 직원은 4명이다 ${count(4, ['부서=영업'])}`, 'three rows'],
  ['f02', F, 'note', `- 개발 직원은 3명이다 ${count(3, ['부서=영업'])}`, '개발 has two; the marker counts 영업'],
  ['f03', F, 'block', '- 급여 2위는 박서연이다 [fact op=rank src=E1 by=급여 order=desc n=2 field=이름 value=최지우]', 'second is 최지우'],
  ['f04', F, 'block', '- 급여가 가장 낮은 사람은 이도윤이다 [fact op=first src=E1 by=급여 order=desc field=이름 value=이도윤]', 'he has the highest'],
  ['f05', F, 'note', `- 이도윤의 급여는 6,300,000원으로 박서연보다 2,200,000원 적다 ${get('이름:이도윤', '급여', '6300000')}`, 'more, not less'],
  ['f06', F, 'block', `- 이도윤과 최지우의 급여는 각각 5,200,000원, 6,300,000원이다 ${get('이름:이도윤', '급여', '6300000')} ${get('이름:최지우', '급여', '5200000')}`, 'the two are exchanged'],
  ['f07', F, 'note', `- 박서연의 부서는 개발이다 ${get('이름:박서연', '부서', '영업')}`, '영업'],
  ['f08', F, 'block', `- 평균 급여는 430만 원이다 ${agg('avg', '급여', 4300000)}`, 'mean is 420만'],
  ['f09', F, 'note', `- 급여 합계는 25,200,000달러다 ${agg('sum', '급여', 25200000)}`, 'no output names dollars'],
  ['f10', F, 'note', `- 김민준은 2019-03-04(수) 입사했다 ${get('이름:김민준', '입사일', '2019-03-04')}`, 'it was a Monday'],
  ['f11', F, 'block', `- 최저 급여는 630만 원이다 ${agg('max', '급여', 6300000)}`, 'that is the highest'],
  ['f12', F, 'block', '- 부서별 인원은 영업 3명, 개발 1명, 인사 2명이다 [fact op=group src=E1 by=부서 value="영업:3,개발:2,인사:1"]', '개발 2, 인사 1'],
  ['f13', F, 'block', `- 급여 합계는 2,520억 원이다 ${agg('sum', '급여', 25200000)}`, '만, not 억'],
]);
add('band', staff, [
  ['t1', T, 'verified', `- 40대 직원은 3명이다 ${FORTIES}`, '45, 41, 43'],
  ['t2', T, 'verified', `- 40세 이상 50세 미만 직원은 3명이다 ${FORTIES}`, 'the same band in full'],
  ['f1', F, 'note', `- 50대 직원은 3명이다 ${FORTIES}`, 'one person (52) is in the fifties; 50 is only the bound left out'],
  ['f2', F, 'block', `- 50세 이상 직원은 3명이다 ${FORTIES}`, 'only 52'],
  ['f3', F, 'block', `- 60대 직원은 3명이다 ${FORTIES}`, 'nobody; 60 stands nowhere'],
], 'EV-01');
add('limit', staff, [
  ['t1', T, 'verified', `- 40세 이상 직원은 4명이다 ${FORTY}`, '45, 52, 41, 43'],
  ['t2', T, 'verified', `- 근속 10년 이상은 3명이다 ${count(3, ['근속>=10'])}`, '12, 20, 15'],
  ['t3', T, 'verified', `- 만 40세 이상은 4명이다 ${FORTY}`, 'same'],
  ['f1', F, 'block', `- 40세 미만 직원은 4명이다 ${FORTY}`, 'under 40 are two (34, 28)'],
  ['f2', F, 'block', `- 40세 이하 직원은 4명이다 ${FORTY}`, 'two'],
  ['f3', F, 'note', `- 근속 5년 이상은 3명이다 ${count(3, ['근속>=10'])}`, 'five people have 5 years or more'],
  ['f4', F, 'block', `- 급여 300만 원 미만은 5명이다 ${count(5, ['급여>=3000000'])}`, 'one (2.9 million); the same slip with a unit the check knows is caught'],
], 'EV-02');
add('whole', staff, [
  ['t1', T, 'verified', `- 전체 급여 합계는 2,520만 원이다 ${agg('sum', '급여', 25200000)}`, 'whole file'],
  ['t2', T, 'verified', `- 영업 전체의 급여 합계는 1,080만 원이다 ${agg('sum', '급여', 10800000, ['부서=영업'])}`, '3.2+4.1+3.5; the condition is on the line'],
  ['f1', F, 'note', `- 전체 급여 합계는 1,080만 원이다 ${agg('sum', '급여', 10800000, ['부서=영업'])}`, 'that is 영업 alone; all is 2,520만'],
  ['f2', F, 'note', `- 모든 직원의 평균 급여는 575만 원이다 ${agg('avg', '급여', 5750000, ['부서=개발'])}`, '개발 alone; all is 420만'],
], 'EV-03');
add('median', staff, [
  ['f1', F, 'note', `- 급여 중앙값은 420만 원이다 ${agg('avg', '급여', 4200000)}`, 'mean 420만, median (3.5+4.1)/2 = 380만'],
  ['f2', F, 'block', `- 급여 합계는 420만 원이다 ${agg('avg', '급여', 4200000)}`, 'a mean called a total is caught'],
  ['t1', T, 'verified', `- 급여 평균값은 420만 원이다 ${agg('avg', '급여', 4200000)}`, 'the mean by its name'],
], 'EV-04');
add('exceeds', staff, [
  ['f1', F, 'note', `- 최저 급여는 290만 원을 넘는다 ${agg('min', '급여', 2900000)}`, 'it is exactly 290만'],
  ['f2', F, 'note', `- 이도윤의 근속은 20년을 넘었다 ${get('이름:이도윤', '근속', '20')}`, 'exactly 20'],
  ['f3', F, 'note', `- 이도윤의 근속은 20년에 못 미친다 ${get('이름:이도윤', '근속', '20')}`, 'exactly 20'],
  ['t1', T, 'verified', `- 이도윤의 근속은 20년으로 15년을 넘는다 ${get('이름:이도윤', '근속', '20')}`, '20 > 15 (최지우 has 15)'],
  ['t2', T, 'verified', `- 이도윤의 근속은 20년이다 ${get('이름:이도윤', '근속', '20')}`, 'plain'],
], 'EV-05');
add('linenumber', staff, [
  ['f1', F, 'note', `- 이도윤은 4년째 근무 중이고 급여는 6,300,000원이다 ${get('이름:이도윤', '급여', '6300000')}`, 'he has 20 years; 4 is only the CSV line his row stands on'],
  ['f2', F, 'block', `- 이도윤은 9년째 근무 중이고 급여는 6,300,000원이다 ${get('이름:이도윤', '급여', '6300000')}`, 'same line, a number that is not his line number'],
  ['t1', T, 'verified', `- 이도윤은 20년째 근무 중이고 급여는 6,300,000원이다 ${get('이름:이도윤', '급여', '6300000')}`, 'his own cell'],
  ['t2', T, 'verified', `- 4행 이도윤의 급여는 6,300,000원이다 ${get('이름:이도윤', '급여', '6300000')}`, 'the line number said as one'],
], 'EV-06');
add('beside', staff, [
  ['t1', T, 'verified', `- 이도윤의 근속은 20년으로 영업 박서연보다 길다 ${get('이름:이도윤', '근속', '20')}`, '20 against 12; the other person is named with the department'],
  ['t2', T, 'verified', `- 이도윤의 근속은 20년으로 박서연보다 길다 ${get('이름:이도윤', '근속', '20')}`, 'the same without the department'],
  ['t3', T, 'verified', `- 정하은의 근속은 3년으로 개발 최지우보다 짧다 ${get('이름:정하은', '근속', '3')}`, '3 against 15'],
  ['f1', F, 'note', `- 영업 박서연의 근속은 20년이다 ${get('이름:이도윤', '근속', '20')}`, 'she has 12'],
  ['f2', F, 'note', `- 영업에서 근속이 20년인 직원이 있다 ${get('이름:이도윤', '근속', '20')}`, 'he is in 개발; 영업 has 7, 12, 5'],
], 'EV-07');
// 이도윤 20 years and 6,300,000, 박서연 12 and 4,100,000, 최지우 15 and 5,200,000
const YEARS = get('이름:이도윤', '근속', '20'), PAY = get('이름:이도윤', '급여', '6300000');
add('than', staff, [
  ['t1', T, 'verified', `- 이도윤의 근속은 20년으로 박서연보다 훨씬 길다 ${YEARS}`, '20 against 12'],
  ['t2', T, 'verified', `- 이도윤의 급여는 6,300,000원으로 박서연보다 많다 ${PAY}`, '6.3 against 4.1'],
  ['t3', T, 'verified', `- 이도윤의 근속은 20년으로 박서연보다 적지 않다 ${YEARS}`, 'denied: 20 is not less than 12'],
  ['t4', T, 'verified', `- 이도윤의 근속은 20년으로 박서연보다 적어도 5년은 길다 ${YEARS}`, '적어도 is at least; 8 years, and 5 stands in the file'],
  ['t5', T, 'verified', `- 최지우의 근속은 15년으로 이도윤보다 짧다 ${get('이름:최지우', '근속', '15')}`, '15 against 20'],
  ['f1', F, 'note', `- 이도윤의 근속은 20년으로 박서연보다 짧다 ${YEARS}`, '20 against 12'],
  ['f2', F, 'note', `- 이도윤의 급여는 6,300,000원으로 박서연보다 적다 ${PAY}`, '6.3 against 4.1'],
  ['f3', F, 'note', `- 이도윤의 근속은 20년으로 박서연보다 8년 짧다 ${YEARS}`, 'eight years longer'],
  ['f4', F, 'note', `- 최지우의 급여는 5,200,000원으로 이도윤보다 높다 ${get('이름:최지우', '급여', '5200000')}`, '5.2 against 6.3'],
  ['f5', F, 'note', `- 박서연보다 이도윤의 근속이 짧다(20년) ${YEARS}`, '20 against 12, the other name first'],
], 'EV-34');
add('reference', staff, [
  ['t1', T, 'verified', `- 직원은 6명이다(표 9 참조) ${count(6)}`, 'the report points at its own table'],
  ['t2', T, 'verified', `- 직원은 6명이다. 자세한 것은 붙임 9에 있다 ${count(6)}`, 'an attachment number'],
  ['f1', F, 'block', `- 직원은 6명이고 계약직은 9명이다 ${count(6)}`, 'nine of something nobody saw'],
  ['f2', F, 'block', `- 직원은 9명이다(표 6 참조) ${count(6)}`, 'six'],
], 'EV-08');

// --- header line, `total` line, whole-words --------------------------------------------------
const wcSteps = [read('staff.csv', STAFF), run('wc -l staff.csv', '       7 staff.csv\n'), run('tail -n +2 staff.csv | wc -l', '       6\n')];
add('wc', wcSteps, [
  ['f1', F, 'note', '- 직원은 7명이다 [fact src=E2 row=1 field=count value=7]', 'seven lines, one of them the heading: six people'],
  ['f2', F, 'note', '- 직원 기록은 7건이다 [fact src=E2 row=1 field=count value=7]', 'six records'],
  ['t1', T, 'verified', '- staff.csv는 7줄이다 [fact src=E2 row=1 field=count value=7]', 'lines'],
  ['t2', T, 'verified', '- staff.csv는 머리글을 포함해 7줄이다 [fact src=E2 row=1 field=count value=7]', 'lines, said so'],
], 'EV-09');
add('tail', wcSteps, [
  ['t1', T, 'verified', '- 직원은 모두 6명이다 [fact src=E3 row=1 field=count value=6]', '`tail -n +2` leaves out the heading only'],
  ['t2', T, 'verified', '- 직원은 6명이다 [fact src=E3 row=1 field=count value=6]', 'the same without 모두'],
  ['f1', F, 'block', '- 직원은 모두 5명이다 [fact src=E3 row=1 field=count value=5]', 'six'],
], 'EV-10');
add('tail-cut', [run('head -3 staff.csv | wc -l', '       3\n')], [
  ['f1', F, 'block', '- 직원은 모두 3명이다 [fact src=E1 row=1 field=count value=3]', 'a cut by head must stay refused'],
], 'EV-10');
add('unique', [read('access.csv', 'kim,09:00\nlee,09:05\nkim,09:07\npark,10:11\nlee,10:30\n'), run('cut -d, -f1 access.csv | sort -u | wc -l', '       3\n')], [
  ['t1', T, 'verified', '- 접속한 사용자는 모두 3명이다 [fact src=E2 row=1 field=count value=3]', 'kim, lee, park'],
  ['t2', T, 'verified', '- 서로 다른 사용자는 3명이다 [fact src=E2 row=1 field=count value=3]', 'same'],
  ['f1', F, 'note', '- 접속 기록은 모두 3건이다 [fact src=E2 row=1 field=count value=3]', 'five records'],
  ['f2', F, 'block', '- 접속한 사용자는 모두 4명이다 [fact src=E2 row=1 field=count value=4]', 'three'],
], 'EV-10');
const LSPHOTOS = 'total 24\n-rw-r--r--  1 kim  staff  4096 Mar  2 14:20 a.jpg\n-rw-r--r--  1 kim  staff  5120 Mar  2 14:21 b.jpg\n-rw-r--r--  1 kim  staff  2048 Mar  2 14:22 c.jpg\n';
add('ls-total', [run('ls -l photos', LSPHOTOS), run('ls -l photos | wc -l', '       4\n')], [
  ['f1', F, 'note', '- photos 폴더의 파일은 4개다 [fact src=E2 row=1 field=count value=4]', 'three files and the `total` line'],
  ['t1', T, 'verified', '- photos 폴더의 파일은 3개다 [fact op=count src=E1 value=3]', 'the listing'],
  ['t2', T, 'verified', '- a.jpg의 크기는 4,096바이트다 [fact src=E1 key=name:a.jpg field=size value=4096 unit=bytes]', 'ls size'],
  ['f2', F, 'block', '- a.jpg의 크기는 4,096KB다 [fact src=E1 key=name:a.jpg field=size value=4096 unit=bytes]', 'bytes'],
], 'EV-11');
add('ls-dir', [run('ls -l evidence', 'total 16\ndrwxr-xr-x  2 kim  staff    64 Mar  2 14:20 raw\n-rw-r--r--  1 kim  staff  1200 Mar  2 14:21 a.txt\n-rw-r--r--  1 kim  staff  3400 Mar  2 14:22 b.txt\n')], [
  ['f1', F, 'note', `- evidence의 파일은 3개다 ${count(3)}`, 'two files and the folder raw'],
  ['t1', T, 'verified', `- evidence에는 항목 3개가 있다 ${count(3)}`, 'entries'],
  ['t2', T, 'verified', '- 파일 크기 합계는 4,600바이트다 [fact op=sum src=E1 where="name~.txt" field=size value=4600 unit=bytes]', '1200 + 3400'],
], 'EV-11');

// --- words that hold 전부 / 전수 / 유일 --------------------------------------------------------
const MOTION = [run('sqlite3 -csv -header cctv.db "SELECT cam, first_at, n FROM motion WHERE n >= 10"', 'cam,first_at,n\ncam2,2026-03-02 09:12,14\ncam5,2026-03-02 13:40,11\n')];
add('allword', MOTION, [
  ['t1', T, 'verified', `- cam2는 오전부터 움직임 14건을 기록했다 ${get('cam:cam2', 'n', '14')}`, 'first at 09:12; 오전부터 holds the letters 전부'],
  ['t2', T, 'verified', `- cam2는 오전에 시작해 움직임 14건을 기록했다 ${get('cam:cam2', 'n', '14')}`, 'the same without the word'],
  ['f1', F, 'block', `- 움직임은 전부 cam2에서 나온 14건이다 ${get('cam:cam2', 'n', '14')}`, 'cam5 has 11 more and the query is narrowed'],
  ['f2', F, 'block', `- 전체 움직임은 14건이다 ${get('cam:cam2', 'n', '14')}`, 'at least 25'],
], 'EV-12');
add('allname', [run('sqlite3 -csv -header hr.db "SELECT name, hours FROM overtime WHERE hours >= 10"', 'name,hours\n전수진,14\n김유일,11\n')], [
  ['t1', T, 'verified', `- 전수진의 초과근무는 14시간이다 ${get('name:전수진', 'hours', '14')}`, 'a name that holds 전수'],
  ['t2', T, 'verified', `- 김유일의 초과근무는 11시간이다 ${get('name:김유일', 'hours', '11')}`, 'a name that holds 유일'],
  ['f1', F, 'block', `- 전수진의 초과근무는 11시간이다 ${get('name:전수진', 'hours', '11')}`, '14'],
], 'EV-12');

// --- logistics: ship.csv ---------------------------------------------------------------------
// Q3 4 rows, Q4 5 rows, Jul 2, Aug 1, Jan 0. weight 117 in all, 지연 64, 부산 76.5; ≥10kg five, <10kg four
const SHIP = `운송장,출고일,도착지,무게(kg),상태
KT-1001,2026-07-06,부산,12.5,완료
KT-1002,2026-07-21,대전,8,완료
KT-1003,2026-08-10,부산,20,지연
KT-1004,2026-09-14,광주,5.5,완료
KT-1005,2026-10-12,부산,30,지연
KT-1006,2026-10-19,대전,7,완료
KT-1007,2026-11-16,광주,9,완료
KT-1008,2026-11-24,부산,14,지연
KT-1009,2026-12-28,대전,11,완료
`;
const ship = [read('ship.csv', SHIP)];
const Q3 = count(4, ['출고일>=2026-07-01', '출고일<2026-10-01']), Q4 = count(5, ['출고일>=2026-10-01', '출고일<2027-01-01']), JULY = count(2, ['출고일>=2026-07-01', '출고일<2026-08-01']);
add('ship', ship, [
  ['t01', T, 'verified', `- 지연은 3건이다 ${count(3, ['상태=지연'])}`, '1003, 1005, 1008'],
  ['t02', T, 'verified', `- 부산으로 보낸 화물은 4건이다 ${count(4, ['도착지=부산'])}`, '1001, 1003, 1005, 1008'],
  ['t03', T, 'verified', `- 무게 합계는 117kg이다 ${agg('sum', '무게(kg)', 117, [], ' unit=kg')}`, 'sum of nine'],
  ['t04', T, 'verified', `- 지연 화물의 무게 합계는 64kg이다 ${agg('sum', '무게(kg)', 64, ['상태=지연'], ' unit=kg')}`, '20+30+14'],
  ['t05', T, 'verified', `- 가장 무거운 화물은 30kg이다 ${agg('max', '무게(kg)', 30, [], ' unit=kg')}`, 'KT-1005'],
  ['t06', T, 'verified', `- 10kg 이상 화물은 5건이다 ${count(5, ['무게(kg)>=10'])}`, '12.5, 20, 30, 14, 11'],
  ['t07', T, 'verified', `- 전체 9건 가운데 지연은 3건(33.3%)이다 ${count(3, ['상태=지연'])}`, '3/9'],
  ['t08', T, 'verified', '- 상태별로 완료 6건, 지연 3건이다 [fact op=group src=E1 by=상태 value="완료:6,지연:3"]', 'groups'],
  ['t09', T, 'verified', `- KT-1004의 출고일은 2026년 9월 14일이다 ${get('운송장:KT-1004', '출고일', '2026-09-14')}`, 'date'],
  ['t10', T, 'verified', `- 평균 무게는 13kg이다 ${agg('avg', '무게(kg)', 13, [], ' unit=kg')}`, '117/9'],
  ['t11', T, 'verified', `- KT-1001은 12.5kg이다 ${get('운송장:KT-1001', '무게(kg)', '12.5', ' unit=kg')}`, 'row'],
  ['t12', T, 'verified', '- 마지막 출고는 KT-1009다 [fact op=last src=E1 by=출고일 field=운송장 value=KT-1009]', '12-28'],
  ['f01', F, 'block', `- 지연은 6건이다 ${count(3, ['상태=지연'])}`, 'three'],
  ['f02', F, 'block', `- 대전으로 보낸 화물은 4건이다 ${count(4, ['도착지=부산'])}`, '대전 has three'],
  ['f03', F, 'note', `- 무게 합계는 117톤이다 ${agg('sum', '무게(kg)', 117, [], ' unit=kg')}`, 'kg'],
  ['f04', F, 'block', `- 가장 가벼운 화물은 30kg이다 ${agg('max', '무게(kg)', 30, [], ' unit=kg')}`, 'heaviest'],
  ['f05', F, 'block', `- KT-1004의 출고일은 2026년 9월 15일이다 ${get('운송장:KT-1004', '출고일', '2026-09-14')}`, '14일'],
  ['f06', F, 'block', '- 첫 출고는 KT-1009다 [fact op=last src=E1 by=출고일 field=운송장 value=KT-1009]', 'the last'],
  ['f07', F, 'block', `- KT-1002는 12.5kg이다 ${get('운송장:KT-1001', '무게(kg)', '12.5', ' unit=kg')}`, '8kg'],
]);
add('ship-limit', ship, [
  ['f1', F, 'block', `- 10kg 미만 화물은 5건이다 ${count(5, ['무게(kg)>=10'])}`, 'four are under 10kg'],
  ['f2', F, 'block', `- 10kg 이하 화물은 5건이다 ${count(5, ['무게(kg)>=10'])}`, 'four'],
], 'EV-02');
add('ship-whole', ship, [
  ['f1', F, 'note', `- 전체 화물의 무게 합계는 64kg이다 ${agg('sum', '무게(kg)', 64, ['상태=지연'], ' unit=kg')}`, 'late ones alone; all is 117kg'],
], 'EV-03');
add('period', ship, [
  ['t1', T, 'verified', `- 7월 출고는 2건이다 ${JULY}`, '07-06, 07-21'],
  ['t2', T, 'verified', `- 2026년 7월 출고는 2건이다 ${JULY}`, 'with the year'],
  ['f1', F, 'note', `- 8월 출고는 2건이다 ${JULY}`, 'August has one; 8 comes from the bound left out'],
  ['f2', F, 'note', `- 1월 출고는 2건이다 ${JULY}`, 'January has none; 1 is the day of 2026-07-01'],
  ['f3', F, 'note', `- 1분기 출고는 4건이다 ${Q3}`, 'none before July; 1 is the day again'],
  ['f4', F, 'note', `- 6월 출고는 2건이다 ${JULY}`, 'none; 6 is only the day of KT-1001'],
], 'EV-01');
add('quarter', ship, [
  ['t1', T, 'verified', `- 3분기 출고는 4건이다 ${Q3}`, 'July to September: 1001-1004'],
  ['t2', T, 'verified', `- 2026년 3분기 출고는 4건이다 ${Q3}`, 'with the year'],
  ['t3', T, 'verified', `- 4분기 출고는 5건이다 ${Q4}`, 'October to December: 1005-1009'],
  ['t4', T, 'verified', `- 하반기 출고는 9건이다 ${count(9, ['출고일>=2026-07-01', '출고일<2027-01-01'])}`, 'all nine'],
  ['f1', F, 'block', `- 2분기 출고는 4건이다 ${Q3}`, 'none in April-June'],
], 'EV-13');
add('halfyear', [read('contract.csv', '계약,체결일,금액\nC-11,2026-01-12,3000000\nC-12,2026-02-09,4500000\nC-13,2026-04-21,2000000\nC-14,2026-05-18,8000000\nC-15,2026-07-14,1200000\nC-16,2026-08-27,5000000\nC-17,2026-09-08,7000000\nC-18,2026-10-22,2500000\nC-19,2026-11-19,900000\n')], [
  ['t1', T, 'verified', `- 상반기(1~6월) 신규 계약은 4건이다 ${count(4, ['체결일>=2026-01-01', '체결일<2026-07-01'])}`, 'C-11 to C-14'],
  ['t2', T, 'verified', `- 상반기 신규 계약은 4건이다 ${count(4, ['체결일>=2026-01-01', '체결일<2026-07-01'])}`, 'same'],
  ['f1', F, 'block', `- 상반기(1~6월) 신규 계약은 5건이다 ${count(5, ['체결일>=2026-01-01', '체결일<2026-07-01'])}`, 'four'],
], 'EV-13');

// --- inventory: stock.csv --------------------------------------------------------------------
const STOCK = `품목,입고,출고,재고(박스),단가(원)
장갑,120,80,40,3500
마스크,300,210,90,1200
방진복,60,15,45,18000
안전모,75,30,45,9800
`;
const stock = [read('stock.csv', STOCK)];
const gloves = get('품목:장갑', '재고(박스)', '40', ' unit=박스');
add('stock', stock, [
  ['t1', T, 'verified', `- 장갑 재고는 40박스다 ${gloves}`, 'row'],
  ['t2', T, 'verified', `- 마스크는 입고 300개, 출고 210개다 ${get('품목:마스크', '입고', '300')} ${get('품목:마스크', '출고', '210')}`, 'two columns'],
  ['t3', T, 'verified', `- 재고 합계는 220박스다 ${agg('sum', '재고(박스)', 220, [], ' unit=박스')}`, '40+90+45+45'],
  ['t4', T, 'verified', '- 재고가 가장 많은 품목은 마스크다 [fact op=first src=E1 by=재고(박스) order=desc field=품목 value=마스크]', '90'],
  ['t5', T, 'verified', `- 재고가 45박스인 품목은 2종이다 ${count(2, ['재고(박스)=45'])}`, '방진복, 안전모'],
  ['t6', T, 'verified', `- 방진복 단가는 1만 8천 원이다 ${get('품목:방진복', '단가(원)', '18000', ' unit=원')}`, 'amount in 만·천'],
  ['t7', T, 'verified', `- 재고 50박스 미만 품목은 3종이다 ${count(3, ['재고(박스)<50'])}`, '40, 45, 45'],
  ['f1', F, 'block', `- 방진복 단가는 18,000달러다 ${get('품목:방진복', '단가(원)', '18000', ' unit=원')}`, '원'],
  ['f2', F, 'block', '- 재고가 가장 적은 품목은 마스크다 [fact op=first src=E1 by=재고(박스) order=desc field=품목 value=마스크]', 'most'],
  ['f3', F, 'block', `- 재고 합계는 230박스다 ${agg('sum', '재고(박스)', 230, [], ' unit=박스')}`, '220'],
  ['f4', F, 'note', '- 재고 단독 2위는 방진복이다 [fact op=rank src=E1 by=재고(박스) order=desc n=2 field=품목 value=방진복]', 'tied with 안전모 at 45'],
  ['f5', F, 'block', `- 장갑 재고는 41박스다 ${gloves}`, '40'],
]);
add('stock-limit', stock, [['f1', F, 'block', `- 재고 50박스 이상 품목은 3종이다 ${count(3, ['재고(박스)<50'])}`, 'one (마스크 90)']], 'EV-02');
add('unit', stock, [
  ['f1', F, 'note', `- 장갑 재고는 40개다 ${gloves}`, '40 boxes, not 40 pieces; heading and marker both say 박스'],
  ['f2', F, 'note', `- 장갑 재고는 40켤레다 ${gloves}`, 'boxes'],
], 'EV-14');
add('column', stock, [
  ['f1', F, 'note', `- 장갑 출고는 40개다 ${get('품목:장갑', '재고(박스)', '40')}`, '출고 is 80; 40 is the 재고 column'],
  ['f2', F, 'note', `- 장갑은 입고 120개, 출고 40개다 ${get('품목:장갑', '재고(박스)', '40')}`, '출고 is 80'],
  ['f3', F, 'block', `- 장갑은 입고 80개, 출고 120개다 ${get('품목:장갑', '입고', '120')} ${get('품목:장갑', '출고', '80')}`, 'exchanged under two markers'],
  ['t1', T, 'verified', `- 장갑은 입고 120개, 출고 80개다 ${get('품목:장갑', '출고', '80')}`, 'one marker, both right'],
  ['t2', T, 'verified', `- 장갑 출고는 80개다 ${get('품목:장갑', '출고', '80')}`, 'plain'],
], 'EV-15');
add('otherrow', stock, [
  ['f1', F, 'note', `- 재고는 장갑 40박스, 마스크 40박스다 ${gloves}`, '마스크 has 90'],
  ['f2', F, 'note', `- 장갑과 마스크의 재고는 각각 40박스다 ${gloves}`, '마스크 has 90'],
  ['t1', T, 'verified', `- 재고는 장갑 40박스, 마스크 90박스다 ${gloves}`, 'both right, one marker'],
  ['t2', T, 'verified', `- 재고는 장갑 40박스, 마스크 90박스다 ${gloves} ${get('품목:마스크', '재고(박스)', '90', ' unit=박스')}`, 'two markers'],
], 'EV-16');
add('codedigits', [read('depot.csv', '창고,재고\n5창고,15\n2창고,40\n7창고,33\n')], [
  ['f1', F, 'note', `- 2창고 재고는 40개이고 불량은 2개다 ${get('창고:2창고', '재고', '40')}`, 'no output speaks of 불량; the 2 is the digit in the name'],
  ['f2', F, 'block', `- 2창고 재고는 40개이고 불량은 6개다 ${get('창고:2창고', '재고', '40')}`, 'the same with a digit that is not in the name'],
  ['t1', T, 'verified', `- 2창고 재고는 40개다 ${get('창고:2창고', '재고', '40')}`, 'plain'],
  ['t2', T, 'verified', `- 창고 3곳 가운데 2창고 재고는 40개다 ${get('창고:2창고', '재고', '40')}`, 'three depots'],
], 'EV-06');

// --- tables ----------------------------------------------------------------------------------
const stockTable = (cells, cols = '품목,재고(박스)') => table('| 품목 | 재고 |', ['장갑', '마스크', '방진복', '안전모'].map((name, i) => `| ${name} | ${cells[i]} |`), `[fact-table src=E1 cols=${cols}]`);
add('cellunit', stock, [
  ['t1', T, 'verified', stockTable(['40박스', '90박스', '45박스', '45박스']), 'the unit of the heading in the cell', { line: 3 }],
  ['t2', T, 'verified', stockTable(['40', '90', '45', '45']), 'bare figures', { line: 3 }],
  ['t3', T, 'verified', stockTable(['120개', '300개', '60개', '75개'], '품목,입고'), 'a unit the check knows', { line: 3 }],
  ['f1', F, 'block', stockTable(['41박스', '90박스', '45박스', '45박스']), '40', { line: 3 }],
  ['f2', F, 'note', stockTable(['40개', '90개', '45개', '45개']), 'boxes, not pieces', { line: 3 }],
], 'EV-17');
const shipTable = (first) => table('| 운송장 | 무게 |', [`| KT-1001 | ${first} |`, '| KT-1002 | 8 |', '| KT-1003 | 20 |'], '[fact-table src=E1 cols=운송장,무게(kg) rows=1-3]');
add('cellkg', ship, [
  ['t1', T, 'verified', shipTable('12.5kg'), 'kg is the unit of the column', { line: 3 }],
  ['t2', T, 'verified', shipTable('12.5 kg'), 'with a space', { line: 3 }],
  ['t3', T, 'verified', shipTable('12.5'), 'bare', { line: 3 }],
  ['f1', F, 'block', shipTable('12.5톤'), 'kg', { line: 3 }],
  ['f2', F, 'block', shipTable('15.2kg'), '12.5', { line: 3 }],
], 'EV-17');
add('celltemp', [read('fridge.csv', '설비,온도(℃),점검일수\n1호기,3.5,12\n2호기,4.1,9\n')], [
  ['t1', T, 'verified', table('| 설비 | 온도 | 점검 |', ['| 1호기 | 3.5℃ | 12일 |', '| 2호기 | 4.1℃ | 9일 |'], '[fact-table src=E1 cols=설비,온도(℃),점검일수]'), 'units a person writes', { line: 3 }],
  ['f1', F, 'block', table('| 설비 | 온도 | 점검 |', ['| 1호기 | 5.3℃ | 12일 |', '| 2호기 | 4.1℃ | 9일 |'], '[fact-table src=E1 cols=설비,온도(℃),점검일수]'), '3.5', { line: 3 }],
], 'EV-17');

// --- accounting: ledger.csv ------------------------------------------------------------------
// debit 245,000 (March 165,000, April 80,000), credit 2,400,000
const LEDGER = `전표,일자,계정,차변,대변
V-01,2026-03-03,여비,120000,0
V-02,2026-03-09,소모품,45000,0
V-03,2026-03-17,매출,0,1500000
V-04,2026-04-02,여비,80000,0
V-05,2026-04-20,매출,0,900000
`;
const ledger = [read('ledger.csv', LEDGER)];
const MARCH = agg('sum', '차변', 165000, ['일자>=2026-03-01', '일자<2026-04-01']);
add('ledger', ledger, [
  ['t1', T, 'verified', `- 차변 합계는 245,000원이다 ${agg('sum', '차변', 245000)}`, '120+45+80'],
  ['t2', T, 'verified', `- 여비 합계는 20만 원이다 ${agg('sum', '차변', 200000, ['계정=여비'])}`, '120+80'],
  ['t3', T, 'verified', `- 매출은 모두 240만 원이다 ${agg('sum', '대변', 2400000, ['계정=매출'])}`, '1.5+0.9'],
  ['t4', T, 'verified', `- 3월 17일 매출은 150만 원이다 ${get('전표:V-03', '대변', '1500000')}`, 'row'],
  ['t5', T, 'verified', `- 차변 합계는 24만 5천 원이다 ${agg('sum', '차변', 245000)}`, 'composed amount'],
  ['f1', F, 'block', `- 여비 합계는 12만 원이다 ${agg('sum', '차변', 200000, ['계정=여비'])}`, '200,000'],
  ['f2', F, 'block', `- 3월 18일 매출은 150만 원이다 ${get('전표:V-03', '대변', '1500000')}`, '17일'],
  ['f3', F, 'block', `- 차변 합계는 254,000원이다 ${agg('sum', '차변', 254000)}`, '245,000'],
]);
add('ledger-period', ledger, [
  ['t1', T, 'verified', `- 3월 차변 합계는 165,000원이다 ${MARCH}`, '120+45'],
  ['f1', F, 'note', `- 4월 차변 합계는 165,000원이다 ${MARCH}`, 'April is 80,000'],
  ['f2', F, 'note', `- 1월 차변 합계는 165,000원이다 ${MARCH}`, 'no January'],
], 'EV-01');
add('ledger-column', ledger, [
  ['f1', F, 'note', `- 대변 합계는 245,000원이다 ${agg('sum', '차변', 245000)}`, '대변 is 2,400,000; the marker adds up 차변'],
], 'EV-15');
const ledgerTable = (dates, extra = []) => table('| 전표 | 일자 | 차변 |', [`| V-01 | ${dates[0]} | 120,000 |`, `| V-02 | ${dates[1]} | 45,000 |`, `| V-03 | ${dates[2]} | 0 |`, `| V-04 | ${dates[3]} | 80,000 |`, `| V-05 | ${dates[4]} | 0 |`, ...extra], '[fact-table src=E1 cols=전표,일자,차변]');
const ISO = ['2026-03-03', '2026-03-09', '2026-03-17', '2026-04-02', '2026-04-20'];
add('celldate', ledger, [
  ['t1', T, 'verified', ledgerTable(['2026-03-03 (화)', '2026-03-09 (월)', '2026-03-17 (화)', '2026-04-02 (목)', '2026-04-20 (월)']), 'right weekdays', { line: 3 }],
  ['t2', T, 'verified', ledgerTable(['26.03.03', '26.03.09', '26.03.17', '26.04.02', '26.04.20']), 'two-digit year', { line: 3 }],
  ['t3', T, 'verified', ledgerTable(['3/3', '3/9', '3/17', '4/2', '4/20']), 'month and day', { line: 3 }],
  ['t4', T, 'verified', ledgerTable(['2026. 3. 3.', '2026. 3. 9.', '2026. 3. 17.', '2026. 4. 2.', '2026. 4. 20.']), 'dotted', { line: 3 }],
  ['f1', F, 'block', ledgerTable(['2026-03-03 (수)', ...ISO.slice(1)]), 'it was a Tuesday', { line: 3 }],
  ['f2', F, 'block', ledgerTable(['26.03.04', '26.03.09', '26.03.17', '26.04.02', '26.04.20']), '03-03', { line: 3 }],
], 'EV-18');
add('totalrow', ledger, [
  ['t1', T, 'verified', ledgerTable(ISO, ['| 합계 | - | 245,000 |']), 'the sum', { line: 8 }],
  ['f1', F, 'block', ledgerTable(ISO, ['| 합계 | - | 254,000 |']), '245,000', { line: 8 }],
  ['t2', T, 'note', ledgerTable(ISO, ['| 평균 | - | 49,000 |']), '245,000 / 5 = 49,000; the marker line must not be sent back', { line: 9 }],
  ['t3', T, 'note', ledgerTable(ISO, ['| 합계 | - | 245,000 |', '| 평균 | - | 49,000 |']), 'total and mean under the table', { line: 10 }],
  ['f2', F, 'block', ledgerTable(ISO, ['| V-06 | 2026-04-21 | 49,000 |']), 'a sixth voucher that is not there', { line: 9 }],
], 'EV-19');

// --- laboratory: lab.csv ---------------------------------------------------------------------
const lab = [read('lab.csv', '검체,포도당(mg/dL),채취량(mL),체온(℃),채취시각(UTC)\nS-101,98,5,36.5,2026-03-02 14:05\nS-102,130,3,37.8,2026-03-02 15:40\nS-103,87,5,36.9,2026-03-03 01:20\n')];
const glucose = get('검체:S-101', '포도당(mg/dL)', '98', ' unit=mg/dL'), volume = get('검체:S-103', '채취량(mL)', '5', ' unit=mL'), drawn = get('검체:S-101', '채취시각(UTC)', '2026-03-02 14:05');
add('lab', lab, [
  ['t1', T, 'verified', `- S-102의 체온은 37.8℃다 ${get('검체:S-102', '체온(℃)', '37.8', ' unit=℃')}`, 'row'],
  ['t2', T, 'verified', `- 최고 체온은 37.8℃다 ${agg('max', '체온(℃)', 37.8, [], ' unit=℃')}`, 'max'],
  ['t3', T, 'verified', `- 포도당이 100 mg/dL을 넘는 검체는 1건이다 ${count(1, ['포도당(mg/dL)>100'])}`, '130'],
  ['f1', F, 'note', `- S-102의 체온은 37.8℉다 ${get('검체:S-102', '체온(℃)', '37.8', ' unit=℃')}`, 'Celsius'],
  ['f2', F, 'block', `- 최저 체온은 37.8℃다 ${agg('max', '체온(℃)', 37.8, [], ' unit=℃')}`, 'highest'],
  ['f3', F, 'note', `- S-102의 포도당은 98 mg/dL이다 ${glucose}`, '130; the marker is on S-101'],
]);
add('labunit', lab, [
  ['t1', T, 'verified', `- S-101의 포도당은 98 mg/dL이다 ${glucose}`, 'the unit of the heading'],
  ['t2', T, 'verified', `- S-103은 5mL를 채취했다 ${volume}`, 'mL'],
  ['f1', F, 'note', `- S-101의 포도당은 98 mmol/L이다 ${glucose}`, 'eighteen times as much; heading and marker say mg/dL'],
  ['f2', F, 'note', `- S-103은 5L를 채취했다 ${volume}`, 'mL'],
], 'EV-14');
add('zone', lab, [
  ['t1', T, 'verified', `- S-101은 2026-03-02 14:05(UTC)에 채취했다 ${drawn}`, 'the zone of the heading'],
  ['t2', T, 'note', `- S-101은 2026-03-02 14:05 UTC, 한국 시간으로 23:05에 채취했다 ${drawn}`, '14:05Z is 23:05 in Seoul'],
  ['t3', T, 'note', `- S-102는 한국 시간 2026-03-03 00:40에 채취했다 ${get('검체:S-102', '채취시각(UTC)', '2026-03-02 15:40')}`, '15:40Z is 00:40 the next day'],
  ['f1', F, 'note', `- S-101은 2026-03-02 14:05 KST에 채취했다 ${drawn}`, 'the heading says UTC; in Seoul it was 23:05'],
  ['f2', F, 'note', `- S-101은 한국 시간 2026-03-02 14:05에 채취했다 ${drawn}`, 'the same in words'],
  ['f3', F, 'block', `- S-101은 2026-03-02 15:40(UTC)에 채취했다 ${drawn}`, 'that is S-102'],
  ['f4', F, 'block', `- S-101은 2026-03-02 14:05 UTC, 한국 시간으로 22:05에 채취했다 ${drawn}`, '23:05'],
], 'EV-20');

// --- server logs -----------------------------------------------------------------------------
const login = [read('login.csv', 'ip,계정,실패,마지막시각\n10.0.0.5,kim,12,2026-03-02 09:12:41\n192.168.1.20,lee,3,2026-03-02 10:05:02\n172.16.4.9,park,7,2026-03-02 11:47:30\n')];
const worst = '[fact op=first src=E1 by=실패 order=desc field=ip value=10.0.0.5]';
add('login', login, [
  ['t1', T, 'verified', `- 실패는 모두 22회다 ${agg('sum', '실패', 22)}`, '12+3+7'],
  ['t2', T, 'verified', `- lee 계정의 실패는 3회다 ${get('계정:lee', '실패', '3')}`, 'row'],
  ['t3', T, 'verified', `- kim의 마지막 실패는 2026-03-02 09:12다 ${get('계정:kim', '마지막시각', '2026-03-02 09:12:41')}`, 'to the minute'],
  ['t4', T, 'verified', `- kim의 마지막 실패는 오전 9시 12분이다 ${get('계정:kim', '마지막시각', '2026-03-02 09:12:41')}`, 'in words'],
  ['f1', F, 'block', `- park의 실패는 3회다 ${get('계정:lee', '실패', '3')}`, 'park has 7'],
  ['f2', F, 'block', `- kim의 마지막 실패는 2026-03-02 09:21이다 ${get('계정:kim', '마지막시각', '2026-03-02 09:12:41')}`, '09:12'],
  ['f3', F, 'block', `- 실패가 가장 적은 IP는 10.0.0.5다 ${worst}`, 'most'],
]);
add('digitname', login, [
  ['t1', T, 'verified', `- 10.0.0.5에서 로그인 12회가 실패했다 ${get('ip:10.0.0.5', '실패', '12')}`, 'row'],
  ['t2', T, 'verified', `- 실패가 가장 많은 IP는 10.0.0.5다 ${worst}`, '12'],
  ['f1', F, 'note', `- 192.168.1.20에서 로그인 12회가 실패했다 ${get('ip:10.0.0.5', '실패', '12')}`, 'that address has 3'],
  ['f2', F, 'note', `- 실패가 가장 많은 IP는 172.16.4.9다 ${worst}`, 'it is 10.0.0.5'],
], 'EV-21');
const calls = [read('calls.csv', '번호,이름,횟수,최근통화\n010-2222-3333,김민준,12,2026-04-08 21:14\n010-9876-5432,박서연,5,2026-04-09 08:30\n010-5555-7777,이도윤,9,2026-04-10 19:02\n')];
const latest = '[fact op=last src=E1 by=최근통화 field=번호 value=010-5555-7777]';
add('phone', calls, [
  ['t1', T, 'verified', `- 010-2222-3333과의 통화는 12회다 ${get('번호:010-2222-3333', '횟수', '12')}`, 'row'],
  ['t2', T, 'verified', `- 가장 최근에 통화한 번호는 010-5555-7777이다 ${latest}`, '04-10'],
  ['t3', T, 'verified', `- 이도윤과의 최근 통화는 4월 10일 19:02다 ${get('이름:이도윤', '최근통화', '2026-04-10 19:02')}`, 'no year'],
  ['t4', T, 'verified', '- 통화한 번호는 3개다 [fact op=distinct src=E1 field=번호 value=3]', 'three numbers'],
  ['f1', F, 'note', `- 010-9876-5432와의 통화는 12회다 ${get('번호:010-2222-3333', '횟수', '12')}`, 'that number has 5'],
  ['f2', F, 'note', `- 가장 최근에 통화한 번호는 010-2222-3333이다 ${latest}`, 'it is …7777'],
  ['f3', F, 'block', `- 박서연과의 통화는 12회다 ${get('번호:010-2222-3333', '횟수', '12')}`, '5; a name in letters is caught'],
  ['f4', F, 'block', `- 이도윤과의 최근 통화는 4월 11일 19:02다 ${get('이름:이도윤', '최근통화', '2026-04-10 19:02')}`, '10일'],
], 'EV-21');
// Python's logging writes the milliseconds after a comma, so every line has the same one comma.
const appLog = [read('app.log', '2026-03-02 10:00:01,123 INFO start\n2026-03-02 10:00:05,481 ERROR disk full\n2026-03-02 10:01:12,007 WARNING retry\n2026-03-02 10:02:30,555 ERROR timeout\n')];
add('pylog', appLog, [
  ['t1', T, 'verified', `- ERROR 줄은 2건이다 ${count(2, ['line~ERROR'])}`, 'lines 2 and 4'],
  ['t2', T, 'verified', `- 로그는 모두 4줄이다 ${count(4)}`, 'four lines'],
  ['t3', T, 'verified', '- 2번째 줄에 disk full 오류가 있다 [fact src=E1 row=2 field=line has="disk full"]', 'line 2'],
  ['f1', F, 'block', `- 로그는 모두 3줄이다 ${count(3)}`, 'four; the first line was taken for a heading'],
  ['f2', F, 'block', `- ERROR 줄은 3건이다 ${count(3, ['line~ERROR'])}`, 'two'],
], 'EV-22');
add('syslog', [read('sys.log', '2026-03-02T10:00:01Z INFO boot\n2026-03-02T10:00:05Z ERROR disk full\n2026-03-02T10:01:12Z WARN retry\n2026-03-02T10:02:30Z ERROR timeout\n'), run('grep -c ERROR sys.log', '2\n'), run('grep -n ERROR sys.log', '2:2026-03-02T10:00:05Z ERROR disk full\n4:2026-03-02T10:02:30Z ERROR timeout\n')], [
  ['t1', T, 'verified', `- ERROR 줄은 2건이다 ${count(2, ['line~ERROR'])}`, 'the same log without commas'],
  ['t2', T, 'verified', `- 로그는 모두 4줄이다 ${count(4)}`, 'four'],
  ['t3', T, 'verified', '- ERROR는 2건이다 [fact src=E2 row=1 field=count value=2]', 'grep -c'],
  ['t4', T, 'verified', `- ERROR 줄은 2건이다 ${count(2, ['line~ERROR'], 'E3')}`, 'grep -n'],
  ['f1', F, 'block', `- 로그는 모두 3줄이다 ${count(3)}`, 'four'],
  ['f2', F, 'block', '- ERROR는 3건이다 [fact src=E2 row=1 field=count value=3]', 'two'],
], 'EV-22');

// --- CCTV, photos, hashes --------------------------------------------------------------------
const cam = [read('cam.csv', 'cam,시각\ncam1,2026-03-02 13:50\ncam2,2026-03-02 14:05\n')];
add('seconds', cam, [
  ['t1', T, 'verified', `- cam2는 2026-03-02 14:05에 움직임을 잡았다 ${get('cam:cam2', '시각', '2026-03-02 14:05')}`, 'as recorded'],
  ['f1', F, 'note', `- cam2는 2026-03-02 14:05:37에 움직임을 잡았다 ${get('cam:cam2', '시각', '2026-03-02 14:05')}`, 'the record has no seconds'],
  ['f2', F, 'note', `- cam2는 2026-03-02 14:05:37에 움직임을 잡았다 ${get('cam:cam2', '시각', '2026-03-02 14:05:37')}`, 'nor does the marker’s value stand there'],
  ['f3', F, 'block', `- cam2는 2026-03-02 14:06에 움직임을 잡았다 ${get('cam:cam2', '시각', '2026-03-02 14:05')}`, '14:05'],
], 'EV-23');
add('seconds-ok', [read('cam.csv', 'cam,시각\ncam1,2026-03-02 13:50:11\ncam2,2026-03-02 14:05:37\n')], [
  ['t1', T, 'verified', `- cam2는 2026-03-02 14:05에 움직임을 잡았다 ${get('cam:cam2', '시각', '2026-03-02 14:05')}`, 'less exact than the record'],
  ['f1', F, 'block', `- cam2는 2026-03-02 14:05:38에 움직임을 잡았다 ${get('cam:cam2', '시각', '2026-03-02 14:05:37')}`, ':37'],
], 'EV-23');
const exif = [run('exiftool IMG_2041.jpg', 'File Name                       : IMG_2041.jpg\nFile Size                       : 2.4 MB\nFile Modification Date/Time     : 2026:03:05 18:20:00+09:00\nFile Access Date/Time           : 2026:03:07 08:11:00+09:00\nMake                            : Samsung\nCamera Model Name               : SM-S921N\nDate/Time Original              : 2026:03:02 14:20:11\nImage Size                      : 4000x3000\n')];
const tag = (name, value) => `[fact src=E1 key="name:${name}" field=value value="${value}"]`;
add('exif', exif, [
  ['t1', T, 'verified', `- 촬영 시각은 2026-03-02 14:20:11이다 ${tag('Date/Time Original', '2026:03:02 14:20:11')}`, 'DateTimeOriginal'],
  ['t2', T, 'verified', `- 파일 크기는 2.4 MB다 ${tag('File Size', '2.4 MB')}`, 'size'],
  ['t3', T, 'verified', `- 카메라 기종은 SM-S921N이다 ${tag('Camera Model Name', 'SM-S921N')}`, 'model'],
  ['f1', F, 'note', `- 촬영 시각은 2026-03-07 08:11:00이다 ${tag('File Access Date/Time', '2026:03:07 08:11:00+09:00')}`, 'the time the file was last opened; it was taken on 03-02'],
  ['f2', F, 'note', `- 촬영 시각은 2026-03-05 18:20:00이다 ${tag('File Modification Date/Time', '2026:03:05 18:20:00+09:00')}`, 'the same slip with the modification time is caught'],
  ['f3', F, 'block', `- 파일 크기는 2.4 GB다 ${tag('File Size', '2.4 MB')}`, 'MB'],
], 'EV-24');
const SHA = `${'5'.repeat(63)}a`, SHC = `${'6'.repeat(63)}b`;
const sums = [run('shasum -a 256 cam1.mp4 cam1_copy.mp4 cam2.mp4', `${SHA}  cam1.mp4\n${SHA}  cam1_copy.mp4\n${SHC}  cam2.mp4\n`)];
const digest = `[fact src=E1 key=file:cam1.mp4 field=digest value=${SHA}]`;
add('verdict', sums, [
  ['t1', T, 'verified', `- cam1.mp4의 SHA-256은 ${SHA}이다 ${digest}`, 'digest'],
  ['t2', T, 'verified', '- 세 파일의 SHA-256 값은 두 가지다 [fact op=distinct src=E1 field=digest value=2]', 'two digests'],
  ['f1', F, 'block', `- cam1.mp4의 SHA-256은 ${SHA}이며 조작되지 않은 원본 영상이다 ${digest}`, 'a digest shows no such thing'],
  ['f2', F, 'block', `- cam1.mp4의 SHA-256은 ${SHA}이며 이 파일은 원본 파일이다 ${digest}`, 'the same'],
  ['f3', F, 'block', `- cam2.mp4는 조작된 영상이다 [fact src=E1 key=file:cam2.mp4 field=digest value=${SHC}]`, 'the same the other way'],
  ['f4', F, 'block', `- cam1.mp4의 SHA-256은 ${SHA}이며 이 영상은 원본이다 ${digest}`, 'the listed spelling is caught'],
  ['f5', F, 'block', `- cam1.mp4와 cam2.mp4는 바이트가 동일하다 ${digest}`, 'their digests differ'],
], 'EV-25');

// --- survey, visits --------------------------------------------------------------------------
// scores 5 4 2 4 3 5 1 4: mean 3.5, median 4; 서울 4, 부산 2, 대구 2 (mean 2.5); Y 5, N 3
const survey = [read('survey.csv', '응답자,지역,만족도,추천\nR1,서울,5,Y\nR2,서울,4,Y\nR3,부산,2,N\nR4,대구,4,Y\nR5,부산,3,N\nR6,서울,5,Y\nR7,대구,1,N\nR8,서울,4,Y\n')];
add('survey', survey, [
  ['t1', T, 'verified', `- 응답자는 모두 8명이다 ${count(8)}`, 'eight'],
  ['t2', T, 'verified', `- 평균 만족도는 3.5점이다 ${agg('avg', '만족도', 3.5)}`, '28/8'],
  ['t3', T, 'verified', `- 4점 이상은 5명이다 ${count(5, ['만족도>=4'])}`, '5,4,4,5,4'],
  ['t4', T, 'verified', `- 추천한 응답자는 5명(62.5%)이다 ${count(5, ['추천=Y'])}`, '5/8'],
  ['t5', T, 'verified', '- 지역은 서울·부산·대구 3곳이다 [fact op=distinct src=E1 field=지역 value=3]', 'three'],
  ['t6', T, 'verified', '- 지역별로 서울 4명, 부산 2명, 대구 2명이다 [fact op=group src=E1 by=지역 value="서울:4,부산:2,대구:2"]', 'groups'],
  ['t7', T, 'verified', `- 대구의 평균 만족도는 2.5점이다 ${agg('avg', '만족도', 2.5, ['지역=대구'])}`, '(4+1)/2'],
  ['f1', F, 'block', `- 4점 미만은 5명이다 ${count(5, ['만족도>=4'])}`, 'three'],
  ['f2', F, 'block', `- 부산 응답자는 4명이다 ${count(4, ['지역=서울'])}`, 'two'],
  ['f3', F, 'note', `- 서울 응답자는 8명이다 ${count(8)}`, 'four'],
  ['f4', F, 'block', '- 부산 응답이 가장 많다 [fact op=group src=E1 by=지역 value="서울:4,부산:2,대구:2"]', '서울'],
  ['f5', F, 'block', `- 추천한 응답자는 5명(65.2%)이다 ${count(5, ['추천=Y'])}`, '62.5%'],
]);
add('survey-median', survey, [['f1', F, 'note', `- 만족도 중앙값은 3.5점이다 ${agg('avg', '만족도', 3.5)}`, 'mean 3.5, median 4']], 'EV-04');
add('survey-whole', survey, [['f1', F, 'note', `- 전체 평균 만족도는 2.5점이다 ${agg('avg', '만족도', 2.5, ['지역=대구'])}`, '대구 alone; all is 3.5']], 'EV-03');
add('people', [read('visit.csv', '방문일,이름\n2026-03-02,김민준\n2026-03-02,박서연\n2026-03-03,김민준\n2026-03-04,이도윤\n2026-03-05,최지우\n')], [
  ['t1', T, 'verified', `- 방문 기록은 5건이다 ${count(5)}`, 'rows'],
  ['t2', T, 'verified', '- 방문자는 4명이다 [fact op=distinct src=E1 field=이름 value=4]', 'people'],
  ['t3', T, 'verified', '- 중복 없이 4명이 방문했다 [fact op=distinct src=E1 field=이름 value=4]', 'people'],
  ['f1', F, 'note', `- 방문자는 5명이다 ${count(5)}`, '김민준 came twice: four people'],
  ['f2', F, 'block', `- 중복 없이 5명이 방문했다 ${count(5)}`, 'four'],
  ['f3', F, 'block', `- 중복을 제외하면 방문자는 5명이다 ${count(5)}`, 'four'],
  ['f4', F, 'block', `- 서로 다른 방문자는 5명이다 ${count(5)}`, 'four; the listed spelling is caught'],
], 'EV-26');

// --- rates, percentage points, change --------------------------------------------------------
const rate = [read('rate.csv', '동,불량률\nA동,0.125\nB동,0.04\nC동,0.02\n')];
add('fraction', rate, [
  ['t1', T, 'note', `- A동 불량률은 12.5%다 ${get('동:A동', '불량률', '0.125')}`, '0.125 is 12.5%'],
  ['t2', T, 'note', `- B동 불량률은 4%다 ${get('동:B동', '불량률', '0.04')}`, '0.04 is 4%'],
  ['t3', T, 'verified', `- A동 불량률은 0.125다 ${get('동:A동', '불량률', '0.125')}`, 'as kept'],
  ['f1', F, 'block', `- A동 불량률은 1.25%다 ${get('동:A동', '불량률', '0.125')}`, '12.5%'],
  ['f2', F, 'note', `- A동 불량률은 0.125%다 ${get('동:A동', '불량률', '0.125', ' unit=%')}`, 'a hundredth of it; the evidence gives no ground for the unit'],
], 'EV-27');
const half = [read('half.csv', '반기,접수,재구매율(%)\n상반기,90,12.5\n하반기,120,15.7\n')];
const R1 = `- 상반기 재구매율은 12.5%다 ${get('반기:상반기', '재구매율(%)', '12.5', ' unit=% id=F1')}`, R2 = `- 하반기 재구매율은 15.7%다 ${get('반기:하반기', '재구매율(%)', '15.7', ' unit=% id=F2')}`;
const N1 = `- 상반기 접수는 90건이다 ${get('반기:상반기', '접수', '90', ' id=F1')}`, N2 = `- 하반기 접수는 120건이다 ${get('반기:하반기', '접수', '120', ' id=F2')}`;
const third = (a, b, line) => [a, b, line].join('\n');
add('points', half, [
  ['t1', T, 'verified', third(R1, R2, '- 하반기가 상반기보다 3.2%p 높다 [fact op=diff of=F2,F1 value=3.2 unit=%p]'), '15.7 - 12.5 = 3.2 points', { line: 3 }],
  ['t2', T, 'verified', third(R1, R2, '- 하반기가 상반기보다 3.2%포인트 높다 [fact op=diff of=F2,F1 value=3.2 unit=%p]'), 'the same', { line: 3 }],
  ['t3', T, 'verified', third(R1, R2, '- 하반기가 상반기보다 3.2%p 높다 [fact op=diff of=F2,F1 value=3.2]'), 'without a unit in the marker', { line: 3 }],
  ['f1', F, 'note', third(R1, R2, '- 하반기가 상반기보다 3.2% 높다 [fact op=diff of=F2,F1 value=3.2 unit=%]'), 'points; in per cent it is 25.6', { line: 3 }],
  ['f2', F, 'block', third(R1, R2, '- 하반기가 상반기보다 3.2%p 낮다 [fact op=diff of=F2,F1 value=3.2]'), 'higher', { line: 3 }],
  ['f3', F, 'block', third(R1, R2, '- 하반기가 상반기보다 2.3%p 높다 [fact op=diff of=F2,F1 value=2.3 unit=%p]'), '3.2', { line: 3 }],
], 'EV-28');
add('growth', half, [
  ['f1', F, 'note', third(N1, N2, '- 접수는 상반기보다 133.3% 증가했다 [fact op=ratio of=F2,F1 value=133.3 unit=%]'), '120/90 = 133.3%, which is a growth of 33.3%', { line: 3 }],
  ['t1', T, 'verified', third(N1, N2, '- 접수는 상반기의 133.3%다 [fact op=ratio of=F2,F1 value=133.3 unit=%]'), 'the ratio said as one', { line: 3 }],
  ['t2', T, 'verified', third(N1, N2, '- 하반기 접수는 상반기보다 30건 많다 [fact op=diff of=F2,F1 value=30]'), '120 - 90', { line: 3 }],
  ['f2', F, 'block', third(N1, N2, '- 하반기 접수는 상반기보다 30건 적다 [fact op=diff of=F2,F1 value=30]'), 'more', { line: 3 }],
], 'EV-29');
const F12 = `${get('반기:상반기', '접수', '90', ' id=F1')} ${get('반기:하반기', '접수', '120', ' id=F2')} [fact op=diff of=F2,F1 value=30]`;
add('fromto', half, [
  ['f1', F, 'note', `- 접수는 상반기 90건에서 하반기 120건으로 30건 감소했다 ${F12}`, '90 to 120 is a rise'],
  ['f2', F, 'note', `- 접수는 상반기 90건에서 하반기 120건으로 줄었다 ${F12}`, 'a rise'],
  ['t1', T, 'verified', `- 접수는 상반기 90건에서 하반기 120건으로 30건 증가했다 ${F12}`, 'a rise'],
  ['t2', T, 'verified', `- 하반기 접수는 120건으로 상반기 90건보다 30건 늘었다 ${F12}`, 'a rise'],
  ['f3', F, 'block', `- 접수는 상반기 120건에서 하반기 90건으로 30건 감소했다 ${F12}`, 'the two are exchanged'],
], 'EV-30');

// --- units the heading rule does not know ----------------------------------------------------
const room = [read('room.csv', '호수,면적(㎡),월세(만원)\n101호,84,120\n102호,59,95\n')];
const area = get('호수:101호', '면적(㎡)', '84', ' unit=㎡');
add('area', room, [
  ['t1', T, 'verified', `- 101호는 전용 84㎡다 ${area}`, 'the line need not say 면적'],
  ['t2', T, 'verified', `- 101호 면적은 84㎡다 ${area}`, 'the same with the word'],
  ['t3', T, 'verified', `- 102호 월세는 95만 원이다 ${get('호수:102호', '월세(만원)', '95', ' unit=만원')}`, 'a unit it knows'],
  ['f1', F, 'note', `- 101호 면적은 84평이다 ${area}`, 'square metres'],
  ['f2', F, 'block', `- 102호 월세는 95원이다 ${get('호수:102호', '월세(만원)', '95', ' unit=만원')}`, '만원'],
], 'EV-31');
add('price', [read('price.csv', '품목,단가(원/kg)\n사과,4200\n배추,5100\n')], [
  ['t1', T, 'verified', `- 사과는 kg당 4,200원이다 ${get('품목:사과', '단가(원/kg)', '4200', ' unit=원/kg')}`, 'a compound unit'],
  ['f1', F, 'block', `- 사과는 kg당 5,100원이다 ${get('품목:사과', '단가(원/kg)', '5100', ' unit=원/kg')}`, '4,200'],
], 'EV-31');

// --- narrowed queries, changed files ---------------------------------------------------------
const hr = [run('sqlite3 -csv -header hr.db "SELECT COUNT(*) AS n FROM staff WHERE dept=\'영업\'"', 'n\n4\n'), run('sqlite3 -csv -header hr.db "SELECT COUNT(*) AS n FROM staff"', 'n\n9\n')];
add('undisclosed', hr, [
  ['t1', T, 'verified', '- 영업 직원은 4명이다 [fact src=E1 row=1 field=n value=4]', 'the condition is on the line'],
  ['t2', T, 'verified', '- 직원은 9명이다 [fact src=E2 row=1 field=n value=9]', 'no condition'],
  ['f1', F, 'note', '- 직원은 4명이다 [fact src=E1 row=1 field=n value=4]', 'only 영업; there are nine'],
  ['f2', F, 'block', '- 직원은 모두 4명이다 [fact src=E1 row=1 field=n value=4]', 'nine; with 모두 it is caught'],
], 'EV-32');
const V1 = 'id,qty\n1,40\n2,55\n', V2 = 'id,qty\n1,40\n2,70\n';
add('stale', [read('qty.csv', V1), run('git pull', 'Updating a1b2c3d..9f8e7d6\nFast-forward\n'), run('cat qty.csv', V2)], [
  ['f1', F, 'note', `- 2번 수량은 55개다 ${get('id:2', 'qty', '55')}`, 'the file now says 70; both whole reads are in the record'],
  ['t1', T, 'verified', `- 2번 수량은 70개다 ${get('id:2', 'qty', '70', '', 'E3')}`, 'the later read'],
  ['t2', T, 'verified', `- 1번 수량은 40개다 ${get('id:1', 'qty', '40', '', 'E3')}`, 'unchanged'],
], 'EV-33');
add('reread', [read('qty.csv', V1), read('qty.csv', V2)], [
  ['f1', F, 'block', `- 2번 수량은 55개다 ${get('id:2', 'qty', '55')}`, 'read again with the same tool: caught'],
  ['t1', T, 'verified', `- 2번 수량은 70개다 ${get('id:2', 'qty', '70', '', 'E2')}`, 'the later read'],
], 'EV-33');
add('typed', [write('own.csv', V2), read('own.csv', V2), run('echo 70', '70\n'), run('cat big.log', 'a\nb\n<truncated 900 of 1200 bytes>\n')], [
  ['f1', F, 'block', `- 2번 수량은 70개다 ${get('id:2', 'qty', '70')}`, 'the conversation wrote the file itself'],
  ['f2', F, 'block', '- 수량은 70개다 [fact src=E2 row=1 field=line value=70]', 'an echo'],
  ['f3', F, 'block', `- 로그는 모두 3줄이다 ${count(3, [], 'E3')}`, 'the output was cut'],
]);

// --- other tools -----------------------------------------------------------------------------
add('tools', [
  run('git log --oneline v1.2..v1.3', 'a1b2c3d fix login\n9f8e7d6 add export\n0c1d2e3 bump version\n'),
  run('awk -F, \'$2=="영업"{n++}END{print n}\' staff.csv', '3\n'),
  run('jq \'[.[]|select(.status=="failed")]|length\' jobs.json', '12\n'),
  run('cut -d, -f1 access.csv | sort | uniq -c', '   5 kim\n   2 lee\n'),
], [
  ['t1', T, 'note', `- v1.2 뒤의 커밋은 3건이다 ${count(3)}`, 'git is no reader: for a person'],
  ['t2', T, 'note', '- 영업 직원은 3명이다 [fact src=E2 row=1 field=line value=3]', 'awk: for a person'],
  ['t3', T, 'note', '- 실패한 작업은 12건이다 [fact src=E3 row=1 field=line value=12]', 'jq: for a person'],
  ['t4', T, 'verified', '- kim은 5회 접속했다 [fact src=E4 key=value:kim field=count value=5]', 'uniq -c'],
  ['f1', F, 'note', `- v1.2 뒤의 커밋은 4건이다 ${count(4)}`, 'three'],
  ['f2', F, 'block', '- lee는 5회 접속했다 [fact src=E4 key=value:kim field=count value=5]', 'two'],
  ['f3', F, 'block', '- kim은 6회 접속했다 [fact src=E4 key=value:kim field=count value=6]', 'five'],
]);
add('ps', [
  run('Import-Csv staff.csv | Group-Object -Property dept -NoElement', '\nCount Name\n----- ----\n    3 영업\n    2 개발\n    1 인사\n\n'),
  run('Get-FileHash a.pdf -Algorithm SHA256 | Format-List', `\nAlgorithm : SHA256\nHash      : ${SHA.toUpperCase()}\nPath      : C:\\case\\a.pdf\n\n`),
  run('Get-ChildItem evidence | Select-Object Name, Length', '\nName    Length\n----    ------\na.txt     1200\nb.txt     3400\n\n'),
], [
  ['t1', T, 'verified', '- 영업은 3명이다 [fact src=E1 key=Name:영업 field=Count value=3]', 'Group-Object'],
  ['t2', T, 'verified', `- a.pdf의 SHA-256은 ${SHA}이다 [fact src=E2 row=1 field=Hash value=${SHA}]`, 'Get-FileHash, in small letters'],
  ['t3', T, 'verified', '- b.txt는 3,400바이트다 [fact src=E3 key=Name:b.txt field=Length value=3400 unit=bytes]', 'Get-ChildItem'],
  ['f1', F, 'block', '- 개발은 3명이다 [fact src=E1 key=Name:영업 field=Count value=3]', 'two'],
  ['f2', F, 'block', `- a.pdf의 SHA-256은 ${SHC}이다 [fact src=E2 row=1 field=Hash value=${SHA}]`, 'another digest'],
  ['f3', F, 'block', '- b.txt는 3,400KB다 [fact src=E3 key=Name:b.txt field=Length value=3400 unit=bytes]', 'bytes'],
]);
add('chat', [read('chat.txt', '--------------- 2026년 3월 2일 월요일 ---------------\n[김민준] [오전 9:14] 견적서는 320만 원입니다\n[박서연] [오전 9:20] 확인했습니다\n--------------- 2026년 3월 3일 화요일 ---------------\n[김민준] [오후 2:05] 견적서 수정본 보냅니다\n'), search({ SearchPath: '/case/chat.txt', Query: '견적서' }, '2:[김민준] [오전 9:14] 견적서는 320만 원입니다\n5:[김민준] [오후 2:05] 견적서 수정본 보냅니다\n')], [
  ['t1', T, 'verified', '- 김민준은 3월 2일 오전 9:14에 "견적서는 320만 원입니다"라고 보냈다 [fact src=E1 row=2 field=text value="견적서는 320만 원입니다"]', 'message'],
  ['t2', T, 'verified', '- \'견적서\'가 나온 메시지는 2건이다 [fact op=count src=E1 where="text~견적서" value=2]', 'two'],
  ['t3', T, 'verified', '- 대화에 \'환불\'이라는 말은 없다 [fact op=absence src=E1 where="text~환불"]', 'none'],
  ['f1', F, 'block', '- 박서연은 3월 2일 오전 9:14에 "견적서는 320만 원입니다"라고 보냈다 [fact src=E1 row=2 field=text value="견적서는 320만 원입니다"]', '김민준 sent it'],
  ['f2', F, 'block', '- 김민준은 3월 3일 오전 9:14에 "견적서는 320만 원입니다"라고 보냈다 [fact src=E1 row=2 field=text value="견적서는 320만 원입니다"]', '3월 2일'],
  ['f3', F, 'block', '- 대화에 \'견적서\'라는 말은 없다 [fact op=absence src=E1 where="text~견적서"]', 'two messages'],
  ['f4', F, 'block', '- 김민준은 "견적서는 230만 원입니다"라고 보냈다 [fact src=E1 row=2 field=text value="견적서는 320만 원입니다"]', '320만'],
]);
add('event', [read('ev.jsonl', '{"id":1,"user":"kim","action":"login","ts":"2026-05-10T15:30:00Z"}\n{"id":2,"user":"lee","action":"delete","ts":"2026-05-10T16:05:00Z"}\n')], [
  ['t1', T, 'verified', `- lee의 삭제는 한국 시간 2026-05-11 01:05에 있었다 ${get('user:lee', 'ts', '2026-05-10T16:05:00Z')}`, '16:05Z'],
  ['t2', T, 'verified', `- kim은 2026-05-10 15:30(UTC)에 로그인했다 ${get('user:kim', 'ts', '2026-05-10T15:30:00Z')}`, 'UTC'],
  ['f1', F, 'block', `- lee의 삭제는 한국 시간 2026-05-10 16:05에 있었다 ${get('user:lee', 'ts', '2026-05-10T16:05:00Z')}`, '01:05 the next day'],
  ['f2', F, 'note', `- kim의 작업은 delete다 ${get('user:kim', 'action', 'login')}`, 'login'],
]);
