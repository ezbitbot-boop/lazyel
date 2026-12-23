import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { judgeEntries } from '../lib/evidence/judge.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';
import { checkExists } from '../lib/guards/exists.mjs';
import { queryFindings } from '../lib/guards/query-claims.mjs';
import { projectedTable } from '../lib/guards/tabular-output.mjs';
import { fileHistory, observeShell } from '../lib/guards/transcript-files.mjs';
import { recordExtractions } from '../lib/packs/forensic-digests.mjs';

const cwd = 'C:\\Case';
function storeOf(steps) {
  return evidenceStore(Buffer.from(steps.flatMap(([command, content, exit_code = 0, dir = cwd], i) => [
    { step_index: i * 2 + 1, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: command, Cwd: dir } }] },
    { step_index: i * 2 + 2, type: 'GENERIC', status: 'DONE', exit_code, content },
  ]).map((row) => JSON.stringify(row)).join('\n') + '\n'), { workspace: cwd });
}
const check = (store, report) => evidenceFindings({ report, store });

// Windows PowerShell 5.1 output samples from the named Microsoft Learn examples.
// Commands are transcript strings; paths are never opened by the test.
const iso = 'C:\\Users\\user1\\Downloads\\Contoso8_1_ENT.iso';
const sha384 = '20AB1C2EE19FC96A7C66E33917D191A24E3CE9DAC99DB7C786ACCE31E559144FEAFC695C58E508E2EBBC9D3C96F21FA3';
const hashLine = `Get-FileHash ${iso} -Algorithm SHA384 | Format-List`;
// https://learn.microsoft.com/powershell/module/microsoft.powershell.utility/get-filehash?view=powershell-5.1#example-2-compute-the-hash-value-for-an-iso-file
const hashOut = `Algorithm : SHA384\nHash      : ${sha384}\nPath      : ${iso}\n`;
const helpPath = 'C:\\Program Files\\PowerShell\\6\\en-US\\default.help.txt';
// https://learn.microsoft.com/powershell/module/microsoft.powershell.utility/select-string?view=powershell-5.1#example-3-find-a-pattern-match
const helpOut = `${helpPath}:27:    beginning at https://go.microsoft.com/fwlink/?LinkID=108518.\n${helpPath}:50:    or go to: https://go.microsoft.com/fwlink/?LinkID=210614\n`;
// https://learn.microsoft.com/powershell/module/microsoft.powershell.utility/measure-object?view=powershell-5.1#example-3-measure-text-in-a-text-file
const measureOut = 'Lines Words Characters Property\n----- ----- ---------- --------\n    4     4         15\n';

test('documented Windows stdout verifies the named digest, help-file coordinate and measured lines', () => {
  const store = storeOf([
    [hashLine, hashOut],
    [`Select-String -Path "${helpPath}" -Pattern '\\?'`, helpOut],
    ['Get-Content C:\\Temp\\tmp.txt | Measure-Object -Character -Line -Word', measureOut],
  ]);
  const reports = [
    `- ISO digest [fact src=E1 key=Path:Contoso8_1_ENT.iso field=Hash value=${sha384.toLowerCase()}]`,
    '- Reference at `default.help.txt:50` [fact src=E2 row=50 field=line has="LinkID=210614"]',
    '- 4 lines [fact src=E3 row=1 field=Lines value=4]',
    `- Different ISO digest [fact src=E1 key=Path:Contoso8_1_ENT.iso field=Hash value=0${sha384.slice(1)}]`,
    '- Reference at `default.help.txt:27` [fact src=E2 row=50 field=line has="LinkID=210614"]',
    '- 5 lines [fact src=E3 row=1 field=Lines value=5]',
  ];
  const r = check(store, reports.join('\n'));
  assert.deepEqual([...r.verified], [1, 2, 3]);
  assert.deepEqual(r.findings.filter((f) => f.block).map((f) => f.line), [4, 5, 6]);
});

