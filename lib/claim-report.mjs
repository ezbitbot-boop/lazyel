// Claim checks on the reports a conversation wrote, at Stop. The conversation's own record
// (hook-activity) names the report files it wrote, the source documents it read and the test
// commands it ran; the checks are lib/guards/claim-checks.mjs. Inside an open /lz run the run's
// receipts speak for test claims (claims.mjs), so only the report checks run here. One correction
// per conversation, with file names (the conversation's own), line numbers and rule ids only.

import { bytes, sha256 } from './util.mjs';
import { ClaimBudgetError, claimChecks, compileClaimRules, findingsLine, lineReferences, mergeClaimRules, prepareSources, proseLines } from './guards/claim-checks.mjs';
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
// Reports looked into for markers before the last REPORTS_MAX are taken, and how many with markers are checked.
const REPORTS_SCAN = 256, MARKED_MAX = 64;
const MARKED = /\[(?:fact|verdict|source:)/;
const SOURCES_MAX = 32;
// All sources together; past this the rest are left out (the checks then just have less to go on).
const SOURCE_BYTES_MAX = 1024 * 1024;
// A Stop shares the host's few seconds with the value contract and the run nudge.
// By the clock. An idle machine takes half a second for a report of 400 lines, a busy one many times that, and a
// report that was not checked is worse than a turn that ends later. The host ends the Stop hook after 15 s (hooks.json):
// HOOK_MS is what this check may use of it, with the time the process took to start. The sentence checks only
// leave notes, and nobody waits longer for those.
export const CLAIM_BUDGET_MS = 10_000, HOOK_MS = 12_000, NOTES_MS = 1200;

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

const publicFinding = ({ block, ...f }) => block ? f : { ...f, advisory: true };
function graded(marked, findings) {
  if (!findings?.length) return marked.findings.map(publicFinding);
  const decided = new Set(marked.verified);
  for (const f of marked.findings) if (f.rule !== 'unmarked-value') decided.add(f.line);
  const kept = findings.filter(f => !VALUE_KINDS.has(f.kind) || !decided.has(f.line)).map(({ record, ...f }) => ({ ...f, advisory: true }));
  // One note for a line is enough: what a sentence rule found says more than "no marker".
  const noted = new Set(kept.map(f => f.line));
  return [
    ...marked.findings.filter(f => f.rule !== 'unmarked-value' || !noted.has(f.line)).map(publicFinding),
    ...kept,
  ];
}

// `read(path, row)` returns text, a missing-file result, or null when unavailable.
// `inRun`: an open /lz run owns the test claims; `evidence` still supplies its markers.
// After checking every marker, `seen` receives each text and its verified lines (path null for
// the final answer). A live Stop can supply `onAdvisoryTimeout` to keep those marker results
// if only the sentence checks run out of time, and `onCut` to keep the wrong lines found when the marker checks
// do; otherwise expiry throws ClaimBudgetError. `notesBy`: an earlier end for the sentence checks.
export function stopFindings({ rows, read, rules, inRun = false, transcript = null, evidence = transcript, deadline = Infinity, workspace = '', seen = null, onAdvisoryTimeout = null, onCut = null, notesBy = deadline }) {
  const until = (limit) => () => { if (Date.now() > limit) throw new ClaimBudgetError('주장 검사 시간 초과'); };
  const checkTime = until(deadline), checkNotes = until(notesBy);
  checkTime();
  const writes = rows.filter((row) => row.k === 'write' && typeof row.path === 'string');
  // The last ones written: a report written again stands where it was written last.
  const latest = new Map();
  for (const row of writes) if (REPORT_FILE.test(row.path)) { const { name } = sourceIdentity(row.path); latest.delete(name); latest.set(name, row); }
  const answer = (inRun || !transcript ? evidence : transcript)?.answer;
  // The last ones written, any the final answer names wherever they stand, and before the last ones those that carry
  // markers: a report with markers is not left out for the notes written after it (`notes/case-9.md`). One that is
  // left out all the same (more of them than are checked, or written too long before) is named in the record as not
  // checked (`report-unchecked`), never passed over in silence.
  const recent = [...latest], opened = new Map(), unchecked = [];
  const keep = new Set(recent.slice(-REPORTS_MAX).map(([key]) => key));
  const leafOf = (path) => path.replaceAll('\\', '/').split('/').pop();
  const named = (row) => typeof answer === 'string' && answer.includes(leafOf(row.path));
  let marked = 0;
  const older = recent.slice(0, -REPORTS_MAX).reverse();
  for (const [index, [key, row]] of older.entries()) {
    if (named(row)) { keep.add(key); continue; }
    if (index >= REPORTS_SCAN || marked >= MARKED_MAX || Date.now() > deadline) { unchecked.push(row); continue; }
    const text = read(row.path, row);
    opened.set(key, text);
    if (typeof text === 'string' && MARKED.test(text)) { keep.add(key); marked += 1; }
  }
  const reports = recent.filter(([key]) => keep.has(key));
  const reportPaths = new Set(reports.map(([key]) => key));
  const files = transcript?.latest.files;
  const texts = [];
  if (answer) texts.push({ text: answer });
  for (const [key, row] of reports) {
    checkTime();
    const text = opened.has(key) ? opened.get(key) : read(row.path, row);
    if (typeof text !== 'string' || !text.trim()) continue;
    // Align activity and transcript names only for comparison, never for opening the file.
    const written = transcript?.reports.get(fileKey(files, row.path));
    texts.push({ key, row, text, written });
  }
  // Only this pass can block. Spend the budget on every report and the final answer before
  // starting any sentence checks.
  const store = texts.length && evidence?.records ? evidenceStore(evidence.records, { workspace, deadline }) : null;
  for (const entry of texts) {
    if (onCut && Date.now() > deadline) { entry.marked = { findings: [], verified: new Set(), hasMarker: null, cut: true }; continue; }
    checkTime();
    const { text, row, written } = entry;
    const at = written || (row && evidence?.reports.get(fileKey(evidence.latest.files, row.path)));
    entry.marked = store ? evidenceFindings({ report: text, store, before: at?.before ?? Infinity, deadline, document: Boolean(row) })
      : { findings: [], verified: new Set() };
  }
  const cut = texts.some(({ marked }) => marked.cut);
  // Every marker looked at, only late: what they showed stands.
  if (!onCut) checkTime(); else if (cut) onCut();
  if (seen) for (const { text, row, marked } of texts) seen({ path: row?.path ?? null, text, verified: marked.verified, hasMarker: marked.hasMarker, cut: Boolean(marked.cut), blocked: marked.findings.filter((f) => f.block).map((f) => f.line), store });

  const pack = (sentenceNotes) => {
    const results = unchecked.map((row) => ({ path: row.path, findings: [{ line: 1, kind: 'report', rule: 'report-unchecked', advisory: true }] }));
    for (const [i, { row, marked }] of texts.entries()) {
      const findings = graded(marked, sentenceNotes?.[i]);
      if (findings.length) results.push(row ? { path: row.path, findings } : { findings });
    }
    return results;
  };
  if (cut) return pack();
  // A long conversation's record is read for its markers only (command-transcript.mjs).
  if (evidence?.light) { onAdvisoryTimeout?.(); return pack(); }
  try {
    return pack(sentenceFindings());
  } catch (error) {
    if (!(error instanceof ClaimBudgetError) || !onAdvisoryTimeout) throw error;
    onAdvisoryTimeout();
    return pack();
  }

  function sentenceFindings() {
    const notes = new Array(texts.length);
    const { order, tests, stale } = claimOrder(rows, reportPaths, files);
    let start = 0;
    if (texts[0] && !texts[0].row) {
      start = 1;
      if (!inRun) {
        checkNotes();
        notes[0] = answerNotes(transcript, rules, stale, notesBy);
      }
    }
    if (start === texts.length) {
      checkNotes();
      return notes;
    }
    let total = 0;
    const sources = [], missing = [];
    for (const doc of sourcePaths(rows, reportPaths)) {
      checkNotes();
      const text = read(doc.path, { k: 'read', path: doc.path });
      if (text?.missing) missing.push({ ...doc, missing: true });
      if (typeof text !== 'string') continue;
      total += text.length;
      if (total > SOURCE_BYTES_MAX) break;
      sources.push({ name: doc.path, text });
    }
    const prepared = prepareSources(sources, notesBy);
    const receiptDocs = missing.length ? prepared.docs.concat(missing) : prepared.docs;
    for (let i = start; i < texts.length; i++) {
      checkNotes();
      const { key, text, written } = texts[i];
      notes[i] = reportNotes({ text, key, written, order: order.get(key), tests, inRun, transcript, rules, deadline: notesBy, prepared, writes, receiptDocs });
    }
    checkNotes();
    return notes;
  }
}
// A later edit invalidates an answer, not a report written before that edit. These rows were
// noted when a call was allowed, whatever came of it. Where the transcript has the file's
// edits, it marks the run stale itself, and only for an edit that went through.
function claimOrder(rows, reportPaths, files) {
  const order = new Map();
  let tests = 0, stale = false;
  for (const row of rows) {
    if (row.k === 'test') {
      tests++;
      stale = false;
    } else if (row.k === 'write') {
      const key = sourceIdentity(row.path).name;
      if (reportPaths.has(key)) order.set(key, { tests, stale });
      else if (!files || !files.edits.has(fileKey(files, row.path))) stale = tests > 0;
    }
  }
  return { order, tests, stale };
}

function answerNotes(transcript, rules, stale, deadline) {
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
    // An explicit failed execution takes priority over a generic count disagreement.
    const failed = new Set(findings.filter(f => f.rule === 'run-exit-nonzero').map(f => f.line));
    const lines = statusOnly && proseLines(transcript.answer);
    for (const f of found.numbers) {
      if (lines && /통과|실패|\b(?:passed|failed)\b/i.test(lines[f.line - 1])) continue;
      if (!verified.has(f.line) && !failed.has(f.line)) findings.push(f);
    }
    findings.push(...found.citations);
  }
  return findings;
}

