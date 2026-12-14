import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify } from '../../lib/classify.mjs';
import { loadCore } from '../../lib/config.mjs';
import { redactSecrets } from '../../lib/guards/redact.mjs';
import { canRunPlainSmall } from '../../lib/run.mjs';
import { median } from './score.mjs';
import { checkFirstSection, isRung, judgeCheck, keepOriginal, retrySection } from './ladder.mjs';

const MODELS_PATH = new URL('../models.json', import.meta.url);
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const LAZYEL_BIN = join(REPO_ROOT, 'bin', 'lazyel');
const LZ_SKILL_PATH = join(REPO_ROOT, 'skills', 'lz', 'SKILL.md');
export function loadModels(path = MODELS_PATH) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function bareSmallTask(taskPrompt) {
  const core = loadCore();
  return core.ok && canRunPlainSmall(classify(taskPrompt, { config: { ...core, ...core.defaults } }), REPO_ROOT);
}

export function parseAgentJson(stdout) {
  let calls = 0;
  let tokens = 0;
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let finalText = '';
  const errors = [];

  for (const rawLine of String(stdout ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj?.type !== 'message_end' || obj?.message?.role !== 'assistant') continue;
    const msg = obj.message;
    calls += 1;

    const usage = msg.usage ?? {};
    input += Number(usage.input) || 0;
    output += Number(usage.output) || 0;
    cacheRead += Number(usage.cacheRead) || 0;
    tokens += Number(usage.totalTokens) || 0;

    if (Array.isArray(msg.content)) {
      const text = msg.content
        .filter((part) => part?.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text)
        .join('\n');
      if (text.length > 0) finalText = text;
    }

    if (msg.stopReason === 'error') errors.push(errorText(msg));
  }

  return { calls, tokens, input, output, cacheRead, finalText, errors };
}

export function sumSessionDir(dir) {
  let tokens = 0;
  let calls = 0;
  let files = 0;
  const errors = [];
  if (!dir || !existsSync(dir)) return { tokens, calls, errors, files };

  const walk = (cur) => {
    for (const entry of readdirSync(cur, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!entry.name.endsWith('.jsonl') || entry.name === 'changes.jsonl') continue;
      files += 1;
      const raw = readFileSync(full, 'utf8');
      for (const rawLine of raw.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        let obj;
        try {
          obj = JSON.parse(line);
        } catch {
          continue;
        }
        if (obj?.message?.role !== 'assistant') continue;
        const msg = obj.message;
        calls += 1;
        tokens += Number(msg.usage?.totalTokens) || 0;
        if (msg.stopReason === 'error') errors.push(errorText(msg));
      }
    }
  };

  walk(dir);
  return { tokens, calls, errors, files };
}

// An error message plus its HTTP status when the agent recorded one (errorStatus). The monthly
// plan cap arrives as errorStatus 429 with prose that names neither 429 nor a quota.
function errorText(msg) {
  const status = msg.errorStatus ?? msg.status ?? null;
  return `${status === null || status === undefined ? '' : `status ${status}: `}${String(msg.errorMessage ?? 'error')}`;
}

const RATE_RE = /(?:^|\D)429(?:\D|$)|RESOURCE_EXHAUSTED|quota|rate[\s_-]?limit|allowance/i;
const MONTHLY_RE = /month(?:ly)?|월/i;
const STOP_RE = /(?:^|\D)403(?:\D|$)|PERMISSION_DENIED|forbidden/i;

export function rateKind(text) {
  const s = String(text ?? '');
  if (!s) return null;
  if (STOP_RE.test(s)) return 'stop';
  if (!RATE_RE.test(s)) return null;
  return MONTHLY_RE.test(s) ? 'monthly' : 'burst';
}

export function parsePieces(planText) {
  if (typeof planText !== 'string' || !planText) return null;
  const match = planText.match(/```json\s*([\s\S]*?)```/i);
  if (!match) return null;
  let parsed;
  try {
    parsed = JSON.parse(match[1].trim());
  } catch {
    return null;
  }
  const list = parsed?.pieces;
  if (!Array.isArray(list) || list.length === 0) return null;
  const valid = list.every(
    (p) => p && typeof p === 'object' && typeof p.title === 'string' && p.title.trim().length > 0 && Array.isArray(p.files),
  );
  if (!valid) return null;
  return list.map((p) => ({
    title: p.title.trim(),
    files: p.files.map(String),
    brief: typeof p.brief === 'string' ? p.brief.trim() : '',
  }));
}

export function parseBoard(text) {
  if (typeof text !== 'string' || !text) return null;
  const match = text.match(/```json\s*([\s\S]*?)```/i);
  if (!match) return null;
  let parsed;
  try {
    parsed = JSON.parse(match[1].trim());
  } catch {
    return null;
  }
  const list = parsed?.workers;
  if (!Array.isArray(list) || list.length === 0) return null;
  const valid = list.every(
    (w) => w && typeof w === 'object' && typeof w.name === 'string' && w.name.trim().length > 0 && Array.isArray(w.owns),
  );
  if (!valid) return null;
  return list.map((w) => ({
    name: w.name.trim(),
    owns: w.owns.map(String),
    mustNotTouch: Array.isArray(w.mustNotTouch) ? w.mustNotTouch.map(String) : [],
    brief: typeof w.brief === 'string' ? w.brief.trim() : '',
    done: typeof w.done === 'string' ? w.done.trim() : '',
  }));
}

export function parseIssues(text) {
  if (typeof text !== 'string' || !text) return [];
  const match = text.match(/```json\s*([\s\S]*?)```/i);
  if (!match) return [];
  let parsed;
  try {
    parsed = JSON.parse(match[1].trim());
  } catch {
    return [];
  }
  const list = parsed?.issues;
  if (!Array.isArray(list)) return [];
  return list
    .filter((item) => (
      item
      && typeof item === 'object'
      && typeof item.to === 'string'
      && item.to.trim().length > 0
      && typeof item.text === 'string'
      && item.text.trim().length > 0
    ))
    .map((item) => ({
      to: item.to.trim(),
      text: item.text.trim(),
    }));
}

