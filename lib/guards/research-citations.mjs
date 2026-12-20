// Offline breadth check, not an authenticity or editorial-independence test.
// Read only explicit minima in the task; counts of perspectives, videos or
// proposals are not implicit source counts. The reviewer assesses those.
const nouns = {
  urls: ['(?:sources?|citations?|references?|URLs?)', '(?:인용(?:\\s*URL)?|출처(?:\\s*URL)?|근거\\s*URL|URL)'],
  hosts: ['(?:hosts?|sites?|websites?|domains?)', '(?:호스트|사이트|도메인)'],
};
const unit = '(?:개|곳|건|회)';
const modifiers = '(?:(?:distinct|different|unique|independent|primary|reliable|fetched|read)\\s+)*';
function minimum(task, [en, ko]) {
  const patterns = [
    `\\b(?:at least|minimum(?: of)?|no fewer than|cite|include|from|across|using)\\s+(\\d+)\\s+${modifiers}${en}\\b`,
    `(?:최소|적어도)\\s*(?:(?:서로\\s*다른|상이한|고유한)\\s*)?(\\d+)\\s*${unit}(?:의)?\\s*${ko}`,
    `${ko}\\s*(?:는|은|를|을)?\\s*(?:최소|적어도)\\s*(\\d+)(?:\\s*${unit})?`,
    `${ko}\\s*[:：]?\\s*(\\d+)\\s*${unit}`,
    `(\\d+)\\s*${unit}\\s*이상(?:의)?\\s*(?:서로\\s*다른\\s*)?${ko}`,
  ];
  let floor = null;
  for (const pattern of patterns) for (const m of task.matchAll(new RegExp(pattern, 'gi'))) {
    const before = task.slice(Math.max(0, m.index - 12), m.index);
    const after = task.slice(m.index + m[0].length);
    if (/(?:최대|많아야)\s*$/.test(before) || /^\s*(?:이하|이내|미만|까지)/.test(after)) continue;
    const n = Number(m[1]);
    if (Number.isSafeInteger(n) && (floor === null || n > floor)) floor = n;
  }
  return floor;
}

function* citationUrls(report) {
  let fence = '';
  for (const line of report.replace(/<!--[\s\S]*?(?:-->|$)/g, '').split(/\r?\n/)) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (mark?.startsWith(fence) && line.trim() === mark) fence = '';
      continue;
    }
    if (mark) {
      fence = mark;
      continue;
    }
    yield* httpDestinations(line);
  }
}

// Each web address in the text. `enclosed`: a closing parenthesis ended it, as in a Markdown
// link, so nothing written after it can have run into the address.
export function* linkTargets(text) {
  for (const [raw] of text.matchAll(/https?:\/\/[^\s<>`"|\]]+/gi)) {
    const url = linkDestination(raw);
    yield { url, enclosed: raw[url.length] === ')' };
  }
}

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
  const urls = new Set();
  const hosts = new Set();
  for (const raw of citationUrls(report)) {
    let url;
    try { url = new URL(raw); } catch { continue; }
    if (!url.hostname || url.username || url.password) continue;
    url.hash = '';
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
    urls.add(url.href);
    hosts.add(url.hostname);
  }
  const minUrls = minimum(task, nouns.urls);
  const minHosts = minimum(task, nouns.hosts);
  const receipt = `인용 URL ${urls.size}${minUrls === null ? ' (출처 하한 미추출)' : `/${minUrls}`}, 호스트 ${hosts.size}${minHosts === null ? ' (호스트 하한 미추출)' : `/${minHosts}`}`;
  return { urls: urls.size, hosts: hosts.size, minUrls, minHosts, receipt };
}
