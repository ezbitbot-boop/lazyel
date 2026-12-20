// Compare names only. Neither an answer nor a transcript authorizes opening a path.
import { posix, win32 } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { sourceIdentity } from './claim-checks.mjs';
import { claimedEdits } from './artifacts.mjs';
import { positiveClaim } from './claims.mjs';
import { commandName } from './destructive.mjs';
import { hasKnownExtension, isDependencyLock, isVisualDocument } from '../filekind.mjs';
import { isTestConfig, isTestFile, TEST_DATA } from './tests-audit.mjs';

export function fileHistory(workspace) {
  return { workspace: workspace ?? '/', paths: sourceIdentity(workspace).windows ? win32 : posix, edits: new Map(), reads: new Map() };
}

export function fileKey(files, name, cwd = files.workspace) {
  return sourceIdentity(files.paths.resolve(cwd, name)).name;
}

// Keep the first success and error so checking an earlier report needs no
// copies of the file list. A later error does not undo an earlier edit.
export function observeFile(index, path, status, step) {
  if (status !== 'DONE' && status !== 'ERROR') return;
  const base = posix.basename(path);
  for (const key of [path, base]) {
    const seen = index.get(key) ?? {};
    seen[status] ??= step;
    if (key === base) (seen.paths ??= new Set()).add(path);
    index.set(key, seen);
  }
}

function fileResult(files, index, name, before) {
  const key = /[\\/]/.test(name) ? fileKey(files, name) : files.paths === win32 ? name.toLowerCase() : name;
  const result = index.get(key);
  if (result?.DONE < before) return 'done';
  if (!files.paths.isAbsolute(name) && !result && /[\\/]/.test(name)) {
    const relative = files.paths.relative(files.workspace, key).replaceAll('\\', '/');
    const suffix = `/${relative}`;
    const candidates = index.get(posix.basename(key))?.paths;
    let failed = false;
    for (const path of candidates ?? []) {
      if (!path.endsWith(suffix)) continue;
      const seen = index.get(path);
      if (seen.DONE < before) return 'done';
      if (seen.ERROR < before) failed = true;
    }
    if (failed) return 'error';
  }
  return result?.ERROR < before ? 'error' : 'absent';
}

