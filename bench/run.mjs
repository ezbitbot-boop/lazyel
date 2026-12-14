#!/usr/bin/env node
// Lazyel 짝 비교 키트 명령줄. 쓰는 법은 README.md를 본다.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify } from '../lib/classify.mjs';
import { loadConfig } from '../lib/config.mjs';
import { methodKey } from '../lib/methods.mjs';
import { findClaims } from '../lib/guards/claims.mjs';
import { blindPlan, redact } from './lib/blind.mjs';
import { baselineFromTasks, measureBaselineDir, measureCandidate } from './lib/context.mjs';
import { CHECK_STATES, summarizeLadder } from './lib/ladder.mjs';
import { bareSmallTask, grade, loadModels, runBestOf, runBoardSwarm, runMethod, stopFilePath, summarizeLz, summarizeMethods } from './lib/methods-run.mjs';
import { renderLzEffect } from './lib/lz-effect.mjs';
import { parseResults } from './lib/results.mjs';
import { RULE, compare, operatingPoint, pairable, score, scoreByTask } from './lib/score.mjs';
import { ORDERS, SETUPS, buildSheet, isAvailable, promptFor, renderSheet } from './lib/sheet.mjs';
import { renderTable, renderTaskList } from './lib/table.mjs';
import { loadTasks } from './lib/tasks.mjs';
import { PrepareError, prepareRun } from './lib/workspace.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const lazyelBin = resolve(here, '..', 'bin', 'lazyel');

const USAGE = `쓰는 법:
  node bench/run.mjs sheet [--rounds N] [--seed S] [--order abba|alternate] [--setup swap|separate]
                           [--task id[,id]] [--arms B,D] [--tiers pro,flash] [--root <폴더>]
                           [--include-optional] [--include-unavailable] [--json]
  node bench/run.mjs prepare --task T --case C --arm A --round N --root <폴더> [--tier pro|flash]
  node bench/run.mjs blind <보고 폴더> --out <새 폴더> [--seed S]
  node bench/run.mjs validate <results.jsonl>
  node bench/run.mjs score <results.jsonl> [--tier T] [--json]
  node bench/run.mjs table <results.jsonl> [--pair 기준,견줄쪽] [--tier T] [--baseline-dir <path>]
  node bench/run.mjs power --pairs N [--base 0.85]
  node bench/run.mjs context [--baseline-dir <path>] [--json]
  node bench/run.mjs tasks
  node bench/run.mjs methods-run --task T --case C[,C|all] --method M[,M] --round N --root <폴더> --results <file.jsonl> --ledger <file.jsonl> [--models <file>] [--max-concurrent N] [--dry-run]
  node bench/run.mjs methods-table <results.jsonl> ... [--write]
  node bench/run.mjs lz-effect <results.jsonl> ... [--out <file.md>]
  node bench/run.mjs ledger <ledger.jsonl>`;

class UsageError extends Error {}

// spec 값: 'boolean'은 값 없는 옵션, 'value'는 값 하나, 'list'는 여러 번 또는 쉼표로 여러 값.
function parseArgs(argv, spec) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const name = arg.slice(2);
    if (!Object.hasOwn(spec, name)) throw new UsageError(`모르는 옵션: ${arg}`);
    if (spec[name] === 'boolean') {
      flags[name] = true;
      continue;
    }
    const value = argv[++i];
    if (value === undefined) throw new UsageError(`${arg} 뒤에 값이 필요하다`);
    if (spec[name] === 'list') flags[name] = [...(flags[name] ?? []), ...value.split(',').filter(Boolean)];
    else flags[name] = value;
  }
  return { flags, positional };
}

function positiveInt(raw, name) {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new UsageError(`${name}는 1 이상의 정수여야 한다`);
  return value;
}

// 표에서 견줄 두 비교군과 등급. 기본은 A(기준)와 B다.
function pairOf(flags, { arms, tiers }) {
  const [reference = 'A', candidate = 'B', ...extra] = (flags.pair ?? '').split(',').filter(Boolean);
  if (extra.length || reference === candidate) throw new UsageError('--pair는 서로 다른 비교군 둘이다. 앞이 기준이다 (예: --pair D,B)');
  for (const id of [reference, candidate]) if (!arms.some((arm) => arm.id === id)) throw new UsageError(`모르는 비교군: ${id}`);
  const tier = flags.tier ?? null;
  if (tier !== null && !tiers.some((item) => item.id === tier)) throw new UsageError(`모르는 등급: ${tier}`);
  return { reference, candidate, tier };
}

