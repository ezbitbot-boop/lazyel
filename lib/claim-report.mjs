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
// Room to name the lines of a few dozen findings and say what is wrong with them, once.
export const CLAIM_REASON_BYTES = 700;
// The sentence rules read at most this many reports, the ones written last. Markers are checked in all.
const REPORTS_MAX = 8;
// How many of the last commands that may have changed a report its lines are tried against.
const CHANGES_MAX = 8;
const SOURCES_MAX = 32;
// All sources together; past this the rest are left out (the checks then just have less to go on).
const SOURCE_BYTES_MAX = 1024 * 1024;
// A Stop shares the host's few seconds with the value contract and the run nudge.
export const CLAIM_BUDGET_MS = 1200;
// Looking for an example marker among the conversation's evidence, on top of that.
const EXAMPLE_MS = 300;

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

const NOTHING = { findings: [], verified: new Set() };
// A report's path as it is on disk and as the call gave it (a linked folder, another letter case or
// Unicode form): the transcript knows the file by the second.
const namesOf = (row) => [row.path, row.as].filter((path) => typeof path === 'string');
const leafOf = (path) => String(path).normalize('NFC').split(/[\\/]/).pop();

// The writes that count. One a person was asked about does once the transcript shows that it went
// through; one that only failed there does not.
export const settledWrites = (rows, evidence) => rows.flatMap((row) => {
  const within = (reports) => namesOf(row).some((name) => reports?.has(fileKey(evidence.latest.files, name)));
  if (row.k === 'asked') return within(evidence?.reports) ? [{ ...row, k: 'write' }] : [];
  return row.k === 'write' && within(evidence?.refused) ? [] : [row];
});

const GUIDE_CALL = /^\s*(?:node\s+)?\S*lazyel(?:\.mjs)?["']?\s+evidence\b[^;&|<>\n]*(?:2>&1\s*)?$/;
// The commands of the conversation that may have changed a file: they name it (or run a script
// that does, or write a file they do not name) and do more than read.
const changing = (store, names) => {
  const leaves = names.map(leafOf).filter(Boolean);
  return store.items.filter((item) => item.tool === 'command' && item.info.grade !== 'primary' && Number.isFinite(item.at) && !GUIDE_CALL.test(item.command)
    && (item.opaque || leaves.some((leaf) => (item.made ?? item.command).normalize('NFC').includes(leaf))));
};

const MARKERS = /\[(?:fact-table|fact|verdict)\b[^\]]*\]/g;
// What a line with markers says of its evidence: the markers and the figures beside them.
const cited = (line) => JSON.stringify([line.match(MARKERS), line.replace(MARKERS, ' ').match(/\d+(?:[.,:]\d+)*/g)]);
const NUMBERED = /^\s*(?:[^\s:]+:)?\d+[:\t→|]\s?/;

// Whether a line only repeats what this conversation was shown and did not write. A marker that
// stood in a file, in the request or in the guide of `lazyel evidence` speaks of another
// conversation's evidence, or is an example of one. Any other line has to have stood in the report
// itself before this conversation wrote to it: a source's own conclusion is not evidence for itself.
function repeated(line, store, names, before) {
  const [marker] = line.match(MARKERS) ?? [];
  const probe = marker ?? line.trim();
  if (!probe) return false;
  const alike = marker ? (other) => cited(other) === cited(line) : (other) => other.trim() === probe;
  const shown = (text) => text.includes(probe) && text.split('\n').some((other) => alike(other) || alike(other.replace(NUMBERED, '')));
  if (marker && shown(store.request)) return true;
  const leaves = names.map(leafOf);
  return store.items.some((item) => item.ok && item.at < before && shown(item.text)
    && (marker && GUIDE_CALL.test(item.command ?? '') || item.grade === 'primary' && !(item.command ?? '').includes(probe)
      && (marker || item.operands.some((path) => leaves.includes(leafOf(path))))
      && !changing(store, item.operands).some((other) => other.called < item.called)));
}

// Whether a line of a report is one this conversation's file tools never put there: the user or
// another conversation wrote the file since. Spacing and markup a formatter changes do not count.
const wordsOf = (text) => text.normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '');
function foreign(line, typed) {
  const words = wordsOf(line);
  return Boolean(words) && !wordsOf(typed).includes(words) && !typed.split('\n').map(wordsOf).some((part) => part && words.includes(part));
}

// Rules that send a line back for what no output shows: where some output cannot be read back
// (`unsure`), that is not known.
const UNSHOWN = new Set(['fact-text-differs', 'verdict-overreach']);