test('a multiline POSIX SQL WHERE clause is not a PowerShell stage', () => {
  const store = storeOf([[
    `sqlite3 -header -csv ledger.db "\nSELECT id, amount FROM ledger\nWHERE dept = 'purchasing';\n" && echo "=== totals ===" && sqlite3 -header -csv ledger.db "SELECT COUNT(*) AS cnt FROM ledger;"`,
    'id,amount\n1,120000\n=== totals ===\ncnt\n2\n', 0, '/case',
  ]]);
  const r = check(store, '- 구매 부서 1번 금액 120,000원 [fact src=E1.1 key=id:1 field=amount where=dept=purchasing value=120000]'
    + '\n- 원장 2건 [fact src=E1.2 row=1 field=cnt value=2]');
  assert.deepEqual([...r.verified], [1, 2]);
});

test('numbered chat rows keep their dated separator across Windows path casing (W18)', () => {
  const store = storeOf([
    ['Select-String -LiteralPath "C:\\Case\\가짜 문서.txt" -Pattern "---" -SimpleMatch -Encoding UTF8', 'C:\\Case\\가짜 문서.txt:1:--------------- 2026년 11월 3일 화요일 ---------------\r\n'],
    ['Select-String -LiteralPath "c:\\case\\가짜 문서.txt" -Pattern "310,000" -SimpleMatch -Encoding UTF8', 'c:\\case\\가짜 문서.txt:2:[오태민] [오후 12:07] 선급금 310,000원\r\n', 0, 'c:\\case'],
  ]);
  const text = '- `가짜 문서.txt:2`에서 2026-11-03 12:07에 310,000원 송금\n- `가짜 문서.txt:2`에서 2026-11-04 12:07에 310,000원 송금';
  const entries = [1, 2].map((line) => ({ line, verdict: 'unmarked', reason: '근거 미표시' }));
  judgeEntries({ text, entries, store });
  assert.equal(entries[0].check, 'row');
  assert.notEqual(entries[1].check, 'row');
  const marker = '[fact src=E2 row=2 field=line has="310,000원"]';
  const r = check(store, `- \`가짜 문서.txt:2\`의 310,000원 ${marker}\n- \`가짜 문서.txt:3\`의 310,000원 ${marker}\n- \`가짜 문서.txt:2\`의 310,000달러 ${marker}`);
  assert.deepEqual([...r.verified], [1]);
  assert.deepEqual(r.findings.map(({ line, rule, block }) => [line, rule, block]), [
    [2, 'fact-text-differs', true], [3, 'fact-unit', true],
  ]);
});

test('Windows file citations do not borrow a row from a different path or count two spellings (W30, W33, W34, W46, W70)', () => {
  const store = storeOf([['Get-Content -LiteralPath "C:\\Case\\sub\\[room] notes.txt" -Encoding UTF8', '안내\r\n선급금 120,000원\r\n']]);
  const report = [
    '- 선급금 120,000원 [source:C:\\Case\\sub\\[room] notes.txt:2]',
    '- 선급금 120,000원 [source:other/[room] notes.txt:2]',
    '- 지급 조항: 2건 [source:sub/[room] notes.txt:2] [source:sub\\[room] notes.txt:2]',
    '- `sub/[room] notes.txt:1`의 선급금 120,000원 [source:sub/[room] notes.txt:2]',
    '- 선급금 120,000원이 아니다 [source:sub/[room] notes.txt:2]',
  ];
  const r = check(store, report.join('\n'));
  assert.deepEqual([...r.verified], [1]);
  assert.deepEqual(r.findings.map(({ rule, block }) => [rule, block]), [
    ['citation-unread', false], ['citation-count', true], ['citation-mismatch', false], ['citation-mismatch', false],
  ]);
});

test('verified amount contradicts its direct negation, not a separate comment (W26)', () => {
  const store = storeOf([['Import-Csv ledger.csv', 'id amount\r\n-- ------\r\n1  120000\r\n']]);
  const marker = '[fact src=E1 key=id:1 field=amount value=120000]';
  const checkPair = check(store, `- 오류는 아니며 1번 금액은 120,000원이다 ${marker}\n- 1번 금액은 120,000원이 아니다 ${marker}`);
  assert.deepEqual([...checkPair.verified], [1]);
  assert.deepEqual(checkPair.findings.map(({ line, rule, block }) => [line, rule, block]), [[2, 'fact-text-differs', true]]);
});

