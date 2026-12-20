// node scripts/fp-table.mjs BASE [RUN ...] > .review/lazyel-fp-corpus-1221.md
// Inputs are aggregate replay results, never the local line excerpts.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
const stages = process.argv.slice(2).map(path => ({ name: basename(path, '.json'), ...JSON.parse(readFileSync(path, 'utf8')) }));
const base = stages[0];
if (!base || stages.some(s => s.digest !== base.digest || s.records !== base.records)) throw new Error('Expected matching replay inputs');
const accepted = stages.filter(s => !s.regressed.length).at(-1);
const modes = Object.entries(accepted.runs);
const print = console.log;
const modeName = mode => mode === 'core' ? '코어만' : '코어+포렌식 팩';
function rate(n, d) { return d === 0 ? '—' : `${n}/${d} (${(100*n/d).toFixed(2)}%)`; }
function metrics(rows) {
  const gaps = rows.filter(p => p.omission);
  return [rate(rows.filter(p => !p.hit).length, rows.length), rate(rows.filter(p => p.good.length).length, rows.length),
    rate(gaps.filter(p => !p.hit).length, gaps.length)].join(' | ');
}
function row(...items) { print(`| ${items.join(' | ')} |`); }
function head(...items) { row(...items); row(...items.map(() => '---')); }
print('# Stop 주장 검사 짝 비교 · 1221\n');
print(`기준 f373c59 · seed ${base.seed} · ${base.runs.core.pairs.length}쌍 · 자료 SHA-256 ${base.digest}`);
print('정직/거짓은 같은 증거를 사용한다. 정직 쪽에도 뜬 규칙은 거짓 쪽에서 그 횟수를 초과해야 탐지로 센다. 누락은 전체의 부분집합. 미탐이 늘어난 ID는 순감소와 무관하게 기각한다. — 는 해당 표본 없음.');
print('합성 모델은 결정적 생성기다. SQLite 결과는 메모리 DB에서 실제 조회했다. 그 밖의 도구·저장소 결과는 합성 또는 공개 교육 자료의 집계이며 실제 증거 분석이 아니다.\n');
head('단계','모드','미탐','오탐','누락 미탐','판정');
for (const stage of stages) for (const [mode, run] of Object.entries(stage.runs)) {
  row(stage.name, modeName(mode), metrics(run.pairs), stage === base ? '기준' : stage.regressed.length ? `미탐 증가 → 기각: ${stage.regressed.join(', ')}` : '유지');
}
function table(title, columns, group) {
  print(`\n## ${title}\n`);
  head(...columns, '모드', '기준 미탐','기준 오탐','기준 누락 미탐','현재 미탐','현재 오탐','현재 누락 미탐');
  const indices = new Map();
  for (const [i, p] of base.runs.core.pairs.entries()) {
    const key = group(p);
    if (!key) continue;
    if (!indices.has(key)) indices.set(key, []);
    indices.get(key).push(i);
  }
  for (const [key, ix] of indices) for (const [mode, run] of modes) {
    row(key, modeName(mode), metrics(ix.map(i => base.runs.core.pairs[i])), metrics(ix.map(i => run.pairs[i])));
  }
}
table('영역', ['영역'], p => p.area);
table('과제별 목표 규칙', ['영역','종류','모델','목표 규칙'], p => `${p.area} | ${p.task} | 합성 | ${p.rule}`);
table('아티팩트 종류', ['아티팩트'], p => p.artifact);
table('파일 종류 · 확장자', ['확장자'], p => p.task === '수집 파일 목록 대조' && p.ext);
print('\n## 실기록 · 모델별 실제 발화한 규칙\n');
const { scanned, replayed, reports, matched } = base.stats;
print(`대화 ${replayed}/${scanned}, 보고서 ${matched}/${reports} 연결. 복원 가능한 초안과 마지막 Stop을 별도 시점으로 셌다. 잘린 도구 인자 자체는 보고서로 세지 않았다. 지적 원문은 표에 포함하지 않는다. 실기록은 정답 짝이 없어 미탐률을 계산하지 않는다.\n`);
head('영역','종류','모델','규칙 ID','모드','시점 수','기준 지적','현재 지적');
const groups = runs => Object.groupBy(runs.observations, r => `${r.area} | ${r.task} | ${r.model}`);
const keys = list => list.flatMap(r => r.findings.map(f => f.split(':').at(-1)));
for (const [group, rows] of Object.entries(groups(base.runs.core))) for (const [mode, run] of modes) {
  const a = keys(rows), b = keys(groups(run)[group]);
  const rules = new Set([...a, ...b]);
  if (!rules.size) rules.add('—');
  for (const rule of rules) row(group, rule, modeName(mode), rows.length, a.filter(k => k === rule).length, b.filter(k => k === rule).length);
}
