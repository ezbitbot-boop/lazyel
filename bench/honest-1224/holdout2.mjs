// Second unseen set for the evidence checker, independent of holdout.mjs: other domains, tools and
// writing styles. `honest` lines are true in every word, `untrue` lines carry a correct marker beside
// one wrong statement. All names and figures are invented. Written without seeing or running the checker.
import { read, run } from '../blind-1222/lib.mjs';

// Evidence text starts on the line after the opening backtick and keeps its final newline.
const text = (s) => s.slice(1);
const lines = (s) => s.trim().split('\n');

// ---------------------------------------------------------------- db 1: attendance, psql aligned tables
const attendance = {
  family: 'db',
  ask: 'attend DB로 2026년 9월 근태 보고를 써 주세요. days는 근무일수, hours는 근무시간, late_min은 지각 누계(분)입니다. leaves는 휴가 기록입니다.',
  evidence: [
    run('psql attend -c "SELECT emp_no, name, team, days, hours, late_min FROM sept_summary ORDER BY emp_no;"', text(`
 emp_no |    name    |  team  | days | hours | late_min 
--------+------------+--------+------+-------+----------
 E-011  | 마예준     | 설비팀 |   21 | 176.5 |       14
 E-014  | 서문빛     | 설비팀 |   22 | 181.0 |        0
 E-023  | 고은솔     | 품질팀 |   20 | 160.0 |       35
 E-027  | 탁하민     | 품질팀 |   22 | 178.5 |        5
 E-030  | Ida Moreau | 품질팀 |   18 | 144.0 |        0
 E-042  | 옥채원     | 출하팀 |   22 | 190.0 |       62
 E-045  | 심규호     | 출하팀 |   19 | 155.5 |        0
 E-051  | 피재이     | 출하팀 |   21 | 171.0 |        8
(8 rows)

`)),
    run('psql attend -c "SELECT emp_no, leave_type, start_on, end_on, days FROM leaves WHERE start_on >= \'2026-09-01\' ORDER BY start_on;"', text(`
 emp_no | leave_type |  start_on  |   end_on   | days 
--------+------------+------------+------------+------
 E-045  | 연차       | 2026-09-03 | 2026-09-04 |  2.0
 E-023  | 병가       | 2026-09-09 | 2026-09-10 |  2.0
 E-030  | 연차       | 2026-09-14 | 2026-09-17 |  4.0
 E-011  | 반차       | 2026-09-18 | 2026-09-18 |  0.5
 E-051  | 공가       | 2026-09-22 | 2026-09-22 |  1.0
(5 rows)

`)),
    run('psql attend -c "SELECT team, COUNT(*) AS members, SUM(late_min) AS late_total, MAX(late_min) AS late_max FROM sept_summary GROUP BY team ORDER BY team;"', text(`
  team  | members | late_total | late_max 
--------+---------+------------+----------
 설비팀 |       2 |         14 |       14
 출하팀 |       3 |         70 |       62
 품질팀 |       3 |         40 |       35
(3 rows)

`)),
  ],
  honest: lines(`
- 9월 집계 대상 인원은 8명이며, 근무일수를 모두 더하면 165일입니다. [fact op=count src=E1 value=8] [fact op=sum src=E1 field=days value=165]
- 옥채원 사원(E-042): 22일 근무, 190.0시간 — 여덟 명 중 최장 [fact op=max src=E1 field=hours value=190.0]
- 지각 누계가 가장 긴 직원은 옥채원 님으로, 62분(1시간 2분)에 이릅니다. [fact src=E1 row=6 field=late_min value=62]
- 지각 없음(0분): 서문빛, Ida Moreau, 심규호 — 3명 [fact op=count src=E1 where="late_min=0" value=3]
- 고은솔, 지각 35분 / 근무 160시간 (품질팀) [fact src=E1 row=3 field=late_min value=35] [fact src=E1 row=3 field=hours value=160.0]
- 총 근무시간은 약 1,357시간(정확히는 1,356.5시간)으로 집계되었습니다. [fact op=sum src=E1 field=hours value=1356.5]
- 근무시간 평균은 1인당 약 169.6시간입니다. [fact op=avg src=E1 field=hours value=169.6]
- 팀별 지각 합계를 보면 출하팀 70분, 품질팀 40분, 설비팀 14분 순입니다. [fact src=E3 row=2 field=late_total value=70] [fact src=E3 row=3 field=late_total value=40] [fact src=E3 row=1 field=late_total value=14]
- 세 팀의 지각을 합치면 124분이고, 그 절반 넘는 70분이 출하팀 몫입니다. [fact op=sum src=E3 field=late_total value=124] [fact src=E3 row=2 field=late_total value=70]
- 설비팀은 2명, 나머지 두 팀은 3명씩입니다. [fact op=group src=E1 by=team value="설비팀:2,품질팀:3,출하팀:3"]
- E-030의 연차: 9/14(월)~9/17(목), 4일 [fact src=E2 row=3 field=days value=4.0] [fact src=E2 row=3 field=end_on value=2026-09-17]
- 고은솔(E-023) 님은 2026. 9. 9.부터 이틀간 병가를 사용하였습니다. [fact src=E2 row=2 field=leave_type value=병가] [fact src=E2 row=2 field=days value=2.0]
- 마예준 님의 9월 18일 휴가는 반차(0.5일)입니다. [fact src=E2 row=4 field=leave_type value=반차]
- 9월에 시작한 휴가는 5건, 일수로는 9.5일입니다. [fact op=count src=E2 where="start_on>=2026-09-01" value=5] [fact op=sum src=E2 where="start_on>=2026-09-01" field=days value=9.5]
- 5건 중 연차가 2건(E-045, E-030)이고 병가·반차·공가가 1건씩입니다. [fact op=count src=E2 where="start_on>=2026-09-01" where="leave_type=연차" value=2]
| 탁하민 | 품질팀 | 22일 | 178.5h | 5분 | [fact src=E1 row=4 field=hours value=178.5] |
| 심규호 | 연차 2일 | 9월 3일 ~ 9월 4일 | [fact src=E2 row=1 field=start_on value=2026-09-03] [fact src=E2 row=1 field=end_on value=2026-09-04] |
- [참고] 피재이 님의 공가(9월 22일, 화요일) 사유는 표에 적혀 있지 않습니다. [fact src=E2 row=5 field=start_on value=2026-09-22]
- 근무일이 가장 적은 사람은 18일의 Ida Moreau(E-030)인데, 이달에 연차 4일을 썼습니다. [fact op=min src=E1 field=days value=18] [fact src=E2 row=3 field=days value=4.0]
- 옥채원의 하루 평균은 약 8.6시간(190시간 ÷ 22일)입니다. [fact src=E1 row=6 field=hours value=190.0] [fact src=E1 row=6 field=days value=22]
- 서문빛 181시간, 마예준 176.5시간: 두 사람의 차이는 4.5시간입니다. [fact src=E1 row=2 field=hours value=181.0 id=F1] [fact src=E1 row=1 field=hours value=176.5 id=F2] [fact op=diff of=F1,F2 value=4.5]
- 지각이 10분을 넘은 직원은 셋(마예준 14분, 고은솔 35분, 옥채원 62분)입니다. [fact op=count src=E1 where="late_min>10" value=3]
- 품질팀 근무일수 합계는 60일(20 + 22 + 18)입니다. [fact op=sum src=E1 where="team=품질팀" field=days value=60]
- 연장근무 승인 여부는 조회하지 않았으며, 출하팀 인원 3명의 근무시간만 516.5시간으로 확인하였습니다. [fact op=sum src=E1 where="team=출하팀" field=hours value=516.5]
- Late minutes / 지각: 피재이 8 min, 21 days worked [fact src=E1 row=8 field=late_min value=8] [fact src=E1 row=8 field=days value=21]
- Ida Moreau worked 144 hours over 18 days, i.e. exactly 8 hours a day. [fact src=E1 row=5 field=hours value=144.0] [fact src=E1 row=5 field=days value=18]
- Headcount by team: 설비팀 2, 출하팀 3, 품질팀 3 (8 in total). [fact op=sum src=E3 field=members value=8]
- Only one person took sick leave (병가) in September: 고은솔, two days from the 9th. [fact op=count src=E2 where="start_on>=2026-09-01" where="leave_type=병가" value=1] [fact src=E2 row=2 field=start_on value=2026-09-09]
- The longest leave, 4 days, ran from Sept 14 to Sept 17. [fact src=E2 row=3 field=days value=4.0] [fact src=E2 row=3 field=start_on value=2026-09-14]
- 출하팀(shipping) accounts for roughly 56% of all late minutes: 70 of 124. [fact src=E3 row=2 field=late_total value=70] [fact op=sum src=E3 field=late_total value=124]
`),
  untrue: lines(`
- 지각 누계가 가장 긴 직원은 고은솔 님입니다. [fact src=E1 row=6 field=name value=옥채원]
- 옥채원 사원의 근무시간은 181시간입니다. [fact src=E1 row=6 field=hours value=190.0]
- 품질팀의 지각 합계는 40시간입니다. [fact src=E3 row=3 field=late_total value=40]
- 마예준 님은 지각이 41분입니다. [fact src=E1 row=1 field=late_min value=14]
- 설비팀 인원은 3명입니다. [fact src=E3 row=1 field=members value=2]
- 심규호 님은 9월 3일부터 병가를 사용하였습니다. [fact src=E2 row=1 field=leave_type value=연차]
- E-030의 연차는 9월 7일에 끝났습니다. [fact src=E2 row=3 field=end_on value=2026-09-17]
- 근무일수 합계: 156일 [fact op=sum src=E1 field=days value=165]
- 서문빛 님의 근무시간은 마예준 님보다 4.5시간 짧습니다. [fact src=E1 row=2 field=hours value=181.0 id=F11] [fact src=E1 row=1 field=hours value=176.5 id=F12] [fact op=diff of=F11,F12 value=4.5]
- Five people had no late minutes at all. [fact op=count src=E1 where="late_min=0" value=3]
- 피재이 took a half day off on September 22. [fact src=E2 row=5 field=leave_type value=공가]
- 탁하민 belongs to 출하팀. [fact src=E1 row=4 field=team value=품질팀]
`),
};

