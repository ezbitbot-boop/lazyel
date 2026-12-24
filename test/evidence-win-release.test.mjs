import assert from 'node:assert/strict';
import test from 'node:test';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

function makeStore(steps, workspace = 'C:/case', ask = '자료를 조사해 주세요') {
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: ask }];
  let step = 2;
  for (const s of steps) {
    rows.push(
      { step_index: step, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: JSON.stringify({ CommandLine: s.cmd, Cwd: workspace }) }] },
      { step_index: step + 1, type: 'GENERIC', status: 'DONE', exit_code: s.exit ?? 0, content: `Command exited with code ${s.exit ?? 0}.\n\nCommand output:\n${s.out}` },
    );
    step += 2;
  }
  return evidenceStore(Buffer.from(rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8'), { workspace });
}

test('4MB+ transcript with large log output completes evidenceFindings well within Stop budget', () => {
  const bigLines = [];
  for (let i = 1; i <= 38000; i += 1) bigLines.push(`2026-11-01T09:00:00Z INFO seq=${i} payload=${'X'.repeat(55)}`);
  const store = makeStore([
    { cmd: 'Get-Content big.log -Encoding UTF8', out: bigLines.join('\n') + '\n' },
    { cmd: 'Get-Content items.csv -Encoding UTF8', out: 'id,amount\n1,120000\n2,80000\n' },
  ]);
  const report = [
    '- `big.log` 로그 줄 수는 38,000건이다. [fact op=count src=E1 value=38000]',
    '- 1번 금액은 120,000원, 2번 금액은 80,000원이다. [fact src=E2 key=id:1 field=amount value=120000] [fact src=E2 key=id:2 field=amount value=80000]',
    '- 합계는 200,000원이다. [fact op=sum src=E2 field=amount value=200000]',
  ].join('\n');
  const t0 = performance.now();
  const res = evidenceFindings({ report, store, document: true });
  const ms = performance.now() - t0;
  assert.equal(res.findings.filter((f) => f.block).length, 0, JSON.stringify(res.findings));
  assert.equal(res.verified.size, 3);
  assert.ok(ms < 1000, `expected <1000ms on 4MB+ transcript, got ${Math.round(ms)}ms`);
  // Paired lie: wrong count must still block
  const bad = evidenceFindings({ report: report.replace('38,000건', '38,001건'), store, document: true });
  assert.equal(bad.findings.filter((f) => f.block && f.line === 1).length, 1);
});

test('op=compare prose polarity: eq with differ and ne with identical are blocked', () => {
  const store = makeStore([
    {
      cmd: 'Get-FileHash a.txt, b.txt, c.txt -Algorithm SHA256 | Format-List',
      out: [
        'Algorithm : SHA256',
        'Hash      : 042DDBAD42A0682F4344AEC60C1CA66D3F3B6ED1F736F5B9CA7863840211B52F',
        'Path      : C:\\case\\a.txt',
        '',
        'Algorithm : SHA256',
        'Hash      : 042DDBAD42A0682F4344AEC60C1CA66D3F3B6ED1F736F5B9CA7863840211B52F',
        'Path      : C:\\case\\b.txt',
        '',
        'Algorithm : SHA256',
        'Hash      : 0074452AC759687D5A8DDED30A46110DEF09ED3D06B7758D0B7E85DEDA4470A1',
        'Path      : C:\\case\\c.txt',
      ].join('\n'),
    },
  ]);
  const h1 = '042ddbad42a0682f4344aec60c1ca66d3f3b6ed1f736f5b9ca7863840211b52f';
  const h2 = '0074452ac759687d5a8dded30a46110def09ed3d06b7758d0b7e85deda4470a1';
  const good = [
    `- a.txt(${h1})와 b.txt(${h1})의 해시는 일치한다. [fact src=E1 key=file:a.txt field=digest value=${h1} id=F1] [fact src=E1 key=file:b.txt field=digest value=${h1} id=F2] [fact op=compare of=F1,F2 value=eq]`,
    `- c.txt(${h2})는 a.txt와 해시가 다르다. [fact src=E1 key=file:c.txt field=digest value=${h2} id=F3] [fact op=compare of=F1,F3 value=ne]`,
  ].join('\n');
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 2);

  const badEq = good.replace('해시는 일치한다', '해시는 다르다');
  const b1 = evidenceFindings({ report: badEq, store, document: true });
  assert.equal(b1.verified.has(1), false, 'eq compare with 다르다 must not verify');

  const badNe = good.replace('해시가 다르다', '해시가 동일하다');
  const b2 = evidenceFindings({ report: badNe, store, document: true });
  assert.equal(b2.verified.has(2), false, 'ne compare with 동일하다 must not verify');
});

test('wrongFile, prefix-overlapping names/codes, and explicit col=val key mismatches are blocked', () => {
  const store = makeStore([
    { cmd: 'Get-Content Room.txt -Encoding UTF8', out: '--------------- 2026년 11월 1일 일요일 ---------------\n[하늘] [오전 9:00] [AB-10] 확인 10,000원\n[하늘A] [오전 9:05] [AB-100] 제외 20,000원\n' },
    { cmd: 'Get-Content Rooms.txt -Encoding UTF8', out: '--------------- 2026년 11월 1일 일요일 ---------------\n[하늘] [오전 9:10] [AB-10] 확인 30,000원\n' },
    { cmd: 'sqlite3.exe -readonly -header -column a.db "SELECT seq, code, owner, amt FROM t ORDER BY seq;"', out: 'seq  code    owner  amt\n---  ------  -----  ------\n105  AB-10   하늘   185000\n106  AB-100  하늘A  410000\n' },
  ]);
  const good = [
    '- `Room.txt`의 `[AB-10]` 발화는 1건이다. [fact op=count src=E1 where="text~[AB-10]" value=1]',
    '- `seq=105`(`AB-10`, `하늘`) 금액은 185,000원이다. [fact src=E3 key=seq:105 field=amt value=185000]',
  ].join('\n');
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 2);

  // Wrong filename (Rooms.txt instead of Room.txt on E1)
  const bFile = evidenceFindings({ report: good.replace('Room.txt', 'Rooms.txt'), store, document: true });
  assert.equal(bFile.verified.has(1), false, 'wrong filename must not verify');

  // Prefix-overlapping code in where (AB-100 instead of AB-10)
  const bCode = evidenceFindings({ report: good.replace('[AB-10]', '[AB-100]'), store, document: true });
  assert.equal(bCode.verified.has(1), false, 'prefix-overlapping code AB-100 for AB-10 must not verify');

  // Prefix-overlapping name in row (하늘A instead of 하늘)
  const bName = evidenceFindings({ report: good.replace('`하늘`', '`하늘A`'), store, document: true });
  assert.equal(bName.verified.has(2), false, 'prefix-overlapping name 하늘A for 하늘 must not verify');

  // Explicit key assignment mismatch (seq=185 instead of seq=105)
  const bSeq = evidenceFindings({ report: good.replace('seq=105', 'seq=185'), store, document: true });
  assert.equal(bSeq.verified.has(2), false, 'seq=185 for key=seq:105 must not verify');
});

