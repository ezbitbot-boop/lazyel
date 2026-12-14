// Per-task orchestration method choice from a measured table (config/method-table.json).
// Picks the cheapest method within margin of the best accuracy, subject to the stage gain rule
// and the active worker cap.

import { seatFor } from './elements.mjs';
import { HARD } from './util.mjs';

const EPS = 1e-12;

export const methodKey = (c) => `${c.shape}/${c.role}`;

function methodWorkers(spec) {
  return Math.max(1, spec.bestOf ?? 1, ...spec.stages.map((stage) => Math.max(stage.workers ?? 1, stage.subagents ?? 1)));
}

function resolveStages(name, methods, elements) {
  const spec = methods.methods[name];
  if (!spec) return [];
  return spec.stages.map((stage) => {
    const element = stage.seat.startsWith('other.')
      ? (elements?.seats && Object.hasOwn(elements.seats, stage.seat) ? elements.seats[stage.seat] : null)
      : (elements ? seatFor(stage.seat, elements).element : null);
    return {
      part: stage.part,
      seat: stage.seat,
      element,
      workers: stage.workers ?? spec.bestOf ?? 1,
      ...(stage.testFirst ? { testFirst: true } : {}),
      ...(stage.split ? { split: true } : {}),
      ...(stage.board ? { board: true } : {}),
      ...(stage.fix ? { fix: true } : {}),
      ...(stage.keyword ? { keyword: stage.keyword } : {}),
      ...(stage.subagents !== undefined ? { subagents: stage.subagents } : {}),
    };
  });
}

const byCost = (a, b) => (
  (a.tokens - b.tokens)
  || (a.stageCount - b.stageCount)
  || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
);

// A parallel method earns its place only where the work really splits. On tasks that do not, the
// bench rows show it running one worker with extra overhead (swarm `no pieces`, a subagent keyword
// with one session file), which measures a single worker, not the method. So a candidate with more
// than one worker is considered only for the `split` shape, and not even there when half or more
// of its rows fell back to one worker.
function whyNotParallel(candidate, shape) {
  if (candidate.workers <= 1) return null;
  if (shape !== 'split') return 'not-split';
  if (candidate.fellBack / candidate.n >= 0.5) {
    return `${candidate.name}: 절반 이상 나눠지지 않아 단일과 같았다 (${candidate.fellBack}/${candidate.n})`;
  }
  return null;
}

function rank(candidates, rule) {
  const remaining = candidates.filter((m) => !candidates.some((f) => (
    f.stageCount < m.stageCount
    && m.rate < f.rate + rule.stageGain * (m.stageCount - f.stageCount) - EPS
    && m.tokens > f.tokens
  )));
  const best = Math.max(...remaining.map((x) => x.rate));
  return remaining.filter((x) => x.rate >= best - rule.margin - EPS).sort(byCost);
}

export function pickMethod(c, { methods, table, elements, workerCap, auto = 'off' } = {}) {
  const key = methodKey(c);
  if (c.researchTask && methods.methods['research-verify']) {
    return {
      key, method: 'research-verify', stages: resolveStages('research-verify', methods, elements),
      source: 'policy', reason: '출처를 요구한 다측면 조사: 초안 뒤 별도 세션의 검증자 한 명이 원문을 대조한다',
      fallback: null, workerCap: c.delegation === 'forbidden' ? 0 : 1,
    };
  }
  const rule = methods.rule;
  const rowMap = table?.rows && Object.hasOwn(table.rows, key) ? table.rows[key] : null;

  const all = [];
  for (const [name, row] of Object.entries(rowMap ?? {})) {
    if (!Object.hasOwn(methods.methods, name)) continue;
    if (row.n < rule.minRuns) continue;
    const spec = methods.methods[name];
    if (spec.stages.some((stage) => Object.hasOwn(stage, 'lz'))) continue;
    all.push({
      name,
      n: row.n,
      pass: row.pass,
      rate: row.pass / row.n,
      tokens: row.tokens,
      wallSec: row.wallSec,
      fellBack: row.fellBack ?? 0,
      stageCount: spec.stages.length,
      workers: methodWorkers(spec),
    });
  }
  const candidates = all.filter((x) => !whyNotParallel(x, c.shape));
  // Said only when the table's own winner was the one set aside, and only for split work: elsewhere
  // parallel methods are out by rule, which is not a fallback of this run.
  const winnerWhy = all.length ? whyNotParallel(rank(all, rule)[0], c.shape) : null;
  const note = winnerWhy === 'not-split' ? null : winnerWhy;
  const picked = chooseMethod(c, candidates, { key, methods, elements, workerCap, auto });
  if (!note) return picked;
  return { ...picked, fallback: picked.fallback ? `${note}; ${picked.fallback}` : note };
}

