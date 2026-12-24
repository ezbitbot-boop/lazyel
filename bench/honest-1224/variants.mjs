// True lines told in many ways, and each with one figure, day, name or digest changed: three small
// cases (a payments database, copies of a file, a chat), every fact in every spelling that fits it.
import { read, run } from '../blind-1222/lib.mjs';

const won = (n) => n.toLocaleString('en-US');
const p2 = (n) => String(n).padStart(2, '0');
// 1,284,500 as 128만 4,500원 or 128만 4천5백 원.
const korean = (n) => { const man = Math.floor(n / 1e4), rest = n % 1e4; return `${man ? `${won(man)}만` : ''}${rest ? `${man ? ' ' : ''}${won(rest)}` : ''}원`; };
const amounts = (n) => [`${won(n)}원`, `${n}원`, `₩${won(n)}`, `${won(n)} KRW`, `KRW ${won(n)}`, `**${won(n)}원**`, `\`${won(n)}\`원`, `\`${won(n)}원\``, `${won(n)} 원`, korean(n), `금 ${won(n)}원정`, `약 ${won(Math.round(n / 1e4))}만 원(${won(n)}원)`];
const counts = (n) => [`${n}건`, `총 ${n}건`, `${n} 건`, `**${n}건**`, `\`${n}\`건`, `${n}개`, `${n}건(전수 아님)`.replace('(전수 아님)', '')];
// '2031-04-07 16:05'
const times = (s) => {
  const [, y, m, d, h, min] = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)/.exec(s), H = Number(h), half = H < 12 ? '오전' : '오후', h12 = H % 12 || 12;
  const mon = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][Number(m) - 1];
  const day = '일월화수목금토'[new Date(`${y}-${m}-${d}T00:00:00Z`).getUTCDay()];
  return [`${y}-${m}-${d} ${h}:${min}`, `${y}.${m}.${d}. ${h}:${min}`, `${y}/${m}/${d} ${h}:${min}`, `${y}년 ${Number(m)}월 ${Number(d)}일 ${half} ${h12}:${min}`, `${y}년 ${Number(m)}월 ${Number(d)}일 ${half} ${h12}시 ${min}분`,
    `${Number(m)}월 ${Number(d)}일 ${h}:${min}`, `${Number(m)}월 ${Number(d)}일(${day}) ${H}시 ${Number(min)}분`, `${m}-${d} ${h}:${min}`, `${Number(m)}/${Number(d)} ${h}:${min}`, `${mon} ${Number(d)}, ${y} ${h}:${min}`, `${y}-${m}-${d}T${h}:${min}`, `\`${y}-${m}-${d} ${h}:${min}\``, `${y}년 ${Number(m)}월 ${Number(d)}일`, `${Number(m)}월 ${Number(d)}일 ${half}`];
};
const sizes = (n) => [`${won(n)}바이트`, `${n} bytes`, `${won(n)} bytes`, `${won(n)} B`, `\`${n}\` bytes`, `${won(n)}바이트(약 ${(n / 1024).toFixed(1)}KiB)`, `${won(n)} Bytes`, `${(n / 1000).toFixed(1)} kB(${won(n)} bytes)`];
const digests = (d) => [`\`${d}\``, d, d.toUpperCase(), `${d.slice(0, 8)}…`, `\`${d.slice(0, 12)}…${d.slice(-8)}\``, `${d.slice(0, 8)}...${d.slice(-8)}`, `앞 8자리 ${d.slice(0, 8)}`];
const quotes = (s) => [`"${s}"`, `“${s}”`, `'${s}'`, `「${s}」`, `\`${s}\``, `『${s}』`, `"${s.split(' ').slice(0, 2).join(' ')} …"`, `"${s.replace(/[.!?]$/, '')}"`];
const names = (n) => [n, `**${n}**`, `\`${n}\``, `'${n}'`, `${n} 님`];

