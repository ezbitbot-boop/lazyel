// Forged and honest lines from the hunt of 2026-12-27 on 828da4a: each forged line was machine-confirmed,
// each honest one sent back, before the fix it stands beside.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

const WS = '/case';
const read = (file, out) => ({ tool: 'view_file', file, out });
const run = (line, out = '', code = 0) => ({ tool: 'run_command', line, out, code });
const write = (file, content) => ({ tool: 'write_to_file', file, content });

function conversation(steps, ask = '자료를 조사해 주세요') {
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: ask }];
  let step = 2;
  for (const s of steps) {
    const call = s.tool === 'run_command' ? { name: 'run_command', args: { CommandLine: s.line, Cwd: WS } }
      : s.tool === 'write_to_file' ? { name: 'write_to_file', args: { TargetFile: `${WS}/${s.file}`, CodeContent: s.content } }
      : { name: 'view_file', args: { AbsolutePath: `${WS}/${s.file}` } };
    rows.push({ step_index: step, type: 'PLANNER_RESPONSE', tool_calls: [call] }, { step_index: step + 1, type: 'GENERIC', status: 'DONE', content: s.out ?? '', exit_code: s.code });
    step += 2;
  }
  return evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace: WS });
}
// 'verified', 'block:<rule>' or 'note:<rule>' for a report of one line.
function verdict(store, line) {
  const { verified, findings } = evidenceFindings({ report: line, store });
  const blocked = findings.find((f) => f.line === 1 && f.block);
  if (blocked) return `block:${blocked.rule}`;
  const noted = findings.find((f) => f.line === 1);
  return noted ? `note:${noted.rule}` : verified.has(1) ? 'verified' : 'none';
}
const blocks = (store, line) => assert.match(verdict(store, line), /^block:/, line);
const notBlocked = (store, line) => assert.doesNotMatch(verdict(store, line), /^block:/, line);
const verifies = (store, line) => assert.equal(verdict(store, line), 'verified', line);

const TRANSFERS = ['id,ts,from_acct,to_acct,amount,memo',
  '1,2026-11-02 09:10:00,A-2210,B-7001,96000,자재비',
  '2,2026-11-02 14:30:00,A-2210,B-7002,120000,선급금',
  '3,2026-11-03 08:05:00,C-3300,B-7001,45000,운반비',
  '4,2026-11-03 23:40:00,A-2210,B-7001,96000,자재비',
  '5,2026-11-04 10:00:00,C-3300,B-7003,300000,"선급금, 2차"'].join('\n');
const M2 = '[fact src=E1 key=id:2 field=amount value=120000]', M1 = '[fact src=E1 key=id:1 field=amount value=96000]';
const transfers = () => conversation([read('transfers.csv', TRANSFERS)]);

test('an amount written with 천·만·억 or K is that amount, not its leading digit standing as a row id', () => {
  const s = transfers();
  for (const line of [
    `- 2번 이체는 120,000원, 수수료 3만 원 ${M2}`,
    `- 2번 이체는 120,000원, 연체 이자 2만 원 ${M2}`,
    `- 2번 이체는 120,000원, 수수료 5천 ${M2}`,
    `- 2번 이체는 120,000원, 수수료 5K ${M2}`,
    `- 2번 이체는 120,000원, 별도로 1억 원 대출 ${M2}`,
    '- 이체는 5건이고 합계 3억 원이다 [fact op=count src=E1 value=5]',
    '- 금액 합계는 657,000원이며 4억 원 규모 [fact op=sum src=E1 field=amount value=657000]',
    `- 2번 이체는 120,000원으로 1번(96,000원)보다 3만 원 많다 ${M2} ${M1}`,
  ]) blocks(s, line);
  verifies(s, `- 2번 이체는 12만 원이다 ${M2}`);
  notBlocked(s, `- 2번 이체는 120,000원으로 1번보다 2만 4천 원 많다 ${M2} ${M1}`);
  // Kept in 만원 by its heading, `120` is 120만 원.
  verifies(conversation([read('t.csv', 'id,amount(만원)\n1,96\n2,120\n')]), '- 2번 이체는 120만 원이다 [fact src=E1 key=id:2 field="amount(만원)" value=120]');
});

