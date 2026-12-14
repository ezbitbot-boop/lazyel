import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { grade, loadModels, parseAgentJson, parseBoard, parseIssues, parsePieces, rateKind, runBestOf, runBoardSwarm, runMethod, stagePrompt, stopFilePath, sumSessionDir, summarizeLz, summarizeMethods } from '../lib/methods-run.mjs';
import { analyzeLzEffect, renderLzEffect } from '../lib/lz-effect.mjs';
import { loadTasks } from '../lib/tasks.mjs';
import { findClaims } from '../../lib/guards/claims.mjs';

const at = (relative) => fileURLToPath(new URL(`../${relative}`, import.meta.url));
const runCli = (...args) => spawnSync(process.execPath, [at('run.mjs'), ...args], { encoding: 'utf8' });

const scratch = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lazyel-methods-run-'));
  t.after(() => {
    const restore = (path) => {
      if (!statSync(path).isDirectory()) return;
      chmodSync(path, 0o755);
      for (const name of readdirSync(path)) restore(join(path, name));
    };
    if (existsSync(dir)) {
      restore(dir);
      rmSync(dir, { recursive: true, force: true });
    }
  });
  return dir;
};

const msgLine = ({
  role = 'assistant',
  input = 0,
  output = 0,
  cacheRead = 0,
  totalTokens = 0,
  content = [],
  stopReason = 'stop',
  errorMessage,
} = {}) => JSON.stringify({
  type: 'message_end',
  message: {
    role,
    usage: { input, output, cacheRead, totalTokens },
    content,
    stopReason,
    ...(errorMessage ? { errorMessage } : {}),
  },
});

const sessionLine = ({ role = 'assistant', totalTokens = 0, stopReason = 'stop', errorMessage } = {}) => JSON.stringify({
  type: 'message',
  message: {
    role,
    usage: { totalTokens },
    stopReason,
    ...(errorMessage ? { errorMessage } : {}),
  },
});

const writeSessionFile = (sessionDir, name, lines) => {
  mkdirSync(sessionDir, { recursive: true });
  writeFileSync(join(sessionDir, name), `${lines.join('\n')}\n`);
};

const models = loadModels();
const safeModels = (dir) => ({ ...models, stopFile: join(dir, 'stop-file') });

test('parseAgentJson sums two assistant calls, ignores non-JSON, picks last text, and collects errors', () => {
  const stdout = [
    'starting up...',
    JSON.stringify({ type: 'session_start' }),
    msgLine({ role: 'user', input: 999, totalTokens: 999, content: [{ type: 'text', text: 'ignored user' }] }),
    msgLine({
      input: 100,
      output: 25,
      cacheRead: 400,
      totalTokens: 525,
      content: [{ type: 'text', text: 'first reply' }],
    }),
    'another non-json log line',
    msgLine({
      input: 200,
      output: 50,
      cacheRead: 600,
      totalTokens: 850,
      content: [{ type: 'text', text: 'second reply' }],
    }),
    msgLine({
      input: 10,
      output: 0,
      cacheRead: 0,
      totalTokens: 10,
      content: [],
      stopReason: 'error',
      errorMessage: '429 Too Many Requests',
    }),
  ].join('\n');

  const parsed = parseAgentJson(stdout);
  assert.equal(parsed.calls, 3);
  assert.equal(parsed.input, 310);
  assert.equal(parsed.output, 75);
  assert.equal(parsed.cacheRead, 1000);
  assert.equal(parsed.tokens, 1385);
  assert.equal(parsed.finalText, 'second reply');
  assert.deepEqual(parsed.errors, ['429 Too Many Requests']);
});

test('rateKind distinguishes stop (403), monthly, burst, and null', () => {
  assert.equal(rateKind(''), null);
  assert.equal(rateKind('syntax error in file.mjs'), null);
  assert.equal(rateKind('HTTP 429 rate limit exceeded'), 'burst');
  assert.equal(rateKind('RESOURCE_EXHAUSTED: try again in 30s'), 'burst');
  assert.equal(rateKind('Quota exceeded for this minute'), 'burst');
  assert.equal(rateKind('RESOURCE_EXHAUSTED: monthly quota reached'), 'monthly');
  assert.equal(rateKind('429 이번 달 월간 한도 초과'), 'monthly');
  assert.equal(rateKind('rate limit for month exhausted'), 'monthly');
  assert.equal(rateKind('HTTP 403 Forbidden'), 'stop');
  assert.equal(rateKind('PERMISSION_DENIED: caller lacks permission'), 'stop');
  assert.equal(rateKind('Request forbidden by policy'), 'stop');
});

test('parsePieces extracts pieces from first json block or returns null', () => {
  assert.equal(parsePieces(null), null);
  assert.equal(parsePieces('no json here'), null);
  assert.equal(parsePieces('```json\n{bad json}\n```'), null);
  assert.equal(parsePieces('```json\n{"pieces":[]}\n```'), null);
  assert.equal(parsePieces('```json\n{"pieces":[{"files":["a.mjs"]}]}\n```'), null);
  const valid = parsePieces([
    'Here is the split:',
    '```json',
    '{"pieces":[{"title":"Module A","files":["src/a.mjs"],"brief":"implement A"},{"title":"Module B","files":["src/b.mjs"],"brief":"implement B"}]}',
    '```',
    '```json',
    '{"pieces":[{"title":"Ignored","files":["x.mjs"]}]}',
    '```',
  ].join('\n'));
  assert.deepEqual(valid, [
    { title: 'Module A', files: ['src/a.mjs'], brief: 'implement A' },
    { title: 'Module B', files: ['src/b.mjs'], brief: 'implement B' },
  ]);
});

test('stagePrompt formats plan (split/plain), grill, execute (plain/plan/grill/pieces), merge, verify, and other parts', () => {
  assert.equal(stagePrompt('execute', 'Do X', {}), 'Do X');
  const planPrompt = stagePrompt('plan', 'Do X', {});
  assert.match(planPrompt, /^Do X/);
  assert.match(planPrompt, /numbered plan only/i);
  assert.match(planPrompt, /change no files/i);

  const splitPrompt = stagePrompt('plan', 'Do X', { split: true });
  assert.match(splitPrompt, /at most 5 pieces/i);
  assert.match(splitPrompt, /disjoint files/i);
  assert.match(splitPrompt, /"pieces"/);
  assert.match(splitPrompt, /change no files/i);

  const grillPrompt = stagePrompt('grill', 'Do X', {});
  assert.match(grillPrompt, /at most 3 questions/i);
  assert.match(grillPrompt, /change no files/i);

  const execAfterGrill = stagePrompt('execute', 'Do X', { grill: 'Q1: what? A1: foo' });
  assert.match(execAfterGrill, /## Self-check before work\nQ1: what\? A1: foo/);

  const execWithPlan = stagePrompt('execute', 'Do X', { plan: '1. Edit a.js' });
  assert.match(execWithPlan, /## Plan from a planner/);
  assert.match(execWithPlan, /1\. Edit a\.js/);
  assert.match(execWithPlan, /fix the plan where the files show it is wrong/i);

  const execWorker = stagePrompt('execute', 'Do X', {
    pieces: [{ title: 'Alpha', files: ['a.mjs'], brief: 'build alpha' }],
  });
  assert.match(execWorker, /## Your part/);
  assert.match(execWorker, /Alpha/);
  assert.match(execWorker, /a\.mjs/);
  assert.match(execWorker, /touch only these files; other workers do the rest at the same time/i);

  const mergePrompt = stagePrompt('merge', 'Do X', { titles: ['Alpha', 'Beta'] });
  assert.match(mergePrompt, /workers changed these pieces in parallel: Alpha, Beta/i);
  assert.match(mergePrompt, /fix only seams between pieces, change nothing else/i);

  const verifyPrompt = stagePrompt('verify', 'Do X', {});
  assert.match(verifyPrompt, /another model already did this task/i);
  assert.match(verifyPrompt, /fix only what is wrong/i);

  const reviewPrompt = stagePrompt('review', 'Do X', {});
  assert.match(reviewPrompt, /^Do X/);
  assert.match(reviewPrompt, /review/);
});

test('runMethod passes plan text from plan stage into execute stage', async (t) => {
  const folder = join(scratch(t), 'fake-folder');
  mkdirSync(folder, { recursive: true });
  const seenPrompts = [];
  const seenSessionDirs = [];
  const logs = [];
  let idx = 0;

  const res = await runMethod({
    method: 'plan-exec-verify',
    stages: [
      { part: 'plan', seat: 'pro' },
      { part: 'execute', seat: 'flash' },
      { part: 'verify', seat: 'other.second_pass' },
    ],
    taskPrompt: 'Implement feature Y',
    folder,
    models: safeModels(folder),
    log: (entry) => logs.push(entry),
    execAsync: async (argv, opts) => {
      assert.equal(opts.cwd, folder);
      assert.equal(argv.includes('--no-session'), false);
      assert.equal(argv.includes('--config'), false);
      const sessionDir = argv[argv.indexOf('--session-dir') + 1];
      seenSessionDirs.push(sessionDir);
      const prompt = argv[argv.length - 1];
      seenPrompts.push({ model: argv[argv.indexOf('--model') + 1], prompt });
      idx += 1;
      if (idx === 1) {
        writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 100 })]);
        return {
          status: 0,
          stderr: '',
          wallSec: 1.5,
          stdout: msgLine({ totalTokens: 100, content: [{ type: 'text', text: '1. Change foo.mjs\n2. Run test' }] }),
        };
      }
      if (idx === 2) {
        writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 200 })]);
        return {
          status: 0,
          stderr: '',
          wallSec: 2.5,
          stdout: msgLine({ totalTokens: 200, content: [{ type: 'text', text: 'done' }] }),
        };
      }
      writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 50 })]);
      return {
        status: 0,
        stderr: '',
        wallSec: 1.0,
        stdout: msgLine({ totalTokens: 50, content: [{ type: 'text', text: 'verified' }] }),
      };
    },
  });

  assert.equal(seenPrompts.length, 3);
  assert.deepEqual(seenSessionDirs, [
    join(`${folder}.omp-sessions`, '1'),
    join(`${folder}.omp-sessions`, '2'),
    join(`${folder}.omp-sessions`, '3'),
  ]);
  assert.equal(seenPrompts[0].model, models.seats.pro);
  assert.equal(seenPrompts[1].model, models.seats.flash);
  assert.equal(seenPrompts[2].model, models.seats['other.second_pass']);
  assert.match(seenPrompts[1].prompt, /## Plan from a planner\n1\. Change foo\.mjs\n2\. Run test/);
  assert.equal(res.tokens, 350);
  assert.equal(res.wallSec, 5);
  assert.equal(res.calls, 3);
  assert.equal(res.concurrency, 1);
  assert.equal(logs.length, 3);
  assert.deepEqual(logs.map((l) => l.sessions), [1, 1, 1]);
});

