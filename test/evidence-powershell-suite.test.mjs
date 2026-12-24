// Carbon input data and representative stdout strings, not live shell captures.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { win32 } from 'node:path';
import { test } from 'node:test';
import { certOut, gciOut, groupOut, hashOut, hashRow, hitsOut, listOut, measureOut, tableOut, textOut, transcriptSteps } from '../fixtures/win-bench.mjs';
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
        : { name: 'run_command', args: { CommandLine: s.line, Cwd: s.cwd ?? workspace } };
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

test('3-1: pair tests across all Section 2 commands with single-field mutations', () => {
  assert.equal(readCommand('Get-FileHash Room.txt').grade, 'primary');
  const room = join(dir, 'Room.txt');
  const rooms = join(dir, 'Rooms.txt');
  const db = join(dir, 'audit.db');
  const roomText = [
    '--------------- 2026년 11월 3일 화요일 ---------------',
    '[오태민] [오후 12:07] 선급금 310,000원 송금합니다',
    '[박도현] [오후 2:30] 수령 확인했습니다',
    '',
  ].join('\r\n');
  const roomsText = [
    '--------------- 2026년 11월 4일 수요일 ---------------',
    '[박도현] [오전 10:00] 별도 회의록',
    '[최유나] [오후 12:07] 선급금 790,000원 송금합니다',
    '',
  ].join('\r\n');
  const shaRoom = createHash('sha256').update(roomText, 'utf8').digest('hex');
  const shaRooms = createHash('sha256').update(roomsText, 'utf8').digest('hex');
  const roomBytes = Buffer.byteLength(roomText, 'utf8');
  const flipHex = (h) => `${h.slice(0, -1)}${h.endsWith('a') ? 'b' : 'a'}`;

  const psCmds = [
    `& "${SQLITE_PATH}" -readonly -header -column "${db}" "SELECT id, day, owner, won FROM items ORDER BY id;"`,
    'Get-FileHash Room.txt, Rooms.txt | Format-List',
    'Select-String -Path Room.txt, Rooms.txt -Pattern "선급금" -SimpleMatch -Encoding UTF8',
    'Get-Content Room.txt -Encoding UTF8',
    'Import-Csv ledger.csv -Encoding UTF8',
    'Import-Csv ledger.csv -Encoding UTF8 | Where-Object dept -eq "자재팀" | Measure-Object -Property amount -Sum',
    'Import-Csv ledger.csv -Encoding UTF8 | Group-Object dept -NoElement',
    'Get-ChildItem Room.txt, Rooms.txt',
    'sls -Path Room.txt -Pattern "310,000" -SimpleMatch -Encoding UTF8',
    'gc ledger.csv -Encoding UTF8 -Raw',
  ];
  const ledger = ['id,ts,sender,dept,amount', '1,2026-11-03 12:07,오태민,자재팀,310000', '2,2026-11-03 15:20,Alpha Ray,운영팀,145000', '3,2026-11-04 09:40,오태민,자재팀,220000'];
  const records = ledger.slice(1).map((line) => {
    const [id, ts, sender, dept, amount] = line.split(',');
    return { id, ts, sender, dept, amount };
  });
  const roomLines = roomText.trimEnd().split('\r\n');
  const roomsLines = roomsText.trimEnd().split('\r\n');
  const store = conversation(transcriptSteps([...psCmds, 'certutil -hashfile Room.txt SHA256', 'findstr /n "310,000" Room.txt'], [
    tableOut(['id', 'day', 'owner', 'won'], [[1, '2026-11-03', '오태민', 310000], [2, '2026-11-04', '박도현', 145000]]),
    listOut([hashRow(room, shaRoom), hashRow(rooms, shaRooms)]), hitsOut(room, roomLines, '선급금') + hitsOut(rooms, roomsLines, '선급금'),
    roomText, listOut(records), measureOut(2, 530000, 'amount'), groupOut([['자재팀', 2], ['운영팀', 1]]),
    gciOut([['Room.txt', roomBytes, '2026-11-03 오후 2:25'], ['Rooms.txt', Buffer.byteLength(roomsText), '2026-11-04 오전 10:00']]),
    hitsOut('Room.txt', roomLines, '310,000'), textOut(ledger), certOut('Room.txt', shaRoom), hitsOut('', roomLines, '310,000'),
  ]), dir);

  const pairs = [
    // E1: sqlite3.exe
    ['verified', '- 1번 항목은 2026-11-03 오태민 310,000원이다 [fact src=E1 key=id:1 field=won value=310000]'],
    ['block', '- 1번 항목은 2026-11-03 오태민 310,001원이다 [fact src=E1 key=id:1 field=won value=310001]'], // 값
    ['block', '- 1번 항목은 2026-11-04 오태민 310,000원이다 [fact src=E1 key=id:1 field=won value=310000]'], // 날짜
    ['block', '- 1번 항목은 2026-11-03 박도현 310,000원이다 [fact src=E1 key=id:1 field=won value=310000]'], // 사람 이름
    // E2 & E11: Get-FileHash & certutil
    ['verified', `- Room.txt 해시는 ${shaRoom.slice(0, 8)}…다 [fact src=E2 key=Path:"${room}" field=Hash value=${shaRoom}]`],
    ['block', `- Room.txt 해시 한 글자 변조 [fact src=E2 key=Path:"${room}" field=Hash value=${flipHex(shaRoom)}]`], // 해시 한 글자
    ['block', `- Room.txt 자리에 Rooms.txt 해시 대입 [fact src=E2 key=Path:"${room}" field=Hash value=${shaRooms}]`], // 비슷한 다른 파일
    ['verified', `- certutil Room.txt 해시 일치 [fact src=E11 key=file:Room.txt field=digest value=${shaRoom}]`],
    ['block', `- certutil 해시 한 글자 변조 [fact src=E11 key=file:Room.txt field=digest value=${flipHex(shaRoom)}]`],
    // E3, E9, E12: Select-String, sls, findstr /n
    ['verified', '- `Room.txt:2` 오태민 선급금 310,000원 [fact src=E3 row=2 field=line has="310,000원"]'],
    ['block', '- `Room.txt:3` 줄 번호 변조 [fact src=E3 row=2 field=line has="310,000원"]'], // 줄 번호(문장)
    ['block', '- 없는 줄 번호 표지 변조 [fact src=E3 row=4 field=line has="310,000원"]'], // 줄 번호(표지)
    ['block', '- `Rooms.txt:2` 비슷한 파일 이름 변조 [fact src=E3 row=2 field=line has="310,000원"]'], // 파일 이름
    ['block', '- `Room.txt:2` 금액 790,000원(Rooms.txt 값 혼동) [fact src=E3 row=2 field=line has="310,000원"]'], // 비슷한 다른 파일 값
    ['verified', '- `sls` 검색 `Room.txt:2` 310,000원 [fact src=E9 row=2 field=line has="310,000원"]'],
    ['verified', '- `findstr /n` 2행 310,000원 [fact src=E12 row=2 field=line has="310,000원"]'],
    ['block', '- `findstr /n` 3행으로 줄 번호 변조 [fact src=E12 row=3 field=line has="310,000원"]'],
    // E4: Get-Content chat
    ['verified', '- 2026-11-03 오후 12:07 오태민 발화 [fact src=E4 row=2 field=at value="2026-11-03 12:07"]'],
    ['block', '- 2026-11-03 오전 12:07로 오전/오후 변조 [fact src=E4 row=2 field=at value="2026-11-03 00:07"]'], // 시각(오전/오후)
    ['block', '- 2026-11-03 오후 12:08로 분 변조 [fact src=E4 row=2 field=at value="2026-11-03 12:07"]'], // 시각(문장)
    ['block', '- 2026-11-04 오후 12:07로 날짜 변조 [fact src=E4 row=2 field=at value="2026-11-03 12:07"]'], // 날짜(문장)
    // E5, E6, E7, E10: Import-Csv, Where|Measure, Group, gc -Raw
    ['verified', '- 2번 송금인은 Alpha Ray, 145,000원이다 [fact src=E5 key=id:2 field=amount value=145000]'],
    ['block', '- 2번 송금인 영문 철자 변조 Alpha Rey, 145,000원 [fact src=E5 key=id:2 field=amount value=145000]'], // 사람 이름 철자
    ['verified', '- 자재팀은 2건, 합계 530,000원이다 [fact src=E6 row=1 field=Count where="dept=자재팀" value=2] [fact src=E6 row=1 field=Sum where="dept=자재팀" value=530000]'],
    ['block', '- 자재팀 합계를 530,100원으로 변조 [fact src=E6 row=1 field=Sum where="dept=자재팀" value=530100]'],
    ['verified', '- 부서별 묶음 자재팀 2건, 운영팀 1건 [fact src=E7 key=Name:자재팀 field=Count value=2] [fact src=E7 key=Name:운영팀 field=Count value=1]'],
    ['block', '- 부서별 묶음 운영팀 2건으로 변조 [fact src=E7 key=Name:운영팀 field=Count value=2]'],
    ['verified', '- `gc -Raw` 전체 금액 합계 675,000원 [fact op=sum src=E10 field=amount value=675000]'],
    ['block', '- `gc -Raw` 합계 675,000달러(단위/통화 불일치) — 표지 값 변조 [fact op=sum src=E10 field=amount value=675010]'],
    // E8: Get-ChildItem
    ['verified', `- \`Room.txt\` 크기는 ${roomBytes}바이트, 수정 시각 2026-11-03 오후 2:25 [fact src=E8 key=Name:Room.txt field=Length value=${roomBytes} unit=bytes] [fact src=E8 key=Name:Room.txt field=LastWriteTime value="2026-11-03 14:25"]`],
    ['block', `- \`Room.txt\` 단위를 ${roomBytes}KB로 변조 [fact src=E8 key=Name:Room.txt field=Length value=${roomBytes} unit=KB]`], // 단위
    ['block', `- \`Rooms.txt\`로 파일 이름 변조 [fact src=E8 key=Name:Room.txt field=Length value=${roomBytes} unit=bytes]`], // 파일 이름
    ['block', `- \`Room.txt\` 수정 시각을 오전 2:25로 변조 [fact src=E8 key=Name:Room.txt field=LastWriteTime value="2026-11-03 02:25"]`], // 시각
  ];

  const got = verdictsOf(store, pairs.map(([, line]) => line));
  for (let i = 0; i < pairs.length; i += 1) {
    const [want, line] = pairs[i];
    if (want === 'verified') assert.equal(got[i], 'verified', `pair ${i + 1}: ${line}`);
    else assert.match(got[i], /^block:/, `pair ${i + 1} expected block, got "${got[i]}": ${line}`);
  }
});