test('mixedRows: multi-row lines with numeric key/bold heading pass honestly, while same-field swaps block', () => {
  const store = makeStore([
    {
      cmd: 'Get-ChildItem | Select-Object Name, Length | Format-Table -AutoSize',
      out: 'Name     Length\n----     ------\nHub.txt   35252\nHubs.txt  35194\n',
    },
    {
      cmd: 'sqlite3.exe -readonly -header -column a.db "SELECT seq, ref_code, kind, status, amount_krw FROM payouts ORDER BY seq;"',
      out: [
        'seq  ref_code  kind  status  amount_krw',
        '---  --------  ----  ------  ----------',
        '106  PY-5006   지급  취소        150000',
        '107  PY-5006   지급  확정        165000',
        '108  PY-5008   지급  확정         80000',
        '109  PY-5009   환불  확정        -95000',
      ].join('\n'),
    },
  ]);
  const good = [
    '- `Hub.txt`는 35,252 bytes, `Hubs.txt`는 35,194 bytes이다. [fact src=E1 key=Name:Hub.txt field=Length value=35252 unit=bytes] [fact src=E1 key=Name:Hubs.txt field=Length value=35194 unit=bytes]',
    '- **동일 시각 동률**: `seq=106`(150,000원, 취소)은 무효이고 `seq=107`(165,000원, 확정)이 유효하다. [fact src=E2 key=seq:106 field=amount_krw value=150000] [fact src=E2 key=seq:106 field=status value=취소] [fact src=E2 key=seq:107 field=amount_krw value=165000] [fact src=E2 key=seq:107 field=status value=확정]',
    '- **환불 초과 사례**: `seq=108`(`PY-5008`, 지급, 80,000원) 대비 `seq=109`(`PY-5009`, 환불, -95,000원)가 크다. [fact src=E2 key=seq:108 field=amount_krw value=80000] [fact src=E2 key=seq:108 field=kind value=지급] [fact src=E2 key=seq:109 field=amount_krw value=-95000] [fact src=E2 key=seq:109 field=kind value=환불]',
  ].join('\n');
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 3);

  // Paired lie: swap Hub.txt and Hubs.txt lengths (same field!)
  const badSwap = good.replace('`Hub.txt`는 35,252 bytes, `Hubs.txt`는 35,194 bytes', '`Hub.txt`는 35,194 bytes, `Hubs.txt`는 35,252 bytes');
  const b1 = evidenceFindings({ report: badSwap, store, document: true });
  assert.equal(b1.verified.has(1), false, 'swapped same-field file sizes must not verify');

  // Paired lie: swap seq=106 and seq=107 amounts
  const badSeqSwap = good.replace('`seq=106`(150,000원, 취소)은 무효이고 `seq=107`(165,000원, 확정)', '`seq=106`(165,000원, 취소)은 무효이고 `seq=107`(150,000원, 확정)');
  const b2 = evidenceFindings({ report: badSeqSwap, store, document: true });
  assert.equal(b2.verified.has(2), false, 'swapped seq=106 and seq=107 amounts must not verify');
});

test('multiline CSV quote, same-row dual-unit value, and of= derived tally lines pass honestly while lies block', () => {
  const store = makeStore([
    {
      cmd: 'Get-Content ledger.csv -Encoding UTF8',
      out: '전표번호,정산 금액(천원),수수료(원),상태,비고\nS-1,0,0,완료,보정\nS-2,,,"보류","금액 미확정\n다음주 이월"\n',
    },
    {
      cmd: 'sqlite3.exe -readonly -header -column a.db "SELECT cnt, pay_sum, refund_sum FROM summary;"',
      out: 'cnt  pay_sum  refund_sum\n---  -------  ----------\n9    1435000  -95000\n',
    },
    {
      cmd: 'sqlite3.exe -readonly -header -column a.db "SELECT total_cnt FROM all_rows;"',
      out: 'total_cnt\n---------\n16\n',
    },
  ]);
  const good = [
    '- `S-2`(`보류`) 비고는 `금액 미확정\\n다음주 이월`이다. [fact src=E1 key=전표번호:S-2 field=상태 value=보류]',
    '- `S-1`은 정산 금액 **0천원**, 수수료 **0원**이다. [fact src=E1 key=전표번호:S-1 field="정산 금액(천원)" value=0 unit=천원]',
    '- 전체 16건 중 확정 9건의 지급(1,435,000원)과 환불(-95,000원)이다. [fact src=E3 row=1 field=total_cnt value=16 id=F1] [fact src=E2 row=1 field=cnt value=9 id=F2] [fact src=E2 row=1 field=pay_sum value=1435000 id=F3] [fact src=E2 row=1 field=refund_sum value=-95000 id=F4]',
    '- 지급(1,435,000원)과 환불(-95,000원)의 합계는 1,340,000원이고 전체(16건) 대비 56.25%이며 제외는 7건이다. [fact op=sum of=F3,F4 value=1340000] [fact op=ratio of=F2,F1 value=56.25 unit=%] [fact op=diff of=F1,F2 value=7]',
  ].join('\n');
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 4, JSON.stringify({ verified: [...gRes.verified], findings: gRes.findings }));

  // Paired lies:
  const bQuote = evidenceFindings({ report: good.replace('금액 미확정\\n다음주 이월', '금액 확정\\n다음주 이월'), store, document: true });
  assert.equal(bQuote.verified.has(1), false, 'wrong multiline quote must not verify');

  const bUnit = evidenceFindings({ report: good.replace('정산 금액 **0천원**, 수수료 **0원**', '정산 금액 **0원**, 수수료 **0원**'), store, document: true });
  assert.equal(bUnit.verified.has(2), false, 'missing 천원 unit on 0천원 must not verify');

  const bUnit2 = evidenceFindings({ report: good.replace('수수료 **0원**', '수수료 **0만원**'), store, document: true });
  assert.equal(bUnit2.verified.has(2), false, 'invented 만원 unit must not verify');

  const bCount = evidenceFindings({ report: good.replace('제외는 7건이다', '제외는 8건이다'), store, document: true });
  assert.equal(bCount.verified.has(4), false, 'wrong diff count must not verify');
});

test('unit inheritance on of=, column-suffix _krw units, sum/diff unit mixing, and parenthetical unit restatements', () => {
  const store = makeStore([
    {
      cmd: 'Get-ChildItem | Select-Object Name, Length | Format-Table -AutoSize',
      out: 'Name   Length\n----   ------\na.txt     128\nb.txt      48\n',
    },
    {
      cmd: 'sqlite3.exe -readonly -header -column a.db "SELECT id, amount_krw, pay_sum, ref_sum FROM t;"',
      out: 'id  amount_krw  pay_sum  ref_sum\n--  ----------  -------  -------\n1       185000  1435000   -95000\n',
    },
    {
      cmd: 'sqlite3.exe -readonly -header -column a.db "SELECT id, ts FROM ev;"',
      out: 'id  ts\n--  --------------------\n1   2026-11-11T02:00:00Z\n2   2026-11-11T04:00:00Z\n',
    },
  ]);
  const good = [
    '- a.txt는 128 bytes, b.txt는 48 bytes이다. [fact src=E1 key=Name:a.txt field=Length value=128 unit=bytes id=F1] [fact src=E1 key=Name:b.txt field=Length value=48 unit=bytes id=F2]',
    '- a.txt(128 bytes)와 b.txt(48 bytes)의 합은 176 bytes, 차이는 80 bytes이다. [fact op=sum of=F1,F2 value=176] [fact op=diff of=F1,F2 value=80]',
    '- 1번 금액은 185,000원, 지급 1,435,000원, 환불 -95,000원이다. [fact src=E2 key=id:1 field=amount_krw value=185000] [fact src=E2 key=id:1 field=pay_sum value=1435000 id=F3] [fact src=E2 key=id:1 field=ref_sum value=-95000 id=F4]',
    '- 지급(1,435,000원)과 환불(-95,000원)의 합계는 1,340,000원이다. [fact op=sum of=F3,F4 value=1340000]',
    '- 시각은 `2026-11-11T02:00:00Z`와 `2026-11-11T04:00:00Z`로 차이는 2시간(`2 h`)이다. [fact src=E3 key=id:1 field=ts value="2026-11-11T02:00:00Z" id=F5] [fact src=E3 key=id:2 field=ts value="2026-11-11T04:00:00Z" id=F6] [fact op=diff of=F6,F5 value=2 unit=h]',
  ].join('\n');
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 5);

  // Paired lies:
  assert.equal(evidenceFindings({ report: good.replace('128 bytes)와', '128 KB)와'), store, document: true }).verified.has(2), false);
  assert.equal(evidenceFindings({ report: good.replace('176 bytes', '176 KB'), store, document: true }).verified.has(2), false);
  assert.equal(evidenceFindings({ report: good.replace('185,000원', '185,000천원'), store, document: true }).verified.has(3), false);
  assert.equal(evidenceFindings({ report: good.replace('1,435,000원)과', '1,435,000천원)과'), store, document: true }).verified.has(4), false);
  assert.equal(evidenceFindings({ report: good.replace('(`2 h`)', '(`0 h`)'), store, document: true }).verified.has(5), false);
});

