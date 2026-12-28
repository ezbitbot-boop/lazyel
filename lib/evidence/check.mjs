// A report checked against the evidence of its conversation (docs/evidence-markers.md §4-7).
// Markers are recomputed from the rows the conversation saw; the weaker citation forms a task
// may ask for (`[source:file:line]`, a quoted query) are checked for what they can carry; verdict
// lines are held to what the kind of evidence can show. No sentence is interpreted.

import { otherSense, secondReading } from './reading/index.mjs';
import { withoutPeriods } from './reading/periods.mjs';
import { saysOpposite } from './reading/opposite.mjs';
import { ROW_ID, otherUnitWord, spansOf } from './reading/senses.mjs';
import { against } from './against.mjs';
import { columnKey, condition } from './reading/markers.mjs';
import { DATA_FILE, distance, gluedLatin, wrongFile } from './reading/names.mjs';
import { inWords } from './reading/line-figures.mjs';
import { sqlKey } from './commands.mjs';
import { COUNT_UNIT, KO_UNITS, STAMP, canon, coarser, decimal, exifClock, includes, isFigure, koClock, koDecimal, koNumber, lineValues, negated, number, ordered, otherCode, roundsTo, same, sameDecimal, shortDay, sumDecimals, text, toldHours, toTheMinute, unitKey, validStamp, wallClock, zonedInstant, zoneOf } from './values.mjs';

const BLOCK = true;
const finding = (line, kind, rule, block = BLOCK) => ({ line, kind, rule, block });
const UNKNOWN = /미확인|확인하지\s*못|확인\s*불가|확인되지\s*않|알\s*수\s*없|not verified|unverified|could not (?:verify|confirm|determine)|not confirmed|unable to (?:verify|confirm|determine)/iu;
// Words that speak for a whole. `총 7,975건` and `total` mostly mean a sum, not "every one":
// SOFT_ALL. `두 대장 모두` is "both of the two", which the line names.
// `오전부터` holds the letters of `전부`, and 전수진 and 김유일 are people.
const ALL_WORDS = /전체|전부(?!터)|모두|모든|(?<![가-힣])유일(?=[한하이무]|[^가-힣]|$)|(?<![가-힣])전수(?=조사|검|확인|로|를|[^가-힣]|$)|뿐(?:이|입|임|$|\s)|\b(?:all|every|entire|only)\b/iu;
const SOFT_ALL = /(?<![가-힣])총(?=\s*\d|\s)|\btotal\b/iu;
const BOTH = /(?:두|세|네|다섯|여섯|둘|셋|넷|양|\d+)\s?(?:개|건|명|곳|장|쪽)?\s?[가-힣A-Za-z]{0,8}\s?(?:모두|전부)|\b(?:both|all\s+(?:two|three|four|five|\d+))\b/giu;
// 'all' where the line speaks for a whole, 'soft' where it may only be giving a total, else null.
// A clause that says what was not looked at (`전체 건수는 확인하지 못했다`) speaks for no whole.
const UNSEEN = /(?:확인(?:하|할|해)|보(?:지|았|려|면|기)|본\s|읽|파악|검토|조회|단정|말할|열어)[^.]{0,10}(?:못|않|없|아니)|까지(?:만)?\s*(?:읽|본|보|확인|열)|(?:앞|일)부분?만|따로|별도로|\b(?:not|only)\s+(?:read|seen|checked|opened)\b/u;
// `paid일 뿐 아니라`, `read-only`, `not only … but` speak for no whole.
const NO_WHOLE = /뿐(?:만)?\s*(?:이\s*)?아니라|\bread[- ]?only\b|\bnot\s+only\b/giu;
const wholeness = (line) => { const rest = line.replace(NO_WHOLE, ' ').split(/(?<=[.。:;])\s+|[()]|(?<=지만|으나|므로|고)\s+/u).filter((clause) => !UNSEEN.test(clause)).join(' ').replace(BOTH, ' '); return ALL_WORDS.test(rest) ? 'all' : SOFT_ALL.test(rest) ? 'soft' : null; };
// One picked out of many, and what speaks for all of them without a word of ALL_WORDS.
const PICKED = /(?<!\d)\d{1,3}\s?위(?!\p{L}{0,2}\s*(?:부터|까지))|가장\s|최(?:고|대|저|소)|\b(?:largest|highest|biggest|smallest|lowest|top|first|rank(?:s|ed)?)\b/iu;
// `A-77만` is only A-77; `9만` is ninety thousand.
const ALL_ELSE = /(?:(?<![\d천백십])|(?<=[A-Za-z][\w-]*\d))만(?:이|을|의|으로)?(?!\p{L})|밖에|오직|오로지|단지|하나같이|빠짐없이|예외\s*없|(?<!\p{L})(?:다|죄다|몽땅|온통)(?!\p{L})|100\s?%|\b(?:solely|exclusively|none|no\s+other|each)\b/iu;
const ABSENCE = /없(?:다|습니다|음|었|는|고|으며)|0\s?건|0\s?개|\b(?:no|none|not found|absent|zero)\b/iu;
// An amount written across Korean units: `21만 6천`, `4억 8천만`, `57만 1,097`.
const KO_AMOUNT = new RegExp(`(?:\\d[\\d,.]*\\s*${KO_UNITS}\\s*){2,}(?:\\d[\\d,]*)?|\\d[\\d,.]*\\s*${KO_UNITS}\\s*\\d[\\d,]*`, 'gu');
// Columns that hold running text rather than names.
const PROSE_COLUMN = /^(?:text|body|message|content|line|memo|value|digest)$/i;
// A name of two words or more, letters only (`Alpha Ray`, `José Park`): what a row may name.
const PERSON_NAME = /^\p{L}[\p{L}.'’-]*(?:\s+\p{L}[\p{L}.'’-]*)+$/u;
// A whole digest in a cell, and a run of hex digits on a line that may be part of one.
const HEX_DIGEST_CELL = /^(?:[0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{56}|[0-9a-f]{64}|[0-9a-f]{96}|[0-9a-f]{128})$/;
const HEX_PART = /(?<![0-9A-Za-z])[0-9a-fA-F]{6,128}(?![0-9A-Za-z])/g;
// `4월 8일`: a month and a day without a year.
const MONTH_DAY = /(?<!년\s{0,3})(?<![\d.\-/])(\d{1,2})월\s*(\d{1,2})일/gu;
// The zone a line names right after a time (`09:00 KST`, `…Z`, `(UTC+9)`) or just before it
// (`한국 시간 18:15`, `UTC 2026-05-10 15:30`, `한국 시간으로 같은 날 18:15`); null where it names none.
const ZONE_AFTER = /^\s*\(?\s*(Z(?![A-Za-z])|KST|JST|(?:UTC|GMT)(?:\s*[+-]\s*\d{1,2}(?::?\d{2})?)?|[+-]\d{2}:?\d{2})(?![A-Za-z])/;
const ZONE_BEFORE = /(KST|JST|UTC|GMT|한국\s*(?:표준)?\s*시(?:간|각)|일본\s*(?:표준)?\s*시(?:간|각)|협정\s*세계시|세계\s*표준시)\s*(?:으로는|으로|로는|로|기준(?:으로)?|상)?\s*[,(]?\s*(?:같은\s*날|당일|다음\s*날|이튿날|전날)?\s*$/u;
function zoneNear(line, at, length) {
  const after = ZONE_AFTER.exec(line.slice(at + length, at + length + 16).replace(/^`/, ''));
  const left = line.slice(Math.max(0, at - 64), at).replace(/`$/, '');
  const before = after ? null : ZONE_BEFORE.exec(left);
  const label = after?.[1] ?? before?.[1];
  if (label) return zoneOf(label.replace(/\s+/g, ''));
  const heading = /\((KST|UTC|JST)\)\s*[:：][^|:]*$/.exec(left);
  return heading ? zoneOf(heading[1]) : null;
}
// Whether a time as a line writes it (a date and time, a date, or a time of day) is the wall
// clock `wall` (`YYYY-MM-DD HH:MM:SS`), to the precision it is written with.
function stampFits(wall, stamp) {
  if (!wall) return false;
  const s = canon(stamp).replace(/\.\d+$/, '');
  if (/^\d{4}-\d{2}-\d{2} \d/.test(s)) return same(wall, s);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return wall.slice(0, 10) === s;
  if (/^\d{1,2}:\d{2}/.test(s)) return same(wall.slice(11), s.replace(/^(\d):/, '0$1:'));
  return false;
}

// --- markers ---------------------------------------------------------------------------------

// `[fact a=b c="d e"]` → { type, fields: Map<name, string[]>, start, end } or { error }.
export function markersIn(line) {
  const out = [];
  const re = /\[(fact-table|fact|verdict)(?=[\s\]])/g;
  for (let m; (m = re.exec(line));) {
    let i = m.index + m[0].length;
    const fields = new Map();
    let error = null;
    for (;;) {
      while (line[i] === ' ' || line[i] === '\t') i += 1;
      if (line[i] === ']') { i += 1; break; }
      const name = /^[A-Za-z][\w-]*/.exec(line.slice(i))?.[0];
      if (!name || line[i + name.length] !== '=') { error = 'syntax'; break; }
      i += name.length + 1;
      let value = '';
      // A multiword key can quote its value alone: key=name:"Camera Model Name".
      const prefix = name === 'key' && /^[^:\s"\]]+:(?=")/.exec(line.slice(i));
      if (prefix) { value = prefix[0]; i += value.length; }
      if (line[i] === '"') {
        let j = i + 1;
        for (; j < line.length && line[j] !== '"'; j += 1) {
          if (line[j] === '\\' && (line[j + 1] === '"' || line[j + 1] === '\\' && j !== i + 1)) j += 1;
          value += line[j];
        }
        if (j >= line.length) { error = 'syntax'; break; }
        i = j + 1;
      } else {
        const bare = /^[^\s\]]+/.exec(line.slice(i))?.[0] ?? '';
        if (!bare) { error = 'syntax'; break; }
        value = bare;
        i += bare.length;
      }
      if (!fields.has(name)) fields.set(name, []);
      else if (name !== 'key' && name !== 'where') { error = 'duplicate'; }
      fields.get(name).push(value);
    }
    out.push({ type: m[1], fields, start: m.index, end: error ? line.length : i, error });
    re.lastIndex = Math.max(re.lastIndex, i);
  }
  return out;
}

const one = (marker, name) => marker.fields.get(name)?.[0];
const OPS = new Set(['get', 'count', 'sum', 'min', 'max', 'avg', 'distinct', 'first', 'last', 'rank', 'absence', 'group', 'join', 'ratio', 'diff', 'compare']);
const AGGREGATES = new Set(['count', 'sum', 'min', 'max', 'avg', 'distinct', 'first', 'last', 'rank', 'absence', 'group', 'join']);
const CANONICAL_NUMBER = /^-?\d+(?:\.\d+)?$/;
function deniesFigure(line, n) {
  const lead = line.slice(Math.max(0, n.index - 32), n.index);
  if (/\b(?:not(?:\s+equal\s+to|\s+exactly)?|less than|greater than|more than|fewer than)\s*`?$/i.test(lead)) return true;
  let tail = line.slice(n.index + n.text.length, n.index + n.text.length + 40).replace(/^`/, '');
  if (n.unit) {
    const end = tail.indexOf(n.unit);
    if (end >= 0 && end <= 1) tail = tail.slice(end + n.unit.length);
  } else if (n.counted) tail = tail.replace(COUNT_UNIT, '');
  return /^(?:이|가|은|는|을|를)?\s*(?:아니(?:다|며|라|었|고|입)|(?:미만|초과)(?=[\s.,。)]|다|이|입|를|하|$))/u.test(tail);
}

// Ways of writing a value that read as something else: a minus sign of its own, a month and a day before
// the weekday (`5. 18.(월)`, not in `2026. 5. 18.(월)`), a score (`25:17`) where the markers of the line give
// its two numbers.
// The number of a table or an attachment of the report itself (`표 9 참조`) is no figure; `표 3개` counts.
const REFERENCE = /(?<![\p{L}\p{N}])((?:표|그림|도표|붙임|별지|별첨|부록|각주|Table|Figure|Fig\.|Appendix)\s?)(\d{1,3})(?![\d.,]*\d)(?!\s?(?:개|건|장|종|매|가지|명|회|번|부|쪽|행|줄|rows?\b|records?\b|items?\b|[~∼–=-]))/giu;
const spelledOut = (line, values) => line.replace(/(?<=[\s(|:]|^)−(?=\d)/gu, '-')
  .replace(/(?<![\d.]|\d{4}\.\s?)(\d{1,2})\.\s?(\d{1,2})\.(?=\s*\(\s*[월화수목금토일]\s*\))/gu, '$1월 $2일')
  .replace(/(?<![\d:.-])(\d{1,2}):(\d{1,2})(?![\d:])/g, (m, a, b) => ((Number(a) > 24 || Number(b) > 59) && values.has(a) && values.has(b) ? `${a} 대 ${b}` : m))
  .replace(REFERENCE, (m, word, n) => `${word}${' '.repeat(n.length)}`);

// Report lines that can hold a fact: not headings, fences, quotations.
function reportLines(report) {
  const lines = String(report).replace(/\r\n?/g, '\n').split('\n');
  const info = [];
  let fence = null, section = 0, block = null;
  for (const [i, raw] of lines.entries()) {
    // ``` ```…``` ``` on one line is code in the line, and opens nothing.
    if (fence) {
      // A fence with a language after it closes nothing.
      if (/^\s*(?:`{3,}|~{3,})\s*$/.test(raw) && raw.trim().startsWith(fence)) { fence = null; block = null; info.push({ i, raw, kind: 'fence', section }); } else { block.body.push(raw); info.push({ i, raw, kind: 'code', section }); }
      continue;
    }
    const open = /^\s*(```+(?![^\n]*`)|~~~+)/.exec(raw);
    if (open) { fence = open[1]; block = { section, line: i, body: [] }; info.push({ i, raw, kind: 'fence', section, block }); continue; }
    if (/^\s*#{1,6}\s/.test(raw)) { section += 1; info.push({ i, raw, kind: 'heading', section }); continue; }
    if (/^\s*>/.test(raw)) { info.push({ i, raw, kind: 'quote', section }); continue; }
    info.push({ i, raw, kind: raw.trim() ? 'text' : 'blank', section });
  }
  return info;
}

// --- evaluation ------------------------------------------------------------------------------

const sameCondition = (a, b) => (columnKey(a.field) === columnKey(b.field) || columnKey(a.field).replace(/^[\p{L}\p{N}_]+\./u, '') === columnKey(b.field).replace(/^[\p{L}\p{N}_]+\./u, '')) && a.op === b.op && same(a.value, b.value);

const PATH_FIELD = /^(?:file|path|fullname)$/i;
const DIGEST_FIELD = /^(?:digest|hash)$/i;
const WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|[\\/]{2})/;
const pathSpelling = (p) => String(p).replaceAll('\\', '/').replace(/^\/\/[?.]\/UNC\//i, '//').replace(/^\/\/[?.]\/(?=[a-z]:\/)/i, '').replace(/^\.\/+/, '').toLowerCase();
function sameCell(field, cell, value) {
  if (DIGEST_FIELD.test(field) && HEX_DIGEST_CELL.test(String(cell).toLowerCase())) return String(cell).toLowerCase() === String(value).toLowerCase();
  if (!PATH_FIELD.test(field) || !WINDOWS_PATH.test(String(cell))) return same(cell, value);
  const a = pathSpelling(cell), b = pathSpelling(value);
  return a === b || (!WINDOWS_PATH.test(value) && !b.startsWith('/') && a.endsWith(`/${b}`));
}
function holds(row, c) {
  if (!(c.field in row.fields)) return null;
  const cell = row.fields[c.field];
  if (c.op === '=') return sameCell(c.field, cell, c.value);
  if (c.op === '!=') return !sameCell(c.field, cell, c.value);
  if (c.op === '~') return includes(cell, c.value);
  const pair = ordered([cell, c.value]);
  if (!pair || pair[0] === pair[1] && coarser(cell, c.value)) return null;
  const [a, b] = pair;
  return c.op === '>' ? a > b : c.op === '>=' ? a >= b : c.op === '<' ? a < b : a <= b;
}

class Verdict extends Error {
  constructor(kind, rule, block = BLOCK) { super(rule); this.kind = kind; this.rule = rule; this.block = block; }
}
const mismatch = (rule = 'fact-mismatch') => new Verdict('fact', rule);
const unfit = (rule) => new Verdict('evidence', rule);
const malformed = (rule = 'marker-format') => new Verdict('marker', rule);
const undecided = (rule = 'fact-undecidable') => new Verdict('fact', rule, false);

// A narrowing the sentence itself states: the name it was narrowed to stands on the line. A
// number does not count: the line's own figures would stand in for it.
function stated(visible, value) {
  const v = text(value);
  return Boolean(visible) && v.length >= 2 && number(v) === null && text(visible).includes(v);
}

// The rows a marker's `src` names, with what narrowed them. Throws what makes them unusable.
const WC_COLUMNS = ['lines', 'words', 'chars', 'bytes'];
const namedColumns = (marker) => [one(marker, 'field'), one(marker, 'by'), one(marker, 'on'), ...['key', 'where'].flatMap((name) =>
  (marker.fields.get(name) ?? []).map((v) => name === 'key' ? v.split(':')[0] : condition(v)?.field))].filter(Boolean);
// `instead`: read these results as they stand, each `src` through this map (acrossChange), whatever
// became of its file.
function sourceRows(marker, store, before, { aggregate, versions, visible = '', instead = null }) {
  const refs = (one(marker, 'src') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!refs.length) throw malformed('marker-no-source');
  const tables = [];
  let unreadable = false;
  for (const ref of refs) {
    const found = store.find(ref, before);
    if (found.error === 'not-kept' || found.item?.crowded) throw new Verdict('evidence', 'evidence-not-kept', false);
    if (found.error) throw unfit(found.error === 'bad-id' ? 'marker-format' : found.error === 'id-check' ? 'evidence-id-check' : 'evidence-unknown');
    const item = instead?.get(found.item) ?? found.item;
    const standing = store.standing(item, before);
    if (standing === 'later') throw unfit('evidence-unknown');
    if (item.grade === 'failed') throw unfit('evidence-failed');
    // What the host showed of a binary file is not in the record: it cannot be read back here.
    if (item.unseen) throw new Verdict('evidence', 'evidence-unseen', false);
    // Every word of it was typed by this conversation: nothing was read.
    if (item.grade === 'typed' && !instead) throw unfit('evidence-self-input');
    if (item.grade === 'processed' && !instead) {
      // What this conversation's code worked out may be true and cannot be recomputed here. A
      // value that stands in that code as written was typed, not worked out: a longer value
      // anywhere in it, a short one where the code prints or writes it.
      const made = String(item.made ?? '');
      const typedIn = (value) => {
        const v = text(value);
        if (!v) return false;
        // `96000` may stand in the code as `96,000`.
        const spelled = [v, /^\d{4,}$/.test(v) ? v.replace(/\B(?=(\d{3})+$)/g, ',') : v].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
        const whole = `(?<![\\p{L}\\p{N}_.])(?:${spelled})(?![\\p{L}\\p{N}_]|\\.\\d|,\\d{3}(?!\\d))`;
        return new RegExp(v.length >= 3 ? whole : `\\b(?:print|printf|echo|puts|write|writeFileSync|console\\.log)\\b[^\\n;|]*${whole}`, 'u').test(made);
      };
      if ([one(marker, 'value'), one(marker, 'has')].some((v) => v !== undefined && typedIn(v))) {
        // `sed -i 's/12/96/'` types the value and leaves the rest of the file as it was.
        if (item.info?.grade !== 'processed' && item.writers?.every((w) => w.edit)) throw Object.assign(new Verdict('evidence', 'evidence-processed', false), { typedIn: true });
        throw unfit('evidence-self-input');
      }
      // A tool's edit says which words it put in (`w.made`), so a looked-up value that is not among them is
      // the file's own. Where the line does not give that very value, or the marker works a figure out of
      // rows that may be edited ones, it stays this conversation's word.
      if (item.writers?.some((w) => w.tool)) {
        const value = one(marker, 'value'), plain = String(visible).replace(/[`*]/g, '');
        const told = value !== undefined && (number(value) === null ? text(plain).includes(text(value)) : lineValues(plain).numbers.some((n) => isFigure(n, value)));
        if (aggregate || !told || new RegExp(`(?<![\\p{L}\\p{N}_.])${text(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'u').test(made)) throw unfit('evidence-self-input');
      }
      throw new Verdict('evidence', 'evidence-processed', false);
    }
    if (standing !== 'current' && !versions && !instead) throw new Verdict('evidence', 'evidence-stale', !(standing === 'stale' && store.onlyEdited(item, before)));
    // The file was read whole again with another content, and nothing says what changed it.
    if (!versions && !instead && store.outdated(item, before)) throw new Verdict('evidence', 'evidence-stale', false);
    const all = store.tablesOf(item);
    let table;
    if (found.index !== null) table = all[found.index - 1];
    else if (all.length <= 1) table = all[0] ?? store.emptyOf(item);
    else {
      // Several tables and no number: the one table that has the columns the marker names.
      const need = [one(marker, 'field'), one(marker, 'by'), one(marker, 'on'), ...(marker.fields.get('key') ?? []).map((k) => k.split(':')[0])].filter(Boolean);
      const fit = all.filter((t) => need.length && need.every((f) => t.header?.includes(f)));
      if (fit.length !== 1) throw undecided('fact-table-ambiguous');
      [table] = fit;
    }
    if (!table && (all.length || found.index !== null)) throw unfit('evidence-unknown');
    // `line` means the file as text, also where a table was made of it.
    if (table?.plain && !table.header.includes('line') && namedColumns(marker).includes('line')) table = table.plain;
    // An unreadable source cannot hide a later missing or ineligible source in the same marker.
    if (!table || table.kind === 'unreadable-columns') unreadable = true;
    else {
      if (tables.includes(table)) throw malformed('marker-format');
      tables.push(table);
    }
  }
  const conditions = (marker.fields.get('where') ?? []).map((w) => {
    const c = condition(w);
    if (!c) throw malformed();
    return c;
  });
  if (unreadable) throw undecided('evidence-table-unreadable');
  // What narrowed the evidence must be said before the marker may speak for a whole: in `where=`,
  // or, for a value that is only carried over, by the sentence naming what it was narrowed to. A
  // count, a sum or an absence must repeat the condition itself. A condition the evidence was
  // already narrowed by is not applied to its rows again: the column it names need not be in the
  // result.
  // `covered`: false where the command certainly narrowed what it showed and that was not said;
  // 'unclear' where the query's shape (a query inside a query, a union, a result that could not
  // be matched to its statement) leaves it open whether rows were left out; else true. A join by
  // itself leaves nothing out.
  let covered = true;
  const told = tables.map((table) => {
    const said = new Set();
    for (const narrow of table.narrow ?? []) {
      if (narrow.kind === 'where' && narrow.conditions) {
        for (const textual of narrow.conditions) {
          const c = condition(textual);
          const at = conditions.findIndex((f) => sameCondition(f, c));
          if (at >= 0) { if (!narrow.recheck || !table.header?.includes(c.field)) said.add(at); }
          else if (aggregate || !stated(visible, c.value)) covered = false;
        }
      } else if (narrow.kind === 'grep' && narrow.pattern) {
        const at = conditions.findIndex((f) => f.field === 'line' && f.op === '~' && f.value === narrow.pattern);
        if (at >= 0) { if (!narrow.recheck) said.add(at); }
        else if (aggregate || !stated(visible, narrow.pattern)) covered = false;
      } else if (narrow.kind === 'nested' || narrow.kind === 'unknown') {
        if (covered) covered = 'unclear';
      } else if (narrow.kind === 'unique' && narrow.counted && !aggregate && !RECORDS.test(visible)) {
        // `sort -u | wc -l` counts all the values there are, and not the records.
      } else if (narrow.kind !== 'distinct') covered = false;
    }
    return { table, said };
  });
  // A join of a narrowed result with another list: the condition one side was narrowed by need not be a
  // column of the other.
  const joined = one(marker, 'op') === 'join' ? new Set(told.flatMap(({ said }) => [...said])) : null;
  const parts = told.map(({ table, said }) => ({ table, filters: conditions.filter((c, at) => !said.has(at) && !(joined?.has(at) && table.header && !table.header.includes(c.field))) }));
  if (aggregate && covered === false) throw new Verdict('fact', 'fact-scope');
  if (aggregate && covered === 'unclear') throw undecided('fact-scope-unclear');
  // What stands among the rows without being one (a `total`, the folder itself, a line of context) is not counted.
  // `코드=7` counts no `007` where there is a `7`.
  const coded = (rows, filters) => filters.filter((c) => c.op === '=' && rows.some((r) => text(r.fields[c.field]) === text(c.value))).reduce((kept, c) => kept.filter((r) => !otherCode(r.fields[c.field], c.value)), rows);
  const pool = (more = [], pick = null) => parts.flatMap(({ table, filters }) => {
    if (!aggregate) return filtered(pick ? table.rows.filter(pick) : table.rows, [...more, ...filters]);
    const rows = table.rows.some((r) => r.aside) ? table.rows.filter((r) => !r.aside) : table.rows;
    return coded(filtered(pick ? rows.filter(pick) : rows, [...more, ...filters]), filters);
  });
  return { tables, parts, pool, covered };
}

const ROW_INDEX = new WeakMap();
const indexKey = (v) => {
  const d = decimal(v);
  if (d === null) return `s:${canon(v)}`;
  let digits = d.digits, scale = d.scale;
  while (scale > 0 && digits % 10n === 0n) { digits /= 10n; scale -= 1; }
  return `n:${digits}:${scale}`;
};

function filtered(rows, filters, indexed = false) {
  if (!indexed && rows.length >= 256 && filters.length) {
    // Do not move equality ahead of a condition that could reject the marker.
    const [eq] = filters;
    if (eq.op === '=' && !PATH_FIELD.test(eq.field) && !DIGEST_FIELD.test(eq.field) && !/\d{2}:\d{2}(?::\d{2})?$/.test(canon(eq.value))) {
      let byField = ROW_INDEX.get(rows);
      if (!byField) { byField = new Map(); ROW_INDEX.set(rows, byField); }
      let idx = byField.get(eq.field);
      if (idx === undefined) {
        if (rows.every((r) => eq.field in r.fields && !/\d{2}:\d{2}(?::\d{2})?$/.test(canon(r.fields[eq.field])))) {
          idx = new Map();
          for (const r of rows) {
            const k = indexKey(r.fields[eq.field]);
            const bucket = idx.get(k);
            if (bucket) bucket.push(r); else idx.set(k, [r]);
          }
        } else idx = null;
        byField.set(eq.field, idx);
      }
      if (idx) {
        const hits = idx.get(indexKey(eq.value)) ?? [];
        return filtered(hits, filters, true);
      }
    }
  }
  const out = [];
  for (const r of rows) {
    let keep = true;
    for (const c of filters) {
      const ok = holds(r, c);
      if (ok === null) {
        if (!(c.field in r.fields)) throw mismatch('fact-no-field');
        throw undecided();
      }
      if (!ok) { keep = false; break; }
    }
    if (keep) out.push(r);
  }
  return out;
}

const cells = (rows, field) => rows.map((r) => {
  if (!(field in r.fields)) throw mismatch('fact-no-field');
  return r.fields[field];
});

// The instant a count of seconds or milliseconds stands for, under a `conv` that names its epoch.
const EPOCHS = new Set(['unixs', 'unixms', 'cocoa-s']);
function epochOf(cell, conv) {
  const n = number(cell);
  if (n === null) return null;
  return conv === 'unixms' ? n : conv === 'unixs' ? n * 1000 : (n + 978307200) * 1000;
}

function converted(cell, marker) {
  const conv = one(marker, 'conv');
  if (!conv) return cell;
  if (conv === 'ko-num') {
    for (const m of text(cell).matchAll(new RegExp(`(?:[\\d,.]+\\s*${KO_UNITS}\\s*)+(?:[\\d,]+)?`, 'gu'))) {
      const n = koNumber(m[0]);
      if (n !== null) return String(n);
    }
    throw undecided();
  }
  if (EPOCHS.has(conv)) {
    const ms = epochOf(cell, conv), zone = one(marker, 'tz');
    const wall = ms === null || !zone ? null : wallClock(ms, zone);
    if (wall === null) throw undecided();
    return wall;
  }
  throw undecided('fact-conversion');
}

// Figures a marker works out are worked out in decimal, as they are written. `need(value)`: the
// decimal a value must be for arithmetic; undecided where it is not a number.
const need = (value) => { const d = decimal(value); if (d === null) throw undecided(); return d; };
const ONE = { digits: 1n, scale: 0 };

// Recomputes one fact marker. Returns { value, rows } for the text check; throws a Verdict.
function evaluate(marker, store, before, facts, visible, instead = null) {
  const op = one(marker, 'op') ?? 'get';
  if (!OPS.has(op)) throw malformed('marker-op');
  const claimed = one(marker, 'value');
  const needNumber = () => { if (claimed === undefined || !CANONICAL_NUMBER.test(claimed)) throw malformed('marker-number'); return Number(claimed); };
  const of = one(marker, 'of');
  if (of !== undefined) {
    const refIds = of.split(',').map((id) => id.trim());
    if (op === 'sum' && new Set(refIds).size !== refIds.length) throw malformed('marker-format');
    const values = refIds.map((id) => {
      const fact = facts.get(id);
      if (!fact) throw mismatch('fact-reference');
      // A fact that could not be decided decides nothing that is worked out from it.
      if (fact.open) throw undecided();
      return fact;
    });
    const covered = values.some((f) => f.covered === false) ? false : values.some((f) => f.covered === 'unclear') ? 'unclear' : true;
    // A sum or a difference of figures in one unit is in that unit; two percentages lie so many points apart.
    const shared = (difference = false) => {
      const units = values.map((f) => f.unit ?? f.said), said = one(marker, 'unit');
      const unit = units.every((u) => unitKey(u) !== null && unitKey(u) === unitKey(units[0])) ? units[0] : undefined;
      const points = difference && unit && unitKey(unit) === 'percent';
      if (unit && said && !sameUnit(unit, said) && !(points && POINTS.test(said))) throw mismatch('fact-unit');
      return points ? '%p' : unit;
    };
    if (op === 'sum') {
      needNumber();
      if (!sameDecimal(sumDecimals(values.map((f) => need(f.value))), decimal(claimed))) throw mismatch();
      return { value: claimed, rows: [], addends: values, covered, unit: shared(), said: one(marker, 'unit') };
    }
    if (values.length !== 2) throw malformed();
    const [a, b] = values.map((f) => f.value);
    if (op === 'compare') {
      const pair = ordered([a, b]);
      const relation = pair ? (pair[0] === pair[1] ? 'eq' : pair[0] > pair[1] ? 'gt' : 'lt') : same(a, b) ? 'eq' : 'ne';
      if (!(claimed === relation || (claimed === 'ne' && relation !== 'eq'))) throw mismatch();
      return { value: claimed, rows: [], relation: relation === 'eq' ? 'equal' : 'different', of: values, covered };
    }
    const x = decimal(a), y = decimal(b);
    if (op === 'ratio') {
      if (x === null || y === null || y.digits === 0n) throw undecided();
      needNumber();
      // A ratio is rounded to the places it is written with; `unit=%` writes it as a percentage.
      if (!roundsTo(one(marker, 'unit') === '%' ? { digits: x.digits * 100n, scale: x.scale } : x, y, decimal(claimed))) throw mismatch();
      return { value: claimed, rows: [], of: values, covered, said: one(marker, 'unit') };
    }
    if (op === 'diff') {
      needNumber();
      if (x !== null && y !== null) { if (!sameDecimal(sumDecimals([x, negated(y)]), decimal(claimed))) throw mismatch(); return { value: claimed, rows: [], difference: [a, b], of: values, covered, unit: shared(true), said: one(marker, 'unit') }; }
      const unit = { s: 1000n, min: 60000n, h: 3600000n, d: 86400000n }[one(marker, 'unit')];
      const z1 = zonedInstant(a), z2 = zonedInstant(b);
      let t1, t2;
      if (z1 !== null && z2 !== null) { t1 = z1; t2 = z2; }
      else if (z1 !== null || z2 !== null) throw undecided();
      else {
        const parseNaive = (v) => {
          const c = canon(v);
          const m = /^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?$/.exec(c);
          if (!m || !validStamp(m[1], m[2] ?? null)) return NaN;
          return Date.parse(`${m[1]}T${m[2] ?? '00:00:00'}Z`);
        };
        t1 = parseNaive(a);
        t2 = parseNaive(b);
      }
      if (!unit || Number.isNaN(t1) || Number.isNaN(t2)) throw undecided();
      // The difference in the unit the marker names, exactly: 80 minutes is not `1 h`.
      const said = decimal(claimed);
      if (!sameDecimal({ digits: said.digits * unit, scale: said.scale }, { digits: BigInt(t1 - t2), scale: 0 })) throw mismatch();
      return { value: claimed, rows: [], covered, said: one(marker, 'unit') };
    }
    throw malformed('marker-op');
  }
  const aggregate = AGGREGATES.has(op);
  const { tables, parts, pool: poolOf, covered } = sourceRows(marker, store, before, { aggregate, versions: op === 'compare' || op === 'diff', visible, instead });
  let field = one(marker, 'field');
  // `wc -lc` prints several counts a line: the one meant is the one its unit or its value names.
  const figures = field === 'count' && op === 'get' && tables.length === 1 && tables[0].kind === 'count' ? WC_COLUMNS.filter((c) => tables[0].header.includes(c)) : [];
  if (figures.length > 1) {
    const unit = one(marker, 'unit');
    field = figures.find((c) => unit && sameUnit(c, unit)) ?? figures.find((c) => tables[0].rows.some((r) => claimed !== undefined && same(r.fields[c], claimed))) ?? field;
  }
  const referenced = namedColumns(marker);
  // A table whose rows or heading could not be read for certain (records.mjs) still holds the values of
  // the rows that line up; what depends on all of it, or on what it seems to lack, is open.
  const unsound = tables.some((t) => t.uneven || t.unnamed);
  if (tables.some((t) => referenced.some((c) => t.cutColumns?.has(c) || (t.uneven || t.unnamed) && !t.header.includes(c)))) throw undecided('evidence-table-unreadable');
  if (aggregate) {
    const whole = op === 'count' && !parts.some((p) => p.filters.length);
    if (whole && tables.some((t) => t.counts)) {
      const total = tables.reduce((n, t) => n + t.rows.length, 0), claim = needNumber();
      if (tables.some((t) => t.unsure || t.counts?.includes(claim - total + t.rows.length)) && claim !== total || tables.some((t) => t.unsure)) throw undecided('evidence-table-unreadable');
    } else if (tables.some((t) => t.uneven || t.unsure)) throw undecided('evidence-table-unreadable');
  }
  const typed = new Set(tables.flatMap((t) => t.typed ?? []));
  const typedDecs = [...typed].map(decimal).filter(Boolean);
  // A value the command typed in itself, or a column it computed from one, was not read.
  const selfInput = (value, column) => {
    const vd = value !== undefined ? decimal(value) : null;
    if (value !== undefined && (typed.has(String(value)) || (vd !== null && typedDecs.some((d) => sameDecimal(d, vd))))
      || column && tables.some((t) => t.tainted?.has(column))) throw unfit('evidence-self-input');
    if (column && tables.some((t) => t.computed?.has(column))) throw new Verdict('evidence', 'evidence-processed', false);
  };
  const notes = [];
  if (op === 'get') {
    if (!field) throw malformed('marker-field');
    const rowNo = one(marker, 'row');
    const keys = (marker.fields.get('key') ?? []).map((k) => { const at = k.indexOf(':'); if (at < 1) throw malformed(); return { field: k.slice(0, at), op: '=', value: k.slice(at + 1) }; });
    if (rowNo === undefined && !keys.length) throw malformed('marker-row');
    if (rowNo !== undefined && !/^\d+$/.test(rowNo)) throw malformed();
    const has = one(marker, 'has');
    if (claimed === undefined && has === undefined) throw malformed('marker-value');
    const fits = (r) => {
      if (!(field in r.fields)) throw mismatch('fact-no-field');
      const raw = r.fields[field];
      const printed = field === 'line' && r.match?.raw;
      if (has !== undefined && !includes(raw, has) && !(printed && includes(printed, has))) return false;
      if (!one(marker, 'conv') && claimed !== undefined && printed && same(printed, claimed)) return true;
      // A number quoted inside a message must be a whole amount, never the last
      // digits of a larger one. Check the source spelling before conversion.
      // The amount may be written with its unit (`68,000원`) or stand inside a quotation.
      const figure = has && (CELL_WITH_UNIT.exec(text(has))?.[1] ?? has), spoken = has ? koNumber(figure) ?? koNumber(has) : null;
      const fragment = has && (number(figure) !== null || spoken !== null) && [raw, raw.replace(/["'“”‘’]/g, ' ')].flatMap((s) => lineValues(s).numbers).some((n) =>
        (n.scaled ?? n.value) === (spoken ?? number(figure)) && (n.scaled === null) === (spoken === null));
      const cell = converted(fragment ? has : raw, marker);
      // `12 kB` holds the value 12 and the unit kB.
      const bare = claimed !== undefined && number(claimed) !== null ? CELL_WITH_UNIT.exec(text(cell))?.[1] : undefined;
      return claimed === undefined || sameCell(field, cell, claimed) || (bare !== undefined && same(bare, claimed))
        || fragment && spoken !== null && !one(marker, 'conv') && same(String(spoken), claimed);
    };
    let chosen = poolOf(keys, rowNo === undefined ? null : (r) => r.n === Number(rowNo));
    // grep -n has two coordinates. A marker quoting the printed line may count the
    // output from one, but its text must match that exact result, not any matching row.
    if (field === 'line' && rowNo !== undefined && tables.some((t) => t.kind === 'grep') && !chosen.some(fits)) {
      const byOutput = poolOf(keys, (r) => r.match?.index === Number(rowNo));
      if (byOutput.length) chosen = byOutput;
    }
    // In `name : value` output the name says which row is meant, whatever its number.
    if (rowNo !== undefined && keys.length && tables.every((t) => t.kind === 'keyed') && !chosen.some(fits) && poolOf(keys).some(fits)) throw undecided('fact-ambiguous-row');
    if (unsound && (!chosen.length || chosen.some((r) => r.odd))) throw undecided('evidence-table-unreadable');
    if (!chosen.length) throw mismatch('fact-no-row');
    for (const key of keys) if (PATH_FIELD.test(key.field)
        && new Set(chosen.filter((r) => WINDOWS_PATH.test(r.fields[key.field])).map((r) => pathSpelling(r.fields[key.field]))).size > 1) throw undecided('fact-ambiguous-row');
    // Two codes that differ by their leading zeros alone: the one written as the marker has it.
    for (const key of keys) if (chosen.some((r) => text(r.fields[key.field]) === text(key.value))) chosen = chosen.filter((r) => !otherCode(r.fields[key.field], key.value));
    const hits = chosen.filter(fits);
    if (!hits.length) throw mismatch();
    // `3.10` and `3.1` are one number and two versions.
    const version = /version|버전|\bver\b/i.test(field) && claimed !== undefined && hits.every((r) => /^\d+\.\d+$/.test(text(r.fields[field])) && /^\d+\.\d+$/.test(text(claimed)) && text(r.fields[field]) !== text(claimed));
    if (version || claimed !== undefined && hits.every((r) => otherCode(r.fields[field], claimed))) throw undecided('fact-code-zeros');
    if (hits.length !== chosen.length) throw undecided('fact-ambiguous-row');
    selfInput(claimed, field);
    const unit = sourceUnit(marker, tables, field, hits, visible);
    if (one(marker, 'unit') && !unit) notes.push('unit-unverified');
    // `현금으로 드린 적` cut out of `현금으로 드린 적 없습니다`: the words found are followed by their denial.
    // The line that tells the denial too (`"현금으로 드린 적" 없다고 했다`) says what the message says.
    if (has !== undefined && hits.every((r) => deniedAfter(r.fields[field], has)) && !deniedAfter(visible, has)) notes.push('fact-readings-differ');
    return { value: claimed ?? has, rows: hits, tables, covered, field, notes, unit, said: one(marker, 'unit') };
  }
  const pool = poolOf();
  if (op === 'count' || op === 'absence') {
    if (op === 'absence' && !marker.fields.has('where')) throw malformed('marker-where');
    if (pool.length !== (op === 'absence' ? 0 : needNumber())) throw mismatch();
    // How many rows the same evidence holds under fewer of the marker's conditions: the whole a
    // count is part of (`결제 완료 9건 중 서울 4건`).
    const filters = parts[0]?.filters ?? [];
    const wider = new Set();
    if (filters.length && filters.length <= 4 && parts.every((p) => p.filters.length === filters.length)) {
      for (let mask = 0; mask < (1 << filters.length) - 1; mask += 1) {
        try { wider.add(parts.reduce((n, p) => n + filtered(p.table.rows, p.filters.filter((_, i) => mask & (1 << i))).length, 0)); } catch { /* a condition this table cannot hold */ }
      }
    }
    // Rule G3: `op=absence` with >=2 `where=` conditions must not hide an unmentioned code/ID filter
    // whose removal flips the result from 0 rows to >0 rows (`G-NG4`).
    if (op === 'absence' && filters.length >= 2) {
      for (let skip = 0; skip < filters.length; skip += 1) {
        const { field: fName, value: rawVal } = filters[skip];
        const val = text(rawVal);
        const isCode = /^[A-Z]{2,}(?:[_-][A-Z0-9]+)*$/.test(val)
          || /^(?=.*[A-Z])(?=.*\d)[A-Z0-9._-]{2,}$/.test(val)
          || (!/^(?:kind|status|state|type|action|event|mode|role|tier)$/i.test(fName) && /^[a-z][a-z0-9._-]{3,}$/.test(val));
        if (!isCode) continue;
        if (visible && new RegExp(`(?<![\\p{L}\\p{N}_])${val.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'iu').test(visible)) continue;
        let relaxed = 0;
        for (const p of parts) {
          const without = p.filters.filter((f) => !(f.field === filters[skip].field && f.op === filters[skip].op && f.value === filters[skip].value));
          try { relaxed += filtered(p.table.rows, without).length; } catch { /* skip */ }
        }
        if (relaxed > 0) throw new Verdict('fact', 'fact-scope');
      }
    }
    const sources = op === 'absence' ? one(marker, 'src').split(',').filter((ref) => ref.trim()).map((ref) => store.find(ref.trim(), before).item) : [];
    const files = sources.flatMap((item) => item.tool === 'command' ? item.operands : [item.path]);
    const fullTags = sources.length === 1 && sources[0].info?.hint.fullTags && covered === true
      && tables[0].kind === 'keyed' && store.tablesOf(sources[0]).length === 1
      && filters.length === 1 && filters[0].field === 'name' && filters[0].op === '=' ? filters[0].value : null;
    return { value: op === 'absence' ? '0' : claimed, rows: pool, tables, covered, wider, files, fullTags };
  }
  if (op === 'join') {
    const on = one(marker, 'on');
    if (!on || tables.length < 2) throw malformed();
    // Keys are compared as text; a blank key matches nothing.
    const keyed = parts.map(({ table, filters }) => filtered(table.rows, filters).map((r) => { if (!(on in r.fields)) throw mismatch('fact-no-field'); return { r, key: text(r.fields[on]) }; }));
    const sets = keyed.map((list) => new Set(list.map((k) => k.key).filter(Boolean)));
    const shared = new Set([...sets[0]].filter((v) => sets.every((s) => s.has(v))));
    if (shared.size !== needNumber()) throw mismatch();
    // The rows that matched, of every source: what the line may name beside how many there are.
    return { value: claimed, rows: keyed.flatMap((list) => list.filter((k) => shared.has(k.key)).map((k) => k.r)), tables, covered };
  }
  if (op === 'group') {
    const by = one(marker, 'by'), agg = one(marker, 'agg') ?? 'count';
    if (!by || claimed === undefined) throw malformed();
    const groups = new Map();
    for (const r of pool) {
      if (!(by in r.fields)) throw mismatch('fact-no-field');
      const k = text(r.fields[by]);
      let add = ONE;
      if (agg.startsWith('sum:')) add = need(cells([r], agg.slice(4))[0]); else if (agg !== 'count') throw malformed();
      groups.set(k, sumDecimals([groups.get(k) ?? { digits: 0n, scale: 0 }, add]));
    }
    // `가:3,'서울, 강남':2,'':1`: a name with a comma or colon is in single quotes.
    if (claimed.trimEnd().endsWith(',')) throw malformed('marker-number');
    const stated = new Map();
    const part = /\s*(?:'((?:[^']|'')*)'|([^,:']*))\s*:\s*(-?\d+(?:\.\d+)?)\s*(?:,|$)/y;
    for (let at = 0; at < claimed.length;) {
      part.lastIndex = at;
      const m = part.exec(claimed);
      if (!m) throw malformed('marker-number');
      const name = text(m[1] !== undefined ? m[1].replace(/''/g, "'") : m[2]);
      if (stated.has(name)) throw malformed();
      stated.set(name, m[3]);
      at = part.lastIndex;
    }
    if (stated.size !== groups.size || [...groups].some(([k, v]) => !stated.has(k) || !sameDecimal(decimal(stated.get(k)), v))) throw mismatch();
    if (agg.startsWith('sum:')) selfInput(undefined, agg.slice(4));
    return { value: claimed, rows: pool, tables, covered, values: [...stated.values()], names: [...stated.keys()], groupMap: stated };
  }
  if (!field) throw malformed('marker-field');
  const column = cells(pool, field);
  const decKey = (cell) => {
    const d = decimal(cell);
    if (d === null) return `s:${canon(cell)}`;
    let digits = d.digits, scale = d.scale;
    while (scale > 0 && digits % 10n === 0n) { digits /= 10n; scale -= 1; }
    return `n:${digits}:${scale}`;
  };
  if (op === 'distinct') {
    let kinds = new Map(column.map((cell) => [decKey(cell), cell]));
    // `0012` beside `12`: two codes, or one number written twice.
    const codes = new Map(column.map((cell) => [/^0\d+$/.test(text(cell)) ? `s:${text(cell)}` : decKey(cell), cell]));
    if (codes.size !== kinds.size) { if (needNumber() === kinds.size) throw undecided('fact-code-zeros'); kinds = codes; }
    if (kinds.size !== needNumber()) throw mismatch();
    // The few values the column takes may be written beside how many there are.
    return { value: claimed, rows: pool, tables, covered, field, distinct: kinds.size, values: kinds.size <= 8 ? [...kinds.values()] : [] };
  }
  if (op === 'sum' || op === 'avg') {
    const nums = column.map(decimal);
    if (nums.some((n) => n === null)) throw undecided();
    if (!nums.length && op === 'avg') throw undecided();
    needNumber();
    // A sum is exact; an average is rounded to the places it is written with.
    const total = sumDecimals(nums);
    if (!(op === 'sum' ? sameDecimal(total, decimal(claimed)) : roundsTo(total, { digits: BigInt(nums.length), scale: 0 }, decimal(claimed)))) throw mismatch();
    selfInput(claimed, field);
    return { value: claimed, rows: pool, tables, covered, unit: sourceUnit(marker, tables, field, pool, visible), said: one(marker, 'unit') };
  }
  if (claimed === undefined) throw malformed('marker-value');
  if (!pool.length) throw mismatch('fact-no-row');
  const byField = op === 'min' || op === 'max' ? field : one(marker, 'by');
  if (!byField) throw malformed('marker-by');
  const dir = one(marker, 'order');
  if (dir !== undefined && ((op === 'min' || op === 'max') || (dir !== 'asc' && dir !== 'desc'))) throw malformed('marker-format');
  const keysOf = ordered(cells(pool, byField));
  if (!keysOf) throw undecided('fact-mixed-order');
  const order = pool.map((r, i) => i).sort((a, b) => (keysOf[a] < keysOf[b] ? -1 : keysOf[a] > keysOf[b] ? 1 : a - b));
  if (dir === 'desc') order.reverse();
  let at = 0;
  if (op === 'max' || op === 'last') at = order.length - 1;
  else if (op === 'rank') { const n = one(marker, 'n'); if (!/^[1-9]\d*$/.test(n ?? '')) throw malformed(); at = Number(n) - 1; if (at >= order.length) throw mismatch('fact-no-row'); }
  const pick = order[at];
  // Rows tied on the ordering key must agree on the value for the answer to be one value.
  const tied = order.filter((i) => keysOf[i] === keysOf[pick]);
  const answers = new Map(tied.map((i) => [decKey(pool[i].fields[field]), pool[i].fields[field]]));
  if (![...answers.values()].some((v) => same(v, claimed))) throw mismatch();
  if (answers.size > 1 && ![...answers.values()].every((v) => same(v, claimed))) throw undecided('fact-ambiguous-row');
  selfInput(claimed, field);
  const chosenRows = op === 'min' || op === 'max' ? tied.map((i) => pool[i]) : [pool[pick]];
  return { value: claimed, rows: chosenRows, ranked: order.length, tables, covered, field, unit: sourceUnit(marker, tables, field, chosenRows, visible), said: one(marker, 'unit') };
}

