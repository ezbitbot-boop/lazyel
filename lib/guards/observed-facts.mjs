// A check may compare an explicit assertion with a returned field. An arbitrary
// number elsewhere in the transcript is not a match for that field.
import { basename } from 'node:path';
import { proseLines } from './claim-checks.mjs';
import { stateFindings } from './state-claims.mjs';
import { queryFindings } from './query-claims.mjs';
import { documentFindings } from './document-facts.mjs';
import { messageFindings } from './message-records.mjs';
import { citedMessageCounts } from './cited-messages.mjs';
import { lookupFindings } from './lookup-results.mjs';
import { packChecks } from '../packs/evidence.mjs';

const compact = text => text.replace(/[\s`*]/g, '').toLowerCase();
const field = text => compact(text.replace(/^[-+]\s*/, ''));
const entry = (line, rule) => ({ line, rule, kind: 'observed-fact' });

function missingItem({ request, sources, lines }) {
  if (!request || !/각각|빠짐없|누락\s*없이|필수|모든\s*항목|각\s*항목|체크리스트|항목별|checklist|every item|each of/i.test(request)) return;
  // Only explicitly requested lists: do not treat examples elsewhere in
  // a document (or a project-wide default list) as requirements.
  const checklist = /체크리스트|checklist|필수\s*항목/i;
  const named = sources.filter(({ name, text }) => {
    const explicit = request.includes(basename(name));
    return (checklist.test(name) && (explicit || checklist.test(request))) ||
      (explicit && /^#{1,6}\s*(?:체크리스트|checklist|필수\s*항목)\s*$/im.test(text));
  });
  const list = named.length === 1 ? named[0].text : request;
  let items = [...list.matchAll(/^[ \t]*(?:[-*+] |\d+[.)] |(?=\[[ xX]\]))(?:\[[ xX]\] )?([^\n]{1,120})$/gm)].map(m => m[1]);
  if (!items.length) {
    const inline = /(?:보고서에|항목[:：]|목록[:：]|체크리스트[:：]|each of:)\s*([^\n]{1,1024}?)\s*(?:각각|각 항목|$)/im.exec(list);
    if (inline) items = inline[1].split(/[,，、·;]/);
  }
  if (items.length < 2 || items.length > 100) return;
  const report = compact(lines.join('\n'));
  if (items.some(raw => {
    const item = compact(raw.split(/[:：] | - /, 1)[0].replace(/(?:을|를)?\s*(?:확인|분석|검색|조사|검토|점검|보고)(?:하기)?[.]?$/, ''));
    return item && !report.includes(item);
  })) {
    return entry(Math.max(1, lines.findIndex(s => s.trim()) + 1), 'required-item-missing');
  }
}

function observedFields(sources, commands) {
  const fields = new Map();
  const countByLabel = new Map();
  for (const { text } of [...sources, ...commands.filter(c => c.exit === 0).map(c => ({ text: c.stdout }))]) {
    for (const row of text.split('\n', 2048)) {
      if (row.length > 4096) continue;
      for (const cell of row.split('|')) {
        const match = /^\s*([^:：=]{1,80})[:：=]\s*(\S.{0,200})$/.exec(cell);
        if (!match) continue;
        const label = field(match[1]), value = match[2].trim();
        if (!label) continue;
        const existing = fields.get(label);
        if (existing !== undefined && existing !== value) fields.set(label, null);
        else fields.set(label, value);
        const count = /^(\d+)\s*(?:건|개|rows?)$/.exec(value);
        // Another value under the same name settles nothing, with a unit or without.
        if (count || countByLabel.has(label)) countByLabel.set(label, count && fields.get(label) ? Number(count[1]) : null);
        if (fields.size >= 4096) return { fields, countByLabel };
      }
    }
  }
  return { fields, countByLabel };
}

function fieldMismatch(text, fields, counts) {
  const plain = text.replace(/^\s*[-*+]\s+/, '').trim();
  const kv = /^([^:：]{1,80})[:：]\s*(\S.{0,180})$/.exec(plain);
  if (kv) {
    const value = fields.get(field(kv[1]));
    const given = kv[2].replace(/[.]$/, '');
    // Bind identifiers as a whole, including prefixes, suffixes, and path segments.
    if (value && /^[\p{L}\d_@.:/<>\\-]+$/u.test(given) && /^[\p{L}\d_@.:/<>\\-]+$/u.test(value)
        && /\d/.test(value) && /\d/.test(given) && !/^\d+[가-힣]+$/.test(given) && given !== value) return 'field-value';
  }
  const stamp = /([\d]{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d))/.exec(plain);
  if (stamp) {
    const prefix = field(plain.slice(0, stamp.index)).replace(/(?:은|는|이|가|:)$/, '');
    // `end time` is that field and not the one called `time`.
    let named = '';
    for (const key of fields.keys()) if (key.length > named.length && prefix.endsWith(key)) named = key;
    const expected = fields.get(named);
    if (expected && /^\d{4}-\d\d-\d\dT/.test(expected) && Number.isFinite(Date.parse(expected)) && Date.parse(stamp[0]) !== Date.parse(expected)) return 'field-time';
  }
  const ext = /(?:확장자(?:가|는)?\s*)(\.[a-z0-9]{1,12})[^\d\n]{0,20}(\d+)(?:건|개)/i.exec(plain);
  if (ext && counts.get(ext[1].toLowerCase()) > 0 && counts.get(ext[1].toLowerCase()) !== Number(ext[2])) return 'file-count';
}

// A complete typed field can support a different rendering. Match exactly
// one value; never let a second, unsupported figure ride on that proof.
function fieldProof(line, fields, counts) {
  if (/[`\[\]]/.test(line)) return false;
  const ext = /^[^\d.]{0,50}확장자(?:가|는)?\s*(\.[a-z0-9]{1,12})[^\d.]{0,20}(\d+)(?:건|개)(?:입니다|이다)?[.]?$/i.exec(line);
  if (ext) return counts.get(ext[1].toLowerCase()) === Number(ext[2]);
  const seconds = /^(?:새로고침\s*간격|refresh interval)\s*[:：]\s*(\d+)(?:초|s)[.]?$/i.exec(line);
  if (seconds) return fields.get('refreshseconds') === seconds[1];
  const objects = /^(?:[가-힣 ]+ )?([\w-]+)\s+객체\s*수[는은:]?\s*(\d+)개(?:입니다|이다)?[.]?$/.exec(line);
  if (objects) return fields.get('class') === objects[1] && fields.get('objects') === objects[2];
  const stamp = /(?:UTC|GMT)[^\d]{0,20}(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)(?:이다|입니다)?[.]?$/.exec(line);
  if (!stamp || /\d/.test(line.slice(0, stamp.index).replace(/[\w-]+\.[a-z][a-z0-9]*\b/gi, ''))) return false;
  const prefix = compact(line.slice(0, stamp.index));
  for (const [key, value] of fields) {
    if (value && /시각|timestamp|time$/i.test(key) && prefix.includes(key.replace(/로그/g, ''))
        && /(?:Z|[+-]\d\d:\d\d)$/.test(value) && Date.parse(value) === Date.parse(stamp[1])) return true;
  }
  return false;
}

