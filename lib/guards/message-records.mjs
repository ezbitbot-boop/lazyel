import { csvRecords } from './csv-parity.mjs';

const SPEAKER = /^(?:sender|sender_name|author|from|speaker|user(?:name)?|name|닉네임|이름|화자|발화자|보낸\s*사람|작성자|발신자)$/i;
const BODY = /^(?:body|text|message(?:_text)?|content|msg|내용|메시지|발화|본문|대화)$/i;
const WHEN = /^(?:date|time|timestamp|datetime|sent_?at|created_?at|ts|일시|시각|시간|날짜)$/i;
const DATE = /(?<!\d)(\d{4})[-./년]\s*(\d\d?)[-./월]\s*(\d\d?)(?!\d)/;
const CLOCK = /(?<!\d)(\d\d?):(\d\d)(?::(\d\d))?(?!\d)/;
const clean = s => s.trim().replace(/\s+/g, ' ');
const date = s => { const d = DATE.exec(s); return d && `${d[1]}-${+d[2]}-${+d[3]}`; };
const clock = s => { const t = CLOCK.exec(s); return t && `${+t[1]}:${t[2]}${t[3] ? ':' + t[3] : ''}`; };

function message(speaker, body, when) {
  if (typeof speaker !== 'string' || typeof body !== 'string' || speaker.length > 80 || !speaker.trim() || !body.trim()) return;
  return { speaker: clean(speaker), body: clean(body), day: date(when), time: clock(when) };
}

function columns(keys) {
  const name = keys.findIndex(k => SPEAKER.test(k)), text = keys.findIndex(k => BODY.test(k));
  if (name < 0 || text < 0) return;
  const stamps = keys.flatMap((k, i) => WHEN.test(k) ? [i] : []);
  return cells => message(cells[name], cells[text], stamps.map(i => cells[i]).join(' '));
}

// A record must carry both fields. Never infer a speaker by proximity to a
// different row. Handles delimited exports, JSONL and timestamped plain text.
function* records(input, deadline) {
  const text = input.replace(/^\s*\d+: (?=\S)/gm, '').trim();
  const first = text.split('\n', 1)[0];
  if (!first || first.length > 4096) return;
  if (!first.startsWith('{')) {
    for (const separator of ['\t', '|', ',']) {
      if (!first.includes(separator)) continue;
      try {
        const rows = separator === ',' ? csvRecords(text) : text.split(/\r?\n/).map(line => line.split(separator)).values();
        const header = rows.next().value.map(clean), parse = columns(header);
        if (!parse) continue;
        for (const row of rows) {
          if (Date.now() > deadline) return;
          if (row.length === header.length) yield parse(row);
        }
        return;
      } catch { return; } // an incomplete quoted field is not evidence
    }
  }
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
    const parts = /^\s*\[?((?:\d{4}[-./]\d\d?[-./]\d\d?[ T])?\d\d?:\d\d(?::\d\d)?(?:\.\d+)?Z?)\]?\s*[-|,\t ]+\[?([^:\]|\t]{1,80}?)\]?(?:\s*[:：|\t]\s*|\]\s+)(.+)$/.exec(line);
    if (parts) yield message(parts[2], parts[3], parts[1]);
  }
}

const QUOTE = /[“"「『‘']([^”"」』’'\n]{1,1000})[”"」』’']/g;
function attribution(prefix, suffix, names) {
  const label = prefix.replace(DATE, ' ').replace(CLOCK, ' ').replace(/[\[\]`*]/g, '').trim();
  const words = `${label} ${suffix}`.match(/[\p{L}\d_.-]+/gu) ?? [];
  for (const w of words) {
    if (names.has(w)) return w;
    const stem = w.replace(/(?:이|가|은|는|의|에게|님이|님은)$/, '');
    if (names.has(stem)) return stem;
  }
  return /(?:^|\s)([\p{L}\d_.-]{1,60})(?:\s*[:：]|\s+said|[이가은는](?:\s+.*)?)$/iu.exec(label)?.[1];
}

export function messageFindings({ sources, commands, lines, deadline }) {
  const result = [], messages = [], names = new Set();
  if (!lines.some(s => /[“"「『‘']/.test(s))) return result;
  const texts = [...sources.map(s => s.text), ...commands.filter(c => c.exit === 0).map(c => c.stdout)];
  for (const text of texts) for (const m of records(text, deadline)) {
    if (!m) continue;
    messages.push(m);
    names.add(m.speaker);
    if (messages.length > 8192) return result;
  }
  if (!messages.length) return result;
  for (const [i, line] of lines.entries()) {
    let start = 0;
    for (const q of line.matchAll(QUOTE)) {
      if (Date.now() > deadline || result.length >= 100) return result;
      const prefix = line.slice(start, q.index), suffix = line.slice(q.index + q[0].length).split(/[,;。]|[.!?]\s/, 1)[0];
      start = q.index + q[0].length;
      const who = attribution(prefix, suffix, names), day = date(prefix), time = clock(prefix);
      if (!who && !day && !time) continue;
      if (who && !names.has(who) && /인용|출력|검색|키워드|결과|문서|원문|메시지|관련|내용|요약/.test(who)) continue;
      const body = clean(q[1]);
      if (!messages.some(m => (!who || m.speaker === who) && (!day || !m.day || m.day === day) &&
          (!time || !m.time || m.time === time || m.time.startsWith(time + ':')) && m.body.includes(body))) {
        result.push({ line: i + 1, rule: 'message-record' });
        break;
      }
    }
  }
  return result;
}
