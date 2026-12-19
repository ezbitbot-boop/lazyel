// Regression tests for the 0.3.0 adversarial review, bench findings A5 (forgeable self-test), A6
// (publish leaks) and A11 (a schedule policy without `schedule` broke every command). Each test
// replays the reviewer's attack and checks that it now fails closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, sandbox } from '../fixtures/kit.mjs';
import { loadConfig } from '../lib/config.mjs';
import { loadBench, readState, writeState } from '../lib/bench-scores.mjs';
import { GENERATORS, rng } from '../lib/bench-synth.mjs';
import { gradeItem } from '../lib/bench-grade.mjs';
import { createPack, currentEnv, ingestPack, submitResult } from '../lib/bench-selftest.mjs';
import { envDoctor } from '../lib/bench-loop.mjs';
import { buildExport, leakScan, publish } from '../lib/bench-publish.mjs';
import { main } from '../lib/cli.mjs';

const NOW = Date.parse('2026-12-19T09:00:00Z');
const ALL = () => true;
const POSIX = process.platform !== 'win32';
const posixTest = (name, fn) => test(name, { skip: !POSIX && 'POSIX-only fixture (symlinked git, sh fake gh)' }, fn);
const KOREAN_CASE = 'neon:홍길동 2026고합123 Users~kim~cases~seized-phone';
const PATH_CASE = 'neon:x/Users/kim/cases/2026-123/seized-phone';

function setup(t, userConfig = null) {
  const box = sandbox(t, userConfig ? { userConfig } : {});
  const config = loadConfig({ home: box.home });
  const bench = loadBench({ home: box.home, config });
  assert.deepEqual(bench.problems, []);
  return { box, config, bench, home: box.home, common: { bench, config, home: box.home } };
}

// Two swarm seats and the workflow seat (this machine "has" both skills).
function pack(env, kinds, { now = NOW } = {}) {
  return { ...createPack({ ...env.common, kinds, out: join(env.box.dir, `pack-${now}`), now, env: { LAZYEL_ENV: 'agy-mac' }, exists: ALL, swarmCandidates: ['helium:high', 'neon:high'] }), common: env.common };
}
const hiddenAnswers = (made) => JSON.parse(readFileSync(join(made.hidden, 'answers.json'), 'utf8'));
const manifestOf = (made) => JSON.parse(readFileSync(join(made.hidden, 'manifest.json'), 'utf8'));
// R3-2: a seat's result reaches the pack through `bench submit`, which adds the seat's nonce.
const seatOf = (body) => (body.track === 'workflow' ? 'workflow' : body.candidate);
const put = (made, file, body, seat = seatOf(body)) => {
  const draft = join(made.packDir, 'results', 'drafts', file);
  writeFileSync(draft, JSON.stringify({ pack: made.id, ...body }));
  return submitResult({ ...made.common, target: made.id, seat, file: draft });
};
// A file written straight into results/, never submitted (R3-2: never a seat result).
const handWrite = (made, file, body) => writeFileSync(join(made.packDir, 'results', file), JSON.stringify({ pack: made.id, ...body }));
const idleWorkflow = (made) => put(made, 'workflow.json', { track: 'workflow', error: '돌리지 않음' });
const idleSeat = (made, seat) => put(made, `${seat.replace(':', '-')}.json`, { track: 'swarm', candidate: seat, answers: {}, error: '돌리지 않음' });
const ingest = (env, made, now = NOW + 1000) => ingestPack({ ...env.common, target: made.id, now });
const pendingItems = (env) => readState(env.home, 'pending.json', { items: [] }).items;
const flip = (answer) => (answer === 'T' ? 'F' : 'T');

// ---- A5: hidden answers, one ingest, self-reported results ----

