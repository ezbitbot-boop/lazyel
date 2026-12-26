// Slips found by reading the tools around the guards: self-tests, update, the file table, logs and records. Each
// went wrong on an input beside one that worked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { context, sandbox } from '../fixtures/kit.mjs';
import { selectEvidence, prepareEvidence } from '../lib/auto-evidence.mjs';
import { benchCommand } from '../lib/bench-cli.mjs';
import { gradeItem } from '../lib/bench-grade.mjs';
import { addModel, modelState, openFeedback, refreshModels, removeModel, unmeasured } from '../lib/bench-loop.mjs';
import { benchDir, loadBench, readState } from '../lib/bench-scores.mjs';
import { createPack, ingestPack, quotaHold, submitResult } from '../lib/bench-selftest.mjs';
import { GENERATORS, rng } from '../lib/bench-synth.mjs';
import { main } from '../lib/cli.mjs';
import { loadConfig } from '../lib/config.mjs';
import { checkDocs } from '../lib/doctor-docs.mjs';
import { excerptLog } from '../lib/excerpt.mjs';
import { classifyFile } from '../lib/filekind.mjs';
import { oversizedWrite } from '../lib/file-tool-input.mjs';
import { bypassFlags } from '../lib/hook-observation.mjs';
import { parseDecision } from '../lib/report.mjs';
import { triageRepairs } from '../lib/repair-triage.mjs';
import { finishStaged, listKept, rollback } from '../lib/update.mjs';
import { oneLine } from '../lib/util.mjs';
import { VERIFY_FILE, markTried, renderVerifySkill } from '../lib/verify-skill.mjs';
import { observed } from '../scripts/fp-records.mjs';

const DAY1 = Date.parse('2026-12-19T09:00:00Z'), DAY = 24 * 3600 * 1000;
const put = (root, files) => { for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); } };
function bench(t) {
  const { dir, home } = sandbox(t), config = loadConfig({ home });
  return { dir, home, common: { bench: loadBench({ home, config }), config, home } };
}
// A self-test pack with a workflow seat and one swarm seat, and a way to hand in a seat's result.
function pack(t, { swarm = ['neon:high'], tiers = null } = {}) {
  const { dir, home, common } = bench(t);
  const made = createPack({ ...common, kinds: ['doc_judgment'], out: join(dir, 'pack'), now: DAY1, env: { LAZYEL_ENV: 'agy-mac' }, exists: () => true, swarmCandidates: swarm, workflowTiers: tiers });
  const read = (name) => JSON.parse(readFileSync(join(made.hidden, name), 'utf8'));
  const submit = (seat, body, now = DAY1 + 1000) => {
    const file = join(dir, `${seat.replace(':', '-')}.json`);
    writeFileSync(file, JSON.stringify(body));
    return submitResult({ ...common, target: made.id, seat, file, now }).status;
  };
  return { dir, home, common, made, manifest: read('manifest.json'), answers: read('answers.json'), submit };
}

test('a self-test does not take NaN or infinity for null', () => {
  const item = { answerType: 'code', answer: { name: 'f', tests: [['5', 5], ['abc', null]], spread: false } };
  const points = (bad) => gradeItem(item, `function f(text) { const n = parseInt(text, 10); return n === n ? n : ${bad}; }`).points;
  assert.deepEqual([points('null'), points('NaN'), points('Infinity'), points('0')], [2, 1, 1, 1]);
});

test('--candidates chooses the seats of a self-test for new models too', async (t) => {
  const { dir, home, common } = bench(t);
  addModel({ ...common, raw: 'gemini-4-lithium', now: DAY1 });
  const [wanted, other] = unmeasured(common.bench, home), lines = [];
  assert.ok(other);
  await benchCommand('selftest', [], { 'new-models': true, candidates: wanted, json: true, out: join(dir, 'pack') }, { home, config: common.config, workspace: dir, env: { LAZYEL_ENV: 'agy-mac' }, say: (text) => { lines.push(text); return 0; }, stderr: { write() {} } });
  const { pastes } = JSON.parse(lines.at(-1));
  assert.ok(pastes.some((name) => name.includes(wanted.replace(':', '-'))), pastes.join());
  assert.ok(!pastes.some((name) => name.includes(other.replace(':', '-'))), pastes.join());
});