function chooseMethod(c, candidates, { key, methods, elements, workerCap, auto }) {
  const rule = methods.rule;
  const cap = c.delegation === 'forbidden' ? 0 : (workerCap ?? c.workerCap ?? 0);

  if (!candidates.length) {
    const method = methods.start[c.shape];
    return {
      key,
      method,
      stages: resolveStages(method, methods, elements),
      source: 'start',
      reason: `표에 ${key} 기록이 없어 단일로 시작한다 (기본 ${method})`,
      fallback: null,
    };
  }

  const isAllowed = (x) => (cap === 0 ? x.stageCount === 1 && x.workers <= 1 : x.workers <= cap);
  // The table measures a mixed hard/implement population. For authored docs, check
  // requirements first rather than treating the cheapest aggregate winner as a doc result.
  const docMethod = c.documentTask && key === 'hard/implement' && c.delegation !== 'forbidden'
    ? candidates.find((x) => x.name === 'test-first' && isAllowed(x))
    : null;
  const winner = docMethod || rank(candidates, rule)[0];
  const marginPct = Number((rule.margin * 100).toFixed(2));

  if (!isAllowed(winner)) {
    if (cap === 0 && auto === 'table' && c.delegation !== 'forbidden') {
      const autoCap = Math.min(winner.workers, HARD.parallelCap);
      return {
        key,
        method: winner.name,
        stages: resolveStages(winner.name, methods, elements),
        source: 'table',
        reason: `${key} 표: ${winner.name} 통과 ${winner.pass}/${winner.n}, 토큰 중앙 ${Math.round(winner.tokens)}, 같은 정확도(-${marginPct}%p) 중 가장 쌈`,
        fallback: `표가 ${winner.name}를 골라 이번 실행만 일꾼 ${autoCap} (lz.auto: table)`,
        workerCap: autoCap,
      };
    }
    const allowed = candidates.filter(isAllowed);
    const alt = allowed.length ? rank(allowed, rule)[0] : null;
    const pickedName = alt ? alt.name : methods.start[c.shape];
    const fallback = cap === 0
      ? `표에서는 ${winner.name}가 이기지만 서브에이전트가 꺼져 있어(lz.workers) ${pickedName}로 간다`
      : `표에서는 ${winner.name}가 이기지만 일꾼 한도(${cap})를 넘어 ${pickedName}로 간다`;
    const reason = alt
      ? `${key} 표: ${alt.name} 통과 ${alt.pass}/${alt.n}, 토큰 중앙 ${Math.round(alt.tokens)}, 같은 정확도(-${marginPct}%p) 중 가장 쌈`
      : `${key} 표: ${winner.name} 통과 ${winner.pass}/${winner.n}, 토큰 중앙 ${Math.round(winner.tokens)}, 같은 정확도(-${marginPct}%p) 중 가장 쌈 (${cap === 0 ? '단일 ' : ''}대안 없어 기본 ${pickedName})`;
    return {
      key,
      method: pickedName,
      stages: resolveStages(pickedName, methods, elements),
      source: 'table',
      reason,
      fallback,
    };
  }

  return {
    key,
    method: winner.name,
    stages: resolveStages(winner.name, methods, elements),
    source: 'table',
    reason: docMethod
      ? `어려운 문서 작성은 요구사항 누락을 먼저 점검한다 (${key} 표: ${winner.name} 통과 ${winner.pass}/${winner.n})`
      : `${key} 표: ${winner.name} 통과 ${winner.pass}/${winner.n}, 토큰 중앙 ${Math.round(winner.tokens)}, 같은 정확도(-${marginPct}%p) 중 가장 쌈`,
    fallback: null,
  };
}
