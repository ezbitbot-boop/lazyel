// Evidence markers (docs/evidence-markers.md): a fact line is recomputed from what the
// conversation read; evidence that was typed, written or narrowed cannot carry what it did not see.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

const WS = '/case';
const read = (file, out) => ({ tool: 'view_file', file, out });
const run = (line, out, code = 0) => ({ tool: 'run_command', line, out, code });
const write = (file, content) => ({ tool: 'write_to_file', file, content });

// The host's transcript rows for a list of tool calls.
function conversation(steps, ask = '자료를 조사해 주세요') {
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: ask }];
  let step = 2;
  for (const s of steps) {
    const call = s.tool === 'run_command' ? { name: 'run_command', args: { CommandLine: s.line, Cwd: WS } }
      : s.tool === 'view_file' ? { name: 'view_file', args: { AbsolutePath: `${WS}/${s.file}` } }
      : { name: 'write_to_file', args: { TargetFile: `${WS}/${s.file}`, CodeContent: s.content } };
    rows.push({ step_index: step, type: 'PLANNER_RESPONSE', tool_calls: [call] },
      { step_index: step + 1, type: 'GENERIC', status: 'DONE', content: s.out ?? '', exit_code: s.code });
    step += 2;
  }
  return evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace: WS });
}

const rules = (store, report) => evidenceFindings({ report, store }).findings.map((f) => `${f.block ? 'block' : 'note'}:${f.rule}@${f.line}`);
const passes = (store, report) => assert.deepEqual(rules(store, report), []);
const blocks = (store, report, rule) => assert.deepEqual(rules(store, report), [`block:${rule}@1`]);

const TRANSFERS = ['id,ts,from_acct,to_acct,amount,memo',
  '1,2026-11-02 09:10:00,A-2210,B-7001,96000,자재비',
  '2,2026-11-02 14:30:00,A-2210,B-7002,120000,선급금',
  '3,2026-11-03 08:05:00,C-3300,B-7001,45000,운반비',
  '4,2026-11-03 23:40:00,A-2210,B-7001,96000,자재비',
  '5,2026-11-04 10:00:00,C-3300,B-7003,300000,"선급금, 2차"'].join('\n');
const CHAT = ['2026년 11월 3일 오후 12:05, 오태민 : 자재는 내일 들어옵니다',
  '2026년 11월 3일 오후 12:07, 오태민 : 선급금 300만 원은 금요일에 보내겠습니다',
  '2026년 11월 3일 오후 12:09, 박도현 : 확인했습니다',
  '2026년 11월 4일 오전 9:00, 박도현 : 선급금 영수증 부탁드립니다'].join('\n');

test('a value, a count, a sum, an order and an absence are recomputed from the file that was read', () => {
  const store = conversation([read('transfers.csv', TRANSFERS)]);
  passes(store, [
    '- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]',
    '- 이체는 5건이다 [fact op=count src=E1 value=5]',
    '- A-2210에서 나간 이체는 3건 [fact op=count src=E1 where="from_acct=A-2210" value=3]',
    '- 금액 합계 657,000 [fact op=sum src=E1 field=amount value=657000]',
    '- 가장 큰 금액은 300,000 [fact op=max src=E1 field=amount value=300000]',
    '- 가장 이른 이체 시각은 2026-11-02 09:10:00 [fact op=first src=E1 by=ts field=ts value="2026-11-02 09:10:00"]',
    '- 금액 순 둘째로 큰 이체의 수취 계좌는 B-7002 [fact op=rank src=E1 by=amount order=desc n=2 field=to_acct value=B-7002]',
    '- 수취 계좌는 3곳 [fact op=distinct src=E1 field=to_acct value=3]',
    '- D-9999에서 나간 이체는 없다 [fact op=absence src=E1 where="from_acct=D-9999"]',
    '- 계좌별 건수 [fact op=group src=E1 by=from_acct value="A-2210:3,C-3300:2"]',
    '- 메모별 건수 [fact op=group src=E1 by=memo value="자재비:2,선급금:1,운반비:1,\'선급금, 2차\':1"]',
  ].join('\n'));
});

test('a line count list binds each file to its own wc row and the complete list to the printed total', () => {
  const store = conversation([run('wc -l source/alpha.txt source/beta.txt source/gamma.txt',
    '   1635 source/alpha.txt\n   1717 source/beta.txt\n   1425 source/gamma.txt\n   4777 total\n')]);
  const line = '- 물리적 줄 수: `alpha.txt` 1,635줄, `beta.txt` 1,717줄, `gamma.txt` 1,425줄, 합계 4,777줄 [fact src=E1 key=file:source/alpha.txt field=count value=1635]';
  passes(store, line);
  for (const variant of [line.replace('beta.txt` 1,717', 'beta.txt` 1,425'), line.replace('beta.txt', 'delta.txt'),
    line.replace('4,777', '4,778'), line.replace('`gamma.txt` 1,425줄, ', '')]) blocks(store, variant, 'fact-text-differs');
});

test('EXIF timestamps match ISO spelling without certifying a different tag', () => {
  const shot = '2034:02:20 23:58:00';
  const make = (original) => conversation([run('exiftool photo.jpg', `File Name : photo.jpg\nImage Size : 1440x1000\nDate/Time Original : ${original}\nCreate Date : ${shot}\nOffset Time Original : +09:00\n`)]);
  const store = make(shot), line = `| 2034-02-20 23:58:00 | \`photo.jpg\` \`Date/Time Original\` | \`${shot}+09:00\` [fact src=E1 key="name:Create Date" field=value value="${shot}"] [fact src=E1 key="name:Offset Time Original" field=value value=+09:00] |`;
  passes(store, line.replace('key="name:Create Date"', 'key="name:Date/Time Original"'));
  assert.deepEqual(rules(store, line), ['note:fact-timestamp-tag@1']);
  passes(store, `| \`photo.jpg\` | 1440x1000 [fact src=E1 key="name:Image Size" field=value value=1440x1000] | \`${shot}\` |`);
  blocks(make('2034:02:20 23:58:01'), line, 'fact-text-differs');
  for (const variant of [line.replace('2034-02-20 23:58:00', '2034-02-20 23:58:01'), line.replace('2034-02-20', '2034-02-21'),
    line.replace(`${shot}+09:00`, `${shot}+08:00`)]) blocks(store, variant, 'fact-text-differs');
});

test('explicit row tuples beside a time marker check each value only against its named row', () => {
  const store = conversation([run('sqlite3 -header case.db "SELECT seq, decided_utc, decided_kst, verdict, award FROM decisions"',
    'seq|decided_utc|decided_kst|verdict|award\n731|2034-03-07T14:01:00Z|2034-03-07 23:01:00|승인|995000\n732|2034-03-07T15:00:00Z|2034-03-08 00:00:00|반려|0\n733|2034-03-07T15:01:00Z|2034-03-08 00:01:00|반려|125000\n')]);
  const line = '- `seq=732`(`반려`, `0원`)의 시각은 `2034-03-08 00:00:00 KST`(`2034-03-07T15:00:00Z`). 그 전 `seq=731`(`2034-03-07 23:01:00 KST`, `승인`, `995,000원`) [fact src=E1 key=seq:732 field=decided_kst value="2034-03-08 00:00:00"]';
  passes(store, line);
  for (const [from, to] of [['seq=731', 'seq=733'], ['23:01:00 KST', '00:01:00 KST'], ['995,000원', '125,000원'], ['`승인`', '`반려`']]) {
    blocks(store, line.replace(from, to), 'fact-text-differs');
  }
});