test('a self-test folder is looked through to its end, and a link does not lead out of it', (t) => {
  const { dir, common } = bench(t);
  const make = (data) => createPack({ ...common, kinds: ['doc_judgment'], out: join(dir, `pack-${Math.random()}`), now: DAY1, env: { LAZYEL_ENV: 'agy-mac' }, exists: () => false, swarmCandidates: [], data });
  const folder = (name, files) => {
    put(join(dir, name), { SYNTHETIC: 'synthetic\n', 'items.json': JSON.stringify({ items: [{ id: 'q1', kind: 'doc_judgment', prompt: 'p', file: 'a.png', answerType: 'exact' }] }), 'answers.json': '{"q1":"sample answer"}', ...files });
    return join(dir, name);
  };
  assert.throws(() => make(folder('deep', { 'a.png': 'x', 'a/b/c/d/e/f/disk.dd': 'x' })), /디스크 이미지/);
  put(dir, { 'outside/private.png': 'private' });
  const linked = folder('linked', {});
  symlinkSync(join(dir, 'outside/private.png'), join(linked, 'a.png'));
  assert.throws(() => make(linked), /자료 폴더 안/);
  assert.ok(make(folder('plain', { 'a.png': 'x' })).id);
});

test('yesterday\'s limit does not stop today', (t) => {
  const { home, common, made, manifest, answers, submit } = pack(t);
  submit('neon:high', { model: 'gemini-4-neon-high', time_s: 1, answers: {}, error: '429 RESOURCE_EXHAUSTED' });
  assert.equal(ingestPack({ ...common, target: made.id, now: DAY1 + 2000 }).status, 'quota');
  assert.ok(quotaHold(home, DAY1 + 3000));
  submit('workflow', { results: manifest.candidates.workflow.map((tier) => ({ tier, time_s: 60, answers })) }, DAY1 + DAY);
  assert.equal(ingestPack({ ...common, target: made.id, now: DAY1 + DAY + 1000 }).status, 'graded');
  assert.equal(quotaHold(home, DAY1 + DAY + 2000), null);
});

test('one model run by a workflow and by a swarm keeps two results', (t) => {
  const elements = loadConfig({ home: sandbox(t).home }).elements.seats, catalog = bench(t).common.bench.catalog.models;
  const [tier, element] = Object.entries(elements).find(([, name]) => catalog[name]?.defaultLevel);
  const seat = `${element}:${catalog[element].defaultLevel}`;
  const { home, common, made, manifest, answers, submit } = pack(t, { swarm: [seat], tiers: [tier] });
  submit(seat, { model: catalog[element].slug.replace('{level}', catalog[element].defaultLevel), time_s: 600, answers });
  submit('workflow', { results: [{ tier, time_s: 900, answers }] });
  assert.equal(ingestPack({ ...common, target: made.id, now: DAY1 + 2000 }).status, 'graded');
  const records = readState(home, 'pending.json', { items: [] }).items.flatMap((item) => item.records);
  assert.deepEqual(records.map(({ track, n, time_s }) => [track, n, time_s]).sort(), [['swarm', manifest.items.length, 600], ['workflow', manifest.items.length, 900]]);
});

test('a workflow result without results is sent back, one that says it failed is taken', (t) => {
  const one = pack(t);
  assert.throws(() => one.submit('workflow', { results: [] }), /results가 비어/);
  assert.equal(one.submit('workflow', { results: one.manifest.candidates.workflow.map((tier) => ({ tier, answers: one.answers })) }), 'submitted');
  assert.equal(pack(t).submit('workflow', { results: [], error: 'no such tool' }), 'submitted');
});

test('a stringified workflow result list does not consume the seat', (t) => {
  const one = pack(t);
  const results = one.manifest.candidates.workflow.map(tier => ({ tier, answers: one.answers }));
  assert.throws(() => one.submit('workflow', { results: JSON.stringify(results) }), /results/);
  assert.equal(one.submit('workflow', { results }), 'submitted');
});

