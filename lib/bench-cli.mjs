// `lazyel route | feedback | outcome | models | selftest | bench | loop` — the command-line face of
// the benchmark router and its improvement loop.

import { join, resolve } from 'node:path';
import { UsageError, readJson } from './util.mjs';
import { loadConfig } from './config.mjs';
import { catalogOf, label, loadBench, readLog, recordsOf } from './bench-scores.mjs';
import { createPack, ingestPack, selftestKinds, submitResult } from './bench-selftest.mjs';
import { renderPlan, routePlan } from './bench-route.mjs';
import {
  addModel, applyPending, autoApply, listResearch, loopStatus, nextApply, observeEnv, observeModel, openFeedback, recordOutcome,
  refreshModels, removeModel, resolveSubtask, unmeasured,
} from './bench-loop.mjs';

// Schedule policy: called before any command when a pending bundle exists.
export function scheduledApply(home) {
  const config = loadConfig({ home });
  if (!config.coreOk) return null;
  const bench = loadBench({ home, config });
  if (bench.problems.length) return null;
  const result = autoApply({ bench, config, home });
  return result?.status === 'applied' ? `알림: 예약 적용 시각이 지나 대기 묶음 ${result.bundle}을 반영했다 (배정 변경 ${result.changes.length}개, 재비교 필요 ${result.heldBack.length}개). lazyel route --history` : null;
}

const pct = (score, max) => `${Math.round((score / max) * 1000) / 10}%`;

// Paths in a pack are this machine's paths, so a pack is made on the OS it runs on. `--pack` only
// states the intent and is checked against it.
const PACK_OS = { mac: 'darwin', win: 'win32', linux: 'linux' };
export function packPlatform(wanted, platform = process.platform) {
  if (wanted === undefined) return platform;
  if (!Object.hasOwn(PACK_OS, wanted)) throw new UsageError('--pack은 mac, win, linux 중 하나다');
  if (PACK_OS[wanted] !== platform) throw new UsageError(`팩 경로는 만든 PC의 경로다: ${wanted}용 팩은 그 OS의 PC에서 lazyel selftest로 만든다 (지금 ${platform})`);
  return platform;
}
const norm = (value) => (value === null || value === undefined ? '?' : pct(value, 1));
const list = (value) => (value === undefined ? null : String(value).split(',').map((item) => item.trim()).filter(Boolean));
function checkListed(flag, values, known) {
  const unknown = values.filter((value) => !known.includes(value));
  if (unknown.length || !values.length) throw new UsageError(`${flag}: 모르는 값 ${unknown.join(', ') || '(비어 있음)'}. 쓸 수 있는 것: ${known.join(', ')}`);
}

export function loadChecked(ctx) {
  const table = loadBench({ home: ctx.home, config: ctx.config });
  if (table.problems.length) throw new UsageError(`점수표가 깨졌다: ${table.problems.join('; ')}`);
  return table;
}

// Every loop command first notes what the host looks like now and the session's model.
function observe(bench, ctx) {
  const seen = observeEnv(bench, ctx.home, { env: ctx.env });
  const added = observeModel({ bench, config: ctx.config, home: ctx.home, raw: ctx.session?.model ?? null });
  const notes = [];
  if (seen.changed) notes.push(`알림: 안티 판 바뀜 ${seen.change.from}→${seen.change.to}. 이전 판 점수는 폴백으로만 쓰고, 게이트 아닌 종류 ${seen.change.retestKinds}개를 다시 재기로 표시했다`);
  if (added) notes.push(`알림: 새 모델 ${added.element}를 미측정으로 등록했다 (단계 ${added.levels.join('·')}). 재기 전에는 배정하지 않는다: lazyel selftest --new-models`);
  return notes;
}