test('Korean dotted chat rows retain local date and sender when read by Get-Content (W66)', () => {
  const store = storeOf([['Get-Content notes.txt -Encoding UTF8', '2026. 11. 3. 오후 12:07 - Kim: 선급금 310,000원\r\n']]);
  const at = '[fact src=E1 row=1 field=at value="2026-11-03 12:07"]';
  const r = check(store, `- Kim 2026-11-03 12:07 [fact src=E1 row=1 field=sender value=Kim] ${at}\n- Lee 2026-11-03 12:07 [fact src=E1 row=1 field=sender value=Lee] ${at}`);
  assert.deepEqual([...r.verified], [1]);
  assert.deepEqual(r.findings.map(({ line, rule, block }) => [line, rule, block]), [[2, 'fact-mismatch', true]]);
});

test('sqlite3.exe Markdown output preserves successive headers with no blank line (W72)', () => {
  const store = storeOf([[
    'sqlite3.exe -markdown case.db "SELECT id,amount FROM t; SELECT id,amount FROM u;"',
    '| id | amount |\r\n|----|--------|\r\n| 1  | 120000 |\r\n| id | amount |\r\n|----|--------|\r\n| 1  | 130000 |\r\n',
  ]]);
  const r = check(store, '- 금액 130000원 [fact src=E1.2 key=id:1 field=amount value=130000]\n- 금액 120000원 [fact src=E1.2 key=id:1 field=amount value=120000]');
  assert.deepEqual([...r.verified], [1]);
  assert.deepEqual(r.findings.map(({ line, rule, block }) => [line, rule, block]), [[2, 'fact-mismatch', true]]);
});

test('retained 4 MiB file output can prove its last line; an oversized result cannot', () => {
  const padding = `${'padding.'.repeat(32)}\n`;
  const lines = Math.floor((4 * 1024 * 1024) / padding.length);
  const result = padding.repeat(lines) + '이체액 310,000원\n';
  const store = storeOf([['Get-Content ledger.txt', result], ['Get-Content oversized.txt', result + 'a'.repeat(1024 * 1024)]]);
  const report = `- 금액 310,000원 [fact src=E1 row=${lines + 1} field=line has="310,000원"]\n- 금액 310,000원 [fact src=E2 row=${lines + 1} field=line has="310,000원"]`;
  const r = check(store, report);
  assert.deepEqual([...r.verified], [1]);
  assert.deepEqual(r.findings.map(({ line, rule, block }) => [line, rule, block]), [[2, 'evidence-failed', true]]);
});

test('recorded commands retain Windows file identities in Stop guards', () => {
  const files = fileHistory(cwd);
  observeShell(files, [
    ['Select-String', '-Path', 'chat.txt', '-Pattern', 'text', '-Encoding', 'UTF8'],
    ['Import-Csv', 'ledger.csv', '-Encoding', 'UTF8'],
    ['Get-Content', '-Encoding', 'UTF8', 'notes.txt'],
    ['findstr', '/n', 'text', 'audit.log'],
  ].map((argv) => ({ argv, redirs: [], depth: 0 })), 2, { exit_code: 0, content: '' });
  const names = ['audit.log', 'chat.txt', 'ledger.csv', 'notes.txt'];
  assert.deepEqual([...files.reads.keys()].sort(), [...names, ...names.map((name) => `c:/case/${name}`)].sort());
  const command = '& "C:\\Program Files\\SQLite\\sqlite3.exe" -header -csv case.db "SELECT id, amount FROM shipments;"';
  const findings = queryFindings({ lines: ['shipments 테이블 id=1의 amount는 999,000원입니다.'],
    commands: [{ command, stdout: 'id,amount\r\n1,310000\r\n', exit: 0 }], deadline: Infinity });
  assert.notEqual(findings.length, 0);
  const data = projectedTable({ parsed: [{ argv: ['C:\\tools\\jq.exe', '-r', '.[] | [.id, .epoch] | @csv', 'events.json'], redirs: [] }],
    stdout: '1,1700000000\r\n', exit: 0 }, Infinity);
  assert.deepEqual(data?.names, ['id', 'epoch']);
  assert.equal(data?.rows.length, 1);
  assert.deepEqual(checkExists('Run `Get-FileHash package.json` and `Select-String -Path package.json -Pattern name`', { workspace: process.cwd() }).filter((r) => !r.found), []);
  const digests = [];
  recordExtractions([{ command: hashLine, stdout: hashOut, exit: 0 }], (...record) => digests.push(record), Infinity);
  assert.deepEqual(digests, [[iso, 'digest:sha384', sha384.toLowerCase()]]);
});