// The evidence check of one text (`path` null for the final answer). What blocks is what this
// conversation has to answer for: its own lines, against what it had seen when it wrote them.
function markedFindings({ path, text, names }, store, evidence, deadline) {
  const check = (before) => evidenceFindings({ report: text, store, before, deadline, document: path !== null });
  const keys = names.map((name) => fileKey(evidence.latest.files, name));
  const written = Math.max(0, ...keys.map((key) => evidence.reports.get(key)?.before ?? 0));
  const later = path === null ? [] : changing(store, names).map((item) => item.called + 1).filter((before) => before > written).slice(-CHANGES_MAX);
  const typed = written ? keys.map((key) => evidence.authored?.get(key)).filter((part) => part !== undefined) : [];
  const known = typed.length > 0 && !typed.includes(null);
  const lines = text.split(/\r\n?|\n/);
  const byTool = (line) => !known || !foreign(lines[line - 1], typed.join('\n'));
  const blocked = (list) => new Set(list.filter((f) => f.block).map((f) => f.line));
  const [last, ...earlier] = [...later.reverse(), ...(written ? [written] : [])];
  let { findings, verified } = check(last ?? Infinity);
  let open = blocked(findings);
  // Which command wrote a line is not known, so a line is sent back only if it fails at every one,
  // and at the last file tool call where that call can have written it. Out of time, it is undecided.
  for (const before of earlier) {
    if (!open.size) break;
    if (Date.now() > deadline) return { findings: findings.map((f) => ({ ...f, block: false })), verified };
    const other = check(before), still = blocked(other.findings);
    const cleared = (line) => open.has(line) && !still.has(line) && (before !== written || byTool(line));
    findings = [...findings.filter((f) => !cleared(f.line)), ...other.findings.filter((f) => cleared(f.line))].sort((a, b) => a.line - b.line);
    verified = new Set([...verified, ...[...other.verified].filter(cleared)]);
    open = blocked(findings);
  }
  const theirs = new Set([...open].filter((line) => repeated(lines[line - 1], store, names, last ?? Infinity) || !later.length && !byTool(line)));
  return { findings: findings.map((f) => (theirs.has(f.line) || evidence.unsure && UNSHOWN.has(f.rule) ? { ...f, block: false } : f)), verified };
}

