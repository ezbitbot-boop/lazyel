// Report notes only. Nothing here can grant a receipt, change the verdict or request a retry.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CONVERSATION_ID, hostHome, transcriptEntry } from './command-transcript.mjs';
import { impactSource } from './guards/impact-gap.mjs';
import { isTestConfig, isTestFile, TEST_DATA } from './guards/tests-audit.mjs';

// The normal /lz closing audit is mandatory, even with these notes disabled. Reuse its
// comparison with the opening tests, including edits already present before the run.
export function auditNote(changes, findings) {
  if (!findings?.length && !changes.some(file => isTestFile(file) || isTestConfig(file) || TEST_DATA.test(file))) return;
  if (!findings) return '비교 기준을 읽지 못해 건너뜀';
  const rules = [...new Set(findings.map(hit => hit.rule))];
  return `시험 변경 지적 ${findings.length}건${rules.length ? ` · ${rules.join(', ')}` : ''}`;
}

const worker = fileURLToPath(new URL('./auto-checks-worker.mjs', import.meta.url));
export const documentPath = file => /\.(?:md|markdown|txt|rst|adoc)$/i.test(file);
const enabled = (ctx, run) => ctx.config.ok && ctx.config.lz.auto_checks && !run.classification.protected?.is
  && !run.classification.protectedRead && !run.classification.blocked;

// Never borrow activity that preceded open, even in the same conversation.
export function transcriptStart(ctx, run) {
  const id = run.conversationId;
  if (!enabled(ctx, run) || run.sessionSource !== 'hook' || !CONVERSATION_ID.test(id)) return;
  try {
    const entry = transcriptEntry(hostHome(ctx.env, id), id);
    return entry ? { from: entry.file.size, full: entry.path.endsWith('_full.jsonl') } : { from: 0 };
  } catch { return; }
}

// Reserve time for process teardown and rendering. Unlike a deadline tested between
// files, the parent can also stop a single slow regexp or a blocked Git lookup.
const LIMIT = 1800;
function collect(ctx, job, started, spent = 0) {
  const lines = [];
  let hash;
  const remaining = () => Math.floor(LIMIT - spent - (performance.now() - started));
  if (remaining() > 0) {
    const protectedNames = [...ctx.config.routing.protected.paths, ...ctx.registry.addons.flatMap(a => a.protected.paths)];
    const input = JSON.stringify({ workspace: ctx.workspace, home: ctx.home, protectedNames, ...job });
    const timeout = remaining();
    if (timeout > 0) {
      const result = spawnSync(process.execPath, [worker], {
        input, encoding: 'utf8', timeout, killSignal: 'SIGKILL', windowsHide: true, maxBuffer: 16384,
        env: { ...process.env, NODE_OPTIONS: '', NODE_DISABLE_COMPILE_CACHE: '1' },
      });
      // A kill may cut the final line; earlier, complete findings still count.
      for (const row of (result.stdout ?? '').split('\n').slice(0, -1)) {
        const value = JSON.parse(row);
        if (value.hash) hash = value.hash;
        else lines.push(value.line);
      }
      if (result.status === 0) return { lines, hash };
      if (result.error?.code !== 'ETIMEDOUT') return { lines: [...lines, '자동 검사: 건너뜀 — 검사기를 마치지 못함'] };
    }
  }
  return { lines: [...lines, '자동 검사: 건너뜀 — 2초 한도'] };
}

const spentOnChecks = steps => steps.reduce((total, step) => total + (step.autoImpact?.ms ?? 0), 0);

export function previewImpact(ctx, { dir, run }, steps) {
  if (!enabled(ctx, run) || !run.openTree || ctx.fingerprint || run.classification.summarySource) return;
  const start = performance.now();
  const result = collect(ctx, { preview: { dir, openTree: run.openTree } }, start, spentOnChecks(steps));
  return { ...result, ms: Math.ceil(performance.now() - start) };
}

export function reportChecks(ctx, run, steps, tree, changes, before, after) {
  if (!enabled(ctx, run)) return [];
  const start = performance.now();
  const files = changes ? [...changes] : [];
  const audit = changes && auditNote(files, tree.testAudit);
  const lines = audit ? [`자동 검사: audit-tests — ${audit}`] : [];
  const job = {};
  const id = run.conversationId;
  if (run.transcriptStart && CONVERSATION_ID.test(id)) {
    Object.assign(job, { id, host: hostHome(ctx.env, id), start: run.transcriptStart, task: run.task });
  }
  if (!run.brief?.done.length && files.some(impactSource)) {
    const preview = steps.findLast(step => step.autoImpact)?.autoImpact;
    if (tree.hash && preview?.hash === tree.hash) lines.push(...preview.lines);
    else job.code = files.filter(impactSource);
  }
  const commands = run.brief?.done.map(check => check.cmd).join('\n') ?? '';
  const targets = files.filter(file => documentPath(file) && Object.hasOwn(after, file));
  if (changes && (targets.length || commands.includes('--artifact '))) {
    const named = `${run.task}\n${run.classification.summarySource ?? ''}\n${commands}`.normalize('NFC').replaceAll('\\', '/');
    const inputs = [], sources = [];
    for (const file of Object.keys(before)) {
      if (!documentPath(file) || changes.has(file)) continue;
      const path = file.normalize('NFC');
      if (named.includes(`--artifact "${path}"`)) targets.push(file);
      else {
        if (job.id) inputs.push(file);
        const at = named.indexOf(path);
        if (at >= 0 && (at === 0 || !/[\w./-]/.test(named[at - 1]) || named.slice(at - 2, at) === './')) sources.push(file);
      }
    }
    if (targets.length && (sources.length || inputs.length)) Object.assign(job, { inputs, sources, targets });
  }
  if (job.id || job.code || job.targets) lines.push(...collect(ctx, job, start, spentOnChecks(steps)).lines);
  return lines;
}

export function evidenceChecks(ctx, id, only, started) {
  return collect(ctx, { id, only, host: hostHome(ctx.env, id), evidence: true }, started).lines;
}