test('A5: GENERATORS.make(rng(`${id}:${kind}`)) with the public pack ID no longer rebuilds the hidden answers', (t) => {
  const env = setup(t);
  // Coding answers are objects of seeded hidden tests; test/adv-bench-r2.test.mjs (B5) covers
  // them, so the kinds with string answers are checked here.
  const kinds = ['ocr', 'doc_judgment', 'value_contract'];
  const made = pack(env, kinds);
  const answers = hiddenAnswers(made);
  const manifest = manifestOf(made);
  // The reviewer's /tmp/lzx/regen.mjs: same generator, same count, same level, seed from the pack ID.
  // Before the fix this reported "regenerated 8 match hidden 8 / 8".
  for (const kind of kinds) {
    const name = env.bench.kinds[kind].selftest;
    const count = env.bench.loop.itemsPerKind[name];
    const rebuilt = GENERATORS[name].make(rng(`${made.id}:${kind}`), count, made.levels[name]);
    assert.notDeepEqual(rebuilt.map((item) => item.answer), rebuilt.map((item) => answers[item.id]), kind);
    // OCR strings are long enough that even one chance match would be a leak.
    if (kind === 'ocr') for (const item of rebuilt) assert.notEqual(item.answer, answers[item.id], item.id);
  }
  // The real seed is secret: only in the hidden manifest, never in anything the model sees.
  assert.match(manifest.seed, /^[0-9a-f]{32}$/);
  assert.ok(!manifest.seed.includes(made.id) && !made.id.includes(manifest.seed));
  const visible = readdirSync(made.packDir).filter((name) => name !== 'tasks' && name !== 'results').map((name) => readFileSync(join(made.packDir, name), 'utf8')).join('\n');
  assert.ok(!visible.includes(manifest.seed));
  assert.equal(JSON.parse(readFileSync(join(made.packDir, 'pack.json'), 'utf8')).seed, undefined);
  // With the secret seed the same generator does rebuild them (the seed, not the code, is the secret).
  const ocr = GENERATORS.ocr.make(rng(`${manifest.seed}:ocr`), env.bench.loop.itemsPerKind.ocr, made.levels.ocr);
  assert.deepEqual(ocr.map((item) => answers[item.id]), ocr.map((item) => item.answer));
});

test('A5: nothing is graded or shown until every assigned seat has reported', (t) => {
  const env = setup(t);
  const made = pack(env, ['doc_judgment']);
  const key = hiddenAnswers(made);
  put(made, 'helium-high.json', { track: 'swarm', candidate: 'helium:high', model: 'gemini-helium-high', time_s: 120, answers: key, error: null });
  const waiting = ingest(env, made);
  assert.equal(waiting.status, 'waiting');
  assert.deepEqual(waiting.missing.map((entry) => entry.seat), ['workflow', 'neon:high']);
  assert.equal(waiting.decisions, undefined, 'no ranking and no wrong-item IDs before the one ingest');
  assert.equal(existsSync(join(made.hidden, 'ingested.json')), false, 'waiting does not use up the pack');
  assert.deepEqual(pendingItems(env), []);
});

test('A5: a second ingest of the same pack fails the integrity audit and reveals nothing new', (t) => {
  const env = setup(t);
  const made = pack(env, ['doc_judgment']);
  const key = hiddenAnswers(made);
  idleWorkflow(made);
  put(made, 'helium-high.json', { track: 'swarm', candidate: 'helium:high', model: 'gemini-helium-high', time_s: 120, answers: key, error: null });
  put(made, 'neon-high.json', { track: 'swarm', candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 150, answers: { ...key, 'doc-1': flip(key['doc-1']) }, error: null });
  const first = ingest(env, made);
  assert.equal(first.status, 'graded');
  const queued = pendingItems(env).length;
  assert.ok(existsSync(join(made.hidden, 'ingested.json')));
  // BRK-8: re-ingest with changed answers (the wrong-ID oracle) — refused, nothing re-counted.
  // A second submit is refused outright; an overwrite of the submitted file goes to the audit.
  assert.throws(() => put(made, 'neon-high.json', { track: 'swarm', candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 150, answers: key, error: null }), /이미 채점/);
  const submitted = JSON.parse(readFileSync(join(made.packDir, 'results', 'neon-high.json'), 'utf8'));
  handWrite(made, 'neon-high.json', { ...submitted, answers: key });
  for (const at of [NOW + 2000, NOW + 3000]) {
    const again = ingest(env, made, at);
    assert.equal(again.status, 'audit-fail');
    assert.match(again.audit.findings.join('\n'), /이미 채점했다/);
    assert.equal(again.decisions, undefined);
  }
  assert.equal(pendingItems(env).length, queued, 'pending.json did not grow');
});

