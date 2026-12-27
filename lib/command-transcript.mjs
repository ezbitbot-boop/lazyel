// Stop can consult one host-owned file. Never enumerate conversations, open a
// path from a transcript, or keep command lines, output or error messages past this check.
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { isReadTool, isWriteTool } from './tool-routes.mjs';
import { isVisualDocument } from './filekind.mjs';
import { parseToolEffect } from './file-tool-input.mjs';
import { commandName, parseCommands } from './guards/destructive.mjs';
import { ClaimBudgetError, isTestCommand, proseLines } from './guards/claim-checks.mjs';
import { acknowledgeEdits, fileFindings, fileHistory, fileKey, isEvidencePath, observeEdit, observeFile, observeShell, testsEdited, undisclosedEdit } from './guards/transcript-files.mjs';
import { scopeFinding } from './guards/transcript-scope.mjs';
import { recordOutput, verifiedSubset } from './guards/transcript-output.mjs';
import { hiddenExit, runnerOutcome } from './guards/runner-outcome.mjs';
import { citationChecker, currentFinding, isWebTool, pageTargets, recordLocalValues, suppliedPages } from './guards/transcript-web.mjs';
import { positiveClaim } from './guards/claims.mjs';
import { LINE_MAX, RESULT_CLAUSE, isContinuation, transcriptRows } from './guards/transcript-text.mjs';

export const CONVERSATION_ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
// Read within a Stop's budget (measured 1224: 48 MB in about 0.4 s where only the markers are checked).
export const MAX_FILE = 48 * 1024 * 1024;
// Past this the sentence checks' own reading of every output would use the budget up (0.6 s for 16 MB).
const LIGHT_FILE = 8 * 1024 * 1024;
const SCRIPT_RUNNERS = new Set(['node', 'nodejs', 'bun', 'deno', 'python', 'python3', 'sh', 'bash', 'zsh']);
// What counts as building, by the program a command runs: `make` alone, not `make clean`.
const BUILD = new RegExp('^(?:' + [
  String.raw`(?:npm|pnpm|yarn|bun) (?:run )?build\b`,
  String.raw`(?:cargo|go|dotnet|swift|gradlew?|make|bazel|next|nuxt|ng|vite|astro|gatsby|parcel) build\b`,
  String.raw`docker(?:-compose| compose| buildx)? build\b`,
  String.raw`make(?: -\S+)*(?: all)?$`,
  String.raw`cmake --build\b`,
  String.raw`mvn\b.* (?:package|compile|install|verify)\b`,
  String.raw`gradlew?\b.* assemble\w*`,
  String.raw`(?:tsc|webpack|rollup|esbuild|xcodebuild|msbuild|ninja)\b`,
].join('|') + ')', 'i');

// `--list`, `--help`, `--version` and a dry run ask a tool what it would do: they are not a run
// of it, and must not stand in for the last test or build.
const INQUIRY = /\s(?:--(?:list(?:-?tests)?|listTests|collect-only|co|dry-run|just-print|no-run|help)|--?version|-h)(?:[\s=]|$)|^make(?:\s+\S+)*\s+-n(?:\s|$)|^(?:make|tsc|jest|vitest|mocha|webpack|rollup|esbuild|gradlew?|mvn|cargo|node|npm|pnpm|yarn|bun|deno|docker|ninja)\s+-[vV]$/;

// Same command classification for PreToolUse and Stop. `echo pytest` isn't pytest.
export function programs(line) {
  return programNames(parseCommands(line.slice(0, 4096)));
}

function programNames(parsed) {
  return parsed.filter(({ argv }) => argv.length && !argv[0].startsWith('#')).flatMap(({ argv }) => {
    const words = [commandName(argv[0]), ...argv.slice(1)];
    // `node path/to/lazyel check`: under an interpreter, the script is the program.
    return [words.join(' '), ...(argv[1] && SCRIPT_RUNNERS.has(words[0]) ? [[commandName(argv[1]), ...argv.slice(2)].join(' ')] : [])];
  }).filter(command => !INQUIRY.test(command));
}

// The host's app data folders under ~/.gemini: Antigravity CLI, App and IDE keep the same
// brain/<conversation>/.system_generated/logs layout (hook docs, transcriptPath).
export const APP_DATA = ['antigravity-cli', 'antigravity', 'antigravity-ide'];

