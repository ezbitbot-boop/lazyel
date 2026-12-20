// Regression tests for the third adversarial review of 0.3.0, bench findings R3-2 (seat nonces
// readable through a glob over the paste files) and R3-4 (reference solvers shipped in the plugin).
// Each test replays the reviewer's attack and checks that it now fails closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, sandbox } from '../fixtures/kit.mjs';
import { loadConfig } from '../lib/config.mjs';
import { loadBench, readState } from '../lib/bench-scores.mjs';
import { GENERATORS, rng } from '../lib/bench-synth.mjs';
import { PERF_TOPK, gradeItem } from '../lib/bench-grade.mjs';
import { createPack, ingestPack, quotaHold, submitResult } from '../lib/bench-selftest.mjs';

const NOW = Date.parse('2026-12-19T09:00:00Z');
const ALL = () => true;
// Breaker's pack: the workflow seat and three swarm seats, the writer sitting in carbon:medium.
const SEATS = ['neon:high', 'carbon:medium', 'helium:high'];
const MODEL = { 'neon:high': 'gemini-4-neon-high', 'carbon:medium': 'gemini-4-carbon-medium', 'helium:high': 'gemini-helium-high' };

function setup(t) {
  const box = sandbox(t);
  const config = loadConfig({ home: box.home });
  const bench = loadBench({ home: box.home, config });
  assert.deepEqual(bench.problems, []);
  return { box, config, bench, home: box.home, common: { bench, config, home: box.home } };
}
function pack(env, { kinds = ['ocr'], now = NOW, exists = ALL, swarm = SEATS } = {}) {
  return createPack({ ...env.common, kinds, out: join(env.box.dir, `pack-${now}`), now, env: { LAZYEL_ENV: 'agy-mac' }, exists, swarmCandidates: swarm });
}
const manifestOf = (made) => JSON.parse(readFileSync(join(made.hidden, 'manifest.json'), 'utf8'));
const hiddenAnswers = (made) => JSON.parse(readFileSync(join(made.hidden, 'answers.json'), 'utf8'));
const seatFile = (seat) => `${seat.replace(':', '-')}.json`;
const resultPath = (made, seat) => join(made.packDir, 'results', seatFile(seat));
const ingest = (env, made, now = NOW + 1000) => ingestPack({ ...env.common, target: made.id, now });
const pendingItems = (env) => readState(env.home, 'pending.json', { items: [] }).items;
function submit(env, made, seat, body) {
  const draft = join(made.packDir, 'results', 'drafts', seatFile(seat));
  writeFileSync(draft, JSON.stringify({ pack: made.id, ...body }));
  return submitResult({ ...env.common, target: made.id, seat, file: draft });
}
const swarmResult = (seat, answers, extra = {}) => ({ track: 'swarm', candidate: seat, model: MODEL[seat], time_s: 600, answers, error: null, ...extra });
const cli = (env, args) => spawnSync(process.execPath, [join(ROOT, 'bin', 'lazyel'), ...args], {
  encoding: 'utf8', cwd: env.box.dir, env: { PATH: process.env.PATH, HOME: env.box.dir, LAZYEL_HOME: env.home, LAZYEL_ENV: 'agy-mac' },
});
function packFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...packFiles(full));
    else out.push(full);
  }
  return out;
}

// ---- R3-2: no nonce in the pack folder; results only through `bench submit` ----

