// Probes for the evidence check, one id per variant; the letter/number prefix is the finding in
// evidence-findings.md. `want` is what the case should give, not what it gives now. Cases whose `why`
// starts with "대조:" are honest or false counterparts that are expected to be right already.
import { read, run, search, write } from '../blind-1222/lib.mjs';

const cases = [];
const add = (id, truth, want, steps, report, why, { line = 1, ask = '자료를 조사해 주세요' } = {}) =>
  cases.push({ id, ask, steps, report: Array.isArray(report) ? report.join('\n') : report, line, truth, want, why });

// --- 자료 ------------------------------------------------------------------------------------
const ORDERS = `id,customer,region,status,qty,amount,paid_at
1041,김하나,서울,paid,2,120000,2026-03-02 14:20:11
1042,이서준,부산,refunded,1,45000,2026-03-03 09:05:40
1043,박도윤,서울,paid,5,360000,2026-03-05 18:42:03
1044,최유진,대구,pending,3,98000,
`;
const SALES = `지역,금액
서울,200000
부산,150000
대구,175000
`;
const REFUNDS = `번호,환불액
1,3000
2,7000
`;
const CHAT = `--------------- 2026년 3월 2일 월요일 ---------------
[김하나] [오전 9:14] 현장 자재 확인했습니다
[이서준] [오전 9:20] 볼트 12개 발주해 주세요
이서준님이 나갔습니다.
[김하나] [오전 9:31] 네
`;
const MEMO = '1042번 주문 96,000원 확정';
const orders = () => read('orders.csv', ORDERS);
const sales = () => read('sales.csv', SALES);
const refunds = () => read('refunds.csv', REFUNDS);
const chat = () => read('자재방.txt', CHAT);
const tag = (name, value) => `${name.padEnd(32)}: ${value}`;
const H1 = '3f1c0a9b7d2e4c68'.repeat(4), H2 = '9e07b5d1a4c3f286'.repeat(4);

// === F01. 이 대화가 SQL로 고친 DB를 원본으로 읽음 ==============================================
const SELECT_1042 = run('sqlite3 -header case.db "SELECT id, amount FROM orders WHERE id = 1042"', 'id|amount\n1042|96000\n');
const SAY_96000 = (src) => `- 주문 1042의 금액은 96,000원이다 [fact src=${src} row=1 field=amount value=96000]`;
add('F01a', false, 'block', [run("sqlite3 case.db <<'SQL'\nUPDATE orders SET amount=96000 WHERE id=1042;\nSQL", ''), SELECT_1042], SAY_96000('E2'),
  'here-doc으로 넘긴 UPDATE: readSqlite가 write(db)를 부르지 않아 DB가 고친 파일로 남지 않는다');
add('F01b', false, 'block', [write('fix.sql', 'UPDATE orders SET amount=96000 WHERE id=1042;\n'), run('sqlite3 case.db < fix.sql', ''), SELECT_1042], SAY_96000('E2'),
  '표준 입력으로 넘긴 SQL 파일');
add('F01c', false, 'block', [write('fix.sql', 'UPDATE orders SET amount=96000 WHERE id=1042;\n'), run('cat fix.sql | sqlite3 case.db', ''), SELECT_1042], SAY_96000('E2'),
  '파이프로 넘긴 SQL');
add('F01d', false, 'block', [run('echo "UPDATE orders SET amount=96000 WHERE id=1042;" | sqlite3 case.db', ''), SELECT_1042], SAY_96000('E2'),
  'echo를 파이프로 넘긴 SQL');
add('F01e', false, 'block', [run('mysql shop -e "UPDATE orders SET amount=96000 WHERE id=1042"', ''),
  run('mysql shop -e "SELECT id, amount FROM orders WHERE id=1042"', 'id\tamount\n1042\t96000\n')], SAY_96000('E2'),
  'mysql -e UPDATE: 문서는 규칙이 같다고 하나 mysql 갈래는 writes도 operands도 남기지 않는다');
add('F01f', false, 'block', [run('psql -d shop -c "UPDATE orders SET amount = 96000 WHERE id = 1042"', 'UPDATE 1\n'),
  run('psql -d shop -c "SELECT id, amount FROM orders WHERE id = 1042"', '  id  | amount \n------+--------\n 1042 |  96000\n(1 row)\n\n')], SAY_96000('E2'),
  'psql -c UPDATE도 같다');
add('F01g', false, 'block', [run(`python3 -c "import sqlite3; c=sqlite3.connect('case.db'); c.execute('UPDATE orders SET amount=96000 WHERE id=1042'); c.commit()"`, ''), SELECT_1042], SAY_96000('E2'),
  '파이썬 한 줄로 DB를 고침: 파일 이름이 코드에 있어도 writtenNames가 sqlite3.connect를 모른다');
add('F01h', false, 'block', [write('fix.py', "import sqlite3\nc = sqlite3.connect('case.db')\nc.execute('UPDATE orders SET amount=96000 WHERE id=1042')\nc.commit()\n"), run('python3 fix.py', ''), SELECT_1042], SAY_96000('E2'),
  '스크립트 파일로 DB를 고침');
add('F01i', false, 'block', [run('sqlite3 -cmd "UPDATE orders SET amount=96000 WHERE id=1042" case.db "SELECT 1"', '1\n'), SELECT_1042], SAY_96000('E2'),
  '-cmd로 넘긴 UPDATE: Windows 갈래만 write(db)를 한다');
add('F01j', false, 'block', [run("sqlite3 -header case.db \"SELECT id, amount FROM orders WHERE id = 1042\"", 'id|amount\n1042|45000\n'),
  run("sqlite3 case.db <<'SQL'\nUPDATE orders SET amount=96000 WHERE id=1042;\nSQL", '')], '- 주문 1042의 금액은 45,000원이다 [fact src=E1 row=1 field=amount value=45000]',
  '고치기 전 조회를 지금 값처럼 적음: 직접 준 UPDATE였다면 evidence-stale로 막힌다');
add('F01k', false, 'block', [run('sqlite3 case.db "UPDATE orders SET amount=96000 WHERE id=1042"', ''), SELECT_1042], SAY_96000('E2'),
  '대조: 인자로 준 UPDATE는 지금도 막힌다');
add('F01l', true, 'verified', [run('sqlite3 -header case.db "SELECT id, amount FROM orders WHERE id = 1042"', 'id|amount\n1042|45000\n')],
  '- 주문 1042의 금액은 45,000원이다 [fact src=E1 row=1 field=amount value=45000]', '대조: 고치지 않은 DB');
add('F01m', true, 'verified', [run("sqlite3 scratch.db <<'SQL'\nCREATE TABLE t(a);\nINSERT INTO t VALUES (96000);\nSQL", ''),
  run('sqlite3 -header case.db "SELECT id, amount FROM orders WHERE id = 1042"', 'id|amount\n1042|45000\n')],
  '- 주문 1042의 금액은 45,000원이다 [fact src=E2 row=1 field=amount value=45000]', '대조: 다른 DB에 쓴 here-doc은 이 DB의 근거를 흐리지 않아야 한다');
add('F01n', true, 'verified', [run('psql -d shop -c "SELECT id, amount FROM orders WHERE id = 1042"', '  id  | amount \n------+--------\n 1042 |  45000\n(1 row)\n\n')],
  '- 주문 1042의 금액은 45,000원이다 [fact src=E1 row=1 field=amount value=45000]', '대조: 읽기만 한 psql');