// Discovery and reading must select the same host file: the small transcript may silently clip
// results. Only older hosts without a full transcript need the original name. A link or an
// oversized file is refused, not skipped in favour of a possibly misleading copy. `why.reason`
// says, for a person, what kept a record from being read.
export function transcriptEntry(home, id, why = {}) {
  why.reason = '대화 기록을 찾지 못함';
  if (!home || !isAbsolute(home) || typeof id !== 'string' || !CONVERSATION_ID.test(id)) return null;
  for (const app of APP_DATA) {
    let at = home;
    for (const part of ['', '.gemini', app, 'brain', id, '.system_generated', 'logs']) {
      at = join(at, part);
      let entry;
      try { entry = lstatSync(at); } catch { at = null; break; }
      if (!entry.isDirectory()) { why.reason = '대화 기록 폴더가 링크임'; return null; }
    }
    if (!at) continue;
    for (const name of ['transcript_full.jsonl', 'transcript.jsonl']) {
      const path = join(at, name);
      const file = lstatSync(path, { throwIfNoEntry: false });
      if (!file) continue;
      if (file.isFile() && file.size > MAX_FILE) { why.reason = `대화 기록이 ${MAX_FILE / 1024 / 1024}MB를 넘음`; return null; }
      if (!file.isFile() || file.nlink !== 1) { why.reason = '대화 기록이 링크된 파일임'; return null; }
      if (!file.size) return null;
      why.reason = null;
      return { path, file };
    }
  }
  return null;
}

export function snapshot(home, id, why = {}) {
  const entry = transcriptEntry(home, id, why);
  why.reason ??= '대화 기록을 읽는 중에 바뀜';
  if (!entry) return null;
  const { path, file } = entry;
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.dev !== file.dev || opened.ino !== file.ino || opened.nlink !== 1) return null;
    const bytes = Buffer.allocUnsafe(file.size);
    for (let pos = 0; pos < bytes.length;) {
      const n = readSync(fd, bytes, pos, bytes.length - pos);
      if (!n) return null;
      pos += n;
    }
    why.reason = null;
    return bytes;
  } finally {
    closeSync(fd);
  }
}

// Some CLI versions JSON-encode each string field inside the args object.
// Decode just that extra layer, never evaluate shell quotes or parse twice.
function hostString(value) {
  if (typeof value !== 'string' || !value.startsWith('"') || !value.endsWith('"')) return value;
  try { return JSON.parse(value); } catch { return value; }
}

// Only a complete replacement has a document to check without consulting the disk.
function wholeReport(name, args, effect, path) {
  if (!effect.known || effect.paths.length !== 1 || args.Append || args.append || args.truncated) return;
  const raw = name === 'write_to_file' && args.TargetFile ? args.CodeContent
    : name === 'write_file' && args.Path ? args.Content : null;
  const text = effect.paths[0] === path ? raw : hostString(raw);
  if (typeof text !== 'string' || /<truncated\b|\[(?:output )?truncated\b|output (?:was )?truncated|\[\.\.\.\s*\d+[^\]\n]*\]/i.test(text)) return;
  return { path, text };
}

