// Report: built from the run record and its receipts. The outcome word comes from exit codes and
// recorded verdicts only, so the worker's prose cannot certify its own work.

import { VERDICT_WORD, oneLine, sha256 } from './util.mjs';
import { reportLines } from './guards/report-lines.mjs';
import { findClaims } from './guards/claims.mjs';
import { checkExists } from './guards/exists.mjs';
import { lintSlop } from './guards/slop.mjs';
import { unbackedFigures } from './guards/figures.mjs';
import { SWEEP_WORD, sweepingClaims } from './guards/sweeping.mjs';
import { effectClaim } from './guards/effect-claims.mjs';
import { retraceArtifacts } from './guards/artifacts.mjs';
import { redactRecord, redactSecrets } from './guards/redact.mjs';
import {stagnation} from './guards/stagnation.mjs';
import { runAgain } from './guards/flaky.mjs';

export function verifyChain(lines) {
  let prev = '0';
  for (const line of lines) {
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      return false;
    }
    const { h, ...rest } = record;
    if (rest.prev !== prev || sha256(prev + JSON.stringify(rest)).slice(0, 16) !== h) return false;
    prev = h;
  }
  return true;
}

export function latestChecks(run, steps) {
  const wanted = run.brief?.done?.length ?? 0;
  const latest = new Map();
  const bindingRequired = steps.some(s => s.type === 'open' && s.checkBindingVersion === 1);
  for (const step of steps) if (step.type === 'check') {
    const matches = (!bindingRequired && step.binding === undefined) || step.binding === checkBinding(run, step.index, step.fingerprint);
    latest.set(step.index, matches ? step : null);
  }
  return Array.from({ length: wanted }, (_, index) => latest.get(index) ?? null);
}

// A hold is anything whose outcome nobody has seen: an effect recorded as uncertain, or a quota
// refusal. It stays until a person releases it with `lazyel resolve`; nothing is run again for it.
export function openHolds(steps) {
  const resolved = new Set(steps.filter((s) => s.type === 'resolve').map((s) => s.target));
  return steps.filter((s) => ((s.type === 'effect' && s.status === 'uncertain') || s.type === 'hold') && !resolved.has(s.id));
}

// The effects as they stand: one a person saw done when releasing its hold carries the receipt given then.
export function settledEffects(steps) {
  const seen = new Map(steps.filter((s) => s.type === 'resolve' && s.status === 'done').map((s) => [s.target, s.receipt]));
  return steps.filter((s) => s.type === 'effect').map((s) => (seen.has(s.id) ? { ...s, status: 'done', receipt: seen.get(s.id) } : s));
}

// The escape line is the fifth line. Briefs written before it existed hash as they always did, and
// so do briefs without assumptions.
export function briefText(brief) {
  const doneLine = brief.noCheck
    ? `없음 (${brief.noCheck})`
    : brief.done.map((item) => `${item.finalOnly ? '최종: ' : ''}\`${item.cmd}\` → 종료 ${item.expect}`).join(' ; ');
  const owner = brief.ownerChecks?.length ? ` ; 사용자 확인: ${JSON.stringify(brief.ownerChecks)}` : '';
  const escape = brief.escape ? `탈출구: ${brief.escape}\n` : '';
  const intent = brief.intent ? ` (intent.md: ${sha256(brief.intent).slice(0, 16)})` : '';
  const assumed = brief.assumptions?.length ? `가정(확인 전, 사실 아님):\n${brief.assumptions.map((text, i) => `- ${i + 1}. ${text}\n`).join('')}` : '';
  const withdrawn = brief.withdrawn?.length ? `철회한 가정:\n${brief.withdrawn.map((item) => `- ${item.text} (이유: ${item.why})\n`).join('')}` : '';
  return `목표: ${brief.goal}\n완료 확인: ${doneLine}${owner}\n범위: ${brief.scope}${intent}\n한도: ${brief.limit}\n${escape}${assumed}${withdrawn}`;
}

// A closure counts for one wording of one assumption under one brief: a rewritten brief or a
// reworded belief starts unclosed.
export const assumptionKey = (brief, text) => sha256(`${briefHash(brief)}\n${text}`).slice(0, 16);