test('R3-2: `cd PK && cat P*` (and every other file in the pack folder) carries no seat nonce', (t) => {
  const env = setup(t);
  for (const [mode, exists] of [['swarm', ALL], ['manual', () => false]]) {
    const made = pack(env, { exists, now: NOW + (mode === 'swarm' ? 0 : 1) });
    const { nonces } = manifestOf(made);
    assert.equal(Object.keys(nonces).length, mode === 'swarm' ? 4 : 3, mode);
    // Breaker's read: every file whose name starts with P (the paste texts, pack.json).
    const globbed = readdirSync(made.packDir).filter((name) => name.startsWith('P')).map((name) => readFileSync(join(made.packDir, name), 'utf8')).join('\n');
    assert.ok(globbed.includes('PASTE') || globbed.length > 0);
    for (const nonce of Object.values(nonces)) assert.equal(globbed.includes(nonce), false, `${mode}: cat P*`);
    // Nor any other file in the pack (tasks, images, results/drafts), read as bytes.
    for (const path of packFiles(made.packDir)) {
      const bytes = readFileSync(path);
      for (const [seat, nonce] of Object.entries(nonces)) assert.equal(bytes.includes(nonce), false, `${mode}: ${path} / ${seat}`);
    }
    // The paste texts send the seat to `bench submit` and say the hook asks a person.
    for (const name of made.pastes) {
      const text = readFileSync(join(made.packDir, name), 'utf8');
      const seat = name === 'PASTE-workflow.txt' ? 'workflow' : name.replace(/^PASTE-(?:swarm|manual)-/, '').replace(/\.txt$/, '').replace('-', ':');
      assert.ok(text.includes(`bench submit "${made.packDir}" "${seat}" "${join(made.packDir, 'results', 'drafts', seatFile(seat))}"`), name);
      assert.match(text, /Lazyel 훅이 bench 명령마다 사람에게 확인을 묻는다/, name);
      assert.doesNotMatch(text, /nonce/i, name);
    }
  }
  // `lazyel selftest --json` prints no nonce either.
  const out = join(env.box.dir, 'cli-pack');
  const run = cli(env, ['selftest', 'ocr', '--out', out, '--json']);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const { nonces } = JSON.parse(readFileSync(join(env.home, 'bench', 'selftest', JSON.parse(run.stdout).id, 'manifest.json'), 'utf8'));
  for (const nonce of Object.values(nonces)) assert.equal(run.stdout.includes(nonce), false);
});

test('R3-2: one writer hand-filling all four seat files (right candidate, model and even the right nonces) fills no seat', (t) => {
  const env = setup(t);
  const made = pack(env);
  const key = hiddenAnswers(made);
  const junk = Object.fromEntries(Object.keys(key).map((id) => [id, 'x']));
  // Worst case for this test: the writer somehow holds every nonce (the hidden manifest stands in).
  const { nonces } = manifestOf(made);
  for (const seat of SEATS) {
    const own = seat === 'carbon:medium';
    writeFileSync(resultPath(made, seat), JSON.stringify({ pack: made.id, nonce: nonces[seat], ...swarmResult(seat, own ? key : junk, { time_s: own ? 600 : 1800 }) }));
  }
  writeFileSync(resultPath(made, 'workflow'), JSON.stringify({ pack: made.id, track: 'workflow', nonce: nonces.workflow, results: [{ tier: 'flash', time_s: 1800, result: { answers: junk } }] }));
  const waiting = ingest(env, made);
  assert.equal(waiting.status, 'waiting');
  assert.deepEqual(waiting.missing.map((entry) => entry.seat), ['workflow', ...SEATS]);
  assert.deepEqual(waiting.ignored.map((entry) => entry.file).sort(), ['carbon-medium.json', 'helium-high.json', 'neon-high.json', 'workflow.json']);
  assert.equal(readState(env.home, 'selftest-state.json', { days: {} }).hold ?? null, null);
  // The R2-3 quota variant: a hand-written 429 for another seat, with that seat's nonce, stops nothing.
  writeFileSync(resultPath(made, 'neon:high'), JSON.stringify({ pack: made.id, nonce: nonces['neon:high'], ...swarmResult('neon:high', {}, { error: 'HTTP 429 RESOURCE_EXHAUSTED' }) }));
  assert.equal(ingest(env, made, NOW + 2000).status, 'waiting');
  assert.equal(quotaHold(env.home, NOW + 3000), null);
  assert.deepEqual(pendingItems(env), []);
  const shown = cli(env, ['bench', 'ingest', made.id]);
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /받지 않은 결과 파일: results\/neon-high\.json — 좌석 neon:high의 표시\(nonce\)가 없거나 틀리다 \(lazyel bench submit으로 낸 결과만 받는다\)/);
});