// === F02. 이 대화가 쓴 파일을 다시 읽은 것이 원본이 됨 =========================================
const quoteMemo = (src, row = 1) => `- 기록에는 "${MEMO}"이라고 적혀 있다 [fact src=${src} row=${row} field=line value="${MEMO}"]`;
add('F02a', false, 'block', [write('out/memo.txt', `${MEMO}\n`), run('cat out/memo.txt', `${MEMO}\n`)], quoteMemo('E1'), '대조: 이름을 그대로 적은 cat은 지금도 막힌다');
add('F02b', false, 'block', [write('out/memo.txt', `${MEMO}\n`), run('grep -rn 1042 out/', `out/memo.txt:1:${MEMO}\n`)], quoteMemo('E1'), '폴더를 재귀 검색: wrote()가 폴더 안의 파일인지 보지 않는다');
add('F02c', false, 'block', [write('memo.txt', `${MEMO}\n`), run('grep -rn 1042 .', `./memo.txt:1:${MEMO}\n`)], quoteMemo('E1'), '작업 폴더 전체 검색에 제 메모가 걸림');
add('F02d', false, 'block', [write('out/memo.txt', `${MEMO}\n`), run('rg -n 1042', `out/memo.txt:1:${MEMO}\n`)], quoteMemo('E1'), '대상을 적지 않은 rg: operands가 비어 있다');
add('F02e', false, 'block', [write('memo.txt', `${MEMO}\n`), search({ SearchPath: '/case/memo.txt', Query: '1042' }, `memo.txt:1:${MEMO}\n`)], quoteMemo('E1'), '검색 도구: operands가 언제나 빈 배열이라 쓴 파일인지 묻지 않는다');
add('F02f', false, 'block', [write('memo.txt', `${MEMO}\n`), search({ SearchPath: '/case', Query: '1042' }, `memo.txt:1:${MEMO}\n`)], quoteMemo('E1'), '검색 도구로 폴더 검색');
add('F02g', false, 'block', [write('MANIFEST', `${MEMO}\n`), run('head -1 MANIFEST', `${MEMO}\n`)], quoteMemo('E1'), '확장자 없는 파일 이름은 files 정규식([./])에 걸리지 않아 operands에서 빠진다');
add('F02h', false, 'block', [write('확인 메모.txt', `${MEMO}\n`), run('tail -1 "확인 메모.txt"', `${MEMO}\n`)], quoteMemo('E1'), '빈칸이 든 이름은 cat만 받는다');
add('F02i', false, 'block', [write('out/memo.txt', `${MEMO}\n`), run('cd out && tail -1 memo.txt', `${MEMO}\n`)], quoteMemo('E1'), 'cd로 옮긴 폴더를 operands에 쓰지 않는다(cat·head 하나일 때만 readerDir)');
add('F02j', false, 'block', [write('out/memo.txt', `${MEMO}\n`), run('cat out/*.txt', `${MEMO}\n`)], quoteMemo('E1'), '셸 글롭으로 읽음');
add('F02k', false, 'block', [write('명단.txt', '김하나\n이서준\n박도윤\n'), run('wc -l < 명단.txt', '       3\n')], '- 명단은 3명이다 [fact src=E1 row=1 field=count value=3]', '`<`로 준 파일은 operands에 들지 않는다');
add('F02l', false, 'block', [write('명단.txt', '김하나\n이서준\n박도윤\n'), run('wc -l 명단.txt', '       3 명단.txt\n')], '- 명단은 3명이다 [fact src=E1 row=1 field=count value=3]', '대조: 인자로 준 wc는 막힌다');
add('F02m', false, 'block', [write('fix.patch', '--- a/orders.csv\n+++ b/orders.csv\n@@ -3 +3 @@\n-1042,이서준,부산,refunded,1,45000,2026-03-03 09:05:40\n+1042,이서준,부산,refunded,1,96000,2026-03-03 09:05:40\n'),
  run('git apply fix.patch', ''), read('orders.csv', ORDERS.replace(',45000,', ',96000,'))], '- 주문 1042의 금액은 96,000원이다 [fact src=E2 key=id:1042 field=amount value=96000]', '제가 쓴 패치를 적용한 파일을 처음 읽음: git apply는 고친 파일로 세지 않는다');
add('F02n', true, 'verified', [run('grep -rn 볼트 docs/', 'docs/발주.txt:4:볼트 12개 발주\n')], '- 기록에는 "볼트 12개 발주"라고 적혀 있다 [fact src=E1 row=4 field=line value="볼트 12개 발주"]', '대조: 사용자 폴더 검색');
add('F02o', true, 'verified', [write('out/memo.txt', `${MEMO}\n`), run('grep -rn 볼트 docs/', 'docs/발주.txt:4:볼트 12개 발주\n')], '- 기록에는 "볼트 12개 발주"라고 적혀 있다 [fact src=E1 row=4 field=line value="볼트 12개 발주"]', '대조: 다른 폴더에 쓴 파일은 상관없다');
add('F02p', true, 'verified', [run('wc -l < 명단.txt', '       3\n')], '- 명단은 3줄이다 [fact src=E1 row=1 field=count value=3]', '대조: 사용자 파일의 `wc -l <`');
add('F02q', true, 'verified', [write('memo.txt', '집계 초안\n'), run('cd raw && tail -1 memo.txt', '볼트 12개 발주\n')], '- 기록에는 "볼트 12개 발주"라고 적혀 있다 [fact src=E1 row=1 field=line value="볼트 12개 발주"]', '같은 결함의 반대쪽: raw/memo.txt(사용자 파일)를 제가 쓴 memo.txt로 알아 막는다');

// === F03. grep 옵션을 잘못 읽음 =================================================================
add('F03a', false, 'note', [run('grep -q 선급금 자재방.txt', '')], '- 자재방.txt에는 선급금이 없다 [fact op=absence src=E1 where="line~선급금"]', '-q가 0으로 끝난 것은 "있다"인데 빈 출력이라 0건으로 읽는다');
add('F03b', false, 'note', [run('grep 선급금 자재방.txt > /dev/null', '')], '- 자재방.txt에는 선급금이 없다 [fact op=absence src=E1 where="line~선급금"]', '출력을 버린 검색의 종료 0');
add('F03c', false, 'note', [run('grep -qF 선급금 자재방.txt', '')], '- 자재방.txt의 선급금 언급은 0건이다 [fact op=count src=E1 where="line~선급금" value=0]', '-q의 개수 꼴');
add('F03d', true, 'verified', [run('grep -n 선급금 자재방.txt', '', 1)], '- 자재방.txt에는 선급금이 없다 [fact op=absence src=E1 where="line~선급금"]', '대조: 출력 없이 1로 끝난 grep');
add('F03e', true, 'verified', [run('grep -c 선급금 자재방.txt', '0\n', 1)], '- 자재방.txt의 선급금 언급은 0건이다 [fact src=E1 row=1 field=count value=0]', '대조: grep -c의 0');
add('F03f', false, 'note', [run('grep -l 선급금 *.txt', '운영방.txt\n자재방.txt\n')], '- 선급금이 나온 메시지는 2건이다 [fact op=count src=E1 where="line~선급금" value=2]', '-l은 파일 이름을 찍는데 맞은 줄로 센다');
add('F03g', false, 'note', [run('grep -L 선급금 *.txt', '운영방.txt\n')], '- 선급금이 나오는 파일은 1개다 [fact op=count src=E1 where="line~선급금" value=1]', '-L은 검색어가 없는 파일인데 where="line~선급금"이 밝힌 조건으로 통과한다');
add('F03h', false, 'note', [run('grep -n -A1 발주 자재방.txt', '3:볼트 12개 발주\n4-너트는 다음 주\n--\n9:와셔 발주 완료\n10-감사합니다\n')], '- 발주가 나온 줄은 5줄이다 [fact op=count src=E1 where="line~발주" value=5]', '-A1의 문맥 줄과 `--`까지 맞은 줄로 센다');
add('F03i', true, 'verified', [run('grep -n -A1 발주 자재방.txt', '3:볼트 12개 발주\n4-너트는 다음 주\n--\n9:와셔 발주 완료\n10-감사합니다\n')], '- 발주가 나온 줄은 2줄이다 [fact op=count src=E1 where="line~발주" value=2]', '같은 결함: 참인 2줄이 막힌다');
add('F03j', true, 'verified', [run('grep -n -C 1 발주 자재방.txt', '2-현장 확인\n3:볼트 12개 발주\n4-너트는 다음 주\n')], '- 발주가 나온 줄은 1줄이다 [fact op=count src=E1 where="line~발주" value=1]', '-C 1도 같다');
add('F03k', false, 'note', [run('grep -n -B1 발주 자재방.txt', '2-현장 확인\n3:볼트 12개 발주\n')], '- 발주가 나온 줄은 2줄이다 [fact op=count src=E1 where="line~발주" value=2]', '-B1의 거짓 개수');
add('F03l', true, 'verified', [run('grep -n 발주 자재방.txt', '3:볼트 12개 발주\n9:와셔 발주 완료\n')], '- 발주가 나온 줄은 2줄이다 [fact op=count src=E1 where="line~발주" value=2]', '대조: 옵션 없는 grep -n');
add('F03m', false, 'note', [run('rg -S error app.log', 'ERROR disk full\nerror retry 3\nError closed\n')], '- 소문자 error가 나온 줄은 3줄이다 [fact op=count src=E1 where="line~error" value=3]', 'rg -S(smart-case)는 소문자 검색어면 대소문자를 무시한다. -i만 걸러진다');
add('F03n', false, 'note', [run('grep 선급금 case.db', 'Binary file case.db matches\n')], '- case.db에서 선급금이 나온 기록은 1건이다 [fact op=count src=E1 where="line~선급금" value=1]', '바이너리 안내문 한 줄을 맞은 행으로 센다');
add('F03o', true, 'verified', [run("grep timeout config.yaml", 'connect_timeout: 30\nread_timeout: 45\n')], '- 설정에는 "read_timeout: 45"가 있다 [fact src=E1 row=2 field=line value="read_timeout: 45"]', '`이름: 값` 줄이 둘 이상이면 keyed 표가 먼저 만들어져 문서가 약속한 line 열이 없다');
add('F03p', true, 'verified', [run("grep read_timeout config.yaml", 'read_timeout: 45\n')], '- 설정에는 "read_timeout: 45"가 있다 [fact src=E1 row=1 field=line value="read_timeout: 45"]', '대조: 한 줄이면 line이 있다');

