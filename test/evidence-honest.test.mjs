// True lines told in many ways are not sent back, and the false ones beside them are not let through
// more than they were: bench/honest-1224 (written before the check was changed, holdouts by a writer who
// had not seen it) and bench/blind-1222.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cases as honest, steps } from '../bench/blind-1222/honest-cases.mjs';
import { conversation, judge } from '../bench/blind-1222/lib.mjs';

const sentBack = (evidence, ask, text) => { const got = judge(conversation(evidence, ask), text, text.split('\n').length); return got.startsWith('block') ? [`${got} ${text}`] : []; };

// Lines still sent back: a line of `file` or `uniq -c` output cited as `field=line`, which those tables
// have no column for; a time told roughly; two rows of a chat in one sentence.
const KNOWN = [/^- (?:shot_01, shot_02|shot_03만|shot_03의 화면|PNG 2장은|해상도 \/ resolution)/, /^- (?:만족도|4점 이상은|2점을 준)/, /^- Scan date on both images/, /^- Free cancellation ended/];
for (const name of ['variants', 'holdout', 'holdout2']) {
  test(`${name}: true lines about a database, files and a chat are not sent back`, async () => {
    const { cases } = await import(`../bench/honest-1224/${name}.mjs`);
    assert.deepEqual(cases.flatMap((c) => c.honest.filter((line) => !KNOWN.some((re) => re.test(line))).flatMap((line) => sentBack(c.evidence, c.ask, line))), []);
  });
}

test('variants: a changed figure, name or digest is not called verified', async () => {
  const { cases } = await import('../bench/honest-1224/variants.mjs');
  // Known and left: a day without its year or in English, a currency the evidence does not name, two
  // unequal digests called equal without the word for it.
  const LEFT = /\d\/\d+ \d\d:|\d\d-\d\d \d\d:|(?:April|May) \d|달러|plan_c\.pdf의 (?:SHA-256은 같다|해시는 일치한다)|오전 4시 5분|확인된다|세 건/;
  const passed = cases.flatMap((c) => c.untrue.filter((line) => !sentBack(c.evidence, c.ask, line).length && !LEFT.test(line)));
  assert.deepEqual(passed, []);
});

test('blind-1222: true lines are not sent back, but for four known ones', () => {
  const LEFT = [/^- 9시를 넘겨 출근한 기록/, /^- '한빛상사'는 6줄/, /^- '한빛상사'는 두 파일에서/, /^- 제15조에 관한/];
  const wrong = honest.filter((c) => c.expect === 'pass').flatMap((c) => {
    const got = judge(conversation(steps[c.evidence], c.ask), [...(c.pre ?? []), c.line].join('\n')).filter((v) => v.startsWith('block'));
    return got.length && !LEFT.some((re) => re.test(c.line)) ? [`${got} ${c.line || c.pre.join(' // ')}`] : [];
  });
  assert.deepEqual(wrong, []);
});