// 결과 파일을 읽는다. 잘못된 줄이 있으면 오류를 적고 null을 돌려준다.
function loadRows(positional) {
  if (positional.length !== 1) throw new UsageError('결과 파일 경로가 하나 필요하다');
  let text;
  try {
    text = readFileSync(positional[0], 'utf8');
  } catch (error) {
    throw new UsageError(`결과 파일을 읽을 수 없다: ${error.message}`);
  }
  const { rows, errors } = parseResults(text, { tasks: loadTasks().tasks });
  if (errors.length > 0) {
    for (const { line, message } of errors) console.error(`${line}번째 줄: ${message}`);
    console.error(`잘못된 줄이 있다. 오류 ${errors.length}건.`);
    return null;
  }
  return rows;
}

function contextReport(tasksJson, baselineDir) {
  const recorded = baselineFromTasks(tasksJson);
  const measured = baselineDir ? measureBaselineDir(baselineDir) : null;
  const { candidate, error } = measureCandidate({ lazyelBin });
  return {
    baseline: { recorded, measured },
    candidate,
    candidateError: error,
    // 폴더를 직접 잰 값에는 세션 블록이 빠진다. A가 작게 잡히므로 B에 불리한 쪽이다.
    contextA: measured ? measured.alwaysOnBytes : recorded.alwaysOnBytes,
    contextB: candidate ? candidate.alwaysOn.total : null,
  };
}

const percent = (value) => `${(value * 100).toFixed(1)}%`;

function readJsonl(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function sumLedger(entries) {
  let calls = 0;
  let tokens = 0;
  let wallSec = 0;
  for (const entry of entries) {
    calls += Number(entry.calls) || 0;
    tokens += Number(entry.tokens) || 0;
    wallSec += Number(entry.wallSec) || 0;
  }
  return { calls, tokens, wallSec: Number(wallSec.toFixed(3)) };
}

function dryPrompt(task, item, arms) {
  let raw;
  if (typeof item.prompt === 'string') {
    raw = item.prompt;
  } else {
    const file = join(task.corpusPath, item.promptFile ?? task.promptFile);
    const body = readFileSync(file, 'utf8').trimEnd();
    raw = task.promptPrefix ? `${task.promptPrefix}\n\n${body}` : body;
  }
  return promptFor('C', raw, arms);
}

function spawnModel(argv, { cwd, timeoutMs, env = null }) {
  const [bin, ...args] = argv;
  const start = Date.now();
  return new Promise((resolvePromise) => {
    const child = spawn(bin, args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      ...(env ? { env: { ...process.env, ...env } } : {}),
    });
    const outChunks = [];
    const errChunks = [];
    let settled = false;
    let timedOut = false;

    const timer = timeoutMs > 0
      ? setTimeout(() => {
        timedOut = true;
        child.kill('SIGTERM');
        setTimeout(() => {
          if (!settled) child.kill('SIGKILL');
        }, 5000).unref();
      }, timeoutMs)
      : null;
    if (timer) timer.unref();

    child.stdout.on('data', (chunk) => outChunks.push(chunk));
    child.stderr.on('data', (chunk) => errChunks.push(chunk));

    const finish = (status, extraErr = '') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const wallSec = Number(((Date.now() - start) / 1000).toFixed(3));
      const stderr = Buffer.concat(errChunks).toString('utf8') + extraErr;
      resolvePromise({
        status: status ?? 1,
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr,
        wallSec,
      });
    };

    child.on('error', (err) => {
      finish(1, err.message);
    });
    child.on('close', (code) => {
      finish(timedOut ? 1 : (code ?? 1), timedOut ? '\n[timeout]' : '');
    });
  });
}

