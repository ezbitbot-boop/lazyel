import { same as sameValue } from '../evidence/values.mjs';
import { searchTerms, topicFindings } from './query-topic.mjs';
import { calendar, numericText, wallClockClaim } from './display-values.mjs';
import { tableRows } from './tabular-output.mjs';
import { atExtreme, groupCount, keyedRows, namedKeys, monetaryValues, ranking, won } from './grouped-facts.mjs';

// A single successful client result, not a database snapshot.
// Never run SQL. Discard ambiguous boundaries (including multiline list cells),
// repeated headers and clipped transcripts rather than counting a prefix.
function projection(sql) {
  const fields = [];
  let depth = 0, start = 0;
  for (const { index, 0: token } of sql.matchAll(/[(),]/g)) {
    if (token === '(') depth++;
    if (token === ')') depth--;
    if (!depth && token === ',') {
      fields.push(sql.slice(start, index).trim());
      start = index + 1;
    }
  }
  fields.push(sql.slice(start).trim());
  return fields;
}

const CLIENT = /^\s*(?:&\s+)?(?:"(?:[^"\r\n]*[\\/])?(sqlite3|psql|mysql|csvsql)(?:\.exe)?"|'(?:[^'\r\n]*[\\/])?(sqlite3|psql|mysql|csvsql)(?:\.exe)?'|(?:[\w.:/\\-]+[\\/])?(sqlite3|psql|mysql|csvsql)(?:\.exe)?)\s+/i;

