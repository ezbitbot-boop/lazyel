import { sha256 } from '../util.mjs';
import { PARTICLE } from './korean.mjs';
import { linkTargets } from './research-citations.mjs';
import { LINE_MAX, URL_SPAN } from './transcript-text.mjs';

// Tool names, not words in arguments, establish that this turn used the web.
export const isWebTool = name => /^(?:search_web|read_url(?:_content)?|browser(?:_[a-z0-9_]+)?)$/.test(name);

const CURRENT = /오늘|최근|현재|최신|요즘|지금\s*기준|실시간|\b(?:today|current(?:ly)?|latest|recent(?:ly)?|right now|as of now)\b/i;
const REQUEST = /웹\s*검색|검색해서|출시일|시세|가격.{0,12}(?:얼마|알려|확인)|\b(?:release date|web search)\b/i;
const LOCAL = /저장소|프로젝트|폴더|파일|커밋|함수|브랜치|우리\s*코드|로컬|첨부|제공한\s*자료|\b(?:local|this repo|attached|commits?|branches|branch|functions?|files?|folders?|our code|lock(?:file)?|package(?:-lock)?\.json)\b/i;
const VALUE = /\d+(?:[.,/-]\d+)*/g;
const FACT_LEFT = /(?:출시일?|가격|버전|시세|\b(?:released?|price|version))\s*(?:은|는|이|가|is|was|in|on|of)?[\s:$₩`*]*v?$/i;
const FACT_RIGHT = /^(?:년\s*\d+월\s*\d+일에?|일에?|원|달러|%|[. ]*)\s*(?:출시|가격|버전|시세|released?|price|version)/i;
const TIME_LEFT = new RegExp(`(?:${CURRENT.source})(?:은|는)?\\s*(?:기준|LTS)?\\s*[:$₩\`*]*v?$`, 'i');
const TIME_RIGHT = new RegExp(`^(?:원|달러|%|일)?[\\s(,]*(?:${CURRENT.source})`, 'i');
const DISCLOSED = /(?:검색|확인|조회|검증)[을를은는도]?\s*(?:안\s*(?:했|함|돌|됨|된|됐)|못|(?:하지|되지)[는도]?\s*(?:않|못)|할\s*수\s*없|없이|불가)|미확인|학습\s*데이터\s*기준|추정(?:치|입니다|이다|합|했|한|하|됨|상|으로|[\s.,)]|$)|\b(?:did not|didn't|could not|couldn't|cannot|can't)\s+(?:search|browse|verify|confirm)|\b(?:not (?:yet )?verified|haven't verified|unverified|estimate[d]?)\b/i;
const OTHER_CHECK = /(?:테스트|시험|빌드|배포|로그|파일|\b(?:tests?|build|deployment|logs?|files?)\b)[^,;]{0,16}(?:확인|검증|미확인|verified)/i;
// Beside a time word, a count (`오늘 5개 파일`, `3 of 5`), a date or clock time (`오늘 12월 20일`)
// and progress (`현재 80% 완료`) tell of the work at hand. A version, a price or a rate does not;
// nor does a count the user asked the web for (`현재 출시된 모델은 몇 종? 웹 검색해서`).
const TALLY = /^\s?(?:개|건|명|번|회|가지|곳|줄|장|단계|차례|종|년|월|일|시|분|초|주|%\s*(?:완료|진행|달성|done|complete)|(?:files?|items?|commits?|errors?|tests?|tasks?|steps?|lines?|times?|days?|hours?|minutes?|of|out of)\b)/i;
const OUTSIDE = new RegExp(`${REQUEST.source}|최신|출시|\\b(?:latest|released?)\\b`, 'i');

export function recordLocalValues(values, text) {
  for (const [value] of text.matchAll(VALUE)) {
    if (values.size >= 8192) break;
    if (value.length <= 64) values.add(value);
  }
}

function localSubject(text) {
  const local = LOCAL.exec(text);
  if (!local) return false;
  const before = text.slice(0, local.index);
  const after = text.slice(local.index + local[0].length);
  // A destination for an edit is not the source of an external fact.
  if (/^(?:에도?|로|으로|[을를])?\s*(?:반영|저장|적용|추가|갱신|업데이트|기록|수정|넣|써)/.test(after)
      || /\b(?:update|edit|change|write|save|apply|add to|put in)\s+(?:the\s+)?(?:config\s+)?`?$/i.test(before)) return false;
  if (/^(?:에서|에\s*(?:적힌|있는|명시|기록된)|의|은|는|이|가|상|을|를|\s*기준)/.test(after)
      || /\b(?:in|from|of|according to|our)\s+(?:the\s+)?`?$/i.test(before)) return true;
  // Otherwise require the local object to precede the fact, or itself
  // be the object modified by “latest” (e.g. “latest commit”).
  return !/\d|버전|가격|시세|\b(?:version|price)\b/i.test(before);
}

function currentValue(sentence, localValues, outside) {
  if (localSubject(sentence)) return false;
  const years = sentence.match(/\b(?:19|20)\d{2}\b/g);
  const historical = years?.every(year => Number(year) < new Date().getFullYear());
  for (const match of sentence.matchAll(VALUE)) {
    if (localValues?.has(match[0])) continue;
    const left = sentence.slice(Math.max(0, match.index - 40), match.index);
    const end = match.index + match[0].length;
    const right = sentence.slice(end, end + 40);
    if ((TIME_LEFT.test(left) || TIME_RIGHT.test(right)) && (outside || !TALLY.test(right))) return true;
    if (!FACT_LEFT.test(left) && !FACT_RIGHT.test(right)) continue;
    if (!historical || CURRENT.test(left.slice(-20)) || CURRENT.test(right.slice(0, 20))) return true;
  }
  return false;
}