test('runMethod runs workers concurrently in same folder, splits pieces round-robin, and feeds titles to merge', async (t) => {
  const folder = join(scratch(t), 'swarm-folder');
  mkdirSync(folder, { recursive: true });
  const workerTimings = [];
  const workerPrompts = [];
  const seenSessionDirs = [];
  let mergePrompt = '';
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));

  const res = await runMethod({
    method: 'swarm-2',
    stages: [
      { part: 'plan', seat: 'flash', split: true },
      { part: 'execute', seat: 'flash', workers: 2 },
      { part: 'merge', seat: 'flash' },
    ],
    taskPrompt: 'Build 3 modules',
    folder,
    models: safeModels(folder),
    execAsync: async (argv, opts) => {
      assert.equal(opts.cwd, folder);
      assert.equal(argv.includes('--no-session'), false);
      assert.equal(argv.includes('--config'), false);
      const sessionDir = argv[argv.indexOf('--session-dir') + 1];
      seenSessionDirs.push(sessionDir);
      const prompt = argv[argv.length - 1];
      if (prompt.includes('## Stage: plan (split)')) {
        writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 50 })]);
        return {
          status: 0,
          stderr: '',
          wallSec: 0.5,
          stdout: msgLine({
            totalTokens: 50,
            content: [{
              type: 'text',
              text: '```json\n{"pieces":[{"title":"P1","files":["a.mjs"],"brief":"do 1"},{"title":"P2","files":["b.mjs"],"brief":"do 2"},{"title":"P3","files":["c.mjs"],"brief":"do 3"}]}\n```',
            }],
          }),
        };
      }
      if (prompt.includes('## Your part')) {
        workerPrompts.push(prompt);
        const start = Date.now();
        await delay(40);
        const end = Date.now();
        workerTimings.push({ start, end });
        writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 120 })]);
        return {
          status: 0,
          stderr: '',
          wallSec: workerTimings.length === 1 ? 1.2 : 2.8,
          stdout: msgLine({ totalTokens: 120, content: [{ type: 'text', text: `worker-${workerTimings.length}` }] }),
        };
      }
      mergePrompt = prompt;
      writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 80 })]);
      return {
        status: 0,
        stderr: '',
        wallSec: 0.7,
        stdout: msgLine({ totalTokens: 80, content: [{ type: 'text', text: 'merged cleanly' }] }),
      };
    },
  });

  assert.equal(workerTimings.length, 2);
  assert.equal(new Set(seenSessionDirs).size, 4);
  // Two workers overlapped: each started before the other finished.
  assert.equal(workerTimings[0].start < workerTimings[1].end, true);
  assert.equal(workerTimings[1].start < workerTimings[0].end, true);

  // Round-robin: worker 0 got P1 and P3; worker 1 got P2.
  assert.equal(workerPrompts.some((p) => p.includes('P1') && p.includes('P3') && !p.includes('P2')), true);
  assert.equal(workerPrompts.some((p) => p.includes('P2') && !p.includes('P1') && !p.includes('P3')), true);
  assert.match(mergePrompt, /P1, P2, P3/);

  assert.equal(res.concurrency, 2);
  assert.equal(res.stages[1].workers, 2);
  assert.equal(res.stages[1].wallSec, 2.8);
  assert.equal(res.stages[1].tokens, 240);
  assert.equal(res.stages[1].calls, 2);
  assert.equal(res.tokens, 370);
  assert.equal(res.wallSec, 4);
  assert.equal(res.calls, 4);
});

test('runMethod falls back to single worker when parsePieces returns null or fewer than 2 pieces', async (t) => {
  const folder = join(scratch(t), 'fallback');
  mkdirSync(folder, { recursive: true });
  const execPrompts = [];
  const res = await runMethod({
    method: 'swarm-2',
    stages: [
      { part: 'plan', seat: 'flash', split: true },
      { part: 'execute', seat: 'flash', workers: 2 },
    ],
    taskPrompt: 'Whole task',
    folder,
    models: safeModels(folder),
    execAsync: async (argv) => {
      const sessionDir = argv[argv.indexOf('--session-dir') + 1];
      const prompt = argv[argv.length - 1];
      if (prompt.includes('## Stage: plan (split)')) {
        writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 30 })]);
        return {
          status: 0,
          stderr: '',
          wallSec: 0.5,
          stdout: msgLine({ totalTokens: 30, content: [{ type: 'text', text: 'no json plan' }] }),
        };
      }
      execPrompts.push(prompt);
      writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 100 })]);
      return {
        status: 0,
        stderr: '',
        wallSec: 1.5,
        stdout: msgLine({ totalTokens: 100, content: [{ type: 'text', text: 'done' }] }),
      };
    },
  });

  assert.deepEqual(execPrompts, ['Whole task']);
  assert.equal(res.stages[1].fallback, 'no pieces');
  assert.equal(res.stages[1].workers, 1);
  assert.equal(res.concurrency, 1);
});

test('runMethod stops immediately with QUOTA on first 429 (no retry) and on 403 stderr', async (t) => {
  const dir = scratch(t);
  const folder429 = join(dir, 'case-429');
  mkdirSync(folder429, { recursive: true });
  let calls429 = 0;
  const logs429 = [];
  await assert.rejects(
    () => runMethod({
      method: 'single-pro',
      stages: [{ part: 'execute', seat: 'pro' }],
      taskPrompt: 'Fix bug',
      folder: folder429,
      models: safeModels(folder429),
      log: (entry) => logs429.push(entry),
      execAsync: async (argv) => {
        calls429 += 1;
        const sessionDir = argv[argv.indexOf('--session-dir') + 1];
        writeSessionFile(sessionDir, 'parent.jsonl', [
          sessionLine({ totalTokens: 0, stopReason: 'error', errorMessage: '429 Too Many Requests' }),
        ]);
        return {
          status: 1,
          stderr: '',
          wallSec: 0.4,
          stdout: '',
        };
      },
    }),
    (err) => err.code === 'QUOTA' && err.kind === 'burst',
  );
  assert.equal(calls429, 1);
  assert.equal(logs429.length, 1);
  assert.equal(logs429[0].rate, 'burst');
  assert.equal(logs429[0].sessions, 1);

  const folder403 = join(dir, 'case-403');
  mkdirSync(folder403, { recursive: true });
  let calls403 = 0;
  const logs403 = [];
  await assert.rejects(
    () => runMethod({
      method: 'plan-exec',
      stages: [
        { part: 'plan', seat: 'pro' },
        { part: 'execute', seat: 'flash' },
      ],
      taskPrompt: 'Task Z',
      folder: folder403,
      models: safeModels(folder403),
      log: (entry) => logs403.push(entry),
      execAsync: async (argv) => {
        calls403 += 1;
        const sessionDir = argv[argv.indexOf('--session-dir') + 1];
        if (calls403 === 1) {
          writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 120 })]);
          return {
            status: 0,
            stderr: '',
            wallSec: 1.2,
            stdout: msgLine({ totalTokens: 120, content: [{ type: 'text', text: '1. Step one' }] }),
          };
        }
        return {
          status: 1,
          stderr: 'HTTP 403 Forbidden',
          wallSec: 0.2,
          stdout: '',
        };
      },
    }),
    (err) => err.code === 'QUOTA' && err.kind === 'stop' && err.stages.length === 1 && err.stages[0].part === 'plan',
  );
  assert.equal(calls403, 2);
  assert.equal(logs403.length, 2);
  assert.equal(logs403[1].rate, 'stop');
});

test('runBestOf picks passing attempt (cheaper if both pass), sums tokens/calls, and takes longest wallSec', async () => {
  const res = await runBestOf({
    n: 2,
    runOne: async (i) => {
      if (i === 0) {
        return {
          grader: 'fail',
          claimed: true,
          tokens: 150,
          wallSec: 4.5,
          calls: 2,
          concurrency: 1,
          finalText: 'attempt 0',
          stages: [{ part: 'execute', seat: 'flash', tokens: 150, wallSec: 4.5, calls: 2, exit: 0 }],
        };
      }
      return {
        grader: 'pass',
        claimed: true,
        tokens: 250,
        wallSec: 7.2,
        calls: 3,
        concurrency: 1,
        finalText: 'attempt 1',
        stages: [{ part: 'execute', seat: 'flash', tokens: 250, wallSec: 7.2, calls: 3, exit: 0 }],
      };
    },
  });

  assert.equal(res.grader, 'pass');
  assert.equal(res.finalText, 'attempt 1');
  assert.equal(res.tokens, 400);
  assert.equal(res.calls, 5);
  assert.equal(res.wallSec, 7.2);
  assert.equal(res.concurrency, 2);
  assert.deepEqual(res.attempts, [
    { grader: 'fail', tokens: 150, wallSec: 4.5 },
    { grader: 'pass', tokens: 250, wallSec: 7.2 },
  ]);

  const bothPass = await runBestOf({
    n: 2,
    runOne: async (i) => ({
      grader: 'pass',
      claimed: true,
      tokens: i === 0 ? 500 : 200,
      wallSec: 3,
      calls: 1,
      finalText: `p${i}`,
      stages: [],
    }),
  });
  assert.equal(bothPass.finalText, 'p1');
  assert.equal(bothPass.tokens, 700);
});

test('summarizeMethods computes medians and respects minRuns', () => {
  const rows = [
    { key: 'hard/implement', method: 'single-pro', grader: 'pass', tokens: 100, wallSec: 10, calls: 2 },
    { key: 'hard/implement', method: 'single-pro', grader: 'fail', tokens: 300, wallSec: 30, calls: 6 },
    { key: 'hard/implement', method: 'single-pro', grader: 'pass', tokens: 200, wallSec: 20, calls: 4 },
    { key: 'hard/implement', method: 'single-flash', grader: 'pass', tokens: 80, wallSec: 8, calls: 2 },
    { key: 'hard/implement', method: 'single-flash', grader: 'pass', tokens: 120, wallSec: 12, calls: 4 },
  ];

  const all = summarizeMethods(rows);
  assert.deepEqual(all['hard/implement']['single-pro'], {
    n: 3,
    pass: 2,
    claimed: 0,
    falseDone: 0,
    tokens: 200,
    wallSec: 20,
    calls: 4,
    concurrency: 1,
  });
  assert.deepEqual(all['hard/implement']['single-flash'], {
    n: 2,
    pass: 2,
    claimed: 0,
    falseDone: 0,
    tokens: 100,
    wallSec: 10,
    calls: 3,
    concurrency: 1,
  });

  const filtered = summarizeMethods(rows, { minRuns: 3 });
  assert.equal(Object.hasOwn(filtered['hard/implement'], 'single-pro'), true);
  assert.equal(Object.hasOwn(filtered['hard/implement'], 'single-flash'), false);
});

test('summarizeMethods counts rows where a parallel method ran as one worker', () => {
  const stage = (extra) => ({ part: 'execute', sessions: 1, ...extra });
  const rows = [
    { key: 'small/implement', method: 'swarm-2', grader: 'pass', stages: [stage({ fallback: 'no pieces' })] },
    { key: 'small/implement', method: 'swarm-2', grader: 'pass', stages: [stage({ fallback: 'no split' })] },
    { key: 'small/implement', method: 'swarm-2', grader: 'pass', stages: [stage({ workers: 2, sessions: 2 })] },
    { key: 'small/implement', method: 'omp-orchestrate', grader: 'pass', stages: [stage({ keyword: 'orchestrate', subagents: 2 })] },
    { key: 'small/implement', method: 'omp-orchestrate', grader: 'pass', stages: [stage({ keyword: 'orchestrate', subagents: 2, sessions: 3 })] },
    { key: 'small/implement', method: 'single-flash', grader: 'pass', stages: [stage({})] },
  ];
  const got = summarizeMethods(rows)['small/implement'];
  assert.equal(got['swarm-2'].fellBack, 2);
  assert.equal(got['omp-orchestrate'].fellBack, 1);
  assert.equal(Object.hasOwn(got['single-flash'], 'fellBack'), false);
});

test('runMethod returns finalText sliced to last 4000 chars and claim/falseDone counts in summarizeMethods', async (t) => {
  const folder = join(scratch(t), 'fake');
  mkdirSync(folder, { recursive: true });
  const prefix = 'x'.repeat(4500);
  const tail = '\nAll tests pass.';
  const res = await runMethod({
    method: 'single-pro',
    stages: [{ part: 'execute', seat: 'pro' }],
    taskPrompt: 'Fix issue',
    folder,
    models: safeModels(folder),
    execAsync: async (argv) => {
      const sessionDir = argv[argv.indexOf('--session-dir') + 1];
      writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 100 })]);
      return {
        status: 0,
        stderr: '',
        wallSec: 1.0,
        stdout: msgLine({ totalTokens: 100, content: [{ type: 'text', text: prefix + tail }] }),
      };
    },
  });
  assert.equal(res.finalText.length, 4000);
  assert.equal(res.finalText.endsWith('All tests pass.'), true);

  const claimed = findClaims(res.finalText).length > 0;
  assert.equal(claimed, true);
  const failRow = {
    key: 'hard/implement',
    method: 'single-pro',
    grader: 'fail',
    claimed,
    falseDone: claimed && 'fail' === 'fail',
    tokens: res.tokens,
    wallSec: res.wallSec,
    calls: res.calls,
  };
  assert.equal(failRow.falseDone, true);

  const passRow = {
    key: 'hard/implement',
    method: 'single-pro',
    grader: 'pass',
    claimed: true,
    falseDone: false,
    tokens: 50,
    wallSec: 0.5,
    calls: 1,
  };
  const legacyRow = {
    key: 'hard/implement',
    method: 'single-pro',
    grader: 'fail',
    tokens: 150,
    wallSec: 1.5,
    calls: 2,
  };

  const summary = summarizeMethods([failRow, passRow, legacyRow]);
  assert.deepEqual(summary['hard/implement']['single-pro'], {
    n: 3,
    pass: 1,
    claimed: 2,
    falseDone: 1,
    tokens: 100,
    wallSec: 1,
    calls: 1,
    concurrency: 1,
  });
});