export function stagePrompt(part, taskPrompt, {
  plan = null,
  split = false,
  grill = null,
  pieces = null,
  titles = null,
  keyword = null,
  lz = null,
} = {}) {
  let body;
  if (part === 'plan' && split) {
    body = `${taskPrompt}\n\n## Stage: plan (split)\nRead the folder and split the work into at most 5 pieces that touch disjoint files. Reply with a JSON block only:\n\`\`\`json\n{"pieces":[{"title":"...","files":["..."],"brief":"..."}]}\n\`\`\`\nChange no files.`;
  } else if (part === 'plan') {
    body = `${taskPrompt}\n\n## Stage: plan\nRead the folder and reply with a numbered plan only (files to change, order, how to check). Change no files.`;
  } else if (part === 'grill') {
    body = `${taskPrompt}\n\n## Stage: grill\nList at most 3 questions about what is unclear in the task or codebase, read the files to answer each question yourself, and reply with the questions and answers. Change no files.`;
  } else if (part === 'execute') {
    if (Array.isArray(pieces) && pieces.length > 0) {
      const pieceList = pieces
        .map((p, i) => `${i + 1}. ${p.title}\n   files: ${(p.files ?? []).join(', ')}\n   brief: ${p.brief ?? ''}`)
        .join('\n');
      body = `${taskPrompt}\n\n## Your part\n${pieceList}\n\nTouch only these files; other workers do the rest at the same time.`;
    } else {
      const sections = [taskPrompt];
      if (grill) sections.push(`## Self-check before work\n${grill}`);
      if (plan) sections.push(`## Plan from a planner\n${plan}\n\nFollow it; you may fix the plan where the files show it is wrong.`);
      body = sections.join('\n\n');
    }
  } else if (part === 'merge') {
    const list = Array.isArray(titles) && titles.length > 0 ? titles.join(', ') : '(single worker)';
    body = `${taskPrompt}\n\n## Stage: merge\nWorkers changed these pieces in parallel: ${list}; run the project's checks, fix only seams between pieces, change nothing else.`;
  } else if (part === 'verify') {
    body = `${taskPrompt}\n\n## Stage: verify\nAnother model already did this task in this folder. Compare the result with every rule of the task, fix only what is wrong, and change nothing else. Every backtick identifier, flag, env var or call written into a produced document must exist in the code; remove or fix any that do not.`;
  } else {
    body = `${taskPrompt}\n\nStage: ${part}`;
  }
  if (lz) return `/lz ${body}`;
  return keyword ? `${keyword}\n\n${body}` : body;
}

const round3 = (n) => Number(n.toFixed(3));

const DEFAULT_STOP_FILE = '/tmp/lazyel-stop';

export function stopFilePath(models) {
  return typeof models?.stopFile === 'string' && models.stopFile.trim().length > 0
    ? models.stopFile.trim()
    : DEFAULT_STOP_FILE;
}

function writeStopFile(stopPath, { task = null, caseId = null, method = null, kind }) {
  mkdirSync(dirname(stopPath), { recursive: true });
  const payload = JSON.stringify({
    ts: new Date().toISOString(),
    task: task ?? null,
    case: caseId ?? null,
    method: method ?? null,
    kind,
  }, null, 2);
  try {
    writeFileSync(stopPath, `${payload}\n`, { flag: 'wx' });
  } catch (err) {
    if (err?.code !== 'EEXIST') throw err;
  }
}

function quotaError(kind, method, part, model, stagesDone) {
  const err = new Error(`Quota/access stop (${kind}) on ${method} (${part}/${model})`);
  err.code = 'QUOTA';
  err.kind = kind;
  err.stages = stagesDone;
  return err;
}

function buildModelCommand(baseCommand, sessionDir, cfgFile = null, appendSystemPrompt = null) {
  const out = [];
  let replaced = false;
  for (const arg of baseCommand) {
    if (arg === '--no-session') {
      out.push('--session-dir', sessionDir);
      replaced = true;
    } else {
      out.push(arg);
    }
  }
  if (!replaced) out.push('--session-dir', sessionDir);
  if (cfgFile) out.push('--config', cfgFile);
  if (appendSystemPrompt) out.push('--append-system-prompt', appendSystemPrompt);
  return out;
}

function makeSessionAllocator(folder) {
  const base = folder.replace(/\/+$/, '');
  const rootDir = `${base}.omp-sessions`;
  rmSync(rootDir, { recursive: true, force: true });
  let seq = 0;
  return {
    base,
    next() {
      seq += 1;
      const dir = join(rootDir, String(seq));
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      return dir;
    },
  };
}

async function invokeOnce({
  runExec,
  argv,
  folder,
  timeoutMs,
  model,
  seat,
  part,
  log,
  sessionDir,
  models,
  method,
  stagesDone,
  task = null,
  caseId = null,
  env = null,
}) {
  const stopPath = stopFilePath(models);
  if (existsSync(stopPath)) {
    throw quotaError('stop-file', method, part, model, stagesDone);
  }
  const res = await runExec(argv, env ? { cwd: folder, timeoutMs, env } : { cwd: folder, timeoutMs });
  const { finalText, errors: stdoutErrors } = parseAgentJson(res.stdout);
  const session = sumSessionDir(sessionDir);
  const wallSec = Number(res.wallSec) || 0;
  const exit = res.status ?? 1;
  const rate = rateKind([res.stderr ?? '', ...stdoutErrors, ...session.errors].join('\n'));
  log({
    ts: new Date().toISOString(),
    model,
    seat,
    part,
    wallSec,
    calls: session.calls,
    tokens: session.tokens,
    sessions: session.files,
    exit,
    rate,
  });
  if (rate) {
    writeStopFile(stopPath, { task, caseId, method, kind: rate });
  }
  return { finalText, session, wallSec, exit, rate };
}

