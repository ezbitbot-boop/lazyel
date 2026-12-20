import { csvRecords } from './csv-parity.mjs';
import { calendar, chatDay } from './display-values.mjs';
import { projectedTable } from './tabular-output.mjs';

const SPEAKER = /^(?:sender|sender_name|author|from|speaker|user(?:name)?|name|닉네임|이름|화자|발화자|보낸\s*사람|작성자|발신자)$/i;
const BODY = /^(?:body|text|message(?:_text)?|content|msg|내용|메시지|발화|본문|대화)$/i;
const WHEN = /^(?:at|date|time|timestamp|datetime|sent_?at|created_?at|ts|일시|시각|시간|날짜)$/i;
const DATE = /(?<![\d-])(?:(\d{4})-)?(\d\d)-(\d\d)(?!\d)/;
const CLOCK = /(?<!\d)(\d\d?):(\d\d)(?::(\d\d))?(?!\d)/;
const clean = s => s.trim().replace(/\s+/g, ' ');
const date = s => DATE.exec(s)?.[0];
const speakerKey = name => name.replace(/\s+/g, '').replace(/(?:님|씨)$/, '').toLowerCase();
const clock = s => { const t = CLOCK.exec(s); return t && `${+t[1]}:${t[2]}${t[3] ? ':' + t[3] : ''}`; };

function message(speaker, body, when) {
  if (typeof speaker !== 'string' || typeof body !== 'string' || speaker.length > 80 || !speaker.trim() || !body.trim()) return;
  const stamp = calendar(when);
  return { speaker: speakerKey(speaker), body: clean(body), day: date(stamp), time: clock(stamp) };
}

function columns(keys) {
  const name = keys.findIndex(k => SPEAKER.test(k)), text = keys.findIndex(k => BODY.test(k));
  if (name < 0 || text < 0) return;
  const stamps = keys.flatMap((k, i) => WHEN.test(k) ? [i] : []);
  return cells => message(cells[name], cells[text], stamps.map(i => cells[i]).join(' '));
}

// A record must carry both fields. Never infer a speaker by proximity to a
// different row. Handles delimited exports, JSONL and timestamped plain text.
export function* messageRecords(input, deadline) {
  const text = input.replace(/^(?:[^\n:]{1,300}:)?\d+:\s*(?=\[|\{|\d{4}[-./]|\d+,\d{4}[-./])/gm, '').replace(/^\d+: (?=\S)/gm, '').trim();
  const first = text.split('\n', 1)[0];
  if (!first || first.length > 4096) return;
  if (!first.startsWith('{')) {
    for (const separator of ['\t', '|', ',']) {
      if (!first.includes(separator)) continue;
      try {
        const rows = separator === ',' ? csvRecords(text) : text.split(/\r?\n/).map(line => line.split(separator)).values();
        const header = rows.next().value.map(clean);
        // A line search normally omits the header. Recognize only the
        // complete id, datetime, sender, message shape in that case.
        const dataRow = row => row.length === 4 && /^\d+$/.test(row[0]) && DATE.test(row[1]) && CLOCK.test(row[1]);
        if (dataRow(header)) {
          yield message(header[2], header[3], header[1]);
          for (const row of rows) {
            if (Date.now() > deadline) return;
            if (dataRow(row)) yield message(row[2], row[3], row[1]);
          }
          return;
        }
        const parse = columns(header);
        if (!parse) continue;
        for (const row of rows) {
          if (Date.now() > deadline) return;
          if (row.length === header.length) yield parse(row);
        }
        return;
      } catch { return; } // an incomplete quoted field is not evidence
    }
  }
  let day = '';
  for (const line of text.split(/\r?\n/)) {
    if (Date.now() > deadline) return;
    if (line.length > 4096) continue;
    if (line.trimStart().startsWith('{')) {
      try {
        const row = JSON.parse(line);
        yield columns(Object.keys(row))?.(Object.values(row));
      } catch { /* not a complete JSON record */ }
      continue;
    }
    const exportLine = /^\[([^\]]{1,80})\]\s*([^:]{1,80}):\s*(.+)$/.exec(line);
    if (exportLine && DATE.test(calendar(exportLine[1])) && CLOCK.test(exportLine[1])) {
      yield message(exportLine[2], exportLine[3], exportLine[1]);
      continue;
    }
    const angle = /^(\d{4}[-./]\d\d?[-./]\d\d?[ T]\d\d?:\d\d(?::\d\d)?)\s+<([^<>]{1,80})>\s*(.+)$/.exec(line);
    if (angle) {
      yield message(angle[2], angle[3], angle[1]);
      continue;
    }
    const divider = chatDay(line);
    const stamp = calendar(line.slice(0, 160));
    if (divider || (DATE.test(stamp) && !CLOCK.test(stamp))) {
      day = divider ?? date(stamp);
      continue;
    }
    const brackets = /^\[([^\]]{1,80})\]\s*\[([^\]]{1,50})\]\s*(.+)$/.exec(line);
    if (brackets && CLOCK.test(calendar(brackets[2]))) {
      yield message(brackets[1], brackets[3], `${day} ${brackets[2]}`);
      continue;
    }
    const parts = /^\s*\[?((?:\d{4}[-./]\d\d?[-./]\d\d?[ T])?(?:오전|오후)?\s*\d\d?:\d\d(?::\d\d)?(?:\.\d+)?Z?)\]?\s*[-|,\t ]+\[?([^:\]|\t]{1,80}?)\]?(?:\s*[:：|\t]\s*|\]\s+)(.+)$/.exec(line);
    if (parts) yield message(parts[2], parts[3], DATE.test(parts[1]) ? parts[1] : `${day} ${parts[1]}`);
  }
}