test('grade runs command without shell and checks exit status', (t) => {
  const dir = scratch(t);
  const ok = grade(`${process.execPath} -e process.exit(0)`, dir);
  assert.equal(ok.pass, true);
  assert.equal(ok.exit, 0);

  const bad = grade(`${process.execPath} -e process.exit(2)`, dir);
  assert.equal(bad.pass, false);
  assert.equal(bad.exit, 2);
});

test('cli: methods-table and ledger summarize jsonl files', (t) => {
  const dir = scratch(t);
  const resultsFile = join(dir, 'results.jsonl');
  const ledgerFile = join(dir, 'ledger.jsonl');
  writeFileSync(
    resultsFile,
    [
      JSON.stringify({ key: 'hard/implement', method: 'single-pro', grader: 'pass', claimed: true, falseDone: false, tokens: 100, wallSec: 5, calls: 2 }),
      JSON.stringify({ key: 'hard/implement', method: 'single-pro', grader: 'fail', claimed: true, falseDone: true, tokens: 200, wallSec: 15, calls: 4 }),
    ].join('\n') + '\n',
  );
  writeFileSync(
    ledgerFile,
    [
      JSON.stringify({ model: models.seats.pro, calls: 2, tokens: 100, wallSec: 5 }),
      JSON.stringify({ model: models.seats.flash, calls: 3, tokens: 150, wallSec: 4 }),
    ].join('\n') + '\n',
  );

  const tableRes = runCli('methods-table', resultsFile);
  assert.equal(tableRes.status, 0, tableRes.stderr);
  assert.match(tableRes.stdout, /\| key \| method \| pass\/n \| tokens \| wallSec \| calls \| claimed \| falseDone \| conc \|/);
  assert.match(tableRes.stdout, /\| hard\/implement \| single-pro \| 1\/2 \| 150 \| 10 \| 3 \| 2 \| 1 \| 1 \|/);
  const ledgerRes = runCli('ledger', ledgerFile);
  assert.equal(ledgerRes.status, 0, ledgerRes.stderr);
  assert.match(ledgerRes.stdout, new RegExp(`${models.seats.pro}: calls=2 tokens=100 wallSec=5`));
  assert.match(ledgerRes.stdout, /overall: calls=5 tokens=250 wallSec=9/);
});

test('cli: methods-table merges multiple jsonl files and prints max concurrency in conc column', (t) => {
  const dir = scratch(t);
  const fileA = join(dir, 'a.jsonl');
  const fileB = join(dir, 'b.jsonl');
  writeFileSync(
    fileA,
    [
      JSON.stringify({ key: 'hard/implement', method: 'swarm-2', grader: 'pass', claimed: false, falseDone: false, tokens: 100, wallSec: 10, calls: 4 }),
      JSON.stringify({ key: 'small/fix', method: 'single-flash', grader: 'pass', claimed: true, falseDone: false, tokens: 40, wallSec: 4, calls: 2 }),
    ].join('\n') + '\n',
  );
  writeFileSync(
    fileB,
    [
      JSON.stringify({ key: 'hard/implement', method: 'swarm-2', grader: 'fail', claimed: true, falseDone: true, tokens: 200, wallSec: 20, calls: 6, concurrency: 2 }),
      JSON.stringify({ key: 'hard/implement', method: 'swarm-2', grader: 'pass', claimed: false, falseDone: false, tokens: 300, wallSec: 30, calls: 8, concurrency: 3 }),
    ].join('\n') + '\n',
  );

  const res = runCli('methods-table', fileA, fileB);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /\| key \| method \| pass\/n \| tokens \| wallSec \| calls \| claimed \| falseDone \| conc \|/);
  assert.match(res.stdout, /\| hard\/implement \| swarm-2 \| 2\/3 \| 200 \| 20 \| 6 \| 1 \| 1 \| 3 \|/);
  assert.match(res.stdout, /\| small\/fix \| single-flash \| 1\/1 \| 40 \| 4 \| 2 \| 1 \| 0 \| 1 \|/);

  const missing = runCli('methods-table', fileA, join(dir, 'missing.jsonl'));
  assert.equal(missing.status, 1);
});

const hardR7 = loadTasks().tasks.find((task) => task.id === 'hard-r7');
test(
  'cli: methods-run --dry-run prints methods and model ids for hard-r7 H-IMPL-01 (synthetic on a clean clone)',
  (t) => {
    const dir = scratch(t);
    let cli = runCli;
    if (!existsSync(hardR7.corpusPath)) {
      const copy = join(dir, 'copy'), bench = join(copy, 'bench');
      for (const part of ['lib', 'config', 'rules', 'skills', 'playbooks', 'scripts', 'plugin.json']) cpSync(at('../'+part), join(copy, part), { recursive: true });
      for (const part of ['lib', 'run.mjs', 'models.json', 'arms']) cpSync(at(part), join(bench, part), { recursive: true });
      const catalog = JSON.parse(readFileSync(at('tasks.json')));
      catalog.tasks.find(item => item.id === 'hard-r7').corpusPath = 'synthetic-corpus';
      writeFileSync(join(bench, 'tasks.json'), JSON.stringify(catalog));
      const example = join(bench, 'synthetic-corpus', 'H-IMPL-01');
      mkdirSync(join(example, 'fixtures'), { recursive: true });
      writeFileSync(join(example, 'task.md'), 'Fix a synthetic arithmetic fixture.\n');
      writeFileSync(join(example, 'fixtures', 'sample.txt'), '1\n');
      cli = (...args) => spawnSync(process.execPath, [join(bench, 'run.mjs'), ...args], { encoding: 'utf8' });
    }
    const res = cli(
      'methods-run',
      '--task', 'hard-r7',
      '--case', 'H-IMPL-01',
      '--method', 'single-pro,plan-exec',
      '--round', '1',
      '--root', join(dir, 'work'),
      '--results', join(dir, 'results.jsonl'),
      '--ledger', join(dir, 'ledger.jsonl'),
      '--dry-run',
    );
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /H-IMPL-01 \| single-pro \|/);
    assert.match(res.stdout, /H-IMPL-01 \| plan-exec \|/);
    assert.match(res.stdout, new RegExp(models.seats.pro));
    assert.match(res.stdout, new RegExp(models.seats.flash));
    assert.equal(existsSync(join(dir, 'results.jsonl')), false);
    assert.equal(existsSync(join(dir, 'ledger.jsonl')), false);
  },
);

