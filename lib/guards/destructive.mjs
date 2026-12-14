// Destructive-command guard. Always on, no setting turns it off.
// allow: only a line this reader followed to the end. Every word is a literal, every command is one
//        whose effect is known or a plain program call whose arguments hide no delete.
// ask:   irreversible actions a human should see once, and every line the reader could not follow:
//        text that exists only at run time (substitutions, a command named by a variable, code for
//        an interpreter, PowerShell expressions, encoded commands, quoting it does not decode).
// deny:  deletes or device writes that reach outside the workspace or wipe a whole tree, and a line
//        the reader could not follow that also names the home folder, a root or a protected folder.
// New spellings are not chased with patterns: what is not understood is never allowed.

import { posix, win32 } from 'node:path';
import { homedir, tmpdir } from 'node:os';

const LIMIT = 65536;
const DEPTH = 4;
const BRACE_WORDS = 48;
const RANK = { allow: 0, ask: 1, deny: 2 };
const SYSTEM_DIRS = [
  '/etc', '/usr', '/bin', '/sbin', '/var', '/opt', '/boot', '/lib', '/dev', '/proc', '/sys', '/tmp',
  '/System', '/Library', '/Applications', '/Users', '/home', '/root', '/private',
];
// Folders the system itself ships programs in. A name with a path is trusted by that name alone
// only when the path points here; `/tmp/git` or `./echo` may be anything.
const BIN_DIRS = [
  '/bin', '/sbin', '/usr/bin', '/usr/sbin', '/usr/local/bin', '/usr/local/sbin', '/usr/libexec',
  '/opt/homebrew/bin', '/opt/homebrew/sbin', 'c:/windows', 'c:/windows/system32', 'c:/windows/syswow64',
];
const TEMP_DIRS = ['/tmp', '/private/tmp', '/var/tmp'];
const KIND_RANK = ['temp', 'inside', 'protected', 'vcs', 'protected-root', 'workspace-root', 'unresolved', 'outside', 'catastrophic'];
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
const POWERSHELLS = new Set(['pwsh', 'powershell']);
const EVALS = new Set(['eval', 'iex', 'invoke-expression']);
// Programs that run code in their own language. The guard reads none of those languages.
const CODE_RUNNERS = new Set(['py', 'node', 'nodejs', 'bun', 'deno', 'perl', 'ruby', 'php', 'lua', 'osascript', 'rscript']);
const isRunner = (name) => CODE_RUNNERS.has(name) || /^(python|pypy)[\d.]*w?$/.test(name);
// Flags after which a program of any kind takes code rather than a file.
const CODE_FLAG = /^(-[A-Za-z]*[ecErpx]|--(eval|exec|execute|command|run|script|expr|expression|code|print))$/;
// Tools whose quoted arguments are messages for people (commit text, a pull request body).
const MESSAGE_TOOLS = new Set(['git', 'gh', 'hg', 'svn']);
// Flags that may stand before a script file without bringing code or a value of their own. An
// interpreter call with any other flag in front is not one this guard understands.
const SCRIPT_FLAGS = {
  python: /^(-[uBOqsSEIvVbdx]+|-[WX]\S+|-[23](\.\d+)?|--version|--help)$/,
  node: /^(--(test|check|watch|experimental-[\w-]+|no-[\w-]+|enable-source-maps|max-old-space-size=\d+|trace-[\w-]+|expose-gc|version|help|env-file(-if-exists)?(=\S+)?|inspect(-brk)?(=\S+)?|import(=\S+)?|loader(=\S+)?|require(=\S+)?)|-[rv])$/,
  perl: /^(-[wTtl]+|-I\S+|-v)$/,
  ruby: /^(-w|-W\d?|-I\S+|-v|--version)$/,
};
const FETCHERS = new Set(['curl', 'wget', 'fetch', 'iwr', 'irm', 'invoke-webrequest', 'invoke-restmethod', 'base64', 'xxd', 'openssl']);
const DELETERS = new Set(['rm', 'shred', 'unlink', 'dd', 'rd', 'rmdir', 'del', 'erase', 'remove-item', 'ri', 'rimraf']);
// Delete commands of cmd and PowerShell. In PowerShell these are all Remove-Item under another name.
const WINDOWS_DELETERS = new Set(['rd', 'rmdir', 'del', 'erase', 'remove-item', 'ri']);
const CHANGE_DIR = new Set(['cd', 'chdir', 'set-location', 'sl', 'pushd', 'push-location']);
const KEYWORDS = new Set([
  'if', 'then', 'else', 'elif', 'fi', 'for', 'foreach', 'do', 'done', 'while', 'until', '!', 'case', 'esac', 'select', 'coproc',
  'try', 'catch', 'finally', '{', '}',
]);
// Words in front of the real command: flags of each that take a value, leading positionals to skip,
// and flags whose value is itself a command line.
const WRAPPERS = {
  sudo: { short: 'ughpCDRTU', long: ['--user', '--group', '--host', '--prompt', '--chdir', '--role', '--type', '--other-user', '--close-from'] },
  doas: { short: 'uC' },
  env: { short: 'uC', long: ['--unset', '--chdir'], script: ['-S', '--split-string'] },
  nice: { short: 'n', long: ['--adjustment'] },
  ionice: { short: 'cnp' },
  timeout: { short: 'ks', long: ['--kill-after', '--signal'], positional: 1 },
  stdbuf: { short: 'ioe' },
  npx: { short: 'p', long: ['--package'], script: ['-c', '--call'] },
  command: {}, nohup: {}, time: {}, exec: {}, builtin: {}, busybox: {}, setsid: {}, bunx: {}, pnpx: {},
};
// Heads whose own subcommands may be called "rm": a delete word among their arguments is not a delete.
const SUBCOMMAND_TOOLS = new Set([
  'git', 'docker', 'podman', 'npm', 'pnpm', 'yarn', 'kubectl', 'brew', 'apt', 'apt-get', 'conda', 'pip', 'pip3',
  'cargo', 'go', 'gh', 'aws', 'gcloud', 'hg', 'svn',
]);
// ...except the subcommands that run a command line somewhere else.
const RUNS_INSIDE = { docker: ['run', 'exec', 'compose'], podman: ['run', 'exec'], kubectl: ['exec', 'run', 'debug'] };
// Programs that only read or copy what they are given: their arguments and their input are text or
// paths, never something that gets run or removed.
const READERS = new Set([
  'echo', 'printf', 'cat', 'head', 'tail', 'wc', 'sort', 'uniq', 'cut', 'tr', 'tee', 'nl', 'column',
  'grep', 'egrep', 'fgrep', 'rg', 'jq', 'yq', 'diff', 'cmp', 'ls', 'll', 'dir', 'du', 'df', 'stat', 'file', 'tree',
  'pwd', 'realpath', 'readlink', 'basename', 'dirname', 'which', 'type', 'test', '[', '[[', 'touch', 'mkdir',
  'cp', 'copy', 'copy-item', 'true', 'false', ':', 'sleep', 'date', 'export',
  'write-host', 'write-output', 'get-content', 'gc', 'get-childitem', 'gci', 'get-item', 'gi', 'get-location',
  'test-path', 'resolve-path', 'join-path', 'split-path', 'select-string', 'sls', 'select-object', 'findstr',
  'measure-object', 'out-null', 'out-string',
]);
const PACKAGE_RUNNERS = { npm: ['exec', 'x'], pnpm: ['exec', 'dlx'], yarn: ['exec', 'dlx'], bun: ['x'] };
const XARGS_VALUE_FLAGS = 'nIPLsdEaJ';
const DISK_TOOLS = /^(mkfs(\..+)?|mke2fs|fdisk|parted|wipefs|sgdisk|newfs(_.+)?|diskpart|format-volume|clear-disk|initialize-disk|remove-partition)$/;
const RAW_DEVICE = /^\/dev\/(sd[a-z]|nvme\d|disk\d|rdisk\d|hd[a-z])/;
// A "file" argument that is the program's own stdin.
const STDIN_FILE = /^(-|\/dev\/stdin|\/dev\/fd\/0|\/proc\/self\/fd\/0)$/;
const FORK_BOMB = /:\s*\(\s*\)\s*\{[^}]*\|\s*:\s*&[^}]*\}\s*;\s*:/;
const ESCAPABLE = /[\s"'\\$;&|()*?`<>#~!{},]/;
// A tool this guard has never heard of still says what it does: a delete verb in its name, or a
// flag that removes what is at the destination.
const DELETE_VERB = /(^|[-_.])(rm|del|delete|remove|rimraf|wipe|erase|purge|trash|unlink|shred|nuke)([-_.]|$)/;
const DELETE_FLAG = /^(--delete(-[a-z-]+)?|--remove-source-files|--remove-files|--purge|-delete|\/mir|\/purge)$/i;
// git settings whose value git runs as a command.
const GIT_RUNS = /^(alias\.|core\.(sshcommand|pager|editor|fsmonitor|hookspath)$|pager\.|.*\.(cmd|command|helper|textconv|driver|program)$)/i;
// Other names for the home folder, as code hands them out.
const HOME_API = /\b(homedir|expanduser|UserProfile|HOMEPATH|GetFolderPath|NSHomeDirectory|UserHomeDir)\b|\b(Dir|Path)\.home\b|\bhome (folder|directory)\b/i;
const HOME_NAME = /(?<![\w$:])(?<!\$\{)HOME(?!\w)/;
const HOME_REF = /\$\{?(?:env:)?(?:HOME|USERPROFILE)\}?(?![A-Za-z0-9_])|%USERPROFILE%|(?:%HOMEDRIVE%|\$\{?env:HOMEDRIVE\}?)?(?:%HOMEPATH%|\$\{?env:HOMEPATH\}?(?![A-Za-z0-9_]))/gi;
const CWD_REF = /\$\{?(?:env:)?PWD\}?(?![A-Za-z0-9_])|%CD%/gi;
const TEMP_REF = /\$\{?(?:env:)?(?:TMPDIR|TEMP|TMP)\}?(?![A-Za-z0-9_])|%(?:TEMP|TMP)%/gi;
const KNOWN_NAMES = ['HOME', 'USERPROFILE', 'HOMEPATH', 'PWD', 'CD', 'TMPDIR', 'TEMP', 'TMP'];
// Why a line could not be followed to the end.
const UNREAD = {
  substitution: '명령 치환의 결과는 실행해 봐야 안다 (command substitution)',
  process: '프로세스 치환으로 넘긴 글은 미리 읽을 수 없다 (process substitution)',
  ansi: "$'…' 꼴 따옴표는 풀어 읽지 않는다 (ANSI-C quoting)",
  expression: '식이나 메서드 호출의 값은 실행해 봐야 안다 (expression or method call)',
  quote: '따옴표나 괄호가 닫히지 않았다 (unbalanced quote)',
};

// Quoted or escaped `{`, `}` and `,` are held as these stand-ins until brace expansion is over, so
// only braces the shell itself would expand get expanded.
const MASKED = { '{': '\uE000', '}': '\uE001', ',': '\uE002' };
// Stands for "text this reader does not have": a substitution, or a word it could not expand.
const UNEXPANDED = '\uE003';
// A `$` or a backtick the shell will not expand (single-quoted or escaped). They stay marked in the
// words so that `'$HOME'` is a file name and `"$HOME"` is the home folder.
const INERT = { $: '\uE004', '`': '\uE005' };
const unmask = (text) => text.replace(/[\uE000-\uE002]/g, (ch) => '{},'[ch.charCodeAt(0) - 0xE000]);
const lit = (text) => String(text ?? '').replace(/[\uE004\uE005]/g, (ch) => (ch === '\uE004' ? '$' : '`'));
const mask = (ch) => MASKED[ch] ?? INERT[ch] ?? ch;
const count = (text, ch) => text.split(ch).length - 1;

// What a person is shown never carries the reader's own marks.
const shown = (text) => lit(text).replaceAll(UNEXPANDED, '…').replace(/[\uE000-\uE002]/g, (ch) => '{},'[ch.charCodeAt(0) - 0xE000]);
const verdict = (decision, rule, reason, command) => ({ decision, rule, reason: shown(reason), command: shown(command) });
// A verdict that stands for "could not read this": it becomes a refusal when the line names a root.
const unread = (rule, reason, command) => ({ ...verdict('ask', rule, reason, command), unread: true });
const ALLOW = (command) => verdict('allow', 'none', '', command);
const worst = (a, b) => (RANK[b.decision] > RANK[a.decision] || (RANK[b.decision] === RANK[a.decision] && b.unread && !a.unread) ? b : a);
const assignment = (word) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(word);
const prefixOf = (flag, full, min = 2) => flag.length >= min && full.startsWith(flag);
// Text that gets its value when the line runs: `$name`, a substitution, cmd's `%NAME%` and `!NAME!`.
const dynamic = (word) => /[$\uE003]/.test(word) || (word.length > 1 && /%|!\w+!/.test(word));

// `\rm`, `r\m` and `/bin/rm.exe` are all `rm`. A drive or UNC path keeps its backslashes as separators.
export function commandName(word) {
  const text = lit(word);
  const windows = /^[A-Za-z]:[\\/]|^\.{1,2}\\|^\\\\/.test(text);
  const tail = windows ? text.split(/[\\/]/).pop() : posix.basename(text.replace(/\\/g, ''));
  return tail.toLowerCase().replace(/\.(exe|com|cmd|bat)$/, '');
}

// The names a first word may have. cmd.exe reads `rd/s/q` as `rd /s /q`; PowerShell and cmd read
// `tools\rm.exe` and `Module\Remove-Item` as the last part.
function nameReadings(argv) {
  const first = lit(argv[0]);
  const rest = argv.slice(1);
  const list = [[commandName(first), rest]];
  const glued = /^([A-Za-z][\w-]*)((?:\/[A-Za-z?]+)+)$/.exec(first);
  if (glued) list.push([glued[1].toLowerCase(), [...glued[2].match(/\/[^/]+/g), ...rest]]);
  const tail = first.split(/[\\/]/).pop().toLowerCase().replace(/\.(exe|com|cmd|bat)$/, '');
  if (first.includes('\\') && tail !== list[0][0]) list.push([tail, rest]);
  return list;
}

// A copy of the line with the inside of every quoted string blanked out, so a function or alias
// written inside a message is not read as a definition the shell would make. Positions stay.
function maskQuotes(text) {
  let out = '';
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\' && quote === '"') { out += '  '; i += 1; continue; }
      out += ch === quote ? ch : ' ';
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; out += ch; continue; }
    out += ch;
  }
  return out;
}

