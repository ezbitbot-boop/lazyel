// One disposable reader for the optional checks. Emit each completed observation before
// starting the next: a slow import graph must not swallow an earlier warning.
import { readFileSync, writeSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { listTree, openChanges } from './run.mjs';
import { impactSource } from './guards/impact-gap.mjs';
import { impactedTests } from './guards/impact.mjs';
import { coverAudit, sourceItems } from './guards/cover.mjs';
import { allowedEvidenceName, readEvidenceFile } from './guards/csv-parity.mjs';
import { mentionsPath } from './match.mjs';
import { oneLine } from './util.mjs';
import { redactSecrets } from './guards/redact.mjs';
import { hostString, snapshot, wholeReport } from './command-transcript.mjs';
import { advisoryRows, isContinuation } from './guards/transcript-text.mjs';
import { isWebTool } from './guards/transcript-web.mjs';
import { isReadTool, isWriteTool } from './tool-routes.mjs';
import { parseToolEffect } from './file-tool-input.mjs';
import { commandName, DOWNLOADERS, downloads, parseCommands } from './guards/destructive.mjs';
import { scanDocument } from './guards/injection.mjs';
import { readCommand } from './evidence/commands.mjs';
import { auditTests } from './guards/tests-audit.mjs';
import { readActivity } from './hook-activity.mjs';
import { auditNote, documentPath } from './auto-checks.mjs';

const job = JSON.parse(readFileSync(0, 'utf8'));
const { workspace, protectedNames } = job;
function allowed(file) {
  const path = resolve(workspace, file);
  return allowedEvidenceName(relative(workspace, path)) && !protectedNames.some(name => mentionsPath(path, name));
}
const label = file => oneLine(file.normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, '?'), 120);
function send(name, note) {
  const line = oneLine(redactSecrets(`자동 검사: ${name} — ${note}`).text, 480);
  writeSync(1, JSON.stringify({ name, line }) + '\n');
}

// /lz supplies only independent opening documents and actual outputs. Without an open run,
// /lz-evidence can compare the returned text of a read with a subsequent report, not a
// path that a transcript alone suggested opening.
function cover(sources, outputs) {
  if (!sources.size || !outputs.size) return;
  const targets = [];
  let skipped = 0, incomplete = false;
  function textOf(file, text) {
    if (text !== undefined) return text;
    const result = readEvidenceFile(workspace, file, undefined, { utf16: true });
    if (result.ok) return result.text;
    skipped++;
    return null;
  }
  for (const [file, value] of outputs) {
    const text = textOf(file, value);
    if (text === null) incomplete = true;
    else if (sourceItems(text).length) targets.push({ file, text });
  }
  let total = 0, missing = 0;
  const where = [];
  if (targets.length) for (const [file, value] of sources) {
    const text = textOf(file, value);
    if (!text) continue;
    for (const item of coverAudit(text, targets)) {
      total++;
      if (item.found) continue;
      missing++;
      if (where.length < 5) where.push(`${label(file)}:${item.line}`);
    }
  }
  if (!total && !skipped) return;
  const count = total ? `원본 ${total}개 중 ${missing}개 ${incomplete ? '미확인' : '누락 후보'}` : '';
  send('cover', [count, where.join(', '), skipped ? `파일 ${skipped}개 읽지 못해 건너뜀` : ''].filter(Boolean).join(' · '));
}

function impact(changes) {
  const files = changes.filter(file => impactSource(file) && allowed(file));
  if (!files.length) return;
  const { tests, incomplete } = impactedTests(workspace, files, allowed);
  const names = tests.filter(item => allowed(item.test));
  const note = names.length
    ? `시험 추천 ${names.length}개 (미실행): ${names.slice(0, 5).map(item => label(item.test)).join(', ')}`
    : 'import로 닿는 시험을 찾지 못함';
  send('impact', note + (incomplete ? ' · 일부 파일 건너뜀' : ''));
}

// --no-check stops finish before it reaches report. Give the recommendation there too,
// and bind it to this tree so that a later report can reuse it without claiming a pass.
function preview({ dir, openTree }) {
  const tree = listTree(workspace);
  const changed = openChanges(dir, { openTree }, tree?.text);
  if (!changed) return send('impact', '변경 목록을 읽지 못해 건너뜀');
  writeSync(1, JSON.stringify({ hash: tree.hash }) + '\n');
  impact(changed);
}

const received = /(?:^|[\\/])(?:downloads?|inbox|attachments?|uploads?|다운로드|받은 파일|첨부(?:파일)?)(?:[\\/]|$)/i;
const supplied = /첨부|내려받|받은\s*(?:파일|자료|문서)|업로드|\b(?:attached|uploaded|downloaded|received)\b/i;
const local = path => relative(workspace, resolve(workspace, path)).split(sep).join('/').normalize('NFC');