function renderPack(result, say) {
  say(`자가 시험 팩 ${result.id} 만듦 (종류: ${result.kinds.join(', ')}, 문항 ${result.items}개, env ${result.env}, 난이도 ${Object.entries(result.levels ?? {}).map(([gen, level]) => `${gen} ${level}`).join(', ') || '-'})`);
  say(`폴더: ${result.packDir}`);
  const { workflow, swarm, mode } = result.capabilities;
  say(`실행 경로 감지: run_workflow ${workflow ? '있음' : '없음'}, swarm ${swarm ? '있음' : '없음'}${mode === 'manual' ? ' → 반자동(모델별 대화에 직접 붙여 넣기)으로 내림' : ''}`);
  // The short SHA-256 lets the person check a paste text before pasting it: ingest refuses a pack
  // whose paste text changed.
  for (const name of result.pastes) say(`붙여넣기: ${join(result.packDir, name)} (sha256 ${result.pasteShas[name].slice(0, 12)})`);
  say('붙여넣기 전에 지문을 맞춰 본다: 맥 shasum -a 256 <파일>, 윈도우 Get-FileHash <파일>. 다르면 붙여 넣지 않는다');
  if (result.research?.length) say(`재현 문항을 넣은 피드백 과제: ${result.research.join(', ')}`);
  say(`숨은 정답: Lazyel 홈 (팩 폴더 밖). 기준 배정: ${Object.entries(result.incumbents).map(([kind, pick]) => `${kind}=${pick ?? '없음'}`).join(', ')}`);
  if (result.hiddenGuard && !result.hiddenGuard.ok) say(`경고: ${result.hiddenGuard.warning}`);
  return say('다음: Antigravity 대화에 붙여넣기 글 하나를 그대로 넣는다. 좌석마다 결과를 lazyel bench submit으로 내고(사람 확인), 모든 좌석이 내면 붙여넣기 글 끝의 bench ingest 줄이 채점한다');
}

const OUTCOME = {
  supported: '지지됨 → 대기 묶음(적용 정책이 올 때 반영)',
  'needs-owner': '지지됨, 게이트 종류 → 주인 확인 제안만',
  kept: '기준 유지',
  'within-margin': '차이가 여유 이내 → 바꾸지 않음',
  'no-baseline': '기준 배정이 이 시험에 없다 → 비교 불가, 측정만 대기 묶음에 넣음',
  'not-reproduced': '피드백이 재현되지 않음 → 배정을 바꾸지 않음 (주인께 되물음)',
  'research-held': '피드백 과제가 지지되지 않음(입력·시험 문제 또는 주인 확인 필요) → 바꾸지 않음',
};

function renderIngest(result, say) {
  if (result.status === 'quota') {
    say(`한도 신호로 멈췄다: ${result.seen}`);
    say('채점·갱신을 하지 않았고 오늘은 자가 시험을 더 만들지 않는다. 다시 시도하거나 다른 모델로 넘기지 않는다');
    return 3;
  }
  if (result.status === 'waiting') {
    say(`아직 채점하지 않았다 (${result.id}): 결과가 오지 않은 좌석 ${result.missing.length}개 — ${result.missing.map((entry) => `${entry.seat} (results/${entry.file})`).join(', ')}`);
    for (const entry of result.ignored ?? []) say(`받지 않은 결과 파일: results/${entry.file} — 좌석 ${entry.claimed}의 표시(nonce)가 없거나 틀리다 (lazyel bench submit으로 낸 결과만 받는다)`);
    for (const entry of result.tampered ?? []) say(`경고: 좌석 ${entry.seat}의 결과 파일 results/${entry.file}이 bench submit으로 낸 뒤 바뀌었거나 없다 — 채점하면 무결성 감사에서 실패한다`);
    for (const problem of result.unreadable ?? []) say(`경고: ${problem} — 채점하기 전에 권한이나 잠금을 푼다`);
    say('채점은 팩마다 한 번뿐이라 모든 좌석의 결과가 모이면 그때 한다. 실패한 좌석도 error를 적은 결과를 낸다. 돌리지 않을 좌석은 {"answers": {}, "error": "돌리지 않음"}을 파일에 적고 lazyel bench submit <팩> <좌석> <그 파일>로 낸다');
    return 0;
  }
  if (result.status === 'empty') {
    say(`채점할 결과가 없다 (${result.id}). 좌석마다 lazyel bench submit으로 낸 결과가 있어야 한다`);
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
    const diff = decision.oldNorm !== undefined && decision.newNorm !== null ? ` (${decision.incumbent} ${norm(decision.oldNorm)} → ${decision.challenger} ${norm(decision.newNorm)}, 여유 ${decision.margin})` : '';
    say(`  기준 ${decision.incumbent ?? '없음'} → ${OUTCOME[decision.outcome]}${diff}`);
    if (decision.ceiling) {
      const { from, to } = decision.ceiling;
      say(`  천장(전원 만점) — 변별 안 됨${decision.by === 'time' || decision.by === 'speed-prior' ? ', 동점이라 시간으로 판단' : ''}. ${to > from ? `다음 팩 난이도 올림 ${from}→${to}` : `이미 최고 단계 ${from}: 더 어려운 생성기가 필요하다`}`);
    }
  }
  return say('피드백 과제는 lazyel feedback --list, 대기 묶음은 lazyel loop status로 본다. 적용 전에는 실제 배정이 바뀌지 않는다');
}

