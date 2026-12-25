// The figures of a report line against its markers (docs/evidence-markers.md §4.5). Every number the
// line writes is one of: a figure a marker verified; a name, a limit or a place the markers hold; a
// cell of the row they chose; how many of the counted rows something is; a figure worked out from
// those; or a figure the conversation was shown. Anything else has no source.

import { one, columnKey } from './markers.mjs';
import { PROSE_COLUMN, isName, placesOf, wordIn } from './names.mjs';
import { TURNED, asSize, calculations, convertsTo, countsInWords, inWords, isLimit, listedBefore, otherLimit, spanned, wrongSubtraction } from './line-figures.mjs';
import { isDigest, wholes } from './shown.mjs';
import { isTime } from './times.mjs';
import { canon, decimal, koNumber, lineValues, negated, number, roundsTo, same, sameDecimal, sumDecimals, text, unitKey } from './values.mjs';

const COUNTS = new Set(['count', 'distinct', 'join', 'absence']);
// Words that speak of several things at once: one figure then stands for all of them.
const EACH = /각각|각기|모두|전부|둘\s*다|씩|같|동일|일치|\b(?:both|each|all|same|equal|every)\b/iu;
export const NOTHING = /없(?:다|습니다|음|었|는|고|으며|이|어)|아니|않|못|0\s?[건개명회]|\b(?:no|not|none|never|absent|zero|without)\b/iu;
const ONLY = /만\s|뿐|유일|\b(?:only|just)\b/iu;
const TALLY = /^\s?(?:여\s?)?(?:건|개|명|행|줄|회|곳|종|장|통|가지)|^\s?(?:[a-z]+\s)?(?:rows?|items?|records?|files?|lines?|entries|transfers?|messages?|orders?|payments?)\b/iu;
// What the conversation says of how much it read (`앞 4줄만 열어 보았다`, `9줄 중 5줄까지 읽은`).
const READING = /읽|열어|살펴|보았|본\s|봤|\b(?:read|viewed|opened|looked)\b/iu;
const HEADING_ROW = /머리글|머리\s?행|헤더|제목\s?행|\bheader/iu;

const amount = (n) => decimal(String(n.scaled ?? n.text));
const size = (d) => Math.abs(Number(d.digits)) / 10 ** d.scale;
const hundred = (d) => ({ digits: d.digits * 100n, scale: d.scale });
const minus = (a, b) => sumDecimals([a, negated(b)]);
const either = (x, d) => sameDecimal(x, d) || sameDecimal(negated(x), d);
export const asText = (d) => { const s = (d.digits < 0n ? -d.digits : d.digits).toString().padStart(d.scale + 1, '0'); return `${d.digits < 0n ? '-' : ''}${d.scale ? `${s.slice(0, -d.scale)}.${s.slice(-d.scale)}` : s}`; };
const dedupe = (list) => list.filter((d, i) => d && list.findIndex((o) => o && sameDecimal(o, d)) === i);
const isPercent = (n) => /^(?:%|퍼센트)$/u.test(n.unit ?? '');
// `금액(천원)`: how many of the plain unit one of the evidence's is.
const SCALE = [[/^천/u, 1000n], [/^백만/u, 1000000n], [/^만/u, 10000n], [/^억/u, 100000000n]];
const scaleOf = (unit) => SCALE.find(([re]) => re.test(text(unit ?? '')))?.[1] ?? 1n;

// `약 57만 원` stands for 571,097: it is that figure to the step it is written to, rounded or cut
// off there (`약 21억` is not 20.3억); `600만 원에 못 미치는` is just above it.
function near(shown, n, value) {
  const x = Math.abs(n.scaled ?? n.value), v = Math.abs(value), q = v / n.grain;
  if (!n.approx && !n.under || !x || !v || Math.sign(value) !== Math.sign(n.scaled ?? n.value) || Math.abs(x - v) > v / 10) return false;
  const steps = [Math.round(q), ...(n.under ? [Math.ceil(q)] : []), ...(q >= 10 || /대|여/u.test(shown.slice(n.end, n.end + 5)) ? [Math.trunc(q)] : [])];
  return steps.some((k) => Math.abs(k * n.grain - x) <= n.grain * 1e-9);
}