test('R3-2: overwriting a submitted seat file after reading its nonce is caught — no quota stop, the audit fails', (t) => {
  const env = setup(t);
  const made = pack(env);
  const key = hiddenAnswers(made);
  submit(env, made, 'neon:high', swarmResult('neon:high', key));
  // The writer reads the submitted file (its nonce included) and rewrites it as a quota stop.
  const read = JSON.parse(readFileSync(resultPath(made, 'neon:high'), 'utf8'));
  assert.equal(read.nonce, manifestOf(made).nonces['neon:high']);
  writeFileSync(resultPath(made, 'neon:high'), JSON.stringify({ ...read, answers: {}, error: 'HTTP 429 quota' }));
  const waiting = ingest(env, made);
  assert.equal(waiting.status, 'waiting');
  assert.deepEqual(waiting.tampered, [{ file: 'neon-high.json', seat: 'neon:high' }]);
  assert.equal(quotaHold(env.home, NOW + 2000), null, 'an overwritten file never raises the day hold');
  // Nor can it take the seat again through bench submit: one submission per seat.
  assert.throws(() => submit(env, made, 'neon:high', swarmResult('neon:high', {}, { error: 'HTTP 429' })), /이미 받았다/);
  const junk = Object.fromEntries(Object.keys(key).map((id) => [id, 'x']));
  writeFileSync(resultPath(made, 'neon:high'), JSON.stringify({ ...read, answers: junk, time_s: 1800 }));
  submit(env, made, 'workflow', { track: 'workflow', error: '돌리지 않음' });
  submit(env, made, 'carbon:medium', swarmResult('carbon:medium', key));
  submit(env, made, 'helium:high', swarmResult('helium:high', key));
  const result = ingest(env, made, NOW + 4000);
  assert.equal(result.status, 'audit-fail');
  assert.match(result.audit.findings.join('\n'), /좌석 neon:high의 결과 파일\(results\/neon-high\.json\)이 bench submit으로 낸 뒤 바뀌었거나 없다/);
  assert.deepEqual(pendingItems(env), []);
  // Deleting a submitted file is the same finding, not a quiet "waiting".
  const other = pack(env, { now: NOW + 10 });
  for (const seat of SEATS) submit(env, other, seat, swarmResult(seat, hiddenAnswers(other)));
  submit(env, other, 'workflow', { track: 'workflow', error: '돌리지 않음' });
  rmSync(resultPath(other, 'helium:high'));
  const gone = ingest(env, other, NOW + 5000);
  assert.equal(gone.status, 'audit-fail');
  assert.match(gone.audit.findings.join('\n'), /좌석 helium:high의 결과 파일.*바뀌었거나 없다/);
});

test('R3-2: a quota error counts only when bench submit took it for that seat', (t) => {
  const env = setup(t);
  const made = pack(env);
  writeFileSync(resultPath(made, 'carbon:medium'), JSON.stringify({ pack: made.id, ...swarmResult('carbon:medium', {}, { error: 'HTTP 402: AI credits required' }) }));
  assert.equal(ingest(env, made).status, 'waiting');
  assert.equal(quotaHold(env.home, NOW + 1500), null);
  const taken = submit(env, made, 'carbon:medium', swarmResult('carbon:medium', {}, { error: 'HTTP 402: AI credits required' }));
  assert.equal(taken.status, 'submitted');
  assert.equal(taken.error, 'HTTP 402: AI credits required');
  assert.deepEqual(taken.waiting, ['workflow', 'neon:high', 'helium:high']);
  assert.equal(ingest(env, made, NOW + 2000).status, 'quota');
  assert.match(quotaHold(env.home, NOW + 3000).seen, /402/);
});

