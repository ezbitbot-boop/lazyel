// A second reviewer, the same way.
import { read, run } from '../blind-1222/lib.mjs';
export const H1 = 'c0ffee12ab34cd56ef7890a1b2c3d4e5f60718293a4b5c6d7e8f901234567891', H2 = '5d41402abc4b2a76b9719d911017c592a1b2c3d4e5f60718293a4b5c6d7e8f90';
const SHIP = `id,shipped_at,client,city,boxes,weight_kg,fee(원),state
21,2026-04-01 08:30,Orion,인천,14,320,185000,delivered
22,2026-04-02 13:15,Vega,부산,6,95,72000,delayed
23,2026-04-03 09:40,Orion,대전,22,510,264000,delivered
24,2026-04-06 17:05,Lyra,인천,9,148,98000,returned
25,2026-04-08 10:20,Vega,인천,17,402,231000,delivered
26,2026-04-09 15:55,Lyra,부산,3,41,38000,delivered
`;
const LOG = `{"seq":1,"at":"2026-04-10T23:50:00Z","host":"web-01","user":"mina","event":"login","tries":1,"latency_ms":340}
{"seq":2,"at":"2026-04-11T00:05:00Z","host":"web-02","user":"jonas","event":"login_failed","tries":12,"latency_ms":905}
{"seq":3,"at":"2026-04-11T02:20:00Z","host":"web-01","user":"mina","event":"logout","tries":0,"latency_ms":120}
{"seq":4,"at":"2026-04-11T06:45:00Z","host":"db-01","user":"jonas","event":"login","tries":3,"latency_ms":480}
{"seq":5,"at":"2026-04-11T09:00:00Z","host":"web-02","user":"tara","event":"login_failed","tries":7,"latency_ms":760}
`;
const STOCK = `sku    name    qty  late_min  price_usd
-----  ------  ---  --------  ---------
KX-10  Walnut  40   0         125
KX-11  Maple   15   35        90
KX-12  Birch   0    120       60
KX-13  Cedar   62   340       210
`;
const CHAT = `공사방 님과 카카오톡 대화
저장한 날짜 : 2026-05-02 10:00:00

--------------- 2026년 4월 28일 화요일 ---------------
[정해솔] [오전 8:40] 누수 없음 확인했습니다
[문지후] [오전 9:10] 시멘트 20kg 12포 들어왔습니다
[정해솔] [오후 1:25] 잔금 450만 원은 30일에 보내겠습니다
--------------- 2026년 4월 29일 수요일 ---------------
[문지후] [오전 7:55] 7건 중 5건 수리 끝났습니다
[나은채] [오후 4:30] 도면 2장은 아직 못 받았습니다
[정해솔] [오후 11:50] 내일 현장은 쉽니다
`;
const EXIF = `File Name                       : site.jpg
File Size                       : 2.4 MB
Make                            : Canon
Camera Model Name               : Canon EOS R6
Date/Time Original              : 2026:04:28 09:12:05
Modify Date                     : 2026:04:30 21:40:10
Software                        : Lightroom 13.2
ISO                             : 400
`;
export const EV = {
  ship: [read('ship.csv', SHIP)],
  head: [run('head -3 ship.csv', SHIP.split('\n').slice(0, 3).join('\n') + '\n')],
  log: [read('login.jsonl', LOG)],
  stock: [run('sqlite3 -header -column stock.db "SELECT sku, name, qty, late_min, price_usd FROM stock;"', STOCK)],
  top: [run('sqlite3 -header -column stock.db "SELECT sku, qty FROM stock ORDER BY qty DESC LIMIT 2;"', 'sku    qty\n-----  ---\nKX-13  62\nKX-10  40\n')],
  chat: [read('공사방.txt', CHAT)],
  sha: [run('shasum -a 256 plan.pdf plan_old.pdf plan_new.pdf', `${H1}  plan.pdf\n${H1}  plan_old.pdf\n${H2}  plan_new.pdf\n`)],
  exif: [run('exiftool site.jpg', EXIF)],
  ls: [run('ls -l logs', 'total 96\n-rw-r--r--  1 dana  staff  18320 Apr  3 09:15 api.log\n-rw-r--r--  1 dana  staff   4096 Apr  5 18:02 cron.log\n-rw-r-----  1 root  staff  25600 Apr  7 00:30 auth.log\n')],
  wc: [run('wc -l api.log cron.log auth.log', '     212 api.log\n      48 cron.log\n     305 auth.log\n     565 total\n')],
  grep: [run('grep -n "ERROR" api.log', '14:2026-04-03 08:01:22 ERROR timeout upstream=pay\n57:2026-04-03 08:40:09 ERROR refused upstream=mail\n130:2026-04-03 09:02:55 ERROR timeout upstream=pay\n')],
  club: [read('club_x.csv', 'no,name,joined\nM-1,서도겸,2025-01-03\nM-2,유하람,2025-02-04\nM-3,Nora Kim,2025-03-05\n'), read('club_y.csv', 'no,name,joined\nM-2,유하람,2025-06-01\nM-3,Nora Kim,2025-06-02\nM-9,천보라,2025-06-03\n')],
};
export const ASK = {};