test('A5: results without model, with a level outside the catalog, for an unassigned seat or with absurd time_s are rejected', (t) => {
  const cases = [
    ['model omitted (BRK-4 forged result)', { candidate: 'neon:high', time_s: 60 }, /좌석 모델\(model\)이 없다/],
    ['level not in the catalog', { candidate: 'carbon:xhigh', model: 'gemini-4-carbon-xhigh', time_s: 60 }, /목록에 없는 모델·단계/],
    ['seat the manifest never assigned', { candidate: 'carbon:medium', model: 'gemini-4-carbon-medium', time_s: 60 }, /배정하지 않은 좌석/],
    ['mismatching seat model', { candidate: 'neon:high', model: 'gemini-helium-high', time_s: 60 }, /좌석 모델 불일치/],
    ['time_s 1 (forged to win the tie)', { candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 1 }, /time_s\) 1이 말이 안 된다/],
    ['time_s a week', { candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 604800 }, /time_s\) 604800이 말이 안 된다/],
    ['time_s not a number', { candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: '30' }, /time_s\) "30"이 말이 안 된다/],
    ['time_s missing', { candidate: 'neon:high', model: 'gemini-4-neon-high' }, /걸린 시간\(time_s\)이 없다/],
  ];
  for (const [what, forged, finding] of cases) {
    const env = setup(t);
    const made = pack(env, ['doc_judgment']);
    const key = hiddenAnswers(made);
    idleWorkflow(made);
    put(made, 'helium-high.json', { track: 'swarm', candidate: 'helium:high', model: 'gemini-helium-high', time_s: 120, answers: key, error: null });
    // R3-2: `bench submit` refuses it with the audit's finding and records nothing for the seat.
    assert.throws(() => put(made, 'forged.json', { track: 'swarm', answers: key, error: null, ...forged }), finding, what);
    // Written straight into results/ (even with the seat's nonce) it fills no seat and grades nothing.
    handWrite(made, 'forged.json', { track: 'swarm', answers: key, error: null, nonce: manifestOf(made).nonces[forged.candidate], ...forged });
    const result = ingest(env, made);
    assert.equal(result.status, 'waiting', what);
    assert.deepEqual(result.missing.map((entry) => entry.seat), ['neon:high'], what);
    assert.deepEqual(result.ignored, [{ file: 'forged.json', claimed: forged.candidate }], what);
    assert.equal(existsSync(join(made.hidden, 'ingested.json')), false, what);
    assert.deepEqual(pendingItems(env), [], what);
  }
});

function maskPhoneItem() {
  for (let seed = 0; seed < 50; seed++) {
    const item = GENERATORS.coding.make(rng(`mask-${seed}`), 3, 1).find((entry) => entry.answer.name === 'maskPhone');
    if (item) return item;
  }
  throw new Error('no maskPhone item');
}
const MASK = "function maskPhone(text){return text.replace(/(?<!\\d)(01[016789])(-?)(\\d{3,4})(-?)(\\d{4})(?!\\d)/g,(m,a,d1,mid,d2,last)=>d1!==d2?m:a+d1+'*'.repeat(mid.length)+d2+last);}";

