import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { context, sandbox } from '../fixtures/kit.mjs';
import { taskScopeIssue } from '../lib/work-scope.mjs';
import { coverAudit } from '../lib/guards/cover.mjs';
import { assessQuality } from '../lib/quality.mjs';

const scope = request => taskScopeIssue('src/a.js만 고쳐 줘. ' + request, ['src/a.js', 'test/a.test.js']);
for (const request of [
  '테스트 코드를 추가해 줘', '테스트 하나 추가', '테스트 케이스를 작성', '시험도 새로 만들어 줘',
  '테스트를 두세개 작성해', 'Write some tests', 'Add a test case', 'Include two smoke tests',
  'Create boundary tests for parsing', 'Write a small regression test.',
]) test('scope allows ' + request, () => assert.equal(scope(request), null));

test('scope still excludes tests when only their metadata was requested', () => {
  for (const request of ['테스트 개수 추가', '시험 결과를 작성', '테스트 보고서 작성', 'Write a test summary',
    'Add test counts', 'Include the test results', 'Do not add tests']) {
    assert.match(scope(request), /test\/a\.test\.js/, request);
  }
  assert.match(taskScopeIssue('Fix only src/a.js. Write some tests', ['src/b.js']), /src\/b\.js/);
});

const missing = (source, text) => coverAudit(source, [{file:'out.md', text}])
  .filter(item => !item.found).map(item => [item.line, item.key]);
const table = '|분류|항목|값|\n|---|---|---|\n|문구|연필|3|\n';
for (const row of [
  '| | 소계 | 12 |', '| | | 1,200 |', '||**Subtotal**|7|', '| | Total | 100 |', '| |Grand Total|9|',
  '||2026-12-28||', '| | | 5% |', '| |N/A| |', '||-42| |', '||₩3,000||', '||누계|8|',
]) test('cover ignores summary row ' + row, () => assert.deepEqual(missing(table + row, '문구'), []));

test('cover still requires a named continuation', () => {
  assert.deepEqual(missing(table + '| | 지우개 | 2 |', '문구'), [[4, '지우개']]);
});

for (const fence of ['```', '~~~', '````md', '~~~json', '  ```js', '- ```', '1. ~~~', '* ```py', '   ~~~~', '+ ~~~txt']) {
  test('cover reads items after a commented fence ' + fence, () => {
    const source = ['- 서버', '<!-- 보류', fence, '- 예시', '-->', '- 백업'].join('\n');
    assert.deepEqual(missing(source, '서버'), [[6, '백업']]);
  });
}
test('cover still reads items after a fenced comment opener', () => {
  const source = '- 서버\n```html\n<!--\n```\n- 백업\n<!-- 설명 -->';
  assert.deepEqual(missing(source, '서버'), [[5, '백업']]);
});

function report(t, source, artifact) {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'source.md'), source);
  writeFileSync(join(box.workspace, 'out.md'), artifact);
  return assessQuality(context(box), 'report', {source:'source.md', artifact:'out.md'});
}

for (const item of [
  '- [ ] 로그인 구현', '+ [ ] **배포**', '* [ ] 계정 확인', '1. [ ] 점검', '2) [ ] 문서 작성',
  '  - [ ] 초기화', '- [ ] 주문 2건 승인', '- [ ] `build` 실행', '- [ ] Close issue.', '- [ ] 배송\n- 결제',
]) test('quality accepts completion of ' + item, t => {
  const result = report(t, item, item.replace('[ ]', '[x]'));
  assert.equal(result.ok, true);
});

test('quality catches reopening a completed task', t => {
  assert.equal(report(t, '- [x] 로그인 구현', '- [ ] 로그인 구현').checks.missing, 1);
});

for (const [source, single] of [
  ['- 서버 점검\n- 서버 점검', '서버 점검'], ['* **검토**\n+ 검토', '검토'],
  ['1. 배포\n2. 배포', '배포'], ['- 캐시\n- 캐시\n- 캐시', '캐시'],
  ['- 접수\n\n* 접수', '접수'], ['- `npm`\n- npm', 'npm'],
  ['- 입력.\n- 입력', '입력'], ['- 장비   변경\n- 장비 변경', '장비 변경'],
  ['- [ ] 문의\n- [ ] 문의', '- [ ] 문의'], ['|구분|값|\n|---|---|\n|서버|정상|\n|서버|정상|', '|서버|정상|'],
]) test('quality accepts one mention of ' + single, t => assert.equal(report(t, source, single).ok, true));