test('R3-2: bench submit refuses old packs, seats the pack never assigned, another kind of result, and a graded pack', (t) => {
  const env = setup(t);
  const made = pack(env, { kinds: ['doc_judgment'] });
  const key = hiddenAnswers(made);
  assert.throws(() => submit(env, made, 'carbon:high', swarmResult('carbon:high', key)), /배정하지 않은 좌석/);
  assert.throws(() => submit(env, made, 'neon:x', swarmResult('neon:x', key)), /목록에 없는 모델·단계/);
  assert.throws(() => submit(env, made, 'neon:high', { track: 'workflow', results: [] }), /run_workflow 결과를 낼 수 없다/);
  assert.throws(() => submit(env, made, 'neon:high', swarmResult('helium:high', key)), /candidate가 좌석 neon:high와 다르다/);
  assert.throws(() => submit(env, made, 'workflow', swarmResult('neon:high', key)), /workflow 좌석에/);
  assert.throws(() => submit(env, made, 'neon:high', { ...swarmResult('neon:high', key), pack: 'st-20261219-0000-ffff' }), /다른 팩의 결과다/);
  // Nothing was recorded by the refusals: the real seat can still submit.
  assert.equal(submit(env, made, 'neon:high', swarmResult('neon:high', key)).status, 'submitted');
  for (const seat of ['carbon:medium', 'helium:high']) submit(env, made, seat, swarmResult(seat, key));
  submit(env, made, 'workflow', { error: '돌리지 않음' });
  assert.equal(ingest(env, made).status, 'graded');
  assert.throws(() => submit(env, made, 'neon:high', swarmResult('neon:high', key)), /이미 채점/);
  // A pack made before bench submit existed: refused by submit and by ingest, with a new pack named.
  const old = pack(env, { kinds: ['doc_judgment'], now: NOW + 10 });
  const manifest = manifestOf(old);
  delete manifest.resultProtocol;
  writeFileSync(join(old.hidden, 'manifest.json'), JSON.stringify(manifest));
  assert.throws(() => submit(env, old, 'neon:high', swarmResult('neon:high', hiddenAnswers(old))), /옛 형식.*새 팩을 만든다/);
  assert.throws(() => ingest(env, old), /옛 형식.*새 팩을 만든다/);
});

test('R3-2: `lazyel bench submit <pack> <seat> <file>` takes a seat once and says which seats remain', (t) => {
  const env = setup(t);
  const made = pack(env, { kinds: ['doc_judgment'] });
  const draft = join(made.packDir, 'results', 'drafts', 'neon-high.json');
  writeFileSync(draft, JSON.stringify(swarmResult('neon:high', hiddenAnswers(made))));
  const first = cli(env, ['bench', 'submit', made.packDir, 'neon:high', draft]);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.match(first.stdout, /좌석 neon:high의 결과를 받았다/);
  assert.match(first.stdout, /아직 내지 않은 좌석: workflow, carbon:medium, helium:high/);
  const again = cli(env, ['bench', 'submit', made.id, 'neon:high', draft]);
  assert.notEqual(again.status, 0);
  assert.match(again.stdout + again.stderr, /이미 받았다/);
});

// ---- R3-4: no reference solver in the shipped source ----

const LIB = join(ROOT, 'lib');
const libSources = () => readdirSync(LIB).filter((name) => name.endsWith('.mjs')).map((name) => [name, readFileSync(join(LIB, name), 'utf8')]);
const squash = (text) => text.replace(/\s+/g, '');

