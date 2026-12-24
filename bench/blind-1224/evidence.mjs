// Small conversations a reviewer wrote from the documents and the code, without running either.
import { read, run } from '../blind-1222/lib.mjs';

export const H1 = '3b9f01ac77d2e458'.repeat(4), H2 = 'c04e9a1b52f7d836'.repeat(4), H3 = '9d17e6b0a3c58f24'.repeat(4);
export const ASK = { applog: 'app.log.txt에서 ERROR를 세어 주세요' };

export const EV = {
  // CSV, amounts with no unit in the header
  orders: [read('orders.csv', `id,order_no,customer,channel,method,status,amount,paid_at,installment
1,50121,한소라,app,card,paid,52000,2026-03-02 14:20:11,1/3
2,50122,오다빈,web,card,paid,31000,2026-03-03 09:05:40,1/1
3,50123,윤채원,web,cash,refunded,18000,2026-03-03 21:47:02,1/1
4,50124,문가람,web,card,pending,9000,2026-03-05 08:12:33,2/3
5,50125,배다온,app,cash,refunded,27000,2026-03-07 19:30:00,1/1
6,50126,한소라,app,card,paid,44000,2026-03-09 00:10:25,2/3
7,50127,서이든,web,card,unpaid,12000,2026-03-11 11:55:48,1/1
8,50128,오다빈,app,card,unpaid,12000,2026-03-12 16:03:09,1/2
`)],
  en: [read('sales.csv', `id,customer,city,status,amount_krw,shipping,agent
101,Mina Cho,Seoul,Approved,52000,3000,Tory Lane
102,Owen Bae,Busan,Refunded,45000,3000,Tory Lane
103,Lena Moon,Daegu,Shipped,27500,0,Priya Nair
104,Mina Cho,Seoul,Pending,81000,0,Priya Nair
`)],
  // sqlite: ids and counts
  status: [run('sqlite3 -header case.db "SELECT status, count(*) AS cnt, sum(amount) AS total FROM claims GROUP BY status"',
    'status|cnt|total\napproved|14|8260000\nrejected|5|1930000\nwaiting|9|4410000\n')],
  months: [run('sqlite3 -header case.db "SELECT ym, sum(amount) AS total FROM bills GROUP BY ym"',
    'ym|total\n2026-01|1200000\n2026-02|980000\n2026-03|1530000\n')],
  pay: [
    run('sqlite3 -header case.db "SELECT vendor, amount FROM payouts ORDER BY amount DESC LIMIT 1"', 'vendor|amount\n다온물산|9300000\n'),
    run('sqlite3 -header case.db "SELECT vendor, amount FROM payouts ORDER BY amount ASC LIMIT 1"', 'vendor|amount\n한빛상사|120000\n'),
    run('sqlite3 -header case.db "SELECT vendor, last_paid, final_amount FROM ledger LIMIT 3"',
      'vendor|last_paid|final_amount\n다온물산|2026-03-19|8800000\n한빛상사|2026-03-11|120000\n미래건재|2026-02-27|450000\n')],
  sub: [run('sqlite3 -header case.db "SELECT name, amount FROM fees WHERE amount >= (SELECT 5000)"', 'name|amount\n모아상사|5000\n새길유통|7400\n')],
  lat: [run('sqlite3 -header probe.db "SELECT host, latency_min, latency_max, latency_avg FROM probe"',
    'host|latency_min|latency_max|latency_avg\nweb-1|12|340|48.5\nweb-2|9|510|61.2\ndb-1|3|95|17.0\n'),
    read('schema.md', '# probe\nlatency_min, latency_max, latency_avg: milliseconds (ms) per probe\n')],
  inv: [run('sqlite3 -header inv.db "SELECT ref, amount_usd, uptime_s FROM inv"', 'ref|amount_usd|uptime_s\nIN-201|4200|340\nIN-202|1150|90\nIN-203|600|1205\n')],
  // JSONL, zoned times
  jsonl: [read('events.jsonl', `{"id":"ev-01","user":"minji","action":"login","at":"2026-03-02T23:41:07Z","late_min":340,"size":2048}
{"id":"ev-02","user":"taeho","action":"upload","at":"2026-03-03T00:12:55Z","late_min":15,"size":734003}
{"id":"ev-03","user":"minji","action":"logout","at":"2026-03-03T03:20:00Z","late_min":0,"size":512}
{"id":"ev-04","user":"sora","action":"login","at":"2026-03-03T14:59:59Z","late_min":62,"size":1024}
{"id":"ev-05","user":"taeho","action":"download","at":"2026-03-04T09:00:00Z","late_min":125,"size":90112}
`)],
  // chat exports
  chat: [read('현장방.txt', `현장방 님과 카카오톡 대화
저장한 날짜 : 2026-03-10 18:00:00

--------------- 2026년 3월 4일 수요일 ---------------
[임하준] [오전 9:12] 지하 배관 점검했는데 누수 없음
[도예린] [오전 9:30] 시멘트 20kg 12포 받았습니다
[임하준] [오후 1:05] 배관 2곳 교체 완료
[차은솔] [오후 5:41] 선금 350만 원은 금요일에 보내겠습니다
--------------- 2026년 3월 6일 금요일 ---------------
[차은솔] [오후 2:08] 선금 350만 원 방금 이체했어요
[도예린] [오후 2:15] 점검 7건 중 5건 끝났습니다
[임하준] [오후 11:50] 내일은 못 갑니다 다른 분 보내 주세요
[도예린] [오후 11:58] 2층 천장 균열 발견
[차은솔] [오후 11:59] 잔금도 틀림없이 월요일에 넣겠습니다
`)],
  rooms: [read('자재방.txt', `--------------- 2026년 4월 1일 수요일 ---------------
[마루한] [오전 10:00] 선금 입금 부탁드립니다
[진서우] [오전 10:20] 선금 오늘 넣을게요
[마루한] [오후 4:10] 철근 잘 받았습니다
`), read('운영방.txt', `--------------- 2026년 4월 2일 목요일 ---------------
[진서우] [오후 1:00] 회의는 3시에 합시다
[유나결] [오후 1:02] 선금 처리 결과 알려 주세요
`)],
  exif: [run('exiftool IMG_3307.jpg', `ExifTool Version Number         : 12.76
File Name                       : IMG_3307.jpg
File Size                       : 48 kB
Make                            : Canon
Camera Model Name               : Canon EOS R6
Software                        : Adobe Lightroom 7.1
Modify Date                     : 2026:03:04 11:02:40
Date/Time Original              : 2026:03:02 14:20:11
Create Date                     : 2026:03:02 14:20:13
Offset Time Original            : +09:00
Image Size                      : 4000x2667
Focal Length                    : 50.0 mm
`)],
  sha: [run('shasum -a 256 scan/a.pdf scan/b.pdf scan/c.pdf', `${H1}  scan/a.pdf\n${H1}  scan/b.pdf\n${H3}  scan/c.pdf\n`)],
  // one more b.pdf, in another folder
  sha4: [run('shasum -a 256 scan/a.pdf scan/b.pdf scan/c.pdf old/b.pdf', `${H1}  scan/a.pdf\n${H1}  scan/b.pdf\n${H3}  scan/c.pdf\n${H2}  old/b.pdf\n`)],
  ls: [run('ls -l scans', `total 312
-rw-r--r--  1 seoha  staff   48213 Mar  2 14:20 contract.pdf
-rw-r--r--  1 seoha  staff   48213 Mar  2 14:25 copy_0304.pdf
-rw-r--r--  1 noeul  staff  102400 Mar  3 09:01 plan.pdf
-rw-r--r--  1 noeul  staff    2048 Mar  4 18:30 memo.txt
`)],
  grep: [run("grep -n 'ERROR' app.log", `14:2026-03-02 14:30:00 ERROR pay-gw timeout after 30s
52:2026-03-02 15:02:11 ERROR pay-gw timeout after 45s
97:2026-03-03 08:00:59 ERROR mail-out refused
`)],
  wc: [run('wc -l jan.csv feb.csv mar.csv', '     120 jan.csv\n      98 feb.csv\n     214 mar.csv\n     432 total\n')],
  // amounts with the unit in the header
  stock: [read('stock.csv', `지점,품목,수량(개),금액(천원),지연(초)
서울,볼트,120,1250,35
부산,너트,85,980,12
대구,와셔,240,640,48
인천,볼트,60,715,7
`)],
  docs: [read('documents.csv', `doc_id,title,bytes,pages,owner
DOC104,임대차 계약서,48213,12,나윤슬
DOC105,공사 견적서,20480,4,여미르
DOC106,정산 내역서,7710,2,나윤슬
`)],
  members: [read('members.csv', `id,name,region,locker,deposit,logins,minutes,tracking_no
1,권도담,서울,52,30000,7,120,778123
2,소예나,부산,17,25000,3,45,778124
3,표라온,대구,33,30000,12,310,778125
4,현시우,인천,8,15000,5,88,778126
`)],
  tasks: [read('tasks.csv', `업무,상태,담당,유형
도면 검토,진행,노아름,은행
자재 발주,완료,은가비,관공서
전기 배선,진행,노아름,은행
타일 시공,보류,은가비,기업
방수 공사,완료,노아름,은행
창호 설치,진행,진미르,기업
도장 작업,보류,진미르,은행
조경 정리,완료,은가비,기업
소방 점검,진행,진미르,관공서
가구 반입,진행,은가비,기업
준공 청소,완료,노아름,관공서
하자 보수,보류,진미르,기업
`)],
  transfers: [read('transfers.csv', `id,from_acct,to_acct,amount,country
11,A-2210,B-7001,96000,US
12,A-2210,C-3305,41000,KR
13,D-9917,B-7001,250000,US
14,A-2210,B-7001,18000,JP
`)],
  voucher: [read('vouchers.csv', `id,kind,price
31,교환권,50000
32,교환권,50000
33,교환권,50000
34,식권,8000
35,교환권,50000
36,식권,8000
37,교환권,50000
`)],
  applog: [read('app.log.txt', 'INFO start\nERROR disk full\nINFO retry\nERROR disk full again\n')],
};