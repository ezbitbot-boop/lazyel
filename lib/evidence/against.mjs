// A line held against the markers it carries itself: two rows' figures changed places, a row named by
// another number or code than its marker chose, the opposite of what a comparison found. Each of these
// is wrong whatever else the line says; where a line can be read another way nothing is returned.
// Returns { gap, block } or null. `facts` are results of check.mjs (`marker`, `value`, `rows`, `of`, …).

import { one } from './reading/markers.mjs';
import { PROSE_COLUMN, placesOf } from './reading/names.mjs';
import { ROW_ID } from './reading/senses.mjs';
import { canon, decimal, isFigure, lineValues, number, roundsTo, same, sameDecimal, sumDecimals, text, unitKey } from './values.mjs';

const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PICKS = new Set(['get', 'first', 'last', 'rank', 'min', 'max']);
const opOf = (fact) => one(fact.marker, 'op') ?? 'get';
const pickOf = (fact) => (PICKS.has(opOf(fact)) && fact.rows?.length === 1 ? fact.rows[0] : null);
const isStamp = (value) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(canon(value));
// `건`, `줄`, … count things; money and sizes are amounts. Null where a figure has neither.
const unitOf = (n) => (n.counted ? 'count' : n.unit ? unitKey(n.unit) : null);
const is = (n, value) => isFigure(n, value);
const block = (gap) => ({ gap, block: true });
const note = (gap) => ({ gap, block: false });

// `col=value` of the marker's `key` (`:`) and `where` (`=`, `~`).
function selectors(marker) {
  const cut = (s, re) => { const m = re.exec(s); return m ? [m[1].trim(), m[2].trim()] : null; };
  return [...(marker.fields.get('key') ?? []).map((k) => cut(k, /^([^:]+):(.*)$/su)), ...(marker.fields.get('where') ?? []).map((w) => cut(w, /^([^=~<>!]+)[=~](.*)$/su))].filter(Boolean);
}

// The facts of the line and those its `of=` markers are worked out from.
function withOperands(results) {
  const out = new Set();
  const add = (fact, depth) => { if (!fact?.marker || out.has(fact)) return; out.add(fact); if (depth < 2) for (const f of [...(fact.of ?? []), ...(fact.addends ?? [])]) add(f, depth + 1); };
  for (const r of results) add(r, 0);
  return [...out];
}

// Gives each owner the words after its name, up to the next name, and in `lead` those before it: `owner` is a map of name to `{ words }`,
// null for a name that says nothing. False where fewer than two names stand on the line.
function wordsOf(visible, owner) {
  const found = namesIn(visible, owner);
  if (!found) return false;
  for (const [i, m] of found.entries()) { const group = owner.get(m[0]); if (!group) continue; group.words += `· ${visible.slice(m.index + m[0].length, found[i + 1]?.index)} `; group.lead = `${group.lead ?? ''}· ${visible.slice(i ? found[i - 1].index + found[i - 1][0].length : 0, m.index)} `; }
  return new Set(found.map((m) => owner.get(m[0])).filter(Boolean)).size > 1;
}

