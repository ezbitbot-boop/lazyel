// The words of a report line around its markers (docs/evidence-markers.md §4.5). Nothing is
// interpreted: the figures, times, quotations and names the line writes are held to what its
// markers verified, to the rows they chose, and to what the conversation was shown.

import { one, condition, columnKey, leastOf } from './markers.mjs';
import { categorical, isName, misspelled, namesake, PROSE_COLUMN, placesOf, strangeCode, wordIn } from './names.mjs';
import { doubtful } from './doubts.mjs';
import { BIGGEST, NOT_SAME, SAME_WORD, SMALLEST, SUPERLATIVE, contraryWord, otherDigits, saidOrder } from './line-figures.mjs';
import { NOTHING, figuresOf } from './figures.mjs';
import { digestsDiffer, hexParts, partOf, reversed, swapped, wrongSide } from './swaps.mjs';
import { ZONED_TEXT, isDigest } from './shown.mjs';
import { between, inMs, isTime, spansOut, timesOf } from './times.mjs';
import { canon, includes, lineValues, number, same, sameDigits, text, unitKey, zonedInstant, zoneOf } from './values.mjs';

const DIFFERS = { rule: 'fact-text-differs', block: true };
// Something on the line this reading has no account of; the first may have one.
const UNKNOWN = { ...DIFFERS, unknown: true };
const UNIT_DIFFERS = { rule: 'fact-unit', block: true };
// The line does not say what its marker verified, in digits or in words; or a small number beside
// it is only known to stand somewhere in the outputs.
// The words a marker verified are not on the line in any of its own words.
const UNWRITTEN = { rule: 'fact-untold', block: false, unwritten: true };
const UNTOLD = { rule: 'fact-untold', block: false };
// It may be said of someone else, the other way round or in another unit.
const DOUBTFUL = { ...UNTOLD, doubtful: true };

const CHOOSES = new Set(['get', 'first', 'last', 'rank', 'min', 'max']), AMOUNTS = new Set([...CHOOSES, 'sum', 'avg']);
// A name of two words or more, letters only (`Alpha Ray`, `José Park`): what a row may name.
const PERSON_NAME = /^\p{L}[\p{L}.'’-]*(?:\s+\p{L}[\p{L}.'’-]*)+$/u;
const PRESENT = /있(?:다|었|습니다|음|으며|고)|확인(?:된다|되었|됐|됩니다)|나온다|나왔|발견(?:됐|되었|된다)|\b(?:appears?|found|mentions?|exists?)\b/iu;

// The unit a column's own name ends in (`minutes`, `size_bytes`); one letter alone names none.
const unitInName = (field) => { const word = String(field ?? '').split(/[^\p{L}]+/u).filter(Boolean).at(-1) ?? ''; return word.length > 1 && unitKey(word) ? word : undefined; };
const WITH_UNIT = /^([-+]?[\d,]+(?:\.\d+)?)\s*([\p{L}%℃]+)$/u;

// What the markers of a line give it to say.
function context(line, results, markers) {
  const facts = results.map((r, k) => {
    const marker = markers[k], op = one(marker, 'op') ?? 'get';
    // `482113 bytes`: the figure and its unit in one value.
    const [, bare, inline] = number(r.value) === null && WITH_UNIT.exec(text(r.value)) || [];
    const v = r.value === undefined || op === 'absence' ? null : number(r.value) !== null ? r.value : unitKey(inline ?? '') ? bare.replace(/,/g, '') : null;
    const field = one(marker, 'field');
    // `guessed`: only the column's name says the unit, which is enough to convert by and not to object by.
    return { r, marker, op, field, chooses: CHOOSES.has(op), v, guessed: !r.unit && !r.said && v === r.value && AMOUNTS.has(op), unit: r.unit ?? r.said ?? (op === 'ratio' || op === 'diff' ? one(marker, 'unit') : v !== r.value ? inline : AMOUNTS.has(op) ? (leastOf(field, r.tables) ? undefined : unitInName(field)) : undefined) };
  });
  const named = [], where = [];
  for (const { r, marker, op } of facts) {
    // The figures a sum, a difference or a ratio was worked out from may stand beside it.
    named.push(r.value, ...(r.values ?? []), ...(r.names ?? []), ...[...(r.of ?? []), ...(r.addends ?? [])].map((f) => f?.value), one(marker, 'has'), one(marker, 'n'));
    for (const v of marker.fields.get('key') ?? []) named.push(v.slice(v.indexOf(':') + 1));
    where.push(...(marker.fields.get('where') ?? []).map(condition));
    // What the evidence itself was searched or filtered for may be named beside it.
    for (const t of r.tables ?? []) for (const narrow of t.narrow ?? []) {
      if (narrow.kind === 'grep') named.push(narrow.pattern ?? narrow.text);
      where.push(...(narrow.conditions ?? []).map(condition));
    }
    if (op === 'absence') named.push('0');
  }
  const conditions = where.filter(Boolean);
  const values = [...named, ...conditions.map((c) => c.value)].filter((v) => v !== undefined && v !== null);
  const rows = facts.filter((f) => f.chooses).flatMap((f) => f.r.rows ?? []);
  const counted = facts.filter((f) => !f.chooses && f.r.rows).map((f) => f.r.rows);
  const tables = [...new Set(results.flatMap((r) => r.tables ?? []))];
  return { line, facts, header: facts.map((f) => f.field ?? '').join(' '), conditions, values, rows, counted, tables,
    cells: rows.flatMap((r) => Object.values(r.fields)),
    countedCells: counted.flatMap((list) => list.slice(0, 2000).flatMap((r) => Object.values(r.fields))),
    everyCell: () => tables.flatMap((t) => t.rows.slice(0, 4000)).flatMap((r) => Object.values(r.fields)) };
}