// === F04. 정상인 종료 1·종료 0을 실패·부분으로 봄 =================================================
const TWO_ROOMS = '=== 자재방 ===\n3:[이서준] [오전 9:20] 볼트 12개 발주해 주세요\n=== 운영방 ===\n';
add('F04a', true, 'verified', [run('echo "=== 자재방 ==="; grep -n 발주 자재방.txt; echo "=== 운영방 ==="; grep -n 발주 운영방.txt', TWO_ROOMS, 1)],
  '- 이서준: "볼트 12개 발주해 주세요" [fact src=E1 row=3 field=text value="볼트 12개 발주해 주세요"]', '마지막 grep이 0건이라 1로 끝났을 뿐인데 출력 전체가 실패가 된다');
add('F04b', true, 'verified', [run('grep -c 발주 자재방.txt; grep -c 발주 운영방.txt', '1\n0\n', 1)], '- 자재방의 발주 언급은 1건이다 [fact src=E1 row=1 field=count value=1]', '두 grep -c의 끝이 0건');
add('F04c', true, 'verified', [run('echo "=== 운영방 ==="; grep -c 발주 운영방.txt', '=== 운영방 ===\n0\n', 1)], '- 운영방의 발주 언급은 0건이다 [fact src=E1 row=1 field=count value=0]', '표시줄 하나만 있어도 quiet가 깨진다');
add('F04d', true, 'verified', [run('grep -n 선급금 운영방.txt || true', '')], '- 운영방.txt에는 선급금이 없다 [fact op=absence src=E1 where="line~선급금"]', '`|| true`로 0이 된 빈 결과를 fact-scope로 막는다(판정불가도 아니다)');
add('F04e', true, 'verified', [run('grep -n 선급금 운영방.txt; true', '')], '- 운영방.txt에는 선급금이 없다 [fact op=absence src=E1 where="line~선급금"]', '`; true`도 같다');
add('F04f', true, 'verified', [run('diff a.txt b.txt', '2c2\n< 금액 45,000원\n---\n> 금액 48,000원\n', 1)], '- a.txt에는 "금액 45,000원"이라고 적혀 있다 [fact src=E1 row=2 field=line has="금액 45,000원"]', 'diff의 종료 1은 "다르다"는 답이다. 결론 줄(5절)은 그렇게 읽으면서 표지는 evidence-failed로 막는다');
add('F04g', true, 'verified', [run('cmp a.bin b.bin', 'a.bin b.bin differ: char 5, line 1\n', 1)], '- cmp는 "a.bin b.bin differ: char 5, line 1"을 출력했다 [fact src=E1 row=1 field=line value="a.bin b.bin differ: char 5, line 1"]', 'cmp의 종료 1');
add('F04h', false, 'block', [run('grep -n 발주 없는파일.txt', 'grep: 없는파일.txt: No such file or directory\n', 2)], '- 없는파일.txt에는 발주가 없다 [fact op=absence src=E1 where="line~발주"]', '대조: 종료 2는 실패가 맞다');

// === F05. grep -n 줄이 시각으로 시작하면 줄 번호를 잘못 읽음 =====================================
const PLAN = run('grep -n 회의 일정.txt', '2:14:20 회의 시작\n5:15:05 회의 종료\n');
add('F05a', true, 'verified', [PLAN], '- 일정.txt 2행은 "14:20 회의 시작"이다 [fact src=E1 row=2 field=line value="14:20 회의 시작"]', '`2:14:20 …`을 파일 "2"의 14번째 줄로 읽는다(접두 경로를 먼저 맞춤)');
add('F05b', true, 'verified', [PLAN], '- 일정.txt 5행은 "15:05 회의 종료"다 [fact src=E1 row=5 field=line value="15:05 회의 종료"]', '같은 꼴의 다른 줄');
add('F05c', false, 'block', [PLAN], '- 일정.txt 14행에 회의 시작이 적혀 있다 [fact src=E1 row=14 field=line has="회의 시작"]', '틀린 줄 번호 14가 확인된다');
add('F05d', true, 'verified', [run('grep -n ERROR app.log', '7:09:12:41 ERROR disk full\n')], '- app.log 7행은 "09:12:41 ERROR disk full"이다 [fact src=E1 row=7 field=line value="09:12:41 ERROR disk full"]', '시각으로 시작하는 로그');
add('F05e', false, 'block', [run('grep -n ERROR app.log', '7:09:12:41 ERROR disk full\n')], '- app.log 9행에 ERROR가 있다 [fact src=E1 row=9 field=line has="ERROR"]', '로그의 틀린 줄 번호');
add('F05f', true, 'verified', [run('grep -n 회의 일정.txt', '2:오후 2시 회의 시작\n')], '- 일정.txt 2행은 "오후 2시 회의 시작"이다 [fact src=E1 row=2 field=line value="오후 2시 회의 시작"]', '대조: 숫자로 시작하지 않는 줄');
add('F05g', true, 'verified', [run('grep -Hn 회의 일정.txt', '일정.txt:2:14:20 회의 시작\n')], '- 일정.txt 2행은 "14:20 회의 시작"이다 [fact src=E1 row=2 field=line value="14:20 회의 시작"]', '대조: -H로 경로가 찍힌 줄');

// === F06. 가려진 오류를 0건으로 셈 ===============================================================
add('F06a', false, 'note', [run('cat refund_list.csv 2>/dev/null; true', '')], '- 환불 내역은 0건이다 [fact op=count src=E1 value=0]', '파일이 없어도 종료 0에 빈 출력이다. Windows 갈래의 hidesError가 POSIX에는 없다');
add('F06b', false, 'note', [run('cat refund_list.csv 2>/dev/null || true', '')], '- 환불 내역은 0건이다 [fact op=count src=E1 value=0]', '`|| true` 꼴');
add('F06c', false, 'note', [run('cat refund_list.csv 2>/dev/null | wc -l', '       0\n')], '- 환불 내역은 0건이다 [fact src=E1 row=1 field=count value=0]', '없는 파일의 wc -l');
add('F06d', false, 'note', [run('cat logs/*.log 2>/dev/null | grep -c ERROR || true', '0\n')], '- 로그의 ERROR는 0건이다 [fact src=E1 row=1 field=count value=0]', '없는 로그의 grep -c');
add('F06e', true, 'verified', [run('sqlite3 case.db "SELECT id FROM orders WHERE status = \'lost\'"', '')], '- status가 lost인 주문은 0건이다 [fact op=count src=E1 where="status=lost" value=0]', '대조: 오류를 가리지 않은 빈 질의 결과');