test('the release feed does not bring back a model that was taken off the list', (t) => {
  const { home, common } = bench(t);
  const feed = { releases: [{ product: 'models', isModelLaunch: true, version: 'gemini-4-lithium', date: '2026-12-01', description: 'x' }] };
  const refresh = () => refreshModels({ ...common, feed, now: DAY1 }).map(({ status }) => status);
  assert.deepEqual(refresh(), ['added']);
  removeModel({ ...common, name: 'lithium', now: DAY1 });
  assert.deepEqual(refresh(), ['removed']);
  assert.ok(modelState(home).removed.includes('lithium'));
  assert.equal(addModel({ ...common, raw: 'gemini-4-lithium' }).status, 'added');
});

test('feedback on a part that is not there is refused', (t) => {
  const { home } = sandbox(t), plan = 'rt-20250101-120000-abcd';
  put(join(benchDir(home), 'plans'), { [`${plan}.json`]: JSON.stringify({ id: plan, env: 'e', files: [], subtasks: [{ id: `${plan}-s1`, kind: 'ocr', files: [], assignment: { label: 'helium:high' } }] }) });
  const give = (ref) => openFeedback({ bench: { kinds: { ocr: { selftest: 'ocr' } } }, home, ref, note: 'wrong' });
  assert.throws(() => give(`${plan}-s9`), /그런 하위 작업이 없다/);
  assert.equal(give(plan).assigned, 'helium:high');
  assert.equal(give(`${plan}-s1`).assigned, 'helium:high');
});

test('made-up ledgers hold no payment of nothing, and hard letter tests hold every confusable pair', () => {
  for (let seed = 0; seed < 600; seed += 1) {
    const [{ prompt }] = GENERATORS.value_contract.make(rng(`s-${seed}`), 1, 1);
    assert.doesNotMatch(prompt, /금액은 (?:-|0원)/, `s-${seed}`);
  }
  const answers = GENERATORS.ocr.make(rng('x'), 24, 3).map(({ answer }) => answer);
  for (const pair of ['8B', '2Z', '6G', '5S', '0D', '1J']) assert.ok(answers.some((text) => [...pair].every((ch) => text.includes(ch))), pair);
});

test('a log named with a Korean particle is the log', (t) => {
  const box = sandbox(t);
  put(box.workspace, { 'error.log': "TAP version 13\n# Subtest: adds\nnot ok 1 - adds\n  ---\n  failureType: 'testCodeFailure'\n  error: 'x'\n  code: 'ERR_ASSERTION'\n  name: 'AssertionError'\n  expected: 4\n  actual: 5\n  operator: 'strictEqual'\n  ...\n1..1\n# tests 1\n# pass 0\n# fail 1\n" });
  const pending = (task) => {
    const classification = { blocked: false, protected: { is: false } };
    assert.equal(selectEvidence(task, classification, ['Y']).Y, true, task);
    const ctx = { workspace: box.workspace, home: box.home, config: { ok: true, lz: { features: ['Y'] }, routing: { protected: { paths: [] } } }, registry: { addons: [] } };
    return prepareEvidence(ctx, { workspace: box.workspace, dir: box.dir, run: { id: 'r', task, state: 'briefing', classification } }, { goal: 'x', scope: 'a.mjs', done: [{ cmd: 'node --test --test-reporter=tap repro.test.mjs', expect: 0 }] }, ctx.config.lz).pending.some((text) => text.includes('TAP 로그 경로'));
  };
  for (const name of ['error.log를', "'error.log'를", 'error.log 를']) assert.equal(pending(`${name} 보고 실패를 재현해줘`), false, name);
  assert.equal(pending('error.log.gz를 보고 실패를 재현해줘'), true);
});

test('an old version of this tool is found behind an English word', (t) => {
  const level = (readme) => {
    const { dir } = sandbox(t);
    put(dir, { 'package.json': '{"version":"2.0.0"}', 'README.md': readme });
    let got;
    checkDocs(dir, (kind, id) => { if (id === 'version.places') got = kind; });
    return got;
  };
  assert.deepEqual(['Install Lazyel 1.0.0\n', 'Lazyel 1.0.0\n', 'Install Lazyel 2.0.0\n', 'Node v22.3.0\n'].map(level), ['FAIL', 'FAIL', 'PASS', 'PASS']);
});