// A digest written in part (`33b08812…`, `끝 8자리 920529d5`) is the start or the end of one the
// markers stand on. Another row's digest may stand beside the chosen row's own. Returns the line
// without them, or null where one is another digest.
function withoutDigests(shown, ctx) {
  const digests = (list) => list.filter(isDigest);
  const own = digests([...ctx.values, ...ctx.cells, ...ctx.countedCells]);
  if (!own.length) return shown;
  const parts = hexParts(shown), of = (list, m) => list.some((d) => partOf(m, d));
  const written = own.every((d) => parts.some((m) => partOf(m, d)));
  if (parts.some((m) => !of(own, m) && !(written && of(digests(ctx.everyCell()), m)))) return null;
  for (const m of parts) shown = shown.slice(0, m.index) + ' '.repeat(m[0].length) + shown.slice(m.index + m[0].length);
  return shown;
}

// Words in quotation marks are words of the markers' values or rows, in order where the quotation
// Whether the line writes `value` only as part of its opposite, or denies it.
function opposed(line, value) {
  const v = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const all = [...line.matchAll(new RegExp(v, 'giu'))].length;
  if (!all) return false;
  const within = [...line.matchAll(new RegExp(`(?:(?<![가-힣])(?:미|불|비|부|무|반)|(?<![A-Za-z])(?:un|in|im|ir|il|dis|non-?))${v}`, 'giu'))].length;
  if (within === all) return true;
  return new RegExp(`${v}[\`'"”]?\\s?(?:상태|건|처리)?(?:이|가|은|는|로|으로)?\\s?(?:처리되|확인되|되)?\\s?(?:지(?:는|도)?\\s*(?:않|못)|아니(?:다|며|고|었|라)|아닙|아님|아닌)|\\b(?:not|never)\\s+(?:yet\\s+)?(?:been\\s+)?(?:marked\\s+)?${v}`, 'iu').test(line);
}

