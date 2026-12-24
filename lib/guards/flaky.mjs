// Unstable done checks. LAZYANTIGRAVITY repeated every check 20 times; that cost was why the job
// was left out. Here nothing extra runs until the same command, on the same tree, has changed its
// verdict: then a pass is run a few more times. All green may be something outside the tree that
// was put right (an install, a server); mixed results are a check that proves nothing.

export const FLAKY_RERUNS = 2;

const decided = (verdict) => verdict === 'verified' || verdict === 'failed';

// Did the last decided round of this command, on this very tree, end the other way? An edit that was
// taken back, or a done list in another order (`_index`), does not hide the earlier answer.
export function flipped(earlier, _index, cmd, treeHash, verdict) {
  if (treeHash === null || treeHash === undefined || !decided(verdict)) return false;
  const last = earlier.findLast((step) => step.cmd === cmd && decided(step.verdict) && step.fingerprint === treeHash);
  return Boolean(last && last.verdict !== verdict);
}

// A command that passed on a tree it had failed on, or been mixed on, before: its pass stands, and the
// reader is told to run it again. `check` is the pass, `steps` the whole ledger.
export function runAgain(check, steps) {
  if (check?.verdict !== 'verified' || !check.fingerprint) return null;
  const mixed = steps.slice(0, steps.indexOf(check)).some((step) => step.type === 'check' && step.cmd === check.cmd && (step.fingerprintBefore ?? step.fingerprint) === check.fingerprint
    && (step.verdict === 'failed' || step.flaky && step.flaky.passes < step.flaky.reruns));
  return mixed ? `다시 돌려야 함: \`${check.cmd}\`은 같은 작업 폴더에서 통과와 실패가 섞였다. 이번에는 통과했다` : null;
}

export const mixedReason = ({ reruns, passes }) => `같은 작업 폴더에서 통과와 실패가 섞였다 (다시 ${reruns}번 중 ${passes}번 통과). 불안정한 확인은 완료를 증명하지 못한다`;

export function flakyWarning(index, verdict, flaky) {
  if (flaky && flaky.passes === flaky.reruns) {
    return `완료 확인 ${index + 1}: 같은 작업 폴더에서 앞서 실패한 확인이 통과했다. 다시 ${flaky.reruns}번 돌려 모두 통과했다. 작업 폴더 밖에서 바뀐 것(의존 설치, 서버, 시각)이 무엇인지 본다`;
  }
  if (!flaky && verdict === 'failed') return `완료 확인 ${index + 1}: 같은 작업 폴더에서 앞서 통과한 확인이 실패했다. 불안정한 확인일 수 있다. 고치기 전에 한 번 더 돌려 가른다`;
  return null;
}