function reportNotes({ text, key, written, order, tests, inRun, transcript, rules, deadline, prepared, writes, receiptDocs }) {
  const output = !inRun && (written || order.tests === tests) ? commandNumbers(transcript?.outputs, written?.before) : undefined;
  const numericLines = written ? proseLines(text) : undefined;
  const verified = written ? new Set() : undefined;
  const quotedFields = written ? new Map() : undefined;
  const seen = written ? transcript.observationsBefore?.(written.before) : undefined;
  let runs = [];
  if (!inRun && transcript) {
    let atWrite = written;
    // Older hosts may omit the write. Align test ordinals only when the two logs agree.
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
  return [...changed, ...found.numbers, ...found.signals, ...found.citations, ...runs];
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

// Figures the report worked out itself that its own items contradict (lib/evidence/recount.mjs), asked
// about once: which side is wrong is for the source to say. Only the report's own numbers are repeated.
const FIGURES_SHOWN = 10;
export const figureHint = ({ right, why }) => `${why === 'list' ? '괄호 안을 세면' : why === 'sum' ? '식대로 셈하면' : '항목을 더하면'} ${right.toLocaleString('en-US', { maximumFractionDigits: 6 })}`;
export function figureReason(reports, workspace) {
  const parts = reports.flatMap(({ path, figures }) => figures.map((f, i) => `${i ? '' : `${path === null ? '최종 답' : shown(path, workspace)} `}${f.line}줄 ${f.text}(${figureHint(f)})`));
  const more = parts.length - FIGURES_SHOWN;
  return `라젤 계산값 확인(한 번만): 보고서의 항목과 안 맞는 계산값이 있다. ${parts.slice(0, FIGURES_SHOWN).join('; ')}${more > 0 ? ` 외 ${more}곳` : ''}. 원본에서 명령으로 다시 계산해 틀린 쪽을 고친다. 합계가 맞으면 그대로 둔다.`;
}

// Lines that stopped at what a tool showed (lib/evidence/gave-up.mjs), asked about once.
export function leftReason(reports, workspace) {
  const parts = reports.map(({ path, lines }) => `${path === null ? '최종 답' : shown(path, workspace)} ${lines.slice(0, FIGURES_SHOWN).join(', ')}줄${lines.length > FIGURES_SHOWN ? ` 외 ${lines.length - FIGURES_SHOWN}곳` : ''}`);
  return `라젤 끝까지 세기(한 번만): 세거나 다 읽지 못했다고 적은 줄이 있다. ${parts.join('; ')}. 원본 파일이 있으면 python3 스크립트로 처음부터 끝까지 읽어 세고, 사진은 열어 읽어 채운다. 자료에 정말 없으면 그대로 둔다.`;
}

// Lines that say an entry has records of one state only where the database holds others (lib/evidence/only.mjs), asked
// about once: which records the line speaks of is for its writer to say.
export function onlyReason(reports, workspace) {
  const parts = reports.flatMap(({ path, rows }) => rows.map((r) => `${path === null ? '최종 답' : shown(path, workspace)} ${r.line}줄 ${r.code} ‘${r.state}’만(${r.table}에 ${r.others.map(([state, n]) => `${state} ${n}건`).join('·')}도 있음)`));
  const more = parts.length - FIGURES_SHOWN;
  return `라젤 ‘~만’ 확인(한 번만): 그것만 있다고 적었는데 원본에 다른 상태의 기록이 있다. ${parts.slice(0, FIGURES_SHOWN).join('; ')}${more > 0 ? ` 외 ${more}곳` : ''}. 원본에서 다시 보고, 빠뜨렸으면 적고 다른 뜻이면 그대로 둔다.`;
}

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
