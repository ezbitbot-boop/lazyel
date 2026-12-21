// Sweeping claims: "all of them", "100%", "none", "not found". Such a line is only as good as what
// stands behind it; with no count and no named thing (a code span) it is marked for the reader.
// Marked, not refused. From lazyagentic rules 11.6 (a failed lookup is not "there is none") and
// 12.5 (completeness words), and lazyargon's self-check on all/every and absence.

const SCOPE_RE = /(?:^|[^가-힣A-Za-z])(전부(?!터)|모두|모든|전체(?!적)|빠짐없이|100\s?%)|\b(all|every|entire(?:ly)?|everything)\b/i;
const ABSENCE_RE = /(없다(?!면|고\s)|없음|없었다|없습니다|못 찾았다|찾지 못했다)|\b(not found|no such|none|nothing|no (?:errors?|issues?|failures?|matches?|results?))\b/i;
// A count or a named thing counts as backing. The scope word "100%" itself does not.
const BACKING_RE = /`[^`]+`|\d/;

export function sweepingClaims(text) {
  const out = [];
  String(text ?? '').split(/\r?\n/).forEach((line, index) => {
    const scope = SCOPE_RE.exec(line);
    const absence = ABSENCE_RE.exec(line);
    if (!scope && !absence) return;
    const rest = line.replace(/100\s?%/g, ' ');
    if (BACKING_RE.test(rest)) return;
    out.push({ line: index + 1, kind: scope ? 'scope' : 'absence', excerpt: line.trim().slice(0, 80) });
  });
  return out;
}

export const SWEEP_WORD = { scope: '범위', absence: '부재' };