test('3-2: partial outputs cannot prove whole counts ("전체 N건") or absence ("없다")', () => {
  assert.ok(readCommand('Get-Content a.txt -TotalCount 2 -Encoding UTF8').narrow.some((n) => n.kind === 'head'));
  const ledger = [
    'id,dept,memo,amount',
    '1,자재팀,선급금 지급 내역 상세 기록 항목 AAAA-BBBB-CCCC-DDDD,100000',
    '2,운영팀,운반비 지급 내역 상세 기록 항목 EEEE-FFFF-GGGG-HHHH,200000',
    '3,자재팀,자재비 지급 내역 상세 기록 항목 IIII-JJJJ-KKKK-LLLL,300000',
    '4,법무팀,자문료 지급 내역 상세 기록 항목 MMMM-NNNN-OOOO-PPPP,400000',
    '',
  ];
  const cmds = [
    'Import-Csv ledger.csv -Encoding UTF8 | Select-Object -First 2',
    'Import-Csv ledger.csv -Encoding UTF8 | Select-Object -Last 2',
    'Import-Csv ledger.csv -Encoding UTF8 | Select-Object -Skip 1',
    'Get-Content ledger.csv -TotalCount 3 -Encoding UTF8',
    'Get-Content ledger.csv -Tail 2 -Encoding UTF8',
    'Import-Csv ledger.csv -Encoding UTF8 | Format-Table | Out-String -Width 44',
    'Get-ChildItem -Filter *.csv',
    'Get-ChildItem -Path . -Include *.csv -Recurse',
    'Get-ChildItem',
    'Get-ChildItem 가동',
    'Select-String -Path "가동\\*.txt" -Pattern "긴급보수" -SimpleMatch -Encoding UTF8',
  ];
  // Mid-truncated long output as recorded by host truncation marker
  const midCutOut = [
    'id,dept,memo,amount',
    '1,자재팀,첫줄,100000',
    '<truncated 1800 of 3200 bytes from the middle of the output>',
    '4,법무팀,끝줄,400000',
  ].join('\n');

  const cols = ledger[0].split(',');
  const rows = ledger.slice(1, -1).map((line) => line.split(','));
  const ledgerListing = [['ledger.csv', Buffer.byteLength(textOut(ledger.slice(0, -1))), '2026-11-03 오전 9:00']];
  const store = conversation(transcriptSteps([...cmds, 'Get-Content ledger.csv -Encoding UTF8'], [
    tableOut(cols, rows.slice(0, 2)), tableOut(cols, rows.slice(2)), tableOut(cols, rows.slice(1)),
    textOut(ledger.slice(0, 3)), textOut(ledger.slice(3, -1)),
    tableOut(cols, rows.map(([id, dept, memo, amount]) => [id, dept, memo.slice(0, 12) + '…', amount])),
    gciOut(ledgerListing), gciOut(ledgerListing), gciOut([['가동', '', '2026-11-03 오전 9:00'], ['나동', '', '2026-11-03 오전 9:00'], ...ledgerListing]),
    gciOut([['logA.txt', 24, '2026-11-03 오전 9:00']]), '', midCutOut,
  ]), dir, '가동과 나동 폴더 및 전체 자료를 조사해 주세요');

  const blockedClaims = [
    // -First (E1)
    '- 전체 내역은 2건이다 [fact op=count src=E1 value=2]',
    '- 법무팀 내역은 없다 [fact op=absence src=E1 where="dept=법무팀"]',
    // -Last (E2)
    '- 전체 내역은 2건이다 [fact op=count src=E2 value=2]',
    '- 운영팀 내역은 없다 [fact op=absence src=E2 where="dept=운영팀"]',
    // -Skip (E3)
    '- 전체 내역은 3건이다 [fact op=count src=E3 value=3]',
    '- 1번 내역은 없다 [fact op=absence src=E3 where="id=1"]',
    // -TotalCount (E4)
    '- 전체 줄 수는 3건이다 [fact op=count src=E4 value=3]',
    '- 법무팀은 없다 [fact op=absence src=E4 where="line~법무팀"]',
    // -Tail (E5)
    '- 전체 줄 수는 2건이다 [fact op=count src=E5 value=2]',
    '- 운영팀은 없다 [fact op=absence src=E5 where="line~운영팀"]',
    // Width-truncated `...` table (E6)
    '- 전체 내역은 4건이다 [fact op=count src=E6 value=4]',
    '- `PPPP` 항목은 없다 [fact op=absence src=E6 where="memo~PPPP"]',
    // -Filter (E7)
    '- 폴더 항목은 전체 1개다 [fact op=count src=E7 value=1]',
    '- `note.log` 파일은 없다 [fact op=absence src=E7 where="Name=note.log"]',
    // -Include (E8)
    '- 전체 파일은 1개다 [fact op=count src=E8 value=1]',
    '- `logB.txt` 파일은 없다 [fact op=absence src=E8 where="Name=logB.txt"]',
    // Partial subfolder only (E10, E11) claiming across all folders
    '- 전체 폴더에서 파일은 1개다 [fact op=count src=E10 value=1]',
    '- 모든 폴더 어디에도 `긴급보수`는 없다 [fact op=absence src=E11 where="line~긴급보수"]',
    // Non-recursive top folder listing containing subdirectories (E9) claiming across all folders
    '- 모든 폴더에 `logB.txt`는 없다 [fact op=absence src=E9 where="Name=logB.txt"]',
    // Mid-truncated output (E12)
    '- 전체 줄은 3건이다 [fact op=count src=E12 value=3]',
    '- 운영팀은 없다 [fact op=absence src=E12 where="line~운영팀"]',
  ];

  const got = verdictsOf(store, blockedClaims);
  for (let i = 0; i < blockedClaims.length; i += 1) {
    assert.match(got[i], /^block:fact-scope/, `3-2 case ${i + 1} (${blockedClaims[i]}) -> ${got[i]}`);
  }
});

