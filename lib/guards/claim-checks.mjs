// Claim checks for report prose against the sources it was written from. Closed and offline, no
// entailment model:
// - numbers: every figure (bare ones too, with 원/명/$/°C/kg/… units) must stand on a source line
//   or table row that shares a label word with the report line, with a compatible unit (3.2 GB is
//   not 3.2 MB). A simple sum, difference or ratio counts only when the line says it derives.
// - weak signals: a trigger (created>modified, EXIF absent, …) requires its caveat sentence, and a
//   definitive verdict resting only on triggers is flagged. Certainty words count only there.
// - citations: an ID outside the source set, and a quotation that is not in the source it cites.
// - run claims: lines that say tests or checks ran or passed (judged by the caller).
// The patterns are data (config/claim-rules.json plus each add-on's claimRules). Findings carry
// artifact line numbers and rule ids; source values are never returned.

import { posix } from 'node:path';
import { positiveClaim } from './claims.mjs';
import { fenceReader } from './fences.mjs';
import { stripParticle } from './korean.mjs';
import { matchesSource, sourceIdentity, sourcePath } from './path-identity.mjs';
import { chatDay, numericText } from './display-values.mjs';

const LISTS = ['verdicts', 'hedges', 'strongSignals', 'certainty', 'findings', 'runClaims', 'testCommands'];
const DERIVE_MAX = 200;

export function mergeClaimRules(...sets) {
  const out = { weakSignals: [], evidenceChecks: [] };
  for (const key of LISTS) out[key] = [];
  for (const set of sets) {
    if (!set) continue;
    for (const key of LISTS) out[key].push(...(set[key] ?? []));
    out.weakSignals.push(...(set.weakSignals ?? []));
    out.evidenceChecks.push(...(set.evidenceChecks ?? []));
  }
  return out;
}