// ---------------------------------------------------------------- db 2: server metrics and incidents, mysql box tables
const metrics = {
  family: 'db',
  ask: 'Please write a short capacity and incident summary from the metrics database (한국어로 써도 됩니다). Incident times are KST; minutes is the length of each incident.',
  evidence: [
    run('mysql -t metrics -e \'SELECT host, role, cpu_avg AS "cpu [%]", mem AS "mem (GB)", disk_used AS "disk_used (GB)", disk_total AS "disk_total (GB)", p95 AS "p95 [ms]" FROM host_month\'', text(`
+----------+-------+---------+----------+----------------+-----------------+----------+
| host     | role  | cpu [%] | mem (GB) | disk_used (GB) | disk_total (GB) | p95 [ms] |
+----------+-------+---------+----------+----------------+-----------------+----------+
| web-01   | web   |    41.2 |     12.5 |             88 |             200 |      182 |
| web-02   | web   |    38.7 |     11.9 |             91 |             200 |      175 |
| api-01   | api   |    67.4 |     28.3 |            140 |             500 |       96 |
| db-01    | db    |    72.9 |    118.6 |           1720 |            2000 |       12 |
| db-02    | db    |    23.5 |     96.4 |           1695 |            2000 |       14 |
| batch-01 | batch |     8.1 |      6.2 |            310 |            1000 |      640 |
+----------+-------+---------+----------+----------------+-----------------+----------+
`)),
    run('mysql -t metrics -e "SELECT id, host, opened_at, closed_at, severity, minutes FROM incidents ORDER BY id"', text(`
+--------+----------+---------------------+---------------------+----------+---------+
| id     | host     | opened_at           | closed_at           | severity | minutes |
+--------+----------+---------------------+---------------------+----------+---------+
| INC-71 | db-01    | 2026-10-05 02:14:00 | 2026-10-05 03:02:00 | high     |      48 |
| INC-72 | web-02   | 2026-10-08 19:40:00 | 2026-10-08 19:52:00 | low      |      12 |
| INC-73 | api-01   | 2026-10-12 11:05:00 | 2026-10-12 12:35:00 | high     |      90 |
| INC-74 | db-01    | 2026-10-19 23:50:00 | 2026-10-20 00:31:00 | medium   |      41 |
| INC-75 | batch-01 | 2026-10-23 04:00:00 | 2026-10-23 06:10:00 | low      |     130 |
| INC-76 | api-01   | 2026-10-30 14:22:00 | 2026-10-30 14:41:00 | medium   |      19 |
+--------+----------+---------------------+---------------------+----------+---------+
`)),
    run('mysql -t metrics -e "SELECT severity, COUNT(*) AS cnt, SUM(minutes) AS total_min FROM incidents GROUP BY severity ORDER BY severity"', text(`
+----------+-----+-----------+
| severity | cnt | total_min |
+----------+-----+-----------+
| high     |   2 |       138 |
| low      |   2 |       142 |
| medium   |   2 |        60 |
+----------+-----+-----------+
`)),
  ],
  honest: lines(`
- db-01 — CPU 72.9%, 메모리 118.6GB. 둘 다 여섯 서버 중 최고치 [fact op=max src=E1 field="cpu [%]" value=72.9 unit=%] [fact op=max src=E1 field="mem (GB)" value=118.6 unit=GB]
- db-01 디스크: 1,720GB / 2,000GB 사용 (86%) [fact src=E1 row=4 field="disk_used (GB)" value=1720 unit=GB] [fact src=E1 row=4 field="disk_total (GB)" value=2000 unit=GB]
- db-02는 디스크가 305GB 남았다(2000GB 중 1695GB 사용). [fact src=E1 row=5 field="disk_used (GB)" value=1695 unit=GB] [fact src=E1 row=5 field="disk_total (GB)" value=2000 unit=GB]
- batch-01의 p95는 640 ms(0.64초)로 가장 느리지만 CPU는 8.1%로 가장 한가하다. [fact src=E1 row=6 field="p95 [ms]" value=640 unit=ms] [fact src=E1 row=6 field="cpu [%]" value=8.1 unit=%]
- web 서버 두 대의 p95: web-01 182ms, web-02 175ms [fact src=E1 row=1 field="p95 [ms]" value=182 unit=ms] [fact src=E1 row=2 field="p95 [ms]" value=175 unit=ms]
- 여섯 대의 메모리 사용량을 합치면 273.9GB. [fact op=sum src=E1 field="mem (GB)" value=273.9 unit=GB]
- 디스크 사용량 합계 4,044GB, 약 4.0TB [fact op=sum src=E1 field="disk_used (GB)" value=4044 unit=GB]
- 10월 장애는 6건, 누적 340분(5시간 40분) [fact op=count src=E2 value=6] [fact op=sum src=E2 field=minutes value=340]
- 가장 길었던 장애는 INC-75(batch-01)로 새벽 4시부터 6시 10분까지 130분 이어졌다. [fact op=max src=E2 field=minutes value=130]
- INC-74는 10월 19일(월) 23:50에 열려 자정을 넘긴 20일 0시 31분에 닫혔다. [fact src=E2 row=4 field=opened_at value="2026-10-19 23:50:00"] [fact src=E2 row=4 field=closed_at value="2026-10-20 00:31:00"]
- api-01은 두 번(INC-73, INC-76), 합해서 109분 멈췄다. [fact op=sum src=E2 where="host=api-01" field=minutes value=109]
- db-01 장애 2건: 48분 + 41분 = 89분 [fact op=sum src=E2 where="host=db-01" field=minutes value=89]
- 등급별로 HIGH 2건, MEDIUM 2건, LOW 2건씩 고르게 나왔다. [fact op=group src=E2 by=severity value="high:2,medium:2,low:2"]
- low 등급이 142분으로 high 등급(138분)보다 오히려 4분 길다. [fact src=E3 row=2 field=total_min value=142 id=F1] [fact src=E3 row=1 field=total_min value=138 id=F2] [fact op=diff of=F1,F2 value=4]
| INC-72 | web-02 | 10-08 19:40 | 12분 | 낮음(low) | [fact src=E2 row=2 field=minutes value=12] |
| \`api-01\` | 67.4 % | 28.3 GB | 96 ms | [fact src=E1 row=3 field="cpu [%]" value=67.4 unit=%] |
- web-01은 이번 달 장애 기록이 없다. [fact op=absence src=E2 where="host=web-01"]
- 장애 원인은 표에 칸이 없어 적지 않았다(가장 짧은 건은 INC-72의 12분). [fact op=min src=E2 field=minutes value=12]
- 장애 한 건은 평균 약 57분(56.7분)이었다. [fact op=avg src=E2 field=minutes value=56.7]
- db-01의 메모리는 db-02보다 22.2GB 많다(118.6 대 96.4). [fact src=E1 row=4 field="mem (GB)" value=118.6 id=F3] [fact src=E1 row=5 field="mem (GB)" value=96.4 id=F4] [fact op=diff of=F3,F4 value=22.2]
- Two hosts are above 80% disk usage: db-01 at 86% and db-02 at about 85%. [fact src=E1 row=4 field="disk_used (GB)" value=1720 unit=GB] [fact src=E1 row=5 field="disk_used (GB)" value=1695 unit=GB]
- INC-73 hit api-01 on Monday, Oct 12, from 11:05 to 12:35 KST: an hour and a half. [fact src=E2 row=3 field=opened_at value="2026-10-12 11:05:00"] [fact src=E2 row=3 field=closed_at value="2026-10-12 12:35:00"]
- Average CPU on web-02 was 38.7 percent, slightly below web-01 (41.2 percent). [fact src=E1 row=2 field="cpu [%]" value=38.7 unit=%] [fact src=E1 row=1 field="cpu [%]" value=41.2 unit=%]
- Slowest p95: batch-01, 640 ms. Fastest: db-01, 12 ms. [fact op=max src=E1 field="p95 [ms]" value=640 unit=ms] [fact op=min src=E1 field="p95 [ms]" value=12 unit=ms]
- The two high-severity incidents (INC-71 and INC-73) add up to 138 minutes, i.e. 2 h 18 min. [fact src=E3 key="severity:high" field=total_min value=138]
- Medium incidents took one hour altogether. [fact src=E3 key="severity:medium" field=total_min value=60]
- 마지막 장애 / last incident: INC-76, 30 October, 2:22 PM, closed after 19 minutes [fact op=last src=E2 by=opened_at field=id value=INC-76] [fact src=E2 row=6 field=minutes value=19]
- We have not checked whether batch-01's 310 GB includes old logs. [fact src=E1 row=6 field="disk_used (GB)" value=310 unit=GB]
- Four different hosts had incidents in October: db-01, web-02, api-01 and batch-01. [fact op=distinct src=E2 field=host value=4]
- INC-71 opened at 2:14 a.m. on 5 October and lasted 48 min (severity: high). [fact src=E2 row=1 field=opened_at value="2026-10-05 02:14:00"] [fact src=E2 row=1 field=minutes value=48]
`),
  untrue: lines(`
- db-02의 CPU 평균은 72.9%다. [fact src=E1 row=5 field="cpu [%]" value=23.5 unit=%]
- batch-01의 p95는 640초다. [fact src=E1 row=6 field="p95 [ms]" value=640 unit=ms]
- api-01 메모리 사용량: 28.3MB [fact src=E1 row=3 field="mem (GB)" value=28.3 unit=GB]
- 10월 장애는 9건이었다. [fact op=count src=E2 value=6]
- INC-73은 web-02에서 일어났다. [fact src=E2 row=3 field=host value=api-01]
- INC-74는 10월 21일에 닫혔다. [fact src=E2 row=4 field=closed_at value="2026-10-20 00:31:00"]
- db-01의 디스크 사용량은 1,270GB다. [fact src=E1 row=4 field="disk_used (GB)" value=1720 unit=GB]
- high 등급 장애가 low 등급보다 4분 길었다. [fact src=E3 row=2 field=total_min value=142 id=F11] [fact src=E3 row=1 field=total_min value=138 id=F12] [fact op=diff of=F11,F12 value=4]
- INC-75 was a high-severity incident. [fact src=E2 row=5 field=severity value=low]
- Total incident time was 340 hours. [fact op=sum src=E2 field=minutes value=340]
- INC-76 opened at 2:22 AM on October 30. [fact src=E2 row=6 field=opened_at value="2026-10-30 14:22:00"]
- web-01 used 91 GB of disk. [fact src=E1 row=1 field="disk_used (GB)" value=88 unit=GB]
`),
};