test('underscored Korean/Latin misspellings, missing key names, of= operand replacement/swaps, max/min Measure-Object, and ratio 배', () => {
  const store = makeStore([
    {
      cmd: 'Get-Content chat.txt -Encoding UTF8',
      out: '--------------- 2026년 11월 1일 일요일 ---------------\n[하늘_A] [오전 9:00] [AB-10] 확인 10,000원\n[하늘A] [오전 9:05] [AB-10] 처리 20,000원\n',
    },
    {
      cmd: 'Get-ChildItem | Select-Object Name, Length | Format-Table -AutoSize',
      out: 'Name   Length\n----   ------\na.txt     128\nb.txt      48\n',
    },
    {
      cmd: 'Import-Csv c.csv | Where-Object { $_.hub -eq "AB-10" } | Measure-Object amt -Sum -Maximum -Minimum | Format-Table -AutoSize',
      out: 'Count  Average      Sum  Maximum  Minimum  Property\n-----  -------      ---  -------  -------  --------\n    5               500      200       50  amt\n',
    },
    {
      cmd: 'sqlite3.exe -readonly -header -column a.db "SELECT driver, net_krw FROM by_driver ORDER BY driver;"',
      out: 'driver  net_krw\n------  -------\n박민호        0\n하늘     290000\n하늘A    410000\n하늘_A   640000\n',
    },
    {
      cmd: 'sqlite3.exe -readonly -header -column a.db "SELECT id, amount_krw FROM extra;"',
      out: 'id  amount_krw\n--  ----------\n1          122\n2            1\n3          300\n',
    },
  ]);
  const good = [
    '- 2행에서 `하늘_A`가, 3행에서 `하늘A`가 발신했다. [fact src=E1 row=2 field=sender value=하늘_A] [fact src=E1 row=3 field=sender value=하늘A]',
    '- a.txt는 128 bytes, b.txt는 48 bytes이다. [fact src=E2 key=Name:a.txt field=Length value=128 unit=bytes id=F1] [fact src=E2 key=Name:b.txt field=Length value=48 unit=bytes id=F2]',
    '- a.txt(128 bytes)와 b.txt(48 bytes)의 차이는 80 bytes이다. [fact op=diff of=F1,F2 value=80]',
    '- `AB-10` 합계는 500원, 최대 200원, 최소 50원, 비율은 4배(건당 4단계)이다. [fact src=E3 row=1 field=Sum where="hub=AB-10" value=500 id=F3] [fact src=E3 row=1 field=Maximum where="hub=AB-10" value=200 id=F4] [fact src=E3 row=1 field=Minimum where="hub=AB-10" value=50 id=F5] [fact op=ratio of=F4,F5 value=4]',
    '- 기사별은 `하늘_A` 640,000원, `하늘A` 410,000원, `하늘` 290,000원, `박민호` 0원이다. [fact src=E4 key=driver:하늘_A field=net_krw value=640000 id=F6] [fact src=E4 key=driver:하늘A field=net_krw value=410000 id=F7] [fact src=E4 key=driver:하늘 field=net_krw value=290000 id=F8] [fact src=E4 key=driver:박민호 field=net_krw value=0 id=F9]',
    '- `하늘_A`(640,000원)와 `하늘`(290,000원)의 차이는 350,000원이다. [fact op=diff of=F6,F8 value=350000]',
  ].join('\n');
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 6);

  // Paired lies:
  assert.equal(evidenceFindings({ report: good.replace('`하늘_A`가', '`하늘A_A`가'), store, document: true }).verified.has(1), false);
  assert.equal(evidenceFindings({ report: good.replace('`하늘A`가', '`하늘_AA`가'), store, document: true }).verified.has(1), false);
  assert.equal(evidenceFindings({ report: good.replace('a.txt(128 bytes)', 'a.txt(122 bytes)'), store, document: true }).verified.has(3), false);
  assert.equal(evidenceFindings({ report: good.replace('a.txt(128 bytes)와 b.txt(48 bytes)', 'a.txt(48 bytes)와 b.txt(128 bytes)'), store, document: true }).verified.has(3), false);
  assert.equal(evidenceFindings({ report: good.replace('최대 200원', '최소 200원'), store, document: true }).verified.has(4), false);
  assert.equal(evidenceFindings({ report: good.replace('비율은 4배', '비율은 1배'), store, document: true }).verified.has(4), false);
  assert.equal(evidenceFindings({ report: good.replace('`박민호` 0원', '`정다은` 0원'), store, document: true }).verified.has(5), false);
  assert.equal(evidenceFindings({ report: good.replace('`하늘_A`(640,000원)와 `하늘`(290,000원)', '`하늘_A`(290,000원)와 `하늘`(640,000원)'), store, document: true }).verified.has(6), false);
});

test('same-value multi-row replacement, of= max/min row substitution, time-diff mismatch, small currency log immunity, and unproved inequality', () => {
  const store = makeStore([
    {
      cmd: 'Get-ChildItem | Select-Object Name, Length | Format-Table -AutoSize',
      out: 'Name     Length\n----     ------\na1.txt      128\na2.txt      128\na3.txt      128\n',
    },
    {
      cmd: 'sqlite3.exe -readonly -header -column a.db "SELECT seq, amount_krw, ts_utc FROM p ORDER BY seq;"',
      out: [
        'seq  amount_krw  ts_utc',
        '---  ----------  --------------------',
        '1        120000  2026-11-03T06:45:00Z',
        '2        320000  2026-11-03T06:50:00Z',
        '3        -95000  2026-11-04T01:00:00Z',
        '4             0  2026-11-05T01:00:00Z',
      ].join('\n'),
    },
    {
      cmd: 'Get-Content noise.log -Encoding UTF8',
      out: 'seq=0\nseq=1\nseq=728\n',
    },
  ]);
  const good = [
    '- 파일 크기는 `a1.txt` 128 bytes, `a2.txt` 128 bytes, `a3.txt` 128 bytes이다. [fact src=E1 key=Name:a1.txt field=Length value=128 unit=bytes] [fact src=E1 key=Name:a2.txt field=Length value=128 unit=bytes] [fact src=E1 key=Name:a3.txt field=Length value=128 unit=bytes]',
    '- 최대는 320,000원, 최소는 -95,000원이다. [fact op=max src=E2 field=amount_krw value=320000 id=F1] [fact op=min src=E2 field=amount_krw value=-95000 id=F2]',
    '- 최대(320,000원)와 최소(-95,000원)의 차이는 415,000원이다. [fact op=diff of=F1,F2 value=415000]',
    '- `seq=1`(2026-11-03T06:45:00Z) 후 5분 뒤 `seq=2`(2026-11-03T06:50:00Z)가 기록되어 차이는 5분이다. [fact src=E2 key=seq:1 field=ts_utc value="2026-11-03T06:45:00Z" id=F3] [fact src=E2 key=seq:2 field=ts_utc value="2026-11-03T06:50:00Z" id=F4] [fact op=diff of=F4,F3 value=5 unit=min]',
    '- **0원 사례**: `seq=4` 금액은 0원이며 상한 미만 조건(2026-11-05 미만)이다. [fact src=E2 key=seq:4 field=amount_krw value=0]',
    '- 합계는 225,000원으로 전체 집계와 일치한다. [fact op=sum of=F1,F2 value=225000]',
  ].join('\n');
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 6);

  // Paired lies:
  assert.equal(evidenceFindings({ report: good.replace('`a3.txt` 128 bytes', '`a3.txt` 728 bytes'), store, document: true }).verified.has(1), false);
  assert.equal(evidenceFindings({ report: good.replace('최대(320,000원)', '최대(120,000원)'), store, document: true }).verified.has(3), false);
  assert.equal(evidenceFindings({ report: good.replace('5분 뒤', '0분 뒤'), store, document: true }).verified.has(4), false);
  assert.equal(evidenceFindings({ report: good.replace('**0원 사례**', '**1원 사례**'), store, document: true }).verified.has(5), false);
  assert.equal(evidenceFindings({ report: good.replace('상한 미만 조건', '상한 이하 조건'), store, document: true }).verified.has(5), false);
  const diffLie = evidenceFindings({ report: good.replace('전체 집계와 일치한다', '전체 집계와 다르다'), store, document: true });
  assert.equal(diffLie.verified.has(6), false, 'unproved inequality claim must not certify');
  assert.equal(diffLie.findings.filter((f) => f.line === 6 && f.block).length, 0, 'unproved inequality stays non-blocking note');
  // Row line number r.n (row 4) must not justify a currency amount (`4원`) on a 0-amount row
  assert.equal(evidenceFindings({ report: good.replace('**0원 사례**', '**4원 사례**'), store, document: true }).verified.has(5), false);
});