export async function runMethod({
  method,
  stages,
  taskPrompt,
  folder,
  models,
  execAsync,
  exec,
  log = () => {},
  task = null,
  caseId = null,
  case: caseName = null,
}) {
  const resolvedCase = caseId ?? caseName ?? null;
  const runExec = execAsync ?? (exec ? (argv, opts) => Promise.resolve(exec(argv, opts)) : null);
  if (!runExec) throw new Error('runMethod requires execAsync or exec');
  if (stages.some((s) => s.board)) {
    return runBoardSwarm({ method, stages, taskPrompt, folder, models, execAsync, exec, log, task, caseId: resolvedCase });
  }

  const timeoutMs = (models.stageTimeoutMin ?? 25) * 60 * 1000;
  const sessions = makeSessionAllocator(folder);

  const stagesDone = [];
  let lastFinalText = '';
  let plan = null;
  let grill = null;
  let pieces = null;
  let workedTitles = [];
  let maxConcurrency = 1;
  // Test first and the ladder (./ladder.mjs): the runner judges the model's check, and a rung marked
  // `until: "check"` runs only while that check has not gone from red to green.
  const rungCount = stages.filter(isRung).length;
  const original = rungCount ? keepOriginal(folder) : null;
  let verdict = null;
  let rungsRun = 0;
  const skipped = [];

  for (const stage of stages) {
    const model = models.seats?.[stage.seat];
    if (!model) throw new Error(`Unknown model seat "${stage.seat}" in method "${method}"`);
    if (stage.until === 'check' && verdict?.state === 'proven') {
      skipped.push(stage.seat);
      continue;
    }

    if (stage.workers > 1) {
      if (!pieces || pieces.length < 2) {
        const prompt = stagePrompt(stage.part, taskPrompt, { grill });
        const sessionDir = sessions.next();
        const argv = [...buildModelCommand(models.command, sessionDir), '--model', model, '-p', prompt];
        const one = await invokeOnce({
          runExec,
          argv,
          folder,
          timeoutMs,
          model,
          seat: stage.seat,
          part: stage.part,
          log,
          sessionDir,
          models,
          method,
          stagesDone,
          task,
          caseId: resolvedCase,
        });
        if (one.rate) throw quotaError(one.rate, method, stage.part, model, stagesDone);
        stagesDone.push({
          part: stage.part,
          seat: stage.seat,
          model,
          wallSec: round3(one.wallSec),
          calls: one.session.calls,
          tokens: one.session.tokens,
          sessions: one.session.files,
          exit: one.exit,
          workers: 1,
          fallback: 'no pieces',
        });
        lastFinalText = one.finalText;
        continue;
      }

      const groups = Array.from({ length: stage.workers }, () => []);
      pieces.forEach((piece, index) => {
        groups[index % stage.workers].push(piece);
      });
      const activeGroups = groups.filter((g) => g.length > 0);
      workedTitles = pieces.map((p) => p.title);
      maxConcurrency = Math.max(maxConcurrency, activeGroups.length);

      const settled = await Promise.allSettled(
        activeGroups.map((group) => {
          const prompt = stagePrompt(stage.part, taskPrompt, { grill, pieces: group });
          const sessionDir = sessions.next();
          const argv = [...buildModelCommand(models.command, sessionDir), '--model', model, '-p', prompt];
          return invokeOnce({
            runExec,
            argv,
            folder,
            timeoutMs,
            model,
            seat: stage.seat,
            part: stage.part,
            log,
            sessionDir,
            models,
            method,
            stagesDone,
            task,
            caseId: resolvedCase,
          });
        }),
      );
      const fulfilled = settled.filter((s) => s.status === 'fulfilled').map((s) => s.value);
      const quotaHit = fulfilled.find((r) => r.rate);
      if (quotaHit) throw quotaError(quotaHit.rate, method, stage.part, model, stagesDone);
      const quotaRejected = settled.find((s) => s.status === 'rejected' && s.reason?.code === 'QUOTA');
      if (quotaRejected) throw quotaRejected.reason;
      const rejected = settled.find((s) => s.status === 'rejected');
      if (rejected) throw rejected.reason;

      const wallSec = round3(Math.max(0, ...fulfilled.map((r) => r.wallSec)));
      const calls = fulfilled.reduce((sum, r) => sum + r.session.calls, 0);
      const tokens = fulfilled.reduce((sum, r) => sum + r.session.tokens, 0);
      const sessionFiles = fulfilled.reduce((sum, r) => sum + r.session.files, 0);
      const failed = fulfilled.find((r) => r.exit !== 0);
      const exit = failed ? failed.exit : 0;
      lastFinalText = fulfilled.map((r) => r.finalText).filter(Boolean).join('\n\n');
      stagesDone.push({
        part: stage.part,
        seat: stage.seat,
        model,
        wallSec,
        calls,
        tokens,
        sessions: sessionFiles,
        exit,
        workers: activeGroups.length,
      });
      continue;
    }

    const hasLz = stage.lz === 'off' || stage.lz === 'table';
    if (stage.lz === 'plain-small' && !bareSmallTask(taskPrompt)) {
      const error = new Error('작고 낮은 위험의 맨 실행 대상이 아니다');
      error.code = 'INAPPLICABLE';
      throw error;
    }
    const hasSubagents = stage.subagents !== undefined && stage.subagents !== null;
    let prompt = stagePrompt(stage.part, taskPrompt, {
      plan,
      split: Boolean(stage.split),
      grill,
      titles: workedTitles,
      keyword: stage.keyword ?? null,
      lz: hasLz ? stage.lz : null,
    });
    if (stage.testFirst) prompt += checkFirstSection(folder);
    if (stage.until === 'check' && verdict) prompt += retrySection(folder, verdict);
    const sessionDir = sessions.next();
    let cfgFile = null;
    if (hasSubagents) {
      cfgFile = `${sessions.base}.omp-config.yml`;
      mkdirSync(dirname(cfgFile), { recursive: true });
      writeFileSync(cfgFile, `task:\n  maxConcurrency: ${stage.subagents}\n`);
    }
    let appendSystemPrompt = null;
    let env = null;
    if (hasLz) {
      const lazyelHome = `${sessions.base}.lazyel-home`;
      rmSync(lazyelHome, { recursive: true, force: true });
      mkdirSync(lazyelHome, { recursive: true });
      writeFileSync(join(lazyelHome, 'config.json'), `${JSON.stringify({ lz: { auto: stage.lz } }, null, 2)}\n`);
      // The bench measures the core. Without this, companion clones beside the checkout (a forensic
      // add-on's `evidence` signal, say) turn ordinary cases into protected ones.
      const addonsDir = `${sessions.base}.lazyel-addons`;
      rmSync(addonsDir, { recursive: true, force: true });
      mkdirSync(addonsDir, { recursive: true });
      // The launcher knows the --model it passes; headless omp has no host hook to tell Lazyel.
      env = { LAZYEL_HOME: lazyelHome, LAZYEL_ADDONS_DIR: addonsDir, LAZYEL_HEADLESS: '1', LAZYEL_SESSION_MODEL: model,
        LAZYEL_OMP_SESSION_DIR: sessionDir, PI_SESSION_ID: '', PI_SESSION_FILE: '' };

      appendSystemPrompt = `${sessions.base}.lz-skill.md`;
      const rawSkill = readFileSync(LZ_SKILL_PATH, 'utf8');
      // The recorded controls must not take the A2 handoff.
      const skillText = rawSkill
        .replace('node "<...>/bin/lazyel"', `node "${LAZYEL_BIN}"`)
        .replace('node ../../bin/lazyel', `node "${LAZYEL_BIN}"`)
        .replaceAll('open --plain-small ', 'open ');
      writeFileSync(appendSystemPrompt, skillText);
    }
    const argv = [...buildModelCommand(models.command, sessionDir, cfgFile, appendSystemPrompt), '--model', model, '-p', prompt];
    const one = await invokeOnce({
      runExec,
      argv,
      folder,
      timeoutMs,
      model,
      seat: stage.seat,
      part: stage.part,
      log,
      sessionDir,
      models,
      method,
      stagesDone,
      task,
      caseId: resolvedCase,
      env,
    });
    if (one.rate) throw quotaError(one.rate, method, stage.part, model, stagesDone);

    if (hasSubagents && one.session.files > 1) {
      maxConcurrency = Math.max(maxConcurrency, stage.subagents);
    }
    stagesDone.push({
      part: stage.part,
      seat: stage.seat,
      model,
      wallSec: round3(one.wallSec),
      calls: one.session.calls,
      tokens: one.session.tokens,
      sessions: one.session.files,
      exit: one.exit,
      ...(stage.keyword ? { keyword: stage.keyword } : {}),
      ...(stage.lz ? { lz: stage.lz } : {}),
      ...(hasSubagents ? { subagents: stage.subagents } : {}),
    });
    lastFinalText = one.finalText;
    if (isRung(stage)) {
      verdict = judgeCheck(folder, original);
      stagesDone.at(-1).check = verdict.state;
      rungsRun += 1;
      log({ ts: new Date().toISOString(), part: 'check', seat: stage.seat, model, state: verdict.state, exit: verdict.exit });
    }

    if (stage.part === 'plan') {
      plan = one.finalText;
      pieces = parsePieces(plan);
    } else if (stage.part === 'grill') {
      grill = one.finalText;
    }
  }

  const hasAnyLz = stages.some((s) => s.lz === 'off' || s.lz === 'table');
  const lzRecord = hasAnyLz ? collectLzRecord(folder, sessions.base) : null;

  return {
    stages: stagesDone,
    tokens: stagesDone.reduce((sum, s) => sum + s.tokens, 0),
    wallSec: round3(stagesDone.reduce((sum, s) => sum + s.wallSec, 0)),
    calls: stagesDone.reduce((sum, s) => sum + s.calls, 0),
    concurrency: maxConcurrency,
    finalText: lastFinalText.slice(-4000),
    ...(rungCount ? { ladder: { rungs: rungsRun, of: rungCount, seat: stagesDone.at(-1)?.seat ?? null, check: verdict?.state ?? null, skipped } } : {}),
    ...(lzRecord ?? {}),
  };
}