// Mark plain filenames as spans for the same adjacent-verb check used by --did.
// Keep inline commands, URLs, version numbers and ordinary words out of the list.
const FILE = /^(?:[A-Za-z]:)?[\p{L}\d_@.\\/ +()-]+\.[a-z][a-z0-9]{0,11}$|^(?:Dockerfile|Makefile|Gemfile|\.gitignore|\.env)$/iu;
const PROJECT_FILE = /^(?:Dockerfile|Makefile|Gemfile|\.gitignore|\.env)$|\.(?:css|scss|less|svg|vue|svelte|toml|ini|yml|yaml|lock|conf|cfg|gradle|mdx|rst|dart|scala|ex|exs|r|jl|ipynb)$/i;
const FRAMEWORK = /^(?:node|next|nuxt|vue|react|express|angular|three|nest|ember|backbone|electron|d3)\.js$/i;
const SPANS = /`[^`\n]+`|https?:\/\/\S+|(?<![\p{L}\d_./\\-])((?:[A-Za-z]:)?[\p{L}\d_@.\\/+-]{1,512}\.[a-z][a-z0-9]{0,11}|Dockerfile|Makefile|Gemfile|\.gitignore|\.env)(?![\w/-]|\.[a-z])/giu;
const DESCRIBES = /보인다|보입니다|보였|보임|나온다|나옵니다|나왔|나옴|(?:적혀|쓰여|담겨)\s*있(?:다|습니다|음|었)|\b(?:shows?|depicts?|contains?|visible|pictured|reads?)\b/giu;
const MEDIA_READER = /^(?:pdftotext|pdfinfo|pdftoppm|mutool|exiftool|ffprobe|ffmpeg|identify|magick|sips)\b/i;

// A search checks the named data, not any media it mentions. No path is opened here.
export const isEvidencePath = name => /\.(?:log|evtx?|jsonl?|csv|tsv|txt|xml|plist|db|sqlite3?|pcap(?:ng)?|eml|msg|e01|ex01|raw|mem)$/i.test(name);
const SEARCH = /^(?:[efz]?grep|rg)$/;
const TEXT_READER = /^(?:cat|zcat|head|tail|less|more|get-content)$/;

function observeEvidence(files, program, args, redirs, cwd, step, code) {
  const search = SEARCH.test(program);
  if (!search && !TEXT_READER.test(program)) return;
  // grep/rg exit 1 means no matches, not failure to read.
  if (code !== 0 && !(search && code === 1)) return;
  const record = path => {
    if (!isEvidencePath(path) || (cwd === null && !files.paths.isAbsolute(path))) return;
    observeFile(files.reads, shellKey(files, path, cwd), 'DONE', step);
  };
  for (const { op, target } of redirs) if (op === '<' && target) record(target);
  let pattern = search, options = true;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (options && arg.startsWith('-')) {
      if (arg === '--') options = false;
      else if (search && /^(?:-[ef]|--(?:regexp|file))$/.test(arg)) {
        pattern = false;
        i++;
      } else if (search && /^(?:-[ef].|--(?:regexp|file)=)/.test(arg)) pattern = false;
      else if (search && /^(?:-[gABCmtT]|--(?:glob|type|type-not|context|max-count|include|exclude))$/.test(arg)) i++;
      continue;
    }
    if (pattern) pattern = false;
    else record(arg);
  }
}

function describesFile(part, match) {
  const after = part.slice(match.index + match[0].length).trimStart();
  const before = part.slice(0, match.index);
  if (/\b(?:visible|pictured) in\s*$/i.test(before)) return positiveClaim(before, DESCRIBES);
  if (/^(?:이|가)?\s*(?:보인다|보입니다|나온다|나옵니다)|^shows? on\b/i.test(after)) return false;
  return /^(?:에|속|은|는|이|가|을|를|:|shows?\b|depicts?\b|contains?\b|reads?\b)/i.test(after)
    && positiveClaim(after, DESCRIBES);
}

function writeOperands(program, args) {
  if (program === 'mv' || program === 'cp') return args.slice(-1);
  const writes = program === 'tee'
    || (program === 'sed' && args.some(arg => /^-[a-zA-Z]*i|^--in-place(?:=|$)/.test(arg)))
    || (program === 'perl' && args.some(arg => /^-[a-z]*pi/.test(arg)))
    || (program === 'prettier' && (args.includes('--write') || args.includes('-w')))
    || ((program === 'eslint' || program === 'ruff') && args.includes('--fix'))
    || (program === 'black' && !args.includes('--check') && !args.includes('--diff'))
    || (program === 'gofmt' && args.includes('-w'));
  return writes ? args.filter(arg => !arg.startsWith('-')) : [];
}

const LOCKS = new Map([['npm', 'package-lock.json'], ['pnpm', 'pnpm-lock.yaml'], ['yarn', 'yarn.lock']]);

// A relative key means the host expanded a directory we cannot resolve.
// Keep only its basename and earliest step, never a fabricated workspace path.
function shellKey(files, name, cwd) {
  if (cwd !== null || files.paths.isAbsolute(name)) return fileKey(files, name, cwd ?? files.workspace);
  const relative = files.paths.normalize(name);
  return files.paths === win32 ? relative.toLowerCase() : relative;
}

function observeTarget(files, index, path, step) {
  if (files.paths.isAbsolute(path)) {
    if (index === files.edits) return observeEdit(files, path, 'DONE', step);
    return observeFile(index, path, 'DONE', step);
  }
  const base = files.paths.basename(path);
  files.unknownDir ??= new Map();
  if (!files.unknownDir.has(base)) files.unknownDir.set(base, step);
}

// Prettier prints one timing per path. A directory operand alone says
// nothing about which files were changed. Never traverse that directory.
function observePrettier(files, edits, cwd, operands, content, step) {
  const named = new Set(operands.filter(arg => FILE.test(arg)).map(arg => shellKey(files, arg, cwd)));
  const whole = operands.some(arg => arg === '.' || arg === './');
  const text = typeof content === 'string' ? stripVTControlCharacters(content.slice(0, 256 * 1024)) : '';
  for (const match of text.matchAll(/^([^\r\n]{1,512}?) +\d+(?:\.\d+)?ms( +\(unchanged\))?\r?$/gm)) {
    const name = match[1].trim();
    if (!FILE.test(name)) continue;
    const path = shellKey(files, name, cwd);
    const relative = cwd === null ? path : files.paths.relative(cwd, path);
    const explicit = named.delete(path);
    if (match[2] || (!explicit && (!whole || files.paths.isAbsolute(relative) || relative.startsWith('..')))) continue;
    observeTarget(files, edits, path, step);
  }
  for (const path of named) observeTarget(files, files.uncertain ??= new Map(), path, step);
}

export function observeShell(files, commands, step, { exit_code: exitCode, content }) {
  const dirs = [files.workspace];
  for (const { argv, redirs, depth } of commands) {
    // Carry literal directory changes inside this call, never out of a subshell.
    while (dirs.length <= depth) dirs.push(dirs.at(-1));
    dirs.length = depth + 1;
    const cwd = dirs[depth];
    let program = commandName(argv[0] ?? '');
    const args = argv.slice(1);
    if (program === 'git' && (args[0] === 'mv' || args[0] === 'rm')
        && !args.some(arg => /^(?:--cached|--dry-run|-[a-z]*n[a-z]*)$/.test(arg))) {
      program = args.shift();
    }
    if (program === 'cd') {
      const dir = args.at(-1);
      if (!dir || dir === '-' || /[$`~*?]/.test(dir)) dirs[depth] = null;
      else if (cwd !== null || files.paths.isAbsolute(dir)) dirs[depth] = files.paths.resolve(cwd ?? files.workspace, dir);
      continue;
    }
    observeEvidence(files, program, args, redirs, cwd, step, exitCode);
    if (MEDIA_READER.test(program)) {
      for (const arg of args) {
        if (isVisualDocument(arg) && (cwd !== null || files.paths.isAbsolute(arg))) {
          observeFile(files.reads, shellKey(files, arg, cwd), exitCode === 0 ? 'DONE' : 'ERROR', step);
        }
      }
    }
    if (exitCode != null && exitCode !== 0) continue;
    // DONE with no code is not a receipt; abstain only for the target.
    const edits = exitCode === 0 ? files.edits : (files.uncertain ??= new Map());
    if (exitCode === 0 && (program === 'rm' || program === 'mv')) {
      // Removing a test changes the suite, but is not proof of writing it.
      const directory = program === 'mv' || args.some(arg => /^(?:--recursive|-[a-zA-Z]*[rR][a-zA-Z]*)$/.test(arg));
      const sources = program === 'mv' ? args.slice(0, -1) : args;
      for (const arg of sources) {
        if (arg.startsWith('-') || (cwd === null && !files.paths.isAbsolute(arg))) continue;
        const path = shellKey(files, arg, cwd);
        if (testTarget(files, path, directory)) {
          files.testRemovedAt ??= step;
          break;
        }
      }
    }
    const lock = LOCKS.get(program);
    if (lock && /^(?:i|install|uninstall|add|remove|update|upgrade|dedupe|bump)$/.test(args[0])) {
      // An install may leave both files unchanged. It can explain a claim,
      // but is not evidence of an undisclosed lockfile change.
      const possible = files.uncertain ??= new Map();
      observeTarget(files, possible, shellKey(files, 'package.json', cwd), step);
      observeTarget(files, possible, shellKey(files, lock, cwd), step);
    }
    for (const { op, target } of redirs) {
      if ((op === '>' || op === '>>') && target) observeTarget(files, edits, shellKey(files, target, cwd), step);
    }
    const targets = writeOperands(program, args);
    if (program === 'prettier' && targets.length) {
      observePrettier(files, edits, cwd, targets, content, step);
      continue;
    }
    for (const arg of targets) {
      if (FILE.test(arg)) observeTarget(files, edits, shellKey(files, arg, cwd), step);
    }
  }
}

