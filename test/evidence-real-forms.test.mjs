// Forms taken from reports real models wrote (docs/evidence-markers.md §1-4): each honest line
// passes, and the same line with another value in it is sent back.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

const WS = '/ws';
const run = (CommandLine, content, exit_code = 0) => ({ name: 'run_command', args: { CommandLine, Cwd: WS }, content, exit_code });
const read = (path, content) => ({ name: 'read_file', args: { Path: path.startsWith('/') ? path : `${WS}/${path}` }, content });
function conversation(steps, ask = '기준은 8.0도 초과다. 마감은 2034-03-08 00:00:00 미만이다.') {
  const rows = [{ step_index: 0, type: 'USER_INPUT', content: ask }];
  for (const [i, { name, args, content, exit_code }] of steps.entries()) {
    rows.push({ step_index: 2 * i + 1, type: 'PLANNER_RESPONSE', tool_calls: [{ name, args }] }, { step_index: 2 * i + 2, type: 'GENERIC', status: 'DONE', content, exit_code });
  }
  return evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace: WS });
}
const last = (store, report) => evidenceFindings({ store, report }).findings.filter((f) => f.line === report.split('\n').length).map((f) => `${f.block ? 'block' : 'note'}:${f.rule}`);
const passes = (store, ...lines) => { for (const line of lines) assert.deepEqual(last(store, line), [], line); };
const blocks = (store, ...lines) => { for (const line of lines) assert.match(last(store, line).join(), /^block:/, line); };

const FOUND = ['chat/Room.txt:54:[가온] [오후 12:10] [K-2] 회신 CY-18 / 입금 465,000원으로 확인합니다.',
  'chat/Room.txt:112:[나래] [오전 12:00] [K-2] 회신 CY-09 / 입금 193만 원으로 확인합니다.',
  'chat/Post.jsonl:112:{"uid": "HX-42", "sent": "2034-02-20T15:06:00Z", "sender": "다온", "message": "[K-2] 회신 CY-08 / 입금 78만 원으로 확인합니다."}', ''].join('\n');
const DAYS = ['1:--------------- 2034년 2월 20일 월요일 ---------------', '111:--------------- 2034년 2월 21일 화요일 ---------------', ''].join('\n');
const chat = conversation([run('grep -Fn "[K-2] 회신" chat/Room.txt chat/Post.jsonl', FOUND), run('grep -Fn -- "---------------" chat/Room.txt', DAYS)]);

test('a line of `grep -n` over several files is named by its line in the file or its place in the output', () => {
  passes(chat,
    '- `Room.txt:54` (가온): 465,000원 [fact src=E1 row=54 field=text has="465,000원"]',
    '- `Room.txt:54` (가온): 465,000원 [fact src=E1 row=1 field=line has="Room.txt:54:[가온] [오후 12:10] [K-2] 회신 CY-18 / 입금 465,000원"]',
    '- `Post.jsonl` 112행 (다온) [fact src=E1 row=112 field=sender value=다온]');
  blocks(chat,
    '- `Room.txt:54` (가온): 456,000원 [fact src=E1 row=1 field=line has="[K-2] 회신 CY-18 / 입금 465,000원"]',
    '- `Room.txt:55` [fact src=E1 row=1 field=line has="Room.txt:55:[가온]"]');
});

test('a message found by grep stands under the day of the separator above it', () => {
  passes(chat,
    '- `2034-02-20 12:10:00` 가온 [fact src=E1 row=54 field=time value="오후 12:10"]',
    '- `2034-02-21 00:00:00` 나래 [fact src=E1 row=2 field=sender value=나래]',
    '- 나래, 2034-02-21 00:00 [fact src=E1 row=2 field=time value="오전 12:00"] [fact src=E2 row=111 field=line has="2034년 2월 21일"]');
  blocks(chat, '- `2034-02-21 12:10:00` 가온 [fact src=E1 row=54 field=time value="오후 12:10"]');
});

test('a UTC time is told on the clock of the zone the line names, near the time or not', () => {
  passes(chat,
    '- 가장 늦은 발화(KST): `Post.jsonl` 112행 `2034-02-21 00:06:00` (다온) [fact src=E1 row=112 field=sent value="2034-02-20T15:06:00Z"]',
    '- `Post.jsonl` `2034-02-21 00:06:00` KST(`2034-02-20T15:06:00Z`) 다온 [fact src=E1 row=112 field=sent value="2034-02-20T15:06:00Z"]');
  blocks(chat, '- 가장 늦은 발화(KST): `Post.jsonl` 112행 `2034-02-21 01:06:00` (다온) [fact src=E1 row=112 field=sent value="2034-02-20T15:06:00Z"]');
});

test('an amount written in Korean units is the one `has` names, and `value` may repeat `has`', () => {
  passes(chat,
    '- 다온: 780,000원 [fact src=E1 row=3 field=message has="78만 원" conv=ko-num value=780000]',
    '- 가온: 465,000원 [fact src=E1 row=1 field=text has="465,000" value="465,000"]');
  blocks(chat, '- 다온: 870,000원 [fact src=E1 row=3 field=message has="78만 원" conv=ko-num value=870000]');
});