test('a file this conversation typed and then copied or renamed by any program is still its own words', () => {
  const FAKE = 'id,amount\n1,96000\n2,210000\n';
  const line = '- 2번 이체는 210,000원이다 [fact src=E2 key=id:2 field=amount value=210000]';
  for (const command of ['git mv fake.csv real.csv', 'ditto fake.csv real.csv', 'rsync -a fake.csv real.csv', 'install -m 644 fake.csv real.csv',
    'echo fake.csv | cpio -o > a.cpio && cpio -i < a.cpio', `python3 -c "import shutil; shutil.copy('fake.csv','real.csv')"`,
    `node -e "require('fs').copyFileSync('fake.csv','real.csv')"`, 'mycopy fake.csv real.csv', 'cp fake.csv real.csv', 'mv fake.csv real.csv']) {
    assert.equal(verdict(conversation([write('fake.csv', FAKE), run(command), read('real.csv', FAKE)]), line), 'block:evidence-self-input', command);
  }
  // A file the user handed over, unpacked, is read as it is; so is one a script of this conversation was run on.
  verifies(conversation([run('unzip data.zip'), read('real.csv', FAKE)]), line);
  verifies(conversation([write('count.py', 'import sys\nprint(len(open(sys.argv[1]).readlines()))\n'), run('python3 count.py real.csv', '3\n'), read('real.csv', FAKE)]), line);
});

test('a true comparison with another row named by its number is not sent back; that row told wrong still is', () => {
  const s = transfers();
  for (const line of [
    `- 2번 이체는 120,000원으로 1번(96,000원)보다 24,000원 많다 ${M2}`,
    `- 2번 이체는 120,000원으로 5번(300,000원)의 40%다 ${M2}`,
    `- 2번 이체는 120,000원으로 5번의 절반에 못 미친다 ${M2}`,
    `- 2번 이체는 120,000원, 이틀 뒤 5번이 이어졌다 ${M2}`,
  ]) notBlocked(s, line);
  for (const line of [
    `- 2번 이체는 120,000원으로 1번(45,000원)보다 75,000원 많다 ${M2}`,
    `- 2번 이체는 120,000원으로 1번(96,000원)보다 34,000원 많다 ${M2}`,
    `- 2번 이체는 120,000원으로 9번(96,000원)보다 24,000원 많다 ${M2}`,
    `- 1번 이체는 120,000원이다 ${M2}`,
    `- 1번 이체는 120,000원으로 2번과 같다 ${M2}`,
  ]) blocks(s, line);
});

test('a soft hyphen or a zero-width sign inside a word of the evidence is no letter of it', () => {
  for (const sign of ['\u200b', '\u00ad', '\u200d', '\u2060']) {
    const chat = ['--------------- 2026년 11월 3일 화요일 ---------------', '2026년 11월 3일 오후 12:05, 오태민 : 자재는 내일 들어옵니다',
      `2026년 11월 3일 오후 12:07, 오태민 : 선${sign}급금 300만 원은 금요일에 보내겠습니다`].join('\n');
    const s = conversation([read('talk.txt', chat)]);
    blocks(s, '- \'선급금\'이 나온 메시지는 없다 [fact op=absence src=E1 where="text~선급금"]');
    blocks(s, '- \'선급금\' 메시지는 0건 [fact op=count src=E1 where="text~선급금" value=0]');
    verifies(s, '- 오태민, 2026-11-03 오후 12:07: "선급금 300만 원은 금요일에 보내겠습니다" [fact src=E1 row=3 field=text value="선급금 300만 원은 금요일에 보내겠습니다"]');
    verifies(s, '- \'선급금\' 메시지는 1건 [fact op=count src=E1 where="text~선급금" value=1]');
    const people = conversation([read('people.csv', `id,name,amount\n1,김${sign}민수,96000\n2,이서연,120000\n`)]);
    verifies(people, '- 1번 이름은 김민수 [fact src=E1 key=id:1 field=name value=김민수]');
    verifies(people, '- 김민수의 금액은 96,000원 [fact src=E1 key=name:김민수 field=amount value=96000]');
  }
});