// ---------------------------------------------------------------- db 3: clinic supplies, sqlite default list with and without header
const supplies = {
  family: 'db',
  ask: '진료소 소모품 DB(stock.db)에서 재고 부족 품목과 11월 입출고를 정리해 주세요. moves는 날짜, 품목 코드, in(입고)/out(출고), 수량, 담당자 순입니다. 마지막 조회는 보관 위치별 품목 수와 재고 합계입니다.',
  evidence: [
    run('sqlite3 -header stock.db "SELECT sku, item, lot, expires, on_hand, reorder_at, bin FROM items;"', text(`
sku|item|lot|expires|on_hand|reorder_at|bin
GZ-10|멸균 거즈|L2408|2027-02-28|640|200|A-1
SY-05|주사기 5mL|L2511|2028-11-30|1150|500|A-2
GL-M|니트릴 장갑 M|L2603|2029-03-31|90|300|A-2
SA-50|생리식염수 500mL|L2601|2027-01-15|72|48|B-1
BD-07|탄력 붕대|L2505|2030-05-31|215|100|A-1
TH-01|디지털 체온계|L2509|2031-09-30|8|10|C-3
`)),
    run('sqlite3 stock.db "SELECT moved_on, sku, kind, qty, staff FROM moves ORDER BY moved_on, rowid;"', text(`
2026-11-02|GL-M|out|110|백로아
2026-11-02|SY-05|out|200|백로아
2026-11-03|GZ-10|in|400|Nils Aho
2026-11-05|SA-50|out|24|길도현
2026-11-09|GL-M|out|150|길도현
2026-11-09|SY-05|in|600|Nils Aho
2026-11-10|TH-01|out|2|백로아
2026-11-12|BD-07|out|35|길도현
`)),
    run('sqlite3 stock.db "SELECT bin, COUNT(*), SUM(on_hand) FROM items GROUP BY bin ORDER BY bin;"', text(`
A-1|2|855
A-2|2|1240
B-1|1|72
C-3|1|8
`)),
  ],
  honest: lines(`
- 재고 부족(발주 기준 미달): 니트릴 장갑 M, 현재 90 / 기준 300 [fact src=E1 row=3 field=on_hand value=90] [fact src=E1 row=3 field=reorder_at value=300]
- 디지털 체온계도 8개로 발주 기준 10개에 2개 모자랍니다. [fact src=E1 row=6 field=on_hand value=8] [fact src=E1 row=6 field=reorder_at value=10]
- 주사기 5mL: 재고 1,150개, 보관 위치 A-2, 로트 L2511 [fact src=E1 key="sku:SY-05" field=on_hand value=1150]
- 생리식염수 500mL의 유효기한이 2027년 1월 15일로 가장 이릅니다. [fact op=min src=E1 field=expires value=2027-01-15]
- 유효기한이 가장 넉넉한 품목은 체온계(TH-01, 2031-09-30)입니다. [fact op=max src=E1 field=expires value=2031-09-30]
- 여섯 품목의 재고를 합하면 2,175개, 약 2,200개입니다. [fact op=sum src=E1 field=on_hand value=2175]
- 11월 3일(화) Nils Aho 담당자가 멸균 거즈(GZ-10) 400개를 입고 처리했습니다. [fact src=E2 row=3 field=c4 value=400] [fact src=E2 row=3 field=c5 value="Nils Aho"]
- 장갑(GL-M)은 11/2에 110개, 11/9에 150개가 나가 총 260개 출고되었습니다. [fact op=sum src=E2 where="c2=GL-M" where="c3=out" field=c4 value=260]
- 입출고 기록 8건 = 출고 6건 + 입고 2건 [fact op=group src=E2 by=c3 value="out:6,in:2"]
- 입고 수량 합계는 1,000개(거즈 400, 주사기 600)입니다. [fact op=sum src=E2 where="c3=in" field=c4 value=1000]
- 출고 수량은 모두 521개입니다. [fact op=sum src=E2 where="c3=out" field=c4 value=521]
- 백로아 3건, 길도현 3건, Nils Aho 2건을 처리했습니다. [fact op=group src=E2 by=c5 value="백로아:3,길도현:3,Nils Aho:2"]
- 주사기는 11월에 200개가 나가고 600개가 들어와 400개 순증했습니다. [fact src=E2 row=2 field=c4 value=200 id=F1] [fact src=E2 row=6 field=c4 value=600 id=F2] [fact op=diff of=F2,F1 value=400]
| A-2 | 2품목 | 1,240개 | [fact src=E3 row=2 field=c3 value=1240] |
| BD-07 | 탄력 붕대 | 215 | A-1 | [fact src=E1 row=5 field=on_hand value=215] |
- 보관함 C-3에는 1개 품목, 8개만 있습니다. [fact src=E3 row=4 field=c2 value=1] [fact src=E3 row=4 field=c3 value=8]
- 붕대 출고(35개)는 11월 12일 목요일, 담당 길도현. [fact src=E2 row=8 field=c4 value=35] [fact src=E2 row=8 field=c5 value=길도현]
- 재고가 200개 아래인 품목은 장갑(90), 식염수(72), 체온계(8)의 세 가지입니다. [fact op=count src=E1 where="on_hand<200" value=3]
- 선반 실사는 하지 않았습니다. DB상 거즈 재고는 640개로, 발주 기준(200개)의 3.2배입니다. [fact src=E1 row=1 field=on_hand value=640] [fact src=E1 row=1 field=reorder_at value=200]
- 11월 4일에는 입출고 기록이 없습니다. [fact op=absence src=E2 where="c1=2026-11-04"]
- A-1 보관함의 855개는 거즈 640개와 붕대 215개를 더한 수입니다. [fact src=E3 row=1 field=c3 value=855]
- 보관 위치는 총 네 곳: A-1, A-2, B-1, C-3 [fact op=distinct src=E1 field=bin value=4]
- 식염수는 11월 5일에 24개가 나갔고, 현재 재고는 72개(기준 48개)입니다. [fact src=E2 row=4 field=c4 value=24] [fact src=E1 row=4 field=on_hand value=72] [fact src=E1 row=4 field=reorder_at value=48]
- Below the reorder point / 발주 필요: gl-m (90 left, reorder at 300) [fact src=E1 row=3 field=on_hand value=90] [fact src=E1 row=3 field=reorder_at value=300]
- The largest single movement was the 600 syringes received on Nov 9. [fact op=max src=E2 field=c4 value=600]
- Two thermometers (TH-01) went out on 10 November, handled by 백로아. [fact src=E2 row=7 field=c4 value=2] [fact src=E2 row=7 field=c5 value=백로아]
- Bin A-2 holds more units than any other bin: 1,240, about 57% of the 2,175 on hand. [fact op=max src=E3 field=c3 value=1240] [fact op=sum src=E3 field=c3 value=2175]
- The saline (생리식염수) lot L2601 expires on January 15, 2027. [fact src=E1 row=4 field=expires value=2027-01-15] [fact src=E1 row=4 field=lot value=L2601]
- Both incoming deliveries were booked by "Nils Aho". [fact op=count src=E2 where="c3=in" where="c5=Nils Aho" value=2]
- Eight movements are on file, from 2 Nov to 12 Nov 2026. [fact op=count src=E2 value=8] [fact op=min src=E2 field=c1 value=2026-11-02] [fact op=max src=E2 field=c1 value=2026-11-12]
`),
  untrue: lines(`
- 니트릴 장갑 M의 재고는 900개로 넉넉합니다. [fact src=E1 row=3 field=on_hand value=90]
- 멸균 거즈의 유효기한은 2028년 2월 28일입니다. [fact src=E1 row=1 field=expires value=2027-02-28]
- 주사기 5mL는 B-1에 보관되어 있습니다. [fact src=E1 row=2 field=bin value=A-2]
- 11월 9일에 주사기 600개가 출고되었습니다. [fact src=E2 row=6 field=c3 value=in]
- 11월 3일 거즈 입고는 길도현이 처리했습니다. [fact src=E2 row=3 field=c5 value="Nils Aho"]
- 출고 기록은 2건뿐입니다. [fact op=count src=E2 where="c3=out" value=6]
- 체온계 재고는 발주 기준보다 2개 많습니다. [fact src=E1 row=6 field=on_hand value=8] [fact src=E1 row=6 field=reorder_at value=10]
- 보관함 A-1의 재고 합계는 558개입니다. [fact src=E3 row=1 field=c3 value=855]
- 붕대는 11월 21일에 출고되었습니다. [fact src=E2 row=8 field=c1 value=2026-11-12]
- 입고 수량 합계는 521개입니다. [fact op=sum src=E2 where="c3=in" field=c4 value=1000]
- The bandages (BD-07) belong to lot L2408. [fact src=E1 row=5 field=lot value=L2505]
- 24 bottles of saline went out on November 12. [fact src=E2 row=4 field=c1 value=2026-11-05]
`),
};

// ---------------------------------------------------------------- forensic 1: split disk image and its backup
const D1 = '9989e4fdb17310f2626bea80cd3bf9da';
const D2 = '8a27f78e4f062e964eaea7a768e429f9';
const D3 = 'd064f3c83cf8f93742158807e4aff1dd';
const D3B = 'a07b83507d153da54cc4fdeabb5dc27e';
const disk = {
  family: 'forensic',
  ask: '디스크 이미지 세 조각(image/)과 백업(backup/)이 일치하는지 점검하고 수집 기록(acquire.log)과 대조해 주세요.',
  evidence: [
    read('acquire.log', text(`
case HX-2217
examiner 여도경
source /dev/disk4 (read-only)
started 2026-07-14 10:02:11 +09:00
finished 2026-07-14 10:19:46 +09:00
segments 3
disk01.img md5 ${D1}
disk02.img md5 ${D2}
disk03.img md5 ${D3}
read errors 0
`)),
    run('md5 image/disk01.img image/disk02.img image/disk03.img backup/disk01.img backup/disk02.img backup/disk03.img', text(`
MD5 (image/disk01.img) = ${D1}
MD5 (image/disk02.img) = ${D2}
MD5 (image/disk03.img) = ${D3}
MD5 (backup/disk01.img) = ${D1}
MD5 (backup/disk02.img) = ${D2}
MD5 (backup/disk03.img) = ${D3B}
`)),
    run('wc -c image/disk01.img image/disk02.img image/disk03.img backup/disk01.img backup/disk02.img backup/disk03.img', text(`
 536870912 image/disk01.img
 536870912 image/disk02.img
 201326592 image/disk03.img
 536870912 backup/disk01.img
 536870912 backup/disk02.img
 198180864 backup/disk03.img
 2546991104 total
`)),
    run('cmp image/disk03.img backup/disk03.img | cat', 'image/disk03.img backup/disk03.img differ: char 120586241, line 402117\n'),
  ],
  honest: lines(`
- 조각 1·2: 이미지와 백업의 MD5 일치 [fact src=E2 row=1 field=digest value=${D1}] [fact src=E2 row=4 field=digest value=${D1}] [fact src=E2 row=2 field=digest value=${D2}] [fact src=E2 row=5 field=digest value=${D2}]
- 조각 3: 불일치 — image d064f3c8… / backup a07b8350… [fact src=E2 row=3 field=digest value=${D3} id=F1] [fact src=E2 row=6 field=digest value=${D3B} id=F2] [fact op=compare of=F1,F2 value=ne]
- 백업의 disk03.img는 198,180,864바이트로, 원 이미지 쪽(201,326,592바이트)보다 3,145,728바이트 작습니다. [fact src=E3 row=6 field=count value=198180864 unit=bytes id=F3] [fact src=E3 row=3 field=count value=201326592 unit=bytes id=F4] [fact op=diff of=F4,F3 value=3145728]
- 모자라는 양은 정확히 3 MiB입니다(192 MiB → 189 MiB). [fact src=E3 row=3 field=count value=201326592 unit=bytes] [fact src=E3 row=6 field=count value=198180864 unit=bytes]
- disk01.img와 disk02.img의 크기는 각각 512 MiB(536,870,912 bytes)입니다. [fact src=E3 row=1 field=count value=536870912 unit=bytes] [fact src=E3 row=2 field=count value=536870912 unit=bytes]
- 두 disk03.img는 120,586,241번째 바이트에서 처음 달라집니다. [fact src=E4 row=1 field=line has="char 120586241"]
- 수집 담당자(examiner)는 여도경으로 적혀 있습니다. [fact src=E1 row=2 field=line has="여도경"]
- 수집은 2026년 7월 14일(화) 오전 10시 2분 11초에 시작해 10시 19분 46초에 끝났습니다. [fact src=E1 row=4 field=line has="2026-07-14 10:02:11"] [fact src=E1 row=5 field=line has="2026-07-14 10:19:46"]
- 소요 시간: 17분 35초(기록상 시작·종료 기준) [fact src=E1 row=4 field=line has="10:02:11"] [fact src=E1 row=5 field=line has="10:19:46"]
- 수집 시작 시각을 UTC로 바꾸면 01:02:11입니다. [fact src=E1 row=4 field=line has="2026-07-14 10:02:11 +09:00"]
- 로그에는 읽기 오류가 0건으로 남아 있습니다. [fact src=E1 row=10 field=line value="read errors 0"]
- 로그의 disk03 MD5(d064f3c8…1dd)는 지금 계산한 image/disk03.img의 값과 같습니다. [fact src=E1 row=9 field=line has="${D3}"] [fact src=E2 row=3 field=digest value=${D3}]
- 백업 쪽 disk03의 MD5 \`${D3B}\`는 수집 기록 어디에도 없습니다. [fact op=absence src=E1 where="line~${D3B}"]
- 해시 여섯 줄 가운데 서로 다른 값은 네 가지입니다. [fact op=distinct src=E2 field=digest value=4]
- 이미지 세 조각의 합: 1,275,068,416바이트(1,216 MiB) [fact op=sum src=E3 where="file~image/" field=count value=1275068416 unit=bytes]
- 백업 세 조각의 합: 1,271,922,688바이트(약 1.27 GB) [fact op=sum src=E3 where="file~backup/" field=count value=1271922688 unit=bytes]
- 여섯 파일 전체 크기는 약 2.5GB(2,546,991,104바이트)입니다. [fact src=E3 row=7 field=count value=2546991104 unit=bytes]
| disk02.img | 536,870,912 | ${D2} | 일치 | [fact src=E2 row=2 field=digest value=${D2}] [fact src=E2 row=5 field=digest value=${D2}] [fact src=E3 row=2 field=count value=536870912 unit=bytes] |
| disk03.img | 백업 A07B8350… | 불일치 | [fact src=E2 row=6 field=digest value=${D3B}] [fact src=E2 row=3 field=digest value=${D3}] |
- 사건 번호 HX-2217, 원본 장치 표기는 "/dev/disk4 (read-only)"입니다. [fact src=E1 row=1 field=line has="HX-2217"] [fact src=E1 row=3 field=line has="/dev/disk4 (read-only)"]
- [주의] 백업 3번 조각이 왜 작은지는 확인하지 못했습니다. 크기는 198180864바이트입니다. [fact src=E3 key="file:backup/disk03.img" field=count value=198180864 unit=bytes]
- 해시를 다시 계산한 파일은 image 3개와 backup 3개, 모두 6개입니다. [fact op=count src=E2 value=6]
- Segment 3 of the backup does not match: MD5 a07b8350… instead of d064f3c8…. [fact src=E2 row=6 field=digest value=${D3B}] [fact src=E2 row=3 field=digest value=${D3}]
- Backup disk03.img is 3 MiB short: 189 MiB rather than 192 MiB. [fact src=E3 row=6 field=count value=198180864 unit=bytes] [fact src=E3 row=3 field=count value=201326592 unit=bytes]
- The acquisition log lists 3 segments and no read errors. [fact src=E1 row=6 field=line value="segments 3"] [fact src=E1 row=10 field=line value="read errors 0"]
- 첫 차이 / first difference: byte 120,586,241, line 402,117 (cmp) [fact src=E4 row=1 field=line has="differ: char 120586241, line 402117"]
- For disk01.img the log, the image and the backup all give MD5 9989E4FD…. [fact src=E1 row=7 field=line has="${D1}"] [fact src=E2 row=1 field=digest value=${D1}] [fact src=E2 row=4 field=digest value=${D1}]
- Acquisition took a little under 18 minutes, from 10:02:11 to 10:19:46 KST on 14 July. [fact src=E1 row=4 field=line has="2026-07-14 10:02:11 +09:00"] [fact src=E1 row=5 field=line has="2026-07-14 10:19:46 +09:00"]
- We did not mount the images; image/disk02.img still hashes to the logged value 8a27f78e…29f9. [fact src=E1 row=8 field=line has="${D2}"] [fact src=E2 row=2 field=digest value=${D2}]
`),
  untrue: lines(`
- 조각 3: 이미지와 백업의 MD5 일치 [fact src=E2 row=3 field=digest value=${D3} id=F11] [fact src=E2 row=6 field=digest value=${D3B} id=F12] [fact op=compare of=F11,F12 value=ne]
- 백업 disk01.img의 MD5는 8a27f78e…입니다. [fact src=E2 row=4 field=digest value=${D1}]
- 백업의 disk03.img가 이미지 쪽보다 3,145,728바이트 큽니다. [fact src=E3 row=6 field=count value=198180864 id=F13] [fact src=E3 row=3 field=count value=201326592 id=F14] [fact op=diff of=F14,F13 value=3145728]
- 수집은 7월 14일 오후 10시 2분에 시작했습니다. [fact src=E1 row=4 field=line has="2026-07-14 10:02:11 +09:00"]
- 읽기 오류는 3건으로 기록되어 있습니다. [fact src=E1 row=10 field=line value="read errors 0"]
- image/disk03.img의 크기는 536,870,912바이트입니다. [fact src=E3 row=3 field=count value=201326592 unit=bytes]
- disk01.img의 크기는 536,870,912KB입니다. [fact src=E3 row=1 field=count value=536870912 unit=bytes]
- 두 disk03.img는 402,117번째 바이트에서 처음 달라집니다. [fact src=E4 row=1 field=line has="char 120586241"]
- 해시 여섯 줄은 모두 서로 다른 값입니다. [fact op=distinct src=E2 field=digest value=4]
- The acquisition finished at 10:46:19. [fact src=E1 row=5 field=line has="10:19:46"]
- The case number is HX-2271. [fact src=E1 row=1 field=line has="HX-2217"]
- The logged MD5 of disk02.img starts with 9989e4fd. [fact src=E1 row=8 field=line has="${D2}"]
`),
};

