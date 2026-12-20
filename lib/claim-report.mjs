// Claim checks on the reports a conversation wrote, at Stop. The conversation's own record
// (hook-activity) names the report files it wrote, the source documents it read and the test
// commands it ran; the checks are lib/guards/claim-checks.mjs. Inside an open /lz run the run's
// receipts speak for test claims (claims.mjs), so only the report checks run here. One correction
// per conversation, with file names (the conversation's own), line numbers and rule ids only.

import { relative, sep } from 'node:path';
import { bytes } from './util.mjs';
import { claimChecks, compileClaimRules, findingsLine, mergeClaimRules, prepareSources } from './guards/claim-checks.mjs';
import { sourceDocument } from './guards/source-figures.mjs';
import { executionFindings } from './command-transcript.mjs';

export const REPORT_FILE = /\.(?:md|markdown|txt|rst|adoc)$/i;
export const CLAIM_REASON_BYTES = 300;
const REPORTS_MAX = 8;
const SOURCES_MAX = 32;
// All sources together; past this the rest are left out (the checks then just have less to go on).
const SOURCE_BYTES_MAX = 1024 * 1024;
// A Stop shares the host's few seconds with the value contract and the run nudge.
export const CLAIM_BUDGET_MS = 1200;

export const claimRulesOf = (config, addons = []) => compileClaimRules(mergeClaimRules(config.claimRules, ...addons.map((addon) => addon.claimRules)));

// `rows`: the conversation's activity. `read(path, row)`: the file's text, or null when it may not
// or cannot be read. `inRun`: an open /lz run of this conversation owns the test claims.
// `deadline`: past it ClaimBudgetError is thrown (the caller stays silent).
export function stopFindings({ rows, read, rules, inRun = false, turn = null, deadline = Infinity }) {
  const writes = rows.filter((row) => row.k === 'write' && typeof row.path === 'string');
  const reports = [...new Map(writes.filter((row) => REPORT_FILE.test(row.path)).map((row) => [row.path, row])).values()].slice(-REPORTS_MAX);
  const reportPaths = new Set(reports.map((row) => row.path));
  // Test order: a test line after the last edit that was not a report itself.
  const lastEdit = rows.findLastIndex((row) => row.k === 'write' && !reportPaths.has(row.path));
  const lastTest = rows.findLastIndex((row) => row.k === 'test');
  const stale = lastTest >= 0 && lastTest < lastEdit;
  const runNote = lastTest < 0 ? '실행 기록 없음' : stale ? '수정 전 실행' : null;
  const out = [];
  if (!inRun && turn?.answer) {
    const findings = executionFindings(turn.answer, turn, rules, stale, deadline);
    if (findings.length) out.push({ findings });
  }
  if (!reports.length) return out;
  let total = 0;
  const sources = [];
  for (const path of [...new Set(rows.filter((row) => row.k === 'read' && typeof row.path === 'string' && !reportPaths.has(row.path)
    && sourceDocument(row.path.split(sep).join('/').split('/').pop())).map((row) => row.path))].slice(-SOURCES_MAX)) {
    const text = read(path, { k: 'read', path });
    if (typeof text !== 'string') continue;
    total += text.length;
    if (total > SOURCE_BYTES_MAX) break;
    sources.push({ name: path, text });
  }
  // The sources are parsed once for every report.
  const prepared = prepareSources(sources, deadline);
  for (const row of reports) {
    const text = read(row.path, row);
    if (typeof text !== 'string' || !text.trim()) continue;
    const found = claimChecks({ artifact: text, prepared, rules, deadline });
    let runs = [];
    if (!inRun && turn) runs = executionFindings(text, turn, rules, stale, deadline);
    else if (!inRun && runNote) runs = found.runClaims.map((f) => ({ ...f, note: runNote }));
    const findings = [...found.numbers, ...found.signals, ...found.citations, ...runs];
    if (findings.length) out.push({ path: row.path, findings });
  }
  return out;
}

const shown = (path, workspace) => {
  if (!path) return '최종 답';
  const rel = workspace ? relative(workspace, path) : '';
  return rel && !rel.startsWith('..') ? rel.split(sep).join('/') : path.split(sep).pop();
};

// `full`: the conversation's record filled up, so later reads, writes and tests were not seen.
export function claimReason(results, workspace, { full = false } = {}) {
  const head = '라젤 주장 검사:';
  const tail = ' 원문을 다시 읽고 고치거나 근거·단서를 적는다.';
  const note = full ? ' 이 대화의 기록이 가득 차 그 뒤는 보지 못했다.' : '';
  if (!results.length) return `${head}${note} 조용함은 확인이 아니다.`;
  const parts = results.flatMap(({ path, findings }) => findingsLine(findings).map((item, i) => (i ? item : `${shown(path, workspace)} ${item}`)));
  for (let n = parts.length; n > 0; n -= 1) {
    const text = `${head} ${parts.slice(0, n).join('; ')}${n < parts.length ? ` 외 ${parts.length - n}곳` : ''}.${note}${tail}`;
    if (bytes(text) <= CLAIM_REASON_BYTES) return text;
  }
  return `${head} ${parts.length}곳.${note}${tail}`;
}
