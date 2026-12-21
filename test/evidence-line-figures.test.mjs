// The words around a marker's value (docs/evidence-markers.md §4.5): the line states the value
// itself, as people write it, or it is sent back.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

const FILES = {
  'stock.csv': ['shelf,reported,listed,n_diff,reported_won,listed_won,won_diff',
    '가동,41,40,1,574736,583456,-8720', '나동,40,40,0,571097,571097,0'].join('\n'),
  'servers.csv': ['name,visits,fail,empty', '서버A,896,150,0', '서버B,511,235,7'].join('\n'),
  'photos.csv': ['id,who,amount,soft,taken', '1,가온,1200000,Linocut 23.5,2034:07:15 00:09:41+09:00', '2,나래,900000,Linocut 23.6,2034:07:14 18:17:53+02:00',
    '3,가온,3000000,Linocut 23.5,2034:07:14 10:00:00', '4,다온,5000000,Brush,2034:07:14 11:20:00', '5,가온,8000000,528x332,2034:07:14 13:00:00'].join('\n'),
};
const rows = [{ step_index: 1, type: 'USER_INPUT', content: '자료를 정리해 줘' }];
for (const [i, [file, content]] of Object.entries(FILES).entries()) {
  rows.push({ step_index: 2 * i + 2, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'view_file', args: { AbsolutePath: `/ws/${file}` } }] },
    { step_index: 2 * i + 3, type: 'GENERIC', status: 'DONE', content });
}
const store = evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace: '/ws' });
const last = (report) => evidenceFindings({ store, report }).findings.filter((f) => f.line === report.split('\n').length).map((f) => `${f.block ? 'block' : 'note'}:${f.rule}`);
const passes = (...lines) => { for (const line of lines) assert.deepEqual(last(line), [], line); };
const blocks = (...lines) => { for (const line of lines) assert.deepEqual(last(line), ['block:fact-text-differs'], line); };

const stock = (shelf, field, value) => `[fact src=stock.csv key=shelf:${shelf} field=${field} value=${value}]`;
const server = (field, value) => `[fact src=servers.csv key=name:서버A field=${field} value=${value}]`;
const photo = (id, field, value) => `[fact src=photos.csv key=id:${id} field=${field} value="${value}"]`;

test('another cell of the chosen row does not stand in for the figure the marker verified', () => {
  blocks(
    `- 서버A 실패는 896건이다 ${server('fail', 150)}`,
    `- 서버A의 빈 값은 150건이다 ${server('empty', 0)}`,
    '- 빈 값: 2건 [fact src=servers.csv row=2 field=empty value=0]',
    `- 가동 차이: 40건 ${stock('가동', 'n_diff', 1)}`,
    '- 보낸 사람은 5명이다 [fact op=distinct src=photos.csv field=who value=3]',
  );
  passes(
    `- 서버A 실패는 150건으로 전체 접속 896건의 16.7%다 ${server('fail', 150)}`,
    `- 서버A의 빈 값은 없다(접속 896건) ${server('empty', 0)}`,
    `- 나동은 두 대장이 40건으로 일치한다 ${stock('나동', 'n_diff', 0)}`,
    `- 가동은 신고가 한 건 많다(41건, 40건) ${stock('가동', 'n_diff', 1)}`,
    '- 이체 5건의 보낸 사람은 세 명이다 [fact op=distinct src=photos.csv field=who value=3]',
    '- 가온이 보낸 3건은 모두 같은 이름이다 [fact op=distinct src=photos.csv field=who where="who=가온" value=1]',
  );
});

test('a difference may be written as its size, on the side it fell', () => {
  passes(
    `- 가동 금액은 신고가 8,720원 적다 ${stock('가동', 'won_diff', -8720)}`,
    `- 가동 금액 차이는 8,720원이다 ${stock('가동', 'won_diff', -8720)}`,
  );
  blocks(`- 가동 금액은 신고가 8,720원 많다 ${stock('가동', 'won_diff', -8720)}`);
});