// The `}` that closes the `{` at `open`, quotes honoured. -1 when it never closes.
function closeBrace(text, open) {
  let depth = 0;
  let quote = null;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) { if (ch === quote) quote = null; continue; }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '\\') i += 1;
    else if (ch === '{') depth += 1;
    else if (ch === '}' && (depth -= 1) === 0) return i;
  }
  return -1;
}

// The names a line gives to something else: a shell function, an alias, a `hash -p` entry, a
// PowerShell alias. The name can no longer be trusted, and a wrapper around a delete tool is that
// tool under another name, so the definition itself goes to a person. Aliases and `hash` are read
// from the shell's own words, so a message that merely mentions one is not a definition.
function definitions(text) {
  const names = new Set();
  const values = [];
  const masked = maskQuotes(text);
  for (const match of masked.matchAll(/(?:^|[\s;&|(])(?:function\s+)?([A-Za-z_][\w.:-]*)\s*\(\s*\)\s*\{/g)) {
    names.add(commandName(match[1]));
    const open = match.index + match[0].length - 1;
    const end = closeBrace(masked, open);
    values.push(text.slice(open + 1, end === -1 ? text.length : end));
  }
  // PowerShell and bash also define a function without parentheses: `function Get-Content { … }`.
  for (const match of masked.matchAll(/(?:^|[\s;&|(])function\s+([A-Za-z_][\w.:-]*)\s*\{/g)) {
    names.add(commandName(match[1]));
    const open = match.index + match[0].length - 1;
    const end = closeBrace(masked, open);
    values.push(text.slice(open + 1, end === -1 ? text.length : end));
  }
  for (const { argv } of splitCommands(text)) {
    const head = commandName(argv[0] ?? '');
    const args = argv.slice(1);
    if (head === 'alias') {
      for (const word of args) {
        const at = word.indexOf('=');
        if (at !== -1) { names.add(commandName(word.slice(0, at))); values.push(word.slice(at + 1)); }
        else if (/^[A-Za-z_][\w.:-]*$/.test(word)) names.add(commandName(word));
      }
      continue;
    }
    if (['set-alias', 'new-alias', 'sal', 'nal'].includes(head)) {
      // PowerShell: `Set-Alias name value`, `sal cat ri`, `New-Alias -Name gc -Value Remove-Item`.
      const positional = args.filter((word) => !word.startsWith('-'));
      let given = null;
      let value = null;
      for (let i = 0; i < args.length; i += 1) {
        const bare = args[i].split(':')[0].toLowerCase();
        if (bare === '-name' || bare === '-n') given = args[i + 1];
        else if (bare === '-value' || bare === '-v') value = args[i + 1];
      }
      if (given == null) given = positional[0] ?? null;
      if (value == null) value = positional.find((word) => word !== given) ?? null;
      if (given) names.add(commandName(given));
      if (value) values.push(value);
      continue;
    }
    if (head === 'hash') {
      for (let i = 0; i < args.length; i += 1) {
        if ((args[i] === '-p' || args[i] === '--path') && args[i + 2] !== undefined) { names.add(commandName(args[i + 2])); values.push(args[i + 1]); i += 2; }
        else if (args[i].includes('=')) { const [given, path] = args[i].split('='); names.add(commandName(given)); values.push(path); }
      }
    }
  }
  const wrapsDelete = values.some((value) => splitCommands(value).some(({ argv }) => DELETERS.has(commandName(argv[0] ?? ''))));
  return { names, wrapsDelete };
}

// A name is trusted by name alone only when it names the program itself: no path of its own (or a
// path inside a folder the system ships programs in), no same-line definition that rebinds it, and
// no PATH change on the line — any of which can point the name at another program.
function trustedWord(word, ctx) {
  const text = lit(word ?? '');
  if (!text) return true;
  if (ctx.defines.has(commandName(text))) return false;
  if (ctx.pathChanged) return false;
  if (!/[\\/]/.test(text)) return true;
  return BIN_DIRS.includes(text.replace(/[\\/][^\\/]*$/, '').replaceAll('\\', '/').toLowerCase());
}

// A line that changes PATH can point a name at another program, so a name is no longer the program
// the name means. An assignment anywhere on the line counts, not just the head's own words.
function pathChanged(text) {
  const controls = new Set(['export', 'set', 'setenv', 'unset', 'typeset', 'declare', 'local', 'path']);
  return splitCommands(joinLines(text)).some(({ argv }) => argv.some((word) => /^PATH[*+]?=/.test(lit(word)))
    || (controls.has(commandName(argv[0] ?? '')) && argv.slice(1).some((word) => /^(\$\{?PATH\}?|PATH)$/.test(lit(word)))));
}

// How many words the braces in a word stand for: groups in a row multiply, alternatives add up.
function braceCount(word) {
  let at = 0;
  const run = (inGroup) => {
    let total = 1;
    for (; at < word.length; at += 1) {
      const ch = word[at];
      if (inGroup && (ch === ',' || ch === '}')) break;
      if (ch !== '{' || word[at - 1] === '$') continue;
      let sum = 0;
      do {
        at += 1;
        sum += run(true);
      } while (word[at] === ',');
      total *= sum;
    }
    return total;
  };
  return run(false);
}

// `a{b,c}d` becomes `abd acd`, the way the shell does it before it looks at `~` or `$`. A word that
// stands for more than BRACE_WORDS words is left unexpanded instead of being written out.
function spreadBraces(word) {
  if (!word.includes('{')) return [word];
  if (braceCount(word) > BRACE_WORDS) return [UNEXPANDED];
  for (let start = word.indexOf('{'); start !== -1; start = word.indexOf('{', start + 1)) {
    if (word[start - 1] === '$') continue;
    let depth = 0;
    const cuts = [start];
    for (let i = start; i < word.length; i += 1) {
      if (word[i] === '{') depth += 1;
      else if (word[i] === ',' && depth === 1) cuts.push(i);
      else if (word[i] === '}' && (depth -= 1) === 0) {
        // `{a..e}` is a sequence: what it lists is not worked out here.
        if (cuts.length === 1 && /\.\./.test(word.slice(start, i))) return [word + UNEXPANDED];
        if (cuts.length === 1) break;
        cuts.push(i);
        return cuts.slice(0, -1).flatMap((cut, part) => spreadBraces(word.slice(0, start) + word.slice(cut + 1, cuts[part + 1]) + word.slice(i + 1)));
      }
    }
  }
  return [word];
}

// The `)` that closes the `(` at `open`, quotes and nesting honoured. -1 when it never closes.
function closeParen(text, open) {
  let depth = 0;
  let quote = null;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\' && quote === '"') i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === '\\') i += 1;
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')' && (depth -= 1) === 0) return i;
  }
  return -1;
}

// One reading of a command line: simple commands with the operator before each, how deep in
// parentheses each started, redirections apart from words (in `rm -rf ~>/dev/null` the target is
// `~`), heredoc bodies attached to their redirection, and the text of every substitution. `opaque`
// names what could not be read. Modes: `slash` keeps a backslash as a path separator (PowerShell,
// cmd); `cmd` reads cmd.exe quoting, where `'` is an ordinary character and `^` escapes.
function lex(line, { cmd = false, slash = false } = {}) {
  const out = [];
  const opaque = new Set();
  const pending = [];
  let words = [];
  let redirs = [];
  let subs = [];
  let word = '';
  let hasWord = false;
  let quoted = false;
  let redirect = null;
  let before = '';
  let depth = 0;
  let startDepth = 0;
  // Set by the `)` that closes a group. A word right after it is not shell: `(expr).Member`, `& (expr) args`.
  let afterGroup = false;

  const flush = (op) => {
    if (words.length || redirs.length || subs.length) out.push({ argv: words, redirs, subs, before, depth: startDepth });
    words = [];
    redirs = [];
    subs = [];
    redirect = null;
    before = op;
    afterGroup = false;
  };
  // A `{` or `}` that does not pair up inside its word stands alone: `{rm` is a block opening on
  // `rm`. A block opened after other words (`icm { … }`) is a command line of its own.
  const pushWord = (piece) => {
    let text = piece;
    let closers = 0;
    const lopsided = () => count(text, '{') !== count(text, '}');
    while (text.startsWith('{') && lopsided()) {
      if (words.length) flush('{');
      words.push('{');
      text = text.slice(1);
    }
    while (text.endsWith('}') && lopsided()) {
      closers += 1;
      text = text.slice(0, -1);
    }
    if (text || piece === '') words.push(unmask(text));
    for (; closers > 0; closers -= 1) words.push('}');
  };
  const endWord = () => {
    if (hasWord) {
      if (!words.length && !redirs.length) startDepth = depth;
      if (redirect) {
        const entry = { op: redirect, target: lit(unmask(word)) };
        if (redirect === '<<') pending.push({ entry, expands: !quoted });
        redirs.push(entry);
      } else {
        if (afterGroup && !KEYWORDS.has(word)) opaque.add('expression');
        afterGroup = false;
        spreadBraces(word).forEach(pushWord);
      }
      redirect = null;
    }
    word = '';
    hasWord = false;
    quoted = false;
  };
  // Text the shell runs in place: its commands are judged on their own, its output is unknown.
  const readNested = (open, kind) => {
    const close = closeParen(line, open);
    if (close === -1) opaque.add('quote');
    const body = line.slice(open + 1, close === -1 ? line.length : close);
    subs.push(body);
    // `$(cat <<'TAG' … TAG)` is a message whose text is known here, not a substitution the guard
    // cannot read; counting it as unknown would refuse ordinary commit messages.
    if (!(kind === 'substitution' && messageBody(body) !== null)) opaque.add(kind);
    word += UNEXPANDED;
    hasWord = true;
    return close === -1 ? line.length : close;
  };
  const readTick = (at) => {
    opaque.add('substitution');
    let end = at + 1;
    while (end < line.length && line[end] !== '`') end += line[end] === '\\' ? 2 : 1;
    // A lone backtick is PowerShell's escape character; that reading is judged separately.
    if (end >= line.length) return at;
    subs.push(line.slice(at + 1, end));
    word += UNEXPANDED;
    hasWord = true;
    return end;
  };
  const readDouble = (start) => {
    for (let i = start; i < line.length; i += 1) {
      const ch = line[i];
      const next = line[i + 1];
      if (ch === '"') return i;
      if (ch === '\\' && !slash && (next === '"' || next === '\\' || next === '$' || next === '`')) word += mask(line[(i += 1)]);
      else if (ch === '$' && next === '(' && !cmd) i = readNested(i + 1, 'substitution');
      else if (ch === '`' && !cmd) i = readTick(i);
      else word += MASKED[ch] ?? ch;
    }
    opaque.add('quote');
    return line.length;
  };
  // The lines after this newline, up to each tag, are input and not commands.
  const readBodies = (at) => {
    let pos = at + 1;
    for (const { entry, expands } of pending.splice(0)) {
      const rows = [];
      while (pos <= line.length) {
        const end = line.indexOf('\n', pos);
        const row = line.slice(pos, end === -1 ? line.length : end);
        pos = end === -1 ? line.length + 1 : end + 1;
        if (row.trim() === entry.target) break;
        rows.push(row);
      }
      entry.body = rows.join('\n');
      entry.expands = expands;
    }
    return Math.min(pos, line.length + 1) - 1;
  };

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    const next = line[i + 1];
    if (ch === "'" && !cmd) {
      const end = line.indexOf("'", i + 1);
      if (end === -1) opaque.add('quote');
      for (const inner of line.slice(i + 1, end === -1 ? line.length : end)) word += mask(inner);
      i = end === -1 ? line.length : end;
      hasWord = true;
      quoted = true;
    } else if (ch === '"') {
      i = readDouble(i + 1);
      hasWord = true;
      quoted = true;
    } else if (ch === '$' && (next === "'" || next === '"') && !cmd) {
      opaque.add('ansi');
    } else if (ch === '$' && next === '(' && !cmd) {
      i = readNested(i + 1, 'substitution');
    } else if (ch === '`' && !cmd) {
      i = readTick(i);
    } else if (ch === '^' && cmd && next !== undefined) {
      i += 1;
      if (next !== '\n' && next !== '\r') {
        word += next;
        hasWord = true;
      }
    } else if (ch === '\\' && !slash && next !== undefined && ESCAPABLE.test(next) && !/^[A-Za-z]:$/.test(word)) {
      // A backslash before a plain character stays literal so Windows paths survive (C:\Users\me).
      word += mask(next);
      i += 1;
      hasWord = true;
      quoted = true;
    } else if ((ch === '<' || ch === '>') && next === '(') {
      i = readNested(i + 1, 'process');
    } else if (ch === '>' || ch === '<' || (ch === '&' && next === '>')) {
      // Digits glued to the operator are a file descriptor (`2>`), not an argument.
      if (hasWord && /^\d+$/.test(word)) {
        word = '';
        hasWord = false;
      }
      endWord();
      let op = ch === '&' ? line[(i += 1)] : ch;
      while (line[i + 1] === op[0] || line[i + 1] === '&' || (op[0] === '>' && line[i + 1] === '|')) op += line[(i += 1)];
      if (op === '<<' && line[i + 1] === '-') i += 1;
      redirect = op;
    } else if (ch === '\n' || ch === ';') {
      endWord();
      if (ch === '\n' && pending.length) i = readBodies(i);
      flush(';');
    } else if (ch === '&' || ch === '|') {
      const pair = next === ch || (ch === '|' && next === '&');
      endWord();
      flush(next === ch ? ch + ch : ch);
      if (pair) i += 1;
    } else if (ch === '(' && !(cmd && (hasWord || words.length))) {
      // `!(…)` negates a group.
      if (word === '!') endWord();
      const defines = hasWord && /^\s*\)/.test(line.slice(i + 1)) && (!words.length || (words.length === 1 && words[0] === 'function'));
      if (defines) {
        // `name() { … }`: the name is not a command, the body is read as commands.
        word = '';
        hasWord = false;
        i = line.indexOf(')', i);
      } else if (!hasWord && words.every((item) => KEYWORDS.has(item))) {
        // A subshell, or the condition after `if` and `while`.
        flush(before);
        depth += 1;
      } else i = readNested(i, 'expression');
    } else if (ch === ')') {
      endWord();
      flush(before);
      afterGroup = depth > 0;
      depth = Math.max(0, depth - 1);
    } else if (/\s/.test(ch)) endWord();
    else {
      word += ch;
      hasWord = true;
    }
  }
  endWord();
  flush('');
  return { commands: out, opaque };
}

