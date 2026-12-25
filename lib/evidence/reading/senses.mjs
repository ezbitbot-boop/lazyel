// What a line says its verified figures are of (docs/evidence-markers.md §4.5). Every figure may stand in
// the evidence and the line still give it to another column, row, period, side of a limit or unit. Each
// check here needs a positive sign of that on the line itself (the heading of another column, the name of
// another row, a unit word that is not the stated one), never only the absence of a word. What is found is
// for a person: nothing here sends a line back.

import { BIGGEST, LESS, MORE, SMALLEST } from './line-figures.mjs';
import { columnKey, condition, one } from './markers.mjs';
import { PROSE_COLUMN, isName, placesOf } from './names.mjs';
import { monthSpan, otherPeriod } from './periods.mjs';
import { canon, decimal, lineValues, number, roundsTo, sameDecimal, sumDecimals, text, unitKey } from './values.mjs';

const ROWS_MAX = 5000;
const CHOOSES = new Set(['get', 'first', 'last', 'rank', 'min', 'max']);
const opOf = (f) => one(f.marker, 'op') ?? 'get';
const fieldOf = (f) => one(f.marker, 'field') ?? f.field ?? '';
const whereOf = (f) => (f.marker.fields.get('where') ?? []).map(condition).filter(Boolean);
const keysOf = (f) => (f.marker.fields.get('key') ?? []).map((k) => k.slice(0, k.indexOf(':')));
const conditionsOf = (f) => [...whereOf(f), ...(f.tables ?? []).flatMap((t) => (t.narrow ?? []).flatMap((n) => (n.conditions ?? []).map(condition))).filter(Boolean)];
const spanOf = (f) => monthSpan(conditionsOf(f));
export const spansOf = (results) => withOperands(results).map(spanOf).filter(Boolean);
// The facts of a line and those its `of=` markers are worked out from.
function withOperands(results) { return [...new Set(results.flatMap((r) => [r, ...(r.of ?? []), ...(r.addends ?? [])]))].filter((f) => f?.marker); }
// `재고(박스)`: the heading without what stands in brackets.
const heading = (name) => text(name).replace(/\s*[(（[][^()（）[\]]*[)）\]]\s*$/u, '');
const amount = (n) => decimal(String(n.scaled ?? n.text));
const is = (n, value) => { const a = amount(n), b = decimal(value ?? ''); return a !== null && b !== null && sameDecimal(a, b); };
const equal = (cell, value) => { const a = decimal(cell ?? ''), b = decimal(value ?? ''); return a !== null && b !== null && sameDecimal(a, b); };
const nextAfter = (numbers, at) => numbers.find((n) => n.index >= at);
const onlyRow = (f) => (CHOOSES.has(opOf(f)) && f.rows?.length === 1 ? f.rows[0] : null);
const onlyTable = (f) => (f.tables?.length === 1 && f.tables[0].rows.length <= ROWS_MAX ? f.tables[0] : null);

// --- another month, quarter or band ----------------------------------------------------------

const DATES_MAX = 300;
const datesOf = (f) => (spanOf(f) ? [] : (f.rows ?? []).flatMap((r) => Object.values(r.fields)).filter((v) => /^\d{4}\D/.test(v)));
function wrongPeriod(line, facts) {
  if (!/\d\s?(?:월|분기)/u.test(line)) return false;
  const all = withOperands(facts);
  // Without a bound on both sides the rows have to tell the months: all of them, or nothing is said.
  if (all.some((f) => !spanOf(f) && (f.rows ?? []).length > DATES_MAX)) return false;
  const words = all.flatMap((f) => [f.value ?? '', fieldOf(f), ...(f.names ?? []), ...conditionsOf(f).map((c) => c.value), ...(f.tables ?? []).flatMap((t) => [t.label ?? '', ...(t.header ?? [])]), ...(onlyRow(f) ? Object.values(onlyRow(f).fields) : [])]);
  return otherPeriod(line, all.map(spanOf).filter(Boolean), all.flatMap(datesOf), words);
}
// `50대` of `나이>=40` and `나이<50`: the bound that is left out names the next band.
function wrongBand(line, facts) {
  const ages = facts.flatMap(whereOf).filter((c) => /나이|연령|\bage\b/iu.test(c.field)), bands = [...line.matchAll(/(?<![\d.,])(\d{1,2}0)대(?!\s?(?:미만|이하|이전|까지))/gu)].map((m) => m[1]);
  return bands.length > 0 && !bands.some((b) => ages.some((c) => /^[>=]/.test(c.op) && equal(c.value, b))) && bands.some((b) => ages.some((c) => c.op === '<' && equal(c.value, b)));
}

// --- the other side of a limit ---------------------------------------------------------------