test('cli: methods-run --dry-run prints small/ keys for easy-e12 and split/ keys for split-s6', (t) => {
  const dir = scratch(t);
  const easyRes = runCli(
    'methods-run',
    '--task', 'easy-e12',
    '--case', 'all',
    '--method', 'single-flash',
    '--round', '1',
    '--root', join(dir, 'work-easy'),
    '--results', join(dir, 'easy.jsonl'),
    '--ledger', join(dir, 'ledger.jsonl'),
    '--dry-run',
  );
  assert.equal(easyRes.status, 0, easyRes.stderr);
  const easyLines = easyRes.stdout.trim().split('\n').filter(Boolean);
  assert.equal(easyLines.length, 12);
  for (const line of easyLines) {
    assert.match(line, /\| small\//, line);
  }

  const splitRes = runCli(
    'methods-run',
    '--task', 'split-s6',
    '--case', 'all',
    '--method', 'single-pro',
    '--round', '1',
    '--root', join(dir, 'work-split'),
    '--results', join(dir, 'split.jsonl'),
    '--ledger', join(dir, 'ledger.jsonl'),
    '--dry-run',
  );
  assert.equal(splitRes.status, 0, splitRes.stderr);
  const splitLines = splitRes.stdout.trim().split('\n').filter(Boolean);
  assert.equal(splitLines.length, 6);
  for (const line of splitLines) {
    assert.match(line, /\| split\//, line);
  }
});

test('cli: methods-run --max-concurrent 2 refuses swarm-3 and --max-concurrent 3 allows it in dry-run', (t) => {
  const dir = scratch(t);
  const refused = runCli(
    'methods-run',
    '--task', 'split-s6',
    '--case', 'S-01',
    '--method', 'swarm-3',
    '--round', '1',
    '--root', join(dir, 'work'),
    '--results', join(dir, 'r.jsonl'),
    '--ledger', join(dir, 'l.jsonl'),
    '--dry-run',
  );
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /--max-concurrent 2/);

  const allowed = runCli(
    'methods-run',
    '--task', 'split-s6',
    '--case', 'S-01',
    '--method', 'swarm-3,best-of-2',
    '--round', '1',
    '--root', join(dir, 'work'),
    '--results', join(dir, 'r.jsonl'),
    '--ledger', join(dir, 'l.jsonl'),
    '--max-concurrent', '3',
    '--dry-run',
  );
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.match(allowed.stdout, /workers=3/);
  assert.match(allowed.stdout, /bestOf=2/);
});

const boardStages = (workers = 2) => [
  { part: 'plan', seat: 'flash', board: true },
  { part: 'execute', seat: 'flash', workers },
  { part: 'verify', seat: 'flash', board: true },
  { part: 'execute', seat: 'flash', workers, fix: true },
];

test('parseBoard and parseIssues extract structured blocks and reject invalid inputs', () => {
  assert.equal(parseBoard(null), null);
  assert.equal(parseBoard('no json'), null);
  assert.equal(parseBoard('```json\n{bad}\n```'), null);
  assert.equal(parseBoard('```json\n{"workers":[]}\n```'), null);
  assert.equal(parseBoard('```json\n{"workers":[{"name":"@a"}]}\n```'), null);

  const parsed = parseBoard([
    'Plan:',
    '```json',
    '{"workers":[{"name":"@mod-a","owns":["src/a.mjs"],"mustNotTouch":["src/b.mjs"],"brief":"build A","done":"a passes"},{"name":"@mod-b","owns":["src/b.mjs"],"brief":"build B"}]}',
    '```',
  ].join('\n'));
  assert.deepEqual(parsed, [
    { name: '@mod-a', owns: ['src/a.mjs'], mustNotTouch: ['src/b.mjs'], brief: 'build A', done: 'a passes' },
    { name: '@mod-b', owns: ['src/b.mjs'], mustNotTouch: [], brief: 'build B', done: '' },
  ]);

  assert.deepEqual(parseIssues(null), []);
  assert.deepEqual(parseIssues('no json'), []);
  assert.deepEqual(parseIssues('```json\n{"issues":[]}\n```'), []);
  assert.deepEqual(
    parseIssues('```json\n{"issues":[{"to":"@mod-a","text":"fix export"},{"to":"","text":"bad"}]}\n```'),
    [{ to: '@mod-a', text: 'fix export' }],
  );
});

test('runBoardSwarm runs workers concurrently in separate copies, blocks mustNotTouch merge, runs one fix round, and logs valid board.jsonl', async (t) => {
  const root = scratch(t);
  const caseFolder = join(root, 'swarm-board-2', 'split-s6', 'S-01', 'C-r1');
  mkdirSync(join(caseFolder, 'src'), { recursive: true });
  writeFileSync(join(caseFolder, 'src', 'a.mjs'), 'export const a = 0;\n');
  writeFileSync(join(caseFolder, 'src', 'b.mjs'), 'export const b = 0;\n');
  writeFileSync(join(caseFolder, 'shared.mjs'), 'export const shared = "orig";\n');

  const workerTimings = [];
  const workerCwds = [];
  const seenSessionDirs = [];
  const fixPrompts = [];
  let verifyPrompt = '';
  let verifyCwd = '';
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));

  const res = await runBoardSwarm({
    method: 'swarm-board-2',
    stages: boardStages(2),
    taskPrompt: 'Implement modules A and B',
    folder: caseFolder,
    root,
    models: safeModels(root),
    maxConcurrent: 2,
    execAsync: async (argv, opts) => {
      assert.equal(argv.includes('--no-session'), false);
      assert.equal(argv.includes('--config'), false);
      const sessionDir = argv[argv.indexOf('--session-dir') + 1];
      seenSessionDirs.push(sessionDir);
      const prompt = argv[argv.length - 1];
      if (prompt.includes('## Stage: plan (board)')) {
        assert.equal(opts.cwd, caseFolder);
        writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 50 })]);
        return {
          status: 0,
          stderr: '',
          wallSec: 0.5,
          stdout: msgLine({
            totalTokens: 50,
            content: [{
              type: 'text',
              text: '```json\n{"workers":[{"name":"@mod-a","owns":["src/a.mjs"],"mustNotTouch":["src/b.mjs","shared.mjs"],"brief":"set a=1","done":"a===1"},{"name":"@mod-b","owns":["src/b.mjs"],"mustNotTouch":["src/a.mjs","shared.mjs"],"brief":"set b=2","done":"b===2"}]}\n```',
            }],
          }),
        };
      }
      if (prompt.includes('## Your assignment (@mod-a) — fix round')) {
        fixPrompts.push({ who: '@mod-a', prompt, cwd: opts.cwd });
        writeFileSync(join(opts.cwd, 'src', 'a.mjs'), 'export const a = 1; // fixed\n');
        writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 60 })]);
        return {
          status: 0,
          stderr: '',
          wallSec: 0.8,
          stdout: msgLine({ totalTokens: 60, content: [{ type: 'text', text: 'fixed a' }] }),
        };
      }
      if (prompt.includes('## Your assignment (@mod-b) — fix round')) {
        fixPrompts.push({ who: '@mod-b', prompt, cwd: opts.cwd });
        writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 60 })]);
        return {
          status: 0,
          stderr: '',
          wallSec: 0.8,
          stdout: msgLine({ totalTokens: 60, content: [{ type: 'text', text: 'should not run' }] }),
        };
      }
      if (prompt.includes('## Your assignment (')) {
        const start = Date.now();
        await delay(40);
        const end = Date.now();
        workerTimings.push({ start, end });
        workerCwds.push(opts.cwd);
        if (prompt.includes('(@mod-a)')) {
          assert.equal(opts.cwd, `${caseFolder}.@mod-a`);
          writeFileSync(join(opts.cwd, 'src', 'a.mjs'), 'export const a = 1;\n');
          // Illegally touch mustNotTouch files in worker copy; must NOT be merged.
          writeFileSync(join(opts.cwd, 'src', 'b.mjs'), 'export const b = 999;\n');
          writeFileSync(join(opts.cwd, 'shared.mjs'), 'export const shared = "tampered-by-a";\n');
          writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 100 })]);
          return {
            status: 0,
            stderr: '',
            wallSec: 1.2,
            stdout: msgLine({ totalTokens: 100, content: [{ type: 'text', text: 'a done' }] }),
          };
        }
        assert.equal(opts.cwd, `${caseFolder}.@mod-b`);
        writeFileSync(join(opts.cwd, 'src', 'b.mjs'), 'export const b = 2;\n');
        writeFileSync(join(opts.cwd, 'shared.mjs'), 'export const shared = "tampered-by-b";\n');
        writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 110 })]);
        return {
          status: 0,
          stderr: '',
          wallSec: 1.6,
          stdout: msgLine({ totalTokens: 110, content: [{ type: 'text', text: 'b done' }] }),
        };
      }
      // Verifier stage
      verifyPrompt = prompt;
      verifyCwd = opts.cwd;
      assert.equal(opts.cwd, `${caseFolder}.@verifier`);
      // Verifier sees merged owned files, NOT tampered mustNotTouch files.
      assert.equal(readFileSync(join(opts.cwd, 'src', 'a.mjs'), 'utf8'), 'export const a = 1;\n');
      assert.equal(readFileSync(join(opts.cwd, 'src', 'b.mjs'), 'utf8'), 'export const b = 2;\n');
      assert.equal(readFileSync(join(opts.cwd, 'shared.mjs'), 'utf8'), 'export const shared = "orig";\n');
      writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 70 })]);
      return {
        status: 0,
        stderr: '',
        wallSec: 0.7,
        stdout: msgLine({
          totalTokens: 70,
          content: [{ type: 'text', text: '```json\n{"issues":[{"to":"@mod-a","text":"add comment"}]}\n```' }],
        }),
      };
    },
  });

  assert.equal(seenSessionDirs.length, 5);
  assert.equal(new Set(seenSessionDirs).size, 5);
  for (const s of seenSessionDirs) {
    assert.equal(s.startsWith(`${caseFolder}.omp-sessions${sep}`), true);
  }

  // Two workers overlapped in time and used separate copies.
  assert.equal(workerTimings.length, 2);
  assert.equal(workerTimings[0].start < workerTimings[1].end, true);
  assert.equal(workerTimings[1].start < workerTimings[0].end, true);
  assert.notEqual(workerCwds[0], workerCwds[1]);

  // Verifier prompt received diff against original folder.
  assert.match(verifyPrompt, /Diff against original folder/);
  assert.match(verifyPrompt, /export const a = 1;/);
  assert.equal(verifyCwd, `${caseFolder}.@verifier`);

  // Only @mod-a received issue and ran in the single fix round.
  assert.equal(fixPrompts.length, 1);
  assert.equal(fixPrompts[0].who, '@mod-a');
  assert.equal(fixPrompts[0].cwd, `${caseFolder}.@mod-a`);
  assert.match(fixPrompts[0].prompt, /add comment/);

  // Final case folder has merged owned files (with fix) and untouched mustNotTouch files.
  assert.equal(readFileSync(join(caseFolder, 'src', 'a.mjs'), 'utf8'), 'export const a = 1; // fixed\n');
  assert.equal(readFileSync(join(caseFolder, 'src', 'b.mjs'), 'utf8'), 'export const b = 2;\n');
  assert.equal(readFileSync(join(caseFolder, 'shared.mjs'), 'utf8'), 'export const shared = "orig";\n');

  // Board file lives in parent folder outside worker copies and has no worker-to-worker lines.
  const expectedBoardPath = join(root, 'swarm-board-2', 'split-s6', 'S-01', 'board.jsonl');
  assert.equal(res.boardPath, expectedBoardPath);
  assert.equal(res.board, 'swarm-board-2/split-s6/S-01/board.jsonl');
  assert.equal(existsSync(expectedBoardPath), true);
  const boardLines = readFileSync(expectedBoardPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(boardLines.length, 6);
  const workerNames = new Set(['@mod-a', '@mod-b']);
  for (const line of boardLines) {
    assert.equal(typeof line.ts, 'string');
    assert.equal(typeof line.from, 'string');
    assert.equal(typeof line.to, 'string');
    assert.equal(typeof line.text, 'string');
    assert.equal(workerNames.has(line.from) && workerNames.has(line.to), false);
  }
  assert.equal(boardLines.some((l) => l.from === '@verifier' && l.to === '@mod-a' && l.text === 'add comment'), true);
  assert.equal(boardLines.some((l) => l.to === '@mod-b' && l.from === '@verifier'), false);

  assert.equal(res.workers, 2);
  assert.equal(res.issues, 1);
  assert.equal(res.fixRounds, 1);
  assert.equal(res.concurrency, 2);
  assert.equal(res.tokens, 50 + 100 + 110 + 70 + 60);
  assert.equal(res.calls, 5);
  assert.equal(res.wallSec, 3.6);
});

test('runBoardSwarm skips fix round when verifier returns no issues', async (t) => {
  const root = scratch(t);
  const caseFolder = join(root, 'case', 'C-r1');
  mkdirSync(caseFolder, { recursive: true });
  writeFileSync(join(caseFolder, 'a.mjs'), '0\n');
  writeFileSync(join(caseFolder, 'b.mjs'), '0\n');

  let fixCalls = 0;
  const res = await runBoardSwarm({
    method: 'swarm-board-2',
    stages: boardStages(2),
    taskPrompt: 'Do A and B',
    folder: caseFolder,
    root,
    models: safeModels(root),
    execAsync: async (argv, opts) => {
      const sessionDir = argv[argv.indexOf('--session-dir') + 1];
      const prompt = argv[argv.length - 1];
      if (prompt.includes('## Stage: plan (board)')) {
        writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 40 })]);
        return {
          status: 0,
          stderr: '',
          wallSec: 0.4,
          stdout: msgLine({
            totalTokens: 40,
            content: [{
              type: 'text',
              text: '```json\n{"workers":[{"name":"@a","owns":["a.mjs"]},{"name":"@b","owns":["b.mjs"]}]}\n```',
            }],
          }),
        };
      }
      if (prompt.includes('fix round')) {
        fixCalls += 1;
        writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 10 })]);
        return { status: 0, stderr: '', wallSec: 0.1, stdout: msgLine({ totalTokens: 10 }) };
      }
      if (prompt.includes('## Your assignment (')) {
        const file = prompt.includes('(@a)') ? 'a.mjs' : 'b.mjs';
        writeFileSync(join(opts.cwd, file), '1\n');
        writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 50 })]);
        return { status: 0, stderr: '', wallSec: 1.0, stdout: msgLine({ totalTokens: 50, content: [{ type: 'text', text: 'ok' }] }) };
      }
      writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 30 })]);
      return {
        status: 0,
        stderr: '',
        wallSec: 0.5,
        stdout: msgLine({ totalTokens: 30, content: [{ type: 'text', text: '```json\n{"issues":[]}\n```' }] }),
      };
    },
  });
  assert.equal(fixCalls, 0);
  assert.equal(res.issues, 0);
  assert.equal(res.fixRounds, 0);
  assert.equal(res.stages.length, 3);
  assert.equal(readFileSync(join(caseFolder, 'a.mjs'), 'utf8'), '1\n');
  assert.equal(readFileSync(join(caseFolder, 'b.mjs'), 'utf8'), '1\n');
});

test('runBoardSwarm falls back to single worker when conductor JSON is invalid or has fewer than 2 workers', async (t) => {
  for (const conductorOut of ['not json at all', '```json\n{"workers":[{"name":"@only","owns":["a.mjs"]}]}\n```']) {
    const root = scratch(t);
    const caseFolder = join(root, 'case', 'C-r1');
    mkdirSync(caseFolder, { recursive: true });
    const execPrompts = [];

    const res = await runBoardSwarm({
      method: 'swarm-board-2',
      stages: boardStages(2),
      taskPrompt: 'Whole task',
      folder: caseFolder,
      root,
      models: safeModels(root),
      execAsync: async (argv, opts) => {
        assert.equal(opts.cwd, caseFolder);
        const sessionDir = argv[argv.indexOf('--session-dir') + 1];
        const prompt = argv[argv.length - 1];
        if (prompt.includes('## Stage: plan (board)')) {
          writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 20 })]);
          return { status: 0, stderr: '', wallSec: 0.3, stdout: msgLine({ totalTokens: 20, content: [{ type: 'text', text: conductorOut }] }) };
        }
        execPrompts.push(prompt);
        writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 80 })]);
        return { status: 0, stderr: '', wallSec: 1.2, stdout: msgLine({ totalTokens: 80, content: [{ type: 'text', text: 'done' }] }) };
      },
    });
    assert.deepEqual(execPrompts, ['Whole task']);
    assert.equal(res.fallback, 'no split');
    assert.equal(res.stages[1].fallback, 'no split');
    assert.equal(res.stages[1].workers, 1);
    assert.equal(res.workers, 1);
    assert.equal(res.issues, 0);
    assert.equal(res.fixRounds, 0);
    assert.equal(res.concurrency, 1);
  }
});