test('quality requires both numbered facts', t => {
  assert.equal(report(t, '- 배송 2건\n- 배송 2건', '- 배송 2건').checks.missing, 1);
});

for (const [original, folded] of [
  ['（국내）', '(국내)'], ['12％', '12%'], ['12㎏', '12kg'], ['①', '1'], ['ＡＢＣ', 'ABC'],
  ['비용：무료', '비용:무료'], ['㈜가람', '(주)가람'], ['Ⅳ장', 'IV장'], ['ﬁle', 'file'], ['ｶﾀｶﾅ', 'カタカナ'],
]) test('quality folds ' + original, t => assert.equal(report(t, '- ' + original, '- ' + folded).ok, true));

test('quality keeps exponents, subscripts and fractions distinct', t => {
  for (const [source, artifact] of [['10²','102'], ['CO₂','CO2'], ['½','1⁄2'], ['3㎥','3m3']]) {
    assert.equal(report(t, '- ' + source, '- ' + artifact).checks.missing, 1, source);
  }
});

for (const row of [
  '| | 완료 |', '||진행 중|', '| | |보류|', '||대기||', '| | **미완료** |', '| |취소|',
  '||Done|', '||PENDING|', '| | In progress | |', '||Blocked|', '||Completed|', '||진행중|',
]) test('cover ignores lone status ' + row, () => {
  assert.deepEqual(missing(table + row, '문구'), []);
});

test('cover keeps item names, even near a status or in the first column', () => {
  for (const [row, key] of [
    ['| | 지우개 | 2 |','지우개'], ['||백업|','백업'], ['||B|','B'], ['||완료 보고서|','완료 보고서'],
    ['||완료일|','완료일'], ['||Donegal|','Donegal'], ['||대기 오염|','대기 오염'],
    ['||연필|완료|','연필'], ['|완료||','완료'], ['|1|완료|','완료'], ['| | 완료 | 2 |','완료'],
  ]) assert.deepEqual(missing(table + row, '문구'), [[4, key]], row);
});

test('continuation names may begin with a number or punctuation', t => {
  for (const name of ['2차 검수','(추가) 검수']) {
    const source = table + '| |'+name+'| |';
    assert.deepEqual(missing(source,'문구'),[[4,name]]);
    assert.equal(report(t,source,table).checks.missing,1);
  }
});

test('separate numbered rows sharing a title require separate evidence', () => {
  const source = '|번호|내용|\n|---|---|\n|101|보류|\n|205|보류|';
  assert.deepEqual(missing(source,'101 보류'),[[4,'보류']]);
  assert.deepEqual(missing(source,source),[]);
  assert.deepEqual(missing(source,'101 보류\n205 보류'),[]);
});

test('report keeps obligations after a comment opener in an example', t => {
  const source = '- 포장\n~~~html\n<!--\n~~~\n- 발송\n<!-- 설명 -->';
  const {checks} = report(t,source,'- 포장');
  assert.equal(checks.sourceItems,2);
  assert.equal(checks.missing,1);
});

for (const cell of ['10분','3시간 이내','5 pcs','1.5kg','10,000원 (VAT 포함)','2026년 상반기','3월 말','12시 30분','(없음)','2~3일 소요','1,200 EUR','24시간']) {
  test('a quantity or a note under a blank cell names no row: ' + cell, () => assert.deepEqual(missing(table + '| |'+cell+'| |', '문구'), []));
}

test('rows sharing a title may be reported in any shape that keeps both', () => {
  const source = '|번호|내용|\n|---|---|\n|101|보류|\n|205|보류|';
  for (const text of ['101번 보류, 205번 보류','보류 (101, 205)','101번과 205번은 보류','|보류|101|\n|보류|205|','- 보류\n- 보류','두 건 모두 보류','보류: 101~205번']) assert.deepEqual(missing(source,text),[],text);
  for (const text of ['#101 보류','보류 (101)','101번은 보류, 205원 청구']) assert.deepEqual(missing(source,text),[[4,'보류']],text);
});
