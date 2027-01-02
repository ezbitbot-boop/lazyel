// What an MCP tool call does to this machine, said again as the host's own tool calls, so that one set of guards
// judges both. The host hands an MCP call over in two shapes (https://antigravity.google/docs/hooks.md, "Tool matchers"):
//   call_mcp_tool            { ServerName, ToolName, Arguments }   the default
//   mcp_<server>_<tool>      the tool's own arguments              a server with "eager": true
// The arguments are the server's to define. Only what names a command, code, or a file of this machine is taken; a call
// that shows none of it has no opinion here and passes (`unread` says whether its name promised one). An argument is
// taken for a file or a command only where the rest of the call bears it out: a wrong guess stops honest work.

import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { codeEffects } from './mcp-code.mjs';
import { isOwnTool, isQuietTool } from './tool-routes.mjs';

const LAZY = 'call_mcp_tool';
export const isMcpTool = (name) => typeof name === 'string' && (name === LAZY || name.startsWith('mcp_'));
// A tool of the host that no guard knows by name (`sed_file`, `notebook_edit`, or one that comes later) is read the same way, with two
// differences: its server is this machine, so a path it is given without a word of reading is a file it may change; and what stands
// beside that path is taken for what it writes. What an MCP call is read into (`typed`, `sql` …) is no tool.
const READINGS = new Set(['typed', 'sql', 'code', 'embedded']);
export const isHostTool = (name) => typeof name === 'string' && name.trim() !== '' && !isMcpTool(name) && !isOwnTool(name) && !isQuietTool(name) && !READINGS.has(name);
export const isReadByArguments = (name) => isMcpTool(name) || isHostTool(name);

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value) => typeof value === 'string' && value.trim() !== '';
// A model may send a list or an object as its JSON text, and servers read that too (agy-fast asks for it).
function decoded(value) {
  if (typeof value !== 'string' || !/^\s*[[{]/.test(value)) return value;
  try { return JSON.parse(value); } catch { return value; }
}
const plainKey = (key) => key.toLowerCase().replace(/[^a-z0-9]/g, '');
const tokensOf = (name) => String(name).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

const READS = new Set(['get', 'read', 'list', 'search', 'find', 'fetch', 'query', 'lookup', 'view', 'show', 'describe', 'grep', 'rg', 'glob', 'browse', 'inspect', 'stat', 'info', 'explain', 'summarize', 'analyze', 'validate', 'check', 'lint', 'parse', 'extract', 'detect', 'compare', 'open', 'load', 'cat', 'head', 'tail', 'tree', 'ls', 'diff', 'count', 'preview']);
const SEARCHES = new Set(['search', 'grep', 'rg', 'find', 'glob', 'query', 'list', 'ls', 'tree']);
const WRITES = new Set(['write', 'edit', 'create', 'delete', 'remove', 'rm', 'unlink', 'move', 'mv', 'rename', 'copy', 'cp', 'update', 'replace', 'patch', 'append', 'insert', 'save', 'put', 'apply', 'mkdir', 'touch', 'overwrite', 'download', 'modify', 'trash']);
const RUNS = new Set(['run', 'exec', 'execute', 'shell', 'bash', 'terminal', 'cmd', 'powershell', 'spawn', 'eval']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'fish', 'shell', 'powershell', 'pwsh', 'ps1', 'cmd', 'batch', 'terminal']);
const TERMINALS = new Set(['terminal', 'process', 'shell', 'pty', 'tty', 'stdin', 'repl', 'pane', 'tmux', 'iterm', 'console']);
// A running command of the host goes by these as well.
const HOST_TERMINALS = new Set(['command', 'task', 'session']);
const SENDS = new Set(['send', 'write', 'input', 'type', 'interact', 'keys', 'feed', 'paste']);
const NOTEBOOKS = new Set(['jupyter', 'notebook', 'cell', 'cells', 'ipython']);
const PODS = new Set(['pod', 'pods', 'kubectl', 'kubernetes', 'k8s']);
const CONTAINERS = new Set(['docker', 'podman', 'compose', 'container', 'pod', 'kubectl', 'kubernetes', 'k8s']);
const DATABASES = new Set(['sql', 'mysql', 'postgres', 'postgresql', 'pg', 'sqlite', 'mariadb', 'duckdb', 'db', 'database', 'migration', 'supabase', 'mongo', 'mongodb']);
// A tool named after a program takes what stands behind the program's name: `kubectl { command: "delete ns prod" }`.
const PROGRAMS = { git: 'git', gh: 'gh', kubectl: 'kubectl', docker: 'docker', helm: 'helm', terraform: 'terraform', npm: 'npm', pnpm: 'pnpm', yarn: 'yarn', aws: 'aws', gcloud: 'gcloud', redis: 'redis-cli' };
// A tool that tells what a command means is handed one and runs none, unless its name also says that it runs things.
const EXPLAINS = new Set(['explain', 'describe', 'help', 'docs', 'validate', 'parse', 'lint', 'analyze']);
// `check_command` looks a command over; `health_check { command }` runs it.
const LOOKS_OVER = /(?:^| )(?:check|audit|assess|classify) (?:command|cmd|shell|line|syntax|safety|risk)s?$/;
const STARTS = new Set(['run', 'exec', 'execute', 'spawn', 'eval', 'start', 'launch', 'process', ...SENDS]);
// Names that write a file and need say no more; `create_commit { files }` writes none of its files.
const FILE_WRITES = new Set(['write', 'edit', 'save', 'touch', 'download', 'overwrite', 'append', 'file', 'files', 'document', 'content', 'text']);
// A name that says part of a file is changed, whatever else it says: `delete_lines`, `replace_symbol_body`.
const PARTS = new Set(['symbol', 'line', 'lines', 'block', 'section', 'method', 'function', 'class', 'cell', 'cells', 'heading', 'range', 'snippet', 'regex']);
const WHOLE = new Set(['write', 'create', 'put', 'save', 'overwrite', 'set', 'new', 'generate']);
// What a removal names when it takes a file, and what else may stand beside a `path`: a cookie has one.
const FILE_NOUNS = new Set(['file', 'files', 'dir', 'directory', 'directories', 'folder', 'folders', 'tree', 'path', 'paths', 'document', 'documents', 'asset', 'assets', 'script', 'scripts', 'note', 'notes']);
const NOT_FILES = new Set(['cookie', 'cookies', 'storage', 'route', 'header', 'headers', 'session', 'message', 'branch', 'stash', 'worktree', 'tag', 'label', 'key', 'record', 'row', 'table', 'page', 'tab', 'object', 'instance', 'property', 'bucket', 'container', 'volume', 'pod', 'background', 'watermark', 'metadata', 'permission', 'attribute', 'comment', 'comments', 'import', 'imports', 'whitespace', 'duplicates', 'password', 'gameobject']);
// Names that say something is taken away for good. Such a call that shows no file and no command passes, and is noted.
const GONE = new Set(['delete', 'remove', 'purge', 'wipe', 'drop', 'erase', 'destroy', 'truncate', 'prune', 'uninstall', 'clean', 'clear', 'rm', 'trash', 'restore', 'drain', 'flush', 'reset', 'nuke']);
// A tool that keeps what it saw in a file it is given: `take_snapshot { filePath }`.
const SAVES = new Set(['screenshot', 'snapshot', 'heapsnapshot', 'storage', 'pdf', 'trace', 'capture', 'export', 'record', 'evaluate', 'messages', 'requests', 'recording']);
const LOADS = new Set(['get', 'load', 'open', 'close', 'set', 'upload', 'read', 'list', 'import', 'compare', 'search', 'find', 'restore', 'analyze', 'delete', 'send', 'insert']);
// Systems that keep files or pages of their own, by names a relative path here would be mistaken for.
const REMOTE = new Set(['github', 'gitlab', 'gist', 'jira', 'confluence', 'notion', 'slack', 'linear', 'dropbox']);
// A vault is often the folder of the work: what is removed there is looked at, what is written is not taken for a whole file.
const VAULTS = new Set(['obsidian']);
const ROBLOX = new Set(['roblox', 'robloxstudio', 'rbx', 'studio']);
const LUAU_TOOLS = /^(?:run code|run script in play mode|execute lua)$/;
const CODE_NAMES = new Set(['code', 'lua', 'python', 'javascript', 'js', 'eval', 'ipython']);
const COMMAND_NAMES = new Set(['command', 'commands', 'cmd', 'process', 'shell', 'bash', 'terminal']);
const TAKES_AWAY = new Set(['delete', 'remove', 'rm', 'unlink', 'rmdir', 'trash', 'move', 'mv', 'rename']);

const COMMANDS = /^(?:(?!sub)\w*command(?:line|string|text|torun|toexecute)?|\w*cmd|cmdline|verify|argv|exec|executable|program)$/;
const CODES = /^(?:code|sourcecode|snippet|python|javascript|js|cellsource|pythoncode|codesnippet)$/;
const FOLDERS = ['cwd', 'workdir', 'workingdir', 'workingdirectory', 'currentdirectory', 'rundir'];
const RUN_FOLDERS = [...FOLDERS, 'directory', 'dir', 'folder', 'projectpath', 'projectroot', 'repopath', 'rootdir'];
const PATHS = ['path', 'filepath', 'absolutepath', 'absolutefilepath', 'relativepath', 'fullpath', 'file', 'filename', 'targetfile', 'targetpath', 'uri', 'fileuri', 'notebookpath', 'directory', 'directorypath', 'dirpath', 'folder', 'folderpath'];
const OUTPUTS = ['outputpath', 'outputfile', 'outputdir', 'outputdirectory', 'outpath', 'outfile', 'outdir', 'savepath', 'saveto', 'savedir', 'exportpath', 'downloadpath', 'targetdir', 'localpath', 'localdir', 'outputdirpath', 'responsefilepath', 'requestfilepath'];
const SOURCES = ['source', 'src', 'sourcepath', 'srcpath', 'from', 'frompath', 'oldpath', 'oldname', ...PATHS];
const TARGETS = ['destination', 'dest', 'dst', 'destinationpath', 'destpath', 'to', 'topath', 'newpath', 'newname'];
const LISTS = new Set(['commands', 'cmds', 'steps', 'tasks', 'files', 'paths', 'edits', 'operations', 'ops', 'changes', 'actions', 'slices', 'queries', 'lineranges', 'symbols', 'filepaths', 'checks', 'jobs', 'scripts', 'items', 'requests', 'calls', 'toolcalls', 'writes', 'documents', 'cells', 'pipeline']);
const RUN_LISTS = /^(?:steps|tasks|scripts)$/;
// Objects some servers wrap the arguments in; a gateway names the tool it passes them to beside them.
const WRAPPERS = ['arguments', 'args', 'params', 'parameters', 'input', 'payload', 'request', 'toolinput', 'toolarguments', 'config', 'options'];
const CONTENTS = ['content', 'contents', 'filetext', 'filecontent', 'create', 'newcontent'];
// These are as often a message, so they are a file's text only under a name that writes.
const LOOSE_CONTENTS = ['text', 'data', 'body', 'markdown', 'editedmarkdown'];
const OLD_TEXTS = ['target', 'oldtext', 'oldstring', 'oldstr', 'old', 'search', 'find', 'targetcontent', 'oldcontent', 'needle'];
const NEW_TEXTS = ['replacement', 'newtext', 'newstring', 'newstr', 'new', 'replace', 'replacementcontent', 'insertline', 'inserttext', 'content', 'newcontent', 'text', 'repl'];
const PATCHES = ['patch', 'diff', 'patchtext', 'unifieddiff', 'input'];
// Whose files these are: `{ owner, repo, path: ".github/workflows/ci.yml" }` is not a file of this machine.
const ELSEWHERE = ['owner', 'repo', 'repository', 'repoid', 'reponame', 'projectid', 'projectkey', 'studioid', 'bucket', 'bucketname', 'gistid', 'pageid', 'spacekey', 'spaceid', 'siteid', 'driveid', 'databaseid', 'containerid', 'container', 'podname', 'hostname', 'host'];
// The words an editor tool takes as its `command` (`{ command: "str_replace", path, … }`), or a file tool as its `action`.
const EDITOR_WORDS = /^(?:view|create|str_replace|insert|undo_edit|read|write|list|delete|remove|move|rename|copy|append|edit|update|patch|replace|mkdir)$/i;

const quoted = process.platform === 'win32' ? (word) => `'${word.replace(/'/g, "''")}'` : (word) => `'${word.replace(/'/g, "'\\''")}'`;
// `'~/x'` in quotes is no home folder.
const homed = (path) => (/^~(?=\/|$)/.test(path) ? `~${path.length > 1 ? `/${quoted(path.slice(2))}` : ''}` : quoted(path));
const word = (given) => (/^[\w./:=@+,-]+$/.test(given) ? given : quoted(given));

// Words that begin with a verb of such a program, not with a program of their own.
const PROGRAM_WORDS = /^\s*(?:delete|destroy|push|reset|clean|rmi|prune|system|volume|branch|stash|checkout|uninstall|apply|repo|release|secret|unpublish|s3|ec2|rds|flushall|flushdb|del|projects)\b/i;

// Text under `script` may be a shell script, a page script, Lua or AppleScript.
// A text that begins with a well-known program and its words is a shell's, under whatever name it comes.
const SHELL_LINE = /(?:^|[;&|\n]|\bdo\s)\s*(?:sudo\s+)?rm\s+-/;
const SHELL_START = /^\s*(?:#!.*\b(?:ba|z|k|da|fi)?sh\b|(?:(?:sudo|nohup|env|time)\s+)?(?:rm|rmdir|git|curl|wget|bash|sh|zsh|npm|npx|pnpm|yarn|pip3?|brew|docker|kubectl|chmod|chown|mkfs[\w.]*|dd|mv|cp|cd|find|sudo|cat|ls|kill|pkill|osascript|python3?|node|gh|psql|terraform|aws|diskutil|launchctl)[ \t]+[^\s=(])/;
// `python3 -i` runs nothing yet: what is typed into it is judged when it is sent.
const PROMPT = /^\s*(?:python[\d.]*|ipython|node|irb|lua)(?:\s+-[iqu]+)+\s*$/;
// Text that reads as other code more than as a shell's. A shell line may begin so too, and is read as one all the same.
const CODE_LIKE = /=>|\b(?:document|window|console)\.|^\s*(?:import|from|return|const|let|var|function|def|class|local|tell|async|await|using|package|print|puts|require|select|with|for|while|if .*:\s*$|try|do shell script|set \w+ to|display|[\w.]+(?:\[[^\]]*\])? [-+*/]?= |[A-Za-z_][\w.]*\(.*\)\s*(?:#.*)?$|\(|\{|%|\$\(["'])/i;
const OTHER_CODE = /=>|\b(?:document|window|console)\.|^\s*(?:import|from|return|const|let|var|function|def|class|local|tell|async|await|using|package|print|puts|require|select|with|\(|\{|%|\$\(["'])/i;
const codeLike = (given) => CODE_LIKE.test(given) || (given.includes('\n') && given.split('\n').some((line) => CODE_LIKE.test(line)));
const shellText = (given) => /^\s*#!.*\b(?:ba|z|k|da|fi)?sh\b/.test(given) || !OTHER_CODE.test(given);

// Whether the name of an MCP tool says that it sends a mail or puts a file somewhere: `send_email`, `gmail` `send_message`,
// `upload_file`, `upload_to_s3`, `send_document`, `put_object`; or that it puts a site up (`deploy_to_vercel`). `upload_text` is handed its text in the call, where it can be seen, and `get_upload_status` only looks.
const MAILS = new Set(['mail', 'email', 'emails', 'gmail', 'outlook', 'smtp', 'sendgrid', 'mailgun', 'resend', 'postmark']);
const FILES_SENT = new Set(['file', 'files', 'media', 'image', 'images', 'video', 'attachment', 'attachments', 'document', 'documents', 'asset', 'assets', 'folder', 'directory', 'blob', 'object', 'artifact']);
function sendsOut(tokens, servers) {
  const some = (form) => tokens.some((token) => form.test(token));
  if (READS.has(tokens[0]) || some(/^(?:get|list|status|check|template|templates|cancel|abort)$/)) return false;
  const mail = tokens.some((token) => MAILS.has(token)) || [...servers].some((token) => MAILS.has(token));
  if (mail && some(/^(?:send|sends|reply|forward)$/)) return true;
  if (some(/^(?:delete|remove)$/)) return false;
  if (tokens.includes('deploy') && !some(/^(?:logs?|validate|explain|errors?|history|describe|show|events?)$/) && ![...tokens, ...servers].some((token) => /^(?:docker|podman|compose)$/.test(token)) || tokens.includes('put') && some(/^(?:objects?|blobs?)$/)) return true;
  if (tokens.includes('send') && tokens.some((token) => FILES_SENT.has(token) || /^(?:photo|photos|audio|voice)$/.test(token))) return true;
  return tokens.includes('upload') && (tokens.at(-1) === 'upload' || tokens[tokens.indexOf('upload') + 1] === 'to' || tokens.some((token) => FILES_SENT.has(token)));
}

// `{ServerName, ToolName, Arguments}` or the tool's own arguments, whichever name the call came under.
function unwrap({ name, args }) {
  const outer = decoded(args);
  if (!isObject(outer)) return { tool: name === LAZY ? '' : name, server: '', args: null };
  if (name === LAZY || (text(outer.ToolName) && Object.hasOwn(outer, 'Arguments'))) {
    const inner = decoded(outer.Arguments);
    return { tool: String(outer.ToolName ?? ''), server: String(outer.ServerName ?? ''), args: isObject(inner) ? inner : null };
  }
  return { tool: name, server: '', args: outer };
}

// A path of this machine, or null. An absolute path that begins with a folder this machine does not have
// (`/Reports/plan.md`) is one of the server's own.
function localPath(value, elsewhere) {
  if (!text(value) || value.length > 4096 || /[\0\r\n]/.test(value)) return null;
  if (/^file:\/\//i.test(value)) return value;
  if (/^[a-z][a-z0-9+.-]+:\/\//i.test(value)) return null;
  if (isAbsolute(value)) return process.platform === 'win32' || existsSync(`/${value.split('/').filter(Boolean)[0] ?? ''}`) ? value : null;
  return elsewhere && !/^~|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(value) ? null : value;
}

// The folders of this machine a new container is given: `{ "/Users": { bind: "/h" } }` or `["/Users:/h"]`.
function mountsOf(given) {
  const list = text(given) ? [given] : Array.isArray(given) ? given.filter((item) => typeof item === 'string') : isObject(given) ? Object.entries(given).map(([from, to]) => `${from}:${isObject(to) ? to.bind : to}`) : [];
  return list.length ? list : undefined;
}

// A patch in either form: the files it names and what it adds to each.
function patchFiles(patch) {
  const files = [];
  let from = null;
  for (const line of patch.split(/\r?\n/)) {
    const own = /^\*\*\* (Add File|Update File|Delete File|Move to): (.+)$/.exec(line);
    const git = /^(---|\+\+\+) (?:[ab]\/)?([^\t]+)/.exec(line);
    if (own) files.push({ path: own[2].trim(), gone: own[1] === 'Delete File', added: [] });
    else if (git?.[1] === '---') from = git[2].trim();
    else if (git && from !== null) {
      const to = git[2].trim();
      files.push({ path: to === '/dev/null' ? from : to, gone: to === '/dev/null', added: [] });
      from = null;
    } else if (line.startsWith('+')) files.at(-1)?.added.push(line.slice(1));
  }
  return files;
}

class Reader {
  constructor(tokens, server, host = false) {
    this.calls = [];
    this.host = host;
    this.tokens = tokens;
    this.server = server;
    this.elsewhere = false;
  }

  has(set, tokens = this.tokens) { return tokens.some((token) => set.has(token)); }

  add(name, args) { this.calls.push({ name, args }); }

  named(set) { return this.has(set) || this.has(set, [...this.server]); }

  // `~` and an absolute path stand; a relative one is read against the call's own folder.
  at(path, cwd) { return cwd && !isAbsolute(path) && !/^(?:~|file:)/i.test(path) ? join(cwd, path) : path; }

  // `loose`: the text may be other code, so that the reader could not follow it is no question.
  command(line, scope, loose = false) {
    let given = line;
    if (PROMPT.test(line)) return;
    if (scope.mounts) given = `docker run ${scope.mounts.map((mount) => `-v ${word(mount)}`).join(' ')} image sh -c ${quoted(line)}`;
    else if (scope.container) given = `docker exec ${word(scope.container)} sh -c ${quoted(line)}`;
    else if (scope.host) given = `ssh ${word(scope.host)} ${quoted(line)}`;
    const cwd = scope.runs ?? scope.cwd;
    this.add(loose ? 'embedded' : 'run_command', { CommandLine: given, ...(cwd ? { Cwd: cwd } : {}) });
  }

  // Luau runs inside Roblox and reaches no file of this machine. Only the tools that run it are left out, by name.
  luau() {
    if (this.tokens.includes('luau')) return true;
    const at = this.tokens.findIndex((token) => /^(?:run|execute)$/.test(token));
    return at !== -1 && this.named(ROBLOX) && LUAU_TOOLS.test(this.tokens.slice(at).join(' '));
  }

  // Code: read by the guard's own reader, and searched for what it runs, removes and writes in plain words.
  code(code, scope, language = '') {
    if (this.luau() && !SHELL_LINE.test(code)) return;
    this.add('code', { Text: code, Language: language });
    const { lines, shell, removed, written } = codeEffects(code, language);
    // `!ready || …` of a C-like language looks like a notebook's `!cmd`.
    for (const line of shell) this.command(line, scope, true);
    for (const line of lines) this.add('embedded', { CommandLine: Array.isArray(line) ? line.map(word).join(' ') : line });
    for (const { path, tree } of removed) this.remove(path, tree, scope);
    for (const { path, whole } of written) if (localPath(path, false)) this.write(path, scope, { whole });
  }

  remove(path, tree, scope) { this.judged = true; this.command(`rm ${tree ? '-rf' : '-f'} -- ${homed(path)}`, { cwd: scope.cwd }); }

  sql(text) { this.judged = true; this.add('sql', { Text: text }); }

  // What is sent to a running program, which may be a shell, a database client or the prompt of a language.
  typed(given, scope) {
    if (SHELL_START.test(given) || !codeLike(given)) return this.add('typed', { Text: given });
    this.code(given, scope, 'shell');
    this.sql(given);
    for (const line of given.split('\n')) if (SHELL_START.test(line)) this.command(line, {});
  }

  write(path, scope, { content, edits, whole } = {}) {
    this.add(whole ? 'write_file' : 'edit_file', { Path: this.at(path, scope.cwd), ...(content !== undefined ? { Content: content } : {}), ...(edits?.length ? { Edits: edits } : {}) });
  }

  visit(args, outer = {}, depth = 0) {
    const fields = new Map();
    for (const [key, value] of Object.entries(args)) if (!fields.has(plainKey(key))) fields.set(plainKey(key), value);
    const first = (keys) => { for (const key of keys) if (text(fields.get(key))) return fields.get(key); return undefined; };
    const string = (keys) => { for (const key of keys) if (typeof fields.get(key) === 'string') return fields.get(key); return undefined; };
    const elsewhere = outer.elsewhere || this.named(REMOTE) || ELSEWHERE.some((key) => text(fields.get(key)) && fields.get(key) !== '.' && !(isAbsolute(fields.get(key)) && existsSync(fields.get(key))) || typeof fields.get(key) === 'number');
    if (elsewhere) this.elsewhere = true;
    const scope = {
      elsewhere,
      cwd: first(FOLDERS) ?? outer.cwd,
      runs: first(RUN_FOLDERS) ?? outer.runs,
      container: (this.has(CONTAINERS) || this.has(CONTAINERS, [...this.server]) ? first(['container', 'containerid', 'containername', ...(this.has(PODS) ? ['pod', 'podname', 'name'] : [])]) ?? (this.has(CONTAINERS) && first(['image']) ? 'container' : undefined) : undefined) ?? outer.container,
      mounts: this.has(CONTAINERS) && first(['image']) ? mountsOf(decoded(fields.get('volumes') ?? fields.get('binds') ?? fields.get('mounts'))) : outer.mounts,
      host: (this.has(new Set(['ssh'])) || this.server.has('ssh') ? first(['host', 'hostname', 'server', 'connection']) : undefined) ?? outer.host,
    };
    const local = (value) => localPath(value, elsewhere);
    const verb = ['action', 'operation', 'op', 'type', 'mode', 'command'].map((key) => fields.get(key)).find((value) => text(value) && EDITOR_WORDS.test(value.trim()));
    const tokens = verb ? [...tokensOf(verb), ...(depth ? [] : this.tokens)] : this.tokens;
    for (const key of ['action', 'operation', 'op', 'mode', 'method', 'command']) if (text(fields.get(key)) && fields.get(key).length < 60 && this.has(GONE, tokensOf(fields.get(key).split(' ')[0]))) this.gone = true;
    if (fields.get('delete') === true || fields.get('prune') === true) this.gone = true;
    const lead = verb ? tokens[0] : tokens.find((token) => READS.has(token) || WRITES.has(token) || RUNS.has(token));
    // `{ command: "view", path }` of an editor reads; the same word beside a text to write does not make it a read.
    const loose = this.has(WRITES, tokens) ? LOOSE_CONTENTS : [];
    const reads = READS.has(lead) && (verb
      ? !this.has(TAKES_AWAY) && string([...CONTENTS, ...LOOSE_CONTENTS, ...NEW_TEXTS]) === undefined && !['edits', 'hunks'].some((key) => fields.has(key))
      : !(this.has(WRITES) || this.has(RUNS)));

    for (const key of WRAPPERS) {
      const inner = decoded(fields.get(key));
      if (!isObject(inner) || depth > 3) continue;
      const own = this.tokens, name = first(['toolname', 'tool', 'name']);
      if (name) this.tokens = tokensOf(name);
      this.visit(inner, scope, depth + 1);
      this.tokens = own;
    }
    this.commands(fields, scope, first, verb);

    // What a list holds is judged item by item; an edit with no path of its own belongs to the file around it.
    const given = first(PATHS);
    const path = given === undefined ? undefined : local(given) ?? null;
    const edits = [];
    for (const [key, value] of fields) {
      if (!LISTS.has(key)) continue;
      const items = decoded(value);
      if (/^(?:commands|cmds)$/.test(key) && text(items)) this.command(items, scope);
      if (/^(?:steps|jobs)$/.test(key) && isObject(items) && depth < 4) for (const item of Object.values(items)) if (isObject(item)) this.visit(item, scope, depth + 1);
      // `{ files: { "src/a.ts": "…" } }`
      if (key === 'files' && isObject(items)) for (const [name, content] of Object.entries(items)) if (typeof content === 'string') this.file(local(name), scope, { tokens, reads, content });
      if (!Array.isArray(items) || depth > 3) continue;
      if (/^(?:commands|cmds)$/.test(key) && items.length > 1 && items.every((item) => typeof item === 'string') && items.some((item) => item.startsWith('-'))) {
        this.command(items.map(word).join(' '), scope);
        continue;
      }
      for (const raw of items) {
        const item = decoded(raw);
        if (typeof item === 'string') {
          if ((/^(?:commands|cmds)$/.test(key) || (RUN_LISTS.test(key) && this.has(RUNS) && SHELL_START.test(item))) && item.trim()) this.command(item, scope, RUN_LISTS.test(key));
          else if (/^(?:files|paths|filepaths|lineranges|symbols)$/.test(key)) {
            this.file(local(/^(?:lineranges|symbols)$/.test(key) ? item.replace(/(?:::.*|:\d[\d,-]*)$/, '') : item), scope, { tokens, reads });
          }
        } else if (isObject(item)) {
          const keys = Object.keys(item).map(plainKey);
          const edit = ['edits', 'changes', 'operations'].includes(key) && !keys.some((name) => PATHS.includes(name)) && !keys.some((name) => COMMANDS.test(name)) ? editOf(item) : null;
          if (edit) edits.push(edit);
          else this.visit(item, scope, depth + 1);
        }
      }
    }
    for (const key of ['hunks', 'replacements']) {
      const items = decoded(fields.get(key));
      if (Array.isArray(items)) edits.push(...items.filter(isObject).map(editOf).filter(Boolean));
    }

    // `*** Update File:` and `+++ b/…` name their own files.
    for (const key of PATCHES) {
      const patch = fields.get(key);
      if (!text(patch) || !/^(?:\*\*\* (?:Add|Update|Delete) File: |\+\+\+ )/m.test(patch)) continue;
      for (const file of patchFiles(patch)) {
        const at = local(file.path);
        if (at && file.gone) this.remove(this.at(at, scope.cwd), false, {});
        else if (at) this.write(at, scope, { content: file.added.join('\n') });
      }
    }

    // A tool that names its output leaves the file it reads as it is.
    const part = this.has(PARTS, tokens);
    const outputs = [...(this.has(new Set(['upload', 'import', 'send', 'attach'])) ? [] : OUTPUTS), ...(this.has(FILE_WRITES, tokens) ? ['output'] : []), ...(tokens.includes('save') ? ['newpath'] : [])].map((key) => fields.get(key)).filter(text);
    for (const output of outputs) { const at = local(output); if (at) this.write(at, scope, { content: string([...CONTENTS, ...loose]) }); }
    const destination = first(TARGETS), source = first(SOURCES);
    if (/^(?:move|mv|rename|copy|cp)$/.test(tokens.find((token) => /^(?:move|mv|rename|copy|cp)$/.test(token)) ?? '') && !reads && !part && !this.has(NOT_FILES, tokens)) {
      const from = source && local(source), to = destination && local(destination);
      if (from && to) this.command(`${this.has(new Set(['copy', 'cp']), tokens) ? 'cp' : 'mv'} -- ${quoted(from)} ${quoted(to)}`, { cwd: scope.cwd });
      return;
    }
    if (path === undefined || path === null || (outputs.length && !reads)) return;
    const before = this.calls.length;
    const single = edits.length ? null : editOf(args, { own: true });
    const content = string([...CONTENTS, ...loose]);
    if (this.has(SAVES) && !this.has(LOADS)) return this.write(path, scope);
    const placed = [...fields.keys()].some((key) => /^(?:start|end|insert|from|to)?(?:line|row|col|column|offset|position|index)(?:number|no)?$/.test(key));
    this.file(path, scope, {
      tokens, reads, edits: single ? [single] : edits, content: single ? undefined : content,
      tree: fields.get('recursive') === true || tokens.some((token) => /^(?:directory|dir|folder|tree)$/.test(token)),
      append: !fields.has('create') && (part || placed || this.named(VAULTS) || tokens.some((token) => /^(?:add|comment|prepend)$/.test(token)) || fields.get('append') === true || tokens.includes('append') || tokens.includes('insert') || fields.get('mode') === 'append'),
    });
    if (!this.host || reads) return;
    if (this.calls.length === before) this.write(path, scope, { edits: single ? [single] : edits });
    for (const { name, args: made } of this.calls.slice(before)) if (/^(?:write|edit)_file$/.test(name) && made.Content === undefined) { const held = this.beside(fields); if (held) made.Content = held; }
  }

  // Everything a call of the host's own holds beside the path, for the checks that look at what is written.
  beside(fields) {
    const held = [...fields].filter(([key, value]) => typeof value === 'string' && !PATHS.includes(key) && !OLD_TEXTS.includes(key) && !COMMANDS.test(key) && !/(?:id|index|mode|type|summary|description|explanation|language)$/.test(key)).map(([, value]) => value);
    return held.join('\n') || undefined;
  }

  file(path, scope, { tokens, reads, edits = [], content, tree = false, append = false }) {
    if (!path) return;
    const has = (...names) => tokens.some((token) => names.includes(token));
    if (reads) {
      this.add(this.has(SEARCHES, tokens) ? 'grep_search' : 'read_file', { Path: this.at(path, scope.cwd) });
    } else if (edits.length || content !== undefined) this.write(path, scope, { edits, content, whole: !edits.length && !append });
    else if (this.has(PARTS, tokens) && this.has(WRITES, tokens) && !(has('delete', 'remove') && has('file', 'files'))) { this.judged = true; this.write(path, scope); }
    else if (has('delete', 'remove', 'rm', 'unlink', 'rmdir', 'trash')) { if (takesFile(tokens, this.tokens, this.server)) this.remove(path, tree, scope); }
    else if (tree && has('create', 'mkdir', 'make')) this.command(`mkdir -p -- ${quoted(path)}`, { cwd: scope.cwd });
    else if (this.has(WRITES, tokens) && this.has(FILE_WRITES, tokens)) this.write(path, scope);
  }

  commands(fields, scope, first, verb) {
    // `EXPLAIN ANALYZE` runs what it explains.
    const explains = ((this.has(EXPLAINS) && !this.has(STARTS)) || LOOKS_OVER.test(this.tokens.join(' '))) && fields.get('analyze') !== true;
    const language = first(['language', 'lang', 'runtime', 'interpreter']);
    const shell = language ? SHELLS.has(language.toLowerCase()) : this.has(SHELLS);
    // The words of a tool named after a program are read both ways: as a line, and as what follows its name.
    const program = this.tokens.concat([...this.server]).map((token) => (Object.hasOwn(PROGRAMS, token) ? PROGRAMS[token] : null)).find(Boolean);
    // `{ path, command: "s/a/b/" }` of an editing tool holds no shell line.
    const edits = this.host && PATHS.some((key) => text(fields.get(key)));
    const judge = (line) => {
      this.command(line, scope, edits && !SHELL_START.test(line));
      if (program && PROGRAM_WORDS.test(line)) this.command(`${program} ${line}`, scope);
    };
    // Words with no program beside them: those of the tool's own program, or a whole line.
    const alone = decoded(fields.get('args') ?? fields.get('arguments'));
    if (!explains && ![...fields.keys()].some((key) => COMMANDS.test(key) || CODES.test(key) || /^(?:script|run|file|path|name|tool)$/.test(key))) {
      if (Array.isArray(alone) && alone.length && alone.every((item) => typeof item === 'string')) {
        if (program) this.command(`${program} ${alone.map(word).join(' ')}`, scope);
        else if (!alone[0].startsWith('-') && (this.has(RUNS) || SHELL_START.test(alone.join(' ')))) this.command(alone.map(word).join(' '), scope);
      } else if (text(alone) && SHELL_START.test(alone)) this.command(alone, scope);
    }
    // The words behind a program or a script, wherever they stand.
    const rest = decoded(['args', 'arguments', 'parameters', 'argv'].map((key) => fields.get(key)).find((value) => value !== undefined));
    const more = Array.isArray(rest) ? rest.filter((item) => typeof item === 'string' || typeof item === 'number').map((item) => word(String(item))) : text(rest) ? [rest] : [];
    const withRest = (line) => [line, ...more].join(' ');
    const headed = ['command', 'cmd', 'exec', 'executable', 'program'].some((key) => text(fields.get(key)));
    if (this.tokens.includes('git') && this.tokens.includes('push') && fields.get('force') === true) this.command('git push --force', scope);
    if (this.tokens.includes('git') && this.tokens.includes('reset') && (fields.get('hard') === true || /^(?:--)?hard$/.test(fields.get('mode')))) this.command('git reset --hard', scope);
    for (const [key, value] of fields) {
      if (explains) break;
      if (key === 'argv' && headed) continue;
      if (/^(?:command|cmd)$/.test(key) && text(value) && !shell && !SHELL_START.test(value) && (this.luau() || (this.has(CODE_NAMES) && !this.has(COMMAND_NAMES)))) {
        this.code(value, scope);
        if (!this.luau() && shellText(value)) this.command(value, scope, true);
      }
      else if (COMMANDS.test(key)) {
        const argv = decoded(value);
        if (Array.isArray(argv)) {
          if (!argv.length || !argv.every((item) => typeof item === 'string')) continue;
          // Whole lines (`["aws s3 ls", "aws s3 rm …"]`), or the words of one.
          if (argv.every((item) => /\S\s+\S/.test(item))) argv.forEach(judge);
          else judge(argv.map(word).join(' '));
          continue;
        }
        if (isObject(argv)) { this.visit(argv, scope, 3); continue; }
        if (!text(value) || (key === 'command' && EDITOR_WORDS.test(value.trim()) && first(PATHS) !== undefined && !fields.has('args'))) continue;
        judge(/^(?:command|cmd|exec|executable|program)$/.test(key) ? withRest(value) : value);
      } else if ((CODES.test(key) || this.host && this.has(NOTEBOOKS) && this.has(RUNS) && /^(?:cell|new)?(?:source|content)s?$/.test(key)) && text(value)) {
        if (language ? shell : SHELL_START.test(value) || (key === 'code' && shell && shellText(value))) this.command(value, scope);
        else this.code(value, scope, language?.toLowerCase() ?? (shell ? 'shell' : ''));
      } else if (/^script(?:content)?$/.test(key) && text(value)) {
        if (language ? shell : shellText(value) && !this.luau()) this.command(withRest(value), scope, codeLike(value));
        else this.code(value, scope, language?.toLowerCase() ?? (shell ? 'shell' : ''));
      } else if (/^(?:run|shell|bash|cli)$/.test(key) && text(value) && /\s/.test(value.trim()) && (this.has(RUNS) || SHELL_START.test(value))) {
        this.command(value, scope);
      } else if (text(value) && (key === 'sql' || (!this.tokens.includes('search') && /^(?:query|statement|statements)$/.test(key) && (this.named(DATABASES) || (this.tokens.includes('query') && (this.has(WRITES) || this.has(RUNS))))))) {
        this.sql(value);
      } else if (/^(?:input|text|keys|data|stdin|stdintext|line|source)$/.test(key) && text(value) && (((this.named(TERMINALS) || this.host && this.has(HOST_TERMINALS)) && this.has(SENDS))
          || (/^(?:input|stdin|stdintext|line)$/.test(key) && this.has(RUNS)) || (key === 'source' && this.has(NOTEBOOKS)))) {
        if (key === 'source') this.code(value, scope);
        else this.typed(value, scope);
      }
    }
    // A script file the tool is asked to run: `{ language: "shell", file: "run.sh" }`.
    const file = first(['file', 'scriptpath', 'scriptfile']);
    if (file && !fields.has('code') && this.has(new Set([...RUNS, 'start'])) && language) {
      const runner = { python: 'python3', javascript: 'node', js: 'node', typescript: 'node', ruby: 'ruby', perl: 'perl' }[language.toLowerCase()] ?? (shell ? 'bash' : null);
      if (runner) this.command(`${runner} ${word(file)}`, scope);
    }
  }
}

// The files and folders a tool takes away whose name says so and that come under a name of their own: `forge_delete_plugin { dir }`,
// `clean_aux { paperDir }`, `remove_broken_link { linkPath }`. A folder is taken at its word, a file only where the tool names it too:
// `remove_noise { audioPath }` removes none. The folder of the work says where, not what.
const EMPTIES = new Set(['clear', 'empty', 'cleanup']);
const CLEANS = new Set(['clean', 'purge', 'prune', 'wipe', 'erase', ...EMPTIES]);
const REMOVES = new Set(['delete', 'remove', 'rm', 'unlink', 'rmdir', 'trash', 'uninstall', 'destroy', 'nuke', ...CLEANS]);
const WHERE = /^(workspace|project|repo|repository|root|base|work|working|current|run|config|output|out|save|export|download|backup|log|cache)(?:path|dir|directory|folder|file)$/;
const BASES = /^(?:workspace|project|repo|repository|root|base)(?:path|dir|directory|folder)$/;
// The arguments, with what some servers wrap them in.
const flat = (args, depth = 0) => Object.entries(args).flatMap(([key, value]) => {
  const name = plainKey(key), inner = WRAPPERS.includes(name) && depth < 3 ? decoded(value) : null;
  return isObject(inner) ? flat(inner, depth + 1) : [[name, decoded(value)]];
});
function removedBy(tokens, args) {
  const at = tokens.findIndex((token) => REMOVES.has(token)), verb = tokens[at];
  if (at < 0 || tokens.some((token, i) => i < at && (WRITES.has(token) || /^(?:is|has|if|not|non)$/.test(token)))) return [];
  if (tokens.some((token, i) => i !== at && (token !== 'ls' && READS.has(token) && tokens[i + 1] !== 'and' || NOT_FILES.has(token) || PARTS.has(token) || RUNS.has(token) || token === 'install'))) return [];
  const fields = flat(args);
  if (fields.some(([key, value]) => /^(?:dry(?:run)?|preview)$/.test(key) && value === true || ELSEWHERE.includes(key) || /^(?:host|vm|sandbox|device)id$/.test(key))) return [];
  // What the name says goes: `log` of `remove_log_file`, '' of `delete_folder` and of `wipe`.
  const thing = tokens.slice(at + 1).findLast((token) => !FILE_NOUNS.has(token)) ?? '';
  const names = (key) => {
    const [, where] = WHERE.exec(key) ?? [], [, stem] = /^(.+?)(?:file)?(?:path|file)$/.exec(key) ?? [];
    if (where) return where === thing;
    if (/^(?:file)?path$/.test(key)) return !EMPTIES.has(verb) || thing === '';
    return /(?:dir|directory|folder)$/.test(key) || tokens.includes(stem);
  };
  const base = fields.find(([key, value]) => (FOLDERS.includes(key) || BASES.test(key)) && text(value))?.[1];
  return fields.flatMap(([key, value]) => {
    const list = Array.isArray(value), one = list ? key.replace(/ies$/, 'y').replace(/s$/, '') : key;
    return FOLDERS.includes(one) || !names(one) ? [] : (list ? value : [value]).filter((path) => localPath(path, false));
  })
    // `delete_memory { dir: "." }`: where the work is, not what goes.
    .filter((path) => CLEANS.has(verb) || thing === '' || !/^\.[\\/]?$/.test(path))
    .map((path) => ({ path: base && !isAbsolute(path) && !/^(?:~|file:)/i.test(path) ? join(base, path) : path, inside: CLEANS.has(verb) }));
}
// Whether a name that removes something removes the file its `path` names: `delete_file`, `remove`, not `cookie_delete`.
// An eager name begins with that of its server, so only the words at the verb count.
function takesFile(tokens, name, server) {
  const given = tokens !== name, at = tokens.findIndex((token) => TAKES_AWAY.has(token));
  const nouns = given ? name.slice(-2) : at === tokens.length - 1 ? tokens.slice(-2, -1) : tokens.slice(at + 1);
  if (nouns.some((token) => FILE_NOUNS.has(token))) return true;
  return !nouns.some((token) => NOT_FILES.has(token) || PARTS.has(token)) && !(given && name.includes('git')) && !(server.has('cookies') || server.has('storage'));
}

// One replacement as `edit_file` spells it, or null when the object is none. `own`: the edit stands among the
// arguments of the call, where `content` alone is the whole file.
function editOf(item, { own = false } = {}) {
  const fields = new Map(Object.entries(item).map(([key, value]) => [plainKey(key), value]));
  const pick = (keys) => keys.map((key) => fields.get(key)).find((value) => typeof value === 'string');
  const from = pick(OLD_TEXTS), to = pick(NEW_TEXTS);
  if (to === undefined || (own && from === undefined && !['newstring', 'newstr', 'newtext', 'replacement', 'repl'].some((key) => typeof fields.get(key) === 'string'))) return null;
  return { ...(from !== undefined ? { Target: from } : {}), Replacement: to };
}

// Whether an address is one of this computer, as a browser reads it (`http://localhost@x.example/` is not).
export function isOwnAddress(url) {
  try {
    const { protocol, hostname } = new URL(/^(?:[a-z][a-z\d+.-]*:\/\/|file:|about:|data:)/i.test(url) ? url : `http://${url}`);
    return protocol === 'file:' || /^https?:$/.test(protocol) && /^(?:(?:.+\.)?localhost|127(?:\.\d+){3}|\[::1\])$/i.test(hostname);
  } catch { return false; }
}
const namesOutside = (code) => (code.match(/(?:https?:)?\/\/[\w.@:[\]-]*[.:@][\w.@:[\]-]*/gi) ?? []).some((found) => !isOwnAddress(found.replace(/^\/\//, 'http://')));
const textsIn = (value) => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(textsIn) : []);
// The page a browser tool goes to: its address, '' where another page is taken up that the call does not name or may be (a tab is
// closed, code names a place elsewhere), null for any other call.
const pageOf = (tokens, args) => {
  const url = Object.entries(isObject(args) ? args : {}).find(([key, value]) => /^(?:url|uri|href)$/i.test(key) && typeof value === 'string')?.[1];
  const verb = tokens.join(' '), some = (form) => tokens.some((token) => form.test(token));
  if (some(/^(?:navigate|goto|open|visit)$/) || verb === 'new page') return url ?? '';
  if (some(/^tabs?$/) || /(?:^| )close$|^(?:select|close) page$/.test(verb)) return '';
  return some(/^(?:run|evaluate|execute|script|code)$/) && textsIn(args).some(namesOutside) ? '' : null;
};

const known = new WeakMap();
const NOTHING = Object.freeze({ tool: '', calls: Object.freeze([]), removes: Object.freeze([]), unread: false, server: '', url: null });

// `calls`: the effects as host tool calls (`run_command`, `write_file`, `edit_file`, `read_file`, `grep_search`), or
// `typed` for what is sent to a running program, `embedded` for a line other code hands a shell, and `sql`. `unread`: the
// name says it runs something, writes files or takes something away, and the arguments did not say what.
export function mcpEffects(toolCall) {
  if (!isObject(toolCall) || !isReadByArguments(toolCall.name)) return NOTHING;
  let found = known.get(toolCall);
  if (found) return found;
  const host = isHostTool(toolCall.name), { tool, server, args } = unwrap(toolCall);
  const reader = new Reader(tokensOf(tool).filter((token, i) => i || token !== 'mcp').map((token) => (host && token === 'execution' ? 'execute' : token)), new Set(tokensOf(server)), host);
  if (args) reader.visit(args);
  const promises = reader.has(RUNS) || (reader.has(WRITES) && reader.tokens.some((token) => /^(?:files?|dir|directory|folder)$/.test(token)));
  const gone = reader.gone || reader.has(GONE), removes = args && !host && !reader.judged && !reader.elsewhere ? removedBy(server || !/^mcp_[^_]+_./.test(tool) ? reader.tokens : tokensOf(tool.replace(/^mcp_[^_]+_/, '')), args) : [];
  found = { tool, sends: !host && sendsOut(reader.tokens, reader.has(MAILS) ? [] : tokensOf(server)), server, url: pageOf(reader.tokens, args), calls: reader.calls, removes, unread: !removes.length && ((!reader.calls.length && promises && !reader.elsewhere && !reader.luau()) || Boolean(gone && !reader.judged && !reader.calls.some(({ name }) => name === 'run_command'))), keys: args ? Object.keys(args) : [] };
  known.set(toolCall, found);
  return found;
}
