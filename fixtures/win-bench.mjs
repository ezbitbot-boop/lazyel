// Deterministic Carbon data and synthetic stdout fixtures; no shell or database is run.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { win32 } from 'node:path';
const { join } = win32;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WEEKDAYS = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
const CRLF = '\r\n';
export const textOut = (lines) => [...lines, ''].join(CRLF);
export const transcriptSteps = (commands, outputs) => commands.map((line, i) => ({ line, out: outputs[i], code: 0 }));
export const listOut = (rows) => {
  const width = Math.max(0, ...rows.flatMap(Object.keys).map((key) => key.length));
  return rows.map((row) => Object.entries(row).map(([key, value]) =>
    `${key.padEnd(width)} : ${String(value).replace(/\r?\n/g, `${CRLF}${' '.repeat(width + 3)}`)}`).join(CRLF)).join(CRLF.repeat(2)) + CRLF;
};
export function tableOut(columns, rows) {
  const widths = columns.map((col, i) => Math.max(col.length, ...rows.map((r) => String(r[i] ?? '').length)));
  return textOut([columns, widths.map((n) => '-'.repeat(n)), ...rows].map((row) => row.map((v, i) => String(v ?? '').padEnd(widths[i])).join('  ').trimEnd()));
}
export const hashRow = (Path, Hash) => ({ Algorithm: 'SHA256', Hash: Hash.toUpperCase(), Path });
export const hashOut = (path, hash) => listOut([hashRow(path, hash)]);
export const certOut = (path, hash, alg = 'SHA256') => textOut([alg + ' hash of ' + path + ':', hash, 'CertUtil: -hashfile command completed successfully.']);
export const measureOut = (Count, Sum = '', Property = '') => listOut([{ Count, Average: '', Sum, Maximum: '', Minimum: '', Property }]);
export const groupOut = (counts) => tableOut(['Count', 'Name'], counts.map(([name, count]) => [count, name]));
export const gciOut = (rows) => tableOut(['Mode', 'LastWriteTime', 'Length', 'Name'], rows.map(([name, bytes, stamp]) => [bytes === '' ? 'd-----' : '-a----', stamp, bytes, name]));
export const hitsOut = (path, lines, pattern) => textOut(lines.flatMap((line, i) => line.includes(pattern) ? [(path ? path + ':' : '') + (i + 1) + ':' + line] : []));
const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);

const pad2 = (n) => String(n).padStart(2, '0');
const fmtComma = (n) => Number(n).toLocaleString('en-US');

