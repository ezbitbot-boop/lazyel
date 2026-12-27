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

// --- PR #76 review round 2 (shared/lz76-review-1228.md, shared/lz76-review-saessak) ---

test('round 2: common words are no Korean number, and a number in words beside a count only asks a person', () => {
  const s = transfers(), count = '[fact op=count src=E1 value=5]';
  for (const line of ['조사 건수는 5건이다', '구조 개선 대상 이체는 5건이다', '사조 명의 이체를 포함해 5건이다', '이천 명의 계좌가 아니며 이체는 5건이다',
    '만일 원본이 맞다면 이체는 5건이다', '경찰 조사 건과 별개로 이체는 5건이다', '일백 번 확인해도 이체는 5건이다']) verifies(s, `- ${line} ${count}`);
  for (const line of ['천만 원 이상 이체는 없고 전체 5건이다', '구만 원 단위로 끊지 않은 이체 5건']) notBlocked(s, `- ${line} ${count}`);
  blocks(s, `- 2번 이체는 120,000원, 수수료 십만 원 ${M2}`);
});

test('round 2: a scale or a range after a figure is never its leading digit alone', () => {
  const s = transfers();
  for (const fee of ['3백 원', '5십 원', '3조 원', '3만여 원', '3~4만 원', '3,4만 원', '3k원', '3K원']) blocks(s, `- 2번 이체는 120,000원, 수수료 ${fee} ${M2}`);
  for (const fee of ['3-4만 원', '3 K', '3万円', '3萬 원', '3M']) assert.notEqual(verdict(s, `- 2번 이체는 120,000원, 수수료 ${fee} ${M2}`), 'verified', fee);
});

test('round 2: words after a figure in 원 are no unit unless they name one; hours that bound are no time told', () => {
  const s = conversation([read('t.csv', TRANSFERS.replace('amount', '금액(원)'))]), marker = '[fact src=E1 key=id:2 field=금액(원) value=120000]';
  for (const amount of ['120,000 VAT 별도', '120,000임', '120,000 OK', '120,000 WON', '120,000 ATM 출금', '120,000 DB 값과 같다']) verifies(s, `- 2번 이체는 ${amount} ${marker}`);
  for (const amount of ['120,000 btc', '120,000포인트']) assert.equal(verdict(s, `- 2번 이체는 ${amount} ${marker}`), 'block:fact-unit', amount);
  const t = transfers();
  for (const line of ['2번 이체는 오후 3시 전에 끝났다, 금액은 120,000원', '2번 이체는 업무 시간(9시~18시) 안에 이루어졌고 120,000원이다',
    '2번 이체는 120,000원이며 은행 마감(16시) 전이다', '2번 이체는 120,000원으로 24시 편의점 ATM에서 보냈다', '2번 이체 120,000원은 5번(300,000원)의 2/5다']) notBlocked(t, `- ${line} ${M2}`);
  blocks(t, `- 2번 이체는 26-11-09에 120,000원 ${M2}`);
  const chat = ['--------------- 2026년 11월 3일 화요일 ---------------', '2026년 11월 3일 오후 12:05, 박도현 : 회의는 내일 오후 3시 반에 합니다',
    '2026년 11월 3일 오후 12:07, 오태민 : 저는 5시에 도착해요', '2026년 11월 3일 오후 12:10, 박도현 : 다섯 시에 끝나요'].join('\n');
  const talk = conversation([read('talk.txt', chat)]), q = (r, h) => `[fact src=E1 row=${r} field=text has="${h}"]`;
  for (const [line, marker] of [['박도현은 회의가 15시 30분이라고 했다', q(2, '회의는 내일 오후 3시 반에 합니다')], ['오태민은 17시에 도착한다고 했다', q(3, '저는 5시에 도착해요')],
    ['박도현은 오후 5시에 끝난다고 했다', q(4, '다섯 시에 끝나요')]]) notBlocked(talk, `- ${line} ${marker}`);
  blocks(talk, `- 박도현은 회의가 19시라고 했다 ${q(2, '회의는 내일 오후 3시 반에 합니다')}`);
});

test('round 2: file:line is held where the file is numbered by its lines, and a span or several places hold it', () => {
  const s = transfers();
  for (const at of ['transfers.csv:2-6', 'transfers.csv:1, transfers.csv:3', 'transfers.csv:3:1', 'transfers.csv#L3']) notBlocked(s, `- 2번 이체는 120,000원 (${at}) ${M2}`);
  for (const at of ['TRANSFERS.csv:6', 'transfers.csv#L6', 'transfers.csv:4-6']) blocks(s, `- 2번 이체는 120,000원 (${at}) ${M2}`);
  const json = conversation([read('t.json', JSON.stringify([{ id: 1, amount: 96000 }, { id: 2, amount: 120000 }], null, 2))]);
  notBlocked(json, '- 2번 금액은 120,000원 (t.json:7) [fact src=E1 key=id:2 field=amount value=120000]');
  const lines = conversation([read('t.jsonl', '{"id":1,"amount":96000}\n{"id":2,"amount":120000}\n')]);
  blocks(lines, '- 2번 금액은 120,000원 (t.jsonl:1) [fact src=E1 key=id:2 field=amount value=120000]');
  verifies(lines, '- 2번 금액은 120,000원 (t.jsonl:2) [fact src=E1 key=id:2 field=amount value=120000]');
  const quoted = conversation([read('t.csv', 'id,amount,memo\n1,96000,"두 줄\n메모"\n2,120000,x\n')]);
  for (const n of [3, 4]) notBlocked(quoted, `- 2번 금액은 120,000원 (t.csv:${n}) [fact src=E1 key=id:2 field=amount value=120000]`);
});

