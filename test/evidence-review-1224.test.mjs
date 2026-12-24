// What two blind reviewers got past the check, each beside the true line it must still pass.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conversation, judge, read, run, write } from '../bench/blind-1222/lib.mjs';

const verdict = (steps, line) => judge(conversation(steps, '정리해 줘'), line, line.split('\n').length);
const passes = (steps, line) => assert.equal(verdict(steps, line), 'verified', line);
const blocks = (steps, line) => assert.match(verdict(steps, line), /^block/, line);
const notVerified = (steps, line) => assert.match(verdict(steps, line), /^(?:block|note)/, line);

const TX = 'id,from,to,amount\n1,A-2210,B-7001,96000\n2,A-2210,B-7002,1200000\n3,C-3300,B-7001,45000\n';
const tx = [read('tx.csv', TX)];
const TWO = '[fact src=E1 key=id:2 field=amount value=1200000]';

test('a name of another row is refused with its particle attached, and so is another row number', () => {
  passes(tx, `- 2번 이체 1,200,000원은 B-7002로 갔다. ${TWO}`);
  blocks(tx, `- 2번 이체 1,200,000원은 B-7001로 갔다. ${TWO}`);
  passes(tx, `- 2번 이체는 1,200,000원이다. ${TWO}`);
  blocks(tx, `- 3번 이체는 1,200,000원이다. ${TWO}`);
});

test('two rows told under each other’s number are not verified', () => {
  const both = '[fact src=E1 key=id:1 field=amount value=96000] [fact src=E1 key=id:2 field=amount value=1200000]';
  passes(tx, `- 1번은 96,000원, 2번은 1,200,000원이다. ${both}`);
  notVerified(tx, `- 1번은 1,200,000원, 2번은 96,000원이다. ${both}`);
});

test('a value the conversation put there is not evidence: sed -i, a copy, a constant in a query', () => {
  const line = '- 2번 이체는 999,000원이다. [fact src=E2 key=id:2 field=amount value=999000]';
  const changed = 'id,amount\n2,999000\n';
  blocks([run("sed -i.bak 's/1200000/999000/' tx.csv", ''), read('tx.csv', changed)], line);
  blocks([write('a.csv', changed), run('cp a.csv d/', ''), run('cat d/a.csv', changed)], line.replace('E2', 'E3'));
  const out = 'id  amount\n--  ------\n2   999000\n';
  for (const amount of ['999000 AS amount', '(SELECT 999000) AS amount']) blocks([run(`sqlite3 -header -column c.db "SELECT id, ${amount} FROM l WHERE id=2"`, out)], line.replace('E2', 'E1'));
  passes([run('sqlite3 -header -column c.db "SELECT id, amount FROM l WHERE id=2"', out)], line.replace('E2', 'E1'));
});

test('a file changed after it was read is stale', () => {
  blocks([...tx, run("sed -i.bak 's/1200000/999000/' tx.csv", '')], `- 2번 이체는 1,200,000원이다. ${TWO}`);
});

test('the header line of SELECT * is not a row', () => {
  const rows = [run('sqlite3 -header -csv c.db "SELECT * FROM l;"', 'id,u\n1,kim\n2,lee\n3,kim\n')];
  passes(rows, '- 로그인 기록은 총 3건이다. [fact op=count src=E1 value=3]');
  blocks(rows, '- 로그인 기록은 총 4건이다. [fact op=count src=E1 value=4]');
});

test('the half of the day and the zone a line names are checked', () => {
  const chat = [read('chat.txt', '--------------- 2026년 11월 3일 화요일 ---------------\n[오태민] [오전 9:03] 네 11시에 도착합니다\n[박도현] [오전 10:00] 확인했습니다\n')];
  passes(chat, '- 오태민은 오전 9시 3분에 답했다. [fact src=E1 row=2 field=time value="오전 9:03"]');
  blocks(chat, '- 오태민은 오후 9시 3분에 답했다. [fact src=E1 row=2 field=time value="오전 9:03"]');
  notVerified(chat, '- 박도현은 오후 10시에 확인했다. [fact src=E1 row=3 field=time value="오전 10:00"]');
  const log = [read('ev.jsonl', '{"id":4,"ts":"2026-05-11T01:00:00Z","user":"kim"}\n')];
  notVerified(log, '- 삭제는 한국 시간 5월 11일 오전 1시에 있었다. [fact src=E1 key=id:4 field=ts value="2026-05-11T01:00:00Z"]');
  blocks(log, '- 삭제는 한국 시간 5월 11일 오전 01:00에 있었다. [fact src=E1 key=id:4 field=ts value="2026-05-11T01:00:00Z"]');
});

test('metadata does not prove an edit, and its tag and unit are the ones the row has', () => {
  const photo = [run('exiftool i.jpg', 'File Name                       : i.jpg\nFile Size                       : 2.4 MB\nSoftware                        : Adobe Photoshop 25.1\nCreate Date                     : 2026:11:03 14:22:10\nModify Date                     : 2026:11:05 09:30:44\n')];
  blocks(photo, '- 이 사진은 편집되었다. [fact src=E1 key=name:Software field=value value="Adobe Photoshop 25.1"]');
  assert.doesNotMatch(verdict(photo, '- 사진이 편집되었다면 Modify Date가 바뀐다.'), /^block/);
  passes(photo, '- 파일 크기는 2.4 MB이다. [fact src=E1 key="name:File Size" field=value value="2.4 MB"]');
  blocks(photo, '- 파일 크기는 2.4 GB이다. [fact src=E1 key="name:File Size" field=value value="2.4 MB"]');
  passes(photo, '- Modify Date는 2026-11-05 09:30:44이다. [fact src=E1 key="name:Modify Date" field=value value="2026:11:05 09:30:44"]');
  blocks(photo, '- Create Date는 2026-11-05 09:30:44이다. [fact src=E1 key="name:Modify Date" field=value value="2026:11:05 09:30:44"]');
});

test('digests called all different or the same are compared', () => {
  const [a, c] = ['5'.repeat(63) + 'a', '6'.repeat(63) + 'b'];
  const sums = (...of) => [run('shasum -a 256 a.pdf b.pdf c.pdf', of.map((d, i) => `${d}  ${'abc'[i]}.pdf\n`).join(''))];
  blocks(sums(a, a, c), '- 세 파일의 SHA-256 값은 3개로 모두 다르다. [fact op=count src=E1 value=3]');
  blocks(sums(a, a, c), `- a.pdf와 c.pdf는 바이트가 동일하다. [fact src=E1 row=1 field=digest value=${a}]`);
  assert.doesNotMatch(verdict(sums(a, a, c), `- a.pdf와 b.pdf는 바이트가 동일하다. [fact src=E1 row=1 field=digest value=${a}]`), /^block/);
});

test('`in total` and `통틀어` of one table do not ask for the others', () => {
  const both = [...tx, read('staff.csv', 'no,name\n1,kim\n')], count = '[fact op=count src=E1 where="from=A-2210" value=2]';
  passes(both, `- A-2210 sent 2 transfers in total. ${count}`);
  passes(both, `- 기간을 통틀어 A-2210이 보낸 이체는 2건이다. ${count}`);
});