test('a folder beside the home with a longer name is not the home', { skip: process.platform === 'win32' && 'file modes' }, async (t) => {
  const { dir } = sandbox(t), home = join(dir, '.lazyel');
  put(dir, { '.lazyel-notes/a.txt': 'write a report', '.lazyel/a.txt': 'write a report' });
  const say = async (file) => { let text = ''; await main(['classify', '--task-file', join(file, 'b.txt')], { cwd: dir, env: { LAZYEL_HOME: home }, stdin: () => '', stdout: { write(s) { text += s; } }, stderr: { write() {} } }); return text; };
  assert.match(await say(join(dir, '.lazyel-notes/a.txt')), /b\.txt/);
  assert.doesNotMatch(await say(join(home, 'a.txt')), /b\.txt/);
});

test('sound in an MP4 is sound, and a zip with a folder named password is a zip', (t) => {
  const { dir } = sandbox(t);
  const kind = (name, bytes) => { writeFileSync(join(dir, name), bytes); const { fileKind, disguised } = classifyFile(join(dir, name)); return [fileKind, disguised]; };
  const mp4 = (brand, ...handlers) => Buffer.concat([Buffer.from(`\0\0\0\x18ftyp${brand}\0\0\0\0isommp42`, 'latin1'), ...handlers.map((name) => Buffer.from(`\0\0\0\x21hdlr\0\0\0\0\0\0\0\0${name}`, 'latin1')), Buffer.alloc(64)]);
  for (const brand of ['mp42', 'isom', 'M4A ']) assert.deepEqual(kind('voice.m4a', mp4(brand, 'soun')), ['audio', false], brand);
  // The tracks may stand behind what is read.
  assert.deepEqual(kind('voice.m4a', mp4('mp42')), ['audio', false]);
  assert.deepEqual(kind('clip.m4a', mp4('mp42', 'soun', 'vide')), ['video', true]);
  assert.deepEqual(kind('clip.mp4', mp4('isom')), ['video', false]);
  const zip = (name) => Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(26), Buffer.from(`${name}hello`)]);
  assert.deepEqual(kind('b.zip', zip('password/a.txt')), ['archive', false]);
  assert.deepEqual(kind('b.zip', zip('axl/a.txt')), ['archive', false]);
  assert.deepEqual(kind('b.zip', zip('word/document.xml')), ['document', true]);
});

test('a count in front of failed is its own', (t) => {
  const box = sandbox(t);
  const failures = (text) => { put(box.workspace, { 'a.log': `${text}\n` }); return excerptLog(context(box), 'a.log').failures.count; };
  assert.deepEqual(['0 failed 12 passed', '0 FAILED 12 passed', '0 errors 3 files', '\u2716 0 failing'].map(failures), [0, 0, 0, 0]);
  assert.deepEqual(['3 failed 12 passed', '10 failed 12 passed', 'failed 12', 'errors: 3', '\u2716 2 failing', '\u2716 adds'].map(failures), [1, 1, 1, 1, 1, 1]);
});

test('the line break that ends a file starts no line', () => {
  assert.equal(oversizedWrite({ TargetFile: 'a', CodeContent: 'x\n'.repeat(250) }), null);
  assert.equal(oversizedWrite({ TargetFile: 'a', CodeContent: 'x\n'.repeat(251) }), '251줄, 상한 250줄');
  assert.equal(oversizedWrite({ TargetFile: 'a', CodeContent: `${'x\n'.repeat(250)}x` }), '251줄, 상한 250줄');
  assert.equal(oversizedWrite({ TargetFile: 'a', Edits: [{ Replacement: 'x\n'.repeat(125) }, { Replacement: 'x\n'.repeat(125) }] }), null);
});