// Every place the run went on with less than it asked for, said with its reason. Nothing that
// changes how strict or how sure the run is may happen without a line here.
export function fallbacksOf(classification, { headless = false, sessionSource = null, declaredModel = null, addonsLeftOut = [] } = {}) {
  const out = [];
  const { session, seat, tier } = classification;
  if (session.kind === 'missing') out.push({ what: '세션 모델', why: `${sessionSource === 'hook' ? '훅 표식은 있지만 PreToolUse.modelName이 비어 있다' : '훅이 이 호출을 보지 못해 모델을 모른다'}. 보호 게이트를 닫고 견적은 자리 원소로 냈다. doctor의 hooks.model을 확인한다` });
  if (sessionSource === 'launcher-declared') out.push({ what: '세션 모델', why: '실행기가 알린 값(LAZYEL_SESSION_MODEL)이다. 훅이 본 값이 아니다' });
  if (sessionSource === 'launcher-refused') out.push({ what: '세션 모델', why: `실행기가 알린 값(${declaredModel})은 받지 않았다. 이 Lazyel 홈에 훅이 불린 기록이 있어 훅이 본 값만 쓴다. 훅 없는 실행기는 따로 둔 LAZYEL_HOME에서 돌린다` });
  else if (declaredModel) out.push({ what: '세션 모델', why: `실행기가 알린 값(${declaredModel})과 훅이 본 값(${session.raw})이 달라 훅 값을 쓴다` });
  if (session.kind === 'unknown') out.push({ what: '세션 모델', why: `표에 없는 원소 ${session.element ?? session.raw}: 등급을 이름으로 ${session.tier}라 추정했다. 게이트를 맡지 않는다` });
  if (session.kind === 'composite') out.push({ what: '세션 모델', why: 'Orchestrator 세션: 원소를 모르므로 게이트를 맡지 않는다' });
  if (session.variant) out.push({ what: '세션 모델', why: `측정한 모델에 없는 꼬리(${session.variant}): 미확인으로 다룬다` });
  if (seat.fallback) out.push({ what: '자리', why: `${tier} 자리가 비어 ${seat.tier}(${seat.element})로 올렸다` });
  if (!seat.element) out.push({ what: '자리', why: `${tier} 등급에 앉은 원소가 없다` });
  if (!classification.configOk) out.push({ what: '설정', why: '사용자 설정이 유효하지 않아 엄격한 기본값으로 돈다 (일꾼 session, 보호 게이트 닫힘)' });
  if (classification.independent.required && classification.independent.means === 'bundle') {
    out.push({ what: '독립 확인', why: '서브에이전트를 쓸 수 없어 결정적 검사기나 사람이 여는 다른 모델 세션으로 한다' });
  }
  for (const cap of classification.capabilities) {
    if (!cap.provider) out.push({ what: `능력 ${cap.name}`, why: '설치된 애드온이 없어 그 부분은 하지 않는다' });
  }
  if (classification.method?.fallback) {
    out.push({ what: '방식', why: classification.method.fallback });
  }
  if (headless && classification.ask) {
    out.push({ what: '확인 질문', why: '사람이 없는 실행(LAZYEL_HEADLESS=1): 묻지 않고 기본값 진행' });
  }
  if (addonsLeftOut.length) {
    out.push({ what: '애드온', why: `LAZYEL_ADDONS_DIR로 애드온 폴더를 바꿔 코어 옆의 애드온(${addonsLeftOut.join(', ')})을 읽지 않았다. 그 애드온의 보호 신호와 역할 없이 분류했다` });
  }
  return out.map((item) => ({ what: oneLine(item.what, 80), why: oneLine(item.why, 300) }));
}

// What a receipt says of a check whose script ends as a pass whatever its tests returned.
export const swallowedText = ({ where, line, command }) => `${where}의 스크립트는 \`${command}\`가 실패해도 종료 0으로 끝날 수 있다 (\`${line}\`). 이 통과는 그 명령의 성공을 뜻하지 않는다. 로그를 본다`;

// Local binding to the exact run, brief, check slot and observed input. This is not a signature.
export const checkBinding = (run, index, fingerprint) =>
  sha256(JSON.stringify([run.id, run.brief, index, fingerprint]));

export const briefHash = (brief) => sha256(briefText(brief)).slice(0, 16);

export function ownerProof(run, steps, hash, chainOk) {
  const criteria = run.brief?.ownerChecks;
  if (!criteria?.length) return null;
  const checks = latestChecks(run, steps);
  const ready = chainOk && hash && !recordProblems(run, steps).length && checks.length
    && checks.every((c,i) => c?.verdict === 'verified' && !c.envMoved?.length && c.fingerprint === hash
      && c.cmd === run.brief.done[i].cmd && c.exit === c.expect && c.expect === run.brief.done[i].expect);
  const token = ready ? sha256(JSON.stringify([run.id, run.brief, hash, checks.map(c => c.h)])) : null;
  const approved = Boolean(token && steps.some(s => s.type === 'owner-approval' && s.token === token));
  const command = token && !approved ? `owner-approve ${run.id} ${token}` : null;
  const next = approved ? 'lazyel report' : `${command ? `사람이 /lz ${command} 입력` : 'lazyel check로 현재 작업 폴더 확인'}; 또는 각 항목을 report --unverified "이름: 이유"로 명시하거나 cancel`;
  return {criteria, token, approved, command, next};
}

// The facts that decide how strict the run is. Written into the chained `open` step.
export function factsOf(classification) {
  return {
    risk: classification.risk,
    independent: classification.independent.required,
    ...(classification.independent.mustReview !== undefined ? { mustReview: classification.independent.mustReview } : {}),
    protected: classification.protected.is,
    delegation: classification.delegation,
  };
}

// run.json is working state and can be edited by hand. The hash-chained steps are the record:
// anything in run.json that changes the verdict must still agree with them.
export function recordProblems(run, steps) {
  const problems = [];
  const opened = steps.find((step) => step.type === 'open');
  const shapeChanged = opened?.method?.key && !opened.method.key.startsWith(`${run.classification.shape}/`);
  if (shapeChanged || (opened?.facts && JSON.stringify(factsOf(run.classification)) !== JSON.stringify(opened.facts))) {
    problems.push('run.json의 분류가 실행을 열 때의 기록과 다르다');
  }
  const briefed = steps.filter((step) => step.type === 'brief').pop();
  const auto = steps.find(s=>s.type==='auto-features');
  if (JSON.stringify(run.autoFeatures) !== JSON.stringify(auto?.selected)
      || (auto && (auto.taskHash !== sha256(run.task) || (auto.selected.W && !run.intentEnabled)))) problems.push('자동 기능 선택이 원장과 다르다');
  if (run.brief && run.autoFeatures?.G && (typeof run.brief.sketch!=='string' || sha256(run.brief.sketch)!==briefed?.sketchHash)) problems.push('브리프의 선택 골격이 원장과 다르다');
  if (JSON.stringify(run.short)!==JSON.stringify(briefed?.short)) problems.push('짧은 길 범위가 기록된 브리프와 다르다');
  if (run.brief && (!briefed || briefHash(run.brief) !== briefed.sha256)) {
    problems.push('브리프가 기록된 뒤에 바뀌었다');
  }
  return problems;
}