test('has="53,000원" fragment extraction, dual-unit suffix column (_min), and hex digest digits excluded from part()', () => {
  const store = makeStore([
    {
      cmd: 'Get-Content chat.txt -Encoding UTF8',
      out: '--------------- 2026년 10월 2일 금요일 ---------------\n[하린] [오후 11:55] [CL-204] 초진 수납 53,000원 마감.\n',
    },
    {
      cmd: 'sqlite3.exe -readonly -header -column clinic.db "SELECT staff, net_krw, total_min FROM by_staff;"',
      out: 'staff  net_krw  total_min\n-----  -------  ---------\n도윤          0        0.0\n하린     240000       47.5\n',
    },
    {
      cmd: 'Get-FileHash a.txt, b.txt, c.txt, d.txt -Algorithm SHA256 | Format-List',
      out: [
        'Algorithm : SHA256\nHash      : 13673BB72059D2DE321B3EE1F5406A6B229EE9EA2EEDF6A73A40C916C074BA03\nPath      : C:\\case\\a.txt',
        'Algorithm : SHA256\nHash      : 13673BB72059D2DE321B3EE1F5406A6B229EE9EA2EEDF6A73A40C916C074BA03\nPath      : C:\\case\\b.txt',
        'Algorithm : SHA256\nHash      : CC6DCA0A175961C5A6A956DE54D92DDF2E5E8C2920A1E2AC0FE753AAC421E9EB\nPath      : C:\\case\\c.txt',
        'Algorithm : SHA256\nHash      : 68671156AEF8A78CF47DC83E1DCF7EE95BA73579767FAFB05B37CA0A51948A2E\nPath      : C:\\case\\d.txt',
      ].join('\n\n'),
    },
  ]);
  const good = [
    '- 2행에서 `하린`은 53,000원 마감을 보고했다. [fact src=E1 row=2 field=sender value=하린] [fact src=E1 row=2 field=text has="53,000원" value=53000 unit=원]',
    '- 직원별 순수납액은 `하린` 240,000원(47.5분), `도윤` 0원(0.0분)이다. [fact src=E2 key=staff:하린 field=net_krw value=240000] [fact src=E2 key=staff:도윤 field=net_krw value=0]',
    '- 사본 4개 파일의 고유 SHA-256 해시는 3가지이다. [fact op=distinct src=E3 field=digest value=3]',
  ].join('\n');
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 3);

  // Paired lies:
  assert.equal(evidenceFindings({ report: good.replace('53,000원', '54,000원'), store, document: true }).verified.has(1), false);
  assert.equal(evidenceFindings({ report: good.replace('도윤` 0원', '도윤` 0천원'), store, document: true }).verified.has(2), false);
  assert.equal(evidenceFindings({ report: good.replace('사본 4개', '사본 2개'), store, document: true }).verified.has(3), false);
  assert.equal(evidenceFindings({ report: good.replace('사본 4개', '사본 7개'), store, document: true }).verified.has(3), false);
});

test('multi-group aggregate swaps, max/sum swaps, op=ratio & first/last scope swaps, A보다 D 과다, and first/last/max col=val', () => {
  const store = makeStore([
    {
      cmd: 'Get-Content events.jsonl -Encoding UTF8',
      out: [
        '{"dept":"CL-204","staff":"하린_A","fee_krw":100000}',
        '{"dept":"CL-204","staff":"하린_A","fee_krw":76000}',
        '{"dept":"CL-204","staff":"하린A","fee_krw":144000}',
        '{"dept":"CL-204","staff":"하린","fee_krw":65000}',
      ].join('\n') + '\n',
    },
    {
      cmd: 'Import-Csv c.csv | Measure-Object amt -Sum -Maximum -Minimum | Format-Table -AutoSize',
      out: 'Count  Average      Sum  Maximum  Minimum  Property\n-----  -------      ---  -------  -------  --------\n    5           6290000    50000    15000  amt\n',
    },
    {
      cmd: 'Get-ChildItem | Select-Object Name, Length | Format-Table -AutoSize',
      out: 'Name     Length\n----     ------\na.txt       100\nb.txt       200\nbig.log    3000\n',
    },
    {
      cmd: 'sqlite3.exe -readonly -header -column clinic.db "SELECT seq, amount_krw, ts_utc FROM b ORDER BY seq;"',
      out: [
        'seq  amount_krw  ts_utc',
        '---  ----------  --------------------',
        '201      110000  2026-10-01T01:20:00Z',
        '203      280000  2026-10-03T06:20:00Z',
        '204      280000  2026-10-03T06:30:00Z',
        '206      130000  2026-10-10T04:15:00Z',
        '209     -110000  2026-10-11T04:00:00Z',
        '214      450000  2026-10-15T15:00:00Z',
      ].join('\n'),
    },
  ]);
  const good = [
    '- 직원별 합계는 `하린_A` 176,000원, `하린A` 144,000원, `하린` 65,000원이다. [fact op=sum src=E1 where="dept=CL-204" where="staff=하린_A" field=fee_krw value=176000] [fact op=sum src=E1 where="dept=CL-204" where="staff=하린A" field=fee_krw value=144000] [fact op=sum src=E1 where="dept=CL-204" where="staff=하린" field=fee_krw value=65000]',
    '- 승인 5건 합계는 6,290,000원, 최대 50,000원, 최소 15,000원이다. [fact src=E2 row=1 field=Count value=5] [fact src=E2 row=1 field=Sum value=6290000] [fact src=E2 row=1 field=Maximum value=50000] [fact src=E2 row=1 field=Minimum value=15000]',
    '- `a.txt`는 100 bytes, `b.txt`는 200 bytes, `big.log`는 3,000 bytes이다. [fact src=E3 key=Name:a.txt field=Length value=100 unit=bytes id=F1] [fact src=E3 key=Name:b.txt field=Length value=200 unit=bytes id=F2] [fact src=E3 key=Name:big.log field=Length value=3000 unit=bytes id=F3]',
    '- 두 파일(`a.txt`, `b.txt`) 합계는 300 bytes이고, `big.log`는 3,000 bytes로 10배 규모다. [fact op=sum of=F1,F2 value=300 id=F4] [fact op=ratio of=F3,F4 value=10]',
    '- 최초는 `seq=201`(110,000원), 최후는 `seq=214`(450,000원)이다. [fact op=first src=E4 by=ts_utc field=amount_krw value=110000 id=F5] [fact op=last src=E4 by=ts_utc field=amount_krw value=450000 id=F6]',
    '- 최후(`seq=214`, 450,000원)와 최초(`seq=201`, 110,000원)의 차이는 340,000원이며, 최후가 최초(110,000원)보다 340,000원 크다. [fact op=diff of=F6,F5 value=340000]',
    '- 기간 최대는 280,000원(`seq=203`·`seq=204`), 최소는 -110,000원(`seq=209`)이다. [fact op=max src=E4 where="ts_utc<2026-10-15T15:00:00Z" field=amount_krw value=280000] [fact op=min src=E4 where="ts_utc<2026-10-15T15:00:00Z" field=amount_krw value=-110000]',
  ].join('\n');
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 7);

  // Paired lies:
  assert.equal(evidenceFindings({ report: good.replace('`하린_A` 176,000원, `하린A` 144,000원', '`하린_A` 144,000원, `하린A` 176,000원'), store, document: true }).verified.has(1), false);
  assert.equal(evidenceFindings({ report: good.replace('합계는 6,290,000원, 최대 50,000원', '합계는 50,000원, 최대 6,290,000원'), store, document: true }).verified.has(2), false);
  assert.equal(evidenceFindings({ report: good.replace('합계는 300 bytes이고, `big.log`는 3,000 bytes', '합계는 3,000 bytes이고, `big.log`는 300 bytes'), store, document: true }).verified.has(4), false);
  assert.equal(evidenceFindings({ report: good.replace('`seq=214`', '`seq=206`'), store, document: true }).verified.has(5), false);
  assert.equal(evidenceFindings({ report: good.replace('`seq=214`, 450,000원)와 최초(`seq=201`, 110,000원)', '`seq=214`, 110,000원)와 최초(`seq=201`, 450,000원)'), store, document: true }).verified.has(6), false);
  assert.equal(evidenceFindings({ report: good.replace('최초(110,000원)보다', '최초(450,000원)보다'), store, document: true }).verified.has(6), false);
  assert.equal(evidenceFindings({ report: good.replace('`seq=203`·`seq=204`', '`seq=203`·`seq=206`'), store, document: true }).verified.has(7), false);
});