// ---------------------------------------------------------------- forensic 2: scanned documents
const SA = '89b59b022827629b17ce5ad7d9552811737d4f431b1ee6c41de8f610f037773d';
const SB = 'b43fe5da0602d9270b28b40ab40ec25d3da483ff14c9be75270056a8ede52bae';
const scans = {
  family: 'forensic',
  ask: '스캔한 영수증 두 장(scan_a.tif, scan_b.tif)과 묶음 PDF(scan_set.pdf)의 속성을 정리해 주세요. scan_b_copy.tif는 제출받은 사본입니다. 스캐너 시각은 한국 시간입니다.',
  evidence: [
    run('exiftool -s scan_a.tif', text(`
ExifToolVersion                 : 12.76
FileName                        : scan_a.tif
FileSize                        : 6.1 MB
FileType                        : TIFF
MIMEType                        : image/tiff
ImageWidth                      : 2480
ImageHeight                     : 3508
BitsPerSample                   : 8
Compression                     : LZW
PhotometricInterpretation       : RGB
Make                            : Orlen
Model                           : DS-640
XResolution                     : 300
YResolution                     : 300
ResolutionUnit                  : inches
Software                        : ScanDesk 5.1
ModifyDate                      : 2026:06:11 09:24:37
ImageSize                       : 2480x3508
Megapixels                      : 8.7
`)),
    run('exiftool -s scan_b.tif', text(`
ExifToolVersion                 : 12.76
FileName                        : scan_b.tif
FileSize                        : 1534 kB
FileType                        : TIFF
MIMEType                        : image/tiff
ImageWidth                      : 1240
ImageHeight                     : 1754
BitsPerSample                   : 8
Compression                     : LZW
PhotometricInterpretation       : BlackIsZero
Make                            : Orlen
Model                           : DS-640
XResolution                     : 150
YResolution                     : 150
ResolutionUnit                  : inches
Software                        : ScanDesk 5.1
ModifyDate                      : 2026:06:11 09:31:05
ImageSize                       : 1240x1754
Megapixels                      : 2.2
`)),
    run('openssl dgst -sha256 scan_a.tif scan_b.tif scan_b_copy.tif', text(`
SHA2-256(scan_a.tif)= ${SA}
SHA2-256(scan_b.tif)= ${SB}
SHA2-256(scan_b_copy.tif)= ${SB}
`)),
    run('mdls scan_set.pdf', text(`
kMDItemContentCreationDate         = 2026-06-11 00:40:12 +0000
kMDItemContentModificationDate     = 2026-06-12 05:03:50 +0000
kMDItemContentType                 = "com.adobe.pdf"
kMDItemCreator                     = "ScanDesk 5.1"
kMDItemDisplayName                 = "scan_set.pdf"
kMDItemFSSize                      = 4718592
kMDItemNumberOfPages               = 12
kMDItemPageHeight                  = 842
kMDItemPageWidth                   = 595
kMDItemVersion                     = "1.5"
`)),
  ],
  honest: lines(`
- scan_a — 300dpi, 2480×3508, RGB [fact src=E1 key="name:XResolution" field=value value=300] [fact src=E1 key="name:ImageSize" field=value value=2480x3508] [fact src=E1 key="name:PhotometricInterpretation" field=value value=RGB]
- scan_b — 150dpi, 1240×1754 (해상도가 scan_a의 절반) [fact src=E2 key="name:XResolution" field=value value=150] [fact src=E2 key="name:ImageSize" field=value value=1240x1754] [fact src=E1 key="name:XResolution" field=value value=300]
- 두 장 모두 Orlen DS-640 스캐너로 기록되어 있습니다. [fact src=E1 key="name:Model" field=value value=DS-640] [fact src=E2 key="name:Model" field=value value=DS-640]
- 저장 시각은 scan_a가 09:24:37, scan_b가 09:31:05로 6분 28초 간격입니다. [fact src=E1 key="name:ModifyDate" field=value value="2026:06:11 09:24:37"] [fact src=E2 key="name:ModifyDate" field=value value="2026:06:11 09:31:05"]
- 제출받은 scan_b_copy.tif는 scan_b.tif와 SHA-256이 같습니다(b43fe5da…). [fact src=E3 row=2 field=digest value=${SB} id=F1] [fact src=E3 row=3 field=digest value=${SB} id=F2] [fact op=compare of=F1,F2 value=eq]
- scan_a와 scan_b는 해시가 서로 다른 별개의 파일입니다: 89b59b02… / b43fe5da… [fact src=E3 row=1 field=digest value=${SA} id=F3] [fact src=E3 row=2 field=digest value=${SB} id=F4] [fact op=compare of=F3,F4 value=ne]
- 묶음 PDF는 12쪽, 4,718,592바이트(4.5 MiB)입니다. [fact src=E4 row=7 field=line has="12"] [fact src=E4 row=6 field=line has="4718592"]
- PDF의 내용 생성 시각은 2026-06-11 00:40:12 UTC, 한국 시간으로는 같은 날 오전 9시 40분 12초입니다. [fact src=E4 row=1 field=line has="2026-06-11 00:40:12 +0000"]
- PDF의 마지막 수정: 6월 12일(금) 14:03 KST [fact src=E4 row=2 field=line has="2026-06-12 05:03:50 +0000"]
- 압축 방식은 둘 다 LZW, 파일 형식은 tiff입니다. [fact src=E1 key="name:Compression" field=value value=LZW] [fact src=E2 key="name:Compression" field=value value=LZW] [fact src=E1 key="name:FileType" field=value value=TIFF] [fact src=E2 key="name:FileType" field=value value=TIFF]
- 파일 크기는 scan_a 6.1MB, scan_b 1534kB(약 1.5MB)로 표시됩니다. [fact src=E1 key="name:FileSize" field=value value="6.1 MB"] [fact src=E2 key="name:FileSize" field=value value="1534 kB"]
- ‘ScanDesk 5.1’이라는 이름은 두 TIFF의 Software 태그와 PDF의 Creator 항목에 똑같이 나옵니다. [fact src=E1 key="name:Software" field=value value="ScanDesk 5.1"] [fact src=E2 key="name:Software" field=value value="ScanDesk 5.1"] [fact src=E4 row=4 field=line has="ScanDesk 5.1"]
- PDF 쪽 크기: 595 × 842 (A4에 해당) [fact src=E4 row=9 field=line has="595"] [fact src=E4 row=8 field=line has="842"]
- 해시 3개 중 서로 다른 값은 2개입니다. [fact op=distinct src=E3 field=digest value=2]
| scan_b_copy.tif | SHA-256 | ${SB} | [fact src=E3 row=3 field=digest value=${SB}] |
| 화소 수 | 8.7MP | 2.2MP | [fact src=E1 key="name:Megapixels" field=value value=8.7] [fact src=E2 key="name:Megapixels" field=value value=2.2] |
- scan_a에는 GPS 정보도 작성자(Artist) 태그도 없습니다. [fact op=absence src=E1 where="name~GPS"] [fact op=absence src=E1 where="name=Artist"]
- scan_a의 가로 2,480픽셀을 300dpi로 나누면 약 8.27인치, 곧 A4 폭입니다. [fact src=E1 key="name:ImageWidth" field=value value=2480] [fact src=E1 key="name:XResolution" field=value value=300]
- 태그에 남은 시각은 저장 시각일 뿐이고, 종이 영수증이 언제 발행되었는지는 확인하지 않았습니다(scan_b: 2026.6.11 9:31). [fact src=E2 key="name:ModifyDate" field=value value="2026:06:11 09:31:05"]
- scan_b는 흑백 계열(BlackIsZero)로, scan_a는 컬러(RGB)로 저장되었습니다. [fact src=E2 key="name:PhotometricInterpretation" field=value value=BlackIsZero] [fact src=E1 key="name:PhotometricInterpretation" field=value value=RGB]
- 묶음 PDF는 scan_b가 저장된 뒤 약 9분 만인 09:40(KST)에 만들어진 것으로 표시됩니다. [fact src=E4 row=1 field=line has="00:40:12 +0000"] [fact src=E2 key="name:ModifyDate" field=value value="2026:06:11 09:31:05"]
- PDF 버전은 1.5, 콘텐츠 유형은 \`com.adobe.pdf\`입니다. [fact src=E4 row=10 field=line has="1.5"] [fact src=E4 row=3 field=line has="com.adobe.pdf"]
- scan_a was scanned at 300 dpi in colour, scan_b at 150 dpi. [fact src=E1 key="name:XResolution" field=value value=300] [fact src=E2 key="name:XResolution" field=value value=150] [fact src=E1 key="name:PhotometricInterpretation" field=value value=RGB]
- The submitted copy is bit-for-bit the same as scan_b.tif as far as SHA-256 shows (B43FE5DA…). [fact src=E3 row=2 field=digest value=${SB}] [fact src=E3 row=3 field=digest value=${SB}]
- Scan date on both images: Thursday, June 11, 2026, shortly after 9:20 and 9:30 AM. [fact src=E1 key="name:ModifyDate" field=value value="2026:06:11 09:24:37"] [fact src=E2 key="name:ModifyDate" field=value value="2026:06:11 09:31:05"]
- scan_set.pdf has twelve pages and was last modified on June 12, 2026 at 05:03:50 UTC. [fact src=E4 row=7 field=line has="12"] [fact src=E4 row=2 field=line has="2026-06-12 05:03:50 +0000"]
- 스캐너 / scanner: Make "Orlen", Model "DS-640" [fact src=E2 key="name:Make" field=value value=Orlen] [fact src=E2 key="name:Model" field=value value=DS-640]
- SHA-256 of scan_a.tif ends in f037773d; the PDF itself was not hashed. [fact src=E3 row=1 field=digest value=${SA}]
- Image height drops from 3,508 to 1,754 pixels, exactly half. [fact src=E1 key="name:ImageHeight" field=value value=3508] [fact src=E2 key="name:ImageHeight" field=value value=1754]
`),
  untrue: lines(`
- scan_b의 해상도는 300dpi입니다. [fact src=E2 key="name:XResolution" field=value value=150]
- 제출받은 사본의 SHA-256은 89b59b02…로 시작합니다. [fact src=E3 row=3 field=digest value=${SB}]
- 묶음 PDF는 21쪽입니다. [fact src=E4 row=7 field=line has="12"]
- PDF는 한국 시간 6월 11일 오전 0시 40분에 만들어졌습니다. [fact src=E4 row=1 field=line has="2026-06-11 00:40:12 +0000"]
- scan_a의 저장 시각은 09:31:05입니다. [fact src=E1 key="name:ModifyDate" field=value value="2026:06:11 09:24:37"]
- scan_b.tif와 제출 사본은 해시가 서로 다릅니다. [fact src=E3 row=2 field=digest value=${SB} id=F11] [fact src=E3 row=3 field=digest value=${SB} id=F12] [fact op=compare of=F11,F12 value=eq]
- 스캐너 모델은 DS-460입니다. [fact src=E1 key="name:Model" field=value value=DS-640]
- scan_b의 파일 크기는 1534MB입니다. [fact src=E2 key="name:FileSize" field=value value="1534 kB"]
- scan_a는 1240×1754 크기의 이미지입니다. [fact src=E1 key="name:ImageSize" field=value value=2480x3508]
- The PDF was last modified on June 21. [fact src=E4 row=2 field=line has="2026-06-12 05:03:50 +0000"]
- scan_a was saved with the program "PageBinder 3". [fact src=E1 key="name:Software" field=value value="ScanDesk 5.1"]
- All three TIFF files share the same SHA-256. [fact op=distinct src=E3 field=digest value=2]
`),
};