export function stageProgress(run, steps) {
  const method = steps.find((step) => step.type === 'open')?.method ?? run.method ?? null;
  const stages = method?.stages ?? [];
  if (!method || !stages.length) return null;
  const needsReceipts = stages.length > 1
    || Boolean(method.bestOf && method.bestOf !== 1)
    || stages.some((stage) => (stage.workers ?? 1) > 1 || (stage.subagents ?? 1) > 1);
  if (!needsReceipts) return null;
  const counts = new Map();
  let draft;
  for (const step of steps) {
    if (method.name === 'research-verify') {
      if (step.type === 'research-rejected') counts.clear();
      if (step.type !== 'stage' || !step.conversationId || !step.file || !step.digest) continue;
      if (step.part === 'research') {
        counts.set('research', 1);
        counts.delete('source-audit');
        draft = step;
      } else if (step.part === 'source-audit' && counts.has('research') && step.counts
          && draft.auditId && step.auditId === draft.auditId
          && step.file === draft.file && step.conversationId !== draft.conversationId) counts.set('source-audit', 1);
    } else if (step.type === 'stage') counts.set(step.part, (counts.get(step.part) ?? 0) + 1);
  }
  let recorded = 0;
  const missing = [];
  for (const stage of stages) {
    const left = counts.get(stage.part) ?? 0;
    if (left > 0) {
      counts.set(stage.part, left - 1);
      recorded += 1;
    } else {
      missing.push(stage.part);
    }
  }
  return { name: method.name, recorded, total: stages.length, missing };
}

// verified | failed | inconclusive, plus every named thing that could not be confirmed.
// `tree` is the workspace as it is now ({ hash, changed }); a passing receipt counts only for the
// tree it ran on. Left out when a closed run is read back: that outcome was settled when it closed.
export const inReviewSample = (runId) => parseInt(sha256(String(runId)).slice(0, 8), 16) % 4 === 0;

export function reviewPolicy(run, done) {
  if (!run.classification.independent.required) return 'not-needed';
  const mustReview = run.classification.independent.mustReview
    ?? (run.classification.protected?.is || run.classification.kinds?.includes('security'));
  if (mustReview || done !== 'verified') return 'required';
  return inReviewSample(run.id) ? 'sample' : 'skipped';
}

