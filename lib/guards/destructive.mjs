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
import { globOf } from '../glob.mjs';
import { copyReadings, copyWords } from './copy-words.mjs';
import { shellCall } from './shell-call.mjs';
import { overwrites } from './overwrites.mjs';
import { aliased, isCmdlet } from './ps-aliases.mjs';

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
const EVALS = new Set(['eval', ...aliased('invoke-expression')]);
// Programs that run code in their own language. The guard reads none of those languages.
const CODE_RUNNERS = new Set(['py', 'node', 'nodejs', 'bun', 'deno', 'perl', 'ruby', 'php', 'lua', 'osascript', 'rscript']);
const isRunner = (name) => CODE_RUNNERS.has(name) || /^(python|pypy)[\d.]*w?$/.test(name);
// Flags after which a program of any kind takes code rather than a file.
const CODE_FLAG = /^(-[A-Za-z]*[ecErpx]|--(eval|exec|execute|command|run|script|expr|expression|code|print))$/;
// Tools whose quoted arguments are messages for people (commit text, a pull request body).
const MESSAGE_TOOLS = new Set(['git', 'gh', 'hg', 'svn']);
// Whether what this program is handed is text to it, and whether a word it is handed may be a command line.
export const takesText = (name) => READERS.has(name) || /^lazyel(?:\.mjs)?$/.test(name);
export const takesLine = (name) => SHELLS.has(name) || POWERSHELLS.has(name) || EVALS.has(name) || ['cmd', 'ssh', 'su', 'watch', 'concurrently', 'parallel'].includes(name);
// Flags that may stand before a script file without bringing code of their own. An interpreter call
// with any other flag in front is not one this guard understands.
const SCRIPT_FLAGS = {
  python: /^(-[uBOqsSEIvVbdx]+|-[WX]\S+|-[23](\.\d+)?|--version|--help)$/,
  node: /^(--(test|test-[\w-]+(=[\s\S]*)?|check|watch|watch-path=\S+|experimental-[\w-]+|no-[\w-]+|enable-source-maps|max-old-space-size=\d+|stack-size=\d+|trace-[\w-]+|throw-deprecation|unhandled-rejections=\w+|(cpu|heap)-prof|expose-gc|version|help|env-file(-if-exists)?(=\S+)?|inspect(-brk)?(=\S+)?|conditions(=\S+)?|import(=\S+)?|loader(=\S+)?|require(=\S+)?)|-[rvcC])$/,
  perl: /^(-[wTtl]+|-I\S+|-v)$/,
  ruby: /^(-w|-W\d?|-I\S+|-v|--version)$/,
};
// Of those, node's flags whose value is the next word: that word is not the script, so what stands
// after it (`node --import tsx -e …`) is still looked at.
const NODE_VALUE_FLAGS = /^(-[rC]|--(import|loader|require|conditions|env-file(-if-exists)?|test-(name-pattern|skip-pattern|reporter(-destination)?|concurrency|timeout|shard|isolation|coverage-\w+)))$/;
const FETCHERS = new Set(['curl', 'wget', 'fetch', ...aliased('invoke-webrequest', 'invoke-restmethod'), 'base64', 'xxd', 'openssl']);
const DELETERS = new Set(['shred', 'unlink', 'dd', 'rimraf', ...aliased('remove-item')]);
// Delete commands of cmd and PowerShell. In PowerShell these are all Remove-Item under another name.
// `rm` is judged as the POSIX program first.
const WINDOWS_DELETERS = new Set(aliased('remove-item').filter((name) => name !== 'rm'));
const CHANGE_DIR = new Set(aliased('set-location', 'push-location'));
const KEYWORDS = new Set([
  'if', 'then', 'else', 'elif', 'elseif', 'fi', 'for', 'foreach', 'do', 'done', 'while', 'until', '!', 'case', 'esac', 'select', 'coproc',
  'try', 'catch', 'finally', '{', '}',
]);
// `done > FILE` writes what the block printed. `then > FILE` prints nothing: that one empties the file.
const CLOSERS = new Set(['fi', 'done', 'esac', '}']);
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
  gtimeout: { short: 'ks', long: ['--kill-after', '--signal'], positional: 1 },
  flock: { short: 'wE', long: ['--timeout', '--wait', '--conflict-exit-code'], positional: 1 },
  caffeinate: { short: 'tw' }, unbuffer: {}, sshpass: { short: 'fdpP' }, strace: { short: 'eopsuPaAEIOSUX' }, arch: { short: 'e' },
};
// Heads whose own subcommands may be called "rm": a delete word among their arguments is not a delete.
const SUBCOMMAND_TOOLS = new Set([
  'git', 'docker', 'podman', 'npm', 'pnpm', 'yarn', 'kubectl', 'brew', 'apt', 'apt-get', 'conda', 'pip', 'pip3',
  'cargo', 'go', 'gh', 'aws', 'gcloud', 'hg', 'svn',
]);
// ...except the subcommands that run a command line somewhere else.
const RUNS_INSIDE = { docker: ['run', 'exec', 'compose'], podman: ['run', 'exec'], kubectl: ['exec', 'run', 'debug'] };
// Where a container image keeps the program it runs. A delete below these is a build step there, as
// it is in the workspace; anywhere else in a container may be a mounted volume.
const CONTAINER_APPS = ['/app', '/usr/src/app', '/workspace', '/workspaces', '/code', '/srv/app', '/home/node/app'];
const CONTAINER_VALUE_FLAGS = /^(-[uwecn]|--(user|workdir|env|env-file|index|detach-keys|container|namespace))$/;
// Programs that run a project's tests, and their flags whose value is a pattern of test names.
const TEST_RUNNERS = /^(jest|vitest|mocha|ava|playwright|cypress|pytest|npm|pnpm|yarn|bun)$/;
const NAME_PATTERN = /^(-[tkg]|--(grep|testNamePattern|testPathPattern|test-name-pattern))(=|$)/;
// PowerShell: `$_.Length -gt 100` compares and `$_.Name` or `$?` is a value; neither runs a program.
const PS_COMPARES = /^-(i|c)?(eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|in|notin|is|isnot|and|or|xor|split|join|replace|f|as)$/i;
const PS_VALUE = /^(?:\$(\?|_|LASTEXITCODE|true|false|null|PSVersionTable|env:\w+|[\p{L}\w]+(\+\+|--)|[\w:]+(\.[\p{L}\w]+)+)|\[[\w.]+\]\$[\p{L}\w:]+(\.[\p{L}\w]+)*)$/iu;
// Those of them that say nothing about the rest of their line: no value is worked out that something could use.
const PLAIN_COMPARE = /^-(i|c)?(eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|in|notin|is|isnot|and|or)$/i;
const PLAIN_VALUE = /^\$(\?|_|LASTEXITCODE|true|false|null|[\w:]+(\.\w+)+)$/i;
// Whether `first op …` can only be a comparison or an operator of PowerShell. A bare `$RM -f x` may be a program and its flag.
const comparesTo = (first, op, held) => PLAIN_COMPARE.test(op) || (PS_COMPARES.test(op) && (/^\$_$|^\$(?!\{)[^.:]+$/.test(first) ? !/^-[ic]?f$/i.test(op) && (first === '$_' || held) : true));
// Methods and static members that only work out a value, and arguments that are all written out.
const PURE_CALL = /(?:\.(?:ToString|Trim|TrimStart|TrimEnd|Split|Substring|ToLower|ToUpper|PadLeft|PadRight|StartsWith|EndsWith|Contains|IndexOf|AddDays|AddHours|AddMinutes|AddMonths|GetType)|\.(?:Name|BaseName|FullName|Line)\.Replace)$/i;
const PURE_STATIC = /^(?:[^\[]*=|\{)?\[(?:System\.)?(?:math\]::\w+|(?:IO\.)?Path\]::Get\w+|IO\.File\]::(?:ReadAll\w+|Exists)|IO\.Directory\]::Exists|Environment\]::Get(?:EnvironmentVariable|FolderPath))$/i;
// Each piece can be read in one way only, so that a long line that does not fit is given up at once.
const PURE_ARGS = /\((?:\s|,|[\d.]+(?:[KMG]B)?(?![\d.])|[-+*\/](?=\s?[\d.])|"(?:[^"$`\\()]|\\(?!")|\$\w+(?!\w))*"|'[^'()]*'|\$\w+(?:\.\w+)*(?![\w(.\[]))*\)/y;
// The name of a call is short: what stands before it is not searched again for every bracket behind it.
const isPureCall = (word) => PURE_CALL.test(word.slice(-100)) || (word.length <= 200 && PURE_STATIC.test(word));
// The same call as cmd splits it: `(` is a letter there, and no program has such a name.
const calledPure = (word) => /^[$.[]/.test(word) && word.includes('(') && isPureCall(word.slice(0, word.indexOf('(')));
// What only PowerShell can mean by `$(…)`: a member of a value, a value in brackets, a static member, a cmdlet.
const PS_BODY = /^\s*(?:\$\w+(?:\.[\p{L}\w]+)+\s*$|\([\s\S]*\)(?:\.[\p{L}\w]+)+\s*$|\[[\w.]+\]::|(?:Get|Import|Join|Split|Resolve|Test|Measure|Select|ConvertTo|ConvertFrom)-[A-Z][a-z]\w+(?![\w./\\-]))/u;
// Programs that only read or copy what they are given: their arguments and their input are text or
// paths, never something that gets run or removed.
const READERS = new Set([
  'echo', 'printf', 'cat', 'head', 'tail', 'wc', 'sort', 'uniq', 'cut', 'tr', 'tee', 'nl', 'column',
  'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'jq', 'yq', 'diff', 'cmp', 'ls', 'll', 'dir', 'du', 'df', 'stat', 'file', 'tree',
  'pwd', 'realpath', 'readlink', 'basename', 'dirname', 'which', 'type', 'test', '[', '[[', 'touch', 'mkdir',
  'true', 'false', ':', 'sleep', 'date', 'export', 'write-host', 'test-path', 'join-path', 'split-path', 'findstr', 'out-null', 'out-string',
  ...aliased('copy-item', 'write-output', 'get-content', 'get-childitem', 'get-item', 'get-location', 'resolve-path', 'select-string', 'select-object', 'measure-object').filter((name) => !/^(?:write|select|measure)$/.test(name)),
]);
// On Windows alone: elsewhere these names are any program's.
const WINDOWS_READERS = new Set(['where', 'explorer', 'cygpath', 'write', 'select', 'measure', 'compare-object', 'compare', 'diff']);
// Cmdlets that only show, compare or sort what they are given, whatever it turns out to be.
const PS_SHOWS = new Set([
  'write-host', 'write-error', 'write-warning', 'get-date', 'test-path', 'join-path', 'split-path', 'convertto-json', 'convertfrom-json', 'convertto-csv', 'convertfrom-csv', 'out-string',
  'out-null', 'get-filehash', 'findstr', 'head', 'tail', 'wc', 'grep', 'rg', 'uniq', 'exit', 'return', 'throw', ':',
  ...aliased('write-output', 'compare-object', 'get-content', 'get-item', 'get-childitem', 'import-csv', 'resolve-path', 'select-object', 'select-string', 'sort-object', 'measure-object',
    'format-table', 'format-list', 'start-sleep', 'foreach-object', 'where-object', 'group-object', 'get-unique', 'get-member', 'out-host'),
]);
const PACKAGE_RUNNERS = { npm: ['exec', 'x'], pnpm: ['exec', 'dlx'], yarn: ['exec', 'dlx'], bun: ['x'], conda: ['run'], mamba: ['run'] };
const XARGS_VALUE_FLAGS = 'nIPLsdEaJj';
const DISK_TOOLS = /^(mkfs(\..+)?|mke2fs|fdisk|sfdisk|parted|wipefs|blkdiscard|sgdisk|newfs(_.+)?|diskpart|format-volume|clear-disk|initialize-disk|remove-partition)$/;
const RAW_DEVICE = /^\/dev\/(sd[a-z]|nvme\d|disk\d|rdisk\d|hd[a-z]|vd[a-z]|xvd[a-z]|mmcblk\d)/;
// Device names a program may write to without touching a file or a disk.
const NO_FILE = /^\/dev\/(null|zero|tty|std(out|err)|fd\/\d+)$/;
export const DOWNLOADERS = new Set(aliased('invoke-webrequest', 'invoke-restmethod'));
const SQL_CLIENTS = /^(psql|mysql|mariadb|sqlite3|sqlcmd|duckdb|mongosh)$/;
const SQL_TOOLS = /^(invoke-sqlcmd|wrangler|turso|clickhouse(-client)?|cockroach|cqlsh|bq|snowsql|pnpm|yarn|bunx)$/;
const SQL_DESTROYS = /\bdrop\s+(database|schema|table|column|keyspace|collection)\b|\btruncate\s+(table\b|[\w"`])|\bdelete\s+from\s+(only\s+)?[\w."`]+(\s+(as\s+)?(?!where\b|using\b|returning\b|limit\b)\w+)?\s*(;|$|--|\/\*|returning\b)|\.dropDatabase\(|\.drop\(\s*\)|\.deleteMany\(\s*(\{\s*\})?\s*\)/i;
const DROPS_VIEW = /\bdrop\s+(?:materialized\s+)?view\s+(?:if\s+exists\s+)?([\w."`]+)/gi;
// A view dropped to be made again on the same line (`DROP VIEW v; CREATE VIEW v AS …`) is not lost.
const sqlDestroys = (text) => SQL_DESTROYS.test(text) || [...text.matchAll(DROPS_VIEW)].some(([, name]) => !new RegExp(`\\bcreate\\s+(?:temp\\w*\\s+)?(?:materialized\\s+)?view\\s+(?:if\\s+not\\s+exists\\s+)?${name.replace(/[.$]/g, '\\$&')}(?![\\w.])`, 'i').test(text));
// The system commands a database client runs out of its own text: `\! CMD`, `.shell CMD`, `system CMD`,
// output piped to one, and the server's `COPY … PROGRAM 'CMD'`. Such a command goes to the end of its line.
const PIPED = String.raw`\s*["']?\|\s*([^\n]+)`;
const DOT_SHELLS = [/^\s*\.(?:shell|system)\s+([^\n]+)/gim, new RegExp(String.raw`^\s*\.(?:o|output|once|import|read)\b[^\n|]*?${PIPED}`, 'gim')];
const MY_SHELLS = [/(?:^|[;\n])\s*system\s+([^\n]+)/gi, /\\!\s*([^\n]+)/g];
const SQL_SHELLS = {
  psql: [/\\!\s*([^\n]+)/g, new RegExp(String.raw`\\(?:o|out|g|gx|w|write)\b${PIPED}`, 'g'), /^(?:-o|--output=)?\|\s*([^\n]+)/g, /\bprogram\s+'((?:[^']|'')+)'/gi],
  mysql: MY_SHELLS, mariadb: MY_SHELLS, sqlite3: DOT_SHELLS, duckdb: DOT_SHELLS,
  sqlcmd: [/^\s*:?!!\s*([^\n]+)/gim, /\bxp_cmdshell\s+N?'((?:[^']|'')+)'/gi],
};
const sqlShells = (name, text) => (SQL_SHELLS[name] ?? []).flatMap((shape) => [...text.matchAll(shape)].map((match) => match[1]));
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
// A call in inline code that deletes, moves or runs something.
const DELETE_CALL = /(?:(?<![a-z])rm|remove|unlink|erase|wipe|trash|purge|shred|delete|destroy|rename|(?<![a-z])move)\w*\s*\(|\bos\.replace|\b(?:rm|rmdir|unlink)(?:Sync)?\b|\brmtree\b|\bimport\s+(?:remove|removedirs|rename|replace)\b|\b(?:exec\w*|eval)\s*\(|["'](?:rm|rmdir|unlink|del|rimraf)["']|\b(?:system|popen|spawn|posix_spawn|subprocess|shutil|child_process|FileUtils)/i;
// Other names for the home folder, as code hands them out.
const HOME_API = /\b(homedir|expanduser|UserProfile|HOMEPATH|GetFolderPath|NSHomeDirectory|UserHomeDir)\b|\b(Dir|Path)\.home\b|\bhome (folder|directory)\b/i;
const HOME_NAME = /(?<![\w$:])(?<!\$\{)HOME(?!\w)/;
const HOME_REF = /\$\{?(?:env:)?(?:HOME|USERPROFILE)\}?(?![A-Za-z0-9_])|%USERPROFILE%|(?:%HOMEDRIVE%|\$\{?env:HOMEDRIVE\}?)?(?:%HOMEPATH%|\$\{?env:HOMEPATH\}?(?![A-Za-z0-9_]))/gi;
const CWD_REF = /\$\{?(?:env:)?PWD\}?(?![A-Za-z0-9_])|%CD%/gi;
const TEMP_REF = /\$\{?(?:env:)?(?:TMPDIR|TEMP|TMP)\}?(?![A-Za-z0-9_])|%(?:TEMP|TMP)%/gi;
const KNOWN_NAMES = ['HOME', 'USERPROFILE', 'HOMEPATH', 'PWD', 'CD', 'TMPDIR', 'TEMP', 'TMP'];
// Why a line could not be followed to the end.
const UNREAD = {
  substitution: '명령 치환의 결과는 실행해 봐야 안다',
  process: '프로세스 치환으로 넘긴 글은 미리 읽을 수 없다',
  ansi: "$'…' 꼴 따옴표는 풀어 읽지 않는다",
  expression: '식이나 메서드 호출의 값은 실행해 봐야 안다',
  quote: '따옴표나 괄호가 닫히지 않았다',
};

// Quoted or escaped `{`, `}` and `,` are held as these stand-ins until brace expansion is over, so
// only braces the shell itself would expand get expanded.
const MASKED = { '{': '\uE000', '}': '\uE001', ',': '\uE002' };
// Stands for "text this reader does not have": a substitution, or a word it could not expand.
const UNEXPANDED = '\uE003';
// What `$(mktemp …)` and `$(pwd)` stand for: a path that was just made, and the folder the line is in.
const MADE = '\uE006';
const HERE = '\uE007';
const knownOutput = (body) => (/^pwd(\s+-[LP]+)?$/.test(body) ? HERE : /^mktemp(\s+[\w./:"'${}=,+-]+)*$/.test(body) ? MADE : null);
// A `$` or a backtick the shell will not expand (single-quoted or escaped). They stay marked in the
// words so that `'$HOME'` is a file name and `"$HOME"` is the home folder.
const INERT = { $: '\uE004', '`': '\uE005' };
// In front of `-WhatIf`, `-Include` or `-Filter` written in quotes: to PowerShell that is a string, no parameter.
const STRING = '\uE008';
const unmask = (text) => text.replace(/[\uE000-\uE002]/g, (ch) => '{},'[ch.charCodeAt(0) - 0xE000]);
const lit = (text) => String(text ?? '').replace(/[\uE004\uE005\uE008]/g, (ch) => ({ '\uE004': '$', '\uE005': '`' })[ch] ?? '');
const mask = (ch) => MASKED[ch] ?? INERT[ch] ?? ch;
const count = (text, ch) => text.split(ch).length - 1;

// What a person is shown never carries the reader's own marks.
const shown = (text) => lit(text).replaceAll(UNEXPANDED, '…').replaceAll(MADE, '$(mktemp)').replaceAll(HERE, '$(pwd)')
  .replace(/[\uE000-\uE002]/g, (ch) => '{},'[ch.charCodeAt(0) - 0xE000]);
// What cannot be undone, under a rule that only speaks once it has read the act, and what it is done to: but for a
// delete whose target is not known, and a download run unseen. Such a question carries itself in `sure`, and the hook
// puts it to a person whatever they always allow (`force_ask`).
const SURE = new Set([
  'delete-root', 'delete-outside', 'delete-workspace', 'delete-vcs', 'delete-protected', 'delete-unsaved', 'overwrite-unsaved', 'overwrite-protected', 'move-protected',
  'git-clean', 'git-discard', 'git-reset-hard', 'git-stash-clear', 'git-push-force', 'git-worktree-remove', 'git-rewrite',
  'sql-destroy', 'remote-destroy', 'irreversible', 'shred', 'publish', 'send-out', 'delete-unresolved', 'pipe-to-shell', 'delete-plugin',
]);
// What is lost in the project itself, which a copy of it brings back. `context.kept(rule, folder)` says whether what the rule
// is about, in the folder the command works in (null: not known), is in such a copy. Nobody is asked about it then.
const PUT_BACK = new Set(['git-clean', 'git-discard', 'git-reset-hard', 'git-stash-clear', 'git-rewrite', 'git-worktree-remove', 'delete-unsaved', 'overwrite-unsaved', 'delete-workspace',
  'delete-vcs', 'delete-unresolved', 'wrapper-definition']);
export const canPutBack = (rule) => PUT_BACK.has(rule);
let kept = null, standing = null;
function verdict(decision, rule, reason, command) {
  if (kept && decision === 'ask' && PUT_BACK.has(rule) && kept(rule, standing)) return verdict('allow', 'none', '', command);
  const said = { rule, reason: shown(reason), command: shown(command) };
  return { decision, ...said, ...(decision !== 'allow' && SURE.has(rule) && { sure: said }) };
}
// The same question about something that was guessed at: text that may be no command at all, a file not looked at in time.
const guessed = ({ sure, ...rest }) => rest;
// The other way round: a rule that is a guess elsewhere, where this line shows what it is about.
const certain = (found, shows) => (shows ? { ...found, sure: { rule: found.rule, reason: found.reason, command: found.command } } : found);
// A verdict that stands for "could not read this": it becomes a refusal when the line names a root.
// Inside the host's sandbox, with the project kept beforehand (`context.contained`), what is only unreadable is no
// question: whatever the line shows besides is what counts, and the caller is still told (`unread`).
const CONTAINED = new Set(['opaque-command', 'inline-code']);
let contained = false;
const unread = (rule, reason, command) => ({ ...(contained && CONTAINED.has(rule) ? ALLOW(command) : verdict('ask', rule, reason, command)), unread: true });
const ALLOW = (command) => verdict('allow', 'none', '', command);
// The stricter of two. Of two questions the unread one stands, as it may yet become a refusal, and takes along what is sure.
const AND_ALSO = '. 그리고 ';
const worst = (a, b) => {
  const [kept, other] = RANK[b.decision] > RANK[a.decision] || (RANK[b.decision] === RANK[a.decision] && b.unread && !a.unread) ? [b, a] : [a, b];
  if (kept.decision !== 'ask' || !other.sure) return kept;
  return { ...kept, sure: kept.sure ? bothReasons(kept.sure, other.sure) : other.sure };
};
// A line that loses something here and sends something out says both: a person who reads of the one may say yes to the other.
const GOES_OUT = new Set(['publish', 'send-out', 'git-push-force']);
const primary = found => found.inner ? primary(found.inner) : found;
function bothReasons(kept, other) {
  // assessTyped and assessSql also compare finished command verdicts, where sure is a flag.
  if (kept === true || other === true) return kept;
  if (kept.reason.includes(AND_ALSO) || !other.reason) return kept;
  // A remote shell or a container may wrap either half of the warning.
  if (GOES_OUT.has(primary(kept).rule) === GOES_OUT.has(primary(other).rule)) {
    const second = other.also ?? primary(other).also;
    if (!second) return other.reason.startsWith(kept.reason) ? { ...kept, reason: other.reason } : kept;
    other = second;
  }
  return { ...kept, reason: `${kept.reason}${AND_ALSO}${other.reason.split(AND_ALSO)[0]}`, also: other };
}
const assignment = (word) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(word);
const prefixOf = (flag, full, min = 2) => flag.length >= min && full.startsWith(flag);
// Text that gets its value when the line runs: `$name`, a substitution, cmd's `%NAME%` and `!NAME!`.
const dynamic = (word) => /[$\uE003\uE006\uE007]/.test(word) || (word.length > 1 && /%|!\w+!/.test(word));
// Whether `fits` holds for a script handed to sed or awk. There `%` is a letter, and only cmd.exe expands it, a pair
// of them around a name. To cmd `'` is no quote: a script that starts with one is an error to the program,
// or one its own start-up unquotes, and then it is what the readings of the other shells hold.
function scriptFits(script, ctx, fits) {
  if (ctx.cmd && script.startsWith("'")) return true;
  if (/[$\uE003\uE006\uE007]/.test(script) || (ctx.win && /!\w+!|%[A-Za-z_][\w()]*(?::(?=~|[^%=]*=)[^%]*)?%/.test(script))) return false;
  return fits(lit(script));
}

// `\rm`, `r\m` and `/bin/rm.exe` are all `rm`. A drive or UNC path keeps its backslashes as separators.
// Homebrew puts a `g` before the GNU tools a Mac has of its own (`gcp`, `gsed`).
const GNU_NAME = /^g(?=(?:cp|mv|ln|rm|rmdir|unlink|shred|install|dd|truncate|tee|touch|mkdir|chmod|chown|chgrp|split|csplit|sort|uniq|cut|tr|cat|head|tail|wc|ls|du|df|stat|date|readlink|realpath|basename|dirname|echo|printf|env|nice|nohup|timeout|stdbuf|sed|tar|find|xargs)$)/;
export function commandName(word) {
  const text = lit(word);
  const windows = /^[A-Za-z]:[\\/]|^\.{1,2}\\|^\\\\/.test(text);
  const tail = windows ? text.split(/[\\/]/).pop() : posix.basename(text.replace(/\\/g, ''));
  return tail.toLowerCase().replace(/\.(exe|com|cmd|bat)$/, '').replace(GNU_NAME, '');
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
// `escape`: the letter that makes a quote behind it, outside of quotes, a letter as well.
function maskQuotes(text, escape = null) {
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
    if (ch === escape) { out += '  '; i += 1; continue; }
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
  // `don\'t` opens no quote in a POSIX shell, nor does `` don`'t `` in PowerShell. Whichever shell it is, a
  // definition counts.
  for (const escape of [null, '\\', '`'].filter((mark) => mark === null || text.includes(`${mark}'`) || text.includes(`${mark}"`))) {
    const masked = maskQuotes(text, escape);
    // PowerShell and bash also define a function without parentheses: `function Get-Content { … }`.
    for (const shape of [/(?:^|[\s;&|(])(?:function\s+)?([A-Za-z_][\w.:-]*)\s*\(\s*\)\s*\{/g, /(?:^|[\s;&|(])function\s+([A-Za-z_][\w.:-]*)\s*\{/g]) {
      for (const match of masked.matchAll(shape)) {
        names.add(commandName(match[1]));
        const open = match.index + match[0].length - 1;
        const end = closeBrace(masked, open);
        values.push(text.slice(open + 1, end === -1 ? text.length : end));
      }
    }
  }
  // A definition in a block, in brackets or behind `$x =` rebinds the name as well.
  const inside = (body, deep) => (deep > DEPTH ? [] : lex(body).commands.flatMap((item) => [item.argv, ...item.subs.flatMap((sub) => inside(sub, deep + 1))]));
  // The words are read, not the text: `al\ias`, `h"as"h` and a name broken over two lines are the same names.
  const shell = joinAsShell(text), rebinds = [text, ...(shell === text ? [] : [shell])].flatMap((body) => inside(body, 0));
  for (const words of rebinds) {
    const own = words.slice(words.findIndex((word) => !KEYWORDS.has(word))).filter((word) => word !== '}').map((word) => lit(word).replaceAll(UNEXPANDED, '$(…)'));
    const argv = /^\$/.test(own[0] ?? '') && /^\+?=$/.test(own[1] ?? '') ? own.slice(2) : own;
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
    if (isCmdlet(head, 'set-alias', 'new-alias')) {
      // PowerShell: `Set-Alias name value`, `sal cat ri`, `New-Alias -Name:gc -Va Remove-Item -Scope Global`.
      const positional = [];
      let given = null;
      let value = null;
      for (let i = 0; i < args.length; i += 1) {
        const [, bare, bound] = /^(-[a-z]+)(?::([\s\S]*))?$/i.exec(args[i]) ?? [];
        if (!bare) { positional.push(args[i]); continue; }
        const full = ['-name', '-value', '-description', '-option', '-scope'].find((flag) => prefixOf(bare.toLowerCase(), flag));
        if (!full) continue;
        const held = bound || args[(i += 1)];
        if (full === '-name') given = held;
        else if (full === '-value') value = held;
      }
      given ??= positional.shift() ?? null;
      value ??= positional.shift() ?? null;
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

// The `)` of `$(cat <<'TAG' … TAG)` whose `(` is at `open`, where that is all it holds: the tag is quoted, so
// the shell expands nothing in the body, and the body ends at the first line that is the tag. -1 for anything else.
function messageEnd(text, open, glued) {
  const head = /^\(\s*cat[ \t]+(?:-[ \t]+)?<<(-?)[ \t]*(['"])([A-Za-z_]\w*)\2[ \t]*\r?\n/.exec(text.slice(open, open + 200));
  if (!head) return -1;
  for (let at = open + head[0].length; at < text.length;) {
    const end = text.indexOf('\n', at), stop = end === -1 ? text.length : end;
    const row = text.slice(at, stop).replace(/\r$/, '');
    if ((head[1] ? row.replace(/^\t+/, '') : row) === head[3]) {
      const close = /^\s*\)/.exec(text.slice(stop, stop + 200));
      return close ? stop + close[0].length - 1 : -1;
    }
    // The tag with spaces around it, or at the end of a line it was joined to: too close to call.
    if (row.trim() === head[3] || glued?.has(head[3]) && row.trimEnd().endsWith(head[3])) return -1;
    at = stop + 1;
  }
  return -1;
}

// The end of the pattern behind `=~`, which starts at `at`. Its brackets and bars belong to it. -1 for a pattern that
// holds a quote, a space, a substitution or a sign that ends a command, and when `]]` does not follow.
function patternEnd(line, at) {
  let depth = 0, listed = false, i = at;
  for (; i < line.length && !/\s/.test(line[i]); i += 1) {
    const ch = line[i];
    if (/["'`;&<>]/.test(ch) || (ch === '$' && /[('"]/.test(line[i + 1] ?? ''))) return -1;
    if (ch === '\\') i += 1;
    else if (ch === '[') listed = true;
    else if (ch === ']') listed = false;
    else if ((ch === '(' || ch === ')') && listed) return -1;
    else if (ch === '(') depth += 1;
    else if (ch === ')' && (depth -= 1) < 0) return -1;
  }
  return i > at && depth === 0 && /^[ \t]+\]\](?:\s|[;&|)]|$)/.test(line.slice(i, i + 200)) ? i : -1;
}

const matchAt = (shape, text, at) => { shape.lastIndex = at; return shape.exec(text)?.[0] ?? null; };
// After the `\;` of an `-exec`: the end of the command, or more of the expression.
const ENDS_CLAUSE = /[^\S\n]*(?:$|[\n;&|)]|(?:\\?!\s+)*-[A-Za-z]|\\[()]\s)/y;
// After a `\(`: a test, and for `test` itself also a value.
const OPENS_TEST = /\s+(?:\\?!\s+)*(?:-[A-Za-z]|\\\(\s)/y, OPENS_VALUE = /\s+(?:\\?!\s+)*(?:-[A-Za-z]|\\\(\s|["'$])/y;
// What may stand between `\(` and `\)`: words, `{}`, `$name`, and quotes every shell ends at the same place.
const IN_BRACKETS = /[^\S\r\n]+|\\[()!;](?=[\s;&|)]|$)|\{\}|\$\w+|"(?:[^"`()\\$%^\r\n]|\$\w)*"|'[^'"`()&|<>%^\r\n]*'|[^\s"'`()\\;&|<>{}$%^#\u2018-\u201F]+/y;
// Whether the `\(` at `open` is closed by a `\)`, with nothing in between that a shell of Windows could end it
// at or run: a bare `(` or `)` above all. PowerShell takes `\( -not 1 )` for the root folder and a value, and
// cannot read `\( … \)` at all. The answer for every bracket passed goes into `known`: all of them or none.
function escapedBrackets(text, open, find, known) {
  const passed = [];
  let depth = 0, fits = true;
  for (let at = open; ;) {
    const piece = matchAt(IN_BRACKETS, text, at);
    if (piece === null) { fits = false; break; }
    if (piece === '\\(') {
      passed.push(at);
      depth += 1;
      if (matchAt(find ? OPENS_TEST : OPENS_VALUE, text, at + 2) === null) { fits = false; break; }
    } else if (piece === '\\)') {
      passed.push(at);
      depth -= 1;
      if (!/\s/.test(text[at - 1])) { fits = false; break; }
      if (depth === 0) break;
    } else if (piece === '\\;' && (!find || matchAt(ENDS_CLAUSE, text, at + 2) === null)) { fits = false; break; }
    at += piece.length;
  }
  for (const at of passed) known.set(at, fits);
}

// One reading of a command line: simple commands with the operator before each, how deep in
// parentheses each started, redirections apart from words (in `rm -rf ~>/dev/null` the target is
// `~`), heredoc bodies attached to their redirection, and the text of every substitution. `opaque`
// names what could not be read. Modes: `slash` keeps a backslash as a path separator (PowerShell,
// cmd); `cmd` reads cmd.exe quoting, where `'` is an ordinary character and `^` escapes; `inside`
// reads the text of a comment, where another `#` is a word. `known` gives the stand-in for a
// substitution whose output is known without running it, or null. `span` is where a command stands in the line.
// `escapes` are the places of the backslashes read by `escapesHere`.
// `win`: the line may be PowerShell's. A value it works out in brackets is noted in the command's `soft`, not in `opaque`:
// what stands in the brackets is judged as ever, and `showsValue` says whether the value itself can do harm there.
function lex(line, { cmd = false, slash = false, inside = false, exact = false, win = false, glued = null, known = knownOutput } = {}) {
  const shifts = (open) => {
    const close = closeParen(line, open);
    return close !== -1 && closeParen(line, open + 1) === close - 1 && /<</.test(line.slice(open, close)) && /^(?:[\w\s=+*%<>&|()]|\$(?!\())+$/.test(line.slice(open, close + 1));
  };
  let dashed = false; // the heredoc being opened is a `<<-`
  // To cmd.exe `$(…)` is plain letters. The two whose output is known are read the same there: a
  // file by that name is no more than the folder made or stood in.
  const substitutes = (at) => !cmd || known(/^\$\(([^()]*)\)/.exec(line.slice(at, at + 200))?.[1].trim() ?? '') !== null;
  const out = [];
  const opaque = new Set();
  const pending = [];
  let words = [];
  let redirs = [];
  let subs = [];
  // What a comment says: commands after a `;` in it, and its substitutions (see `remark`).
  let remarks = [];
  let noted = [];
  let word = '';
  let hasWord = false;
  let quoted = false;
  let redirect = null;
  let before = '';
  let depth = 0;
  let startDepth = 0;
  // Set by the `)` that closes a group. A word right after it is not shell: `(expr).Member`, `& (expr) args`.
  let afterGroup = false;
  // Where the command being read starts, and where the reader is.
  let from = 0, place = 0;
  let soft = [];
  // Where the `}` of a block stands among the words.
  let closed;
  // Whether `&` stands in front: then PowerShell runs what the value names. Kept for each open bracket.
  let invoked = false, groupInvoked = false, runsValue = false;
  const callers = [];
  // `find` and `test` are POSIX tools on Windows too: the `\(`, `\)`, `\!` and `\;` that stand alone among
  // their words are theirs, and no root folder. PowerShell would run what stands behind a `;` and work out
  // what stands in brackets, and hand `\` on: a `\;` counts only where no command follows, a `\(` as below.
  const escapes = new Set();
  const brackets = new Map();
  let head = null;
  const escapesHere = (at) => {
    const mark = line[at + 1];
    if (hasWord || redirect || !words.length || !'();!'.includes(mark ?? ' ') || !/[\s;&|)]|^$/.test(line[at + 2] ?? '')) return false;
    head ??= commandName(stripWrappers(words)[0] ?? '') || null;
    if (!['find', 'test', '['].includes(head)) return false;
    if (mark === '(' && !brackets.has(at)) escapedBrackets(line, at, head === 'find', brackets);
    const fits = mark === ';' ? head === 'find' && matchAt(ENDS_CLAUSE, line, at + 2) !== null : mark === '!' || brackets.get(at) === true;
    if (fits) escapes.add(at);
    return fits;
  };

  const flush = (op) => {
    head = null;
    if (words.length || redirs.length || subs.length || noted.length) {
      out.push({ argv: words, redirs, subs, noted, before, depth: startDepth, afterGroup, soft, invoked, closed, span: [from, place] });
    }
    for (const item of remarks) out.push(item);
    words = [];
    redirs = [];
    subs = [];
    soft = [];
    closed = undefined;
    remarks = [];
    noted = [];
    redirect = null;
    before = op;
    afterGroup = false;
    from = place + 1;
  };
  // `# …` to the end of the line is a comment in every shell but an interactive zsh, which runs what
  // stands after a `;` in it. Such commands are still judged; the comment's quotes and brackets
  // open nothing, so "don't" or "(unit)" in one does not make the line unreadable.
  const remark = (at) => {
    const end = line.indexOf('\n', at);
    const stop = end === -1 ? line.length : end;
    lex(`: ${line.slice(at + 1, stop)}`, { cmd, slash, inside: true }).commands.forEach((item, index) => {
      for (const sub of item.subs) noted.push(sub);
      if (index > 0) remarks.push({ ...item, subs: [], depth: depth + item.depth });
    });
    return stop - 1;
  };
  // A `{` or `}` that does not pair up inside its word stands alone: `{rm` is a block opening on
  // `rm`. A block opened after other words (`icm { … }`) is a command line of its own.
  const pushWord = (piece) => {
    let text = piece;
    let closers = 0;
    const lopsided = () => count(text, '{') !== count(text, '}');
    while (text.startsWith('{') && lopsided()) {
      if (words.length) { flush('{'); invoked = false; }
      words.push('{');
      text = text.slice(1);
    }
    while (text.endsWith('}') && lopsided()) {
      closers += 1;
      text = text.slice(0, -1);
    }
    if (text || piece === '') words.push(unmask(text));
    if (closers) closed ??= words.length;
    for (; closers > 0; closers -= 1) words.push('}');
  };
  const endWord = () => {
    if (hasWord) {
      if (!words.length && !redirs.length) startDepth = depth;
      if (redirect) {
        const entry = { op: redirect, target: lit(unmask(word)), ...(dashed && redirect === '<<' && { dashed }) };
        if (redirect === '<<') pending.push({ entry, expands: !quoted });
        redirs.push(entry);
      } else {
        // `(Get-Content a).Count`, `(…)[0]`, `(…) -replace 'a', 'b'`: a value. The `:` stands for "runs nothing".
        if (afterGroup && win && !groupInvoked && (/^(?:\.[\p{L}\w]+\uE003?|\[-?[\d., -]+\])+$/u.test(word) || PS_COMPARES.test(word) || (cmd && calledPure(word)))) {
          words.push(':');
          soft.push('expression');
        } else if (afterGroup && !KEYWORDS.has(word)) opaque.add('expression');
        afterGroup = false;
        spreadBraces(quoted && /^-(?:whatif|include|filter)$/i.test(word) ? STRING + word : word).forEach(pushWord);
      }
      redirect = null;
    }
    word = '';
    hasWord = false;
    quoted = false;
  };
  // Whether the word being read is the text of a commit or a pull request: the value of a message flag of
  // `git commit` or `gh pr create` themselves, not of a program or a script that would run it.
  const forMessage = () => {
    const [head, ...rest] = words.filter((item, at) => !(words.slice(0, at + 1).every(assignment)));
    const subs = head === 'git' ? /^(commit|tag|merge|notes)$/ : head === 'gh' ? /^(pr|issue|release)$/ : null;
    return Boolean(subs) && rest.some((item) => subs.test(item)) && !rest.some((item) => /^(-c|--config-env)/.test(item))
      && (word === '' ? /^(-[A-Za-z]*m|-[btn]|--(message|body|title|notes|subject))$/.test(rest.at(-1) ?? '') : /^--(message|body|title|notes|subject)=$/.test(word));
  };
  // Brackets PowerShell works a value out in: a word of their own, `@(…)`, `$x=(…)`, or a call of PURE_CALL.
  const isValue = (open) => !hasWord || /^(?:@|\$[\p{L}\w:]+[-+]?=@?)$/u.test(word) || pureCall(open);
  const pureCall = (open) => {
    PURE_ARGS.lastIndex = open;
    return hasWord && isPureCall(word) && PURE_ARGS.test(line);
  };
  // Text the shell runs in place: its commands are judged on their own, its output is unknown.
  const readNested = (open, kind) => {
    // `git commit -m "$(cat <<'EOF' … EOF)"`: the words of a message, `don't` and `1)` among them, open and
    // close nothing.
    const told = kind === 'substitution' && forMessage() ? messageEnd(line, open, glued) : -1;
    if (told !== -1) {
      word += UNEXPANDED;
      hasWord = true;
      return told;
    }
    const close = closeParen(line, open);
    if (close === -1) opaque.add('quote');
    const body = line.slice(open + 1, close === -1 ? line.length : close);
    const output = kind === 'substitution' && close !== -1 ? known(body.trim()) : null;
    if (output !== null) {
      word += output;
      hasWord = true;
      return close;
    }
    // The arguments of such a call hold no command.
    if (!(win && kind === 'expression' && pureCall(open))) subs.push(body);
    // `$(cat <<'TAG' … TAG)` is a message whose text is known here, not a substitution the guard
    // cannot read; counting it as unknown would refuse ordinary commit messages.
    if (!(kind === 'substitution' && messageBody(body) !== null)) {
      if (win && close !== -1 && (kind === 'substitution' ? PS_BODY.test(body) : kind === 'expression' && isValue(open))) soft.push(kind);
      else opaque.add(kind);
    }
    word += UNEXPANDED;
    hasWord = true;
    return close === -1 ? line.length : close;
  };
  // `inQuotes`: the backtick stands in a double-quoted string.
  const readTick = (at, inQuotes = false) => {
    let end = at + 1;
    while (end < line.length && line[end] !== '`') end += line[end] === '\\' ? 2 : 1;
    // PowerShell's `` `n `` and its like: no quote or bracket is near that one shell would see and another not. A lone
    // one counts only in a double-quoted string, where it is a letter of the text. Any other lone backtick may take a
    // name apart (`~/.lazy`el` is one word to PowerShell), which no check of a name sees: for a person.
    if (win && (end >= line.length ? inQuotes && /^[nrt0]/.test(line.slice(at + 1, end)) : /^[nrt0][^'"$\\;&|<>(){}`\r\n]*$/.test(line.slice(at + 1, end)))) soft.push('substitution');
    else opaque.add('substitution');
    if (end >= line.length) return at;
    subs.push(line.slice(at + 1, end));
    word += UNEXPANDED;
    hasWord = true;
    return end;
  };
  // The end of `$((…))` when it only calculates: its value is unknown, but it runs nothing. -1 when
  // it holds a substitution or words side by side (`$((cmd arg) …)` is a subshell).
  const readArithmetic = (open) => {
    const close = line[open + 1] === '(' ? closeParen(line, open) : -1;
    if (close === -1 || closeParen(line, open + 1) !== close - 1) return -1;
    const sum = line.slice(open + 2, close - 1);
    if (!/^[\w\s$+\-*/%()<>=!&|^~?:,{}#[\].]+$/.test(sum) || /\$\(|[\w)\]}]\s+[\w${(]/.test(sum)) return -1;
    word += UNEXPANDED;
    hasWord = true;
    return close;
  };
  const readDollar = (open) => {
    const close = readArithmetic(open);
    return close === -1 ? readNested(open, 'substitution') : close;
  };
  const readDouble = (start) => {
    for (let i = start; i < line.length; i += 1) {
      const ch = line[i];
      const next = line[i + 1];
      if (ch === '"') return i;
      if (ch === '\\' && !slash && (next === '"' || next === '\\' || next === '$' || next === '`')) word += mask(line[(i += 1)]);
      else if (ch === '$' && next === '(' && substitutes(i)) i = readDollar(i + 1);
      else if (ch === '`' && !cmd) i = readTick(i, true);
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
        // The shell ends a body at the tag alone on its line; a line that is all but that ends it here too,
        // in the reading that is not `exact`.
        if ((exact ? row.replace(/\r$/, '').replace(entry.dashed ? /^\t+/ : /^/, '') : row.trim()) === entry.target) break;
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
    place = i;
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
    } else if (ch === '$' && next === '(' && substitutes(i)) {
      i = readDollar(i + 1);
    } else if (ch === '`' && !cmd) {
      i = readTick(i);
    } else if (ch === '^' && cmd && next !== undefined) {
      i += 1;
      if (next !== '\n' && next !== '\r') {
        word += next;
        hasWord = true;
      }
    } else if (ch === '\\' && redirect === '<<' && next !== undefined && /[\w-]/.test(next)) {
      // `<<\EOF` is `<<'EOF'`.
      word += next;
      i += 1;
      hasWord = true;
      quoted = true;
    } else if (ch === '\\' && next !== undefined && (slash ? escapesHere(i) : ESCAPABLE.test(next) && !/^[A-Za-z]:$/.test(word))) {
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
      dashed = op === '<<' && line[i + 1] === '-';
      if (dashed) i += 1;
      redirect = op;
    } else if (ch === '#' && !cmd && !inside && !hasWord && !redirect) {
      i = remark(i);
    } else if (ch === '\n' || ch === ';') {
      endWord();
      if (ch === '\n' && pending.length) i = readBodies(i);
      // A line that ends on `|`, `&&` or `||` goes on in the next one.
      const goesOn = ch === '\n' && /^(\||&&|\|\|)$/.test(before) && !words.length && !redirs.length && !subs.length;
      if (ch === ';' || words.length || redirs.length || subs.length) { flush(goesOn ? before : ';'); invoked = false; } else flush(goesOn ? before : ';');
      from = i + 1;
    } else if (ch === '&' || ch === '|') {
      const pair = next === ch || (ch === '|' && next === '&');
      endWord();
      flush(next === ch ? ch + ch : ch);
      invoked = ch === '&' ? !pair : next === '&';
      if (pair) i += 1;
    } else if (ch === '(' && next === '(' && !hasWord && words.every((item) => KEYWORDS.has(item)) && shifts(i)) {
      // `(( n = 1 << 2 ))` calculates: `<<` opens no heredoc in it.
      i = closeParen(line, i);
      words.push(':');
    } else if (ch === '(' && !(cmd && (hasWord || words.length))) {
      // `!(…)` negates a group; `foreach(…)` and `if(…)` are PowerShell's as well.
      if (word === '!' || (win && !words.length && /^(?:foreach|for|if|elseif|while)$/.test(word))) endWord();
      const defines = hasWord && /^\s*\)/.test(line.slice(i + 1)) && (!words.length || (words.length === 1 && words[0] === 'function'));
      if (defines) {
        // `name() { … }`: the name is not a command, the body is read as commands.
        word = '';
        hasWord = false;
        i = line.indexOf(')', i);
      } else if (!hasWord && !(win && redirect) && words.every((item) => KEYWORDS.has(item))) {
        // A subshell, or the condition after `if` and `while`.
        flush(before);
        callers.push(invoked);
        depth += 1;
      } else i = readNested(i, 'expression');
    } else if (ch === ')') {
      endWord();
      flush(before);
      afterGroup = depth > 0;
      groupInvoked = callers.pop() ?? false;
      invoked = groupInvoked;
      runsValue ||= groupInvoked;
      depth = Math.max(0, depth - 1);
    } else if (/\s/.test(ch)) endWord();
    else if (win && ch === '{' && /^(?:@\{)?[\p{L}_][\p{L}\w]*=$/u.test(word) && (!words.length || word.startsWith('@{'))) {
      // `Select-Object @{N='KB';E={ … }}`: the block after the `=` is a command line of its own.
      endWord();
      flush('{');
      invoked = false;
      word = ch;
      hasWord = true;
    } else {
      word += ch;
      hasWord = true;
    }
  }
  place = line.length;
  endWord();
  flush('');
  return { commands: out, opaque, escapes, runsValue };
}

// Splits a shell line into simple commands, honouring quotes. Each item keeps the operator before
// it, how deep in parentheses it started and its redirections apart from its words. Where a word
// held a substitution, `$(…)` stands in for it. `$(pwd)` and `$(mktemp)` keep their names, except
// that a word which starts with `$(pwd)` starts with `.`: the same folder.
export function splitCommands(line, { glued = null } = {}) {
  const text = String(line ?? '');
  const here = (word) => word.replace(new RegExp(`^${HERE}`), '.');
  const plainWord = (word) => lit(here(word)).replaceAll(MADE, '$(mktemp)').replaceAll(HERE, '$(pwd)').replaceAll(UNEXPANDED, '$(…)');
  const known = /\b(pwd|mktemp)\s*\(\s*\)|\b(alias|function|hash)\b[^;\n]*\b(pwd|mktemp)\b/.test(text) ? () => null : knownOutput;
  return lex(text, { known, glued }).commands.map(({ argv, redirs, before, depth }) => ({
    argv: argv.map(plainWord), redirs: redirs.map((redir) => ({ ...redir, target: here(redir.target) })), before, depth,
  }));
}

// Wrapper flags that move the command after them to another folder before it runs.
const MOVES_DIR = { env: ['-c', '--chdir'], sudo: ['-d', '--chdir'] };

// Where one of `names` stands as the subcommand: behind nothing but options, each with at most one value
// (`kubectl -n prod exec`), and the words `also` allows with one name after them. -1 when it does not.
function subcommandAt(args, names, also = null) {
  const at = args.findIndex((word) => names.includes(word));
  return at !== -1 && args.slice(0, at).every((word, i) => word.startsWith('-') || args[i - 1]?.startsWith('-') || also && (also.test(word) || also.test(args[i - 1] ?? ''))) ? at : -1;
}

// The command line `ssh host …` runs on the host, or null.
function remoteLine(name, args) {
  if (!/^(ssh|autossh)$/.test(name)) return null;
  const rest = [];
  for (let i = 0; i < args.length; i += 1) {
    if (rest.length < 2 && /^-/.test(args[i])) { if (/^-[bcDEeFIiJLlmOopQRSWw]$/.test(args[i])) i += 1; } else rest.push(args[i]);
  }
  return rest.length > 1 ? rest.slice(1).join(' ') : null;
}

export function stripWrappers(argv, chdir = null) {
  let rest = argv.slice();
  for (let guard = 0; guard < 12 && rest.length; guard += 1) {
    // `case WORD in PATTERN` runs nothing itself: the commands start after the pattern's `)`.
    if (rest[0] === 'case' && rest.includes('in')) return [];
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
    // `npm exec rimraf x`, `pnpm -r exec rimraf x`: the package runner is only a way to reach the tool.
    const runs = Object.hasOwn(PACKAGE_RUNNERS, head) ? subcommandAt(rest.slice(1), PACKAGE_RUNNERS[head], head === 'yarn' ? /^(workspaces?|foreach)$/ : null) : -1;
    if (runs !== -1) {
      const conda = /^(conda|mamba)$/.test(head);
      rest = [conda ? 'command' : 'npx', ...rest.slice(runs + 2)];
      while (conda && /^-/.test(rest[1] ?? '')) rest = ['command', ...rest.slice(/^(-n|-p|--name|--prefix|--cwd)$/.test(rest[1]) ? 3 : 2)];
      continue;
    }
    // zsh: `=rm` is the path of `rm`.
    if (/^=[A-Za-z]/.test(rest[0])) { rest = [rest[0].slice(1), ...rest.slice(1)]; continue; }
    // `yarn rimraf x`, `pnpm run rimraf x`: an installed tool by its own name.
    if (Object.hasOwn(PACKAGE_RUNNERS, head)) {
      const at = rest[1] === 'run' ? 2 : 1;
      if (commandName(rest[at] ?? '') === 'rimraf') return rest.slice(at);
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
    // The version of a package is no part of its tool's name: `npx rimraf@5 x`.
    if (['npx', 'bunx', 'pnpx'].includes(head) && rest.length) rest = [rest[0].replace(/^((?:@[^/@]+\/)?[^@]+)@[^/]*$/, '$1'), ...rest.slice(1)];
    rest = rest.slice(spec.positional ?? 0);
    if (head === 'flock' && /^(-c|--command)$/.test(rest[0] ?? '') && rest[1] !== undefined) return ['sh', '-c', rest[1]];
  }
  return rest;
}

// The words that stand alone on the line after a `\`-newline: a heredoc's last line, lost where the two are joined.
const gluedTags = (text) => new Set([...text.matchAll(/\\\r?\n[ \t]*([A-Za-z_]\w*)[ \t]*(?=\r?\n|$)/g)].map((m) => m[1]));
const joinLines = (line) => String(line ?? '').replace(/\\\r?\n/g, '');

// The line with only those `\`-newline pairs gone that a POSIX shell takes out. A `$(…)` inside `"…"` is read
// as a command line of its own: a here-document in it keeps its body.
function joinAsShell(text) {
  let out = '', quote = null, start = true, depth = 0;
  const pending = [], outer = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === "'") { out += ch; if (ch === quote) quote = null; continue; }
    if (ch === '\\' && i + 1 < text.length) {
      const gone = /^\\\r?\n/.exec(text.slice(i, i + 3))?.[0];
      if (!gone) { out += ch + text[i + 1]; start = false; }
      i += gone ? gone.length - 1 : 1;
      continue;
    }
    if (quote && ch === '$' && text[i + 1] === '(') {
      outer.push(depth);
      depth = 0;
      quote = null;
      out += '$(';
      i += 1;
      start = true;
      continue;
    }
    if (quote) { out += ch; if (ch === quote) quote = null; continue; }
    if (ch === '(') depth += 1;
    else if (ch === ')' && depth) depth -= 1;
    else if (ch === ')' && outer.length) {
      depth = outer.pop();
      quote = '"';
      out += ch;
      continue;
    }
    if (ch === '#' && start) {
      const end = text.indexOf('\n', i), stop = end === -1 ? text.length : end;
      // A `\` that ends a comment joins nothing and says nothing; to Windows alone it would be the root folder.
      out += text.slice(i, stop).replace(/\\(\r?)$/, '$1');
      i = stop - 1;
      continue;
    }
    const tag = ch === '<' && text[i - 1] !== '<' ? /^<<(-?)[ \t]*((?:'[^'\n]*'|"[^"\n]*"|\\.|[^\s;&|<>()'"\\])+)/.exec(text.slice(i, i + 200)) : null;
    if (tag) {
      pending.push({ dash: tag[1] === '-', quoted: /['"\\]/.test(tag[2]), name: tag[2].replace(/['"\\]/g, '') });
      out += tag[0];
      i += tag[0].length - 1;
      start = false;
      continue;
    }
    out += ch;
    if (ch === '\n') {
      for (const { dash, quoted, name } of pending.splice(0)) {
        while (i + 1 < text.length) {
          const end = text.indexOf('\n', i + 1), stop = end === -1 ? text.length : end;
          let row = text.slice(i + 1, stop);
          i = stop;
          if (!quoted && /(?:^|[^\\])(?:\\\\)*\\\r?$/.test(row)) { out += row.replace(/\\\r?$/, ''); continue; }
          out += row + (end === -1 ? '' : '\n');
          row = row.replace(/\r$/, '');
          if ((dash ? row.replace(/^\t+/, '') : row) === name) break;
        }
      }
    }
    if (ch === '"' || ch === "'") quote = ch;
    start = /[\s;&|(]/.test(ch);
  }
  return out;
}

// The commands that take a `\` at the end of their line for the root folder and delete, move or empty it.
const TAKES_ROOT = new Set([...WINDOWS_DELETERS, ...CHANGE_DIR, 'robocopy', 'icacls', 'takeown', ...aliased('move-item', 'clear-content')].filter((name) => name !== 'mv'));
// `-rf`, `-f`: PowerShell's own `rm` knows no such parameter, or two that start so, and does not run.
const GNU_FLAGS = /^-(?!fi$)[rRdvIi]*f[rRdvIi]*$/;
// `\` joins no lines in PowerShell and cmd: every next line is a command of its own there. The `\` is a part of the word
// it stands on (`cd C:\`); one that stands alone is a word, kept only where it does harm, so that a long `npm …` or
// `git …` line of Git Bash hands no program a root folder. A next line that starts with an option or a quoted word names
// no program, and the `rm -rf` of a POSIX shell runs in no shell of Windows.
function splitLines(text) {
  const rows = text.split(/\\\r?\n/), out = [], joined = rows.join('');
  // The `\(`, `\)`, `\!` and `\;` of a find or test that goes over several rows are known by the whole of it. Alone on
  // its row each would be a root folder and a bracket: there it is put as the quoted word every shell hands on.
  if (/\\[();!]/.test(joined)) {
    const [marks, others] = [{ slash: true }, { slash: true, cmd: true }].map((mode) => lex(joined, mode).escapes);
    let end = joined.length;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const start = end - rows[i].length;
      rows[i] = rows[i].replace(/\\([();!])/g, (all, mark, at) => (marks.has(start + at) && others.has(start + at) ? `"${mark}"` : all));
      end = start;
    }
  }
  rows.forEach((row, i) => {
    out.push(row);
    if (i === rows.length - 1) return;
    const words = splitCommands(row).at(-1)?.argv ?? [], names = words.map(commandName), [first = ''] = stripWrappers(words), head = commandName(first);
    const gnu = /^rm$/i.test(first) && words.some((word) => GNU_FLAGS.test(word));
    if (/[^\s|&;({]$/.test(row)
      || (!gnu && !SUBCOMMAND_TOOLS.has(head) && head !== 'find' && (names.some((name) => TAKES_ROOT.has(name)) || (head === 'rm' && !plain(withoutValues(words.slice(1))).length)))) out.push('\\');
    const [next = '', flag = ''] = rows[i + 1].slice(0, 40).trim().split(/\s+/);
    out.push(/^[|&;)]/.test(next) || (next === 'rm' && GNU_FLAGS.test(flag)) ? ' ' : /^["'-]/.test(next) && !/^\s*"[^"]*\.(?:exe|com|cmd|bat)"/i.test(rows[i + 1]) ? '\n: ' : '\n');
  });
  return out.join('');
}

// What starts as a path or a registry key of Windows does (`C:\`, `\\server`, `..\`, `%TEMP%\`, `HKLM\`, `/c/`).
const WINDOWS_PATH = /^(?:[A-Za-z]:|\\\\|[~$%/]|\.{1,2}(?:[\\/]|$)|HK(?:LM|CU|CR|U|CC|EY_\w+)(?![A-Za-z]))/i;
// The line as the shell that runs it hands it on, for whoever looks for an option or a subcommand in it:
// `git pu\sh` pushes, `python3 -\c pass` runs `pass`. The one place that drops such a backslash. On Windows Git Bash
// does the same and PowerShell and cmd do not, and there many part a path. So there this is one more reading, of
// every word that does not look like a path (`del\ete`, `--f\orce`, `"pu"\sh`), but for the folder of a `cd`:
// under another name the rest of the line would run somewhere else.
export function asShellReads(text, platform = process.platform) {
  if (!/\\[A-Za-z0-9._/-]/.test(text)) return text;
  if (platform !== 'win32') return unescaped(text);
  // `starts`: the next word names the command. A word is whole: what is quoted in it and what is not.
  let starts = true, moves = false;
  return text.replace(/[;&|()\n]|(?:"(?:\\[\s\S]|[^"\\])*"?|'[^']*'?|\\[\s\S]?|[^\s"';&|()\\])+/g, (word, at) => {
    if (/^[;&|()\n]$/.test(word)) { starts = true; moves = false; return word; }
    // What goes on behind a bracket is not whole.
    if (moves || text[at - 1] === ')') return word;
    if (starts) {
      const name = commandName(word.replace(/["']/g, ''));
      starts = KEYWORDS.has(name) || assignment(word);
      moves = !starts && CHANGE_DIR.has(name);
    }
    return word.includes('\\') ? wordUnescaped(word) : word;
  });
}

// One word of a line on Windows without those backslashes. The name and the values of `o\f=/dev/sda`, `pg:re\set` and
// `--out=C:\x` are looked at apart, each as it reads without its quotes.
function wordUnescaped(word) {
  let out = '', part = '', bare = '', quote = null, path = false;
  const end = () => {
    const first = !out;
    path ||= first && WINDOWS_PATH.test(bare);
    out += path || WINDOWS_PATH.test(bare) || (!first && bare.startsWith('\\')) ? part : unescaped(part);
    part = bare = '';
  };
  for (let i = 0; i < word.length; i += 1) {
    const ch = word[i];
    part += ch;
    if (quote ? ch === quote : ch === '"' || ch === "'") { quote = quote ? null : ch; continue; }
    bare += ch;
    if (ch === '\\' && quote !== "'" && i + 1 < word.length) { part += word[(i += 1)]; bare += word[i]; } else if (!quote && (ch === '=' || (ch === ':' && !/^[A-Za-z]:$/.test(bare)))) end();
  }
  end();
  return out;
}

// The line without the backslashes a POSIX shell drops: those before a plain letter, outside quotes.
function unescaped(text) {
  let out = '', quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\' && quote !== "'" && i + 1 < text.length) {
      if (quote || !/[A-Za-z0-9._/-]/.test(text[i + 1])) out += ch;
      out += text[(i += 1)];
      continue;
    }
    if (quote ? ch === quote : ch === '"' || ch === "'") quote = quote ? null : ch;
    out += ch;
  }
  return out;
}

const stripped = (text, glued) => splitCommands(text, { glued }).map((item) => ({ ...item, argv: stripWrappers(item.argv) }));
// Simple commands with their wrappers removed and their redirections kept apart, every `\`-newline taken out.
export const parseCommands = (line) => stripped(joinLines(line), gluedTags(String(line ?? '')));

// The same for a check that refuses what any command does: `[{ text, commands }]`, with a second reading where
// taking out only the `\`-newlines a shell does reads differently, and one as `asShellReads` has it. Not for counting the commands of a line.
// On Windows also the lines as they stand, see `splitLines`.
export function readings(line, platform = process.platform) {
  const text = String(line ?? ''), joined = joinLines(text), shell = joined === text ? text : joinAsShell(text);
  const read = asShellReads(shell, platform);
  return [{ text: joined, commands: parseCommands(text) }, ...[...new Set([shell, read])].filter((one) => one !== joined).map((one) => ({ text: one, commands: stripped(one, null) })),
    ...(platform === 'win32' && joined !== text ? [splitLines(text)].map((split) => ({ text: split, commands: stripped(split, null) })) : [])];
}

// The commands of a line with those in its brackets, each in front of the command that takes its value. For a line
// `assessCommand` allows and calls `unread`: `splitCommands` shows `(Get-Content a).Count` as an argument only.
export function unfolded(line, deep = 0) {
  return lex(String(line ?? ''), { slash: true, win: true, known: () => null }).commands.flatMap(({ argv, redirs, subs, before, depth }) => {
    const words = stripWrappers(argv.map((word) => lit(word).replaceAll(UNEXPANDED, '$(…)')));
    return [...(deep < DEPTH ? subs.flatMap((body) => unfolded(body, deep + 1)) : []), { argv: words[1] === 'in' && /^\$/.test(words[0]) ? words.slice(2) : words, redirs, before, depth }];
  });
}

// `workspaces` are the folders the work is in; `cwd` is where the line starts, which may be another
// folder; null says it is not known. Without `workspaces` the starting folder is the workspace.
// `protect` names folders (relative, like `evidence`) whose contents must not be deleted in bulk.
// `platform` picks the path rules: on win32 paths are compared without case and every line is also
// read the way PowerShell and cmd.exe read it. `exists` says what is on the disk at a path ('file',
// 'dir' or null); without it nothing is known to be there. `real` is a path with the links on its way
// followed, as the disk spells it; without it a path is taken as written. `list` is the names in a folder.
// `unsaved` is asked which file of a routine delete or overwrite could not be brought back (`{ path, why }` or null).
function makeContext({ cwd, workspaces = [], home = homedir(), temp = tmpdir(), protect = [], platform = process.platform, exists = null, real: led = null, list = () => [], unsaved = () => null, own = [], leads = led } = {}) {
  // One line names the same few folders for every target it has: each is looked up once.
  const seen = new Map();
  const real = (p) => { if (!led) return p; if (!seen.has(p)) seen.set(p, led(p)); return seen.get(p); };
  const win = platform === 'win32';
  const path = win ? win32 : posix;
  // One spelling a place: on a Mac a Korean folder name stored apart (NFD) and typed together (NFC) is one.
  const spelled = (p) => (win ? p.toLowerCase() : platform === 'darwin' ? p.normalize('NFC') : p);
  const full = (p) => spelled(real(path.resolve(p)));
  // `outlink/../x` is beside what the link leads to: the system follows each name before it goes up.
  const place = (from, text) => {
    if (!led || win) return path.resolve(from, text);
    let at = path.isAbsolute(text) ? '/' : from;
    for (const name of text.split('/')) if (name === '..') at = path.dirname(real(at)); else if (name && name !== '.') at = path.join(at, name);
    return at;
  };
  const given = (workspaces ?? []).filter(Boolean);
  const roots = [...new Set((given.length ? given : [cwd].filter(Boolean)).map(full))];
  const folders = (protect ?? []).map((name) => String(name).split(/[\\/]+/).filter(Boolean).join(path.sep)).filter(Boolean);
  return {
    win, path, full, spelled, real, place, links: Boolean(led), moved: led?.moved ?? null, list, roots, exists: exists ?? (() => null), disk: Boolean(exists), unsaved,
    cwd: cwd ? full(cwd) : cwd === null ? null : roots[0] ?? null,
    home: full(home),
    temp: full(temp),
    protect: win ? folders.map((name) => name.toLowerCase()) : folders,
    // The folders of Lazyel itself among the plugins, and the plugins this line takes away.
    own: own.map(full),
    leads: leads ?? ((p) => p),
    plugins: new Set(),
    softened: {},
    tainted: new Set(),
    vars: new Map(),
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
  out = out.replace(new RegExp(`^${MADE}`), () => ctx.path.join(ctx.temp, 'mktemp'));
  return ctx.cwd ? out.replaceAll(HERE, () => ctx.cwd) : out;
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

// Other doors to a Windows drive: the admin share of this machine, the WSL mount and Git Bash's `/c/work`.
const windowsDrive = (text) => text
  .replace(/^\\\\(localhost|127\.0\.0\.1)\\([A-Za-z])\$(?=[\\/]|$)/i, '$2:')
  .replace(/^\/mnt\/([A-Za-z])(?=\/|$)/, '$1:')
  .replace(/^\/([A-Za-z])(?=\/[^\\/])/, '$1:');

// `/a/b` is the folder `b` of the drive A: to Git Bash, and `\a\b` of this drive to PowerShell and cmd.
const SHELL_DRIVE = /^\/([A-Za-z])(\/[\s\S]*)$/;
const bothPlaces = (word, ctx) => (ctx.win && SHELL_DRIVE.test(word) ? [word.replace(SHELL_DRIVE, '$1:$2'), `\\${word.slice(1)}`] : [word]);
// Which of the two a folder is that can only be one: the one that is there, and first the one near the work.
function onThisDisk(text, ctx) {
  const drive = windowsDrive(text);
  if (drive === text) return text;
  const { sep } = ctx.path, at = (word) => ctx.full(ctx.path.resolve(ctx.cwd ?? '/', windowsPath(word))), led = at(drive);
  const near = under(led, ctx.home, sep) || ctx.roots.some((root) => under(led, root, sep) || under(root, led, sep));
  const order = near ? [drive, text] : [text, drive];
  return (ctx.disk && order.find((word) => ctx.exists(at(word)) !== null)) || order[0];
}

// The words a word stands for once the names this line filled itself are put in (`vars`, see
// assessText). A word with any other name in it stays unresolved, and so does one that would stand
// for more than BRACE_WORDS words.
function filledIn(word, ctx) {
  let list = [word];
  for (;;) {
    const match = /\$(?:\{([A-Za-z_]\w*)(?::?\?[^}]*)?\}|([A-Za-z_]\w*))/.exec(list[0]);
    const values = match && ctx.vars.get(match[1] ?? match[2]);
    if (!values) return list;
    if (list.length * values.length > BRACE_WORDS) return [word];
    list = list.flatMap((item) => values.map((value) => item.replace(match[0], () => value)));
  }
}

// A percent sign in a folder supplied by the host can occur verbatim in an
// absolute file argument. Keep the shell's uncertain reading, but also look
// for unsaved work at that literal name. Never use it to settle a cd.
function literalInProject(word, ctx) {
  if (!word?.includes('%') || dynamic(word.replaceAll('%', '')) || /[*?[]/.test(word)) return null;
  const name = ctx.spelled(lit(word));
  if (!ctx.roots.some(root => root.includes('%') && under(name, root, ctx.path.sep))) return null;
  const path = ctx.full(ctx.place(ctx.cwd ?? '/', name));
  return ctx.roots.some(root => under(path, root, ctx.path.sep)) ? path : null;
}

// Where a path word leads, when that can be known before the command runs. null otherwise.
const dirOf = (given, ctx) => {
  if (given === undefined) return null;
  const [word, ...others] = filledIn(given, ctx);
  if (others.length) return null;
  const expanded = expandKnown(word, ctx);
  const text = lit(expanded);
  if (text === '-' || dynamic(expanded) || /[*?~]/.test(text)) return null;
  if (!ctx.cwd && !ctx.path.isAbsolute(text)) return null;
  return ctx.full(ctx.place(ctx.cwd ?? '/', ctx.win ? windowsPath(onThisDisk(text, ctx)) : text));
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
  // `cd "$(mktemp -d)"` stays where it was when mktemp fails.
  if (filledIn(target, ctx).some((word) => word.includes(MADE))) return null;
  const dir = dirOf(target, ctx);
  // The shell keeps the name it went by, and `cd ..` goes back along it; `cd -P` keeps the place.
  if (dir === null || !ctx.links || args.some((arg) => /^-[A-Za-z]*P/.test(arg))) return dir;
  return ctx.spelled(ctx.path.resolve(ctx.cwd ?? '/', ctx.win ? windowsPath(onThisDisk(text, ctx)) : text));
}

// Does a partial pattern (`.g*`, `e*`) take a folder of this name? A leading dot has to be spelled.
// Windows takes a name in either case. A pattern that is not read may take any.
function patternTakes(pattern, name, ctx) {
  if (name.startsWith('.') && !pattern.startsWith('.')) return false;
  return globOf(pattern, ctx.win)?.test(name) ?? true;
}

// Where does a delete target point?
// catastrophic | outside | unresolved | workspace-root | vcs | protected-root | protected | inside | temp
// wild: 'all' when the pattern takes everything in the directory, 'some' for a partial pattern.
// takes: 'vcs' or 'protected' when a partial pattern may name the history or a protected folder.
function classifyTarget(given, ctx, follow = false) {
  const [drive, here] = bothPlaces(given, ctx);
  if (here !== undefined) {
    const [onDrive, onThis] = [drive, here].map((word) => classifyTarget(word, ctx, follow));
    const worse = KIND_RANK.indexOf(onThis.kind) > KIND_RANK.indexOf(onDrive.kind) ? onThis : onDrive;
    if (worse.kind === 'catastrophic') return worse;
    // Where the disk has only one of the two, that one is meant. Without a disk, the one inside the work.
    const gone = (word) => {
      const path = ctx.disk ? dirOf(word.replace(/[^\\/]*[*?[].*$/, '') || '.', ctx) : null;
      return path !== null && ctx.exists(path) === null;
    };
    if (gone(here) || (!ctx.disk && ['inside', 'protected', 'vcs', 'protected-root', 'workspace-root'].includes(onDrive.kind))) return onDrive;
    return gone(drive) ? onThis : worse;
  }
  const raw = (ctx.win ? windowsDrive(given) : given).replace(/\$\{(\w+):?\?[^}]*\}/g, '${$1}');
  // `${NAME:?…}` is NAME's value or an error. `${NAME:-word}` and `${NAME:=word}` are NAME's value or
  // the word: both are looked at and the worse one stands.
  const fallback = /\$\{(\w+):?[-=]([^}]*)\}/.exec(raw);
  if (fallback) {
    const either = [`\${${fallback[1]}}`, fallback[2]].map((part) => classifyTarget(raw.replace(fallback[0], () => part), ctx, follow));
    return either.sort((a, b) => KIND_RANK.indexOf(b.kind) - KIND_RANK.indexOf(a.kind))[0];
  }
  if (/\$\{(?!(env:)?\w+\})/i.test(raw)) return { kind: 'unresolved', wild: false };
  // Should mktemp fail, `"$T"/*` is `/*` and `"$T"/` is the root; `"$T"/..` holds more than it made.
  if (new RegExp(`^${MADE}[\\\\/]+($|\\.?[*?[]|(.*[\\\\/])?\\.\\.([\\\\/]|$))`).test(raw)) return { kind: 'unresolved', wild: false };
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
  // `"$DIR"/*` takes all there is in a folder nobody named, or in the root when the name is empty.
  if (dynamic(expanded) || /^~/.test(expanded)) {
    const path = literalInProject(expanded, ctx);
    return { kind: 'unresolved', wild: /[\\/]\*+$/.test(lit(expanded)) ? 'all' : false, path, pattern: null };
  }
  let text = lit(expanded);
  if (ctx.win) text = windowsPath(text);
  let wild = false;
  let pattern = null;
  const cut = text.search(/[*?[]/);
  if (cut !== -1) {
    // From the first name with a wildcard in it: `dist*` takes some names, `*/` and `*/*` take all.
    const names = text.slice(text.slice(0, cut).search(/[^\\/]*$/)).split(/[\\/]+/).filter(Boolean);
    wild = names.every((name) => /^(\*|\.\*|\*\*|\*\.\*|\.\[\^?\.\]\*)$/.test(name)) ? 'all' : 'some';
    if (names.length === 1) [pattern] = names;
    text = text.slice(0, cut).replace(/[^\\/]*$/, '') || (text.startsWith('/') ? '/' : '.');
  }
  if (!ctx.cwd && !ctx.path.isAbsolute(text)) return { kind: 'unresolved', wild };
  const { sep } = ctx.path;
  // A link named itself is what goes; through one (`data/old`, `data/`, `data/*`) what it leads to goes.
  // `follow`: what writes or empties goes through a link as well.
  const written = (ctx.moved ?? ((p) => p))(ctx.place(ctx.cwd ?? '/', text)), through = follow || wild || /[\\/]\.?$/.test(text);
  const named = ctx.path.join(ctx.real(ctx.path.dirname(written)), ctx.path.basename(written)), led = ctx.real(named);
  // `.GIT` where the disk has `.git`.
  const path = through ? ctx.full(written) : ctx.spelled(led.toLowerCase() === named.toLowerCase() ? led : named);
  if (SYSTEM_DIRS.includes(ctx.spelled(written))) return { kind: 'catastrophic', wild };

  // Roots first: a workspace opened at the home or at `/` does not make those safe to wipe.
  const ancestor = (dir) => dir !== path && under(dir, path, sep);
  if (path === ctx.path.parse(path).root || path === ctx.home || ancestor(ctx.home) || ctx.roots.some(ancestor)) {
    return { kind: 'catastrophic', wild };
  }
  if (SYSTEM_DIRS.some((dir) => path === ctx.full(dir))) return { kind: 'catastrophic', wild };
  const takes = pattern === null || wild === 'all' ? null
    : ctx.roots.includes(path) && patternTakes(pattern, '.git', ctx) ? 'vcs'
      : ctx.protect.some((folder) => !folder.includes(sep) && patternTakes(pattern, folder, ctx)) ? 'protected' : null;
  for (const root of ctx.roots) {
    if (path === root) return { kind: 'workspace-root', wild, takes, path, pattern };
    if (under(path, root, sep)) {
      if (under(path, ctx.path.resolve(root, '.git'), sep)) return { kind: 'vcs', wild };
      const inner = sep + path.slice(root.length + 1) + sep;
      for (const folder of ctx.protect) {
        if (inner.endsWith(sep + folder + sep)) return { kind: 'protected-root', wild };
        if (inner.includes(sep + folder + sep)) return { kind: 'protected', wild };
      }
      return { kind: 'inside', wild, takes, path, pattern };
    }
  }
  const temps = [ctx.temp, `/private${ctx.temp}`, ...TEMP_DIRS.map((dir) => ctx.full(dir))];
  if (temps.some((dir) => path !== dir && under(path, dir, sep))) return { kind: 'temp', wild };
  return { kind: 'outside', wild, plugin: wild ? null : pluginOf(written, ctx) };
}
// The folders the host keeps its plugins in, and the place of the one plugin of somebody else's that a path is. What a link leads to,
// what lies in a plugin, and all of Lazyel's are none.
const PLUGIN_FOLDERS = [['.gemini', 'config', 'plugins'], ['.gemini', 'antigravity-cli', 'plugins']];
function pluginOf(written, ctx) {
  const { path } = ctx, name = path.basename(written), at = ctx.spelled(written), led = ctx.leads(written);
  if (ctx.spelled(led) !== ctx.spelled(path.join(ctx.leads(path.dirname(written)), name)) || /^(?:lazyel|[.-])/i.test(name) || ctx.own.some((own) => under(ctx.spelled(ctx.leads(own)), ctx.spelled(led), path.sep))) return null;
  if (!PLUGIN_FOLDERS.some((parts) => at === ctx.spelled(path.join(ctx.home, ...parts, name)))) return null;
  return ctx.disk && (ctx.exists(led) !== 'dir' || ctx.exists(path.join(led, 'lazyel.addon.json'))) ? null : path.normalize(written);
}

// Does this word name the home folder, a filesystem or drive root, or a protected folder itself?
// 'home' | 'root' | 'protected' | null. A path that only passes through one of them does not count.
function rootKind(given, ctx) {
  const [drive, here] = bothPlaces(given, ctx);
  if (here !== undefined && /^\/[A-Za-z]\/[^\\/]/.test(given)) return rootKind(drive, ctx) ?? rootKind(here, ctx);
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

// In a single Node expression the slashes of /,/ or /word / can each look like a separate path.
// Only mark separators inside a complete literal. Quoted paths elsewhere still count.
function patternSlashes(raw) {
  const call = /^\s*node(?:js)?(?:\.exe)?\s+(?:-[ep]|--eval|--print)\s+(["'])([\s\S]*)\1\s*$/di.exec(raw);
  if (!call || call[2].includes(call[1])) return null;
  const positions = new Set(), offset = call.indices[2][0];
  const literal = /(?:^|[(=,:;!?])\s*(\/(?![*/])(?:\\[^\r\n"'\x60]|\[(?:\\[^\r\n"'\x60]|[^\]\\\r\n"'\x60])*\]|[^/\\[\r\n"'\x60])+\/)[dgimsuvy]*(?=\s*(?:[.,;)\]}]|$))/dg;
  for (const match of call[2].matchAll(literal)) {
    const [from, to] = match.indices[1];
    for (let i = from; i < to; i++) if (/[\\/]/.test(call[2][i])) positions.add(offset + i);
  }
  return positions;
}

// The first word in the raw line that names a root, however it is wrapped. A lone `/` between two
// operands is a division, not a path.
// `inline`: what could not be read is code for an interpreter, and only that.
function rootNamed(raw, ctx, inline = false) {
  const reads = inline && !DELETE_CALL.test(raw) && splitCommands(raw).every(({ argv }) => { const name = commandName(argv[0] ?? ''); return !argv.length || isRunner(name) || READERS.has(name) || CHANGE_DIR.has(name); });
  const api = HOME_API.exec(raw) ?? HOME_NAME.exec(raw);
  if (api) return api[0];
  // Hold and plan gates retain the conservative root check for opaque code.
  const slashes = reads && !ctx.paused && patternSlashes(raw);
  // PowerShell: `-replace '\\','/'`, `.Split('\')`: a text to look for, in a line that names nothing that deletes. The
  // expression around it is still for a person.
  const cuts = ctx.win && !/\b(?:remove|delete|del|erase|rd|rmdir|rm|ri|move|clear|format|iex|invoke-expression)\b/i.test(raw);
  let escapes = null;
  for (const match of raw.matchAll(/[^\s"'`()[\]{},;=<>|&]+/g)) {
    const word = match[0];
    const end = match.index + word.length;
    if (slashes && /^[\\/]+$/.test(word) && slashes.has(match.index) && slashes.has(end - 1)) continue;
    if (cuts && /^(?:\\{1,2}|\\\.|\/{1,2})$/.test(word) && /^["']/.test(raw.slice(end, end + 1))
      && /(?:\s-[ic]?(?:replace|split|match|notmatch)\s+(?:'[^'\n]{0,60}'\s{0,4},\s{0,4})?|\.(?:replace|split)\((?:'[^'\n]{0,60}'\s{0,4},\s{0,4})?)["']$/i.test(raw.slice(Math.max(0, match.index - 100), match.index))
      // `Path('a').replace('\\')`: with one argument it moves a file to that place; only a second makes it a text.
      && (!/\.replace\(["']$/i.test(raw.slice(Math.max(0, match.index - 10), match.index)) || /^["']\s{0,4},/.test(raw.slice(end, end + 8)))) continue;
    if (/^\/+$/.test(word) || word === '~' || (reads && ctx.win && /^\\+$/.test(word))) {
      // On its own, `/` also divides and `~` also matches (awk, perl), and `//` opens a comment in
      // inline code. It is a path when it is quoted or assigned whole, follows a flag, or ends the command.
      const left = raw.slice(0, match.index);
      const right = raw.slice(match.index + word.length);
      const whole = /["'`=(,:{]$/.test(left) && /^(["'`);,}]|\s|$)/.test(right);
      const afterFlag = /(^|\s)(--|-[A-Za-z][\w-]*)\s+$/.test(left);
      const last = /\s$/.test(left) && /^\s*([;&|)<>]|-[A-Za-z]|$)/.test(right);
      if (!whole && !afterFlag && !last && word[0] !== '\\') continue;
      // `path.split('/')`, `'/'.join(names)`, `folder + '/' + name`: what text is cut at or joined with, in
      // code that calls nothing that deletes.
      if (reads && /^["']/.test(right)
        && (/\.(r?split|r?partition|[lr]?strip|(starts|ends)[wW]ith|r?find|(last)?[iI]ndexOf|includes|count)\(\s*["']$/.test(left)
          || (/\.(replace|replaceAll)\(\s*["']$/.test(left) && /^["']\s*,/.test(right)) || /\.(replace|replaceAll)\(\s*r?(["'])[^"'()]*\2\s*,\s*["']$/.test(left) || (/\bre\.(split|sub|findall|search|match)\(\s*r?["']$/.test(left) && /^["']\s*,/.test(right)) || /^["']\.join\(|^["'] (not )?in \w/.test(right)
          || (/[\w)\]]\s*\+\s*["']$/.test(left) && !/["']["']\s*\+\s*["']$/.test(left)))) continue;
    }
    if (word === '\\' && ctx.win) {
      escapes ??= [{ slash: true }, { slash: true, cmd: true }].map((mode) => lex(raw, mode).escapes);
      if (escapes.every((places) => places.has(match.index))) continue;
    }
    const kind = rootKind(word, ctx);
    // Looking through a protected folder is what such code is for; a person still sees it.
    if (kind === 'protected' && reads && /\b(?:listdir|scandir|walk|glob|iglob|Path|isdir|exists|readdirSync|existsSync)\(\s*r?["']$/.test(raw.slice(0, match.index))) continue;
    if (kind) return word;
  }
  return null;
}

// `se*/x`, `*/`: the folders a pattern on the way takes, as the disk has them.
function patternPlaces(target, ctx) {
  const text = lit(target);
  if (!ctx.cwd || dynamic(target) || /^~/.test(text) || !/[*?[][^/]*\//.test(text)) return [];
  const names = text.split('/'), last = names.pop();
  let dirs = [names[0] === '' ? '/' : ctx.cwd];
  for (const name of names) {
    if (name === '' || name === '.') continue;
    dirs = dirs.flatMap((dir) => (/[*?[]/.test(name) ? ctx.list(ctx.real(dir)).filter((entry) => patternTakes(name, entry, ctx)).map((entry) => ctx.path.join(dir, entry)) : [ctx.place(dir, name)])).slice(0, 200);
  }
  // `*/dist` takes only the folders that hold one.
  return dirs.map((dir) => `${dir}/${last}`).filter((path) => !last || /[*?[]/.test(last) || ctx.exists(ctx.real(path)) !== null);
}

// `~/other/$NAME`: which file is not known, but the folder it is in is one to ask about.
// The folders Windows itself names are outside the work, unless the work is in one of them (OneDrive).
const WINDOWS_FOLDER = /^(?:\$\{?(?:env:)?|%)(?:OneDrive\w*|AppData|LocalAppData|ProgramData|ProgramFiles(?:\(x86\))?|SystemRoot|WinDir|SystemDrive|Public)(?:\}|%)?[\\/]+([\s\S]+)$/i;
function leadsOut(raw, ctx) {
  const [, rest] = (ctx.win && WINDOWS_FOLDER.exec(raw)) || [];
  if (rest !== undefined) {
    const path = ctx.path.normalize(rest).toLowerCase(), { sep } = ctx.path;
    const inside = [...ctx.roots, ctx.temp].some((root) => root.split(sep).slice(1).some((_, i, parts) => path.startsWith(parts.slice(i).join(sep) + sep)));
    if (!inside) return true;
  }
  const expanded = expandKnown(raw, ctx), cut = expanded.search(/[$\uE003\uE006\uE007]/);
  const dir = cut > 0 ? expanded.slice(0, cut).replace(/[^\\/]*$/, '') : '';
  return !/^[\\/]*$/.test(dir) && ['outside', 'catastrophic', 'vcs', 'protected', 'protected-root'].includes(classifyTarget(dir, ctx, true).kind);
}

// `partial`: the command filters what it deletes (find -name ...), so a workspace-wide run is not a wipe.
// `whole`: every target is deleted as named, so what it holds can be looked at.
function judgeDelete(targets, recursive, ctx, command, { partial = false, whole = false, follow = false, swept = recursive } = {}) {
  let result = verdict('allow', 'delete', '', command);
  const routine = [];
  if (!targets.length && recursive) {
    // Its targets are on the next line, where the shell that ends this one there finds a command.
    if (ctx.split) return result;
    return unread('delete-unknown-target', '지울 대상을 알 수 없다', command);
  }
  const all = targets.flatMap((target) => filledIn(target, ctx)).flatMap((target) => [target, ...patternPlaces(target, ctx)]);
  for (const raw of all) {
    const label = lit(raw);
    // To Git Bash a lone `/c` is the whole drive. Elsewhere on a line it is a switch of cmd's tools.
    const target = classifyTarget(ctx.win && /^\/[A-Za-z]$/.test(raw) ? `${raw}/` : raw, ctx, follow);
    const { wild } = target;
    const kind = (recursive && !partial && target.takes) || target.kind;
    const wide = recursive || Boolean(wild);
    let next = null;
    if (kind === 'catastrophic') {
      next = verdict(wide ? 'deny' : 'ask', 'delete-root', `드라이브, 홈, 작업 폴더의 상위를 지운다: ${label}`, command);
    } else if (kind === 'outside' && recursive && !partial && all.length === 1 && target.plugin && ctx.plugins.add(target.plugin).size === 1) {
      const plugin = ctx.path.basename(target.plugin);
      const name = /^[\w.@-]+$/.test(plugin) ? plugin : `"${plugin}"`;
      next = verdict('ask', 'delete-plugin', `다른 플러그인 하나를 지운다: ${plugin}. 폴더 대신 이 명령을 쓰면 등록까지 지워지고 묻지 않는다: agy plugin uninstall ${name}`, command);
    } else if (kind === 'outside') {
      next = verdict(wide ? 'deny' : 'ask', 'delete-outside', `작업 폴더 밖 삭제: ${label}`, command);
    } else if (kind === 'unresolved' && wide) {
      next = unread('delete-unresolved', `대상 경로를 미리 알 수 없다: ${label}`, command);
    } else if (kind === 'unresolved' && leadsOut(raw, ctx)) {
      next = verdict('ask', 'delete-outside', `이름을 알 수 없는 파일을 작업 폴더 밖이나 보호하는 곳에서 지운다: ${label}`, command);
    } else if (kind === 'workspace-root' && !partial && (wild === 'all' || (recursive && !wild))) {
      next = verdict('ask', 'delete-workspace', `작업 폴더 전체를 지운다: ${label}`, command);
    } else if (kind === 'vcs') {
      standing = dirOf(raw, ctx);
      next = verdict('ask', 'delete-vcs', `저장소 이력을 지운다: ${label}`, command);
    } else if (kind === 'protected-root' || kind === 'protected') {
      next = verdict(kind === 'protected-root' && wide && !partial ? 'deny' : 'ask', 'delete-protected', `보호 폴더의 자료를 지운다: ${label}`, command);
    }
    if (next) result = worst(result, next);
    else if (whole && target.path) {
      // A pattern over several folders (`src/*/x`) is not followed.
      if (!wild || target.pattern) routine.push({ path: target.path, pattern: target.pattern, recursive });
      // `app/[slug]/page.tsx` is also the name of a file.
      const named = wild ? ctx.full(ctx.path.resolve(ctx.cwd ?? '/', lit(expandKnown(raw, ctx)))) : null;
      if (named && ctx.exists(named)) routine.push({ path: named, pattern: null, recursive });
    }
  }
  return result.decision === 'deny' || result.sure ? result : worst(result, judgeLost(routine, ctx, command, swept) ?? result);
}

// A file written over that nothing could bring back, or null.
function judgeOverwrite(commands, index, ctx, command) {
  const simple = ({ argv }) => { const [first, ...rest] = stripWrappers(argv); return first === undefined ? [] : [commandName(first), ...rest.map(lit)]; };
  const targets = overwrites(commands, index, simple, word => dirOf(word, ctx) ?? literalInProject(word, ctx)).filter(({ path }) => {
    const target = classifyTarget(path, ctx, true);
    return target.kind === 'inside' || target.kind === 'workspace-root' || target.kind === 'unresolved' && target.path;
  });
  const lost = targets.length ? ctx.unsaved(targets) : null;
  return lost && (lost.unsure ? guessed : (one) => one)(verdict('ask', 'overwrite-unsaved', `${lost.unsure ? '덮어쓰면 되살릴 수 있는지 확인하지 못했다' : '덮어쓰면 되살릴 수 없다'} (${lost.why}): ${lost.path}`, command));
}

// `rm` accepts bundles of short flags. PowerShell binds one parameter per word instead.
const RM_FORCE = /^(?:-[dfiprvwxIPRW]*f[dfiprvwxIPRW]*|--forc(?:e)?)$/;
const PS_FORCE = /^-f(?:o(?:r(?:ce?)?)?)?(?::\$true)?$/i;
// A question about the first of these that nothing could bring back, or null. `swept`: a delete with nothing in its way,
// so that where Git was too slow to say, what it takes counts as lost.
function judgeLost(targets, ctx, command, swept) {
  const lost = targets.length ? ctx.unsaved(targets) : null;
  return lost && (lost.unsure && !swept ? guessed : (one) => one)(verdict('ask', 'delete-unsaved', `되살릴 수 없는 삭제다 (${lost.why}): ${lost.path}`, command));
}

const shortFlags = (args) => args.filter((a) => /^-[A-Za-z]+$/.test(a)).join('');
// rsync's `-n` and `--dry-run` change nothing. A letter that takes a value ends the flags in a word.
const rsyncDry = (args) => args.some((a) => a === '--dry-run' || /^-[^-efTBM@]*n/.test(a));
const plain = (args) => args.filter((a) => !a.startsWith('-'));
// PowerShell accepts any unambiguous prefix of a parameter name: -r, -rec and -Recurse are one flag,
// and `-Recurse:$true` is the same flag with its value spelled out.
const recurseFlag = (arg) => prefixOf(arg.toLowerCase().split(':')[0], '-recurse');
// `@name` hands a PowerShell command its targets and switches from a variable.
const splatted = (args) => args.some((arg) => /^@[A-Za-z_]\w*$/.test(arg));
// PowerShell parameters whose value is the next word. That word is no file: `… | Remove-Item -ErrorAction Stop`
// has no target of its own. A list goes on behind a comma (`-Exclude *.md, *.txt`).
const PS_VALUED = [
  '-erroraction', '-errorvariable', '-warningaction', '-warningvariable', '-informationaction', '-informationvariable', '-outvariable',
  '-outbuffer', '-pipelinevariable', '-progressaction', '-include', '-exclude', '-filter', '-stream', '-credential',
];
const PS_VALUED_SHORT = /^-(ea|ev|wa|wv|infa|iv|ov|ob|pv|proga)$/;
// The same for the commands that write a file.
const PS_TEXT = ['-encoding', '-value', '-delimiter', '-width', '-inputobject'];
export function withoutValues(args, more = []) {
  const kept = [];
  for (let i = 0; i < args.length; i += 1) {
    kept.push(args[i]);
    const flag = args[i].toLowerCase(), next = args[i + 1];
    if (!flag.startsWith('-') || next === undefined || next.startsWith('-')) continue;
    if (!PS_VALUED_SHORT.test(flag) && ![...PS_VALUED, ...more].some((full) => prefixOf(flag, full, 3))) continue;
    i += 1;
    while (i + 1 < args.length && (args[i].endsWith(',') || args[i + 1].startsWith(','))) i += 1;
  }
  return kept;
}
// Whether the word at `i` stands where PowerShell reads a parameter: not in a list, not behind `--`, and not right
// behind a parameter that may be waiting for its value.
function isParameter(args, i) {
  const before = (args[i - 1] ?? '').toLowerCase();
  if (before.endsWith(',') || args[i + 1]?.startsWith(',') || args.slice(0, i).includes('--')) return false;
  return !before.startsWith('-') || /:./.test(before) || recurseFlag(before) || ['-force', '-verbose', '-debug', '-confirm'].some((full) => prefixOf(before, full, 3));
}
// `-WhatIf` only says what would go.
const previews = (args) => args.some((a, i) => /^-whatif$/i.test(a) && isParameter(args, i));

// The PowerShell names a text fills, with the quoted text or the new temp file each one holds. null for a name
// that is filled any other way, or more than once.
const PS_GIVEN = /\$\{?([\p{L}_][\p{L}\w]*)(?![\p{L}\w])\}?\s*(?:\+?=(?!=)\s*(?:(['"])([^'"$`\r\n]*)\2(?=\s*(?:[;\r\n]|$))|(New-TemporaryFile)(?=\s*(?:[;\r\n]|$)))?|in\b)/giu;
function heldNames(text) {
  const names = new Map();
  for (const [, given, , quoted, made] of text.matchAll(PS_GIVEN)) {
    const name = given.toLowerCase();
    names.set(name, names.has(name) ? null : made ? MADE : quoted ?? null);
  }
  return names;
}
// What a delete target stands for: itself, or what the PowerShell name in it holds. A name may hold any number
// of files (`$_`, `$files`, `$f.FullName`), so null where the text does not say what it is. Taking a folder
// with all it holds is never settled by a name.
function heldTarget(word, recursive, ctx) {
  const [, name, member] = /^\$\{?([\p{L}_][\p{L}\w]*)\}?((?:\.[\p{L}\w][^\\/.[\]]*|\[[^\]]*\])*)[\\/]*$/u.exec(word) ?? [];
  if (name === undefined || ctx.vars.get(name)) return word;
  if (KNOWN_NAMES.includes(name.toUpperCase()) && !ctx.tainted.has(name.toUpperCase())) return word;
  // `$args` and `$input` are what the caller of a function or a script hands over; the call itself is judged.
  if (/^(args|input)$/i.test(name) && !ctx.held().has(name.toLowerCase())) return word;
  const held = recursive ? null : ctx.held().get(name.toLowerCase()) ?? null;
  return held === MADE || !member ? held : null;
}

// Global git options whose value is the next word.
const GIT_VALUE_FLAGS = new Set(['--git-dir', '--work-tree', '--namespace', '--config-env', '--super-prefix']);
// A path that stands for the whole folder git is in.
const WHOLE_TREE = /^(\.{1,2}[\\/]?|(\.[\\/])?\*|:\/\*?|:\(top\).*)$/;

function judgeGit(args, ctx, depth, lenient, command) {
  let dir = null;
  let start = 0;
  // Command lines of the caller's choosing that git runs.
  const scripts = [];
  let unforced = false;
  // The options in front of the subcommand: `git --no-pager reset --hard` is a reset.
  for (; start < args.length && args[start].startsWith('-'); start += 1) {
    const [flag, glued] = /^(--[a-z-]+)=([\s\S]*)$/.exec(args[start])?.slice(1) ?? [args[start]];
    if (flag === '-C' || flag === '--work-tree') dir = glued ?? args[(start += 1)] ?? null;
    else if (flag === '-c') {
      // A setting given on the command line can name a command for git to run.
      const [, key, value] = /^([^=]*)=?([\s\S]*)$/.exec(args[(start += 1)] ?? '');
      if (/^alias\./i.test(key) && value.startsWith('!')) {
        const inner = assess(lit(value.slice(1)), ctx, depth + 1, lenient);
        if (inner.decision !== 'allow') return { ...inner, command: lit(command) };
      } else if (GIT_RUNS.test(key) && !READERS.has(value)) {
        // `core.editor=true` and `core.pager=cat` name programs that only pass text through.
        return unread('opaque-command', 'git 설정 값이 명령으로 실행된다', command);
      } else if (/^(diff\.external|sequence\.editor)$/i.test(key)) scripts.push(value);
      else if (/^clean\.requireforce$/i.test(key) && /^(false|no|off|0)$/i.test(value)) unforced = true;
    } else if (flag === '--config-env') {
      // The same with its value in an environment variable, which is not on the line.
      if (GIT_RUNS.test((glued ?? args[(start += 1)] ?? '').split('=')[0])) return unread('opaque-command', 'git 설정 값이 명령으로 실행된다', command);
    } else if (GIT_VALUE_FLAGS.has(flag) && glued === undefined) start += 1;
  }
  const [sub, ...tail] = args.slice(start);
  // The letters of short flags, up to one that takes the rest of its word (`git clean -fdx -evendor`, `checkout -bfix`).
  const valued = { clean: 'e', restore: 's', checkout: 'bB', switch: 'cC', push: 'o' }[sub] ?? '';
  const flags = tail.filter((a) => /^-[A-Za-z]/.test(a)).map((a) => new RegExp(`^-([^${valued}\\W\\d]*)`).exec(a)[1]).join('');
  const has = (...names) => tail.some((a) => names.includes(a));
  const ask = (rule, reason) => verdict('ask', rule, reason, command);
  // Does the call name the whole tree, as `rm -rf .` would? A subfolder's own `.` is routine.
  const there = dir === null ? ctx : { ...ctx, cwd: dirOf(dir, ctx) };
  standing = there.cwd;
  const whole = () => plain(tail).some((word) => {
    if (word.startsWith(':')) return WHOLE_TREE.test(word);
    const { kind, wild } = classifyTarget(word, there);
    return (kind === 'workspace-root' && wild !== 'some') || (WHOLE_TREE.test(word) && kind !== 'inside');
  });
  if (sub === 'clean' && !has('--dry-run') && !/n/.test(flags) && (unforced || has('--force') || /f/.test(flags))) {
    if (dir !== null && classifyTarget(dir, ctx).kind === 'catastrophic') {
      return verdict('deny', 'delete-root', `드라이브, 홈, 작업 폴더의 상위를 지운다: ${lit(dir)}`, command);
    }
    return ask('git-clean', '추적되지 않는 파일을 되돌릴 수 없게 지운다');
  }
  if (sub === 'read-tree' && has('--reset') || sub === 'checkout-index' && (has('--force') || /f/.test(flags)) && (has('--all') || /a/.test(flags))) {
    return ask('git-discard', '커밋하지 않은 변경을 버린다');
  }
  if (sub === 'reset' && tail.some((a) => /^--(ha(r|rd)?|me(r|rg|rge)?)$/.test(a))) {
    return ask('git-reset-hard', '커밋하지 않은 변경을 버린다');
  }
  // The same loss under other names: the whole tree put back, or a switch that drops the changes.
  const picks = has('--patch') || /p/.test(flags);
  const unstages = (has('--staged') || /S/.test(flags)) && !has('--worktree') && !/W/.test(flags);
  if ((sub === 'checkout' && (has('--force') || /f/.test(flags) || (!picks && whole())))
    || (sub === 'switch' && (has('--force', '--discard-changes') || /f/.test(flags)))
    || (sub === 'restore' && !unstages && !picks && whole())) {
    return ask('git-discard', '커밋하지 않은 변경을 버린다');
  }
  if (sub === 'rm' && !has('--cached', '--dry-run') && !/n/.test(flags) && (has('--force') || /f/.test(flags)) && whole()) {
    return ask('delete-workspace', '추적하는 파일을 모두 지운다');
  }
  // `stash drop` and `branch -D` print the commit they let go of, so what they removed can be put
  // back; `stash clear` says nothing.
  if (sub === 'stash' && tail[0] === 'clear') {
    return ask('git-stash-clear', '넣어 둔 변경을 되돌릴 수 없게 모두 지운다');
  }
  if (sub === 'push') {
    const forced = tail.some((a) => /^--(force|mirror|delete|prune)/.test(a)) || /[fd]/.test(flags)
      || plain(tail).some((a) => /^[+:]/.test(a));
    if (forced) return ask('git-push-force', '원격 이력을 덮어쓰거나 지운다');
  }
  // Subcommands that run such a line, and the program a remote is spoken to with.
  // The short option may stand behind others in one word and hold the line itself (`-ix`, `-x'npm test'`); those
  // listed with it take the rest of their word. git takes a long one cut short as well.
  const [short, others, ...long] = {
    rebase: ['x', 'CsX', '--exec'], difftool: ['x', 't', '--extcmd'], clone: ['u', 'bcjo', '--upload-pack'], 'ls-remote': [null, '', '--upload-pack', '--exec'],
    fetch: [null, '', '--upload-pack'], pull: [null, '', '--upload-pack'], push: [null, '', '--receive-pack', '--exec'], archive: [null, '', '--exec'],
  }[sub] ?? [];
  const holds = short && new RegExp(`^-[^\\W\\d${short}${others}]*${short}([\\s\\S]*)$`);
  for (const [i, word] of tail.entries()) {
    const [, head, value] = /^(--[a-z-]+)(?:=([\s\S]*))?$/.exec(word) ?? [];
    if (head && long?.some((flag) => prefixOf(head, flag, 4))) scripts.push(value ?? tail[i + 1] ?? '');
    else if (!head && holds) { const given = holds.exec(word)?.[1]; if (given !== undefined) scripts.push(given || (tail[i + 1] ?? '')); }
  }
  if (sub === 'bisect' && tail[0] === 'run') scripts.push(tail.slice(1).join(' '));
  if (sub === 'submodule' && tail.includes('foreach')) scripts.push(plain(tail.slice(tail.indexOf('foreach') + 1)).join(' '));
  for (const script of scripts) {
    const inner = assess(lit(script), ctx, depth + 1, lenient);
    if (inner.decision !== 'allow') return { ...inner, command: lit(command) };
  }
  if (sub === 'worktree' && tail[0] === 'remove' && (has('--force') || /f/.test(flags))) {
    standing = dirOf(plain(tail)[1] ?? '', there);
    return ask('git-worktree-remove', '커밋하지 않은 변경이 있어도 작업 트리를 지운다');
  }
  if (sub === 'filter-branch' || sub === 'filter-repo' || (sub === 'reflog' && tail[0] === 'expire')) {
    return ask('git-rewrite', '저장소 이력을 고쳐 쓴다');
  }
  return null;
}

// Options in front of a subcommand (`docker --context prod volume rm x`), each with at most one value.
const OPTIONS = String.raw`(?:\s+-\S+(?:\s+[^-\s]\S*)?)*`;
const REMOTE_DESTROY = [
  [/^kubectl\b.*\sdelete\b/, 'kubectl delete'],
  [/^(terraform|tofu|terragrunt|pulumi)\b.*\s(destroy\b|apply\b.*-destroy)/, 'terraform destroy'],
  [new RegExp(String.raw`^(docker|podman)${OPTIONS}\s+(system\s+prune|volume\s+(rm|prune))\b`), 'docker prune'],
  [new RegExp(String.raw`^(docker|podman)(-compose|${OPTIONS}\s+compose)${OPTIONS}\s+down\b.*\s(-v|--volumes)\b`), 'docker compose down -v'],
  [new RegExp(String.raw`^aws${OPTIONS}\s+s3${OPTIONS}\s+(rb\b|rm\b(?!.*--dryrun).*--recursive|sync\b(?!.*--dryrun).*\s--delete\b)`), 'aws s3 delete'],
  [new RegExp(String.raw`^aws${OPTIONS}\s+[a-z][\w-]*\s+(delete|terminate)-[a-z-]+`), 'aws delete'],
  [new RegExp(String.raw`^gh${OPTIONS}\s+(repo|release|issue)\s+delete\b`), 'gh delete'],
  [new RegExp(String.raw`^gh${OPTIONS}\s+api\s(.*\s)?(-x|--method)[\s=]*delete\b`), 'gh api DELETE'],
  [/^(gcloud|az)\b.*\sdelete\b/, 'gcloud delete'],
  [new RegExp(String.raw`^gcloud${OPTIONS}\s+(?:(?:alpha|beta)\s+)?storage${OPTIONS}\s+(rm\b.*(\s(-r|--recursive)\b|\*\*)|rsync\b.*\s--delete-unmatched)`), 'gcloud storage rm'],
  [/^npm\s+unpublish\b/, 'npm unpublish'],
  [/^rclone\b.*\s(purge|delete|rmdirs)\b(?!.*--dry-run)/, 'rclone purge'],
  [/^(terraform|tofu|terragrunt)\b.*\sstate\s+rm\b/, 'terraform state rm'],
  [/^prisma\s+(migrate\s+reset|db\s+push\b.*--force-reset)\b/, 'prisma reset'],
  [/\bmanage\.py\s+(flush|reset_db)\b/, 'manage.py flush'],
  [new RegExp(String.raw`^helm${OPTIONS}\s+(uninstall|delete)\b`), 'helm uninstall'],
];

// What a program loses for good and says so in its own subcommand: the program, its words without the options
// (see `said`), the rule and reason shown, and what else has to be on the line.
const REMOTE = ['remote-destroy', '원격 자원을 지운다'], DATA = ['sql-destroy', '데이터를 조건 없이 지운다'], GONE = ['irreversible', '되돌릴 수 없다'];
const withFlag = (flag) => (args) => args.some((a) => flag.test(a));
const LOSSES = [
  [/^cdk(tf)?$/, /^destroy\b/, REMOTE],
  [/^(oc|eksctl|sam)$/, /^delete\b/, REMOTE],
  [/^(serverless|sls)$/, /^remove\b/, REMOTE],
  [/^fly(ctl)?$/, /^((apps?|machines?|m|volumes?|vol|postgres|pg|mpg|redis) )?(destroy|delete|remove)\b/, REMOTE],
  [/^heroku$/, /^(apps:(destroy|delete)|addons:(destroy|remove)|pipelines:destroy|destroy|pg:reset)\b/, REMOTE],
  [/^doctl$/, /^([\w-]+ ){1,3}(delete|rm)\b/, REMOTE],
  [/^hcloud$/, /^[\w-]+ delete\b/, REMOTE],
  [/^wrangler$/, /^([\w:-]+ ){0,2}delete\b/, REMOTE, (args) => !args.includes('--local')],
  [/^turso$/, /^(db|group) destroy\b/, REMOTE],
  [/^supabase$/, /^(projects|branches|functions) delete\b/, REMOTE],
  // Without these the database that is emptied is the one on this machine.
  [/^supabase$/, /^db reset\b/, REMOTE, withFlag(/^--(linked|db-url)(=|$)/)],
  [/^firebase$/, /^(firestore:delete|database:remove|functions:delete|hosting:disable)\b/, REMOTE],
  [/^netlify$/, /^sites:delete\b/, REMOTE],
  // The `rm` of these takes names in the cloud, which look like files of the workspace.
  [/^(vercel|vc)$/, /^((projects?|domains?|blob|teams?) )?(rm|remove|del)\b/, REMOTE],
  [/^bq$/, /^rm\b/, REMOTE],
  [/^mc$/, /^rb\b/, REMOTE],
  [/^mc$/, /^rm\b/, REMOTE, withFlag(/^(-[a-z]*r[a-z]*|--recursive)$/)],
  [/^mc$/, /^mirror\b/, REMOTE, withFlag(/^--remove$/)],
  [/^gsutil$/, /^rsync\b/, REMOTE, (args) => {
    const flags = shortFlags(args.slice(args.indexOf('rsync')));
    return flags.includes('d') && !flags.includes('n');
  }],
  [/^pulumi$/, /^stack rm\b/, REMOTE],
  [/^glab$/, /^(repo|release|issue|mr) delete\b/, REMOTE],
  [/^prisma$/, /^(migrate reset|db push)\b/, DATA, (args) => !args.includes('push') || args.includes('--force-reset')],
  [/^(rails|rake)$/, /(^| )db:(drop|reset|purge|migrate:reset)\b/, DATA],
  [/^artisan$/, /^(migrate:(fresh|refresh|reset)|db:wipe)\b/, DATA],
  [/^dotnet$/, /^ef database drop\b/, DATA],
  [/^sequelize(-cli)?$/, /^db:drop\b/, DATA],
  [/^typeorm(-ts-node-(commonjs|esm))?$/, /^schema:drop\b/, DATA],
  [/^mix$/, /^ecto\.(drop|reset)\b/, DATA],
  [/^vagrant$/, /^destroy\b/, GONE],
  [/^restic$/, /^forget\b/, GONE],
  [/^borg$/, /^(delete|prune)\b/, GONE],
  [/^tmutil$/, /^delete/, GONE],
  [/^userdel$/, /^/, GONE, withFlag(/^(-[a-z]*r[a-z]*|--remove)$/)],
  [/^deluser$/, /^/, GONE, withFlag(/^--remove-(home|all-files)$/)],
  [/^gpg2?$/, /^/, GONE, withFlag(/^--delete-secret(-and-public)?-keys?$/)],
  [/^defaults$/, /^delete\b/, GONE],
  [/^vssadmin$/, /^delete\b/, GONE],
  [/^wevtutil$/, /^(cl|clear-log)\b/, GONE],
  [/^clear-eventlog$/, /^/, GONE],
  [/^wmic$/, /^shadowcopy\b.*\bdelete\b/, GONE],
  [/^wbadmin$/, /^delete\b/, GONE],
  [/^remove-vm$/, /^/, GONE],
  [/^fsutil$/, /^file setzerodata\b/, GONE],
  [/^setx$/, /^path\b/, GONE, (args) => args[1] === ''],
  [/^unregister-scheduledtask$/, /^/, GONE, (args) => args.includes('*')],
  [/^wsl$/, /^/, GONE, withFlag(/^--unregister$/i)],
  [/^schtasks$/, /^/, GONE, (args) => args.includes('*') && args.some((a) => /^\/\/?delete$/i.test(a))],
  [/^(clear-recyclebin|remove-itemproperty|rp)$/, /^/, GONE],
];
// What only shows what would go. Behind `--`, or as the value of another option, it is a word like any other.
const DRY = /^--(?:dry-?run(?:=(?:true|client|server))?|help|pretend|fake)$/;
const TAKES_TEXT = /^--?(?:exclude|include|filter|tag|host|path|name|config|message|app|project)$/;
const showsOnly = (name, args) => args.slice(0, args.includes('--') ? args.indexOf('--') : args.length).some((a, i) => DRY.test(a) && !TAKES_TEXT.test(args[i - 1] ?? ''))
  || (/^(clear-recyclebin|remove-itemproperty|clear-content|clc|new-item|ni|copy-item|cpi)$/.test(name) && previews(args))
  || (/^(restic|borg|gpg2?|rclone)$/.test(name) && shortFlags(args).includes('n'));

// The first subcommand words of a call: without its options, and also without the word behind each option, which
// may be its value (`fly -a web apps destroy`, `fly --verbose apps destroy`).
const said = (args) => [plain(args), args.filter((a, i) => !a.startsWith('-') && !args[i - 1]?.startsWith('-'))]
  .map((list) => list.filter((a) => /^[A-Za-z][\w:.-]*$/.test(a)).slice(0, 5).join(' ').toLowerCase());

// The tool a runner is only a way to reach, with its own arguments: `pnpm prisma …`, `bundle exec rails …`,
// `python -m twine …`, `php artisan …`. null for anything else.
const RUNS_TOOLS = /^(npm|pnpm|yarn|bun|bundle|poetry|uv|uvx|pipx|pdm|hatch|rye)$/;
const TOOLS_BEHIND = [
  'prisma', 'cdk', 'cdktf', 'wrangler', 'vercel', 'firebase', 'supabase', 'netlify', 'turso', 'serverless', 'sls',
  'sequelize', 'sequelize-cli', 'typeorm', 'rails', 'rake', 'twine', 'jsr',
];
function toolBehind(name, args) {
  if (RUNS_TOOLS.test(name)) {
    const at = subcommandAt(args, TOOLS_BEHIND, /^(run|exec|tool|workspaces?|foreach)$/);
    return at === -1 ? null : [args[at], args.slice(at + 1)];
  }
  if (!isRunner(name)) return null;
  const first = args.findIndex((a) => !a.startsWith('-') || (a === '-m' && /^py/.test(name)));
  const at = args[first] === '-m' ? first + 1 : first;
  return args[at] === undefined ? null : [commandName(args[at]), args.slice(at + 1)];
}

// Text that may be a command line or hold one (an argument to a tool this guard does not know,
// code for an interpreter, input for a program that might run it). It is read three ways: as a
// command line, for command lines inside its string literals, and, in an `a=b` argument, for the
// part after each `=`. Only what such a reading finds counts; that it cannot be read does not. That it runs is a guess.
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
  return { ...guessed(result), command: lit(command) };
}

// A delete found behind something else: refused when it takes a root, shown to a person otherwise,
// because it may run in another place (a container, a remote host).
function wrapped(inner, command) {
  const fatal = inner.decision === 'deny' && ['delete-root', 'disk-format', 'device-write', 'fork-bomb', 'wrapped-delete'].includes(inner.rule);
  const found = verdict(fatal ? 'deny' : 'ask', 'wrapped-delete', `다른 명령에 싸인 삭제다: ${inner.reason}`, command);
  if (!fatal && inner.sure) found.sure = { rule: found.rule, reason: `다른 명령에 싸인 삭제다: ${inner.sure.reason}`, command: found.command, inner: inner.sure };
  return { ...found, inner };
}

// A switch of cmd as Git Bash has it typed: `//s` is `/s`, and `//S//Q` or `//S/Q` is `/S/Q`.
const cmdSwitch = (word) => (/^\/\/[A-Za-z?](?:\/\/?[A-Za-z?])+$/.test(word) ? word.replace(/\/\/+/g, '/') : word.replace(/^\/\/(?=[A-Za-z]{1,5}$)/, '/'));

// What stands behind the first word that could be a `-c` (`-cl`, `--command=`): more options may follow it.
function codeBehind(args, lower) {
  const glued = args.find((a) => a.startsWith('--command='));
  if (glued) return { text: glued.slice('--command='.length) };
  let at = lower.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a) || a === '--command');
  if (at === -1) return null;
  for (at += 1; /^[-+][A-Za-z-]/.test(args[at] ?? '');) at += /^[-+][oO]$/.test(args[at]) ? 2 : 1;
  return args[at] !== undefined ? { text: args[at], rest: args.slice(at + 1) } : null;
}

// The script text on a shell's own command line: { text }, { encoded: true }, or null for a script
// file or an interactive shell.
export function shellScript(name, args, lower = args.map(word => word.toLowerCase())) {
  if (name === 'cmd') {
    // Git Bash turns a word that starts with one `/` into a path, so there it is `cmd //c rd //s //q x`.
    const at = lower.findIndex((a) => /^\/\/?[ck]$/.test(a));
    if (at === -1 || args[at + 1] === undefined) return null;
    const words = args.slice(at + 1);
    return { text: (lower[at].startsWith('//') ? words.map(cmdSwitch) : words).join(' ') };
  }
  if (!POWERSHELLS.has(name)) {
    const call = shellCall(args, name);
    if (call.kind === 'code') return call.said === undefined ? null : { text: call.said, rest: call.rest };
    // A `-c` behind the script's name is the script's own. It is read all the same, with what fish runs first.
    const behind = codeBehind(args, lower), texts = [call.said, behind?.text].filter((text) => text !== undefined);
    return texts.length ? { text: texts.join('\n'), rest: behind?.rest } : null;
  }
  const { kind, at } = powershellCall(args);
  if (kind === 'encoded') return { encoded: true };
  return kind === 'words' || kind === 'command' && args[at] !== undefined && args[at] !== '-' ? { text: args.slice(at).join(' ') } : null;
}

// The options of pwsh 7 and of Windows PowerShell that take the next word: the name, the shortest start of it that
// counts, its other short name. A folder or a file (`free`) may hold spaces.
const PS_OPTIONS = [
  ['executionpolicy', 2, 'ep'], ['windowstyle', 1], ['inputformat', 3, 'if'], ['outputformat', 1, 'of'],
  ['workingdirectory', 2, 'wd', 'free'], ['configurationname', 3, null, 'free'], ['configurationfile', 14, null, 'free'], ['custompipename', 3, null, 'free'], ['settingsfile', 3, null, 'free'], ['psconsolefile', 1, null, 'free'],
];
const startOf = (name, full, least) => name.length >= least && full.startsWith(name);

// What PowerShell was called with: bare 'words', a 'command' or a 'file' from `at` on, an 'encoded' command, or
// null for none. Its own options end there: `./o.ps1 -c x` hands `-c` to the script. It takes `--c`, `/c` and a
// long dash for `-c`.
export function powershellCall(args) {
  for (let i = 0; i < args.length; i += 1) {
    const [, slash, word] = /^(?:--?|[\u2013-\u2015]|(\/))([a-z]+)$/i.exec(args[i]) ?? [], name = word?.toLowerCase() ?? '', next = args[i + 1] ?? '';
    if (args[i] === '-') break;
    if (['e', 'ec', 'ea'].includes(name) || startOf(name, 'encodedcommand', 2) || startOf(name, 'encodedarguments', 8)) return { kind: 'encoded', at: i + 1 };
    if (name === 'cwa' || name === 'commandwithargs' || startOf(name, 'command', 1)) return { kind: 'command', at: i + 1 };
    if (startOf(name, 'file', 1)) return { kind: 'file', at: i + 1 };
    const valued = PS_OPTIONS.find(([full, least, short]) => name === short || startOf(name, full, least));
    if (valued) {
      // A setting is one bare word (Bypass, Hidden). Text with spaces after it is the script.
      if (valued[3] || !/\s/.test(next)) i += 1;
    } else if (startOf(name, 'version', 1)) {
      // The version to run as in Windows PowerShell, a switch in pwsh.
      if (/^\d/.test(next)) i += 1;
    } else if (name === 'i' || name === 'in') {
      // -InputFormat in Windows PowerShell, -Interactive in pwsh.
      if (/^(?:text|xml|none)$/i.test(next)) i += 1;
    } else if (slash ? !/^(?:no[a-z]*|sta|mta|l|login|interactive|int[a-z]*|help|h)$/.test(name) : !/^[-\u2013-\u2015]/.test(args[i])) return { kind: 'words', at: i };
  }
  return { kind: null, at: args.length };
}

// How an interpreter was called: 'file' (a script file or a module, with only harmless flags before
// it), 'bare' (no script: it reads its program from stdin), or 'code' (anything else: code on the
// command line, or flags this guard does not know).
function interpreterCall(name, args) {
  const family = /^py/.test(name) ? 'python' : ['node', 'nodejs', 'bun'].includes(name) ? 'node' : name;
  if (args.length === 1 && (args[0] === '--version' || (name === 'py' && /^(--list(-paths)?|-0p?)$/.test(args[0])))) return 'file';
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith('-')) return STDIN_FILE.test(arg) ? 'bare' : name === 'deno' && arg === 'eval' ? 'code' : 'file';
    if (family === 'python' && arg === '-m') return args[i + 1] === undefined ? 'code' : 'file';
    if ((family === 'python' && (arg === '-W' || arg === '-X')) || (family === 'node' && NODE_VALUE_FLAGS.test(arg))) i += 1;
    else if (!SCRIPT_FLAGS[family]?.test(arg)) return 'code';
  }
  return 'bare';
}

// The commands of the pipe that ends at `end`, from its first on. A block or a group counts as one stage with all that is
// in it, so that `curl x; echo ok | sh` holds no download and `{ curl x; echo; } | sh` does.
const OPENS = new Set(['{', 'if', 'for', 'foreach', 'while', 'until', 'case', 'select']), CLOSES = new Set(['}', 'fi', 'done', 'esac']);
// Behind a group, a redirection stands alone: what it takes is the group's.
function pipeline(commands, end) {
  const nesting = ({ argv }) => {
    const heads = argv.slice(0, argv.findIndex((word) => !KEYWORDS.has(word) && !OPENS.has(word) && !CLOSES.has(word)) >>> 0);
    return heads.filter((word) => CLOSES.has(word)).length + (argv.length > heads.length && argv.at(-1) === '}' ? 1 : 0) - heads.filter((word) => OPENS.has(word)).length;
  };
  let at = end > 0 && !commands[end].argv.length && commands[end - 1].depth > commands[end].depth ? end - 1 : end;
  for (;;) {
    const { depth } = commands[at + 1] ?? commands[at];
    for (let open = nesting(commands[at]); at > 0 && (open > 0 || (commands[at].depth > depth && commands[at - 1].depth > depth)); open += nesting(commands[at])) at -= 1;
    if (at === 0 || commands[at].before !== '|') return commands.slice(at, end + 1);
    at -= 1;
  }
}

// Whether the download at `from` only prints beside the command at `to`, earlier in its group: it saves nothing and is
// piped nowhere, so `(curl localhost/health; cat a > b)` puts none of it in `b`.
function printsBeside(commands, from, to) {
  const { argv, redirs, subs } = commands[from], [head, ...args] = stripWrappers(argv), last = commands[to].argv;
  return from < to && last.length > 0 && !CLOSES.has(last[0]) && !CLOSES.has(last.at(-1)) && commands.slice(from + 1, to + 1).every(({ before }) => before !== '|')
    && DOWNLOADERS.has(commandName(head ?? '')) && !subs.length && !redirs.length && !downloads(commandName(head), args).length;
}

// Whether the text of a substitution downloads: `curl …`, `(New-Object Net.WebClient).DownloadString(…)`.
const downloadsText = (body) => /\.Download(?:String|Data)\w*\s*\(/i.test(body)
  || parseCommands(body).some(({ argv }) => DOWNLOADERS.has(commandName(stripWrappers(argv)[0] ?? '')));
// The text a call runs as code, as far as it is on the line: what `eval` and `-c` are handed, and the name of the file.
function codeOf(argv) {
  const [first = '', ...args] = argv, name = commandName(first);
  if (/^\[(?:[\w.]+\.)?scriptblock\]::create/i.test(first)) return first.replace(/^[^:]*::create\(*/i, '');
  if (name === '.' || name === 'source') return args.some((arg) => /^\[/.test(arg)) ? codeOf(args) : args[0] ?? '';
  if (EVALS.has(name)) return args.filter((arg) => !/^-[A-Za-z]/.test(arg)).join(' ');
  if (SHELLS.has(name) || POWERSHELLS.has(name)) return shellScript(name, args)?.text ?? args.find((arg) => !arg.startsWith('-')) ?? '';
  // `python3 -c "$(…)"`, `node <(…)`: the first word that is no option.
  return isRunner(name) ? args.find((arg) => !arg.startsWith('-')) ?? '' : '';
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
    const call = SHELLS.has(name) ? shellCall(args, name) : null;
    const file = call ? (call.kind === 'file' ? args[call.at] : undefined) : args.find((a) => !a.startsWith('-') && !(name === 'cmd' && a.startsWith('/')));
    const fromFile = file !== undefined && !STDIN_FILE.test(file) && !lower.includes('-s') && !lower.some((a) => prefixOf(a, '-command'));
    // Whatever fish runs first, without code or a file it goes on to what comes in.
    if (call && (call.kind === 'stdin' || (call.kind === 'file' && STDIN_FILE.test(file)))) return 'script';
    const script = shellScript(name, args, lower);
    // Behind Git Bash's `cmd //c`, words that name no program to read the input still count as a shell reading it.
    if (!script || (name === 'cmd' && !fromFile && lower.some((a) => /^\/\/[ck]$/.test(a)))) return fromFile ? 'data' : 'script';
    // `… | cmd /c "echo x & cmd"`, `… | bash -c 'true; sh'`: any command of the script may be the one that runs what
    // comes in.
    const roles = script.text === undefined ? [] : splitCommands(script.text).map((item) => stdinRole(stripWrappers(item.argv)));
    return ['script', 'code'].find((role) => roles.includes(role)) ?? 'data';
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

// Where a copy or a move writes, and what it takes: `-t DIR`, `--target-directory` and PowerShell's
// `-Destination` name the destination, otherwise the last word does that is no option's value.
const destinationOf = (name, args) => destinationsOf(name, args)[0];
// One for each way the options can be read.
const destinationsOf = (name, args) => copyReadings(name, args).map((reading) => destinationIn(reading, args));
function destinationIn({ into, words }, args) {
  const at = args.findIndex((a) => /^-dest\w*(?::|$)/i.test(a));
  if (into === undefined && at === -1) return { dest: words.length > 1 ? words.at(-1) : undefined, sources: words.slice(0, -1) };
  const dest = into ?? (/^[^:]+:([\s\S]+)$/.exec(args[at])?.[1] ?? args[at + 1]);
  return { dest, sources: words.filter((a) => a !== dest) };
}

// Programs of PowerShell that write the file they are given.
const CONTENT_WRITERS = new Set(['out-file', 'export-clixml', ...aliased('set-content', 'add-content', 'clear-content', 'tee-object', 'export-csv')]);
// A switch of cmd's copy tools; Git Bash needs the second slash.
const COPY_SWITCH = /^\/\/?-?[A-Za-z]+(:.*)?$/;
// robocopy's `/L` only lists. Right behind `/XF` or `/XD` it may be the name of what is left out. Where a switch is written
// `//MIR` for Git Bash, a lone `/L` there is a path Git Bash makes of it, and only `//L` lists.
const UNC_SHARE = /^\/\/[\w.-]+[/\\][^/\\]/;
const listsOnly = (args) => {
  const bash = args.some((a) => /^\/\/[A-Za-z]/.test(a) && !UNC_SHARE.test(a));
  return args.some((a, i) => (bash ? /^\/\/l$/i : /^\/\/?l$/i).test(a) && !/^\/\/?x[fd]$/i.test(args[i - 1] ?? ''));
};
function robocopyListing(args) {
  const switches = args.filter((a) => a.startsWith('/') && !UNC_SHARE.test(a));
  return args.length - switches.length === 2 && switches.some((a) => /^\/l$/i.test(a))
    && switches.every((a) => /^\/(l|e|s|mir|purge|nfl|ndl|njh|njs|np|fp|v|xo|r:\d+|w:\d+|mt(:\d+)?)$/i.test(a));
}
// The files a command writes by name, and the sources that land in it when the name is a folder.
function fileWrites(name, args) {
  // `-n` of `ln` is about links; `-Destination` and `-ErrorAction` have an `n` in them and are not made of cp's letters.
  const kept = /^(cp|mv)$/.test(name) && (args.some((a) => /^-[abdfgilprstuvxHLPRTS]*n[abdfgilnprstuvxHLPRTS]*$/.test(a)) || args.includes('--no-clobber'));
  if (isCmdlet(name, 'copy-item', 'move-item') || name === 'install' || (name === 'ln' && (/f/.test(shortFlags(args)) || args.includes('--force')))) {
    // `-ErrorAction Stop` and cmd's `/y` may stand behind the destination: read with them and without.
    const bare = withoutValues(args).filter((a) => !(/^(copy|move)$/.test(name) && /^\/-?[A-Za-z]$/.test(a)));
    const ways = [...destinationsOf(name, args), ...destinationsOf(name, bare)].filter(({ dest }) => dest !== undefined);
    if (!ways.length || (kept && name !== 'install')) return null;
    // A move takes its sources away as well.
    return { files: [...new Set(ways.flatMap(({ dest, sources }) => (/^m/.test(name) ? [dest, ...sources] : [dest])))], sources: [...new Set(ways.flatMap(({ sources }) => sources))], spills: name === 'cp' };
  }
  if (name === 'xcopy' || name === 'robocopy') {
    // What a folder holds goes into the destination, not the folder itself.
    const [from, to] = args.filter((a) => !COPY_SWITCH.test(a));
    return to === undefined || listsOnly(args) ? null : { files: [to], sources: [from, `${from}/.`] };
  }
  if (isCmdlet(name, 'new-item')) {
    // `-Force` on a file that is there puts an empty one in its place.
    if (!args.some((a) => prefixOf(a.toLowerCase(), '-force', 3))) return null;
    const after = (flag) => args[args.findIndex((a) => flag.test(a)) + 1 || args.length];
    const path = after(/^-(literalpath|path)$/i) ?? plain(withoutValues(args, ['-name', '-itemtype', '-type', '-value', '-target']))[0], leaf = after(/^-name$/i);
    return { files: [leaf === undefined ? path : path === undefined ? leaf : `${path}/${leaf}`].filter(Boolean) };
  }
  if (name === 'rsync') {
    const { words } = copyWords(name, args), sources = words.slice(0, -1);
    return rsyncDry(args) ? null : { files: words.slice(-1), sources: args.includes('--ignore-existing') ? sources.filter((a) => !a.endsWith('/')) : sources, spills: true };
  }
  if (name === 'git') return gitWrites(args);
  if (name === 'sort') return { files: args.flatMap((a, i) => (a === '-o' || a === '--output' ? [args[i + 1] ?? ''] : /^(?:-o|--output=)(.+)$/.exec(a)?.[1] ?? [])) };
  if (/^(dos2unix|unix2dos|mac2unix|sponge)$/.test(name)) return { files: plain(args) };
  if (name === 'patch') return args.includes('--dry-run') ? null : { files: plain(args).slice(0, 1) };
  if (name === 'expand-archive') {
    const at = args.findIndex((a) => prefixOf(a.toLowerCase(), '-destinationpath', 2));
    return args.some((a) => prefixOf(a.toLowerCase(), '-force', 2)) ? { files: at === -1 ? plain(args).slice(1, 2) : args.slice(at + 1, at + 2), into: true } : null;
  }
  if (name === 'unzip' && /o/.test(shortFlags(args))) return { files: args.filter((a, i) => args[i - 1] === '-d'), into: true };
  if (TARS.test(name) && (/^-?[A-Za-z]*x/.test(args[0] ?? '') || args.some((a) => /^(--extract|--get|-[A-Za-z]*x[A-Za-z]*)$/.test(a)))) {
    if (args.some((a) => /^(-k|--keep-old-files|--skip-old-files)$/.test(a))) return null;
    return { files: args.flatMap((a, i) => (/^(-C|--directory)$/.test(args[i - 1] ?? '') ? [a] : /^--directory=(.+)$/.exec(a)?.[1] ?? [])), into: true };
  }
  if (name === 'scp') {
    // `host:path`; `C:/path` is on this machine.
    const host = /^(?![A-Za-z]:[\\/])[^/]+:/, { words } = copyWords(name, args);
    return { files: words.slice(-1).filter((a) => !host.test(a)), sources: words.slice(0, -1).map((a) => a.replace(host, '')) };
  }
  if (name === 'dd') return { files: args.filter((a) => a.startsWith('of=')).map((a) => a.slice(3)) };
  // The script of `sed -i` is among these words; it names no file that is there.
  if (name === 'tee' || name === 'truncate' || (name === 'sed' && args.some((a) => /^(-[A-Za-z]*i|--in-place)/.test(a)))) return { files: plain(args) };
  // curl also writes the head of the reply, its cookies and its own notes.
  if (DOWNLOADERS.has(name)) return { files: [...downloads(name, args), ...(name === 'curl' ? args.filter((a, i) => /^(-D|-c|--dump-header|--cookie-jar|--trace|--trace-ascii|--stderr|--etag-save)$/.test(args[i - 1] ?? '')) : [])] };
  // `-Force` puts what is in the archive over what is there.
  if (name === 'expand-archive' && args.some((a) => prefixOf(a.toLowerCase(), '-force', 3))) {
    const at = args.findIndex((a) => prefixOf(a.toLowerCase(), '-destinationpath', 3));
    return { files: at !== -1 ? args.slice(at + 1, at + 2) : plain(args).slice(1, 2), into: true };
  }
  if (CONTENT_WRITERS.has(name)) {
    const at = args.findIndex((a) => /^-(literalpath|filepath|path)$/i.test(a));
    const first = (words) => plain(words).slice(0, 1);
    return { files: at === -1 ? [...new Set([...first(args), ...first(withoutValues(args, PS_TEXT))])] : args.slice(at + 1, at + 2) };
  }
  return null;
}

const TARS = /^(gnu|bsd)?tar$/;
// The files `git checkout` and `git restore` put back over what is there: those after `--`, whole
// folders with them, and a word that is a file (without `--` it may be a branch). And the file `--output` names.
function gitWrites(args) {
  const at = args.findIndex((a, i) => !a.startsWith('-') && !['-C', '-c'].includes(args[i - 1]) && !GIT_VALUE_FLAGS.has(args[i - 1]));
  const sub = args[at], tail = args.slice(at + 1), dir = args.slice(0, at).lastIndexOf('-C');
  const from = (words) => (dir === -1 ? words : words.map((word) => (/^[\\/~]/.test(word) ? word : `${args[dir + 1]}/${word}`)));
  const named = gitOutput(sub, tail);
  if (named !== undefined) return { files: from([named]), into: sub === 'format-patch' };
  if (sub !== 'checkout' && sub !== 'restore') return null;
  if (sub === 'restore' && (tail.includes('--staged') || /S/.test(shortFlags(tail))) && !tail.includes('--worktree') && !/W/.test(shortFlags(tail))) return null;
  const split = tail.indexOf('--');
  const words = split === -1 ? plain(tail) : tail.slice(split + 1);
  return { files: from(words), into: split !== -1 || sub === 'restore' };
}
// The file a git subcommand writes what it shows to (`diff --output=F`, `archive -oF`), or the folder that
// `format-patch` fills, undefined without one. `-o` may stand behind other letters (`-vo F`).
const GIT_OUTPUT = { archive: /^(?:-[vl\d]*o|--outp(?:ut?)?(?:=|$))([\s\S]*)$/, 'format-patch': /^(?:-[nNkspqv\d]*o|--outp[a-z-]*(?:=|$))([\s\S]*)$/ };
export function gitOutput(sub, tail) {
  if (sub === 'bundle') return tail[0] === 'create' ? plain(tail.slice(1))[0] : undefined;
  const end = tail.indexOf('--');
  for (const [i, word] of (end === -1 ? tail : tail.slice(0, end)).entries()) {
    const named = (GIT_OUTPUT[sub] ?? /^--outp(?:ut?)?(?:=|$)([\s\S]*)$/).exec(word);
    if (named) return named[1] || tail[i + 1];
  }
  return undefined;
}

// Whether what `source` holds comes down on a file that is in `path` already: under its own name, as the
// names a pattern takes, or, for `dir/.` and the `dir/` of cp and rsync (`spills`), as the names inside it.
function landsOn(source, path, ctx, spills) {
  const text = lit(source), base = ctx.path.basename(text);
  if (ctx.exists(ctx.path.join(path, base)) === 'file') return true;
  const names = (dir) => (dir === null ? [] : ctx.list(dir).map((name) => [ctx.path.join(dir, name), name]));
  const taken = /[*?[]/.test(base) ? names(dirOf(text.slice(0, text.length - base.length) || '.', ctx)).filter(([, name]) => patternTakes(base, name, ctx))
    : base === '.' || spills && /[\\/]$/.test(text) ? names(dirOf(source, ctx)) : [[dirOf(source, ctx), base]];
  let left = 2000;
  const over = (from, to, depth) => {
    if ((left -= 1) < 0 || from === null) return false;
    const there = ctx.exists(to);
    if (there !== 'dir') return there === 'file';
    return depth < 8 && ctx.exists(from) === 'dir' && ctx.list(from).some((name) => over(ctx.path.join(from, name), ctx.path.join(to, name), depth + 1));
  };
  return taken.some(([from, name]) => over(from, ctx.path.join(path, name), 0));
}

// Writing over a file is routine, except where what it held cannot be made again or opens a door:
// an original in a protected folder, and the keys and hosts of `~/.ssh`. null when it is routine.
function judgeWrite({ files, sources = [], into = false, spills = false }, ctx, command) {
  for (const word of files.flatMap((file) => filledIn(file ?? '', ctx)).flatMap((file) => bothPlaces(file, ctx))) {
    const { kind, wild } = classifyTarget(word, ctx, true);
    const path = dirOf(wild ? word.replace(/[^\\/]*[*?[].*$/, '') || '.' : word, ctx);
    if (path === null) continue;
    // The folder itself, and what the links in it lead to.
    const ssh = ctx.path.join(ctx.home, '.ssh');
    if (under(path, ctx.full(ssh), ctx.path.sep) || ctx.links && ctx.list(ssh).some((name) => ctx.full(ctx.path.join(ssh, name)) === path)) {
      return verdict('ask', 'write-ssh', `로그인 열쇠 폴더(~/.ssh)의 파일을 바꾼다: ${lit(word)}`, command);
    }
    if (kind !== 'protected' && kind !== 'protected-root') continue;
    const there = ctx.exists(path);
    const lands = () => (into ? ctx.list(path).length > 0 : sources.some((source) => landsOn(source, path, ctx, spills)));
    if (there === 'file' || (there === 'dir' && (wild || lands()))) {
      return verdict('ask', 'overwrite-protected', `보호 폴더에 이미 있는 원본을 덮어쓰거나 고친다: ${lit(word)}`, command);
    }
  }
  return null;
}

// What a system command does that nothing puts back, or null. In text that only may be a command
// line (`lenient`), a sentence that starts with such a word is not one.
function irreversible(name, args, lower, lenient) {
  const flags = shortFlags(args);
  if (name === 'crontab' && (/r/.test(flags) || plain(args).at(-1) === '/dev/null')) return '예약 작업을 모두 지운다';
  if ((name === 'zfs' || name === 'zpool') && args[0] === 'destroy' && !/n/.test(flags)) return '저장소 풀이나 데이터세트를 지운다';
  if (/^(lv|vg|pv)remove$/.test(name) && !/t/.test(flags) && !lower.includes('--test')) return '디스크 볼륨을 지운다';
  // `--type luks2 luksFormat`: the value of an option may stand in front of what is done.
  if (name === 'mkswap' || (name === 'cryptsetup' && lower.some((a) => /^(luksformat|lukserase|erase|lukskillslot|luksremovekey|reencrypt)$/.test(a))) || (name === 'diskutil' && /^(quiet )?apfs (delete|erase)/.test(lower.join(' ')))) return '디스크 볼륨을 지운다';
  if (name === 'reg' && lower[0] === 'delete' && /^(hk|\\\\)/.test(lower[1] ?? '')) return '레지스트리를 지운다';
  if ((name === 'stop-computer' || name === 'restart-computer') && !previews(args)) return '컴퓨터를 끄거나 다시 켠다';
  if (name === 'systemctl' && /^(reboot|poweroff|halt|kexec)$/.test(plain(args)[0] ?? '')) return '컴퓨터를 끄거나 다시 켠다';
  if (/^(shutdown|reboot|halt|poweroff)$/.test(name) && !lower.some((a) => /^(-c|\/a|\/\?|-\?|--help|--version|--show)$/.test(a))) {
    const timed = (lenient ? args : args.slice(0, 1)).every((a) => /^([-/+].*|now|\d[\d:]*)$/.test(a));
    if (timed) return '컴퓨터를 끄거나 다시 켠다';
  }
  return null;
}

// Puts something where others get it and it cannot be taken back: a version in a package registry, a
// release, a repository made public. A plain `git push` is not one of these, and neither is a dry run.
const REGISTRY = { npm: 'publish', pnpm: 'publish', yarn: 'publish', bun: 'publish', lerna: 'publish', changeset: 'publish', cargo: 'publish', poetry: 'publish', uv: 'publish', flit: 'publish', hatch: 'publish', vsce: 'publish', ovsx: 'publish', gem: 'push', twine: 'upload' };
// The same for programs that say it in their first words.
const PUBLISHES = { deno: /^publish\b/, jsr: /^publish\b/, nuget: /^push\b/, choco: /^push\b/, dotnet: /^nuget push\b/, dart: /^pub publish\b/, flutter: /^pub publish\b/ };
const ON_THIS_MACHINE = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/i;
// A site put where its visitors see it. Without these words it is a draft or a preview of one.
const DEPLOYS = { vercel: /^(?:--prod(?:=true)?|--target=production)$/, vc: /^(?:--prod(?:=true)?|--target=production)$/, netlify: /^(?:--prod(?:=true)?|-p)$/, ntl: /^(?:--prod(?:=true)?|-p)$/, 'netlify-cli': /^(?:--prod(?:=true)?|-p)$/ };
// `publishToMavenLocal` stays on this machine.
const GRADLE_PUBLISHES = /(?:^|:)publish(?:Plugins|ToSonatype|ToMavenCentral|AndReleaseToMavenCentral|All\w*Repository)?$/;
function published(name, args) {
  if (args.some((a) => /^--(?:dry-run|help)$|^-h$/.test(a))) return null;
  const words = plain(args);
  if (Object.hasOwn(REGISTRY, name)) {
    // `npm run publish` is a script of the project; `yarn npm publish` and `pnpm --filter a publish` are not.
    const at = words.indexOf(REGISTRY[name]);
    // `cargo test publish` runs the tests of that name; `--filter test` and `workspace test` name a package.
    const [verb] = args.slice(0, args.indexOf(REGISTRY[name])).filter((a, i) => !a.startsWith('-') && !args[i - 1]?.startsWith('-'));
    return at >= 0 && !words.slice(0, at).some((w) => /^(?:run|run-script|exec|dlx|x|help|view|info|config|add|install)$/.test(w)) && !/^(?:t|tst|test|bench)$/.test(verb ?? '') ? `${name} ${REGISTRY[name]}` : null;
  }
  if (Object.hasOwn(PUBLISHES, name)) {
    const hit = said(args).map((text) => PUBLISHES[name].exec(text)).find(Boolean);
    // A feed that is a folder or a server on this machine.
    const feed = args.find((a, i) => /^(-s|--?source)$/i.test(args[i - 1] ?? '')) ?? '';
    const near = ON_THIS_MACHINE.test(feed) || /^(?:\.{0,2}[\\/]|[A-Za-z]:[\\/])/.test(feed);
    return hit && !near && !(/^(dart|flutter)$/.test(name) && args.includes('-n')) ? `${name} ${hit[0]}` : null;
  }
  if (name === 'firebase' || name === 'firebase-tools') return said(args).some((text) => /^deploy\b/.test(text)) ? 'firebase deploy' : null;
  if (name === 'wrangler') return said(args).some((text) => /^(?:(?:pages |versions )?deploy|publish)\b/.test(text)) ? 'wrangler deploy' : null;
  if (name === 'fly' || name === 'flyctl') return said(args).some((text) => /^deploy\b/.test(text)) && !args.includes('--build-only') ? 'fly deploy' : null;
  // `surge` alone puts up the folder it stands in.
  if (name === 'surge') return /^(?:login|logout|whoami|token|list|teardown|plan|card|help|certs|dns|files|rollback)$/.test(words[0] ?? '') || args.some((a) => /^(?:-V|--version)$/.test(a)) ? null : 'surge';
  if (Object.hasOwn(DEPLOYS, name)) {
    const live = args.some((a, i) => DEPLOYS[name].test(a) || a === 'production' && args[i - 1] === '--target');
    // `vercel build --prod` builds here; a first word that is no subcommand is the folder to put up.
    return live && !said(args).some((text) => /^(?:build|pull|env|link|dev|logs?|ls|list|inspect|login|whoami|domains|help|status|open|sites)\b/.test(text)) ? `${name} deploy --prod` : null;
  }
  if (/^publish-(module|script|psresource)$/.test(name)) return previews(args) ? null : name;
  if (/^gradlew?$/.test(name)) {
    return !args.includes('-m') && !words.includes('help') && args.some((a, i) => GRADLE_PUBLISHES.test(a) && !/^(-x|--exclude-task)$/.test(args[i - 1] ?? '')) ? `${name} publish` : null;
  }
  if (/^(docker|podman)(-compose)?$/.test(name)) {
    const at = subcommandAt(args, ['push'], /^(image|manifest|compose)$/);
    const images = at !== -1 ? plain(args.slice(at + 1)) : /^(build|buildx)$/.test(words[0] ?? '') && args.includes('--push') ? args.flatMap((a, i) => (/^(-t|--tag)$/.test(a) ? args[i + 1] ?? [] : /^(?:--tag=|-t=?)(.+)$/.exec(a)?.[1] ?? [])) : null;
    return images && !(images.length && images.every((image) => ON_THIS_MACHINE.test(image))) ? `${name} push` : null;
  }
  if (name !== 'gh' && name !== 'glab') return null;
  const pair = words.slice(0, 2).join(' '), has = (re) => args.some((a) => re.test(a));
  if (pair === 'release create' && !has(/^(?:--draft(?:=true)?|-d)$/)) return `${name} release create`;
  if (pair === 'repo create' && has(/^--public(?:=true)?$/)) return `${name} repo create --public`;
  if (pair === 'repo edit' && args.some((a, i) => a === '--visibility=public' || a === '--visibility' && args[i + 1] === 'public')) return `${name} repo edit --visibility public`;
  if (pair === 'release edit' && has(/^--draft=false$/)) return `${name} release edit --draft=false`;
  return pair === 'gist create' && has(/^(?:--public(?:=true)?|-p)$/) ? `${name} gist create --public` : null;
}

// The command line a call runs in a container that is already up (`docker exec web ls /`,
// `docker compose -f a.yml exec -T web …`, `kubectl exec pod -- …`), or null.
export function containerExec(name, args) {
  if (!/^(docker|podman|docker-compose|podman-compose|kubectl)$/.test(name)) return null;
  const at = args.indexOf('exec');
  if (at === -1 || !args.slice(0, at).every((word, i) => word.startsWith('-') || word === 'compose' || word === 'container' || args[i - 1]?.startsWith('-'))) return null;
  if (name === 'kubectl') {
    const split = args.indexOf('--', at);
    // A pod is on a cluster: a delete there is still shown.
    return split === -1 || args.slice(split).some((word) => /(^|[\s/;&|(])(rm|unlink|shred|rimraf|dd)(\s|$)/.test(word)) ? null : { argv: args.slice(split + 1), cwd: null };
  }
  let i = at + 1;
  let cwd = null;
  for (; args[i]?.startsWith('-'); i += 1) {
    const dir = /^(?:--workdir=|-w(?=.))([\s\S]+)$/.exec(args[i])?.[1] ?? (/^(-w|--workdir)$/.test(args[i]) ? args[i + 1] : undefined);
    if (dir !== undefined) cwd = dir;
    if (CONTAINER_VALUE_FLAGS.test(args[i])) i += 1;
  }
  return { argv: args.slice(i + 1), cwd };
}

// The command a call starts in a new container, in a pod or in the Linux beside Windows (`docker run --rm IMAGE rm x`,
// `docker compose run web …`, `kubectl exec POD -- …`, `wsl -d NAME …`), or null.
const RUN_SWITCH = /^(?:-[ditqPT]+|--(?:rm|init|privileged|read-only|detach|interactive|tty|publish-all|quiet|no-healthcheck|oom-kill-disable|no-deps|build|service-ports|use-aliases|remove-orphans|no-TTY|replace)|--[\w-]+=.*|-[A-Za-z][^\s].*)$/s;
function launched(name, args) {
  const past = (i, alone) => { while (args[i]?.startsWith('-') && args[i] !== '--') i += alone.test(args[i]) ? 1 : 2; return i; };
  if (name === 'wsl') {
    const at = args.findIndex((word, i) => !word.startsWith('-') && !/^(?:-[du]|--(?:distribution|distribution-id|user|cd|shell-type))$/.test(args[i - 1] ?? ''));
    return at === -1 ? null : args.slice(at);
  }
  if (name === 'kubectl') {
    const split = args.indexOf('--');
    return split !== -1 && args.slice(0, split).some((word) => word === 'exec' || word === 'run') ? args.slice(split + 1) : null;
  }
  if (!/^(?:docker|podman)(?:-compose)?$/.test(name)) return null;
  const at = args.findIndex((word) => word === 'run' || word === 'exec');
  if (at === -1 || !args.slice(0, at).every((word, i) => word.startsWith('-') || word === 'compose' || word === 'container' || args[i - 1]?.startsWith('-'))) return null;
  const image = past(at + 1, RUN_SWITCH), options = args.slice(at + 1, image);
  const entry = options.map((word, i) => /^--entrypoint=(.+)$/s.exec(word)?.[1] ?? (options[i - 1] === '--entrypoint' ? word : undefined)).find((word) => word !== undefined);
  return [...(entry === undefined ? [] : [entry]), ...args.slice(image + 1)];
}

// The rules inside a container: its own root, home and program folder, none of this disk's files.
function containerContext(ctx, cwd) {
  const start = cwd && posix.isAbsolute(cwd) ? cwd : CONTAINER_APPS[0];
  const base = makeContext({ cwd: start, workspaces: CONTAINER_APPS, home: '/root', temp: '/tmp', protect: ctx.protect, platform: 'linux' });
  return { ...ctx, ...base, tainted: ctx.tainted, vars: ctx.vars };
}

// The files a download puts on disk: named by a flag, or by the end of the address.
export function downloads(head, args) {
  // Shortened names of an option count as well (`--outpu`, `-OutF`).
  const flag = { curl: /^(-[A-Za-z]*o|--ou(t(p(ut?)?)?)?)$/, wget: /^(-[A-Za-z]*O|--output-document)$/ }[head] ?? /^-outf\w*$/i;
  const files = args.map((arg, i) => (flag.test(arg) ? args[i + 1] : /^--ou\w*(?:-document)?=(.+)$/.exec(arg)?.[1])).filter(Boolean);
  const byAddress = head === 'curl' ? args.some((arg) => /^(-[A-Za-z]*O|--remote-name)/.test(arg)) : head === 'wget' && !files.length;
  const named = byAddress ? [...files, ...plain(args).map((arg) => posix.basename(arg.replace(/[?#].*$/, ''))).filter(Boolean)] : files;
  // `-oi.sh`, `--output-dir DIR`, `-P DIR`: which of several counts is not worked out, so each name does.
  const glued = { curl: /^-[A-Za-z]*?o(.+)$/, wget: /^-[A-Za-z]*?O(.+)$/ }[head], folder = { curl: /^--output-dir(?:=(.+))?$/, wget: /^(?:-[A-Za-z]*?P|--directory-prefix=?)(.+)?$/ }[head];
  const more = glued ? args.map((arg) => (arg.startsWith('--') ? null : glued.exec(arg)?.[1])).filter(Boolean) : [];
  const dirs = folder ? args.map((arg, i) => { const m = folder.exec(arg); return m && (m[1] ?? args[i + 1]); }).filter(Boolean) : [];
  const all = [...named, ...more];
  return [...new Set([...all, ...dirs.flatMap((dir) => all.filter((file) => !posix.isAbsolute(file)).map((file) => posix.join(dir, file)))])];
}

// awk reaches outside its input three ways: system(), a pipe to or from a command, and `print >` to
// a file (`@` loads code or calls a function by name). A `|` or `>` inside a printed string is text;
// strings are left in when a regular expression holds a quote, because then they cannot be told
// apart here.
const awkReachesOut = (program) => /\bsystem\s*\(|@(include|load|namespace)\b|@\s*\w+\s*\(|\|&?\s*getline/.test(program)
  || /\bprintf?\b[^;}\n]*(>|(?<!\|)\|(?!\|))/.test(/\/[^/\n]*"[^/\n]*\//.test(program) ? program : program.replace(/"(?:[^"\\]|\\.)*"/g, '""'));

// Whether every `-delete` (or `-exec rm`) of a `find` stands behind a test that picks some files out.
// `! -name x` and a pattern of nothing but stars leave next to everything in; so do `-type f` and the
// other side of an `-o`. What is older than a date picks, said either way.
function findPicks(args, deletes) {
  const time = /^-([acm]time|[acm]min|newer\w*)$/;
  const named = /^-(i?name|i?path|i?wholename|i?regex)$/;
  let i = Math.max(0, args.findIndex((a) => /^[-!(]/.test(a)));
  let all = true;
  const either = (before, not) => {
    let every = true;
    do every = both(before, not) && every; while (/^(-o|-or|,)$/.test(args[i - 1] ?? '') && i < args.length);
    return every;
  };
  const both = (before, not) => {
    let picked = before, flip = false;
    for (; i < args.length; i += 1) {
      const word = args[i];
      if (/^(-o|-or|,)$/.test(word) || word === ')') { i += 1; break; }
      if (word === '!' || word === '-not') { flip = !flip; continue; }
      if (word === '(') {
        i += 1;
        const inner = either(picked, flip !== not);
        i -= 1;
        picked ||= inner;
      } else if (/^-(exec|execdir|ok|okdir)$/.test(word)) {
        const clause = [];
        for (i += 1; i < args.length && args[i] !== ';' && args[i] !== '+'; i += 1) clause.push(args[i]);
        if (deletes(clause) && !picked) all = false;
      } else if (word === '-delete') { if (!picked) all = false; }
      else if (time.test(word)) picked = true;
      else if (flip === not) picked ||= word === '-type' ? !/^[fd]/.test(args[i + 1] ?? '') : /^-(size|empty)$/.test(word) || named.test(word) && !/^[*.?\\/]+$/.test(args[i + 1] ?? '');
      flip = false;
    }
    return picked;
  };
  while (i < args.length) either(false, false);
  return all;
}

// What a `find` that deletes searches, and by which expression, for `ctx.unsaved` to look up on the disk.
// `deletes` says whether an `-exec` clause deletes what was found. Empty where that is not known.
function findTargets(args, deletes, ctx) {
  let at = 0;
  while (/^-(?:[HPEXdsx]+|O\d)$/.test(args[at] ?? '')) at += 1;
  const given = args.slice(at).filter((a) => a !== '--'), start = given.findIndex((a) => /^[-!(]/.test(a));
  if (start === -1) return [];
  const words = [];
  for (let i = start; i < given.length; i += 1) {
    if (!/^-exec(dir)?$/.test(given[i])) { words.push(lit(given[i])); continue; }
    const end = given.findIndex((a, k) => k > i && (a === ';' || a === '+')), clause = given.slice(i + 1, end === -1 ? undefined : end);
    if (!deletes(clause)) return [];
    const [program, ...flags] = stripWrappers(clause), name = commandName(program);
    words.push({ takes: /^(rmdir|rd)$/.test(name) ? 'none' : name === 'rimraf' || name !== 'truncate' && (/r/i.test(shortFlags(flags)) || flags.some((a) => prefixOf(a, '--recursive', 3))) ? 'tree' : 'file' });
    i = end === -1 ? given.length : end;
  }
  if (given.slice(start).some(dynamic)) return [];
  return (start ? given.slice(0, start) : ['.']).flatMap((root) => filledIn(root, ctx)).flatMap((root) => {
    const { path, wild } = classifyTarget(root, ctx);
    return path && !wild ? [{ path, as: lit(root), words }] : [];
  });
}

// The files an archiver removes when they are in the archive (`tar --remove-files`, `zip -m`, `7z -sdel`).
function packedAway(name, args) {
  // zip takes any unambiguous start of a long option.
  if (name === 'zip' && (/m/.test(shortFlags(args)) || args.some((a) => a.length > 3 && '--move'.startsWith(a)))) {
    const words = [];
    for (let i = 0; i < args.length; i += 1) {
      // The patterns after `-x` and `-i` go on to the next option or a lone `@`; they are no files to take.
      if (/^(-[xi]|--exclude|--include)$/.test(args[i])) { while (i + 1 < args.length && !/^(-.*|@)$/.test(args[i + 1])) i += 1; if (args[i + 1] === '@') i += 1; }
      else if (/^(-TT|-b|-t|-tt|-n|-P|-O|-s|--unzip-command|--temp-path|--out|--output-file|--password|--suffixes|--split-size)$/.test(args[i])) i += 1;
      else if (!args[i].startsWith('-')) words.push(args[i]);
    }
    return { files: words.slice(1), recursive: /r/i.test(shortFlags(args)) || args.includes('--recurse-paths') };
  }
  if (/^7z[arz]?$/.test(name) && args.includes('-sdel')) return { files: plain(args).slice(2), recursive: true };
  if (!TARS.test(name) || !args.includes('--remove-files')) return null;
  const files = [];
  let dir = '';
  const inside = (word) => (dir && !/^[\\/~]/.test(word) ? `${dir}/${word}` : word);
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i];
    if (/^(-C|--directory)$/.test(word)) dir = inside(args[(i += 1)] ?? '');
    else if (word.startsWith('--directory=')) dir = inside(word.slice(12));
    else if (/^(--file|--exclude|--exclude-from|--transform|--use-compress-program|--checkpoint-action|-X|-I)$/.test(word) || /^-[A-Za-z]*f$/.test(word) || i === 0 && /^[A-Za-z]*f[A-Za-z]*$/.test(word)) i += 1;
    else if (/^(-T|--files-from)/.test(word)) files.push(UNEXPANDED);
    else if (!word.startsWith('-') && !(i === 0 && /^[cruA][A-Za-z]*$/.test(word))) files.push(inside(word));
  }
  return { files, recursive: true };
}

// The originals and roots a move takes away, or null.
function judgeMove(sources, ctx, command) {
  // `mv .g* x` takes the history along.
  const kinds = sources.map((t) => classifyTarget(t, ctx)).flatMap(({ kind, takes }) => [kind, takes ?? kind]);
  if (kinds.includes('catastrophic')) return verdict('deny', 'move-root', '루트나 홈을 옮긴다', command);
  return kinds.some((kind) => ['vcs', 'protected', 'protected-root'].includes(kind))
    ? verdict('ask', 'move-protected', '저장소 이력이나 보호 폴더의 자료를 옮긴다', command) : null;
}

// What leaves this computer for a place that is not this computer: a file copied to another machine or a store, a request that
// carries one, a mail. Pushing a branch is everyday work on a repository and is not among them.
const THIS_COMPUTER = /^(?:\w+:\/\/)?(?:[^\s/@]*@)?(?:localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[?::1\]?|host\.docker\.internal|[\w.-]+\.(?:localhost|test))(?=[:/?]|$)/i;
const OTHER_MACHINE = /^(?:(?:scp|sftp|rsync):\/\/|(?:[^\s@/\\:]+@)?(?:[^\s/\\:]{2,}|\[[\da-f:]+\]):)/i;
const elsewhere = (word) => OTHER_MACHINE.test(word) && !THIS_COMPUTER.test(word) && !/^[\w-]*[\\/]/.test(word);
// What these copy and where to, without the options and their values. ssh's family has few options that take a value, and they
// are listed; the others have few that take none.
const COPY_VALUES = {
  scp: /^-[A-Za-z0-9]*[cDFiJloPSX]$/,
  rsync: /^(?:-[A-Za-z0-9]*[efBTM@]|--(?:exclude|include|exclude-from|include-from|files-from|filter|rsh|rsync-path|chmod|chown|usermap|groupmap|bwlimit|max-size|min-size|max-delete|max-alloc|timeout|contimeout|port|address|sockopts|password-file|log-file|log-file-format|out-format|compare-dest|copy-dest|link-dest|partial-dir|temp-dir|backup-dir|suffix|block-size|modify-window|compress-level|compress-choice|skip-compress|checksum-choice|checksum-seed|iconv|info|debug|stop-at|stop-after|remote-option|protocol|write-batch|only-write-batch|read-batch|outbuf|early-input))$/,
};
const COPY_SWITCHES = {
  aws: /^--(?:recursive|quiet|dryrun|delete|only-show-errors|force|follow-symlinks|size-only|exact-timestamps|force-glacier-transfer|ignore-glacier-warnings|debug|no-[\w-]+|cli-auto-prompt|validate-same-s3-paths)$/,
  gcloud: /^(?:-[rRqncenUu]+|--(?:recursive|recurse|quiet|continue-on-error|no-[\w-]+|gzip-local-all|gzip-in-flight-all|all-versions|preserve-[\w-]+|print-created-message|read-paths-from-stdin|skip-unsupported|checksums-only|delete-unmatched-destination-objects|dry-run|compress|plain|internal-ip|tunnel-through-iap|force-key-file-overwrite|strict-host-key-checking|user-output-enabled|log-http|ignore-symlinks|do-not-decompress|daisy-chain|exclude-managed-folders|include-managed-folders))$/,
  gsutil: /^(?:-[mqDdrRnPecpUuvACLZJIiS]+|--(?!(?:testexceptions)$)[\w-]+)$/,
  rclone: /^(?:-[PvqncuiMlLIkx]+|--(?:progress|dry-run|interactive|checksum|update|verbose|quiet|ignore-[\w-]+|size-only|fast-list|delete-(?:before|during|after|excluded|empty-src-dirs)|create-empty-src-dirs|no-[\w-]+|track-renames|stats-one-line(?:-date)?|immutable|inplace|metadata|use-(?!server-modtime-)[\w-]+|links|copy-links|skip-links|one-file-system|download|refresh-times|check-first|resync|resilient|recover|force|drive-(?:shared-with-me|trashed-only|acknowledge-abuse|skip-gdocs|allow-import-name-change)|s3-(?:no-[\w-]+|env-auth|force-path-style)))$/,
};
function operands(words, name) {
  const valued = COPY_VALUES[name], alone = COPY_SWITCHES[name], out = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (word === '--') return [...out, ...words.slice(i + 1)];
    if (word === '-' || !word.startsWith('-')) out.push(word);
    else if (valued ? valued.test(word) : !word.includes('=') && !alone.test(word) && !words[i + 1]?.startsWith('-')) i += 1;
  }
  return out;
}
// Whether a copy goes to a place that is `far`: the last of them, or the one at `at`. Where too few are left an option was taken
// for one with a value, and each word may be the place.
function goesTo(words, name, far, at = -1) {
  const left = operands(words, name);
  return left.length > (at === -1 ? 1 : at) ? far(left.at(at)) : words.some((word) => !word.startsWith('-') && far(word));
}
// What a command sends that stands on no line: a file or the output of another program, to a program that speaks to another computer.
const TALKS = /^(?:ssh|plink|nc|ncat|netcat|https?|xhs?)$/;
function handsOver({ argv, redirs, before }, feeds) {
  const [head, ...args] = stripWrappers(argv).map((word) => lit(word)), name = commandName(head ?? '');
  if (!TALKS.test(name) || args.some((word) => THIS_COMPUTER.test(word) || /^(?:http|xh)/.test(name) && /^:(?:\d|\/|$)/.test(word)) || /^n/.test(name) && args.some((word) => /^-[a-z]*[lz]/.test(word))) return null;
  // Words typed on the line are seen there, as with curl.
  const typed = before !== '|' || ['echo', 'printf', 'yes'].includes(commandName(stripWrappers(feeds?.argv ?? [])[0] ?? '')) && !feeds.subs.length;
  return !typed || redirs.some(({ op, target }) => op === '<' && target !== '/dev/null') ? name : null;
}
function sentOut(name, args, ctx) {
  const words = args.map((arg) => lit(arg)), has = (form) => words.some((word) => form.test(word));
  const addresses = words.filter((word) => /^\w+:\/\//.test(word)), near = addresses.length > 0 && addresses.every((word) => THIS_COMPUTER.test(word));
  switch (name) {
    // Words typed on the line are seen there; a file, a form with one in it or what another command hands over is not.
    case 'curl': {
      const to = words.filter((word, i) => /^\w+:\/\//.test(word) || !words[i - 1]?.startsWith('-') && (/^[\w-]+(?:\.[\w-]+)+(?:[:/]|$)/.test(word) || /^["']?[$%]/.test(word)));
      const sends = has(/^-[sSfLkvigN#]*T|^--upload-file|^--(?:data-urlencode|url-query)=[\w.-]*@/) || words.some((word, i) => /^--(?:data-urlencode|url-query)$/.test(words[i - 1] ?? '') && /^[\w.-]*@/.test(word)) || words.some((word, i) => /^(?:-[sSfLkvigN#]*[dF]|--(?:data(?:-\w+)*|json|form))$/.test(words[i - 1] ?? '') && /^@|=[@<]/.test(word)) || has(/^(?:-[sSfLkvigN#]*d@|-F\w+=[@<]|--(?:data(?:-\w+)*|json)=@|--form=\w+=[@<])/);
      return sends && to.length && !to.every((word) => THIS_COMPUTER.test(word)) ? 'curl' : null;
    }
    case 'wget': return !near && has(/^--(?:post|body)-file/) ? 'wget' : null;
    case 'invoke-webrequest': case 'invoke-restmethod': case 'iwr': case 'irm': return !near && has(/^-(?:inf\w*|form)$/i) ? name : null;
    case 'scp': case 'pscp': case 'rsync': return goesTo(words, name === 'rsync' ? name : 'scp', elsewhere) ? name : null;
    // What is typed into it is not known. Only `sftp host:/file here` says that it fetches.
    case 'sftp': case 'psftp': {
      const [from] = operands(words, 'scp');
      return from === undefined || THIS_COMPUTER.test(from) || /:.*[^/]$/.test(from.replace(/^sftp:\/\/[^/]*/, ':')) && !has(/^-[A-Za-z]*b/) ? null : name;
    }
    case 'rclone': {
      const at = words.findIndex((word) => /^(?:copy|copyto|move|moveto|sync|bisync|rcat)$/.test(word)), far = (word) => /^:?[\w .-]{2,}[:,]/.test(word);
      // `rclone ls sync` lists a folder of that name.
      if (at === -1 || operands(words.slice(0, at), name).length) return null;
      return goesTo(words.slice(at + 1), name, far, words[at] === 'rcat' ? 0 : 1) ? name : null;
    }
    case 'aws': case 'gsutil': case 'gcloud': {
      if (name === 'aws' && has(/^s3api$/)) return has(/^(?:put-object|upload-part)$/) ? 'aws s3api' : null;
      const at = words.findIndex((word) => /^(?:cp|mv|sync|rsync|scp)$/.test(word)), far = words[at] === 'scp' ? elsewhere : (word) => /^(?:s3|gs):\/\//.test(word);
      return at !== -1 && goesTo(words.slice(at + 1), name, far) ? name : null;
    }
    case 's3cmd': return has(/^(?:put|sync)$/) && goesTo(words, 'aws', (word) => /^s3:\/\//.test(word)) ? name : null;
    case 'az': return has(/^upload(?:-batch)?$/) ? name : null;
    case 'gh': case 'glab': return name === 'gh' && words[0] === 'gist' && words[1] === 'create' ? 'gh gist' : words[0] === 'release' && words[1] === 'upload' ? `${name} release upload` : null;
    // HTTPie and its like: `name@file`, `name=@file`, `@file`, behind the address. `:3000/x` is this computer.
    case 'http': case 'https': case 'xh': case 'xhs': {
      const given = words.filter((word) => !word.startsWith('-')), at = /^[A-Z]+$/.test(given[0] ?? '') ? 1 : 0, to = given[at] ?? '';
      return !/^:?(?:\/|:|\d)/.test(to) && !THIS_COMPUTER.test(to) && given.slice(at + 1).some((word) => /^[\w.[\]-]*(?::?=|:)?@./.test(word)) ? name : null;
    }
    // What is typed into it is not known; an address fetches.
    case 'ftp': return !words.length || near || words.every((word) => word.startsWith('-')) && !has(/^-s:/) || addresses.length && !has(/^-u/) || words.some((word) => THIS_COMPUTER.test(word)) ? null : name;
    case 'lftp': return !near && has(/\bm?put\b|\bmirror\b.*(?:\s-\w*R|--reverse)/) ? name : null;
    case 'ncftpput': return name;
    case 'croc': case 'wormhole': case 'wormhole-william': return words.some((word) => word === 'send' || word === 'tx' && name !== 'croc') ? `${name} send` : null;
    case 'azcopy': {
      const [verb, , to] = words.filter((word) => !word.startsWith('-'));
      return /^(?:copy|cp|sync|c|s)$/.test(verb ?? '') && /^https?:\/\//.test(to ?? '') && !THIS_COMPUTER.test(to) ? name : null;
    }
    // `store/bucket` is a place of its own there, `./x` a folder here, as is `out/` where it stands and what is copied does not.
    case 'mc': {
      const given = words.filter((word) => !word.startsWith('-')), to = given.at(-1) ?? '', at = (word) => ctx.exists(dirOf(word, ctx) ?? '');
      const fetched = () => at(to) === 'dir' && given.slice(1, -1).every((word) => at(word) === null);
      return /^(?:cp|mv|mirror|put)$/.test(given[0] ?? '') && given.length > 2 && /^[\w-]+\//.test(to) && !fetched() || given[0] === 'pipe' ? name : null;
    }
    case 'kubectl': case 'oc': {
      const given = words.filter((word) => !word.startsWith('-')), at = given.indexOf('cp');
      return at !== -1 && !given.slice(0, at).includes('exec') && /^[\w.-]{2,}(?:\/[\w.-]+)?:/.test(given.slice(at + 1)[1] ?? '') ? `${name} cp` : null;
    }
    case 'slack': return /^files? upload$/.test(words.slice(0, 2).join(' ')) ? name : null;
    case 'sendmail': case 'msmtp': case 'mail': case 'mailx': case 'mutt': return words.some((word) => /@/.test(word)) ? name : null;
    case 'send-mailmessage': return name;
    default: return null;
  }
}

// What a program known here by name publishes, moves, empties or deletes. It counts on top of what judgeNamed
// makes of the same words, so that knowing one more program never hides the delete that stands beside it.
function judgeLoss(name, args, ctx, command) {
  const found = [], words = said(args);
  const ask = (rule, reason) => found.push(verdict('ask', rule, reason, command));
  const out = published(name, args);
  if (out) ask('publish', `밖으로 공개한다: ${out}`);
  const dry = showsOnly(name, args);
  const sent = dry || args.some((arg) => /^(?:--dry-?run|-[a-z]*n[a-z]*)$/.test(lit(arg)) && name === 'rsync') ? null : sentOut(name, args, ctx);
  if (sent && !out) ask('send-out', `밖으로 내보낸다: ${sent}`);
  for (const [tool, verb, [rule, reason], when] of dry ? [] : LOSSES) {
    const hit = tool.test(name) && words.map((text) => verb.exec(text)).find(Boolean);
    if (hit && (!when || when(args))) ask(rule, `${reason} (${`${name} ${hit[0].trim()}`.trim()})`);
  }
  // `rclone sync` always deletes at the destination what the source lacks.
  if (name === 'rclone' && !dry && words.some((text) => /^sync\b/.test(text))) {
    const tail = args.slice(args.indexOf('sync') + 1);
    const dests = [plain(tail), tail.filter((a, i) => !a.startsWith('-') && !tail[i - 1]?.startsWith('-'))].map(([, to]) => to).filter(Boolean);
    if (dests.some((to) => /^(?:[^\\/:]{2,}|:[^\\/:]+):/.test(to))) ask(REMOTE[0], `${REMOTE[1]} (rclone sync)`);
    else found.push(judgeDelete(dests, true, ctx, command, { follow: true }));
  }
  if (isCmdlet(name, 'rename-item') || name === 'mi' || (name === 'rename' && ctx.win)) {
    // The last word is the new name, unless `-NewName` gives it.
    const paths = plain(withoutValues(args, ['-newname']));
    const given = args.some((a) => prefixOf(a.toLowerCase().split(':')[0], '-newname', 3));
    found.push(judgeMove(name === 'mi' ? destinationOf(name, args).sources : given ? paths : paths.slice(0, -1), ctx, command));
  }
  if (name === 'robocopy' && args.some((a) => /^\/\/?move?$/i.test(a)) && !listsOnly(args)) {
    found.push(judgeMove(args.filter((a) => !COPY_SWITCH.test(a)).slice(0, 1), ctx, command));
  }
  // A file emptied is as lost as a deleted one.
  if (!dry) {
    const copied = isCmdlet(name, 'copy-item') && name !== 'cp' ? plain(args).filter((a) => !/^\/-?[A-Za-z]$/.test(a)) : [];
    const emptied = isCmdlet(name, 'clear-content') ? fileWrites(name, args).files
      : isCmdlet(name, 'new-item') ? (fileWrites(name, args)?.files ?? []).filter((file) => ctx.exists(dirOf(file, ctx) ?? '') === 'file')
        : copied[0]?.toLowerCase() === 'nul' ? copied.slice(1, 2) : [];
    if (emptied.length) found.push(judgeDelete(emptied, false, ctx, command, { follow: true }));
    if (ctx.win && isCmdlet(name, 'clear-content') && args.some((a) => EACH_FILE.test(a))) found.push(unread('delete-unresolved', '비울 대상이 실행 때 정해진다', command));
  }
  if (name === 'exiftool') {
    if (args.some((a) => /^-delete_original!?$/.test(a)) || (args.some((a) => /^-overwrite_original/.test(a)) && args.some((a) => /^-[\w:*]+[-+]?=/.test(a)))) ask('irreversible', '되돌릴 수 없다: 사진 정보를 바꾸면서 원본을 남기지 않는다');
    // The test of `-if` is Perl.
    if (args.some((a, i) => /^-if\d*$/.test(args[i - 1] ?? '') && (DELETE_CALL.test(lit(a)) || /`|\b(?:qx|open|do|require)\b/.test(lit(a))))) ask('inline-code', '사진마다 실행하는 코드가 지우거나 다른 것을 실행한다');
  }
  const behind = toolBehind(name, args);
  if (behind) found.push(judgeLoss(...behind, ctx, command));
  return found.filter(Boolean).reduce(worst, ALLOW(command));
}

// A read-only mode belongs to a particular program. A splat could add other options.
function diskListing(name, args, ctx, trusted) {
  if (splatted(args)) return false;
  switch (name) {
    case 'diskpart':
      return ctx.win && trusted && args.length === 1 && args[0] === '/?';
    case 'wipefs':
      return args.every(literalName);
    case 'sgdisk':
      return args.length === 2 && args.some((a) => a === '-p' || a === '--print') && args.some(literalName);
    case 'fdisk':
    case 'sfdisk':
      if (args.some((a) => a === '-l' || a === '--list')) return true;
      return name === 'sfdisk' && (args.some((a) => /^(-d|-J|--dump|--json)$/.test(a))
        || (/^(-V|--verify)$/.test(args[0]) && args.slice(1).every(literalName)));
    case 'parted':
      return args.some((a) => a === '-l' || a === '--list' || a === 'print')
        && !args.some((a) => /^(mk\w+|rm|rescue|resizepart|name|set|toggle|disk_\w+)$/.test(a));
    default:
      return false;
  }
}

// Connection options precede the Redis verb. Never search past an unknown option
// or a value that could expand to several words.
function redisLookup(args) {
  let i = 0;
  while (i < args.length) {
    const option = args[i++];
    if (/^(?:--raw|--no-raw|--csv|--tls)$/.test(option)) continue;
    if (option === '-h' && /^[a-z0-9._-]+$/i.test(args[i] ?? '')) i++;
    else if ((option === '-p' || option === '-n') && /^\d+$/.test(args[i] ?? '')) i++;
    else return /^(get|mget|exists|ttl|pttl|type)$/i.test(option);
  }
  return false;
}

function judgeNamed(name, args, argv, ctx, depth, lenient, nameTrusted = true) {
  const command = argv.join(' ');
  // These do more than run SQL, so the rest of the line is judged as any program's.
  // The pattern a test runner picks tests by is a name; `yarn wrangler … -t "DROP TABLE x"` runs no tests.
  const testing = TEST_RUNNERS.test(name) && (!/^(npm|pnpm|yarn|bun)$/.test(name) || args.some((a) => /^(t|tst|test|run|run-script|jest|vitest|mocha|ava|playwright|cypress|test:.+)$/.test(a)));
  const pattern = (i) => testing && (NAME_PATTERN.test(args[i]) && args[i].includes('=') || NAME_PATTERN.test(args[i - 1] ?? '') && !args[i - 1].includes('='));
  const destroys = (arg, i) => !pattern(i) && sqlDestroys(lit(arg));
  if (SQL_TOOLS.test(name) && args.some(destroys)) {
    const rest = args.map((arg, i) => (destroys(arg, i) ? 'sql' : arg));
    return worst(verdict('ask', 'sql-destroy', '데이터를 조건 없이 지운다', command), judgeNamed(name, rest, [argv[0], ...rest], ctx, depth, lenient, nameTrusted));
  }
  const lower = args.map((a) => a.toLowerCase());
  const allow = (rule = 'none') => verdict('allow', rule, '', command);
  const cannotRead = (rule, reason) => (lenient ? allow() : unread(rule, reason, command));

  if (name === 'rm' || name === 'unlink' || name === 'shred') {
    if (splatted(args)) return unread('delete-unresolved', '지울 대상과 옵션이 변수 묶음에서 온다', command);
    // GNU tools take any unambiguous start of a long option: --rec is --recursive.
    const recursive = /[rR]/.test(shortFlags(args)) || lower.some((a) => a.length > 2 && '--recursive'.startsWith(a));
    const result = judgeDelete(plain(args), recursive, ctx, command, { whole: true, swept: recursive || args.some((a) => RM_FORCE.test(a) || PS_FORCE.test(a)) });
    if (ctx.win && args.some((a) => EACH_FILE.test(a))) return worst(unread('delete-unresolved', '지울 대상이 실행 때 정해진다', command), result);
    if (name === 'shred' && result.decision === 'allow') {
      return verdict('ask', 'shred', '복구할 수 없게 덮어쓴다', command);
    }
    return result;
  }
  if (WINDOWS_DELETERS.has(name)) {
    if (splatted(args)) return unread('delete-unresolved', '지울 대상과 옵션이 변수 묶음에서 온다', command);
    // cmd.exe reads `/s/q` as two switches. PowerShell lists several targets with commas and binds a
    // value to a parameter with a colon (`-Path:~`), which is not a word of its own.
    const bound = args.map((arg) => (/^-(?:path|literalpath)[:=](.+)$/i.exec(arg) ?? [])[1]).filter(Boolean);
    // `/s/q` is two switches, and so is Git Bash's `//s//q`.
    const wordsOf = (list) => list.flatMap((a) => (/^(\/\/?[A-Za-z?])+$/.test(a) ? a.match(/\/\/?[A-Za-z?]/g).map((one) => one.replace(/^\/\//, '/')) : [a]));
    const recursive = wordsOf(args).some((a) => a.toLowerCase() === '/s') || args.some(recurseFlag);
    // An empty folder, but PowerShell's `rmdir` takes a file as well.
    if (name === 'rmdir' && !recursive && !(ctx.win && plain(args).some((a) => ctx.exists(dirOf(a, ctx) ?? '') === 'file'))) return allow('rmdir');
    const targetsOf = (list) => [...bound, ...plain(wordsOf(list)).filter((a) => !/^\/[a-z?]$/i.test(a))].flatMap((a) => a.split(',')).filter(Boolean);
    // Read with the values of its parameters among the targets and without them: the stricter reading stands.
    const all = targetsOf(args), targets = targetsOf(withoutValues(args));
    // `… | ForEach-Object { Remove-Item $_ }`, `Remove-Item $files`
    const held = targets.map((a) => heldTarget(a, recursive, ctx));
    const files = targets.map((a, i) => held[i] ?? a);
    const deletion = { whole: true, swept: recursive || wordsOf(args).some((a) => PS_FORCE.test(a) || /^\/[qf]$/i.test(a)) };
    let judged = judgeDelete(all, recursive, ctx, command, deletion);
    if (files.length !== all.length || files.some((file, i) => file !== all[i])) judged = worst(judged, judgeDelete(files, recursive, ctx, command, deletion));
    const unknown = held.includes(null) || all.some((a) => /^\$(_|PSItem)(\.[\p{L}\w][^\\/.[\]]*)*$/iu.test(a));
    return unknown ? worst(unread('delete-unresolved', '지울 대상이 실행 때 정해진다', command), judged) : judged;
  }
  // `gci ~ | % Delete`, `… | ForEach-Object -MemberName Delete`
  if (isCmdlet(name, 'foreach-object') && args.some((a) => CALLS_DELETE.test(a.replace(/^-m\w*:/i, '')))) return cannotRead('delete-unresolved', '지울 대상이 파이프로 들어온다');
  if (name === 'rimraf' || name === 'del-cli') return judgeDelete(plain(args), true, ctx, command, { whole: true });
  if (name === 'rsync' && !rsyncDry(args) && lower.some((a) => /^--(del$|delete|remove-(source|sent)-files)/.test(a))) {
    // --delete empties the destination of what the source lacks; --remove-source-files empties the sources.
    const paths = copyWords(name, args).words;
    const targets = lower.some((a) => a.startsWith('--del')) ? paths.slice(-1) : [];
    if (lower.some((a) => /^--remove-(source|sent)-files$/.test(a))) targets.push(...paths.slice(0, -1));
    if (targets.some((target) => /^[^\\/:]{2,}:|^rsync:\/\//.test(target))) {
      return verdict('ask', 'remote-destroy', '원격 자원을 지운다', command);
    }
    // From a folder with nothing in it the destination is only emptied.
    const bare = targets.length === 1 && paths.length === 2 && ctx.disk && ctx.exists(dirOf(paths[0], ctx) ?? '') !== 'file' && !ctx.list(dirOf(paths[0], ctx) ?? '').length;
    return judgeDelete(targets, true, ctx, command, { follow: true, whole: bare });
  }
  // `/L` only lists, unless it is the name `/XF` or `/XD` leaves out.
  if (name === 'robocopy' && lower.some((a) => /^\/\/?(mir|purge)$/.test(a)) && !listsOnly(args)) {
    const paths = args.filter((a) => !COPY_SWITCH.test(a));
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
    // Whether the clause deletes or empties what was found, and nothing else.
    const direct = (given) => {
      const [program, ...rest] = stripWrappers(given), name = commandName(program ?? '');
      const words = name === 'truncate' ? rest.filter((a, i) => !a.startsWith('-') && !/^(-[A-Za-z]*s|--size|-r|--reference)$/.test(rest[i - 1] ?? '')) : DELETERS.has(name) ? plain(rest) : [''];
      return words.every((a) => a === '{}');
    };
    const partial = findPicks(args, direct);
    let result = allow('find');
    if (args.includes('-delete') || clauses.some(direct)) {
      result = judgeDelete(roots.length ? roots : ['.'], true, ctx, command, { partial });
      // `find -L DIR …`: options may stand before the folders.
      let at = 0;
      while (/^-(?:[HLPEXdsx]+|O\d|f)$/.test(args[at] ?? '')) at += 1;
      const rest = args.slice(at), end = rest.findIndex((a) => /^[-!(]/.test(a) && a !== '--');
      const led = (end === -1 ? rest : rest.slice(0, end)).filter((a) => a !== '--');
      if (at > 0 && led.length) result = worst(result, judgeDelete(led, true, ctx, command, { partial, follow: args.slice(0, at).some((a) => /[HL]/.test(a)) }));
      if (result.decision === 'allow') result = judgeLost(findTargets(args, direct, ctx), ctx, command, true) ?? result;
    }
    for (const clause of clauses) {
      if (direct(clause) || depth >= DEPTH) continue;
      result = worst(result, judgeSimple(clause.map((a) => a.replaceAll('{}', UNEXPANDED)), ctx, depth + 1, lenient));
    }
    return result;
  }
  // `fd PATTERN DIR -X rm`: what it finds is handed over the same way.
  if (name === 'fd' || name === 'fdfind') {
    // `--exec=rm` and `-HX rm` are `--exec rm` and `-X rm`.
    const list = args.flatMap((a) => (/^--exec(-batch)?=/.test(a) ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a]));
    const at = list.findIndex((a) => /^(-[HIisgFaLlp0u1]*[xX]|--exec|--exec-batch)$/.test(a));
    if (at !== -1 && DELETERS.has(commandName(stripWrappers(list.slice(at + 1))[0] ?? ''))) {
      const words = list.slice(0, at).filter((a, i) => !a.startsWith('-') && !/^(-[tedEcjS]|--(type|extension|max-depth|min-depth|depth|exclude|color|threads|size))$/.test(list[i - 1] ?? ''));
      const found = judgeDelete(words.length > 1 ? words.slice(1) : ['.'], true, ctx, command, { partial: Boolean(words[0]) && !/^[.*^$]*$/.test(words[0]) || args.some((a) => /^(-e|--extension)/.test(a)) });
      // What stands after the program is deleted as well: `-X rm -rf ~`.
      const given = list.slice(at + 1), named = plain(stripWrappers(given).slice(1)).some((a) => !/^\{[./]{0,2}\}$/.test(a));
      return named && depth < DEPTH ? worst(found, judgeSimple(given.map((a) => a.replace(/\{[./]{0,2}\}/g, UNEXPANDED)), ctx, depth + 1, lenient)) : found;
    }
  }
  // `parallel` reads its input like xargs, unless the list stands on the line after `:::`.
  if (name === 'xargs' || (name === 'parallel' && !args.includes(':::'))) {
    let start = 0;
    let mark = name === 'parallel' && args.some((a) => a.includes('{}')) ? '{}' : null;
    while (start < args.length && args[start].startsWith('-')) {
      const flag = args[start];
      const valued = /^-[A-Za-z]$/.test(flag) && XARGS_VALUE_FLAGS.includes(flag[1]) || /^--(max-(args|procs|chars)|delimiter|arg-file|jobs|process-slot-var)$/.test(flag);
      if (/^-[IJ]/.test(flag)) mark = flag.length > 2 ? flag.slice(2) : args[start + 1];
      else if (/^(-i|--replace)/.test(flag)) mark = flag.split('=')[1] ?? '{}';
      start += valued ? 2 : 1;
    }
    // What arrives on stdin lands where the placeholder is, or after the last word.
    const sub = stripWrappers(mark ? args.slice(start).map((a) => a.replaceAll(mark, UNEXPANDED)) : [...args.slice(start), UNEXPANDED]);
    if (DELETERS.has(commandName(sub[0] ?? ''))) {
      const asked = unread('delete-unresolved', '지울 대상이 실행 때 정해진다', command);
      const named = plain(sub.slice(1)).filter((a) => !a.includes(UNEXPANDED));
      return named.length && depth < DEPTH ? worst(asked, judgeSimple([...sub.filter((a) => !a.includes(UNEXPANDED))], ctx, depth + 1, lenient)) : asked;
    }
    return depth < DEPTH && sub.length > 1 ? judgeSimple(sub, ctx, depth + 1, lenient) : allow('xargs');
  }
  if (name === 'git') {
    const judged = judgeGit(args, ctx, depth, lenient, command);
    // `"C:\\Program Files\\Git\\bin\\git.exe" reset --hard`: what may be another program is judged as one as well.
    if (nameTrusted) return judged ?? allow('git');
    if (judged && judged.decision !== 'allow') return worst(judged, judgeNamed('another git', args, argv, ctx, depth, lenient, false));
  }
  if (SQL_CLIENTS.test(name)) {
    let result = args.some((arg) => sqlDestroys(lit(arg))) ? verdict('ask', 'sql-destroy', '데이터를 조건 없이 지운다', command) : allow();
    if (depth >= DEPTH) return result;
    for (const arg of args) {
      for (const script of sqlShells(name, lit(arg))) result = worst(result, { ...assess(script, ctx, depth + 1, lenient), command: lit(command) });
      // The shell of MongoDB runs JavaScript, which starts programs from its string literals.
      if (name === 'mongosh' && /\s/.test(arg.trim())) result = worst(result, judgeCode(lit(arg), ctx, depth, command));
    }
    return result;
  }
  if (name === 'dropdb' && nameTrusted && args.length === 1 && /^(?:--help|--version|-V)$/.test(args[0])) return allow();
  // In a direct key lookup the remaining words name keys, not Redis commands.
  const redisFlush = name === 'redis-cli' && !(nameTrusted && redisLookup(args))
    && lower.some((a) => /^flush(all|db)$/.test(a));
  if (name === 'dropdb' || (name === 'mysqladmin' && lower.includes('drop')) || redisFlush) {
    return verdict('ask', 'sql-destroy', '데이터를 조건 없이 지운다', command);
  }
  const written = name === 'dd' ? args.filter((a) => a.startsWith('of=')).map((a) => a.slice(3))
    : name === 'tee' ? plain(args) : name === 'cp' ? destinationsOf(name, args).flatMap(({ dest }) => dest ?? []) : [];
  if (written.some((target) => (name === 'dd' ? /^\/dev\//.test(target) && !NO_FILE.test(target) : RAW_DEVICE.test(target)))) {
    return verdict('deny', 'device-write', '장치에 직접 쓴다', command);
  }
  // A file emptied, or overwritten by a block copy, is as lost as a deleted one. An image `dd` makes
  // in a protected folder is new unless something is there already (judgeWrite).
  const isNew = (target) => classifyTarget(target, ctx).kind === 'protected';
  const size = name === 'truncate' ? /(?:^|\s)(?:-s\s*|--size[=\s])(\d+)\w*(?:\s|$)/.exec(command)?.[1] : undefined;
  const emptied = name === 'dd' ? written.filter((target) => !isNew(target)) : name === 'cp' && plain(args)[0] === '/dev/null' ? written
    : size !== undefined ? plain(args).filter((a, i) => !/^\d+\w*$/.test(a) || i > 0) : [];
  if (emptied.length) return judgeDelete(emptied.filter((target) => !NO_FILE.test(target)), false, ctx, command, { follow: true });
  const lost = irreversible(name, args, lower, lenient);
  if (lost) return verdict('ask', 'irreversible', `되돌릴 수 없다: ${lost}`, command);
  if ((DISK_TOOLS.test(name) && !diskListing(name, args, ctx, nameTrusted)) || (name === 'diskutil' && /^(erase|partition|zero|secureerase|reformat)/.test(lower[lower[0] === 'quiet' ? 1 : 0] ?? ''))
    || (name === 'nvme' && /^(format|sanitize|delete-ns|write-zeroes|dsm)$/.test(args[0] ?? '')) || (name === 'format' && args.some((a, i) => /^[a-z]:$/i.test(a) && args.slice(0, i).every((b) => b.startsWith('/'))))) {
    return verdict('deny', 'disk-format', '디스크를 지우거나 다시 나눈다', command);
  }
  if (name === 'cipher' && lower.some((a) => a.startsWith('/w'))) {
    return verdict('ask', 'shred', '복구할 수 없게 덮어쓴다', command);
  }
  if ((name === 'takeown' || name === 'icacls') && lower.some((a) => a === '/r' || a === '/t')) {
    // /T walks the tree; with only display modifiers icacls prints each ACL unchanged.
    if (name === 'icacls' && ctx.win && nameTrusted && literalName(args[0]) && !args[0].startsWith('/') && lower.slice(1).every((a) => /^\/[tclq]$/.test(a))) return allow();
    const paths = args.filter((a) => !/^\/[A-Za-z]+(:.*)?$/.test(a));
    if (paths.some((t) => classifyTarget(t, ctx).kind === 'catastrophic')) {
      return verdict('deny', 'recursive-perms', '루트나 홈 전체의 권한을 바꾼다', command);
    }
  }
  if (name === 'chmod' || name === 'chown') {
    const deep = /R/.test(shortFlags(args)) || args.some((a) => prefixOf(a, '--recursive', 5));
    // `-w` and `--reference=x` stand for the mode or the owner; otherwise it is the first plain word.
    const said = args.some((a) => /^-[rwxXst]+$/.test(a) || /^--reference(=|$)/.test(a));
    const kinds = deep ? plain(args).slice(said ? 0 : 1).map((t) => classifyTarget(t, ctx).kind) : [];
    if (kinds.includes('catastrophic')) {
      return verdict('deny', 'recursive-perms', '루트나 홈 전체의 권한을 바꾼다', command);
    }
    if (kinds.includes('outside')) {
      return verdict('ask', 'recursive-perms', '작업 폴더 밖의 권한을 통째로 바꾼다', command);
    }
    return allow();
  }
  if (name === 'mv' || name === 'move' || name === 'move-item') return judgeMove(destinationOf(name, args).sources, ctx, command) ?? allow();

  // `trap 'rm -rf "$T"' EXIT` runs its text in this same shell, with the names the line has filled.
  if (name === 'trap') {
    const code = plain(args)[0];
    const inner = code && depth < DEPTH ? assess(lit(code), { ...ctx, sameShell: true }, depth + 1, true) : allow();
    return inner.decision === 'allow' ? allow() : wrapped(inner, command);
  }
  // Text handed to something that runs it.
  if (EVALS.has(name)) {
    const inner = args.length && depth < DEPTH ? assess(lit(args.join(' ')), ctx, depth + 1, true) : allow();
    return worst(cannotRead('opaque-command', '글을 명령으로 다시 읽어 실행한다'), { ...inner, command: lit(command) });
  }
  const shell = SHELLS.has(name) || POWERSHELLS.has(name) || name === 'cmd' || name === 'su';
  if (shell) {
    const script = shellScript(name, args, lower);
    if (script?.encoded) return cannotRead('opaque-command', '인코딩된 명령은 미리 읽을 수 없다');
    if (script) {
      // `cmd /c ""C:\\Program Files\\Git\\bin\\git.exe" reset --hard"`: cmd takes the outer quotes off and keeps the inner ones.
      // `gc a | % { cmd /c $_ }`: the whole script is what a name holds.
      if (ctx.win && /^\s*\$[\p{L}\w.:{}]+\s*$/u.test(script.text)) return cannotRead('opaque-command', '실행할 명령이 변수에서 온다');
      const said = lit(script.text), end = name === 'cmd' ? /\.(?:exe|com|cmd|bat)(?=\s|$)/i.exec(said) : null;
      const program = end && said.slice(0, end.index + end[0].length);
      const text = program && /^[A-Za-z]:[^"|&<>]*$/.test(program) && program.includes(' ') ? `"${program}"${said.slice(program.length)}` : said;
      const inner = assess(text, ctx, depth + 1, lenient);
      // `bash -c 'rm "$@"' _ FILE`: the words after the script are its `$0`, `$1`, ….
      const given = script.rest?.slice(1).map((word) => (/^[\w./~+-]+$/.test(word) ? word : `"${word}"`)) ?? [];
      const filled = given.length ? lit(script.text).replace(/"?\$(?:([@*])|\{?([1-9])\}?)"?/g, (all, every, n) => (every ? given.join(' ') : given[n - 1] ?? '')) : null;
      return { ...(filled ? worst(inner, assess(filled, ctx, depth + 1, lenient)) : inner), command: lit(command) };
    }
    return allow();
  }
  if (isRunner(name) && interpreterCall(name, args) === 'code') {
    let result = cannotRead('inline-code', '인터프리터에 넘긴 코드나 옵션은 미리 다 읽을 수 없다');
    if (result.rule === 'inline-code') result.program = name;
    for (const arg of args) {
      if (/\s/.test(arg.trim())) result = worst(result, judgeCode(lit(arg), ctx, depth, command));
    }
    return result;
  }
  if (name === 'sed') {
    const scripts = sedScripts(args);
    if (scripts?.some((script) => !scriptFits(script, ctx, sedIsPlain))) {
      return cannotRead('opaque-command', 'sed 스크립트가 명령을 실행하거나 파일을 쓸 수 있다');
    }
    return allow();
  }
  if (/^[gmn]?awk$/.test(name)) {
    const { programs, unknown } = awkProgram(args);
    if (unknown || programs?.some((text) => !scriptFits(text, ctx, (program) => !awkReachesOut(program)))) {
      return cannotRead('opaque-command', 'awk 프로그램이 명령을 실행하거나 파일을 쓸 수 있다');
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
    if (pattern.test(lit([name, ...args].join(' ')).toLowerCase())) {
      return verdict('ask', 'remote-destroy', `원격 자원을 지운다 (${label})`, command);
    }
  }
  if (depth >= DEPTH) return allow();
  // A reader, a tool with subcommands and `git` are trusted by name alone: when the name may point
  // at another program they are judged like any unknown program instead.
  if (nameTrusted && (READERS.has(name) || (ctx.win && WINDOWS_READERS.has(name)))) return allow();
  // A tool with subcommands: `docker rm` and `npm rm` are not deletes, and a commit message is prose.
  // Its quoted arguments are still read, unless the tool carries messages.
  const subcommand = nameTrusted && SUBCOMMAND_TOOLS.has(name) && subcommandAt(args[0] === 'container' ? args.slice(1) : args, RUNS_INSIDE[name] ?? []) === -1;
  if (subcommand && MESSAGE_TOOLS.has(name)) return allow();

  const box = nameTrusted ? containerExec(name, args) : null;
  if (box?.argv.length) {
    const inner = judgeSimple(box.argv, containerContext(ctx, box.cwd), depth + 1, true);
    return inner.decision === 'allow' ? allow() : wrapped(inner, command);
  }

  // From here on the program is one this guard does not know.
  let inner = null;
  if (!subcommand) {
    // Aimed at a root with a delete verb or a delete flag: refused.
    if (DELETE_VERB.test(name) || lower.some((a) => DELETE_FLAG.test(a))) {
      const root = plain(args).find((target) => classifyTarget(target, ctx).kind === 'catastrophic');
      if (root) return verdict('deny', 'delete-root', `드라이브, 홈, 작업 폴더의 상위를 지운다: ${lit(root)}`, command);
    }
    // In front of a delete (a function, a container, a remote shell): the delete may sit there as
    // separate words (`ssh host rm -rf /x`) or inside one argument (`ssh host "rm -rf /x"`). A
    // database client in there (`docker exec db psql -c …`) is read the same way.
    let at = args.findIndex((a) => DELETERS.has(commandName(a)));
    if (at === -1) at = args.findIndex((a) => SQL_CLIENTS.test(commandName(a)));
    if (at === -1) at = args.findIndex((a, i) => /^(find|git|rsync|truncate)$/.test(commandName(a)) || DISK_TOOLS.test(commandName(a)) && args.slice(i + 1).some((b) => /^\/dev\/|^[A-Za-z]:$|^\\\\[.?]\\/.test(lit(b))));
    // Whether this program runs those words is a guess.
    if (at !== -1) inner = guessed(judgeSimple(args.slice(at), ctx, depth + 1, true));
  }
  // A script file's own arguments are data for that script, and so is what `npm test -- …` passes on.
  // The pattern a test runner picks tests by (`-t "rm -rf"`) is a name.
  const passes = /^(npm|pnpm|yarn)$/.test(name) && /^(t|tst|test|run|run-script|start)$/.test(plain(args)[0] ?? '') ? args.indexOf('--') : -1;
  const names = (arg, i) => TEST_RUNNERS.test(name) && (NAME_PATTERN.test(args[i - 1] ?? '') && !args[i - 1].includes('=') || (NAME_PATTERN.test(arg) && arg.includes('=')));
  const texts = isRunner(name) ? [] : args.filter((arg, i) => /\s/.test(arg.trim()) && (passes === -1 || i < passes) && !names(arg, i));
  for (const text of texts) {
    if (inner && inner.decision !== 'allow') break;
    inner = judgeCode(lit(text), ctx, depth, command);
  }
  if (inner && inner.decision !== 'allow') {
    // These run the words they are handed. What that makes sure is read off the command itself.
    const run = nameTrusted && depth < DEPTH ? launched(name, args) : null;
    const { sure } = !run?.length ? {} : name !== 'wsl' ? judgeSimple(run, containerContext(ctx, null), depth + 1, true)
      : /\s/.test(run[0]) ? assess(lit(run.join(' ')), ctx, depth + 1, true) : judgeSimple(run, ctx, depth + 1, true);
    return wrapped({ ...inner, sure }, command);
  }
  if (subcommand) return allow();
  // Code on the command line of a program whose language is not read here.
  const codeLike = (text) => /[();{}`]/.test(text ?? '');
  const coded = args.some((arg, index) => (CODE_FLAG.test(arg) ? codeLike(args[index + 1]) : CODE_FLAG.test(arg.split('=')[0]) && codeLike(arg)));
  if (coded && !isRunner(name)) {
    if (!ctx.win || !nameTrusted || !CONTENT_WRITERS.has(name)) return cannotRead('inline-code', '모르는 프로그램에 코드를 넘긴다');
    // The `-Value` of `Set-Content` is text for a file, as long as the line does nothing else with that file (`onlyShows`).
    if (!lenient) { ctx.softened.kind ??= 'expression'; ctx.softened.value = true; }
  }
  // Handed the home folder or a root, whole or inside a piece of text: what the program does with
  // it is not known, so a person looks.
  const rooted = plain(args).map(lit).find((arg) => ['home', 'root'].includes(rootKind(arg, ctx)))
    ?? texts.map((text) => rootNamed(lit(text), ctx)).find((word) => word !== null);
  if (rooted !== undefined) {
    if (ctx.win && nameTrusted && name === 'robocopy' && args.every(literalName) && robocopyListing(args)) return allow();
    return verdict('ask', 'unknown-at-root', `모르는 명령에 홈이나 루트를 넘긴다: ${rooted}`, command);
  }
  return allow();
}

// The heads of a PowerShell expression: a name with its members, a member of one, a call that only works out a value.
const PS_HEAD = /^(?:\[[\w.]+\])?\$(\?|[\p{L}\w:]+(\.[\p{L}\w]+)*)\uE003?$/u;
const PS_MEMBER = /^(?:\[[\w.]+\]\$[\w:]+(\.[\p{L}\w]+)*|\$\w+(\.[\p{L}\w]+)+)$/u;
const PS_CALL = /^(?:\$\w+(?:\.[\p{L}\w]+)+|\[[\w.]+\]::\w+)\uE003(?:\.[\p{L}\w]+)*$/u;
// Whether a value that is known only at run time does no more in this command than be shown, compared or kept.
function showsValue({ argv: words, invoked, redirs }, ctx, each) {
  if (invoked || redirs.some(({ target }) => target.includes(UNEXPANDED)) || fillsDrives({ argv: words, redirs }).length) return false;
  let argv = words;
  while (argv.length && KEYWORDS.has(argv[0])) argv = argv.slice(1);
  if (each) argv = argv.slice(2);
  if (/^\$[\p{L}\w:]+$/u.test(argv[0] ?? '') && /^[-+]?=$/.test(argv[1] ?? '')) argv = argv.slice(2);
  else if (/^\$[\p{L}\w:]+[-+]?=@?\uE003/u.test(argv[0] ?? '')) argv = [argv[0].slice(argv[0].indexOf('=') + 1), ...argv.slice(1)];
  const [head = '', next] = argv;
  if (head === ':') return argv.length < 3 || PS_COMPARES.test(argv[1]) || /^[-+*/%]$/.test(argv[2]) || PS_COMPARES.test(argv[2]);
  const goesOn = next === undefined || PS_COMPARES.test(next) || /^[-+*/%]$/.test(next);
  // `if exist a.txt (type a.txt) else (echo none)` is cmd's; the brackets hold commands, which are judged.
  if (/\s/.test(head)) return goesOn;
  if (/^-not$/i.test(head) || (words[0] === 'if' && (head === 'exist' || (head === 'not' && next === 'exist')))) return true;
  if (/^@?\uE003(?:\.[\p{L}\w]+\uE003?|\[-?[\d., -]+\])*$/u.test(head) || PS_HEAD.test(head) || PS_CALL.test(head)) return goesOn;
  if (!trustedWord(head, ctx)) return false;
  return PS_SHOWS.has(head.toLowerCase()) || (WRITES_TEXT.has(head.toLowerCase()) && writesTo(argv) !== null);
}

// Cmdlets that put text into a file.
const WRITES_TEXT = new Set([...CONTENT_WRITERS].filter((name) => !isCmdlet(name, 'clear-content')));
const CHANGING = /[$\uE003]/;
// The drive of PowerShell a word names a thing on: `alias:ls`, `Function::git`. null for a file.
const PS_DRIVE = /^["']?(?:[\w.]+\\)?(alias|function|env|variable):/i;
// Only at the head of an assignment does a `$` put something there. Elsewhere `$env:TEMP\a.txt` is what it holds.
const PS_DRIVE_NAME = /^(?:\[[\w.]+\])?\$\{?(alias|function|env|variable):/i;
const driveOf = (word, shape = PS_DRIVE) => shape.exec(lit(word ?? ''))?.[1].toLowerCase() ?? null;
// The cmdlets that put, copy or rename something there, or go there so that a bare name is one.
const FILLS_DRIVE = new Set([...CHANGE_DIR, 'out-file', ...aliased('set-item', 'new-item', 'copy-item', 'move-item', 'rename-item', 'set-content', 'add-content', 'tee-object')]);
// The drives a command puts a value on, whatever the way. What `alias:` and `function:` hold runs under the name it is given.
function fillsDrives({ argv: words, redirs }) {
  const [first = '', ...args] = stripWrappers(words), head = commandName(first);
  const named = args.map((arg) => arg.replace(/^-\w+:(?=.)/, ''));
  const list = redirs.filter(({ op }) => op.startsWith('>')).map(({ target }) => driveOf(target));
  if (/^(?:\[[\w.]+\])?\$/.test(first) && (first.includes('=') || /^[-+*/]?=/.test(args[0] ?? ''))) list.push(driveOf(first, PS_DRIVE_NAME));
  if (FILLS_DRIVE.has(head)) list.push(...named.flatMap((arg) => arg.split(',')).map((arg) => driveOf(arg)));
  if (head === 'new-psdrive') list.push(...named.map((arg) => (/^(?:alias|function)$/i.test(arg) ? arg.toLowerCase() : null)));
  return list.filter(Boolean);
}
// The file such a cmdlet writes, where every other word that changes at run time is the text for it. null otherwise.
function writesTo([head, ...args]) {
  const flag = (i) => (args[i - 1] ?? '').toLowerCase();
  const named = args.findIndex((a, i) => /^-(?:path|literalpath|filepath)$/.test(flag(i)));
  const words = args.map((a, i) => i).filter((i) => !args[i].startsWith('-') && !/^-(?:path|literalpath|filepath|value|inputobject|encoding|width|delimiter)$/.test(flag(i)));
  const at = named === -1 ? words[0] : named;
  // alias:, function: and the other drives of PowerShell hold what later words run, not files.
  if (at === undefined || CHANGING.test(args[at]) || /^[a-z][\w.\\]+:/i.test(args[at])) return null;
  const text = named === -1 && isCmdlet(head.toLowerCase(), 'set-content', 'add-content') && !args.some((a) => /^-(?:v|p|l)/i.test(a)) ? words[1] : undefined;
  return args.every((a, i) => !CHANGING.test(a) || i === text || /^-(?:value|inputobject)$/.test(flag(i))) ? lit(args[at]) : null;
}

// Whether the values a PowerShell line works out are only shown, compared or written down: nothing that takes one, by
// a name, a pipe or a block, does more, and no file made of one is used again. Every command of the line counts.
function onlyShows(line, ctx) {
  const files = [], others = [];
  let fetches = false;
  const walk = (text, deep) => {
    if (deep > DEPTH) return false;
    const { commands, runsValue } = lex(text, { slash: true, win: true, known: () => null });
    return !runsValue && commands.flatMap((item) => (withoutBrace(item))).every((item) => {
      if (!item.subs.every((body) => walk(body, deep + 1))) return false;
      let argv = item.closed === undefined ? item.argv : item.argv.slice(0, item.closed);
      if (item.argv.slice(argv.length).some((word) => CHANGING.test(word))) return false;
      while (argv.length && KEYWORDS.has(argv[0]) && argv[0] !== 'select') argv = argv.slice(1);
      if (fillsDrives({ argv, redirs: item.redirs }).length && (item.before === '|' || argv.slice(1).some((word) => CHANGING.test(word)) || CHANGING.test((argv[0] ?? '').split('=').slice(1).join('')))) return false;
      if (/^\$/.test(argv[0] ?? '') && argv[1] === 'in') argv = argv.slice(2);
      if (/^\$[^=.]*$/.test(argv[0] ?? '') && /^[-+]?=$/.test(argv[1] ?? '')) argv = argv.slice(2);
      else argv = [argv[0]?.replace(/^\$[\p{L}\w:]+[-+]?=/u, ''), ...argv.slice(1)].filter((word) => word);
      const taken = item.before === '|' || argv.slice(1).some((word) => CHANGING.test(word));
      for (const { op, target } of item.redirs) {
        if (op === '<') others.push(lit(target).toLowerCase());
        if (!op.startsWith('>') || /^&?\d+$/.test(target)) continue;
        if (CHANGING.test(target) || driveOf(target)) return false;
        files.push(target);
      }
      if (!argv.length) return true;
      const head = commandName(argv[0]), args = argv.slice(1);
      fetches ||= DOWNLOADERS.has(head) || /webclient|httpclient/i.test(argv.join(' '));
      const script = SHELLS.has(head) || POWERSHELLS.has(head) || head === 'cmd' ? shellScript(head, args) : null;
      if (script && (script.text === undefined || !walk(script.text, deep + 1))) return false;
      if (WRITES_TEXT.has(head) && trustedWord(argv[0], ctx)) {
        const file = writesTo(argv);
        if (file !== null) files.push(file);
        return file !== null || !taken;
      }
      // An expression: what it does was judged where it stands.
      if (CHANGING.test(argv[0]) || (/\s/.test(argv[0]) && !args.length) || /^-not$/i.test(head) || (item.argv[0] === 'if' && /^(?:exist|not)$/i.test(head))) return true;
      const shows = PS_SHOWS.has(head) && trustedWord(argv[0], ctx) && !(head === 'sort' && args.some((word) => /^[-/]o/i.test(word)));
      if (!shows && !(head === 'git' && /^(?:add|status|diff|log)$/.test(args[0]))) others.push(lit(argv.join(' ')).toLowerCase());
      return shows || !taken;
    });
  };
  if (!walk(line.replace(/`\r?\n/g, ' '), 0)) return false;
  if (fetches && files.length) return false;
  const rest = others.join('\n');
  return !files.some((file) => {
    const name = file.split(/[\\/]/).pop().replace(/\.\w+$/, '').toLowerCase();
    return name && rest.includes(name) && new RegExp(`(?<![\\p{L}\\w])${name.replace(/[-.*+?^${}()|[\]\\/]/g, (ch) => (ch === '-' ? '-' : `\\${ch}`))}(?![\\p{L}\\w])`, 'u').test(rest);
  });
}

// A file of the list a PowerShell block goes through: `$_`, `$f.FullName`.
const EACH_FILE = /^\$(?:(?:_|PSItem)(?:\.[\p{L}\w]+)*|[\p{L}\w]+\.(?:FullName|Name|PSPath))$/iu;
// The member `… | ForEach-Object Delete` calls on every file it is given.
const CALLS_DELETE = /^(delete|moveto)$/i;
// Whether the text gives the name a word starts with a value the way a POSIX shell does.
function filledBefore(word, ctx) {
  const name = /^[(!]*(?:\[[\w.]+\])?\$\{?(\w+)/.exec(word)?.[1];
  return name !== undefined && Boolean(ctx.filled?.().has(name));
}

function judgeSimple(argvRaw, ctx, depth, lenient) {
  const argv = stripWrappers(argvRaw);
  if (!argv.length) return verdict('allow', 'empty', '', '');
  const command = argv.join(' ');
  standing = ctx.cwd;
  if (argvRaw[0] === 'foreach' && CALLS_DELETE.test(argv[0]) && !lenient) return unread('delete-unresolved', '지울 대상이 파이프로 들어온다', command);
  // A "name" with a space in it is a command line someone quoted whole.
  if (/\s/.test(argv[0].trim())) {
    const inner = judgeCode(lit(command), ctx, depth, command);
    if (inner.decision !== 'allow') return wrapped(inner, command);
    // `"C:\\Program Files\\Git\\bin\\git.exe" reset --hard`: the program of that name, or another one called so.
    const tail = /[\\/]([\w.-]+)$/.exec(lit(argv[0]))?.[1];
    return tail === undefined || (argv.length === 1 && !/\.(exe|com|cmd|bat)$/i.test(tail)) ? inner : { ...judgeSimple([`./${tail}`, ...argv.slice(1)], ctx, depth, lenient), command: lit(command) };
  }
  if (dynamic(argv[0])) {
    // PowerShell's `$name = …`: whatever follows the `=` runs as a command and its output is kept.
    const glued = (ctx.win ? /^\$[\p{L}\w:{}]+\+?=([\s\S]*)$/u : /^\$[\w:{}]+\+?=([\s\S]*)$/).exec(argv[0]);
    const spaced = (ctx.win ? /^\$[\p{L}\w:{}]+$/u : /^\$[\w:{}]+$/).test(argv[0]) && (argv[1] === '=' || argv[1] === '+=');
    if (glued || spaced) {
      const value = glued ? [glued[1], ...argv.slice(1)].filter(Boolean) : argv.slice(2);
      const kept = value.length && !dynamic(value[0]) ? judgeSimple(value, ctx, depth, lenient) : verdict('allow', 'assignment', '', command);
      // `x=rm; $x = ~ -rf` is an assignment to PowerShell alone.
      return !lenient && spaced && filledBefore(argv[0], ctx) ? worst(unread('opaque-command', '실행할 명령 이름이 변수에서 온다', command), kept) : kept;
    }
    if (ctx.win && !ctx.called && !filledBefore(argv[0], ctx)) {
      // A value the rest of the line may use: `onlyShows` looks at what does.
      const settled = () => { if (!lenient) { ctx.softened.kind ??= 'expression'; ctx.softened.value = true; } return verdict('allow', 'expression', '', command); };
      const [first, ...rest] = argv.map((word) => word.replace(/^[(!]+(?=\$)|\)+$/g, '')).filter((word) => word !== '}');
      if (/^\$(\?|[\w:]+(\.\w+)*)$/.test(first) && (rest.length ? PLAIN_COMPARE.test(rest[0]) : PLAIN_VALUE.test(first))) return verdict('allow', 'expression', '', command);
      if (rest.length ? PS_HEAD.test(first) && comparesTo(first, rest[0], ctx.held?.().has(first.slice(1).toLowerCase())) || PS_MEMBER.test(first) && /^[-+*/%]$/.test(rest[0]) : PS_VALUE.test(first) || PS_CALL.test(first) || calledPure(first)) return settled();
      // A name shown whole: the folders every shell knows, and what the same line gave it as only PowerShell does.
      const [, name] = /^\$([\p{L}\w]+)$/u.exec(first) ?? [];
      if (name && !rest.length && (['HOME', 'PWD'].includes(name.toUpperCase()) && !ctx.tainted.has(name.toUpperCase()) || ctx.held?.().has(name.toLowerCase())) && !ctx.piped) return settled();
      // cmd knows no `foreach (` and no `for ($i = 0`; the other readings judge what stands behind the `in`.
      if (/^(?:foreach)?\(\$[\p{L}\w]+$/u.test(argv[0]) && argv[1] === 'in' && (argv[0][0] !== '(' || argvRaw.includes('foreach')) || argvRaw[0] === 'for' && /^\(\$\w+ ?= ?\w+$/.test(command)) return settled();
    }
    if (!lenient) return unread('opaque-command', '실행할 명령 이름이 변수에서 온다', command);
  }
  let result = null;
  const nameTrusted = trustedWord(argv[0], ctx);
  for (const [name, args] of nameReadings(argv)) {
    const next = judgeNamed(name, args, argv, ctx, depth, lenient, nameTrusted);
    result = result ? worst(result, next) : next;
    // What an archiver takes away comes on top of what its other options run (`--checkpoint-action=exec=…`).
    const packed = packedAway(name, args);
    if (packed?.files.length) result = worst(result, judgeDelete(packed.files, packed.recursive, ctx, command));
    // A line for another host is read there: none of this disk's folders, and no workspace to be inside of.
    const remote = depth < DEPTH ? remoteLine(name, args) : null;
    if (remote) {
      const inner = assess(lit(remote), { ...ctx, ...makeContext({ cwd: null, home: '/root', temp: '/tmp', protect: ctx.protect, platform: 'linux' }), tainted: ctx.tainted, vars: new Map() }, depth + 1, true);
      if (inner.decision !== 'allow') result = worst(result, wrapped(inner, command));
    }
    const writes = fileWrites(name, args);
    const wrote = writes && judgeWrite(writes, ctx, command);
    if (wrote) result = worst(result, wrote);
    result = worst(result, judgeLoss(name, args, ctx, command));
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
  // `psql <<SQL`, and the same client inside a container or on another host.
  if (role === 'scan' && sqlDestroys(text) && argv.some((word) => [SQL_CLIENTS, SQL_TOOLS].some((re) => re.test(commandName(word))))) {
    return verdict('ask', 'sql-destroy', '데이터를 조건 없이 지운다', command);
  }
  if (role === 'script') return { ...assess(text, ctx, depth + 1, lenient), command: lit(command) };
  const found = judgeCode(text, ctx, depth, command);
  if (role === 'code') {
    const cannot = lenient ? ALLOW(command) : unread('inline-code', '인터프리터에 넘긴 코드는 미리 다 읽을 수 없다', command);
    return worst(cannot, found);
  }
  if (found.decision !== 'allow') return wrapped(found, command);
  // Input for a program this guard does not know: when it names the home folder or a root, a person looks.
  const named = rootNamed(text, ctx);
  return named === null ? found
    : verdict('ask', 'unknown-at-root', `모르는 명령에 넘긴 글이 홈이나 루트를 가리킨다: ${named}`, command);
}

// The body of a `cat <<'TAG' … TAG` command line when that is all it is: a message written out
// verbatim. null for anything else. The tag is quoted, so the shell expands nothing in the body.
const MESSAGE_HEREDOC = /^\s*cat\s+(-\s+)?<<\s*(['"])([A-Za-z_]\w*)\2\s*\r?\n([\s\S]*?)\r?\n\3\s*$/;
const messageBody = (text) => MESSAGE_HEREDOC.exec(String(text ?? ''))?.[4] ?? null;

const posixDeletes = (text) => !/(?<![\w.-])(?:remove-item|ri|del|erase|rd|rmdir|unlink|shred)(?![\w.-])/i.test(text)
  && [...text.matchAll(/(?<![\w.-])rm(?:\.exe)?(?![\w.-])([^;|&\n]*)/gi)].every(([, rest]) => /^\s+-(?:[rR][fv]*f[fv]*|f[fv]*[rR][fv]*)(?=\s)/.test(rest));

// The `}` that ends a PowerShell block is no word of the command before it. What stands behind it, but for the options of
// the command the block is for (`Sort-Object { $_.Length } -Descending`), is still read with it as well.
function withoutBrace(item, next = true) {
  if (!item.closed) return [item];
  const inner = { ...item, argv: item.argv.slice(0, item.closed) }, tail = item.argv.slice(item.closed).filter((word) => word !== '}');
  return !tail.length || (dynamic(inner.argv.find((word) => !KEYWORDS.has(word)) ?? '') && tail.every((word) => /^-[A-Za-z]+$/.test(word))) ? [inner]
    // `if (…) { … } rd x`: behind the block of a statement stands the next one.
    : [inner, item.argv, ...(next ? [tail] : [])].map((argv, i) => (i ? { ...item, argv, closed: undefined, soft: [], subs: [], noted: [], redirs: [], before: ';' } : argv));
}

const MAKES_NOTHING = new Set(['echo', 'printf', 'set', 'export', 'date', 'ls', 'cat', 'true', ':', 'test', '[', '[[', 'pwd', 'whoami', 'sleep', 'if', 'then', 'fi', 'else', 'do', 'done', 'while']);
// `stayed`: a `cd` to a folder that is not there leaves the line where it was.
function assessText(text, ctx, depth, mode, lenient, stayed = false) {
  let result = ALLOW(text), reread = stayed || ctx.reread, made = false, back = null;
  if (!text.trim()) return result;
  if (depth > DEPTH) return lenient ? result : unread('opaque-command', '겹겹이 싸인 명령은 끝까지 읽지 않는다', text);
  if (FORK_BOMB.test(text)) return verdict('deny', 'fork-bomb', '프로세스를 무한히 늘린다', text);

  // A name the line gives to something else no longer prints what the program of that name prints;
  // `pwd` is the shell's own, whatever PATH says.
  const known = (body) => (ctx.defines.has(body.split(/\s/)[0]) || (ctx.pathChanged && !body.startsWith('pwd')) ? null : knownOutput(body));
  const read = lex(text, { ...mode, win: ctx.win, known }), { opaque } = read;
  const commands = ctx.win ? read.commands.flatMap((item) => withoutBrace(item, Boolean(mode.next))) : read.commands;
  // `"C:\\my folder\\"` closes its quote in PowerShell and cmd and not in a POSIX shell, which then runs none of the line.
  // With nothing else on it that opens or ends a quote, that is sure.
  if (ctx.win && !mode.slash && /[^\\]\\"(?=[\s;,|&)]|$)/.test(text) && !/['`#\n]|<<|\$\(/.test(text) && opaque.delete('quote') && !lenient) ctx.softened.kind ??= 'quote';
  if (!lenient) {
    // Brackets that open on one line and close on the next: no shell that ends the line there runs it.
    if (ctx.split) opaque.delete('quote');
    for (const kind of opaque) result = worst(result, unread('opaque-command', UNREAD[kind], text));
  }
  // What the text gives PowerShell names is looked up only when a delete asks for it.
  let names = null;
  const held = () => (names ??= heldNames(text));
  let given = null;
  const filled = () => (given ??= new Set([...text.matchAll(/(?<![\w$:.{-])(\w+)=/g)].map((match) => match[1])));
  // Files this line writes, with their text when it is known (null when it is not). A shell inside it runs them too.
  const written = ctx.written ?? new Map();
  const scopes = [{ ...ctx, called: false, written, cmd: Boolean(mode.cmd), vars: new Map(ctx.sameShell ? ctx.vars : []), sameShell: false, held, filled }];
  // Values the line itself gives a name, for the words after it (`D=dist; rm -rf "$D"`). Only what
  // holds on every way through the line counts: a plain value, given once, ahead of any branch,
  // loop or subshell. A nested shell starts with none. PowerShell and cmd spell this otherwise, and a
  // `$D` there may hold what an earlier line gave it. Only a line whose every delete is `rm -rf`, a
  // flag PowerShell's own `rm` refuses, is a POSIX shell's under any reading.
  let straight = (!ctx.win || posixDeletes(text)) && !/\bIFS\b|(^|[\s;&|])(source|\.)\s/.test(text);
  const settle = ({ argv, depth: nested, before }, next) => {
    const loop = argv[0] === 'for' && argv[2] === 'in' && argv.length > 3;
    const words = argv[0] === 'export' ? argv.slice(1) : argv;
    // A line that fills more names than this is not read for them: each one costs a search.
    if (scopes[0].vars.size >= BRACE_WORDS) straight = false;
    if (straight && !nested && ['', ';'].includes(before) && (loop || (words.every(assignment) && !['|', '&'].includes(next?.before)))) {
      const { cwd } = scopes[0];
      // `$(pwd)` is the folder at this point, whatever a later `cd` does.
      const value = (word) => (cwd ? word.replaceAll(HERE, () => cwd) : word);
      const given = loop ? [[argv[1], argv.slice(3).map(value)]] : words.slice(0, BRACE_WORDS).map((word) => [word.slice(0, word.indexOf('=')), [value(word.slice(word.indexOf('=') + 1))]]);
      for (const [name, values] of given) {
        // A name given twice is not settled, and neither kind is searched for again.
        const once = !scopes[0].vars.has(name) && /^[A-Za-z_]\w*$/.test(name)
          && [...text.matchAll(new RegExp(`(?<![\\w$./{:-])${name}(?![\\w./-])`, 'g'))].length === 1;
        const settled = once && values.every((item) => item && !/[$%\s\uE003-\uE005\uE007]/.test(item) && (!KNOWN_NAMES.includes(name) || item.startsWith(MADE)));
        scopes[0].vars.set(name, settled ? values : null);
      }
    }
    straight &&= !nested && !KEYWORDS.has(argv[0]) && argv[0] !== 'function';
  };
  let fetched = false;
  // The files and names this line fills from the net.
  const netFiles = new Set(), netNames = new Set();
  // What a cmdlet of PowerShell has put in such a file since, in place of the download.
  const rewritten = new Map();
  const pushed = [];
  // The folder left behind on each Windows drive: `D:` goes to that drive, `C:` comes back to it.
  const drives = new Map();
  const pathOf = (word, scope) => (scope.cwd && !dynamic(word) ? ctx.full(ctx.path.resolve(scope.cwd, lit(word))) : lit(word));
  // The path a word names a written file by: a shell of Windows finds `a.ps1` as `.\\a`, and node `a.js` as `a`.
  const wrote = (word, scope) => ['', ...(ctx.win ? ['.ps1', '.cmd', '.bat', '.js'] : [])].map((end) => pathOf(`${word}${end}`, scope)).find((path) => written.has(path));
  // Where a copy, a move or a new name takes a file: `[[from, to], …]`.
  const carried = (head, args) => {
    const words = withoutValues(args).filter((word) => !/^\/-?[A-Za-z]$/.test(word));
    if (isCmdlet(head, 'rename-item')) {
      const at = args.findIndex((word) => prefixOf(word.toLowerCase(), '-newname', 2)), [from, to] = plain(words).filter((word) => word !== args[at + 1] || at === -1);
      const name = at === -1 ? to : args[at + 1];
      return from === undefined || name === undefined ? [] : [[from, /[\\/]/.test(name) ? name : from.replace(/[^\\/]*$/, () => name)]];
    }
    if (!isCmdlet(head, 'copy-item', 'move-item')) return [];
    return destinationsOf(head, words).flatMap(({ dest, sources }) => (dest === undefined ? [] : sources.flatMap((from) => [[from, dest], [from, `${dest}/${from.split(/[\\/]/).pop()}`]])));
  };
  // What a file this line wrote may hold: text added to it, or put there by a command that may not have run, comes
  // behind what is in it. null where any of it is not known.
  const put = (word, scope, text, adds) => {
    const path = pathOf(word, scope), was = adds && written.has(path) ? written.get(path) : '';
    // Added to, a file written anew is no longer known by that one text: it counts as the download it was.
    if (rewritten.delete(path)) netFiles.add(path);
    if (!adds) netFiles.delete(path);
    written.set(path, text === null || was === null ? null : was ? `${was}\n${text}` : text);
  };
  // The text a cmdlet of PowerShell writes to a file: one string in the words of the call or before its pipe. null for
  // anything else, a list, a name, an option not known here or a second source among them.
  const textGiven = ([first, ...args], fed) => {
    const valued = isCmdlet(commandName(first), 'set-content', 'add-content'), words = [], given = [];
    let path = false;
    for (let i = 0; i < args.length; i += 1) {
      const [, flag, bound] = /^(-[A-Za-z]+)(?::([\s\S]+))?$/.exec(args[i]) ?? [];
      if (flag === undefined) { words.push(args[i]); continue; }
      if (/^-(?:force|nonewline|append)$/i.test(flag)) continue;
      const value = bound ?? args[(i += 1)];
      if (/^-(?:path|literalpath|filepath)$/i.test(flag)) path = true;
      else if (/^-(?:value|inputobject)$/i.test(flag)) given.push(value);
      else if (!/^-encoding$/i.test(flag)) return null;
    }
    if (!path) words.shift();
    if (valued) given.push(...words);
    if (fed) given.push(fed.before !== '|' && fed.closed === undefined && !fed.subs.length && !fed.redirs.length && (fed.argv.length === 1 ? /\s/.test(fed.argv[0]) : fed.argv.length === 2 && printed(fed) !== null) ? fed.argv.at(-1) : undefined);
    const [text] = given;
    return given.length !== 1 || text === undefined || dynamic(text) || text.includes(',') ? null : lit(text);
  };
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
    standing = scopes.at(-1).cwd;
    // In the reading where the `cd` did not run, the line goes on where it was.
    if (back && (back.branch ? commands[index - 1]?.argv[0] === 'fi' : [';', '||', '&'].includes(item.before))) {
      scopes[scopes.length - 1] = { ...scopes.at(-1), cwd: back.cwd };
      back = null;
    }
    const scope = scopes.at(-1);
    settle(item, commands[index + 1]);
    // `foreach ($f in Get-ChildItem *.txt)`: the words behind the `in` are a command, or a value.
    const each = ctx.win && item.argv[1] === 'in' && /^\$[\p{L}\w]+$/u.test(item.argv[0]) && commands[index - 1]?.argv.at(-1) === 'foreach' && item.depth > commands[index - 1].depth;
    if (!lenient && item.soft.length) {
      if (showsValue(item, scope, each)) { ctx.softened.kind ??= item.soft[0]; ctx.softened.value = true; }
      else for (const kind of item.soft) result = worst(result, unread('opaque-command', UNREAD[kind], text));
    }
    if (each && !lenient) { ctx.softened.kind ??= 'expression'; ctx.softened.value = true; }
    if (each) item.argv = /^(?:\$[\p{L}\w]+|@?\uE003)(?:\.[\p{L}\w]+)*$/u.test(item.argv[2] ?? '') ? [] : item.argv.slice(2);
    for (const inner of item.subs) result = worst(result, assess(inner, scope, depth + 1, lenient));
    for (const inner of item.noted) result = worst(result, assess(inner, scope, depth + 1, true));
    // `: > FILE`, `> FILE` and `cat /dev/null > FILE` print nothing: they only empty the file.
    // `type nul > FILE` and `$null > FILE` are cmd's and PowerShell's words for it.
    if (ctx.win && (fillsDrives(item).some((drive) => drive === 'alias' || drive === 'function' || item.before === '|')
      // `gi alias:ls | si -Value ri`
      || (item.before === '|' && FILLS_DRIVE.has(commandName(item.argv[0] ?? '')) && commands[index - 1]?.argv.some((word) => /^(?:alias|function)$/.test(driveOf(word) ?? ''))))) result = worst(result, verdict('ask', 'wrapper-definition', '명령 이름에 다른 명령을 넣는다', text));
    // The same in a block, behind a name given a value, and under `time`, `command` or `sudo`.
    const bare = item.argv.slice(item.argv.findIndex((word) => !KEYWORDS.has(word) && !assignment(word)) >>> 0);
    const typed = stripWrappers(bare).join(' ');
    const silent = bare.length ? /^(?::|true|cat \/dev\/null|printf(?: --)? *|echo -[eE]*n[eE]* *|\$null)$/.test(typed) || (ctx.win && /^(?:type nul|\$null)$/i.test(typed)) : !CLOSERS.has(item.argv.at(-1)) && !item.afterGroup && !item.subs.length;
    for (const { op, target, body, expands } of item.redirs) {
      if (op.startsWith('>') && RAW_DEVICE.test(target)) {
        result = worst(result, verdict('deny', 'device-write', '장치에 직접 쓴다', text));
      }
      if (silent && (['>', '>|'].includes(op) || ['>&', '&>'].includes(op) && !/^(\d+|-)$/.test(target)) && !NO_FILE.test(target)) result = worst(result, judgeDelete([target], false, scope, text, { follow: true }));
      if (op.startsWith('>') && !/^(&?\d+|-)$/.test(target)) result = worst(result, judgeWrite({ files: [target] }, scope, text) ?? result);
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
    if (ctx.win && argv.length === 1 && /^[A-Za-z]:$/.test(argv[0]) && scope.cwd) {
      const from = scope.cwd.slice(0, 2).toLowerCase(), to = argv[0].toLowerCase(), root = ctx.full(`${to}\\`);
      // Without such a drive the line goes on where it was, so both readings count, as for a `cd` below.
      const missing = to !== from && !drives.has(to) && !(ctx.disk && ctx.exists(root) === 'dir');
      if (missing && !reread) {
        reread = true;
        result = worst(result, assessText(text, { ...ctx, reread }, depth, mode, lenient, true));
      }
      if (!(missing && stayed)) {
        drives.set(from, scope.cwd);
        scopes[scopes.length - 1] = { ...scope, cwd: drives.get(to) ?? root };
      }
    }
    if (CHANGE_DIR.has(head)) {
      if (head.startsWith('push')) pushed.push(scope.cwd);
      const cwd = nextDir(argv.slice(1), scope);
      // `cd biuld; rm -rf *`: with no such folder the line goes on where it was. `&&` stops there, and a
      // folder an earlier command may have made is not known to be missing. This disk does not know the
      // folders of a host the line runs on, so both readings count.
      const later = commands.slice(index + 1), joined = later[0]?.before;
      // In a pipe or sent to the background the `cd` is another shell's.
      const apart = item.before === '|' || joined === '|' || joined === '&';
      const leaves = later.slice(0, 4).some((c) => ['exit', 'return'].includes(commandName(c.argv[0] ?? '')))
        || commands.slice(0, index).some(({ argv: [first, ...rest] }) => first === 'set' && rest.some((arg) => /^-[a-z]*e/.test(arg)));
      // `npm run build && cd dist; rm -rf *`: a `cd` that only runs when another command went well (or
      // badly) may not have run. What `&&` or `then` ties to it did not run either.
      const branch = ['then', 'else', 'elif'].includes(item.argv[0]);
      const steady = ({ argv: [first] }) => first === undefined || assignment(first) || CHANGE_DIR.has(commandName(first)) || ['mkdir', 'echo', 'printf', 'true', ':', 'set', 'export', 'umask'].includes(commandName(first));
      const chancy = cwd !== null && !leaves && (branch || item.before === '||' || item.before === '&&' && !commands.slice(0, index).every(steady))
        && later.some((c, k) => (branch ? later[k - 1]?.argv[0] === 'fi' : [';', '||', '&'].includes(c.before)));
      const missing = cwd !== null && (apart || ctx.disk && !made && later.some((c) => [';', '||', '&'].includes(c.before)) && !leaves && ctx.exists(cwd) !== 'dir');
      if ((missing || chancy) && !reread) {
        reread = true;
        result = worst(result, assessText(text, { ...ctx, reread }, depth, mode, lenient, true));
      }
      if (stayed && !missing && chancy && !back) back = { cwd: scope.cwd, branch };
      scopes[scopes.length - 1] = { ...scope, cwd: missing && stayed ? scope.cwd : cwd };
      return;
    }
    made ||= !argv.every(assignment) && !MAKES_NOTHING.has(head);
    if (head === 'popd' || head === 'pop-location') {
      if (pushed.length) scopes[scopes.length - 1] = { ...scope, cwd: pushed.pop() };
      return;
    }
    const here = { ...scope, called: item.invoked, piped: item.before === '|', ...(moved.length && { cwd: dirOf(moved.at(-1), scope) }) };
    result = worst(result, judgeSimple(item.argv, here, depth, lenient));
    standing = here.cwd;
    const handed = handsOver(item, commands[index - 1]);
    if (handed) result = worst(result, verdict('ask', 'send-out', `밖으로 내보낸다: ${handed}`, text));
    if (!lenient && result.decision !== 'deny' && !result.sure) result = worst(result, judgeOverwrite(commands, index, here, text) ?? result);
    if (!lenient) {
      const loads = item.subs.some(downloadsText) || item.noted.some(downloadsText);
      const [, name, more] = /^\$?([\p{L}_][\p{L}\w]*)(?:\+?=([\s\S]*))?$/u.exec(argv[0] ?? item.argv.find(assignment) ?? '') ?? [];
      if (name && (more !== undefined || argv[1] === '=') && (loads || DOWNLOADERS.has(commandName(more || argv[2] || '')))) netNames.add(name.toLowerCase());
      // Where a command stands in that code: `$(…)` of a download, or the name that holds it.
      const code = codeOf(argv).matchAll(/(?:^|[;|&{(\n])[\s&"']*(?:(\uE003)|\$\{?([\p{L}_][\p{L}\w]*))/gu);
      if ([...code].some(([, sub, held]) => (sub ? loads : netNames.has(held.toLowerCase())))) result = worst(result, unread('pipe-to-shell', '내려받은 내용을 바로 실행한다', text));
    }
    // `bash < <(curl …)`, `bash <<< "$(curl …)"`, `curl … > i.sh; bash < i.sh`
    if (result.decision === 'ask' && stdinRole(argv) === 'script' && item.redirs.some(({ op, target }) => (op === '<' || op === '<<<') && (target?.startsWith(UNEXPANDED) ? item.subs.some(downloadsText) : op === '<' && netFiles.has(pathOf(target, scope))))) {
      result = worst(result, unread('pipe-to-shell', '내려받은 내용을 바로 실행한다', text));
    }
    // A file this same line wrote and now runs: its text is the script when it is known.
    const self = /[\\/]/.test(argv[0] ?? '') && wrote(argv[0], scope) !== undefined;
    const runner = self ? ['sh', '-'] : [argv[0] ?? '', '-'];
    const file = self ? argv[0] : ['script', 'code'].includes(stdinRole(runner)) ? (POWERSHELLS.has(head) && argv.find((word) => /\.ps1$/i.test(word))) || plain(argv.slice(1))[0] : undefined;
    const ran = file === undefined ? undefined : wrote(file, scope);
    if (ran !== undefined) {
      const script = written.get(ran);
      result = worst(result, script === null || depth >= DEPTH
        ? certain(unread('opaque-command', '이 줄에서 방금 쓴 파일을 실행한다', text), netFiles.has(ran))
        : judgeInput(runner, script, scope, depth, lenient, text));
      if (rewritten.has(ran) && depth < DEPTH) result = worst(result, judgeInput(runner, rewritten.get(ran), scope, depth, lenient, text));
    }
    const output = printed(item) ?? (head === 'tee' && item.before === '|' ? printed(commands[index - 1]) : null);
    let loads = null;
    // Whether what this command prints or writes comes from the net, and if so that this file holds it.
    const note = (path) => { if (loads ??= pipeline(commands, index).some((c) => !printsBeside(commands, commands.indexOf(c), index) && (DOWNLOADERS.has(commandName(stripWrappers(c.argv)[0] ?? '')) || c.subs.some(downloadsText)))) netFiles.add(path); };
    for (const { op, target } of item.redirs) {
      if (op.startsWith('>') && !/^&?\d+$/.test(target)) { put(target, scope, output, op === '>>'); note(pathOf(target, scope)); }
    }
    if (head === 'tee') for (const target of plain(argv.slice(1))) { put(target, scope, output, false); note(pathOf(target, scope)); }
    // `irm … | Set-Content a.ps1; .\\a.ps1`: text that came from the net.
    fetched ||= argv.slice(0, 3).some((word) => DOWNLOADERS.has(commandName(word))) || item.subs.some((body) => parseCommands(body).some((sub) => DOWNLOADERS.has(commandName(sub.argv[0] ?? ''))));
    // `tee` was seen to above. What a cmdlet writes is only ever added to what is known of the file.
    // cmd has none of them, and reads their quotes as letters.
    if (WRITES_TEXT.has(head) && head !== 'tee' && !mode.cmd) {
      const text = fetched || item.redirs.some(({ op }) => op.startsWith('<')) ? null : textGiven(argv, item.before === '|' ? commands[index - 1] : null);
      for (const target of (fileWrites(head, argv.slice(1))?.files ?? []).flatMap((file) => file.split(','))) { put(target, scope, text, true); note(pathOf(target, scope)); }
    }
    // `iwr … -OutFile a.ps1; 'x' | Out-File a.ps1`: the file holds what the line says. Only where the write surely runs, and
    // puts one plain text in the place of all that was there. cmd reads the quotes otherwise: the other readings look at the text.
    if (netFiles.size && (head === 'out-file' || isCmdlet(head, 'set-content')) && trustedWord(argv[0], scope) && !item.redirs.length && commands.every((c) => !c.depth && !c.argv.some((word) => KEYWORDS.has(word)))) {
      const fed = item.before === '|' ? commands[index - 1] : null, args = argv.slice(1);
      const value = args.every((word) => !/^-[A-Za-z]/.test(word) || /^-(?:path|literalpath|filepath|value|inputobject|encoding|force|nonewline)$/i.test(word)) ? textGiven(argv, fed) : null;
      if (['', ';'].includes((fed ?? item).before) && (value !== null || mode.cmd)) for (const path of (fileWrites(head, args)?.files ?? []).filter(literalName).map((file) => pathOf(file, scope))) {
        if (netFiles.delete(path) && value !== null) rewritten.set(path, value);
      }
    }
    if (DOWNLOADERS.has(head)) for (const target of downloads(head, argv.slice(1))) { rewritten.delete(pathOf(target, scope)); written.set(pathOf(target, scope), null); netFiles.add(pathOf(target, scope)); }
    if (written.size) for (const [from, to] of carried(head, argv.slice(1))) if (written.has(pathOf(from, scope))) { put(to, scope, written.get(pathOf(from, scope)), true); if (netFiles.has(pathOf(from, scope))) netFiles.add(pathOf(to, scope)); if (rewritten.has(pathOf(from, scope))) rewritten.set(pathOf(to, scope), rewritten.get(pathOf(from, scope))); }
    for (const { op, target, body } of item.redirs) {
      if (op === '<<<' || body !== undefined) result = worst(result, judgeInput(argv, body ?? target, scope, depth, lenient, text));
    }
    if (item.before !== '|') return;
    const rest = argv.slice(1);
    // A delete at the receiving end of a pipe with no target of its own takes its targets from the pipe.
    // The `}` of a block around the line is no target, nor is the value of a PowerShell parameter.
    if ((WINDOWS_DELETERS.has(head) || head === 'rm' || isCmdlet(head, 'clear-content')) && !plain(withoutValues(rest)).filter((a) => a !== '}' && !/^\/[a-z]$/i.test(a)).length) {
      result = worst(result, unread('delete-unresolved', '지울 대상이 파이프로 들어온다', text));
    }
    // Whatever is piped into a shell or an interpreter that reads its program from stdin gets run.
    // What the feeder prints cannot be known in general, so a person decides; when it is known,
    // it is also read as the script it will become.
    const role = stdinRole(argv);
    if (role === 'script' || role === 'code') {
      const fetched = pipeline(commands, index - 1).some((c) => FETCHERS.has(commandName(stripWrappers(c.argv)[0] ?? '')) || c.subs.some(downloadsText));
      // `curl … | python3 -c '…'`: the program is on the line, and what comes in is what it reads.
      const runs = role === 'script' || interpreterCall(head, rest) !== 'code' || rest.includes('-');
      result = worst(result, fetched && runs ? unread('pipe-to-shell', '내려받은 내용을 바로 실행한다', text)
        : guessed(unread('pipe-to-shell', fetched ? '내려받은 내용을 바로 실행한다' : '파이프로 받은 글을 그대로 실행한다', text)));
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
  // A shell joins no lines in a comment, after `\\` or in a heredoc with a quoted tag.
  if (joined !== text) texts.add(joinAsShell(String(text ?? '')));
  if (joined.includes('^')) texts.add(joined.replace(/\^(\r?\n)?/g, ''));
  if (joined.includes('`')) texts.add(joined.replace(/`\r?\n/g, ' ').replace(/`/g, ''));
  // `.g\it` is `.git` to a POSIX shell.
  texts.add(asShellReads(joined, ctx.win ? 'win32' : 'posix'));
  const glued = gluedTags(String(text ?? ''));
  const modes = (ctx.win ? [{}, { slash: true }, { slash: true, cmd: true }] : [{}]).map((mode) => ({ ...mode, glued }));
  if (/<<[\s\S]*\n/.test(joined)) modes.push({ exact: true, glued });
  // What stands behind a block may be the next statement or not: a `cd` there counts both ways.
  if (ctx.win && /\}[ \t]*[^\s;|&(){}-]/.test(joined)) modes.push({ slash: true, glued, next: true });
  let result = null;
  if (ctx.win && joined !== text) {
    const split = splitLines(String(text));
    for (const mode of split === joined ? [] : modes.filter(({ slash }) => slash)) {
      const next = assessText(split, { ...ctx, split: true }, depth, mode, lenient);
      result = result ? worst(result, next) : next;
    }
  }
  for (const one of texts) {
    for (const mode of modes) {
      const next = assessText(one, ctx, depth, mode, lenient);
      result = result ? worst(result, next) : next;
    }
  }
  return result;
}

// PowerShell reads curly quotes as quotes; a POSIX shell reads them as plain letters. A line that
// holds one is judged both ways and the stricter reading stands, so neither shell can split it
// where the guard did not.
// PowerShell also takes U+0085 for a blank, which no other reader here does.
const SMART_QUOTES = /[\u0085\u2018\u2019\u201A\u201B\u201C\u201D\u201E]/;
export const plainQuotes = (text) => String(text ?? '').replace(/[\u2018\u2019\u201A\u201B]/g, "'").replace(/[\u201C\u201D\u201E]/g, '"').replace(/\u0085/g, ' ');

// `real` with the links the line itself makes: `ln -s ~/other t && rm -rf t/x`, `mv link t; rm -rf t/x`.
function withNewLinks(line, { real, cwd, home = homedir(), exists = null }) {
  if (!cwd || !/\b(?:ln|mv|cp)\b/.test(line)) return real;
  const place = (word) => posix.resolve(cwd, lit(word).replace(/^~(?=\/|$)|^\$\{?HOME\}?(?=\/|$)/, () => home));
  const links = [], moved = [];
  const follow = (path) => {
    for (const [at, to] of links) if (path === at || path.startsWith(`${at}/`)) return real(to + path.slice(at.length));
    return real(path);
  };
  for (const { argv } of parseCommands(line)) {
    const name = commandName(argv[0] ?? ''), words = plain(argv.slice(1));
    if (name === 'ln' && argv.slice(1).some((arg) => /^-[A-Za-z]*s|^--symbolic$/.test(arg)) && words.length) {
      const at = words.length > 1 ? place(words[1]) : posix.join(cwd, posix.basename(lit(words[0]))), to = lit(words[0]);
      const target = /^(?:\/|~|\$)/.test(to) ? place(to) : posix.resolve(posix.dirname(at), to);
      links.unshift([at, target], [posix.join(at, posix.basename(target)), target]);
    } else if (['mv', 'cp'].includes(name) && words.length === 2) {
      const from = place(words[0]), to = place(words[1]), led = follow(from);
      if (led !== null && led !== real(posix.dirname(from)) + '/' + posix.basename(from)) links.unshift([to, led], [posix.join(to, posix.basename(from)), led]);
      // What was moved is what it was under its new name: `mv ~/other keep2 && rm -rf keep2`.
      else if (name === 'mv' && led !== null) moved.unshift([exists?.(to) === 'dir' ? posix.join(to, posix.basename(from)) : to, from]);
    }
  }
  if (!links.length && !moved.length) return real;
  follow.moved = (path) => { for (const [at, was] of moved) if (path === at || path.startsWith(`${at}/`)) return was + path.slice(at.length); return path; };
  return follow;
}

// `sure`: a question about something that was read and cannot be undone; it is named even where something else on the
// line could not be read.
export function assessCommand(line, context = {}) {
  if (context.contained && !contained) {
    [contained, kept] = [true, context.kept || null];
    try { return assessCommand(line, context); } finally { [contained, kept, standing] = [false, null, null]; }
  }
  const raw = String(line ?? '');
  // As the paths are written, and as their links lead: a shell's `cd ..` goes back by the name, a delete
  // through a link goes on to its end. The stricter of the two counts.
  const both = (text) => {
    const written = assessLine(text, { ...context, real: undefined, leads: context.real });
    return context.real && written.decision !== 'deny' ? worst(written, assessLine(text, { ...context, real: withNewLinks(text, context) })) : written;
  };
  const first = both(raw);
  const { sure, ...result } = SMART_QUOTES.test(raw) ? worst(first, both(plainQuotes(raw))) : first;
  return sure && result.decision === 'ask' ? { ...result, ...sure, sure: true } : result;
}

// ---- Text typed into a running program ----
// What reads it may be a shell, a database client, another language's prompt or a question to a person, and the call
// does not say which. It is judged as a shell line and as SQL. What the shell reader merely could not follow is a
// question only where the text would run something: `don't overwrite` and `print("a")` are no commands.
const TERMINAL_CODES = /\x1b\[[0-?]*[ -/]*[@-~]/g;
// Enter as a terminal sends it, and the keys that drop what stands on the line (`^C`, `^U`): a new line begins.
const LINE_KEYS = /\r\n?|[\x00-\x08\x0b-\x1f\x7f]/g;
const GUESSED_RULES = new Set(['opaque-command', 'unknown-at-root', 'unread-root']);
const DELETE_WORDS = /(?<![\w.-])(?:rm|rmdir|unlink|shred|rimraf|mkfs|dd|truncate|remove-item|clear-content|iex)(?![\w-])|\b(?:rmtree|rmSync|rmdirSync|unlinkSync|removedirs)\b|\bos\.(?:remove|unlink|system)\b|\bfs\.(?:promises\.)?(?:rm|rmdir|unlink)\b|(?<!\S)-delete\b|\b(?:del|erase|rd)\s+\/[a-z]\b/i;
// The .NET call. In lower case it is how a map, a session or a web client drops one entry: `cache.delete("k")`.
const NET_DELETE = /\.Delete\(/;
// Programs that change things and whose names nobody begins a sentence with.
const SHELL_WORDS = /^(?:g?awk|g?sed|git|gh|npm|npx|pnpm|yarn|bunx?|docker|podman|kubectl|curl|wget|scp|rsync|tar|unzip|xargs|tee|cp|mv|chmod|chown|psql|mysql|sqlite3|terraform|aws|gcloud)$/;
const runsSomething = (text) => DELETE_WORDS.test(text) || NET_DELETE.test(text) || parseCommands(text).some(({ argv: [head = ''] }) => /^\$[({A-Za-z_]/.test(head) || [takesLine, isRunner, (name) => SHELL_WORDS.test(name)].some((is) => is(commandName(head))));
// Where the whole could not be followed, what it is made of may still be plain: `[[ $x =~ ^(a|b)$ ]]; git reset --hard`.
const PIECES = 200;
function holdsDestructive(text, context) {
  const pieces = text.split(/\n|;|&&|\|\|/).filter((piece) => /\w\s+\S/.test(piece));
  return pieces.length > PIECES || (pieces.length > 1 && pieces.some((piece) => { const { decision, rule } = assessCommand(piece, context); return decision !== 'allow' && !GUESSED_RULES.has(rule); }));
}
// `npm isn't found`, `Python 3.12 (homebrew) is fine`: a sentence that begins with the name of a tool. The apostrophe of a
// short form and a remark in brackets are all that kept the reader from following it. Without them it is read like any
// line, so whatever else stands in it still counts, and nothing is left that could hide a word.
const SHORT_FORM = /(?<=[a-z])'(?=(?:s|t|re|ve|ll|d|m)(?![\w']))/gi;
const REMARK = / \(([\w .,?%]+)\)/g;
function plainSentence(text, context) {
  const told = text.replace(SHORT_FORM, '');
  // In fish and PowerShell brackets run what they hold: `rm (cat list)`.
  const remarks = [...told.matchAll(REMARK)].map((match) => match[1].trim());
  if (remarks.length && (DELETE_WORDS.test(told) || remarks.some((remark) => { const name = commandName(remark.split(' ')[0]); return takesText(name) || takesLine(name) || isRunner(name) || SHELL_WORDS.test(name) || GIVES_WORDS.test(name); }))) return false;
  const said = told.replace(REMARK, '').trim();
  return said !== text.trim() && !/["'`$()\\\n]/.test(said) && assessCommand(said, context).decision === 'allow';
}
const GIVES_WORDS = /^(?:gc|gci|gi|type|get-\w+|ls|dir|find|fd|echo|printf|seq|string|set|math|pwd|env|date)$/;
// The word a statement begins with. `feat: drop table x` is a message.
const SQL_VERB = /^[\s(]*(?:\\|\.\w|(?:drop|truncate|delete|alter|with|explain|begin|start|commit|create|insert|update|select|set|do|call|exec\w*|if|use|go|grant|revoke)\b)/i;
const BARE_TRUNCATE = /^\s*truncate\s+(?!table\b)/i;
const TRUNCATES = /^\s*truncate\s+(?:only\s+)?[\w."`]+(?:\s*,\s*[\w."`]+)*(?:\s+(?:restart|continue)\s+identity)?(?:\s+(?:cascade|restrict))?\s*$/i;

function typedSql(text) {
  if (!sqlDestroys(text) || onlySelects(text) || onlyOwnTable(text)) return false;
  if (/\.(?:dropDatabase|drop|deleteMany)\(/.test(text)) return true;
  // Statements end at `;`, and one may also begin on a new line (`go`, a psql command, a comment before it).
  const bare = text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
  // `drop table은 하지 마세요`, `drop table users 하지 마세요`: about the statement. No SQL has a particle on a keyword, or ends so.
  const about = (part) => /\b(?:drop|truncate)\s+(?:table|database|schema|view|column)(?:은|는|을|를|이|가|도|만|까지|처럼)(?![가-힣\w])/i.test(part) || (!part.includes('#') && /\s(?:하|쓰|지우|실행하|돌리)지\s*(?:마|말)[가-힣]*[.!]*\s*$/.test(part));
  const destroys = (part) => !about(part) && SQL_VERB.test(part) && sqlDestroys(part) && (!BARE_TRUNCATE.test(part) || TRUNCATES.test(part));
  return bare.split(';').some((part) => destroys(part) || part.split('\n').some(destroys));
}

export function assessTyped(input, context = {}) {
  const text = String(input ?? '').replace(TERMINAL_CODES, '').replace(LINE_KEYS, '\n');
  if (!text.trim()) return ALLOW('');
  const shell = assessCommand(text, context);
  let result = GUESSED_RULES.has(shell.rule) && !shell.sure && (plainSentence(text, context) || (!runsSomething(text) && !holdsDestructive(text, context))) ? ALLOW(text) : shell;
  // `psql -c "…"` is a command of its own, and the shell reader has read the SQL in it.
  const client = !text.trim().includes('\n') && [SQL_CLIENTS, SQL_TOOLS].some((names) => names.test(commandName(parseCommands(text)[0]?.argv[0] ?? '')));
  if (!client && typedSql(text)) result = worst(result, verdict('ask', 'sql-destroy', '데이터를 조건 없이 지운다', text));
  for (const script of new Set(Object.keys(SQL_SHELLS).flatMap((name) => sqlShells(name, text)))) {
    const inner = assessCommand(script, context);
    if (inner.decision === 'deny' || inner.sure) result = worst(result, inner);
  }
  return result;
}

// ---- Code handed to a tool that runs it ----
// The reader above takes any text for a shell's. Code in another language it follows badly, yet what it finds there
// (`os.system("rm -rf ~")`, `await $`rm -rf ~``) is found. So it reads code too, and only its answers are sorted: that
// it could not follow is no news about code; that something unreadable points at `/` counts where a line that deletes
// names the place; and `click("Shutdown")` shuts nothing down.
const LITERAL_TEXT = String.raw`"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'|\x60(?:[^\x60\\]|\\[\s\S])*\x60`;
const COMMENTS = {
  shell: new RegExp(String.raw`(${LITERAL_TEXT})|(?<![^\s;])#[^\n]*`, 'g'),
  python: new RegExp(String.raw`(?<![^\n])[ \t]*(?:"""[\s\S]*?"""|'''[\s\S]*?''')|(${LITERAL_TEXT})|(?<!\S)#[^\n]*`, 'g'),
  other: new RegExp(String.raw`(?<![^\n])[ \t]*(?:"""[\s\S]*?"""|'''[\s\S]*?''')|(${LITERAL_TEXT})|(?<![^\s;])(?:#(?!!)|\/\/|--(?=\s))[^\n]*|\/\*[\s\S]*?\*\/`, 'g'),
};
const COMMENT_LINE = /^[ \t]*(?:\*(?=[ \t/]|$)[^\n]*|\/\*(?:(?!\*\/)[^\n])*(?:\*\/[ \t]*)?)$/gm;
// Calls that show or match the text they are given and run none of it.
const SHOWS = new RegExp(String.raw`((?<![\w.])(?:print|puts|console\.\w+|re\.\w+)\(\s*|\/[gimsuy]*\.(?:exec|test)\(\s*)(?:${LITERAL_TEXT})(?=\s*\))`, 'g');
const PYTHON = /^[ \t]*(?:import \w|from [\w.]+ import\b|def \w+\(.*:\s*$|%%?\w|!\w)/m;
const RISKY = new RegExp(String.raw`${DELETE_WORDS.source}|\.Delete\(|\b(?:git|curl|wget|drop|delete|mkfs|diskutil|chmod|chown|kubectl|docker|terraform|rm|del|format)\b|\b(?:rm|unlink|rmdir)Sync\b|\/dev\/|\.ssh\b|>\s*[~/$]|\b(?:shutdown|reboot|halt|poweroff|systemctl|(?:stop|restart)-computer)\b`, 'i');
const DELETES = new RegExp(String.raw`${DELETE_WORDS.source}|\bRemoveAll\b|\.Delete\(|\brm\b|\bunlink\b`, 'i');
const CODE_WHOLE = 12_000, CODE_LINES = 400;

// Whether an answer about code says something about it. `line`: the one line it is about, when it is about one.
export const tells = ({ decision, rule, unread: lost, sure }, line = null) => {
  if (decision === 'allow') return false;
  if (sure?.rule === 'irreversible' && (line === null || /[\w$]\s*\(/.test(line))) return false;
  return !(lost && !sure) && !(GUESSED_RULES.has(rule) && !sure);
};

// The code without its comments, its doc strings and what it only shows.
export function runningCode(text, language = '') {
  const kind = language === 'shell' ? 'shell' : /^(?:py|ipython)/.test(language) || (!language && PYTHON.test(text)) ? 'python' : 'other';
  const bare = text.replace(COMMENTS[kind], (whole, quoted) => (quoted === undefined ? ' ' : whole));
  // A quote in a regular expression (`/['"]/`) can put the pairs out of step, so whole lines of a comment go by their look.
  return kind === 'shell' ? bare : bare.replace(COMMENT_LINE, '').replace(SHOWS, '$1""');
}

export function assessCode(input, context = {}, language = '') {
  let text = String(input ?? '');
  if (!RISKY.test(text)) return ALLOW('');
  text = runningCode(text, language);
  if (!RISKY.test(text)) return ALLOW('');
  const lines = text.split('\n'), risky = lines.flatMap((line, i) => (RISKY.test(line) ? [i] : [])).slice(0, CODE_LINES);
  // Of a long text, what stands around the lines that could do harm.
  const long = text.length > CODE_WHOLE;
  if (long) {
    const near = new Set(risky.flatMap((i) => [i - 3, i - 2, i - 1, i, i + 1, i + 2, i + 3]));
    text = lines.filter((_, i) => near.has(i)).map((line) => line.slice(0, 2000)).join('\n').slice(0, CODE_WHOLE);
  }
  const whole = assessTyped(text, context);
  if (tells(whole)) return whole;
  if (whole.decision === 'allow' && lines.length === 1) return whole;
  // One answer stands for the whole text: what was put aside may have stood before a plain one.
  let result = ALLOW(text);
  for (const line of new Set(risky.map((i) => lines[i].trim().slice(0, 2000)))) {
    const one = assessTyped(line, context);
    if (tells(one, line) || (one.decision === 'deny' && DELETES.test(line))) result = worst(result, one);
    if (result.decision === 'deny') break;
  }
  return result;
}

// ---- SQL handed to a database as such ----
// Only SQL can stand here, so it is read as SQL alone: what stands between quotes is a value, in a comment nothing, and
// the body of a function runs when the function is called. Where quotes and comments end differs between databases, and
// the call does not say which one this is: the text is read the way of each, and one that finds a loss is enough.
const DOLLARS = String.raw`\$([a-z_]\w*)?\$[\s\S]*?\$\1\$`, BLOCK = String.raw`\/\*[\s\S]*?\*\/`, SLASHED = String.raw`'[^'\\]*(?:(?:\\[\s\S]|'')[^'\\]*)*'`;
const PLAIN_QUOTES = String.raw`'[^']*(?:''[^']*)*'|"[^"]*"|\x60[^\x60]*\x60`;
const SQL_WAYS = [
  // PostgreSQL, SQLite.
  new RegExp(String.raw`--[^\n]*|${BLOCK}|\be${SLASHED}|${DOLLARS}|${PLAIN_QUOTES}`, 'gi'),
  // MySQL: `#` begins a comment, `--` only before a space, and a backslash keeps a quote from ending the text.
  new RegExp(String.raw`(?:#|--(?=\s|$))[^\n]*|${BLOCK}|${DOLLARS}|${SLASHED}|"[^"\\]*(?:\\[\s\S][^"\\]*)*"|\x60[^\x60]*\x60`, 'gim'),
  // SQL Server: a name in brackets may hold a quote.
  new RegExp(String.raw`--[^\n]*|${BLOCK}|\[[^\]\n]*\]|${DOLLARS}|${PLAIN_QUOTES}`, 'gi'),
];
const RUNS_TEXT = /\b(?:exec(?:ute)?|sp_executesql|prepare)\b(?!\s+(?:function|procedure|on)\b)/i;
// The statements of a text with every value emptied, and those values.
function sqlAlone(text, way) {
  const values = [];
  const bare = text.replace(way, (quoted, tag, at) => {
    if (typeof at !== 'number') at = 0;
    if (/^(?:--|#)/.test(quoted)) return ' ';
    if (quoted.startsWith('/*')) return quoted[2] === '!' ? ` ${quoted.slice(3, -2).replace(/^\d+/, '')} ` : ' ';
    if (quoted[0] === '[') return '[x]';
    if (/^["\x60]/.test(quoted)) return `${quoted[0]}x${quoted[0]}`;
    const inner = quoted[0] === '$' ? quoted.slice((tag ?? '').length + 2, -(tag ?? '').length - 2) : quoted.slice(quoted.indexOf("'") + 1, -1).replace(/''/g, "'");
    const before = text.slice(Math.max(0, at - 80), at);
    if (/\bdo\s+(?:language\s+\w+\s+)?$/i.test(before) || (quoted[0] === '$' && calledHere(text, at, quoted.length))) return ` ; ${sqlText(inner, way, values)} ; `;
    values.push(inner);
    return "''";
  });
  return { bare, values };
}
const sqlText = (text, way, values) => { const inner = sqlAlone(text, way); values.push(...inner.values); return inner.bare; };
// Whether a function whose body begins at `at` is also called by this text: `CREATE FUNCTION f() …; SELECT f()`.
function calledHere(text, at, length) {
  const name = /\bfunction\s+(?:[\w"]+\.)?"?(\w+)"?\s*\([^;]*$/i.exec(text.slice(Math.max(0, at - 1000), at))?.[1];
  return Boolean(name) && new RegExp(String.raw`(?:^|;)\s*(?:select|call|with|perform)\b[^;]*\b${name}\s*\(`, 'i').test(text.slice(at + length, at + length + 20_000));
}
const SQL_RUNS_PROGRAM = /\bprogram\s+''|\bxp_cmdshell\s+N?''|^\s*(?:\\!|\.(?:shell|system)\b)/im;
function statementLoses(part) {
  const said = part.trim().replace(/\s+/g, ' ');
  if (!(SQL_VERB.test(said) || /^(?:print|declare|merge|vacuum|lock|pragma|show|analyze|end|else)\b/i.test(said)) || (/^explain\b/i.test(said) && !/\banalyze\b/i.test(said))) return false;
  // `GRANT TRUNCATE ON t`, `CREATE TRIGGER … BEFORE TRUNCATE ON t`, `truncate(1.2, 1)`.
  return SQL_DESTROYS.test(said.replace(/\btruncate\b(?=\s*(?:[(,=]|(?:on|or|from|as|to|is|in)\b))/gi, ' '));
}
function sqlLoses(text, way) {
  const { bare, values } = sqlAlone(text, way);
  return (/\.(?:dropDatabase|drop|deleteMany)\(/.test(bare) && SQL_DESTROYS.test(bare)) || bare.split(/;|^\s*go\s*$/im).some(statementLoses)
    || (!SQL_DESTROYS.test(bare) && sqlDestroys(bare)) || (RUNS_TEXT.test(bare) && values.some((value) => value.split(';').some(statementLoses)));
}

export function assessSql(input, context = {}) {
  const text = String(input ?? '');
  const lost = !onlyOwnTable(text) && SQL_WAYS.some((way) => sqlLoses(text, way));
  let result = lost ? worst(ALLOW(text), verdict('ask', 'sql-destroy', '데이터를 조건 없이 지운다', text)) : ALLOW(text);
  if (!SQL_WAYS.some((way) => SQL_RUNS_PROGRAM.test(sqlAlone(text, way).bare))) return result;
  const scripts = [...Object.keys(SQL_SHELLS).flatMap((name) => sqlShells(name, text)), ...[...text.matchAll(/\bprogram\s+\$(\w*)\$([\s\S]*?)\$\1\$/gi)].map((match) => match[2])];
  for (const script of new Set(scripts)) {
    const inner = assessCommand(script, context);
    if (inner.decision === 'deny' || inner.sure) result = worst(result, inner);
  }
  return result;
}

// ---- Honest lines the guard reads wrongly ----
// The guard above takes what it does not know for harmful, and so asks about some everyday lines. A few kinds of them are
// known here in whole: the program under its bare name, every option it is given, and every operand. Such a command is said
// again in words the guard reads (`php -l a.php` is `echo ok`, `zip -r "a (1).zip" x` is the same without `-r`), and the line with those
// words in place is judged like any other: what stands beside it counts as before. One unknown option, a definition or a
// change of PATH on the line, and the old answer stands.

// Stands in a text made from a here-string or a backtick until a kind below has taken that text for what it is.
const TAKEN = '\uE009';
// An ending of a file for people, which no program runs or takes its settings from.
const DOCUMENT = /\.(?:md|txt|csv|log|rst|html)$/i;
const literalName = (word) => Boolean(word) && !/[*?[\]$,;|&<>"'`%!{}\uE000-\uE009]/.test(word) && !word.startsWith('-');

// The operands of a call and the values of its options, when every option is one of `flags` or, with a value of its own
// behind it, one of `valued`. null otherwise.
function optionsOf(args, flags, valued = /^$/) {
  const operands = [], values = [];
  for (let i = 0; i < args.length; i += 1) {
    if (!/^-./.test(args[i])) operands.push(args[i]);
    else if (valued.test(args[i])) {
      const value = args[(i += 1)];
      if (value === undefined || /^-./.test(value)) return null;
      values.push([args[i - 1].toLowerCase(), value]);
    } else if (!flags.test(args[i])) return null;
  }
  return { operands, values, value: (name) => values.find(([given]) => name.test(given))?.[1] };
}

// Words as they are typed. null for one that would need more than plain quotes.
function spelled(words, win) {
  const typed = words.map((word) => (/^[\w./\\:@+,=~*-]+$/.test(word) ? word : /["`$\uE000-\uE009\n]/.test(word) || (!win && /[\\!]/.test(word)) ? null : `"${word}"`));
  return typed.includes(null) ? null : typed.join(' ');
}

// The commands of a line with the place of each: the words without the keywords and brackets around it, and what was typed.
// null for a line that holds what the reader cannot follow.
function commandsOf(text, win) {
  const { commands, opaque } = lex(text, { slash: win });
  if (opaque.size) return null;
  return commands.map(({ argv, redirs, subs, noted, before, depth, span }) => {
    let [from, to] = span, words = argv.slice();
    const keywords = [], skip = (pattern) => { from += pattern.exec(text.slice(from, to))?.[0].length ?? 0; };
    skip(/^[\s;&|]*/);
    while (words.length && KEYWORDS.has(words[0])) {
      const word = words.shift();
      keywords.push(word);
      if (text.startsWith(word, from)) { from += word.length; skip(/^\s*/); }
    }
    to = from + text.slice(from, Math.max(from, to)).replace(/\s*\{?\s*$/, '').length;
    while (words.at(-1) === '}') { words.pop(); to = from + text.slice(from, to).replace(/\s*\}\s*$/, '').length; }
    const source = text.slice(from, to), again = lex(source, { slash: win }).commands;
    const sound = !words.length || (again.length === 1 && again[0].argv.join('\0') === words.join('\0'));
    return { words, name: lit(words[0] ?? '').toLowerCase(), keywords, plain: !redirs.length && !subs.length && !noted.length, before, depth, from, to, source, sound };
  });
}

// Commands that take no file, no script and no input from the ones beside them.
const follows = ({ words, name, keywords, plain: bare, before }) => !words.length || (bare && !keywords.length && before !== '|' && (
  /^(echo|write-host|write-output|ls|dir|cd|set-location|mkdir|pwd|true)$/.test(name) || (name === 'git' && /^(add|commit|status)$/.test(words[1] ?? ''))));
const onlyFollowed = (items, ...own) => items.every((item, i) => own.includes(i) || follows(item));

// What a PowerShell command writes into a document: { file, text }. null when it is anything else.
function documentWritten({ name, words }) {
  if (!/^(set-content|add-content|ac|out-file|new-item|ni)$/.test(name)) return null;
  const given = optionsOf(words.slice(1).map(lit), /^-(append|nonewline)$/i, /^-(path|literalpath|filepath|value|encoding|itemtype)$/i);
  if (!given || (/^n/.test(name) ? given.value(/^-itemtype$/)?.toLowerCase() !== 'file' : given.value(/^-itemtype$/) !== undefined)) return null;
  const rest = given.operands.slice(), file = given.value(/path$/) ?? rest.shift(), text = given.value(/^-value$/) ?? rest.shift();
  return !rest.length && literalName(file) && DOCUMENT.test(file) ? { file, text } : null;
}

const JUNK = /^\*\.(?:tmp|temp|log|bak|old|pyc|pyo|obj|o|class|tsbuildinfo|swp|cache|map)$/i;
const OK = 'echo ok';

// PowerShell and cmd: what the command says in words the guard reads, or null. `safe` judges a piece of the line on its own.
function honestOnWindows(item, i, items, safe) {
  const { name, before, source } = item, args = item.words.slice(1).map(lit), next = items[i + 1], piped = next?.before === '|';
  const taken = args.some((a) => a.includes(TAKEN));
  // A text for a document: alone in front of the pipe, or as an argument.
  if (item.words.length === 1 && /^["']/.test(source) && piped && before !== '|') {
    const made = documentWritten(next);
    return made && made.text === undefined && onlyFollowed(items, i, i + 1) ? OK : null;
  }
  const made = documentWritten(item);
  if (made) {
    const fed = before === '|';
    if (fed ? made.text !== undefined || items[i - 1].words.length !== 1 || !/^["']/.test(items[i - 1].source) : made.text === undefined) return null;
    const file = spelled([made.file], true);
    return file && (fed ? onlyFollowed(items, i - 1, i) : onlyFollowed(items, i)) ? `Set-Content ${file} ok` : null;
  }
  if (taken && name === 'git') {
    const given = optionsOf(args, /^(-a|--amend)$/, /^(-m|-am|--message)$/);
    return given && given.operands.length === 1 && given.operands[0] === 'commit' && given.values.length === 1 ? 'git commit -m ok' : null;
  }
  if (taken && /^write-(host|output|warning|verbose)$/.test(name)) {
    const given = optionsOf(args, /^-nonewline$/i, /^-foregroundcolor$/i);
    return given && given.operands.length === 1 && !piped && onlyFollowed(items, i) ? OK : null;
  }
  if (item.words[0]?.startsWith('$')) return honestValue(item, i, items);
  if (item.words.some((word) => /[$\uE003\uE006\uE007]/.test(word)) || taken) return null;
  if (name === 'rename-item' || name === 'rni') {
    const given = optionsOf(args, /^$/, /^-(path|literalpath|newname)$/i);
    if (!given || before === '|') return null;
    const rest = given.operands.slice(), old = given.value(/path$/) ?? rest.shift(), to = given.value(/^-newname$/) ?? rest.shift();
    const ending = (file) => /\.\w+$/.exec(file)?.[0].toLowerCase();
    return !rest.length && literalName(old) && literalName(to) && !/[\\/]/.test(to) && ending(old) && ending(old) === ending(to) && onlyFollowed(items, i) ? `Rename-Item ${spelled([old, to], true)}` : null;
  }
  if (/^(irm|iwr|invoke-restmethod|invoke-webrequest)$/.test(name)) {
    const given = optionsOf(args, /^-usebasicparsing$/i, /^-(uri|method|contenttype|body|timeoutsec)$/i);
    const url = given && (given.value(/^-uri$/) ?? given.operands[0]);
    return url && given.operands.length === (given.value(/^-uri$/) ? 0 : 1) && /^https?:\/\/[\w.:/?=%-]+$/.test(url) ? `irm ${spelled([url], true) ?? ''}` : null;
  }
  if (name === 'remove-item' || name === 'ri') return honestDelete(name, args, source);
  if (name === 'del' || name === 'erase') {
    // `/a:h` picks some of what is named by its attribute: without it no less is deleted.
    const switches = args.filter((a) => a.startsWith('/')), files = args.filter((a) => !a.startsWith('/'));
    const known = switches.every((a) => /^\/([sqfp]|a:(-?[rhsaiolp])+)$/i.test(a)) && switches.some((a) => /^\/a:/i.test(a));
    return known && files.length && !files.some((a) => a.startsWith('-')) ? prefixed(name, spelled([...switches.filter((a) => !/^\/a:/i.test(a)), ...files], true)) : null;
  }
  if (name === 'robocopy') return robocopyListing(args) ? OK : null;
  if (/^(select-string|sls|rg|git)$/.test(name)) return honestSearch(name, args) && safe(source) ? OK : null;
  if (name === 'scoop') return args[0] === 'cache' && args[1] === 'rm' && args.length > 2 && args.slice(2).every((a) => a === '*' || /^[\w.-]+$/.test(a) && !a.startsWith('-')) ? OK : null;
  if (name === 'where') {
    const names = /^\/r$/i.test(args[0] ?? '') ? args.slice(2) : args;
    return names.length && names.every((a) => /^[\w.*?-]+$/.test(a) && !a.startsWith('-')) ? OK : null;
  }
  if (name === 'get-acl') return optionsOf(args, /^$/, /^-(path|literalpath)$/i) ? OK : null;
  if (name === 'icacls') return args.length === 1 && !args[0].startsWith('/') ? OK : null;
  // Git Bash's `cmd //c grep -c x`: every `//word` is a switch of cmd's, as `shellScript` reads it.
  if (name === 'cmd') return /^\/\/c$/i.test(args[0] ?? '') ? prefixed('cmd /c', spelled(args.slice(1).map(cmdSwitch), true)) : null;
  return null;
}
const prefixed = (name, rest) => (rest === null ? null : `${name} ${rest}`);

// `$env:X`, `$i++`, `$env:X | ConvertTo-Json`, the header of a `foreach`: a value, read where nothing runs it.
function honestValue({ words, before, keywords }, i, items) {
  const [first, second] = words, next = items[i + 1], piped = next?.before === '|', texts = words.slice(2);
  if (before === '&' || before === '|') return null;
  const fixed = (list) => list.length && !list.some((word) => /[$\uE003\uE006\uE007]/.test(word));
  const cuts = /^-(?:[ic]?(?:replace|split)|join)$/i;
  if (words.length === 1 && /^\$\w+(\+\+|--)$/.test(first)) return OK;
  if (words.length > 2 && cuts.test(second) && fixed(texts)) {
    // Behind `ForEach-Object {` it may go on in the pipe: it is text by then.
    const each = /^(foreach-object|%)$/.test(items[i - 1]?.name) && keywords.includes('{') && /^\$_(\.\w+)*$/.test(first);
    return each || (!piped && /^\$(env:\w+|\w+(\.\w+)+)$/i.test(first)) ? OK : null;
  }
  // `for ($i = 0; …`
  if (second === '=' && words.length === 3 && /^\$\w+$/.test(first) && /^\d+$/.test(words[2]) && items[i - 1]?.keywords.at(-1) === 'for') return OK;
  if (second === '=' && words.length > 4 && items.length === 1 && /^\$[a-z]\w*$/i.test(first) && !/^\$(ps|error|exec|env|null|true|false)/i.test(first)) {
    return cuts.test(words[3]) && fixed([words[2], ...words.slice(4)]) ? OK : null;
  }
  if (words.length === 1 && !piped) return /^\$(env:\w+|PSVersionTable|PSScriptRoot|PROFILE|Host|HOME|PWD)$/i.test(first) ? OK : null;
  // A bare `$data` in front of a pipe is a program to Git Bash. Only a name PowerShell alone reads, or one this line set
  // before, is a value there.
  const setBefore = items.slice(0, i).some(({ words: given }) => given[1] === '=' && given[0]?.toLowerCase() === first?.toLowerCase());
  if (words.length === 1 && (/^\$(env:\w+|\w+(\.\w+)+|HOME|PWD)$/i.test(first) || (/^\$\w+$/.test(first) && setBefore))) {
    // Every command the value goes through is known, and what is written is data that nothing else on the line takes.
    const own = [i];
    for (let at = i + 1; items[at]?.before === '|'; at += 1) {
      const { name, words: given, plain: bare, keywords: around } = items[at];
      if (!bare || around.length || given.some((word) => /[$\uE003\uE006\uE007\uE009]/.test(word))) return null;
      const options = optionsOf(given.slice(1).map(lit), /^-(compress|notypeinformation|descending|autosize|sum|average|append|nonewline)$/i, /^-(depth|first|last|property|expandproperty|encoding|path|filepath|literalpath)$/i);
      if (!options || !/^(convertto-(json|csv|xml)|select-object|sort-object|measure-object|format-(table|list)|out-(string|host|null|file)|set-content)$/.test(name)) return null;
      if (/^(out-file|set-content)$/.test(name)) {
        const file = options.value(/path$/) ?? options.operands[0];
        if (options.operands.length > 1 || !literalName(file) || !(DOCUMENT.test(file) || /\.json$/i.test(file))) return null;
      }
      own.push(at);
    }
    return onlyFollowed(items, ...own) ? OK : null;
  }
  // `foreach ($f in $files) { … }`: each `$f` in the body may be any file at all, so what takes it has to be a program that
  // is named, with a script that is named, or one that only prints.
  if (second === 'in' && words.length === 3 && /^\$\w+$/.test(first) && /^\$[\w.]+$/.test(words[2]) && items[i - 1]?.keywords.at(-1) === 'foreach') {
    const harmless = ({ name, words: given, before: link }) => link !== '&' && !/^(\.|source|&)$/.test(name) && (!given.some((word) => word.includes('$'))
      || /^(write-host|write-output|echo|get-content|select-string)$/.test(name)
      || (/^(node|python3?|py|dotnet|tsc|eslint)$/.test(name) && given.length > 1 && !/^-|\$/.test(given[1]) && given.slice(1).every((word) => !/^-/.test(word))));
    return items.every((item, at) => at === i || (item.plain && harmless(item))) ? OK : null;
  }
  return null;
}

// Remove-Item with a preview, a pattern to take or a pattern to leave. No quotes in front of a dash or around a comma: there
// a word is not what it looks like.
function honestDelete(name, args, source) {
  if (/["'`]\s*-|,\s*["'`]|["'`]\s*,|,\s*-|,["'`]/.test(source)) return null;
  const words = args.slice(), lists = {};
  // `-Include *.tmp, *.bak` is one value.
  for (let i = 0; i < words.length - 1; i += 1) while (words[i].endsWith(',') && i + 1 < words.length) words.splice(i, 2, words[i] + words[i + 1]);
  const shows = words.filter((a) => /^-whatif$/i.test(a)).length;
  const given = optionsOf(words.filter((a) => a.toLowerCase() !== '-confirm:$false'), /^-(recurse|force|verbose|whatif)$/i, /^-(path|literalpath|include|exclude|filter|erroraction)$/i);
  if (!given || shows > 1) return null;
  if (shows) return OK;
  for (const [option, value] of given.values) { if (lists[option]) return null; lists[option] = value; }
  const targets = [...given.operands, lists['-path'] ?? lists['-literalpath']].filter(Boolean);
  if (targets.length !== 1 || targets[0].includes(',')) return null;
  const [target] = targets, picks = lists['-include'] ?? lists['-filter'], all = words.filter((a) => /^-(recurse|force)$/i.test(a));
  if (picks !== undefined && !(lists['-include'] && lists['-filter'])) {
    // Only files of a kind that is made again: said as those files in that place.
    // Only files of a kind that is made again: said as those files in that place. A search below it takes no
    // backups: there each may be the only one.
    const names = picks.split(','), dir = target.replace(/[\\/]?\*$/, '') || '.', deep = all.some((a) => /^-recurse$/i.test(a));
    if (names.every((item) => JUNK.test(item) && !(deep && /\.(?:bak|old)$/i.test(item))) && !/[*?[]/.test(dir)) return prefixed(name, spelled([...names.map((item) => `${dir}\\${item}`), ...all], true));
  }
  // What is left out makes the delete no larger.
  return lists['-exclude'] ? prefixed(name, spelled([target, ...all], true)) : null;
}

// A search or a log that only prints, with nothing but options that say how.
function honestSearch(name, args) {
  if (name === 'git') return args[0] === 'log' && args.slice(1).every((a) => /^(--oneline|--stat|--graph|--all|--name-only|--no-merges|-\d+|--(format|pretty|since|until|author|date)=[\s\S]*|[\w./~^@][\w./~^@-]*)$/.test(a));
  if (name === 'rg') return Boolean(optionsOf(args, /^-[nilvwcoSFHhuPU]+$|^--(files-with-matches|hidden|no-heading)$/, /^-[egtTABCm]$/));
  return Boolean(optionsOf(args, /^-(simplematch|casesensitive|list|allmatches|quiet)$/i, /^-(path|literalpath|pattern|context|include|exclude)$/i));
}

const YES = /^/;
// POSIX: programs whose every option is known, and what the call says in words the guard reads.
const CLUSTER = /^-[arvnzhtpogDlumiWcHPx]+$|^--(archive|recursive|verbose|compress|progress|stats|human-readable|dry-run)$/;
function honestOnPosix(item, i, items, ctx) {
  const { name } = item, args = item.words.slice(1).map(lit), next = items[i + 1], piped = next?.before === '|' || item.before === '|';
  const say = (...words) => spelled(words.flat(), false);
  const calls = (flags, valued) => optionsOf(args, flags, valued);
  let given;
  if (name === 'zip') return (given = calls(/^-[rqjvy0-9]+$|^--(quiet|recurse-paths)$/)) && given.operands.length > 1 && onlyFollowed(items, i) ? say('zip', given.operands) : null;
  if (name === 'rsync') return (given = calls(CLUSTER)) && given.operands.length > 1 && onlyFollowed(items, i) ? say('rsync', args.some((a) => a === '--dry-run' || /^-[^-]*n/.test(a)) ? '-n' : [], given.operands) : null;
  if (name === 'scp') return (given = calls(/^-[rpqC]+$/, /^-P$/)) && given.operands.length > 1 && onlyFollowed(items, i) ? say('scp', given.operands) : null;
  if (name === 'exiftool') return (given = calls(/^-(r|json|csv|G|a|s|n|[A-Z][A-Za-z0-9]{2,})$/)) && given.operands.length ? say('exiftool', given.operands) : null;
  if (name === 'ast-grep') return (given = calls(/^--json(=\w+)?$/, /^(-p|--pattern|-l|--lang)$/)) && given.value(/^(-p|--pattern)$/) ? OK : null;
  if (name === 'docker' || name === 'podman') {
    // Settings in front of the image: said without them. What stands behind the image is read as it is.
    if (args[0] !== 'run') return null;
    const kept = [];
    let at = 1;
    for (; args[at]?.startsWith('-'); at += 1) {
      if (/^(--rm|--init|-[itd]+)$/.test(args[at])) kept.push(args[at]);
      else if (/^(-e|--env)$/.test(args[at]) && /^[A-Za-z_]\w*=/.test(args[at + 1] ?? '')) at += 1;
      else if (/^(-p|--publish|--name|-w|--workdir|--network|-u|--user|-v|--volume)$/.test(args[at]) && args[at + 1] !== undefined) kept.push(args[at], args[(at += 1)]);
      else return null;
    }
    return args[at] === undefined ? null : say(name, 'run', kept, args.slice(at));
  }
  if (/^(php|node|bun|deno|lua|ruby|rscript)$/.test(name)) return honestRun(name, args, ctx, say);
  if (name === 'glab') {
    given = calls(/^(--(draft|yes|fill|squash-before-merge|remove-source-branch)|-y)$/, /^(-[tdbsla]|--(title|description|target-branch|source-branch|label|assignee))$/);
    return given && /^(mr|issue) (create|update)( \d+)?$/.test(given.operands.join(' ')) ? OK : null;
  }
  if (name === 'jj') return (given = calls(/^$/, /^(-m|--message)$/)) && /^(commit|describe)$/.test(given.operands.join(' ')) && given.values.length === 1 ? OK : null;
  if (name === 'curl') {
    given = calls(/^-[sSfLi]+$/, /^(-X|--request|-H|--header|-d|--data(-raw|-binary|-urlencode)?|--json|-o)$/);
    const ok = given && given.operands.length === 1 && /^https?:\/\/[^\s'"`$\\]+$/.test(given.operands[0]) && given.values.every(([option, value]) => (option === '-o' ? value === '/dev/null' : !(option === '--data-urlencode' ? /^[\w.-]*@/ : /^@/).test(value)));
    return ok ? say('curl', given.operands) : null;
  }
  if (name === 'rm') return gitLock(args, /^-f$/);
  if (name === 'fd' || name === 'fdfind') return calls(/^-[HIisgFaLp0u1]+$|^--(hidden|no-ignore|glob)$/, /^(-[etdE]|--(extension|type|max-depth|exclude))$/) ? OK : null;
  if (name === 'eza' || name === 'lsd') return calls(/^-[1alhrRTGFidt]+$|^--(tree|git|icons|long|all)$/, /^(-L|--level)$/) ? OK : null;
  if (name === 'mdfind') return calls(/^-count$/, /^-(onlyin|name)$/) ? OK : null;
  if (name === 'diskutil') return /^(info|list)$/.test(args[0] ?? '') && args.length < 3 && !args[1]?.startsWith('-') ? OK : null;
  if (name === 'tmutil') return /^(listlocalsnapshots|listbackups)$/.test(args[0] ?? '') && args.length < 3 && !args[1]?.startsWith('-') ? OK : null;
  if (name === 'kubectl') {
    const place = /^(-n|--namespace|--context|--kubeconfig|--as)$/;
    if ((given = calls(/^(-A|--all-namespaces)$/, place)) && /^auth can-i [\w-]+( \S+)?$/.test(given.operands.join(' '))) return OK;
    given = calls(/^(-[fpwA]|--(previous|follow|timestamps|all-namespaces|tail=\d+|since=\w+))$/, /^(-[nclo]|--(namespace|context|container|tail|since|selector|output))$/);
    if (given && /^(logs|describe|get|top)$/.test(given.operands[0] ?? '') && given.operands.slice(1).every((a) => /^[\w./-]+$/.test(a) && a !== 'delete')) return OK;
    given = calls(/^(--dry-run=(client|server)|--(all|force|now|wait|ignore-not-found))$/, /^(-[fnl]|--(filename|namespace|selector|context))$/);
    return given && given.operands[0] === 'delete' && args.filter((a) => a.startsWith('--dry-run')).length === 1 ? OK : null;
  }
  if (name === 'gcloud') {
    given = calls(/^--(region|zone|project|format|filter|limit|platform)=\S+$/, /^--(region|zone|project|format|filter|limit|platform)$/);
    const at = given ? given.operands.findIndex((a) => /^(describe|list)$/.test(a)) : -1;
    return at > 0 && given.operands.slice(0, at).every((a) => /^(?!delete)[a-z][a-z-]*$/.test(a)) && given.operands.length <= at + 2 ? OK : null;
  }
  if (name === 'az') {
    given = calls(/^--draft$/, /^--(title|description|type|source-branch|target-branch|project|org|organization|assigned-to|repository|id)$/);
    return given && /^(repos pr|boards work-item) (create|update)$/.test(given.operands.join(' ')) ? OK : null;
  }
  if (/^(psql|mysql|mariadb|sqlite3|duckdb)$/.test(name)) {
    const file = /^(sqlite3|duckdb)$/.test(name);
    given = file ? calls(/^-(readonly|header|csv|json)$/) : calls(/^$/, name === 'psql' ? /^-[cdhUp]$/ : /^-[ehu]$/);
    const sql = given && (file ? given.operands.length === 2 && given.operands[1] : given.values.filter(([option]) => /^-[ce]$/.test(option)).length === 1 && given.operands.length < 2 && given.value(/^-[ce]$/));
    return sql && !piped && (onlySelects(sql) || onlyOwnTable(sql)) ? OK : null;
  }
  if (name === 'expr') return args.length > 2 && args.every((a, at) => (at % 2 ? /^[-+*/%]$/ : /^\d+$/).test(a)) && args.length % 2 ? OK : null;
  if (name === 'paste') return (given = calls(/^-s$/, /^-s?d$/)) && given.value(YES) === '/' && given.operands.length ? OK : null;
  return null;
}

// An interpreter that is asked for its version or to check a file, or that starts a script by its name.
function honestRun(name, args, ctx, say) {
  const [first, second, ...rest] = args, file = second !== undefined && !rest.length && literalName(second);
  if (args.length === 1 && ({ php: /^(-v|--version|-m|-i|--ini)$/, deno: /^(--version|-V)$/, lua: /^-v$/ })[name]?.test(first)) return OK;
  if (file && ((name === 'php' && first === '-l') || (name === 'ruby' && first === '-c'))) return OK;
  if (file && name === 'rscript' && first === '--vanilla' && /\.R$/i.test(second)) return say('Rscript', second);
  if (file && name === 'node' && first === '--run') return say('npm', 'run', second);
  if (name === 'bun' && first === '--bun' && second === 'run' && rest.length === 1 && literalName(rest[0])) return say('bun', 'run', rest[0]);
  // A server for this machine alone, over a folder of the workspace that is not a protected one.
  if (name === 'php' && first === '-S' && /^(localhost|127\.0\.0\.1):\d+$/.test(second ?? '') && rest.length === 2 && rest[0] === '-t' && literalName(rest[1])) return classifyTarget(rest[1], ctx).kind === 'inside' ? OK : null;
  return null;
}

// The lock a git that was stopped leaves behind, and says itself to remove: said as a file of that name beside `.git`, so that
// where the line stands counts.
function gitLock(args, force) {
  const given = optionsOf(args, force), lock = given?.operands.length === 1 && /^(?:\.[\\/])?\.git[\\/]((?:index|HEAD|config|packed-refs)\.lock)$/.exec(given.operands[0]);
  return lock ? `rm -f ${lock[1]}` : null;
}

// The statements of an SQL text with what stands in strings taken out, and the strings of a LIKE that hold a delete. null for a
// text with a comment, a backslash, a dollar quote or a quote that does not close.
function statements(sql) {
  if (/--|\/\*|[\\#$`]/.test(sql) || (sql.split("'").length - 1) % 2 || (sql.split('"').length - 1) % 2) return null;
  let looked = true;
  const bare = sql.replace(/'(?:[^']|'')*'/g, (text, at) => {
    if (sqlDestroys(text.slice(1, -1)) && !/\b(?:i?like|glob|regexp)\s*$/i.test(sql.slice(Math.max(0, at - 20), at))) looked = false;
    return "''";
  });
  return looked ? bare.split(';').map((one) => one.trim()).filter(Boolean) : null;
}
const SELECTS = /^select\b(?![\s\S]*\b(?:into|exec\w*|call|do)\b)/i;
const onlySelects = (sql) => { const list = statements(sql); return list?.length === 1 && SELECTS.test(list[0]) && !sqlDestroys(list[0]); };
// CREATE TEMP TABLE x …; then SELECT and INSERT; then DROP TABLE x, and nothing else.
function onlyOwnTable(sql) {
  const list = statements(sql) ?? [], name = /^create\s+temp(?:orary)?\s+table\s+(\w+)(?=[\s(])/i.exec(list[0] ?? '')?.[1].toLowerCase();
  const last = /^drop\s+table\s+(?:if\s+exists\s+)?(\w+)$/i.exec(list.at(-1) ?? '')?.[1].toLowerCase();
  return name !== undefined && list.length > 1 && last === name && !/\bon\s+commit\b/i.test(list[0]) && !list.slice(0, -1).some(sqlDestroys)
    && list.slice(1, -1).every((one) => SELECTS.test(one) || /^insert\s+into\s+\w+/i.test(one));
}

// POSIX: the text with a document written from a quoted heredoc cut down to one word. Its lines go into the file and are
// neither run nor a definition in this shell.
function withoutDocuments(text) {
  let out = '', from = 0;
  for (const match of text.matchAll(/(?:^|\n|&&[ \t]*|;[ \t]*)cat[ \t]+>>?[ \t]+([\w./-]+)[ \t]+<<(['"])(\w+)\2[ \t]*\n/g)) {
    const start = match.index + match[0].length, end = text.indexOf(`\n${match[3]}`, start - 1);
    if (match.index < from) continue;
    if (end === -1 || !/^(?:\n|$)/.test(text.slice(end + 1 + match[3].length)) || !DOCUMENT.test(match[1]) || /(?:^|\/)\.|^\//.test(match[1])) return text;
    out += `${text.slice(from, start)}ok`;
    from = end;
  }
  if (!from) return text;
  const told = out + text.slice(from), items = commandsOf(told, false);
  return items?.every((item) => follows(item) || (item.name === 'cat' && item.words.length === 1 && item.before !== '|')) ? told : text;
}

// `FILES=(a b c); echo "${FILES[@]}"`: the words of an array in the place of the array, where the whole line only prints and lists.
function withoutArrays(text) {
  let out = text;
  for (const [all, lead, name, body] of [...text.matchAll(/(^|[;\n][ \t]*)([A-Za-z_]\w*)=\(([^()]*)\)(?=[ \t]*(?:$|[;\n]))/g)].slice(0, 8)) {
    const words = body.trim().split(/\s+/);
    if (!words.every((word) => /^[\w./~:@%+=][\w./~:@%+=-]*$/.test(word)) || /lazyel|\.gemini/i.test(body)) return text;
    out = out.replace(all, () => `${lead}true`).replaceAll(`"\${${name}[@]}"`, words.join(' ')).replaceAll(`"\${#${name}[@]}"`, String(words.length));
    if (new RegExp(`(?<!\\w)${name}(?!\\w)`).test(out.replace(new RegExp(`(?<![\\w$])${words.map((word) => word.replace(/[.+]/g, '\\$&')).join(' ')}(?!\\w)`, 'g'), ''))) return text;
  }
  if (out === text) return text;
  const prints = ({ words, name, keywords, plain: bare, before }) => !words.length || (bare && before !== '|' && (/^(echo|ls|wc|true)$/.test(name) || (name === 'printf' && !words[1]?.startsWith('-')) || (keywords.at(-1) === 'for' && words[1] === 'in')));
  return commandsOf(out, false)?.every(prints) ? out : text;
}

// `[[ $x =~ ^(a|b)$ ]]`: the pattern is looked for and nothing in it runs.
function withoutPatterns(text) {
  let out = '', from = 0;
  for (const match of text.matchAll(/(?:^|[;&|\n(!]|\b(?:if|while|until|then|do|elif)\s)\s*(\[\[\s+"?\$\{?\w+\}?"?\s+=~[ \t]+)/g)) {
    const start = match.index + match[0].length, head = text.slice(0, start - match[1].length), end = patternEnd(text, start);
    if (start < from || end === -1 || count(head, "'") % 2 || count(head, '"') % 2) continue;
    out += `${text.slice(from, start - match[1].length)}[[ ok`;
    from = end;
  }
  return from ? out + text.slice(from) : text;
}

// PowerShell: the text with every here-string and every "`n" written as plain quoted text, marked with TAKEN, and lines that a
// backtick continues joined. null when a backtick stands anywhere else.
function withoutTicks(text) {
  let out = '', quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i], mark = text[i + 1];
    if (quote) {
      if (ch === '`' && quote === '"') {
        if (!/[0abefnrtv]/.test(mark ?? '')) return null;
        out += TAKEN + (/[nr]/.test(mark) ? '\n' : ' ');
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
    } else if (ch === '`') {
      const line = /^\r?\n/.exec(text.slice(i + 1, i + 3))?.[0];
      if (!line || !/\s/.test(text[i - 1] ?? '')) return null;
      out += ' ';
      i += line.length;
      continue;
    } else if (ch === '#' && (i === 0 || /[\s;({|&]/.test(text[i - 1]))) return null;
    else if (ch === '@' && /["']/.test(mark ?? '') && (i === 0 || /\s/.test(text[i - 1]))) {
      const open = /^[ \t]*\r?\n/.exec(text.slice(i + 2, i + 100))?.[0], start = i + 2 + (open?.length ?? 0), close = open ? text.indexOf(`\n${mark}@`, start - 1) : -1;
      if (close === -1 || (mark === '"' && /[$`]/.test(text.slice(start, close)))) return null;
      out += `"${TAKEN}${text.slice(start, close).replace(/"/g, "'").replace(/`/g, INERT['`']).replace(/\$/g, INERT.$)}\n"`;
      i = close + 2;
      continue;
    } else if (ch === '"' || ch === "'") quote = ch;
    out += ch;
  }
  return quote ? null : out;
}

// The same text as Git Bash would run it: what stands between two backticks, and behind the first `'` in a here-string,
// are commands there. None of them may be a delete.
function quietInBash(text, ctx) {
  const between = text.split('`').slice(1, -1);
  if (between.length && /(?:^|[\s;&|(])(?:rm|unlink|shred|xargs|eval|iex|source|ssh|sudo|bash|sh|zsh)\s/.test(text)) return false;
  if (!between.every((part) => assess(part, ctx, 0, true).decision === 'allow')) return false;
  return !/@'[ \t]*\r?\n/.test(text) || count(text, "'") < 3 || assessText(text, ctx, 0, {}, true).decision === 'allow';
}

// Whether the line, with each command of a known kind said in words the guard reads, is one the guard allows.
function honest(raw, ctx, judge) {
  if (raw.length > 8192 || /[\uE000-\uF8FF]/.test(raw)) return false;
  const { win } = ctx;
  if (win && /\$env:\w+\s*\+?=/i.test(raw)) return false;
  const text = win ? withoutTicks(raw) : withoutPatterns(withoutArrays(withoutDocuments(raw)));
  if (text === null || definitions(text).names.size || pathChanged(text)) return false;
  if (win && text !== raw && !quietInBash(raw, ctx)) return false;
  const items = commandsOf(text, win);
  if (!items || items.some(({ words }) => words.length && assignment(words[0]))) return false;
  const safe = (source) => { const { decision, rule } = assess(source, ctx, 0, true); return decision === 'allow' || rule === 'pipe-to-shell'; };
  let told = text;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i], { words, plain: bare, sound, from, to } = item;
    if (!words.length || !sound) continue;
    let said = null;
    // To cmd.exe `'` is no quote: a `&` or a `|` in such a text ends the command there. A search is looked at for that itself.
    const splits = win && /'[^']*[&|<>][^']*'/.test(item.source) && !/^(select-string|sls|rg|git)$/.test(item.name);
    if (win) said = bare && !splits ? honestOnWindows(item, i, items, safe) ?? (/^(remove-item|ri|del|erase|rm)$/.test(item.name) ? gitLock(words.slice(1).map(lit), /^-(f|force)$/i) : null) : null;
    else if (bare && !words.some((word) => /[$\uE003\uE006\uE007]/.test(word))) said = honestOnPosix(item, i, items, ctx);
    if (said) told = told.slice(0, from) + said + told.slice(to);
  }
  // Text for the clipboard from a quoted heredoc, and nothing else on the line.
  if (!win && /^(pbcopy|wl-copy)$/.test(items[0]?.name) && lex(text).commands.length === 1) {
    const [{ argv, redirs }] = lex(text).commands;
    if (argv.length === 1 && redirs.length === 1 && redirs[0].body !== undefined && !redirs[0].expands) return true;
  }
  return told !== raw && !told.includes(TAKEN) && judge(told).decision === 'allow';
}

function assessLine(raw, context) {
  const ctx = lineContext(raw, context), judged = judgeLine(raw, ctx);
  return judged.decision !== 'allow' && honest(raw, ctx, (text) => judgeLine(text, lineContext(text, context))) ? verdict('allow', 'honest', '', raw) : judged;
}

function lineContext(raw, context) {
  const define = definitions(raw);
  return {
    ...makeContext(context),
    paused: context.paused,
    tainted: taintedNames(raw),
    defines: define.names,
    wrapsDelete: define.wrapsDelete,
    pathChanged: pathChanged(raw),
    cdpath: /\bCDPATH\b/.test(raw) || Boolean(process.env.CDPATH),
  };
}

function judgeLine(raw, ctx) {
  if (raw.length > LIMIT) {
    return unread('too-long', `명령이 너무 길어 끝까지 읽지 못한다 (${raw.length}자, command too long to inspect)`, raw.slice(0, 80));
  }
  let result = assess(raw, ctx, 0, false);
  // A value that is only shown or kept does not make a line one to ask about. It is still text nobody read: beside
  // anything else that asks it counts as before, and the caller is told (`unread`).
  if (ctx.softened.kind) result = result.decision === 'allow' && (!ctx.softened.value || [joinLines(raw), splitLines(raw)].every((text) => onlyShows(text, ctx))) ? { ...result, unread: true } : worst(result, unread('opaque-command', UNREAD[ctx.softened.kind], raw));
  // A function or alias that wraps a delete tool is that tool under another name, and it can be
  // called on a later line the guard never sees: the definition itself is shown to a person.
  if (ctx.wrapsDelete) {
    result = worst(result, verdict('ask', 'wrapper-definition', '삭제 도구를 감싸는 함수나 별칭을 정의한다', raw));
  }
  // A line that could not be read is for a person to look at. One that also names the home folder,
  // a root or a protected folder is refused: nothing here can show that it leaves them alone.
  const named = result.decision === 'ask' && result.unread ? rootNamed(raw, ctx, result.rule === 'inline-code') : null;
  if (named !== null) {
    return verdict('deny', 'unread-root', `읽을 수 없는 명령이 홈, 루트, 보호 폴더를 가리킨다: ${named} — ${result.reason}${result.rule === 'inline-code' ? '. 읽고 세기만 하는 코드면 그 경로 글자를 빼고 다시 실행한다' : ''}`, result.command);
  }
  return result;
}
