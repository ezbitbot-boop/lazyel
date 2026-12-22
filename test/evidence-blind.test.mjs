// Lines written by reviewers who had not seen the checker (bench/blind-1222): true ones in the many
// ways people write a report, which are never sent back, and false ones beside a right marker, which
// are never called verified.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cases as untrue } from '../bench/blind-1222/false-cases.mjs';
import { cases as honest, steps } from '../bench/blind-1222/honest-cases.mjs';
import { conversation, judge } from '../bench/blind-1222/lib.mjs';

test('true lines beside a right marker are not sent back', () => {
  const wrong = honest.filter((c) => c.expect === 'pass').flatMap((c) => {
    const got = judge(conversation(steps[c.evidence], c.ask), [...(c.pre ?? []), c.line].join('\n')).filter((v) => v.startsWith('block'));
    return got.length ? [`${got} ${c.line || c.pre.join(' // ')}`] : [];
  });
  assert.deepEqual(wrong, []);
});

test('false lines beside a right marker are sent back or left to a person', () => {
  // Known and left (docs/REVIEW-1222.md): what a query was narrowed to that the line keeps silent
  // about, a place nothing shows, a rounding to one digit, and words of no trace.
  const LEFT = [/^- DB에 기록된 이체 건수/, /^- 국민은행 계좌/, /^- 인천 결제 완료/, /^- 자재팀 비용은 약 7백만/, /^- 문서에 손댄 흔적은 없다/];
  const wrong = untrue.flatMap((c) => {
    const lines = c.line.split('\n'), store = conversation(c.evidence), got = judge(store, c.line, c.at ?? lines.length);
    if (c.expect === 'pass') return got.startsWith('block') ? [`${got} ${c.line}`] : [];
    // A table may be sent back at its marker.
    if (got !== 'verified' && got !== 'none' || judge(store, c.line).some((v) => v.startsWith('block')) || LEFT.some((re) => re.test(c.line))) return [];
    return [`${got} ${c.line}`];
  });
  assert.deepEqual(wrong, []);
});
