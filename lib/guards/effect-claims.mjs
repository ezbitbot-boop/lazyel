// Commit and push claims checked against what the run can see. A line that says "committed" while
// HEAD is still where it was when the run opened, or "pushed / merged / deployed" with no recorded
// effect step, gets the same [영수증 없음] mark as an unbacked completion claim. From lazyagentic's
// claim_verifier, narrowed to the two claims a repository can answer for.

import { positiveClaim } from './claims.mjs';
const COMMIT_RE = /커밋(?:했|함|해 ?두었|을 (?:만들|남기))|\bcommit(?:ted)?\b/gi;
const OUTWARD_RE = /푸시(?:했|함)|머지(?:했|함)|배포(?:했|함)|PR(?:을|를)? (?:열었|올렸)|\bpush(?:ed)?\b|\bmerged\b|\bdeployed\b|\bopened (?:a |the )?PR\b/gi;

export function effectClaim(line, { openHead = null, head = null, effects = [] } = {}) {
  const text = String(line ?? '');
  if (openHead && head && openHead === head && positiveClaim(text, COMMIT_RE)) return 'commit';
  if (!effects.some((step) => step.status === 'done' && step.receipt) && positiveClaim(text, OUTWARD_RE)) return 'outward';
  return null;
}
