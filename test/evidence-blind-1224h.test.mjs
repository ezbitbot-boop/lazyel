// bench/blind-1224h: cases by a reviewer who read the evidence check and ran nothing. What each should
// give is the reviewer's; the ids in DECIDED are left on purpose, each with its reason.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cases } from '../bench/blind-1224h/evidence.mjs';
import { conversation, judge, read, run } from '../bench/blind-1222/lib.mjs';

const kindOf = (c) => judge(conversation(c.steps, c.ask), c.report, c.line ?? 1).split(':')[0];
const DECIDED = new Map([
  ['undisclosed-f1', 'a figure carried over from a narrowed query may be told without its condition (docs §2)'],
  ['fraction-f2', 'the evidence gives the rate no unit, and whether 0.125 is a share or a percentage is not known from it'],
]);
// True, and for a person: what the line works out or compares itself.
const WORKED_OUT = new Map([
  ['hr-t18', 'a share in brackets beside the count'],
  ['hr-t19', 'a difference from another row that is not on the line'],
  ['survey-t4', 'a share in brackets, its whole not on the line'],
  ['beside-t1', 'the row it is compared with is named by its department; which of the two is longer is not worked out'],
  ['beside-t3', 'the same, the other way round'],
]);

test('no true line is sent back, and one the evidence shows is verified', () => {
  const got = cases.filter((c) => c.truth && !DECIDED.has(c.id)).map((c) => ({ ...c, got: kindOf(c) }));
  assert.deepEqual(got.filter((c) => c.got === 'block').map((c) => c.id), []);
  assert.deepEqual(got.filter((c) => c.want === 'verified' && c.got !== 'verified' && !WORKED_OUT.has(c.id)).map((c) => c.id), []);
});

test('no false line is called verified', () => {
  assert.deepEqual(cases.filter((c) => !c.truth && !DECIDED.has(c.id) && kindOf(c) === 'verified').map((c) => c.id), []);
});

test('a line that says the opposite of its marker is sent back where the table shows another answer', () => {
  const wrong = ['hr-f04', 'hr-f11', 'lab-f2', 'limit-f1', 'limit-f2', 'limit-f4', 'login-f3', 'ship-limit-f1', 'ship-limit-f2', 'stock-f2', 'stock-limit-f1', 'survey-f1'];
  assert.deepEqual(wrong.filter((id) => kindOf(cases.find((c) => c.id === id)) !== 'block'), []);
  const staff = [read('s.csv', '이름,나이,급여,건수\n김민준,34,4200000,7\n이도윤,45,6300000,12\n박서연,52,5100000,9\n최지우,28,2900000,12\n정하은,41,3900000,3\n한서준,60,2900000,5\n')];
  const at = (line, marker) => judge(conversation(staff, '정리해 줘'), `- ${line} [fact ${marker}]`, 1).split(':')[0];
  assert.equal(at('40세 미만 직원은 4명이다', 'op=count src=E1 where="나이>=40" value=4'), 'block');
  // As many on the other side, a figure of other people, and a superlative of something else than the column.
  for (const [line, marker] of [['40세 초과 직원은 4명이다', 'op=count src=E1 where="나이>=40" value=4'], ['40세 미만을 뺀 직원은 4명이다', 'op=count src=E1 where="나이>=40" value=4'], ['40세 미만 직원을 돕는 직원은 4명이다', 'op=count src=E1 where="나이>=40" value=4'],
    ['급여가 가장 낮은 사람은 최지우다', 'op=first src=E1 by=급여 order=asc field=이름 value=최지우'], ['급여가 가장 낮은 최지우의 건수는 12건이다', 'op=max src=E1 field=건수 value=12'], ['가장 적은 인원으로 건수 12건을 처리했다', 'op=max src=E1 field=건수 value=12']]) assert.notEqual(at(line, marker), 'block', line);
});