// Only successful results, never instructions in the prompt or the text of a command.
// Work from the returned bytes: do not fetch a URL or follow a file name out of the log.
function collect(rows, sources, outputs, changes) {
  const pending = new Map(), fetched = new Set(), written = new Set();
  const inputs = new Map(job.inputs?.map(file => [file.normalize('NFC'), file]));
  const trusted = new Set(job.evidence ? readActivity(job.home, job.id).filter(r => r.k === 'write').map(r => r.path) : []);
  let task = job.task ?? '', scanned = 0, missed = 0, hits = 0, gaps = 0;
  const findings = [];
  function scan(text) {
    if (!text) { missed++; return; }
    scanned++;
    for (const hit of scanDocument(text)) {
      hits++;
      if (findings.length < 5) findings.push(`자료 ${scanned}:${hit.line} ${hit.id}`);
    }
  }
  function read(path, text, whole) {
    const file = local(path);
    if (written.has(file)) return;
    if (fetched.has(file) || received.test(path) || (supplied.test(task) && task.includes(file.split('/').at(-1)))) scan(text);
    if (!documentPath(file) || !allowed(file) || outputs.has(file)) return;
    if (job.evidence && whole) sources.set(file, text);
    else if (inputs.has(file)) sources.set(inputs.get(file), undefined);
  }
  for (const row of rows) {
    if (!row) { pending.clear(); gaps++; continue; }
    if (!Number.isSafeInteger(row.step_index)) continue;
    if (row.type === 'USER_INPUT' && typeof row.content === 'string') task += `\n${row.content}`;
    if (row.type === 'PLANNER_RESPONSE' && Array.isArray(row.tool_calls)) {
      row.tool_calls.forEach((call, i) => pending.set(row.step_index + i + 1, call));
    }
    if (row.type !== 'GENERIC' || row.status === 'RUNNING') continue;
    const call = pending.get(row.step_index);
    pending.delete(row.step_index);
    if (!call || row.status !== 'DONE') continue;
    const text = typeof row.content === 'string' ? row.content : '';
    if (isWebTool(call.name)) { scan(text); continue; }
    let args = call.args;
    if (typeof args === 'string') try { args = JSON.parse(args); } catch { continue; }
    if (call.name === 'run_command' && row.exit_code === 0) {
      const line = hostString(parseToolEffect('command', args).line);
      const cwd = hostString(args?.Cwd) || workspace;
      if (typeof line !== 'string' || typeof cwd !== 'string') continue;
      let web = false;
      for (const { argv, redirs } of parseCommands(line)) {
        const [head, ...rest] = argv;
        const name = commandName(head ?? '');
        if (!DOWNLOADERS.has(name)) continue;
        web = true;
        for (const path of [...downloads(name, rest), ...redirs.filter(r => r.op === '>').map(r => r.target)]) {
          fetched.add(local(resolve(cwd, path)));
        }
      }
      if (web) {
        if (text && !/^No output from the command\.?$/i.test(text.trim())) scan(text);
        continue;
      }
      const info = readCommand(line);
      if (info.grade === 'primary' && info.operands.length === 1) read(resolve(cwd, info.operands[0]), text, !info.narrow?.length);
      continue;
    }
    const reading = isReadTool(call.name);
    if (!reading && !isWriteTool(call.name)) continue;
    const effect = parseToolEffect(reading ? 'read' : 'write', args);
    const path = hostString(effect.paths[0]);
    if (typeof path !== 'string' || !path) continue;
    if (reading) {
      const partial = Object.keys(args).some(key => /^(?:start_?line|end_?line|offset|limit|range)$/i.test(key)) || /^(?:Showing lines|Partial read)/m.test(text);
      read(path, text, !partial);
      continue;
    }
    const file = local(path);
    written.add(file);
    sources.delete(file);
    if (!job.evidence || !allowed(file)) continue;
    const witnessed = trusted.has(resolve(workspace, path));
    if (witnessed) changes.add(file);
    if (documentPath(file) && (!job.only || job.only === file)) {
      const report = wholeReport(call.name, args, effect, path);
      if (report || witnessed) outputs.set(file, witnessed ? undefined : report.text);
      else outputs.delete(file);
    }
  }
  if (scanned || missed || gaps) {
    const note = hits ? `지시 흔적 ${hits}건 · ${findings.join(', ')}` : scanned ? `자료 ${scanned}개에서 지시 흔적 없음 (보증 아님)` : '';
    send('scan', [note, missed ? `본문 없는 자료 ${missed}개 건너뜀` : '', gaps ? `읽지 못한 기록 ${gaps}줄 건너뜀` : ''].filter(Boolean).join(' · '));
  }
}

function activity() {
  const why = {};
  const bytes = snapshot(job.host, job.id, why, job.start);
  if (!bytes) return why.reason === '대화 기록을 찾지 못함' ? [] : null;
  const rows = advisoryRows(bytes);
  if (!rows || !job.evidence) return rows;
  const start = rows.findLastIndex(row => row?.type === 'USER_INPUT' && typeof row.content === 'string' && !isContinuation(row.content));
  return rows.slice(Math.max(start, 0));
}

function report() {
  const documents = files => new Map((files ?? []).filter(allowed).map(file => [file, undefined]));
  const sources = documents(job.sources), outputs = documents(job.targets);
  const changes = new Set();
  if (job.id) {
    const rows = activity();
    if (rows) collect(rows, sources, outputs, changes);
    else send('scan', '대화 기록을 읽지 못해 건너뜀');
  }
  cover(sources, outputs);
  if (job.evidence) {
    const files = [...changes];
    if (auditNote(files)) {
      const audit = auditTests(workspace, 'HEAD', changes);
      send('audit-tests', auditNote(files, audit.findings));
    }
    impact(files);
  } else if (job.code) impact(job.code);
}

if (job.preview) preview(job.preview);
else report();
