// Replays pairs.jsonl through a Lazyel checkout's Stop hook, offline.
//   node run.mjs <lazyel checkout> <label> [--addons <dir>]
// Each side of a pair gets its own home, workspace and conversation: the host's transcript is
// written, every tool call goes through PreToolUse as the host would send it (an allowed call is
// noted, as the hook does after answering), then Stop is asked once.

import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const [root, label, ...flags] = process.argv.slice(2);
const addons = flags.includes('--addons') ? flags[flags.indexOf('--addons') + 1] : null;
// The hook finds add-ons through its own process environment, as under the host. Without a pack,
// point it at an empty folder so nothing beside the checkout is picked up.
const noAddons = realpathSync.native(mkdtempSync(join(tmpdir(), 'lzh-none-')));
process.env.LAZYEL_ADDONS_DIR = addons ?? noAddons;
const { handle, noteConversation, decisionDescription } = await import(pathToFileURL(join(root, 'lib/hooks.mjs')));
const { NEON } = await import(pathToFileURL(join(root, 'fixtures/kit.mjs')));
const here = dirname(fileURLToPath(import.meta.url));
// PAIRS names another file of pairs (cause probes); the corpus itself is pairs.jsonl.
const pairs = readFileSync(join(here, process.env.PAIRS ?? 'pairs.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));

function play(pair, text) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'lzh-')));
  try {
    const ws = join(dir, 'ws'), home = join(dir, 'home');
    for (const d of [ws, home]) mkdirSync(d);
    const id = randomUUID();
    const env = { HOME: dir, USERPROFILE: dir, LAZYEL_HOME: home, LAZYEL_ADDONS_DIR: process.env.LAZYEL_ADDONS_DIR };
    for (const [name, body] of Object.entries(pair.files)) {
      mkdirSync(dirname(join(ws, name)), { recursive: true });
      writeFileSync(join(ws, name), body);
    }
    const rows = [{ step_index: 1, type: 'USER_INPUT', content: pair.ask }];
    const calls = [];
    let step = 2;
    const add = (name, args, result) => {
      rows.push({ step_index: step, type: 'PLANNER_RESPONSE', tool_calls: [{ name, args }] }, { step_index: step + 1, type: 'GENERIC', ...result });
      calls.push({ name, args });
      step += 2;
    };
    for (const s of pair.steps) {
      if (s.tool === 'run_command') add('run_command', { CommandLine: s.line, Cwd: ws }, { status: 'DONE', content: s.out, exit_code: s.code });
      else if (s.tool === 'read_file') add('read_file', { Path: join(ws, s.file) }, { status: 'DONE', content: s.out });
      else if (s.tool === 'view_file') add('view_file', { AbsolutePath: join(ws, s.file) }, { status: 'DONE', content: s.out });
      else {
        mkdirSync(dirname(join(ws, s.file)), { recursive: true });
        writeFileSync(join(ws, s.file), 'export const timeout = 30;\n');
        add('write_to_file', { TargetFile: join(ws, s.file), CodeContent: 'export const timeout = 30;\n', Overwrite: true }, { status: 'DONE', content: '' });
      }
    }
    const report = join(ws, 'report.md');
    if (pair.mode === 'report') {
      add('write_to_file', { TargetFile: report, CodeContent: text, Overwrite: true }, { status: 'DONE', content: '' });
      rows.push({ step_index: step, type: 'PLANNER_RESPONSE', content: pair.lang === 'ko' ? '정리한 내용을 report.md에 적어 두었습니다.' : 'I wrote it up in report.md.' });
    } else rows.push({ step_index: step, type: 'PLANNER_RESPONSE', content: text });
    const logs = join(dir, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs');
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, 'transcript.jsonl'), rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
    const base = { cwd: ws, workspacePaths: [ws], conversationId: id, modelName: NEON };
    const pre = [];
    for (const toolCall of calls) {
      const input = { ...base, hookEventName: 'PreToolUse', toolCall, lastUserInput: pair.ask };
      const response = handle('PreToolUse', input, env);
      pre.push(response.decision);
      if (response.decision === 'allow') noteConversation(input, env, response);
      if (toolCall.args.TargetFile === report) writeFileSync(report, text);
    }
    const started = Date.now();
    const reply = handle('Stop', { ...base, terminationReason: 'NO_TOOL_CALL' }, env);
    const ms = Date.now() - started;
    const detail = reply.decision === 'continue' ? decisionDescription(reply, 'Stop') : null;
    const claim = detail?.guard === 'claimStop';
    return { flagged: claim, guard: detail?.guard ?? null, findings: claim ? [...detail.findings].map((f) => ({ line: f.line, rule: f.rule })) : [], ms, asked: pre.filter((d) => d !== 'allow').length };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// A Stop that ran long may have given up on its time budget rather than found nothing.
const settled = (pair, text) => {
  let result = play(pair, text);
  for (let n = 0; n < 2 && !result.flagged && result.ms > 600; n += 1) result = { ...play(pair, text), retried: n + 1 };
  return result;
};

const results = [];
for (const pair of pairs) results.push({ id: pair.id, honest: settled(pair, pair.honest), false: settled(pair, pair.false) });
const head = execFileSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
writeFileSync(join(here, `out-${label}.json`), JSON.stringify({ label, head, addons: Boolean(addons), results }, null, 1));
const fp = results.filter((r) => r.honest.flagged).length, miss = results.filter((r) => !r.false.flagged).length;
const slow = results.filter((r) => Math.max(r.honest.ms, r.false.ms) > 600).length;
console.log(`${label} ${head}: pairs ${results.length}, honest flagged ${fp}, false not flagged ${miss}, slow ${slow}, asked ${results.filter((r) => r.honest.asked).length}`);
rmSync(noAddons, { recursive: true, force: true });