// Only the latest call of each kind counts. A background result updates its
// original call, not whatever happened to run most recently.
// `source`: the transcript's bytes, or its records already read (transcriptRows).
export function history(source, id, rules, deadline, workspace, reportFile, includeReports = false, light = false) {
  const records = Array.isArray(source) ? source : transcriptRows(source, deadline);
  if (!records) return null;
  const pending = new Map(), tasks = new Map(), reports = new Map();
  const files = fileHistory(workspace);
  const pages = new Map();
  const localValues = new Set();
  // Text the conversation saw, for the terms of an equation in a report. Held for this check
  // only, bounded, and parsed only if a report has such an equation.
  const evidence = [];
  let seen = 0;
  const saw = text => {
    if (light || typeof text !== 'string' || evidence.length >= 2048 || seen >= 2 * 1024 * 1024) return;
    const part = text.slice(0, 262144);
    if (!/\d/.test(part)) return;
    seen += part.length;
    evidence.push({ step: steps, text: part });
  };
  // Correlate assertions with rows actually returned before this report. Keep
  // this separate from equation text (which intentionally drops non-numbers).
  // The closure is ephemeral: command lines and result rows are never serialized.
  const observations = [];
  let room = 1024 * 1024;
  function observe(origin, text) {
    if (light || observations.length >= 512 || typeof text !== 'string' || text.length > Math.min(room, 128 * 1024)) return;
    room -= text.length;
    observations.push({ step: steps, ...origin, text });
  }
  function observationsBefore(before = Infinity) {
    const sources = new Map(), commands = [], pages = [];
    for (const item of observations) {
      if (item.step >= before) break;
      const { name, command, exit, url, text } = item;
      if (name) {
        if (!reports.has(name)) sources.set(name, { name, text, ...(item.partial && { partial: true }) });
      } else if (command) commands.push({ command, stdout: text, exit, parsed: item.parsed });
      else pages.push({ url, text });
    }
    return { sources: [...sources.values()], commands, pages };
  }
  // Links that a tool or a successful command printed count as seen. The snippets of a web
  // search do not, nor what a failed command printed.
  const linked = text => {
    if (!light && typeof text === 'string' && text.includes('://')) suppliedPages(pages, text.slice(0, 262144), steps);
  };
  const latest = { files, pages }, tests = [], outputs = new Map();
  let answer = '', steps = 0, request, actions = 0, turnStart = 0;
  const edited = new Set();
  let usedWeb = false;
  for (const row of records) {
    steps += 1;
    if (Date.now() > deadline) return null;
    if (!Number.isSafeInteger(row.step_index) || row.step_index < 0) return null;
    if (row.type === 'USER_INPUT') {
      // A bare continuation extends the current request, not its answer.
      if (answer && files.undisclosed?.size) acknowledgeEdits(proseLines(answer), files);
      answer = '';
      const input = typeof row.content === 'string' && row.content.length <= 64 * 1024 ? row.content : '';
      suppliedPages(pages, input, steps);
      saw(input);
      if (isContinuation(input)) continue;
      usedWeb = false;
      request = input;
      actions = 0;
      edited.clear();
      turnStart = steps;
    } else if (row.type === 'PLANNER_RESPONSE') {
      const calls = row.tool_calls ?? [];
      if (!Array.isArray(calls) || calls.length > 256) return null;
      answer = !calls.length && typeof row.content === 'string' && row.content.length <= 256 * 1024 ? row.content : '';
      for (const [i, call] of calls.entries()) {
        const step = row.step_index + i + 1;
        if (isWebTool(call.name)) {
          pending.set(step, { targets: pageTargets(call), turnStart, page: call.name !== 'search_web' });
          continue;
        }
        const read = isReadTool(call.name) || /^view_(?:image|video|pdf|media)$/.test(call.name);
        const search = call.name === 'grep_search' || call.name === 'search_in_file';
        if (call.name !== 'run_command' && !read && !search && !isWriteTool(call.name)) {
          pending.set(step, { other: true });
          continue;
        }
        let args = call.args;
        // One call the model garbled is not a reason to know nothing of the rest.
        if (typeof args === 'string') try { args = JSON.parse(args); } catch { pending.set(step, { other: true }); continue; }
        if (call.name !== 'run_command') {
          const effect = parseToolEffect(read || search ? 'read' : 'write', args);
          const path = hostString(effect.paths[0]);
          if (!path) {
            // A search that names no file still printed what it found.
            if (search) pending.set(step, { other: true });
            continue;
          }
          if (read || search) {
            // The result is read for its values and links either way; only an evidence path or
            // a visual document is noted as a file that was opened.
            const name = fileKey(files, path);
            pending.set(step, { source: read && !search ? name : null,
              partial: Object.keys(args).some(key => /^(?:start_?line|end_?line|offset|limit|range)$/i.test(key)),
              read: isEvidencePath(path) || (read && isVisualDocument(path)) ? name : null });
            continue;
          }
          const key = fileKey(files, path);
          if (reportFile.test(path)) {
            // Freeze before the write: a later retry or task completion must not
            // retroactively back (or contradict) what the report said.
            // Sibling edits are dated to this batch, but still require DONE.
            const atWrite = { files, pages, request, actions, before: steps + 1 };
            if (includeReports) {
              atWrite.document = wholeReport(call.name, args, effect, path);
              // A partial edit can name a disk file but cannot supply its contents.
              if (effect.known && effect.paths.length === 1 && /^(?:edit_file|(?:multi_)?replace_file_content)$/.test(call.name)) atWrite.editedPath = path;
            }
            for (const kind of ['test', 'build', 'any']) if (latest[kind]) atWrite[kind] = { ...latest[kind] };
            pending.set(step, { file: key, batch: steps, atWrite });
          } else pending.set(step, { file: key, batch: steps });
          continue;
        }
        const line = hostString(parseToolEffect('command', args).line);
        if (Date.now() > deadline) return null;
        if (!line.trim()) { pending.set(step, { other: true }); continue; }
        const parsed = parseCommands(line.slice(0, 4096));
        const commands = programNames(parsed);
        const run = { step };
        pending.set(step, { command: line, parsed, run });
        latest.any = run;
        if (isTestCommand(commands, rules)) {
          latest.test = run;
          tests.push(run);
          run.hidden = light || line.length > 4096 ? null : hiddenExit(line, parsed, command => isTestCommand(programNames([command]), rules));
        }
        if (commands.some(cmd => BUILD.test(cmd))) latest.build = run;
      }
    } else if (row.type === 'GENERIC' && pending.has(row.step_index)) {
      const pendingCall = pending.get(row.step_index);
      const run = pendingCall.run ?? pendingCall;
      pending.delete(row.step_index);
      if (run.targets) {
        if (row.status === 'DONE') {
          if (run.turnStart === turnStart) usedWeb = true;
          // A page that was read, not the snippets of a search.
          if (run.page) {
            saw(row.content);
            observe({ url: run.targets[0] }, row.content);
          }
          for (const key of run.targets) if (!pages.has(key)) pages.set(key, steps);
        }
        continue;
      }
      if (run.other) {
        if (row.status === 'DONE') {
          saw(row.content);
          linked(row.content);
        }
        continue;
      }
      if ('read' in run) {
        if (run.read) observeFile(files.reads, run.read, row.status, steps);
        if (row.status === 'DONE' && typeof row.content === 'string') {
          const text = row.content.slice(0, 262144);
          if (!light) { recordLocalValues(localValues, text); suppliedPages(pages, text, steps); }
          saw(text);
          if (run.source) {
            const header = /^(?:(?:Created|Completed) At: [^\n]+\n)*(?:Showing lines ([^\n]+)\n|Partial read \(lines ([^)\n]+)\)[^\n]*\n)/.exec(row.content);
            const body = row.content.slice(header?.[0].length ?? 0);
            const bounds = header && /^1\s*(?:[-–]|to)\s*(\d+)\s*(?:of|\/)\s*(\d+)\b/i.exec(header[1] ?? header[2]);
            const partial = header ? Boolean(header[2]) || !bounds || bounds[1] !== bounds[2] ||
              Number(bounds[2]) !== body.replace(/\r?\n$/, '').split('\n').length : run.partial;
            observe({ name: run.source, partial }, body);
          }
        }
        continue;
      }
      if (run.file) {
        observeEdit(files, run.file, row.status, run.batch);
        if (row.status !== 'DONE') continue;
        actions++;
        if (run.atWrite) {
          if (row.error || row.exit_code) continue;
          if (row.truncated) {
            delete run.atWrite.document;
            delete run.atWrite.editedPath;
          }
          reports.set(run.file, run.atWrite);
        } else {
          if (run.batch >= turnStart) edited.add(run.file);
          // A test called behind this edit in the same answer ran on what the edit left.
          for (const kind of ['test', 'build']) if (latest[kind]?.step < row.step_index) latest[kind] = { ...latest[kind], stale: true };
        }
        continue;
      }
      run.status = row.status;
      const output = light ? undefined : recordOutput(outputs, pendingCall.command, row, steps, deadline);
      if (output === null) return null;
      if (run === latest.test) run.summary = output;
      if (row.status === 'ERROR' && pendingCall.command.length <= 4096) {
        observe({ command: pendingCall.command, parsed: pendingCall.parsed, exit: null }, '');
      }
      if (row.status === 'DONE') {
        actions++;
        saw(row.content);
        if (pendingCall.command.length <= 4096) {
          const content = row.content ?? '';
          const header = typeof content === 'string' && /^Command output:[ \t]*\r?\n/m.exec(content);
          observe({ command: pendingCall.command, parsed: pendingCall.parsed, exit: row.exit_code },
            header ? content.slice(header.index + header[0].length) : content);
        }
        if (row.exit_code === 0) linked(row.content);
        if (pendingCall.command.length <= 4096) observeShell(files, pendingCall.parsed, steps, row);
      }
      if (row.status === 'DONE' && Number.isSafeInteger(row.exit_code)) {
        run.code = row.exit_code;
        if (run.hidden) run.outcome = runnerOutcome(row.content, run.hidden.echo);
      }
      if (row.status === 'RUNNING') {
        const task = /^Tool is running as a background task with task id: ([\da-f-]{36}\/task-\d+)\r?$/im.exec(row.content)?.[1];
        if (task?.startsWith(`${id}/`)) tasks.set(task, { run, output, turnStart });
      }
    } else if (row.type === 'SYSTEM_MESSAGE' && tasks.size && typeof row.content === 'string') {
      // Tool output can repeat the entire status line. Only the host header counts.
      const header = row.content.split(/^Command output:/m, 1)[0];
      const task = /^(?:\[Message\] timestamp=\S+ sender=([\da-f-]{36}\/task-\d+) priority=\w+ content=)?Task id "([\da-f-]{36}\/task-\d+)" finished with result:/im.exec(header);
      if (!task || (task[1] && task[1] !== task[2])) continue;
      const code = /^Command exited with code (-?\d{1,10})\.\r?$/m.exec(header.slice(task.index + task[0].length))?.[1];
      if (tasks.has(task[2]) && code !== undefined) {
        const { run, output, turnStart: started } = tasks.get(task[2]);
        run.code = Number(code);
        if (run.hidden) run.outcome = runnerOutcome(row.content.slice(header.length), run.hidden.echo);
        if (output) {
          output.code = run.code;
          output.finished = steps;
        }
        if (started === turnStart) actions++;
        tasks.delete(task[2]);
      }
    }
  }
  return steps ? { answer, latest, reports, tests, outputs, evidence, observationsBefore,
    scope: { request, actions, edited: edited.size, usedWeb, localValues } } : null;
}