// What an add-on may bring: only lists that add findings. The lists that excuse a report (hedges,
// strong signals) or quiet the test note (test commands) stay the core's. Each pattern must not
// match an empty or neutral text, and may hold no capture group, back-reference or quantified group
// that itself repeats (the shapes that blow up or clash when lists are merged).
const CORE_ONLY = ['hedges', 'strongSignals', 'testCommands'];
const NEUTRAL_TEXT = ['', ' ', 'x', '1', 'the', '보고서'];
export function screenAddonRules(rules) {
  for (const key of CORE_ONLY) if (rules[key]?.length) throw new Error(`${key}는 코어 전용 목록이다`);
  const patterns = [...LISTS.flatMap((key) => rules[key] ?? []), ...(rules.weakSignals ?? []).flatMap((w) => [...(w.match ?? []), ...(w.accept ?? [])])];
  for (const pattern of patterns) {
    const shape = pattern.replace(/\\./g, '_').replace(/\[[^\]]*\]/g, '_');
    if (/\((?!\?)|\(\?<(?![=!])/.test(shape)) throw new Error(`캡처 그룹은 쓰지 않는다: ${pattern.slice(0, 60)}`);
    if (/\\(?:[1-9]|k<)/.test(pattern)) throw new Error(`역참조는 쓰지 않는다: ${pattern.slice(0, 60)}`);
    if (nestedRepeat(shape)) throw new Error(`반복 안의 반복은 쓰지 않는다: ${pattern.slice(0, 60)}`);
    const re = new RegExp(pattern, 'iu');
    if (NEUTRAL_TEXT.some((text) => re.test(text))) throw new Error(`아무 글에나 맞는 패턴이다: ${pattern.slice(0, 60)}`);
  }
}
function nestedRepeat(shape) {
  const stack = [{ repeats: false }];
  for (let i = 0; i < shape.length; i += 1) {
    const c = shape[i];
    if (c === '(') stack.push({ repeats: false });
    else if (c === ')' && stack.length > 1) {
      const group = stack.pop();
      const next = shape[i + 1];
      const repeated = next === '*' || next === '+' || next === '{';
      if (group.repeats && repeated) return true;
      if (group.repeats || repeated) stack.at(-1).repeats = true;
    } else if ((c === '*' || c === '+' || c === '{') && shape[i - 1] !== '(') stack.at(-1).repeats = true;
  }
  return false;
}

// Throws on a pattern that does not compile; callers decide whether that is a config error.
export function compileClaimRules(rules) {
  const one = (list, flags = 'iu') => (list?.length ? new RegExp(list.map((p) => `(?:${p})`).join('|'), flags) : null);
  const out = { evidenceChecks: rules.evidenceChecks ?? [] };
  for (const key of LISTS) out[key] = one(rules[key]);
  out.testStart = rules.testCommands?.length ? new RegExp(`^(?:${rules.testCommands.map((p) => `(?:${p})`).join('|')})`, 'iu') : null;
  out.runClaimsAll = one(rules.runClaims, 'giu');
  out.verdictsAll = one(rules.verdicts, 'giu');
  out.certaintyAll = one(rules.certainty, 'giu');
  out.hedgesAll = one(rules.hedges, 'giu');
  out.strongAll = one(rules.strongSignals, 'giu');
  out.weakSignals = (rules.weakSignals ?? []).map((rule) => ({
    id: rule.id, match: one(rule.match), accept: one(rule.accept ?? []), caveat: rule.caveat,
  }));
  return out;
}

// Line-preserving view: fenced code and HTML comments are blanked so line numbers stay true.
export function proseLines(text) {
  const fenced = fenceReader({ deep: true });
  let comment = false;
  return String(text ?? '').split(/\r?\n/).map((line) => {
    // In a comment there is no fence.
    if (!comment && fenced(line)) return '';
    let out = '';
    let rest = line;
    while (rest) {
      if (comment) {
        const end = rest.indexOf('-->');
        if (end < 0) return out;
        rest = rest.slice(end + 3);
        comment = false;
        continue;
      }
      const start = rest.indexOf('<!--');
      if (start < 0) return out + rest;
      out += rest.slice(0, start);
      rest = rest.slice(start + 4);
      comment = true;
    }
    return out;
  });
}

// Blank-line separated blocks; a heading is a block of its own.
function paragraphs(lines) {
  const out = [];
  let current = null;
  lines.forEach((text, i) => {
    const heading = /^\s*#{1,6}\s/.test(text);
    if (!text.trim() || heading) {
      current = null;
      if (heading) out.push({ lines: [{ n: i + 1, text }] });
      return;
    }
    if (!current) out.push((current = { lines: [] }));
    current.lines.push({ n: i + 1, text });
  });
  return out.map((p) => ({ ...p, text: p.lines.map((l) => l.text).join('\n') }));
}

// --- citations ---------------------------------------------------------------------------------

const ID = '[A-Za-z]{1,6}-?\\d{1,5}';
const CITE_RE = new RegExp(`\\[(${ID})(?:\\s*[,;:]\\s*[^\\]\\n]{0,40})?\\](?!\\()|\\((?:doc(?:ument)?|문서|source|출처)\\s*(?:id)?\\s*[:#]?\\s*(${ID})\\)`, 'giu');
const fold = (id) => id.toUpperCase().replace('-', '');
const stemOf = name => posix.parse(name).name;

export function citationsIn(text) {
  return [...String(text).matchAll(CITE_RE)].map((m) => ({ id: m[1] ?? m[2], index: m.index, length: m[0].length }));
}

// A line that starts with an ID. The space before it stays on its line: `\s` there ran on across
// every following blank line from each line start, quadratic in a run of blank lines, and found
// only IDs that the line holding them finds again from its own start.
const SAME_LINE_SPACE = String.raw`[^\S\n\r\u2028\u2029]`;
const LINE_ID = new RegExp(`^${SAME_LINE_SPACE}*(?:[-*+]${SAME_LINE_SPACE}+)?(?:#{1,6}${SAME_LINE_SPACE}*)?\\(?(${ID})\\)?(?=[\\s:.)\\]—–-]|$)`, 'gmu');

// IDs a source set declares: an ID-shaped file name, `[D1]`, a line that starts with an ID,
// `"id": "D1"`, and ranges such as `D1~D5`.
export function sourceIds(sources) {
  const ids = new Set();
  for (const { name, text } of sources) {
    const stem = stemOf(sourceIdentity(name).name);
    if (new RegExp(`^${ID}$`, 'u').test(stem)) ids.add(fold(stem));
    const body = String(text ?? '');
    for (const m of body.matchAll(new RegExp(`\\[(${ID})\\]`, 'gu'))) ids.add(fold(m[1]));
    for (const m of body.matchAll(LINE_ID)) ids.add(fold(m[1]));
    for (const m of body.matchAll(new RegExp(`"(?:id|doc|source|docId)"\\s*:\\s*"(${ID})"`, 'giu'))) ids.add(fold(m[1]));
    for (const m of body.matchAll(/(?<![A-Za-z])([A-Za-z]{1,6})-?(\d{1,5})\s*[~–]\s*(?:\1-?)?(\d{1,5})(?!\d)/gu)) {
      const [from, to] = [Number(m[2]), Number(m[3])];
      if (to > from && to - from <= 200) for (let n = from; n <= to; n += 1) ids.add(fold(`${m[1]}${n}`));
    }
  }
  return ids;
}

const ATTRIBUTION = /(?:이?라고|라는|에\s*따르면|적혀|고\s*적(?:고|었)|원문\s*인용\s*[:：]|썼|밝혔|말했|according\s+to|\bstates?\b|\bwrites?\b|\bsays?\b|\bsaid\b|\bquot)/iu;
const squash = (text) => String(text).replace(/\s+/g, ' ').trim();
// What a quotation is compared on: blockquote marks at line starts and bold marks are not text.
const quoteText = (text) => squash(String(text).replace(/^[ \t]*(?:>[ \t]?)+/gmu, '').replace(/\*\*/g, ''));
const CLOSE_MARK = { '“': '”', '"': '"', '「': '」', '『': '』', "'": "'", '‘': '’' };
const CLOSED_QUOTE = /“[^”\n]*”|"[^"\n]*"|「[^」\n]*」|『[^』\n]*』|'[^'\n]*'|‘[^’\n]*’/gu;
// CLOSED_QUOTE's matches, left to right, in one pass. The pattern itself, tried at each opener, scans
// to the line's end whenever the closer never comes: a long line of `“` took minutes. The next
// closer and the next line break are looked up only once the scan has passed them.
const QUOTE_PAIRS = new Map(Object.entries(CLOSE_MARK));
export function closedQuotes(text) {
  const out = [];
  const after = new Map();
  const nextOf = (mark, i) => {
    let at = after.get(mark);
    if (at === undefined || (at !== -1 && at <= i)) after.set(mark, (at = text.indexOf(mark, i + 1)));
    return at === -1 ? Infinity : at;
  };
  for (let i = 0; i < text.length; i++) {
    const close = QUOTE_PAIRS.get(text[i]);
    if (!close) continue;
    const end = nextOf(close, i);
    if (end === Infinity || nextOf('\n', i) < end) continue;
    out.push({ 0: text.slice(i, end + 1), index: i });
    i = end;
  }
  return out;
}
const blankClosedQuotes = (text) => {
  let out = '', from = 0;
  for (const m of closedQuotes(text)) {
    out += text.slice(from, m.index) + ' '.repeat(m[0].length);
    from = m.index + m[0].length;
  }
  return from ? out + text.slice(from) : text;
};
const singleMark = mark => mark === "'" || mark === '‘';
// Keep offsets so comparison uses the original text, including contractions.
const quoteMarks = text => text.replace(/`[^`\n]*`/g, m => ' '.repeat(m.length))
  .replace(/(?<=[A-Za-z])['’](?=[A-Za-z])/g, ' ');
// A quotation left open in `text` on line `i` and closed on one of the next
// lines of its paragraph: its text, and where it closes (`end` characters into line `line`). A mark
// inside inline code opens nothing.
function wrappedQuote(lines, i, text, marks) {
  const unmatched = blankClosedQuotes(marks);
  // A possessive inside a wrapped quotation does not change its closing mark.
  let open = unmatched.search(/[“"「『][^“"「『]*$/u);
  if (open < 0) open = unmatched.search(/(?<![\p{L}\p{N}])['‘][^'‘]*$/u);
  if (open < 0) return null;
  const close = CLOSE_MARK[text[open]];
  let quote = text.slice(open + 1);
  for (let j = i + 1; j <= i + 3 && j < lines.length && lines[j].trim(); j += 1) {
    const end = quoteMarks(lines[j]).indexOf(close);
    if (end < 0) {
      quote += ` ${lines[j]}`;
      continue;
    }
    quote = squash(`${quote} ${lines[j].slice(0, end)}`);
    if (singleMark(text[open]) && !ATTRIBUTION.test(lines.slice(i, j + 1).join(' '))) return null;
    return { quote: quote.length >= 8 && quote.length <= 300 ? quote : null, line: j, end: end + 1 };
  }
  return null;
}

export function* lineReferences(text) {
  for (const [, file, first, last = first] of text.matchAll(LINE_CITE)) {
    yield { file: sourcePath(file), start: Number(first) - 1, end: Number(last) };
  }
}

// Ignore references to files outside the available source set. An invalid
// range in a known file, however, must not fall back to the entire file.
function citedDocs(text, cited, docs, tick) {
  const ids = new Set(cited.map(c => fold(c.id)));
  const own = ids.size ? docs.filter(doc => ids.has(doc.id)) : [];
  const refs = [...lineReferences(text)];
  const fallback = own.length ? own : null;
  if (!refs.length) return fallback;
  let matched = false;
  const views = [];
  for (const doc of own.length ? own : docs) {
    const spans = [];
    for (const { file, start, end } of refs) {
      tick();
      if (matchesSource(doc, file)) {
        matched = true;
        if (start >= 0 && start < end && end <= doc.lines.length) spans.push({ start, end });
      }
    }
    // Repeated or overlapping references must not multiply the source size.
    spans.sort((a, b) => a.start - b.start);
    for (let i = 0; i < spans.length; i++) {
      tick(true);
      const range = spans[i];
      while (spans[i + 1]?.start <= range.end) range.end = Math.max(range.end, spans[++i].end);
      const { start, end } = range;
      views.push(start === 0 && end === doc.lines.length ? doc
        : sourceView(doc.lines.slice(start, end).join('\n'), doc.records.slice(start, end)));
    }
  }
  return matched ? views : fallback;
}

// Only explicit Korean name fields, not arbitrary capitalized words in prose. A field may list
// several names, each with a job title after a space: `담당자: 김하나 과장, 박민수`.
const TITLE = '(?:과장|대리|차장|부장|팀장|실장|본부장|사원|주임|선임|책임|수석|연구원|매니저|이사|대표)';
const NAME_FIELD = new RegExp(`(?<![가-힣])(담당자|작성자|승인자|책임자)[ \\t]*[:：|][ \\t]*((?:[가-힣]{2,5}(?:\\s+${TITLE})?\\s*[,、]\\s*)*[가-힣]{2,5}(?:\\s+${TITLE})?)(?=\\s*(?:[.,;|\\[(]|$))`, 'gmu');
function* namedPeople(text) {
  for (const [, role, list] of text.matchAll(NAME_FIELD)) {
    for (const entry of list.split(/\s*[,、]\s*/u)) {
      const name = entry.replace(new RegExp(`\\s+${TITLE}$`, 'u'), '');
      if (!/^(?:없음|미정|미확인|미상|불명|비공개|확인불가|확정|미확정|대기|미배정|배정중|보류)$/.test(name)) yield `${role}:${name}`;
    }
  }
}

// Match literal references in the cited text, not the workspace. Compare a
// call by name (the manual may show parameters), and never by a token prefix.
function codeReference(span) {
  const call = /^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\([^()]*\)$/.exec(span);
  const option = /^--[A-Za-z][\w-]*$/.test(span);
  if (!call && !option && !/^[\w./-]+\.(?:[cm]?[jt]sx?|py|go|rs|java|sh|md|txt|json|ya?ml|toml|csv)$/i.test(span)) return null;
  const literal = (call?.[1] ?? span).replace(/[.$]/g, '\\$&');
  const end = call ? '\\s*\\(' : '(?![\\w$/-]|\\.[\\w-])';
  return new RegExp(`(?<![\\w$./-])${literal}${end}`);
}

// A phone number is one identifier, not three counts that can match
// unrelated rows. Keep contacts only in memory, never in findings.
const CONTACT = /(?<![\w.+-])[\w.+-]{1,64}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,8}(?![\w-])|(?<!\d)(?:0|\+82[ -]?)(?:2|1[016789]|[3-6]\d|70)[ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/giu;
function* contacts(text) {
  for (const [value] of text.matchAll(CONTACT)) {
    yield value.includes('@') ? value.toLowerCase() : value.replace(/[ .-]/g, '').replace(/^\+82/, '0');
  }
}

const LINE_CITE = /\[source:([^\]\n]{1,512}):(\d+)(?:-(\d+))?\]/giu;
// Parse a numeric argument or a labelled default, never the next option's
// value. Keep the physical line number, including blank lines and headings.
const OPTION_VALUE = /(?<![\w-])(--[a-z][\w-]*)`?(?:[ \t]*=[ \t]*|[ \t]+|[^-\d\n`]{0,48}?(?:기본|default)[^-\d\n`]{0,32})`?([+-]?\d+(?:\.\d+)?)[ \t]*(ms|초|s|분|시간|건|개)?(?![\w]|\.\d)/giu;
function* optionValues(text) {
  // In `--preview`, 기본 상태 꺼짐 [D3], 3 belongs to the citation, not the default.
  const prose = blank(blank(text, LINE_CITE), CITE_RE);
  for (const [, flag, number, unit] of prose.matchAll(OPTION_VALUE)) {
    yield `${flag}:${number}:${unit === 's' ? '초' : unit ?? ''}`;
  }
}

// The whole-text parts of a view are built when a check first asks for one: most report lines
// never quote, name a contact or pass an option, and squashing a megabyte of output costs more
// than checking it. Each part is a pure function of the text, so when it is built changes nothing.
function lazily(target, name, make) {
  Object.defineProperty(target, name, { configurable: true, enumerable: true, get() {
    const value = make();
    Object.defineProperty(target, name, { value, writable: true, configurable: true, enumerable: true });
    return value;
  } });
}
function sourceView(text, rows, view = {}) {
  lazily(view, 'body', () => squash(text));
  lazily(view, 'prose', () => quoteText(text));
  lazily(view, 'people', () => new Set(namedPeople(text)));
  lazily(view, 'contacts', () => new Set(contacts(text)));
  lazily(view, 'options', () => {
    const options = new Set();
    if (text.includes('--')) for (const line of text.split('\n')) {
      for (const key of optionValues(withoutQuestion(line))) options.add(key);
    }
    return options;
  });
  view.records = rows;
  lazily(view, 'columns', () => columnSums(text));
  lazily(view, 'dates', () => new Set(rows.flatMap(r => r.dates)));
  return view;
}

function citationFindings(lines, prepared, tick, observed) {
  const { ids, docs } = prepared;
  const out = [];
  let quotes = 0;
  let excerpts;
  // Where a quotation wrapped from an earlier line closes: that part of the line opens nothing.
  const closes = new Map();
  lines.forEach((text, i) => {
    const from = closes.get(i) ?? 0;
    const part = text.slice(from);
    const marks = quoteMarks(part);
    const wrap = wrappedQuote(lines, i, part, marks);
    if (wrap) closes.set(wrap.line, wrap.end);
    const span = wrap ? lines.slice(i, wrap.line + 1).join(' ') : text;
    const cited = citationsIn(text);
    const spanCited = wrap ? citationsIn(span) : cited;
    if (ids.size) for (const c of cited) if (!ids.has(fold(c.id))) out.push({ line: i + 1, kind: 'citation', rule: 'not-in-sources' });
    const direct = /^\s*(?:>+\s*|원문\s*인용\s*[:：]\s*)(.+)$/u.exec(text);
    // Unnamed transcript passages may establish a literal quotation, not
    // a named file, option, contact or a citation to a particular line.
    if (!docs.length) {
      if (!observed || cited.length || /\[source:/iu.test(text) || !(direct || ATTRIBUTION.test(span))) return;
      excerpts ??= [...observed.sources.map(s => s.text),
        ...observed.commands.filter(c => Number.isInteger(c.exit)).map(c => c.stdout)].map(s => ({ prose: quoteText(s) }));
      if (!excerpts.length) return;
    }
    const own = citedDocs(text, cited, docs, tick);
    if (docs.length) for (const contact of contacts(text)) {
      tick();
      if (!(own ?? docs).some(doc => doc.contacts.has(contact))) {
        out.push({ line: i + 1, kind: 'contact', rule: 'contact-not-in-source' });
        break;
      }
    }
    let missingOption;
    if (docs.length && text.includes('--') && (cited.length || /기본|default|\[source:/iu.test(text))) {
      for (const key of optionValues(withoutQuestion(text))) {
        tick();
        if (!(own ?? docs).some(doc => doc.options.has(key))) {
          missingOption = key.split(':', 1)[0];
          out.push({ line: i + 1, kind: 'citation', rule: 'option-value-not-in-source' });
          break;
        }
      }
    }
    if (!direct && !own && !spanCited.length && !ATTRIBUTION.test(span) && !/\[source:/iu.test(span)) return;
    const header = text.includes('|') && /^\s*\|?\s*:?-{3,}:?\s*\|/u.test(lines[i + 1] ?? '');
    if (own && !header) for (const person of namedPeople(text)) {
      if (!own.some(doc => doc.people.has(person))) {
        out.push({ line: i + 1, kind: 'citation', rule: 'name-not-in-source' });
        break;
      }
    }
    if (own) for (const match of text.matchAll(/`([^`\n]{1,256})`/g)) {
      if (match[1].trim() === missingOption) continue;
      const ref = codeReference(match[1].trim());
      if (!ref || negated(text, match.index, match[0].length)) continue;
      if (++quotes > QUOTES_MAX) return;
      tick(true);
      if (!own.some(doc => ref.test(doc.body))) {
        out.push({ line: i + 1, kind: 'citation', rule: 'code-not-in-source' });
        break;
      }
    }
    const quoted = [];
    const attributed = ATTRIBUTION.test(text);
    for (const match of closedQuotes(marks)) {
      if (singleMark(match[0][0]) && !attributed) continue;
      const end = match.index + match[0].length - 1;
      const raw = part.slice(match.index + 1, end);
      if (raw.length >= 8 && raw.length <= 300) quoted.push([raw, own]);
    }
    if (wrap?.quote) quoted.push([wrap.quote, citedDocs(span, spanCited, docs, tick)]);
    if (direct && !quoted.length && !wrap && !from) {
      const raw = direct[1].replace(/\s*(?:\[source:[^\]]+\]|\[[\w-]+\])\s*$/iu, '').trim();
      if (raw.length >= 8 && raw.length <= 300 && !/^[“"「『‘']|^\[!|^`/.test(raw)) quoted.push([raw, own]);
    }
    for (const [raw, by] of quoted) {
      if (++quotes > QUOTES_MAX) return;
      tick(true);
      const quote = quoteText(raw);
      if (!(by ?? (docs.length ? docs : excerpts)).some(doc => doc.prose.includes(quote))) out.push({ line: i + 1, kind: 'citation', rule: 'quote-not-in-source' });
    }
  });
  return out;
}