function renderResearch(tasks, say) {
  for (const p of tasks.problems ?? []) say(`피드백 과제 읽기 실패: ${p.file} (${p.reason})`);
  if (!tasks.length) return tasks.problems ? 4 : say('피드백 과제 없음');
  for (const task of tasks) {
    const last = task.history.findLast((entry) => entry.audit);
    say(`${task.id} [${task.status}] ${task.kind}${task.assigned ? ` (배정 ${task.assigned})` : ''}${task.category ? ` 분류 ${task.category}` : ''} — ${task.note}`);
    if (task.hypothesis) say(`  가설: ${task.hypothesis.claim} / 반론: ${task.hypothesis.counter} / ${task.hypothesis.premiseWarning}`);
    if (task.result?.diff !== null && task.result?.diff !== undefined) say(`  전후: ${norm(task.result.before)} → ${norm(task.result.after)} (차이 ${task.result.diff})`);
    if (task.question) say(`  주인께: ${task.question}`);
    say(`  근거: Lazyel 홈 bench/research/${task.id}.json${last?.audit ? `, bench/${last.audit}` : ''}${task.pack ? `, 팩 ${task.pack}` : ''}`);
  }
  return 0;
}

function renderHistory(bench, ctx, say) {
  const changes = readLog(ctx.home, 'changes.jsonl').slice(-20);
  say(changes.length ? `배정 변경 기록 (최근 ${changes.length}):` : '배정 변경 기록 없음');
  for (const change of changes) {
    say(`${change.at.slice(0, 16)} ${change.kind}@${change.env} ${change.old ?? '없음'} → ${change.new ?? '없음'} (${norm(change.oldNorm)} → ${norm(change.newNorm)}${change.margin !== undefined ? `, 여유 ${change.margin}` : ''}) ${change.reason}${change.bundle ? ` 묶음 ${change.bundle} [${change.policy}]` : ''}`);
  }
  for (const apply of readLog(ctx.home, 'applies.jsonl').slice(-5)) {
    say(`반영 ${apply.bundle} ${apply.at.slice(0, 16)} [${apply.policy}] 항목 ${apply.items.length}개, 변경 ${apply.changes}개${apply.conflicts.length ? `, 충돌 ${apply.conflicts.map((c) => `${c.key}:${c.rule}`).join(', ')}` : ''}`);
    for (const item of apply.heldBack ?? []) say(`  ${item.id}: ${item.reason}. 측정만 보존했다. 재비교 필요`);
  }
  const timing = nextApply(bench, ctx.home);
  if (timing.problem) say(`대기 묶음 건수 미상 — ${timing.problem}`);
  else say(`대기 묶음: ${timing.pending}개 — 적용 정책 ${timing.mode}${timing.mode === 'schedule' ? `, 다음 적용 ${timing.at ?? '없음'}` : ' (lazyel loop apply --release)'}`);
  for (const proposal of readLog(ctx.home, 'proposals.jsonl').slice(-5)) say(`주인 확인 제안: ${proposal.kind} ${proposal.old} → ${proposal.new} (${norm(proposal.oldNorm)} → ${norm(proposal.newNorm)})`);
  return renderResearch(listResearch(ctx.home), say);
}

function renderStatus(status, say) {
  say(`env ${status.env}, 안티 판 ${status.edition ?? '미기록'}${status.editionChange ? ` (바뀜 ${status.editionChange.from}→${status.editionChange.to}, ${status.editionChange.at.slice(0, 10)})` : ''}`);
  say(`미측정 모델·단계: ${status.unmeasured.join(', ') || '없음'} (측정 전에는 배정하지 않는다)`);
  const retest = Object.entries(status.retest);
  say(`다시 재기 대기: ${retest.map(([kind, entry]) => `${kind}(${entry.reasons.map((reason) => reason.type).join('·')})`).join(', ') || '없음'}`);
  say(`열린 피드백 과제: ${status.research.map((task) => `${task.id} ${task.kind} [${task.status}]`).join(', ') || '없음'}`);
  if (status.pending.problem) say(`대기 묶음 건수 미상 — ${status.pending.problem}`);
  else say(`대기 묶음: ${status.pending.count}개 (변경 ${status.pending.changes}) — 적용 ${status.pending.next.mode}${status.pending.next.mode === 'schedule' ? `, 다음 ${status.pending.next.at ?? '없음'}` : ', lazyel loop apply --release 때'}`);
  say(`최근 배정 변경: ${status.changes.map((change) => `${change.kind} ${change.old}→${change.new}`).join(', ') || '없음'}`);
  if (status.proposals.length) say(`주인 확인 제안: ${status.proposals.map((p) => `${p.kind} ${p.old}→${p.new}`).join(', ')}`);
  if (status.quotaHold) say(`한도 보류: ${status.quotaHold.day} ${status.quotaHold.seen}`);
  return 0;
}