test('a subtraction written out comes out', () => {
  passes(
    `- 가동 차이 1건(신고 41건 − 내역 40건) ${stock('가동', 'n_diff', 1)}`,
    `- 가동 차이(신고 41건 − 내역 40건): 1건 ${stock('가동', 'n_diff', 1)}`,
    `- 가동 차이: -8,720원(신고 574,736원 − 내역 583,456원) ${stock('가동', 'won_diff', -8720)}`,
    `- 가동은 신고 41건, 내역 40건으로 1건 차이가 난다 ${stock('가동', 'n_diff', 1)}`,
    `- 가동 신고 금액(574,736원)이 내역 금액(583,456원)보다 8,720원 적다 ${stock('가동', 'won_diff', -8720)}`,
    // Compared with something else than the figure before it.
    `- 가동 41건, 나동 40건으로 지난 조사보다 1건 많다 ${stock('가동', 'n_diff', 1)}`,
  );
  blocks(
    `- 가동 차이(신고 41건 − 내역 41건): 1건 ${stock('가동', 'n_diff', 1)}`,
    `- 가동은 신고 41건, 내역 41건으로 1건 차이가 난다 ${stock('가동', 'n_diff', 1)}`,
    `- 가동 신고 금액(574,736원)이 내역 금액(574,736원)보다 8,720원 적다 ${stock('가동', 'won_diff', -8720)}`,
  );
});

test('one more than a verified figure is not worked out from it, and a count is no ratio', () => {
  const both = `${stock('나동', 'n_diff', 0)} ${stock('가동', 'n_diff', 1)}`;
  blocks(
    `- 나동 금액은 571,098원, 차이는 0건이고 가동 차이는 1건이다 ${both}`,
    `- 서버A 실패는 150건, 빈 값은 5.97건이다 ${server('fail', 150)}`,
  );
  passes(`- 서버A 실패 150건은 접속 896건의 16.7%이고, 실패 한 건당 접속은 평균 5.97건이다 ${server('fail', 150)}`);
});

test('a value of words and digits is that value to the digit, in a code span too', () => {
  passes(
    `- 1번 프로그램은 Linocut 23.5로 기록됐다 ${photo(1, 'soft', 'Linocut 23.5')}`,
    `- 1번은 \`Linocut 23.5\`, 2번은 \`Linocut 23.6\`이다 ${photo(1, 'soft', 'Linocut 23.5')} ${photo(2, 'soft', 'Linocut 23.6')}`,
    `- 크기: 가로 528, 세로 332 ${photo(5, 'soft', '528x332')}`,
    `- 크기: 528×332 ${photo(5, 'soft', '528x332')}`,
    `- 5번 이체: \`8,000,000원\` ${photo(5, 'amount', 8000000)}`,
  );
  blocks(
    `- 1번 프로그램은 \`Linocut 24\`다 ${photo(1, 'soft', 'Linocut 23.5')}`,
    `- 1번 프로그램은 Linocut 17.02로 기록됐다 ${photo(1, 'soft', 'Linocut 23.5')}`,
    `- 크기: 640x332 ${photo(5, 'soft', '528x332')}`,
    `- 5번 이체: \`8,000,001원\` ${photo(5, 'amount', 8000000)}`,
  );
});

test('a limit on the line is the limit the evidence was counted by', () => {
  const count = '[fact op=count src=photos.csv where="amount>=3000000" value=3]';
  passes(`- 300만 원 이상 이체는 3건이다 ${count}`, `- 3,000,000원 이상 이체는 세 건이다 ${count}`);
  blocks(`- 500만 원 이상 이체는 3건이다 ${count}`);
});

test('EXIF times and times with their zone are taken as times', () => {
  const taken = ['00:09:41+09:00', '18:17:53+02:00', '10:00:00', '11:20:00']
    .map((time, i) => `- ${i + 1}번 [fact src=photos.csv key=id:${i + 1} field=taken value="2034:07:1${i ? 4 : 5} ${time}" id=F${i + 1}]`).join('\n');
  const says = (line) => `${taken}\n${line}`;
  passes(
    says('- 두 촬영의 차이는 4,092초다 [fact op=diff of=F2,F1 unit=s value=4092]'),
    says('- 두 촬영은 1시간 8분 12초 차이다 [fact op=diff of=F2,F1 unit=s value=4092]'),
    says('- 두 촬영은 1시간 20분 간격이다 [fact op=diff of=F4,F3 unit=min value=80]'),
    `- 3번 촬영: 2034년 7월 14일 10:00 ${photo(3, 'taken', '2034:07:14 10:00:00')}`,
  );
  blocks(
    says('- 두 촬영은 1시간 30분 간격이다 [fact op=diff of=F4,F3 unit=min value=80]'),
    `- 3번 촬영: \`2034:07:14 11:00:00\` ${photo(3, 'taken', '2034:07:14 10:00:00')}`,
  );
  // One time with a zone and one without are not on one clock.
  assert.deepEqual(last(says('- 두 촬영의 차이는 9초다 [fact op=diff of=F3,F1 unit=s value=9]')), ['note:fact-undecidable']);
});