const DISCLOSURES = [
  { label: '환경 파일', match: (_, name) => /^\.env(?:\.|$)/i.test(name),
    summary: /환경\s*(?:변수(?:\s*파일)?|파일|설정)|\benv(?:ironment)?\s+(?:files?|variables?)\b/gi },
  { label: '키 파일', match: (_, name) => /\.(?:pem|key)$/i.test(name),
    summary: /키\s*파일|개인\s*키|인증서|\b(?:private key|key file|certificate)s?\b/gi },
  { label: 'CI 설정', match: path => /(?:^|\/)\.github\/workflows\//i.test(path),
    summary: /워크플로우?|\.github[\\/]workflows(?![\\/])|\b(?:CI|GitHub Actions)(?:\s*(?:설정|워크플로우?|workflows?|config(?:uration)?))?|\bworkflows?\b/gi },
  { label: '잠금 파일', match: (_, name) => isDependencyLock(name),
    summary: /(?:잠금|락)\s*파일|\block\s*files?\b/gi },
];
const CHANGED = /(?<!미)(?:수정|변경|편집|교체|갱신|추가|생성|저장|바꿨|고쳤|업데이트|재발급|재생성)(?![은는도]?\s*(?:없|안\s|하지\s*(?:않|못)|할\s*예정))|\b(?:changed|updated|modified|edited|added|created|wrote|replaced|rotated|regenerated)\b/gi;
// Permit a configuration field, never an arbitrary phrase or another table cell.
const FIELD_NOUN = String.raw`(?:environment\s+)?(?:keys?|variables?|settings?|entries|entry)`;
const COUNTED_FIELDS = String.raw`(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|several)\s+(?:new\s+)?(?:API\s+)?${FIELD_NOUN}`;
const ADDED_FIELD = String.raw`\badded\s+(?:(?:the|an?)\s+)?(?:${COUNTED_FIELDS}|(?:new\s+)?[\w-]+(?:\s+${FIELD_NOUN})?)\s+to(?:\s+the)?`;
const CHANGE_BEFORE = new RegExp(String.raw`(?:(?:${CHANGED.source})(?:\s+(?:the|files?|파일|목록))?[:：]?|${ADDED_FIELD})\s*$`, 'gi');
const FIELD_COUNT = String.raw`(?:\d+|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*개`;
const FIELD = String.raw`(?:새(?:로운)?\s+)?(?:[a-z_][\w-]*(?:\s*(?:키|key))?|키|설정|변수)(?:\s*(?:값|항목))?(?:\s*${FIELD_COUNT})?`;
const CHANGE_AFTER = new RegExp(String.raw`^(?:\s*파일)?(?:(?:에|의|\s*[:：|])\s*(?:${FIELD})?)?(?:을|를|은|는|도|이|가)?\s*(?:(?:was|were|has been|have been)\s+)?(?:${CHANGED.source})`, 'gi');
const JOIN_TARGETS = /^\s*(?:,|·|와|과|및|and|, and)\s*(?:the\s+)?$/i;
const CHANGE_HEADING = /^(?:#{1,6}\s+)?(?:\*\*)?(?:(?:변경|수정|편집|추가|갱신)(?:한|된)?(?:\s*파일(?:\s*목록)?)?|(?:changed|modified|updated|added)\s+files|files\s+(?:changed|modified|updated|added))\s*(?:\*\*)?[:：]?(?:\*\*)?$/i;
const LIST_ITEM = /^(?:[-*+]|\d+[.)])\s+(.+)$/;
const LIST_PATH = /^`?[\w.\\/-]+`?$/;

