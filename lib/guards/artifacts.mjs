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
    } else if (EVIDENCE_EXT.test(hit.span) && madePath(lines[hit.line - 1] ?? '', hit.span) && Number.isFinite(opened) && stat.mtimeMs < opened - SLACK_MS) {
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

// A deletion concerns its own object. In particular, "removed a typo"
// says nothing about a file just saved. Keep explicit same-object cleanup.
const REMOVED_BEFORE = /\b(?:removed?|deleted?|renamed?|moved?|cleaned)\s+(?:the\s+)?$/i;
const REMOVED_AFTER = /^(?:을|를|은|는|도)?\s*(?:(?:만들었다가|생성했다가|저장했다가)\s*)?(?:지우|지웠|치웠|정리했|삭제|제거|옮기|옮겼|이름을 바꿨)|^\s*(?:was |were )?(?:removed|deleted|renamed|moved)\b/i;
const CLEANED_UP = /^\s*(?:,|and|;)\s*(?:then\s+)?(?:removed|deleted|renamed|moved|cleaned up)\s+(?:it|them)\b|^(?:을|를|은|는|도)?\s*(?:만들|생성하|저장하)고\s*(?:나서\s*)?(?:지웠|삭제했|제거했|정리했)/i;
const ABSENT = /^(?:이|가|은|는|도)?\s*없|^\s*(?:(?:is|was)\s+(?:missing|absent|not)|(?:does|did)\s*n[o']t\s+exist)\b/i;

function madePath(line, span) {
  // Mentions of the same path are ordered: a later deletion retires the
  // output, while a later creation still needs to be there.
  let made = false;
  for (const match of line.matchAll(PATH_LIST)) {
    if (!match[0].includes('`' + span + '`')) continue;
    const before = line.slice(0, match.index);
    const after = line.slice(match.index + match[0].length);
    if (REMOVED_AFTER.test(after) || REMOVED_BEFORE.test(before) || CLEANED_UP.test(after)) {
      made = false;
      continue;
    }
    if (ABSENT.test(after)) continue;
    // Do not borrow a verb from an adjacent path's clause.
    const boundary = /\band\b|[,;]|(?<=[가-힣]고)\s+/i;
    const left = before.split('`').at(-1).split(boundary).at(-1);
    const right = after.split('`')[0].split(boundary)[0];
    made ||= addition(before, after) || isMade(left) || isMade(right);
  }
  return made;
}

export function failedArtifacts(text, hits, context, suspect = retraceArtifacts(text, hits, context)) {
  const lines = String(text ?? '').split(/\r?\n/);
  const made = hit => madePath(lines[hit.line - 1] ?? '', hit.span);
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
const ADDED_BEFORE = /(?:\b(?:added|created|generated)\s+(?:the\s+)?|(?:추가했|생성했|만들었)(?:다|습니다)[ \t]*[:：][ \t]*|(?<!`(?:을|를|은|는|도|에서)?[ \t]*)(?:추가했|생성했|만들었)(?:다|습니다)[ \t]*)$/gi;
const ADDED_AFTER = /^(?:을|를|은|는|도)?\s*(?:(?:추가|생성)(?:했|함|됨|\s*완료)|만들었)|^\s*(?:(?:was|were|has been|have been)\s+)?(?:added|created|generated)\b/gi;

function addition(before, after) {
  // Adding an existing path to a list does not change the file.
  if (/\badded\s+(?:the\s+)?$/i.test(before) && /^\s+to\b/i.test(after)) return false;
  return positiveClaim(before, ADDED_BEFORE) || positiveClaim(after, ADDED_AFTER);
}

function* changes(line) {
  for (const match of line.matchAll(PATH_LIST)) {
    const before = line.slice(0, match.index);
    const after = line.slice(match.index + match[0].length)
      .replace(/^\s*파일(?=[을를은는도]|에서|\s)/, '')
      .replace(/^((?:을|를|은|는|도|에서)?\s*)(?:같은\s*방식으로|동일하게|마찬가지로)\s*/, '$1');
    const edit = positiveClaim(before, EDIT_BEFORE) || positiveClaim(after, EDIT_AFTER) || positiveClaim(after, APPLIED);
    if (edit || addition(before, after)) {
      for (const [, span] of match[0].matchAll(/`([^`]+)`/g)) yield { span, edit };
    }
  }
}

export function* claimedEdits(line, includeAdditions = true) {
  for (const { span, edit } of changes(line)) if (edit || includeAdditions) yield span;
}

// `unlisted(path)`: an edit the listing cannot show, because git ignores the file.
export function unbackedEdits(text, hits, touched, unlisted = () => false) {
  const paths = new Map(hits.filter(hit => hit.type === 'path').map(hit => [hit.span, hit]));
  const missing = new Set();
  if (!paths.size) return missing;
  // A deleted file has no place in the workspace any more, only its name; a folder is edited by what is in it.
  const edited = (path) => touched?.has(path) || [...touched ?? []].some((file) => file.startsWith(`${path.replace(/\/$/, '')}/`));
  for (const line of text.split('\n')) {
    for (const { span, edit } of changes(line)) {
      const hit = paths.get(span);
      // Missing additions belong to failedArtifacts. A present addition
      // can only be contradicted by a known opening inventory.
      if (!hit || (!edit && (!touched || !hit.found))) continue;
      const path = hit.where ?? span.replace(/^\.\//, '');
      if (!edited(path) && !unlisted(path)) missing.add(span);
    }
  }
  return missing;
}
