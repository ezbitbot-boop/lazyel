// How the gates have fared in this workspace's closed runs. A report sent back costs a turn; this
// counts, per gate, how often that turn came back corrected and how often the run was closed with
// the finding still in it. A gate that is never corrected is a candidate for removal, one that
// never fires is not earning its place. lazyargon's observe mode kept such a tally; written anew.
// Money and tokens are not counted here: the pool ledger holds the estimates.

import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { closedOutcome, listRuns, readSteps } from './run.mjs';
import { VERDICT_WORD } from './util.mjs';

// The mark a closed report leaves on an unbacked claim, and the wording older reports carry.
const UNBACKED_MARKS = ['[확인 기록 없음]', '[영수증 없음]'];

// name, the flag a returned report leaves in run.json, and what the closed run still shows if the
// return was not acted on.
const GATES = [
  ['stale', '낡은 확인 기록', (run) => run.staleReturns ?? 0, (_run, _dir, outcome) => outcome !== 'verified'],
  ['docFacts', '문서 필수 항목', (run) => run.coverageReturned === true, (run) => hasUnverified(run, '문서 필수 항목')],
  ['docSymbols', '문서 식별자', (run) => run.docReturns > 0, (run) => hasUnverified(run, '문서 식별자')],
  ['claims', '확인 기록 없는 주장', (run) => run.claimReturns > 0, (_run, dir) => {
    try {
      const file = join(dir, 'report.md');
      if (!lstatSync(file).isFile()) return null;
      const report = readFileSync(file, 'utf8');
      if (!report.trim()) return null;
      return UNBACKED_MARKS.some(mark => report.includes(mark));
    } catch (error) {
      if (['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) return null;
      throw error;
    }
  }],
  ['impact', '영향 시험 빈틈', (run) => run.impactShown === true, (run) => hasUnverified(run, '영향 시험')],
];

const hasUnverified = (run, label) => (run.reportExtra?.unverified ?? []).some((pair) => pair?.[0] === label);

export function gateStats(workspace) {
  const stats = {
    closed: 0,
    outcomes: {},
    gates: Object.fromEntries(GATES.map(([key]) => [key, { returned: 0, corrected: 0 }])),
    checks: { rounds: 0, failed: 0, repeats: 0, flaky: 0 },
    escalations: 0,
    holds: 0,
  };
  const problems = [];
  for (const found of listRuns(workspace, {problems})) {
    const { run, dir } = found;
    if (run.state !== 'closed') continue;
    stats.closed += 1;
    let history;
    try { history = readSteps(found); }
    catch (error) {
      if (!error.code) throw error;
      history = {steps:[], chainOk:false};
    }
    const { steps, chainOk } = history;
    if (!chainOk) stats.incomplete = (stats.incomplete ?? 0) + 1;
    const outcome = closedOutcome(run, steps);
    stats.outcomes[outcome] = (stats.outcomes[outcome] ?? 0) + 1;
    for (const [key, , returned, left] of GATES) {
      const count = Number(returned(run));
      if (!Number.isSafeInteger(count) || count <= 0) continue;
      const gate = stats.gates[key];
      gate.returned += count;
      if (count > 1) gate.repeated = (gate.repeated ?? 0) + count - 1;
      if (outcome === 'cancelled') continue;
      const unresolved = left(run, dir, outcome);
      if (unresolved === null) gate.unknown = (gate.unknown ?? 0) + 1;
      else if (!unresolved) gate.corrected += 1;
    }
    for (const step of steps) {
      if (step.type === 'check' && step.cmd) {
        stats.checks.rounds += 1;
        if (step.verdict === 'failed') stats.checks.failed += 1;
        if (step.repeat) stats.checks.repeats += 1;
        if (step.flaky) stats.checks.flaky += 1;
      }
      if (step.type === 'escalate') stats.escalations += 1;
      if (step.type === 'hold' || (step.type === 'effect' && step.status === 'uncertain')) stats.holds += 1;
    }
  }
  if (problems.length) stats.unreadable = problems.length;
  return stats;
}

const OUTCOME_WORD = { ...VERDICT_WORD, cancelled: '취소', blocked: '시작 거절', stopped: '시작 전 멈춤' };

export function statsLines(stats) {
  const warnings = [];
  if (stats.unreadable) warnings.push(`부분 집계 — 읽지 못한 실행 ${stats.unreadable}개`);
  if (stats.incomplete) warnings.push(`부분 집계 — 단계 기록이 불완전한 실행 ${stats.incomplete}개. 확인 횟수는 읽은 기록만 센다`);
  if (!stats.closed) return warnings.length ? warnings : ['닫힌 실행이 없다. 셀 것이 없다'];
  // The order of VERDICT_WORD, not the order the runs happened to close in.
  const outcomes = Object.keys(OUTCOME_WORD).filter((key) => stats.outcomes[key])
    .map((key) => `${OUTCOME_WORD[key]} ${stats.outcomes[key]}`).join(', ');
  return [
    ...warnings,
    `닫힌 실행 ${stats.closed}개: ${outcomes}`,
    ...GATES.map(([key, label]) => {
      const { returned, corrected, unknown, repeated } = stats.gates[key];
      if (repeated) return `${label}: 되돌림 ${returned}번, 실행 ${returned - repeated}개 중 ${corrected}개 고쳐서 닫음`;
      return `${label}: ${returned ? `되돌림 ${returned}번 중 ${corrected}번 고쳐서 닫음` : '되돌린 적 없음'}${unknown ? `, 보고서 미확인 ${unknown}건` : ''}`;
    }),
    `완료 확인 ${stats.checks.rounds}번: 실패 ${stats.checks.failed}, 바뀐 것 없는 재실행 ${stats.checks.repeats}, 불안정 ${stats.checks.flaky}`,
    `승급 ${stats.escalations}번, 보류 ${stats.holds}번`,
    '비용은 세지 않는다. 추정 범위는 풀 원장에 있다 (lazyel pool)',
  ];
}
