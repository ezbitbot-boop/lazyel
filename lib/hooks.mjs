// Hook handlers for the three events Lazyel registers. Each returns the JSON the host expects.
// Without an open /lz run only the destructive guard and the record of closed runs have an opinion:
// a plain conversation stays plain.

import { recordHookObservation } from './hook-observation.mjs';
import { hasMultiWriteShape, oversizedWrite, parseToolEffect } from './file-tool-input.mjs';
import { bindToolGuards } from './tool-routes.mjs';
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, posix, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { HARD, ROOT, bytes, compareVersions, coreVersion, lazyelHome, oneLine, sha256 } from './util.mjs';
import { loadConfig } from './config.mjs';
import { parseModel, renderStone } from './elements.mjs';
import { mentionsPath } from './match.mjs';
import { assessCommand, commandName, parseCommands, splitCommands, stripWrappers } from './guards/destructive.mjs';
import { witnessSource } from './guards/source-figures.mjs';
import { isTestConfig } from './guards/tests-audit.mjs';
import { discoverAddons } from './registry.mjs';
import { approvedChecks, readVerifySkill } from './verify-skill.mjs';
import { NEXT, canonical, checkKey, differentConversation, findOpen, leftOf, listTree, readSteps, repeatFingerprint, saveRun, writeMarker } from './run.mjs';
import { latestChecks, openHolds, ownerProof, recordProblems } from './report.mjs';
import { refactorShell, refactorWrite } from './refactor-guard.mjs';
import { PLAN_ALLOWED, approvalKey, planPending, planPrompt } from './plan-gate.mjs';
import { LINE_MAX as CONTRACT_LINE_MAX, contractEvent } from './value-contract/session.mjs';

const ALLOW = Object.freeze({ decision: 'allow' });
const SHORT_STOP = { decision: 'deny', reason: 'Lazyel: 짧은 길은 지정 파일의 가역적 편집과 승인된 검사만 허용한다. 범위나 위험이 달라지면 멈추고 사람에게 전체 절차를 요청한다.' };
const NEUTRAL = { SessionStart: {}, PreToolUse: ALLOW, Stop: {} };
const SLASH = /^\s*\/(lz-research|lz|ulw)(?=\s|$)/;
const CUSTOM_AGENT_REASON = 'Lazyel: 일꾼은 기본 agent만 쓴다. custom agent는 토큰당 4배 쿼터와 계정 정지 의심 사례가 있다 (antigravity-cli #1890, #1597)';
// The flag wherever `agy` stands in the command: first, behind `xargs` or `find -exec`, or inside
// the code a shell was handed as one word. A message that only names the flag is one quoted word
// of a program that does not run it.
const PAYLOAD_RUNNERS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'cmd', 'pwsh', 'powershell', 'eval', 'su']);
const WINDOWS_SHELL = process.platform === 'win32';
function usesCustomAgent({ argv }, depth = 0) {
  const at = argv.findIndex((word) => commandName(word) === 'agy');
  if (at !== -1 && argv.slice(at + 1).some((word) => word === '--agent' || word.startsWith('--agent='))) return true;
  if (depth >= 3 || !PAYLOAD_RUNNERS.has(commandName(argv[0]))) return false;
  return argv.slice(1).some((word) => /\s/.test(word) && parseCommands(word).some((inner) => usesCustomAgent(inner, depth + 1)));
}
const CLI_COMMANDS = new Set([
  'open', 'answer', 'brief', 'check', 'finish', 'step', 'stage', 'hold', 'verify', 'escalate', 'report', 'cancel', 'status', 'resolve',
  'refactor', 'distill', 'scenario', 'local-review', 'vaccinate', 'quality', 'transplant',
  'classify', 'methods', 'doctor', 'stone', 'pool', 'addons', 'budget', 'scan', 'lint', 'audit-tests', 'verify-skill', 'cover', 'failures',
  'playbook', 'prompt-lint', 'impact', 'rollback', 'plan', 'stats', 'commit-msg', 'owner-approve',
  'route', 'feedback', 'outcome', 'models', 'selftest', 'bench', 'loop', 'update', 'contract',
]);
// What a held run may still do: look, close, or have a person release the hold.
const HELD_ALLOWED = new Set(['status', 'report', 'cancel', 'resolve', 'doctor', 'verify-skill', 'methods']);
const CLI_NAMES = new Set(['lazyel', 'lazyel.mjs']);
const RUNTIMES = new Set(['node', 'bun']);
const STATE_PATH = /\.lazyel[\\/](runs|open\.json|verify\.md)/;
const STATE_FOLDER = /(^|[\\/])\.lazyel([\\/]\*?)?$/;
const STATE_INSIDE = /(^|[\\/])\.lazyel([\\/]|$)/;
const HOME_FILES = /\.lazyel[\\/](session|open-run|config|pool|quota-hold|hooks-seen|repeat|vaccine-approvals|scenario-approvals|distill-approvals|auto-evidence)[\w-]*\.jsonl?/;
// Programs that only read the paths they are given. Any other program that is handed a guarded
// path is taken to write it: the list of ways to write a file has no end, the list of readers does.
const READERS = new Set([
  'cat', 'head', 'tail', 'less', 'more', 'grep', 'egrep', 'fgrep', 'rg', 'wc', 'ls', 'dir', 'stat', 'file', 'du',
  'diff', 'cmp', 'jq', 'test', '[', 'echo', 'printf', 'sha256sum', 'shasum', 'md5', 'md5sum', 'tree', 'bat', 'batcat',
  'get-content', 'gc', 'type', 'select-string', 'findstr', 'get-childitem', 'gci', 'test-path',
]);
// Python's own one-module readers: `python3 -m json.tool FILE` prints a file, it does not write one.
const PYTHON_READ_MODULES = new Set(['json.tool', 'pydoc']);
// Delete commands, for a `find` that deletes through `-exec` and for `-e PATTERN` exclusions.
const DELETERS = new Set(['rm', 'shred', 'unlink', 'dd', 'rd', 'rmdir', 'del', 'erase', 'remove-item', 'ri', 'rimraf']);
// git subcommands that only look at the repository. Handed a guarded path they still only read it.
const READONLY_GIT = new Set([
  'status', 'diff', 'log', 'show', 'ls-files', 'ls-tree', 'rev-parse', 'rev-list', 'cat-file', 'blame', 'annotate',
  'grep', 'describe', 'shortlog', 'whatchanged', 'show-ref', 'for-each-ref', 'reflog', 'count-objects', 'fsck',
  'name-rev', 'merge-base', 'cherry', 'diff-tree', 'verify-commit', 'symbolic-ref',
]);
// These read their first paths and write the last one.
const COPIERS = new Set(['cp', 'install', 'ln', 'rsync', 'copy', 'copy-item', 'xcopy', 'robocopy']);
// Programs that write every path they are handed.
const PURE_WRITERS = new Set(['touch', 'mkdir', 'tee', 'truncate', 'mv', 'chmod', 'chown', 'chgrp', 'rm', 'rmdir', 'unlink', 'shred']);
const CHANGE_DIR = new Set(['cd', 'chdir', 'pushd', 'set-location', 'sl', 'push-location']);
// `.lazyel/./runs` and `.lazyel//runs` are `.lazyel/runs`.
const tidy = (word) => posix.normalize(String(word ?? '').replace(/\\/g, '/'));
// The run record in the workspace: its files, the folder that holds them, anything inside it for
// `cd`, and the file names a sweeping `find … -delete` could catch. `at` is the same test as `file`
// or `folder`; the record is named by its words, which a `cd` does not move.
const RUN_RECORD = {
  file: (word) => STATE_PATH.test(tidy(word)),
  folder: (word) => STATE_FOLDER.test(tidy(word)),
  inside: (word) => STATE_INSIDE.test(tidy(word)),
  names: ['run.json', 'steps.jsonl', 'tree.json', 'brief.md', 'intent.md', 'report.md', 'open.json'],
};
RUN_RECORD.at = (word) => RUN_RECORD.file(word) || RUN_RECORD.folder(word);
// The receipts themselves, which no session edits even between runs. The verification procedure
// (`verify.md`) is a draft the session writes outside a run.
RUN_RECORD.sealed = (word) => /(^|\/)\.lazyel\/(runs(\/|$)|open\.json$)/.test(tidy(word));
const CLOSED_RECORD = { names: RUN_RECORD.names, at: (word) => RUN_RECORD.sealed(word) || RUN_RECORD.folder(word) };

const GATE_LOCK_REASON = 'Lazyel: /lz 중에는 시험·린트·관문 설정을 사람이 확인한 뒤에만 바꾼다 (관문 파일 잠금)';
const PLUGIN_REASON = 'Lazyel: 플러그인 설치 폴더(이 가드의 코드)는 사람이 확인한 뒤에만 바꾼다';
const ANSWERS_REASON = 'Lazyel: 자가 시험의 숨은 정답(~/.lazyel/bench/selftest)은 세션이 읽지 않는다. 채점은 lazyel bench ingest가 한다';
const UNSURE_REASON = 'Lazyel: 변수·글롭·치환으로 만든 경로가 Lazyel 홈, 플러그인 폴더나 숨은 정답에 닿을 수 있어 여기서 판정할 수 없다. 사람이 확인한다';
const RELAY_REASON = 'Lazyel: Lazyel 홈이나 플러그인을 가리키는 줄에서 스크립트·백그라운드·xargs·eval로 도는 코드는 여기서 읽을 수 없다. 사람이 확인한다';
const CLI_UNREAD_REASON = 'Lazyel: lazyel 명령의 하위 명령이나 인자를 변수·치환·xargs·eval이 정해 여기서 읽을 수 없다. 사람이 확인한다';
const REPEAT_GUARD_REASON = 'Lazyel: 같은 명령이 파일 변경 없이 세 번째다. 무엇을 바꿔 다시 하는지 사람이 확인한다 (반복 가드)';
const REPEAT_MAX_ENTRIES = 200;
// `.git/config` is where `core.hooksPath` lives: writing it can move the hooks without touching them.
const GATE_DIR = /(^|\/)\.(git\/hooks|husky)(\/|$)|(^|\/)\.git\/config$/;
const GATE_FILES = {
  at: (word, dir) => {
    const check = (candidate) => {
      const norm = tidy(candidate);
      if (!norm || norm === '.' || norm === '..') return false;
      if (GATE_DIR.test(norm)) return true;
      return !norm.endsWith('/') && isTestConfig(norm);
    };
    if (check(word)) return true;
    const text = expandHome(word);
    if (!dir || !text || /[$%`]/.test(text)) return false;
    return check(resolve(dir, text));
  },
};
// Where a custom agent is defined as a file: the workspace's `.agents/agents`, and the `agents`
// folder of a plugin (workspace or user level). Writing one there is defining it.
const AGENT_DEFS_AT = /(^|\/)\.agents\/agents(\/|$)|(^|\/)(?:\.agents|\.gemini\/config)\/plugins\/[^/]+\/agents(\/|$)/;
const AGENT_DEFS = {
  at: (word, dir) => {
    if (AGENT_DEFS_AT.test(tidy(word))) return true;
    const text = expandHome(word);
    if (!dir || !text || /[$%`]/.test(text)) return false;
    return AGENT_DEFS_AT.test(tidy(resolve(dir, text)));
  },
};

const globMatches = (pattern, name) => new RegExp(`^${pattern.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`).test(name);

// agy's host field. A tool argument or a previous event is not a session identity.
const hostModel = input => typeof input?.modelName === 'string' && input.modelName.trim() ? input.modelName : null;

function workspaceOf(input) {
  const path = input.cwd || input.workspacePaths?.[0] || null;
  return typeof path === 'string' ? canonical(path) : path;
}

// Runtime flags whose value is the next word. That word is a preload or a settings file, never the
// script: taking it for the script hid the Lazyel call behind it.
const RUNTIME_VALUE_FLAGS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader', '--env-file', '--env-file-if-exists', '-C', '--conditions', '--title', '--preload']);

