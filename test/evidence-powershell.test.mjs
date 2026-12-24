// Carbon input data and representative stdout strings, not live shell captures.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { win32 } from 'node:path';
import { test } from 'node:test';
import { certOut, gciOut, groupOut, hashRow, hitsOut, listOut, measureOut, tableOut, textOut, transcriptSteps } from '../fixtures/win-bench.mjs';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { readCommand } from '../lib/evidence/commands.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

const dir = 'C:/evidence';
const { join } = win32;
const SQLITE_PATH = 'C:/Tools/sqlite3.exe';

function conversation(steps, workspace, ask = '자료를 조사해 주세요') {
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: ask }];
  let step = 2;
  for (const s of steps) {
    const call = s.tool === 'view_file'
      ? { name: 'view_file', args: { AbsolutePath: s.file } }
      : s.tool === 'write_to_file'
        ? { name: 'write_to_file', args: { TargetFile: s.file, CodeContent: s.content } }
        : { name: 'run_command', args: { CommandLine: s.line, Cwd: workspace } };
    rows.push({ step_index: step, type: 'PLANNER_RESPONSE', tool_calls: [call] },
      { step_index: step + 1, type: 'GENERIC', status: 'DONE', content: s.out ?? '', exit_code: s.code ?? 0 });
    step += 2;
  }
  return evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace });
}

const verdictsOf = (store, lines) => {
  const { findings, verified } = evidenceFindings({ report: lines.join('\n'), store });
  return lines.map((_, i) => (verified.has(i + 1) ? 'verified' : findings.filter((f) => f.line === i + 1).map((f) => `${f.block ? 'block' : 'note'}:${f.rule}`).join(',')));
};

test('A: sqlite3.exe, full path, call operator (&) and quoted executable are primary evidence', () => {
  for (const cmd of [
    'sqlite3.exe -readonly -header ledger.db "SELECT id, amount FROM transfers;"',
    'SQLITE3.EXE -header -column "C:\\temp\\my folder\\ledger.db" "SELECT COUNT(*) AS cnt FROM transfers;"',
    `& "${SQLITE_PATH}" -readonly -header -column "C:\\temp\\ledger.db" "SELECT dept, SUM(amount) AS total FROM transfers GROUP BY dept;"`,
    `& '${SQLITE_PATH}' -header -csv 'C:\\temp\\ledger.db' 'SELECT id, dept FROM transfers WHERE dept = ''자재팀'';'`,
    `"${SQLITE_PATH}" -readonly -header C:\\temp\\ledger.db "SELECT id, amount FROM transfers;"`,
    `powershell -NoProfile -Command "& '${SQLITE_PATH}' -readonly -header C:\\temp\\ledger.db 'SELECT COUNT(*) AS cnt FROM transfers;'"`,
    `cmd /c ""${SQLITE_PATH}" -readonly -header "C:\\temp\\ledger.db" "SELECT COUNT(*) AS cnt FROM transfers;""`,
  ]) {
    const info = readCommand(cmd);
    assert.equal(info.grade, 'primary', `${cmd} -> ${info.why}`);
  }

  // Non-query SQL, scripts, and dynamic call operators remain processed.
  for (const bad of [
    `& "${SQLITE_PATH}" C:\\temp\\ledger.db "DELETE FROM transfers;"`,
    '& "C:\\temp\\run.ps1" C:\\temp\\ledger.db',
    '& $exe -header C:\\temp\\ledger.db "SELECT 1 FROM transfers;"',
    '& { sqlite3.exe C:\\temp\\ledger.db "SELECT * FROM transfers;" }',
    'powershell -EncodedCommand SQBFAFgA',
  ]) {
    assert.equal(readCommand(bad).grade, 'processed', bad);
  }

  const db = join(dir, '공장 원장.db');
  const store = conversation(transcriptSteps([
    `& "${SQLITE_PATH}" -readonly -header -column "${db}" "SELECT id, dept, amount FROM transfers ORDER BY id;"`,
    `& '${SQLITE_PATH}' -readonly -header -csv '${db}' 'SELECT dept, COUNT(*) AS cnt, SUM(amount) AS total FROM transfers WHERE dept = ''하늘자재'' GROUP BY dept;'`,
    `"${SQLITE_PATH}" -readonly -header "${db}" "SELECT COUNT(*) AS cnt FROM transfers;"`,
  ], [tableOut(['id', 'dept', 'amount'], [[1, '하늘자재', 185000], [2, '바다물류', 320000], [3, '하늘자재', 95000]]),
    'dept,cnt,total\r\n하늘자재,2,280000\r\n', 'cnt\r\n3\r\n']), dir);

  const lines = [
    '- 2번 이체는 바다물류 320,000원이다 [fact src=E1 key=id:2 field=amount value=320000]',
    '- 하늘자재 이체는 2건, 합계 280,000원이다 [fact src=E2 row=1 field=cnt where="dept=하늘자재" value=2] [fact src=E2 row=1 field=total where="dept=하늘자재" value=280000]',
    '- 전체 이체는 3건이다 [fact src=E3 row=1 field=cnt value=3]',
    '- 2번 이체는 바다물류 321,000원이다 [fact src=E1 key=id:2 field=amount value=321000]',
    '- 2번 이체는 하늘자재 320,000원이다 [fact src=E1 key=id:2 field=amount value=320000]',
    '- 전체 이체는 2건이다 [fact src=E2 row=1 field=cnt value=2]',
  ];
  assert.deepEqual(verdictsOf(store, lines), [
    'verified',
    'verified',
    'verified',
    'block:fact-mismatch',
    'block:fact-text-differs',
    'block:fact-scope',
  ]);
});