test('repairs: a control that passed clears its log, and only the last attempt needs one', (t) => {
  const passed = { exit: 0, log: 'ok.log' };
  const triage = (attempts, ok = 'ok 1\n') => {
    const box = sandbox(t);
    put(box.workspace, { 'a.log': 'not ok 3 - total: expected 42, got 41\n', 'ok.log': ok, 'r.json': JSON.stringify({ attempts: attempts.map((control, i) => ({ id: `r${i}`, premise: 'p', exit: 1, log: 'a.log', ...(control ? { control } : {}) })) }) });
    return triageRepairs(context(box), 'r.json').decision;
  };
  assert.equal(triage([passed], 'ok 1 - returns 403 Forbidden for guests\n'), 'repair');
  assert.equal(triage([{ exit: 1, log: 'ok.log' }], '403 Forbidden\n'), 'halt');
  assert.equal(triage([null, passed]), 'change-premise');
  assert.equal(triage([passed]), 'repair');
  assert.equal(triage([null, null]), 'discriminate');
});

test('a line cut to size keeps its last character whole', () => {
  const face = '\u{1F600}';
  assert.equal(oneLine(`가나${face}다라마`, 12), '가나...');
  assert.equal(oneLine(`ab${face}cdefg`, 9), `ab${face}...`);
  assert.equal(oneLine('abc', 3), 'abc');
});

test('a tried check with $\' in it is written as it is', (t) => {
  const { workspace } = sandbox(t), cmd = "grep -q 'ok$' out.txt";
  const page = renderVerifySkill({ launch: [], inspect: [cmd], operate: [], cleanup: [], sources: [], notes: [] }, { now: DAY1 });
  put(workspace, { [VERIFY_FILE]: page });
  assert.equal(markTried(workspace, { cmd, runId: 'r1', at: '2026-01-02T03:04:05.000Z' }), true);
  const lines = page.split('\n');
  lines[1] = `상태: 실행됨 — 2026-01-02 실행 r1에서 \`${cmd}\` 확인됨`;
  assert.equal(readFileSync(join(workspace, VERIFY_FILE), 'utf8'), lines.join('\n'));
});

test('a rollback put off goes back to the kept versions when the plugin folder is another', (t) => {
  const { dir, home } = sandbox(t), at = join(dir, 'plugins/lazyel');
  const copy = (path, version) => put(path, { 'plugin.json': JSON.stringify({ name: 'lazyel', version }) });
  copy(at, '0.3.0');
  copy(join(home, 'versions/0.2.0'), '0.2.0');
  const config = (pluginDir) => ({ update: { remote: 'owner/repo', pluginDir, keep: 3 } }), doctor = () => ({ ok: true, failures: [] });
  const busy = (from, to) => { if (from === at) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); renameSync(from, to); };
  assert.equal(rollback({ config: config(at), home, doctor, running: () => false, rename: busy }).status, 'staged');
  assert.equal(finishStaged({ config: config(join(dir, 'other/lazyel')), home, doctor }).status, 'ignored');
  assert.deepEqual(listKept(home).map(({ version }) => version), ['0.2.0']);
});

test('a skipped check is noted wherever it stands among the settings', () => {
  const flags = (line) => bypassFlags(line, [{ argv: ['npm', 'test'] }]).sort();
  for (const line of ['CI=1 SKIP_TESTS=1 npm test', 'SKIP_TESTS=1 CI=1 npm test', 'cd a && CI=1 SKIP_TESTS=1 npm test', 'export A="b c" SKIP_TESTS=1', 'env A=1 SKIP_TESTS="1" npm test']) assert.deepEqual(flags(line), ['SKIP_TESTS=1'], line);
  assert.deepEqual(flags('SKIP_A=1 SKIP_B=1 npm test'), ['SKIP_A=1', 'SKIP_B=1']);
  for (const line of ['env -i SKIP_X=1 make', 'env -u A SKIP_X=1 make', 'if true; then SKIP_X=1 npm t; fi', '(SKIP_X=1 npm t)', '{ SKIP_X=1 npm t; }', 'time SKIP_X=1 npm t', 'sudo SKIP_X=1 make', "SKIP_X='1' npm t", 'set SKIP_X=1 && npm t', '$env:SKIP_X=1; npm t', '$ENV:SKIP_X=1; npm t', 'cross-env SKIP_X=1 npm t', 'npx cross-env A=1 SKIP_X=1 jest', 'ls | xargs env SKIP_X=1 make', 'docker exec c env SKIP_X=1 npm t', 'bash -c "env SKIP_X=1 npm t"', "docker exec c sh -c 'A=1 SKIP_X=1 npm t'", "ssh h 'env SKIP_X=1 make'", "eval 'SKIP_X=1 make'", 'pwsh -c "$env:SKIP_X=1; npm t"', 'cmd /c "set SKIP_X=1 && npm t"', 'su -c "SKIP_X=1 make" u', "git rebase -x 'env SKIP_X=1 make' main", 'git bisect run env SKIP_X=1 make', "$env:SKIP_X = '1'; npm t"]) assert.deepEqual(flags(line), ['SKIP_X=1'], line);
  for (const line of ['CI=1 npm test', 'echo "a;SKIP_X=1 b"', 'git commit -m "env SKIP_X=1 make is gone"', 'grep -r "env SKIP_X=1" .', 'echo Run with env SKIP_X=1 npm test', 'jj describe -m "SKIP_X=1 is gone"', 'lazyel step "SKIP_X=1 제거"', 'lazyel step env SKIP_X=1 제거', 'node bin/lazyel.mjs step "env SKIP_X=1 제거"', 'bd create "SKIP_X=1 제거"', 'echo SKIP_TESTS=1', 'MSG="a SKIP_X=1 b" npm test', 'SKIP_TESTS=10 npm test']) assert.deepEqual(flags(line), [], line);
});