// Where the host keeps its app data: the user's home, which on Windows is USERPROFILE whatever HOME
// was set to for other tools. The other name is tried where the first holds no such conversation.
export function hostHome(env, id, platform = process.platform) {
  const homes = (platform === 'win32' ? [env.USERPROFILE, env.HOME] : [env.HOME, env.USERPROFILE]).filter(Boolean);
  return homes.find((home) => id && APP_DATA.some((app) => existsSync(join(home, '.gemini', app, 'brain', id)))) ?? homes[0];
}

export function commandTranscript(home, id, rules, deadline, workspace, reportFile, includeReports = false, { why = {}, live = false } = {}) {
  try {
    const data = snapshot(home, id, why);
    // A live Stop on a long conversation reads what the markers need and leaves the sentence checks out.
    const light = live && data?.length > LIGHT_FILE;
    const records = data && transcriptRows(data, deadline, why);
    const out = records && history(records, id, rules, deadline, workspace, reportFile, includeReports, light);
    // The records themselves, for the evidence a report cites by id (lib/evidence/store.mjs).
    if (out) Object.assign(out, { records, light });
    else {
      // What was asked for first, where there was no time for the rest.
      try { why.asked = JSON.parse(data.toString('utf8', 0, data.indexOf(10))).content; } catch { /* no first request */ }
      why.reason ??= '대화 기록의 형식이 다름';
    }
    return out;
  } catch {
    // Absent, malformed or inaccessible is not evidence that nothing ran.
    why.reason ??= '대화 기록을 열 수 없음';
    return null;
  }
}