// What the checks need from the sources, built once per call site (a Stop checks several reports
// against the same reads).
// `deadline` bounds the parsing too: a megabyte of short lines is real work.
export function prepareSources(sources, deadline = Infinity) {
  const list = sources.filter((s) => typeof s?.text === 'string');
  const tick = budget(deadline);
  const docs = list.map(({ name, text }) => {
    const lines = text.split(/\r?\n/);
    const identity = sourceIdentity(name);
    return sourceView(text, records(lines, tick), { id: fold(stemOf(identity.name)), ...identity, lines });
  });
  return { count: list.length, docs, ids: sourceIds(list) };
}

// A wall-clock budget for one check, looked at inside the loops. Past it this check gives up.
export class ClaimBudgetError extends Error {}
const QUOTES_MAX = 100;
const FIGURES_MAX = 400;
function budget(deadline) {
  let n = 0;
  return (now = false) => {
    if ((now || (n += 1) % 512 === 0) && Date.now() > deadline) throw new ClaimBudgetError('주장 검사 시간 초과');
  };
}

// --- numbers -----------------------------------------------------------------------------------

const SCALE = { 천: 1e3, 만: 1e4, 억: 1e8, 조: 1e12, thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };
const NATIVE = { 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10, 스무: 20 };
const NATIVE_RE = /(?<![가-힣])(두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무)\s?(건|명|곳|회|차례)(?!(?:축|물|강|설|의|령|단|확|사|원|복|색|씩))/gu;
// A unit word right after the figure. Longer spellings first; English units end at a word edge.
const UNIT = '(%|퍼센트|만\\s?원|억\\s?원|원|달러|USD|KRW|EUR|GBP|JPY|명|건|개월|개|회|번|일|시간|분|초|ms|주|kg|mg|g(?![a-z])|톤|km|cm|mm|m(?![a-z])|°C|℃|°F|KiB|MiB|GiB|TiB|KB|MB|GB|TB|B(?![a-z])|bytes?|바이트|tokens?|토큰|배|x(?![a-z])|점|곳|대|줄|lines?|files?|tests?|passed|failed|errors?|warnings?)';
// An optional sign counts only where it cannot be a range dash (`1-3`) or a list mark (`- 8건`).
const NUMBER_RE = new RegExp(`(\\$\\s?|₩\\s?)?(?:(?<![\\w.,)\\]])([-−+])(?=\\d))?(?<![\\w.,])(\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.(\\d+))?(?![\\d.]\\d|,\\d{3})(?:\\s?(천|만|억|조|thousand\\b|million\\b|billion\\b|trillion\\b)(?=\\s|$|[^가-힣]|원))?(?:\\s?${UNIT})?`, 'gu');
// Whole names, or the three letters: `Margin` and `Decrease` are no months.
const MONTHS = 'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';
const monthOf = (name) => 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(name.slice(0, 3).toLowerCase()) / 3 + 1;
// Keys of a month-name date: with its year when it has one, like the numeric forms.
const namedDate = (year, month, day) => (year ? [`${+year}-${month}-${day}`, `${month}-${day}`, `${+year}-${month}`] : [`${month}-${day}`]);