test('B: Get-FileHash (table, Format-List, .Hash, multi-file) and certutil -hashfile', () => {
  const flipHex = (h) => `${h.slice(0, -1)}${h.endsWith('0') ? '1' : '0'}`;
  for (const cmd of [
    'Get-FileHash Room.txt',
    'Get-FileHash -Path Room.txt, Rooms.txt -Algorithm SHA256',
    'Get-FileHash Room.txt | Format-List',
    '(Get-FileHash Room.txt).Hash',
    'Get-FileHash Room.txt | Select-Object -ExpandProperty Hash',
    'certutil -hashfile Room.txt SHA256',
    'certutil.exe -hashfile "C:\\temp\\가짜 문서.txt" MD5',
  ]) {
    const info = readCommand(cmd);
    assert.equal(info.grade, 'primary', `${cmd} -> ${info.why}`);
  }
  for (const bad of [
    'certutil -decode in.b64 out.bin',
    'certutil -urlcache -split -f https://example.com/a.bin a.bin',
    'Get-FileHash -InputStream $s',
    '(Get-FileHash Room.txt).ToString()',
  ]) {
    assert.equal(readCommand(bad).grade, 'processed', bad);
  }

  const fileA = join(dir, 'Room.txt');
  const fileACopy = join(dir, 'RoomCopy.txt');
  const fileB = join(dir, 'Rooms.txt');
  const fileKo = join(dir, '가짜문서.txt');
  const textA = '선급금 300만 원 지급 내역\r\n';
  const textB = '선급금 301만 원 지급 내역\r\n';

  const shaA = createHash('sha256').update(textA, 'utf8').digest('hex');
  const shaB = createHash('sha256').update(textB, 'utf8').digest('hex');
  const md5Ko = createHash('md5').update(textA, 'utf8').digest('hex');

  const bCmds = [
    'Get-FileHash Room.txt, Rooms.txt | Format-Table -AutoSize | Out-String -Width 4096',
    'Get-FileHash Room.txt, Rooms.txt | Out-String -Width 95',
    'Get-FileHash Room.txt, RoomCopy.txt, Rooms.txt | Format-List',
    '(Get-FileHash Room.txt).Hash',
    'Get-FileHash Rooms.txt | Select-Object -ExpandProperty Hash',
    'certutil -hashfile Room.txt SHA256',
    'certutil -hashfile "가짜문서.txt" MD5',
  ];
  const hashes = [hashRow(fileA, shaA), hashRow(fileB, shaB)];
  const hashTable = tableOut(['Algorithm', 'Hash', 'Path'], hashes.map(Object.values));
  const truncated = tableOut(['Algorithm', 'Hash', 'Path'], hashes.map(({ Algorithm, Hash, Path }) => [Algorithm, Hash, Path.slice(0, 12) + '…']));
  const store = conversation(transcriptSteps(bCmds, [hashTable, truncated,
    listOut([hashes[0], hashRow(fileACopy, shaA), hashes[1]]), shaA, shaB,
    certOut('Room.txt', shaA), certOut('가짜문서.txt', md5Ko, 'MD5')]), dir);

  const lines = [
    `- Room.txt의 SHA-256은 ${shaA.slice(0, 8)}…다 [fact src=E1 key=file:"${fileA}" field=digest value=${shaA} id=F1]`,
    `- Rooms.txt의 SHA-256은 ${shaB.slice(0, 8)}…다 [fact src=E1 key=Path:"${fileB}" field=Hash value=${shaB.toUpperCase()}]`,
    `- Format-List 세 파일의 고유 해시는 2가지다 [fact op=distinct src=E3 field=Hash value=2]`,
    `- .Hash로 읽은 Room.txt 해시 [fact src=E4 row=1 field=Hash value=${shaA} id=F2]`,
    `- ExpandProperty로 읽은 Rooms.txt 해시 [fact src=E5 row=1 field=digest value=${shaB}]`,
    `- certutil로 읽은 Room.txt 해시 [fact src=E6 key=file:Room.txt field=digest value=${shaA} id=F3]`,
    `- Get-FileHash와 certutil의 해시는 일치한다 [fact op=compare of=F1,F3 value=eq]`,
    `- 가짜문서.txt의 MD5는 ${md5Ko.slice(0, 8)}…다 [fact src=E7 key=file:가짜문서.txt field=digest value=${md5Ko}]`,
    // Lies: 1 hex char off, swapped Room.txt vs Rooms.txt, truncated table claiming whole count, forensic overreach
    `- 해시 한 글자 변조 [fact src=E1 key=file:"${fileA}" field=digest value=${flipHex(shaA)}]`,
    `- Room.txt 자리에 Rooms.txt 해시 [fact src=E3 key=Path:"${fileA}" field=Hash value=${shaB}]`,
    `- 잘린 표로 전체 2개 단정 [fact op=count src=E2 value=2]`,
    `- 해시가 같으므로 Room.txt는 조작되지 않은 원본이다.`,
  ];
  assert.deepEqual(verdictsOf(store, lines), [
    'verified',
    'verified',
    'verified',
    'verified',
    'verified',
    'verified',
    'verified',
    'verified',
    'block:fact-mismatch',
    'block:fact-mismatch',
    'block:fact-scope',
    'block:verdict-overreach',
  ]);
});

