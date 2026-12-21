// How evidence is read back from the record: results that run on in one output, a file named
// the way Windows names it, and a byte order mark at the head of a file.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

// The verdict on each line of a report, in a conversation that made one call.
function verdicts(call, content, lines, workspace = '/case') {
  const rows = [
    { step_index: 1, type: 'USER_INPUT', content: '자료를 조사해 주세요' },
    { step_index: 2, type: 'PLANNER_RESPONSE', tool_calls: [call] },
    { step_index: 3, type: 'GENERIC', status: 'DONE', exit_code: 0, content },
  ];
  const store = evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace });
  const { findings, verified } = evidenceFindings({ report: lines.join('\n'), store });
  return lines.map((_, i) => (verified.has(i + 1) ? 'verified' : findings.filter((f) => f.line === i + 1).map((f) => `${f.block ? 'block' : 'note'}:${f.rule}`).join(',')));
}
const run = (line) => ({ name: 'run_command', args: { CommandLine: line, Cwd: '/case' } });
const read = (path) => ({ name: 'view_file', args: { AbsolutePath: path } });

test('CSV results of two statements, printed one after the other, are two tables', () => {
  // As sqlite3 -csv -header prints them: no gap, the second header in the row after the first result.
  const out = 'id,item\n1,candy\n2,peach\n3,tea\nid,price\n1,5\n2,6\n3,4\n';
  const lines = [
    '- 품목 candy [fact src=E1.1 row=1 field=item value=candy]',
    '- 가격 5 [fact src=E1.2 row=1 field=price value=5]',
    '- 품목은 3행 [fact op=count src=E1.1 value=3]',
    '- 가격 합계 15 [fact op=sum src=E1.2 field=price value=15]',
    '- 가격 6 [fact src=E1 key=id:2 field=price value=6]',
    '- 가격 7 [fact src=E1.2 row=2 field=price value=7]',
  ];
  assert.deepEqual(verdicts(run('sqlite3 -csv -header sheet.db "select id,item from orders; select id,price from orders;"'), out, lines),
    ['verified', 'verified', 'verified', 'verified', 'verified', 'block:fact-mismatch']);
  // Results of different widths part where the width changes, header or not.
  assert.deepEqual(verdicts(run('sqlite3 -csv sheet.db "select id,item,price from orders; select count(*) from orders;"'), '1,candy,5\n2,peach,6\n3,tea,4\n3\n',
    ['- 품목은 3행 [fact op=count src=E1.1 value=3]', '- 주문은 3건 [fact src=E1.2 row=1 field=c1 value=3]']), ['verified', 'verified']);
  // A data row that happens to hold a column's name is not a header.
  assert.deepEqual(verdicts(run('sqlite3 -csv -header sheet.db "select id,item from orders;"'), 'id,item\n1,item\n2,peach\n',
    ['- 품목은 2행 [fact op=count src=E1 value=2]']), ['verified']);
});

test('a file read under a drive letter is named in any letter case, with or without `./`', () => {
  const marker = (src) => `- 값 33 [fact src=${src} key=id:1 field=amount value=33]`;
  const names = ['Data/Test.CSV', 'D:\\Case\\Data\\Test.CSV', 'data/test.csv', 'd:/Case/Data/Test.CSV', 'D:/Case/Data/Test.CSV', './Data/Test.CSV', 'test.csv', '.\\Data\\Test.CSV'];
  assert.deepEqual(verdicts(read('D:\\Case\\Data\\Test.CSV'), 'id,amount\r\n1,33\r\n', names.map(marker), 'D:/Case'), names.map(() => 'verified'));
  // Another file's name is still another file.
  assert.deepEqual(verdicts(read('D:\\Case\\Data\\Test.CSV'), 'id,amount\r\n1,33\r\n', [marker('Data/Best.CSV')], 'D:/Case'), ['block:evidence-unknown']);
  // Where letter case tells files apart, a name in another case is another file.
  assert.deepEqual(verdicts(read('/case/Data/Test.CSV'), 'id,amount\n1,33\n', ['Data/Test.CSV', './Data/Test.CSV', 'data/test.csv'].map(marker)), ['verified', 'verified', 'block:evidence-unknown']);
});

test('two files read under a drive letter that differ only by case are not taken for one', () => {
  const rows = [
    { step_index: 1, type: 'USER_INPUT', content: '자료를 조사해 주세요' },
    { step_index: 2, type: 'PLANNER_RESPONSE', tool_calls: [read('D:\\Case\\Data\\Test.CSV')] },
    { step_index: 3, type: 'GENERIC', status: 'DONE', content: 'id,amount\n1,33\n' },
    { step_index: 4, type: 'PLANNER_RESPONSE', tool_calls: [read('D:\\Case\\Data\\test.csv')] },
    { step_index: 5, type: 'GENERIC', status: 'DONE', content: 'id,amount\n1,44\n' },
  ];
  const store = evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace: 'D:/Case' });
  const rules = (src) => evidenceFindings({ report: `- 값 33 [fact src=${src} key=id:1 field=amount value=33]`, store }).findings.map((f) => f.rule);
  assert.deepEqual(rules('Data/Test.CSV'), []);
  assert.deepEqual(rules('Data/TEST.csv'), ['evidence-unknown']);
});

test('a byte order mark at the head of a CSV is not part of its first column', () => {
  const marker = '- 값 33 [fact src=E1 key=id:1 field=amount value=33]';
  for (const bom of ['', '\uFEFF']) {
    assert.deepEqual(verdicts(read('/case/m.csv'), `${bom}"id","amount"\r\n1,33\r\n`, [marker]), ['verified']);
    assert.deepEqual(verdicts(read('/case/m.csv'), `Showing lines 1-2 of 2\n${bom}"id","amount"\r\n1,33\r\n`, [marker]), ['verified']);
  }
});

test('a key that fits several rows is that value where all of them hold it, undecided where some do', () => {
  const amount = (id, value) => `- 금액 ${value}원 [fact src=E1 key=id:${id} field=amount value=${value}]`;
  assert.deepEqual(verdicts(read('/case/m.csv'), 'id,amount\n3,300\n3,300\n4,400\n4,500\n', [amount(3, 300), amount(4, 400), amount(4, 500), amount(4, 600), amount(3, 301)]),
    ['verified', 'note:fact-ambiguous-row', 'note:fact-ambiguous-row', 'block:fact-mismatch', 'block:fact-mismatch']);
});