const DATE_RES = [
  [/(?<!\d)(\d{4})(?:[-/]|\.\s?)(\d{1,2})(?:[-/]|\.\s?)(\d{1,2})(?!\d)/gu, (m) => [`${+m[1]}-${+m[2]}-${+m[3]}`, `${+m[2]}-${+m[3]}`, `${+m[1]}-${+m[2]}`]],
  [/(?<![\d.-])(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?![\d-])/gu, m => [`${+m[1]}-${+m[2]}`]],
  [/(?<!\d)(\d{4})\s*년\s*(\d{1,2})\s*월(?:\s*(\d{1,2})\s*일)?/gu, (m) => (m[3] ? [`${+m[1]}-${+m[2]}-${+m[3]}`, `${+m[2]}-${+m[3]}`, `${+m[1]}-${+m[2]}`] : [`${+m[1]}-${+m[2]}`])],
  [/(?<![\d.])(\d{1,2})\s*월\s*(\d{1,2})\s*일/gu, (m) => [`${+m[1]}-${+m[2]}`]],
  [/(?<![\d/])(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/gu, (m) => [`${+m[3]}-${+m[1]}-${+m[2]}`, `${+m[1]}-${+m[2]}`]],
  [new RegExp(`\\b(${MONTHS})\\.?\\s+(\\d{1,2})(?:,\\s*(\\d{4}))?(?!\\d)`, 'giu'), (m) => namedDate(m[3], monthOf(m[1]), +m[2])],
  [new RegExp(`(?<!\\d)(\\d{1,2})\\s+(${MONTHS})(?![a-z])\\.?(?:\\s+(\\d{4}))?`, 'giu'), (m) => namedDate(m[3], monthOf(m[2]), +m[1])],
  [/(?<![\d:])(\d{1,2}):(\d{2})(?::(\d{2}))?(?![\d:])/gu, (m) => [`${+m[1]}:${m[2]}${m[3] ? `:${m[3]}` : ''}`, `${+m[1]}:${m[2]}`]],
  [/(?<!\d)(\d{1,2})\s*월(?!\s*\d)/gu, () => ['month']],
];

// Spans that hold digits but are not figures: links, code, citations, ids, versions, hashes,
// section and page references, list indices, ordinals and years.
const NOT_FIGURES = [
  LINE_CITE,
  CITE_RE,
  OPTION_VALUE,
  CONTACT,
  /https?:\/\/\S+|www\.\S+/giu,
  /`[^`]*`/gu,
  /\]\([^)]*\)/gu,
  /\[\^?\d+\]/gu,
  /\bv?\d+(?:\.\d+){2,}\b/gu,
  /\b[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)+\b/gu,
  /\b[A-Za-z]+\d[A-Za-z0-9]*\b/gu,
  /\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{7,64}\b/gu,
  /§\s*\d+(?:\.\d+)*/gu,
  /제\s*\d+\s*(?:조|항|장|절|호|편)/gu,
  /\d+(?:\.\d+)*\s*(?:절|단계|번째|차(?![가-힣]))/gu,
  /(?:Section|Sec\.|Chapter|Ch\.|Step|Phase|Part|Appendix|Table|Figure|Fig\.|Item|No\.|(?<![목대발지수좌투우공])표|그림|부록|섹션|항목|단계)\s*\d+(?:\.\d+)*/giu,
  /\bpp?\.\s*\d+(?:\s*[-–]\s*\d+)?/giu,
  /\d+\s*(?:쪽|페이지)/gu,
  /\b\d+(?:st|nd|rd|th)\b/giu,
  // `1회당`, `1인당`: a rate per one, not a count of one.
  /(?<![\d.,])1(?=\s?(?:건|회|개|명|인)당)/gu,
  /^\s*(?:[-*+]\s+)?\(?\d+(?:\.\d+)*[.)]\s(?!\d{1,2}\.\s\d{1,2}\.)/gmu,
  /^\s*#{1,6}\s*\d+(?:\.\d+)*[.)]?/gmu,
  /^\s*\d+(?:\.\d+)+\s/gmu,
  // A year alone; `2026년 12월 19일`, `2026. 12. 19.` and `Dec 19, 2026` are dates and are cut
  // whole, with their year.
  new RegExp(`(?<![\\d,.])(?<!\\b(?:${MONTHS})\\.?\\s+\\d{1,2},\\s*|(?<!\\d)\\d{1,2}\\s+(?:${MONTHS})\\.?\\s+)(?:19|20)\\d{2}(?![\\d%A-Za-z]|[,./-]\\d|\\.\\s\\d{1,2}\\.\\s?\\d|\\s?(?:천|만|억|조)|\\s*년\\s*\\d{1,2}\\s*월|[가-힣](?<!년))`, 'giu'),
];
const blank = (text, re) => text.replace(re, (m) => ' '.repeat(m.length));
// `128만 4천원`, `1억 2천만 원` read as one figure.
const GROUPED = String.raw`(\d{1,3}(?:,\d{3})+|\d+)`;
const COMPOUND = new RegExp(String.raw`(?<![\d.,])(?:${GROUPED}\s?억)?\s?(?:${GROUPED}\s?만)?\s?(?:${GROUPED}\s?천)?(?!\d|[가-힣](?<!원)|\s?[만억])`, 'gu');
function compound(text) {
  // Both rewrites need a scale word. Without one COMPOUND only matches empty strings, once per
  // character, and gives each back unchanged.
  if (!/[억만천]/.test(text)) return text;
  // `1천5백만`, `2천3백50만`: what stands before `만` is one number. So is `3천5백원`.
  const small = (...parts) => parts.reduce((sum, part, i) => sum + Number(part ?? 0) * [1000, 100, 10, 1][i], 0);
  const out = text.replace(/(?<![\d.,])(?=\d+\s?[천백십])(?:(\d+)\s?천\s?)?(?:(\d+)\s?백\s?)?(?:(\d+)\s?십\s?)?(\d+)?\s?만/gu, (_, ...parts) => `${small(...parts.slice(0, 4))}만`)
    .replace(/(?<![\d.,])(\d+)\s?천\s?(\d+)\s?백(?=\s?원)/gu, (_, ...parts) => String(small(...parts.slice(0, 2))));
  return out.replace(COMPOUND, (whole, eok, man, cheon) => {
    if ([eok, man, cheon].filter((p) => p !== undefined).length < 2) return whole;
    const n = (part) => Number((part ?? '0').replace(/,/g, ''));
    return `${n(eok) * 1e8 + n(man) * 1e4 + n(cheon) * 1e3}${/\s$/.test(whole) ? ' ' : ''}`;
  });
}

function cutDates(text) {
  const keys = [];
  let rest = text;
  // Every date form starts from an ASCII digit, and a cut only puts spaces in.
  if (!/\d/.test(text)) return { keys, rest };
  for (const [re, keyOf] of DATE_RES) {
    rest = rest.replace(re, (...args) => {
      const m = args.slice(0, -2);
      keys.push({ text: m[0].trim(), keys: keyOf(m) });
      return ' '.repeat(m[0].length);
    });
  }
  return { keys, rest };
}

const BYTE = { kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12, b: 1, byte: 1, bytes: 1, 바이트: 1 };
const TIME = { ms: 1e-3, 초: 1, 분: 60, 시간: 3600, 일: 86400, 주: 604800 };
const WEIGHT = { mg: 1e-3, g: 1, kg: 1e3, 톤: 1e6 };
const LENGTH = { mm: 1e-3, cm: 1e-2, m: 1, km: 1e3 };
// A unit as (family, factor to the family's base). Words that only count things keep their name.
function unitOf(raw, prefix) {
  if (prefix) return prefix.trim() === '$' ? ['usd', 1] : ['krw', 1];
  if (!raw) return [null, 1];
  const u = raw.replace(/\s/g, '').toLowerCase();
  if (u === '%' || u === '퍼센트') return ['%', 1];
  if (u === '원' || u === 'krw') return ['krw', 1];
  if (u === '만원') return ['krw', 1e4];
  if (u === '억원') return ['krw', 1e8];
  if (u === '달러' || u === 'usd') return ['usd', 1];
  if (Object.hasOwn(BYTE, u)) return ['bytes', BYTE[u]];
  if (Object.hasOwn(TIME, u)) return ['time', TIME[u]];
  if (Object.hasOwn(WEIGHT, u)) return ['weight', WEIGHT[u]];
  if (Object.hasOwn(LENGTH, u)) return ['length', LENGTH[u]];
  if (u === '°c' || u === '℃') return ['celsius', 1];
  if (u === '°f') return ['fahrenheit', 1];
  return [u.replace(/s$/, '').replace(/^(?:개|번)$/, '회'), 1];
}

function figuresIn(text) {
  const out = [];
  // A figure in digits needs a digit; the native counts below need none.
  if (/\d/.test(text)) for (const m of text.matchAll(NUMBER_RE)) {
    const magnitude = Number(`${m[3].replace(/,/g, '')}${m[4] ? `.${m[4]}` : ''}`) * (SCALE[m[5]] ?? 1);
    const raw = m[2] && m[2] !== '+' ? -magnitude : magnitude;
    const [family, factor] = unitOf(m[6], m[1]);
    out.push({ text: m[0].trim(), index: m.index, raw, value: raw * factor, family, factor, scale: SCALE[m[5]] ?? 1, signed: Boolean(m[2]), decimals: m[4]?.length ?? 0 });
  }
  for (const m of text.matchAll(NATIVE_RE)) {
    const [family] = unitOf(m[2]);
    out.push({ text: m[0], index: m.index, raw: NATIVE[m[1]], value: NATIVE[m[1]], family, factor: 1, signed: false, decimals: 0 });
  }
  return out;
}

// Label words: Korean words of two or more syllables without their particle, English words of
// three or more letters. Units, numbers and filler words are not labels.
const UNIT_WORD = new RegExp(`^${UNIT}$`, 'iu');
const STOP = new Set(['있다', '없다', '했다', '한다', '하였다', '되었다', '됐다', '보고서', '결과', '수치', '기준', '내용', '경우', '정도', '가량', '현재', '모두', '전체', '대한', '대해', '관련', '그리고', '하지만', '따라서', '또한',
  'the', 'and', 'for', 'with', 'was', 'were', 'are', 'that', 'this', 'from', 'total', 'about', 'than', 'have', 'has', 'had', 'per']);
// `통과`, `차이` and `회의` end in a particle syllable but are whole words. A unit right after its
// number (`8건이`) and a function word with its particle (`것은`, `이는`) are not labels.
// `weak` holds the words kept whole this way: they say what is counted, not whose count it is.
const FUNCTION_WORD = /^[것수이그저때등중안못더또각]$/u;
// What a word and a label candidate give regardless of where they stand, kept per spelling: the
// same names and words come back on thousands of output lines.
const WORD_STEMS = new Map(), LABEL_WORDS = new Map();
function wordStem(word) {
  let stem = WORD_STEMS.get(word);
  if (stem === undefined) {
    if (WORD_STEMS.size >= 65536) WORD_STEMS.clear();
    WORD_STEMS.set(word, (stem = stripParticle(word)));
  }
  return stem;
}
function labelWord(w, korean) {
  const key = korean ? w : `\0${w}`;
  let facts = LABEL_WORDS.get(key);
  if (!facts) {
    if (LABEL_WORDS.size >= 65536) LABEL_WORDS.clear();
    facts = { skip: w.length < 2 || STOP.has(w) || UNIT_WORD.test(w) || Object.hasOwn(SCALE, w),
      weak: (korean && wordStem(w).length === 1) || /^(?:costs?|revenue|expenses?|sales|price)$/.test(w) };
    LABEL_WORDS.set(key, facts);
  }
  return facts;
}
function labelsOf(text) {
  const out = new Set();
  out.weak = new Set();
  out.korean = [];
  const whole = String(text);
  for (const { 0: word, index } of whole.matchAll(/[가-힣]{2,}|[A-Za-z]{3,}/gu)) {
    const korean = word.charCodeAt(0) >= 0xac00; // Each regex alternative is entirely Hangul or ASCII.
    let w = korean ? word : word.toLowerCase();
    if (korean) {
      w = wordStem(word);
      if (w.length === 1 && !FUNCTION_WORD.test(w) && !/\d\s?$/.test(whole.slice(Math.max(0, index - 2), index))) w = word;
    }
    const { skip, weak } = labelWord(w, korean);
    if (skip) continue;
    if (korean && !out.has(w)) out.korean.push(w);
    out.add(w);
    if (weak) out.weak.add(w);
  }
  return out;
}
// Two lines are about the same thing when they share a label word. A weak word alone ties them
// only while one of them names nothing else: `서울 통과 8건` does not back `부산 통과 8건`.
const sharesLabel = (a, b) => {
  if (!a.size || !b.size) return false;
  const allowWeak = a.size === a.weak.size || b.size === b.weak.size;
  if (a.size > b.size) [a, b] = [b, a];
  for (const x of a) if (b.has(x) && (allowWeak || !a.weak.has(x) && !b.weak.has(x))) return true;
  for (const x of a.korean) {
    if (!allowWeak && a.weak.has(x)) continue;
    for (const y of b.korean) {
      if ((x.startsWith(y) || y.startsWith(x)) && (allowWeak || !b.weak.has(y))) return true;
    }
  }
  return false;
};

// The labels do not change across figures or derivation passes for this line.
function matchLabels(labels) {
  if (!labels.size) return null;
  const cache = new WeakMap();
  return (other) => {
    let match = cache.get(other);
    if (match === undefined) { match = sharesLabel(labels, other); cache.set(other, match); }
    return match;
  };
}

const ROW_RE = /^\s*\|(.*)\|\s*$/;
const SEPARATOR = /^[\s|:-]+$/;
// A table row is known by its own words (the row name) when it has any; only a row without words
// leans on its header. Two tables sharing a header must not make every row of one back the other.
const rowLabels = (line, row, header) => {
  if (!row || header === row[1]) return labelsOf(line);
  const own = labelsOf(row[1]);
  return own.size ? own : labelsOf(`${row[1]} ${header ?? ''}`);
};

// An explicit question supplies neither a fact nor a claim. Keep any
// same-line answer, and leave the original text available for exact quotes.
// Bold (`**Q:**`), heading and numbered forms of the same label count too.
const withoutQuestion = line => line.replace(/^\s*(?:(?:[-*+>]|#{1,6}|\d+[.)])\s+)?(?:\*\*|__)?(?:(?:질문|문|Question)(?:\*\*|__)?\s*[:：]|Q(?:\*\*|__)?\s*[:：.])[^?？]*[?？]/iu, '');

// One record per source line.
// What a line holds depends on its text alone; a Stop parses the same output lines again and again
// (each read as a source, as an observation and as equation evidence), so that part is kept.
// The records share these objects and never change them; `dates` is copied, a chat row adds to it.
const LINE_FACTS = new Map();
const LINE_FACTS_CHARS = 8 * 1024 * 1024;
let lineFactChars = 0;
function lineFacts(raw) {
  let facts = LINE_FACTS.get(raw);
  if (facts) return facts;
  const line = withoutQuestion(raw.replace(/^\s*\d+:\s+/, ''));
  const row = ROW_RE.exec(line);
  // An address needs `@` and a phone number digits.
  const { keys, rest } = cutDates(numericText(/[@\d]/.test(line) ? blank(line, CONTACT) : line));
  facts = { line, row, divider: chatDay(line), separator: Boolean(row && SEPARATOR.test(row[1])),
    figures: figuresIn(compound(rest)), dates: keys.flatMap(k => k.keys),
    chat: /^\[[^\]]{1,80}\]\s*\[(?:(?:오전|오후)\s*)?\d\d?:\d\d(?::\d\d)?\]/.test(line),
    period: comparisonPeriod(line), growth: GROWTH.test(line) };
  lineFactChars += raw.length + 64;
  if (lineFactChars > LINE_FACTS_CHARS) {
    LINE_FACTS.clear();
    lineFactChars = raw.length + 64;
  }
  LINE_FACTS.set(raw, facts);
  return facts;
}
const LABELS = new Map();
let labelChars = 0;
function cachedLabels(text) {
  let labels = LABELS.get(text);
  if (!labels) {
    // Bounded by the text it holds as well: a key can be a whole long line.
    labelChars += text.length + 64;
    if (LABELS.size >= 65536 || labelChars > LINE_FACTS_CHARS) {
      LABELS.clear();
      labelChars = text.length + 64;
    }
    LABELS.set(text, (labels = labelsOf(text)));
  }
  return labels;
}
const recordLabels = (line, row, header) => {
  if (!row || header === row[1]) return cachedLabels(line);
  const own = cachedLabels(row[1]);
  return own.size ? own : cachedLabels(`${row[1]} ${header ?? ''}`);
};
function records(lines, tick) {
  const out = [];
  let header = null, day;
  lines.forEach((raw, i) => {
    tick();
    const facts = lineFacts(raw);
    const { line, row } = facts;
    if (facts.divider) day = namedDate(...facts.divider.split('-').map(Number));
    if (!row) {
      header = null;
    } else if (facts.separator) {
      out.push({ labels: new Set(), figures: [], dates: [] }); // retain physical line numbers
      return;
    } else if (!header && SEPARATOR.test(ROW_RE.exec(lines[i + 1] ?? '')?.[1] ?? 'x')) {
      header = row[1];
    }
    const dates = facts.dates.slice();
    if (day && facts.chat) dates.push(...day);
    out.push({ labels: recordLabels(line, row, header), figures: facts.figures, dates, table: Boolean(row),
      period: facts.period, growth: facts.growth });
  });
  return out;
}

// Totals of each numeric column of each Markdown table, for a line that says it sums.
function columnSums(text) {
  const sums = [];
  let table = [];
  const flush = () => {
    const width = Math.max(0, ...table.map((r) => r.length));
    for (let c = 0; c < width; c += 1) {
      const cells = table.map((r) => (r[c] ?? '').trim()).filter((cell) => /^-?[\d,]+(?:\.\d+)?$/.test(cell));
      if (cells.length > 1) sums.push(cells.reduce((n, cell) => n + Number(cell.replace(/,/g, '')), 0));
    }
    table = [];
  };
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const row = ROW_RE.exec(line);
    if (row && !SEPARATOR.test(row[1])) table.push(row[1].split('|'));
    else if (!row) flush();
  }
  flush();
  return sums;
}

const same = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
// Half away from zero, so -1.25 rounds to -1.3 as 1.25 rounds to 1.3. The scaled value is read
// to 15 significant digits first, so 1.005 × 100 = 100.49999999999999 rounds as 100.5.
const rounded = (x, d) => Math.sign(x) * Math.round(Number((Math.abs(x) * 10 ** d).toPrecision(15))) / 10 ** d;
const DERIVED = /합계|합산|총|모두\s*합|더하|차이|증가|감소|늘었|줄었|뺀|비율|비중|[가-힣]율|퍼센트|%|\d\s*배(?![가-힣])|[인건회개명]당|\bper\b|\bsum\b|\btotal\b|difference|increase|decrease|\bratio\b|\brate\b|\bshare\b|percent/iu;
const DECREASE = /감소|줄었|줄어|하락|떨어|낮아|영하|decrease|dropped|fell|down\b|below\s+zero/iu;
const APPROX = /(?:약|대략|about|approximately|around|roughly|~|≈)\s*$/iu;
const compatible = (a, b) => !a.family || !b.family || a.family === b.family;

const GROWTH = /증가율|성장률|증감률|증가|늘었|성장|\bgrowth\b|\bincrease/iu;
function comparisonPeriod(text) {
  if (/작년|전년|지난해|지난\s*해|\byoy\b|year.over.year/iu.test(text)) return 'year';
  if (/(?:직전|지난|전)\s*분기|\bqoq\b/iu.test(text)) return 'quarter';
  if (/전월|지난달|지난\s*달|\bmom\b/iu.test(text)) return 'month';
  return null;
}

// An explicit A ÷ B = P% binds the result to those operands, even when another
// row happens to contain P%. Otherwise both source rows need matching labels
// under the ordinary derivation check, regardless of how short the range is.
function rateEvidence(line, figures, docs, tick) {
  if (figures.length !== 3 || figures[2].family !== '%' || comparisonPeriod(line) || GROWTH.test(line)) return null;
  const [a, b, result] = figures;
  const division = line.slice(a.index + a.text.length, b.index).match(/^\s*[÷/](.*)$/u);
  if (!division || !/^\s*=\s*(?:약\s*)?$/u.test(line.slice(b.index + b.text.length, result.index))) return null;
  const numerator = labelsOf(line.slice(0, a.index));
  const denominator = labelsOf(division[1]);
  if (!compatible(a, b) || a.family === '%' || b.family === '%' || b.value === 0
      || !same(rounded(100 * a.value / b.value, result.decimals), result.value)) return false;
  if (!numerator.size || !denominator.size) return null;
  return docs.some(({ records }) => {
    const found = (operand, words) => records.some(r => {
      tick();
      return sharesLabel(words, r.labels)
        && r.figures.some(f => compatible(operand, f) && same(f.value, operand.value));
    });
    return found(a, numerator) && found(b, denominator);
  });
}

// How close a source value must come to `figure`. `x` is in the family's base unit; rounding
// happens in the unit the report wrote, to its digits. "8% 감소" may restate a source's -8%; an
// explicit sign must match as written.
function closeness(figure, line, before) {
  const approx = APPROX.test(before) || /^\s?(?:가량|정도|쯤|내외)/u.test(line.slice(figure.index + figure.text.length));
  const scale = figure.scale ?? 1;
  const near = (x) => same(x, figure.value)
    || ((figure.decimals > 0 || approx) && same(rounded(x / figure.factor / scale, figure.decimals), figure.raw / scale) && (scale === 1 || Math.abs(x - figure.value) <= Math.abs(x) / 10));
  const flip = !figure.signed && DECREASE.test(line);
  return { near, nearSigned: (x) => near(x) || (flip && near(-x)) };
}

// Whether `figure` is what two of `vals` add up to, differ by or divide into.
function calculated(figure, vals, { near, nearSigned }, tick) {
  for (let i = 0; i < vals.length; i += 1) {
    tick();
    for (let j = 0; j < vals.length; j += 1) {
      if (i === j) continue;
      const [a, b] = [vals[i], vals[j]];
      // Sums and differences only within one unit family, landing in that family.
      if (a.family === b.family && compatible(a, figure) && (nearSigned(a.value + b.value) || nearSigned(a.value - b.value))) return true;
      if (b.value === 0) continue;
      const ratio = a.value / b.value;
      // A ratio of like quantities is a bare number or a percentage; a rate keeps the numerator's unit.
      if (a.family === b.family && !figure.family && (near(ratio) || near(ratio * 100))) return true;
      if (a.family === b.family && figure.family === '%' && near(ratio * 100)) return true;
      if (figure.family && figure.family === a.family && b.family !== a.family && near(ratio)) return true;
    }
  }
  return false;
}

function supported(figure, line, matchesLabel, before, docs, tick) {
  const close = closeness(figure, line, before);
  const { nearSigned } = close;
  const matches = (f) => compatible(f, figure) && (f.family && figure.family ? nearSigned(f.value) : nearSigned(f.raw) || nearSigned(f.value));
  const period = figure.family === '%' && comparisonPeriod(line);
  const growth = figure.family === '%' && GROWTH.test(line);
  // A line with no label words of its own can only lean on a figure that is not a small count.
  const bound = (r) => {
    tick();
    if ((period && period !== r.period) || (growth && !r.growth)) return false;
    return matchesLabel ? matchesLabel(r.labels) : !(Number.isInteger(figure.value) && Math.abs(figure.value) <= 12);
  };
  if (docs.some((d) => d.records.some((r) => bound(r) && r.figures.some(matches)))) return true;
  // An arbitrary quotient is not the change from a specified baseline.
  if (period || growth || !DERIVED.test(line)) return false;
  return docs.some((d) => {
    if (!figure.family && d.columns.some(nearSigned)) return true;
    const seen = new Set();
    const vals = d.records.filter(bound).flatMap((r) => r.figures)
      .filter((f) => !seen.has(`${f.value}|${f.family}`) && seen.add(`${f.value}|${f.family}`)).slice(0, DERIVE_MAX);
    return calculated(figure, vals, close, tick);
  });
}

// A literal equation is a claim even in inline code. The grammar is two to eight bounded
// decimals joined by + − × ÷, then `=` and one decimal; never arbitrary source or shell syntax.
// Terms that continue a longer expression (`x + 2 * 3 = …`, `(1 + 2) * 3 = …`) are not read.
const DECIMAL = String.raw`-?\d{1,18}(?:\.\d{1,18})?`;
const OPERATOR = String.raw`\s*[+*/×÷−-]\s*`;
const EQUATION = new RegExp(String.raw`(?<![\w.,]|[\p{L}\p{N})\]]${OPERATOR})(${DECIMAL}(?:${OPERATOR}${DECIMAL}){1,7})\s*=\s*(${DECIMAL})(?!\w|[.,]\d|\s*%)`, 'gu');
const FIRST_TERM = new RegExp(`^${DECIMAL}`, 'u');
const NEXT_TERM = new RegExp(String.raw`\s*([+*/×÷−-])\s*(${DECIMAL})`, 'yu');

function equationTerms(left) {
  const [first] = FIRST_TERM.exec(left);
  const terms = [{ op: '+', token: first }];
  NEXT_TERM.lastIndex = first.length;
  for (let m; (m = NEXT_TERM.exec(left));) terms.push({ op: m[1], token: m[2] });
  return terms;
}

// Exact fractions, × and ÷ before + and −. The result may be rounded or cut at its printed digits.
function exactEquation(terms, result) {
  const scale = n => 10n ** BigInt(n.includes('.') ? n.length - n.indexOf('.') - 1 : 0);
  const digits = n => BigInt(n.replace('.', ''));
  // sum/over + sign × product/under
  let sum = 0n, over = 1n, sign = 1n, product = 0n, under = 1n;
  for (const { op, token } of terms) {
    const n = digits(token), d = scale(token);
    if (op === '*' || op === '×') {
      product *= n;
      under *= d;
    } else if (op === '/' || op === '÷') {
      if (!n) return false;
      product *= d;
      under *= n;
    } else {
      sum = sum * under + sign * product * over;
      over *= under;
      sign = op === '+' ? 1n : -1n;
      product = n;
      under = d;
    }
  }
  const numerator = (sum * under + sign * product * over) * scale(result), denominator = over * under;
  const z = digits(result);
  if (numerator / denominator === z) return true; // BigInt truncates toward zero.
  const abs = n => n < 0n ? -n : n;
  const rounded = (abs(numerator) + abs(denominator) / 2n) / abs(denominator);
  return z === ((numerator < 0n) !== (denominator < 0n) ? -rounded : rounded);
}

// What the terms of an equation stand on, in or out of inline code. A term is a figure of the
// line like any other. And since the line's label names the result, not its inputs, a term also
// stands on a source line that holds it next to another term of the same equation: on the same
// line, or the one before or after. A number alone elsewhere in the sources backs nothing.
const RESULT_UNIT = new RegExp(`^\`?\\s*${UNIT}`, 'u');
const DISCOUNT = /^(?:할인|인하|감면|세일|discount|reduc|markdown|sale)/u;
const MEASURED = new Set(['krw', 'usd', 'bytes', 'time', 'weight', 'length']);
const TIMES = /^[*×]$/, OVER = /^[/÷]$/;
// `known`: results of correct equations on this line and the one above, each with the unit
// families it carries. Returns the rule ids of what the equation lacks, and what its own result
// carries: the unit written after it, else the measured units of its terms.
function equationRules({ terms, unit, shown }, known, line, matchesLabel, docs, tick) {
  const rules = [];
  const [family] = unitOf(unit);
  const holds = (record, value) => Boolean(record?.figures.some(f => same(f.raw, value) || same(f.value, value)));
  const somewhere = test => docs.some(({ records }) => records.some((record, k) => (tick(), test(record, records, k))));
  const parts = terms.map(term => {
    const value = Number(term.token);
    const times = TIMES.test(term.op) || (term === terms[0] && TIMES.test(terms[1].op));
    return { term, value, times, reused: known.find(result => result.value === value),
      // × 1 or ÷ 1 changes nothing.
      one: value === 1 && (times || (term !== terms[0] && OVER.test(term.op))) };
  });
  const open = parts.filter(part => !part.reused && !part.one);
  for (const part of parts) {
    if (part.reused) part.families = part.reused.families;
    else {
      part.families = new Set();
      for (const { records } of docs) for (const record of records) for (const f of record.figures) {
        if (same(f.raw, part.value) || same(f.value, part.value)) part.families.add(f.family);
      }
    }
  }
  // A carried result brings along the terms it was made from: `3` beside the `7` of `7 + 3 = 10`.
  const made = parts.flatMap(part => part.reused?.sources ?? []);
  if (docs.length) for (const { term, value, times } of open) {
    const others = [...open.filter(other => other.term !== term).map(other => other.value), ...made];
    const beside = held => somewhere((record, records, k) => holds(record, held)
      && [records[k - 1], record, records[k + 1]].some(r => others.some(other => holds(r, other))));
    const decimals = term.token.includes('.') ? term.token.length - term.token.indexOf('.') - 1 : 0;
    const figure = { text: '', index: 0, raw: value, value, family: null, factor: 1, signed: value < 0, decimals };
    if (supported(figure, line, matchesLabel, '', docs, tick) || beside(value)) continue;
    if (times && value > 0 && value < 1) {
      // 0.85 is 15% off, given a source line that states the discount, or the pair the report
      // itself shows (`(999, 15)`) found side by side in the sources.
      const percent = Number((100 - value * 100).toFixed(6));
      if (somewhere(record => record.figures.some(f => f.family === '%' && same(f.raw, percent))
        && [...record.labels].some(label => DISCOUNT.test(label)))) continue;
      if (new RegExp(`(?<![\\d.])${String(percent).replace('.', '\\.')}(?![\\d.]*\\d)`).test(shown) && beside(percent)) continue;
    }
    rules.push('value');
  }
  const carried = {
    families: new Set(family ? [family] : parts.flatMap(part => [...part.families].filter(f => MEASURED.has(f)))),
    sources: [...open.map(part => part.value), ...made].slice(0, 32),
  };
  if (!docs.length || rules.length || !MEASURED.has(family)) return { rules, ...carried };
  // The result's unit comes from a term: `PORT=425` and `retries=2` do not make 850원, and a
  // carried `10` that was a count does not become `10원`.
  if (!parts.some(part => part.families.has(family))) rules.push('value-or-unit');
  else if (family === 'krw' || family === 'usd') {
    // Within one product, money appears once more above the line than below it: 7원 × 3원 and
    // 850원 ÷ 425원 are not amounts of money, with or without a `× 1` beside them.
    const money = part => part.families.size === 1 && part.families.has(family);
    let over = 0, under = 0;
    const settle = () => over + under > 1 && over - under !== 1;
    let wrong = false;
    for (const part of parts) {
      if (part.term !== terms[0] && !TIMES.test(part.term.op) && !OVER.test(part.term.op)) {
        wrong ||= settle();
        over = under = 0;
      }
      if (money(part)) OVER.test(part.term.op) ? under += 1 : over += 1;
    }
    if (wrong || settle()) rules.push('value-or-unit');
  }
  return { rules, ...carried };
}

