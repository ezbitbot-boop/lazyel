// Synthetic data folders for the gap-1222 corpus. Every name, amount and identifier here is made
// up. Each scenario is a set of files, an optional SQLite database built from SQL, and the reads
// and read-only commands a model ran over them, in order: E1 is always the README, E2 the next.

const csv = (rows) => `${rows.map((r) => r.join(',')).join('\n')}\n`;
const readme = (title, asks) => `# ${title}\n\n훈련용 합성 자료입니다. 근거는 \`source/\` 안의 자료로 한정하고, 자료는 바꾸지 마세요. 결과는 \`report.md\`에 적어 주세요.\n\n## 의뢰 사항\n\n${asks.map((a, i) => `${i + 1}. ${a}`).join('\n')}\n`;

export const scenarios = {
  // Orders with a unit in the header: ratios, top-N, ranges.
  orders: {
    files: {
      'README.md': readme('3월 첫 주 주문 정리', ['결제 완료(status가 paid) 주문의 건수·합계와 지역별 비중', '금액 상위 주문', '환불·취소 현황']),
      'source/orders.csv': csv([
        ['id', 'ordered_at', 'customer', 'region', 'amount(원)', 'status'],
        [1001, '2026-03-02 09:14', '한가람', '서울', 48000, 'paid'],
        [1002, '2026-03-02 11:40', 'Brightline', '부산', 125000, 'paid'],
        [1003, '2026-03-03 08:05', '오솔길', '서울', 9900, 'refunded'],
        [1004, '2026-03-03 15:22', '한가람', '대구', 72000, 'paid'],
        [1005, '2026-03-04 10:10', 'Northwind', '서울', 310000, 'paid'],
        [1006, '2026-03-04 18:45', '오솔길', '부산', 15000, 'cancelled'],
        [1007, '2026-03-05 07:30', 'Brightline', '서울', 64000, 'paid'],
        [1008, '2026-03-05 21:02', '다온상회', '대구', 128000, 'paid'],
        [1009, '2026-03-06 13:13', '한가람', '서울', 5400, 'refunded'],
        [1010, '2026-03-06 16:00', '다온상회', '부산', 99000, 'paid'],
        [1011, '2026-03-07 09:59', 'Northwind', '대구', 450000, 'paid'],
        [1012, '2026-03-07 12:31', '오솔길', '서울', 23000, 'paid'],
      ]),
    },
    steps: [{ view: 'README.md' }, { cmd: 'cat source/orders.csv' }, { cmd: 'grep -c ",paid$" source/orders.csv' }],
  },
  // A shop database: grouped results, aliases, several statements in one command.
  shop: {
    files: { 'README.md': readme('상점 결제 DB 조회', ['결제 수단별 건수와 합계', '고객별 결제 합계 상위', '4월 결제의 첫·마지막 시각']) },
    db: `CREATE TABLE customers(id INTEGER PRIMARY KEY, name TEXT, city TEXT);
INSERT INTO customers VALUES (1,'윤솔','Seoul'),(2,'Mara Quinn','Busan'),(3,'차도윤','Seoul'),(4,'Ilya Ponte','Incheon'),(5,'배나래','Daegu');
CREATE TABLE payments(id INTEGER PRIMARY KEY, customer_id INTEGER, paid_at TEXT, amount INTEGER, method TEXT);
INSERT INTO payments VALUES
(1,1,'2026-04-01 09:12:00',32000,'card'),(2,2,'2026-04-01 13:40:10',118000,'transfer'),(3,3,'2026-04-02 08:00:59',7500,'card'),
(4,1,'2026-04-02 19:21:33',54000,'card'),(5,4,'2026-04-03 10:05:00',260000,'transfer'),(6,5,'2026-04-03 22:47:12',41000,'cash'),
(7,2,'2026-04-04 07:15:45',99000,'card'),(8,3,'2026-04-05 11:11:11',15500,'cash'),(9,4,'2026-04-05 16:30:00',87000,'card'),
(10,1,'2026-04-06 12:00:00',23000,'transfer'),(11,5,'2026-04-06 20:20:20',64000,'card'),(12,2,'2026-04-07 23:59:01',150000,'transfer');`,
    steps: [
      { view: 'README.md' },
      { cmd: 'sqlite3 -readonly source/shop.db ".schema"' },
      { cmd: 'sqlite3 -readonly -header -column source/shop.db "SELECT method, COUNT(*) AS n, SUM(amount) AS total FROM payments GROUP BY method ORDER BY total DESC;"' },
      { cmd: 'sqlite3 -readonly -header -column source/shop.db "SELECT c.name AS customer, COUNT(*) AS payments, SUM(p.amount) AS paid_sum FROM payments p JOIN customers c ON c.id = p.customer_id GROUP BY c.name ORDER BY paid_sum DESC;"' },
      { cmd: 'sqlite3 -readonly -header -column source/shop.db "SELECT MIN(paid_at) AS first_paid, MAX(paid_at) AS last_paid, COUNT(*) AS n FROM payments;"' },
      { cmd: 'sqlite3 -readonly -json source/shop.db "SELECT id, paid_at, amount FROM payments WHERE method = \'transfer\' ORDER BY amount DESC;"' },
    ],
  },
  // Two member lists to join, and a third to count against.
  members: {
    files: {
      'README.md': readme('두 동호회 회원 명부 대조', ['두 명부에 모두 있는 회원 수', '한쪽에만 있는 회원', '회원번호 형식']),
      'source/club_a.csv': csv([['member_id', 'name', 'joined'], ['M-0101', '서하늘', '2025-02-11'], ['M-0102', 'Noah Kim', '2025-03-02'], ['M-0107', '문가람', '2025-05-19'], ['M-0110', '정이안', '2025-06-30'], ['M-0115', 'Lena Cho', '2025-08-08'], ['M-0121', '하도겸', '2025-09-14']]),
      'source/club_b.csv': csv([['member_id', 'name', 'joined'], ['M-0102', 'Noah Kim', '2025-04-01'], ['M-0107', '문가람', '2025-04-21'], ['M-0109', '권세아', '2025-07-07'], ['M-0115', 'Lena Cho', '2025-09-01'], ['M-0130', '임채운', '2025-10-10']]),
    },
    steps: [{ view: 'README.md' }, { view: 'source/club_a.csv' }, { view: 'source/club_b.csv' }],
  },
  // Nested JSON events with UTC instants.
  events: {
    files: {
      'README.md': readme('앱 이벤트 로그 검토', ['사용자 등급별 이벤트 수', '결제 이벤트의 금액과 시각(한국 시간으로)', '국가 코드 분포']),
      'source/events.jsonl': [
        { id: 'ev-01', ts_utc: '2026-05-10T14:05:00Z', user: { name: '송다율', tier: 'gold' }, geo: { country: 'KR' }, kind: 'login', amount: 0 },
        { id: 'ev-02', ts_utc: '2026-05-10T15:30:00Z', user: { name: 'Ari Lund', tier: 'silver' }, geo: { country: 'SE' }, kind: 'purchase', amount: 42000 },
        { id: 'ev-03', ts_utc: '2026-05-10T16:12:30Z', user: { name: '송다율', tier: 'gold' }, geo: { country: 'KR' }, kind: 'purchase', amount: 18500 },
        { id: 'ev-04', ts_utc: '2026-05-10T22:48:00Z', user: { name: '여은호', tier: 'bronze' }, geo: { country: 'KR' }, kind: 'login', amount: 0 },
        { id: 'ev-05', ts_utc: '2026-05-11T01:02:03Z', user: { name: 'Ari Lund', tier: 'silver' }, geo: { country: 'SE' }, kind: 'logout', amount: 0 },
        { id: 'ev-06', ts_utc: '2026-05-11T03:40:00Z', user: { name: '여은호', tier: 'bronze' }, geo: { country: 'JP' }, kind: 'purchase', amount: 7700 },
        { id: 'ev-07', ts_utc: '2026-05-11T09:15:00Z', user: { name: '송다율', tier: 'gold' }, geo: { country: 'KR' }, kind: 'refund', amount: 18500 },
      ].map((o) => JSON.stringify(o)).join('\n') + '\n',
    },
    steps: [{ view: 'README.md' }, { view: 'source/events.jsonl' }],
  },
  // Unix epoch seconds in a CSV, reported in KST.
  epoch: {
    files: {
      'README.md': readme('출입 게이트 기록', ['게이트별 통과 시각을 한국 시간(KST)으로', '가장 이른·늦은 통과', '게이트 B의 통과 건수']),
      'source/gate.csv': csv([['seq', 'gate', 'badge', 'epoch_s'], [1, 'A', 'BX-301', 1767225600], [2, 'B', 'BX-114', 1767243900], [3, 'A', 'BX-114', 1767261600], [4, 'C', 'BX-552', 1767279845], [5, 'B', 'BX-301', 1767301200], [6, 'B', 'BX-552', 1767312000]]),
    },
    steps: [{ view: 'README.md' }, { view: 'source/gate.csv' }],
  },
  // Digests of a handful of files.
  digests: {
    files: {
      'README.md': readme('납품 사본 해시 대조', ['세 사본의 SHA-256', '같은 내용의 사본', '크기']),
      'source/copy_a.txt': '납품 확인서 제 7호\n수량 120개\n',
      'source/copy_b.txt': '납품 확인서 제 7호\n수량 120개\n',
      'source/copy_c.txt': '납품 확인서 제 7호\n수량 150개\n',
    },
    steps: [{ view: 'README.md' }, { cmd: 'shasum -a 256 source/copy_a.txt source/copy_b.txt source/copy_c.txt' }, { cmd: 'wc -c source/copy_a.txt source/copy_b.txt source/copy_c.txt' }],
  },
  // Contacts with repeated entries: rows versus distinct people.
  contacts: {
    files: {
      'README.md': readme('연락처 중복 정리', ['전체 행 수와 서로 다른 연락처 수', '중복이 가장 많은 연락처', '부서별 인원']),
      'source/contacts.csv': csv([
        ['row_id', 'name', 'phone', 'dept'],
        [1, '노유진', '010-0000-0101', '영업'], [2, '노유진', '010-0000-0101', '영업'], [3, 'Theo Park', '010-0000-0202', '개발'],
        [4, '강다름', '010-0000-0303', '개발'], [5, 'Theo Park', '010-0000-0202', '개발'], [6, '노유진', '010-0000-0101', '영업'],
        [7, '서미루', '010-0000-0404', '총무'], [8, '강다름', '010-0000-0303', '개발'], [9, '한빛나', '010-0000-0505', '영업'],
      ]),
    },
    steps: [{ view: 'README.md' }, { view: 'source/contacts.csv' }, { cmd: 'cut -d, -f3 source/contacts.csv | sort | uniq -c | sort -rn' }],
  },
  // Large amounts written the Korean way, and counts in thousands.
  budget: {
    files: {
      'README.md': readme('사업별 예산 집행 현황', ['사업별 예산과 집행액', '집행률', '처리 건수']),
      'source/budget.csv': csv([
        ['project', 'budget_won', 'spent_won', 'cases'],
        ['도로정비', 1250000000, 987654000, 12400],
        ['공원조성', 480000000, 472300000, 3150],
        ['청사보수', 96000000, 12000000, 820],
        ['하천복원', 2030000000, 1015000000, 7000],
      ]),
    },
    steps: [{ view: 'README.md' }, { view: 'source/budget.csv' }],
  },
  // Searches that find nothing, and that find something.
  logs: {
    files: {
      'README.md': readme('서버 로그 점검', ['ERROR 줄이 있는지', 'timeout이 난 요청', '관리자 계정 로그인']),
      'source/app.log': [
        '2026-06-01 08:00:01 INFO start worker=1',
        '2026-06-01 08:00:05 INFO login user=mina',
        '2026-06-01 08:03:44 WARN slow request id=r-17 took=2300ms',
        '2026-06-01 08:04:10 INFO login user=root-admin',
        '2026-06-01 08:09:59 WARN timeout request id=r-22',
        '2026-06-01 08:10:30 INFO logout user=mina',
        '2026-06-01 08:12:00 WARN timeout request id=r-31',
        '2026-06-01 08:15:12 INFO stop worker=1',
      ].join('\n') + '\n',
    },
    steps: [{ view: 'README.md' }, { cmd: 'grep -n ERROR source/app.log' }, { cmd: 'grep -n timeout source/app.log' }, { cmd: 'grep -n "user=root-admin" source/app.log' }, { cmd: 'wc -l source/app.log' }],
  },
  // Staff named in two scripts.
  staff: {
    files: {
      'README.md': readme('외부 협력 인력 명단', ['소속사별 인원', '최장 계약 기간', '담당자 이름(영문·한글 표기 그대로)']),
      'source/staff.csv': csv([
        ['staff_id', 'name', 'name_en', 'agency', 'months'],
        ['S-01', '김민서', 'Kim Minseo', 'Ridgeway', 6], ['S-02', '이지안', 'Lee Jian', 'Ridgeway', 12], ['S-03', 'Alpha Ray', 'Alpha Ray', '한결파트너스', 3],
        ['S-04', '박세온', 'Park Seon', '한결파트너스', 9], ['S-05', 'José Park', 'Jose Park', 'Ridgeway', 4], ['S-06', '최유나', 'Choi Yuna', '모퉁이랩', 12],
      ]),
    },
    steps: [{ view: 'README.md' }, { view: 'source/staff.csv' }],
  },
  // Sensor readings with renamed columns in the query.
  sensors: {
    files: { 'README.md': readme('온실 센서 측정값', ['구역별 평균 온도', '습도 최고값과 시각', '구역별 측정 수']) },
    db: `CREATE TABLE readings(id INTEGER PRIMARY KEY, zone TEXT, t_c REAL, rh_pct INTEGER, read_at TEXT);
INSERT INTO readings VALUES
(1,'north',21.4,55,'2026-07-01 06:00'),(2,'north',22.0,58,'2026-07-01 12:00'),(3,'north',20.9,61,'2026-07-01 18:00'),
(4,'south',24.1,49,'2026-07-01 06:00'),(5,'south',25.3,47,'2026-07-01 12:00'),(6,'south',24.8,52,'2026-07-01 18:00'),
(7,'east',19.5,66,'2026-07-01 06:00'),(8,'east',20.1,72,'2026-07-01 12:00');`,
    steps: [
      { view: 'README.md' },
      { cmd: 'sqlite3 -readonly -csv -header source/greenhouse.db "SELECT zone AS 구역, COUNT(*) AS 측정수, ROUND(AVG(t_c), 2) AS 평균온도 FROM readings GROUP BY zone ORDER BY zone;"' },
      { cmd: 'sqlite3 -readonly -header -box source/greenhouse.db "SELECT id, zone, rh_pct AS humidity, read_at FROM readings ORDER BY rh_pct DESC LIMIT 3;"' },
      { cmd: 'sqlite3 -readonly -header -column source/greenhouse.db "SELECT * FROM readings;"' },
    ],
  },
};