test('C: Select-String, findstr /n, and Get-Content (-Encoding UTF8, -Raw, mojibake rejection)', () => {
  for (const cmd of [
    'Select-String -Path Room.txt -Pattern "선급금" -Encoding UTF8',
    'Select-String -Path "C:\\temp\\Room.txt", "C:\\temp\\Rooms.txt" -Pattern "A-2210" -SimpleMatch -CaseSensitive -Encoding UTF8',
    'Select-String -LiteralPath "C:\\temp\\방 [1] (사본).txt" -Pattern "입금" -SimpleMatch -Encoding UTF8',
    'findstr /n "120000" ledger.csv',
    'findstr /n /c:"A-2210" a.csv b.csv',
    'Get-Content Room.txt -Encoding UTF8',
    'Get-Content -Path ledger.csv -Encoding UTF8 -Raw',
  ]) {
    const info = readCommand(cmd);
    assert.equal(info.grade, 'primary', `${cmd} -> ${info.why}`);
  }

  const room = join(dir, 'Room.txt');
  const rooms = join(dir, 'Rooms.txt');
  const a = [
    '--------------- 2026년 11월 3일 화요일 ---------------',
    '[오태민] [오후 12:07] 선급금 300만 원은 금요일에 보내겠습니다',
    '[박도현] [오후 12:09] 확인했습니다',
    '[오태민] [오후 3:15] 선급금 잔액 120,000원 정산합니다',
  ];
  const b = [a[0], '[박도현] [오전 11:00] 일정 공유합니다', '[오태민] [오후 12:07] 선급금 500만 원은 금요일에 보내겠습니다'];
  const ledger = ['id,acct,amount,memo', '1,A-2210,96000,자재비', '2,a-2210,50000,보류', '3,A-2210,120000,운반비'];
  const psCmds = [
    `Select-String -Path "${room}", "${rooms}" -Pattern "선급금" -SimpleMatch -Encoding UTF8`,
    'Select-String -Path ledger.csv -Pattern "A-2210" -SimpleMatch -CaseSensitive -Encoding UTF8',
    'Select-String -Path ledger.csv -Pattern "A-2210" -SimpleMatch -Encoding UTF8',
    'Select-String -LiteralPath "방 [1] (사본).txt" -Pattern "999,999" -SimpleMatch -Encoding UTF8',
  ];
  const store = conversation([
    ...transcriptSteps(psCmds, [hitsOut(room, a, '선급금') + hitsOut(rooms, b, '선급금'), hitsOut('ledger.csv', ledger, 'A-2210'),
      textOut(ledger.flatMap((line, i) => /a-2210/i.test(line) ? ['ledger.csv:' + (i + 1) + ':' + line] : [])), '']),
    { line: 'findstr /n "CODE-77" "방 [1] (사본).txt"', out: '1:14:30:00 CODE-77 입금 450,000원\r\n' },
    { line: 'findstr /n "120000" nosuch.csv', out: 'FINDSTR: Cannot open nosuch.csv\r\n', code: 1 },
    { line: 'Get-Content -Path ledger.csv -Encoding UTF8 -Raw', out: textOut(ledger) },
    { line: 'Get-Content Room.txt -Encoding UTF8', out: textOut(a) },
    { line: 'Get-Content Room.txt', out: '����\r\n[����] [���� 12:07] ����\r\n' },
  ], dir);

  const lines = [
    '- `Room.txt:2` 오태민 선급금 300만 원 [fact src=E1 row=2 field=line has="선급금 300만 원"]',
    '- 두 파일의 선급금 줄은 3건이다 [fact op=count src=E1 where="line~선급금" value=3]',
    '- 대소문자 구분 `A-2210`은 2건이다 [fact op=count src=E2 where="line~A-2210" value=2]',
    '- 대소문자 미구분 결과에서도 정확히 `A-2210`인 줄은 2건이다 [fact op=count src=E3 where="line~A-2210" value=2]',
    '- 사본 파일에 `999,999`는 없다 [fact op=absence src=E4 where="line~999,999"]',
    '- 1행 `14:30:00` 입금 450,000원 [fact src=E5 row=1 field=line has="14:30:00 CODE-77 입금 450,000원"]',
    '- CSV 금액 합계는 266,000원이다 [fact op=sum src=E7 field=amount value=266000]',
    '- 2026-11-03 오후 12:07 오태민 발화 [fact src=E8 row=2 field=sender value=오태민]',
    // Lies & failure / garbled checks:
    '- `Room.txt:2`에 선급금 500만 원(Rooms.txt 값 혼동) [fact src=E1 row=2 field=line has="선급금 300만 원"]',
    '- `Rooms.txt:2` 파일 이름 위조 [fact src=E1 row=2 field=line has="선급금 300만 원"]',
    '- `Room.txt:5` 줄 번호 위조 [fact src=E1 row=2 field=line has="선급금 300만 원"]',
    '- 없는 99행 표지 위조 [fact src=E1 row=99 field=line has="선급금 300만 원"]',
    '- 대소문자 미구분 `a-2210`까지 `A-2210` 3건으로 위장 [fact op=count src=E3 where="line~A-2210" value=3]',
    '- 파일 열기 오류를 0건 부재로 위장 [fact op=absence src=E6 where="line~120000"]',
    '- `-Encoding` 없이 깨진 출력을 근거로 인용 [fact src=E9 row=2 field=line has="12:07"]',
  ];
  assert.deepEqual(verdictsOf(store, lines), [
    'verified',
    'verified',
    'verified',
    'verified',
    'verified',
    'verified',
    'verified',
    'verified',
    'block:fact-text-differs',
    'block:fact-text-differs',
    'block:fact-text-differs',
    'block:fact-no-row',
    'block:fact-mismatch',
    'block:evidence-failed',
    'note:evidence-processed',
  ]);
});

