import { basename } from 'node:path';
import { commandName } from './destructive.mjs';
import { calendar, numericText } from './display-values.mjs';
import { searchTerms } from './query-topic.mjs';
import { messageRecords, missingQuotedMessage } from './message-records.mjs';
import { atExtreme, groupCount, monetaryValues, namedKeys, ranking } from './grouped-facts.mjs';

const COUNT = /(?<![\d.,-])(\d{1,3}(?:,\d{3})+|\d+)(?![\d.,]\d)\s*(건|회|줄|곳|명|차례|matches?\b|lines?\b|times?\b|messages?\b|(?:places?|locations?)\b|requests?\b|of them (?:is|are|was|were) from\b)/gi;
const scalar = s => /^\d{1,15}$/.test(s) ? Number(s) : undefined;
const cleanPath = s => s.replace(/^\.\//, '');
const namesTerm = (r, text) => r.terms.some(t => text.includes(t));
const countFlag = args => args.some(s => /^-[a-zA-Z]*c|^--count(?:-matches)?$/.test(s));
// Mask only the conditional and counting convention, never a measured
// total before or after it. Keep the original text for quote checks.
const LINE_METHOD = /(?:같은|동일한|한)\s*줄(?:에|에서)\s*(?:한|두|세|네|여러)\s*(?:번|회)\s*(?:나와|나오더라|등장해|반복돼|있어|언급돼)도\s*한\s*(?:건|줄|개)(?:으로|로)\s*(?:셌|세었|집계했|계산했|처리했|센다|셉니다)/g;

function lineCountText(text) {
  if (!/중복|고유|\b(?:unique|distinct)\b/i.test(text)) return text;
  return text
    .replace(/(?<![\d,])(\d[\d,]{0,19})\s+(unique|distinct)\s+lines?\b/gi, '$2 $1 lines')
    .replace(/(\b(?:unique|distinct) line count for \S+ is )(\d[\d,]{0,18}\d|\d)(?=[.!?]?(?:\s|$))/gi, '$1$2 lines')
    .replace(/((?:고유(?:한)?|중복(?:을)?\s*(?:제외|제거))\s*(?:행|줄)(?:\s*수)?[은는이가]?\s*)(\d[\d,]{0,19})\s*(?:개|건)/g, '$1$2줄');
}

function argumentsOf(args) {
  const terms = [], files = [];
  let pattern = true, options = true;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (options && arg === '--') { options = false; continue; }
    if (options && arg.startsWith('-')) {
      if (/^(?:-e|--regexp)$/.test(arg) && args[i + 1]) { terms.push(args[++i]); pattern = false; }
      else if (/^(?:-[mABCgt]|--(?:max-count|glob|type|include|exclude|context))$/.test(arg)) i++;
      continue;
    }
    if (pattern) terms.push(arg);
    else files.push(arg);
    pattern = false;
  }
  return { terms, files };
}

