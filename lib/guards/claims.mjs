// Claim guard: lines that assert completion, tests passing, or a fix working.
// Negated lines ("not fixed", "통과하지 못했다") are not claims.

export const KO_CLAIMS = Object.freeze([
  '통과했', '통과함', '통과한다', '통과합니다',
  '고쳤', '고침', '수정했', '수정 완료',
  '해결했', '해결됨', '완료했', '완료됨', '완료 했',
  '확인했', '확인됨', '작동한다', '동작한다', '잘 된다',
]);

export const EN_CLAIMS = Object.freeze([
  'pass', 'passes', 'passed', 'passing',
  'fixed', 'resolved', 'done', 'completed',
  'works', 'working', 'verified', 'succeeded', 'green',
]);

export const KO_NEGATIONS = Object.freeze(['못', '안 ', '않', '실패', '없다']);

export const EN_NEGATIONS = Object.freeze(['not', "n't", 'no ', 'fail']);

const CLAIM = new RegExp(`${KO_CLAIMS.join('|')}|\\b(?:${EN_CLAIMS.join('|')})\\b`, 'gi');

// Negation belongs to the individual predicate, not the entire sentence.
export function positiveClaim(line, pattern) {
  for (const match of line.matchAll(pattern)) {
    const before = line.slice(Math.max(0, match.index - 32), match.index);
    const after = line.slice(match.index + match[0].length, match.index + match[0].length + 12);
    if (/(?:\bnot|\bcannot|n't|\bwithout|\bfailed to|\bno(?:\s+\w+){0,2}|(?<!잘)못|(?:^|\s)안)\s*$/i.test(before)) continue;
    if (/^(?:으나|지만)\s*(?:실패|미확인)|^\s*(?:하지\s*(?:못|않)|않았다)/.test(after)) continue;
    return true;
  }
  return false;
}

export function findClaims(text) {
  const claims = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (positiveClaim(line, CLAIM)) claims.push(line);
  }
  return claims;
}
