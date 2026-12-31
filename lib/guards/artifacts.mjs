// Retracing what the report says it produced. A path named in `--did` that is an empty file, or an
// evidence file (log, json, txt, md, csv) that a line says was made but that is older than the run,
// is named for the reader. Existence alone is the existence check's job. From LAZYANTIGRAVITY's
// fact-retracing Stop guard and evidence verifier.

import { lstatSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { positiveClaim } from './claims.mjs';

const EVIDENCE_EXT = /\.(log|jsonl?|txt|md|csv|out|tsv)$/i;
// Said as done. `만들지 않았다`, `저장하면`, `생성할 예정` make nothing.
const MADE_RE = /만들(?:었|어(?!야|\s*(?:달|주))|고)|(?:생성|작성|저장|기록)(?:했|하였|됐|되었|함|됨|하고|하여|해(?!야|\s*(?:달|주))|\s*완료|(?=\s*(?:[.,;:)]|$)))|썼|남겼|뽑았|\b(?:wrote|written|created|generated|saved|produced|recorded)\b/gi;
const isMade = (line) => positiveClaim(line, MADE_RE);
// The filesystem's clock and the run's clock can differ by a moment.
const SLACK_MS = 2000;

function locate(span, workspace) {
  if (span === '~' || span.startsWith('~/')) return join(homedir(), span.slice(2));
  return isAbsolute(span) ? span : resolve(workspace, span);
}