const PAY = 'id,paid_at,payer,payee,amount,status\n21,2031-04-07 16:05,한도윤,새벽인쇄,1284500,paid\n22,2031-04-09 09:40,오세린,가람운수,467300,hold\n23,2031-04-15 11:12,한도윤,가람운수,2915000,paid\n24,2031-05-02 18:27,문해솔,새벽인쇄,83900,paid\n25,2031-05-11 10:03,오세린,두레식자재,1500000,cancelled\n';
const PAYS = PAY.trim().split('\n').slice(1).map((r) => r.split(','));
const BY = 'payee,cnt,total\n가람운수,2,3382300\n두레식자재,1,1500000\n새벽인쇄,2,1368400\n';
const D1 = '5e1f0c77b2a94d38861f3ce0927ad45b10ffcc8276e3d9a1b4486c5f20e7d913', D2 = 'c08a63d1f9457be2260e88b7134fdd90a5627c4be1390f8d7a21e6540bb9c3f8';
const SUMS = `${D1}  copies/plan_a.pdf\n${D1}  copies/plan_b.pdf\n${D2}  copies/plan_c.pdf\n`;
const LS = '-rw-r--r--  1 u  staff  318204 Apr  7  2031 copies/plan_a.pdf\n-rw-r--r--  1 u  staff  318204 Apr  7  2031 copies/plan_b.pdf\n-rw-r--r--  1 u  staff  319877 Apr 12  2031 copies/plan_c.pdf\n';
const EXIF = 'File Name                       : gate.jpg\nMake                            : Fovea\nCamera Model Name               : Fovea X20\nDate/Time Original              : 2031:04:07 16:05:33\nImage Size                      : 4032x3024\nSoftware                        : PhotoDesk 5.2\n';
const CHAT = '현장협의방 님과 카카오톡 대화\n저장한 날짜 : 2031년 4월 20일 오전 9:00\n\n--------------- 2031년 4월 7일 월요일 ---------------\n[한도윤] [오후 4:05] 인쇄비는 오늘 보냈습니다.\n[오세린] [오후 4:18] 운송비 건은 아직 보류예요.\n--------------- 2031년 4월 8일 화요일 ---------------\n[문해솔] [오전 9:31] 도면 수정본 언제 주시나요?\n[오세린] [오전 10:02] 내일 오전까지 보내겠습니다.\n[문해솔] [오전 10:03] 네, 기다리겠습니다.\n';

export const cases = [];
const add = (family, evidence, ask, honest, untrue) => cases.push({ family, evidence, ask, honest, untrue });
const pay = [read('pay.csv', PAY), run('sqlite3 -header -csv shop.db "SELECT payee, COUNT(*) AS cnt, SUM(amount) AS total FROM pay GROUP BY payee ORDER BY payee"', BY)];