// Where the names of `owner` stand on the line, in order; null where fewer than two of them do.
function namesIn(visible, owner) {
  const names = [...owner.keys()].sort((a, b) => b.length - a.length).filter((name) => visible.includes(name)).map(escaped);
  if (names.length < 2) return null;
  // Longest first, so that a name inside a longer one is not found there. `서초의 절반인 100건`, `서초보다
  // 많은 100건`: a name only measured against is not whose figure follows.
  const measured = /^['"`]?(?:의\s*(?:약\s*)?(?:절반|반(?!\p{L})|[\d.,]+\s?(?:배|%|퍼센트|분의)|[두세네]\s?배)|보다|에\s*비(?:해|하여)|\s*대비)/u;
  return [...visible.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_-])(?:${names.join('|')})(?![A-Za-z0-9_-]|\\.\\w)(?=[^가-힣]|[은는이가을를의도와과에로만보]|$)`, 'gu'))]
    .filter((m) => !measured.test(visible.slice(m.index + m[0].length)));
}

// `A(10)와 B(20)` whose markers say A is 20 and B is 10. Each fact belongs to what only it is named by
// (a cell of its row, its condition, its file); the words after such a name, up to the next, are its
// own. Its figure is misplaced where another's of the same column stands there instead and its own
// stands with that other, or nowhere.
function exchanged(visible, facts) {
  const groups = new Map();
  for (const fact of facts) {
    if (fact.value === undefined || number(fact.value) === null && !isStamp(fact.value)) continue;
    const row = pickOf(fact), chosen = selectors(fact.marker), path = fact.tables?.length === 1 ? fact.tables[0].path : null;
    if (!row && !chosen.length && !path) continue;
    const id = row ?? JSON.stringify([chosen, path ?? one(fact.marker, 'src')]);
    let group = groups.get(id);
    if (!group) groups.set(id, group = { facts: [], names: new Set(), by: new Set(), cells: row ? Object.values(row.fields) : [], words: '' });
    group.facts.push(fact);
    const name = (value) => { const v = text(value); if (/\p{L}/u.test(v) && /^[\p{L}\p{N}[][\p{L}\p{N}_ .\]-]{1,59}$/u.test(v)) group.names.add(v); };
    // A short word of a memo (`자재비`) names its row too, and the number of a row as people say it (`1번`, `#1`).
    if (row) for (const [column, cell] of Object.entries(row.fields)) {
      if (!PROSE_COLUMN.test(column)) { name(cell); if (/^\d+$/.test(text(cell))) group.names.add(`${column}=${text(cell)}`); } else if (/^[\p{L}\p{N}][\p{L}\p{N}_ .-]{1,19}$/u.test(text(cell))) name(cell);
      if (ROW_ID.test(column) && /^\d{1,6}$/.test(text(cell))) for (const said of [`${text(cell)}번`, `${text(cell)}번째`, `${text(cell)}행`, `#${text(cell)}`]) group.names.add(said);
    }
    for (const [, value] of chosen) { name(value); group.by.add(text(value)); }
    if (path) name(path.split('/').pop());
  }
  if (groups.size < 2) return null;
  // A name two of them hold is its who was chosen by it (`LK-733` and a payment of `LK-733`).
  const owner = new Map();
  for (const by of [false, true]) {
    const names = new Map();
    for (const group of groups.values()) for (const name of group.names) if (group.by.has(name) === by) names.set(name, names.has(name) ? null : group);
    for (const [name, group] of names) owner.set(name, group);
  }
  // A name's own backticks would pair with those of the figure after it.
  const values = (words) => lineValues(words.replaceAll('`', ' '));
  // `1번, 2번 이체 금액은 차례로 120,000원, 96,000원`: the names before `차례로` and the figures after it, pair by pair.
  const listed = /차례로|각각|순서대로|\brespectively\b/iu.exec(visible);
  if (listed) {
    const order = (namesIn(visible.slice(0, listed.index), owner) ?? []).map((m) => owner.get(m[0])).filter((group, k, all) => group && group !== all[k - 1]);
    const all = [...groups.values()], figures = values(visible.slice(listed.index)).numbers.filter((n) => all.some((group) => group.facts.some((f) => is(n, f.value))));
    if (order.length >= 2 && new Set(order).size === order.length && order.length === figures.length) {
      for (const [k, group] of order.entries()) {
        if (group.facts.some((f) => is(figures[k], f.value))) continue;
        if (all.some((o) => o !== group && o.facts.some((f) => is(figures[k], f.value) && group.facts.some((g) => g.field === f.field)))) return block('다른 항목의 값과 뒤바뀜');
      }
    }
  }
  if (!wordsOf(visible, owner)) return null;
  const named = [...groups.values()].filter((group) => group.words);
  const line = values(visible);
  for (const group of named) group.own = values(group.words);
  // `unit`: `0건` beside a name is not its `0원`.
  const has = ({ numbers, stamps }, value, unit = null) => (number(value) !== null ? numbers.some((n) => is(n, value) && !(unit && unitOf(n) && unitOf(n) !== unit))
    : stamps.some((s) => canon(s).length >= 16 && canon(value).startsWith(canon(s))));
  const unitFor = ({ numbers }, value) => { const units = new Set(numbers.filter((n) => is(n, value)).map(unitOf)); return units.size === 1 ? [...units][0] : null; };
  for (const a of named) {
    for (const b of named) {
      if (a === b) continue;
      for (const mine of a.facts) {
        for (const other of b.facts) {
          if (other.field !== mine.field || opOf(other) !== opOf(mine) || same(mine.value, other.value) || !has(a.own, other.value)) continue;
          const unit = number(other.value) === null ? null : unitFor(a.own, other.value);
          if (has(a.own, mine.value, unit)) continue;
          if (a.cells.some((cell) => same(cell, other.value)) || a.facts.some((f) => same(f.value, other.value))) continue;
          if (has(b.own, mine.value, unit) || !has(line, mine.value)) return block('다른 항목의 값과 뒤바뀜');
        }
      }
    }
  }
  return null;
}