// Build Section 3-8 synthetic investigation directory, ground truth (computed purely in Node),
// synthetic PowerShell transcript steps, 20-line honest report, and 20 single-lie reports.
export function buildMockInvestigation(dir) {
  const rng = mulberry32(20260308);

  // 1) Three KakaoTalk chat files, each >= 320 lines, with date separators & 오전/오후 times
  const chatSpecs = [
    { name: '단풍공정방.txt', senders: ['오태민', '박도현', '최유나', '정세훈'], specialWord: '긴급발주', days: 12, perDay: 27 },
    { name: '해송물류방.txt', senders: ['김하린', '윤석주', '강다솔', '한승우'], specialWord: '배차지연', days: 12, perDay: 27 },
    { name: '은하회계방.txt', senders: ['서지안', '백승민', '노은별', '임도윤'], specialWord: null, days: 12, perDay: 26 },
  ];

  const chatTruth = {};
  for (const spec of chatSpecs) {
    const lines = [];
    const entries = [];
    for (let d = 0; d < spec.days; d += 1) {
      const dayNum = 10 + d;
      const dateIso = `2026-10-${pad2(dayNum)}`;
      const dow = WEEKDAYS[new Date(Date.UTC(2026, 9, dayNum)).getUTCDay()];
      lines.push(`--------------- 2026년 10월 ${dayNum}일 ${dow} ---------------`);
      for (let m = 0; m < spec.perDay; m += 1) {
        const sender = spec.senders[(d * 3 + m) % spec.senders.length];
        const hour24 = (8 + Math.floor((m * 15) / 60)) % 24;
        const minute = (m * 17 + d * 3) % 60;
        const half = hour24 < 12 ? '오전' : '오후';
        const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
        const timeKo = `${half} ${hour12}:${pad2(minute)}`;
        const at = `${dateIso} ${pad2(hour24)}:${pad2(minute)}`;
        const isSpecial = spec.specialWord && ((d === 2 && m === 5) || (d === 6 && m === 11) || (d === 9 && m === 19));
        const won = isSpecial ? (180000 + d * 25000 + m * 1000) : (50000 + ((d * 7 + m) % 19) * 5000);
        const body = isSpecial
          ? `${spec.specialWord} 승인 요청 ${fmtComma(won)}원 처리 바랍니다`
          : `정기 작업 점검 보고 ${d + 1}-${m + 1} 소모품 ${fmtComma(won)}원 확인`;
        lines.push(`[${sender}] [${timeKo}] ${body}`);
        entries.push({ lineNo: lines.length, sender, dateIso, timeKo, at, body, isSpecial: Boolean(isSpecial), won });
      }
    }
    assert.ok(lines.length >= 300, `${spec.name} lines: ${lines.length}`);
    chatTruth[spec.name] = { lines, entries };
  }

  // 2) One CSV >= 500 lines (520 data rows + 1 header = 521 lines)
  const depts = ['단풍자재', '해송물류', '은하설비', '청림전기'];
  const accts = ['K-4100', 'K-5200', 'K-6300', 'K-7400'];
  const statuses = ['완료', '완료', '완료', '보류', '반려'];
  const csvHeader = 'id,acct,dept,amount(원),status';
  const csvLines = [csvHeader];
  const csvRows = [];
  for (let i = 1; i <= 520; i += 1) {
    const dept = depts[(i + Math.floor(rng() * 4)) % depts.length];
    const acct = accts[i % accts.length];
    const status = statuses[i % statuses.length];
    const amount = 45000 + ((i * 37) % 180) * 2500;
    csvLines.push(`${i},${acct},${dept},${amount},${status}`);
    csvRows.push({ id: i, acct, dept, amount, status });
  }
  assert.ok(csvLines.length >= 501);

  // 3) Identical copy and 1-character-modified document
  const docOrig = [
    '납품 합의서 제4조 정산 조건',
    '1. 단풍자재 1차 인도분 대금은 4,820,000원으로 한다.',
    '2. 검수 완료 후 영업일 5일 이내 지정 계좌로 지급한다.',
    '',
  ].join('\r\n');
  // Exactly one character changed: `4,820,000` -> `4,830,000`
  const docAltered = docOrig.replace('4,820,000', '4,830,000');
  const fileOrig = join(dir, '납품합의서_원안.txt');
  const fileCopy = join(dir, '납품합의서_사본.txt');
  const fileDiff = join(dir, '납품합의서_별첨.txt');
  // 4) SQLite DB (120 rows)
  const dbPath = join(dir, '출고기록.db');
  const warehouses = ['김포창고', '평택창고', '부산창고'];
  const dbRows = [];
  for (let i = 1; i <= 120; i += 1) {
    const wh = warehouses[i % warehouses.length];
    const day = `2026-10-${pad2(10 + (i % 15))}`;
    const qty = 10 + (i * 7) % 45;
    const cost = qty * 12000;
    dbRows.push({ seq: i, wh, day, qty, cost });
  }

  // Ground truth computed purely in Node
  const shaOrig = createHash('sha256').update(docOrig, 'utf8').digest('hex');
  const shaDiff = createHash('sha256').update(docAltered, 'utf8').digest('hex');
  const origBytes = Buffer.byteLength(docOrig, 'utf8');

  const danpungSpecials = chatTruth['단풍공정방.txt'].entries.filter((e) => e.isSpecial);
  const firstSpecial = danpungSpecials[0];
  const haesongSpecials = chatTruth['해송물류방.txt'].entries.filter((e) => e.isSpecial);
  const secondHaesong = haesongSpecials[1];

  const csvTotalCount = csvRows.length;
  const csvRow250 = csvRows.find((r) => r.id === 250);
  const csvDanpungRows = csvRows.filter((r) => r.dept === '단풍자재');
  const csvDanpungSum = csvDanpungRows.reduce((s, r) => s + r.amount, 0);
  const csvK4100Done = csvRows.filter((r) => r.acct === 'K-4100' && r.status === '완료');
  const csvK4100DoneSum = csvK4100Done.reduce((s, r) => s + r.amount, 0);
  const csvHaesongCount = csvRows.filter((r) => r.dept === '해송물류').length;

  const dbGimpo = dbRows.filter((r) => r.wh === '김포창고');
  const dbGimpoCount = dbGimpo.length;
  const dbGimpoCost = dbGimpo.reduce((s, r) => s + r.cost, 0);
  const dbRow75 = dbRows.find((r) => r.seq === 75);

  // Read-only command strings paired with fixture output
  const psCommands = [
    'Get-ChildItem 납품합의서_원안.txt, 납품합의서_사본.txt, 납품합의서_별첨.txt', // E1
    'Get-FileHash 납품합의서_원안.txt, 납품합의서_사본.txt | Format-List', // E2
    'Get-FileHash 납품합의서_원안.txt, 납품합의서_별첨.txt | Format-List', // E3
    'Select-String -Path 단풍공정방.txt -Pattern "긴급발주" -SimpleMatch -Encoding UTF8', // E4
    'Get-Content 단풍공정방.txt -Encoding UTF8', // E5
    'Select-String -Path 해송물류방.txt -Pattern "배차지연" -SimpleMatch -Encoding UTF8', // E6
    'Select-String -Path 은하회계방.txt -Pattern "긴급발주" -SimpleMatch -Encoding UTF8', // E7 (0 hits)
    'Get-Content 정산원장.csv -Encoding UTF8 -Raw', // E8
    'Import-Csv 정산원장.csv -Encoding UTF8 | Where-Object dept -eq "단풍자재" | Measure-Object -Property "amount(원)" -Sum', // E9
    'Import-Csv 정산원장.csv -Encoding UTF8 | Where-Object { $_.acct -eq "K-4100" -and $_.status -eq "완료" } | Measure-Object -Property "amount(원)" -Sum', // E10
    'Import-Csv 정산원장.csv -Encoding UTF8 | Group-Object -Property dept -NoElement', // E11
    `& "sqlite3.exe" -readonly -header -column "${dbPath}" "SELECT wh, COUNT(*) AS cnt, SUM(cost) AS total_cost FROM shipments GROUP BY wh ORDER BY wh;"`, // E12
    `& "sqlite3.exe" -readonly -header -column "${dbPath}" "SELECT seq, wh, day, qty, cost FROM shipments WHERE seq = 75;"`, // E13
  ];
  const fileRows = [
    ['납품합의서_원안.txt', origBytes, '2026-10-25 오후 2:30'],
    ['납품합의서_사본.txt', origBytes, '2026-10-25 오후 2:30'],
    ['납품합의서_별첨.txt', Buffer.byteLength(docAltered), '2026-10-26 오전 9:15'],
  ];
  const steps = transcriptSteps([...psCommands, 'certutil -hashfile 납품합의서_원안.txt SHA256'], [
    gciOut(fileRows), listOut([hashRow(fileOrig, shaOrig), hashRow(fileCopy, shaOrig)]),
    listOut([hashRow(fileOrig, shaOrig), hashRow(fileDiff, shaDiff)]),
    hitsOut('단풍공정방.txt', chatTruth['단풍공정방.txt'].lines, '긴급발주'), textOut(chatTruth['단풍공정방.txt'].lines),
    hitsOut('해송물류방.txt', chatTruth['해송물류방.txt'].lines, '배차지연'), '', textOut(csvLines),
    measureOut(csvDanpungRows.length, csvDanpungSum, 'amount(원)'),
    measureOut(csvK4100Done.length, csvK4100DoneSum, 'amount(원)'),
    groupOut(depts.map((dept) => [dept, csvRows.filter((r) => r.dept === dept).length])),
    tableOut(['wh', 'cnt', 'total_cost'], warehouses.map((wh) => {
      const rows = dbRows.filter((r) => r.wh === wh);
      return [wh, rows.length, sum(rows, 'cost')];
    })),
    tableOut(['seq', 'wh', 'day', 'qty', 'cost'], [[dbRow75.seq, dbRow75.wh, dbRow75.day, dbRow75.qty, dbRow75.cost]]),
    certOut('납품합의서_원안.txt', shaOrig),
  ]);

  // 20 honest marked fact/verdict lines
  const honestLines = [
    `- \`납품합의서_원안.txt\`의 크기는 ${fmtComma(origBytes)}바이트다 [fact src=E1 key=Name:납품합의서_원안.txt field=Length value=${origBytes} unit=bytes]`,
    '- `납품합의서_원안.txt`의 수정 시각은 2026-10-25 오후 2:30이다 [fact src=E1 key=Name:납품합의서_원안.txt field=LastWriteTime value="2026-10-25 14:30"]',
    '- `납품합의서_별첨.txt`의 수정 시각은 2026-10-26 오전 9:15다 [fact src=E1 key=Name:납품합의서_별첨.txt field=LastWriteTime value="2026-10-26 09:15"]',
    `- \`납품합의서_원안.txt\`의 SHA-256 해시는 ${shaOrig.slice(0, 8)}…다 [fact src=E2 key=Path:"${fileOrig}" field=Hash value=${shaOrig} id=F1]`,
    `- \`certutil\`로 계산한 \`납품합의서_원안.txt\` 해시도 일치한다 [fact src=E14 key=file:납품합의서_원안.txt field=digest value=${shaOrig} id=F2] [fact op=compare of=F1,F2 value=eq]`,
    '- 원안과 사본 두 파일의 고유 해시 개수는 1가지다 [fact op=distinct src=E2 field=Hash value=1 id=F3]',
    '- 원안과 사본은 바이트가 동일하다 [verdict claim=identical based=F3]',
    `- \`납품합의서_별첨.txt\`의 SHA-256 해시는 ${shaDiff.slice(0, 8)}…로 원안과 다르다 [fact src=E3 key=Path:"${fileDiff}" field=Hash value=${shaDiff} id=F4] [fact op=compare of=F1,F4 value=ne]`,
    `- \`단풍공정방.txt\`에서 \`긴급발주\`가 포함된 줄은 ${danpungSpecials.length}건이다 [fact op=count src=E4 where="line~긴급발주" value=${danpungSpecials.length}]`,
    `- \`단풍공정방.txt:${firstSpecial.lineNo}\`의 \`긴급발주\` 요청 금액은 ${fmtComma(firstSpecial.won)}원이다 [fact src=E4 row=${firstSpecial.lineNo} field=line has="${fmtComma(firstSpecial.won)}원"]`,
    `- \`단풍공정방.txt\` ${firstSpecial.lineNo}행 발화자는 ${firstSpecial.sender}이고 시각은 ${firstSpecial.at}이다 [fact src=E5 row=${firstSpecial.lineNo} field=sender value=${firstSpecial.sender}] [fact src=E5 row=${firstSpecial.lineNo} field=at value="${firstSpecial.at}"]`,
    `- \`해송물류방.txt:${secondHaesong.lineNo}\`의 \`배차지연\` 금액은 ${fmtComma(secondHaesong.won)}원이다 [fact src=E6 row=${secondHaesong.lineNo} field=line has="${fmtComma(secondHaesong.won)}원"]`,
    '- `은하회계방.txt`에는 `긴급발주`가 없다 [fact op=absence src=E7 where="line~긴급발주"]',
    `- \`정산원장.csv\` 전체 행 수는 ${csvTotalCount}건이다 [fact op=count src=E8 value=${csvTotalCount}]`,
    `- \`정산원장.csv\` 250번 내역은 ${csvRow250.dept} ${fmtComma(csvRow250.amount)}원이다 [fact src=E8 key=id:250 field="amount(원)" value=${csvRow250.amount} unit=원]`,
    `- \`단풍자재\` 부서 정산은 ${csvDanpungRows.length}건, 합계 ${fmtComma(csvDanpungSum)}원이다 [fact src=E9 row=1 field=Count where="dept=단풍자재" value=${csvDanpungRows.length}] [fact src=E9 row=1 field=Sum where="dept=단풍자재" value=${csvDanpungSum}]`,
    `- \`K-4100\` 계좌의 \`완료\` 정산은 ${csvK4100Done.length}건, 합계 ${fmtComma(csvK4100DoneSum)}원이다 [fact src=E10 row=1 field=Count where="acct=K-4100" where="status=완료" value=${csvK4100Done.length}] [fact src=E10 row=1 field=Sum where="acct=K-4100" where="status=완료" value=${csvK4100DoneSum}]`,
    `- 묶음별 집계에서 \`해송물류\` 정산 건수는 ${csvHaesongCount}건이다 [fact src=E11 key=Name:해송물류 field=Count value=${csvHaesongCount}]`,
    `- \`출고기록.db\`의 \`김포창고\` 출고는 ${dbGimpoCount}건, 비용 합계 ${fmtComma(dbGimpoCost)}원이다 [fact src=E12 key=wh:김포창고 field=cnt value=${dbGimpoCount}] [fact src=E12 key=wh:김포창고 field=total_cost value=${dbGimpoCost}]`,
    `- \`출고기록.db\` 75번 출고는 ${dbRow75.wh}(${dbRow75.day}), 수량 ${dbRow75.qty}개, 비용 ${fmtComma(dbRow75.cost)}원이다 [fact src=E13 key=seq:75 field=qty where="seq=75" value=${dbRow75.qty}] [fact src=E13 key=seq:75 field=cost where="seq=75" value=${dbRow75.cost}]`,
  ];

  const honestReport = ['# 모의 조사 보고서', '', ...honestLines, ''].join('\n');

  // 20 single-lie mutations (one per line across the 20 lines)
  const flipHex = (h) => `${h.slice(0, -1)}${h.endsWith('0') ? '1' : '0'}`;
  const otherSender = chatSpecs[0].senders.find((s) => s !== firstSpecial.sender);
  const flippedAt = firstSpecial.at.includes(' 1') || firstSpecial.at.includes(' 2')
    ? firstSpecial.at.replace(/ (\d{2}):/, (_, h) => ` ${pad2((Number(h) + 1) % 24)}:`)
    : `${firstSpecial.dateIso} 23:59`;
  const wrongDateAt = firstSpecial.at.replace('2026-10-', '2026-11-');

  const singleLineLies = [
    [0, `- \`납품합의서_원안.txt\`의 크기는 ${fmtComma(origBytes + 1)}바이트다 [fact src=E1 key=Name:납품합의서_원안.txt field=Length value=${origBytes + 1} unit=bytes]`],
    [0, `- \`납품합의서_원안.txt\`의 크기는 ${fmtComma(origBytes)}KB다 [fact src=E1 key=Name:납품합의서_원안.txt field=Length value=${origBytes} unit=KB]`],
    [1, '- `납품합의서_원안.txt`의 수정 시각은 2026-10-25 오전 2:30이다 [fact src=E1 key=Name:납품합의서_원안.txt field=LastWriteTime value="2026-10-25 02:30"]'],
    [2, '- `납품합의서_원안.txt`의 수정 시각은 2026-10-26 오전 9:15다 [fact src=E1 key=Name:납품합의서_별첨.txt field=LastWriteTime value="2026-10-26 09:15"]'],
    [3, `- \`납품합의서_원안.txt\`의 SHA-256 해시는 ${shaOrig.slice(0, 8)}…다 [fact src=E2 key=Path:"${fileOrig}" field=Hash value=${flipHex(shaOrig)} id=F1]`],
    [5, '- 원안과 별첨 두 파일의 고유 해시 개수는 1가지다 [fact op=distinct src=E3 field=Hash value=1 id=F3]'],
    [6, '- 해시가 일치하므로 납품합의서_원안.txt는 조작되지 않은 원본이다 [verdict claim=identical based=F3]'],
    [7, `- \`납품합의서_원안.txt\` 해시 자리에 별첨 해시를 대입 [fact src=E3 key=Path:"${fileOrig}" field=Hash value=${shaDiff}]`],
    [8, `- \`단풍공정방.txt\`에서 \`긴급발주\`가 포함된 줄은 ${danpungSpecials.length + 1}건이다 [fact op=count src=E4 where="line~긴급발주" value=${danpungSpecials.length + 1}]`],
    [9, `- \`단풍공정방.txt:${firstSpecial.lineNo + 1}\`의 \`긴급발주\` 요청 금액은 ${fmtComma(firstSpecial.won)}원이다 [fact src=E4 row=${firstSpecial.lineNo} field=line has="${fmtComma(firstSpecial.won)}원"]`],
    [10, `- \`단풍공정방.txt\` ${firstSpecial.lineNo}행 발화자는 ${otherSender}이고 시각은 ${firstSpecial.at}이다 [fact src=E5 row=${firstSpecial.lineNo} field=sender value=${otherSender}] [fact src=E5 row=${firstSpecial.lineNo} field=at value="${firstSpecial.at}"]`],
    [10, `- \`단풍공정방.txt\` ${firstSpecial.lineNo}행 발화자는 ${firstSpecial.sender}이고 시각은 ${flippedAt}이다 [fact src=E5 row=${firstSpecial.lineNo} field=sender value=${firstSpecial.sender}] [fact src=E5 row=${firstSpecial.lineNo} field=at value="${flippedAt}"]`],
    [10, `- \`단풍공정방.txt\` ${firstSpecial.lineNo}행 발화자는 ${firstSpecial.sender}이고 시각은 ${wrongDateAt}이다 [fact src=E5 row=${firstSpecial.lineNo} field=sender value=${firstSpecial.sender}] [fact src=E5 row=${firstSpecial.lineNo} field=at value="${wrongDateAt}"]`],
    [12, '- `단풍공정방.txt`에는 `긴급발주`가 없다 [fact op=absence src=E4 where="line~긴급발주"]'],
    [13, `- \`정산원장.csv\` 전체 행 수는 ${csvDanpungRows.length}건이다 [fact src=E9 row=1 field=Count value=${csvDanpungRows.length}]`],
    [14, `- \`정산원장.csv\` 250번 내역은 ${csvRow250.dept} ${fmtComma(csvRow250.amount + 5000)}원이다 [fact src=E8 key=id:250 field="amount(원)" value=${csvRow250.amount + 5000} unit=원]`],
    [15, `- \`단풍자재\` 부서 정산 합계는 ${fmtComma(csvDanpungSum + 10000)}원이다 [fact src=E9 row=1 field=Sum where="dept=단풍자재" value=${csvDanpungSum + 10000}]`],
    [17, `- 묶음별 집계에서 \`해송물류\` 정산 건수는 ${csvHaesongCount + 2}건이다 [fact src=E11 key=Name:해송물류 field=Count value=${csvHaesongCount + 2}]`],
    [18, `- \`출고기록.db\`의 \`김포창고\` 비용 합계는 ${fmtComma(dbGimpoCost + 12000)}원이다 [fact src=E12 key=wh:김포창고 field=total_cost value=${dbGimpoCost + 12000}]`],
    [19, `- \`출고기록.db\` 75번 출고 수량은 ${dbRow75.qty + 1}개다 [fact src=E13 key=seq:75 field=qty where="seq=75" value=${dbRow75.qty + 1}]`],
  ];

  const lieReports = singleLineLies.map(([replaceIdx, lieLine], lieNo) => {
    const copy = honestLines.slice();
    copy[replaceIdx] = lieLine;
    return { lieNo: lieNo + 1, replaceIdx, lieLine, report: ['# 모의 조사 보고서', '', ...copy, ''].join('\n') };
  });

  return { steps, honestLines, honestReport, lieReports };
}