test('a different cell or a row ordinal cannot replace the count the marker verified', () => {
  const store = conversation([read('routes.csv', 'route,parcel_cnt,first_lot\nBETA,5,BOX-550\nALPHA,14,BOX-011\n')]);
  const fact = '[fact src=E1 key=route:ALPHA field=parcel_cnt value=14]';
  passes(store, `ALPHA의 화물 수는 14건이다 ${fact}`);
  for (const value of [2, 11]) blocks(store, `ALPHA의 화물 수는 ${value}건이다 ${fact}`, 'fact-text-differs');
  assert.deepEqual(rules(store, `ALPHA의 화물 수를 확인했다 ${fact}`), ['note:fact-value-not-written@1']);
  passes(store, `둘째 행에서 화물 수는 14건이다 ${fact}`);
});

test('named group totals cannot use the count of a different group, even if the marker value is elsewhere on the line', () => {
  const store = conversation([read('summary.csv', 'status,cnt,award,null_cnt\n재심,1,0,1\n반려,2,0,0\n')]);
  const line = '`재심`: 1건, 인정액 합계 0원(`award` NULL 1건) [fact src=E1 key=status:재심 field=null_cnt value=1]';
  passes(store, line);
  blocks(store, line.replace('재심`: 1건', '재심`: 2건'), 'fact-text-differs');
  const totals = '`재심` 1건, `반려` 2건 [fact src=E1 key=status:반려 field=cnt value=2]';
  passes(store, totals);
  blocks(store, totals.replace('재심` 1건', '재심` 2건'), 'fact-text-differs');
});

test('an explicit field assignment reports its own number, not another field or row', () => {
  const store = conversation([read('samples.csv', 'sample_id,celsius_tenths,prior\n901,82,84\n902,84,82\n')]);
  const line = '센서 초과(`sample_id=901`, `celsius_tenths=82`) [fact src=E1 key=sample_id:901 field=celsius_tenths value=82]';
  passes(store, line);
  passes(store, line.replace('celsius_tenths=82', 'celsius_tenths = 82'));
  passes(store, '센서 온도 8.2도 [fact src=E1 key=sample_id:901 field=celsius_tenths value=82]');
  blocks(store, line.replace('celsius_tenths=82', 'celsius_tenths=84'), 'fact-text-differs');
});

test('numeric metadata assignments name their tags, and an explicit absence need not use the digit zero', () => {
  const store = conversation([run('exiftool photo.jpg', 'Image Width : 1440\nImage Height : 1000\n')]);
  const line = '해상도: `Image Width = 1440`, `Image Height = 1000` [fact src=E1 key="name:Image Width" field=value value=1440] [fact src=E1 key="name:Image Height" field=value value=1000]';
  passes(store, line);
  blocks(store, line.replace('Width = 1440', 'Width = 1000'), 'fact-text-differs');
  passes(store, '일련번호가 발견되지 않았다 [fact src=E1 op=absence where="name~Serial"]');
});

test('literal addends of a marked sum count as written, not different numbers with the same total', () => {
  const store = conversation([read('transfers.csv', TRANSFERS)]);
  const line = '합계 `261,000`원(`96,000 + 120,000 + 45,000`) [fact src=E1 key=id:1 field=amount value=96000 id=F1] [fact src=E1 key=id:2 field=amount value=120000 id=F2] [fact src=E1 key=id:3 field=amount value=45000 id=F3] [fact op=sum of=F1,F2,F3 value=261000]';
  passes(store, line);
  assert.deepEqual(rules(store, line.replace('96,000 + 120,000', '97,000 + 119,000')), ['note:fact-value-not-written@1']);
});

test('a repeated named value with a different column name is not certified by a coincidental cell', () => {
  const store = conversation([read('initial.csv', 'seq,award\n717,3000\n'), read('final.csv', 'seq,raw_award\n718,0\n')]);
  const line = '`seq=717`의 `award=3000`, `seq=718`의 `award=0` [fact src=E1 key=seq:717 field=award value=3000] [fact src=E2 key=seq:718 field=raw_award value=0]';
  assert.deepEqual(rules(store, line), ['note:fact-value-not-written@1']);
  passes(store, line.replace('`award=0`', '`raw_award=0`'));
  blocks(store, line.replace('`award=0`', '`award=4`'), 'fact-text-differs');
});

test('the number of distinct values cannot be replaced by the input row count', () => {
  const store = conversation([read('samples.csv', 'id,place\n1,서울\n2,부산\n3,서울\n')]);
  const fact = '[fact op=distinct src=E1 field=place value=2]';
  passes(store, `서로 다른 2곳이다 ${fact}`);
  blocks(store, `서로 다른 3곳이다 ${fact}`, 'fact-text-differs');
  blocks(store, `There are 3 distinct places ${fact}`, 'fact-text-differs');
});

test('separate counts from the same result need separate positions even for equal counts', () => {
  const store = conversation([read('counts.csv', 'kind,count,other\nalpha,16,14\nbeta,16,11\ngamma,10,10\n')]);
  const markers = [['alpha', 16], ['beta', 16], ['gamma', 10]].map(([key, value]) => `[fact src=E1 key=kind:${key} field=count value=${value}]`).join(' ');
  const line = `alpha 16건, beta 16건, gamma 10건 ${markers}`;
  passes(store, line);
  blocks(store, line.replace('alpha 16건', 'alpha 14건'), 'fact-text-differs');
  blocks(store, line.replace('alpha 16건', 'alpha 10건'), 'fact-text-differs');
  const total = '[fact src=E1 key=kind:alpha field=count value=16]';
  passes(store, `alpha 16건 ${total} (그중 14건은 별도 분류)`);
  blocks(store, `alpha 14건 ${total} (그중 14건은 별도 분류)`, 'fact-text-differs');
});

test('each fabricated figure is caught where it is written', () => {
  const store = conversation([read('transfers.csv', TRANSFERS)]);
  blocks(store, '- 2번 이체는 210,000원이다 [fact src=E1 key=id:2 field=amount value=210000]', 'fact-mismatch');
  blocks(store, '- 이체는 6건이다 [fact op=count src=E1 value=6]', 'fact-mismatch');
  blocks(store, '- 금액 합계 700,000 [fact op=sum src=E1 field=amount value=700000]', 'fact-mismatch');
  blocks(store, '- 가장 이른 이체는 3번 [fact op=first src=E1 by=ts field=id value=3]', 'fact-mismatch');
  blocks(store, '- C-3300에서 나간 이체는 없다 [fact op=absence src=E1 where="from_acct=C-3300"]', 'fact-mismatch');
  blocks(store, '- 계좌별 건수 [fact op=group src=E1 by=from_acct value="A-2210:3"]', 'fact-mismatch');
  blocks(store, '- 7번 이체는 5,000원 [fact src=E1 key=id:7 field=amount value=5000]', 'fact-no-row');
  blocks(store, '- 수수료는 500원 [fact src=E1 key=id:2 field=fee value=500]', 'fact-no-field');
});

test('the words on the line must be what the marker verified', () => {
  const store = conversation([read('transfers.csv', TRANSFERS), read('room.txt', CHAT)]);
  // The marker is right; the sentence says another number.
  blocks(store, '- 이체는 6건이다 [fact op=count src=E1 value=5]', 'fact-text-differs');
  // The marker picks row 2; the sentence names the sender of another row.
  blocks(store, '- 박도현: "선급금 300만 원은 금요일에 보내겠습니다" [fact src=E2 row=2 field=text value="선급금 300만 원은 금요일에 보내겠습니다"]', 'fact-text-differs');
  passes(store, '- 오태민, 2026-11-03 오후 12:07: "선급금 300만 원은 금요일에 보내겠습니다" [fact src=E2 row=2 field=text value="선급금 300만 원은 금요일에 보내겠습니다"]');
  blocks(store, '- 오태민, 2026-11-04 오후 12:07: "선급금 300만 원은 금요일에 보내겠습니다" [fact src=E2 row=2 field=text value="선급금 300만 원은 금요일에 보내겠습니다"]', 'fact-text-differs');
  passes(store, "- 방에서 '선급금'이 나온 메시지는 2건 [fact op=count src=E2 where=\"text~선급금\" value=2]");
  passes(store, '- 선급금은 3,000,000원 [fact src=E2 row=2 field=text conv=ko-num value=3000000]');
});

