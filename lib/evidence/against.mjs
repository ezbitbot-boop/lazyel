// A line held against the markers it carries itself: two rows' figures changed places, a row named by
// another number or code than its marker chose, the opposite of what a comparison found. Each of these
// is wrong whatever else the line says; where a line can be read another way nothing is returned.
// Returns { gap, block } or null. `facts` are results of check.mjs (`marker`, `value`, `rows`, `of`, …).

import { one } from './reading/markers.mjs';
import { PROSE_COLUMN } from './reading/names.mjs';
import { canon, decimal, lineValues, number, roundsTo, same, sameDecimal, sumDecimals, text } from './values.mjs';

const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PICKS = new Set(['get', 'first', 'last', 'rank', 'min', 'max']);
const opOf = (fact) => one(fact.marker, 'op') ?? 'get';
const pickOf = (fact) => (PICKS.has(opOf(fact)) && fact.rows?.length === 1 ? fact.rows[0] : null);
const isStamp = (value) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(canon(value));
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
    if (!group) groups.set(id, group = { facts: [], names: new Set(), cells: row ? Object.values(row.fields) : [], words: '' });
    group.facts.push(fact);
    const name = (value) => { const v = text(value); if (/\p{L}/u.test(v) && /^[\p{L}\p{N}[][\p{L}\p{N}_ .\]-]{1,59}$/u.test(v)) group.names.add(v); };
    if (row) for (const [column, cell] of Object.entries(row.fields)) { if (!PROSE_COLUMN.test(column)) { name(cell); if (/^\d+$/.test(text(cell))) group.names.add(`${column}=${text(cell)}`); } }
    for (const [, value] of chosen) name(value);
    if (path) name(path.split('/').pop());
  }
  if (groups.size < 2) return null;
  const owner = new Map();
  for (const group of groups.values()) for (const name of group.names) owner.set(name, owner.has(name) ? null : group);
  const names = [...owner.keys()].sort((a, b) => b.length - a.length).filter((name) => visible.includes(name)).map(escaped);
  if (names.length < 2) return null;
  // Longest first, so that a name inside a longer one is not found there. `서초의 절반인 100건`, `서초보다
  // 많은 100건`: a name only measured against is not whose figure follows.
  const measured = /^['"`]?(?:의\s*(?:약\s*)?(?:절반|반(?!\p{L})|[\d.,]+\s?(?:배|%|퍼센트|분의)|[두세네]\s?배)|보다|에\s*비(?:해|하여)|\s*대비)/u;
  const found = [...visible.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_-])(?:${names.join('|')})(?![A-Za-z0-9_-]|\\.\\w)(?=[^가-힣]|[은는이가을를의도와과에로만보]|$)`, 'gu'))]
    .filter((m) => !measured.test(visible.slice(m.index + m[0].length)));
  for (const [i, m] of found.entries()) { const group = owner.get(m[0]); if (group) group.words += `· ${visible.slice(m.index + m[0].length, found[i + 1]?.index)} `; }
  const named = [...groups.values()].filter((group) => group.words);
  if (named.length < 2) return null;
  // A name's own backticks would pair with those of the figure after it.
  const values = (words) => lineValues(words.replaceAll('`', ' '));
  const line = values(visible);
  for (const group of named) group.own = values(group.words);
  const has = ({ numbers, stamps }, value) => (number(value) !== null ? numbers.some((n) => same(value, n.text) || n.scaled !== null && same(value, String(n.scaled)))
    : stamps.some((s) => canon(s).length >= 16 && canon(value).startsWith(canon(s))));
  for (const a of named) {
    for (const b of named) {
      if (a === b) continue;
      for (const mine of a.facts) {
        if (has(a.own, mine.value)) continue;
        for (const other of b.facts) {
          if (other.field !== mine.field || opOf(other) !== opOf(mine) || same(mine.value, other.value) || !has(a.own, other.value)) continue;
          if (a.cells.some((cell) => same(cell, other.value)) || a.facts.some((f) => same(f.value, other.value))) continue;
          if (has(b.own, mine.value) || !has(line, mine.value)) return block('다른 항목의 값과 뒤바뀜');
        }
      }
    }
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
const AGREE = /다르지\s*않|다를\s*바\s*없|차이(?:가|는)?\s*없|동일|같(?:다|음|은|고|으며|습)|일치(?:하|한|함|합|해|했)|\b(?:identical|equal|same|match(?:es)?)\b/giu;
function reversed(visible, results) {
  const found = results.filter((r) => opOf(r) === 'compare').map((r) => r.value);
  if (!found.length || new Set(found).size > 1) return null;
  const rest = visible.replace(/다르지\s*않|다를\s*바\s*없/gu, '동일');
  const differ = (rest.match(DIFFER) ?? []).length > 0, agree = AGREE.test(rest.replace(DIFFER, ' '));
  AGREE.lastIndex = 0;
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
  const found = [exchanged, mislabelled, otherKey, wrongAddition].map((check) => check(visible, facts))
    .concat([otherOrdinal, reversed].map((check) => check(visible, results))).filter(Boolean);
  return found.find((f) => f.block) ?? found[0] ?? null;
}
