// What a table or log holds, counted on this machine and put behind the result of reading it: rows, blanks, repeated
// keys, sums, counts by group, first and last time. Every figure is said to be over the whole file and without a
// condition. A column is added up only where its name says that it holds amounts; where the file is not read for
// certain (no heading, a unit that differs from row to row), nothing is said of it.
//
// The block is this plugin's own words and no evidence: transcript-text.mjs takes it out of a recorded result again.

import { closeSync, openSync, readSync } from 'node:fs';
import { fileTable } from './evidence/records.mjs';
import { canon, decimal, sumDecimals, text } from './evidence/values.mjs';
import { hasInjection } from './guards/injection.mjs';
import { redactSecrets } from './guards/redact.mjs';
import { FACTS_END, FACTS_START } from './guards/transcript-text.mjs';
import { oneLine } from './util.mjs';

export const FACTS_MAX = 600;
export const TABLE_FILE = /\.(?:csv|tsv|jsonl?|log|txt)$/i;
const ROWS_MIN = 5, GROUPS_MAX = 6, COUNT_MAX = 64 * 1024 * 1024;
const ADDS_UP = /금액|매출|비용|지출|수입|입금|출금|차변|대변|급여|수당|수량|건수|인원|합계|무게|중량|세액|공급가|액(?![가-힣])|(?:^|[_\s(])(?:amounts?|won|krw|usd|eur|qty|quantity|cost|sales|revenue|expenses?|fees?|paid|salary|pay|debit|credit|total|bytes|weight|cnt|count)(?:$|[_\s()])/iu;
const MONEY = /액$|금|매출|비용|지출|급여|amount|won|krw|usd|eur|cost|sales|revenue|paid|salary/iu;
// Named like an amount and added up to nothing: a balance, a price for one, a share.
const NO_SUM = /잔액|잔고|누계|누적|단가|평균|비율|율$|balance|cumul|running|unit|price|rate|ratio|avg|average|mean|percent|%|(?:^|_)id$/iu;
const UNIT_COLUMN = /^(?:통화|단위|currency|unit|units)$/iu;
const TOTAL_ROW = /^(?:합계|총계|총합계?|소계|누계|계|(?:grand |sub)?total|sum)$/iu;
const KEY = /(?:^|[_\s])(?:id|no|key|code|number)$|번호$|코드$|^#$/iu;
// What kind of row it is: a total that mixes them answers few questions.
const KIND = /상태|구분|종류|유형|분류|^(?:status|state|type|kind|category|event|action|direction)$|[._](?:status|state|type|kind)$/iu;
// Numbers that order or date a row and measure nothing.
const ORDINAL = /^(?:seq|epoch\w*|ts|timestamp|year|zip|순번|연번|연도|년도|우편번호)$/iu;
// Whose address or number it is: counted, never spelled out.
const CONTACT = /^(?:\+?\d[\d ()-]{7,}\d|[^\s@]+@[^\s@]+)$/;
const TIME = /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/;
const LEVEL = /(?:^|[\s[|:])(TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERROR|CRITICAL|FATAL)(?=$|[\s\]|:,])/;
const LOG_TIME = /^\[?(\d{4}[-/]\d{2}[-/]\d{2}[T ]\d{2}:\d{2}(?::\d{2})?)/;

const comma = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
function written({ digits, scale }) {
  const sign = digits < 0n ? '-' : '', all = String(digits < 0n ? -digits : digits).padStart(scale + 1, '0');
  const rest = scale ? all.slice(-scale).replace(/0+$/, '') : '';
  return `${sign}${comma(scale ? all.slice(0, -scale) : all)}${rest ? `.${rest}` : ''}`;
}
const nameOf = (name) => oneLine(text(name), 40);
// By name and all of them: which is the most frequent is read off the figures. A ranking by count here would be the answer to a
// question of the self-test (test/adv-bench-r3.test.mjs).
const tell = (map) => [...map].sort(([a], [b]) => (a < b ? -1 : 1));

// How many line breaks a file has that is too large to be read as a table; null where it is larger still.
export function countLines(path, size) {
  if (size > COUNT_MAX) return null;
  const fd = openSync(path, 'r'), part = Buffer.allocUnsafe(1024 * 1024);
  let lines = 0, last = 10;
  try {
    for (let n; (n = readSync(fd, part, 0, part.length, null)) > 0;) {
      for (let at = part.indexOf(10); at >= 0 && at < n; at = part.indexOf(10, at + 1)) lines += 1;
      last = part[n - 1];
    }
  } finally { closeSync(fd); }
  return lines + (last === 10 ? 0 : 1);
}

// The sentences about one file, the most telling first. `part`: the result showed only some of it.
function sentences(name, body, part) {
  const t = fileTable(name, body);
  if (!t || t.unsure) return [];
  if (t.kind === 'lines') return /\.(?:log|txt)$/i.test(name) ? logLines(t.rows.map((r) => r.fields.line), part) : [];
  const head = t.kind === 'chat' ? ['sender', 'at'] : t.header;
  const totals = t.rows.filter((r) => head.slice(0, 3).some((h) => TOTAL_ROW.test(text(r.fields[h]))));
  const rows = totals.length ? t.rows.filter((r) => !totals.includes(r)) : t.rows;
  if (rows.length < ROWS_MIN) return [];
  const unit = t.kind === 'chat' ? '메시지' : '자료 행', out = [];
  out.push(`${unit} ${comma(rows.length)}개${t.kind === 'csv' ? '(머리글 뺌)' : ''}${part ? ', 위에 보인 것은 일부다' : ''}.`);
  if (totals.length) out.push(`합계·소계 행 ${totals.length}개는 빼고 셌다.`);
  if (t.uneven) return [...out, `칸 수가 머리글과 다른 행이 ${rows.filter((r) => r.odd).length}개 있어 열은 셈하지 않았다.`];

  const columns = head.filter((h) => !t.cutColumns?.has(h)).map((h) => {
    const cells = rows.map((r) => text(r.fields[h])), held = cells.filter(Boolean), counts = new Map();
    for (const c of held) counts.set(c, (counts.get(c) ?? 0) + 1);
    return { name: h, cells, held, counts };
  });
  const blanks = columns.filter((c) => c.held.length < rows.length).map((c) => `${nameOf(c.name)} ${rows.length - c.held.length}`);
  const key = columns.find((c) => KEY.test(c.name) && c.counts.size < c.held.length && c.counts.size > c.held.length * 0.8);
  if (key) out.push(`두 번 이상 나온 ${nameOf(key.name)}: ${comma([...key.counts.values()].filter((n) => n > 1).length)}개(서로 다른 값 ${comma(key.counts.size)}개).`);
  // A column without a value that comes twice leaves no two rows alike.
  if (t.kind !== 'chat' && !columns.some((c) => c.counts.size === rows.length)) {
    const alike = rows.length - new Set(rows.map((r) => JSON.stringify(head.map((h) => r.fields[h])))).size;
    if (alike) out.push(`모든 칸이 같은 행이 ${comma(alike)}개 더 있다.`);
  }
  if (blanks.length) out.push(`빈칸: ${blanks.slice(0, 5).join(', ')}.`);

  // Amounts in different units are not added up.
  const mixed = columns.some((c) => UNIT_COLUMN.test(c.name) && c.counts.size > 1);
  const sums = mixed ? [] : columns.filter((c) => ADDS_UP.test(c.name) && !NO_SUM.test(c.name) && !KEY.test(c.name) && c.held.length && [...c.counts.keys()].slice(0, 20).every((v) => decimal(v) !== null)).map((c) => ({ ...c, figures: c.cells.map((v) => (v ? decimal(v) : undefined)) }))
    .filter((c) => c.figures.every((d) => d !== null)).map((c) => ({ ...c, total: sumDecimals(c.figures.filter(Boolean)) }));
  const groups = columns.filter((c) => c.counts.size > 1 && c.counts.size <= GROUPS_MAX && c.held.length >= c.counts.size * 1.5 && !KEY.test(c.name) && [...c.counts.keys()].every((v) => v.length <= 20 && !CONTACT.test(v) && !TIME.test(canon(v)) && decimal(v) === null && !hasInjection(v))).sort((a, b) => KIND.test(b.name) - KIND.test(a.name));
  const mixes = groups.filter((c) => KIND.test(c.name)).map((c) => nameOf(c.name));
  if (sums.length) out.push(`열 전체의 합${mixes.length ? `(${mixes.join('·')} 가리지 않음)` : ''}: ${sums.slice(0, 4).map((c) => `${nameOf(c.name)} ${written(c.total)}`).join(', ')}.`);
  for (const c of groups.slice(0, 3)) {
    const of = sums.find((x) => MONEY.test(x.name)) ?? sums[0], by = new Map([...c.counts.keys()].map((v) => [v, []]));
    if (of) for (const [i, v] of c.cells.entries()) if (v && of.figures[i]) by.get(v).push(of.figures[i]);
    out.push(`${nameOf(c.name)}별 ${t.kind === 'chat' ? '메시지' : '행'} 수${of ? `(그 행들의 ${nameOf(of.name)} 합)` : ''}: ${tell(c.counts).map(([v, n]) => `${v} ${comma(n)}${of ? `(${written(sumDecimals(by.get(v)))})` : ''}`).join(', ')}.`);
  }
  // The smallest and the largest of what is measured, and how many rows a month has: what a ranking or a period is
  // most often got wrong by.
  const ends = columns.filter((c) => !KEY.test(c.name) && !ORDINAL.test(c.name) && c.counts.size > 2 && [...c.counts.keys()].every((v) => decimal(v) !== null)).slice(0, 3).map((c) => {
    const at = [...c.counts.keys()].reduce(([low, high], v) => { const n = Number(v.replace(/,/g, '')); return [n < low[0] ? [n, v] : low, n > high[0] ? [n, v] : high]; }, [[Infinity], [-Infinity]]);
    return `${nameOf(c.name)} ${at.map(([, v]) => written(decimal(v))).join('~')}`;
  });
  if (ends.length) out.push(`열의 최소~최대: ${ends.join(', ')}.`);
  // Rows are not people: how many different ones a column of names holds.
  const names = columns.filter((c) => !groups.includes(c) && !KEY.test(c.name) && c.counts.size < c.held.length && c.counts.size > 1 && [...c.counts.keys()].slice(0, 40).every((v) => (CONTACT.test(v) || decimal(v) === null) && !TIME.test(canon(v)) && v.length <= 40));
  if (names.length) out.push(`서로 다른 값의 수: ${names.slice(0, 3).map((c) => `${nameOf(c.name)} ${comma(c.counts.size)}`).join(', ')}.`);
  for (const c of columns) {
    if (!c.held.length || !TIME.test(canon(c.held[0]))) continue;
    const at = [...c.counts].map(([v, n]) => [canon(v), n]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    if (!at.every(([v]) => TIME.test(v) && v.length === at[0][0].length)) continue;
    out.push(`${nameOf(c.name)}: ${at[0][0]} ~ ${at.at(-1)[0]}.`);
    const months = new Map();
    for (const [v, n] of at) months.set(v.slice(0, 7), (months.get(v.slice(0, 7)) ?? 0) + n);
    if (months.size > 1 && months.size <= 12) out.push(`${nameOf(c.name)} 월별 행 수: ${[...months].map(([m, n]) => `${m} ${comma(n)}`).join(', ')}.`);
    break;
  }
  return out;
}

// A log in which nearly every line says how grave it is.
function logLines(lines, part) {
  if (lines.length < ROWS_MIN) return [];
  const counts = new Map(), times = [];
  for (const line of lines) {
    const level = LEVEL.exec(line.slice(0, 120))?.[1], at = LOG_TIME.exec(line)?.[1];
    if (level) counts.set(level, (counts.get(level) ?? 0) + 1);
    if (at) times.push(at);
  }
  const levelled = [...counts.values()].reduce((a, b) => a + b, 0), timed = times.length >= lines.length / 2;
  if (!timed && levelled < lines.length * 0.5) return [];
  const out = [`빈 줄을 뺀 줄 ${comma(lines.length)}개${part ? ', 위에 보인 것은 일부다' : ''}.`];
  if (levelled) out.push(`단계 낱말이 있는 줄: ${tell(counts).map(([v, n]) => `${v} ${comma(n)}`).join(', ')}${levelled < lines.length ? `, 없는 줄 ${comma(lines.length - levelled)}` : ''}.`);
  if (timed) { times.sort(); out.push(`시각이 적힌 줄의 처음과 끝: ${times[0]} ~ ${times.at(-1)}.`); }
  return out;
}

const LEAD = (name) => `${FACTS_START} ${name} 파일 전체를 이 PC에서 센 값이다.`;
const TAIL = `기간·상태 같은 조건을 건 값은 아니다. 그런 값은 원본을 끝까지 읽는 스크립트로 센다. ${FACTS_END}`;

// The block for a file as read, or null where there is nothing to add. `lines`: of a file too large for a table.
export function tableFacts(name, body, { part = false, lines = null } = {}) {
  const shown = oneLine(text(name).split(/[\\/]/).pop(), 60);
  const all = lines !== null ? [`줄 ${comma(lines)}개(머리글·빈 줄 넣음)${part ? ', 위에 보인 것은 일부다' : ''}. 커서 줄만 셌다.`] : sentences(name, body, part);
  if (!all.length) return null;
  let out = LEAD(shown);
  for (const sentence of all) if (out.length + sentence.length + TAIL.length + 2 <= FACTS_MAX) out += ` ${sentence}`;
  out = redactSecrets(`${out} ${TAIL}`).text.replace(/[\r\n]+/g, ' ');
  return hasInjection(out) ? null : out;
}