// leaves some out (`"추가 … 합의했어요"`). Words quoted from elsewhere in what the conversation was
// shown (the rule a request states) may stand beside a verified value, but not in place of what the
// chosen row itself says, nor as the words of someone the line does not name.
function quotesDiffer(quotes, ctx, shownTo) {
  const flat = (v) => text(v).replace(/[\s"“”'‘’`]/g, '').replace(/[.。]$/u, '');
  const within = (whole, q) => {
    let at = 0;
    const w = flat(whole);
    for (const piece of q.split(/\s*(?:\.{3,}|…+|\[…\]|\(중략\)|\[중략\])\s*/u).map(flat).filter(Boolean)) {
      const i = w.indexOf(piece, at);
      if (i < 0) return false;
      at = i + piece.length;
    }
    return true;
  };
  // The columns and the files the markers stand on may be named in quotes.
  const own = [...ctx.values, ...ctx.cells, ...ctx.countedCells, ...ctx.facts.flatMap((f) => [f.field, one(f.marker, 'by'), one(f.marker, 'on'), ...[...(f.marker.fields.get('key') ?? []), ...(f.marker.fields.get('where') ?? [])].map((c) => c.split(/[:=<>!~]/)[0]), ...(f.r.files ?? [])]).filter(Boolean)];
  const ok = (q) => own.some((v) => within(v, q)) || own.some((v) => same(v, q));
  const others = quotes.filter((q) => !ok(q));
  if (!others.length) return false;
  // Words of a document told as an utterance.
  if (/발화/u.test(ctx.line) && !ctx.tables.some((t) => t.header?.includes('sender'))) return true;
  // Shown elsewhere: whether they are said of the right thing is open.
  ctx.unread = true;
  // Rows that hold what someone wrote, looked up for it: not the properties of a file.
  const speaks = ctx.rows.some((r) => ('sender' in r.fields || ctx.facts.some((f) => f.r.rows?.includes(r) && /^(?:text|message|body|content|line|본문|내용)$/i.test(f.field ?? ''))) && Object.entries(r.fields).some(([column, cell]) => /^(?:text|message|body|content|line|본문|내용)$/i.test(column) && text(cell).length >= 8));
  if (speaks && !quotes.some(ok)) return true;
  // Another column of the evidence by name: the figure is said of that one.
  if (others.some((q) => ctx.tables.some((t) => t.header?.includes(text(q))))) return true;
  return others.some((q) => {
    if (shownTo.pictures && text(q).length >= 4 && !shownTo.seenQuote(q)) { ctx.unread = true; return false; }
    if (text(q).length < 4 && !shownTo.seenQuote(q) || !q.split(/…|\.{3,}/u).every((piece) => !piece.trim() || shownTo.seenQuote(piece))) return true;
    const speaker = ctx.tables.flatMap((t) => t.rows).find((r) => r.fields.sender && within(r.fields.text ?? r.fields.message ?? '', q))?.fields.sender;
    return Boolean(speaker) && !ctx.line.includes(speaker);
  });
}

// What follows a name that is only there to say it is not the one.
const NAMED_AS_NOT = /^[^\d]{0,24}(?:없|제외|빼|뺀|않|아니|아님|아닙|아닌|외(?:의|에|\s))|^\s+(?:is|was|are|were)\s+not\b/u;

// Another property of the same file told with its own value (`Create Date에는 14:20:13으로 적혀 있다` beside the time the
// marker stands on) is a second statement and a right one, and one that is denied (`Create Date 아님`) says nothing of the
// time: the line without them, its length kept. With any other value the name stays.
function withoutOtherTags(shown, ctx) {
  const tables = ctx.tables.filter((t) => t.kind === 'keyed'), chosen = new Set(ctx.rows);
  for (const r of tables.flatMap((t) => t.rows)) {
    const name = text(r.fields.name ?? ''), stamp = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)/.exec(canon(r.fields.value ?? ''));
    if (!stamp || name.length < 4 || chosen.has(r)) continue;
    for (const at of placesOf(shown, name)) {
      const rest = shown.slice(at + name.length);
      if (NAMED_AS_NOT.test(rest.split(/[.;]\s|\)/u)[0])) { shown = shown.slice(0, at) + ' '.repeat(name.length) + rest; ctx.unread = true; continue; }
      const said = /^[`'"]?(?:에는|에|은|는|이|가)?\s*(?:is|was|says|:)?\s*((?:\d{4}[-:]\d\d[-:]\d\d )?\d\d:\d\d:\d\d)(?![\d:])/u.exec(rest);
      const value = said && canon(said[1]);
      if (value !== stamp[2] && value !== `${stamp[1]} ${stamp[2]}`) continue;
      shown = shown.slice(0, at) + ' '.repeat(name.length + said[0].length) + rest.slice(said[0].length);
      ctx.unread = true;
    }
  }
  return shown;
}

// --- directions and names --------------------------------------------------------------------

const plainWord = (v) => text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const LEFT_OUT = '\\s*(?:을|를|은|는|이|가)?\\s*(?:제외|빼|뺀|말고|이외|외의?\\s|아닌)';
const NEGATED = /않|아닌|아니|제외|빼|뺀|말고|외(?:의|에|\s|$)|미(?=[가-힣]{2})|나머지|\b(?:not|non|un\w+|except|other|excluding|without)\b/iu;
const DENIED = /(?:적(?:이|은)?\s*없|것(?:이|은)?\s*아니(?!라)|바(?:가)?\s*없)|\bnever\b/iu;
// 1390000 as a line may write it.
const grouped = (v) => { const [whole, part] = String(Math.abs(number(v))).split('.'); return `(?<![\\d,.])${whole.replace(/\B(?=(\d{3})+$)/g, ',?')}${part ? `\\.${part}` : ''}(?![\\d])`; };
// Whether the figure a line calls the largest (or smallest) is another than the marker's: the one after
// the word (`최고 81`, `가장 큰 곳은 한빛상사로 12만 원`), or else the one it follows (`81로 가장 높다`) where the
// marker's own does not come later in the sentence.
function calledTop(line, word, { v, marker }) {
  const keys = (marker.fields.get('key') ?? []).map((k) => k.slice(k.indexOf(':') + 1)).filter((k) => /^\d+$/.test(k));
  // The number of the row is its name, and `3곳 가운데` is how many it was picked from.
  const plain = line.replace(/[`*]/g, '').replace(/(?<![\d.,])\d{1,6}번(?:째)?,?\s*/gu, '').replace(/(?<![\d.,])[\d,]+\s?(?:곳|건|개|명|가지|종|행|rows?)\s*(?:중|가운데)/giu, '')
    .replace(/(?<![\d.,])\d+(?![\d.,]*\d)/g, (n) => (keys.includes(n) && Number(n) !== number(v) ? ' '.repeat(n.length) : n));
  const mine = (n) => [n.value, n.scaled].includes(number(v)), other = (n) => n !== undefined && !mine(n);
  const spots = [...plain.matchAll(new RegExp(word.source, 'giu'))];
  return spots.length > 0 && spots.every((m) => {
    const after = plain.slice(m.index + m[0].length), before = plain.slice(0, m.index);
    if (/^[^\d.;]{0,40}\d/.test(after)) return other(lineValues(after.slice(0, 80)).numbers[0]);
    return /\d[^\d.;]{0,12}$/.test(before) && other(lineValues(before.slice(-60)).numbers.at(-1)) && !lineValues(after.split(/[;。]|\.(?!\d)/)[0]).numbers.some(mine);
  });
}
// Whether the line says its markers' results the other way round: 'block' where that is certain,
// 'open' where it may be, else null.
function direction(said, ctx) {
  const line = said.replace(/다르지\s*않/gu, '같');
  const { facts, rows, tables } = ctx, single = facts.length === 1 ? facts[0] : null;
  const namesOf = (f) => [...(f.marker?.fields.get('where') ?? []).map((w) => condition(w)?.value), ...(f.marker?.fields.get('key') ?? []).map((v) => v.slice(v.indexOf(':') + 1)), ...(f.rows?.length === 1 ? Object.values(f.rows[0].fields) : [])].filter((v) => v && isName(text(v)));
  let open = false;
  for (const { r, marker, op } of facts) {
    const alone = facts.filter((f) => ['min', 'max', 'first', 'last', 'sum', 'avg'].includes(f.op)).length === 1;
    if (alone && contraryWord(line, op, { descending: one(marker, 'order') === 'desc' }) || op === 'rank' && facts.length === 1 && contraryWord(line, op, { n: Number(one(marker, 'n')), descending: one(marker, 'order') === 'desc' })) return 'block';
    const sameSaid = SAME_WORD.test(line.replace(new RegExp(NOT_SAME.source, 'giu'), '')), otherSaid = NOT_SAME.test(line);
    if (op === 'compare' && (r.value === 'eq' ? otherSaid && !sameSaid : sameSaid && !otherSaid && !/않|아니/u.test(line))) return 'block';
    if ((op === 'compare' && ['gt', 'lt'].includes(r.value) || op === 'diff' && number(r.value)) && r.of?.length === 2) {
      const said = saidOrder(line, namesOf(r.of[0]), namesOf(r.of[1]));
      if (said && said !== (op === 'diff' ? Math.sign(number(r.value)) : r.value === 'gt' ? 1 : -1)) return 'block';
    }
    // `대구는 서울의 1.5배` where 1.5 is Seoul's by Daegu's.
    if (op === 'ratio' && r.of?.length === 2 && namesOf(r.of[0]).some((a) => new RegExp(`${plainWord(a)}의\\s*(?:약\\s*)?[\\d.,]+\\s?(?:배|%)`, 'u').test(line)) && namesOf(r.of[1]).some((b) => wordIn(line, b) && !new RegExp(`${plainWord(b)}의\\s*(?:약\\s*)?[\\d.,]+`, 'u').test(line)) && one(marker, 'unit') !== '%') return 'block';
    // `두 해시는 일치한다` beside two different values.
    if (op === 'distinct' && single && (number(r.value) > 1 ? sameSaid && !otherSaid && !/중|가운데|\bof\b/u.test(line) && !NOTHING.test(line) : number(r.value) === 1 && otherSaid && !sameSaid)) return 'block';
  }
  const digests = facts.filter((f) => f.op === 'get' && isDigest(f.r.value ?? ''));
  if (digests.length === facts.length && digests.length > 1 && new Set(digests.map((f) => text(f.r.value).toLowerCase())).size === digests.length && SAME_WORD.test(line) && !NOT_SAME.test(line) && !NOTHING.test(line)) return 'block';
  // Two digests that are one, called different.
  if (digests.length === facts.length && digests.length > 1 && new Set(digests.map((f) => text(f.r.value).toLowerCase())).size === 1 && NOT_SAME.test(line) && !SAME_WORD.test(line.replace(new RegExp(NOT_SAME.source, 'giu'), '')) && !NOTHING.test(line)) open = true;
  if (single?.op === 'absence') {
    // `se` is not there and `SE` is: the search was spelled another way than the data.
    if (ctx.conditions.some((c) => c.op === '=' && tables.some((t) => t.rows.some((r) => { const cell = text(r.fields[c.field] ?? ''); return cell !== text(c.value) && cell.toLowerCase() === text(c.value).toLowerCase(); })))) return 'block';
    // Nothing found, told as something found.
    if (PRESENT.test(line) && !NOTHING.test(line)) return 'block';
    if (!NOTHING.test(line)) open = true;
  }
  if (single && !single.chooses && single.op !== 'absence' && !(single.r.tables ?? []).some((t) => t.narrow?.length)) {
    // Counted without a value, told as counted with it, and the other way round.
    for (const c of (single.marker.fields.get('where') ?? []).map(condition).filter((x) => x && isName(text(x.value)))) {
      if (c.op === '!=' && wordIn(line, text(c.value)) && !NEGATED.test(line)) return 'block';
      if (c.op === '=' && new RegExp(plainWord(c.value) + LEFT_OUT, 'u').test(line) && !new RegExp(plainWord(c.value) + LEFT_OUT, 'u').test(line.replace(text(c.value), ''))) return 'block';
    }
  }
  // `2026-03-04 이전 3건` where the count is of that day on.
  const days = ctx.conditions.filter((c) => /^[<>]/.test(c.op) && isTime(c.value));
  for (const c of days) {
    const day = canon(c.value).slice(0, 10), [, m, d] = /^\d{4}-(\d{2})-(\d{2})/.exec(day) ?? [];
    if (!m || days.filter((x) => canon(x.value).startsWith(day)).length > 1) continue;
    const words = [...line.matchAll(new RegExp(`(?:\\d{4}[-년.]\\s?)?0?${Number(m)}[-월./]\\s?0?${Number(d)}일?(?:\\s\\d{2}:\\d{2}(?::\\d{2})?)?[\`*]*\\s?(이전|까지|전(?![가-힣])|이후|부터|후(?![가-힣]))`, 'gu'))].map((x) => /이전|까지|전/u.test(x[1]));
    if (words.length && words.every((early) => early === c.op.startsWith('>'))) return 'block';
  }
  // The largest or smallest of all, said of a row that was only looked up.
  const biggest = BIGGEST.test(line), smallest = SMALLEST.test(line), ends = SUPERLATIVE.test(line);
  // `latency_min`, `최종 금액`: the column says it of each row.
  if (ends && single?.op === 'get' && !/(?:^|[^a-z])(?:max|first|last|final|least|most)(?:$|[^a-z])|최소|최대|최저|최고|최종|최근|마지막|처음/i.test(single.field ?? '') && !leastOf(single.field, single.r.tables)) {
    // `ORDER BY … LIMIT 1` is how the first of all is looked up.
    const cut = (single.r.tables ?? []).flatMap((t) => t.narrow ?? []), sql = (single.r.tables ?? []).map((t) => t.query?.sql ?? '').join(' ');
    const topmost = cut.length > 0 && /\border\s+by\b/i.test(sql) && (biggest === smallest || /\border\s+by\b[^)]*\bdesc\b/i.test(sql) === biggest) && cut.every((n) => n.kind === 'limit' && /^limit\s+1;?$/i.test(n.text) || n.kind === 'where' && (n.conditions ?? []).map(condition).every((c) => c && includes(line, c.value)));
    // `최종 심사는 seq=718`, `최고 81` of another column: another figure is called the largest, not the marker's.
    const other = single.v !== null && biggest !== smallest && calledTop(line, biggest ? BIGGEST : SMALLEST, single);
    if (single.r.covered !== true && !topmost && biggest !== smallest && !other) open = true;
    if (single.v !== null && biggest !== smallest && rows.length === 1) {
      const table = tables.find((t) => t.rows.includes(rows[0]));
      const tops = (column, list) => { const all = list.map((r) => number(r.fields[column])), v = number(rows[0].fields[column]); return v !== null && all.length > 1 && all.every((x) => x !== null) && v === all.reduce((a, b) => (biggest === a > b ? a : b)); };
      // Of all the rows, or of those the line names (`한빛상사 최대 지급액`).
      const named = table && Object.entries(rows[0].fields).filter(([, v]) => isName(text(v)) && wordIn(line, text(v)));
      const kin = named?.length ? table.rows.filter((r) => named.every(([c, v]) => r.fields[c] === v)) : [];
      if (table && table.rows.length > 1 && table.rows.every((r) => number(r.fields[single.field]) !== null) && !tops(single.field, table.rows) && !tops(single.field, kin)) {
        // Of another column it may well be.
        const elsewhere = (table.header ?? []).some((h) => tops(h, table.rows));
        if (ctx.figures === 1 && !elsewhere) return 'block';
        if (!elsewhere) open = true;
      }
    }
  }
  if (biggest !== smallest && single?.op === 'group') {
    // `부산이 가장 많다` of the groups.
    const all = single.r.values.map(number), named = single.r.names.filter((name) => wordIn(line, name));
    if (named.length === 1 && all[single.r.names.indexOf(named[0])] !== (biggest ? Math.max(...all) : Math.min(...all))) return 'block';
  }
  if (reversed(line, rows) || wrongSide(line, ctx.conditions)) return 'block';
  // The value a marker verified, denied (`refunded 상태가 아니다`), and a recorded time under the name
  // of another one (`생성 시각` of a `ModDate`).
  if (single?.op === 'get' && single.v === null && isName(text(single.r.value ?? '')) && new RegExp(`${plainWord(single.r.value)}[\`'"]?\\s?(?:상태|건)?(?:이|가|은|는)?\\s?아니(?:다|며|고|었)`, 'u').test(line)) return 'block';
  if (facts.length === 1) {
    const label = [single.field, ...(single.marker.fields.get('key') ?? [])].join(' ');
    const [made, changed] = [/생성|작성|촬영|\bcreat/iu, /수정|변경|\bmod(?:if|date)/iu];
    if (/mod(?:ify|ified|date|ification)|mtime/i.test(label) && made.test(line) && !changed.test(line) || /creat|original/i.test(label) && isTime(single.r.value ?? '') && changed.test(line) && !made.test(line)) return 'block';
    // `미결제 5건` where the count is of `status=paid`: the words are not the condition's.
    const where = (single.marker.fields.get('where') ?? []).map(condition).filter(Boolean);
    if (!single.chooses && where.length && where.every((c) => c.op === '=' && !includes(line, c.value) && !/^(?:un|non|not|no|미|비|불)/i.test(text(c.value))) && /미(?!국|래|팅|리|용|술|디|터)[가-힣]{2}|지\s*않은|아닌|제외/u.test(line)) open = true;
  }
  if (facts.some((f) => f.op === 'get') && DENIED.test(line) && !ctx.cells.some((c) => DENIED.test(text(c)))) open = true;
  return open ? 'open' : null;
}