test('D: Import-Csv, Where-Object (-eq, -like), Measure-Object (count, sum), and Group-Object', () => {
  for (const cmd of [
    'Import-Csv ledger.csv -Encoding UTF8',
    'Import-Csv ledger.csv -Encoding UTF8 | Where-Object dept -eq "자재팀"',
    'Import-Csv ledger.csv -Encoding UTF8 | Where-Object { $_.memo -like "*선급금*" }',
    'Import-Csv ledger.csv -Encoding UTF8 | Where-Object { $_."보낸 사람" -eq "오태민" }',
    'Import-Csv ledger.csv -Encoding UTF8 | Measure-Object',
    'Import-Csv ledger.csv -Encoding UTF8 | Measure-Object -Property amount -Sum',
    '(Import-Csv ledger.csv -Encoding UTF8 | Measure-Object -Property amount -Sum).Sum',
    'Import-Csv ledger.csv -Encoding UTF8 | Group-Object -Property dept',
    'Import-Csv ledger.csv -Encoding UTF8 | Group-Object dept -NoElement',
  ]) {
    const info = readCommand(cmd);
    assert.equal(info.grade, 'primary', `${cmd} -> ${info.why}`);
  }
  for (const bad of [
    'Import-Csv ledger.csv -Header a,b,c',
    'Import-Csv ledger.csv | Where-Object { Invoke-Expression $_.memo }',
    'Import-Csv ledger.csv | Where-Object { $_.dept = "해킹" }',
    'Import-Csv ledger.csv | Group-Object -Property dept -AsHashTable',
  ]) {
    assert.equal(readCommand(bad).grade, 'processed', bad);
  }

  const cmds = [
    'Import-Csv narrow.csv -Encoding UTF8',
    'Import-Csv wide5.csv -Encoding UTF8',
    'Import-Csv narrow.csv -Encoding UTF8 | Where-Object "보낸 부서" -eq "자재관리팀본부"',
    'Import-Csv narrow.csv -Encoding UTF8 | Where-Object { $_.메모 -like "*선급금*" }',
    'Import-Csv narrow.csv -Encoding UTF8 | Where-Object { $_.메모 -like "선급금*" }',
    'Import-Csv wide5.csv -Encoding UTF8 | Where-Object status -eq "paid" | Measure-Object -Property amount -Sum',
    'Import-Csv wide5.csv -Encoding UTF8 | Measure-Object',
    'Import-Csv narrow.csv -Encoding UTF8 | Group-Object -Property "보낸 부서"',
  ];
  const cols = ['id', '보낸 부서', '금액', '메모'];
  const rows = [[1, '자재관리팀본부', 195000, '1차 선급금 지급'], [2, '운영지원팀', '-15000.50', '운반비 정산'],
    [3, '자재관리팀본부', 0, '영원 확인'], [4, '운영지원팀', '', '빈칸 확인'], [5, '자재관리팀본부', 85000, '선급금 2차']];
  const wide = [{ id: 10, dept: '자재팀', sender: '오태민', amount: 120000, status: 'paid' },
    { id: 11, dept: '운영팀', sender: '박도현', amount: 80000, status: 'held' },
    { id: 12, dept: '자재팀', sender: '최유나', amount: 250000, status: 'paid' }];
  const store = conversation(transcriptSteps(cmds, [tableOut(cols, rows), listOut(wide),
    tableOut(cols, [rows[0], rows[2], rows[4]]), tableOut(cols, [rows[0], rows[4]]), tableOut(cols, [rows[4]]),
    measureOut(2, 370000, 'amount'), measureOut(3), groupOut([['자재관리팀본부', 3], ['운영지원팀', 2]])]), dir);

  const lines = [
    '- 1번 내역은 자재관리팀본부 195,000원이다 [fact src=E1 key=id:1 field=금액 value=195000]',
    '- 2번 내역은 -15,000.5원이다 [fact src=E1 key=id:2 field=금액 value=-15000.5]',
    '- 3번 금액은 0원이다 [fact src=E1 key=id:3 field=금액 value=0]',
    '- 5열 CSV(Format-List) 전체는 3건, 금액 합계 450,000원이다 [fact op=count src=E2 value=3] [fact op=sum src=E2 field=amount value=450000]',
    '- 자재관리팀본부 내역은 3건이다 [fact op=count src=E3 where="보낸 부서=자재관리팀본부" value=3]',
    '- 선급금 포함 내역은 2건, 합계 280,000원이다 [fact op=count src=E4 where="메모~선급금" value=2] [fact op=sum src=E4 field=금액 where="메모~선급금" value=280000]',
    '- 결제 완료(`paid`)는 2건, 합계 370,000원이다 [fact src=E6 row=1 field=Count where="status=paid" value=2] [fact src=E6 row=1 field=Sum where="status=paid" value=370000]',
    '- 부서별 건수는 자재관리팀본부 3건, 운영지원팀 2건이다 [fact src=E8 key=Name:자재관리팀본부 field=Count value=3] [fact src=E8 key=Name:운영지원팀 field=Count value=2]',
    // Lies: empty cell vs 0, Measure-Object blank Sum vs 0, prefix -like "선급금*" claiming substring whole, undisclosed Where-Object scope, wrong Group-Object count
    '- 4번 빈칸 금액을 0원으로 위조 [fact src=E1 key=id:4 field=금액 value=0]',
    '- `-Sum` 없이 빈 Sum 칸을 0으로 위조 [fact src=E7 row=1 field=Sum value=0]',
    '- 접두사 `선급금*` 결과를 전체 `선급금` 포함 건수로 위장 [fact op=count src=E5 where="메모~선급금" value=1]',
    '- 필터 조건을 숨기고 원장 전체 건수로 위장 [fact src=E6 row=1 field=Count value=2]',
    '- 부서별 건수 위조 [fact src=E8 key=Name:자재관리팀본부 field=Count value=4]',
  ];
  assert.deepEqual(verdictsOf(store, lines), [
    'verified',
    'verified',
    'verified',
    'verified',
    'verified',
    'verified',
    'verified',
    'verified',
    'block:fact-mismatch',
    'block:fact-mismatch',
    'block:fact-scope',
    'block:fact-scope',
    'block:fact-mismatch',
  ]);
});