export function computeOutcome(run, steps, chainOk = true, tree = undefined) {
  const problems = recordProblems(run, steps);
  const intact = chainOk && problems.length === 0;
  const unverified = [];
  const checks = latestChecks(run, steps);
  let done = 'verified';
  const inconclusive = (name, reason) => {
    if (done !== 'failed') done = 'inconclusive';
    unverified.push({ name, reason });
  };
  if (!run.brief) {
    done = 'inconclusive';
    unverified.push({ name: '완료 확인', reason: '브리프가 없다' });
  } else if (run.brief.noCheck && !tree?.docCompare) {
    done = 'inconclusive';
    unverified.push({ name: '완료 확인', reason: `실행할 확인 명령이 없다: ${run.brief.noCheck}` });
  } else {
    checks.forEach((check, index) => {
      const label = `완료 확인 ${index + 1}`;
      if (!check) {
        inconclusive(label, '돌리지 않았다');
      } else if (check.verdict === 'failed') done = 'failed';
      else if (check.verdict === 'verified' && check.exit !== check.expect) {
        // A "verified" line whose own exit code disagrees was not written by the check.
        inconclusive(label, '확인 기록의 종료 코드가 판정과 맞지 않는다');
      }
      else if (check.verdict === 'verified' && (check.cmd !== run.brief.done[index].cmd || check.expect !== run.brief.done[index].expect)) {
        inconclusive(label, '확인 기록의 명령이 브리프의 명령과 다르다');
      }
      else if (check.verdict === 'verified' && check.envMoved?.length) {
        inconclusive(label, `실행을 연 뒤 바뀐 환경 변수(${check.envMoved.join(', ')}) 아래에서 돌았다. 그 변수는 확인 명령이 띄우는 프로그램에 코드를 끼워 넣을 수 있다`);
      }
      else if (check.verdict === 'verified' && tree && (!check.fingerprint || check.fingerprint !== tree.hash)) {
        const where = tree.changed?.length ? ` (${tree.changed.join(', ')})` : '';
        inconclusive(label, check.fingerprint && tree.hash
          ? `확인한 뒤에 작업 폴더가 바뀌었다${where}. 확인 기록이 지금 상태를 증명하지 못한다`
          : '작업 폴더가 너무 커서 확인 기록을 지금 상태에 묶지 못했다');
      }
      else if (check.verdict === 'inconclusive') {
        inconclusive(label, check.reason ?? '판정할 수 없는 종료');
      }
    });
  }
  const parity = new Map();
  for (const step of steps) if (step.type === 'parity') parity.set(step.contract, step);
  for (const p of parity.values()) {
    if (!p.pass || (tree && tree.hash !== p.fingerprint)) {
      inconclusive('이식 동등성', `${p.feature}: 대조 미통과 또는 작업 폴더 변경 (${p.id})`);
    }
  }
  const owner = ownerProof(run, steps, tree?.hash ?? (tree === undefined && run.brief?.ownerChecks ? steps.findLast(s => s.type === 'report')?.ownerTree : null), chainOk);
  if (owner && !owner.approved) {
    for (const name of owner.criteria) inconclusive(name, '현재 제출물 사용자 확인 없음');
  }

  if (run.autoFeatures) {
    const brief = steps.findLast(s=>s.type==='brief'), review = steps.findLast(s=>s.type==='feature-review');
    const terminal = review?.checks?.length && checks.every(c=>c && review.checks.includes(c.id));
    const pending = [...(terminal ? review.pending : brief?.autoPending ?? [])];
    if (!terminal && (run.autoFeatures.V || run.autoFeatures.Y || run.autoFeatures.Z)) pending.push('마지막 완료 확인과 연결된 기능 확인 기록이 없다');
    if (brief?.missingGolden) pending.push('승인된 골든 진입점이 없어 리팩터 전후 동작 미확인');
    if (tree?.featurePending) pending.push(...tree.featurePending);
    for (const reason of new Set(pending)) unverified.push({name:'자동 기능',reason});
    if (pending.length && done === 'verified') done = 'inconclusive';
  }
  const review = reviewPolicy(run, done);
  const required = review === 'sample' || review === 'required';
  const independent = steps.filter((s) => s.type === 'independent').pop() ?? null;
  if (independent?.independenceWarning) unverified.push({ name: '독립성 약함', reason: independent.independenceWarning });
  if (tree?.reviewStale || (tree && independent?.localFingerprint && tree.hash !== independent.localFingerprint)) {
    inconclusive(independent?.localFingerprint ? '로컬 독립 확인' : '독립 확인', '검토한 뒤 브리프·작업 상태·근거의 일치를 확인할 수 없어 같은 결론을 재사용하지 않는다');
  }
  if (required && !independent) unverified.push({ name: '독립 확인', reason: '얻지 못했다' });
  if (required && independent?.verdict === 'inconclusive') unverified.push({ name: '독립 확인', reason: '판정불가로 끝났다' });

  const holds = openHolds(steps);
  for (const hold of holds) unverified.push({ name: `단계 ${hold.id} ${hold.name}`, reason: hold.kind === 'policy' ? `${hold.seen}. 승인된 값을 사람에게 묻는다` : '일어났는지 확인되지 않아 보류 중이다' });
  if (!chainOk) unverified.push({ name: '실행 기록', reason: 'steps.jsonl이 기록 도구 밖에서 바뀌었다' });
  for (const problem of problems) unverified.push({ name: '실행 기록', reason: problem });

  let verdict = 'verified';
  const downgrade = (name, reason) => {
    unverified.push({ name, reason });
    if (verdict === 'verified') verdict = 'inconclusive';
  };
  if (!intact) verdict = 'inconclusive';
  else if (done === 'failed' || independent?.verdict === 'failed') verdict = 'failed';
  else if (done === 'inconclusive') verdict = 'inconclusive';
  else if (required && independent?.verdict !== 'verified') verdict = 'inconclusive';
  else if (holds.length || tree?.unsupportedDocSymbols || tree?.missingDocFacts || tree?.scopeIssue || tree?.goalIssue || tree?.inputIssue) verdict = 'inconclusive';
  const kinds = run.classification?.kinds ?? [];
  if (verdict === 'verified' && (kinds.includes('implement') || kinds.includes('mechanical')) && tree?.openHash && tree?.hash && tree.openHash === tree.hash) {
    downgrade('결과물', '작업 폴더에서 바뀐 파일이 없다. 고치는 업무인데 결과물이 없다');
  }
  // What the closing audits found and the worker left in after being sent back once (reportRun):
  // a stub, a broken file, a claim with nothing behind it. Named, and not a verified delivery.
  for (const fault of tree?.closingFaults ?? []) unverified.push({ name: fault.name, reason: fault.reason });
  if (tree?.closingFaults?.length && verdict === 'verified') verdict = 'inconclusive';
  if (tree?.scenarioChanged && verdict === 'verified') {
    downgrade('시나리오', '현재 시나리오나 승인이 브리프의 확인 기록과 다르다. 새 실행에서 다시 확인한다');
  }
  if (tree?.shortStale && verdict === 'verified') {
    downgrade('짧은 길', '승인된 검사 또는 작업 범위가 확인 당시와 다르다');
  }
  // Test first: a fix whose done checks all passed on the untouched tree has no check that tells
  // the change happened (bench: the false dones of hard document tasks).
  const baseline = run.brief ? steps.filter((step) => step.type === 'baseline' && step.sha256 === briefHash(run.brief)).pop() : null;
  if (tree?.changedRedTests) {
    downgrade('완료 확인', '먼저 실패한 시험이 바뀌었다. 같은 시험의 통과가 아니다');
  }
  if (baseline?.results?.length && baseline.results.every((item) => item.verdict === 'verified')) {
    downgrade('완료 확인', '시작 상태에서도 모든 완료 확인이 통과했다. 바뀐 것을 가리는 확인이 없다');
  } else if (baseline?.skipped) {
    unverified.push({ name: '완료 확인', reason: `시작 상태에서 돌리지 못했다 (${baseline.skipped})` });
    if (run.classification.shape === 'hard' && verdict === 'verified') verdict = 'inconclusive';
  } else if (run.classification.shape === 'hard' && baseline?.results && !baseline.results.some((item) => item.verdict === 'failed')) {
    downgrade('완료 확인', '시작 상태에서 실패한 확인이 없다. 판정불가는 실패의 근거가 아니다');
  }
  if (tree?.hookMissing) {
    downgrade('훅 미작동', '완료 확인 기록이 있지만 이 대화에서 도구 이름이 있는 PreToolUse가 관측되지 않았다');
  }
  const testAudit = tree?.testAudit ?? [];
  if (testAudit.length) {
    for (const finding of testAudit) {
      const name = ['assertion-changed', 'test-data-changed', 'test-unread'].includes(finding.rule) ? '시험 기준 변경' : '시험 약화';
      unverified.push({ name, reason: `${finding.file}: ${finding.rule} (${finding.detail})` });
    }
    if (verdict === 'verified') verdict = 'inconclusive';
  }
  if (tree?.testAuditError) {
    downgrade('시험 약화 감사', `실행을 열 때의 커밋이나 시험 기록을 읽지 못해 감사하지 못했다 (${tree.testAuditError})`);
  }
  const stage = stageProgress(run, steps);
  if (stage) {
    if (stage.name === 'research-verify' && stage.missing.length && verdict === 'verified') verdict = 'inconclusive';
    if (stage.name === 'research-verify') {
      const rejected = steps.findLast((s) => s.type === 'research-rejected');
      if (rejected && stage.missing.length) unverified.push({ name: '출처 감사', reason: rejected.reason });
      if (tree?.staleResearchAudit) {
        downgrade('출처 감사', '감사한 뒤 결과 문서가 바뀌었다');
      }
    }
    for (const part of stage.missing) {
      unverified.push({ name: `단계 ${part}`, reason: '확인 기록 없음' });
    }
  }
  // A belief the plan rests on is not a fact until a done check Lazyel ran closes it (`--checked
  // "N: check K"`). The worker's own words are shown as a self-report and close nothing.
  const assumptions = (run.brief?.assumptions ?? []).map((text, i) => {
    const key = assumptionKey(run.brief, text);
    const proof = steps.findLast((step) => step.type === 'assumption' && step.n === i + 1 && step.key === key);
    const check = proof?.check ? checks[proof.check - 1] : null;
    const holds = check && check.verdict === 'verified' && check.exit === check.expect && !check.envMoved?.length
      && check.cmd === run.brief.done[proof.check - 1]?.cmd && (!tree || (check.fingerprint && check.fingerprint === tree.hash));
    return { n: i + 1, text, ...(holds ? { closedBy: { check: proof.check, cmd: check.cmd, exit: check.exit } } : {}), proof: proof ?? null };
  });
  for (const item of assumptions) if (!item.closedBy) {
    const reason = !item.proof ? `확인하지 않은 전제다 (${item.text})`
      : item.proof.check ? `완료 확인 ${item.proof.check}이 지금 상태를 확인하지 못했다 (${item.text})`
        : `자기 신고만 있다 (${item.text}; 신고: ${item.proof.report})`;
    downgrade(`가정 ${item.n}`, reason);
  }
  // A document comparison settles the lines given from one file, not the request: its word names that file.
  const word = verdict === 'verified' && tree?.docCompare ? `${tree.docCompare.file}만 대조됨` : VERDICT_WORD[verdict];
  return { verdict, word, done, independent, required, review, holds, unverified, checks, stage, ...(owner ? {owner} : {}), ...(assumptions.length ? {assumptions} : {}) };
}