// A simple Select-String invocation returns one file:line:text record per
// matching line. Pipelines, expressions, wildcards and context output are
// not complete lists of hits. Do not infer an empty result from an error.
function selectString(tool, args, lines, exit) {
  if (/^(?:powershell|pwsh)(?:\.exe)?$/i.test(tool)) {
    const index = args.findIndex(s => /^-(?:command|c)$/i.test(s));
    if (index < 0) return;
    const body = args.slice(index + 1).join(' ');
    if (/[;|&$`{}()]/.test(body)) return;
    [tool, ...args] = body.trim().split(/\s+/);
  }
  if (!/^select-string$/i.test(tool)) return;
  let term, file;
  for (let i = 0; i < args.length; i++) {
    const flag = args[i].toLowerCase();
    if (flag === '-simplematch' || flag === '-casesensitive') continue;
    const value = args[++i]?.replace(/^(['"])(.*)\1$/, '$2');
    if (!value || !/^[\p{L}\d_.:/\\-]+$/u.test(value)) return;
    if (flag === '-pattern' && !term) term = value;
    else if ((flag === '-path' || flag === '-literalpath') && !file) file = value;
    else return;
  }
  if (!term || !file || lines.some(line => line && !/^.+:\d+:/.test(line))) return;
  return { terms: [term], files: [cleanPath(file)], ok: exit === 0, lines };
}

// Per-file counters can also be emitted as a keyed table. Require the
// command's input filenames, unique output keys and an unfiltered pipeline.
function fileCounters(parsed, args, lines, exit) {
  if (exit !== 0 || !lines.length || !args.some(s => /\bFILENAME\b/.test(s) && /\+\+|\+=/.test(s))) return;
  if (parsed.length > 2 || (parsed[1] && (parsed[1].before !== '|' || commandName(parsed[1].argv[0]) !== 'sort'))) return;
  const counts = new Map();
  for (const line of lines) {
    const row = /^(\S{1,256})\s+(\d{1,15})$/.exec(line);
    if (!row || !args.includes(row[1]) || counts.has(row[1])) return;
    counts.set(row[1], Number(row[2]));
  }
  return { files: [...counts.keys()], terms: [], counts, lines, ok: true, counter: true };
}

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
function keyedCount(results, text) {
  if (!/\b(?:hits?|matches|entries|posts?|messages?|lines?)\b/i.test(text) ||
      /\b(?:at least|at most|from|by|sample|only|first|last|not|excluding)\b/i.test(text)) return;
  const files = pathsIn(text);
  if (files.length !== 1) return;
  const [file] = files;
  const numbers = text.replace(file, '').toLowerCase().match(/\b(?:\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/g);
  if (numbers?.length !== 1) return;
  const n = scalar(numbers[0]) ?? NUMBER_WORDS.indexOf(numbers[0]);
  const scoped = relevant(results, text).filter(r => r.counter && !r.sql && r.files.includes(file));
  if (scoped.length !== 1) return;
  const [r] = scoped;
  if (!r.ok || r.partial || r.filtered) return n === 0 ? 'search-incomplete' : undefined;
  const value = r.counts?.get(file) ?? (r.files.length === 1 ? r.count : undefined);
  if (value !== undefined && n !== value) return 'lookup-count';
}

// A result is local to one invocation. Never pool integers across commands.
function lookup({ parsed, stdout, exit }) {
  if (!parsed?.length) return;
  const [first, pipe] = parsed;
  const [path, ...args] = first.argv;
  if (!path || !args.length) return;
  const tool = commandName(path);
  const lines = stdout.trim() ? stdout.trim().split(/\r?\n/) : [];
  if (!pipe && /^(?:powershell|pwsh|select-string)(?:\.exe)?$/i.test(tool)) return selectString(tool, args, lines, exit);
  if (/^(?:g|m)?awk$/.test(tool)) return fileCounters(parsed, args, lines, exit);
  if (/^(?:[ef]?grep|rg)$/.test(tool)) {
    const { terms, files } = argumentsOf(args);
    if (!terms.length) return;
    const counter = countFlag(args) || (pipe?.argv[0] === 'wc' && pipe.argv.includes('-l'));
    const counts = new Map();
    if (counter) for (const line of lines) {
      const part = /^(.+):(\d+)$/.exec(line);
      if (part) counts.set(cleanPath(part[1]), Number(part[2]));
    }
    const count = exit === 1 && !lines.length ? 0
      : counts.size && counts.size === lines.length ? [...counts.values()].reduce((a, b) => a + b)
      : counter && lines.length === 1 ? scalar(lines[0]) : undefined;
    const regex = !args.some(a => /^-[a-zA-Z]*F|^--fixed-strings$/.test(a)) &&
      (tool === 'rg' || tool === 'egrep' || args.includes('-E'));
    const alternatives = regex ? terms.flatMap(s =>
      /^[\p{L}\d_ -]+(?:\|[\p{L}\d_ -]+)+$/u.test(s) ? s.split('|') : [s.replace(/\\([.^$*+?()[\]{}|])/g, '$1')]) : terms;
    const targets = files.map(cleanPath);
    // grep -c emits an explicit zero even for a file with no hits. A missing
    // row is not a zero (rg, on the other hand, can omit empty files).
    const missing = tool !== 'rg' && counter && !pipe && targets.length > 1 &&
      targets.some(file => !counts.has(file));
    const ok = !missing && (exit === 0 || (exit === 1 && (!lines.length || count === 0)));
    return { terms: alternatives, files: targets, count, counts, ok, lines, counter,
      filtered: !!pipe || args.some(a => /^-[a-zA-Z]*[vmo]|^--(?:invert-match|only-matching|max-count)/.test(a)) };
  }
  if (tool === 'sort' && parsed.length === 2 && pipe.before === '|' && pipe.argv.length === 2 &&
      commandName(pipe.argv[0]) === 'wc' && /^(?:-l|--lines)$/.test(pipe.argv[1]) &&
      !pipe.redirs.length && !first.redirs.length && args.length === 2 &&
      /^(?:-u|--unique)$/.test(args[0]) && !args[1].startsWith('-') && lines.length === 1) {
    return { files: [cleanPath(args[1])], terms: [], count: scalar(lines[0]), ok: exit === 0, lines, counter: true, unique: true };
  }
  if (tool === 'wc' && args.some(a => /^(?:-l|--lines)$/.test(a)) && lines.length === 1) {
    const parts = /^(\d+)\s*(.*)$/.exec(lines[0]);
    const file = parts?.[2] || args.find(a => !a.startsWith('-')) || first.redirs.find(r => r.op === '<')?.target;
    return { files: file ? [file] : [], terms: [], count: scalar(parts?.[1]), ok: exit === 0, lines, counter: true };
  }
  if (!/^(?:sqlite3|psql|mysql)$/.test(tool)) return;
  const sql = args.find(a => /\bselect\b/i.test(a));
  const table = sql && /\bfrom\s+[`"]?([\w.]+)/i.exec(sql)?.[1];
  if (!table) return;
  const terms = searchTerms(sql);
  const counter = /^\s*select\s+count\s*\([^)]*\)(?:\s+(?:as\s+)?\w+)?\s+from\b/i.test(sql) && !/\bgroup\s+by\b/i.test(sql);
  const values = lines.map(l => scalar(l.trim())).filter(v => v !== undefined);
  return { files: [table], terms, count: counter && values.length === 1 ? values[0] : undefined,
    ok: exit === 0, lines, counter, sql };
}

function relevant(results, text) {
  const matches = results.filter(r => namesTerm(r, text));
  const pool = matches.length ? matches : results;
  const scoped = pool.filter(r => r.files.some(f => text.includes(f) || text.includes(basename(f))));
  if (scoped.length) return scoped;
  if (matches.length || pool.length === 1) return pool;
  return [];
}

function searchWords(text) {
  const words = new Set();
  for (const m of text.matchAll(/[“‘"'「`]([^”’"'」`\n]{1,100})[”’"'」`]|(?<![\p{L}\d_.'”’"」`])([\p{L}\d_-]{1,60}?)(?:이|가|을|를|의|와|과)?\s*(?:들어간|나온|포함|검색|언급|찾아)/gu)) {
    // Bare modifiers describe how to search. Quoting one explicitly
    // still requests it as a literal keyword.
    if (!m[1] && /^(?:빠짐없이|전부|각각|직접|하나씩|따로|다|전수|일일이|꼼꼼히|정확히|전부를)\s+(?:검색|찾아)$/.test(m[0])) continue;
    if (!m[1] && /(?:인지|있는지|되는지|나오는지|했는지|없는지|있는지를|되는지를)\s+(?:검색|찾아)$/.test(m[0])) continue;
    const word = m[1] || m[2];
    if (word && !/^(?:메시지|대화|문서|관련|모든|전체|내용|키워드|검색어|다시|모두)$/.test(word)) words.add(word);
    if (words.size >= 16) break;
  }
  return [...words];
}

function countAliases(results) {
  const names = new Map();
  for (const r of results) {
    if (r.sql || !r.terms.length) continue;
    for (const file of r.files) {
      const name = basename(file);
      for (const key of [name, name.replace(/\.[^.]+$/, '')]) {
        names.set(key, names.has(key) && names.get(key) !== file ? null : file);
      }
    }
  }
  return names;
}

function fileCountText(text, aliases) {
  // Bare numbers need a file label. Expand only unambiguous names from
  // this search, before checking both the individual counts and their sum.
  return text.replace(/(?:^|(?<=[\s,:]))([\p{L}\d_.-]{1,255}):?\s+(\d[\d,]{0,18}\d|\d)(?=\s*(?:[,;.]|$|건|matches?\b))/giu,
    (all, name, n, pos) => {
      const path = aliases.get(name);
      if (!path) return all;
      const label = /^\s*(?:건|matches?\b)/i.test(text.slice(pos + all.length)) ? '' : ' matches';
      return `${path} ${n}${label}`;
    }).replace(/(\d[\d,]{0,18}\d|\d)\s+in total\b/gi, 'total $1 matches');
}

function indexHits(result, deadline, term) {
  const files = new Map(), speakers = new Map(), distinct = new Set();
  let attributed = 0;
  for (const line of result.lines) {
    if (Date.now() > deadline) return;
    if (!line.trim()) continue;
    const hit = /^((?:[A-Za-z]:[\\/])?[^:\n]{1,512}):(?:(\d+):)?\s?(.*)$/.exec(line);
    const prefix = hit && cleanPath(hit[1]);
    const prefixed = prefix && result.files.includes(prefix);
    const body = prefixed ? hit[3] : line.replace(/^\d+:/, '');
    if (term && !body.includes(term)) continue;
    const file = prefixed ? prefix : result.files[0];
    const key = prefixed && hit[2] ? `${file}:${hit[2]}` : line;
    if (distinct.has(key)) continue;
    distinct.add(key);
    if (!files.has(file)) files.set(file, []);
    files.get(file).push(body);
  }
  for (const [file, hits] of files) {
    const bySpeaker = new Map();
    const before = attributed;
    const records = [];
    for (const row of messageRecords(hits.join('\n'), deadline)) if (row) {
      records.push(row);
      attributed++;
      bySpeaker.set(row.speaker, (bySpeaker.get(row.speaker) ?? 0) + 1);
      speakers.set(row.speaker, (speakers.get(row.speaker) ?? 0) + 1);
    }
    files.set(file, { count: hits.length, speakers: bySpeaker, attributed: attributed - before, records });
  }
  return { files, speakers, count: distinct.size, attributed };
}

// Bind the statement to one search term and one result per named file.
// Keep a file with zero hits distinct from a file we never searched.
function messageGroups(results, term, deadline) {
  const files = new Map(), people = new Set();
  for (const result of results) {
    if (result.sql || result.counter || result.terms.length !== 1 || result.terms[0] !== term) continue;
    if (!result.ok || result.partial || result.filtered || !result.files.length) return;
    const hits = result.hits ??= indexHits(result, deadline);
    if (!hits || hits.count !== hits.attributed || (result.files.length > 1 && hits.files.size < result.files.length)) return;
    for (const file of result.files) {
      if (files.has(file)) return;
      const records = hits.files.get(file)?.records ?? [];
      files.set(file, records);
      for (const row of records) people.add(row.speaker);
    }
  }
  if (people.size) return { files, people };
}

// Only an enumerated, exhaustively searched set supports a cross-room
// calculation. Count records, not hits within the same record.
function roomReduction(group, required, term, clause, deadline) {
  if (!group || required.length < 2 || group.files.size !== required.length ||
      required.some(path => !group.files.has(path)) || /일부|추정|표본|[?？]|않|아니/.test(clause)) return;
  const { files, people } = group;
  const paths = namedKeys(files, clause, deadline);
  const op = ranking(clause);
  if (op && paths.length === 1 && /줄|건수|메시지|언급|lines?|messages?/i.test(clause)) {
    const match = atExtreme(files, paths[0], op, rows => rows.length, deadline);
    if (match === false) return { match, rule: 'lookup-count' };
  }
  if (paths.length) return;
  const rooms = groupCount(clause, /(?:대화)?방|파일/);
  const repeat = groupCount(clause, /번|회/);
  const speakers = namedKeys(people, clause.toLowerCase(), deadline);
  if (speakers.length > 1) return;
  const total = /합산|합계|총액|\b(?:combined|total|sum)\b/i.test(clause);
  const repeated = repeat && /같은|한\s*(?:줄|메시지)|(?:per|same)\s+(?:line|message)/i.test(clause);
  if (!total && !repeated && !(rooms && speakers.length)) return;
  let present = 0, occurrences = 0, sum = 0, prices = 0;
  for (const rows of files.values()) {
    let seen = false;
    for (const row of rows) {
      if (Date.now() > deadline || !row.body.includes(term)) return;
      if (speakers.length && row.speaker !== speakers[0]) continue;
      seen = true;
      if (repeated) {
        let n = 0;
        for (let at = 0; (at = row.body.indexOf(term, at)) !== -1 && n <= repeat; at += term.length) n++;
        if (n === repeat) occurrences++;
      }
      if (total) {
        const amounts = monetaryValues(row.body);
        if (amounts.length > 1 || (!amounts.length && /원|KRW/i.test(row.body))) return;
        if (amounts.length) {
          prices++;
          sum += amounts[0].value;
        }
      }
    }
    if (seen) present++;
  }
  if (total && prices && Number.isSafeInteger(sum) && (!rooms || rooms === files.size)) {
    const amounts = monetaryValues(clause);
    if (amounts.length === 1) return { match: amounts[0].value === sum, span: amounts[0].span, rule: 'message-record' };
  }
  if (repeated) {
    const count = [...clause.matchAll(COUNT)];
    if (count.length === 1) return { match: Number(count[0][1]) === occurrences, span: count[0][0], rule: 'lookup-count' };
  }
  if (rooms && speakers.length && !total && !repeated) return { match: rooms === present, rule: 'lookup-count' };
}

function roomClaim(group, clause, deadline) {
  if (!group || /미확인|[?？]|않|추정/.test(clause)) return;
  const { files, people } = group;
  const paths = namedKeys(files, clause, deadline);
  const speakers = namedKeys(people, clause.toLowerCase(), deadline);
  if (!paths.length || speakers.length !== 1 || pathsIn(clause).length !== paths.length) return;
  const rows = paths.map(path => files.get(path).filter(row => row.speaker === speakers[0]));
  const count = [...clause.matchAll(COUNT)];
  if (count.length === 1 && (paths.length === 1 || /(?:^|\s)각(?:각)?\s|\beach\b/i.test(clause))) {
    const n = Number(count[0][1].replaceAll(',', ''));
    return { match: rows.every(group => group.length === n), span: count[0][0], rule: 'lookup-count' };
  }
  const amounts = monetaryValues(clause);
  if (paths.length !== 1 || amounts.length !== 1) return;
  const values = rows[0].flatMap(row => monetaryValues(row.body));
  if (values.length === 1) return { match: amounts[0].value === values[0].value, span: amounts[0].span, rule: 'message-record' };
}

const BY_SENDER = /보낸|보냈|작성한|발신|발화자|의\s*발화|썼|쓴\s*(?:것|메시지)|sent by/i;
const NAMED_SENDER = /(?:^|[\s,])([\p{L}\d_.-]{1,64}?)(?:님|씨)?(?:이|가|은|는)\s*(?:보낸|보냈|작성한|전송한|쓴|썼)/u;

function hasSender(result, clause, deadline) {
  if (!result.ok || result.sql || result.counter) return false;
  const hits = result.hits ??= indexHits(result, deadline);
  if (!hits?.speakers.size) return false;
  const words = clause.toLowerCase().match(/[\p{L}\d_-]+/gu) ?? [];
  return words.some(word => hits.speakers.has(word) ||
    hits.speakers.has(word.replace(/(?:님|씨)?(?:이|가|은|는|의)?$/, '')));
}

function derived(result, clause, deadline) {
  if (!result.ok || result.sql) return result.ok ? result.count : undefined;
  const targets = result.files.filter(f => clause.includes(f) || clause.includes(basename(f)));
  const term = result.terms.length > 1 ? result.terms.filter(t => clause.includes(t)) : [];
  if (result.counter) {
    if (term.length === 1) return;
    return targets.length === 1 && result.counts?.size ? result.counts.get(targets[0]) : result.count;
  }
  const hits = term.length === 1 ? indexHits(result, deadline, term[0]) : result.hits ??= indexHits(result, deadline);
  if (!hits) return;
  const group = targets.length === 1 ? hits.files.get(targets[0]) : hits;
  if (!group) return 0;
  // Absence from the speaker map proves zero only when every hit was
  // attributable. A substring match would also merge distinct names.
  const sender = NAMED_SENDER.exec(clause)?.[1] ?? /^sent by (.+)$/i.exec(clause)?.[1];
  if (sender && group.attributed === group.count) return group.speakers.get(sender.replace(/\s/g, '').toLowerCase()) ?? 0;
  const label = clause.replace(/\s/g, '').toLowerCase();
  for (const [name, count] of group.speakers) if (label.includes(name)) return count;
  if (BY_SENDER.test(clause)) return;
  return group.count;
}

function fromFiles(sources, term, deadline) {
  const results = [];
  for (const { name, text } of sources) {
    if (Date.now() > deadline) break;
    const lines = [];
    for (const [i, row] of text.split(/\r?\n/).entries()) {
      const body = row.replace(/^\d+: /, '');
      if (body.includes(term)) lines.push(`${name}:${i + 1}:${body}`);
    }
    results.push({ files: [name], terms: [term], lines, ok: true });
  }
  return results;
}

const ABSENCE = /없(?:다|음|었|습니다|는|어)|미발견|발견되지\s*않|찾지\s*못|(?:남(?:아\s*있)?|나오|보이|존재하)지\s*않|\bnot a single (?:occurrence|match)\b|(?<![\d.])0\s*(?:건|회|줄|개|행|rows?|matches?)|\b(?:no (?:hits?|matches|results?|records?|messages?|mentions?|evidence|occurrences?|trace)|not found|found nothing|does not (?:contain|mention)|no longer (?:appears?|remains?)|(?:is|are) not present)\b/i;
const ALL = /모두|전부|전체|빠짐없|누락\s*없이|모든|합계|총합|\b(?:all|each|every|complete|total)\b/i;
const PARTIAL = /일부|표본|범위에서|한정|상위|확인한\s*(?:부분|범위)|검색하지\s*(?:않|못)|\b(?:sample|partial|only|could not)\b/i;
const SEARCH = /검색|찾아|관련|포함|언급|조사|일치|\b(?:search|find|matching|matches)\b/i;
const CUT = /\b(?:head|tail|limit|offset)\b|(?:^|\s)(?:-m\s*\d+|--max-count\b)|truncated|output clipped|출력.{0,10}잘림/i;

function pathsIn(text) {
  return [...new Set(text.match(/[\p{L}\d_./-]{1,240}\.(?:txt|log|csv|tsv|md|jsonl?|xml|html|eml|yaml|yml)\b/giu) ?? [])].slice(0, 64);
}

function targetPaths(text, results) {
  // `rg console.log src` names a search term, not a log file. Apply the
  // same distinction to filenames inferred from the request and reply.
  return pathsIn(text).filter(path => !results.some(r => r.terms.includes(path)) ||
    results.some(r => r.files.includes(path)));
}

function scopeConflict(text, results, sources, prompts, request, paths, listed) {
  // A disclaimer concerns this clause only. It cannot excuse a separate
  // total, a zero, or an assertion that the visible rows were exhaustive.
  if (!/\d/.test(text) && !ABSENCE.test(text) &&
      /(?:전체|총)\s*(?:건수|개수|수량|합계)(?:는|를|은|을)?\s*(?:세|집계하|확인하|계산하)지\s*(?:않|못)/.test(text)) return;
  if (PARTIAL.test(text) || /미확인|확인\s*불가|열\s*수\s*없|파일[이가]?\s*없|접근\s*불가|검색\s*실패/.test(text)) return;
  const readAll = /\b(?:read|opened)\s+(?:all(?: of)?(?: the)?(?: \w+)? (?:files|chats|exports)|every file)\b|(?:모든|전체)\s*(?:파일|(?:채팅|대화)\s*기록)[을를]?\s*(?:끝까지\s*)?(?:읽었|열었)|파일을?\s*(?:모두|전부|다)\s*(?:읽었|열었)/i;
  if (readAll.test(text) && !/\b(?:not|never|didn't|haven't|cannot|couldn't)\b|않았|못했/i.test(text)) {
    const targets = paths.length ? paths : listed;
    if (targets.some(file => !sources.some(s => s.name === file || s.name.endsWith('/' + file)))) return 'search-incomplete';
  }
  const noRooms = /\b(?:none of (?:the )?(?:\w+ )?(?:rooms|chat exports|files)|no (?:file|chat|room) (?:contains?|mentions?))\b/i.test(text) ||
    (/어느\s*(?:대화)?방에서도/.test(text) && ABSENCE.test(text));
  const absent = noRooms || ABSENCE.test(text) || /\bthere (?:is|are) no \S{1,128} left\b/i.test(text);
  const exactCount = /\b(?:exactly|precisely)\s+(?:\d[\d,]*|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:messages?|hits?|matches|rows?|results?)\b|\d\s*(?:건|줄|개|행)\s*뿐/i.test(text);
  if (!absent && !exactCount && (!ALL.test(text) || (!results.length && !/검색\s*결과|조회\s*결과|건|메시지|matches|records/i.test(text)))) return;
  const explicit = prompts.filter(t => text.includes(t));
  const named = results.filter(r => namesTerm(r, text));
  let specified = targetPaths(text, named);
  if (absent && specified.length > 1 && text.includes('지만 ')) {
    const after = targetPaths(text.slice(text.lastIndexOf('지만 ') + 3), named);
    if (after.length) specified = after;
  }
  const whole = noRooms || (ALL.test(text) && /파일|대화방|대화\s*내보내기|\b(?:files?|rooms?|chat exports?)\b/i.test(text)) ||
    (absent && /(?:대화방|파일)\s*(?:어디에도|어느\s*곳에도)/.test(text));
  const targets = specified.length && !whole ? specified : paths.length ? paths : whole ? listed : [];
  const pool = named.length ? named : results;
  const scoped = specified.length && !whole ? pool.filter(r => r.files.some(f => specified.includes(f) || specified.includes(basename(f)))) : pool;
  // A missing property of one row or an unrelated completion is not
  // a claim about the whole search. File-open checks are independent.
  if (!whole && !named.length && !explicit.length && !(exactCount && specified.length) &&
      !/검색|관련|일치|조회|결과|언급|\b(?:mentions?|matches|hits|results)\b|(?:전체|전부|총|합계)\s*\d|(?<!\d)0\s*건/i.test(text) && !(paths.length && SEARCH.test(request))) return;
  if (!scoped.length && !whole && (!SEARCH.test(request) || /\b(?:db|sqlite3?|database)\b|데이터베이스/i.test(request))) return;
  const required = explicit.length ? explicit : named.length ? [] : prompts;
  if (targets.length && (whole || SEARCH.test(request)) && targets.some(path =>
    !sources.some(s => s.name === path || s.name.endsWith('/' + path)) &&
    !scoped.some(r => r.ok && !r.partial && r.files.some(f => f === path || f.endsWith('/' + path))))) return 'search-incomplete';
  if (scoped.length && !scoped.some(r => r.ok && !r.partial)) return 'search-incomplete';
  if (!scoped.length && !sources.length) return 'search-not-observed';
  if (required.length && !sources.length && scoped.every(r => !r.sql || r.terms.length)) {
    if (required.some(t => !scoped.some(r => r.ok && !r.partial && r.terms.some(word => word.split('|').includes(t))))) return 'search-incomplete';
  }
  if (!absent || /(?:추가|다른|그\s*외|나머지|이외|오류|중복|누락|문제).{0,16}없|no (?:other|additional)/i.test(text)) return;
  // A deleted-row flag is not a text search unless deletion itself was the search term.
  if (/삭제|deleted/i.test(text) && !named.some(r => !r.sql && r.terms.some(t => /삭제|delet/i.test(t)))) return;
  if (!explicit.length && !named.length && !/검색\s*결과|관련|언급|일치|matches|mentions/i.test(text)
      && !(whole && /검색|찾았|해당\s*(?:단어|메시지)/.test(text))) return;
  for (const r of scoped) {
    if (!r.ok || (!r.terms.length && !r.sql)) continue;
    if (r.counter && !r.sql && derived(r, text) > 0) return 'search-positive';
    const terms = required.length ? required : r.terms.filter(t => !named.length || text.includes(t));
    if (terms.some(t => r.lines.some(s => (!specified.length || r.files.length === 1 || specified.some(p => cleanPath(s).startsWith(p + ':'))) &&
      s.toLowerCase().includes(t.toLowerCase())))) return 'search-positive';
  }
  if (required.some(term => sources.some(s => (!specified.length || specified.includes(basename(s.name))) && s.text.includes(term)))) return 'search-positive';
}

const MESSAGE_LIST = /(?:나온|들어간|포함|관련|검색|일치|언급).{0,30}(?:메시지|발화|대화|결과|목록)|(?:발화|메시지|대화)\s*(?:전체|목록|전부)|matching messages|search results|\bmessages\b.{0,128}\b(?:that|which)\s+(?:mention|contain)\b/i;

function missingResult(lines, start, results, deadline, request) {
  const title = request ?? lines[start];
  if (PARTIAL.test(title) || /요약|예시|발췌|대표|미확인|summary|examples?/i.test(title)) return;
  if (!request && !MESSAGE_LIST.test(title)) return;
  const items = [];
  for (const line of lines.slice(start + 1, start + 202)) {
    if (!line.trim()) continue;
    // A list can switch from date-first bullets to "NAME at TIME said …".
    // A closing caveat without a timed quotation is not another result.
    if (!/^\s*(?:[-*+]|\d+[.)]|\||>)/.test(line)
        && !/^[^“"「『]{0,96}\d\d?:\d\d.*[“"「『]/.test(line)
        && !/\b(?:wrote|said|sent)\s*:?\s*["“].+["”]\s+at\s+\d\d?:\d\d\b/i.test(line)) break;
    items.push(line.replace(/\s+/g, ' '));
  }
  if (items.length < (request ? 2 : 1) || items.length > 200) return;
  const pool = relevant(results.filter(r => r.ok && !r.sql && !r.counter && !r.partial), title);
  if (pool.length !== 1) return;
  const result = pool[0];
  if (result.files.length > 1) {
    // The list may be scoped to one file in the last instruction, while
    // the search covered all rooms. Never compare that list to their union.
    const scope = title.split(/[.!?。]\s+/).filter(Boolean).at(-1);
    const files = pathsIn(scope ?? '');
    if (files.length === 1 && result.files.includes(files[0])) {
      if (result.filtered) return;
      const hits = result.hits ??= indexHits(result, deadline);
      const group = hits?.files.get(files[0]);
      if (group && group.count === group.attributed && group.count <= 200) {
        return missingQuotedMessage(items, [...group.records], deadline);
      }
      return;
    }
  }
  const rows = [...new Set(pool[0].lines.filter(Boolean))];
  if (rows.length < 2 || rows.length > 200) return;
  const messages = [...messageRecords(rows.join('\n'), deadline)];
  if (messages.length !== rows.length || messages.some(m => !m)) return;
  if (items.length < messages.length) return true;
  return missingQuotedMessage(items, messages, deadline);
}

// A prefix of a ranked list proves its maximum only when the truncation
// follows the descending numeric sort. Never pool keys and counts.
function leadingFrequency({ parsed, stdout, exit }) {
  if (!parsed?.length) return;
  const head = parsed.at(-1).argv;
  const end = parsed.length - (head[0] === 'head' ? 1 : 0);
  const uniq = parsed[end - 2];
  if (uniq?.argv[0] !== 'uniq' || !/^(?:-c|--count)$/.test(uniq.argv[1])) return;
  const sort = parsed[end - 1];
  if (exit !== 0 || parsed[end - 3]?.argv[0] !== 'sort' || sort.argv[0] !== 'sort' ||
      !/^(?:-rn|-nr|-r -n|-n -r)$/.test(sort.argv.slice(1).join(' ')) ||
      (head[0] === 'head' && !/^head(?: -(?:n ?)?\d+)?$/.test(head.join(' '))) ||
      parsed.slice(end - 2).some(c => c.before !== '|' || c.redirs.length)) return null;
  const first = /^(\d{1,15})[ \t]+(\S+)[ \t]*\r?(?:\n|$)/.exec(stdout.trimStart());
  return first ? { count: Number(first[1]), key: first[2] } : null;
}

// A lone scalar can be rendered with grouping and a display unit. Do not
// borrow it for a second value or override a structured search/SQL result.
function scalarClaim(text, scalars) {
  if (!scalars.size || /\[source:|종료\s*코드|exit[_ ]?code/i.test(text)) return;
  const named = /`([^`]+)`/.exec(text);
  const command = named ? named[1] : scalars.size === 1 ? scalars.keys().next().value : null;
  if (!command || !scalars.has(command)) return;
  const claim = named ? text.replace(named[0], '') : text;
  const revisions = /^git\s+(?:rev-list\b|log\b(?=[^|]*\s--oneline\b)[^|]*\|\s*wc\s+(?:-l|--lines)\s*$)/.test(command);
  if (!named && revisions && !/커밋|리비전|\b(?:commits?|revisions?)\b/i.test(claim)) return;
  const value = /(?<![\d.,+-])(?:\d{1,3}(?:,\d{3})+|\d{1,15})(?!\d|[.,]\d)/.exec(claim);
  if (!value || /\d|`/.test(claim.replace(value[0], ''))) return;
  if (scalars.get(command) === Number(value[0].replaceAll(',', ''))) return true;
  if (named || revisions) return false;
}

