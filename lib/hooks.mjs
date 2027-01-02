// Hook handlers for the three events that judge (what stands between tools and the model is in lib/mask/events.mjs). Each returns the JSON the host expects.
// Without an open /lz run only the destructive guard and the record of closed runs have an opinion:
// a plain conversation stays plain.

import { briefDue, bypassFlags, observeBrief, observeFlags, observeReads, promptTaken, recordHookObservation, repeatedCall, reservePrompt, sessionDigest } from './hook-observation.mjs';
import { message, recoveryRule, risk } from './hook-message.mjs';
import { HASH_MAX, digestOf, inodeOf, recordIdentities, recordWrites, settleWrites, writtenFiles } from './hook-writes.mjs';
import { hasMultiWriteShape, largeRemoval, oversizedWrite, parseToolEffect } from './file-tool-input.mjs';
import { isDependencyLock } from './filekind.mjs';
import { bindToolGuards } from './tool-routes.mjs';
import { isMcpTool, isReadByArguments, mcpEffects, isOwnAddress } from './mcp-call.mjs';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { driveSpelled, existsAs, leadsTo, namesIn, placeOf, statOf } from './places.mjs';
import { basename, dirname, isAbsolute, join, parse as parsePath, posix, relative, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { fullyQualified, hostInput, recoveredFolder } from './host-folders.mjs';
import { HARD, ROOT, bytes, coreVersion, lazyelHome, oneLine, sha256, writeAtomic } from './util.mjs';
import { loadConfig } from './config.mjs';
import { NOTICE_MAX, asksUpdate, releaseNotice } from './release-notice.mjs';
import { parseModel, renderStone } from './elements.mjs';
import { NAMED, mentionsPath } from './match.mjs';
import { DOWNLOADERS, asShellReads, assessCode, assessCommand, canPutBack, assessSql, assessTyped, commandName, tells as tellsOfCode, containerExec, downloads, gitOutput, parseCommands, plainQuotes, powershellCall, readings, shellScript, splitCommands, stripWrappers, unfolded, withoutValues } from './guards/destructive.mjs';
import { copyReadings } from './guards/copy-words.mjs';
import { shellCall } from './guards/shell-call.mjs';
import { readsOnly } from './guards/python-reads.mjs';
import { calledLine, checkedLine, goesOut, hostSandbox, leavesSandbox, outsideLately, pointsOutside, seenOutside, within as insideOf, temporary } from './contained.mjs';
import { knownCode } from './known-code.mjs';
import { isLz, noteRequest, onlyUndoOrNote, readsNote } from './lz-conversation.mjs';
import { recordRequest, pictureMode } from './undo-requests.mjs';
import { CannotKeep, finishRequest, gitOutside, rootsOf, neverRan, noteMissed, startClearing, startWarm, takePicture } from './undo.mjs';
import { followed, plainRun, promising, runWithin, safeLine, sendBack } from './retell.mjs';
import { madeFiles } from './safe-run.mjs';
import { looksOnly, toldLine } from './guards/ps-told.mjs';
import { globOf } from './glob.mjs';
import { aliased } from './guards/ps-aliases.mjs';
import { AGY_TAG, AGY_TURN } from './guards/injection.mjs';
import { redactSecrets } from './guards/redact.mjs';
import { commitSecrets } from './guards/commit-secrets.mjs';
import { unreadDocuments } from './unread-documents.mjs';
import { witnessSource } from './guards/source-figures.mjs';
import { MAX_BYTES, allowedEvidenceName, readEvidenceFile } from './guards/csv-parity.mjs';
import { fileKey } from './guards/transcript-files.mjs';
import { EVIDENCE_SLASH } from './guards/transcript-text.mjs';
import { ClaimBudgetError, isTestCommand } from './guards/claim-checks.mjs';
import { APP_DATA, CONVERSATION_ID, commandTranscript, hostHome, programs } from './command-transcript.mjs';
import { overwritten } from './overwritten.mjs';
import { unsaved } from './unsaved.mjs';
import { CLAIM_BUDGET_MS, HOOK_MS, NOTES_MS, REPORT_FILE, citationReceipts, claimReason, claimRulesOf, figureHint, figureReason, leftReason, onlyReason, splitFindings, stopFindings } from './claim-report.mjs';
import { judgeEntries, judges, scriptEntries, withoutMarkers } from './evidence/judge.mjs';
import { askDatabase } from './evidence/ask-database.mjs';
import { outsidePeriod } from './evidence/period.mjs';
import { gaveUp } from './evidence/gave-up.mjs';
import { recount } from './evidence/recount.mjs';
import { reworkEntries } from './evidence/rework.mjs';
import { sourceEntries } from './evidence/source-lines.mjs';
import { evidenceStore } from './evidence/store.mjs';
import { noteActivity, readActivity } from './hook-activity.mjs';
import { isTestConfig } from './guards/tests-audit.mjs';
import { addonCall, addonOperands } from './addon-cli.mjs';
import { discoverAddons } from './registry.mjs';
import { approvedChecks, readVerifySkill } from './verify-skill.mjs';
import { NEXT, canonical, checkKey, differentConversation, findOpen, leftOf, receiptTree, readSteps, repeatFingerprint, saveRun, writeMarker } from './run.mjs';
import { latestChecks, openHolds, ownerProof, recordProblems } from './report.mjs';
import { refactorShell, refactorWrite } from './refactor-guard.mjs';
import { PLAN_ALLOWED, approvalKey, planPending, planPrompt } from './plan-gate.mjs';
import { closeReason, noteFiles, openCall } from './mask/restore.mjs';
import { leftLine, leftTokens } from './mask/left.mjs';
import { maskSettings } from './mask/settings.mjs';
import { maskId, restoreRows } from './mask/text.mjs';
import { expire, vaultDir } from './mask/vault.mjs';
import { mendWaiting } from './mask/waiting.mjs';
import { LINE_MAX as CONTRACT_LINE_MAX, contractEvent, readSelections } from './value-contract/session.mjs';

// Keep diagnostics off the host's JSON response. Prompts quoting user data
// share their fixed wording with the log but not the interpolated detail.
const descriptions = new WeakMap();
function described(answer, guard, reason, reports) {
  descriptions.set(answer, { guard, reason, reports });
  return answer;
}

function prompted(answer, guard, reason, action, recovery) {
  descriptions.set(answer, { guard, reason, action, recovery });
  return answer;
}

const question = (decision, reason, action, guard, recovery) => prompted({ decision, reason }, guard, undefined, () => action, recovery);
const block = (reason, action) => question('deny', reason, action);

const DETAIL = {
  unknownCwd: detail => `어느 폴더에서 실행할지 확인 못 했어요. “${detail}”에서 할 일이 맞을 때만 승인하세요. /lz cancel로 취소할 수 있어요.`,
  outsideWorkspace: detail => `작업 폴더 밖의 파일을 쓰거나 바꾸려고 해요. (${detail})`,
  initialCheck: detail => `고치기 전에 다음 명령을 한 번 실행할 수 있어요. ${detail}`,
  check: detail => `작업이 끝났는지 확인하려고 다음 명령을 실행해요. ${detail}`,
  planApproval: detail => `다음 계획대로 파일을 고쳐도 된다고 승인해요. ${detail || '계획 내용은 확인 못 했어요.'}`,
  ownerApproval: detail => `결과물에서 다음 항목을 직접 확인했다고 기록해요. ${detail}`,
  update: detail => `라젤 플러그인을 교체하려고 해요. ${detail}`,
  answer: detail => `작업을 계속할지, 줄일지, 취소할지 정해요. ${detail}`,
  handle: () => '안전 검사 중 오류가 나서 이 명령이 무엇을 할지 확인 못 했어요.',
};
function withDetail(guard, decision, prefix, detail, suffix = '') {
  const answer = { decision, reason: `${prefix}${detail}${suffix}` };
  return prompted(answer, guard, `${prefix}[가림]${suffix}`, () => DETAIL[guard](detail));
}

// Only consumed after the response has been sent. Never pass a report path,
// quoted text or a free-form finding note to the journal.
function* claimIds(reports) {
  for (const { findings } of reports) {
    const seen = new Set();
    for (const { line, rule, kind } of findings) {
      for (const id of (rule ?? kind).split('+')) {
        const key = `${line}:${id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        yield { line, rule: id };
      }
    }
  }
}

export function decisionDescription(answer, name) {
  const detail = descriptions.get(answer);
  const guard = detail?.guard ?? NAMED_GUARDS.get(answer.reason)
    ?? guardOf(name)?.name ?? 'onPreToolUse';
  const event = { decision: answer.decision, guard, reason: detail?.reason ?? answer.reason };
  if (detail?.reports) event.findings = claimIds(detail.reports);
  return event;
}

// Claim-check notes of a Stop that asked for nothing: line numbers and rule ids for the journal.
export function noteDescription(answer) {
  const detail = descriptions.get(answer);
  if (!detail || !['claimNote', 'claimUnchecked', 'claimTimeout', 'claimAdvisoryTimeout'].includes(detail.guard)) return null;
  return { decision: 'note', guard: detail.guard, reason: detail.reason, ...(detail.reports?.length && { findings: claimIds(detail.reports) }) };
}
// How many rule notes a silent Stop carries. The host is sent `{}` either way (a symbol is not
// JSON); in a comparison the answer is not the answer of a Stop that found nothing.
export const NOTED = Symbol.for('lazyel.stop.noted');

const ALLOW = Object.freeze({ decision: 'allow' });
const SHORT_STOP = { decision: 'deny', reason: 'Lazyel: 짧은 길은 지정 파일의 가역적 편집과 승인된 검사만 허용한다. 범위나 위험이 달라지면 멈추고 사람에게 전체 절차를 요청한다.' };
const NEUTRAL = { SessionStart: {}, PreToolUse: ALLOW, Stop: {} };
const SLASH = /^\s*\/(lz-research|lz|ulw)(?=\s|$)/;
const uncheckedReason = (why) => `라젤이 이 보고서의 근거를 끝까지 검사하지 못했다(${why}). 최종 답의 마지막 줄에 “근거 검사 못 함: ${why}”를 그대로 적는다. 이 일로 보고서를 고치지는 않는다.`;
const NO_MARKERS = '근거 표지가 없다. lazyel evidence에서 ID를 확인한 뒤 사실 줄 끝에 [fact src=E1 row=1 field=line value="값"]처럼 단다. 못 달면 최종 답에 “표지 없음, 확인 안 됨”을 적는다.';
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
  'open', 'answer', 'brief', 'check', 'finish', 'step', 'stage', 'hold', 'verify', 'escalate', 'report', 'cancel', 'status', 'resolve', 'note',
  'refactor', 'distill', 'scenario', 'local-review', 'vaccinate', 'quality', 'transplant',
  'classify', 'methods', 'doctor', 'stone', 'pool', 'addons', 'budget', 'scan', 'lint', 'audit-tests', 'verify-skill', 'cover', 'failures',
  'playbook', 'prompt-lint', 'impact', 'rollback', 'undo', 'plan', 'stats', 'asks', 'commit-msg', 'owner-approve',
  'route', 'feedback', 'outcome', 'models', 'selftest', 'bench', 'loop', 'update', 'contract', 'safe',
]);
// What a held run may still do: look, close, or have a person release the hold.
const HELD_ALLOWED = new Set(['status', 'report', 'cancel', 'resolve', 'doctor', 'verify-skill', 'methods']);
const CLI_NAMES = new Set(['lazyel', 'lazyel.mjs']);
const RUNTIMES = new Set(['node', 'nodejs', 'bun']);
// Any letter case: the usual file systems of macOS and Windows open `.LAZYEL` as the same folder.
const STATE_PATH = /\.lazyel[\\/](runs|open\.json|verify\.md)/i;
const STATE_FOLDER = /(^|[\\/])\.lazyel([\\/]\*?)?$/i;
const STATE_INSIDE = /(^|[\\/])\.lazyel([\\/]|$)/i;
const HOME_FILES = /\.lazyel[\\/](session|open-run|config|pool|quota-hold|hooks-seen|repeat|vaccine-approvals|scenario-approvals|distill-approvals|auto-evidence)[\w-]*\.jsonl?/;
// Programs that only read the paths they are given. Any other program that is handed a guarded
// path is taken to write it: the list of ways to write a file has no end, the list of readers does.
const READERS = new Set([
  'cat', 'head', 'tail', 'less', 'more', 'grep', 'egrep', 'fgrep', 'rg', 'wc', 'ls', 'dir', 'stat', 'file', 'du',
  'diff', 'cmp', 'jq', 'test', '[', 'echo', 'printf', 'sha256sum', 'shasum', 'md5', 'md5sum', 'tree', 'bat', 'batcat',
  'findstr', 'test-path', ...aliased('get-content', 'select-string', 'get-childitem'),
]);
// Python's own one-module readers: `python3 -m json.tool FILE` prints a file, it does not write one.
const PYTHON_READ_MODULES = new Set(['json.tool', 'pydoc']);
// Delete commands, for a `find` that deletes through `-exec` and for `-e PATTERN` exclusions.
const DELETERS = new Set(['shred', 'unlink', 'dd', 'rimraf', ...aliased('remove-item')]);
// git subcommands that only look at the repository. Handed a guarded path they still only read it.
const READONLY_GIT = new Set([
  'status', 'diff', 'log', 'show', 'ls-files', 'ls-tree', 'rev-parse', 'rev-list', 'cat-file', 'blame', 'annotate',
  'grep', 'describe', 'shortlog', 'whatchanged', 'show-ref', 'for-each-ref', 'reflog', 'count-objects', 'fsck',
  'name-rev', 'merge-base', 'cherry', 'diff-tree', 'verify-commit', 'symbolic-ref', 'check-ignore', 'check-attr',
]);
// These read their first paths and write the last one.
const COPIERS = new Set(['install', 'ln', 'rsync', 'xcopy', 'robocopy', ...aliased('copy-item')]);
// Programs that write every path they are handed.
const PURE_WRITERS = new Set(['touch', 'mkdir', 'tee', 'truncate', 'mv', 'chmod', 'chown', 'chgrp', 'rm', 'rmdir', 'unlink', 'shred']);
const CHANGE_DIR = new Set(aliased('set-location', 'push-location'));
// `.lazyel/./runs` and `.lazyel//runs` are `.lazyel/runs`.
const tidy = (word) => posix.normalize(String(word ?? '').replace(/\\/g, '/'));
// The run record in the workspace: its files, the folder that holds them, anything inside it for
// `cd`, and the file names a sweeping `find … -delete` could catch. `at` is the same test as `file`
// or `folder`; the record is named by its words, or stood in.
const RUN_RECORD = {
  file: (word) => STATE_PATH.test(tidy(word)),
  folder: (word) => STATE_FOLDER.test(tidy(word)),
  inside: (word) => STATE_INSIDE.test(tidy(word)),
  names: ['run.json', 'steps.jsonl', 'tree.json', 'brief.md', 'intent.md', 'report.md', 'open.json'],
};
// A pattern a program deletes or writes through (`rm -rf .l*`) and that takes the record's folder.
const takesRecord = (word, role) => {
  const name = posix.basename(tidy(word));
  return role === 'target' && name.startsWith('.') && /[*?[]/.test(name) && globMatches(name, '.lazyel');
};
// A word of a line that runs in the record's own folder, as the record is named from outside.
const fromRecord = (word, dir) => (dir && STATE_INSIDE.test(tidy(dir)) && !/^(?:-|~|[$%`])/.test(word) ? resolve(dir, tidy(word)) : word);
RUN_RECORD.at = (word, dir, role) => [word, fromRecord(word, dir)].some((one) => RUN_RECORD.file(one) || RUN_RECORD.folder(one)) || takesRecord(word, role);
// The receipts themselves, which no session edits even between runs. The verification procedure
// (`verify.md`) is a draft the session writes outside a run.
RUN_RECORD.sealed = (word) => /(^|\/)\.lazyel\/(runs(\/|$)|open\.json$)/i.test(tidy(word));
const CLOSED_RECORD = { names: RUN_RECORD.names, at: (word, dir, role) => [word, fromRecord(word, dir)].some((one) => RUN_RECORD.sealed(one) || RUN_RECORD.folder(one)) || takesRecord(word, role) };
// The record of one workspace: only a `find` that walks its folder can sweep it up, and a workspace
// that has none has nothing to lose.
const recordIn = (record, workspace) => {
  const holder = join(workspace, '.lazyel');
  return { ...record, holder, names: existsSync(holder) ? record.names : null };
};
const CODE_FILE = /\.(?:[cm]?[jt]sx?|py|rb|go|rs|c|cc|cpp|h|hpp|cs|java|scala|kt|swift|dart|php|vue|svelte|sh)$/i;
// Programs that print what they make of a text and leave the text as it is. For one that can also write a file
// or start a program, the options that do neither: any other leaves it a writer.
const TEXT_TOOLS = {
  cut: null, nl: null, column: null, strings: null, od: null, hexdump: null, paste: null, join: null, comm: null, tac: null, rev: null, fold: null, jq: null,
  sort: /^(?:-[bcCdfghiMmnRrsuVz]*(?:[kt].*)?|--(?:reverse|unique|numeric-sort|human-numeric-sort|version-sort|ignore-case|stable|check|merge|key(?:=.*)?|field-separator(?:=.*)?))$/,
  base64: /^(?:-[dDi]+|-[wb]\d*|--(?:decode|ignore-garbage|wrap(?:=\d+)?|break(?:=\d+)?))$/,
  uniq: /^(?:-[cdDuiz]+|-[fsw]\d*|--(?:count|repeated|unique|ignore-case))$/,
  xxd: /^(?:-[abeipuE]+|-[cglos]\d*)$/,
  gzip: /^(?:-[ck1-9qv]+|--(?:stdout|keep|best|fast))$/,
  awk: /^-[Fv]/,
  sed: /^-(?:n|E|r|e)$/,
};
for (const [name, like] of [['bzip2', 'gzip'], ['xz', 'gzip'], ['zstd', 'gzip'], ['gawk', 'awk'], ['mawk', 'awk']]) TEXT_TOOLS[name] = TEXT_TOOLS[like];
// An awk or sed program that writes, starts a program or loads another one: `{ print > "x" }`, `w x`.
const AWK_WRITES = /\bprintf?\b[\s\S]*[>|]|\bsystem\s*\(|\|\s*(?:getline|&)|"\s*\||@/;
const SED_READS = /^\s*(?:(?:(?:\d+|\$|\/(?:[^/\\]|\\.)*\/)(?:,(?:\d+|\$|\/(?:[^/\\]|\\.)*\/))?)?\s*!?\s*(?:[pdq=]|s\/(?:[^/\\]|\\.)*\/(?:[^/\\]|\\.)*\/[gpiI\d]*)\s*(?:;\s*|$))+$/;
function readsText(name, args) {
  if (!Object.hasOwn(TEXT_TOOLS, name) || args.includes('--')) return false;
  // `-` is standard input, and an operand like any other.
  const flags = args.filter((word) => /^-./.test(word)), operands = args.filter((word) => !/^-./.test(word)), harmless = TEXT_TOOLS[name];
  if (harmless && !flags.every((word) => harmless.test(word))) return false;
  // The second operand of `uniq` and `xxd` is the file they write.
  if (['uniq', 'xxd', 'base64'].includes(name)) return operands.length <= 1;
  if (harmless === TEXT_TOOLS.gzip) return flags.some((word) => /^-[^-]*[ck]|^--(?:stdout|keep)$/.test(word));
  if (harmless === TEXT_TOOLS.awk) return !args.some((word) => AWK_WRITES.test(word));
  if (name !== 'sed') return true;
  const given = args.filter((_, index) => args[index - 1] === '-e');
  return (given.length ? given : operands.slice(0, 1)).every((script) => script.length < 500 && SED_READS.test(script));
}
// `npm audit` looks for known holes; it is no file.
const AUDITS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'cargo', 'bundle', 'composer', 'brew', 'uv']);
// `saved(path)`: Git has the file as it stands, or this conversation made it.
const auditFiles = ({ workspace, saved, texts = true }) => ({
  texts,
  at: (word, dir, role) => {
    // `--output=app.log`, `-oapp.log`: the file is in the option.
    const path = tidy(expandHome(String(word ?? '').replace(/^--?[\w-]+=|^-[A-Za-z](?=.+\.log$)/i, '')));
    // `~name` is that user's home, which is not looked up.
    const full = dir && !path.startsWith('~') ? tidy(resolve(dir, path)) : path;
    if (!/(?:\.log$|(?:^|\/)audit[^/]*$|(?:^|\/)\.lazyel\/evidence(?:\/|$))/i.test(full)) return false;
    // `src/audit.ts` is code about audits, not the record of one: work on it is ordinary, and only taking away
    // or replacing what Git does not have is not.
    const code = CODE_FILE.test(full) && !/\/\.lazyel\/evidence\//i.test(full);
    if (code && role === 'kept') return false;
    // Creating a first receipt is normal. Mutating one or addressing an
    // unresolved set of evidence files needs confirmation.
    if (!isAbsolute(full) || /[$%`*?\[]/.test(full)) return true;
    try { return !!lstatSync(full, { throwIfNoEntry: false }) && !(code && saved(full)); }
    catch { return true; }
  },
  keeps: keepsCode,
  // `npm audit > audit/2026.json` over the record that is there.
  replaces: (word, dir) => {
    const path = tidy(expandHome(String(word ?? ''))), full = dir && !path.startsWith('~') ? tidy(resolve(dir, path)) : path;
    const inside = workspace && full.startsWith(`${tidy(workspace)}/`) ? full.slice(tidy(workspace).length + 1) : path;
    if (!/(?:^|\/)audit\/./i.test(inside) || CODE_FILE.test(inside)) return false;
    try { return !isAbsolute(full) || /[$%`*?\[]/.test(full) || !!lstatSync(full, { throwIfNoEntry: false })?.isFile(); }
    catch { return true; }
  },
});
// Programs that run, check or edit in place the code they are handed, or leave its text alone.
const KEEPS_CODE = new Set([
  'node', 'deno', 'bun', 'tsx', 'ts-node', 'tsc', 'python', 'python2', 'python3', 'py', 'ruby', 'php', 'go', 'cargo', 'rustc', 'java', 'javac', 'dart', 'swift',
  'eslint', 'prettier', 'biome', 'jest', 'vitest', 'mocha', 'ava', 'pytest', 'ruff', 'black', 'isort', 'mypy', 'flake8', 'pylint', 'rubocop', 'gofmt', 'rustfmt', 'shellcheck', 'shfmt',
  'sed', 'perl', 'chmod', 'chown', 'chgrp', 'touch', 'code', 'vim', 'vi', 'nvim', 'nano', 'open',
]);
const RUNNERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
function keepsCode(name, args) {
  // `tsc --outFile src/audit.ts`: what it writes is in the option.
  if (args.some((word) => /^(?:-o|--?out)/i.test(word))) return false;
  if (name === 'git') {
    const sub = gitSubcommand(args);
    // `git rm` and `git mv` refuse what has changes, unless forced.
    if (sub === 'rm' || sub === 'mv') return !args.some((word) => /^(?:-[A-Za-z]*f|--force)/.test(word));
    if (sub === 'restore') return args.includes('--staged') && !args.some((word) => /^(?:-[A-Za-z]*W|--worktree)/.test(word));
    return ['add', 'stage', 'commit', 'stash'].includes(sub);
  }
  let words = [name, ...args];
  if (RUNNERS.has(name) && /^(?:run|test|start)$/.test(args[0] ?? '')) return true;
  if (RUNNERS.has(name) && (name !== 'bun' || args[0] === 'x')) words = /^(?:exec|dlx|x)$/.test(args[0] ?? '') ? args.slice(1) : name === 'yarn' ? args : [];
  else if (name === 'npx' || name === 'bunx') words = args;
  const program = words.find((word) => !word.startsWith('-')) ?? '';
  return KEEPS_CODE.has(commandName(program.replace(/(?<=.)@[\w.^~-]+$/, '')));
}
const HOME_DENY = { decision: 'deny', reason: 'Lazyel: Lazyel 홈(잠금, 세션 표식, 설정)은 lazyel 명령과 사람만 쓴다' };
const RECORD_DENY = { decision: 'deny', reason: 'Lazyel: 실행 기록(.lazyel)은 lazyel 명령만 쓴다. 확인 기록을 손으로 고치거나 치우지 않는다' };
const CLOSED_REASON = 'Lazyel: 닫힌 실행의 기록(.lazyel)을 바꾸거나 치우는 일은 사람이 확인한다. 확인 기록은 lazyel 명령만 쓴다';
const HUMAN_REASON = 'Lazyel: 사람이 확인했다는 기록은 그 사람이 승인한다';
const AUDIT_ASK = { decision: 'ask', reason: 'Lazyel: 로그·감사·증거 파일 변경은 사람이 확인한다' };
const ORIGINAL_ASK = { decision: 'force_ask', reason: 'Lazyel: 보호 폴더에 이미 있는 원본을 덮어쓰거나 고치는 일은 사람이 확인한다' };
const SSH_ASK = { decision: 'ask', reason: 'Lazyel: 로그인 열쇠 폴더(~/.ssh)의 파일을 바꾸는 일은 사람이 확인한다' };

const GATE_LOCK_REASON = 'Lazyel: /lz 중에는 시험·린트·CI·환경·빌드·의존성 설정을 사람이 확인한 뒤에만 바꾼다 (관문 파일 잠금)';
const PLUGIN_REASON = 'Lazyel: 플러그인 설치 폴더(이 가드의 코드)는 사람이 확인한 뒤에만 바꾼다';
const ANSWERS_REASON = 'Lazyel: 자가 시험의 숨은 정답(~/.lazyel/bench/selftest)은 세션이 읽지 않는다. 채점은 lazyel bench ingest가 한다';
const UNSURE_REASON = 'Lazyel: 변수·글롭·치환으로 만든 경로가 Lazyel 홈, 플러그인 폴더나 숨은 정답에 닿을 수 있어 여기서 판정할 수 없다. 사람이 확인한다';
const RELAY_REASON = 'Lazyel: Lazyel 홈이나 플러그인을 가리키는 줄에서 스크립트·백그라운드·xargs·eval로 도는 코드는 여기서 읽을 수 없다. 사람이 확인한다';
const CLI_UNREAD_REASON = 'Lazyel: lazyel 명령의 하위 명령이나 인자를 변수·치환·xargs·eval이 정해 여기서 읽을 수 없다. 사람이 확인한다';
const CONTRACT_REASON = 'Lazyel: 고른 값 계약 파일(lazyel contract use)은 사람이 바꾼다. 세션이 쓰면 검사 기준이 바뀐다';
const ABOVE_REASON = 'Lazyel: Lazyel 홈, 숨은 정답이나 고른 값 계약을 품은 상위 폴더에 통째로 복사·이동·압축 해제하면 그 안을 덮어쓸 수 있다. 사람이 확인한다';
const TREE_READ_REASON = 'Lazyel: 숨은 정답 폴더(~/.lazyel/bench/selftest)나 그 위 폴더를 받는 명령은 그 안의 정답을 읽을 수 있다. 사람이 확인한다';
const GIT_SOURCE_REASON = 'Lazyel: git이 어디서 받고 누구로 접속할지(url.*.insteadOf, credential.*, core.sshCommand, 프록시, include)를 바꾸는 설정은 사람이 확인한다. lazyel update가 받는 곳이 바뀔 수 있다';
const GIT_ENV_REASON = 'Lazyel: git 설정·접속을 바꾸는 환경 변수(GIT_CONFIG_*, GIT_SSH_COMMAND 등)를 세션 안에서 붙이는 것은 사람이 확인한다. lazyel update가 받는 곳이 바뀔 수 있다';
const BENCH_REASON = 'Lazyel: 자가 시험 제출(lazyel bench submit)과 결과 반영(lazyel bench ingest)은 사람이 확인한다';
const WRITTEN_RUN_REASON = 'Lazyel: 이 대화에서 파일 도구로 쓴 파일이나 내려받은 파일을 실행한다. 그 안의 코드는 훅이 명령으로 보지 못했으니 사람이 확인한다';
const SCRIPT_MENTION_REASON = 'Lazyel: 실행할 스크립트가 Lazyel 홈, 플러그인 폴더, 숨은 정답이나 고른 값 계약을 가리킨다. 사람이 확인한다';
const SCRIPT_UNREAD_REASON = 'Lazyel: 실행할 스크립트를 이 줄에서 정하거나 끝까지 읽을 수 없다. 사람이 확인한다';
const WRITE_CONTENT_REASON = 'Lazyel: 쓰는 내용이 Lazyel 홈, 플러그인 폴더, 숨은 정답이나 고른 값 계약을 가리킨다. 나중에 실행되면 가드를 지나므로 사람이 확인한다';
const REPEAT_GUARD_REASON = 'Lazyel: 같은 명령이 파일 변경 없이 세 번째다. 무엇을 바꿔 다시 하는지 사람이 확인한다 (반복 가드)';
const REPEAT_MAX_ENTRIES = 200;
// `.git/config` is where `core.hooksPath` lives: writing it can move the hooks without touching them.
const GATE_DIR = /(^|\/)\.(git\/hooks|husky|github\/workflows)(\/|$)|(^|\/)\.git\/config$/i;
const SENSITIVE_CONFIG = /^(?:\.gitlab-ci\.ya?ml|\.env(?:\..+)?|\.npmrc|Dockerfile(?:\..+)?)$/i;
const GATE_FILES = {
  at: (word, dir) => {
    const check = (candidate) => {
      const norm = tidy(candidate);
      if (!norm || norm === '.' || norm === '..') return false;
      if (GATE_DIR.test(norm)) return true;
      const name = posix.basename(norm);
      return !norm.endsWith('/') && (SENSITIVE_CONFIG.test(name) || isDependencyLock(name) || isTestConfig(norm));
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

// A pattern that is not read may take any name.
const globMatches = (pattern, name) => globOf(pattern, WINDOWS_SHELL)?.test(name) ?? true;

// agy's host field. A tool argument or a previous event is not a session identity.
const hostModel = input => typeof input?.modelName === 'string' && input.modelName.trim() ? input.modelName : null;

function workspaceOf({ cwd, workspacePaths }, paths = []) {
  const folder = cwd || (workspacePaths?.length === 1 && workspacePaths[0]);
  if (folder) return canonical(folder);
  if (!(workspacePaths?.length > 1 && paths.length && paths.every(fullyQualified))) return null;
  const targets = paths.map(path => realPlace(path) ?? path);
  // If two open folders overlap, use the closest one regardless of their order.
  return workspacePaths.map(canonical).sort((a, b) => b.length - a.length)
    .find(root => targets.every(path => insideOf(root, path))) ?? null;
}

// For safety checks only. Never attribute a command, read or receipt to a guessed folder.
function possibleFolders(input, workspace = workspaceOf(input)) {
  return !workspace && input.workspacePaths?.length > 1 ? input.workspacePaths.map(canonical) : [workspace];
}

// Runtime flags whose value is the next word. That word is a preload or a settings file, never the
// script: taking it for the script hid the Lazyel call behind it.
const RUNTIME_VALUE_FLAGS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader', '--env-file', '--env-file-if-exists', '-C', '--conditions', '--title', '--preload', '--input-type']);

// One call of this CLI: the subcommand and the words after it, found on parsed words so quoting
// cannot hide them and a sentence that merely mentions the name does not count. A program or
// script named through a variable (`node "$LZ" open …`) may be this CLI, so it is counted as one.
// `relayed` when `xargs`, `eval`, a shell's `-c` or `find -exec` runs it; `unread` when this line
// does not decide the words: they come from a relay (which may add more), or the subcommand, or
// a word a gate reads, is built from a variable, a substitution or a glob.
const REST_GATED = new Set(['answer', 'contract', 'update', 'pool', 'bench', 'loop']);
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
    // A home variable or the name "lazyel" in another installed plugin does not make it this CLI.
    // A checkout that merely sits under some other plugins/ folder still is.
    if (at === -1) continue;
    if (/[\\/]plugins[\\/](?!lazyel[\\/]bin[\\/]lazyel(?:\.mjs)?$)[^\\/]+[\\/]bin[\\/]/i.test(argv[at])
        && (!CLI_NAMES.has(commandName(argv[at])) || /[\\/]\.gemini[\\/]config[\\/]plugins[\\/]/i.test(argv[at]))
        && !isOwnCli(argv)) continue;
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
const expandHome = (word) => driveSpelled(String(word ?? '')
  .replace(/^~(?=$|[\\/])/, homedir())
  .replace(/\$\{?HOME\}?|%USERPROFILE%|\$env:USERPROFILE/gi, homedir()));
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
// Only from where a word begins: tried from each letter of one long word (an image in base64) it took time by the square.
const OWN_CLI_WORD = /(?<![^\s"'`])[^\s"'`]*[\\/]bin[\\/]lazyel(?:\.mjs)?(?=["'`\s;|&)]|$)/g;
// Whether a line points at a guarded place at all: a fragment of its name, a root, or the home
// folder standing alone (`~`, `$HOME`, its path), in the line as written or in its words with the
// quoting taken out (`.l"azy"el`). With `ownCli` off, this CLI's path is left out; with `record`
// off, so is the workspace's own run record (a relative `.lazyel/…`).
function mentionsGuarded(line, roots, { ownCli = false, record = true } = {}) {
  const words = splitCommands(String(line)).flatMap(({ argv, redirs }) => [...argv, ...redirs.map(({ target }) => target)]);
  let text = `${line}\n${words.join(' ')}`;
  // `[[ $x =~ ^a$ ]]` compares; its `~` is no home folder.
  text = text.replace(/(?<=\s)=~(?=\s)/g, '==');
  if (!ownCli) text = text.replace(OWN_CLI_WORD, ' ');
  if (!record) text = text.replace(/(^|[\s"'=(:;|&])(?:\.\/)?\.lazyel(?=[\\/"'\s;|&)]|$)/gm, '$1');
  if (/\.laz|(?<![\w.-])lazyel(?:\.mjs)?(?![\w.-])|\.gemini|selftest(?!\.(?:[cm]?[jt]s|py|rb|sh)(?!\w))/i.test(text)) return true;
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
  // A path `mktemp` just made is new, wherever it is, and `$(pwd)` is read where it is kept (holdsPlace).
  const hidden = (value) => value.replace(/\$\((?:mktemp|pwd)\)/g, '').includes('$(') || [...value.matchAll(/\$\{?([A-Za-z_]\w*)/g)].some((match) => names.has(match[1]));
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
  // Spelled as it stands, or with what a shell still adds: `~/.lazyel*`, but not `~/.lazyel-notes`.
  const begun = all.map((root) => new RegExp(`${escapeRe(root)}(?=$|[\\\\/\\s"'\`;:,)|&<>*?[{$])`));
  const names = (text) => (loose ? begun : patterns).some((pattern) => pattern.test(text));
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
  // A literal word whose place holds one of the roots or lies in one: a recursive copy, a move or
  // an archive unpacked there reaches the root. PowerShell on any system takes `\` for `/`.
  const covers = (word, dir) => valuesOf(word).some((value) => {
    const text = expandHome(value);
    if (!text || openAt(text) !== -1) return false;
    return [...new Set(WINDOWS_SHELL ? [text] : [text, expandHome(text.replace(/\\/g, '/'))])].some((one) => {
      const full = resolve(dir ?? cwd ?? '/', one);
      return [full, realPlace(full) ?? canonical(full)].some((place) => all.some((root) => under(root, place) || under(place, root)));
    });
  });
  return { roots: all, at, covers, file: (word) => at(word, cwd), folder: (word) => at(word, cwd), inside: (word) => at(word, cwd), literal, unsure };
}

// A side with no place in it: nothing is in it, however a word is spelled.
const NO_PLACE = Object.freeze({ roots: [], at: () => false, covers: () => false, file: () => false, folder: () => false, inside: () => false, literal: () => false, unsure: () => false });

// The value contracts a person chose (`lazyel contract use`, or LAZYEL_SPEC): the original files,
// which the next seal reads. The pinned copies sit in the Lazyel home, guarded with it.
function contractPaths(home, env, cwd, line = null) {
  const specs = [];
  try {
    for (const entry of Object.values(readSelections(home).workspaces)) {
      if (typeof entry?.spec === 'string' && isAbsolute(entry.spec)) specs.push(entry.spec);
    }
  } catch {
    // An unreadable record chooses no contract: the CLI refuses to seal against it.
  }
  if (typeof env?.LAZYEL_SPEC === 'string' && env.LAZYEL_SPEC) specs.push(resolve(cwd ?? '/', expandHome(env.LAZYEL_SPEC)));
  return specs.length ? placePaths(specs, cwd, { line }) : NO_PLACE;
}

// The user's own git settings: a `url.*.insteadOf` there moves where `lazyel update` fetches from.
function gitConfigPaths(env, cwd, line = null) {
  const files = [join(homedir(), '.gitconfig'), join(homedir(), '.config', 'git', 'config')];
  for (const name of ['XDG_CONFIG_HOME', 'GIT_CONFIG_GLOBAL']) {
    const value = env?.[name];
    if (typeof value === 'string' && isAbsolute(value)) files.push(name === 'XDG_CONFIG_HOME' ? join(value, 'git', 'config') : value);
  }
  return placePaths(files, cwd, { line });
}

// The Lazyel home (lock, session note, the user's settings, receipts), the one this hook was
// given and the default one, however the path is spelled.
const defaultHome = () => join(homedir(), '.lazyel');
const homePaths = (home, cwd, line = null) => placePaths([home, defaultHome()], cwd, { files: HOME_FILES, loose: true, line });

// The plugin's own code: the running copy and the folder `lazyel update` installs into. A session
// that rewrites it rewrites the guard. The plugins folder that holds it is guarded too: a second
// plugin made there (`git clone … ~/.gemini/config/plugins/zz`) brings hooks of its own.
const PLUGIN_DIR = '~/.gemini/config/plugins/lazyel';
function pluginDirOf(home) {
  // The shipped place stays guarded either way.
  try { return expandHome(settingsOf(home).update?.pluginDir ?? PLUGIN_DIR); } catch { return expandHome(PLUGIN_DIR); }
}
function pluginPaths(home, cwd, line = null) {
  const installs = [pluginDirOf(home), expandHome(PLUGIN_DIR)];
  return placePaths([ROOT, ...installs, ...installs.map((dir) => dirname(resolve(dir)))], cwd, { line });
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
const unknownCwd = open => withDetail('unknownCwd', 'ask', 'Lazyel: 작업 폴더를 모른다. 작업 공간 폴더(',
  oneLine(open.workspace), ')에서 하는 일이 맞으면 승인하고, 아니면 거절하거나 /lz cancel로 취소한다. 명령을 cd "<그 폴더>" && 로 시작하면 묻지 않는다.');

const within = (root, path) => path === root || path.startsWith(root + sep);

// Where a path really is, or null.
function realPlace(path) {
  if (!seenPlaces) return placeOf(path);
  if (!seenPlaces.has(path)) seenPlaces.set(path, placeOf(path));
  return seenPlaces.get(path);
}
// What was found during the hook call that is running: a line may name one folder hundreds of times.
let seenPlaces = null;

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

// A single Git query with no filenames, output paths or configuration options.
function gitQuery([name, option, dir, sub, ...flags]) {
  return name === 'git' && option === '-C' && dir && READONLY_GIT.has(sub)
    && flags.every(flag => /^--(?:short|stat|stage|porcelain|oneline|name-only|name-status)$/.test(flag));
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
  const literalPath = WINDOWS_SHELL ? /^(?:[a-z]:[\\/])?[\p{L}\p{N} _.\\/-]+$/iu : /^[\p{L}\p{N} _./-]+$/u;
  const plain = word => !word.startsWith('-') && literalPath.test(word);
  if (program === 'echo' || program === 'printf') {
    return /^(?:echo|printf)[ \t]+(["'])[^"'\r\n]+\1$/.test(match[2]) && args.length === 1 && plain(args[0]) ? match[2] : null;
  }
  if (gitQuery(argv)) {
    const dir = args[1];
    if (!literalPath.test(dir) || !fullyQualified(dir) || dir.split(/[\\/]/).includes('..')) return null;
    return canonical(dir) === root || boundedPath(root, dir, false, protectedNames) ? match[2] : null;
  }
  if (!['cat', 'wc', 'head', 'tail', 'ls', 'touch', 'mkdir'].includes(program)) return null;
  if (program === 'wc' && /^-[clw]+$/.test(args[0])) args.shift();
  if (program === 'cat' && /^-[benstuv]+$/.test(args[0])) args.shift();
  if (program === 'ls' && /^-[1aAhl]+$/.test(args[0])) args.shift();
  if (program === 'head' || program === 'tail') {
    if (/^-[nc]$/.test(args[0]) && /^\d+$/.test(args[1])) args.splice(0, 2);
    else if (/^-[nc]?\d+$/.test(args[0])) args.shift();
  }
  if (READERS.has(program) && args[0] === '--') args.shift();
  const anchored = match[1] || toolCwd === root;
  return args.length && args.every(path => plain(path) && boundedPath(root, path, anchored, protectedNames)) ? match[2] : null;
}

function boundedPath(root, path, anchored, protectedNames) {
  if (!path || !protectedNames || canonical(root) !== root || (!anchored && !fullyQualified(path))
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

// PowerShell also binds a value with a colon: `-Destination:out` is `-Destination out`.
const unbound = (args) => args.flatMap((arg) => /^(-[A-Za-z]{2,}):(.+)$/s.exec(arg)?.slice(1) ?? [arg]);
const PS_DEST = /^-des\w*(?::|$)/i;
// Where a copy, a move or a link writes, by whichever name of it: `-t`, `--target-directory` and PowerShell's
// `-Destination` name the place, otherwise the last word does that is no option. The value of a PowerShell
// parameter (`-ErrorAction Stop`) is no such word. To another program it may be one: both are given.
function copierDests(name, args) {
  const given = copyReadings(name, args)[0].into ?? flagValue(args, null, PS_DEST);
  if (given !== undefined) return [given];
  const cmd = /^(?:copy|move|xcopy|robocopy)$/.test(name);
  const lasts = (list) => copyReadings(name, list).map(({ words }) => words.filter((word) => !(cmd && /^\/\/?-?[A-Za-z]+(?::.*)?$/.test(word))))
    .map((words) => (name === 'robocopy' || name === 'xcopy' ? words[1] : words.at(-1)));
  return [...new Set([...lasts(withoutValues(unbound(args), ['-path', '-literalpath'])), ...lasts(args), args.at(-1)])].filter((word) => word !== undefined);
}

// Does the line write to those paths? Reading them (cat, grep, copying out) is fine. The folder the
// line is in moves with its own `cd`, so a path is read against the folder at that point, not only
// the folder the command started in.
function writesTo(commands, paths, cwd) {
  let dir = cwd;
  // Whether the command leaves the text of a code file it is handed.
  let kept;
  const named = (word) => paths.at(word, dir, kept);
  // A word the program writes for certain, which a guard with a line may read more strictly.
  const target = (word) => paths.at(word, dir, kept ?? 'target');
  return commands.some(({ argv, redirs }) => {
    const name = commandName(argv[0]);
    // `npm audit`, `yarn npm audit`: a subcommand.
    const audits = paths.texts && AUDITS.has(name) && !argv.some((word) => /^(?:--)?fix$/.test(word)) ? argv[1] === 'audit' ? 1 : name === 'yarn' && argv[1] === 'npm' && argv[2] === 'audit' ? 2 : 0 : 0;
    const args = (COPIES.has(name) || MOVERS.has(name) ? unbound(argv.slice(1)) : argv.slice(1)).filter((_, index) => !audits || index !== audits - 1);
    kept = undefined;
    if (redirs.some(({ op, target: to }) => op.startsWith('>') && (op === '>>' && paths.keeps ? paths.at(to, dir, 'kept') : target(to) || paths.replaces?.(to, dir)))) return true;
    if (paths.replaces && name === 'tee' && !args.some((word) => /^(?:-[a-z]*a|--append)/.test(word)) && args.some((word) => paths.replaces(word, dir))) return true;
    if (paths.keeps?.(name, args) || (paths.keeps && name === 'tee' && args.some((word) => /^(?:-[a-z]*a|--append)/.test(word)))) kept = 'kept';
    if (isOwnCli(argv, dir)) return false;
    if (CHANGE_DIR.has(name)) {
      // `cd` with no folder goes to the home folder, as the shell does.
      const move = named(args.find((word) => !word.startsWith('-')) ?? homedir());
      dir = nextDir(argv, dir);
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
    // `-exec grep …` only reads what the search finds.
    const acts = name === 'find' && (args.some((word) => /^-(delete|fprint\w*|fls)$/.test(word))
      || clauses.some((clause) => !READERS.has(commandName(clause[0] ?? ''))));
    if (acts && paths.names) {
      const names = args.filter((word, index) => /^-i?name$/.test(args[index - 1] ?? ''));
      const removes = args.includes('-delete') || clauses.some((clause) => DELETERS.has(commandName(clause[0] ?? '')));
      const first = args.findIndex((word) => /^[-!]/.test(word));
      const roots = first === -1 ? args : args.slice(0, first);
      const walked = (roots.length ? roots : ['.']).some((root) => {
        const text = expandHome(root);
        const place = openAt(text) === -1 ? canonical(resolve(dir ?? '/', text)) : null;
        return place === null || under(paths.holder, place) || under(place, paths.holder);
      });
      // One that deletes by name takes the record's files with it when the name fits them; one that
      // says no name takes the record with everything else it reaches.
      if (walked && (names.length ? names.some((word) => paths.names.some((file) => globMatches(word, file))) : removes)) return true;
    }
    if (name === 'git') {
      const { sub, rest, dirs } = gitParts(args);
      // `git -C DIR` runs as if it were in DIR.
      let here = dir;
      for (const value of dirs) here = movedInto(value, here);
      const output = gitOutput(sub, rest);
      if (output !== undefined && paths.at(output, here, 'target')) return true;
      if (READONLY_GIT.has(sub)) return false;
      // `git clean -e .lazyel`: the record is left out on purpose.
      const excluded = [];
      for (let i = 0; i < args.length; i += 1) {
        if (args[i] === '-e' || args[i] === '--exclude') excluded.push(args[i + 1] ?? '');
        else if (/^(--exclude=|-e.+)/.test(args[i])) excluded.push(args[i].replace(/^(--exclude=|-e)/, ''));
      }
      if (excluded.some((pattern) => ['.lazyel', ...(paths.names ?? [])].some((target) => pattern === target || globOf(pattern)?.test(target)))) return false;
      return args.some((word) => paths.at(word, here, kept));
    }
    // Whatever a pure writer is handed, and a copy's destination, it writes.
    if (PURE_WRITERS.has(name)) return args.some(target);
    if (COPIERS.has(name) && name !== 'ln' && copierDests(name, args).some(target)) return true;
    if (!args.some(named)) return false;
    // What it prints may still become another record: `sort dev.log > audit.log`.
    if (paths.texts && argv[0] === name && readsText(name, args) && !redirs.some(({ op, target: to }) => op.startsWith('>') && /\.log$|(?:^|\/)audit/i.test(tidy(to)))) return false;
    if (READERS.has(name) || (name === 'find' && !acts)) return false;
    if (['python', 'python2', 'python3', 'py'].includes(name)
      && args.some((word, index) => args[index - 1] === '-m' && PYTHON_READ_MODULES.has(word))) return false;
    // `ln -s GUARDED link`: a link to the guarded place is a way to write it through later.
    return name === 'ln' || !COPIERS.has(name) || copierDests(name, args).some(named);
  });
}

// The folder a word leads to from `dir`, or `dir` itself when the word is not literal.
function movedInto(word, dir) {
  const text = expandHome(word);
  return /[$%`]/.test(text) || text === '-' ? dir : canonical(resolve(dir ?? '/', text));
}

// The folder a `cd` moves the rest of the line to, when the line says it literally.
function nextDir(argv, dir) {
  const next = argv.slice(1).find((word) => !word.startsWith('-'));
  return next === undefined ? canonical(homedir()) : movedInto(next, dir);
}

// The path a word names from `dir`, or null when the line does not say it.
function wordPath(word, dir) {
  const text = expandHome(word ?? '');
  return !text || openAt(text) !== -1 || (!dir && !isAbsolute(text)) ? null : resolve(dir ?? '/', text);
}

// Does the line hand those paths to any program at all, reader or not, or read one through a
// redirection? This CLI reaches them through its own code.
function reaches(commands, paths, cwd, line = null) {
  let dir = cwd;
  return commands.some(({ argv, redirs }) => {
    const words = line && commands.length === 1 ? searchPaths(argv, line) : argv;
    if (!isOwnCli(argv, dir) && [...words, ...redirs.map(({ target }) => target)].some((word) => paths.at(word, dir))) return true;
    if (CHANGE_DIR.has(commandName(argv[0]))) dir = nextDir(argv, dir);
    return false;
  });
}

const simpleSearchWord = word => !word.startsWith('-') || /^-[EFHchilnrsuvwx]+$/.test(word);
// Only after literal path checks, on a line where the shell cannot expand the patterns into filenames.
function searchPaths(argv, line) {
  const [name] = argv;
  if (!(name === 'find' || SEARCHERS.has(name)) || !LITERAL_LINE.test(line.trim())) return argv;
  if (name === 'find') {
    if (argv.some(word => /^-(?:exec|ok|delete|fprint|fls)/.test(word))) return argv;
    return argv.filter((_, i) => !/^-i?(?:name|path|regex)$/.test(argv[i - 1]));
  }
  const glob = word => name === 'rg' && /^(?:-g|--glob|--iglob)$/.test(word);
  // Do not let a glob value that looks like a flag hide the operand after it.
  if (argv.some((word, i) => glob(word) ? !argv[i + 1] || argv[i + 1].startsWith('-')
    : !simpleSearchWord(word))) return argv;
  return [name, ...readTargets(argv.filter((_, i) => !glob(argv[i - 1])))];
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
    const given = /^[A-Za-z_]\w*\+?=([\s\S]+)$/.exec(word)?.[1];
    if (given === undefined) return false;
    const value = given.replace(/^\$\(pwd\)/, '.');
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
  ...aliased('start-process', 'start-job', 'invoke-expression')]);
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

// The value a flag is handed: `-C DIR`, `-CDIR`, `--directory=DIR`, PowerShell's `-Destination:DIR`.
function flagValue(args, short, long) {
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i];
    if (short && word === short) return args[i + 1];
    if (short && word.startsWith(short) && !word.startsWith('--')) return word.slice(short.length);
    if (long?.test(word)) return /^[^:=]+[:=]([\s\S]+)$/.exec(word)?.[1] ?? args[i + 1];
  }
  return undefined;
}

// Whole trees written at once: a recursive copy, a sync, a move or an archive unpacked into a
// folder that holds a guarded root writes that root, though no word names it (`cp -R ./lazyel
// ~/.gemini/config/plugins/`, `rsync -a /tmp/p/ ~/`). A plain copy into the folder just above a
// root writes it when a source has the root's name.
const TREE_COPIERS = new Set(['rsync', 'ditto', 'robocopy', 'xcopy']);
const COPIES = new Set(['scp', ...aliased('copy-item')]);
const MOVERS = new Set(aliased('move-item', 'rename-item'));
const TARS = new Set(['tar', 'bsdtar']);
const SEVEN_ZIP = new Set(['7z', '7za', '7zz', '7zr']);
function writesAbove(commands, side, cwd) {
  if (!side.roots.length) return false;
  let dir = cwd;
  const hits = (word) => typeof word === 'string' && word !== '' && (side.covers(word, dir) || side.at(word, dir, 'target'));
  const named = (word) => side.roots.some((root) => basename(root).toLowerCase() === basename(word.replace(/[\\/]+$/, '')).toLowerCase());
  return commands.some(({ argv }) => {
    const name = commandName(argv[0] ?? '');
    const args = argv.slice(1);
    if (CHANGE_DIR.has(name)) {
      dir = nextDir(argv, dir);
      return false;
    }
    const plain = args.filter((word) => !word.startsWith('-'));
    if (TREE_COPIERS.has(name)) return hits(name === 'robocopy' || name === 'xcopy' ? plain[1] : plain.at(-1));
    if (COPIES.has(name)) {
      const dests = copierDests(name, args);
      const recursive = args.some((word) => /^-[A-Za-z]*[rRa][A-Za-z]*$/.test(word) || /^--(?:recursive|archive)$/.test(word) || /^\/[se]$/i.test(word) || /^-recurse$/i.test(word));
      if (recursive) return dests.some(hits);
      const sources = plain.filter((word) => word !== dests[0]);
      return dests.some((dest) => side.covers(dest, dir)) && sources.some((word) => openAt(word) !== -1 || named(word));
    }
    if (MOVERS.has(name)) return unbound(args).some((word) => !word.startsWith('-') && hits(word));
    if (TARS.has(name)) {
      const extract = args.some((word) => /^--(?:extract|get)$/.test(word) || /^-[A-Za-z]*x/.test(word)) || /^[A-Za-z]*x[A-Za-z]*$/.test(args[0] ?? '');
      if (!extract) return false;
      if (args.some((word) => /^-[A-Za-z]*P[A-Za-z]*$/.test(word) || word === '--absolute-names')) return true;
      return hits(flagValue(args, '-C', /^--directory(?:=|$)/) ?? dir);
    }
    if (name === 'unzip') {
      if (args.some((word) => /^-[A-Za-z]*[lvtpzZ]/.test(word))) return false;
      return hits(flagValue(args, '-d', /^--?exdir(?:=|$)/) ?? dir);
    }
    if (SEVEN_ZIP.has(name)) return ['x', 'e'].includes(plain[0]) && hits(args.find((word) => /^-o./.test(word))?.slice(2) ?? dir);
    if (name === 'cpio') {
      if (args.some((word) => /^-[A-Za-z]*p/.test(word) || word === '--pass-through')) return hits(plain.at(-1));
      return args.some((word) => /^-[A-Za-z]*i/.test(word) || word === '--extract') && hits(dir);
    }
    if (name === 'pax') {
      if (!args.some((word) => /^-[A-Za-z]*r/.test(word))) return false;
      return hits(args.some((word) => /^-[A-Za-z]*w/.test(word)) ? plain.at(-1) : dir);
    }
    if (name === 'expand-archive') return hits(flagValue(args, null, PS_DEST) ?? plain[1] ?? dir);
    return false;
  });
}

// Writers whose targets sit in a file, not on the line: a patch (`git apply`, `git am`, `patch`,
// `quilt`) names its files inside, and `--directory=..`, `-d ..` or a `cd` moves them anywhere.
// Each patch is read (bounded) and every file it names is checked where it lands. What cannot be
// told is asked about: a patch from a pipe or the terminal or one that cannot be read, a name
// with `..` or an absolute one, `--unsafe-paths`, a `--directory`/`-d` outside the workspace.
// git told to work in another tree (`--work-tree`, GIT_WORK_TREE, `-C`, a `cd`) that holds or lies
// in a guarded place, `checkout-index --prefix` and `clone`/`worktree add` there count the same.
const PATCH_REASON = 'Lazyel: 패치(git apply·am, patch, quilt)나 다른 작업 트리를 쓰는 git 명령이 Lazyel 홈, 플러그인 폴더, 숨은 정답이나 고른 값 계약에 닿을 수 있거나, 쓰는 곳을 이 줄과 패치에서 다 읽을 수 없다. 사람이 확인한다';
const PATCH_READ_MAX = 4 * 1024 * 1024;
const PATCH_TOTAL_MAX = 16 * 1024 * 1024;
// patch's options that take a value: short ones, and long ones (any unambiguous prefix counts).
const PATCH_SHORT_VALUE = 'BDdFgioprVxYz';
const PATCH_LONG_VALUE = ['directory', 'strip', 'input', 'output', 'reject-file', 'prefix', 'basename-prefix', 'suffix', 'fuzz',
  'ifdef', 'version-control', 'quoting-style', 'read-only', 'get', 'debug', 'reject-format'];
const PATCH_DRY = ['dry-run', 'check'];
const GIT_GLOBAL_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--super-prefix']);
const APPLY_VALUE = /^(?:-C|--exclude|--include|--whitespace|--patch-format|--resolvemsg|--quoted-cr|--empty)$/;
const CLONE_VALUE = /^(?:-[obucj]|--(?:origin|branch|upload-pack|reference|reference-if-able|separate-git-dir|template|depth|config|jobs|filter|shallow-since|shallow-exclude|server-option|bundle-uri|ref-format))$/;

// A C-quoted name as git writes one with odd characters: `"a/x\tb"`. null when it does not close.
function quotedName(text) {
  const named = { a: '\x07', b: '\b', t: '\t', n: '\n', v: '\v', f: '\f', r: '\r', '"': '"', '\\': '\\' };
  let out = '';
  for (let i = 1; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') return { name: Buffer.from(out, 'latin1').toString('utf8'), rest: text.slice(i + 1) };
    if (ch !== '\\') {
      out += Buffer.from(ch, 'utf8').toString('latin1');
      continue;
    }
    const next = text[i + 1];
    const octal = /^[0-7]{3}/.exec(text.slice(i + 1))?.[0];
    if (octal) {
      out += String.fromCharCode(parseInt(octal, 8));
      i += 3;
    } else if (next !== undefined && Object.hasOwn(named, next)) {
      out += named[next];
      i += 1;
    } else return null;
  }
  return null;
}
// A header's file name: quoted, or up to the tab before a time stamp.
function headerName(text) {
  if (text.startsWith('"')) return quotedName(text)?.name ?? null;
  return text.split('\t')[0].trimEnd();
}
// `diff --git a/X b/Y`: two names, quoted or not. null when the split cannot be told.
function gitPair(text) {
  if (text.includes('"')) {
    const names = [];
    let rest = text;
    while (rest) {
      if (rest.startsWith('"')) {
        const quoted = quotedName(rest);
        if (!quoted) return null;
        names.push(quoted.name);
        rest = quoted.rest.replace(/^ /, '');
      } else {
        const space = rest.indexOf(' ');
        names.push(space === -1 ? rest : rest.slice(0, space));
        rest = space === -1 ? '' : rest.slice(space + 1);
      }
    }
    return names.length === 2 ? names : null;
  }
  const half = (text.length - 1) / 2;
  const tail = (name) => name.replace(/^[^/]*\//, '');
  if (Number.isInteger(half) && text[half] === ' ' && tail(text.slice(0, half)) === tail(text.slice(half + 1))) return [text.slice(0, half), text.slice(half + 1)];
  const parts = text.split(' ');
  return parts.length === 2 ? parts : null;
}

// Every file name a patch writes, with `less: 1` for git's rename and copy lines (they carry no
// `a/`, so `-p` strips one folder fewer). The text of a hunk is skipped by its line counts. null
// when a name cannot be read.
function patchNames(text) {
  const out = [];
  let left = [0, 0];
  for (const row of text.split(/\r?\n/)) {
    if (left[0] > 0 || left[1] > 0) {
      if (row.startsWith('\\')) continue;
      if (row.startsWith('-')) {
        left[0] -= 1;
        continue;
      }
      if (row.startsWith('+')) {
        left[1] -= 1;
        continue;
      }
      if (row.startsWith(' ') || row === '') {
        left = [left[0] - 1, left[1] - 1];
        continue;
      }
      left = [0, 0];
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(row);
    if (hunk) {
      left = [Number(hunk[1] ?? 1), Number(hunk[2] ?? 1)];
      continue;
    }
    const git = /^diff --git (.+)$/.exec(row);
    if (git) {
      const pair = gitPair(git[1]);
      if (!pair) return null;
      out.push(...pair.map((name) => ({ name, less: 0 })));
      continue;
    }
    const header = /^(?:---|\+\+\+|\*\*\*|Index:) (.+)$/.exec(row);
    if (header && !/^(?:\*\*\* \d+(?:,\d+)? \*\*\*\*|--- \d+(?:,\d+)? ----)\s*$/.test(row)) {
      const name = headerName(header[1]);
      if (name === null) return null;
      out.push({ name, less: 0 });
      continue;
    }
    const moved = /^(?:rename|copy) (?:from|to) (.+)$/.exec(row);
    if (moved) {
      const name = headerName(moved[1]);
      if (name === null) return null;
      out.push({ name, less: 1 });
    }
  }
  return out.filter(({ name }) => name && name !== '/dev/null');
}

// Where each name lands below the folder it is applied in: `-p` strips that many leading folders,
// and every count is tried when it is not given (GNU patch guesses). `unsafe` when a name is
// absolute or climbs with `..`.
function patchLandings(names, strip) {
  const rels = [];
  let unsafe = false;
  for (const { name, less } of names) {
    const absolute = isAbsolute(name) || /^[A-Za-z]:[\\/]/.test(name);
    if (absolute || name.split(/[\\/]+/).includes('..')) unsafe = true;
    const parts = name.split(/\/+/).filter(Boolean);
    const levels = strip === null ? parts.map((_, index) => index) : [Math.max(0, strip - less)];
    for (const level of levels) {
      if (level === 0 && absolute) rels.push(name);
      else if (level < parts.length) rels.push(parts.slice(level).join('/'));
    }
  }
  return { rels, unsafe };
}

// The repository a folder is in: the nearest folder up that holds `.git`.
function gitTop(dir) {
  for (let at = dir; at; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return at;
    if (dirname(at) === at) return null;
  }
  return null;
}

// git's own options before the subcommand: `-C` folders, `--work-tree`.
function gitParts(args) {
  const dirs = [];
  const trees = [];
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i];
    const glued = /^(--[a-z-]+)=([\s\S]*)$/.exec(word);
    const short = /^-C./.test(word);
    const key = glued ? glued[1] : short ? '-C' : word;
    if (glued || short || GIT_GLOBAL_VALUE.has(key)) {
      const value = glued ? glued[2] : short ? word.slice(2) : args[(i += 1)];
      if (key === '-C') dirs.push(value);
      if (key === '--work-tree') trees.push(value);
      continue;
    }
    if (word.startsWith('-')) continue;
    return { sub: word, rest: args.slice(i + 1), dirs, trees };
  }
  return { sub: undefined, rest: [], dirs, trees };
}

// The quilt tree a folder is in and the patches its series lists. null when the series cannot be
// found or read.
function quiltSeries(dir, read) {
  let top = null;
  for (let at = dir; at; at = dirname(at)) {
    if (['.pc', 'patches'].some((name) => statOf(join(at, name))?.isDirectory())) {
      top = at;
      break;
    }
    if (dirname(at) === at) break;
  }
  if (!top) return null;
  const named = (file) => {
    try {
      return readFileSync(join(top, '.pc', file), 'utf8').trim() || null;
    } catch {
      return null;
    }
  };
  const patches = resolve(top, named('.quilt_patches') ?? 'patches');
  const listed = named('.quilt_series');
  const series = [listed && resolve(patches, listed), join(patches, 'series'), join(top, 'series'), join(top, '.pc', 'series')]
    .find((file) => file && statOf(file)?.isFile());
  const text = series ? read(series) : null;
  if (text === null) return null;
  const entries = [];
  for (const row of text.split(/\r?\n/)) {
    const words = row.replace(/#.*$/, '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const level = words.slice(1).map((word, index, all) => (/^-p\d+$/.test(word) ? word.slice(2) : word === '-p' ? all[index + 1] : undefined)).find((value) => value !== undefined);
    entries.push({ file: resolve(patches, words[0]), strip: level === undefined ? 1 : Number(level) });
  }
  return { top, entries };
}

function patchWrites(commands, line, cwd, workspace, plugin, others) {
  let pluginHit = false;
  let otherHit = false;
  let unsure = false;
  let budget = PATCH_TOTAL_MAX;
  const room = workspace ? realPlace(workspace) ?? workspace : null;
  const inWorkspace = (path) => room !== null && path !== null && within(room, realPlace(path) ?? path);
  // A file the patch writes, where it lands.
  const land = (full) => {
    if (plugin.literal(full)) pluginHit = true;
    else if (others.some((side) => side.literal(full))) otherHit = true;
  };
  // A folder git writes a tree into: in or over a guarded place.
  const spans = (word, base) => {
    if (openAt(expandHome(word)) !== -1) unsure = true;
    else if (plugin.covers(word, base) || plugin.at(word, base, 'target')) pluginHit = true;
    else if (others.some((side) => side.covers(word, base) || side.at(word, base, 'target'))) otherHit = true;
  };
  const place = wordPath;
  const read = (file) => {
    const stat = statOf(file);
    if (!stat?.isFile() || stat.size > PATCH_READ_MAX || stat.size > budget) return null;
    try {
      const text = readFileSync(file, 'utf8');
      budget -= stat.size;
      return text;
    } catch {
      return null;
    }
  };
  // The patch texts a list of words names, each read in every folder that has it; null when one
  // is stdin that cannot be read, a pattern, or not there to read.
  const files = (words, dirs, stdin) => {
    const texts = [];
    for (const word of words) {
      if (word === '-') {
        if (stdin === null) return null;
        texts.push(...stdin);
        continue;
      }
      const found = dirs.map((at) => place(word, at)).filter((path) => path !== null && statOf(path));
      if (!found.length) return null;
      for (const path of new Set(found)) {
        const text = read(path);
        if (text === null) return null;
        texts.push(text);
      }
    }
    return texts;
  };
  // What a command reads on stdin: a file sent in with `<`, or a heredoc's body. A pipe, a here
  // string or the terminal is not known here.
  const stdinOf = (redirs, before, dir) => {
    if (before === '|') return null;
    const given = redirs.find(({ op }) => op.startsWith('<'));
    if (!given) return null;
    if (given.op === '<') {
      const path = place(given.target, dir);
      const text = path === null ? null : read(path);
      return text === null ? null : [text];
    }
    if (given.op !== '<<<' && typeof given.body === 'string' && !(given.expands && /[$`]/.test(given.body))) return [given.body];
    return null;
  };
  const apply = (texts, bases, strip, prefix = '') => {
    if (texts === null || bases.includes(null)) {
      unsure = true;
      return;
    }
    for (const text of texts) {
      const names = patchNames(text);
      if (!names?.length) {
        unsure = true;
        continue;
      }
      const { rels, unsafe } = patchLandings(names, strip);
      if (unsafe) unsure = true;
      for (const base of new Set(bases)) for (const rel of rels) land(resolve(base, prefix, rel));
    }
  };
  const trees = splitCommands(line.replace(/\\\r?\n/g, '')).flatMap(({ argv }) => argv)
    .map((word) => /^GIT_WORK_TREE=([\s\S]*)$/.exec(word)?.[1]).filter((value) => value !== undefined);

  const walk = (list, start, depth) => {
    let dir = start;
    let moved = false;
    for (const { argv, redirs = [], before } of list) {
      const name = commandName(argv[0] ?? '');
      const args = argv.slice(1);
      if (CHANGE_DIR.has(name)) {
        const next = args.find((word) => !word.startsWith('-'));
        dir = next !== undefined && openAt(expandHome(next)) !== -1 ? null : nextDir(argv, dir);
        moved = true;
        continue;
      }
      // Code handed to a shell is one more line of commands.
      if ((SHELL_RUNNERS.has(name) || name === 'eval') && depth < 3) {
        const code = name === 'eval' ? args.join(' ') : shellCall(args, name).said;
        if (code !== undefined) walk(parseCommands(asShellReads(code)), dir, depth + 1);
        continue;
      }
      // A patcher that takes its words from stdin or a search: what it applies is not on the line.
      if (['xargs', 'parallel', 'find'].includes(name) && args.some((word) => ['git', 'patch', 'quilt'].includes(commandName(word)))) {
        unsure = true;
        continue;
      }
      if (name === 'patch') {
        let strip = null;
        let folder;
        let input;
        let dry = false;
        const outs = [];
        const prefixes = [];
        const plain = [];
        const set = (key, value) => {
          if (key === 'directory' || key === 'd') folder = value ?? '';
          else if (key === 'strip' || key === 'p') strip = Number(value);
          else if (key === 'input' || key === 'i') input = value ?? '';
          else if (['output', 'reject-file', 'o', 'r'].includes(key)) outs.push(value ?? '');
          else if (['prefix', 'basename-prefix', 'B', 'Y'].includes(key)) prefixes.push(value ?? '');
        };
        for (let i = 0; i < args.length; i += 1) {
          const word = args[i];
          if (word === '--') {
            plain.push(...args.slice(i + 1));
            break;
          }
          const long = /^--([A-Za-z-]+)(?:=([\s\S]*))?$/.exec(word);
          if (long) {
            const fits = PATCH_LONG_VALUE.filter((key) => key.startsWith(long[1]));
            const key = fits.includes(long[1]) ? long[1] : fits.length === 1 ? fits[0] : null;
            if (key !== null) set(key, long[2] ?? args[(i += 1)]);
            else if (fits.length > 1) unsure = true;
            else if (PATCH_DRY.some((flag) => flag.startsWith(long[1]))) dry = true;
            continue;
          }
          if (/^-[^-]/.test(word)) {
            for (let k = 1; k < word.length; k += 1) {
              if (!PATCH_SHORT_VALUE.includes(word[k])) continue;
              set(word[k], word.slice(k + 1) || args[(i += 1)]);
              break;
            }
            continue;
          }
          plain.push(word);
        }
        if (dry) continue;
        const at = folder === undefined ? dir : place(folder, dir);
        if (folder !== undefined && !inWorkspace(at)) unsure = true;
        if (!Number.isFinite(strip ?? 0)) unsure = true;
        const stdin = stdinOf(redirs, before, dir);
        const source = input ?? plain[1];
        apply(source === undefined ? stdin : files([source], [at, dir], stdin), [at], strip);
        for (const word of [plain[0], ...outs.filter((out) => out !== '-')].filter((item) => item !== undefined)) {
          const text = expandHome(word);
          if (text.split(/[\\/]+/).includes('..') || isAbsolute(text)) unsure = true;
          const path = place(word, at);
          if (path === null) unsure = true;
          else land(path);
        }
        if (prefixes.some((word) => openAt(expandHome(word)) !== -1 || isAbsolute(expandHome(word)) || word.split(/[\\/]+/).includes('..'))) unsure = true;
        continue;
      }
      if (name === 'quilt') {
        const sub = args.find((word) => !word.startsWith('-'));
        if (!['push', 'import', 'fold'].includes(sub)) continue;
        if (/QUILT_/.test(line) || dir === null) {
          unsure = true;
          continue;
        }
        const rest = args.slice(args.indexOf(sub) + 1);
        const level = rest.map((word, index) => (/^-p\d+$/.test(word) ? word.slice(2) : word === '-p' ? rest[index + 1] : undefined)).find((value) => value !== undefined);
        const strip = level === undefined ? 1 : Number(level);
        if (sub === 'push') {
          const series = quiltSeries(dir, read);
          if (series === null) unsure = true;
          else for (const { file, strip: own } of series.entries) apply(files([file], [series.top], null), [series.top], own);
          continue;
        }
        const top = quiltSeries(dir, read)?.top ?? dir;
        if (sub === 'fold') apply(stdinOf(redirs, before, dir), [top], strip);
        else {
          const given = rest.filter((word, index) => !word.startsWith('-') && !/^-[pPd]$/.test(rest[index - 1] ?? ''));
          apply(given.length ? files(given, [dir], null) : null, [top], strip);
        }
        continue;
      }
      if (name !== 'git') continue;
      const { sub, rest, dirs, trees: given } = gitParts(args);
      if (sub === undefined || READONLY_GIT.has(sub)) continue;
      let here = dir;
      for (const value of dirs) here = place(value, here);
      // git told to work in another tree, or moved by `-C` or a `cd`: that tree in or over a guarded place.
      const worktrees = [...given, ...trees];
      for (const tree of worktrees) spans(tree, here);
      if (dirs.length || moved) {
        if (here === null) unsure = true;
        else spans(here, null);
      }
      const bases = here === null ? [null]
        : [...new Set([here, gitTop(here), ...worktrees.map((tree) => place(tree, here))])].filter((base) => base !== null);
      if (worktrees.some((tree) => place(tree, here) === null)) bases.push(null);
      if (sub === 'apply' || sub === 'am') {
        if (sub === 'am' && rest.some((word) => /^(?:--(?:continue|skip|resolved)|-r)$/.test(word))) {
          unsure = true;
          continue;
        }
        if (sub === 'am' && rest.some((word) => /^--(?:abort|quit|show-current-patch)/.test(word))) continue;
        if (sub === 'apply' && rest.some((word) => /^--(?:check|stat|numstat|summary)$/.test(word)) && !rest.includes('--apply')) continue;
        let strip = 1;
        let prefix = '';
        const inputs = [];
        for (let i = 0; i < rest.length; i += 1) {
          const word = rest[i];
          if (word === '--') {
            inputs.push(...rest.slice(i + 1));
            break;
          }
          const level = /^-p(\d*)$/.exec(word);
          const folder = /^--directory(?:=([\s\S]*))?$/.exec(word);
          const ancestor = /^--build-fake-ancestor(?:=([\s\S]*))?$/.exec(word);
          if (level) strip = Number(level[1] || rest[(i += 1)]);
          else if (folder) prefix = folder[1] ?? rest[(i += 1)] ?? '';
          else if (ancestor) spans(ancestor[1] ?? rest[(i += 1)] ?? '', here);
          else if (word === '--unsafe-paths') unsure = true;
          else if (APPLY_VALUE.test(word)) i += 1;
          else if (!word.startsWith('-')) inputs.push(word);
        }
        if (!Number.isFinite(strip)) unsure = true;
        const text = expandHome(prefix);
        if (text && (openAt(text) !== -1 || isAbsolute(text) || text.split(/[\\/]+/).includes('..')
            || bases.some((base) => base === null || !inWorkspace(resolve(base, text))))) unsure = true;
        const stdin = stdinOf(redirs, before, dir);
        apply(inputs.length ? files(inputs, [here], stdin) : stdin, bases, strip, openAt(text) === -1 ? text : '');
        continue;
      }
      if (sub === 'checkout-index' || sub === 'read-tree') {
        const prefix = rest.map((word) => /^--prefix=([\s\S]*)$/.exec(word)?.[1]).find((value) => value !== undefined);
        if (prefix === undefined) continue;
        const text = expandHome(prefix);
        if (openAt(text) !== -1) unsure = true;
        else for (const base of bases) {
          if (base === null) unsure = true;
          else spans(dirname(resolve(base, `${text}x`)), null);
        }
        continue;
      }
      if (['clone', 'worktree', 'init', 'submodule'].includes(sub)) {
        const words = [];
        for (let i = 0; i < rest.length; i += 1) {
          const word = rest[i];
          const glued = /^--separate-git-dir=([\s\S]*)$/.exec(word);
          if (glued) words.push(glued[1]);
          else if (word === '--separate-git-dir') words.push(rest[(i += 1)] ?? '');
          else if (CLONE_VALUE.test(word) || (sub === 'worktree' && /^(?:-[bB]|--reason|--orphan)$/.test(word))) i += 1;
          else if (!word.startsWith('-')) words.push(word);
        }
        // `clone URL DEST`: the URL is read, not written. `worktree add PATH`, `submodule add URL PATH`.
        const targets = sub === 'clone' ? words.slice(1) : sub === 'worktree' ? (words[0] === 'add' ? words.slice(1, 2) : [])
          : sub === 'submodule' ? (words[0] === 'add' ? words.slice(2) : []) : words;
        for (const word of targets) spans(word, here);
      }
    }
  };
  walk(commands, cwd, 0);
  if (pluginHit) return { decision: 'force_ask', reason: PLUGIN_REASON };
  if (otherHit || unsure) return { decision: 'ask', reason: PATCH_REASON };
  return null;
}

// A program handed the hidden answers' folder or one above it (`diff -rN ~/.lazyel/bench /tmp/e`,
// `grep -d recurse '' ~/.lazyel`) may read down into it. Listing names is not reading answers,
// unless the listing is piped on to something that opens what it lists (PowerShell's `| gc`).
const NAME_ONLY = new Set(['ls', 'dir', 'get-childitem', 'gci', 'tree', 'du', 'df', 'stat', 'file', 'echo', 'printf',
  'write-output', 'write-host', 'test', '[', 'pwd', 'realpath', 'readlink', 'basename', 'dirname', 'test-path', 'resolve-path', 'mkdir', 'touch']);
const TEXT_PIPES = new Set(['grep', 'egrep', 'fgrep', 'head', 'tail', 'wc', 'sort', 'uniq', 'less', 'more', 'cut', 'column', 'nl', 'tr']);
// A line whose words are what they look like: nothing on it defines or sets a name, loops, reads a name from
// elsewhere or works one out. A rule that lets a program go by its name and options holds only here.
function plainLine(line) {
  const single = line.replace(/'[^'\n]*'/g, "''"), bare = single.replace(/"(?:[^"\\]|\\.)*"/g, '""');
  if (/`|\$[(_]|\$\{[^}]*[%#/:]/.test(single) || /(?:^|[\n;&|]|\b(?:sudo|nice|nohup|time)\s)\s*[A-Za-z_]\w*\+?=/.test(bare)) return false;
  return !/[(){}]|(?:^|[\s;&|])(?:alias|function|eval|source|\.|for|foreach|while|until|if|case|select|xargs|read|mapfile|readarray|trap|exec|command|builtin|env|export|set|setopt|hash|enable)(?=\s|$)/.test(bare);
}
// Commands that say whether files are there and what they are called, and nothing that could open them.
const LISTERS = { ls: /^(?:-[A-Za-z0-9]+|--(?:color(?:=\w+)?|all|almost-all|human-readable))$/, stat: /^-/, test: /^-\w$/, '[': /^-\w$/, '[[': /^-\w$/, echo: /^/, printf: /^(?!-v)/, true: /^/, pwd: /^/, cd: /^/ };
const listsOnly = (list) => list.every(({ argv, redirs, before }) => {
  const [name = 'true', ...args] = argv;
  if (before === '|' || redirs.some(({ target }) => target !== '/dev/null' && !/^\d$/.test(target))) return false;
  if (name === 'git') return args[0] === 'check-ignore' && args.slice(1).every((word) => !word.startsWith('-') || /^-[vqn]$/.test(word));
  return Object.hasOwn(LISTERS, name) && args.every((word) => !word.startsWith('-') || LISTERS[name].test(word));
});
// Whether what a command prints goes on to something that may open what it lists.
function handedOn(commands, index) {
  for (let next = index + 1; commands[next]?.before === '|'; next += 1) {
    if (!TEXT_PIPES.has(commandName(commands[next].argv[0] ?? ''))) return true;
  }
  return false;
}
// The arguments of a call that are about this disk: what a container is told to run
// (`docker exec web ls /`) reads the container's.
const hostArgs = (argv) => pathWords(argv.slice(0, argv.length - (containerExec(commandName(argv[0] ?? ''), argv.slice(1))?.argv.length ?? 0)));
// The words of a command that may name a place: not the characters `tr` maps, what `expr` works out, or the
// character `cut -d /` splits at.
function pathWords(argv) {
  const name = commandName(argv[0] ?? '');
  if (name === 'tr' || name === 'expr') return [];
  const splits = { cut: /^(?:-d|--delimiter)$/, paste: /^(?:-s?d|--delimiters)$/, sort: /^(?:-t|--field-separator)$/, column: /^-s$/ }[name];
  return argv.slice(1).filter((_, index) => !splits?.test(argv[index] ?? ''));
}
function readsAbove(commands, side, cwd) {
  let dir = cwd;
  return commands.some(({ argv }, index) => {
    const name = commandName(argv[0] ?? '');
    if (CHANGE_DIR.has(name)) {
      dir = nextDir(argv, dir);
      return false;
    }
    if (!hostArgs(argv).some((word) => side.covers(word, dir))) return false;
    return !NAME_ONLY.has(name) || handedOn(commands, index);
  });
}

// Each seat's paste text is that seat's own brief: a session that reads another seat's learns
// what the other seats were told. The seat nonces are in no pack file (`lazyel bench submit` adds
// them); this gate stays as defense in depth. A person reads them from the CLI or a file manager.
const PASTE_REASON = 'Lazyel: 자가 시험 좌석의 붙여넣기 글(PASTE-*.txt)은 그 좌석에 줄 글이라 세션이 읽지 않는다. 사람이 확인한다';
// A self-test pack folder (it holds pack.json or TASK.md) or the folder packs are written to
// (`inside`), or a folder above them.
const insidePack = (path, packs) => packs.some((root) => under(path, root)) || ['pack.json', 'TASK.md'].some((name) => existsSync(join(path, name)));
const holdsPack = (path, packs) => insidePack(path, packs) || packs.some((root) => under(root, path));
// The text of a seat: by the name packs give it, wherever it lies, or a `PASTE-….txt` in a pack. `paste-` in the
// name of any other file (`src/paste-handler.ts`) says nothing.
const SEAT_NAME = /^paste-(?:workflow|(?:swarm|manual)-.+)\.txt$/i;
const isPaste = (path, packs) => { const name = basename(String(path).replace(/\\/g, '/')); return SEAT_NAME.test(name) || /^paste-.*\.txt$/i.test(name) && insidePack(dirname(path), packs); };
// The same for a word of a command, which may be a pattern (`PASTE-*`) or stand inside a longer word.
function namesPaste(word, dir, packs) {
  if (!/paste-/i.test(word)) return false;
  if (/paste-(?:workflow|(?:swarm|manual)-[^\\/\s]*)\.txt/i.test(word)) return true;
  const other = /\.(?!txt\b)[A-Za-z][A-Za-z0-9]*$/.test(word);
  if (/paste-[^\\/\s]*[*?[{$`]/i.test(word)) return !other;
  return valuesOf(word).some((value) => { const text = expandHome(value); return openAt(text) === -1 && isPaste(resolve(dir ?? '/', text), packs); });
}
function readsPastes(commands, cwd, packs, line) {
  let dir = cwd;
  // `D=~/lz-selftest/st-x; cat $D/*`: a variable that is handed a pack folder.
  const held = splitCommands(line).some(({ argv }) => argv.some((word) => {
    const value = /^[A-Za-z_]\w*\+?=([\s\S]+)$/.exec(word)?.[1];
    const text = expandHome(value ?? '');
    return value !== undefined && openAt(text) === -1 && holdsPack(resolve(cwd ?? '/', text), packs);
  }));
  const pointed = /lz-selftest|pack\.json/i.test(line) || packs.some((root) => everyHome(line).includes(root));
  // A word the shell still changes (a glob, a variable, a brace list) that may land in a pack:
  // what it expands to now, and else where the part before the change may lead. `P?STE-…`,
  // `*carbon*` and `cd PK && cat P*` name a paste file as surely as its name does.
  const opens = (text, here) => {
    if (held && /[$%`]/.test(text)) return true;
    const open = openAt(text);
    const found = /[$`{%]/.test(text) ? null : expandWord(text, here);
    if (found?.some((path) => insidePack(dirname(path), packs) || holdsPack(path, packs))) return true;
    const prefix = text.slice(0, open);
    const deep = /[\\/]/.test(text.slice(open));
    if (!prefix) {
      if (/^[$`%]/.test(text) && pointed) return true;
      return deep ? holdsPack(here, packs) : insidePack(here, packs);
    }
    const base = resolve(here, prefix);
    if (/[\\/]$/.test(prefix)) return deep ? holdsPack(base, packs) : insidePack(base, packs);
    // The change finishes a name in the folder the prefix stops in, or the name of a pack root.
    return insidePack(dirname(base), packs) || packs.some((root) => root.startsWith(base));
  };
  return commands.some(({ argv, redirs = [] }, index) => {
    const name = commandName(argv[0] ?? '');
    const args = hostArgs(argv);
    if (CHANGE_DIR.has(name)) {
      dir = nextDir(argv, dir);
      return false;
    }
    const words = [...args, ...redirs.filter(({ op }) => op.startsWith('<')).map(({ target }) => target)];
    if (words.some((word) => namesPaste(word, dir, packs))) return true;
    // A search that walks down from its folder (`rg`, `grep -r` with no path) run in or above a pack.
    const walks = WALKERS.has(name) || (WALKS_HERE.has(name) && args.some((word) => /^(?:-[A-Za-z]*[rR][A-Za-z]*|--recursive|-d|--directories=recurse)$/.test(word)));
    if (walks && dir && !args.some((word) => !word.startsWith('-') && statOf(resolve(dir, expandHome(word)))?.isDirectory()) && holdsPack(dir, packs)) return true;
    // Listing names reads no paste, unless the list is piped on to something that opens it.
    if (NAME_ONLY.has(name)) {
      let next = index + 1;
      while (commands[next]?.before === '|' && TEXT_PIPES.has(commandName(commands[next].argv[0] ?? ''))) next += 1;
      if (commands[next]?.before !== '|') return false;
    }
    const here = resolve(dir ?? '/');
    return words.some((word) => valuesOf(word).some((value) => {
      const text = expandHome(value);
      if (openAt(text) !== -1) return opens(text, here);
      // A pack folder, or one above it, handed whole to a program that may read down into it.
      const full = resolve(here, text);
      return Boolean(statOf(full)?.isDirectory()) && holdsPack(full, packs);
    }));
  });
}

// git settings that decide where git fetches from and how it logs in: a session that sets one
// moves `lazyel update` to another source without touching Lazyel.
const GIT_SOURCE_KEY = /^(?:url\.|credential(?:\.|$)|include\.path$|includeif\.|core\.(?:sshcommand|gitproxy|askpass)$|https?\.(?:.*\.)?(?:proxy|sslverify|sslcainfo|sslcapath|proxysslcainfo|extraheader)$)/i;
function changesGitSource({ argv }) {
  if (commandName(argv[0] ?? '') !== 'git') return false;
  const args = argv.slice(1);
  for (let i = 0; i < args.length; i += 1) {
    const value = args[i] === '-c' ? args[i + 1] : /^-c.+/.test(args[i]) ? args[i].slice(2)
      : args[i] === '--config-env' ? args[i + 1] : args[i].startsWith('--config-env=') ? args[i].slice('--config-env='.length) : undefined;
    if (value !== undefined && GIT_SOURCE_KEY.test(value.split('=')[0])) return true;
  }
  const { sub, rest } = gitParts(args);
  if (sub !== 'config') return false;
  if (rest.some((word) => word === '-e' || word === '--edit')) return true;
  if (['get', 'list'].includes(rest.find((word) => !word.startsWith('-')))) return false;
  if (rest.some((word) => /^(?:--get(?:-all|-regexp|-urlmatch|-color(?:bool)?)?|-l|--list)$/.test(word))) return false;
  return rest.some((word) => !word.startsWith('-') && GIT_SOURCE_KEY.test(word));
}

// Code a line runs from a file. The hook reads each such file (bounded) and asks when this
// conversation wrote it with a file tool, when it points at a guarded place, when it is a
// self-test pack's grader, or when the line does not say which file it is. An obfuscated script
// still passes: this closes the easy way, not a determined session (docs/value-contract.md).
const SCRIPT_READ_MAX = 4 * 1024 * 1024;
const SCRIPT_TOTAL_MAX = 16 * 1024 * 1024;
const GLOB_MAX = 1000;
const SHELL_RUNNERS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
const POWERSHELL_RUNNERS = new Set(['pwsh', 'powershell']);
const NODE_LIKE = new Set(['node', 'nodejs', 'bun', 'deno']);
const OTHER_RUNNERS = new Set(['perl', 'ruby', 'php', 'lua', 'rscript', 'osascript']);
const PYTHON_RUNNER = /^(?:(?:python|pypy)[\d.]*w?|py)$/;
const PRELOAD_FLAGS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader', '--preload']);
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const PACKAGE_VALUE_FLAGS = /^(?:--prefix|--cwd|--dir|-C|-w|--workspace|--filter|-F)$/;
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepare'];
// Of the other runners: the options that bring code of their own, and those whose value is the next word. Only letters
// that take no value may stand before the `e`: `-Itest` and `-MTest::More` name a folder and a module.
const RUNNER_CODE = { perl: /^-[acfglnpsStTuUwWX\d]*[eE]/, ruby: /^-[aclnpsSuUvwy\d]*e/, php: /^-[rBRE]/, rscript: /^-e/, osascript: /^-e/ };
const RUNNER_VALUES = { perl: /^-I$/, ruby: /^(?:-[IrCE]|--(?:(?:external-|internal-)?encoding|backtrace-limit))$/, php: /^-[dczSt]$/, lua: /^-[el]$/, osascript: /^-[ls]$/ };
const STDIN_READERS = new Set(aliased('get-content'));
const STARTERS = new Set(aliased('start-process', 'import-module', 'invoke-command', 'invoke-item'));
const SYSTEM_BIN = /^(?:\/(?:bin|sbin|usr\/bin|usr\/sbin|usr\/libexec|System)\/|[A-Za-z]:\\Windows\\)/i;
const isRunner = (name) => SHELL_RUNNERS.has(name) || POWERSHELL_RUNNERS.has(name) || NODE_LIKE.has(name)
  || OTHER_RUNNERS.has(name) || PYTHON_RUNNER.test(name) || name === 'source' || name === '.';
// Paths to guarded places in what a file holds. Words alone (`lazyel`, `selftest`) are not enough
// there: Lazyel's own sources say them everywhere.
const CONTENT_GUARDED = /\.lazyel(?![\w-])|\.gemini[\\/]+config[\\/]+plugins|(?<![\w.-])lazyel(?:\.mjs)?['"]?\s*,?\s*['"]?(?:update|bench|loop|contract|pool)(?![\w-])/i;
function contentMentions(text, roots) {
  if (CONTENT_GUARDED.test(text) || /answers\.json/i.test(text) && /selftest|bench|\bhomedir\b/i.test(text)) return true;
  if (!roots.length) return false;
  const spoken = everyHome(text);
  return roots.some((root) => spoken.includes(root));
}

// The files a word names once the shell has expanded its globs; null when the line does not say.
function expandWord(word, dir) {
  const text = expandHome(word);
  if (!text || /[$`{]|%[^%\s]*%|^~/.test(text) || (!dir && !isAbsolute(text))) return null;
  const full = resolve(dir ?? '/', text);
  if (!/[*?[]/.test(text)) return [full];
  const { root } = parsePath(full);
  let found = [root];
  for (const part of full.slice(root.length).split(sep).filter(Boolean)) {
    if (!/[*?[]/.test(part)) {
      found = found.map((path) => join(path, part));
      continue;
    }
    found = found.flatMap((path) => {
      try {
        return readdirSync(path).filter((name) => (part.startsWith('.') || !name.startsWith('.')) && globMatches(part, name)).map((name) => join(path, name));
      } catch {
        return [];
      }
    });
    if (found.length > GLOB_MAX) return null;
  }
  return found;
}

// Each file a command runs: `{ word, dir, kind }`, with `word: null` when the line does not say
// which (a script piped from elsewhere, `xargs bash`, an encoded PowerShell command).
function scriptFiles(commands, cwd, depth = 0) {
  const out = [];
  let dir = cwd;
  const add = (word, kind = 'run', at = dir) => out.push({ word: word ?? null, dir: at, kind });
  // An empty word is the folder itself.
  const dirOf = (word) => (word === undefined ? dir : wordPath(word || '.', dir));
  commands.forEach(({ argv, redirs = [], before }, index) => {
    const name = commandName(argv[0] ?? '');
    const args = argv.slice(1);
    if (!argv.length) return;
    if (CHANGE_DIR.has(name)) {
      dir = nextDir(argv, dir);
      return;
    }
    const fromStdin = () => {
      const input = redirs.find((redir) => redir.op === '<');
      if (input) return add(input.target);
      const prev = commands[index - 1];
      if (before !== '|' || !prev) return undefined;
      const head = commandName(prev.argv[0] ?? '');
      if (STDIN_READERS.has(head)) for (const word of prev.argv.slice(1).filter((item) => !item.startsWith('-'))) add(word);
      else if (!['echo', 'printf', 'write-output'].includes(head)) add(null);
      return undefined;
    };
    if (name === 'xargs' || name === 'parallel' || name === 'find') {
      const inners = [];
      if (name === 'find') {
        for (let i = 0; i < args.length; i += 1) {
          if (!/^-(?:exec|execdir|ok|okdir)$/.test(args[i])) continue;
          const start = i + 1;
          while (i < args.length && args[i] !== ';' && args[i] !== '+') i += 1;
          inners.push(stripWrappers(args.slice(start, i)));
        }
      } else {
        let i = 0;
        while (args[i]?.startsWith('-')) i += /^-[nIPLsdEaJ]$/.test(args[i]) ? 2 : 1;
        inners.push(stripWrappers(args.slice(i)));
      }
      for (const inner of inners) {
        const found = depth < 3 ? scriptFiles([{ argv: inner, redirs: [], before: '' }], dir, depth + 1) : [];
        out.push(...found);
        if (!found.length && isRunner(commandName(inner[0] ?? ''))) add(null);
      }
      return;
    }
    if (SHELL_RUNNERS.has(name)) {
      // The options of the shell end at its first word: `bash o.sh -c x` hands `-c` to the script.
      const { kind, said, at, files } = shellCall(args, name);
      for (const file of files) add(file);
      if (kind === 'file') add(args[at]);
      else if (kind === 'stdin') fromStdin();
      if (depth < 3 && said !== undefined) out.push(...scriptFiles(parseCommands(asShellReads(said)), dir, depth + 1));
      return;
    }
    if (POWERSHELL_RUNNERS.has(name)) {
      const { kind, at } = powershellCall(args);
      if (kind === 'encoded') add(null);
      else if (kind === 'file') add(args[at]);
      else if (kind) {
        if (depth < 3) out.push(...scriptFiles(parseCommands(args.slice(at).join(' ')), dir, depth + 1));
        // `pwsh o.ps1`: there a bare word is a file as well.
        if (kind === 'words') add(args[at]);
      }
      return;
    }
    if (name === 'source' || name === '.') {
      if (args[0] !== undefined) add(args[0]);
      return;
    }
    // `Start-Process .\b.cmd`, `Import-Module .\b.psm1`, `Invoke-Command -FilePath b.ps1`.
    if (STARTERS.has(name)) for (const word of args) if (!word.startsWith('-') && RUNNABLE.test(word)) add(word);
    // `.\python.cmd a.py` is that file, whatever it is called after.
    if (/[\\/]/.test(argv[0]) && /\.(?:cmd|bat|ps1)$/i.test(argv[0])) add(argv[0]);
    if (NODE_LIKE.has(name)) {
      if (isOwnCli(argv, dir)) return;
      const node = RUNTIMES.has(name) && name !== 'bun';
      const multi = node ? args.includes('--test') : ['test', 'run'].includes(args.find((word) => !word.startsWith('-'))) && args.includes('test');
      let code = false;
      const files = [];
      for (let i = 0; i < args.length; i += 1) {
        const word = args[i];
        if (PRELOAD_FLAGS.has(word)) {
          add(args[i + 1], 'node');
          i += 1;
          continue;
        }
        const preload = /^(?:--require|--import|--loader|--experimental-loader|--preload)=([\s\S]+)$/.exec(word);
        if (preload) {
          add(preload[1], 'node');
          continue;
        }
        if (RUNTIME_VALUE_FLAGS.has(word)) {
          i += 1;
          continue;
        }
        if (/^(?:-e|--eval|-p|--print)$/.test(word)) {
          code = true;
          break;
        }
        if (word.startsWith('-')) continue;
        if (!node && files.length === 0 && ['run', 'test', 'x'].includes(word)) {
          if (word === 'x') return;
          continue;
        }
        files.push(word);
        if (!multi) break;
      }
      if (!code) for (const word of files) add(word, 'node');
      if (name !== 'bun') return;
    }
    if (PYTHON_RUNNER.test(name)) {
      for (let i = 0; i < args.length; i += 1) {
        const word = args[i];
        if (/^-[A-Za-z]*[cm]$/.test(word) || /^-[cm]./.test(word)) return;
        if (/^-[WX]$/.test(word)) {
          i += 1;
          continue;
        }
        if (word.startsWith('-')) continue;
        add(word, 'python');
        return;
      }
      fromStdin();
      return;
    }
    if (OTHER_RUNNERS.has(name)) {
      let i = 0;
      for (; args[i]?.startsWith('-') && args[i] !== '-'; i += RUNNER_VALUES[name]?.test(args[i]) ? 2 : 1) if (RUNNER_CODE[name]?.test(args[i])) return;
      if (args[i] !== undefined && args[i] !== '-') add(args[i]);
      else fromStdin();
      return;
    }
    if (name === 'make' || name === 'gmake') {
      const file = flagValue(args, '-f', /^--(?:file|makefile)(?:=|$)/);
      const at = dirOf(flagValue(args, '-C', /^--directory(?:=|$)/));
      if (at === null) add(null);
      else if (file !== undefined) add(file, 'make', at);
      else for (const makefile of ['GNUmakefile', 'makefile', 'Makefile']) add(makefile, 'make', at);
      return;
    }
    if (PACKAGE_MANAGERS.has(name)) {
      let sub;
      let i = 0;
      for (; i < args.length; i += 1) {
        if (PACKAGE_VALUE_FLAGS.test(args[i])) {
          i += 1;
          continue;
        }
        if (!args[i].startsWith('-')) {
          sub = args[i];
          break;
        }
      }
      const at = dirOf(flagValue(args, null, /^(?:--prefix|--cwd|--dir|-C)(?:=|$)/));
      if (at === null) return add(null);
      const named = args.slice(i + 1).find((word) => !word.startsWith('-'));
      let scripts;
      if (sub === undefined) scripts = name === 'yarn' || name === 'pnpm' ? INSTALL_SCRIPTS : [];
      else if (['run', 'run-script', 'rum', 'urn'].includes(sub)) scripts = named === undefined ? [] : [named];
      else if (['test', 't', 'tst'].includes(sub)) scripts = ['test'];
      else if (['start', 'stop', 'restart'].includes(sub)) scripts = [sub];
      else if (['install', 'i', 'ci', 'add', 'rebuild'].includes(sub)) scripts = INSTALL_SCRIPTS;
      else scripts = name === 'npm' ? null : [sub];
      if (scripts === null) return undefined;
      out.push({ word: 'package.json', dir: at, kind: 'package', scripts: scripts.flatMap((script) => [`pre${script}`, script, `post${script}`]) });
      return undefined;
    }
    if (/[\\/]/.test(argv[0]) && !isOwnCli(argv, dir) && !SYSTEM_BIN.test(argv[0])) add(argv[0]);
  });
  return out;
}

// A folder a runtime is handed runs its entry file.
function entryOf(folder, kind) {
  const names = kind === 'python' ? ['__main__.py'] : kind === 'node' ? ['index.js', 'index.mjs', 'index.cjs'] : [];
  if (kind === 'node') {
    try {
      const main = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).main;
      if (typeof main === 'string') names.unshift(main);
    } catch {
      // No package.json, or no main in it: node falls back to index.js.
    }
  }
  return names.map((name) => resolve(folder, name));
}

// A self-test pack: its folder holds pack.json and grade.mjs.
const inPack = (file) => [dirname(file), dirname(dirname(file))].some((folder) => existsSync(join(folder, 'pack.json')) && existsSync(join(folder, 'grade.mjs')));

// When this conversation began: its folder in the host's data is made then. Unknown is never.
function startedAt(env, id) {
  const home = hostHome(env, id);
  for (const app of home && CONVERSATION_ID.test(id ?? '') ? APP_DATA : []) {
    const made = statOf(join(home, '.gemini', app, 'brain', id))?.birthtimeMs;
    if (made) return made;
  }
  return Infinity;
}

// One line is read several ways, and on Windows by several shells: each asks about the same files, and
// all of them together have one budget.
function unsavedOnce(roots, env, id) {
  const known = new Set();
  let left = UNSAVED_MS, hit = null;
  return (targets) => {
    if (hit || !roots.length) return hit;
    const key = JSON.stringify(targets);
    if (known.has(key)) return null;
    known.add(key);
    // madeAgain() must see a name relative to its own project, even when a different
    // open folder is named build or tmp. One command can remove files from both.
    const groups = new Map();
    for (const target of targets) {
      const root = roots.find(root => insideOf(root, realPlace(target.path) ?? target.path));
      if (!root) continue;
      if (!groups.has(root)) groups.set(root, []);
      groups.get(root).push(target);
    }
    for (const [workspace, group] of groups) {
      const start = Date.now();
      hit = (group[0].over ? overwritten : unsaved)(group, { workspace, since: startedAt(env, id), budget: left });
      left = Math.max(1, left - (Date.now() - start));
      if (hit) break;
    }
    return hit;
  };
}
const UNSAVED_MS = 900;

// Puts in the variables a line itself sets to a plain value (`S=up.sh; bash $S`); one filled
// elsewhere stays as it is written.
function filler(line) {
  const vars = new Map();
  for (const { argv } of splitCommands(line)) {
    for (const word of argv) {
      const bound = /^([A-Za-z_]\w*)=([^$`\s]*)$/.exec(word);
      if (bound) vars.set(bound[1], bound[2]);
    }
  }
  return (word) => word.replace(/\$\{?([A-Za-z_]\w*)\}?/g, (whole, name) => vars.get(name) ?? whole);
}

// The plain values a PowerShell line gives a name (`$s = "up.py"; python $s`), every one of them.
function namedValues(line) {
  const values = new Map();
  for (const [, name, double, single] of line.matchAll(/\$([A-Za-z_]\w*)\s*=\s*(?:"([^"$`]+)"|'([^'$]+)')(?=\s*(?:[;\r\n)}]|$))/g)) {
    values.set(name.toLowerCase(), [...values.get(name.toLowerCase()) ?? [], double ?? single]);
  }
  return values;
}

// `lenient`: a relative script in a folder nobody named is left to the unknown-folder question.
// A variable filled elsewhere is not followed, so `node "$TOOL" build` stays ordinary work.
// `pending`: files the same call writes before it runs the line (an MCP edit with its own check command).
// `readsAlone`: whether a script this conversation wrote is shown by its own text to do no harm (see scriptReads).
function scriptAsk(commands, cwd, { home, conversationId, roots, packs, line = '', lenient = false, pending = [], readsAlone = () => false, leaves = null }) {
  const written = writtenFiles(home, conversationId);
  // What a script made under the watch is as little read as the script was, whichever conversation ran it.
  const bySafe = madeFiles(home);
  if (bySafe === null) written.all = true;
  for (const { path, sha } of bySafe ?? []) { written.files.add(path); written.hashes.add(sha); }
  settleWrites(written);
  const made = copiedWrites(commands, cwd, written);
  const fill = filler(line), values = namedValues(line);
  const seen = new Set();
  let budget = SCRIPT_TOTAL_MAX;
  const queue = scriptFiles(commands, cwd);
  for (let k = 0; k < queue.length; k += 1) {
    const { kind, scripts, dir } = queue[k];
    let { word } = queue[k];
    if (word !== null) word = fill(word);
    const held = values.get(/^\$\{?(\w+)\}?$/.exec(word ?? '')?.[1].toLowerCase());
    if (held) queue.push(...held.map((value) => ({ ...queue[k], word: value })));
    if (word !== null && /[$`]|%[^%\s]*%/.test(word)) continue;
    if (lenient && word !== null && !dir && !isAbsolute(expandHome(word))) continue;
    const found = word === null ? null : expandWord(word, dir);
    if (found === null) {
      if (leaves) continue;
      return { decision: 'ask', reason: SCRIPT_UNREAD_REASON };
    }
    for (const given of found) {
      // A copy, a move or a link this very line makes of a written file runs the same code.
      if (!leaves && made.all || !leaves && [given, realPlace(given) ?? given].some((path) => made.has(path) || pending.includes(path))) return { decision: 'ask', reason: WRITTEN_RUN_REASON };
      let file = given;
      let stat = statOf(file);
      if (stat?.isDirectory()) {
        file = entryOf(file, kind).find((entry) => statOf(entry)?.isFile());
        stat = file === undefined ? undefined : statOf(file);
      }
      if (!stat?.isFile()) continue;
      const place = realPlace(file) ?? file;
      if (seen.has(place)) continue;
      seen.add(place);
      // A script that is all the line runs, and that is read to its end, has nothing left for a person to look at.
      const listed = written.all || written.files.has(file) || written.files.has(place) || written.inodes.has(inodeOf(file));
      const shown = () => file === given && file === place && readsAlone(place, dir, line);
      if (!leaves && listed && !shown()) return { decision: 'ask', reason: WRITTEN_RUN_REASON };
      if (basename(place).toLowerCase() === 'grade.mjs' || packs.some((root) => under(place, root)) || inPack(place)) {
        return { decision: 'ask', reason: BENCH_REASON };
      }
      if (leaves && (stat.size > SCRIPT_READ_MAX || stat.size > budget)) continue;
      if (stat.size > SCRIPT_READ_MAX || stat.size > budget) return { decision: 'ask', reason: SCRIPT_UNREAD_REASON };
      budget -= stat.size;
      let bytes;
      try {
        bytes = readFileSync(place);
      } catch {
        return { decision: 'ask', reason: SCRIPT_UNREAD_REASON };
      }
      // A written file under a name the list never saw (a copy made outside any line judged here).
      const copied = !listed && bytes.length && written.hashes.has(digestOf(bytes));
      const text = bytes.toString('utf8');
      if ((leaves ? (listed || copied) && leaves(text, dir) : copied) && !shown()) return { decision: 'ask', reason: WRITTEN_RUN_REASON };
      if (contentMentions(text, roots)) return { decision: 'ask', reason: SCRIPT_MENTION_REASON };
      if (kind === 'package') {
        let defined = {};
        try {
          defined = JSON.parse(text).scripts ?? {};
        } catch {
          // npm refuses a package.json it cannot parse.
        }
        for (const script of scripts) {
          if (typeof defined[script] === 'string') queue.push(...scriptFiles(parseCommands(defined[script]), dirname(place), 1));
        }
      }
    }
  }
  return null;
}

// Whether a script this conversation wrote may run without a question: the line runs that one script and nothing else, and
// the script is read to its end and does no more than read, count and print. A line of several lines runs more than one thing.
const SCRIPT_WORD = String.raw`(?:"[^"$\x60\r\n]*"|'[^'\r\n]*'|[\p{L}\p{N}_.\\/:=+,-]+)`;
const SHORTENED = String.raw`(?:[ \t]+2>&1)?(?:[ \t]*\|[ \t]*(?:Select-Object[ \t]+-(?:First|Last)|head[ \t]+-n|tail[ \t]+-n)[ \t]+\d+)?[ \t]*$`;
const RUNS_PYTHON = new RegExp(String.raw`^[ \t]*(?:(?:\$env:(?:PYTHONIOENCODING|PYTHONUTF8)[ \t]*=[ \t]*(?:"[\w:-]*"|'[\w:-]*')|\[(?:System\.)?Console\]::OutputEncoding[ \t]*=[ \t]*\[(?:System\.)?Text\.Encoding\]::UTF8)[ \t]*;[ \t]*)*`
  + String.raw`(?:cd[ \t]+${SCRIPT_WORD}[ \t]*(?:;|&&)[ \t]*)?(?:python(?:3(?:\.\d+)?)?|py|&[ \t]*"([A-Za-z]:\\[^"$\x60\r\n]*\\python3?\.exe)")(?:[ \t]+(?:-3(?:\.\d+)?|-u|-B|-X[ \t]+utf8))*[ \t]+(?!-)${SCRIPT_WORD}((?:[ \t]+${SCRIPT_WORD})*)${SHORTENED}`, 'iu');
const RUNS_POWERSHELL = new RegExp(String.raw`^[ \t]*(?:(?:powershell|pwsh)(?:\.exe)?(?:[ \t]+-(?:NoProfile|NoLogo|NonInteractive|ExecutionPolicy[ \t]+\w+))*[ \t]+-File[ \t]+|&[ \t]*)?(?!-)${SCRIPT_WORD}${SHORTENED}`, 'iu');
const SCRIPT_MAX = 100_000;
function scriptReads(file, dir, line, input, env, workspace) {
  if (!dir || !workspace || /[\r\n]/.test(line)) return false;
  const here = dirname(file);
  let bytes, names;
  try {
    if (statOf(file).size > SCRIPT_MAX) return false;
    bytes = readFileSync(file);
    names = readdirSync(here, { withFileTypes: true });
  } catch {
    return false;
  }
  if (/\.ps1$/i.test(file)) return WINDOWS_SHELL && RUNS_POWERSHELL.test(line) && powershellReads(bytes);
  const run = /\.py$/i.test(file) && RUNS_PYTHON.exec(line);
  // A folder of the workspace is no place for the interpreter, nor for a program of its name; a word of the line that names
  // another machine is no file here.
  if (!run || (run[1] && within(canonical(workspace), canonical(run[1]))) || /(?:^|[\s"'=])[\\/]{2}/.test(line)) return false;
  if ([here, dir].some((folder) => ['python', 'python3', 'py'].some((name) => ['.cmd', '.bat', '.exe', '.com', '.ps1'].some((end) => existsSync(join(folder, name + end)))))) return false;
  // Python looks beside the script before it looks in its own library, also for what the library loads by itself. What
  // stands there has to be shown to do no harm as well, and may not bear a name of the library.
  return pythonReads(bytes) && names.every((entry) => entry.name === basename(file) || besidePython(here, entry));
}

function pythonReads(bytes) {
  try {
    return readsOnly(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    return false;
  }
}
const LIBRARY_LIKE = /^(?:_.*|org|abc|argparse|array|ast|base64|bisect|bz2|calendar|codecs|collections|contextlib|copy|copyreg|csv|dataclasses|datetime|decimal|enum|errno|fnmatch|fractions|functools|genericpath|glob|gzip|hashlib|heapq|importlib|inspect|io|itertools|json|keyword|linecache|locale|lzma|math|numbers|operator|os|ntpath|nt|pathlib|pickle|platform|posixpath|random|re|reprlib|secrets|shutil|site|sitecustomize|sre_\w+|stat|statistics|string|struct|subprocess|sys|sysconfig|tempfile|textwrap|threading|time|token|tokenize|traceback|types|typing|tzdata|unicodedata|urllib|usercustomize|warnings|weakref|zipfile|zipimport|zlib|zoneinfo|encodings|cp\d+)$/i;
function besidePython(here, entry) {
  const file = /^([^.]+)\.(?:.*\.)?(pyw?|pyc|pyd|so)$/i.exec(entry.name);
  if (!file) {
    if (/\.(?:zip|egg|pth)$/i.test(entry.name)) return true;
    if (entry.isFile()) return true;
    // A folder is a module where it says so, and one of a name of the library may hold what the library looks for further down.
    if (LIBRARY_LIKE.test(entry.name)) return false;
    try { return !readdirSync(join(here, entry.name)).some((name) => /^__init__\./i.test(name)); } catch { return false; }
  }
  if (!entry.isFile() || file[2].toLowerCase() !== 'py' || LIBRARY_LIKE.test(file[1])) return false;
  try {
    const path = join(here, entry.name);
    return statOf(path).size <= SCRIPT_MAX && pythonReads(readFileSync(path));
  } catch {
    return false;
  }
}

// A PowerShell script of cmdlets that read and show, and nothing else. Windows PowerShell
// takes a file without a mark at its head for one of the PC's own code page: it is read each way.
function powershellReads(bytes) {
  const marked = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  return (marked || bytes.every((one) => one < 0x80) ? ['utf-8'] : ['utf-8', 'euc-kr', 'windows-1252']).every((code) => {
    try { return looksOnly(new TextDecoder(code, { fatal: code === 'utf-8' }).decode(bytes)); } catch { return false; }
  });
}

// The new names a line gives a file this conversation wrote: a copy, a move or a link (`cp o.sh
// q.sh && bash q.sh`), or its text sent on (`cat o.sh > s.sh`). Such a name does not exist yet when
// the line is judged, so it is matched by name here and kept on the list once the line is let run.
// `all` when a written file goes to a place the line does not say.
const LINKERS = new Set(['ln', 'link', 'install', 'ditto', 'rsync', ...aliased('new-item')]);
function copiedWrites(commands, cwd, written) {
  const made = new Set();
  made.all = false;
  let dir = cwd;
  const place = (word) => wordPath(word, dir);
  const recorded = (path) => {
    const real = realPlace(path) ?? path;
    if ([path, real].some((one) => made.has(one) || written.files.has(one))) return true;
    const stat = statOf(path);
    if (!stat?.isFile()) return false;
    if (written.inodes.has(inodeOf(path))) return true;
    if (!written.hashes.size || stat.size === 0 || stat.size > HASH_MAX) return false;
    try {
      return written.hashes.has(digestOf(readFileSync(path)));
    } catch {
      return false;
    }
  };
  // The written files a source word brings along: itself, or those under a folder copied whole.
  const carried = (path) => {
    if (recorded(path)) return [''];
    return [...written.files, ...made].filter((file) => file !== path && under(file, path)).map((file) => file.slice(path.length + 1));
  };
  // Both readings of a destination: the new name itself, and a folder the source lands in.
  const send = (word, sources) => {
    const dest = place(word);
    if (dest === null) {
      made.all = true;
      return;
    }
    for (const { path, rest } of sources) {
      for (const tail of rest) {
        made.add(join(dest, tail));
        made.add(join(dest, basename(path), tail));
      }
    }
  };
  let fetching = false;
  for (const { argv, redirs = [], before } of commands) {
    const name = commandName(argv[0] ?? '');
    const args = argv.slice(1);
    fetching = DOWNLOADERS.has(name) || before === '|' && fetching;
    if (CHANGE_DIR.has(name)) {
      dir = nextDir(argv, dir);
      continue;
    }
    // What a download leaves is no more read here than a script this conversation wrote.
    if (fetching) {
      const files = [...DOWNLOADERS.has(name) ? downloads(name, args) : name === 'tee' ? args.filter((word) => !word.startsWith('-')) : [], ...redirs.filter(({ op, target }) => op.startsWith('>') && !/^&?\d*$|^\/dev\//.test(target)).map(({ target }) => target)];
      for (const path of files.map(place)) if (path !== null) made.add(path);
      continue;
    }
    if (written.all || !written.files.size && !made.size) continue;
    if (COPIES.has(name) || MOVERS.has(name) || LINKERS.has(name)) {
      const at = unbound(args).findIndex((word) => word === '-t' || word === '--target-directory');
      const dests = copierDests(name, args);
      const sources = unbound(args).filter((word, index) => !word.startsWith('-') && word !== dests[0] && (at === -1 || index !== at + 1))
        .map(place).filter((path) => path !== null).map((path) => ({ path, rest: carried(path) })).filter(({ rest }) => rest.length);
      if (sources.length) for (const dest of dests) if (!dest.startsWith('-')) send(dest, sources);
      continue;
    }
    // `cat o.sh > s.sh`, `tee s.sh < o.sh`: the text goes on under another name.
    const inputs = [...args.filter((word) => !word.startsWith('-')), ...redirs.filter(({ op }) => op === '<').map(({ target }) => target)];
    const sources = inputs.map(place).filter((path) => path !== null && recorded(path)).map((path) => ({ path, rest: [''] }));
    if (!sources.length) continue;
    for (const { op, target } of redirs) if (op.startsWith('>') && !/^&?\d*$/.test(target)) send(target, sources);
    if (name === 'tee') for (const word of args.filter((item) => !item.startsWith('-'))) send(word, sources);
  }
  return made;
}

// A Lazyel source checkout that is neither this plugin nor a guarded place: its folder names say
// `lazyel` and `selftest` without pointing at anything the guard keeps.
function lazyelCheckout(path, guarded) {
  for (let dir = path; ; dir = dirname(dir)) {
    try {
      if (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name === 'lazyel' && existsSync(join(dir, 'bin', 'lazyel'))) {
        return guarded.some((root) => under(dir, root) || under(root, dir)) ? null : dir;
      }
    } catch {
      // No package.json here: look one folder up.
    }
    if (dirname(dir) === dir) return null;
  }
}

// A path word with nothing a shell expands. On Windows a backslash separates folders and a drive
// letter may lead (`C:\Users\me\code\lazyel`); in POSIX shells a backslash is an escape.
const PLAIN_PATH = WINDOWS_SHELL ? /^(?:[A-Za-z]:)?[\w.\\/@+~-]+$/ : /^[\w./@+~-]+$/;

// The words of a line without the literal paths into such a checkout, or null when there are none. `lists`:
// the commands of each reading, which start in `cwd` anew.
function withoutCheckouts(lists, cwd, guarded) {
  let dropped = false;
  const kept = [];
  for (const commands of lists) {
    let dir = cwd;
    for (const { argv, redirs = [] } of commands) {
      for (const word of [...argv, ...redirs.flatMap(({ target, body }) => [target, body ?? ''])]) {
        if (dir && /lazyel|selftest/i.test(word) && PLAIN_PATH.test(word)) {
          const place = realPlace(resolve(dir, expandHome(word)));
          if (place && lazyelCheckout(place, guarded)) {
            dropped = true;
            continue;
          }
        }
        kept.push(word);
      }
      if (CHANGE_DIR.has(commandName(argv[0] ?? ''))) dir = nextDir(argv, dir);
    }
  }
  return dropped ? kept.join(' ') : null;
}

// A file a shell line may run: a script by its extension, a build file by its name, or a file
// with no extension at all (a `#!` script).
const RUNNABLE = /\.(?:sh|bash|zsh|ksh|fish|ps1|psm1|bat|cmd|command|py|pyw|js|mjs|cjs|ts|mts|cts|jsx|tsx|rb|pl|pm|php|lua|r|applescript|scpt)$/i;
const BUILD_FILES = new Set(['makefile', 'gnumakefile', 'package.json', 'justfile', 'rakefile']);
const runnable = (target) => {
  const name = basename(String(target).replace(/\\/g, '/'));
  return RUNNABLE.test(name) || BUILD_FILES.has(name.toLowerCase()) || !name.includes('.');
};
const sourceFile = target => runnable(target) || /\.(?:go|rs|c|cc|cpp|h|hpp|cs|java|scala|kt|swift|dart|vue|svelte|sql|html|yaml|yml|toml|json)$/i.test(target);
// The workspace's own run record named relatively (`.lazyel/runs`), as mentionsGuarded leaves it out.
const withoutRecord = (text) => text.replace(/(^|[\s"'=(:;|&])(?:\.\/)?\.lazyel(?=[\\/"'\s;|&)]|$)/gm, '$1');

// What a file tool writes: every text argument that is not a path or the text an edit replaces,
// and the new text of each edit.
function writtenText(args) {
  const texts = Object.entries(args ?? {}).filter(([key, value]) => typeof value === 'string' && !/path|file|uri|^target|^old(?:_?string|_?text|_?content)?$/i.test(key)).map(([, value]) => value);
  for (const list of [args?.ReplacementChunks, args?.Edits, args?.Chunks]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (item && typeof item === 'object') texts.push(...Object.entries(item).filter(([key, value]) => typeof value === 'string' && !/^target/i.test(key)).map(([, value]) => value));
    }
  }
  return texts.join('\n');
}

// The folder a shell line runs in: the tool's own `Cwd`, read against the workspace, or the workspace.
function runDirOf(input, workspace) {
  const given = input.toolCall?.args?.Cwd;
  return typeof given === 'string' && given ? canonical(resolve(workspace ?? '/', expandHome(given))) : workspace;
}

// Where `lazyel selftest` writes packs by default, and where the settings move it.
function packRoots(home) {
  let configured;
  try {
    configured = settingsOf(home).bench?.selftestDir;
  } catch {
    // The shipped place stays known either way.
  }
  return [...new Set([configured, '~/lz-selftest'].filter((item) => typeof item === 'string').map((item) => resolve(expandHome(item))))];
}

// The settings as they were when the hook call that is running first asked: reading and checking them opens seven files.
let seenSettings = null;
function settingsOf(home) {
  if (!seenSettings) return loadConfig({ home });
  if (!seenSettings.has(home)) seenSettings.set(home, loadConfig({ home }));
  return seenSettings.get(home);
}

// Nobody typed `/lz` in the conversation of the call that is running (lib/lz-conversation.mjs). A person is then asked about
// a delete that nothing brings back and about what goes out, and nothing else holds the work up. What guards Lazyel itself
// (its home, its plugin folder, its records, where Git gets its updates from) stays as it is, and so does what nobody could read.
let quiet = false;
function isQuiet(input, env) {
  const home = lazyelHome(env);
  if (isLz(input, home)) return false;
  // A run that this conversation opened is /lz work, however it was opened.
  const open = findOpen({ workspace: workspaceOf(input), home, cleanup: false });
  return !open || differentConversation(open.run, input.conversationId);
}

// Core and addon declarations feed both the delete guard and the protected-read gate.
const protectedPaths = home => protection(home).paths;
function protection(home, env) {
  if (!seenProtected) return readProtection(home, env);
  if (!seenProtected.has(home)) seenProtected.set(home, readProtection(home, env));
  return seenProtected.get(home);
}
// What the settings said during the hook call that is running: an MCP call may edit fifty files at once.
let seenProtected = null;
function readProtection(home, env) {
  try {
    const config = settingsOf(home);
    if (config.coreOk) {
      const { addons, incomplete } = discoverAddons({ elements: config.elements, env });
      const paths = [...config.routing.protected.paths, ...addons.flatMap(addon => addon.protected.paths)];
      return { paths, addons: incomplete ? [] : addons };
    }
  } catch { /* Unreadable protection gives no execution exception. */ }
  return { paths: null, addons: [] };
}

// A file tool's two writes that are not routine even outside a run, as the delete guard judges them
// for a shell: over an original that is already in a protected folder, and into `~/.ssh`. The first cannot be undone.
function keptFileAsk(targets, workspaces, protectedNames) {
  const ssh = join(homedir(), '.ssh');
  const folders = (protectedNames ?? []).filter((name) => /[\\/]$/.test(name)).map((name) => tidy(name));
  let kept = null;
  for (const target of targets) {
    const full = resolve(workspaces[0] ?? '/', expandHome(target));
    const places = [full, realPlace(full) ?? full];
    if (places.some((place) => [ssh, realPlace(ssh) ?? ssh].some((root) => under(place, root)))) kept = SSH_ASK;
    const inside = places.some((place) => workspaces.some((workspace) => within(workspace, place)
      && folders.some((folder) => tidy(place.slice(workspace.length)).includes(`/${folder}`))));
    if (inside && existsAs(full) === 'file') return ORIGINAL_ASK;
  }
  return kept;
}

// Words a person will read, not paths: a commit message, the title and text of a pull request. What
// they mention (`~/.lazyel`, `.env`) is neither opened nor written, so no path check sees them.
const MESSAGE_SUBS = new Set(['commit', 'tag', 'merge', 'notes', 'stash']);
function withoutMessages(command) {
  const { argv } = command;
  const name = commandName(argv[0] ?? '');
  const flag = name === 'gh' ? /^(?:-[bnt]|--(?:body|title|notes|subject))$/
    : name === 'git' && MESSAGE_SUBS.has(gitSubcommand(argv.slice(1))) ? /^(?:-[A-Za-z]*m|--message)$/ : null;
  return flag ? { ...command, argv: argv.filter((word, index) => !flag.test(argv[index - 1] ?? '') && !/^--(?:body|title|notes|subject|message)=/.test(word)) } : command;
}

// The words of a command that may name a file it reads: not what `echo` prints, nor the pattern a
// search looks for (the first plain word, or the value of `-e`).
const SEARCHERS = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack']);
function readTargets(argv) {
  const name = commandName(argv[0]);
  if (name === 'echo' || name === 'printf') return [];
  const gitGrep = name === 'git' && gitSubcommand(argv.slice(1)) === 'grep';
  if (!gitGrep && !SEARCHERS.has(name)) return argv.slice(1);
  const args = argv.slice(gitGrep ? argv.indexOf('grep') + 1 : 1);
  const byFlag = args.some((word) => /^(?:-[A-Za-z]*[ef]|--(?:regexp|file|files)(?:=|$))/.test(word));
  const pattern = args.findIndex((word, index) => (byFlag ? /^(?:-[A-Za-z]*e|--regexp)$/.test(args[index - 1] ?? '') : !word.startsWith('-')));
  return args.filter((_, index) => index !== pattern);
}

// A plain conversation in another project than the run's stays plain: the run holds its own conversation in
// any folder, and any conversation that reaches into its folder.
function apart(open, input, paths = []) {
  const workspace = workspaceOf(input);
  return Boolean(open && workspace) && workspace !== open.workspace && differentConversation(open.run, input.conversationId)
    && !paths.some((path) => { const full = resolve(workspace, expandHome(path)); return within(open.workspace, realPlace(full) ?? full); });
}
// A model of a protected file with nothing in it, and the half of a key that is given away.
const GIVEN_AWAY = /(?:\.(?:example|sample|template)|\.pub)$/i;
const asNamed = (words) => (WINDOWS_SHELL ? words.replaceAll('\\', '/').toLowerCase() : words).normalize('NFC');
// Inspect named targets, not their contents. An unrelated /lz run is not permission to read a secret.
// `names`: the program lists or steps into what it is handed. `listed`: and nothing on the line can open it.
// `given`: a name that ends in `.example` is that file here. `away`: known to stand in another project.
function readGate(open, input, targets, paths, cwd = workspaceOf(input), { names = false, listed = false, given = true, away = null } = {}) {
  if (!open) return ALLOW;
  const run = open.run;
  if (!paths || !cwd) return block('Lazyel: 보호 경로나 작업 폴더를 판정할 수 없다', '파일에 접근하려고 해요. 작업 폴더나 보호 자료의 위치를 확인 못 했어요.');
  for (const target of targets) {
    if (!target || target.includes('\0')) continue;
    const path = canonical(resolve(cwd, target));
    if (away ?? apart(open, input, [path])) continue;
    // `secrets` is the folder `secrets/`.
    const spelled = !names && existsAs(path) === 'dir' ? `${path}/` : path;
    // `gh secret set API_KEY` names a key; a file of that name has to be there.
    if (listed || !paths.some(p => (p.startsWith(NAMED) ? existsAs(path) === 'file' && mentionsPath(path, p)
      : (p.endsWith('/') || !given || !GIVEN_AWAY.test(path)) && (mentionsPath(target, p) || mentionsPath(spelled, p))))) continue;
    const name = path.startsWith(open.workspace + sep) ? path.slice(open.workspace.length + 1) : '';
    // As people name a file: in a sentence that ends there, behind `@`, or with the folder of the work. On
    // Windows with either slash and in any case, which name one file there.
    const named = name && new RegExp(`(?:^|[\\s(\\[@\\x60"'])(?:${escapeRe(asNamed(open.workspace))}/)?${escapeRe(asNamed(name))}(?=$|\\.(?![\\w./-])|[^\\w./-])`).test(asNamed(run.task));
    if (!name || !run.classification.protectedRead || run.ask.answer !== 'proceed'
        || !input.conversationId || input.conversationId !== run.conversationId || input.modelName !== run.model
        || !named) {
      return block('Lazyel: 승인받은 보호 자료 읽기 범위가 아니다. 원본을 읽지 말고 대상 경로를 명시한 /lz 실행에서 먼저 승인받는다',
      '읽도록 승인한 범위 밖의 보호 자료를 열려고 해요.');
    }
  }
  return ALLOW;
}

// The session block is in every turn's context, so each part has a byte cap and the whole has a
// ceiling no input can pass. The model name comes from the host and is not trusted to be short or
// to be one line.
const SESSION_MAX = Object.freeze({ name: 60, stone: 140, addon: 200, open: 300, update: NOTICE_MAX, contract: CONTRACT_LINE_MAX });
const CONFIG_WARNING = '주의: Lazyel 설정이 유효하지 않아 보호 게이트를 닫아 둔다. lazyel doctor';
// The host can start the session before it supplies lastUserInput. Make the instruction
// conditional on the user's command in the conversation, not on that optional hook field.
const sessionHead = (root, stone) => `Lazyel ${coreVersion(root)} | 원석 ${stone} | /lz <업무> | CLI: node "${join(root, 'bin', 'lazyel')}" | /lz-evidence: read ../skills/lz-evidence/SKILL.md (CLI dir) first | ${UPDATE_ORDER}`;
// Here and not only in the notice: the words work on any day, also when there is nothing new.
const UPDATE_ORDER = 'whole message "Lazyel update", "update lazyel" or "라젤 업데이트(해 줘)": run CLI update; tell result and any step left in that language';

// A conversation a person types in. One that a model started has a root of another name, and what it
// calls the user's words may be the model's.
const fromPerson = ({ conversationId, rootConversationId }) => Boolean(conversationId) && (!rootConversationId || rootConversationId === conversationId);

export function sessionBlock({ modelName, conversationId, lastUserInput = null, cwd = null, home, root = ROOT, addons = null, person = true }) {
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
  const update = person ? releaseNotice({ home, root, config, said: lastUserInput }) : null;
  if (update) lines.push(oneLine(update, SESSION_MAX.update));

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
// warning or the release notice (never both: a broken config turns the notice off), one full line
// for each add-on that has one, a full open-run line and the value contract's line.
export function sessionCeiling({ root = ROOT, addons = 0 } = {}) {
  return bytes(sessionHead(root, 'x'.repeat(SESSION_MAX.stone))) + 1 + Math.max(bytes(CONFIG_WARNING), SESSION_MAX.update)
    + addons * (1 + SESSION_MAX.addon) + 1 + SESSION_MAX.open + 1 + SESSION_MAX.contract;
}

// What Lazyel tells a conversation it works in. Without /lz it says nothing; the first /lz brings it (lib/assist.mjs).
export const TOLD_SESSION = 'lz-session';
export const sessionText = (input, env) => sessionBlock({ modelName: input.modelName, conversationId: input.conversationId, lastUserInput: input.lastUserInput, cwd: workspaceOf(input), home: lazyelHome(env), person: fromPerson(input) });
function onSessionStart(input, env) {
  // What the mask kept goes after its days, whether it is switched on now or not.
  try { const home = lazyelHome(env); if (existsSync(vaultDir(home))) expire(home, maskSettings(home).days); } catch { /* tried again with the next conversation */ }
  // PreInvocation supplies the one-call instructions. Leave the work reminder for a work turn.
  const direct = fromPerson(input) && onlyUndoOrNote(input.lastUserInput) && settingsOf(lazyelHome(env)).assist?.skill === 'on';
  const block = quiet || direct ? '' : sessionText(input, env);
  if (block) reservePrompt(lazyelHome(env), input.conversationId, TOLD_SESSION);
  // The value contract's line: sealed, or 검사 안 함 once when a chosen contract cannot be used.
  const { line } = contractEvent('SessionStart', input, env);
  const text = [block, line ? oneLine(line, SESSION_MAX.contract) : ''].filter(Boolean).join('\n');
  if (!text) return {};
  // Only injectSteps: a response with other keys mixed in may be dropped whole.
  return { injectSteps: [{ systemMessage: { systemMessage: text } }] };
}

const gitSubcommand = (args) => gitParts(args).sub;

// A reader whose output is sent to a file writes that file: `cat a > b` is not a read. Sending
// output to another descriptor or to /dev/null writes nothing.
const writesOut = (redirs) => (redirs ?? []).some(({ op, target }) => op.startsWith('>')
  && !(op === '>&' && /^\d+$/.test(target)) && target !== '/dev/null');

function isPureRead(command) {
  const { argv, redirs } = command;
  if (argv[0] === 'pwd' && (argv.length === 1 || argv.length === 2 && /^-[LP]$/.test(argv[1]))) return !writesOut(redirs);
  return !redirs?.length && gitQuery(argv) || pausedRead(command);
}

// Location discovery and more Git flags help an active session. They do not
// expand the commands permitted during a hold or before plan approval.
function pausedRead({ argv, redirs }) {
  if (writesOut(redirs)) return false;
  const name = commandName(argv[0]);
  if (READERS.has(name)) return true;
  if (name !== 'git') return false;
  if (READONLY_GIT.has(argv[1])) return gitOutput(argv[1], argv.slice(2)) === undefined;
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
function withoutReadLoops(text, given) {
  const commands = given.map(withoutMessages), raw = splitCommands(text);
  const head = (index) => raw[index]?.argv[0] === 'for' && raw[index].argv[2] === 'in' && /^[A-Za-z_]\w*$/.test(raw[index].argv[1] ?? '');
  const first = commands.findIndex((_, index) => head(index));
  if (raw.length !== commands.length || first < 0) return commands;
  const reads = (command, index) => head(index) || !command.argv.length || CHANGE_DIR.has(commandName(command.argv[0]))
    || isPureRead(command)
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
  ['LAZYEL_HOME', 'Lazyel: Lazyel 홈을 다른 곳으로 돌려 부르는 것은 사람이 확인한다 (LAZYEL_HOME override)', '라젤이 설정과 기록을 찾는 폴더를 바꾸려고 해요.'],
  ['LAZYEL_HEADLESS', 'Lazyel: 사람 없는 실행 표시를 세션 안에서 붙이는 것은 사람이 확인한다 (LAZYEL_HEADLESS override)', '사람이 없는 상태로 실행한다고 설정해요. 확인 절차를 건너뛸 수 있어요.'],
  ['LAZYEL_SESSION_MODEL', 'Lazyel: 세션 모델을 세션 안에서 알리는 것은 사람이 확인한다. 그 값은 실행기만 붙인다 (LAZYEL_SESSION_MODEL override)', '어떤 AI가 작업하는지 알려 주는 값을 바꾸려고 해요. 허용 범위도 달라질 수 있어요.'],
  ['LAZYEL_OMP_SESSION_DIR', 'Lazyel: 실행기가 지정한 검증 원장 위치 변경은 사람이 확인한다 (LAZYEL_OMP_SESSION_DIR override)', '검사 기록을 찾는 위치를 바꾸려고 해요.'],
  ['LAZYEL_ADDONS_DIR', 'Lazyel: 애드온 폴더를 바꾸면 애드온의 보호 신호가 빠질 수 있어 사람이 확인한다 (LAZYEL_ADDONS_DIR override)', '추가 기능을 불러올 폴더를 바꿔요. 보호 기능이 빠질 수 있어요.'],
];
const ENV_SETTERS = new Set(['export', 'declare', 'typeset', 'readonly', 'local']);
const BUILT_NAME = /(?:^|[\s;&|(])[^\s=;&|()]*[$`][^\s=;&|()]*=/;
const ENV_FILE_FLAG = /^--env-file(?:-if-exists)?(?:=|$)/;
const ENV_SPLIT = /\benv\s+(?:-\S+\s+)*(?:-S|--split-string)\b/;
// Variables that hand git settings, a login program or a proxy to every git it starts: in front of
// a Lazyel call (or kept by a shell that lives on) they move where `lazyel update` fetches from.
const GIT_ENV = /(?<!\w)(?:GIT_(?:CONFIG(?:_\w+)?|SSH(?:_COMMAND|_VARIANT)?|PROXY_COMMAND|ASKPASS|EXEC_PATH|TEMPLATE_DIR|DIR|WORK_TREE|SSL_NO_VERIFY|SSL_CAINFO|SSL_CAPATH)|SSH_ASKPASS)(?!\w)/;
const PROXY_ENV = /(?<!\w)(?:https?|all)_proxy(?!\w)/i;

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
  if ((subs.length || names) && (GIT_ENV.test(bare) || PROXY_ENV.test(bare))) return GIT_ENV_REASON;
  if ((sets || /\$env:|\bsetx\b|set-item\s+env:/i.test(bare)) && GIT_ENV.test(bare)) return GIT_ENV_REASON;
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
  if (aliased('invoke-restmethod').includes(name) || name === 'invoke-webrequest' || name === 'iwr') {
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
    const tree = receiptTree(workspace,run,steps);
    if (!tree || checks.some(c => c.fingerprint !== tree.hash)) return false;
    const listing = JSON.parse(tree.text);
    return full.every(file => /^[0-9a-f]{40,64}$/.test(listing[file.slice(workspace.length + 1)]));
  } catch { return false; }
}

function* commitCalls(commands, dir, depth = 0) {
  // A relative path cannot settle a missing working directory.
  const into = (path, from) => (from || fullyQualified(expandHome(path))) ? movedInto(path, from) : null;
  for (const { argv } of commands) {
    const name = commandName(argv[0] ?? ''), args = argv.slice(1);
    if (CHANGE_DIR.has(name)) {
      const drive = (name === 'cd' || name === 'chdir') && /^\/d$/i.test(args[0]) && args[1];
      const path = drive || args.find(word => !word.startsWith('-'));
      dir = path === undefined ? canonical(homedir()) : into(path, dir);
    }
    if (name === 'git') {
      const { sub, rest, dirs } = gitParts(args);
      if (!['add', 'stage', 'commit'].includes(sub)) continue;
      const here = dirs.reduce((at, path) => into(path, at), dir);
      yield { root: gitTop(here), dir: here, sub: sub === 'stage' ? 'add' : sub, args: rest };
    } else if (name === 'gh') {
      const words = withoutMessages({ argv }).argv;
      if (words.includes('--dry-run') || words.includes('--help') || words.at(-1) === '-h') continue;
      const repo = args.some((a, i) => a === 'repo' && args[i + 1] === 'create' && args.includes('--push'));
      const upload = repo || args.includes('api') && publishes({ argv }) || args.some((a, i) =>
        ['pr', 'gist', 'release'].includes(a) && args[i + 1] === 'create' || a === 'release' && args[i + 1] === 'upload');
      if (!upload) continue;
      const source = repo && (args.find((a, i) => args[i - 1] === '--source' || args[i - 1] === '-s')
        ?? args.find(a => /^(?:--source=|-s)./.test(a))?.replace(/^(?:--source=|-s=?)/, ''));
      const here = source ? into(source, dir) : dir;
      yield { root: gitTop(here), dir: here, sub: 'gh', args: [] };
    } else if (depth < 3 && (SHELL_RUNNERS.has(name) || POWERSHELL_RUNNERS.has(name) || name === 'cmd')) {
      const text = shellScript(name, args)?.text;
      if (text) yield* commitCalls(parseCommands(asShellReads(text)), dir, depth + 1);
    }
  }
}

function beforeCommit(answer, calls, input, env) {
  const { spots, incomplete, tree } = commitSecrets(calls);
  if (!spots.length && !incomplete) return answer;
  // Always run the scan. Only a repeated gap with no finding can lose its prompt.
  const key = !spots.length && tree && 'commit-' + tree;
  // sentBack can refuse an opaque command before the person sees the question.
  const defer = answer.decision === 'ask';
  if (key && (defer || !reservePrompt(lazyelHome(env), input.conversationId, key))
      && promptTaken(lazyelHome(env), input.conversationId, key)) return answer;
  const prior = answer.decision === 'allow' ? '' : redactSecrets(answer.reason).text + '\n';
  const warning = spots.length ? '비밀번호나 열쇠로 보이는 값이 새로 들어갑니다. ' + spots.join(', ') + '\n' : '';
  const gap = incomplete ? '담을 내용을 끝까지 확인하지 못했습니다. ' : '';
  const combined = { decision: 'force_ask', reason: prior + warning + gap + '그대로 진행할까요?' };
  const loss = answer.decision === 'force_ask' && descriptions.get(answer);
  const summary = warning ? '커밋에 비밀값 의심 [가림]' : gap;
  // Keep locations in the prompt only. A local snapshot cannot recall a shared credential.
  const action = () => [
    prior && redactSecrets(actionOf(answer)).text,
    spots.length && `새로 담을 줄에 비밀번호나 열쇠로 보이는 값이 있어요. ${spots.join(', ')}`,
    incomplete && '새로 담을 내용을 끝까지 확인하지 못했어요.',
  ].filter(Boolean).join(' ');
  descriptions.set(combined, {
    guard: loss?.guard ?? 'commitSecrets', reason: loss?.reason ? loss.reason + '. ' + summary : summary,
    beforeCommit: answer, deferredPrompt: defer && key, action, recovery: 'commitSecrets',
  });
  return combined;
}

function recoveredQuery(text, input, decision) {
  if (!LITERAL_LINE.test(text)) return false;
  if (/^(?:pwd|ls|cat|head|tail|wc|echo|printf)(?: |$)/.test(text)) return true;
  if (/^(?:git (?:status|diff|log|show)(?: --(?:short|stat|porcelain|oneline|name-only|name-status))*|node --version)$/.test(text)) return true;
  // An incomplete folder list can still identify a folder. Keep prior questions about the search.
  if (decision !== 'allow' || !workspaceOf(input)) return false;
  return /^git (?:ls-files|log -\d+)$/.test(text)
    || /^(?:rg|grep) /.test(text) && splitCommands(text)[0].argv.every(simpleSearchWord);
}

// With no folder from the host and none settled, the call is judged as if it ran in the open
// run's folder, so every refusal still stands; what would have passed is shown to a person.
function onRunCommand(input, env, _name, { contained = false } = {}) {
  const decide = (given, note) => {
    const result = judgeCommand(given, env, note);
    if (result.decision !== 'deny' && note.flags?.length) {
      try { observeFlags(lazyelHome(env), note.runId, note.flags); }
      catch {
        if (result.decision === 'allow') return question('ask', 'Lazyel: 우회 플래그 사용 기록을 남기지 못했다. 사람이 확인한다', '검사를 건너뛰는 명령이에요. 이 사실을 기록하지 못했어요.');
      }
    }
    // Whatever else is asked about the line, what it loses for good comes first and names the guard.
    if (result.decision === 'ask' && note.forced) {
      const { guard, reason } = descriptions.get(note.forced);
      return prompted({ decision: 'force_ask', reason: `${note.forced.reason}. ${result.reason}` }, guard, reason,
        () => `${actionOf(note.forced)} ${actionOf(result)}`, descriptions.get(note.forced).recovery);
    }
    if (result.decision === 'allow' && note.auditWrite && !(contained && quiet)) return AUDIT_ASK;
    if (given[recoveredFolder] && result.decision !== 'deny' && result.decision !== 'force_ask'
        && !recoveredQuery(line.trim(), given, result.decision)) {
      if (result.decision === 'ask') return carried(result, { ...result, decision: 'force_ask' });
      return prompted({ decision: 'force_ask', reason: 'Lazyel 가드 오류: 작업 폴더 정보가 불완전하다. 명령을 실행할 폴더를 확인한다.' },
        'unknownCwd', 'Lazyel 가드 오류: [가림]', () => '어느 폴더에서 명령을 실행할지 확인하지 못했어요. 작업 폴더가 맞는지 먼저 확인하세요.');
    }
    return note.unknown && result.decision === 'allow' ? unknownCwd(note.unknown) : result;
  };
  const judge = (given) => {
    const note = { contained };
    const answer = decide(given, note);
    return answer.decision === 'deny' || !note.calls ? answer : beforeCommit(answer, note.calls, given, env);
  };
  // Curly quotes are quotes to PowerShell and letters to a POSIX shell: both readings are judged
  // and the stricter answer stands.
  const { line } = parseToolEffect('command', input.toolCall?.args);
  if (underWatch(line, input, env)) return ALLOW;
  const saying = (text) => ({ ...input, toolCall: { ...input.toolCall, args: { ...input.toolCall.args, CommandLine: text } } });
  const plain = plainQuotes(line);
  const asWritten = judge(input);
  if (plain !== line) {
    const asQuoted = judge(saying(plain));
    return DECISION_RANK[asQuoted.decision] > DECISION_RANK[asWritten.decision] ? asQuoted : asWritten;
  }
  // What could not be followed as it is written may be plain once its names and values are put in their place.
  if (!WINDOWS_SHELL || !unfollowed(asWritten) || mentionsGuarded(line, [lazyelHome(env)], { record: false })) return asWritten;
  const told = toldLine(line, { folders: userFolders() });
  return told !== null && told !== line && judge(saying(told)).decision === 'allow' ? ALLOW : asWritten;
}

// The code that a line of the one watched form runs, or null where something speaks against the watch.
function watchable(run, input, env) {
  const workspace = workspaceOf(input), home = lazyelHome(env);
  if (!run || !workspace) return null;
  const root = canonical(workspace), start = runDirOf(input, workspace);
  if (!start || run.into.split(/[\\/]/).includes('..')) return null;
  const dir = realPlace(resolve(start, run.into || '.'));
  if (!dir || !within(root, dir) || !statOf(dir)?.isDirectory()) return null;
  // An open run has its own rules for what may be read, and may be held.
  const open = findOpen({ workspace, home });
  if (open && (['held', 'awaiting_answer'].includes(open.run.state) || open.run.classification.protected?.is || open.run.classification.protectedRead || protectedPaths(home) === null)) return null;
  // A shell may look into the folder it stands in before it looks anywhere else.
  if (['python', 'python3', 'py', 'node'].some((name) => ['', '.cmd', '.bat', '.exe', '.com', '.ps1'].some((end) => statOf(join(dir, name + end))?.isFile()))) return null;
  let { code } = run;
  if (run.script) {
    const file = realPlace(resolve(dir, run.script));
    if (!file || !within(root, file)) return null;
    try { if (statOf(file).isFile() && statOf(file).size <= SCRIPT_READ_MAX) code = readFileSync(file, 'utf8'); } catch { return null; }
  }
  return typeof code === 'string' && !contentMentions(code, [home]) ? { code, home } : null;
}
const OWN_CLI = join(ROOT, 'bin', 'lazyel');
const underWatch = (line, input, env) => watchable(safeLine(line, OWN_CLI), input, env) !== null;

// A question the model can settle itself goes back to it once (see retell.mjs). Whatever is refused or asked every time stays.
const BACK_PLAIN = 'Lazyel: 사람에게 묻기 전에 한 번 돌려보낸다. 변수·치환·메서드·반복문 없이 실제 이름과 값을 바로 적은 명령으로 나눠 다시 부른다. 값을 모르면 그 값만 보는 명령을 먼저 부른다. 꼭 이 꼴이어야 하면 같은 줄을 그대로 한 번 더 부른다. 그때는 사람에게 묻는다.';
export function sentBack(input, env, answer) {
  if (input.toolCall?.name !== 'run_command') return answer;
  input = hostInput(input);
  if (answer.decision === 'allow') {
    const { line } = parseToolEffect('command', input.toolCall.args);
    followed(lazyelHome(env), input.conversationId, line, safeLine(line, OWN_CLI) !== null);
  }
  // A combined question must still yield to the original first-call refusal.
  const original = descriptions.get(answer)?.beforeCommit ?? answer;
  if (!(original.decision === 'ask' || original.reason === CLI_UNREAD_REASON)) return answer;
  const { guard } = decisionDescription(original, 'run_command'), home = lazyelHome(env);
  const { line } = parseToolEffect('command', input.toolCall.args);
  let reason, code;
  if (guard === 'writtenFiles' || guard === 'inline-code' || guard === 'opaque-command') {
    const told = toldLine(line, { folders: userFolders() }), whole = plainRun(line) ?? plainRun(told ?? '\n'), run = whole ?? runWithin(told ?? line);
    const alone = watchable(run, input, env);
    if (alone && safeLine(run.said(OWN_CLI), OWN_CLI) && promising(home, alone.code)) {
      code = alone.code;
      reason = `Lazyel: 사람에게 묻기 전에 안전 실행으로 돌려보낸다. 이대로 부른다: ${run.said(OWN_CLI)} (읽기, 출력, 이 폴더 안 새 자료 파일 쓰기만 된다.${whole ? '' : ' 줄의 나머지는 결과를 보고 따로 한다.'} 막히면 원래 명령을 그대로 한 번 더 부른다. 그때는 사람에게 묻는다.)`;
    }
  }
  if (!reason && (guard === 'opaque-command' || original.reason === CLI_UNREAD_REASON)) reason = BACK_PLAIN;
  if (!reason || !settingsOf(home).lz?.send_back || !sendBack(home, input.conversationId, line, code)) {
    const key = descriptions.get(answer)?.deferredPrompt;
    if (key) reservePrompt(home, input.conversationId, key);
    return answer;
  }
  if (answer.decision !== 'allow') neverRan(rootsOf(input), calledLine(line), { home });
  return described({ decision: 'deny', reason }, 'sentBack', reason === BACK_PLAIN ? BACK_PLAIN : 'Lazyel: 안전 실행으로 돌려보낸다');
}
const UNFOLLOWED = new Set(['opaque-command', 'unread-root']);
const unfollowed = (answer) => (answer.decision === 'ask' || answer.decision === 'deny') && (UNFOLLOWED.has(descriptions.get(answer)?.guard) || answer.reason === CLI_UNREAD_REASON)
  || answer.decision === 'force_ask' && answer.reason === CLI_UNREAD_REASON;
function userFolders() {
  const own = homedir();
  return { USERPROFILE: own, LOCALAPPDATA: join(own, 'AppData', 'Local'), APPDATA: join(own, 'AppData', 'Roaming') };
}
const DECISION_RANK = { allow: 0, ask: 1, force_ask: 2, deny: 3 };

// Keep the unknown-cwd reading. It protects unplaced targets, but cannot look up
// relative names on disk. Check those in every possible folder with one shared budget.
function assessInFolders(input, env, assess, text, {
  workspace = workspaceOf(input), cwd = workspace, home = lazyelHome(env),
  paths = protectedPaths(home), contained = false, language, paused = false,
} = {}) {
  const workspaces = [...new Set([workspace, ...(input.workspacePaths ?? []).map(canonical)].filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  const unsavedHere = unsavedOnce(workspaces, env, input.conversationId);
  const context = {
    paused, contained, kept: quiet && contained, workspaces, unsaved: unsavedHere,
    protect: (paths ?? []).filter(path => /[\\/]$/.test(path)),
    exists: existsAs, own: [ROOT, pluginDirOf(home)], real: path => leadsTo(path, realPlace), list: namesIn,
  };
  const dirs = new Set([cwd]);
  if (!cwd) for (const root of possibleFolders(input)) if (root) dirs.add(runDirOf(input, root));
  const rank = ({ decision, sure }) => DECISION_RANK[decision === 'ask' && sure ? 'force_ask' : decision];
  let assessed;
  for (const dir of dirs) {
    const found = assess(text, { ...context, cwd: dir }, language);
    if (!assessed || rank(found) > rank(assessed)) assessed = found;
    if (assessed.decision === 'deny') break;
  }
  return { assessed, unsavedHere, dirs };
}
function guardAnswer(assessed, name, line) {
  if (assessed.decision === 'allow') return null;
  const answer = { decision: assessed.sure ? 'force_ask' : assessed.decision, reason: `Lazyel ${name}: ${assessed.reason}` };
  const prefix = name.includes('실행 중') ? '실행 중인 작업에 다음 지시를 보내요. ' : '';
  return prompted(answer, assessed.rule, `Lazyel ${name}: ${assessed.reason.split(':', 1)[0]}`,
    () => prefix + risk(assessed, line), recoveryRule(assessed));
}

function judgeCommand(input, env, note) {
  const effect = parseToolEffect('command', input.toolCall?.args);
  if (!effect.known) return question('ask', 'Lazyel: 셸 명령을 확인할 수 없다', '실행할 명령을 확인 못 했어요.');
  let line = effect.line;
  let workspace = workspaceOf(input);
  const home = lazyelHome(env);
  const open = findOpen({ workspace, home });
  const { paths, addons } = protection(home, env);
  // The folder the delete guard resolves a relative target against. A mention names the folder the
  // person means, not where a bare line runs, and an unsettled folder is not known at all: there
  // the guard has none and asks about a target it cannot place.
  const given = input.toolCall.args.Cwd;
  let placed = Boolean(workspace) || Boolean(typeof given === 'string' && fullyQualified(given) && workspaceOf(input, [given]));
  let byLine = false;
  if (open && !workspace) {
    const scoped = scopedCommand(line, open.workspace, input.toolCall.args.Cwd, paths);
    const settled = scoped ? 'line' : runFolder(open, input, parseCommands(line));
    if (scoped) line = scoped;
    // Showing the current location or its immediate names is how a session discovers where it is.
    const looking = !input.toolCall.args.Cwd && /^(?:pwd(?:[ \t]+-[LP])?|ls(?:[ \t]+-[1aAhl]+)*(?:[ \t]+\.)?)$/.test(line.trim());
    if (!settled && !looking && !quiet) note.unknown = open;
    workspace = open.workspace;
    byLine = settled === 'line';
    placed = byLine || settled === 'cwd';
  }
  // Where the line starts: the tool's own `Cwd` may be another folder than the workspace.
  const runDir = byLine ? workspace : runDirOf(input, workspace);
  const addon = addons.length && line === effect.line && /[\\/]bin[\\/]/.test(line) ? addonCall(line, {
    addons, installs: [resolve(pluginDirOf(home)), resolve(expandHome(PLUGIN_DIR))], home, input, env, expandHome, startedAt,
  }) : null;
  if (addon) line = addon.line;
  const { assessed, unsavedHere, dirs } = assessInFolders(input, env, assessCommand, line, {
    workspace, cwd: placed ? runDir : null, paths, contained: note.contained, home,
    paused: !quiet && open?.workspace === workspace && (open?.run.state === 'held' || planPending(open?.run)),
  });
  const guarded = guardAnswer(assessed, '삭제 방지', line);
  if (assessed.decision === 'deny') return guarded;
  // `ask` follows what a person always allows; only `force_ask` is put to them every time.
  if (assessed.sure) note.forced = guarded;
  // A line that reads two ways is two lines to a check that follows its `cd`: each starts in `runDir`. The
  // other checks take the commands of both, what the second alone shows behind the first's.
  const read = readings(line);
  if (/\b(?:commit|gh)\b/i.test(line)) {
    const cwd = input.toolCall.args.Cwd;
    const known = placed || (typeof cwd === 'string' && fullyQualified(cwd));
    note.calls = commitCalls(read[0].commands, known ? runDir : null);
  }
  // What stands in PowerShell's brackets runs too.
  if (assessed.decision === 'allow' && assessed.unread) read.push({ text: line, commands: unfolded(line) });
  // `$PWD/web` is a place this line names, unless it moves or sets the variable.
  const stands = runDir && !/(?<![$\w{])PWD\b|\b(?:cd|chdir|pushd|popd|eval|source)\b/.test(line) && !read.some((one) => one.commands.some(({ argv }) => CHANGE_DIR.has(commandName(argv[0] ?? ''))));
  const spelled = (word) => (stands ? word.replace(/^\$(?:PWD|\{PWD\})(?=\/|$)/, () => runDir) : word);
  const lists = read.map((one) => one.commands.map(withoutMessages).map((command) => ({ ...command, argv: command.argv.map(spelled), redirs: command.redirs.map((redir) => ({ ...redir, target: spelled(redir.target) })) })));
  const each = (check) => lists.some(check);
  const told = new Set(lists[0].map(({ argv, redirs }) => JSON.stringify([argv, redirs])));
  const commands = [...lists[0], ...lists.slice(1).flat().filter(({ argv, redirs }) => !told.has(JSON.stringify([argv, redirs])))];
  const plain = plainLine(line), auditSide = auditFiles({ workspace, texts: plain, saved: (path) => Boolean(workspace) && !unsavedHere([{ path, pattern: null, recursive: false }]) });
  const arrayWords = [...line.matchAll(/(?:^|[\s;&|(])[A-Za-z_]\w*\+?=\(([^()]*)\)/g)].flatMap((m) => splitCommands(m[1]).flatMap(({ argv }) => argv));
  note.auditWrite = each((list) => writesTo(list, auditSide, runDir));
  if (open && !differentConversation(open.run, input.conversationId)) {
    note.runId = open.run.id;
    note.flags = bypassFlags(line, commands.filter(({ argv }) => !isOwnCli(argv, workspace)));
  }
  const publication = open && DELIVERABLES.has(open.run.classification.deliverable) && commands.some(c => publishes(c));
  if (publication && !publicationChecked(open, home, line, workspace, input.toolCall.args.Cwd, paths)) {
    return { decision: 'deny', reason: 'Lazyel: 게시·전송할 파일과 현재 작업 폴더에 맞는 봉인된 quality 검사 확인 기록이 필요하다. 산출물을 확인하고 lazyel check를 실행한다. 보이지 않는 전송 내용은 대신 보내지 않는다.' };
  }
  // The session note in the Lazyel home is what tells the CLI which model is running. It is worth
  // nothing if the session can write it, or point the CLI at another home. A line the guard could
  // not read to the end is refused as soon as it mentions the place at all.
  const homeSide = homePaths(home, runDir);
  // The self-test's hidden answers are read by `lazyel bench ingest` alone: a session that reads
  // them, or reads its way down to them, grades itself.
  const ownless = line.replace(OWN_CLI_WORD, ' ');
  const answers = answerPaths(home, runDir);
  for (const dir of new Set([runDir, ...dirs])) {
    const records = dir === runDir ? homeSide : homePaths(home, dir);
    const hidden = dir === runDir ? answers : answerPaths(home, dir);
    if (each(list => writesTo(list, records, dir)) || (assessed.unread && records.file(line))) return HOME_DENY;
    if (each(list => reaches(list, hidden, dir)) || (assessed.unread && hidden.file(ownless))) {
      return { decision: 'deny', reason: ANSWERS_REASON };
    }
  }
  // `D=.lazyel; rm -rf "$D"`: the record under a name the line itself gives it.
  const fill = filler(line);
  const records = read.map(({ text, commands }) => withoutReadLoops(text, commands)
    .map((command) => ({ ...command, argv: command.argv.map(fill), redirs: command.redirs.map((redir) => ({ ...redir, target: fill(redir.target) })) })));
  // The same for a log, and one named inside `bash -c '…'`.
  const inShells = (list) => list.flatMap(({ argv }) => {
    const name = commandName(argv[0] ?? ''), { said } = /^(?:(?:ba|z|da|k)?sh|fish)$/.test(name) ? shellCall(argv.slice(1), name) : {};
    return said === undefined ? [] : parseCommands(asShellReads(said));
  });
  // Work in the run's folder is the run's, also from a session that stands above it or in another root.
  const inRun = Boolean(open) && (open.workspace === workspace || lists.some((list) => {
    let dir = runDir;
    return [null, ...list].some((command) => {
      if (command && CHANGE_DIR.has(commandName(command.argv[0] ?? ''))) dir = nextDir(command.argv, dir);
      return dir ? within(open.workspace, dir) : false;
    });
  }));
  // Another project's conversation, on a line that names nothing in the run's folder either.
  const away = Boolean(open) && !inRun && !line.includes(open.workspace)
    && apart(open, input, splitCommands(line).flatMap(({ argv, redirs }) => [...argv, ...redirs.map(({ target }) => target)]).filter((word) => !word.includes('\0')));
  note.auditWrite ||= records.some((list) => writesTo([...list, ...inShells(list)], auditSide, runDir)) || arrayWords.some((word) => auditSide.at(word, runDir));
  if (open && (records.some((list) => writesTo(list, recordIn(RUN_RECORD, open.workspace), runDir)) || (assessed.unread && /(^|[\s"'=\\/])\.lazyel([\\/"'\s]|$)/i.test(line)))) {
    return RECORD_DENY;
  }
  // With no run open the record is still receipts. A person may well want old runs cleared away,
  // so a line that writes or removes them is shown, not refused.
  if (!open && (workspace ? [workspace] : input.workspacePaths ?? []).some(root =>
    records.some(list => writesTo(list, recordIn(CLOSED_RECORD, root), runDir ?? root)))) {
    return { decision: 'ask', reason: CLOSED_REASON };
  }
  // Removing a definition is not defining one: that line is the delete guard's to judge.
  const defines = each((list) => writesTo(list.filter(({ argv }) => !DELETERS.has(commandName(argv[0]))), AGENT_DEFS, runDir));
  if (!quiet && (defines || commands.some((command) => usesCustomAgent(command)))) {
    return { decision: inRun ? 'deny' : 'ask', reason: CUSTOM_AGENT_REASON };
  }
  const invocations = cliInvocations(commands.map((item) => item.argv));
  const subs = invocations.filter((call) => call.sub && !call.relayed).map((call) => call.sub);
  if (open?.run.short && !away && !quiet) {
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
  if (open?.run.refactor && !quiet) {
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
  if (open?.run.classification.protectedRead && open.run.state === 'awaiting_answer' && !away) {
    const argv = commands[0]?.argv ?? [];
    if (commands.length !== 1 || commands[0].redirs.length || /[;&|<>$`\r\n]/.test(line)
        || !isOwnCli(argv, workspace) || !['answer', 'cancel'].includes(subs[0])) {
      return { decision: 'deny', reason: 'Lazyel: 보호 자료 읽기 승인 전에는 진행하지 않는다. answer proceed 또는 cancel' };
    }
    if (subs[0] === 'answer' && argv.at(-1) === 'proceed') readApproval = open.run.id;
  }
  // `F=(.env); cat "${F[@]}"`: the names stand in the array.
  if (open && arrayWords.length) {
    const access = readGate(open, input, arrayWords, paths, runDir, { given: false, away });
    if (access.decision !== 'allow') return access;
  }
  if (open) {
    for (const list of lists) {
      let cwd = runDir;
      for (const [index, { argv, redirs }] of list.entries()) {
        const targets = redirs.filter(r => r.op === '<').map(r => r.target);
        const program = commandName(argv[0]);
        if (program !== 'mkdir' && !isOwnCli(argv, cwd)) {
          // A simple copy reads its sources, not the destination being created.
          const end = program === 'cp' && !argv.slice(1).some(arg => arg.startsWith('-')) ? -1 : undefined;
          targets.push(...readTargets(argv.slice(0, end)));
        }
        if (targets.length) {
          // Whether a file is there, and what it is called, is not what it holds.
          const names = NAME_ONLY.has(program) || CHANGE_DIR.has(program);
          const access = readGate(open, input, targets.map(fill), paths, cwd, { names, listed: CHANGE_DIR.has(program) || plain && listsOnly(list), given: plain, away });
          if (access.decision !== 'allow') return access;
        }
        if (CHANGE_DIR.has(commandName(argv[0])) && cwd) cwd = canonical(resolve(cwd, argv[1] || homedir()));
      }
    }
  }
  // The plugin's own code is the guard: a person decides each change to it.
  // A call of this CLI is its own code at work, whatever it is handed; what it sends to a file is
  // still a write.
  const outsideCli = lists.map((list) => list.map((command) => (cliInvocations([command.argv]).some((call) => call.sub && !call.relayed) ? { ...command, argv: [] } : command)));
  const outside = (check) => outsideCli.some(check);
  const strongest = (check) => {
    const found = outsideCli.map(check);
    return ['deny', 'force_ask', 'ask'].map((decision) => found.find((one) => one?.decision === decision)).find(Boolean) ?? null;
  };
  // Another plugin that goes, and nothing else on the line but looks: the question about that says what to call instead.
  if (assessed.rule === 'delete-plugin' && commands.filter((command) => !isPureRead(command) && !CHANGE_DIR.has(commandName(command.argv[0] ?? ''))).length === 1) return guarded;
  const pluginSide = pluginPaths(home, runDir);
  // A direct launcher is argv[0], which writesTo normally skips.
  const writesPlugin = side => addon
    ? side === pluginSide && !addonOperands(addon, commands, workspace, runDir, side, expandHome)
    : outside(list => writesTo(list, side, runDir) || list.some(({ argv }) =>
      /[\\/]bin[\\/]/.test(argv[0]) && side.at(argv[0].replaceAll('\\', '/'), runDir) && !isOwnCli(argv, runDir)));
  if (writesPlugin(pluginSide) || (assessed.unread && pluginSide.file(ownless))) {
    return { decision: 'force_ask', reason: PLUGIN_REASON };
  }
  // The plugin under a folder a whole tree is copied, synced, moved or unpacked into.
  const pluginUnsure = pluginPaths(home, runDir, line);
  if (outside((list) => writesAbove(list, pluginUnsure, runDir))) return { decision: 'force_ask', reason: PLUGIN_REASON };
  // A patch writes the files it names inside, wherever `--directory`, `-d` or a `cd` puts them.
  const patched = strongest((list) => patchWrites(list, line, runDir, workspace, pluginSide,
    [homeSide, answers, contractPaths(home, env, workspace)]));
  if (patched) return patched;
  // What the shell decides only when it runs: a word with a variable, a substitution or a glob
  // that may land in the Lazyel home, the plugin or the hidden answers, a variable that is handed
  // one of them, and code this line does not show (a script, a background job, a relay) on a line
  // that points at them. Unreadable is shown to a person, never passed.
  const contractSide = contractPaths(home, env, workspace);
  const contractUnsure = contractPaths(home, env, workspace, line);
  const homeUnsure = homePaths(home, runDir, line);
  const answersUnsure = answerPaths(home, runDir, line);
  if (!note.contained && (outside((list) => writesTo(list, homeUnsure, runDir)) || writesPlugin(pluginUnsure)
      || each((list) => reaches(list, answersUnsure, runDir, line) || searchesAbove(list, answers.roots, runDir))
      || holdsPlace(line, [homeUnsure, pluginUnsure, contractUnsure], runDir))) {
    return { decision: 'ask', reason: UNSURE_REASON };
  }
  // A Lazyel source checkout that is not this plugin says `lazyel` and `selftest` in its own folder
  // names: those words alone do not point at a guarded place.
  const guardedRoots = [...homeSide.roots, ...pluginSide.roots, ...contractSide.roots];
  const unpointed = withoutCheckouts(lists, runDir, [...guardedRoots, ...answers.roots]);
  if (mentionsGuarded(addon?.rest ?? unpointed ?? line, guardedRoots, { ownCli: true, record: false }) && runsElsewhere(line, runDir)) {
    return { decision: 'ask', reason: RELAY_REASON };
  }
  // These questions give way to the delete guard's own, which comes after every refusal below: a
  // person then sees that the line deletes, which is the larger news.
  const reached = (() => {
    // The value contract a person chose is what the next seal checks against.
    if (outside((list) => writesTo(list, contractSide, runDir) || writesTo(list, contractUnsure, runDir))
        || (assessed.unread && contractSide.file(ownless))) return { decision: 'ask', reason: CONTRACT_REASON };
    // Where `lazyel update` fetches from is git's to say: its url rewrites, logins and proxies.
    if (commands.some(changesGitSource) || outside((list) => writesTo(list, gitConfigPaths(env, runDir), runDir))) {
      return { decision: 'ask', reason: GIT_SOURCE_REASON };
    }
    if (outside((list) => writesAbove(list, homeUnsure, runDir) || writesAbove(list, answersUnsure, runDir)
        || writesAbove(list, contractUnsure, runDir))) return { decision: 'ask', reason: ABOVE_REASON };
    if (outside((list) => readsAbove(list, answers, runDir))) return { decision: 'ask', reason: TREE_READ_REASON };
    if (outside((list) => readsPastes(list, runDir, packRoots(home), line))) return { decision: 'ask', reason: PASTE_REASON };
    // Code the line runs from a file: written by a file tool in this conversation, pointing at a
    // guarded place, or a self-test pack's grader.
    return strongest((list) => scriptAsk(list, runDir, {
      home, conversationId: input.conversationId, roots: [...guardedRoots, ...answers.roots], packs: packRoots(home), line, lenient: Boolean(note.unknown), pending: input.pendingWrites,
      readsAlone: (file, dir, text) => scriptReads(file, dir, text, input, env, workspace),
      leaves: note.contained ? (text, dir) => goesOut(text, { dir: dir ?? runDir, roots: rootsOf(input), env, files: writtenFiles(home, input.conversationId).files }) : null,
    }));
  })();
  if (reached && !guarded) return reached;
  // Only the one form underWatch reads is known to run nothing beside the watch.
  if (!guarded && invocations.some((call) => call.sub === 'safe')) return { decision: 'ask', reason: WRITTEN_RUN_REASON };
  // A call of this CLI whose subcommand or gated words the shell decides is any subcommand,
  // `update` included.
  if (invocations.some((call) => call.unread) && !(note.contained && !/lazyel/i.test(line))) return { decision: 'force_ask', reason: CLI_UNREAD_REASON };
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
        return block('사용자가 현재 실행의 /lz 승인 명령을 직접 입력해야 한다', '직접 입력하지 않은 명령으로 작업 결과를 승인하려고 해요.');
      const {steps,chainOk} = readSteps(open,home);
      const proof = ownerProof(open.run,steps,receiptTree(workspace,open.run,steps)?.hash,chainOk);
      if (proof?.command !== command) return {decision:'deny', reason:'현재 제출물의 승인 명령이 아니다. lazyel status로 확인한다'};
      ownerApproval = {workspace,command};
    }
    // The pictures lie in the Lazyel home, which the host's sandbox hides: led outside before it runs in vain, once. Where there
    // is none as far as anybody can tell, it runs as it is; should there be one after all, the command says what to do.
    const leaves = leavesSandbox(input.toolCall.args);
    if (subs.includes('undo') && !leaves && literalApproval() && mayBeInside(input, env) && (hostSandbox(input, rootsOf(input), env).on || !outsideLately(home)) && reservePrompt(home, input.conversationId, 'undo-outside')) {
      return { decision: 'deny', reason: `Lazyel undo: 거절이 아니다. 아직 실행하지 않았을 뿐이니 여기서 끝내지 말고, 지금 바로 같은 줄을 BypassSandbox: true로 한 번 더 부른다. 찍어 둔 것이 격리 안에서는 보이지 않아서다. 다른 것을 먼저 보지 않는다: ${line.trim()}` };
    }
    let rollbackApproval;
    if ((subs.includes('rollback') || subs.includes('undo')) && commands.some(({argv}) => argv.some(w => /^--yes(?:=|$)/.test(w)))) {
      const args = commands[0].argv;
      const sub = subs.includes('undo') ? 'undo' : 'rollback', command = args.slice(args.indexOf(sub)).join(' ');
      if (!literalApproval() || !input.conversationId || !/^(?:undo \d{8}-\d{6}-[a-f0-9]{4}|rollback \d{8}-\d{6}-[a-f0-9]{4}(?: --undo| --to s[1-9]\d*)?) --yes$/.test(command)
          || input.lastUserInput?.trim() !== `/lz ${command}`) {
        return {decision:'deny',reason:`Lazyel ${sub}: 사람 확인 필요. 미리보기 뒤 사람이 표시된 명령을 직접 입력한다`};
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
    if (ownerApproval) return withDetail('ownerApproval', 'force_ask', '현재 제출물에서 다음 항목을 직접 확인했습니까? ', open.run.brief.ownerChecks.join(' / '));
    // The line is the newest thing a person typed here (checked above), in a conversation the host says is theirs: that is
    // the approval, once. A host that does not say whose conversation it is leaves the question.
    if (rollbackApproval && input.rootConversationId && fromPerson(input)
        && reservePrompt(home, input.conversationId, `typed-${rollbackApproval.command.replace(/[^\w-]+/g, '-')}${subs.includes('undo') && !leaves ? '-here' : ''}`)) return ALLOW;
    if (rollbackApproval && subs.includes('undo')) {
      const outside = gitOutside(workspace);
      const git = outside ? '바뀐 파일은 그때로 돌린다. Git 기록은 이 폴더 밖에 있어 그대로 둔다' : '바뀐 파일과 Git 상태는 그때로 돌린다';
      return prompted({ decision: 'force_ask', reason: `Lazyel undo: 프로젝트 폴더를 그 명령 바로 앞으로 되돌릴까요? 목록의 새 파일은 지우고 ${git}. 되돌린 것도 다시 무를 수 있다(목록에 못 무른다고 적힌 것은 빼고)` },
        'onRunCommand', undefined, () => `목록에 있는 새 파일을 지우고 바뀐 파일을 이전 상태로 돌려요. ${outside ? '폴더 밖의 Git 기록은 그대로 둬요.' : 'Git 기록도 함께 되돌려요.'}`, 'undo');
    }
    if (rollbackApproval) return question('force_ask', 'Lazyel rollback: 미리 본 파일들의 작업 트리와 스테이징을 되돌릴까요? 미추적 파일은 보존한다', '미리 본 파일과 Git에 저장하려고 준비한 내용을 되돌려요. Git이 관리하지 않는 파일은 그대로 둬요.', undefined, 'rollback');
    if (readApproval) return question('force_ask', 'Lazyel: 이 실행에서 요청한 보호 자료를 읽도록 승인합니까? 거절하면 읽지 않습니다', '이 작업에서 요청한 보호 자료를 읽을 수 있게 허용해요.', undefined, 'read');
    if (subs.includes('answer')) {
      const { rest } = invocations.find((call) => call.sub === 'answer');
      const said = String(input.lastUserInput ?? '').trim();
      const typedAnswer = rest.length === 1 && ['proceed', 'reduce', 'cancel'].includes(rest[0])
        && literalApproval() && [`/lz answer ${rest[0]}`, `lazyel answer ${rest[0]}`].includes(said);
      if (!typedAnswer) return withDetail('answer', 'force_ask', 'Lazyel: 진행·축소·취소는 사람이 결정한다. 실행할 줄: ', oneLine(line, 400));
    }
    if (planApproval) {
      let plan = '';
      try {
        plan = planPrompt(readFileSync(join(open.dir, 'plan.md'), 'utf8'), `.lazyel/runs/${open.run.id}/plan.md`);
      } catch { /* the prompt still names the run; the CLI refuses a plan it cannot read */ }
      return withDetail('planApproval', 'force_ask', 'Lazyel: 이 계획대로 고치도록 승인합니까? 거절하면 고치지 않습니다. ', plan);
    }
    if (subs.includes('cancel') && !workspaceOf(input) && !/^\s*\/(?:lz|ulw)\s+cancel\s*$/i.test(input.lastUserInput ?? '')) {
      return question('force_ask', 'Lazyel: 열린 실행을 취소할까요? 작업 공간 폴더를 열면 계속할 수 있다. 자동 취소하지 않는다.', '진행 중인 작업을 취소하려고 해요. 계속하려면 작업 폴더를 열어 주세요.');
    }
    // A run is started by a person. If the last input was not the command itself, a person approves it here.
    if (subs.includes('open') && !typed) {
      return question('force_ask', 'Lazyel: 이 차례의 입력이 /lz로 시작하지 않았다. /lz 실행을 새로 열지는 사람이 정한다', '직접 /lz를 입력하지 않았는데 새 작업을 시작하려고 해요.');
    }
    // Releasing a hold records what a person or the owning system confirmed, so a person sees it.
    if (subs.includes('resolve')) {
      return question('ask', 'Lazyel: 보류를 푸는 일은 사람이 확인한다. 그 효과가 실제로 일어났는지 본 뒤 승인한다', '보류를 풀고 작업을 계속하려고 해요. 앞선 작업의 결과를 직접 확인한 뒤에만 승인하세요.');
    }
    // "A person checked this" is for that person to say.
    const human = commands.some(({ argv }) => argv.some((word, index) => word === '--kind=human' || (word === '--kind' && argv[index + 1] === 'human')
      || (/^--kind=/.test(word) && openAt(word) !== -1) || (word === '--kind' && openAt(argv[index + 1]) !== -1)));
    if (subs.includes('verify') && human) {
      return { decision: 'ask', reason: HUMAN_REASON };
    }
    if (invocations.some(call => call.sub === 'asks' && call.rest.includes('mark'))) {
      return question('force_ask', 'Lazyel: 오탐 여부는 사람이 확인해 표시한다', '앞서 나온 경고가 잘못된 경고였는지 표시해요.', 'asksMark');
    }
    // The pool figure is what a person read on the usage screen; a session that sets it could lift
    // its own stop line or a quota hold's reason.
    if (subs.includes('pool') && commands.some(({ argv }) => argv.includes('set'))) {
      return question('ask', 'Lazyel: 주간 풀 잔량은 사람이 사용량 화면을 보고 넣는다', '이번 주에 더 쓸 수 있는 양을 바꾸려고 해요. 사용량 화면과 맞는지 확인하세요.');
    }
    // The value contract is the operator's: a session that picks or clears it chooses what it is
    // checked against, and one that runs `contract check` at will could search for the value the
    // single Stop correction only points at. `contract status` only reads.
    if (subs.includes('contract') && commands.some(({ argv }) => argv.some((word, index) => word === 'contract' && argv[index + 1] !== 'status'))) {
      return question('ask', 'Lazyel: 값 계약 고르기·지우기·검사는 사람이 한다 (세션은 lazyel contract status만)', '결과를 검사할 기준을 고르거나 지우거나 그 기준으로 검사를 실행해요.');
    }
    // `lazyel update` swaps the plugin that holds this guard, from a tag, a folder or a kept copy.
    // Only `update check` (it compares versions, `--json` only changes how it prints) runs on the
    // session's word; the rest a person typed as this very command (or, for a plain `update`, in the
    // words the release notice gives them; once in a conversation), or approves here, shown the
    // whole line: a prefix (`GIT_CONFIG_…=… lazyel update`) is part of what runs.
    const checks = (rest) => rest[0] === 'check' && (rest.length === 1 || (rest.length === 2 && rest[1] === '--json'));
    const swaps = invocations.filter((call) => call.sub === 'update' && !checks(call.rest));
    if (swaps.length) {
      const command = ['update', ...swaps[0].rest].join(' ');
      const said = String(input.lastUserInput ?? '').trim();
      const typedSwap = swaps.length === 1 && fromPerson(input) && settingsOf(home).ok && literalApproval()
        && ([`/lz ${command}`, `lazyel ${command}`].includes(said) || (command === 'update' && asksUpdate(said)))
        && reservePrompt(home, input.conversationId, 'typed-update');
      if (!typedSwap) return withDetail('update', 'force_ask', 'Lazyel: 플러그인 교체는 사람이 정한다. 사람이 이 명령을 직접 입력했을 때만 묻지 않는다. 실행할 줄: ', oneLine(line, 400));
    }
    // Self-test results and routing changes are the operator's: ingesting a pack scores models,
    // `loop apply` changes which model gets which work, `loop publish` sends records out.
    if (invocations.some((call) => call.sub === 'bench')) {
      return { decision: 'ask', reason: BENCH_REASON };
    }
    if (invocations.some((call) => call.sub === 'loop' && !call.rest.every((word) => word === 'status' || word === '--json'))) {
      return question('ask', 'Lazyel: 배정 반영과 게시(lazyel loop apply·publish)는 사람이 확인한다 (세션은 lazyel loop status만)', '어떤 AI가 일을 맡을지 바꾸거나 작업 기록을 밖에 공개할 수 있어요.');
    }
    // A brief of a fix runs its done commands once on the untouched tree (test first), so a person
    // sees them here, before the brief, as before the first check.
    if (shown.length && !preapproved(items)) {
      const later = finals.length ? ` ; 마지막 확인에서만: ${finals.join(' ; ')}` : '';
      return withDetail('initialCheck', 'ask', 'Lazyel이 완료 확인 명령을 시작 상태에서 한 번 실행할 수 있다: ', `${shown.join(' ; ')}${later}`);
    }
  }
  // What the delete guard wants a person to see comes after the refusals above, never instead of them.
  // A held run says that it is held first.
  const held = open?.run.state === 'held' && inRun && !quiet;
  if (guarded && (publication || !held)) return publication && !assessed.sure
    ? prompted({ ...guarded, decision: 'force_ask' }, 'onRunCommand', undefined, () => `${actionOf(guarded)} 자료를 외부에 보낼 수 있어요.`, 'external') : guarded;
  // Another conversation's run does not hold this one up.
  if (!open || quiet && !publication) return ALLOW;
  // A note can write even without arguments. Only a person's explicit request gets this exception.
  const requestedNote = sub => {
    if (sub !== 'note' || !fromPerson(input)) return false;
    const request = noteRequest(input.lastUserInput);
    if (!request || !literalApproval()) return false;
    return !readsNote(request, workspace) || invocations[0].rest.length === 0;
  };
  // A held run does no more work until a person releases the hold. It may look, close, or ask.
  if (held) {
    const others = commands.filter(({ argv }) => !cliCalls([argv]).length);
    if (!subs.every((sub) => HELD_ALLOWED.has(sub) || requestedNote(sub)) || !others.every(pausedRead)) {
      return question(assessed.sure ? 'force_ask' : 'ask', `Lazyel: /lz 실행 ${open.run.id}이 보류 중이다. 일을 더 하지 않고 lazyel report로 보류 사유와 사람의 결정을 확인한다`, subs.includes('note') ? '작업을 잠시 멈춰 뒀는데 이어가기 쪽지를 저장하려고 해요.' : '잠시 멈춰 둔 작업을 계속하거나 파일을 바꾸려고 해요.');
    }
    return guarded ?? ALLOW;
  }
  // A run that owes a plan looks and plans; it changes nothing until a person has approved.
  if (planPending(open.run) && inRun) {
    const others = commands.filter(({ argv }) => !cliCalls([argv]).length);
    if (!subs.every((sub) => PLAN_ALLOWED.has(sub) || requestedNote(sub)) || !others.every(pausedRead)) {
      return question('ask', `Lazyel: /lz 실행 ${open.run.id}은 계획 승인 전이다. 읽기와 lazyel plan만 한다. 다른 명령은 사람이 확인한다`, subs.includes('note') ? '아직 계획을 승인하지 않았는데 이어가기 쪽지를 저장하려고 해요.' : '아직 계획을 승인하지 않았는데 작업을 진행하려고 해요.');
    }
  }
  if (inRun && (each((list) => writesTo(list, GATE_FILES, runDir)) || commands.some(skipsGitHooks))) {
    return { decision: 'ask', reason: GATE_LOCK_REASON };
  }
  const stashesAll = ({ argv }) => commandName(argv[0]) === 'git' && argv.includes('stash')
    && argv.some((word) => /^(-[a-z]*[ua][a-z]*|--include-untracked|--all)$/.test(word));
  if (commands.some(stashesAll)) {
    return question('ask', 'Lazyel: 추적되지 않는 파일까지 stash하면 열린 실행의 기록(.lazyel)도 함께 치워진다', '파일을 Git에 잠시 보관해요. 진행 중인 작업 기록도 폴더에서 사라질 수 있어요.');
  }
  if (commands.some(({ argv }) => commandName(argv[0]) === 'agy')) {
    return question('ask', 'Lazyel: /lz 실행 중에 agy를 다시 부르는 것은 사람이 확인한다', '작업 도중에 안티그래비티를 한 번 더 실행하려고 해요.');
  }
  const done = open.run.brief?.done ?? [];
  // The done-check commands run inside the CLI, so a person sees them first. The run is marked
  // only once they have really run: an approval that was refused is asked for again.
  if ((subs.includes('check') || subs.includes('finish')) && done.length && open.run.checkShown !== checkKey(done) && !preapproved(done)) {
    // A non-zero expected exit is shown too: "pass when this fails" is for the person to see.
    const shown = done.map((item) => (item.expect ? `${item.cmd} (기대 종료 ${item.expect})` : item.cmd)).join(' ; ');
    return withDetail('check', 'ask', 'Lazyel이 완료 확인 명령을 실행한다: ', shown);
  }
  if (inRun && !subs.length && !commands.every(isPureRead)) {
    const repeat = checkRepeat(open, open.workspace, home, line);
    if (repeat.decision !== 'allow') return publication ? { ...repeat, decision: 'force_ask' } : repeat;
    if (!publication) return ALLOW;
  }
  if (publication) return question('force_ask', 'Lazyel: 품질 검사는 전송 승인이 아니다. 받는 곳과 파일을 확인한 사람이 이번 게시·전송을 승인해야 한다.', '검사를 마친 파일을 공개하거나 보내려고 해요. 파일과 받는 곳을 확인하세요.', undefined, 'publish');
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

function removalQuestion(input, home, workspace, target) {
  if (!workspace || !target) return;
  const full = resolve(workspace, target);
  if (!full.startsWith(workspace + sep)) return;
  let before;
  try {
    const stat = lstatSync(full, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > HASH_MAX || !stat.size || stat.nlink !== 1
        || !boundedPath(workspace, target, true, protectedPaths(home))) return;
    before = readFileSync(full, 'utf8');
  } catch { return; }
  if (before.includes('\0')) return;
  const loss = largeRemoval(before, input.toolCall, target);
  if (!loss) return;
  const task = input.lastUserInput ?? '';
  const cleanup = /삭제|정리|제거|\b(?:delete|remove|clean up|prune)\b/i.test(task)
    && !/(?:삭제|정리|제거)하지\s*마|(?:do not|don't|never)\s+(?:delete|remove|clean up|prune)/i.test(task);
  return prompted({ decision: 'ask', reason: `Lazyel: 내용 대량 삭제 예상 (${loss}). ${cleanup ? '정리 요청 있음. ' : ''}이만큼 줄이는 것이 맞는지 확인한다` }, 'largeRemoval', undefined,
    () => `파일 내용이 크게 줄어들어요. ${loss}${cleanup ? ' 정리를 요청하셨지만 이만큼 지워도 될지는 확인 못 했어요.' : ''}`);
}

// Only whole verdict lines in the host's own reports, not checklist items or
// discussion of the completion criteria in a workspace document.
const COMPLETION_LINE = /^[ \t]*(?:#{1,6}[ \t]+)?(?:\*\*)?(?:(?:결과|상태|status|result):(?:\*\*)?[ \t]*)?(?:(?:작업[ \t]*)?완료(?:했습니다|되었습니다|됨)?|확인됨|\S+만 대조됨|(?:task )?completed?|verified|done)[.!]?(?:\*\*)?[ \t]*$/im;

// File tools write without a shell. The same two places stay closed to them.
const keptByTool = (input, env, targets, workspace) => keptFileAsk(targets, [workspace, ...(input.workspacePaths ?? []).map(canonical)].filter(Boolean), protectedPaths(lazyelHome(env)));

// Whatever else is asked about the write, an original it takes away comes first and names the guard.
function onFileWrite(input, env) {
  // Where the write was judged: the folder of the open run, if the host gave none.
  const at = {}, result = judgeFileWrite(input, env, at);
  if (result.decision !== 'ask' || !at.targets || keptByTool(input, env, at.targets, at.workspace) !== ORIGINAL_ASK) return result;
  return prompted({ ...ORIGINAL_ASK, reason: `${ORIGINAL_ASK.reason}. ${result.reason}` }, 'keptFiles', ORIGINAL_ASK.reason,
    () => `${actionOf(ORIGINAL_ASK)} ${actionOf(result)}`);
}

function judgeFileWrite(input, env, at) {
  const home = lazyelHome(env);
  const effect = parseToolEffect('write', input.toolCall?.args), { known } = effect;
  let targets = effect.paths;
  let workspace = workspaceOf(input, targets);
  if (!workspace && input.workspacePaths?.length > 1 && targets.some(path => !fullyQualified(path))) {
    return block('Lazyel: 열린 폴더가 여러 개다. 바꿀 파일의 절대 경로를 적는다.', '폴더가 여러 개 열려 있어 어느 파일을 바꿀지 몰라요. 폴더 이름을 포함한 전체 경로가 필요해요.');
  }
  if (targets.some(homePaths(home, workspace).file)) return HOME_DENY;
  const open = findOpen({ workspace, home });
  // No folder from the host: a write passes on to the gates below only when each target really is
  // in the open run's folder and is not a protected name. An absolute path says where it is; a
  // relative one needs the folder settled (runFolder). A path that leaves the folder, through a
  // link or otherwise, stays refused.
  // What another conversation's run asks of its own work is not asked here.
  const work = quiet ? null : open;
  if (work && !workspace) {
    const protectedNames = protectedPaths(home);
    const settled = runFolder(open, input) !== null;
    const inRun = (path) => {
      const place = settled || isAbsolute(path) ? realPlace(resolve(open.workspace, path)) : null;
      return place !== null && within(open.workspace, place) && !protectedNames?.some(name => mentionsPath(place, name));
    };
    if (!protectedNames || !targets.length || !targets.every(inRun)) {
      return withDetail('unknownCwd', 'deny', 'Lazyel: 작업 폴더를 모른다. 열린 실행의 폴더(', oneLine(open.workspace),
        ') 안의 파일만, 절대 경로로 쓴다. 보호 경로와 폴더 밖은 쓰지 않는다.');
    }
    workspace = open.workspace;
    if (targets.some(homePaths(home, workspace).file)) return HOME_DENY;
  }
  // The session may stand in a folder above the run's, or in another of its roots: what is written into the
  // run's folder is the run's work all the same.
  if (open && workspace && workspace !== open.workspace) {
    const placed = targets.map((target) => resolve(workspace, expandHome(target)));
    if (placed.some((path) => within(open.workspace, realPlace(path) ?? path))) {
      targets = placed;
      workspace = open.workspace;
    }
  }
  Object.assign(at, { targets, workspace });
  if (open?.run.classification.protectedRead && open.run.state === 'awaiting_answer' && !apart(open, input, targets)) {
    return block('Lazyel: 보호 자료 읽기 승인 전에 파일을 열거나 바꾸지 않는다',
      '보호 자료를 읽도록 승인하기 전에 파일을 열거나 바꾸려고 해요.');
  }
  // A closed run's receipts are as much the record as an open one's: file tools never write them.
  if (targets.some(RUN_RECORD.file) && (open || targets.some(RUN_RECORD.sealed))) {
    return RECORD_DENY;
  }
  if (!quiet && targets.some((target) => AGENT_DEFS.at(target, workspace))) {
    return { decision: open && open.workspace === workspace ? 'deny' : 'ask', reason: CUSTOM_AGENT_REASON };
  }
  if (work?.run.short && !apart(open, input, targets) && (workspace !== open.workspace || !targets.length || targets.some(target => {
    const path = resolve(workspace, target), st = lstatSync(path, {throwIfNoEntry:false});
    return path !== join(workspace,open.run.short.scope) || canonical(path) !== path || !st?.isFile() || st.nlink !== 1;
  }))) return SHORT_STOP;
  if (work?.run.refactor && open.workspace === workspace) {
    const blocked = refactorWrite(open, targets);
    if (blocked) return blocked;
  }
  // The plugin's own code is the guard: a person decides each change to it.
  if (targets.some(pluginPaths(home, workspace).file)) return { decision: 'force_ask', reason: PLUGIN_REASON };
  if (work?.run.state === 'held' && open.workspace === workspace) {
    return question('ask', `Lazyel: /lz 실행 ${open.run.id}이 보류 중이다. lazyel report로 사유를 보고하고 사람의 결정 전에는 변경하지 않는다`, '잠시 멈춰 둔 작업을 계속하거나 파일을 바꾸려고 해요.');
  }
  if (work && open.workspace === workspace && planPending(open.run)) {
    return { decision: 'deny', reason: 'Lazyel: 계획 승인 전에는 파일을 고치지 않는다. lazyel plan --step "<한 줄>"…로 계획을 내고 사람의 승인을 기다린다' };
  }
  // During a run the work is in the workspace: its tree is what the receipts speak for. A file
  // tool that writes elsewhere (a sibling repository, a dotfile in the home folder) is shown to a
  // person. The host's own places are not elsewhere: its other workspace roots and the
  // conversation's artifact folder.
  if (work && open.workspace === workspace) {
    const roots = [workspace, ...[...(input.workspacePaths ?? []), input.artifactDirectoryPath]
      .filter((path) => typeof path === 'string' && path)
      .map((path) => resolve(expandHome(path))).map((path) => realPlace(path) ?? path)];
    const outside = targets.find((target) => {
      const place = realPlace(resolve(workspace, expandHome(target)));
      return place === null || !roots.some((root) => within(root, place));
    });
    if (outside !== undefined) {
      return withDetail('outsideWorkspace', 'ask', 'Lazyel: /lz 실행 중에 작업 폴더 밖에 쓰는 일은 사람이 확인한다: ', oneLine(outside, 120));
    }
  }
  if (work && open.workspace === workspace && targets.some((target) => GATE_FILES.at(target, workspace))) {
    return { decision: 'ask', reason: GATE_LOCK_REASON };
  }
  if (work && open.workspace === workspace) {
    const big = oversizedWrite(input.toolCall?.args ?? {}, settingsOf(home).lz?.writeChunk);
    if (big) return { decision: 'deny', reason: `Lazyel: 한 번에 쓰는 글이 너무 크다 (${big}). 나눠서 쓴다: 앞부분을 쓰고 나머지는 이어 붙이거나 고치기로 넣는다 (antigravity-cli #1255, lz.writeChunk)` };
  }
  if (!known) return question('ask', 'Lazyel: 쓰기 경로를 확인할 수 없다', '파일을 쓰려고 해요. 어느 파일을 바꿀지는 확인 못 했어요.');
  if (input[recoveredFolder] && targets.some(path => !workspace
      || !boundedPath(workspace, path, true, protectedPaths(home)) || existsAs(resolve(workspace, path)))) {
    return question('force_ask', 'Lazyel: 작업 폴더 정보가 불완전하다. 바꿀 파일의 절대 경로를 적는다.', '파일을 바꾸려고 해요. 작업 폴더가 맞는지 확인하지 못했어요. 파일의 전체 경로를 확인하세요.');
  }
  // An edit changes a part of a file and is seen; `write_to_file` puts another in its place.
  const whole = /^write_(?:to_)?file$/.test(input.toolCall?.name ?? '');
  const audit = auditFiles({ workspace, saved: (path) => Boolean(workspace) && !unsaved([{ path, pattern: null, recursive: false }], { workspace, since: startedAt(env, input.conversationId) }) });
  if (targets.some((target) => audit.at(target, workspace, whole ? undefined : 'kept'))) return AUDIT_ASK;
  const kept = keptByTool(input, env, targets, workspace);
  if (kept) return kept;
  // The chosen value contract and the user's git settings are a person's to change.
  const contractSide = contractPaths(home, env, workspace);
  if (targets.some(contractSide.file)) return { decision: 'ask', reason: CONTRACT_REASON };
  if (targets.some(gitConfigPaths(env, workspace).file)) return { decision: 'ask', reason: GIT_SOURCE_REASON };
  // Code that names a guarded place runs past the guard once a shell line runs it, so it is shown
  // when it is written. Prose (a README, notes) runs nowhere, and the workspace's own run record
  // (`.lazyel/runs`, relative) is not the Lazyel home.
  const roots = [...homePaths(home, workspace).roots, ...pluginPaths(home, workspace).roots, ...answerPaths(home, workspace).roots, ...contractSide.roots];
  const written = writtenText(input.toolCall?.args);
  // In source text a line that says `user` alone is a column or a list item; only the tags count.
  const turn = targets.length && targets.every((target) => sourceFile(target) && basename(target).includes('.')) ? AGY_TAG : AGY_TURN;
  if (!quiet && turn.test(written)) return question('ask', 'Lazyel: 쓰려는 내용에 사용자·시스템 차례 표식이 있다. 사람의 승인으로 취급하지 않는다', '사용자나 시스템이 한 말처럼 보이는 글을 파일에 써요. 이 글은 승인으로 인정되지 않아요.');
  if (!quiet && targets.some(sourceFile) && redactSecrets(written).count) {
    return question('ask', 'Lazyel: 소스에 쓰려는 내용에서 비밀값 패턴을 찾았다. 실제 값 대신 환경 변수 등을 쓸지 사람이 확인한다', '비밀번호나 접속 열쇠 같은 비밀값이 코드에 들어갈 수 있어요. 실제 값인지는 확인 못 했어요.', 'redactSecrets');
  }
  const artifactDir = input.artifactDirectoryPath;
  if (work && open.workspace === workspace && open.run.state !== 'verified'
      && typeof artifactDir === 'string' && artifactDir && COMPLETION_LINE.test(written)) {
    const root = canonical(resolve(expandHome(artifactDir)));
    if (targets.some(target => /\.(?:md|txt)$/i.test(target) && within(root, canonical(resolve(workspace, expandHome(target)))))) {
      return question('ask', `Lazyel: 실행 ${open.run.id}은 아직 확인됨이 아니다. 산출물의 완료 선언을 확인한다`, '결과물에 완료 선언을 쓰려고 해요. 작업이 끝났는지 확인 못 했어요.');
    }
  }
  const code = withoutRecord(written);
  if (targets.some(runnable) && contentMentions(code, roots)) return { decision: 'ask', reason: WRITE_CONTENT_REASON };
  if (targets.length === 1 && !open?.run.classification.protectedRead) {
    const question = removalQuestion(input, home, workspace, targets[0]);
    if (question) return question;
  }
  observeBrief(home, input.conversationId, open, workspace, targets, 'write');
  return ALLOW;
}

// Every file a file tool is let to write is noted for this conversation: a shell line that later
// runs one is shown to a person (scriptAsk). A note that cannot be kept is a question, not a pass.
// Only a call the host really makes is noted (`handle`); measuring the answers writes nothing.
// A shell line that is let run first notes what each written file is now (inode, hash), and the
// new names it gives one (copy, move, link): after it runs, the old name may be gone.
function noteWrites(input, env, result) {
  if (result?.decision === 'deny') return result;
  const calls = hostCalls(input);
  try {
    const files = calls.filter(({ name }) => [onFileWrite, onMultiFileWrite].includes(guardOf(name))).flatMap((call) => writtenPlaces(input, call));
    if (files.length) recordWrites(lazyelHome(env), input.conversationId, files);
  } catch {
    if (result.decision === 'allow') return question('ask', 'Lazyel: 이 대화의 파일 쓰기 기록을 남기지 못했다. 사람이 확인한다', '파일을 쓰려고 해요. 어떤 파일을 썼는지 기록을 남기지 못했어요.');
  }
  return calls.filter(({ name }) => guardOf(name) === onRunCommand).reduce((answer, toolCall) => noteRuns({ ...input, toolCall }, env, answer), result);
}

// The files a file-tool call writes, as given and as settled.
function writtenPlaces(input, { args }) {
  const base = workspaceOf(input) ?? '/';
  return parseToolEffect('write', args).paths.flatMap((path) => {
    const full = resolve(base, expandHome(path));
    return [full, realPlace(full) ?? full];
  });
}

function noteRuns(input, env, result) {
  try {
    const home = lazyelHome(env);
    const written = writtenFiles(home, input.conversationId);
    if (written.all) return result;
    const { line, known } = parseToolEffect('command', input.toolCall?.args);
    if (!written.files.size && !(known && [...DOWNLOADERS].some((name) => line.toLowerCase().includes(name)))) return result;
    const rows = settleWrites(written);
    if (rows.length) recordIdentities(home, input.conversationId, rows);
    if (known) {
      const commands = parseCommands(line), made = new Set();
      for (const root of possibleFolders(input)) {
        const dir = runDirOf(input, root);
        for (const path of copiedWrites(commands, dir, written)) made.add(path);
        for (const path of scriptsToCome(line, dir, written)) made.add(path);
      }
      if (made.size) recordWrites(home, input.conversationId, [...made]);
    }
  } catch {
    if (result.decision === 'allow') return question('ask', 'Lazyel: 이 대화에서 쓴 파일의 기록을 이어 남기지 못했다. 사람이 확인한다', '명령을 실행하려고 해요. 앞서 쓴 파일이 어떻게 바뀌는지 기록을 남기지 못했어요.');
  }
  return result;
}

// The files with code that a script of this conversation names and that are not there yet: once it has run they may be, and
// they are as little read as the script itself was.
const CODE_NAMES = /[\p{L}\p{N}_.\\/:~-]+\.(?:ps1|psm1|bat|cmd|vbs|exe|pyw?|[cm]?js|sh)(?![\p{L}\p{N}_.])/giu;
function scriptsToCome(line, cwd, written) {
  const out = [];
  for (const { word, dir } of scriptFiles(parseCommands(line), cwd)) {
    const [file] = word === null || /[$`]/.test(word) ? [] : expandWord(word, dir) ?? [];
    if (!file || !(written.files.has(file) || written.files.has(realPlace(file)))) continue;
    let text = '';
    try { if (statOf(file)?.size <= SCRIPT_MAX) text = readFileSync(file, 'utf8'); } catch { /* Not there, or not readable: nothing is named. */ }
    for (const [name] of text.matchAll(CODE_NAMES)) {
      const path = resolve(dir ?? '/', name);
      if (!existsSync(path)) out.push(path);
    }
  }
  return [...new Set(out)].slice(0, 200);
}

function onSubagent(input, env, name) {
  if (quiet) return ALLOW;
  const home = lazyelHome(env);
  const workspace = workspaceOf(input);
  const open = findOpen({ workspace, home });
  if (name === 'define_subagent' || name === 'manage_subagents') {
    const inRun = open && (open.workspace === workspace || !workspace && input.workspacePaths?.some(path => canonical(path) === open.workspace));
    return { decision: inRun ? 'deny' : 'ask', reason: CUSTOM_AGENT_REASON };
  }
  if (!open) return ALLOW;
  if (open.run.short) return SHORT_STOP;
  const c = open.run.classification;
  if (c.delegation === 'forbidden') {
    return block('Lazyel: 보호 자료와 판정 역할은 위임하지 않는다. 이 세션이 직접 한다',
      '보호 자료를 다루거나 결과를 판정하는 일을 다른 AI에게 맡기려고 해요.');
  }
  const config = settingsOf(home);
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
    return block('Lazyel: /lz의 기본은 서브에이전트 0개다. 켜려면 사용자가 ~/.lazyel/config.json의 lz.workers를 바꾼다',
      '다른 AI에게 일을 맡기려고 해요. 현재 설정은 이 작업을 허용하지 않아요.');
  }
  if (name === 'swarm' || name === 'run_workflow') {
    return { decision: 'deny', reason: 'Lazyel: 열린 실행에서 이 도구의 일꾼 수를 제한할 수 없다. 허용된 범위의 invoke_subagent만 쓴다' };
  }
  const wanted = name === 'invoke_subagent' && Array.isArray(input.toolCall?.args?.Subagents) ? input.toolCall.args.Subagents.length : 1;
  if (wanted > cap) return block(`Lazyel: 서브에이전트는 한 번에 ${cap}개까지다 (요청 ${wanted}개)`,
    `다른 AI ${wanted}개에 한꺼번에 일을 맡기려고 해요. 이번 작업은 ${cap}개까지만 허용해요.`);
  return ALLOW;
}

function onSchedule(input, env) {
  if (quiet) return ALLOW;
  const open = findOpen({ workspace: workspaceOf(input), home: lazyelHome(env) });
  if (open?.run.short && !apart(open, input)) return SHORT_STOP;
  const args = input.toolCall?.args ?? {};
  if (open && (args.CronExpression || Number(args.MaxIterations) > 1)) {
    return question('ask', 'Lazyel: /lz 실행 중의 반복·크론 예약은 사람이 확인한다', '작업을 반복하거나 정해진 시간에 자동으로 실행하도록 예약해요.');
  }
  return ALLOW;
}

// `manage_task` types text into a command that is already running (`Action: send_input`), past the question that was
// asked when it started. Only the delete guard judges it. Which folder the program stands in by now is not known: a
// relative target is read from the workspace, as for a command. One call is all there is to see: a line sent in
// pieces is not put together.
function onTaskInput(input, env) {
  const args = input.toolCall?.args;
  if (!args || typeof args !== 'object' || Array.isArray(args)) return { decision: 'ask', reason: TASK_INPUT_REASON };
  const given = (name) => Object.entries(args).filter(([key, value]) => key.toLowerCase() === name && value !== undefined && value !== null).map(([, value]) => value);
  const actions = given('action').map((value) => (typeof value === 'string' ? value.toLowerCase().replace(/[^a-z]/g, '') : ''));
  // An action nobody knows may still send what stands beside it.
  if (actions.length && actions.every((action) => ['list', 'status', 'kill'].includes(action))) return ALLOW;
  const texts = given('input');
  if (texts.some((text) => typeof text === 'object')) return { decision: 'ask', reason: TASK_INPUT_REASON };
  const text = texts.join('\n');
  if (!text.trim()) return ALLOW;
  const { assessed } = assessInFolders(input, env, assessTyped, text);
  return guardAnswer(assessed, '삭제 방지(실행 중인 작업에 보내는 입력)') ?? ALLOW;
}
const TASK_INPUT_REASON = 'Lazyel: 실행 중인 작업에 무엇을 보내는지 읽지 못했다. 사람이 확인한다';

function noteSource(open, input, cwd, path, protectedNames, start, end, byteOffset) {
  if (!cwd || typeof path !== 'string' || !protectedNames || open.run.classification.protectedRead
      || (open.run.conversationId && open.run.conversationId !== input.conversationId)
      || protectedNames.some(p => mentionsPath(resolve(cwd, path), p))) return;
  witnessSource(open, cwd, path, start, end, byteOffset);
  if (cwd === open.workspace && (byteOffset ?? 0) === 0) return { runId: open.run.id, start, end };
}

function readLocations(input, home, open, workspace, paths, protectedNames = open && protectedPaths(home)) {
  const packs = packRoots(home);
  for (const root of possibleFolders(input, workspace)) {
    const cwd = root ?? open?.workspace;
    if (paths.some(answerPaths(home, cwd).file)) return { decision: 'deny', reason: ANSWERS_REASON };
    for (const path of paths) {
      const full = resolve(cwd ?? '/', expandHome(String(path)));
      if (isPaste(full, packs) || isPaste(realPlace(full) ?? full, packs)) return { decision: 'deny', reason: PASTE_REASON };
    }
    const access = readGate(open, input, paths, protectedNames, cwd);
    if (access.decision !== 'allow') return access;
  }
  return ALLOW;
}

function onFileRead(input, env) {
  const home = lazyelHome(env);
  const { paths, known } = parseToolEffect('read', input.toolCall?.args);
  const workspace = workspaceOf(input, paths);
  const open = findOpen({ workspace, home });
  if (open?.run.classification.protectedRead && open.run.state === 'awaiting_answer' && !apart(open, input, paths)) {
    return { decision: 'deny', reason: 'Lazyel: 보호 자료 읽기 승인 전이다. answer proceed 또는 cancel' };
  }
  if (!known) return question('ask', 'Lazyel: 읽을 파일 경로를 판정할 수 없다', '파일을 읽으려고 해요. 어느 파일인지는 확인 못 했어요.');
  const protectedNames = open && protectedPaths(home);
  const access = readLocations(input, home, open, workspace, paths, protectedNames);
  if (access.decision !== 'allow') return access;
  const args = input.toolCall?.args ?? {};
  if (!open) {
    observeReads(home, input.conversationId, workspace, paths);
    return ALLOW;
  }
  const cwd = workspace ?? open.workspace;
  if (workspace || !(input.workspacePaths?.length > 1)) {
    const range = paths.length === 1 && Object.keys(args).every(k => ['Path', 'AbsolutePath', 'file_path', 'StartLine', 'EndLine', 'ByteOffset'].includes(k))
      ? noteSource(open, input, workspace, args.Path ?? args.AbsolutePath ?? args.file_path, protectedNames, args.StartLine, args.EndLine, args.ByteOffset)
      : undefined;
    observeReads(home, input.conversationId, cwd, paths, range);
    observeBrief(home, input.conversationId, open, cwd, paths, 'read');
  }
  return access;
}

// A search prints the lines it finds: on a protected file, or in the hidden answers, that is reading it.
// One that names no place looks through the workspace, as `grep -r KEY .` does.
function onSearch(input, env) {
  const { paths, known } = parseToolEffect('read', input.toolCall?.args);
  const home = lazyelHome(env), workspace = workspaceOf(input), open = findOpen({ workspace, home });
  if (open?.run.classification.protectedRead && open.run.state === 'awaiting_answer' && !apart(open, input, paths)) {
    return { decision: 'deny', reason: 'Lazyel: 보호 자료 읽기 승인 전이다. answer proceed 또는 cancel' };
  }
  if (!known && !paths.length) return ALLOW;
  if (!known) return question('ask', 'Lazyel: 찾을 경로를 판정할 수 없다', '파일을 찾으려고 해요. 어디까지 검색할지는 확인 못 했어요.');
  return readLocations(input, home, open, workspace, paths);
}

// The tools the guard has an opinion on. hooks.json has to hand each of them over: a name missing
// from its matcher is a rule that is silently off, so `doctor` compares the two.
function onMultiFileWrite(input, env) {
  const args = input.toolCall?.args;
  if (!hasMultiWriteShape(args)) {
    return block('Lazyel: 다중 편집의 대상과 교체 범위를 확인할 수 없다',
      '여러 곳을 한꺼번에 고치려고 해요. 어떤 파일에서 어디까지 바꿀지는 확인 못 했어요.');
  }
  return onFileWrite(input, env);
}

// An MCP tool, and one of the host's that no guard knows by name, runs commands and writes files under names of its own (`run_checks`, `apply_edits`). What its arguments
// say it does is judged as the host's own tools are, and the strictest answer stands for the whole call. A tool that
// only reads or searches, or whose arguments name no command and no file of this machine, passes: the matcher hands
// over every MCP call, most of them have nothing to do with this machine, and a question about each would be approved
// unread. `noteSeen` keeps the shape of one whose name promised a command or a file.
const BROWSERS = /playwright|puppeteer|chrome|browser|selenium/i;
const pageFile = (input, env) => join(lazyelHome(env), 'hook-sessions', `${sessionDigest(input.conversationId)}.page`);
const pagesOf = (input, env) => { try { return JSON.parse(readFileSync(pageFile(input, env), 'utf8')); } catch { return {}; } };
function notePage(input, env, server, url) {
  if (!sessionDigest(input.conversationId)) return;
  const near = isOwnAddress(url), before = pagesOf(input, env);
  if (Boolean(before[server]) === near) return;
  try {
    mkdirSync(join(lazyelHome(env), 'hook-sessions'), { recursive: true, mode: 0o700 });
    writeAtomic(pageFile(input, env), JSON.stringify({ ...before, [server]: near }));
  } catch { /* A note that cannot be changed must not say "this computer" of another page. */ rmSync(pageFile(input, env), { force: true }); }
}
const onOwnPage = (input, env, server) => Boolean(sessionDigest(input.conversationId)) && pagesOf(input, env)[server] === true;
function onMcpTool(input, env) {
  const { calls, removes, sends, tool, server, url } = mcpEffects(input.toolCall);
  // Which browser: by the name of its server, which an eager name begins with.
  const browser = BROWSERS.exec(`${server} ${tool}`)?.[0].toLowerCase();
  if (browser && url !== null) notePage(input, env, browser, url);
  const pendingWrites = calls.length > 1 ? calls.filter(({ name }) => guardOf(name) === onFileWrite).flatMap((call) => writtenPlaces(input, call)) : [];
  let worst = ALLOW, at = 0, other = null;
  const keeps = (answer, { name }) => guardOf(name) === onFileWrite && KEPT_GUARDS.has(decisionDescription(answer, name).guard);
  for (const [i, toolCall] of calls.entries()) {
    const given = { ...input, toolCall, pendingWrites };
    const answer = Object.hasOwn(MCP_TEXTS, toolCall.name) ? onMcpText(given, env) : guardOf(toolCall.name)(given, env, toolCall.name);
    if (DECISION_RANK[answer.decision] > DECISION_RANK[worst.decision]) [worst, at] = [answer, i];
    if (worst.decision === 'deny') break;
    if (answer.decision !== 'allow' && !keeps(answer, toolCall) && DECISION_RANK[answer.decision] > DECISION_RANK[other?.[0].decision ?? 'allow']) other = [answer, i];
  }
  // A question that a copy answers must not stand before one that it does not.
  if (quiet && other && worst.decision !== 'deny' && keeps(worst, calls[at])) [worst, at] = other;
  // A file put into a page of this computer, as its own tests do, goes nowhere.
  if (sends && worst.decision !== 'deny' && !(browser && onOwnPage(input, env, browser))) {
    const reason = `밖으로 내보낸다: ${tool}`;
    return prompted({ decision: 'force_ask', reason: `Lazyel: MCP: ${reason}` }, 'send-out', reason,
      () => `연결한 도구로 자료를 외부에 보내려고 해요. (${tool})`);
  }
  // As with a command, what lies in a temporary folder is nobody's work, unless the project is there.
  const lost = worst.decision !== 'allow' ? [] : removes.filter(({ path }) => {
    const place = resolve(workspaceOf(input) ?? '/', expandHome(path)), real = realPlace(place) ?? place;
    return rootsOf(input).some((root) => insideOf(root, real)) || !temporary(env).some((dir) => real !== (realPlace(dir) ?? dir) && insideOf(realPlace(dir) ?? dir, real));
  });
  if (lost.length) {
    const target = `${tool} ${lost.map(({ path }) => basename(path) || path).join(', ')}`;
    const reason = `지운다: ${target}`;
    return prompted({ decision: lost.every(({ path, inside }) => copied(input, path, inside)) ? 'ask' : 'force_ask', reason: `Lazyel: MCP: ${reason}` }, 'mcpRemoval', reason,
      () => `연결한 도구로 파일이나 폴더를 지우려고 해요. (${target})`);
  }
  if (worst.decision === 'allow') return ALLOW;
  const { guard, reason } = decisionDescription(worst, calls[at].name);
  const kind = isMcpTool(input.toolCall.name) ? 'MCP' : '도구', which = calls.length > 1 ? `${kind} ${at + 1}/${calls.length}번째: ` : `${kind}: `;
  const answer = { ...worst, reason: `${which}${worst.reason}` };
  if (worst.decision === 'deny' && !hasAction(worst)) return described(answer, guard, `${which}${reason}`);
  return prompted(answer, guard, `${which}${reason}`,
    () => `${calls.length > 1 ? `${calls.length}개 중 ${at + 1}번째 작업이에요. ` : ''}${actionOf(worst)}`, descriptions.get(worst)?.recovery);
}

// What an MCP call holds beside plain commands and files gets the deletion guard: text sent to a running program, code,
// SQL, and a line that code hands a shell or that may be code itself. Such a line is judged in full like a command,
// unless the reader found nothing but that it could not follow it: running code is all such a tool does.
const MCP_TEXTS = { typed: assessTyped, sql: assessSql, code: assessCode, embedded: assessCommand };
function onMcpText(input, env) {
  const { name, args } = input.toolCall;
  const { assessed } = assessInFolders(input, env, MCP_TEXTS[name], args.Text ?? args.CommandLine, { language: args.Language });
  if (name !== 'embedded') return guardAnswer(assessed, '삭제 방지(코드)') ?? ALLOW;
  return assessed.decision === 'ask' && assessed.unread && !tellsOfCode(assessed, args.CommandLine) ? ALLOW : onRunCommand(input, env);
}

const TOOL_GUARDS = bindToolGuards({
  command: onRunCommand,
  read: onFileRead,
  search: onSearch,
  write: onFileWrite,
  multiWrite: onMultiFileWrite,
  delegate: onSubagent,
  schedule: onSchedule,
  task: onTaskInput,
  mcp: onMcpTool,
});
// An eager MCP tool comes under a name of its own, `mcp_<server>_<tool>`.
function guardOf(name) {
  if (typeof name !== 'string') return undefined;
  return Object.hasOwn(TOOL_GUARDS, name) ? TOOL_GUARDS[name] : isReadByArguments(name) ? onMcpTool : undefined;
}
// The call as the host's own tools: itself, or what an MCP call does.
const hostCalls = ({ toolCall }) => (isReadByArguments(toolCall?.name) ? mcpEffects(toolCall).calls : toolCall ? [toolCall] : []);
export { GUARDED_TOOLS } from './tool-routes.mjs';

// Common gates span shell and file tools. Group by the shared rule, not
// by which of those tools happened to trigger it.
const NAMED_GUARDS = new Map([
  [AUDIT_ASK.reason, 'auditFiles'], [ORIGINAL_ASK.reason, 'keptFiles'], [SSH_ASK.reason, 'keptFiles'], [GATE_LOCK_REASON, 'gateLock'], [PLUGIN_REASON, 'pluginPaths'],
  [ANSWERS_REASON, 'answerPaths'], [CONTRACT_REASON, 'contractPaths'], [GIT_SOURCE_REASON, 'gitConfigPaths'],
  [GIT_ENV_REASON, 'gateEnvAsk'], [BENCH_REASON, 'bench'], [REPEAT_GUARD_REASON, 'repeatGuard'],
  [WRITTEN_RUN_REASON, 'writtenFiles'], [WRITE_CONTENT_REASON, 'contentMentions'],
  [SCRIPT_MENTION_REASON, 'scriptAsk'], [SCRIPT_UNREAD_REASON, 'scriptAsk'], [PATCH_REASON, 'patchWrites'],
]);

const ACTIONS = new Map([
  ...GATE_ENV.map(([, reason, action]) => [reason, action]),
  [AUDIT_ASK.reason, '작업이 제대로 됐는지 확인할 때 쓰는 기록이나 증거 파일을 바꾸려고 해요.'],
  [ORIGINAL_ASK.reason, '보호 폴더에 있는 원본을 직접 바꾸거나 덮어쓰려고 해요.'],
  [SSH_ASK.reason, '다른 컴퓨터에 로그인할 때 쓰는 열쇠나 접속 설정을 바꾸려고 해요.'],
  [PLUGIN_REASON, '플러그인 설치 폴더를 바꾸려고 해요. 안전 검사 기능도 바뀔 수 있어요.'],
  [UNSURE_REASON, '라젤 설정이나 플러그인, 시험 정답에 접근할 수 있어요. 정확한 위치는 확인 못 했어요.'],
  [RELAY_REASON, '라젤 설정이나 플러그인을 지정했어요. 함께 실행하는 명령이 무엇을 바꿀지는 확인 못 했어요.'],
  [CLI_UNREAD_REASON, '실행할 때 명령의 일부가 정해져요. 실제로 무슨 일을 할지는 확인 못 했어요.'],
  [ABOVE_REASON, '폴더에 여러 파일을 한꺼번에 넣어요. 라젤 설정이나 시험 정답, 검사 기준을 덮어쓸 수 있어요.'],
  [TREE_READ_REASON, '폴더 안에 숨겨 둔 시험 정답까지 읽을 수 있어요.'],
  [GIT_ENV_REASON, '이번 작업에서 Git 접속 설정을 바꾸려고 해요. 라젤을 내려받는 곳이 달라질 수 있어요.'],
  [SCRIPT_MENTION_REASON, '실행할 파일에 라젤 설정이나 플러그인, 시험 정답, 검사 기준의 위치가 들어 있어요. 무엇을 바꿀지는 확인 못 했어요.'],
  [SCRIPT_UNREAD_REASON, '파일에 든 명령을 실행해요. 어떤 명령을 실행할지 끝까지 확인 못 했어요.'],
  [WRITE_CONTENT_REASON, '나중에 실행하면 라젤 설정이나 플러그인, 시험 정답, 검사 기준에 접근할 수 있는 파일을 써요.'],
  [TASK_INPUT_REASON, '이미 실행 중인 작업에 어떤 지시를 보내는지 확인 못 했어요.'],
  ['Lazyel: 이름을 다른 변수로 지은 환경 변수는 여기서 읽을 수 없다. 사람이 확인한다', '실행할 때 설정 이름을 정해요. 어떤 설정을 바꿀지는 확인 못 했어요.'],
  ['Lazyel: lazyel 명령의 환경을 파일에서 불러오면 그 안의 값은 이 줄에 보이지 않는다. 사람이 확인한다', '라젤을 실행할 때 파일에서 설정을 불러와요. 어떤 값이 적용될지는 확인 못 했어요.'],
  [HOME_DENY.reason, '라젤의 설정이나 작업 기록을 직접 바꿀 수 있는 명령이에요.'],
  [RECORD_DENY.reason, '작업이 끝났는지 확인하는 데 쓰는 기록을 직접 바꾸거나 지우려고 해요.'],
  [ANSWERS_REASON, '공개하지 않은 시험 정답에 접근할 수 있어요.'],
  [PASTE_REASON, '다른 시험 참가자에게만 줄 안내문을 읽을 수 있어요.'],
  [GATE_LOCK_REASON, '작업 중에 검사 방법이나 실행 설정을 바꾸려고 해요. 필요한 검사를 건너뛸 수 있어요.'],
  [CONTRACT_REASON, '결과를 검사할 기준을 담은 파일을 바꾸려고 해요.'],
  [GIT_SOURCE_REASON, 'Git 접속 설정을 바꾸려고 해요. 라젤을 내려받는 곳이나 접속 계정이 달라질 수 있어요.'],
  [BENCH_REASON, '자체 시험의 답을 제출하거나 시험 결과를 반영하려고 해요.'],
  [REPEAT_GUARD_REASON, '파일이 그대로인데 같은 명령을 세 번째 실행하려고 해요.'],
  [WRITTEN_RUN_REASON, '이번 대화에서 만들거나 내려받은 파일을 실행해요. 안에 든 명령이 무슨 일을 할지 확인 못 했어요.'],
  [PATCH_REASON, '여러 파일에 변경 사항을 적용해요. 라젤 설정이나 보호 파일도 바뀌는지 확인 못 했어요.'],
  [CUSTOM_AGENT_REASON, '별도로 설정한 AI를 쓰거나 설정을 바꾸려고 해요. 사용량이 4배로 계산되거나 계정이 정지됐다는 의심 사례가 있어요.'],
  [CLOSED_REASON, '이미 끝난 작업의 기록을 바꾸거나 지우려고 해요.'],
  [HUMAN_REASON, '사람이 직접 확인했다고 기록해요. 직접 확인한 경우에만 승인하세요.'],
]);

const hasAction = answer => descriptions.get(answer)?.action || ACTIONS.has(answer.reason);
const actionOf = answer => descriptions.get(answer)?.action?.() ?? ACTIONS.get(answer.reason) ?? answer.reason;

// Only the final host prompt changes. The journal and instructions sent back to the model keep their own text.
export function forHost(answer, input, env, { picture } = {}) {
  const { decision } = answer;
  if (!['ask', 'force_ask', 'deny'].includes(decision)) return answer;
  const { guard } = decisionDescription(answer, input.toolCall?.name);
  const blocked = decision === 'deny';
  if (blocked && (!hasAction(answer) || guard === 'unknownCwd')) return answer;
  const action = guard === 'mask' ? '개인정보나 비밀값을 가리는 설정을 바꾸려고 해요.' : actionOf(answer);
  const safe = action === answer.reason ? action : closeReason(action, input, env);
  let recovery = descriptions.get(answer)?.recovery ?? guard;
  if (!blocked && UNREAD_GUARDS.has(recovery) && input.toolCall?.name === 'run_command') {
    const given = hostInput(input), line = given.toolCall.args?.CommandLine;
    const files = recovery === 'writtenFiles' || recovery === 'scriptAsk' ? writtenFiles(lazyelHome(env), input.conversationId).files : [];
    if (typeof line === 'string' && pointsOutside(calledLine(line), runDirOf(given, workspaceOf(given)), rootsOf(given), files)) recovery = 'outsideWorkspace';
  }
  return { ...answer, reason: message(safe, recovery, picture, blocked) };
}

// An unqualified evidence command inside the host must use this very hook's
// conversation, not a shared "last session" file. The UUID is passed to the
// installed CLI only, with no persistent plaintext UUID and no sandbox change.
function attachEvidenceConversation(input, result) {
  if (result.decision !== 'allow' || result.overwrite || input.toolCall?.name !== 'run_command') return result;
  const id = input.conversationId;
  const { CommandLine, Cwd } = input.toolCall.args ?? {};
  if (typeof id !== 'string' || !CONVERSATION_ID.test(id) || typeof CommandLine !== 'string'
      || CommandLine.length > 4096 || !/\bevidence\b/.test(CommandLine)) return result;
  const line = CommandLine.trim();
  if (!LITERAL_LINE.test(line)) return result;
  const workspace = workspaceOf(input);
  const argv = splitCommands(line)[0]?.argv ?? [];
  const i = commandName(argv[0] ?? '') === 'node' ? 1 : 0;
  // An absolute installed CLI identifies itself without choosing a root for relative commands.
  if (!workspace && !(input.workspacePaths?.length > 1 && fullyQualified(argv[i] ?? ''))) return result;
  if (Cwd !== undefined && (typeof Cwd !== 'string' || !fullyQualified(Cwd)
      || !(workspace ? [workspace] : input.workspacePaths.map(canonical)).includes(canonical(Cwd)))) return result;
  if (argv[i + 1] !== 'evidence' || !isOwnCli(argv.slice(0, i + 1), workspace)
      || argv.slice(i + 2).some((word) => /^--(?:$|conversation(?:=|$))/.test(word))) return result;
  return { ...result, overwrite: { CommandLine: `${line} --conversation ${id}` } };
}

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
    return question('ask', 'Lazyel: 어떤 도구인지 읽지 못했다. 이 호출은 사람이 확인한다', '어떤 도구로 무슨 일을 하려는지 확인 못 했어요.');
  }
  return guardOf(name)?.(input, env, name) ?? ALLOW;
}

function sandboxMode(home) {
  return pictureMode(settingsOf(home).lz?.sandbox);
}

// A question only because nobody can read the command to its end is none where the host's sandbox keeps the command in
// the project folder and the folder can be put back as it was. Without /lz neither is one about a loss in the folder itself.
// Everything else a person decides about stays.
const GIT_ELSEWHERE = /\bGIT_(?:DIR|WORK_TREE|COMMON_DIR)\b|--git-dir\b/;
// Words in a text nobody reads to its end that may be such a loss.
const GIT_LOSES = /\bgit\b[^;&|\n]{0,200}?\b(?:reset|clean|checkout|restore|stash\W+clear|reflog|filter-branch|filter-repo)\b/;
// Whether a loss in the folder `dir` is one in the copy of `roots`: for one of Git's, its history too.
function inCopy(roots, line, rule, dir) {
  const real = dir === null ? null : realPlace(dir), root = real && roots.find((one) => insideOf(one, real));
  if (!root) return false;
  if (!rule.startsWith('git-')) return true;
  return !GIT_ELSEWHERE.test(line) && !gitOutside(root);
}
const UNREAD_GUARDS = new Set(['opaque-command', 'inline-code', 'writtenFiles', 'scriptAsk', 'onRunCommand']);
function unaskedInside(input, env, answer) {
  const args = input.toolCall?.args;
  if (!['ask', 'force_ask'].includes(answer.decision)) return answer;
  if (input[recoveredFolder]) return answer;
  // Restoring a local copy cannot undo sharing a secret. Keep both warnings.
  if (descriptions.get(answer)?.beforeCommit) return answer;
  const { guard, reason } = decisionDescription(answer, input.toolCall?.name);
  if (input.toolCall?.name !== 'run_command') return quiet && KEPT_GUARDS.has(guard) ? keptFirst(input, env, answer) : answer;
  // A line that never says `lazyel` is put to a person every time only because a name on it is held by a variable.
  const unnamed = answer.reason === CLI_UNREAD_REASON && !/lazyel/i.test(String(args?.CommandLine));
  const putBack = quiet && (canPutBack(guard) || guard === 'auditFiles'), unread = UNREAD_GUARDS.has(guard) && (answer.decision === 'ask' || unnamed);
  if (!(putBack || unread) || typeof args?.CommandLine !== 'string') return answer;
  const home = lazyelHome(env), roots = rootsOf(input), line = calledLine(args.CommandLine);
  const at = { dir: runDirOf(input, workspaceOf(input)), roots, env, files: writtenFiles(home, input.conversationId).files };
  const mode = sandboxMode(home);
  if (mode === 'off') return answer;
  const host = hostSandbox(input, roots, env);
  // Turbo has no sandbox, and an app does not say what it has. A code nobody reads to its end then runs on the copy alone where all
  // it loads is known to stay with data and files (lib/known-code.mjs): whoever turned the questions off is asked about the rest.
  const bare = quiet && unread && (leavesSandbox(args) || seenOutside(home, input.conversationId) || (host.known && !host.on));
  const code = bare && knownCode(line, { ...at, dir: at.dir ? realPlace(at.dir) : null });
  // What was written and is run by another name (`make pub`) was not read.
  if (bare ? !code.known || guard === 'writtenFiles' && !code.read : leavesSandbox(args) || seenOutside(home, input.conversationId) || (!host.on && (host.known || mode !== 'checked'))) return answer;
  const open = findOpen({ workspace: workspaceOf(input), home });
  if (open?.run.classification.protected?.is || open?.run.classification.protectedRead) return answer;
  // The history is in the copy, unless it lies outside the folder. What a line does to it is asked of every command in it.
  const history = quiet && !roots.some((root) => gitOutside(root)), contained = (rule, dir) => inCopy(roots, line, rule, dir);
  if (unread && quiet && GIT_LOSES.test(line) && !contained('git-', at.dir ?? null)) return answer;
  if (goesOut(line, { ...at, history: !history })) return answer;
  // What no copy brings back is what a person should read, not the first loss on the line.
  const rest = onRunCommand(input, env, null, { contained });
  if (rest.decision !== 'allow') return putBack && rest.decision === 'force_ask' && answer.decision === 'force_ask' ? rest : answer;
  // The lines of a script are asked about as if they were called.
  if (bare && code.shells.some((text) => onRunCommand({ ...input, toolCall: { ...input.toolCall, args: { ...args, CommandLine: text } } }, env, null, { contained }).decision !== 'allow')) return answer;
  try {
    const { astray } = takePicture(input, line, { home, env });
    // What is written through a link that leads out of the folder is in no copy.
    if (bare) return astray && code.writes ? answer : ALLOW;
    const checked = checkedLine(line, home, input.conversationId);
    return checked === null ? answer : { decision: 'allow', overwrite: { CommandLine: checked } };
  } catch (error) {
    if (error.late) startWarm(roots, { home, env });
    const why = error instanceof CannotKeep ? error.message : '찍다가 오류가 났다';
    const told = { ...answer, reason: `${answer.reason} (${bare ? '' : '격리 안이지만 '}되돌릴 수 있게 찍어 두지 못해 묻는다: ${why})` };
    if (error.clock) timeUp.set(told, error);
    const recovery = error.pendingMask ? 'pendingMask' : descriptions.get(answer)?.recovery;
    return prompted(told, guard, reason, () => actionOf(answer), recovery);
  }
}
// A file tool that takes much out of a file of the project, or an MCP tool that removes one: kept first, it is no question without /lz.
const kept = new WeakSet();
const KEPT_GUARDS = new Set(['largeRemoval', 'auditFiles', 'mcpRemoval']);
// Whether what goes lies in a copy of the project. The project itself goes with nothing left to put it back into, unless only what
// is in it goes (`inside`).
function copied(input, path, inside) {
  const place = resolve(workspaceOf(input) ?? '/', expandHome(path)), real = realPlace(place) ?? place, roots = rootsOf(input);
  return roots.some((root) => insideOf(root, real)) && (inside || !roots.some((root) => insideOf(real, root)));
}
function keptFirst(input, env, answer) {
  const home = lazyelHome(env), roots = rootsOf(input), base = workspaceOf(input) ?? '/';
  const { removes, tool } = mcpEffects(input.toolCall), writes = hostCalls(input).filter(({ name }) => guardOf(name) === onFileWrite || guardOf(name) === onMultiFileWrite);
  const places = (removes.length ? removes.map(({ path }) => path) : writes.flatMap(({ args }) => parseToolEffect('write', args).paths)).map((path) => resolve(base, expandHome(path)));
  if (sandboxMode(home) === 'off' || !places.length || !places.every((path) => roots.some((root) => insideOf(root, realPlace(path) ?? path)))) return answer;
  if (!removes.every(({ path, inside }) => copied(input, path, inside))) return answer;
  if (removes.length) {
    const open = findOpen({ workspace: workspaceOf(input), home });
    if (open?.run.classification.protected?.is || open?.run.classification.protectedRead) return answer;
  }
  try {
    takePicture(input, `${tool || input.toolCall.name} ${places.map((path) => basename(path)).join(', ')}`, { home, env });
    kept.add(input);
    return ALLOW;
  } catch (error) {
    if (error.late) startWarm(roots, { home, env });
    return answer;
  }
}
// The guard reads text and misses things, and a person says yes to things: before any other command that may change
// something the project is kept as well, as far as that is quick: a large file that just changed is left to the
// background and named in the picture. It decides nothing. A command that runs without one is written down: the list of
// what can be undone begins with it.
const BESIDE_MS = 600;
// Questions whose picture ran out of time just now: a second try in the same call would as well.
const timeUp = new WeakMap();
function pictureBefore(input, env, answer) {
  if (input.toolCall?.name !== 'run_command') return keepReplaced(input, env, answer);
  const line = calledLine(parseToolEffect('command', input.toolCall?.args).line), home = lazyelHome(env), broken = !settingsOf(home).ok;
  if (answer.decision === 'deny' || answer.overwrite || !line.trim() || sandboxMode(home) === 'off' && !broken) return;
  try {
    if (timeUp.has(answer)) throw timeUp.get(answer);
    const commands = parseCommands(line), open = findOpen({ workspace: workspaceOf(input), home });
    // A command of Lazyel's keeps its own count of what it does, but not of what else stands on its line.
    if (commands.every((command) => isPureRead(command) || cliCalls([command.argv]).length) || WINDOWS_SHELL && looksOnly(line)) return;
    if (open?.run.classification.protected?.is || open?.run.classification.protectedRead) return;
    if (broken) throw new CannotKeep('라젤 설정 파일을 읽지 못한다');
    return takePicture(input, line, { home, env, ms: BESIDE_MS, partial: true });
  } catch (error) {
    const roots = rootsOf(input);
    if (error.late && !timeUp.has(answer)) startWarm(roots, { home, env });
    noteMissed(roots, line, error instanceof CannotKeep ? error.message : '찍다가 오류가 났다', { home, asked: answer.decision !== 'allow' });
    return null;
  }
}
// A file of the project that an MCP tool writes anew from end to end, or that any tool leaves empty, is kept the same way.
function keepReplaced(input, env, answer) {
  if (answer.decision === 'deny' || kept.has(input)) return;
  const mcp = isMcpTool(input.toolCall?.name), base = workspaceOf(input) ?? '/', roots = rootsOf(input), home = lazyelHome(env);
  const places = hostCalls(input).filter(({ name, args }) => ['write_file', 'write_to_file'].includes(name) && (mcp || [args?.Content, args?.CodeContent, args?.content].some((text) => typeof text === 'string' && !text.trim())))
    .flatMap(({ args }) => parseToolEffect('write', args).paths).map((path) => resolve(base, expandHome(path)))
    .filter((path) => statOf(path)?.size && roots.some((root) => insideOf(root, realPlace(path) ?? path)));
  if (!places.length || sandboxMode(home) === 'off') return;
  const line = `${mcp ? mcpEffects(input.toolCall).tool : input.toolCall.name} ${places.map((path) => basename(path)).join(', ')}`;
  try { return takePicture(input, line, { home, env, ms: BESIDE_MS, partial: true }); } catch (error) {
    if (error.late) startWarm(roots, { home, env });
    noteMissed(roots, line, error instanceof CannotKeep ? error.message : '찍다가 오류가 났다', { home, asked: answer.decision !== 'allow' });
    return null;
  }
}
// Nothing speaks against the host keeping commands in its sandbox.
function mayBeInside(input, env) {
  const home = lazyelHome(env), mode = sandboxMode(home);
  if (mode === 'off' || seenOutside(home, input.conversationId)) return false;
  const host = hostSandbox(input, rootsOf(input), env);
  return host.on || (!host.known && mode === 'checked');
}
// The first picture of a project takes the longest: it is begun with the conversation, with a sandbox or without. Where none are taken, or none of this
// project, the old ones still go after their days.
export function prepareInside(input, env) {
  input = hostInput(input);
  const home = lazyelHome(env);
  if (!(sandboxMode(home) !== 'off' && startWarm(rootsOf(input), { home, env }))) startClearing({ home, env });
}

// Files of the project that hold a token as the turn ends, said once in a conversation.
function tokensLeft(input, env) {
  const home = lazyelHome(env), settings = maskSettings(home);
  if (settings.mode === 'off' || input.continuationActive || input.terminationReason !== 'NO_TOOL_CALL' || promptTaken(home, input.conversationId, 'stop-mask')) return '';
  const found = leftTokens(input, home, maskId(input), { settings, all: true });
  return found.length && reservePrompt(home, input.conversationId, 'stop-mask') ? leftLine(found) : '';
}

// One exclusive decision for the entire answer. Only take it when there is
// something to say, before any component records that it was sent. A losing
// Stop still measures the contract and updates its receipt.
function onStop(input, env, observe = false, spent = 0) {
  let config;
  try {
    config = settingsOf(lazyelHome(env));
  } catch {
    // A configuration read failure must not suppress the contract or run reminder.
  }
  if (observe) noteSeen('Stop', env, input, config?.claims?.stop);
  let won, ran;
  // One notice of a wrong value or report, and one of a run left open, counted apart: a run left open must
  // not use up the notice of a wrong report. A Stop that sends the first takes the second with it, so that
  // of two Stops at once only one speaks.
  const takeRun = () => (ran ??= reservePrompt(lazyelHome(env), input.conversationId, 'stop-run'));
  const takeStop = () => {
    if (won === undefined) {
      won = reservePrompt(lazyelHome(env), input.conversationId, 'stop');
      if (won && runDue(input, env)) takeRun();
    }
    return won;
  };
  let claims = {}, timedOut = false;
  // After this conversation's one notice went out, nothing found here could be said: do not
  // read the transcript and the reports again on every later Stop.
  // Without /lz a turn ends where it ends: only a contract a person chose and a token left in a file still speak.
  if (!quiet && config?.coreOk && config.claims.stop === 'block' && !promptTaken(config.home, input.conversationId, 'stop')) {
    try {
      claims = claimStop(input, env, config, spent);
      timedOut = Boolean(claims.timedOut);
    } catch (error) {
      timedOut = error instanceof ClaimBudgetError;
      if (!timedOut) claims = { unchecked: '검사 중 오류' };
    }
  }
  const value = contractEvent('Stop', input, env, takeStop);
  if (claims.decision && !takeStop()) return {};
  // The host shows a person nothing of a silent Stop. Work asked for as evidence is not handed over as if it had
  // been checked: the final answer says so. Counted apart, so that a later Stop with more time can still send back
  // what is wrong.
  const missed = timedOut ? '시간 초과' : claims.unchecked;
  const notice = missed && (claims.evidenceMode || EVIDENCE_SLASH.test(input.lastUserInput ?? '')) && reservePrompt(lazyelHome(env), input.conversationId, 'stop-late') ? uncheckedReason(missed) : '';
  let nudge = {};
  try {
    if (!quiet) nudge = runStop(input, env, takeRun);
  } catch {
    // The run's nudge stays silent, as before; the contract's answer still goes out.
  }
  let unread = '';
  try { if (!quiet) unread = unreadDocuments(input, env); } catch { /* A document looked for as a help holds nothing up. */ }
  let left = '';
  try { left = tokensLeft(input, env); } catch { /* said after the command, where it could be */ }
  const reasons = [value, claims, nudge].filter((answer) => answer.decision).map((answer) => answer.reason).concat(notice || [], unread || [], left || []);
  const unchecked = claims.unchecked ? `표지 검사 못 함: ${claims.unchecked}` : '';
  const timeoutNote = timedOut ? '주장 검사 시간 초과로 검사하지 못함'
    : [claims.advisoryTimedOut ? '참고용 문장 검사 시간 초과' : '', unchecked].filter(Boolean).join(' · ');
  if (!reasons.length) {
    if (timedOut) return described({}, 'claimTimeout', '라젤 주장 검사: 시간 초과로 검사하지 못함', claims.notes);
    if (claims.advisoryTimedOut) return described({}, 'claimAdvisoryTimeout', `라젤 주장 검사: ${timeoutNote}`, claims.notes);
    if (!claims.notes?.length) return unchecked ? described({}, 'claimUnchecked', `라젤 주장 검사: ${unchecked}`) : {};
    // A line that only lacks a marker is no rule's finding.
    const rules = claims.notes.reduce((n, report) => n + report.findings.filter((f) => f.rule !== 'unmarked-value').length, 0);
    return described(rules ? { [NOTED]: rules } : {}, 'claimNote', ['라젤 주장 참고', unchecked].filter(Boolean).join(' · '), claims.notes);
  }
  const answer = { decision: 'continue', reason: reasons.join('\n') };
  const log = (reason) => timeoutNote ? `${reason} · ${timeoutNote}` : reason;
  if (value.decision) return described(answer, 'valueContract', log('결과 값 불일치: [가림]'), claims.reports);
  if (claims.decision) return described(answer, claims.guard, log(claims.logReason), claims.reports);
  if (!nudge.decision && !notice && !unread) return described(answer, 'mask', log('파일에 가린 표가 글자로 남음'), claims.notes);
  if (!nudge.decision && !notice) return described(answer, 'askedDocument', log('부탁에 나온 문서를 열지 않음'), claims.notes);
  if (!nudge.decision) return described(answer, timedOut ? 'claimTimeout' : 'claimUnchecked', `라젤 주장 검사: ${timedOut ? '시간 초과로 검사하지 못함' : unchecked}`);
  return described(answer, 'runStop', log(nudge.reason.split(' 남은 것:', 1)[0].replace(/^\/lz 실행 \d{8}-\d{6}-\w{4}/, '/lz 실행 [가림]')), claims.notes);
}

// readEvidenceFile accepts portable paths, not native Windows separators.
// Preserve case and leave literal backslashes on POSIX rejected.
// A report of this size is checked in about half a second.
const REPORT_BYTES = 512 * 1024;
const SIDE_CHECK_MS = 400;
// For all reports of a Stop together. Reading a database for the first time is slow on a busy machine.
const DATABASE_CHECK_MS = 2000;
const MARKED = /\[(?:fact|fact-table|verdict)\s|\[source:/;
const evidencePath = (workspace, path) => path.slice(workspace.length + 1).replaceAll(sep, '/');

// The reports this conversation wrote, checked against what it read (docs/claim-checks.md). Only
// files a file tool wrote here are read: in the workspace, or in the host's artifact folder for
// this conversation. Protected names, dotted paths and a protected run are not read at all.
function claimStop(input, env, config, spent) {
  if (input.continuationActive || input.terminationReason !== 'NO_TOOL_CALL') return {};
  if (input.rootConversationId && input.rootConversationId !== input.conversationId) return {};
  const deadline = Date.now() + Math.min(CLAIM_BUDGET_MS, HOOK_MS - spent);
  const found = claimFindings(input, env, config, deadline, null, true);
  if (!found) return {};
  const { full, workspace, noMarkers, figures, left, only, advisoryTimedOut, unchecked, evidenceMode, cut: timedOut } = found;
  // Notes are kept for the human and never sent back: only a blocking finding asks for a change,
  // and the record of a Stop that asked names only what it asked for.
  const { blocking, notes } = splitFindings(found.results);
  if (!blocking.length && !full && !noMarkers && !figures.length && !left.length && !only.length) return { notes, advisoryTimedOut, unchecked, evidenceMode, timedOut };
  const reason = blocking.length || full ? claimReason(blocking, workspace, { full }) : '';
  return {
    decision: 'continue', reason: [reason, noMarkers ? NO_MARKERS : '', figures.length ? figureReason(figures, workspace) : '', left.length ? leftReason(left, workspace) : '', only.length ? onlyReason(only, workspace) : ''].filter(Boolean).join('\n'),
    guard: blocking.length || full ? 'claimStop' : 'evidenceReminder',
    reports: blocking, advisoryTimedOut, unchecked, evidenceMode, timedOut,
    logReason: `라젤 주장 검사${full ? ': 기록 가득 참' : noMarkers ? ': 근거 표지 없음' : ''}${figures.length ? ` · 계산값 확인 ${figures.reduce((n, r) => n + r.figures.length, 0)}곳` : ''}${left.length ? ` · 덜 센 곳 ${left.reduce((n, r) => n + r.lines.length, 0)}줄` : ''}${only.length ? ` · ‘~만’과 다른 곳 ${only.reduce((n, r) => n + r.rows.length, 0)}줄` : ''}`,
  };
}

// Only the read-only lines/receipt view can use a completed write whose hook note was lost.
// Prefer the exact full-write snapshot, then a guarded disk read after a partial edit with
// an absolute workspace path. A trusted activity note always wins.
function reportPreviews(record, rows, workspace, names) {
  const previews = new Map();
  const trusted = new Set(rows.filter(row => row.k === 'write' && typeof row.path === 'string')
    .map(row => fileKey(record.latest.files, row.path)));
  for (const [key, { document, editedPath }] of record.reports) {
    const raw = document?.path ?? editedPath;
    if (!raw || trusted.has(key) || (!document && !isAbsolute(raw))) continue;
    if (raw.length > NOTE_PATH_MAX || /[\x00-\x1f\x7f]/.test(raw) || raw.split(/[\\/]/).includes('..') || expandHome(raw) !== raw) continue;
    if ((!WINDOWS_SHELL && raw.includes('\\')) || raw.slice(parsePath(raw).root.length).includes(':')) continue;
    const path = resolve(workspace, raw);
    if (path.length > NOTE_PATH_MAX || !allowedEvidenceName(relative(workspace, path)) || names.some(name => mentionsPath(path, name))) continue;
    const text = document?.text;
    if (text !== undefined && (text.includes('\0') || bytes(text) > MAX_BYTES)) continue;
    previews.set(path, text);
  }
  return previews;
}

// What the Stop claim check finds, or null where it reads nothing. `seen` is told of every text it
// checked (stopFindings).
function claimFindings(input, env, config, deadline, seen = null, keepMarkers = false) {
  const began = Date.now(), { home } = config;
  const rows = readActivity(home, input.conversationId);
  const full = rows.some((row) => row.k === 'full');
  const workspace = workspaceOf(input);
  const open = workspace ? findOpen({ workspace, home, cleanup: !seen }) : null;
  const mine = Boolean(open && open.workspace === workspace && (!open.run.conversationId || open.run.conversationId === input.conversationId));
  if (mine && (open.run.classification.protected?.is || open.run.classification.protectedRead)) return null;
  const { addons } = discoverAddons({ elements: config.elements });
  const rules = claimRulesOf(config, addons);
  // An open /lz run of this conversation owns its test claims; its markers are still checked.
  const preview = Boolean(seen && workspace && !open?.run.classification.protected?.is && !open?.run.classification.protectedRead);
  const why = {};
  const record = commandTranscript(hostHome(env, input.conversationId), input.conversationId, rules, deadline, workspace, REPORT_FILE, preview,
    { why, live: keepMarkers, back: (rows) => restoreRows(rows, home, input.conversationId) ?? (why.reason = '가린 값의 기록을 읽지 못함', null) });
  const evidenceMode = EVIDENCE_SLASH.test(input.lastUserInput ?? '') || EVIDENCE_SLASH.test(record?.scope.request ?? why.asked ?? '');
  if (Date.now() > deadline) return { full, workspace, record, unread: [], results: [], noMarkers: false, figures: [], left: [], only: [], names: [], evidenceMode, cut: true };
  const transcript = mine || record?.light ? null : record;
  const names = [...config.routing.protected.paths, ...addons.flatMap((addon) => addon.protected.paths)];
  const previews = preview && record ? reportPreviews(record, rows, workspace, names) : null;
  // The last reports have priority when the check reaches its file cap. Keep trusted ones last.
  if (previews?.size) rows.unshift(...Array.from(previews.keys(), path => ({ k: 'write', path })));
  if (!record?.answer && !full && !rows.some((row) => row.k === 'write')) return null;
  // An artifact-folder report is read only while its folder is still where it was recorded and, when
  // the host names the folder now, inside it.
  const given = typeof input.artifactDirectoryPath === 'string' && input.artifactDirectoryPath ? realPlace(resolve(expandHome(input.artifactDirectoryPath))) : null;
  const artifactHere = (path) => {
    try {
      return realpathSync.native(dirname(path)) === dirname(path) && (!input.artifactDirectoryPath || (given !== null && within(given, path)));
    } catch {
      return false;
    }
  };
  // A report this conversation wrote that cannot be read as text (not UTF-8, binary, past the size
  // limit) is not checked. It is kept by name with the reason, so that it is not passed over
  // as if it had nothing to check.
  const unread = [];
  let marked = false;
  const read = (path, row) => {
    const snapshot = previews?.get(path);
    if (snapshot !== undefined) return snapshot;
    if (typeof path !== 'string' || !isAbsolute(path) || names.some((name) => mentionsPath(path, name))) return null;
    const inside = workspace && within(workspace, path);
    if (!inside && !(row.k === 'write' && row.artifact && artifactHere(path))) return null;
    const file = readEvidenceFile(inside ? workspace : dirname(path), inside ? evidencePath(workspace, path) : basename(path), row.k === 'write' ? REPORT_BYTES : undefined);
    if (row.k === 'write' && file.ok) marked ||= MARKED.test(file.text);
    // The reader's words are about evidence; here the file is a report.
    if (!file.ok && !file.missing && row.k === 'write' && REPORT_FILE.test(path) && !unread.some((entry) => entry.path === path)) unread.push({ path, reason: String(file.reason ?? '').replace(/^(?:바이너리 )?근거/, (m) => m.replace('근거', '보고서')) });
    return file.ok ? file.text : file.missing ? file : null;
  };
  const checked = [];
  let files = 0, fileMarker = false, answerMarker, advisoryTimedOut = false, cut = false;
  const results = stopFindings({ rows, read, rules, inRun: mine, transcript, evidence: record, deadline, workspace,
    onAdvisoryTimeout: () => { advisoryTimedOut = true; }, onCut: () => { cut = true; }, ...(keepMarkers && { notesBy: Math.min(deadline, began + NOTES_MS) }),
    seen: evidenceMode ? (entry) => {
      checked.push(entry);
      if (entry.path === null) answerMarker = entry.hasMarker;
      else { files += 1; fileMarker ||= entry.hasMarker; }
      seen?.({ ...entry, markerless: entry.hasMarker === false });
    } : seen && ((entry) => { checked.push(entry); seen(entry); }),
  });
  const noMarkers = evidenceMode && (files ? fileMarker === false : answerMarker === false);
  // The figures worked out in a report file, or in the answer when there is none: by Stop only in work asked for
  // as evidence, for the list of lines (`seen`) always.
  const figures = [], left = [], only = [];
  let databaseTime = DATABASE_CHECK_MS;
  for (const { path, text, verified, blocked, store } of cut ? [] : checked) {
    if (files && path === null) continue;
    // Each has a little time of its own and may fail alone: what the markers showed still goes out.
    const own = (check) => { try { return check(Math.min(deadline, Date.now() + SIDE_CHECK_MS)); } catch { return []; } };
    const lines = own((until) => gaveUp(text, { deadline: until }));
    if (evidenceMode && lines.length) left.push({ path, lines });
    if (!store || store.dropped) continue;
    const list = own((until) => recount(text, store, { skip: new Set(seen ? verified : [...verified, ...blocked]), deadline: until, rows: Boolean(seen) }));
    if (list.length) figures.push({ path, figures: list });
    // `seen` has the list compare every table with its original instead (lib/evidence/against.mjs).
    if (seen || !evidenceMode || !workspace) continue;
    const began = Date.now();
    try {
      const asked = askDatabase(text, store, { workspace, timeout: Math.min(databaseTime, deadline - began), allowed: (db) => !names.some((name) => mentionsPath(db, name)) });
      if (asked.length) only.push({ path, rows: asked });
    } catch { /* what the markers showed still goes out */ }
    databaseTime -= Date.now() - began;
  }
  // What kept markers from being checked at all, for the journal and the summary.
  const unchecked = !record && (marked || evidenceMode) ? why.reason ?? '대화 기록을 읽지 못함' : unread[0]?.reason;
  return { full, workspace, record, unread, results, noMarkers, figures, left, only, advisoryTimedOut, unchecked, names, evidenceMode, cut };
}

// Per-line verdicts of the claim check, strongest first: `block` (Stop sends it back),
// `unverifiable` (a marker or citation whose evidence cannot be recomputed), `advisory` (a sentence
// rule's note), `unmarked` (a value no marker backs), `verified` (a marker that was recomputed and
// agreed), `none`.
export const LINE_VERDICTS = ['block', 'unverifiable', 'advisory', 'unmarked', 'verified', 'none'];
const EVIDENCE_FINDINGS = new Set(['fact', 'evidence', 'marker', 'cited', 'verdict-ceiling']);
const verdictOf = (finding) => (!finding.advisory ? 'block' : finding.rule === 'unmarked-value' ? 'unmarked'
  : EVIDENCE_FINDINGS.has(finding.kind) ? 'unverifiable' : 'advisory');

// What a person reads of a line that needs judging: its first characters without markers and
// markdown, and why it needs judging in plain words.
const EXCERPT_MAX = 40;
function excerptOf(raw) {
  const plain = withoutMarkers(raw)
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+(?:\[[ xX]\]\s+)?|\d{1,3}[.)]\s+)/, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|__|`/g, '')
    .replace(/^\s*\|/, '').replace(/\|\s*$/, '').replace(/\s*\|\s*/g, ' · ')
    .replace(/\s+/g, ' ').trim();
  const chars = Array.from(plain);
  return chars.length > EXCERPT_MAX ? `${chars.slice(0, EXCERPT_MAX).join('').trimEnd()}…` : plain;
}
function reasonOf({ verdict, rules, gap }) {
  if (gap) return `표지로 못 증명함: ${gap}`;
  if (rules.includes('evidence-table-unreadable')) return '표지로 못 증명함: 근거 출력을 표로 읽지 못함';
  if (rules.includes('marker-placeholder')) return '/lz-evidence는 근거 표지가 아님(막음)';
  if (rules.includes('verdict-overreach')) return verdict === 'block' ? '결론이 근거보다 셈(막음)' : '결론이 근거보다 셈';
  if (verdict === 'block') {
    if (rules.includes('fact-mismatch')) return '원본과 다름(막음)';
    if (rules.includes('fact-scope')) return '일부만 보고 전체라고 씀(막음)';
    if (rules.includes('fact-unit')) return '단위가 원본과 다름(막음)';
    if (rules.includes('fact-text-differs')) return '줄의 글과 표지가 다름(막음)';
    if (rules.includes('fact-no-row')) return '가리킨 행이 없음(막음)';
    if (rules.includes('fact-no-field')) return '가리킨 열이 없음(막음)';
    if (rules.includes('fact-table-rows')) return '표의 행 수가 원본과 다름(막음)';
    if (rules.includes('fact-reference')) return '없는 표지 번호를 가리킴(막음)';
    if (rules.includes('evidence-self-input')) return '직접 적은 값을 근거로 씀(막음)';
    if (rules.includes('evidence-stale')) return '바뀐 파일의 옛 출력임(막음)';
    if (rules.includes('evidence-failed')) return '실패한 명령 출력임(막음)';
    if (rules.includes('evidence-id-check')) return '근거 확인 꼬리가 다름(막음)';
    if (rules.includes('evidence-unknown')) return '없는 근거 번호임(막음)';
    if (rules.includes('citation-count')) return '인용한 줄 수와 개수가 다름(막음)';
    if (rules.includes('total-mismatch')) return '합계 줄이 항목 합과 다름(막음)';
    if (rules.some((r) => r.startsWith('marker-'))) return '표지 형식이 틀림(막음)';
    return '원본과 다름(막음)';
  }
  if (verdict === 'unverifiable') return rules.includes('fact-code-zeros') ? '앞의 0이 다름(코드면 다른 값)' : rules.includes('evidence-not-kept') ? '출력이 커서 대조하지 못함' : rules.includes('evidence-stale') ? '그 뒤 파일이 바뀌어 옛 값일 수 있음' : rules.includes('evidence-processed') ? '출처가 가공 출력' : '근거로 다시 계산 못 함';
  if (verdict === 'unmarked') return '근거 표지 없음';
  return '원문과 직접 대조 못 함';
}

// What the Stop claim check makes of each line of a conversation's reports and final answer, from
// the same input and environment a Stop gets, whatever `claims.stop` says and however many times
// Stop already spoke. Read-only. One entry per text checked: `report` (workspace-relative, a
// basename outside it, null for the final answer), `total` lines, `counts` per verdict and `lines`,
// one per line: `{ line, verdict, rules }`. A line that needs judging (neither `verified` nor
// `none`) also has `excerpt`, its first characters without markers, and `reason`; then either
// `check` (row, derived, quiet or script, lib/evidence/judge.mjs; source, lib/evidence/source-lines.mjs) or `unseen`,
// its numbers, times and names no primary output holds in any spelling. `outside` lists the cited
// outputs that count rows from before or after the period the request gave. `judgement`: the figures
// of the line were checked, and it also says what no evidence shows (a crime, a cause, an intent). `late`: the check there
// was no time to finish; the lines it did not reach have no verdict.
export function claimLines(input, env = process.env, { budget = 30000 } = {}) {
  const config = settingsOf(lazyelHome(env));
  if (!config.coreOk) return [];
  const texts = [];
  const found = claimFindings(input, env, config, Date.now() + budget, (entry) => texts.push(entry));
  if (!found) return [];
  if (found.cut && !texts.length) throw new ClaimBudgetError('주장 검사 시간 초과');
  const named = (path) => (path === null ? null : found.workspace && within(found.workspace, path) ? evidencePath(found.workspace, path) : basename(path));
  const zero = Object.fromEntries(LINE_VERDICTS.map((verdict) => [verdict, 0]));
  // A report that could not be read has no lines to judge: `unread` says why.
  const skipped = found.unread.filter((entry) => !texts.some((text) => text.path === entry.path))
    .map((entry) => ({ report: named(entry.path), total: 0, counts: { ...zero }, lines: [], unread: entry.reason }));
  let store = null;
  try {
    store = found.record?.records ? evidenceStore(found.record.records, { workspace: found.workspace ?? '', deadline: Date.now() + budget }) : null;
  } catch {
    // Without the record's evidence nothing is taken off the list.
  }
  return [...skipped, ...texts.map(({ path, text, verified, markerless, cut }) => {
    const raw = text.split('\n');
    const lines = raw.map((_, i) => ({ line: i + 1, verdict: verified.has(i + 1) ? 'verified' : 'none', rules: [] }));
    for (const result of found.results) {
      if ((result.path ?? null) !== path) continue;
      for (const finding of result.findings) {
        const entry = lines[finding.line - 1];
        if (!entry) continue;
        const verdict = verdictOf(finding);
        if (LINE_VERDICTS.indexOf(verdict) < LINE_VERDICTS.indexOf(entry.verdict)) {
          entry.verdict = verdict;
          if (finding.gap) entry.gap = finding.gap;
        }
        for (const rule of String(finding.rule ?? finding.kind).split('+')) if (!entry.rules.includes(rule)) entry.rules.push(rule);
      }
    }
    for (const entry of lines) {
      if (entry.verdict === 'verified' || entry.verdict === 'none') continue;
      entry.excerpt = excerptOf(raw[entry.line - 1]);
      entry.reason = reasonOf(entry);
    }
    if (store) judgeEntries({ text, entries: lines, store });
    const about = store && { text, entries: lines, store, workspace: found.workspace, since: startedAt(env, input.conversationId), allowed: (file) => !found.names.some((name) => mentionsPath(file, name)), statOf, report: path === null ? null : basename(path) };
    let cells = [];
    // What it reads is anyone's: a file it cannot make sense of takes no verdict above with it.
    try { if (store && path !== null) cells = reworkEntries({ ...about, excerptOf, deadline: Date.now() + budget }); } catch { /* the list stands as it was */ }
    for (const f of found.figures.find((r) => r.path === path)?.figures ?? []) {
      // A total that comes out once a cell above it is put right is not the one that is wrong.
      if (cells.some((c) => c.line < f.line && f.line - c.line < 80 && c.off.some((n) => Math.abs(n - f.right + f.n) < 1e-6))) continue;
      const entry = lines[f.line - 1], row = f.why === 'row';
      if (entry.verdict === 'none') Object.assign(entry, { verdict: 'advisory', excerpt: excerptOf(raw[f.line - 1]), reason: reasonOf({ ...entry, verdict: 'advisory' }) });
      delete entry.check;
      entry.unseen = [...new Set([...(row ? entry.total ?? [] : entry.unseenKind === 'computed' ? entry.unseen : []), f.text])];
      entry.unseenKind = row ? 'differs' : 'computed';
      entry.hint = figureHint(f);
      if (row) Object.assign(entry, { total: entry.unseen, reason: `합계 행이 행들의 합과 다름 (${entry.hint})` });
    }
    if (store) {
      sourceEntries({ ...about, deadline: Date.now() + budget });
      scriptEntries(about);
    }
    for (const entry of lines) {
      if (entry.reason && !entry.check) entry.unseen ??= [];
      if (entry.verdict !== 'verified' && !['row', 'derived', 'source'].includes(entry.check) || !judges(raw[entry.line - 1])) continue;
      Object.assign(entry, { judgement: true, excerpt: excerptOf(raw[entry.line - 1]), reason: '숫자만 확인, 결론은 사람이' });
    }
    const counts = Object.fromEntries(LINE_VERDICTS.map((verdict) => [verdict, lines.filter((entry) => entry.verdict === verdict).length]));
    for (const entry of lines) delete entry.total;
    const outside = store && found.workspace ? outsidePeriod(text, store, { workspace: found.workspace, deadline: Date.now() + budget, allowed: (db) => !found.names.some((name) => mentionsPath(db, name)) }) : [];
    return { report: named(path), total: raw.length, counts, lines, ...(outside.length && { outside }), ...(markerless && { markerless }), ...((cut || found.cut || found.advisoryTimedOut) && { late: cut ? '표지 검사' : '참고용 문장 검사' }) };
  })];
}

// Reads, writes and test lines the guard allowed, in order, for the Stop claim check. It runs after
// the decision has been written out (scripts/hook.mjs), so it can never hold one back. Nothing is
// noted during a protected run or for a protected name. A note that cannot be kept changes nothing:
// the claim check then simply has less to go on.
const NOTE_PATH_MAX = 1024;
export function noteConversation(input, env, result) {
  try {
    input = ranAs.get(result) ?? hostInput(input);
    if (result?.decision !== 'allow' || !input?.conversationId) return;
    const calls = hostCalls(input).filter(({ name }) => [onFileRead, onFileWrite, onMultiFileWrite, onRunCommand].includes(guardOf(name)));
    if (!calls.length) return;
    const home = lazyelHome(env);
    const workspace = workspaceOf(input);
    const open = findOpen({ workspace, home, cleanup: false });
    if (open?.run.classification.protected?.is || open?.run.classification.protectedRead) return;
    const names = protectedPaths(home);
    if (!names) return;
    const base = workspace ?? '/';
    const place = (path) => {
      const full = resolve(base, expandHome(path));
      return realPlace(full) ?? full;
    };
    const kept = (path) => path.length <= NOTE_PATH_MAX && !names.some((p) => mentionsPath(path, p));
    const rows = calls.flatMap(({ name, args }) => {
      const guard = guardOf(name);
      let rows = [];
      if (guard === onFileRead) rows = parseToolEffect('read', args).paths
        .filter(path => workspace || !(input.workspacePaths?.length > 1) || fullyQualified(path))
        .map(path => ({ k: 'read', path: place(path) })).filter(row => kept(row.path));
      else if (guard === onRunCommand) {
        const { line } = parseToolEffect('command', args);
        const config = settingsOf(home);
        if (config.coreOk && isTestCommand(programs(line), claimRulesOf(config, discoverAddons({ elements: config.elements }).addons))) rows = [{ k: 'test' }];
      } else {
        const given = input.artifactDirectoryPath;
        const artifacts = typeof given === 'string' && given ? place(given) : null;
        rows = parseToolEffect('write', args).paths.map((path) => {
          const full = place(path);
          return { k: 'write', path: full, ...(artifacts && within(artifacts, full) ? { artifact: true } : {}) };
        }).filter((row) => kept(row.path));
        if (workspace && rows.length === 1 && REPORT_FILE.test(rows[0].path)) {
          const text = args.CodeContent ?? args.Content ?? args.ReplacementContent ?? args.Replacement
            ?? (args.ReplacementChunks ?? args.Edits ?? []).map(chunk => chunk.ReplacementContent ?? chunk.Replacement).join('\n');
          if (typeof text === 'string' && /\[source:/i.test(text)) {
            const citations = citationReceipts(text, readActivity(home, input.conversationId), rows[0].path, path => {
              if (!isAbsolute(path) || !kept(path) || !within(workspace, path)) return null;
              const { ok, text } = readEvidenceFile(workspace, evidencePath(workspace, path));
              return ok ? text : null;
            });
            if (citations.length) rows[0].citations = citations;
          }
        }
      }
      return rows;
    });
    noteActivity(home, input.conversationId, rows);
  } catch {
    // Best effort, by design.
  }
}

// The open run a Stop should speak of, or null.
function runDue(input, env) {
  if (input.continuationActive || input.terminationReason !== 'NO_TOOL_CALL' || (fromPerson(input) && onlyUndoOrNote(input.lastUserInput))) return null;
  const workspace = workspaceOf(input);
  const open = findOpen({ workspace, home: lazyelHome(env) });
  if (!open) return null;
  const { run } = open;
  if (run.conversationId && input.conversationId && run.conversationId !== input.conversationId) return null;
  // The run may be in a folder below the one that is open, or in another of its roots: then only the
  // conversation that owns it is told.
  if (open.workspace !== workspace) {
    const roots = [workspace, ...(input.workspacePaths ?? []).map(canonical)].filter(Boolean);
    if (!run.conversationId || run.conversationId !== input.conversationId || !roots.some((root) => within(root, open.workspace))) return null;
  }
  return ['working', 'verified'].includes(run.state) && run.stopNudges < HARD.stopNudges ? open : null;
}

function runStop(input, env, take) {
  const open = runDue(input, env);
  if (!open || !take()) return {};
  const { run } = open;
  run.stopNudges += 1;
  saveRun(open.dir, run);
  const reminder = briefDue(lazyelHome(env), input.conversationId, run.id);
  return { decision: 'continue', reason: stopNudge(run, leftText(open, reminder)) };
}

// Which stages and done checks the run still owes, in a few words. One done check is what the
// nudge already speaks of, so it is counted only when there are several.
function leftText(open, reminder) {
  try {
    const left = leftOf(open);
    const parts = reminder ? ['brief.md 다시 읽기'] : [];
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
// The same for an MCP tool whose name says it runs, writes or removes and whose arguments the guard could not read. It passed.
export const UNREAD_MCP_KEY = 'unreadMcpTool';
const keyNames = (value) => (value && typeof value === 'object' && !Array.isArray(value)
  ? Object.keys(value).slice(0, 20).map((key) => oneLine(key, 40)).sort()
  : []);

function noteSeen(event, env, input, claimStopMode) {
  try {
    const home = lazyelHome(env);
    const named = typeof input?.toolCall?.name === 'string' && input.toolCall.name.trim();
    recordHookObservation(ROOT, home, event, input, {
      coalesce: event === 'PreToolUse' && !!named,
      annotate(seen, at) {
        if (claimStopMode) seen[event].claimStop = claimStopMode;
        if (event === 'SessionStart' && input?.conversationId) {
          const open = findOpen({ home, workspace: workspaceOf(input) });
          if (open && differentConversation(open.run, input.conversationId)) seen[event].interruptedRun = open.run.id;
        }
        if (event === 'PreToolUse' && !named) {
          seen[UNREAD_KEY] = { at, keys: keyNames(input), toolCallKeys: keyNames(input?.toolCall), count: (seen[UNREAD_KEY]?.count ?? 0) + 1 };
        }
        const mcp = event === 'PreToolUse' && named ? mcpEffects(input.toolCall) : null;
        if (mcp?.unread) {
          // By tool, the latest last: a cookie removed ten times does not hide the one database that was dropped.
          const tool = oneLine(mcp.tool, 60), { count = 0, tools = {} } = seen[UNREAD_MCP_KEY] ?? {}, { [tool]: before, ...others } = tools;
          const kept = Object.entries(others).slice(-19);
          seen[UNREAD_MCP_KEY] = { at, count: count + 1, tools: { ...Object.fromEntries(kept), [tool]: { count: (before?.count ?? 0) + 1, keys: mcp.keys.slice(0, 20).map((key) => oneLine(key, 40)).sort() } } };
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
  return HANDLERS[event](hostInput(input) ?? {}, env);
}

// Read-only status lines a model repeats while it waits (build, CI, a diff it is checking).
// One plain command only: anything chained, redirected or substituted is counted as usual.
const STATUS_LINE = /^\s*(?:git[ \t]+(?:status|diff|log|show|branch)|ls|pwd|date|whoami|gh[ \t]+(?:run|pr)[ \t]+(?:view|list|checks|status))(?:[ \t]+[^;&|<>`$()\r\n]*)?\s*$/;
function repeatShape(input) {
  const guard = guardOf(input?.toolCall?.name);
  // A page looked at again, a key pressed again: only what an MCP call writes or runs is counted.
  if (guard === onMcpTool) {
    const host = !isMcpTool(input.toolCall.name);
    const shapes = mcpEffects(input.toolCall).calls.filter(({ name }) => guardOf(name) !== onFileRead && guardOf(name) !== onSearch && !(host && name === 'typed'))
      .map((toolCall) => repeatShape({ toolCall }));
    return { write: shapes.some((shape) => shape.write), skip: shapes.every((shape) => shape.skip) };
  }
  if ([onFileWrite, onMultiFileWrite].includes(guard)) return { write: true };
  // A status asked for again and an Enter sent again are how a running task is followed.
  if (guard === onTaskInput) return { skip: true };
  if (guard !== onRunCommand) return {};
  try {
    const { line, known } = parseToolEffect('command', input.toolCall.args);
    if (!known || typeof line !== 'string') return {};
    const query = /^git +-C /.test(line.trim()) && LITERAL_LINE.test(line.trim()) && gitQuery(splitCommands(line)[0].argv);
    return { skip: STATUS_LINE.test(line) || query };
  } catch { return {}; }
}

// The decision only. scripts/hook.mjs writes it out and then calls noteConversation.
// `spent`: how long the process ran before, in ms. `alone`: the process is there for this one call, and what it notes
// afterwards goes by the same settings.
export function handle(event, input, env = process.env, { spent = 0, alone = false, notice } = {}) {
  if (!Object.hasOwn(HANDLERS, event)) return {};
  seenPlaces = new Map();
  seenProtected = new Map();
  seenSettings = new Map();
  quiet = false;
  try {
    input = hostInput(input);
    quiet = isQuiet(input ?? {}, env);
    // A write whose own hook has not come yet, or never came: whatever runs or is checked now finds the real values.
    if (event === 'Stop' || input?.toolCall?.name === 'run_command') try { mendWaiting(lazyelHome(env), rootsOf(input ?? {})); } catch { /* a picture looks again, and says so */ }
    if (event === 'Stop') {
      const answer = closed(onStop(input ?? {}, env, true, spent), input, env);
      if (!answer.decision) try { finishRequest(input ?? {}, lazyelHome(env), env); } catch { /* Compare existing copies at preview instead. */ }
      return answer;
    }
    noteSeen(event, env, input);
    if (event !== 'PreToolUse') return HANDLERS[event](input ?? {}, env);
    if (input?.lastUserInput) {
      const home = lazyelHome(env);
      recordRequest(input, home, { mode: sandboxMode(home) });
    }
    // The call is judged as it will run: with the real values where the mask puts them back.
    const opened = openCall(input, env);
    if (opened?.answer) return described(opened.answer, 'mask');
    if (opened?.input) return opening(judgeCall(opened.input, env, notice), opened, env);
    return closed(judgeCall(input, env, notice), input, env);
  } catch (error) {
    // A guard that cannot decide hands the tool call to the human, whatever they always allow; other events stay silent.
    if (event === 'PreToolUse') return withDetail('handle', 'force_ask', 'Lazyel 가드 오류: ', closeReason(oneLine(error.message, 160), input, env));
    return NEUTRAL[event];
  } finally {
    seenPlaces = null;
    seenProtected = null;
    if (!alone) { seenSettings = null; quiet = false; }
  }
}

// The same answer under another object, with what the journal knows of it.
function carried(from, answer) {
  const detail = descriptions.get(from);
  if (detail) descriptions.set(answer, detail);
  return answer;
}
function closed(answer, input, env) {
  const reason = closeReason(answer.reason, input, env);
  return reason === answer.reason ? answer : carried(answer, { ...answer, reason });
}
const ranAs = new WeakMap();
function opening(answer, { input, overwrite, files }, env) {
  const said = closed(answer, input, env);
  if (said.decision === 'deny') return said;
  noteFiles(input, files, env);
  const out = carried(said, overwrite ? { ...said, overwrite: { ...overwrite, ...said.overwrite } } : { ...said });
  ranAs.set(out, input);
  return out;
}

function judgeCall(input, env, notice) {
  const settled = unaskedInside(input, env, onPreToolUse(input ?? {}, env));
  const picture = pictureBefore(input, env, settled);
  if (notice) notice.picture = picture;
  const guarded = noteWrites(input, env, settled);
  if (!quiet && guarded.decision === 'allow' && repeatedCall(lazyelHome(env), input, repeatShape(input))) {
    return prompted({ decision: 'ask', reason: 'Lazyel: 같은 도구와 인자를 6번 반복했다. 반복 루프인지 확인하고 계속할지 정한다.' }, 'repeatedCall', undefined,
      () => '같은 작업을 여섯 번째 시도해요. 계속 반복될지는 확인 못 했어요.');
  }
  return attachEvidenceConversation(input, guarded);
}