test('round 2: another row named after the chosen one does not carry its figure, nor a figure nothing works out', () => {
  const s = transfers();
  for (const line of ['2번이 아니라 1번이 120,000원이다', '2번 이체는 120,000원으로 5번(300,000원)의 4%다']) blocks(s, `- ${line} ${M2}`);
  for (const line of ['2번 이체는 120,000원으로 1번(96,000원)보다 24,000원 많다', '2번 이체는 120,000원으로 5번(300,000원)의 40%다']) notBlocked(s, `- ${line} ${M2}`);
  for (const line of ['1번째는 120,000원, 2번째는 96,000원', '1행은 120,000원, 2행은 96,000원']) blocks(s, `- ${line} ${M1} ${M2}`);
});

test('round 2: a figure in backticks is read where it is money or long, not a name or a short code', () => {
  const s = transfers();
  for (const fee of ['`fee=7000`', '`7,000원/건`', '`7_000`', '`7,000 (fee)`']) blocks(s, `- 2번 이체는 120,000원, 수수료 ${fee} ${M2}`);
  for (const name of ['`Node 22`', '`LIMIT 100`', '`HTTP 500`', '`ISO 8601`', '`시트 7`']) verifies(s, `- ${name} 기준으로 본 이체는 5건이다 [fact op=count src=E1 value=5]`);
});

test('round 2: a typed file copied into a folder named first or by a pattern, and the guess of new names stays fast', () => {
  const FAKE = 'id,amount\n1,96000\n2,210000\n', line = '- 2번 이체는 210,000원이다 [fact src=E2 key=id:2 field=amount value=210000]';
  for (const command of ['cp -t data fake.csv', 'cp --target-directory=data fake.csv', 'mv -t data fake.csv', 'cp *.csv data/']) {
    assert.equal(verdict(conversation([write('fake.csv', FAKE), run(command), read('data/fake.csv', FAKE)]), line), 'block:evidence-self-input', command);
  }
  // `git add` writes no file under the names it is given.
  verifies(conversation([write('todo.md', '- a\n'), run('git add todo.md real.csv'), read('real.csv', FAKE)]), line);
  // Past the names looked at one by one, what the command wrote is not known: a file first seen after it is not original.
  const many = Array.from({ length: 14000 }, (_, i) => `o${i}.csv`).join(' ');
  const started = Date.now();
  const store = conversation([write('params.json', '{"rate":0.1}'), run(`python3 -c "pass" params.json ${many}`), read('o5.csv', FAKE)]);
  assert.ok(Date.now() - started < 3000, `${Date.now() - started} ms`);
  assert.notEqual(store.items.at(-1).grade, 'primary');
});

// --- PR #76 review round 3 (새싹 2차) ---

test('round 3: git options before its command do not hide a move of a typed file', () => {
  const FAKE = 'id,amount\n1,96000\n2,210000\n', line = '- 2번 이체는 210,000원이다 [fact src=E2 key=id:2 field=amount value=210000]';
  for (const [command, typed, target] of [['git -C . mv fake.csv real.csv', 'fake.csv', 'real.csv'], ['git --no-pager mv fake.csv real.csv', 'fake.csv', 'real.csv'],
    ['git -c core.quotepath=off mv fake.csv real.csv', 'fake.csv', 'real.csv'], ['git -C sub mv fake.csv real.csv', 'sub/fake.csv', 'sub/real.csv'],
    ['git --git-dir=.git --work-tree=. mv -f fake.csv real.csv', 'fake.csv', 'real.csv']]) {
    assert.equal(verdict(conversation([write(typed, FAKE), run(command), read(target, FAKE)]), line), 'block:evidence-self-input', command);
  }
  for (const command of ['git add fake.csv real.csv', 'git -C . status fake.csv real.csv']) verifies(conversation([write('fake.csv', FAKE), run(command), read('real.csv', FAKE)]), line);
});

test('round 3: four places in a short code span are a setting or a name, not money', () => {
  const s = transfers(), count = '[fact op=count src=E1 value=5]';
  for (const code of ['`port 8080`', '`Windows 2019`', '`offset 4096`', '`inode 131077`', '`build 19045`', '`limit 1000`', '`user 1001`']) verifies(s, `- ${code} 기준으로 본 이체는 5건이다 ${count}`);
  for (const fee of ['`fee 7000`', '`금액 7000`', '`fee=7000`', '`7_000`']) blocks(s, `- 2번 이체는 120,000원, 수수료 ${fee} ${M2}`);
});

test('round 3: 조 is an amount only before 원, and `10만 원대` or `1~2만 원 단위` is no fabricated amount', () => {
  const shifts = conversation([read('shift.csv', 'no,조,성명,시간\n1,1조,한지수,8\n2,2조,마태오,12\n3,3조,성유진,10\n4,2조,마태오,9\n')]);
  const hours = '[fact src=E1 key=no:2 field=시간 value=12]';
  for (const line of ['4조 3교대 체제이며 2조 마태오 12시간', '2조 마태오의 근무시간은 12시간']) verifies(shifts, `- ${line} ${hours}`);
  verifies(shifts, '- 취업규칙 12조의 적용 대상 기록은 4건 [fact op=count src=E1 value=4]');
  const s = transfers();
  blocks(s, `- 2번 이체는 120,000원, 수수료 3조 원 ${M2}`);
  verifies(s, `- 2번 이체는 120,000원으로 10만 원대 ${M2}`);
  blocks(s, `- 2번 이체는 120,000원으로 20만 원대 ${M2}`);
  notBlocked(s, `- 2번 이체는 120,000원, 1~2만 원 단위 분할 정황 없음 ${M2}`);
});