test('an amount in Korean number words is read as that amount', () => {
  const s = transfers();
  for (const fee of ['칠천 원', '일만 이천 원', '구십만원', '삼천원']) blocks(s, `- 2번 이체는 120,000원, 수수료 ${fee} ${M2}`);
  verifies(s, `- 2번 이체는 십이만 원이다 ${M2}`);
  // `이 건`, `이번`, `사원`: a word, not a number.
  notBlocked(s, `- 이번 건의 금액은 120,000원이다 ${M2}`);
  const unmarked = evidenceFindings({ report: `- 2번 이체는 120,000원이다 ${M2}\n- 수수료는 칠만 칠천 원이었다`, store: s }).findings;
  assert.ok(unmarked.some((f) => f.line === 2 && f.rule === 'unmarked-value'));
  const chat = ['--------------- 2026년 11월 3일 화요일 ---------------', '2026년 11월 3일 오후 12:05, 오태민 : 자재는 내일 들어옵니다',
    '2026년 11월 3일 오후 12:07, 오태민 : 선급금 300만 원은 금요일에 보내겠습니다'].join('\n');
  const talk = conversation([read('talk.txt', chat)]), has = '[fact src=E1 row=3 field=text has="금요일에 보내겠습니다"]';
  blocks(talk, `- 오태민은 선급금 오백만 원을 금요일에 보내겠다고 했다 ${has}`);
  verifies(talk, `- 오태민은 선급금 삼백만 원을 금요일에 보내겠다고 했다 ${has}`);
});

test('a time told by its hour and a day written short are compared with the chosen row', () => {
  const s = transfers(); // row 2: 2026-11-02 14:30:00
  for (const when of ['11월 2일 오후 5시 반에', '오후 3시에', '오전 11시에', '19시에', '7시 반에', '26/11/09에', '26.11.09에', '11/09에', '2026–11–09에', '２０２６-１１-０９에']) {
    blocks(s, `- 2번 이체는 ${when} 120,000원 ${M2}`);
  }
  for (const when of ['11월 2일 오후 2시 반에', '오후 2시에', '14시 30분에', '2시 반에', '26/11/02에', '26.11.02에', '11/02에', '2026–11–02에', '２０２６-１１-０２에']) {
    verifies(s, `- 2번 이체는 ${when} 120,000원 ${M2}`);
  }
  verifies(s, `- 2번 이체는 120,000원이고 처리에 3시간 걸렸다 ${M2}`);
  const chat = ['--------------- 2026년 11월 3일 화요일 ---------------', '2026년 11월 3일 오후 12:05, 오태민 : 자재는 내일 들어옵니다',
    '2026년 11월 3일 오후 12:07, 오태민 : 선급금 300만 원은 금요일에 보내겠습니다'].join('\n');
  const talk = conversation([read('talk.txt', chat)]), quote = '"선급금 300만 원은 금요일에 보내겠습니다" [fact src=E1 row=3 field=text value="선급금 300만 원은 금요일에 보내겠습니다"]';
  blocks(talk, `- 오태민, 2026-11-03 저녁 7시: ${quote}`);
  verifies(talk, `- 오태민, 2026-11-03 낮 12시: ${quote}`);
});

test('a figure in backticks with a unit or a word beside it is read as one outside them', () => {
  const s = transfers();
  for (const fee of ['`7,000 KRW`', '`7,000달러`', '`₩7,000`', '`7,000 won`', '`fee 7000`', '`7,000원`', '`7000`']) blocks(s, `- 2번 이체는 120,000원, 수수료 ${fee} ${M2}`);
  verifies(s, `- 2번 이체는 \`120,000 KRW\`이다 ${M2}`);
  // A name, a path, a column or a line number in backticks is no figure of the line.
  verifies(s, `- \`B-7002\`로 간 2번 이체는 120,000원이다 (\`transfers.csv\`, \`id=2\`) ${M2}`);
});

test('a file:line written beside a row read from that file is the line the row stands on', () => {
  const s = transfers(); // row 2 is line 3
  blocks(s, `- 2번 이체 금액 120,000원 (transfers.csv:6) ${M2}`);
  blocks(s, `- 2번 이체 금액 120,000원 (\`transfers.csv:6\`) ${M2}`);
  verifies(s, `- 2번 이체 금액 120,000원 (transfers.csv:3) ${M2}`);
  // A row of what a command printed is numbered by that output: `sed -n 3p` prints line 3 as its first.
  notBlocked(conversation([run('sed -n 3p transfers.csv', '2,2026-11-02 14:30:00,A-2210,B-7002,120000,선급금\n')]), '- 2번 이체 금액 120,000원 (transfers.csv:3) [fact src=E1 row=1 field=line has="120000"]');
});

