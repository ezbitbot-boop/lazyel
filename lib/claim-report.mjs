// Claim checks on the reports a conversation wrote, at Stop. The conversation's own record
// (hook-activity) names the report files it wrote, the source documents it read and the test
// commands it ran; the checks are lib/guards/claim-checks.mjs. Inside an open /lz run the run's
// receipts speak for test claims (claims.mjs), so only the report checks run here. One correction
// per conversation, with file names (the conversation's own), line numbers and rule ids only.

import { bytes, sha256 } from './util.mjs';
import { claimChecks, compileClaimRules, findingsLine, lineReferences, mergeClaimRules, prepareSources, proseLines } from './guards/claim-checks.mjs';
import { matchesSource, pathsOf, sourceIdentity } from './guards/path-identity.mjs';
import { sourceDocument } from './guards/source-figures.mjs';
import { transcriptFindings } from './command-transcript.mjs';
import { fileKey } from './guards/transcript-files.mjs';
import { commandNumbers } from './guards/transcript-output.mjs';
import { observedFindings } from './guards/observed-facts.mjs';
import { evidenceFindings } from './evidence/check.mjs';
import { evidenceStore } from './evidence/store.mjs';

export const REPORT_FILE = /\.(?:md|markdown|txt|rst|adoc)$/i;
export const CLAIM_REASON_BYTES = 300;
const REPORTS_MAX = 8;
const SOURCES_MAX = 32;
// All sources together; past this the rest are left out (the checks then just have less to go on).
const SOURCE_BYTES_MAX = 1024 * 1024;
// A Stop shares the host's few seconds with the value contract and the run nudge.
export const CLAIM_BUDGET_MS = 1200;

export const claimRulesOf = (config, addons = []) => compileClaimRules(mergeClaimRules(config.claimRules, ...addons.map((addon) => addon.claimRules)));

function sourcePaths(rows, reportPaths) {
  const docs = new Map();
  for (const row of rows) {
    if (row.k !== 'read' || typeof row.path !== 'string') continue;
    const identity = sourceIdentity(row.path);
    if (reportPaths.has(identity.name) || !sourceDocument(identity.name.split('/').pop())) continue;
    docs.set(identity.name, { path: row.path, ...identity });
  }
  return [...docs.values()].slice(-SOURCES_MAX);
}

// Resolve only against observed reads. The citation itself never supplies a path to open.
// Bind a receipt to the actual report sentence, so a rejected edit cannot pin different prose.
function* passages(text, docs, deadline) {
  let remaining = 100;
  for (const [i, sentence] of proseLines(text).entries()) {
    if (Date.now() > deadline) return;
    for (const { file, start, end } of lineReferences(sentence)) {
      if (--remaining < 0) return;
      if (!(start >= 0 && start < end)) continue;
      const matches = docs.filter(doc => matchesSource(doc, file));
      if (matches.length !== 1) continue;
      const doc = matches[0];
      yield { key: sha256(JSON.stringify([doc.name, start, end, sentence])), doc, start, end, line: i + 1 };
    }
  }
}

function passageHash(lines, start, end) {
  if (!lines || end > lines.length) return null;
  const passage = lines.slice(start, end);
  for (let i = 0; i < passage.length; i++) passage[i] = passage[i].trimEnd();
  return sha256(passage.join('\n'));
}

export function citationReceipts(text, rows, report, read) {
  const docs = sourcePaths(rows, new Set([sourceIdentity(report).name]));
  const receipts = [];
  let total = 0;
  for (const { key, doc, start, end } of passages(text, docs, Date.now() + 100)) {
    if (doc.lines === undefined) {
      const source = read(doc.path);
      if (typeof source === 'string') total += bytes(source);
      if (total > SOURCE_BYTES_MAX) break;
      doc.lines = typeof source === 'string' ? source.split(/\r?\n/) : null;
    }
    const hash = passageHash(doc.lines, start, end);
    if (hash) receipts.push({ key, hash });
  }
  return receipts;
}

function changedSources(text, path, writes, docs, deadline) {
  const previous = new Map();
  for (const row of writes) {
    if (!Array.isArray(row.citations) || sourceIdentity(row.path).name !== path) continue;
    for (const receipt of row.citations) {
      if (typeof receipt?.hash === 'string') previous.set(receipt.key, receipt.hash);
    }
  }
  if (!previous.size) return [];
  const changed = new Map();
  for (const { line, key, doc, start, end } of passages(text, docs, deadline)) {
    if (!previous.has(key)) continue;
    if (doc.missing) changed.set(line, 'source-missing');
    else if (!changed.has(line) && previous.get(key) !== passageHash(doc.lines, start, end)) changed.set(line, 'source-changed');
  }
  return [...changed].map(([line, kind]) => ({ line, kind, rule: kind }));
}