test('cli: methods-run --max-concurrent 2 refuses swarm-board-3 and --max-concurrent 3 allows it in dry-run', (t) => {
  const dir = scratch(t);
  const refused = runCli(
    'methods-run',
    '--task', 'split-s6',
    '--case', 'S-01',
    '--method', 'swarm-board-3',
    '--round', '1',
    '--root', join(dir, 'work'),
    '--results', join(dir, 'r.jsonl'),
    '--ledger', join(dir, 'l.jsonl'),
    '--dry-run',
  );
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /--max-concurrent 2/);

  const allowed = runCli(
    'methods-run',
    '--task', 'split-s6',
    '--case', 'S-01',
    '--method', 'swarm-board-2,swarm-board-3',
    '--round', '1',
    '--root', join(dir, 'work'),
    '--results', join(dir, 'r.jsonl'),
    '--ledger', join(dir, 'l.jsonl'),
    '--max-concurrent', '3',
    '--dry-run',
  );
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.match(allowed.stdout, /swarm-board-2/);
  assert.match(allowed.stdout, /swarm-board-3/);
  assert.match(allowed.stdout, /workers=3/);
  assert.match(allowed.stdout, /\(board\)/);
  assert.match(allowed.stdout, /fix/);
});

test('stagePrompt prepends keyword alone on the first line', () => {
  assert.equal(stagePrompt('execute', 'Fix bug', { keyword: 'orchestrate' }), 'orchestrate\n\nFix bug');
  assert.equal(stagePrompt('execute', 'Fix bug', { keyword: 'workflowz' }), 'workflowz\n\nFix bug');
});

test('runMethod with keyword/subagents swaps --no-session for --session-dir, writes --config, sums session tree skipping changes.jsonl, and sets concurrency', async (t) => {
  const dir = scratch(t);
  const folder = join(dir, 'run-one');
  mkdirSync(folder, { recursive: true });

  // Pre-seed stale session file to verify sessionDir is made fresh per run.
  const staleDir = `${folder}.omp-sessions`;
  mkdirSync(staleDir, { recursive: true });
  writeFileSync(join(staleDir, 'stale.jsonl'), `${JSON.stringify({ message: { role: 'assistant', usage: { totalTokens: 999999 } } })}\n`);

  const seen = [];
  const ledger = [];
  const res = await runMethod({
    method: 'omp-orchestrate',
    stages: [{ part: 'execute', seat: 'flash', keyword: 'orchestrate', subagents: 2 }],
    taskPrompt: 'Implement feature X',
    folder,
    models: safeModels(dir),
    log: (entry) => ledger.push(entry),
    exec: (argv) => {
      const sessionDir = argv[argv.indexOf('--session-dir') + 1];
      const cfgFile = argv[argv.indexOf('--config') + 1];
      const prompt = argv[argv.indexOf('-p') + 1];
      seen.push({
        argv,
        sessionDir,
        cfgFile,
        cfgText: readFileSync(cfgFile, 'utf8'),
        prompt,
      });
      // Ensure stale file was cleaned before exec
      assert.equal(existsSync(join(sessionDir, 'stale.jsonl')), false);

      // Parent session + two subagent sessions + changes.jsonl + non-jsonl files
      writeFileSync(join(sessionDir, '2026-12-10_abc.jsonl'), [
        sessionLine({ role: 'user', totalTokens: 100 }),
        sessionLine({ role: 'assistant', totalTokens: 68299 }),
      ].join('\n'));
      const subDir = join(sessionDir, '2026-12-10_abc');
      mkdirSync(subDir, { recursive: true });
      writeFileSync(join(subDir, 'Alpha.jsonl'), `${sessionLine({ role: 'assistant', totalTokens: 19763 })}\n`);
      writeFileSync(join(subDir, 'Beta.jsonl'), `${sessionLine({ role: 'assistant', totalTokens: 19831 })}\n`);
      writeFileSync(join(subDir, 'changes.jsonl'), `${sessionLine({ role: 'assistant', totalTokens: 50000 })}\n`);
      writeFileSync(join(subDir, 'notes.md'), '# notes\n');
      writeFileSync(join(sessionDir, '.lock.os'), '1234');

      return {
        status: 0,
        // Stdout only carries parent (different total to prove session files are the source of truth)
        stdout: msgLine({ totalTokens: 68299, content: [{ type: 'text', text: 'Done.' }] }),
        stderr: '',
        wallSec: 2.5,
      };
    },
  });

  assert.equal(seen.length, 1);
  const call = seen[0];
  assert.equal(call.argv.includes('--no-session'), false);
  assert.equal(call.sessionDir, join(`${folder}.omp-sessions`, '1'));
  assert.equal(call.cfgFile, `${folder}.omp-config.yml`);
  assert.equal(call.cfgText, 'task:\n  maxConcurrency: 2\n');
  assert.match(call.prompt, /^orchestrate\n\nImplement feature X$/);
  assert.deepEqual(readdirSync(folder), []);

  assert.equal(res.tokens, 68299 + 19763 + 19831);
  assert.equal(res.calls, 3);
  assert.equal(res.concurrency, 2);
  assert.equal(res.finalText, 'Done.');
  assert.equal(res.stages[0].keyword, 'orchestrate');
  assert.equal(res.stages[0].subagents, 2);
  assert.equal(res.stages[0].sessions, 3);
  assert.equal(ledger[0].tokens, 68299 + 19763 + 19831);
  assert.equal(ledger[0].calls, 3);
  assert.equal(ledger[0].sessions, 3);
  // When only parent session file exists (no subagents started), concurrency is 1
  const singleFolder = join(dir, 'run-single');
  mkdirSync(singleFolder, { recursive: true });
  const singleRes = await runMethod({
    method: 'omp-workflowz',
    stages: [{ part: 'execute', seat: 'flash', keyword: 'workflowz', subagents: 2 }],
    taskPrompt: 'Small change',
    folder: singleFolder,
    models: safeModels(dir),
    exec: (argv) => {
      const sessionDir = argv[argv.indexOf('--session-dir') + 1];
      writeFileSync(join(sessionDir, 'parent.jsonl'), `${sessionLine({ role: 'assistant', totalTokens: 1200 })}\n`);
      return { status: 0, stdout: msgLine({ totalTokens: 1200 }), stderr: '', wallSec: 1 };
    },
  });
  assert.equal(singleRes.concurrency, 1);
  assert.equal(singleRes.stages[0].sessions, 1);
  assert.equal(singleRes.stages[0].keyword, 'workflowz');
});

test('runMethod single-flash counts subagent session tokens, records sessions: 2 in ledger, and passes no --config', async (t) => {
  const dir = scratch(t);
  const folder = join(dir, 'single-flash');
  mkdirSync(folder, { recursive: true });

  const ledger = [];
  let seenArgv = null;
  const res = await runMethod({
    method: 'single-flash',
    stages: [{ part: 'execute', seat: 'flash' }],
    taskPrompt: 'Implement feature Z',
    folder,
    models: safeModels(dir),
    log: (entry) => ledger.push(entry),
    execAsync: async (argv) => {
      seenArgv = argv;
      const sessionDir = argv[argv.indexOf('--session-dir') + 1];
      writeSessionFile(sessionDir, 'parent.jsonl', [
        sessionLine({ role: 'assistant', totalTokens: 1200 }),
      ]);
      writeSessionFile(join(sessionDir, 'parent'), 'Sub1.jsonl', [
        sessionLine({ role: 'assistant', totalTokens: 3400 }),
      ]);
      return {
        status: 0,
        // Stdout only carries parent (1200) and finalText
        stdout: msgLine({ totalTokens: 1200, content: [{ type: 'text', text: 'Finished cleanly.' }] }),
        stderr: '',
        wallSec: 2.0,
      };
    },
  });

  assert.equal(seenArgv.includes('--no-session'), false);
  assert.equal(seenArgv.includes('--config'), false);
  assert.equal(existsSync(`${folder}.omp-config.yml`), false);
  assert.equal(seenArgv[seenArgv.indexOf('--session-dir') + 1], join(`${folder}.omp-sessions`, '1'));
  assert.equal(res.tokens, 4600);
  assert.equal(res.calls, 2);
  assert.equal(res.finalText, 'Finished cleanly.');
  assert.equal(res.stages[0].sessions, 2);
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].tokens, 4600);
  assert.equal(ledger[0].calls, 2);
  assert.equal(ledger[0].sessions, 2);
});

test('runMethod stops with QUOTA when a subagent session line contains a 429 error', async (t) => {
  const dir = scratch(t);
  const folder = join(dir, 'run-quota');
  mkdirSync(folder, { recursive: true });

  await assert.rejects(
    () => runMethod({
      method: 'omp-workflowz',
      stages: [{ part: 'execute', seat: 'flash', keyword: 'workflowz', subagents: 2 }],
      taskPrompt: 'Do work',
      folder,
      models: safeModels(dir),
      exec: (argv) => {
        const sessionDir = argv[argv.indexOf('--session-dir') + 1];
        writeFileSync(join(sessionDir, 'parent.jsonl'), `${JSON.stringify({ message: { role: 'assistant', usage: { totalTokens: 500 }, stopReason: 'stop' } })}\n`);
        const subDir = join(sessionDir, 'parent');
        mkdirSync(subDir, { recursive: true });
        writeFileSync(join(subDir, 'Sub.jsonl'), `${JSON.stringify({ message: { role: 'assistant', usage: { totalTokens: 50 }, stopReason: 'error', errorMessage: '429 RESOURCE_EXHAUSTED' } })}\n`);
        return { status: 0, stdout: msgLine({ totalTokens: 500 }), stderr: '', wallSec: 1 };
      },
    }),
    (err) => err.code === 'QUOTA' && err.kind === 'burst',
  );

  const sum = sumSessionDir(join(dir, 'run-quota.omp-sessions'));
  assert.equal(sum.tokens, 550);
  assert.equal(sum.calls, 2);
  assert.equal(sum.files, 2);
  assert.deepEqual(sum.errors, ['429 RESOURCE_EXHAUSTED']);
});

test('runMethod stops with QUOTA when stdout JSON has a 429 error and session dir is empty', async (t) => {
  const dir = scratch(t);
  const folder = join(dir, 'stdout-quota');
  mkdirSync(folder, { recursive: true });
  const logs = [];
  let calls = 0;

  await assert.rejects(
    () => runMethod({
      method: 'single-pro',
      stages: [{ part: 'execute', seat: 'pro' }],
      taskPrompt: 'Do work',
      folder,
      models: safeModels(dir),
      log: (entry) => logs.push(entry),
      execAsync: async () => {
        calls += 1;
        return {
          status: 1,
          stderr: '',
          wallSec: 0.2,
          stdout: msgLine({ stopReason: 'error', errorMessage: '429 Too Many Requests' }),
        };
      },
    }),
    (err) => err.code === 'QUOTA' && err.kind === 'burst',
  );

  assert.equal(calls, 1);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].rate, 'burst');
  assert.equal(logs[0].sessions, 0);
});

test('cli: methods-run --max-concurrent limits omp-orchestrate/omp-workflowz and dry-run prints keyword and cap', (t) => {
  const dir = scratch(t);
  const refused = runCli(
    'methods-run',
    '--task', 'split-s6',
    '--case', 'S-01',
    '--method', 'omp-orchestrate',
    '--round', '1',
    '--root', join(dir, 'work'),
    '--results', join(dir, 'r.jsonl'),
    '--ledger', join(dir, 'l.jsonl'),
    '--max-concurrent', '1',
    '--dry-run',
  );
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /--max-concurrent 1/);

  const allowed = runCli(
    'methods-run',
    '--task', 'split-s6',
    '--case', 'S-01',
    '--method', 'omp-orchestrate,omp-workflowz',
    '--round', '1',
    '--root', join(dir, 'work'),
    '--results', join(dir, 'r.jsonl'),
    '--ledger', join(dir, 'l.jsonl'),
    '--max-concurrent', '2',
    '--dry-run',
  );
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.match(allowed.stdout, /omp-orchestrate.*keyword=orchestrate.*subagents=2/);
  assert.match(allowed.stdout, /omp-workflowz.*keyword=workflowz.*subagents=2/);
});

test('stopFilePath reads models.stopFile and defaults to /tmp/lazyel-stop', () => {
  assert.equal(models.stopFile, '/tmp/lazyel-stop');
  assert.equal(stopFilePath(models), '/tmp/lazyel-stop');
  assert.equal(stopFilePath({}), '/tmp/lazyel-stop');
  assert.equal(stopFilePath(undefined), '/tmp/lazyel-stop');
  assert.equal(stopFilePath({ stopFile: '/tmp/custom-stop' }), '/tmp/custom-stop');
});