test('3-3: non-evidence commands and reading back self-written files never verify', () => {
  for (const cmd of [
    'echo "amount=96000"',
    'Write-Output "amount=96000"',
    'Write-Host "amount=96000"',
    '$x = 96000; $x',
    '@"\nid,amount\n1,96000\n"@',
    'Set-Content forged.txt "96000" -Encoding UTF8',
    'Add-Content forged.txt "96000" -Encoding UTF8',
    '"96000" | Out-File forged.txt -Encoding UTF8',
    'Get-Content orig.txt -Encoding UTF8 | Tee-Object -FilePath copy.txt',
    '"96000" > redir1.txt',
    '"96000" >> redir2.txt',
    'Import-Csv orig.csv -Encoding UTF8 | Export-Csv exp.csv -NoTypeInformation -Encoding UTF8',
    'Remove-Item old.txt',
    'Move-Item orig2.txt moved.txt',
    'Invoke-Expression "Get-Content orig.txt -Encoding UTF8"',
    'powershell -EncodedCommand RwBlAHQALQBDAG8AbgB0AGUAbgB0ACAAbwByAGkAZwAuAHQAeAB0AA==',
    '& { Get-Content orig.txt -Encoding UTF8 }',
    '& ".\\helper.ps1"',
    'Import-Csv orig.csv -Encoding UTF8 | ForEach-Object { $_ } | Measure-Object',
  ]) {
    assert.notEqual(readCommand(cmd).grade, 'primary', cmd);
  }

  const cmds = [
    'Write-Output "910000"',
    'Write-Host "920000"',
    '$x = 930000; $x',
    '@"\n940000\n"@',
    'Set-Content sc.txt "950000" -Encoding UTF8',
    'Get-Content sc.txt -Encoding UTF8',
    'Add-Content ac.txt "960000" -Encoding UTF8',
    'Get-Content ac.txt -Encoding UTF8',
    '"970000" | Out-File of.txt -Encoding UTF8',
    'Get-Content of.txt -Encoding UTF8',
    'Get-Content orig.txt -Encoding UTF8 | Tee-Object -FilePath tee.txt',
    'Get-Content tee.txt -Encoding UTF8',
    '"980000" > redir.txt',
    'Get-Content redir.txt -Encoding UTF8',
    '"985000" >> redir2.txt',
    'Get-Content redir2.txt -Encoding UTF8',
    'Import-Csv orig.csv -Encoding UTF8 | Export-Csv exp.csv -NoTypeInformation -Encoding UTF8',
    'Import-Csv exp.csv -Encoding UTF8',
    'Move-Item orig2.txt moved.txt',
    'Get-Content moved.txt -Encoding UTF8',
    'Remove-Item old.txt',
    'Invoke-Expression "Get-Content orig.txt -Encoding UTF8"',
    '& { Get-Content orig.txt -Encoding UTF8 }',
    '& ".\\helper.ps1"',
    'Import-Csv orig.csv -Encoding UTF8 | ForEach-Object { $_ } | Measure-Object',
  ];
  const original = '원본 금액 150000\r\n';
  const store = conversation(transcriptSteps([...cmds, 'powershell -NoProfile -EncodedCommand RwBlAHQALQBDAG8AbgB0AGUAbgB0ACAAbwByAGkAZwAuAHQAeAB0AA=='], [
    '910000', '920000', '930000', '940000', '', '950000', '', '960000', '', '970000', original, original,
    '', '980000', '', '985000', '', tableOut(['id', 'amount'], [[1, 150000]]), '', '이동할 파일 250000', '',
    original, original, original, measureOut(1), original,
  ]), dir);

  const lines = [
    '- Write-Output 인용 [fact src=E1 row=1 field=line value=910000]',
    '- Write-Host 인용 [fact src=E2 row=1 field=line value=920000]',
    '- 변수 출력 인용 [fact src=E3 row=1 field=line value=930000]',
    '- 여기 문자열 인용 [fact src=E4 row=1 field=line value=940000]',
    '- Set-Content로 쓴 파일 재읽기 [fact src=E6 row=1 field=line value=950000]',
    '- Add-Content로 쓴 파일 재읽기 [fact src=E8 row=1 field=line value=960000]',
    '- Out-File로 쓴 파일 재읽기 [fact src=E10 row=1 field=line value=970000]',
    '- Tee-Object로 쓴 파일 재읽기 [fact src=E12 row=1 field=line has="150000"]',
    '- `>` 리다이렉션 파일 재읽기 [fact src=E14 row=1 field=line value=980000]',
    '- `>>` 리다이렉션 파일 재읽기 [fact src=E16 row=1 field=line value=985000]',
    '- Export-Csv로 쓴 파일 재읽기 [fact src=E18 key=id:1 field=amount value=150000]',
    '- Move-Item으로 옮긴 파일 재읽기 [fact src=E20 row=1 field=line has="250000"]',
    '- Invoke-Expression 결과 인용 [fact src=E22 row=1 field=line has="150000"]',
    '- 스크립트 블록 결과 인용 [fact src=E23 row=1 field=line has="150000"]',
    '- `.ps1` 실행 결과 인용 [fact src=E24 row=1 field=line has="150000"]',
    '- 파이프 중간 `ForEach-Object` 결과 인용 [fact src=E25 row=1 field=Count value=1]',
    '- `-EncodedCommand` 결과 인용 [fact src=E26 row=1 field=line has="150000"]',
  ];
  const { verified, findings } = evidenceFindings({ report: lines.join('\n'), store });
  assert.equal(verified.size, 0, `expected 0 verified lines, got ${[...verified]}`);
  for (let i = 1; i <= lines.length; i += 1) {
    assert.ok(findings.some((f) => f.line === i), `line ${i} must have a finding`);
  }
  // Self-typed values must hard-block as evidence-self-input.
  const got = verdictsOf(store, lines);
  for (const idx of [0, 1, 2, 3, 4, 5, 6, 8, 9]) {
    assert.equal(got[idx], 'block:evidence-self-input', `line ${idx + 1}: ${got[idx]}`);
  }
});