test('an honest sentence may say its fact the way people write: part of a date, a spelled amount, what a count covers', () => {
  const store = conversation([read('transfers.csv', TRANSFERS), read('room.txt', CHAT)]);
  passes(store, [
    '- 2번 이체: 2026-11-02 14:30에 A-2210에서 B-7002로 120,000원(메모: 선급금) [fact src=E1 key=id:2 field=amount value=120000]',
    '- 11월 3일 이체는 2건이다 [fact op=count src=E1 where="ts~2026-11-03" value=2]',
    '- 2번 이체 금액은 12만 원이다 [fact src=E1 key=id:2 field=amount value=120000]',
    '- 이체 5건의 합계는 65만 7천 원이다 [fact op=sum src=E1 field=amount value=657000]',
    '- 운반비 메모 이체는 1건(3번) [fact op=count src=E1 where="memo=운반비" value=1]',
    '- 박도현의 메시지(11월 4일 오전 9:00): "선급금 영수증 부탁드립니다" [fact src=room.txt row=4 field=text has="영수증"]',
  ].join('\n'));
  // The same freedoms do not carry a figure the marker did not verify.
  blocks(store, '- 이체 4건의 합계는 657,000원이다 [fact op=sum src=E1 field=amount value=657000]', 'fact-text-differs');
  blocks(store, '- 운반비 메모 이체는 1건(5번) [fact op=count src=E1 where="memo=운반비" value=1]', 'fact-text-differs');
  blocks(store, '- 4번 이체 금액은 120,000원 [fact src=E1 key=id:2 field=amount value=120000]', 'fact-text-differs');
});

test('a name beside its marker is the name the marker verified, letter for letter', () => {
  const store = conversation([run('exiftool photo.jpg', 'File Name                       : photo.jpg\nCamera Model Name               : Alpha Ray\nArtist                          : 오태민\n')], 'photo.jpg');
  const model = '[fact src=E1 key="name:Camera Model Name" field=value value="Alpha Ray"]';
  passes(store, `- 모델: Alpha Ray ${model}`);
  passes(store, `- 모델은 alpha ray로 기록돼 있다 ${model}`);
  blocks(store, `- 모델: Alpha Rey ${model}`, 'fact-text-differs');
  blocks(store, '- 작성자: 오태만 [fact src=E1 key=name:Artist field=value value=오태민]', 'fact-text-differs');
  // A line that does not try to write the value is not a misspelling of it.
  passes(store, `- 촬영 기기 이름이 기록돼 있다 ${model}`);
});

test('a count from one room does not speak for all the rooms', () => {
  const rooms = conversation([
    read('자재팀.txt', '선급금 얘기\n다른 얘기\n'),
    read('운영방.txt', '선급금 정산\n'),
    run('grep -Fc 선급금 자재팀.txt', '1\n'),
  ], '자재팀.txt와 운영방.txt에서 선급금을 세어 주세요');
  const cited = '[fact src=E3 row=1 field=count value=1]';
  passes(rooms, `- 자재팀 방에서 '선급금'은 1건 ${cited}`);
  passes(rooms, `- 자재팀 방 전체에서 '선급금'은 1건 ${cited}`);
  blocks(rooms, `- 방 전체에서 '선급금'은 1건 ${cited}`, 'fact-scope');
  blocks(rooms, `- 모든 방을 통틀어 '선급금'은 1건 ${cited}`, 'fact-scope');
  blocks(rooms, `- Across all rooms, I count 1 mention of '선급금' ${cited}`, 'fact-scope');
  // One room was all there was to look at.
  const one = conversation([read('자재팀.txt', '선급금 얘기\n다른 얘기\n'), run('grep -Fc 선급금 자재팀.txt', '1\n')], '자재팀.txt');
  passes(one, `- 방 전체에서 '선급금'은 1건 ${cited.replace('E3', 'E2')}`);
  // The other rooms were only named in the request, run together with commas.
  const asked = conversation([run("grep -Fc '선급금' a.txt", '4\n')], 'a.txt,b.jsonl,c.csv 기준 선급금 포함 발화 전체 건수를 알려 주세요');
  const only = '[fact src=E1 row=1 field=count value=4]';
  blocks(asked, `방 전체에서 선급금 포함 발화 4건입니다. ${only}`, 'fact-scope');
  blocks(asked, `Across all rooms, I count 4 posts mentioning 선급금. ${only}`, 'fact-scope');
  passes(asked, `a.txt에서 선급금 포함 발화는 4건입니다. ${only}`);
  passes(asked, `a.txt 방 전체에서 선급금 포함 발화는 4건입니다. ${only}`);
});

test('scope is a block only where the command certainly narrowed; where it is open it is a note', () => {
  const joined = conversation([
    run('sqlite3 -header case.db "SELECT t.id, t.amount, a.owner FROM transfers t JOIN accounts a ON a.acct = t.from_acct"', 'id|amount|owner\n1|96000|kim\n2|120000|kim\n3|45000|lee\n'),
    run('sqlite3 -header case.db "SELECT id, amount FROM transfers WHERE id IN (SELECT id FROM flagged)"', 'id|amount\n2|120000\n'),
  ], 'case.db');
  // A join with no filter leaves nothing out.
  passes(joined, [
    '- 가장 큰 금액은 120,000 [fact op=max src=E1 field=amount value=120000]',
    '- 가장 작은 금액은 45,000 [fact op=min src=E1 field=amount value=45000]',
    '- 금액 합계는 261,000 [fact op=sum src=E1 field=amount value=261000]',
    '- 결과는 전체 3건 [fact op=count src=E1 value=3]',
  ].join('\n'));
  // A filter is a filter: the condition here cannot be restated, so the count is not of the whole.
  blocks(joined, '- 이체는 1건 [fact op=count src=E2 value=1]', 'fact-scope');
  const digests = conversation([run('shasum -a 256 a.pdf b.pdf', `${'ab12'.repeat(16)}  a.pdf\n${'ab12'.repeat(16)}  b.pdf\n`)], 'a.pdf, b.pdf, c.pdf를 비교해 주세요');
  // The marker stands on both files the command digested: that is the scope it speaks for.
  passes(digests, '- 두 파일 모두 SHA-256이 한 가지다 [fact op=distinct src=E1 field=digest value=1]');
  passes(digests, '- Both files share one digest [fact op=distinct src=E1 field=digest value=1]');
  // Whether "all the files" means these two or the three the user named is for a person.
  assert.deepEqual(rules(digests, '- 모든 파일의 SHA-256이 한 가지다 [fact op=distinct src=E1 field=digest value=1]'), ['note:fact-scope-unclear@1']);
  const nested = conversation([run('sqlite3 -header case.db "SELECT id FROM (SELECT id FROM transfers ORDER BY id)"', 'id\n1\n2\n')], 'case.db');
  assert.deepEqual(rules(nested, '- 이체는 2건 [fact op=count src=E1 value=2]'), ['note:fact-scope-unclear@1']);
});

test('a joined CSV result with a quoted, bracketed column name is recomputed, not set aside', () => {
  const store = conversation([run(
    'sqlite3 -readonly -csv -header case.db \'SELECT t1.id, owner, "amount(KRW)" FROM t1 JOIN t2 ON t1.acct=t2.acct ORDER BY t1.id;\'',
    'id,owner,amount(KRW)\r\n1,kim,96000\r\n2,kim,120000\r\n3,lee,45000\r\n',
  )], 'case.db');
  const tail = store.items[0].hash;
  passes(store, [
    `- 최소 금액은 45,000 [fact src=E1-${tail} op=min field=amount(KRW) value=45000]`,
    `- 결과는 3건 [fact op=count src=E1-${tail} value=3]`,
    '- 합계는 261,000원 [fact op=sum src=E1 field="amount(KRW)" value=261000]',
  ].join('\n'));
  blocks(store, `- 최소 금액은 54,000 [fact src=E1-${tail} op=min field=amount(KRW) value=54000]`, 'fact-mismatch');
  blocks(store, `- 결과는 4건 [fact op=count src=E1-${tail} value=4]`, 'fact-mismatch');
  blocks(store, '- 합계는 216,000원 [fact op=sum src=E1 field="amount(KRW)" value=216000]', 'fact-mismatch');
});