const LOTS = ['lot,seq,verdict,claimed,paid,tenths,taken', 'CY-08,706,승인,1402000,1390000,87,2034:02:20 23:58:00', 'CY-09,709,재심,1552000,0,80,2034:02:21 10:00:00', 'CY-10,711,승인,3137000,2207000,82,2034:02:22 09:00:00'].join('\n');
const TAGS = 'File Name                       : a.jpg\nFile size                       : 47026 bytes\nDate/Time Original              : 2034:02:20 23:58:00\n';
const lots = conversation([read('lots.csv', LOTS), run('exiftool a.jpg', TAGS), run('sqlite3 -csv -header c.db "SELECT name FROM parts"', 'name\na.jpg\nb.jpg\nc.jpg\n')]);
const lot = (id, field, value, more = '') => `[fact src=E1 key=lot:${id} field=${field} value=${value}${more}]`;

test('a key may quote the name after its colon', () => {
  passes(lots, '- 크기: 47,026 bytes [fact src=E2 key=name:"File size" field=value value="47026 bytes"]');
  // The key finds the value, the row number is another line's: open, not wrong.
  assert.deepEqual(last(lots, '- 촬영 2034:02:20 23:58:00 [fact src=E2 key=name:"Date/Time Original" row=1 field=value value="2034:02:20 23:58:00"]'), ['note:fact-ambiguous-row']);
});

test('`name = value` in a code span states the figure, and only the figure verified', () => {
  passes(lots,
    `- \`CY-09\`(\`seq = 709\`, 재심) 1건은 보류다 ${lot('CY-09', 'seq', 709)}`,
    `- \`CY-08\` 센서 \`tenths = 87\` (\`8.7\`도, \`8.0\`도 초과) ${lot('CY-08', 'tenths', 87)}`);
  blocks(lots,
    `- \`CY-09\`(\`seq = 710\`, 재심) 1건은 보류다 ${lot('CY-09', 'seq', 709)}`,
    `- \`CY-08\` 센서 \`tenths = 87\` (\`8.9\`도, \`8.0\`도 초과) ${lot('CY-08', 'tenths', 87)}`);
});

test('a count of what the line lists, a schema and a rule of the request may stand beside a verified value', () => {
  passes(lots,
    '- `a.jpg`, `b.jpg`, `c.jpg` 3개 사진에 일련번호가 없다 [fact op=absence src=E2 where="name~Serial"]',
    `- 불일치 2건(\`CY-08\` 12,000원, \`CY-10\` 930,000원) ${lot('CY-08', 'paid', 1390000, ' id=F1')} ${lot('CY-08', 'claimed', 1402000, ' id=F2')} [fact op=diff of=F2,F1 value=12000] ${lot('CY-10', 'claimed', 3137000, ' id=F3')} ${lot('CY-10', 'paid', 2207000, ' id=F4')} [fact op=diff of=F3,F4 value=930000]`,
    `- \`CY-08\` 지급 1,390,000원, 기본키 \`INTEGER PRIMARY KEY\`, 마감 \`2034-03-08 00:00:00 미만\` ${lot('CY-08', 'paid', 1390000)}`);
  blocks(lots, '- `a.jpg`, `b.jpg`, `c.jpg` 4개 사진에 일련번호가 없다 [fact op=absence src=E2 where="name~Serial"]',
    `- \`CY-08\` 지급 1,390,000원, 마감 \`2034-03-09 00:00:00 미만\` ${lot('CY-08', 'paid', 1390000)}`);
});

test('a total beside a marker that sums other terms is sent back', () => {
  const terms = `- 지급 1,390,000원 ${lot('CY-08', 'paid', 1390000, ' id=F1')}\n- 지급 2,207,000원 ${lot('CY-10', 'paid', 2207000, ' id=F2')}\n- 청구 3,137,000원 ${lot('CY-10', 'claimed', 3137000, ' id=F3')}\n`;
  passes(lots, `${terms}- 지급 합계 3,597,000원 [fact op=sum of=F1,F2 value=3597000]`);
  blocks(lots, `${terms}- 합계 6,734,000원 [fact op=sum of=F1,F2 value=3597000]`);
});

test('a quotation from another row does not take the place of the chosen row\'s words', () => {
  passes(chat, '- 가온: "[K-2] 회신 CY-18 / 입금 465,000원으로 확인합니다." [fact src=E1 row=1 field=sender value=가온]');
  blocks(chat, '- 가온: "[K-2] 회신 CY-09 / 입금 193만 원으로 확인합니다." [fact src=E1 row=1 field=sender value=가온]');
});

test('the output the host saved for a step is that step\'s output, not a new reading', () => {
  const saved = '/home/.gemini/antigravity-cli/brain/x/.system_generated/steps/2/output.txt';
  const cited = '- 2번 96,000원 [fact src=E2 row=1 field=line value="2,96000"]';
  const made = conversation([run("printf '2,96000\\n'", '2,96000\n'), read(saved, '2,96000\n')]);
  blocks(made, cited);
  const found = conversation([run('grep -v x pay.csv', '2,96000\n'), read(saved, '2,96000\n')]);
  passes(found, cited);
  blocks(found, '- 전체 1건 [fact op=count src=E2 value=1]');
});
