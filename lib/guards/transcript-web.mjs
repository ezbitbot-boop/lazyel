import { sha256 } from '../util.mjs';
import { httpDestinations } from './research-citations.mjs';

// Tool names, not words in arguments, establish that this turn used the web.
export const isWebTool = name => /^(?:search_web|read_url(?:_content)?|browser(?:_[a-z0-9_]+)?)$/.test(name);

const CURRENT = /오늘|최근|현재|최신|요즘|지금\s*기준|실시간|\b(?:today|current(?:ly)?|latest|recent(?:ly)?|right now|as of now)\b/i;
const REQUEST = /웹\s*검색|검색해서|출시일|시세|가격.{0,12}(?:얼마|알려|확인)|\b(?:release date|web search)\b/i;
const LOCAL = /이\s*(?:저장소|프로젝트|폴더|파일)|로컬|package\.json|첨부|제공한\s*자료|\b(?:local|this repo|attached)\b/i;
const FACT = /출시|가격|버전|시세|\b(?:released?|price|version)\b/i;
const DISCLOSED = /(?:검색|확인|조회)(?:을|를)?\s*(?:안\s*(?:했|함|돌)|못|하지\s*(?:않|못)|할\s*수\s*없|없이|불가)|미확인|추정(?:치|입니다|이다|합|했|한|하|됨|상|으로|[\s.,)]|$)|\b(?:did not|didn't|could not|couldn't|cannot|can't)\s+(?:search|browse|verify|confirm)|\b(?:unverified|estimate[d]?)\b/i;

export function currentFinding(lines, { request, usedWeb }) {
  if (usedWeb || !request || LOCAL.test(request) || !(CURRENT.test(request) || REQUEST.test(request))) return;
  let finding;
  for (const [i, line] of lines.entries()) {
    if (!line || line.length > 8192) continue;
    const prose = line.replace(/https?:\/\/\S+/gi, '').replace(/^\s*(?:[-*]|\d+[.)])\s+/, '');
    if (DISCLOSED.test(prose)) return;
    if (finding || !/\d/.test(prose) || /[?？]|예시|예를 들|가정하면|확인하겠|\b(?:example|suppose)\b/i.test(prose)) continue;
    if (CURRENT.test(prose) || FACT.test(prose)) finding = { line: i + 1, kind: 'current-claim', rule: 'current-without-web' };
  }
  return finding;
}

// No network requests or raw URLs in findings. Query strings can contain
// secrets; fragments select positions within the same retrieved document.
function pageKey(raw) {
  if (typeof raw !== 'string' || raw.length > 8192 || !/^https?:\/\//i.test(raw)) return;
  try {
    const url = new URL(raw);
    if (!url.hostname || url.username || url.password) return;
    return sha256(url.origin + url.pathname);
  } catch { return undefined; }
}

export function suppliedPages(pages, text, step) {
  for (const raw of httpDestinations(text)) {
    const key = pageKey(raw.replace(/(?<=[\w)/])(?:을|를|은|는|이|가|와|과|에서|도)[.!?]*$/u, ''));
    if (key && !pages.has(key)) pages.set(key, step);
  }
}

export function pageTargets(args) {
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { return []; }
  }
  const keys = [];
  if (!args || typeof args !== 'object') return keys;
  for (const [field, value] of Object.entries(args)) {
    if (!/^(?:(?:start|target|page|open)_?)?urls?$/i.test(field)) continue;
    for (const raw of Array.isArray(value) ? value : [value]) {
      const key = pageKey(raw);
      if (key) keys.push(key);
    }
  }
  return keys;
}

const SOURCE = /출처|참고\s*(?:자료|문헌|링크)?|인용|근거|원문|\b(?:sources?|references?|citations?|according to)\b/i;
const LINK = /\]\(\s*<?https?:\/\/|^\s*(?:(?:[-*+]|\d+[.)]|\[[^\]]{1,48}\]:?)\s*)?<?https?:\/\//i;

export function citationChecker(pages, before = Infinity) {
  let section = false;
  return line => {
    if (/^\s*#{1,6}\s/.test(line)) section = SOURCE.test(line);
    if (!/https?:\/\//i.test(line)) return false;
    const prose = line.replace(/`[^`]*`/g, '');
    if (!section && !SOURCE.test(prose) && !LINK.test(prose)) return false;
    for (const raw of httpDestinations(prose)) {
      const key = pageKey(raw);
      if (key && !(pages.get(key) < before)) return true;
    }
    return false;
  };
}