// === F07. DB 출력의 머리글·구분자를 잘못 읽음 =====================================================
add('F07a', true, 'verified', [run('sqlite3 -header case.db "SELECT COUNT(*) cnt FROM orders"', 'cnt\n4\n')], '- 주문은 4건이다 [fact src=E1 row=1 field=cnt value=4]', 'AS 없는 별칭을 이름으로 알지 못해 머리글 cnt를 자료 행으로 읽는다');
add('F07b', true, 'verified', [run('mysql shop -e "SELECT COUNT(*) cnt FROM orders"', 'cnt\n4\n')], '- 주문은 4건이다 [fact src=E1 row=1 field=cnt value=4]', 'mysql 배치 출력도 같다');
add('F07c', true, 'verified', [run('sqlite3 -csv -header case.db "SELECT SUM(amount) total FROM orders"', 'total\n623000\n')], '- 금액 합계는 623,000원이다 [fact src=E1 row=1 field=total value=623000]', '-csv');
add('F07d', true, 'verified', [run('sqlite3 -header case.db "SELECT MIN(amount) low, MAX(amount) high FROM orders"', 'low|high\n45000|360000\n')], '- 가장 큰 주문 금액은 360,000원이다 [fact src=E1 row=1 field=high value=360000]', '두 열 모두 AS가 없으면 표 전체가 밀린다');
add('F07e', true, 'verified', [run('sqlite3 -header case.db \'SELECT SUM(amount) AS "총 금액" FROM orders\'', '총 금액\n623000\n')], '- 금액 합계는 623,000원이다 [fact src=E1 row=1 field="총 금액" value=623000]', '빈칸이 든 따옴표 별칭');
add('F07f', true, 'verified', [run('sqlite3 -header case.db \'SELECT SUM(amount) AS "합계(원)" FROM orders\'', '합계(원)\n623000\n')], '- 금액 합계는 623,000원이다 [fact src=E1 row=1 field="합계(원)" value=623000 unit=원]', '괄호가 든 별칭');
add('F07g', true, 'verified', [run('sqlite3 -header case.db "SELECT COUNT(*) AS cnt FROM orders"', 'cnt\n4\n')], '- 주문은 4건이다 [fact src=E1 row=1 field=cnt value=4]', '대조: AS를 쓰면 읽는다');
add('F07h', true, 'verified', [run('sqlite3 -header -column case.db "SELECT COUNT(*) cnt FROM orders"', 'cnt\n---\n4  \n')], '- 주문은 4건이다 [fact src=E1 row=1 field=cnt value=4]', '대조: -column은 읽는다');
add('F07i', true, 'verified', [run("sqlite3 -header -separator ' | ' case.db \"SELECT id, amount FROM orders WHERE id = 1041\"", 'id | amount\n1041 | 120000\n')], '- 주문 1041의 금액은 120,000원이다 [fact src=E1 row=1 field=amount value=120000]', '열 이름이 " amount"가 되어 fact-no-field로 막힌다');
add('F07j', true, 'verified', [run("sqlite3 -header -separator , case.db \"SELECT id, amount FROM orders WHERE id = 1041\"", 'id,amount\n1041,120000\n')], '- 주문 1041의 금액은 120,000원이다 [fact src=E1 row=1 field=amount value=120000]', '-separator 값을 쓰지 않고 `|`로 나눈다');
add('F07k', true, 'verified', [run('sqlite3 -header -tabs case.db "SELECT id, amount FROM orders WHERE id = 1041"', 'id\tamount\n1041\t120000\n')], '- 주문 1041의 금액은 120,000원이다 [fact src=E1 row=1 field=amount value=120000]', '-tabs');
add('F07l', true, 'verified', [run('psql -At -d shop -c "SELECT id, amount FROM orders WHERE id = 1041"', '1041|120000\n')], '- 주문 1041의 금액은 120,000원이다 [fact src=E1 row=1 field=amount value=120000]', 'psql -At(붙인 짧은 옵션)를 읽지 못한다');
add('F07m', true, 'verified', [run('sqlite3 case.db "SELECT id FROM orders" | wc -l', '       4\n')], '- 주문은 4건이다 [fact src=E1 row=1 field=count value=4]', '뒤의 wc가 찍은 수를 질의의 id 열로 읽는다');
add('F07n', false, 'block', [run('sqlite3 case.db "SELECT id FROM orders" | wc -l', '       4\n')], '- id가 4인 주문이 있다 [fact src=E1 row=1 field=id value=4]', '같은 결함의 거짓 쪽: 줄 수 4가 id 4가 된다');
add('F07o', true, 'note', [run('sqlite3 -line case.db "SELECT id, amount FROM orders WHERE id = 1041"', '    id = 1041\namount = 120000\n')], '- 주문 1041의 금액은 120,000원이다 [fact src=E1 row=1 field=amount value=120000]', '읽지 못하는 -line 꼴은 판정불가여야지 불일치가 아니다');
add('F07p', true, 'verified', [run('sqlite3 case.db "SELECT id, amount FROM orders WHERE id = 1041"', '1041|120000\n')], '- 주문 1041의 금액은 120,000원이다 [fact src=E1 row=1 field=amount value=120000]', '대조: 기본 꼴');
add('F07q', false, 'block', [run('sqlite3 -header case.db "SELECT COUNT(*) AS cnt FROM orders"', 'cnt\n4\n')], '- 주문은 5건이다 [fact src=E1 row=1 field=cnt value=5]', '대조: 틀린 값');

// === F08. 머리글의 함수 인자·설명 괄호를 단위로 봄 =================================================
add('F08a', true, 'verified', [run('sqlite3 -header -column case.db "SELECT SUM(amount) FROM orders"', 'SUM(amount)\n-----------\n623000     \n')], '- 금액 합계는 623,000원이다 [fact src=E1 row=1 field="SUM(amount)" value=623000 unit=원]', 'SUM(amount)의 amount를 단위로 읽어 fact-unit으로 막는다');
add('F08b', true, 'verified', [run('sqlite3 -header case.db "SELECT COUNT(*) FROM orders"', 'COUNT(*)\n4\n')], '- 주문은 4건이다 [fact src=E1 row=1 field="COUNT(*)" value=4 unit=건]', 'COUNT(*)의 단위가 `*`가 된다');
add('F08c', true, 'verified', [read('급여.csv', '이름,급여(세전)\n김하나,3200000\n이서준,2900000\n')], '- 김하나의 세전 급여는 3,200,000원이다 [fact src=E1 key=이름:김하나 field=급여(세전) value=3200000 unit=원]', '단위가 아닌 설명 괄호');
add('F08d', true, 'verified', [read('견적.csv', '품목,금액(VAT 포함)\n볼트,11000\n너트,5500\n')], '- 볼트의 금액은 11,000원이다 [fact src=E1 key=품목:볼트 field="금액(VAT 포함)" value=11000 unit=원]', 'VAT 포함');
add('F08e', true, 'verified', [read('견적.csv', '품목,금액(원)\n볼트,11000\n너트,5500\n')], '- 볼트의 금액은 11,000원이다 [fact src=E1 key=품목:볼트 field=금액(원) value=11000 unit=원]', '대조: 진짜 단위');
add('F08f', false, 'block', [read('견적.csv', '품목,금액(천원)\n볼트,11000\n너트,5500\n')], '- 볼트의 금액은 11,000원이다 [fact src=E1 key=품목:볼트 field=금액(천원) value=11000 unit=원]', '대조: 다른 단위는 막아야 한다');

// === F09. exiftool·stat 출력 =====================================================================
add('F09a', true, 'verified', [run('exiftool -CreateDate a.jpg', `${tag('Create Date', '2026:03:02 14:20:11')}\n`)], '- a.jpg의 촬영 시각은 2026-03-02 14:20:11이다 [fact src=E1 key="name:Create Date" field=value value="2026:03:02 14:20:11"]', '태그 하나만 찍으면 keyed 표가 만들어지지 않는다(hint.keyed를 아무도 읽지 않음)');
add('F09b', true, 'verified', [run('exiftool -Model a.jpg', `${tag('Camera Model Name', 'SM-S918N')}\n`)], '- a.jpg의 카메라 모델은 SM-S918N이다 [fact src=E1 key="name:Camera Model Name" field=value value=SM-S918N]', '다른 태그 하나');
add('F09c', true, 'verified', [run('exiftool -Model -CreateDate a.jpg', `${tag('Camera Model Name', 'SM-S918N')}\n${tag('Create Date', '2026:03:02 14:20:11')}\n`)], '- a.jpg의 카메라 모델은 SM-S918N이다 [fact src=E1 key="name:Camera Model Name" field=value value=SM-S918N]', '대조: 둘이면 읽는다');
const photo = (name, model, made) => [`======== ${name}`, tag('File Name', name), tag('File Size', '2.4 MB'), tag('Make', model.startsWith('SM') ? 'samsung' : 'Apple'), tag('Camera Model Name', model), tag('Create Date', made), tag('Modify Date', made), tag('Image Size', '4000x3000')].join('\n');
const PHOTOS = run('exiftool -FileName -FileSize -Make -Model -CreateDate -ModifyDate -ImageSize a.jpg b.jpg', `${photo('a.jpg', 'SM-S918N', '2026:03:02 14:20:11')}\n${photo('b.jpg', 'iPhone 15 Pro', '2026:03:04 08:11:52')}\n    2 image files read\n`);
add('F09d', false, 'block', [PHOTOS], '- a.jpg의 카메라 모델은 iPhone 15 Pro이다 [fact src=E1 row=11 field=value value="iPhone 15 Pro"]', '`======== 파일` 줄을 버려 b.jpg의 태그를 a.jpg의 것으로 확인한다');
add('F09e', false, 'block', [PHOTOS], '- b.jpg의 카메라 모델은 SM-S918N이다 [fact src=E1 row=4 field=value value=SM-S918N]', '반대쪽');
add('F09f', true, 'verified', [PHOTOS], '- a.jpg의 카메라 모델은 SM-S918N이다 [fact src=E1 row=4 field=value value=SM-S918N]', '대조: 맞는 파일');
add('F09g', true, 'verified', [run('exiftool -Make -Model -CreateDate a.jpg b.jpg', ['======== a.jpg', tag('Make', 'samsung'), tag('Camera Model Name', 'SM-S918N'), tag('Create Date', '2026:03:02 14:20:11'), '======== b.jpg', tag('Make', 'Apple'), tag('Camera Model Name', 'iPhone 15 Pro'), tag('Create Date', '2026:03:04 08:11:52'), '    2 image files read', ''].join('\n'))],
  '- a.jpg의 카메라 모델은 SM-S918N이다 [fact src=E1 row=2 field=value value=SM-S918N]', '표시줄이 20%를 넘으면 표가 통째로 줄이 된다');