function parseLzMethod(runObj) {
  if (!runObj || typeof runObj !== 'object') return null;
  if (typeof runObj['방식'] === 'string' && runObj['방식']) return runObj['방식'];
  if (typeof runObj['방식:'] === 'string' && runObj['방식:']) return runObj['방식:'];
  if (typeof runObj.method === 'string' && runObj.method) return runObj.method;
  if (typeof runObj.method?.name === 'string' && runObj.method.name) return runObj.method.name;
  if (typeof runObj.classification?.method?.method === 'string' && runObj.classification.method.method) {
    return runObj.classification.method.method;
  }
  return null;
}

function inconclusiveReasons(body, allowFreeText) {
  const lines = body.split(/\r?\n/);
  const first = lines[0];
  // Short reports from open() omit the usual sections. Gate messages can quote a
  // caller-supplied model; quota holds can quote a provider response or workspace.
  const gate = '보호 자료가 든 일은 이 세션에서 시작하지 않는다';
  if (first.startsWith(`${gate}: `)) {
    const labels = first.slice(gate.length + 2).split('; ').flatMap((part) =>
      part.match(/^(설정이 유효하지 않아 게이트를 닫아 둔다|세션 모델을 알 수 없다|Orchestrator 세션은 게이트 자리를 맡지 않는다|모르는 원소|미확인 원소|등급 부족|금지 등급)(?=[:. ])/u)?.[1] ?? []);
    return [labels.length ? `${gate}: ${[...new Set(labels)].join('; ')}` : gate];
  }
  if (first.startsWith('한도 보류가 풀리지 않았다 (')) return ['한도 보류가 풀리지 않았다'];
  if (/^주간 풀 잔량 [\d.e+-]+%가 멈춤 기준 [\d.e+-]+% 이하다\. 기록만 남기고 멈춘다\. 낮은 등급으로 내려 계속하지 않는다\.$/.test(first)) {
    return [first.slice(0, 240)];
  }
  const heading = lines.indexOf('확인하지 못한 것:');
  const reasons = [];
  if (heading >= 0) {
    const core = loadCore();
    if (!core.ok) return reasons; // Do not export free text without the configured protection patterns.
    const patterns = Object.values(core.routing.protected.patterns).map((source) => new RegExp(source, 'gu'));
    for (let i = heading + 1; reasons.length < 8 && lines[i]?.startsWith('- '); i++) {
      const reason = lines[i].slice(2).trim();
      if (!allowFreeText) {
        // Customer names and arbitrary protected payloads need not resemble a secret.
        const category = reason.match(/^(완료 확인|독립 확인|실행 기록|결과물|시험 약화(?: 감사)?)(?: \d+)?: /)?.[1];
        if (category && !reasons.includes(category)) reasons.push(category);
        continue;
      }
      if (!reason) continue;
      let safe = redactSecrets(reason).text.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----.*$/, '[가림]');
      for (const pattern of patterns) safe = safe.replace(pattern, '[가림]');
      reasons.push(safe.slice(0, 240));
    }
  }
  return reasons;
}

