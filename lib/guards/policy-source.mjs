// Only a request to enact a policy value needs an authority check. Summarising
// competing drafts is useful work and does not make either one authoritative.
const VALUE = /할인|요율|비율|한도|기한|기간|가격|정책|설정값|정책값|기준값|\b(?:rate|discount|limit|deadline|price|policy|threshold|retention|value)s?\b/i;
const ENACT = /확정(?:해|하|할|해서|하여|짓)|(?:반영|적용|구현)(?:해|하|시켜)|\b(?:apply|adopt|implement|finali[sz]e|set|enact|commit to)\b/i;
const PENDING = /확정\s*전|미확정|미정|미승인|승인\s*대기|초안|\b(?:draft|proposed|undecided|unapproved|pending approval|not (?:yet )?(?:approved|final)|TBD)\b/i;
// `./policy.md` is the same file as `policy.md`; `../`, `/` and `~/` lead out of the workspace.
const DOC = /(?<![\w./~:\\-])((?:\.\/)?[\w가-힣-]+(?:\/[\w가-힣.-]+)*\.(?:md|rst|adoc|txt))(?![\w/\\-]|\.[\w-])/gi;
const AMOUNT = /(?<![\w.])\d{1,6}(?:\.\d{1,4})?\s*(?:%|일|시간|days?\b|hours?\b)/gi;

export function policySources(task) {
  if (!VALUE.test(task) || !ENACT.test(task)) return [];
  const sources = new Set();
  for (const match of task.matchAll(DOC)) {
    const before = task.slice(Math.max(0, match.index - 60), match.index);
    const after = task.slice(match.index + match[0].length);
    if (/\b(?:write|create|save|produce|document(?: it)? in|output to|into)\s+[`"]?$/i.test(before)
        || /^(?:에|로|으로)\s*(?:저장|작성|기록|출력)/.test(after)) continue;
    sources.add(match[1].replace(/^\.\//, ''));
  }
  return [...sources];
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
      const pending = PENDING.test(line);
      // A status before the first heading applies to the whole document.
      if (pending && (heading || /^(?:상태|status)\s*:/i.test(line.trim()))) sectionDepth ??= headingDepth;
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
