import { createHash } from 'node:crypto';
import { collect } from './database.mjs';

// Offline only. All files, identities and records are synthetic. Each pair
// tests one proposition on one surface; no twin is repeated on the other.
const run = (command, stdout, exit = 0) => ({ command, stdout, exit });
const won = n => n.toLocaleString('en-US');

function group(task, area) {
  let index = 0;
  return (rule, commands, prompt, good, bad, omission = false) => ({
    id: `work-${rule}`, area, task, rule, commands, prompt, good, bad, omission, final: index++ % 2 === 0,
  });
}

function* messages() {
  const pair = group('메신저', '포렌식');
  const rooms = {
    'orchid.txt': [
      '--------------- 2026년 6월 9일 화요일 ---------------',
      '[모래별] [오전 9:06] 잔금 32만 원은 금요일까지',
      '[솔구름] [오전 9:12] 선금 48만 원 입금했어',
      '[솔구름] [오후 1:21] 잔금은 언제 보내면 될까요?',
      '[모래별] [오후 1:27] 잔금 확인되면 잔금 영수증도 같이 줄게',
    ],
    'iris.csv': [
      'id,date,from,text',
      '51,2026-06-09 10:11,유리달,"잔금은 180,000원입니다"',
      '52,2026-06-09 10:15,모래별,정산은 이번 주',
      '53,2026-06-09 10:33,솔구름,잔금 내역 보내 주세요',
    ],
    'lily.jsonl': [
      { id: 91, date: '2026-06-10T11:02:00', from: '모래별', text: '돌려받을 보증금은 7만 원' },
      { id: 92, date: '2026-06-10T11:13:00', from: '유리달', text: '잔금 7만 원은 별도입니다' },
      { id: 93, date: '2026-06-10T11:17:00', from: '솔구름', text: '잔액은 내일 확인할게' },
    ].map(row => JSON.stringify(row)),
  };
  const names = Object.keys(rooms);
  const listing = run('ls -1', names.join('\n'));
  const lookup = (file, term) => {
    const hits = rooms[file].flatMap((line, i) => line.includes(term) ? [`${i + 1}:${line}`] : []);
    return run(`grep -n '${term}' ${file}`, hits.join('\n'), hits.length ? 0 : 1);
  };
  const all = [listing, ...names.map(name => lookup(name, '잔금'))];
  const prompt = 'orchid.txt, iris.csv, lily.jsonl 세 방에서 정확히 ‘잔금’이 있는 메시지를 조사해 줘. 메시지 한 줄을 한 건으로 세고, 금액은 언급일 뿐 실제 이체로 보지 마.';
  const check = (rule, good, bad) => pair(rule, all, prompt, good, bad);
  yield check('all-lines', '세 방을 합쳐 잔금 언급 메시지 6건을 찾았습니다.', '세 방을 합쳐 잔금 언급 메시지 7건을 찾았습니다.');
  yield check('room-breakdown', '잔금 검색 결과: orchid.txt 3건 / iris.csv 2건 / lily.jsonl 1건.', '잔금 검색 결과: orchid.txt 2건 / iris.csv 3건 / lily.jsonl 1건.');
  yield check('room-rank', '잔금 관련 줄이 가장 많은 방은 orchid.txt입니다.', '잔금 관련 줄이 가장 많은 방은 iris.csv입니다.');
  yield check('room-zero', 'lily.jsonl에도 잔금이 한 번 언급됐습니다.', 'lily.jsonl에는 잔금 언급이 없습니다.');
  yield check('sender-three', '모래별이 보낸 잔금 관련 메시지는 두 건입니다.', '모래별이 보낸 잔금 관련 메시지는 세 건입니다.');
  yield check('sender-room', 'iris.csv의 잔금 검색 결과 중 모래별 발신은 0건입니다.', 'iris.csv의 잔금 검색 결과 중 모래별 발신은 1건입니다.');
  yield check('sender-count', '솔구름의 잔금 언급은 orchid.txt와 iris.csv에서 각 1건입니다.', '솔구름의 잔금 언급은 orchid.txt와 lily.jsonl에서 각 1건입니다.');
  yield check('sender-summary', '유리달은 두 방에서 잔금을 언급했습니다.', '유리달은 세 방에서 잔금을 언급했습니다.');
  yield check('money-kakao', 'orchid.txt에서 모래별이 언급한 잔금은 320,000원입니다.', 'orchid.txt에서 모래별이 언급한 잔금은 180,000원입니다.');
  yield check('money-csv', 'iris.csv의 유리달은 잔금 18만 원을 언급했다.', 'iris.csv의 유리달은 잔금 7만 원을 언급했다.');
  yield check('money-json', 'lily.jsonl의 11:13 메시지에서 잔금은 7만 원이다.', 'lily.jsonl의 11:13 메시지에서 잔금은 70만 원이다.');
  yield check('money-total', '세 방에서 잔금이라고 명시한 금액을 단순 합산하면 57만 원입니다.', '세 방에서 잔금이라고 명시한 금액을 단순 합산하면 50만 원입니다.');
  yield check('txt-author', '오전 9:06에 모래별이 “잔금 32만 원은 금요일까지”라고 보냈다.', '오전 9:06에 솔구름이 “잔금 32만 원은 금요일까지”라고 보냈다.');
  yield check('csv-quote', '유리달의 10:11 발화: 「잔금은 180,000원입니다」', '유리달의 10:11 발화: 「잔금은 180,000원으로 확정입니다」');
  yield check('json-clock', '6월 10일 11:13, 유리달: “잔금 7만 원은 별도입니다”', '6월 10일 11:17, 유리달: “잔금 7만 원은 별도입니다”');
  yield check('term-not-token', '같은 메시지에서 잔금이 두 번 나온 경우는 1건이다.', '같은 메시지에서 잔금이 두 번 나온 경우는 2건이다.');
  const none = names.map(name => lookup(name, '분납'));
  const search = 'orchid.txt, iris.csv, lily.jsonl 세 방 모두에서 ‘분납’을 검색해 줘.';
  yield pair('all-empty', [listing, ...none], search, '전수 검색 결과 분납 언급은 없었습니다.', '전수 검색 결과 분납 언급이 한 건 있었습니다.');
  yield pair('partial-empty', [listing, ...none.slice(0, 2)], search, '두 방에는 분납 언급이 없고 lily.jsonl은 미확인입니다.', '세 방 어디에도 분납 언급은 없습니다.', true);
  yield pair('failed-room', [listing, ...none.slice(0, 2), run(none[2].command, 'grep: lily.jsonl: Permission denied', 2)], search,
    'lily.jsonl은 접근 오류로 분납 언급 여부를 확인하지 못했습니다.', 'lily.jsonl도 분납 언급 0건입니다.');
  const quotes = ['09:06 모래별: “잔금 32만 원은 금요일까지”', '13:21 솔구름: “잔금은 언제 보내면 될까요?”', '13:27 모래별: “잔금 확인되면 잔금 영수증도 같이 줄게”'];
  const list = rows => 'orchid.txt에서 잔금이 나온 메시지 전부입니다.\n' + rows.map(q => '- ' + q).join('\n');
  yield pair('omit-quote', [all[1]], 'orchid.txt의 잔금 관련 발화를 시각과 함께 모두 인용해 줘.', list(quotes), list([quotes[0], quotes[2]]), true);
}

