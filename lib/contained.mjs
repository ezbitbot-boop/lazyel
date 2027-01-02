// Whether the host runs a shell call inside its own terminal sandbox: writes only in the project and temporary
// folders, no network. Two things have to agree. Before the call, the settings the host documents must not speak
// against it (`hostSandbox`). During the call, the line itself tries to write into the Lazyel home first and runs
// nothing when that works (`checkedLine`): a start option or a mode switched on the keyboard shows in no file, and a
// hook has no other way to see it. Whatever is not known is a no, and the question is asked as before.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { sessionDigest } from './hook-observation.mjs';

const SETTINGS_MAX = 1024 * 1024;
const MARKS = 'outside-sandbox', KEEP_MS = 24 * 60 * 60_000;
export const NOT_RUN = 97;

export const within = (root, path) => { const way = relative(root, path); return way === '' || (way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way)); };
// Folders a sandboxed command may write to beside the project.
export const temporary = (env = process.env) => [...new Set([tmpdir(), env.TMPDIR, env.TEMP, env.TMP, ...(process.platform === 'win32' ? [] : ['/tmp', '/private/tmp', '/var/tmp', '/private/var/tmp'])]
  .filter((dir) => typeof dir === 'string' && isAbsolute(dir)).map((dir) => resolve(dir)))];

const no = (why) => ({ known: false, on: false, why });
// `{ known, on, why }`. `known` false: nothing documented says either way.
// Only the CLI documents where its settings are. The app and the IDE keep theirs elsewhere, and a preset picked for one
// conversation is written nowhere.
export function hostSandbox(input, roots, env = process.env) {
  const given = typeof input.transcriptPath === 'string' ? input.transcriptPath.replace(/^~(?=[\\/])/, () => homedir()) : '';
  const [, folder] = /^(.*[\\/]\.gemini[\\/]antigravity-cli)[\\/]brain[\\/]/.exec(given) ?? [];
  if (!folder) return no('격리 설정이 있는 자리를 모른다');
  let settings;
  try {
    const file = join(folder, 'settings.json');
    if (statSync(file).size > SETTINGS_MAX) return no('설정 파일이 너무 크다');
    settings = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    return no(error.code === 'ENOENT' ? '설정 파일이 없다' : '설정 파일을 읽지 못했다');
  }
  const off = (why) => ({ known: true, on: false, why });
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return off('설정 파일의 꼴이 다르다');
  const { agentMode, enableTerminalSandbox: box, toolPermission, permissions = {} } = settings;
  if ((box !== undefined && typeof box !== 'boolean') || [agentMode, toolPermission].some((value) => value !== undefined && typeof value !== 'string')) return off('설정 값의 꼴이 다르다');
  // Turbo turns the sandbox off and wins over `auto`.
  if (toolPermission === 'always-proceed') return off('모두 허용(always-proceed) 모드다');
  if (box === false && agentMode !== 'auto') return off('격리를 꺼 두었다');
  const allowed = permissions?.allow ?? [];
  if (!Array.isArray(allowed) || allowed.some((rule) => typeof rule !== 'string')) return off('허용 규칙의 꼴이 다르다');
  const places = [...roots, ...temporary(env)];
  for (const rule of allowed) {
    const [, action, target] = /^\s*(\w+)\s*\(([\s\S]*)\)\s*$/.exec(rule) ?? [];
    if (action === 'unsandboxed') return off('격리 밖에서 도는 명령을 허용해 두었다');
    if (action === 'read_url') return off('격리 안에서 나갈 수 있는 인터넷 주소를 허용해 두었다');
    if (action === 'write_file' && !(isAbsolute(target) && places.some((place) => within(place, resolve(target))))) return off('프로젝트 밖 쓰기를 허용해 두었다');
  }
  return box === true || agentMode === 'auto' ? { known: true, on: true, why: '' } : no('설정에 격리를 켰다는 말이 없다');
}

// Left to run outside by its own request. Anything but a plain no is a yes.
export const leavesSandbox = (args) => ![undefined, null, false, 'false', ''].includes(args?.BypassSandbox);

