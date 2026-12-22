// The evidence a conversation holds (docs/evidence-markers.md §1-2), built from the host's
// transcript only: every read and command in call order gets an id (E1, E2 …), a grade and a
// scope. Nothing is reopened or rerun. Text is kept for the length of one Stop and is never
// written anywhere.

import { createHash } from 'node:crypto';
import { isAbsolute, posix } from 'node:path';
import { CHANGES, readCommand, writesUnnamed, writtenNames } from './commands.mjs';
import { chatDay, clean, dateChat, fileTable, outputTables } from './records.mjs';

const READ_TOOLS = new Set(['read_file', 'view_file']);
const SEARCH_TOOLS = new Set(['grep_search', 'search_in_file']);
const WRITE_TOOLS = new Set(['write_file', 'edit_file', 'write_to_file', 'replace_file_content', 'multi_replace_file_content']);
const MAX_LINE = 8 * 1024 * 1024;
const TEXT_MAX = 1024 * 1024;
const TRUNCATED = /\[(?:output )?truncated[^\]\n]*\]|<truncated[^>\n]*>|\.\.\. ?\(?\d+ (?:more )?(?:lines?|bytes|chars?|characters) (?:omitted|truncated|hidden)|output (?:was )?truncated|\[\.\.\.\s*\d+[^\]\n]*\]/i;
const INSPECTORS = new Set(['exiftool', 'pdfinfo', 'mdls', 'stat', 'file']);

const hostString = (value) => {
  if (typeof value !== 'string' || !value.startsWith('"') || !value.endsWith('"')) return value;
  try { return JSON.parse(value); } catch { return value; }
};
const pathKey = (key) => /^(?:absolute_?path|path|target_?file|file_?path|file|filename|search_?path)$/i.test(key);
const leaf = (path) => String(path).replaceAll('\\', '/').split('/').pop();