const worded = (value) => { const v = text(value ?? ''); return v.length >= 2 && v.length <= 40 && number(v) === null; };
// The same for what no marker speaks of: rows of one table, chosen by one column, and two of them named on
// the line. The figure of one stands with the other and the other way round, in the same column.
function rowsExchanged(visible, facts) {
  const plain = visible.replaceAll('`', ' ');
  for (const fact of facts) {
    if (!pickOf(fact) || fact.tables?.length !== 1) continue;
    const [{ rows }] = fact.tables;
    for (const [column] of selectors(fact.marker)) {
      const named = rows.length > 5000 ? [] : rows.filter((row) => { const v = text(row.fields[column] ?? ''); return v.length > 1 && (/\p{L}/u.test(v) ? plain.includes(v) : /^\d+$/.test(v) && plain.includes(`${column}=${v}`)); });
      if (named.length < 2 || named.length > 40 || new Set(named.map((row) => text(row.fields[column]))).size !== named.length) continue;
      const own = named.map((row) => ({ row, words: '' }));
      const owner = new Map(own.map((o) => { const v = text(o.row.fields[column]); return [/\p{L}/u.test(v) ? v : `${column}=${v}`, o]; }));
      if (!wordsOf(plain, owner)) continue;
      for (const o of own) if (o.words) { o.said = lineValues(o.words).numbers; o.before = lineValues(o.lead).numbers; }
      for (const a of own) for (const b of own) {
        if (a === b || !a.words || !b.words) continue;
        for (const [name, mine] of Object.entries(a.row.fields)) {
          const other = b.row.fields[name];
          // A state, a name or a time, in full: `실패` and `보류`, two clocks.
          if (name !== column && !PROSE_COLUMN.test(name) && worded(mine) && worded(other) && text(mine) !== text(other) && !text(mine).includes(text(other)) && !text(other).includes(text(mine))) {
            const stands = (o, value) => placesOf(o.words, text(value)).length > 0;
            const cell = (row, value) => Object.values(row.fields).some((v) => text(v) === text(value));
            const led = (o, value) => placesOf(o.lead, text(value)).some((at) => o.lead.length - at - text(value).length < 6);
            if (!(led(a, mine) && led(b, other)) && stands(a, other) && stands(b, mine) && !stands(a, mine) && !stands(b, other) && !cell(a.row, other) && !cell(b.row, mine)) return block('다른 항목의 값과 뒤바뀜');
          }
          if (name === column || number(mine) === null || number(other ?? '') === null || same(mine, other)) continue;
          const cell = (row, value) => Object.values(row.fields).some((v) => same(v, value));
          const holds = (o, value) => o.said.filter((n) => is(n, value));
          const here = holds(a, other), there = holds(b, mine);
          if (here.length !== 1 || there.length !== 1 || holds(a, mine).length || holds(b, other).length || cell(a.row, other) || cell(b.row, mine)) continue;
          // `150,000원은 A, 165,000원은 B`: the figure stands first.
          if (a.before.length && b.before.length && is(a.before.at(-1), mine) && is(b.before.at(-1), other)) continue;
          // `0원` and `3,065,000원`: figures of one kind, not a count beside an amount.
          if (unitOf(here[0]) && unitOf(here[0]) === unitOf(there[0])) return block('다른 항목의 값과 뒤바뀜');
        }
      }
    }
  }
  return null;
}