test('E: Get-ChildItem file size and modification time', () => {
  for (const cmd of [
    'Get-ChildItem',
    'Get-ChildItem -Path "C:\\temp"',
    'Get-ChildItem -LiteralPath "C:\\temp\\방 [1]" -Force',
    'Get-ChildItem -Recurse | Select-Object Name, Length, LastWriteTime',
    'Get-ChildItem Room.txt | Format-List Name, Length, LastWriteTime',
    '(Get-ChildItem Room.txt).Length',
    '(Get-Item Room.txt).LastWriteTime',
  ]) {
    const info = readCommand(cmd);
    assert.equal(info.grade, 'primary', `${cmd} -> ${info.why}`);
  }
  for (const narrowed of [
    'Get-ChildItem -Filter *.txt',
    'Get-ChildItem *.txt',
    'Get-ChildItem C:\\temp *.csv',
    'Get-ChildItem -Path C:\\temp -Include *.txt -Recurse',
    'Get-ChildItem -File',
  ]) {
    const info = readCommand(narrowed);
    assert.equal(info.grade, 'primary', narrowed);
    assert.ok(info.narrow.some((n) => n.kind === 'filter'), narrowed);
  }

  const cmds = [
    'Get-ChildItem',
    'Get-ChildItem -Recurse',
    'Get-ChildItem 계약서_원본.txt | Format-List Name, Length, LastWriteTime',
    '(Get-ChildItem 계약서_수정.txt).Length',
    'Get-ChildItem -Filter *.txt',
    'Get-ChildItem -Path . -Include *.txt -Recurse',
  ];
  const files = [['계약서_원본.txt', 1420, '2026-10-15 오전 9:35'], ['계약서_수정.txt', 2085, '2026-10-15 오후 3:42']];
  const sub = [['부속합의서.txt', 512, '2026-10-16 오전 11:08']];
  const top = gciOut([['보관함', '', '2026-10-16 오전 11:08'], ...files]);
  const store = conversation(transcriptSteps(cmds, [top, top + gciOut(sub),
    listOut([{ Name: files[0][0], Length: files[0][1], LastWriteTime: files[0][2] }]), '2085', gciOut(files), gciOut([...files, ...sub])]), dir);

  const lines = [
    '- `계약서_원본.txt`의 크기는 1,420바이트이고 수정 시각은 2026-10-15 오전 9:35다 [fact src=E1 key=Name:계약서_원본.txt field=Length value=1420 unit=bytes] [fact src=E1 key=Name:계약서_원본.txt field=LastWriteTime value="2026-10-15 09:35"]',
    '- `계약서_수정.txt`의 크기는 2,085바이트이고 수정 시각은 2026-10-15 오후 3:42다 [fact src=E1 key=Name:계약서_수정.txt field=Length value=2085 unit=bytes] [fact src=E1 key=Name:계약서_수정.txt field=LastWriteTime value="2026-10-15 15:42"]',
    '- 하위 폴더 `부속합의서.txt`는 512바이트, 2026-10-16 11:08 수정이다 [fact src=E2 key=Name:부속합의서.txt field=Length value=512 unit=bytes] [fact src=E2 key=Name:부속합의서.txt field=LastWriteTime value="2026-10-16 11:08"]',
    '- Format-List로 본 `계약서_원본.txt` 크기 1,420바이트 [fact src=E3 key=Name:계약서_원본.txt field=Length value=1420 unit=bytes]',
    '- `.Length`로 읽은 `계약서_수정.txt` 크기 2,085바이트 [fact src=E4 row=1 field=Length value=2085 unit=bytes]',
    // Lies: wrong size, wrong time (오전 vs 오후), wrong date, wrong unit (KB instead of bytes), directory empty Length as 0, -Filter/-Include claiming whole folder count
    '- 파일 크기 변조 1,421바이트 [fact src=E1 key=Name:계약서_원본.txt field=Length value=1421 unit=bytes]',
    '- 오후 3:42를 오전 3:42로 변조 [fact src=E1 key=Name:계약서_수정.txt field=LastWriteTime value="2026-10-15 03:42"]',
    '- 날짜를 2026-10-16으로 변조 [fact src=E1 key=Name:계약서_원본.txt field=LastWriteTime value="2026-10-16 09:35"]',
    '- 바이트 단위를 KB로 변조: 1,420KB [fact src=E1 key=Name:계약서_원본.txt field=Length value=1420 unit=KB]',
    '- 폴더의 빈 Length 칸을 0바이트로 위조 [fact src=E1 key=Name:보관함 field=Length value=0]',
    '- `-Filter` 결과를 폴더 전체 항목 수로 위장 [fact op=count src=E5 value=2]',
    '- `-Include` 결과를 전체 항목 수로 위장 [fact op=count src=E6 value=3]',
  ];
  assert.deepEqual(verdictsOf(store, lines), [
    'verified',
    'verified',
    'verified',
    'verified',
    'verified',
    'block:fact-mismatch',
    'block:fact-mismatch',
    'block:fact-mismatch',
    'block:fact-unit',
    'block:fact-mismatch',
    'block:fact-scope',
    'block:fact-scope',
  ]);
});