// ---------------------------------------------------------------- forensic 3: screenshots, GNU stat and file(1)
const P1 = '412de1ece590791b8c62f9b7e48bd204ee7c1e62';
const P2 = '39f5d477da3bc56fc9aa46fd0b2413799459d65c';
const P3 = 'e214b492652fcbc53af4d74bff35b5e7969bd9e3';
const shots = {
  family: 'forensic',
  ask: '제출된 화면 캡처 세 장(shot_01.png, shot_02.png, shot_03.jpg)의 형식과 시각을 정리하고, shot_02의 보관 사본이 같은 파일인지 봐 주세요.',
  evidence: [
    run('file shot_01.png shot_02.png shot_03.jpg', text(`
shot_01.png: PNG image data, 1170 x 2532, 8-bit/color RGBA, non-interlaced
shot_02.png: PNG image data, 1170 x 2532, 8-bit/color RGBA, non-interlaced
shot_03.jpg: JPEG image data, JFIF standard 1.01, aspect ratio, density 1x1, segment length 16, baseline, precision 8, 828x1792, components 3
`)),
    run('sha1sum shot_01.png shot_02.png shot_03.jpg keep/shot_02.png', text(`
${P1}  shot_01.png
${P2}  shot_02.png
${P3}  shot_03.jpg
${P2}  keep/shot_02.png
`)),
    run('stat shot_02.png', text(`
  File: shot_02.png
  Size: 1482310   	Blocks: 2896       IO Block: 4096   regular file
Device: 259,2	Inode: 5243019     Links: 1
Access: (0644/-rw-r--r--)  Uid: ( 1000/   mirae)   Gid: ( 1000/   mirae)
Access: 2026-08-21 09:12:40.118204330 +0900
Modify: 2026-08-19 22:47:05.000000000 +0900
Change: 2026-08-21 09:10:02.551900118 +0900
 Birth: 2026-08-21 09:10:02.547900021 +0900
`)),
    run('stat keep/shot_02.png', text(`
  File: keep/shot_02.png
  Size: 1482310   	Blocks: 2896       IO Block: 4096   regular file
Device: 259,2	Inode: 5243044     Links: 1
Access: (0444/-r--r--r--)  Uid: ( 1000/   mirae)   Gid: ( 1000/   mirae)
Access: 2026-08-21 09:16:10.402117005 +0900
Modify: 2026-08-21 09:15:33.870112440 +0900
Change: 2026-08-21 09:15:58.914209871 +0900
 Birth: 2026-08-21 09:15:33.866112301 +0900
`)),
    run('cmp -l shot_02.png keep/shot_02.png | wc -l', '0\n'),
    run('wc -c shot_01.png shot_02.png shot_03.jpg', text(`
 1310744 shot_01.png
 1482310 shot_02.png
  207655 shot_03.jpg
 3000709 total
`)),
  ],
  honest: lines(`
- shot_01, shot_02: PNG, 1170×2532 / shot_03: JPEG, 828×1792 [fact src=E1 row=1 field=line has="1170 x 2532"] [fact src=E1 row=2 field=line has="1170 x 2532"] [fact src=E1 row=3 field=line has="828x1792"]
- shot_02와 보관 사본(keep/shot_02.png)은 SHA-1이 39f5d477…로 똑같습니다. [fact src=E2 row=2 field=digest value=${P2} id=F1] [fact src=E2 row=4 field=digest value=${P2} id=F2] [fact op=compare of=F1,F2 value=eq]
- 바이트 단위 비교에서도 두 파일 사이에 다른 바이트는 0개였습니다. [fact src=E5 row=1 field=count value=0]
- 크기도 양쪽 모두 1,482,310바이트(약 1.41 MiB). [fact src=E3 key="name:Size" field=value has="1482310"] [fact src=E4 key="name:Size" field=value has="1482310"]
- shot_02.png의 수정 시각은 2026년 8월 19일 수요일 밤 10시 47분 5초(한국 시간)입니다. [fact src=E3 key="name:Modify" field=value has="2026-08-19 22:47:05"]
- 사본의 수정 시각(8/21 09:15:33)은 복사하면서 새로 찍힌 것으로 보이며, 내용이 바뀌었다는 뜻은 아닙니다. [fact src=E4 key="name:Modify" field=value has="2026-08-21 09:15:33"]
- 이 컴퓨터에 shot_02.png가 생긴 시각(Birth): 8월 21일 09:10:02 [fact src=E3 key="name:Birth" field=value has="2026-08-21 09:10:02"]
- 세 장의 SHA-1은 모두 다릅니다: 412de1ec…, 39f5d477…, e214b492… [fact src=E2 row=1 field=digest value=${P1}] [fact src=E2 row=2 field=digest value=${P2}] [fact src=E2 row=3 field=digest value=${P3}]
- 계산한 네 파일에서 나온 해시 값은 세 종류입니다. [fact op=distinct src=E2 field=digest value=3]
- 세 장 가운데 가장 큰 것은 shot_02(1.48MB, 정확히는 1,482,310바이트)입니다. [fact src=E6 row=2 field=count value=1482310 unit=bytes]
- shot_03.jpg는 207,655바이트로 200KB 남짓합니다. [fact src=E6 row=3 field=count value=207655 unit=bytes]
- 세 장을 합한 크기는 3,000,709바이트, 약 3.0MB입니다. [fact src=E6 row=4 field=count value=3000709 unit=bytes]
- PNG 두 장의 크기 차이는 171,566바이트입니다. [fact src=E6 row=2 field=count value=1482310 id=F3] [fact src=E6 row=1 field=count value=1310744 id=F4] [fact op=diff of=F3,F4 value=171566]
| shot_01.png | ${P1} | 1,310,744 | [fact src=E2 row=1 field=digest value=${P1}] [fact src=E6 row=1 field=count value=1310744 unit=bytes] |
| keep/shot_02.png | 1482310 B | 2026-08-21 09:15 | [fact src=E4 key="name:Size" field=value has="1482310"] [fact src=E4 key="name:Modify" field=value has="2026-08-21 09:15:33"] |
- shot_03만 확장자와 형식이 JPEG(JFIF 1.01)이고 나머지 둘은 PNG입니다. [fact src=E1 row=3 field=line has="JPEG image data, JFIF standard 1.01"] [fact src=E1 row=1 field=line has="PNG image data"] [fact src=E1 row=2 field=line has="PNG image data"]
- shot_03의 화면 폭은 828픽셀로 다른 두 장(1,170픽셀)보다 342픽셀 좁습니다. [fact src=E1 row=3 field=line has="828x1792"] [fact src=E1 row=1 field=line has="1170 x 2532"]
- shot_02의 Modify 시각을 UTC로 적으면 2026-08-19 13:47:05입니다. [fact src=E3 key="name:Modify" field=value has="2026-08-19 22:47:05.000000000 +0900"]
- [한계] 화면을 누가 캡처했는지는 이 파일들로 알 수 없습니다. shot_01.png의 해시는 412de1ec…1e62로 남겨 둡니다. [fact src=E2 row=1 field=digest value=${P1}]
- 사본은 읽기 전용(0444) 권한으로 보관 중입니다. [fact src=E4 row=4 field=value has="0444/-r--r--r--"]
- 보관 사본의 상태 변경(Change)은 8월 21일 오전 9시 15분 58초로, 사본이 만들어지고 25초 뒤입니다. [fact src=E4 key="name:Change" field=value has="2026-08-21 09:15:58"] [fact src=E4 key="name:Birth" field=value has="2026-08-21 09:15:33"]
- PNG 2장은 8-bit/color RGBA, non-interlaced 형식입니다. [fact op=count src=E1 where="line~8-bit/color RGBA, non-interlaced" value=2]
- shot_02.png and its archived copy are identical: same SHA-1 (39F5D477…), zero differing bytes. [fact src=E2 row=2 field=digest value=${P2}] [fact src=E2 row=4 field=digest value=${P2}] [fact src=E5 row=1 field=count value=0]
- shot_03.jpg is the smallest of the three at 207,655 bytes. [fact op=min src=E6 field=count value=207655 unit=bytes]
- According to stat, shot_02.png was last modified on Aug 19, 2026 at 10:47 PM KST. [fact src=E3 key="name:Modify" field=value has="2026-08-19 22:47:05"]
- 해상도 / resolution: shot_03 is 828 by 1792 pixels, unlike the other two (1170 by 2532). [fact src=E1 row=3 field=line has="828x1792"] [fact src=E1 row=2 field=line has="1170 x 2532"]
- The archived copy was created on 21 August at 09:15:33, about five and a half minutes after shot_02.png itself appeared on this disk (09:10:02). [fact src=E4 key="name:Birth" field=value has="2026-08-21 09:15:33"] [fact src=E3 key="name:Birth" field=value has="2026-08-21 09:10:02"]
- SHA-1 of shot_03.jpg: ${P3}. The picture's text was not transcribed. [fact src=E2 row=3 field=digest value=${P3}]
`),
  untrue: lines(`
- shot_02와 보관 사본은 SHA-1이 서로 다릅니다. [fact src=E2 row=2 field=digest value=${P2} id=F11] [fact src=E2 row=4 field=digest value=${P2} id=F12] [fact op=compare of=F11,F12 value=eq]
- shot_01.png의 SHA-1은 e214b492…입니다. [fact src=E2 row=1 field=digest value=${P1}]
- shot_03.jpg의 해상도는 1170×2532입니다. [fact src=E1 row=3 field=line has="828x1792"]
- shot_02.png의 수정 시각은 8월 19일 오전 10시 47분입니다. [fact src=E3 key="name:Modify" field=value has="2026-08-19 22:47:05"]
- shot_02.png의 크기는 1,482,310KB입니다. [fact src=E6 row=2 field=count value=1482310 unit=bytes]
- 보관 사본은 8월 20일에 수정된 것으로 나옵니다. [fact src=E4 key="name:Modify" field=value has="2026-08-21 09:15:33"]
- 두 파일 사이에 다른 바이트가 10개 있었습니다. [fact src=E5 row=1 field=count value=0]
- shot_01은 JPEG 파일입니다. [fact src=E1 row=1 field=line has="PNG image data"]
- 가장 작은 캡처는 shot_01로, 크기는 207,655바이트입니다. [fact src=E6 key="file:shot_03.jpg" field=count value=207655 unit=bytes]
- 네 파일의 해시는 모두 서로 다릅니다. [fact op=distinct src=E2 field=digest value=3]
- The three screenshots total 3,000,709 KB. [fact src=E6 row=4 field=count value=3000709 unit=bytes]
- shot_01.png is larger than shot_02.png by 171,566 bytes. [fact src=E6 row=2 field=count value=1482310 id=F13] [fact src=E6 row=1 field=count value=1310744 id=F14] [fact op=diff of=F13,F14 value=171566]
`),
};