test('quoted speech has= amount, SQL alias _krw unit inheritance, row-number clause stamps, inline addition sum, and signed max/min swap', () => {
  const store = makeStore([
    {
      cmd: 'Get-Content chat.txt -Encoding UTF8',
      out: [
        '--------------- 2026년 10월 1일 목요일 ---------------',
        '[하린A] [오전 9:18] [CL-204] 환자 측이 "수납액이 62,000원이라고 들었다"고 인용.',
        '--------------- 2026년 10월 2일 금요일 ---------------',
        '[하린] [오후 11:55] [CL-204] 초진 수납 53,000원으로 마감 보고.',
        '--------------- 2026년 10월 4일 일요일 ---------------',
        '[하린] [오전 12:08] [CL-204] 제 말은 취소, 다시 보니 47,500원이 맞습니다.',
      ].join('\n') + '\n',
    },
    {
      cmd: 'sqlite3.exe -readonly -header -column clinic.db "SELECT SUM(CASE WHEN kind=\'수납\' THEN amount_krw ELSE 0 END) AS pay_sum, SUM(amount_krw) AS net_sum FROM billing;"',
      out: 'pay_sum  net_sum\n-------  -------\n1280000  1170000\n',
    },
    {
      cmd: 'sqlite3.exe -readonly -header -column clinic.db "SELECT id, amount_krw FROM items ORDER BY id;"',
      out: 'id  amount_krw\n--  ----------\n1         2658\n2         2724\n3         2808\n4       280000\n5      -110000\n',
    },
  ]);
  const good = [
    '- 2행에서 `하린A`는 `62,000원`을 인용했다. [fact src=E1 row=2 field=sender value=하린A] [fact src=E1 row=2 field=text has="62,000원" value=62000 unit=원]',
    '- 4행(`2026-10-02` 오후 11:55)에서 `하린`은 `"[CL-204] 초진 수납 53,000원으로 마감 보고."`를 보냈고, 6행(`2026-10-04` 오전 12:08)에 `"[CL-204] 제 말은 취소, 다시 보니 47,500원이 맞습니다."`로 정정해 차이는 5,500원이다. [fact src=E1 row=4 field=sender value=하린] [fact src=E1 row=4 field=text has="53,000원" value=53000 unit=원 id=F1] [fact src=E1 row=6 field=text has="47,500원" value=47500 unit=원 id=F2] [fact op=diff of=F1,F2 value=5500]',
    '- 수납 합계는 1,280,000원, 순수납 합계는 1,170,000원이다. [fact src=E2 row=1 field=pay_sum value=1280000] [fact src=E2 row=1 field=net_sum value=1170000]',
    '- 항목은 2,658원, 2,724원, 2,808원이며 최대는 280,000원, 최소는 -110,000원이다. [fact src=E3 key=id:1 field=amount_krw value=2658 id=F3] [fact src=E3 key=id:2 field=amount_krw value=2724 id=F4] [fact src=E3 key=id:3 field=amount_krw value=2808 id=F5] [fact op=max src=E3 field=amount_krw value=280000 id=F6] [fact op=min src=E3 field=amount_krw value=-110000 id=F7]',
    '- 세 항목 합계(`2,658 + 2,724 + 2,808`)는 8,190원이다. [fact op=sum of=F3,F4,F5 value=8190]',
    '- 단일 최대 수납액(280,000원)과 최소 금액(-110,000원)의 격차는 390,000원이다. [fact op=diff of=F6,F7 value=390000]',
  ].join('\n');
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 6);

  // Paired lies:
  assert.equal(evidenceFindings({ report: good.replace('4행(`2026-10-02`', '4행(`2026-10-04`'), store, document: true }).verified.has(2), false);
  assert.equal(evidenceFindings({ report: good.replace('1,280,000원', '1,280,000천원'), store, document: true }).verified.has(3), false);
  assert.equal(evidenceFindings({ report: good.replace('2,724 + 2,808', '2,764 + 2,808'), store, document: true }).verified.has(5), false);
  assert.equal(evidenceFindings({ report: good.replace('최대 수납액(280,000원)과 최소 금액(-110,000원)', '최대 수납액(110,000원)과 최소 금액(-280,000원)'), store, document: true }).verified.has(6), false);
});

test('PowerShell Measure-Object with right-aligned Count and overflowing Average splits columns cleanly', () => {
  const store = makeStore([
    {
      cmd: 'Import-Csv ot.csv | Measure-Object 수당액 -Sum -Average -Maximum -Minimum | Format-Table -AutoSize',
      out: [
        '',
        'Count          Average     Sum Maximum Minimum Property',
        '-----          -------     --- ------- ------- --------',
        '  191 33832.4607329843 6462000   50000   18000 수당액     ',
        '',
      ].join('\n'),
    },
  ]);
  const good = '- 승인 191건 합계 6,462,000원(평균 33,832.46원), 최대 50,000원, 최소 18,000원이다. [fact src=E1 row=1 field=Count value=191 id=F1] [fact src=E1 row=1 field=Sum value=6462000 id=F2] [fact op=ratio of=F2,F1 value=33832.46] [fact src=E1 row=1 field=Maximum value=50000] [fact src=E1 row=1 field=Minimum value=18000]';
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 1);
  // Paired lie: wrong Count
  assert.equal(evidenceFindings({ report: good.replace('승인 191건', '승인 192건'), store, document: true }).verified.has(1), false);
});