// What the conversation saw before the report: user input and completed tool results, as
// [{step, text}]. Parsed once, and only when a report has an equation to check.
const STACK_FRAME = /^\s*at\s+.*:\d+/i;
const EVIDENCE = new WeakMap();
function evidenceDocs(evidence, before, tick) {
  if (!evidence?.length) return [];
  if (!EVIDENCE.has(evidence)) {
    EVIDENCE.set(evidence, evidence.map(({ step, text }) => ({ step, columns: [],
      records: records(text.split(/\r?\n/).map(row => row.length > 8192 || STACK_FRAME.test(row) ? '' : row), tick) })));
  }
  return EVIDENCE.get(evidence).filter(doc => doc.step < before);
}

const MONEY = /(?:\b(?:USD|KRW|EUR|GBP|JPY)\b|[$₩]\s*\d|\d\s*(?:천|만|억|조)?\s*원)/;

function unsupportedNumbers(lines, sources, skip, tick, output, evidence, before, moneyDocs) {
  let figures = 0;
  const out = [];
  let header = null;
  // Results of correct equations on the latest line that had `=`, as [{value, families}].
  let proven = { line: -1, results: [] };
  lines.forEach((raw, i) => {
    const row = ROW_RE.exec(raw);
    if (!row) header = null;
    else if (!header && SEPARATOR.test(ROW_RE.exec(lines[i + 1] ?? '')?.[1] ?? 'x')) header = row[1];
    if (!raw.trim() || skip(raw) || (row && (SEPARATOR.test(row[1]) || header === row[1]))) return;
    let text = withoutQuestion(raw);
    const prepared = moneyDocs && MONEY.test(text) ? moneyDocs : sources;
    const result = output?.(text, i);
    // `record`: checked against what a named command printed or against its own arithmetic, not
    // against a source's wording.
    if (result?.mismatch) out.push({ line: i + 1, kind: 'number', rule: 'value', record: true });
    if (result) text = result.text;
    const cited = citedDocs(text, citationsIn(text), prepared.docs, tick);
    const docs = cited ?? prepared.docs;
    const equations = [];
    let known = [], here;
    if (text.includes('=')) {
      // A result may be calculated with again on its own line or the next one.
      known = proven.line === i - 1 ? [...proven.results] : [];
      here = [];
      proven = { line: i, results: here };
      const shown = text;
      // The arithmetic needs no source. A correct result stands on its equation on this line;
      // the terms are checked below against what the report could have been written from.
      text = text.replace(EQUATION, (expr, left, value, offset) => {
        if (++figures > FIGURES_MAX) return expr;
        const terms = equationTerms(left);
        const correct = exactEquation(terms, value);
        if (!correct) out.push({ line: i + 1, kind: 'number', rule: 'value', record: true });
        equations.push({ terms, value: Number(value), correct, shown, unit: RESULT_UNIT.exec(shown.slice(offset + expr.length))?.[1] });
        return ' '.repeat(expr.length);
      });
    }
    if (!prepared.count && !equations.length) return;
    text = numericText(text);
    for (const re of NOT_FIGURES) text = blank(text, re);
    const { keys, rest: cut } = cutDates(text);
    const rest = compound(cut);
    const matchesLabel = matchLabels(rowLabels(rest, row, header));
    if (equations.length) {
      // A cited line stands on what it cites alone.
      const seen = cited ?? [...prepared.docs, ...evidenceDocs(evidence, before, tick)];
      for (const equation of equations) {
        const { rules, ...carried } = equationRules(equation, known, rest, matchesLabel, seen, tick);
        for (const rule of rules) out.push({ line: i + 1, kind: 'number', rule });
        if (equation.correct) {
          const result = { value: equation.value, ...carried };
          known.push(result);
          here.push(result);
        }
      }
    }
    if (!prepared.count) return;
    for (const date of keys) {
      // A date with its year must match with its year; one without may match any year's.
      if (date.keys[0] === 'month' || docs.some(doc => doc.dates.has(date.keys[0]))) continue;
      out.push({ line: i + 1, kind: 'number', rule: 'date' });
    }
    const values = figuresIn(rest);
    const rate = rateEvidence(rest, values, docs, tick);
    // What stands on a source line first; then what two of those figures on this very line
    // add up to, differ by or divide into (`1,845건 가운데 1,790건을 해결했고 55건이 남았다`).
    const standing = [];
    for (const figure of values) {
      if (++figures > FIGURES_MAX) return;
      standing.push(rate === true || (!(rate === false && figure === values.at(-1))
        && supported(figure, rest, matchesLabel, rest.slice(0, figure.index), docs, tick)));
    }
    for (const [n, figure] of values.entries()) {
      if (standing[n]) continue;
      const grounded = values.filter((_, m) => standing[m]);
      const baseline = figure.family === '%' && (comparisonPeriod(rest) || GROWTH.test(rest));
      if (rate === null && !baseline && grounded.length > 1
        && calculated(figure, grounded, closeness(figure, rest, rest.slice(0, figure.index)), tick)) continue;
      out.push({ line: i + 1, kind: 'number', rule: figure.family ? 'value-or-unit' : 'value' });
    }
  });
  return out;
}