test('the choices of a decision may be paths', () => {
  assert.deepEqual(parseDecision('어느 파일 | src/a.js / src/b.js | src/a.js').options, ['src/a.js', 'src/b.js']);
  assert.deepEqual(parseDecision('x | a/b/c').options, ['a', 'b', 'c']);
});

test('replayed reports: a cut one is not prose under either name, and a home without conversations keeps its own', (t) => {
  const { dir } = sandbox(t), id = '11111111-2222-4333-8444-555555555555';
  const run = (name, args) => {
    const home = join(dir, name), at = join(home, 'lz-agy-test/hard-one');
    put(at, { 'report.md': '# On disk\n' });
    if (args) {
      const rows = [{ type: 'USER_INPUT', content: 'write' }, { type: 'PLANNER_RESPONSE', content: '', tool_calls: [{ name: 'write_to_file', args: { TargetFile: join(at, 'report.md'), ...args } }] }, { type: 'GENERIC', content: 'written' }];
      const logs = join(home, '.gemini/antigravity-cli/brain', id, '.system_generated/logs');
      for (const file of ['transcript.jsonl', 'transcript_full.jsonl']) put(logs, { [file]: rows.map((row, step_index) => JSON.stringify({ step_index, source: step_index ? 'MODEL' : 'USER_EXPLICIT', status: 'DONE', created_at: '2025-01-01T00:00:00Z', ...row })).join('\n').concat('\n') });
      for (let path = logs; path !== home; path = dirname(path)) chmodSync(path, 0o700);
    }
    return [...observed({ reports: 0, scanned: 0, replayed: 0, matched: 0 }, home)];
  };
  const drafts = (records) => records.filter((record) => /-draft\d+$/.test(record.id)).length;
  assert.equal(drafts(run('cut', { CodeContent: '"# Report\\n... <truncated 900 bytes>' })), 0);
  assert.equal(drafts(run('whole', { CodeContent: JSON.stringify('# Report\nbody\n') })), 1);
  assert.deepEqual(run('alone', null).map((record) => record.artifact), ['# On disk\n']);
});

test('refreshing the models says of a removed one that it was removed, and how to have it back', async (t) => {
  const { home, config, workspace } = context(sandbox(t));
  const lines = [], say = (text) => { lines.push(text); return 0; };
  const models = (positional, flags = {}) => benchCommand('models', positional, flags, { home, config, workspace, env: { LAZYEL_ENV: 'agy-mac' }, say, stderr: { write() {} } });
  await models(['remove', 'carbon']);
  writeFileSync(join(workspace, 'rel.json'), JSON.stringify({ releases: [{ product: 'models', isModelLaunch: true, version: 'gemini-4-carbon-high', date: '2026-12-01', description: 'x' }] }));
  await models(['refresh'], { from: 'rel.json' });
  assert.match(lines.at(-1), /^gemini-4-carbon-high \(2026-12-01\): 뺀 모델 \(다시 넣으려면 lazyel models add\)$/);
});