// One call of this CLI: the subcommand and the words after it, found on parsed words so quoting
// cannot hide them and a sentence that merely mentions the name does not count. A program or
// script named through a variable (`node "$LZ" open …`) may be this CLI, so it is counted as one.
// `relayed` when `xargs`, `eval`, a shell's `-c` or `find -exec` runs it; `unread` when this line
// does not decide the words: they come from a relay (which may add more), or the subcommand, or
// a word a gate reads, is built from a variable, a substitution or a glob.
const REST_GATED = new Set(['contract', 'update', 'pool', 'bench', 'loop']);
function cliInvocations(commands, depth = 0) {
  const calls = [];
  const relay = (inner) => {
    for (const call of cliInvocations(inner, depth + 1)) calls.push({ ...call, relayed: true, unread: true });
  };
  for (const argv of commands) {
    const head = commandName(argv[0]);
    if (depth < 3 && (head === 'xargs' || head === 'parallel')) {
      let i = 1;
      while (argv[i]?.startsWith('-')) i += /^-[nIPLsdEaJ]$/.test(argv[i]) ? 2 : 1;
      relay([stripWrappers(argv.slice(i))]);
      continue;
    }
    if (depth < 3 && head === 'eval') {
      relay(parseCommands(argv.slice(1).join(' ')).map((item) => item.argv));
      continue;
    }
    if (depth < 3 && PAYLOAD_RUNNERS.has(head)) {
      relay(argv.slice(1).filter((word) => /\s/.test(word)).flatMap((word) => parseCommands(word).map((item) => item.argv)));
      continue;
    }
    if (depth < 3 && head === 'find') {
      for (let i = 1; i < argv.length; i += 1) {
        if (!/^-(exec|execdir|ok|okdir)$/.test(argv[i])) continue;
        let end = i + 1;
        while (end < argv.length && argv[end] !== ';' && argv[end] !== '+') end += 1;
        relay([stripWrappers(argv.slice(i + 1, end))]);
        i = end;
      }
      continue;
    }
    let at = CLI_NAMES.has(head) || /[$%]/.test(argv[0] ?? '') ? 0 : -1;
    if (RUNTIMES.has(head)) {
      const script = argv.findIndex((word, index) => index > 0 && !word.startsWith('-') && !RUNTIME_VALUE_FLAGS.has(argv[index - 1]));
      if (script !== -1 && (CLI_NAMES.has(commandName(argv[script])) || /[$%]/.test(argv[script]))) at = script;
    }
    if (at === -1) continue;
    const word = argv[at + 1];
    const sub = CLI_COMMANDS.has(word) ? word : null;
    const rest = argv.slice(at + 2);
    const unread = sub ? REST_GATED.has(sub) && rest.some((item) => openAt(item) !== -1) : word !== undefined && openAt(word) !== -1;
    if (sub || unread) calls.push({ sub, rest, relayed: false, unread });
  }
  return calls;
}
const cliCalls = (commands) => cliInvocations(commands).filter((call) => call.sub && !call.relayed).map((call) => call.sub);

// `~` and the names the shell hands out for the home folder, however they are spelled.
const expandHome = (word) => String(word ?? '')
  .replace(/^~(?=$|[\\/])/, homedir())
  .replace(/\$\{?HOME\}?|%USERPROFILE%|\$env:USERPROFILE/gi, homedir());