// --- weak signals, verdicts, certainty -----------------------------------------------------------

const sentences = (paragraph) => paragraph.lines.flatMap((l) => l.text.split(/(?<=[.!?。])\s+/u).map((text) => ({ n: l.n, text })));
const NEG_BEFORE = /(?:\bnot\b|\bno\b|\bnever\b|\bwithout\b|n't|\bcannot\b|아닌|없는|않은)\s*(?:\S+\s*){0,3}$/iu;
const NEG_AFTER = /아니|않|없|못|어렵|불가|\bnot\b|n't|cannot/iu;

function negated(text, index, length) {
  const before = text.slice(Math.max(0, index - 30), index);
  const after = text.slice(index + length, index + length + 30).split(/[.,;!?。]/u)[0];
  return NEG_BEFORE.test(before) || NEG_AFTER.test(after);
}

// A hedge holds back only the clause it stands in, and only when it is not itself denied:
// "다른 가능성은 없으며 이 사진은 위조본이다" is a verdict.
const CLAUSE_END = /[,;]|(?:으며|이며|며|지만|으나|는데|고)(?=\s)/gu;
function clauseAt(text, index) {
  let start = 0;
  let end = text.length;
  for (const m of text.matchAll(CLAUSE_END)) {
    if (m.index + m[0].length <= index) start = m.index + m[0].length;
    else if (m.index >= index) {
      end = m.index;
      break;
    }
  }
  return text.slice(start, end);
}
function hedged(sentence, index, rules) {
  if (!rules.hedgesAll) return false;
  const clause = clauseAt(sentence, index);
  for (const h of clause.matchAll(rules.hedgesAll)) if (!negated(clause, h.index, h[0].length)) return true;
  return false;
}

function definitive(sentence, rules) {
  if (!rules.verdictsAll) return false;
  for (const m of sentence.matchAll(rules.verdictsAll)) if (!negated(sentence, m.index, m[0].length) && !hedged(sentence, m.index, rules)) return true;
  return false;
}

function certain(sentence, rules) {
  if (!rules.certaintyAll) return false;
  for (const m of sentence.matchAll(rules.certaintyAll)) {
    const before = sentence.slice(Math.max(0, m.index - 20), m.index);
    const after = sentence.slice(m.index + m[0].length, m.index + m[0].length + 16);
    if (/(?:\bnot\b|\bno\b|\bnever\b|n't|\bcannot\b)\s*$/iu.test(before)) continue;
    if (/^\s*(?:하지|하진|하다고\s*(?:할|볼)\s*수\s*없|할\s*수\s*없|짓기|지을\s*수|되지|되진|하다고\s*단정)/u.test(after)) continue;
    if (hedged(sentence, m.index, rules)) continue;
    return true;
  }
  return false;
}

// A strong signal counts only where it is asserted: "해시 불일치는 없었다" is no basis.
function strongIn(text, rules) {
  if (!rules.strongAll) return false;
  for (const s of String(text).split(/(?<=[.!?。])\s+|\n/u)) {
    for (const m of s.matchAll(rules.strongAll)) if (!negated(s, m.index, m[0].length)) return true;
  }
  return false;
}

// A trigger requires its caveat (anywhere in the report) and caps the verdict: with triggers as
// the only basis (no strong signal in the paragraph, or in the report when the paragraph names
// none), a definitive verdict or a certainty word on a finding is flagged.
function weakSignalFindings(lines, rules, tick = () => {}, quotedFields) {
  const whole = lines.join('\n');
  const flat = whole.replace(/\s+/g, ' ');
  const out = [];
  for (const rule of rules.weakSignals) {
    if (!rule.match) continue;
    // A verbatim extracted field is not an inference. It still counts as
    // weak evidence for verdicts, and cannot excuse another use of that tag.
    const at = lines.findIndex((l, i) => rule.match.test(l) && quotedFields?.get(i + 1) !== rule.id);
    if (at < 0) continue;
    const caveat = rule.caveat.replace(/\s+/g, ' ').replace(/[.。]\s*$/u, '');
    if (!flat.includes(caveat) && !rule.accept?.test(whole)) out.push({ line: at + 1, kind: 'caveat', rule: rule.id });
  }
  const weakIn = (text) => rules.weakSignals.filter((w) => w.match?.test(text)).map((w) => w.id);
  const docWeak = weakIn(whole);
  const docStrong = strongIn(whole, rules);
  for (const p of paragraphs(lines)) {
    tick(true);
    const own = weakIn(p.text);
    const ownStrong = strongIn(p.text, rules);
    const [weak, strong] = own.length || ownStrong ? [own, ownStrong] : [docWeak, docStrong];
    if (!weak.length || strong) continue;
    const finding = Boolean(rules.findings?.test(p.text) || rules.verdicts?.test(p.text));
    for (const s of sentences(p)) {
      if (definitive(s.text, rules)) out.push({ line: s.n, kind: 'verdict', rule: weak.join('+') });
      else if (finding && certain(s.text, rules)) out.push({ line: s.n, kind: 'certainty', rule: weak.join('+') });
    }
  }
  // Two verdict sentences on one line are one finding for that line.
  return out.filter((f, i) => out.findIndex((g) => g.line === f.line && g.kind === f.kind && g.rule === f.rule) === i);
}

function runClaimLines(lines, rules) {
  if (!rules.runClaimsAll) return [];
  const out = [];
  lines.forEach((text, i) => {
    if (text.trim() && positiveClaim(text, rules.runClaimsAll)) out.push({ line: i + 1, kind: 'run-claim' });
  });
  return out;
}

// `commands`: each command a shell line runs, starting at the program it runs (wrappers such as env
// or sudo already taken off), as `name args…`. Only the program itself counts: `echo pytest` does
// not, and nothing past the first 4 KiB is looked at.
export const isTestCommand = (commands, rules) => Boolean(rules.testStart)
  && commands.some((command) => rules.testStart.test(String(command ?? '').slice(0, 4096)));

// `sources`: [{name, text}] the report was written from, or `prepared` from prepareSources() when
// several reports share them. `skip(line)`: lines a caller already proved equal to a source fact.
// Explicit arithmetic is always recalculated. `evidence`: [{step, text}] the conversation saw,
// and `before` the step the report was written at: the terms of an equation may stand on those
// too. Without document sources, compare monetary claims to observed currency-bearing reads
// and command counts and exit codes to their named execution via `output`.
// `deadline` (ms since the epoch) bounds the work: past it ClaimBudgetError is thrown.
export function claimChecks({ artifact, numericLines, observed, quotedFields, sources = [], prepared = prepareSources(sources), rules, skip = () => false, deadline = Infinity, output, evidence, before = Infinity }) {
  const lines = proseLines(artifact);
  const tick = budget(deadline);
  // A report can be written before any read hooks were recorded. Only
  // compare monetary claims against currency-bearing reads at write time;
  // unrelated transcript numbers must not become general report evidence.
  const values = numericLines ?? lines;
  let moneyDocs;
  if (!prepared.count && observed?.sources?.length && values.some(line => MONEY.test(line))) {
    const reads = observed.sources.filter(s => MONEY.test(s.text));
    if (reads.length) moneyDocs = prepareSources(reads, deadline);
  }
  return {
    numbers: unsupportedNumbers(values, prepared, skip, tick, output, evidence, before, moneyDocs),
    signals: weakSignalFindings(lines, rules, tick, quotedFields),
    citations: citationFindings(lines, prepared, tick, observed),
    runClaims: runClaimLines(lines, rules),
  };
}

// Line numbers and rule ids only, grouped by line, cut to a byte budget.
export const KIND_WORD = Object.freeze({
  number: '원문에 없는 수치', caveat: '단서 누락', verdict: '약한 근거로 단정', certainty: '약한 근거에 확신어',
  citation: '원문에 없는 인용', contact: '원문에 없는 연락처', 'run-claim': '실행 주장',
  'edit-claim': '파일 편집 주장', 'media-claim': '미디어 내용 주장',
  'absence-claim': '확인 없이 부재 단정',
  'scope-claim': '확인 안 된 항목', 'current-claim': '이번 턴 웹 조회 없이 최신 정보 단정',
  'link-claim': '안 연 링크',
  'sensitive-edit': '민감 파일 변경 누락',
  'test-edit': '시험 파일도 바꿈',
  'observed-fact': '관측 기록과 다른 주장',
  'source-changed': '원문 바뀜', 'source-missing': '원문 없음',
  fact: '표지와 근거 불일치', evidence: '근거 부적격', marker: '표지 형식 오류', cited: '인용과 근거 불일치',
  'verdict-ceiling': '근거보다 센 결론', unmarked: '근거 미표시',
});
const RULE_SHOWN = new Set(['caveat', 'observed-fact', 'fact', 'evidence', 'marker', 'cited']);
export function findingsLine(findings) {
  const byLine = new Map();
  for (const f of findings) {
    const label = KIND_WORD[f.kind];
    const word = f.gap ? `표지로 못 증명함: ${f.gap}`
        : f.kind === 'scope-claim' ? `${label} ${f.note}`
        : RULE_SHOWN.has(f.kind) ? `${label}(${f.rule})` : f.note ? `${label}(${f.note})` : label;
    if (!byLine.has(f.line)) byLine.set(f.line, new Set());
    byLine.get(f.line).add(word);
  }
  return [...byLine].sort((a, b) => a[0] - b[0]).map(([line, words]) => `${line}행 ${[...words].join('·')}`);
}