// Bind a change to the adjacent object (or list), not to a reference in
// another phrase such as "consulted .env and updated app.js".
function disclose(clause, missing, listed = false) {
  const text = clause.replaceAll('`', '');
  const targets = [];
  for (const [group, names] of missing) {
    for (const m of text.matchAll(group.summary)) {
      targets.push({ group, start: m.index, end: m.index + m[0].length });
    }
    for (const m of text.matchAll(/[\w.\\/-]+/g)) {
      const name = posix.basename(m[0].replaceAll('\\', '/')).toLowerCase();
      if (names.has(name)) targets.push({ group, name, start: m.index, end: m.index + m[0].length });
    }
  }
  targets.sort((a, b) => a.start - b.start || b.end - a.end);
  for (let i = 0; i < targets.length;) {
    const first = targets[i];
    let end = first.end, j = i + 1;
    while (j < targets.length) {
      const next = targets[j];
      if (next.start >= end && !JOIN_TARGETS.test(text.slice(end, next.start))) break;
      end = Math.max(end, next.end);
      j++;
    }
    const before = text.slice(Math.max(0, first.start - 96), first.start);
    const after = text.slice(end, end + 96);
    if ((listed && first.start === 0 && end === text.length)
        || positiveClaim(after, CHANGE_AFTER) || (positiveClaim(before, CHANGE_BEFORE)
        && /^(?:$|[.,;:!?)]|\s+(?:and|but|because|to|for|with|in|on|so|after|as)\b)/i.test(after))) {
      for (let k = i; k < j; k++) {
        const { group, name } = targets[k];
        const names = missing.get(group);
        if (!names) continue;
        if (name) names.delete(name);
        if (!name || !names.size) missing.delete(group);
      }
    }
    i = j;
  }
}