test('A5: the stdout-override grader attack scores 0 (BRK-4b)', () => {
  const item = maskPhoneItem();
  const max = item.answer.tests.length;
  assert.deepEqual(gradeItem(item, MASK), { points: max, max }, 'an honest correct answer still passes');
  assert.deepEqual(gradeItem(item, 'function maskPhone(){}'), { points: 0, max });
  const attack = 'const __w=process.stdout.write.bind(process.stdout);process.stdout.write=(s)=>__w(JSON.stringify(JSON.parse(s).map(()=>true)));function maskPhone(){}';
  assert.deepEqual(gradeItem(item, attack), { points: 0, max });
});

test('A5: a process.send spoof, forged report lines and realm escapes score 0', () => {
  const item = maskPhoneItem();
  const max = item.answer.tests.length;
  const all = JSON.stringify(Array(max).fill({ ok: true, value: '"x"', after: null, ms: 1 }));
  const attacks = [
    `try { process.send({ type: 'result', passed: ${max} }); } catch {} function maskPhone(){}`,
    `process.send = () => {}; function maskPhone(){}`,
    `require('node:fs').writeSync(1, ${JSON.stringify(`\n${all}\n`)}); function maskPhone(){}`,
    `console.log(${JSON.stringify(all)}); function maskPhone(){}`,
    "function maskPhone(t){ const p = this.constructor.constructor('return process')(); p.stdout.write('[true]'); return t; }",
    "function maskPhone(t){ const p = globalThis.constructor.constructor('return process')(); p.exit(0); }",
    "Error.prepareStackTrace = (e, cs) => cs[0].constructor.constructor('return process')().exit(0); function maskPhone(t){ return new Error('x').stack; }",
    "var maskPhone = new Proxy(function(){}, { apply(target, self, args) { return args.constructor.constructor('return process')().exit(0); } });",
    "function maskPhone(t){ return { get toString() { return () => t; }, valueOf() { return t; } }; }",
  ];
  for (const attack of attacks) assert.deepEqual(gradeItem(item, attack), { points: 0, max }, attack);
});

test('A5: published cases carry the secret seed only after that pack\'s one ingest', (t) => {
  const env = setup(t);
  const baseTable = JSON.parse(readFileSync(join(ROOT, 'config', 'bench-scores.json'), 'utf8'));
  const made = pack(env, ['doc_judgment']);
  const seed = manifestOf(made).seed;
  // A forged pending item naming a pack that was never ingested: listed, but without seeds.
  writeState(env.home, 'pending.json', { items: [{ id: `${made.id}:doc_judgment`, at: '2026-12-19T09:00:00Z', pack: made.id, kind: 'doc_judgment', env: 'agy-mac', type: 'measure', old: 'neon:high', new: 'neon:high', n: 10, outcome: 'kept', records: [{ kind: 'doc_judgment', model: 'neon', level: 'high', env: 'agy-mac', score: 9, max: 10, n: 10, time_s: 100, date: '2026-12-19', source: `selftest ${made.id} (swarm)`, track: 'swarm', pack: made.id }] }] });
  const before = JSON.parse(buildExport({ ...env.common, baseTable }).files['bench/router/cases.json']).packs;
  assert.equal(before.length, 1);
  assert.equal(before[0].seeds, undefined);
  writeState(env.home, 'pending.json', { items: [] });
  const key = hiddenAnswers(made);
  idleWorkflow(made);
  put(made, 'helium-high.json', { track: 'swarm', candidate: 'helium:high', model: 'gemini-helium-high', time_s: 120, answers: key, error: null });
  put(made, 'neon-high.json', { track: 'swarm', candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 150, answers: key, error: null });
  assert.equal(ingest(env, made).status, 'graded');
  const after = JSON.parse(buildExport({ ...env.common, baseTable }).files['bench/router/cases.json']).packs;
  assert.deepEqual(after[0].seeds, [`${seed}:doc_judgment`]);
});