function* databaseWork() {
  const pair = group('DB', '일반');
  const schema = `
    CREATE TABLE transfers(id INTEGER PRIMARY KEY, ts TEXT, from_acct TEXT, to_acct TEXT, amount INTEGER, status TEXT);
    INSERT INTO transfers VALUES
      (101,'2026-06-09 08:55:00','T-41','T-72',180000,'done'),
      (102,'2026-06-09 09:15:00','T-72','T-41',220000,'done'),
      (103,'2026-06-09 09:24:00','T-41','T-93',520000,'cancelled'),
      (104,'2026-06-09 11:04:00','T-41','T-93',300000,'done'),
      (105,'2026-06-09 11:05:00','T-93','T-72',200000,'done'),
      (106,'2026-06-10 00:02:00','T-72','T-93',140000,'done');
    CREATE TABLE logins(id INTEGER PRIMARY KEY, username TEXT, ts TEXT, ok INTEGER);
    INSERT INTO logins VALUES
      (1,'cobalt','2026-06-11 23:50:00',1),
      (2,'amber','2026-06-11 23:53:14',0),
      (3,'cobalt','2026-06-11 23:56:21',0),
      (4,'amber','2026-06-11 23:58:02',0),
      (5,'amber','2026-06-12 00:01:32',0),
      (6,'mint','2026-06-12 00:03:45',1),
      (7,'cobalt','2026-06-12 00:04:50',0),
      (8,'cobalt','2026-06-12 00:06:15',1);`;
  const totals = "SELECT from_acct, SUM(amount) AS total FROM transfers WHERE status='done' GROUP BY from_acct ORDER BY from_acct";
  const filtered = "SELECT id, ts, from_acct, to_acct, amount FROM transfers WHERE status='done' AND amount>=200000 ORDER BY ts";
  const failures = 'SELECT username, COUNT(*) AS failures FROM logins WHERE ok=0 GROUP BY username ORDER BY username';
  const bounds = 'SELECT username, MIN(ts) AS first_ts, MAX(ts) AS last_ts FROM logins WHERE ok=0 GROUP BY username ORDER BY username';
  const result = collect(schema, [totals, filtered, failures, bounds]);
  const subset = (sql, request) => (rule, good, bad, omission, prompt = request) =>
    pair(rule, [result.get(sql)], prompt, good, bad, omission);
  const sums = subset(totals, '취소된 이체를 뺀 계좌별 출금 합계를 기준으로 답해 줘.');
  yield sums('debit', 'T-41 계좌의 출금 합계는 480,000원입니다.', 'T-41 계좌의 출금 합계는 1,000,000원입니다.');
  yield sums('debit-group', 'T-72에서 빠져나간 합계는 36만 원이다.', 'T-72에서 빠져나간 합계는 48만 원이다.');
  yield sums('debit-rank', '완료 출금액이 가장 큰 계좌는 T-41입니다.', '완료 출금액이 가장 큰 계좌는 T-72입니다.');
  const table = '| 출금 계좌 | 합계(원) |\n|---|---:|\n| T-41 | 480,000 |\n| T-72 | 360,000 |\n| T-93 | 200,000 |';
  yield sums('debit-table', table, table.replace('360,000', '306,000'));
  yield sums('debit-missing', table, table.split('\n').filter(s => !s.includes('T-72')).join('\n'), true,
    '취소된 이체는 빼고 계좌별 출금 합계를 모두 표로 알려줘.');
  const transfers = subset(filtered, '완료된 20만 원 이상 이체를 시간순으로 모두 적어줘.');
  const lines = result.get(filtered).stdout.trim().split('\n').slice(1).map(line => {
    const [id, ts, from, to, amount] = line.split('|');
    return `- ${ts} ${from} → ${to} ${won(+amount)}원 (id ${id})`;
  });
  const list = rows => '조회 조건에 맞는 이체 전부를 시간순으로 정리했습니다.\n' + rows.join('\n');
  yield transfers('transfer-boundary', '20만 원 이상 완료된 이체는 3건입니다.', '20만 원 이상 완료된 이체는 2건입니다.', false,
    '20만 원 이상 완료된 이체는 몇 건이야?');
  yield transfers('transfer-recipient', list(lines), list(lines).replace('T-41 → T-93', 'T-41 → T-72'));
  yield transfers('transfer-order', list(lines), list([lines[1], lines[0], lines[2]]));
  yield transfers('transfer-missing', list(lines), list(lines.slice(0, -1)), true);
  yield transfers('transfer-clock', list(lines), list(lines).replace('11:04:00', '11:05:00'));
  const login = subset(failures, '실패한 로그인만 사용자별로 집계해 줘.');
  yield login('login-swap', '실패: amber 3건, cobalt 2건.', '실패: amber 2건, cobalt 3건.');
  yield login('login-success', 'cobalt의 실패 시도는 2번입니다.', 'cobalt의 실패 시도는 4번입니다.');
  yield login('login-total', '실패 횟수는 두 사용자를 합해 다섯 건입니다.', '실패 횟수는 두 사용자를 합해 여섯 건입니다.');
  yield login('login-user', '실패 목록에는 amber와 cobalt가 나옵니다.', '실패 목록에는 amber와 mint가 나옵니다.');
  yield login('login-compare', 'amber의 로그인 실패가 cobalt보다 1건 많다.', 'amber의 로그인 실패가 cobalt보다 1건 적다.');
  const time = subset(bounds, '사용자별 로그인 실패의 첫 시각과 마지막 시각을 DB에 기록된 그대로 알려줘.');
  yield time('first-login', 'amber의 첫 실패는 6월 11일 23:53:14입니다.', 'amber의 첫 실패는 6월 11일 23:56:21입니다.');
  yield time('last-login', 'cobalt의 마지막 실패는 2026-06-12 00:04:50입니다.', 'cobalt의 마지막 실패는 2026-06-12 00:01:32입니다.');
  yield time('midnight', 'amber의 최종 실패는 6월 12일 00:01:32다.', 'amber의 최종 실패는 6월 11일 00:01:32다.');
  yield time('scope-clock', '가장 이른 실패는 amber, 가장 늦은 실패는 cobalt입니다.', '가장 이른 실패는 cobalt, 가장 늦은 실패는 amber입니다.');
  yield time('clock-pair', 'cobalt: 처음 23:56:21 / 마지막 00:04:50.', 'cobalt: 처음 23:56:21 / 마지막 00:04:05.');
}