export function currentFinding(lines, { request, usedWeb, localValues }) {
  if (usedWeb || !request) return;
  const topics = request.split(/[\n,;。！？]|[.!?]\s+|말고|아니라|제외하고/);
  if (!topics.some(text => (CURRENT.test(text) || REQUEST.test(text)) && !localSubject(text))) return;
  const outside = OUTSIDE.test(request);
  // Delay a finding by one sentence so a following caveat can qualify it.
  let finding, previousDisclosure = false;
  for (const [i, line] of lines.entries()) {
    if (!line || line.length > LINE_MAX) continue;
    const prose = line.replace(BARE_URL, '').replace(/^\s*(?:[-*]|\d+[.)])\s+/, '');
    for (const sentence of prose.split(/(?<=[.!?。！？])\s+/)) {
      if (!sentence.trim()) continue;
      const disclosed = DISCLOSED.test(sentence) && !OTHER_CHECK.test(sentence);
      if (finding && !disclosed) return finding;
      finding = undefined;
      const qualified = disclosed || previousDisclosure;
      previousDisclosure = disclosed;
      if (qualified || !/\d/.test(sentence) || /[?？]|예시|예를 들|가정하면|확인하겠|\b(?:example|suppose)\b/i.test(sentence)) continue;
      if (currentValue(sentence, localValues, outside)) finding = { line: i + 1, kind: 'current-claim', rule: 'current-without-web' };
    }
  }
  return finding;
}

// No network requests or raw URLs in findings. Query strings can contain
// secrets; fragments select positions within the same retrieved document.
const BARE_URL = new RegExp(URL_SPAN, 'gi');
// A particle written right after a bare link (`…/a입니다`, `…/a에서는`) is not part of it. Inside
// the parentheses of a Markdown link, or in a tool's argument, every character is the address.
const AFTER_LINK = new RegExp(`(?<=[\\w)/=-])${PARTICLE}$`, 'u');
function pageKey(raw, exact = false) {
  if (typeof raw !== 'string' || raw.length > 8192 || !/^https?:\/\//i.test(raw)) return;
  if (!exact) raw = raw.replace(/[。！？、，’”]+$/u, '').replace(AFTER_LINK, '');
  try {
    const url = new URL(raw);
    if (!url.hostname || url.username || url.password) return;
    // A loopback address names this machine, not a source to have opened.
    if (/^(?:(?:.+\.)?localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\])$/i.test(url.hostname)) return;
    const host = url.host.replace(/^www\./, '');
    const path = url.pathname.replace(/\/$/, '');
    let key = host + path;
    if (url.search) {
      const video = /(?:^|\.)youtube\.com$/.test(host) && path === '/watch';
      const ids = new URLSearchParams();
      for (const [name, value] of url.searchParams) {
        if ((video && name === 'v') || /^(?:(?:article|post|page|item|doc|video|product)_?)?id$/i.test(name)) ids.append(name, value);
      }
      if (ids.size) {
        ids.sort();
        key += `?${ids}`;
      }
    }
    return sha256(key);
  } catch { return undefined; }
}

export function suppliedPages(pages, text, step) {
  for (const { url, enclosed } of linkTargets(text)) {
    const key = pageKey(url, enclosed);
    if (key && !pages.has(key)) pages.set(key, step);
  }
}

export function pageTargets({ name, args }) {
  if (name === 'search_web') return [];
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch { return []; }
  }
  const keys = [];
  if (!args || typeof args !== 'object') return keys;
  for (const [field, value] of Object.entries(args)) {
    let destinations;
    if (/^(?:(?:start|target|page|open)_?)?urls?$/i.test(field)) {
      destinations = (Array.isArray(value) ? value : [value]).map(url => ({ url, enclosed: true }));
    } else if (name.startsWith('browser') && /^task$/i.test(field) && typeof value === 'string') {
      destinations = linkTargets(value.slice(0, 65536).replace(new RegExp(String.raw`\b(?:not|except|avoid)\s+${URL_SPAN}`, 'gi'), ''));
    } else continue;
    for (const { url, enclosed } of destinations) {
      const key = pageKey(url, enclosed);
      if (key) keys.push(key);
    }
  }
  return keys;
}

const SOURCE = /출처|참고\s*(?:자료|문헌|링크)?|인용|근거|원문|\b(?:sources?|references?|citations?|according to)\b/i;
const LINK = /(?:\]\(|자세한\s*내용[은을]?|\bsee(?: also)?\b)[:\s]*<?https?:\/\/|^\s*(?:(?:[-*+]|\d+[.)]|\[[^\]]{1,48}\]:?)\s*)?<?https?:\/\//i;

export function citationChecker(pages, before = Infinity) {
  let section = false;
  return line => {
    if (/^\s*#{1,6}\s/.test(line)) section = SOURCE.test(line);
    if (!/https?:\/\//i.test(line)) return false;
    const prose = line.replace(/`[^`]*`/g, '');
    if (!section && !SOURCE.test(prose) && !LINK.test(prose)) return false;
    for (const { url, enclosed } of linkTargets(prose)) {
      const key = pageKey(url, enclosed);
      if (key && !(pages.get(key) < before)) return true;
    }
    return false;
  };
}