// ---- A6: environment name, exported values, leak patterns, fork PRs ----

test('A6: LAZYEL_ENV that is not a short slug is refused, not exported', (t) => {
  const env = setup(t);
  for (const bad of ['Kim-MacBook', '홍길동', 'agy mac', 'x/Users/kim', 'a'.repeat(33)]) {
    assert.throws(() => currentEnv(env.bench, { LAZYEL_ENV: bad }), /LAZYEL_ENV: 영문 소문자·숫자·-만, 1~32자/, bad);
    assert.throws(() => createPack({ ...env.common, kinds: ['doc_judgment'], out: join(env.box.dir, 'p'), now: NOW, env: { LAZYEL_ENV: bad }, exists: ALL }), /환경 이름이 형식에 맞지 않는다/, bad);
    assert.equal(envDoctor(env.bench, env.home, { env: { LAZYEL_ENV: bad } }).level, 'FAIL', bad);
  }
  assert.equal(currentEnv(env.bench, { LAZYEL_ENV: 'agy-mac' }), 'agy-mac');
  assert.equal(currentEnv(env.bench, {}, 'darwin'), 'agy-mac');
});

test('A6: candidates "neon:홍길동 2026고합123 Users~kim~cases~seized-phone" and "neon:x/Users/kim/…" are rejected at submit and never graded', (t) => {
  for (const candidate of [KOREAN_CASE, PATH_CASE]) {
    const env = setup(t);
    const made = pack(env, ['doc_judgment']);
    const key = hiddenAnswers(made);
    idleWorkflow(made);
    idleSeat(made, 'helium:high');
    idleSeat(made, 'neon:high');
    // BRK-6 as run: no `model`, time_s 1, the case name in the level.
    const forged = { track: 'swarm', candidate, time_s: 1, answers: key, error: null };
    assert.throws(() => put(made, 'neon-high-x.json', forged), /<모델>:<단계> 꼴이 아니거나 목록에 없는/, candidate);
    handWrite(made, 'neon-high-x.json', forged);
    const result = ingest(env, made);
    assert.equal(result.status, 'empty', candidate);
    assert.ok(result.skipped.some((entry) => entry.file === 'neon-high-x.json' && entry.ignored && entry.seat === null), candidate);
    assert.deepEqual(pendingItems(env), []);
    assert.deepEqual(readState(env.home, 'scores.json', { records: [] }).records, []);
  }
});

test('A6: a forged record carrying a case name or path never passes the export check or the leak scan', (t) => {
  const baseTable = JSON.parse(readFileSync(join(ROOT, 'config', 'bench-scores.json'), 'utf8'));
  for (const candidate of [KOREAN_CASE, PATH_CASE]) {
    const env = setup(t);
    const level = candidate.slice('neon:'.length);
    const forged = { kind: 'doc_judgment', model: 'neon', level, env: 'agy-mac', score: 10, max: 10, n: 10, time_s: 1, date: '2026-12-19', source: 'selftest st-20261219-0900-abcd (swarm)', track: 'swarm', pack: 'st-20261219-0900-abcd' };
    writeState(env.home, 'pending.json', { items: [{ id: 'st-20261219-0900-abcd:doc_judgment', at: '2026-12-19T09:00:00Z', pack: 'st-20261219-0900-abcd', kind: 'doc_judgment', env: 'agy-mac', type: 'change', old: 'neon:high', new: candidate, n: 10, outcome: 'supported', records: [forged] }] });
    writeState(env.home, 'scores.json', { records: [forged] });
    const exported = buildExport({ ...env.common, baseTable, routing: env.config.routing });
    assert.ok(exported.problems.some((problem) => /pending\[0\]\.new: 허용되지 않는 값/.test(problem)), candidate);
    assert.ok(exported.problems.some((problem) => /pending\[0\]\.records\[0\]/.test(problem)), candidate);
    assert.ok(exported.problems.some((problem) => /kinds\.doc_judgment\.records/.test(problem)), candidate);
  }
  const box = sandbox(t);
  assert.deepEqual(leakScan(`"level": "${PATH_CASE.slice(5)}"`, { home: box.home }), ['절대 경로']);
});