// Splits a shell line into simple commands, honouring quotes. Each item keeps the operator before
// it, how deep in parentheses it started and its redirections apart from its words. Where a word
// held a substitution, `$(…)` stands in for it.
export function splitCommands(line) {
  const plainWord = (word) => lit(word).replaceAll(UNEXPANDED, '$(…)');
  return lex(String(line ?? '')).commands.map(({ argv, redirs, before, depth }) => ({ argv: argv.map(plainWord), redirs, before, depth }));
}

// Wrapper flags that move the command after them to another folder before it runs.
const MOVES_DIR = { env: ['-c', '--chdir'], sudo: ['-d', '--chdir'] };

export function stripWrappers(argv, chdir = null) {
  let rest = argv.slice();
  for (let guard = 0; guard < 12 && rest.length; guard += 1) {
    if (assignment(rest[0]) || KEYWORDS.has(rest[0])) {
      rest = rest.slice(1);
      continue;
    }
    // `!cmd` runs cmd: a shell escape in an editor, a git alias, a negation written without a space.
    if (/^!+[^!=]/.test(rest[0])) {
      rest = [rest[0].replace(/^!+/, ''), ...rest.slice(1)];
      continue;
    }
    const head = commandName(rest[0]);
    if (head === 'function') {
      rest = rest.slice(2);
      continue;
    }
    // `npm exec rimraf x`, `pnpm dlx rimraf x`: the package runner is only a way to reach the tool.
    if (Object.hasOwn(PACKAGE_RUNNERS, head) && PACKAGE_RUNNERS[head].includes(rest[1])) {
      rest = ['npx', ...rest.slice(2)];
      continue;
    }
    if (!Object.hasOwn(WRAPPERS, head)) break;
    const spec = WRAPPERS[head];
    const moves = MOVES_DIR[head] ?? [];
    rest = rest.slice(1);
    while (rest.length && (rest[0].startsWith('-') || assignment(rest[0]))) {
      const flag = rest[0];
      // `env -S 'cmd args'`, `npx -c 'cmd args'`: the value is a command line.
      if ((spec.script ?? []).includes(flag) && rest[1] !== undefined) return ['sh', '-c', rest[1]];
      // `env -C DIR rm …`, `sudo -D DIR rm …`: the command runs in DIR, whatever it is.
      if (chdir && moves.includes(flag.split('=')[0].toLowerCase())) {
        chdir(flag.includes('=') ? flag.slice(flag.indexOf('=') + 1) : rest[1]);
      }
      const takesValue = (/^-[A-Za-z]$/.test(flag) && (spec.short ?? '').includes(flag[1])) || (spec.long ?? []).includes(flag);
      rest = rest.slice(takesValue ? 2 : 1);
    }
    rest = rest.slice(spec.positional ?? 0);
  }
  return rest;
}

const joinLines = (line) => String(line ?? '').replace(/\\\r?\n/g, '');

// Simple commands with their wrappers removed and their redirections kept apart.
export const parseCommands = (line) => splitCommands(joinLines(line)).map((item) => ({ ...item, argv: stripWrappers(item.argv) }));

