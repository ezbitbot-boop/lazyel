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
    } else if (EVIDENCE_EXT.test(hit.span) && isMade(lines[hit.line - 1] ?? '') && Number.isFinite(opened) && stat.mtimeMs < opened - SLACK_MS) {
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

// The claims that do not stand: a path a line says was made that is not there, and an evidence
// file that is empty or older than the run. A line that also says something was removed or moved
// names paths that are meant to be gone, and an empty file that is no evidence file
// (`__init__.py`, `.gitkeep`) may be meant to be empty: neither is one of these.
export function failedArtifacts(text, hits, context) {
  const lines = String(text ?? '').split(/\r?\n/);
  const made = (hit) => {
    const line = lines[hit.line - 1] ?? '';
    // A path the line itself says is not there is no claim that it was made.
    const after = line.split('`' + hit.span + '`')[1] ?? '';
    return isMade(line) && !REMOVED_RE.test(line) && !/^(?:이|가|은|는|도)?\s*없|^\s*(?:(?:is|was)\s+(?:missing|absent|not)|(?:does|did)\s*n[o']t\s+exist)\b/i.test(after);
  };
  // An ignored or local path may be absent without fault, but not when this run says it made it.
  const absent = hits.filter((hit) => hit.type === 'path' && (hit.found === false || (hit.found === null && ['gitignored', 'local'].includes(hit.where) && !/\.{3}|…/.test(hit.span))) && made(hit))
    .map((hit) => ({ span: hit.span, why: '만들었다는 파일이 없다' }));
  return [...absent, ...retraceArtifacts(text, hits, context).filter((item) => EVIDENCE_EXT.test(item.span))];
}

// Bind the verb to the adjacent path list, not to other references on the
// same line ("consulted `guide.md` and fixed `app.py`").
const PATH_LIST = /`[^`]+`(?:\s*(?:,|·|와|과|및|\band\b)\s*`[^`]+`)*/gi;
const EDIT_BEFORE = /\b(?:fixed|edited|modified|updated|changed|patched|rewrote|refactored)\s+(?:the\s+)?$/gi;
const EDIT_AFTER = /^(?:을|를|은|는|도|에서)?\s*(?:직접\s*)?(?:고쳤|고침|바꿨|(?:수정|변경|편집|개선|갱신|리팩터링)(?:했|함|됨|\s*완료|(?=[.,;]|$)))|^\s*(?:(?:was|were|has been|have been)\s+)?(?:fixed|edited|modified|updated|changed|patched|refactored)\b/gi;
const APPLIED = /^에(?:도|는)?\s*(?:(?:같은|동일한)\s*)?(?:(?:변경|수정)(?:사항)?|패치|수정안)?(?:을|를)?\s*적용(?:했|함|됨|\s*완료)|^\s*now\s+(?:has|have|contains?)\s+(?:the|this|that|a)\s+(?:same\s+)?(?:fix|patch|change)\b/gi;
// Without a colon, a Korean predicate after another path closes that
// clause; it does not introduce the path in the following sentence.
const ADDED_BEFORE = /(?:\b(?:added|created)\s+(?:the\s+)?|(?:고쳤|수정했|추가했)(?:다|습니다)[ \t]*[:：][ \t]*|(?<!`(?:을|를|은|는|도|에서)?[ \t]*)(?:고쳤|수정했|추가했)(?:다|습니다)[ \t]*)$/gi;
const ADDED_AFTER = /^(?:을|를|은|는|도)?\s*추가(?:했|함|됨|\s*완료)|^\s*(?:(?:was|were|has been|have been)\s+)?(?:added|created)\b/gi;

export function* claimedEdits(line, includeAdditions = true) {
  for (const match of line.matchAll(PATH_LIST)) {
    const before = line.slice(0, match.index);
    const after = line.slice(match.index + match[0].length)
      .replace(/^\s*파일(?=[을를은는도]|에서|\s)/, '')
      .replace(/^((?:을|를|은|는|도|에서)?\s*)(?:같은\s*방식으로|동일하게|마찬가지로)\s*/, '$1');
    if (positiveClaim(before, EDIT_BEFORE) || positiveClaim(after, EDIT_AFTER) || positiveClaim(after, APPLIED)
        || (includeAdditions && (positiveClaim(before, ADDED_BEFORE) || positiveClaim(after, ADDED_AFTER)))) {
      for (const [, span] of match[0].matchAll(/`([^`]+)`/g)) yield span;
    }
  }
}

// `unlisted(path)`: an edit the listing cannot show, because git ignores the file.
export function unbackedEdits(text, hits, touched, unlisted = () => false) {
  const paths = new Map(hits.filter(hit => hit.type === 'path').map(hit => [hit.span, hit.where]));
  const missing = new Set();
  if (!paths.size) return missing;
  // A deleted file has no place in the workspace any more, only its name; a folder is edited by what is in it.
  const edited = (path) => touched?.has(path) || [...touched ?? []].some((file) => file.startsWith(`${path.replace(/\/$/, '')}/`));
  for (const line of text.split('\n')) {
    for (const span of claimedEdits(line, false)) {
      if (!paths.has(span)) continue;
      const path = paths.get(span) ?? span.replace(/^\.\//, '');
      if (!edited(path) && !unlisted(path)) missing.add(span);
    }
  }
  return missing;
}
