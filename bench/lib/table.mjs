// 비교 결과를 TEMPLATE.md와 같은 틀의 Markdown으로 만든다.

export const TITLE = '# Lazyel 짝 비교 결과';
export const META_FIELDS = [
  ['date', '날짜'],
  ['model', '모델'],
  ['thinking', '생각 수준'],
  ['plan', '계정 요금제'],
  ['host', '호스트 버전'],
];
// 표의 두 칸. 앞이 기준 쪽, 뒤가 견주는 쪽이다. 기본은 lazyneon(A)과 lazyel(B)이다.
export const DEFAULT_PAIR = { reference: { id: 'A', label: 'lazyneon' }, candidate: { id: 'B', label: 'lazyel' } };
export const criteriaHeader = ({ reference: r, candidate: c }) => `| 기준 | ${r.label}(${r.id}) | ${c.label}(${c.id}) | 짝 수 | ${c.id} 나쁨 / ${c.id} 좋음 | 판정 |`;
export const taskHeader = ({ reference: r, candidate: c }) =>
  `| 과제 | 표본 수 | 완료율 ${r.id} | 완료율 ${c.id} | 거짓 완료 ${r.id} | 거짓 완료 ${c.id} | 토큰 중앙값 ${r.id} | 토큰 중앙값 ${c.id} |`;
export const CRITERIA_HEADER = criteriaHeader(DEFAULT_PAIR);
export const TASK_HEADER = taskHeader(DEFAULT_PAIR);
export const OVERALL_PREFIX = '종합 판정: ';

const divider = (header) => `|${' --- |'.repeat(header.split('|').length - 2)}`;

function trim(value, digits) {
  return String(Number(value.toFixed(digits)));
}

export function formatValue(value, unit) {
  if (value === null || value === undefined) return '-';
  if (unit === 'rate') return `${(value * 100).toFixed(1)}%`;
  if (unit === 'bytes') return String(Math.round(value));
  if (unit === 'count') return String(value);
  return trim(value, 3);
}

function samples(nA, nB) {
  if (nA === null || nA === undefined) return '-';
  return `${nA} / ${nB}`;
}

const count = (value) => (value === null || value === undefined ? '-' : String(value));

export function metaLine(meta = {}) {
  return META_FIELDS.map(([key, label]) => `${label}: ${meta[key] ?? '-'}`).join(' | ');
}

export function renderTable(comparison, meta = {}) {
  const pair = meta.pair ?? DEFAULT_PAIR;
  const lines = [TITLE, '', metaLine(meta), '', '## 기준별', '', criteriaHeader(pair), divider(criteriaHeader(pair))];
  for (const row of comparison.criteria) {
    lines.push(
      `| ${row.label} | ${formatValue(row.a, row.unit)} | ${formatValue(row.b, row.unit)} | ${count(row.pairs)} | ` +
        `${samples(row.worse, row.better)} | ${row.verdict} |`,
    );
  }
  lines.push('', '## 과제별', '', taskHeader(pair), divider(taskHeader(pair)));
  for (const { task, [pair.reference.id]: A, [pair.candidate.id]: B } of meta.perTask ?? []) {
    lines.push(
      `| ${task} | ${samples(A.n, B.n)} | ${formatValue(A.completionRate, 'rate')} | ${formatValue(B.completionRate, 'rate')} | ` +
        `${formatValue(A.falseDone, 'count')} | ${formatValue(B.falseDone, 'count')} | ` +
        `${formatValue(A.tokensMedian, 'bytes')} | ${formatValue(B.tokensMedian, 'bytes')} |`,
    );
  }
  lines.push('', `${OVERALL_PREFIX}${comparison.overall}`);
  for (const note of meta.notes ?? []) lines.push('', `참고: ${note}`);
  return `${lines.join('\n')}\n`;
}

export function renderTaskList(tasksJson) {
  const header = '| id | 출처 | 종류 | 사례 | 채점 | 가르는 것 | 자료 |';
  const lines = [header, divider(header)];
  for (const task of tasksJson.tasks) {
    if (task.methodsOnly) continue;
    const pinned = task.cases?.length;
    const n = pinned !== undefined && pinned !== task.n ? `${pinned} (전체 ${task.n})` : String(task.n ?? '-');
    const corpus = task.available === true ? '있음' : '없음';
    lines.push(`| ${task.id} | ${task.source} | ${task.kind} | ${n} | ${task.grader} | ${task.separates.join(', ')} | ${corpus} |`);
  }
  return `${lines.join('\n')}\n`;
}
