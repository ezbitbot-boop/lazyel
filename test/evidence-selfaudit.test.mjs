// Faults the 1224 self-audit found (true lines sent back, false ones passed): each case failed on 7353e43.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

const WS = '/case';
const read = (file, out) => ({ call: { name: 'view_file', args: { AbsolutePath: `${WS}/${file}` } }, out });
const run = (line, out = '', code = 0) => ({ call: { name: 'run_command', args: { CommandLine: line, Cwd: WS } }, out, code });

function conversation(...steps) {
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: '자료를 조사해 주세요' }];
  for (const [i, { call, out, code }] of steps.entries()) {
    rows.push({ step_index: 2 * i + 2, type: 'PLANNER_RESPONSE', tool_calls: [call] }, { step_index: 2 * i + 3, type: 'GENERIC', status: 'DONE', content: out, exit_code: code });
  }
  return evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace: WS });
}
// 'pass', 'note' (left to a person) or 'block'.
function verdict(store, line) {
  const { findings, verified } = evidenceFindings({ report: line, store });
  return findings.some((f) => f.block) ? 'block' : findings.length ? 'note' : verified.size ? 'pass' : 'none';
}
const judged = (store, expected) => assert.deepEqual(Object.fromEntries(Object.keys(expected).map((line) => [line, verdict(store, line)])), expected);

const TRANSFERS = 'id,amount\n1,96000\n2,120000\n', EDITED = 'id,amount\n1,96000\n2,999999\n';

test('a file changed in place is no original: only a value both reads hold passes', () => {
  for (const edit of ["sed -i '' 's/120000/999999/' t.csv", "sed -i 's/120000/999999/' t.csv", "sed -Ei.bak -e 's/120000/999999/' t.csv",
    "perl -pi -e 's/120000/999999/' t.csv", 'python3 fix.py t.csv # 999999', "(Get-Content t.csv) -replace '120000','999999' | Set-Content t.csv"]) {
    const store = conversation(read('t.csv', TRANSFERS), run(edit), read('t.csv', EDITED));
    judged(store, {
      '- 2번 이체는 999,999원이다 [fact src=E3 key=id:2 field=amount value=999999]': 'block',
      '- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]': 'block',
      '- 1번 이체는 96,000원이다 [fact src=E3 key=id:1 field=amount value=96000]': 'pass',
    });
    assert.notEqual(verdict(store, '- 2번 이체를 999,999원으로 고쳤다 [fact src=E3 key=id:2 field=amount value=999999]'), 'pass', edit);
  }
});

test('what was read before the edit stands where the line says so or the edit left it alone', () => {
  const edit = run("sed -i 's/120000/999999/' t.csv");
  judged(conversation(read('t.csv', TRANSFERS), edit, run('cat t.csv', EDITED)), {
    '- 수정 전 2번 이체는 120,000원이었다 [fact src=E1 key=id:2 field=amount value=120000]': 'pass',
    '- 수정 전 2번 이체는 999,999원이었다 [fact src=E1 key=id:2 field=amount value=999999]': 'block',
    '- 1번 이체는 96,000원이다 [fact src=E1 key=id:1 field=amount value=96000]': 'pass',
  });
  // No read shows what the edit did: not known, not wrong.
  judged(conversation(read('t.csv', TRANSFERS), edit), { '- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]': 'note' });
  judged(conversation(edit, read('t.csv', EDITED)), { '- 2번 이체는 999,999원이다 [fact src=E2 key=id:2 field=amount value=999999]': 'note' });
  // A command that only reads the file changes nothing.
  judged(conversation(read('t.csv', TRANSFERS), run("sed -n '1,2p' t.csv", 'id,amount\n1,96000\n'), run("sed 's/1/2/' t.csv", 'x')), { '- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]': 'pass' });
});

test('a CSV file whose rows or heading are irregular is not counted by its lines', () => {
  const value = '- 1번 금액은 96,000원이다 [fact src=E1 key=id:1 field=amount value=96000]';
  for (const [text, extra] of [
    ['id,amount,memo\n1,96000,a\n2,120000,b,extra\n3,5000,c\n', { [value]: 'pass', '- 2번 금액은 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]': 'note', '- 9번 금액은 1원이다 [fact src=E1 key=id:9 field=amount value=1]': 'note' }],
    [',id,amount\n0,1,96000\n1,2,120000\n2,3,5000\n', { [value]: 'pass' }],
    ['id,amount,\n1,96000,\n2,120000,\n3,5000,\n', { [value]: 'pass' }],
    ['id;amount\n1;96000\n2;120000\n3;5000\n', { [value]: 'pass' }],
    ['id,amount,amount\n1,96000,2\n2,1,2\n3,1,2\n', { [value]: 'note' }],
    ['member_id\nM-1\nM-2\nM-3\n', { '- 첫 회원은 M-1이다 [fact src=E1 row=2 field=member_id value=M-1]': 'pass', '- 2행은 M-1이다 [fact src=E1 row=2 field=line value=M-1]': 'pass' }],
  ]) {
    const store = conversation(read('p.csv', text));
    judged(store, { '- 자료는 3건이다 [fact op=count src=E1 value=3]': 'pass', '- 자료는 6건이다 [fact op=count src=E1 value=6]': 'block', ...extra });
    assert.notEqual(verdict(store, '- 자료는 4건이다 [fact op=count src=E1 value=4]'), 'pass', text);
    // Contrary to a row that does line up.
    if (extra[value] === 'pass') judged(store, { [value.replace('96,000', '97,000').replace('96000', '97000')]: 'block' });
  }
  // Whether the first line is a heading or a name cannot be told.
  judged(conversation(read('names.csv', '이름\n김하늘\n박도현\n')), { '- 2명이다 [fact op=count src=E1 value=2]': 'note', '- 3명이다 [fact op=count src=E1 value=3]': 'note' });
  // A quotation mark that never closes swallows the rest.
  judged(conversation(read('q.csv', 'id,memo\n1,a\n2,"b\n3,c\n')), { '- 1건이다 [fact op=count src=E1 value=1]': 'note' });
});