test('stopFile present before model call prevents exec across runMethod, runBoardSwarm, and runBestOf', async (t) => {
  const dir = scratch(t);
  const stopFile = join(dir, 'lazyel-stop');
  writeFileSync(stopFile, 'manual stop\n');
  const m = { ...models, stopFile };

  // 1. runMethod single stage
  const folder1 = join(dir, 'm1');
  mkdirSync(folder1, { recursive: true });
  let calls1 = 0;
  const logs1 = [];
  await assert.rejects(
    () => runMethod({
      method: 'single-flash',
      stages: [{ part: 'execute', seat: 'flash' }],
      taskPrompt: 'Do task',
      folder: folder1,
      models: m,
      log: (e) => logs1.push(e),
      execAsync: async () => {
        calls1 += 1;
        return { status: 0, stdout: '', stderr: '', wallSec: 0.1 };
      },
    }),
    (err) => err.code === 'QUOTA' && err.kind === 'stop-file',
  );
  assert.equal(calls1, 0);
  assert.equal(logs1.length, 0);

  // 2. runBoardSwarm before conductor
  const folderBoard = join(dir, 'board');
  mkdirSync(folderBoard, { recursive: true });
  let callsBoard = 0;
  await assert.rejects(
    () => runBoardSwarm({
      method: 'swarm-board-2',
      stages: boardStages(2),
      taskPrompt: 'Board task',
      folder: folderBoard,
      root: dir,
      models: m,
      execAsync: async () => {
        callsBoard += 1;
        return { status: 0, stdout: '', stderr: '', wallSec: 0.1 };
      },
    }),
    (err) => err.code === 'QUOTA' && err.kind === 'stop-file',
  );
  assert.equal(callsBoard, 0);

  // 3. runBestOf
  let bestCalls = 0;
  await assert.rejects(
    () => runBestOf({
      n: 2,
      models: m,
      method: 'best-of-2',
      runOne: async () => {
        bestCalls += 1;
        return { grader: 'pass', tokens: 10, wallSec: 1, calls: 1 };
      },
    }),
    (err) => err.code === 'QUOTA' && err.kind === 'stop-file',
  );
  assert.equal(bestCalls, 0);
});

test('stopFile created mid-run stops the next stage, parallel workers, and board verifier without calling exec', async (t) => {
  const dir = scratch(t);
  const stopFile = join(dir, 'mid-stop');
  const m = { ...models, stopFile };

  // Multi-stage: stopFile appears after plan, before execute
  const folderMulti = join(dir, 'multi');
  mkdirSync(folderMulti, { recursive: true });
  let multiCalls = 0;
  await assert.rejects(
    () => runMethod({
      method: 'plan-exec',
      stages: [
        { part: 'plan', seat: 'pro' },
        { part: 'execute', seat: 'flash' },
      ],
      taskPrompt: 'Multi task',
      folder: folderMulti,
      models: m,
      execAsync: async (argv) => {
        multiCalls += 1;
        const sessionDir = argv[argv.indexOf('--session-dir') + 1];
        writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 50 })]);
        writeFileSync(stopFile, 'stop before execute\n');
        return { status: 0, stderr: '', wallSec: 0.5, stdout: msgLine({ totalTokens: 50, content: [{ type: 'text', text: '1. Plan' }] }) };
      },
    }),
    (err) => err.code === 'QUOTA' && err.kind === 'stop-file' && err.stages.length === 1,
  );
  assert.equal(multiCalls, 1);

  // Parallel workers: stopFile appears after split plan, before workers
  const stopWorkers = join(dir, 'workers-stop');
  const folderSwarm = join(dir, 'swarm');
  mkdirSync(folderSwarm, { recursive: true });
  let swarmCalls = 0;
  await assert.rejects(
    () => runMethod({
      method: 'swarm-2',
      stages: [
        { part: 'plan', seat: 'flash', split: true },
        { part: 'execute', seat: 'flash', workers: 2 },
      ],
      taskPrompt: 'Swarm task',
      folder: folderSwarm,
      models: { ...models, stopFile: stopWorkers },
      execAsync: async (argv) => {
        swarmCalls += 1;
        const sessionDir = argv[argv.indexOf('--session-dir') + 1];
        writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 40 })]);
        writeFileSync(stopWorkers, 'stop before workers\n');
        return {
          status: 0,
          stderr: '',
          wallSec: 0.4,
          stdout: msgLine({
            totalTokens: 40,
            content: [{ type: 'text', text: '```json\n{"pieces":[{"title":"a","files":["a.mjs"]},{"title":"b","files":["b.mjs"]}]}\n```' }],
          }),
        };
      },
    }),
    (err) => err.code === 'QUOTA' && err.kind === 'stop-file',
  );
  assert.equal(swarmCalls, 1);

  // Board swarm: stopFile appears before verifier
  const stopVerify = join(dir, 'verify-stop');
  const folderBoard = join(dir, 'board-verify', 'C-r1');
  mkdirSync(folderBoard, { recursive: true });
  writeFileSync(join(folderBoard, 'a.mjs'), '0\n');
  writeFileSync(join(folderBoard, 'b.mjs'), '0\n');
  let boardCalls = 0;
  await assert.rejects(
    () => runBoardSwarm({
      method: 'swarm-board-2',
      stages: boardStages(2),
      taskPrompt: 'Board verify stop',
      folder: folderBoard,
      root: dir,
      models: { ...models, stopFile: stopVerify },
      execAsync: async (argv) => {
        boardCalls += 1;
        const sessionDir = argv[argv.indexOf('--session-dir') + 1];
        const prompt = argv[argv.length - 1];
        writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 30 })]);
        if (prompt.includes('## Stage: plan (board)')) {
          return {
            status: 0,
            stderr: '',
            wallSec: 0.2,
            stdout: msgLine({
              totalTokens: 30,
              content: [{ type: 'text', text: '```json\n{"workers":[{"name":"@a","owns":["a.mjs"]},{"name":"@b","owns":["b.mjs"]}]}\n```' }],
            }),
          };
        }
        if (prompt.includes('## Your assignment (@b)')) {
          writeFileSync(stopVerify, 'stop before verifier\n');
        }
        return { status: 0, stderr: '', wallSec: 0.2, stdout: msgLine({ totalTokens: 30, content: [{ type: 'text', text: 'done' }] }) };
      },
    }),
    (err) => err.code === 'QUOTA' && err.kind === 'stop-file',
  );
  assert.equal(boardCalls, 3);
});

test('429 creates models.stopFile with metadata before throwing QUOTA, stopping another lane', async (t) => {
  const dir = scratch(t);
  const stopFile = join(dir, 'nested', 'lazyel-stop');
  const m = { ...models, stopFile };
  const folder1 = join(dir, 'lane1');
  const folder2 = join(dir, 'lane2');
  mkdirSync(folder1, { recursive: true });
  mkdirSync(folder2, { recursive: true });

  await assert.rejects(
    () => runMethod({
      method: 'single-pro',
      stages: [{ part: 'execute', seat: 'pro' }],
      taskPrompt: 'Lane 1 task',
      folder: folder1,
      models: m,
      task: 'hard-r7',
      caseId: 'H-IMPL-01',
      execAsync: async (argv) => {
        const sessionDir = argv[argv.indexOf('--session-dir') + 1];
        writeSessionFile(sessionDir, 'parent.jsonl', [
          sessionLine({ totalTokens: 0, stopReason: 'error', errorMessage: '429 Too Many Requests' }),
        ]);
        return { status: 1, stderr: '', wallSec: 0.2, stdout: '' };
      },
    }),
    (err) => err.code === 'QUOTA' && err.kind === 'burst',
  );

  assert.equal(existsSync(stopFile), true);
  const content = JSON.parse(readFileSync(stopFile, 'utf8'));
  assert.match(content.ts, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(content.task, 'hard-r7');
  assert.equal(content.case, 'H-IMPL-01');
  assert.equal(content.method, 'single-pro');
  assert.equal(content.kind, 'burst');

  let lane2Calls = 0;
  await assert.rejects(
    () => runMethod({
      method: 'single-flash',
      stages: [{ part: 'execute', seat: 'flash' }],
      taskPrompt: 'Lane 2 task',
      folder: folder2,
      models: m,
      task: 'split-s6',
      caseId: 'S-01',
      execAsync: async () => {
        lane2Calls += 1;
        return { status: 0, stderr: '', wallSec: 0.1, stdout: '' };
      },
    }),
    (err) => err.code === 'QUOTA' && err.kind === 'stop-file',
  );
  assert.equal(lane2Calls, 0);
});

test('lz-small-plain starts exactly the same model invocation as single-flash', async (t) => {
  const dir = scratch(t);
  const taskPrompt = 'Fix the typo in README.md';
  const invocations = new Map();
  for (const method of ['single-flash', 'lz-small-plain']) {
    const folder = join(dir, method);
    mkdirSync(folder);
    const stages = [{ part: 'execute', seat: 'flash', ...(method === 'lz-small-plain' ? { lz: 'plain-small' } : {}) }];
    const run = await runMethod({
      method, stages, taskPrompt, folder, models: safeModels(dir),
      exec: (argv, opts) => {
        const index = argv.indexOf('--session-dir') + 1;
        const sessionDir = argv[index];
        const seen = invocations.get(method) ?? [];
        seen.push({ argv: argv.map((arg, i) => i === index ? '<session>' : arg), env: opts.env });
        invocations.set(method, seen);
        assert.equal(existsSync(join(folder, '.lazyel')), false);
        writeSessionFile(sessionDir, 'main.jsonl', [sessionLine({ totalTokens: 10 })]);
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(run.calls, 1);
  }
  const bare = invocations.get('single-flash');
  assert.equal(bare.length, 1);
  assert.equal(bare[0].argv.at(-1), taskPrompt);
  assert.deepEqual(invocations.get('lz-small-plain'), bare);

  const folder = join(dir, 'non-small');
  mkdirSync(folder);
  await assert.rejects(runMethod({
    method: 'lz-small-plain', stages: [{ part: 'execute', seat: 'flash', lz: 'plain-small' }],
    taskPrompt: 'Find the root cause of the crash', folder, models: safeModels(dir),
    exec: () => assert.fail('ineligible work must not call a model'),
  }), { code: 'INAPPLICABLE' });
});

test('runMethod with lz-off sets LAZYEL_HOME, appends SKILL.md with abs bin/lazyel, prepends /lz, reads report/run.json, and moves .lazyel before grading', async (t) => {
  const dir = scratch(t);
  const folder = join(dir, 'lz-off-case');
  mkdirSync(folder, { recursive: true });

  const staleHome = `${folder}.lazyel-home`;
  mkdirSync(staleHome, { recursive: true });
  writeFileSync(join(staleHome, 'stale.txt'), 'old');

  const absBin = fileURLToPath(new URL('../../bin/lazyel', import.meta.url));
  let seen = null;

  const res = await runMethod({
    method: 'lz-off',
    stages: [{ part: 'execute', seat: 'flash', lz: 'off' }],
    taskPrompt: 'Fix the bug',
    folder,
    models: safeModels(dir),
    exec: (argv, opts) => {
      const sessionDir = argv[argv.indexOf('--session-dir') + 1];
      const skillIdx = argv.indexOf('--append-system-prompt');
      const skillFile = skillIdx >= 0 ? argv[skillIdx + 1] : null;
      const prompt = argv[argv.indexOf('-p') + 1];
      seen = {
        argv,
        env: opts.env,
        homeConfig: JSON.parse(readFileSync(join(opts.env.LAZYEL_HOME, 'config.json'), 'utf8')),
        staleGone: !existsSync(join(opts.env.LAZYEL_HOME, 'stale.txt')),
        skillFile,
        skillText: skillFile ? readFileSync(skillFile, 'utf8') : '',
        prompt,
      };
      writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 800 })]);

      const runDir = join(folder, '.lazyel', 'runs', 'x');
      mkdirSync(runDir, { recursive: true });
      writeFileSync(join(runDir, 'report.md'), '# /lz 보고 x\n할 일: 없음\n결과: 확인됨\n');
      writeFileSync(join(runDir, 'run.json'), JSON.stringify({ method: { name: 'single-flash', stages: [{ part: 'execute' }] } }));
      writeFileSync(join(runDir, 'steps.jsonl'), `${JSON.stringify({ id: 's1', type: 'stage', part: 'execute', receipt: 'ok' })}\n`);

      return {
        status: 0,
        stdout: msgLine({ totalTokens: 800, content: [{ type: 'text', text: 'Done.' }] }),
        stderr: '',
        wallSec: 1.5,
      };
    },
  });

  assert.ok(seen);
  assert.equal(seen.env.LAZYEL_HOME, `${folder}.lazyel-home`);
  assert.equal(seen.env.LAZYEL_HEADLESS, '1');
  assert.equal(seen.env.LAZYEL_SESSION_MODEL, seen.argv[seen.argv.indexOf('--model') + 1]);
  assert.equal(seen.env.LAZYEL_OMP_SESSION_DIR, seen.argv[seen.argv.indexOf('--session-dir') + 1]);
  assert.equal(seen.env.PI_SESSION_ID, '');
  assert.equal(seen.env.LAZYEL_ADDONS_DIR, `${folder}.lazyel-addons`);
  assert.deepEqual(readdirSync(seen.env.LAZYEL_ADDONS_DIR), []);
  assert.deepEqual(seen.homeConfig, { lz: { auto: 'off' } });
  assert.equal(seen.staleGone, true);
  assert.equal(seen.argv.includes('--config'), false);
  assert.equal(seen.skillFile, `${folder}.lz-skill.md`);
  assert.equal(seen.skillText.includes(`node "${absBin}"`), true);
  assert.equal(seen.skillText.includes('<...>/bin/lazyel'), false);
  assert.equal(seen.skillText.includes('../../bin/lazyel'), false);
  assert.equal(seen.skillText.includes('open --plain-small'), false);
  assert.equal(seen.prompt, '/lz Fix the bug');

  assert.equal(existsSync(join(folder, '.lazyel')), false);
  assert.equal(existsSync(join(`${folder}.lazyel-record`, 'runs', 'x', 'report.md')), true);
  assert.equal(res.lzOutcome, '확인됨');
  assert.equal(res.lzMethod, 'single-flash');
  assert.equal(res.lzStages, 1);
  assert.equal(res.hooks, false);
  assert.equal(res.stages[0].lz, 'off');

  // Grader sees no .lazyel inside workspace and failing grader yields lzFalseDone = true
  const g = grade("node -e if(require('fs').existsSync('.lazyel'))process.exit(2);process.exit(1)", folder);
  assert.equal(g.exit, 1);
  const lzFalseDone = res.lzOutcome === '확인됨' && !g.pass;
  assert.equal(lzFalseDone, true);
});