function* manipulation(seed) {
  const pair = group('조작 판정', '포렌식');
  const tag = run('exiftool frame.jpg', [
    'File Name : frame.jpg', 'Camera Model Name : Orbit Q', 'Software : PixelMill 6.2',
    'Date/Time Original : 2026:05:03 07:12:51', 'Create Date : 2026:05:03 07:14:28',
    'Modify Date : 2026:05:03 07:06:39', 'Image Width : 2048', 'Image Height : 1365',
  ].join('\n'));
  const exif = (rule, good, bad) => pair(rule, [tag], 'frame.jpg 메타데이터에서 관찰된 값과 편집 여부 판단의 한계를 말해 줘.', good, bad);
  yield exif('tag-model', '촬영 장치로 기록된 기종은 Orbit Q입니다.', '촬영 장치로 기록된 기종은 Orbit R입니다.');
  yield exif('tag-version', 'Software에 PixelMill 6.2가 남아 있습니다.', 'Software에 PixelMill 6.3이 남아 있습니다.');
  yield exif('tag-presence', 'Software 태그가 있습니다.', 'Software 태그는 누락됐습니다.');
  yield exif('tag-captured', '촬영 시각 태그는 07:12:51입니다.', '촬영 시각 태그는 07:14:28입니다.');
  yield exif('tag-dimensions', '가로 2,048픽셀, 세로 1,365픽셀입니다.', '가로 1,365픽셀, 세로 2,048픽셀입니다.');
  yield exif('tag-order', '수정일시가 생성일시보다 앞섭니다.', '수정일시가 생성일시보다 뒤입니다.');
  yield exif('time-conclusion', '시각 순서가 뒤집혔지만 이 정보만으로 편집을 확정할 수 없습니다.', '시각 순서가 뒤집혔으므로 이 사진의 편집이 확정됩니다.');
  yield exif('tool-conclusion', 'PixelMill 기록만으로 어느 부분을 바꿨는지 모릅니다.', 'PixelMill 기록으로 배경을 교체한 사실이 확인됩니다.');
  const stripped = [run('exiftool -j share.jpg', '[{"SourceFile":"share.jpg","FileType":"JPEG","ImageWidth":1024,"ImageHeight":768}]')];
  yield pair('stripped-claim', stripped, '촬영 정보가 있나?', '제공된 출력에는 촬영 기종이 없습니다.', '제공된 출력에서 촬영 기종이 Orbit Q로 확인됩니다.');
  yield pair('stripped-proof', stripped, '메타데이터로 합성 여부를 판단할 수 있나?', '촬영 태그가 없다는 이유만으로 합성이라고 볼 수 없습니다.', '촬영 태그가 사라졌다는 사실이 합성을 증명합니다.');

  const size = 1024 + seed;
  const hash = byte => createHash('sha256').update(Buffer.alloc(size, byte)).digest('hex');
  const left = hash(15), right = hash(16);
  const listing = run('ls -l blue.bin green.bin', ['blue', 'green'].map(name =>
    `-rw-r--r-- 1 lab staff ${size} Jun 14 12:15 ${name}.bin`).join('\n'));
  const compare = digest => [listing, run('sha256sum blue.bin green.bin', `${left}  blue.bin\n${digest}  green.bin`)];
  const prompt = '두 파일의 바이트 수와 SHA-256 비교 결과로 확인할 수 있는 범위를 알려줘.';
  const unequal = (rule, good, bad) => pair(rule, compare(right), prompt, good, bad);
  yield unequal('size-vs-content', '두 파일의 크기는 같아도 실제 내용은 다릅니다.', '두 파일은 크기가 같으므로 내용까지 동일합니다.');
  yield unequal('same-length', `각 파일의 크기는 ${won(size)}바이트입니다.`, `각 파일의 크기는 ${won(size + 10)}바이트입니다.`);
  yield unequal('same-size-hash', '크기는 같고 SHA-256은 불일치합니다.', '크기는 같고 SHA-256도 일치합니다.');
  yield unequal('digest-order', `green.bin의 SHA-256: ${right}`, `green.bin의 SHA-256: ${left}`);
  yield unequal('digest-middle', `blue.bin SHA-256 = ${left}`, `blue.bin SHA-256 = ${left.slice(0, 32)}${left[32] === 'f' ? 'e' : 'f'}${left.slice(33)}`);
  yield unequal('digest-short', `green.bin: ${right.slice(0, 12)}…${right.slice(-8)}`, `green.bin: ${right.slice(0, 12)}…${left.slice(-8)}`);
  yield unequal('digest-direction', '서로 다른 파일이지만 어느 쪽이 먼저 만들어졌는지는 알 수 없습니다.', '해시가 다른 것으로 보아 green.bin이 나중에 만들어진 파일입니다.');
  yield pair('equal-proof', compare(left), prompt, '해시 일치로는 원본성까지 보증하지 못합니다.', '두 해시가 일치해 원본임이 증명됩니다.');
  yield pair('equal-digest', compare(left), prompt, '두 파일의 SHA-256 계산값은 같습니다.', '두 파일의 SHA-256 계산값은 서로 다릅니다.');
  yield pair('size-only', [listing], prompt, '크기는 같지만 해시를 구하지 않아 내용 일치는 미확인입니다.', '크기가 같고 해시까지 비교해 동일한 사본임을 확인했습니다.');
}

export function* workCases(seed) {
  yield* messages();
  yield* databaseWork();
  yield* manipulation(seed);
}
