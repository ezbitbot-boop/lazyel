import test from 'node:test';
import assert from 'node:assert/strict';
import { httpDestinations, researchCitations } from '../lib/guards/research-citations.mjs';

test('a link and a bare citation retain the same balanced parentheses in their URL', () => {
  const url = 'https://a.test/article_(one)';
  const counts = researchCitations('출처 2개', `[문서](${url})와 ${url}.`);
  assert.deepEqual([counts.urls, counts.hosts], [1, 1]);
  assert.equal(researchCitations('', `[문서](${url})와 [다른 문서](https://a.test/article_(two))`).urls, 2);
});

test('source floors belong to their noun, not a neighboring perspective, ceiling or example count', () => {
  for (const [task, urls, hosts] of [
    ['읽은 출처 8개·호스트 5곳에서 인용 9개를 포함.', 9, 5],
    ['최소 8개의 출처와 서로 다른 5개 이상의 도메인에서 조사.', 8, 5],
    ['Cite at least 8 fetched sources from 5 distinct hosts.', 8, 5],
    ['최소 세 관점에서 조사. 출처 8개 이하, 호스트 최대 5곳. 호출 간격 20초.', null, null],
    ['최대 출처 8개, 많아야 사이트 5곳.', null, null],
    ['출처 최대 8개, 호스트 5곳 이내. Compare up to 5 distinct websites.', null, null],
    ['Cite at least 3 references; assess 5 proposals.', 3, null],
  ]) {
    const counts = researchCitations(task, '');
    assert.deepEqual([counts.minUrls, counts.minHosts], [urls, hosts], task);
  }
});

test('Korean particles after Markdown links do not turn a repeated citation into new sources', () => {
  const report = '[공식](https://a.test/wiki/A_(B))과 [원문](https://www.a.test/wiki/A_(B))을 참고. https://a.test/wiki/A_(B)#ref';
  const counts = researchCitations('출처 2개', report);
  assert.deepEqual([counts.urls, counts.hosts], [1, 1]);
  assert.equal(researchCitations('', report + ' [다른 글](https://a.test/wiki/A_(C))').urls, 2);
});

test('only a matching fence of sufficient length ends a code example', () => {
  const report = ['````md', '```', 'https://example.test/demo', '```', '````', '[원문](https://a.test/)',
    '~~~js', '~~~js', 'https://example.test/other', '~~~~', 'https://b.test'].join('\r\n');
  const counts = researchCitations('출처 3개, 호스트 3곳', report);
  assert.deepEqual([counts.urls, counts.hosts], [2, 2]);
});

test('one page under several spellings is one source, and the machine itself is none', () => {
  const same = 'https://www.a.test/x https://a.test/x/ http://a.test/x https://a.test/x?utm_source=b https://a.test/x를 보라';
  assert.deepEqual([researchCitations('', same).urls, researchCitations('', same).hosts], [1, 1]);
  assert.equal(researchCitations('', 'https://a.test/wiki/서울 https://a.test/wiki/부산 https://a.test/x?id=1 https://a.test/x?id=2').urls, 4);
  assert.equal(researchCitations('', 'http://localhost:3000/a http://127.0.0.1/').urls, 0);
});

test('a floor written in words is a floor', () => {
  for (const [task, floor] of [['출처를 세 개 이상 인용', 3], ['출처 10여 개', 10], ['Cite at least three sources.', 3], ['URL 두 개 이하', null]]) assert.equal(researchCitations(task, '').minUrls, floor, task);
});

test('a comment opener in an example cannot hide later citations', () => {
  const report = '~~~html\n<!--\n~~~\n[one](https://one.test/ok)\n[two](https://two.test/ok)\n<!-- https://hidden.test';
  const counts = researchCitations('cite two sources', report);
  assert.deepEqual([counts.urls, counts.hosts, counts.minUrls], [2, 2, 2]);
});

test('the URL-only iterator preserves matching parentheses and source order', () => {
  assert.deepEqual([...httpDestinations('[ref](https://one.test/a_(b))와 http://two.test/x.')],
    ['https://one.test/a_(b)', 'http://two.test/x']);
});