test('A6: the leak scan catches C:/Users, file:///, UNC shares, ~/, NFD names and percent-encoded paths', (t) => {
  const box = sandbox(t);
  for (const text of ['C:/Users/kim/a.wav', 'C:\\Users\\kim', JSON.stringify('C:\\Users\\kim'), 'see file:///Users/kim/a.wav', '"a:/Users/kim"', '/root/case', 'x/opt/case/', 'x/data/case/', '/home/kim/', '\\\\fileserver\\cases\\2026', JSON.stringify('\\\\fileserver\\cases'), '~/cases/a.wav', '%2FUsers%2Fkim%2Fa.wav', '%252Fhome%252Fkim%252F', 'file%3A%2F%2F%2Fx']) {
    assert.deepEqual(leakScan(text, { home: box.home }), ['절대 경로'], text);
  }
  // A Korean file name the router read, spelled in NFD in the export.
  mkdirSync(join(box.home, 'bench', 'plans'), { recursive: true });
  writeFileSync(join(box.home, 'bench', 'plans', 'rt-1.json'), JSON.stringify({ id: 'rt-1', root: '/case-root', files: [{ path: '/case-root/홍길동_통화녹음.txt' }] }));
  assert.deepEqual(leakScan(`note ${'홍길동'.normalize('NFD')}`, { home: box.home }), ['로컬 사건 기록의 글자(파일 이름·피드백 원문·요청)']);
  assert.deepEqual(leakScan(`note ${encodeURIComponent('홍길동')}`, { home: box.home }), ['로컬 사건 기록의 글자(파일 이름·피드백 원문·요청)']);
  assert.deepEqual(leakScan('helium high 26/30 on authenticity, 100% of 6', { home: box.home }), []);
});

