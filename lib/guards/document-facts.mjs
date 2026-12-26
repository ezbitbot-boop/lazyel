// Bind a statement to a particular field, not to the bag of numbers or words
// in a document. Missing and conflicting evidence both leave the claim open.
import { addSchedule, checkSchedule, zoneOf } from './document-time.mjs';
import { csvRecords } from './csv-parity.mjs';
import { numericText } from './display-values.mjs';

const uncertain = /[?？]|\b(?:if|unless|not|never|cannot|instead|proposed|hypothetical|should|recommend(?:s|ed)?)\b|권고|권장|하도록|해야|할\s*예정|아니|아닌|않|불가|없[다음는]|제안|가정|경우|이라면/i;
const amount = /(?<![\w.,+−-])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*(만\s*원|원|%|퍼센트|명|건|개(?!월)|일|주|시간|분|mg\b|kg\b|g\b|krw\b|days?\b|weeks?\b|hours?\b|minutes?\b|people\b|items?\b|units?\b)?/gi;
const units = new Map([
  ['만원', ['krw', 10000]], ['원', ['krw', 1]], ['krw', ['krw', 1]], ['퍼센트', ['%', 1]],
  ['mg', ['mass', 0.001]], ['kg', ['mass', 1000]], ['g', ['mass', 1]],
  ['명', ['people', 1]], ['개', ['units', 1]], ['item', ['units', 1]], ['items', ['units', 1]],
  ['unit', ['units', 1]], ['일', ['time', 1440]], ['주', ['time', 10080]], ['시간', ['time', 60]], ['분', ['time', 1]],
]);
for (const [name, factor] of [['day', 1440], ['week', 10080], ['hour', 60], ['minute', 1]]) {
  units.set(name, ['time', factor]);
  units.set(name + 's', ['time', factor]);
}

function number(match) {
  const unit = (match[3] ?? '').replace(/\s/g, '').toLowerCase();
  const [family, factor] = units.get(unit) ?? [unit, 1];
  const digits = match[1].replaceAll(',', '') + '.' + (match[2] ?? '');
  const raw = Number(digits);
  // Move the decimal point before conversion: 1.005 kg is exactly 1005 g.
  const value = family === 'mass' && factor !== 1 ? Number(`${digits}e${Math.log10(factor)}`) : raw * factor;
  return { family, factor, raw, value, places: match[2]?.length ?? 0 };
}

// A positive result covers *every* numeric span, never just the first one.
const precise = match => match[1].replaceAll(',', '').length + (match[2]?.length ?? 0) <= 15;
function scalar(text) {
  const m = text.matchAll(amount).next().value;
  if (!m || !precise(m)) return null;
  const suffix = text.slice(m.index + m[0].length);
  if (/\d/.test(text.slice(0, m.index) + suffix) || (!m[3] && /^[a-z가-힣]/i.test(suffix))) return null;
  const figure = number(m);
  return figure.value <= Number.MAX_SAFE_INTEGER ? figure : null;
}

function agrees(figure, expected, rounded = false) {
  if (expected == null || !Number.isFinite(expected)) return null;
  if (!rounded && figure.family === 'mass') return figure.value === expected;
  const shown = expected / figure.factor;
  return figure.raw === (rounded ? Number(shown.toFixed(figure.places)) : shown);
}

function remember(map, key, value) {
  if (key != null) map.set(key, map.has(key) && map.get(key) !== value ? null : value);
}

// A translated quantity needs both the same measure and the same unit.
// Only compare single quantities: an extra number cannot inherit the proof.
const measures = [
  [/\bbudget(?:ed)?\b|예산/i, 'budget'],
  [/\b(?:capacity|seating limit)\b|정원|수용\s*(?:가능\s*)?인원|입장\s*(?:가능한?\s*)?인원/i, 'capacity'],
];
const scales = new Map([['천', 3], ['만', 4], ['억', 8], ['thousand', 3], ['million', 6], ['billion', 9]]);
const currency = s => /^(?:미화|달러|USD|\$)$/i.test(s) ? 'usd' : /^(?:KRW|원)$/i.test(s) ? 'krw' : s;
function quantityKey(line) {
  let key;
  for (const [label, name] of measures) {
    if (!label.test(line)) continue;
    if (key) return;
    key = name;
  }
  if (!key) return;
  const text = numericText(line);
  const m = /(?<![\w.,+-])(?:(USD|KRW|미화|\$)\s*)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*(thousand\b|million\b|billion\b|천|만|억)?\s*(USD\b|KRW\b|달러|원|명)?/i.exec(text);
  if (!m) return;
  const digits = m[2].replaceAll(',', '') + (m[3] ?? '');
  if (digits.length > 15) return;
  const rest = text.replace(m[0], '');
  if (/\d|%|달러|원화|미화|[€£$]|\b(?:USD|EUR|KRW|dollars?|thousand|million|billion)\b/i.test(rest)) return;
  const prefix = currency(m[1]), suffix = currency(m[5]);
  if (prefix && suffix && prefix !== suffix) return;
  const unit = suffix ?? prefix;
  if (!unit || (key === 'capacity') !== (unit === '명')) return;
  const power = (scales.get(m[4]?.toLowerCase()) ?? 0) - (m[3]?.length ?? 0);
  const value = Number(`${digits}e${power}`);
  if (Number.isSafeInteger(value)) return { key, quantity: `${unit}:${value}` };
}

