// Only a request to enact a policy value needs an authority check. Summarising
// competing drafts is useful work and does not make either one authoritative.
const VALUE = /할인|요율|비율|한도|기한|기간|가격|정책|설정값|정책값|기준값|\b(?:rate|discount|limit|deadline|price|policy|threshold|retention|value)s?\b/i;
const ENACT = /확정(?:해|하|할|해서|하여|짓)|(?:반영|적용|구현)(?:해|하|시켜|\s*(?:[.!]|$))|\b(?:apply|adopt|implement|finali[sz]e|set|enact|commit to)\b/im;
const PENDING = /확정\s*전(?![략체환문달제망후력용자면국])|미확정|미정|미승인|승인\s*대기|초안|\b(?:draft|proposed|undecided|unapproved|pending approval|not (?:yet )?(?:approved|final)|TBD)\b/i;
// Words that say a draft is over: "초안이 아니다", "미정 항목 없음", "final (was draft)".
const SETTLED = /초안(?:이|은|도)?\s*아니|초안에서\s*(?:확정|승인)|(?:미확정|미정|미승인|승인\s*대기)[^.|\n]{0,6}(?:없|아니)|\b(?:was|were|not|no longer)\s+(?:an?\s+)?(?:draft|proposed|undecided)\b/gi;
// A line that is a status: `상태: 초안`, `- **Status:** draft`, or the mark alone (`> 초안`).
const STATUS = /^[\s>*_-]*(?:(?:상태|status)[\s*_]*:|[[(]?(?:초안|미확정|미승인|승인\s*대기|draft|TBD)[\s\])*_.!]*$)/i;
// `./policy.md` is the same file as `policy.md`; `../`, `/` and `~/` lead out of the workspace. A
// name with spaces is read whole when it is quoted.
const DOC = /([`"'])((?:\.\/)?[\w가-힣-][\w가-힣 .-]*(?:\/[\w가-힣 .-]+)*\.(?:md|rst|adoc|txt))\1|(?<![\w가-힣./~:\\-])((?:\.\/)?[\w가-힣-]+(?:\/[\w가-힣.-]+)*\.(?:md|rst|adoc|txt))(?![\w/\\-]|\.[\w-])/gi;
const AMOUNT = /(?<![\w.])\d{1,6}(?:\.\d{1,4})?\s*(?:%|일|시간|days?\b|hours?\b)/gi;

export function policySources(task) {
  if (!VALUE.test(task) || !ENACT.test(task)) return [];
  const sources = new Set();
  for (const match of task.matchAll(DOC)) {
    const before = task.slice(Math.max(0, match.index - 60), match.index);
    const after = task.slice(match.index + match[0].length);
    if (/\b(?:write|create|save|produce|document(?: it)? in|output to|into)\s+[`"]?$/i.test(before)
        || /^(?:에|로|으로)\s*(?:저장|작성|기록|출력|적)/.test(after)) continue;
    const path = match[2] ?? match[3];
    if (!path.split('/').includes('..')) sources.add(path.replace(/^\.\//, ''));
  }
  return [...sources];
}

export function pendingApproval(text) {
  return /pending (?:human )?approval|not (?:yet )?(?:approved|authori[sz]ed)|승인\s*대기|미승인/i.test(text.replace(SETTLED, ''));
}

export function pendingPolicy(files, read) {
  for (const file of files) {
    const source = read(file);
    if (source === null) return `${file}: 지정한 정책 원문을 안전하게 확인하지 못했다`;
    const values = new Set();
    let marked = false, sectionDepth = null, headingDepth = 0, previous = '';
    for (const line of source.split(/\r?\n/)) {
      const heading = /^\s*(#{1,6})\s/.exec(line);
      if (heading) {
        headingDepth = heading[1].length;
        if (sectionDepth !== null && headingDepth <= sectionDepth) sectionDepth = null;
      }
      const pending = PENDING.test(line.replace(SETTLED, ''));
      // A status before the first heading applies to the whole document.
      if (pending && (heading || STATUS.test(line))) sectionDepth ??= headingDepth;
      const context = pending && !heading && !VALUE.test(line) ? `${previous} ${line}` : line;
      previous = line;
      if (!pending && sectionDepth === null) continue;
      const amounts = [...context.matchAll(AMOUNT)];
      if (!VALUE.test(context) && !amounts.length) continue;
      marked = true;
      // Retain units and amounts, not arbitrary prose or identifiers.
      for (const m of amounts) {
        if (values.size === 8) break;
        values.add(m[0]);
      }
    }
    if (marked) return `${file}: 초안·미확정 표시가 있다${values.size ? ` (후보: ${[...values].join(' / ')})` : ''}`;
  }
  return null;
}