// Reads `numbers` of the line `shown`. Returns { differs } where one has no source or the line leaves a
// verified figure out for another, `unit` where one is in another unit, else { loose, kinds, parted }:
// `loose` where a figure is only known to stand somewhere in what the conversation was shown, `kinds`
// what each number is, `parted` the names the counted rows were split by.
export function figuresOf(line, shown, numbers, ctx, shownTo) {
  const { facts, rows, counted, tables, values } = ctx;
  const claims = facts.filter((f) => f.v !== null);
  const groups = facts.filter((f) => f.op === 'group').flatMap((f) => f.r.values.map((v, i) => ({ name: f.r.names[i], v, op: 'group', f })));
  const differences = (f) => f.op === 'diff' || /diff|차이|차액|증감|delta|net/iu.test(f.field ?? '');
  const after = (n, length = 14) => shown.slice(n.end, n.end + length).replace(/^[`*]+/, '');
  const leads = (n, length = 16) => shown.slice(Math.max(0, n.index - length), n.index).replace(/[`*]+$/, '');
  const is = (n, v, unit, isDifference = false) => {
    const d = amount(n), want = decimal(v), by = scaleOf(unit);
    if (d === null || want === null) return false;
    return sameDecimal(d, want) || by > 1n && sameDecimal(d, { digits: want.digits * by, scale: want.scale }) || near(shown, n, number(v)) || asSize(line, n, v, isDifference) || convertsTo(n, v, unit) === true;
  };
  const claimed = (n) => claims.filter((f) => is(n, f.v, f.unit, differences(f)));
  const cellIs = (cell, n, own = true) => { const d = amount(n), c = decimal(cell); return d !== null && c !== null && (sameDecimal(d, c) || own && sameDecimal(d, negated(c)) && asSize(line, n, cell, true)) || koNumber(cell) !== null && koNumber(cell) === (n.scaled ?? n.value); };
  // `한가람보다 77,000원 많다`: the difference between the verified figure and another row's, the
  // wrong way round.
  const backwards = (n) => {
    const word = /^\s?(?:원|건|개|명|점|%)?\s?(?:더\s?)?(많|크|높|늦|적|작|낮|이르|빠르)/u.exec(after(n, 12))?.[1], than = /([^\s]+)보다\s*(?:약\s*)?$/u.exec(leads(n, 40))?.[1];
    if (!word || !than || claims.length !== 1 || !claims[0].chooses || claims[0].r.rows?.length !== 1) return false;
    const [f] = claims, row = f.r.rows[0], v = number(row.fields[f.field]), d = Math.abs(n.scaled ?? n.value), more = /많|크|높/u.test(word);
    if (v === null || /늦|이르|빠르/u.test(word)) return false;
    const other = tables.flatMap((t) => (t.rows.length <= 5000 && t.rows.includes(row) ? t.rows : [])).filter((r) => r !== row && Object.values(r.fields).some((c) => text(c).length > 1 && than.endsWith(text(c))) && number(r.fields[f.field]) !== null && Math.abs(Math.abs(number(r.fields[f.field]) - v) - d) < 1e-9);
    return other.length > 0 && other.every((r) => (v > number(r.fields[f.field])) !== more);
  };
  const isTally = (n) => n.counted || TALLY.test(after(n, 24));
  const dated = (n) => /^\s?(?:년|월|일|시|분|초)(?!간)/u.test(after(n));
  const part = (cell, n) => n.scaled === null && number(cell) === null && wholes(cell).includes(Math.abs(n.value)) && (dated(n) || !isTime(cell));
  const inFields = (r, test) => Object.values(r.fields).some(test);

  // How many the counted rows are, what they add up to, and the same under fewer conditions.
  const wider = new Set(facts.flatMap((f) => [...(f.r.wider ?? [])]));
  const sums = facts.flatMap((f) => f.r.sums ?? []);
  const groupTotal = groups.length ? sumDecimals(groups.map((g) => decimal(g.v))) : null;
  // `SELECT status, count(*) …`: the whole a chosen figure of a small table is one of.
  const columnTotals = facts.filter((f) => f.chooses && f.field && f.v !== null).flatMap((f) => (f.r.tables ?? []).filter((t) => t.rows.length > 1 && t.rows.length <= 500 && t.header?.includes(f.field)).map((t) => t.rows.map((r) => decimal(r.fields[f.field]))).filter((all) => all.every((d) => d && d.digits >= 0n)).map(sumDecimals));
  // The counted rows by the file or the source they are of.
  const byFile = counted.flatMap((list) => {
    const parts = new Map();
    for (const r of list.slice(0, 20000)) { const at = r.file ?? tables.findIndex((t) => t.rows.includes(r)); parts.set(at, (parts.get(at) ?? 0) + 1); }
    return parts.size > 1 ? [...parts].map(([at, count]) => ({ file: String(typeof at === 'number' ? ctx.fileOf(tables[at]) : at).replaceAll('\\', '/').split('/').pop().replace(/\.[^.]+$/, ''), count })) : [];
  });

  // --- what each number is ---
  const kinds = new Map(), found = (n) => kinds.get(n);
  const labels = [...new Set([...values, ...ctx.cells, ...groups.map((g) => g.name)].map((v) => text(v))
    .filter((v) => /\d/.test(v) && isName(v) && koNumber(v) === null && !/^[-+]?[\d,.]+\s*(?:[%℃원건개명]|[A-Za-z]{1,5}|bytes)$/u.test(v)))].flatMap((name) => placesOf(shown, name).map((at) => [at, at + name.length]));
  // `10·11·14행`, `row 3`: a place, for every number of the list.
  const isPlace = (n) => {
    const at = numbers.indexOf(n), next = numbers[at + 1];
    if (/^\s?(?:번째|번(?!\s?(?:의|만에|이나|씩)?\s?(?:걸쳐|반복)))|^(?:st|nd|rd|th)\b/iu.test(after(n)) || /(?:\b(?:row|line|no\.?|#)|#|(?<![가-힣]|\d\s?)(?:행|줄))\s*$/iu.test(leads(n))) return 'place';
    if (/^\s?(?:행|줄)/u.test(after(n))) return 'line';
    return next && n.scaled === null && !n.unit && !n.counted && /^\s?[·,~∼–-]\s?$/u.test(shown.slice(n.end, next.index)) ? isPlace(next) : null;
  };
  const rowCell = (r, n) => r.n === n.value || inFields(r, (cell) => same(cell, n.text)) || /[,|\t]/.test(r.fields.line ?? '') && r.fields.line.split(/[,|\t]/).some((cell) => same(cell, n.text));
  const ofRow = (n) => rows.some((r) => rowCell(r, n)) || counted.some((list) => list.some((r) => rowCell(r, n))) || [...values, ...ctx.cells].some((v) => same(v, n.text) || number(v) === null && part(v, n));
  const headerUnit = (h) => /[(（[]\s*([^()（）[\]]+?)\s*[)）\]]\s*$/u.exec(h)?.[1];
  // Amounts said in the words of the chosen rows (`275만 원으로 합의했어요`) or of `has`.
  const said = [...ctx.cells, ...values].filter((v) => number(v) === null && /\d/.test(v) && text(v).length >= 4 && !isTime(v) && !isDigest(v)).flatMap((v) => lineValues(v).numbers);
  const inRow = (n) => rows.some((r) => inFields(r, (cell) => cellIs(cell, n) || number(cell) !== null && near(shown, n, number(cell)))) || said.some((m) => (m.scaled ?? m.value) === (n.scaled ?? n.value) && !(m.unit && n.unit && unitKey(m.unit) !== unitKey(n.unit)))
    || rows.some((r) => tables.some((t) => t.rows.includes(r) && (t.header ?? []).some((h) => convertsTo(n, r.fields[h], headerUnit(h)) === true)));

  // Beside a count: how many of the counted rows a name, a day or a file stands for (`11건(소라Y
  // 4건, 등잔P 3건)`, `2건이 완료`), a figure of that name's one row, the sum of its rows, or their share.
  const parted = new Set();
  const CUT = /[;·|()]|,(?!\d{3})|이고|이며|하고\s/u;
  const spansOf = (n) => {
    const i = numbers.indexOf(n), lead = line.slice(0, n.index).replace(/\(\s*$/u, '').replace(/[-+]?\d[\d,.]*\s?[가-힣%]{0,3}\s*$/u, '');
    const next = line.slice(n.end, numbers[i + 1]?.index ?? line.length), before = numbers.slice(0, i).findLast((m) => !dated(m));
    return [line.slice(before?.end ?? 0, n.index), next.split(CUT)[0], lead.split(CUT).at(-1)];
  };
  // The days a span names; a day alone takes the month before it (`3월 2일 3건, 5일 4건`).
  const daysIn = (span, n) => {
    const days = [...span.matchAll(/(?:\d{4}[-년.]\s?)?(\d{1,2})[-월./]\s?(\d{1,2})(?!\d)일?/gu)].map((m) => `${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`);
    const month = [...line.slice(0, n.index).matchAll(/(\d{1,2})월/gu)].at(-1)?.[1];
    if (month) for (const m of span.matchAll(/(?<![\d월]\s?)(?<!\d)(\d{1,2})일/gu)) days.push(`${month.padStart(2, '0')}-${m[1].padStart(2, '0')}`);
    return days;
  };
  const partOfCount = (n) => {
    const fields = facts.filter((f) => f.field && !f.chooses).map((f) => f.field);
    for (const list of counted) for (const span of spansOf(n)) {
      const sets = new Map(), days = daysIn(span, n);
      for (const r of list.slice(0, 5000)) for (const [column, cell] of Object.entries(r.fields)) {
        const v = text(cell), day = /^\d{4}-\d{2}-\d{2}/.test(canon(v)) ? canon(v).slice(5, 10) : null;
        // `usb 4개, copy 4개` of `usb/a.jpg`: by folder.
        const folder = v.includes('/') ? v.split('/').slice(0, -1).find((part) => part.length > 1 && wordIn(span, part)) : undefined;
        const name = day ? days.includes(day) && day : isName(v) && wordIn(span, v) ? v : folder;
        if (name) { const key = `${column}\u0000${name}`; sets.set(key, [...(sets.get(key) ?? []), r]); }
      }
      const all = [...sets];
      if (all.length > 1) all.push(['', all.reduce((keep, [, own]) => keep.filter((r) => own.includes(r)), all[0][1])]);
      for (const [key, own] of all) {
        if (!own.length) continue;
        const d = amount(n), columns = new Set([...fields, ...(n.scaled !== null || n.unit ? Object.keys(own[0].fields) : [])]);
        const holds = own.length === n.value && n.scaled === null && !isPercent(n) || own.length === 1 && inFields(own[0], (cell) => cellIs(cell, n))
          || isPercent(n) && roundsTo({ digits: BigInt(own.length) * 100n, scale: 0 }, { digits: BigInt(list.length), scale: 0 }, d)
          || [...columns].some((f) => {
            const total = own.map((r) => decimal(r.fields[f]));
            if (!total.every(Boolean)) return false;
            if (cellIs(asText(sumDecimals(total)), n)) return true;
            const whole = isPercent(n) ? list.map((r) => decimal(r.fields[f])) : [];
            return whole.length > 0 && whole.every(Boolean) && sumDecimals(whole).digits !== 0n && roundsTo(hundred(sumDecimals(total)), sumDecimals(whole), d);
          });
        if (holds) { if (key) parted.add(key.slice(key.indexOf('\u0000') + 1)); return true; }
      }
    }
    return false;
  };
  // `자재팀 방 2건, 운영팀 방 1건`: by file, under the file's own name where the line gives one.
  const filePart = (n) => byFile.some((p) => p.count === n.value) && !byFile.some((p) => p.count !== n.value && spansOf(n).slice(0, 2).some((span) => span.includes(p.file)) && !byFile.some((o) => o.count === n.value && line.includes(o.file)));
  // `6건이 완료되었고 2건은 아직`: what the whole leaves beside the count.
  const remainder = (n) => claims.some((f) => f.op === 'count' && ([...wider].some((w) => w - number(f.v) === n.value) || HEADING_ROW.test(line) && number(f.v) - 1 === n.value) && (numbers.some((m) => m !== n && is(m, f.v)) || inWords(line, f.v)));
  const ofWhole = (n) => /(?:총|전체|모두|합계|\ball|\btotal)[^\d]{0,12}$/iu.test(leads(n)) || /^[^\d]{0,14}(?:중|가운데|\bof\b)/iu.test(after(n, 20));
  const tallyHolds = (n) => partOfCount(n) || filePart(n) || wider.has(n.value) || remainder(n) || n.value > 1 && listedBefore(line, n) === n.value
    // `총 2건 중 …` that opens a line with a sum of two facts: how many it adds.
    || n.value > 1 && /^[-*+\s]*(?:총\s*)?$/u.test(line.slice(0, n.index)) && /^\s?(?:건|개|명)\s*(?:중|가운데)(?!\p{L})/u.test(after(n, 20)) && facts.some((f) => f.op === 'sum' && f.r.of?.length === n.value)
    || !counted.length && n.value === new Set(rows).size || counted.some((list) => list.length === n.value) || groupTotal && sameDecimal(groupTotal, amount(n))
    || columnTotals.some((d) => sameDecimal(d, amount(n))) || HEADING_ROW.test(line) && claims.some((f) => number(f.v) - 1 === n.value)
    || (ofWhole(n) || /[은는]\s*$/u.test(leads(n))) && tables.some((t) => t.rows.length === n.value && facts.some((f) => f.chooses));
  // The place the line gives the chosen row among all of them, by any of its figures.
  const rankHolds = (n) => {
    const at = n.value, own = new Set(rows).size === 1 ? rows[0] : null, ranks = facts.filter((f) => f.op === 'rank');
    if (ranks.some((f) => Number(one(f.marker, 'n')) === at)) return 'claim';
    if (own) for (const t of tables) if (t.rows.includes(own) && t.rows.length > 1) {
      for (const h of t.header ?? []) {
        if (/^(?:id|no|n|seq|row|번호|순번)$/iu.test(h) || ranks.length && !line.includes(h.replace(/\s*[(（].*$/, ''))) continue;
        const v = number(own.fields[h]), all = t.rows.map((r) => number(r.fields[h]));
        if (v !== null && all.every((x) => x !== null) && [all.filter((x) => x > v).length, all.filter((x) => x < v).length].includes(at - 1)) return 'row';
      }
    }
    // `건수 1위는 모빌W 1,624건` of the counted rows.
    if (!own) for (const list of counted) for (const r of list.slice(0, 200)) {
      if (!Object.entries(r.fields).some(([c, v]) => !PROSE_COLUMN.test(c) && isName(text(v)) && wordIn(line.slice(n.end), text(v)))) continue;
      if (Object.keys(r.fields).some((h) => { const v = number(r.fields[h]), all = list.map((x) => number(x.fields[h])); return v !== null && all.every((x) => x !== null) && [all.filter((x) => x > v).length, all.filter((x) => x < v).length].includes(at - 1); })) return 'row';
    }
    if (ranks.length === facts.length) return numbers.filter((m) => /^\s?위/u.test(after(m))).length > 1 || /번째/u.test(line) ? 'seen' : null;
    return at <= 10 ? 'seen' : null;
  };
  // `그중 200만 원 이상은 한 건`: a limit of the line's own, with how many of the counted rows pass it.
  const limitHolds = (n) => {
    if (!isLimit(shown, n) || !counted.length) return false;
    const word = after(n, 20), turned = TURNED.test(word.split(/초과|미만|넘/u)[1] ?? ''), up = turned !== /이상|초과|넘|more|above|over|least/iu.test(word), strict = !turned && /초과|미만|넘|more than|less than|over|under|above|below/iu.test(word), x = n.scaled ?? n.value;
    const near2 = numbers.filter((m) => m !== n && isTally(m)).map((m) => m.value).concat(countsInWords(line));
    return counted.some((list) => Object.keys(list[0]?.fields ?? {}).some((f) => {
      const all = list.map((r) => number(r.fields[f]));
      return all.every((v) => v !== null) && near2.includes(all.filter((v) => (up ? v > x : v < x) || !strict && v === x).length);
    }));
  };
  const lengths = new Set([...ctx.cells, ...ctx.countedCells.slice(0, 200)].map((c) => text(c)).filter((c) => isDigest(c)).map((c) => c.length));

  // `9천만 원을 넘는다`: a round figure the verified one passes or falls short of. Where the line gives
  // the figure itself any limit it really passes may stand beside it; alone, only the nearest step.
  const thresholdHolds = (n) => {
    const x = n.scaled ?? n.value, m = /^\s?(?:원|건|개|명|도|회)?\s?(?:을|를|에|이)?\s?(?:조금|약간|살짝|훌쩍|크게)?\s?(못\s?미|미만|이하|밑돌|육박|넘|초과|이상|웃돌|가깝)/u.exec(after(n, 24)), word = m?.[1];
    if (!word) return null;
    const over = /넘|초과|이상|웃돌/u.test(word) !== TURNED.test(after(n, 40).slice(m[0].length)), step = 10 ** Math.floor(Math.log10(Math.abs(x) || 1));
    const holds = claims.filter((f) => { const v = number(f.v); return over ? v >= x : v <= x; });
    if (holds.some((f) => (over ? number(f.v) < x + step : number(f.v) > x - step))) return 'claim';
    return holds.some((f) => numbers.some((m) => m !== n && is(m, f.v, f.unit))) ? 'worked' : null;
  };
  const ID = /^(?:id|번호|no\.?|num)$/i;
  const kindOf = (n) => {
    // `3번 이체` of a table with ids is the row whose id is 3, unless the chosen row holds a 3.
    const byId = (r, m) => Object.entries(r.fields).some(([k, v]) => ID.test(k) && same(v, m.text));
    if (/^\s?번(?!째|\s*(?:만|에\s*걸쳐))/u.test(after(n)) && rows.length && !rows.some((r) => numbers.some((m) => byId(r, m)) || Object.values(r.fields).some((v) => same(v, n.text)))
      && !values.some((v) => same(v, n.text)) && tables.some((t) => t.rows.some((r) => byId(r, n)))) return null;
    // `12번 로그인했다` beside the 12 a marker verified.
    if (/^\s?번(?!째)/u.test(after(n)) && claimed(n).length && !tables.some((t) => t.rows.some((r) => byId(r, n) && !rows.includes(r)))) return 'claim';
    if (labels.some(([from, to]) => n.index >= from && n.end <= to)) return 'part';
    // `1인당`, `1건당`, `two days from the 9th`.
    if (n.value === 1 && /^\s?(?:인|명|건|개|일|회|대|시간)당/u.test(after(n)) || /^(?:st|nd|rd|th)\b/i.test(after(n)) && [...values, ...ctx.cells].some((v) => /^\d{4}-\d{2}-\d{2}/.test(canon(v)) && Number(canon(v).slice(8, 10)) === n.value)) return 'part';
    const where = isPlace(n);
    // `790,000원(id 61)`: the id is the chosen row's.
    if (/(?:\bid|번호)\s*[:=]?\s*$/iu.test(leads(n)) && rows.length && rows.every((r) => 'id' in r.fields) && !rows.some((r) => same(r.fields.id, n.text) || /[가-힣]번호\s*[:=]?\s*$/u.test(leads(n)) && Object.values(r.fields).some((v) => same(v, n.text)))) return null;
    if (where !== 'place' && (claimed(n).length || groups.some((g) => is(n, g.v)))) return 'claim';
    // `구매방.txt 10행` where the row is line 9 of that file.
    if (where === 'line' && rows.length === 1 && rows[0].file && line.slice(0, n.index).trimEnd().replace(/[`*]+$/u, '').endsWith(rows[0].file.replaceAll('\\', '/').split('/').pop()) && rows[0].at !== n.value && rows[0].n !== n.value) return null;
    if (where && ofRow(n)) return 'place';
    if (where === 'place') return rows.length || counted.some((list) => list.length) ? (n.value >= 100 && !/^\s?번째/u.test(after(n)) && shownTo.seen(n) ? undefined : null) : 'seen';
    if (/^\s?(?:위|등(?!\s*\d))(?![가-힣]*(?:원|급))/u.test(after(n))) return rankHolds(n);
    if (ctx.conditions.some((c) => scaleOf(headerUnit(c.field)) > 1n && number(c.value) !== null && number(c.value) * Number(scaleOf(headerUnit(c.field))) === (n.scaled ?? n.value))) return 'named';
    if (values.some((v) => same(v, n.text) && n.scaled === null || cellIs(v, n) || number(v) !== null && near(shown, n, number(v)))) return 'named';
    if (isTally(n) && tallyHolds(n)) return 'count';
    if (inRow(n)) return 'row';
    if (values.some((v) => number(v) === null && part(v, n)) || rows.some((r) => inFields(r, (cell) => number(cell) === null && part(cell, n)))) return 'part';
    if (!isTally(n) && counted.some((list) => list.length === n.value)) return 'count';
    // What another column of the counted rows adds up to.
    if (Math.abs(n.scaled ?? n.value) >= 1000 && counted.some((list) => list.length > 1 && list.length <= 2000 && Object.keys(list[0].fields).some((f) => { const all = list.map((r) => decimal(r.fields[f])); return all.every(Boolean) && sameDecimal(sumDecimals(all), amount(n)); }))) return 'count';
    if (partOfCount(n) || [...sums, ...columnTotals].some((d) => is(n, asText(d))) || limitHolds(n)) return 'count';
    if (dated(n) && counted.some((list) => list.some((r) => inFields(r, (cell) => part(cell, n))))) return 'part';
    if (/^\s?진수/u.test(after(n))) return 'part';
    if (/^\s?(?:자리|글자|비트|-?(?:digits?|characters?|bits?)\b)/iu.test(after(n)) && (ctx.hexLengths.has(n.value) || [...lengths].some((l) => l === n.value || l * 4 === n.value))) return 'part';
    if (/^\s?(?:행|줄|lines?|rows?)/iu.test(after(n)) && READING.test(line)) return 'seen';
    return thresholdHolds(n) ?? undefined;
  };
  for (const n of numbers) kinds.set(n, kindOf(n));

  // --- what the line works out ---
  const calcs = calculations(shown, numbers.filter((n) => isPlace(n) !== 'place'));
  if (calcs.some((c) => c.holds === false) || numbers.some(backwards)) return { differs: true };
  // `2건(45%)`: a share in brackets after a figure is that figure's.
  const bracketed = (n) => { const m = numbers[numbers.indexOf(n) - 1]; return isPercent(n) && m && /^\s?[가-힣A-Za-z%]{0,8}\s?[(,]\s?(?:약\s?)?$/u.test(shown.slice(m.end, n.index)) && !isPercent(m) ? m : null; };
  // `차액은 500,000원 + 180,000원 − 50,000원으로 설명된다`: terms that come to a verified figure.
  for (const c of calcs) if (!c.result && c.total && claims.some((f) => sameDecimal(c.total, decimal(f.v)))) for (const n of c.terms) if (found(n) === undefined) kinds.set(n, 'worked');
  // A figure of another row, or one the conversation was shown.
  const elsewhere = (n) => (ctx.all ??= ctx.everyCell()).some((cell) => cellIs(cell, n, false) || part(cell, n));
  const others = new Set(numbers.filter((n) => found(n) === undefined && (elsewhere(n) || shownTo.seen(n))));
  const KNOWN = new Set(['claim', 'row', 'count', 'named', 'worked']);
  const settled = () => numbers.filter((n) => KNOWN.has(found(n))).map(amount);
  const base = () => dedupe([...claims.map((f) => decimal(f.v)), ...said.slice(0, 8).map(amount), ...groups.map((g) => decimal(g.v)), ...rows.slice(0, 8).flatMap((r) => Object.values(r.fields)).map(decimal), ...settled(), ...sums, ...columnTotals,
    ...[...wider, ...counted.map((list) => list.length)].map((v) => decimal(String(v))), groupTotal]).slice(0, 48);
  const gives = (n, list, more = []) => {
    const d = amount(n);
    if (d === null) return null;
    const percent = isPercent(n), eq = (x) => either(x, d) || near(shown, n, Number(x.digits) / 10 ** x.scale) || near(shown, n, -Number(x.digits) / 10 ** x.scale);
    const average = /평균|당|배|\b(?:average|mean|per|times|an?\s+(?:day|hour|week|month|person))\b/iu.test(line);
    const ratio = percent || (d.scale > 0 || n.scaled !== null ? !TALLY.test(after(n)) || average : size(d) >= 10 || average);
    // One more or less than a large figure is another figure, not that one and a stray 1.
    const slight = (a, b) => Math.min(size(a), size(b)) * 1000 < size(d);
    const rounds = (a, b) => b.digits !== 0n && (roundsTo(percent ? hundred(a) : a, b, d) || roundsTo(percent ? hundred(a) : a, negated(b), d) || near(shown, n, size(a) / size(b) * (percent ? 100 : 1)) || percent && n.approx && Math.abs(size(a) / size(b) * 100 - size(d)) <= n.grain);
    const holds = (a, b) => !slight(a, b) && (eq(sumDecimals([a, b])) || eq(minus(a, b))) || ratio && (rounds(a, b) || rounds(b, a)) || percent && [[a, b], [b, a]].some(([p, q]) => rounds(minus(p, q), q) || rounds(p, sumDecimals([p, q])));
    for (const a of list) for (const b of [...list, ...more]) if (a !== b && holds(a, b)) return [a, b];
    return null;
  };
  const derived = (n) => {
    const list = base(), d = amount(n), percent = isPercent(n), whose = bracketed(n);
    if (whose) return Boolean(amount(whose)) && (Boolean(gives(n, [amount(whose)], [...list, ...shownTo.facts])) || shareOfKin(n));
    if (gives(n, list)) return true;
    // With another row's figure that stands on the line: `1위(2,750,000원)보다 920,000원 적다`.
    if (d && (size(d) >= 100 || percent && d.scale > 0)) {
      const beside = [...others].filter((o) => o !== n && size(amount(o)) >= 100), pair = gives(n, [...list, ...beside.map(amount)]);
      if (pair) { for (const o of beside) if (pair.some((x) => sameDecimal(amount(o), x))) { others.delete(o); kinds.set(o, 'worked'); } return true; }
    }
    // A share of something another line of the report verified.
    if (percent && d.scale > 0 && shownTo.facts.length <= 400 && [...claims.map((f) => decimal(f.v)), ...groups.map((g) => decimal(g.v)), ...settled()].some((a) => a && a.digits !== 0n && shownTo.facts.some((b) => size(b) > size(a) && roundsTo(hundred(a), b, d)))) return true;
    if (d && [claims.map((f) => decimal(f.v)), settled()].some((set) => set.length >= 3 && set.every(Boolean) && sameDecimal(sumDecimals(set), d))) return true;
    if (shareOfKin(n)) return true;
    // Another row's figure of the same column, added or taken away.
    return facts.some((f) => { const own = ownOf(f); return own !== null && (f.r.tables ?? []).some((t) => t.rows.length <= 200 && t.rows.some((r) => { const cell = r === f.r.rows[0] ? null : decimal(r.fields[f.field]); return cell !== null && (either(minus(own, cell), d) || sameDecimal(sumDecimals([own, cell]), d)); })); });
  };
  const ownOf = (f) => (f.field && f.r.rows?.length === 1 ? decimal(f.r.rows[0].fields[f.field]) : null);
  // The column the chosen figure is a share of, or the rows of its own kind there.
  const shareOfKin = (n) => isPercent(n) && facts.some((f) => {
    const own = ownOf(f), row = f.r.rows?.[0];
    return own !== null && (f.r.tables ?? []).some((t) => {
      const list = t.rows.length <= 5000 ? t.rows : [];
      return [list, ...Object.entries(row.fields).filter(([, v]) => isName(text(v))).map(([c, v]) => list.filter((r) => text(r.fields[c]) === text(v)))].some((kin) => { const all = kin.map((r) => decimal(r.fields[f.field])); return all.length > 1 && all.every(Boolean) && sumDecimals(all).digits !== 0n && roundsTo(hundred(own), sumDecimals(all), amount(n)); });
    });
  });
  const allTold = () => claims.length > 1 && claims.every((f) => numbers.some((m) => is(m, f.v, f.unit)));
  // Several passes: a figure worked out may feed the next.
  for (let grew = true; grew;) {
    grew = false;
    for (const c of calcs.filter((x) => x.result)) {
      // Terms the conversation was shown that come to a verified figure (`1,265건(327 + 281 + …)`).
      if (found(c.result) === 'claim' && c.terms.every((n) => KNOWN.has(found(n)) || others.has(n))) for (const n of c.terms) if (!KNOWN.has(found(n))) { kinds.set(n, 'worked'); others.delete(n); grew = true; }
      const open = [c.result, ...c.terms].filter((n) => !KNOWN.has(found(n)) && !others.has(n));
      if ((open.length === 1 || !open.length) && c.terms.length + 1 - open.length >= 2) for (const n of [c.result, ...c.terms]) if (!KNOWN.has(found(n))) { kinds.set(n, 'worked'); others.delete(n); grew = true; }
    }
    for (const n of numbers) {
      if (found(n) !== undefined) continue;
      // A decimal point moved by the unit (`1.2억` told of 120,000,000 beside it).
      const moved = claims.some((f) => /[.]/.test(n.text) && (numbers.some((m) => is(m, f.v)) || spanned(line, f.v)) && decimal(f.v).scale === 0 && decimal(n.text)?.digits === decimal(f.v).digits);
      const converts = numbers.some((m) => m !== n && KNOWN.has(found(m)) && convertsTo(n, String(m.scaled ?? m.value), m.unit) === true);
      const product = /화소|픽셀|pixels?|MP\b/iu.test(after(n)) && [...ctx.cells, ...values].some((v) => { const m = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(text(v)); const p = m && m[1] * m[2]; return p && (p === (n.scaled ?? n.value) || Math.abs(p - (n.scaled ?? n.value)) <= n.grain / 2); });
      // `20kg 12포, 합계 240kg`.
      const times = /합계|총|모두|=|×|\btotal\b/iu.test(line) && numbers.some((a, i) => KNOWN.has(found(a)) && numbers.some((b, j) => i !== j && KNOWN.has(found(b)) && (a.scaled ?? a.value) * (b.scaled ?? b.value) === (n.scaled ?? n.value) && unitKey(n.unit ?? '') === unitKey((a.unit ? a : b).unit ?? '')));
      if (moved || converts || product || times || derived(n) && !(isTally(n) && counted.length && !allTold())) { kinds.set(n, 'worked'); others.delete(n); grew = true; }
    }
  }

  // --- the figures the markers verified and the line leaves out ---
  const terms = new Set(facts.flatMap((f) => (one(f.marker, 'of') ?? '').split(',')).map((id) => id.trim()).filter(Boolean));
  const tellsIt = (f) => numbers.some((n) => found(n) === 'claim' && (is(n, f.v, f.unit, differences(f)) || thresholdHolds(n) === 'claim')) || ctx.spans.has(f.r) || inWords(line, f.v) || number(f.v) === 1 && ONLY.test(line) || spanned(line, f.v);
  const worked = numbers.filter((n) => found(n) === 'worked');
  const pairGives = (n, a, b) => decimal(a) && decimal(b) && Boolean(gives(n, [decimal(a)], [decimal(b)]));
  // A ratio, a sum or a difference told instead of the figures it is of, one of them perhaps a fact of
  // another line (`-540,000원` = 1,390,000 − 1,930,000).
  const HALF = /절반|\bhalf\b/iu.test(line) ? [1n, 2n] : /두\s?배|\b(?:twice|double)\b/iu.test(line) ? [2n, 1n] : null;
  const inWorked = (f) => HALF && claims.some((g) => g !== f && decimal(g.v).scale === 0 && decimal(f.v).scale === 0 && (decimal(g.v).digits * HALF[1] === decimal(f.v).digits * HALF[0] || decimal(f.v).digits * HALF[1] === decimal(g.v).digits * HALF[0]))
    // `86%` of the row's own whole.
    || f.chooses && f.r.rows?.length === 1 && numbers.some((n) => isPercent(n) && Object.values(f.r.rows[0].fields).map(decimal).some((whole) => whole && whole.digits > 0n && (roundsTo(hundred(decimal(f.v)), whole, amount(n)) || n.approx && Math.abs(size(decimal(f.v)) / size(whole) * 100 - size(amount(n))) <= n.grain / 2)))
    // `12.5%` of a rate that is kept as 0.125.
    || f.chooses && !unitKey(f.unit ?? '') && Math.abs(number(f.v)) <= 1 && numbers.some((n) => isPercent(n) && roundsTo(hundred(decimal(f.v)), { digits: 1n, scale: 0 }, amount(n)) && (kinds.set(n, 'worked'), true))
    || numbers.some((n) => found(n) === 'worked' && isPercent(n) && columnTotals.some((whole) => whole.digits !== 0n && roundsTo(hundred(decimal(f.v)), whole, amount(n))))
    || numbers.some((n) => (found(n) === 'worked' || found(n) === undefined) && !isTally(n) && claims.some((g) => g !== f && pairGives(n, f.v, g.v)) && (kinds.set(n, 'worked'), true))
    || f.op === 'get' && claims.length > 1 && Math.abs(number(f.v)) >= 1000 && numbers.some((n) => { const d = amount(n); const hit = d && size(d) >= 1000 && shownTo.facts.some((b) => either(minus(decimal(f.v), b), d)); if (hit && !found(n)) kinds.set(n, 'worked'); return hit; });
  const untold = claims.filter((f) => !tellsIt(f) && !terms.has(one(f.marker, 'id'))).filter((f) => !inWorked(f));

  // --- numbers nothing accounts for ---
  // The verified figure with its sign turned, and no word that says so.
  if (untold.some((f) => numbers.some((n) => amount(n) && decimal(f.v).digits !== 0n && sameDecimal(amount(n), negated(decimal(f.v)))))) return { differs: true };
  // `세 배`, `비율 1:9`, `방 3곳` of rows from two files: said, and not worked out here.
  let turned = false, loose = /(?<![가-힣])(?:두|세|네|다섯|몇|여러)\s?배(?=$|[^가-힣]|[다이로의가])|비율(?:은|이)?\s*\d+\s?:\s?\d+/u.test(line)
    || claims.length < 2 && numbers.some((n) => /^\s?배/u.test(after(n)) && found(n) !== 'claim')
    || byFile.length > 0 && numbers.some((n) => /^\s?곳/u.test(after(n)) && /방|파일|문서|자료/u.test(line) && n.value !== byFile.length)
    || byFile.length > 0 && claims.length === 1 && numbers.length === 1 && byFile.filter((p) => p.file.length > 1 && wordIn(line, p.file)).length === 1;
  // An amount in the words a marker verified (`반환 신고액 4,852,000원`), and another of its kind here.
  const inProse = facts.flatMap((f) => [f.r.value, one(f.marker, 'has')]).filter((v) => v !== undefined && number(v) === null).flatMap((v) => lineValues(v).numbers).filter((m) => m.unit || m.counted);
  // `27만 5천 달러` of a message that says 원.
  if (inProse.some((m) => m.unit && numbers.some((n) => n.unit && (n.scaled ?? n.value) === (m.scaled ?? m.value) && unitKey(n.unit) !== unitKey(m.unit)) && !numbers.some((n) => (n.scaled ?? n.value) === (m.scaled ?? m.value) && unitKey(n.unit ?? '') === unitKey(m.unit)))) return { differs: true, unit: true };
  const replaces = (n) => { const alike = inProse.filter((m) => (m.unit && n.unit ? unitKey(m.unit) === unitKey(n.unit) : m.counted && isTally(n))); return alike.length > 0 && !alike.some((m) => numbers.some((o) => (o.scaled ?? o.value) === (m.scaled ?? m.value))); };
  // A figure of another row in a column whose chosen row's own figure the line does not write stands
  // in that figure's place (`3위 1008번 125,000원` where 1008's amount is 128,000).
  const written = (cell) => numbers.some((n) => cellIs(cell, n) || near(shown, n, number(cell))) || spanned(line, cell);
  const instead = (n) => tables.some((t) => {
    const chosen = rows.filter((r) => t.rows.includes(r));
    return chosen.length > 0 && t.rows.length <= 4000 && (t.header ?? []).some((h) => chosen.every((r) => number(r.fields[h]) !== null && !written(r.fields[h])) && t.rows.some((r) => !chosen.includes(r) && cellIs(r.fields[h], n)));
  });
  // A figure of another row the line names (`1002번 45,000원보다`).
  const ofNamed = (n) => tables.some((t) => t.rows.length <= 4000 && t.rows.some((r) => inFields(r, (cell) => cellIs(cell, n, false)) && Object.entries(r.fields).some(([c, v]) => !PROSE_COLUMN.test(c) && !rows.some((own) => text(own.fields[c]) === text(v)) && (isName(text(v)) || /^\d{2,}$/.test(text(v)) && !cellIs(v, n)) && wordIn(line, text(v)))));
  for (const n of numbers) {
    if (found(n)) { if (found(n) === 'seen') loose = true; continue; }
    if (found(n) === null) return { differs: true };
    if (/^\s?배/u.test(after(n)) || isTally(n) && counted.length || replaces(n)) return { differs: true };
    if (untold.length) return { differs: true, unknown: !others.has(n) };
    if (!dated(n) && !isLimit(shown, n) && instead(n)) return { differs: true };
    if (!others.has(n)) return { differs: true, unknown: true };
    // `4년째` of the row on line 4: a length of time is none of the days or months in the dates, and the
    // number of the line says nothing of the row.
    if (/^\s?(?:년|개월|주|일|시간|분|초)\s?(?:째|차|간|만에|동안)/u.test(after(n)) && rows.some((r) => r.n === n.value) && !shownTo.seen(n) && !(ctx.all ??= ctx.everyCell()).some((cell) => cellIs(cell, n, false))) turned = true;
    // A number of one or two digits stands somewhere in any output by chance.
    if (!ofNamed(n)) loose = true;
  }
  if (untold.length) {
    if (numbers.some((n) => ['row', 'count', 'worked'].includes(found(n)) && !dated(n) && !isLimit(shown, n))) return { differs: true };
    const words = countsInWords(line), tallies = untold.filter((f) => COUNTS.has(f.op) || f.op === 'get');
    if (tallies.length === untold.length && words.length && !words.some((w) => untold.some((f) => number(f.v) === w))) return { differs: true };
    if (untold.some((f) => COUNTS.has(f.op) && number(f.v) > 0) && NOTHING.test(line) && !ONLY.test(line) && !numbers.length && !words.length) return { differs: true };
    loose = true;
  }
  // As many times as the markers verified a figure the line gives it, unless it says so once for all
  // of them; where one is short, another marker's figure written twice stands in its place.
  if (claims.length > 1 && !EACH.test(line)) {
    const key = (f) => `${f.op}|${f.field}|${f.v}|${(f.r.rows ?? []).map((r) => r.n).join()}|${(f.r.tables ?? []).map((t) => tables.indexOf(t)).join()}`;
    const wanted = new Map();
    for (const f of [...new Map(claims.filter((f) => !terms.has(one(f.marker, 'id'))).map((f) => [key(f), f])).values()]) wanted.set(f.v, (wanted.get(f.v) ?? 0) + 1);
    const given = (v) => numbers.filter((n) => found(n) === 'claim' && sameDecimal(amount(n), decimal(v)));
    const short = [...wanted].some(([v, k]) => given(v).length > 0 && given(v).length < k), over = [...wanted].filter(([v, k]) => given(v).length > k);
    if (short && over.some(([v]) => isTally(given(v)[0]))) return { differs: true };
  }
  // `seq = 710` where the marker for `seq` verified 709.
  for (const f of claims) {
    const names = [f.field, ...(f.marker.fields.get('key') ?? []).map((v) => v.slice(v.indexOf(':') + 1))].filter(Boolean).map(columnKey);
    const given = [...line.matchAll(/`([^`=<>!\n]+?)\s*=\s*([-+]?[\d,]+(?:\.\d+)?)`/g)].filter((m) => names.includes(columnKey(m[1]))).map((m) => m[2]);
    const mine = claims.filter((o) => o.field === f.field).map((o) => o.v);
    const holds = (v) => (f.r.tables ?? []).some((t) => t.rows.some((r) => f.field && f.field !== 'value' && same(r.fields[f.field] ?? '', v)));
    if (given.length && (!given.some((v) => mine.some((value) => same(value, v))) || given.some((v) => !values.some((value) => same(value, v)) && !holds(v)))) return { differs: true };
  }

  // --- units ---
  const told = numbers.filter((n) => found(n) === 'claim');
  const wrongUnit = (n, f) => {
      const unit = unitKey(n.unit ?? '');
      if (COUNTS.has(f.op)) return Boolean(unit) && !['min', 'd', 'week', 'month'].includes(unit);
      if (f.op === 'ratio') return unit ? (unit === 'percent') !== (one(f.marker, 'unit') === '%') : n.counted;
      const own = [f.r.said, f.r.unit, f.guessed ? '' : f.unit].map((u) => unitKey(u ?? '')).filter(Boolean);
      if (!own.length) return false;
      const measured = /^(?:krw|usd|jpy|eur|cny|gbp|percent|celsius|ms|s$|b$|kb|mb|gb|kg|km)/.test(own[0]);
      if (!unit) return n.counted && measured && !/^\s?(?:번|회)/u.test(after(n));
      // `금액(천원)` 1,200 told as 120만 원.
      const plain = (u) => u.replace(/^krw-.*$/, 'krw');
      const rescaled = plain(own[0]) === plain(unit) && (n.scaled !== null || !sameDecimal(decimal(n.text), decimal(f.v)));
      return !own.includes(unit) && !rescaled && convertsTo(n, f.v, f.unit) !== true;
  };
  // `0원(확정 반환 0건)`: a figure of another unit may stand beside the one told in its own.
  const inUnit = (f) => told.some((n) => claimed(n).includes(f) && !wrongUnit(n, f));
  if (told.some((n) => { const mine = claimed(n); return mine.length > 0 && mine.every((f) => wrongUnit(n, f)) && !mine.every(inUnit); })) return { differs: true, unit: true };
  // A figure above zero called below it, or denied (`5건이 아니다`).
  for (const n of numbers.filter((m) => found(m) === 'claim')) {
    const positive = claimed(n).length > 0 && claimed(n).every((f) => number(f.v) > 0);
    if (positive && /(?:영하|마이너스)\s*$/u.test(leads(n))) return { differs: true };
    if (/^\s?(?:원|건|개|명|회|통|행|줄|%)?(?:이|가)?\s?(?:아니(?:다|며|고|었|라)|아닙니다|아님)/u.test(after(n)) && numbers.filter((m) => is(n, String(m.scaled ?? m.value))).length === 1) return { differs: true };
    if (positive && (/^\s?(?:원|달러)?(?:의)?\s?(?:적자|손실)/u.test(after(n)) && !/적자|손실|loss|deficit/iu.test(ctx.header ?? '') || /(?:은|는|이|가|[:=])\s*–\s$/u.test(leads(n)))) turned = true;
  }
  const passed = (l) => tables.some((t) => t.rows.some((r) => l.field in r.fields && same(r.fields[l.field], l.value)));
  // `단가(천원)>100` told as `10만 원을 넘는`.
  const limits = ctx.conditions.filter((c) => /^[<>]=?$/.test(c.op)).flatMap((c) => { const by = Number(scaleOf(headerUnit(c.field))); return by > 1 && number(c.value) !== null ? [c, { ...c, value: String(number(c.value) * by) }] : [c]; });
  if (otherLimit(shown, numbers.filter((n) => !['count', 'worked'].includes(found(n)) && !(found(n) === 'claim' && !limits.some((l) => is(n, l.value)))), limits, passed) || wrongSubtraction(shown, numbers)) return { differs: true };
  // One count, and a name or a day that only some of its rows hold: the line may speak of those alone.
  if (counted.length === 1 && facts.length === 1 && !groups.length && !['absence', 'join'].includes(facts[0].op)) {
    const list = counted[0].slice(0, 5000), tallies = numbers.filter((n) => found(n) === 'count' || found(n) === 'row');
    const own = new Set(values.map((v) => text(v))), listed = facts[0].op === 'distinct';
    const some = new Map();
    for (const r of list) for (const [c, cell] of Object.entries(r.fields)) { const v = text(cell), day = /^\d{4}-\d{2}-\d{2}/.test(canon(v)) ? canon(v).slice(0, 10) : null; if (!PROSE_COLUMN.test(c) && (day || isName(v) && !own.has(v))) some.set(day ?? v, (some.get(day ?? v) ?? new Set()).add(r)); }
    const partial = [...some].filter(([, held]) => held.size < list.length).map(([v]) => v).filter((v) => (/^\d{4}-/.test(v) ? ctx.told.some((s) => s.slice(0, 10) === v || s.slice(0, 5) === v.slice(5)) : wordIn(line, v)));
    // Each kind the rows take, all of them named, is a list of what was counted.
    if (partial.length && !listed && !tallies.length && partial.reduce((all, v) => new Set([...all, ...some.get(v)]), new Set()).size < list.length) loose = true;
  }
  return { loose: loose || turned, turned, kinds, parted, is, groups };
}