const LIMIT = /^\s?(?:[\p{L}%℃°/]{1,6}\s?)??(이상|이하|초과|미만)/u;
const TAKEN_OUT = /제외|빼|뺀|말고|아닌|않/u;
// `40세 미만` of `나이>=40`, or `근속 5년 이상` of `근속>=10`. Money, counts and scores are read in
// line-figures.mjs; here whatever word stands between the figure and the limit.
function wrongLimit(line, numbers, facts) {
  if (!/이상|이하|초과|미만/u.test(line) || TAKEN_OUT.test(line)) return false;
  const limits = facts.flatMap(conditionsOf).filter((c) => /^[<>]/.test(c.op) && number(c.value) !== null);
  if (!limits.length) return false;
  const said = numbers.flatMap((n) => {
    const word = LIMIT.exec(line.slice(n.end, n.end + 12))?.[1];
    if (!word) return [];
    const up = /이상|초과/u.test(word), after = line.slice(n.end, n.end + 12).trim(), x = n.scaled ?? n.value;
    // `나이>29` and `30세 이상` are one limit.
    const own = limits.filter((c) => is(n, c.value) || Number.isInteger(number(c.value)) && Math.abs(number(c.value) - x) === 1);
    if (own.length) return [{ n, wrong: own.every((c) => c.op.startsWith(up ? '<' : '>')) }];
    // Another figure for the same column, by its name right before it and in the unit of its heading.
    const lead = line.slice(Math.max(0, n.index - 24), n.index);
    return [{ n, wrong: limits.length === 1 && limits.every((c) => {
      const name = heading(c.field), unit = /[(（[]\s*([^()（）[\]]+?)\s*[)）\]]\s*$/u.exec(c.field)?.[1];
      return name.length > 1 && (!unit || n.scaled === null && after.startsWith(unit)) && lead.includes(name) && /^(?:이|가|은|는)?\s*$/u.test(lead.slice(lead.lastIndexOf(name) + name.length));
    }) }];
  });
  // Said rightly once, the other side of it may stand beside.
  return said.some((s) => s.wrong) && !said.some((s) => !s.wrong);
}
// `20년을 넘었다` of exactly 20.
const PASSED = /^\s?(?:[\p{L}%℃°]{1,4}?)??\s?(?:을|를|에|이)?\s?(?:조금|약간|살짝|훌쩍)?\s?(?:넘(?:는|었|어(?![가오갔왔졌]))|웃돌|밑돌|못\s?미[치친쳤칩]|미치지\s?못)/u;
function passedItself(line, numbers, facts) {
  if (facts.length !== 1 || !/넘|웃돌|밑돌|미치지|못\s?미/u.test(line) || number(facts[0].value) === null) return false;
  const mine = numbers.filter((n) => is(n, facts[0].value));
  return mine.length === 1 && !mine[0].approx && PASSED.test(line.slice(mine[0].end, mine[0].end + 20));
}

// --- all, and a part -------------------------------------------------------------------------

const EVERYONE = /전체|모든\s|전\s?직원|전\s?지점/u;
const TOTALS = new Set(['count', 'sum', 'avg', 'min', 'max', 'distinct']);
// `전체 급여 합계` of a marker with `where="부서=영업"`, where neither the line nor what it stands under
// names 영업. A value in another script may be told in translation.
function partForAll(line, facts, { whole, above }) {
  if (!whole || !EVERYONE.test(line) || /중|가운데/u.test(line)) return false;
  return facts.some((f) => {
    const named = TOTALS.has(opOf(f)) ? whereOf(f).filter((c) => c.op === '=' && /^[가-힣][가-힣\d ]+$/u.test(text(c.value))) : [];
    return named.length > 0 && whereOf(f).every((c) => { const v = text(c.value); return !line.includes(v) && !above.includes(v) && !(v.length > 2 && line.includes(v.slice(0, 2))); });
  });
}

// --- another column, another row -------------------------------------------------------------