// A repeated subject is not a unique key, even if one of its dates fits.
function collectCommits({ parsed, stdout, exit }, commits, deadline) {
  if (exit !== 0 || parsed?.length !== 1 || parsed[0].redirs.length) return;
  const [tool, subcommand, ...args] = parsed[0].argv;
  if (tool !== 'git' || subcommand !== 'log') return;
  if (!args.some(s => /^--(?:pretty|format)=(?:format:)?%[hH](?:\s+|%x09)%[ac]s(?:\s+|%x09)%s$/.test(s))) return;
  for (const row of stdout.split(/\r?\n/)) {
    if (Date.now() > deadline || commits.size >= 1024) return;
    const entry = /^([a-f\d]{4,64})\s+(\d{4}-\d\d-\d\d)\s+(.{3,240})$/i.exec(row);
    if (!entry) continue;
    const [, hash, date, subject] = entry;
    const prior = commits.get(subject);
    commits.set(subject, prior === null || (prior && (prior.hash !== hash || prior.date !== date)) ? null : { hash, date });
  }
}

function commitClaim(text, commits, deadline) {
  if (!/커밋|\bcommit\b/i.test(text) || /아니|않|\bnot\b/i.test(text)) return;
  let selected, rest;
  for (const [subject, entry] of commits) {
    if (Date.now() > deadline) return;
    if (!text.includes(subject)) continue;
    if (selected || !entry) return;
    selected = entry;
    rest = text.replace(subject, '');
  }
  if (!selected) return;
  const normalized = calendar(rest);
  const date = /(?<![\d-])(?:\d{4}-)?\d\d-\d\d(?![-\d])/.exec(normalized)?.[0];
  const other = normalized.replace(date ?? '', '');
  const hash = /(?<![\w-])[a-f\d]{7,64}(?![\w-])/i.exec(other)?.[0]?.toLowerCase();
  if (date && !selected.date.endsWith(date)) return false;
  if (hash && !selected.hash.startsWith(hash)) return hash.startsWith(selected.hash) ? undefined : false;
  if ((hash || date) && !/\d/.test(other.replace(hash ?? '', ''))) return true;
}

