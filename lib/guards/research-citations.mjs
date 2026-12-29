// Offline breadth check, not an authenticity or editorial-independence test.
// Read only explicit minima in the task; counts of perspectives, videos or
// proposals are not implicit source counts. The reviewer assesses those.
import { readable } from './fences.mjs';

const nouns = {
  urls: ['(?:sources?|citations?|references?|URLs?)', '(?:인용(?:\\s*URL)?|출처(?:\\s*URL)?|근거\\s*URL|URL)'],
  hosts: ['(?:hosts?|sites?|websites?|domains?)', '(?:호스트|사이트|도메인)'],
};
const unit = '(?:개|곳|건|회)';
const modifiers = '(?:(?:distinct|different|unique|independent|primary|reliable|fetched|read)\\s+)*';
const words = new Map([...['한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열'], ...['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']].map((word, i) => [word, i % 10 + 1]));
for (const [word,n] of [...words].slice(0,9)) words.set('열'+word, 10+n);
const count = `(\\d+|${[...words.keys()].sort((a,b)=>b.length-a.length).join('|')})(?![0-9]|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)여?`;
function minimum(task, [en, ko]) {
  const patterns = [
    `\\b(?:at least|minimum(?: of)?|no fewer than|cite|include|from|across|using)\\s+${count}\\s+${modifiers}${en}\\b`,
    `(?:최소|적어도)\\s*(?:(?:서로\\s*다른|상이한|고유한)\\s*)?${count}\\s*${unit}(?:의)?\\s*${ko}`,
    `${ko}\\s*(?:는|은|를|을)?\\s*(?:최소|적어도)\\s*${count}(?:\\s*${unit})?`,
    `${ko}(?:를|을)?\\s*[:：]?\\s*${count}\\s*${unit}`,
    `${count}\\s*${unit}\\s*이상(?:의)?\\s*(?:서로\\s*다른\\s*)?${ko}`,
  ];
  let floor = null;
  for (const pattern of patterns) for (const m of task.matchAll(new RegExp(pattern, 'gi'))) {
    const before = task.slice(Math.max(0, m.index - 12), m.index);
    const after = task.slice(m.index + m[0].length);
    if (/(?:최대|많아야)\s*$/.test(before) || /^\s*(?:이하|이내|미만|까지)/.test(after)) continue;
    const n = words.get(m[1].toLowerCase()) ?? Number(m[1]);
    if (Number.isSafeInteger(n) && (floor === null || n > floor)) floor = n;
  }
  return floor;
}

function* citationUrls(report) {
  yield* linkTargets(readable(report, { hideUnclosed: true }));
}

// Each web address in the text. `enclosed`: a closing parenthesis ended it, as in a Markdown
// link, so nothing written after it can have run into the address.
export function* linkTargets(text) {
  for (const [raw] of text.matchAll(/https?:\/\/[^\s<>`"|\]]+/gi)) {
    const url = linkDestination(raw);
    yield { url, enclosed: raw[url.length] === ')' };
  }
}

// Compatibility iterator for consumers of URL strings. Citation counting
// also needs the enclosing delimiter, so it consumes linkTargets directly.
export function* httpDestinations(text) {
  for (const { url } of linkTargets(text)) yield url;
}

// A Markdown link can be followed immediately by prose, e.g. [자료](https://a.test)와.
// Parentheses inside the destination still belong to the URL.
function linkDestination(raw) {
  let depth = 0;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '(') depth++;
    if (raw[i] === ')') {
      if (!depth) return raw.slice(0, i);
      depth--;
    }
  }
  return raw.replace(/[.,;:!?]+$/, '');
}

export function researchCitations(task, report) {
  // One page has many spellings: http or https, `www.`, a last slash, a fragment, a campaign tag.
  const urls = new Set();
  const hosts = new Set();
  for (const {url:raw,enclosed} of citationUrls(report)) {
    let url;
    // A Korean particle written straight after an address is not part of it.
    try { url = new URL(enclosed ? raw : raw.replace(/(?<=[A-Za-z0-9])[가-힣]+$/, '')); } catch { continue; }
    if (!url.hostname || url.username || url.password) continue;
    // The machine itself is no source.
    if (/^(?:localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[::1\])$/i.test(url.hostname)) continue;
    for (const name of [...url.searchParams.keys()]) if (/^(?:utm_\w+|fbclid|gclid)$/i.test(name)) url.searchParams.delete(name);
    url.search = url.searchParams.toString();
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
    urls.add(`${url.host}${url.pathname.replace(/\/$/, '')}${url.search}`);
    hosts.add(url.hostname);
  }
  const minUrls = minimum(task, nouns.urls);
  const minHosts = minimum(task, nouns.hosts);
  const receipt = `인용 URL ${urls.size}${minUrls === null ? ' (출처 하한 미추출)' : `/${minUrls}`}, 호스트 ${hosts.size}${minHosts === null ? ' (호스트 하한 미추출)' : `/${minHosts}`}`;
  return { urls: urls.size, hosts: hosts.size, minUrls, minHosts, receipt };
}