export function parseDecision(text) {
  const [item, options, recommendation] = String(text).split('|').map((part) => part.trim());
  // A `/` with room around it parts the choices where there is one, so that `src/a.js` stays whole.
  const choices = (options ?? '').split(/\s\/\s/.test(options ?? '') ? /\s+\/\s+/ : '/').map((part) => part.trim()).filter(Boolean);
  if (!item || choices.length < 2) {
    throw new Error('결정 항목은 "항목 | 선택지1 / 선택지2 | 추천" 꼴이고 선택지가 둘 이상이어야 한다');
  }
  return { item, options: choices, recommendation: recommendation || null };
}

export function parsePair(text, label) {
  const at = String(text).indexOf(':');
  if (at < 1 || !text.slice(at + 1).trim()) throw new Error(`${label}은 "이름: 내용" 꼴이다`);
  return [text.slice(0, at).trim(), text.slice(at + 1).trim()];
}

// Everything the caller adds is flattened to one line, so added text cannot pose as a report line.
function cleanExtra(extra) {
  const line = (text) => oneLine(text, 300);
  return {
    did: (extra.did ?? []).map(line).filter(Boolean),
    claims: (extra.did ?? []).filter(item => line(item)).map(reportLines),
    bypassFlags: (extra.bypassFlags ?? []).map(line).filter(Boolean),
    unverified: (extra.unverified ?? []).map(([name, reason]) => ({ name: line(name), reason: line(reason) })),
    decisions: (extra.decisions ?? []).map((d) => ({
      item: line(d.item),
      options: d.options.map(line),
      recommendation: d.recommendation ? line(d.recommendation) : null,
    })),
    applied: (extra.applied ?? []).map(([id, changed]) => ({ id: line(id), changed: line(changed) })),
    used: extra.used ? line(extra.used) : null,
  };
}

export function unsupportedPass(item, verdict) {
  return verdict !== 'verified' && findClaims(item).length > 0;
}