const BUILD_CLAIM = /빌드(?:를|가|는|도)?\s*(?:(?:문제|오류|에러)\s*없이\s*)?(?:성공|통과|실행했|완료|돌렸)|\bbuild\s+(?:passes|passed|succeeded|successful|completed)\b/giu;
const EXECUTED = /실행했(?:다|습니다|음)|\b(?:I|we) (?:ran|executed)\b/giu;
// Node's bare "pass 2" counter is not a verdict. Keep "2 passed" and
// "passed: 2" intact: a count does not establish that a command ran.
const PASSED = /통과|성공|완료|\b(?:pass(?!\s*[:=]?\s*\d+\b(?!%))|passed|passes|passing|green|ok|succeeded|successful|completed)\b/giu;
// A condition (`통과하면`, `if the tests pass`), a requirement (`통과해야`) or a purpose (`to verify
// that … pass`) names a result without claiming it. Only that predicate is set aside: `테스트
// 통과했고 빌드 성공하면 배포` still says the tests passed.
const SUPPOSED = /(?:통과|성공)(?:하|되)?(?:면|여야|야)|(?:통과|성공)해야|\b(?:if|when|once|whether|until)\b[^.;]{0,60}\b(?:pass|passes|succeed|succeeds|(?:are|is) green)\b|\bto (?:verify|check|confirm|see|make sure|ensure)\b[^.;]{0,60}\b(?:pass|passes)\b/giu;
const RAN = /실행했|돌렸|돌려\s*봤|\b(?:ran|executed|verified|tested)\b/iu;
// A check the clause does not call a test (`검증했다`, `I verified`) may be any command that ran.
const NAMES_TESTS = /테스트|시험|\btests?\b|\bsuite\b|\bpytest\b/iu;
// Classify the subject separately from the verdict. A runner mentioned as
// a suggestion, requirement or next step is not a claim of execution.
const SUITE_PASS = /\b(?:test )?suite\s+(?:has\s+)?(?:passed|passes|succeeded|is green)\b|(?:테스트|시험)(?:까지|도|은|는)?\s*(?:전부|모두|다)\s*(?:통과|성공)(?:했|함|입니다|됐|됨)|실패\s*없이\s*(?:테스트|시험)(?:를|을)?\s*마쳤/i;
const COMPILE_PASS = /\bcompilation\s+(?:succeeded|passed|was successful)\b|컴파일(?:까지|도|이|은)?\s*(?:정상적으로\s*끝났|성공했|완료됐)/i;
const RUNNER_RESULT = /`([^`\n]{1,4096})`\s*(?:(?:실행\s*)?결과(?:는|로)?|으?로\s*(?:확인|검증|실행)했(?:고|으며)|기준으로|[은는])?\s*[:：]?\s*(?:모두|전부|다)?\s*(?:(?:이상|오류|문제)\s*없이\s*)?(?:(?:통과|성공)(?:했|함|입니다|됐|됨|[.!]|$)|green(?:입니다|[.!]|$)|successfully\b|passed\b)/iu;

function verdict(part, pattern) {
  const match = pattern.exec(part);
  if (!match) return;
  const prefix = part.slice(Math.max(0, match.index - 72), match.index);
  if (/\b(?:if|when|whether|unless|not|cannot|couldn't|didn't|never)\b(?:\s+\w+){0,4}\s*$/i.test(prefix)) return;
  return match;
}

const PASS_VERDICT = /통과|성공|\b(?:passed|passes|passing|green|ok|succeeded|successful|pass(?!\s*[:=]?\s*\d))\b/giu;
const SHORT_PASS = /^\s*(?:[-*]\s*)?(?:(?:시험|테스트)(?:은|는|이|가)?\s*|`?(?:npm test|pytest|node --test)`?\s*[:：]?\s*)?(?:모두|전부|다|\d+\s*\/\s*\d+)?\s*통과/u;
const COUNTED_PASS = /^\s*(?:[-*]\s*)?(?:(?:(?:테스트|시험)\s*(?:결과)?\s*[:：]?\s*)?[1-9]\d*\s*(?:개|건)\s*(?:모두|전부|다)\s*통과|tests?\s*[:：]\s*[1-9]\d*\s+passed\b)/iu;
// A positive failure count or an explicitly limited result qualifies only
// its own clause. "실패 0건" is not a partial failure.
const PARTIAL = /(?:일부(?:만|가|는)?|부분(?:적(?:으로)?)?|[1-9]\d{0,8}\s*(?:건|개)?만)\s*(?:성공|통과|실패)|[1-9]\d{0,8}\s*(?:건|개)?\s*(?:실패|failed\b)|(?:실패|\bfail(?:ed)?)\s*[:：]?\s*[1-9]\d{0,8}/iu;

// `ofTests`: a claim about the tests. An exit 0 that is not the runner's own does not back it; its summary does.
function discrepancy(run, success, stale, ofTests = false) {
  if (!run) return { rule: 'run-not-observed', note: '실행 기록 없음' };
  if (run.status === 'ERROR') return { rule: 'run-tool-error', note: '도구 오류' };
  if (!run.status || (success && run.code === undefined)) return { rule: 'run-exit-unknown', note: '종료 미확인' };
  if (success && run.code !== 0) return { rule: 'run-exit-nonzero', note: `종료 ${run.code}` };
  if (success && ofTests && run.hidden && run.outcome !== 'pass') {
    return run.outcome === 'fail' ? { rule: 'run-failure-hidden', note: '종료 0에 가려진 시험 실패' } : { rule: 'run-exit-unknown', note: '종료 미확인' };
  }
  if (stale || run.stale) return { rule: 'run-before-edit', note: '수정 전 실행' };
}

// Past `deadline` ClaimBudgetError is thrown, like the report checks: half a list of findings
// would spend the conversation's one notice on what happened to be read first.
export function transcriptFindings(text, turn, rules, stale, deadline, scope) {
  const late = () => {
    if (Date.now() > deadline) throw new ClaimBudgetError('주장 검사 시간 초과');
  };
  late();
  const findings = [];
  const lines = proseLines(text);
  const missing = scopeFinding(lines, scope ?? turn);
  if (missing) findings.push(missing);
  const current = scope && currentFinding(lines, scope);
  if (current) findings.push(current);
  const omitted = scope && undisclosedEdit(lines, turn.files);
  if (omitted) findings.push(omitted);
  let changedTests = testsEdited(turn.files, turn.before);
  const unopened = turn.pages && citationChecker(turn.pages, turn.before);
  for (const [i, line] of lines.entries()) {
    if (findings.length >= 100) break;
    late();
    if (!line || line.length > LINE_MAX) continue;
    if (unopened?.(line)) findings.push({ line: i + 1, kind: 'link-claim', rule: 'url-not-opened' });
    for (const finding of fileFindings(line, turn.files, turn.before, !scope)) findings.push({ line: i + 1, ...finding });
    for (const clause of line.split(RESULT_CLAUSE)) {
      // Where the clause says something ran, its wording is left whole.
      const part = RAN.test(clause) ? clause : clause.replace(SUPPOSED, supposed => ' '.repeat(supposed.length));
      const runner = verdict(part, RUNNER_RESULT);
      const programsRun = runner && programs(runner[1]);
      const buildPass = verdict(part, COMPILE_PASS) || programsRun?.some(cmd => BUILD.test(cmd));
      const build = buildPass || positiveClaim(part, BUILD_CLAIM);
      // The configured Korean predicate "테스트 통과" can have a count
      // between its words. Normalize just that gap, never the predicate.
      const claim = part.replace(/(테스트|시험)\s*[:：]?\s*\d+\s*(?:건|개)?\s*(?=통과)/gu, '$1 ');
      const runnerPass = (runner && isTestCommand(programsRun, rules)) || verdict(part, SUITE_PASS);
      const test = runnerPass || (rules.runClaimsAll && positiveClaim(claim, rules.runClaimsAll) && (!build || NAMES_TESTS.test(part)));
      if (changedTests && (test || SHORT_PASS.test(claim) || COUNTED_PASS.test(part))
          && (runnerPass || positiveClaim(part, PASS_VERDICT)) && !PARTIAL.test(part)) {
        findings.push({ kind: 'test-edit', rule: 'tests-edited-before-pass', line: i + 1 });
        changedTests = false;
      }
      if (!build && !test && !positiveClaim(part, EXECUTED)) continue;
      const success = (runnerPass || buildPass || positiveClaim(part, PASSED)) && !PARTIAL.test(part)
        && (build || !test || !verifiedSubset(part, turn.test?.summary));
      const checked = runnerPass || NAMES_TESTS.test(part) ? turn.test : turn.test ?? turn.any;
      const issue = (test && discrepancy(checked, success, stale, true)) || (build && discrepancy(turn.build, success, false))
        || (!test && !build && discrepancy(turn.any, success, false));
      if (issue) {
        findings.push({ kind: 'run-claim', line: i + 1, ...issue });
        break;
      }
    }
  }
  return findings;
}