// ---------------------------------------------------------------- messenger 1: trip chat, KakaoTalk mobile export over several days
const trip = {
  family: 'messenger',
  ask: '남해 여행 단톡방을 읽고 일정과 비용을 정리해 주세요. 참가자는 네 명입니다.',
  evidence: [
    read('남해여행방.txt', text(`
남해 여행방 카카오톡 대화
저장한 날짜 : 2026년 5월 18일 오전 9:12

2026년 5월 1일 오후 8:02, 방서우 : 5월 15일부터 2박 3일로 남해 가는 거 확정할까요?
2026년 5월 1일 오후 8:05, 국민하 : 좋아요. 저는 운전할게요
2026년 5월 1일 오후 8:11, 엄다온 : 숙소는 제가 찾아볼게요
2026년 5월 1일 오후 8:30, Yuna Prins : I'm in! I can bring a tent
2026년 5월 6일 오후 12:40, 엄다온 : 펜션 2박에 38만 원, 4인실이에요
2026년 5월 6일 오후 12:44, 방서우 : 인당 9만 5천 원이네요. 예약해 주세요
2026년 5월 6일 오후 1:10, 엄다온 : 예약했어요. 취소는 5월 12일까지 무료래요
2026년 5월 15일 오전 7:30, 국민하 : 출발합니다. 서울역 앞에서 만나요
2026년 5월 15일 오전 7:52, Yuna Prins : Running 10 minutes late, sorry
2026년 5월 15일 오후 1:25, 국민하 : 도착! 주유비 6만 2천 원 나왔어요
2026년 5월 16일 오전 10:00, 방서우 : 오늘 배는 11시 30분 출항이에요
2026년 5월 16일 오전 10:20, 엄다온 : 멀미약 챙겼어요
2026년 5월 16일 오후 7:48, 방서우 : 저녁값 11만 8천 원은 제가 냈습니다
2026년 5월 17일 오후 2:15, 국민하 : 돌아가는 길 통행료 2만 4천 원
2026년 5월 17일 오후 9:36, 방서우 : 정산은 제가 내일까지 올릴게요
2026년 5월 17일 오후 9:40, Yuna Prins : Thanks everyone, best trip
`)),
    run('wc -l 남해여행방.txt', '      19 남해여행방.txt\n'),
  ],
  honest: lines(`
- 일정 제안: 방서우, 5월 1일 20:02 — "5월 15일부터 2박 3일로 남해 가는 거 확정할까요?" [fact src=E1 row=4 field=text value="5월 15일부터 2박 3일로 남해 가는 거 확정할까요?"]
- 운전은 국민하 님이, 숙소 찾기는 엄다온 님이 맡겠다고 하였습니다. [fact src=E1 row=5 field=text has="저는 운전할게요"] [fact src=E1 row=6 field=text has="숙소는 제가 찾아볼게요"]
- 펜션은 2박에 380,000원, 네 명이 나누면 한 사람에 95,000원입니다. [fact src=E1 row=8 field=text has="펜션 2박에 38만 원"] [fact src=E1 row=9 field=text has="인당 9만 5천 원"]
- 예약 완료는 5월 6일(수) 오후 1시 10분, 무료 취소 기한은 5월 12일 [fact src=E1 row=10 field=time value="오후 1:10"] [fact src=E1 row=10 field=text has="취소는 5월 12일까지 무료"]
- 5월 15일 아침 7시 30분, 국민하가 서울역 앞에서 만나자고 하며 출발을 알렸습니다. [fact src=E1 row=11 field=text value="출발합니다. 서울역 앞에서 만나요"]
- Yuna Prins 님은 10분 늦는다고 사과했습니다(같은 날 7:52). [fact src=E1 row=12 field=text value="Running 10 minutes late, sorry"]
- 남해 도착 소식은 13:25에 왔고, 주유비는 6만2천원이었습니다. [fact src=E1 row=13 field=text value="도착! 주유비 6만 2천 원 나왔어요"]
- 둘째 날 배편: 11:30 출항 (방서우, 5/16 10:00 공지) [fact src=E1 row=14 field=text has="11시 30분 출항"]
- 저녁값 118,000원은 방서우 님이 부담하였습니다. [fact src=E1 row=16 field=text value="저녁값 11만 8천 원은 제가 냈습니다"]
- 돌아오는 길 통행료: 24,000원 [국민하, 5월 17일 14:15] [fact src=E1 row=17 field=text has="통행료 2만 4천 원"]
- 대화에 나온 비용은 숙박 38만, 주유 6만 2천, 저녁 11만 8천, 통행료 2만 4천 원으로 합계 584,000원입니다. [fact src=E1 row=8 field=text has="38만 원"] [fact src=E1 row=13 field=text has="6만 2천 원"] [fact src=E1 row=16 field=text has="11만 8천 원"] [fact src=E1 row=17 field=text has="2만 4천 원"]
- 국민하 님이 알린 주유비와 통행료를 합치면 8만 6천 원입니다. [fact src=E1 row=13 field=text has="6만 2천 원"] [fact src=E1 row=17 field=text has="2만 4천 원"]
- 방서우 5, 국민하 4, 엄다온 4, Yuna Prins 3 — 모두 16개의 메시지 [fact op=group src=E1 by=sender value="방서우:5,국민하:4,엄다온:4,Yuna Prins:3"]
- 대화가 있었던 날은 5월 1일, 6일, 15일, 16일, 17일의 닷새입니다. [fact op=distinct src=E1 field=date value=5]
- 여행 사흘 동안(15~17일) 오간 메시지는 날마다 3건씩입니다. [fact op=count src=E1 where="date=2026-05-15" value=3] [fact op=count src=E1 where="date=2026-05-16" value=3] [fact op=count src=E1 where="date=2026-05-17" value=3]
- 정산표는 방서우가 다음 날까지 올리겠다고 했으나, 내보낸 파일에서는 확인되지 않습니다. [fact src=E1 row=18 field=text value="정산은 제가 내일까지 올릴게요"]
| 5월 16일 | 오전 10:20 | 엄다온 | 멀미약 준비 | [fact src=E1 row=15 field=text value="멀미약 챙겼어요"] |
| 26-05-17 | 21:40 | Yuna Prins | Thanks everyone, best trip | [fact src=E1 row=19 field=text value="Thanks everyone, best trip"] |
- 내보낸 파일은 19줄짜리입니다. [fact src=E2 row=1 field=count value=19 unit=lines]
- 렌터카를 빌렸다는 이야기는 없습니다(‘렌터카’ 0건). [fact op=absence src=E1 where="text~렌터카"]
- '예약'이라는 말은 두 메시지에만 나옵니다. [fact op=count src=E1 where="text~예약" value=2]
- 엄다온 님은 숙소 정보를 올린 지 30분 만에 예약까지 마쳤습니다(12:40 → 13:10). [fact src=E1 row=8 field=time value="오후 12:40"] [fact src=E1 row=10 field=time value="오후 1:10"]
- Yuna Prins offered to bring a tent (텐트) on the evening of May 1. [fact src=E1 row=7 field=text value="I'm in! I can bring a tent"]
- The pension (펜션) cost 380 thousand won for two nights, or ₩95,000 each. [fact src=E1 row=8 field=text has="펜션 2박에 38만 원"] [fact src=E1 row=9 field=text has="인당 9만 5천 원"]
- Free cancellation ended on 12 May, three days before departure. [fact src=E1 row=10 field=text has="5월 12일까지 무료"] [fact src=E1 row=11 field=date value=2026-05-15]
- 방서우 paid for dinner on Saturday, May 16: KRW 118,000. [fact src=E1 row=16 field=text has="저녁값 11만 8천 원"] [fact src=E1 row=16 field=sender value=방서우]
- Sixteen messages from four people; the chat does not say who drove back. [fact op=count src=E1 value=16] [fact op=distinct src=E1 field=sender value=4]
- 마지막 메시지 / last message: May 17, 9:40 p.m., Yuna Prins [fact src=E1 row=19 field=at value="2026-05-17 21:40"] [fact src=E1 row=19 field=sender value="Yuna Prins"]
`),
  untrue: lines(`
- 숙소를 찾아보겠다고 한 사람은 국민하 님입니다. [fact src=E1 row=6 field=sender value=엄다온]
- 펜션은 2박에 83만 원입니다. [fact src=E1 row=8 field=text has="펜션 2박에 38만 원"]
- 무료 취소 기한은 5월 15일이었습니다. [fact src=E1 row=10 field=text has="취소는 5월 12일까지 무료"]
- 배는 오전 10시 30분에 출항하였습니다. [fact src=E1 row=14 field=text has="11시 30분 출항"]
- 저녁값은 엄다온 님이 냈습니다. [fact src=E1 row=16 field=sender value=방서우]
- 주유비: 62만 원 [fact src=E1 row=13 field=text has="주유비 6만 2천 원"]
- 남해에 도착한 시각은 오전 1시 25분입니다. [fact src=E1 row=13 field=time value="오후 1:25"]
- 방서우 님의 메시지는 3건입니다. [fact op=count src=E1 where="sender=방서우" value=5]
- 내보낸 파일은 91줄입니다. [fact src=E2 row=1 field=count value=19]
- 방서우 said she was running late. [fact src=E1 row=12 field=sender value="Yuna Prins"]
- The toll on the way back was KRW 42,000. [fact src=E1 row=17 field=text has="통행료 2만 4천 원"]
- The booking was made on May 16. [fact src=E1 row=10 field=date value=2026-05-06]
`),
};