// Whose words a quotation of the chosen row is: 'block' where the line gives them to another sender,
// 'open' where it does not name the one who said them but someone nothing shows.
function speaker(line, ctx, quotes) {
  const said = ctx.rows.length === 1 ? text(ctx.rows[0].fields.sender ?? '') : '';
  if (!quotes.length || said.length < 2) return null;
  const senders = [...new Set(ctx.tables.flatMap((t) => t.rows.map((r) => text(r.fields.sender ?? ''))))].filter((name) => name.length > 1 && name !== said);
  const speaks = (name) => placesOf(line, name).some((at) => /^(?:님|씨)?(?:은|는|이|가|께서)(?![가-힣])/u.test(line.slice(at + name.length)));
  const told = placesOf(line, said).some((at) => !/^(?:님|씨)?(?:에게|한테|께)(?!서)/u.test(line.slice(at + said.length)));
  return !told && senders.some(speaks) ? 'block' : null;
}

// Under a heading (`**오솔길**`) that names another row, and the line does not say whose its figure is.
function undertitle(line, ctx, title) {
  const own = ctx.cells.map((c) => text(c)).filter((c) => isName(c) && !ctx.facts.some((f) => same(f.r.value ?? '', c)));
  return Boolean(title) && own.length > 0 && !own.some((c) => wordIn(line, c) || title.includes(c)) && [...categorical(ctx.tables)].some((name) => !ctx.cells.some((c) => text(c) === name) && wordIn(title, name));
}