// Closed vocabularies for a field and its mutually exclusive values. A status
// of the review is not a status of the control that was reviewed.
const toggle = [/\benabled\b|(?<!비)활성화|사용\s*중/i, /\bdisabled\b|비활성화|사용\s*안\s*함/i];
const fields = [
  [/\baudit\s+log(?:ging|s)?\b|감사\s*(?:로깅|로그)/i, toggle],
  [/\bpublic\s+sharing\b|공개\s*공유/i, toggle],
  [/\breview\s+status\b|검토\s*상태/i, [/\bpending\b|대기/i, /\bcomplete[d]?\b|완료/i]],
  [/\baccess\s+review\b|접근\s*(?:권한\s*)?검토/i,
    [/\b(?:staff|employees?)\b|직원/i, /\b(?:outsiders?|external users?|guests?)\b|외부인|외부\s*사용자/i], /\bonly\b|뿐|한정|만(?:[이입\s.]|$)/i],
  [/\b(?:paper|printed)\s+receipts?\b|종이\s*영수증/i, [/\boptional\b|선택/i, /\b(?:required|mandatory|compulsory)\b|필수|의무/i]],
  [/\bwithdraw(?:al|n)?\b|철회/i, [/\bbefore\s+approval\b|승인\s*전/i, /\bafter\s+approval\b|승인\s*후/i]],
];

function property(text) {
  let fact;
  for (const [label, states, qualifier] of fields) {
    if (!label.test(text) || (qualifier && !qualifier.test(text))) continue;
    const [a, b] = states.map(re => re.test(text));
    if (a === b) continue;
    if (fact) return null;
    fact = { key: label, value: a };
  }
  return fact;
}

const application = /신청|접수|\bapplications?\b/i;
const processing = /처리|\bprocess(?:ing|ed)?\b/i;
function periodKey(text, context = text) {
  if (/보존|보관|\bretention\b/i.test(text)) {
    const logs = /로그|\blogs?\b/i.test(text);
    const archive = /아카이브|보관본|\barchives?\b/i.test(text);
    if (logs !== archive) return logs ? 'logs' : 'archive';
  }
  if (!application.test(text) || !processing.test(context)) return null;
  const normal = /일반|표준|\b(?:standard|regular|normal)\b/i.test(text);
  const urgent = /긴급|급행|\b(?:urgent|expedited|rush)\b/i.test(text);
  return normal === urgent ? null : normal ? 'regular' : 'urgent';
}

