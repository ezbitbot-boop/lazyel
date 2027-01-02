// PreToolUse: the values go back in where the call stays on this machine: a file written inside the project, the name of a
// file to open, a word to search for, and a command made only of programs that read or write text here. What is sent
// out (git commit, curl, an MCP or web call, a message to another agent) keeps its tokens. Where a token would end up
// as text in a file or be compared with the real data, the call is refused with what to do instead: a report with
// `[전화-1]` in it, or a count of 0, would look finished.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import { ROOT, lazyelHome, oneLine, sha256 } from '../util.mjs';
import { commandName, parseCommands, takesLine } from '../guards/destructive.mjs';
import { readsOnly } from '../guards/python-reads.mjs';
import { parseToolEffect } from '../file-tool-input.mjs';
import { isHostTool, isMcpTool, mcpEffects } from '../mcp-call.mjs';
import { placeOf } from '../places.mjs';
import { isReadTool, isWriteTool } from '../tool-routes.mjs';
import { maskSettings } from './settings.mjs';
import { maskId, maskText, restoreText } from './text.mjs';
import { TOKEN, changeVault, hasToken, nearTokens, openVault, vaultDir } from './vault.mjs';
import { mendWritten, namesIn, noteWaiting, writeFailed } from './waiting.mjs';
import { strictAnswer, within } from './strict.mjs';

const CLI = `node "${join(ROOT, 'bin', 'lazyel')}"`;
const deny = (reason) => ({ answer: { decision: 'deny', reason: `Lazyel 가림: ${reason}` } });
const LOST = (lost) => deny(`기록에 없는 표 ${[...new Set(lost)].slice(0, 5).join(', ')}이 있다. 자료를 다시 읽고 거기 나온 표를 그대로 쓴다`);
const OUTSIDE = '프로젝트 밖 파일에는 실제 값을 넣지 않는다. 프로젝트 안 파일에 쓴다';
const BY_FILE = '이 호출에는 실제 값을 넣지 않는다. 글은 파일 도구로 프로젝트 안에 쓰고, 값으로 찾거나 셈할 때는 파일 도구로 스크립트를 써서(파일에는 실제 값이 들어간다) 그 파일을 실행한다';
const BY_NAME = '이름에 가린 표가 있는 파일은 이름으로 열거나 만들지 않는다. 명령에서 이름의 다른 부분과 *로 가리킨다';
// What a person reads beside the call, not what the call does.
const ASIDE = /metadata|summary|description|instruction|explanation|action|toolname/i;

const LOCAL = new Set(['cat', 'head', 'tail', 'wc', 'sort', 'uniq', 'cut', 'tr', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'jq', 'diff', 'cmp', 'comm', 'join',
  'paste', 'column', 'nl', 'ls', 'stat', 'file', 'test', '[', 'cd', 'pwd', 'true', ':', 'echo', 'printf', 'tee', 'mkdir', 'touch', 'cp', 'mv', 'awk', 'gawk', 'sed', 'find', 'basename', 'dirname',
  'get-content', 'select-string', 'measure-object', 'get-childitem', 'sort-object', 'select-object', 'where-object', 'findstr', 'type', 'dir']);
const PRINTS = new Set(['echo', 'printf', 'cat', 'tee']);
const PYTHON = /^(?:python[\d.]*|py)$/;
const LOCAL_GIT = new Set(['add', 'diff', 'log', 'show', 'status', 'blame', 'grep', 'mv', 'rm', 'ls-files', 'restore', 'checkout']);
const SENDS = new Set(['git', 'gh', 'glab', 'curl', 'wget', 'http', 'https', 'xh', 'ssh', 'scp', 'sftp', 'rsync', 'ftp', 'nc', 'ncat', 'telnet', 'mail', 'mailx', 'sendmail', 'msmtp', 'mutt',
  'aws', 'gcloud', 'gsutil', 'az', 'kubectl', 'docker', 'npm', 'pnpm', 'yarn', 'invoke-webrequest', 'invoke-restmethod', 'iwr', 'irm', 'send-mailmessage', 'agy', 'open', 'start', 'xdg-open', 'osascript']);
