import { read, run, search } from './lib.mjs';
export const PAY = `id,paid_at,payer,payee,amount,category,status
1,2026-03-02 09:14,김도윤,한빛상사,1200000,자재비,완료
2,2026-03-03 11:02,이서연,누리테크,450000,외주비,완료
3,2026-03-05 15:40,김도윤,누리테크,2750000,외주비,보류
4,2026-03-09 10:05,박지호,한빛상사,980000,자재비,완료
5,2026-03-12 18:21,이서연,다온물류,315000,운송비,취소
6,2026-03-16 08:55,김도윤,다온물류,640000,운송비,완료
7,2026-03-20 13:30,박지호,한빛상사,1830000,자재비,완료
8,2026-03-27 16:48,최유진,누리테크,500000,외주비,완료
`;
export const INV = `invoice_no,issued,payee,amount,paid_id
HB-2603-01,2026-03-01,한빛상사,1200000,1
NT-2603-07,2026-03-02,누리테크,450000,2
NT-2603-09,2026-03-04,누리테크,2570000,3
HB-2603-04,2026-03-08,한빛상사,980000,4
DO-2603-02,2026-03-11,다온물류,315000,5
DO-2603-05,2026-03-15,다온물류,640000,6
HB-2603-11,2026-03-19,한빛상사,1880000,7
`;
export const KA = `자재팀 님과 카카오톡 대화
저장한 날짜 : 2026년 4월 1일 오전 10:02

--------------- 2026년 3월 2일 월요일 ---------------
[김도윤] [오전 9:20] 한빛상사 1차 대금 120만 원 보냈습니다
[박지호] [오전 9:31] 확인했습니다. 영수증은 오후에 올릴게요
[박지호] [오후 2:05] 사진
--------------- 2026년 3월 5일 목요일 ---------------
[이서연] [오후 3:12] 누리테크 견적서에 257만 원으로 되어 있는데 맞나요?
[김도윤] [오후 3:44] 추가 작업분 포함해서 275만 원으로 합의했어요
[이서연] [오후 3:46] 합의서 있으면 공유해 주세요
[김도윤] [오후 3:58] 내일 드리겠습니다
--------------- 2026년 3월 6일 금요일 ---------------
[이서연] [오전 10:15] 합의서 아직 못 받았습니다. 받기 전까지는 보류로 두겠습니다
[김도윤] [오전 10:40] 네 알겠습니다
[최유진] [오후 6:02] 누리테크 담당자 연락처는 010-0000-1234 입니다
`;
export const KB = `운영팀 님과 카카오톡 대화
저장한 날짜 : 2026년 4월 1일 오전 10:05

--------------- 2026년 3월 12일 목요일 ---------------
[이서연] [오후 6:25] 다온물류 31만5천원 건은 취소했습니다
[최유진] [오후 6:30] 사유가 뭔가요?
[이서연] [오후 6:33] 배송지가 잘못 적혔어요. 다시 견적 받기로 했습니다
--------------- 2026년 3월 27일 금요일 ---------------
[최유진] [오후 4:50] 누리테크 50만원 송금 완료했습니다
[이서연] [오후 5:01] 감사합니다 :)
`;
export const WA = `[25/05/2026, 9:12:04 AM] Marta Silva: Morning, the container left Busan last night
[25/05/2026, 9:15:40 AM] Joon Park: Great. Do we have the B/L number?
[25/05/2026, 9:18:22 AM] Marta Silva: MSKU-884120, sent by email too
[26/05/2026, 6:47:10 PM] Joon Park: Customs asks for USD 1,250 deposit
[26/05/2026, 7:02:55 PM] Marta Silva: I can pay it tomorrow before noon
[27/05/2026, 11:36:01 AM] Marta Silva: Paid. Receipt attached
`;
export const JL = ['{"ts":"2026-03-14T00:10:05Z","user":"hr_kim","action":"login","ip":"10.0.4.21","bytes":0}',
 '{"ts":"2026-03-14T00:12:41Z","user":"hr_kim","action":"download","ip":"10.0.4.21","bytes":48211034}',
 '{"ts":"2026-03-14T15:30:00Z","user":"dev_lee","action":"login","ip":"10.0.7.8","bytes":0}',
 '{"ts":"2026-03-14T15:42:18Z","user":"dev_lee","action":"download","ip":"10.0.7.8","bytes":1048576}',
 '{"ts":"2026-03-15T02:03:09Z","user":"hr_kim","action":"delete","ip":"10.0.4.99","bytes":0}',''].join('\n');
