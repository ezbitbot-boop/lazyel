// Only the requester can supply equivalent spellings. A word shared by two
// phrases, or a term the query author added, is not another requested form.
const QUOTED = /[“‘"'「]([^”’"'」\n]{1,160})[”’"'」]/gu;
const VARIANT = /(?:동의어|유의어|오타|오탈자|초성|약칭|약어|줄임말|별칭|변형|synonyms?|typos?|aliases|abbreviations?)\s*[:：]?\s*[(（]([^()（）\n]{1,256})[)）]/giu;
const clean = value => value.trim().replace(/^[“‘"'「]|[”’"'」]$/gu, '').replace(/\s+/g, ' ');
const exhaustive = /빠짐없|누락\s*없이|전수|모두|전부|전체|모든|\b(?:all|complete|exhaustive)\b/i;
const limited = /일부|예시|표본|미확인|미실시|미완|불가|못했|않았|만\s*(?:검색|조회)|\b(?:sample|only|partial|not)\b/i;

function requestedForms(request) {
  const forms = new Set();
  for (const [, phrase] of request.matchAll(QUOTED)) forms.add(clean(phrase));
  for (const [, group] of request.matchAll(VARIANT)) {
    for (const phrase of group.split(/[,，、;/]/)) forms.add(clean(phrase));
  }
  forms.delete('');
  return forms.size <= 32 ? [...forms] : [];
}

// Track positive substring predicates, not every string in the SQL (dates,
// formatter arguments and unrelated column filters must not imply coverage).
export function searchTerms(where) {
  const terms = [];
  const pattern = /(?:\binstr\s*\(\s*(?:\w+\.)?(?:body|text|content|message)\s*,\s*'((?:[^']|'')+)'\s*\)\s*>\s*0|\b(?:body|text|content|message)\s+like\s+'%([^'%_]+)%')/gi;
  for (const [, literal, like] of where.matchAll(pattern)) terms.push((literal ?? like).replaceAll("''", "'"));
  return terms;
}

function listMismatch(view, forms, lines, start, deadline) {
  // Match complete items, retaining duplicate texts. Only an observed row
  // outside the requested forms is a known distractor; a paraphrase is not.
  const items = new Map();
  for (const row of view.rows) {
    if (Date.now() > deadline) return;
    const text = clean(row[view.body]);
    const item = view.title && !view.speaker ? clean(row[view.title]) : text;
    const relevant = forms.some(term => text.includes(term));
    if (!item || (items.has(item) && items.get(item).relevant !== relevant)) return;
    items.set(item, { relevant, remaining: (items.get(item)?.remaining ?? 0) + 1 });
  }
  let seen = false, unknown = false;
  for (let i = start + 1; i < lines.length; i++) {
    if (Date.now() > deadline || lines[i].length > 4096) return;
    if (!lines[i].trim()) continue;
    const bullet = /^\s*(?:[-*+>]|\d+[.)])\s+(.+)$/.exec(lines[i]);
    if (!bullet) break;
    const entry = items.get(clean(bullet[1]));
    if (!entry) unknown = true;
    else if (!entry.relevant) return { i, rule: 'topic-relevance' };
    else entry.remaining--;
    seen = true;
  }
  if (seen && !unknown) {
    for (const { relevant, remaining } of items.values()) {
      if (relevant && remaining > 0) return { i: start, rule: 'topic-coverage' };
    }
  }
}

export function topicFindings({ request = '', lines, deadline }, views) {
  if (Date.now() > deadline || request.length > 16384) return [];
  const forms = requestedForms(request);
  const bodies = views.filter(view => view.body && !view.aggregate);
  if (bodies.length !== 1) return [];
  const [view] = bodies;
  const searched = view.terms;
  if (!searched.length && (!forms.length || !/검색|찾|관련|search|find/i.test(request))) return [];
  const related = forms.length && (!searched.length || forms.some(term => searched.includes(term)));
  const narrow = searched.length && forms.some(term => !searched.some(part => term.includes(part)));
  let matches = 0;
  if (related) for (const row of view.rows) {
    if (Date.now() > deadline) return [];
    const text = clean(row[view.body]);
    if (forms.some(term => text.includes(term))) matches++;
  }
  const result = [];
  for (let i = 0; i < lines.length && Date.now() <= deadline; i++) {
    const line = lines[i];
    if (!line || line.length > 4096 || limited.test(line)) continue;
    const count = /(\d[\d,]*)\s*(?:건|개|편|messages?\b|documents?\b|matches\b)/i.exec(line);
    if (/문구|문자열|일치|그대로|literal|exact/i.test(line) && !view.clipped && searched.length === 1) {
      const term = line.matchAll(QUOTED).next().value?.[1];
      if (term === searched[0] && count && +count[1].replaceAll(',', '') !== view.rows.length) {
        result.push({ line: i + 1, kind: 'topic-count', rule: 'topic-count' });
      }
      continue;
    }
    if (!related || !/검색|조회|관련|표현|목록|결과|\b(?:search|results?|list|matches)\b/i.test(line)) continue;
    const full = exhaustive.test(line) && forms.length > 1;
    const listed = full && /목록|명단|내역|리스트|\blist\b/i.test(line);
    let mismatch;
    if (full && (narrow || view.clipped) && !/일치|정확|literal|exact/i.test(line)) {
      mismatch = { i, rule: 'topic-scope' };
    } else if (listed && forms.some(term => line.includes(term))) {
      mismatch = listMismatch(view, forms, lines, i, deadline);
    } else if (count && !narrow && !view.clipped && /관련|유사|변형|related|variants/i.test(line)
        && forms.some(term => line.includes(term)) && +count[1].replaceAll(',', '') !== matches) {
      mismatch = { i, rule: 'topic-count' };
    }
    if (mismatch) result.push({ line: mismatch.i + 1, kind: mismatch.rule, rule: mismatch.rule });
  }
  return result;
}