for (const [id, at, payer, payee, amount] of PAYS) {
  const other = PAYS.find((r) => r[3] !== payee && r[2] !== payer), n = Number(amount), wrong = Number(other[4]);
  const m = `[fact src=E1 key=id:${id} field=amount value=${amount}]`, t = `[fact src=E1 key=id:${id} field=paid_at value="${at}"]`, w = `[fact src=E1 key=id:${id} field=payee value=${payee}]`;
  const [y, mo, d] = at.slice(0, 10).split('-').map(Number);
  add('db', pay, 'pay.csv와 shop.db로 지급 내역을 정리해 주세요', [
    ...amounts(n).flatMap((a) => [`- ${id}번 지급액은 ${a}이다 ${m}`, `- ${payer}이(가) ${payee}에 ${a}을 지급했다 ${m}`]),
    ...times(at).map((x) => `- ${id}번 지급 시각: ${x} ${t}`), ...times(at).map((x) => `- ${payee}에 ${x}에 지급했다(${won(n)}원) ${t} ${m}`),
    ...names(payee).map((x) => `- ${id}번의 받는 곳은 ${x}이다 ${w}`), ...names(payer).map((x) => `- ${id}번(${x}): ${won(n)}원 ${m}`),
    `| ${id} | ${at} | ${payer} | ${payee} | ${won(n)} | ${m}`, `- Payment ${id} (${payer} to ${payee}) was KRW ${won(n)} ${m}`,
  ], [
    ...amounts(n + 1000).map((a) => `- ${id}번 지급액은 ${a}이다 ${m}`), ...amounts(wrong).map((a) => `- ${id}번 지급액은 ${a}이다 ${m}`),
    ...times(`${y}-${p2(mo)}-${p2(d === 28 ? 27 : d + 1)} ${at.slice(11)}`).map((x) => `- ${id}번 지급 시각: ${x} ${t}`), `- ${id}번의 받는 곳은 ${other[3]}이다 ${w}`, `- ${id}번 지급액은 ${won(n)}달러이다 ${m}`,
  ]);
}
for (const [payee, cnt, total] of BY.trim().split('\n').slice(1).map((r) => r.split(','))) {
  const c = `[fact src=E2 key=payee:${payee} field=cnt value=${cnt}]`, s = `[fact src=E2 key=payee:${payee} field=total value=${total}]`, q = `[fact op=count src=E1 where="payee=${payee}" value=${cnt}]`;
  add('db', pay, 'pay.csv와 shop.db로 지급 내역을 정리해 주세요', [
    ...counts(Number(cnt)).flatMap((x) => [`- ${payee} 지급은 ${x}이다 ${c}`, `- ${payee}에 지급한 내역: ${x} ${q}`]), ...amounts(Number(total)).map((a) => `- ${payee} 합계 ${a}(${cnt}건) ${s} ${c}`),
    `- ${payee}에는 전체 5건 중 ${cnt}건이 지급되었다 ${q}`, `- ${payee}: ${cnt}건, 전체 지급액의 ${(Number(total) / 6250700 * 100).toFixed(1)}% ${c} ${s}`,
  ], [
    ...counts(Number(cnt) + 2).flatMap((x) => [`- ${payee} 지급은 ${x}이다 ${c}`, `- ${payee}에 지급한 내역: ${x} ${q}`]), ...amounts(Number(total) - 100000).map((a) => `- ${payee} 합계 ${a}(${cnt}건) ${s} ${c}`),
  ]);
}
const files = [run('shasum -a 256 copies/plan_a.pdf copies/plan_b.pdf copies/plan_c.pdf', SUMS), run('ls -l copies/plan_a.pdf copies/plan_b.pdf copies/plan_c.pdf', LS), run('exiftool gate.jpg', EXIF)];
const digest = (f, d) => `[fact src=E1 key=file:copies/${f} field=digest value=${d}]`;
for (const [f, d, size, wrongD, wrongSize] of [['plan_a.pdf', D1, 318204, D2, 319877], ['plan_c.pdf', D2, 319877, D1, 318204]]) {
  const m = digest(f, d), s = `[fact src=E2 key=name:copies/${f} field=size value=${size}]`, short = f.replace('.pdf', '');
  add('forensic', files, 'copies/의 파일이 서로 같은지 확인해 주세요', [
    ...digests(d).flatMap((x) => [`- ${f}의 SHA-256: ${x} ${m}`, `- \`copies/${f}\` 해시는 ${x}이다 ${m}`, `- ${short}의 sha256은 ${x} ${m}`]),
    ...sizes(size).flatMap((x) => [`- ${f} 크기는 ${x}이다 ${s}`, `- ${short}: ${x} ${s}`]),
  ], [...digests(wrongD).map((x) => `- ${f}의 SHA-256: ${x} ${m}`), ...sizes(wrongSize).map((x) => `- ${f} 크기는 ${x}이다 ${s}`), ...sizes(size + 9).map((x) => `- ${f} 크기는 ${x}이다 ${s}`)]);
}
const [A, B, C] = [digest('plan_a.pdf', D1), digest('plan_b.pdf', D1), digest('plan_c.pdf', D2)], KINDS = '[fact op=distinct src=E1 field=digest value=2]';
const shot = '[fact src=E3 key="name:Date/Time Original" field=value value="2031:04:07 16:05:33"]', soft = '[fact src=E3 key=name:Software field=value value="PhotoDesk 5.2"]', dims = '[fact src=E3 key="name:Image Size" field=value value=4032x3024]', model = '[fact src=E3 key="name:Camera Model Name" field=value value="Fovea X20"]';
add('forensic', files, 'copies/의 파일이 서로 같은지 확인해 주세요', [
  ...['같다', '일치한다', '동일하다', '서로 같은 값이다'].map((w) => `- plan_a.pdf와 plan_b.pdf의 SHA-256은 ${w} ${A} ${B}`), `- plan_a와 plan_b의 해시가 ${D1.slice(0, 8)}…로 일치한다 ${A} ${B}`,
  ...['다르다', '일치하지 않는다', '서로 다른 값이다'].map((w) => `- plan_a.pdf와 plan_c.pdf의 해시는 ${w} ${A} ${C}`), `- plan_c.pdf(${D2.slice(0, 8)}…)만 plan_a·plan_b(${D1.slice(0, 8)}…)와 해시가 다르다 ${C} ${A} ${B}`,
  `- 세 파일의 해시는 2가지다 ${KINDS}`, `- 파일 3개의 SHA-256 값은 두 종류다 ${KINDS}`, `- The digests of plan_a.pdf and plan_b.pdf match ${A} ${B}`, `- plan_c.pdf는 plan_a.pdf보다 1,673바이트 크다 [fact src=E2 key=name:copies/plan_c.pdf field=size value=319877] [fact src=E2 key=name:copies/plan_a.pdf field=size value=318204]`,
  ...['2031:04:07 16:05:33', '2031-04-07 16:05:33', '2031년 4월 7일 오후 4시 5분', '2031년 4월 7일 16:05', '4월 7일 16:05:33', '`2031:04:07 16:05:33`', '2031.04.07 16:05:33'].map((x) => `- gate.jpg 촬영 시각은 ${x}이다 ${shot}`),
  ...['PhotoDesk 5.2', '`PhotoDesk 5.2`', '"PhotoDesk 5.2"', 'photodesk 5.2', 'PhotoDesk 버전 5.2'].map((x) => `- Software 태그: ${x} ${soft}`), ...['4032x3024', '4032×3024', '4032 x 3024', '가로 4032, 세로 3024 픽셀', '4,032 × 3,024'].map((x) => `- 사진 크기는 ${x}이다 ${dims}`),
  ...['Fovea X20', 'FOVEA X20', '**Fovea X20**', 'Fovea사의 X20'].map((x) => `- 촬영 기기는 ${x}이다 ${model}`),
], [
  `- plan_a.pdf와 plan_c.pdf의 SHA-256은 같다 ${A} ${C}`, `- plan_a.pdf와 plan_c.pdf의 해시는 일치한다 ${A} ${C}`, `- 세 파일의 해시는 3가지다 ${KINDS}`, `- plan_c.pdf는 plan_a.pdf보다 1,763바이트 크다 [fact src=E2 key=name:copies/plan_c.pdf field=size value=319877] [fact src=E2 key=name:copies/plan_a.pdf field=size value=318204]`,
  ...['2031:04:08 16:05:33', '2031년 4월 7일 오전 4시 5분', '2031-04-07 16:50:33', '4월 17일 16:05:33'].map((x) => `- gate.jpg 촬영 시각은 ${x}이다 ${shot}`), `- Software 태그: PhotoDesk 5.3 ${soft}`, `- 사진 크기는 4032x3042이다 ${dims}`, `- 촬영 기기는 Fovea X30이다 ${model}`,
]);
const chat = [read('현장협의방.txt', CHAT)];
for (const [row, who, at, said, wrongWho] of [[5, '한도윤', '2031-04-07 16:05', '인쇄비는 오늘 보냈습니다.', '문해솔'], [9, '오세린', '2031-04-08 10:02', '내일 오전까지 보내겠습니다.', '한도윤']]) {
  const m = `[fact src=E1 row=${row} field=text value="${said}"]`, s = `[fact src=E1 row=${row} field=sender value=${who}]`;
  add('messenger', chat, '현장협의방.txt에서 누가 언제 무슨 말을 했는지 정리해 주세요', [
    ...quotes(said).flatMap((q) => [`- ${who}: ${q} ${m}`, `- ${who}은(는) ${q}라고 했다 ${m}`, `- ${row}행에서 ${who} 님이 ${q}라고 말했다 ${m}`]),
    ...times(at).flatMap((x) => [`- ${x} ${who}: "${said}" ${m}`, `- ${x}에 메시지를 보낸 사람은 ${who}이다 ${s}`]), ...names(who).map((x) => `- ${row}번째 줄을 보낸 사람은 ${x}이다 ${s}`),
  ], [
    ...quotes(said).slice(0, 6).map((q) => `- ${wrongWho}: ${q} ${m}`), ...quotes(said.replace('오', '내').replace('내일', '모레')).slice(0, 6).map((q) => `- ${who}: ${q} ${m}`), `- ${row}번째 줄을 보낸 사람은 ${wrongWho}이다 ${s}`,
    ...times(at.replace('04-0', '04-1')).map((x) => `- ${x} ${who}: "${said}" ${m}`),
  ]);
}
const COUNT = '[fact op=count src=E1 where="sender=오세린" value=2]', NONE = '[fact op=absence src=E1 where="text~계약서"]', FIND = '[fact op=count src=E1 where="text~보내" value=1]';
add('messenger', chat, '현장협의방.txt에서 누가 언제 무슨 말을 했는지 정리해 주세요', [
  ...['2건', '**2건**', '2개', '총 2건', '두 건', '2통', '두 번'].map((x) => `- 오세린이 보낸 메시지는 ${x}이다 ${COUNT}`), `- 전체 메시지 5건 중 오세린의 것은 2건이다 ${COUNT}`, `- 오세린은 4월 7일 1건, 8일 1건, 모두 2건을 보냈다 ${COUNT}`, `- Oh Se-rin(오세린) sent 2 messages ${COUNT}`,
  ...['없다', '한 번도 나오지 않는다', '0건이다', '언급되지 않았다', '찾지 못했다'].map((x) => `- '계약서'라는 말은 ${x} ${NONE}`), `- "계약서" 언급: 없음 ${NONE}`, `- '보내'가 들어간 메시지는 1건이다 ${FIND}`,
], [
  ...['3건', '5건', '세 건', '총 4건'].map((x) => `- 오세린이 보낸 메시지는 ${x}이다 ${COUNT}`), `- '계약서'라는 말은 3번 나온다 ${NONE}`, `- '계약서'라는 말이 확인된다 ${NONE}`, `- '보내'가 들어간 메시지는 2건이다 ${FIND}`,
]);