// Keep all detail after the ordinal: a request item can be unfinished,
// and a number inside its description is still a factual claim.
function maskOrdinals(lines, { request = '', edited = 0 }) {
  const items = new Map();
  for (const m of request.matchAll(/^[ \t]*(\d{1,3})[.)][ \t]+(\S+)/gm)) items.set(Number(m[1]), m[2]);
  if (!edited && !items.size) return;
  for (const [i, line] of lines.entries()) {
    const ref = /^\s*(?:[-*]\s+)?(?:([1-9]\d{0,2})(?:\s*[~～–-]\s*([1-9]\d{0,2}))?번(?=\s|[은는을를:.(])|items?\s+([1-9]\d{0,2})(?:\s*(?:to|through|[-–])\s*([1-9]\d{0,2}))?\b)/i.exec(line);
    if (!ref) continue;
    const first = Number(ref[1] ?? ref[3]), last = Number(ref[2] ?? ref[4] ?? first);
    if (first > last) continue;
    const rest = line.slice(ref[0].length);
    let listed = items.size > 0;
    for (let n = first; listed && n <= last; n++) listed = items.has(n);
    if (listed && ref[1] && !ref[2] && !/^[은는을를:.(]|^\s*(?:항목|작업|요청)/.test(rest) &&
        !rest.trimStart().startsWith(items.get(first))) continue;
    const fixed = /^\s*(?:\([^()]{0,256}\)\s*)?(?:항목)?[은는을를]?\s*(?:고쳤|수정했|변경했|고침|(?:are |were )?(?:fixed|updated|changed)\b)/i.test(rest);
    if (fixed && last - first + 1 > edited) continue;
    if (listed || (!items.size && ref[2] && fixed && last <= edited)) lines[i] = rest;
  }
}

// Everything the sentence rules find is a note: it is kept for the human and never asks for a
// rewrite, whether it is about a source's wording, about what ran, or about arithmetic. Only the
// evidence check (docs/evidence-markers.md) sends a report back: a marker or citation that
// disagrees with what it points at, and a conclusion stronger than its kind of evidence.
// Kinds whose lines the evidence check takes over when it has decided them.
const VALUE_KINDS = new Set(['number', 'caveat', 'verdict', 'certainty', 'citation', 'contact', 'observed-fact']);

// `read(path, row)` returns text, a missing-file result, or null when unavailable.
// `inRun`: an open /lz run of this conversation owns the test claims.
// `deadline`: past it ClaimBudgetError is thrown (the caller stays silent).
// `evidence`: the conversation's rows for the evidence check alone. An open /lz run withholds
// `transcript` (it owns the test claims) and still has its markers checked.
// `seen`: told `{ path, text, verified }` for every text checked (path null for the final answer);
// `verified` holds the lines whose marker was recomputed and agreed.
// A finding with `advisory` is a note; the others block.
export function stopFindings({ rows, read, rules, inRun = false, transcript = null, evidence = transcript, deadline = Infinity, workspace = '', seen = null }) {
  let store;
  // Lines the evidence check decided are its own; the rest keep what the sentence rules found.
  // A report file (`path`) is a document: its unmarked values are pointed out even without markers.
  const graded = (text, findings, before, path = null) => {
    store ??= evidence?.bytes ? evidenceStore(evidence.bytes, { workspace, deadline }) : null;
    const marked = store ? evidenceFindings({ report: text, store, before, deadline, document: path !== null }) : { findings: [], verified: new Set() };
    seen?.({ path, text, verified: marked.verified, hasMarker: marked.hasMarker });
    const decided = new Set([...marked.verified, ...marked.findings.filter(f => f.rule !== 'unmarked-value').map(f => f.line)]);
    const kept = findings.filter(f => !VALUE_KINDS.has(f.kind) || !decided.has(f.line)).map(({ record, ...f }) => ({ ...f, advisory: true }));
    // One note for a line is enough: what a sentence rule found says more than "no marker".
    const noted = new Set(kept.map(f => f.line));
    return [
      ...marked.findings.filter(f => f.rule !== 'unmarked-value' || !noted.has(f.line)).map(({ block, ...f }) => (block ? f : { ...f, advisory: true })),
      ...kept,
    ];
  };
  const writes = rows.filter((row) => row.k === 'write' && typeof row.path === 'string');
  const reports = [...new Map(writes.filter(row => REPORT_FILE.test(row.path)).map(row => [sourceIdentity(row.path).name, row]))].slice(-REPORTS_MAX);
  const reportPaths = new Set(reports.map(([key]) => key));
  // A later edit invalidates an answer, not a report written before that edit. These rows were
  // noted when a call was allowed, whatever came of it. Where the transcript has the file's
  // edits, it marks the run stale itself, and only for an edit that went through.
  const files = transcript?.latest.files;
  const reportOrder = new Map();
  let tests = 0, stale = false;
  for (const row of rows) {
    if (row.k === 'test') {
      tests++;
      stale = false;
    } else if (row.k === 'write') {
      const key = sourceIdentity(row.path).name;
      if (reportPaths.has(key)) reportOrder.set(key, { tests, stale });
      else if (!files || !files.edits.has(fileKey(files, row.path))) stale = tests > 0;
    }
  }
  const out = [];
  if (!inRun && transcript?.answer) {
    const findings = transcriptFindings(transcript.answer, transcript.latest, rules, stale, deadline, transcript.scope);
    const verified = new Set();
    // The reply is not a disk artifact. Use only the bytes returned in this
    // conversation, never reopen a source path supplied by a tool.
    const seen = transcript.observationsBefore?.();
    const numericLines = proseLines(transcript.answer);
    findings.push(...observedFindings({ text: transcript.answer, transcript, rules, deadline, prior: findings, verified, seen, numericLines }));
    if (seen) {
      const sources = [...seen.sources];
      for (const { stdout, exit } of seen.commands) {
        if (exit === 0 && stdout.trim()) sources.push({ name: '', text: stdout });
      }
      const statusOnly = transcript.latest.test && !sources.some(source => /\d/.test(source.text))
        && ![...transcript.outputs.values()].some(runs => runs.some(run => run.groups.length));
      maskOrdinals(numericLines, transcript.scope ?? {});
      const found = claimChecks({ artifact: transcript.answer, numericLines, prepared: prepareSources(sources, deadline),
        output: commandNumbers(transcript.outputs), evidence: transcript.evidence, rules, deadline });
      // An explicit failed execution takes priority over a generic count
      // disagreement. A status-only test receipt carries no reference counts.
      const failed = new Set(findings.filter(f => f.rule === 'run-exit-nonzero').map(f => f.line));
      const lines = statusOnly && proseLines(transcript.answer);
      for (const f of found.numbers) {
        if (lines && /통과|실패|\b(?:passed|failed)\b/i.test(lines[f.line - 1])) continue;
        if (!verified.has(f.line) && !failed.has(f.line)) findings.push(f);
      }
      findings.push(...found.citations);
    }
    const all = graded(transcript.answer, findings, Infinity);
    if (all.length) out.push({ findings: all });
  } else if (inRun && evidence?.answer) {
    const all = graded(evidence.answer, [], Infinity);
    if (all.length) out.push({ findings: all });
  }
  if (!reports.length) return out;
  let total = 0;
  const sources = [], missing = [];
  for (const doc of sourcePaths(rows, reportPaths)) {
    const text = read(doc.path, { k: 'read', path: doc.path });
    if (text?.missing) missing.push({ ...doc, missing: true });
    if (typeof text !== 'string') continue;
    total += text.length;
    if (total > SOURCE_BYTES_MAX) break;
    sources.push({ name: doc.path, text });
  }
  // The sources are parsed once for every report.
  const prepared = prepareSources(sources, deadline);
  const receiptDocs = missing.length ? prepared.docs.concat(missing) : prepared.docs;
  for (const [key, row] of reports) {
    const text = read(row.path, row);
    if (typeof text !== 'string' || !text.trim()) continue;
    const order = reportOrder.get(key);
    // Activity may omit the drive (/work/report.md). Use the same workspace
    // resolution as history() only for comparison, never for opening the file.
    const written = !inRun && transcript?.reports.get(fileKey(files, row.path));
    const output = !inRun && (written || order.tests === tests) ? commandNumbers(transcript?.outputs, written?.before) : undefined;
    const numericLines = written ? proseLines(text) : undefined;
    const verified = written ? new Set() : undefined;
    const quotedFields = written ? new Map() : undefined;
    const seen = written ? transcript.observationsBefore?.(written.before) : undefined;
    let runs = [];
    if (!inRun && transcript) {
      let atWrite = written;
      // Older hosts may omit the write. Align test ordinals only when the
      // two logs agree on their count, never use a known later retry.
      if (!atWrite && order.tests < tests) {
        atWrite = { files: transcript.latest.files, pages: transcript.latest.pages,
          test: tests === transcript.tests.length ? transcript.tests[order.tests - 1] : undefined };
      }
      runs = transcriptFindings(text, atWrite ?? transcript.latest, rules, order.stale, deadline);
      runs.push(...observedFindings({ text, transcript, written, rules, deadline, prior: runs, verified, quotedFields, seen, numericLines }));
    }
    const found = claimChecks({ artifact: text, numericLines, observed: seen, quotedFields, prepared, rules, deadline, output,
      evidence: transcript?.evidence, before: written?.before });
    if (verified?.size) found.numbers = found.numbers.filter(f => !verified.has(f.line));
    if (!inRun && !transcript && (!order.tests || order.stale)) {
      runs = found.runClaims.map(f => ({ ...f, note: order.stale ? '수정 전 실행' : '실행 기록 없음' }));
    }
    const changed = changedSources(text, key, writes, receiptDocs, deadline);
    const at = written || evidence?.reports.get(fileKey(evidence.latest.files, row.path));
    const findings = graded(text, [...changed, ...found.numbers, ...found.signals, ...found.citations, ...runs], at?.before ?? Infinity, row.path);
    if (findings.length) out.push({ path: row.path, findings });
  }
  return out;
}

const shown = (path, workspace) => {
  if (!path) return '최종 답';
  const paths = pathsOf(path);
  const rel = workspace ? paths.relative(workspace, path) : '';
  return rel && !paths.isAbsolute(rel) && !rel.startsWith('..') ? rel.replaceAll('\\', '/') : paths.basename(path);
};

// What a finding asks for depends on what it was checked against: a source that can be read
// again, or this conversation's record of what ran, was edited, was opened or was left unsaid.
const RECORD_KINDS = new Set(['run-claim', 'edit-claim', 'media-claim', 'scope-claim', 'current-claim', 'link-claim',
  'absence-claim', 'sensitive-edit', 'test-edit', 'observed-fact']);
const EVIDENCE_KINDS = new Set(['fact', 'evidence', 'marker', 'cited', 'verdict-ceiling']);
const TAILS = {
  source: ' 원문을 다시 읽고 고치거나 근거·단서를 적는다.',
  record: ' 대화 기록과 맞지 않는다. 실제로 하거나 기록대로 고쳐 적는다.',
  both: ' 원문·대화 기록에 맞게 고치거나 근거·단서를 적는다.',
  evidence: ' 표지·인용이 가리킨 근거와 맞지 않는다. 근거대로 고치거나 모른다고 적는다 (근거 ID·조건: lazyel evidence).',
};

// The findings that block, and the notes beside them.
export function splitFindings(results) {
  const pick = (advisory) => results.map(({ path, findings }) => ({ path, findings: findings.filter(f => Boolean(f.advisory) === advisory) })).filter(r => r.findings.length);
  return { blocking: pick(false), notes: pick(true) };
}

// `full`: the conversation's record filled up, so later reads, writes and tests were not seen.
export function claimReason(results, workspace, { full = false } = {}) {
  const head = '라젤 주장 검사:';
  const kinds = results.flatMap(({ findings }) => findings.map(finding => finding.kind));
  const marked = kinds.some(kind => EVIDENCE_KINDS.has(kind));
  const record = kinds.filter(kind => !EVIDENCE_KINDS.has(kind)).map(kind => RECORD_KINDS.has(kind));
  const tail = results.some(({ findings }) => findings.some((f) => f.gap))
    ? ' 근거를 다시 확인한다 (lazyel evidence).'
    : TAILS[marked ? (record.length ? 'both' : 'evidence') : !record.includes(true) ? 'source' : record.includes(false) ? 'both' : 'record'];
  const note = full ? ' 이 대화의 기록이 가득 차 그 뒤는 보지 못했다.' : '';
  if (!results.length) return `${head}${note} 조용함은 확인이 아니다.`;
  const parts = results.flatMap(({ path, findings }) => findingsLine(findings).map((item, i) => (i ? item : `${shown(path, workspace)} ${item}`)));
  for (let n = parts.length; n > 0; n -= 1) {
    const text = `${head} ${parts.slice(0, n).join('; ')}${n < parts.length ? ` 외 ${parts.length - n}곳` : ''}.${note}${tail}`;
    if (bytes(text) <= CLAIM_REASON_BYTES) return text;
  }
  return `${head} ${parts.length}곳.${note}${tail}`;
}