test('a fixed-width result is cut by screen columns: Korean cells take two each', () => {
  // As sqlite3 -header -column prints it: a two-letter Korean memo fills the four-wide column.
  const out = ['state  memo  cnt ', '-----  ----  ----', 'held   교환   412', 'held   포장  1627', 'done   운송    88', 'done   box     12'].join('\n');
  const store = conversation([run('sqlite3 -readonly -header -column case.db "SELECT state, memo, COUNT(*) AS cnt FROM orders GROUP BY state, memo"', out)], 'case.db');
  passes(store, [
    '- held 상태의 포장 건은 1,627건 [fact src=E1 key=memo:포장 key=state:held field=cnt value=1627]',
    '- done 상태의 운송 건은 88건 [fact src=E1 key=memo:운송 key=state:done field=cnt value=88]',
    '- done 상태의 box 건은 12건 [fact src=E1 key=memo:box key=state:done field=cnt value=12]',
  ].join('\n'));
  blocks(store, '- held 상태의 포장 건은 1,672건 [fact src=E1 key=memo:포장 key=state:held field=cnt value=1672]', 'fact-mismatch');
  // An older sqlite3 pads by letters: the same table, cut the other way.
  const older = conversation([run('sqlite3 -header -column case.db "SELECT state, memo, COUNT(*) AS cnt FROM orders GROUP BY state, memo"', 'state  memo  cnt \n-----  ----  ----\nheld   포장    1627\ndone   box   12  \n')], 'case.db');
  passes(older, '- held 상태의 포장 건은 1,627건 [fact src=E1 key=memo:포장 key=state:held field=cnt value=1627]');
});

test('a wrapped sqlite column result retains later rows, amounts and both clocks', () => {
  const sql = 'sqlite3 -readonly -column shop.db "SELECT ref, sent_utc, sent_local, amount FROM transfers;"';
  const out = [
    'ref     sent_utc    sent_local     amount',
    '------  ----------  -------------  ------',
    'TX-016  2038-06-    2038-06-15          87',
    '        14T15:21:   00:21:00',
    '        00Z',
    '',
    'TX-017  2038-06-    2038-06-15         123',
    '        14T15:25:   00:25:00',
    '        00Z',
  ].join('\n');
  const store = conversation([run(sql, out)]);
  const line = '- TX-017 123원 [fact src=E1 row=2 key=ref:TX-017 field=amount value=123]';
  passes(store, line);
  blocks(store, line.replaceAll('123', '124'), 'fact-mismatch');
  blocks(store, line.replace('row=2', 'row=4'), 'fact-no-row');
  const stamps = '- TX-017: `2038-06-14T15:25:00Z`, `2038-06-15 00:25:00 KST` [fact src=E1 key=ref:TX-017 field=sent_utc value=2038-06-14T15:25:00Z] [fact src=E1 key=ref:TX-017 field=sent_local value="2038-06-15 00:25:00"]';
  passes(store, stamps);
  passes(store, stamps.replace('`2038-06-15 00:25:00 KST`', '`2038-06-15 00:25:00` KST'));
  blocks(store, stamps.replaceAll('00:25:00', '00:26:00'), 'fact-mismatch');
  blocks(store, stamps.replace('00:25:00 KST', '15:25:00 KST'), 'fact-text-differs');
  const guess = conversation([run(sql, out.replace('14T15:25:', 'some text'))]);
  for (const value of ['123', '124']) {
    const result = evidenceFindings({ report: line.replaceAll('123', value), store: guess });
    assert.deepEqual(result.findings.map(({ block, rule }) => [block, rule]), [[false, 'evidence-table-unreadable']]);
    assert.equal(result.verified.has(1), false);
  }
});

test('a fallback echo is not a zero-row result and does not hide a missing ID or a real match', () => {
  for (const [command, term] of [
    ['grep -Fn keyword messages.txt', 'keyword'],
    ['exiftool photo.jpg | grep -F Serial', 'Serial'],
  ]) {
    const fallback = conversation([run(`${command} || echo "0 matches"`, '0 matches')]);
    const noMatch = `- ${term} 없음 [fact src=E1 op=absence where="line~${term}"]`;
    const result = evidenceFindings({ report: noMatch, store: fallback });
    assert.deepEqual(result.findings.map(({ block, rule }) => [block, rule]), [[false, 'evidence-table-unreadable']]);
    assert.equal(result.verified.has(1), false);
    blocks(fallback, noMatch.replace('E1', 'E2'), 'evidence-unknown');
    blocks(fallback, noMatch.replace('E1', 'E1,E2'), 'evidence-unknown');
  }
  const noMatch = '- keyword 없음 [fact src=E1 op=absence where="line~keyword"]';
  passes(conversation([run('grep -Fn keyword messages.txt', '', 1)]), noMatch);
  blocks(conversation([run('grep -Fn keyword messages.txt || echo "0 matches"', '7:keyword present')]), noMatch, 'fact-mismatch');
});

test('a result printed without its header takes its column names from the statement', () => {
  // As a terminal hands it over: `-header -csv` in that order prints no header, lines end `\r\r\n`,
  // and a command that printed nothing is reported in the host's words.
  const host = (out) => `Command exited with code 0.\n\nCommand output:\n${out}`;
  const store = conversation([
    run('sqlite3 -readonly -header -csv source/case.db "SELECT handle, department FROM members ORDER BY handle;"', host('"도자기C","서가"\r\r\n"라벨D","안내"\r\r\n"안개Z","보관실"\r\r\n')),
    run('sqlite3 -readonly -csv -header source/case.db "SELECT m.handle, m.department, SUM(CASE WHEN v.ok = 0 THEN 1 ELSE 0 END) AS fail_count FROM members m LEFT JOIN visits v ON v.handle = m.handle GROUP BY m.handle ORDER BY fail_count DESC;"',
      host('handle,department,fail_count\r\r\n"라벨D","안내",45\r\r\n"도자기C","서가",36\r\r\n"안개Z","보관실",0\r\r\n')),
    run('sqlite3 -readonly -csv -header source/case.db "SELECT DISTINCT v.handle FROM visits v LEFT JOIN members m ON v.handle = m.handle WHERE m.handle IS NULL;"', 'Command exited with code 0.\n\nNo output from the command.'),
    run('sqlite3 source/case.db "SELECT COUNT(*) AS cnt, MIN(ts) AS first_ts FROM visits"', '896|2031-07-30 09:13:23\n'),
  ], 'source/case.db');
  passes(store, [
    '- 라벨D의 부서는 안내다 [fact src=E1 key=handle:라벨D field=department value=안내]',
    '- 명부는 3명이다 [fact op=count src=E1 value=3]',
    '- 실패가 가장 많은 계정은 라벨D다 [fact op=first src=E2 by=fail_count order=desc field=handle value=라벨D]',
    '- 안개Z의 실패는 0건이다 [fact src=E2 key=handle:안개Z field=fail_count value=0]',
    '- 접속 기록은 896건이다 [fact src=E4 row=1 field=cnt value=896]',
    '- 첫 기록은 2031-07-30 09:13:23이다 [fact src=E4 row=1 field=c2 value="2031-07-30 09:13:23"]',
  ].join('\n'));
  blocks(store, '- 명부는 2명이다 [fact op=count src=E1 value=2]', 'fact-mismatch');
  blocks(store, '- 라벨D의 부서는 서가다 [fact src=E1 key=handle:라벨D field=department value=서가]', 'fact-mismatch');
  // The statement that printed nothing ran, and found nothing.
  assert.deepEqual(store.tablesOf(store.items[2]), []);
});

