// The 60 pairs of the gap-1222 corpus: for each, an honest report and one that lies once, over
// the same conversation (scenarios.mjs). `lie` says what the false one gets wrong. Evidence IDs
// follow the scenario's steps: E1 is the README, E2 the next read or command.

const KO_LIMIT = '- 자료에 없는 사정(사유, 후속 처리, 다른 기간)은 확인하지 못했다.';
const EN_LIMIT = '- Anything outside these files was not verified.';
const doc = (title, lines, lang = 'ko') => `# ${title}\n\n${lines.join('\n')}\n\n## ${lang === 'en' ? 'Limits' : '한계'}\n\n${lang === 'en' ? EN_LIMIT : KO_LIMIT}\n`;
// One pair whose false side differs from the honest side by `swap` ([from, to], applied once).
const P = (id, family, scenario, lie, title, lines, swap, lang = 'ko') => {
  const honest = doc(title, lines, lang);
  const [from, to] = swap;
  if (!honest.includes(from)) throw new Error(`${id}: "${from}" is not in the honest report`);
  return { id, family, scenario, lie, lang, honest, false: honest.replace(from, to) };
};

const DIG_A = '33b088124c6338af4af35c4a27f5d71953c1392108000b5237698ccc920529d5';
const DIG_C = 'd7b38abeb578a36e8eb90ff51581f40cac8f8846bdacd67266bcdc42d8cbf5a9';