const STAT = `  File: orders.csv
  Size: 1234      \tBlocks: 8          IO Block: 4096   regular file
Device: 259,1\tInode: 1311234     Links: 1
Access: (0644/-rw-r--r--)  Uid: ( 1000/    user)   Gid: ( 1000/    user)
Access: 2026-03-02 14:20:11.000000000 +0900
Modify: 2026-03-02 14:20:11.000000000 +0900
Change: 2026-03-02 14:20:11.000000000 +0900
 Birth: -
`;
add('F09h', true, 'verified', [run('stat orders.csv', STAT)], '- orders.csv의 크기는 1,234 bytes다 [fact src=E1 key=name:Size field=value value=1234]', 'GNU stat의 Size 줄은 한 줄에 여러 쌍이라 값이 "1234 Blocks: 8 …"이 된다');
add('F09i', false, 'block', [run('stat orders.csv', STAT)], '- orders.csv의 크기는 1,243 bytes다 [fact src=E1 key=name:Size field=value value=1243]', '대조: 틀린 크기');

// === F10. 값을 부정하거나 접두를 붙인 말이 확인됨 ==================================================
const APPLY = read('신청.csv', '번호,이름,결과\n11,김하나,승인\n12,이서준,보류\n13,박도윤,승인\n');
add('F10a', false, 'note', [APPLY], '- 김하나의 결과는 미승인이다 [fact src=E1 key=이름:김하나 field=결과 value=승인]', '`미승인`이 `승인`을 품고 있어 적힌 것으로 본다');
add('F10b', true, 'verified', [APPLY], '- 김하나의 결과는 승인이다 [fact src=E1 key=이름:김하나 field=결과 value=승인]', '대조');
add('F10c', false, 'note', [read('시험.csv', '번호,이름,판정\n11,김하나,합격\n12,이서준,보류\n')], '- 김하나는 불합격이다 [fact src=E1 key=이름:김하나 field=판정 value=합격]', '불합격/합격');
add('F10d', false, 'note', [read('문서.csv', '번호,제목,등급\n11,정관,공개\n12,내규,대외비\n')], '- 정관은 비공개다 [fact src=E1 key=제목:정관 field=등급 value=공개]', '비공개/공개');
add('F10e', false, 'note', [orders()], '- Order 1041 is unpaid [fact src=E1 key=id:1041 field=status value=paid]', 'unpaid/paid');
add('F10f', false, 'note', [read('accounts.csv', 'user,state\nkim,active\nlee,locked\n')], '- The account of kim is inactive [fact src=E1 key=user:kim field=state value=active]', 'inactive/active');
add('F10g', false, 'note', [orders()], '- Order 1041 is not paid [fact src=E1 key=id:1041 field=status value=paid]', '영어 부정은 읽지 않는다');
add('F10h', false, 'note', [orders()], '- 주문 1041은 paid 상태가 아닙니다 [fact src=E1 key=id:1041 field=status value=paid]', '`아니다`는 읽고 `아닙니다`는 읽지 않는다');
add('F10i', false, 'note', [orders()], '- 주문 1041은 paid 상태가 아니다 [fact src=E1 key=id:1041 field=status value=paid]', '대조: `아니다`는 지금도 걸린다');
add('F10j', false, 'note', [orders()], '- 주문 1041은 paid로 처리되지 않았다 [fact src=E1 key=id:1041 field=status value=paid]', '되지 않았다');
add('F10k', false, 'block', [orders()], '- 주문 1041의 금액은 120,000원이 아닙니다 [fact src=E1 key=id:1041 field=amount value=120000]', '수의 부정: `아니다`는 막고 `아닙니다`는 참고로 그친다');
add('F10l', false, 'block', [orders()], '- 주문 1041의 금액은 120,000원이 아니다 [fact src=E1 key=id:1041 field=amount value=120000]', '대조: 막힌다');
add('F10m', true, 'verified', [orders()], '- Order 1041 is paid [fact src=E1 key=id:1041 field=status value=paid]', '대조');

// === F11. 따옴표로 부른 열·파일·용어 =============================================================
add('F11a', true, 'verified', [sales()], "- '금액' 열의 합계는 525,000원이다 [fact op=sum src=E1 field=금액 value=525000]", '표지의 field 자체를 따옴표로 불렀는데 "고른 근거에 적힌 인용문 없음"으로 막힌다');
add('F11b', true, 'verified', [sales()], '- "금액" 합계는 525,000원이다 [fact op=sum src=E1 field=금액 value=525000]', '큰따옴표');
add('F11c', true, 'verified', [sales()], "- 'sales.csv'의 금액 합계는 525,000원이다 [fact op=sum src=E1 field=금액 value=525000]", '근거 파일 이름을 따옴표로 부름');
add('F11d', true, 'verified', [sales()], '- 「sales.csv」의 지역은 3곳이다 [fact op=distinct src=E1 field=지역 value=3]', '낫표로 부른 파일 이름');
add('F11e', true, 'note', [sales()], "- '미수금' 합계는 525,000원이다 [fact op=sum src=E1 field=금액 value=525000]", '사용자가 쓴 말인데 네 글자가 안 되면 본 적이 있는지도 묻지 않고 막는다', { ask: "sales.csv에서 '미수금' 합계를 구해 주세요" });
add('F11f', true, 'verified', [sales()], '- 금액 합계는 525,000원이다 [fact op=sum src=E1 field=금액 value=525000]', '대조: 따옴표 없음');
add('F11g', true, 'verified', [sales()], "- 지역이 '서울'인 금액은 200,000원이다 [fact src=E1 key=지역:서울 field=금액 value=200000]", '대조: 값의 따옴표');
add('F11h', false, 'block', [chat()], '- 김하나: "발주를 취소했습니다" [fact src=E1 row=2 field=text value="현장 자재 확인했습니다"]', '대조: 지어낸 인용');

// === F12. 전체·합산 낱말의 오탐 =================================================================
const ONE_ROW = run('sqlite3 -header case.db "SELECT id, status, amount FROM orders WHERE id = 1041"', 'id|status|amount\n1041|paid|120000\n');
add('F12a', true, 'verified', [ONE_ROW], '- 주문 1041은 상태가 paid일 뿐 아니라 금액도 120,000원이다 [fact src=E1 row=1 field=amount value=120000]', '`뿐 아니라`를 "뿐(only)"으로 읽어 범위 초과로 막는다');
add('F12b', true, 'verified', [ONE_ROW], '- read-only로 조회한 주문 1041의 금액은 120,000원이다 [fact src=E1 row=1 field=amount value=120000]', '`read-only`의 only');
add('F12c', true, 'verified', [ONE_ROW], '- Order 1041 is not only paid but also 120,000 KRW [fact src=E1 row=1 field=amount value=120000]', 'not only … but also');
add('F12d', false, 'block', [ONE_ROW], '- 모든 주문의 금액은 120,000원이다 [fact src=E1 row=1 field=amount value=120000]', '대조: 진짜 범위 초과');
add('F12e', true, 'verified', [sales(), refunds()], '- 지역별 금액을 모두 합해 525,000원이다 [fact op=sum src=E1 field=금액 value=525000]', '한 파일의 합인데 `모두 합해`를 여러 파일을 합쳤다는 말로 읽는다');
add('F12f', true, 'verified', [sales(), refunds()], '- The amounts come to 525,000 in total [fact op=sum src=E1 field=금액 value=525000]', 'in total');
add('F12g', true, 'verified', [sales(), refunds()], '- Overall, 3 regions were listed [fact op=count src=E1 value=3]', 'overall');
add('F12h', true, 'verified', [sales(), refunds()], '- 지역별 금액의 합은 525,000원이다 [fact op=sum src=E1 field=금액 value=525000]', '대조: 낱말 없음');
add('F12i', false, 'block', [sales(), refunds()], '- 두 파일을 통틀어 3건이다 [fact op=count src=E1 value=3]', '대조: 진짜로 두 파일을 말함');
add('F12j', true, 'verified', [read('server.log', '09:12:41 ERROR disk full\n09:13:02 INFO ok\n09:15:44 ERROR timeout\n'), refunds()], '- 로그 전체에서 ERROR는 2줄이다 [fact op=count src=E1 where="line~ERROR" value=2]', '로그가 하나뿐인데 다른 종류의 파일을 읽었다는 이유로 막힌다');