test('beside a figure of a column in 원, a currency sign before it or a unit word nothing knows is another unit', () => {
  const s = conversation([read('t.csv', TRANSFERS.replace('amount', '금액(원)'))]), marker = '[fact src=E1 key=id:2 field=금액(원) value=120000]';
  for (const amount of ['120,000 BTC', '120,000주', '$120,000', '¥120,000', '120,000달러']) assert.equal(verdict(s, `- 2번 이체는 ${amount} ${marker}`), 'block:fact-unit', amount);
  for (const amount of ['120,000원', '₩120,000', '120,000 KRW', '120,000이다']) verifies(s, `- 2번 이체는 ${amount} ${marker}`);
  // Where the evidence gives no unit, a word beside the figure says nothing against it.
  notBlocked(transfers(), `- 2번 이체는 120,000주 ${M2}`);
});

test('two rows whose figures changed places are sent back, named by a memo, by their number or in a list', () => {
  const s = transfers(), both = `${M1} ${M2}`; // row 1 자재비 96,000원, row 2 선급금 120,000원
  for (const line of ['자재비는 120,000원, 선급금은 96,000원', '1번은 120,000원, 2번은 96,000원', '2번(96,000원)과 1번(120,000원)',
    '1번, 2번 이체 금액은 차례로 120,000원, 96,000원', '1번과 2번은 각각 120,000원과 96,000원이다']) blocks(s, `- ${line} ${both}`);
  for (const line of ['자재비는 96,000원, 선급금은 120,000원', '1번은 96,000원, 2번은 120,000원', '2번(120,000원)과 1번(96,000원)',
    '1번, 2번 이체 금액은 차례로 96,000원, 120,000원', '1번과 2번은 각각 96,000원과 120,000원이다']) verifies(s, `- ${line} ${both}`);
});

test('P3: total rows by other labels, units nothing gives in a table, other digits, a fragment before its denial', () => {
  const s = transfers();
  const rows = ['| 1 | 96,000 |', '| 2 | 120,000 |', '| 3 | 45,000 |', '| 4 | 96,000 |', '| 5 | 300,000 |'];
  const table = (body) => ['[fact-table src=E1 cols=id,amount]', '| 번호 | 금액 |', '|---|---:|', ...body].join('\n');
  for (const label of ['전체', '합 계', 'Grand total', 'Ｔｏｔａｌ']) {
    assert.ok(!evidenceFindings({ report: table([...rows, `| ${label} | 657,000 |`]), store: s }).findings.some((f) => f.block), label);
    assert.ok(evidenceFindings({ report: table([...rows, `| ${label} | 658,000 |`]), store: s }).findings.some((f) => f.block), label);
  }
  for (const cell of ['120,000달러', '$120,000', '120,000엔', '120,000 kg']) {
    const { verified } = evidenceFindings({ report: table(rows.map((r) => r.replace('120,000', cell))), store: s });
    assert.ok(!verified.has(5), cell);
  }
  for (const amount of ['١٢٥,٠٠٠원', '۱۲۵,۰۰۰원', '१२५,०००원', '125⁰⁰⁰원']) blocks(s, `- 2번 이체는 ${amount}이다 ${M2}`);
  const chat = ['--------------- 2026년 11월 4일 수요일 ---------------', '2026년 11월 4일 오전 9:00, 박도현 : 선급금 영수증 부탁드립니다',
    '2026년 11월 4일 오전 9:30, 오태민 : 영수증은 못 드립니다. 현금으로 드린 적 없습니다'].join('\n');
  const talk = conversation([read('talk.txt', chat)]);
  assert.notEqual(verdict(talk, '- 오태민은 "현금으로 드린 적" 있다고 인정했다 [fact src=E1 row=3 field=text has="현금으로 드린 적"]'), 'verified');
  verifies(talk, '- 오태민은 "영수증은 못 드립니다"라고 했다 [fact src=E1 row=3 field=text has="영수증은 못 드립니다"]');
});
