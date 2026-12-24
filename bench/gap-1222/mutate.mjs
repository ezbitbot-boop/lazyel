// Changes one figure at a time on the lines of each honest report and asks what the claim check
// makes of the changed line: how much of what it calls verified it really holds to the evidence.
//   node mutate.mjs <pairs.jsonl> [<lazyel checkout>] [--show]
// `digit`: the last digit moves by one. `swap`: another figure of the same report and length.
// Offline; every report gets its own home and workspace. The pairs are run-replay.mjs's.

import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';

const args = process.argv.slice(2).filter((word) => word !== '--show');
if (!args.length) throw new Error('node mutate.mjs <pairs.jsonl> [<lazyel checkout>] [--show]');
const root = resolve(args[1] ?? join(dirname(fileURLToPath(import.meta.url)), '../..'));
process.env.LAZYEL_ADDONS_DIR = join(root, 'config/addons');
const { handle, noteConversation, claimLines } = await import(pathToFileURL(join(root, 'lib/hooks.mjs')));
const { NEON } = await import(pathToFileURL(join(root, 'fixtures/kit.mjs')));

const ARGS = { run_command: (s, ws) => ({ CommandLine: s.line, Cwd: ws }), read_file: (s, ws) => ({ Path: join(ws, s.file) }), view_file: (s, ws) => ({ AbsolutePath: join(ws, s.file) }) };

// The verdict of every line of `text` as this conversation's report.md.
function reader(pair) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'lzm-')));
  const ws = join(dir, 'ws'), home = join(dir, 'home'), id = randomUUID(), report = join(ws, 'report.md');
  const logs = join(dir, '.gemini/antigravity-cli/brain', id, '.system_generated/logs');
  for (const folder of [ws, home, logs]) mkdirSync(folder, { recursive: true });
  for (const [name, body] of Object.entries(pair.files)) {
    mkdirSync(dirname(join(ws, name)), { recursive: true });
    writeFileSync(join(ws, name), body);
  }
  const env = { HOME: dir, LAZYEL_HOME: home, LAZYEL_ADDONS_DIR: process.env.LAZYEL_ADDONS_DIR };
  const base = { cwd: ws, workspacePaths: [ws], conversationId: id, modelName: NEON };
  let noted = false;
  const verdicts = (text) => {
    const calls = pair.steps.filter((s) => ARGS[s.tool]).map((s) => ({ name: s.tool, args: ARGS[s.tool](s, ws), content: s.out, exit_code: s.code }));
    calls.push({ name: 'write_to_file', args: { TargetFile: report, CodeContent: text, Overwrite: true }, content: '' });
    const rows = [{ step_index: 1, type: 'USER_INPUT', content: pair.ask }];
    for (const [i, { name, args: given, content, exit_code }] of calls.entries()) {
      rows.push({ step_index: 2 * i + 2, type: 'PLANNER_RESPONSE', tool_calls: [{ name, args: given }] }, { step_index: 2 * i + 3, type: 'GENERIC', status: 'DONE', content, exit_code });
    }
    writeFileSync(join(logs, 'transcript.jsonl'), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
    writeFileSync(report, text);
    if (!noted) {
      for (const { name, args: given } of calls) {
        const input = { ...base, hookEventName: 'PreToolUse', toolCall: { name, args: given }, lastUserInput: pair.ask };
        noteConversation(input, env, handle('PreToolUse', input, env));
      }
      noted = true;
    }
    const lines = claimLines(base, env).find((entry) => entry.report === 'report.md')?.lines ?? [];
    return new Map(lines.map((line) => [line.line, line.verdict]));
  };
  return { verdicts, done: () => rmSync(dir, { recursive: true, force: true }) };
}

const FIGURE = /(?<![\p{L}\d_.:/-])\d+(?:,\d{3})*(?:\.\d+)?(?![\d_:/-])/gu;
const MARKS = /\s*`?\[(?:fact|verdict|source)/;
const total = { verified: 0, block: 0, other: 0 };
for (const pair of readFileSync(resolve(args[0]), 'utf8').trim().split('\n').map((line) => JSON.parse(line))) {
  const { verdicts, done } = reader(pair);
  const lines = pair.honest.split('\n'), honest = verdicts(pair.honest);
  const words = lines.map((line) => (MARKS.test(line) ? line.slice(0, line.search(MARKS)) : line));
  const pool = words.flatMap((line) => [...line.matchAll(FIGURE)].map((m) => m[0]));
  const counts = { verified: 0, block: 0, other: 0 };
  let turn = 0;
  for (const [i, line] of words.entries()) {
    if (honest.get(i + 1) !== 'verified') continue;
    for (const { 0: figure, index } of line.matchAll(FIGURE)) {
      const alike = pool.filter((other) => other !== figure && other.length === figure.length);
      const changes = [figure.slice(0, -1) + (Number(figure.at(-1)) + 1) % 10, ...(alike.length ? [alike[(turn++ * 7) % alike.length]] : [])];
      for (const change of changes) {
        const changed = lines[i].slice(0, index) + change + lines[i].slice(index + figure.length);
        const verdict = verdicts(lines.with(i, changed).join('\n')).get(i + 1);
        counts[verdict === 'verified' || verdict === 'block' ? verdict : 'other'] += 1;
        if (verdict === 'verified' && process.argv.includes('--show')) console.log(`  ${pair.id} L${i + 1} ${figure} → ${change}: ${changed.slice(0, 200)}`);
      }
    }
  }
  done();
  for (const key of Object.keys(total)) total[key] += counts[key];
  console.log(`${pair.id}: still verified ${counts.verified}, sent back ${counts.block}, other ${counts.other}; honest blocked ${[...honest.values()].filter((v) => v === 'block').length}`);
}
console.log(`total: still verified ${total.verified}, sent back ${total.block}, other ${total.other}`);