test('sqlite3 -header -csv prints no heading: SELECT * does not lose its first record', () => {
  const store = conversation(run('sqlite3 -header -csv x.db "SELECT * FROM t"', '1,a,1000\n2,b,2000\n3,c,3000\n'));
  judged(store, {
    '- 이체는 3건이다 [fact op=count src=E1 value=3]': 'pass',
    '- 이체는 2건이다 [fact op=count src=E1 value=2]': 'block',
    '- 합계는 6,000원이다 [fact op=sum src=E1 field=amount value=6000]': 'note',
    '- 3번은 3,000원이다 [fact src=E1 key=id:3 field=amount value=3000]': 'note',
    '- 3번은 3,000원이다 [fact src=E1 row=3 field=c3 value=3000]': 'pass',
  });
  // The same options where the heading is there after all, and where nothing tells.
  judged(conversation(run('sqlite3 -header -csv x.db "SELECT * FROM t"', 'id,amount\n1,1000\n2,2000\n')), { '- 이체는 2건이다 [fact op=count src=E1 value=2]': 'pass', '- 2번은 2,000원이다 [fact src=E1 key=id:2 field=amount value=2000]': 'pass' });
  judged(conversation(run('sqlite3 -header -csv x.db "SELECT * FROM names"', 'kim,seoul\nlee,busan\n')), { '- 1명이다 [fact op=count src=E1 value=1]': 'note', '- 2명이다 [fact op=count src=E1 value=2]': 'note' });
});

test('a JSON number longer than a double holds keeps its digits', () => {
  const rows = '{"id":1187654321098765432,"sender":"kim","text":"id 1187654321098765999, \\"x\\"","rate":0.1}\n{"id":1187654321098765433,"sender":"lee","text":"","rate":0.12345678901234567}\n';
  for (const store of [conversation(read('m.jsonl', rows)), conversation(run('sqlite3 -json m.db "SELECT * FROM m"', `[${rows.trim().replace('\n', ',\n')}]\n`))]) {
    judged(store, {
      '- kim의 ID는 1187654321098765432이다 [fact src=E1 key=sender:kim field=id value=1187654321098765432]': 'pass',
      '- kim의 ID는 1187654321098765300이다 [fact src=E1 key=sender:kim field=id value=1187654321098765300]': 'block',
      '- kim의 ID는 1187654321098765433이다 [fact src=E1 key=sender:kim field=id value=1187654321098765433]': 'block',
      '- 서로 다른 ID는 2개다 [fact op=distinct src=E1 field=id value=2]': 'pass',
      '- kim의 rate는 0.1이다 [fact src=E1 key=sender:kim field=rate value=0.1]': 'pass',
      '- lee의 rate는 0.12345678901234567이다 [fact src=E1 key=sender:lee field=rate value=0.12345678901234567]': 'pass',
    });
  }
});

test('천·만·억 after a verified figure multiplies it', () => {
  const store = conversation(read('t.csv', TRANSFERS)), won = conversation(read('t.csv', 'id,amount(만원)\n1,96\n2,120\n'));
  const amount = (text) => `- 2번 이체는 ${text}이다 [fact src=E1 key=id:2 field=amount value=120000]`;
  judged(store, {
    [amount('120,000원')]: 'pass', [amount('12만 원')]: 'pass', [amount('12만 원(120,000원)')]: 'pass',
    [amount('120,000만 원')]: 'note', [amount('120,000천 원')]: 'note', [amount('120,000억 원')]: 'note',
    '- 이체는 2건이다 [fact op=count src=E1 value=2]': 'pass',
    '- 이체는 2만 건이다 [fact op=count src=E1 value=2]': 'block',
    '- 이체는 2건, 한도는 2만 건이다 [fact op=count src=E1 value=2]': 'note',
  });
  judged(won, { '- 2번 이체는 120만 원이다 [fact src=E1 key=id:2 field=amount(만원) value=120]': 'pass' });
  const table = (cell) => `[fact-table src=E1 cols=id,amount]\n| 번호 | 금액 |\n|---|---|\n| 1 | 96,000원 |\n| 2 | ${cell} |`;
  assert.deepEqual([...evidenceFindings({ store, report: table('120,000원') }).verified], [4, 5]);
  assert.deepEqual([...evidenceFindings({ store, report: table('120,000만원') }).verified], [4]);
});
