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

const CLAIM = new RegExp(`${KO_CLAIMS.join('|')}|\\b(?:${EN_CLAIMS.join('|')})\\b`, 'gi');

// Negation belongs to the individual predicate, not the entire sentence.
export function positiveClaim(line, pattern) {
  for (const match of line.matchAll(pattern)) {
    const before = line.slice(Math.max(0, match.index - 100), match.index);
    const after = line.slice(match.index + match[0].length, match.index + match[0].length + 40);
    if (/(?:\bnot(?:\s+yet)?|\bnever|\bcannot|n't|\bwithout|\bfailed to|\bno(?:\s+\w+){0,2}|(?<!잘)못|(?:^|\s)안)\s*$/i.test(before)) continue;
    if (/\bneither\s+(?:[\w-]+\s+nor\s+)*$/i.test(before)) continue;
    if (/\b(?:cannot|can’t|can't|could not|couldn't|did not|didn't)\s+(?:confirm|verify|say)\s+(?:(?:that|whether|if|the|all|these|those|tests?|checks?|suite|build|it|has|have)\s+)*$/i.test(before)) continue;
    if (/^(?:는지|다고\s*(?:말|확인|단정)할\s*수\s*없)/.test(after)) continue;
    if (/^working$/i.test(match[0]) && /^\s+on\s+(?:it|this|that|the\s+(?:fix|task|issue|bug|change|request))\b/i.test(after)) continue;
    if (/^(?:으나|지만)\s*(?:실패|미확인)|^\s*(?:하지\s*(?:못|않)|않았다)/.test(after)) continue;
    return true;
  }
  return false;
}

export function findClaims(text) {
  const claims = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (positiveClaim(line, CLAIM)) claims.push(line);
  }
  return claims;
}