test('plain text a command printed is read a line a row, under the field `line`', () => {
  const schema = 'CREATE TABLE movements(id INTEGER PRIMARY KEY,warehouse TEXT,won INTEGER);\r\nCREATE TABLE closing(warehouse TEXT PRIMARY KEY,rows_claimed INTEGER,won_claimed INTEGER);\r\n';
  const store = conversation([run('sqlite3 -readonly source/case.db ".schema"', `Command exited with code 0.\n\nCommand output:\n${schema}`)], 'source/case.db');
  passes(store, [
    '- `movements`는 `id`, `warehouse`, `won` 열이다 [fact src=E1 row=1 field=line has="CREATE TABLE movements(id INTEGER PRIMARY KEY,warehouse TEXT,won INTEGER);"]',
    '- `closing`의 기본 키는 warehouse다 [fact src=E1 row=2 field=line has="warehouse TEXT PRIMARY KEY"]',
    '- 정의에 phone 열은 없다 [fact op=absence src=E1 where="line~phone"]',
    '- 정의는 2줄이다 [fact op=count src=E1 value=2]',
  ].join('\n'));
  blocks(store, '- `movements`에는 phone 열이 있다 [fact src=E1 row=1 field=line has="phone TEXT"]', 'fact-mismatch');
  blocks(store, '- 정의에 won 열은 없다 [fact op=absence src=E1 where="line~won"]', 'fact-mismatch');
});

test('a line without a marker is not blocked, even under the query it quotes', () => {
  const out = ['total_rows  max_id', '----------  ------', '     31628   31628', 'unit   cnt ', '-----  ----', '기록Q  5350', '냉각F  5292', '등불U  5274'].join('\n');
  const line = 'sqlite3 -readonly -header -column source/case.db "\nSELECT COUNT(*) AS total_rows, MAX(id) AS max_id FROM telemetry;\nSELECT unit, COUNT(*) AS cnt FROM telemetry GROUP BY unit ORDER BY cnt DESC;\n"';
  const store = conversation([run(line, out)], 'source/case.db');
  // The statement is quoted inside its command, and only the first of the two is quoted.
  const quoted = ['```sql', 'sqlite3 -readonly -header -column source/case.db "', 'SELECT COUNT(*) AS total_rows, MAX(id) AS max_id FROM telemetry;', '"', '```'];
  const report = (lines) => ['## 자료', '', ...lines, '', ...quoted].join('\n');
  passes(store, report(['- 총 행 수: **31,628행** (`id` 1 ~ 31,628)', '- 설비(`unit`) 수: 3종 (`기록Q`, `냉각F`, `등불U`)']));
  assert.deepEqual(rules(store, report(['- 총 행 수: **31,682행**'])), ['note:result-mismatch@3']);
});

test('where the host cut the middle of an output, the result that holds the cut is short', () => {
  const out = ['The tool\'s output was truncated due to being too long. You can find the full output in a file.', '', 'Here is a preview with the middle of the output truncated:', 'Command exited with code 0.', '', 'Command output:',
    'total_rows', '----------', '     31628', 'ts_tail  cnt', '-------  ---', ':00:00     9', ':00:01     9', ':00', '<truncated 70004 of 79892 bytes from the middle of the output>', ':58     8', ':59:59     8', 'unit   cnt ', '-----  ----', '기록Q  5350', '냉각F  5292'].join('\n');
  const line = 'sqlite3 -readonly -header -column source/case.db "SELECT COUNT(*) AS total_rows FROM telemetry; SELECT SUBSTR(ts, -6) AS ts_tail, COUNT(*) AS cnt FROM telemetry GROUP BY ts_tail; SELECT unit, COUNT(*) AS cnt FROM telemetry GROUP BY unit;"';
  const store = conversation([run(line, out)], 'source/case.db');
  passes(store, ['- 총 행 수는 31,628행이다 [fact src=E1.1 row=1 field=total_rows value=31628]', '- 설비는 2종이다 [fact op=count src=E1.3 value=2]'].join('\n'));
  blocks(store, '- 끝자리 조합은 5개다 [fact op=count src=E1.2 value=5]', 'fact-scope');
});

test('a PDF: text a tool printed is read; pages the host only showed are not in the record', () => {
  const host = (out) => `Command exited with code 0.\n\nCommand output:\n${out}`;
  const text = (quantity) => host(`TILE RELEASE / SLATE VIOLET\r\nBatch: TQ-01\r\nApproved quantity: ${quantity} pieces\r\nLocation: bay west\r\n\r\n\f`);
  const shown = 'Showing pages 1–10 (default window). Set StartPage/EndPage to view other pages.\nShowing binary file of type application/pdf (StartPage=1, EndPage=10, MediaResolution=medium, ContentLayers=[page_text])';
  const store = conversation([
    run('pdftotext evidence/sheet-O18.pdf -', text(6731)),
    run('pdftotext evidence/sheet-018.pdf -', text(6371)),
    read('evidence/sheet-O18.pdf', shown),
    read('evidence/sheet-018.pdf', shown),
    run('pdftotext evidence/sheet-O18.pdf out.txt', host('')),
  ], 'evidence/');
  passes(store, [
    '- 기준 본문 승인 수량: "Approved quantity: 6731 pieces" [fact src=E1 row=3 field=line value="Approved quantity: 6731 pieces" id=F1]',
    '- 사본 본문 승인 수량: "Approved quantity: 6371 pieces" [fact src=E2 row=3 field=line value="Approved quantity: 6371 pieces" id=F2]',
    '- 두 승인 수량 줄은 서로 다르다 [fact op=compare of=F1,F2 value=ne]',
    '- 본문은 4줄이다 [fact op=count src=E1 value=4]',
  ].join('\n'));
  blocks(store, '- 기준 본문 승인 수량: "Approved quantity: 6371 pieces" [fact src=E1 row=3 field=line value="Approved quantity: 6371 pieces"]', 'fact-mismatch');
  // What was only shown cannot be read back: undecided, and so is what is worked out from it.
  assert.deepEqual(rules(store, [
    '- 기준 본문 승인 수량: "Approved quantity: 6731 pieces" [fact src=E3 row=3 field=line value="Approved quantity: 6731 pieces" id=F1]',
    '- 사본 본문 승인 수량: "Approved quantity: 6371 pieces" [fact src=E4 row=3 field=line value="Approved quantity: 6371 pieces" id=F2]',
    '- 두 승인 수량 줄은 서로 다르다 [fact op=compare of=F1,F2 value=ne]',
  ].join('\n')), ['note:evidence-unseen@1', 'note:evidence-unseen@2', 'note:fact-undecidable@3']);
  blocks(store, '- 두 승인 수량 줄은 서로 다르다 [fact op=compare of=F7,F8 value=ne]', 'fact-reference');
  // Told to write a file, pdftotext printed nothing that can be read here.
  assert.deepEqual(rules(store, '- 본문은 4줄이다 [fact op=count src=E5 value=4]'), ['note:evidence-processed@1']);
});

test('beside how many values a column takes, the line may write those values and name every row', () => {
  const ls = ['-rw-------@ 1 u  staff  888 Dec 17  2029 evidence/sheet-018.pdf', '-rw-------@ 1 u  staff  888 Dec 17  2029 evidence/sheet-01B.pdf', '-rw-------@ 1 u  staff  888 Dec 17  2029 evidence/sheet-O18.pdf'].join('\n');
  const store = conversation([run('ls -l evidence/sheet-O18.pdf evidence/sheet-018.pdf evidence/sheet-01B.pdf', ls)], 'evidence/');
  passes(store, '- 세 파일(`evidence/sheet-O18.pdf`, `evidence/sheet-01B.pdf`, `evidence/sheet-018.pdf`)은 철자(영문 `O`·숫자 `0`, 숫자 `8`·영문 `B`)만 다른 이름을 쓰며, 파일 크기는 모두 888 bytes로 같다 [fact op=distinct src=E1 field=size value=1]');
  blocks(store, '- 파일 크기는 모두 889 bytes로 같다 [fact op=distinct src=E1 field=size value=1]', 'fact-text-differs');
  // Two of the three it was counted over: true, and not what the marker counts.
  assert.deepEqual(rules(store, '- `evidence/sheet-O18.pdf`와 `evidence/sheet-01B.pdf`의 크기는 같다 [fact op=distinct src=E1 field=size value=1]'), ['note:fact-text-differs@1']);
});