// `hits` are checkExists results for the same text; only paths it found are looked at.
export function retraceArtifacts(text, hits, { workspace, openedAt }) {
  const lines = String(text ?? '').split(/\r?\n/);
  const opened = Date.parse(openedAt ?? '');
  const out = [];
  for (const hit of hits) {
    if (hit.type !== 'path' || hit.found !== true) continue;
    let stat;
    try {
      stat = statSync(locate(hit.where ?? hit.span, workspace));
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    if (stat.size === 0) {
      out.push({ span: hit.span, why: '빈 파일' });
    } else if (EVIDENCE_EXT.test(hit.span) && stat.mtimeMs < opened - SLACK_MS && madeHere(lines[hit.line - 1] ?? '', hit.span)) {
      out.push({ span: hit.span, why: '실행을 열기 전 파일' });
    }
  }
  return out;
}

// A previous run's log is a valid reference, but not this run's evidence.
// Only inspect metadata for a local path explicitly labelled as current.
const CURRENT_EVIDENCE = /^\s*(?:[-*]\s+)?(?:이번\s*(?:실행|시험|검사|테스트)(?:의)?\s*(?:로그|기록|증거|근거)|(?:this|current)\s+run(?:'s)?\s+(?:log|evidence))\s*[:：]\s*$/i;

export function staleRunEvidence(text, hits, { workspace, run }) {
  const limit = Date.parse(run.openedAt) - SLACK_MS;
  const stale = [];
  let lines;
  for (const hit of hits) {
    if (hit.type !== 'path' || !hit.found || !hit.where || !EVIDENCE_EXT.test(hit.where)) continue;
    lines ??= text.split(/\r?\n/);
    const line = lines[hit.line - 1];
    if (!CURRENT_EVIDENCE.test(line.slice(0, line.indexOf('`' + hit.span + '`')))) continue;
    const path = join(workspace, hit.where);
    try {
      if (realpathSync.native(path) !== path) continue;
      const stat = lstatSync(path);
      if (stat.isFile() && stat.mtimeMs < limit) stale.push(hit);
    } catch {
      // A missing path does not establish the age of an artifact.
    }
  }
  return stale;
}

const REMOVED_RE = /지우|지웠|치웠|정리(?:했|하고)|삭제|제거|옮기|옮겼|이름을 바꾸|이름을 바꿨|\b(?:removed?|deleted?|renamed?|moved?|cleaned)\b/i;
// A removal that names another file as its object: `old.md`를 지웠고, deleted `old.md`. A folder may take the path with it.
const REMOVES_FILE = /\b(?:removed|deleted)\s+(?:the\s+)?`([^`]*\.\w+)`|`([^`]*\.\w+)`(?:을|를|은|는|도)?\s*(?:지우|지웠|삭제|제거)/gi;

// The claims that do not stand: a path a line says was made that is not there, and an evidence
// file that is empty or older than the run. A line that also says something was removed or moved
// names paths that are meant to be gone, unless what it removed is another file it names; and an
// empty file that is no evidence file (`__init__.py`, `.gitkeep`) may be meant to be empty.
export function failedArtifacts(text, hits, context, suspect = retraceArtifacts(text, hits, context)) {
  const lines = String(text ?? '').split(/\r?\n/);
  const made = (hit) => {
    const line = lines[hit.line - 1] ?? '';
    // A path the line itself says is not there is no claim that it was made.
    const after = line.split('`' + hit.span + '`')[1] ?? '';
    const others = line.replace(REMOVES_FILE, (part, before, behind) => (before ?? behind) === hit.span ? part : '');
    return isMade(line) && !REMOVED_RE.test(others) && !/^(?:이|가|은|는|도)?\s*없|^\s*(?:(?:is|was)\s+(?:missing|absent|not)|(?:does|did)\s*n[o']t\s+exist)\b/i.test(after);
  };
  // An ignored or local path may be absent without fault, but not when this run says it made it.
  const absent = hits.filter((hit) => hit.type === 'path' && (hit.found === false || (hit.found === null && ['gitignored', 'local'].includes(hit.where) && !/\.{3}|…/.test(hit.span))) && made(hit))
    .map((hit) => ({ span: hit.span, why: '만들었다는 파일이 없다' }));
  return [...absent, ...suspect.filter((item) => EVIDENCE_EXT.test(item.span))];
}

// Bind the verb to the adjacent path list, not to other references on the
// same line ("consulted `guide.md` and fixed `app.py`").
const PATH_LIST = /`[^`]+`(?:\s*(?:,|·|와|과|및|\band\b)\s*`[^`]+`)*/gi;
const EDIT_BEFORE = /(?:(?:고쳤|수정했|변경했)(?:다|습니다)\s*[:：]\s*|(?<!`(?:을|를|은|는|도|에서)?[ \t]*)(?:고쳤|수정했)(?:다|습니다)[ \t]*)$|\b(?:fixed|edited|modified|updated|changed|patched|rewrote|refactored)\s+(?:the\s+)?$/gi;
const EDIT_AFTER = /^(?:의\s*(?:코드|버그|내용))?(?:을|를|은|는|도|에서)?\s*(?:직접\s*)?(?:고쳤|고침|바꿨|(?:수정|변경|편집|개선|갱신|리팩터링)(?:했|함|됨|\s*완료|(?=[.,;]|$)))|^\s*(?:(?:was|were|has been|have been)\s+)?(?:fixed|edited|modified|updated|changed|patched|refactored)\b/gi;
const APPLIED = /^에(?:도|는)?\s*(?:(?:같은|동일한)\s*)?(?:(?:변경|수정)(?:\s*사항)?|패치|수정안)?(?:을|를)?\s*적용(?:했|함|됨|\s*완료)|^\s*now\s+(?:has|have|contains?)\s+(?:the|this|that|a)\s+(?:same\s+)?(?:fix|patch|change)\b/gi;
// Without a colon, a Korean predicate after another path closes that
// clause; it does not introduce the path in the following sentence.
const ADDED_BEFORE = /(?:\b(?:added|created)\s+(?:the\s+)?|추가했(?:다|습니다)[ \t]*[:：][ \t]*|(?<!`(?:을|를|은|는|도|에서)?[ \t]*)추가했(?:다|습니다)[ \t]*)$/gi;
const ADDED_AFTER = /^(?:을|를|은|는|도)?\s*추가(?:했|함|됨|\s*완료)|^\s*(?:(?:was|were|has been|have been)\s+)?(?:added|created)\b/gi;
// Only a statement that the file itself was created now. A name can be added to a list, and a file made earlier.
const CREATED_BEFORE = /(?:\bcreated\s+(?:the\s+)?|(?:생성했|만들었)(?:다|습니다)\s*[:：]\s*)$/gi;
const CREATED_AFTER = /^(?:을|를|은|는|도)?\s*(?:새로\s*)?(?:생성(?:했|함|\s*완료)|만들었)(?!던|다가|다고|다는|다면|는지)|^\s*(?:(?:was|were|has been|have been)\s+)?created\b/gi;
const EARLIER = /이전|지난|앞서|어제|기존|원래|전에|\b(?:previous(?:ly)?|earlier|already|before|last|existing)\b/i;

const pathLists = function* (line) {
  for (const match of line.matchAll(PATH_LIST)) {
    const before = line.slice(0, match.index);
    const after = line.slice(match.index + match[0].length)
      .replace(/^\s*파일(?=[을를은는도]|에서|\s)/, '')
      .replace(/^((?:을|를|은|는|도|에서)?\s*)(?:같은\s*방식으로|동일하게|마찬가지로)\s*/, '$1');
    yield { before, after, spans: [...match[0].matchAll(/`([^`]+)`/g)].map(([, span]) => span) };
  }
};

// An old input can precede the new output in Korean or follow it in English.
// Keep the age check if the same path also occurs as a destination.
function madeHere(line, span) {
  if (!isMade(line)) return false;
  let source = false;
  for (const { before, after, spans } of pathLists(line)) {
    if (!spans.includes(span)) continue;
    const inputFirst = /^(?:을|를)?\s*(?:참고해|참고하여|읽고|바탕으로)\s*`/.test(after) && !isMade(before);
    const inputLast = /`\s+from\s+$/i.test(before) && /^\s*[.!]?\s*$/.test(after);
    if (!inputFirst && !inputLast) return true;
    source = true;
  }
  return !source;
}

export function* claimedEdits(line, includeAdditions = true) {
  for (const { before, after, spans } of pathLists(line)) {
    if (positiveClaim(before, EDIT_BEFORE) || positiveClaim(after, EDIT_AFTER) || positiveClaim(after, APPLIED)
        || (includeAdditions && (positiveClaim(before, ADDED_BEFORE) || positiveClaim(after, ADDED_AFTER)))) yield* spans;
  }
}

function* claimedCreations(line) {
  if (EARLIER.test(line)) return;
  for (const { before, after, spans } of pathLists(line)) {
    if ((/^\s*(?:[.,;]|and\b|$)/i.test(after) && positiveClaim(before, CREATED_BEFORE)) || positiveClaim(after, CREATED_AFTER)) yield* spans;
  }
}

// Spaces alone cannot distinguish a file name from a command with arguments.
// Require the report to name this span as the target, not just mention it.
export function* fileTargets(line) {
  yield* claimedEdits(line, false);
  yield* claimedCreations(line);
  for (const { before, after, spans } of pathLists(line)) {
    if (/^에(?:도|는)?\s*(?:저장|작성|기록|남겼|썼)/.test(after) && isMade(after)) yield* spans;
    if (/\b(?:wrote|saved|generated|created)\s+(?:the\s+)?$/i.test(before) && /^\s*(?:[.,;]|from\b|$)/i.test(after) && isMade(before)) yield* spans;
  }
}

// `unlisted(path)`: an edit the listing cannot show, because git ignores the file.
export function unbackedEdits(text, hits, touched, unlisted = () => false) {
  const paths = new Map(hits.filter(hit => hit.type === 'path').map(hit => [hit.span, hit]));
  const missing = new Set();
  if (!paths.size) return missing;
  // A deleted file has no place in the workspace any more, only its name; a folder is edited by what is in it.
  const edited = (path) => touched?.has(path) || [...touched ?? []].some((file) => file.startsWith(`${path.replace(/\/$/, '')}/`));
  const check = (span) => {
    const path = paths.get(span).where ?? span.replace(/^\.\//, '');
    if (!edited(path) && !unlisted(path)) missing.add(span);
  };
  for (const line of text.split('\n')) {
    for (const span of claimedEdits(line, false)) if (paths.has(span)) check(span);
    // One that is not there belongs to failedArtifacts; one that is there is contradicted only by a known listing.
    if (touched) for (const span of claimedCreations(line)) if (paths.get(span)?.found) check(span);
  }
  return missing;
}