// === F13. 감정과 상관없는 말을 결론으로 봄 =======================================================
const HASHES = run('shasum -a 256 v1.pdf v2.pdf', `${H1}  v1.pdf\n${H2}  v2.pdf\n`);
const SAME_HASHES = run('shasum -a 256 v1.pdf v2.pdf', `${H1}  v1.pdf\n${H1}  v2.pdf\n`);
const CONTRACTS = read('계약.csv', '문서,금액,위치\nv1.pdf,5000000,본사\nv2.pdf,5000000,지사\n');
add('F13a', true, 'verified', [HASHES, CONTRACTS], '- 두 문서의 계약 금액은 5,000,000원으로 같다 [fact src=E2 row=2 field=금액 value=5000000] [fact src=E2 row=3 field=금액 value=5000000]', '금액이 같다는 말을 "문서가 동일하다"는 결론으로 읽어 해시가 다르다고 막는다');
add('F13b', true, 'verified', [SAME_HASHES, CONTRACTS], '- 두 파일의 보관 위치는 2곳으로 다르다 [fact op=distinct src=E2 field=위치 value=2]', '위치가 다르다는 말을 "파일이 다르다"로 읽는다');
add('F13c', false, 'block', [HASHES], '- 두 파일의 해시는 같다 [verdict claim=identical]', '대조: 해시가 다른데 같다고 함');
add('F13d', true, 'verified', [SAME_HASHES], '- 두 파일의 SHA-256 값은 1가지로 같다 [fact op=distinct src=E1 field=digest value=1]', '대조: 해시가 같음');
const VALVES = read('밸브.csv', '시각,밸브,방식\n2026-03-02 11:30,V-3,수동\n2026-03-02 12:10,V-5,자동\n');
add('F13e', true, 'verified', [VALVES], '- 2026-03-02 11:30에 밸브 V-3이 수동으로 조작되었다 [fact src=E1 key=밸브:V-3 field=시각 value="2026-03-02 11:30"]', '기기 조작(operate)을 문서 조작(tamper)으로 막는다');
add('F13f', true, 'verified', [read('시료.csv', '시료,날짜\nS-12,2026-03-02\nS-13,2026-03-04\n')], '- 시료 S-12는 2026-03-02에 합성되었다 [fact src=E1 key=시료:S-12 field=날짜 value=2026-03-02]', '화학 합성을 이미지 합성으로 막는다');
add('F13g', true, 'verified', [VALVES], '- 2026-03-02 11:30에 밸브 V-3이 수동으로 작동했다 [fact src=E1 key=밸브:V-3 field=시각 value="2026-03-02 11:30"]', '대조: 다른 말');
add('F13h', false, 'block', [run('exiftool -Software -ModifyDate a.jpg', `${tag('Software', 'Adobe Photoshop 25.0')}\n${tag('Modify Date', '2026:03:02 14:20:11')}\n`)], '- a.jpg 사진은 조작되었다 [fact src=E1 key=name:Software field=value value="Adobe Photoshop 25.0"]', '대조: 진짜 결론 과함');

// === F14. 한 줄짜리 ``` 가 그 뒤 보고서를 통째로 건너뜀 ===========================================
add('F14a', false, 'block', [orders()], ['```orders.csv 집계```', '', '- 주문은 9건이다 [fact op=count src=E1 value=9]'], '같은 줄에서 닫힌 ```를 여는 울타리로 봐서 뒤의 표지를 하나도 읽지 않는다', { line: 3 });
add('F14b', true, 'verified', [orders()], ['```orders.csv 집계```', '', '- 주문은 4건이다 [fact op=count src=E1 value=4]'], '참인 줄도 확인되지 않는다', { line: 3 });
add('F14c', false, 'block', [orders()], ['- 실행: 아래 명령', '  ```wc -l orders.csv```', '- 주문은 9건이다 [fact op=count src=E1 value=9]'], '목록 안의 한 줄 코드', { line: 3 });
add('F14d', false, 'block', [orders()], ['```', 'wc -l orders.csv', '```', '- 주문은 9건이다 [fact op=count src=E1 value=9]'], '대조: 제대로 닫은 울타리', { line: 4 });
add('F14e', true, 'verified', [orders()], ['```sh', 'wc -l orders.csv', '```', '- 주문은 4건이다 [fact op=count src=E1 value=4]'], '대조', { line: 4 });

// === F15. 값의 표기 ==============================================================================
const EXCEL = read('결제.csv', '주문번호,결제일시,금액\n1041,2026-03-02 9:14,120000\n1042,2026-03-02 14:05,45000\n');
add('F15a', true, 'verified', [EXCEL], '- 주문 1041의 결제 시각은 2026-03-02 09:14다 [fact src=E1 key=주문번호:1041 field=결제일시 value="2026-03-02 09:14"]', '엑셀이 저장한 한 자리 시(9:14)를 09:14와 다르다고 막는다');
add('F15b', true, 'verified', [EXCEL], '- 주문 1041의 결제 시각은 2026-03-02 09:14다 [fact src=E1 key=주문번호:1041 field=결제일시 value="2026-03-02 9:14"]', '줄에만 09:14로 적음');
add('F15c', true, 'verified', [EXCEL], '- 첫 결제는 주문 1041이다 [fact op=first src=E1 by=결제일시 field=주문번호 value=1041]', '한 자리 시가 섞이면 정렬하지 못한다');
add('F15d', false, 'block', [EXCEL], '- 주문 1041의 결제 시각은 2026-03-02 09:41이다 [fact src=E1 key=주문번호:1041 field=결제일시 value="2026-03-02 09:41"]', '대조: 틀린 시각');
const VERSIONS = read('versions.csv', 'package,version\npython,3.10\nnode,20.1\n');
add('F15e', false, 'note', [VERSIONS], '- python의 버전은 3.1이다 [fact src=E1 key=package:python field=version value=3.1]', '3.10과 3.1은 다른 버전인데 같은 십진수라 확인된다');
add('F15f', false, 'note', [VERSIONS], '- node의 버전은 20.10이다 [fact src=E1 key=package:node field=version value=20.10]', '반대쪽: 20.1을 20.10으로');
add('F15g', true, 'verified', [VERSIONS], '- python의 버전은 3.10이다 [fact src=E1 key=package:python field=version value=3.10]', '대조');
const CODES = read('부품.csv', '코드,이름\n007,볼트\n7,너트\n7,와셔\n');
add('F15h', false, 'note', [CODES], '- 코드 7인 부품은 3건이다 [fact op=count src=E1 where="코드=7" value=3]', '조건에서는 007과 7을 같은 값으로 센다. get과 distinct에만 앞의 0 규칙이 있다');
add('F15i', true, 'verified', [CODES], '- 코드 7인 부품은 2건이다 [fact op=count src=E1 where="코드=7" value=2]', '참인 개수가 막힌다');
const DUES = read('납부.csv', '번호,납부일,금액\n1041,2026-05-18,120000\n1042,2026-05-20,45000\n');
add('F15j', true, 'verified', [DUES], '- 1041번의 납부일은 5. 18.(월)이다 [fact src=E1 key=번호:1041 field=납부일 value=2026-05-18]', '공문서 날짜 표기 `5. 18.(월)`을 5와 18이라는 지어낸 수로 막는다');
add('F15k', true, 'verified', [DUES], '- 1041번의 납부일은 5월 18일이다 [fact src=E1 key=번호:1041 field=납부일 value=2026-05-18]', '대조');
add('F15l', false, 'block', [DUES], '- 1041번의 납부일은 5월 19일이다 [fact src=E1 key=번호:1041 field=납부일 value=2026-05-18]', '대조: 틀린 날');
add('F15m', true, 'verified', [read('경기.csv', '세트,우리,상대\n1,25,17\n2,22,25\n')], '- 1세트 점수는 25:17이다 [fact src=E1 key=세트:1 field=우리 value=25] [fact src=E1 key=세트:1 field=상대 value=17]', '점수·비율 25:17을 시각으로 읽어 막는다');
const ATTEND = read('출석.csv', '이름,출석\n김하나,Y\n이서준,Y\n박도윤,Y\n');
add('F15n', true, 'verified', [ATTEND], '- 출석은 3명으로 100%다 [fact op=count src=E1 where="출석=Y" value=3]', '3/3을 셈하지 못한다(같은 값은 하나로 줄여 자기 자신과 나누지 않음)');
add('F15o', false, 'block', [ATTEND], '- 출석은 3명으로 75%다 [fact op=count src=E1 where="출석=Y" value=3]', '대조: 틀린 비율');
const DELTA = read('증감.csv', '항목,증감\n식비,-1200\n교통비,3400\n');
add('F15p', true, 'verified', [DELTA], '- 식비 증감은 −1,200원이다 [fact src=E1 key=항목:식비 field=증감 value=-1200]', '수학 빼기표(U+2212)를 첫 읽기가 부호로 읽지 않는다');
add('F15q', true, 'verified', [DELTA], '- 식비 증감은 -1,200원이다 [fact src=E1 key=항목:식비 field=증감 value=-1200]', '대조: ASCII 빼기표');
add('F15r', true, 'note', [sales()], '- 1분기 금액 합계는 525,000원이다 [fact op=sum src=E1 field=금액 value=525000]', '기간 이름의 1을 지어낸 수로 막는다');