const NUMBERS_ROWS = /^(?:id|seq|no|num|row|line|번호|순번|행)$/i;
// What may stand between a heading and its own figure.
const CALLED = /^(?:은|는|이|가|도|량은?|액은?)?\s*(?:(?:합계|총액|총합|총량|평균|최고|최대|최저|최소)(?:은|는|이|가)?\s*)?(?:[:：=]\s*|총\s*|모두\s*|약\s*)?$/u;
function columnFigure(f, column, op) {
  const all = f.rows.map((r) => decimal(r.fields[column] ?? ''));
  if (!all.length || !all.every(Boolean)) return null;
  return op === 'get' ? all[0] : sumDecimals(all);
}
// `출고 40개` of a marker on 재고, in a table whose 출고 is 80.
function otherColumn(line, numbers, facts) {
  return facts.some((f) => {
    const op = opOf(f), table = onlyTable(f), own = heading(fieldOf(f));
    if (!['get', 'sum'].includes(op) || op === 'get' && f.rows?.length !== 1 || !table || !own || number(f.value) === null || line.includes(own)) return false;
    const used = new Set([...keysOf(f), ...whereOf(f).map((c) => c.field)].map(columnKey));
    return (table.header ?? []).some((column) => {
      const name = heading(column);
      if (name.length < 2 || name === own || !line.includes(name) || used.has(columnKey(column)) || PROSE_COLUMN.test(column) || NUMBERS_ROWS.test(name)) return false;
      return placesOf(line, name).some((at) => {
        const n = nextAfter(numbers, at + name.length);
        if (!n || !is(n, f.value) || !CALLED.test(line.slice(at + name.length, n.index)) || facts.some((o) => o !== f && fieldOf(o) === column && is(n, o.value))) return false;
        const theirs = columnFigure(f, column, op);
        return theirs !== null && !is(n, `${theirs.digits < 0n ? '-' : ''}${plainOf(theirs)}`);
      });
    });
  });
}
const plainOf = (d) => { const s = String(d.digits < 0n ? -d.digits : d.digits).padStart(d.scale + 1, '0'); return d.scale ? `${s.slice(0, -d.scale)}.${s.slice(-d.scale)}` : s; };

