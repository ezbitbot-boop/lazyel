// Commit and push claims checked against what the run can see. A line that says "committed" while
// HEAD is still where it was when the run opened, or "pushed / merged / deployed" with no recorded
// effect step, gets the same [영수증 없음] mark as an unbacked completion claim. From lazyagentic's
// claim_verifier, narrowed to the two claims a repository can answer for.

import { positiveClaim } from './claims.mjs';
// The act, said as done. A commit, a push event or `list.push` may be named without any of it
// having been done here, and two helpers can be merged without a branch. `배포 완료` is the act where
// the clause ends with it; in `배포 완료 알림 문구`, as in `the deployed version`, it names a thing.
const DONE = String.raw`(?:(?:했|하였)(?!는지|다면|던)|함(?!수)|\s*완료(?=\s*(?:(?:했|하였)(?!는지|다면|던)|하고|함|됨|됐|되었|및|[.,;:!()\-–—]|$)))`;
const NOT_DONE = String.raw`(?<!\b(?:yet|nothing|never|be)(?:\s+(?:was|been))?\s+)`;
const RAN = String.raw`\b[^\x60]*\x60?\s*(?:을|를)?\s*실행(?:했|함)`;
const COMMIT_RE = new RegExp(String.raw`커밋(?:${DONE}|해 ?(?:두었|뒀)|을\s*(?:만들었|남겼))|\bgit commit${RAN}|${NOT_DONE}\bcommitted\b|\b(?:made|created|added)\s+(?:a|the|\w+)\s+commits?\b`, 'gi');
const OUTWARD_RE = new RegExp(String.raw`(?:푸시|머지|배포)${DONE}|PR(?:을|를)? (?:열었|올렸)|\bgit push${RAN}|${NOT_DONE}(?:\bpushed\b(?![^.]*\b(?:onto|stack|queue|array|list)\b)|\bmerged\b(?=\s*(?:[.,;]|$)|[^.]*(?:\b(?:PR|pull request|MR|branch|main|master|develop|trunk|upstream)\b|#\d))|(?<!\b(?:the|an?|our|your|its)\s+)\bdeployed\b)|\bopened (?:a |the )?PR\b`, 'gi');

export function effectClaim(line, { openHead = null, head = null, effects = [] } = {}) {
  const text = String(line ?? '');
  if (openHead && head && openHead === head && positiveClaim(text, COMMIT_RE)) return 'commit';
  if (!effects.some((step) => step.status === 'done' && step.receipt) && positiveClaim(text, OUTWARD_RE)) return 'outward';
  return null;
}