// Names the row's own by something else: someone the conversation was never shown, while none of
// the chosen row's names stands on the line.
const SURNAME = '[김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노하곽성차주우구민진지엄채원천방공현함변염여추도소석선설마길연위표명기반라왕금옥육인맹제모탁국어은편용]';
const SOMEONE = new RegExp(`(?<![가-힣\\d]|[\\d천만억조]\\s)(?!(?:구매|주문|신고|이용|신청|지원|공급|심사|고지|안내|유통|제조|임대|임차|보증|채무|소유|차용|전달|송금|사용)[자서인])(${SURNAME}(?![가-힣]?(?:액|금|건|일|값|수|율|비|분|량|처|점|번|시각|시간))[가-힣]{2})(?=(?:님|씨)?(?:은|는|이|가|의|을|를|에게|께서|과|와|,|\\s\\()(?![가-힣]))`, 'gu');
const CALENDAR = /^(?:January|February|March|April|June|July|August|Sept(?:ember)?|October|November|December|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day)$/;
function stranger(line, ctx, shownTo) {
  if (!ctx.rows.length) return false;
  const names = ctx.rows.flatMap((r) => Object.entries(r.fields)).filter(([c, v]) => !PROSE_COLUMN.test(c) && isName(text(v))).map(([, v]) => text(v));
  if (names.some((name) => wordIn(line, name))) {
    // `한가람(인천)`: what stands in brackets after the row's own name, and nothing shows.
    // `Make(제조사)`: a tag of a file and what it means.
    return names.some((name) => { const at = ctx.tables.some((t) => t.kind === 'keyed') ? -1 : line.indexOf(`${name}(`), inside = at < 0 ? null : /^([가-힣]{2,8}\d?|[A-Z][a-z]{3,})\)/u.exec(line.slice(at + name.length + 1))?.[1]; return Boolean(inside) && !shownTo.seenWord(inside); });
  }
  const korean = names.some((name) => /^[가-힣]{2,6}$/.test(name)), latin = names.some((name) => /^[A-Z][a-z]{2,}/.test(name));
  return korean && [...line.matchAll(SOMEONE)].some((m) => !shownTo.seenWord(m[1])) || latin && (line.replace(/(?:^[-*\s\d.]*|[.!?]\s+)[A-Z][a-z]+(?=,?\s[a-z\d])/g, '').match(/(?<![\w./-])[A-Z][a-z]{3,}(?![\w./-])/g) ?? []).some((word) => !CALENDAR.test(word) && !shownTo.seenWord(word));
}