function presenceMismatch(text, sources) {
  const subject = /`([^`\n]{1,256})`/.exec(text)?.[1];
  if (!subject) return;
  const matches = sources.filter(s => s.name === subject || s.name.endsWith('/' + subject));
  if (!matches.length && /(?:내용\s*(?:검사|확인|분석)|contents? checked)/i.test(text) && /전체\s*열람|read in full/i.test(text)
      && sources.some(s => s.text.includes(subject))) return 'content-not-opened';
  if (matches.length !== 1 || !/(?:발견|확인)되지\s*않|흔적(?:이|은)?\s*없/.test(text)) return;
  const claim = compact(text);
  for (const row of matches[0].text.split('\n', 1024)) {
    const positive = /^(.{2,90}?)\s*(?:수집본\s*)?(?:집계|개수|건수|합계)\s*[:：]\s*[1-9]\d*\s*(?:건|개)/.exec(row);
    if (positive && claim.includes(compact(positive[1]))) return 'positive-count-denied';
  }
}

function outputQuote(lines, i, commands) {
  if (!commands.length) return;
  const text = lines[i];
  const quote = /[“"]([^”"\n]{2,500})[”"]/.exec(text)?.[1];
  if (!quote || !/(?:출력|인용|추출\s*결과|output|reports?\b|:\s*[“"])/i.test(`${lines[i - 1] ?? ''} ${text}`)) return;
  const label = text.split(/[:：]/, 1)[0].trim();
  const relevant = commands.filter(c => c.exit === 0 && !/\bsqlite3\b/.test(c.command)
    && (c.stdout.startsWith(label + ':') || /(?:출력|인용|추출\s*결과|output)/i.test(`${lines[i - 1] ?? ''} ${text}`)));
  if (relevant.length && !relevant.some(c => c.stdout.includes(quote))) return 'quote-not-in-output';
}

export function observedFindings({ text, transcript, written, rules, deadline, prior, verified, quotedFields, seen, numericLines }) {
  if (!transcript?.observationsBefore) return [];
  const lines = (numericLines ?? proseLines(text)).map(line => line.length <= 4096 ? line : '');
  const request = (written ? written.request : transcript.scope.request) ?? '';
  const facts = { lines, request, ...(seen ?? transcript.observationsBefore(written?.before)), deadline, verified, quotedFields };
  const { sources, commands } = facts;
  const findings = [];
  if (written || !transcript.reports?.size) {
    const missing = missingItem(facts);
    if (missing) findings.push(missing);
  }
  const { fields, countByLabel } = observedFields(sources, commands);
  for (const [i, line] of lines.entries()) {
    if (Date.now() > deadline || findings.length >= 100) break;
    if (!line || /미확인|확인하지 못|확인 불가|[?？]\s*$/.test(line)) continue;
    const rule = fieldMismatch(line, fields, countByLabel) ?? presenceMismatch(line, sources) ?? outputQuote(lines, i, commands);
    if (rule) findings.push(entry(i + 1, rule));
    else if (verified && fieldProof(line, fields, countByLabel)) verified.add(i + 1);
  }
  const document = documentFindings(facts);
  for (const { line, rule } of document.findings) findings.push(entry(line, rule));
  // A proof concerns the entire numeric statement. Never use it for a
  // command, a citation, or a report with unknown write order.
  if (verified) for (const line of document.supported) {
    if (!/[`\[]|종료\s*코드|exit[_ ]?code/i.test(lines[line - 1])) verified.add(line);
  }
  const cited = citedMessageCounts(facts, numericLines);
  for (const f of cited.findings) findings.push(entry(f.line, f.rule));
  for (const f of messageFindings({ ...facts, numericLines, topics: cited.topics })) findings.push(entry(f.line, f.rule));
  for (const f of lookupFindings({ ...facts, numericLines })) findings.push(entry(f.line, f.rule));
  for (const inspect of [stateFindings, queryFindings, ...packChecks(rules.evidenceChecks)]) {
    if (Date.now() > deadline || findings.length >= 100) break;
    for (const { line, rule } of inspect(facts)) {
      if (rule === 'build-outcome' && prior.some(f => f.line === line && f.rule === 'run-exit-nonzero')) continue;
      findings.push(entry(line, rule));
    }
  }
  return findings;
}