// `runs 4행, rentals 18,012행` where each figure is of a column, or a result, called by that word.
function columnsExchanged(visible, facts) {
  const plain = visible.replaceAll('`', ' ');
  const groups = facts.filter((f) => f.value !== undefined && number(f.value) !== null && f.tables?.length === 1).map((fact) => ({ fact, words: '', names: new Set(`${fact.field ?? ''} ${fact.tables[0].label ?? ''}`.match(/[A-Za-z]{4,}|[가-힣]{2,}/gu) ?? []) }));
  if (groups.length < 2) return null;
  const owner = new Map();
  for (const group of groups) for (const name of group.names) if (groups.filter((g) => g.names.has(name)).length === 1) owner.set(name, group);
  if (!wordsOf(plain, owner)) return null;
  const said = (group) => lineValues(group.words).numbers;
  for (const a of groups) for (const b of groups) {
    if (a === b || !a.words || !b.words || same(a.fact.value, b.fact.value)) continue;
    const here = said(a), there = said(b), first = (g) => { const n = lineValues(g.lead).numbers.at(-1); return n && is(n, g.fact.value); };
    if (first(a) && first(b)) continue;
    if (here[0] && there[0] && is(here[0], b.fact.value) && is(there[0], a.fact.value) && !here.some((n) => is(n, a.fact.value)) && !there.some((n) => is(n, b.fact.value))) return block('다른 항목의 값과 뒤바뀜');
  }
  return null;
}

// `A(650,000원) + B(3,275,000원) = 2,625,000원`: it comes out once the total and a part change places.
function wrongEquation(visible) {
  const plain = visible.replace(/[`*]/g, '').replace(/−/g, '-');
  const FIGURE = '[-+]?\\d[\\d,]*(?:\\.\\d+)?\\s?(?:원|건|개|명|줄|행|회)?', PART = `(?:(?<![\\w-])[A-Za-z][\\w-]*\\s*\\(\\s*(?:${FIGURE})[^()+=]*\\)|(?<![\\w.,-])${FIGURE})`;
  for (const [m, last] of plain.matchAll(new RegExp(`${PART}(?:\\s*\\+\\s*${PART})+\\s*=\\s*(${FIGURE})(?![\\d만억천%.])`, 'gu'))) {
    const parts = m.slice(0, m.lastIndexOf('=')).split(/\s*\+\s*(?=[-+]?[A-Za-z\d])/).map((part) => decimal(/(?:^|\()\s*([-+]?\d[\d,]*(?:\.\d+)?)/.exec(part)?.[1] ?? ''));
    const total = decimal(last.replace(/[^\d.,+-]/g, ''));
    if (!total || parts.length < 2 || parts.some((d) => !d) || sameDecimal(sumDecimals(parts), total)) continue;
    if (parts.some((part, k) => sameDecimal(part, sumDecimals([total, ...parts.filter((_, j) => j !== k)])))) return block('더한 값과 합계의 자리가 뒤바뀜');
  }
  return null;
}

// `최대 10, 합계 90` with the two figures the other way round. Measure-Object's columns count as the
// operation they are named for.
const NAMED = [['max', /^(?:max|maximum)$/i, '최고|최대|\\bmax(?:imum)?\\b'], ['min', /^(?:min|minimum)$/i, '최저|최소|\\bmin(?:imum)?\\b'],
  ['sum', /^sum$/i, '합계|총합|총액|\\bsum\\b'], ['avg', /^(?:avg|average)$/i, '평균|\\b(?:avg|average|mean)\\b']];
const OTHER_WORD = new RegExp(`${NAMED.map(([, , word]) => word).join('|')}|차이|대비|비율|비중`, 'iu');
function mislabelled(visible, facts) {
  const plain = visible.replace(/[`*]/g, '').replace(/−/g, '-');
  const known = NAMED.map(([op, field, word]) => {
    const values = [...new Set(facts.filter((f) => f.value !== undefined && (opOf(f) === op || opOf(f) === 'get' && field.test(f.field ?? ''))).map((f) => f.value))];
    return { word, value: values.length === 1 ? values[0] : undefined };
  }).filter(({ value }) => value !== undefined);
  // What each name has right after it.
  for (const each of known) each.said = [...plain.matchAll(new RegExp(`(?:${each.word})([^.\\n,;\\d+-]{0,14})([-+]?(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?)`, 'giu'))].filter((m) => !OTHER_WORD.test(m[1])).map((m) => m[2]);
  for (const a of known) for (const b of known) {
    if (a !== b && !same(a.value, b.value) && a.said.some((v) => same(v, b.value)) && (!a.said.some((v) => same(v, a.value)) || !b.said.length)) return block('합계·평균·최대·최소의 값이 뒤바뀜');
  }
  return null;
}