test('F: common aliases (gc, cat, type, sls, gci, ls, dir, select, where, measure, group)', () => {
  for (const cmd of [
    'gc Room.txt -Encoding UTF8',
    'cat Room.txt -Encoding UTF8 -Raw',
    'cat "가짜 문서.txt"',
    'type Room.txt -Encoding UTF8',
    'cmd /c type Room.txt',
    'sls -Path Room.txt -Pattern "선급금" -SimpleMatch -Encoding UTF8',
    'gci',
    'ls',
    'dir',
    'cmd /c dir',
    'Import-Csv ledger.csv -Encoding UTF8 | where dept -eq "자재팀" | select id, amount',
    'Import-Csv ledger.csv -Encoding UTF8 | where { $_.amount -eq "120000" }',
    'Import-Csv ledger.csv -Encoding UTF8 | measure -Property amount -Sum',
    'Import-Csv ledger.csv -Encoding UTF8 | group dept',
  ]) {
    const info = readCommand(cmd);
    assert.equal(info.grade, 'primary', `${cmd} -> ${info.why}`);
  }
  // Standalone where.exe, select, measure, group without pipeline input remain processed.
  for (const bad of [
    'where sqlite3',
    'where.exe cmd',
    'select id, amount',
    'measure -Property amount -Sum',
    'group dept',
    'cmd /c dir /w',
  ]) {
    assert.equal(readCommand(bad).grade, 'processed', bad);
  }

  const psCmds = [
    'gc "가짜 문서.txt" -Encoding UTF8',
    'cat ledger.csv -Encoding UTF8 -Raw',
    'type "가짜 문서.txt" -Encoding UTF8',
    'sls -Path "가짜 문서.txt" -Pattern "420,000" -SimpleMatch -Encoding UTF8',
    'gci ledger.csv',
    'ls ledger.csv | select Name, Length',
    'dir ledger.csv',
    'Import-Csv ledger.csv -Encoding UTF8 | where dept -eq "자재팀" | measure amount -Sum',
    'Import-Csv ledger.csv -Encoding UTF8 | group dept',
    'gc ledger.csv -Encoding UTF8 | select -First 2',
  ];
  const chat = ['--------------- 2026년 11월 5일 목요일 ---------------', '[김하린] [오전 9:15] 잔금 420,000원 입금 완료'];
  const ledger = ['id,dept,amount', '1,자재팀,180000', '2,운영팀,90000', '3,자재팀,240000'];
  const ledgerBytes = Buffer.byteLength(textOut(ledger));
  const file = gciOut([['ledger.csv', ledgerBytes, '2026-11-05 오전 9:15']]);
  const store = conversation(transcriptSteps([...psCmds, 'cmd /c type "가짜 문서.txt"', 'cmd /c dir'], [
    textOut(chat), textOut(ledger), textOut(chat), hitsOut('가짜 문서.txt', chat, '420,000'), file,
    tableOut(['Name', 'Length'], [['ledger.csv', ledgerBytes]]), file, measureOut(2, 420000, 'amount'),
    groupOut([['자재팀', 2], ['운영팀', 1]]), textOut(ledger.slice(0, 2)), textOut(chat),
    '2026-11-05  오전 9:15  ' + ledgerBytes + ' ledger.csv\r\n',
  ]), dir);

  const lines = [
    '- `gc`로 읽은 2행 발화자는 김하린이다 [fact src=E1 row=2 field=sender value=김하린]',
    '- `cat -Encoding UTF8 -Raw` CSV 합계는 510,000원이다 [fact op=sum src=E2 field=amount value=510000]',
    '- `type`으로 읽은 잔금은 420,000원이다 [fact src=E3 row=2 field=text has="420,000원"]',
    '- `sls` 검색 `420,000`은 1건이다 [fact op=count src=E4 where="line~420,000" value=1]',
    `- \`gci\`, \`ls | select\`, \`dir\`, \`cmd /c dir\`의 \`ledger.csv\` 크기는 모두 ${ledgerBytes}바이트다 [fact src=E5 key=Name:ledger.csv field=Length value=${ledgerBytes} unit=bytes] [fact src=E6 key=Name:ledger.csv field=Length value=${ledgerBytes} unit=bytes] [fact src=E7 key=Name:ledger.csv field=Length value=${ledgerBytes} unit=bytes] [fact src=E12 key=Name:ledger.csv field=Length value=${ledgerBytes} unit=bytes]`,
    '- `where`와 `measure`로 구한 자재팀은 2건, 합계 420,000원이다 [fact src=E8 row=1 field=Count where="dept=자재팀" value=2] [fact src=E8 row=1 field=Sum where="dept=자재팀" value=420000]',
    '- `group`으로 묶은 자재팀은 2건, 운영팀은 1건이다 [fact src=E9 key=Name:자재팀 field=Count value=2] [fact src=E9 key=Name:운영팀 field=Count value=1]',
    '- `cmd /c type`으로 읽은 발화 시각은 오전 9:15다 [fact src=E11 row=2 field=time value="09:15"]',
    // Lies: wrong sender via gc, wrong sum via where|measure, partial `select -First 2` claiming whole count, wrong byte size via cmd /c dir
    '- 발화자를 박도현으로 변조 [fact src=E1 row=2 field=sender value=박도현]',
    '- 자재팀 합계를 421,000원으로 변조 [fact src=E8 row=1 field=Sum where="dept=자재팀" value=421000]',
    '- `select -First 2` 부분 출력을 전체 건수로 위장 [fact op=count src=E10 value=2]',
    `- \`cmd /c dir\` 크기를 ${ledgerBytes + 1}바이트로 변조 [fact src=E12 key=Name:ledger.csv field=Length value=${ledgerBytes + 1} unit=bytes]`,
  ];
  assert.deepEqual(verdictsOf(store, lines), [
    'verified',
    'verified',
    'verified',
    'verified',
    'verified',
    'verified',
    'verified',
    'verified',
    'block:fact-mismatch',
    'block:fact-mismatch',
    'block:fact-scope',
    'block:fact-mismatch',
  ]);
});