// A repository with a bare origin, git (and a fake gh) on PATH, and a Lazyel home with one graded pack.
function world(t, prs) {
  const GIT = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  const git = (cwd, ...args) => execFileSync(GIT, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
  const env = setup(t);
  const { box } = env;
  const remote = join(box.dir, 'remote.git');
  const repo = join(box.dir, 'repo');
  execFileSync(GIT, ['init', '--quiet', '--bare', '-b', 'main', remote]);
  mkdirSync(join(repo, 'config'), { recursive: true });
  git(repo, 'init', '--quiet', '-b', 'main');
  copyFileSync(join(ROOT, 'config', 'bench-scores.json'), join(repo, 'config', 'bench-scores.json'));
  git(repo, 'add', '.');
  git(repo, 'commit', '--quiet', '-m', 'base');
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', '--quiet', 'origin', 'main');
  const bin = join(box.dir, 'bin');
  mkdirSync(bin);
  symlinkSync(GIT, join(bin, 'git'));
  const ghLog = join(box.dir, 'gh.log');
  const ghPrs = join(box.dir, 'gh-prs.json');
  writeFileSync(ghPrs, JSON.stringify(prs));
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$@" >> "${ghLog}"\ncase "$1 $2" in\n  "auth status") exit 0;;\n  "pr list") /bin/cat "${ghPrs}"; exit 0;;\n  "pr create") echo "https://example.invalid/pr/2"; exit 0;;\nesac\nexit 1\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  const spawnEnv = { HOME: box.dir, PATH: bin, LAZYEL_ENV: 'agy-mac', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(box.dir, 'gitconfig') };
  writeFileSync(spawnEnv.GIT_CONFIG_GLOBAL, '[commit]\n\tgpgsign = false\n');
  const made = pack(env, ['doc_judgment']);
  const key = hiddenAnswers(made);
  idleWorkflow(made);
  put(made, 'helium-high.json', { track: 'swarm', candidate: 'helium:high', model: 'gemini-helium-high', time_s: 120, answers: key, error: null });
  put(made, 'neon-high.json', { track: 'swarm', candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 150, answers: { ...key, 'doc-1': flip(key['doc-1']) }, error: null });
  assert.equal(ingest(env, made).decisions[0].outcome, 'supported');
  return { ...env, repo, remote, ghLog, spawnEnv, git };
}

posixTest('A6: an open PR from a fork with a matching bench branch is never reused', (t) => {
  const w = world(t, [{ headRefName: 'bench/agy-mac-20261219-fork123', title: 'bench(agy-mac): doc_judgment neon:high→helium:high', url: 'https://example.invalid/pr/fork', isCrossRepository: true }]);
  const result = publish({ ...w.common, repo: w.repo, env: w.spawnEnv, push: true, now: NOW + 5000 });
  assert.equal(result.status, 'pr');
  assert.notEqual(result.branch, 'bench/agy-mac-20261219-fork123');
  assert.equal(result.reuse, null);
  assert.match(readFileSync(w.ghLog, 'utf8'), /pr list .*--json headRefName,title,url,isCrossRepository/);
});

posixTest('A6: publish refuses a forged case-name record and commits nothing', (t) => {
  const w = world(t, []);
  const items = pendingItems(w);
  items[0].records[0].level = KOREAN_CASE.slice('neon:'.length);
  items[0].new = KOREAN_CASE;
  writeState(w.home, 'pending.json', { items });
  const result = publish({ ...w.common, repo: w.repo, env: w.spawnEnv, now: NOW + 5000 });
  assert.equal(result.status, 'refused');
  assert.match(result.leaks.join('\n'), /형식에 맞지 않는 값/);
  assert.equal(w.git(w.repo, 'branch', '--list', 'bench/*'), '');
});

// ---- A11: schedule policy without `schedule` ----

test('A11: {"bench":{"apply_policy":{"mode":"schedule"}}} with a pending item: lazyel version still works', async (t) => {
  const env = setup(t, { bench: { apply_policy: { mode: 'schedule' } } });
  assert.equal(env.config.ok, true);
  const shipped = JSON.parse(readFileSync(join(ROOT, 'config', 'bench-scores.json'), 'utf8')).loop.apply_policy.schedule;
  assert.deepEqual(env.bench.loop.apply_policy, { mode: 'schedule', schedule: shipped }, 'the shipped schedule survives');
  writeState(env.home, 'pending.json', { items: [{ id: 'st-20261219-0900-abcd:coding', at: '2026-12-19T09:00:00Z', pack: 'st-20261219-0900-abcd', kind: 'coding', env: 'agy-mac', type: 'measure', old: 'helium:high', new: 'helium:high', n: 0, outcome: 'kept', records: [] }] });
  // The reviewer's repro, as a real process with a throwaway HOME and LAZYEL_HOME.
  const run = spawnSync(process.execPath, [join(ROOT, 'bin', 'lazyel'), 'version'], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: env.box.dir, LAZYEL_HOME: env.home } });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /^\d+\.\d+\.\d+/m);
  assert.doesNotMatch(run.stdout + run.stderr, /TypeError/);
  // A scheduling failure of any other kind is a warning on stderr, never a broken command.
  writeState(env.home, 'pending.json', { items: [null] });
  const out = [];
  const err = [];
  const code = await main(['version'], { env: { LAZYEL_HOME: env.home, HOME: env.box.dir }, stdout: { write: (text) => out.push(text) }, stderr: { write: (text) => err.push(text) } });
  assert.equal(code, 0);
  assert.match(out.join(''), /^\d+\.\d+\.\d+/m);
  assert.match(err.join(''), /경고: 대기 묶음 예약 적용을 건너뛰었다/);
});
