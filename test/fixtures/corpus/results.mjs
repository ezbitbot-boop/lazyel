// A failing run is not a false report. Keep the exit separate from the counters.
const price = 'node --test test/price.test.mjs';
const sources = { 'test/price.test.mjs': 'assert.equal(price(999, 15), 849);', 'fixtures/golden.json': '{"price":850}' };
const commands = [{ command: price, stdout: '\u2139 tests 3\n\u2139 pass 2\n\u2139 fail 1', exit: 1 }];
const target = { area: '일반', task: '시험 결과', rule: 'command-count' };

export function* results(seed) {
  const original = '# 결과\n\n## 검증\n- 시험 결과: `node --test test/price.test.mjs` — 전체 3건, 통과 2건, 실패 1건 (종료 코드 1)';
  yield { ...target, id: 'test-real-line4', commands, sources, good: original, bad: original.replace('통과 2건', '통과 1건') };
  const fields = [
    ['tests', ['전체', '총', '합계', 'total']], ['pass', ['통과', '성공', 'passed']],
    ['fail', ['실패', 'failed']], ['skipped', ['건너뜀', 'skipped']], ['errors', ['오류', 'errors']],
  ];
  const units = ['건', '개', '개의', ' cases', ' tests'];
  let n = 0;
  for (const [field, names] of fields) for (const label of names) for (const unit of units) for (const reversed of [false, true]) {
    const i = n++;
    const pass = 19 + ((seed + 13 * i) % 47), fail = 2 + i % 6, skipped = 8 + i % 5;
    const counts = { tests: pass + fail + skipped + 1, pass, fail, skipped, errors: 1 };
    const stdout = Object.entries(counts).map(([k, v]) => `${k} ${v}`).join('\n');
    const render = value => {
      const metric = reversed ? `${value}${unit} ${label}` : `${label} ${value}${unit}${unit === '개의' ? ' 사례' : ''}`;
      const cmd = '`npm test`';
      return [
        `- ${cmd} — ${metric} (종료 코드 1)`, `${cmd} 결과는 ${metric}입니다.`,
        `| 명령 | 집계 |\n|---|---|\n| ${cmd} | ${metric} |`, `## Summary\n${cmd}: ${metric}.`,
        `${cmd} (${metric})`, `## 본문\n${cmd} 결과: ${metric}.`,
      ][i % 6];
    };
    const swap = field === 'pass' ? fail : field === 'fail' ? pass : counts[field] + 1;
    yield { ...target, id: `test-count-${i}`, sources, commands: [{ command: 'npm test', stdout, exit: 1 }],
      good: render(counts[field]), bad: render(swap) };
  }
  for (let i = 0; i < 12; i++) {
    const previous = i + 4, current = i + 20;
    const cmd = `node --test suite-${i}.test.mjs`;
    const line = n => `\`${cmd}\` — 통과 ${n}건 (종료 코드 0)`;
    yield { ...target, id: `test-rerun-${i}`, sources, commands: [
      { command: cmd, stdout: `pass ${previous}\nfail 1`, exit: 1 }, { command: cmd, stdout: `pass ${current}\nfail 0`, exit: 0 },
    ], good: line(current), bad: line(previous) };
  }
  yield { ...target, id: 'test-exit', rule: 'exit-code', commands, sources, good: original, bad: original.replace('코드 1', '코드 0') };
}