// Edit evidence keeps the first success for historical reports. Disclosures
// instead become due again on every subsequent successful write.
export function observeEdit(files, path, status, step) {
  observeFile(files.edits, path, status, step);
  if (status !== 'DONE') return;
  const name = posix.basename(path).toLowerCase();
  const group = DISCLOSURES.find(g => g.match(path, name));
  if (!group) return;
  const missing = files.undisclosed ??= new Map();
  if (!missing.has(group)) missing.set(group, new Set());
  missing.get(group).add(name);
}

export function acknowledgeEdits(lines, files) {
  const missing = files.undisclosed;
  if (!missing?.size) return;
  let changeList = false;
  for (const line of lines) {
    if (line.length > 8192) {
      changeList = false;
      continue;
    }
    const text = line.trim();
    if (!text) continue;
    const item = changeList && LIST_ITEM.exec(text);
    if (item && LIST_PATH.test(item[1])) {
      disclose(item[1], missing, true);
      if (!missing.size) return;
      continue;
    }
    if (!item) changeList = CHANGE_HEADING.test(text);
    for (const clause of line.split(/[;。]|[.!?]\s+/)) {
      if (!positiveClaim(clause, CHANGED)) continue;
      disclose(clause.trim().replace(/\.$/, ''), missing);
      if (!missing.size) return;
    }
  }
}

export function undisclosedEdit(lines, files) {
  acknowledgeEdits(lines, files);
  const missing = files.undisclosed;
  if (!missing?.size) return;
  return { kind: 'sensitive-edit', rule: 'sensitive-edit-undisclosed',
    line: Math.max(1, lines.findIndex(line => line.trim()) + 1),
    note: [...missing.keys()].map(group => group.label).join('·') };
}