const gitSub = (argv) => { let i = 1; while (/^-/.test(argv[i] ?? '')) i += /^-[cC]$/.test(argv[i]) ? 2 : 1; return argv[i]; };
const sends = ({ argv }) => { const name = commandName(argv[0] ?? ''); return name === 'git' ? !LOCAL_GIT.has(gitSub(argv)) : SENDS.has(name); };

function rootsOf(input) {
  return [input.cwd, ...(input.workspacePaths ?? [])].filter((path) => typeof path === 'string' && path).map((path) => placeOf(path) ?? resolve(path));
}
const expand = (path) => path.replace(/^~(?=$|[\\/])/, homedir());
function inside(input, path, dir) {
  const full = isAbsolute(expand(path)) ? expand(path) : dir ? resolve(dir, path) : null, place = full && placeOf(full);
  // What git keeps in its own folder goes out with the next push.
  return Boolean(place) && !place.split(sep).includes('.git') && rootsOf(input).some((root) => within(root, place));
}

const holds = (value) => (typeof value === 'string' ? hasToken(value) : Boolean(value) && typeof value === 'object' && Object.values(value).some(holds));

// Each string a call works with, tokens replaced; the whole top-level argument is handed back, as the host merges them by name.
function restoreArgs(args, vault, wanted) {
  const overwrite = {}, lost = [];
  const walk = (value) => {
    if (typeof value === 'string') { const back = restoreText(value, vault); lost.push(...back.lost); return back.text; }
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, ASIDE.test(key) ? inner : walk(inner)]));
    return value;
  };
  for (const [key, value] of Object.entries(args ?? {})) {
    if (ASIDE.test(key) || !wanted(key)) continue;
    const back = walk(value);
    if (JSON.stringify(back) !== JSON.stringify(value)) overwrite[key] = back;
  }
  return { overwrite, lost };
}