// A file this conversation changed has two contents. What a marker reads from one of them is held
// against the other: a value both hold is what it was all along; one only the cited side holds is
// sent back where the line gives it for the file as such, and left to a person where no read shows
// the other side. `수정 전에는 …` speaks of the old content, and a marker on it is judged there.
const BEFORE_CHANGE = /(?:수정|변경|편집|정정|교체|치환|고치|바꾸)(?:하|되)?(?:기)?\s*(?:이전|직전|전)|원래|당초|기존\s*값|\b(?:originally|previously|before\s+(?:the\s+)?(?:edit|change|fix|update|correction))\b/iu;
const CHANGED = /수정|변경|편집|정정|교체|치환|고쳤|고친|바꿨|바꾼|\b(?:changed|edited|updated|fixed|replaced|corrected)\b/iu;
const TWO_SIDED = new Set(['evidence-stale', 'evidence-processed', 'evidence-self-input']);
// `at<=20:16` is read as the whole minute, as `at=20:16` is. Someone may also mean 20:16:00: a value
// that is right only when read so is left to a person.
function toTheSecond(marker) {
  let changed = false;
  const where = (marker.fields.get('where') ?? []).map((textual) => {
    const c = condition(textual);
    if (!c || c.op !== '>' && c.op !== '<=' || !toTheMinute(c.value)) return textual;
    changed = true;
    return `${c.field}${c.op}${canon(c.value)}:00`;
  });
  return changed ? { ...marker, fields: new Map(marker.fields).set('where', where) } : null;
}
function evaluateFact(marker, store, before, facts, visible) {
  try {
    return evaluate(marker, store, before, facts, visible);
  } catch (error) {
    const exact = error instanceof Verdict && ['fact-mismatch', 'fact-no-row'].includes(error.rule) ? toTheSecond(marker) : null;
    if (exact) {
      let right = false;
      try { evaluate(exact, store, before, facts, visible); right = true; } catch (other) { if (!(other instanceof Verdict)) throw other; }
      if (right) throw undecided();
    }
    if (!(error instanceof Verdict) || !TWO_SIDED.has(error.rule) || one(marker, 'of') !== undefined) throw error;
    const items = [...new Set((one(marker, 'src') ?? '').split(',').map((ref) => store.find(ref.trim(), before).item))];
    const replaced = (item) => store.standing(item, before) === 'stale' || store.outdated(item, before);
    const old = items.some((item) => item && store.standing(item, before) === 'stale');
    const other = new Map();
    let changed = 0;
    for (const item of items) {
      if (!item) throw error;
      const stale = replaced(item);
      if (stale || item.writers && ['processed', 'typed'].includes(item.grade) && item.info?.grade !== 'processed') { changed += 1; const o = store.acrossChange(item, before); if (o) other.set(item, o); }
      else if (item.grade !== 'primary' || store.standing(item, before) !== 'current') throw error;
    }
    if (!changed) throw error;
    // The marker on what it cites, whatever became of the file since.
    let cited;
    try { cited = evaluate(marker, store, before, facts, visible, new Map()); } catch (own) { throw error.block || !(own instanceof Verdict) ? error : own; }
    if (items.some(replaced) && BEFORE_CHANGE.test(visible)) return cited;
    let across = 'open';
    if (other.size === changed) {
      try { evaluate(marker, store, before, facts, visible, other); across = 'same'; } catch (found) {
        if (!(found instanceof Verdict)) throw found;
        if (['fact-mismatch', 'fact-no-row'].includes(found.rule)) across = 'differs';
      }
    }
    if (across === 'same') return cited;
    if (across === 'differs' && old) throw unfit('evidence-stale');
    if (across === 'differs' && error.typedIn && !CHANGED.test(visible)) throw unfit('evidence-self-input');
    throw error;
  }
}