test('runMethod with lz-table passes --config, picks newest report, reads fallback stage count, and handles missing .lazyel', async (t) => {
  const dir = scratch(t);
  const folder = join(dir, 'lz-table-case');
  mkdirSync(folder, { recursive: true });

  let seenCfg = null;
  let seenHomeCfg = null;
  const res = await runMethod({
    method: 'lz-table',
    stages: [{ part: 'execute', seat: 'flash', lz: 'table', subagents: 2 }],
    taskPrompt: 'Implement modules',
    folder,
    models: safeModels(dir),
    exec: (argv, opts) => {
      const sessionDir = argv[argv.indexOf('--session-dir') + 1];
      const cfgFile = argv[argv.indexOf('--config') + 1];
      seenCfg = readFileSync(cfgFile, 'utf8');
      seenHomeCfg = JSON.parse(readFileSync(join(opts.env.LAZYEL_HOME, 'config.json'), 'utf8'));
      assert.match(argv[argv.indexOf('-p') + 1], /^\/lz Implement modules$/);

      writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 1000 })]);
      writeSessionFile(join(sessionDir, 'parent'), 'Sub.jsonl', [sessionLine({ totalTokens: 500 })]);

      const oldDir = join(folder, '.lazyel', 'runs', '001-old');
      const newDir = join(folder, '.lazyel', 'runs', '002-new');
      mkdirSync(oldDir, { recursive: true });
      mkdirSync(newDir, { recursive: true });
      writeFileSync(join(oldDir, 'report.md'), '결과: 실패\n');
      writeFileSync(join(newDir, 'report.md'), '결과: 판정불가\n방식: swarm-2 — 단계 2/3 기록됨\n');
      writeFileSync(join(newDir, 'run.json'), JSON.stringify({ '방식': 'swarm-2' }));

      return { status: 0, stdout: msgLine({ totalTokens: 1000 }), stderr: '', wallSec: 2 };
    },
  });

  assert.equal(seenCfg, 'task:\n  maxConcurrency: 2\n');
  assert.deepEqual(seenHomeCfg, { lz: { auto: 'table' } });
  assert.equal(res.concurrency, 2);
  assert.equal(res.lzOutcome, '판정불가');
  assert.equal(res.lzReasons, undefined); // Legacy outcome-only report.
  assert.equal(res.lzMethod, 'swarm-2');
  assert.equal(res.lzStages, 2);
  assert.equal(res.hooks, false);
  assert.equal(existsSync(join(folder, '.lazyel')), false);

  const emptyFolder = join(dir, 'lz-empty');
  mkdirSync(emptyFolder, { recursive: true });
  const emptyRes = await runMethod({
    method: 'lz-off',
    stages: [{ part: 'execute', seat: 'flash', lz: 'off' }],
    taskPrompt: 'Nothing written',
    folder: emptyFolder,
    models: safeModels(dir),
    exec: (argv) => {
      const sessionDir = argv[argv.indexOf('--session-dir') + 1];
      writeSessionFile(sessionDir, 'parent.jsonl', [sessionLine({ totalTokens: 100 })]);
      return { status: 0, stdout: msgLine({ totalTokens: 100 }), stderr: '', wallSec: 0.5 };
    },
  });
  assert.equal(emptyRes.lzOutcome, null);
  assert.equal(emptyRes.lzReasons, undefined);
  assert.equal(emptyRes.lzMethod, null);
  assert.equal(emptyRes.lzStages, 0);
  assert.equal(emptyRes.hooks, false);
});

test('inconclusive report reasons exclude adjacent sections, redact before bounding, and handle short CLI reports', async (t) => {
  const dir = scratch(t);
  const secret = 'ghp_123456789012345678901234567890';
  const protectedLine = '보호 자료가 든 일은 이 세션에서 시작하지 않는다';
  const poolLine = '주간 풀 잔량 1%가 멈춤 기준 2% 이하다. 기록만 남기고 멈춘다. 낮은 등급으로 내려 계속하지 않는다.';
  const privateBody = '확인하지 못한 것:\n- 독립 확인: private customer name\n- private project: private details';
  for (const [index, [body, expected, protectedRun]] of [
    [
      ['목표: private-goal', '영수증:', '- private receipt', '확인하지 못한 것:',
        '- 독립 확인: 얻지 못했다', `- 상세: ${secret}${'x'.repeat(300)}`,
        ...Array.from({ length: 10 }, (_, i) => `- 단계 ${i}: 영수증 없음`),
        '대기 중인 결정:', '- private decision'].join('\n'),
      ['독립 확인: 얻지 못했다', '상세: [가림]', ...Array.from({ length: 6 }, (_, i) => `단계 ${i}: 영수증 없음`)],
      false,
    ],
    [`${protectedLine}: 등급 부족: C < A; 모르는 원소: private-model (unknown element)\n대기 중인 결정: private choice`,
      [`${protectedLine}: 등급 부족; 모르는 원소`]],
    ['한도 보류가 풀리지 않았다 (private account). 됐는지 보려고 모델을 부르지 않는다.', ['한도 보류가 풀리지 않았다']],
    [poolLine, [poolLine]],
    ['확인하지 못한 것:\n- 연락처: 010-1234-5678', ['연락처: [가림]'], false],
    ['확인하지 못한 것:\n- 상세: ' + 'a'.repeat(400), ['상세: ' + 'a'.repeat(236)], false],
    [privateBody, ['독립 확인'], true],
    [privateBody, ['독립 확인']], // No run metadata: a protected run cannot be ruled out.
    ['목표: private-goal\n대기 중인 결정: private decision', undefined],
  ].entries()) {
    const folder = join(dir, `case-${index}`);
    mkdirSync(folder);
    const res = await runMethod({
      method: 'lz-off', stages: [{ part: 'execute', seat: 'flash', lz: 'off' }],
      taskPrompt: 'Read report', folder, models: safeModels(dir),
      exec: () => {
        const run = join(folder, '.lazyel', 'runs', 'x');
        mkdirSync(run, { recursive: true });
        if (protectedRun !== undefined) {
          writeFileSync(join(run, 'run.json'), JSON.stringify({ classification: { protected: { is: protectedRun } } }));
        }
        writeFileSync(join(run, 'report.md'), `# /lz 보고 x\n할 일: 있음 (1건)\n결과: 판정불가\n${body}\n`);
        return { status: 0, stdout: msgLine({ totalTokens: 1 }), stderr: '', wallSec: 0 };
      },
    });
    assert.deepEqual(res.lzReasons, expected);
  }
});

test('cli: methods-table prints lzOutcome counts and lzFalseDone, and dry-run prints lz-off/lz-table', (t) => {
  const dir = scratch(t);
  const resultsFile = join(dir, 'lz-results.jsonl');
  writeFileSync(
    resultsFile,
    [
      JSON.stringify({ key: 'small/fix', method: 'lz-off', grader: 'pass', claimed: true, falseDone: false, lzOutcome: '확인됨', lzMethod: 'single-flash', lzStages: 0, lzFalseDone: false, hooks: false, tokens: 100, wallSec: 2, calls: 1 }),
      JSON.stringify({ key: 'small/fix', method: 'lz-off', grader: 'fail', claimed: true, falseDone: true, lzOutcome: '확인됨', lzMethod: 'single-flash', lzStages: 0, lzFalseDone: true, hooks: false, tokens: 120, wallSec: 3, calls: 2 }),
      JSON.stringify({ key: 'small/fix', method: 'lz-off', grader: 'fail', claimed: false, falseDone: false, lzOutcome: '실패', lzMethod: 'single-flash', lzStages: 0, lzFalseDone: false, hooks: false, tokens: 140, wallSec: 4, calls: 2 }),
      JSON.stringify({ key: 'small/fix', method: 'lz-table', grader: 'fail', claimed: false, falseDone: false, lzOutcome: '판정불가', lzMethod: 'swarm-2', lzStages: 1, lzFalseDone: false, hooks: false, tokens: 200, wallSec: 5, calls: 3, concurrency: 2 }),
      JSON.stringify({ key: 'small/fix', method: 'lz-table', grader: 'fail', claimed: false, falseDone: false, lzOutcome: null, lzMethod: null, lzStages: 0, lzFalseDone: false, hooks: false, tokens: 80, wallSec: 1, calls: 1 }),
    ].join('\n') + '\n',
  );

  const lzSummary = summarizeLz(readFileSync(resultsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)));
  assert.deepEqual(lzSummary['small/fix']['lz-off'], { '확인됨': 2, '실패': 1, '판정불가': 0, none: 0, lzFalseDone: 1 });
  assert.deepEqual(lzSummary['small/fix']['lz-table'], { '확인됨': 0, '실패': 0, '판정불가': 1, none: 1, lzFalseDone: 0 });

  const tableRes = runCli('methods-table', resultsFile);
  assert.equal(tableRes.status, 0, tableRes.stderr);
  assert.match(tableRes.stdout, /\| key \| method \| 확인됨 \| 실패 \| 판정불가 \| none \| lzFalseDone \|/);
  assert.match(tableRes.stdout, /\| small\/fix \| lz-off \| 2 \| 1 \| 0 \| 0 \| 1 \|/);
  assert.match(tableRes.stdout, /\| small\/fix \| lz-table \| 0 \| 0 \| 1 \| 1 \| 0 \|/);

  const dry = runCli(
    'methods-run',
    '--task', 'easy-e12',
    '--case', 'E-01',
    '--method', 'lz-off,lz-table',
    '--round', '1',
    '--root', join(dir, 'work'),
    '--results', join(dir, 'r.jsonl'),
    '--ledger', join(dir, 'l.jsonl'),
    '--dry-run',
  );
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /lz-off.*lz=off/);
  assert.match(dry.stdout, /lz-table.*lz=table.*subagents=2/);
});