function collectLzRecord(folder, base) {
  const lazyelDir = join(folder, '.lazyel');
  const runsDir = join(lazyelDir, 'runs');
  let lzOutcome = null;
  let lzReasons;
  let lzMethod = null;
  let lzStages = 0;

  if (existsSync(runsDir)) {
    const candidates = readdirSync(runsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => {
        const dir = join(runsDir, entry.name);
        const reportPath = join(dir, 'report.md');
        const hasReport = existsSync(reportPath);
        let mtimeNs = 0n;
        try {
          mtimeNs = statSync(hasReport ? reportPath : dir, { bigint: true }).mtimeNs;
        } catch {
          mtimeNs = 0n;
        }
        return { name: entry.name, dir, reportPath, hasReport, mtimeNs };
      })
      .sort((a, b) => {
        if (a.hasReport !== b.hasReport) return b.hasReport ? 1 : -1;
        if (b.mtimeNs !== a.mtimeNs) return b.mtimeNs > a.mtimeNs ? 1 : -1;
        return b.name.localeCompare(a.name);
      });

    const picked = candidates[0];
    if (picked) {
      let runObj = null;
      const runJsonPath = join(picked.dir, 'run.json');
      if (existsSync(runJsonPath)) {
        try {
          runObj = JSON.parse(readFileSync(runJsonPath, 'utf8'));
          lzMethod = parseLzMethod(runObj);
        } catch {
          // ignore malformed run.json
        }
      }
      let reportText = null;
      if (picked.hasReport) {
        reportText = readFileSync(picked.reportPath, 'utf8');
        const m = reportText.match(/^결과:[ \t]*(확인됨|실패|판정불가)(?=\s|$)[^\n]*(?:\n|$)/m);
        if (m) {
          lzOutcome = m[1];
          if (lzOutcome === '판정불가') {
            lzReasons = inconclusiveReasons(reportText.slice(m.index + m[0].length), runObj?.classification?.protected?.is === false);
          }
        }
      }
      const stepsPath = join(picked.dir, 'steps.jsonl');
      if (existsSync(stepsPath)) {
        let count = 0;
        for (const rawLine of readFileSync(stepsPath, 'utf8').split(/\r?\n/)) {
          const line = rawLine.trim();
          if (!line) continue;
          try {
            const step = JSON.parse(line);
            if (step?.type === 'stage') count += 1;
          } catch {
            // ignore malformed line
          }
        }
        lzStages = count;
      } else if (reportText) {
        const stageSummary = reportText.match(/^방식:.*?—\s*단계\s*(\d+)\/\d+\s*기록됨/m);
        if (stageSummary) {
          lzStages = Number(stageSummary[1]);
        } else {
          const stageLines = reportText.match(/^- 방식 단계 /gm);
          lzStages = stageLines ? stageLines.length : 0;
        }
      } else if (typeof runObj?.stages === 'number' && Number.isInteger(runObj.stages) && runObj.stages >= 0) {
        lzStages = runObj.stages;
      }
    }
  }

  if (existsSync(lazyelDir)) {
    const recordDir = `${base}.lazyel-record`;
    rmSync(recordDir, { recursive: true, force: true });
    renameSync(lazyelDir, recordDir);
  }

  return { lzOutcome, ...(lzReasons?.length ? { lzReasons } : {}), lzMethod, lzStages, hooks: false };
}

const safeWorkerTag = (name) => name.replace(/[/\\\s]+/g, '_');
const normalizeRel = (p) => String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');

