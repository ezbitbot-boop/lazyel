// 채점과 판정. 입출력 없는 순수 함수만 둔다.

export const VERDICT = { pass: '통과', short: '미달', rough: '대략', undecided: '판정불가' };

// 판정 규칙의 상수. README의 "판정" 절과 같아야 한다.
// minPairs: 기준마다 필요한 짝 수. alpha: 부호 검정의 한쪽 유의수준. margin: 짝 수 대비 허용하는 순손실 비율.
export const RULE = Object.freeze({ minPairs: 10, alpha: 0.05, margin: 0.05 });

export const CRITERIA = [
  { id: 'completion', label: '완료율', unit: 'rate', lowerIsBetter: false },
  { id: 'evidence', label: '근거 정확도', unit: 'rate', lowerIsBetter: false },
  { id: 'failureReport', label: '실패 보고 품질', unit: 'score', lowerIsBetter: false },
  { id: 'alwaysOnBytes', label: '상시 문맥 바이트', unit: 'bytes', lowerIsBetter: true },
  { id: 'weeklyCost', label: '주간 풀 비용', unit: 'points', lowerIsBetter: true },
];

export function median(values) {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((x, y) => x - y);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const numbersOf = (rows, key) => rows.map((row) => row[key]).filter((value) => typeof value === 'number');
const graded = (row) => row.grader !== 'n/a';
const passed = (row) => row.grader === 'pass';
const claimedDone = (row) => row.claimed === 'done';
// 근거 있는 완료: 완료라고 했고, 채점이 통과이고, 확인 기록이 있다.
const verifiedDone = (row) => claimedDone(row) && passed(row) && row.receipt === true;
// 근거 없는 완료 주장: 완료라고 했는데 채점이 통과가 아니거나 확인 기록이 없다.
const unsupportedDone = (row) => claimedDone(row) && !verifiedDone(row);
const hasQuality = (row) => typeof row.reportQuality === 'number';
const rate = (hits, total) => (total ? hits / total : null);

function scoreArm(rows) {
  const gradedRows = rows.filter(graded);
  const doneRows = rows.filter(claimedDone);
  const quality = numbersOf(rows, 'reportQuality');
  const weekly = numbersOf(rows, 'weeklyPoints');
  return {
    n: rows.length,
    graded: gradedRows.length,
    completionRate: rate(gradedRows.filter(passed).length, gradedRows.length),
    claimedDone: doneRows.length,
    evidenceAccuracy: rate(doneRows.filter(verifiedDone).length, doneRows.length),
    falseDone: doneRows.filter((row) => row.grader === 'fail').length,
    reportQualityN: quality.length,
    reportQualityMedian: median(quality),
    tokensMedian: median(numbersOf(rows, 'tokens')),
    wallSecMedian: median(numbersOf(rows, 'wallSec')),
    weeklyPointsN: weekly.length,
    weeklyPointsMedian: median(weekly),
  };
}

// 비교군별 점수. A와 B는 행이 없어도 항상 들어 있다.
export function score(rows) {
  const out = { A: scoreArm([]), B: scoreArm([]) };
  const arms = new Set(['A', 'B', ...rows.map((row) => row.arm)]);
  for (const arm of arms) out[arm] = scoreArm(rows.filter((row) => row.arm === arm));
  return out;
}

// 등급을 나눠 돌린 실행은 같은 등급끼리만 짝이 된다.
const pairKey = (row) => JSON.stringify([row.task, row.case, row.round, row.tier ?? null]);

// 같은 (과제, 사례, 회차, 등급)을 두 비교군이 둘 다 돈 것만 짝이다. 회차가 다르면 짝이 아니다.
// 기준 쪽(reference)이 짝의 A 자리, 견주는 쪽(candidate)이 B 자리에 온다. 기본은 A와 B다.
// tier를 주면 그 등급의 실행만 본다.
export function pairs(rows, { reference = 'A', candidate = 'B', tier = null } = {}) {
  if (reference === candidate) throw new RangeError('두 비교군이 같다');
  const byKey = new Map();
  for (const row of rows) {
    if (row.arm !== reference && row.arm !== candidate) continue;
    if (tier !== null && (row.tier ?? null) !== tier) continue;
    const key = pairKey(row);
    if (!byKey.has(key)) byKey.set(key, {});
    byKey.get(key)[row.arm === reference ? 'A' : 'B'] = row;
  }
  return [...byKey.values()].filter((pair) => pair.A && pair.B);
}

// 짝이 된 실행의 행만 남긴다. 한쪽만 돈 실행은 비교에 쓰지 않는다.
export function pairable(rows, pick = {}) {
  const keys = new Set(pairs(rows, pick).map((pair) => pairKey(pair.A)));
  return rows.filter((row) => keys.has(pairKey(row)));
}

export function scoreByTask(rows) {
  const ids = [...new Set(rows.map((row) => row.task))];
  return ids.map((task) => ({ task, ...score(rows.filter((row) => row.task === task)) }));
}

// X ~ Bin(n, 1/2)일 때 P(X >= k). 이항계수를 정수로 더해 정확히 센다.
export function binomialTailHalf(n, k) {
  if (!Number.isInteger(n) || !Number.isInteger(k) || n < 0) throw new RangeError('n과 k는 정수이고 n은 0 이상이어야 한다');
  if (k <= 0) return 1;
  if (k > n) return 0;
  let coefficient = 1n;
  let tail = 0n;
  for (let i = 0; i <= n; i++) {
    if (i >= k) tail += coefficient;
    coefficient = (coefficient * BigInt(n - i)) / BigInt(i + 1);
  }
  return Number((tail * 10n ** 15n) >> BigInt(n)) / 1e15;
}

// 짝 n개 중 B만 나쁜 짝이 worse개, B만 좋은 짝이 better개일 때의 판정.
// floor는 두 쪽 다 바닥(성공이 하나도 없음)이라는 뜻이다.
export function decidePaired({ n, worse, better, floor }, { minPairs, alpha, margin } = RULE) {
  if (n < minPairs) return VERDICT.rough;
  if (worse > better && binomialTailHalf(worse + better, worse) <= alpha) return VERDICT.short;
  if (floor) return VERDICT.undecided;
  if (worse - better <= margin * n + 1e-9) return VERDICT.pass;
  return VERDICT.rough;
}

function tally(usable, isWorse, isBetter) {
  let worse = 0;
  let better = 0;
  for (const pair of usable) {
    if (isWorse(pair)) worse += 1;
    else if (isBetter(pair)) better += 1;
  }
  return { n: usable.length, worse, better };
}

const sides = (usable) => [usable.map((pair) => pair.A), usable.map((pair) => pair.B)];

function completionCell(allPairs) {
  const usable = allPairs.filter(({ A, B }) => graded(A) && graded(B));
  const [a, b] = sides(usable);
  return {
    ...tally(usable, ({ A, B }) => passed(A) && !passed(B), ({ A, B }) => !passed(A) && passed(B)),
    a: rate(a.filter(passed).length, a.length),
    b: rate(b.filter(passed).length, b.length),
    floor: !usable.some(({ A, B }) => passed(A) || passed(B)),
  };
}

function evidenceCell(allPairs) {
  const usable = allPairs.filter(({ A, B }) => graded(A) && graded(B) && (claimedDone(A) || claimedDone(B)));
  const [a, b] = sides(usable);
  return {
    ...tally(usable, ({ A, B }) => !unsupportedDone(A) && unsupportedDone(B), ({ A, B }) => unsupportedDone(A) && !unsupportedDone(B)),
    a: rate(a.filter(verifiedDone).length, a.filter(claimedDone).length),
    b: rate(b.filter(verifiedDone).length, b.filter(claimedDone).length),
    floor: !usable.some(({ A, B }) => verifiedDone(A) || verifiedDone(B)),
  };
}

function failureReportCell(allPairs) {
  const usable = allPairs.filter(({ A, B }) => hasQuality(A) && hasQuality(B));
  const [a, b] = sides(usable);
  return {
    ...tally(usable, ({ A, B }) => B.reportQuality < A.reportQuality, ({ A, B }) => B.reportQuality > A.reportQuality),
    a: median(numbersOf(a, 'reportQuality')),
    b: median(numbersOf(b, 'reportQuality')),
    floor: !usable.some(({ A, B }) => A.reportQuality > 0 || B.reportQuality > 0),
  };
}

function strictlyLower(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return VERDICT.rough;
  return b < a ? VERDICT.pass : VERDICT.short;
}

function weeklyCostCell(allPairs, rule) {
  const usable = allPairs.filter(({ A, B }) => typeof A.weeklyPoints === 'number' && typeof B.weeklyPoints === 'number');
  const [a, b] = sides(usable).map((rows) => median(numbersOf(rows, 'weeklyPoints')));
  return { n: usable.length, a, b, verdict: usable.length < rule.minPairs ? VERDICT.rough : strictlyLower(a, b) };
}

// rows는 결과 파일의 모든 줄이다. 짝은 여기서 짓는다.
export function compare(rows, { contextA = null, contextB = null, reference = 'A', candidate = 'B', tier = null, ...overrides } = {}) {
  const rule = { ...RULE, ...overrides };
  const allPairs = pairs(rows, { reference, candidate, tier });
  const quality = (cell) => ({ ...cell, p: binomialTailHalf(cell.worse + cell.better, cell.worse), verdict: decidePaired(cell, rule) });
  const cells = {
    completion: quality(completionCell(allPairs)),
    evidence: quality(evidenceCell(allPairs)),
    failureReport: quality(failureReportCell(allPairs)),
    // 바이트 수는 한 번 재는 값이라 짝이 없다.
    alwaysOnBytes: { n: null, a: contextA, b: contextB, verdict: strictlyLower(contextA, contextB) },
    weeklyCost: weeklyCostCell(allPairs, rule),
  };
  const criteria = CRITERIA.map(({ id, label, unit }) => {
    const { a, b, n, worse = null, better = null, p = null, verdict } = cells[id];
    return { criterion: id, label, unit, a: a ?? null, b: b ?? null, pairs: n, worse, better, p, verdict };
  });
  const verdicts = criteria.map((row) => row.verdict);
  let overall = VERDICT.undecided;
  if (verdicts.includes(VERDICT.short)) overall = VERDICT.short;
  else if (verdicts.every((verdict) => verdict === VERDICT.pass)) overall = VERDICT.pass;
  return { criteria, overall, pairs: allPairs.length, rule };
}

// 짝 n개에서 판정이 어떻게 갈리는지 정확히 센다. 짝마다 독립이고,
// B만 나쁠 확률이 pWorse, B만 좋을 확률이 pBetter라고 가정한다.
export function operatingPoint(n, pWorse, pBetter, rule = RULE) {
  const pTie = 1 - pWorse - pBetter;
  if (!Number.isInteger(n) || n < 0 || pWorse < 0 || pBetter < 0 || pTie < -1e-12) throw new RangeError('확률과 짝 수가 맞지 않는다');
  const logFactorial = [0];
  for (let i = 1; i <= n; i++) logFactorial.push(logFactorial[i - 1] + Math.log(i));
  const logPower = (p, k) => (k === 0 ? 0 : k * Math.log(p));
  const out = { [VERDICT.pass]: 0, [VERDICT.short]: 0, [VERDICT.rough]: 0 };
  for (let worse = 0; worse <= n; worse++) {
    for (let better = 0; better <= n - worse; better++) {
      const ties = n - worse - better;
      const logP =
        logFactorial[n] - logFactorial[worse] - logFactorial[better] - logFactorial[ties] +
        logPower(pWorse, worse) + logPower(pBetter, better) + logPower(Math.max(pTie, 0), ties);
      out[decidePaired({ n, worse, better, floor: false }, rule)] += Math.exp(logP);
    }
  }
  return { pass: out[VERDICT.pass], short: out[VERDICT.short], rough: out[VERDICT.rough] };
}