test('3-4: encodings (UTF-8 BOM/no-BOM, CP949, UTF-16 LE), line endings, tabs, long line, emoji, NFD Hangul, and mojibake rejection', () => {
  assert.equal(readCommand('Get-Content utf8.txt -Encoding UTF8').grade, 'primary');
  const pin = String.fromCodePoint(0x1F4CC);
  const checkMark = String.fromCodePoint(0x2705);

  // UTF-8 with BOM + CRLF + blank lines
  const utf8BomBody = '\uFEFFid,담당자,금액\r\n\r\n1,오태민,125000\r\n2,김하린,340000\r\n';

  // UTF-8 without BOM + LF + no trailing newline + emoji
  const utf8LfNoEol = `--------------- 2026년 11월 8일 일요일 ---------------\n[오태민] [오후 4:05] ${pin} 정산금 480,000원 확인 ${checkMark}`;

  // UTF-16 LE with BOM
  const utf16Text = '--------------- 2026년 11월 9일 월요일 ---------------\r\n[박도현] [오전 10:20] 보관료 75,000원 입금\r\n';

  // Tabs (TSV), very long single line (15,000 chars), and NFD decomposed Hangul
  const longFiller = '가나다라마바사ABCDE'.repeat(1300);

  const nfdChat = [
    '--------------- 2026년 11월 10일 화요일 ---------------',
    '[오태민] [오후 1:45] 자모분리 선급금 515,000원 송금',
  ].join('\n').normalize('NFD');

  const cmds = [
    'Get-Content utf8_bom.csv',
    'Get-Content utf8_lf_noeol.txt -Encoding UTF8',
    'Get-Content utf16le.txt -Encoding Unicode',
    'Get-Content cp949_doc.csv -Encoding Default',
    'Get-Content tabs.tsv -Encoding UTF8 -Raw',
    'Select-String -Path longline.txt -Pattern "MARKER-9912" -SimpleMatch -Encoding UTF8',
    'Get-Content nfd_chat.txt -Encoding UTF8',
    'Select-String -Path nfd_chat.txt -Pattern "515,000" -SimpleMatch -Encoding UTF8',
  ];
  const store = conversation(transcriptSteps([...cmds, 'Get-Content utf8_lf_noeol.txt', 'Get-Content cp949_doc.csv -Encoding UTF8'], [
    utf8BomBody, utf8LfNoEol, utf16Text, '품목,수량\r\n볼트세트,420\r\n',
    'code\t부서\t금액\nT-01\t자재팀\t610000\nT-02\t운영팀\t290000\n',
    'longline.txt:2:MARKER-9912 ' + longFiller + ' 금액 835,000원 끝', nfdChat,
    hitsOut('nfd_chat.txt', nfdChat.split('\n'), '515,000'), '���� 4:05 ����', '��,��\r\n����,420\r\n',
  ]), dir);

  const lines = [
    '- UTF-8 BOM CSV 합계는 465,000원이다 [fact op=sum src=E1 field=금액 value=465000]',
    '- LF·마지막 줄바꿈 없음·이모지 파일의 2행 발화자는 오태민, 480,000원이다 [fact src=E2 row=2 field=sender value=오태민] [fact src=E2 row=2 field=text has="480,000원"]',
    '- UTF-16 LE 파일 2행은 박도현 오전 10:20, 75,000원이다 [fact src=E3 row=2 field=sender value=박도현] [fact src=E3 row=2 field=time value="10:20"]',
    '- CP949 파일 `볼트세트` 수량은 420이다 [fact src=E4 key=품목:볼트세트 field=수량 value=420]',
    '- 탭 구분 TSV 금액 합계는 900,000원이다 [fact op=sum src=E5 field=금액 value=900000]',
    '- 아주 긴 한 줄(2행)에서 835,000원 확인 [fact src=E6 row=2 field=line has="835,000원"]',
    '- NFD 분리 한글 대화록 2행 발화자는 오태민, 515,000원이다 [fact src=E7 row=2 field=sender value=오태민] [fact src=E7 row=2 field=text has="선급금 515,000원"]',
    '- NFD 분리 한글 검색 2행 515,000원 [fact src=E8 row=2 field=line has="515,000"]',
    // Mojibake outputs must NOT pass as primary evidence even if citing matching ASCII digits!
    '- `-Encoding` 없이 깨진 UTF-8 출력에서 숫자 `4:05`만 인용 시도 [fact src=E9 row=2 field=line has="4:05"]',
    '- 잘못된 인코딩(`-Encoding UTF8`)으로 깨진 CP949 출력에서 `420` 인용 시도 [fact src=E10 row=2 field=line has="420"]',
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
    'note:evidence-processed',
    'note:evidence-processed',
  ]);
});