const OF_ROW = /^(?:은|는|이|가|의|도|에서|에는|에)?\s*(?:은|는|이|가)?\s*[:：(=]?\s*$/u;
// `장갑 40박스, 마스크 40박스` of a marker on 장갑, where 마스크 has 90: the figure given to a second row.
function otherRow(line, numbers, facts) {
  return facts.some((f) => {
    const row = opOf(f) === 'get' ? onlyRow(f) : null, table = onlyTable(f), field = fieldOf(f);
    if (!row || !table || number(f.value) === null || !numbers.some((n) => is(n, f.value))) return false;
    return keysOf(f).some((column) => {
      const own = text(row.fields[column] ?? '');
      if (!isName(own) || !line.includes(own)) return false;
      const others = [...columnSet(table, column)].filter((v) => v.length > 1 && v !== own && line.includes(v) && !own.includes(v) && !v.includes(own));
      if (!others.length || others.length > 20) return false;
      const named = table.rows.filter((r) => others.includes(text(r.fields[column] ?? '')));
      return named.some((r) => {
        const v = text(r.fields[column]), alike = named.filter((o) => text(o.fields[column]) === v);
        if (!isName(v) || decimal(r.fields[field] ?? '') === null || alike.some((o) => Object.values(o.fields).some((c) => equal(c, f.value))) || facts.some((o) => o !== f && o.rows?.some((x) => alike.includes(x)))) return false;
        return placesOf(line, v).some((at) => {
          const n = nextAfter(numbers, at + v.length);
          if (!n || !is(n, f.value)) return false;
          const between = line.slice(at + v.length, n.index);
          // `장갑과 마스크는 각각 40박스`, with no second figure after it.
          return OF_ROW.test(between.replace(heading(field), '')) || /(?:각각|똑같이)\s*$/u.test(between) && line.lastIndexOf(own, n.index) >= 0 && numbers.at(-1) === n;
        });
      });
    });
  });
}

// An address, a telephone or an account number: a name without a letter.
const DIGIT_NAME = /(?<![\p{L}\d.-])\d{1,4}(?:[.-]\d{1,6}){2,}(?!\d|[.-]\d)/gu;
const DATE_LIKE = /^(?:(?:19|20)\d{2}|\d{2})[.-]\d{1,2}[.-]\d{1,2}$/;
const COLUMN_SETS = new WeakMap();
function columnSet(table, column) {
  let sets = COLUMN_SETS.get(table);
  if (!sets) COLUMN_SETS.set(table, sets = new Map());
  if (!sets.has(column)) sets.set(column, new Set(table.rows.map((r) => text(r.fields[column] ?? ''))));
  return sets.get(column);
}
function otherDigitName(line, facts) {
  const written = [...line.matchAll(DIGIT_NAME)].map((m) => m[0]).filter((v) => !DATE_LIKE.test(v));
  if (!written.length) return false;
  const chosen = facts.map(onlyRow).filter(Boolean), cells = new Set(chosen.flatMap((r) => Object.values(r.fields)).map(text));
  return facts.some((f) => {
    const row = onlyRow(f), table = f.tables?.length === 1 ? f.tables[0] : null;
    if (!row || !table) return false;
    return Object.entries(row.fields).some(([column, cell]) => {
      const own = text(cell);
      return own.match(DIGIT_NAME)?.[0] === own && !DATE_LIKE.test(own) && !line.includes(own) && written.some((w) => !cells.has(w) && columnSet(table, column).has(w));
    });
  });
}
// `lee는 5회` of the row of `kim` in what `uniq -c` printed: its one column of names is called `value`.
function otherTally(line, facts) {
  return facts.some((f) => {
    const row = onlyRow(f), table = onlyTable(f);
    if (!row || table?.kind !== 'count' || !table.header?.includes('value')) return false;
    const own = text(row.fields.value ?? '');
    return isName(own) && !line.includes(own) && table.rows.some((r) => r !== row && isName(text(r.fields.value ?? '')) && line.includes(text(r.fields.value)) && placesOf(line, text(r.fields.value)).length > 0);
  });
}
// `급여가 가장 낮은` of the first by 급여 from the top.
function otherEnd(line, facts) {
  if (facts.filter((f) => ['first', 'last', 'min', 'max'].includes(opOf(f))).length !== 1) return false;
  return facts.some((f) => {
    const op = opOf(f), by = one(f.marker, 'by') ?? '', name = heading(by);
    if (!['first', 'last'].includes(op) || name.length < 2 || !line.includes(name) || number(f.rows?.[0]?.fields[by] ?? '') === null) return false;
    const top = (op === 'first') === (one(f.marker, 'order') === 'desc');
    return top ? SMALLEST.test(line) && !BIGGEST.test(line) : BIGGEST.test(line) && !SMALLEST.test(line);
  });
}

// `박서연보다 짧다`, `higher than Kim`: 1 where the word that compares says more, -1 less, 0 where it is not
// read. What may stand between the two is an adverb, a figure with its unit, the row's own name or the column's.
const MORE_WORD = new RegExp(`^(?:${MORE.source}|길[다고며었어]|긴|무겁|무거|비싸|비쌌|많|longer\\b)`, 'iu');
const LESS_WORD = new RegExp(`^(?:${LESS.source}|적[습게으]|짧|가볍|가벼|싸[다고며]|쌌|shorter\\b)`, 'iu');
const BETWEEN = /^(?:(?:적어도|최소한?|최대|약간|약|더욱|더|훨씬|조금|크게|다소|꽤|많이|무려|오히려|줄곧|늘(?=\s)|큰\s?폭으로|상당히|현저히|월등히|[\d,.]+\s?[천백십만억]*\s?[\p{L}%]{0,4}(?=\s))\s*){0,3}(\p{L}+)(\s*(?:않|못|아니))?/u;
function wayFrom(line, at, name, own, measure) {
  const after = line.slice(at + name.length, at + name.length + 60), than = /^\s?(?:씨|님)?\s?보다(?:는|도)?\s+/u.exec(after);
  let word;
  if (than) {
    let rest = after.slice(than[0].length);
    for (const known of [own, measure]) if (known && rest.startsWith(known)) rest = rest.slice(known.length).replace(/^(?:은|는|이|가|의|도)?\s+/u, '');
    const m = BETWEEN.exec(rest);
    if (!m || m[2] || /지(?:는|도)?$/u.test(m[1]) || /^작(?:년|업|성)/u.test(m[1])) return 0;
    [, word] = m;
  } else {
    const m = /(\bnot\s+)?\b([A-Za-z]+)\s+than\s+$/iu.exec(line.slice(Math.max(0, at - 40), at));
    if (!m || m[1]) return 0;
    [, , word] = m;
  }
  return MORE_WORD.test(word) ? 1 : LESS_WORD.test(word) ? -1 : 0;
}
// `이도윤의 근속은 20년으로 박서연보다 짧다` where 박서연 has 12. Only where one other row is named, and no other
// column of figures that the comparison might be of. The first of a ranking has the smallest number.
function otherWay(line, numbers, facts) {
  if (!/보다|\bthan\b/iu.test(line)) return false;
  return facts.some((f) => {
    const row = opOf(f) === 'get' ? onlyRow(f) : null, table = onlyTable(f), field = fieldOf(f), mine = row ? number(row.fields[field] ?? '') : null;
    if (!table || mine === null || mine < 0 || /순위|등수|등급|\brank|\bgrade/iu.test(field)) return false;
    if (!line.includes(heading(field)) && !numbers.some((n) => is(n, f.value))) return false;
    const header = table.header ?? [], keys = keysOf(f);
    if (header.some((h) => h !== field && heading(h).length > 1 && !heading(field).includes(heading(h)) && line.includes(heading(h)) && number(row.fields[h] ?? '') !== null)) return false;
    return header.some((column) => {
      const own = text(row.fields[column] ?? '');
      if (column === field || !isName(own) || !line.includes(own) || !keys.includes(column) && columnSet(table, column).size !== table.rows.length) return false;
      const named = [...columnSet(table, column)].filter((v) => v.length > 1 && v !== own && line.includes(v) && placesOf(line, v).length > 0);
      if (named.length !== 1 || !isName(named[0])) return false;
      const [name] = named, rows = table.rows.filter((r) => text(r.fields[column] ?? '') === name), theirs = rows.length === 1 ? number(rows[0].fields[field] ?? '') : null;
      if (theirs === null || theirs < 0) return false;
      return placesOf(line, name).some((at) => { const way = wayFrom(line, at, name, own, heading(field)); return way > 0 ? mine <= theirs : way < 0 && mine >= theirs; });
    });
  });
}

// --- another unit ----------------------------------------------------------------------------

const unitText = (u) => text(u).normalize('NFKC').replace(/\s+/g, '').replace(/µ/g, 'μ').toLowerCase();
const LATIN_UNIT = /^(?:[munpkdcμ]?(?:l|g|mol|eq|iu|pa|hz|wh|cal)|mm|cm|km|m|bpm|rpm|mmhg|ppm|ppb|cc|m2|m3|km2|cm2|ha)(?:\/(?:[munpkdcμ]?(?:l|g|mol)|min|h|hr|s|day|d|m2))?$/;
const HELD = [/^(?:박스|상자)/u, /^세트/u, /^(?:팔레트|파레트)/u, /^(?:묶음|다발)/u, /^켤레/u, /^포대/u], PIECES = /^(?:개(?!월|소)|낱개|장(?!\p{L}{2})|매|병|캔|자루|권|벌)/u;
const AREAS = [/^평(?!균|일|가|소|점)/u, /^(?:㎡|m²|m2|제곱미터)/iu];
const indexIn = (list, word) => list.findIndex((re) => re.test(word));
// Whether the word right after the figure is a unit, and another than the stated one. Only units both
// sides of which are known here: a word that may be no unit says nothing.
export function otherUnitWord(stated, after) {
  const own = unitText(stated), latin = /^\s?([A-Za-zμµ][A-Za-zμµ²³\d]*(?:\/[A-Za-zμµ²³\d]+)?)/u.exec(after)?.[1], word = after.replace(/^\s/, '');
  if (latin && LATIN_UNIT.test(own)) { const said = unitText(latin); return LATIN_UNIT.test(said) && said !== own && !own.startsWith(said) && !(unitKey(own) && unitKey(own) === unitKey(said)); }
  const area = indexIn(AREAS, own);
  if (area >= 0) return indexIn(AREAS, word) >= 0 && indexIn(AREAS, word) !== area;
  const held = indexIn(HELD, own), other = indexIn(HELD, word);
  return held >= 0 ? other >= 0 && other !== held || other < 0 && PIECES.test(word) : PIECES.test(own) && other >= 0;
}
function otherUnit(line, numbers, facts) {
  return facts.some((f) => {
    const stated = [f.unit, f.said].filter(Boolean);
    if (!stated.length || number(f.value) === null || opOf(f) === 'count') return false;
    const mine = numbers.filter((n) => is(n, f.value) && n.scaled === null);
    return mine.length > 0 && mine.every((n) => stated.every((u) => !line.includes(text(u)) && otherUnitWord(u, line.slice(n.end, n.end + 16))));
  });
}

// --- change ----------------------------------------------------------------------------------

const ROSE = /증가|늘(?!\s?푸)|올랐|오른|올라|상승|커졌|많아졌/u, FELL = /감소|줄(?:었|어|고|며)|내렸|내려|하락|떨어|작아졌|적어졌/u;
const COUNTED = '(?:천\\s?원|만\\s?원|억\\s?원|원|건|개|명|회|점|대|박스|%p|%|도|℃|kg|g|시간|분|초|일)?';
const FROM = new RegExp(`^\\s?(${COUNTED})\\s?에서\\s[^\\d.;]{0,20}$`, 'u'), TO = new RegExp(`^\\s?(${COUNTED})\\s?(?:으)?로\\s([^.,;]{0,20})`, 'u');
// `90건에서 120건으로 30건 감소했다`.
function wrongWay(line, numbers) {
  if (!/에서/u.test(line) || !ROSE.test(line) && !FELL.test(line)) return false;
  return numbers.some((a, k) => {
    const b = numbers[k + 1], from = b && FROM.exec(line.slice(a.end, b.index)), to = from && TO.exec(line.slice(b.end));
    if (!to || from[1] && from[1] !== to[1]) return false;
    const x = a.scaled ?? a.value, y = b.scaled ?? b.value, up = ROSE.test(to[2]), down = FELL.test(to[2]);
    return up !== down && (up ? x > y : x < y);
  });
}
const GROWN = /^\s?(?:%|퍼센트)\s?(?:가량|정도|나)?\s?(?:더\s?)?(?:증가|감소|늘|줄|상승|하락|성장|많|적(?!용|립|중)|높|낮|크[다게]|작[다게]|more\b|less\b|higher\b|lower\b|increase|decrease|growth\b)/iu;
// `133.3% 증가` where 133.3% is what one is of the other, and `3.2% 높다` where two percentages lie 3.2
// points apart.
function notGrowth(line, numbers, facts) {
  if (!/%|퍼센트/u.test(line)) return false;
  return facts.some((f) => {
    const op = opOf(f);
    if (op === 'ratio' ? one(f.marker, 'unit') !== '%' || f.of?.[0] && (opOf(f.of[0]) === 'diff' || /diff|delta|change|growth|증감|차이|차액|증가|감소/iu.test(fieldOf(f.of[0]))) : op !== 'diff' || f.unit !== '%p') return false;
    const mine = numbers.filter((n) => is(n, f.value));
    return mine.length > 0 && mine.every((n) => GROWN.test(line.slice(n.end, n.end + 16)));
  });
}

// --- what was counted ------------------------------------------------------------------------

const MEDIAN = /중앙값|중위(?:값|수)|최빈값|\bmedian\b/iu, MEAN = /평균|합계|총액|총합|\b(?:average|mean|total|sum)\b/iu;
const PERSON = /^(?:이름|성명|고객(?:명)?|사용자|회원(?:명)?|직원(?:명)?|신청자|응답자|방문자|참석자|환자(?:명)?|학생(?:명)?|user(?:[_ ]?name)?|customer(?:[_ ]?name)?|name|member|employee)$/i;
const PERSON_ID = /^(?:사번|학번|회원\s?번호|고객\s?번호|환자\s?번호|이메일|e-?mail|연락처|전화(?:번호)?|휴대폰|user_?id|customer_?id|member_?id|employee_?id)$/i;
const NO_REPEATS = /중복\s*(?:없이|(?:을|를|은)?\s*(?:제외|제하|빼|걸러))|순\s?방문자/u;
// `방문자는 5명` of five rows in which one name stands twice, or `중복 없이 5명` where every column repeats.
function rowsForPeople(line, numbers, facts) {
  const people = numbers.filter((n) => /^\s?(?:명|people\b|persons\b|users\b|customers\b)/iu.test(line.slice(n.end))), unique = NO_REPEATS.test(line);
  if (!people.length && !unique) return false;
  return facts.some((f) => {
    const rows = f.rows ?? [];
    if (opOf(f) !== 'count' || rows.length < 2 || rows.length > 2000 || (f.tables ?? []).some((t) => (t.narrow ?? []).some((n) => ['unique', 'distinct'].includes(n.kind)))) return false;
    const columns = Object.keys(rows[0].fields), repeats = (column) => new Set(rows.map((r) => text(r.fields[column] ?? ''))).size < rows.length;
    if (unique && columns.every(repeats)) return true;
    if (!people.some((n) => is(n, f.value)) || columns.some((c) => PERSON_ID.test(c) && !repeats(c))) return false;
    const names = columns.filter((c) => PERSON.test(heading(c)));
    return names.length === 1 && repeats(names[0]);
  });
}
const HEADING_ROW = /머리글|머리\s?행|헤더|제목\s?행|\bheader|줄|\d\s?행|\b(?:lines?|rows?)\b/iu;
// `직원은 7명` of `wc -l staff.csv`, a file that was read and holds six records under its heading.
function headingCounted(line, numbers, facts, { recordsOf }) {
  if (HEADING_ROW.test(line)) return false;
  return facts.some((f) => {
    const file = f.tables?.[0]?.unit === 'lines' && /^(?:count|lines)$/.test(fieldOf(f)) ? text(onlyRow(f)?.fields.file ?? '') : '';
    return /\.(?:csv|tsv)$/i.test(file) && numbers.some((n) => is(n, f.value) && /^\s?(?:명|건|개|곳|종|people\b|records?\b|entries\b|orders?\b|employees\b)/iu.test(line.slice(n.end))) && recordsOf(file) === number(f.value) - 1;
  });
}
const FOLDERS_TOO = /항목|폴더\s?(?:와|까지|포함|\d)|디렉터리\s?(?:와|까지|포함|\d)|\b(?:entries|items|folders|directories)\b/iu;
// A folder counted as a file, or the `total` line of `ls -l DIR | wc -l`.
function folderCounted(line, facts) {
  if (!/파일|\bfiles?\b/iu.test(line) || FOLDERS_TOO.test(line)) return false;
  return facts.some((f) => f.tables?.[0]?.withTotal && !/줄|\blines?\b/iu.test(line)
    || opOf(f) === 'count' && f.tables?.every((t) => t.kind === 'ls') && (f.rows ?? []).length <= ROWS_MAX && f.rows.some((r) => /^(?:d|<DIR>)/i.test(r.fields.mode ?? r.fields.Mode ?? '')));
}
const COUNTER = /^\s?(개|건|명|회|곳|대|장)/u;
// `2창고 … 불량은 2개`: the only 2 there is stands in the name.
function digitOfName(line, numbers, facts) {
  return facts.some((f) => {
    const row = onlyRow(f), table = onlyTable(f);
    if (!row || !table) return false;
    const names = Object.entries(row.fields).filter(([column, cell]) => !PROSE_COLUMN.test(column) && /\d/.test(cell) && isName(text(cell)) && line.includes(text(cell))).map(([, cell]) => text(cell));
    if (!names.length) return false;
    const spans = names.flatMap((name) => placesOf(line, name).map((at) => [at, at + name.length]));
    return numbers.some((n) => {
      const counter = COUNTER.exec(line.slice(n.end))?.[1], d = amount(n);
      if (!counter || !d || n.scaled !== null || spans.some(([from, to]) => n.index >= from && n.end <= to)) return false;
      const holder = names.find((name) => [...name.matchAll(/\d+/g)].some((m) => Number(m[0]) === n.value && !name.slice(m.index + m[0].length).startsWith(counter)));
      if (!holder || facts.some((o) => equal(o.value, n.text) || (o.rows ?? []).length === n.value || whereOf(o).some((c) => equal(c.value, n.text))) || n.value === table.rows.length) return false;
      const own = decimal(row.fields[fieldOf(f)] ?? '');
      return !table.rows.some((r) => Object.values(r.fields).some((c) => equal(c, n.text)) || own && Math.abs(Number(r.fields[fieldOf(f)]) - number(f.value)) === n.value);
    });
  });
}
// A small number that is only the number of the chosen row's line (`4년째` of the row on line 4).
export function onlyLineNumber(visible, results) {
  const line = visible.replace(/[`*]/g, ' ');
  return lineValues(line).numbers.some((n) => results.some((f) => onlyRow(f)?.n === n.value) && /^\s?(?:년|개월|주|일|시간|분|초|개|건|명|회|곳|대|%)/u.test(line.slice(n.end)));
}

// `4원` beside the verified 0 of the row `seq=4`, `3건` of the row on line 3: the figure is the number of the row
// and of nothing else there. Not where the row's other cells hold it, it is worked out from them or from what the
// line writes beside it, or some output says it with its unit.
export const ROW_ID = /^(?:id|seq|no\.?|num|row|line|번호|순번|연번|행|줄|.*[_\s](?:id|seq|no)|.*번호)$/iu;
const MEASURED = /^\s?(원|달러|엔|유로|위안|건|개|명|회|곳|통|장|대|박스|%|℃|도|kg|km|KRW|USD|EUR|JPY)(?![A-Za-z])/u;
function numberOfRow(line, numbers, facts, { seenText }) {
  const rows = facts.flatMap((f) => (CHOOSES.has(opOf(f)) ? f.rows ?? [] : []));
  if (!rows.length || rows.length > 50) return false;
  const cells = rows.flatMap((r) => Object.entries(r.fields)), ids = [...rows.map((r) => String(r.n)), ...cells.filter(([c]) => ROW_ID.test(c)).map(([, v]) => v)];
  const chosen = new Set(facts.map(fieldOf)), held = [...facts.map((f) => f.value), ...cells.filter(([c]) => chosen.has(c) || !ROW_ID.test(c)).map(([, v]) => v)];
  // `사본 4개 파일 크기는 …` with a figure for each of them, and for one more.
  const counts = rows.length > 1 ? Array.from({ length: rows.length - 1 }, (_, k) => k + 2) : [];
  counts.push(...facts.flatMap((f) => [...(CHOOSES.has(opOf(f)) ? [] : [(f.rows ?? []).length]), ...(f.tables ?? []).map((t) => t.rows.length)]));
  return numbers.some((n) => {
    const [, unit] = MEASURED.exec(line.slice(n.index + n.text.length)) ?? [];
    if (!unit || n.scaled !== null || !ids.some((v) => is(n, v)) || held.some((v) => is(n, v))) return false;
    // In the words of the row, and not in its dates.
    if (held.some((v) => number(v ?? '') === null && !/\d{4}-\d{2}|\d:\d{2}/.test(canon(v)) && lineValues(text(v)).numbers.some((m) => m.value === n.value))) return false;
    if (/^(?:건|개|명|회|곳|통|장|대)$/u.test(unit) && counts.includes(n.value)) return false;
    const besides = numbers.filter((m) => m !== n && MEASURED.test(line.slice(m.index + m.text.length)) && !is(m, n.text)).map(amount);
    const parts = [...held.map((v) => decimal(v ?? '')), ...besides].filter((d) => d && d.digits !== 0n).slice(0, 48), d = amount(n);
    if (parts.some((a, i) => parts.some((b, k) => i !== k && (sameDecimal(sumDecimals([a, b]), d) || sameDecimal(a, sumDecimals([b, d])) || (unit === '%' || d.scale > 0) && roundsTo(unit === '%' ? { digits: a.digits * 100n, scale: a.scale } : a, b, d))))) return false;
    return !seenText(new RegExp(`(?<![\\d.,-])${n.text.replace(/[.+]/g, '\\$&')}\\s?${unit}`, 'u'));
  });
}

// --- times -----------------------------------------------------------------------------------

// `14:05:37` of a record that says 14:05, where nothing else the conversation was shown has the seconds.
function addedSeconds(line, facts, { seenText }) {
  return facts.some((f) => {
    const cell = canon(onlyRow(f)?.fields[fieldOf(f)] ?? ''), clock = /(?:^|\s)(\d{2}):(\d{2})$/.exec(cell);
    if (!clock) return false;
    const m = new RegExp(`(?<!\\d|:)0?${Number(clock[1])}:${clock[2]}:(\\d{2})(?!\\d)`).exec(line);
    return Boolean(m) && m[1] !== '00' && !seenText(new RegExp(`(?<!\\d)${clock[1]}:${clock[2]}:${m[1]}(?!\\d)`));
  });
}
// The time a file was last opened, told as the time it was made.
function openedForMade(line, facts) {
  return /생성|작성|촬영|\bcreat|\btaken\b/iu.test(line) && !/접근|열람|열어|\baccess|\bopened\b/iu.test(line)
    && facts.some((f) => f.tables?.every((t) => t.kind === 'keyed') && /\baccess date|\binode change|^last access/i.test(onlyRow(f)?.fields.name ?? ''));
}

const CHECKS = [
  [(c) => wrongPeriod(c.line, c.facts), '줄에 적힌 월·분기가 표지가 센 기간과 다름'],
  [(c) => wrongBand(c.line, c.facts), '줄에 적힌 연령대가 표지의 조건과 다름'],
  [(c) => wrongLimit(c.line, c.numbers, c.facts), '줄에 적힌 이상·미만이 표지의 조건과 다름'],
  [(c) => passedItself(c.line, c.numbers, c.facts), '값이 적힌 기준과 같은데 넘거나 못 미친다고 적음'],
  [(c) => partForAll(c.line, c.facts, c), '표지는 조건으로 고른 일부만 셈함'],
  [(c) => otherColumn(c.line, c.numbers, c.facts), '적힌 열의 값이 표지가 고른 열과 다름'],
  [(c) => otherRow(c.line, c.numbers, c.facts), '함께 적은 다른 행의 값이 근거와 다름'],
  [(c) => otherDigitName(c.line, c.facts) || otherTally(c.line, c.facts), '적힌 이름·번호가 고른 행이 아닌 다른 행에 있음'],
  [(c) => otherEnd(c.line, c.facts), '가장 큰 것과 가장 작은 것이 표지와 반대임'],
  [(c) => otherWay(c.line, c.numbers, c.facts), '다른 행보다 크다·작다는 말이 두 값과 반대임'],
  [(c) => otherUnit(c.line, c.numbers, c.facts), '수에 붙은 단위가 근거의 단위와 다름'],
  [(c) => wrongWay(c.line, c.numbers), '적힌 두 값과 늘고 준 방향이 맞지 않음'],
  [(c) => notGrowth(c.line, c.numbers, c.facts), '비율이나 %p 차이를 증감률로 적음'],
  [(c) => facts1(c.facts, ['avg', 'sum']) && MEDIAN.test(c.line) && !MEAN.test(c.line), '평균·합계를 중앙값으로 적음'],
  [(c) => rowsForPeople(c.line, c.numbers, c.facts), '행 수에 같은 이름이 거듭 들어 있음'],
  [(c) => headingCounted(c.line, c.numbers, c.facts, c), '파일의 줄 수에 머리글이 들어 있음'],
  [(c) => folderCounted(c.line, c.facts), '파일 수에 폴더나 total 줄이 들어 있음'],
  [(c) => digitOfName(c.line, c.numbers, c.facts), '적힌 수는 이름에 든 숫자뿐임'],
  [(c) => numberOfRow(c.line, c.numbers, c.facts, c), '적힌 수의 근거가 행 번호뿐임'],
  [(c) => addedSeconds(c.line, c.facts, c), '근거에 없는 초를 적음'],
  [(c) => openedForMade(c.line, c.facts), '파일을 연 시각을 만든 시각으로 적음'],
];
const facts1 = (facts, ops) => facts.length === 1 && ops.includes(opOf(facts[0]));

// The first thing the line says otherwise than its markers' evidence, in a few words, or null. `context`:
// `whole` (the line speaks for all), `above` (the headings and items it stands under), `recordsOf(file)`
// (how many records a CSV file that was read holds) and `seenText(re)`.
export function saidOtherwise(visible, facts, context) {
  if (visible.length > 4096 || !facts.length) return null;
  const line = visible.replace(/\*\*|__/g, '').replace(/`/g, ' '), { numbers } = lineValues(line);
  const c = { ...context, line, numbers, facts };
  return CHECKS.find(([check]) => check(c))?.[1] ?? null;
}