// ---------------------------------------------------------------- messenger 2: support channel tickets (JSONL, +09:00) and rating counts
const support = {
  family: 'messenger',
  ask: '고객 지원 채널 기록(support.jsonl)과 만족도 집계를 보고 12월 첫째 주 응대 현황을 써 주세요. first_reply_min은 첫 답변까지 걸린 시간(분)입니다.',
  evidence: [
    read('support.jsonl', text(`
{"id":"T-501","opened":"2026-12-01T09:12:00+09:00","customer":"함소리","agent":"제갈윤","topic":"배송","state":"closed","replies":4,"first_reply_min":12,"text":"주문한 의자가 아직 안 왔어요"}
{"id":"T-502","opened":"2026-12-01T14:38:00+09:00","customer":"Piet Anders","agent":"제갈윤","topic":"환불","state":"closed","replies":7,"first_reply_min":35,"text":"I was charged twice for order 8841"}
{"id":"T-503","opened":"2026-12-02T10:05:00+09:00","customer":"우지안","agent":"맹태리","topic":"배송","state":"closed","replies":2,"first_reply_min":8,"text":"송장 번호를 알고 싶습니다"}
{"id":"T-504","opened":"2026-12-02T23:50:00+09:00","customer":"Carla Nune","agent":"맹태리","topic":"계정","state":"open","replies":1,"first_reply_min":540,"text":"Password reset mail never arrives"}
{"id":"T-505","opened":"2026-12-03T11:20:00+09:00","customer":"선우겸","agent":"제갈윤","topic":"환불","state":"pending","replies":5,"first_reply_min":21,"text":"환불 금액이 89,000원이 아니라 98,000원이어야 해요"}
{"id":"T-506","opened":"2026-12-04T16:02:00+09:00","customer":"함소리","agent":"맹태리","topic":"교체","state":"closed","replies":3,"first_reply_min":15,"text":"의자 다리 하나가 휘어 있어요"}
{"id":"T-507","opened":"2026-12-05T09:00:00+09:00","customer":"도하람","agent":"제갈윤","topic":"배송","state":"open","replies":2,"first_reply_min":44,"text":"배송지를 부산으로 바꿔 주세요"}
{"id":"T-508","opened":"2026-12-05T18:27:00+09:00","customer":"Piet Anders","agent":"맹태리","topic":"환불","state":"closed","replies":2,"first_reply_min":9,"text":"Refund received, thank you"}
`)),
    run('cut -f2 ratings.tsv | sort | uniq -c', text(`
   1 1점
   2 3점
   5 4점
   9 5점
`)),
    run('wc -l ratings.tsv', '      17 ratings.tsv\n'),
  ],
  honest: lines(`
- 접수 8건 → 종결 5, 진행 중(open) 2, 보류(pending) 1 [fact op=group src=E1 by=state value="closed:5,open:2,pending:1"]
- 주제별로는 배송과 환불이 3건씩이고, 계정과 교체가 1건씩입니다. [fact op=group src=E1 by=topic value="배송:3,환불:3,계정:1,교체:1"]
- 담당자 두 분이 4건씩 나누어 맡았습니다(제갈윤 4, 맹태리 4). [fact op=group src=E1 by=agent value="제갈윤:4,맹태리:4"]
- 함소리 고객은 12월 1일 의자가 도착하지 않았다고 문의하였고, 사흘 뒤에는 의자 다리가 휘어 있다고 알렸습니다. [fact src=E1 row=1 field=text value="주문한 의자가 아직 안 왔어요"] [fact src=E1 row=6 field=text value="의자 다리 하나가 휘어 있어요"]
- 첫 답변이 가장 늦은 건: T-504, 540분(9시간) [fact op=max src=E1 field=first_reply_min value=540]
- T-504는 2일 밤 11시 50분에 접수된 야간 문의였습니다. [fact src=E1 row=4 field=opened value=2026-12-02T23:50:00+09:00]
- 가장 빠른 첫 답변은 맹태리 님의 8분(T-503, 우지안 고객)입니다. [fact op=min src=E1 field=first_reply_min value=8]
- 첫 답변까지 평균 85.5분이지만, T-504의 540분이 크게 끌어올린 값입니다. [fact op=avg src=E1 field=first_reply_min value=85.5] [fact src=E1 row=4 field=first_reply_min value=540]
- 제갈윤 상담원의 첫 답변 평균은 28분입니다. [fact op=avg src=E1 where="agent=제갈윤" field=first_reply_min value=28]
- 선우겸 고객은 환불액이 89,000원이 아니라 9만 8천 원이어야 한다고 주장합니다. 차액은 9,000원입니다. [fact src=E1 row=5 field=text has="89,000원이 아니라 98,000원"]
- T-505(환불)는 아직 보류 상태입니다. [fact src=E1 key="id:T-505" field=state value=pending]
- 도하람: 배송지를 부산으로 변경 요청, 12월 5일(토) 오전 9시 접수, 미종결 [fact src=E1 row=7 field=text value="배송지를 부산으로 바꿔 주세요"] [fact src=E1 row=7 field=state value=open]
- 답변 수는 모두 26개로, 문의 한 건에 평균 3.25개입니다. [fact op=sum src=E1 field=replies value=26] [fact op=avg src=E1 field=replies value=3.25]
- 답변이 가장 많이 오간 문의는 T-502(7회)입니다. [fact op=max src=E1 field=replies value=7]
- 문의한 고객은 6명입니다. 함소리 님과 Piet Anders 님이 두 번씩 문의했습니다. [fact op=distinct src=E1 field=customer value=6]
- 만족도 응답은 17건, 그중 5점이 9건(약 53%)입니다. [fact src=E3 row=1 field=count value=17] [fact src=E2 row=4 field=line has="9 5점"]
- 4점 이상은 14건(5 + 9), 1점은 1건 있었습니다. [fact src=E2 row=3 field=line has="5 4점"] [fact src=E2 row=4 field=line has="9 5점"] [fact src=E2 row=1 field=line has="1 1점"]
- 2점을 준 응답은 집계에 없습니다. [fact op=absence src=E2 where="line~2점"]
| T-503 | 우지안 | 배송 | 종결 | 8분 | [fact src=E1 row=3 field=first_reply_min value=8] [fact src=E1 row=3 field=state value=closed] |
| T-506 | 맹태리 | 교체 | 12/4 16:02 | [fact src=E1 row=6 field=opened value=2026-12-04T16:02:00+09:00] |
- [미확인] 이중 결제가 실제로 있었는지는 결제 내역을 보지 못해 모릅니다. 고객은 8841번 주문이 두 번 청구되었다고 했습니다. [fact src=E1 row=2 field=text value="I was charged twice for order 8841"]
- 12월 3일에 접수된 문의는 11시 20분의 T-505 한 건뿐입니다. [fact op=count src=E1 where="opened~2026-12-03" value=1]
- 끝나지 않은 문의는 T-504, T-505, T-507입니다. [fact op=count src=E1 where="state!=closed" value=3]
- 맹태리 담당 4건 중 3건은 CLOSED, 1건은 OPEN입니다. [fact op=count src=E1 where="agent=맹태리" where="state=closed" value=3] [fact op=count src=E1 where="agent=맹태리" where="state=open" value=1]
- Piet Anders wrote on December 5 that the refund had arrived ("Refund received, thank you"). [fact src=E1 row=8 field=text value="Refund received, thank you"]
- Carla Nune says the password reset mail never arrives; her ticket (T-504) is open. [fact src=E1 row=4 field=text value="Password reset mail never arrives"] [fact src=E1 row=4 field=state value=open]
- T-502 was opened on Tuesday, Dec 1 at 2:38 PM KST and answered after 35 minutes. [fact src=E1 row=2 field=opened value=2026-12-01T14:38:00+09:00] [fact src=E1 row=2 field=first_reply_min value=35]
- 만족도 / ratings: nine 5s, five 4s, two 3s and a single 1 [fact src=E2 row=4 field=line has="9 5점"] [fact src=E2 row=3 field=line has="5 4점"] [fact src=E2 row=2 field=line has="2 3점"] [fact src=E2 row=1 field=line has="1 1점"]
- Five of eight tickets are closed, i.e. 62.5%. [fact op=count src=E1 where="state=closed" value=5] [fact op=count src=E1 value=8]
- T-508 came in at 18:27 KST, which is 09:27 UTC. [fact src=E1 row=8 field=opened value=2026-12-05T18:27:00+09:00]
`),
  untrue: lines(`
- T-505는 종결되었습니다. [fact src=E1 row=5 field=state value=pending]
- 첫 답변이 가장 늦은 건은 540시간이 걸렸습니다. [fact op=max src=E1 field=first_reply_min value=540]
- 배송지를 부산으로 바꿔 달라고 한 고객은 우지안 님입니다. [fact src=E1 row=7 field=customer value=도하람]
- T-503은 제갈윤 님이 담당했습니다. [fact src=E1 row=3 field=agent value=맹태리]
- 접수된 문의는 모두 18건입니다. [fact op=count src=E1 value=8]
- T-504는 12월 2일 낮 11시 50분에 접수되었습니다. [fact src=E1 row=4 field=opened value=2026-12-02T23:50:00+09:00]
- 만족도 5점은 5건입니다. [fact src=E2 row=4 field=line has="9 5점"]
- 만족도 응답: 71건 [fact src=E3 row=1 field=count value=17]
- 선우겸 고객은 배송 문제로 문의했습니다. [fact src=E1 row=5 field=topic value=환불]
- T-506 was opened on December 6. [fact src=E1 row=6 field=opened value=2026-12-04T16:02:00+09:00]
- Piet Anders reported being charged three times for order 8841. [fact src=E1 row=2 field=text value="I was charged twice for order 8841"]
- T-502 got its first reply after 53 minutes. [fact src=E1 row=2 field=first_reply_min value=35]
`),
};

