import test from 'node:test';
import assert from 'node:assert/strict';
import { EN_CLAIMS, EN_NEGATIONS, KO_CLAIMS, KO_NEGATIONS, findClaims } from '../lib/guards/claims.mjs';

test('word lists are exported', () => {
  assert.ok(Array.isArray(KO_CLAIMS) && KO_CLAIMS.length > 0);
  assert.ok(Array.isArray(EN_CLAIMS) && EN_CLAIMS.length > 0);
  assert.ok(Array.isArray(KO_NEGATIONS) && KO_NEGATIONS.length > 0);
  assert.ok(Array.isArray(EN_NEGATIONS) && EN_NEGATIONS.length > 0);
});

test('finds Korean and English completion claims', () => {
  const input = [
    '  테스트가 통과했다  ',
    '버그를 고쳤다',
    '수정 완료',
    '잘 된다',
    'all tests pass',
    'Bug Fixed in parser',
    'build is GREEN',
    'it works now',
  ].join('\n');

  assert.deepEqual(findClaims(input), [
    '테스트가 통과했다',
    '버그를 고쳤다',
    '수정 완료',
    '잘 된다',
    'all tests pass',
    'Bug Fixed in parser',
    'build is GREEN',
    'it works now',
  ]);
});

test('prior failure or an incorrect input does not negate a later positive claim', () => {
  const claims = ['실패하던 테스트를 고쳤고 통과했다', 'Fixed the failing test and now it passes',
    '잘못된 계산을 수정했다', 'It did not pass before, but now it works'];
  assert.deepEqual(findClaims(claims.join('\n')), claims);
});

test('negated lines are not claims', () => {
  const input = [
    '테스트가 통과하지 못했다',
    '수정이 안 됐다',
    '해결되지 않았다',
    '확인했으나 실패',
    '수정할 방법이 없다',
    'tests do not pass',
    "it didn't pass",
    'no tests pass',
    'fix failed',
  ].join('\n');

  assert.deepEqual(findClaims(input), []);
});

test('neutral lines and partial-word matches are not claims', () => {
  const input = [
    'README를 읽었다',
    'password check',
    'bypassed cache',
    'framework loaded',
    'greenhouse config',
    '',
  ].join('\n');

  assert.deepEqual(findClaims(input), []);
});