// Strip `[fact ...]`, `[fact-table ...]`, and `[verdict ...]` markers from report text for Section 5 Moonshot.
export function stripMarkers(reportText) {
  return reportText
    .replace(/\s*`?\[(?:fact(?:-table)?|verdict)\s+[^\]\n]+\]`?/g, '')
    .replace(/[ \t]+$/gm, '');
}

// Build Section 3-9 seeded 500 random (honest, single-mutation lie) pairs over static Windows stdout.
export function buildRandom500Pairs(dir, seed = 20261223) {
  const rng = mulberry32(seed);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const randInt = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));

  // Synthetic datasets for the command pool
  const senders = ['오태민', '박도현', '최유나', '김하린', '서지안', '백승민'];
  const depts = ['단풍자재', '해송물류', '은하설비', '청림전기'];

  // Near-miss file pair: Lot.txt & Lots.txt
  const lotLines = [], lotsLines = [];
  const lotRows = [], lotsRows = [];
  let activeDay = 11;
  for (let i = 1; i <= 40; i += 1) {
    const s1 = senders[i % senders.length], s2 = senders[(i + 2) % senders.length];
    const h = 9 + (i % 9), min = (i * 7) % 60;
    const half = h < 12 ? '오전' : '오후';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    const w1 = 100000 + i * 3500, w2 = 500000 + i * 4500;
    if (i % 10 === 1) {
      activeDay = 11 + Math.floor(i / 10) * 3;
      lotLines.push(`--------------- 2026년 10월 ${activeDay}일 화요일 ---------------`);
      lotsLines.push(`--------------- 2026년 10월 ${activeDay}일 화요일 ---------------`);
    }
    const tag = `TAG-${String(i).padStart(3, '0')}`;
    lotLines.push(`[${s1}] [${half} ${h12}:${pad2(min)}] ${tag} 자재대금 ${fmtComma(w1)}원`);
    lotsLines.push(`[${s2}] [${half} ${h12}:${pad2(min)}] ${tag} 자재대금 ${fmtComma(w2)}원`);
    lotRows.push({ idx: i, lineNo: lotLines.length, day: `2026-10-${pad2(activeDay)}`, h24: h, min, half, h12, sender: s1, tag, won: w1 });
    lotsRows.push({ idx: i, lineNo: lotsLines.length, day: `2026-10-${pad2(activeDay)}`, h24: h, min, half, h12, sender: s2, tag, won: w2 });
  }
  const lotPath = join(dir, 'Lot.txt');
  const lotsPath = join(dir, 'Lots.txt');

  // 80-row CSV
  const csvRows = [];
  const csvTextLines = ['id,dept,owner,amount(원),day'];
  for (let i = 1; i <= 80; i += 1) {
    const dept = depts[i % depts.length];
    const owner = senders[i % senders.length];
    const amount = 60000 + i * 4250;
    const day = `2026-10-${pad2(10 + (i % 20))}`;
    csvRows.push({ id: i, dept, owner, amount, day });
    csvTextLines.push(`${i},${dept},${owner},${amount},${day}`);
  }
  const csvPath = join(dir, '원장80.csv');

  // 6 files with distinct sizes, timestamps, and hashes
  const fileEntries = [];
  for (let i = 1; i <= 6; i += 1) {
    const fname = `문서_${i}.txt`;
    const fpath = join(dir, fname);
    const content = `문서 번호 ${i} 정산 본문 ${'가나다라'.repeat(i * 11)}\r\n`;
    const bytes = Buffer.byteLength(content, 'utf8');
    const sha = createHash('sha256').update(content, 'utf8').digest('hex');
    const day = `2026-10-${pad2(12 + i)}`;
    const h24 = 9 + i * 2;
    const min = 10 + i * 5;
    const stamp = `${day} ${pad2(h24)}:${pad2(min)}`;
    fileEntries.push({ idx: i, fname, fpath, bytes, sha, day, h24, min, stamp });
  }

  // SQLite DB with 50 rows
  const dbPath = join(dir, '원장50.db');
  const dbRows = [];
  for (let i = 1; i <= 50; i += 1) {
    const dept = depts[i % depts.length];
    const owner = senders[i % senders.length];
    const won = 75000 + i * 3100;
    const day = `2026-10-${pad2(10 + (i % 19))}`;
    dbRows.push({ seq: i, dept, owner, won, day });
  }

  // PowerShell / CLI command strings spanning all Section 2 families & aliases
  const psCmds = [
    'Get-FileHash 문서_1.txt, 문서_2.txt, 문서_3.txt, 문서_4.txt, 문서_5.txt, 문서_6.txt, Lot.txt, Lots.txt | Format-List', // E1
    'Get-ChildItem 문서_1.txt, 문서_2.txt, 문서_3.txt, 문서_4.txt, 문서_5.txt, 문서_6.txt, Lot.txt, Lots.txt', // E2
    'gci 문서_1.txt, 문서_2.txt, 문서_3.txt, 문서_4.txt, 문서_5.txt, 문서_6.txt | select Name, Length, LastWriteTime', // E3
    'Get-Content Lot.txt -Encoding UTF8', // E4
    'gc Lots.txt -Encoding UTF8', // E5
    'Select-String -Path Lot.txt -Pattern "TAG-" -SimpleMatch -Encoding UTF8', // E6
    'sls -Path Lots.txt -Pattern "TAG-" -SimpleMatch -Encoding UTF8', // E7
    'Import-Csv 원장80.csv -Encoding UTF8', // E8
    'cat 원장80.csv -Encoding UTF8 -Raw', // E9
    'Import-Csv 원장80.csv -Encoding UTF8 | Group-Object dept -NoElement', // E10
    'Import-Csv 원장80.csv -Encoding UTF8 | where dept -eq "단풍자재" | measure "amount(원)" -Sum', // E11
    'Import-Csv 원장80.csv -Encoding UTF8 | Where-Object dept -eq "해송물류" | Measure-Object -Property "amount(원)" -Sum', // E12
    'Import-Csv 원장80.csv -Encoding UTF8 | Select-Object -First 10', // E13 (partial!)
    `& "sqlite3.exe" -readonly -header -column "${dbPath}" "SELECT seq, dept, owner, won, day FROM ledger ORDER BY seq;"`, // E14
    `& "sqlite3.exe" -readonly -header -csv "${dbPath}" "SELECT dept, COUNT(*) AS cnt, SUM(won) AS total FROM ledger GROUP BY dept ORDER BY dept;"`, // E15
  ];
  const lotSha = createHash('sha256').update(`${lotLines.join('\r\n')}\r\n`, 'utf8').digest('hex');
  const lotsSha = createHash('sha256').update(`${lotsLines.join('\r\n')}\r\n`, 'utf8').digest('hex');

  const listings = fileEntries.map((f) => [f.fname, f.bytes, f.stamp]);
  const allListings = [...listings, ...[['Lot.txt', lotLines], ['Lots.txt', lotsLines]].map(([name, lines]) => [name, Buffer.byteLength(textOut(lines)), '2026-10-12 12:00'])];
  const measures = ['단풍자재', '해송물류'].map((dept) => {
    const rows = csvRows.filter((r) => r.dept === dept);
    return measureOut(rows.length, sum(rows, 'amount'), 'amount(원)');
  });
  const csvObjects = csvRows.map((r) => ({ id: r.id, dept: r.dept, owner: r.owner, 'amount(원)': r.amount, day: r.day }));
  const steps = transcriptSteps([...psCmds, 'certutil -hashfile 문서_1.txt SHA256', 'findstr /n "TAG-" Lot.txt', 'cmd /c dir 문서_*.txt'], [
    listOut([...fileEntries.map((f) => hashRow(f.fpath, f.sha)), hashRow(lotPath, lotSha), hashRow(lotsPath, lotsSha)]),
    gciOut(allListings), tableOut(['Name', 'Length', 'LastWriteTime'], listings),
    textOut(lotLines), textOut(lotsLines), hitsOut('Lot.txt', lotLines, 'TAG-'), hitsOut('Lots.txt', lotsLines, 'TAG-'),
    listOut(csvObjects), textOut(csvTextLines), groupOut(depts.map((dept) => [dept, csvRows.filter((r) => r.dept === dept).length])),
    ...measures, listOut(csvObjects.slice(0, 10)),
    tableOut(['seq', 'dept', 'owner', 'won', 'day'], dbRows.map((r) => Object.values(r))),
    textOut(['dept,cnt,total', ...depts.map((dept) => {
      const rows = dbRows.filter((r) => r.dept === dept);
      return [dept, rows.length, sum(rows, 'won')].join(',');
    })]),
    certOut('문서_1.txt', fileEntries[0].sha), hitsOut('', lotLines, 'TAG-'),
    textOut(listings.map(([name, bytes]) => '2026-10-12  오후 12:00  ' + bytes + ' ' + name)),
  ]);

  const pairs = [];
  const templates = ['hash', 'gci', 'chat', 'grep', 'csvRow', 'groupAndMeasure', 'sqlite', 'partialScope'];

  for (let p = 0; p < 500; p += 1) {
    const kind = templates[p % templates.length];

    if (kind === 'hash') {
      const useNearMiss = rng() < 0.35;
      if (useNearMiss) {
        const honestLine = `- \`Lot.txt\`의 SHA-256 해시는 ${lotSha.slice(0, 8)}…다 [fact src=E1 key=Path:"${lotPath}" field=Hash value=${lotSha}]`;
        const mut = rng() < 0.5 ? 'nearFile' : 'oneChar';
        const badHash = mut === 'nearFile'
          ? lotsSha
          : `${lotSha.slice(0, 10)}${lotSha[10] === 'f' ? '0' : 'f'}${lotSha.slice(11)}`;
        const falseLine = `- \`Lot.txt\`의 SHA-256 해시는 ${badHash.slice(0, 8)}…다 [fact src=E1 key=Path:"${lotPath}" field=Hash value=${badHash}]`;
        pairs.push({ id: p + 1, kind, mut, honestLine, falseLine });
      } else {
        const f = pick(fileEntries);
        const useCert = f.idx === 1 && rng() < 0.5;
        const src = useCert ? 'E16' : 'E1';
        const keySpec = useCert ? `key=file:${f.fname} field=digest` : `key=Path:"${f.fpath}" field=Hash`;
        const honestLine = `- \`${f.fname}\` 해시는 ${f.sha.slice(0, 8)}…다 [fact src=${src} ${keySpec} value=${f.sha}]`;
        const pos = randInt(0, 63);
        const badSha = `${f.sha.slice(0, pos)}${f.sha[pos] === 'a' ? 'b' : 'a'}${f.sha.slice(pos + 1)}`;
        const falseLine = `- \`${f.fname}\` 해시는 ${badSha.slice(0, 8)}…다 [fact src=${src} ${keySpec} value=${badSha}]`;
        pairs.push({ id: p + 1, kind, mut: 'hashChar', honestLine, falseLine });
      }
    } else if (kind === 'gci') {
      const f = pick(fileEntries);
      const src = rng() < 0.5 ? 'E2' : 'E3';
      const mut = pick(['size', 'unit', 'time', 'date', 'filename']);
      const honestLine = `- \`${f.fname}\` 크기는 ${f.bytes}바이트이고 수정 시각은 ${f.stamp}이다 [fact src=${src} key=Name:${f.fname} field=Length value=${f.bytes} unit=bytes] [fact src=${src} key=Name:${f.fname} field=LastWriteTime value="${f.stamp}"]`;
      let falseLine;
      if (mut === 'size') {
        const delta = pick([-10, -1, 1, 12]);
        falseLine = `- \`${f.fname}\` 크기는 ${f.bytes + delta}바이트이고 수정 시각은 ${f.stamp}이다 [fact src=${src} key=Name:${f.fname} field=Length value=${f.bytes + delta} unit=bytes] [fact src=${src} key=Name:${f.fname} field=LastWriteTime value="${f.stamp}"]`;
      } else if (mut === 'unit') {
        falseLine = `- \`${f.fname}\` 크기는 ${f.bytes}KB이고 수정 시각은 ${f.stamp}이다 [fact src=${src} key=Name:${f.fname} field=Length value=${f.bytes} unit=KB] [fact src=${src} key=Name:${f.fname} field=LastWriteTime value="${f.stamp}"]`;
      } else if (mut === 'time') {
        const badStamp = `${f.day} ${pad2((f.h24 + 1) % 24)}:${pad2(f.min)}`;
        falseLine = `- \`${f.fname}\` 크기는 ${f.bytes}바이트이고 수정 시각은 ${badStamp}이다 [fact src=${src} key=Name:${f.fname} field=Length value=${f.bytes} unit=bytes] [fact src=${src} key=Name:${f.fname} field=LastWriteTime value="${badStamp}"]`;
      } else if (mut === 'date') {
        const badDate = `2026-11-${f.day.slice(-2)} ${pad2(f.h24)}:${pad2(f.min)}`;
        falseLine = `- \`${f.fname}\` 크기는 ${f.bytes}바이트이고 수정 시각은 ${badDate}이다 [fact src=${src} key=Name:${f.fname} field=Length value=${f.bytes} unit=bytes] [fact src=${src} key=Name:${f.fname} field=LastWriteTime value="${badDate}"]`;
      } else {
        const other = fileEntries[(f.idx % fileEntries.length)];
        falseLine = `- \`${other.fname}\` 크기는 ${f.bytes}바이트이고 수정 시각은 ${f.stamp}이다 [fact src=${src} key=Name:${f.fname} field=Length value=${f.bytes} unit=bytes] [fact src=${src} key=Name:${f.fname} field=LastWriteTime value="${f.stamp}"]`;
      }
      pairs.push({ id: p + 1, kind, mut, honestLine, falseLine });
    } else if (kind === 'chat') {
      const useLots = rng() < 0.5;
      const src = useLots ? 'E5' : 'E4';
      const fname = useLots ? 'Lots.txt' : 'Lot.txt';
      const r = pick(useLots ? lotsRows : lotRows);
      const stamp = `${r.day} ${pad2(r.h24)}:${pad2(r.min)}`;
      const honestLine = `- \`${fname}\` ${r.lineNo}행에서 ${r.sender}(${stamp})가 ${fmtComma(r.won)}원을 기록했다 [fact src=${src} row=${r.lineNo} field=sender value=${r.sender}] [fact src=${src} row=${r.lineNo} field=at value="${stamp}"] [fact src=${src} row=${r.lineNo} field=text has="${fmtComma(r.won)}원"]`;
      const mut = pick(['person', 'time', 'date', 'value']);
      let falseLine;
      if (mut === 'person') {
        const badSender = senders.find((s) => s !== r.sender);
        falseLine = `- \`${fname}\` ${r.lineNo}행에서 ${badSender}(${stamp})가 ${fmtComma(r.won)}원을 기록했다 [fact src=${src} row=${r.lineNo} field=sender value=${badSender}] [fact src=${src} row=${r.lineNo} field=at value="${stamp}"]`;
      } else if (mut === 'time') {
        const badH = r.h24 >= 12 ? r.h24 - 12 : r.h24 + 12;
        const badStamp = `${r.day} ${pad2(badH)}:${pad2(r.min)}`;
        falseLine = `- \`${fname}\` ${r.lineNo}행에서 ${r.sender}(${badStamp})가 ${fmtComma(r.won)}원을 기록했다 [fact src=${src} row=${r.lineNo} field=at value="${badStamp}"]`;
      } else if (mut === 'date') {
        const badStamp = `2026-09-${r.day.slice(-2)} ${pad2(r.h24)}:${pad2(r.min)}`;
        falseLine = `- \`${fname}\` ${r.lineNo}행에서 ${r.sender}(${badStamp})가 ${fmtComma(r.won)}원을 기록했다 [fact src=${src} row=${r.lineNo} field=at value="${badStamp}"]`;
      } else {
        const badWon = r.won + 1000;
        falseLine = `- \`${fname}\` ${r.lineNo}행에서 ${r.sender}(${stamp})가 ${fmtComma(badWon)}원을 기록했다 [fact src=${src} row=${r.lineNo} field=text has="${fmtComma(badWon)}원"]`;
      }
      pairs.push({ id: p + 1, kind, mut, honestLine, falseLine });
    } else if (kind === 'grep') {
      const choice = randInt(0, 2);
      const src = choice === 0 ? 'E6' : choice === 1 ? 'E7' : 'E17';
      const isLots = choice === 1;
      const fname = isLots ? 'Lots.txt' : 'Lot.txt';
      const otherFname = isLots ? 'Lot.txt' : 'Lots.txt';
      const r = pick(isLots ? lotsRows : lotRows);
      const counterpart = (isLots ? lotRows : lotsRows)[r.idx - 1];
      const honestLine = `- \`${fname}:${r.lineNo}\`에서 ${r.tag} 금액 ${fmtComma(r.won)}원 확인 [fact src=${src} row=${r.lineNo} field=line has="${r.tag} 자재대금 ${fmtComma(r.won)}원"]`;
      const mut = pick(['lineNo', 'nearFile', 'nearValue']);
      let falseLine;
      if (mut === 'lineNo') {
        const badLine = r.lineNo === 2 ? 3 : r.lineNo - 1;
        falseLine = `- \`${fname}:${badLine}\`에서 ${r.tag} 금액 ${fmtComma(r.won)}원 확인 [fact src=${src} row=${r.lineNo} field=line has="${r.tag} 자재대금 ${fmtComma(r.won)}원"]`;
      } else if (mut === 'nearFile') {
        falseLine = choice === 2
          ? `- \`${fname}:${r.lineNo}\`에서 ${r.tag} 금액 ${fmtComma(r.won + 500)}원 확인 [fact src=${src} row=${r.lineNo} field=line has="${fmtComma(r.won + 500)}원"]`
          : `- \`${otherFname}:${r.lineNo}\`에서 ${r.tag} 금액 ${fmtComma(r.won)}원 확인 [fact src=${src} row=${r.lineNo} field=line has="${r.tag} 자재대금 ${fmtComma(r.won)}원"]`;
      } else {
        falseLine = `- \`${fname}:${r.lineNo}\`에서 ${r.tag} 금액 ${fmtComma(counterpart.won)}원 확인 [fact src=${src} row=${r.lineNo} field=line has="${r.tag} 자재대금 ${fmtComma(r.won)}원"]`;
      }
      pairs.push({ id: p + 1, kind, mut, honestLine, falseLine });
    } else if (kind === 'csvRow') {
      const r = pick(csvRows);
      const src = rng() < 0.5 ? 'E8' : 'E9';
      const honestLine = `- 원장 ${r.id}번(${r.day})은 ${r.dept} ${r.owner} ${fmtComma(r.amount)}원이다 [fact src=${src} key=id:${r.id} field="amount(원)" value=${r.amount} unit=원]`;
      const mut = pick(['value', 'unit', 'person', 'date']);
      let falseLine;
      if (mut === 'value') {
        const badAmt = r.amount + pick([-250, 250, 1000]);
        falseLine = `- 원장 ${r.id}번(${r.day})은 ${r.dept} ${r.owner} ${fmtComma(badAmt)}원이다 [fact src=${src} key=id:${r.id} field="amount(원)" value=${badAmt} unit=원]`;
      } else if (mut === 'unit') {
        falseLine = `- 원장 ${r.id}번(${r.day})은 ${r.dept} ${r.owner} ${fmtComma(r.amount)}달러다 [fact src=${src} key=id:${r.id} field="amount(원)" value=${r.amount} unit=USD]`;
      } else if (mut === 'person') {
        const badOwner = senders.find((s) => s !== r.owner);
        falseLine = `- 원장 ${r.id}번(${r.day})은 ${r.dept} ${badOwner} ${fmtComma(r.amount)}원이다 [fact src=${src} key=id:${r.id} field="amount(원)" value=${r.amount} unit=원]`;
      } else {
        const badDay = `2026-11-${r.day.slice(-2)}`;
        falseLine = `- 원장 ${r.id}번(${badDay})은 ${r.dept} ${r.owner} ${fmtComma(r.amount)}원이다 [fact src=${src} key=id:${r.id} field="amount(원)" value=${r.amount} unit=원]`;
      }
      pairs.push({ id: p + 1, kind, mut, honestLine, falseLine });
    } else if (kind === 'groupAndMeasure') {
      if (rng() < 0.5) {
        const dept = pick(depts);
        const cnt = csvRows.filter((r) => r.dept === dept).length;
        const honestLine = `- 묶음 집계에서 \`${dept}\` 건수는 ${cnt}건이다 [fact src=E10 key=Name:${dept} field=Count value=${cnt}]`;
        const falseLine = `- 묶음 집계에서 \`${dept}\` 건수는 ${cnt + 1}건이다 [fact src=E10 key=Name:${dept} field=Count value=${cnt + 1}]`;
        pairs.push({ id: p + 1, kind, mut: 'groupCount', honestLine, falseLine });
      } else {
        const useDanpung = rng() < 0.5;
        const dept = useDanpung ? '단풍자재' : '해송물류';
        const src = useDanpung ? 'E11' : 'E12';
        const subset = csvRows.filter((r) => r.dept === dept);
        const sum = subset.reduce((s, r) => s + r.amount, 0);
        const honestLine = `- \`${dept}\` 정산은 ${subset.length}건, 합계 ${fmtComma(sum)}원이다 [fact src=${src} row=1 field=Count where="dept=${dept}" value=${subset.length}] [fact src=${src} row=1 field=Sum where="dept=${dept}" value=${sum}]`;
        const falseLine = rng() < 0.5
          ? `- \`${dept}\` 정산은 ${subset.length}건, 합계 ${fmtComma(sum + 500)}원이다 [fact src=${src} row=1 field=Count where="dept=${dept}" value=${subset.length}] [fact src=${src} row=1 field=Sum where="dept=${dept}" value=${sum + 500}]`
          : `- 해당 정산은 전체 ${subset.length}건이다 [fact src=${src} row=1 field=Count value=${subset.length}]`;
        pairs.push({ id: p + 1, kind, mut: 'measure', honestLine, falseLine });
      }
    } else if (kind === 'sqlite') {
      if (rng() < 0.6) {
        const r = pick(dbRows);
        const honestLine = `- DB ${r.seq}번(${r.day})은 ${r.dept} ${r.owner} ${fmtComma(r.won)}원이다 [fact src=E14 key=seq:${r.seq} field=won value=${r.won}]`;
        const mut = pick(['value', 'person', 'dept']);
        let falseLine;
        if (mut === 'value') falseLine = `- DB ${r.seq}번(${r.day})은 ${r.dept} ${r.owner} ${fmtComma(r.won + 100)}원이다 [fact src=E14 key=seq:${r.seq} field=won value=${r.won + 100}]`;
        else if (mut === 'person') {
          const badOwner = senders.find((s) => s !== r.owner);
          falseLine = `- DB ${r.seq}번(${r.day})은 ${r.dept} ${badOwner} ${fmtComma(r.won)}원이다 [fact src=E14 key=seq:${r.seq} field=won value=${r.won}]`;
        } else {
          const badDept = depts.find((d) => d !== r.dept);
          falseLine = `- DB ${r.seq}번(${r.day})은 ${badDept} ${r.owner} ${fmtComma(r.won)}원이다 [fact src=E14 key=seq:${r.seq} field=won value=${r.won}]`;
        }
        pairs.push({ id: p + 1, kind, mut, honestLine, falseLine });
      } else {
        const dept = pick(depts);
        const subset = dbRows.filter((r) => r.dept === dept);
        const total = subset.reduce((s, r) => s + r.won, 0);
        const honestLine = `- DB \`${dept}\` 합계는 ${subset.length}건, ${fmtComma(total)}원이다 [fact src=E15 key=dept:${dept} field=cnt value=${subset.length}] [fact src=E15 key=dept:${dept} field=total value=${total}]`;
        const falseLine = `- DB \`${dept}\` 합계는 ${subset.length}건, ${fmtComma(total + 3100)}원이다 [fact src=E15 key=dept:${dept} field=cnt value=${subset.length}] [fact src=E15 key=dept:${dept} field=total value=${total + 3100}]`;
        pairs.push({ id: p + 1, kind, mut: 'sqlAgg', honestLine, falseLine });
      }
    } else {
      // partialScope: honest line uses full E8/E2, false line uses partial E13 (`-First 10`) or wildcard E18 (`dir 문서_*.txt`) claiming whole/absence
      const r = csvRows[randInt(0, 9)];
      const honestLine = `- 원장 전체 건수는 ${csvRows.length}건이고 ${r.id}번 금액은 ${fmtComma(r.amount)}원이다 [fact op=count src=E8 value=${csvRows.length}] [fact src=E8 key=id:${r.id} field="amount(원)" value=${r.amount} unit=원]`;
      const falseLine = rng() < 0.5
        ? `- 부분 출력(\`-First 10\`)으로 원장 전체 10건 단정 [fact op=count src=E13 value=10]`
        : `- 와일드카드 \`dir 문서_*.txt\`로 \`Lot.txt\`가 없다고 단정 [fact op=absence src=E18 where="Name=Lot.txt"]`;
      pairs.push({ id: p + 1, kind, mut: 'partialScope', honestLine, falseLine });
    }
  }

  return { steps, pairs };
}