export function buildReport(run, steps, rawExtra = {}, chainOk = true, tree = undefined, { workspace = null, logs = null, inspection = null, sourceFor = null, head = null, structure = [], element = null } = {}) {
  const outcome = computeOutcome(run, steps, chainOk, tree);
  const cancelled = run.outcome === 'cancelled';
  const extra = cleanExtra(rawExtra);
  const unverified = [...outcome.unverified, ...extra.unverified];
  // The verdict of a document comparison covers the lines given from one file. The request may have asked for
  // more, and nothing here can tell: say how far it goes, whatever the request says.
  if (tree?.docCompare && !cancelled) {
    unverified.push({ name: '문서 대조 범위', reason: `대조한 것은 ${tree.docCompare.file}에서 옮긴 ${tree.docCompare.rows.length}줄뿐이다. 요청에 다른 문서나 내용이 더 있었다면 확인하지 않았다` });
  }
  const { decisions } = extra;
  if (outcome.required && !outcome.independent && !cancelled) {
    decisions.push({
      item: '독립 확인 요청',
      options: ['사용자가 다른 세션을 열어 목표와 비밀값을 가린 근거만 대조하도록 요청', '이 실행을 판정불가로 유지'],
      recommendation: '원본 보호 자료를 보내지 말고 검토 결과를 별도로 받는다',
    });
  }
  const todo = decisions.length + outcome.holds.length;
  for (const hold of outcome.holds) if (hold.kind === 'policy') decisions.push({
    item: `사람 결정 필요: ${hold.seen}`,
    options: ['결정권자가 승인한 값과 원문을 제공', '미정으로 유지'],
    recommendation: '어느 값을 승인할지 묻고 그 전에는 반영하지 않는다',
  });
  for (const hold of outcome.holds) if (hold.kind !== 'policy') decisions.push({
    item: `보류된 단계 ${hold.id} ${hold.name}`,
    options: ['그 효과의 주인에서 확인한 뒤 lazyel resolve로 푼다', '판정불가로 닫는다'],
    recommendation: '다시 하기 전에 이미 됐는지부터 본다',
  });
  const applied = [{ id: 'lz', changed: '브리프와 확인 기록 절차' }, ...extra.applied];
  const escalations = steps.filter((s) => s.type === 'escalate');
  const effects = steps.filter((s) => s.type === 'effect' || s.type === 'hold');
  const releases = new Map(steps.filter((s) => s.type === 'resolve').map((s) => [s.target, s]));
  const fallbacks = [
    ...steps.filter((s) => s.type === 'open').flatMap((s) => s.fallbacks ?? []),
    ...steps.filter((s) => s.type === 'escalate').flatMap((s) => (s.skipped ?? []).map((skip) => ({ what: `승급 ${s.n}`, why: skip }))),
    ...(steps.filter((s) => s.type === 'brief').pop()?.skipPlaybook ?? []).map((skip) => ({ what: `길잡이 ${skip.name}`, why: `검사 명령을 완료 확인에 넣지 않았다 (${skip.reason})` })),
  ];
  const base = `.lazyel/runs/${run.id}`;

  const elapsed = Date.parse(run.closedAt ?? steps.at(-1)?.ts) - Date.parse(run.openedAt);
  const metrics = [];
  if (Number.isFinite(elapsed) && elapsed >= 0) metrics.push(`기록 ${Math.round(elapsed / 1000)}초`);
  if (Number.isInteger(tree?.changedFiles)) metrics.push(`변경 ${tree.changedFiles}파일`);
  metrics.push(`확인 ${steps.filter(s => s.type === 'check' && s.cmd).length}회`);
  const card = `◆ ${element ?? '원소 미상'} | ${cancelled ? '취소' : outcome.word}${!cancelled && outcome.verdict === 'verified' && !tree?.docCompare ? ' ✓' : ''} | ${metrics.join(' · ')}`;
  const lines = [card, `# /lz 보고 ${run.id}`];
  lines.push(`할 일: ${todo ? `있음 (${todo}건)` : '없음'}`);
  lines.push(`결과: ${cancelled ? '취소' : outcome.word}`);
  lines.push(`목표: ${run.brief?.goal ?? run.task}`);
  let unsupportedClaim = false;
  if (extra.did?.length) {
    lines.push('한 일:');
    for (const [index, item] of extra.did.entries()) {
      const unbacked = extra.claims[index].some(text => unsupportedPass(text, outcome.verdict)
        || effectClaim(text, { openHead: run.openHead ?? null, head, effects: settledEffects(steps) }) !== null);
      if (unbacked) unsupportedClaim = true;
      lines.push(`- ${item}${unbacked ? ' [확인 기록 없음]' : ''}`);
    }
  }
  if (outcome.stage) {
    lines.push(`방식: ${outcome.stage.name} — 단계 ${outcome.stage.recorded}/${outcome.stage.total} 기록됨`);
  }
  lines.push('확인 기록:');
  const receipts = [];
  if (outcome.owner) {
    for (const name of outcome.owner.criteria) receipts.push(`- 사용자 확인: ${name} — ${outcome.owner.approved ? '승인됨' : '미확인'}`);
  }
  if (tree?.docCompare) {
    const { file, rows } = tree.docCompare;
    receipts.push(`- 문서 대조: ${rows.map(n => `${file}:${n}`).join(', ')} 원문 행 일치`);
    receipts.push('| 원문 행 | 대조한 내용 |', '|---:|---|');
    rows.forEach((n, i) => receipts.push(`| ${n} | ${extra.did[i].replaceAll('|', '\\|')} |`));
  }
  outcome.checks.forEach((check, index) => {
    if (!check) return;
    const exit = check.timedOut ? '시간 초과' : `종료 ${check.exit ?? '없음'} (기대 ${check.expect})`;
    receipts.push(`- 완료 확인 ${index + 1}: \`${check.cmd}\` → ${exit}, ${check.word}, 로그 ${base}/${check.log}`);
    if (check.swallowed) receipts.push(`- 주의: ${swallowedText(check.swallowed)}`);
    const again = runAgain(check, steps);
    if (again) receipts.push(`- ${again}`);
    if (check.verdict==='failed' && check.failPrint) {
      const earlier=steps.slice(0,steps.indexOf(check)).filter(s=>s.type==='check');
      for (const hint of stagnation(earlier,check)) receipts.push(`- 다음: ${hint}`);
    }
  });
  const refactorDelta=steps.findLast(s=>s.type==='refactor-metrics')?.delta;
  if (refactorDelta) {
    const val=n=>Number.isFinite(n)?`${n>=0?'+':''}${n}`:'미판정';
    receipts.push(`- 리팩터 전후: 함수 ${val(refactorDelta.functionCount)}, 줄 ${val(refactorDelta.lineCount)}, 중복 블록 ${val(refactorDelta.duplicateBlocks)}, 정적 미참조 export ${val(refactorDelta.unreferencedExports)}. 변경자: 미상. 파일별 줄 증감: steps.jsonl${refactorDelta.reason?' (일부 측정 불가)':''}`);
  }
  for (const step of effects) {
    const release = releases.get(step.id);
    const held = step.type === 'hold' ? `보류 (${step.seen})` : step.status === 'uncertain' ? '보류' : step.receipt;
    const after = release ? ` → 사람이 풂: ${release.receipt ? `확인 기록 ${release.receipt}` : '하지 않기로 함'}` : '';
    receipts.push(`- 단계 ${step.id} ${step.name}: ${held}${after}`);
  }
  for (const step of steps.filter((s) => s.type === 'stage' || s.type === 'research-rejected')) {
    if (step.type === 'research-rejected') receipts.push(`- 출처 감사 반려: ${step.reason}`);
    else receipts.push(`- 방식 단계 ${step.part}: ${step.receipt}${step.counts?.receipt ? `; ${step.counts.receipt}` : ''}`);
  }
  for (const item of outcome.assumptions ?? []) if (item.closedBy) receipts.push(`- 가정 ${item.n} 확인: ${item.text} — 완료 확인 ${item.closedBy.check} \`${item.closedBy.cmd}\` 종료 ${item.closedBy.exit}`);
  lines.push(...(receipts.length ? receipts : ['- 없음']));
  if (extra.bypassFlags.length) lines.push(`우회 플래그 사용: ${extra.bypassFlags.join(', ')}`);

  if (outcome.independent) {
    const check = outcome.independent;
    lines.push(`독립 확인: ${check.word}, ${check.by} (${check.kind}), 근거 ${check.evidence}`);
    if (Object.hasOwn(check, 'observedModel')) lines.push(`verify 호출 모델(훅): ${check.observedModel ?? '미관측'}`);
  } else if (outcome.review === 'skipped') {
    lines.push('독립 확인: 생략 (기계 채점 통과, 표본 아님)');
  } else if (outcome.review === 'sample') {
    lines.push('독립 확인: 필요 (표본 1/4)');
  } else if (!outcome.required) {
    lines.push('독립 확인: 필요 없음 (위험 낮음)');
  } else {
    lines.push('독립 확인: 없음 (위험 높음, 필요했다)');
  }
  if (!escalations.length) lines.push('승급: 없음');
  for (const step of escalations) {
    lines.push(`승급 ${step.n}: ${step.rung} ${step.from} → ${step.to}. 전제: ${step.assumption} / 관찰: ${step.observation}`);
  }
  // Old runs carry no record of their fallbacks; they show none rather than a false "없음".
  if (steps.some((s) => s.type === 'open' && Array.isArray(s.fallbacks))) {
    lines.push(fallbacks.length ? '폴백·생략:' : '폴백·생략: 없음');
    for (const item of fallbacks) lines.push(`- ${item.what}: ${item.why}`);
  }

  const didText = extra.claims.flat().map(item => oneLine(item, 300)).join('\n');
  const slopHits = lintSlop(didText);
  // Figures are looked up only when the run left check logs to look in. A figure standing where the
  // masking put `[가림]` was never in the log this reads; calling it unbacked is an artifact of the
  // mask, so the note says how many figures a mask may have eaten.
  const figures = logs === null ? null : unbackedFigures(didText, logs);
  const sourceMatches = new Map();
  if (figures && sourceFor) figures.missing = figures.missing.filter(({ text }) => {
    const file = sourceFor(text);
    if (!file) return true;
    if (!sourceMatches.has(file)) sourceMatches.set(file, new Set());
    sourceMatches.get(file).add(text);
    return false;
  });
  const maskedFigures = figures === null ? 0 : figures.missing.filter((figure) => logs.includes(`[가림]`) && figure.number.length >= 4).length;
  const sweeping = sweepingClaims(didText);
  const evidence = sourceMatches.size ? '로그·원문' : '로그';
  const figureNote = `${figures?.figures.length ? `, 수치 ${figures.figures.length}개 중 ${figures.missing.length}개 ${evidence}에 없음${maskedFigures ? ` (이 중 ${maskedFigures}개는 가린 값 자리일 수 있다)` : ''}` : ''}${sweeping.length ? `, 근거 없는 범위·부재 주장 ${sweeping.length}건` : ''}${structure.length ? `, 글 구조 ${structure.length}건` : ''}`;
  let artifactIssue = false;
  if (workspace) {
    // Only the same normalized report in this call can reuse the closing scan.
    const snapshot = inspection?.text === didText ? inspection : null;
    const existsHits = snapshot?.hits ?? checkExists(didText, { workspace });
    const checked = existsHits.filter((item) => item.found !== null).length;
    const missing = existsHits.filter((item) => item.found === false);
    const suspect = snapshot?.suspect ?? retraceArtifacts(didText, existsHits, { workspace, openedAt: run.openedAt });
    artifactIssue = missing.length > 0 || suspect.length > 0;
    const suspectNote = suspect.length ? `, 산출물 의심 ${suspect.length}건` : '';
    lines.push(`기계 확인: 존재 ${checked}개 중 ${missing.length}개 없음, 슬롭 ${slopHits.length}건${figureNote}${suspectNote}`);
    for (const item of missing) lines.push(`- 없음: \`${item.span}\``);
    for (const item of suspect) lines.push(`- ${item.why}: \`${item.span}\``);
  } else {
    lines.push(`기계 확인: 존재 확인 안 함, 슬롭 ${slopHits.length}건${figureNote}`);
  }
  for (const [file, matches] of sourceMatches) lines.push(`- 원문 대조: ${file} — ${[...matches].join(', ')}`);
  for (const figure of figures?.missing ?? []) lines.push(`- ${evidence}에 없는 수치: ${figure.text}`);
  for (const claim of sweeping) lines.push(`- 근거 없는 ${SWEEP_WORD[claim.kind]} 주장: ${claim.excerpt}`);
  for (const hit of structure) lines.push(`- 글 구조 ${hit.file}:${hit.line} ${hit.rule}: ${hit.detail}`);
  for (const hit of slopHits) lines.push(`- 슬롭 ${hit.rule}: ${hit.excerpt}`);
  const autoChecks = tree?.autoChecks ?? steps.findLast(step => step.type === 'report')?.autoChecks ?? [];
  lines.push(...autoChecks);

  lines.push(unverified.length ? '확인하지 못한 것:' : '확인하지 못한 것: 없음');
  for (const item of unverified) lines.push(`- ${item.name}: ${item.reason}`);
  if (run.brief?.withdrawn?.length) {
    lines.push('철회한 가정:');
    for (const item of run.brief.withdrawn) lines.push(`- ${item.text}: ${item.why}`);
  }
  lines.push(decisions.length ? '대기 중인 결정:' : '대기 중인 결정: 없음');
  for (const decision of decisions) {
    const pick = decision.recommendation ? `, 추천: ${decision.recommendation}` : '';
    lines.push(`- ${decision.item}: ${decision.options.join(' / ')}${pick}`);
  }
  if (run.ask?.answer) lines.push(`한 번 물은 답: ${run.ask.answer}`);
  lines.push(`견적: ${run.classification.estimate.text}${extra.used ? `, 실제: ${extra.used}` : ', 실제 사용량은 모른다'}`);
  lines.push(`적용: ${applied.map((a) => `${a.id} (${a.changed})`).join(', ')}`);
  // The report is masked like the records it reads; the count covers both.
  const draft = redactSecrets(`${lines.join('\n')}\n`);
  const masked = draft.count + steps.reduce((sum, step) => sum + (Number.isInteger(step.redacted) ? step.redacted : 0), 0);
  const text = masked ? draft.text.replace(/\n확인하지 못한 것/, `\n비밀값 가림: ${masked}개 (확인 로그·실행 기록·보고)\n확인하지 못한 것`) : draft.text;
  // The archival report stays complete. Only an uneventful, receipt-backed success
  // gets a shorter chat rendering; warnings, comparisons and user decisions stay visible.
  const quiet = !cancelled && !run.brief?.ownerChecks?.length && !outcome.assumptions && !run.brief?.withdrawn?.length && outcome.verdict === 'verified' && !unsupportedClaim && !masked
    && !unverified.length && !decisions.length && !fallbacks.length && !effects.length && !escalations.length
    && !artifactIssue && !figures?.missing.length && !sourceMatches.size && !sweeping.length && !structure.length && !slopHits.length
    && !tree?.docCompare && !run.ask?.answer && !extra.applied.length && !extra.used && !extra.bypassFlags.length
    && !outcome.checks.some((check) => check?.swallowed || runAgain(check, steps));
  const summary = quiet ? [
    card, `목표: ${run.brief.goal}`, ...(extra.did.length ? [`한 일: ${extra.did.join(' / ')}`] : []),
    `확인 기록: ${outcome.checks.length}개 확인 — ${base}/report.md`,
    ...autoChecks,
  ].join('\n') : null;

  return {
    text,
    summary,
    // The data form (`--json`) is masked like the text: it carries the same task, brief and notes.
    json: redactRecord({
      id: run.id,
      task: run.task,
      outcome: cancelled ? 'cancelled' : outcome.verdict,
      word: cancelled ? '취소' : outcome.word,
      todo,
      review: outcome.review,
      brief: run.brief,
      classification: run.classification,
      steps,
      ...(extra.bypassFlags.length ? { bypassFlags: extra.bypassFlags } : {}),
      ...(autoChecks.length ? { autoChecks } : {}),
      unverified,
      decisions,
      applied,
      chainOk,
    }).record,
    outcome,
  };
}