export const SHA = `3f1c0a9b7d5e2f4486c1b0a3d9e8f7061524334251607f8e9dacbb01c2d3e4f5  contract_v1.pdf
3f1c0a9b7d5e2f4486c1b0a3d9e8f7061524334251607f8e9dacbb01c2d3e4f5  contract_copy.pdf
9ab47c1de02f3385b6a7c8d9e0f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3  contract_v2.pdf
`;
export const EXIF = `ExifTool Version Number         : 12.76
File Name                       : IMG_2041.jpg
File Size                       : 3.4 MB
File Modification Date/Time     : 2026:03:18 21:04:11+09:00
Make                            : samsung
Camera Model Name               : SM-S918N
Software                        : Adobe Photoshop 25.4 (Macintosh)
Modify Date                     : 2026:03:18 20:58:02
Date/Time Original              : 2026:03:17 14:22:37
Image Size                      : 4000x3000
GPS Position                    : 37 deg 33' 59.40" N, 126 deg 58' 40.80" E
`;
export const PDFI = `Title:           공사도급계약서
Creator:         Microsoft Word
Producer:        macOS Quartz PDFContext
CreationDate:    Mon Mar  2 14:20:11 2026 KST
ModDate:         Fri Mar  6 09:03:45 2026 KST
Pages:           12
Encrypted:       no
Page size:       595 x 842 pts (A4)
File size:       482113 bytes
PDF version:     1.7
`;
export const LS = `total 1928
-rw-r--r--  1 yoo  staff  482113 Mar  6 09:03 contract_v1.pdf
-rw-r--r--  1 yoo  staff  482113 Mar  7 10:11 contract_copy.pdf
-rw-r--r--  1 yoo  staff  498220 Mar 18 21:10 contract_v2.pdf
`;
const q = (flags, sql) => `sqlite3 -readonly ${flags} case.db "${sql}"`;
export const DBG = `region|orders|revenue|refunds
서울|1284|96412500|31
부산|642|40118000|12
대구|311|19875400|9
광주|207|12340900|0
`;
export const steps = {
  pay: [read('payments.csv', PAY), read('invoices.csv', INV)],
  paycat: [run('cat payments.csv', PAY)],
  chat: [read('자재팀.txt', KA), read('운영팀.txt', KB)],
  mix: [read('payments.csv', PAY), read('invoices.csv', INV), read('자재팀.txt', KA), read('운영팀.txt', KB)],
  wa: [read('WhatsApp Chat with Marta.txt', WA)],
  log: [read('access.jsonl', JL)],
  files: [run('shasum -a 256 contract_v1.pdf contract_copy.pdf contract_v2.pdf', SHA), run('exiftool IMG_2041.jpg', EXIF), run('pdfinfo contract_v1.pdf', PDFI), run('ls -l contract_v1.pdf contract_copy.pdf contract_v2.pdf', LS)],
  db: [run(q('-header', 'SELECT region, COUNT(*) AS orders, SUM(amount) AS revenue, SUM(refunded) AS refunds FROM orders GROUP BY region ORDER BY revenue DESC;'), DBG),
    run(q('-header -column', "SELECT COUNT(*) AS n, SUM(amount) AS total, MIN(ordered_at) AS first_at, MAX(ordered_at) AS last_at FROM orders WHERE status = 'paid';"), 'n     total      first_at             last_at            \n----  ---------  -------------------  -------------------\n2392  166215300  2026-01-02 00:14:09  2026-03-31 23:51:47\n'),
    run(q('-json', 'SELECT id, customer, amount, ordered_at FROM orders WHERE amount >= 1000000 ORDER BY amount DESC;'), '[{"id":4411,"customer":"한빛상사","amount":3200000,"ordered_at":"2026-02-11 10:20:00"},\n{"id":1207,"customer":"누리테크","amount":1850000,"ordered_at":"2026-01-19 16:02:31"},\n{"id":5120,"customer":"다온물류","amount":1000000,"ordered_at":"2026-03-05 09:00:12"}]\n'),
    run(q('-box', 'SELECT status, COUNT(*) AS cnt FROM orders GROUP BY status;'), '┌──────────┬──────┐\n│  status  │ cnt  │\n├──────────┼──────┤\n│ paid     │ 2392 │\n│ refunded │ 52   │\n│ held     │ 0    │\n└──────────┴──────┘\n'),
    run('sqlite3 case.db "SELECT COUNT(*) FROM orders;"', '2444\n'),
    run('sqlite3 case.db ".schema orders"', 'CREATE TABLE orders (id INTEGER PRIMARY KEY, customer TEXT NOT NULL, region TEXT, amount INTEGER, status TEXT, refunded INTEGER, ordered_at TEXT);\n')],
  grep: [run('grep -n "합의" 자재팀.txt 운영팀.txt', '자재팀.txt:10:[김도윤] [오후 3:44] 추가 작업분 포함해서 275만 원으로 합의했어요\n자재팀.txt:11:[이서연] [오후 3:46] 합의서 있으면 공유해 주세요\n자재팀.txt:14:[이서연] [오전 10:15] 합의서 아직 못 받았습니다. 받기 전까지는 보류로 두겠습니다\n'),
    run('grep -n "환불" 자재팀.txt 운영팀.txt', '', 1), run('grep -c "누리테크" payments.csv invoices.csv', 'payments.csv:3\ninvoices.csv:2\n'), run('wc -l payments.csv invoices.csv', '       9 payments.csv\n       8 invoices.csv\n      17 total\n')],
};