// `~/` wherever it stands: in code handed to a shell or an interpreter it is still the home folder.
const everyHome = (word) => expandHome(word).replace(/(^|[^\w.~-])~(?=[\\/])/g, (_, lead) => `${lead}${homedir()}`);
// Where a word first holds a part the shell still changes before a program sees it: a variable or
// a substitution, a glob or a brace list, cmd's %NAME%, another user's `~name`. -1 when none.
const OPEN_PART = /[$`*?[{]|%[^%\s]*%|^~(?![\\/]|$)/;
const openAt = (word) => String(word ?? '').search(OPEN_PART);
// A word and, for `NAME=value` or `--flag=value`, its value: both may name a path. A POSIX shell
// drops a backslash before a character (`.lazy\el` is `.lazyel`), so that reading counts too.
const valuesOf = (word) => {
  const text = String(word ?? '');
  const value = /^-{0,2}[A-Za-z_][\w.-]*=([\s\S]+)$/.exec(text)?.[1];
  const words = value === undefined ? [text] : [text, value];
  return WINDOWS_SHELL ? words : [...words, ...words.filter((item) => item.includes('\\')).map((item) => item.replace(/\\([\s\S])/g, '$1'))];
};
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const under = (path, dir) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);

// This CLI named by a path: calling it is how the guarded places are meant to change.
const OWN_CLI_WORD = /[^\s"'`]*[\\/]bin[\\/]lazyel(?:\.mjs)?(?=["'`\s;|&)]|$)/g;
// Whether a line points at a guarded place at all: a fragment of its name, a root, or the home
// folder standing alone (`~`, `$HOME`, its path), in the line as written or in its words with the
// quoting taken out (`.l"azy"el`). With `ownCli` off, this CLI's path is left out; with `record`
// off, so is the workspace's own run record (a relative `.lazyel/…`).
function mentionsGuarded(line, roots, { ownCli = false, record = true } = {}) {
  const words = splitCommands(String(line)).flatMap(({ argv, redirs }) => [...argv, ...redirs.map(({ target }) => target)]);
  let text = `${line}\n${words.join(' ')}`;
  if (!ownCli) text = text.replace(OWN_CLI_WORD, ' ');
  if (!record) text = text.replace(/(^|[\s"'=(:;|&])(?:\.\/)?\.lazyel(?=[\\/"'\s;|&)]|$)/gm, '$1');
  if (/\.laz|(?<![\w.-])lazyel(?:\.mjs)?(?![\w.-])|\.gemini|selftest/i.test(text)) return true;
  const home = `~|\\$\\{?HOME\\}?|%USERPROFILE%|\\$env:USERPROFILE|${escapeRe(homedir())}`;
  if (new RegExp(`(?:^|[\\s=:'"(;|&])(?:${home})[\\\\/]?(?=$|[\\s'";|&)])`, 'i').test(text)) return true;
  const spoken = everyHome(text);
  return roots.some((root) => spoken.includes(root));
}

// The variables a line fills out of sight: from a substitution, from `read`/`mapfile`/`printf -v`,
// a `for` over such words, or from another such variable. What they hold is known only at run time.
function opaqueNames(line) {
  const names = new Set();
  const commands = splitCommands(line.replace(/\\\r?\n/g, ''));
  const hidden = (value) => value.includes('$(') || [...value.matchAll(/\$\{?([A-Za-z_]\w*)/g)].some((match) => names.has(match[1]));
  const isName = (word) => /^[A-Za-z_]\w*$/.test(word ?? '');
  for (let pass = 0; pass < 3; pass += 1) {
    for (const { argv } of commands) {
      for (const word of argv) {
        const bound = /^([A-Za-z_]\w*)\+?=([\s\S]*)$/.exec(word);
        if (bound && hidden(bound[2])) names.add(bound[1]);
      }
      const start = argv.findIndex((word) => !/^[A-Za-z_]\w*\+?=/.test(word));
      const [head, ...args] = start === -1 ? [] : argv.slice(start);
      if (['read', 'mapfile', 'readarray'].includes(head)) for (const word of args.filter(isName)) names.add(word);
      if (head === 'printf' && args[0] === '-v' && isName(args[1])) names.add(args[1]);
      if (['for', 'select'].includes(head) && isName(args[0]) && args[1] === 'in' && args.slice(2).some(hidden)) names.add(args[0]);
    }
  }
  return names;
}

// Places no session writes, however a path to them is spelled. `roots` are the places (with their
// settled twins: `/tmp` and `/private/tmp` are one folder, and a folder not yet made is settled
// through its parent); `files` are names that count wherever they stand; `loose` counts a word that
// merely contains a root (the Lazyel home, as before) rather than naming it as a path. `at(word,
// dir)` resolves a word against the folder the line is in at that point, which a `cd` may move.
// With `line`, a word the shell still changes counts too when it may land in a place: the part
// before the first such change may lead there, or nothing of it is known and the line points at a
// guarded place (or runs in a folder that holds one). That reading fails closed.
function placePaths(roots, cwd, { files = null, loose = false, line = null } = {}) {
  const opaque = line === null ? new Set() : opaqueNames(line);
  const all = [...new Set(roots.filter(Boolean).map((root) => resolve(root))
    .flatMap((root) => [root, join(canonical(dirname(root)), basename(root))]))];
  const patterns = all.map((root) => new RegExp(`${escapeRe(root)}(?=$|[\\\\/\\s"'\`;:,)|&<>])`));
  const names = (text) => (loose ? all.some((root) => text.includes(root)) : patterns.some((pattern) => pattern.test(text)));
  const inside = (path) => all.some((root) => under(path, root));
  const literal = (word, dir) => valuesOf(word).some((value) => {
    const text = expandHome(value);
    if (!text) return false;
    if (files?.test(text) || names(everyHome(text))) return true;
    if (/[$%`]/.test(text)) return false;
    // A file not yet written is settled through its folder, so a link into a place does not hide
    // a new file there.
    const full = resolve(dir ?? cwd ?? '/', text);
    return inside(realPlace(full) ?? canonical(full));
  });
  const pointed = line !== null && mentionsGuarded(line, all, { record: false });
  // `role: 'target'` is a word a program writes for certain (a redirection, a copy's destination,
  // what `touch` or `tee` is handed): one the line computes out of sight (a substitution, or a
  // variable it fills from one or from `read`) may be any path, so it counts wherever it stands.
  const unsure = (word, dir, { blind = true, role = null } = {}) => {
    const here = dir ?? cwd ?? '/';
    return valuesOf(word).some((value) => {
      const text = expandHome(value);
      const open = openAt(text);
      if (open === -1) return false;
      const prefix = text.slice(0, open);
      if (!prefix) {
        if (role === 'target' && (text.startsWith('$(') || opaque.has(/^\$\{?([A-Za-z_]\w*)/.exec(text)?.[1]))) return true;
        return blind && (pointed || all.some((root) => under(root, here) || under(here, root)));
      }
      const base = resolve(here, prefix);
      const slash = /[\\/]$/.test(prefix);
      return [base, join(realPlace(dirname(base)) ?? dirname(base), basename(base))].some((stem) => {
        const start = slash && !stem.endsWith(sep) ? stem + sep : stem;
        return all.some((root) => root.startsWith(start) || under(start, root));
      });
    });
  };
  const at = line === null ? literal : (word, dir, role) => literal(word, dir) || unsure(word, dir, { role });
  return { roots: all, at, file: (word) => at(word, cwd), folder: (word) => at(word, cwd), inside: (word) => at(word, cwd), literal, unsure };
}

// The Lazyel home (lock, session note, the user's settings, receipts), the one this hook was
// given and the default one, however the path is spelled.
const defaultHome = () => join(homedir(), '.lazyel');
const homePaths = (home, cwd, line = null) => placePaths([home, defaultHome()], cwd, { files: HOME_FILES, loose: true, line });

// The plugin's own code: the running copy and the folder `lazyel update` installs into. A session
// that rewrites it rewrites the guard.
const PLUGIN_DIR = '~/.gemini/config/plugins/lazyel';
function pluginPaths(home, cwd, line = null) {
  let configured = PLUGIN_DIR;
  try {
    configured = loadConfig({ home }).update?.pluginDir ?? PLUGIN_DIR;
  } catch {
    // The shipped place stays guarded either way.
  }
  return placePaths([ROOT, expandHome(configured), expandHome(PLUGIN_DIR)], cwd, { line });
}

// The self-test's hidden answers. A session that reads them grades itself.
const answerPaths = (home, cwd, line = null) => placePaths([join(home, 'bench', 'selftest'), join(defaultHome(), 'bench', 'selftest')], cwd, { line });

// This plugin's own CLI, named by its real path. It reaches the record only through its own code.
function isOwnCli(argv, cwd) {
  const at = RUNTIMES.has(commandName(argv[0])) ? argv.findIndex((word, index) => index > 0 && !word.startsWith('-')) : 0;
  const word = argv[at] ?? '';
  return word !== '' && !/[$%`]/.test(word) && canonical(resolve(cwd ?? '/', word)) === canonical(join(ROOT, 'bin', 'lazyel'));
}

// agy sends no `cwd` and no `workspacePaths` when a folder was only @-mentioned, not opened as a
// workspace (conversation ddc70960). A command that nothing places in the open run's folder is
// shown to a person; refusing it left a run that could neither work nor be finished.
const unknownCwd = open => ({
  decision: 'ask',
  reason: `Lazyel: 작업 폴더를 모른다. 작업 공간 폴더(${oneLine(open.workspace)})에서 하는 일이 맞으면 승인하고, 아니면 거절하거나 /lz cancel로 취소한다. 명령을 cd "<그 폴더>" && 로 시작하면 묻지 않는다.`,
});

const within = (root, path) => path === root || path.startsWith(root + sep);

// Where a path really is. A file not yet written has no real path of its own, so the deepest
// folder that exists settles it; a link that leads nowhere is nowhere (null).
function realPlace(path) {
  const rest = [];
  for (let dir = resolve(path); ; dir = dirname(dir)) {
    try {
      return join(realpathSync.native(dir), ...rest);
    } catch {
      let link = false;
      try {
        link = lstatSync(dir).isSymbolicLink();
      } catch {
        // Not there, or not a name the file system can hold: the folder above settles it.
      }
      if (link || dirname(dir) === dir) return null;
      rest.unshift(basename(dir));
    }
  }
}

// What places a call in the open run's folder when the host names none: the tool's own `Cwd`
// ('cwd'), a line that starts `cd <folder> &&` ('line'), or the folder the person @-mentioned in
// this turn ('mention'). Each must be a literal absolute path at or below the run's folder.
function runFolder(open, input, commands = []) {
  const inRun = (word) => {
    const text = typeof word === 'string' ? expandHome(word) : '';
    if (!isAbsolute(text) || /[$%`\0]/.test(text) || text.split(/[\\/]/).includes('..')) return false;
    const place = realPlace(text);
    return place !== null && within(open.workspace, place);
  };
  if (inRun(input.toolCall?.args?.Cwd)) return 'cwd';
  const [first, second] = commands;
  if (first && second?.before === '&&' && commandName(first.argv[0]) === 'cd' && first.argv.length === 2
      && !first.redirs.length && !first.depth && inRun(first.argv[1])) return 'line';
  for (const [, path] of String(input.lastUserInput ?? '').matchAll(/@\[([^\]\r\n]+)\]/g)) if (inRun(path)) return 'mention';
  return null;
}

// A line that runs as it reads: plain words and quoted strings with nothing in them a shell
// expands (`$`, backtick, backslash, cmd's `%` `^` `!`), and at most the task on stdin as a heredoc
// whose tag is quoted (`- <<'LZ_TASK'`, the form the skill teaches), so its body is passed
// untouched. The body must end at its last line: an earlier tag line would end it there and run
// the rest as commands.
// A Windows command keeps backslashes in quoted paths. POSIX shells use them as escapes, so
// accepting them there would let a command change between what the hook saw and what runs.
const LITERAL_DOUBLE = WINDOWS_SHELL
  ? String.raw`"[^"$\x60%^!\r\n]*"`
  : String.raw`"[^"$\x60\\%^!\r\n]*"`;
const LITERAL_WORD = String.raw`(?!=)(?:[A-Za-z0-9_가-힣./:=-]|${LITERAL_DOUBLE}|'[^'$\x60\\%^!\r\n]*')+`;
const LITERAL_LINE = new RegExp(`^${LITERAL_WORD}(?: +${LITERAL_WORD})*$`, 'u');
const TASK_HEREDOC = /^([^\r\n]*\S) +<<(['"])([A-Za-z_][A-Za-z0-9_]*)\2 *\r?\n([\s\S]*)$/;
function literalLine(line) {
  if (WINDOWS_SHELL && /\\(?=["\\])/.test(line)) return false;
  const heredoc = TASK_HEREDOC.exec(line);
  if (!heredoc) return LITERAL_LINE.test(line);
  const rows = heredoc[4].replace(/\r?\n$/, '').split(/\r?\n/);
  return LITERAL_LINE.test(heredoc[1]) && rows.pop() === heredoc[3] && !rows.some((row) => row.trim() === heredoc[3]);
}

// Prove literal targets, not just `cd`: a runtime or script may access unrelated files.
const SCOPED_DOUBLE = WINDOWS_SHELL
  ? String.raw`"[^"$\x60%^!\r\n]*"`
  : String.raw`"[^"\\$\x60\r\n]*(?:\\["\\][^"\\$\x60\r\n]*)*"`;
const literalWord = String.raw`(?:[\w./~:@%+=,-]+|${SCOPED_DOUBLE}|'[^'\r\n]*')`;
const recoveryLine = new RegExp(`^(?:cd[ \\t]+(${literalWord})[ \\t]*&&[ \\t]*)?(${literalWord}(?:[ \\t]+${literalWord})+)(?:[ \\t]+2>&1)?$`);
function scopedCommand(line, root, toolCwd, protectedNames) {
  if (WINDOWS_SHELL && /\\(?=["\\])/.test(line)) return null;
  const match = recoveryLine.exec(line.replace(/\\\r?\n/g, '').trim());
  if (!match) return null;
  if (match[1]) {
    const word = splitCommands(`cd ${match[1]}`)[0]?.argv[1] ?? '';
    const dir = match[1].startsWith('~/') ? expandHome(word) : word;
    if (!isAbsolute(dir) || dir.split(/[\\/]/).includes('..') || canonical(dir) !== root) return null;
  }
  // Use the unstripped words: `env`, node preload flags and alternative executables are not the CLI.
  const argv = splitCommands(match[2])[0]?.argv ?? [];
  const at = argv[0] === 'node' || argv[0] === process.execPath ? 1 : 0;
  if (isAbsolute(argv[at] ?? '') && canonical(argv[at]) === canonical(join(ROOT, 'bin', 'lazyel'))
      && CLI_COMMANDS.has(argv[at + 1])) return match[2];
  const [program, ...args] = argv;
  if (!['cat', 'wc', 'head', 'tail', 'ls', 'touch', 'mkdir'].includes(program)) return null;
  if (program === 'wc' && /^-[clw]+$/.test(args[0])) args.shift();
  const anchored = match[1] || toolCwd === root;
  const literalPath = WINDOWS_SHELL ? /^(?:[a-z]:[\\/])?[\p{L}\p{N} _.\\/-]+$/iu : /^[\p{L}\p{N} _./-]+$/u;
  return args.length && args.every(path => !path.startsWith('-') && literalPath.test(path)
    && boundedPath(root, path, anchored, protectedNames)) ? match[2] : null;
}

function boundedPath(root, path, anchored, protectedNames) {
  if (!path || !protectedNames || canonical(root) !== root || (!anchored && !isAbsolute(path))
      || /[\0%?#]/.test(path) || (!WINDOWS_SHELL && path.includes('\\'))
      || path.split(/[\\/]/).includes('..')) return false;
  const full = resolve(root, path);
  // /var/... and /private/var/... may name one locked root. Links below it stay forbidden.
  let prefix = root;
  if (!full.startsWith(root + sep)) {
    prefix = dirname(full);
    while (canonical(prefix) !== root) {
      const parent = dirname(prefix);
      if (parent === prefix) return false;
      prefix = parent;
    }
  }
  if (protectedNames.some(name => mentionsPath(full, name))) return false;
  let current = root;
  for (const part of full.slice(prefix.length + 1).split(sep)) {
    if (!part || part.startsWith('.')) return false;
    current = join(current, part);
    try {
      const stat = lstatSync(current, { throwIfNoEntry: false });
      if (stat && !(stat.isDirectory() || (stat.isFile() && stat.nlink === 1))) return false;
    } catch { return false; }
  }
  return true;
}

// Does the line write to those paths? Reading them (cat, grep, copying out) is fine. The folder the
// line is in moves with its own `cd`, so a path is read against the folder at that point, not only
// the folder the command started in.
function writesTo(commands, paths, cwd) {
  let dir = cwd;
  const named = (word) => paths.at(word, dir);
  // A word the program writes for certain, which a guard with a line may read more strictly.
  const target = (word) => paths.at(word, dir, 'target');
  // Where a copier writes: `-t`/`--target-directory` names it, otherwise the last word does.
  const copierDest = (args) => {
    const at = args.findIndex((a) => a === '-t' || a === '--target-directory');
    const glued = args.find((a) => /^-t./.test(a));
    const given = at !== -1 ? args[at + 1]
      : glued !== undefined ? glued.slice(2)
        : args.find((a) => a.startsWith('--target-directory='))?.slice('--target-directory='.length);
    return given !== undefined ? given : args.at(-1);
  };
  return commands.some(({ argv, redirs }) => {
    const name = commandName(argv[0]);
    const args = argv.slice(1);
    if (redirs.some(({ op, target: to }) => op.startsWith('>') && target(to))) return true;
    if (isOwnCli(argv, dir)) return false;
    if (CHANGE_DIR.has(name)) {
      const next = args.find((word) => !word.startsWith('-'));
      // `cd` with no folder goes to the home folder, as the shell does.
      if (next === undefined) {
        dir = canonical(homedir());
        return named(homedir());
      }
      const move = named(next);
      const text = expandHome(next);
      if (!/[$%`]/.test(text) && text !== '-') dir = canonical(resolve(dir ?? '/', text));
      return move;
    }
    const clauses = [];
    for (let i = 0; i < args.length; i += 1) {
      if (!/^-(exec|execdir|ok|okdir)$/.test(args[i])) continue;
      let end = i + 1;
      while (end < args.length && args[end] !== ';' && args[end] !== '+') end += 1;
      clauses.push(args.slice(i + 1, end));
      i = end;
    }
    const acts = name === 'find' && args.some((word) => /^-(delete|exec|execdir|ok|okdir|fprint\w*|fls)$/.test(word));
    const names = args.filter((word, index) => /^-i?name$/.test(args[index - 1] ?? ''));
    // A `find` that deletes by name takes the record's files with it when the name fits them.
    if (acts && paths.names && names.some((word) => paths.names.some((file) => globMatches(word, file)))) return true;
    // One that says no name and deletes takes the record with everything else it reaches.
    const removes = acts && (args.includes('-delete') || clauses.some((clause) => DELETERS.has(commandName(clause[0] ?? ''))));
    if (removes && paths.names && !names.length) {
      const first = args.findIndex((word) => /^[-!]/.test(word));
      const roots = first === -1 ? args : args.slice(0, first);
      if (!roots.length || roots.some((root) => !/[$%`]/.test(root) && resolve(dir ?? '/', root) === (dir ?? '/'))) return true;
    }
    if (name === 'git') {
      const sub = gitSubcommand(args);
      if (READONLY_GIT.has(sub)) return false;
      // `git -C DIR` runs as if it were in DIR.
      let here = dir;
      for (let i = 0; i < args.length; i += 1) {
        const value = args[i] === '-C' ? args[i + 1] : /^-C.+/.test(args[i]) ? args[i].slice(2) : undefined;
        if (value === undefined) continue;
        const text = expandHome(value);
        if (!/[$%`]/.test(text) && text !== '-') here = canonical(resolve(here ?? '/', text));
      }
      // `git clean -e .lazyel`: the record is left out on purpose.
      const excluded = [];
      for (let i = 0; i < args.length; i += 1) {
        if (args[i] === '-e' || args[i] === '--exclude') excluded.push(args[i + 1] ?? '');
        else if (/^(--exclude=|-e.+)/.test(args[i])) excluded.push(args[i].replace(/^(--exclude=|-e)/, ''));
      }
      if (excluded.some((pattern) => ['.lazyel', ...(paths.names ?? [])].some((target) => pattern === target || globMatches(pattern, target)))) return false;
      return args.some((word) => paths.at(word, here));
    }
    // Whatever a pure writer is handed, and a copy's destination, it writes.
    if (PURE_WRITERS.has(name)) return args.some(target);
    if (COPIERS.has(name) && name !== 'ln' && target(copierDest(args))) return true;
    if (!args.some(named)) return false;
    if (READERS.has(name) || (name === 'find' && !acts)) return false;
    if (['python', 'python2', 'python3', 'py'].includes(name)
      && args.some((word, index) => args[index - 1] === '-m' && PYTHON_READ_MODULES.has(word))) return false;
    // `ln -s GUARDED link`: a link to the guarded place is a way to write it through later.
    if (name === 'ln') return args.some(named);
    return COPIERS.has(name) ? named(copierDest(args)) : true;
  });
}

// The folder a `cd` moves the rest of the line to, when the line says it literally.
function nextDir(argv, dir) {
  const next = argv.slice(1).find((word) => !word.startsWith('-'));
  if (next === undefined) return canonical(homedir());
  const text = expandHome(next);
  return /[$%`]/.test(text) || text === '-' ? dir : canonical(resolve(dir ?? '/', text));
}

// Does the line hand those paths to any program at all, reader or not, or read one through a
// redirection? This CLI reaches them through its own code.
function reaches(commands, paths, cwd) {
  let dir = cwd;
  return commands.some(({ argv, redirs }) => {
    if (!isOwnCli(argv, dir) && [...argv, ...redirs.map(({ target }) => target)].some((word) => paths.at(word, dir))) return true;
    if (CHANGE_DIR.has(commandName(argv[0]))) dir = nextDir(argv, dir);
    return false;
  });
}

// A search or a copy that walks down from a folder above those roots reads what is in them:
// `grep -r … ~`, `find ~/.lazyel …`, `tar cf x.tar ~/.lazyel`, `rg …` run in such a folder.
const WALKERS = new Set(['rg', 'ag', 'ack', 'fd', 'find', 'tar', 'zip', '7z', 'rsync']);
const WALKS_HERE = new Set(['rg', 'ag', 'ack', 'fd', 'grep', 'egrep', 'fgrep']);
function searchesAbove(commands, roots, cwd) {
  let dir = cwd;
  const above = (path) => roots.some((root) => under(root, path));
  return commands.some(({ argv }) => {
    const name = commandName(argv[0]);
    const args = argv.slice(1);
    if (CHANGE_DIR.has(name)) {
      dir = nextDir(argv, dir);
      return false;
    }
    if (!WALKERS.has(name) && !(['grep', 'egrep', 'fgrep', 'cp', 'scp'].includes(name)
        && args.some((word) => /^(?:-[A-Za-z]*[rRa][A-Za-z]*|--recursive|--archive)$/.test(word)))) return false;
    const places = args.filter((word) => !word.startsWith('-') && openAt(expandHome(word)) === -1)
      .map((word) => canonical(resolve(dir ?? '/', expandHome(word))));
    return places.some(above) || (WALKS_HERE.has(name) && dir !== undefined && dir !== null && above(dir));
  });
}

// `D=~/.lazyel` hands the place to every later word that says `$D`: on this line, or in a shell
// that lives on, the next one. A variable that holds this CLI's own path holds no place.
function holdsPlace(line, sides, cwd) {
  const own = [join(ROOT, 'bin', 'lazyel')].map(canonical);
  return splitCommands(line.replace(/\\\r?\n/g, '')).some(({ argv }) => argv.some((word) => {
    const value = /^[A-Za-z_]\w*\+?=([\s\S]+)$/.exec(word)?.[1];
    if (value === undefined) return false;
    const text = expandHome(value);
    if (openAt(text) === -1 && own.includes(canonical(resolve(cwd ?? '/', text)))) return false;
    return sides.some((side) => side.literal(value, cwd) || side.unsure(value, cwd, { blind: false }));
  }));
}

// Code this line does not show: a script file, code handed to a shell or an interpreter, a job
// left running in the background or in a subshell, words `xargs` reads from its input. What it
// writes is in no word this hook reads.
const RELAYS = new Set([...PAYLOAD_RUNNERS, 'nohup', 'setsid', 'disown', 'xargs', 'parallel', 'exec', 'source', '.',
  'at', 'batch', 'watch', 'screen', 'tmux', 'script', 'osascript', 'launchctl', 'crontab',
  'start-process', 'start-job', 'invoke-expression', 'iex']);
const INTERPRETERS = new Set([...RUNTIMES, 'deno', 'python', 'python2', 'python3', 'py', 'perl', 'ruby', 'php', 'lua']);
// A heredoc's body is text for its program, not shell: an `&` in it starts nothing.
function withoutHeredocs(text) {
  const out = [];
  const tags = [];
  for (const row of text.split(/\r?\n/)) {
    if (tags.length) {
      if (row.trim() === tags[0]) tags.shift();
      continue;
    }
    out.push(row);
    for (const match of row.matchAll(/(?<!<)<<(?!<)-?[ \t]*(['"]?)([A-Za-z_]\w*)\1/g)) tags.push(match[2]);
  }
  return out.join('\n');
}
function runsElsewhere(line, cwd) {
  const joined = line.replace(/\\\r?\n/g, '');
  const bare = withoutHeredocs(joined).replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, '""');
  if (/(?<![&>|<])&(?![&>])/.test(bare)) return true;
  return splitCommands(joined).some(({ argv, depth }) => {
    const start = argv.findIndex((word) => !/^[A-Za-z_]\w*\+?=/.test(word));
    const words = start === -1 ? [] : argv.slice(start);
    if (!words.length) return false;
    if (depth > 0) return true;
    const head = commandName(words[0]);
    if (RELAYS.has(head)) return true;
    if (head === 'find') return words.some((word) => /^-(exec|execdir|ok|okdir)$/.test(word));
    // A call of this CLI is judged by its own gates.
    if (cliInvocations([stripWrappers(words)]).some((call) => call.sub && !call.relayed)) return false;
    if (INTERPRETERS.has(head)) return !isOwnCli(stripWrappers(words), cwd);
    return (/[\\/]/.test(words[0]) && !isOwnCli(words, cwd)) || /\.(?:sh|bash|zsh|ps1|bat|cmd|command|py|js|mjs|cjs|rb|pl)$/i.test(words[0]);
  });
}

// Core and addon declarations feed both the delete guard and the protected-read gate.
function protectedPaths(home) {
  try {
    const config = loadConfig({ home });
    if (!config.coreOk) return null;
    const { addons } = discoverAddons({ elements: config.elements });
    return [...config.routing.protected.paths, ...addons.flatMap((addon) => addon.protected.paths)];
  } catch {
    return null;
  }
}

// Inspect named targets, not their contents. An unrelated /lz run is not permission to read a secret.
function readGate(open, input, targets, paths, cwd = workspaceOf(input)) {
  if (!open) return ALLOW;
  const run = open.run;
  if (!paths || !cwd) return { decision: 'deny', reason: 'Lazyel: 보호 경로나 작업 폴더를 판정할 수 없다' };
  for (const target of targets) {
    if (!target || target.includes('\0')) continue;
    const path = canonical(resolve(cwd, target));
    if (!paths.some(p => mentionsPath(target, p) || mentionsPath(path, p))) continue;
    const name = path.startsWith(open.workspace + sep) ? path.slice(open.workspace.length + 1) : '';
    const named = name && new RegExp(`(?:^|[\\s(\\x60"'])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^\\w./-])`).test(run.task);
    if (!name || !run.classification.protectedRead || run.ask.answer !== 'proceed'
        || !input.conversationId || input.conversationId !== run.conversationId || input.modelName !== run.model
        || !named) {
      return { decision: 'deny', reason: 'Lazyel: 승인받은 보호 자료 읽기 범위가 아니다. 원본을 읽지 말고 대상 경로를 명시한 /lz 실행에서 먼저 승인받는다' };
    }
  }
  return ALLOW;
}

// The session block is in every turn's context, so each part has a byte cap and the whole has a
// ceiling no input can pass. The model name comes from the host and is not trusted to be short or
// to be one line.
const SESSION_MAX = Object.freeze({ name: 60, stone: 140, addon: 200, open: 300, update: 80, contract: CONTRACT_LINE_MAX });
const CONFIG_WARNING = '주의: Lazyel 설정이 유효하지 않아 보호 게이트를 닫아 둔다. lazyel doctor';
const sessionHead = (root, stone) => `Lazyel ${coreVersion(root)} | 원석 ${stone} | 시작: /lz <업무> | CLI: node "${join(root, 'bin', 'lazyel')}"`;

// A newer stable release that the last `lazyel update check` saw. Read from its cache only: the
// hook never reaches the network.
function updateLine(home, root) {
  try {
    const seen = JSON.parse(readFileSync(join(home, 'update-check.json'), 'utf8'));
    if (typeof seen.latest !== 'string' || !/^\d+\.\d+\.\d+$/.test(seen.latest)) return null;
    return compareVersions(seen.latest, coreVersion(root)) > 0 ? oneLine(`새 판 v${seen.latest} 있음 — lazyel update`, SESSION_MAX.update) : null;
  } catch {
    return null;
  }
}

export function sessionBlock({ modelName, conversationId, cwd = null, home, root = ROOT, addons = null }) {
  const config = loadConfig({ root, home });
  const lines = [];
  let stone = '모름';
  if (config.coreOk) {
    const session = parseModel(modelName, config.elements);
    if (session.kind === 'composite') stone = 'Orchestrator (게이트 불가)';
    else if (session.kind === 'element') stone = renderStone(session.element, config.elements, { level: session.level, verified: session.verified });
    else if (session.kind === 'unknown') stone = `◆ ? 모르는 원소 ${oneLine(session.element ?? session.raw, SESSION_MAX.name)}, 등급 추정 ${session.tier}, 게이트 불가`;
  }
  lines.push(sessionHead(root, oneLine(stone, SESSION_MAX.stone)));
  if (!config.ok) lines.push(CONFIG_WARNING);
  const update = updateLine(home, root);
  if (update) lines.push(update);

  const found = addons ?? (config.coreOk ? discoverAddons({ coreRoot: root, elements: config.elements }).addons : []);
  for (const addon of found) {
    if (addon.sessionLine) lines.push(oneLine(`애드온 ${addon.id} ${addon.version}: ${addon.sessionLine}`, SESSION_MAX.addon));
  }
  const open = findOpen({ workspace: cwd, home });
  if (open && differentConversation(open.run, conversationId)) {
    const where = open.workspace === cwd ? '' : ' (다른 폴더)';
    lines.push(oneLine(`끊긴 실행 ${open.run.id} (${open.run.state})${where}. 사람에게 묻고 답을 기다린다: 원래 폴더에서 이어갈까요(lazyel status), 취소할까요(lazyel cancel)?`, SESSION_MAX.open));
  } else if (open) {
    const where = open.workspace === cwd ? `.lazyel/runs/${open.run.id}/brief.md` : open.workspace;
    lines.push(oneLine(`열린 /lz 실행 ${open.run.id} (${open.run.state}): ${where}. 다음: ${NEXT[open.run.state]}`, SESSION_MAX.open));
  }
  return lines.join('\n');
}

// The longest session text SessionStart can return for this copy: the widest stone, the config
// warning, one full line for each add-on that has one, a full open-run line and the value
// contract's line.
export function sessionCeiling({ root = ROOT, addons = 0 } = {}) {
  return bytes(sessionHead(root, 'x'.repeat(SESSION_MAX.stone))) + 1 + bytes(CONFIG_WARNING) + 1 + SESSION_MAX.update
    + addons * (1 + SESSION_MAX.addon) + 1 + SESSION_MAX.open + 1 + SESSION_MAX.contract;
}

function onSessionStart(input, env) {
  const block = sessionBlock({ modelName: input.modelName, conversationId: input.conversationId, cwd: workspaceOf(input), home: lazyelHome(env) });
  // The value contract's line: sealed, or 검사 안 함 once when a chosen contract cannot be used.
  const { line } = contractEvent('SessionStart', input, env);
  const text = line ? `${block}\n${oneLine(line, SESSION_MAX.contract)}` : block;
  // Only injectSteps: a response with other keys mixed in may be dropped whole.
  return { injectSteps: [{ systemMessage: { systemMessage: text } }] };
}

function gitSubcommand(args) {
  return args.find((word, i) => !word.startsWith('-') && !['-C', '--git-dir', '--work-tree', '-c'].includes(args[i - 1]));
}

// A reader whose output is sent to a file writes that file: `cat a > b` is not a read. Sending
// output to another descriptor or to /dev/null writes nothing.
const writesOut = (redirs) => (redirs ?? []).some(({ op, target }) => op.startsWith('>')
  && !(op === '>&' && /^\d+$/.test(target)) && target !== '/dev/null');

function isPureRead({ argv, redirs }) {
  if (writesOut(redirs)) return false;
  const name = commandName(argv[0]);
  if (READERS.has(name)) return true;
  if (name !== 'git') return false;
  if (READONLY_GIT.has(argv[1])) return true;
  // Extend held-run permission only across known inert global options. Never
  // treat -c, an unknown option, output redirection or diff --output as a read.
  const args = argv.slice(1);
  const sub = gitSubcommand(args);
  let i = 0;
  while (i < args.length && args[i] !== sub) {
    if (args[i] === '-C') i += 2;
    else if (args[i] === '--no-pager') i++;
    else return false;
  }
  return i === args.length - 1 && READONLY_GIT.has(sub) && !redirs?.length;
}

// Programs that are not the shell's own: run before a loop, none of them can set an alias, a
// function, a variable or PATH, so none can change what the loop's words will mean.
const OUTSIDE_PROGRAMS = new Set([...RUNTIMES, 'git', 'npm', 'pnpm', 'yarn', 'true', 'false']);

// `for d in .lazyel/runs/*; do cat "$d/brief.md"; done` hands the record to no program: the loop
// head only names what its body is given. The body's words are `$d`, which the record checks
// cannot follow, so the head is left out only when every command from the first loop on reads and
// none sends output to a file (the variable outlives `done`). Ahead of the loop a reader, a `cd`
// or one of the programs above may stand (agy conversation 47ae1ef2: a test run, then the loop);
// what such a program is handed is still judged with the rest. Otherwise the head stands as a
// write, as any unknown program does.
function withoutReadLoops(line, commands) {
  const raw = splitCommands(line.replace(/\\\r?\n/g, ''));
  const head = (index) => raw[index]?.argv[0] === 'for' && raw[index].argv[2] === 'in' && /^[A-Za-z_]\w*$/.test(raw[index].argv[1] ?? '');
  const first = commands.findIndex((_, index) => head(index));
  if (raw.length !== commands.length || first < 0) return commands;
  const quiet = ({ redirs }) => redirs.every(({ op, target }) => !op.startsWith('>') || target === '/dev/null' || (op === '>&' && /^\d+$/.test(target)));
  const reads = (command, index) => head(index) || !command.argv.length || CHANGE_DIR.has(commandName(command.argv[0]))
    || (isPureRead(command) && quiet(command))
    || (index < first && OUTSIDE_PROGRAMS.has(commandName(command.argv[0])));
  return commands.every(reads) ? commands.filter((_, index) => !head(index)) : commands;
}

function checkRepeat(open, workspace, home, line) {
  try {
    const file = join(home, `repeat-${open.run.id}.json`);
    let counts = {};
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) counts = parsed;
    } catch (error) {
      if (error?.code && error.code !== 'ENOENT') return ALLOW;
    }
    const key = sha256(line.trim().replace(/\s+/g, ' '));
    const tree = repeatFingerprint(workspace);
    const prev = counts[key];
    const count = (prev && typeof prev === 'object' && prev.tree === tree && Number.isFinite(prev.count) ? prev.count : 0) + 1;
    delete counts[key];
    counts[key] = { count, tree };
    const keys = Object.keys(counts);
    if (keys.length > REPEAT_MAX_ENTRIES) {
      for (const old of keys.slice(0, keys.length - REPEAT_MAX_ENTRIES)) delete counts[old];
    }
    mkdirSync(home, { recursive: true });
    writeFileSync(file, `${JSON.stringify(counts)}\n`);
    if (count >= 3) return { decision: 'ask', reason: REPEAT_GUARD_REASON };
    return ALLOW;
  } catch {
    return ALLOW;
  }
}

// Four variables move a gate: where the Lazyel home is, whether a person is there, which model the
// session is, which add-ons are read. A session that sets one for itself is asked about. The name
// is looked for with the shell's quoting taken out (`LAZYEL_HEAD""LESS` is the same variable), a
// name built from another variable cannot be read at all, and a Lazyel call that loads its
// environment from a file brings values this line does not show.
const GATE_ENV = [
  ['LAZYEL_HOME', 'Lazyel: Lazyel 홈을 다른 곳으로 돌려 부르는 것은 사람이 확인한다 (LAZYEL_HOME override)'],
  ['LAZYEL_HEADLESS', 'Lazyel: 사람 없는 실행 표시를 세션 안에서 붙이는 것은 사람이 확인한다 (LAZYEL_HEADLESS override)'],
  ['LAZYEL_SESSION_MODEL', 'Lazyel: 세션 모델을 세션 안에서 알리는 것은 사람이 확인한다. 그 값은 실행기만 붙인다 (LAZYEL_SESSION_MODEL override)'],
  ['LAZYEL_OMP_SESSION_DIR', 'Lazyel: 실행기가 지정한 검증 원장 위치 변경은 사람이 확인한다 (LAZYEL_OMP_SESSION_DIR override)'],
  ['LAZYEL_ADDONS_DIR', 'Lazyel: 애드온 폴더를 바꾸면 애드온의 보호 신호가 빠질 수 있어 사람이 확인한다 (LAZYEL_ADDONS_DIR override)'],
];
const ENV_SETTERS = new Set(['export', 'declare', 'typeset', 'readonly', 'local']);
const BUILT_NAME = /(?:^|[\s;&|(])[^\s=;&|()]*[$`][^\s=;&|()]*=/;
const ENV_FILE_FLAG = /^--env-file(?:-if-exists)?(?:=|$)/;
const ENV_SPLIT = /\benv\s+(?:-\S+\s+)*(?:-S|--split-string)\b/;

function gateEnvAsk(line, commands, subs) {
  const bare = line.replace(/['"\\]/g, '');
  for (const [name, reason] of GATE_ENV) {
    const named = new RegExp(`\\b${name}\\b`);
    if (named.test(line) || named.test(bare)) return reason;
  }
  const sets = commands.some(({ argv }) => ENV_SETTERS.has(commandName(argv[0])));
  // A built name in front of the call becomes the first word, and then the call is not found as
  // one: any word that names this CLI counts here.
  const names = commands.some(({ argv }) => argv.some((word) => CLI_NAMES.has(commandName(word))));
  if ((subs.length || sets || names) && BUILT_NAME.test(bare)) {
    return 'Lazyel: 이름을 다른 변수로 지은 환경 변수는 여기서 읽을 수 없다. 사람이 확인한다';
  }
  const loads = ({ argv }) => argv.some((word) => ENV_FILE_FLAG.test(word))
    || ['source', '.'].includes(argv[0])
    || (argv[0] === 'set' && argv.slice(1).some((word) => /^-[A-Za-z]*a/.test(word) || word === 'allexport'));
  if ((subs.length || names) && (commands.some(loads) || ENV_SPLIT.test(line))) {
    return 'Lazyel: lazyel 명령의 환경을 파일에서 불러오면 그 안의 값은 이 줄에 보이지 않는다. 사람이 확인한다';
  }
  return null;
}

// Two ways round the hook folders that write nothing in them: pointing git at another folder
// (`core.hooksPath`), and telling one command to skip its hooks (`--no-verify`, `commit -n`).
function skipsGitHooks({ argv }) {
  if (commandName(argv[0]) !== 'git') return false;
  const args = argv.slice(1);
  const sub = gitSubcommand(args);
  if (args.includes('--no-verify')) return true;
  if (sub === 'commit' && args.some((word) => /^-[A-Za-z]*n[A-Za-z]*$/.test(word))) return true;
  const reads = args.some((word) => /^(--get(-all|-regexp)?|-l|--list)$/.test(word));
  return sub === 'config' && !reads && args.some((word) => /^core\.hookspath$/i.test(word));
}

const DELIVERABLES = new Set(['report', 'research', 'csv', 'image-prompt', 'video-plan']);
const MAILERS = new Set(['mail', 'mailx', 's-nail', 'sendmail', 'msmtp', 'mutt', 'send-mailmessage']);
const WRITE_METHOD = /^(?:post|put|patch|delete)$/i;

// Only observable run_command words, not messages that mention a command, browser buttons,
// external tool calls, scripts on disk, or the remote service's eventual delivery status.
function publishes({ argv, before, redirs }, depth = 0) {
  const name = commandName(argv[0]);
  const args = argv.slice(1);
  if (PAYLOAD_RUNNERS.has(name) && depth < 3) {
    return args.some(word => /\s/.test(word) && parseCommands(word).some(inner => publishes(inner, depth + 1)));
  }
  if (depth < 3 && name === 'xargs') {
    let i = 0;
    while (args[i]?.startsWith('-')) i += /^-[nIPLsdEaJ]$/.test(args[i]) ? 2 : 1;
    return publishes({ argv: args.slice(i), redirs: [] }, depth + 1);
  }
  if (depth < 3 && name === 'find') {
    for (let i = 0; i < args.length; i++) {
      if (!/^-(?:exec|execdir|ok|okdir)$/.test(args[i])) continue;
      let end = i + 1;
      while (end < args.length && args[end] !== '+' && args[end] !== ';') end++;
      if (publishes({ argv: args.slice(i + 1, end), redirs: [] }, depth + 1)) return true;
      i = end;
    }
    return false;
  }
  if (MAILERS.has(name) || ['publish', 'upload', 'deploy'].includes(name)) return true;
  if (name === 'git') return ['push', 'send-email'].includes(gitSubcommand(args));
  if (['curl', 'wget'].includes(name)) {
    return args.some((w, i) => /^--(?:data(?:-[\w-]+)?|json|form(?:-string)?|upload-file|post-(?:data|file)|body-(?:data|file)|config)(?:=|$)/.test(w)
      || name === 'curl' && (/^-[a-zA-Z]*[dFTK]/.test(w) || /^-[a-zA-Z]*X(?:POST|PUT|PATCH|DELETE)$/i.test(w))
      || /^(?:--(?:request|method)=)(?:POST|PUT|PATCH|DELETE)$/i.test(w)
      || (WRITE_METHOD.test(w) && /^(?:-[a-zA-Z]*X|--method|--request)$/.test(args[i - 1])));
  }
  if (['invoke-restmethod', 'invoke-webrequest', 'irm', 'iwr'].includes(name)) {
    return args.some((w, i) => /^-(?:body|infile)(?::|$)/i.test(w) || /^-method:(?:post|put|patch|delete)$/i.test(w)
      || WRITE_METHOD.test(w) && /^-method$/i.test(args[i - 1]));
  }
  if (['http', 'https', 'xh'].includes(name)) {
    return args.some(w => WRITE_METHOD.test(w) || /^[^-=\s]+(?:@|=(?!=))/.test(w)) || before === '|' || redirs.some(r => r.op === '<');
  }
  if (name === 'gh' || name === 'glab') {
    if (args.some((w, i) => ['issue', 'pr', 'mr', 'release', 'discussion', 'gist'].includes(w)
      && ['comment', 'create', 'edit', 'upload', 'publish'].includes(args[i + 1]))) return true;
    if (!args.includes('api')) return false;
    // Every method the line names: `-X GET -X DELETE` is a DELETE.
    const methods = args.flatMap((w, i) => /^-X(.+)$/.exec(w)?.[1] ?? /^--method=(.+)$/.exec(w)?.[1]
      ?? (['-X', '--method'].includes(args[i - 1]) ? w : []));
    if (methods.some((method) => WRITE_METHOD.test(method)) || args.some((w) => /^--input(?:=|$)/.test(w))) return true;
    // Fields make `gh api` a POST, unless the line says GET: then they are the query string of a read.
    const fields = args.some((w) => /^-(?:f|F).*/.test(w) || /^--(?:field|raw-field)(?:=|$)/.test(w));
    return fields && !methods.some((method) => /^get$/i.test(method));
  }
  if (['npm', 'pnpm', 'yarn', 'bun', 'cargo', 'gem', 'twine', 'docker', 'podman', 'helm', 'wrangler', 'vercel', 'netlify'].includes(name)) {
    return args.some(w => ['publish', 'upload', 'deploy', 'push'].includes(w));
  }
  if (name === 'scp' || name === 'rsync') return /^(?:[^/]+:|rsync:\/\/)/.test(args.at(-1) ?? '');
  if (name === 'aws' || name === 'gcloud' || name === 'gsutil') {
    return args.some(w => ['cp', 'sync', 'rsync'].includes(w)) && /^(?:s3|gs):\/\//.test(args.at(-1) ?? '')
      || args.includes('put-object');
  }
  return false;
}

// A narrower vocabulary is *provable*: a single literal invocation with file-only payloads.
// A pipeline, wrapper, inline body, implicit package set, or extra upload flags must not borrow
// a receipt for some other bytes. Never execute a check or a publication from the hook.
function publicationFiles(line) {
  if (/[;&|>`$*?!{}()[\]~#\\\r\n]/.test(line)) return [];
  const [{ argv, redirs } = {}] = splitCommands(line);
  if (!argv) return [];
  const [name, ...args] = argv;
  if (['mail', 'mailx', 'sendmail', 'msmtp'].includes(name) && redirs.length === 1 && redirs[0].op === '<' && !/\d</.test(line)
      && args.length && args.every(w => /^[\w.+-]+@[\w.-]+$/.test(w))) return [redirs[0].target];
  if (redirs.length) return [];
  if (name === 'gh' && args[0] === 'release' && args[1] === 'upload' && args.slice(2).every(w => !w.startsWith('-'))) return args.slice(3);
  if (name === 'gh' && ['pr', 'issue'].includes(args[0]) && args[1] === 'comment'
      && /^\d+$/.test(args[2]) && args[3] === '--body-file' && args.length === 5) return [args[4]];
  if (name === 'wget' && args.length === 2 && args[0].startsWith('--post-file=') && /^https?:\/\//.test(args[1])) return [args[0].slice(12)];
  if (name !== 'curl' || !/^https?:\/\//.test(args.pop() ?? '')) return [];
  const files = [];
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (/^-(?:s|S|f|sS|fsS)$/.test(flag)) continue;
    if (flag === '-X' || flag === '--request') {
      if (!WRITE_METHOD.test(args[++i])) return [];
      continue;
    }
    if (flag === '-T' || flag === '--upload-file') files.push(args[++i]);
    else if (['-d', '--data', '--data-binary', '--json'].includes(flag) && args[i + 1]?.startsWith('@')) files.push(args[++i].slice(1));
    else if ((flag === '-F' || flag === '--form') && /^\w+=@[^,;]+$/.test(args[i + 1])) files.push(args[++i].replace(/^\w+=@/, ''));
    else return [];
  }
  return files;
}

// Bind only the quality checker's actual --artifact operand (never --source, a substring, a
// reversed expected exit, or a command that merely prints the check). Use unstripped argv.
function qualityArtifact(cmd, kind, workspace) {
  // Only the exact, quoted CLI path may contain Windows separators.
  const cli = join(ROOT, 'bin', 'lazyel');
  const literal = WINDOWS_SHELL ? cmd.replace('"' + cli + '"', '"lazyel"') : cmd;
  if (/[;&|<>`$*?!{}()[\]~#\\\r\n]/.test(literal)) return null;
  if (WINDOWS_SHELL && /[%^]/.test(cmd)) return null;
  const [{ argv = [] } = {}] = splitCommands(cmd);
  const at = argv[0] === 'node' || argv[0] === process.execPath ? 1 : 0;
  if (argv[at] !== cli || argv[at + 1] !== 'quality' || argv[at + 2] !== kind) return null;
  let artifact = null;
  for (let i = at + 3; i < argv.length; i += 2) {
    const value = argv[i + 1];
    if (!value || value.startsWith('-')) return null;
    if (argv[i] === '--artifact' && !artifact) artifact = resolve(workspace, value);
    else if (argv[i] !== '--source' && !(kind === 'csv' && ['--id', '--amount'].includes(argv[i]))) return null;
  }
  return artifact;
}

function publicationChecked(open, home, line, workspace, toolCwd, paths) {
  const { run } = open;
  if (run.state !== 'verified' || open.workspace !== workspace || !paths
      || (toolCwd && (typeof toolCwd !== 'string' || canonical(resolve(workspace, toolCwd)) !== workspace))) return false;
  const files = publicationFiles(line);
  if (!files.length || files.some(file => !file || file.startsWith('-') || !boundedPath(workspace, file, true, paths))) return false;
  try {
    const { steps, chainOk } = readSteps(open, home);
    if (!chainOk || recordProblems(run, steps).length || openHolds(steps).length) return false;
    const checks = latestChecks(run, steps);
    if (!checks.length || checks.some((c, i) => !c || c.verdict !== 'verified' || c.exit !== c.expect || c.envMoved?.length
        || !c.fingerprint || c.cmd !== run.brief.done[i].cmd || c.expect !== run.brief.done[i].expect)) return false;
    const checked = new Set();
    for (const c of checks) {
      const artifact = c.expect === 0 && qualityArtifact(c.cmd, run.classification.deliverable, workspace);
      if (!artifact || !/^logs\/check-\d+\.log$/.test(c.log)) continue;
      const path = join(open.dir, c.log);
      const stat = lstatSync(path);
      if (canonical(path) !== path || !stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024
          || sha256(readFileSync(path)).slice(0, 16) !== c.logSha256) return false;
      checked.add(artifact);
    }
    const full = files.map(file => resolve(workspace, file));
    if (full.some(file => !checked.has(file) || !lstatSync(file).isFile())) return false;
    const tree = listTree(workspace);
    if (!tree || checks.some(c => c.fingerprint !== tree.hash)) return false;
    const listing = JSON.parse(tree.text);
    return full.every(file => /^[0-9a-f]{40,64}$/.test(listing[file.slice(workspace.length + 1)]));
  } catch { return false; }
}

// With no folder from the host and none settled, the call is judged as if it ran in the open
// run's folder, so every refusal still stands; what would have passed is shown to a person.
function onRunCommand(input, env) {
  const note = {};
  const result = judgeCommand(input, env, note);
  return note.unknown && result.decision === 'allow' ? unknownCwd(note.unknown) : result;
}

const unreadEffect = reason => ({ decision: 'ask', reason });

function judgeCommand(input, env, note) {
  const effect = parseToolEffect('command', input.toolCall?.args);
  if (!effect.known) return unreadEffect('Lazyel: 셸 명령을 확인할 수 없다');
  let line = effect.line;
  let workspace = workspaceOf(input);
  const home = lazyelHome(env);
  const open = findOpen({ workspace, home });
  const paths = protectedPaths(home);
  // The folder the delete guard resolves a relative target against. A mention names the folder the
  // person means, not where a bare line runs, and an unsettled folder is not known at all: there
  // the guard has none and asks about a target it cannot place.
  let guardCwd = workspace;
  if (open && !workspace) {
    const scoped = scopedCommand(line, open.workspace, input.toolCall.args.Cwd, paths);
    const settled = scoped ? 'line' : runFolder(open, input, parseCommands(line));
    if (scoped) line = scoped;
    if (!settled) note.unknown = open;
    workspace = open.workspace;
    guardCwd = settled === 'line' || settled === 'cwd' ? workspace : undefined;
  }
  const assessed = assessCommand(line, {
    cwd: guardCwd,
    workspaces: (input.workspacePaths ?? []).map(canonical),
    protect: (paths ?? []).filter(path => /[\\/]$/.test(path)),
  });
  if (assessed.decision === 'deny') {
    return { decision: 'deny', reason: `Lazyel 삭제 방지: ${assessed.reason}` };
  }
  const guarded = assessed.decision === 'ask' ? { decision: 'ask', reason: `Lazyel 삭제 방지: ${assessed.reason}` } : null;
  const commands = parseCommands(line);
  const publication = open && DELIVERABLES.has(open.run.classification.deliverable) && commands.some(c => publishes(c));
  if (publication && !publicationChecked(open, home, line, workspace, input.toolCall.args.Cwd, paths)) {
    return { decision: 'deny', reason: 'Lazyel: 게시·전송할 파일과 현재 작업 폴더에 맞는 봉인된 quality 검사 영수증이 필요하다. 산출물을 확인하고 lazyel check를 실행한다. 보이지 않는 전송 내용은 대신 보내지 않는다.' };
  }
  // The session note in the Lazyel home is what tells the CLI which model is running. It is worth
  // nothing if the session can write it, or point the CLI at another home. A line the guard could
  // not read to the end is refused as soon as it mentions the place at all.
  const homeSide = homePaths(home, workspace);
  if (writesTo(commands, homeSide, workspace) || (assessed.unread && homeSide.file(line))) {
    return { decision: 'deny', reason: 'Lazyel: Lazyel 홈(잠금, 세션 표식, 설정)은 lazyel 명령과 사람만 쓴다' };
  }
  // The self-test's hidden answers are read by `lazyel bench ingest` alone: a session that reads
  // them, or reads its way down to them, grades itself.
  const ownless = line.replace(OWN_CLI_WORD, ' ');
  const answers = answerPaths(home, workspace);
  if (reaches(commands, answers, workspace) || (assessed.unread && answers.file(ownless))) {
    return { decision: 'deny', reason: ANSWERS_REASON };
  }
  const recordCommands = withoutReadLoops(line, commands);
  if (open && (writesTo(recordCommands, RUN_RECORD, workspace) || (assessed.unread && /(^|[\s"'=\\/])\.lazyel([\\/"'\s]|$)/.test(line)))) {
    return { decision: 'deny', reason: 'Lazyel: 실행 기록(.lazyel)은 lazyel 명령만 쓴다. 영수증을 손으로 고치거나 치우지 않는다' };
  }
  // With no run open the record is still receipts. A person may well want old runs cleared away,
  // so a line that writes or removes them is shown, not refused.
  if (!open && workspace && writesTo(recordCommands, CLOSED_RECORD, workspace)) {
    return { decision: 'ask', reason: 'Lazyel: 닫힌 실행의 기록(.lazyel)을 바꾸거나 치우는 일은 사람이 확인한다. 영수증은 lazyel 명령만 쓴다' };
  }
  // Removing a definition is not defining one: that line is the delete guard's to judge.
  const defines = writesTo(commands.filter(({ argv }) => !DELETERS.has(commandName(argv[0]))), AGENT_DEFS, workspace);
  if (defines || commands.some((command) => usesCustomAgent(command))) {
    return { decision: open && open.workspace === workspace ? 'deny' : 'ask', reason: CUSTOM_AGENT_REASON };
  }
  const invocations = cliInvocations(commands.map((item) => item.argv));
  const subs = invocations.filter((call) => call.sub && !call.relayed).map((call) => call.sub);
  if (open?.run.short) {
    const {scope, cmd} = open.run.short;
    const argv = commands[0]?.argv ?? [];
    const at = argv[0] === 'node' ? 1 : 0;
    const cwd = input.toolCall.args.Cwd ?? workspace;
    const reading = argv.length === 2 && argv[0] === 'cat' && [scope,cmd.slice('node --test '.length)].includes(argv[1]);
    const own = argv.length === at + 2 && ['finish','check','report','status','cancel'].includes(argv[at+1])
      && isOwnCli(argv, workspace);
    if (typeof cwd !== 'string' || canonical(cwd) !== open.workspace || workspace !== open.workspace
        || !/^[\p{L}\p{N}_./ "'-]+$/u.test(line) || commands.length !== 1 || !(own || reading)) return SHORT_STOP;
  }
  if (open?.run.refactor) {
    const argv = commands[0]?.argv ?? [];
    const cliAt = argv[0] === 'node' || argv[0] === 'bun' ? 1 : 0;
    const givenCwd = input.toolCall?.args?.Cwd;
    if (givenCwd != null && typeof givenCwd !== 'string') return {decision:'deny', reason:'Lazyel 리팩터 반경: 작업 폴더를 읽지 못했다'};
    const cwd = resolve(workspace, givenCwd || '.');
    const own = canonical(cwd) === open.workspace
      && canonical(resolve(cwd, argv[cliAt] || '.')) === canonical(join(ROOT, 'bin', 'lazyel'))
      && !argv.some(word => /^--workspace(?:=|$)/.test(word))
      && !/^\s*(?:env|command|exec|[^\s]+=)/.test(line);
    const blocked = refactorShell(line, commands, own ? argv[cliAt + 1] : null);
    if (blocked) return blocked;
  }
  const moved = gateEnvAsk(line, commands, subs);
  if (moved) return { decision: 'ask', reason: moved };
  let readApproval = null;
  if (open?.run.classification.protectedRead && open.run.state === 'awaiting_answer') {
    const argv = commands[0]?.argv ?? [];
    if (commands.length !== 1 || commands[0].redirs.length || /[;&|<>$`\r\n]/.test(line)
        || !isOwnCli(argv, workspace) || !['answer', 'cancel'].includes(subs[0])) {
      return { decision: 'deny', reason: 'Lazyel: 보호 자료 읽기 승인 전에는 진행하지 않는다. answer proceed 또는 cancel' };
    }
    if (subs[0] === 'answer' && argv.at(-1) === 'proceed') readApproval = open.run.id;
  }
  if (open) {
    let cwd = workspace;
    for (const { argv, redirs } of commands) {
      const targets = redirs.filter(r => r.op === '<').map(r => r.target);
      const program = commandName(argv[0]);
      if (program !== 'mkdir' && !isOwnCli(argv, cwd)) {
        // A simple copy reads its sources, not the destination being created.
        const end = program === 'cp' && !argv.slice(1).some(arg => arg.startsWith('-')) ? -1 : undefined;
        targets.push(...argv.slice(1, end));
      }
      if (targets.length) {
        const access = readGate(open, input, targets, paths, cwd);
        if (access.decision !== 'allow') return access;
      }
      if (CHANGE_DIR.has(commandName(argv[0])) && cwd) cwd = canonical(resolve(cwd, argv[1] || homedir()));
    }
  }
  // The plugin's own code is the guard: a person decides each change to it.
  // A call of this CLI is its own code at work, whatever it is handed; what it sends to a file is
  // still a write.
  const outsideCli = commands.map((command) => (cliInvocations([command.argv]).some((call) => call.sub && !call.relayed) ? { ...command, argv: [] } : command));
  const pluginSide = pluginPaths(home, workspace);
  if (writesTo(outsideCli, pluginSide, workspace) || (assessed.unread && pluginSide.file(ownless))) {
    return { decision: 'force_ask', reason: PLUGIN_REASON };
  }
  // What the shell decides only when it runs: a word with a variable, a substitution or a glob
  // that may land in the Lazyel home, the plugin or the hidden answers, a variable that is handed
  // one of them, and code this line does not show (a script, a background job, a relay) on a line
  // that points at them. Unreadable is shown to a person, never passed.
  const homeUnsure = homePaths(home, workspace, line);
  const pluginUnsure = pluginPaths(home, workspace, line);
  const answersUnsure = answerPaths(home, workspace, line);
  if (writesTo(outsideCli, homeUnsure, workspace) || writesTo(outsideCli, pluginUnsure, workspace)
      || reaches(commands, answersUnsure, workspace) || searchesAbove(commands, answers.roots, workspace)
      || holdsPlace(line, [homeUnsure, pluginUnsure], workspace)) {
    return { decision: 'ask', reason: UNSURE_REASON };
  }
  if (mentionsGuarded(line, [...homeSide.roots, ...pluginSide.roots], { ownCli: true, record: false }) && runsElsewhere(line, workspace)) {
    return { decision: 'ask', reason: RELAY_REASON };
  }
  // A call of this CLI whose subcommand or gated words the shell decides is any subcommand,
  // `update` included.
  if (invocations.some((call) => call.unread)) return { decision: 'force_ask', reason: CLI_UNREAD_REASON };
  // The words a person was shown are the words that run: one call of this CLI with nothing in
  // front of it (an assignment or `env` is stripped from argv; `node -r./x.js` loads code first),
  // nothing the shell expands, and no flag that changes what a check means or where it runs.
  const literalApproval = () => {
    if (!workspace || (open && workspace !== open.workspace) || commands.length !== 1 || !literalLine(line.trim())) return false;
    const [{ argv, redirs }] = commands;
    const cliAt = RUNTIMES.has(commandName(argv[0])) ? 1 : 0;
    return splitCommands(line)[0]?.argv.length === argv.length && isOwnCli(argv.slice(0, cliAt + 1), workspace)
      && redirs.every(({ op, body, expands }) => op === '<<' && body !== undefined && !expands)
      && !argv.some(word => /^--(?:expect|workspace)(?:=|$)/.test(word))
      && (!input.toolCall.args.Cwd || canonical(input.toolCall.args.Cwd) === workspace);
  };
  const preapproved = items => {
    if (!literalApproval()) return false;
    const pinned = approvedChecks(home, workspace);
    if (!pinned.length) return false;
    const inspect = readVerifySkill(workspace)?.inspect ?? [];
    return items.every(({ cmd, expect }) => !expect && pinned.includes(cmd) && inspect.includes(cmd));
  };
  if (subs.length) {
    // The CLI learns the live session model from this note, written just before it runs.
    const typed = SLASH.exec(input.lastUserInput ?? '');
    const briefing = subs.includes('open') || subs.includes('brief');
    const flagged = (name) => (briefing ? commands.flatMap(({ argv }) => argv.flatMap((word, index) =>
      word.startsWith(`${name}=`) ? [word.slice(name.length + 1)] : word === name && argv[index + 1] !== undefined ? [argv[index + 1]] : [])) : []);
    const shown = flagged('--done');
    // A final-only check first runs at `check`. Shown here with the brief, in the order the CLI
    // keeps them, it is one approval; left out, the key below never matched and it was asked twice.
    const finals = flagged('--final-done');
    const items = [...shown.map(cmd => ({ cmd, expect: 0 })), ...finals.map(cmd => ({ cmd, expect: 0, finalOnly: true }))];
    let ownerApproval;
    if (subs.includes('owner-approve')) {
      const args = commands[0].argv;
      const command = args.slice(args.indexOf('owner-approve')).join(' ');
      if (!literalApproval() || !input.conversationId || !open?.run.brief?.ownerChecks?.length
          || input.lastUserInput !== `/lz ${command}` || open.run.state !== 'verified')
        return {decision:'deny', reason:'사용자가 현재 실행의 /lz 승인 명령을 직접 입력해야 한다'};
      const {steps,chainOk} = readSteps(open,home);
      const proof = ownerProof(open.run,steps,listTree(workspace)?.hash,chainOk);
      if (proof?.command !== command) return {decision:'deny', reason:'현재 제출물의 승인 명령이 아니다. lazyel status로 확인한다'};
      ownerApproval = {workspace,command};
    }
    let rollbackApproval;
    if (subs.includes('rollback') && commands.some(({argv}) => argv.some(w => /^--yes(?:=|$)/.test(w)))) {
      const args = commands[0].argv;
      const command = args.slice(args.indexOf('rollback')).join(' ');
      if (!literalApproval() || !input.conversationId || !/^rollback \d{8}-\d{6}-[a-f0-9]{4}(?: --undo| --to s[1-9]\d*)? --yes$/.test(command)
          || input.lastUserInput?.trim() !== `/lz ${command}`) {
        return {decision:'deny',reason:'Lazyel rollback: 사람 확인 필요. 미리보기 뒤 사람이 표시된 명령을 직접 입력한다'};
      }
      rollbackApproval = {workspace, command};
    }
    // A plan is approved by a person at the host's prompt. The note names this run and this plan.
    let planApproval = null;
    if (subs.includes('plan') && commands.some(({ argv }) => argv.includes('approve'))) {
      const argv = commands[0].argv;
      const owed = open && open.workspace === workspace && open.run.plan?.digest && !open.run.plan.approvedAt;
      if (!owed || !literalApproval() || !input.conversationId || argv.at(-1) !== 'approve' || argv.at(-2) !== 'plan') {
        return { decision: 'deny', reason: 'Lazyel: 계획 승인은 낸 계획이 있을 때 lazyel plan approve 한 줄로만 청한다' };
      }
      planApproval = approvalKey(open.run);
    }
    writeMarker(home, {
      subs,
      ...(readApproval ? { readApproval } : {}),
      ...(rollbackApproval ? {rollbackApproval} : {}),
      ...(planApproval ? { planApproval } : {}),
      ...(ownerApproval ? {ownerApproval} : {}),
      ...(shown.length && literalApproval() && (subs[0] === 'brief' || typed) && input.conversationId
        ? { shownChecks: { workspace, key: checkKey(items) } } : {}),
      model: hostModel(input),
      conversationId: input.conversationId ?? null,
      lz: Boolean(typed),
      alias: typed?.[1] === 'ulw',
      at: new Date().toISOString(),
    });
    if (ownerApproval) return {decision:'force_ask',reason:`현재 제출물에서 다음 항목을 직접 확인했습니까? ${open.run.brief.ownerChecks.join(' / ')}`};
    if (rollbackApproval) return {decision:'force_ask',reason:'Lazyel rollback: 미리 본 파일들의 작업 트리와 스테이징을 되돌릴까요? 미추적 파일은 보존한다'};
    if (readApproval) return { decision: 'force_ask', reason: 'Lazyel: 이 실행에서 요청한 보호 자료를 읽도록 승인합니까? 거절하면 읽지 않습니다' };
    if (planApproval) {
      let plan = '';
      try {
        plan = planPrompt(readFileSync(join(open.dir, 'plan.md'), 'utf8'));
      } catch { /* the prompt still names the run; the CLI refuses a plan it cannot read */ }
      return { decision: 'force_ask', reason: `Lazyel: 이 계획대로 고치도록 승인합니까? 거절하면 고치지 않습니다. ${plan}` };
    }
    if (subs.includes('cancel') && !workspaceOf(input) && !/^\s*\/(?:lz|ulw)\s+cancel\s*$/i.test(input.lastUserInput ?? '')) {
      return { decision: 'force_ask', reason: 'Lazyel: 열린 실행을 취소할까요? 작업 공간 폴더를 열면 계속할 수 있다. 자동 취소하지 않는다.' };
    }
    // A run is started by a person. If the last input was not the command itself, a person approves it here.
    if (subs.includes('open') && !typed) {
      return { decision: 'force_ask', reason: 'Lazyel: 이 차례의 입력이 /lz로 시작하지 않았다. /lz 실행을 새로 열지는 사람이 정한다' };
    }
    // Releasing a hold records what a person or the owning system confirmed, so a person sees it.
    if (subs.includes('resolve')) {
      return { decision: 'ask', reason: 'Lazyel: 보류를 푸는 일은 사람이 확인한다. 그 효과가 실제로 일어났는지 본 뒤 승인한다' };
    }
    // "A person checked this" is for that person to say.
    const human = commands.some(({ argv }) => argv.some((word, index) => word === '--kind=human' || (word === '--kind' && argv[index + 1] === 'human')
      || (/^--kind=/.test(word) && openAt(word) !== -1) || (word === '--kind' && openAt(argv[index + 1]) !== -1)));
    if (subs.includes('verify') && human) {
      return { decision: 'ask', reason: 'Lazyel: 사람이 확인했다는 기록은 그 사람이 승인한다' };
    }
    // The pool figure is what a person read on the usage screen; a session that sets it could lift
    // its own stop line or a quota hold's reason.
    if (subs.includes('pool') && commands.some(({ argv }) => argv.includes('set'))) {
      return { decision: 'ask', reason: 'Lazyel: 주간 풀 잔량은 사람이 사용량 화면을 보고 넣는다' };
    }
    // The value contract is the operator's: a session that picks or clears it chooses what it is
    // checked against, and one that runs `contract check` at will could search for the value the
    // single Stop correction only points at. `contract status` only reads.
    if (subs.includes('contract') && commands.some(({ argv }) => argv.some((word, index) => word === 'contract' && argv[index + 1] !== 'status'))) {
      return { decision: 'ask', reason: 'Lazyel: 값 계약 고르기·지우기·검사는 사람이 한다 (세션은 lazyel contract status만)' };
    }
    // `lazyel update` swaps the plugin that holds this guard, from a tag, a folder or a kept copy.
    // Only `update check` (it compares versions) runs on the session's word; the rest a person
    // typed as this very command, or approves here.
    const swaps = invocations.filter((call) => call.sub === 'update' && !(call.rest.length === 1 && call.rest[0] === 'check'));
    if (swaps.length) {
      const command = ['update', ...swaps[0].rest].join(' ');
      const said = String(input.lastUserInput ?? '').trim();
      const typedSwap = swaps.length === 1 && literalApproval() && [`/lz ${command}`, `lazyel ${command}`].includes(said);
      if (!typedSwap) return { decision: 'force_ask', reason: `Lazyel: 플러그인 교체(lazyel ${oneLine(command, 80)})는 사람이 정한다. 사람이 이 명령을 직접 입력했을 때만 묻지 않는다` };
    }
    // Self-test results and routing changes are the operator's: ingesting a pack scores models,
    // `loop apply` changes which model gets which work, `loop publish` sends records out.
    if (invocations.some((call) => call.sub === 'bench')) {
      return { decision: 'ask', reason: 'Lazyel: 자가 시험 결과 반영(lazyel bench ingest)은 사람이 확인한다' };
    }
    if (invocations.some((call) => call.sub === 'loop' && !call.rest.every((word) => word === 'status' || word === '--json'))) {
      return { decision: 'ask', reason: 'Lazyel: 배정 반영과 게시(lazyel loop apply·publish)는 사람이 확인한다 (세션은 lazyel loop status만)' };
    }
    // A brief of a fix runs its done commands once on the untouched tree (test first), so a person
    // sees them here, before the brief, as before the first check.
    if (shown.length && !preapproved(items)) {
      const later = finals.length ? ` ; 마지막 확인에서만: ${finals.join(' ; ')}` : '';
      return { decision: 'ask', reason: `Lazyel이 완료 확인 명령을 시작 상태에서 한 번 실행할 수 있다: ${shown.join(' ; ')}${later}` };
    }
  }
  // What the delete guard wants a person to see comes after the refusals above, never instead of them.
  if (guarded) return publication ? { ...guarded, decision: 'force_ask' } : guarded;
  if (!open) return ALLOW;
  // A held run does no more work until a person releases the hold. It may look, close, or ask.
  if (open.run.state === 'held' && open.workspace === workspace) {
    const others = commands.filter(({ argv }) => !cliCalls([argv]).length);
    if (!subs.every((sub) => HELD_ALLOWED.has(sub)) || !others.every(isPureRead)) {
      return { decision: 'ask', reason: `Lazyel: /lz 실행 ${open.run.id}이 보류 중이다. 일을 더 하지 않고 lazyel report로 보류 사유와 사람의 결정을 확인한다` };
    }
    return ALLOW;
  }
  // A run that owes a plan looks and plans; it changes nothing until a person has approved.
  if (planPending(open.run) && open.workspace === workspace) {
    const others = commands.filter(({ argv }) => !cliCalls([argv]).length);
    if (!subs.every((sub) => PLAN_ALLOWED.has(sub)) || !others.every(isPureRead)) {
      return { decision: 'ask', reason: `Lazyel: /lz 실행 ${open.run.id}은 계획 승인 전이다. 읽기와 lazyel plan만 한다. 다른 명령은 사람이 확인한다` };
    }
  }
  if (open.workspace === workspace && (writesTo(commands, GATE_FILES, workspace) || commands.some(skipsGitHooks))) {
    return { decision: 'ask', reason: GATE_LOCK_REASON };
  }
  const stashesAll = ({ argv }) => commandName(argv[0]) === 'git' && argv.includes('stash')
    && argv.some((word) => /^(-[a-z]*[ua][a-z]*|--include-untracked|--all)$/.test(word));
  if (commands.some(stashesAll)) {
    return { decision: 'ask', reason: 'Lazyel: 추적되지 않는 파일까지 stash하면 열린 실행의 기록(.lazyel)도 함께 치워진다' };
  }
  if (commands.some(({ argv }) => commandName(argv[0]) === 'agy')) {
    return { decision: 'ask', reason: 'Lazyel: /lz 실행 중에 agy를 다시 부르는 것은 사람이 확인한다' };
  }
  const done = open.run.brief?.done ?? [];
  // The done-check commands run inside the CLI, so a person sees them first. The run is marked
  // only once they have really run: an approval that was refused is asked for again.
  if ((subs.includes('check') || subs.includes('finish')) && done.length && open.run.checkShown !== checkKey(done) && !preapproved(done)) {
    // A non-zero expected exit is shown too: "pass when this fails" is for the person to see.
    const shown = done.map((item) => (item.expect ? `${item.cmd} (기대 종료 ${item.expect})` : item.cmd)).join(' ; ');
    return { decision: 'ask', reason: `Lazyel이 완료 확인 명령을 실행한다: ${shown}` };
  }
  if (open.workspace === workspace && !subs.length && !commands.every(isPureRead)) {
    const repeat = checkRepeat(open, workspace, home, line);
    if (repeat.decision !== 'allow') return publication ? { ...repeat, decision: 'force_ask' } : repeat;
    if (!publication) return ALLOW;
  }
  if (publication) return { decision: 'force_ask', reason: 'Lazyel: 품질 검사는 전송 승인이 아니다. 받는 곳과 파일을 확인한 사람이 이번 게시·전송을 승인해야 한다.' };
  const cmd = commands[0];
  if (commands.length === 1 && cmd.argv.length === 2 && cmd.argv[0] === 'cat' && !cmd.redirs.length
      && !/[;&|<>$`\r\n]/.test(line) && !cmd.argv[1].startsWith('-')) {
    const cwd = input.toolCall.args.Cwd;
    if (!cwd || (typeof cwd === 'string' && canonical(resolve(workspace, cwd)) === workspace)) {
      noteSource(open, input, workspace, cmd.argv[1], paths);
    }
  }
  return ALLOW;
}

// File tools write without a shell. The same two places stay closed to them.
function onFileWrite(input, env) {
  const home = lazyelHome(env);
  let workspace = workspaceOf(input);
  const {paths: targets, known} = parseToolEffect('write', input.toolCall?.args);
  const homeDeny = { decision: 'deny', reason: 'Lazyel: Lazyel 홈(잠금, 세션 표식, 설정)은 lazyel 명령과 사람만 쓴다' };
  if (targets.some(homePaths(home, workspace).file)) return homeDeny;
  const open = findOpen({ workspace, home });
  // No folder from the host: a write passes on to the gates below only when each target really is
  // in the open run's folder and is not a protected name. An absolute path says where it is; a
  // relative one needs the folder settled (runFolder). A path that leaves the folder, through a
  // link or otherwise, stays refused.
  if (open && !workspace) {
    const protectedNames = protectedPaths(home);
    const settled = runFolder(open, input) !== null;
    const inRun = (path) => {
      const place = settled || isAbsolute(path) ? realPlace(resolve(open.workspace, path)) : null;
      return place !== null && within(open.workspace, place) && !protectedNames?.some(name => mentionsPath(place, name));
    };
    if (!protectedNames || !targets.length || !targets.every(inRun)) {
      return { decision: 'deny', reason: `Lazyel: 작업 폴더를 모른다. 열린 실행의 폴더(${oneLine(open.workspace)}) 안의 파일만, 절대 경로로 쓴다. 보호 경로와 폴더 밖은 쓰지 않는다.` };
    }
    workspace = open.workspace;
    if (targets.some(homePaths(home, workspace).file)) return homeDeny;
  }
  if (open?.run.classification.protectedRead && open.run.state === 'awaiting_answer') {
    return { decision: 'deny', reason: 'Lazyel: 보호 자료 읽기 승인 전에 파일을 열거나 바꾸지 않는다' };
  }
  // A closed run's receipts are as much the record as an open one's: file tools never write them.
  if (targets.some(RUN_RECORD.file) && (open || targets.some(RUN_RECORD.sealed))) {
    return { decision: 'deny', reason: 'Lazyel: 실행 기록(.lazyel)은 lazyel 명령만 쓴다. 영수증을 손으로 고치거나 치우지 않는다' };
  }
  if (targets.some((target) => AGENT_DEFS.at(target, workspace))) {
    return { decision: open && open.workspace === workspace ? 'deny' : 'ask', reason: CUSTOM_AGENT_REASON };
  }
  if (open?.run.short && (workspace !== open.workspace || !targets.length || targets.some(target => {
    const path = resolve(workspace, target), st = lstatSync(path, {throwIfNoEntry:false});
    return path !== join(workspace,open.run.short.scope) || canonical(path) !== path || !st?.isFile() || st.nlink !== 1;
  }))) return SHORT_STOP;
  if (open?.run.refactor && open.workspace === workspace) {
    const blocked = refactorWrite(open, targets);
    if (blocked) return blocked;
  }
  // The plugin's own code is the guard: a person decides each change to it.
  if (targets.some(pluginPaths(home, workspace).file)) return { decision: 'force_ask', reason: PLUGIN_REASON };
  if (open?.run.state === 'held' && open.workspace === workspace) {
    return { decision: 'ask', reason: `Lazyel: /lz 실행 ${open.run.id}이 보류 중이다. lazyel report로 사유를 보고하고 사람의 결정 전에는 변경하지 않는다` };
  }
  if (open && open.workspace === workspace && planPending(open.run)) {
    return { decision: 'deny', reason: 'Lazyel: 계획 승인 전에는 파일을 고치지 않는다. lazyel plan --step "<한 줄>"…로 계획을 내고 사람의 승인을 기다린다' };
  }
  // During a run the work is in the workspace: its tree is what the receipts speak for. A file
  // tool that writes elsewhere (a sibling repository, a dotfile in the home folder) is shown to a
  // person. The host's own places are not elsewhere: its other workspace roots and the
  // conversation's artifact folder.
  if (open && open.workspace === workspace) {
    const roots = [workspace, ...[...(input.workspacePaths ?? []), input.artifactDirectoryPath]
      .filter((path) => typeof path === 'string' && path)
      .map((path) => resolve(expandHome(path))).map((path) => realPlace(path) ?? path)];
    const outside = targets.find((target) => {
      const place = realPlace(resolve(workspace, expandHome(target)));
      return place === null || !roots.some((root) => within(root, place));
    });
    if (outside !== undefined) {
      return { decision: 'ask', reason: `Lazyel: /lz 실행 중에 작업 폴더 밖에 쓰는 일은 사람이 확인한다: ${oneLine(outside, 120)}` };
    }
  }
  if (open && open.workspace === workspace && targets.some((target) => GATE_FILES.at(target, workspace))) {
    return { decision: 'ask', reason: GATE_LOCK_REASON };
  }
  if (open && open.workspace === workspace) {
    const big = oversizedWrite(input.toolCall?.args ?? {}, loadConfig({ home }).lz?.writeChunk);
    if (big) return { decision: 'deny', reason: `Lazyel: 한 번에 쓰는 글이 너무 크다 (${big}). 나눠서 쓴다: 앞부분을 쓰고 나머지는 이어 붙이거나 고치기로 넣는다 (antigravity-cli #1255, lz.writeChunk)` };
  }
  return known ? ALLOW : unreadEffect('Lazyel: 쓰기 경로를 확인할 수 없다');
}

function onSubagent(input, env, name) {
  const home = lazyelHome(env);
  const workspace = workspaceOf(input);
  const open = findOpen({ workspace, home });
  if (name === 'define_subagent' || name === 'manage_subagents') {
    const inRun = Boolean(open && open.workspace === workspace);
    return { decision: inRun ? 'deny' : 'ask', reason: CUSTOM_AGENT_REASON };
  }
  if (!open) return ALLOW;
  if (open.run.short) return SHORT_STOP;
  const c = open.run.classification;
  if (c.delegation === 'forbidden') {
    return { decision: 'deny', reason: 'Lazyel: 보호 자료와 판정 역할은 위임하지 않는다. 이 세션이 직접 한다' };
  }
  const config = loadConfig({ home });
  if (!config.ok) return { decision: 'deny', reason: 'Lazyel: 설정이 유효하지 않아 서브에이전트를 막는다. lazyel doctor' };
  // research-verify is a draft and one audit by another session: without that one auditor the run
  // can end only as 판정불가 (agy conversation 9f556251). Once there is a draft to audit, the
  // method's own allowance of one stands, whatever lz.workers says.
  const auditor = open.run.method?.name === 'research-verify' && open.workspace === workspace
    && readSteps(open, home).steps.some((step) => step.type === 'stage' && step.part === 'research');
  const current = config.lz.auto === 'table' || auditor
    ? (Number(c.workerCap) || 0)
    : { session: 0, one: 1, parallel: config.lz.parallel.max }[config.lz.workers];
  const cap = Math.max(0, Math.min(Number(c.workerCap) || 0, current, HARD.parallelCap));
  if (cap === 0) {
    return { decision: 'deny', reason: 'Lazyel: /lz의 기본은 서브에이전트 0개다. 켜려면 사용자가 ~/.lazyel/config.json의 lz.workers를 바꾼다' };
  }
  if (name === 'swarm' || name === 'run_workflow') {
    return { decision: 'deny', reason: 'Lazyel: 열린 실행에서 이 도구의 일꾼 수를 제한할 수 없다. 허용된 범위의 invoke_subagent만 쓴다' };
  }
  const wanted = name === 'invoke_subagent' && Array.isArray(input.toolCall?.args?.Subagents) ? input.toolCall.args.Subagents.length : 1;
  if (wanted > cap) return { decision: 'deny', reason: `Lazyel: 서브에이전트는 한 번에 ${cap}개까지다 (요청 ${wanted}개)` };
  return ALLOW;
}

function onSchedule(input, env) {
  const open = findOpen({ workspace: workspaceOf(input), home: lazyelHome(env) });
  if (open?.run.short) return SHORT_STOP;
  const args = input.toolCall?.args ?? {};
  if (open && (args.CronExpression || Number(args.MaxIterations) > 1)) {
    return { decision: 'ask', reason: 'Lazyel: /lz 실행 중의 반복·크론 예약은 사람이 확인한다' };
  }
  return ALLOW;
}

function noteSource(open, input, cwd, path, protectedNames, start, end, byteOffset) {
  if (!cwd || typeof path !== 'string' || !protectedNames || open.run.classification.protectedRead
      || (open.run.conversationId && open.run.conversationId !== input.conversationId)
      || protectedNames.some(p => mentionsPath(resolve(cwd, path), p))) return;
  witnessSource(open, cwd, path, start, end, byteOffset);
}

function onFileRead(input, env) {
  const home = lazyelHome(env);
  const workspace = workspaceOf(input);
  const open = findOpen({ workspace, home });
  if (open?.run.classification.protectedRead && open.run.state === 'awaiting_answer') {
    return { decision: 'deny', reason: 'Lazyel: 보호 자료 읽기 승인 전이다. answer proceed 또는 cancel' };
  }
  const {paths, known} = parseToolEffect('read', input.toolCall?.args);
  if (!known) return unreadEffect('Lazyel: 읽을 파일 경로를 판정할 수 없다');
  if (paths.some(answerPaths(home, workspace ?? open?.workspace).file)) return { decision: 'deny', reason: ANSWERS_REASON };
  if (!open) return ALLOW;
  const protectedNames = protectedPaths(home);
  const cwd = workspace ?? open.workspace;
  const access = readGate(open, input, paths, protectedNames, cwd);
  const args = input.toolCall?.args ?? {};
  if (access.decision === 'allow' && Object.keys(args).every(k => ['Path', 'AbsolutePath', 'file_path', 'StartLine', 'EndLine', 'ByteOffset'].includes(k))) {
    noteSource(open, input, workspace, args.Path ?? args.AbsolutePath ?? args.file_path, protectedNames, args.StartLine, args.EndLine, args.ByteOffset);
  }
  return access;
}

// The tools the guard has an opinion on. hooks.json has to hand each of them over: a name missing
// from its matcher is a rule that is silently off, so `doctor` compares the two.
function onMultiFileWrite(input, env) {
  const args = input.toolCall?.args;
  if (!hasMultiWriteShape(args)) {
    return { decision: 'deny', reason: 'Lazyel: 다중 편집의 대상과 교체 범위를 확인할 수 없다' };
  }
  return onFileWrite(input, env);
}

const TOOL_GUARDS = bindToolGuards({
  command: onRunCommand,
  read: onFileRead,
  write: onFileWrite,
  multiWrite: onMultiFileWrite,
  delegate: onSubagent,
  schedule: onSchedule,
});
export { GUARDED_TOOLS } from './tool-routes.mjs';

function onPreToolUse(input, env) {
  // A conversation the host started without SessionStart seals its value contract here, once. It
  // never changes what the guard decides.
  contractEvent('PreToolUse', input, env);
  // Count command starts, not prose such as "/lz README에 /lz 사용법 쓰기". A message that opens
  // with something else is talking about /lz (a quoted list, examples for a README), not sending
  // requests: R5 adds nothing without /lz, and opening a run from such a turn is asked about anyway.
  const said = String(input.lastUserInput ?? '');
  const starts = [...said.matchAll(/(?:^[ \t]*(?:[-*][ \t]+)?|(?<!\S)\d+[.)][ \t]+)\/(?:lz-research|lz|ulw)(?=[ \t\r\n]|$)/gm)];
  if (starts.length > 1 && starts[0].index <= said.search(/\S/)) {
    return { decision: 'deny', reason: 'Lazyel: 한 메시지에 여러 /lz 업무가 있다. 실행하지 말고 하나씩 보내 달라고 안내한다.' };
  }
  const name = input.toolCall?.name;
  if (typeof name !== 'string' || !name.trim()) {
    return { decision: 'ask', reason: 'Lazyel: 어떤 도구인지 읽지 못했다. 이 호출은 사람이 확인한다' };
  }
  return Object.hasOwn(TOOL_GUARDS, name) ? TOOL_GUARDS[name](input, env, name) : ALLOW;
}

// One Stop answer for both: the value contract's single correction and the open run's nudge. The
// contract goes first, since its correction is reserved before it is returned.
function onStop(input, env) {
  const value = contractEvent('Stop', input, env);
  let nudge = {};
  try {
    nudge = runStop(input, env);
  } catch {
    // The run's nudge stays silent, as before; the contract's answer still goes out.
  }
  if (value.decision && nudge.decision) return { decision: 'continue', reason: `${value.reason}\n${nudge.reason}` };
  return value.decision ? value : nudge;
}

function runStop(input, env) {
  if (input.continuationActive || input.terminationReason !== 'NO_TOOL_CALL') return {};
  const workspace = workspaceOf(input);
  const open = findOpen({ workspace, home: lazyelHome(env) });
  if (!open || open.workspace !== workspace) return {};
  const { run } = open;
  if (run.conversationId && input.conversationId && run.conversationId !== input.conversationId) return {};
  if (!['working', 'verified'].includes(run.state) || run.stopNudges >= HARD.stopNudges) return {};
  run.stopNudges += 1;
  saveRun(open.dir, run);
  return { decision: 'continue', reason: stopNudge(run, leftText(open)) };
}

// Which stages and done checks the run still owes, in a few words. One done check is what the
// nudge already speaks of, so it is counted only when there are several.
function leftText(open) {
  try {
    const left = leftOf(open);
    const parts = [];
    if (left.stages.length) parts.push(`단계 ${left.stages.join('·')}`);
    if (open.run.state !== 'verified' && left.of > 1 && left.checks) parts.push(`완료 확인 ${left.of}개 중 ${left.checks}개`);
    return parts.join(', ');
  } catch {
    return '';
  }
}

// The nudge is the one text a hook adds unasked, so what is left is cut to a fixed size.
export const STOP_LEFT_BYTES = 90;
export const stopNudge = (run, left = '') => `${run.state === 'verified'
  ? `/lz 실행 ${run.id}: 완료 확인은 통과했다. lazyel report로 보고하고 닫는다.`
  : `/lz 실행 ${run.id}이 열려 있다. 일이 끝났으면 lazyel finish로 확인하고 닫는다. 사용자 답을 기다리는 중이면 그대로 멈춘다.`}${left ? ` 남은 것: ${oneLine(left, STOP_LEFT_BYTES)}` : ''}`;

const HANDLERS = { SessionStart: onSessionStart, PreToolUse: onPreToolUse, Stop: onStop };


// The key names (never values) of a PreToolUse input that named no tool. Such a call goes
// to human confirmation, and `doctor` shows the shape. No alias is guessed.
export const UNREAD_KEY = 'unreadPreToolUse';
const keyNames = (value) => (value && typeof value === 'object' && !Array.isArray(value)
  ? Object.keys(value).slice(0, 20).map((key) => oneLine(key, 40)).sort()
  : []);

function noteSeen(event, env, input) {
  try {
    const home = lazyelHome(env);
    const named = typeof input?.toolCall?.name === 'string' && input.toolCall.name.trim();
    recordHookObservation(ROOT, home, event, input, {
      coalesce: event === 'PreToolUse' && !!named,
      annotate(seen, at) {
        if (event === 'SessionStart' && input?.conversationId) {
          const open = findOpen({ home, workspace: workspaceOf(input) });
          if (open && differentConversation(open.run, input.conversationId)) seen[event].interruptedRun = open.run.id;
        }
        if (event === 'PreToolUse' && !named) {
          seen[UNREAD_KEY] = { at, keys: keyNames(input), toolCallKeys: keyNames(input?.toolCall), count: (seen[UNREAD_KEY]?.count ?? 0) + 1 };
        }
      },
    });
  } catch {
    // A note that cannot be written leaves doctor saying "not seen"; the hook itself goes on.
  }
}

// What an event answers, without the note that it was seen. The doctor's byte audit asks this, so
// that measuring the hooks does not look like the host having run them.
export function respond(event, input, env = process.env) {
  return HANDLERS[event](input ?? {}, env);
}

export function handle(event, input, env = process.env) {
  if (!Object.hasOwn(HANDLERS, event)) return {};
  noteSeen(event, env, input);
  try {
    return respond(event, input, env);
  } catch (error) {
    // A guard that cannot decide hands the tool call to the human; other events stay silent.
    if (event === 'PreToolUse') return { decision: 'ask', reason: `Lazyel 가드 오류: ${oneLine(error.message, 160)}` };
    return NEUTRAL[event];
  }
}