// A command's name put at the end of a line where a marker belongs: `… 1,619건 `/lz-evidence``, also
// after the last cell of a table row. A request may well say "`/lz-evidence` 표지를 붙여라"; the name
// itself points at nothing that can be recomputed.
const NAME_FOR_MARKER = /(?:^|[\s|(`[])((?:\/(?:lz-evidence|lz-research|lz-bench|lz|ulw)|lazyel\s+evidence)(?:\s*(?:근거\s*)?표지)?)[`\])]*\s*[|.]?\s*$/i;
const NAMES_MIN = 3;
const MARKERS_ASKED = /\/lz-evidence|근거\s*표지|\[fact\b/i;

// The lines of a report that carry such a name, where at least a few of them state a figure: a list
// of commands ends its lines with their names too.
function namedLines(text) {
  const out = [];
  let figures = 0, fence = false;
  for (const [i, line] of text.split(/\r\n?|\n/).entries()) {
    if (/^\s*(?:```|~~~)/.test(line)) { fence = !fence; continue; }
    const name = !fence && !/^\s*(?:#{1,6}\s|>)/.test(line) && !line.includes('[fact') && NAME_FOR_MARKER.exec(line);
    if (!name) continue;
    out.push(i + 1);
    if (/\d/.test(line.slice(0, name.index).replace(/^\s*(?:\d{1,3}[.)]|[-*+])\s+/, ''))) figures += 1;
  }
  return figures >= NAMES_MIN ? out : [];
}

// One marker as this conversation could write it: an evidence id, a row and a column of its own, for
// one of those lines where a cell holds the line's figure and the marker holds. The value itself is
// left to be filled in: a notice carries no cell of the data. Null without any usable evidence.
function markerExample(text, numbers, store, deadline) {
  const lines = text.split(/\r\n?|\n/), cells = new Map();
  const quoted = (name) => (/^[^\s\]"]+$/.test(name) ? name : `"${name.replace(/["\\]/g, '\\$&')}"`);
  const plain = (value) => String(value ?? '').replace(/,/g, '').trim();
  let any = null, room = 20000;
  for (const item of store.items) {
    if (room <= 0 || Date.now() > deadline) break;
    if (!item.ok || item.grade !== 'primary' || item.unseen || store.standing(item) !== 'current') continue;
    const tables = store.tablesOf(item);
    for (const [k, table] of tables.entries()) {
      const fields = (table.header ?? []).filter((name) => name !== 'line' && name !== 'text');
      const at = (row, field) => `[fact src=${item.id}${tables.length > 1 ? `.${k + 1}` : ''} row=${row.n} field=${quoted(field)} value=`;
      if (fields.length && table.rows.length) any = at(table.rows[0], fields.at(-1));
      for (const row of table.rows) for (const field of fields) {
        const value = plain(row.fields[field]);
        if (/^\d{3,}(?:\.\d+)?$/.test(value) && !cells.has(value)) cells.set(value, at(row, field));
        room -= 1;
      }
    }
  }
  let tries = 8;
  for (const n of numbers) {
    const visible = lines[n - 1].replace(NAME_FOR_MARKER, '').trimEnd();
    for (const [figure] of visible.matchAll(/(?<![\w.,-])\d[\d,]*(?:\.\d+)?(?![\w-])/g)) {
      const start = cells.get(plain(figure));
      if (!start) continue;
      if (!tries || Date.now() > deadline) return any && { marker: `${any}<그 칸의 값>]` };
      tries -= 1;
      const { verified } = evidenceFindings({ report: `${visible} ${start}${plain(figure)}]`, store, deadline, document: true });
      if (verified.has(1)) return { line: n, marker: `${start}<그 칸의 값>]` };
    }
  }
  return any && { marker: `${any}<그 칸의 값>]` };
}

// `read(path, row)` returns text, a missing-file result, or null when unavailable.
// `inRun`: an open /lz run of this conversation owns the test claims.
// `deadline`: the evidence check goes first, reports before the answer, and what it found to block
// by then is returned: neither a slow sentence rule nor a text not reached takes it back. With
// nothing to block and texts unread, ClaimBudgetError is thrown (the caller stays silent).
// `evidence`: the conversation's rows for the evidence check alone. An open /lz run withholds
// `transcript` (it owns the test claims) and still has its markers checked.
// `seen`: told `{ path, text, verified, store }` for every text checked (path null for the final
// answer); `verified` holds the lines whose marker was recomputed and agreed.
// A finding with `advisory` is a note; the others block. With something to block and nobody `seen`,
// no notes are looked for: a Stop that asks for a change says and records only what it asks for.
// `asked`: the /lz run asked for markers, as a request may. Only then a command's name in their place
// is sent back.
export function stopFindings({ rows, read, rules, inRun = false, transcript = null, evidence = transcript, deadline = Infinity, workspace = '', seen = null, asked = false }) {
  const writes = rows.filter((row) => row.k === 'write' && typeof row.path === 'string');
  const reports = new Map();
  for (const row of writes) {
    if (!REPORT_FILE.test(row.path)) continue;
    const key = sourceIdentity(row.path).name;
    const names = [...new Set([...(reports.get(key)?.names ?? []), ...namesOf(row)])];
    reports.delete(key);
    reports.set(key, { key, row, names, path: row.path });
  }
  const texts = evidence?.answer ? [{ path: null, text: evidence.answer, names: [] }] : [];
  for (const report of reports.values()) {
    const text = read(report.path, report.row);
    if (typeof text === 'string' && text.trim()) texts.push({ ...report, text });
  }
  const store = texts.length && evidence?.bytes ? evidenceStore(evidence.bytes, { workspace, deadline }) : null;
  const marked = new Map();
  let late = false;
  for (const text of texts.toSorted((a, b) => (a.path === null) - (b.path === null))) {
    if (late) break;
    let found = store ? markedFindings(text, store, evidence, deadline) : NOTHING;
    const names = store && (asked || MARKERS_ASKED.test(store.request ?? '')) ? namedLines(text.text) : [];
    if (names.length) {
      const lines = new Set(names);
      found = { ...found, names, findings: [...found.findings.filter((f) => f.rule !== 'unmarked-value' || !lines.has(f.line)),
        ...names.map((line) => ({ line, kind: 'marker', rule: 'marker-name', block: true }))].sort((a, b) => a.line - b.line) };
    }
    marked.set(text, found);
    late = Date.now() > deadline;
  }
  const blocked = [...marked.values()].some(({ findings }) => findings.some((f) => f.block));
  if (late && !blocked) throw new ClaimBudgetError('주장 검사 시간 초과');
  const checked = texts.filter((text) => marked.has(text));
  for (const text of checked) seen?.({ path: text.path, text: text.text, verified: marked.get(text).verified, store });
  let sentences = new Map();
  if (!late && !(blocked && !seen)) try {
    const whole = transcript?.late ? transcript.whole?.() : transcript;
    if (transcript && !whole) throw new ClaimBudgetError('주장 검사 시간 초과');
    sentences = sentenceFindings({ texts, writes, reportPaths: new Set(reports.keys()), rows, read, rules, inRun, transcript: whole, deadline });
  } catch (error) {
    if (!store) throw error;
  }
  return checked.map((text) => {
    const { names } = marked.get(text);
    const findings = graded(marked.get(text), sentences.get(text) ?? []);
    const example = names && !seen ? markerExample(text.text, names, store, Date.now() + EXAMPLE_MS) : null;
    return { ...(text.path === null ? {} : { path: text.path }), findings, ...(example ? { example } : {}) };
  }).filter(({ findings }) => findings.length);
}

// Lines the evidence check decided are its own; the rest keep what the sentence rules found.
// A report file is a document: its unmarked values are pointed out even without markers.
function graded(marked, findings) {
  const decided = new Set([...marked.verified, ...marked.findings.filter(f => f.rule !== 'unmarked-value').map(f => f.line)]);
  const kept = findings.filter(f => !VALUE_KINDS.has(f.kind) || !decided.has(f.line)).map(({ record, ...f }) => ({ ...f, advisory: true }));
  // One note for a line is enough: what a sentence rule found says more than "no marker".
  const noted = new Set(kept.map(f => f.line));
  return [
    ...marked.findings.filter(f => f.rule !== 'unmarked-value' || !noted.has(f.line)).map(({ block, ...f }) => (block ? f : { ...f, advisory: true })),
    ...kept,
  ];
}

// What the sentence rules find in each text, all of it notes.
function sentenceFindings({ texts, writes, reportPaths, rows, read, rules, inRun, transcript, deadline }) {
  const out = new Map();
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
      else if (!files || !namesOf(row).some(name => files.edits.has(fileKey(files, name)))) stale = tests > 0;
    }
  }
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
    out.set(texts.find(({ path }) => path === null), findings);
  }
  const documents = texts.filter(({ path }) => path !== null).slice(-REPORTS_MAX);
  if (!documents.length) return out;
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
  for (const report of documents) {
    const { key, text, names } = report;
    const order = reportOrder.get(key);
    // Activity may omit the drive (/work/report.md). Use the same workspace
    // resolution as history() only for comparison, never for opening the file.
    const written = !inRun && transcript ? names.map(name => transcript.reports.get(fileKey(files, name))).filter(Boolean).at(-1) : undefined;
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
    out.set(report, [...changed, ...found.numbers, ...found.signals, ...found.citations, ...runs]);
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
  evidence: ' 그 줄만 원본과 다시 견준다: 맞는 줄은 그대로 두고, 틀린 줄은 고치고, 모르면 확인하지 못했다고 적는다. 한 번만 고치고 답을 끝낸다. 되풀이해 검사하지 않는다 (근거 번호·열: lazyel evidence).',
};

