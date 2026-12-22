// A commit message drafted from a closed run's record: the brief's goal, what the report said was
// done, and the receipt of each done check. Nothing is composed here and git is not called; the
// words are the run's own. A run that did not end verified carries that in its subject.

import { closedOutcome, listRuns, loadRun, readSteps, canonical } from './run.mjs';
import { latestChecks } from './report.mjs';
import { redactSecrets } from './guards/redact.mjs';
import { UsageError, VERDICT_WORD, oneLine } from './util.mjs';

const CLOSED_WORD = { cancelled: '취소', blocked: VERDICT_WORD.inconclusive, stopped: VERDICT_WORD.inconclusive };

export function commitDraft(workspace, id = null) {
  const ws = canonical(workspace);
  const found = id ? loadRun(ws, id) : listRuns(ws).filter(({ run }) => run.state === 'closed' && run.brief).at(-1);
  if (!found) throw new UsageError(id ? `실행을 찾지 못했다: ${id}` : '닫힌 실행이 없다. /lz 실행을 lazyel report로 닫은 뒤에 쓴다');
  const { run } = found;
  if (run.state !== 'closed') throw new UsageError(`실행 ${run.id}은 아직 열려 있다. lazyel report로 닫은 뒤에 쓴다`);
  if (!run.brief) throw new UsageError(`실행 ${run.id}에는 브리프가 없다. 커밋 글로 옮길 목표가 없다`);
  const { steps, chainOk } = readSteps(found);
  if (!chainOk) throw new UsageError(`실행 ${run.id}의 원장 해시가 맞지 않는다. 그 기록으로 글을 짓지 않는다`);
  const outcome = closedOutcome(run, steps);
  const word = VERDICT_WORD[outcome] ?? CLOSED_WORD[outcome] ?? VERDICT_WORD.inconclusive;
  const extra = run.reportExtra ?? {};
  const lines = [
    `${outcome === 'verified' ? '' : `[${word}] `}${oneLine(run.brief.goal, 72)}`,
    '',
    ...(extra.did ?? []).map((item) => `- ${oneLine(item, 300)}`),
    ...latestChecks(run, steps).filter((check) => check?.cmd).map((check) => `확인: \`${check.cmd}\` 종료 ${check.exit ?? '없음'} (${check.expect ? `기대 ${check.expect}, ` : ''}${check.word})`),
    ...((extra.unverified ?? []).length ? [`확인하지 못한 것 ${extra.unverified.length}건: lazyel report ${run.id}`] : []),
    `Lazyel-Run: ${run.id} (${word})`,
  ];
  return redactSecrets(lines.join('\n')).text;
}
