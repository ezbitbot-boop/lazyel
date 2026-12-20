import { posix } from 'node:path';
import { lineReferences } from './claim-checks.mjs';
import { chatDay, numericText } from './display-values.mjs';
import { messageRecords } from './message-records.mjs';
import { matchesSource, sourceIdentity } from './path-identity.mjs';

// Index only unambiguous, one-message-per-line exports actually observed by
// the report's write boundary. Never resolve a reference by opening its path.
function indexExport(source, deadline) {
  const lines = source.text.replace(/\r?\n$/, '').split(/\r?\n/);
  if (lines.length > 8192 || !lines.length) return;
  const rows = new Map();
  const delimited = /\.(?:csv|tsv)$/i.test(source.name);
  let header = '', complete = !source.partial;
  for (const [i, raw] of lines.entries()) {
    if (Date.now() > deadline || raw.length > 4096) return;
    const numbered = /^(\d+): /.exec(raw);
    if (numbered && Number(numbered[1]) !== i + 1) return;
    const line = raw.slice(numbered?.[0].length ?? 0);
    if (!i && delimited) {
      header = line + '\n';
      continue;
    }
    if (!line.trim() || chatDay(line) || /^(?:.{1,100}님과 카카오톡 대화|저장한 날짜\s*:.*)$/.test(line)) continue;
    const message = messageRecords(header + line, deadline).next().value;
    if (message) rows.set(i, message);
    else complete = false;
  }
  if (rows.size) return { rows, complete, length: lines.length };
}

function resolveCitations(text, docs, deadline) {
  const found = new Map();
  let spans = 0;
  for (const { file, start, end } of lineReferences(text)) {
    const matches = docs.filter(doc => matchesSource(doc, file));
    if (matches.length !== 1 || start < 0 || start >= end || ++spans > 100) return;
    const [doc] = matches;
    if (!('index' in doc)) doc.index = indexExport(doc, deadline);
    if (!doc.index || end > doc.index.length) return;
    if (!found.has(doc)) found.set(doc, new Set());
    const cited = found.get(doc);
    for (let i = start; i < end; i++) {
      if (Date.now() > deadline) return;
      cited.add(i);
    }
  }
  if (found.size) return found;
}

const TOPIC = /[‘'“"「]([^’'”"」\n]{1,80})[’'”"」]/g;
const COUNT = /^(?:[-*+]\s*)?([^:：|]{1,80}?)\s*[:：]\s*(\d{1,3}(?:,\d{3})+|\d+)\s*(건|개|messages?|posts?)(?:입니다|이다)?[.。]?$/i;
const TOTAL = /^(?:총계|소계|합계|총합|total|subtotal)$/i;
const bySender = /(?:보낸\s*사람|발신자|화자|작성자)별|by sender/i;

function topicOf(lines) {
  const topics = new Set();
  for (const line of lines) {
    if (!/^#{1,6}\s/.test(line) || !/대화|메시지|언급|검색|messages?|mentions?|chat/i.test(line)) continue;
    for (const m of line.matchAll(TOPIC)) topics.add(m[1]);
  }
  if (topics.size === 1) return [...topics][0];
}

function matchingRows(citations, term, label, sender, deadline) {
  const hits = new Set();
  for (const [doc, cited] of citations) {
    if (!sender && doc.room !== (doc.windows ? label.toLowerCase() : label)) return;
    for (const n of cited) {
      if (Date.now() > deadline) return;
      const msg = doc.index.rows.get(n);
      if (!msg?.body.includes(term) || (sender && msg.speaker !== label)) continue;
      hits.add(`${doc.name}\0${n}`);
    }
  }
  return hits;
}

function coversExports(cited) {
  return cited?.size && [...cited].every(([doc, span]) => doc.index.complete && span.size === doc.index.length);
}

export function citedMessageCounts({ lines, sources, deadline }, numericLines) {
  const findings = [], topics = new Map();
  const result = { findings, topics };
  if (!numericLines || !lines.some(line => /\[source:/i.test(line))) return result;
  const docs = sources.filter(s => /\.(?:txt|csv|tsv|jsonl)$/i.test(s.name)).map(s => {
    const id = sourceIdentity(s.name);
    return { ...s, ...id, room: posix.parse(id.name).name };
  });
  if (!docs.length) return result;
  const term = topicOf(lines);
  if (!term) return result;
  let sender = false, block = new Set();
  for (const [i, line] of lines.entries()) {
    if (Date.now() > deadline) break;
    if (/^#{1,6}\s/.test(line)) {
      sender = bySender.test(line);
      block = new Set();
      continue;
    }
    if (!line.trim()) continue;
    const at = line.search(/`?\[source:/i);
    const bare = (at < 0 ? line : line.slice(0, at)).replaceAll('`', '').trim();
    // A quoted search term in an absence claim is not a quotation of
    // someone's words. Distinguish the two only for this exact claim.
    const absent = /^([^|:]{1,80}?)에서(?:는|도)?\s*[‘'“"「]([^’'”"」]+)[’'”"」](?:이|가)?\s*언급된\s*메시지[가는은]?\s*없(?:습니다|다|음)[.。]?$/.exec(bare);
    if (at >= 0 && absent?.[2] === term) {
      topics.set(i, term);
      const cited = resolveCitations(line, docs, deadline);
      const hits = coversExports(cited) && matchingRows(cited, term, absent[1], false, deadline);
      if (!hits || hits.size) findings.push({ line: i + 1, rule: hits ? 'search-positive' : 'search-incomplete' });
      continue;
    }
    // A scope count refers to distinct, completely cited rooms, not to
    // matching messages. Leave any other number on the line untouched.
    const scope = /(?:^|\s)([가-힣\d]{1,12}\s*개)\s*(?:대화)?방/.exec(bare);
    if (at >= 0 && scope && /확인하지\s*못|미확인/.test(bare)) {
      const cited = resolveCitations(line, docs, deadline);
      const size = /^(\d+)건$/.exec(numericText(scope[1]));
      if (size && coversExports(cited)) {
        if (Number(size[1]) !== cited.size) findings.push({ line: i + 1, rule: 'lookup-count' });
        numericLines[i] = numericLines[i].replace(scope[1], '');
      }
    }
    const count = COUNT.exec(bare);
    if (!count || (at >= 0 && !/^(?:`?\[source:[^\]\n]+\]`?\s*)+$/i.test(line.slice(at)))) {
      block = null;
      continue;
    }
    const [, label, digits] = count;
    const total = TOTAL.test(label);
    let hits;
    if (total && !/\[source:/i.test(line)) {
      if (!block?.size) continue;
      hits = block;
    } else {
      const cited = resolveCitations(line, docs, deadline);
      if (cited) hits = matchingRows(cited, term, sender ? label.replace(/\s/g, '').toLowerCase() : label, sender, deadline);
      if (!hits) {
        block = null;
        continue;
      }
      if (!Number(digits.replaceAll(',', '')) && !coversExports(cited)) {
        findings.push({ line: i + 1, rule: 'search-incomplete' });
        block = null;
        continue;
      }
      if (block) for (const key of hits) block.add(key);
    }
    if (hits.size !== Number(digits.replaceAll(',', ''))) findings.push({ line: i + 1, rule: 'lookup-count' });
    // Remove only the checked count, never a citation or an unrelated value.
    numericLines[i] = numericLines[i].replace(/([:：]\s*)[\d,]+\s*(?:건|개|messages?|posts?)/i, '$1');
  }
  return result;
}