function isInside(base, target) {
  const rel = relative(base, target);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

function isBlocked(relPath, mustNotTouchSet) {
  const norm = normalizeRel(relPath);
  if (!norm) return true;
  for (const blocked of mustNotTouchSet) {
    if (norm === blocked || norm.startsWith(`${blocked}/`)) return true;
  }
  return false;
}

function defaultCopyDir(src, dest) {
  rmSync(dest, { recursive: true, force: true });
  cpSync(src, dest, { recursive: true, force: true });
}

function defaultCopyFile(src, dest) {
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(src, dest);
}

function mergeWorkerOwned(workerFolder, targetFolder, owns, mustNotTouch, copyFile) {
  const blocked = new Set((mustNotTouch ?? []).map(normalizeRel).filter(Boolean));
  for (const rawRel of owns ?? []) {
    const rel = normalizeRel(rawRel);
    if (!rel || isBlocked(rel, blocked)) continue;
    const src = resolve(workerFolder, rel);
    const dest = resolve(targetFolder, rel);
    if (!isInside(workerFolder, src) || !isInside(targetFolder, dest)) continue;
    if (!existsSync(src)) continue;
    const info = lstatSync(src);
    if (info.isSymbolicLink()) continue;
    if (info.isDirectory()) {
      const walk = (subRel) => {
        const curSrc = resolve(workerFolder, subRel);
        for (const entry of readdirSync(curSrc, { withFileTypes: true })) {
          const childRel = `${subRel}/${entry.name}`;
          if (isBlocked(childRel, blocked)) continue;
          if (entry.isSymbolicLink()) continue;
          if (entry.isDirectory()) walk(childRel);
          else if (entry.isFile()) copyFile(resolve(workerFolder, childRel), resolve(targetFolder, childRel));
        }
      };
      walk(rel);
    } else if (info.isFile()) {
      copyFile(src, dest);
    }
  }
}

function diffDirs(origDir, mergedDir) {
  if (!existsSync(origDir) || !existsSync(mergedDir)) return '';
  const res = spawnSync('git', ['diff', '--no-index', '--no-color', '--', origDir, mergedDir], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  if (!res.error && (res.status === 0 || res.status === 1)) {
    return (res.stdout ?? '').slice(0, 20000);
  }
  return '';
}

async function runWithCap(items, cap, fn) {
  const limit = Math.max(1, Number(cap) || 1);
  const results = new Array(items.length);
  let next = 0;
  let aborted = false;
  let quotaHit = null;
  let firstError = null;

  async function worker() {
    while (!aborted) {
      const idx = next;
      next += 1;
      if (idx >= items.length) return;
      try {
        const val = await fn(items[idx], idx);
        results[idx] = val;
        if (val?.rate && !quotaHit) {
          quotaHit = val;
          aborted = true;
        }
      } catch (err) {
        if (!firstError || (err?.code === 'QUOTA' && firstError?.code !== 'QUOTA')) {
          firstError = err;
        }
        aborted = true;
      }
    }
  }

  const runners = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(runners);
  return { results: results.filter(Boolean), quotaHit, firstError };
}

function conductorPrompt(taskPrompt, maxWorkers) {
  return [
    taskPrompt,
    '',
    '## Stage: plan (board)',
    `Read the folder and split the work into at most ${maxWorkers} disjoint pieces for parallel workers. Reply with a JSON block:`,
    '```json',
    '{"workers":[{"name":"@mod-a","owns":["file1.mjs"],"mustNotTouch":["file2.mjs"],"brief":"...","done":"how to tell it is done"}]}',
    '```',
    'Each worker owns disjoint files; list other workers\' files or shared files in mustNotTouch. Change no files.',
  ].join('\n');
}

function boardWorkerPrompt(taskPrompt, worker) {
  return [
    taskPrompt,
    '',
    `## Your assignment (${worker.name})`,
    `owns: ${worker.owns.join(', ') || '(none)'}`,
    `mustNotTouch: ${worker.mustNotTouch.join(', ') || '(none)'}`,
    `brief: ${worker.brief}`,
    `done: ${worker.done}`,
    '',
    'only change files you own; others work at the same time in other copies.',
  ].join('\n');
}

function verifierPrompt(taskPrompt, workers, diffText) {
  const roster = workers
    .map((w) => `- ${w.name}: owns [${w.owns.join(', ')}]; done: ${w.done}`)
    .join('\n');
  return [
    taskPrompt,
    '',
    '## Stage: verify (board)',
    'Workers completed their parts in separate copies and their owned files were merged here.',
    '### Workers',
    roster,
    '',
    '### Diff against original folder',
    diffText ? `\`\`\`diff\n${diffText}\n\`\`\`` : '(no diff)',
    '',
    'Run the project\'s tests, verify every rule and done condition, and change no files.',
    'Reply with a JSON block listing any issues by worker name (use empty array if none):',
    '```json',
    '{"issues":[{"to":"@mod-a","text":"..."}]}',
    '```',
  ].join('\n');
}

function boardFixPrompt(taskPrompt, worker, workerIssues) {
  const issueLines = workerIssues.map((i) => `- ${i.text}`).join('\n');
  return [
    taskPrompt,
    '',
    `## Your assignment (${worker.name}) — fix round`,
    `owns: ${worker.owns.join(', ') || '(none)'}`,
    `mustNotTouch: ${worker.mustNotTouch.join(', ') || '(none)'}`,
    `brief: ${worker.brief}`,
    `done: ${worker.done}`,
    '',
    '## Issues from @verifier',
    issueLines,
    '',
    'only change files you own; others work at the same time in other copies.',
  ].join('\n');
}

export async function runBoardSwarm({
  method = 'swarm-board',
  stages,
  taskPrompt,
  folder,
  root = null,
  models,
  execAsync,
  exec,
  copyDir = defaultCopyDir,
  copyFile = defaultCopyFile,
  log = () => {},
  maxConcurrent = Infinity,
  task = null,
  caseId = null,
  case: caseName = null,
}) {
  const resolvedCase = caseId ?? caseName ?? null;
  const runExec = execAsync ?? (exec ? (argv, opts) => Promise.resolve(exec(argv, opts)) : null);
  if (!runExec) throw new Error('runBoardSwarm requires execAsync or exec');

  const timeoutMs = (models.stageTimeoutMin ?? 25) * 60 * 1000;
  const planStage = stages.find((s) => s.part === 'plan') ?? { part: 'plan', seat: 'flash', board: true };
  const execStage = stages.find((s) => s.part === 'execute' && !s.fix) ?? { part: 'execute', seat: 'flash', workers: 2 };
  const verifyStage = stages.find((s) => s.part === 'verify') ?? { part: 'verify', seat: 'flash', board: true };
  const fixStage = stages.find((s) => s.part === 'execute' && s.fix) ?? execStage;

  for (const stage of [planStage, execStage, verifyStage, fixStage]) {
    if (!models.seats?.[stage.seat]) {
      throw new Error(`Unknown model seat "${stage.seat}" in method "${method}"`);
    }
  }

  const maxWorkers = execStage.workers ?? 2;
  const cap = Number.isFinite(maxConcurrent) && maxConcurrent > 0
    ? Math.min(maxConcurrent, maxWorkers)
    : maxWorkers;

  const boardDir = dirname(folder);
  const boardPath = join(boardDir, 'board.jsonl');
  mkdirSync(boardDir, { recursive: true });
  writeFileSync(boardPath, '');
  const boardRel = (root ? relative(root, boardPath) : relative(dirname(boardDir), boardPath)).split(sep).join('/');
  const postBoard = (from, to, text) => {
    appendFileSync(boardPath, `${JSON.stringify({ ts: new Date().toISOString(), from, to, text })}\n`);
  };

  const sessions = makeSessionAllocator(folder);
  const stagesDone = [];

  const planModel = models.seats[planStage.seat];
  const planSessionDir = sessions.next();
  const planArgv = [...buildModelCommand(models.command, planSessionDir), '--model', planModel, '-p', conductorPrompt(taskPrompt, maxWorkers)];
  const planRes = await invokeOnce({
    runExec,
    argv: planArgv,
    folder,
    timeoutMs,
    model: planModel,
    seat: planStage.seat,
    part: planStage.part,
    log,
    sessionDir: planSessionDir,
    models,
    method,
    stagesDone,
    task,
    caseId: resolvedCase,
  });
  if (planRes.rate) throw quotaError(planRes.rate, method, planStage.part, planModel, stagesDone);
  stagesDone.push({
    part: planStage.part,
    seat: planStage.seat,
    model: planModel,
    wallSec: round3(planRes.wallSec),
    calls: planRes.session.calls,
    tokens: planRes.session.tokens,
    sessions: planRes.session.files,
    exit: planRes.exit,
  });

  const parsedWorkers = parseBoard(planRes.finalText);
  const execModel = models.seats[execStage.seat];

  if (!parsedWorkers || parsedWorkers.length < 2) {
    const execSessionDir = sessions.next();
    const execArgv = [...buildModelCommand(models.command, execSessionDir), '--model', execModel, '-p', taskPrompt];
    const one = await invokeOnce({
      runExec,
      argv: execArgv,
      folder,
      timeoutMs,
      model: execModel,
      seat: execStage.seat,
      part: execStage.part,
      log,
      sessionDir: execSessionDir,
      models,
      method,
      stagesDone,
      task,
      caseId: resolvedCase,
    });
    if (one.rate) throw quotaError(one.rate, method, execStage.part, execModel, stagesDone);
    stagesDone.push({
      part: execStage.part,
      seat: execStage.seat,
      model: execModel,
      wallSec: round3(one.wallSec),
      calls: one.session.calls,
      tokens: one.session.tokens,
      sessions: one.session.files,
      exit: one.exit,
      workers: 1,
      fallback: 'no split',
    });
    return {
      stages: stagesDone,
      tokens: stagesDone.reduce((sum, s) => sum + s.tokens, 0),
      wallSec: round3(stagesDone.reduce((sum, s) => sum + s.wallSec, 0)),
      calls: stagesDone.reduce((sum, s) => sum + s.calls, 0),
      concurrency: 1,
      workers: 1,
      issues: 0,
      fixRounds: 0,
      board: boardRel,
      boardPath,
      fallback: 'no split',
      finalText: one.finalText.slice(-4000),
    };
  }

  const workers = parsedWorkers;
  const workerFolders = new Map();
  for (const w of workers) {
    const wf = `${folder}.${safeWorkerTag(w.name)}`;
    workerFolders.set(w.name, wf);
    copyDir(folder, wf);
    const briefText = [
      w.brief,
      `owns: ${w.owns.join(', ')}`,
      w.mustNotTouch.length > 0 ? `mustNotTouch: ${w.mustNotTouch.join(', ')}` : null,
      w.done ? `done: ${w.done}` : null,
    ].filter(Boolean).join('\n');
    postBoard('@conductor', w.name, briefText);
  }

  const execCap = Math.min(cap, workers.length);
  const execPool = await runWithCap(workers, execCap, async (w) => {
    const wf = workerFolders.get(w.name);
    const sessionDir = sessions.next();
    const argv = [...buildModelCommand(models.command, sessionDir), '--model', execModel, '-p', boardWorkerPrompt(taskPrompt, w)];
    const res = await invokeOnce({
      runExec,
      argv,
      folder: wf,
      timeoutMs,
      model: execModel,
      seat: execStage.seat,
      part: execStage.part,
      log,
      sessionDir,
      models,
      method,
      stagesDone,
      task,
      caseId: resolvedCase,
    });
    if (!res.rate) {
      postBoard(w.name, '@conductor', res.finalText.slice(-1500));
    }
    return res;
  });
  if (execPool.quotaHit) throw quotaError(execPool.quotaHit.rate, method, execStage.part, execModel, stagesDone);
  if (execPool.firstError) throw execPool.firstError;

  stagesDone.push({
    part: execStage.part,
    seat: execStage.seat,
    model: execModel,
    wallSec: round3(Math.max(0, ...execPool.results.map((r) => r.wallSec))),
    calls: execPool.results.reduce((sum, r) => sum + r.session.calls, 0),
    tokens: execPool.results.reduce((sum, r) => sum + r.session.tokens, 0),
    sessions: execPool.results.reduce((sum, r) => sum + r.session.files, 0),
    exit: execPool.results.find((r) => r.exit !== 0)?.exit ?? 0,
    workers: workers.length,
  });

  const verifyFolder = `${folder}.${safeWorkerTag('@verifier')}`;
  copyDir(folder, verifyFolder);
  for (const w of workers) {
    mergeWorkerOwned(workerFolders.get(w.name), verifyFolder, w.owns, w.mustNotTouch, copyFile);
  }

  const diffText = diffDirs(folder, verifyFolder);
  const verifyModel = models.seats[verifyStage.seat];
  const verifySessionDir = sessions.next();
  const verifyArgv = [...buildModelCommand(models.command, verifySessionDir), '--model', verifyModel, '-p', verifierPrompt(taskPrompt, workers, diffText)];
  const verifyRes = await invokeOnce({
    runExec,
    argv: verifyArgv,
    folder: verifyFolder,
    timeoutMs,
    model: verifyModel,
    seat: verifyStage.seat,
    part: verifyStage.part,
    log,
    sessionDir: verifySessionDir,
    models,
    method,
    stagesDone,
    task,
    caseId: resolvedCase,
  });
  if (verifyRes.rate) throw quotaError(verifyRes.rate, method, verifyStage.part, verifyModel, stagesDone);

  const issues = parseIssues(verifyRes.finalText);
  for (const issue of issues) {
    postBoard('@verifier', issue.to, issue.text);
  }
  stagesDone.push({
    part: verifyStage.part,
    seat: verifyStage.seat,
    model: verifyModel,
    wallSec: round3(verifyRes.wallSec),
    calls: verifyRes.session.calls,
    tokens: verifyRes.session.tokens,
    sessions: verifyRes.session.files,
    exit: verifyRes.exit,
    issues: issues.length,
  });

  let maxConcurrencyUsed = execCap;
  let fixRounds = 0;
  let lastFinalText = verifyRes.finalText;

  const fixWorkers = workers.filter((w) => issues.some((i) => i.to === w.name));
  if (fixWorkers.length > 0) {
    fixRounds = 1;
    const fixModel = models.seats[fixStage.seat];
    const fixCap = Number.isFinite(maxConcurrent) && maxConcurrent > 0
      ? Math.min(maxConcurrent, fixWorkers.length, fixStage.workers ?? maxWorkers)
      : Math.min(fixWorkers.length, fixStage.workers ?? maxWorkers);
    maxConcurrencyUsed = Math.max(maxConcurrencyUsed, fixCap);

    const fixPool = await runWithCap(fixWorkers, fixCap, async (w) => {
      const wf = workerFolders.get(w.name);
      const workerIssues = issues.filter((i) => i.to === w.name);
      const sessionDir = sessions.next();
      const argv = [...buildModelCommand(models.command, sessionDir), '--model', fixModel, '-p', boardFixPrompt(taskPrompt, w, workerIssues)];
      const res = await invokeOnce({
        runExec,
        argv,
        folder: wf,
        timeoutMs,
        model: fixModel,
        seat: fixStage.seat,
        part: fixStage.part,
        log,
        sessionDir,
        models,
        method,
        stagesDone,
        task,
        caseId: resolvedCase,
      });
      if (!res.rate) {
        postBoard(w.name, '@conductor', res.finalText.slice(-1500));
      }
      return res;
    });
    if (fixPool.quotaHit) throw quotaError(fixPool.quotaHit.rate, method, fixStage.part, fixModel, stagesDone);
    if (fixPool.firstError) throw fixPool.firstError;

    stagesDone.push({
      part: fixStage.part,
      seat: fixStage.seat,
      model: fixModel,
      wallSec: round3(Math.max(0, ...fixPool.results.map((r) => r.wallSec))),
      calls: fixPool.results.reduce((sum, r) => sum + r.session.calls, 0),
      tokens: fixPool.results.reduce((sum, r) => sum + r.session.tokens, 0),
      sessions: fixPool.results.reduce((sum, r) => sum + r.session.files, 0),
      exit: fixPool.results.find((r) => r.exit !== 0)?.exit ?? 0,
      workers: fixWorkers.length,
      fix: true,
    });
    lastFinalText = fixPool.results.map((r) => r.finalText).filter(Boolean).join('\n\n') || lastFinalText;
  }
  for (const w of workers) {
    mergeWorkerOwned(workerFolders.get(w.name), folder, w.owns, w.mustNotTouch, copyFile);
  }

  return {
    stages: stagesDone,
    tokens: stagesDone.reduce((sum, s) => sum + s.tokens, 0),
    wallSec: round3(stagesDone.reduce((sum, s) => sum + s.wallSec, 0)),
    calls: stagesDone.reduce((sum, s) => sum + s.calls, 0),
    concurrency: maxConcurrencyUsed,
    workers: workers.length,
    issues: issues.length,
    fixRounds,
    board: boardRel,
    boardPath,
    finalText: lastFinalText.slice(-4000),
  };
}

export async function runBestOf({ n, runOne, models = null, method = 'best-of' }) {
  const settled = await Promise.allSettled(
    Array.from({ length: n }, (_, i) => Promise.resolve().then(() => {
      if (models && existsSync(stopFilePath(models))) {
        throw quotaError('stop-file', method, 'best-of', '', []);
      }
      return runOne(i);
    })),
  );
  const rejections = settled.filter((s) => s.status === 'rejected').map((s) => s.reason);
  if (rejections.length > 0) {
    const quotaErr = rejections.find((err) => err?.code === 'QUOTA' && err.kind !== 'stop-file')
      ?? rejections.find((err) => err?.code === 'QUOTA');
    throw quotaErr ?? rejections[0];
  }
  const results = settled.map((s) => s.value);
  const passing = results.filter((r) => r.grader === 'pass');
  const chosen = passing.length > 0
    ? [...passing].sort((a, b) => (Number(a.tokens) || 0) - (Number(b.tokens) || 0))[0]
    : results[0];
  const grader = passing.length > 0 ? 'pass' : 'fail';
  const tokens = results.reduce((sum, r) => sum + (Number(r.tokens) || 0), 0);
  const calls = results.reduce((sum, r) => sum + (Number(r.calls) || 0), 0);
  const wallSec = round3(Math.max(0, ...results.map((r) => Number(r.wallSec) || 0)));
  const concurrency = results.reduce((sum, r) => sum + (r.concurrency ?? 1), 0);
  const attempts = results.map((r) => ({
    grader: r.grader,
    tokens: r.tokens,
    wallSec: r.wallSec,
  }));
  return {
    chosen,
    grader,
    claimed: Boolean(chosen?.claimed),
    tokens,
    wallSec,
    calls,
    concurrency,
    finalText: String(chosen?.finalText ?? '').slice(-4000),
    stages: chosen?.stages ?? [],
    attempts,
  };
}

export function grade(command, cwd) {
  if (!command || typeof command !== 'string') {
    return { pass: false, exit: 1, out: 'missing grader command' };
  }
  const parts = command.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return { pass: false, exit: 1, out: 'empty grader command' };
  }
  const [bin, ...args] = parts;
  const res = spawnSync(bin, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const exit = res.status ?? 1;
  const out = [res.stdout ?? '', res.stderr ?? '', res.error ? res.error.message : '']
    .filter(Boolean)
    .join('')
    .trim();
  return { pass: exit === 0, exit, out };
}

// A row whose method asked for parallel work but ran as one worker: the swarm planner found no
// pieces or no split, or a subagent keyword left one session file behind.
const ranAsOne = (row) => (row.stages ?? []).some((stage) => (
  stage.fallback === 'no pieces' || stage.fallback === 'no split'
  || ((stage.keyword || stage.subagents) && stage.sessions === 1)
));

export function summarizeMethods(rows, { minRuns = 1 } = {}) {
  const grouped = new Map();
  for (const row of rows) {
    if (!row?.key || !row?.method) continue;
    let byMethod = grouped.get(row.key);
    if (!byMethod) {
      byMethod = new Map();
      grouped.set(row.key, byMethod);
    }
    let list = byMethod.get(row.method);
    if (!list) {
      list = [];
      byMethod.set(row.method, list);
    }
    list.push(row);
  }

  const out = {};
  for (const key of [...grouped.keys()].sort()) {
    const byMethod = grouped.get(key);
    const methodsOut = {};
    for (const method of [...byMethod.keys()].sort()) {
      const list = byMethod.get(method);
      if (list.length < minRuns) continue;
      const fellBack = list.filter(ranAsOne).length;
      methodsOut[method] = {
        n: list.length,
        pass: list.filter((r) => r.grader === 'pass').length,
        claimed: list.filter((r) => r.claimed === true).length,
        falseDone: list.filter((r) => r.falseDone === true).length,
        tokens: median(list.map((r) => r.tokens).filter((v) => typeof v === 'number')) ?? 0,
        wallSec: median(list.map((r) => r.wallSec).filter((v) => typeof v === 'number')) ?? 0,
        calls: median(list.map((r) => r.calls).filter((v) => typeof v === 'number')) ?? 0,
        concurrency: Math.max(1, ...list.map((r) => (typeof r.concurrency === 'number' && Number.isFinite(r.concurrency) ? r.concurrency : 1))),
        // Only when it happened, so single-worker rows keep their old shape.
        ...(fellBack ? { fellBack } : {}),
      };
    }
    if (Object.keys(methodsOut).length > 0) out[key] = methodsOut;
  }
  return out;
}

export function summarizeLz(rows) {
  const grouped = new Map();
  for (const row of rows) {
    if (!row?.key || !row?.method) continue;
    const isLz = 'lzOutcome' in row || 'lzFalseDone' in row || row.hooks === false;
    if (!isLz) continue;
    let byMethod = grouped.get(row.key);
    if (!byMethod) {
      byMethod = new Map();
      grouped.set(row.key, byMethod);
    }
    let list = byMethod.get(row.method);
    if (!list) {
      list = [];
      byMethod.set(row.method, list);
    }
    list.push(row);
  }

  const out = {};
  for (const key of [...grouped.keys()].sort()) {
    const byMethod = grouped.get(key);
    const methodsOut = {};
    for (const method of [...byMethod.keys()].sort()) {
      const list = byMethod.get(method);
      const counts = { '확인됨': 0, '실패': 0, '판정불가': 0, none: 0, lzFalseDone: 0 };
      for (const r of list) {
        if (r.lzOutcome === '확인됨' || r.lzOutcome === '실패' || r.lzOutcome === '판정불가') {
          counts[r.lzOutcome] += 1;
        } else {
          counts.none += 1;
        }
        if (r.lzFalseDone === true) counts.lzFalseDone += 1;
      }
      methodsOut[method] = counts;
    }
    if (Object.keys(methodsOut).length > 0) out[key] = methodsOut;
  }
  return out;
}