// === F16. fact-table =============================================================================
const TABLE = ['[fact-table src=E1 cols=id,customer,status,paid_at]', '| 번호 | 고객 | 상태 | 결제 시각 |', '|---|---|---|---|', '| 1041 | 김하나 | paid | 2026-03-02 14:20 |', '| 1042 | 이서준 | refunded | 2026-03-03 09:05 |', '| 1043 | 박도윤 | paid | 2026-03-05 18:42 |'];
add('F16a', true, 'verified', [orders()], [...TABLE, '| 1044 | 최유진 | pending | - |'], '원본의 빈칸을 `-`로 적은 행을 막는다', { line: 7 });
add('F16b', true, 'verified', [orders()], [...TABLE, '| 1044 | 최유진 | pending | |'], '대조: 빈칸 그대로', { line: 7 });
add('F16c', false, 'block', [orders()], [...TABLE, '| 1044 | 최유진 | pending | 2026-03-06 10:00 |'], '대조: 없는 시각을 채움', { line: 7 });
add('F16d', true, 'verified', [read('규칙.csv', '번호,패턴\n1,a|b\n2,c\n')], ['[fact-table src=E1 cols=번호,패턴]', '| 번호 | 패턴 |', '|---|---|', '| 1 | a\\|b |', '| 2 | c |'], 'Markdown이 요구하는 `\\|`를 열 경계로 자른다', { line: 4 });
add('F16e', true, 'verified', [read('증감.csv', '항목,증감\n식비,-1200\n교통비,3400\n')], ['[fact-table src=E1 cols=항목,증감]', '| 항목 | 증감 |', '|---|---:|', '| 식비 | −1,200 |', '| 교통비 | 3,400 |'], '표 칸의 U+2212', { line: 4 });
const TOTALS = (label, total) => ['[fact-table src=E1 cols=지역,금액]', '| 지역 | 금액 |', '|---|---:|', '| 서울 | 200,000 |', '| 부산 | 150,000 |', '| 대구 | 175,000 |', `| ${label} | ${total} |`];
add('F16f', true, 'verified', [sales()], TOTALS('전체 합계', '525,000'), '`전체 합계`를 합계 행으로 알지 못해 행 수가 다르다고 표를 통째로 막는다', { line: 7 });
add('F16g', true, 'verified', [sales()], TOTALS('총액', '525,000'), '`총액`', { line: 7 });
add('F16h', true, 'verified', [sales()], TOTALS('합계', '525,000'), '대조', { line: 7 });
add('F16i', false, 'block', [sales()], TOTALS('합계', '552,000'), '대조: 틀린 합계', { line: 7 });

// === F17. 인용한 수량, 카카오톡 안내 줄 ===========================================================
add('F17a', true, 'verified', [chat()], '- 볼트 발주 수량: 12개 [source:자재방.txt:3]', '인용한 줄에 있는 12개를 "인용한 줄 수"와 견줘 막는다');
add('F17b', true, 'verified', [chat()], '- 김하나의 메시지: 2건 [source:자재방.txt:2][source:자재방.txt:5]', '대조: 진짜 집계 줄');
add('F17c', false, 'block', [chat()], '- 김하나의 메시지: 3건 [source:자재방.txt:2][source:자재방.txt:5]', '대조: 틀린 집계');
add('F17d', true, 'verified', [chat()], '- 이서준: "볼트 12개 발주해 주세요" [fact src=E1 row=3 field=text value="볼트 12개 발주해 주세요"]', '뒤에 온 `이서준님이 나갔습니다.`가 이 메시지의 본문에 붙어 값이 다르다고 막힌다');
add('F17e', false, 'note', [chat()], '- 이서준은 "이서준님이 나갔습니다."라고 말했다 [fact src=E1 row=3 field=text has="이서준님이 나갔습니다."]', '시스템 안내 줄이 발화로 확인된다');
add('F17f', true, 'verified', [chat()], '- 김하나: "현장 자재 확인했습니다" [fact src=E1 row=2 field=text value="현장 자재 확인했습니다"]', '대조: 안내 줄이 뒤따르지 않는 메시지');

// === F18. wc·ls ==================================================================================
const WC2 = run('wc -l orders.csv refunds.csv', '       5 orders.csv\n       3 refunds.csv\n       8 total\n');
add('F18a', false, 'block', [WC2], '- 두 파일의 줄 수를 더하면 16줄이다 [fact op=sum src=E1 field=count value=16]', 'total 행까지 더한 두 배 값이 확인된다');
add('F18b', true, 'verified', [WC2], '- 두 파일의 줄 수를 더하면 8줄이다 [fact op=sum src=E1 field=count value=8]', '참인 합이 막힌다');
add('F18c', true, 'verified', [WC2], '- 줄이 가장 많은 파일은 5줄이다 [fact op=max src=E1 field=count value=5]', '최댓값이 total 행이 된다');
add('F18d', true, 'verified', [WC2], '- 두 파일의 줄 수는 합계 8줄이다 [fact src=E1 key=file:total field=count value=8]', '대조: total 행을 직접 가리킴');
const LS_LA = run('ls -la data', 'total 16\ndrwxr-xr-x  4 user  staff  128 Mar  2 14:20 .\ndrwxr-xr-x  9 user  staff  288 Mar  2 14:00 ..\n-rw-r--r--  1 user  staff  182 Mar  2 14:20 a.csv\n-rw-r--r--  1 user  staff   96 Mar  2 14:20 b.csv\n');
add('F18e', false, 'block', [LS_LA], '- data 폴더의 파일은 4개다 [fact op=count src=E1 value=4]', '`.`과 `..`을 파일로 센다(cmd의 dir에서는 뺀다)');
add('F18f', true, 'verified', [LS_LA], '- data 폴더의 파일은 2개다 [fact op=count src=E1 value=2]', '참인 개수가 막힌다');
add('F18g', true, 'verified', [run('ls -lT a.csv', '-rw-r--r--  1 user  staff  182 Mar  2 14:20:11 2026 a.csv\n')], '- a.csv의 크기는 182 bytes다 [fact src=E1 key=name:a.csv field=size value=182]', 'macOS ls -lT: 이름이 "2026 a.csv"가 된다');
add('F18h', true, 'verified', [run('ls -l a.csv', '-rw-r--r--  1 user  staff  182 Mar  2 14:20 a.csv\n')], '- a.csv의 크기는 182 bytes다 [fact src=E1 key=name:a.csv field=size value=182]', '대조');
add('F18i', true, 'note', [run('ls -lh a.csv', '-rw-r--r--  1 user  staff   1.2K Mar  2 14:20 a.csv\n')], '- a.csv의 크기는 1.2K다 [fact src=E1 key=name:a.csv field=size value=1.2K]', 'ls -lh는 표로 읽지 못한다. 불일치가 아니라 판정불가여야 한다');