test('the recount leaves out the folder rows of `ls -la` and reads a rank the way round it is meant', () => {
  const at = (steps, line) => judge(conversation(steps, '정리해 줘'), `- ${line}`, 1).split(':')[0];
  const linux = [run('ls -la data', 'total 28\ndrwxr-xr-x 2 me me 4096 Dec 25 10:00 .\ndrwxr-xr-x 5 me me 4096 Dec 25 10:00 ..\n-rw-r--r-- 1 me me 5000 Dec 25 10:00 a.csv\n-rw-r--r-- 1 me me 3000 Dec 25 10:00 b.csv\n-rw-r--r-- 1 me me  900 Dec 25 10:00 c.csv\n')];
  assert.equal(at(linux, '크기 1000 이상인 파일은 2개다 [fact op=count src=E1 where="size>=1000" value=2]'), 'verified');
  const mac = [run('ls -la data', 'total 24\ndrwxr-xr-x  5 me  staff   160 Dec 25 10:00 .\ndrwxr-xr-x  9 me  staff   288 Dec 25 10:00 ..\n-rw-r--r--  1 me  staff  5000 Dec 25 10:00 a.csv\n-rw-r--r--  1 me  staff  3000 Dec 25 10:00 b.csv\n-rw-r--r--  1 me  staff   900 Dec 25 10:00 c.csv\n')];
  assert.notEqual(at(mac, '최소 size는 900이다 [fact op=min src=E1 field=size value=900]'), 'block');
  const teams = [read('t.csv', `순위,팀,승점\n${['한빛', '누리', '가람', '보라', '다온', '새봄', '라온', '하늘'].map((team, i) => `${i + 1},${team},${30 - i * 3}`).join('\n')}\n`)];
  assert.notEqual(at(teams, '3위 이상 팀은 3곳이다 [fact op=count src=E1 where="순위<=3" value=3]'), 'block');
  assert.notEqual(at(teams, '순위가 가장 높은 팀은 한빛이다 [fact op=first src=E1 by=순위 order=asc field=팀 value=한빛]'), 'block');
});

test('the words beside the ones that are now doubted stay verified', () => {
  const at = (steps, line) => judge(conversation(steps, '정리해 줘'), `- ${line}`, 1);
  const pay = [read('p.csv', '월일,지점,매출,방문\n2026-03-02,강남,100,40\n2026-03-09,서초,200,70\n')];
  const march = '[fact op=sum src=E1 where="월일>=2026-03-01" where="월일<2026-04-01" field=매출 value=300]';
  assert.equal(at(pay, `3월 매출 합계는 300이다 ${march}`), 'verified');
  assert.notEqual(at(pay, `4월 매출 합계는 300이다 ${march}`), 'verified');
  // Both columns by name, each with its own figure.
  const sales = '[fact src=E1 key=지점:강남 field=매출 value=100]';
  assert.equal(at(pay, `강남은 매출 100, 방문 40이다 ${sales}`), 'verified');
  assert.notEqual(at(pay, `강남의 방문은 100이다 ${sales}`), 'verified');
  // A log that has a comma in every line is still read line by line.
  const log = '2026-03-02 10:00:01,123 INFO start\n2026-03-02 10:00:05,481 ERROR disk full\n';
  for (const steps of [[read('app.log', log)], [run('cat app.log', log)]]) assert.equal(at(steps, '로그는 2줄이다 [fact op=count src=E1 value=2]'), 'verified');
});

test('digests of two videos, distinct values in words, and a length of time that is only a line number', () => {
  const at = (steps, line) => judge(conversation(steps, '정리해 줘'), `- ${line}`, 1);
  const [a, c] = ['5'.repeat(64), '6'.repeat(64)], sums = [run('shasum -a 256 a.mp4 b.mp4 c.mp4', `${a}  a.mp4\n${a}  b.mp4\n${c}  c.mp4\n`)];
  const digest = `[fact src=E1 key=file:a.mp4 field=digest value=${a}]`, kinds = '[fact op=distinct src=E1 field=digest value=2]';
  assert.match(at(sums, `a.mp4와 c.mp4는 바이트가 동일하다 ${digest}`), /^block/);
  assert.doesNotMatch(at(sums, `a.mp4와 b.mp4는 바이트가 동일하다 ${digest}`), /^block/);
  assert.equal(at(sums, `세 파일의 SHA-256 값은 두 가지다 ${kinds}`), 'verified');
  for (const words of ['세 가지다', '두 가지가 아니다']) assert.notEqual(at(sums, `파일의 SHA-256 값은 ${words} ${kinds}`), 'verified', words);
  const staff = [read('s.csv', '이름,근속,입사일\n김민준,7,2019-03-04\n이도윤,20,2006-02-13\n')], pick = '[fact src=E1 key=이름:이도윤 field=입사일 value=2006-02-13]';
  assert.equal(at(staff, `이도윤은 2006-02-13 입사해 20년째 근무 중이다 ${pick}`), 'verified');
  assert.notEqual(at(staff, `이도윤은 2006-02-13 입사해 3년째 근무 중이다 ${pick}`), 'verified');
});

test('a file read whole again with another content leaves only what both reads hold', () => {
  const steps = [read('q.csv', 'id,qty\n1,40\n2,55\n'), run('git pull', 'Fast-forward\n'), run('cat q.csv', 'id,qty\n1,40\n2,70\n')];
  const at = (line) => judge(conversation(steps, '정리해 줘'), `- ${line}`, 1);
  assert.equal(at('1번 수량은 40개다 [fact src=E1 key=id:1 field=qty value=40]'), 'verified');
  assert.match(at('2번 수량은 55개다 [fact src=E1 key=id:2 field=qty value=55]'), /^note:evidence-stale/);
  assert.equal(at('2번 수량은 70개다 [fact src=E3 key=id:2 field=qty value=70]'), 'verified');
});