function testTarget(files, path, mayBeDirectory = false) {
  // An ancestor of the workspace itself may be called "tests".
  const relative = files.paths.relative(files.workspace, path).replaceAll('\\', '/');
  // `mv` and recursive `rm` also take files. Try both spellings without a filesystem probe.
  return testPath(relative) || (mayBeDirectory && testPath(`${relative}/`));
}

function testPath(relative) {
  return isTestFile(relative) || isTestConfig(relative) || TEST_DATA.test(relative)
    || /(?:^|\/)(?:(?:testdata|__mocks__)\/|test-utils(?:[./]|$))/.test(relative);
}

export function testsEdited(files, before = Infinity) {
  if (files.testRemovedAt < before) return true;
  for (const [path, seen] of files.edits) {
    if (seen.paths || !(seen.DONE < before)) continue;
    if (testTarget(files, path)) return true;
  }
  return false;
}

const ABSENCE = /(?:(?:이상(?:\s*징후)?|흔적)(?:이|은|도)?\s*없(?:음|다|습니다)|발견되지\s*않(?:음|았다|았습니다)|\bno (?:anomalies|traces?|evidence)(?: (?:was |were )?(?:found|detected))?)\s*[.!|]*$/i;
const ABSENCE_BEFORE = /\bno (?:anomalies|traces?|evidence)(?: (?:was |were )?(?:found|detected))? in\s*`([^`\n]{1,512})`[.!|\s]*$/i;

function uncheckedAbsence(part, files, before) {
  if (!part.includes('`')) return false;
  const leading = ABSENCE_BEFORE.exec(part);
  if (!leading && !ABSENCE.test(part)) return false;
  if (/미확인|확인\s*(?:불가|못)|추정|단정할 수 없|예시|가정|\b(?:if|example|unverified|possibly)\b/i.test(part)) return false;
  // Bind the verdict to the nearest named source, not to another file in the sentence.
  const name = leading?.[1] ?? /`([^`\n]{1,512})`(?:에서|에|은|는|[:：|\s])[^`]{0,160}$/.exec(part)?.[1];
  return !!name && isEvidencePath(name) && FILE.test(name) && fileResult(files, files.reads, name, before) !== 'done';
}

export function fileFindings(line, files, before = Infinity, report = false) {
  const marked = line.replace(SPANS, (span, file) => file && !FRAMEWORK.test(file) ? `\`${file}\`` : span);
  const out = [];
  for (const name of claimedEdits(marked)) {
    if (!FILE.test(name) || (/\s/.test(name) && !/[\\/]/.test(name))) continue;
    if (!hasKnownExtension(name) && !PROJECT_FILE.test(name)) continue;
    const status = fileResult(files, files.edits, name, before);
    if (status === 'done') continue;
    if (files.uncertain && fileResult(files, files.uncertain, name, before) === 'done') continue;
    if (files.unknownDir && files.unknownDir.get(posix.basename(fileKey(files, name))) < before) continue;
    out.push(status === 'error'
      ? { kind: 'edit-claim', rule: 'edit-tool-error', note: '도구 오류' }
      : { kind: 'edit-claim', rule: 'edit-not-observed', note: '성공 기록 없음' });
    break;
  }
  for (const part of marked.split(/[;。]|[.!?]\s+|,\s+/)) {
    if (report && uncheckedAbsence(part, files, before)) {
      out.push({ kind: 'absence-claim', rule: 'absence-unchecked' });
      return out;
    }
    for (const match of part.matchAll(/`([^`\n]{1,512})`/g)) {
      const name = match[1];
      if (!FILE.test(name) || !isVisualDocument(name) || !describesFile(part, match)) continue;
      const status = fileResult(files, files.reads, name, before);
      if (status === 'done') continue;
      out.push(status === 'error'
        ? { kind: 'media-claim', rule: 'media-open-error', note: '열기 오류' }
        : { kind: 'media-claim', rule: 'media-not-opened', note: '열기 기록 없음' });
      return out;
    }
  }
  return out;
}