function renderModels(bench, ctx, say) {
  const catalog = catalogOf(bench, ctx.home);
  const missing = new Set(unmeasured(bench, ctx.home));
  for (const [model, spec] of Object.entries(catalog)) {
    const levels = spec.levels.map((level) => {
      const kinds = Object.keys(bench.kinds).filter((kind) => recordsOf(bench, ctx.home, kind).some((record) => record.model === model && record.level === level)).length;
      return missing.has(label(model, level)) ? `${level} 미측정` : `${level} ${kinds}종류`;
    });
    say(`${model} (${spec.slug}): ${levels.join(', ')}`);
  }
  for (const [name, why] of Object.entries(bench.catalog.ignore ?? {})) say(`무시: ${name} — ${why}`);
  return 0;
}

export function benchCommand(command, positional, flags, ctx) {
  const { say } = ctx;
  const bench = loadChecked(ctx);
  // With --json stdout is one document for a program; the notes go beside it.
  for (const note of observe(bench, ctx)) flags.json ? ctx.stderr.write(`${note}\n`) : say(note);
  const common = { bench, config: ctx.config, home: ctx.home };

  if (command === 'route') {
    if (flags.history) return renderHistory(bench, ctx, say);
    if (positional.length !== 1) throw new UsageError('lazyel route <파일|폴더> [--task "…"] [--json] | route --history');
    const plan = routePlan({ ...common, input: resolve(ctx.workspace, positional[0]), task: flags.task ?? '', env: ctx.env });
    say(flags.json ? JSON.stringify(plan, null, 2) : renderPlan(bench, ctx.config, plan));
    return plan.incomplete ? 4 : 0;
  }
  if (command === 'feedback') {
    if (flags.list) {
      const tasks = listResearch(ctx.home);
      return flags.json ? say(JSON.stringify(tasks.problems ? {tasks,problems:tasks.problems} : tasks, null, 2)) : renderResearch(tasks, say);
    }
    if (positional.length !== 2) throw new UsageError('lazyel feedback <배정·하위 작업 ID> "무엇이 틀렸는지" [--kind 종류] [--expect "정답 예시"] | feedback --list');
    const task = openFeedback({ ...common, ref: positional[0], note: positional[1], kind: flags.kind?.[0] ?? null, expect: flags.expect?.[0] ?? null });
    say(`피드백 과제 ${task.id} 열림 [${task.status}] 종류 ${task.kind}${task.assigned ? `, 그때 배정 ${task.assigned}` : ''}. ${task.kind}를 다시 재기로 표시했다`);
    if (task.question) return say(`주인께: ${task.question}`);
    return say(`다음: lazyel selftest ${task.kind} — 재현 문항이 들어간 팩을 만든다. 재현(배정 모델이 실제로 틀리는지)이 먼저이고, 재현되지 않으면 배정을 바꾸지 않는다`);
  }
  if (command === 'outcome') {
    const [id, verdict] = positional;
    if (positional.length !== 2 || !['ok', 'fail'].includes(verdict)) throw new UsageError('lazyel outcome <하위 작업 ID> ok|fail [--retries N] [--seconds S]');
    const found = resolveSubtask(ctx.home, id);
    if (!found?.subtask) throw new UsageError(`하위 작업 기록이 없다: ${id}`);
    if (!found.subtask.assignment.model) throw new UsageError(`${id}: 배정된 모델이 없던 하위 작업이다`);
    if (!/^\d+$/.test(flags.retries ?? '0')) throw new UsageError('--retries는 0 이상의 정수다');
    if (!/^\d+(?:\.\d+)?$/.test(flags.seconds ?? '0')) throw new UsageError('--seconds는 초 단위 수다 (예: 12)');
    const result = recordOutcome({ bench, home: ctx.home, plan: found.plan, subtask: found.subtask, ok: verdict === 'ok', retries: Number(flags.retries ?? 0), seconds: flags.seconds === undefined ? null : Number(flags.seconds) });
    if (result.problems) say(`실사용 부분 집계 — ${result.problems.join(', ')}`);
    say(`실사용 기록: ${result.entry.kind} ${result.entry.model}:${result.entry.level}@${result.entry.env} ${verdict} (누적 ${result.n}건, 실패 ${result.failed}건, ${pct(result.failed, result.n)})`);
    return result.flagged ? say(`실패율이 기준을 넘어 ${result.entry.kind}를 다시 재기로 표시했다`) : 0;
  }
  if (command === 'models') {
    const [sub = 'list', arg] = positional;
    if (sub === 'list') return renderModels(bench, ctx, say);
    if (sub === 'add') {
      if (!arg) throw new UsageError('lazyel models add <모델 ID>');
      const result = addModel({ ...common, raw: arg });
      if (result.status === 'not-element') throw new UsageError(`${arg}: 계열 이름 뒤 원소 이름 모델만 자동 등록한다. 다른 모델은 config/bench-scores.json catalog에 한 줄 넣는다`);
      if (result.status === 'known') return say(`${result.element}: 이미 목록에 있다`);
      if (result.status === 'ignored') return say(`${result.element}: 무시 목록 — ${result.why}`);
      return say(`${result.element} 등록 (${result.slug}, 단계 ${result.levels.join('·')} 모두 미측정). 측정 전에는 배정하지 않는다: lazyel selftest --new-models`);
    }
    if (sub === 'remove') {
      if (!arg) throw new UsageError('lazyel models remove <원소 이름>');
      const listed = Object.keys(catalogOf(bench, ctx.home));
      if (!listed.includes(arg)) throw new UsageError(`${arg}: 배정 목록에 없어 뺄 것이 없다. 원소 이름으로 준다 (목록: ${listed.join(', ')})`);
      const result = removeModel({ ...common, name: arg });
      say(`${arg}를 배정 목록에서 뺐다`);
      for (const change of result.changes) say(`  ${change.kind}: ${change.old} → ${change.new ?? '배정 없음'} (다음 순위, 기록함)`);
      return 0;
    }
    if (sub === 'refresh') {
      // The core makes no network calls (doctor safety.static); the person fetches the public feed.
      if (!flags.from) return say(`새 모델 목록은 사람이 받는다: curl -o releases.json ${bench.catalog.releases} 뒤 lazyel models refresh --from releases.json (받지 않으면 건너뛴다)`);
      let feed;
      try { feed = readJson(resolve(ctx.workspace, flags.from)); } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        throw new UsageError(`${flags.from}: JSON이 아니다. 받은 파일이 오류 페이지가 아닌지 본다`);
      }
      const found = refreshModels({ ...common, feed });
      for (const entry of found) say(`${entry.id} (${entry.date}): ${entry.status === 'added' ? `새로 등록 → ${entry.element} 미측정` : entry.status === 'known' ? '이미 있음' : entry.status === 'ignored' ? '무시 목록' : entry.status === 'removed' ? '뺀 모델 (다시 넣으려면 lazyel models add)' : '원소 이름 아님'}`);
      return 0;
    }
    throw new UsageError('lazyel models [list] | add <모델 ID> | remove <원소> | refresh [--from <파일>]');
  }
  if (command === 'selftest') {
    let kinds = positional;
    let swarmCandidates = list(flags.candidates);
    if (flags['new-models']) {
      const fresh = unmeasured(bench, ctx.home);
      if (!fresh.length) return say('미측정 모델·단계가 없다');
      kinds = selftestKinds(bench);
      swarmCandidates ??= [...new Set([...fresh, ...(bench.loop.candidates?.swarm ?? [])])];
    }
    if (!kinds.length) throw new UsageError(`lazyel selftest <종류>... | --new-models (합성 시험이 있는 종류: ${selftestKinds(bench).join(', ')})`);
    // A seat or a tier nobody knows would be left out of the pack without a word, and the pack would
    // still use up one of the day's.
    if (flags.candidates !== undefined) {
      const known = Object.entries(catalogOf(bench, ctx.home)).flatMap(([model, spec]) => spec.levels.map((level) => label(model, level)));
      checkListed('--candidates', list(flags.candidates), known);
    }
    const tiers = list(flags.tiers);
    if (tiers) checkListed('--tiers', tiers, Object.entries(ctx.config.elements.seats).filter(([seat, element]) => element && !seat.startsWith('other.')).map(([seat]) => seat));
    if (flags.level !== undefined && !/^[1-3]$/.test(flags.level)) throw new UsageError('--level은 1, 2, 3 중 하나다');
    const result = createPack({
      ...common, kinds, out: flags.out ? resolve(ctx.workspace, flags.out) : null, env: ctx.env,
      swarmCandidates, workflowTiers: tiers, data: flags.data ? resolve(ctx.workspace, flags.data) : null,
      level: flags.level === undefined ? null : Number(flags.level),
      platform: packPlatform(flags.pack),
    });
    return flags.json ? say(JSON.stringify(result, null, 2)) : renderPack(result, say);
  }
  if (command === 'bench') {
    const [sub, target, seat, file] = positional;
    const usage = 'lazyel bench ingest <팩 폴더|팩 ID> | bench submit <팩 폴더|팩 ID> <좌석: workflow|모델:단계> <결과 JSON 파일>';
    if (sub === 'submit') {
      if (positional.length !== 4) throw new UsageError(usage);
      const done = submitResult({ ...common, target, seat, file: resolve(ctx.workspace, file) });
      if (flags.json) return say(JSON.stringify(done, null, 2));
      say(`좌석 ${done.seat}의 결과를 받았다 (${done.id}): ${join(done.packDir, done.file)} (sha256 ${done.sha.slice(0, 12)})${done.error ? `, error: ${done.error}` : ''}`);
      return say(done.waiting.length ? `아직 내지 않은 좌석: ${done.waiting.join(', ')}. 모두 내면 bench ingest가 채점한다` : '모든 좌석이 냈다. 다음: lazyel bench ingest로 채점한다');
    }
    if (sub !== 'ingest' || !target || positional.length !== 2) throw new UsageError(usage);
    const result = ingestPack({ ...common, target });
    if (flags.json) {
      say(JSON.stringify(result, null, 2));
      return result.status === 'graded' || result.status === 'waiting' ? 0 : result.status === 'audit-fail' ? 1 : result.status === 'quota' ? 3 : 4;
    }
    return renderIngest(result, say);
  }
  if (command === 'loop') {
    const [sub = 'status'] = positional;
    if (sub === 'status') {
      const status = loopStatus({ ...common, env: ctx.env });
      return flags.json ? say(JSON.stringify(status, null, 2)) : renderStatus(status, say);
    }
    if (sub === 'apply') {
      const result = applyPending({ ...common, release: flags.release === true });
      if (result.status === 'empty') return say('대기 묶음이 비어 있다');
      if (result.status === 'waiting') return say(`적용하지 않았다: 정책 ${result.policy}${result.next ? `, 다음 적용 ${result.next}` : ''}. 릴리스 때 lazyel loop apply --release`);
      say(`반영 묶음 ${result.bundle}: 항목 ${result.items}개, 배정 변경 ${result.changes.length}개`);
      for (const change of result.changes) say(`  ${change.kind}@${change.env} ${change.old} → ${change.new} (${norm(change.oldNorm)} → ${norm(change.newNorm)})`);
      for (const item of result.heldBack) say(`  ${item.id}: ${item.reason}. 측정만 보존했다. 현재 배정(${item.current ?? '없음'})과 다시 비교한다`);
      for (const conflict of result.conflicts) say(`  충돌 ${conflict.key}: ${conflict.kept} 채택 (${conflict.rule === 'larger-n' ? '표본 큰 쪽' : '최신'}), ${conflict.dropped} 버림`);
      return 0;
    }
    if (sub === 'publish') {
      return import('./bench-publish.mjs').then(({ publish, renderPublish }) => {
        const result = publish({ ...common, repo: flags.repo ? resolve(ctx.workspace, flags.repo) : null, push: flags.push === true, env: ctx.env });
        return flags.json ? say(JSON.stringify(result, null, 2)) : renderPublish(result, say);
      });
    }
    throw new UsageError('lazyel loop status | apply [--release] | publish [--repo <폴더>] [--push]');
  }
  throw new UsageError(`모르는 명령: ${command}`);
}