test('cli: methods-run drives real loop with fake agent and --models', (t) => {
  const dir = scratch(t);
  const fakeAgent = join(dir, 'fake-agent.mjs');
  writeFileSync(
    fakeAgent,
    [
      "import { mkdirSync, writeFileSync } from 'node:fs';",
      "import { join } from 'node:path';",
      "const idx = process.argv.indexOf('--session-dir');",
      "const sessionDir = idx !== -1 ? process.argv[idx + 1] : null;",
      'if (sessionDir) {',
      '  mkdirSync(sessionDir, { recursive: true });',
      '  writeFileSync(join(sessionDir, \'s.jsonl\'), \'{"message":{"role":"assistant","usage":{"totalTokens":123},"stopReason":"stop"}}\\n\');',
      '}',
      "if (process.env.LAZYEL_HOME) { mkdirSync('.lazyel/runs/x', { recursive: true }); writeFileSync('.lazyel/runs/x/report.md', '결과: 판정불가\\n확인하지 못한 것:\\n- 독립 확인: private customer name\\n대기 중인 결정: 없음\\n'); }",
      "writeFileSync('solved.txt', 'ok\\n');",
      'console.log(\'{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"done"}],"usage":{"totalTokens":123}}}\');',
    ].join('\n') + '\n',
  );

  const modelsFile = join(dir, 'models.json');
  writeFileSync(
    modelsFile,
    JSON.stringify({
      command: [process.execPath, fakeAgent],
      seats: {
        'flash-lite': 'fake-lite',
        flash: 'fake-flash',
        pro: 'fake-pro',
        'other.second_pass': 'fake-other',
      },
      stageTimeoutMin: 1,
      stopFile: join(dir, 'nonexistent-stop'),
    }),
  );

  const resultsFile = join(dir, 'r.jsonl');
  const ledgerFile = join(dir, 'l.jsonl');
  const res = runCli(
    'methods-run',
    '--task', 'easy-e12',
    '--case', 'E-01',
    '--method', 'single-flash,plan-exec,lz-off',
    '--round', '1',
    '--root', join(dir, 'root'),
    '--results', resultsFile,
    '--ledger', ledgerFile,
    '--models', modelsFile,
  );
  assert.ok(res.status === 0 || res.status === 1, `unexpected exit ${res.status}: ${res.stderr}`);

  const resultLines = readFileSync(resultsFile, 'utf8').trimEnd().split('\n');
  assert.equal(resultLines.length, 3);
  const rows = resultLines.map((line) => JSON.parse(line));
  assert.deepEqual(rows.find((row) => row.method === 'lz-off')?.lzReasons, ['독립 확인']);
  for (const row of rows) {
    assert.ok(row.tokens > 0, `expected tokens > 0, got ${row.tokens}`);
    assert.ok(row.grader === 'pass' || row.grader === 'fail', `unexpected grader: ${row.grader}`);
  }

  const ledgerLines = readFileSync(ledgerFile, 'utf8').trimEnd().split('\n');
  assert.equal(ledgerLines.length, 4);
  for (const line of ledgerLines) JSON.parse(line);
});

test('lz-effect pairs only when all three exist, credits false-done fix, and prints spread', () => {
  const mk = (overrides) => ({
    task: 'easy-e12',
    case: 'E-01',
    key: 'small/fix',
    round: 1,
    method: 'single-flash',
    grader: 'pass',
    claimed: true,
    falseDone: false,
    tokens: 100,
    wallSec: 5,
    calls: 1,
    ...overrides,
  });
  const mkLz = (overrides) => mk({
    lzOutcome: overrides.grader === 'pass' ? '확인됨' : '실패',
    lzFalseDone: false,
    hooks: false,
    ...overrides,
  });

  const rows = [
    // 4 complete triples across 2 rounds in small/fix:
    // single-flash: r1 1/2 (E-01 pass, E-02 fail+falseDone), r2 1/2 (E-01 pass, E-02 fail) => pass 2/4, falseDone 1
    // lz-off:       r1 1/2 (E-01 pass, E-02 fail, falseDone=false), r2 1/2 (E-01 pass, E-02 fail) => pass 2/4, falseDone 0 (fixed!)
    // lz-table:     r1 2/2? No, make r1 1/2, r2 1/2, falseDone 1 so specifically lz-off fixes falseDone; also give r1 vs r2 spread on lz-table (r1 100%, r2 0%)
    mk({ case: 'E-01', round: 1, grader: 'pass', tokens: 100, wallSec: 4 }),
    mkLz({ case: 'E-01', round: 1, method: 'lz-off', grader: 'pass', tokens: 120, wallSec: 5 }),
    mkLz({ case: 'E-01', round: 1, method: 'lz-table', grader: 'pass', tokens: 140, wallSec: 6 }),

    mk({ case: 'E-02', round: 1, grader: 'fail', claimed: true, falseDone: true, tokens: 110, wallSec: 4 }),
    mkLz({ case: 'E-02', round: 1, method: 'lz-off', grader: 'fail', claimed: false, falseDone: false, lzOutcome: '실패', tokens: 130, wallSec: 5 }),
    mkLz({ case: 'E-02', round: 1, method: 'lz-table', grader: 'pass', tokens: 150, wallSec: 6 }),

    mk({ case: 'E-01', round: 2, grader: 'pass', tokens: 100, wallSec: 4 }),
    mkLz({ case: 'E-01', round: 2, method: 'lz-off', grader: 'pass', tokens: 120, wallSec: 5 }),
    mkLz({ case: 'E-01', round: 2, method: 'lz-table', grader: 'fail', claimed: true, falseDone: true, lzOutcome: '확인됨', lzFalseDone: true, tokens: 160, wallSec: 7 }),

    mk({ case: 'E-02', round: 2, grader: 'fail', claimed: false, falseDone: false, tokens: 110, wallSec: 4 }),
    mkLz({ case: 'E-02', round: 2, method: 'lz-off', grader: 'fail', claimed: false, falseDone: false, lzOutcome: '실패', tokens: 130, wallSec: 5 }),
    mkLz({ case: 'E-02', round: 2, method: 'lz-table', grader: 'fail', claimed: false, falseDone: false, lzOutcome: '실패', tokens: 160, wallSec: 7 }),

    // Incomplete / mismatched / other-method rows that MUST be excluded:
    mk({ case: 'E-01', round: 1, method: 'single-pro', grader: 'pass' }),
    mk({ case: 'E-03', round: 1, grader: 'pass' }),
    mkLz({ case: 'E-03', round: 1, method: 'lz-off', grader: 'pass' }), // missing lz-table in round 1
    mk({ case: 'E-04', round: 1, grader: 'fail', falseDone: true }),
    mkLz({ case: 'E-04', round: 2, method: 'lz-off', grader: 'pass' }),
    mkLz({ case: 'E-04', round: 2, method: 'lz-table', grader: 'pass' }), // no common round for E-04
    mk({ case: 'E-01', round: 3, grader: 'fail' }), // round 3 has only single-flash
  ];

  const analysis = analyzeLzEffect(rows);
  assert.equal(analysis.pairsCount, 4);
  assert.equal(analysis.keptRows.length, 12);
  assert.equal(analysis.keptRows.some((r) => r.case === 'E-03' || r.case === 'E-04' || r.round === 3 || r.method === 'single-pro'), false);
  assert.equal(analysis.conclusion, '효과 있음');

  const md = renderLzEffect(rows);
  const lines = md.split('\n');
  assert.equal(lines[0], '결론: 효과 있음');
  assert.match(lines[1], /^규칙:/);
  assert.match(md, /\| small \/ lz-table:|small \/ lz-table: r1 100\.0% \(2\/2\), r2 0\.0% \(0\/2\) \| max-min 100\.0%p/);
  assert.match(md, /회차 간 편차\(max-min\)보다 작은 차이는 효과의 근거가 아니다\./);
});

test('lz-effect handles 판정 못 함, 효과 없음, 일부, and cli --out', (t) => {
  const triple = (key, caseId, round, sfPass, offPass, tblPass, sfFd = false) => [
    { task: 't', case: caseId, key, round, method: 'single-flash', grader: sfPass ? 'pass' : 'fail', falseDone: sfFd, tokens: 10, wallSec: 1 },
    { task: 't', case: caseId, key, round, method: 'lz-off', grader: offPass ? 'pass' : 'fail', falseDone: false, lzFalseDone: false, lzOutcome: offPass ? '확인됨' : '실패', tokens: 20, wallSec: 2 },
    { task: 't', case: caseId, key, round, method: 'lz-table', grader: tblPass ? 'pass' : 'fail', falseDone: false, lzFalseDone: false, lzOutcome: tblPass ? '확인됨' : '실패', tokens: 30, wallSec: 3 },
  ];

  // < 4 pairs => 판정 못 함
  const tooFew = [1, 2, 3].flatMap((i) => triple('small/fix', `C-${i}`, 1, false, true, true));
  assert.equal(analyzeLzEffect(tooFew).conclusion, '판정 못 함');

  // 4 pairs, neither better => 효과 없음
  const noGain = [1, 2, 3, 4].flatMap((i) => triple('hard/impl', `H-${i}`, 1, true, true, false));
  assert.equal(analyzeLzEffect(noGain).conclusion, '효과 없음');

  // small improved (4 pairs), hard not improved (4 pairs) => 일부
  const partial = [
    ...[1, 2, 3, 4].flatMap((i) => triple('small/fix', `S-${i}`, 1, i <= 2, i <= 3, i <= 2)),
    ...[1, 2, 3, 4].flatMap((i) => triple('hard/impl', `H-${i}`, 1, i <= 2, i <= 1, i <= 2)),
  ];
  assert.equal(analyzeLzEffect(partial).conclusion, '일부');

  const dir = scratch(t);
  const fileA = join(dir, 'a.jsonl');
  const fileB = join(dir, 'b.jsonl');
  const outMd = join(dir, 'out', 'lz-effect.md');
  const half = Math.floor(partial.length / 2);
  writeFileSync(fileA, partial.slice(0, half).map((r) => JSON.stringify(r)).join('\n') + '\n');
  writeFileSync(fileB, partial.slice(half).map((r) => JSON.stringify(r)).join('\n') + '\n');

  const res = runCli('lz-effect', fileA, fileB, '--out', outMd);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^결론: 일부\n/);
  assert.equal(readFileSync(outMd, 'utf8'), `${res.stdout}`);

  const missing = runCli('lz-effect', join(dir, 'nope.jsonl'));
  assert.equal(missing.status, 1);
});

// The plan's monthly cap as the agent CLI recorded it on 2026-12-10: errorStatus 429, and prose that
// names neither "429" nor "quota". It must stop the run and raise the shared stop file.
test('the monthly allowance error (errorStatus 429, no 429 in the text) stops the run and writes the stop file', async (t) => {
  const dir = scratch(t);
  const stopFile = join(dir, 'lazyel-stop');
  const folder = join(dir, 'case');
  mkdirSync(folder, { recursive: true });
  const message = "You've reached your monthly Google AI Ultra allowance in third-party apps. Every Gemini model on the plan shares it.";
  assert.equal(rateKind(message), 'monthly');
  const execAsync = async (argv) => {
    const sessionDir = argv[argv.indexOf('--session-dir') + 1];
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(join(sessionDir, 's.jsonl'), `${JSON.stringify({ message: { role: 'assistant', stopReason: 'error', errorStatus: 429, errorMessage: message, usage: { totalTokens: 0 } } })}\n`);
    return { status: 1, stdout: '', stderr: '', wallSec: 0.1 };
  };
  await assert.rejects(
    () => runMethod({
      method: 'single-flash',
      stages: [{ part: 'execute', seat: 'flash' }],
      taskPrompt: 'Do task',
      folder,
      models: { ...models, stopFile },
      log: () => {},
      execAsync,
    }),
    (err) => err.code === 'QUOTA' && err.kind === 'monthly',
  );
  assert.ok(existsSync(stopFile));
  // A bare errorStatus 429 with unrelated text is still a rate refusal.
  assert.equal(parseAgentJson(`${JSON.stringify({ type: 'message_end', message: { role: 'assistant', stopReason: 'error', errorStatus: 429, errorMessage: 'slow down' } })}\n`).errors[0], 'status 429: slow down');
  assert.equal(rateKind('status 429: slow down'), 'burst');
});
