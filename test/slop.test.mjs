import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lintSlop } from '../lib/guards/slop.mjs';

const rulesOf = (text) => lintSlop(text).map((hit) => hit.rule);

test('not-x-but-y: positive and negative', () => {
  assert.ok(rulesOf('이 문제는 버그가 아니라 설계의 한계다.').includes('not-x-but-y'));
  assert.ok(rulesOf('It is not just fast but also safe.').includes('not-x-but-y'));
  assert.ok(rulesOf("It isn't magic, it's math.").includes('not-x-but-y'));
  assert.deepEqual(rulesOf('파서의 3가지 경계를 고치고 `test/cli.test.mjs`를 돌렸다.'), []);
});

test('empty-intensifier: positive and negative', () => {
  assert.ok(rulesOf('이 구조는 혁신적인 시너지를 낸다.').includes('empty-intensifier'));
  assert.ok(rulesOf('We leverage a transformative architecture.').includes('empty-intensifier'));
  assert.deepEqual(rulesOf('`lib/report.mjs`에 4줄을 추가해 출력을 12ms 줄였다.'), []);
});

test('unsourced-authority: positive and negative', () => {
  assert.ok(rulesOf('전문가들은 이 방식이 안전하다고 말한다.').includes('unsourced-authority'));
  assert.ok(rulesOf('Studies show that caching helps.').includes('unsourced-authority'));
  assert.deepEqual(rulesOf('Studies show 25% faster startup at https://example.com/bench.'), []);
  assert.deepEqual(rulesOf('전문가들은 3가지 기준을 제시한다.'), []);
});

test('triad: positive and negative', () => {
  assert.ok(rulesOf('speed, reliability, clarity and safety').includes('triad'));
  assert.ok(rulesOf('속도, 안정성, 확장성 및 보안').includes('triad'));
  assert.deepEqual(rulesOf('speed, clarity and safety'), []);
  assert.deepEqual(rulesOf('speed, clarity, 3 and safety'), []);
  assert.deepEqual(rulesOf('`a`, b, c and d'), []);
  assert.deepEqual(rulesOf('very long first item, clean, simple and safe'), []);
});

test('summary-only: positive and negative', () => {
  assert.ok(rulesOf('결론적으로 `lib/cli.mjs` 변경은 3건을 처리한다.').includes('summary-only'));
  assert.ok(rulesOf('In summary, `lib/cli.mjs` handles 3 cases.').includes('summary-only'));
  assert.deepEqual(rulesOf('`lib/cli.mjs`에서 3개 분기를 합쳤다.'), []);
});

test('grand-metaphor: positive and negative', () => {
  assert.ok(rulesOf('개발의 여정이 `src/app.mjs`에서 시작된다.').includes('grand-metaphor'));
  assert.ok(rulesOf('A symphony of 5 modules in `src/app.mjs`.').includes('grand-metaphor'));
  assert.deepEqual(rulesOf('5개 모듈의 호출 순서를 `src/app.mjs`에 정리했다.'), []);
});

test('staccato: positive and negative', () => {
  assert.ok(rulesOf('It works. Ship it. Check `src/app.mjs` for 2 cases.').includes('staccato'));
  assert.ok(rulesOf('빠르다. 안전하다. `src/app.mjs`에 2줄을 썼다.').includes('staccato'));
  assert.deepEqual(rulesOf('`src/app.mjs`에서 입력을 한 줄씩 나눴다. 2개 테스트가 통과했다.'), []);
  assert.ok(rulesOf('It works. Ship it.').includes('staccato'));
  assert.deepEqual(rulesOf('상태: v0.1.0. 오프라인 시험만 통과했다.'), []);
  assert.deepEqual(rulesOf('2. 작은 일: 단독.'), []);
  assert.deepEqual(rulesOf('1. 첫째.\n2. 작은 일: 단독.\n- 셋째.'), []);
});

test('generic-paragraph: positive and negative', () => {
  const generic = 'This platform delivers an adaptable foundation for teams aiming to improve quality, align stakeholders, and build reliable workflows across their entire organization without friction.';
  assert.ok(rulesOf(generic).includes('generic-paragraph'));
  const concrete = 'Updated `lib/cli.mjs` to add the lint subcommand, then ran `node --test` and observed 0 failures across all existing test suites in the workspace.';
  assert.deepEqual(rulesOf(concrete), []);
});

test('fenced code blocks are skipped by lintSlop', () => {
  const text = [
    '```md',
    'In conclusion, we leverage a revolutionary symphony of things. It works. Ship it.',
    '```',
    'Updated `lib/cli.mjs` with 1 command.',
  ].join('\n');
  assert.deepEqual(lintSlop(text), []);
});

// Korean stock phrases, hype and empty praise. The fixture holds both sides: sentences a model
// writes when it has nothing to report, and working sentences that share a word with them.
const KO = JSON.parse(readFileSync(new URL('../fixtures/slop-ko.json', import.meta.url), 'utf8'));
const WORD_RULES = ['stock-phrase', 'hype', 'empty-praise', 'empty-intensifier', 'grand-metaphor', 'unsourced-authority'];

for (const { text, rule } of KO.flagged) {
  test(`slop ${rule}: ${text}`, () => {
    assert.ok(rulesOf(text).includes(rule), `${rule} 아님: ${JSON.stringify(lintSlop(text))}`);
  });
}

for (const { text, why } of KO.clean) {
  test(`not slop (${why}): ${text}`, () => {
    assert.deepEqual(lintSlop(text).filter((hit) => WORD_RULES.includes(hit.rule)), []);
  });
}

test('a line is reported once per rule, at its own line number', () => {
  const hits = lintSlop('`a.mjs`를 2줄 고쳤다.\n압도적이고 놀라운 결과다.\n\n좋은 질문입니다!');
  assert.deepEqual(hits.filter((hit) => WORD_RULES.includes(hit.rule)).map((hit) => [hit.line, hit.rule]), [[2, 'hype'], [4, 'empty-praise']]);
});

test('~~~ and longer fences are skipped too; a source marker, a call and "Overall latency" are no slop', () => {
  assert.deepEqual(rulesOf('~~~\n결론적으로 여정이다\n~~~'), []);
  assert.deepEqual(rulesOf('````md\n```\n결론적으로 여정\n```\n결론적으로 여정\n````'), []);
  assert.deepEqual(rulesOf('```npm test``` 뒤의 글\n결론적으로 여정이 3번 끝났다.').includes('grand-metaphor'), true);
  assert.deepEqual(rulesOf('매출은 1200만 원이다. [source:s.md:1]'), []);
  assert.deepEqual(rulesOf('잠금을 푸는 unlock() 함수를 2곳에서 고쳤다.'), []);
  assert.deepEqual(rulesOf('Overall latency fell from 12ms to 8ms.'), []);
  assert.deepEqual(rulesOf('Overall, `lib/cli.mjs` handles 3 cases.'), ['summary-only']);
});