// The findings that block, and the notes beside them.
export function splitFindings(results) {
  const pick = (advisory) => results.map((result) => ({ ...result, findings: result.findings.filter(f => Boolean(f.advisory) === advisory) })).filter(r => r.findings.length);
  return { blocking: pick(false), notes: pick(true) };
}

// What is wrong with a line, for the one who has to change it: words, not a rule's id. A model that
// was given ids went to look them up in this plugin's source.
const WRONG = {
  'fact-mismatch': '표지의 값이 근거와 다름',
  'fact-text-differs': '줄에 적은 수·날짜·이름이 표지나 근거에 없음',
  'fact-no-row': '표지가 고른 행이 근거에 없음',
  'fact-no-field': '표지의 열(field) 이름이 근거에 없음',
  'fact-reference': 'of·based가 가리킨 표지가 없거나 통과하지 못함',
  'fact-scope': '일부만 본 근거로 전체나 개수를 말함(좁힌 조건을 where에 적는다)',
  'fact-table-rows': '표의 행 수가 근거와 다름',
  'fact-unit': '단위가 근거와 다름',
  'evidence-unknown': '쓸 때까지 본 적 없는 근거 번호(src)',
  'evidence-id-check': '근거 번호의 꼬리 글자가 다름',
  'evidence-failed': '실패한 실행을 근거로 씀',
  'evidence-self-input': '직접 적은 값을 근거로 씀',
  'evidence-stale': '그 뒤 바뀐 옛 근거를 씀',
  'marker-id': '표지의 id가 겹치거나 F1 꼴이 아님',
  'marker-number': '표지의 수 표기가 틀림(쉼표·단위 없이 적는다)',
  'citation-count': '적은 개수와 인용한 줄 수가 다름',
  'total-mismatch': '합계가 항목의 합과 다름',
  'verdict-overreach': '근거보다 센 결론',
};
const wrongWith = (finding) => WRONG[finding.rule] ?? (finding.kind === 'marker' ? '표지를 읽을 수 없거나 빠진 이름이 있음' : findingsLine([{ ...finding, line: 0 }])[0].slice('0행 '.length));