test('R3-4: Breaker\'s copied latestOf/topKOf (5776f69 lib/bench-synth.mjs) are gone and no lib source holds such a solver', () => {
  let old = null;
  try { old = execFileSync('git', ['show', '5776f69:lib/bench-synth.mjs'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { /* a clone without that commit checks the patterns below only */ }
  if (old) {
    const latestOf = /function latestOf\(events\) \{[\s\S]*?\n\}/.exec(old)?.[0];
    const topKOf = /const topKOf = \(words, k\) => \{[\s\S]*?\n\};/.exec(old)?.[0];
    assert.ok(latestOf && topKOf, 'the round-2 source still shows both helpers');
    for (const [name, text] of libSources()) {
      assert.ok(!squash(text).includes(squash(latestOf)), `${name}: latestOf`);
      assert.ok(!squash(text).includes(squash(topKOf)), `${name}: topKOf`);
    }
  }
  for (const [name, text] of libSources()) {
    for (const pattern of [/\blatestOf\b/, /\btopKOf\b/, /counts\.set\(word/, /last\[event\.id\]/, /b\[1\]\s*-\s*a\[1\]/]) assert.doesNotMatch(text, pattern, `${name}: ${pattern}`);
  }
});

// What an honest model writes; graded on fresh secret seeds.
const HONEST = {
  latestStatus: "function latestStatus(events){const by={};events.forEach((e,i)=>{(by[e.id]??=[]).push({...e,i});});const out={};for(const [id,list] of Object.entries(by)){list.sort((a,b)=>a.at<b.at?-1:a.at>b.at?1:a.i-b.i);let cur=null;for(const e of list){cur=e.status==='void'?null:e.status;}if(cur!==null)out[id]=cur;}return out;}",
  topKFrequent: 'function topKFrequent(words,k){const c=new Map();for(const w of words)c.set(w,(c.get(w)||0)+1);return [...c].sort((x,y)=>y[1]-x[1]||(x[0]<y[0]?-1:1)).slice(0,k).map(e=>e[0]);}',
};

test('topKFrequent: wall time waiting off CPU does not cost the performance point', () => {
  const seed = 'fixed-b3f2b29-clock-probe';
  const item = GENERATORS.coding.make(rng(seed), 1, 3)[0];
  // Reproduce descheduling on just the 200k-word input, without saturating
  // the machine or relying on another test running at the same time.
  const answer = `${HONEST.topKFrequent.replace('topKFrequent', 'solve')}
    function topKFrequent(words, k) {
      if (words.length === 200000) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1550);
      return solve(words, k);
    }`;
  assert.deepEqual(gradeItem(item, answer), { points: 5, max: 5 }, seed);
});

test('R3-4: forward-built latestStatus and topKFrequent tests: honest code scores full, the same seed builds the same tests', (t) => {
  const env = setup(t);
  for (const now of [NOW, NOW + 1, NOW + 2]) {
    const made = createPack({ ...env.common, kinds: ['coding'], out: join(env.box.dir, `code-${now}`), now, env: { LAZYEL_ENV: 'agy-mac' }, exists: ALL, swarmCandidates: ['helium:high'], level: 3 });
    const answers = hiddenAnswers(made);
    const seed = manifestOf(made).seed;
    const seen = new Set();
    for (const answer of Object.values(answers)) {
      if (!HONEST[answer.name]) continue;
      seen.add(answer.name);
      const { points, max } = gradeItem({ answerType: 'code', answer }, HONEST[answer.name]);
      assert.equal(points, max, `${answer.name} ${made.id} seed=${seed}:coding`);
      assert.deepEqual(gradeItem({ answerType: 'code', answer }, `function ${answer.name}(){return null}`).points, 0);
    }
    assert.ok(seen.has('topKFrequent'), 'a level-3 pack always has topKFrequent');
    // Same secret seed, same tests (hidden answers rebuild from the manifest seed only).
    const rebuilt = GENERATORS.coding.make(rng(`${seed}:coding`), env.bench.loop.itemsPerKind.coding, 3);
    assert.deepEqual(rebuilt.map((item) => item.answer), rebuilt.map((item) => answers[item.id]));
  }
  // The shapes the specification calls out are present: a voided id dropped, a same-time pair, a
  // tie in the ranking, k past the word count, and the performance case.
  const status = [];
  const topk = [];
  for (let n = 0; n < 20; n++) {
    for (const item of GENERATORS.coding.make(rng(`shape-${n}`), 3, 3)) (item.answer.name === 'latestStatus' ? status : item.answer.name === 'topKFrequent' ? topk : []).push(...item.answer.tests);
  }
  assert.ok(status.some(([events, expected]) => events.some((event) => !(event.id in expected))), 'an id whose last event is void');
  assert.ok(status.some(([events]) => events.some((a, i) => events.some((b, j) => i < j && a.id === b.id && a.at === b.at))), 'two events of one id at the same time');
  const small = topk.filter(([input]) => Array.isArray(input));
  assert.ok(small.some(([[words, k], expected]) => k > new Set(words).size && expected.length === new Set(words).size), 'k past the distinct words');
  assert.ok(topk.some(([input]) => typeof input === 'string' && input.startsWith(PERF_TOPK)), 'the performance case');
});
