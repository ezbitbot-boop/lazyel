// `lazyel selftest | bench` — the command-line face of the benchmark router.

import { UsageError } from './util.mjs';
import { loadBench } from './bench-scores.mjs';
import { createPack, ingestPack, selftestKinds } from './bench-selftest.mjs';

const pct = (score, max) => `${Math.round((score / max) * 1000) / 10}%`;
const list = (value) => (value === undefined ? null : String(value).split(',').map((item) => item.trim()).filter(Boolean));

function bench(ctx) {
  const table = loadBench({ home: ctx.home, config: ctx.config });
  if (table.problems.length) throw new UsageError(`점수표가 깨졌다: ${table.problems.join('; ')}`);
  return table;
}

function renderPack(result, say) {
  say(`자가 시험 팩 ${result.id} 만듦 (종류: ${result.kinds.join(', ')}, 문항 ${result.items}개, env ${result.env})`);
  say(`폴더: ${result.packDir}`);
  const { workflow, swarm, mode } = result.capabilities;
  say(`실행 경로 감지: run_workflow ${workflow ? '있음' : '없음'}, swarm ${swarm ? '있음' : '없음'}${mode === 'manual' ? ' → 반자동(모델별 대화에 직접 붙여 넣기)으로 내림' : ''}`);
  for (const name of result.pastes) say(`붙여넣기: ${result.packDir}/${name}`);
  say(`숨은 정답: Lazyel 홈 (팩 폴더 밖). 기준 배정: ${Object.entries(result.incumbents).map(([kind, pick]) => `${kind}=${pick ?? '없음'}`).join(', ')}`);
  return say(`다음: Antigravity 대화에 붙여넣기 글 하나를 그대로 넣는다. 결과가 results/에 생기면 lazyel bench ingest "${result.packDir}"`);
}

const OUTCOME = {
  supported: '지지됨 → 대기 묶음(적용 정책이 올 때 반영)',
  'needs-owner': '지지됨, 게이트 종류 → 주인 확인 제안만',
  kept: '기준 유지',
  'within-margin': '차이가 여유 이내 → 바꾸지 않음',
  'no-baseline': '기준 배정이 이 시험에 없다 → 비교 불가, 측정만 대기 묶음에 넣음',
};

function renderIngest(result, say) {
  if (result.status === 'quota') {
    say(`한도 신호로 멈췄다: ${result.seen}`);
    say('채점·갱신을 하지 않았고 오늘은 자가 시험을 더 만들지 않는다. 다시 시도하거나 다른 모델로 넘기지 않는다');
    return 3;
  }
  if (result.status === 'empty') {
    say(`채점할 결과가 없다 (${result.id}). results/ 폴더에 후보 결과 JSON이 있어야 한다`);
    for (const entry of result.skipped) say(`- ${entry.file}: ${entry.error}`);
    return 4;
  }
  if (result.status === 'audit-fail') {
    say(`무결성 감사 실패 (${result.id}) — 점수표·배정에 아무것도 반영하지 않았다:`);
    for (const finding of result.audit.findings) say(`- ${finding}`);
    return 1;
  }
  say(`자가 시험 ${result.id} 채점 (env ${result.env})`);
  say('무결성 감사: 통과 (채점기·정답 그대로, 정답 노출 없음, 문항 전부 답함, 입력 그대로)');
  for (const entry of result.skipped) say(`건너뜀 ${entry.file}${entry.candidate ? ` ${entry.candidate}` : ''}: ${entry.error}`);
  for (const decision of result.decisions) {
    const rows = decision.ranking.map((row) => `${row.label} ${row.score}/${row.max} (${pct(row.score, row.max)})${row.time_s ? ` ${row.time_s}초` : ''}${row.wrong.length ? ` 틀림 ${row.wrong.join(',')}` : ''}`);
    say(`${decision.kind}: ${rows.join(' | ')}`);
    const diff = decision.oldNorm !== undefined && decision.newNorm !== null ? ` (${decision.incumbent} ${pct(decision.oldNorm, 1)} → ${decision.challenger} ${pct(decision.newNorm, 1)}, 여유 ${decision.margin})` : '';
    say(`  기준 ${decision.incumbent ?? '없음'} → ${OUTCOME[decision.outcome]}${diff}`);
  }
  return say('대기 묶음은 lazyel loop status로 본다. 적용 전에는 실제 배정이 바뀌지 않는다');
}

export function benchCommand(command, positional, flags, ctx) {
  const { say } = ctx;
  if (command === 'selftest') {
    const table = bench(ctx);
    const kinds = positional.length ? positional : [];
    if (!kinds.length) throw new UsageError(`lazyel selftest <종류>... (합성 시험이 있는 종류: ${selftestKinds(table).join(', ')})`);
    const result = createPack({
      bench: table, config: ctx.config, home: ctx.home, kinds, out: flags.out ?? null, env: ctx.env,
      swarmCandidates: list(flags.candidates), workflowTiers: list(flags.tiers),
    });
    return flags.json ? say(JSON.stringify(result, null, 2)) : renderPack(result, say);
  }
  if (command === 'bench') {
    const [sub, target] = positional;
    if (sub !== 'ingest' || !target || positional.length !== 2) throw new UsageError('lazyel bench ingest <팩 폴더|팩 ID>');
    const result = ingestPack({ bench: bench(ctx), config: ctx.config, home: ctx.home, target });
    if (flags.json) {
      say(JSON.stringify(result, null, 2));
      return result.status === 'graded' ? 0 : result.status === 'audit-fail' ? 1 : result.status === 'quota' ? 3 : 4;
    }
    return renderIngest(result, say);
  }
  throw new UsageError(`모르는 명령: ${command}`);
}