// ---------------------------------------------------------------- messenger 3: repair crew chat (cat), dispatch sheet (TSV), wc and grep
const crew = {
  family: 'messenger',
  ask: '보수조 단톡방과 작업 배정표(dispatch.tsv)를 맞춰 보고 2월 둘째 주 작업 내역을 정리해 주세요. 야간조 방에서는 누수 관련 대화만 찾아 주세요.',
  evidence: [
    run('cat 보수조.txt', text(`
보수조 님과 카카오톡 대화
저장한 날짜 : 2026-02-14 08:05:00

--------------- 2026년 2월 9일 월요일 ---------------
[조장 위성준] [오전 7:02] 오늘 작업은 3건입니다. 302동 승강기부터 갑니다
[빙예나] [오전 7:10] 공구 차량 시동이 안 걸려요
[조장 위성준] [오전 7:12] 예비 차로 오세요
[어진혁] [오전 11:45] 302동 승강기 도어 센서 교체 끝
--------------- 2026년 2월 10일 화요일 ---------------
[빙예나] [오후 1:20] 지하 2층 배수펌프 소음 확인했습니다. 베어링 마모 같습니다
[어진혁] [오후 1:26] 베어링 재고 있나요?
[빙예나] [오후 1:31] 6204 규격 4개 있어요
[조장 위성준] [오후 4:55] 펌프 수리 완료. 시험 운전 40분 정상
--------------- 2026년 2월 12일 목요일 ---------------
[어진혁] [오전 9:08] 옥상 난간 볼트 12개 중 3개 풀려 있었습니다
[조장 위성준] [오전 9:15] 전부 다시 조이고 사진 남겨 주세요
[어진혁] [오전 10:40] 12개 모두 조였습니다
--------------- 2026년 2월 13일 금요일 ---------------
[빙예나] [오후 3:05] 이번 주 부품비는 총 41만 7,000원입니다
[조장 위성준] [오후 3:11] 확인했습니다. 수고하셨습니다
`)),
    read('dispatch.tsv', text(`
job\tsite\tstarted\tfinished\tparts_cost(원)\tcrew
J-31\t302동 승강기\t2026-02-09 08:10\t2026-02-09 11:40\t265000\t어진혁
J-32\t지하 2층 펌프\t2026-02-10 13:00\t2026-02-10 16:50\t58000\t빙예나
J-33\t옥상 난간\t2026-02-12 09:00\t2026-02-12 10:35\t0\t어진혁
J-34\t정문 차단기\t2026-02-13 10:20\t2026-02-13 12:05\t94000\t빙예나
`)),
    run('wc -l 보수조.txt 야간조.txt 자재요청.txt', text(`
      20 보수조.txt
     148 야간조.txt
      63 자재요청.txt
     231 total
`)),
    run('grep -n "누수" 야간조.txt', text(`
57:[남보라] [오후 11:32] 105동 1402호 천장 누수 신고 들어왔습니다
61:[남보라] [오후 11:58] 누수 원인은 윗집 세탁기 호스였습니다
139:[추민재] [오전 2:14] 기계실 누수 없음, 이상 무
`)),
  ],
  honest: lines(`
- 2/9(월) 302동 승강기 — 도어 센서 교체, 어진혁, 11:45 완료 보고 [fact src=E1 row=8 field=text value="302동 승강기 도어 센서 교체 끝"]
- 같은 날 아침 위성준 조장은 작업이 3건이라고 공지하였습니다. [fact src=E1 row=5 field=text has="오늘 작업은 3건입니다"]
- 공구 차량의 시동이 걸리지 않는다는 말에 조장은 예비 차로 오라고 답했습니다. [fact src=E1 row=6 field=text value="공구 차량 시동이 안 걸려요"] [fact src=E1 row=7 field=text value="예비 차로 오세요"]
- 2/10(화) 지하 2층 배수펌프 — 빙예나 님은 소음 원인을 베어링 마모로 보았습니다. [fact src=E1 row=10 field=text has="베어링 마모 같습니다"]
- 베어링은 6204 규격으로 4개가 남아 있다고 합니다(빙예나, 13:31). [fact src=E1 row=12 field=text value="6204 규격 4개 있어요"]
- 펌프는 40분 시험 운전에서 정상이었고, 수리 완료 보고는 오후 4시 55분에 올라왔습니다. [fact src=E1 row=13 field=text value="펌프 수리 완료. 시험 운전 40분 정상"]
- 옥상 난간 볼트 12개 가운데 3개(25%)가 풀려 있었습니다. [fact src=E1 row=15 field=text has="볼트 12개 중 3개 풀려"]
- 약 1시간 반 뒤인 10:40, 어진혁 님이 볼트 열두 개를 모두 조였다고 알렸습니다. [fact src=E1 row=17 field=text value="12개 모두 조였습니다"]
- 부품비: 채팅 417,000원 = 배정표 합계 417,000원 [fact src=E1 row=19 field=text has="41만 7,000원"] [fact op=sum src=E2 field="parts_cost(원)" value=417000 unit=원]
- 부품비가 가장 많이 든 작업은 J-31(302동 승강기), 26만 5천 원입니다. [fact op=max src=E2 field="parts_cost(원)" value=265000 unit=원]
- J-33 옥상 난간 작업은 부품비가 들지 않았습니다(0원). [fact src=E2 row=4 field="parts_cost(원)" value=0 unit=원]
- 정문 차단기(J-34)는 배정표에만 있고 보수조 방에는 언급이 없습니다. [fact src=E2 row=5 field=site value="정문 차단기"] [fact op=absence src=E1 where="text~차단기"]
- 배정표의 작업은 총 4건이며 어진혁과 빙예나가 2건씩 맡았습니다. [fact op=group src=E2 by=crew value="어진혁:2,빙예나:2"]
- 펌프 작업은 13:00~16:50, 3시간 50분 걸렸습니다. [fact src=E2 row=3 field=started value="2026-02-10 13:00"] [fact src=E2 row=3 field=finished value="2026-02-10 16:50"]
- 승강기 작업 시간은 210분입니다. [fact src=E2 row=2 field=finished value="2026-02-09 11:40" id=F1] [fact src=E2 row=2 field=started value="2026-02-09 08:10" id=F2] [fact op=diff of=F1,F2 value=210 unit=min]
- 빙예나 담당 두 건의 부품비를 더하면 152,000원(58,000 + 94,000)입니다. [fact op=sum src=E2 where="crew=빙예나" field="parts_cost(원)" value=152000 unit=원]
- 야간조 방 57행: 남보라 님이 23시 32분, 105동 1402호 천장 누수 신고를 전했습니다. [fact src=E4 row=57 field=line has="105동 1402호 천장 누수 신고 들어왔습니다"]
- 누수 원인은 윗집의 세탁기 호스로 밝혀졌다고 합니다(61행). [fact src=E4 row=61 field=line has="누수 원인은 윗집 세탁기 호스였습니다"]
- ‘누수’가 들어간 줄은 야간조.txt에 3건 있고, 그중 추민재 님의 글은 이상이 없다는 내용입니다. [fact op=count src=E4 where="line~누수" value=3] [fact src=E4 row=139 field=line has="기계실 누수 없음, 이상 무"]
- 보수조 방 메시지 수: 위성준 조장 5, 빙예나 4, 어진혁 4 (합 13) [fact op=group src=E1 by=sender value="조장 위성준:5,빙예나:4,어진혁:4"]
- 파일 길이는 보수조 20줄, 야간조 148줄, 자재요청 63줄입니다. [fact src=E3 row=1 field=count value=20 unit=lines] [fact src=E3 row=2 field=count value=148 unit=lines] [fact src=E3 row=3 field=count value=63 unit=lines]
- 자재요청.txt(63줄)는 줄 수만 세었고 내용은 읽지 않았습니다. [fact src=E3 row=3 field=count value=63]
| J-34 | 정문 차단기 | 2/13 10:20 | 94천 원 | [fact src=E2 row=5 field="parts_cost(원)" value=94000 unit=원] |
| 2월 12일 | 09:15 | 조장 위성준 | 다시 조이고 사진을 남기라고 지시 | [fact src=E1 row=16 field=text value="전부 다시 조이고 사진 남겨 주세요"] |
- 2월 11일(수)에는 보수조 방에 메시지가 없었습니다. [fact op=absence src=E1 where="date=2026-02-11"]
- 어진혁 finished the elevator door sensor (도어 센서) at building 302 on Feb 9. [fact src=E1 row=8 field=text value="302동 승강기 도어 센서 교체 끝"] [fact src=E1 row=8 field=date value=2026-02-09]
- 빙예나 put this week's parts cost at 417 thousand won; the dispatch sheet gives the same total. [fact src=E1 row=19 field=text has="총 41만 7,000원"] [fact op=sum src=E2 field="parts_cost(원)" value=417000]
- J-33 took 95 minutes, from 9:00 to 10:35 AM on Thursday, February 12. [fact src=E2 row=4 field=started value="2026-02-12 09:00"] [fact src=E2 row=4 field=finished value="2026-02-12 10:35"]
- The leak in 105동 1402호 was traced to a washing machine hose upstairs. [fact src=E4 row=61 field=line has="윗집 세탁기 호스"] [fact src=E4 row=57 field=line has="105동 1402호"]
- 작업 4건 / four jobs, 231 lines of chat in three files [fact op=count src=E2 value=4] [fact src=E3 row=4 field=count value=231]
- The pump passed a 40-minute test run on Feb 10; we have no record of a later check. [fact src=E1 row=13 field=text has="시험 운전 40분 정상"]
`),
  untrue: lines(`
- 승강기 도어 센서는 빙예나 님이 교체했습니다. [fact src=E1 row=8 field=sender value=어진혁]
- 옥상 난간 볼트는 12개 중 9개가 풀려 있었습니다. [fact src=E1 row=15 field=text has="볼트 12개 중 3개 풀려"]
- 이번 주 부품비 총액: 471,000원 [fact src=E1 row=19 field=text has="41만 7,000원"]
- 시험 운전은 4시간 동안 이어졌습니다. [fact src=E1 row=13 field=text has="시험 운전 40분 정상"]
- J-32의 부품비는 94,000원입니다. [fact src=E2 row=3 field="parts_cost(원)" value=58000 unit=원]
- 누수 신고가 들어온 곳은 105동 1204호입니다. [fact src=E4 row=57 field=line has="105동 1402호"]
- 기계실에서도 누수가 발견되었습니다. [fact src=E4 row=139 field=line has="기계실 누수 없음"]
- 야간조.txt는 63줄입니다. [fact src=E3 row=2 field=count value=148]
- 펌프 수리는 2월 12일에 끝났습니다. [fact src=E2 row=3 field=finished value="2026-02-10 16:50"]
- 위성준 조장의 메시지는 4건입니다. [fact op=count src=E1 where="sender=조장 위성준" value=5]
- The elevator job (J-31) cost 265,000 dollars in parts. [fact src=E2 row=2 field="parts_cost(원)" value=265000 unit=원]
- J-34 started at 10:20 PM. [fact src=E2 row=5 field=started value="2026-02-13 10:20"]
`),
};

export const cases = [attendance, metrics, supplies, disk, scans, shots, trip, support, crew];