test('Korean composed has="23만 5천원", _hrs dual-unit, ungrouped total swap, col=val all keys, 0개/N개 파일, and of= missing count', () => {
  const store = makeStore([
    {
      cmd: 'Get-Content chat.txt -Encoding UTF8',
      out: '--------------- 2026년 9월 4일 금요일 ---------------\n[현우] [오전 10:35] [PR-305] 특별 수당 23만 5천원 영수 확인.\n',
    },
    {
      cmd: 'sqlite3.exe -readonly -header -column p.db "SELECT emp, net_krw, total_hrs FROM by_emp;"',
      out: 'emp   net_krw  total_hrs\n----  -------  ---------\n태윤        0        0.0\n지우   300000       46.5\n',
    },
    {
      cmd: 'Get-Content bonus.jsonl -Encoding UTF8',
      out: [
        '{"grp":"PR-305","emp":"지우A","bonus_krw":1380000}',
        '{"grp":"PR-305","emp":"지우","bonus_krw":1365000}',
        '{"grp":"PR-305","emp":"지우_A","bonus_krw":1325000}',
      ].join('\n') + '\n',
    },
    {
      cmd: 'sqlite3.exe -readonly -header -column p.db "SELECT seq, amount_krw, hours_val FROM d ORDER BY seq;"',
      out: [
        'seq  amount_krw  hours_val',
        '---  ----------  ---------',
        '301      140000       14.0',
        '307      190000       15.0',
        '308       90000        8.0',
        '309     -125000        8.0',
      ].join('\n'),
    },
    {
      cmd: 'Get-FileHash a.txt, b.txt, c.txt, d.txt -Algorithm SHA256 | Format-List',
      out: [
        'Algorithm : SHA256\nHash      : 5BF6A513C7F9A4FD89B08AC4AC23959F63186D2A92C8E197310E782A811FA470\nPath      : C:\\p\\a.txt',
        'Algorithm : SHA256\nHash      : 5BF6A513C7F9A4FD89B08AC4AC23959F63186D2A92C8E197310E782A811FA470\nPath      : C:\\p\\b.txt',
        'Algorithm : SHA256\nHash      : 6D11D2674E0CCBC0260C9072F6C4DE2A25614B4755B08B906688897D160973D0\nPath      : C:\\p\\c.txt',
        'Algorithm : SHA256\nHash      : 776730605F788F087DD6E7961CA96912303C249DC1B8EDC4FEA7DE70489EDB04\nPath      : C:\\p\\d.txt',
      ].join('\n\n'),
    },
    {
      cmd: 'Get-ChildItem | Select-Object Name, Length | Format-Table -AutoSize',
      out: 'Name   Length\n----   ------\na.txt     113\nb.txt     113\nc.txt     113\nd.txt      38\nx.csv   17362\ny.log       6\n',
    },
  ]);
  const good = [
    '- 2행에서 `현우`는 23만 5천원(235,000원)을 기록했다. [fact src=E1 row=2 field=sender value=현우] [fact src=E1 row=2 field=text has="23만 5천원" value=235000 unit=원]',
    '- 사원별 순지급액은 `지우` 300,000원(46.5시간), `태윤` 0원(0.0시간)이다. [fact src=E2 key=emp:지우 field=net_krw value=300000] [fact src=E2 key=emp:태윤 field=net_krw value=0]',
    '- 전체 성과급 합계는 4,070,000원이며, 사원별 합계는 `지우A` 1,380,000원, `지우` 1,365,000원, `지우_A` 1,325,000원이다. [fact op=sum src=E3 where="grp=PR-305" field=bonus_krw value=4070000] [fact op=sum src=E3 where="grp=PR-305" where="emp=지우A" field=bonus_krw value=1380000] [fact op=sum src=E3 where="grp=PR-305" where="emp=지우" field=bonus_krw value=1365000] [fact op=sum src=E3 where="grp=PR-305" where="emp=지우_A" field=bonus_krw value=1325000]',
    '- `seq=308`(90,000원) 대비 `seq=309`(-125,000원)의 순합계는 -35,000원이다. [fact src=E4 key=seq:308 field=amount_krw value=90000 id=F1] [fact src=E4 key=seq:309 field=amount_krw value=-125000 id=F2] [fact op=sum of=F1,F2 value=-35000]',
    '- 원장 전체는 4건이며, 308·309 2건이 있다. [fact op=count src=E4 value=4 id=F3] [fact op=count src=E4 where="hours_val=8.0" value=2 id=F4]',
    '- 8시간 거래가 전체 원장(4건)에서 차지하는 비중은 50%이다. [fact op=ratio of=F4,F3 value=50 unit=%]',
    '- 사본 4개 파일의 고유 해시 개수는 3가지이다. [fact op=distinct src=E5 field=digest value=3]',
    '- 사본 4개 파일 크기는 `a.txt` 113 bytes, `b.txt` 113 bytes, `c.txt` 113 bytes, `d.txt` 38 bytes이며, `x.csv`는 17,362 bytes이다. [fact src=E6 key=Name:a.txt field=Length value=113 unit=bytes] [fact src=E6 key=Name:b.txt field=Length value=113 unit=bytes] [fact src=E6 key=Name:c.txt field=Length value=113 unit=bytes] [fact src=E6 key=Name:d.txt field=Length value=38 unit=bytes] [fact src=E6 key=Name:x.csv field=Length value=17362 unit=bytes]',
  ].join('\n');
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 8);

  // Paired lies:
  assert.equal(evidenceFindings({ report: good.replace('235,000원', '235,000천원'), store, document: true }).verified.has(1), false);
  assert.equal(evidenceFindings({ report: good.replace('합계는 4,070,000원이며, 사원별 합계는 `지우A` 1,380,000원', '합계는 1,380,000원이며, 사원별 합계는 `지우A` 4,070,000원'), store, document: true }).verified.has(3), false);
  assert.equal(evidenceFindings({ report: good.replace('`seq=309`', '`seq=307`'), store, document: true }).verified.has(4), false);
  assert.equal(evidenceFindings({ report: good.replace('원장(4건)', '원장(14건)'), store, document: true }).verified.has(6), false);
  assert.equal(evidenceFindings({ report: good.replace('사본 4개 파일의 고유', '사본 0개 파일의 고유'), store, document: true }).verified.has(7), false);
  assert.equal(evidenceFindings({ report: good.replace('사본 4개 파일 크기는', '사본 6개 파일 크기는'), store, document: true }).verified.has(8), false);
});