// ---- the line that looks for itself ----
const TOLD = '라젤: 격리 밖이라 실행하지 않았다. 같은 명령을 그대로 다시 부른다. 그때는 사람에게 묻는다.';
// The host runs PowerShell unless it was set up otherwise, and tells a hook nothing of it. `cmd` prints in the code page
// of the computer, so this is in plain letters.
const TOLD_CMD = 'Lazyel: not run, the shell is cmd and cannot tell whether it is in the sandbox. Call the same command with BypassSandbox: true, then a person is asked.';
const posixQuoted = (text) => `'${text.replaceAll("'", "'\\''")}'`;
const psQuoted = (text) => `'${text.replace(/['\u2018-\u201b]/g, '$&$&')}'`;
const frames = {
  posix: (mark) => [`if (: > ${posixQuoted(mark)}) 2>/dev/null; then echo ${posixQuoted(TOLD)}; (exit ${NOT_RUN}); else\n`, '\nfi'],
  // The line stands behind the check at the top level, so its exit code and its end are its own. Windows PowerShell and
  // `pwsh` read the front of it as a remark. `cmd` runs that front alone and ends there.
  powershell: (mark) => [`<# ver& echo ${TOLD_CMD}& exit ${NOT_RUN}& rem x #>New-Item -ItemType File -Force -ErrorAction SilentlyContinue -Path ${psQuoted(mark)} | Out-Null; if (Test-Path -LiteralPath ${psQuoted(mark)}) { Write-Output ${psQuoted(TOLD)}; exit ${NOT_RUN} }\n`, ''],
};
const FRAMED = new RegExp(String.raw`^(?:if \(: > '(?:[^'\n]|'\\'')*[\\/]${MARKS}[\\/][a-f0-9]{64}'\) 2>/dev/null; then echo '[^'\n]*'; \(exit ${NOT_RUN}\); else\n([\s\S]*)\nfi`
  + String.raw`|<# ver& echo [^\n]*[\\/]${MARKS}[\\/][a-f0-9]{64}'\) \{[^\n]*\n([\s\S]*))$`);

const markOf = (home, conversationId) => join(home, MARKS, sessionDigest(conversationId) ?? 'none');
// A line of this conversation was seen to run outside.
export const seenOutside = (home, conversationId) => existsSync(markOf(home, conversationId));

// The same line, which runs only where it cannot write into the Lazyel home. This process has just written there, so a
// full disk or a closed folder does not look like a sandbox. null: the line cannot be framed.
export function checkedLine(line, home, conversationId, { windows = process.platform === 'win32' } = {}) {
  if (!sessionDigest(conversationId)) return null;
  const mark = markOf(home, conversationId), dir = join(home, MARKS);
  if (/[\0\r\n]/.test(mark)) return null;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir).isDirectory()) return null;
  const probe = join(dir, `try-${process.pid}`);
  writeFileSync(probe, '', { mode: 0o600 });
  rmSync(probe);
  for (const name of readdirSync(dir)) {
    try { if (Date.now() - statSync(join(dir, name)).mtimeMs > KEEP_MS) rmSync(join(dir, name), { force: true }); } catch { /* another hook was first */ }
  }
  const [front, back] = frames[windows ? 'powershell' : 'posix'](mark), framed = `${front}${line}${back}`;
  // `param` and `using` may only stand first.
  return (windows ? !/^\s*(?:param|using)\b/i.test(line) : isWhole(framed)) ? framed : null;
}
// Whether a shell still finds the end of the frame behind the line: not where the line ends in `\`, leaves a heredoc open or
// is a remark alone. The shell is asked to read it (`-n`), which runs nothing.
function isWhole(text) {
  const shell = ['/bin/bash', '/usr/bin/bash', '/usr/local/bin/bash', '/bin/sh'].find((path) => existsSync(path));
  return Boolean(shell) && spawnSync(shell, ['-n', '-c', text], { stdio: 'ignore', timeout: 2000, env: { PATH: '/usr/bin:/bin' } }).status === 0;
}
// What the model called, from a line as `checkedLine` wrote it. The host may show either.
export const calledLine = (line) => { const found = line.includes(MARKS) ? FRAMED.exec(line) : null; return found ? found[1] ?? found[2] : line; };