// `1원 (180,000건)` of a row whose query counted 1 and summed 180,000. The query says which column is a
// count, not its name. Both figures have to stand under the other's unit, and under no other cell.
const COUNTED = (name) => new RegExp(`\\bcount\\s*\\((?:[^()]|\\([^()]*\\))*\\)\\s*(?:as\\s+)?["'\`]?${escaped(name)}["'\`]?(?![\\w가-힣])`, 'iu');
function unitsExchanged(visible, facts) {
  const counts = [], amounts = [];
  for (const fact of facts) {
    const row = pickOf(fact), sql = fact.tables?.length === 1 ? fact.tables[0].query?.sql : null;
    if (!row || !sql || !/\bcount\s*\(/i.test(sql)) { if (fact.value !== undefined) { counts.push(fact.value); amounts.push(fact.value); } continue; }
    for (const [column, cell] of Object.entries(row.fields)) if (number(cell) !== null) (COUNTED(column).test(sql) ? counts : amounts).push(cell);
  }
  const { numbers } = lineValues(visible);
  const only = (n, mine, others) => mine.some((v) => is(n, v)) && !others.some((v) => is(n, v));
  const money = numbers.filter((n) => !n.counted && n.unit && !/^(?:%|초|분|시간|ms|h)/.test(n.unit));
  return money.some((n) => only(n, counts, amounts)) && numbers.some((n) => n.counted && only(n, amounts, counts)) ? block('건수와 금액이 뒤바뀜') : null;
}

// `2건(A 15건, B 13건)`, `합계 35건` whose marker adds 2 and 13 to 15: a part stands where the sum
// belongs, and the sum among the parts. A line that tells how it got there may name them in any order.
const TOLD = /더하|더해|더한|합한|즉|곧|뺀|빼|누계|누적|직전|이전|남은|잔액|나머지|차감|에서\s|\b(?:plus|minus|less|i\.e\.|that is)\b/iu;
function partForSum(visible, results) {
  if (TOLD.test(visible)) return null;
  const plain = visible.replace(/[`*]/g, ' ');
  const { numbers } = lineValues(plain);
  for (const r of results) {
    const parts = opOf(r) === 'sum' ? [...(r.of ?? []), ...(r.addends ?? [])].map((f) => f.value) : [];
    if (parts.length < 2 || parts.some((v) => v === undefined || same(v, r.value) || same(v, '0'))) continue;
    const at = numbers.map((n) => ({ n, part: parts.some((v) => is(n, v)), sum: is(n, r.value), after: n.index + n.text.length }));
    const sums = at.filter((x) => x.sum);
    // Every part but the misplaced one, and the sum once, are the line's own.
    if (sums.length !== 1 || parts.some((v) => !at.some((x) => is(x.n, v)))) continue;
    const before = plain.slice(0, sums[0].n.index);
    if (/(?:합계|총계|소계|총|전체|합(?:집합|쳐)?|중|가운데|sum|total|of)\S*\s*$|=\s*$/iu.test(before)) continue;
    for (const x of at) {
      if (!x.part || at.filter((y) => is(y.n, x.n.text)).length > parts.filter((v) => is(x.n, v)).length) continue;
      const rest = plain.slice(x.after), open = /^\s?(?:건|원|개|명|줄|행|회)?\s*\(([^()]*)\)/u.exec(rest);
      const inside = open && at.filter((y) => y !== x && y.n.index > x.n.index && y.n.index < x.after + open[0].length);
      const heads = inside && inside.includes(sums[0]) && inside.length === parts.length && inside.every((y) => y.part || y.sum);
      if (heads && !/중|가운데|제외|전체|of/iu.test(open[1]) && /(?:합집합|합계|총|전체|소계|합쳐|total|sum)[^\d.;()]{0,24}$/iu.test(plain.slice(0, x.n.index)) || /(?:합계|총계|합하면|합쳐)\s*(?:는|은|로)?\s*$/u.test(plain.slice(0, x.n.index)) && !/^\s?(?:건|원|개|명|줄|행|회)?\s*(?:[-+,·(/~]|[과와]|및|에|and)/u.test(rest)) return block('합계 자리에 항목의 값이 적힘');
    }
  }
  return null;
}

// `N배`, `N위` where the marker's own ratio or rank is another and is not on the line.
function otherOrdinal(visible, results) {
  const plain = visible.replace(/[`*]/g, '');
  for (const r of results) {
    const op = opOf(r);
    if (op === 'ratio' && !one(r.marker, 'unit')) {
      const said = [...plain.matchAll(/(?<![\p{L}\p{N}_.,-])((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s?배(?!\p{L}*\s?(?:이상|이하|미만|초과|넘|가까|남짓|여))(?![열송치달당포경])/gu)].map((m) => decimal(m[1]));
      const exact = decimal(r.value);
      if (said.length && exact && !said.some((d) => roundsTo(exact, { digits: 1n, scale: 0 }, d))) return block('적힌 배수가 표지의 비율과 다름');
    }
    if (op === 'rank') {
      const n = Number(one(r.marker, 'n')), total = r.ranked ?? 0;
      const said = [...plain.matchAll(/(?<![\d.,])(\d+)\s?(?:위|등)(?=[은는이가를의로도]|[\s,.):]|$)/gu)].map((m) => Number(m[1]));
      const ranks = results.filter((x) => opOf(x) === 'rank').map((x) => Number(one(x.marker, 'n')));
      if (said.length && !said.some((x) => ranks.includes(x) || x === total - n + 1)) return block('적힌 순위가 표지의 순위와 다름');
    }
  }
  return null;
}

// `op=compare` found the two equal and the line only says they differ, or the reverse.
const DIFFER = /(?:같|동일하|일치하)지(?:는|도)?\s*(?:않|못)|다르(?:다|며|고|게)|다릅|달라|상이|불일치|\b(?:differs?|different|mismatch(?:es)?|unequal|not\s+(?:equal|identical|the\s+same)|(?:does|do)\s+not\s+match)\b/giu;
const AGREE = /다르지\s*않|다를\s*바\s*없|차이(?:가|는)?\s*없|동일|같(?:다|음|은|고|으며|습)|일치(?:하|한|함|합|해|했)|\b(?:identical|equal|same|match(?:es)?)\b/iu;
function reversed(visible, results) {
  const found = results.filter((r) => opOf(r) === 'compare').map((r) => r.value);
  if (!found.length || new Set(found).size > 1) return null;
  const rest = visible.replace(/다르지\s*않|다를\s*바\s*없/gu, '동일');
  const differ = (rest.match(DIFFER) ?? []).length > 0, agree = AGREE.test(rest.replace(DIFFER, ' '));
  if (found[0] === 'eq' && differ && !agree) return block('같다는 비교 결과와 반대로 적음');
  return found[0] === 'ne' && agree && !differ && !/않|아니|없/u.test(visible) ? block('다르다는 비교 결과와 반대로 적음') : null;
}

// `seq=717` or `CY-091` on a line whose marker chose another one, which the line never names. A column
// the marker did not choose by may belong to something else the line mentions: that is left open.
function otherKey(visible, facts) {
  const written = new Map();
  for (const [, column, value] of visible.matchAll(/(?<![\p{L}\p{N}_.])([A-Za-z_]\w*)\s*=\s*(\d+)(?![\p{L}\p{N}_,\-/:]|\.\d)/gu)) written.set(column, [...(written.get(column) ?? []), value]);
  const onLine = (value) => new RegExp(`(?<![\\p{L}\\p{N}_])${escaped(value)}(?![\\p{N}_])`, 'u').test(visible);
  let open = null;
  for (const [column, values] of written) {
    const chosen = new Set(facts.flatMap((f) => selectors(f.marker).filter(([c, v]) => c === column && /^\d+$/.test(v)).map(([, v]) => v)));
    const held = facts.map(pickOf).filter((row) => row && column in row.fields).map((row) => text(row.fields[column]));
    const own = new Set([...chosen, ...held]);
    if (!own.size || !values.some((v) => ![...own].some((o) => same(o, v)))) continue;
    if ([...chosen].some((v) => !onLine(v))) return block('적힌 열=값이 표지가 고른 행의 것과 다름');
    const missing = held.filter((v) => !onLine(v)).length;
    if (!chosen.size && missing && (missing === held.length || new Set(values).size === new Set(held).size)) open = note('적힌 열=값이 표지가 고른 행에 없음');
  }
  for (const [, value] of facts.flatMap((f) => selectors(f.marker))) {
    const code = /^\[?(([A-Z]{1,6}-)(\d{2,8}))\]?$/.exec(value);
    if (!code || onLine(code[1]) || onLine(code[3])) continue;
    const others = [...visible.matchAll(new RegExp(`(?<![A-Za-z0-9_-])${code[2]}\\d+(?![\\w-])(\\s*[\`*]*\\s*(?:[~∼–]|부터|에서))?`, 'g'))];
    if (others.length && !others.some((m) => m[1])) return block('적힌 코드가 표지가 고른 것과 다름');
  }
  return open;
}

// `(58 + 40 + 34)` on a line about a sum: it comes to one of the figures the line gives.
function wrongAddition(visible, facts) {
  if (!facts.some((f) => opOf(f) === 'sum')) return null;
  const plain = visible.replace(/[`*]/g, '');
  const written = lineValues(plain).numbers.flatMap((n) => [decimal(n.text), n.scaled === null ? null : decimal(String(n.scaled))]).filter(Boolean);
  for (const [, sum] of plain.matchAll(/\(\s*([-+]?[\d,]+(?:\.\d+)?(?:\s*\+\s*[-+]?[\d,]+(?:\.\d+)?)+)\s*\)/g)) {
    const terms = sum.split(/\s*\+\s*(?=[-+]?\d)/).map((t) => decimal(t.trim()));
    if (terms.length > 1 && terms.every(Boolean) && !written.some((d) => sameDecimal(d, sumDecimals(terms)))) return block('괄호 안 덧셈이 줄에 적힌 합계와 맞지 않음');
  }
  return null;
}

export function against(visible, results) {
  const facts = withOperands(results);
  const found = [exchanged, rowsExchanged, columnsExchanged, wrongEquation, mislabelled, unitsExchanged, otherKey, wrongAddition].map((check) => check(visible, facts))
    .concat([partForSum, otherOrdinal, reversed].map((check) => check(visible, results))).filter(Boolean);
  return found.find((f) => f.block) ?? found[0] ?? null;
}