const clean = s => s.replace(/\*\*|`/g, '').trim().toLowerCase();
const cells = s => /^\s*\|.*\|\s*$/.test(s) ? s.trim().slice(1, -1).split('|').map(clean) : null;
function headerAt(line, next) {
  const header = cells(line);
  if (!header || header.length < 2 || header.length > 32 || !next || next.length > 4096) return null;
  const separator = cells(next);
  return separator?.length === header.length && separator.every(cell => /^:?-+:?$/.test(cell)) ? header : null;
}

function mentions(line, label) {
  const start = line.indexOf(label);
  if (!label || start < 0 || /[\w가-힣]/.test(line[start - 1] ?? '')) return false;
  const next = line[start + label.length] ?? '';
  return !/\w/.test(next) && (!/[가-힣]/.test(next) || /[률율자는은이가을를의와과수]/.test(next));
}

function tableValue(table, row, column) {
  const index = table.header.indexOf(column);
  if (index <= 0 || table.header.lastIndexOf(column) !== index) return null;
  return table.rows.get(row)?.[index] ?? null;
}

// `지난달보다 5건 늘었다` tells a difference, `31건으로 늘었다` the value itself.
const difference = /(?:보다|차이|늘었|늘어|줄었|줄어|증가|감소|\b(?:more|less|fewer) than\b|\b(?:in|de)creased by\b)/i;
const reached = /\d\s*[^\s\d]{0,3}?(?:으로|로)\s/;
const total = /합계|합산|총계|\b(?:sum|total)\b/i;
// `북부 소계`, `지점소계`, `소계액`; not a word that only holds the letters (`중소계열사`, `소계획`).
const subtotal = /소계(?:액|금액)?(?![가-힣])|\bsubtotals?\b/i;
// The two ends of one movement or deal, or two hands on one document: the same names stand under both.
const opposites = [
  [/출발|발신|발송|보내|보낸|\b(?:from|origin|departures?|sender|source)\b/, /도착|수신|수령|받는|받은|\b(?:to|destination|arrivals?|recipient|receiver)\b/],
  [/출고|\boutbound\b/, /입고|\binbound\b/],
  [/판매|매출|\bseller\b/, /구매|매입|\bbuyer\b/],
  [/작성|\bauthor\b/, /검토|승인|\b(?:reviewer|approver)\b/],
];
// Whether the first columns name the same things. A heading may be reworded (`지점`, `지점명`) or
// translated (`branch`); then a row that agrees with the source ties the two tables together.
function sameKey(table, header, lines, from, deadline) {
  const a = header[0], b = table.header[0];
  if (a === b) return true;
  if (opposites.some(([p, q]) => p.test(a) && q.test(b) || q.test(a) && p.test(b))) return false;
  if (a && b && (a.includes(b) || b.includes(a))) return true;
  for (let i = from; i < lines.length && lines[i].length <= 4096; i++) {
    const row = cells(clean(lines[i]));
    if (!row || Date.now() > deadline) return false;
    if (checkTable(table, '', header, row, null, deadline)) return true;
  }
  return false;
}

function checkTable(table, line, header, row, figure, deadline) {
  if (row) {
    if (!header || row.length !== header.length || !table.rows.has(row[0])) return null;
    let checked = false;
    for (let i = 1; i < row.length; i++) {
      if (!/\d/.test(row[i])) continue;
      const given = scalar(row[i]);
      const source = tableValue(table, row[0], header[i]);
      if (!given || !source || given.family !== source.family) return null;
      if (!agrees(given, source.value)) return false;
      checked = true;
    }
    return checked && !/\d/.test(row[0]) ? true : null;
  }
  if (!figure) return null;
  const columns = table.header.slice(1).filter(name => mentions(line, name));
  if (!columns.length) return null;
  let key;
  for (const label of table.rows.keys()) {
    if (Date.now() > deadline) return null;
    if (!mentions(line, label)) continue;
    if (key) return null;
    key = label;
  }
  if (total.test(line) && !key && columns.length === 1 && figure.family !== '%' && table.rows.size > 1) {
    let sum = 0;
    for (const label of table.rows.keys()) {
      if (Date.now() > deadline || total.test(label) || subtotal.test(label)) return null;
      const value = tableValue(table, label, columns[0]);
      if (!value || value.family !== figure.family) return null;
      sum += value.value;
    }
    return agrees(figure, sum);
  }
  if (!key || (difference.test(line) && !reached.test(line))) return null;
  if (columns.length === 2 && figure.family === '%') {
    const numerator = columns.find(name => ['률', '율', ' rate'].some(tail => line.includes(name + tail)));
    const basis = columns.find(name => name !== numerator);
    if (!numerator || !/기준|대비|\b(?:of|base|among)\b/.test(line)) return null;
    const top = tableValue(table, key, numerator);
    const bottom = tableValue(table, key, basis);
    if (!top || !bottom?.value || top.family !== bottom.family) return null;
    return agrees(figure, 100 * top.value / bottom.value, true);
  }
  if (columns.length !== 1) return null;
  const value = tableValue(table, key, columns[0]);
  return value && value.family === figure.family ? agrees(figure, value.value) : null;
}

const price = /단가|개당|\bunit price\b/i;
const quantity = /수량|\b(?:quantity|qty)\b/i;
const discount = /할인|\bdiscount\b/i;
const shipping = /배송비|운송비|\b(?:shipping|delivery)\b/i;
const weight = /중량|무게|\bweight\b/i;
function recordEstimate(estimate, text, figure) {
  if (price.test(text) && figure.family === 'krw') remember(estimate, 'price', figure.value);
  if (quantity.test(text) && ['units', ''].includes(figure.family)) remember(estimate, 'count', figure.value);
  if (figure.family === '%' && discount.test(text) && figure.value <= 100) remember(estimate, 'percent', figure.value);
  if (figure.family === 'krw' && shipping.test(text) && /별도|제외|\b(?:extra|separate|excluded)\b/i.test(text)) remember(estimate, 'shipping', figure.value);
  if (figure.family === 'mass' && weight.test(text)) remember(estimate, 'mass', figure.value);
}

function finishEstimate(facts, estimate) {
  for (const [key, value] of estimate) remember(facts, key, value);
  const count = estimate.get('count'), each = estimate.get('price');
  if (count == null || each == null) return;
  const subtotal = count * each;
  remember(facts, 'subtotal', subtotal);
  const percent = estimate.get('percent'), fee = estimate.get('shipping');
  if (percent == null) return;
  const net = subtotal * (100 - percent) / 100;
  remember(facts, 'net', net);
  if (fee != null) remember(facts, 'final', net + fee);
}

function checkEstimate(facts, line, figure) {
  if (figure?.family === 'mass' && weight.test(line)) return agrees(figure, facts.get('mass'), /약|대략|≈|\b(?:about|approximately)\b/i.test(line));
  const before = /할인\s*전|\b(?:before discount|subtotal)\b/i.test(line);
  const after = /할인\s*후|\b(?:after discount|discounted)\b/i.test(line);
  if (figure?.family === 'krw') {
    if (price.test(line) && !after) return agrees(figure, facts.get('price'));
    if (shipping.test(line) && /포함|더하|합산|\binclud(?:es?|ing)\b/i.test(line) && /최종|총액|합계|\btotal\b/i.test(line)) return agrees(figure, facts.get('final'));
    if (before !== after && !shipping.test(line) && /합계|금액|총액|\b(?:total|subtotal|amount)\b/i.test(line)) return agrees(figure, facts.get(before ? 'subtotal' : 'net'));
  }
  if (before === after || !line.includes('=') || shipping.test(line)) return null;
  const terms = [...line.matchAll(amount)];
  if (terms.length !== 3 || !terms.every(precise) || /\d/.test(line.replace(amount, ''))) return null;
  const between = i => line.slice(terms[i].index + terms[i][0].length, terms[i + 1].index).trim();
  if (!/^[×*x]$/i.test(between(0)) || between(1) !== '=') return null;
  const [left, right, result] = terms.map(number);
  if (left.family || right.family || result.family !== 'krw') return null;
  const expected = facts.get(before ? 'subtotal' : 'net');
  if (expected == null) return null;
  const a = facts.get(before ? 'price' : 'subtotal');
  const b = facts.get(before ? 'count' : 'percent');
  if (a == null || b == null) return null;
  const factor = before ? b : (100 - b) / 100;
  return ((left.value === a && right.value === factor) || (left.value === factor && right.value === a)) && agrees(result, expected);
}

// A single summary record has no row ambiguity. Multi-row tables require a
// separate row key; never flatten their columns into a list of allowed values.
function summaryFields(fields, text) {
  const rows = csvRecords(text);
  let header, values;
  try {
    header = rows.next().value;
    values = rows.next().value;
    if (!values || header.length > 100 || header.length !== values.length || !rows.next().done) return;
  } catch { return; }
  for (const [i, cell] of header.entries()) {
    const label = clean(cell).match(/^([\p{L}_][\p{L}_ ]{1,47}?)\s*(?:\(([^()]+)\))?$/u);
    if (!label || !/^\s*(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?\s*$/.test(values[i])) continue;
    const unit = label[2] ?? (/(?:비용|수수료|금액|매출|가격|요금|원가|단가)$/.test(label[1]) ? '원'
      : /(?:건수|신청|접수|승인|반려|보류|취소|처리|발생|count|requests?)$/.test(label[1]) ? '건' : '');
    if (!unit) continue;
    const source = scalar(values[i].trim() + unit);
    if (source?.family) remember(fields, label[1], source);
  }
}

function checkSummary(fields, line) {
  const numbers = [...line.matchAll(amount)];
  if (!numbers.length || numbers.length > 32 || /\d/.test(line.replace(amount, ''))) return;
  const labels = [];
  for (const [name, value] of fields) {
    const at = line.indexOf(name);
    if (at < 0 || /[\w가-힣]/.test(line[at - 1] ?? '')) continue;
    const rest = line.slice(at + name.length);
    if (/^[\w가-힣]/.test(rest) && !/^(?:은|는|이|가|의|을|를|로|으로|됐|되|했)/.test(rest)) continue;
    labels.push({ at, value });
  }
  if (labels.length !== numbers.length) return;
  labels.sort((a, b) => a.at - b.at);
  for (const [i, token] of numbers.entries()) {
    const { at, value } = labels[i];
    if (!value || !precise(token) || !token[3] || Math.abs(at - token.index) > 32 ||
        at < (numbers[i - 1]?.index ?? 0) || at > (numbers[i + 1]?.index ?? Infinity)) return;
    const given = number(token);
    if (given.family !== value.family || !agrees(given, value.value)) return false;
  }
  return true;
}

function collect(sources, deadline) {
  const facts = new Map(), schedules = new Map(), summaries = new Map(), tables = [];
  let size = 0;
  for (const { name, text } of sources) {
    size += text.length;
    if (size > 200 * 1024 || Date.now() > deadline) return null;
    if (/\.csv$/i.test(name)) summaryFields(summaries, text);
    const lines = text.split(/\r?\n/);
    let table, zone, estimate = new Map();
    for (let i = 0; i < lines.length; i++) {
      if (Date.now() > deadline || lines[i].length > 4096) return null;
      const line = clean(lines[i]);
      const row = cells(line);
      if (table && row) {
        if (row.length === table.header.length) remember(table.rows, row[0], row.map(scalar));
        else table.rows.set('', null);
        continue;
      }
      table = null;
      if (row) {
        const header = headerAt(line, lines[i + 1]);
        if (header) {
          table = { header, rows: new Map() };
          tables.push(table);
          i++;
        }
        continue;
      }
      if (line.startsWith('#')) {
        zone = zoneOf(line);
        finishEstimate(facts, estimate);
        estimate = new Map();
        continue;
      }
      if (!line || uncertain.test(line)) continue;
      const state = property(line);
      if (state) remember(facts, state.key, state.value);
      const measured = quantityKey(line);
      if (measured) remember(facts, measured.key, measured.quantity);
      if (!/\d/.test(line)) continue;
      addSchedule(schedules, line, zone);
      for (const clause of line.split(/[,;](?!\d)/)) {
        if (Date.now() > deadline) return null;
        const figure = scalar(clause);
        if (!figure) continue;
        if (figure.family === 'time') remember(facts, periodKey(clause, line), figure.value);
        else recordEstimate(estimate, clause, figure);
      }
    }
    finishEstimate(facts, estimate);
  }
  return { facts, schedules, tables, summaries };
}

export function documentFindings({ lines, sources = [], deadline = Infinity }) {
  const findings = [], supported = new Set();
  const evidence = sources.length && collect(sources, deadline);
  if (!evidence) return { findings, supported };
  const { facts, schedules, tables, summaries } = evidence;
  let header, keyed;
  for (let i = 0; i < lines.length; i++) {
    if (Date.now() > deadline) break;
    const raw = lines[i];
    if (raw.length > 4096) { header = null; continue; }
    const line = clean(raw);
    const row = cells(line);
    if (!row) header = null;
    else if (!header) {
      header = headerAt(line, lines[i + 1]);
      if (header) {
        i++;
        keyed = tables.filter(table => sameKey(table, header, lines, i + 1, deadline));
      }
      continue;
    }
    if (!line || uncertain.test(line)) continue;
    const lineNo = i + 1;
    const state = property(line);
    let rule;
    if (state && facts.get(state.key) != null && facts.get(state.key) !== state.value) rule = 'document-state';
    let verified = false;
    const measured = !row && quantityKey(line);
    if (measured && facts.get(measured.key) != null) {
      if (facts.get(measured.key) === measured.quantity) verified = true;
      else rule ??= 'document-quantity';
    }
    if (/\d/.test(line)) {
      const figure = scalar(line.replace(/\[[a-z]+-?\d+\]/gi, ''));
      const check = (name, result) => {
        if (result === false) rule ??= name;
        if (result === true) verified = true;
      };
      if (!row) {
        if (summaries.size) check('document-table', checkSummary(summaries, line));
        if (figure?.family === 'time') check('document-period', agrees(figure, facts.get(periodKey(line))));
        if (schedules.size) check('document-schedule', checkSchedule(schedules, line));
        if (facts.size) check('document-estimate', checkEstimate(facts, line, figure));
      }
      let verdict;
      for (const table of row ? keyed : tables) {
        if (Date.now() > deadline) break;
        const result = checkTable(table, line, header, row, figure, deadline);
        if (result == null) continue;
        if (verdict != null && verdict !== result) { verdict = null; break; }
        verdict = result;
      }
      if (Date.now() > deadline) break;
      check('document-table', verdict);
    }
    if (rule) findings.push({ line: lineNo, kind: rule, rule });
    else if (verified && !/\[|(?:두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무)\s*(?:건|명|곳|회|차례)/.test(line)) supported.add(lineNo);
  }
  return { findings, supported };
}