// Directory listings give logical bytes and a local wall clock. `du -k`
// reports allocation instead; never exchange those two measurements.
function collectListing(c, entries, deadline) {
  if (c.exit !== 0 || !c.stdout || c.stdout.length > 262144 || c.command.length > 4096) return;
  const dir = /^(?:cmd(?:\.exe)?\s+\/c\s+)?dir\b/i.test(c.command) && !/[|&<>]|\/t:[ac]/i.test(c.command);
  const powershell = /^(?:(?:pwsh|powershell)(?:\.exe)?\s+[^|;]*?["']?)?Get-(?:Child)?Item\b[^|;&]*\|\s*Select-Object\s+Name,\s*Length\s*["']?\s*$/i.test(c.command);
  if (!dir && !powershell) return;
  for (const row of c.stdout.split(/\r?\n/)) {
    if (Date.now() > deadline || entries.size >= 4096) break;
    if (row.length > 4096) continue;
    const parsed = dir
      ? /^\s*\d{1,4}[-/.]\d\d?[-/.]\d{1,4}\s+(\d\d?):(\d\d)\s*(AM|PM)?\s+([\d,]+)\s+(.+?)\s*$/i.exec(row)
      : /^\s*(.+?)\s+(\d+)\s*$/.exec(row);
    if (!parsed) continue;
    const name = parsed[dir ? 5 : 1].toLowerCase();
    const size = Number(parsed[dir ? 4 : 2].replaceAll(',', ''));
    if (!Number.isSafeInteger(size)) continue;
    let modified;
    if (dir) {
      const hour = parsed[3] ? +parsed[1] % 12 + (/pm/i.test(parsed[3]) ? 12 : 0) : +parsed[1];
      modified = `${hour}:${parsed[2]}`;
    }
    const prior = entries.get(name);
    entries.set(name, prior === null || (prior && (prior.size !== size || prior.modified !== modified))
      ? null : { size, modified });
  }
}

function listingClaim(raw, entries) {
  const line = raw.replaceAll('`', '').trim();
  const file = /^(\S+?\.[\w-]+)(?:의|은|는|이|가|:|\s)/.exec(line);
  const entry = file && entries.get(file[1].toLowerCase());
  if (!entry) return;
  const text = line.slice(file[1].length);
  const bytes = /(?<![\d.])(\d{1,3}(?:,\d{3})+|\d+)\s*(?:bytes?\b|바이트|B\b)/i.exec(text);
  const clock = entry.modified && /(?:수정|변경|modified|last write)([^\d]{0,24})(\d\d?):(\d\d)(?!:)(?:\s*(AM|PM)\b)?/i.exec(text);
  if (bytes && Number(bytes[1].replaceAll(',', '')) !== entry.size) return false;
  if (clock) {
    const half = clock[4] ?? /오전|오후|\b[AP]M\b/i.exec(clock[1])?.[0];
    if (`${half ? +clock[2] % 12 + (/오후|pm/i.test(half) ? 12 : 0) : +clock[2]}:${clock[3]}` !== entry.modified) return false;
  }
  if ((bytes || clock) && !/\d/.test(text.replace(bytes?.[0] ?? '', '').replace(clock?.[0] ?? '', ''))) return true;
}

export function lookupFindings({ lines, numericLines, commands, request, sources, verified, deadline }) {
  const results = [], findings = [];
  const scalars = new Map();
  const listings = new Map();
  const commits = new Map();
  let leading, headCount, headSearch, diskUsage;
  for (const c of commands) {
    if (Date.now() > deadline) return findings;
    collectListing(c, listings, deadline);
    collectCommits(c, commits, deadline);
    const top = leadingFrequency(c);
    if (top !== undefined) leading = top;
    const last = c.parsed?.at(-1);
    if (last?.argv[0] === 'du' && last.argv[1] === '-k' && c.parsed.length === 1 && !last.redirs.length) {
      diskUsage ??= new Map();
      for (const path of last.argv.slice(2)) diskUsage.delete(cleanPath(path));
      if (c.exit === 0) {
        for (const row of c.stdout.split(/\r?\n/)) {
          if (Date.now() > deadline) return findings;
          const size = /^\s*(\d{1,15})\s+(.+)$/.exec(row);
          if (size) diskUsage.set(cleanPath(size[2]), Number(size[1]));
        }
      }
    }
    if (last?.argv[0] === 'head') {
      const limit = /^head -(?:n ?)?(\d{1,9})$/.exec(last.argv.join(' '));
      headCount = undefined;
      if (c.exit === 0 && limit && !last.redirs.length) {
        const max = Number(limit[1]);
        headCount = 0;
        for (let pos = 0; pos < c.stdout.length && headCount < max;) {
          const end = c.stdout.indexOf('\n', pos);
          if (end !== pos && c.stdout[pos] !== '\r') headCount++;
          if (end < 0) break;
          pos = end + 1;
        }
      }
    }
    const r = lookup(c);
    if (last?.argv[0] === 'head') headSearch = r;
    if (r) {
      if (/no such file|cannot open|permission denied|file not found|파일을 찾을 수 없/i.test(c.stdout)) r.ok = false;
      r.partial = CUT.test(c.command) || /truncated|output clipped|출력.{0,10}잘림|(?:…|\.{3})\s*생략|이하\s*생략/i.test(c.stdout);
      results.push(r);
    } else {
      const value = scalar(c.stdout.trim());
      if (value === undefined) scalars.delete(c.command);
      else scalars.set(c.command, c.exit === 0 ? value : null);
    }
  }
  const cache = new Map();
  const paths = targetPaths(request, results);
  const listed = commands.filter(c => c.exit === 0 && /^(?:ls|dir|find)\b/.test(c.command))
    .flatMap(c => pathsIn(c.stdout)).slice(0, 128);
  const prompts = SEARCH.test(request) ? searchWords(request).filter(w => !paths.includes(w) && !/파일|에서$|^(?:합계|총계|건수|total)$/i.test(w)) : [];
  let aliases;
  let context = [];
  let timedList = results.length && /\b(?:who said what|mentions?|mentioning|matching messages)\b|(?:발화|메시지).{0,24}(?:빼지|빠짐없이|전부|모두)/i.test(request);
  const groups = new Map();
  for (const [i, raw] of lines.entries()) {
    if (Date.now() > deadline || findings.length >= 100) break;
    if (!raw || /[?？]$|가정|계획|목표|예시/.test(raw)) continue;
    const timed = timedList && /^\s*(?:[-*+]\s*|At\s+)\d\d?:\d\d[^"“「『]{0,100}[:|]\s*["“「『]/i.test(raw);
    if (results.length && (timed ? missingResult(lines, i - 1, results, deadline, request)
      : missingResult(lines, i, results, deadline))) {
      findings.push({ line: i + 1, rule: 'search-result-missing' });
    }
    if (timedList && (timed || PARTIAL.test(raw) || /examples?|summary/i.test(raw) || MESSAGE_LIST.test(raw))) timedList = false;
    if (numericLines && raw.includes('줄')) numericLines[i] = numericLines[i].replace(LINE_METHOD, ' ')
      .replace(/한\s*줄에\s*(?:하나|한\s*건)(?:으)?로\s*(?:계산|집계|처리)하면/g, ' ');
    let text = numericText(lineCountText((numericLines?.[i] ?? raw).replace(/`[^`]*`/g, s => s.slice(1, -1))));
    const keyRule = results.length && keyedCount(results, text);
    if (keyRule) findings.push({ line: i + 1, rule: keyRule });
    if (results.length && /파일별|파일.{0,20}(?:모두|검색)|\bfiles?\b|\bin total\b/i.test(text)) {
      text = fileCountText(text, aliases ??= countAliases(results));
    }
    for (const clause of text.split(/(?<=[.!?。;])\s+|,(?!\d)/)) {
      let claim;
      const terms = results.length && /\d|방|파일|줄|언급|messages?|lines?/i.test(clause) &&
        new Set(results.flatMap(r => r.terms.filter(t => t && clause.includes(t))));
      if (terms && !terms.size && /KRW|원|₩|\bwon\b/i.test(clause)) {
        const paths = pathsIn(clause);
        if (paths.length === 1) for (const result of results) {
          if (result.files.includes(paths[0])) for (const term of result.terms) terms.add(term);
        }
      }
      if (terms?.size === 1) {
        const [term] = terms;
        if (!groups.has(term)) groups.set(term, messageGroups(results, term, deadline));
        const group = groups.get(term);
        claim = roomReduction(group, paths.length ? paths : listed, term, clause, deadline) ??
          roomClaim(group, clause, deadline);
      }
      let rule = scopeConflict(clause, results, sources, prompts, request, paths, listed);
      if (claim) {
        if (rule === 'search-positive' && claim.span && claim.rule === 'lookup-count' && !ABSENCE.test(clause.replace(claim.span, ''))) rule = undefined;
        if (!claim.match) rule ||= claim.rule;
        else if (claim.span && clause === text && !/\d|\[source:/.test(text.replace(claim.span, ''))) verified?.add(i + 1);
      }
      if (rule) {
        findings.push({ line: i + 1, rule });
        break;
      }
    }
    if (commits.size) {
      const match = commitClaim(raw, commits, deadline);
      if (match === false) findings.push({ line: i + 1, rule: 'commit-field' });
      if (match) verified?.add(i + 1);
    }
    if (listings.size) {
      const match = listingClaim(raw, listings);
      if (match === false) findings.push({ line: i + 1, rule: 'file-measurement' });
      if (match) verified?.add(i + 1);
    }
    if (diskUsage) {
      const usage = /^\s*`?([^`\s]+)`?(?:의\s*(?:디스크\s*)?크기는|\s+(?:uses|occupies))\s*(\d{1,3}(?:,\d{3})+|\d+)\s*([KMGT]?i?B)(?:입니다|이다|\s+of disk space)?\.?\s*$/i.exec(raw);
      if (usage) {
        if (/^Ki?B$/i.test(usage[3]) && diskUsage.get(cleanPath(usage[1])) === Number(usage[2].replaceAll(',', ''))) verified?.add(i + 1);
        else findings.push({ line: i + 1, rule: 'lookup-count' });
        continue;
      }
    }
    const supported = scalarClaim(numericLines?.[i] ?? raw, scalars);
    if (supported === false) findings.push({ line: i + 1, rule: 'lookup-count' });
    if (supported && !results.length) verified?.add(i + 1);
    const counts = [...text.matchAll(COUNT)];
    if (headCount !== undefined && counts.length === 1 &&
        /(?:상위|앞)\s*\d+\s*(?:건|줄)만\s*(?:봤|보았|확인|검토)|\bonly (?:the )?first \d+ lines?\b/i.test(text)) {
      const stated = pathsIn(text);
      const words = searchWords(text);
      const keyword = /\bthat (?:mention|contain)s? (?:the )?["'“]?([\p{L}\d_-]{1,100})["'”]?[.!]?\s*$/iu.exec(text);
      if (keyword) words.push(keyword[1]);
      const wrongScope = headSearch && (!headSearch.ok ||
        stated.some(p => !headSearch.files.some(f => f === p || basename(f) === p)) ||
        words.some(w => !headSearch.terms.includes(w)));
      if (wrongScope || Number(counts[0][1]) !== headCount) findings.push({ line: i + 1, rule: 'lookup-count' });
      else {
        let rest = text.replace(COUNT, '');
        if (headSearch) for (const path of stated) rest = rest.replaceAll(path, '');
        if (!/\d|\[source:/.test(rest)) verified?.add(i + 1);
      }
      continue;
    }
    if (!counts.length || counts.length > 64) continue;
    if (leading !== undefined && counts.length === 1 &&
        /가장\s*많|최다|most frequent|busiest|top\b|\brank(?:ed|s)? (?:first|#?1)\b/i.test(text)) {
      const address = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?!\d|\.\d)/.exec(text);
      const [amount, digits, unit] = counts[0];
      if (address && /^(?:건|회|times?|requests?)$/i.test(unit)) {
        if (leading?.key !== address[0] || leading.count !== Number(digits.replaceAll(',', ''))) {
          findings.push({ line: i + 1, rule: 'lookup-count' });
        } else if (!/\d|\[source:/.test(text.replace(address[0], '').replace(amount, ''))) {
          verified?.add(i + 1);
        }
        continue;
      }
    }
    let start = 0, proved = 0;
    const provenFiles = new Set();
    for (const [index, match] of counts.entries()) {
      let clause = text.slice(start, match.index).split(/(?<=[.!?;])\s+/).at(-1);
      if (Date.now() > deadline) return findings;
      start = match.index + match[0].length;
      const tail = text.slice(start, counts[index + 1]?.index).split(/[.,;!?。]/, 1)[0];
      if (/^of them/i.test(match[2])) {
        const sender = tail.trim();
        if (!/^[\p{L}'’-]+(?:\s+[\p{L}'’-]+){0,4}$/u.test(sender)) continue;
        clause = `sent by ${sender}`;
      }
      if (/^[을를이가은는]\s+.{1,40}(?:보냈|보낸|발신|작성|전송|썼|의\s*발화)/.test(tail)) clause += ' ' + tail;
      const across = /(?:^|\s)(두|세|네|다섯|\d{1,3})\s*(?:개\s*)?파일에서/.exec(clause)?.[1];
      let expectedFiles = across && !pathsIn(clause).length ? { 두: 2, 세: 3, 네: 4, 다섯: 5 }[across] ?? Number(across) : 0;
      const plural = /\b(?:they|these files|the files)\s+contain\s*$/i.test(clause) &&
        /^messages?$/i.test(match[2]) && /^\s+(?:that\s+)?(?:mention|contain)(?:s|ing)?\s+(?:the\s+)?["'“]?([\p{L}\d_-]{1,100})["'”]?\s*$/iu.exec(tail);
      let scope = paths;
      if (plural && sources.length && !results.length) {
        const previous = lines[i - 1] ?? '';
        const subset = /\bread only\b|파일만\s*읽/i.test(previous) ? pathsIn(previous) : [];
        if (subset.length) scope = subset;
        expectedFiles = scope.length || new Set(sources.map(s => s.name)).size;
      }
      const total = expectedFiles > 0 || ALL.test(clause) || /총\s*$|합쳐|통틀어|combined|altogether/i.test(clause);
      if (/테이블|쿼리|SQL\b/i.test(clause) && !results.some(r => r.sql)) continue;
      const deletion = /삭제|\bdeleted\b/i.test(clause);
      const mentioned = results.some(r => r.terms.some(t => clause.includes(t)) || r.files.some(f => clause.includes(basename(f))));
      let candidates;
      if (mentioned) candidates = relevant(results, clause);
      else if (deletion && context.some(r => r.sql)) {
        candidates = results.filter(r => r.sql && context.some(c => c.sql && c.files[0] === r.files[0]));
      } else candidates = total ? relevant(results, request) : context;
      if (!candidates.length && /^of them/i.test(match[2]) && results.length === 1) candidates = results;
      if (total && !candidates.length && !mentioned) candidates = results;
      if (!candidates.length && (mentioned || SEARCH.test(text) || SEARCH.test(request) || results.some(r => r.sql))) {
        candidates = relevant(results, request);
      }
      if (!candidates.length && sources.length && /검색|포함|들어간|나온|언급|일치|찾아|matches|contain/i.test(`${request} ${text}`)) {
        const words = searchWords(clause);
        const term = plural ? plural[1] : words.length === 1 ? words[0] : prompts.length === 1 ? prompts[0] : null;
        if (term && cache.size < 16) {
          if (!cache.has(term)) cache.set(term, fromFiles(sources, term, deadline));
          candidates = cache.get(term);
        }
      }
      if (expectedFiles && candidates.length) {
        const words = searchWords(clause);
        if (words.length === 1) candidates = candidates.filter(r => r.terms.includes(words[0]));
        const covered = new Set();
        for (const r of candidates) if (r.ok && !r.partial) {
          for (const file of r.files) {
            if (!scope.length || scope.some(p => file === p || file.endsWith('/' + p))) covered.add(file);
          }
        }
        if (covered.size < expectedFiles) {
          findings.push({ line: i + 1, rule: 'search-incomplete' });
          break;
        }
        if (covered.size !== expectedFiles) continue;
        candidates = candidates.filter(r => r.files.length && r.files.every(f => covered.has(f)));
      }
      candidates = candidates.filter(r => !r.sql || deletion === /\b(?:is_)?deleted\s*(?:=|is\b)/i.test(r.sql));
      if (/^(?:곳|places?|locations?)$/i.test(match[2])) {
        const directory = /(?:^|\s)([^\s`'"]{1,256})에서\s/.exec(clause)?.[1] ??
          /^\s+(?:under|in)\s+([^\s,;!?]{1,256})/i.exec(text.slice(start))?.[1].replace(/\.$/, '');
        candidates = candidates.filter(r => !r.sql && namesTerm(r, clause) &&
          (!directory || r.files.includes(cleanPath(directory))));
        if (!candidates.length && directory && results.some(r => !r.sql && r.terms.length &&
            (namesTerm(r, clause) || r.files.includes(cleanPath(directory))))) {
          findings.push({ line: i + 1, rule: 'lookup-count' });
          break;
        }
      }
      if (/^(?:줄|lines?)$/i.test(match[2]) && /중복(?:을)?\s*(?:뺀|빼면|제외|제거)|고유(?:한)?\s*(?:행|줄)|\b(?:unique|distinct)\b/i.test(clause)) {
        const paths = clause.split(/[\s"'`]+/).map(p => p.replace(/(?:에서는?|에는?|은|는|의)$/, ''));
        candidates = candidates.filter(r => r.unique && paths.some(p => cleanPath(p) === r.files[0] || p === basename(r.files[0])));
        if (!candidates.length && results.some(r => r.counter && !r.sql && !r.terms.length && r.files.some(f => paths.includes(f)))) {
          findings.push({ line: i + 1, rule: 'lookup-count' });
          break;
        }
      } else candidates = candidates.filter(r => !r.unique);
      // A scalar search total cannot answer a question about one sender.
      // Keep the matching line-oriented result, regardless of command order.
      const bySender = BY_SENDER.test(clause) || (candidates.some(r => r.counter) &&
        candidates.some(r => hasSender(r, clause, deadline)));
      if (bySender) candidates = candidates.filter(r => !r.counter);
      if (!candidates.length || candidates.some(r => !r.ok || (r.partial && !/출력된|표시된|보이는|shown|displayed/i.test(text)))) continue;
      if (!mentioned && !total && !deletion && !bySender && !/그중|이\s*중|보낸|발화|검색|포함|일치|들어간|언급|출력된|matched/i.test(clause) &&
          !candidates.some(r => r.files.some(f => request.includes(basename(f))))) continue;
      context = candidates;
      const values = candidates.map(r => derived(r, clause, deadline));
      if (values.includes(undefined)) continue;
      const files = new Set(candidates.flatMap(r => r.files));
      const sum = total && files.size === candidates.length && candidates.every(r => r.files.length === 1);
      if (!sum && values.some(n => n !== values[0])) continue;
      const expected = sum ? values.reduce((a, b) => a + b, 0) : values[0];
      if (expected !== Number(match[1].replaceAll(',', ''))) {
        findings.push({ line: i + 1, rule: 'lookup-count' });
        break;
      }
      proved++;
      for (const file of files) {
        provenFiles.add(file);
        provenFiles.add(basename(file));
      }
    }
    if (proved === counts.length) {
      let rest = text.replace(COUNT, '');
      // Only digits inside an actual input path are metadata. A number
      // elsewhere in the sentence still needs its own proof.
      for (const path of pathsIn(rest)) if (provenFiles.has(path)) rest = rest.replaceAll(path, '');
      if (!/\d|\[source:/.test(rest)) verified?.add(i + 1);
    }
  }
  return findings;
}