// `25·26·41–43행`; past `cap` entries, how many lines are left.
function lineList(numbers, cap = Infinity) {
  const spans = [];
  for (const n of [...new Set(numbers)].sort((a, b) => a - b)) {
    if (spans.at(-1)?.[1] === n - 1) spans.at(-1)[1] = n; else spans.push([n, n]);
  }
  const size = ([from, to]) => to - from + 1;
  const left = spans.slice(cap).reduce((sum, span) => sum + size(span), 0);
  return `${spans.slice(0, cap).map(([from, to]) => (from === to ? from : `${from}${to === from + 1 ? '·' : '–'}${to}`)).join('·')}행${left ? ` 외 ${left}줄` : ''}`;
}

// The lines whose markers or citations are sent back, all of them by number under what is wrong with
// them. Where even that is too long, the longest lists are cut and say how many lines are left.
function evidenceReason(results, workspace, note) {
  const parts = [], names = [];
  for (const { path, findings, example } of results) {
    const groups = new Map();
    for (const finding of findings) {
      const wrong = finding.rule === 'marker-name' ? null : wrongWith(finding);
      groups.set(wrong, [...(groups.get(wrong) ?? []), finding.line]);
    }
    const named = groups.get(null);
    groups.delete(null);
    if (named) names.push({ file: shown(path, workspace), lines: named, example });
    if (groups.size) parts.push({ file: shown(path, workspace), groups: [...groups] });
  }
  const write = (cap) => [
    ...(parts.length ? [`${parts.map(({ file, groups }) => `${file} ${groups.map(([wrong, lines]) => `${lineList(lines, cap)} ${wrong}`).join('; ')}`).join('; ')}.`] : []),
    ...names.map(({ file, lines, example }) => `${file} ${lines.length}줄(${lineList(lines, Math.min(cap, 3))})에 표지 대신 명령 이름이 적혀 있다. /lz-evidence 같은 명령 이름은 표지가 아니다. 표지는 [fact …] 글 자체다.${example ? ` 예: ${example.line ? `${example.line}행 끝에 ` : ''}${example.marker}.` : ''} 번호·열은 lazyel evidence, 쓰는 법은 lazyel evidence guide. 중요한 수가 있는 줄부터 한 번만 고치고, 근거를 대지 못하는 줄은 명령 이름만 지운 뒤 답을 끝낸다.`),
  ].join(' ');
  const longest = Math.max(1, ...results.map(({ findings }) => findings.length));
  for (let cap = longest; cap > 0; cap -= 1) {
    const text = `라젤 주장 검사: ${write(cap)}${note}${parts.length ? TAILS.evidence : ''}`;
    if (cap === 1 || bytes(text) <= CLAIM_REASON_BYTES) return text;
  }
}

// `full`: the conversation's record filled up, so later reads, writes and tests were not seen.
export function claimReason(results, workspace, { full = false } = {}) {
  const head = '라젤 주장 검사:';
  const kinds = results.flatMap(({ findings }) => findings.map(finding => finding.kind));
  const marked = kinds.some(kind => EVIDENCE_KINDS.has(kind));
  const record = kinds.filter(kind => !EVIDENCE_KINDS.has(kind)).map(kind => RECORD_KINDS.has(kind));
  const tail = TAILS[marked ? 'both' : !record.includes(true) ? 'source' : record.includes(false) ? 'both' : 'record'];
  const note = full ? ' 이 대화의 기록이 가득 차 그 뒤는 보지 못했다.' : '';
  if (!results.length) return `${head}${note} 조용함은 확인이 아니다.`;
  if (marked && !record.length) return evidenceReason(results, workspace, note);
  const parts = results.flatMap(({ path, findings }) => findingsLine(findings).map((item, i) => (i ? item : `${shown(path, workspace)} ${item}`)));
  for (let n = parts.length; n > 0; n -= 1) {
    const text = `${head} ${parts.slice(0, n).join('; ')}${n < parts.length ? ` 외 ${parts.length - n}곳` : ''}.${note}${tail}`;
    if (bytes(text) <= CLAIM_REASON_BYTES) return text;
  }
  return `${head} ${parts.length}곳.${note}${tail}`;
}