function pathOf(args) {
  for (const [key, value] of Object.entries(args ?? {})) if (pathKey(key) && typeof value === 'string' && value.trim()) return hostString(value).replace(/^file:\/\//, '');
  return '';
}

// One spelling per file: absolute where the call says where it ran, with `.` and `..` folded.
function place(path, cwd) {
  const p = String(path).replaceAll('\\', '/');
  if (!p) return '';
  return posix.normalize(isAbsolute(p) || /^[A-Za-z]:\//.test(p) ? p : cwd ? posix.join(cwd.replaceAll('\\', '/'), p) : p);
}

export function evidenceStore(bytes, { workspace = '', deadline = Infinity } = {}) {
  const items = [], writes = [], pending = new Map(), tasks = new Map(), scripts = new Map();
  // `path` as a command may name files by pattern: `*.csv`, `logs/**/a?.txt`.
  const PATTERN = /[*?]/;
  const patterns = new Map();
  const patternOf = (path) => {
    if (!patterns.has(path)) patterns.set(path, new RegExp(`^${path.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?|\*|\?/g, (m) => (m === '?' ? '[^/]' : m === '*' ? '[^/]*' : '.*'))}$`, 'u'));
    return patterns.get(path);
  };
  const cwd0 = workspace ? workspace.replaceAll('\\', '/') : '';
  let steps = 0, room = 16 * TEXT_MAX, request = '';
  for (let pos = 0; pos < bytes.length;) {
    const end = bytes.indexOf(10, pos);
    if (end < 0) break;
    if (end - pos > MAX_LINE || ++steps > 8192 || Date.now() > deadline) return null;
    let row;
    try { row = JSON.parse(bytes.toString('utf8', pos, end)); } catch { return null; }
    pos = end + 1;
    if (row.type === 'USER_INPUT') {
      if (typeof row.content === 'string') request += `\n${row.content.slice(0, 64 * 1024)}`;
    } else if (row.type === 'PLANNER_RESPONSE') {
      const calls = Array.isArray(row.tool_calls) ? row.tool_calls : [];
      for (const [i, call] of calls.entries()) {
        const step = row.step_index + i + 1;
        let args;
        try { args = typeof call.args === 'string' ? JSON.parse(call.args) : call.args; } catch { args = {}; }
        const name = call.name;
        if (WRITE_TOOLS.has(name)) {
          const path = place(pathOf(args), cwd0);
          // A script written here may write files of its own when it is run later.
          const code = Object.values(args ?? {}).filter((v) => typeof v === 'string' && v.length > 8).join('\n');
          if (path) scripts.set(leaf(path), { names: writtenNames(code), unnamed: writesUnnamed(code), code: code.slice(0, 65536) });
          pending.set(step, { write: path, called: steps, code: code.slice(0, 65536) });
          continue;
        }
        if (name !== 'run_command' && !READ_TOOLS.has(name) && !SEARCH_TOOLS.has(name)) continue;
        const item = { n: items.length + 1, id: `E${items.length + 1}`, called: steps, at: Infinity, status: null, exit: undefined, text: '' };
        if (name === 'run_command') {
          const line = hostString(Array.isArray(args?.CommandLine) ? args.CommandLine.join(' ') : args?.CommandLine ?? '');
          const cwd = place(hostString(args?.Cwd ?? '') || cwd0, '');
          const info = readCommand(String(line));
          const mine = info.grade === 'primary' ? [] : [...scripts].filter(([name]) => String(line).includes(name)).map(([, script]) => script);
          // `made`: the words of this conversation that produced the output, for telling a value
          // it typed in from one its code worked out.
          Object.assign(item, { tool: 'command', command: String(line), key: String(line).replace(/\s+/g, ' ').trim(), info, cwd,
            operands: info.operands.map((p) => place(p, cwd)), words: info.words.map((p) => place(p, cwd)), targets: info.writes.map((p) => place(p, cwd)),
            copies: info.copies.map((c) => ({ from: place(c.from, cwd), to: place(c.to, cwd) })), fed: info.fed.map((f) => ({ path: place(f.path, cwd), from: f.from })),
            loose: mine.flatMap((script) => script.names), opaque: info.opaque || mine.some((script) => script.unnamed),
            made: [String(line), ...mine.map((script) => script.code)].join('\n') });
        } else if (READ_TOOLS.has(name)) {
          const path = place(pathOf(args), cwd0);
          const range = JSON.stringify(Object.entries(args ?? {}).filter(([key]) => /^(?:start_?line|end_?line|offset|limit|range)$/i.test(key)).sort());
          Object.assign(item, { tool: 'read', path, key: path, ranged: range !== '[]', range, operands: [path], targets: [] });
        } else {
          const path = place(pathOf(args), cwd0);
          Object.assign(item, { tool: 'search', path, key: `search ${JSON.stringify(args ?? {})}`, operands: [path], targets: [],
            query: String(args?.Query ?? args?.query ?? args?.Pattern ?? args?.pattern ?? '') });
        }
        item.step = step;
        items.push(item);
        pending.set(step, { item });
      }
    } else if (row.type === 'GENERIC' && pending.has(row.step_index)) {
      const call = pending.get(row.step_index);
      if (call.write !== undefined) {
        pending.delete(row.step_index);
        if (row.status === 'DONE' && call.write) writes.push({ path: call.write, leaf: leaf(call.write), at: steps, called: call.called, typed: true, made: call.code });
        continue;
      }
      const { item } = call;
      item.status = row.status;
      if (row.status === 'RUNNING') {
        const task = /^Tool is running as a background task with task id: ([\da-f-]{36}\/task-\d+)\r?$/im.exec(row.content ?? '')?.[1];
        if (task) tasks.set(task, item);
        continue;
      }
      pending.delete(row.step_index);
      settle(item, row.content, row.exit_code);
      // Neither copy of the host's log has this result whole.
      if (row.unreadable) item.unseen = true;
    } else if (row.type === 'SYSTEM_MESSAGE' && tasks.size && typeof row.content === 'string') {
      const header = row.content.split(/^Command output:/m, 1)[0];
      const task = /Task id "([\da-f-]{36}\/task-\d+)" finished with result:/i.exec(header);
      const code = /^Command exited with code (-?\d{1,10})\.\r?$/m.exec(header)?.[1];
      if (task && tasks.has(task[1]) && code !== undefined) {
        const item = tasks.get(task[1]);
        tasks.delete(task[1]);
        item.status = 'DONE';
        settle(item, row.content, Number(code));
      }
    }
  }

  function settle(item, content, exit) {
    item.at = steps;
    item.exit = Number.isSafeInteger(exit) ? exit : undefined;
    const raw = typeof content === 'string' ? content : '';
    // The content check of an id is over the result as the host gave it, `\r\n` read as `\n`.
    item.hash = createHash('sha256').update(raw.replace(/\r\n?/g, '\n')).digest('hex').slice(0, 4);
    if (raw.length > TEXT_MAX || raw.length > room) { item.lost = true; return; }
    room -= raw.length;
    let body = clean(raw);
    // What the host says before the output starts: it was too long and is shown cut.
    const cut = TRUNCATED.test(body.slice(0, 400));
    if (item.tool === 'command') {
      const marker = /^Command output:[ \t]*\n/m.exec(body);
      if (marker) body = body.slice(marker.index + marker[0].length);
      // The host's own words for a command that printed nothing are not its output.
      else if (/^(?:Command exited with code -?\d+\.\s*)?No output from the command\.?\s*$/.test(body.trim())) body = '';
      // A command that failed may still have written before it stopped.
      for (const target of item.targets) writes.push({ path: target, leaf: leaf(target), at: steps, called: item.called, typed: item.info.typedOnly, made: item.made });
      // A database fed statements from a file, a pipe or a here-document, unless they are seen to change nothing.
      for (const { path, from } of item.fed) if (CHANGES.test(item.made) || from !== null && !scripts.has(leaf(from))) writes.push({ path, leaf: leaf(path), at: steps, called: item.called, typed: false, made: item.made });
      for (const { from, to } of item.copies) copied(from, to, item);
      for (const name of item.loose) writes.push({ path: '', leaf: leaf(name), loose: true, at: steps, called: item.called, typed: false, made: item.made });
    } else if (item.tool === 'read') {
      const header = /^(?:(?:Created|Completed) At: [^\n]+\n)*Showing lines ([^\n]+)\n/.exec(body);
      if (header) {
        body = body.slice(header[0].length);
        const bounds = /^(\d+)\s*(?:[-–]|to)\s*(\d+)(?:\s*(?:of|\/)\s*(\d+))?/i.exec(header[1]);
        item.first = bounds ? Number(bounds[1]) : 1;
        item.partial = !bounds || bounds[1] !== '1' || bounds[3] === undefined || bounds[2] !== bounds[3];
      } else item.partial = item.ranged;
      // What part it is, also where the host chose the part and not the call.
      item.range += `|${item.partial ? `${item.first ?? 1}+${body.split('\n').length}` : 'all'}`;
      // The host showed a binary file as pages or pictures: none of what was seen is in the record.
      if (/^Showing binary file of type /m.test(body.slice(0, 600))) item.unseen = true;
    }
    // Where the host marks the cut on a line of its own, it is known which result is short.
    const mid = item.tool === 'command' ? /^<truncated \d+ of \d+ bytes[^>\n]*>$/m.exec(body) : null;
    if (mid) item.cut = mid.index;
    item.truncated = !mid && (cut || TRUNCATED.test(body.slice(-2000)) || TRUNCATED.test(body.slice(0, 400)));
    item.text = body;
  }

  // A copy is what it was copied from: written by this conversation where that was, else as good as
  // the original (`original`: it only changes what was read of the file there before).
  function copied(from, to, item) {
    const inside = (w) => w.path === from || w.path.startsWith(`${from}/`) || PATTERN.test(from) && patternOf(from).test(w.path);
    const sources = writes.filter((w) => w.path && inside(w));
    const put = (path, w) => writes.push({ path, leaf: leaf(path), at: steps, called: item.called, typed: Boolean(w?.typed), original: !w || Boolean(w.original), made: w?.made });
    // Into a folder or under the name given: which of the two is not known from here.
    for (const w of sources.length ? sources : [null]) for (const path of [to, `${to}/${leaf(w?.path ?? from)}`, ...(w && w.path !== from ? [`${to}/${w.path.slice(from.length + 1)}`, `${to}/${leaf(from)}/${w.path.slice(from.length + 1)}`] : [])]) put(path.replace(/\/{2,}/g, '/'), w);
  }

  const wrote = (w, path) => Boolean(path) && (w.path === path || (w.loose || !/^(?:\/|[A-Za-z]:\/)/.test(w.path)) && w.leaf === leaf(path));
  const named = (item, w) => item.operands.some((p) => wrote(w, p)) || (item.words ?? []).some((p) => wrote(w, p));
  const writersOf = (item) => writes.filter((w) => !w.original && w.at < item.called + 1 && named(item, w));
  // A search through folders and a pattern of names read several files at once: some of what they
  // show may come from a file this conversation wrote. A search says which file a line is from.
  const among = (item) => writes.some((w) => !w.original && w.at < item.called + 1 && w.leaf && (item.operands.some((p) => PATTERN.test(p) && patternOf(p).test(w.path))
    || (item.tool === 'search' || item.info?.searched) && new RegExp(`(?:^|[\\\\/"])${w.leaf.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[:"-]|$)`, 'mu').test(item.text)));
  // After this conversation's own code wrote a file it did not name, a file nobody had named
  // until then is taken for that code's output.
  const opaque = items.filter((item) => item.opaque && item.status === 'DONE');
  const namedBefore = (name, step) => request.includes(name) || items.some((other) => other.called < step && ((other.command ?? other.path ?? '').includes(name) || other.at < step && other.text.includes(name)));
  const appeared = (path, at) => Boolean(path) && opaque.some((o) => o.at < at && !namedBefore(leaf(path), o.called));
  // `typed`: every word of it came from this conversation. `processed`: this conversation's code
  // or a file it produced stands between the data and the output; what it shows may be true.
  // The host saves an output too long to show as `steps/<step>/output.txt`: that file is that step's
  // output, whatever reads it. Its logs hold this conversation's own words.
  const HOST_FILE = /\/\.system_generated\/(?:steps\/(\d+)\/|logs\/)/;
  const saved = (item) => item.operands.map((p) => HOST_FILE.exec(p)).filter(Boolean).map((m) => (m[1] === undefined ? { grade: 'processed', made: '' } : items.find((other) => other.step === Number(m[1]) && other.n < item.n))).filter(Boolean);
  for (const item of items) {
    const quiet = item.tool === 'command' && item.exit === 1 && !item.text.trim() && item.info.programs.some((p) => /^(?:e|f)?grep$|^rg$/.test(p));
    item.ok = item.status === 'DONE' && !item.lost && (item.tool !== 'command' || item.exit === 0 || quiet);
    const writers = item.ok ? writersOf(item) : [];
    if (!item.ok) Object.assign(item, { grade: 'failed', why: item.lost ? 'output not kept' : item.status !== 'DONE' ? 'did not finish' : `exit ${item.exit}` });
    else if (item.tool === 'command' && item.info.typedOnly) Object.assign(item, { grade: 'typed', why: item.info.why });
    else if (writers.some((w) => w.typed)) Object.assign(item, { grade: 'typed', why: 'reads a file this conversation wrote' });
    else if (item.tool === 'command' && item.info.grade !== 'primary') Object.assign(item, { grade: 'processed', why: item.info.why });
    else if (writers.length) Object.assign(item, { grade: 'processed', why: 'reads a file this conversation\'s code wrote', made: writers.map((w) => w.made ?? '').join('\n') });
    else if (among(item)) Object.assign(item, { grade: 'processed', why: 'includes a file this conversation wrote' });
    else if (item.operands.some((p) => appeared(p, item.called + 1))) Object.assign(item, { grade: 'processed', why: 'reads a file first seen after a script ran', made: opaque.map((o) => o.made).join('\n') });
    else Object.assign(item, { grade: 'primary', why: '' });
    if (item.grade !== 'primary') continue;
    const from = saved(item).filter((source) => source.grade !== 'primary');
    if (from.length) Object.assign(item, { grade: from.some((source) => source.grade === 'typed') ? 'typed' : 'processed', why: 'reads this conversation\'s own output', made: from.map((source) => source.made ?? '').join('\n') });
  }

  // What the conversation saw of the day separators of a chat export: the separators by line, and
  // the stretches of the file it saw whole (all of it, for a search for the separators themselves).
  let chats = null;
  function dayOf(path, line) {
    if (!path) return null;
    if (!chats) {
      chats = new Map();
      const of = (p) => { if (!chats.has(p)) chats.set(p, { days: [], spans: [] }); return chats.get(p); };
      for (const item of items) {
        if (item.grade !== 'primary' || !item.text.includes('---')) continue;
        const lines = item.text.split('\n');
        const whole = item.tool === 'command' && !item.truncated && item.cut === undefined && item.info.hint.fileText;
        if (item.tool === 'read' || whole) {
          const at = of(item.tool === 'read' ? item.path : place(item.info.hint.fileText, item.cwd)), first = item.first ?? 1;
          lines.forEach((text, i) => { const day = chatDay(text); if (day) at.days.push([first + i, day]); });
          if (!item.truncated) at.spans.push([first, first + lines.length - 1]);
        } else if (item.tool === 'command' && item.info.hint.grep && item.info.hint.numbered) {
          const dashes = item.info.narrow.length === 1 && /^-{3,15}$/.test(item.info.narrow[0].pattern ?? '') && !item.truncated && item.cut === undefined;
          if (dashes) for (const p of item.operands) of(p).spans.push([1, Infinity]);
          for (const text of lines) {
            const m = /^(?:((?:[A-Za-z]:)?[^:\n]+):)?(\d+):(.*)$/.exec(text), day = m && chatDay(m[3]);
            if (day) of(place(m[1] ?? item.info.hint.file ?? '', item.cwd)).days.push([Number(m[2]), day]);
          }
        }
      }
    }
    const seen = chats.get(path);
    if (!seen) return null;
    let above = null;
    for (const [at, day] of seen.days) if (at <= line && (!above || at > above[0])) above = [at, day];
    return above && seen.spans.some(([a, b]) => a <= above[0] && line <= b) ? above[1] : null;
  }

  // Tables are read on first use: most Stops cite a few results of many.
  function tablesOf(item) {
    if (item.tables) return item.tables;
    let tables;
    if (item.tool === 'read') {
      // A part of a CSV file from further down has the columns the file's first line named.
      const top = item.first > 1 ? items.findLast((other) => other.tool === 'read' && other.ok && other.path === item.path && (other.first ?? 1) === 1 && other.text) : null;
      const t = fileTable(item.path, item.text, item.first ?? 1, top ? top.text.slice(0, 65536).split('\n', 1)[0] : '');
      tables = t ? [t] : [];
      for (const t2 of tables) Object.assign(t2, { narrow: item.partial ? [{ kind: 'lines', text: 'part of the file' }] : [], typed: [] });
    } else if (item.tool === 'search') {
      tables = outputTables(item.text, { grep: true, numbered: true, file: item.path });
      for (const t of tables) Object.assign(t, { narrow: [{ kind: 'grep', text: item.query, pattern: null }], typed: [] });
    } else {
      // A file printed whole (or its head) by `cat`/`head` is read in its own form where that
      // form is a table (CSV, JSON lines, a chat export); other text keeps the output's reading.
      const asFile = item.info.hint.fileText ? fileTable(item.info.hint.fileText, item.text, 1) : null;
      if (asFile && asFile.kind !== 'lines') {
        // Printed by a command, its lines may be cited as lines too.
        const lines = item.text.split('\n');
        for (const r of asFile.rows) if (!('line' in r.fields) && asFile.kind !== 'chat') r.fields.line = lines[r.n - 1] ?? '';
        tables = [asFile];
      } else tables = outputTables(item.text, item.info.hint);
      const queries = item.info.queries.filter((q) => q.kind === 'query' || q.kind === 'meta');
      // A column selected as `t.amount` or `"amount(KRW)"` is headed `amount` and `amount(KRW)`.
      const plain = (name) => name.replace(/\s+/g, '').replace(/["`[\]]/g, '').toLowerCase();
      const same = (a, b) => plain(a) === plain(b) || plain(a).replace(/^\w+\./, '') === plain(b);
      // As many results as statements: each result is its statement's, whatever its columns are
      // called.
      const inOrder = queries.length === tables.length;
      let q = 0;
      for (const [n, t] of tables.entries()) {
        t.narrow = item.info.narrow.slice();
        if (item.info.hint.unit && t.kind === 'count') t.unit = item.info.hint.unit;
        t.typed = item.info.typed.filter((v) => !item.info.queries.some((query) => query.typed?.includes(v)));
        if (!queries.length) continue;
        // A statement that returned no rows printed nothing: skip to the one whose columns fit.
        let hit = inOrder ? n : -1;
        for (let k = q; hit < 0 && k < queries.length; k += 1) {
          const names = queries[k].names;
          if (queries[k].kind === 'meta' || queries[k].star || !names || !item.info.hint.header
              || (names.length === t.header.length && names.every((name, c) => same(name, t.header[c])))) hit = k;
        }
        if (hit < 0 || (queries.length !== tables.length && !item.info.hint.header)) {
          t.narrow.push({ kind: 'unknown', text: 'query not matched' });
          if (queries.some((query) => query.tainted?.length)) t.tainted = new Set(t.header);
          t.typed.push(...queries.flatMap((query) => query.inner ?? []));
          continue;
        }
        const query = queries[hit];
        q = hit + 1;
        t.query = query;
        if (query.tainted?.length) t.tainted = new Set(query.star || query.names.length !== t.header.length ? t.header : query.tainted.map((c) => t.header[c]));
        if (query.narrow) t.narrow.push(...query.narrow);
        t.typed.push(...query.inner ?? []);
      }
    }
    // Lines a search or a partial read took out of a chat export stand under the day of the
    // separator above them, where the conversation saw that too.
    for (const t of tables) {
      t.origin = item.tool === 'command' ? item.operands?.[0] : item.path;
      if (item.info?.hint.visible) t.visible = true;
      for (const r of t.rows) {
        if (!('sender' in r.fields) || r.fields.date) continue;
        const day = dayOf(item.tool === 'command' ? place(r.file || '', item.cwd) : item.path, r.n);
        if (day) dateChat(r.fields, day);
      }
      if (t.rows.some((r) => r.fields.at) && !t.header.includes('at')) t.header.push('date', 'at');
    }
    for (const source of saved(item)) if (source.info || source.tool === 'search') for (const t of tables) t.narrow.push(...(source.info?.narrow ?? []), ...(source.info?.queries ?? []).flatMap((query) => query.narrow ?? []), ...(source.tool === 'search' ? [{ kind: 'grep', text: source.query, pattern: null }] : []));
    for (const t of tables) if (item.truncated) t.narrow.push({ kind: 'truncated', text: 'output cut short' });
    // A cut in the middle: the result that holds it is short, those before and after are whole.
    if (item.cut !== undefined) {
      const held = tables[outputTables(item.text.slice(0, item.cut), item.info.hint).length - 1];
      for (const t of held ? [held] : tables) t.narrow.push({ kind: 'truncated', text: 'output cut short' });
    }
    // Output of a tool that reports a file's own properties.
    if (item.tool === 'command' && item.info.programs.some((p) => INSPECTORS.has(p))) for (const t of tables) if (t.kind === 'keyed') t.inspected = true;
    item.tables = tables;
    return tables;
  }

  // `E4`, `E4.2`, `E4-3fa2`, `E4.2-3fa2`; or the name of a file a read tool read, for its latest
  // read before the report.
  function find(ref, before = Infinity) {
    const m = /^E(\d+)(?:\.(\d+))?(?:-([0-9a-f]{4}))?$/i.exec(String(ref));
    if (!m) {
      const want = posix.normalize(String(ref).replaceAll('\\', '/')).replace(/^\.\//, '');
      if (!/\.[A-Za-z0-9]{1,8}$/.test(want)) return { error: 'bad-id' };
      const reads = items.filter((item) => item.tool === 'read' && item.at < before);
      const named = (path, name) => path === name || path.endsWith(`/${name}`);
      let hits = reads.filter((item) => named(item.path, want));
      if (!hits.length) {
        // Under a drive letter a path names its file in any letter case. Where two files that
        // were read differ only by case, the name does not say which one is meant.
        const loose = reads.filter((item) => /^[A-Za-z]:\//.test(item.path) && named(item.path.toLowerCase(), want.toLowerCase()));
        if (new Set(loose.map((item) => item.path)).size === 1) hits = loose;
      }
      return hits.length ? { item: hits.at(-1), index: null } : { error: 'unknown-id' };
    }
    const item = items[Number(m[1]) - 1];
    if (!item) return { error: 'unknown-id' };
    if (m[3] && m[3].toLowerCase() !== item.hash) return { error: 'id-check' };
    return { item, index: m[2] ? Number(m[2]) : null };
  }

  // What became of `item` by the time the report was written at `before`.
  function standing(item, before = Infinity) {
    if (!(item.at < before)) return 'later';
    for (const other of items) {
      if (!(other.n > item.n && other.at < before && other.ok && other.key === item.key)) continue;
      // The same command or file again with the same result is the same evidence.
      if (other.text === item.text) continue;
      // Reading another part of a large file does not replace the part read before.
      if (item.tool !== 'read' || !other.partial || other.range === item.range) return 'superseded';
    }
    for (const w of writes) {
      if (w.at > item.at && w.called >= item.at && w.at < before && named(item, w)) return 'stale';
    }
    return 'current';
  }

  return { items, writes, request, tablesOf, find, standing };
}