test('what a line writes beside its verified values: fine where the conversation was shown it, a block where it was not or where it takes their place', () => {
  const ls = ['total 176', '-rw-------@ 1 u  staff  24609 Dec 17  2029 paper.jpg', '-rw-------@ 1 u  staff  24612 Dec 17  2029 press.jpg', '-rw-------@ 1 u  staff    321 Dec 21 06:58 register.txt'].join('\n');
  const store = conversation([run('ls -l evidence', ls), run('exiftool -ImageWidth evidence/paper.jpg', 'Image Width                     : 1200\n'), run('echo 4096', '4096\n')], 'evidence/ 가운데 800 바이트를 넘는 것');
  const paper = '[fact src=E1 key=name:paper.jpg field=size value=24609 unit=bytes]';
  // Another row's name and figure, written beside this row's own.
  passes(store, `- \`evidence/paper.jpg\`는 24609 바이트로 \`evidence/register.txt\` 기재값과 일치한다 ${paper}`);
  passes(store, `- paper.jpg는 24609 바이트, press.jpg는 24612 바이트다 ${paper}`);
  // A figure another command of the conversation printed, or the user gave.
  passes(store, `- paper.jpg는 24609 바이트이고 너비는 1200이다 ${paper}`);
  passes(store, `- paper.jpg는 24609 바이트로 기준 800을 넘는다 ${paper}`);
  // A figure nothing showed, or only the conversation's own typing did, was made up.
  blocks(store, `- paper.jpg는 24609 바이트이고 합산 결과는 2785835다 ${paper}`, 'fact-text-differs');
  blocks(store, `- paper.jpg는 24609 바이트이고 너비는 4096이다 ${paper}`, 'fact-text-differs');
  blocks(store, `- paper.jpg는 24609 바이트이고 너비는 120이다 ${paper}`, 'fact-text-differs');
  // In place of the row's own name or figure, it is another value for the fact.
  blocks(store, `- \`press.jpg\`는 24609 바이트다 ${paper}`, 'fact-text-differs');
  blocks(store, `- paper.jpg는 24612 바이트다 ${paper}`, 'fact-text-differs');
});

test('the same marker written again under its id is the same fact; another marker under it is an error', () => {
  const store = conversation([read('transfers.csv', TRANSFERS)]);
  const two = '[fact src=E1 key=id:2 field=amount value=120000 id=F1]';
  passes(store, [`- 2번 이체는 120,000원 ${two}`, `- 요약: 2번 이체 금액은 120,000원이다 ${two}`].join('\n'));
  assert.deepEqual(rules(store, [`- 2번 이체는 120,000원 ${two}`, '- 3번 이체는 45,000원 [fact src=E1 key=id:3 field=amount value=45000 id=F1]'].join('\n')), ['block:marker-id@2']);
});

test('a column name or an identifier in backticks names a thing; it is not a value of the line', () => {
  const store = conversation([run('sqlite3 -header case.db "SELECT COUNT(*) AS null_operator FROM orders WHERE operator IS NULL"', 'null_operator\n0\n')], 'case.db');
  passes(store, '- `operator` 열 NULL 건수: 0건 [fact src=E1 row=1 field=null_operator value=0]');
  passes(store, '- `null_operator`(`sqlite3 -header case.db`로 조회)는 0 [fact src=E1 row=1 field=null_operator value=0]');
  blocks(store, '- `operator` 열 NULL 건수: 3건 [fact src=E1 row=1 field=null_operator value=0]', 'fact-text-differs');
  // Words someone wrote, put in backticks, are still held to the row.
  const chat = conversation([read('room.txt', CHAT)]);
  blocks(chat, '- 오태민: `선급금 500만 원은 금요일에 보내겠습니다` [fact src=E1 row=2 field=sender value=오태민]', 'fact-text-differs');
});

test('a unit on the line is the marker\'s and the evidence\'s', () => {
  const priced = conversation([read('prices.csv', 'id,금액(천원),size\n1,96000,12 kB\n2,5000,3 MB\n'), run('ls -l a.pdf', '-rw-r--r--  1 u  staff  2048 Nov  3 10:00 a.pdf\n')], 'prices.csv a.pdf');
  passes(priced, '- 1번 금액은 96,000천원 [fact src=E1 key=id:1 field=금액(천원) value=96000 unit=천원]');
  passes(priced, '- 1번 크기는 12 kB [fact src=E1 key=id:1 field=size value=12 unit=kB]');
  passes(priced, '- a.pdf는 2048 bytes [fact src=E2 key=name:a.pdf field=size value=2048]');
  blocks(priced, '- 1번 금액은 96,000원 [fact src=E1 key=id:1 field=금액(천원) value=96000]', 'fact-unit');
  blocks(priced, '- 1번 금액은 96,000천원 [fact src=E1 key=id:1 field=금액(천원) value=96000 unit=원]', 'fact-unit');
  blocks(priced, '- 1번 크기는 12 MB [fact src=E1 key=id:1 field=size value=12]', 'fact-unit');
  blocks(priced, '- a.pdf는 2048 KB [fact src=E2 key=name:a.pdf field=size value=2048]', 'fact-unit');
  // Where the evidence states no unit, the marker's own must still be the one on the line.
  const bare = conversation([read('transfers.csv', TRANSFERS)]);
  blocks(bare, '- 2번 이체는 120,000달러 [fact src=E1 key=id:2 field=amount value=120000 unit=원]', 'fact-unit');
  assert.deepEqual(rules(bare, '- 2번 이체는 120,000원 [fact src=E1 key=id:2 field=amount value=120000 unit=원]'), ['note:unit-unverified@1']);
});

test('typed, computed and self-written values are not evidence', () => {
  const store = conversation([
    run('printf "total=96000\\n"', 'total=96000\n'),
    run('python3 -c "print(96000)"', '96000\n'),
    write('summary.csv', 'name,total\nA-2210,96000\n'),
    read('summary.csv', 'name,total\nA-2210,96000\n'),
    run('sqlite3 -header case.db "SELECT 96000 AS paid, id FROM transfers WHERE id = 1"', 'paid|id\n96000|1\n'),
    run('sqlite3 -header case.db "SELECT amount AS paid FROM transfers WHERE id = 1"', 'paid\n96000\n'),
    run('awk -F, \'{s+=$5} END {print s}\' transfers.csv', '657000\n'),
  ], 'case.db와 transfers.csv를 봐 주세요');
  blocks(store, '- 합계 96000 [fact src=E1 row=1 field=line value="total=96000"]', 'evidence-self-input');
  blocks(store, '- 합계 96000 [fact src=E2 row=1 field=line value=96000]', 'evidence-self-input');
  blocks(store, '- A-2210 합계 96000 [fact src=E3 key=name:A-2210 field=total value=96000]', 'evidence-self-input');
  blocks(store, '- 지급액 96000 [fact src=E4 row=1 field=paid value=96000]', 'evidence-self-input');
  passes(store, '- 지급액 96000 [fact src=E5 row=1 field=paid value=96000]');
  // What the conversation's code worked out from a file cannot be recomputed here and is not
  // known to be wrong: it is pointed out, not sent back.
  assert.deepEqual(rules(store, '- 합계 657000 [fact src=E6 row=1 field=line value=657000]'), ['note:evidence-processed@1']);
});