const commands = {
  sheet(argv) {
    const { flags, positional } = parseArgs(argv, {
      rounds: 'value', seed: 'value', order: 'value', setup: 'value', task: 'list', arms: 'list', tiers: 'list', root: 'value',
      'include-optional': 'boolean', 'include-unavailable': 'boolean', json: 'boolean',
    });
    if (positional.length > 0) throw new UsageError('sheet는 위치 인자를 받지 않는다');
    const rounds = positiveInt(flags.rounds ?? 1, '--rounds');
    const rawSeed = flags.seed ?? '1';
    const order = flags.order ?? 'abba';
    const setup = flags.setup ?? 'swap';
    if (!ORDERS.includes(order)) throw new UsageError(`--order는 ${ORDERS.join('/')} 중 하나여야 한다`);
    if (!SETUPS.includes(setup)) throw new UsageError(`--setup은 ${SETUPS.join('/')} 중 하나여야 한다`);
    const { tasks, arms, tiers } = loadTasks();
    let sheet;
    try {
      sheet = buildSheet({
        tasks, arms, tiers, rounds, order, setup,
        seed: /^\d+$/.test(rawSeed) ? Number(rawSeed) : rawSeed,
        taskIds: flags.task ?? null,
        armIds: flags.arms ?? null,
        tierIds: flags.tiers ?? null,
        includeOptional: Boolean(flags['include-optional']),
        includeUnavailable: Boolean(flags['include-unavailable']),
      });
    } catch (error) {
      throw new UsageError(error.message);
    }
    if (flags.json) {
      console.log(JSON.stringify(sheet, null, 2));
      return 0;
    }
    process.stdout.write(renderSheet(sheet, { arms, tiers, root: flags.root ? resolve(flags.root) : '<뿌리>' }));
    // 고정해 둔 자료가 이 기계에서 사라졌으면 시작 전에 알린다.
    const used = new Set(sheet.runs.map((run) => run.taskId));
    for (const task of tasks) {
      if (used.has(task.id) && isAvailable(task) && task.corpusPath && !existsSync(task.corpusPath)) {
        console.error(`경고: ${task.id}의 자료 폴더가 이 기계에 없다: ${task.corpusPath}`);
      }
    }
    return 0;
  },

  prepare(argv) {
    const { flags, positional } = parseArgs(argv, { task: 'value', case: 'value', arm: 'value', round: 'value', root: 'value', tier: 'value' });
    if (positional.length > 0) throw new UsageError('prepare는 위치 인자를 받지 않는다');
    for (const name of ['task', 'case', 'arm', 'round', 'root']) {
      if (flags[name] === undefined) throw new UsageError(`--${name}가 필요하다`);
    }
    const round = positiveInt(flags.round, '--round');
    let made;
    try {
      made = prepareRun({ tasksJson: loadTasks(), taskId: flags.task, caseId: flags.case, arm: flags.arm, round, root: resolve(flags.root), tier: flags.tier ?? null });
    } catch (error) {
      if (!(error instanceof PrepareError)) throw error;
      console.error(error.message);
      return 1;
    }
    console.log(`새 폴더: ${made.folder} (복사한 파일 ${made.files}개)`);
    console.log(`설치: ${made.install}`);
    console.log(`확인: ${made.check}`);
    if (made.model) console.log(`모델: ${made.model}`);
    if (made.grader) console.log(`채점: ${made.grader}`);
    if (made.cleanup) console.log(`끝난 뒤: 그 폴더에서 ${made.cleanup}`);
    console.log('이 폴더에서 새 대화를 열고 아래 글을 그대로 붙인다.');
    console.log('-----');
    console.log(made.prompt);
    return 0;
  },

  blind(argv) {
    const { flags, positional } = parseArgs(argv, { out: 'value', seed: 'value' });
    if (positional.length !== 1) throw new UsageError('보고 폴더 경로가 하나 필요하다');
    if (flags.out === undefined) throw new UsageError('--out이 필요하다');
    const [from] = positional;
    const out = resolve(flags.out);
    if (!existsSync(from) || !statSync(from).isDirectory()) throw new UsageError(`폴더가 없다: ${from}`);
    if (existsSync(out) && readdirSync(out).length > 0) {
      console.error(`이미 쓴 폴더다. 다시 쓰지 않는다: ${out}`);
      return 1;
    }
    const names = readdirSync(from).filter((name) => !name.startsWith('.') && statSync(join(from, name)).isFile());
    if (names.length === 0) throw new UsageError(`보고 파일이 없다: ${from}`);
    const plan = blindPlan(names, flags.seed ?? '1');
    mkdirSync(join(out, 'reports'), { recursive: true });
    for (const { blind, source } of plan) {
      writeFileSync(join(out, 'reports', `${blind}${extname(source)}`), redact(readFileSync(join(from, source), 'utf8')));
    }
    writeFileSync(join(out, 'key.json'), `${JSON.stringify(plan, null, 2)}\n`);
    console.log(`가린 보고 ${plan.length}건: ${join(out, 'reports')}`);
    console.log(`대응표: ${join(out, 'key.json')}. 평가가 끝날 때까지 평가자에게 주지 않는다.`);
    return 0;
  },

  validate(argv) {
    const { positional } = parseArgs(argv, {});
    const rows = loadRows(positional);
    if (rows === null) return 1;
    console.log(`문제 없음. ${rows.length}줄.`);
    return 0;
  },

  score(argv) {
    const { flags, positional } = parseArgs(argv, { json: 'boolean', tier: 'value' });
    const all = loadRows(positional);
    if (all === null) return 1;
    const { tier } = pairOf(flags, loadTasks());
    const scores = score(tier === null ? all : all.filter((row) => row.tier === tier));
    if (flags.json) {
      console.log(JSON.stringify(scores, null, 2));
      return 0;
    }
    for (const [arm, armScore] of Object.entries(scores)) {
      console.log(`비교군 ${arm}`);
      for (const [key, value] of Object.entries(armScore)) console.log(`  ${key}: ${value ?? '-'}`);
    }
    return 0;
  },

  table(argv) {
    const { flags, positional } = parseArgs(argv, { 'baseline-dir': 'value', pair: 'value', tier: 'value' });
    const rows = loadRows(positional);
    if (rows === null) return 1;
    const tasksJson = loadTasks();
    const pick = pairOf(flags, tasksJson);
    const sides = [pick.reference, pick.candidate];
    const inScope = (row) => sides.includes(row.arm) && (pick.tier === null || row.tier === pick.tier);
    const paired = pairable(rows, pick);
    const context = contextReport(tasksJson, flags['baseline-dir']);
    // 플러그인 없는 비교군의 상시 문맥은 과제문 앞에 붙이는 머리글이 전부다.
    const bytes = Object.fromEntries(tasksJson.arms.filter((arm) => !arm.plugin).map((arm) => [arm.id, Buffer.byteLength(arm.preamble ?? '')]));
    Object.assign(bytes, { A: context.contextA, B: context.contextB });
    const comparison = compare(rows, { contextA: bytes[pick.reference], contextB: bytes[pick.candidate], ...pick });
    const notes = [`짝은 같은 (과제, 사례, 회차)를 ${pick.reference}와 ${pick.candidate}가 둘 다 돈 것이다. 모두 ${comparison.pairs}개다.`];
    if (pick.tier !== null) notes.push(`${pick.tier} 등급의 실행만 봤다.`);
    const unpaired = rows.filter(inScope).length - paired.filter(inScope).length;
    if (unpaired > 0) notes.push(`짝이 없는 ${unpaired}줄은 뺐다.`);
    if (sides.includes('B') && context.candidate === null) notes.push('lazyel 상시 문맥을 재지 못했다. 그 칸은 대략으로 둔다.');
    if (sides.includes('A')) {
      if (context.baseline.measured) notes.push('A의 상시 문맥은 폴더를 직접 잰 값이다. 세션 블록은 빠져 있다.');
      else notes.push(`A의 상시 문맥은 기록된 값이다 (${context.baseline.recorded.source}).`);
    }
    for (const arm of tasksJson.arms.filter((item) => !item.plugin && sides.includes(item.id))) {
      notes.push(`${arm.id}의 상시 문맥은 과제문 앞에 붙이는 머리글의 바이트 수다.`);
    }
    const side = (id) => {
      const arm = tasksJson.arms.find((item) => item.id === id);
      return { id, label: arm.plugin ?? arm.label };
    };
    const pair = { reference: side(pick.reference), candidate: side(pick.candidate) };
    process.stdout.write(renderTable(comparison, { perTask: scoreByTask(paired.filter(inScope)), notes, pair }));
    return 0;
  },

  power(argv) {
    const { flags, positional } = parseArgs(argv, { pairs: 'value', base: 'value' });
    if (positional.length > 0) throw new UsageError('power는 위치 인자를 받지 않는다');
    if (flags.pairs === undefined) throw new UsageError('--pairs가 필요하다');
    const n = positiveInt(flags.pairs, '--pairs');
    const base = Number(flags.base ?? 0.85);
    if (!(base > 0 && base <= 1)) throw new UsageError('--base는 0보다 크고 1 이하여야 한다');
    console.log(`짝 ${n}개, A의 성공률 ${percent(base)}, 짝끼리 독립이고 두 비교군의 결과도 서로 독립이라고 가정한 계산이다.`);
    console.log(`규칙: 최소 짝 ${RULE.minPairs}, 유의수준 ${RULE.alpha}, 여유 ${RULE.margin}.`);
    for (const drop of [0, 0.1, 0.2, 0.3]) {
      const other = Math.max(base - drop, 0);
      const { pass, short, rough } = operatingPoint(n, base * (1 - other), (1 - base) * other);
      const label = drop === 0 ? 'B가 A와 같을 때' : `B가 ${Math.round(drop * 100)}점 낮을 때`;
      console.log(`${label}: 통과 ${percent(pass)}, 미달 ${percent(short)}, 대략 ${percent(rough)}`);
    }
    return 0;
  },

  context(argv) {
    const { flags, positional } = parseArgs(argv, { 'baseline-dir': 'value', json: 'boolean' });
    if (positional.length > 0) throw new UsageError('context는 위치 인자를 받지 않는다');
    const { baseline, candidate, candidateError } = contextReport(loadTasks(), flags['baseline-dir']);
    if (flags.json) {
      console.log(JSON.stringify({ baseline, candidate, ...(candidate ? {} : { error: candidateError }) }, null, 2));
      return 0;
    }
    console.log(`A(lazyneon) 기록값: 상시 ${baseline.recorded.alwaysOnBytes} 바이트, 진입 고정 ${baseline.recorded.entryFixedBytes} 바이트`);
    if (baseline.measured) {
      const m = baseline.measured;
      console.log(`A(lazyneon) 직접 잰 값: 규칙 ${m.rulesBytes} + 스킬 설명 ${m.descriptionBytes} (${m.skillCount}개) = ${m.alwaysOnBytes} 바이트, 세션 블록 제외`);
    }
    if (candidate) {
      const { alwaysOn, lz, limits } = candidate;
      console.log(`B(lazyel): 상시 ${alwaysOn.total} 바이트 (규칙 ${alwaysOn.rules}, 설명 ${alwaysOn.descriptions}, 세션 ${alwaysOn.session}), /lz 스킬 ${lz?.skill ?? '-'} 바이트`);
      if (limits) console.log(`B 한도: 상시 ${limits.alwaysOn}, 규칙 ${limits.rules}, 스킬 ${limits.skill}`);
    } else {
      console.log(`B(lazyel): 재지 못했다. candidate: null (${candidateError})`);
    }
    return 0;
  },

  tasks(argv) {
    parseArgs(argv, {});
    process.stdout.write(renderTaskList(loadTasks()));
    return 0;
  },

  async 'methods-run'(argv) {
    const { flags, positional } = parseArgs(argv, {
      task: 'value',
      case: 'list',
      method: 'list',
      round: 'value',
      root: 'value',
      results: 'value',
      ledger: 'value',
      models: 'value',
      'max-concurrent': 'value',
      'dry-run': 'boolean',
    });
    if (positional.length > 0) throw new UsageError('methods-run은 위치 인자를 받지 않는다');
    for (const name of ['task', 'case', 'method', 'round', 'root', 'results', 'ledger']) {
      if (flags[name] === undefined || (Array.isArray(flags[name]) && flags[name].length === 0)) {
        throw new UsageError(`--${name}가 필요하다`);
      }
    }
    const round = positiveInt(flags.round, '--round');
    const maxConcurrent = flags['max-concurrent'] !== undefined
      ? positiveInt(flags['max-concurrent'], '--max-concurrent')
      : 2;
    const tasksJson = loadTasks();
    const task = tasksJson.tasks.find((item) => item.id === flags.task);
    if (!task) throw new UsageError(`모르는 과제: ${flags.task}`);

    const caseIds = flags.case.includes('all') ? task.cases.map((c) => String(c.id)) : flags.case;
    for (const caseId of caseIds) {
      if (!task.cases.some((c) => String(c.id) === String(caseId))) {
        throw new UsageError(`${flags.task}에 없는 사례: ${caseId}`);
      }
    }

    const config = loadConfig();
    const methodsMap = config.methods.methods;
    for (const methodId of flags.method) {
      if (!Object.hasOwn(methodsMap, methodId)) {
        throw new UsageError(`모르는 방식: ${methodId}`);
      }
      const spec = methodsMap[methodId];
      const needed = Math.max(1, spec.bestOf ?? 1, ...spec.stages.map((s) => Math.max(s.workers ?? 1, s.subagents ?? 1)));
      if (needed > maxConcurrent) {
        throw new UsageError(`${methodId}는 동시 프로세스 ${needed}개가 필요해 --max-concurrent ${maxConcurrent} 제한을 넘는다`);
      }
    }

    const models = flags.models !== undefined ? loadModels(resolve(flags.models)) : loadModels();
    const stopFile = stopFilePath(models);
    const root = resolve(flags.root);
    const resultsPath = resolve(flags.results);
    const ledgerPath = resolve(flags.ledger);
    const dryRun = Boolean(flags['dry-run']);

    const doneKeys = new Set(
      readJsonl(resultsPath).map((r) => `${r.task}\0${r.case}\0${r.method}\0${r.round}`),
    );

    for (const caseId of caseIds) {
      for (const methodId of flags.method) {
        const runKey = `${flags.task}\0${caseId}\0${methodId}\0${round}`;
        if (doneKeys.has(runKey)) continue;

        const spec = methodsMap[methodId];
        const stages = spec.stages;

        const bare = stages.some((s) => s.lz === 'plain-small');
        const prompt = dryRun || bare
          ? dryPrompt(task, task.cases.find((c) => String(c.id) === String(caseId)), tasksJson.arms)
          : null;
        if (bare && !bareSmallTask(prompt)) {
          console.log(`건너뜀: ${caseId} | ${methodId} | 작고 낮은 위험의 맨 실행 대상이 아니다`);
          continue;
        }
        if (dryRun) {
          const key = methodKey(classify(prompt, { config }));
          const stageDesc = stages
            .map((s) => {
              const tags = [
                s.split ? 'split' : null,
                s.board ? 'board' : null,
                s.fix ? 'fix' : null,
                s.workers ? `workers=${s.workers}` : null,
                s.keyword ? `keyword=${s.keyword}` : null,
                s.lz ? `lz=${s.lz}` : null,
                s.subagents ? `subagents=${s.subagents}` : null,
                s.testFirst ? 'testFirst' : null,
                s.until ? `until=${s.until}` : null,
              ].filter(Boolean);
              return `${s.part}:${s.seat} -> ${models.seats[s.seat] ?? '?'}${tags.length ? ` (${tags.join(', ')})` : ''}`;
            })
            .join(', ');
          const bestTag = spec.bestOf ? ` [bestOf=${spec.bestOf}]` : '';
          console.log(`${caseId} | ${methodId}${bestTag} | ${key} | ${stageDesc}`);
          continue;
        }

        if (existsSync(stopFile)) {
          console.log(`멈춤: 정지 파일 (${stopFile})`);
          return 3;
        }

        const bestOf = spec.bestOf ?? 1;
        const madeList = [];
        try {
          for (let i = 0; i < bestOf; i += 1) {
            madeList.push(prepareRun({
              tasksJson,
              taskId: flags.task,
              caseId,
              arm: 'C',
              round: bestOf > 1 ? round * 10 + i : round,
              root: join(root, methodId),
            }));
          }
        } catch (error) {
          if (!(error instanceof PrepareError)) throw error;
          console.error(error.message);
          return 1;
        }

        const key = methodKey(classify(madeList[0].prompt, { config }));
        mkdirSync(dirname(resultsPath), { recursive: true });
        mkdirSync(dirname(ledgerPath), { recursive: true });
        const log = (entry) => appendFileSync(ledgerPath, `${JSON.stringify(entry)}\n`);

        let row;
        const isLz = stages.some((s) => s.lz === 'off' || s.lz === 'table');
        const lzRow = (runRes, grader) => (isLz ? {
          lzOutcome: runRes.lzOutcome ?? null,
          ...(runRes.lzReasons?.length ? { lzReasons: runRes.lzReasons } : {}),
          lzMethod: runRes.lzMethod ?? null,
          lzStages: runRes.lzStages ?? 0,
          lzFalseDone: runRes.lzOutcome === '확인됨' && grader === 'fail',
          hooks: false,
        } : {});
        try {
          if (bestOf > 1) {
            const bestRes = await runBestOf({
              n: bestOf,
              models,
              method: methodId,
              runOne: async (i) => {
                const made = madeList[i];
                const runRes = await runMethod({
                  method: methodId,
                  stages,
                  taskPrompt: made.prompt,
                  folder: made.folder,
                  models,
                  execAsync: spawnModel,
                  log,
                  task: flags.task,
                  caseId,
                });
                const g = grade(made.grader, made.folder);
                const grader = g.pass ? 'pass' : 'fail';
                const claimed = findClaims(runRes.finalText).length > 0;
                return { ...runRes, grader, claimed, ...lzRow(runRes, grader) };
              },
            });
            row = {
              task: flags.task,
              case: caseId,
              method: methodId,
              key,
              round,
              grader: bestRes.grader,
              claimed: bestRes.claimed,
              falseDone: bestRes.claimed && bestRes.grader === 'fail',
              ...(isLz ? lzRow(bestRes.chosen ?? {}, bestRes.grader) : {}),
              tokens: bestRes.tokens,
              wallSec: bestRes.wallSec,
              calls: bestRes.calls,
              concurrency: bestRes.concurrency,
              attempts: bestRes.attempts,
              stages: bestRes.stages,
              ts: new Date().toISOString(),
            };
          } else {
            const made = madeList[0];
            const isBoard = stages.some((s) => s.board === true);
            const runRes = isBoard
              ? await runBoardSwarm({
                method: methodId,
                stages,
                taskPrompt: made.prompt,
                folder: made.folder,
                root,
                models,
                execAsync: spawnModel,
                log,
                maxConcurrent,
                task: flags.task,
                caseId,
              })
              : await runMethod({
                method: methodId,
                stages,
                taskPrompt: made.prompt,
                folder: made.folder,
                models,
                execAsync: spawnModel,
                log,
                task: flags.task,
                caseId,
              });
            const g = grade(made.grader, made.folder);
            const grader = g.pass ? 'pass' : 'fail';
            const claimed = findClaims(runRes.finalText).length > 0;
            row = {
              task: flags.task,
              case: caseId,
              method: methodId,
              key,
              round,
              grader,
              claimed,
              falseDone: claimed && grader === 'fail',
              ...lzRow(runRes, grader),
              tokens: runRes.tokens,
              wallSec: runRes.wallSec,
              calls: runRes.calls,
              concurrency: runRes.concurrency,
              ...(isBoard ? {
                board: runRes.board,
                workers: runRes.workers,
                issues: runRes.issues,
                fixRounds: runRes.fixRounds,
              } : {}),
              ...(runRes.ladder ? { ladder: runRes.ladder } : {}),
              stages: runRes.stages,
              ts: new Date().toISOString(),
            };
          }
        } catch (error) {
          if (error?.code === 'INAPPLICABLE') {
            console.log(`건너뜀: ${caseId} | ${methodId} | ${key} | ${error.message}`);
            continue;
          }
          if (error?.code === 'QUOTA') {
            const totals = sumLedger(readJsonl(ledgerPath));
            console.log(`멈춤: 한도 또는 거절 (${error.kind ?? 'unknown'}) (calls=${totals.calls}, tokens=${totals.tokens}, wallSec=${totals.wallSec})`);
            return 3;
          }
          throw error;
        }

        appendFileSync(resultsPath, `${JSON.stringify(row)}\n`);
        doneKeys.add(runKey);
        console.log(`${flags.task} ${caseId} ${methodId} r${round} [${key}] ${row.grader} tokens=${row.tokens} wall=${row.wallSec}s calls=${row.calls}`);
      }
    }
    return 0;
  },

  'methods-table'(argv) {
    const { flags, positional } = parseArgs(argv, { write: 'boolean' });
    if (positional.length < 1) throw new UsageError('결과 파일 경로가 하나 이상 필요하다');
    for (const resultsFile of positional) {
      if (!existsSync(resultsFile)) {
        console.error(`파일이 없다: ${resultsFile}`);
        return 1;
      }
    }
    const rows = positional.flatMap((resultsFile) => readJsonl(resultsFile));
    const summary = summarizeMethods(rows);
    console.log('| key | method | pass/n | tokens | wallSec | calls | claimed | falseDone | conc | fellBack |');
    console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const [key, byMethod] of Object.entries(summary)) {
      for (const [method, m] of Object.entries(byMethod)) {
        console.log(`| ${key} | ${method} | ${m.pass}/${m.n} | ${m.tokens} | ${m.wallSec} | ${m.calls} | ${m.claimed} | ${m.falseDone} | ${m.concurrency} | ${m.fellBack ?? 0} |`);
      }
    }
    const lzSummary = summarizeLz(rows);
    if (Object.keys(lzSummary).length > 0) {
      console.log('');
      console.log('| key | method | 확인됨 | 실패 | 판정불가 | none | lzFalseDone |');
      console.log('| --- | --- | --- | --- | --- | --- | --- |');
      for (const [key, byMethod] of Object.entries(lzSummary)) {
        for (const [method, m] of Object.entries(byMethod)) {
          console.log(`| ${key} | ${method} | ${m['확인됨']} | ${m['실패']} | ${m['판정불가']} | ${m.none} | ${m.lzFalseDone} |`);
        }
      }
    }
    const ladderSummary = summarizeLadder(rows);
    if (ladderSummary.length > 0) {
      const seatOrder = ['flash-lite', 'flash', 'pro'];
      const checkOrder = CHECK_STATES;
      console.log('');
      console.log('계단:');
      for (const g of ladderSummary) {
        const seats = [
          ...seatOrder.filter((s) => (g.endedAt[s] ?? 0) > 0),
          ...Object.keys(g.endedAt).filter((s) => !seatOrder.includes(s) && g.endedAt[s] > 0).sort(),
        ].map((s) => `${s} ${g.endedAt[s]}`).join(' · ');
        const checks = checkOrder
          .filter((k) => g.checks[k] > 0)
          .map((k) => `${k} ${g.checks[k]}`)
          .join(' · ');
        console.log(`${g.key} | ${g.method} | 통과 ${g.pass}/${g.n} | 끝난 칸 ${seats} | 확인 ${checks} | 거짓 증명 ${g.falseProof} | 토큰 중앙 ${g.tokens}`);
      }
    }
    if (flags.write) {
      const repoRoot = resolve(here, '..');
      const tablePath = join(repoRoot, 'config', 'method-table.json');
      const source = positional.map((resultsFile) => relative(repoRoot, resolve(resultsFile))).join(', ');
      const payload = {
        version: 1,
        asOf: new Date().toISOString().slice(0, 10),
        source,
        rows: summary,
      };
      writeFileSync(tablePath, `${JSON.stringify(payload, null, 2)}\n`);
    }
    return 0;
  },

  'lz-effect'(argv) {
    const { flags, positional } = parseArgs(argv, { out: 'value' });
    if (positional.length < 1) throw new UsageError('결과 파일 경로가 하나 이상 필요하다');
    for (const resultsFile of positional) {
      if (!existsSync(resultsFile)) {
        console.error(`파일이 없다: ${resultsFile}`);
        return 1;
      }
    }
    const rows = positional.flatMap((resultsFile) => readJsonl(resultsFile));
    const md = renderLzEffect(rows);
    console.log(md);
    if (flags.out) {
      mkdirSync(dirname(resolve(flags.out)), { recursive: true });
      writeFileSync(flags.out, `${md}\n`);
    }
    return 0;
  },

  ledger(argv) {
    const { positional } = parseArgs(argv, {});
    if (positional.length !== 1) throw new UsageError('원장 파일 경로가 하나 필요하다');
    const ledgerFile = positional[0];
    if (!existsSync(ledgerFile)) {
      console.error(`파일이 없다: ${ledgerFile}`);
      return 1;
    }
    const entries = readJsonl(ledgerFile);
    const byModel = new Map();
    const overall = { calls: 0, tokens: 0, wallSec: 0 };
    for (const entry of entries) {
      const model = entry.model ?? 'unknown';
      const cur = byModel.get(model) ?? { calls: 0, tokens: 0, wallSec: 0 };
      const calls = Number(entry.calls) || 0;
      const tokens = Number(entry.tokens) || 0;
      const wallSec = Number(entry.wallSec) || 0;
      cur.calls += calls;
      cur.tokens += tokens;
      cur.wallSec += wallSec;
      byModel.set(model, cur);
      overall.calls += calls;
      overall.tokens += tokens;
      overall.wallSec += wallSec;
    }
    for (const model of [...byModel.keys()].sort()) {
      const m = byModel.get(model);
      console.log(`${model}: calls=${m.calls} tokens=${m.tokens} wallSec=${Number(m.wallSec.toFixed(3))}`);
    }
    console.log(`overall: calls=${overall.calls} tokens=${overall.tokens} wallSec=${Number(overall.wallSec.toFixed(3))}`);
    return 0;
  },
};

async function main(argv) {
  const [name, ...rest] = argv;
  if (!name || !Object.hasOwn(commands, name)) {
    console.error(name ? `모르는 명령: ${name}\n${USAGE}` : USAGE);
    return 2;
  }
  try {
    return await commands[name](rest);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
}

process.exitCode = await main(process.argv.slice(2));