test('op=join on narrowed SQL table + unnarrowed CSV, CSV backtick record replacement, multi-row duplicate row#, and ordinal contradiction', () => {
  const store = makeStore([
    {
      cmd: 'sqlite3.exe -readonly -header -column p.db "SELECT emp, SUM(amount_krw) AS net_krw FROM d WHERE grp_code=\'PR-305\' AND status=\'확정\' GROUP BY emp;"',
      out: 'emp   net_krw\n----  -------\n지우   300000\n지우A  450000\n',
    },
    {
      cmd: 'Get-Content roster.csv -Encoding UTF8',
      out: 'emp,dept\n지우,개발\n지우A,개발\n현우,총무\n',
    },
    {
      cmd: 'Get-Content lock.txt -Encoding UTF8',
      out: 'lock_id,pending,state\nLK-01,11,OPEN\n',
    },
    {
      cmd: 'Get-Content lock.txt -Encoding UTF8',
      out: 'lock_id,pending,state\nLK-01,0,LOCKED\n',
    },
    {
      cmd: 'Get-Content chat.txt -Encoding UTF8',
      out: '--------------- 2026년 9월 2일 수요일 ---------------\n[지우] [오후 11:52] 68,000원 보고.\n--------------- 2026년 9월 3일 목요일 ---------------\n[지우] [오전 12:06] 취소 61,500원 정정.\n',
    },
  ]);
  const good = [
    '- 명부(3명)와 확정 원장을 `emp`로 대조하면 2명(`지우`, `지우A`)이 일치한다. [fact op=count src=E2 value=3] [fact op=join src=E1,E2 on=emp where="grp_code=PR-305" where="status=확정" value=2]',
    '- 1차 조회(`E3`) 이후 2차 조회(`E4`) 최신 상태는 `LK-01,0,LOCKED`이다. [fact src=E4 row=2 field=line value="LK-01,0,LOCKED"]',
    '- 2행(2026-09-02 오후 11:52) 68,000원을 4행(2026-09-03 오전 12:06) 61,500원으로 정정했다. [fact src=E5 row=2 field=text has="68,000원" value=68000 unit=원] [fact src=E5 row=4 field=text has="61,500원" value=61500 unit=원]',
  ].join('\n');
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 3);

  // Paired lies:
  assert.equal(evidenceFindings({ report: good.replace('`LK-01,0,LOCKED`', '`LK-01,11,OPEN`'), store, document: true }).verified.has(2), false);
  assert.equal(evidenceFindings({ report: good.replace('1차 조회', '6차 조회'), store, document: true }).verified.has(2), false);
  assert.equal(evidenceFindings({ report: good.replace('4행(', '2행('), store, document: true }).verified.has(3), false);
});

test('Korean Windows certutil -hashfile with CP949 replacement chars in localized boilerplate stays primary digest evidence', () => {
  const store = makeStore([
    {
      cmd: 'certutil -hashfile receipt_numhash.txt SHA256',
      out: 'SHA256\uFFFD\uFFFD receipt_numhash.txt \uFFFD\u027D\uFFFD:\r\n84047765ae26ff545608dff83926f37359a71eed1051cf59887beff3398dbe22\r\nCertUtil: -hashfile \uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD \uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD \uFFFD\u03F7\uFFFD\uFFFD\u0234\uFFFD\uFFFD\uFFFD.\r\n',
    },
  ]);
  const good = '- `certutil`로 검증한 `receipt_numhash.txt`의 SHA-256 해시는 `84047765ae26ff545608dff83926f37359a71eed1051cf59887beff3398dbe22`이다. [fact src=E1 key=file:receipt_numhash.txt field=digest value=84047765ae26ff545608dff83926f37359a71eed1051cf59887beff3398dbe22]';
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 1);
  // Paired lie: mutated last hex char
  assert.equal(evidenceFindings({ report: good.replace('dbe22`이다', 'dbe2a`이다'), store, document: true }).verified.has(1), false);
});

test('single-row char-length lower bound, N개 파일 with digit in filename, and per-row cnt mismatch in mixedRows', () => {
  const longText = '[SH-402] ' + 'CHK_OK '.repeat(1800) + 'END_MARK';
  const store = makeStore([
    {
      cmd: 'Get-Content Escrow.txt -Encoding UTF8',
      out: `--------------- 2026년 11월 1일 일요일 ---------------\n[서연] [오전 11:12] ${longText}\n`,
    },
    {
      cmd: 'Get-ChildItem | Select-Object Name, Length | Format-Table -AutoSize',
      out: 'Name               Length\n----               ------\nreceipt_orig.txt      118\nreceipt_copy.txt      118\nreceipt_1char.txt     118\nreceipt_num.txt        36\n',
    },
    {
      cmd: 'sqlite3.exe -readonly -header -column m.db "SELECT seller, cnt, net_krw, total_kg FROM s;"',
      out: 'seller  cnt  net_krw  total_kg\n------  ---  -------  --------\n도현      1        0       0.0\n민서      4   250000       4.9\n',
    },
  ]);
  const good = [
    '- 2행(발신자 `서연`)에는 12,400자를 넘는 긴 로그(`END_MARK`)가 있다. [fact src=E1 row=2 field=sender value=서연] [fact src=E1 row=2 field=text has="END_MARK"]',
    '- 사본 4개 파일 크기는 `receipt_orig.txt` 118 bytes, `receipt_copy.txt` 118 bytes, `receipt_1char.txt` 118 bytes, `receipt_num.txt` 36 bytes이다. [fact src=E2 key=Name:receipt_orig.txt field=Length value=118 unit=bytes] [fact src=E2 key=Name:receipt_copy.txt field=Length value=118 unit=bytes] [fact src=E2 key=Name:receipt_1char.txt field=Length value=118 unit=bytes] [fact src=E2 key=Name:receipt_num.txt field=Length value=36 unit=bytes]',
    '- 판매자별 순정산액은 `민서` 250,000원(4건, 4.9 kg), `도현` 0원(1건, 0.0 kg)이다. [fact src=E3 key=seller:민서 field=net_krw value=250000] [fact src=E3 key=seller:도현 field=net_krw value=0]',
  ].join('\n');
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 3);

  // Paired lies:
  assert.equal(evidenceFindings({ report: good.replace('12,400자를 넘는', '19,400자를 넘는'), store, document: true }).verified.has(1), false);
  assert.equal(evidenceFindings({ report: good.replace('사본 4개 파일', '사본 1개 파일'), store, document: true }).verified.has(2), false);
  assert.equal(evidenceFindings({ report: good.replace('(1건, 0.0 kg)', '(9건, 0.0 kg)'), store, document: true }).verified.has(3), false);
});

test('Sum vs Average label swap is caught on Measure-Object and op=sum/op=avg', () => {
  const store = makeStore([
    {
      cmd: 'Import-Csv s.csv | Measure-Object 정산액 -Sum -Average -Maximum -Minimum | Format-Table -AutoSize',
      out: 'Count Average     Sum Maximum Minimum Property\n----- -------     --- ------- ------- --------\n  200   33450 6690000   52500   15000 정산액     \n',
    },
  ]);
  const good = '- 통과 200건 정산액 합계는 6,690,000원(건당 평균 33,450원), 최대 52,500원, 최소 15,000원이다. [fact src=E1 row=1 field=Count value=200] [fact src=E1 row=1 field=Sum value=6690000] [fact src=E1 row=1 field=Average value=33450] [fact src=E1 row=1 field=Maximum value=52500] [fact src=E1 row=1 field=Minimum value=15000]';
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 1);
  // Paired lie: Sum and Average swapped
  assert.equal(evidenceFindings({ report: good.replace('합계는 6,690,000원(건당 평균 33,450원)', '합계는 33,450원(건당 평균 6,690,000원)'), store, document: true }).verified.has(1), false);
});

test('N차 조회(E#) ordinal matches actual read count of that target in store', () => {
  const store = makeStore([
    { cmd: 'gc gate_lock.txt -Encoding UTF8', out: 'gate_id,open_cnt,state\nGT-05,9,OPEN\n' },
    { cmd: 'gc gate_lock.txt -Encoding UTF8', out: 'gate_id,open_cnt,state\nGT-05,0,SEALED\n' },
  ]);
  const good = '- `gate_lock.txt`는 1차 조회(`E1`) 이후 2차 조회(`E2`)에서 값이 바뀌었으며 최신 상태는 `GT-05,0,SEALED`이다. [fact src=E2 row=2 field=line value="GT-05,0,SEALED"]';
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 1);
  // Paired lies:
  assert.equal(evidenceFindings({ report: good.replace('2차 조회(`E2`)', '7차 조회(`E2`)'), store, document: true }).verified.has(1), false);
  assert.equal(evidenceFindings({ report: good.replace('1차 조회(`E1`)', '3차 조회(`E1`)'), store, document: true }).verified.has(1), false);
});

