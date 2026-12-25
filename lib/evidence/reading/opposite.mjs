// A line that says the opposite of its one marker and is false when worked out again from the same table:
// `40세 미만은 4명` of a count where `나이>=40`, `급여가 가장 낮은` of the row with the highest. The word alone
// is a guess and stays with senses.mjs; here the table has to show another count or another extreme, so
// the line is sent back.

import { BIGGEST, RANKED, SMALLEST } from './line-figures.mjs';
import { condition, one } from './markers.mjs';
import { decimal, lineValues, negated, number, sameDecimal, sumDecimals, text } from './values.mjs';

const ROWS_MAX = 5000;
// Words under which the figure may be of something else than the plain reading of the line.
const TURNS = /제외|빼|뺀|빠[지진졌]|말고|나머지|아니|아닌|않|못|없|다음|이후|이전|보다|반면|지만|반대|대비|\b(?:not?|except|excluding|without|other|than|but|next|second)\b/iu;
const LIMITS = /(이상|이하|초과|미만)/gu;
const FITS = { 이상: (order) => order >= 0, 이하: (order) => order <= 0, 초과: (order) => order > 0, 미만: (order) => order < 0 };
const heading = (name) => text(name).replace(/\s*[(（[][^()（）[\]]*[)）\]]\s*$/u, '');
const is = (n, value) => { const a = decimal(String(n.scaled ?? n.text)), b = decimal(value ?? ''); return a !== null && b !== null && sameDecimal(a, b); };
const compare = (a, b) => { const { digits } = sumDecimals([a, negated(b)]); return digits < 0n ? -1 : digits > 0n ? 1 : 0; };

// Every cell of a column as a number, or null where one is not.
function column(rows, name) {
  const cells = rows.map((r) => decimal(r.fields[name] ?? ''));
  return cells.length && cells.every(Boolean) ? cells : null;
}

function otherCount(line, numbers, fact, rows) {
  const wheres = (fact.marker.fields.get('where') ?? []).map(condition), words = [...line.matchAll(LIMITS)];
  if (wheres.length !== 1 || !wheres[0] || !/^[<>]=?$/.test(wheres[0].op) || words.length !== 1 || numbers.length !== 2) return false;
  const [{ field, value }] = wheres, [word] = words, limit = decimal(value);
  const bound = numbers.find((n) => n.end <= word.index && word.index - n.end <= 5 && is(n, value)), said = numbers.find((n) => n !== bound);
  if (!limit || !bound || !is(said, fact.value)) return false;
  const cells = column(rows, field);
  // `40세 미만 직원은 4명`: only a short name may stand between.
  if (!/^[^,.;:을를]{0,14}(?:은|는|이|가)\s*(?:총|모두)?\s*$/u.test(line.slice(word.index + 2, said.index))) return false;
  return cells !== null && cells.filter((cell) => FITS[word[1]](compare(cell, limit))).length !== number(fact.value);
}

// The superlative has to be of the very column, `급여가 가장 낮은 사람은 …` or `최저 급여는 …`: `가장 작은 지점은
// 12건` may be right of the most cases.
function otherExtreme(line, numbers, fact, rows, op) {
  const low = SMALLEST.test(line), named = op === 'first' || op === 'last', field = named ? one(fact.marker, 'by') : one(fact.marker, 'field');
  if (low === BIGGEST.test(line) || !field || fact.marker.fields.has('where')) return false;
  const name = heading(field), said = named ? fact.value : numbers.length === 1 && is(numbers[0], fact.value) ? numbers[0].text : '';
  const found = (low ? SMALLEST : BIGGEST).exec(line), lead = line.slice(0, found.index).trimEnd(), after = line.slice(found.index + found[0].length), at = said ? after.indexOf(said) : -1;
  if (name.length < 2 || at < 0) return false;
  const between = after.slice(0, at).replace(/^[은운]?\s*/u, '');
  const ofColumn = lead.endsWith(`${name}이`) || lead.endsWith(`${name}가`) ? /^[^\s,.;]{1,12}(?:은|는)\s+$/u.test(between) : !named && between.startsWith(name) && /^[^\s,.;]{0,4}\s*$/u.test(between.slice(name.length));
  if (!ofColumn) return false;
  const cells = column(rows, field), mine = decimal(named ? fact.rows?.[0]?.fields[field] ?? '' : fact.value);
  return cells !== null && mine !== null && cells.some((cell) => (low ? compare(cell, mine) < 0 : compare(cell, mine) > 0));
}

// What is wrong, in a few words, or null.
export function saysOpposite(visible, facts) {
  if (visible.length > 300 || facts.length !== 1 || facts[0].covered !== true || facts[0].tables?.length !== 1) return null;
  const line = visible.replace(/\*\*|__/g, '').replace(/`/g, ' '), [fact] = facts, op = one(fact.marker, 'op'), [{ rows: all, narrow }] = fact.tables;
  // The `.` and `..` of `ls -la` are no rows of the count, as in the marker's own.
  const rows = all.filter((r) => !r.aside);
  if (TURNS.test(line) || !rows.length || rows.length > ROWS_MAX || narrow?.length) return null;
  // `3위 이상` and `순위가 가장 높은` are of the smallest numbers.
  const columns = [one(fact.marker, 'by'), one(fact.marker, 'field'), ...(fact.marker.fields.get('where') ?? []).map((w) => condition(w)?.field)];
  if (columns.some((name) => name && RANKED.test(name))) return null;
  // `wc -l` and a sheet put a total under their rows.
  if (rows.some((r) => Object.values(r.fields).some((v) => /^(?:total|합계|소계|총계|평균)$/iu.test(text(v))))) return null;
  const { numbers } = lineValues(line);
  if (op === 'count' && otherCount(line, numbers, fact, rows)) return '줄에 적힌 이상·미만으로 다시 세면 다른 수임';
  if (['first', 'last', 'min', 'max'].includes(op) && otherExtreme(line, numbers, fact, rows, op)) return '그보다 크거나 작은 값이 같은 표에 있음';
  return null;
}
