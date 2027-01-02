// The evidence a conversation holds (docs/evidence-markers.md §1-2), built from the host's
// transcript only: every read and command in call order gets an id (E1, E2 …), a grade and a
// scope. Nothing is reopened or rerun. Text is kept for the length of one Stop and is never
// written anywhere.

import { calledLine } from '../contained.mjs';
import { createHash } from 'node:crypto';
import { posix, win32 } from 'node:path';
import { readCommand, writesUnnamed, writtenNames } from './commands.mjs';
import { transcriptRows } from '../guards/transcript-text.mjs';
import { clean, delimited, fileTable, outputTables, partDelimiter } from './records.mjs';

const READ_TOOLS = new Set(['read_file', 'view_file']);
const SEARCH_TOOLS = new Set(['grep_search', 'search_in_file']);
const WRITE_TOOLS = new Set(['write_file', 'edit_file', 'write_to_file', 'replace_file_content', 'multi_replace_file_content']);
const ITEMS_MAX = 8192;
const TEXT_MAX = 4.5 * 1024 * 1024;
// What a tool that edits a file in place puts into it, line by line, beside what stood there: the rest of
// the file is not this conversation's. null for a call that writes a whole file, or one not understood.
function addedBy(args) {
  const put = [], was = new Set();
  const walk = (value, depth) => {
    if (!value || typeof value !== 'object' || depth > 4) return;
    for (const [key, held] of Object.entries(value)) {
      if (typeof held !== 'string') walk(held, depth + 1);
      else if (/^(?:replacement_?(?:content|text)?|new_?(?:string|str|text|content))$/i.test(key)) put.push(...held.split('\n'));
      else if (/^(?:target_?(?:content|text)|old_?(?:string|str|text|content))$/i.test(key)) for (const line of held.split('\n')) was.add(line);
    }
  };
  walk(args, 0);
  return was.size ? put.filter((line) => !was.has(line)).join('\n') : null;
}
const ROOM_MAX = 48 * 1024 * 1024;
const TRUNCATED = /\[(?:output )?truncated[^\]\n]*\]|<truncated[^>\n]*>|\.\.\. ?\(?\d+ (?:more )?(?:lines?|bytes|chars?|characters) (?:omitted|truncated|hidden)|output (?:was )?truncated|truncated at the \d+-byte limit|\[\.\.\.\s*\d+[^\]\n]*\]/i;
const INSPECTORS = new Set(['exiftool', 'pdfinfo', 'mdls', 'stat', 'file']);
const PS_ERROR = /^(?:[\w.-]+ *: .*?\n[ \t]*\+ *CategoryInfo *:[ \t]*\w|[ \t]*\+ *FullyQualifiedErrorId *:[ \t]*\S)/m;
const WINDOWS_ERROR = /^(?:FINDSTR:\s+(?:Cannot open|.*열 수 없습니다)|CertUtil:\s+-hashfile\s+.*(?:FAILED|0x80|실패)|Error:\s+(?:in prepare,|unable to open database|near "))/im;
const WINDOWS_TEXT_LOSS = /[\u0000\u0080-\u009f\uFFFD]/u;
const WINDOWS_DISPLAY_CUT = /^(?:WARNING: column "[^"\n]+" does not fit into the display|경고:[^\n]*열이 화면에 맞지 않아)/imu;

const hostString = (value) => {
  if (typeof value !== 'string' || !value.startsWith('"') || !value.endsWith('"')) return value;
  try { return JSON.parse(value); } catch { return value; }
};
const pathKey = (key) => /^(?:absolute_?path|path|target_?file|file_?path|file|filename|search_?path)$/i.test(key);
const leaf = (path) => String(path).replaceAll('\\', '/').split('/').pop();
// A program or a query, not data: running it is no copy of it.
const SCRIPT = /\.(?:py|js|mjs|cjs|ts|sh|bash|zsh|rb|pl|php|ps1|bat|cmd|r|jl|lua|sql)$/i;
// A file name on a command line (`real.csv`, `out/a.json`), not a call (`shutil.copy(`) nor an option.
const PATH_WORD = /(?<![\w가-힣.\/~-])((?:[\w가-힣.~-]+\/)*[\w가-힣~-]+(?:\.[\w가-힣-]+)*\.[A-Za-z][A-Za-z0-9]{0,7})(?![\w가-힣\/(.-])/gu;
// Programs that write no file of their own under a name they are given (`git add todo.md real.csv`); `git mv` is
// read as the copy it is (commands.mjs).
const KEEPS_FILES = new Set(['git', 'cd', 'true', ':', 'pwd', 'chmod', 'chown', 'open', 'code', 'touch', 'rm', 'du', 'df']);
// Git commands that put no file of the work tree under another name (`git apply`, `git checkout-index` may).
const GIT_KEEPS = new Set(['add', 'commit', 'status', 'diff', 'log', 'show', 'rm', 'push', 'fetch', 'pull', 'branch', 'tag', 'init', 'remote', 'config', 'rev-parse', 'ls-files', 'blame', 'grep', 'reset', 'restore', 'stash']);
// A file name as it stands anywhere: the last part of a path, with its extension.
const FILE_TOKEN = /[\w가-힣~-]+(?:\.[\w가-힣~-]+)+/gu;
// New names looked at on one command line before what it wrote is taken as not known.
const GUESS_MAX = 32;

function pathOf(args) {
  for (const [key, value] of Object.entries(args ?? {})) if (pathKey(key) && typeof value === 'string' && value.trim()) return hostString(value);
  return '';
}

function fileUri(raw) {
  if (!/^file:\/\//i.test(raw)) return raw;
  try {
    const { hostname, pathname } = new URL(raw);
    const path = decodeURIComponent(pathname);
    if (hostname && hostname !== 'localhost') return `\\\\${hostname}${path.replaceAll('/', '\\')}`;
    return path.replace(/^\/(?=[A-Za-z]:[\\/])/, '');
  } catch {
    return raw;
  }
}

// One spelling per file: absolute where the call says where it ran, with `.` and `..` folded.
// Choose the Windows flavor before converting separators; "//dir/file" in a
// POSIX conversation is not a UNC path.
const windowsPath = (path) => /^(?:[A-Za-z]:[\\/]|\\\\|\/\/)/.test(path);
function place(path, cwd, windowsCommand = false) {
  const raw = fileUri(String(path ?? '')).replace(/^\\\\[?.]\\UNC\\/i, '\\\\').replace(/^\\\\[?.]\\(?=[A-Za-z]:[\\/])/, '');
  if (!raw) return '';
  // A POSIX // prefix still denotes its ordinary absolute directory. In a
  // Windows conversation or a literal UNC spelling it denotes a server/share.
  const windows = process.platform === 'win32' || /^(?:[A-Za-z]:[\\/]|\\\\)/.test(raw) || windowsPath(cwd) || windowsCommand;
  const p = windows ? raw.replaceAll('\\', '/') : raw;
  const full = windowsPath(cwd) && /^\/[^/]/.test(p) ? win32.resolve(cwd, raw)
    : p.startsWith('/') || /^[A-Za-z]:\//.test(p) || !cwd ? p : `${cwd}/${p}`;
  if (!windows || !windowsPath(full)) return posix.normalize(full);
  const normalized = win32.normalize(full).replaceAll('\\', '/');
  return /^[A-Za-z]:\/$/.test(normalized) ? normalized : normalized.replace(/\/$/, '');
}
const samePath = (a, b) => a === b || (windowsPath(a) && windowsPath(b) && a.toLowerCase() === b.toLowerCase());
const sameLeaf = (a, b, full) => a === b || (windowsPath(full) && a.toLowerCase() === b.toLowerCase());

// `source`: the transcript's bytes, or its records already read (transcriptRows).
export function evidenceStore(source, { workspace = '', deadline = Infinity } = {}) {
  const records = Array.isArray(source) ? source : transcriptRows(source, deadline);
  if (!records) return null;
  const items = [], writes = [], pending = new Map(), tasks = new Map(), scripts = new Map();
  const cwd0 = place(workspace, '');
  let steps = 0, room = ROOM_MAX, request = '', dropped = false;
  for (const row of records) {
    steps += 1;
    if (Date.now() > deadline) return null;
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
          pending.set(step, { write: path, called: steps, code: code.slice(0, 65536), added: addedBy(args) });
          continue;
        }
        if (name !== 'run_command' && !READ_TOOLS.has(name) && !SEARCH_TOOLS.has(name)) continue;
        if (items.length >= ITEMS_MAX) { dropped = true; continue; }
        const item = { n: items.length + 1, id: `E${items.length + 1}`, called: steps, at: Infinity, status: null, exit: undefined, text: '' };
        if (name === 'run_command') {
          const line = calledLine(String(hostString(Array.isArray(args?.CommandLine) ? args.CommandLine.join(' ') : args?.CommandLine ?? '')));
          const cwd = place(hostString(args?.Cwd ?? '') || cwd0, '');
          const info = readCommand(String(line));
          const named = info.grade === 'primary' ? [] : [...scripts].filter(([name]) => String(line).includes(name));
          const mine = named.map(([, script]) => script);
          // An archive this conversation made, or unpacked on a line that names a file it typed, may hold its words
          // under any name (`cpio -i < a.cpio`); so may a line too long to read that names one.
          const unpacks = (info.extracts ?? []).length > 0 && (named.length > 0 || info.extracts.some((p) => writes.some((w) => w.path && samePath(w.path, place(p, cwd, info.windows)))));
          // `made`: the words of this conversation that produced the output, for telling a value
          // it typed in from one its code worked out.
          Object.assign(item, { tool: 'command', command: String(line), key: String(line).replace(/\s+/g, ' ').trim(), info, cwd,
            operands: info.operands.map((p) => place(p, cwd, info.windows)), targets: info.writes.map((p) => place(p, cwd, info.windows)), copies: (info.copies ?? []).map((c) => ({ from: place(c.from, cwd), to: place(c.to, cwd) })),
            edits: (info.edits ?? []).map((p) => place(p, cwd, info.windows)), loose: mine.flatMap((script) => script.names), opaque: info.opaque || unpacks || mine.some((script) => script.unnamed) || info.why === 'unreadable' && named.length > 0,
            typedData: info.programs.some((p) => !KEEPS_FILES.has(p) || p === 'git' && !(info.git ?? []).every((command) => GIT_KEEPS.has(command))) ? named.map(([name]) => name).filter((name) => !SCRIPT.test(name)) : [],
            made: [String(line), ...mine.map((script) => script.code)].join('\n') });
        } else if (READ_TOOLS.has(name)) {
          const path = place(pathOf(args), cwd0);
          const range = JSON.stringify(Object.entries(args ?? {}).filter(([key]) => /^(?:start_?line|end_?line|offset|limit|range)$/i.test(key)).sort());
          Object.assign(item, { tool: 'read', path, key: path, ranged: range !== '[]', range, operands: [path], targets: [] });
        } else {
          Object.assign(item, { tool: 'search', path: place(pathOf(args), cwd0), key: `search ${JSON.stringify(args ?? {})}`, operands: [], targets: [],
            query: String(args?.Query ?? args?.query ?? args?.Pattern ?? args?.pattern ?? '') });
        }
        items.push(item);
        pending.set(step, { item });
      }
    } else if (row.type === 'GENERIC' && pending.has(row.step_index)) {
      const call = pending.get(row.step_index);
      if (call.write !== undefined) {
        pending.delete(row.step_index);
        if (row.status === 'DONE' && call.write) writes.push({ path: call.write, leaf: leaf(call.write), at: steps, called: call.called, typed: call.added === null, tool: call.added !== null, made: call.added ?? call.code });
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
      settle(item, row.content, row.exit_code, row.shown);
    } else if (row.type === 'SYSTEM_MESSAGE' && tasks.size && typeof row.content === 'string') {
      const header = row.content.split(/^Command output:/m, 1)[0];
      const task = /Task id "([\da-f-]{36}\/task-\d+)" finished with result:/i.exec(header);
      const code = /^Command exited with code (-?\d{1,10})\.\r?$/m.exec(header)?.[1];
      if (task && tasks.has(task[1]) && code !== undefined) {
        const item = tasks.get(task[1]);
        tasks.delete(task[1]);
        item.status = 'DONE';
        settle(item, row.content, Number(code), row.shown);
      }
    }
  }

  // What a command printed, without what the host says around it. Its own words for a command that printed
  // nothing are not output.
  function printed(shown) {
    const marker = /^Command output:[ \t]*\n/m.exec(shown);
    if (marker) return shown.slice(marker.index + marker[0].length);
    return /^(?:A pre-tool hook changed the arguments of this tool call before it ran\.[^\n]*\s+)?(?:Command exited with code -?\d+\.\s*)?No output from the command\.?\s*$/.test(shown.trim()) ? '' : shown;
  }

  // `given`: the host's own words where the masked values were put back in (lib/mask/text.mjs).
  function settle(item, content, exit, given = content) {
    item.at = steps;
    item.exit = Number.isSafeInteger(exit) ? exit : undefined;
    const raw = typeof content === 'string' ? content : '';
    if (item.tool === 'command') {
      // A command can change a file even if it failed or the output was too big. psql handed a script that is
      // not shown changed something where it says so (`UPDATE 3`) or prints nothing, as no query does.
      const told = item.info.dbScript ? printed(clean(raw)) : null;
      const changed = told !== null && (!told.trim() || /^(?:(?:INSERT \d+|UPDATE|DELETE|COPY|MERGE) \d+|(?:CREATE|DROP|ALTER|TRUNCATE) [A-Z ]+)$/m.test(told));
      if (item.info.dbWrite || changed) writes.push({ path: '', leaf: '', db: item.info.db, at: steps, called: item.called, typed: false, made: item.made });
      for (const target of item.targets) writes.push({ path: target, leaf: leaf(target), at: steps, called: item.called, typed: item.info.typedOnly, made: item.made, windows: item.info.windows });
      for (const target of item.edits) writes.push({ path: target, leaf: leaf(target), at: steps, called: item.called, typed: false, edit: true, made: item.made, windows: item.info.windows });
      for (const { from, to } of item.copies) copied(from.replace(/\/+$/, ''), to.replace(/\/+$/, ''), item);
      for (const name of item.loose) writes.push({ path: '', leaf: leaf(name), loose: true, at: steps, called: item.called, typed: false, made: item.made });
    }
    const size = Buffer.byteLength(raw);
    // Too large by itself, or fine but past what is kept of the whole conversation (`crowded`).
    if (size > TEXT_MAX || size > room) { item.lost = true; item.crowded = size <= TEXT_MAX; return; }
    room -= size;
    // The content check of an id is over the result as the host gave it, `\r\n` read as `\n`.
    item.hash = createHash('sha256').update((typeof given === 'string' ? given : '').replace(/\r\n?/g, '\n')).digest('hex').slice(0, 4);
    let body = clean(raw);
    // What the host says before the output starts: it was too long and is shown cut.
    // The host marks a cut on a line of its own or at the end of what it shows; `job body [truncated]` on a
    // line with others after it is the data's.
    const marked = (part) => part.trimEnd().split('\n').some((l, k, all) => { const m = TRUNCATED.exec(l); return m && !(m[0].startsWith('[') && k < all.length - 1 && l.replace(m[0], '').trim().length >= 12); });
    const cut = marked(body.slice(0, 400));
    if (item.tool === 'command') {
      body = printed(body);
    } else if (item.tool === 'read') {
      const header = /^(?:(?:Created|Completed) At: [^\n]+\n)*(?:Showing lines ([^\n]+)\n|Partial read \(lines ([^)\n]+)\)[^\n]*\n)/.exec(body);
      if (header) {
        body = body.slice(header[0].length);
        const span = header[1] ?? header[2];
        const bounds = /^(\d+)\s*(?:[-–]|to)\s*(\d+)(?:\s*(?:of|\/)\s*(\d+))?/i.exec(span);
        item.first = bounds ? Number(bounds[1]) : 1;
        item.partial = Boolean(header[2]) || !bounds || bounds[1] !== '1' || bounds[3] === undefined || bounds[2] !== bounds[3];
        // Some hosts record the range only in the result, not in the call arguments.
        if (bounds) item.range = `${bounds[1]}-${bounds[2]}`;
        if (header[2]) {
          item.truncated = true;
          // A byte cut can end inside a value. Keep only complete physical
          // lines; the delimited reader also drops any open quoted record.
          if (cut && !body.endsWith('\n')) body = body.slice(0, body.lastIndexOf('\n') + 1);
        }
      } else item.partial = item.ranged;
      // The host showed a binary file as pages or pictures: none of what was seen is in the record.
      if (/^Showing binary file of type /m.test(body.slice(0, 600))) item.unseen = true;
    }
    // Where the host marks the cut on a line of its own, it is known which result is short.
    const shown = item.info?.windows && /[\u1100-\u11ff]/.test(body) ? body.normalize('NFC') : body;
    const mid = item.tool === 'command' ? /^<truncated \d+ of \d+ bytes[^>\n]*>$/m.exec(shown) : null;
    if (mid) item.cut = mid.index;
    item.truncated = Boolean(item.truncated) || (!mid && (cut || marked(body.slice(-2000)) || marked(body.slice(0, 400))))
      || Boolean(item.info?.windows && WINDOWS_DISPLAY_CUT.test(body));
    item.text = shown;
  }

  // A copy of a file this conversation wrote is what it wrote: under the name given, or in the folder of
  // that name, which of the two is not known from here.
  // `cp *.csv data/`: each file this conversation wrote that the pattern names.
  function copied(from, to, item) {
    const pattern = /[*?]/.test(from) && new RegExp(`^${from.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')}$`);
    for (const w of writes.filter((x) => (x.typed || x.tool) && x.path && (samePath(x.path, from) || x.path.startsWith(`${from}/`) || pattern && pattern.test(x.path)))) {
      if (pattern) { for (const path of [`${to}/${leaf(w.path)}`, to]) writes.push({ ...w, path, leaf: leaf(path), at: steps, called: item.called }); continue; }
      const rest = samePath(w.path, from) ? '' : w.path.slice(from.length);
      for (const path of [`${to}${rest}`, `${to}/${leaf(from)}${rest}`]) writes.push({ ...w, path, leaf: leaf(path), at: steps, called: item.called });
    }
  }

  const wrote = (w, path) => samePath(w.path, path)
    || (w.windows && windowsPath(w.path) && path.toLowerCase().startsWith(`${w.path.replace(/\/+$/, '').toLowerCase()}/`))
    || ((w.loose || !/^(?:\/|[A-Za-z]:\/|\/\/)/.test(w.path)) && sameLeaf(w.leaf, leaf(path), path));
  // A file read whole twice with different contents, and between the two a command of this
  // conversation that names it and does more than read: that command changed it, though nothing in
  // its words says so (`python3 fix.py t.csv`).
  const wholeRead = (item) => (item.status !== 'DONE' || item.lost || item.partial || item.truncated ? ''
    : item.tool === 'read' ? item.path : item.exit === 0 && item.info?.grade === 'primary' && item.info.hint.fileText && !item.info.narrow.length ? item.operands[0] : '');
  const lastWhole = new Map(), replacedBy = new Map();
  const firstLine = (item) => item.text.split('\n', 1)[0].trimEnd();
  for (const item of items) {
    const path = wholeRead(item);
    if (!path) continue;
    const prior = lastWhole.get(path);
    lastWhole.set(path, item);
    if (!prior || prior.text.trimEnd() === item.text.trimEnd() || writes.some((w) => w.at > prior.at && w.at <= item.called && wrote(w, path))) continue;
    const by = items.findLast((c) => c.tool === 'command' && c.info.grade !== 'primary' && c.called >= prior.at && c.at <= item.called && c.made.includes(leaf(path)));
    if (by) writes.push({ path, leaf: leaf(path), at: by.at, called: by.called, typed: false, edit: true, made: by.made });
    // Nothing says what changed it (`git pull`), and it is not what it was. The same heading: one file read
    // in one form, not a listing with line numbers beside the bare text.
    else if (firstLine(prior) === firstLine(item)) replacedBy.set(prior, item);
  }
  // `cat out/*.txt` may show a file this conversation wrote: what it wrote there is known, the rest is not its own.
  const globbed = (w, p) => /[*?]/.test(p) && w.path && new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')}$`).test(w.path);
  const writersOf = (item) => [...writes.filter((w) => w.at < item.called + 1 && (w.db && w.db === item.info?.db || item.operands.some((p) => Boolean(p) && wrote(w, p)))),
    ...(item.info?.programs.some((p) => GREP_CMD.test(p)) ? [] : writes.filter((w) => w.at < item.called + 1 && item.operands.some((p) => p && globbed(w, p))).map((w) => ({ ...w, typed: false })))];
  // A search through a folder names the file before each match: lines of a file this conversation wrote are its own.
  function ownRows(item, tables) {
    const mine = writes.filter((w) => (w.typed || w.tool) && w.path && w.at < item.called + 1);
    if (!mine.length) return;
    for (const t of tables) for (const r of t.rows) {
      const named = /^((?:[A-Za-z]:)?[^:\n]+?):/.exec(r.match?.raw ?? r.fields.line ?? '')?.[1];
      if (named && mine.some((w) => samePath(w.path, place(named, item.cwd ?? cwd0)))) r.own = true;
    }
  }
  // A command that is no read and is given a file of data this conversation typed (`mycopy fake.csv real.csv`) may
  // have put those words under any other name it is given: a name nobody had used before is taken for its output.
  // Where it is given more such names than are looked at one by one, or time runs out, what it wrote is not known:
  // it is taken for a command that writes files it does not name (opaque), never for one that wrote nothing.
  const guessing = items.filter((item) => item.tool === 'command' && item.status === 'DONE' && item.typedData?.length);
  if (guessing.length) {
    // Where each file name was first used: in the request, a command line, a path or what a tool showed.
    const firstSeen = new Map();
    const see = (words, step) => { for (const [name] of String(words ?? '').matchAll(FILE_TOKEN)) if (!(firstSeen.get(name) <= step)) firstSeen.set(name, step); };
    see(request, -Infinity);
    let late = false;
    for (const other of items) {
      if (Date.now() > deadline) { late = true; break; }
      see(other.command ?? other.path, other.called);
      see(other.text, other.at);
    }
    const written = new Set(writes.filter((w) => w.path).map((w) => w.path.toLowerCase()));
    for (const item of guessing) {
      if (late || Date.now() > deadline) { late = true; item.opaque = true; continue; }
      const fresh = [];
      for (const [, name] of item.command.matchAll(PATH_WORD)) {
        const path = place(name, item.cwd, item.info.windows);
        if (scripts.has(leaf(name)) || firstSeen.get(leaf(name)) < item.called || written.has(path.toLowerCase())) continue;
        fresh.push(path);
        if (fresh.length > GUESS_MAX) break;
      }
      if (fresh.length > GUESS_MAX) { item.opaque = true; continue; }
      for (const path of fresh) {
        written.add(path.toLowerCase());
        writes.push({ path, leaf: leaf(path), at: item.at, called: item.called, typed: false, made: item.made, windows: item.info.windows });
      }
    }
  }
  // After this conversation's own code wrote a file it did not name, a file nobody had named
  // until then is taken for that code's output.
  const opaque = items.filter((item) => item.opaque && item.status === 'DONE');
  const namedBefore = (name, step) => request.includes(name) || items.some((other) => other.called < step && ((other.command ?? other.path ?? '').includes(name) || other.at < step && other.text.includes(name)));
  const appeared = (path, at) => Boolean(path) && opaque.some((o) => o.at < at && !namedBefore(leaf(path), o.called));
  // `typed`: every word of it came from this conversation. `processed`: this conversation's code
  // or a file it produced stands between the data and the output; what it shows may be true.
  const GREP_CMD = /^(?:(?:e|f)?grep|rg|findstr)$/;
  for (const item of items) {
    const active = item.tool === 'command' ? item.info.programs.filter((p) => !['cd', 'true', ':', 'pwd', 'cmd', 'powershell', 'pwsh'].includes(p)) : [];
    // A filtered Windows search with hidden errors is still processed, never primary. `grep -c` that
    // finds nothing says `0` and ends with 1 as well.
    const quiet = item.tool === 'command' && !item.info.hidesError && item.exit === 1 && (item.info.endsInGrep || /^(?:(?:[^\n]*:)?0(?:\r?\n|$))*$/.test(item.text.trim()) && active.length === 1 && GREP_CMD.test(active[0]));
    const runtimeError = item.info?.windows && (PS_ERROR.test(item.text) || WINDOWS_ERROR.test(item.text));
    item.ok = item.status === 'DONE' && !item.lost && !runtimeError && (item.tool !== 'command' || item.exit === 0 || quiet);
    const writers = item.ok ? writersOf(item) : [];
    if (writers.length) item.writers = writers;
    if (!item.ok) Object.assign(item, { grade: 'failed', why: item.lost ? 'output not kept' : item.status !== 'DONE' ? 'did not finish' : runtimeError ? 'command error' : `exit ${item.exit}` });
    else if (item.tool === 'command' && item.info.typedOnly) Object.assign(item, { grade: 'typed', why: item.info.why });
    else if (writers.some((w) => w.typed)) Object.assign(item, { grade: 'typed', why: 'reads a file this conversation wrote' });
    else if (item.tool === 'command' && item.info.grade !== 'primary') Object.assign(item, { grade: 'processed', why: item.info.why });
    else if (item.info?.windows && WINDOWS_TEXT_LOSS.test(item.text)
      && !(item.info.hint.certutil && outputTables(item.text, item.info.hint).some((t) => t.kind === 'digest'))) Object.assign(item, { grade: 'processed', why: 'garbled text (encoding)' });
    else if (writers.length) Object.assign(item, { grade: 'processed', why: 'reads a file this conversation\'s code wrote', made: writers.map((w) => w.made ?? '').join('\n') });
    // With the errors out of sight, nothing printed and `0` may be a file that is not there.
    else if (item.info?.hushed && /^(?:\s*0\s*)?$/.test(item.text)) Object.assign(item, { grade: 'processed', why: 'errors hidden: nothing found or nothing read' });
    else if (item.operands.some((p) => appeared(p, item.called + 1))) Object.assign(item, { grade: 'processed', why: 'reads a file first seen after a script ran', made: opaque.map((o) => o.made).join('\n') });
    else Object.assign(item, { grade: 'primary', why: '' });
  }

  // Whether a part of a delimited file begins inside a quoted cell, from the parts read above it; null where
  // the lines above were not all read.
  function startsInside(item, delimiter) {
    const first = item.first ?? 1;
    if (first === 1) return false;
    if (item.inside !== undefined) return item.inside;
    const above = items.findLast((other) => other.tool === 'read' && other.ok && other.path === item.path && (other.first ?? 1) < first
      && first <= (other.first ?? 1) + other.text.replace(/\n$/, '').split('\n').length);
    const from = above ? startsInside(above, delimiter) : null;
    item.inside = from === null ? null : Boolean(delimited(`${from ? '"' : ''}${above.text.split('\n').slice(0, first - (above.first ?? 1)).join('\n')}\n`, delimiter).open);
    return item.inside;
  }

  // Tables are read on first use: most Stops cite a few results of many.
  function tablesOf(item) {
    if (item.tables) return item.tables;
    let tables;
    if (item.tool === 'read') {
      // A part of a CSV file from further down has the columns the file's first line named.
      const top = item.first > 1 ? items.findLast((other) => other.tool === 'read' && other.ok && other.path === item.path && (other.first ?? 1) === 1 && other.text) : null;
      const heading = top ? top.text.slice(0, 65536).split('\n', 1)[0] : '';
      const inside = /\.[ct]sv$/i.test(item.path) && heading ? startsInside(item, partDelimiter(item.path, heading)) : false;
      const t = fileTable(item.path, item.text, item.first ?? 1, heading, item.truncated, inside);
      tables = t ? [t] : [];
      for (const t2 of tables) Object.assign(t2, { path: item.path, narrow: item.partial ? [{ kind: 'lines', text: 'part of the file' }] : [], typed: [] });
    } else if (item.tool === 'search') {
      tables = outputTables(item.text, { grep: true, numbered: true, file: item.path });
      ownRows(item, tables);
      for (const t of tables) Object.assign(t, { narrow: [{ kind: 'grep', text: item.query, pattern: null }], typed: [] });
    } else {
      // A file printed whole (or its head) by `cat`/`head` is read in its own form where that
      // form is a table (CSV, JSON lines, a chat export); other text keeps the output's reading.
      const asFile = item.info.hint.fileText ? fileTable(item.info.hint.fileText, item.text, 1) : null;
      tables = asFile && asFile.kind !== 'lines' ? [asFile] : outputTables(item.text, item.info.hint);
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
        if (item.info.hint.lsTotal && t.kind === 'count') t.withTotal = true;
        t.typed = item.info.typed.filter((v) => !item.info.queries.some((query) => query.typed?.includes(v)));
        if (!queries.length) continue;
        // A statement that returned no rows printed nothing: skip to the one whose columns fit.
        // When multiple remaining statements fit the same header, do not pick the unfiltered one.
        let hit = inOrder ? n : -1;
        let ambiguousFits = [];
        if (hit < 0) {
          for (let k = q; k < queries.length; k += 1) {
            const names = queries[k].names;
            if (queries[k].kind === 'meta' || queries[k].star || !names || !item.info.hint.header
                || (names.length === t.header.length && names.every((name, c) => same(name, t.header[c])))) ambiguousFits.push(k);
          }
          if (ambiguousFits.length === 1) [hit] = ambiguousFits;
        }
        if (hit < 0 || (queries.length !== tables.length && !item.info.hint.header)) {
          const pool = ambiguousFits.length ? ambiguousFits.map((k) => queries[k]) : queries;
          const scope = JSON.stringify(pool[0]?.narrow ?? []);
          if (ambiguousFits.length > 1 && pool.every((query) => JSON.stringify(query.narrow ?? []) === scope)) t.narrow.push(...(pool[0].narrow ?? []));
          else t.narrow.push({ kind: ambiguousFits.length > 1 ? 'ambiguous' : 'unknown', text: 'query not matched' });
          if (pool.some((query) => query.tainted?.length)) t.tainted = new Set([...t.header, ...t.header.map((_, c) => `c${c + 1}`)]);
          continue;
        }
        const query = queries[hit];
        q = hit + 1;
        t.query = query;
        const columnsAt = (list) => {
          const fields = t.rows[0]?.fields ?? {};
          const alias = (c) => `c${c + 1}`;
          return new Set(query.star || query.names.length !== t.header.length
            ? [...t.header, ...Object.keys(fields)]
            : list.flatMap((c) => {
              const fallback = alias(c);
              return Object.hasOwn(fields, fallback) && !t.header.includes(fallback) ? [t.header[c], fallback] : [t.header[c]];
            }));
        };
        if (query.tainted?.length) t.tainted = columnsAt(query.tainted);
        if (query.computed?.length) t.computed = columnsAt(query.computed);
        if (query.narrow) t.narrow.push(...query.narrow);
        t.typed.push(...(query.inner ?? []));
      }
    }
    for (const t of tables) {
      if (item.info?.windows) {
        t.windows = true;
        if (item.info.hint.directory) t.directory = item.info.hint.directory;
      }
      if (item.truncated || t.truncatedTable) t.narrow.push({ kind: 'truncated', text: 'output cut short' });
    }
    // A cut in the middle: the result that holds it is short, those before and after are whole.
    if (item.cut !== undefined) {
      const held = tables[outputTables(item.text.slice(0, item.cut), item.info.hint).length - 1];
      for (const t of held ? [held] : tables) t.narrow.push({ kind: 'truncated', text: 'output cut short' });
    }
    for (const t of tables) if (t.plain) Object.assign(t.plain, { narrow: t.narrow, typed: t.typed, path: t.path });
    // Output of a tool that reports a file's own properties.
    if (item.tool === 'command' && item.info.programs.some((p) => INSPECTORS.has(p))) for (const t of tables) if (t.kind === 'keyed') t.inspected = true;
    if (item.tool === 'command' && item.info.hint.grep) ownRows(item, tables);
    item.tables = tables;
    return tables;
  }

  // No displayed table, but an empty result can still prove a count within its scope.
  function emptyOf(item) {
    if (item.text.trim()) return null;
    if (item.emptyTable) return item.emptyTable;
    const narrow = item.tool === 'command' ? [...item.info.narrow, ...item.info.queries.flatMap((q) => q.narrow ?? [])]
      : item.tool === 'search' ? [{ kind: 'grep', pattern: null }] : item.partial ? [{ kind: 'lines', text: 'part of the file' }] : [];
    // `… | tail`, but not `grep … || true`.
    const ran = (item.info?.programs ?? []).slice();
    while (ran.length > 1 && ['true', ':'].includes(ran.at(-1))) ran.pop();
    if (item.tool === 'command' && item.exit === 0 && ran.length > 1
      && ran.some((p) => GREP_CMD.test(p)) && !GREP_CMD.test(ran.at(-1))) {
      narrow.push({ kind: 'piped-empty', text: 'empty piped search' });
    }
    if (item.truncated) narrow.push({ kind: 'truncated', text: 'output cut short' });
    return item.emptyTable = { header: [], rows: [], narrow, typed: [], kind: 'empty' };
  }

  const readPath = (item) => item.tool === 'read' ? item.path
    : item.info?.windows && item.info.hint.fileText ? place(item.info.hint.fileText, item.cwd, true) : '';
  function readsOf(ref, before) {
    const want = windowsPath(ref) || ref.includes('\\') || /^file:\/\//i.test(ref)
      ? place(ref, '', true) : posix.normalize(ref);
    if (!want || want === '.') return [];
    const named = (path, name) => path === name || path.endsWith(`/${name}`);
    const exact = [], folded = [];
    for (const item of items) {
      if (!(item.at < before)) continue;
      const path = readPath(item);
      if (path && named(path, want)) exact.push({ item, path });
      else if (windowsPath(path) && named(path.toLowerCase(), want.toLowerCase())) folded.push({ item, path });
    }
    const hits = exact.length ? exact : folded;
    // A qualified path must match its own suffix, never just its basename.
    return new Set(hits.map(({ path }) => path)).size === 1 ? hits : [];
  }

  // `E4`, `E4.2`, `E4-3fa2`, `E4.2-3fa2`; or the name of a file a read tool read, for its latest
  // read before the report.
  function find(ref, before = Infinity) {
    const m = /^E(\d+)(?:\.(\d+))?(?:-([0-9a-f]{4}))?$/i.exec(String(ref));
    if (!m) {
      if (!/\.[A-Za-z0-9]{1,8}$/.test(String(ref))) return { error: 'bad-id' };
      const hit = readsOf(String(ref), before).at(-1);
      return hit ? { item: hit.item, index: null } : { error: 'unknown-id' };
    }
    const item = items[Number(m[1]) - 1];
    if (!item) return { error: dropped ? 'not-kept' : 'unknown-id' };
    if (m[3] && !item.lost && m[3].toLowerCase() !== item.hash) return { error: 'id-check' };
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
    return changesAfter(item, before).length ? 'stale' : 'current';
  }
  const changesAfter = (item, before) => writes.filter((w) => w.at > item.at && w.called >= item.at && w.at < before && (w.db && w.db === item.info?.db || item.operands.some((p) => wrote(w, p))));
  // Whether every write that made `item` old changed the file in place, by a command whose effect
  // is known only from a read: it may have left what `item` shows as it was.
  const onlyEdited = (item, before = Infinity) => { const list = changesAfter(item, before); return list.length > 0 && list.every((w) => w.edit); };
  // Whether the file `item` read whole was read whole again later with another content.
  const outdated = (item, before = Infinity) => (replacedBy.get(item)?.at ?? Infinity) < before;
  // The read of the same file on the other side of this conversation's change to it: the first after
  // the change for an old result, the last before it for one that shows the changed file.
  function acrossChange(item, before = Infinity) {
    if (outdated(item, before)) return replacedBy.get(item);
    const reads = (o) => o !== item && o.ok && (o.tool === 'read' || o.info?.grade === 'primary') && o.operands.some((p) => p && item.operands.some((q) => samePath(p, q)));
    const later = changesAfter(item, before);
    if (later.length) { const since = Math.max(...later.map((w) => w.at)); return items.findLast((o) => reads(o) && o.at < before && o.called >= since) ?? null; }
    const first = Math.min(...(item.writers ?? []).map((w) => w.called));
    return items.findLast((o) => reads(o) && o.at <= first && !o.writers) ?? null;
  }

  return { items, writes, request, dropped, tablesOf, emptyOf, find, readsOf, standing, onlyEdited, outdated, acrossChange };
}