// Where a token stands in a shell line: in quotes, bare, or in the body of a heredoc.
function standing(line, at) {
  for (const m of line.matchAll(/<<-?\s*(['"]?)([A-Za-z_]\w*)\1[^\n]*\n/g)) {
    const from = m.index + m[0].length, end = new RegExp(`^\\t*${m[2]}[ \\t]*$`, 'm').exec(line.slice(from));
    if (at >= from && at < from + (end?.index ?? Infinity)) return m[1] ? 'body' : 'open-body';
  }
  let quote = '';
  for (let i = 0; i < at; i += 1) {
    if (line[i] === '\\' && quote !== "'") i += 1;
    else if (quote ? line[i] === quote : /['"]/.test(line[i])) quote = quote ? '' : line[i];
  }
  return quote ? 'quoted' : 'bare';
}
// A value may only be letters there: nothing a shell or a pattern reads as more.
const fits = (value, where) => where === 'body' || (where === 'bare' ? /^[\p{L}\p{N}.,@+_/:-]+$/u : /^[\p{L}\p{N} .,@+_/:()·-]+$/u).test(value);

const isOut = ({ op, target }) => op.includes('>') && op !== '>&' && !/^(?:\/dev\/(?:null|stdout|stderr|tty)|nul|\$null)$/i.test(target);
const POWERSHELL_WRITES = /^(?:set-content|add-content|out-file|tee-object|new-item|export-csv)$/;
// Where a command puts its words down: redirects, and the files of the programs that are given them by name.
function outsOf({ argv, redirs }) {
  const name = commandName(argv[0] ?? ''), words = argv.slice(1);
  return [...redirs.filter(isOut).map(({ target }) => target),
    ...(name === 'tee' || name === 'sponge' ? words.filter((word) => !word.startsWith('-')) : name === 'dd' ? words.filter((word) => word.startsWith('of=')).map((word) => word.slice(3))
      : POWERSHELL_WRITES.test(name) ? [words.find((word, i) => !word.startsWith('-') && (i === 0 || /^-(?:file)?path$|^-literalpath$/i.test(words[i - 1]))) ?? '?'] : [])];
}
const heldIn = ({ argv, redirs }) => [...argv, ...redirs.flatMap(({ body, target }) => [body ?? '', target])].filter((word) => hasToken(word));
const tokenCount = (words) => words.reduce((n, word) => n + [...word.matchAll(TOKEN)].length, 0);
// With what stands inside `bash -c "…"`.
const leaves = (commands, depth = 0) => commands.flatMap((command) => (depth < 3 && takesLine(commandName(command.argv[0] ?? '')) && command.argv.slice(1).some((word) => /\s/.test(word))
  ? [{ ...command, argv: command.argv.slice(0, 1) }, ...command.argv.slice(1).filter((word) => /\s/.test(word)).flatMap((word) => leaves(parseCommands(word), depth + 1).map((one) => ({ ...one, depth: 1 })))] : [command]));
const pipelines = (commands) => commands.reduce((all, command) => { if (/^\|&?$/.test(command.before) && all.length) all.at(-1).push(command); else all.push([command]); return all; }, []);

// A line that holds tokens and writes files. null: it writes none. `files`: nothing but words put into files of the project, and which
// names go into which (`added`: behind what is there already). Otherwise `target`: a tokens' word may end up there, and the line does more than write.
function fileLine(input, line, vault) {
  const commands = leaves(parseCommands(line)), target = commands.flatMap(outsOf)[0];
  if (target === undefined) return null;
  const files = new Map(), added = new Set();
  let dir = typeof input.toolCall.args.Cwd === 'string' && input.toolCall.args.Cwd || input.cwd, plain = tokenCount(commands.flatMap(heldIn)) === tokenCount([line]);
  for (const pipe of pipelines(commands)) {
    const names = namesIn(pipe.flatMap(heldIn).join('\n')), outs = pipe.flatMap(outsOf), name = commandName(pipe[0].argv[0] ?? '');
    plain &&= pipe.every(({ argv, depth }) => depth === 0 && (PRINTS.has(commandName(argv[0] ?? '')) || pipe.length === 1 && /^(?:mkdir|cd|true|:|pwd|ls)$/.test(commandName(argv[0] ?? ''))));
    if (!plain) break;
    if (name === 'cd') dir = pipe[0].argv[1] && !/[$`]/.test(pipe[0].argv[1]) ? resolve(dir ?? '/', expand(pipe[0].argv[1])) : null;
    if (!names.size) continue;
    // Words for the model beside the writing.
    if (!outs.length && pipe.every(({ argv }) => /^(?:echo|printf)$/.test(commandName(argv[0])))) continue;
    if (!outs.length || pipe.some(({ argv }) => commandName(argv[0]) === 'cat' && argv.some(hasToken)) || outs.some((out) => /[$`*?]/.test(out) || hasToken(out) || !inside(input, out, dir))) { plain = false; break; }
    const adds = pipe.some(({ argv, redirs }) => redirs.some(({ op }) => op.includes('>>')) || commandName(argv[0]) === 'tee' && argv.some((word) => /^(?:-\w*a\w*|--append)$/.test(word)));
    for (const out of outs) {
      const path = placeOf(isAbsolute(expand(out)) ? expand(out) : resolve(dir, out));
      if (adds) added.add(path);
      files.set(path, new Set([...files.get(path) ?? [], ...[...names].filter((one) => vault.value(one) !== undefined)]));
    }
  }
  return plain ? { target, files, added } : { target };
}

function restoreCommand(input, line, vault, settings) {
  const lost = restoreText(line, vault).lost;
  if (lost.length) return LOST(lost);
  if (restoreText(line, vault).text === line) return null;
  const commands = parseCommands(line), all = leaves(commands), writes = fileLine(input, line, vault);
  if (writes?.files && settings.restore === 'disk') {
    for (const [path, names] of writes.files) if (writes.added.has(path) && spelledIn(path, names)) return deny(OWN);
    return { files: writes.files };
  }
  if (writes && (settings.restore === 'disk' || all.some(sends))) return deny(`이 줄대로면 ${oneLine(writes.target, 120)}에 가린 표가 글자 그대로 남을 수 있다. 그 파일은 파일 쓰기 도구로 쓰고(그때 실제 값이 들어간다), 나머지 명령은 그다음에 따로 실행한다`);
  if (all.some(sends)) {
    // `grep '[전화-1]' a.csv && git push`: the search would look for the token itself. What prints it may only hand it to what sends it.
    return pipelines(all).some((pipe) => pipe.some((command) => heldIn(command).length) && pipe.some((command) => !sends(command) && command.argv.length && !(heldIn(command).length ? PRINTS : LOCAL).has(commandName(command.argv[0]))))
      ? deny('밖으로 내보내는 명령과 한 줄에 있으면 실제 값을 넣지 않는다. 이 PC에서 읽는 명령만 따로 실행한다') : null;
  }
  // `X='[전화-1]'; grep "$X" a.csv`: it stands where no command shows what becomes of it.
  if (tokenCount(all.flatMap(heldIn)) !== tokenCount([line])) return deny(BY_FILE);
  let odd = false;
  const back = line.replace(TOKEN, (given, slash, kind, n, spelling, at) => {
    const value = vault.value(`${kind}-${n}${spelling}`);
    if (value === undefined) return given;
    if (!fits(value, standing(line, at))) odd = true;
    return value;
  });
  const cwd = typeof input.toolCall.args.Cwd === 'string' && input.toolCall.args.Cwd || input.cwd;
  let dir = cwd, shownOnly = true;
  for (const { argv, redirs } of commands) {
    const name = commandName(argv[0] ?? ''), words = argv.slice(1);
    const code = PYTHON.test(name) ? (words[0] === '-c' ? words[1] : words[0] === '-' || !words.length ? redirs.find(({ body }) => body !== undefined)?.body : null) : null;
    const held = [...words, ...redirs.flatMap(({ body, target }) => [body ?? '', target])].filter((word) => hasToken(word));
    // A token that only names a file that is there.
    const names = held.length > 0 && held.every((word) => existsSync(resolve(dir ?? '/', restoreText(word, vault).text)));
    const text = (name === 'awk' || name === 'gawk') && words.some((word) => /\bsystem\s*\(|getline|\|/.test(word)) ? false
      : name === 'find' && words.some((word) => /^-(?:exec|execdir|ok|okdir|fprint\w*)$/.test(word)) ? false
      : LOCAL.has(name) || name === 'git' || code !== null && code !== undefined && readsOnly(restoreText(code, vault).text);
    if (!text && !names) return deny(BY_FILE);
    const outs = [...redirs.filter(({ op }) => op.startsWith('>') && op !== '>&').map(({ target }) => target), ...(name === 'tee' ? words.filter((word) => !word.startsWith('-')) : ['cp', 'mv'].includes(name) ? words.slice(-1) : [])]
      .filter((target) => target !== '/dev/null' && target !== 'nul');
    if (outs.some((target) => /[$`*?]/.test(target) || !inside(input, restoreText(target, vault).text, dir))) return deny(OUTSIDE);
    if (held.length && !(PRINTS.has(name) && !outs.length && !commands.some(({ redirs: r }) => r.some(({ op }) => op.startsWith('>'))) && !names)) shownOnly = false;
    if (name === 'cd') dir = words[0] && !/[$`]/.test(words[0]) ? resolve(dir ?? '/', expand(words[0])) : null;
  }
  // `echo "[전화-1]"`: nothing but text for the model.
  if (shownOnly && !writes) return null;
  if (odd) return deny(BY_FILE);
  return { overwrite: { CommandLine: back } };
}

// The person's own choices, and the list of values itself.
function ownThings(input, line, home, on) {
  const dir = vaultDir(home), name = input.toolCall?.name, cwd = input.toolCall?.args?.Cwd || input.cwd || '/';
  const hits = (word) => typeof word === 'string' && word.length < 4096 && !word.includes('\n') && within(placeOf(dir) ?? dir, placeOf(resolve(cwd, expand(word.replace(/^file:\/\//, '')))) ?? '');
  if (line === null) return existsSync(dir) && (isReadTool(name) || /search|list_dir/.test(name)) && parseToolEffect('read', input.toolCall.args).paths.some(hits) ? deny('가림 기록은 사람만 본다') : null;
  if (!/lazyel/i.test(line)) return null;
  const asks = (commands, depth = 0) => commands.some(({ argv, redirs }) => {
    if (existsSync(dir) && [...argv, ...redirs.map(({ target }) => target)].some((word) => word.includes('mask') && hits(word))) return true;
    const at = argv.findIndex((word, i) => i < 3 && /^lazyel(?:\.mjs)?$/i.test(basename(word.replaceAll('\\', '/'))));
    if (at !== -1 && argv[at + 1] === 'mask') return argv.length > at + 2 && !/^(?:status|probe)$/.test(argv[at + 2]);
    return depth < 3 && takesLine(commandName(argv[0] ?? '')) && argv.slice(1).some((word) => /\s/.test(word) && asks(parseCommands(word), depth + 1));
  });
  if (!asks(parseCommands(line))) return null;
  return on ? deny('가림 설정과 기록은 사람이 터미널에서 직접 바꾸고 본다') : { answer: { decision: 'force_ask', reason: 'Lazyel 가림: 가림 설정은 사람이 정한다' } };
}

// Words about to go into a file that were meant as a token and are none: the value behind them would be gone without a word. Refused
// once; the same text for the same file again means that the words are its own. A token whose value cannot go back whole is always refused.
const maybeNear = (args) => /[가-힣A-Za-z]\s?[-_ \u2010-\u2015\u2212\uff0d]?\s?[0-9０-９]/u.test(JSON.stringify(args).normalize('NFC'));
function vaultSlip(input, home, id, settings, vault) {
  const { name, args } = input.toolCall, line = name === 'run_command' ? parseToolEffect('command', args).line : null;
  if (!isWriteTool(name) && line === null) return null;
  const broken = vault.data.broken ?? [], texts = [];
  const walk = (value, key = '') => { if (ASIDE.test(key) || OLD(key) || PATHS(key)) return; if (typeof value === 'string') texts.push(value); else if (value && typeof value === 'object') for (const [inner, held] of Object.entries(value)) walk(held, Array.isArray(value) ? key : inner); };
  let paths = [];
  if (line === null) { walk(args); paths = parseToolEffect('write', args).paths.map((path) => resolve(input.cwd || '/', expand(path))); } else {
    const commands = leaves(parseCommands(line));
    if (!commands.flatMap(outsOf).length) return null;
    for (const command of commands) if (PRINTS.has(commandName(command.argv[0] ?? ''))) texts.push(...command.argv.slice(1), ...command.redirs.map(({ body }) => body ?? ''));
    paths = commands.flatMap(outsOf).map((path) => resolve(args.Cwd || input.cwd || '/', expand(path)));
  }
  const whole = texts.join('\n'), bad = [...namesIn(whole)].filter((one) => broken.includes(one));
  if (bad.length) return deny(`${bad.map((one) => `[${one}]`).join(', ')}의 값은 줄 번호 같은 다른 글자와 섞여 읽혀서 파일에 온전히 넣을 수 없다. 파일 읽기 도구나 cat으로 그 파일을 다시 읽고 새로 나온 표로 쓴다`);
  if (settings.mode === 'off') return null;
  const near = nearTokens(whole, vault);
  if (!near.length) return null;
  let there = '';
  for (const path of paths) try { there += readFileSync(path, 'utf8'); } catch { /* a new file */ }
  const slips = near.filter(([written]) => !there.includes(written));
  if (!slips.length) return null;
  const asked = sha256(JSON.stringify([paths, texts])), again = vault.data.near?.includes(asked);
  changeVault(home, id, (now) => {
    if (again) now.data.own = [...now.data.own ?? [], ...paths.flatMap((path) => slips.map(([written]) => `${placeOf(path) ?? path}\0${written}`))].slice(-200);
    else now.data.near = [...now.data.near ?? [], asked].slice(-200);
  }, settings);
  if (again) return null;
  return deny(`표를 조금 다르게 적었다: ${slips.slice(0, 5).map(([written, token]) => `${oneLine(written, 40)} → ${token}`).join(', ')}. 이대로면 실제 값이 들어가지 않는다. 표를 대괄호까지 그대로 적는다. 원래 그런 글이면 같은 호출을 한 번 더 한다`);
}

// null: nothing to do with this call. `answer`: it is refused. `input`, `overwrite`: the call as it will run.
export function openCall(input, env = process.env) {
  const home = lazyelHome(env), settings = maskSettings(home), id = maskId(input), { name, args } = input.toolCall ?? {};
  if (typeof name !== 'string' || !args || typeof args !== 'object') return null;
  const line = name === 'run_command' ? parseToolEffect('command', args).line : null;
  const on = settings.mode !== 'off';
  const own = ownThings(input, line, home, on);
  if (own) return own;
  // Most calls hold no token: the list of values is left alone for them.
  const writes = on && (isWriteTool(name) || line !== null && /[>|]/.test(line)) && maybeNear(args);
  const tokens = holds(args), vault = id && (tokens || writes || settings.mode === 'strict') ? openVault(home, id) : null;
  if (settings.mode === 'strict') {
    const probe = line !== null && line.trim() === `${CLI} mask probe`;
    const answer = strictAnswer(input, env, { home, id, settings, vault, probe, cli: CLI });
    if (answer) return { answer };
  }
  const slip = vault && vaultSlip(input, home, id, settings, vault);
  if (slip) return slip;
  // Tokens given out before the mode was turned off still have to be made good.
  if (!tokens || !vault || !Object.keys(vault.data.next).length) return null;
  let out = null;
  if (isWriteTool(name)) {
    const { overwrite, lost } = restoreArgs(args, vault, () => true);
    if (lost.length) return LOST(lost);
    if (!Object.keys(overwrite).length) return null;
    const { paths } = parseToolEffect('write', { ...args, ...overwrite }), pictures = input.artifactDirectoryPath;
    // The host's own notes for this conversation are shown in its window and may be kept elsewhere.
    if (typeof pictures === 'string' && pictures && paths.length && paths.every((path) => within(placeOf(expand(pictures)) ?? pictures, placeOf(resolve(input.cwd || '/', expand(path))) ?? ''))) return null;
    if (!paths.length || !paths.every((path) => inside(input, path, input.cwd))) return deny(OUTSIDE);
    out = { overwrite };
  } else if (isReadTool(name) || /^(?:grep_search|search_in_file|find_by_name|list_dir)$/.test(name)) {
    const { overwrite, lost } = restoreArgs(args, vault, (key) => /path|file|uri|query|pattern|dir/i.test(key));
    if (lost.length) return LOST(lost);
    out = Object.keys(overwrite).length ? { overwrite } : null;
  } else if (line !== null) {
    out = typeof args.CommandLine === 'string' ? restoreCommand(input, line, vault, settings) : hasToken(line) ? deny(BY_FILE) : null;
  } else if (isMcpTool(name) && mcpEffects(input.toolCall).calls.some((call) => isWriteTool(call.name))) {
    out = deny('MCP 도구에는 실제 값을 넣지 않는다. 파일은 파일 도구로 프로젝트 안에 쓴다');
  } else if (name === 'manage_task' || isHostTool(name) && mcpEffects(input.toolCall).calls.length) out = deny(BY_FILE);
  if (out?.files) return { input, files: out.files };
  if (!out?.overwrite) return out;
  const opened = { input: { ...input, toolCall: { ...input.toolCall, args: { ...args, ...out.overwrite } } } };
  if (settings.restore === 'overwrite') return { ...opened, overwrite: out.overwrite };
  return isWriteTool(name) ? untouched(input, args, vault) ?? { ...opened, files: filesOf(input, args, vault) } : deny(line !== null || !holdsIn(args, PATHS) ? BY_FILE : BY_NAME);
}

// Restoring on disk, after the write: the call goes out as the model made it, so its tokens have to fit what is there now.
const PATHS = (key) => /path|file|uri/i.test(key);
const OLD = (key) => /^(?:target|targetcontent|old\w*)$/i.test(key);
const holdsIn = (value, wanted) => Boolean(value) && typeof value === 'object' && Object.entries(value).some(([key, inner]) => (!ASIDE.test(key) && wanted(key) ? holds(inner) : typeof inner === 'object' && holdsIn(inner, wanted)));
function tokensOf(args, vault) {
  const names = new Set();
  const walk = (value, key = '') => {
    if (ASIDE.test(key)) return;
    if (typeof value === 'string') { for (const [, , kind, n, spelling] of value.matchAll(TOKEN)) if (vault.value(`${kind}-${n}${spelling}`) !== undefined) names.add(`${kind}-${n}${spelling}`); }
    else if (value && typeof value === 'object') for (const [inner, held] of Object.entries(value)) walk(held, Array.isArray(value) ? key : inner);
  };
  walk(args);
  return names;
}
const OWN = '이 파일에는 같은 꼴의 글이 이미 있어 어느 것을 되돌릴지 알 수 없다. 파일 전체를 다시 쓴다';
function spelledIn(path, names) {
  try { return [...namesIn(readFileSync(path, 'utf8'))].some((name) => names.has(name)); } catch { return false; /* a new file */ }
}
const wholeWrite = (name, args) => /^write_(?:to_)?file$/.test(name) && !args.Append && !args.append;

function untouched(input, args, vault) {
  if (holdsIn(args, PATHS)) return deny(BY_NAME);
  if (holdsIn(args, OLD)) return deny('바꿀 대상(Target)에 가린 표가 있으면 파일의 실제 글과 맞지 않는다. 표가 없는 둘레 글을 대상으로 삼거나 파일 전체를 다시 쓴다');
  if (wholeWrite(input.toolCall.name, args)) return null;
  const names = tokensOf(args, vault);
  for (const path of parseToolEffect('write', args).paths) {
    if (spelledIn(resolve(input.cwd || '/', expand(path)), names)) return deny(OWN);
  }
  return null;
}

const placesOf = (input, args) => parseToolEffect('write', args).paths.filter((path) => inside(input, path, input.cwd)).map((path) => placeOf(resolve(input.cwd || '/', expand(path))));
function filesOf(input, args, vault) {
  const names = tokensOf(args, vault);
  return new Map(names.size ? placesOf(input, args).map((path) => [path, names]) : []);
}

// Before the write: what it will hold, for a command that comes before the hook behind it (lib/mask/waiting.mjs).
export function noteFiles(input, files, env = process.env) {
  for (const [path, names] of files ?? []) noteWaiting(lazyelHome(env), maskId(input), path, names);
}

// After a write that held tokens, by a file tool or by a line that only writes: the files get the values. Returns what the model has to
// be told, or ''.
export function mendFiles(input, env = process.env) {
  const home = lazyelHome(env), id = maskId(input), { name, args } = input.toolCall, vault = openVault(home, id);
  if (maskSettings(home).restore !== 'disk' || !vault || vault.empty) return '';
  const files = name === 'run_command' ? fileLine(input, parseToolEffect('command', args).line, vault)?.files ?? new Map() : filesOf(input, args, vault);
  if (input.error && name !== 'run_command') { for (const path of files.keys()) writeFailed(home, id, path); return ''; }
  const left = [...files].filter(([path, names]) => names.size && !mendWritten(home, id, path, names, vault) && (name !== 'run_command' || existsSync(path)));
  return left.length ? '\n[라젤: 쓴 파일에 가린 표가 그대로 남았다. 사람에게 알린다.]' : '';
}

// What Lazyel itself says to the model about a call or a report.
export function closeReason(reason, input, env = process.env) {
  const home = lazyelHome(env), settings = maskSettings(home), id = maskId(input);
  if (!reason) return reason;
  try {
    if (settings.mode === 'off' && (!id || (openVault(home, id)?.empty ?? true))) return reason;
    return maskText(reason, { home, id, settings });
  } catch { return `${oneLine(reason.split(/[:：(\n]/, 1)[0], 120)} [가림]`; }
}