// Whether every place `part` stands in `cell` is followed at once by a word of denial.
function deniedAfter(cell, part) {
  const whole = text(cell), word = text(part);
  if (!word) return false;
  let any = false;
  for (let at = whole.indexOf(word); at !== -1; at = whole.indexOf(word, at + 1)) {
    // `드린 적 없습니다`, `드린 바 없다`: a word of one or two letters may stand between.
    if (!/^["'”’]?\s*(?:[가-힣]{1,2}\s+)?(?:없|않|안\s|못|아니|아닙|(?:not|never|no)\b|n't\b)/iu.test(whole.slice(at + word.length))) return false;
    any = true;
  }
  return any;
}

const unitText = (u) => text(u).normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const sameUnit = (a, b) => { const key = (u) => unitKey(u) ?? unitText(u); return key(a) === key(b); };
// Other spellings of one unit that unitKey leaves apart: `87,000킬로그램` under `kg`, `87,000 won` under `원`.
const SPELLED = new Map([['킬로그램', 'kg'], ['그램', 'g'], ['밀리그램', 'mg'], ['톤', 't'], ['킬로미터', 'km'], ['미터', 'm'],
  ['센티미터', 'cm'], ['밀리미터', 'mm'], ['리터', 'l'], ['밀리리터', 'ml'], ['won', '원']]);
const spelledAs = (a, b) => { const key = (u) => SPELLED.get(unitText(u)) ?? u; return sameUnit(key(a), key(b)); };
// `87,000원/월`: the column's unit for each span of time.
const PER_SPAN = /\/(?:일|주|월|개월|년|분기|day|week|month|year)$/iu;
const POINTS = /^\s*(?:%\s?p|%\s?포인트|퍼센트\s?포인트|pp)\s*$/iu;
// Words for records, of which a count of distinct values is none.
const RECORDS = /기록|로그(?!인)|이력|건(?!\p{L}*물)|줄|행(?!사)|\b(?:records?|rows?|lines?|entries|logs?)\b/iu;
const CELL_WITH_UNIT = /^([-+]?[\d,]+(?:\.\d+)?)\s*([\p{L}%₩$€£¥][\p{L}%/]*)$/u;
// `금액(원)`, `size (bytes)`: a unit in brackets at the end of a heading. `SUM(amount)`, `급여(세전)` say none.
const UNIT_WORD = /^(?:[A-Za-zμµ℃℉°Ω%‰/²³·^\d]{1,8}|[십백천]?[만억조]?(?:원|달러|엔|유로|위안|파운드)|[십백천]?[만억조]|[십백천]|일|주|개월|년|시간|분|초|톤|그램|킬로그램|미터|킬로미터|리터|평|점|도|배|박스|세트|쪽|장|권|대|차|종|곳|개|명|건|회|행|줄)$/u;
const unitIn = (heading) => {
  if (/^\s*[A-Za-z_]\w*\s*\(/.test(heading) && /^(?:count|sum|avg|min|max|total|round|length|group_concat|coalesce|ifnull|abs)\s*\(/i.test(heading.trim())) return undefined;
  const word = /[(（[]\s*(?:단위\s*[:：]\s*)?([^()（）[\]]+?)\s*[)）\]]\s*$/u.exec(heading)?.[1];
  // `㎡` is one sign for `m2`; no other sign is taken apart.
  const plain = word?.replace(/[\u3380-\u33df]/gu, (c) => c.normalize('NFKC')).replace(/\s+/g, '');
  return word !== undefined && (UNIT_WORD.test(plain) || unitKey(word) !== null || /단위/u.test(heading)) ? word : undefined;
};

// The unit the evidence itself states for a column, or undefined: the end of the header in
// brackets, the text after the number in the cell, or the tool's fixed unit. The marker's own
// `unit` must agree with it.
function sourceUnit(marker, tables, field, rows, visible) {
  if (!field) return undefined;
  // `단가(원/kg)` beside `unit=원/kg`: what stands in the brackets is the unit the marker names.
  const bracket = /[(（[]\s*([^()（）[\]]+?)\s*[)）\]]\s*$/u.exec(field)?.[1], asked = one(marker, 'unit');
  const header = unitIn(field) ?? (bracket && asked && sameUnit(bracket, asked) ? bracket : undefined);
  const cell = rows[0] ? CELL_WITH_UNIT.exec(text(rows[0].fields[field]))?.[2] : undefined;
  const fixed = tables.some((t) => t.kind === 'ls') && field === 'size' ? 'bytes'
    : tables.some((t) => t.windows && t.kind === 'ls') && field.toLowerCase() === 'length' ? 'bytes'
      : field === 'count' ? tables.find((t) => t.unit)?.unit : WC_COLUMNS.includes(field) && tables.some((t) => t.kind === 'count') ? field : undefined;
  const property = /^(?:sum|average|maximum|minimum)$/i.test(field) && rows[0]?.fields.Property;
  const propertyUnit = typeof property === 'string' ? /[(（[]\s*([^()（）[\]]+)\s*[)）\]]\s*$/u.exec(property)?.[1] : undefined;
  const fragmentUnit = /^(?:line|text|message)$/i.test(field) ? CELL_WITH_UNIT.exec(one(marker, 'has') ?? '')?.[2] : undefined;
  const stated = header ?? cell ?? fixed ?? propertyUnit ?? fragmentUnit;
  const unit = one(marker, 'unit');
  if (stated && unit && !sameUnit(stated, unit)) throw mismatch('fact-unit');
  // `급여(세전)`: what stands in the brackets is no unit. The line then has to name the column (`세전 급여`),
  // or its figure may be another one's.
  const named = /^([^()（[]+?)\s*[(（[][^()（）[\]]*[)）\]]\s*$/u.exec(field)?.[1];
  if (unit && header === undefined && named && !/^[A-Za-z_]\w*$/.test(named) && !visible.includes(named)) throw mismatch('fact-unit');
  return stated || undefined;
}

// --- the line around a marker (§4.5) ---------------------------------------------------------

const CAT_CACHE = new WeakMap();
function categorical(tables) {
  const out = new Set();
  for (const t of tables) {
    if (t.rows.length < 2) continue;
    let cached = CAT_CACHE.get(t);
    if (!cached) {
      cached = new Set();
      for (const name of t.header ?? []) {
        if (PROSE_COLUMN.test(name)) continue;
        const values = new Set(t.rows.map((r) => text(r.fields[name])));
        if (values.size > 64) continue;
        for (const v of values) if (v.length >= 2 && v.length <= 40 && number(v) === null && !/^\d{4}-\d{2}-\d{2}|^\d{1,2}:\d{2}/.test(canon(v)) && /[\p{L}]/u.test(v)) cached.add(v);
      }
      CAT_CACHE.set(t, cached);
    }
    for (const v of cached) out.add(v);
  }
  return out;
}

// `waiting과`, `JP로`, `approved보다`.
const comparedWith = (line, word) => { for (let i = line.indexOf(word); i !== -1; i = line.indexOf(word, i + 1)) if (!/[\p{L}\p{N}_-]/u.test(line[i - 1] ?? ' ') && /^(?:로|와|과|보다)/u.test(line.slice(i + word.length))) return true; return false; };
// A name in Latin letters or digits as whose the figure is (`A-2210은`). With `로`·`와`·`과`·`보다` it is as
// often what the row is compared with (`waiting과 합치면`, `JP로 보낸 돈보다`).
const wordIn = (line, word) => {
  for (let i = line.indexOf(word); i !== -1; i = line.indexOf(word, i + 1)) {
    const before = line[i - 1] ?? ' ', after = line[i + word.length] ?? ' ';
    if (!/[\p{L}\p{N}_-]/u.test(before) && (!/[\p{L}\p{N}_-]/u.test(after) || (/[가-힣]/u.test(word.at(-1)) ? /[은는이가을를의도와과에로만]/u : /[은는이가을를의에도만]/u).test(after))) return true;
  }
  return false;
};

// Letters only, for telling a name from a near miss of it: case, spacing, quoting and the kind
// of hyphen are not part of a name.
const plainText = (value) => text(value).toLowerCase().replace(/[`*_"'“”‘’「」『』\s]/g, '').replace(/[‐‑‒–—−]/g, '-');

// True when the line does not hold `value` and does hold text one or two letters off it: the
// same word misspelled is another word. A value the line does not try to write at all (a
// paraphrase, a translation) is left alone. `loose`: only letters and digits count, so that a
// name written without its spaces or slashes (`DateTimeOriginal` for `Date/Time Original`) is
// the same name.
function misspelled(visible, value, loose = false) {
  const plain = loose ? (s) => plainText(s).replace(/[^\p{L}\p{N}]/gu, '') : plainText;
  const v = plain(value);
  if (v.length < 3 || v.length > 48 || number(value) !== null || unitKey(CELL_WITH_UNIT.exec(text(value))?.[2]) || /^\d{4}-\d{2}-\d{2}|^\d{1,2}:\d{2}/.test(canon(value))) return false;
  const line = plain(visible);
  // Glued into a longer Latin word (`José Parks` for `José Park`) the value is not written.
  if (line.includes(v) && !gluedLatin(visible, value)) return false;
  const limit = v.length <= 5 ? 1 : 2;
  for (let size = v.length - 1; size <= v.length + 1; size += 1) {
    for (let at = 0; at + size <= line.length; at += 1) {
      // The two ends must agree with one end of the value, or every window near it would count.
      const window = line.slice(at, at + size);
      if (window[0] !== v[0] && window.at(-1) !== v.at(-1)) continue;
      if (distance(window, v, limit) <= limit) return true;
    }
  }
  return false;
}

// Words that speak for several files at once.
const CONTAINER = '(?:방|채팅방|대화방|단톡방|파일|채널|폴더|문서|자료|로그|테이블|시트)';
// Lists of people or entries: `두 명부를 합쳐` speaks for both, `명부 전체` for the one.
const LISTS = '(?:명부|명단|목록|장부|리스트)';
const ACROSS = new RegExp(`${CONTAINER}\\s*(?:들\\s*)?(?:전체|전부|모두)|(?:모든|전체)\\s*${CONTAINER}|(?:두|세|네|여러|\\d+\\s*개)\\s*(?:${CONTAINER}|${LISTS})[^.\\n]{0,8}?(?:통틀어|합쳐|합해|전체|모두)|통틀어|모두\\s*합(?:쳐|해)|\\bacross\\s+(?:all|every|the|both)\\b|\\b(?:all|every|both)\\s+(?:of\\s+the\\s+)?(?:\\w+\\s+)?(?:rooms?|files?|channels?|logs?|chats?|sources?|documents?|tables?|exports?|lists?|rosters?|registers?)\\b|\\bin\\s+total\\b|\\baltogether\\b|\\bcombined\\b|\\boverall\\b`, 'iu');
// A data file's name inside running text, however the names are strung together (`a.txt,b.csv`).
const NAMED_FILE = /(?<![\p{L}\p{N}_])[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,200}\.(?:csv|tsv|txt|jsonl?|log|db|sqlite3?|xml|ya?ml|html?|pdf|jpe?g|png)(?![A-Za-z0-9])/giu;

// The line speaks for all the rooms or files (`방 전체에서 3건`, `across all rooms`) and its
// markers stand on fewer of them than the user asked about or the conversation looked at,
// without naming the ones they stand on. `자재팀 방 전체에서 3건` names its file and speaks for
// that file. Returns 'block' where the markers stand on one file and the line speaks for all,
// 'unclear' where they stand on several and it is open whether those are all that is meant, and
// null where the line counts its files and the markers stand on that many (`두 파일 모두`).
const HOW_MANY = { 두: 2, 세: 3, 네: 4, 다섯: 5, both: 2, two: 2, three: 3, four: 4, five: 5 };
const NUMBERED = new RegExp(`(두|세|네|다섯|\\d+)\\s*(?:개\\s*)?(?:의\\s*)?(?:${CONTAINER}|${LISTS})|\\b(both|two|three|four|five|\\d+)\\s+(?:of\\s+the\\s+)?(?:\\w+\\s+)?(?:rooms?|files?|channels?|logs?|chats?|sources?|documents?|tables?|exports?|lists?|rosters?|registers?)\\b`, 'iu');
function widened(visible, markers, store, before) {
  if (!ACROSS.test(visible)) return null;
  const leaf = (path) => plainText(String(path).replaceAll('\\', '/').split('/').pop());
  const fileOf = (item) => (item.tool === 'read' || item.tool === 'search' ? [item.path] : item.operands).filter((p) => p && DATA_FILE.test(p)).map(leaf);
  const covered = new Set();
  for (const marker of markers) {
    for (const ref of (one(marker, 'src') ?? '').split(',')) {
      const found = store.find(ref.trim(), before);
      if (found.item) for (const file of fileOf(found.item)) covered.add(file);
    }
  }
  if (!covered.size) return null;
  const asked = (String(store.request ?? '').slice(0, 65536).match(NAMED_FILE) ?? []).map(leaf);
  const seen = new Set([...asked, ...store.items.filter((item) => item.at < before && item.grade === 'primary').flatMap(fileOf)]);
  if (![...seen].some((file) => !covered.has(file))) return null;
  const line = plainText(visible);
  const stem = (file) => file.replace(/\.[^.]+$/, ''), escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const namesFile = (file) => {
    // `a.csv` is not named by `data.csv`.
    if (new RegExp(`(?<![\\p{L}\\p{N}_.-])${escaped(file)}`, 'u').test(line)) return true;
    const s = stem(file);
    if (s.length < 2) return false;
    return new RegExp(`(?<![A-Za-z])${escaped(s)}(?![A-Za-z])`, 'iu').test(visible.toLowerCase());
  };
  if ([...covered].some(namesFile)) return null;
  const counted = NUMBERED.exec(visible);
  const many = counted ? HOW_MANY[(counted[1] ?? counted[2]).toLowerCase()] ?? Number(counted[1] ?? counted[2]) : null;
  if (many && covered.size >= many) return null;
  // `모두 합해 525,000원`, `in total` may be said of one file, where no other file has the columns it is of.
  if (!new RegExp(`${CONTAINER}|${LISTS}|통틀어|\\b(?:rooms?|files?|channels?|logs?|chats?|sources?|documents?|tables?|exports?|lists?|rosters?|registers?)\\b`, 'iu').test(visible)) {
    const columns = markers.flatMap((m) => [one(m, 'field'), ...(m.fields.get('where') ?? []).map((w) => condition(w)?.field)]).filter(Boolean);
    const others = store.items.filter((item) => item.at < before && item.grade === 'primary' && fileOf(item).some((file) => !covered.has(file)));
    if (columns.length && others.length && !asked.some((file) => !covered.has(file)) && !others.some((item) => store.tablesOf(item).some((t) => columns.some((c) => t.header?.includes(c))))) return 'unclear';
  }
  return covered.size === 1 ? 'block' : 'unclear';
}

const textGap = (gap) => ({ rule: 'fact-text-differs', gap });
// Words the first reading cannot tie to the marker, which is less than words it knows to be another
// row's or a sum that does not come out: the second reading may still account for them.
const unexplained = (gap) => ({ ...textGap(gap), open: true });
const textNote = (rule, gap) => ({ rule, gap, block: false });

// Whether a number stands, as written, in anything this conversation was shown: what the user
// asked, and what its reads, commands and searches returned. What it only typed itself (an
// `echo`, a file it wrote, a figure written into its own script) was not shown to it.
const SHOWN = new WeakMap();
function shownOutputs(store, before) {
  let shown = SHOWN.get(store);
  if (!shown || shown.before !== before) {
    shown = { before, figures: new Map(), outputs: [{ text: String(store.request ?? ''), made: '' }, ...store.items.filter((item) => item.at < before && item.grade !== 'typed' && item.grade !== 'failed' && store.standing(item, before) === 'current' && typeof item.text === 'string').map((item) => ({ text: item.text, made: item.grade === 'processed' ? `${item.line ?? ''}\n${item.made ?? ''}` : '' }))] };
    SHOWN.set(store, shown);
  }
  return shown.outputs;
}
function observed(store, before, n) {
  const outputs = shownOutputs(store, before), known = SHOWN.get(store).figures, key = `${n.text}\0${n.scaled ?? ''}`;
  if (known.has(key)) return known.get(key);
  // Each spelling as plain text to look for, and as the whole number it has to be where it is found. An amount
  // written with 천·만·억 (`3만 원`) is that amount, written either way; its leading `3` alone is not it.
  const forms = [];
  if (n.scale) {
    const lead = n.text.startsWith('-') ? '[-−]' : '(?<![-−\\d.,])';
    forms.push([n.text, new RegExp(`${lead}${n.text.replace(/[.+]/g, '\\$&')}\\s?${n.scale}(?![억만]|\\s?\\d)`, 'u')]);
  }
  // `칠천 원` in what the user asked or a message said, in the same words.
  if (n.worded) forms.push([n.text, new RegExp(`(?<![가-힣])${n.text}(?![일이삼사오육칠팔구십백천만억])`, 'u')]);
  for (const raw of n.scaled !== null ? [String(n.scaled)] : [n.text.replace(/,/g, '')]) {
    if (!/^[+-]?\d+(?:\.\d+)?$/.test(raw)) continue;
    const [whole, fraction] = raw.replace(/^[+-]/, '').split('.');
    const lead = raw.startsWith('-') ? '[-−]' : '(?<![-−\\d.])', tail = fraction ? `.${fraction}` : '';
    const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ',');
    forms.push([whole + tail, new RegExp(`${lead}${whole}${tail.replace('.', '\\.')}${whole.length >= 4 ? '(?!\\d|\\.\\d)' : '(?!\\d|\\.\\d|,\\d{3}(?!\\d))'}`)]);
    if (whole.length >= 4) forms.push([grouped + tail, new RegExp(`${lead}${grouped}${tail.replace('.', '\\.')}(?!\\d|[.,]\\d)`)]);
  }
  const stands = (text, plain, form) => {
    for (let at = text.indexOf(plain); at >= 0; at = text.indexOf(plain, at + plain.length)) if (form.test(text.slice(Math.max(0, at - 2), at + plain.length + 6))) return true;
    return false;
  };
  const hit = forms.some(([plain, form]) => outputs.some((output) => stands(output.text, plain, form) && !stands(output.made, plain, form)));
  known.set(key, hit);
  return hit;
}
// Whether text the conversation was shown, and did not type into its own code, matches one of
// `forms`.
function observedText(store, before, ...forms) {
  return forms.some((form) => shownOutputs(store, before).some((output) => form.test(output.text) && !form.test(output.made)));
}

// A requirement explicitly quoted as such is context for the fact, not a quote from
// its data row. Allow only literal text from an original Markdown read, ignoring emphasis.
const REQUIREMENT_QUOTE = /(?:기준|요건|지침|(?:policy|rule|requirement))\s*\(\s*`([^`\n]{8,})`\s*\)/giu;
const unemphasize = (s) => text(s.replace(/(\*\*|__)(?=\S)(.+?)\1/g, '$2'));
function observedRequirement(store, before, quote) {
  return store.items.some((item) => item.at < before && item.grade === 'primary' && item.tool === 'read'
    && /\.(?:md|markdown)$/i.test(item.path) && store.standing(item, before) === 'current'
    && unemphasize(item.text).includes(quote));
}

// Tag names in an explicit absence list are labels, not words quoted from a value.
const ABSENT_TAGS = /\(?(`[^`\n]+`(?:\s*[·,]\s*`[^`\n]+`)*)\)?\s*(?:태그(?:는|가)?\s*없|tags?\s+(?:is|are)\s+(?:absent|missing))/giu;

const metadataClock = (result) => result.field === 'value' && result.tables?.some((t) => t.kind === 'keyed' && t.inspected) && exifWall(result.value);

// Markers written each after its own clause (`A에 3월 2일 [fact …], B에 4월 1일 [fact …]`) answer
// each for the clause before it: a marker's figure or time written only in another marker's
// clause is the two swapped. Markers that all stand together at the end answer for the line.
function misplaced(raw, markers, results) {
  if (markers.length < 2) return false;
  const order = markers.map((m, k) => ({ m, r: results[k] })).sort((a, b) => a.m.start - b.m.start);
  let from = 0;
  const clauses = order.map(({ m }) => { const clause = raw.slice(from, m.start).replace(SOURCE_CITE, ''); from = m.end; return clause; });
  if (clauses.slice(1).some((clause) => !/[\p{L}\p{N}]/u.test(clause))) return false;
  const exif = results.some(metadataClock);
  const holds = (clause, value) => {
    const { numbers, stamps } = lineValues(clause, exif);
    if (number(value) !== null) return numbers.some((n) => isFigure(n, value)) || [...clause.matchAll(KO_AMOUNT)].some((m) => { const d = koDecimal(m[0].trimEnd()); return d !== null && sameDecimal(d, decimal(value)); });
    if (/^\d{4}-\d{2}-\d{2}|^\d{1,2}:\d{2}/.test(canon(value))) return stamps.some((s) => same(value, s) || canon(value).includes(canon(s)));
    const v = text(value);
    return v.length >= 2 && (wordIn(text(clause), v) || text(clause).includes(v));
  };
  return order.some(({ r }, k) => {
    const value = r.value;
    if (value === undefined || !text(value)) return false;
    return !holds(clauses[k], value) && clauses.some((clause, j) => j !== k && holds(clause, value));
  });
}

// Additional values may share a scalar marker only when the prose names their rows explicitly
// in that same result. Consume just the spans compared here; the rest of the line is still checked.
const FILE_COUNT = /`([^`\n]+)`\s*([\d,]+)\s*줄(?![가-힣])/gu;
const LINE_TOTAL = /(?:^|[,;]\s*)합계\s*[:：]?\s*([\d,]+)\s*줄(?![가-힣])/gu;
const KEY_TUPLE = /`([A-Za-z_]\w*)=([^`\s]+)`\s*\((`[^`\n]+`(?:\s*,\s*`[^`\n]+`)*)\)/g;
const fileLeaf = (path) => path.split(/[\\/]/).at(-1);
function scalarContext(visible, result, marker) {
  if (visible.length > 4096 || !visible.includes('`')) return { visible };
  const table = result.tables?.length === 1 && result.tables[0];
  const choice = one(marker, 'key');
  if (!table || !choice || result.rows.length !== 1 || (one(marker, 'op') ?? 'get') !== 'get'
      || marker.fields.has('where') || table.tainted?.size) return { visible };
  const [own] = result.rows;
  const blank = (part) => { visible = visible.slice(0, part.index) + ' '.repeat(part[0].length) + visible.slice(part.index + part[0].length); };
  if (table.kind === 'count' && table.unit === 'lines' && result.field === 'count' && choice.startsWith('file:') && typeof own.fields.file === 'string') {
    const pairs = [...visible.matchAll(FILE_COUNT)];
    if (pairs.length < 2) return { visible };
    const byFile = new Map();
    const add = (key, row) => byFile.set(key, byFile.has(key) ? null : row); // ambiguous basename
    for (const row of table.rows) {
      const file = row.fields.file;
      if (!file) continue;
      add(file, row);
      const leaf = fileLeaf(file);
      if (leaf !== file && leaf !== 'total') add(leaf, row);
    }
    const files = new Set();
    for (const part of pairs) {
      const [, file, count] = part;
      const row = file !== 'total' && byFile.get(file);
      if (!row || files.has(row) || !same(row.fields.count, count)) return { gap: '파일에 적힌 줄 수가 고른 결과와 다름' };
      files.add(row);
      if (row !== own) blank(part);
    }
    for (const total of [...visible.matchAll(LINE_TOTAL)]) {
      if (files.size + 1 !== table.rows.length || !same(byFile.get('total')?.fields.count, total[1])) return { gap: '파일 목록이나 줄 수 합계가 고른 결과와 다름' };
      blank(total);
    }
    return { visible };
  }
  if (table.kind !== 'table' || !visible.includes('`(')) return { visible };
  const col = choice.slice(0, choice.indexOf(':'));
  const tuples = [...visible.matchAll(KEY_TUPLE)].filter((part) => part[1] === col);
  if (tuples.length < 2 || !tuples.some((part) => own.fields[col] === part[2])) return { visible };
  const byKey = new Map(tuples.map((part) => [part[2], undefined]));
  for (const row of table.rows) {
    const key = row.fields[col];
    if (byKey.has(key)) byKey.set(key, byKey.get(key) === undefined ? row : null);
  }
  const fields = table.header.filter((name) => name !== col);
  for (const part of tuples) {
    const row = byKey.get(part[2]);
    if (!row) return { gap: '고른 결과에서 번호를 가진 행을 하나로 찾지 못함' };
    const cells = fields.map((name) => row.fields[name]);
    for (const [, raw] of part[3].matchAll(/`([^`]+)`/g)) {
      const zone = /\s+(KST|UTC|JST)$/.exec(raw);
      const instant = zonedInstant(raw);
      const amount = raw.replace(/\s*원$/u, '');
      const matches = zone ? cells.some((cell) => {
        const ms = zonedInstant(cell);
        return ms !== null && stampFits(wallClock(ms, zoneOf(zone[1])), raw.slice(0, zone.index));
      }) : instant !== null ? cells.some((cell) => zonedInstant(cell) === instant)
        : cells.some((cell) => same(cell, raw) || amount !== raw && decimal(amount) !== null && same(cell, amount));
      if (!matches) return { gap: '적힌 날짜·시각·값이 해당 번호의 행에 없음' };
    }
    if (row !== own) blank(part);
  }
  return { visible };
}

const FIELD_NUMBER = /`([A-Za-z_][\w ./-]*?)\s*=\s*([-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)`/g;
const FIELD_TEXT = /`(?:[A-Za-z_]\w*\.)*([A-Za-z_]\w*)\s*=\s*(['"])([^'"\n`]+)\2`/g;
const CODE = /(?<![\p{L}\p{N}_-])(?:\[([A-Z][A-Z0-9_-]{0,30}-[A-Z]{0,8})\d[A-Z0-9_-]{0,24}\]|([A-Z][A-Z0-9_]{0,24}-[A-Z]{0,8})\d[A-Z0-9_-]{0,24})(?![\p{L}\p{N}_-])/gu;
const CODE_LIST = /^(?:\**[`]?\s*)(?:건|개|명|곳|종|가지)\**\s*\(\s*(`[^`()\n]+`(?:\s*[,·]\s*`[^`()\n]+`)*)\s*\)/u;
const BARE_CODE = /^([A-Z][A-Z0-9_-]*-[A-Z]*)\d[A-Z0-9_-]*$/;
const CUTOFF = /`\s*(<=|>=|<|>|≤|≥)\s*([-+]?\d+(?:\.\d+)?)\s*(°C|℃|도|ms|초|분|시간|원|%|bytes?|바이트)\s*`/giu;
const SQL_CUTOFF = /\b([A-Z_]\w*)\s*(<=|>=|<|>)\s*([-+]?\d+(?:\.\d+)?)(?![\w.])/giu;
const OPPOSITE_CUTOFF = { '<': '>=', '>': '<=', '<=': '>', '>=': '<' };
const COUNT_SUBTOTAL = /(?:→|->)\s*[^→\d]{0,40}(?:소계|합계|subtotal|total)\s*[:：*`]*\s*(?=[\d`*])/iu;
const LIST_UNIT = '(?:원|분|초|시간|개|건|명|달러|bytes?|[kKmMgGtT]i?[bB]|ms|%)?';
const SIGNED_AMOUNT = `[-−+]?(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?${LIST_UNIT}`;
const LIST_TOTAL = new RegExp(`\\(\\s*(\\d+)\\s*건\\s*,\\s*합계\\s*(${SIGNED_AMOUNT})(?:\\s*,\\s*절댓값\\s*합계\\s*(${SIGNED_AMOUNT}))?\\s*\\)`, 'gu');
const LIST_COMMA = new RegExp(`^${LIST_UNIT}\\s*,\\s*$`, 'u');
const LIST_END = new RegExp(`^${LIST_UNIT}\\s*$`, 'u');
const ABSENT_PROSE = /존재하지\s*않|발견되지\s*않|나오지\s*않/u;
const PRINTED_SUM = /(?<![\d,.-])(\d[\d,]*)\s*(?:원|건)?\s*\(\s*((?:\d[\d,]*\s*\+\s*){1,15}\d[\d,]*)\s*\)/gu;
const NAMED_COUNT = /`([^`\n]+)`\s*[:：]?\s*(\d[\d,]*)\s*건/u;
const DISTINCT_COUNT = /서로\s*다른\s*[*`]*([\d,]+)\s*[*`]*\s*(?:개|건|명|곳|종|가지)|\b([\d,]+)\s+(?:distinct|different|unique)\b/giu;
const COUNT_SLOT = /^(?:건(?:수|이다|입니다|이고|이며|으로|이었다|$|[^\p{L}])|개|명|행|줄|회|곳|종|장|통|가지|(?:rows?|items?|records?|files?|lines?|entries|transfers?|messages?)\b)/iu;
const tallyMarker = (r, marker) => {
  const op = one(marker, 'op') ?? 'get';
  if (op !== 'get') return ['count', 'distinct', 'join'].includes(op);
  return /(?:^|_)(?:cnt|count|parcels|rows|records|files)(?:_|$)/i.test(r.field)
    || r.field === 'line' && r.tables?.every((t) => t.kind === 'grep' && !t.windows);
};

// A named group and its adjacent tally are bound to that group's count column, not to the
// value of a different group or to a nearby figure such as a null count.
function namedCountGap(visible, r, marker) {
  const key = one(marker, 'key');
  if (r.tables?.length !== 1 || !key || r.rows.length !== 1 || !NAMED_COUNT.test(visible)) return null;
  const table = r.tables[0], col = key.slice(0, key.indexOf(':'));
  const fields = table.header.filter((f) => /^(?:cnt|count)$/i.test(f));
  if (fields.length !== 1 || table.tainted?.has(fields[0]) || table.tainted?.has(col)) return null;
  const counts = [...visible.matchAll(new RegExp(NAMED_COUNT, 'gu'))];
  if (!counts.some(([, name]) => r.rows[0].fields[col] === name)) return null;
  const byName = new Map(counts.map(([, name]) => [name, undefined]));
  for (const row of table.rows) {
    const name = row.fields[col];
    if (byName.has(name)) byName.set(name, byName.get(name) === undefined ? row : null);
  }
  for (const [, name, value] of counts) {
    const count = byName.get(name)?.fields[fields[0]];
    if (number(count) !== null && !same(count, value)) return textGap('이름 옆의 개수가 해당 행의 개수와 다름');
  }
  return null;
}

// Count positions, unlike nearby row ordinals, can replace the marker's figure. Match a set of
// explicit count positions one-to-one, including duplicate figures from different rows.
function countSlotGap(shown, numbers, scalar, distinct, prefix, matchesFigure) {
  if (distinct.length) {
    for (const [, ko, en] of shown.matchAll(DISTINCT_COUNT)) {
      if (!distinct.some((r) => same(r.value, ko ?? en))) return textGap('서로 다른 값의 개수가 표지와 다름');
    }
  }
  if (!scalar.length) return null;
  const bound = scalar.length === 1 ? prefix : Infinity;
  const slots = numbers.filter((n) => n.index < bound && !unitKey(n.unit) && (n.counted
    || COUNT_SLOT.test(shown.slice(n.index + n.text.length, n.index + n.text.length + 16).replace(/^[`*]*\s*/, '')))
    // `901번과 916번, 두 건뿐`: the rows' own numbers.
    && !(/^[`*]*번/u.test(shown.slice(n.index + n.text.length)) && scalar.some((r) => (r.rows ?? []).some((row) => Object.values(row.fields).some((cell) => same(cell, n.text))))));
  if (slots.length !== scalar.length) return null;
  const unused = slots.slice();
  const missed = [];
  for (const r of scalar) {
    const at = unused.findIndex((n) => matchesFigure(n, r, false));
    if (at < 0) missed.push(r); else unused.splice(at, 1);
  }
  let unbound = false;
  for (const r of missed) {
    const at = unused.findIndex((n) => matchesFigure(n, r));
    if (at >= 0) unused.splice(at, 1);
    else if (!numbers.some((n) => !slots.includes(n) && n.index < bound && matchesFigure(n, r))) {
      // `파일 3개의 해시는 두 종류다`: how many were compared, and the marker's figure in words.
      if (r.distinct !== undefined && inWords(shown, r.value) && slots.every((n) => n.value === r.rows.length)) continue;
      return textGap('본문 개수 자리에 적힌 값이 표지와 다름');
    } else unbound = true;
  }
  return unbound ? textNote('fact-claim-unbound', '개수 자리에 표지의 값이 없고 다른 위치에만 있음') : null;
}

// In a count immediately followed by an identifier list, unrelated numbers
// elsewhere in the chosen row do not prove the size of that list.
function enumeratedCodes(visible, numbers) {
  for (const n of numbers) {
    const from = n.index + n.text.length;
    const list = CODE_LIST.exec(visible.slice(from, from + 1024));
    if (!list) continue;
    const codes = [...list[1].matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    const family = BARE_CODE.exec(codes[0])?.[1];
    if (family && codes.every((code) => BARE_CODE.exec(code)?.[1] === family)
      && new Set(codes).size === codes.length && codes.length !== n.value) {
      return textNote('fact-claim-unbound', '본문 개수와 바로 뒤에 나열한 식별자 수가 다름');
    }
  }
  return null;
}

function countSubtotal(visible, numbers, results) {
  if (!results.some((r) => r.addends?.length >= 2)) return null;
  const subtotal = COUNT_SUBTOTAL.exec(visible);
  if (!subtotal) return null;
  const pos = subtotal.index + subtotal[0].length;
  const slots = numbers.filter((n) => /^[`*]*\s*건/u.test(visible.slice(n.index + n.text.length, n.index + n.text.length + 8)));
  const total = slots.at(-1), terms = slots.slice(0, -1);
  if (!total || total.index < pos || !terms.every((n) => n.index < subtotal.index)) return null;
  const sum = results.find((r) => r.addends?.length === terms.length && same(r.value, total.text));
  if (sum && !sameDecimal(sumDecimals(terms.map((n) => decimal(n.text))), decimal(total.text))) return textGap('나열한 건수의 합이 적힌 소계와 다름');
  return null;
}

// Read the total first, then walk the immediately preceding number tokens.
// Thousands separators belong to a token; they are not list separators.
function signedListGap(visible, numbers) {
  if (!visible.includes('합계') || !visible.includes('(')) return null;
  const parse = (s) => decimal(s.replace(/−/g, '-').replace(/[^\d.,+-]/g, ''));
  let at = 0;
  for (const m of visible.matchAll(LIST_TOTAL)) {
    while (at < numbers.length && numbers[at].index < m.index) at += 1;
    const size = Number(m[1]);
    if (size < 2 || at < size) continue;
    const terms = [];
    let end = m.index;
    for (let i = at - 1; i >= 0; i -= 1) {
      const n = numbers[i], tail = n.index + n.text.length;
      const between = visible.slice(tail, end);
      if (!(terms.length ? LIST_COMMA : LIST_END).test(between)) break;
      const minus = visible[n.index - 1] === '−';
      terms.push(decimal(minus ? `-${n.text}` : n.text));
      end = n.index - Number(minus);
    }
    const total = parse(m[2]);
    if (terms.length !== size || terms.includes(null) || total === null) continue;
    if (!sameDecimal(sumDecimals(terms), total)) return textGap('나열한 수들의 합계가 적힌 합계와 다름');
    const absTotal = m[3] ? parse(m[3]) : null;
    if (absTotal !== null && !sameDecimal(sumDecimals(terms.map((d) => d.digits < 0n ? negated(d) : d)), absTotal)) {
      return textGap('나열한 수들의 절댓값 합계가 적힌 값과 다름');
    }
  }
  return null;
}

// Code spans are often labels, but a second spelling of a cited identifier
// needs its own support. Keep ambiguous extra labels for a person.
function unsupportedCode(visible, columns, seenText) {
  const codes = new Map();
  const bare = (code) => code.startsWith('[') ? code.slice(1, -1) : code;
  for (const m of visible.matchAll(CODE)) codes.set(bare(m[0]), m[1] ?? m[2]);
  if (!codes.size) return null;
  const families = new Set(codes.values()), cited = new Set(), citedFamilies = new Set();
  for (const cells of columns) {
    for (const cell of cells) {
      if (typeof cell !== 'string') continue;
      for (const m of cell.matchAll(CODE)) {
        const family = m[1] ?? m[2];
        if (!families.has(family)) continue;
        cited.add(bare(m[0]));
        citedFamilies.add(family);
      }
    }
  }
  const other = new Map();
  for (const [code, family] of codes) {
    if (cited.has(code)) continue;
    let list = other.get(family);
    if (!list) other.set(family, list = []);
    list.push(code);
  }
  for (const [family, list] of other) {
    if (!citedFamilies.has(family) && list.length < 2) continue;
    const witnessed = list.filter((code) => seenText(new RegExp(`(?<![\\p{L}\\p{N}_-])${code}(?![\\p{L}\\p{N}_-])`, 'u')));
    if (witnessed.length < list.length && (citedFamilies.has(family) || witnessed.length)) {
      return textNote('fact-claim-unbound', '본문의 식별자 가운데 근거에서 찾지 못한 것이 있음');
    }
  }
  return null;
}

// A quoted numeric predicate is part of the scope, not a number in the output.
// Check it against the comparisons on a column with an explicit measurement unit.
function cutoffGap(visible, results) {
  if (!/[<≤>≥]/u.test(visible)) return null;
  for (const [, operator, amount, unit] of visible.matchAll(CUTOFF)) {
    const op = operator === '≤' ? '<=' : operator === '≥' ? '>=' : operator;
    const deg = /^(?:°c|℃|도)$/iu.test(unit);
    const expected = decimal(amount);
    let typed = false, matching = false;
    for (const r of results) {
      for (const t of r.tables ?? []) {
        if (!t.query?.sql) continue;
        for (const [, name, cmp, threshold] of t.query.sql.matchAll(SQL_CUTOFF)) {
          const column = name.toLowerCase();
          const fieldUnit = column.replace(/_(?:tenths|hundredths)$/, '').split('_').at(-1);
          if (deg ? fieldUnit !== 'celsius' : unitKey(fieldUnit) !== unitKey(unit)) continue;
          typed = true;
          const scale = column.endsWith('_tenths') ? 1 : column.endsWith('_hundredths') ? 2 : 0;
          const d = decimal(threshold);
          // A reported range can be the complement of the SQL's predicate.
          if ((cmp === op || OPPOSITE_CUTOFF[cmp] === op)
            && sameDecimal({ digits: d.digits, scale: d.scale + scale }, expected)) matching = true;
        }
      }
    }
    if (typed && !matching) return textNote('fact-claim-unbound', '본문의 수치 기준이 인용한 질의 조건과 다름');
  }
  return null;
}

const MONEY = /^(?:krw|usd|eur|jpy|cny|gbp)$/;
// Units of money and of things that no unit key here names: coins, shares, points, miles.
const STRAY_UNIT = /^(?:BTC|ETH|XRP|USDT|USDC|SATS?|CHF|CAD|AUD|HKD|SGD|TWD|THB|VND|INR|RUB|btc|eth|sats?|주|株|포인트|마일|코인|비트코인|이더|사토시|루피|바트|페소|루블|프랑)$/u;
const ROW_NUMBER = /^(?:id|seq|no|num|row|line|cnt|count|번호|순번|행|건수)$/i;
const DIFFERENCE_FIELD = /(?:^|_)(?:diff|difference|delta)(?:_|$)/i;
const ASIDE = /^\s*\([^()\n]*\)/u;
const SHARED_DIFFERENCE = /(?:차이(?:가|는|도)?\s*(?:모두|전부|각각)\s*|(?:differences?\s+(?:are\s+)?(?:all|each)|(?:all|each)\s+differences?\s+(?:are|is))\s*)[*`]*([-−+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)[*`]*(?:\s*(?:이다|입니다|다|임))?[\s.!。]*$/iu;

// In `A(40건), B(40건)은 차이가 모두 0이다` the asides name input
// figures. The single difference after the list belongs to every named row.
function sharedDifference(visible, subjects) {
  const spans = [];
  let end;
  for (const [, [start, afterName]] of subjects) {
    if (end !== undefined && !/^\s*[,;·]\s*$/u.test(visible.slice(end, start))) return null;
    const aside = ASIDE.exec(visible.slice(afterName));
    if (!aside) return null;
    end = afterName + aside[0].length;
    spans.push([afterName, end]);
  }
  const tail = visible.slice(end);
  const claim = SHARED_DIFFERENCE.exec(tail);
  if (!claim || /\d/.test(tail.slice(0, claim.index))) return null;
  return { value: claim[1].replace('−', '-'), spans };
}

// Separate same-table claims at row labels, not at every comma: a label may have
// several figures and two rows may even report the same figure.
function mixedRows(visible, results, markers) {
  const tables = new Map();
  for (const [i, r] of results.entries()) {
    if ((one(markers[i], 'op') ?? 'get') !== 'get' || r.tables?.length !== 1 || r.rows.length !== 1) continue;
    const table = r.tables[0];
    let rows = tables.get(table);
    if (!rows) tables.set(table, rows = new Map());
    let entries = rows.get(r.rows[0]);
    if (!entries) rows.set(r.rows[0], entries = []);
    entries.push(r);
  }
  const gap = () => ({ finding: textGap('같은 표의 서로 다른 행 값을 한 항목처럼 합쳐 씀') });
  for (const rows of tables.values()) {
    if (rows.size < 2) continue;
    const entries = [...rows.values()].flat();
    const onlyDifferences = entries.length === results.length && entries.every((r) => DIFFERENCE_FIELD.test(r.field) && number(r.value) !== null);
    if (!onlyDifferences && new Set(entries.map((r) => r.field)).size < 2) continue;
    const owners = new Map();
    for (const row of rows.keys()) {
      for (const [field, cell] of Object.entries(row.fields)) {
        // A row may be named by its number: `seq=106`.
        const label = /^\d+$/.test(text(cell)) ? `${field}=${text(cell)}` : text(cell);
        if (PROSE_COLUMN.test(field) || !/^[\p{L}][\p{L}\p{N}_ =-]{1,39}$/u.test(label)) continue;
        owners.set(label, owners.has(label) && owners.get(label) !== row ? null : row);
      }
    }
    const starts = new Map();
    // A bold heading before a colon names the topic, not the first of the rows. A subject can be written in backticks or followed by a Korean particle.
    const heading = /^\s*(?:[-*+]\s+)?\*\*[^*\n]+\*\*\s*[:：]/u.exec(visible)?.[0].length ?? 0;
    for (const m of visible.matchAll(/`([^`\n]+)`|[\p{L}][\p{L}\p{N}_-]*/gu)) {
      if (m.index < heading) continue;
      const name = m[1] ?? m[0];
      const row = owners.get(name) ?? (m[1] === undefined && /[은는이가을를의도와과에로만]$/u.test(name) ? owners.get(name.slice(0, -1)) : null);
      if (row && !starts.has(row)) starts.set(row, [m.index, m.index + m[0].length]);
    }
    if (starts.size === rows.size) {
      const subjects = [...starts].sort((a, b) => a[1][0] - b[1][0]);
      const shared = onlyDifferences ? sharedDifference(visible, subjects) : null;
      if (shared) {
        if (entries.some((r) => !same(r.value, shared.value))) return { finding: textGap('본문에 적힌 공통 차이가 표지와 다름') };
        return { context: shared.spans };
      }
      if (onlyDifferences && new Set(entries.map((r) => r.field)).size < 2) continue;
      const clauses = subjects.map(([, [at]], i) => lineValues(visible.slice(at, subjects[i + 1]?.[1][0])).numbers);
      const has = (nums, value) => nums.some((n) => isFigure(n, value));
      for (const [i, [row]] of subjects.entries()) {
        if (rows.get(row).some((r) => number(r.value) !== null && !has(clauses[i], r.value)
          && clauses.some((nums, j) => j !== i && has(nums, r.value)))) return gap();
      }
      continue;
    }
    if (onlyDifferences && new Set(entries.map((r) => r.field)).size < 2) continue;
    // Retain the single-item check for conflicting selectors. Parenthesized
    // pairs have a separate name/number check below.
    const pairs = visible.matchAll(/\([^()]*\)/g);
    if (!pairs.next().done && !pairs.next().done) continue;
    const conflicting = markers.filter((m, i) => rows.has(results[i].rows?.[0]) && (one(m, 'op') ?? 'get') === 'get');
    const rowNumbers = new Set(conflicting.map((m) => one(m, 'row')).filter(Boolean));
    const keys = new Map();
    for (const m of conflicting) {
      const key = m.fields.get('key');
      if (key?.length !== 1) continue;
      const at = key[0].indexOf(':');
      const col = key[0].slice(0, at), val = key[0].slice(at + 1);
      if (keys.has(col) && keys.get(col) !== val && !(val.length >= 2 && wordIn(visible, val))) return gap();
      keys.set(col, val);
    }
    if (rowNumbers.size > 1) return gap();
  }
  return null;
}

// null when the words of the line are what its markers verified, else the rule they break.
// `seen(n)`: the number stands in something the conversation was shown; `seenText(re)`: some text
// it was shown matches `re`.
function lineAgrees(visible, results, markers, seen, seenText, seenRequirement, sums, metadataTag, prefix) {
  const context = results.length === 1 ? scalarContext(visible, results[0], markers[0]) : null;
  if (context?.gap) return textGap(context.gap);
  if (context) visible = context.visible;
  const allowed = [];
  const allowedRows = [], counted = [];
  for (const [k, r] of results.entries()) {
    const marker = markers[k];
    allowed.push(r.value, ...(r.values ?? []), ...(r.names ?? []), ...[...(r.of ?? []), ...(r.addends ?? [])].map((f) => f.value), one(marker, 'has'), one(marker, 'n'), one(marker, 'row'));
    // What the evidence itself was searched or filtered for may be named beside it.
    for (const t of r.tables ?? []) {
      for (const narrow of t.narrow ?? []) {
        if (narrow.kind === 'grep') allowed.push(narrow.pattern ?? narrow.text);
        for (const c of narrow.conditions ?? []) allowed.push(condition(c)?.value);
      }
    }
    for (const name of ['key', 'where']) for (const v of marker.fields.get(name) ?? []) allowed.push(name === 'key' ? v.slice(v.indexOf(':') + 1) : condition(v)?.value);
    if ((one(marker, 'op') ?? 'get') === 'get' || ['first', 'last', 'rank', 'min', 'max'].includes(one(marker, 'op'))) allowedRows.push(...r.rows);
    else counted.push(r.rows);
  }
  const values = allowed.filter((v) => v !== undefined && v !== null);
  // Every cell of the rows the markers chose, and of the rows they counted.
  const rowCells = allowedRows.flatMap((r) => Object.values(r.fields));
  const countedCells = counted.flatMap((rows) => rows.slice(0, 2000).flatMap((r) => Object.values(r.fields)));
  const matches = [...new Set(allowedRows.filter((r) => r.match))];
  // A later breakdown of a verified sum may cite just the split-out term. Require
  // the identical source row, that term's value and the exact remainder.
  let breakdown;
  for (const [, totalText, expression] of visible.replace(/[`*]/g, '').matchAll(PRINTED_SUM)) {
    const terms = expression.split('+').map((term) => term.trim());
    const total = decimal(totalText), amounts = terms.map(decimal);
    if (!total || amounts.includes(null) || !sameDecimal(sumDecimals(amounts), total)) return textGap('괄호 안 항목이 적힌 합계와 맞지 않음');
    const own = results.some((sum) => {
      if (sum.addends?.length !== terms.length || !same(sum.value, totalText)) return false;
      const unused = terms.slice();
      for (const term of sum.addends) {
        const at = unused.findIndex((v) => same(term.value, v));
        if (at < 0) return false;
        unused.splice(at, 1);
      }
      return true;
    });
    if (own || terms.length === 2 && sums.some((sum) => same(sum.value, totalText) && sum.addends.some((term) =>
      terms.some((v) => same(term.value, v)) && results.some((r) => same(r.value, term.value) && r.rows.some((row) => term.rows.includes(row)))))) {
      values.push(totalText);
      (breakdown ??= []).push(...terms);
    }
  }
  if (matches.length) {
    for (const m of visible.matchAll(/`((?:[A-Za-z]:)?[^`:\n]+\.[A-Za-z0-9]{1,8}):(\d+)`|([\p{L}\p{N}_.-]+\.(?:txt|csv|tsv|jsonl?|log)):(\d+)\b/giu)) {
      const name = m[1] ?? m[3], coord = m[2] ?? m[4];
      const rows = matches.filter((r) => r.n === Number(coord));
      const at = rows.filter((r) => r.match.file && (sameCell('file', r.match.file, name) || !name.includes('/') && !name.includes('\\') && fileLeaf(r.match.file) === name));
      if (!at.length) return textGap(rows.some((r) => !r.match.file) ? '검색 결과에 파일명 없음; grep -Hn으로 확인' : '고른 행에 해당 파일·줄 번호 없음');
      const uid = /^`?\s*\(\s*`?uid\s*=\s*([\p{L}\p{N}_.:-]+)/iu.exec(visible.slice(m.index + m[0].length))?.[1];
      if (uid && !at.some((r) => r.fields.uid === uid)) return textGap('해당 파일·줄에 적힌 UID가 없음');
    }
  }
  // `transfers.csv:6` beside a row chosen from that file as a file tool read it: the line it stands on, or the record
  // it is counted as with the heading (a quoted cell over two lines, a blank line). What a command printed
  // (`sed -n 1454p`) is numbered by its output, and an item of a JSON array by its place, not by the file's lines (a
  // JSON Lines record is its line). Several
  // places (`transfers.csv:1, transfers.csv:3`) or a span (`transfers.csv:2-6`) hold it where one of them does.
  const lineOf = new Map();
  for (const t of results.flatMap((r) => r.tables ?? [])) {
    if (!t.path || (t.kind !== 'csv' && t.kind !== 'lines' && !(t.kind === 'json' && /\.(?:jsonl|ndjson)$/i.test(t.path)))) continue;
    const at = t.rows.flatMap((row, k) => (!row.match && allowedRows.includes(row) ? [row.n, ...(t.kind === 'csv' ? [k + 2] : [])] : []));
    if (at.length) lineOf.set(fileLeaf(t.path), [...(lineOf.get(fileLeaf(t.path)) ?? []), ...at]);
  }
  for (const [leafName, lines] of lineOf) {
    const places = [...visible.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_.-])${leafName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?::L?|#L)(\\d+)(?:\\s?[-–~]\\s?L?(\\d+))?(?!\\d)`, 'giu'))];
    if (places.length && !places.some((m) => lines.some((n) => n >= Number(m[1]) && n <= Number(m[2] ?? m[1])))) return textGap('고른 행에 해당 파일·줄 번호 없음');
  }
  // `21만 6천 원`, `1만 2,400건` are one amount: where it is a verified value it is not read as
  // 21 and 6.
  let shown = visible.replace(KO_AMOUNT, (m) => {
    const amount = koNumber(m.trimEnd());
    return amount !== null && values.some((v) => number(v) === amount) ? ' '.repeat(m.length) : m;
  });
  // A digest written in part (`33b08812…`, `끝 8자리 920529d5`) is the start or the end of one
  // the markers stand on. Another row's digest may stand beside the chosen row's own.
  const digests = [...values, ...rowCells, ...countedCells].map((v) => text(v).toLowerCase()).filter((v) => HEX_DIGEST_CELL.test(v));
  if (digests.length) {
    const isHexPart = (p, idx) => {
      if (/\d/.test(p) && /[a-f]/i.test(p)) return true;
      if (/^\d{6,}$/.test(p)) {
        const after = shown.slice(idx + p.length, idx + p.length + 4);
        const before = shown.slice(Math.max(0, idx - 16), idx);
        return /^(?:…|\.\.\.)/.test(after) || /(?:해시|hash|digest|앞\s*\d*\s*자리|끝\s*\d*\s*자리)[\s:는은이가]*$/iu.test(before);
      }
      return false;
    };
    const hexHits = [...shown.matchAll(HEX_PART)].filter((m) => isHexPart(m[0], m.index));
    const parts = hexHits.map((m) => m[0].toLowerCase());
    const of = (list, p) => list.some((d) => d.startsWith(p) || d.endsWith(p));
    const others = results.flatMap((r) => r.tables ?? []).flatMap((t) => t.rows.slice(0, 4000)).flatMap((r) => Object.values(r.fields)).map((v) => text(v).toLowerCase()).filter((v) => HEX_DIGEST_CELL.test(v));
    const ownWritten = digests.every((d) => parts.some((p) => d.startsWith(p) || d.endsWith(p)));
    if (parts.some((p) => !of(digests, p) && !(ownWritten && of(others, p)))) return unexplained('적힌 해시 조각이 고른 값의 앞뒤에 없음');
    for (const m of hexHits.slice().reverse()) shown = shown.slice(0, m.index) + ' '.repeat(m[0].length) + shown.slice(m.index + m[0].length);
  }
  // `4월 8일`, a date without its year, is a day the markers' values or rows hold, or one the
  // conversation was shown.
  for (const m of [...shown.matchAll(MONTH_DAY)]) {
    const [month, day] = [m[1], m[2]].map((d) => d.padStart(2, '0'));
    const held = [...values, ...rowCells, ...countedCells].some((v) => canon(v).includes(`-${month}-${day}`))
      || seenText(new RegExp(`\\d{4}-${month}-${day}(?!\\d)|(?<!\\d)0?${Number(month)}월\\s*0?${Number(day)}일`, 'u'));
    if (!held) return unexplained('적힌 월·일을 확인할 근거 없음');
    shown = shown.slice(0, m.index) + ' '.repeat(m[0].length) + shown.slice(m.index + m[0].length);
  }
  // A time written with its zone (`09:00 KST`, `한국 시간 18:15`, `…Z`) is read on that zone's
  // clock. Against an instant the markers stand on (a value written with its zone, seconds a
  // marker converted) it is that instant's time there; the instant's time on another clock under
  // this zone's name is another time.
  const instants = [...values, ...rowCells].map(zonedInstant).filter((ms) => ms !== null);
  const clocks = new Set(['UTC', 'Asia/Seoul']);
  for (const [k, r] of results.entries()) {
    const conv = one(markers[k], 'conv'), field = one(markers[k], 'field');
    if (one(markers[k], 'tz')) clocks.add(one(markers[k], 'tz'));
    if (EPOCHS.has(conv) && field && r.rows?.length === 1) { const ms = epochOf(r.rows[0].fields[field], conv); if (ms !== null) instants.push(ms); }
  }
  for (const v of [...values, ...rowCells]) { const z = /(?:Z|[+-]\d{2}:?\d{2})$/i.exec(text(v)); if (z && zonedInstant(v) !== null) clocks.add(zoneOf(z[0])); }
  const zoned = new Set();
  const exif = results.some(metadataClock);
  if (instants.length) {
    const clockText = exif ? exifClock(shown) : shown;
    for (const m of clockText.matchAll(STAMP)) {
      const zone = zoneNear(clockText, m.index, m[0].length);
      if (!zone) continue;
      // Check every zone label attached to the stamp (e.g., `…Z(KST)` names two zones).
      const zones = [zone];
      const tail = clockText.slice(m.index + m[0].length, m.index + m[0].length + 24).replace(/^`/, '');
      const first = ZONE_AFTER.exec(tail);
      if (first) {
        const extra = ZONE_AFTER.exec(tail.slice(first[0].length));
        const z2 = extra ? zoneOf(extra[1].replace(/\s+/g, '')) : null;
        if (z2) zones.push(z2);
      }
      if (zones.every((z) => instants.some((ms) => stampFits(wallClock(ms, z), m[0])))) { zoned.add(m[0]); continue; }
      if (zones.some((z) => !instants.some((ms) => stampFits(wallClock(ms, z), m[0]))
        && instants.some((ms) => [...clocks].some((other) => other !== z && stampFits(wallClock(ms, other), m[0]))))) return unexplained('적힌 시간대로 변환하면 시각이 다름');
    }
  }
  const { quotes, stamps, numbers } = lineValues(shown, exif, true);
  // A time to the minute is the time of a cell that also has seconds (`12:00` of `… 12:00:00`).
  const clockOf = (cell, token) => { const t = /^\d{4}-\d{2}-\d{2} (\d{2}:\d{2}(?::\d{2})?)$/.exec(canon(cell))?.[1]; return Boolean(t) && /^\d{1,2}:\d{2}(?::\d{2})?$/.test(canon(token)) && same(t, canon(token).padStart(5, '0')); };
  const inRow = (token) => allowedRows.some((r) => Object.values(r.fields).some((cell) => same(cell, token) || canon(cell).startsWith(`${canon(token)} `) || canon(cell).endsWith(` ${canon(token)}`) || clockOf(cell, token) || includes(cell, token) && text(token).length >= 8));
  // `11/09`, `26.11.09`: the day of a time the markers or the chosen rows hold; `오후 5시`, `5시 반`: its hour and minute.
  const shortly = (token) => {
    const day = shortDay(token), clock = !day && koClock(token);
    if (!day && !clock) return false;
    return [...values, ...allowedRows.flatMap((r) => Object.values(r.fields))].map(canon).some((cell) => {
      if (day) return day.year ? cell.includes(`${day.year}-${day.day}`) : new RegExp(`(?:^|\\d{4}-)${day.day}(?:$|[ T])`).test(cell);
      const at = /(?:^|[ T])(\d{2}):(\d{2})/.exec(cell);
      return Boolean(at) && clock.hours.includes(Number(at[1])) && (clock.minute === null || clock.minute === Number(at[2]));
    }) || Boolean(clock) && [...values, ...allowedRows.flatMap((r) => Object.values(r.fields))].some((cell) => !/^\d{4}-\d{2}-\d{2}|^\d{1,2}:\d{2}/.test(canon(cell)) && toldHours(cell)
      // A time a message tells in its words (`회의는 오후 3시 반에`) told again (`15시 30분`).
      .some((c) => c.hours.some((h) => clock.hours.includes(h)) && (clock.minute === null || clock.minute === c.minute)));
  };
  const ok = (token) => values.some((v) => same(v, token) || includes(v, token) && text(token).length >= 2 && number(token) === null) || inRow(token) || shortly(token);
  let absentTags;
  if (results.some((r) => r.fullTags)) {
    for (const [, list] of visible.matchAll(ABSENT_TAGS)) {
      const names = [...list.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
      for (const r of results) {
        if (!r.fullTags || !names.some((name) => same(name, r.fullTags))) continue;
        if (names.some((name) => r.tables[0].rows.some((row) => same(row.fields.name, name)))) return textGap('없다고 한 태그가 고른 출력에 있음');
        absentTags ??= new Set();
        for (const name of names) absentTags.add(name);
      }
    }
  }
  // The columns and the files the markers stand on, by name.
  const things = new Set(results.flatMap((r) => [one(r.marker, 'field'), one(r.marker, 'by'), one(r.marker, 'on'), ...[...(r.marker.fields.get('key') ?? []), ...(r.marker.fields.get('where') ?? [])].map((c) => c.split(/[:=<>!~]/)[0]), ...(r.files ?? [])]).filter(Boolean).map(plainText));
  let requirements;
  for (const q of quotes) {
    if (ok(q) || things.has(plainText(q)) || q.includes('\\n') && ok(q.replaceAll('\\n', '\n')) || absentTags?.has(q)) continue;
    requirements ??= new Set([...visible.matchAll(REQUIREMENT_QUOTE)].map((m) => unemphasize(m[1])));
    if (requirements.has(q) && seenRequirement(q)) continue;
    // A quoted SQL declaration need not be in the row giving the table count.
    // Require the exact declaration in an observed CREATE TABLE for the named table.
    const reference = /^(\w+) REFERENCES (\w+)$/i.exec(q);
    if (reference || /^(?:INTEGER|TEXT|REAL|BLOB|NUMERIC) PRIMARY KEY$/i.test(q)) {
      const table = /`([A-Za-z_]\w*)`/.exec(visible)?.[1];
      const clause = reference ? `${reference[1]}\\s+(?:\\w+\\s+)?REFERENCES\\s+${reference[2]}` : q;
      if (table && seenText(new RegExp(`\\bCREATE TABLE\\s+${table}\\s*\\([^;]*?\\b${clause}\\b`, 'i'))) continue;
    }
    const diff = /^([-+\d,.]+)\s+[−-]\s+([-+\d,.]+)$/.exec(q);
    if (diff && results.some((r) => r.difference?.every((v, i) => same(v, diff[i + 1])))) continue;
    return unexplained('고른 근거에 적힌 인용문 없음');
  }
  // A partial chat read may start after its day separator. Combine a cited clock
  // with a cited day only for the same file, not with a day from another chat.
  const chatStamp = (stamp) => {
    const parts = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d)(?::00)?$/.exec(canon(stamp));
    if (!parts) return false;
    const [, day, clock] = parts;
    return allowedRows.some((r) => {
      if (canon(r.fields.time) !== clock) return false;
      if (r.fields.date) return r.fields.date === day;
      const file = r.match?.file ?? results.flatMap((result) => result.tables ?? []).find((t) => t.path && t.rows.includes(r))?.path;
      if (!file) return false;
      return results.some((result) => result.tables?.some((t) => {
        if (t.kind !== 'grep') return false;
        const sep = t.rows.findLast((candidate) => candidate.n < r.n && candidate.match?.file
          && (file === candidate.match.file || file.endsWith(`/${candidate.match.file}`))
          && /^-{3,}\s*\d{4}년/.test(candidate.fields.line));
        return sep && matches.includes(sep) && canon(sep.fields.line).replace(/^-{3,}\s*/, '').startsWith(day);
      }));
    });
  };
  for (const s of stamps) if (!zoned.has(s) && !ok(s) && !chatStamp(s) && !values.some((v) => canon(v).includes(canon(s)))) return unexplained('고른 근거에 적힌 날짜·시각 없음');
  // A name the marker verified, or a name of two words or more in a row it chose, written on the
  // line a letter or two off (`Alpha Rey` beside value="Alpha Ray"), is another name.
  for (const [k, r] of results.entries()) {
    if (!r.rows || counted.includes(r.rows)) continue;
    const marker = markers[k];
    const named = [one(marker, 'value'), ...(marker.fields.get('key') ?? []).map((v) => v.slice(v.indexOf(':') + 1))];
    const has = one(marker, 'has');
    if (has && !(r.field === 'line' && /^(?:[^:\n]+:)?\d+:/.test(has))) named.push(has);
    const rowNames = r.rows.slice(0, 8).flatMap((row) => Object.entries(row.fields).filter(([column, cell]) => !PROSE_COLUMN.test(column) && /[A-Za-z]/.test(cell) && PERSON_NAME.test(text(cell)) && text(cell).length <= 40).map(([, cell]) => cell));
    if (named.some((v) => v !== undefined && misspelled(visible, v)) || rowNames.some((v) => misspelled(visible, v, true))) return unexplained('적힌 이름이 고른 행의 이름과 다름');
  }
  // A number of the chosen row is one of its own numbers, not a run of digits inside another.
  // One written as a row's place (`10번째`, `row 10`) is that row's number or a cell that is that
  // number, and one taken out of a date or a time is written as part of one (`11월 3일`).
  const wholes = (cell) => (text(cell).replace(/(?<=\d),(?=\d{3})/g, '').match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  // A number written inside a cell of words (`선급금 300만 원은 …`): `3만 원` is there as 30000 or as `3만`, not as a `3`.
  const within = (cell, n) => n.scaled === null ? wholes(cell).includes(n.value)
    : wholes(cell).includes(n.scaled) || /[천만억조]/u.test(cell) && lineValues(text(cell)).numbers.some((x) => x.scaled === n.scaled);
  // Digits in a row inside a digest are no figure.
  const isDigest = (cell) => HEX_DIGEST_CELL.test(text(cell).toLowerCase());
  const timed = (cell) => /^\d{4}-\d{2}-\d{2}|^\d{1,2}:\d{2}/.test(canon(cell));
  // A marker's own figure, and whether the line writes it.
  const scalar = results.filter((r) => number(r.value) !== null);
  const figures = scalar.map((r) => r.value);
  // `약 57만 원` stands for 571,097: it is that figure to the step it is written to, rounded or
  // cut off there (`약 21억` is not 20.3억).
  const near = (n, v) => {
    const x = n.scaled ?? n.value;
    if (!n.approx || number(v) === null || x === 0) return false;
    const q = number(v) / n.grain;
    return [Math.sign(q) * Math.round(Math.abs(q)), Math.trunc(q)].some((k) => Math.abs(k * n.grain - x) <= n.grain * 1e-9);
  };
  const matchesValue = (n, v, round = true, unit = null) => isFigure(n, v, unit) || koNumber(v) === (n.scaled ?? n.value) || round && near(n, v);
  // A marker's own figure written with 천·만·억 (`120,000만 원` of 120000) is that figure in a unit nothing gives:
  // the check of such units below notes it.
  const ownFace = (n, r) => Boolean(n.scale) && same(r.value, n.text);
  // So is a cell of the chosen row in a column that gives no unit and numbers no rows (`award` 3065000 written
  // `3,065,000만 원`): the column may keep 만원 without saying so, and the line is noted, not verified.
  const unbound = new Set();
  const faceCell = (n, column, cell) => Boolean(n.scale) && !unitIn(column) && !ROW_ID.test(column) && !ROW_NUMBER.test(column) && same(cell, n.text) && Boolean(unbound.add(n));
  const matchesFigure = (n, r, round = true) => matchesValue(n, r.value, round, r.said ?? r.unit) || ownFace(n, r)
    || r.field === 'celsius_tenths' && /^`?\s?도/u.test(shown.slice(n.index + n.text.length)) && number(r.value) === n.value * 10;
  let unboundAssignment = false;
  const assignments = new Map();
  const fieldOf = (r) => r.field === 'value' && r.rows.length === 1 && r.tables?.some((t) => t.kind === 'keyed') ? r.rows[0].fields.name : r.field;
  if (scalar.some((r) => r.field) && visible.includes('=')) {
    for (const [, field, value] of visible.matchAll(FIELD_NUMBER)) {
      const list = assignments.get(field);
      if (list) list.push(value);
      else if (scalar.some((r) => fieldOf(r) === field)) assignments.set(field, [value]);
    }
    for (const [field, list] of assignments) {
      for (const value of list) {
        if (scalar.some((r) => fieldOf(r) === field && same(r.value, value)) || allowedRows.some((row) => same(row.fields[field], value))) continue;
        // With two occurrences the other may refer to a different selected row using a
        // different column name. Keep that case open, but not a value absent from those rows.
        if (list.length === 1 || !rowCells.some((cell) => same(cell, value))) return textGap('이름=값에 적힌 수가 해당 열의 표지와 다름');
        unboundAssignment = true;
      }
    }
  }
  if (results.length === 1) {
    const namedGap = namedCountGap(visible, results[0], markers[0]);
    if (namedGap) return namedGap;
  }
  const rowCheck = markers.length >= 2 ? mixedRows(shown, results, markers) : null;
  if (rowCheck?.finding) return rowCheck.finding;
  const inDifferenceContext = (n) => rowCheck?.context?.some(([from, to]) => n.index >= from && n.index < to);
  const distinct = scalar.filter((r) => r.distinct !== undefined);
  // `두 가지다` of two distinct values: the marker's own figure in words, neither denied nor a limit.
  const kindsInWords = (r) => { const word = [, , '두', '세|셋', '네|넷', '다섯', '여섯', '일곱', '여덟', '아홉', '열'][r.distinct]; return Boolean(word) && new RegExp(`(?<![가-힣])(?:${word})\\s?(?:가지|종류|종)(?!\\s?(?:이상|이하|미만|초과|넘|(?:가|이|은|는)?\\s?아니))`, 'u').test(visible); };
  const implicit = (r) => r.fullTags || r.wider && r.value === '0' && (ABSENCE.test(visible) || ABSENT_PROSE.test(visible))
    || r.distinct === 1 && /한\s*가지|같(?:다|은|고|습니다)|동일|\b(?:one|same|identical)\b/iu.test(visible) || r.distinct > 1 && kindsInWords(r);
  const counts = [];
  const source = one(markers[0], 'src');
  const sameResult = results.length > 1 && markers.every((m) => one(m, 'src') === source && (one(m, 'op') ?? 'get') === 'get');
  if (!rowCheck?.context && results.some((r, i) => tallyMarker(r, markers[i]))) {
    for (const [i, r] of results.entries()) {
      if (number(r.value) !== null && !implicit(r) && !unitKey(r.unit ?? r.said) && !assignments.has(fieldOf(r))
          && (tallyMarker(r, markers[i]) || sameResult && !numbers.some((n) => unitKey(n.unit) && matchesFigure(n, r)))) counts.push(r);
    }
  }
  let composed;
  const written = (v) => numbers.some((n) => matchesValue(n, v))
    || scalar.some((r) => r.value === v && (assignments.get(fieldOf(r))?.some((n) => same(n, v)) || numbers.some((n) => matchesFigure(n, r))))
    // The figure of a message may be written as part of its quoted words.
    || scalar.some((r) => r.value === v && /^(?:text|line|message)$/i.test(r.field ?? '') && quotes.some((q) => lineValues(q).numbers.some((n) => matchesValue(n, v, false))))
    || breakdown?.some((n) => same(n, v))
    || (composed ??= [...visible.matchAll(KO_AMOUNT)].map((m) => koNumber(m[0].trimEnd()))).includes(number(v));
  // Every cell of the results the markers stand on.
  let cellsOfAll = null;
  const elsewhere = (n) => (cellsOfAll ??= results.flatMap((r) => r.tables ?? []).flatMap((t) => t.rows.slice(0, 4000)).flatMap((r) => Object.entries(r.fields)))
    .some(([column, cell]) => isFigure(n, cell, unitIn(column)) || number(cell) === null && !isDigest(cell) && within(cell, n) && !timed(cell));
  // What stands beside a number, and whether the markers account for it.
  const beside = (n) => {
    const after = shown.slice(n.index + n.text.length, n.index + n.text.length + 4), before = shown.slice(Math.max(0, n.index - 12), n.index);
    const idLabel = /(?:^|[^\p{L}\p{N}_])id\s*[:=#]?\s*$/iu.test(before);
    const place = /^\s?(?:번째|번|행|줄)|^(?:st|nd|rd|th)\b/iu.test(after)
      || /(?:^|[^\p{L}\p{N}_])(?:row|line|id|no\.?|seq)\s*[:=#]?\s*$/iu.test(before)
      || /(?:행|줄|#|번호|사번)\s*[:=#]?\s*$/iu.test(before);
    return { after, place, idLabel, dated: /^\s?(?:년|월|일|시|분|초)/u.test(after) };
  };
  const accounted = (n, { after, place, idLabel, dated }) => {
    // An explicit `id <N>` label beside a row that has an `id` column must match that column,
    // not another column, the CSV line number, or an unrelated table elsewhere in the transcript.
    if (idLabel && allowedRows.some((r) => Object.keys(r.fields).some((k) => k.toLowerCase() === 'id'))) {
      return allowedRows.some((r) => Object.entries(r.fields).some(([k, cell]) => k.toLowerCase() === 'id' && same(cell, n.text)));
    }
    // `grep -n ... | head` still prints the source line number as part of the line.
    if (place && allowedRows.some((r) => r.fields.line?.startsWith(`${n.value}:`))) return true;
    if (values.some((v) => isFigure(n, v) || koNumber(v) === (n.scaled ?? n.value)) || scalar.some((r) => ownFace(n, r) || [r.said, r.unit].some((unit) => unit && isFigure(n, r.value, unit)))) return true;
    if (allowedRows.some((r) => n.scaled === null && r.n === n.value || Object.entries(r.fields).some(([column, cell]) => isFigure(n, cell, unitIn(column))))) return true;
    if (allowedRows.some((r) => Object.entries(r.fields).some(([column, cell]) => faceCell(n, column, cell)))) return true;
    const part = (cell) => number(cell) === null && !isDigest(cell) && within(cell, n) && (dated || !timed(cell));
    // A part of a date or an identifier the marker names (`11월 3일` beside `ts~2026-11-03`).
    if (!place && values.some(part)) return true;
    if (!place && allowedRows.some((r) => Object.values(r.fields).some(part))) return true;
    // Beside a count or a sum: how many rows it covers, and which (`1건(2번)`).
    if (!place && n.scaled === null && counted.some((rows) => rows.length === n.value)) return true;
    if (/^\s?건/u.test(after) && n.value === 1 && allowedRows.length && new Set(allowedRows).size === 1) return true;
    if (/^`?\s?도/u.test(after) && results.some((r) => r.field === 'celsius_tenths' && number(r.value) === n.value * 10)) return true;
    if (/^`?\s?도\s*(?:초과|미만|이상|이하)/u.test(shown.slice(n.index + n.text.length)) && seen(n)) return true;
    if (/^개\s*(?:파일|사진|문서)/u.test(shown.slice(n.index + n.text.length))) {
      const files = new Set(results.flatMap((r) => r.files ?? []).filter(Boolean).map((p) => p.split(/[\\/]/).at(-1)));
      const named = new Set(visible.match(NAMED_FILE) ?? []);
      if (named.size && named.size === n.value && [...named].every((f) => files.has(f))) return true;
    }
    if (/^\s?(?:번|행)/u.test(after) && counted.some((rows) => rows.some((r) => r.n === n.value || Object.values(r.fields).some((cell) => same(cell, n.text))))) return true;
    // A rank among what was counted (`건수 1위`).
    if (/^\s?(?:위|등)(?:[은는이가를의로도]|[\s,.)]|$)/u.test(after) && Number.isInteger(n.value) && n.value >= 1 && counted.some((rows) => n.value <= rows.length)) return true;
    // A figure the markers verified, or another number of the chosen row, written round.
    return !place && [...figures, ...allowedRows.slice(0, 8).flatMap((r) => Object.values(r.fields))].some((v) => near(n, v));
  };
  const known = [], open = [];
  for (const n of numbers) { const at = beside(n); (accounted(n, at) ? known : open).push({ n, ...at }); }
  // A bare denial of the only reported figure contradicts that fact; row
  // numbers do not make the denial a second numeric claim.
  if (results.length === 1 && !open.length) {
    const claims = known.filter(({ place }) => !place);
    if (claims.length === 1 && same(results[0].value, claims[0].n.text)
        && deniesFigure(shown, claims[0].n)) return textGap('본문이 표지의 수를 부정함');
  }
  // The amount a written number stands for, and the amounts a line may be worked out from: its
  // markers' figures, the numbers of the rows they chose, and what the line writes that the
  // markers account for or that the conversation was shown.
  const amount = (n) => decimal(String(n.scaled ?? n.text));
  // Neither the number of a row nor a zero works anything out.
  const inputs = (but) => [...figures, ...allowedRows.slice(0, 8).flatMap((r) => Object.entries(r.fields).filter(([column]) => !ROW_ID.test(column)).map(([, cell]) => cell))].map(decimal)
    .concat(known.filter(({ place }) => !place).map(({ n }) => amount(n)), open.filter(({ n }) => n !== but && (elsewhere(n) || seen(n))).map(({ n }) => amount(n)))
    .filter((d, i, all) => d !== null && d.digits !== 0n && all.findIndex((other) => other !== null && sameDecimal(other, d)) === i).slice(0, 32);
  // A number worked out from those: a sum or a difference of two, a ratio or an average (rounded
  // to the places it is written with, `%` for a percentage), the sum of all the markers' figures
  // or of all the line's verified numbers, or the marker's own cell added to another of its column.
  const derived = (n) => {
    const d = amount(n);
    if (d === null) return false;
    const is = (x) => sameDecimal(x, d);
    const list = inputs(n), percent = /^(?:%|퍼센트)$/u.test(n.unit ?? '');
    const ratio = percent || d.scale > 0 || Math.abs(Number(d.digits)) / 10 ** d.scale >= 10;
    for (const [i, a] of list.entries()) {
      for (const [j, b] of list.entries()) {
        if (i === j) continue;
        if (i < j && is(sumDecimals([a, b])) || is(sumDecimals([a, negated(b)]))) return true;
        if (ratio && b.digits !== 0n && roundsTo(percent ? { digits: a.digits * 100n, scale: a.scale } : a, b, d)) return true;
      }
    }
    for (const group of [figures.map(decimal), known.map((k) => amount(k.n))]) if (group.length >= 3 && group.every(Boolean) && is(sumDecimals(group))) return true;
    for (const r of results) {
      const own = r.field && r.rows?.length === 1 ? decimal(r.rows[0].fields[r.field]) : null;
      if (own === null) continue;
      for (const t of r.tables ?? []) {
        if (t.rows.length > 200) continue;
        if (t.rows.some((row) => { const cell = row === r.rows[0] ? null : decimal(row.fields[r.field]); return cell !== null && is(sumDecimals([own, cell])); })) return true;
      }
    }
    return false;
  };
  // Beside a count, how many of the counted rows a name stands for (`11건(소라Y 4건, 등잔P 3건)`),
  // or the figure in that name's row (`5명(1위는 모빌W 1,624건)`).
  const parted = new Set();
  const partOfCount = (n) => {
    const last = numbers.filter((other) => other.index < n.index).at(-1);
    const span = shown.slice(last ? last.index + last.text.length : 0, n.index);
    for (const rows of counted) {
      const groups = new Map();
      for (const r of rows.slice(0, 5000)) {
        for (const [name, cell] of Object.entries(r.fields)) {
          const v = text(cell);
          if (v.length >= 2 && number(v) === null && span.includes(v)) groups.set(`${name}\u0000${v}`, [...(groups.get(`${name}\u0000${v}`) ?? []), r]);
        }
      }
      for (const [key, group] of groups) {
        // As many rows as the name has; or, where the name is one row, a figure of that row.
        if (group.length !== n.value && !(group.length === 1 && Object.values(group[0].fields).some((cell) => same(cell, n.text)))) continue;
        // The name is spoken of as a part of what was counted, with its own figure.
        parted.add(key.slice(key.indexOf('\u0000') + 1));
        return true;
      }
    }
    return false;
  };
  // How many rows a count's evidence holds under fewer of its conditions (`9건 중 4건`).
  const wider = new Set(results.flatMap((r) => [...(r.wider ?? [])]));
  // A figure of another row in a column whose chosen row's own figure the line does not write
  // stands in that figure's place (`3위 1008번 125,000원` where 1008's amount is 128,000).
  const insteadFigure = (n) => {
    for (const t of results.flatMap((r) => r.tables ?? [])) {
      const chosen = allowedRows.filter((r) => t.rows.includes(r));
      if (!chosen.length || t.rows.length > 4000) continue;
      for (const column of t.header ?? []) {
        if (!chosen.every((r) => number(r.fields[column]) !== null && !written(r.fields[column]))) continue;
        if (t.rows.some((r) => !chosen.includes(r) && isFigure(n, r.fields[column], unitIn(column)))) return true;
      }
    }
    return false;
  };
  // `2번 이체는 120,000원으로 1번(96,000원)보다 24,000원 많다`: beside the chosen row's own figures, another row of
  // the results named by its number (an `id`, `seq`, `번호` cell) is a row the line compares it with. What it gives
  // in brackets for that row is that row's. The chosen row is named by its number too: without it the other row is
  // what the line speaks of (`1번 이체는 120,000원` of row 2), and so where it is named first. Null where no such row is named so.
  const otherRow = (n) => {
    if (n.scaled !== null || !scalar.length || !scalar.every((r) => implicit(r) || written(r.value)) || !known.some(({ n: m, place }) => place && m.index < n.index)) return null;
    // The chosen row's own figure stands before the other row (`2번이 아니라 1번이 120,000원` gives row 1 the figure),
    // and every other figure of the line is one worked out (`… 5번의 4%다` of 40% is not).
    if (!scalar.every((r) => implicit(r) || numbers.some((m) => m.index < n.index && matchesFigure(m, r)))) return null;
    const bracket = /^\s?(?:번째|번|행|줄)?\s?[(（][^()（）]*[)）]/u.exec(shown.slice(n.index + n.text.length))?.[0].length ?? 0;
    const bracketed = (m) => m.index > n.index && m.index < n.index + n.text.length + bracket;
    if (open.some(({ n: m, place }) => m !== n && !place && !bracketed(m) && !derived(m))) return null;
    const rows = results.flatMap((r) => r.tables ?? []).flatMap((t) => t.rows.slice(0, 4000))
      .filter((r) => !allowedRows.includes(r) && Object.entries(r.fields).some(([column, cell]) => ROW_ID.test(column) && same(cell, n.text)));
    if (!rows.length) return null;
    const inside = /^\s?(?:번째|번|행|줄)?\s?[(（]([^()（）]*)[)）]/u.exec(shown.slice(n.index + n.text.length))?.[1];
    if (inside === undefined) return 'row';
    const told = lineValues(inside);
    const holds = (v) => rows.some((r) => Object.values(r.fields).some((cell) => same(cell, v) || canon(cell).includes(canon(v))));
    return told.numbers.every((m) => holds(m.scaled !== null ? String(m.scaled) : m.text)) && told.stamps.every(holds) ? 'row' : 'other';
  };
  let smallMoney = false, notFigure = false, otherName = false, wordedOnly = false;
  // Beside an amount of the marker (`120,000원, 수수료 칠천 원`) an amount in Korean number words
  // is another amount of the line; beside a count or a word it may be anything people say (`구만 원 단위로`).
  const amountLine = scalar.some((r) => numbers.some((m) => MONEY.test(unitKey(m.unit) ?? '') && matchesFigure(m, r)))
    // So it is beside words of the chosen row that tell an amount of their own (`선급금 300만 원은 …`).
    || allowedRows.some((r) => Object.values(r.fields).some((cell) => number(cell) === null && /\d\s?[천만억]?\s?원/u.test(text(cell))));
  for (const { n, after, place, dated } of open) {
    if (inDifferenceContext(n)) continue;
    // What is left is a number the markers did not verify. Written as a row's place it names
    // another row; counted (`4건`) beside a count or a sum it says how many that covers; and
    // where a marker's own figure is missing from the line it stands in that figure's place: the
    // line says something else. Beside the verified figures it is fine where the results the
    // markers stand on, or anything else the conversation was shown, hold it as written, or
    // where it is worked out from them. A number that is none of these was made up.
    const tally = n.counted || /^\s?(?:건|개|명|행|줄|회|곳|종|장|통|가지)|^\s?(?:rows?|items?|records?|files?|lines?|entries|transfers?|messages?)\b/iu.test(shown.slice(n.index + n.text.length, n.index + n.text.length + 12));
    // A different amount elsewhere in the conversation cannot stand in for the
    // amount in the single message this marker quotes.
    if (unitKey(n.unit) === 'krw' && matches.length === 1 && !counted.length) {
      const money = lineValues(matches[0].fields.line).numbers.filter((v) => unitKey(v.unit) === 'krw' || v.scaled !== null);
      if (money.length && !money.some((v) => (v.scaled ?? v.value) === (n.scaled ?? n.value))) return textGap('고른 발화에 적힌 금액 없음');
    }
    if (!place && tally && counted.length && (partOfCount(n) || wider.has(n.value) && figures.every(written) && counted.every((rows) => n.value > rows.length))) continue;
    if (place) {
      const row = otherRow(n);
      if (row === 'other') return textGap('이름과 수가 서로 다른 행의 값임');
      if (row === null) return unexplained('고른 행에 적힌 번호 없음');
      continue;
    }
    if (tally && counted.length) return unexplained('표지가 센 범위에 적힌 개수 없음');
    if (scalar.some((r) => !implicit(r) && !written(r.value))) return unexplained('본문에 표지가 확인한 수가 빠짐');
    if (!dated && insteadFigure(n)) return unexplained('적힌 수가 고른 행이 아닌 다른 행에 있음');
    // Which round it was (`2차 조회`) and how long a text is (`12,400자를 넘는`) stand in no cell.
    if (/^\s?(?:차(?!이|액|례|량|종)|자(?=를|\s|로|가|\s?(?:이상|이하|초과|미만)))/u.test(shown.slice(n.index + n.text.length, n.index + n.text.length + 6)) && !derived(n) && !elsewhere(n) && !seen(n)) { notFigure = true; continue; }
    if (n.worded && !amountLine && !elsewhere(n) && !seen(n) && !derived(n)) { wordedOnly = true; continue; }
    // `1~2만 원 단위`: a step amounts are counted in, not an amount of the line.
    if (n.scaled !== null && /^(?:\s?[~∼–,-]\s?\d+(?:\.\d+)?)?\s?(?:[십백천]?[만억]|천|[kK])?\s?원?\s?단위/u.test(shown.slice(n.index + n.text.length, n.index + n.text.length + 16)) && !elsewhere(n) && !seen(n)) { notFigure = true; continue; }
    if (!elsewhere(n) && !seen(n) && !derived(n)) return unexplained('적힌 수를 확인할 근거 없음');
    // A bare `5` in some output, or in a column that numbers the rows, is no evidence of `5원`.
    if (MONEY.test(unitKey(n.unit) ?? '') && n.scaled === null && Math.abs(n.value) < 1000 && !derived(n)
      && !results.some((r) => (r.tables ?? []).some((t) => t.rows.slice(0, 4000).some((row) => Object.entries(row.fields).some(([column, cell]) => !ROW_NUMBER.test(column) && same(cell, n.text)))))
      && !seenText(new RegExp(`(?<![\\d.,])${n.text.replace(/[.+]/g, '\\$&')}\\s*(?:원|KRW|달러|USD|\\$|엔|JPY|유로|EUR)|(?:₩|\\$|€|¥)\\s*${n.text.replace(/[.+]/g, '\\$&')}(?![\\d.,])`, 'iu'))) smallMoney = true;
  }
  if (!open.length && numbers.length && figures.some((v) => !written(v))) {
    // Allow `op=distinct` that writes the distinct value(s) themselves (e.g. `모두 888 bytes로 같다` for distinct=1),
    // but block when neither the distinct count nor any of its values is written (e.g. `3가지다` for distinct=2).
    if (results.some((r) => r.distinct !== undefined && !written(r.value) && !(r.values ?? []).some((dv) => written(dv)))) return unexplained('표지의 고유값 수가 본문에 없음');
  }
  const listGap = signedListGap(shown, numbers);
  if (listGap) return listGap;
  // Rule G2: `N명(A, B)` / `N명(A·B)` with an exact enumerated list (no `등`/`외`/`...`) must
  // match N when every listed name comes from the counted/distinct rows (`G-DD2`).
  for (const m of shown.matchAll(/(?<![\d.,])(\d+)\s*(?:명|개|건|곳|종|가지)\s*\(([^()\n]+)\)/gu)) {
    const claimedN = Number(m[1]), inside = m[2].trim();
    if (/(?:등|외|포함|중|…|\.\.\.|\betc\b|\d|[:=<>~])/iu.test(inside)) continue;
    const list = inside.split(/[,·]/).map((s) => s.trim()).filter(Boolean);
    if (list.length < 2 || new Set(list).size !== list.length) continue;
    if (!list.every((p) => /^[\p{L} .-]{2,30}$/u.test(p))) continue;
    const matchedMarker = results.some((r, k) => ['count', 'distinct'].includes(one(markers[k], 'op')) && same(r.value, String(claimedN))
      && list.every((p) => r.rows.some((row) => Object.values(row.fields).some((cell) => text(cell) === p))));
    if (matchedMarker && list.length !== claimedN) return textGap('괄호 안 목록 개수와 앞의 수가 다름');
  }
  // Paired `Name(number)` spans on a line citing multiple distinct rows must pair each name with
  // its own row's number, even when all markers sit together at the end of the line.
  const uniqueRows = [...new Set(allowedRows)];
  if (uniqueRows.length >= 2) {
    for (const m of shown.matchAll(/([\p{L}][\p{L}\p{N}_ .-]{1,39}?)\s*\(\s*([-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(원|천원|만원|억원|달러|엔|유로|건|개|명|%|bytes?|[kKmMgGtT]i?[bB]|ms|초|분|시간)?\s*\)/gu)) {
      // `3만원` is held by the cell 30000, or by a 3 of a column in that unit.
      const label = m[1].trim(), forms = [m[2], koNumber(`${m[2]}${m[3] ?? ''}`)].filter((v) => v !== null), holds = (r) => Object.values(r.fields).some((cell) => forms.some((v) => same(cell, String(v))));
      const owner = uniqueRows.filter((r) => Object.values(r.fields).some((cell) => {
        const c = text(cell);
        return c.length >= 2 && number(c) === null && (c === label || label.endsWith(` ${c}`));
      }));
      if (owner.length !== 1) continue;
      const ownRow = owner[0];
      if (!holds(ownRow) && uniqueRows.some((r) => r !== ownRow && holds(r))) return textGap('이름과 수가 서로 다른 행의 값임');
    }
  }
  // For op=group, a clause pairing a group name with one number must agree with that group's value.
  const groupKeyIn = (clause, key) => {
    for (let i = clause.indexOf(key); i !== -1; i = clause.indexOf(key, i + 1)) {
      const before = clause[i - 1] ?? ' ', after = clause[i + key.length] ?? ' ';
      const after2 = clause[i + key.length + 1] ?? ' ';
      const particle = /[은는이가을를의도와과에로만]/u.test(after) && !/[\p{L}\p{N}_-]/u.test(after2);
      if (!/[\p{L}\p{N}_-]/u.test(before) && (!/[\p{L}\p{N}_-]/u.test(after) || particle)) return true;
    }
    return false;
  };
  for (const r of results) {
    if (!r.groupMap?.size) continue;
    for (const clause of visible.split(/(?<!\d),|,(?!\d{3}(?!\d))|[;。\n]/u)) {
      const matchedKeys = [...r.groupMap.keys()].filter((k) => k && groupKeyIn(clause, k));
      if (matchedKeys.length !== 1) continue;
      // `영업팀이 1위` gives its place, not its figure.
      const nums = lineValues(clause).numbers.filter((n) => !/^\s?(?:위(?!\p{L}{2})|번째)/u.test(clause.slice(n.index + n.text.length)));
      if (nums.length !== 1) continue;
      const expected = decimal(r.groupMap.get(matchedKeys[0]));
      const got = decimal(String(nums[0].scaled ?? nums[0].text));
      if (expected && got && !sameDecimal(expected, got)) return textGap('묶음별 값이 표지와 다름');
    }
  }
  // The unit written after a verified figure is the marker's and the evidence's. Where several
  // markers verified that same figure (`크기 25 KB, 지연 25 ms`), one whose unit it is suffices.
  const unitFacts = [...results, ...results.flatMap((r) => [...(r.of ?? []), ...(r.addends ?? [])])];
  // `정산 금액 0천원, 수수료 0원`: the row holds the figure in a second column, headed with this unit.
  const twoColumns = (n, facts) => numbers.some((m) => m !== n && same(m.text, n.text) && facts.some((r) => unitKey(m.unit) === unitKey(r.said ?? r.unit)))
    && allowedRows.some((row) => Object.entries(row.fields).some(([column, cell]) => same(cell, n.text) && unitKey(/[(（[]\s*(?:단위\s*[:：]\s*)?([^()（）[\]]+?)\s*[)）\]]\s*$/u.exec(column)?.[1]) === unitKey(n.unit)));
  // `$120,000`, `¥120,000`: a currency's sign before the figure. `120,000 BTC`, `120,000주`: a word of a unit the
  // first reading has no key for, right after it; where the evidence gives its unit, that is another unit. Other
  // words there (`VAT 별도`, `120,000임`, `OK`) say nothing of the unit.
  const signOf = (n) => /([$₩€£¥])\s?$/u.exec(shown.slice(Math.max(0, n.index - 2), n.index))?.[1] ?? null;
  const strayOf = (n) => {
    const word = /^\s?([A-Za-z]{2,5}|[가-힣]{1,3})(?![A-Za-z가-힣])/u.exec(shown.slice(n.index + n.text.length))?.[1];
    return word && STRAY_UNIT.test(word) ? word : null;
  };
  const evidenced = (r) => [r.said, r.unit].some((unit) => unit && unitKey(unit) !== null);
  for (const n of numbers) {
    const unit = n.unit ?? signOf(n), stray = !unit && !n.counted && n.scaled === null ? strayOf(n) : null;
    if (!stray && (!unit || unitKey(unit) === null)) continue;
    const nd = decimal(n.text);
    const sd = n.scaled !== null ? decimal(String(n.scaled)) : null;
    const mine = unitFacts.filter((r) => {
      if (r.value === undefined) return false;
      const rd = decimal(r.value) ?? (r.unit && number(r.value) === null ? decimal(CELL_WITH_UNIT.exec(text(r.value))?.[1]) : null);
      return rd !== null && nd !== null && sameDecimal(rd, nd);
    });
    if (stray) { if (mine.length && mine.every(evidenced)) return { rule: 'fact-unit' }; continue; }
    // `wc -l FILE` counts lines, whatever size the line makes of it (`cmp -l a b | wc -l` counts bytes).
    const other = (r) => [r.said, r.unit].some((u) => u && unitKey(u) !== null && unitKey(u) !== unitKey(unit))
      || WC_COLUMNS.includes(r.unit) && r.unit !== 'bytes' && r.rows.every((row) => row.fields.file) && /^[kmgt]?i?b$/.test(unitKey(unit));
    if (mine.length && mine.every(other) && !twoColumns(n, mine)) return { rule: 'fact-unit' };
    // Scaled KRW prose (`96만 원`, `96만원`) denotes 960,000 KRW; it cannot stand for `amount(만원)=960000`.
    if (sd !== null && (!nd || !sameDecimal(sd, nd)) && /^krw-/.test(unitKey(unit) ?? '')) {
      const scaledMine = unitFacts.filter((r) => {
        if (r.value === undefined) return false;
        const rd = decimal(r.value);
        return rd !== null && sameDecimal(rd, sd);
      });
      const wrongBase = (r) => [r.said, r.unit].some((unit) => unit && unitKey(unit) !== null && unitKey(unit) !== 'krw');
      if (scaledMine.length && scaledMine.every(wrongBase)) return { rule: 'fact-unit' };
    }
  }
  // `120,000만 원` beside a verified 120000 says ten thousand times as much. A count has no unit that
  // could account for it; an amount may be kept in 만원 by a column that does not say so.
  for (const n of numbers) {
    if (n.scaled === null) continue;
    const face = scalar.filter((r) => same(r.value, n.text) && !same(r.value, String(n.scaled)) && ![r.said, r.unit].some((unit) => /^[십백천만억]/u.test(unit ?? '')));
    if (!face.length && unbound.has(n)) return textNote('fact-unit-unbound', '수에 붙은 천·만·억의 근거가 없음');
    if (!face.length || values.some((v) => same(v, String(n.scaled)))) continue;
    // The figure itself stands elsewhere on the line: this is another number, sourced or not.
    const beside = face.every((r) => numbers.some((o) => o !== n && o.scaled === null && same(r.value, o.text)));
    if (beside && seen({ ...n, text: String(n.scaled) })) continue;
    const tally = COUNT_SLOT.test(shown.slice(n.index + n.text.length).replace(/^\s?[십백]?[천만억]\s?/u, ''));
    if (!beside && tally && face.every((r) => tallyMarker(r, markers[results.indexOf(r)]))) return textGap('천·만·억을 곱한 수가 표지의 개수와 다름');
    return textNote('fact-unit-unbound', '수에 붙은 천·만·억의 근거가 없음');
  }
  // A name that the evidence holds only on other rows is another value for the chosen row where
  // it stands in place of that row's own: `instead`. Beside the row's own value of that column
  // (`paper.jpg … register.txt 기재값과 일치`) it is something else the line mentions.
  const tables = results.flatMap((r) => r.tables ?? []);
  const mine = new Set([...values.map((v) => text(v)), ...allowedRows.flatMap((r) => Object.values(r.fields).map((v) => text(v))), ...parted]);
  if (metadataTag) mine.add(text(metadataTag));
  const instead = (name) => {
    for (const t of tables) {
      const chosen = allowedRows.filter((r) => t.rows.includes(r));
      for (const column of t.header ?? []) {
        if (!t.rows.some((r) => text(r.fields[column]) === name)) continue;
        if (!chosen.length || !chosen.every((r) => { const own = text(r.fields[column]); return own && visible.replaceAll(name, name.includes(own) ? ' ' : name).includes(own); })) return true;
      }
    }
    return false;
  };
  // A line that names every value a column takes over the rows it counts speaks of all of them
  // (`네 파일(a.pdf, b.pdf, c.pdf, d.pdf)의 크기는 같다`); one that names some speaks of a part.
  for (const rows of counted) {
    if (!rows.length || rows.length > 200) continue;
    const columns = new Map();
    for (const r of rows) for (const [k, v] of Object.entries(r.fields)) columns.set(k, (columns.get(k) ?? new Set()).add(text(v)));
    for (const set of columns.values()) if ([...set].every((v) => v && visible.includes(v))) for (const v of set) mine.add(v);
  }
  for (const name of categorical(tables)) {
    if (mine.has(name) || [...mine].some((v) => v.includes(name))) continue;
    if (wordIn(visible, name) && instead(name)) return unexplained('적힌 이름이 고른 행이 아닌 다른 행에 있음');
    if (/[A-Za-z0-9]$/.test(name) && comparedWith(visible, name) && instead(name)) otherName = true;
  }
  const countGap = countSlotGap(shown, numbers, counts, distinct, prefix, matchesFigure);
  if (countGap && countGap.block !== false) return countGap;
  const arithmetic = countSubtotal(shown, numbers, results);
  if (arithmetic) return arithmetic;
  if (scalar.some((r) => !implicit(r) && !written(r.value))) {
    return { rule: 'fact-value-not-written', gap: '표지가 확인한 수가 본문에 적혀 있지 않음', block: false };
  }
  if (unboundAssignment) return textNote('fact-assignment-unbound', '이름=값 가운데 대응하는 열을 확정하지 못함');
  if (visible.includes('=')) {
    for (const [, field, , value] of visible.matchAll(FIELD_TEXT)) {
      const bound = results.filter((r) => fieldOf(r) === field);
      if (bound.length && !bound.some((r) => same(r.value, value))) {
        return textNote('fact-assignment-unbound', '이름=값에 적힌 값이 해당 열의 표지에 없음');
      }
    }
  }
  if (otherName) return textNote('fact-text-differs', '적힌 이름이 고른 행이 아닌 다른 행에 있음');
  if (notFigure) return textNote('fact-claim-unbound', '차수·글자 수·금액 단위는 표지로 확인하지 못함');
  if (wordedOnly) return textNote('fact-claim-unbound', '한글 수사로 쓴 금액은 표지로 확인하지 못함');
  if (smallMoney) return textNote('fact-claim-unbound', '적은 금액의 근거가 번호나 다른 수뿐임');
  return countGap ?? enumeratedCodes(shown, numbers) ?? cutoffGap(visible, results)
    ?? (rowCheck?.context && numbers.some(inDifferenceContext) ? textNote('fact-difference-context', '차이만 확인됨; 괄호 안 원래 값은 표지가 확인하지 않음') : null)
    ?? unsupportedCode(visible, [values, rowCells, countedCells], seenText);
}


const EXIF_OFFSETS = new Map([['date/time original', 'offset time original'], ['create date', 'offset time digitized'], ['modify date', 'offset time']]);
const exifWall = (value) => /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)(?:\s*(?:Z|[+-]\d\d:?\d\d))?$/i.exec(canon(value))?.[1];

// A line naming one EXIF timestamp tag is not proved by a different tag with the same value.
// Where the named tag agrees too, this is a citation choice, not a reason to rewrite the report.
function metadataTime(visible, results) {
  if (!/`(?:Date\/Time Original|Create Date|Modify Date)`/i.test(visible)) return null;
  const named = new Set([...visible.matchAll(/`([^`\n]+)`/g)].map((m) => m[1].toLowerCase()).filter((name) => EXIF_OFFSETS.has(name)));
  if (named.size !== 1) return null;
  const [tag] = named;
  const dates = results.filter((r) => r.field === 'value' && r.rows.length === 1 && r.tables?.length === 1 && r.tables[0].kind === 'keyed' && r.tables[0].inspected
    && EXIF_OFFSETS.has(r.rows[0].fields.name?.toLowerCase()) && exifWall(r.value));
  if (dates.length !== 1) return null;
  const [date] = dates, table = date.tables[0], wall = exifWall(date.value);
  const rows = table.rows.filter((r) => r.fields.name?.toLowerCase() === tag);
  const aligned = rows.filter((r) => exifWall(r.fields.value) === wall);
  if (rows.length && !aligned.length) return { finding: { ...textGap('본문 태그의 날짜·시각이 고른 태그와 다름'), block: true } };
  if (aligned.length) {
    const offsets = table.rows.filter((r) => r.fields.name?.toLowerCase() === EXIF_OFFSETS.get(tag));
    const instants = aligned.map((r) => zonedInstant(r.fields.value)).filter((ms) => ms !== null);
    if (!instants.length && offsets.length === 1) {
      const ms = zonedInstant(`${wall}${offsets[0].fields.value}`);
      if (ms !== null) instants.push(ms);
    }
    if (instants.length) {
      const shown = exifClock(visible);
      for (const m of shown.matchAll(STAMP)) {
        const zone = zoneNear(shown, m.index, m[0].length);
        if (!zone) continue;
        const explicit = /^[+-]/.test(zone) ? zonedInstant(`${canon(m[0])}${zone}`) : null;
        if (!instants.some((ms) => explicit !== null ? ms === explicit : stampFits(wallClock(ms, zone), m[0]))) {
          return { finding: { ...textGap('본문 태그의 시간대와 다름'), block: true } };
        }
      }
    }
  }
  if (date.rows[0].fields.name.toLowerCase() === tag && aligned.length === rows.length) return null;
  return { name: aligned[0]?.fields.name, finding: { rule: 'fact-timestamp-tag', gap: '표지가 본문과 다른 메타데이터 태그를 가리킴', block: false } };
}

// --- weaker citation forms (§6) --------------------------------------------------------------

const SOURCE_CITE = /\[source:((?:[A-Za-z]:[\\/])?(?:[^\][:\n]|\[[^\][:\n]*\])+):(\d+)(?:-(\d+))?\]/g;

// The latest read of the cited file, preferring one that holds the cited lines (a large file is
// read in parts).
function latestRead(store, cite, before) {
  let hit = null, holding = null;
  for (const entry of store.readsOf(cite.file.trim(), before)) {
    const { item } = entry;
    hit = entry;
    const first = item.first ?? 1;
    if (cite.start >= first && cite.end <= first + item.text.split('\n').length - 1) holding = entry;
  }
  return holding ?? hit;
}

// A tally: a list line that ends in its count (`- 자재팀: 3건`), followed by nothing but the lines
// it counted.
const TALLY = /[:：]\s*\**\s*(\d+)\s?(?:건|개|회|통|messages?|items?|hits?|matches|rows?|lines?)\s*\**\s*[.。]?\s*$/iu;

// A line that points at file lines. Only one disagreement is certain enough to send back: a
// tally whose count is not the number of lines it cites. Everything else a citation cannot carry
// (a word that is not in the cited lines, a file that was not read whole) is a note.
function citedLine(lineNo, visible, cites, store, before) {
  const note = (rule) => [finding(lineNo, 'cited', rule, false)];
  const texts = [], rows = [], tables = [], coordinates = new Set();
  const citedPaths = [];
  let single = true, whole = true;
  for (const cite of cites) {
    const hit = latestRead(store, cite, before);
    if (!hit) return note('citation-unread');
    const { item, path } = hit;
    citedPaths.push({ path, start: cite.start, end: cite.end });
    coordinates.add(`${WINDOWS_PATH.test(path) ? pathSpelling(path) : path}:${cite.start}`);
    if (item.grade !== 'primary' || store.standing(item, before) !== 'current') return note('citation-evidence');
    const all = item.text.split('\n');
    if (all.at(-1) === '') all.pop();
    const first = item.first ?? 1;
    if (cite.start < first || cite.end < cite.start || cite.end > first + all.length - 1) return note('citation-range');
    const [table] = store.tablesOf(item);
    tables.push(table);
    for (let n = cite.start; n <= cite.end; n += 1) {
      texts.push(all[n - first] ?? '');
      const row = table?.rows.find((r) => r.n === n);
      if (row) rows.push(row);
    }
    if (cite.end !== cite.start) single = false;
    if (cite.start > 1 || first !== 1 || cite.end < all.length || item.partial || item.truncated || item.info?.narrow.length) whole = false;
  }
  for (const [, name, line] of visible.matchAll(/`((?:[A-Za-z]:)?[^`:\n]+\.[A-Za-z0-9]{1,8}):(\d+)`/g)) {
    const span = citedPaths.filter(({ path }) => sameCell('file', path, name) || path === name || path.endsWith(`/${name}`));
    if (span.length && !span.some(({ start, end }) => Number(line) >= start && Number(line) <= end)) return note('citation-mismatch');
  }
  const { quotes, stamps, numbers } = lineValues(visible);
  const tally = TALLY.exec(visible.trimEnd());
  // `수량: 12개` of a line that says `12개` is not how many lines were cited.
  const unit = tally && numbers.length === 1 ? /^\s?([가-힣]+|[A-Za-z]+)/.exec(visible.slice(numbers[0].index + numbers[0].text.length))?.[1] : undefined;
  const quoted = unit && new RegExp(`(?<![\\d,.])${numbers[0].text}\\s?${unit}`).test(texts.join('\n'));
  if (tally && single && !quoted && numbers.length === 1 && Number(tally[1]) > 0) {
    return Number(tally[1]) === coordinates.size ? [] : [finding(lineNo, 'cited', 'citation-count')];
  }
  const body = texts.join('\n');
  const stems = new Set(cites.map((c) => c.file.split(/[\\/]/).pop().replace(/\.[^.]+$/, '')));
  if (ABSENCE.test(visible) && !numbers.some((n) => n.counted && n.value > 0)) {
    // What is said to be missing is the quoted text that is not the file's own name.
    const sought = quotes.filter((q) => !stems.has(text(q)));
    if (sought.some((q) => includes(body, q))) return note('citation-present');
    return sought.length && whole ? [] : note('citation-undecidable');
  }
  const inRows = (token) => rows.some((r) => Object.values(r.fields).some((cell) => same(cell, token) || canon(cell).startsWith(`${canon(token)} `)));
  for (const q of quotes) if (!includes(body, q) && !stems.has(text(q)) && !inRows(q)) return note('citation-mismatch');
  for (const s of stamps) if (!inRows(s) && !canon(body).includes(canon(s)) && !body.includes(s)) return note('citation-mismatch');
  const unquoted = body.replace(/["'“”‘’「」『』`]/g, ' ');
  const bodyNumbers = lineValues(unquoted).numbers;
  for (const n of numbers) {
    if (n.counted) return note('citation-undecidable');
    if (!bodyNumbers.some((b) => (b.value === n.value && (b.scaled ?? null) === (n.scaled ?? null) || b.scaled !== null && b.scaled === (n.scaled ?? n.value))
      && deniesFigure(visible, n) === deniesFigure(unquoted, b))) return note('citation-mismatch');
  }
  const mine = new Set(rows.flatMap((r) => Object.values(r.fields).map((v) => text(v))));
  for (const name of categorical(tables.filter(Boolean))) {
    if (mine.has(name) || stems.has(name)) continue;
    if (wordIn(visible, name)) return note('citation-mismatch');
  }
  return [];
}

// Queries of the conversation by their normalised text: the latest usable run of each, with the
// other results of the command that ran it. Only SQL binds a section: an ordinary command quoted
// in a report says nothing about the lines near it.
function queryIndex(store, before) {
  const index = new Map();
  for (const item of store.items) {
    if (!item.info?.queries.length || !(item.at < before) || item.grade !== 'primary' || store.standing(item, before) !== 'current') continue;
    const tables = store.tablesOf(item);
    for (const table of tables) if (table.query?.sql) index.set(sqlKey(table.query.sql), [table, ...tables.filter((t) => t !== table)]);
    // A statement that printed nothing is still a statement that ran.
    for (const q of item.info.queries) if (q.kind === 'query' && !index.has(sqlKey(q.sql))) index.set(sqlKey(q.sql), [{ header: [], rows: [], narrow: q.narrow ?? [], typed: q.typed ?? [], query: q }, ...tables]);
  }
  return index;
}

// A mark before a cell's word (a tick, a warning sign) is no part of it, nor are the quotes around it.
const cellText = (cell) => cell.replace(/\*\*|__|`/g, '').replace(/^[\p{Extended_Pictographic}\ufe0f\s]+/u, '').trim().replace(/^(["“])(.*)(["”])$/u, '$2');

// The lines of a section held against the results of the queries it quotes: those with a value that is
// not there (`found`), those whose values stand in one row with the name the line gives them (`sure`),
// and those whose name has other values there (`other`).
function boundSection(lines, tables, request) {
  if (tables[0]?.kind === 'unreadable-columns') return { sure: [], other: [], found: lines.filter(({ kind, raw }) => kind === 'text' && !UNKNOWN.test(raw))
    .map(({ i }) => finding(i + 1, 'cited', 'evidence-table-unreadable', false)) };
  const out = [], sure = [], other = [];
  const results = tables.flatMap((t) => t.rows.map((r) => Object.values(r.fields)));
  const counts = new Set(tables.map((t) => t.rows.length));
  // The rows a name on the line belongs to; a name every row has tells none of them apart.
  const labels = [...new Set(results.flat().map(text).filter((v) => v.length > 1 && number(v) === null && /\p{L}/u.test(v)))]
    .map((label) => ({ label, rows: results.filter((row) => row.some((cell) => text(cell) === label)) })).filter(({ rows }) => rows.length < results.length || results.length === 1);
  const told = (words) => {
    const named = labels.filter(({ label }) => words.includes(label));
    const spots = named.flatMap(({ label, rows }) => [...words.matchAll(new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))].map((m) => ({ at: m.index, end: m.index + label.length, rows })))
      .sort((a, b) => a.at - b.at || b.end - a.end).filter((spot, k, all) => !all.slice(0, k).some((o) => o.end > spot.at));
    const parts = spots.length ? spots.map((spot, k) => ({ rows: spot.rows, words: (k ? '' : words.slice(0, spot.at)) + words.slice(spot.end, spots[k + 1]?.at) })) : [{ rows: results, words }];
    let any = false;
    const fits = parts.every((part) => {
      // How many rows there are, and what the query was asked with, are no row's.
      const read = lineValues(part.words.replaceAll('`', ' '));
      const numbers = read.numbers.filter((n) => !counts.has(n.value) && !asked.numbers.some((a) => a.value === n.value));
      const stamps = read.stamps.filter((s) => !asked.stamps.some((a) => canon(a) === canon(s)));
      if (!stamps.length && !numbers.length) return true;
      any = true;
      return part.rows.some((row) => stamps.every((s) => row.some((cell) => same(cell, s) || canon(cell).includes(canon(s))))
        && numbers.every((n) => row.some((cell) => isFigure(n, cell))));
    });
    return any ? fits ? sure : spots.length ? other : null : null;
  };
  // Besides the result's cells: what the query itself was asked with, and what the user asked.
  const asked = lineValues(`${tables.map((t) => t.query?.sql ?? '').join(' ')} ${request}`.replace(/['"`]/g, ' '));
  const everything = [...tables.flatMap((t) => t.rows.flatMap((r) => Object.values(r.fields))), ...asked.numbers.map((n) => n.text), ...asked.stamps];
  const known = (token) => everything.some((cell) => same(cell, token));
  for (const { i, raw, kind } of lines) {
    if (kind !== 'text' || UNKNOWN.test(raw)) continue;
    if (/^\s*\|/.test(raw)) {
      if (/^\s*\|[\s:|-]+\|\s*$/.test(raw)) continue;
      const cellsOf = raw.trim().replace(/^\||\|$/g, '').split('|').map(cellText);
      const checkable = cellsOf.filter((c) => c && (number(c) !== null || known(c)));
      if (!checkable.length || !cellsOf.some((c) => number(c) !== null || /\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}/.test(c))) {
        // `| 최근 7일 | 기록Q (153) | 밸브J (139) |`: a name and its figure in each cell.
        if (told(raw) === sure) sure.push(i + 1);
        continue;
      }
      const row = tables.some((t) => t.rows.some((r) => checkable.every((c) => Object.values(r.fields).some((cell) => same(cell, c)))));
      if (row) sure.push(i + 1); else out.push(finding(i + 1, 'cited', 'result-mismatch', false));
      continue;
    }
    const words = raw.replace(/\*\*|__/g, '');
    const { stamps, numbers } = lineValues(words);
    const bad = stamps.some((s) => !known(s) && !everything.some((cell) => canon(cell).includes(canon(s))))
      || numbers.some((n) => !known(n.scaled !== null ? String(n.scaled) : n.text) && !(n.scaled === null && counts.has(n.value)));
    if (bad) out.push(finding(i + 1, 'cited', 'result-mismatch', false));
    else told(words)?.push(i + 1);
  }
  return { found: out, sure, other };
}

// --- verdict lines (§5) ----------------------------------------------------------------------

// Only a flat assertion is read as one: `원본이다`, `조작되었다`, `the file was edited`. A sentence
// that weighs, doubts, asks or reports what was not found is not a verdict.
const ARTIFACT = '(?:파일|사본|문서|이미지|사진|바이트|내용|해시|files?|cop(?:y|ies)|documents?|images?|photos?|pictures?|bytes|contents?|hash(?:es)?|digests?)';
const IS = '(?:이다|입니다|다(?=[\\s.。,)]|$)|임(?=[\\s.,)]|$)|이\\s*맞(?:다|습니다))';
const DONE = '(?:됐|되었|됨)(?:다(?!면|는\\s*(?:문구|말|기록|표현|흔적|증거|정보)[^.]{0,30}?(?:없|않|못))|습니다|음|[.。]|$)';
// Someone else's words, or a case only supposed. `원본이라고 판단했다` is still the report's own.
const REPORTED = /(?:라고|다고|다는|라는|다"고?)[”"']?고?\s*(?:는\s*)?(?:주장|의혹|진술|제보|소문|신고|(?:말|답)(?!할))|주장\s*[:：]|(?:의뢰인|상대방|신고자|제보자|피해자|당사자)\S{0,4}\s*(?:설명|주장|진술)?\S{0,2}\s*(?:에\s*)?따르면|만약|만일|설령|가령|\b(?:claims?|claimed|alleges?d?|insists?)\b|\bif\s|\bno\s+(?:record|evidence|sign|trace|indication)s?\b/iu;
const VERDICTS = [
  ['untampered', /(?:조작|변조|위조|편집)되지\s*않았(?:다|습니다|음)(?!고|는)|(?:조작|변조|위조)(?:은|는|이)?\s*없(?:다|습니다)(?!고|는)|\buntampered\b|\b(?:was|is|has)\s+not\s+(?:been\s+)?(?:tampered(?:\s+with)?|altered|forged|doctored)\b/iu],
  ['original', new RegExp(`원본${IS}|진본${IS}|원본으로\\s*(?:확인|판단)(?:된다|됐다|되었다|됩니다|했다|한다|됨|함)|원본임이\\s*(?:확인|입증)|\\b(?:is|are)\\s+(?:the\\s+|an?\\s+)?(?:authentic|genuine)\\b|\\bis\\s+(?:the|an)\\s+(?:untampered\\s+)?original\\b`, 'iu')],
  ['tampered', new RegExp(`(?:조작|위조|변조)${DONE}|(?:조작|위조|변조)된\\s*(?:것|파일|문서|사진|이미지|자료|영상|녹음|녹취|음성)${IS}|(?:조작|위조|변조)${IS}|\\b(?:was|were|has\\s+been|is)\\s+(?:tampered(?:\\s+with)?|forged|falsified|doctored)\\b`, 'iu')],
  ['edited', new RegExp(`(?:사진|이미지|PDF)(?:은|는|이|가)?\\s*(?:편집|수정)(?:${DONE}|된\\s*(?:것|사진|이미지)${IS})|(?:편집|수정)된\\s*(?:사진|이미지)${IS}|\\b(?:photo|image|picture|pdf)\\s+(?:was|has\\s+been)\\s+(?:edited|modified|altered|photoshopped)\\b`, 'iu')],
  ['synthetic', new RegExp(`합성${DONE}|합성\\s*(?:된\\s*)?(?:이미지|사진|것)${IS}|AI\\s*(?:가\\s*)?(?:생성|만든)\\s*(?:한\\s*)?(?:이미지|사진|것)${IS}|\\bis\\s+(?:synthetic|AI[- ]generated|a\\s+deepfake)\\b`, 'iu')],
  ['identical', new RegExp(`${ARTIFACT}[^.。\\n]{0,24}?(?:동일${IS}|동일하(?:다|며|고|습니다)|같(?:다|습니다))|\\b(?:are|is)\\s+(?:byte[- ]for[- ]byte\\s+)?identical\\b`, 'iu')],
  ['different', new RegExp(`${ARTIFACT}[^.。\\n]{0,24}?(?:다르(?:다|며|고)|다릅니다|상이하(?:다|며|고))|${ARTIFACT}[^.\\n]{0,24}?\\b(?:differ|differs|are\\s+different|is\\s+different)\\b`, 'iu')],
];
// The same said in passing (`조작되지 않은 원본 영상이다`), or `원본 파일이다` where the file is being examined;
// elsewhere that may only be the file others were made from. For a person.
const NOUN = '(?:파일|영상|사진|문서|이미지|녹음|녹취|자료|사본)';
const PASSING = new RegExp(`(?:조작|변조|위조|편집)되지\\s*않은\\s[^.。\\n]{0,12}${NOUN}${IS}|편집된\\s*(?:영상|녹음|녹취|음성)${IS}`, 'u');
const ORIGINAL_NOUN = new RegExp(`원본\\s+${NOUN}${IS}`, 'u'), EXAMINED = /해시|SHA-?\d|\bMD5\b|조작|변조|위조/iu;
const EXAMINATION = /위조|변조|진본|진위|원본\s*(?:여부|인지|인가|이\s*맞|확인)|조작\s*(?:여부|흔적|됐|되었|된|인지|이\s*있)|편집\s*(?:여부|흔적)|합성\s*(?:여부|인지|사진|이미지)|포렌식|\b(?:forensic|tamper|authentic|forg(?:ed|ery)|genuine|doctored|deepfake|photoshop)\w*/iu;
// Tools a conversation runs to examine a file rather than to work on it.
const EXAMINERS = new Set(['exiftool', 'pdfinfo', 'mdls', 'shasum', 'sha1sum', 'sha256sum', 'sha512sum', 'md5', 'md5sum', 'cmp', 'diff', 'get-filehash', 'certutil']);
// Words that take the assertion out of a sentence: it says what is not known, not shown, not
// found, only possible, still to be checked, or asked.
const HEDGED = /알\s*수\s*없|모른다|모릅니다|불명|미확인|여부|인지(?:는|를|도)?\s|판단|단정|결론\s*(?:내릴|짓기)|확인하지\s*못|확인되지\s*않|확인\s*(?:불가|필요|이\s*필요)|판정\s*불가|증거(?:가|는|로)?\s*(?:되지|아니|부족|불충분)|입증|증명|보장|의미하지|뜻하지|뜻은\s*아니|것은\s*아니|보여\s*주지|말해\s*주지|볼\s*수\s*없|할\s*수\s*없|배제|찾지\s*못|발견(?:하지|되지)\s*(?:못|않)|보이지\s*않|추가\s*(?:확인|검증|분석|조사)|한계|범위\s*(?:안|내)에서|가능성|일\s*수\s*(?:도\s*)?있|의심|추정|시사|정황|단서|만으로|이라면|라면|\?\s*$|\b(?:cannot|can't|could\s+not|couldn't|unable|unknown|unclear|unverified|inconclusive|insufficient|not\s+(?:necessarily|proof|proven|enough|sufficient|by\s+itself|known|confirmed|verified|determined|established)|does\s+not\s+(?:\w+\s+){0,2}(?:show|prove|establish|mean|guarantee|imply|confirm)|doesn't\s+(?:show|prove|establish|mean|guarantee|imply|confirm)|no\s+(?:proof|guarantee|way\s+to)|says\s+nothing|may|might|could|possibl[ey]|suggests?|consistent\s+with|likely|whether|if|would\s+need|further\s+(?:analysis|verification|checks?)|limit(?:s|ed|ation)?|alone)\b/iu;
const HEX_DIGEST = /(?<![a-f0-9])(?:[a-f0-9]{32}|[a-f0-9]{40}|[a-f0-9]{56}|[a-f0-9]{64}|[a-f0-9]{96}|[a-f0-9]{128})(?![a-f0-9])/gi;
const METADATA = /\b(?:Create\s?Date|Creation\s?Date|Modify\s?Date|ModDate|Date\s?Time\s?Original|File\s?Modification|Software|Producer|Creator\s?Tool|EXIF|created(?:_at)?|modified(?:_at)?|mtime|ctime|birthtime)\b|생성\s*(?:일|시각|일시)|수정\s*(?:일|시각|일시)|촬영\s*(?:일|시각|일시|정보)|메타데이터/iu;

// What the conversation's own evidence shows, by kind: digests that agree or differ, a
// comparison that found a difference or none, and a file's recorded properties. Read from the
// text of every usable result, whatever tool printed it.
function proofKinds(store, before, results, deadline = Infinity) {
  const kinds = new Set();
  const digests = new Map();
  const note = (body, item) => {
    const textBody = String(body).slice(0, 262144);
    for (const line of textBody.split('\n')) {
      for (const m of line.matchAll(HEX_DIGEST)) {
        const digest = m[0].toLowerCase();
        const name = line.replace(m[0], '').replace(/\s*\|\s*/g, ' ').replace(/^[A-Za-z0-9-]+\s*\(|\)\s*=\s*$/g, '').trim();
        const file = process.platform === 'win32' || /^[a-z]:[\\/]/i.test(name) ? name.replaceAll('\\', '/').toLowerCase() : name;
        const list = digests.get(digest.length) ?? [];
        list.push({ digest, file });
        digests.set(digest.length, list);
      }
    }
    if (METADATA.test(textBody)) kinds.add('metadata');
    if (item?.tool === 'command' && item.info.programs.some((p) => p === 'cmp' || p === 'diff')) {
      const complete = item.info.programs.length === 1 && !item.truncated && !item.partial && !item.info.narrow.length;
      const diffThroughCat = item.info.programs.length === 2 && item.info.programs[0] === 'diff' && item.info.programs[1] === 'cat'
        && /\|\s*cat\s*$/.test(item.command) && /^(?:Binary files|Files) .+ and .+ differ\s*$/m.test(item.text);
      if (item.text.trim() && (item.exit === 1 || diffThroughCat)) kinds.add('different');
      else if (complete && item.exit === 0 && !item.text.trim()) kinds.add('equal');
      else if (complete && item.text.trim()) kinds.add('different');
      else if (!complete) kinds.add('inconclusive-diff');
    }
  };
  if (results) {
    for (const r of results) {
      if (r.rows?.length) note(r.rows.map((row) => Object.values(row.fields).join(' ')).join('\n'), null);
      else if (r.tables?.length) for (const t of r.tables) note(t.rows.map((row) => Object.values(row.fields).join(' ')).join('\n'), null);
      if (r.relation) kinds.add(r.relation);
    }
  } else {
    for (const item of store.items) {
      if (Date.now() > deadline) break; // the caller drops what a late pass found
      if (!(item.at < before) || store.standing(item, before) !== 'current') continue;
      // cmp and diff end 1 when the files differ: that is their answer, not a failure.
      const compared = item.tool === 'command' && item.status === 'DONE' && item.exit === 1 && item.info.grade === 'primary' && item.info.programs.some((p) => p === 'cmp' || p === 'diff');
      if (item.grade !== 'primary' && !compared) continue;
      if (item.info?.hint.digest || item.info?.hint.certutilFiles) {
        if (item.truncated || item.cut !== undefined) continue;
        for (const table of store.tablesOf(item)) for (const { fields } of table.rows) {
          if (!fields.file || !fields.digest || !HEX_DIGEST_CELL.test(fields.digest.toLowerCase()) || table.cutColumns?.has('Path')) continue;
          const list = digests.get(fields.digest.length) ?? [];
          list.push({ digest: fields.digest.toLowerCase(), file: pathSpelling(fields.file) });
          digests.set(fields.digest.length, list);
        }
      } else note(item.text, item);
    }
  }
  for (const list of digests.values()) {
    // Deduplicate identical (file, digest) sightings so hashing one file twice never proves equality.
    const unique = [];
    const seen = new Set();
    for (const entry of list) {
      const k = entry.file ? `${entry.file}\u0000${entry.digest}` : null;
      if (k && seen.has(k)) continue;
      if (k) seen.add(k);
      unique.push(entry.digest);
    }
    if (unique.length === 1 && results && !kinds.has('equal') && !kinds.has('different')) kinds.add('single-file');
    if (list.length >= 2 && unique.length === 1 && !kinds.has('equal') && !kinds.has('different')) kinds.add('single-file');
    if (unique.length < 2) continue;
    const distinct = new Set(unique).size;
    if (distinct < unique.length) kinds.add('equal');
    if (distinct > 1) kinds.add('different');
  }
  return kinds;
}

// A suspicion (`편집됐을 가능성`) is less than an assertion and still needs something to rest on.
const POSSIBLE = /가능성|일\s*수\s*(?:도\s*)?있|의심|추정|시사|정황|\b(?:may|might|could|possibl[ey]|suggests?|consistent\s+with|likely)\b/giu;
const SUSPECTED = /합성|편집|조작|위조|변조|\b(?:synthetic|AI[- ]generated|deepfake|tamper\w*|forg\w+|falsif\w+|doctored|edited|photoshopped)\b/iu;

// What a line says of a name, a size, a length, a count or a time is not a verdict on the files
// (`크기는 같다`, `파일당 642바이트로 길이가 같다`): only that their content is the same is.
// What several documents say of a thing of their own, and things that are operated or synthesised: named one
// by one, as any other word may be of the files themselves (`체크섬은 같다`) or of a record (`장부는 변조되었다`).
const OF_FILES = /(?:파일|문서|사본|사진|이미지)(?:들)?의\s+(?:[가-힣]+\s+){0,2}?[가-힣]*(?:금액|가격|단가|대금|합계|총액|잔액|날짜|일자|기간|기한|위치|장소|경로|주소|번호|담당자|작성자|계약자|당사자|발신인|수신인|거래처|부서|소속|제목|품목|수량|조건|이율|이자율|통화|언어|용도|버전)(?:은|는|이|가)\s/u;
const OPERATED = /밸브|스위치|레버|버튼|기계|장비|설비|기기|핸들|크레인|펌프|차단기|모터|시료|화합물|물질|단백질|고분자|촉매|펩타이드/u;
const RECORDED = /기록|로그|장부|원장|데이터|자료|증거|영수증|계약|서류|내역|명세|목록|영상|녹음|녹취|음성|메일|대화|캡처|서명|도장|수치|값|결과|\bDB\b/iu;
const ATTRIBUTE = /크기|용량|길이|개수|건수|줄\s*수|행\s*수|쪽수|이름|파일명|시각|시간|날짜|형식|확장자|메타|\d\s*바이트|\d\s*(?:bytes?|[kmg]i?b)\b|\b(?:sizes?|lengths?|counts?|number\s+of|names?|times?|dates?|formats?|extensions?|metadata|pages?|long)\b/iu;
// The conversation speaking of what it did while it worked (it edited nothing: a word for what
// someone else may have done to a file, `조작`·`위조`, is not about its own work), and of the
// copy the request named as the one to compare against.
const OWN_WORK = /(?:조회|분석|검토|작업|조사)\s*(?:과정|중|하는\s*동안)|이\s*과정에서|읽기\s*전용\s*(?:명령|으로\s*(?:조회|열람|실행|읽))|\bread-?only\s+(?:mode|commands?|access)\b|\b(?:during|while|throughout)\s+(?:the|this|my|our)\s+(?:analysis|review|investigation|inspection|work)\b/iu;
const FOUL_PLAY = /조작|변조|위조|\b(?:tamper|forg|doctor|falsif)\w*/iu;
const BASELINE = /기준\s*원본|지정(?:한|된)\s*(?:기준|원본)|의뢰(?:서|인|자)?(?:가|에서|의)?\s*지정|\b(?:baseline|reference\s+(?:copy|file|original)|designated\s+(?:as\s+)?(?:the\s+)?original|named\s+(?:in|by)\s+the\s+request)\b/iu;

// A flat assertion the evidence cannot carry (docs/evidence-markers.md §5): no kind of evidence
// shows an original, an untouched file, tampering or synthesis for certain; an edit needs a
// recorded change or a difference; and equal digests do not show a difference nor differing
// ones an identity.
// `a.pdf와 c.pdf는 동일하다` where the digests the conversation has of the two are not the same. A name
// that two folders hold with different digests says nothing. Any file can be hashed, a video as well.
const HASHED_FILE = /(?<![\p{L}\p{N}_])[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,200}\.(?:csv|tsv|txt|jsonl?|log|db|sqlite3?|xml|ya?ml|html?|pdf|jpe?g|png|gif|heic|tiff?|bmp|mp4|mov|avi|mkv|m4a|mp3|wav|docx?|xlsx?|pptx?|hwpx?|zip)(?![A-Za-z0-9])/giu;
function unlikeFiles(visible, store, before) {
  const named = [...new Set((visible.match(HASHED_FILE) ?? []).map((f) => f.toLowerCase()))];
  if (named.length < 2 || named.length > 8) return false;
  const digests = new Map();
  for (const item of store.items) {
    if (!(item.at < before) || item.grade !== 'primary' || store.standing(item, before) !== 'current') continue;
    for (const t of store.tablesOf(item)) if (t.kind === 'digest') for (const r of t.rows) {
      const key = `${text(r.fields.digest).length}:${String(r.fields.file ?? '').replaceAll('\\', '/').split('/').pop().toLowerCase()}`, digest = text(r.fields.digest).toLowerCase();
      digests.set(key, digests.has(key) && digests.get(key) !== digest ? null : digest);
    }
  }
  return [32, 40, 64, 128].some((length) => { const all = named.map((f) => digests.get(`${length}:${f}`)); return all.every(Boolean) && new Set(all).size === all.length; });
}

function overreach(claim, kinds) {
  if (claim === 'identical') return (kinds.has('different') || kinds.has('single-file') || kinds.has('inconclusive-diff')) && !kinds.has('equal');
  if (claim === 'different') return (kinds.has('equal') || kinds.has('single-file') || kinds.has('inconclusive-diff')) && !kinds.has('different');
  return true;
}


// --- the whole report ------------------------------------------------------------------------

// `grep -v WORD` shows the lines without the word; a line that names the word and does not say so
// speaks of the others.
function otherSide(visible, results) {
  const searched = results.flatMap((r) => r.tables ?? []).flatMap((t) => t.narrow ?? []).filter((n) => n.inverted && n.text.length > 1);
  return searched.some((n) => visible.includes(n.text)) && !/없|않|아닌|제외|빼|뺀|외(?:의|에)|나머지|\b(?:without|no|not|exclud\w*|except|other)\b/iu.test(visible)
    ? textNote('fact-scope-unclear', '검색어가 없는 줄을 찾은 결과임(grep -v)') : null;
}
// `(500)원` is how a ledger writes -500.
const bracketedLoss = (visible, results) => results.some((r) => number(r.value) < 0 && [...visible.matchAll(/\(\s*([\d,]+(?:\.\d+)?)\s*(?:원)?\s*\)/gu)].some((m) => same(m[1], String(-number(r.value)))));
// The calendar says which day of the week a full date is.
const WEEKDAY = /(?<!\d)(\d{4})(?:[-./]|년\s*|\.\s+)(\d{1,2})(?:[-./]|월\s*|\.\s+)(\d{1,2})일?\.?\s*(?:\(\s*([일월화수목금토])(?:요일)?\s*\)|([일월화수목금토])요일)/gu;
function wrongWeekday(visible) {
  for (const [, y, m, d, short, long] of visible.matchAll(WEEKDAY)) {
    const day = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    if (validStamp(day) && '일월화수목금토'[new Date(`${day}T00:00:00Z`).getUTCDay()] !== (short ?? long)) return textNote('fact-weekday', '날짜와 요일이 맞지 않음');
  }
  return null;
}

// Only a command standing where a citation would go: at the end of prose or of a table
// cell. In a table the claim may be in a different cell from the pasted command.
const PLACEHOLDER_TAIL = /(?:^|(?<=[\s|]))(?:\(\s*)?(?:(`+)\/lz-evidence(?:[ \t]+[^`]+)?\1|\/lz-evidence(?:[ \t]+[^()`|]*)?)\s*\)?[.!]?\s*$/u;
const COMMAND_LABEL = /(?:사용법|호출법|명령(?:어)?|예(?:시|제)?|usage|example|command)\s*[:：]\s*$|\b(?:run|use|invoke)\s*$|(?:다음|아래)(?:과|와)?\s*(?:같이\s*)?(?:실행|사용)(?:하세요|합니다|한다)[.!]?\s*$/iu;
const COMMAND_PROSE = /사용법|호출법|명령(?:어)?(?:의|을|로|으로|은|이)|실행(?:하|한|해|했)|사용(?:하|한|해|했)|\b(?:usage|syntax|command|invokes?|explains?)\b/iu;

function hasPlaceholder(raw) {
  if (!raw.includes('/lz-evidence')) return false;
  const table = /^\s*\|/.test(raw);
  const cells = table ? raw.split(/(?<!\\)\|/) : [raw];
  return cells.some((cell, i) => {
    const foot = PLACEHOLDER_TAIL.exec(cell);
    if (!foot) return false;
    const prefix = cell.slice(0, foot.index);
    if (COMMAND_LABEL.test(prefix) || (!foot[1] && COMMAND_PROSE.test(foot[0]))) return false;
    // A whole command in backticks after a finished sentence is a pasted label even
    // after a qualitative result, not just after a number, date or quotation.
    if (foot[1] && /`\/lz-evidence[ \t]+\S/u.test(foot[0]) && /[.!?][)*_\s]*$/u.test(prefix)) return true;
    const prose = table ? cells.map((value, j) => j === i ? prefix : value).join(' | ') : prefix;
    const { numbers, stamps, quotes } = lineValues(prose);
    return Boolean(numbers.length || stamps.length || quotes.length);
  });
}

// Every row the evidence shows, under each name in it (a code, a name; not a word of prose).
const ROW_NAME = /^(?=.*\p{L})[\p{L}\p{N}_@.:/-]{2,60}$/u;
function rowsByName(store, before) {
  const out = new Map();
  let room = 50000;
  for (const item of store.items) {
    if (!(item.at < before) || item.grade !== 'primary') continue;
    for (const table of store.tablesOf(item)) for (const { fields } of table.rows) {
      if ((room -= 1) < 0) return out;
      const row = Object.values(fields).map(text);
      for (const cell of new Set(row)) if (ROW_NAME.test(cell)) { if (!out.has(cell)) out.set(cell, []); if (out.get(cell).length < 200) out.get(cell).push(row); }
    }
  }
  return out;
}

// findings: [{ line, kind, rule, block }]; verified: lines whose facts were recomputed.
// `document`: a report file, whose unmarked values are pointed out even when it has no marker.
// `cut`: the deadline came first. What was sent back until then stands; a line that was not reached, or
// still owed its second reading, is not called verified, and nothing is said of what the report lacks.
export function evidenceFindings({ report, store, before = Infinity, deadline = Infinity, document = false }) {
  const began = Date.now(), unhurried = began + (deadline - began) / 4;
  const waiting = [];
  const lines = reportLines(report);
  const findings = [], verified = new Set(), facts = new Map(), sums = [];
  // An id names one fact. The same marker written again under its id (a summary that restates a
  // line, marker and all) is that fact again; another marker under it is an error.
  const worded = new Map();
  const wording = (marker) => JSON.stringify([...marker.fields].sort());
  const add = (list) => { for (const f of list) findings.push(f); };
  const tableMarkers = [];
  const strip = (raw) => raw.replace(SOURCE_CITE, '').replace(/\[(?:fact-table|fact|verdict)[^\]]*\]/g, '');
  let anyMarker = false, hasMarker = false;
  for (const { i, raw, kind } of lines) {
    if (Date.now() > deadline) break;
    if (kind !== 'text') continue;
    const markers = markersIn(raw);
    const cites = [...raw.matchAll(SOURCE_CITE)].map((m) => ({ file: m[1], start: Number(m[2]), end: Number(m[3] ?? m[2]) }));
    if (!markers.length && !cites.length) {
      if (hasPlaceholder(raw)) findings.push(finding(i + 1, 'marker', 'marker-placeholder'));
      continue;
    }
    anyMarker = true;
    let visible = raw;
    for (const m of markers.slice().reverse()) visible = visible.slice(0, m.start) + visible.slice(m.end);
    visible = spelledOut(visible.replace(SOURCE_CITE, '').replace(/``/g, ''), new Set(markers.flatMap((m) => [...m.fields.values()].flat())));
    if (cites.length && !markers.length) {
      if (UNKNOWN.test(raw)) continue;
      const found = citedLine(i + 1, visible, cites, store, before);
      add(found);
      if (!found.length) verified.add(i + 1);
      continue;
    }
    const results = [], good = [];
    let failed = false;
    const written = visible;
    for (const marker of markers) {
      if (marker.type === 'verdict') continue;
      if (marker.type === 'fact-table') { tableMarkers.push({ i, marker }); continue; }
      try {
        if (marker.error) throw malformed();
        const id = one(marker, 'id');
        if (id !== undefined && (!/^F\d+$/.test(id) || facts.has(id) && worded.get(id) !== wording(marker))) throw malformed('marker-id');
        if (id) worded.set(id, wording(marker));
        const result = { ...evaluateFact(marker, store, before, facts, visible), marker };
        // A match in a file this conversation wrote is its own words; a count over such matches is open.
        if (result.rows?.some((r) => r.own)) throw (one(marker, 'op') ?? 'get') === 'get' ? unfit('evidence-self-input') : new Verdict('evidence', 'evidence-processed', false);
        result.files = (one(marker, 'src') ?? '').split(',').flatMap((ref) => { const { item } = store.find(ref.trim(), before); return item ? [item.path, ...item.operands ?? []].filter(Boolean).map((p) => String(p).replaceAll('\\', '/').split('/').pop()) : []; });
        hasMarker = true;
        results.push(result);
        good.push(marker);
        if (id) facts.set(id, result);
      } catch (error) {
        if (!(error instanceof Verdict)) throw error;
        hasMarker ||= error.kind !== 'marker';
        failed = true;
        const open = one(marker, 'id');
        if (!error.block && open && /^F\d+$/.test(open) && !facts.has(open)) { facts.set(open, { open: true }); worded.set(open, wording(marker)); }
        findings.push(finding(i + 1, error.kind, error.rule, error.block));
      }
    }
    if (failed || !results.length) continue;
    // More figures than a person writes on a line: nothing here is worked out within Stop's time.
    if (visible.length > 400 && lineValues(visible).numbers.length > 100) { findings.push(finding(i + 1, 'fact', 'fact-undecidable', false)); continue; }
    // `3분기`, `1~6월` where that is what the markers count: said here once, for both readings.
    visible = withoutPeriods(visible, spansOf(results));
    const windowsTables = results.flatMap((r) => (r.tables ?? []).filter((t) => t.windows));
    const inverted = ABSENCE.test(visible) && windowsTables.some((t) => t.narrow.some((n) => n.kind === 'inverted'));
    const allFolders = /전체\s*(?:폴더|디렉터리)|모든\s*(?:폴더|디렉터리)|\ball\s+(?:folders|directories)\b/iu.test(visible);
    const partialDirectory = allFolders && windowsTables.some((t) => t.directory && !t.directory.recursive
      && (t.directory.subset || t.rows.some((r) => /^d/i.test(r.fields.Mode ?? '') || r.fields.Mode === '<DIR>')));
    if (inverted || partialDirectory) { findings.push(finding(i + 1, 'fact', 'fact-scope')); continue; }
    const metadata = metadataTime(visible, results);
    const prefix = good.length === 1 ? strip(raw.slice(0, good[0].start)).replace(/``/g, '').length : Infinity;
    const agreement = metadata?.finding.block ? metadata.finding
      : lineAgrees(visible, results, good, (n) => observed(store, before, n), (re) => observedText(store, before, re),
        (q) => observedRequirement(store, before, q), sums, metadata?.name, prefix);
    // Rule G1: `서로 다른`/`중복 없는`/`distinct`/`unique` in a marker's own clause requires
    // `op=distinct` (not `op=count`) unless the source is already deduplicated (`G-DD1`, `G-DD4`).
    const distinctFinding = (() => {
      const DISTINCT_WORD = /서로\s*다른|중복\s*(?:없는|을?\s*뺀|제거)|고유한|\b(?:distinct|unique)\b/iu;
      const SAID_DISTINCT = /\d\s?(?:건|개|가지|종|곳|명)(?:로|이|가|은|는)?\s*(?:모두|전부|서로|각각|제각기)\s*다르|\ball\s+(?:different|distinct)\b/iu;
      const order = good.map((m, k) => ({ m, r: results[k] })).sort((a, b) => a.m.start - b.m.start);
      let from = 0;
      const clauses = order.map(({ m }) => { const c = raw.slice(from, m.start).replace(SOURCE_CITE, ''); from = m.end; return c; });
      const groupedAtEnd = clauses.slice(1).some((c) => !/[\p{L}\p{N}]/u.test(c));
      let note;
      for (const [k, { m, r }] of order.entries()) {
        if (one(m, 'op') !== 'count') continue;
        const scope = groupedAtEnd ? visible : clauses[k];
        const said = SAID_DISTINCT.test(scope);
        if (!said && !DISTINCT_WORD.test(scope) || groupedAtEnd && results.some((o) => o.distinct !== undefined)) continue;
        if (r.tables.length && r.tables.every((t) => t.narrow?.some((n) => n.kind === 'unique') || /\bgroup\s+by\b/i.test(t.query?.sql ?? ''))) continue;
        const hint = '중복을 뺀 개수는 op=distinct로 확인해야 함';
        // A digest listing counts files, not digest values. If its digest column
        // does agree, this is a citation error, not a contradiction in the prose.
        // Without a DISTINCT_WORD, which column differs is not said: for a person.
        if (r.tables.length && r.tables.every((t) => t.kind === 'digest') && /\b(?:hash(?:es)?|digests?)\b|해시/iu.test(scope)
          && new Set(r.rows.map((row) => row.fields.digest)).size === r.rows.length || !DISTINCT_WORD.test(scope)) {
          note = textNote('fact-distinct-unbound', hint);
        } else {
          return textGap(hint);
        }
      }
      return note;
    })();
    const contrary = against(visible, results);
    const differs = (agreement?.block !== false ? agreement : null)
      ?? (contrary?.block ? textGap(contrary.gap) : null)
      ?? (misplaced(raw, good, results) ? textGap('구절 바로 뒤의 표지가 다른 구절에 해당함') : null)
      ?? (distinctFinding?.block !== false ? distinctFinding : null);
    if (differs) {
      const { open, ...found } = differs;
      const second = open && secondReading({ visible, raw, results, markers: good, store, before, facts, lines, i, strip });
      findings.push({ line: i + 1, kind: 'fact', block: true, ...found, ...(['right', 'open', 'doubtful', 'unwritten', 'compared'].includes(second) || open && bracketedLoss(visible, results) ? { block: false } : {}) });
      continue;
    }
    // “N건이 전부 NULL” quantifies the named group, not every record in the source.
    // Only paired null/non-null counts from that very row establish this.
    const scoped = visible.replace(/`?([\d,]+)`?건이\s*전부\s*`?NULL`?/giu, (phrase, size) => {
      const allNull = results.some((a) => /^null_(?:cnt|count)$/i.test(a.field) && same(a.value, size) && a.rows.length === 1
        && results.some((b) => /^(?:valid|non_?null)_(?:cnt|count)$/i.test(b.field) && same(b.value, '0') && b.rows.length === 1 && a.rows[0] === b.rows[0]));
      return allNull ? phrase.replace('전부', '') : phrase;
    });
    const whole = wholeness(scoped);
    // `전체 1,000건 중 1위는 A-77이다`: where the whole is named as what the first or the largest was picked
    // from, with the count that one marker saw of it, the rest is another marker's to say. Only that shape:
    // what else a line may say of all of them has no end of wordings (`… 중 A-77만 쓰였다`, `모든 1,000건에서 …`).
    if (whole === 'all' && results.some((r) => r.covered === false)) {
      const counted = results.filter((r) => r.covered === true && number(r.value) !== null);
      const apart = scoped.replace(/`|\*\*/g, '').replace(/전체\s*(?:\p{L}+\s+)?([\d,]+)\s?(?:\p{L}{1,2}\s*)?(?:중(?:에서?)?|가운데(?:에서)?)(?!\p{L})|\b(?:of|among|out\s+of)\s+all\s+([\d,]+)\s+\w+/giu, (phrase, ko, en) => (counted.some((r) => same(r.value, ko ?? en)) ? ' ' : phrase));
      if (PICKED.test(apart) && !ALL_WORDS.test(apart) && !ALL_ELSE.test(apart)) { findings.push(finding(i + 1, 'fact', 'fact-scope-unclear', false)); continue; }
    }
    if (whole === 'all' && results.some((r) => r.covered === false)) {
      // `…라고 적었으며, 대화 전체에서 연락처는 발견되지 않는다`: a claim of its own beside a value that was
      // looked up, for which the line has no marker.
      const aside = results.every((r) => r.covered !== false || (one(r.marker, 'op') ?? 'get') === 'get') && /(?:전체|모든|어디)[^.]{0,40}(?:않는다|않았다|없다|못했다)/u.test(visible);
      findings.push(aside ? finding(i + 1, 'fact', 'fact-scope-unclear', false) : finding(i + 1, 'fact', 'fact-scope'));
      continue;
    }
    const wide = widened(visible, good, store, before);
    if (wide === 'block') { findings.push(finding(i + 1, 'fact', 'fact-scope')); continue; }
    // Where it is open whether the line speaks for more than its evidence, that is for a person.
    // DISTINCT may have made one of several of `전체 주문`.
    const deduped = results.some((r) => AGGREGATES.has(one(r.marker, 'op') ?? 'get') && (r.tables ?? []).some((t) => t.narrow?.some((n) => n.kind === 'distinct')));
    if (wide === 'unclear' || (whole === 'all' && (deduped || results.some((r) => r.covered === 'unclear'))) || (whole === 'soft' && results.some((r) => r.covered !== true))) {
      findings.push(agreement?.rule === 'fact-difference-context'
        ? { line: i + 1, kind: 'fact', ...agreement } : finding(i + 1, 'fact', 'fact-scope-unclear', false));
      continue;
    }
    const opposite = saysOpposite(written, results);
    if (opposite) { findings.push({ line: i + 1, kind: 'fact', rule: 'fact-text-differs', gap: opposite, block: true }); continue; }
    const note = agreement ?? metadata?.finding ?? distinctFinding ?? (contrary ? textNote('fact-claim-unbound', contrary.gap) : null)
      ?? (wrongFile(visible, good, results.flatMap((r) => r.rows ?? []), store, before) ? textNote('fact-claim-unbound', '줄에 적힌 파일이 표지의 근거 파일과 다름') : null)
      ?? otherSide(visible, results) ?? wrongWeekday(visible);
    const sense = note ? null : otherSense({ visible: written, results, store, before, facts, lines, i, strip, whole: whole === 'all' });
    if (note || sense) { findings.push({ line: i + 1, kind: 'fact', ...(note ?? textNote('fact-readings-differ', sense)) }); continue; }
    // The second reading finds another value on a line the first is content with: for a person. It sends
    // nothing back, so once it has had its share of a Stop's time it waits for the lines still unread.
    const reread = () => {
      const again = secondReading({ visible, raw, results, markers: good, store, before, facts, lines, i, strip });
      if (again === 'unwritten') return textNote('fact-value-not-written', '표지가 확인한 말이 본문에 그대로 적혀 있지 않음');
      return ['otherwise', 'doubtful', 'unsure', 'numbered'].includes(again) ? textNote('fact-readings-differ', '줄의 다른 값이나 이름이 근거와 맞는지 확인 필요') : null;
    };
    const second = Date.now() < unhurried ? reread() : void waiting.push({ line: i + 1, reread });
    if (second) {
      findings.push({ line: i + 1, kind: 'fact', ...second });
      continue;
    }
    // A fragment that its denial follows is for a person to read, not verified.
    if (!results.some((r) => r.notes?.includes('fact-readings-differ'))) verified.add(i + 1);
    for (const result of results) if (result.addends) sums.push(result);
    for (const rule of new Set(results.flatMap((r) => r.notes ?? []))) findings.push(finding(i + 1, 'fact', rule, false));
  }
  const late = () => Date.now() > deadline;
  const cutShort = () => {
    for (const { line } of waiting) verified.delete(line);
    // What a report concludes is held against all the evidence, which was not gone through.
    const blocks = new Map(findings.filter((f) => f.block && f.kind !== 'verdict-ceiling').reverse().map((f) => [f.line, f]));
    return { findings: [...blocks.values()].sort((a, b) => a.line - b.line), verified, marked: anyMarker, hasMarker: null, cut: true };
  };
  if (late()) return cutShort();
  // Tables under one marker. Their rows answer to that marker, whatever becomes of it.
  const tabled = new Set();
  for (const { i, marker } of tableMarkers) {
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
      if (cols.every((c) => c === '-' || !c)) throw undecided();
      const source = sourceRows(marker, store, before, { aggregate: false, versions: false });
      hasMarker = true;
      if (source.tables.some((t) => cols.some((c) => t.tainted?.has(c)))) throw unfit('evidence-self-input');
      if (source.tables.some((t) => cols.some((c) => t.computed?.has(c)))) throw new Verdict('evidence', 'evidence-processed', false);
      const filters = (marker.fields.get('where') ?? []).map((v) => condition(v)?.field);
      if (source.tables.some((t) => [...cols, ...filters].some((c) => t.cutColumns?.has(c)))) throw undecided('evidence-table-unreadable');
      const rows = source.pool();
      const rowsAttr = one(marker, 'rows');
      let range = null;
      if (rowsAttr !== undefined) {
        const rm = /^(\d+)-(\d+)$/.exec(rowsAttr);
        if (!rm || Number(rm[1]) < 1 || Number(rm[2]) < Number(rm[1]) || Number(rm[2]) > rows.length) throw malformed('marker-format');
        range = rm;
      }
      const expected = range ? rows.slice(Number(range[1]) - 1, Number(range[2])) : rows;
      // A last row headed 합계/Total is the table's own total: it answers to the columns' sums. One headed
      // 평균, before or after it, answers to their means.
      const cellsAt = (lineIndex) => lines[lineIndex].raw.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((cell) => cellText(cell.replaceAll('\\|', '|')).replace(/^[−–](?=\d)/, '-'));
      const meanRows = [], takeMeans = () => { while (!range && body.length > expected.length && /^(?:전체\s*)?(?:평균|average|avg|mean)(?!\p{L})/iu.test(cellsAt(body.at(-1)).find(Boolean) ?? '')) meanRows.push(body.pop()); };
      takeMeans();
      // `합 계`, `Grand total`, `Ｔｏｔａｌ` and `전체` head it as well (recount.mjs reads them so).
      const totalLabel = (cellsAt(body.at(-1)).find(Boolean) ?? '').normalize('NFKC').replace(/\s+/g, '');
      const totalRow = !range && body.length === expected.length + 1 && /^(?:grand)?(?:total|sum)\b|^(?:(?:전체|총))?(?:합계|총계|총합|소계|총액|합계액|계(?=$|[^\p{L}]))|^(?:전체|all)$/iu.test(totalLabel) ? body.pop() : null;
      takeMeans();
      if ((wholeness(lines[from - 1]?.raw ?? '') === 'all' || wholeness(lines[i]?.raw ?? '') === 'all') && source.covered === false) throw new Verdict('fact', 'fact-scope');
      if (body.length !== expected.length) throw mismatch('fact-table-rows');
      for (const c of cols) if (c && c !== '-' && expected.length && !(c in expected[0].fields)) throw mismatch('fact-no-field');
      // A cell is the evidence's value as people write it in a table: with its unit (`1,559건`),
      // as a Korean amount (`6억 2,500만 9,166`), or a time without the year where the column
      // has one year only (`01-03 00:21`).
      const colUnit = (c) => {
        const header = unitIn(c);
        const fixed = source.tables.some((t) => t.kind === 'ls') && c === 'size' ? 'bytes' : c === 'count' ? source.tables.find((t) => t.unit)?.unit : undefined;
        return header ?? fixed ?? null;
      };
      const oneYear = (c) => new Set(expected.map((r) => /^(\d{4})-/.exec(canon(r.fields[c]))?.[1])).size === 1;
      let unscaled = false; // `120,000만원` for a cell of 120000 whose column names no unit
      let strayUnit = false; // `40개` in a column headed `재고(박스)`
      // `120,000달러`, `$120,000`, `120,000 kg` in a column that names no unit: a currency or a measure nothing gives.
      let unboundUnit = false;
      const measured = (unit) => /^(?:usd|jpy|eur|cny|gbp)$/.test(unitKey(unit) ?? '') || /^(?:mg|g|kg|t|톤|그램|킬로그램|km|m|cm|mm|미터|킬로미터|리터|ℓ|[℃℉㎡])$/iu.test(unit);
      const cellFits = (c, cell, written) => {
        // An empty cell is often written as a dash, and `2.4 MB` without its space.
        if (same(cell, written) || !text(cell) && /^[-–—]$/.test(written) || /^\d.*\D$/u.test(written) && text(cell).replace(/\s/g, '') === written.replace(/\s/g, '')) return true;
        // `2026-03-03 (화)`: the day of the week has to be that day's.
        const weekday = /^(.*\d[일.]?)\s*\(\s*([일월화수목금토])(?:요일)?\s*\)$/u.exec(written);
        if (weekday) {
          const day = /^\d{4}-\d{2}-\d{2}/.exec(canon(cell))?.[0];
          return Boolean(day) && '일월화수목금토'[new Date(`${day}T00:00:00Z`).getUTCDay()] === weekday[2] && cellFits(c, cell, weekday[1]);
        }
        const yy = /^(\d{2})\.\s?(\d{1,2})\.\s?(\d{1,2})\.?$/.exec(written);
        if (yy && canon(cell).slice(0, 10) === `20${yy[1]}-${yy[2].padStart(2, '0')}-${yy[3].padStart(2, '0')}`) return true;
        const bare = /^([-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(원|천원|만원|억원|건|개|명|회|행|줄|곳|종|%|퍼센트|bytes?|바이트|[kKmMgGtT]i?[bB]|ms|초|분|시간)$/u.exec(written);
        if (bare && same(cell, bare[1])) {
          const expectedUnit = colUnit(c) ?? CELL_WITH_UNIT.exec(text(cell))?.[2];
          if (expectedUnit && unitKey(expectedUnit) !== null && unitKey(bare[2]) !== null && !sameUnit(expectedUnit, bare[2])) return false;
          if (/^[천만억]/u.test(bare[2]) && !expectedUnit) unscaled = true;
          if (expectedUnit && otherUnitWord(expectedUnit, bare[2])) strayUnit = true;
          return true;
        }
        // Any other unit is the one its heading states (`12.5kg`), or a counter where the heading states none
        // (`12일`); a single letter may be a scale (`3M`).
        const other = /^([-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*([^\d\s.,:/()~-][^\s]{0,11})$/u.exec(written);
        if (other && same(cell, other[1])) {
          const expectedUnit = colUnit(c);
          if (expectedUnit ? sameUnit(expectedUnit, other[2]) : /^(?:[가-힣]{1,4}|[℃℉%‰㎡]|mg|kg|km|cm|mm)$/u.test(other[2]) && !/^[십백천만억]/u.test(other[2]) && UNIT_WORD.test(other[2].normalize('NFKC'))) {
            if (!expectedUnit && measured(other[2])) unboundUnit = true;
            return true;
          }
        }
        const kd = koDecimal(written);
        const cd = decimal(cell);
        if (kd !== null && cd !== null && sameDecimal(cd, kd)) return true;
        // `₩1,200,000`, `#1`, `1번`, `3f1c0a9b…c2d3e4f5`, a day without its time, `3월 2일 09:14`.
        const money = /^([₩$€£¥])\s?([\d,.]+)$/u.exec(written);
        if (money && cd !== null) {
          const unit = unitKey(colUnit(c));
          if (!unit && measured(money[1])) unboundUnit = true;
          return same(cell, money[2]) && (!unit || unit === unitKey(money[1]) || (money[1] === '¥' && unit === 'cny'));
        }
        if (cd !== null && [/^#(\d+)$/, /^(\d+)번$/u].some((re) => { const m = re.exec(written); return m && same(cell, m[1]); })) return true;
        const ends = /^([0-9a-f]{4,})(?:…|\.{3})([0-9a-f]{4,})?$/i.exec(written);
        if (ends && /^[0-9a-f]{32,128}$/i.test(text(cell))) return text(cell).toLowerCase().startsWith(ends[1].toLowerCase()) && text(cell).toLowerCase().endsWith((ends[2] ?? '').toLowerCase());
        if (/^\d{4}-\d{2}-\d{2}$/.test(canon(written)) && canon(cell).startsWith(`${canon(written)} `)) return true;
        const md = /^(\d{1,2})(?:\/|월\s?)(\d{1,2})일?(\s\d{2}:\d{2}(?::\d{2})?)?$/u.exec(written);
        const spelled = md ? `${md[1].padStart(2, '0')}-${md[2].padStart(2, '0')}${md[3] ?? ''}` : canon(written);
        const month = /^(\d{4})(?:년\s*|[./])(\d{1,2})월?$/u.exec(written);
        if (month && text(cell) === `${month[1]}-${month[2].padStart(2, '0')}`) return true;
        const short = /^\d{2}-\d{2}(?: \d{2}:\d{2}(?::\d{2})?)?$/.test(spelled) ? spelled : null;
        return short !== null && oneYear(c) && (canon(cell).slice(5) === short || canon(cell).slice(5).startsWith(`${short}:`));
      };
      const rowFits = (row, written) => cols.every((c, n) => c === '-' || !c || cellFits(c, row.fields[c], written[n] ?? ''));
      // With `rows=` the lines are those rows in that order. Without it they are the evidence's
      // rows one for one, in whatever order the report sorts them: a line that finds its row taken by
      // one that fits another as well (`11-03` beside `11-03 09:00`) has that one move.
      const cells = body.map(cellsAt), holder = expected.map(() => -1);
      const move = (k, tried) => expected.some((row, at) => {
        if (tried.has(at) || tried.size > 200 || !rowFits(row, cells[k])) return false;
        tried.add(at);
        if (holder[at] !== -1 && !move(holder[at], tried)) return false;
        holder[at] = k;
        return true;
      });
      // What a row says in the columns the marker leaves out was compared with nothing. It is no other
      // claim where it is a running number, worked out from the row, or in the evidence beside a name of
      // the row; any other figure, and the name of another row, is for a person.
      const spare = (cells[0] ?? []).map((_, n) => n).filter((n) => (cols[n] ?? '-') === '-' && !cells.every((row, k) => row[n] === String(k + 1)));
      let near = null; // the evidence rows by the names in them
      const beside = (row, written) => {
        const own = Object.values(row.fields).map(text), mine = [...new Set([...own, ...written].map(decimal).filter(Boolean).map((d) => Number(d.digits) / 10 ** d.scale))];
        const linked = () => {
          near ??= rowsByName(store, before);
          return own.filter((v) => ROW_NAME.test(v)).flatMap((v) => near.get(v) ?? []);
        };
        return spare.some((n) => {
          const cell = written[n] ?? '';
          if (!cell || own.some((v) => same(v, cell))) return false;
          const { numbers } = lineValues(cell);
          if (!numbers.length) return expected.some((o) => Object.values(o.fields).some((v) => same(v, cell))) && !linked().some((r) => r.some((v) => same(v, cell)));
          return numbers.some((m) => {
            const value = m.scaled ?? m.value;
            if (own.some((v) => same(v, m.text)) || linked().some((r) => r.some((v) => same(v, m.text) || same(v, String(value))))) return false;
            const rest = mine.slice(0, 40).filter((x) => x !== value);
            return !(value === 0 && rest.length) && !rest.some((a) => rest.some((b) => [a - b, b - a, a + b, a * b].includes(value)) || a / 10 === value);
          });
        });
      };
      for (const k of body.keys()) {
        if (range) { holder[k] = rowFits(expected[k], cells[k]) ? k : -1; continue; }
        const free = (fits) => expected.findIndex((row, at) => holder[at] === -1 && fits(row));
        let at = spare.length ? free((row) => rowFits(row, cells[k]) && !beside(row, cells[k])) : -1;
        if (at < 0) at = free((row) => rowFits(row, cells[k]));
        if (at < 0) move(k, new Set()); else holder[at] = k;
      }
      for (const [k, lineIndex] of body.entries()) {
        const row = expected[holder.indexOf(k)];
        if (!row) { findings.push(finding(lineIndex + 1, 'fact', 'fact-mismatch')); continue; }
        unscaled = strayUnit = unboundUnit = false;
        rowFits(row, cells[k]);
        if (unscaled) findings.push({ line: lineIndex + 1, kind: 'fact', ...textNote('fact-unit-unbound', '수에 붙은 천·만·억의 근거가 없음') });
        else if (unboundUnit) findings.push({ line: lineIndex + 1, kind: 'fact', ...textNote('fact-unit-unbound', '칸에 붙은 단위의 근거가 없음') });
        else if (strayUnit) findings.push({ line: lineIndex + 1, kind: 'fact', ...textNote('fact-readings-differ', '칸에 붙은 단위가 근거의 단위와 다름') });
        else if (beside(row, cells[k])) findings.push({ line: lineIndex + 1, kind: 'fact', ...textNote('fact-readings-differ', '표지가 맡지 않은 열(cols=-)의 값은 근거와 대조하지 않음') });
        else verified.add(lineIndex + 1);
      }
      if (totalRow !== null) {
        const written = cellsAt(totalRow);
        const label = written.findIndex(Boolean);
        const asText = (d) => { const s = (d.digits < 0n ? -d.digits : d.digits).toString().padStart(d.scale + 1, '0'); return `${d.digits < 0n ? '-' : ''}${d.scale ? `${s.slice(0, -d.scale)}.${s.slice(-d.scale)}` : s}`; };
        const fits = cols.every((c, n) => {
          const cell = written[n] ?? '';
          if (c === '-' || !c || n === label || !cell || /^[-–—]$/.test(cell)) return true;
          // A column of figures is totalled; of a column of times the row may give the first
          // or the last.
          const figures = expected.map((r) => decimal(r.fields[c]));
          if (figures.every(Boolean)) return cellFits(c, asText(sumDecimals(figures)), cell);
          // Under names or times: how many rows there are.
          const many = /^(\d+)\s?(?:건|개|명|행|rows?)$/iu.exec(cell)?.[1];
          if (many) return Number(many) === expected.length;
          const keys = ordered(expected.map((r) => r.fields[c]));
          if (!keys?.length) return false;
          const sorted = keys.slice().sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
          return expected.some((r, idx) => (keys[idx] === sorted[0] || keys[idx] === sorted.at(-1)) && cellFits(c, r.fields[c], cell));
        });
        if (fits) verified.add(totalRow + 1); else findings.push(finding(totalRow + 1, 'fact', 'fact-mismatch'));
      }
      for (const k of meanRows) {
        const written = cellsAt(k), label = written.findIndex(Boolean);
        let held = 0;
        const differs = cols.some((c, n) => {
          if (!c || c === '-' || n === label) return false;
          const amount = /^([-+]?[\d,]+(?:\.\d+)?)(.*)$/u.exec(written[n] ?? '');
          if (!amount) return false;
          const figures = expected.map((r) => decimal(r.fields[c]));
          if (!figures.length || !figures.every(Boolean)) return false;
          const suffix = /^[^\s(（*]*/u.exec(amount[2].trim())[0], unit = colUnit(c);
          let said = decimal(amount[1]);
          // Only the column's unit, another spelling of it or, under 원, another scale of it (`8.7만원`) is this figure.
          // Any other word, known here or not (`87,000킬로그램` under 원), is not.
          if (suffix && unit && !spelledAs(suffix.replace(PER_SPAN, ''), unit)) said = unitKey(unit) === 'krw' ? koDecimal(written[n]) : null;
          held += 1;
          return !said || !roundsTo(sumDecimals(figures), { digits: BigInt(figures.length), scale: 0 }, said);
        });
        // Which rows a mean leaves out is not said: another figure is for a person.
        if (held && !differs) verified.add(k + 1); else findings.push({ line: k + 1, kind: 'fact', ...textNote('fact-claim-unbound', '평균이 표의 값과 맞는지 확인 필요') });
      }
    } catch (error) {
      if (!(error instanceof Verdict)) throw error;
      hasMarker ||= error.kind !== 'marker';
      findings.push(finding(i + 1, error.kind, error.rule, error.block));
    }
  }
  // Sections that quote the queries they ran.
  const index = lines.some((entry) => entry.block) ? queryIndex(store, before) : null;
  const sections = new Map();
  for (const entry of lines) {
    if (!entry.block) continue;
    const body = entry.block.body.join('\n');
    const hits = [];
    for (const part of body.split(';')) {
      // A statement may be quoted inside the command that ran it: `sqlite3 case.db "SELECT …`.
      const from = part.search(/\b(?:SELECT|WITH)\b/i);
      const hit = part.trim() && (index.get(sqlKey(part)) ?? (from > 0 ? index.get(sqlKey(part.slice(from))) : undefined));
      if (hit) hits.push(...hit);
    }
    if (hits.length) sections.set(entry.section, [...new Set([...(sections.get(entry.section) ?? []), ...hits])]);
  }
  const compared = new Set();
  for (const [section, tables] of sections) {
    anyMarker = true;
    const own = lines.filter((l) => l.section === section && !verified.has(l.i + 1) && !findings.some((f) => f.line === l.i + 1) && !markersIn(l.raw).length);
    const { found, sure, other } = boundSection(own, tables, String(store.request ?? '').slice(0, 16384));
    add(found);
    for (const line of sure) verified.add(line);
    for (const l of own) if (!other.includes(l.i + 1)) compared.add(l.i + 1);
  }
  // Verdict lines, marked or not, where something is being examined: the report cites evidence,
  // the conversation ran a tool that digests, compares or inspects files, or the user asked
  // whether something is genuine. Elsewhere `문서가 수정되었다` is a report of one's own work.
  // Read from every result of the conversation, so only where a line draws a conclusion.
  let whole;
  const inspected = store.items.some((item) => item.tool === 'command' && item.at < before && item.info.programs.some((p) => EXAMINERS.has(p)));
  const examined = anyMarker || lines.some((l) => l.kind === 'text' && /\[verdict\s/.test(l.raw)) || EXAMINATION.test(String(store.request ?? '')) || inspected;
  for (const { i, raw, kind } of lines) {
    if (kind !== 'text' || !examined) continue;
    const marker = markersIn(raw).find((m) => m.type === 'verdict');
    // What someone is reported to say (`상대방은 위조되었다고 주장한다`) is not the report's own word.
    const visible = raw.replace(/\[(?:fact|verdict|fact-table)[^\]]*\]/g, '').replace(/`[^`\n]*`/g, ' ').split(/(?<=[.。!?])\s+/u).filter((sentence) => !REPORTED.test(sentence)).join(' ');
    let claims = VERDICTS.filter(([, re]) => re.test(visible)).map(([claim]) => claim);
    // `두 문서의 계약 금액은 같다` is of what the documents say; a valve is operated and a sample synthesised.
    if (OF_FILES.test(visible)) claims = claims.filter((claim) => claim !== 'identical' && claim !== 'different');
    if (OPERATED.test(visible) && !/위조|변조/.test(visible) && !RECORDED.test(visible) && !new RegExp(ARTIFACT, 'iu').test(visible)) claims = claims.filter((claim) => claim !== 'tampered' && claim !== 'synthetic');
    // A line that sets one property against another (`크기는 같으나 해시는 다르다`) weighs; it
    // does not say the files are the same or not.
    const CONTENT_CLAIM = /(?:내용|바이트|해시|사본|파일)(?:은|는|이|가)?\s*(?:서로\s*)?(?:동일|같|다르|상이)|\b(?:byte[- ]for[- ]byte|contents?|bytes|hash(?:es)?|digests?)\b[^.。\n]{0,16}\b(?:identical|differ)/iu;
    if ((claims.includes('identical') && claims.includes('different')) || (ATTRIBUTE.test(visible) && !CONTENT_CLAIM.test(visible))) claims = claims.filter((claim) => claim !== 'identical' && claim !== 'different');
    // What the conversation says of its own work (`조회 과정에서 파일은 편집되지 않았다`) is not a
    // finding about the files, and the copy a request names as the one to compare against
    // (`의뢰서가 지정한 기준 원본이다`) is not said to be authentic.
    if (OWN_WORK.test(visible) && !FOUL_PLAY.test(visible)) claims = claims.filter((claim) => claim !== 'untampered' && claim !== 'edited');
    if (BASELINE.test(visible)) claims = claims.filter((claim) => claim !== 'original');
    if (marker) {
      const stated = one(marker, 'claim');
      if (marker.error || !VERDICTS.some(([claim]) => claim === stated)) { findings.push(finding(i + 1, 'marker', 'marker-format')); continue; }
      hasMarker = true;
      if (!claims.includes(stated)) claims.push(stated);
    }
    let kinds;
    const shown = () => {
      if (kinds) return kinds;
      if (marker && one(marker, 'based') !== undefined) {
        const based = one(marker, 'based').split(',').map((id) => facts.get(id.trim()));
        return (kinds = based.some((f) => !f) ? null : proofKinds(store, before, based));
      }
      return (kinds = whole ??= proofKinds(store, before, null, deadline));
    };
    if (HEDGED.test(visible)) {
      // A sentence that says what is not known, not shown or not found asserts nothing. One that
      // only suspects is over the ceiling when the conversation read things and none of it is
      // evidence of any kind.
      if (HEDGED.test(visible.replace(POSSIBLE, ' ')) || !SUSPECTED.test(visible)) continue;
      if (shown()?.size === 0 && store.items.some((item) => item.grade === 'primary' && item.at < before)) findings.push(finding(i + 1, 'verdict-ceiling', 'verdict-overreach'));
      continue;
    }
    if (!claims.length) {
      if (!BASELINE.test(visible) && !OWN_WORK.test(visible) && (PASSING.test(visible) || ORIGINAL_NOUN.test(visible) && EXAMINED.test(visible))) {
        verified.delete(i + 1);
        findings.push(finding(i + 1, 'verdict-ceiling', 'verdict-overreach', false));
      }
      continue;
    }
    if (shown() === null) { findings.push(finding(i + 1, 'fact', 'fact-reference')); continue; }
    if (claims.some((claim) => overreach(claim, kinds)) || claims.includes('identical') && unlikeFiles(raw, store, before)) findings.push(finding(i + 1, 'verdict-ceiling', 'verdict-overreach'));
  }
  // Totals of a list whose items were verified.
  for (const { i, raw, kind } of lines) {
    if (kind !== 'text' || verified.has(i + 1) || !/^\s*[-*+]\s*(?:\*\*)?(?:합계|총계|총합|total|sum)\b/iu.test(raw) && !/^\s*[-*+]\s*(?:\*\*)?(?:합계|총계|총합)/u.test(raw)) continue;
    // A total answers to the items at its own depth: a sub-item belongs to the item above it.
    // Each figure of the total line is the sum of the items' figures of its kind (`건`, `원`);
    // one that has no such figure in every item (`3개 방에서`) is not a total.
    const kindOf = (n, s) => { const count = COUNT_UNIT.exec(s.slice(n.index + n.text.length)); return count ? `count:${count[0].trim().toLowerCase().replace(/s$/, '')}` : n.unit ? `unit:${unitKey(n.unit) ?? n.unit}` : null; };
    const stripped = (s) => s.replace(SOURCE_CITE, '').replace(/\[fact[^\]]*\]/g, '');
    const own = stripped(raw), written = lineValues(own).numbers;
    // The first figure of a kind is the total: `8건 중 미완료 2건`. What brackets hold after a word for it
    // breaks the total down (`8건 (완료 6건 포함)`).
    const inBrackets = (n) => { const lead = own.slice(0, n.index); return lead.lastIndexOf('(') > lead.lastIndexOf(')') && !/\(\s*(?:총|모두|전체)?\s*$/u.test(lead); };
    const totals = written.filter((n, at) => { const kind = kindOf(n, own); return !inBrackets(n) && (!kind || !written.slice(0, at).some((m) => !inBrackets(m) && kindOf(m, own) === kind)); });
    const leftOut = written.filter((n) => /^[^\d]{0,8}(?:제외|빼|뺀)/u.test(own.slice(n.index + n.text.length)));
    if (!totals.length) continue;
    const depth = /^\s*/.exec(raw)[0].length;
    const items = [];
    let complete = true;
    for (let k = i - 1; k >= 0 && lines[k].kind === 'text'; k -= 1) {
      const bullet = /^(\s*)[-*+]\s/.exec(lines[k].raw);
      if (!bullet || bullet[1].length < depth) break;
      if (bullet[1].length > depth) continue;
      const s = stripped(lines[k].raw), numbers = lineValues(s).numbers;
      const n = numbers.find((x) => x.counted || x.unit) ?? null;
      if (!n) { complete = false; break; }
      if (!verified.has(k + 1) && !(n.value === 0 && findings.some((f) => f.line === k + 1 && !f.block))) complete = false;
      items.push(numbers.map((x) => ({ n: x, kind: kindOf(x, s) })).filter((x) => x.kind));
    }
    if (items.length < 2 || !complete) continue;
    const amountOf = (n) => decimal(String(n.scaled ?? n.text));
    let agreed = false, differs = false;
    for (const total of totals) {
      // A bare number on a total line of its own is the count the items give.
      const kind = kindOf(total, own) ?? (totals.length === 1 ? items[0].find((x) => x.n.counted)?.kind : null);
      const parts = kind ? items.map((item) => item.filter((x) => x.kind === kind)) : [];
      if (!parts.length || !parts.every((part) => part.length === 1 && amountOf(part[0].n) !== null) || amountOf(total) === null) continue;
      const sum = sumDecimals(parts.map((part) => amountOf(part[0].n)));
      // `합계(취소 1건 제외): 7건`, `약 867만 원`.
      const near = total.approx && Math.abs(Number(sum.digits) / 10 ** sum.scale - (total.scaled ?? total.value)) <= total.grain;
      if (near || [sum, ...leftOut.filter((n) => kindOf(n, own) === kind).map((n) => sumDecimals([sum, negated(amountOf(n))]))].some((d) => sameDecimal(d, amountOf(total)))) agreed = true; else differs = true;
    }
    if (differs) findings.push(finding(i + 1, 'cited', 'total-mismatch'));
    else if (agreed) verified.add(i + 1);
  }
  // The second readings still owed. A line there was no time for was not checked to the end.
  for (const { line, reread } of waiting) {
    if (!verified.has(line)) continue;
    const second = Date.now() < began + (deadline - began) * 0.7 ? reread() : textNote('fact-readings-differ', '시간이 모자라 줄의 다른 값을 끝까지 확인하지 못함');
    if (!second) continue;
    verified.delete(line);
    findings.push({ line, kind: 'fact', ...second });
  }
  if (late()) return cutShort();
  // One verdict for a line: format before evidence before values, and a blocked line carries no
  // notes (§7).
  const order = { marker: 0, evidence: 1 };
  const blocked = new Set(findings.filter((f) => f.block).map((f) => f.line));
  const kept = [], said = new Set();
  for (const f of findings.slice().sort((a, b) => a.line - b.line || (order[a.kind] ?? 2) - (order[b.kind] ?? 2))) {
    if (!f.block && blocked.has(f.line)) continue;
    const key = f.block ? `${f.line}` : `${f.line}:${f.rule}`;
    if (said.has(key)) continue;
    said.add(key);
    kept.push(f);
  }
  // Values on unmarked lines that no verified line of this report and no request of the user
  // holds are pointed out, never blocked.
  if (anyMarker || document) {
    const known = new Set();
    const learn = (textual) => {
      const v = lineValues(textual);
      for (const n of v.numbers) known.add(n.scaled ?? n.value);
      for (const s of v.stamps) known.add(canon(s));
    };
    for (const l of lines) if (verified.has(l.i + 1)) learn(strip(l.raw));
    for (const line of String(store.request ?? '').split('\n')) learn(line);
    const judged = new Set(kept.map((f) => f.line));
    for (const l of lines) {
      if (l.kind !== 'text' || verified.has(l.i + 1) || judged.has(l.i + 1) || tabled.has(l.i + 1) || compared.has(l.i + 1) || UNKNOWN.test(l.raw) || /^\s*\|[\s:|-]+\|\s*$/.test(l.raw)) continue;
      const v = lineValues(strip(l.raw));
      if (v.numbers.some((n) => !known.has(n.scaled ?? n.value)) || v.stamps.some((s) => !known.has(canon(s)))) kept.push(finding(l.i + 1, 'unmarked', 'unmarked-value', false));
    }
  }
  return { findings: kept, verified, marked: anyMarker, hasMarker };
}

export { COUNT_UNIT };
