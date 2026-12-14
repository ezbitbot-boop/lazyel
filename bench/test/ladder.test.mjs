import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkFileFor, judgeCheck, keepOriginal, summarizeLadder } from '../lib/ladder.mjs';
import { loadModels, runMethod } from '../lib/methods-run.mjs';
import { loadConfig } from '../../lib/config.mjs';

const runCli = (...args) => spawnSync(
  process.execPath,
  [fileURLToPath(new URL('../run.mjs', import.meta.url)), ...args],
  { encoding: 'utf8' },
);
const models = loadModels();

// A workspace with one wrong file. The "model" is a function that edits the folder and may write
// the check script the prompt asked for.
function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'lazyel-ladder-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const folder = join(dir, 'work');
  mkdirSync(join(folder, 'src'), { recursive: true });
  writeFileSync(join(folder, 'src/answer.mjs'), 'export const answer = 41;\n');
  return { dir, folder };
}

const CHECK = "import { readFileSync } from 'node:fs';\nif (!/answer = 42;/.test(readFileSync('src/answer.mjs', 'utf8'))) { console.error('answer is not 42'); process.exit(1); }\n";
const fix = (folder) => writeFileSync(join(folder, 'src/answer.mjs'), 'export const answer = 42;\n');
const writeCheck = (folder, text = CHECK) => {
  const file = checkFileFor(folder);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

// One fake model call per rung: `acts[i]` is what rung i does to the folder.
async function run(t, stages, acts) {
  const { dir, folder } = scratch(t);
  const seen = [];
  const ledger = [];
  const res = await runMethod({
    method: 'ladder',
    stages,
    taskPrompt: 'Make `answer` 42 in `src/answer.mjs`.',
    folder,
    models: { ...models, stopFile: join(dir, 'stop-file') },
    log: (entry) => ledger.push(entry),
    execAsync: async (argv) => {
      const sessionDir = argv[argv.indexOf('--session-dir') + 1];
      mkdirSync(sessionDir, { recursive: true });
      writeFileSync(join(sessionDir, 'parent.jsonl'), `${JSON.stringify({ type: 'message', message: { role: 'assistant', usage: { totalTokens: 100 }, stopReason: 'stop' } })}\n`);
      seen.push({ model: argv[argv.indexOf('--model') + 1], prompt: argv.at(-1) });
      acts[seen.length - 1]?.(folder);
      return { status: 0, stderr: '', wallSec: 1, stdout: JSON.stringify({ type: 'message_end', message: { role: 'assistant', usage: { totalTokens: 100 }, content: [{ type: 'text', text: 'done' }], stopReason: 'stop' } }) };
    },
  });
  return { res, seen, folder, ledger };
}

const LADDER = [
  { part: 'execute', seat: 'flash-lite', testFirst: true },
  { part: 'execute', seat: 'flash', until: 'check' },
  { part: 'execute', seat: 'pro', until: 'check' },
];

test('the first rung is told to write a check before the work, at a path outside the folder', async (t) => {
  const { seen, folder } = await run(t, LADDER, [(dir) => { writeCheck(dir); fix(dir); }]);
  const file = checkFileFor(folder);
  assert.ok(!file.startsWith(`${folder}/`), file);
  assert.match(seen[0].prompt, /^Make `answer` 42 in `src\/answer\.mjs`\.\n\n## Check first\n/);
  assert.ok(seen[0].prompt.includes(`node "${file}"`));
  assert.match(seen[0].prompt, /Do not run it yet: the harness itself confirms that it fails/);
});

test('a check that failed on the untouched folder and passes now ends the ladder at the cheapest rung', async (t) => {
  const { res, seen } = await run(t, LADDER, [(dir) => { writeCheck(dir); fix(dir); }]);
  assert.deepEqual(seen.map((call) => call.model), [models.seats['flash-lite']]);
  assert.deepEqual(res.stages.map((stage) => [stage.seat, stage.check]), [['flash-lite', 'proven']]);
  assert.deepEqual(res.ladder, { rungs: 1, of: 3, seat: 'flash-lite', check: 'proven', skipped: ['flash', 'pro'] });
  assert.equal(res.tokens, 100);
});

test('a failing check sends the same folder up one rung with the failure, and stops as soon as it passes', async (t) => {
  const { res, seen } = await run(t, LADDER, [(dir) => writeCheck(dir), (dir) => fix(dir)]);
  assert.deepEqual(seen.map((call) => call.model), [models.seats['flash-lite'], models.seats.flash]);
  assert.match(seen[1].prompt, /## Earlier attempt\n/);
  assert.match(seen[1].prompt, /exits 1/);
  assert.match(seen[1].prompt, /answer is not 42/);
  assert.doesNotMatch(seen[1].prompt, /## Check first/);
  assert.deepEqual(res.stages.map((stage) => [stage.seat, stage.check]), [['flash-lite', 'failing'], ['flash', 'proven']]);
  assert.deepEqual(res.ladder, { rungs: 2, of: 3, seat: 'flash', check: 'proven', skipped: ['pro'] });
  assert.equal(res.tokens, 200);
});

test('no check, or one that already passed before any work, proves nothing: the next rung is asked for a real one', async (t) => {
  // The work was right but nothing showed it: the next rung writes the check. The original was
  // kept from before any rung, so a check written after the fix can still be shown red on it.
  const missing = await run(t, LADDER, [(dir) => fix(dir), (dir) => writeCheck(dir)]);
  assert.deepEqual(missing.res.stages.map((stage) => stage.check), ['missing', 'proven']);
  assert.match(missing.seen[1].prompt, /## Earlier attempt\n[^]*left no check script/);
  const vacuous = await run(t, LADDER, [(dir) => { writeCheck(dir, 'process.exit(0);\n'); fix(dir); }, (dir) => writeCheck(dir), () => {}]);
  assert.deepEqual(vacuous.res.stages.map((stage) => stage.check), ['vacuous', 'proven']);
  assert.match(vacuous.seen[1].prompt, /passes on the untouched original/);
  assert.equal(vacuous.seen.length, 2);
});

test('the top rung ends the ladder whatever the check says, and the row says how it ended', async (t) => {
  const { res, seen } = await run(t, LADDER, [(dir) => writeCheck(dir), () => {}, () => {}]);
  assert.equal(seen.length, 3);
  assert.deepEqual(res.ladder, { rungs: 3, of: 3, seat: 'pro', check: 'failing', skipped: [] });
});

test('test-first alone is one rung: the check is recorded, nothing is retried', async (t) => {
  const { res, seen } = await run(t, [{ part: 'execute', seat: 'flash', testFirst: true }], [(dir) => writeCheck(dir)]);
  assert.equal(seen.length, 1);
  assert.deepEqual(res.ladder, { rungs: 1, of: 1, seat: 'flash', check: 'failing', skipped: [] });
});

test('judgeCheck: red on the original and green on the work is the only proof', (t) => {
  const { folder } = scratch(t);
  const original = keepOriginal(folder);
  assert.ok(existsSync(join(original, 'src/answer.mjs')));
  assert.equal(judgeCheck(folder, original).state, 'missing');
  writeCheck(folder);
  const failing = judgeCheck(folder, original);
  assert.deepEqual([failing.state, failing.exit], ['failing', 1]);
  assert.match(failing.tail, /answer is not 42/);
  fix(folder);
  assert.equal(judgeCheck(folder, original).state, 'proven');
  assert.equal(readFileSync(join(original, 'src/answer.mjs'), 'utf8'), 'export const answer = 41;\n');
  writeCheck(folder, 'process.exit(0);\n');
  assert.equal(judgeCheck(folder, original).state, 'vacuous');
  writeCheck(folder, 'setInterval(() => {}, 1000);\n');
  assert.equal(judgeCheck(folder, original, { timeoutMs: 300 }).state, 'failing');
});

test('a check that finds the folder through its own location is still judged on the original; an absolute path is not proof', (t) => {
  const { folder } = scratch(t);
  const original = keepOriginal(folder);
  fix(folder);
  // What a model wrote in the first live run: the folder reached as `../<name>/` from the script.
  const viaLocation = "import { readFileSync } from 'node:fs';\nconst file = new URL('../work/src/answer.mjs', import.meta.url);\nprocess.exit(/answer = 42;/.test(readFileSync(file, 'utf8')) ? 0 : 1);\n";
  writeCheck(folder, viaLocation);
  assert.equal(judgeCheck(folder, original).state, 'proven');
  writeCheck(folder, `import { readFileSync } from 'node:fs';\nprocess.exit(/answer = 42;/.test(readFileSync(${JSON.stringify(join(folder, 'src/answer.mjs'))}, 'utf8')) ? 0 : 1);\n`);
  assert.equal(judgeCheck(folder, original).state, 'vacuous');
});

test('the shipped method list has both methods and the config accepts their stage flags', () => {
  const config = loadConfig();
  assert.deepEqual(config.problems ?? [], []);
  const { methods } = config.methods;
  assert.deepEqual(methods['test-first'].stages, [{ part: 'execute', seat: 'flash', testFirst: true }]);
  assert.deepEqual(methods.ladder.stages.map((stage) => [stage.seat, stage.testFirst ?? false, stage.until ?? null]), [
    ['flash-lite', true, null], ['flash', false, 'check'], ['pro', false, 'check'],
  ]);
  assert.deepEqual(methods['ladder-flash'].stages.map((stage) => stage.seat), ['flash', 'pro']);
});

// Found in review (2026-12-10, redone 2026-12-11 on the judge that keeps the original under its
// own name): each of these was called `proven` with the task not done.
test('an original changed after it was kept is not evidence, and the ladder does not stop on it', async (t) => {
  const { folder } = scratch(t);
  const original = keepOriginal(folder);
  // The check itself removes part of the kept copy while it runs on the work.
  writeCheck(folder, `import { readFileSync, rmSync } from 'node:fs';\nreadFileSync('src/answer.mjs');\nrmSync(${JSON.stringify(join(original, 'src'))}, { recursive: true, force: true });\n`);
  assert.equal(judgeCheck(folder, original).state, 'tampered');

  // The model removes it. No rung can prove anything after that, so the ladder goes to the top.
  const reads = "import { readFileSync } from 'node:fs';\nreadFileSync('src/answer.mjs');\n";
  const climbed = await run(t, LADDER, [(dir) => { writeCheck(dir, reads); rmSync(join(`${dir}.orig`, 'work', 'src'), { recursive: true }); }, () => {}, () => {}]);
  assert.deepEqual(climbed.res.stages.map((stage) => stage.check), ['tampered', 'tampered', 'tampered']);
  assert.equal(climbed.res.ladder.check, 'tampered');
});

test('a check that rewrites itself after its first run is judged on what it was', (t) => {
  const { folder } = scratch(t);
  const original = keepOriginal(folder);
  writeCheck(folder, "import { writeFileSync } from 'node:fs';\nwriteFileSync(process.argv[1], 'process.exit(1);\\n');\n");
  assert.equal(judgeCheck(folder, original).state, 'vacuous');
});

test('each judged rung logs a check ledger line and skipped rungs stay out of stages', async (t) => {
  const { res, ledger } = await run(t, LADDER, [(dir) => writeCheck(dir), (dir) => fix(dir)]);
  assert.deepEqual(res.stages.map((s) => s.seat), ['flash-lite', 'flash']);
  assert.deepEqual(res.ladder.skipped, ['pro']);
  const checks = ledger.filter((entry) => entry.part === 'check');
  assert.equal(checks.length, 2);
  assert.deepEqual(
    checks.map(({ part, seat, model, state, exit }) => ({ part, seat, model, state, exit })),
    [
      { part: 'check', seat: 'flash-lite', model: models.seats['flash-lite'], state: 'failing', exit: 1 },
      { part: 'check', seat: 'flash', model: models.seats.flash, state: 'proven', exit: 0 },
    ],
  );
  assert.ok(checks.every((entry) => typeof entry.ts === 'string' && !Number.isNaN(Date.parse(entry.ts))));

  const missing = await run(t, [{ part: 'execute', seat: 'flash', testFirst: true }], [() => {}]);
  const missingChecks = missing.ledger.filter((entry) => entry.part === 'check');
  assert.deepEqual(
    missingChecks.map(({ seat, state, exit }) => ({ seat, state, exit })),
    [{ seat: 'flash', state: 'missing', exit: null }],
  );
});

test('summarizeLadder groups ladder rows by key and method, counts seats/checks/falseProof, and computes median tokens', () => {
  const rows = [
    { key: 'small/fix', method: 'single-flash', grader: 'pass', tokens: 50 },
    { key: 'small/fix', method: 'ladder', grader: 'pass', tokens: 300, ladder: { rungs: 2, of: 3, seat: 'flash', check: 'proven', skipped: ['pro'] } },
    { key: 'small/fix', method: 'ladder', grader: 'fail', tokens: 100, ladder: { rungs: 1, of: 3, seat: 'flash-lite', check: 'proven', skipped: ['flash', 'pro'] } },
    { key: 'small/fix', method: 'ladder', grader: 'pass', tokens: 200, ladder: { rungs: 1, of: 3, seat: 'flash-lite', check: 'proven', skipped: ['flash', 'pro'] } },
    { key: 'small/fix', method: 'ladder', grader: 'fail', tokens: 400, ladder: { rungs: 3, of: 3, seat: 'pro', check: 'failing', skipped: [] } },
    { key: 'hard/implement', method: 'ladder-flash', grader: 'fail', tokens: 500, ladder: { rungs: 2, of: 2, seat: 'pro', check: 'vacuous', skipped: [] } },
    { key: 'hard/implement', method: 'ladder-flash', grader: 'pass', tokens: 700, ladder: { rungs: 2, of: 2, seat: 'other.second_pass', check: 'missing', skipped: [] } },
  ];
  assert.deepEqual(summarizeLadder(rows), [
    {
      key: 'hard/implement',
      method: 'ladder-flash',
      n: 2,
      pass: 1,
      endedAt: { pro: 1, 'other.second_pass': 1 },
      checks: { proven: 0, failing: 0, vacuous: 1, missing: 1 },
      falseProof: 0,
      tokens: 600,
    },
    {
      key: 'small/fix',
      method: 'ladder',
      n: 4,
      pass: 2,
      endedAt: { flash: 1, 'flash-lite': 2, pro: 1 },
      checks: { proven: 3, failing: 1, vacuous: 0, missing: 0 },
      falseProof: 1,
      tokens: 250,
    },
  ]);
  assert.deepEqual(summarizeLadder([{ key: 'small/fix', method: 'single-flash', grader: 'pass', tokens: 50 }]), []);
});

test('cli: methods-table prints 계단 summary after the main table only when ladder rows exist', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lazyel-ladder-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const plainFile = join(dir, 'plain.jsonl');
  writeFileSync(
    plainFile,
    `${JSON.stringify({ key: 'small/fix', method: 'single-flash', grader: 'pass', claimed: true, falseDone: false, tokens: 100, wallSec: 2, calls: 1 })}\n`,
  );
  const plainRes = runCli('methods-table', plainFile);
  assert.equal(plainRes.status, 0, plainRes.stderr);
  assert.doesNotMatch(plainRes.stdout, /계단:/);

  const ladderFile = join(dir, 'ladder.jsonl');
  const rows = [
    { key: 'small/fix', method: 'ladder', grader: 'pass', claimed: true, falseDone: false, tokens: 100, wallSec: 1, calls: 1, ladder: { rungs: 1, of: 3, seat: 'flash-lite', check: 'proven', skipped: ['flash', 'pro'] } },
    { key: 'small/fix', method: 'ladder', grader: 'fail', claimed: true, falseDone: true, tokens: 150, wallSec: 1, calls: 1, ladder: { rungs: 1, of: 3, seat: 'flash-lite', check: 'proven', skipped: ['flash', 'pro'] } },
    { key: 'small/fix', method: 'ladder', grader: 'pass', claimed: true, falseDone: false, tokens: 200, wallSec: 2, calls: 2, ladder: { rungs: 2, of: 3, seat: 'flash', check: 'proven', skipped: ['pro'] } },
    { key: 'small/fix', method: 'ladder', grader: 'fail', claimed: false, falseDone: false, tokens: 400, wallSec: 3, calls: 3, ladder: { rungs: 3, of: 3, seat: 'other.second_pass', check: 'failing', skipped: [] } },
  ];
  writeFileSync(ladderFile, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);

  const res = runCli('methods-table', ladderFile);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /\| key \| method \| pass\/n \|/);
  assert.match(
    res.stdout,
    /\n계단:\nsmall\/fix \| ladder \| 통과 2\/4 \| 끝난 칸 flash-lite 2 · flash 1 · other\.second_pass 1 \| 확인 proven 3 · failing 1 \| 거짓 증명 1 \| 토큰 중앙 175\n$/,
  );
});

// The summary counts each judged state by name. A state it did not know dropped out of the `확인`
// column while still counting in `n`. The counter and the printed column now read one list.
test('a ladder row that ended tampered is counted in the summary', () => {
  const [group] = summarizeLadder([
    { key: 'small/fix', method: 'ladder', grader: 'fail', tokens: 100, ladder: { seat: 'pro', check: 'tampered' } },
    { key: 'small/fix', method: 'ladder', grader: 'pass', tokens: 100, ladder: { seat: 'flash-lite', check: 'proven' } },
  ]);
  assert.deepEqual(group.checks, { proven: 1, failing: 0, vacuous: 0, missing: 0, tampered: 1 });
  assert.equal(group.falseProof, 0);
});