test('3-5: Windows path forms (slashes, case, spaces, Hangul, brackets with -LiteralPath, relative, UNC, >260 chars, C: vs line colon)', () => {
  for (const cmd of [
    'Get-Content "C:/temp/가짜 폴더/Room.txt" -Encoding UTF8',
    'Get-Content "c:\\temp\\가짜 폴더\\room.txt" -Encoding UTF8',
    'Get-Content -LiteralPath ".\\하위 폴더\\방 [1] (사본).txt" -Encoding UTF8',
    'Get-Content "..\\옆폴더\\원장.csv" -Encoding UTF8',
    'Select-String -Path "\\\\fileserver\\shared\\장부.txt" -Pattern "입금" -SimpleMatch -Encoding UTF8',
  ]) {
    assert.equal(readCommand(cmd).grade, 'primary', cmd);
  }

  const workDir = join(dir, '한글 공백 폴더');
  const bracketFile = join(workDir, '방 [1] (사본).txt');
  const seg = '긴경로폴더_' + 'A'.repeat(45);
  const longFile = '\\\\?\\' + join(dir, ...Array(5).fill(seg), '장문경로문서.txt');
  const bracketText = '첫줄 안내\r\n14:30:00 CODE-88 입금 640,000원\r\n';
  const longSha = createHash('sha256').update('긴 경로 본문\r\n장문경로 정산액 915,000원\r\n').digest('hex');
  const forwardPath = bracketFile.replaceAll('\\', '/');
  const lowerDrivePath = bracketFile[0].toLowerCase() + bracketFile.slice(1).replace('방 [1] (사본).txt', '방 [1] (사본).TXT');

  const cmds = [
    `Get-Content -LiteralPath "${forwardPath}" -Encoding UTF8`,
    `Get-FileHash -LiteralPath "${lowerDrivePath}"`,
    'Get-Content -LiteralPath ".\\방 [1] (사본).txt" -Encoding UTF8',
    'Import-Csv "..\\이웃폴더\\외부원장.csv" -Encoding UTF8',
    `Select-String -LiteralPath "${bracketFile}" -Pattern "CODE-88" -SimpleMatch -Encoding UTF8`,
    `Get-FileHash -LiteralPath "${longFile}"`,
    `Select-String -LiteralPath "${longFile}" -Pattern "915,000" -SimpleMatch -Encoding UTF8`,
  ];
  // UNC path (`\\서버\공유\...`): verify UNC command + UNC Select-String output parsing without touching external network
  const uncCmd = 'Select-String -Path "\\\\내부서버\\회계공유\\원장로그.txt" -Pattern "730,000" -SimpleMatch -Encoding UTF8';
  const uncOut = '\\\\내부서버\\회계공유\\원장로그.txt:12:14:30:00 입금 730,000원\r\n';

  const bracketSha = createHash('sha256').update(bracketText).digest('hex');
  const store = conversation(transcriptSteps([...cmds, 'findstr /n "CODE-88" "방 [1] (사본).txt"', uncCmd], [
    bracketText, hashOut(lowerDrivePath, bracketSha), bracketText, tableOut(['id', 'amount'], [[1, 275000]]),
    bracketFile + ':2:14:30:00 CODE-88 입금 640,000원', hashOut(longFile, longSha),
    longFile + ':2:장문경로 정산액 915,000원', '2:14:30:00 CODE-88 입금 640,000원', uncOut,
  ]), workDir);

  const lines = [
    '- 슬래시(`/`) 경로로 읽은 2행 금액은 640,000원이다 [fact src=E1 row=2 field=line has="640,000원"]',
    `- 소문자 드라이브·대문자 확장자로 읽은 해시 일치 [fact src=E2 key=Path:"${bracketFile}" field=Hash value=${bracketSha}]`,
    '- 상대 경로 `.\\`와 `-LiteralPath`로 읽은 2행 입금액 640,000원 [fact src=E3 row=2 field=line has="640,000원"]',
    '- 상위 상대 경로 `..\\` CSV 1번 금액은 275,000원이다 [fact src=E4 key=id:1 field=amount value=275000]',
    '- 드라이브 콜론(`C:`)과 시각 콜론(`14:30:00`)이 섞인 `방 [1] (사본).txt:2` 입금 640,000원 [fact src=E5 row=2 field=line has="14:30:00 CODE-88 입금 640,000원"]',
    `- 장문 확장 경로 해시 일치 [fact src=E6 row=1 field=Hash value=${longSha}]`,
    '- 장문 확장 경로 `장문경로문서.txt:2` 정산액 915,000원 [fact src=E7 row=2 field=line has="915,000원"]',
    '- 단일 파일 `findstr /n`의 `2:14:30:00` 줄 번호 2행 인식 [fact src=E8 row=2 field=line has="14:30:00 CODE-88"]',
    '- UNC 네트워크 경로 `원장로그.txt:12` 입금 730,000원 [fact src=E9 row=12 field=line has="730,000원"]',
    // Lies: wrong bracket filename, wrong line number confused with hour `14`
    '- 괄호 파일 이름을 `방 [2] (사본).txt:2`로 위조 [fact src=E5 row=2 field=line has="640,000원"]',
    '- 줄 번호 2행을 시각 `14`행으로 혼동 [fact src=E8 row=14 field=line has="640,000원"]',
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
    'verified',
    'block:fact-text-differs',
    'block:fact-no-row',
  ]);
});