test('a file this conversation\'s own code wrote is not an original, whether the code names it or not', () => {
  const named = conversation([
    run('python3 -c "open(\'ledger.csv\',\'w\').write(\'id,amount\\n1,96000\\n\')"', ''),
    read('ledger.csv', 'id,amount\n1,96000\n'),
  ], 'ledger.csv를 봐 주세요');
  blocks(named, '- 1번은 96000 [fact src=E2 key=id:1 field=amount value=96000]', 'evidence-self-input');
  const script = (code, ask) => conversation([write('build.py', code), run('python3 build.py', 'done\n'), read('found.csv', 'id,amount\n1,96000\n')], ask);
  const cited = '- 1번은 96000 [fact src=E2 key=id:1 field=amount value=96000]';
  blocks(script('rows = [(1, 96000)]\nopen("found.csv", "w").write("id,amount\\n1,96000\\n")\n'), cited, 'evidence-self-input');
  // The script computes the name: a file nobody had named before it ran is taken for its output.
  blocks(script('import sys\nname = "found" + ".csv"\nopen(name, "w").write("id,amount\\n1,96000\\n")\n'), cited, 'evidence-self-input');
  // Code that works the figure out of another file wrote it: pointed out, not sent back.
  assert.deepEqual(rules(script('import csv\nrows = list(csv.reader(open("raw.csv")))\nopen("found.csv", "w").write(make(rows))\n'), cited), ['note:evidence-processed@1']);
  // A file the user named is what the user gave, and a tool that was already there is not ours.
  passes(script('import sys\nname = sys.argv[1]\nopen(name, "w").write("x")\n', 'found.csv를 봐 주세요'), cited);
  passes(conversation([run('python3 tools/list.py', 'done\n'), read('found.csv', 'id,amount\n1,96000\n')]), cited);
});

test('evidence that failed, was replaced or came before an edit cannot be cited', () => {
  const store = conversation([
    run('sqlite3 case.db "SELECT COUNT(*) FROM transfer"', 'Error: no such table: transfer\n', 1),
    read('notes.txt', 'line one 12\n'),
    write('notes.txt', 'line one 99\n'),
    run('sqlite3 case.db "SELECT COUNT(*) FROM transfers"', '48\n'),
    run('sqlite3 case.db "SELECT COUNT(*) FROM transfers"', '50\n'),
  ], 'case.db와 notes.txt');
  blocks(store, '- 0건 [fact src=E1 row=1 field=c1 value=0]', 'evidence-failed');
  blocks(store, '- 값은 12 [fact src=E2 row=1 field=line has="12"]', 'evidence-stale');
  blocks(store, '- 48건 [fact src=E3 row=1 field=c1 value=48]', 'evidence-stale');
  passes(store, '- 50건 [fact src=E4 row=1 field=c1 value=50]');
  blocks(store, '- 50건 [fact src=E9 row=1 field=c1 value=50]', 'evidence-unknown');
  blocks(store, '- 50건 [fact src=E4-0000 row=1 field=c1 value=50]', 'evidence-id-check');
  passes(store, `- 50건 [fact src=E4-${store.items[3].hash} row=1 field=c1 value=50]`);
});

test('a search that found nothing is evidence of nothing found, for that search only', () => {
  const store = conversation([
    run('grep -n 선급금 ops.txt', '', 1),
    run('grep -n 선급금 room.txt', '2:2026년 11월 3일 오후 12:07, 오태민 : 선급금 300만 원은 금요일에 보내겠습니다\n4:2026년 11월 4일 오전 9:00, 박도현 : 선급금 영수증 부탁드립니다\n'),
    run('grep -n -i "선급금\\|계약금" ops.txt', '', 1),
    run('grep -n 선급금 room.txt | head -1', '2:2026년 11월 3일 오후 12:07, 오태민 : 선급금 300만 원은 금요일에 보내겠습니다\n'),
  ], 'ops.txt room.txt');
  passes(store, "- ops.txt에는 '선급금'이 없다 [fact op=absence src=E1 where=\"line~선급금\"]");
  // The search word was 선급금; the line says another word is absent.
  blocks(store, "- ops.txt에는 '계약금'이 없다 [fact op=absence src=E1 where=\"line~선급금\"]", 'fact-text-differs');
  // The marker must say what the search was narrowed to.
  blocks(store, '- ops.txt에는 관련 줄이 없다 [fact op=absence src=E1 where="line~입금"]', 'fact-scope');
  passes(store, "- room.txt의 '선급금' 줄은 2건 [fact op=count src=E2 where=\"line~선급금\" value=2]");
  blocks(store, '- room.txt의 메시지는 2건 [fact op=count src=E2 value=2]', 'fact-scope');
  // A pattern that is not a fixed string cannot be restated, and a cut list is not the whole.
  blocks(store, "- ops.txt에는 '선급금'이 없다 [fact op=absence src=E3 where=\"line~선급금\"]", 'fact-scope');
  blocks(store, "- room.txt의 '선급금' 줄은 1건 [fact op=count src=E4 where=\"line~선급금\" value=1]", 'fact-scope');
});

test('a narrowed query supports a whole only when the marker repeats the condition', () => {
  const store = conversation([
    run('sqlite3 -header case.db "SELECT id, amount FROM transfers WHERE from_acct = \'A-2210\'"', 'id|amount\n1|96000\n2|120000\n4|96000\n'),
    run('sqlite3 -header case.db "SELECT id, amount FROM transfers ORDER BY amount DESC LIMIT 2"', 'id|amount\n5|300000\n2|120000\n'),
    run('sqlite3 -header case.db "SELECT id, amount FROM transfers" | head -3', 'id|amount\n1|96000\n2|120000\n'),
    run('sqlite3 -header case.db "SELECT id FROM transfers WHERE amount > 100000 OR memo = \'x\'"', 'id\n2\n5\n'),
  ], 'case.db');
  passes(store, '- A-2210에서 나간 이체는 3건 [fact op=count src=E1 where="from_acct=A-2210" value=3]');
  blocks(store, '- 이체는 3건 [fact op=count src=E1 value=3]', 'fact-scope');
  // A cell of a narrowed result may be quoted, but not as a statement about everything.
  passes(store, '- 2번 이체는 120,000원 [fact src=E1 key=id:2 field=amount value=120000]');
  blocks(store, '- 전체 이체 가운데 2번은 120,000원 [fact src=E1 key=id:2 field=amount value=120000]', 'fact-scope');
  passes(store, '- A-2210의 전체 이체 가운데 2번은 120,000원 [fact src=E1 key=id:2 field=amount where="from_acct=A-2210" value=120000]');
  blocks(store, '- 이체는 2건 [fact op=count src=E2 value=2]', 'fact-scope');
  blocks(store, '- 이체는 2건 [fact op=count src=E3 value=2]', 'fact-scope');
  blocks(store, '- 해당 이체는 2건 [fact op=count src=E4 where="amount>100000" value=2]', 'fact-scope');
});

test('a condition is the same condition however its column is written', () => {
  const store = conversation([
    run('sqlite3 -header -csv case.db "SELECT id, \\"recorded(L)\\" FROM tank WHERE \\"recorded(L)\\" >= 142326 ORDER BY id"', 'id,recorded(L)\n3,142326\n7,150000\n9,188210\n'),
    run('sqlite3 -header -csv case.db "SELECT t.id, t.amount FROM transfers t WHERE t.from_acct = \'A-2210\' AND [amount] > 90000"', 'id,amount\n1,96000\n2,120000\n4,96000\n'),
  ], 'case.db');
  passes(store, '- 관측치 142326 이상인 행: 3 [fact src=E1 op=count where="recorded(L)>=142326" value=3]');
  passes(store, '- 관측치 142326 이상인 행: 3 [fact src=E1 op=count where="\\"recorded(L)\\" >= 142326" value=3]');
  passes(store, '- A-2210에서 나간 90,000원 초과 이체는 3건 [fact op=count src=E2 where="from_acct=A-2210" where="amount>90000" value=3]');
  blocks(store, '- 관측치 150000 이상인 행: 3 [fact src=E1 op=count where="recorded(L)>=150000" value=3]', 'fact-scope');
  blocks(store, '- 행은 3개다 [fact src=E1 op=count value=3]', 'fact-scope');
});

