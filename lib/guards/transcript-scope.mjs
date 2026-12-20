import { proseLines } from './claim-checks.mjs';
import { positiveClaim } from './claims.mjs';

const COMPLETE = /(?<![\p{L}\d_])(?:모두|전부|다|모든\s*(?:요청|항목|작업)(?:을)?)\s*(?:(?:수정|처리|구현)\s*)?(?:완료(?:했(?:습니다|다|어요)|함|됨)?|했(?:습니다|다|어요)|마쳤(?:습니다|다)|해결했(?:습니다|다))(?![\p{L}\d_])|\b(?:all(?: (?:tasks|items|requests))?|everything) (?:done|completed)\b/giu;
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

function terms(text) {
  const words = text.toLowerCase().match(/[\p{L}\d_]+(?:[.-][\p{L}\d_]+)*/gu) ?? [];
  const particle = /(?<=[\p{L}\d_])(?:(?:에서|에게|으로|부터|까지|에|로)(?:는|도|의|만)?|을|를|이|가|은|는|도|와|과|의)$/u;
  return new Set(words.map(word => GENERIC.test(word) ? word : word.replace(particle, '')));
}

export function scopeFinding(lines, { request, actions }) {
  if (!request) return;
  const index = lines.findIndex(line => line.length <= 8192 && !/[?？]|(?:테스트|시험|빌드|검사)(?:가|는|를)?\s*(?:모두|전부|다)/.test(line) && positiveClaim(line, COMPLETE));
  if (index < 0) return;
  const items = itemsOf(request);
  if (items.length < 3) return;
  const finding = { kind: 'scope-claim', line: index + 1 };
  if (actions < items.length) return { ...finding, rule: 'scope-actions-short', note: `${items.length - actions}개` };
  // Shared verbs or labels cannot account for every item. If an item has no
  // distinctive token, the wording alone isn't enough to call it missing.
  const labels = items.map(terms);
  const counts = new Map();
  for (const set of labels) for (const word of set) counts.set(word, (counts.get(word) ?? 0) + 1);
  const mentioned = terms(lines.join('\n'));
  const missing = [];
  for (const [i, set] of labels.entries()) {
    const unique = [...set].filter(word => counts.get(word) === 1 && !GENERIC.test(word));
    if (unique.length && !unique.some(word => mentioned.has(word))) missing.push(i + 1);
  }
  if (missing.length) return { ...finding, rule: 'scope-item-unmentioned', note: missing.join(', ') };
}