const QUOTE = /(?:[“"「『‘]|(?<![a-zA-Z])')((?:[^”"」』’'\n]|(?<=[a-zA-Z])['’](?=[a-zA-Z])){1,1000})[”"」』’']/g;
function* quotations(line) {
  for (const q of line.matchAll(QUOTE)) {
    // A quoted speaker label belongs to the prefix of the next body.
    if (/^\s*의\s*(?:메시지|발화|말)\s*[:：]\s*[“"「『‘']/.test(line.slice(q.index + q[0].length))) continue;
    yield q;
  }
}
const POSSESSIVE = /(?:^|[,:;]\s*)([A-Z][\p{L}.'’-]*(?:\s+[A-Z][\p{L}.'’-]*){0,3})['’]s\s+(?:message|text)\b/u;
function attribution(prefix, suffix, names) {
  const owner = POSSESSIVE.exec(prefix);
  if (owner) return speakerKey(owner[1]);
  // A location can precede the real subject, or label a search term by
  // itself. Do not interpret its topic particle as a speaker attribution.
  const label = prefix.replace(DATE, ' ').replace(CLOCK, ' ').replace(/[\[\]`*]/g, '')
    .replace(/(?:^|\s)\S+\.(?:txt|csv|tsv|log|jsonl?|md|xml|html)(?:에서|에)?(?:는|은|의|도|만)?(?=\s|[:：,]|$)/gi, ' ').trim();
  const words = `${label} ${suffix}`.replace(/\.(?=\s|$)/g, ' ').match(/[\p{L}\d_.-]+/gu) ?? [];
  for (let i = 0; i < words.length; i++) {
    for (let n = Math.min(3, words.length - i); n > 0; n--) {
      const w = words.slice(i, i + n).join('');
      for (const key of [speakerKey(w), speakerKey(w.replace(/(?:이|가|은|는|의|에게|께서|입니다|이다|였다|이었다)\.?$/, ''))]) {
        if (names.has(key)) return key;
      }
    }
  }
  const short = /(?:^|\s)([가-힣])\s*(?:씨|님)/.exec(label)?.[1];
  if (short) {
    const candidates = [...names].filter(name => name.startsWith(short));
    if (candidates.length === 1) return candidates[0];
  }
  const explicit = /(?:^|\s)([\p{L}\d_.-]{1,60})(?:\s*[:：]|\s+said|[이가은는](?:\s+.*)?)$/iu.exec(label);
  return explicit && speakerKey(explicit[1]);
}

function describes(row, who, day, time, body) {
  return (!who || row.speaker === who) && (!day || !row.day || row.day.endsWith(day)) &&
    (!time || !row.time || row.time === time || row.time.startsWith(time + ':')) && row.body.includes(body);
}

// Consume one result per listed quotation. A repeated utterance at a
// different time is a separate record, even for the same speaker.
export function missingQuotedMessage(items, rows, deadline) {
  const names = new Set(rows.map(row => row.speaker));
  const claims = [];
  for (const item of items) {
    if (Date.now() > deadline) return;
    const q = quotations(item).next().value;
    if (!q) return;
    const prefix = calendar(item.slice(0, q.index));
    const who = attribution(prefix, '', names);
    claims.push({ who, day: date(prefix), time: clock(prefix), body: clean(q[1]) });
  }
  // Bind the most specific entries first so a later excerpt can still
  // match the remaining copy when only its text was quoted.
  const score = c => (Number(!!c.time) + Number(!!c.who) + Number(!!c.day)) * 1024 + c.body.length;
  for (const c of claims.sort((a, b) => score(b) - score(a))) {
    if (Date.now() > deadline) return;
    const index = rows.findIndex(row => describes(row, c.who, c.day, c.time, c.body));
    if (index >= 0) rows.splice(index, 1);
  }
  return rows.length > 0;
}

// A chat citation refers to the physical line in the export, not its
// message id. Never reopen the path or infer offsets from grep row order.
function citedRecord(sources, commands, path, number, deadline, matches) {
  const named = name => name === path || name.endsWith('/' + path);
  function check(text, numbered) {
    const rows = text.split(/\r?\n/);
    const first = rows[0].replace(/^\d+: /, '');
    const header = !numbered && columns(first.split(/[,|\t]/).map(clean)) ? first + '\n' : '';
    for (let i = 0; i < rows.length; i++) {
      if (Date.now() > deadline) return false;
      const prefix = (numbered ? /^(\d+):\s?/ : /^(\d+): /).exec(rows[i]);
      if (numbered && !prefix) continue;
      if ((prefix ? Number(prefix[1]) : i + 1) !== number) continue;
      const raw = rows[i].slice(prefix?.[0].length ?? 0);
      for (const row of messageRecords(header + raw, deadline)) if (row && matches(row)) return true;
      return false;
    }
    return false;
  }
  const files = sources.filter(s => named(s.name));
  if (files.length === 1 && check(files[0].text, false)) return true;
  return commands.some(c => {
    const argv = c.parsed?.[0]?.argv;
    return c.exit === 0 && c.parsed?.length === 1 && /^(?:grep|rg)$/.test(argv[0]) &&
      argv.includes('-n') && named(argv.at(-1)) && check(c.stdout, true);
  });
}

const cardinal = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
function senderCounts(lines, data, messages, result, deadline) {
  if (!data.term || !BODY.test(data.filter) || !messages.every(m => m.body.includes(data.term))) return;
  for (const [i, line] of lines.entries()) {
    if (Date.now() > deadline || result.length >= 100) return;
    if (!line.includes(data.term)) continue;
    const count = /\b(\w+)\s+(?:messages?\s+)?(?:came from|(?:were|was) (?:sent|written) by)\s+([\p{L} .'-]{1,80})[.!]?$/iu.exec(line);
    if (!count) continue;
    const n = /^\d+$/.test(count[1]) ? Number(count[1]) : cardinal.indexOf(count[1].toLowerCase());
    const who = speakerKey(count[2].replace(/\.$/, ''));
    if (n < 0) continue;
    let actual = 0;
    for (const m of messages) if (m.speaker === who) actual++;
    if (n !== actual) result.push({ line: i + 1, rule: 'lookup-count' });
  }
}

export function messageFindings({ sources, commands, lines, deadline, numericLines, topics }) {
  const result = [], messages = [], names = new Set();
  for (const command of commands) {
    const data = projectedTable(command, deadline);
    if (!data) continue;
    const parse = columns(data.names);
    if (!parse) continue;
    const group = data.rows.map(row => parse(data.names.map(k => row[k])));
    if (group.some(m => !m) || messages.length + group.length > 8192) continue;
    for (const m of group) {
      messages.push(m);
      names.add(m.speaker);
    }
    senderCounts(lines, data, group, result, deadline);
  }
  if (!lines.some(s => /[“"「『‘']/.test(s))) return result;
  const texts = [...sources.map(s => s.text), ...commands.filter(c => c.exit === 0).map(c => c.stdout)];
  for (const text of texts) for (const m of messageRecords(text, deadline)) {
    if (!m) continue;
    messages.push(m);
    names.add(m.speaker);
    if (messages.length > 8192) return result;
  }
  let checked = 0;
  for (const [i, line] of lines.entries()) {
    let start = 0;
    for (const q of quotations(line)) {
      if (topics?.get(i) === q[1]) continue;
      if (Date.now() > deadline || result.length >= 100) return result;
      // In a timed list, a speaker may start with a month, an initial or
      // even AM/PM. Separate that field before calendar/sentence parsing.
      const rawPrefix = line.slice(start, q.index);
      const listed = !start && /^\s*[-*+]\s+(\d\d?:\d\d(?::\d\d)?)\s+([^:]{1,80}):\s*$/.exec(rawPrefix);
      const speaker = listed && speakerKey(listed[2]);
      const timed = speaker && names.has(speaker);
      const prefix = timed ? listed[1] : calendar(rawPrefix.split(/[;。]|[.!?]\s/).at(-1));
      const suffix = calendar(line.slice(q.index + q[0].length))
        .replace(/^\s*,\s*(?=(?:(?:is|was)\s+)?(?:attributed to|by|from)\b)/i, '')
        .split(/[,;。“"「『]|[.!?]\s/, 1)[0];
      if (++checked > 100) return result;
      start = q.index + q[0].length;
      const who = timed ? speaker : attribution(prefix, suffix, names);
      const after = /^\s*(?:(?:이?라)?고\s*(?:쓴|보낸|말한|작성한)\s*(?:시각|시간|날짜|때)|(?:at|on)\b|[(（–—-]\s*(?=(?:\d{4}-)?\d\d-\d\d|\d\d?:\d\d))/i.test(suffix);
      const signature = who && /^\s*[–—-]/.test(suffix) && calendar(line.slice(start, start + 120)).split(/[;。“"「『]/, 1)[0];
      const day = date(prefix) ?? (after ? date(suffix) : undefined);
      const time = clock(prefix) ?? (after ? clock(suffix) : signature ? clock(signature) : undefined);
      const body = clean(q[1]);
      // A verbatim amount is not a result count. Blank the quoted body,
      // including scales like 만 원, in the numeric view only.
      if (numericLines && /\d/.test(body) && body.length >= 6 && /[가-힣a-z]/i.test(body)
          && !/\[source:|`/.test(line) && texts.some(s => s.includes(q[1]))) {
        const current = numericLines[i];
        numericLines[i] = current.slice(0, q.index + 1) + ' '.repeat(q[1].length) + current.slice(start - 1);
      }
      if (!messages.length || (!who && !day && !time)) continue;
      if (who && !names.has(who) && /인용|출력|검색|키워드|결과|문서|원문|메시지|관련|내용|요약/.test(who)) continue;
      const matches = m => describes(m, who, day, time, body);
      const cite = /^\s*\(([^()\s:]{1,256}\.(?:csv|tsv|log|txt|jsonl)):(\d{1,8})\)[.。]?\s*$/i.exec(line.slice(start));
      if (cite && citedRecord(sources, commands, cite[1], Number(cite[2]), deadline, matches)) {
        if (numericLines) numericLines[i] = numericLines[i].slice(0, start);
      } else if (cite || !messages.some(m => (!timed || m.time) && matches(m))) {
        result.push({ line: i + 1, rule: 'message-record' });
        break;
      } else if (timed && numericLines) {
        numericLines[i] = ' '.repeat(q.index) + numericLines[i].slice(q.index);
      }
    }
  }
  return result;
}