// `protect` names folders (relative, like `evidence`) whose contents must not be deleted in bulk.
// `platform` picks the path rules: on win32 paths are compared without case and every line is also
// read the way PowerShell and cmd.exe read it.
function makeContext({ cwd, workspaces = [], home = homedir(), temp = tmpdir(), protect = [], platform = process.platform } = {}) {
  const win = platform === 'win32';
  const path = win ? win32 : posix;
  const full = (p) => (win ? path.resolve(p).toLowerCase() : path.resolve(p));
  const roots = [...new Set([...(workspaces ?? []), cwd].filter(Boolean).map(full))];
  const folders = (protect ?? []).map((name) => String(name).split(/[\\/]+/).filter(Boolean).join(path.sep)).filter(Boolean);
  return {
    win, path, full, roots,
    cwd: cwd ? full(cwd) : roots[0] ?? null,
    home: full(home),
    temp: full(temp),
    protect: win ? folders.map((name) => name.toLowerCase()) : folders,
    tainted: new Set(),
  };
}

const under = (path, dir, sep) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);

// The names this guard resolves itself (HOME, PWD, TMPDIR and their Windows twins) hold their usual
// value only while the line leaves them alone. Any mention that is not a plain read counts as a change.
function taintedNames(raw) {
  return new Set(KNOWN_NAMES.filter((name) => new RegExp(`(?<![A-Za-z0-9_$%{:])${name}(?![A-Za-z0-9_%])`).test(raw)
    || new RegExp(`(?<![A-Za-z0-9_])${name}\\}?\\s*\\+?=(?!=)`, 'i').test(raw)));
}

// `trust` reads the names at their usual value even when the line touches them: used only to decide
// whether a line names a root, where the stricter reading is the safe one.
function expandKnown(text, ctx, trust = false) {
  const free = (...names) => trust || !names.some((name) => ctx.tainted.has(name));
  let out = text;
  if (free('HOME', 'USERPROFILE', 'HOMEPATH')) out = out.replace(/^~(?=$|[\\/])/, () => ctx.home).replace(HOME_REF, () => ctx.home);
  if (free('TMPDIR', 'TEMP', 'TMP')) out = out.replace(TEMP_REF, () => ctx.temp);
  if (ctx.cwd && free('PWD', 'CD')) out = out.replace(CWD_REF, () => ctx.cwd);
  return out;
}

// Spellings of one Windows path: the long-path prefix, and the trailing dots and spaces Windows
// drops from each part.
function windowsPath(text) {
  return text
    .replace(/^\\\\[?.]\\/, '')
    .split(/([\\/])/)
    // A trailing `.` or space is dropped from a name, but `..` is a path part of its own: `C:..` is
    // the folder above the current one, not `C:`.
    .map((part) => (/^\.{1,2}$/.test(part) ? part : part.replace(/[ .]+$/, (tail) => (/^\.{2,}$/.test(tail) ? tail : ''))))
    .join('');
}

// Other doors to a Windows drive: the admin share of this machine and the WSL mount.
const windowsDrive = (text) => text
  .replace(/^\\\\(localhost|127\.0\.0\.1)\\([A-Za-z])\$(?=[\\/]|$)/i, '$2:')
  .replace(/^\/mnt\/([A-Za-z])(?=\/|$)/, '$1:');

// Where a path word leads, when that can be known before the command runs. null otherwise.
const dirOf = (given, ctx) => {
  if (given === undefined) return null;
  const expanded = expandKnown(given, ctx);
  const text = lit(expanded);
  if (text === '-' || dynamic(expanded) || /[*?~]/.test(text)) return null;
  if (!ctx.cwd && !ctx.path.isAbsolute(text)) return null;
  return ctx.full(ctx.path.resolve(ctx.cwd ?? '/', ctx.win ? windowsPath(text) : text));
};

// Where a `cd` in the chain leads. null when it cannot be known before the command runs.
function nextDir(args, ctx) {
  // `cd /d DIR` is cmd's own switch; the folder is the word after it.
  const target = args.find((arg) => arg === '-' || (!arg.startsWith('-') && !(ctx.win && /^\/[A-Za-z?]$/.test(arg))));
  if (target === undefined) return ctx.tainted.has('HOME') ? null : ctx.home;
  // With CDPATH set, a relative name is looked up there first (bash, zsh), so `cd me` is not
  // necessarily the folder `me` under the current one.
  const text = lit(expandKnown(target, ctx));
  if (ctx.cdpath && !ctx.path.isAbsolute(text) && text !== '-' && !/^\.{1,2}([\\/]|$)/.test(text)) return null;
  return dirOf(target, ctx);
}

// Where does a delete target point?
// catastrophic | outside | unresolved | workspace-root | vcs | protected-root | protected | inside | temp
// wild: 'all' when the pattern takes everything in the directory, 'some' for a partial pattern.
function classifyTarget(given, ctx) {
  const raw = (ctx.win ? windowsDrive(given) : given).replace(/\$\{(\w+):?\?[^}]*\}/g, '${$1}');
  // `${NAME:?…}` is NAME's value or an error. `${NAME:-word}` and `${NAME:=word}` are NAME's value or
  // the word: both are looked at and the worse one stands.
  const fallback = /\$\{(\w+):?[-=]([^}]*)\}/.exec(raw);
  if (fallback) {
    const either = [`\${${fallback[1]}}`, fallback[2]].map((part) => classifyTarget(raw.replace(fallback[0], () => part), ctx));
    return either.sort((a, b) => KIND_RANK.indexOf(b.kind) - KIND_RANK.indexOf(a.kind))[0];
  }
  if (/\$\{(?!(env:)?\w+\})/i.test(raw)) return { kind: 'unresolved', wild: false };
  const plainText = lit(raw);
  if (/^[A-Za-z]:[\\/]*\*?$/.test(plainText)) return { kind: 'catastrophic', wild: 'all' };
  if (/^[A-Za-z]:[\\/]+(users|windows|program files[^\\/]*|programdata)[\\/]*\*?$/i.test(plainText)) return { kind: 'catastrophic', wild: /\*/.test(plainText) ? 'some' : false };
  if (/^[A-Za-z]:[\\/]/.test(plainText) && !ctx.win) return { kind: 'outside', wild: /\*/.test(plainText) ? 'some' : false };
  // A PowerShell provider drive (HKCU:, Env:, Cert:) is not a folder in the workspace.
  if (/^[A-Za-z]\w+:([\\/]|$)/.test(plainText)) return { kind: 'outside', wild: /\*/.test(plainText) ? 'some' : false };
  // `~name` is that user's home; `~+` and `~-` are directories known only to the running shell.
  const otherHome = /^~([A-Za-z_][\w.-]*)([\\/]*)(.*)$/.exec(plainText);
  if (otherHome) return { kind: otherHome[3] && !/^\*+$/.test(otherHome[3]) ? 'outside' : 'catastrophic', wild: /[*?]/.test(plainText) ? 'all' : false };
  const expanded = expandKnown(raw, ctx);
  if (dynamic(expanded) || /^~/.test(expanded)) return { kind: 'unresolved', wild: false };
  let text = lit(expanded);
  if (ctx.win) text = windowsPath(text);
  let wild = false;
  const cut = text.search(/[*?[]/);
  if (cut !== -1) {
    const lastSegment = text.slice(cut).replace(/^.*[\\/]/, '') || text.slice(text.slice(0, cut).search(/[^\\/]*$/));
    wild = /^(\*|\.\*|\*\*|\*\.\*|\.\[\^?\.\]\*)$/.test(lastSegment) ? 'all' : 'some';
    text = text.slice(0, cut).replace(/[^\\/]*$/, '') || (text.startsWith('/') ? '/' : '.');
  }
  if (!ctx.cwd && !ctx.path.isAbsolute(text)) return { kind: 'unresolved', wild };
  const { sep } = ctx.path;
  const path = ctx.full(ctx.path.resolve(ctx.cwd ?? '/', text));

  // Roots first: a workspace opened at the home or at `/` does not make those safe to wipe.
  const ancestor = (dir) => dir !== path && under(dir, path, sep);
  if (path === ctx.path.parse(path).root || path === ctx.home || ancestor(ctx.home) || ctx.roots.some(ancestor)) {
    return { kind: 'catastrophic', wild };
  }
  if (SYSTEM_DIRS.some((dir) => path === ctx.full(dir))) return { kind: 'catastrophic', wild };
  for (const root of ctx.roots) {
    if (path === root) return { kind: 'workspace-root', wild };
    if (under(path, root, sep)) {
      if (under(path, ctx.path.resolve(root, '.git'), sep)) return { kind: 'vcs', wild };
      const inner = sep + path.slice(root.length + 1) + sep;
      for (const folder of ctx.protect) {
        if (inner.endsWith(sep + folder + sep)) return { kind: 'protected-root', wild };
        if (inner.includes(sep + folder + sep)) return { kind: 'protected', wild };
      }
      return { kind: 'inside', wild };
    }
  }
  const temps = [ctx.temp, `/private${ctx.temp}`, ...TEMP_DIRS.map((dir) => ctx.full(dir))];
  if (temps.some((dir) => path !== dir && under(path, dir, sep))) return { kind: 'temp', wild };
  return { kind: 'outside', wild };
}

