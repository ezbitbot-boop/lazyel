// Report lines that name a source file and a line of it (`Pier.txt:2`, `| Pier.txt | 2 | … |`), held
// against that line in the file itself. A script counted the rows, so no output shows them; the file does.
//   source   every number, time, name, quotation and other word of the report line is on the source line,
//            the day taken from the separator above it in a chat export
//   differs  the amounts, or the codes, of a table row are none of those the source line has
// For `evidence lines` and the receipt only: Stop opens no file. Read are plain files of the workspace that
// were there before the conversation and that it did not write. Each is gone through once.

import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { allowedEvidenceName, readEvidenceFile } from '../guards/csv-parity.mjs';
import { delimited, parseExact } from './records.mjs';
import { TIMES, cells, cellNumber, dayOf, rowOf, tablesOf, valuesOf, withoutMarkers } from './judge.mjs';

const FILE_MAX = 32 * 1024 * 1024, ENTRIES_MAX = 4000;
const EXT = '(?:txt|csv|tsv|jsonl|log|md|eml)';
// From the extension on: how far a name with spaces goes back, the files of the workspace tell.
const PLACE = new RegExp(`\\.${EXT}(\`?:L?(\\d+)(?![\\d,:~–-]|\\.\\d)\`?)`, 'gu');
const FILE = new RegExp(`^[^|]{1,250}\\.${EXT}$`, 'u');
const LINE_HEAD = /^(?:물리적?\s*)?(?:줄|행|라인|line)\s*(?:번호|no\.?|number|#)?$/iu;
const ORDINAL_HEAD = /^(?:#|번호|순번|연번|no\.?)$/iu;
const CODE = /(?<![\w-])([A-Z]{1,6}-)(\d{2,})(?![\w-])/g;
const AMOUNT = /(?<![\d,.])(?:(?:\d[\d,.]*\s*(?:[십백천]?[억만]|천)\s*)+(?:\d[\d,]*)?\s*원?|\d{1,3}(?:,\d{3})+(?![\d,])|\d{4,}(?=\s?원))/gu;
// The columns whose figure is the one the source line has, by their own heading; a ledger's figure, a
// difference or another unit beside it is not.
const OWN_AMOUNT = /금액|신고액|청구액|주장액|회신액|송금액|이체액|\bamount\b/iu;
const OTHERS = /원장|장부|전표|DB|차액|차이|대비|순|합계|누계|잔액|인정|지급|입금|출금|환산|환율|연도|[십백천만억]\s?원|정정|수정|관련|비교|ledger|diff|total|balance/iu;
// Not `안내`, `안전`, `제안된`, `불가피`. A name may begin with `안하`: only its verb endings count.
const DENIED = new RegExp(['않|없|못|아[니닌님닙닐냐녔녜뇨]|(?<!\\p{L})안(?=\\s)|(?<![제고입보도])안(?=[됨됐된됩돼될되])',
  '(?<!\\p{L})안(?:[했함]|한(?!\\p{L})|한다|하(?:는|고|였|겠|셨|기|지|면)|해(?!\\p{L})|해[요서]|합니|왔|갔|받|봤|줬|냈|맞)',
  '불가(?!피)|불(?:인정|승인|이행|일치|허|합격|참)|미(?:신고|입금|지급|납|수[금령]|확[정인]|처리|완료|회신|이행|발송|도착|정산|반환|승인|결제|접수|제출|등록)',
  '거절|거부|반려|기각|무효|부결|취소|철회|실패|보류|중단',
  "\\b(?:not?|never|cannot|without|fail(?:ed|s|ure)?|reject(?:ed|s)?|refused?|declined?|denied|cancell?ed)\\b|n['’]t\\b"].join('|'), 'iu');
// Words that only say where or how a value is written. Any other word a report line has and its source
// line does not is another name, a denial or a reading of it: for a person.
const PLAIN = new Set(('원문 원본 파일 줄 행 라인 번째 물리적 근거 출처 참고 시각 시간 시점 일시 날짜 발신자 보낸이 작성자 이름 접수 접수번호 번호 코드 금액 값 내용 메시지 대화 채팅 발화 언급 '
  + '년 월 일 시 분 초 오전 오후 원 천 만 억 천원 만원 억원 건 및 와 과 은 는 이 가 을 를 의 에 에서 로 으로 이다 다 입니다 이고 이며 인 라고 이라고 '
  + '있다 있습니다 있음 적혀 적힌 적은 적혔다 쓰여 쓰인 기재 기재된 기록 기록된 나온다 나옵니다 되어 '
  + 'the a an is was at in on of and file line row source sender time date amount code message says reads t am pm krw').split(' '));
// Not `에게`, `만`, `부터`: those change who, or how much.
const ENDING = /(?:이라고|입니다|에서|으로|이다|이고|이며|라고|은|는|이|가|을|를|의|에|와|과|로|인)$/u;
// Words before a file name that are not a part of it.
const LABELS = new Set('원문 원본 파일 근거 출처 참고 file source see in at from'.split(' '));
const COUNTED = /^(?:건|개|명|회|번|행|줄|통|곳)$/u;
// A currency or a scale a heading gives to the figures under it, other than won.
const UNITS = /천\s?원|만\s?원|억\s?원|[십백천]만|\b(?:USD|EUR|JPY|CNY|GBP)\b|[$€£¥]|달러|유로|엔화|위안|파운드/giu;
// Signs that say something, or tell one name from another (`솔★`, `솔☆`).
const SIGNS = /[\p{So}$€£¥≠≈≥≤±]/gu;
// A name with the signs behind it, each run of letters looked at once; and a tick that opens a line.
const SIGNED = /(?<![\p{L}\p{N}_])([\p{L}\p{N}_]+)\p{So}+/gu;
const TICK = /^\s*(?:[-*+]\s+)?[\u2705\u2714\u2611]/u;
const ZONE = /\b(?:KST|UTC|GMT)\b/giu;
// A day without its year.
const DATES = /(?<!년\s?)(?<!\d)(\d{1,2})월\s?(\d{1,2})일|(?<![\d/.-])(\d{1,2})\/(\d{1,2})(?![\d/])/gu;
// With the word that goes on behind it: `11월 5일까지`.
const DATED = new RegExp(`(?:${DATES.source})(\\p{L}{1,6})?`, 'gu');
const monthDay = (m) => `${(m[1] ?? m[3]).padStart(2, '0')}-${(m[2] ?? m[4]).padStart(2, '0')}`;
const TOKEN = /[\p{L}\p{M}\p{N}_]+/gu;
const tokens = (text) => (text.replace(/\\(?=_)/g, '').match(TOKEN) ?? []).map((w) => { const word = w.replace(/^\d+(?=\D)/, ''), low = stem(word); return PLAIN.has(word) || PLAIN.has(low) || COUNTED.test(low) ? word : w; }).filter((w) => /\D/.test(w));
const stem = (word) => word.replace(ENDING, '');
const bare = (cell) => cell.replace(/\([^)]*\)/g, '').trim();
const big = (n) => Math.abs(n) >= 1000;

// Where line `i` points: `{ rel, sure, n, rest, pure }`, `rest` the line without the pointers and `pure`
// the cells of a table row. Null where it points nowhere, to more than one line, or to a file that is
// not known for certain. Not `sure`: a word stands before the name that may be a part of it.
function pointer(raw, row, head, find, deadline) {
  const plain = withoutMarkers(raw).replace(/\*\*|__/g, '').normalize('NFC');
  let found = null, sure = true, scanned = 0, ticked = -1, bars = 0;
  const lead = row && /^\s*\|/.test(plain) ? 1 : 0;
  const named = new Set();
  for (const m of plain.matchAll(PLACE)) {
    const end = m.index + m[0].length - m[1].length;
    if (Date.now() > deadline) return null;
    for (; scanned < end; scanned += 1) {
      if (plain[scanned] === '`') ticked = ticked < 0 ? scanned : -1;
      else if (plain[scanned] === '|') bars += 1;
    }
    const at = find.before(plain, end, ticked + 1), n = Number(m[2]);
    if (!at || (found && (found.rel !== at.rel || found.n !== n))) return null;
    found = { rel: at.rel, n };
    // What the row is compared with, not where it is from.
    sure &&= at.sure && !(row && OTHERS.test(head[bars - lead] ?? ''));
    const closed = at.start === ticked + 1 && ticked >= 0 && m[1].includes('`');
    named.add(plain.slice(closed ? ticked : at.start, m.index + m[0].length));
  }
  const ordinal = row && ORDINAL_HEAD.test(bare(head[0] ?? '')) && /^\d+$/.test(cells(plain)[0] ?? '');
  // With the heading each cell stands under, for as long as the two have the same cells.
  let own = row ? cells(plain).map((c, k) => ({ c, head: head[k] ?? '' })) : null;
  const at = row ? own.findIndex(({ c }) => FILE.test(c)) : -1, of = row ? head.findIndex((h) => LINE_HEAD.test(bare(h))) : -1;
  const columns = at >= 0 && of >= 0 && at !== of && /^\d+$/.test(own[of]?.c ?? '');
  if (columns) {
    if (own.some(({ c }, k) => k > at && FILE.test(c))) return null;
    const rel = find.named(own[at].c), n = Number(own[of].c);
    if (!rel || (found && (found.rel !== rel || found.n !== n))) return null;
    found = { rel, n };
    own = own.filter((_, k) => k !== at && k !== of);
  }
  if (!found) return null;
  if (ordinal) own = own.slice(1);
  const spelled = [...named].flatMap((name) => [name, name.replaceAll('`', '')]);
  const cut = (s) => spelled.reduce((rest, name) => rest.replaceAll(name, ' '), s);
  // The cells lost their backticks: the row is read as it was written, less its pointers.
  const rest = cut(row ? written(plain, columns ? head : null, ordinal) : plain);
  return { ...found, sure, rest, pure: own?.map((x) => ({ ...x, c: cut(x.c).trim() })) ?? null };
}
function written(plain, pointed, ordinal) {
  const parts = plain.trim().replace(/^\||\|$/g, '').split('|');
  const at = pointed ? parts.findIndex((c) => FILE.test(c.replace(/`/g, '').trim())) : -1, of = pointed ? pointed.findIndex((h) => LINE_HEAD.test(bare(h))) : -1;
  return parts.filter((_, k) => !(pointed && (k === at || k === of)) && !(ordinal && k === 0)).join(' | ');
}

// The one file of the workspace a report means, as a path below it, or null: `named` by a whole name,
// `before` by the text that ends with one at `end`, `from` being where its code span begins (0: none).
function finder(workspace, usable) {
  let files, all = true;
  // Files by the end of their names, and what each name was found to be.
  const ends = new Map(), known = new Map(), tails = new Map();
  const list = () => {
    files = [];
    const stack = [''];
    for (let seen = 0; stack.length;) {
      if (seen >= ENTRIES_MAX) { all = false; return; }
      const dir = stack.pop();
      let entries;
      try { entries = readdirSync(join(workspace, dir), { withFileTypes: true }); } catch { all = false; return; }
      for (const entry of entries) {
        seen += 1;
        const rel = dir ? `${dir}/${entry.name}` : entry.name;
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        if (entry.isDirectory()) stack.push(rel);
        // A link is not read, but it has its name.
        else files.push({ rel, name: rel.normalize('NFC') });
      }
    }
    for (const file of files) {
      const key = file.name.split('/').pop().slice(-8);
      if (ends.has(key)) ends.get(key).push(file.name); else ends.set(key, [file.name]);
    }
  };
  const named = (name) => {
    if (!files) list();
    if (!all) return null;
    const given = name.normalize('NFC').replaceAll('\\', '/').replace(/^\.\//, '');
    if (!known.has(given)) {
      const hits = files.filter((file) => file.name === given || file.name.endsWith(`/${given}`));
      // The name may be the end of a longer one (`카톡 대화.txt`).
      const sole = hits.length === 1 && !files.some((file) => file.name.endsWith(` ${given}`)) && usable(hits[0].rel);
      known.set(given, sole ? hits[0].rel : null);
    }
    return known.get(given);
  };
  const before = (text, end, from) => {
    if (!files) list();
    if (!all) return null;
    // Backticks say where the name begins.
    if (from) {
      const rel = end - from <= 512 ? named(text.slice(from, end)) : null;
      return rel && { rel, start: from, sure: true };
    }
    const tail = text.slice(Math.max(0, end - 512), end).replaceAll('\\', '/');
    if (!tails.has(tail)) tails.set(tail, bareName(tail));
    const at = tails.get(tail);
    return at && { rel: at.rel, start: end - at.length, sure: at.sure };
  };
  const bareName = (tail) => {
    const written = new Set();
    for (let k = 4; k <= 8; k += 1) {
      for (const name of (tail.length >= k && ends.get(tail.slice(-k))) || []) {
        // As many of its folders as are written before it, and nothing that makes it another path.
        let given = '';
        for (let at = name.lastIndexOf('/') + 1; tail.endsWith(name.slice(at)); at = name.lastIndexOf('/', at - 2) + 1) {
          given = name.slice(at);
          if (!at) break;
        }
        if (given && /(?:^|[\s|([{,;:"'“‘「<*]|(?<![\p{L}\p{N}_./-])\.\/)$/u.test(tail.slice(0, -given.length))) written.add(given);
      }
    }
    if (written.size !== 1) return null;
    const [given] = written, rel = named(given), front = tail.slice(0, -given.length).replace(/\.\/$/, '').slice(-40);
    if (!rel) return null;
    // Before it there may be more of the name: `카톡(2) 대화.txt`, `백업:P.txt`.
    const [, word, gap] = /([\p{L}\p{N}_]+)([^\S\n]+|[(\[{,;:"'“‘「<*])$/u.exec(front.toLowerCase()) ?? [];
    if (word && PLAIN.has(word) && !LABELS.has(word) && !gap.trim()) return null;
    return { rel, length: given.length, sure: word ? LABELS.has(word) : !/\S\s+$/u.test(front) || /(?:[|,;:]|^\s*[-*+])\s+$/u.test(front) };
  };
  return { named, before };
}

// The wanted lines of a file, each with the day above it: Map of n to `{ line, day }`.
function readLines(workspace, rel, wanted) {
  const file = readEvidenceFile(workspace, rel.split('/').join(sep), FILE_MAX, { utf16: true });
  const out = new Map();
  if (!file.ok) return out;
  const csv = /\.[ct]sv$/i.test(rel), last = Math.max(...wanted) + 1, text = file.text.replace(/^\uFEFF/, '');
  let day = null, open = false;
  for (let n = 1, from = 0; n <= last && from <= text.length; n += 1) {
    let end = text.indexOf('\n', from);
    if (end < 0) end = text.length;
    const line = text.slice(from, end).replace(/\r$/, '');
    from = end + 1;
    // A quoted cell that goes on in the next line: from here a line and a record are not the same.
    if (csv && (line.split('"').length - 1) % 2) open = true;
    if (open) break;
    day = dayOf(line) ?? day;
    if (wanted.has(n) || wanted.has(n - 1) || wanted.has(n + 1)) out.set(n, { line: line.normalize('NFC'), day });
  }
  return out;
}

// The line's own cells: a CSV record's, a JSON record's values (`keys`: their names), or the line as it is.
function parts(line, csv) {
  if (csv) return { list: delimited(line, csv)[0]?.cells ?? [line], keys: [] };
  if (!line.startsWith('{')) return { list: [line], keys: [] };
  try {
    const record = parseExact(line);
    return { list: Object.values(record).map((v) => (typeof v === 'object' ? JSON.stringify(v) : String(v))), keys: Object.keys(record) };
  } catch { return { list: [line], keys: [] }; }
}
const amountsOf = (list) => new Set(list.flatMap((part) => {
  const whole = /^\s*[-+]?\d+(?:\.\d+)?\s*$/.test(part) ? [Number(part)] : [];
  return [...whole, ...[...part.matchAll(AMOUNT)].flatMap(([m]) => [...rowOf(m, null).nums])];
}).map(Math.abs).filter(big));
const codesOf = (text) => [...text.matchAll(CODE)].map((m) => m[0]);

// The source's clocks as `zone` shows them, in every length a report may write. A source that names no zone is
// taken for a Korean clock, as chat exports are.
function clocks(stamps) {
  const zones = new Map(), instants = [...stamps].filter((s) => /^@\d+$/.test(s)).map((s) => Number(s.slice(1)));
  return (zone) => {
    const korean = /kst/i.test(zone);
    if (!instants.length) return korean ? stamps : new Set();
    if (!zones.has(korean)) {
      zones.set(korean, new Set(instants.flatMap((ms) => {
        const face = new Date(ms + (korean ? 9 * 3600000 : 0)).toISOString().slice(0, 19).replace('T', ' ');
        return [face, face.slice(0, 16), face.slice(0, 10), face.slice(11), face.slice(11, 16)];
      })));
    }
    return zones.get(korean);
  };
}
const keyOf = (stamp) => valuesOf(stamp).stamps[0];
// The days on which a source has each clock: Map of `HH:MM` to a Set of `YYYY-MM-DD`.
function daysOf(stamps) {
  const out = new Map();
  for (const s of stamps) if (/^\d{4}-\d\d-\d\d \d/.test(s)) { const at = s.slice(11); if (!out.has(at)) out.set(at, new Set()); out.get(at).add(s.slice(0, 10)); }
  return out;
}
// The text without the zones that stand beside a clock (`KST 00:06`, `00:06 (KST)`); a clock that is not
// the source's in its zone goes to `off`, the others to `told`.
function labelled(text, shown, off, told) {
  let out = '', from = 0;
  for (const { 0: stamp, index } of text.matchAll(TIMES)) {
    const before = /(KST|UTC|GMT)[\s:`(*]*$/i.exec(text.slice(Math.max(from, index - 12), index));
    const own = /\s*(Z|UTC|KST)$/i.exec(stamp), after = own ? null : /^(?:\.\d+)?[\s`*]*\(?\s*(KST|UTC|GMT|Z)\b\)?/i.exec(text.slice(index + stamp.length, index + stamp.length + 24));
    const twice = own && before && /kst/i.test(own[1]) === /kst/i.test(before[1]);
    const zone = own?.[1] ?? before?.[1] ?? after?.[1], clock = own ? stamp.slice(0, own.index) : stamp;
    out += text.slice(from, before && (!own || twice) ? index - before[0].length : index);
    from = index + stamp.length + (after && !before ? after[0].length : 0);
    if (!zone) out += stamp;
    else { out += ' '; const key = keyOf(clock); if (shown(zone).has(key)) told.push({ key, zone }); else off.push(stamp); }
  }
  return out + text.slice(from);
}

// A shortened quote consumes each piece once, in reading order.
function holdsQuote(line, quote) {
  let end = 0;
  for (const part of quote.split(/…|\.{3}/)) {
    const piece = part.replace(/\s+/g, ' ').trim();
    if (!piece) continue;
    const at = line.indexOf(piece, end);
    if (at < 0) return false;
    end = at + piece.length;
  }
  return end > 0;
}

// Preserve digits that a Number cannot distinguish, including fractional digits.
const digitsOf = token => token.replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1');

// The first entry at or after the prefix is enough in a sorted list.
function hasPrefix(sorted, prefix) {
  let low = 0, high = sorted.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (sorted[mid] < prefix) low = mid + 1;
    else high = mid;
  }
  return sorted[low]?.startsWith(prefix);
}

function compare(p, { line, day }, csv) {
  const { list, keys } = parts(line, csv), said = list.join(' | '), source = rowOf(said, day);
  // The digits of a clock or a day are no amount and no part of a name.
  const literals = new Set();
  const nums = rowOf(said.replace(TIMES, ' ').replace(DATES, ' '), null, literals).nums;
  const days = new Set([...said.matchAll(DATES)].map(monthDay));
  for (const s of day ? [day, ...source.stamps] : source.stamps) if (/^\d{4}-\d\d-\d\d/.test(s)) days.add(s.slice(5, 10));
  const off = [], times = [], dates = [], shown = clocks(source.stamps), zoned = labelled(p.rest, shown, off, times);
  const packed = said.replace(/\s+/g, '');
  const v = valuesOf(zoned.replace(DATED, (m, ...g) => {
    const date = monthDay([m, ...g]);
    if (days.has(date)) dates.push(date); else off.push(m);
    return g[4] && !packed.includes(m.replace(/\s+/g, '')) ? ` ${g[4]}` : ' ';
  }));
  for (const { c, head } of p.pure ?? []) {
    const zones = head.match(ZONE);
    if (zones?.length !== 1) continue;
    for (const [stamp] of c.matchAll(TIMES)) {
      if (/(?:Z|UTC|KST|[+-]\d\d:?\d\d)$/i.test(stamp)) continue;
      const key = keyOf(stamp);
      if (shown(zones[0]).has(key)) times.push({ key, zone: zones[0] }); else off.push(stamp);
    }
  }
  // A day and a clock written apart are one moment: the source has the clock on one of the days written.
  for (const key of v.stamps) if (/^\d\d:/.test(key)) times.push({ key }); else if (/^\d{4}-\d\d-\d\d$/.test(key)) dates.push(key);
  if (dates.length) {
    const wrote = new Set(dates), held = new Map();
    for (const { key, zone } of times) {
      if (!/^\d\d:/.test(key)) continue;
      const from = zone ? shown(zone) : source.stamps;
      if (!held.has(from)) held.set(from, daysOf(from));
      const on = held.get(from).get(key);
      if (on && ![...on].some((date) => wrote.has(date) || wrote.has(date.slice(5)))) off.push(key);
    }
  }
  const flat = said.replace(/\s+/g, ' ');
  let exact, fractions, rounded, longFraction = false;
  const longDecimal = s => s.includes('.') && s.replace(/\D/g, '').length > 15;
  const shortened = new Set();
  const absent = (token, k) => {
    if (!/^[+-]?[\d,]+(?:\.\d+)?$/.test(token)) return !nums.has(v.nums[k]);
    const digits = token.replace(/[,+]/g, '');
    const long = digits.replace(/\D/g, '').length > 15;
    if (long && digits.includes('.')) longFraction = true;
    if (nums.has(v.nums[k])) {
      // A short prefix can round to the same Number as its source.
      if (!long) {
        if (!digits.includes('.')) return false;
        rounded ??= new Set([...literals].filter(longDecimal).map(Number));
        if (!rounded.has(v.nums[k])) return false;
      }
      exact ??= new Set(Array.from(literals, digitsOf));
      if (exact.has(digitsOf(digits))) return false;
    }
    // A decimal may omit final digits, even across a floating-point rounding
    // boundary. Keep every written zero, the sign and the entire integer part.
    const significant = digits.replace(/\D/g, '').replace(/^0+/, '');
    if (digits.includes('.') && significant.length >= 4 && Number(digits) === v.nums[k]) {
      fractions ??= [...literals].filter(longDecimal).sort();
      if (hasPrefix(fractions, digits)) {
        longFraction = true;
        shortened.add(token);
        return false;
      }
    }
    return true;
  };
  const missing = {
    nums: v.texts.filter(absent),
    stamps: [...off, ...v.stampTexts.filter((_, k) => !source.stamps.has(v.stamps[k]))],
    names: v.keys.filter((key) => !key.every((w) => source.words.has(w))).map((key) => key.join(' ')),
    quotes: v.quotes.filter(q => !holdsQuote(flat, q)),
  };
  // Words of a cell by themselves: a sender, a state. `-` says nothing.
  if (p.pure) for (const { c } of p.pure) if (/^[\p{L}_ ]{2,20}$/u.test(c) && !flat.includes(c) && !LABELS.has(c)) missing.names.push(c);
  // The heading of a figure says what it is: thousands, dollars, what was not reported.
  for (const { c, head } of p.pure ?? []) {
    if (cellNumber(c) !== null && ((head.match(UNITS) ?? []).some((unit) => !said.includes(unit)) || (DENIED.test(head) && !DENIED.test(said)))) missing.nums.push(c);
  }
  // A name in brackets or in a cell of its own is whole: `[여울이]` is not `여울`.
  const whole = new Set(tokens([...keys, said].join(' '))), stems = new Set(list.filter((part) => /[^\p{L}\p{M}\p{N}_]/u.test(part)).flatMap((part) => tokens(part.replace(/\[[^[\]]*\]/g, ' ')).map(stem)));
  // What a quotation says is held against the line as a whole, above.
  const cited = new Set(v.quotes), told = v.plain.replace(/`[^`\n]*`|"[^"\n]*"|“[^“”\n]*”/g, (q) => (cited.has(q.slice(1, -1)) ? ' ' : q));
  const tells = (word) => !PLAIN.has(word.toLowerCase()) && !PLAIN.has(stem(word.toLowerCase()));
  for (const word of new Set(tokens(told))) if (tells(word) && !stems.has(word) && !whole.has(word) && !whole.has(stem(word))) missing.names.push(word);
  const signs = new Set(said.match(SIGNS));
  for (const [sign] of told.replace(TICK, ' ').matchAll(SIGNS)) if (!signs.has(sign)) missing.names.push(sign);
  const signed = [...said.matchAll(SIGNED)];
  if (signed.length) {
    const spoken = new Set(told.match(/[\p{L}\p{N}_]+/gu)), full = new Set(told.match(SIGNED));
    for (const [name, word] of signed) if (spoken.has(word) && !full.has(name)) missing.names.push(name);
  }
  // A line that states something and leaves out the source's `않` says the opposite. A place, a time, a
  // code, a name in backticks and a name whole in the source state nothing; in a table a figure neither.
  const callers = new Set(list.flatMap((part) => (/[^\p{L}\p{M}\p{N}_]/u.test(part) ? [...part.matchAll(/\[([^[\]]*)\]/g)].flatMap((m) => tokens(m[1])) : tokens(part))));
  const opposite = DENIED.test(said) && !DENIED.test(p.rest) && ((!p.pure && v.nums.length > 0)
    || tokens(told.replace(/`[^`\n]*`/g, ' ').replace(CODE, ' ')).some((word) => tells(word) && !callers.has(word) && !callers.has(stem(word))));
  const telling = longFraction || v.nums.some((n) => Math.abs(n) >= 100) || v.stamps.length > 0 || zoned !== p.rest || v.keys.length > 0 || v.quotes.length > 0;
  let differs = [];
  if (p.pure) {
    // A small figure of its own cell is not the minute of a clock or the tail of a code.
    const own = new Set(valuesOf(said).nums);
    for (const { c } of p.pure) { const n = cellNumber(c); if (n !== null && !big(n) && !own.has(n) && !shortened.has(c)) missing.nums.push(c); }
    const has = amountsOf(list), figures = p.pure.filter(({ c }) => cellNumber(c) !== null && big(cellNumber(c)));
    const wrote = figures.filter(({ head }) => OWN_AMOUNT.test(head) && !OTHERS.test(head) && !DENIED.test(head) && !head.match(UNITS));
    // The source's own figure stands nowhere in the row, whatever the heading.
    if (has.size && wrote.length && !figures.some(({ c }) => shortened.has(c) || has.has(Math.abs(cellNumber(c))))) differs.push(...wrote.map(({ c }) => c));
    const codes = codesOf(said), named = p.pure.filter(({ c, head }) => /^[A-Z]{1,6}-\d{2,}$/.test(c) && !OTHERS.test(head)).map(({ c }) => c);
    for (const code of named) {
      const kin = codes.filter((c) => c.split('-')[0] === code.split('-')[0]);
      if (kin.length && !kin.includes(code) && !named.some((c) => kin.includes(c))) differs.push(code);
    }
  }
  return { missing, telling: telling && !opposite, differs };
}

// Adds to `entries` (claimLines' lines) what their own source line says of them. `since`: when the
// conversation began. `allowed` takes a full path.
export function sourceEntries({ text, entries, store, workspace, since = Infinity, allowed = () => true, statOf, deadline = Infinity }) {
  const open = entries.filter((entry) => entry.reason && !entry.check && !entry.hint && (entry.verdict === 'advisory' || entry.verdict === 'unmarked'));
  if (!open.length || !workspace) return;
  const lines = text.split('\n'), rows = new Map();
  for (const t of tablesOf(lines)) for (const r of t.rows) rows.set(r.i, cells(lines[t.start]));
  const written = new Set((store?.writes ?? []).map((w) => w.leaf?.normalize('NFC')));
  const find = finder(workspace, (rel) => {
    const path = join(workspace, rel), stat = allowedEvidenceName(relative(workspace, path)) && allowed(path) && !written.has(rel.split('/').pop().normalize('NFC')) ? statOf(path) : null;
    return Boolean(stat?.isFile()) && !(stat.birthtimeMs > since);
  });
  const wanted = new Map(), points = [];
  for (const entry of open) {
    const raw = lines[entry.line - 1] ?? '', head = rows.get(entry.line - 1);
    const p = pointer(raw, Boolean(head), head, find, deadline), rel = p?.rel;
    if (Date.now() > deadline) return;
    if (!p || p.n < 1) continue;
    points.push({ entry, p, rel });
    if (!wanted.has(rel)) wanted.set(rel, new Set());
    wanted.get(rel).add(p.n);
  }
  for (const [rel, numbers] of wanted) {
    if (Date.now() > deadline) return;
    const held = readLines(workspace, rel, numbers);
    for (const { entry, p } of points.filter((x) => x.rel === rel)) {
      if (Date.now() > deadline) return;
      const at = held.get(p.n);
      if (!at) continue;
      const csv = /\.csv$/i.test(rel) ? ',' : /\.tsv$/i.test(rel) ? '\t' : null;
      const { missing, telling, differs } = compare(p, at, csv), name = rel.split('/').pop();
      if (differs.length) {
        if (!p.sure) continue;
        // A record of a CSV may be counted without its heading line.
        if (csv && [p.n - 1, p.n + 1].some((n) => held.get(n)?.line.trim() && !compare(p, held.get(n), csv).differs.length)) continue;
        Object.assign(entry, { unseenKind: 'differs', unseen: differs, reason: `원본 ${p.n}번째 줄과 다름(${name})` });
      } else if (telling && (p.pure || !DENIED.test(p.rest.replace(/`[^`]*`|"[^"]*"|“[^“”]*”/g, ' '))) && !missing.nums.length && !missing.names.length && !missing.quotes.length) {
        if (!missing.stamps.length) { entry.check = 'source'; delete entry.unseen; delete entry.unseenKind; }
        else { delete entry.unseenKind; Object.assign(entry, { unseen: missing.stamps, sourced: true, reason: `원본 ${p.n}번째 줄(${name})과 대조함, 날짜·시각은 못 맞춤` }); }
      }
    }
  }
}
