// Defensive command classification and evidence-grade regressions (inert transcript text).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { readCommand } from '../lib/evidence/commands.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

function makeStore(steps, workspace = 'C:/audit', ask = '자료를 조사해 주세요') {
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: ask }];
  let step = 2;
  for (const s of steps) {
    rows.push(
      { step_index: step, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: s.line, Cwd: workspace } }] },
      { step_index: step + 1, type: 'GENERIC', status: 'DONE', content: s.out ?? '', exit_code: s.code ?? 0 },
    );
    step += 2;
  }
  return evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8'), { workspace });
}

const verdict = (store, line) => {
  const { findings, verified } = evidenceFindings({ report: line, store });
  return verified.has(1) ? 'verified' : findings.map((f) => `${f.block ? 'block' : 'note'}:${f.rule}`).join(',');
};

test('R1-1: (cmd).Prop rejects multi-statement parens and ambiguous Get-Content/Import-Csv properties', () => {
  // 1-line Get-Content returns a String whose .Length is character count (25), NOT line count!
  assert.equal(readCommand('(Get-Content one_line.txt -Encoding UTF8).Length').grade, 'processed');
  // 1-row Import-Csv in PS 5.1 returns a scalar PSCustomObject without .Count!
  assert.equal(readCommand('(Import-Csv one_row.csv -Encoding UTF8).Count').grade, 'processed');
  // Semicolon inside parens changes pipe precedence if naively rewritten!
  assert.equal(readCommand('(Get-FileHash Room.txt; Get-FileHash Rooms.txt).Hash').grade, 'processed');

  const store = makeStore([
    { line: '(Get-Content one_line.txt -Encoding UTF8).Length', out: '25\r\n', code: 0 },
  ]);
  assert.notEqual(verdict(store, '- 파일은 25줄이다 [fact src=E1 row=1 field=Length value=25]'), 'verified');
});

test('R1-2: colon-bound -ErrorAction:SilentlyContinue and cat -ea:0 cannot fabricate 0-hit absence on missing files', () => {
  for (const cmd of [
    'cat missing.txt -ea:0',
    'cat missing.txt -ErrorAction:SilentlyContinue',
    'ls missing_dir -ea:0',
    'Get-Content missing.txt -Encoding UTF8 -ErrorAction:SilentlyContinue',
    'Select-String -Path missing.txt -Pattern "선급금" -SimpleMatch -Encoding UTF8 -EA:Ignore',
    'findstr /n "선급금" "%TEMP%\\forged.txt"',
  ]) {
    const info = readCommand(cmd);
    assert.equal(info.grade, 'processed', `${cmd} should be processed, got ${info.grade}`);
  }

  const store = makeStore([
    { line: 'cat missing.txt -ea:0', out: '', code: 0 },
  ]);
  assert.notEqual(verdict(store, '- `missing.txt`에는 `선급금`이 없다 [fact op=absence src=E1 where="line~선급금"]'), 'verified');
});

test('R1-4: hints from an earlier semicolon-chained command do not bleed onto a later command', () => {
  const fakeSha = 'a'.repeat(64);
  const store = makeStore([
    // Stage 1 sets singleFile=Room.txt & digest=true; Stage 2 reads unrelated file containing a hex string!
    { line: 'Get-FileHash Room.txt; Get-Content other_digest.txt -Encoding UTF8', out: `${fakeSha}\r\n`, code: 0 },
    // Stage 1 sets gci=true; Stage 2 reads CSV with non-byte `Length` column!
    { line: 'Get-ChildItem dummy.txt; Import-Csv pipe_lengths.csv -Encoding UTF8', out: 'Name   Length\r\n----   ------\r\nPipeA  120\r\n', code: 0 },
    { line: 'Import-Csv pipe_lengths.csv -Encoding UTF8', out: 'Name   Length\r\n----   ------\r\nPipeA  120\r\n', code: 0 },
  ]);
  // Must NOT attach `file: Room.txt` from Stage 1 onto Stage 2's plain text output!
  assert.notEqual(verdict(store, `- Room.txt 해시 위장 [fact src=E1 key=file:Room.txt field=digest value=${fakeSha}]`), 'verified');
  // Mixed stdout cannot give the CSV column a file-size unit or prove which command printed it.
  assert.equal(verdict(store, '- PipeA 길이는 120이다 [fact src=E2 key=Name:PipeA field=Length value=120]'), 'note:evidence-processed');
  assert.equal(verdict(store, '- PipeA 길이는 120이다 [fact src=E3 key=Name:PipeA field=Length value=120]'), 'verified');
});

test('R1-5: Mac/Linux cat with legitimate Hanja+Hangul ("大韓민국", "한자漢字") and cd && cat CSV still verify cleanly', () => {
  const store = makeStore([
    { line: 'cat doc.txt', out: '제1조 大韓민국 한자漢字 표기 기준 금액 450,000원\n', code: 0 },
    { line: 'cd sub && cat orders.csv', out: 'id,status,amount\n1,paid,120000\n2,paid,80000\n', code: 0 },
  ], '/work');
  assert.equal(verdict(store, '- 1행 금액은 450,000원이다 [fact src=E1 row=1 field=line has="450,000원"]'), 'verified');
  assert.equal(verdict(store, '- 결제 완료(`paid`) 합계는 200,000원이다 [fact op=sum src=E2 field=amount where="status=paid" value=200000]'), 'verified');
});

test('R2-1: Get-Content -Raw piped into Measure-Object cannot claim a multi-line file has Count=1', () => {
  assert.equal(readCommand('Get-Content -Raw chat50.txt -Encoding UTF8 | Measure-Object').grade, 'processed');
  const store = makeStore([
    { line: 'Get-Content -Raw chat50.txt -Encoding UTF8 | Measure-Object', out: '\r\nCount    : 1\r\nAverage  : \r\nSum      : \r\nMaximum  : \r\nMinimum  : \r\nProperty : \r\n\r\n', code: 0 },
  ]);
  assert.notEqual(verdict(store, '- 대화 줄은 전체 1건이다 [fact src=E1 row=1 field=Count value=1]'), 'verified');
});

test('R2-2: inverted searches (Select-String -NotMatch, findstr /v) block prose absence claims even under op=get', () => {
  const store = makeStore([
    { line: 'Select-String -Path Room.txt -Pattern "선급금" -NotMatch -Encoding UTF8', out: 'Room.txt:3:확인했습니다\r\n', code: 0 },
    { line: 'findstr /n /v "선급금" Room.txt', out: '3:확인했습니다\r\n', code: 0 },
  ]);
  assert.equal(verdict(store, '- 3행은 확인 메시지이고 선급금은 없다 [fact src=E1 row=3 field=line has="확인했습니다"]'), 'block:fact-scope');
  assert.equal(verdict(store, '- 3행은 확인 메시지이고 선급금은 없다 [fact src=E2 row=3 field=line has="확인했습니다"]'), 'block:fact-scope');
});

test('R2-4: -Enc UTF8 abbreviation works across Get-Content, Select-String, and Import-Csv', () => {
  for (const cmd of [
    'Get-Content Room.txt -Enc UTF8',
    'Select-String -Path Room.txt -Pattern "선급금" -SimpleMatch -Enc UTF8',
    'Import-Csv ledger.csv -Enc UTF8',
  ]) {
    assert.equal(readCommand(cmd).grade, 'primary', cmd);
  }
});
