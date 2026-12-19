// Claim checks on the reports a conversation wrote, at Stop. The conversation's own record
// (hook-activity) names the report files it wrote, the source documents it read and the test
// commands it ran; the checks are lib/guards/claim-checks.mjs. Inside an open /lz run the run's
// receipts speak for test claims (claims.mjs), so only the report checks run here. One correction
// per conversation, with file names (the conversation's own), line numbers and rule ids only.

import { relative, sep } from 'node:path';
import { bytes } from './util.mjs';
import { claimChecks, compileClaimRules, findingsLine, mergeClaimRules } from './guards/claim-checks.mjs';
import { sourceDocument } from './guards/source-figures.mjs';

export const REPORT_FILE = /\.(?:md|markdown|txt|rst|adoc)$/i;
export const CLAIM_REASON_BYTES = 300;
const REPORTS_MAX = 8;
const SOURCES_MAX = 32;

export const claimRulesOf = (config, addons = []) => compileClaimRules(mergeClaimRules(config.claimRules, ...addons.map((addon) => addon.claimRules)));

// `rows`: the conversation's activity. `read(path, row)`: the file's text, or null when it may not
// or cannot be read. `inRun`: an open /lz run of this conversation owns the test claims.
export function stopFindings({ rows, read, rules, inRun = false }) {
  const writes = rows.filter((row) => row.k === 'write' && typeof row.path === 'string');
  const reports = [...new Map(writes.filter((row) => REPORT_FILE.test(row.path)).map((row) => [row.path, row])).values()].slice(-REPORTS_MAX);
  if (!reports.length) return [];
  const reportPaths = new Set(reports.map((row) => row.path));
  const sources = [...new Set(rows.filter((row) => row.k === 'read' && typeof row.path === 'string' && !reportPaths.has(row.path)
    && sourceDocument(row.path.split(sep).join('/').split('/').pop())).map((row) => row.path))].slice(-SOURCES_MAX)
    .map((path) => ({ name: path, text: read(path, { k: 'read', path }) })).filter((source) => typeof source.text === 'string');
  // Test order: a test line after the last edit that was not a report itself.
  const lastEdit = rows.findLastIndex((row) => row.k === 'write' && !reportPaths.has(row.path));
  const lastTest = rows.findLastIndex((row) => row.k === 'test');
  const runNote = lastTest < 0 ? '실행 기록 없음' : lastTest < lastEdit ? '수정 전 실행' : null;
  const out = [];
  for (const row of reports) {
    const text = read(row.path, row);
    if (typeof text !== 'string' || !text.trim()) continue;
    const found = claimChecks({ artifact: text, sources, rules });
    const runs = inRun || !runNote ? [] : found.runClaims.map((f) => ({ ...f, note: runNote }));
    const findings = [...found.numbers, ...found.signals, ...found.citations, ...runs];
    if (findings.length) out.push({ path: row.path, findings });
  }
  return out;
}

const shown = (path, workspace) => {
  const rel = workspace ? relative(workspace, path) : '';
  return rel && !rel.startsWith('..') ? rel.split(sep).join('/') : path.split(sep).pop();
};

export function claimReason(results, workspace) {
  const head = '라젤 주장 검사:';
  const tail = ' 원문을 다시 읽고 고치거나 근거·단서를 적는다.';
  const parts = results.flatMap(({ path, findings }) => findingsLine(findings).map((item, i) => (i ? item : `${shown(path, workspace)} ${item}`)));
  for (let n = parts.length; n > 0; n -= 1) {
    const text = `${head} ${parts.slice(0, n).join('; ')}${n < parts.length ? ` 외 ${parts.length - n}곳` : ''}.${tail}`;
    if (bytes(text) <= CLAIM_REASON_BYTES) return text;
  }
  return `${head} ${parts.length}곳.${tail}`;
}