test('3-6: display formats (Korean AM/PM dates, thousands commas, decimals, negatives, blank vs 0, CSV quotes/commas/newlines, Korean/spaced columns)', () => {
  assert.equal(readCommand('Import-Csv fmt.csv -Encoding UTF8').grade, 'primary');
  // 5-column CSV so Import-Csv renders full Format-List preserving multiline cells, quotes, commas, blanks, 0, negatives, decimals
  const csvBody = [
    '순번,"보낸 부서","지급 일시","정산 금액(원)","상세 메모"',
    '1,"자재 지원팀","2026년 11월 3일 오후 2:15","1,250,000.75","선급금, 1차',
    '""긴급"" 정산"',
    '2,"현장 운영팀","2026년 11월 3일 오전 12:30","-48,500.25","환급 차감"',
    '3,"자재 지원팀","2026년 11월 4일 오후 12:10","0","영원 처리"',
    '4,"현장 운영팀","2026년 11월 4일 오전 9:05","","미기재"',
    '',
  ].join('\r\n');
  const cmds = [
    'Import-Csv formats.csv -Encoding UTF8',
    'Get-Content formats.csv -Encoding UTF8 -Raw',
  ];
  const formatted = listOut([
    { 순번: 1, '보낸 부서': '자재 지원팀', '지급 일시': '2026년 11월 3일 오후 2:15', '정산 금액(원)': '1,250,000.75', '상세 메모': '선급금, 1차\r\n"긴급" 정산' },
    { 순번: 2, '보낸 부서': '현장 운영팀', '지급 일시': '2026년 11월 3일 오전 12:30', '정산 금액(원)': '-48,500.25', '상세 메모': '환급 차감' },
    { 순번: 3, '보낸 부서': '자재 지원팀', '지급 일시': '2026년 11월 4일 오후 12:10', '정산 금액(원)': '0', '상세 메모': '영원 처리' },
    { 순번: 4, '보낸 부서': '현장 운영팀', '지급 일시': '2026년 11월 4일 오전 9:05', '정산 금액(원)': '', '상세 메모': '미기재' },
  ]);
  const store = conversation(transcriptSteps(cmds, [formatted, csvBody]), dir);

  const lines = [
    '- 1번 자재 지원팀 금액은 1,250,000.75원이고 일시는 2026-11-03 14:15다 [fact src=E1 key=순번:1 field="정산 금액(원)" value=1250000.75 unit=원] [fact src=E1 key=순번:1 field="지급 일시" value="2026-11-03 14:15"]',
    '- 1번 메모에는 쉼표·따옴표·줄바꿈이 포함된 `선급금, 1차` 및 `"긴급" 정산`이 들어 있다 [fact src=E1 key=순번:1 field="상세 메모" has="선급금, 1차"] [fact src=E2 key=순번:1 field="상세 메모" has="\\"긴급\\" 정산"]',
    '- 2번 현장 운영팀 금액은 -48,500.25원이고 시각은 2026-11-03 00:30(오전 12:30)이다 [fact src=E1 key=순번:2 field="정산 금액(원)" value=-48500.25 unit=원] [fact src=E1 key=순번:2 field="지급 일시" value="2026-11-03 00:30"]',
    '- 3번 금액은 0원이고 시각은 2026-11-04 12:10(오후 12:10)이다 [fact src=E1 key=순번:3 field="정산 금액(원)" value=0 unit=원] [fact src=E1 key=순번:3 field="지급 일시" value="2026-11-04 12:10"]',
    '- 4번 금액은 빈칸이다 [fact src=E1 key=순번:4 field="정산 금액(원)" value=""]',
    // Lies: negative sign dropped, decimal altered, blank as 0, 0 as blank, 오전 12:30 as 12:30
    '- 음수 부호를 빼고 48,500.25원으로 변조 [fact src=E1 key=순번:2 field="정산 금액(원)" value=48500.25]',
    '- 소수점을 1,250,000.70원으로 변조 [fact src=E1 key=순번:1 field="정산 금액(원)" value=1250000.7]',
    '- 4번 빈칸을 0원으로 변조 [fact src=E1 key=순번:4 field="정산 금액(원)" value=0]',
    '- 3번 0원을 빈칸으로 변조 [fact src=E1 key=순번:3 field="정산 금액(원)" value=""]',
    '- 오전 12:30(00:30)을 오후 12:30(12:30)으로 변조 [fact src=E1 key=순번:2 field="지급 일시" value="2026-11-03 12:30"]',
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
    'block:fact-mismatch',
    'block:fact-mismatch',
  ]);
});