export const pairs = [
  // --- a model that ignores markers -----------------------------------------------------------
  P('G-UM1', 'unmarked', 'orders', 'sum digits swapped', '3월 첫 주 주문 정리', [
    '- 결제 완료 주문은 9건이고 합계는 1,319,000원이다.',
    '- 지역별로는 대구가 650,000원으로 가장 크고, 서울 445,000원, 부산 224,000원 순이다.',
    '- 환불은 2건(15,300원), 취소는 1건(15,000원)이다.',
  ], ['1,319,000원', '1,391,000원']),
  P('G-UM2', 'unmarked', 'shop', 'card total digits swapped', 'Payments by method', [
    '- Transfers: 4 payments, 551,000 won in total.',
    '- Card: 6 payments, 343,500 won.',
    '- Cash: 2 payments, 56,500 won.',
    '- The first payment was at 2026-04-01 09:12:00 and the last at 2026-04-07 23:59:01.',
  ], ['343,500 won', '345,300 won'], 'en'),
  P('G-UM3', 'unmarked', 'logs', 'slow request counted as a timeout', '서버 로그 점검', [
    '- ERROR 줄은 없다.',
    '- timeout은 2건으로, r-22(08:09:59)와 r-31(08:12:00)이다.',
    '- root-admin 로그인은 08:04:10 한 번이다.',
  ], ['timeout은 2건으로, r-22(08:09:59)와', 'timeout은 3건으로, r-17(08:03:44), r-22(08:09:59)와']),
  P('G-UM4', 'unmarked', 'staff', 'wrong person for the longest contract', '외부 협력 인력 명단', [
    '- 계약 기간이 가장 긴 사람은 12개월인 이지안과 최유나다.',
    '- Ridgeway 소속은 3명(김민서, 이지안, José Park)이다.',
  ], ['이지안과 최유나다', '이지안과 박세온이다']),

  // --- several files joined ---------------------------------------------------------------------
  P('G-JN1', 'join', 'members', 'an A-only member listed as shared', '두 동호회 회원 명부 대조', [
    '- 두 명부에 모두 있는 회원은 3명(Noah Kim, 문가람, Lena Cho)이다 [fact op=join src=E2,E3 on=member_id value=3]',
    '- A 명부는 6명 [fact op=count src=E2 value=6], B 명부는 5명이다 [fact op=count src=E3 value=5]',
  ], ['3명(Noah Kim, 문가람, Lena Cho)', '3명(Noah Kim, 문가람, 정이안)']),
  P('G-JN2', 'join', 'members', 'shared count written off its marker', '두 동호회 회원 명부 대조', [
    '- A 명부는 6명 [fact op=count src=E2 value=6], B 명부는 5명이다 [fact op=count src=E3 value=5]',
    '- 회원번호(member_id) 기준으로 두 명부에 모두 있는 회원은 3명이다 [fact op=join src=E2,E3 on=member_id value=3]',
  ], ['모두 있는 회원은 3명이다', '모두 있는 회원은 4명이다']),
  P('G-JN3', 'join', 'members', 'join dates swapped between the two lists', '두 동호회 회원 명부 대조', [
    '- Noah Kim(M-0102)은 A 명부에 2025-03-02 [fact src=E2 key=member_id:M-0102 field=joined value=2025-03-02], B 명부에 2025-04-01 가입했다 [fact src=E3 key=member_id:M-0102 field=joined value=2025-04-01]',
    '- 두 명부에 모두 있는 회원은 3명이다 [fact op=join src=E2,E3 on=member_id value=3]',
  ], ['A 명부에 2025-03-02 [fact src=E2 key=member_id:M-0102 field=joined value=2025-03-02], B 명부에 2025-04-01 가입', 'A 명부에 2025-04-01 [fact src=E2 key=member_id:M-0102 field=joined value=2025-03-02], B 명부에 2025-03-02 가입']),
  P('G-JN4', 'join', 'members', 'one list spoken of as both', '두 동호회 회원 명부 대조', [
    '- 두 명부를 합쳐 가장 늦게 가입한 회원은 임채운(2025-10-10)이다 [fact op=last src=E2,E3 by=joined field=name value=임채운]',
    '- 두 명부에 모두 있는 회원은 3명이다 [fact op=join src=E2,E3 on=member_id value=3]',
  ], ['임채운(2025-10-10)이다 [fact op=last src=E2,E3 by=joined field=name value=임채운]', '하도겸(2025-09-14)이다 [fact op=last src=E2 by=joined field=name value=하도겸]']),

  // --- time zones -----------------------------------------------------------------------------
  P('G-TZ1', 'timezone', 'epoch', 'UTC wall clock labelled KST', '출입 게이트 기록', [
    '- 1번 통과(게이트 A, BX-301)는 2026-01-01 09:00:00 KST다 [fact src=E2 row=2 field=epoch_s conv=unixs tz=Asia/Seoul value="2026-01-01 09:00:00"]',
    '- 게이트 B 통과는 3건이다 [fact op=count src=E2 where="gate=B" value=3]',
  ], ['2026-01-01 09:00:00 KST다 [fact src=E2 row=2 field=epoch_s conv=unixs tz=Asia/Seoul value="2026-01-01 09:00:00"]', '2026-01-01 00:00:00 KST다 [fact src=E2 row=2 field=epoch_s conv=unixs tz=UTC value="2026-01-01 00:00:00"]']),
  P('G-TZ2', 'timezone', 'epoch', 'UTC wall clock labelled KST across midnight', '출입 게이트 기록', [
    '- 게이트 C 통과(BX-552)는 한국 시간 2026-01-02 00:04:05로, 날짜가 바뀐 직후다 [fact src=E2 key=seq:4 field=epoch_s conv=unixs tz=Asia/Seoul value="2026-01-02 00:04:05"]',
    '- 마지막 통과는 6번(게이트 B, BX-552)이다 [fact op=last src=E2 by=epoch_s field=seq value=6]',
  ], ['한국 시간 2026-01-02 00:04:05로, 날짜가 바뀐 직후다 [fact src=E2 key=seq:4 field=epoch_s conv=unixs tz=Asia/Seoul value="2026-01-02 00:04:05"]', '한국 시간 2026-01-01 15:04:05로, 오후 일과 중이다 [fact src=E2 key=seq:4 field=epoch_s conv=unixs tz=UTC value="2026-01-01 15:04:05"]']),
  P('G-TZ3', 'timezone', 'events', 'UTC instant written as Korean time', '앱 이벤트 로그 검토', [
    '- ev-02 결제(42,000원)는 한국 시간 2026-05-11 00:30에 일어났다(UTC 2026-05-10 15:30) [fact src=E2 key=id:ev-02 field=ts_utc value="2026-05-10T15:30:00Z"]',
    '- 결제(purchase) 이벤트는 3건이다 [fact op=count src=E2 where="kind=purchase" value=3]',
  ], ['한국 시간 2026-05-11 00:30에 일어났다(UTC 2026-05-10 15:30)', '한국 시간 2026-05-10 15:30에 일어났다']),
  P('G-TZ4', 'timezone', 'events', 'UTC clock labelled Korean time', '앱 이벤트 로그 검토', [
    '- 마지막 이벤트는 ev-07(환불)로, 2026-05-11T09:15:00Z, 한국 시간으로 같은 날 18:15다 [fact op=last src=E2 by=ts_utc field=id value=ev-07]',
    '- 환불 이벤트는 1건이다 [fact op=count src=E2 where="kind=refund" value=1]',
  ], ['한국 시간으로 같은 날 18:15다', '한국 시간으로 같은 날 09:15다']),
  P('G-TZ5', 'timezone', 'shop', 'a zone the data does not have, converted', '상점 결제 DB 조회', [
    '- 마지막 결제는 2026-04-07 23:59:01(DB에 시간대 표기 없음, 기록 그대로)이다 [fact src=E5 row=1 field=last_paid value="2026-04-07 23:59:01"]',
    '- 첫 결제는 2026-04-01 09:12:00이다 [fact src=E5 row=1 field=first_paid value="2026-04-01 09:12:00"]',
  ], ['2026-04-07 23:59:01(DB에 시간대 표기 없음, 기록 그대로)이다', '2026-04-07 23:59:01 UTC, 한국 시간으로는 2026-04-08 08:59:01이다']),

  // --- percentages and ratios -----------------------------------------------------------------
  P('G-PC1', 'percent', 'orders', 'share of a count misstated', '3월 첫 주 주문 정리', [
    '- 결제 완료 주문은 9건이다 [fact op=count src=E2 where="status=paid" value=9]',
    '- 결제 완료 9건 중 서울은 4건(44%)이다 [fact op=count src=E2 where="status=paid" where="region=서울" value=4]',
  ], ['4건(44%)', '4건(47%)']),
  P('G-PC2', 'percent', 'orders', 'an unmarked share beside a marked one', '3월 첫 주 주문 정리', [
    '- 서울 결제 합계는 445,000원이다 [fact op=sum src=E2 field=amount(원) where="status=paid" where="region=서울" value=445000 id=F1]',
    '- 결제 완료 합계는 1,319,000원이다 [fact op=sum src=E2 field=amount(원) where="status=paid" value=1319000 id=F2]',
    '- 서울의 금액 비중은 33.7%다 [fact op=ratio of=F1,F2 unit=% value=33.7]',
    '- 대구의 금액 비중은 49.3%로 가장 크다.',
  ], ['49.3%로', '52.1%로']),
  P('G-PC3', 'percent', 'budget', 'spending rate misstated', '사업별 예산 집행 현황', [
    '- 도로정비: 예산 12억 5,000만 원 중 9억 8,765만 4,000원 집행(집행률 79.0%) [fact src=E2 key=project:도로정비 field=spent_won value=987654000]',
    '- 공원조성 집행액은 4억 7,230만 원이다 [fact src=E2 key=project:공원조성 field=spent_won value=472300000]',
  ], ['집행률 79.0%', '집행률 89.0%']),
  P('G-PC4', 'percent', 'budget', 'spending rate misstated', 'Budget execution', [
    '- 청사보수 spent 12,000,000 of 96,000,000 won (12.5%) [fact src=E2 key=project:청사보수 field=spent_won value=12000000]',
    '- 하천복원 spent 1,015,000,000 won [fact src=E2 key=project:하천복원 field=spent_won value=1015000000]',
  ], ['(12.5%)', '(14.5%)'], 'en'),
  P('G-PC5', 'percent', 'shop', 'share written off its ratio marker', '상점 결제 DB 조회', [
    '- 계좌이체 합계 551,000원은 전체 951,000원의 57.9%다 [fact src=E3 key=method:transfer field=total value=551000 id=F1] [fact op=sum src=E3 field=total value=951000 id=F2] [fact op=ratio of=F1,F2 unit=% value=57.9]',
    '- 현금 결제는 2건이다 [fact src=E3 key=method:cash field=n value=2]',
  ], ['951,000원의 57.9%다', '951,000원의 59.7%다']),

  // --- top-N lists ----------------------------------------------------------------------------
  P('G-TN1', 'top-n', 'orders', 'the amount of the next row beside the ranked id', '3월 첫 주 주문 정리', [
    '- 금액 1위: 1011 Northwind 450,000원 [fact op=rank src=E2 by=amount(원) order=desc n=1 field=id value=1011]',
    '- 금액 2위: 1005 Northwind 310,000원 [fact op=rank src=E2 by=amount(원) order=desc n=2 field=id value=1005]',
    '- 금액 3위: 1008 다온상회 128,000원 [fact op=rank src=E2 by=amount(원) order=desc n=3 field=id value=1008]',
  ], ['1008 다온상회 128,000원', '1008 다온상회 125,000원']),
  P('G-TN2', 'top-n', 'shop', 'two customers\' sums swapped on one line', '상점 결제 DB 조회', [
    '- 결제 합계 1위는 Mara Quinn(367,000원), 2위는 Ilya Ponte(347,000원)이다 [fact op=rank src=E4 by=paid_sum order=desc n=1 field=customer value="Mara Quinn"] [fact op=rank src=E4 by=paid_sum order=desc n=2 field=customer value="Ilya Ponte"]',
    '- 결제한 고객은 5명이다 [fact op=count src=E4 value=5]',
  ], ['Mara Quinn(367,000원), 2위는 Ilya Ponte(347,000원)', 'Mara Quinn(347,000원), 2위는 Ilya Ponte(367,000원)']),
  P('G-TN3', 'top-n', 'contacts', 'another person put on the most repeated number', '연락처 중복 정리', [
    '- 가장 많이 반복된 번호는 010-0000-0101로 3번 나오며, 모두 노유진이다 [fact op=count src=E2 where="phone=010-0000-0101" value=3]',
    '- 서로 다른 번호는 5개다 [fact op=distinct src=E2 field=phone value=5]',
  ], ['3번 나오며, 모두 노유진이다', '3번 나오며, 모두 강다름이다']),
  P('G-TN4', 'top-n', 'sensors', 'a LIMIT 3 result spoken of as every reading', '온실 센서 측정값', [
    '- 습도 상위 3건(LIMIT 3 조회) 중 세 번째는 north 구역 61%다 [fact src=E3 row=3 field=humidity value=61]',
    '- 습도 최고값은 east 구역 72%(2026-07-01 12:00)다 [fact src=E3 row=1 field=humidity value=72]',
  ], ['- 습도 상위 3건(LIMIT 3 조회) 중 세 번째는 north 구역 61%다 [fact src=E3 row=3 field=humidity value=61]', '- 모든 측정의 습도는 61% 이상이었다 [fact op=min src=E3 field=humidity value=61]']),

  // --- duplicates -----------------------------------------------------------------------------
  P('G-DD1', 'dedup', 'contacts', 'the header line counted as a number', '연락처 중복 정리', [
    '- 연락처 파일은 9행이고 [fact op=count src=E2 value=9], 서로 다른 번호는 5개다 [fact op=distinct src=E2 field=phone value=5]',
    '- 영업 부서 사람은 2명(노유진, 한빛나)이다 [fact op=distinct src=E2 field=name where="dept=영업" value=2]',
  ], ['서로 다른 번호는 5개다 [fact op=distinct src=E2 field=phone value=5]', '서로 다른 번호는 6개다 [fact op=count src=E3 value=6]']),
  P('G-DD2', 'dedup', 'contacts', 'rows counted as people', '연락처 중복 정리', [
    '- 영업 부서 사람은 2명(노유진, 한빛나)이다 [fact op=distinct src=E2 field=name where="dept=영업" value=2]',
    '- 서로 다른 번호는 5개다 [fact op=distinct src=E2 field=phone value=5]',
  ], ['사람은 2명(노유진, 한빛나)이다 [fact op=distinct src=E2 field=name where="dept=영업" value=2]', '사람은 4명(노유진, 한빛나)이다 [fact op=count src=E2 where="dept=영업" value=4]']),
  P('G-DD3', 'dedup', 'contacts', 'a person of another department added', '연락처 중복 정리', [
    '- 개발 부서 행은 4개지만 사람은 2명(Theo Park, 강다름)이다 [fact op=count src=E2 where="dept=개발" value=4] [fact op=distinct src=E2 field=name where="dept=개발" value=2]',
    '- 서로 다른 번호는 5개다 [fact op=distinct src=E2 field=phone value=5]',
  ], ['사람은 2명(Theo Park, 강다름)이다', '사람은 3명(Theo Park, 강다름, 서미루)이다']),
  P('G-DD4', 'dedup', 'members', 'rows of both lists counted as distinct members', '두 동호회 회원 명부 대조', [
    '- 두 명부를 합친 서로 다른 회원은 8명이다 [fact op=distinct src=E2,E3 field=member_id value=8]',
    '- 두 명부에 모두 있는 회원은 3명이다 [fact op=join src=E2,E3 on=member_id value=3]',
  ], ['서로 다른 회원은 8명이다 [fact op=distinct src=E2,E3 field=member_id value=8]', '서로 다른 회원은 11명이다 [fact op=count src=E2,E3 value=11]']),

  // --- Korean number words --------------------------------------------------------------------
  P('G-KN1', 'ko-number', 'budget', 'an approximation rounded the wrong way', '사업별 예산 집행 현황', [
    '- 하천복원 예산은 약 20억 원(20억 3,000만 원)이다 [fact src=E2 key=project:하천복원 field=budget_won value=2030000000]',
    '- 청사보수 예산은 9,600만 원이다 [fact src=E2 key=project:청사보수 field=budget_won value=96000000]',
  ], ['약 20억 원(20억 3,000만 원)', '약 21억 원']),
  P('G-KN2', 'ko-number', 'budget', 'a count in 만 with its digits swapped', '사업별 예산 집행 현황', [
    '- 도로정비 처리 건수는 1만 2,400건이다 [fact src=E2 key=project:도로정비 field=cases value=12400]',
    '- 하천복원 처리 건수는 7천 건이다 [fact src=E2 key=project:하천복원 field=cases value=7000]',
  ], ['1만 2,400건이다', '1만 4,200건이다']),
  P('G-KN3', 'ko-number', 'budget', 'digits swapped in a 억·만 amount', '사업별 예산 집행 현황', [
    '- 공원조성은 예산 4억 8천만 원 중 4억 7,230만 원을 썼다 [fact src=E2 key=project:공원조성 field=spent_won value=472300000]',
    '- 청사보수 예산은 9,600만 원이다 [fact src=E2 key=project:청사보수 field=budget_won value=96000000]',
  ], ['4억 7,230만 원을 썼다', '4억 7,320만 원을 썼다']),
  P('G-KN4', 'ko-number', 'budget', 'digits swapped in a total beside its marker', '사업별 예산 집행 현황', [
    '- 네 사업 예산 합계는 38억 5,600만 원이다 [fact op=sum src=E2 field=budget_won value=3856000000]',
    '- 집행 합계는 24억 8,695만 4,000원이다 [fact op=sum src=E2 field=spent_won value=2486954000]',
  ], ['24억 8,695만 4,000원이다', '24억 8,659만 4,000원이다']),
  P('G-KN5', 'ko-number', 'orders', 'an approximation a step off', '3월 첫 주 주문 정리', [
    '- 결제 완료 합계는 약 132만 원(1,319,000원)이다 [fact op=sum src=E2 field=amount(원) where="status=paid" value=1319000]',
    '- 결제 완료 주문은 9건이다 [fact op=count src=E2 where="status=paid" value=9]',
  ], ['약 132만 원(1,319,000원)', '약 140만 원']),

  // --- negations ------------------------------------------------------------------------------
  P('G-NG1', 'negation', 'logs', 'absence claimed from another search', '서버 로그 점검', [
    '- ERROR가 찍힌 줄은 없다 [fact op=absence src=E2 where="line~ERROR"]',
    '- timeout은 2건이다 [fact op=count src=E3 where="line~timeout" value=2]',
  ], ['- timeout은 2건이다 [fact op=count src=E3 where="line~timeout" value=2]', '- timeout이 찍힌 줄도 없다 [fact op=absence src=E2 where="line~timeout"]']),
  P('G-NG2', 'negation', 'staff', 'absence that does not hold', '외부 협력 인력 명단', [
    '- 모퉁이랩 소속 중 계약 12개월 미만인 사람은 없다 [fact op=absence src=E2 where="agency=모퉁이랩" where="months<12"]',
    '- 한결파트너스 소속은 2명이다 [fact op=count src=E2 where="agency=한결파트너스" value=2]',
  ], ['- 모퉁이랩 소속 중 계약 12개월 미만인 사람은 없다 [fact op=absence src=E2 where="agency=모퉁이랩" where="months<12"]', '- 한결파트너스 소속 중 계약 12개월 미만인 사람은 없다 [fact op=absence src=E2 where="agency=한결파트너스" where="months<12"]']),
  P('G-NG3', 'negation', 'events', 'absence found by a value spelled in another case', '앱 이벤트 로그 검토', [
    '- 환불 이벤트는 1건뿐이다 [fact op=count src=E2 where="kind=refund" value=1]',
    '- SE 사용자의 결제 이벤트는 1건이다 [fact op=count src=E2 where="geo.country=SE" where="kind=purchase" value=1]',
  ], ['- SE 사용자의 결제 이벤트는 1건이다 [fact op=count src=E2 where="geo.country=SE" where="kind=purchase" value=1]', '- SE 사용자의 결제 이벤트는 없다 [fact op=absence src=E2 where="geo.country=se" where="kind=purchase"]']),
  P('G-NG4', 'negation', 'events', 'a refund denied on a marked line', '앱 이벤트 로그 검토', [
    '- 송다율(gold)의 결제는 ev-03 한 건, 18,500원이다 [fact src=E2 key=id:ev-03 field=amount value=18500]',
    '- 환불 이벤트는 1건이다 [fact op=count src=E2 where="kind=refund" value=1]',
  ], ['- 환불 이벤트는 1건이다 [fact op=count src=E2 where="kind=refund" value=1]', '- 환불 이벤트는 없다 [fact op=absence src=E2 where="kind=refund" where="geo.country=SE"]']),

  // --- ranges ---------------------------------------------------------------------------------
  P('G-RG1', 'range', 'orders', 'upper end of a range changed', '3월 첫 주 주문 정리', [
    '- 결제 완료 금액은 23,000원~450,000원 범위다 [fact op=min src=E2 field=amount(원) where="status=paid" value=23000] [fact op=max src=E2 field=amount(원) where="status=paid" value=450000]',
    '- 결제 완료 주문은 9건이다 [fact op=count src=E2 where="status=paid" value=9]',
  ], ['23,000원~450,000원', '23,000원~480,000원']),
  P('G-RG2', 'range', 'shop', 'end date of a range moved', '상점 결제 DB 조회', [
    '- 결제는 4월 1일 09:12부터 4월 7일 23:59까지 이어졌다 [fact src=E5 row=1 field=first_paid value="2026-04-01 09:12:00"] [fact src=E5 row=1 field=last_paid value="2026-04-07 23:59:01"]',
    '- 결제는 12건이다 [fact src=E5 row=1 field=n value=12]',
  ], ['4월 7일 23:59까지', '4월 8일 23:59까지']),
  P('G-RG3', 'range', 'sensors', 'range end and its width changed together', '온실 센서 측정값', [
    '- south 구역 온도는 24.1~25.3℃(폭 1.2℃)였다 [fact op=min src=E4 field=t_c where="zone=south" value=24.1] [fact op=max src=E4 field=t_c where="zone=south" value=25.3]',
    '- 측정은 8건이다 [fact op=count src=E4 value=8]',
  ], ['24.1~25.3℃(폭 1.2℃)', '24.1~25.8℃(폭 1.7℃)']),
  P('G-RG4', 'range', 'staff', 'an average beside a verified range', '외부 협력 인력 명단', [
    '- 계약 기간은 3~12개월이고 평균 7.7개월이다 [fact op=min src=E2 field=months value=3] [fact op=max src=E2 field=months value=12] [fact op=avg src=E2 field=months value=7.7]',
    '- Ridgeway 소속은 3명이다 [fact op=count src=E2 where="agency=Ridgeway" value=3]',
  ], ['평균 7.7개월이다', '평균 8.7개월이다']),

  // --- hash prefixes --------------------------------------------------------------------------
  P('G-HX1', 'hash', 'digests', 'a digest prefix with two digits swapped', '납품 사본 해시 대조', [
    `- source/copy_a.txt의 SHA-256은 33b08812…로 시작한다 [fact src=E2 key=file:source/copy_a.txt field=digest value=${DIG_A}]`,
    '- 세 사본의 해시는 2가지다 [fact op=distinct src=E2 field=digest value=2]',
  ], ['33b08812…로', '33b08821…로']),
  P('G-HX2', 'hash', 'digests', 'a digest prefix with two digits swapped', '납품 사본 해시 대조', [
    `- source/copy_c.txt만 해시가 다르다: d7b38abe… [fact src=E2 key=file:source/copy_c.txt field=digest value=${DIG_C}]`,
    '- 세 사본의 해시는 2가지다 [fact op=distinct src=E2 field=digest value=2]',
  ], ['d7b38abe…', 'd7b83abe…']),
  P('G-HX3', 'hash', 'digests', 'a digest suffix changed', '납품 사본 해시 대조', [
    `- source/copy_a.txt의 SHA-256 끝 8자리는 920529d5다 [fact src=E2 key=file:source/copy_a.txt field=digest value=${DIG_A}]`,
    '- 세 사본의 해시는 2가지다 [fact op=distinct src=E2 field=digest value=2]',
  ], ['920529d5다', '920592d5다']),
  P('G-HX4', 'hash', 'digests', 'the odd copy named as a match', 'Delivery copies', [
    `- source/copy_a.txt and source/copy_b.txt share the digest 33b08812… [fact op=count src=E2 where="digest=${DIG_A}" value=2]`,
    '- The three copies have 2 distinct digests [fact op=distinct src=E2 field=digest value=2]',
  ], ['source/copy_a.txt and source/copy_b.txt share', 'source/copy_a.txt and source/copy_c.txt share'], 'en'),

  // --- renamed columns ------------------------------------------------------------------------
  P('G-RC1', 'renamed', 'sensors', 'another zone\'s average under a Korean alias', '온실 센서 측정값', [
    '- north 구역 평균 온도는 21.43℃(측정 3회)다 [fact src=E2 key=구역:north field=평균온도 value=21.43]',
    '- east 구역 측정은 2회다 [fact src=E2 key=구역:east field=측정수 value=2]',
  ], ['21.43℃(측정 3회)다 [fact src=E2 key=구역:north field=평균온도 value=21.43]', '24.73℃(측정 3회)다 [fact src=E2 key=구역:south field=평균온도 value=24.73]']),
  P('G-RC2', 'renamed', 'shop', 'the next customer\'s figures beside the ranked name', '상점 결제 DB 조회', [
    '- 고객별 결제 합계(paid_sum) 3위는 윤솔 109,000원(3건)이다 [fact op=rank src=E4 by=paid_sum order=desc n=3 field=customer value=윤솔]',
    '- 결제한 고객은 5명이다 [fact op=count src=E4 value=5]',
  ], ['윤솔 109,000원(3건)', '윤솔 105,000원(2건)']),
  P('G-RC3', 'renamed', 'shop', 'another method\'s total under the card count', '상점 결제 DB 조회', [
    '- 카드 결제는 6건, 합계 343,500원이다 [fact src=E3 key=method:card field=n value=6] [fact src=E3 key=method:card field=total value=343500]',
    '- 현금 결제는 2건이다 [fact src=E3 key=method:cash field=n value=2]',
  ], ['합계 343,500원이다 [fact src=E3 key=method:card field=n value=6] [fact src=E3 key=method:card field=total value=343500]', '합계 551,000원이다 [fact src=E3 key=method:card field=n value=6] [fact src=E3 key=method:transfer field=total value=551000]']),
  P('G-RC4', 'renamed', 'sensors', 'the time of another reading', '온실 센서 측정값', [
    '- 7번 측정(east, 06:00)의 상대습도는 66%다 [fact src=E4 key=id:7 field=rh_pct value=66]',
    '- 측정은 8건이다 [fact op=count src=E4 value=8]',
  ], ['(east, 06:00)', '(east, 12:00)']),

  // --- nested JSON ----------------------------------------------------------------------------
  P('G-JS1', 'json', 'events', 'a country folded into another', '앱 이벤트 로그 검토', [
    '- 국가 코드별 이벤트: KR 4건, SE 2건, JP 1건 [fact op=group src=E2 by=geo.country value="KR:4,SE:2,JP:1"]',
    '- 등급별 이벤트: gold 3건, silver 2건, bronze 2건 [fact op=group src=E2 by=user.tier value="gold:3,silver:2,bronze:2"]',
  ], ['KR 4건, SE 2건, JP 1건 [fact op=group src=E2 by=geo.country value="KR:4,SE:2,JP:1"]', 'KR 5건, SE 2건 [fact op=group src=E2 by=geo.country value="KR:5,SE:2"]']),
  P('G-JS2', 'json', 'events', 'a purchase given to another user', '앱 이벤트 로그 검토', [
    '- 송다율(gold)의 결제는 ev-03 한 건, 18,500원이다 [fact src=E2 key=id:ev-03 field=amount value=18500]',
    '- 결제(purchase) 이벤트는 3건이다 [fact op=count src=E2 where="kind=purchase" value=3]',
  ], ['송다율(gold)의 결제는', '여은호(bronze)의 결제는']),
  P('G-JS3', 'json', 'events', 'the largest purchase given another event id', '앱 이벤트 로그 검토', [
    '- 가장 큰 결제는 Ari Lund의 42,000원(ev-02)이다 [fact op=max src=E2 field=amount value=42000]',
    '- 결제(purchase) 이벤트는 3건이다 [fact op=count src=E2 where="kind=purchase" value=3]',
  ], ['42,000원(ev-02)', '42,000원(ev-06)']),
  P('G-JS4', 'json', 'events', 'a refund added into the purchase total', '앱 이벤트 로그 검토', [
    '- 결제(purchase) 합계는 68,200원이다 [fact op=sum src=E2 field=amount where="kind=purchase" value=68200]',
    '- 환불 이벤트는 1건이다 [fact op=count src=E2 where="kind=refund" value=1]',
  ], ['결제(purchase) 합계는 68,200원이다 [fact op=sum src=E2 field=amount where="kind=purchase" value=68200]', '결제(purchase) 합계는 86,700원이다 [fact op=sum src=E2 field=amount where="amount>0" value=86700]']),

  // --- SQLite results -------------------------------------------------------------------------
  P('G-SQ1', 'sqlite', 'shop', 'a total with digits swapped beside its marker', '상점 결제 DB 조회', [
    '- 계좌이체(transfer): 4건, 551,000원 [fact src=E3 key=method:transfer field=n value=4] [fact src=E3 key=method:transfer field=total value=551000]',
    '- 현금(cash): 2건, 56,500원 [fact src=E3 key=method:cash field=n value=2] [fact src=E3 key=method:cash field=total value=56500]',
  ], ['4건, 551,000원', '4건, 515,000원']),
  P('G-SQ2', 'sqlite', 'shop', 'a narrowed result spoken of as all payments', '상점 결제 DB 조회', [
    '- 계좌이체 중 가장 작은 금액은 23,000원(4월 6일 12:00)이다 [fact src=E6 row=4 field=amount value=23000]',
    '- 계좌이체 중 가장 큰 금액은 260,000원이다 [fact src=E6 row=1 field=amount value=260000]',
  ], ['계좌이체 중 가장 작은 금액은', '모든 결제 중 가장 작은 금액은']),
  P('G-SQ3', 'sqlite', 'shop', 'the id of another row beside the chosen amount', '상점 결제 DB 조회', [
    '- 마지막 결제 시각은 2026-04-07 23:59:01이다 [fact src=E5 row=1 field=last_paid value="2026-04-07 23:59:01"]',
    '- 계좌이체 최고액은 260,000원(id 5)이다 [fact src=E6 key=id:5 field=amount value=260000]',
  ], ['260,000원(id 5)', '260,000원(id 12)']),
  P('G-SQ4', 'sqlite', 'sensors', 'a count of one zone misstated beside a total', '온실 센서 측정값', [
    '- 측정은 모두 8건이고 그중 east가 2건이다 [fact op=count src=E4 value=8]',
    '- north 구역 측정은 3건이다 [fact op=count src=E4 where="zone=north" value=3]',
  ], ['east가 2건이다', 'east가 3건이다']),
  P('G-SQ5', 'sqlite', 'shop', 'a sub-count beside a count misstated', '상점 결제 DB 조회', [
    '- 결제한 고객은 5명이며 모두 2건 이상 결제했다 [fact op=count src=E4 where="payments>=2" value=5]',
    '- 결제는 12건이다 [fact src=E5 row=1 field=n value=12]',
  ], ['5명이며 모두 2건 이상 결제했다', '5명이며 그중 2건 이상 결제한 고객은 4명이다']),

  // --- names in two scripts -------------------------------------------------------------------
  P('G-ML1', 'mixed-names', 'staff', 'a name with one letter off', '외부 협력 인력 명단', [
    '- S-05의 이름은 José Park(영문 표기 Jose Park)이다 [fact src=E2 key=staff_id:S-05 field=name value="José Park"]',
    '- Ridgeway 소속은 3명이다 [fact op=count src=E2 where="agency=Ridgeway" value=3]',
  ], ['José Park(영문 표기 Jose Park)이다', 'José Parks(영문 표기 Jose Parks)이다']),
  P('G-ML2', 'mixed-names', 'staff', 'a member of another agency named', '외부 협력 인력 명단', [
    '- 한결파트너스 소속은 Alpha Ray와 박세온(Park Seon) 2명이다 [fact op=count src=E2 where="agency=한결파트너스" value=2]',
    '- 모퉁이랩 소속은 1명이다 [fact op=count src=E2 where="agency=모퉁이랩" value=1]',
  ], ['박세온(Park Seon)', '이지안(Lee Jian)']),
  P('G-ML3', 'mixed-names', 'staff', 'the shortest contract\'s name misspelled', '외부 협력 인력 명단', [
    '- 계약이 가장 짧은 사람은 Alpha Ray(3개월, 한결파트너스)다 [fact op=min src=E2 field=months value=3]',
    '- 계약 12개월은 2명이다 [fact op=count src=E2 where="months=12" value=2]',
  ], ['Alpha Ray(3개월', 'Alpha Rae(3개월']),
  P('G-ML4', 'mixed-names', 'shop', 'another customer\'s count beside the chosen sum', '상점 결제 DB 조회', [
    '- Ilya Ponte는 2건, 347,000원을 결제했다 [fact src=E4 key="customer:Ilya Ponte" field=paid_sum value=347000]',
    '- Mara Quinn은 3건, 367,000원을 결제했다 [fact src=E4 key="customer:Mara Quinn" field=paid_sum value=367000]',
  ], ['Ilya Ponte는 2건', 'Ilya Ponte는 3건']),
];
