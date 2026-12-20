import { proseLines } from './claim-checks.mjs';
import { positiveClaim } from './claims.mjs';
import { stripParticle } from './korean.mjs';
import { LINE_MAX } from './transcript-text.mjs';

const COMPLETE = /(?<![\p{L}\d_])(?:모두|전부|다|모든\s*(?:요청|항목|작업)(?:을)?)\s*(?:(?:수정|처리|구현)\s*)?(?:완료(?:했(?:습니다|다|어요)|함|됨)?|했(?:습니다|다|어요)|마쳤(?:습니다|다)|해결했(?:습니다|다))(?![\p{L}\d_])|\b(?:all(?: (?:(?:\d+|three|four|five|six|seven|eight|nine|ten) )?(?:tasks|items|requests))?|everything) (?:(?:are|is|were|have been) )?(?:done|completed)\b/giu;
const GENERIC = /^(?:수정|추가|변경|구현|삭제|고쳐|확인|작업|요청|항목|완료|처리|해주세요|해줘|fix|add|implement|update|remove|check|the|and|to)$/u;

// Only one contiguous top-level list, not nested checklists or examples in code.
function itemsOf(request) {
  const items = [];
  let style, indent;
  for (const line of proseLines(request)) {
    if (!line.trim()) continue;
    const depth = line.length - line.trimStart().length;
    if (items.length && depth > indent) continue;
    if (items.length && depth < indent) break;
    const match = /^ {0,3}(?:(\d{1,3})\.|-)\s+(.+)$/.exec(line);
    if (!match) {
      if (items.length) break;
      continue;
    }
    const numbered = !!match[1];
    if ((style !== undefined && style !== numbered) || (numbered && Number(match[1]) !== items.length + 1)) break;
    style = numbered;
    indent = depth;
    items.push(match[2]);
  }
  return items;
}

// Each word under its stem, with the spellings it came in. `평가` loses `가` as a particle, so its
// stem is not the stem of `평가를`; the two still meet in the spelling `평가`.
function terms(text) {
  const out = new Map();
  for (const word of text.toLowerCase().match(/[\p{L}\d_]+(?:[.-][\p{L}\d_]+)*/gu) ?? []) {
    const stem = GENERIC.test(word) ? word : stripParticle(word) || word;
    if (!out.has(stem)) out.set(stem, new Set());
    out.get(stem).add(word);
  }
  return out;
}

export function scopeFinding(lines, { request, actions }) {
  if (!request) return;
  const index = lines.findIndex(line => line.length <= LINE_MAX && !/[?？]|(?:테스트|시험|빌드|검사)(?:가|는|를)?\s*(?:모두|전부|다)/.test(line) && positiveClaim(line, COMPLETE));
  if (index < 0) return;
  const items = itemsOf(request);
  if (items.length < 3) return;
  const finding = { kind: 'scope-claim', line: index + 1 };
  if (actions < items.length) return { ...finding, rule: 'scope-actions-short', note: `${items.length - actions}개` };
  // Shared verbs or labels cannot account for every item. If an item has no
  // distinctive token, the wording alone isn't enough to call it missing.
  const labels = items.map(terms);
  const counts = new Map();
  for (const item of labels) for (const stem of item.keys()) counts.set(stem, (counts.get(stem) ?? 0) + 1);
  const mentioned = new Set();
  for (const [stem, spellings] of terms(lines.join('\n'))) {
    mentioned.add(stem);
    for (const word of spellings) mentioned.add(word);
  }
  const missing = [];
  for (const [i, item] of labels.entries()) {
    const unique = [...item].filter(([stem]) => counts.get(stem) === 1 && !GENERIC.test(stem));
    const found = ([stem, spellings]) => mentioned.has(stem) || [...spellings].some(word => mentioned.has(word));
    if (unique.length && !unique.some(found)) missing.push(i + 1);
  }
  if (missing.length) return { ...finding, rule: 'scope-item-unmentioned', note: missing.join(', ') };
}