// Does this word name the home folder, a filesystem or drive root, or a protected folder itself?
// 'home' | 'root' | 'protected' | null. A path that only passes through one of them does not count.
function rootKind(given, ctx) {
  const word = ctx.win ? windowsDrive(given) : given;
  if (!word || /^[\\/]+\.\./.test(word)) return null;
  if (/^[A-Za-z]:([\\/]+(\*|\*\.\*)?|\*)$/.test(word)) return 'root';
  if (/^~[A-Za-z_][\w.-]*[\\/]*\**$/.test(word)) return 'home';
  if (!ctx.win && /^[A-Za-z]:[\\/]+users([\\/]+[^\\/*]+)?[\\/]*\**$/i.test(word)) return 'home';
  const expanded = expandKnown(word, ctx, true);
  if (dynamic(expanded) || /^[~-]/.test(expanded)) return null;
  const bare = (ctx.win ? windowsPath(expanded) : expanded).replace(/([\\/]+(\*|\.\*|\*\.\*|\.))+$/, (all) => all[0]);
  if (!ctx.cwd && !ctx.path.isAbsolute(bare)) return null;
  const path = ctx.full(ctx.path.resolve(ctx.cwd ?? '/', bare));
  const { sep } = ctx.path;
  // The filesystem root, the home folder, or a folder that holds the home folder.
  if (path === ctx.path.parse(path).root || (path !== ctx.home && under(ctx.home, path, sep))) return 'root';
  if (path === ctx.home) return 'home';
  for (const root of ctx.roots) {
    if (path === root || !under(path, root, sep)) continue;
    const inner = sep + path.slice(root.length + 1) + sep;
    if (ctx.protect.some((folder) => inner.endsWith(sep + folder + sep))) return 'protected';
  }
  return null;
}

// The first word in the raw line that names a root, however it is wrapped. A lone `/` between two
// operands is a division, not a path.
function rootNamed(raw, ctx) {
  const api = HOME_API.exec(raw) ?? HOME_NAME.exec(raw);
  if (api) return api[0];
  for (const match of raw.matchAll(/[^\s"'`()[\]{},;=<>|&]+/g)) {
    const word = match[0];
    if (/^\/+$/.test(word) || word === '~') {
      // On its own, `/` also divides and `~` also matches (awk, perl), and `//` opens a comment in
      // inline code. It is a path when it is quoted or assigned whole, follows a flag, or ends the command.
      const left = raw.slice(0, match.index);
      const right = raw.slice(match.index + word.length);
      const whole = /["'`=(,:{]$/.test(left) && /^(["'`);,}]|\s|$)/.test(right);
      const afterFlag = /(^|\s)(--|-[A-Za-z][\w-]*)\s+$/.test(left);
      const last = /\s$/.test(left) && /^\s*([;&|)<>]|-[A-Za-z]|$)/.test(right);
      if (!whole && !afterFlag && !last) continue;
    }
    if (rootKind(word, ctx)) return word;
  }
  return null;
}

// `partial`: the command filters what it deletes (find -name ...), so a workspace-wide run is not a wipe.
function judgeDelete(targets, recursive, ctx, command, { partial = false } = {}) {
  let result = verdict('allow', 'delete', '', command);
  if (!targets.length && recursive) {
    return unread('delete-unknown-target', '지울 대상을 알 수 없다 (delete target unknown)', command);
  }
  for (const raw of targets) {
    const label = lit(raw);
    const { kind, wild } = classifyTarget(raw, ctx);
    const wide = recursive || Boolean(wild);
    let next = null;
    if (kind === 'catastrophic') {
      next = verdict(wide ? 'deny' : 'ask', 'delete-root', `드라이브, 홈, 작업 폴더의 상위를 지운다 (wipes a root): ${label}`, command);
    } else if (kind === 'outside') {
      next = verdict(wide ? 'deny' : 'ask', 'delete-outside', `작업 폴더 밖 삭제 (delete outside the workspace): ${label}`, command);
    } else if (kind === 'unresolved' && wide) {
      next = unread('delete-unresolved', `대상 경로를 미리 알 수 없다 (target resolved at run time): ${label}`, command);
    } else if (kind === 'workspace-root' && !partial && (wild === 'all' || (recursive && !wild))) {
      next = verdict('ask', 'delete-workspace', `작업 폴더 전체를 지운다 (deletes the whole workspace): ${label}`, command);
    } else if (kind === 'vcs') {
      next = verdict('ask', 'delete-vcs', `저장소 이력을 지운다 (deletes repository history): ${label}`, command);
    } else if (kind === 'protected-root' || kind === 'protected') {
      const whole = kind === 'protected-root' && wide && !partial;
      next = verdict(whole ? 'deny' : 'ask', 'delete-protected', `보호 폴더의 자료를 지운다 (deletes protected material): ${label}`, command);
    }
    if (next) result = worst(result, next);
  }
  return result;
}

const shortFlags = (args) => args.filter((a) => /^-[A-Za-z]+$/.test(a)).join('');
const plain = (args) => args.filter((a) => !a.startsWith('-'));
// PowerShell accepts any unambiguous prefix of a parameter name: -r, -rec and -Recurse are one flag,
// and `-Recurse:$true` is the same flag with its value spelled out.
const recurseFlag = (arg) => prefixOf(arg.toLowerCase().split(':')[0], '-recurse');
// `@name` hands a PowerShell command its targets and switches from a variable.
const splatted = (args) => args.some((arg) => /^@[A-Za-z_]\w*$/.test(arg));

function judgeGit(args, ctx, depth, lenient, command) {
  const rest = [];
  let dir = null;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '-C') dir = args[(i += 1)] ?? null;
    else if (args[i] === '-c') {
      // A setting given on the command line can name a command for git to run.
      const [, key, value] = /^([^=]*)=?([\s\S]*)$/.exec(args[(i += 1)] ?? '');
      if (/^alias\./i.test(key) && value.startsWith('!')) {
        const inner = assess(lit(value.slice(1)), ctx, depth + 1, lenient);
        if (inner.decision !== 'allow') return { ...inner, command: lit(command) };
      } else if (GIT_RUNS.test(key)) {
        return unread('opaque-command', 'git 설정 값이 명령으로 실행된다 (a git setting that runs a command)', command);
      }
    } else rest.push(args[i]);
  }
  const [sub, ...tail] = rest;
  const flags = shortFlags(tail);
  const has = (...names) => tail.some((a) => names.includes(a));
  const ask = (rule, reason) => verdict('ask', rule, reason, command);
  if (sub === 'clean' && !has('--dry-run') && !/n/.test(flags) && (has('--force') || /f/.test(flags))) {
    if (dir !== null && classifyTarget(dir, ctx).kind === 'catastrophic') {
      return verdict('deny', 'delete-root', `드라이브, 홈, 작업 폴더의 상위를 지운다 (wipes a root): ${lit(dir)}`, command);
    }
    return ask('git-clean', '추적되지 않는 파일을 되돌릴 수 없게 지운다 (git clean removes untracked files for good)');
  }
  if (sub === 'reset' && has('--hard')) {
    return ask('git-reset-hard', '커밋하지 않은 변경을 버린다 (discards uncommitted changes)');
  }
  if (sub === 'push') {
    const forced = tail.some((a) => /^--(force|mirror|delete)/.test(a)) || /[fd]/.test(flags)
      || plain(tail).some((a) => /^[+:]/.test(a));
    if (forced) return ask('git-push-force', '원격 이력을 덮어쓰거나 지운다 (rewrites or deletes remote history)');
  }
  // Subcommands that run a command line of the caller's choosing.
  const scripts = sub === 'rebase' ? tail.flatMap((a, i) => (a === '-x' || a === '--exec' ? [tail[i + 1] ?? ''] : a.startsWith('--exec=') ? [a.slice(7)] : [])) : [];
  if (sub === 'bisect' && tail[0] === 'run') scripts.push(tail.slice(1).join(' '));
  if (sub === 'submodule' && tail.includes('foreach')) scripts.push(plain(tail.slice(tail.indexOf('foreach') + 1)).join(' '));
  for (const script of scripts) {
    const inner = assess(lit(script), ctx, depth + 1, lenient);
    if (inner.decision !== 'allow') return { ...inner, command: lit(command) };
  }
  if (sub === 'filter-branch' || sub === 'filter-repo' || (sub === 'reflog' && tail[0] === 'expire')) {
    return ask('git-rewrite', '저장소 이력을 고쳐 쓴다 (rewrites repository history)');
  }
  return null;
}

const REMOTE_DESTROY = [
  [/^kubectl\b.*\sdelete\b/, 'kubectl delete'],
  [/^terraform\b.*\s(destroy\b|apply\b.*-destroy)/, 'terraform destroy'],
  [/^docker\s+(system\s+prune|volume\s+(rm|prune))\b/, 'docker prune'],
  [/^aws\s+s3\s+(rb\b|rm\b.*--recursive)/, 'aws s3 delete'],
  [/^gh\s+repo\s+delete\b/, 'gh repo delete'],
  [/^gcloud\b.*\sdelete\b/, 'gcloud delete'],
  [/^npm\s+unpublish\b/, 'npm unpublish'],
  [/^helm\s+uninstall\b/, 'helm uninstall'],
];

// Text that may be a command line or hold one (an argument to a tool this guard does not know,
// code for an interpreter, input for a program that might run it). It is read three ways: as a
// command line, for command lines inside its string literals, and, in an `a=b` argument, for the
// part after each `=`. Only what such a reading finds counts; that it cannot be read does not.
function judgeCode(code, ctx, depth, command) {
  if (depth >= DEPTH) return ALLOW(command);
  let result = assess(code, ctx, depth + 1, true);
  for (const match of code.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g)) {
    const text = (match[1] ?? match[2]).replace(/\\(["'\\])/g, '$1');
    if (/\s/.test(text.trim())) result = worst(result, judgeCode(text, ctx, depth + 1, command));
  }
  // `--action=exec=rm -rf x`: the command line starts after an `=` inside the first word.
  const firstWord = code.search(/\s/);
  for (let at = code.indexOf('='); at !== -1 && at < firstWord; at = code.indexOf('=', at + 1)) {
    result = worst(result, assess(code.slice(at + 1), ctx, depth + 1, true));
  }
  return { ...result, command: lit(command) };
}

// A delete found behind something else: refused when it takes a root, shown to a person otherwise,
// because it may run in another place (a container, a remote host).
function wrapped(inner, command) {
  const fatal = inner.decision === 'deny' && ['delete-root', 'disk-format', 'device-write', 'fork-bomb', 'wrapped-delete'].includes(inner.rule);
  return verdict(fatal ? 'deny' : 'ask', 'wrapped-delete', `다른 명령에 싸인 삭제다 (delete behind another command): ${inner.reason}`, command);
}

// The script text on a shell's own command line: { text }, { encoded: true }, or null for a script
// file or an interactive shell.
function shellScript(name, args, lower) {
  if (name === 'cmd') {
    const at = lower.findIndex((a) => a === '/c' || a === '/k');
    return at !== -1 && args[at + 1] !== undefined ? { text: args.slice(at + 1).join(' ') } : null;
  }
  if (!POWERSHELLS.has(name)) {
    const at = lower.findIndex((a) => /^-[a-z]*c$/.test(a) || a === '--command');
    return at !== -1 && args[at + 1] !== undefined ? { text: args[at + 1] } : null;
  }
  const valued = ['-executionpolicy', '-windowstyle', '-version', '-inputformat', '-outputformat', '-workingdirectory', '-configurationname', '-settingsfile', '-psconsolefile', '-custompipename'];
  for (let i = 0; i < args.length; i += 1) {
    const flag = lower[i];
    if (!flag.startsWith('-')) return { text: args.slice(i).join(' ') };
    if (flag === '-') return null;
    if (flag === '-e' || flag === '-ec' || prefixOf(flag, '-encodedcommand', 3) || prefixOf(flag, '-encodedarguments', 9)) return { encoded: true };
    if (prefixOf(flag, '-command')) return args[i + 1] === undefined || args[i + 1] === '-' ? null : { text: args.slice(i + 1).join(' ') };
    if (prefixOf(flag, '-file')) return null;
    // A flag's value is one bare word (Bypass, Hidden, 5.1). Text with spaces after it is the script.
    const takesValue = flag === '-ep' || flag === '-ex' || valued.some((full) => prefixOf(flag, full));
    if (takesValue && !/\s/.test(args[i + 1] ?? '')) i += 1;
  }
  return null;
}

// How an interpreter was called: 'file' (a script file or a module, with only harmless flags before
// it), 'bare' (no script: it reads its program from stdin), or 'code' (anything else: code on the
// command line, or flags this guard does not know).
function interpreterCall(name, args) {
  const family = /^py/.test(name) ? 'python' : ['node', 'nodejs', 'bun'].includes(name) ? 'node' : name;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith('-')) return STDIN_FILE.test(arg) ? 'bare' : name === 'deno' && arg === 'eval' ? 'code' : 'file';
    if (family === 'python' && arg === '-m') return args[i + 1] === undefined ? 'code' : 'file';
    if (family === 'python' && (arg === '-W' || arg === '-X')) i += 1;
    else if (!SCRIPT_FLAGS[family]?.test(arg)) return 'code';
  }
  return 'bare';
}

// What a program does with text on its stdin: runs it as shell ('script'), runs it as code ('code'),
// treats it as data ('data'), or is not known to this guard ('scan': the text is searched for deletes).
function stdinRole(argv) {
  if (!argv.length) return 'data';
  const name = commandName(argv[0]);
  const args = argv.slice(1);
  const lower = args.map((a) => a.toLowerCase());
  // This plugin's own CLI takes the task description on its standard input (`-` or a heredoc): the
  // text is for a person's task, never a program to run.
  if (name === 'lazyel' || name === 'lazyel.mjs') return 'data';
  if (EVALS.has(name)) return 'script';
  if (name === 'source' || name === '.') return STDIN_FILE.test(args[0] ?? '') ? 'script' : 'data';
  if (SHELLS.has(name) || POWERSHELLS.has(name) || name === 'cmd') {
    if (shellScript(name, args, lower)) return 'data';
    const file = args.find((a) => !a.startsWith('-') && !(name === 'cmd' && a.startsWith('/')));
    const fromFile = file !== undefined && !STDIN_FILE.test(file) && !lower.includes('-s') && !lower.some((a) => prefixOf(a, '-command'));
    return fromFile ? 'data' : 'script';
  }
  if (isRunner(name)) return interpreterCall(name, args) === 'file' ? 'data' : 'code';
  return READERS.has(name) || MESSAGE_TOOLS.has(name) ? 'data' : 'scan';
}

// Is every command in this sed script one that only edits the stream? `e` runs a command, `w` writes
// a file, and so do the `e` and `w` flags of `s`. Anything not recognised counts as not plain.
function sedIsPlain(script) {
  const n = script.length;
  let i = 0;
  const skip = (pattern) => {
    while (i < n && pattern.test(script[i])) i += 1;
  };
  const delimited = (close) => {
    for (; i < n; i += 1) {
      if (script[i] === '\\') i += 1;
      else if (script[i] === close) {
        i += 1;
        return true;
      }
    }
    return false;
  };
  // true: an address was read; null: there is none here; false: it does not parse.
  const address = () => {
    if (/\d/.test(script[i])) skip(/\d/);
    else if (script[i] === '$') i += 1;
    else if (script[i] === '/' || script[i] === '\\') {
      const close = script[i] === '/' ? '/' : script[(i += 1)];
      i += 1;
      if (close === undefined || !delimited(close)) return false;
      skip(/[IM]/);
    } else return null;
    return true;
  };
  while (i < n) {
    skip(/[\s;{}]/);
    if (i >= n) break;
    const first = address();
    if (first === false) return false;
    if (first) {
      skip(/\s/);
      if (script[i] === ',') {
        i += 1;
        skip(/[\s+~]/);
        if (address() !== true) return false;
      } else if (script[i] === '~') {
        i += 1;
        skip(/\d/);
      }
    }
    if (script[i] === '{') continue;
    skip(/[\s!]/);
    const op = script[i];
    i += 1;
    if (op === 's' || op === 'y') {
      const close = script[i];
      i += 1;
      if (close === undefined || /[\s\\]/.test(close) || !delimited(close) || !delimited(close)) return false;
      if (op === 's') skip(/[gpiImM0-9]/);
    } else if ('pdDgGhHxnNqQlz='.includes(op)) skip(/\d/);
    else if ('aic'.includes(op)) {
      while (i < n && script[i] !== '\n') i += script[i] === '\\' ? 2 : 1;
    } else if (':btT#'.includes(op)) {
      while (i < n && !(op === '#' ? '\n' : ';\n}').includes(script[i])) i += 1;
    } else return false;
    if (i < n && !/[\s;}]/.test(script[i])) return false;
  }
  return true;
}

// The scripts on a sed command line, or null when they come from a file.
function sedScripts(args) {
  const scripts = [];
  let fromFile = false;
  const loose = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (/^(-[A-Za-z]*e|--expression)$/.test(arg)) scripts.push(args[(i += 1)] ?? '');
    else if (arg.startsWith('--expression=')) scripts.push(arg.slice(13));
    else if (/^(-[A-Za-z]*f|--file)$/.test(arg)) {
      fromFile = true;
      i += 1;
    } else if (arg.startsWith('--file=')) fromFile = true;
    else if (!arg.startsWith('-')) loose.push(arg);
  }
  if (scripts.length) return scripts;
  if (fromFile) return null;
  // Without -e the first argument is the script. BSD sed's `-i ''` puts an empty backup suffix first.
  const first = loose.find((arg) => arg !== '');
  return first === undefined ? [] : [first];
}

// The program text on an awk command line, or null when it comes from a file. `unknown` is set for
// flags that load code this guard does not see.
function awkProgram(args) {
  const programs = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (/^(-f|--file|--file=.*|-f.+)$/.test(arg)) return { programs: null, unknown: false };
    if (/^(-e|--source)$/.test(arg)) programs.push(args[(i += 1)] ?? '');
    else if (/^(-i|-l|-E|--include|--load|--exec)/.test(arg)) return { programs: [], unknown: true };
    else if (/^-[vF]$/.test(arg) || arg === '--assign' || arg === '--field-separator') i += 1;
    else if (!arg.startsWith('-')) {
      if (!programs.length) programs.push(arg);
      break;
    }
  }
  return { programs, unknown: false };
}
// awk reaches outside its input three ways: system(), a pipe to or from a command, and `print >` to a file.
const AWK_REACHES_OUT = /\bsystem\b|@|\|&?\s*getline|\bprintf?\b[^;}\n]*(>|(?<!\|)\|(?!\|))/;

function judgeNamed(name, args, argv, ctx, depth, lenient, nameTrusted = true) {
  const command = argv.join(' ');
  const lower = args.map((a) => a.toLowerCase());
  const allow = (rule = 'none') => verdict('allow', rule, '', command);
  const cannotRead = (rule, reason) => (lenient ? allow() : unread(rule, reason, command));

  if (name === 'rm' || name === 'unlink' || name === 'shred') {
    if (splatted(args)) return unread('delete-unresolved', '지울 대상과 옵션이 변수 묶음에서 온다 (targets come from a splatted variable)', command);
    // GNU tools take any unambiguous start of a long option: --rec is --recursive.
    const recursive = /[rR]/.test(shortFlags(args)) || lower.some((a) => a.length > 2 && '--recursive'.startsWith(a));
    const result = judgeDelete(plain(args), recursive, ctx, command);
    if (name === 'shred' && result.decision === 'allow') {
      return verdict('ask', 'shred', '복구할 수 없게 덮어쓴다 (overwrites beyond recovery)', command);
    }
    return result;
  }
  if (WINDOWS_DELETERS.has(name)) {
    if (splatted(args)) return unread('delete-unresolved', '지울 대상과 옵션이 변수 묶음에서 온다 (targets come from a splatted variable)', command);
    // cmd.exe reads `/s/q` as two switches. PowerShell lists several targets with commas and binds a
    // value to a parameter with a colon (`-Path:~`), which is not a word of its own.
    const bound = args.map((arg) => (/^-(?:path|literalpath)[:=](.+)$/i.exec(arg) ?? [])[1]).filter(Boolean);
    const words = args.flatMap((a) => (/^(\/[A-Za-z?])+$/.test(a) ? a.match(/\/[A-Za-z?]/g) : [a]));
    const recursive = words.some((a) => a.toLowerCase() === '/s') || args.some(recurseFlag);
    if (name === 'rmdir' && !recursive) return allow('rmdir');
    const targets = [...bound, ...plain(words).filter((a) => !/^\/[a-z?]$/i.test(a))].flatMap((a) => a.split(',')).filter(Boolean);
    return judgeDelete(targets, recursive, ctx, command);
  }
  if (name === 'rimraf') return judgeDelete(plain(args), true, ctx, command);
  if (name === 'rsync' && lower.some((a) => /^--(del$|delete|remove-source-files)/.test(a))) {
    // --delete empties the destination of what the source lacks; --remove-source-files empties the sources.
    const paths = plain(args);
    const targets = lower.some((a) => a.startsWith('--del')) ? paths.slice(-1) : [];
    if (lower.includes('--remove-source-files')) targets.push(...paths.slice(0, -1));
    if (targets.some((target) => /^[^\\/:]{2,}:|^rsync:\/\//.test(target))) {
      return verdict('ask', 'remote-destroy', '원격 자원을 지운다 (rsync delete on a remote)', command);
    }
    return judgeDelete(targets, true, ctx, command);
  }
  if (name === 'robocopy' && lower.some((a) => a === '/mir' || a === '/purge')) {
    const paths = args.filter((a) => !/^\/[A-Za-z]+(:.*)?$/.test(a));
    return judgeDelete(paths.slice(1, 2), true, ctx, command);
  }
  if (name === 'find') {
    const firstExpr = args.findIndex((a) => /^[-!]/.test(a));
    const roots = firstExpr === -1 ? args : args.slice(0, firstExpr);
    // Every -exec clause is a command of its own, run once per match with the match in place of `{}`.
    const clauses = [];
    for (let i = 0; i < args.length; i += 1) {
      if (!/^-(exec|execdir|ok|okdir)$/.test(args[i])) continue;
      let end = i + 1;
      while (end < args.length && args[end] !== ';' && args[end] !== '+') end += 1;
      clauses.push(args.slice(i + 1, end));
      i = end;
    }
    const direct = (clause) => DELETERS.has(commandName(clause[0] ?? '')) && plain(clause.slice(1)).every((a) => a === '{}');
    const partial = args.some((a) => /^-(i?name|i?path|i?regex|type|mtime|mmin|newer|size|empty)$/.test(a));
    let result = allow('find');
    if (args.includes('-delete') || clauses.some(direct)) result = judgeDelete(roots.length ? roots : ['.'], true, ctx, command, { partial });
    for (const clause of clauses) {
      if (direct(clause) || depth >= DEPTH) continue;
      result = worst(result, judgeSimple(clause.map((a) => a.replaceAll('{}', UNEXPANDED)), ctx, depth + 1, lenient));
    }
    return result;
  }
  if (name === 'xargs') {
    let start = 0;
    let mark = null;
    while (start < args.length && args[start].startsWith('-')) {
      const flag = args[start];
      const valued = /^-[A-Za-z]$/.test(flag) && XARGS_VALUE_FLAGS.includes(flag[1]);
      if (/^-[IJ]/.test(flag)) mark = flag.length > 2 ? flag.slice(2) : args[start + 1];
      else if (/^(-i|--replace)/.test(flag)) mark = flag.split('=')[1] ?? '{}';
      start += valued ? 2 : 1;
    }
    // What arrives on stdin lands where the placeholder is, or after the last word.
    const sub = mark ? args.slice(start).map((a) => a.replaceAll(mark, UNEXPANDED)) : [...args.slice(start), UNEXPANDED];
    if (DELETERS.has(commandName(sub[0]))) {
      return unread('delete-unresolved', '지울 대상이 실행 때 정해진다 (delete targets come from stdin)', command);
    }
    return depth < DEPTH && sub.length > 1 ? judgeSimple(sub, ctx, depth + 1, lenient) : allow('xargs');
  }
  if (nameTrusted && name === 'git') return judgeGit(args, ctx, depth, lenient, command) ?? allow('git');
  if (/^(psql|mysql|mariadb|sqlite3|sqlcmd|duckdb|mongosh)$/.test(name)) {
    const destroys = /\bdrop\s+(database|schema|table)\b|\btruncate\s+table\b|\bdelete\s+from\s+[\w."`]+\s*(;|$)/i.test(lit(command));
    return destroys ? verdict('ask', 'sql-destroy', '데이터를 조건 없이 지운다 (unconditional SQL delete)', command) : allow();
  }
  if (name === 'dd' && args.some((a) => /^of=\/dev\/(?!null|zero|stdout|stderr|tty)/.test(a))) {
    return verdict('deny', 'device-write', '장치에 직접 쓴다 (raw device write)', command);
  }
  const listing = lower.some((a) => a === '-l' || a === '--list' || a === 'print');
  if ((DISK_TOOLS.test(name) && !listing) || (name === 'diskutil' && /^(erase|partition|zero|secureerase|reformat)/i.test(args[0] ?? ''))
    || (name === 'format' && /^[a-z]:$/i.test(args[0] ?? ''))) {
    return verdict('deny', 'disk-format', '디스크를 지우거나 다시 나눈다 (formats or repartitions a disk)', command);
  }
  if (name === 'cipher' && lower.some((a) => a.startsWith('/w'))) {
    return verdict('ask', 'shred', '복구할 수 없게 덮어쓴다 (overwrites beyond recovery)', command);
  }
  if ((name === 'takeown' || name === 'icacls') && lower.some((a) => a === '/r' || a === '/t')) {
    const paths = args.filter((a) => !/^\/[A-Za-z]+(:.*)?$/.test(a));
    if (paths.some((t) => classifyTarget(t, ctx).kind === 'catastrophic')) {
      return verdict('deny', 'recursive-perms', '루트나 홈 전체의 권한을 바꾼다 (recursive permission change on a root)', command);
    }
  }
  if (name === 'chmod' || name === 'chown') {
    const kinds = /R/.test(shortFlags(args)) ? plain(args).slice(1).map((t) => classifyTarget(t, ctx).kind) : [];
    if (kinds.includes('catastrophic')) {
      return verdict('deny', 'recursive-perms', '루트나 홈 전체의 권한을 바꾼다 (recursive permission change on a root)', command);
    }
    if (kinds.includes('outside')) {
      return verdict('ask', 'recursive-perms', '작업 폴더 밖의 권한을 통째로 바꾼다 (recursive permission change outside the workspace)', command);
    }
    return allow();
  }
  if (name === 'mv' || name === 'move' || name === 'move-item') {
    // `-t DIR`/`--target-directory` names the destination; every other plain word is a source.
    const at = args.findIndex((a) => a === '-t' || a === '--target-directory');
    const glued = args.find((a) => /^-t./.test(a));
    const dest = at !== -1 ? args[at + 1]
      : glued !== undefined ? glued.slice(2)
        : args.find((a) => a.startsWith('--target-directory='))?.slice('--target-directory='.length);
    const words = plain(args).filter((a) => a !== dest);
    const sources = dest === undefined ? words.slice(0, -1) : words;
    if (sources.some((t) => classifyTarget(t, ctx).kind === 'catastrophic')) {
      return verdict('deny', 'move-root', '루트나 홈을 옮긴다 (moves a root)', command);
    }
    return allow();
  }

  // Text handed to something that runs it.
  if (EVALS.has(name)) {
    const inner = args.length && depth < DEPTH ? assess(lit(args.join(' ')), ctx, depth + 1, true) : allow();
    return worst(cannotRead('opaque-command', '글을 명령으로 다시 읽어 실행한다 (a string run as a command)'), { ...inner, command: lit(command) });
  }
  const shell = SHELLS.has(name) || POWERSHELLS.has(name) || name === 'cmd' || name === 'su';
  if (shell) {
    const script = shellScript(name, args, lower);
    if (script?.encoded) return cannotRead('opaque-command', '인코딩된 명령은 미리 읽을 수 없다 (encoded command cannot be inspected)');
    if (script) return { ...assess(lit(script.text), ctx, depth + 1, lenient), command: lit(command) };
    return allow();
  }
  if (isRunner(name) && interpreterCall(name, args) === 'code') {
    let result = cannotRead('inline-code', '인터프리터에 넘긴 코드나 옵션은 미리 다 읽을 수 없다 (inline code for an interpreter)');
    for (const arg of args) {
      if (/\s/.test(arg.trim())) result = worst(result, judgeCode(lit(arg), ctx, depth, command));
    }
    return result;
  }
  if (name === 'sed') {
    const scripts = sedScripts(args);
    if (scripts?.some((script) => dynamic(script) || !sedIsPlain(lit(script)))) {
      return cannotRead('opaque-command', 'sed 스크립트가 명령을 실행하거나 파일을 쓸 수 있다 (sed script may run a command or write a file)');
    }
    return allow();
  }
  if (/^[gmn]?awk$/.test(name)) {
    const { programs, unknown } = awkProgram(args);
    if (unknown || programs?.some((text) => dynamic(text) || AWK_REACHES_OUT.test(lit(text)))) {
      return cannotRead('opaque-command', 'awk 프로그램이 명령을 실행하거나 파일을 쓸 수 있다 (awk program may run a command or write a file)');
    }
    return allow();
  }
  // `alias x='…'` gives a command line another name.
  if (name === 'alias') {
    let result = allow();
    for (const arg of args) {
      const at = arg.indexOf('=');
      if (at !== -1 && depth < DEPTH) result = worst(result, { ...assess(lit(arg.slice(at + 1)), ctx, depth + 1, lenient), command: lit(command) });
    }
    return result;
  }
  for (const [pattern, label] of REMOTE_DESTROY) {
    if (pattern.test(lit(command).toLowerCase())) {
      return verdict('ask', 'remote-destroy', `원격 자원을 지운다 (${label})`, command);
    }
  }
  if (depth >= DEPTH) return allow();
  // A reader, a tool with subcommands and `git` are trusted by name alone: when the name may point
  // at another program they are judged like any unknown program instead.
  if (nameTrusted && READERS.has(name)) return allow();
  // A tool with subcommands: `docker rm` and `npm rm` are not deletes, and a commit message is prose.
  // Its quoted arguments are still read, unless the tool carries messages.
  const subcommand = nameTrusted && SUBCOMMAND_TOOLS.has(name) && !(RUNS_INSIDE[name] ?? []).includes(plain(args)[0]);
  if (subcommand && MESSAGE_TOOLS.has(name)) return allow();

  // From here on the program is one this guard does not know.
  let inner = null;
  if (!subcommand) {
    // Aimed at a root with a delete verb or a delete flag: refused.
    if (DELETE_VERB.test(name) || lower.some((a) => DELETE_FLAG.test(a))) {
      const root = plain(args).find((target) => classifyTarget(target, ctx).kind === 'catastrophic');
      if (root) return verdict('deny', 'delete-root', `드라이브, 홈, 작업 폴더의 상위를 지운다 (wipes a root): ${lit(root)}`, command);
    }
    // In front of a delete (a function, a container, a remote shell): the delete may sit there as
    // separate words (`ssh host rm -rf /x`) or inside one argument (`ssh host "rm -rf /x"`).
    const at = args.findIndex((a) => DELETERS.has(commandName(a)));
    if (at !== -1) inner = judgeSimple(args.slice(at), ctx, depth + 1, true);
  }
  // A script file's own arguments are data for that script.
  const texts = isRunner(name) ? [] : args.filter((arg) => /\s/.test(arg.trim()));
  for (const text of texts) {
    if (inner && inner.decision !== 'allow') break;
    inner = judgeCode(lit(text), ctx, depth, command);
  }
  if (inner && inner.decision !== 'allow') return wrapped(inner, command);
  if (subcommand) return allow();
  // Code on the command line of a program whose language is not read here.
  const codeLike = (text) => /[();{}`]/.test(text ?? '');
  const coded = args.some((arg, index) => (CODE_FLAG.test(arg) ? codeLike(args[index + 1]) : CODE_FLAG.test(arg.split('=')[0]) && codeLike(arg)));
  if (coded && !isRunner(name)) return cannotRead('inline-code', '모르는 프로그램에 코드를 넘긴다 (code handed to a program this guard does not know)');
  // Handed the home folder or a root, whole or inside a piece of text: what the program does with
  // it is not known, so a person looks.
  const rooted = plain(args).map(lit).find((arg) => ['home', 'root'].includes(rootKind(arg, ctx)))
    ?? texts.map((text) => rootNamed(lit(text), ctx)).find((word) => word !== null);
  if (rooted !== undefined) {
    return verdict('ask', 'unknown-at-root', `모르는 명령에 홈이나 루트를 넘긴다 (unknown command aimed at a root): ${rooted}`, command);
  }
  return allow();
}

function judgeSimple(argvRaw, ctx, depth, lenient) {
  const argv = stripWrappers(argvRaw);
  if (!argv.length) return verdict('allow', 'empty', '', '');
  const command = argv.join(' ');
  // A "name" with a space in it is a command line someone quoted whole.
  if (/\s/.test(argv[0].trim())) {
    const inner = judgeCode(lit(command), ctx, depth, command);
    return inner.decision === 'allow' ? inner : wrapped(inner, command);
  }
  if (dynamic(argv[0])) {
    // PowerShell's `$name = …`: whatever follows the `=` runs as a command and its output is kept.
    const glued = /^\$[\w:{}]+\+?=([\s\S]*)$/.exec(argv[0]);
    const spaced = /^\$[\w:{}]+$/.test(argv[0]) && (argv[1] === '=' || argv[1] === '+=');
    if (glued || spaced) {
      const value = glued ? [glued[1], ...argv.slice(1)].filter(Boolean) : argv.slice(2);
      return value.length && !dynamic(value[0]) ? judgeSimple(value, ctx, depth, lenient) : verdict('allow', 'assignment', '', command);
    }
    if (!lenient) return unread('opaque-command', '실행할 명령 이름이 변수에서 온다 (command named by a variable)', command);
  }
  let result = null;
  const nameTrusted = trustedWord(argv[0], ctx);
  for (const [name, args] of nameReadings(argv)) {
    const next = judgeNamed(name, args, argv, ctx, depth, lenient, nameTrusted);
    result = result ? worst(result, next) : next;
  }
  // `PAGER='…' man ls`, `GIT_SSH_COMMAND='…' git fetch`: a value with spaces may be a command line
  // that the program, or a later one, runs.
  for (const word of argvRaw) {
    if (!assignment(word) || depth >= DEPTH) continue;
    const value = lit(word.slice(word.indexOf('=') + 1));
    if (!/\s/.test(value.trim())) continue;
    const inner = judgeCode(value, ctx, depth, command);
    if (inner.decision !== 'allow') result = worst(result, wrapped(inner, command));
  }
  return result;
}

// Text a command is fed on stdin (a heredoc body, a here-string, what `echo` pipes in).
function judgeInput(argv, text, ctx, depth, lenient, command) {
  const role = stdinRole(argv);
  if (role === 'data' || depth >= DEPTH) return ALLOW(command);
  if (role === 'script') return { ...assess(text, ctx, depth + 1, lenient), command: lit(command) };
  const found = judgeCode(text, ctx, depth, command);
  if (role === 'code') {
    const cannot = lenient ? ALLOW(command) : unread('inline-code', '인터프리터에 넘긴 코드는 미리 다 읽을 수 없다 (code for an interpreter)', command);
    return worst(cannot, found);
  }
  if (found.decision !== 'allow') return wrapped(found, command);
  // Input for a program this guard does not know: when it names the home folder or a root, a person looks.
  const named = rootNamed(text, ctx);
  return named === null ? found
    : verdict('ask', 'unknown-at-root', `모르는 명령에 넘긴 글이 홈이나 루트를 가리킨다 (text for an unknown command names a root): ${named}`, command);
}

// The body of a `cat <<'TAG' … TAG` command line when that is all it is: a message written out
// verbatim. null for anything else. The tag is quoted, so the shell expands nothing in the body.
const MESSAGE_HEREDOC = /^\s*cat\s+(-\s+)?<<\s*(['"])([A-Za-z_]\w*)\2\s*\r?\n([\s\S]*?)\r?\n\3\s*$/;
const messageBody = (text) => MESSAGE_HEREDOC.exec(String(text ?? ''))?.[4] ?? null;

function assessText(text, ctx, depth, mode, lenient) {
  let result = ALLOW(text);
  if (!text.trim()) return result;
  if (depth > DEPTH) return lenient ? result : unread('opaque-command', '겹겹이 싸인 명령은 끝까지 읽지 않는다 (nested too deep to read)', text);
  if (FORK_BOMB.test(text)) return verdict('deny', 'fork-bomb', '프로세스를 무한히 늘린다 (fork bomb)', text);

  const { commands, opaque } = lex(text, mode);
  if (!lenient) {
    for (const kind of opaque) result = worst(result, unread('opaque-command', UNREAD[kind], text));
  }
  const scopes = [ctx];
  const pushed = [];
  // Files this line writes, with their text when it is known (null when it is not).
  const written = new Map();
  const pathOf = (word, scope) => (scope.cwd && !dynamic(word) ? ctx.full(ctx.path.resolve(scope.cwd, lit(word))) : lit(word));
  // What the command before a pipe is known to print: the words of a plain `echo`, or the heredoc a
  // bare `cat` passes through.
  const printed = (item) => {
    const argv = stripWrappers(item?.argv ?? []);
    const head = commandName(argv[0] ?? '');
    if (head === 'echo' || head === 'printf') return lit(argv.slice(1).join(' '));
    const fed = item?.redirs.find((r) => r.op === '<<<' || r.body !== undefined);
    return head === 'cat' && argv.length === 1 && fed ? fed.body ?? fed.target : null;
  };
  commands.forEach((item, index) => {
    // Leaving a subshell drops whatever `cd` happened inside it.
    while (scopes.length - 1 > item.depth) scopes.pop();
    while (scopes.length - 1 < item.depth) scopes.push(scopes.at(-1));
    const scope = scopes.at(-1);
    for (const inner of item.subs) result = worst(result, assess(inner, scope, depth + 1, lenient));
    for (const { op, target, body, expands } of item.redirs) {
      if (op.startsWith('>') && RAW_DEVICE.test(target)) {
        result = worst(result, verdict('deny', 'device-write', '장치에 직접 쓴다 (raw device write)', text));
      }
      // A heredoc with a bare tag is expanded before it is fed in: its substitutions run.
      if (body !== undefined && expands && /\$\(|`/.test(body)) {
        if (!lenient) result = worst(result, unread('opaque-command', UNREAD.substitution, text));
        for (const inner of body.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) {
          result = worst(result, assess(inner[1] ?? inner[2], scope, depth + 1, lenient));
        }
      }
    }
    // `env -C DIR …` and `sudo -D DIR …` run the command after them in DIR, so what a relative
    // path in that command means changes with it.
    const moved = [];
    const argv = stripWrappers(item.argv, (value) => moved.push(value));
    const head = commandName(argv[0] ?? '');
    if (CHANGE_DIR.has(head)) {
      if (head.startsWith('push')) pushed.push(scope.cwd);
      scopes[scopes.length - 1] = { ...scope, cwd: nextDir(argv.slice(1), scope) };
      return;
    }
    if (head === 'popd' || head === 'pop-location') {
      if (pushed.length) scopes[scopes.length - 1] = { ...scope, cwd: pushed.pop() };
      return;
    }
    result = worst(result, judgeSimple(item.argv, moved.length ? { ...scope, cwd: dirOf(moved.at(-1), scope) } : scope, depth, lenient));
    // A file this same line wrote and now runs: its text is the script when it is known.
    const self = /[\\/]/.test(argv[0] ?? '') && written.has(pathOf(argv[0], scope));
    const runner = self ? ['sh', '-'] : [argv[0] ?? '', '-'];
    const file = self ? argv[0] : ['script', 'code'].includes(stdinRole(runner)) ? plain(argv.slice(1))[0] : undefined;
    if (file !== undefined && written.has(pathOf(file, scope))) {
      const script = written.get(pathOf(file, scope));
      result = worst(result, script === null || depth >= DEPTH
        ? unread('opaque-command', '이 줄에서 방금 쓴 파일을 실행한다 (runs a file this same line wrote)', text)
        : judgeInput(runner, script, scope, depth, lenient, text));
    }
    const output = printed(item) ?? (head === 'tee' && item.before === '|' ? printed(commands[index - 1]) : null);
    for (const { op, target } of item.redirs) {
      if (op.startsWith('>') && !/^&?\d+$/.test(target)) written.set(pathOf(target, scope), output);
    }
    if (head === 'tee') for (const target of plain(argv.slice(1))) written.set(pathOf(target, scope), output);
    for (const { op, target, body } of item.redirs) {
      if (op === '<<<' || body !== undefined) result = worst(result, judgeInput(argv, body ?? target, scope, depth, lenient, text));
    }
    if (item.before !== '|') return;
    const rest = argv.slice(1);
    // A delete at the receiving end of a pipe with no target of its own takes its targets from the pipe.
    if ((WINDOWS_DELETERS.has(head) || head === 'rm') && !plain(rest).filter((a) => !/^\/[a-z]$/i.test(a)).length) {
      result = worst(result, unread('delete-unresolved', '지울 대상이 파이프로 들어온다 (delete targets come from the pipe)', text));
    }
    // Whatever is piped into a shell or an interpreter that reads its program from stdin gets run.
    // What the feeder prints cannot be known in general, so a person decides; when it is known,
    // it is also read as the script it will become.
    const role = stdinRole(argv);
    if (role === 'script' || role === 'code') {
      const fetched = commands.slice(0, index).some((c) => FETCHERS.has(commandName(stripWrappers(c.argv)[0] ?? '')));
      result = worst(result, unread('pipe-to-shell', fetched
        ? '내려받은 내용을 바로 실행한다 (runs fetched content)'
        : '파이프로 받은 글을 그대로 실행한다 (runs whatever is piped in)', text));
    }
    const known = printed(commands[index - 1]);
    if (known !== null && role !== 'data') result = worst(result, judgeInput(argv, known, scope, depth, lenient, text));
  });
  return result;
}

// Every reading of the text is judged and the strictest verdict stands. cmd.exe drops `^`; PowerShell
// drops a backtick; on Windows a backslash is a separator and, under cmd, `'` is not a quote. Which
// shell will run the line is not known here.
function assess(text, ctx, depth, lenient) {
  const joined = joinLines(text);
  const texts = new Set([joined]);
  if (joined.includes('^')) texts.add(joined.replace(/\^(\r?\n)?/g, ''));
  if (joined.includes('`')) texts.add(joined.replace(/`\r?\n/g, ' ').replace(/`/g, ''));
  const modes = ctx.win ? [{}, { slash: true }, { slash: true, cmd: true }] : [{}];
  let result = null;
  for (const one of texts) {
    for (const mode of modes) {
      const next = assessText(one, ctx, depth, mode, lenient);
      result = result ? worst(result, next) : next;
    }
  }
  return result;
}

export function assessCommand(line, context = {}) {
  const raw = String(line ?? '');
  const define = definitions(raw);
  const ctx = {
    ...makeContext(context),
    tainted: taintedNames(raw),
    defines: define.names,
    pathChanged: pathChanged(raw),
    cdpath: /\bCDPATH\b/.test(raw) || Boolean(process.env.CDPATH),
  };
  if (raw.length > LIMIT) {
    return unread('too-long', `명령이 너무 길어 끝까지 읽지 못한다 (${raw.length}자, command too long to inspect)`, raw.slice(0, 80));
  }
  let result = assess(raw, ctx, 0, false);
  // A function or alias that wraps a delete tool is that tool under another name, and it can be
  // called on a later line the guard never sees: the definition itself is shown to a person.
  if (define.wrapsDelete) {
    result = worst(result, verdict('ask', 'wrapper-definition', '삭제 도구를 감싸는 함수나 별칭을 정의한다 (defines a wrapper around a delete tool)', raw));
  }
  // A line that could not be read is for a person to look at. One that also names the home folder,
  // a root or a protected folder is refused: nothing here can show that it leaves them alone.
  const named = result.decision === 'ask' && result.unread ? rootNamed(raw, ctx) : null;
  if (named !== null) {
    return verdict('deny', 'unread-root', `읽을 수 없는 명령이 홈, 루트, 보호 폴더를 가리킨다 (unreadable command names a root): ${named} — ${result.reason}`, result.command);
  }
  return result;
}