// ---- what no snapshot brings back ----
// Sandbox or not, a person decides about what goes to another machine, a database or the rest of this computer, and
// about the history of the project. Read off the text, so it finds only what the text says. What it does not say, the
// sandbox still keeps in the folder.
// A program by its name where one is run: first in a command, or first in a list a script hands on (`run(['gh', …`).
const RUN = String.raw`(?:(?:^|[;&|\n{]|\$\(|\b(?:sudo|exec|env|time|nohup|xargs|then|do|else|eval)\s)\s*["']?|[(\[]\s*["'])`;
const LEAVES = new RegExp([
  String.raw`\bgit\b[^\n;|&]{0,80}\bpush\b|\bgh["',\s]+(?!--?(?:help|version)\b)\w|\b(?:npm|pnpm|yarn|cargo|gem|poetry|uv|vsce|nuget)["',\s]+(?:publish|push|unpublish)\b|\btwine\b`,
  String.raw`\b(?:ssh|scp|sftp|rsync|rclone|ftp|telnet|psql|mysql|mysqldump|mongosh?|redis-cli|sqlcmd|cockroach|docker|podman|kubectl|helm|terraform|ansible|aws|gcloud|gsutil|az|heroku|vercel|netlify|wrangler|firebase|supabase|glab|flyctl|pulumi|cloudflared|ngrok|doctl|s3cmd|ncat|netcat|socat|sendmail|huggingface-cli)(?:\.exe)?["',\s]+[-\w"'$]`,
  // Short names are words as well: only where something is run.
  String.raw`${RUN}(?:hub|fly|nc|mail|mailx|mutt|msmtp|bq|cdk|sam|sls|serverless|railway|surge|eas|fastlane|brew|sudo|port|apt|apt-get|dnf|yum|pacman|snap|winget|choco|scoop)(?:\.exe)?(?:["']\s*,|\s+[-\w"'$./])`,
  // Programs for the whole computer.
  String.raw`\b(?:npm|pnpm|yarn|bun)\b[^\n;|&]{0,80}(?:\s|["'])(?:-g|--global|--location=global)\b|\byarn["',\s]+global\b|\bpipx?["',\s]+uninstall\b`,
  String.raw`\b(?:psycopg2?|pymysql|MySQLdb|mysql\.connector|pymongo|sqlalchemy|pyodbc|cx_Oracle|oracledb|asyncpg|DROP\s+(?:DATABASE|TABLE|SCHEMA)|TRUNCATE\s+TABLE)\b`,
  // The network: what a script loads for it, what it calls, and a folder of another computer (`\\\\host\\share`).
  String.raw`\b(?:import|from)[ \t]+(?:[\w.]+(?:[ \t]+as[ \t]+\w+)?[ \t]*,[ \t]*)*(?:requests|httpx|aiohttp|httplib2|urllib3|urllib\.request|http\.client|http\.server|socketserver|smtplib|ftplib|imaplib|poplib|telnetlib|nntplib|xmlrpc|websockets?|paramiko|fabric|boto3|botocore|redis|pika|kafka|zmq|grpc|tweepy|slack_sdk|telegram|discord|google\.cloud|azure)\b`,
  String.raw`\bfrom[ \t]+urllib[ \t]+import\b[^\n]*\brequest\b|\bfrom[ \t]+http[ \t]+import\b|\bfrom[ \t]+socket[ \t]+import\b|\burllib\.request\b|\burlopen\b|\brequests\.\w|\bsocket\.(?:socket|create_connection|create_server)\b`,
  String.raw`(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"](?:(?:node:)?(?:net|https?|http2|tls|dgram|dns)(?:/promises)?|axios|got|node-fetch|undici|superagent|ky|ws|socket\.io(?:-client)?|nodemailer|pg|mysql2?|mongodb|mongoose|redis|ioredis|@aws-sdk/[\w-]+|@octokit/[\w-]+|@google-cloud/[\w-]+|@slack/[\w-]+)['"/]`,
  String.raw`(?<![.\w-])(?:fetch)(?=\s*(?:[(;,)]|$))|\b(?:XMLHttpRequest|(?:Web|Http|Tcp|Smtp)Client|UploadFile|DownloadFile|DownloadString|Invoke-(?:WebRequest|RestMethod)|iwr|irm|curl|wget|curl_init|fsockopen|ftp_connect|Send-MailMessage|Deno\.(?:connect|serve|listen)\w*|Bun\.(?:connect|serve))\b`,
  String.raw`\b(?:net/(?:https?|ftp|smtp|ssh|scp)|open-uri|LWP|HTTP::Tiny|IO::Socket|Net::\w+)\b|["'](?:\\{2,4}|//)[\w.-]+[\\/]+\w`,
  // A command put into letters nobody can read.
  String.raw`\b(?:powershell|pwsh)(?:\.exe)?\b[^\n]*\s[-/]e(?:c|nc\w*)?\s+["']?[A-Za-z0-9+/=]{6,}`,
  String.raw`\b(?:taskkill|stop-process|killall|pkill|shutdown|restart-computer|stop-computer|launchctl|systemctl|crontab|schtasks|osascript|winreg|stop-service|sc\.exe|setx)\b|\breg(?:\.exe)?["',\s]+(?:add|delete)\b|\bHK(?:LM|CU|EY_)|\bos\.kill(?:pg)?\b|\bdefaults["',\s]+(?:write|delete)\b`,
  // The same without quotes, as PowerShell takes it.
  ...(process.platform === 'win32' ? [String.raw`[\s=(,]\\\\[\w.-]+\\[\w$]`] : []),
].join('|'), 'i');
// An address on another machine. Names of formats are spelled like one and are none.
const ADDRESS = /\b(?:https?|ftps?|sftp|wss?|s3|gs|ssh|git|smtps?|imaps?|postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?|amqps?):\/\/(?!(?:[^\s/@'"]*@)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?![\w.])|(?:www\.w3\.org|schemas\.openxmlformats\.org|schemas\.microsoft\.com|json-schema\.org|purl\.org)\b)|\bgit@[\w.-]+:/i;
const CHANGES = /remove|unlink|rmtree|rmdir|rimraf|rename|replace\s*\(|\bmove|\bcopy|write(?!-(?:host|output|error|warning|verbose|debug|information|progress)\b)|truncate|delete|\bopen\s*\([^)\n]*,\s*(?:mode\s*=\s*)?["'][rb+]*[wax+]|mkdir|makedirs|chmod|chown|(?:set|add|clear|new|out)-(?:content|item|file)|[^-=]>|subprocess|\bsystem\b|popen|spawn|\bexec|\b(?:rm|rd|del|ri|erase|mv|cp|ln|touch|tee)\b|\b(?:rm|cp|append\w*|symlink|link)(?:Sync\b|_\w)/i;
const HISTORY = /(?:^|[\\/"'`\s(=])\.git(?:[\\/"'`\s),;]|$)/m;

// A path that starts at the top of a disk, in the home folder or above where it stands. In quotes it may hold blanks.
const TOP = String.raw`(?:(?<![\w.\\/])[A-Za-z]:[\\/]{1,2}|(?<![\w.\\/$)}~*<:%])\/(?=[\p{L}\p{N}_.])|(?<![\w.\\/~])~(?=[\\/\s"'\x60;|&),\]]|$)|(?<![\w.])\.\.(?=[\\/"'\x60\s),;]|$)|\$\{?(?:env:)?(?:HOME|USERPROFILE|APPDATA|LOCALAPPDATA)\b\}?|%(?:USERPROFILE|HOMEPATH|APPDATA|LOCALAPPDATA)%)`;
const QUOTED = new RegExp(String.raw`^${TOP}[^"'\x60\n]*(?=["'\x60])`, 'iu');
const OUTWARD = new RegExp(String.raw`${TOP}(?:\\ |[^\s"'\x60|;&<>(),\]}])*`, 'giu');
const HOMES = /\bexpanduser\s*\(|\b(?:Path\.home|homedir|UserHomeDir)\s*\(|environ[^\n]{0,20}(?:HOME|USERPROFILE|APPDATA)|\bGetFolderPath\b/i;

// What stands before a path that is only run: a command, its interpreter, the first of a list a script hands on.
const IS_RUN = /(?:(?:^|[;&|\n{]|\$\(|\b(?:then|do|else|exec|env|time|nohup|sudo)\s)\s*(?:&\s*)?(?:(?:python[\d.]*|py|node|bash|sh|zsh|ruby|perl)(?:\.exe)?["']?\s+(?:-\w+\s+)*)?|\b(?:run|call|Popen|check_output|check_call|spawn(?:Sync)?|execFile(?:Sync)?|exec(?:Sync)?|system|popen)\s*\(\s*\[?\s*)["']?$/;
// A name the shell is given for a program. Where the name is used the program stands in the filled text (`withValues`).
const IS_NAMED = /(?:^|[\s;{])\$?(\w+)[ \t]*=[ \t]*["']?$/;
const PROGRAM = /\.exe$|[\\/]bin[\\/][^\\/\s]+$/i;
// What stands before a path that is only read.
const IS_READ = new RegExp([
  String.raw`(?:\b(?:read\w*|ReadAll\w+|load_workbook|listdir|scandir|walk|i?glob|exists(?:Sync)?|isfile|isdir|getsize|l?stat(?:Sync)?|basename|dirname)\s*\(\s*(?:\w+\s*=\s*)?[rbuf]{0,2}["'\x60])$`,
  String.raw`(?:\bfrom|\bimport|\brequire)\s*\(?\s*["']$`,
  String.raw`(?:^|[;&|\n{(]|\$\()\s*(?:cat|head|tail|less|grep|egrep|rg|wc|ls|stat|file|diff|cmp|cut|jq|test|\[\[?|du|md5|md5sum|shasum|sha256sum|source|get-content|gc|type|get-childitem|gci|dir|test-path|select-string|import-csv|get-item|get-filehash|resolve-path)(?=\s)(?!\s*[=(])[^;&|\n>]*$`,
  String.raw`<\s*["']?$`,
].join('|'), 'iu');
// `open(path)` and `Path(path)` say behind the path what they are for.
const MAY_OPEN = /\b(?:open|fopen|Path|PurePath)\s*\(\s*(?:file\s*=\s*)?[rbuf]{0,2}["']$/i;
const ONLY_READ = /^["']\s*(?:,\s*(?:(?:mode\s*=\s*)?["'][rbtU]+["']|(?:encoding|errors|newline|buffering)\s*=\s*[^,()]+))*\s*\)(?!\s*(?:\/|\.(?!(?:read\w*|exists|is_\w+|stat|iterdir|r?glob|name|stem|suffix|open\(\))\b)))/;

// The folders at the top of this disk: a word like `/users/list` in a web server is none of them.
let tops = null;
const atTop = (word) => { tops ??= new Set(readdirSync(resolve(sep))); return tops.has(/^[\\/]+([^\\/]+)/.exec(word)?.[1]); };

// The paths of a text that lead out of `places` and are neither only read nor only run.
function leadsOutside(text, { dir, places }) {
  const home = homedir();
  const isInside = (given) => {
    const word = given.replaceAll('\\ ', ' ').replace(/^(?:~|\$\{?(?:env:)?(?:HOME|USERPROFILE)\b\}?|%(?:USERPROFILE|HOMEPATH)%)/i, () => home).replace(/[:.]+$/, (end) => (/^\.\.$/.test(end) ? end : ''));
    if (/^(?:\/dev\/(?:null|stdout|stderr|tty)|[\\/][^\\/]{0,2})$/.test(word)) return true;
    if (/^[$%]/.test(word) || (sep === '/' && /^[A-Za-z]:/.test(word))) return false;
    if (/^[\\/]/.test(word) && !atTop(word)) return true;
    return places.some((place) => within(place, resolve(dir ?? '/', word.replaceAll('\\', sep))));
  };
  for (const found of text.matchAll(OUTWARD)) {
    const [word] = found, before = text.slice(Math.max(0, found.index - 400), found.index), quote = /["'`]$/.exec(before);
    const whole = quote ? QUOTED.exec(text.slice(found.index, found.index + 1000))?.[0] ?? word : word;
    if (isInside(whole) || (whole !== word && isInside(word) && !/\s/.test(whole))) continue;
    const after = text.slice(found.index + whole.length, found.index + whole.length + 300);
    if (IS_RUN.test(before) || IS_READ.test(before) || (MAY_OPEN.test(before) && ONLY_READ.test(after))) continue;
    const named = PROGRAM.test(whole) && IS_NAMED.exec(before)?.[1];
    if (named && new RegExp(String.raw`\$\{?${named}\b`, 'i').test(text)) continue;
    return true;
  }
  return false;
}

// `X=git; $X push` and `$x = 'git'; & $x push` with the values the text gives its names, behind the text as it is.
function withValues(text) {
  const values = new Map([...text.matchAll(/(?:^|[\s;(])\$?([A-Za-z_]\w{0,40})[ \t]*=[ \t]*(?:"([^"\n$]{1,200})"|'([^'\n]{1,200})'|([\w./\\:-]{1,200}))/g)].slice(0, 50).map(([, name, a, b, c]) => [name.toLowerCase(), a ?? b ?? c]));
  const filled = values.size ? text.replace(/(?:&[ \t]*)?\$\{?([A-Za-z_]\w{0,40})\}?(?![ \t]*=(?!=))/g, (word, name) => (values.has(name.toLowerCase()) ? `"${values.get(name.toLowerCase())}"` : word)) : text;
  return filled === text ? text : `${text}\n${filled}`;
}

const CODE_FILE = /\.(?:[cm]?[jt]sx?|pyw?|sh|bash|zsh|ps1|psm1|bat|cmd|rb|pl|php)$/i, CODE_MAX = 256 * 1024;
// Whether a text runs or loads this file: by its name with the ending, or by its bare name where something is loaded.
function calls(text, file) {
  const name = basename(file), bare = name.replace(/\.\w+$/, ''), stem = /^(?:index|__init__)$/.test(bare) ? basename(dirname(file)) : bare;
  const word = (one) => `(?<![\\p{L}\\p{N}_])${one.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`;
  return new RegExp(`${word(name)}|\\b(?:import|from|require|source)\\b[^\\n;]*${word(stem)}`, 'u').test(text);
}

// What may take something away wherever it points, and what runs a text made on the way. Without a sandbox no reading of the
// paths is enough for these: the place may be put together while it runs.
const LOSES = new RegExp([
  String.raw`\b(?:rmtree|unlink(?:Sync)?|rimraf|removedirs|rmdir(?:Sync)?|rm(?:Sync)?|rd|del|erase|ri|remove-item|clear-(?:content|item|disk)|format-volume|diskpart|mkfs|truncate|shred|trash|send2trash)\b`,
  String.raw`\b(?:os|fs|shutil|Path|File|Directory|FileUtils)\b[^\n]{0,80}\.\s*(?:remove|delete|move|rename|replace)\w*\s*\(|\.(?:Delete|MoveTo|Kill)\s*\(|::(?:Delete|Move|Replace)\b|\b(?:move|rename)-item\b|\bshutil\b[^\n]{0,20}\bimport\b`,
  String.raw`\b(?:eval|exec|execSync|execFile\w*|spawn\w*|popen|compile|__import__|getattr|importlib|import_module|subprocess|child_process|ctypes)\b|\b(?:system|Function)\s*\(`,
  String.raw`\b(?:invoke-expression|iex|scriptblock|start-process|saps|start-job|forfiles|mklink|(?:set|new)-(?:alias|variable)|sal|nal|junction|encodedcommand|cscript|wscript|mshta|rundll32|regsvr32)\b|\.Invoke\s*\(|\.\$|&\s*\(|\b(?:cmd|powershell|pwsh|bash|sh|zsh)(?:\.exe)?["']?\s+(?:[-/]\w+\s+)*[-/](?:c|k|e\w*)\b`,
  String.raw`\b(?:DROP|DELETE\s+FROM|TRUNCATE)\b|\bgit\b[^\n]{0,80}\b(?:reset|clean|checkout|restore|stash|push|rebase|filter-\w+|reflog|gc|branch|tag|update-ref)\b`,
].join('|'), 'i');
export function loses(given, { files = [] }, seen = new Set()) {
  const text = withValues(given.replace(/^[ \t]*(?:#|\/\/).*$/gm, ''));
  if (LOSES.test(text)) return true;
  for (const file of files) {
    if (seen.has(file) || !CODE_FILE.test(file) || !calls(text, file)) continue;
    seen.add(file);
    try { if (statSync(file).size > CODE_MAX || loses(readFileSync(file, 'utf8'), { files }, seen)) return true; } catch { return true; }
  }
  return false;
}

// Why a person still decides about this text, or null. `dir`: where its relative paths start. `files`: files this
// conversation wrote; the code among them that the text runs or loads is read as well. `history`: whether Git's own folder counts.
export function goesOut(given, { dir, roots, env = process.env, files = [], history = true }, seen = new Set()) {
  // A remark does nothing.
  const text = withValues(given.replace(/^[ \t]*(?:#|\/\/).*$/gm, ''));
  if (LEAVES.test(text) || ADDRESS.test(text)) return '다른 컴퓨터·데이터베이스·시스템에 닿거나 글을 감췄다';
  if (/\.lazyel(?![\w-])/i.test(text)) return '라젤 기록(.lazyel)을 가리킨다';
  if (history && CHANGES.test(text) && HISTORY.test(text)) return 'Git 기록(.git)을 가리킨다';
  if (HOMES.test(text)) return '홈 폴더를 가리킨다';
  if (leadsOutside(text, { dir, places: [...roots, ...temporary(env)] })) return '프로젝트 밖을 가리킨다';
  for (const file of files) {
    if (seen.has(file) || !CODE_FILE.test(file) || !calls(text, file)) continue;
    seen.add(file);
    let code;
    try { if (statSync(file).size > CODE_MAX) return '방금 쓴 코드가 커서 다 읽지 못했다'; code = readFileSync(file, 'utf8'); } catch { continue; }
    const why = goesOut(code, { dir, roots, env, files, history }, seen);
    if (why) return why;
  }
  return null;
}
