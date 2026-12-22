// Tables and totals (docs/evidence-markers.md §4.3): a table under one `fact-table` marker, whose rows
// are held to the evidence's rows cell by cell, and the total line of a list of verified items.

import { cellText } from './citations.mjs';
import { Verdict, malformed, mismatch, sourceRows, unfit } from './evaluate.mjs';
import { asText } from './figures.mjs';
import { one } from './markers.mjs';
import { isDigest } from './shown.mjs';
import { hexParts, partOf } from './swaps.mjs';
import { COUNT_UNIT, canon, decimal, koNumber, lineValues, negated, number, ordered, roundsTo, same, sameDecimal, sumDecimals, text, unitKey } from './values.mjs';

const TOTAL = /^(?:합계|총계|총합|소계|계|total|sum)(?=$|[^\p{L}])/iu;
const RANK = /순위|\brank\b/iu;
// What a header says its column holds, where it says it plainly.
const HOW_MANY = /^(?:건수|개수|횟수|count|cnt|n)$/iu, HOW_MUCH = /^(?:합계|금액|총액|매출|sum|total|amount|revenue)$/iu;
const inBrackets = (name) => /[(（[]\s*(?:단위\s*[:：]\s*)?([^()（）[\]]+?)\s*[)）\]]\s*$/u.exec(name)?.[1];
const plainName = (name) => name.replace(/[(（[].*$/u, '').replace(/[\s_]/g, '');
const cellsOf = (raw) => raw.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cellText(cell).replace(/^[\p{Extended_Pictographic}\u2713\u2714\u2715-\u2718\u25cb\u25cf\ufe0f\s]+/u, '').replace(/^(["“])(.*)(["”])$/u, '$2'));

// Whether `written` is the evidence's `cell` as people write it in a table: with its unit
// (`1,559건`), as a Korean amount (`6억 2,500만 9,166`), under a currency sign, a number as `#1` or
// `1번`, a digest by its ends, a day without its time, or a time without the year where the column has
// one year only (`01-03 00:21`, `3월 2일 09:14`). `unit`: the column's own.
function fits(cell, written, { oneYear, unit }) {
  if (same(cell, written)) return true;
  if (isDigest(cell)) { const [part] = hexParts(written); return Boolean(part) && part[0].length === written.length && partOf(part, cell); }
  if (number(cell) !== null) {
    if (/^(?:#|no\.?\s?)\d+$|^\d+번$/iu.test(written)) return number(cell) === Number(written.replace(/\D/g, ''));
    const [n, more] = lineValues(written).numbers;
    if (!n || more || n.index > 3 || /\d/.test(written.slice(0, n.index))) return false;
    const amount = decimal(String(n.scaled ?? n.text)), own = unitKey(unit ?? '');
    if (amount === null || !(sameDecimal(amount, decimal(cell)) || koNumber(written) === number(cell))) return false;
    // `2,048 MB` under `size(KB)`.
    return !(own && n.unit && unitKey(n.unit) !== own && !(own.startsWith('krw') && n.scaled !== null));
  }
  const c = canon(cell);
  if (!/^\d{4}-\d{2}-\d{2}/.test(c)) return false;
  let w = canon(written);
  const short = /^(\d{1,2})(?:[-/.]|월\s?)(\d{1,2})일?(?:\s(\d{1,2}:\d{2}(?::\d{2})?))?$/u.exec(w);
  if (short && oneYear) w = `${c.slice(0, 5)}${short[1].padStart(2, '0')}-${short[2].padStart(2, '0')}${short[3] ? ` ${short[3].padStart(5, '0')}` : ''}`;
  return /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}(?::\d{2})?)?$/.test(w) && (c === w || c.startsWith(`${w} `) || c.startsWith(`${w}:`));
}

// The lines a table marker answers for, as findings; what holds is added to `verified`, and every
// line of the table to `tabled`.
export function tableFindings({ lines, i, marker, store, before, tabled, verified }) {
  const out = [], finding = (k, rule, kind = 'fact', block = true) => out.push({ line: k + 1, kind, rule, block });
  try {
    const isRow = (k) => lines[k]?.kind === 'text' && /^\s*\|/.test(lines[k].raw);
    const own = isRow(i) && lines[i].raw.replace(/\[fact-table[^\]]*\]/, '').replace(/[|\s`]/g, '') ? i : null;
    let from = own ?? (isRow(i - 1) ? i - 1 : isRow(i + 1) ? i + 1 : isRow(i + 2) && lines[i + 1].kind === 'blank' ? i + 2 : isRow(i - 2) && lines[i - 1].kind === 'blank' ? i - 2 : null);
    if (from === null) throw malformed('marker-table');
    while (isRow(from - 1)) from -= 1;
    const body = [];
    for (let k = from; isRow(k); k += 1) {
      tabled.add(k + 1);
      if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[k].raw) && k !== from) body.push(k);
    }
    if (marker.error) throw malformed();
    const cols = (one(marker, 'cols') ?? '').split(',').map((c) => c.trim());
    if (!cols.filter(Boolean).length) throw malformed();
    const { tables, pool } = sourceRows(marker, store, before, { aggregate: false, versions: false });
    if (tables.some((t) => cols.some((c) => t.tainted?.has(c)))) throw unfit('evidence-self-input');
    const range = /^(\d+)-(\d+)$/.exec(one(marker, 'rows') ?? '');
    const expected = range ? pool().slice(Number(range[1]) - 1, Number(range[2])) : pool();
    const written = (k) => cellsOf(lines[k].raw.replace(/\[fact-table[^\]]*\]/, ''));
    // A last row headed 합계/Total is the table's own total: it answers to the columns' sums.
    const totalRow = !range && body.length === expected.length + 1 && TOTAL.test(written(body.at(-1)).find(Boolean) ?? '') ? body.pop() : null;
    if (body.length !== expected.length) throw mismatch('fact-table-rows');
    const real = (c) => Boolean(c) && c !== '-';
    for (const c of cols) if (real(c) && expected.length && !(c in expected[0].fields)) throw mismatch('fact-no-field');
    const headers = written(from);
    for (const [n, c] of cols.entries()) {
      const [name, field] = [plainName(headers[n] ?? ''), plainName(c)];
      if (HOW_MANY.test(name) && HOW_MUCH.test(field) || HOW_MUCH.test(name) && HOW_MANY.test(field)) throw mismatch();
    }
    const column = cols.map((c, n) => {
      const cells = real(c) ? expected.map((r) => r.fields[c]) : [];
      return { cells, unit: inBrackets(c) ?? inBrackets(headers[n] ?? ''), oneYear: new Set(cells.map((v) => /^(\d{4})-/.exec(canon(v))?.[1])).size === 1 };
    });
    const rowFits = (row, cells) => cols.every((c, n) => !real(c) || fits(row.fields[c], cells[n] ?? '', column[n]));
    // With `rows=` the lines are those rows in that order. Without it they are the evidence's
    // rows one for one, in whatever order the report sorts them.
    const left = expected.slice(), placed = [];
    for (const [k, lineIndex] of body.entries()) {
      const cells = written(lineIndex);
      const at = range ? (rowFits(expected[k], cells) ? k : -1) : left.findIndex((row) => row && rowFits(row, cells));
      if (at < 0) { finding(lineIndex, 'fact-mismatch'); continue; }
      left[at] = null;
      placed.push({ line: lineIndex, cells, row: expected[at] });
    }
    // A column of the report's own (`-`, or one `cols` does not name) is checked where it is worked
    // out from the others: a running number, a rank, a share. Any other figure in it has no marker.
    const open = headers.some((header, n) => {
      if (real(cols[n])) return false;
      const own2 = placed.map((p) => p.cells[n] ?? '');
      if (n >= cols.length) return own2.some(Boolean);
      if (!own2.some((v) => /\d/.test(v)) || own2.every((v, k) => number(v.replace(/[.번위]$/u, '')) === k + 1) && !RANK.test(header)) return false;
      const figures = cols.filter((c) => real(c) && expected.every((r) => decimal(r.fields[c])));
      if (RANK.test(header)) return !figures.some((c) => placed.every((p, k) => Number(own2[k].replace(/\D/g, '')) === placed.filter((o) => number(o.row.fields[c]) > number(p.row.fields[c])).length + 1));
      return !figures.some((c) => { const whole = sumDecimals(expected.map((r) => decimal(r.fields[c]))); return whole.digits !== 0n && placed.every((p, k) => { const share = /^(\d+(?:\.\d+)?)\s?%$/.exec(own2[k]), d = decimal(p.row.fields[c]); return share && roundsTo({ digits: d.digits * 100n, scale: d.scale }, whole, decimal(share[1])); }); });
    });
    // `2원` under 건수, `578,000건` under 합계.
    const wrongHead = (cells) => cells.some((cell, n) => { const name = plainName(headers[n] ?? ''), [figure] = lineValues(cell).numbers; return Boolean(figure) && (HOW_MANY.test(name) && Boolean(figure.unit) || HOW_MUCH.test(name) && figure.counted); });
    // `2%` in one row of a column the evidence and the other rows give no such unit.
    const oddUnit = (cells) => cells.some((cell, n) => { const unit = real(cols[n]) && lineValues(cell).numbers[0]?.unit; return unit && !column[n].unit && !/^(?:krw|usd)/.test(unitKey(unit) ?? '') && placed.some((p) => { const other = lineValues(p.cells[n] ?? '').numbers[0]; return other && unitKey(other.unit ?? '') !== unitKey(unit); }); });
    const settle = (k, cells) => { if (wrongHead(cells)) finding(k, 'fact-unit'); else if (open || oddUnit(cells)) finding(k, open ? 'fact-untold' : 'fact-unit', 'fact', false); else verified.add(k + 1); };
    for (const p of placed) settle(p.line, p.cells);
    if (totalRow === null) return out;
    const cells = written(totalRow), label = cells.findIndex(Boolean);
    const sums = cols.every((c, n) => {
      const cell = cells[n] ?? '';
      if (!real(c) || !cell || /^[-–—]$/.test(cell)) return true;
      if (n === label) { const said = /\d+/.exec(cell)?.[0]; return !said || Number(said) === expected.length; }
      // A column of figures is totalled; of a column of times the row may give the first or the
      // last; under names, how many rows there are.
      const figures = column[n].cells.map(decimal);
      if (figures.every(Boolean) && fits(asText(sumDecimals(figures)), cell, column[n])) return true;
      const count = /^([\d,]+)\s?(?:건|개|명|행|곳|종|rows?|items?)?$/iu.exec(cell)?.[1];
      if (count) return !figures.every(Boolean) && [expected.length, new Set(column[n].cells.map(text)).size].includes(number(count));
      const sorted = ordered(column[n].cells)?.slice().sort();
      return Boolean(sorted) && column[n].cells.some((v) => [sorted[0], sorted.at(-1)].includes(canon(v)) && fits(v, cell, column[n]));
    });
    if (sums) settle(totalRow, cells); else finding(totalRow, 'fact-mismatch');
  } catch (error) {
    if (!(error instanceof Verdict)) throw error;
    out.push({ line: i + 1, kind: error.kind, rule: error.rule, block: error.block });
  }
  return out;
}

const HEADED = /^\s*[-*+]\s*(?:\*\*)?(?:합계|총계|총합|(?:total|sum)\b)/iu;
const amountOf = (n) => decimal(String(n.scaled ?? n.text));

// Totals of a list whose items were verified. A total answers to the items at its own depth: a
// sub-item belongs to the item above it. Each figure of the total line is the sum of the items'
// figures of its kind (`건`, `원`); one that has no such figure in every item (`3개 방에서`) is not a
// total, and what stands in brackets breaks the total down (`8건 (완료 6건 포함)`).
export function totalFindings({ lines, strip, verified, held, findings }) {
  const out = [];
  const kindOf = (n, s) => { const count = COUNT_UNIT.exec(s.slice(n.end)); return count ? `count:${count[0].trim().toLowerCase().replace(/s$/, '')}` : n.unit ? `unit:${unitKey(n.unit) ?? n.unit}` : null; };
  for (const { i, raw, kind } of lines) {
    if (kind !== 'text' || verified.has(i + 1) || !HEADED.test(raw)) continue;
    const own = strip(raw), written = lineValues(own).numbers, depth = /^\s*/.exec(raw)[0].length;
    if (!written.length) continue;
    const inside = (n) => { const lead = own.slice(0, n.index); return lead.lastIndexOf('(') > lead.lastIndexOf(')'); };
    const items = [];
    let complete = true;
    for (let k = i - 1; k >= 0 && lines[k].kind === 'text'; k -= 1) {
      const bullet = /^(\s*)[-*+]\s/.exec(lines[k].raw);
      if (!bullet || bullet[1].length < depth) break;
      if (bullet[1].length > depth) continue;
      const s = strip(lines[k].raw), numbers = lineValues(s).numbers;
      if (!numbers.some((x) => x.counted)) { complete = false; break; }
      if (!verified.has(k + 1) && !held.has(k + 1) && !(numbers.find((x) => x.counted).value === 0 && findings.some((f) => f.line === k + 1 && !f.block))) complete = false;
      items.push(numbers.map((x) => ({ n: x, kind: kindOf(x, s) })).filter((x) => x.kind));
    }
    if (items.length < 2 || !complete) continue;
    // `4,508,685,243원(11,159건)`: a total of its own in brackets, without a word for what it is.
    const mains = [...written.filter((n) => !inside(n)), ...written.filter((n) => inside(n) && /\(\s*(?:총|모두|전체)?\s*$/u.test(own.slice(0, n.index)))];
    const byKind = new Map();
    // The first figure of a kind is the total: `8건 중 미완료 2건`. A bare number on a line of its own
    // is the count the items give.
    for (const n of mains.length ? mains : written) { const key = kindOf(n, own) ?? (written.length === 1 ? items[0].find((x) => x.n.counted)?.kind : null); if (key && !byKind.has(key)) byKind.set(key, n); }
    let agreed = false, differs = false;
    for (const [key, total] of byKind) {
      const parts = items.map((item) => item.filter((x) => x.kind === key)), want = amountOf(total);
      if (!parts.every((part) => part.length === 1 && amountOf(part[0].n) !== null) || want === null) continue;
      const sum = sumDecimals(parts.map((part) => amountOf(part[0].n)));
      // `합계(취소 1건 제외): 7건`.
      const less = written.filter((n) => n !== total && kindOf(n, own) === key && /^[^\d]{0,8}(?:제외|빼|뺀)/u.test(own.slice(n.end))).map((n) => sumDecimals([sum, negated(amountOf(n))]));
      const near = total.approx && Math.abs(Number(asText(sum)) - (total.scaled ?? total.value)) <= total.grain;
      if (near || [sum, ...less].some((d) => sameDecimal(d, want))) agreed = true; else differs = true;
    }
    if (differs) out.push({ line: i + 1, kind: 'cited', rule: 'total-mismatch', block: true });
    else if (agreed) verified.add(i + 1);
  }
  return out;
}