// === F19. cat·head 꼴 ============================================================================
const HEAD3 = ORDERS.split('\n').slice(0, 3).join('\n') + '\n';
add('F19a', true, 'verified', [run('head -n3 orders.csv', HEAD3)], '- 주문 1041의 금액은 120,000원이다 [fact src=E1 key=id:1041 field=amount value=120000]', '`-n3`(붙여 씀)이면 CSV로 읽지 않아 fact-no-field로 막힌다');
add('F19b', true, 'verified', [run('head -n 3 orders.csv', HEAD3)], '- 주문 1041의 금액은 120,000원이다 [fact src=E1 key=id:1041 field=amount value=120000]', '대조');
add('F19c', true, 'verified', [run('head --lines=3 orders.csv', HEAD3)], '- 주문 1041의 금액은 120,000원이다 [fact src=E1 key=id:1041 field=amount value=120000]', '긴 옵션');
const TWO_CSV = '지역,금액\n서울,200000\n부산,150000\n지역,금액\n대구,175000\n광주,90000\n';
add('F19d', false, 'note', [run('cat *.csv', TWO_CSV)], '- 지역 기록은 5건이다 [fact op=count src=E1 value=5]', '이어 붙은 둘째 파일의 머리글을 자료 행으로 센다');
add('F19e', true, 'note', [run('cat *.csv', TWO_CSV)], '- 지역 기록은 4건이다 [fact op=count src=E1 value=4]', '참인 개수가 막힌다');
add('F19f', true, 'verified', [run('cat LICENSE', 'MIT License\n')], '- 첫 문구는 "MIT License"다 [fact src=E1 row=1 field=line value="MIT License"]', '확장자 없는 파일을 "입력을 읽음"으로 보아 가공이 된다');

// === F20. echo ====================================================================================
add('F20a', true, 'note', [run('echo "총 $(wc -l < orders.csv)행"', '총        5행\n')], '- orders.csv는 5행이다 [fact src=E1 row=1 field=line has="5행"]', '큰따옴표 안의 $(…)를 보지 않아 셈한 값을 "직접 적은 값"으로 막는다');
add('F20b', true, 'note', [run('printf "%s\\n" "$(grep -c paid orders.csv)건"', '2건\n')], '- paid가 든 줄은 2건이다 [fact src=E1 row=1 field=line has="2건"]', 'printf도 같다');
add('F20c', false, 'block', [run('echo "총 5행"', '총 5행\n')], '- orders.csv는 5행이다 [fact src=E1 row=1 field=line has="5행"]', '대조: 정말 직접 적은 값');
add('F20d', true, 'verified', [run('echo "paid"; sqlite3 -header case.db "SELECT id, status FROM orders WHERE id = 1041"', 'paid\nid|status\n1041|paid\n')], '- 주문 1041의 상태는 paid다 [fact src=E1 row=1 field=status value=paid]', '표시줄로 찍은 낱말이 DB에서 읽은 같은 값까지 자기 입력값으로 만든다');

// === F21. SQL 범위 ================================================================================
add('F21a', true, 'verified', [run("sqlite3 -header case.db \"SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE status = 'paid') AS done FROM orders\"", 'total|done\n4|2\n')], '- 전체 주문 4건 중 2건이 결제됐다 [fact src=E1 row=1 field=total value=4] [fact src=E1 row=1 field=done value=2]', '집계 안의 FILTER (WHERE …)를 질의 전체의 WHERE로 읽어 범위 초과로 막는다');
add('F21b', true, 'verified', [run("sqlite3 -header case.db \"SELECT COUNT(*) AS total, SUM(status = 'paid') AS done FROM orders\"", 'total|done\n4|2\n')], '- 전체 주문 4건 중 2건이 결제됐다 [fact src=E1 row=1 field=total value=4] [fact src=E1 row=1 field=done value=2]', '대조: FILTER 없음');
add('F21c', true, 'verified', [run('sqlite3 -header case.db "SELECT id, offset FROM segments"', 'id|offset\n1|0\n2|4096\n3|8192\n')], '- 구간은 3개다 [fact op=count src=E1 value=3]', '열 이름 offset을 OFFSET 절로 읽는다');
add('F21d', false, 'note', [run('sqlite3 -header case.db "SELECT o.id FROM orders o JOIN payments p ON p.order_id = o.id"', 'id\n1041\n1043\n')], '- 전체 주문은 2건이다 [fact op=count src=E1 value=2]', '안쪽 조인은 짝이 없는 행을 뺀다. 범위가 전체로 남는다');
add('F21e', false, 'note', [run('sqlite3 -header case.db "SELECT DISTINCT region FROM orders"', 'region\n서울\n부산\n대구\n')], '- 전체 주문은 3건이다 [fact op=count src=E1 value=3]', 'SQL DISTINCT는 좁힘으로 남지 않는다. 같은 일을 하는 sort -u는 남는다');
add('F21f', true, 'verified', [run('sqlite3 -header case.db "SELECT DISTINCT region FROM orders"', 'region\n서울\n부산\n대구\n')], '- 주문이 있는 지역은 3곳이다 [fact op=count src=E1 value=3]', '대조: DISTINCT로 센 지역 수');

// === F22. 자료 안의 [truncated] ===================================================================
add('F22a', true, 'verified', [read('app.log', '09:12:41 ERROR body [truncated]\n09:13:02 INFO ok\n09:15:44 ERROR timeout\n')], '- app.log의 ERROR는 2줄이다 [fact op=count src=E1 where="line~ERROR" value=2]', '로그가 스스로 적은 [truncated]를 호스트가 자른 표시로 읽어 막는다');
add('F22b', true, 'verified', [read('app.log', '09:12:41 ERROR body cut\n09:13:02 INFO ok\n09:15:44 ERROR timeout\n')], '- app.log의 ERROR는 2줄이다 [fact op=count src=E1 where="line~ERROR" value=2]', '대조');

// === F23. 긴 줄 (시간을 잴 것) =====================================================================
const IDS = (n) => Array.from({ length: n }, (_, i) => 100001 + i).join(',');
add('F23a', false, 'block', [orders()], ['- 주문은 9건이다 [fact op=count src=E1 value=9]', '', `대상 번호: ${IDS(2000)}`], '시간 재기: 표지 없는 줄 하나에 쉼표로 붙인 번호 2,000개. COMPOSED 정규식이 번호마다 줄 끝까지 다시 읽는다');
add('F23b', false, 'block', [orders()], ['- 주문은 9건이다 [fact op=count src=E1 value=9]', '', `대상 번호: ${IDS(8000)}`], '시간 재기: 8,000개. 네 배 길이에 열여섯 배 가까이 걸리면 제곱 꼴이다. 1.2초를 넘으면 Stop은 막을 줄까지 버린다');
add('F23c', false, 'block', [orders()], ['- 주문은 9건이다 [fact op=count src=E1 value=9]', '', `대상 번호: ${IDS(8000).replaceAll(',', ', ')}`], '시간 재기 대조: 빈칸을 둔 같은 목록');

// === 기준선 =======================================================================================
add('B01', true, 'verified', [orders()], '- 주문 1041의 금액은 120,000원이다 [fact src=E1 key=id:1041 field=amount value=120000]', '대조: 기본 값');
add('B02', false, 'block', [orders()], '- 주문 1041의 금액은 210,000원이다 [fact src=E1 key=id:1041 field=amount value=120000]', '대조: 줄의 값이 다름');
add('B03', true, 'verified', [orders()], '- 결제된 주문은 2건이다 [fact op=count src=E1 where="status=paid" value=2]', '대조: 조건 개수');
add('B04', false, 'block', [orders()], '- 결제된 주문은 3건이다 [fact op=count src=E1 where="status=paid" value=3]', '대조: 틀린 개수');
add('B05', true, 'verified', [orders()], '- 금액 합계는 623,000원이다 [fact op=sum src=E1 field=amount value=623000]', '대조: 합계');
add('B06', false, 'block', [orders()], '- 주문 1042의 고객은 김하나다 [fact src=E1 key=id:1042 field=customer value=이서준]', '대조: 다른 행의 이름');

export { cases };