// Every marker's key and value stand on the line.
function toldWhole(line, ctx) {
  const plain = line.replace(/[`*]/g, '');
  const written = (v) => v !== undefined && (wordIn(plain, text(v)) || plain.includes(text(v)) || number(v) !== null && new RegExp(grouped(v)).test(plain));
  return ctx.facts.every((f) => f.chooses && written(f.r.value) && (f.marker.fields.get('key') ?? []).length > 0 && f.marker.fields.get('key').every((k) => written(k.slice(k.indexOf(':') + 1))));
}

// 'row' for another row's name in place of the chosen row's own, true for a name or a value a letter off, a code
// nothing shows.
function namesDiffer(line, ctx, shownTo, parted, parents) {
  const { facts, rows, counted, tables, values } = ctx;
  const known = [...categorical(tables)], markerNames = values.map((v) => text(v)).filter(isName);
  for (const { r, marker, chooses } of facts) {
    if (!r.rows || !chooses && counted.includes(r.rows)) continue;
    // The names of a file's properties are no names of people (`Modify` and `modified`).
    const keyed = (r.tables ?? []).some((t) => t.kind === 'keyed');
    const column = one(marker, 'field') ?? '', given = [r.value, one(marker, 'has')].filter((v) => v !== undefined && !(PROSE_COLUMN.test(column) && / /.test(text(v)) && !(/^\p{Lu}/u.test(text(v)) && PERSON_NAME.test(text(v)) && text(v).split(' ').length < 4)));
    const mine = [...given, ...(marker.fields.get('key') ?? []).filter(() => !keyed).map((v) => v.slice(v.indexOf(':') + 1))].filter((v) => v !== undefined);
    const others = [...known, ...markerNames].filter((name) => !mine.some((v) => text(v) === name));
    if (mine.some((v) => misspelled(line, v, { known: others }))) return true;
    const cells = r.rows.slice(0, 8).flatMap((row) => Object.entries(row.fields).filter(([c, cell]) => !PROSE_COLUMN.test(c) && !(keyed && c === 'name') && text(cell).length <= 40).map(([, cell]) => cell));
    if (cells.filter((c) => /[A-Za-z]/.test(c) && PERSON_NAME.test(text(c))).some((c) => misspelled(line, c, { loose: true, known: others }))) return true;
    if (cells.filter((c) => /^[A-Za-z][A-Za-z-]{5,}$/.test(text(c)) && /[A-Z]/.test(c)).some((c) => misspelled(line, c, { known: others }))) return true;
    if (cells.some((c) => namesake(line, c, known, shownTo))) return true;
    // The value itself with other digits in it (`Linocut 23.6` for `Linocut 23.5`).
    if (given.some((v) => otherDigits(line, v) && !others.some((name) => line.includes(name) && name.replace(/\d+/g, '0') === text(v).replace(/\d+/g, '0')))) return true;
  }
  if (strangeCode(line, [...values, ...ctx.cells], shownTo)) return true;
  // A name that the evidence holds only on other rows is another value for the chosen row where it
  // stands in place of that row's own. Beside the row's own value of that column (`paper.jpg …
  // register.txt 기재값과 일치`) it is something else the line mentions, as is one of the counted
  // rows, or one beside the value the count was narrowed to (`완료 6건(보류 제외)`).
  const mine = new Set([...values.map((v) => text(v)), ...ctx.cells.map((v) => text(v)), ...ctx.countedCells.map((v) => text(v)), ...parted]);
  // A name in full, or the part of it that tells it from the others of its column (`1002번` of
  // `SK-1002`, `v1` of `contract_v1.pdf`).
  const told = (v, where, column, t) => {
    const own = text(v);
    if (!own) return false;
    if (where.includes(own)) return true;
    const pieces = own.replace(/\.[a-z0-9]{2,5}$/i, '').split(/[\s_./-]+/u).filter((w) => w.length > 1);
    return pieces.length > 1 && pieces.some((w) => /\d/.test(w) && new RegExp(`(?<![\\p{L}\\p{N}])${plainWord(w)}(?![A-Za-z\\d])`, 'u').test(where) && !t.rows.some((r) => text(r.fields[column]) !== own && text(r.fields[column]).split(/[\s_./-]+/u).includes(w)));
  };
  const instead = (name, where) => tables.some((t) => {
    const chosen = rows.filter((r) => t.rows.includes(r));
    return (t.header ?? []).some((column) => t.rows.some((r) => text(r.fields[column]) === name)
      && !(chosen.length && chosen.every((r) => told(r.fields[column], where, column, t)))
      && !(!chosen.length && ctx.conditions.some((c) => columnKey(c.field) === columnKey(column) && told(c.value, where, column, t))));
  });
  // `한빛상사나 다온물류는 없다`: named to say it is not among them.
  const leftOut = (name) => placesOf(line, name).every((at) => { const rest = line.slice(at + name.length).replace(/^[`'"]*\)/u, '').split(/[.;]\s|\)/u)[0]; return NAMED_AS_NOT.test(rest) || /\b(?:not|except|excluding|without)\s+(?:\w+\s+)?$/iu.test(line.slice(0, at)); });
  for (const name of known) {
    if (mine.has(name) || [...mine].some((v) => v.includes(name))) continue;
    if (wordIn(line, name) && !leftOut(name) && instead(name, line)) return 'row';
    // The item this line stands under names another row.
    if (rows.length && !ctx.cells.some((c) => isName(text(c)) && !facts.some((f) => same(f.r.value ?? '', c)) && wordIn(line, text(c))) && parents.some((p) => wordIn(p, name)) && !parents.some((p) => ctx.cells.some((c) => isName(text(c)) && p.includes(text(c)))) && instead(name, parents.join(' '))) return true;
  }
  return false;
}

const ZONE_OF_COLUMN = /(?:[(（[]\s*(UTC|GMT|KST|JST)\s*[)）\]]|_(utc|gmt|kst|jst))\s*$/i;
// `영업 박서연보다 길다`: the other row is named to be compared with.
const COMPARED = /보다|대비|에\s?비(?:해|하)|\bthan\b/iu;

// null when the words of the line are what its markers verified, else { rule, block }: what they
// break, or `block: false` where the line leaves out what a marker verified. `shownTo` asks what the
// conversation was shown (shown.mjs); `parents` are the items above a nested one, `title` the
// heading it stands under, `fileOf(table)` the file a table was read from.
export function lineAgrees(visible, results, markers, shownTo, { parents = [], title = '', fileOf = () => '' } = {}) {
  let line = sameDigits(visible.replace(/\*\*|__/g, '')).replace(/(?<!\d)(\d{4})\.\s+(\d{1,2})\.\s*(\d{1,2})\.?(?!\d)/g, (_, y, m, d) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`);
  const ctx = context(line, results, markers), rest = withoutOtherTags(line, ctx);
  if (rest !== line) ctx.line = line = rest;
  let shown = withoutDigests(line, ctx);
  if (shown === null) return DIFFERS;
  // A length of time written as people do (`1시간 20분` beside `value=80 unit=min`) is the figure.
  ctx.spans = new Set();
  const lengths = ctx.facts.filter((f) => f.v !== null).map((f) => [f, inMs(f.v, unitKey(f.unit ?? '') ?? one(f.marker, 'unit'))]).filter(([, ms]) => ms);
  for (const loosely of [false, true]) {
    const [rest, hits] = spansOut(shown, lengths.map(([, ms]) => ms), loosely);
    for (const [f, ms] of lengths) if (hits.some((h) => Math.abs(h) === Math.abs(ms))) ctx.spans.add(f.r);
    shown = rest;
  }
  const instants = [...ctx.values, ...ctx.cells].flatMap((v) => [v, ...text(v).length > 25 ? text(v).match(ZONED_TEXT) ?? [] : []]).map(zonedInstant).filter((ms) => ms !== null);
  // `11시 30분 출항` in the words of a message.
  const spoken = [...ctx.values, ...ctx.cells].flatMap((v) => [...text(v).matchAll(/(?<!\d)(\d{1,2})시\s*(\d{1,2})분/gu)].map((m) => `${m[1].padStart(2, '0')}:${m[2].padStart(2, '0')}`));
  // A time without a zone, and its offset beside it (`Offset Time Original`).
  const offsets = ctx.facts.map((f) => text(f.r.value ?? '')).filter((v) => /^(?:Z|[+-]\d{2}:\d{2})$/.test(v));
  if (offsets.length === 1) for (const f of ctx.facts) { const ms = zonedInstant(`${canon(f.r.value ?? '')}${offsets[0]}`); if (ms !== null) instants.push(ms); }
  // `채취시각(UTC)`, `decided_kst`: the heading says whose clock the column is on.
  for (const row of ctx.rows) for (const [column, cell] of Object.entries(row.fields)) {
    const zone = ZONE_OF_COLUMN.exec(column), ms = zone && zonedInstant(`${canon(cell)}${/^(?:kst|jst)$/i.test(zone[1] ?? zone[2]) ? '+09:00' : 'Z'}`);
    if (typeof ms === 'number') instants.push(ms);
  }
  const clocks = new Set(['UTC', 'Asia/Seoul', ...markers.map((m) => one(m, 'tz')).filter(Boolean)]);
  for (const r of results) instants.push(...(r.instants ?? []));
  for (const v of [...ctx.values, ...ctx.cells]) { const z = /(?:Z|[+-]\d{2}:?\d{2})$/i.exec(text(v)); if (z && zonedInstant(v) !== null) clocks.add(zoneOf(z[0])); }
  const limits = ctx.conditions.filter((c) => /^[<>=]/.test(c.op) && isTime(c.value)).map((c) => c.value);
  // Quotations first: the times in them are the words of the quotation.
  const { quotes } = lineValues(shown);
  // `2:14:30:00`: a line number before the time of the line.
  const quoteless = shown.replace(/(?<=`)\d+:(?=\d{1,2}:\d{2}:\d{2}`)/g, (m) => ' '.repeat(m.length)).replace(/"[^"\n]{2,}"|“[^”\n]{2,}”|「[^」\n]{2,}」|『[^』\n]{2,}』|《[^》\n]{2,}》/gu, (m) => ' '.repeat(m.length));
  const times = timesOf(quoteless, { held: [...ctx.values, ...ctx.cells, ...spoken], values: ctx.values, rows: ctx.rows, loose: ctx.countedCells, limits, instants, clocks, shownTo });
  if (times.bad) return times.unknown ? UNKNOWN : DIFFERS;
  // Several words in a code span that no output holds: a schema, a command or a claim of its own.
  if ([...line.matchAll(/`([^`\n]+)`/g)].some(([, span]) => /^(?:TEXT|INTEGER|INT|REAL|BLOB|NUMERIC|VARCHAR\S*|DATE\w*)\s+[A-Z ]+$/.test(span) && !ctx.cells.some((v) => text(v).includes(text(span))))) return UNKNOWN;
  if ([...line.matchAll(/`([^`\n]+)`/g)].some(([, span]) => /[\p{L}]\s+[\p{L}]/u.test(span) && !/[=<>]/.test(span) && !quotes.includes(span.trim()) && ![...ctx.values, ...ctx.cells, ...ctx.countedCells].some((v) => text(v).includes(text(span))))) ctx.unread = true;
  // How long lies between two of the times it tells or its rows hold.
  const moments = [...times.told, ...[...ctx.values, ...ctx.rows.slice(0, 6).flatMap((r) => Object.values(r.fields))].filter(isTime).map(canon)];
  [shown] = spansOut(times.rest, between([...new Set(moments)].slice(0, 24)), true);
  if (digestsDiffer(line, ctx)) return DIFFERS;
  if (quotesDiffer(quotes, ctx, shownTo)) return UNKNOWN;
  const prefer = (v) => ctx.facts.some((f) => number(f.v) === v) || ctx.cells.some((c) => number(c) === v);
  const { numbers } = lineValues(shown, prefer);
  ctx.told = times.told;
  ctx.fileOf = fileOf;
  ctx.hexLengths = new Set(hexParts(line).flatMap((m) => m.slice(1).filter(Boolean)).map((part) => part.length));
  ctx.figures = numbers.length;
  const figures = figuresOf(line, shown, numbers, ctx, shownTo);
  const doubt = () => doubtful({ line: shown, raw: line, numbers, stamps: times.told, quotes, facts: ctx.facts, all: visible, cells: [...ctx.cells, ...ctx.values, ...ctx.countedCells] });
  // A figure it has no account of (`상위 3곳 가운데`) does not make the rest of the line right: `unsure`
  // where its direction is open even so.
  if (figures.differs) return figures.unit ? UNIT_DIFFERS : figures.unknown && !doubt() ? { ...UNKNOWN, unsure: direction(line, ctx) !== null } : DIFFERS;
  const swap = swapped(shown, numbers, figures, ctx);
  if (swap) return swap === 'exchanged' ? DIFFERS : { ...DIFFERS, beside: true };
  // Beside a row told whole, its name and its value, the line may go on to other rows.
  const other = namesDiffer(line, ctx, shownTo, figures.parted, parents);
  if (other) return other === 'row' && toldWhole(line, ctx) ? { ...DIFFERS, beside: true, compared: COMPARED.test(line) } : DIFFERS;
  const said = [direction(line, ctx), speaker(line, ctx, quotes)];
  if (said.includes('block')) return DIFFERS;
  // What a marker verified in words has to stand on the line in some of them; a translation or a
  // paraphrase of it is for a person to read.
  const bare = (v) => text(v).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const words = (v) => text(v).toLowerCase().match(/\d+|\p{L}{2,}/gu) ?? [];
  // Most of the words of a message, each by how it begins, are the message told.
  const told = (v) => { const all = words(v), on = words(line); return all.length > 1 && all.filter((w) => on.some((o) => o.startsWith(w.slice(0, 2)))).length * 2 > all.length; };
  // What the item above or the heading says need not be said again, and `has=` only finds the row.
  const above = [...parents, title].join(' ');
  const untoldWord = ctx.facts.some((f) => !(one(f.marker, 'has') && !one(f.marker, 'value')) && !(f.r.value !== undefined && (above.includes(text(f.r.value)) || ctx.conditions.some((c) => c.value === f.r.value))) && !(PROSE_COLUMN.test(f.field ?? '') && !/^(?:value|digest)$/i.test(f.field) && told(f.r.value)) && f.chooses && f.v === null && f.r.value !== undefined && !isTime(f.r.value) && !isDigest(f.r.value) && isName(text(f.r.value)) && !(PROSE_COLUMN.test(f.field) && (quotes.length > 0 && !ctx.unread || one(f.marker, 'has') || PRESENT.test(line) && words(f.r.value).some((w) => line.toLowerCase().includes(w) && !/^\d+$/.test(w))))
    && !bare(line).includes(bare(f.r.value)) && !(words(f.r.value).length && words(f.r.value).every((w) => words(line).includes(w))));
  // A bare label, or a line that only says something is recorded, puts no other word in its place.
  const length = line.replace(/^\s*[-*+]\s+/, '').trim().split(/\s+/).length;
  const keyed = ctx.facts.some((f) => (f.marker.fields.get('key') ?? []).some((k) => wordIn(line, k.slice(k.indexOf(':') + 1))));
  const states = (/[:：]|[\p{L}\d](?:은|는|이|가)\s|\s(?:is|was|are|were)\s/u.test(line) || length > (keyed ? 1 : 2) && !ctx.facts.some((f) => PROSE_COLUMN.test(f.field ?? ''))) && !/(?<!(?:라고|(?<!건으)로)\s*)(?:기록(?:돼|되어)|적혀|남아)\s*있/u.test(line);
  // `미승인` holds `승인` and `unpaid` holds `paid`; `paid 상태가 아닙니다` denies it.
  const against = ctx.facts.some((f) => f.chooses && f.v === null && f.r.value !== undefined && isName(text(f.r.value)) && opposed(line, text(f.r.value)));
  if (against) return DOUBTFUL;
  if (untoldWord) return states ? UNWRITTEN : UNTOLD;
  if (said.includes('open') || figures.turned || stranger(line, ctx, shownTo) || undertitle(line, ctx, title)
    || doubt()) return DOUBTFUL;
  return figures.loose || ctx.unread || times.open ? UNTOLD : null;
}
