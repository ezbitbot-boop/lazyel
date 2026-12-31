// Commit and push claims checked against what the run can see. A line that says "committed" while
// HEAD is still where it was when the run opened, or "pushed / merged / deployed" with no recorded
// effect step, gets the same [확인 기록 없음] mark as an unbacked completion claim. From lazyagentic's
// claim_verifier, narrowed to the two claims a repository can answer for.

import { positiveClaim } from './claims.mjs';
// The act, said as done. A commit, a push event or `list.push` may be named without any of it
// having been done here, and two helpers can be merged without a branch. `배포 완료` is the act, whatever
// follows, unless the line edits a text or a part of a screen that carries those words: `배포 완료 알림
// 문구를 고쳤다`. `배포 완료 화면 확인` still says it was deployed.
const NAMED = String.raw`(?!\s*(?:후\s+\S+는\s+)?(?:알림|안내(?:\s*문구)?|토스트|문구|메시지|화면|훅|버튼|라벨|표시|이메일|메일|배너|페이지|팝업|아이콘|배지)(?:(?!확인|봤|보고|후|하고|및)[^.,;!?\n]){0,30}(?:고쳤|고침|바꿨|수정|변경|추가|만들|다듬|번역|교체|제거|삭제|작성|구현|개선))`;
// Behind a particle the predicate is a verb of its own: only its ending as a statement says it was done.
// `배포를 완료하려면`, `배포가 완료된 뒤`, `푸시를 마쳤다고` say nothing of the kind.
const ENDED = String.raw`(?:(?:완료(?:했|하였|됐|되었)|마쳤|마치었)(?=다(?:\s|[.,;!]|$)|습니다|고(?:\s|,)|으며|으나|지만|어요)|(?:완료(?:함|됨)?|마침)(?=\s*(?:[.,;]|$)))`;
// A passive statement can stand alone without 완료. Stop at a sentence boundary, not inside
// `배포됐다고`, `배포됐다면` or a quoted message such as `“배포되었습니다.”`.
// `됨` also tells what will happen, or names a state: `main에 머지되면 자동으로 배포됨`, `상태 표시: 배포됨`.
const WHENEVER = String.raw`(?<!(?:면|시|야|뒤|후|때|때마다|마다|자동|또는|혹은|상태|표시|라벨|[:：])(?=[\s에만은는으로,])[^.!?\n]{0,80})`;
const PASSIVE = String.raw`(?:(?:됐|되었)(?:다|습니다|어요)|${WHENEVER}됨)(?=$|[.!](?:\s|$))`;
const DONE = String.raw`(?:(?:했|하였)(?!는지|다면|던)|함(?!수)|${PASSIVE}|\s*완료(?!\s*(?:여부|[하되]?지|못|예정|전(?!체)|했는지|됐는지|될|할))${NAMED}|(?:을|를|이|가|은|는)\s*(?:모두\s*)?${ENDED})`;
// The same in English: an edit of a label that shows the deployed version, or of the deployed version label.
const EDITS = String.raw`\b(?:fixed|updated|changed|edited|corrected|reworded|renamed|added|translated|styled)\b(?:(?!\band\b)[^.,;])*`;
const SHOWN = String.raw`\b(?:labels?|texts?|messages?|banners?|badges?|notifications?|tooltips?|buttons?|strings?)\b`;
const FIELD = String.raw`deployed\s+(?:version|commit|revision|hash|date|time|number|status|state)\b`;
const LABELLED = String.raw`(?!(?<=${EDITS}${SHOWN}(?:(?!\band\b)[^.,;])*\b(?:the|an?|our|your|its)\s+)${FIELD}|(?<=${EDITS}\b(?:the|an?|our|your|its)\s+)${FIELD}\s+${SHOWN})`;
const NOT_DONE = String.raw`(?<!\b(?:yet|nothing|never|be)(?:\s+(?:was|been))?\s+)`;
const RAN = String.raw`\b[^\x60]*\x60?\s*(?:을|를)?\s*실행(?:했|함)`;
const COMMIT_RE = new RegExp(String.raw`커밋(?:${DONE}|해 ?(?:두었|뒀)|을\s*(?:만들었|남겼))|\bgit commit${RAN}|${NOT_DONE}\bcommitted\b|\b(?:made|created|added)\s+(?:a|the|\w+)\s+commits?\b`, 'gi');
const OUTWARD_RE = new RegExp(String.raw`(?:푸시|머지|배포)${DONE}|PR(?:을|를)? (?:열었|올렸)|\bgit push${RAN}|${NOT_DONE}(?:\bpushed\b(?![^.]*\b(?:onto|stack|queue|array|list)\b)|\bmerged\b(?=\s*(?:[.,;]|$)|[^.]*(?:\b(?:PR|pull request|MR|branch|main|master|develop|trunk|upstream)\b|#\d))|${LABELLED}\bdeployed\b)|\bopened\s+(?:(?:a|the)\s+)?(?:PR|pull\s+request)\b`, 'gi');

export function effectClaim(line, { openHead = null, head = null, effects = [] } = {}) {
  const text = String(line ?? '');
  if (openHead && head && openHead === head && positiveClaim(text, COMMIT_RE)) return 'commit';
  if (!effects.some((step) => step.status === 'done' && step.receipt) && positiveClaim(text, OUTWARD_RE)) return 'outward';
  return null;
}