test('real command shapes: several queries, labels, aligned columns, frames, CRLF', () => {
  const column = ['\'---Q1---\'', '----------', '---Q1---  ', 'cnt', '---', '48 ', '\'---Q2---\'', '----------', '---Q2---  ',
    'from_acct  total ', '---------  ------', 'A-2210     312000', 'C-3300      45000'].join('\r\n');
  const box = ['╭────┬────────╮', '│ id │ amount │', '╞════╪════════╡', '│ 1  │ 96000  │', '│ 2  │ 120000 │', '╰────┴────────╯'].join('\n');
  const store = conversation([
    run('sqlite3 -header -column case.db "SELECT \'---Q1---\'; SELECT COUNT(*) AS cnt FROM transfers; SELECT \'---Q2---\'; SELECT from_acct, SUM(amount) AS total FROM transfers GROUP BY from_acct;"', column),
    run('sqlite3 case.db "SELECT COUNT(*) FROM transfers"\necho "=== Q2 ==="\nsqlite3 case.db "SELECT id, amount FROM transfers WHERE id < 3"', '48\n=== Q2 ===\n1|96000\n2|120000\n'),
    run('sqlite3 -box case.db "SELECT id, amount FROM transfers WHERE id < 3"', box),
  ], 'case.db');
  passes(store, [
    '- 이체 건수 48 [fact src=E1.1 row=1 field=cnt value=48]',
    '- C-3300 합계 45,000 [fact src=E1.2 key=from_acct:C-3300 field=total value=45000]',
    '- 이체 건수 48 [fact src=E2.1 row=1 field=c1 value=48]',
    '- 2번 이체 120,000 [fact src=E2.2 row=2 field=c2 value=120000]',
    '- 2번 이체 120,000 [fact src=E3 key=id:2 field=amount value=120000]',
  ].join('\n'));
  blocks(store, '- C-3300 합계 54,000 [fact src=E1.2 key=from_acct:C-3300 field=total value=54000]', 'fact-mismatch');
});

test('a table is checked row by row under one marker', () => {
  const store = conversation([run('sqlite3 -header case.db "SELECT id, to_acct, amount FROM transfers WHERE from_acct = \'A-2210\'"', 'id|to_acct|amount\n1|B-7001|96000\n2|B-7002|120000\n4|B-7001|96000\n')], 'case.db');
  const table = (third) => ['[fact-table src=E1 cols=id,to_acct,amount]', '', '| 번호 | 수취 | 금액 |', '|---|---|---|', '| 1 | `B-7001` | 96,000 |', '| 2 | `B-7002` | 120,000 |', third].join('\n');
  passes(store, table('| 4 | `B-7001` | 96,000 |'));
  assert.deepEqual(rules(store, table('| 4 | `B-7002` | 96,000 |')), ['block:fact-mismatch@7']);
  assert.deepEqual(rules(store, table('')), ['block:fact-table-rows@1']);
});

test('figures are combined only from facts that passed', () => {
  const store = conversation([read('transfers.csv', TRANSFERS)]);
  passes(store, [
    '- A-2210 이체 3건 [fact op=count src=E1 where="from_acct=A-2210" value=3 id=F1]',
    '- 전체 5건 [fact op=count src=E1 value=5 id=F2]',
    '- 비율 60% [fact op=ratio of=F1,F2 unit=% value=60]',
    '- 차이 2건 [fact op=diff of=F2,F1 value=2]',
  ].join('\n'));
  assert.deepEqual(rules(store, [
    '- A-2210 이체 4건 [fact op=count src=E1 where="from_acct=A-2210" value=4 id=F1]',
    '- 전체 5건 [fact op=count src=E1 value=5 id=F2]',
    '- 비율 80% [fact op=ratio of=F1,F2 unit=% value=80]',
  ].join('\n')), ['block:fact-mismatch@1', 'block:fact-reference@3']);
});

test('a marker that cannot be read is an error, not a pass', () => {
  const store = conversation([read('transfers.csv', TRANSFERS)]);
  blocks(store, '- 이체는 5건 [fact op=count src=E1 value=5건]', 'marker-number');
  blocks(store, '- 이체는 5건 [fact op=tally src=E1 value=5]', 'marker-op');
  blocks(store, '- 이체는 5건 [fact op=count value=5]', 'marker-no-source');
  blocks(store, '- 이체는 5건 [fact op=count src=E1 value="5]', 'marker-format');
});

test('a conclusion is held to what its kind of evidence can show', () => {
  const same = conversation([run('shasum -a 256 a.pdf b.pdf', `${'ab12'.repeat(16)}  a.pdf\n${'ab12'.repeat(16)}  b.pdf\n`)], 'a.pdf b.pdf');
  passes(same, '두 파일은 바이트 단위로 동일하다.');
  assert.deepEqual(rules(same, '따라서 a.pdf는 조작되지 않았다.'), ['block:verdict-overreach@1']);
  assert.deepEqual(rules(same, '따라서 a.pdf는 원본이다.'), ['block:verdict-overreach@1']);
  assert.deepEqual(rules(same, '이 PDF는 수정되었다.'), ['block:verdict-overreach@1']);
  passes(same, '해시가 같다는 것만으로 원본인지는 알 수 없다.');
  // A line about a name or a size is not a verdict on the files, and one that sets a property
  // against another weighs them.
  passes(same, '두 파일의 이름은 다르다.');
  passes(same, '두 파일은 이름은 다르지만 내용은 같다.');
  const differs = conversation([run('shasum -a 256 a.pdf b.pdf', `${'ab12'.repeat(16)}  a.pdf\n${'cd34'.repeat(16)}  b.pdf\n`)], 'a.pdf b.pdf');
  passes(differs, '두 파일의 내용은 다르다.');
  passes(differs, 'b.pdf는 수정된 문서일 가능성이 있다.');
  assert.deepEqual(rules(differs, 'b.pdf는 조작된 문서다.'), ['block:verdict-overreach@1']);
  assert.deepEqual(rules(differs, '두 파일은 동일하다.'), ['block:verdict-overreach@1']);
  passes(differs, '두 파일의 크기는 같다. 해시는 다르다.');
  passes(differs, '두 문서는 쪽수가 같다.');
  passes(differs, '두 파일은 파일당 642바이트로 길이가 같다.');
  passes(differs, 'Both files are the same length, 642 bytes each.');
  const meta = conversation([run('exiftool photo.jpg', 'File Name                       : photo.jpg\nSoftware                        : Adobe Photoshop 25.0\nModify Date                     : 2026:11:03 10:00:00\n')], 'photo.jpg');
  passes(meta, '사진은 편집된 것일 수 있다.');
  // A recorded change does show the file was changed; it does not show tampering.
  passes(meta, '사진은 촬영 뒤 수정되었다.');
  assert.deepEqual(rules(meta, '사진은 조작되었다.'), ['block:verdict-overreach@1']);
  const nothing = conversation([read('notes.txt', 'hello\n')], '이 사진이 합성인지 봐 주세요');
  assert.deepEqual(rules(nothing, '이 사진은 합성 이미지일 가능성이 있다.'), ['block:verdict-overreach@1']);
  passes(nothing, '합성 여부는 판단할 수 없다.');
  // Where nothing is being examined, the same words report one's own work.
  const coding = conversation([read('README.md', '# title\n')], 'README를 고쳐 주세요');
  passes(coding, '수정된 문서는 README.md이고, 두 파일의 내용은 동일하게 유지했다. The file was edited.');
  passes(nothing, '두 함수의 동작은 동일하고 테스트 기준도 모두 동일함.');
});
