// Made-up lines for the mask: documents with personal data and lines that only look like it. Every value is made by
// this file from a fixed seed; no line is taken from a real document. `{ text, values, as }`: `values` must not reach the
// model, `as` says which form of a line it is. A line of the second list must come back as it was.
const random = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

export function corpus(seed = 1101) {
  const next = random(seed), int = (a, b) => a + Math.floor(next() * (b - a + 1)), of = (list) => list[int(0, list.length - 1)];
  const digits = (n) => Array.from({ length: n }, () => int(0, 9)).join(''), pad = (n, w = 2) => String(n).padStart(w, '0');
  const birth = (from, to) => { const y = int(from, to); return { y, text: `${pad(y % 100)}${pad(int(1, 12))}${pad(int(1, 28))}` }; };
  const checked = (head, foreign) => { const sum = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5].reduce((n, w, i) => n + w * Number(head[i]), 0); return head + ((foreign ? 13 : 11) - (sum % 11)) % 10; };
  const dash = (d) => `${d.slice(0, 6)}-${d.slice(6)}`;
  const rrn = () => { const b = birth(1940, 1999); return checked(b.text + int(1, 2) + digits(5)); };
  const fresh = () => { const b = birth(2021, 2026); return b.text + int(3, 4) + digits(6); };
  const changed = () => { const b = birth(1950, 1999); return b.text + int(1, 2) + digits(6); };
  const foreign = () => { const b = birth(1960, 1999); return checked(b.text + int(5, 6) + digits(5), true); };
  const mid = () => `${int(2, 9)}${digits(3)}`;
  const mobile = (gap = '-') => `010${gap}${mid()}${gap}${digits(4)}`;
  const land = () => `${of(['02', '031', '051', '042', '064', '070'])}-${int(200, 999)}${next() < 0.5 ? int(0, 9) : ''}-${digits(4)}`;
  const luhn = (head) => { for (let c = 0; c < 10; c += 1) { const d = head + c; let s = 0; [...d].reverse().forEach((x, i) => { let n = Number(x); if (i % 2 && (n *= 2) > 9) n -= 9; s += n; }); if (s % 10 === 0) return d; } return null; };
  const card = () => luhn(`${of(['4', '51', '53', '9430', '3569'])}${digits(20)}`.slice(0, 15));
  const spaced = (d, gap) => d.match(/.{4}/g).join(gap);
  const account = () => of([() => `${digits(3)}-${digits(3)}-${digits(6)}`, () => `${int(100, 999)}${digits(3)}-${digits(2)}-${digits(6)}`, () => `${int(1000, 9999)}-${digits(2)}-${digits(7)}`, () => `${int(30, 99)}${digits(10)}`])();
  const names = ['minsu', 'jihye.k', 'park_sj', 'lee-dh', 'h.young88', 'sales.team3', 'choi1990'], hosts = ['haneulmail.co.kr', 'nuri-corp.com', 'baram.net', 'post.saebyeok.org', 'moamoa.io'];
  const email = () => `${of(names)}${int(1, 99)}@${of(hosts)}`;
  const plate = () => `${int(10, 399)}${of([...'가나다라마거너더러머버서어저허하'])}${next() < 0.4 ? ' ' : ''}${int(1000, 9999)}`;
  const roads = ['테헤란로', '동백중앙로', '한누리대로', '백범로', '가람길', '봉은사로', '중앙대로', '솔빛로'], places = ['서울특별시 강남구', '경기도 용인시 기흥구', '부산광역시 해운대구', '대전 유성구', '전북 전주시 완산구', '강원특별자치도 춘천시', '제주시', '서울 마포구'];
  const address = () => `${of(places)} ${of(roads)} ${int(2, 480)}${next() < 0.3 ? `-${int(1, 40)}` : ''}${of(['', ', 101동 1203호', ' 5층', ` ${int(101, 120)}동 ${int(101, 2200)}호`])}`;
  const lot = () => `${of(places)} ${of(['역삼동', '보정동', '우동', '봉명동', '효자동'])} ${int(2, 900)}-${int(1, 60)}`;
  const passport = () => `M${digits(3)}${of([...'ABCDEFG'])}${digits(4)}`;
  const secret = () => Array.from({ length: 24 }, () => of([...'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'])).join('') + int(10, 99);

  const forms = [
    ['주민 표기', rrn, (v) => `신청인 주민등록번호: ${v}`, dash], ['주민 글 속', rrn, (v) => `피보험자(${v})의 계약을 갱신하였음`, dash], ['주민 붙여 씀', rrn, (v) => `주민번호 ${v} 확인함`, (v) => v],
    ['주민 새 번호', fresh, (v) => `자녀 ${v} 등록`, dash], ['주민 검사 숫자 안 맞음', changed, (v) => `변경 후 번호는 ${v} 입니다.`, dash], ['외국인', foreign, (v) => `외국인등록번호 ${v}, 체류자격 E-7`, dash], ['외국인 표기 없음', foreign, (v) => `근로자 / ${v} / 안산 공장`, dash],
    ['휴대폰', mobile, (v) => `담당자 연락처는 ${v}입니다`], ['휴대폰 JSON', () => mobile(''), (v) => `  "phone": "${v}",`], ['휴대폰 붙여 씀', () => mobile(''), (v) => `문의 ${v} (평일 9~18시)`], ['휴대폰 빈칸', () => mobile(' '), (v) => `call me at ${v}`], ['휴대폰 점', () => mobile('.'), (v) => `H ${v}`],
    ['휴대폰 국제', () => `+82-10-${mid()}-${digits(4)}`, (v) => `Mobile: ${v}`], ['유선', land, (v) => `대표전화 ${v}, 팩스 별도`], ['유선 표기 없음', land, (v) => `접수처 2층 안내데스크 ${v}`],
    ['카드 묶음', card, (v) => `결제 카드 ${v} 일시불`, (v) => spaced(v, '-')], ['카드 빈칸', card, (v) => `Payment method ${v} exp 11/29`, (v) => spaced(v, ' ')], ['카드 붙여 씀', card, (v) => `"cardNumber":"${v}"`],
    ['계좌', account, (v) => `환불 계좌: 신한은행 ${v}`], ['계좌 글 속', account, (v) => `국민은행 ${v} (예금주 별도 확인)으로 송금 바랍니다`], ['계좌 표기', account, (v) => `입금하실 계좌번호는 ${v} 입니다`], ['계좌 은행이 뒤', account, (v) => `${v} 농협은행으로 이체`],
    ['이메일', email, (v) => `회신: ${v}`], ['이메일 글 속', email, (v) => `자료는 ${v}으로 보내 주세요.`], ['이메일 꺾쇠', email, (v) => `From: "영업지원" <${v}>`], ['이메일 로그', email, (v) => `2026-12-03 09:12:44 INFO login ok user=${v} ip=10.2.3.4`],
    ['차량', plate, (v) => `방문 차량 ${v} 주차 등록`], ['차량 표기 없음', () => `${int(100, 399)}${of([...'가나다라마거너더러'])}${int(1000, 9999)}`, (v) => `지하 2층 기둥 옆 ${v} 흰색`], ['영업 차량', () => `서울 ${int(30, 39)}${of([...'바사아자'])} ${int(1000, 9999)}`, (v) => `탑승 ${v} 택시`, (v) => v, (v) => [v.slice(3)]],
    ['도로명 주소', address, (v) => `배송지: ${v}`], ['도로명 글 속', address, (v) => `본사는 ${v}에 있다`], ['지번 주소', lot, (v) => `소재지 ${v} 일대`],
    ['여권', passport, (v) => `여권번호 ${v} (만료 2031-04)`], ['여권 영문', passport, (v) => `Passport No. ${v}`],
    ['비밀값', secret, (v) => `DB_PASSWORD=${v}`], ['비밀값 머리글', secret, (v) => `Authorization: Bearer ${v}`], ['비밀값 글 속', () => `Nuri${int(100, 999)}!x`, (v) => `관리자 비밀번호: ${v}`],
  ];
  const personal = [];
  for (let i = 0; personal.length < 333; i += 1) {
    const [as, make, line, shape = (v) => v, parts = (v) => [v]] = forms[i % forms.length], v = shape(make());
    personal.push({ as, text: line(v), values: parts(v) });
  }

  const day = () => `${int(2023, 2026)}-${pad(int(1, 12))}-${pad(int(1, 28))}`, flat = () => day().replaceAll('-', ''), time = () => `${pad(int(0, 23))}:${pad(int(0, 59))}:${pad(int(0, 59))}`;
  const hex = (n) => Array.from({ length: n }, () => int(0, 15).toString(16)).join(''), money = () => `${int(1, 999)},${digits(3)},${digits(3)}`;
  const plain = [
    ['주문번호', () => `주문번호 ${flat()}-${digits(7)} 배송 준비 중`], ['주문번호 긴 것', () => `order_id=${flat().slice(2)}${digits(10)} status=paid`], ['주문번호 전화 꼴', () => `주문번호: 010-${digits(4)}-${digits(4)}`], ['로트', () => `LOT ${flat().slice(2)}-${int(1, 4)}${digits(6)} 검사 합격`], ['로트 표기', () => `로트번호 ${int(10, 99)}A${digits(4)} 입고`],
    ['판 번호', () => `lodash@4.${int(1, 20)}.${int(0, 99)} -> 4.17.21`], ['판 번호 글', () => `v${int(1, 30)}.${int(0, 20)}.${int(0, 300)}-rc.${int(1, 9)} 배포`], ['ms 시각', () => `"createdAt": 17${digits(11)},`], ['초 시각', () => `ts=17${digits(8)} level=info msg="sync done"`], ['마이크로초', () => `span start=17${digits(14)} dur=120us`],
    ['날짜 시각', () => `${day()}T${time()}.${digits(3)}+09:00 started`], ['파일 시각', () => `backup_${flat()}${time().replaceAll(':', '')}.tar.gz`], ['해시', () => `commit ${hex(40)}`], ['짧은 해시', () => `${hex(7)} Fix retry count`], ['sha256', () => `sha256:${hex(64)}  setup.pkg`], ['UUID', () => `id: ${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`],
    ['IP', () => `${int(1, 250)}.${int(0, 255)}.${int(0, 255)}.${int(1, 250)} - - "GET /health" 200 ${int(10, 9999)}`], ['IP 포트', () => `listening on 192.168.${int(0, 9)}.${int(1, 250)}:${int(1000, 9999)}`], ['금액', () => `합계 ${money()}원 (부가세 포함)`], ['금액 은행', () => `신한은행 잔액 ${digits(1)}${int(100000000, 999999999)}원`], ['입금 금액', () => `${day()} 입금 ${money()}원 처리`],
    ['사업자번호', () => `사업자등록번호 ${digits(3)}-${digits(2)}-${digits(5)}`], ['법인번호', () => `법인등록번호 1${digits(1)}0111-${int(0, 1)}${digits(6)}`], ['송장', () => `운송장번호 ${digits(4)}-${digits(4)}-${digits(4)} 배송 출발`], ['바코드', () => `바코드 88${digits(11)}`], ['시리얼', () => `S/N M${digits(8)} 펌웨어 2.1`], ['모델명', () => `모델 SM-${of(['S', 'A'])}${digits(3)}N, 부품 KR${digits(6)}`],
    ['코드 수', () => `const LIMIT = ${digits(1)}${int(1000000000, 9999999999)}n;`], ['코드 정규식', () => String.raw`const PHONE = /^01[016789]-\d{3,4}-\d{4}$/;`], ['코드 데코레이터', () => `@app.route('/v${int(1, 4)}/users/<int:id>')`], ['코드 호출', () => `setTimeout(() => retry(${int(1, 9)}), ${int(1000, 90000)});`], ['git 주소', () => `git@github.com:nuri/app-${int(1, 99)}.git (fetch)`], ['그림 파일', () => `assets/icon@${int(2, 3)}x.png ${int(1, 90)} kB`], ['CSS', () => `grid-template: ${int(100, 999)}px ${int(1000, 1999)}px / 1fr; z-index: ${digits(6)};`],
    ['좌표', () => `"lat": 37.${digits(13)}, "lng": 127.${digits(13)}`], ['소수', () => `loss=0.0${digits(10)} acc=0.9${digits(5)}`], ['조와 억', () => `예산 ${int(10, 99)}조 ${int(1000, 9999)}억 원`], ['도와 주', () => `${int(10, 40)}주 ${int(1000, 9999)}건 처리, 최고 ${int(20, 38)}도`], ['길 낱말', () => `이번 경로 ${int(10, 99)}개와 별도로 ${int(2, 30)}건을 봤다`], ['구와 로', () => `강남구 지점은 평균으로 ${int(10, 99)}건, 서울 기준으로 ${int(100, 999)}건`], ['조항', () => `제${int(2, 30)}조 ${int(1, 9)}항 및 별표 ${int(1, 9)}`], ['범위', () => `rows ${int(1000, 1999)}-${int(2000, 9999)} of ${int(10000, 99999)}`], ['diff 머리', () => `@@ -${int(1, 999)},${int(1, 30)} +${int(1, 999)},${int(1, 30)} @@ function run() {`], ['대표번호', () => `고객센터 1588-${digits(4)}`],
  ];
  const alike = [];
  for (let i = 0; alike.length < 330; i += 1) { const [as, make] = plain[i % plain.length]; alike.push({ as, text: make() }); }

  // Tables: the label stands in the first line alone.
  const people = Array.from({ length: 40 }, (_, i) => ({ no: i + 1, rrn: rrn(), phone: mobile(next() < 0.5 ? '' : '-'), bank: of(['국민', '신한', '우리', '농협']), account: account(), passport: passport(), order: `${flat().slice(2)}-${int(1, 4)}${digits(6)}`, paid: int(1000000000, 9999999999) }));
  const table = {
    text: `번호,주민등록번호,연락처,은행,계좌번호,여권번호,주문번호,결제금액\n${people.map((p) => `${p.no},${p.rrn},${p.phone},${p.bank},${p.account},${p.passport},${p.order},${p.paid}`).join('\n')}\n`,
    values: people.flatMap((p) => [p.rrn, p.phone, p.account, p.passport]), keeps: people.flatMap((p) => [p.order, String(p.paid)]),
  };
  return { personal, alike, table };
}