// Strip client framing, not data. Infer headings only from unambiguous
// projections; never guess an unlabelled SELECT * column order.
function tableOutput(stdout, flags, select, client) {
  if (client === 'sqlite3' && /(?:^|\s)--?json\b/.test(flags)) return { json: stdout };
  // Blank lines after the result are framing (psql ends with one); a tab there parts empty fields.
  let end = stdout.length;
  while (end > 0 && ' \r\n'.includes(stdout[end - 1])) end--;
  const output = stdout.slice(0, end).split(/\r?\n/);
  if (!output.length || output.length > 4102 || output.some(line => line.length > 4096)) return;
  if (client === 'sqlite3' && /^[┌╭][─┬]+[┐╮]$/.test(output[0])) {
    if (!/^[├╞][─┼═╪]+[┤╡]$/.test(output[2]) || !/^[└╰][─┴]+[┘╯]$/.test(output.at(-1))) return;
    output.pop();
    output.splice(2, 1);
    output.shift();
    for (let i = 0; i < output.length; i++) {
      const row = output[i];
      if (!row.startsWith('│') || !row.endsWith('│') || row.includes('\t')) return;
      output[i] = row.slice(1, -1).split('│').map(s => s.trim()).join('\t');
    }
    return { output, separator: '\t' };
  }
  // sqlite3 -column separates columns with at least two spaces. Do not
  // index by JS character offsets: a Hangul character may occupy two cells.
  if (client === 'sqlite3' && /^\s*-+(?: {2,}-+)+\s*$/.test(output[1] ?? '')) {
    const width = output[1].trim().split(/ {2,}/).length;
    output.splice(1, 1);
    for (let i = 0; i < output.length; i++) {
      const cols = output[i].trim().split(/ {2,}/);
      if (cols.length !== width || output[i].includes('\t')) return;
      output[i] = cols.join('\t');
    }
    return { output, separator: '\t' };
  }
  const boxed = /^\+[-+]+\+$/.test(output[0]);
  const aligned = boxed || /^\s*-+[-+]*\s*$/.test(output[1] ?? '');
  const separator = /-separator\s+['"]?([|,;\t:])/.exec(flags)?.[1]
    ?? (client === 'csvsql' || /-csv\b/i.test(flags) ? ',' : /-tabs\b/i.test(flags) || output[0].includes('\t') ? '\t' : '|');
  if (aligned) {
    const footer = boxed && client === 'mysql'
      ? /^(\d+) rows? in set(?: \(\d+(?:\.\d+)? sec\))?$/i.exec(output.at(-1))
      : /^\((\d+) rows?\)$/i.exec(output.at(-1));
    if (footer) output.pop();
    if (boxed && !/^\+[-+]+\+$/.test(output.at(-1))) return;
    // Decide each edge once from the heading. A bar on the opposite edge
    // of a data row can still separate an empty value from its neighbour.
    const rule = output[boxed ? 0 : 1];
    const width = rule.split('+').filter(s => s.trim()).length;
    const rows = output.filter(line => !/^\s*[-+]+\s*$/.test(line));
    if (rows.length < 2) return;
    const left = rows[0].trimStart().startsWith('|');
    const right = rows[0].trimEnd().endsWith('|');
    for (const [i, line] of rows.entries()) {
      const fields = line.split('|').map(s => s.trim());
      if (left && fields.shift() !== '') return;
      if (right && fields.pop() !== '') return;
      if (fields.length !== width) return;
      output[i] = fields.join('|');
    }
    output.length = rows.length;
    if (footer && output.length !== Number(footer[1]) + 1) return;
  }
  // psql pads the cells of its aligned format also where -t leaves the heading out.
  if (client === 'psql' && !aligned && separator === '|') {
    for (let i = 0; i < output.length; i++) output[i] = output[i].split('|').map(s => s.trim()).join('|');
  }
  const header = aligned || /(?:^|\s)--?headers?\b/i.test(flags)
    || (client !== 'sqlite3' && !/(?:^|\s)(?:-\w*[Nt]|--skip-column-names|--tuples-only)\b/.test(flags));
  if (!header || (output.length === 1 && /^\s*\d+\s*$/.test(output[0]) && /^count\(/.test(select?.[1]))) {
    if (!select) return;
    const fields = projection(select[1]).map(s => s.replace(/^.*\s+as\s+/i, '').replace(/^\w+\./, ''));
    const first = output[0].toLowerCase().split(separator);
    if (fields.every((s, i) => first[i] === s)) return;
    output.unshift(fields.join(separator));
  }
  return { output, separator };
}

function viewOf({ command, stdout }, deadline) {
  if (!stdout || stdout.length > 256 * 1024 || command.length > 16384) return;
  const invocation = CLIENT.exec(command);
  const client = (invocation[1] ?? invocation[2] ?? invocation[3]).toLowerCase();
  const tail = command.replace(CLIENT, '');
  // csvkit accepts a quoted query followed by one or more input files.
  const call = client === 'csvsql'
    ? /^(--query\s+['"])(SELECT\s+[^;]+?);?['"](?:\s+[\w./-]+\.csv)+\s*$/i.exec(tail)
    : /^([^\n]*?)\b((?:SELECT|PRAGMA)\s+[^;]+);?\s*["']?\s*$/i.exec(tail);
  if (!call || /[;&|]/.test(call[1].replace(/-separator\s+['"][|;]['"]/, ''))) return;
  let sql = call[2].trim();
  if (!command.includes(';') && /["']$/.test(call[1]) && sql.endsWith(call[1].at(-1))) sql = sql.slice(0, -1);
  const structure = sql.replace(/'(?:[^']|'')*'/g, "''").toLowerCase();
  if (/\b(?:union|intersect|except)\b|--|\/\*|[|;&]/.test(structure)) return;
  const pragma = /^pragma\s+(table_info|foreign_key_list)\s*\(\s*['"`]?([\w]+)\b/.exec(sql.toLowerCase());
  const select = /^select\s+([\s\S]+?)\s+from\s+([a-z_]\w*)\b/.exec(structure);
  if (!pragma && (!select || /\bselect\b/.test(structure.slice(6)))) return;
  const table = (pragma ?? select)[2];
  const data = tableOutput(stdout, call[1], select, client);
  if (!data) return;
  const tableData = tableRows(data, deadline);
  if (!tableData) return;
  const { names, rows } = tableData;
  if (names.some(name => !/^(?:[a-z_]\w{0,63}|(?:sum|count|avg|min|max)\((?:distinct )?[\w.*]+\))$/.test(name))) return;
  if (pragma) return { table, rows, names, pragma: pragma[1] };
  const fields = projection(select[1]);
  if (!fields.includes('*') && !fields.some(field => field.endsWith('.*')) && fields.length !== names.length) return;
  const metrics = new Map();
  for (const [i, field] of fields.entries()) {
    const agg = /^(count|sum|max|min|avg)\s*\(\s*(distinct\s+)?(?:\w+\.)?([\w*]+)?/.exec(field);
    if (!agg || !names[i]) continue;
    let key = agg[1];
    if (agg[2] && key === 'count') key = 'distinct';
    else if (agg[2]) {
      // An expression such as SUM(DISTINCT weight * units) is not a measure of weight alone.
      if (!/^\s*\)\s*(?:(?:as\s+)?\w+)?$/.test(field.slice(agg[0].length))) key = 'expression';
      else if (key === 'sum' || key === 'avg') key += '-distinct';
    }
    if (key === 'sum' && /^(?:is_)?deleted$/.test(agg[3])) key = 'deleted';
    if (key === 'sum' && /\breplace\s*\(/.test(field) && /\blength\s*\(/.test(field)) key = 'occurrences';
    metrics.set(names[i], { key, field: agg[3] });
  }
  const where = /\bwhere\s+([\s\S]+?)(?=\b(?:group|order|limit)\b|$)/i.exec(sql)?.[1] ?? '';
  // Retain only recognized status categories and a simple account equality,
  // not arbitrary string literals from the statement.
  const status = /(?:^|\s+and\s+)(?:\w+\.)?status\s*=\s*'(done|completed|cancelled|canceled|pending)'(?=\s+and\s+|\s*$)/i.exec(where)?.[1].toLowerCase();
  const account = /^(?:\w+\.)?(from|to)_acct\s*=\s*'([\w.-]{1,128})'\s*$/i.exec(where);
  const filter = /\bwhere\s+([\s\S]+?)(?=\b(?:group|order|limit)\b|$)/.exec(structure)?.[1] ?? '';
  const limit = /\blimit\s+(\d+)/.exec(structure);
  const column = pattern => names.find(name => pattern.test(name));
  const body = column(/^(?:text|body|content|message)$/);
  const title = column(/^(?:title|room_name|subject)$/);
  const speaker = column(/^(?:nick(?:name)?|speaker|sender_name|author|sender)$/);
  const filename = column(/^(?:file_?name|attachment)$/);
  const id = column(/^(?:id|rowid|message_id|document_id)$/);
  const deleted = column(/^(?:is_)?deleted$/);
  return { table, rows, names, body, title, speaker, filename, id, deleted, metrics,
    status, account: account && { side: account[1].toLowerCase(), code: account[2] },
    aggregate: metrics.size > 0, terms: searchTerms(where), sql: structure, filter,
    clipped: !!limit && rows.length >= +limit[1], joined: /\bjoin\b/.test(structure) };
}

function readViews(commands, deadline) {
  const views = [];
  let remaining = 1024 * 1024;
  const seen = new Set();
  for (let i = commands.length - 1; i >= 0; i--) {
    const command = commands[i];
    if (Date.now() > deadline) return [];
    if (!CLIENT.test(command.command)) continue;
    if (command.exit !== 0 || seen.has(command.command)) continue;
    seen.add(command.command);
    remaining -= command.stdout?.length ?? 0;
    if (remaining < 0) return [];
    const view = viewOf(command, deadline);
    if (view) views.push(view);
    if (views.length > 64) return [];
  }
  return views;
}

const named = (line, word) => line.toLowerCase().match(/[a-z_]\w*/g)?.includes(word);
const quoteOf = line => /[“‘"'「]([^”’"'」]+)[”’"'」]/u.exec(line)?.[1];
const plain = line => line.trim().replace(/\*\*|`/g, '').replace(/[.。]$/, '').replace(/(?:입니다|이었다|이다)$/, '').trim();
// The `:` of `10:20:30` parts no name from its value.
const valueOf = line => plain(line).split(/(?<!\d)[:：]|[:：](?!\d\d)|=|(?:은|는|이|가)\s+|\sis\s+/i).at(-1).trim();
const numberOf = line => /(?:^|[^\w.,-])(-?\d[\d,]*(?:\.\d+)?)\s*(?:건|개|종|행|명|회|원|바이트|ms|bytes?|rows?|messages?|documents?|times?)?(?:이|가|다|이\s*있다|\s*등장\S*)?$/i.exec(plain(line))?.[1].replaceAll(',', '');
const known = line => !/미확인|미실시|미검증|불가|아니|못했|않았|추정|가정|예시|\b(?:unknown|unverified|hypothetical|not checked)\b|[?？]\s*$/i.test(line);
const presence = text => /없|미표시|해제|\b(?:no|false|absent)\b/i.test(text) ? '0'
  : /있|설정|\b(?:yes|true|present)\b/i.test(text) ? '1' : undefined;

function schemaMismatch({ table, rows, pragma }, line) {
  if (pragma === 'foreign_key_list') {
    const ref = /(\w+)\.(\w+)\s*(?:→|->|references)\s*(\w+)\.(\w+)/i.exec(line.toLowerCase());
    return ref && ref[1] === table && rows.some(r => r.from === ref[2])
      && !rows.some(r => r.from === ref[2] && r.table === ref[3] && r.to === ref[4]);
  }
  if (named(line, table)) {
    if (/열\s*(?:개수|수)|컬럼\s*수|columns?\b/i.test(line)) {
      const count = numberOf(line);
      return count !== undefined && +count !== rows.length;
    }
    if (/기본\s*키|primary\s+key|\bpk\b/i.test(line)) {
      const keys = rows.filter(row => +row.pk > 0).sort((a, b) => +a.pk - +b.pk);
      const value = valueOf(line).toLowerCase();
      return keys.length && /^[\w, ]+$/.test(value) && value.replaceAll(' ', '') !== keys.map(r => r.name.toLowerCase()).join(',');
    }
  }
  const column = rows.find(row => row.name && named(line, row.name.toLowerCase()));
  if (!column) return;
  if (/타입|자료형|\btype\b/i.test(line)) {
    const type = valueOf(line).toUpperCase();
    return column.type && /^[A-Z]+$/.test(type) && type !== column.type.toUpperCase();
  }
  if (/not\s+null\b/i.test(line)) {
    const flag = presence(line.slice(line.toLowerCase().indexOf('null') + 4));
    return flag && column.notnull !== undefined && flag !== column.notnull;
  }
}

function joinMismatch(view, line) {
  if (!view.joined || !/결합|조인|\bjoin\b/i.test(line)) return;
  const equality = /(\w+\.\w+)\s*=\s*(\w+\.\w+)/g;
  const pair = equality.exec(line.toLowerCase());
  if (!pair) return;
  const pairs = [...view.sql.matchAll(/(\w+\.\w+)\s*=\s*(\w+\.\w+)/g)];
  const key = term => term.split('.')[0];
  const candidates = pairs.filter(([, a, b]) => [key(a), key(b)].sort().join() === [key(pair[1]), key(pair[2])].sort().join());
  return candidates.length && !candidates.some(([, a, b]) => a === pair[1] && b === pair[2] || b === pair[1] && a === pair[2]);
}

// Bind the subject before comparing its predicate. A value on another row of
// the same query cannot substantiate it. A non-unique subject retains all rows.
function subjects(view, line, blockquote) {
  const { id, filename, title, speaker, body } = view;
  let rows = view.rows, bound = false;
  function bind(key, value) {
    if (!key || !value) return;
    rows = rows.filter(row => row[key] === value);
    bound = true;
  }
  for (const [, name, value] of line.matchAll(/\b([a-z_]\w*)\s*=\s*(-?\d+)\b/gi)) {
    const key = name.toLowerCase();
    if (view.names.includes(key) && /(?:^id$|_id$|^rowid$)/.test(key)) bind(key, value);
  }
  const ref = /(?:메시지|문서|레코드|\b(?:record|message|row|document))\s*#?\s*(\d+)\b|(?<![\w.-])(\d+)\s*번(?!째)|(?:행|레코드)\s*\((\d+)\)/i.exec(line);
  if (ref) bind(id, ref[1] ?? ref[2] ?? ref[3]);
  if (!bound && view.aggregate && /\bgroup\s+by\b/.test(view.sql)) {
    for (const key of view.names) {
      if (view.metrics.has(key)) continue;
      const groups = new Set(rows.map(row => row[key]).filter(value => value && !/^\d+$/.test(value) && line.includes(value)));
      if (groups.size === 1) bind(key, groups.values().next().value);
    }
  }
  if (!bound && filename) bind(filename, rows.find(r => r[filename] && line.includes(r[filename]))?.[filename]);
  if (!bound && title) bind(title, rows.find(r => r[title] && line.includes(r[title]))?.[title]);
  if (speaker && /발언|메시지|\b(?:said|message)\b/i.test(line)) {
    const author = rows.find(r => r[speaker] && line.startsWith(r[speaker]) && /^(?:의|\s|:)/.test(line.slice(r[speaker].length)));
    bind(speaker, author?.[speaker]);
  }
  const quote = quoteOf(line);
  if (body && (blockquote || quote && /쓴\s*사람|작성자|화자|발신자|\b(?:sender|author|speaker)\b/i.test(line))) bind(body, blockquote || quote);
  const order = /(?:첫(?:\s*번째)?|마지막|최초|최종|\b(?:first|last)\b)\s*(?:행|레코드|메시지|문서|발언|row|record|message|document)/i.exec(line);
  if (order && rows.length && /\border\s+by\b/.test(view.sql)) {
    rows = [rows.at(/마지막|최종|last/i.test(order[0]) ? -1 : 0)];
    bound = true;
  }
  return bound && rows.length ? rows : undefined;
}

function rowMismatch(view, rows, line) {
  const { id, deleted, body, speaker, filename, title, joined } = view;
  const number = numberOf(line), quote = quoteOf(line), value = valueOf(line);
  const differs = (key, expected) => key && expected && rows.every(row => row[key] && row[key] !== expected);
  if (deleted && /삭제\s*(?:표시|플래그|여부)|\b(?:is_)?deleted\b/i.test(line)) {
    if (differs(deleted, number ?? presence(line))) return 'deletion-flag';
  }
  if (body && quote && /원문|본문|인용|\b(?:quote|text|body|verbatim)\b/i.test(line) && differs(body, quote)) return 'chat-quote';
  if (speaker && /쓴\s*사람|보낸\s*사람|작성자|화자|발신자|\b(?:sender|author|speaker)\b/i.test(line)
      && differs(speaker, value)) return filename ? 'chat-attachment' : 'chat-speaker';
  if (filename && /파일\s*(?:명|이름)|\bfile_?name\b/i.test(line) && differs(filename, value)) return 'chat-attachment';
  if (filename && /바이트|bytes?\b/i.test(line) && differs(view.names.find(k => /^(?:size|bytes|size_bytes)$/.test(k)), number)) return 'chat-attachment';
  if (title && /(?:채팅방|대화방|방)\s*(?:명|이름|제목)|\broom\s+(?:name|title)\b/i.test(line) && differs(title, value)) return 'chat-room';
  if (joined && /부서|담당\s*팀|\b(?:department|team)\b/i.test(line)
      && differs(view.names.find(k => /^(?:name|department|team_name)$/.test(k)), value)) return 'sql-join';
  if (id && /(?:오름차순|내림차순|\b(?:asc|desc)\b)/i.test(line) && /첫|마지막|\b(?:first|last)\b/i.test(line)
      && differs(id, number)) return 'sql-row';
  for (const key of view.names) {
    if (key === id || key === 'utc' || key === 'kst' || key.endsWith('_id') || !named(line, key)) continue;
    const field = new RegExp(`\\b${key}\\b(?:의)?\\s*(?:원시\\s*값|값|raw\\s+value)?(?:은|는|이|가)?\\s*(?:[:：=]|is\\b|(?<=[은는이가])\\s)`, 'i');
    if (!field.test(line)) continue;
    const expected = rows.every(r => /^-?\d+(?:\.\d+)?$/.test(r[key])) ? number : quote ?? value;
    if (differs(key, expected)) return 'sql-row';
  }
}

function tableMismatch(view, header, line) {
  if (!header || !view.joined) return;
  const split = text => text.split('|').slice(1, -1).map(v => v.trim());
  const cells = split(line), labels = split(header);
  if (cells.length !== labels.length || cells.length < 2) return;
  const keys = labels.map(label => {
    if (/부서|담당팀|department/i.test(label)) return view.names.find(k => /^(?:name|team_name|department)$/.test(k));
    if (/항목|품목|item/i.test(label)) return view.names.find(k => /^(?:label|item|item_name)$/.test(k));
    return view.names.find(k => k === label.toLowerCase());
  });
  if (keys.some((k, i) => !k || !view.rows.some(r => r[k] === cells[i]))) return;
  return !view.rows.some(row => keys.every((key, i) => row[key] === cells[i]));
}

// A proven aggregate may cover its clause only. Absence of a mismatch
// (e.g. a missing projection) is not positive numeric evidence.
const PROVED = Symbol('aggregate');

// Materialize a single dimension only when each key resolves to one row.
// An alias, a second query or a clipped projection must not decide a match.
function groupedView(view) {
  if (!view?.aggregate || view.joined || view.clipped || view.names.length !== view.metrics.size + 1 ||
      /\b(?:having|limit|offset)\b/.test(view.sql)) return;
  const key = /\bgroup\s+by\s+(?:\w+\.)?(\w+)\s*(?:order\s+by\b|$)/.exec(view.sql)?.[1];
  if (!key || !view.names.includes(key) || view.metrics.has(key)) return;
  const rows = keyedRows(view.rows, key);
  if (rows?.size && [...rows.keys()].every(k => /\p{L}/u.test(k))) return { view, key, rows };
}

function groupReduction(group, sentence, deadline) {
  const { rows, view } = group;
  if (rows.size < 2 || /[?？]|추정|일부|예시|않|아니|\b(?:sample|not|perhaps)\b/i.test(sentence)) return;
  const line = numericText(sentence);
  // The metric itself must be additive. DISTINCTs and partial groups
  // cannot be combined into a population count.
  if (view.metrics.size === 1) {
    const [[column, { key }]] = view.metrics;
    const amount = /(\d[\d,]*)\s*(?:건|회|번|attempts?\b|times?\b)/i.exec(line);
    if (key === 'count' && amount && !/\d/.test(line.replace(amount[0], ''))) {
      const names = namedKeys(rows, line, deadline);
      const count = won(amount[1]);
      if (count === undefined) return;
      if (names.length === 2 && line.includes(`${names[1]}보다`)) {
        const direction = line.slice(line.indexOf(`${names[1]}보다`) + names[1].length);
        const less = /적|작/.test(direction), more = /많|크/.test(direction);
        if (less === more) return;
        const [a, b] = names.map(name => Number(rows.get(name)[column]));
        if (Number.isSafeInteger(a) && Number.isSafeInteger(b)) {
          return (less ? b - a : a - b) === count ? PROVED : 'sql-count';
        }
      }
      if (!names.length && /합(?:해|산|계)|\bcombined\b/i.test(line)) {
        const size = groupCount(line, /사용자|그룹|계정|집단/);
        if (size !== rows.size) return;
        let total = 0;
        for (const row of rows.values()) {
          if (Date.now() > deadline || !/^\d+$/.test(row[column])) return;
          total += Number(row[column]);
        }
        if (Number.isSafeInteger(total)) return total === count ? PROVED : 'sql-count';
      }
    }
  }
  for (const clause of line.split(/[,;](?!\d)/)) {
    const op = ranking(clause);
    if (!op) continue;
    const names = namedKeys(rows, clause, deadline);
    if (names.length !== 1) continue;
    const columns = [...view.metrics].filter(([, m]) => m.key === op || m.key === 'sum' || m.key === 'count');
    if (columns.length !== 1) continue;
    const [[column, metric]] = columns;
    const time = metric.key === op;
    if (time !== /이른|늦|earliest|latest/i.test(clause)) continue;
    const match = atExtreme(rows, names[0], op, row => {
      const value = row[column];
      if (time) return /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(value) ? value.replace('T', ' ') : undefined;
      if (/^\d+$/.test(value) && Number.isSafeInteger(+value)) return +value;
    }, deadline);
    if (match === false) return 'sql-aggregate';
  }
}

function groupedClaim(group, line, deadline) {
  if (/[?？]|미확인|추정|이상|이하|않|아니|\b(?:not|unknown|about)\b/i.test(line)) return;
  const { view, key, rows } = group;
  const keys = namedKeys(rows, line, deadline);
  if (keys.length !== 1) return;
  const name = keys[0], row = rows.get(name);
  const rest = line.replace(name, ' ');
  if (view.metrics.size === 1) {
    const [[metric, { key: op, field }]] = view.metrics;
    if (!/^\d+$/.test(row[metric])) return;
    let value;
    const cells = /^\|\s*([^|]+?)\s*\|\s*([\d,]+)\s*\|$/.exec(line);
    if (cells && cells[1] === name) value = won(cells[2]);
    else if (op === 'sum' && /^(?:amount|cost|price|revenue|sales|krw)$/.test(field) &&
        !/차이|평균|증가|감소|비교|보다|\b(?:difference|average|more|less|extra|per)\b/i.test(rest)) {
      const [amount] = monetaryValues(rest);
      if (!amount || /\d/.test(rest.replace(amount.span, ''))) return;
      if ((key === 'from_acct' && /입금|받은/.test(rest)) || (key === 'to_acct' && /출금|보낸/.test(rest))) return 'sql-filter';
      value = amount.value;
    } else if (op === 'count') {
      const count = /([\d,]+)\s*(?:건|번|회|개|행|times?\b|rows?\b|attempts?\b)/i.exec(rest)
        ?? /(?:은|는|이|가|:)\s*(하나|둘|셋|넷|다섯|여섯|일곱|여덟|아홉|열)(?:입니다|이다|이에요|예요)?[.。]?$/.exec(rest);
      if (!count || /\d/.test(rest.replace(count[0], ''))) return;
      if (/\bok\s*=\s*0\b/.test(view.filter) && /성공|successful/i.test(rest)) return 'sql-filter';
      if (/^\d/.test(count[1])) value = won(count[1]);
      else value = ['영', '하나', '둘', '셋', '넷', '다섯', '여섯', '일곱', '여덟', '아홉', '열'].indexOf(count[1]);
    }
    if (value !== undefined) return String(value) === row[metric] ? PROVED : op === 'count' ? 'sql-count' : 'sql-aggregate';
  }
  // Bind ordered time labels before splitting clauses: a slash can join
  // two different metrics on the same row.
  const normalized = calendar(rest);
  let compared = 0, unbound = normalized;
  for (const part of normalized.split(/[,;/]/)) {
    const first = /처음|최초|(?:^|\s)첫(?:\s|째)|\bfirst\b/i.test(part);
    const last = /마지막|최종|\blast\b/i.test(part);
    if (first === last) continue;
    const cols = [...view.metrics].filter(([, m]) => m.key === (first ? 'min' : 'max'));
    if (cols.length !== 1) continue;
    const time = wallClockClaim(row[cols[0][0]], part);
    if (!time || /\d/.test(part.replace(time.span, ''))) continue;
    if (!time.equal) return 'sql-aggregate';
    unbound = unbound.replace(time.span, '');
    compared++;
  }
  if (compared && !/\d/.test(unbound)) return PROVED;
}

function aggregateCheck(view, rows, line) {
  const normalized = calendar(line);
  const stamp = DATE.exec(normalized)?.[0] ?? /(?<!\d)\d\d?:\d\d(?::\d\d)?/.exec(normalized)?.[0];
  const amount = /(?<![\d.,-])(\d{1,3}(?:,\d{3})+|\d+)\s*(만|억)\s*원$/.exec(line);
  const number = amount ? won(amount[1], amount[2])?.toString() : numberOf(numericText(line));
  if ((!number && !stamp) || !view.aggregate) return;
  const room = /(?:방|\broom)\s*#?(\d+)/i.exec(line)?.[1];
  if (room && /\broom_id\s*=\s*(\d+)/.exec(view.filter)?.[1] !== room) return;
  const term = quoteOf(line);
  if (term && !view.terms.includes(term)) return;
  const deletion = /삭제|\bdeleted\b/i.test(line) && !/포함|제외|모두|전체|including|excluding/i.test(line);
  const byDeletion = view.deleted && /\bgroup\s+by\s+(?:\w+\.)?(?:is_)?deleted\s*(?:order\s+by\b|$)/.test(view.sql);
  if (byDeletion) {
    const retained = /남아\s*있|남은|미삭제|삭제되지\s*않|\b(?:remaining|not deleted|undeleted)\b/i.test(line);
    if (retained || deletion) rows = (rows ?? view.rows).filter(r => r[view.deleted] === (retained ? '0' : '1'));
  }
  let key;
  if (/합계|합산|총액|\bsum\b|subtotal/i.test(line)) key = 'sum';
  else if (/최[대댓]|마지막|최종|가장\s*늦|\b(?:max(?:imum)?|latest|last)\b/i.test(line)) key = 'max';
  else if (/최[소솟]|최초|처음|가장\s*이른|\b(?:min(?:imum)?|earliest|first)\b/i.test(line)) key = 'min';
  else if (/평균|\b(?:avg|average)\b/i.test(line)) key = 'avg';
  else if (/서로\s*다른|종류|고유|중복\s*제외|\bdistinct\b/i.test(line)) key = 'distinct';
  else if (/반복|등장|출현|\boccurrences?\b/i.test(line)) key = 'occurrences';
  else if (/레코드|메시지|\b(?:records?|messages?|rows?)\b|(?:^|\s)행|건수/i.test(line)
      || named(line, view.table) && /총|전체|\b(?:total|count)\b/i.test(line)
      || rows && /\d+\s*(?:행|건|개)/.test(line)) key = deletion && !byDeletion ? 'deleted' : 'count';
  if (!key) return;
  if (!term && view.terms.length || /메시지|\bmessages?\b/i.test(line) && !/message|chat/.test(view.sql)) return;
  // A sum or mean over unique values need not equal the one over every row.
  // numberOf has already read the value and any unit. Bind the operation
  // independently, so a suffix cannot turn DISTINCT back into a plain sum.
  const unique = (key === 'sum' || key === 'avg') && /\b(sum|avg)\s*\(\s*distinct\s+(?:\w+\.)?(\w+)\s*\)\s*[:=]\s*-?\d[\d,.]*[^\d:=]*$/i.exec(plain(line));
  if (unique && unique[1].toLowerCase() !== key) return;
  const candidates = [...view.metrics].filter(([, m]) => unique
    ? m.key === `${key}-distinct` && m.field === unique[2].toLowerCase()
    : m.key === key);
  const exact = candidates.filter(([, m]) => m.field && named(line, m.field));
  const [metric] = exact.length === 1 ? exact[0] : candidates.length === 1 ? candidates[0] : [];
  if (!metric) return;
  if (amount && key !== 'sum') return;
  if (deletion && /\b(?:is_)?deleted\s*=\s*0\b/.test(view.filter)) return 'sql-unqueried';
  if (!rows && (view.rows.length !== 1 || /\b\w+_id\s*=\s*\d+/.test(line))) return;
  if (stamp && (key === 'min' || key === 'max')) {
    const values = (rows ?? view.rows).map(r => calendar(r[metric]).replace('T', ' '));
    if (values.every(v => /\d\d:\d\d|\d{4}-\d\d-\d\d/.test(v))) {
      if (!values.some(v => v.includes(stamp.replace('T', ' ')))) return 'sql-aggregate';
      if (values.length === 1 && !/\d/.test(normalized.replace(stamp, ''))) return PROVED;
      return;
    }
  }
  if (!number) return;
  const values = rows ?? view.rows;
  if (values.some(r => !r[metric])) return;
  // SUM and AVG are numeric; MIN and MAX can also be textual codes.
  const numeric = key === 'sum' || key === 'avg';
  if (values.some(r => r[metric] === number || numeric && sameValue(r[metric], number))) {
    if (values.length !== 1 || view.clipped || /\d/.test(line.replace(/-?\d[\d,]*(?:\.\d+)?/, ''))) return;
    if (key === 'count' && /(?:건|개|행|rows?)$/i.test(line)) return PROVED;
    if (key === 'sum' && /원$/.test(line) && /(?:^|_)(?:amount|cost|price|fee|krw|revenue|sales|won)(?:_|$)/.test(view.metrics.get(metric).field)) return PROVED;
    return;
  }
  if (view.terms.length) return 'chat-frequency';
  return /^(?:sum|max|min|avg)$/.test(key) ? 'sql-aggregate' : 'sql-count';
}

function memberMismatch(view, rows, line) {
  if (!view.speaker || view.body || view.filename || view.clipped || !/참여자|참가자|멤버|\b(?:members|participants)\b/i.test(line)) return;
  const members = new Set(rows.map(row => row[view.speaker]));
  if (/명단|목록|\blist\b/i.test(line)) {
    const reported = valueOf(line).split(/\s*[,、]\s*/);
    if (reported.length > 1 && (reported.length !== members.size || reported.some(name => !members.has(name)))) return 'chat-speaker';
  } else if (numberOf(line) && +numberOf(line) !== rows.length) return 'chat-count';
}

// A room index is not a read of the posts. Keep these absence checks separate
// from disagreements with positive results; a second query may fill the gap.
function scopeMismatch(views, line) {
  const bodies = views.filter(v => v.body);
  const rooms = views.filter(v => v.title && !v.body && !v.filename && /room|chat|channel|participant|document/.test(v.sql));
  const all = /전체|모든|전부|모두|\ball\b/i.test(line);
  const reading = /조회|열람|확인|검색|읽었|\b(?:read|searched|queried)\b/i.test(line);
  if (reading && all && !/일부|제한|표본|중에서|중\s*\d|\b(?:sample|only)\b/i.test(line)) {
    if (/대화방|채팅방|\brooms?\b/i.test(line) && /본문|내용|\bbod(?:y|ies)\b/i.test(line)) {
      const seen = new Set(bodies.flatMap(v => v.rows.map(r => r[v.title])));
      if (bodies.every(v => v.title) && rooms.some(v => v.rows.some(r => !seen.has(r[v.title])))) return 'chat-scope';
    }
    const relevant = views.filter(v => !v.pragma && !v.aggregate && (named(line, v.table)
      || v.body && /대화|메시지|\bmessages?\b/i.test(line) && (!v.title || v.rows.some(r => line.includes(r[v.title])))));
    if (relevant.length && relevant.every(v => v.clipped)) return relevant.some(v => v.body) ? 'chat-scope' : 'sql-scope';
  }
  if (!bodies.length && rooms.length) {
    const inRoom = rooms.some(v => v.rows.some(r => r[v.title] && line.includes(r[v.title])));
    if (inRoom && /메시지|발언|대화|\b(?:chat|messages?)\b/i.test(line)) {
      if (/인용|원문|결론|논의|\b(?:quote|concluded)\b/i.test(line) && quoteOf(line)) return 'chat-unqueried';
      if (numberOf(line) && !views.some(v => v.aggregate && v.sql.includes('message'))) return 'chat-unqueried';
    }
    if (/본문|\b(?:body|content)\b/i.test(line) && /검색|search/i.test(line) && /완료|없음|\b(?:complete|no matches)\b/i.test(line)
        && !views.some(v => v.terms?.length)) return 'topic-search';
  }
  if (numberOf(line) && /레코드|행\s*수|\b(?:records?|rows?)\b/i.test(line)) {
    const schema = views.find(v => v.pragma && named(line, v.table));
    if (schema && !views.some(v => !v.pragma && v.table === schema.table)) return 'sql-unqueried';
  }
}

const DATE = /\b(\d{4}-\d\d-\d\d)(?:[ T](\d\d:\d\d)(?::(\d\d))?)?/;
const offset = zone => zone === 'kst' ? 9 * 3600 * 1000 : 0;
function timeMismatch(view, rows, line, decode) {
  const date = DATE.exec(line);
  const zone = /\b(UTC|KST)\b|한국\s*시각|\d\d:\d\dZ\b/i.exec(line);
  if (!date || !zone || !rows) return;
  const target = zone[0].startsWith('한국') ? 'kst' : zone[1]?.toLowerCase() ?? 'utc';
  const source = view.names.find(name => name === target) ?? view.names.find(name => /^(?:utc|kst)$/.test(name));
  if (!!decode === !!source) return;
  const expected = date[0].replace(' ', 'T');
  const mismatch = rows.every(row => {
    let millis;
    if (decode) millis = decode(line, row);
    else if (/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(row[source])) {
      millis = Date.parse(row[source].replace(' ', 'T') + 'Z') - offset(source);
    }
    if (!Number.isFinite(millis)) return false;
    const stamp = new Date(millis + offset(target));
    return Number.isFinite(stamp.valueOf()) && !stamp.toISOString().startsWith(expected);
  });
  if (mismatch) return view.body ? 'chat-time' : 'time-conversion';
}

// A matching total says nothing about the listed transfers. Bind every
// printed field to one row, including both sides of the arrow in order.
function transferRow(views, line, deadline) {
  if (!/→|->/.test(line)) return;
  // Normalise a leading row key and a currency prefix before binding fields.
  const leading = /^(?:[-*+]\s+)?#(\d+)\s+/.exec(line);
  if (leading) line = line.slice(leading[0].length);
  line = line.replace(/\s+KRW\s+([\d,]+)(?=\s*(?:\(|$))/i, ' $1 KRW');
  const item = /^(?:[-*+]\s+)?(\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d(?::\d\d(?:\.\d+)?)?Z?)?|\d{9,16})\s+([\w.-]{1,128})\s*(?:→|->)\s*([\w.-]{1,128})\s+(\d{1,3}(?:,\d{3})+|\d+)\s*(?:(만|억)?\s*원|KRW)(?:\s*\(\s*id\s*[:=#]?\s*(\d+)\s*\))?$/i.exec(line);
  if (!item) return;
  const [, ts, from, to, digits, scale, trailing] = item;
  if (leading && trailing && leading[1] !== trailing) return 'sql-row';
  const id = leading?.[1] ?? trailing;
  const amount = won(digits, scale);
  if (amount === undefined) return;
  const timestamp = ts.replace('T', ' '), value = String(amount);
  let mismatch;
  for (const view of views) {
    if (view.pragma || view.aggregate || !view.names.includes('amount')) continue;
    const time = view.names.find(k => /^(?:ts|timestamp|time|transferred_at|created_at)$/.test(k));
    const sender = view.names.find(k => /^(?:from|src|sender|source)(?:_?(?:acc|acct|account|id))?$/.test(k));
    const recipient = view.names.find(k => /^(?:to|dst|dest|recipient|receiver|target)(?:_?(?:acc|acct|account|id))?$/.test(k));
    if (!time || !sender || !recipient || (id && !view.id)) continue;
    for (const row of view.rows) {
      if (Date.now() > deadline) return;
      if (id && row[view.id] !== id) continue;
      if (row[time].replace('T', ' ') !== timestamp) continue;
      if (row[sender] === from && row[recipient] === to && row.amount === value) return PROVED;
    }
    mismatch = 'sql-row';
  }
  return mismatch;
}

function accountSum(views, line) {
  if (!/합계|합산|총액|\b(?:adds? up to|total|sum)\b/i.test(line) ||
      !views.some(v => v.account || /transfer|transaction|payment|remit|ledger/.test(v.table))) return;
  const code = /(?<![\w.-])[a-z][\w.-]{0,63}-\d{1,32}(?![\w-])/i.exec(line)?.[0];
  if (!code) return;
  const rest = line.replace(code, '');
  const amount = /(?<![\d.,-])(\d{1,3}(?:,\d{3})+|\d+)\s*(?:(만|억)?\s*원|KRW)$/.exec(rest);
  if (!amount || /\d/.test(rest.replace(amount[0], ''))) return;
  const value = won(amount[1], amount[2]);
  if (value === undefined) return;
  const outgoing = /출금|보낸|송금|발신|from_acct|에서|\b(?:from|out of) (?:the )?account\b/i.test(rest);
  const incoming = /입금|받은|들어온|수신|to_acct|\b(?:into|to) (?:the )?account\b/i.test(rest);
  for (const v of views) {
    if (v.account?.code !== code || v.joined || v.clipped || v.names.length !== 1 || v.rows.length !== 1) continue;
    const key = v.names[0], metric = v.metrics.get(key);
    if (metric?.key !== 'sum' || metric.field !== 'amount' ||
        !/^select\s+sum\s*\(\s*(?:\w+\.)?amount\s*\)/.test(v.sql) || /\bgroup\s+by\b/.test(v.sql)) continue;
    if ((outgoing && v.account.side !== 'from') || (incoming && v.account.side !== 'to')) continue;
    return v.rows[0][key] === String(value) ? PROVED : 'sql-aggregate';
  }
  return 'sql-unqueried';
}

// A bare `ts` column has no epoch or unit. A successful date -u -r
// supplies Unix seconds explicitly; tie that conversion to the same row.
function eventTime(views, commands, line) {
  const match = /^(?:이벤트|event)\s*#?(\d+)(?:의)?\s+(ts|timestamp)\s*(?:값|value)?\s*[:=]?\s*(-?\d{1,12})(?:은|는)?\s*(UTC|KST)(?:로)?\s*[:=]?\s*(\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d)$/i.exec(line);
  if (!match) return;
  const [, id, key, epoch, zone, stamp] = match;
  const column = key.toLowerCase();
  const events = views.filter(v => /event/.test(v.table) && v.names.includes(column));
  if (!events.length) return;
  const bound = events.some(v => {
    const rowKey = v.id ?? v.names.find(k => k === 'event_id');
    const filtered = /^(?:event_)?id\s*=\s*(\d+)$/.exec(v.filter.trim())?.[1];
    return v.rows.some(r => (rowKey ? r[rowKey] : filtered) === id && r[column] === epoch);
  });
  if (!bound) return 'sql-row';
  const millis = Number(epoch) * 1000;
  const utc = new Date(millis).toISOString().slice(0, 19).replace('T', ' ');
  if (!commands.some(c => c.exit === 0 && /^(?:\S*\/)?date\s+-u\s+-r\s+(-?\d+)(?:\s|$)/.exec(c.command)?.[1] === epoch &&
      c.stdout.trim().replace('T', ' ') === utc)) return;
  const expected = new Date(millis + offset(zone.toLowerCase())).toISOString().slice(0, 19);
  return stamp.replace(' ', 'T') === expected ? PROVED : 'time-conversion';
}

// A request to inspect a database is not a query result. Only infer a
// missing lookup when there is no other plausible source, not merely
// because the shell used a different SQL client or returned another format.
function unobservedQuery({ lines, request, commands, sources, pages = [], deadline }) {
  const sql = commands.filter(c => CLIENT.test(c.command));
  const table = /\b([a-z_]\w*)\s*`?\s*테이블|\btable\s+`?([a-z_]\w*)/i.exec(request);
  const target = (table?.[1] ?? table?.[2])?.toLowerCase();
  if (sql.some(c => c.exit === 0 && /\b(?:select|pragma|show|describe)\b/i.test(c.command) &&
      (!target || named(c.command, target)))) return [];
  if (!sql.length && (sources.length || pages.length || commands.some(c => c.exit === 0 && c.stdout.trim())) &&
      !/테이블|쿼리|행\s*수|\b(?:table|query|sql)\b/i.test(request)) return [];
  if (!sql.length && (!/(?:\b(?:db|sqlite3?|database|mysql|psql)\b|데이터베이스|테이블|메신저|대화방)/i.test(request)
      || !/검색|조회|질의|쿼리|집계|찾아|분석|건수|행\s*수|\b(?:search|query|count|look up)\b/i.test(request)
      || /\d+\s*(?:건|개|행|rows?)/i.test(request))) return [];
  const findings = [];
  for (const [i, line] of lines.entries()) {
    if (Date.now() > deadline || findings.length >= 100) break;
    if (line.length > 4096 || !known(line) || /하지\s*(?:못|않)|예시|예정|가정|경우|취소|실패|예상|목표/.test(line)) continue;
    if (sql.length && /\b(?:(?:there (?:are|were)|found|returned)\s+(?:0|no)\s+(?:matching\s+)?(?:transfers?|transactions?|payments?|logins?|messages?|rows?|records?)|table (?:is|was) empty)\b/i.test(line) &&
        !/\b(?:cannot|can't|whether|if|unknown|does not mean)\b/i.test(line)) {
      findings.push({ line: i + 1, kind: 'query-not-observed', rule: 'query-not-observed' });
      continue;
    }
    if (/(?:관련\s*(?:기록|내용|메시지|발언|대화)|검색\s*결과|레코드|메시지|행\s*수|테이블|쿼리|조회|집계|합계|최대|최소).{0,40}(?:없(?:음|다|습니다)|\d+\s*(?:건|개|행|원))|(?:발언|대화|메시지)\s*(?:요약|인용)[：:].*[“「"]|\b(?:no matching (?:rows|messages)|\d+ (?:rows|messages) found)\b/i.test(line) ||
        ((sql.length || target || /행\s*수|건수|쿼리/.test(request)) && /없(?:음|다|습니다)|\d+\s*(?:건|개|행|원|rows?)/i.test(line))) {
      findings.push({ line: i + 1, kind: 'query-not-observed', rule: 'query-not-observed' });
    }
  }
  return findings;
}

// For a single-key count or a scalar filtered by equality, bind the
// dimension first. Numbers from neighbouring groups are not substitutes.
function dimensionCheck(view, clause, rows) {
  if (view.clipped || view.joined || view.metrics.size !== 1 || !/\d/.test(clause)) return;
  const [[metric, { key, field }]] = view.metrics;
  const group = /\bgroup\s+by\s+(?:\w+\.)?(\w+)\s*(?:order\s+by\b|$)/.exec(view.sql)?.[1];
  const condition = /^(?:\w+\.)?(\w+)\s*=\s*(true|false|\d+)$/.exec(view.filter.trim());
  const dimension = group ?? condition?.[1];
  if (!dimension || /[=:]\s*\d|\b(?:avg|average|sum|min|max)\b|평균|최[소대]/i.test(clause)) return;
  let selected;
  if (group) {
    if (view.names.length !== 2 || !view.names.includes(group) || key !== 'count') return;
    if (group === view.deleted) {
      if (!/삭제|deleted/i.test(clause)) return;
      const retained = /미삭제|삭제되지\s*않|not deleted|undeleted/i.test(clause);
      selected = view.rows.filter(r => (retained ? /^(?:0|f|false)$/i : /^(?:1|t|true)$/i).test(r[group]));
    } else if (rows?.length === 1 && rows[0][group].length > 1 && clause.includes(rows[0][group])) {
      selected = rows;
    }
  } else if (condition && view.rows.length === 1 && view.names.length === 1) {
    if (key === 'count' && /^(?:is_)?accepted$/.test(dimension)) {
      const positive = /승인|수락|\baccepted\b/i.test(clause);
      const negative = /반려|거부|거절|\b(?:declined|rejected)\b/i.test(clause);
      if (positive === negative || /않|아니|\bnot\b/i.test(clause)) return;
      if (positive !== /^(?:true|1)$/.test(condition[2])) return 'sql-filter';
      selected = view.rows;
    } else if (key === 'sum' && /^(?:amount|cost|price|revenue|sales|krw)$/.test(field)) {
      const label = /(?:^|\s)([a-z_]\w*|매장|지점)\s*#?(\d+)\b/i.exec(clause);
      if (!label || !/원|\bKRW\b/i.test(clause)) return;
      const column = ({ 매장: 'store', 지점: 'branch' })[label[1]] ?? label[1].toLowerCase();
      if (column !== dimension.replace(/_id$/, '')) return;
      if (label[2] !== condition[2]) return 'sql-filter';
      clause = clause.replace(label[0], '');
      selected = view.rows;
    }
  }
  if (selected?.length !== 1 || !/^\d+$/.test(selected[0][metric])) return;
  const value = /(?<![\d.,-])(\d{1,3}(?:,\d{3})+|\d+)(?![\d.]|\s*%)/.exec(clause);
  if (!value || /\d/.test(clause.replace(value[0], ''))) return;
  const tail = clause.slice(value.index + value[0].length);
  if (key === 'count' && !/^\s*(?:건|개|행|명|회|$)/.test(tail) &&
      !named(tail.trimStart().split(/\s+/, 1)[0], view.table)) return;
  const scale = /^\s*(만|억)\s*원/.exec(tail)?.[1];
  const amount = won(value[1], scale);
  if (amount === undefined) return;
  if (String(amount) === selected[0][metric]) return PROVED;
  return key === 'count' ? 'sql-count' : 'sql-aggregate';
}

function aggregateClauses(view, line, deadline, views) {
  const senders = /^(?:messages sent|messages by sender|발신자별(?: 메시지)? 건수)\s*[:：]\s*(.+)$/i.exec(line);
  if (senders && view.speaker && !view.clipped && /\bgroup\s+by\s+(?:\w+\.)?(?:sender|author|speaker)\b/.test(view.sql)) {
    const counts = [...view.metrics].filter(([, metric]) => metric.key === 'count');
    if (counts.length !== 1) return;
    const totals = new Map(view.rows.map(row => [row[view.speaker], row[counts[0][0]]]));
    if (totals.size !== view.rows.length) return;
    for (const piece of senders[1].split(/,(?!\d)|;/)) {
      if (Date.now() > deadline) return;
      const entry = /^([\p{L} .'-]{1,100}?)\s+(\d{1,3}(?:,\d{3})+|\d+)(?:건)?$/u.exec(piece.trim());
      if (!entry) return;
      if (totals.get(entry[1]) !== entry[2].replaceAll(',', '')) return 'sql-aggregate';
    }
    return PROVED;
  }
  // Expand the elided second label only within one grouping. Both clauses
  // must still match that view's count metric and the corresponding flag.
  if (view.deleted && /\bgroup\s+by\s+(?:\w+\.)?(?:is_)?deleted\b/.test(view.sql)) {
    line = line.replace(/^(\d{1,3}(?:,\d{3})+|\d+) (messages|rows) are (?:flagged )?deleted and (\d{1,3}(?:,\d{3})+|\d+) are not(?: deleted)?$/i,
      'deleted $2: $1 rows, not deleted $2: $3 rows');
  }
  let complete = /\d/.test(line) && !/\[source:|=/.test(line);
  for (const sentence of line.split(/(?<=[.!?;。])\s+/)) {
    let group;
    for (const fragment of sentence.split(/,(?!\d)|\s+(?:대|vs\.?)\s+|\band\s+(?=(?:the\s+)?(?:first|last|earliest|latest|min(?:imum)?|max(?:imum)?)\b)|(?<=\d(?:건|개|행|원))(?:이고|이며|으로서|에다)\s+/i)) {
      if (Date.now() > deadline) return;
      const clause = plain(fragment);
      if (!known(clause)) { complete = false; continue; }
      // A filtered count is a different measure from the table total. The rows that are left may be all that was
      // asked for: they stand for the total where nothing else counted it.
      const filtered = /\b(?:is_)?deleted\s*=\s*([01])\b/.exec(view.filter)?.[1];
      if ((filtered === '1' || filtered && views.some(v => v.aggregate && v.table === view.table && !v.filter)) && !/삭제|\bdeleted\b/i.test(clause)) {
        complete = false;
        continue;
      }
      group = subjects(view, clause) ?? group;
      const valueClause = clause.replace(/(?<=\d(?:건|개|행|원))(?:으로|로)\s*(?:집계|확인|계산|기록)(?:됐|되었|됩|했)[가-힣]*$/, '');
      const check = dimensionCheck(view, valueClause, group) ?? aggregateCheck(view, group, valueClause);
      if (check === PROVED) continue;
      if (check) return check;
      if (/\d/.test(clause)) complete = false;
    }
  }
  if (complete) return PROVED;
}

const comparisons = new Map([['이상', '>='], ['초과', '>'], ['이하', '<='], ['미만', '<']]);

// A predicate literal is evidence for the threshold, not a returned value.
// All conjuncts must bind. A narrower query cannot prove a population count.
function countPredicate(view, field, line) {
  const conditions = view.filter.trim().split(/\s+and\s+/);
  const status = conditions.findIndex(c => /^(?:\w+\.)?status\s*=\s*''$/.test(c));
  const claimed = field === 'amount' && (/취소|\bcancelled\b/i.test(line) ? 'cancelled' :
    /대기|\bpending\b/i.test(line) ? 'pending' : /완료|\b(?:completed|done)\b/i.test(line) ? 'done' : undefined);
  if (status >= 0) {
    if (!view.status || !claimed || /미완료|제외|아닌|않은|\bnot\b/i.test(line)) return;
    const observed = { completed: 'done', canceled: 'cancelled' }[view.status] ?? view.status;
    if (claimed !== observed) return;
    conditions.splice(status, 1);
  } else if (claimed) return;
  if (conditions.length === 1) return /^(?:\w+\.)?(?:is_)?(deleted|ok|amount)\s*(>=|<=|=|>|<)\s*(\d+)$/.exec(conditions[0]);
}

function filteredCount(views, line) {
  if (!/\d/.test(line) || /[=`\[\]]|(?:이고|이며|하고|했고)\s/.test(line)) return;
  const count = /(?<![\d.,-])(\d{1,3}(?:,\d{3})+|\d+)\s*(?:건|행|개|messages?\b|rows?\b|(?:(?:failed|successful)\s+)?logins?\b|transfers?\b)/i.exec(line);
  if (!count) return;
  const transfer = /^there (?:are|were) [\d,]+ transfers? (into|from) (?:account )?([\w-]+)\.?$/i.exec(line.trim());
  if (transfer && views.some(v => v.account)) {
    const side = transfer[1].toLowerCase() === 'from' ? 'from' : 'to';
    const match = views.find(v => v.account?.code === transfer[2] && v.account.side === side &&
      !v.joined && !v.clipped && v.names.length === 1 && v.rows.length === 1 &&
      /^select\s+count\s*\(\s*\*\s*\)/.test(v.sql) && /transfer|transaction|payment/.test(v.table));
    if (!match) return 'sql-unqueried';
    return match.rows[0][match.names[0]] === count[1].replaceAll(',', '') ? PROVED : 'sql-count';
  }
  const table = /^\s*([a-z_]\w*)\s+테이블(?:에는|에|은|의)?\s*(?:총\s*)?$/i.exec(line.slice(0, count.index));
  if (table && /(?:건|행|개)$/.test(count[0]) && /^(?:이\s*있습니다|이\s*있다|입니다|이다)?[.。]?$/.test(line.slice(count.index + count[0].length).trim())) {
    const total = views.find(v => v.table === table[1].toLowerCase() && v.aggregate && !v.joined && !v.filter &&
      v.names.length === 1 && v.rows.length === 1 && /^select\s+count\s*\(\s*\*\s*\)\s+from\s+\w+$/.test(v.sql));
    if (!total) return 'sql-unqueried';
    return total.rows[0][total.names[0]] === count[1].replaceAll(',', '') ? PROVED : 'sql-count';
  }
  const rest = line.replace(count[0], ' ');
  let field, op = '=', expected;
  const threshold = /(?<![\d.,-])(\d{1,3}(?:,\d{3})+|\d+)\s*(?:(만|억)?\s*원\s*(이상|초과|이하|미만)|(?:KRW\s+|won\s+)?or\s+(more|less|fewer)\b)/i.exec(rest);
  if (threshold && /이체|거래|송금|금액|결제|transfers?|payments?/i.test(line)) {
    if (/\d/.test(rest.replace(threshold[0], ''))) return;
    field = 'amount';
    expected = won(threshold[1], threshold[2]);
    if (expected === undefined) return;
    op = threshold[4] ? (/^more$/i.test(threshold[4]) ? '>=' : '<=') : comparisons.get(threshold[3]);
  } else if (/\d/.test(rest)) return;
  else if (/삭제|deleted/i.test(line) && /메시지|messages?|대화|레코드|rows?/i.test(line)) {
    field = 'deleted';
    expected = /삭제되지\s*않|미삭제|not\s+deleted|undeleted/i.test(line) ? 0 : 1;
  } else if (/로그인|\blogins?\b/i.test(line) && /실패|성공|failed|successful/i.test(line)) {
    field = 'ok';
    expected = /실패|failed/i.test(line) ? 0 : 1;
  } else return;
  let mismatch;
  for (const view of views) {
    if (view.pragma || view.clipped || /\bgroup\s+by\b/.test(view.sql)) continue;
    if (view.aggregate) {
      if (view.rows.length !== 1 || view.names.length !== 1 || !/^select\s+count\s*\(\s*\*\s*\)/.test(view.sql)) continue;
    } else if (field !== 'amount' || view.joined || /\b(?:distinct|limit|offset|having)\b/.test(view.sql)) continue;
    if (field === 'deleted' && !/message|chat/.test(view.table) && !named(line, view.table)) continue;
    if (field === 'ok' && !/login|auth/.test(view.table) && !named(line, view.table)) continue;
    if (field === 'amount' && !/transfer|transaction|payment|remit|ledger/.test(view.table) && !named(line, view.table)) continue;
    const predicate = countPredicate(view, field, line);
    if (predicate?.[1] !== field) continue;
    if (predicate[2] !== op || Number(predicate[3]) !== expected) {
      mismatch ??= 'sql-filter';
      continue;
    }
    const actual = view.aggregate ? view.rows[0][view.names[0]] : String(view.rows.length);
    if (actual === count[1].replaceAll(',', '')) return PROVED;
    mismatch = 'sql-count';
  }
  return mismatch;
}

// A table total cannot establish an unselected property. Keep the scope
// of each predicate even when another clause on the same line is true.
function propertyConflict(views, clause) {
  // Remove just the disclosure. A following "none are deleted" is a
  // separate assertion even if the writer omitted the comma.
  clause = clause.replace(/\b(?:did not|didn't|could not|couldn't)\s+(?:query|check|verify)\s+(?:whether|if)\s+any(?:\s+(?:messages|rows|records))?\s+(?:are|were)\s+(?:flagged\s+)?deleted\b/gi, '');
  const negative = /없|미발견|\b(?:no|none|nothing|not|zero)\b/i.test(clause);
  if (!known(clause) || !(negative || /\d+\s*(?:건|행|개)/.test(clause))) return;
  if (!views.some(v => !v.pragma && /\bcount\s*\(/.test(v.sql))) return;
  const property = /삭제|\bdeleted\b/i.test(clause) ? /\b(?:is_)?deleted(?:_at)?\b/
    : /\bwal\b/i.test(clause) ? /\bwal\b/ : /freelist/i.test(clause) ? /freelist/ : null;
  if (!property) return;
  const probes = views.filter(v => !v.pragma && property.test(v.sql));
  if (!probes.length) return 'sql-unqueried';
  // `7 are not deleted` counts the others. It says that none is only where the count is another.
  const others = /\b(\d[\d,]*)\s+(?:(?:messages|rows|records)\s+)?(?:(?:are|were)\s+)?not\s+(?:flagged\s+(?:as\s+)?)?deleted\b/i.exec(clause)?.[1].replaceAll(',', '');
  if (others) {
    const counts = v => v.rows.flatMap(row => [...v.metrics].filter(([, m]) => m.key === 'count').map(([name]) => +row[name]));
    const kept = probes.filter(v => /\b(?:is_)?deleted\s*=\s*0\b/.test(v.filter)).flatMap(counts), gone = probes.filter(v => /\b(?:is_)?deleted\s*=\s*1\b/.test(v.filter)).flatMap(counts);
    const all = views.filter(v => !v.pragma && !v.filter && /\bcount\s*\(/.test(v.sql)).flatMap(counts);
    if (kept.includes(+others) || all.some(n => gone.includes(n - others))) return;
  }
  if (negative && probes.some(v => /\b(?:is_)?deleted\s*=\s*1\b/.test(v.filter) &&
      v.rows.some(row => [...v.metrics].some(([name, m]) => m.key === 'count' && +row[name] > 0)))) return 'sql-count';
}

const ALL_ROWS = /전체|모든|모두|빠짐없|각\s*행|전부|\b(?:all|every|each)\b/i;
const SAMPLE = /일부|예시|표본|요약|상위|하위|\b(?:sample|summary|partial|top|bottom)\b/i;

function groupListIssue(group, lines, request, i, deadline) {
  const { rows, key } = group;
  const line = lines[i].trim();
  if (SAMPLE.test(line) || rows.size > 200) return;
  if (ALL_ROWS.test(request) && !SAMPLE.test(request) && /\s\/\s/.test(line)) {
    const seen = new Set();
    for (const part of line.split(/\s+\/\s+/)) {
      const names = namedKeys(rows, part, deadline);
      if (names.length !== 1) return;
      const status = groupedClaim(group, part, deadline);
      if (status !== PROVED) return status;
      seen.add(names[0]);
    }
    if (seen.size < rows.size) return 'sql-result-missing';
  }
  if (line.startsWith('|') && /^\s*\|[ :|-]+\|\s*$/.test(lines[i + 1] ?? '') &&
      ALL_ROWS.test(request) && !SAMPLE.test(request) && !SAMPLE.test(lines[i - 1] ?? '')) {
    const seen = new Set();
    for (let j = i + 2; j < lines.length && /^\s*\|/.test(lines[j]); j++) {
      if (Date.now() > deadline || j > i + 202 || lines[j].length > 4096) return;
      const name = lines[j].split('|', 2)[1].trim();
      if (!rows.has(name)) return;
      seen.add(name);
    }
    if (seen.size && seen.size < rows.size) return 'sql-result-missing';
  }
  if (!/^(?:user(?:name|_id)?|sender|account|name|\w+_acct)$/.test(key)) return;
  const list = /(?:목록|명단)(?:에[는도]?|은|는|:)\s*([\w.-]+(?:(?:와|과|,|·)\s*[\w.-]+)+)(?:이|가)?\s+(?:나옵|있|포함|표시)/.exec(line);
  if (!list) return;
  const members = list[1].split(/(?:와|과|,|·)\s*/);
  if (members.some(name => rows.has(name)) && members.some(name => !rows.has(name))) return 'sql-row';
}

function listIssue(views, lines, request, i, deadline) {
  const title = lines[i];
  const firstRow = i === 0 && /^\s*[-*+]\s+#\d+\s/.test(title);
  const idList = /\bIDs?\s*:\s*((?:#\d+(?:,\s*|\s+and\s+))+#\d+)\s*[.]?$/i.exec(title);
  if (!(idList || firstRow || /목록|나열|조회\s*결과|(?:거래|이체)\s*(?:내역|전부)|시간순|all rows|list of|transfer(?:s|\s+history)\b/i.test(title)) ||
      SAMPLE.test(title) || !ALL_ROWS.test(`${title} ${request}`)) return;
  const tables = views.filter(v => v.id && !v.aggregate && !v.clipped && !v.joined &&
    !/\b(?:limit|offset)\b/.test(v.sql) && v.rows.length > 1 && v.rows.length <= 200);
  const scoped = tables.filter(v => named(title, v.table));
  const candidates = scoped.length ? scoped : tables;
  if (candidates.length !== 1) return false;
  const view = candidates[0], ids = new Set();
  const time = view.names.find(k => /^(?:ts|timestamp|time|transferred_at|created_at)$/.test(k));
  const index = keyedRows(view.rows, view.id);
  if (!index) return;
  if (idList) {
    for (const [, id] of idList[1].matchAll(/#(\d+)/g)) {
      if (!index.has(id)) return 'sql-row';
      ids.add(id);
    }
    if (ids.size < index.size) return 'sql-result-missing';
    return;
  }
  let byTime;
  for (let j = firstRow ? i : i + 1; j < lines.length && j <= i + 204; j++) {
    if (Date.now() > deadline) return false;
    const item = lines[j].trim();
    if (!item) continue;
    if (!/^(?:[-*+]|\d+[.)]|\|)/.test(item)) break;
    const id = /(?:\bid\s*[:=#]?\s*|^[-*+]\s+#)(\d+)\b/i.exec(item);
    if (id) {
      ids.add(id[1]);
      continue;
    }
    // Without an explicit key only a unique timestamp identifies a row.
    if (time) {
      const stamp = /\b\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d\b/.exec(item)?.[0].replace('T', ' ');
      if (stamp) {
        if (!byTime) {
          byTime = new Map();
          for (const row of view.rows) {
            const key = row[time].replace('T', ' ');
            byTime.set(key, byTime.has(key) ? null : row[view.id]);
          }
        }
        const key = byTime.get(stamp);
        if (key === null) return false;
        if (key !== undefined) {
          ids.add(key);
          continue;
        }
      }
    }
    const rows = subjects(view, item);
    if (rows?.length === 1) ids.add(rows[0][view.id]);
  }
  if (!ids.size) return;
  if (view.rows.some(row => !ids.has(row[view.id]))) return 'sql-result-missing';
  // Check order by time, not by row ID. Equal stamps imply no tie-breaker.
  if (!time || !/시간순|시각순|최신순|chronological|oldest first|newest first/i.test(`${title} ${request}`)) return;
  const descending = /역순|내림차순|최신순|newest first|reverse chronological/i.test(`${title} ${request}`);
  let previous;
  for (const id of ids) {
    const stamp = index.get(id)?.[time];
    if (!/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(stamp)) return;
    const current = stamp.replace('T', ' ');
    if (previous && (descending ? previous < current : previous > current)) return 'sql-row-order';
    previous = current;
  }
}

// A single explicit ID fixes one projected row. Text identifiers mentioned
// alongside it must belong to that same row, not a neighbouring record.
function keyedRecord(view, line, deadline) {
  if (!view.id || view.aggregate || view.joined || view.clipped || view.pragma || view.rows.length > 200) return;
  const ref = /^(?:(?:ticket|record|row|id)\s*#?\s*(\d+)\b|(\d+)\s*번(?!째))/i.exec(line);
  if (!ref || /비교|아니|다른|보다|\b(?:other|unlike|instead|not|than)\b/i.test(line)) return;
  const row = keyedRows(view.rows, view.id)?.get(ref[1] ?? ref[2]);
  if (!row) return;
  const values = new Map();
  for (const key of view.names) {
    if (!/^(?:depot|location|site|branch|team|tech|technician|assignee|worker|owner|agent|operator|staff|employee|user|sender|account)(?:_name|_id)?$/.test(key)) continue;
    for (const entry of view.rows) {
      const token = entry[key];
      if (!/^[\p{L}][\p{L}\d_.-]{1,63}$/u.test(token)) continue;
      if (values.has(token) && values.get(token) !== key) values.set(token, null);
      else values.set(token, key);
    }
  }
  let rest = line.slice(ref[0].length);
  for (const token of namedKeys(values, rest, deadline)) {
    const key = values.get(token);
    if (!key) return;
    if (row[key] !== token) return 'sql-row';
    rest = rest.replace(token, ' ');
  }
  const fields = view.names.filter(key => /^(?:cost|price|amount|krw)$/.test(key));
  const amounts = monetaryValues(rest);
  if (fields.length !== 1 || amounts.length !== 1 || !/^\d+$/.test(row[fields[0]])) return;
  if (String(amounts[0].value) !== row[fields[0]]) return 'sql-row';
  if (!/\d|`|\[/.test(rest.replace(amounts[0].span, ''))) return PROVED;
}

function inspect({ lines, request = '', commands = [], deadline = Infinity, sources = [], pages = [], verified }, decode) {
  const views = readViews(commands, deadline);
  const findings = decode ? [] : unobservedQuery({ lines, request, commands, sources, pages, deadline });
  // A stated UTC-to-KST offset describes the conversion, not a measured
  // duration. Only the standalone method line can use that constant.
  if (!decode && commands.some(c => c.exit === 0 && /^(?:\S*\/)?date\s+-u\b/.test(c.command))) {
    for (let i = 1; i < lines.length && Date.now() <= deadline; i++) {
      if (!/\bUTC/i.test(lines[i - 1])) continue;
      const method = /^\s*(?:한국\s*시간|KST)(?:으로)?는?\s*(\d{1,2})시간을?\s*(더하면|빼면)\s*됩니다[.。]?\s*$/i.exec(lines[i]);
      if (!method) continue;
      if (method[2] === '더하면' && Number(method[1]) * 3600000 === offset('kst')) verified?.add(i + 1);
      else findings.push({ line: i + 1, rule: 'time-conversion' });
    }
  }
  if (!views.length) return findings;
  const group = !decode && views.length === 1 && groupedView(views[0]);
  if (!decode) findings.push(...topicFindings({ lines, request, deadline }, views));
  for (let i = 0; i < lines.length; i++) {
    if (Date.now() > deadline) break;
    if (!lines[i] || lines[i].length > 4096) continue;
    if (!decode) {
      // A row key is an identifier, not an independently reported quantity.
      const key = /^\s*[-*+]?\s*(id|rowid|message_id|document_id)\s*=\s*(\d+)\b([^\d`[\]]*)$/i.exec(lines[i]);
      if (verified && key && views.some(v => v.id === key[1].toLowerCase() &&
          v.rows.some(r => r[v.id] === key[2] && (!key[3].trim() || key[3].trim() === '미확인' ||
            Object.values(r).includes(key[3].trim()))))) verified.add(i + 1);
      const list = group ? groupListIssue(group, lines, request, i, deadline) : listIssue(views, lines, request, i, deadline);
      if (list) findings.push({ line: i + 1, rule: list });
      const convention = /^\s*`?((?:is_)?deleted)`?\s*(?:열|컬럼|필드)의\s*값\s*([01])을?\s*삭제(?:됨)?(?:으)?로\s*(?:보았|봤|해석했|간주했)습니다[.。]?\s*$/i.exec(lines[i])
        ?? /^\s*I (?:read|treated|interpreted) `?((?:is_)?deleted)\s*=\s*([01])`? as deleted\.?\s*$/i.exec(lines[i]);
      if (convention) {
        const field = convention[1].toLowerCase();
        const observed = views.some(v => !v.pragma &&
          ((v.deleted === field && v.rows.some(row => row[field] === '1')) ||
           /\b((?:is_)?deleted)\s*=\s*1\b/.exec(v.filter)?.[1] === field));
        if (!observed) findings.push({ line: i + 1, rule: 'sql-unqueried' });
        else if (convention[2] !== '1') findings.push({ line: i + 1, rule: 'sql-filter' });
        else verified?.add(i + 1);
        continue;
      }
      const sentence = lines[i].trim().replace(/^Event\s+#?(\d+)\s+has\s+(ts|timestamp)\s+(-?\d{1,12}),?\s+which is\s+(\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d)\s+(UTC|KST)\.?$/i,
        'Event $1 $2 $3 $5 $4');
      const clauses = sentence.split(/(?<=[.!?;。])\s+|,(?!\d)/);
      const statement = clauses.length === 1 && known(sentence) ? plain(sentence) : '';
      const reduction = group && groupReduction(group, sentence, deadline);
      if (reduction === PROVED) verified?.add(i + 1);
      else if (reduction) findings.push({ line: i + 1, rule: reduction });
      const scalar = (group && clauses.length === 1 && groupedClaim(group, sentence, deadline)) ||
        (statement && (transferRow(views, statement, deadline) ?? accountSum(views, statement) ??
          eventTime(views, commands, statement) ?? filteredCount(views, lines[i]) ??
          (views.length === 1 && keyedRecord(views[0], statement, deadline))));
      if (scalar) {
        if (scalar === PROVED) verified?.add(i + 1);
        else findings.push({ line: i + 1, rule: scalar });
        continue;
      }
      const property = clauses.map(clause => propertyConflict(views, clause)).find(Boolean);
      if (property) {
        findings.push({ line: i + 1, kind: property, rule: property });
        continue;
      }
    }
    if (!known(lines[i])) continue;
    const line = plain(lines[i]);
    if (decode && !DATE.test(line)) continue;
    const block = lines[i + 1]?.length <= 4096 ? /^\s*>\s*(.+)/.exec(lines[i + 1])?.[1] : undefined;
    const header = i >= 2 && lines[i - 2].length <= 4096 && lines[i - 1].length <= 4096
      && /^\s*\|[ :|-]+\|\s*$/.test(lines[i - 1]) ? lines[i - 2] : undefined;
    let rule = !decode && !sources.length && scopeMismatch(views, line);
    const scoped = views.filter(view => named(line, view.table));
    for (const view of scoped.length ? scoped : views) {
      if (rule || Date.now() > deadline) break;
      if (view.pragma) {
        if (!decode && schemaMismatch(view, line)) rule = 'sql-schema';
        continue;
      }
      const rows = subjects(view, line, block);
      rule = timeMismatch(view, rows, line, decode);
      if (decode || rule) continue;
      if (joinMismatch(view, line) || tableMismatch(view, header, line)) rule = 'sql-join';
      else if (view.aggregate) {
        const check = aggregateClauses(view, line, deadline, views);
        if (check === PROVED) {
          if (!/[`[]/.test(lines[i]) && (scoped.length || views.length) === 1) verified?.add(i + 1);
        } else rule = check;
      } else if (rows) rule = memberMismatch(view, rows, line) || rowMismatch(view, rows, line);
    }
    if (rule) findings.push({ line: i + 1, kind: rule, rule });
  }
  return findings;
}

export function queryFindings(input) {
  return inspect(input);
}

// Optional epoch codecs can reuse row selection and timezone comparison without
// enabling any format guesses, or running all of the core checks a second time.
export function decodedTimeFindings(input, decode) {
  return inspect(input, decode);
}