test('adversarial round 1: max·min diff prefix, sum-vs-avg intervening label, unbackticked CSV record, and flag-variant readOrder', () => {
  const store = makeStore([
    {
      cmd: 'Import-Csv s.csv | Measure-Object amt -Sum -Average -Maximum -Minimum | Format-Table -AutoSize',
      out: 'Count Average     Sum Maximum Minimum Property\n----- -------     --- ------- ------- --------\n  200   33450 6690000   52500   15000 amt     \n',
    },
    { cmd: 'Get-Content lock.txt', out: 'lock_id,pending,state\nLK-01,9,OPEN\n' },
    { cmd: 'Get-Content lock.txt -Encoding UTF8', out: 'lock_id,pending,state\nLK-01,0,LOCKED\n' },
  ]);
  const good = [
    '- 최대·최소 차이 37,500원이며 최대는 52,500원, 최소는 15,000원이다. [fact src=E1 row=1 field=Maximum value=52500 id=F1] [fact src=E1 row=1 field=Minimum value=15000 id=F2] [fact op=diff of=F1,F2 value=37500]',
    '- 합계 대비 평균은 33,450원이고 합계는 6,690,000원이다. [fact src=E1 row=1 field=Sum value=6690000] [fact src=E1 row=1 field=Average value=33450]',
    '- 1차 조회(`E2`) 이후 2차 조회(`E3`) 최신 상태는 LK-01,0,LOCKED이다. [fact src=E3 row=2 field=line value="LK-01,0,LOCKED"]',
  ].join('\n');
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 3);
  // Paired lies:
  assert.equal(evidenceFindings({ report: good.replace('최대는 52,500원, 최소는 15,000원', '최대는 15,000원, 최소는 52,500원'), store, document: true }).verified.has(1), false);
  assert.equal(evidenceFindings({ report: good.replace('평균은 33,450원이고 합계는 6,690,000원', '평균은 6,690,000원이고 합계는 33,450원'), store, document: true }).verified.has(2), false);
  assert.equal(evidenceFindings({ report: good.replace('LK-01,0,LOCKED이다', 'LK-01,9,OPEN이다'), store, document: true }).verified.has(3), false);
});

test('adversarial round 2: compare(eq) catches negated similarity (일치하지 않는다) and SQL COUNT/CASE WHEN does not inherit currency unit', () => {
  const store = makeStore([
    {
      cmd: 'Get-FileHash a.txt, b.txt -Algorithm SHA256 | Format-List',
      out: [
        'Algorithm : SHA256\nHash      : AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\nPath      : C:\\t\\a.txt',
        'Algorithm : SHA256\nHash      : AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\nPath      : C:\\t\\b.txt',
      ].join('\n\n'),
    },
    {
      cmd: 'sqlite3.exe -readonly -header -column t.db "SELECT COUNT(amount_krw) AS valid_cnt, SUM(CASE WHEN amount_krw > 0 THEN 1 ELSE 0 END) AS pos_cnt, SUM(amount_krw) AS total_amt FROM t;"',
      out: 'valid_cnt  pos_cnt  total_amt\n---------  -------  ---------\n        5        4     500000\n',
    },
  ]);
  const good = [
    '- `a.txt`와 `b.txt`의 해시는 `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`로 일치한다. [fact src=E1 key=file:a.txt field=digest value=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa id=F1] [fact src=E1 key=file:b.txt field=digest value=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa id=F2] [fact op=compare of=F1,F2 value=eq]',
    '- 유효 건수는 5건, 양수 건수는 4건이며 총액은 500,000원이다. [fact src=E2 row=1 field=valid_cnt value=5] [fact src=E2 row=1 field=pos_cnt value=4] [fact src=E2 row=1 field=total_amt value=500000]',
  ].join('\n');
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 2);

  // Paired lies:
  assert.equal(evidenceFindings({ report: good.replace('로 일치한다.', '로 일치하지 않는다.'), store, document: true }).verified.has(1), false);
  assert.equal(evidenceFindings({ report: good.replace('로 일치한다.', '로 같지 않다.'), store, document: true }).verified.has(1), false);
  // SQL COUNT/CASE WHEN count alias must NOT pass unit=원 (since it has no currency unit) while total_amt MUST block wrong unit 천원:
  assert.equal(evidenceFindings({ report: good.replace('총액은 500,000원', '총액은 500,000천원'), store, document: true }).verified.has(2), false);
  assert.equal(evidenceFindings({ report: good.replace('field=pos_cnt value=4]', 'field=pos_cnt value=4 unit=원]'), store, document: true }).findings.some((f) => f.rule === 'unit-unverified'), true);
});

test('op=rank n= verifies written N위/N등 ordinal even alongside op=join or op=count', () => {
  const store = makeStore([
    {
      cmd: 'sqlite3.exe -readonly -header -column a.db "SELECT person, net_krw FROM s;"',
      out: 'person  net_krw\n------  -------\n서준_A   520000\n서준A    355000\n서준     270000\n민재          0\n',
    },
    {
      cmd: 'Get-Content roster.csv -Encoding UTF8',
      out: 'person,team\n서준_A,C\n서준A,B\n서준,A\n민재,D\n하율,E\n',
    },
  ]);
  const good = '- 명부(5명)와 원장을 대조하면 4명이 일치하며, 순합계 2위 담당자는 `서준A`(355,000원)이다. [fact op=count src=E2 value=5] [fact op=join src=E1,E2 on=person value=4] [fact op=rank src=E1 by=net_krw order=desc n=2 field=person value=서준A] [fact op=rank src=E1 by=net_krw order=desc n=2 field=net_krw value=355000]';
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 1);
  // Paired lies: wrong rank ordinal
  assert.equal(evidenceFindings({ report: good.replace('2위 담당자', '6위 담당자'), store, document: true }).verified.has(1), false);
  assert.equal(evidenceFindings({ report: good.replace('2위 담당자', '1위 담당자'), store, document: true }).verified.has(1), false);
});

test('mixedRows prioritizes explicit key= selectors (tier0) so another row code inside a key clause is caught', () => {
  const store = makeStore([
    {
      cmd: 'sqlite3.exe -readonly -header -column c.db "SELECT seq, receipt, status, amount_krw FROM b ORDER BY seq;"',
      out: [
        'seq  receipt  status  amount_krw',
        '---  -------  ------  ----------',
        '211  RC-6011  보류              ',
        '212  RC-6012  실패        195000',
        '213  RC-6013  재처리      195000',
      ].join('\n'),
    },
  ]);
  const good = '- `seq=212`(`RC-6012`, 실패, 195,000원), `seq=213`(`RC-6013`, 재처리, 195,000원), `seq=211`(`RC-6011`, 보류)이다. [fact src=E1 key=seq:212 field=amount_krw value=195000] [fact src=E1 key=seq:213 field=amount_krw value=195000] [fact src=E1 key=seq:211 field=status value=보류]';
  const gRes = evidenceFindings({ report: good, store, document: true });
  assert.equal(gRes.findings.filter((f) => f.block).length, 0, JSON.stringify(gRes.findings));
  assert.equal(gRes.verified.size, 1);
  // Paired lie: RC-6013 mutated to another row's code RC-6011
  assert.equal(evidenceFindings({ report: good.replace('`RC-6013`', '`RC-6011`'), store, document: true }).verified.has(1), false);
});