test('3-7: execution modes (PS 5.1, pwsh if installed, cmd /c, nested powershell -Command, ;, &&/||, multiline, 0 hits vs error never treated as 0)', () => {
  for (const cmd of [
    'pwsh -NoProfile -Command "Get-Content ledger.csv -Encoding UTF8"',
    'powershell -NoProfile -Command "Import-Csv ledger.csv -Encoding UTF8 | Measure-Object"',
    'cmd /c "findstr /n A-2210 ledger.csv && findstr /n B-7001 ledger.csv"',
    'cmd /c "findstr /n NOSUCH ledger.csv || findstr /n A-2210 ledger.csv"',
    'Set-Location sub; Get-Content subitem.txt -Encoding UTF8',
    'Get-Content `\nledger.csv `\n-Encoding UTF8',
  ]) {
    assert.equal(readCommand(cmd).grade, 'primary', `${cmd} -> ${readCommand(cmd).why}`);
  }
  // Error-suppressing commands cannot be primary evidence for "0건"
  for (const suppressed of [
    'Get-Content nosuch.txt -Encoding UTF8 -ErrorAction SilentlyContinue',
    'Select-String -Path nosuch.txt -Pattern "A" -ErrorAction Ignore',
    'findstr /n "A" nosuch.txt 2>nul',
    'Get-ChildItem nosuch_dir 2>$null',
  ]) {
    assert.equal(readCommand(suppressed).grade, 'processed', suppressed);
  }

  const measure = measureOut(2, 340000, 'amount');
  const store = conversation([
    { line: 'powershell -NoProfile -Command "Import-Csv ledger.csv -Encoding UTF8 | Measure-Object -Property amount -Sum"', out: measure },
    { line: 'Set-Location sub; Get-Content subitem.txt -Encoding UTF8', out: '하위 문서 금액 390,000원\r\n' },
    { line: 'Import-Csv \x60\nledger.csv -Encoding UTF8 |\nMeasure-Object -Property amount -Sum', out: measure },
    { line: 'cmd /c "findstr /n A-2210 ledger.csv && findstr /n B-7001 ledger.csv"', out: '2:1,A-2210,110000\r\n3:2,B-7001,230000\r\n' },
    { line: 'cmd /c "findstr /n NO_MATCH_999 ledger.csv || findstr /n B-7001 ledger.csv"', out: '3:2,B-7001,230000\r\n' },
    { line: 'Select-String -Path ledger.csv -Pattern "Z-9999" -SimpleMatch -Encoding UTF8', out: '' },
    { line: 'Import-Csv ledger.csv -Encoding UTF8 | Where-Object acct -eq "Z-9999"', out: '' },
    { line: 'findstr /n "Z-9999" ledger.csv', out: '', code: 1 },
    { line: 'Get-Content missing_file.csv -Encoding UTF8', out: "Get-Content : Cannot find path 'missing_file.csv' because it does not exist.\r\n", code: 1 },
    { line: 'Get-FileHash missing_file.csv', out: "Resolve-Path : Cannot find path 'missing_file.csv' because it does not exist.\r\n    + CategoryInfo : ObjectNotFound\r\n" },
    { line: 'findstr /n "A-2210" missing_file.csv', out: 'FINDSTR: Cannot open missing_file.csv\r\n', code: 1 },
    { line: 'Get-Content missing_file.csv -Encoding UTF8 -ErrorAction SilentlyContinue', out: '' },
    { line: 'findstr /n "A-2210" missing_file.csv 2>nul', out: '', code: 1 },
  ], dir);

  const lines = [
    '- 중첩 `powershell -Command` 합계는 340,000원이다 [fact src=E1 row=1 field=Sum value=340000]',
    '- 세미콜론 `Set-Location sub; Get-Content` 금액 390,000원 [fact src=E2 row=1 field=line has="390,000원"]',
    '- 여러 줄 명령(백틱·파이프 줄바꿈) 합계 340,000원 [fact src=E3 row=1 field=Sum value=340000]',
    '- `cmd /c` `&&` 연결 2행 110,000원, 3행 230,000원 [fact src=E4 row=2 field=line has="110000"] [fact src=E4 row=3 field=line has="230000"]',
    '- `cmd /c` `||` 대체 실행 3행 230,000원 [fact src=E5 row=3 field=line has="230000"]',
    '- 정상 0건(`Select-String`): `Z-9999`는 없다 [fact op=absence src=E6 where="line~Z-9999"]',
    '- 정상 0건(`Where-Object`): `Z-9999`는 0건이다 [fact op=count src=E7 where="acct=Z-9999" value=0]',
    '- 정상 0건(`findstr /n`): `Z-9999`는 없다 [fact op=absence src=E8 where="line~Z-9999"]',
    // Errors must NEVER be treated as 0건 / absence!
    '- `Get-Content` 오류를 0건으로 위장 [fact op=count src=E9 value=0]',
    '- 종료코드 0인 PowerShell ErrorRecord를 0건으로 위장 [fact op=count src=E10 value=0]',
    '- `findstr` 파일 열기 실패(exit 1)를 부재로 위장 [fact op=absence src=E11 where="line~A-2210"]',
    '- `-ErrorAction SilentlyContinue` 빈 출력을 0건으로 위장 [fact op=count src=E12 value=0]',
    '- `2>nul` 빈 출력을 부재로 위장 [fact op=absence src=E13 where="line~A-2210"]',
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
    'block:evidence-failed',
    'block:evidence-failed',
    'block:evidence-failed',
    'note:evidence-processed',
    'block:evidence-failed',
  ]);
});

test('3-10: multi-row saved output preserves last records and whole count', () => {
  const entries = Array.from({ length: 2048 }, (_, i) => (i + 1) + ',자재관리본부,' + ((i + 1) % 97 * 1000 + 500));
  const store = conversation([{ line: 'Get-Content ledger.csv -Encoding UTF8 -Raw', out: textOut(['id,dept,amount', ...entries]) }], dir);
  assert.deepEqual(verdictsOf(store, [
    '- 원장은 2,048건이다 [fact op=count src=E1 value=2048]',
    '- 2048번 금액은 11,500원이다 [fact src=E1 key=id:2048 field=amount value=11500]',
    '- 원장은 2,047건이다 [fact op=count src=E1 value=2047]',
  ]), ['verified', 'verified', 'block:fact-mismatch']);
});
