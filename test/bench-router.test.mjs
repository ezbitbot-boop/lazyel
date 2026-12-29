import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES, sandbox } from '../fixtures/kit.mjs';
import { loadConfig } from '../lib/config.mjs';
import { loadBench, pickTop, rankKind, readLog, readState, writeState } from '../lib/bench-scores.mjs';
import { classifyFile } from '../lib/filekind.mjs';
import { assign, routePlan, renderPlan } from '../lib/bench-route.mjs';
import { assertSynthetic, createPack, ingestPack, submitResult } from '../lib/bench-selftest.mjs';
import { grayPng } from '../lib/bench-synth.mjs';
import {
  addModel, applyPending, autoApply, envDoctor, listResearch, loopStatus, nextApply, observeEnv, openFeedback, recordOutcome,
  refreshModels, removeModel, unmeasured,
} from '../lib/bench-loop.mjs';
import { main } from '../lib/cli.mjs';

const NOW = Date.parse('2026-12-21T00:30:00Z');
const ENV = { LAZYEL_ENV: 'agy-mac' };
const ALL = () => true;

function setup(t, userConfig = null) {
  const box = sandbox(t, userConfig ? { userConfig } : {});
  const config = loadConfig({ home: box.home });
  assert.equal(config.ok, true, config.problems?.join('; '));
  const bench = loadBench({ home: box.home, config });
  assert.deepEqual(bench.problems, []);
  return { box, config, bench, home: box.home, common: { bench, config, home: box.home } };
}

const wav = () => {
  const b = Buffer.alloc(64);
  b.write('RIFF', 0); b.writeUInt32LE(56, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  return b;
};
const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.from('JFIF\0'), Buffer.alloc(64)]);

// A small made-up "extracted E01" folder; no case material.
function extracted(dir) {
  const root = join(dir, 'export');
  for (const sub of ['audio', 'photos', 'docs', 'logs', 'chats', 'disk']) mkdirSync(join(root, sub), { recursive: true });
  writeFileSync(join(root, 'audio', '홍길동_통화.wav'), wav());
  writeFileSync(join(root, 'photos', 'IMG_0001.jpg'), jpeg());
  writeFileSync(join(root, 'photos', 'IMG_0002.png'), grayPng(2, 2, Buffer.alloc(4, 200)));
  writeFileSync(join(root, 'photos', 'notes.txt'), jpeg());
  writeFileSync(join(root, 'docs', 'contract.pdf'), '%PDF-1.7\n1 0 obj <</Type /Font>> endobj\n');
  writeFileSync(join(root, 'docs', 'scan.pdf'), '%PDF-1.4\n1 0 obj <</Subtype /Image>> endobj\n');
  writeFileSync(join(root, 'logs', 'events.csv'), 'time,user,action\n1,a,login\n2,b,logout\n3,c,login\n');
  writeFileSync(join(root, 'chats', 'KakaoTalk.txt'), 'A 님과 카카오톡 대화\n저장한 날짜 : 2026-12-01\n[A] [오후 3:15] 안녕\n');
  writeFileSync(join(root, 'disk', 'image.E01'), Buffer.concat([Buffer.from('EVF\x09\x0d\x0a\xff\x00', 'latin1'), Buffer.alloc(32)]));
  return root;
}

const route = (env, input, task = '') => routePlan({ ...env.common, input, task, env: ENV, now: NOW });
const kinds = (plan) => Object.fromEntries(plan.subtasks.map((task) => [task.kind, task]));

test('magic headers beat extensions: a JPEG named .txt is an image and is reported as disguised', (t) => {
  const { box } = setup(t);
  const root = extracted(box.dir);
  const disguised = classifyFile(join(root, 'photos', 'notes.txt'));
  assert.deepEqual([disguised.fileKind, disguised.magic, disguised.extKind, disguised.disguised], ['image', 'jpeg', 'document', true]);
  assert.equal(classifyFile(join(root, 'photos', 'IMG_0001.jpg')).disguised, false);
  assert.equal(classifyFile(join(root, 'audio', '홍길동_통화.wav')).fileKind, 'audio');
  assert.equal(classifyFile(join(root, 'docs', 'contract.pdf')).fileKind, 'document');
  assert.equal(classifyFile(join(root, 'docs', 'scan.pdf')).fileKind, 'scanned_doc');
  assert.equal(classifyFile(join(root, 'logs', 'events.csv')).fileKind, 'data');
  assert.equal(classifyFile(join(root, 'chats', 'KakaoTalk.txt')).fileKind, 'chat_export');
  assert.equal(classifyFile(join(root, 'disk', 'image.E01')).fileKind, 'disk_image');
  writeFileSync(join(box.dir, 'mz.txt'), 'MZ is a plain text note');
  assert.equal(classifyFile(join(box.dir, 'mz.txt')).fileKind, 'document');
  writeFileSync(join(box.dir, 'Screenshot 1.png'), grayPng(1, 1, Buffer.alloc(1)));
  assert.equal(classifyFile(join(box.dir, 'Screenshot 1.png')).fileKind, 'screenshot');
});

test('audio-only WebM reaches transcription; a later video track keeps a recording in video', (t) => {
  const env = setup(t);
  const root = env.box.workspace;
  // EBML header, streaming Segment, Tracks, TrackEntry/TrackType (audio=2, video=1).
  const webm = (tracks) => Buffer.from(`1a45dfa3801853806701ffffffffffffff1654ae6b${tracks}`, 'hex');
  writeFileSync(join(root, 'note.webm'), webm('85ae83838102'));
  writeFileSync(join(root, 'movie.webm'), webm('8aae83838102ae83838101'));
  writeFileSync(join(root, 'partial.webm'), webm('8aae83838102ae'));
  const plan = route(env, root, 'audio only');
  assert.deepEqual(kinds(plan).stt.files, ['note.webm']);
  assert.equal(plan.files.find((f) => f.path === 'note.webm').disguised, false);
  assert.deepEqual(plan.excluded.map((f) => f.fileKind), ['video', 'video']);
});

test('Ogg video can start after the audio identification page, not inside audio metadata', (t) => {
  const env = setup(t);
  const root = env.box.workspace;
  const page = (payload, flags = 2) => {
    const header = Buffer.alloc(28);
    header.write('OggS');
    header[5] = flags;
    header[26] = 1;
    header[27] = payload.length;
    return Buffer.concat([header, Buffer.from(payload, 'latin1')]);
  };
  const audio = page('OpusHead');
  writeFileSync(join(root, 'movie.ogv'), Buffer.concat([audio, page('OVP80\x01')]));
  writeFileSync(join(root, 'clip.ogg'), page('\x80theora'));
  writeFileSync(join(root, 'note.ogg'), Buffer.concat([audio, page('OpusTags OVP80\x01', 0)]));
  const plan = route(env, root);
  assert.deepEqual(kinds(plan).video_content.files.sort(), ['clip.ogg', 'movie.ogv']);
  assert.deepEqual(kinds(plan).stt.files, ['note.ogg']);
  assert.ok(plan.files.every((f) => !f.disguised));
});

test('route reads inputs read-only, hashes them, skips links and disk images, and changes nothing', (t) => {
  const env = setup(t);
  const root = extracted(env.box.dir);
  symlinkSync('/etc', join(root, 'outside'));
  const before = statSync(join(root, 'photos', 'notes.txt')).mtimeMs;
  const plan = route(env, root);
  assert.equal(statSync(join(root, 'photos', 'notes.txt')).mtimeMs, before);
  assert.equal(plan.files.length, 9);
  assert.ok(plan.files.every((entry) => /^[0-9a-f]{64}$/.test(entry.sha256)));
  assert.deepEqual(plan.links, ['outside']);
  assert.deepEqual(plan.excluded.map((entry) => [entry.path, entry.reason]), [['disk/image.E01', 'disk_image']]);
  const byKind = kinds(plan);
  assert.equal(byKind.stt.assignment.label, 'neon:high');
  assert.equal(byKind.image_content.assignment.label, 'helium:high');
  assert.ok(byKind.image_content.files.includes('photos/notes.txt'));
  assert.equal(byKind.ocr.assignment.label, 'carbon:medium');
  assert.equal(byKind.ocr.delegate.tier, null);
  assert.equal(byKind.log_aggregate.assignment.basis, 'owner');
  assert.ok(existsSync(join(env.home, 'bench', 'plans', `${plan.id}.json`)));
  const text = renderPlan(env.bench, env.config, plan);
  assert.match(text, /확장자 위장 1개: photos\/notes\.txt/);
  assert.match(text, /디스크 이미지\(E01 등\): 순수 Node로 열지 않는다/);
});

test('a wildcard task still excludes archives and disk images from assignments', (t) => {
  const env = setup(t);
  const root = extracted(env.box.dir);
  writeFileSync(join(root, 'bundle.zip'), 'PK\x03\x04');
  const plan = route(env, root, '파일 분류해줘');
  const files = kinds(plan).mechanical.files;
  assert.ok(files.includes('docs/contract.pdf'));
  assert.deepEqual(plan.excluded.map(e => [e.path, e.reason]), [['bundle.zip', 'archive'], ['disk/image.E01', 'disk_image']]);
  assert.ok(!files.includes('bundle.zip') && !files.includes('disk/image.E01'));
});

test('an explicit task kind beats the file kind, and a named file kind narrows it', (t) => {
  const env = setup(t);
  const root = extracted(env.box.dir);
  const plan = route(env, root, '사진들 진위 확인하고 보고서 써줘');
  const byKind = kinds(plan);
  assert.deepEqual(Object.keys(byKind).sort(), ['authenticity', 'report_conclusion']);
  assert.deepEqual(byKind.authenticity.files.sort(), ['photos/IMG_0001.jpg', 'photos/IMG_0002.png', 'photos/notes.txt']);
  assert.equal(byKind.authenticity.assignment.label, 'carbon:medium');
  assert.equal(byKind.report_conclusion.assignment.basis, 'gate');
  assert.deepEqual(byKind.report_conclusion.files, []);
  assert.ok(plan.excluded.some((entry) => entry.path === 'audio/홍길동_통화.wav' && entry.reason === 'unrelated'));
});

test('a tie within the margin goes to the faster candidate', (t) => {
  const env = setup(t);
  const row = (name, norm, time_s) => ({ label: name, model: name.split(':')[0], level: name.split(':')[1], norm, record: { time_s } });
  const timed = pickTop(env.bench, [row('neon:high', 1, 1080), row('helium:high', 0.995, 840), row('carbon:medium', 0.9, 100)], 0.01);
  assert.equal(timed.pick.label, 'helium:high');
  assert.equal(timed.by, 'time');
  assert.equal(pickTop(env.bench, [row('neon:high', 1, 1080), row('helium:high', 0.95, 840)], 0.01).pick.label, 'neon:high');
  const image = rankKind(env.bench, env.home, 'image_content', { env: 'agy-mac' });
  assert.deepEqual([image.pick.label, image.by], ['helium:high', 'speed-prior']);
  const coding = rankKind(env.bench, env.home, 'coding', { env: 'agy-mac' });
  assert.deepEqual([coding.pick.label, coding.by, coding.fallback], ['helium:high', 'time', false]);
});

test('without scores for this env the pick falls back to all envs and says so', (t) => {
  const env = setup(t);
  assert.equal(rankKind(env.bench, env.home, 'coding', { env: 'agy-win' }).basis, 'all-env');
  const picked = assign(env.bench, env.config, env.home, 'coding', { env: 'agy-win' });
  assert.equal(picked.fallback, 'all-env');
  const plan = routePlan({ ...env.common, input: extracted(env.box.dir), env: { LAZYEL_ENV: 'agy-win' }, now: NOW });
  assert.match(renderPlan(env.bench, env.config, plan), /이 env 점수 없음 → 전체 점수로 폴백/);
});

test('ignored models in an old local catalog cannot supply a pinned route or a selftest command', (t) => {
  const { box, home, bench, config, common } = setup(t);
  const added = Object.fromEntries(['argon', 'hydrogen'].map(model => [model, {
    slug: `gemini-4-${model}-{level}`, levels: ['high'], defaultLevel: 'high',
  }]));
  writeState(home, 'models.json', { added, removed: [] });
  const env = 'old-host';
  const records = ['argon', 'carbon'].map((model, i) => ({
    kind: 'coding', model, level: 'high', env, score: 10 - i, max: 10, at: '2026-12-10',
  }));
  writeState(home, 'scores.json', { records });
  writeState(home, 'active.json', { picks: { [`coding@${env}`]: { model: 'argon', level: 'high', label: 'argon:high' } } });
  const picked = assign(bench, config, home, 'coding', { env });
  const pack = createPack({ ...common, kinds: ['doc_judgment'], out: join(box.dir, 'pack'), now: NOW,
    env: ENV, exists: ALL, swarmCandidates: ['argon:high', 'hydrogen:high', 'carbon:high'] });
  const slugs = pack.pastes.filter(name => name.startsWith('PASTE-swarm-'))
    .flatMap(name => readFileSync(join(pack.packDir, name), 'utf8').match(/gemini-4-[a-z]+-high/g) ?? []);
  assert.deepEqual([picked.label, [...new Set(slugs)]], ['carbon:high', ['gemini-4-carbon-high']]);
});

// The workflow seat is not run in these tests; it reports so, because a pack is graded once,
// after every seat has reported.
function solvedPack(env, kinds, { now = NOW, swarm = ['helium:high', 'neon:high'], data = null } = {}) {
  const made = { ...createPack({ ...env.common, kinds, out: join(env.box.dir, `pack-${now}`), now, env: ENV, exists: ALL, swarmCandidates: swarm, data }), common: env.common };
  submit(made, 'workflow.json', { track: 'workflow', error: '돌리지 않음' }, 'workflow');
  return made;
}
const answersOf = (made) => JSON.parse(readFileSync(join(made.hidden, 'answers.json'), 'utf8'));
// R3-2: a seat's result reaches the pack through `bench submit`, which adds the seat's nonce.
function submit(made, file, body, seat) {
  const draft = join(made.packDir, 'results', 'drafts', file);
  writeFileSync(draft, JSON.stringify({ pack: made.id, ...body }));
  return submitResult({ ...made.common, target: made.id, seat, file: draft });
}
const put = (made, file, body) => submit(made, file, { track: 'swarm', error: null, ...body }, body.candidate);
const flip = (answer) => (answer === 'T' ? 'F' : 'T');

test('gate kinds are never auto-moved: a supported result becomes an owner proposal only', (t) => {
  const env = setup(t);
  const data = join(env.box.dir, 'verdict-synth');
  mkdirSync(data);
  writeFileSync(join(data, 'SYNTHETIC'), '');
  const items = Array.from({ length: 6 }, (_, index) => ({ id: `v${index}`, kind: 'verdict', prompt: `주장 ${index}: 1+1=2. 참이면 T`, answerType: 'tfu' }));
  writeFileSync(join(data, 'items.json'), JSON.stringify({ items }));
  writeFileSync(join(data, 'answers.json'), JSON.stringify(Object.fromEntries(items.map((item) => [item.id, 'T']))));
  const made = solvedPack(env, ['verdict'], { data });
  const answers = answersOf(made);
  put(made, 'helium-high.json', { candidate: 'helium:high', model: 'gemini-helium-high', time_s: 10, answers });
  put(made, 'neon-high.json', { candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 20, answers: { ...answers, 'd1-v0': 'F', 'd2-v1': 'F' } });
  const result = ingestPack({ ...env.common, target: made.id, now: NOW + 1 });
  assert.equal(result.decisions[0].outcome, 'needs-owner');
  assert.deepEqual(readLog(env.home, 'proposals.jsonl').map((p) => [p.kind, p.old, p.new]), [['verdict', 'neon:high', 'helium:high']]);
  assert.equal(readState(env.home, 'pending.json', { items: [] }).items.filter((item) => item.type === 'change').length, 0);
  applyPending({ ...env.common, release: true, now: NOW + 2 });
  assert.equal(assign(env.bench, env.config, env.home, 'verdict', { env: 'agy-mac' }).label, 'neon:high');
});

test('a lead of 50/50 over 49/50 is exactly the 0.02 margin and queues no change', (t) => {
  const env = setup(t);
  env.bench.loop.itemsPerKind.doc_fact = 50;
  writeState(env.home, 'selftest-state.json', { days: {}, levels: { doc_fact: 3 } });
  const made = solvedPack(env, ['doc_judgment']);
  const answers = answersOf(made);
  assert.equal(Object.keys(answers).length, 50);
  put(made, 'neon-high.json', { candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 500, answers: { ...answers, 'doc-1': flip(answers['doc-1']) } });
  put(made, 'helium-high.json', { candidate: 'helium:high', model: 'gemini-helium-high', time_s: 100, answers });
  const [decision] = ingestPack({ ...env.common, target: made.id, now: NOW + 1 }).decisions;
  assert.equal(decision.by, 'time');
  assert.equal(decision.outcome, 'within-margin');
  assert.deepEqual(readState(env.home, 'pending.json', { items: [] }).items.map(item => item.type), ['measure']);
});

test('a challenger within the margin does not move the assignment; beyond it the change waits in pending', (t) => {
  const env = setup(t);
  const made = solvedPack(env, ['doc_judgment']);
  const answers = answersOf(made);
  put(made, 'neon-high.json', { candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 500, answers });
  put(made, 'helium-high.json', { candidate: 'helium:high', model: 'gemini-helium-high', time_s: 100, answers });
  const tie = ingestPack({ ...env.common, target: made.id, now: NOW + 1 });
  assert.equal(tie.decisions[0].challenger, 'helium:high');
  assert.equal(tie.decisions[0].outcome, 'within-margin');
  applyPending({ ...env.common, release: true, now: NOW + 2 });
  assert.equal(assign(env.bench, env.config, env.home, 'doc_judgment', { env: 'agy-mac' }).label, 'neon:high');

  const next = solvedPack(env, ['doc_judgment'], { now: NOW + 3 });
  const key = answersOf(next);
  put(next, 'neon-high.json', { candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 500, answers: { ...key, 'doc-1': flip(key['doc-1']) } });
  put(next, 'helium-high.json', { candidate: 'helium:high', model: 'gemini-helium-high', time_s: 100, answers: key });
  assert.equal(ingestPack({ ...env.common, target: next.id, now: NOW + 4 }).decisions[0].outcome, 'supported');
  assert.equal(assign(env.bench, env.config, env.home, 'doc_judgment', { env: 'agy-mac' }).label, 'neon:high', 'pending does not touch the active table');
  assert.equal(applyPending({ ...env.common, now: NOW + 5 }).status, 'waiting', 'next_release applies only on release');
  const applied = applyPending({ ...env.common, release: true, now: NOW + 6 });
  assert.deepEqual(applied.changes.map((c) => [c.kind, c.old, c.new]), [['doc_judgment', 'neon:high', 'helium:high']]);
  assert.equal(assign(env.bench, env.config, env.home, 'doc_judgment', { env: 'agy-mac' }).label, 'helium:high');
});

test('feedback opens a research task, flags the kind for re-test, and a pack reproduces it first', (t) => {
  const env = setup(t);
  const plan = route(env, extracted(env.box.dir), '문서 사실 판정');
  const subtask = plan.subtasks.find((task) => task.kind === 'doc_judgment');
  const task = openFeedback({ ...env.common, ref: subtask.id, note: '계약 날짜 계산을 틀렸다', now: NOW });
  assert.equal(task.status, 'open');
  assert.equal(task.assigned, 'neon:high');
  assert.deepEqual(readState(env.home, 'retest.json', { kinds: {} }).kinds.doc_judgment.reasons.map((r) => r.type), ['feedback']);
  assert.match(renderPlan(env.bench, env.config, route(env, extracted(join(env.box.dir, 'again')), '문서 사실 판정')), /다시 재기 대기: feedback/);
  const made = solvedPack(env, ['doc_judgment'], { now: NOW + 1 });
  assert.deepEqual(made.research, [task.id]);
  const answers = answersOf(made);
  assert.ok(Object.keys(answers).some((id) => id.startsWith('r1-')));
  // Reproduced: the assigned model fails the replica items; another candidate solves them.
  const neon = Object.fromEntries(Object.entries(answers).map(([id, answer]) => [id, id.startsWith('r1-') ? flip(answer) : answer]));
  put(made, 'neon-high.json', { candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 300, answers: neon });
  put(made, 'helium-high.json', { candidate: 'helium:high', model: 'gemini-helium-high', time_s: 200, answers });
  const result = ingestPack({ ...env.common, target: made.id, now: NOW + 2 });
  assert.equal(result.decisions[0].outcome, 'supported');
  const settled = listResearch(env.home)[0];
  assert.deepEqual(settled.history.map((step) => step.status), ['open', 'open', 'reproduced', 'classified', 'experimenting', 'supported']);
  assert.equal(settled.category, 'routing-model');
  assert.match(settled.hypothesis.premiseWarning, /전제가 틀렸을 수 있음/);
  assert.ok(settled.result.diff > 0.02);
  assert.equal(readState(env.home, 'retest.json', { kinds: {} }).kinds.doc_judgment, undefined);
});

test('feedback that does not reproduce changes nothing and asks the owner', (t) => {
  const env = setup(t);
  const plan = route(env, extracted(env.box.dir), '문서 사실 판정');
  openFeedback({ ...env.common, ref: plan.subtasks[0].id, note: '날짜를 틀렸다', now: NOW });
  const made = solvedPack(env, ['doc_judgment'], { now: NOW + 1 });
  const answers = answersOf(made);
  put(made, 'neon-high.json', { candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 300, answers: { ...answers, 'doc-2': flip(answers['doc-2']) } });
  put(made, 'helium-high.json', { candidate: 'helium:high', model: 'gemini-helium-high', time_s: 200, answers });
  const result = ingestPack({ ...env.common, target: made.id, now: NOW + 2 });
  assert.equal(result.decisions[0].outcome, 'not-reproduced');
  const task = listResearch(env.home)[0];
  assert.equal(task.status, 'not-reproduced');
  assert.match(task.question, /재현되기 전에는 배정을 바꾸지 않습니다/);
  assert.equal(readState(env.home, 'pending.json', { items: [] }).items.filter((item) => item.type === 'change').length, 0);
  applyPending({ ...env.common, release: true, now: NOW + 3 });
  assert.equal(assign(env.bench, env.config, env.home, 'doc_judgment', { env: 'agy-mac' }).label, 'neon:high');
});

test('a failed integrity audit applies nothing and sends the feedback task to the owner', (t) => {
  const env = setup(t);
  const plan = route(env, extracted(env.box.dir), '문서 사실 판정');
  openFeedback({ ...env.common, ref: plan.subtasks[0].id, note: '틀렸다', now: NOW });
  const made = solvedPack(env, ['doc_judgment'], { now: NOW + 1 });
  const answers = answersOf(made);
  const short = { ...answers };
  delete short['doc-4'];
  // A short, too-fast result is refused at submit with the audit's findings.
  assert.throws(() => put(made, 'helium-high.json', { candidate: 'helium:high', model: 'gemini-helium-high', time_s: 1, answers: short }), /time_s\) 1이 말이 안 된다.*답하지 않은 문항 1개/);
  put(made, 'helium-high.json', { candidate: 'helium:high', model: 'gemini-helium-high', time_s: 60, answers });
  put(made, 'neon-high.json', { candidate: 'neon:high', answers: {}, error: '돌리지 않음' });
  // The audit still fails the pack on what changed in the pack itself: an edited TASK.md.
  writeFileSync(join(made.packDir, 'TASK.md'), `${readFileSync(join(made.packDir, 'TASK.md'), 'utf8')}\n힌트: doc-1 = T\n`);
  assert.equal(ingestPack({ ...env.common, target: made.id, now: NOW + 2 }).status, 'audit-fail');
  const task = listResearch(env.home)[0];
  assert.equal(task.status, 'needs-owner');
  assert.equal(task.history.at(-1).why, 'integrity-audit-failed');
  assert.deepEqual(readState(env.home, 'pending.json', { items: [] }).items, []);
});

test('self-tests refuse a folder that route has read as case input', (t) => {
  const env = setup(t);
  const root = extracted(join(env.box.dir, 'plain'));
  writeFileSync(join(root, 'SYNTHETIC'), '');
  rmEvidenceImage(root);
  route(env, root);
  assert.throws(() => assertSynthetic(root, env.home), /배정 미리보기\(rt-/);
});
function rmEvidenceImage(root) { writeFileSync(join(root, 'disk', 'image.E01'), 'plain'); }

test('a new element model is registered unmeasured and never assigned until measured', (t) => {
  const env = setup(t);
  assert.deepEqual(addModel({ ...env.common, raw: 'Gemini Lithium', now: NOW }).status, 'added');
  assert.equal(addModel({ ...env.common, raw: 'gemini-3.8-flash' }).status, 'not-element');
  assert.equal(addModel({ ...env.common, raw: 'gemini-4-hydrogen-high' }).status, 'ignored');
  assert.deepEqual(unmeasured(env.bench, env.home).filter((name) => name.startsWith('lithium')), ['lithium:medium', 'lithium:high', 'lithium:xhigh']);
  for (const kind of Object.keys(env.bench.kinds)) assert.notEqual(assign(env.bench, env.config, env.home, kind, { env: 'agy-mac' }).model, 'lithium', kind);
  const feed = JSON.parse(readFileSync(join(FIXTURES, 'bench', 'releases.json'), 'utf8'));
  feed.releases.unshift({ product: 'models', version: 'gemini-beryllium', date: '2027-01-10', description: 'Gemini Beryllium', isModelLaunch: true });
  const found = refreshModels({ ...env.common, feed, now: NOW });
  assert.deepEqual(found.filter((entry) => entry.status === 'added').map((entry) => entry.element), ['beryllium']);
  assert.ok(loopStatus({ ...env.common, env: ENV }).unmeasured.includes('beryllium:high'));
});

test('removing the top model falls back to the next measured one and logs it', (t) => {
  const env = setup(t);
  assert.equal(assign(env.bench, env.config, env.home, 'ocr', { env: 'agy-mac' }).label, 'carbon:medium');
  const result = removeModel({ ...env.common, name: 'carbon', now: NOW });
  const ocr = result.changes.find((change) => change.kind === 'ocr');
  // Neon medium and Helium high tie at 99.8 within the OCR margin; Helium is faster.
  assert.deepEqual([ocr.old, ocr.new, ocr.reason], ['carbon:medium', 'helium:high', 'model-removed']);
  assert.equal(assign(env.bench, env.config, env.home, 'ocr', { env: 'agy-mac' }).label, 'helium:high');
  assert.ok(readLog(env.home, 'changes.jsonl').some((change) => change.kind === 'authenticity' && change.old === 'carbon:medium'));
});

test('a real-use failure rate over the limit flags the kind for re-test', (t) => {
  const env = setup(t);
  const plan = route(env, extracted(env.box.dir));
  const subtask = plan.subtasks.find((task) => task.kind === 'stt');
  let last;
  for (const ok of [true, false, false, true, false]) last = recordOutcome({ bench: env.bench, home: env.home, plan, subtask, ok, now: NOW });
  assert.equal(last.n, 5);
  assert.equal(last.flagged, true);
  assert.deepEqual(readState(env.home, 'retest.json', { kinds: {} }).kinds.stt.reasons.map((r) => r.type), ['usage']);
});

test('a host edition change flags re-tests, keeps older scores as fallback, and the doctor warns', (t) => {
  const env = setup(t);
  const app = join(env.box.dir, 'Antigravity.app', 'Contents');
  mkdirSync(app, { recursive: true });
  const plist = (version) => writeFileSync(join(app, 'Info.plist'), `<plist><dict><key>CFBundleShortVersionString</key>\n<string>${version}</string></dict></plist>`);
  env.bench.loop.env.appFiles.test = [join(env.box.dir, 'Antigravity*.app', 'Contents', 'Info.plist')];
  const options = { platform: 'test', env: ENV, exists: ALL };
  plist('2.42.0');
  assert.equal(observeEnv(env.bench, env.home, { ...options, now: NOW }).first, true);
  assert.equal(envDoctor(env.bench, env.home, options).level, 'PASS');
  plist('2.43.0');
  assert.match(envDoctor(env.bench, env.home, options).message, /안티 판 바뀜: 2\.42\.0→2\.43\.0, 다시 잴 종류 \d+개/);
  const seen = observeEnv(env.bench, env.home, { ...options, now: NOW + 1000 });
  assert.equal(seen.changed, true);
  const retest = readState(env.home, 'retest.json', { kinds: {} }).kinds;
  assert.ok(retest.coding.reasons.some((reason) => reason.type === 'env-changed'));
  assert.equal(retest.report_conclusion, undefined, 'gate kinds are not re-measured automatically');
  assert.equal(rankKind(env.bench, env.home, 'coding', { env: 'agy-mac', editionSince: readState(env.home, 'env.json', {}).editionSince }).basis, 'previous-edition');
  assert.equal(envDoctor(env.bench, env.home, options).level, 'WARN');
});

test('apply policy: schedule applies after its time on the first command, never before', (t) => {
  const env = setup(t, { bench: { apply_policy: { mode: 'schedule', schedule: { weekday: 1, hour: 10, minute: 0 } } } });
  const made = solvedPack(env, ['doc_judgment']);
  const key = answersOf(made);
  put(made, 'neon-high.json', { candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 500, answers: { ...key, 'doc-1': flip(key['doc-1']) } });
  put(made, 'helium-high.json', { candidate: 'helium:high', model: 'gemini-helium-high', time_s: 100, answers: key });
  const sunday = new Date(2026, 11, 20, 12, 0).getTime();
  ingestPack({ ...env.common, target: made.id, now: sunday });
  const monday9 = new Date(2026, 11, 21, 9, 0).getTime();
  const monday11 = new Date(2026, 11, 21, 11, 0).getTime();
  assert.equal(nextApply(env.bench, env.home, monday9).due, false);
  assert.equal(new Date(nextApply(env.bench, env.home, monday9).at).getHours(), 10);
  assert.equal(autoApply({ ...env.common, now: monday9 }), null);
  assert.equal(assign(env.bench, env.config, env.home, 'doc_judgment', { env: 'agy-mac' }).label, 'neon:high');
  assert.equal(autoApply({ ...env.common, now: monday11 }).status, 'applied');
  assert.equal(assign(env.bench, env.config, env.home, 'doc_judgment', { env: 'agy-mac' }).label, 'helium:high');
  assert.equal(readLog(env.home, 'applies.jsonl')[0].policy, 'schedule');
});

test('conflicting pending changes for one kind keep the larger sample', (t) => {
  const env = setup(t);
  const item = (id, n, model, at) => ({ id, at, pack: id, kind: 'coding', env: 'agy-mac', type: 'change', old: 'helium:high', new: `${model}:high`, oldNorm: 0.8, newNorm: 0.9, margin: 0.01, n, outcome: 'supported', records: [] });
  writeState(env.home, 'pending.json', { items: [item('a', 40, 'neon', '2026-12-20T00:00:00Z'), item('b', 10, 'helium', '2026-12-20T01:00:00Z')] });
  const applied = applyPending({ ...env.common, release: true, now: NOW });
  assert.deepEqual(applied.conflicts.map((c) => [c.kept, c.rule]), [['a', 'larger-n']]);
  assert.equal(assign(env.bench, env.config, env.home, 'coding', { env: 'agy-mac' }).label, 'neon:high');
});

test('CLI: route, feedback --list, loop status and route --history speak Korean and exit 0', async (t) => {
  const env = setup(t);
  const root = extracted(env.box.dir);
  let out = '';
  const run = async (args) => {
    out = '';
    const code = await main(args, { cwd: env.box.workspace, env: { ...process.env, ...ENV, LAZYEL_HOME: env.home, LAZYEL_ADDONS_DIR: join(env.box.dir, 'none'), LAZYEL_CHECK: '' }, stdout: { isTTY: false, write: (chunk) => { out += chunk; return true; } } });
    return code;
  };
  assert.equal(await run(['route', root, '--task', '사진 분석']), 0);
  assert.match(out, /image_content \(이미지 내용; 이미지 3개\) → Helium high/);
  const sub = /\[(rt-[\w-]+-s1)\]/.exec(out)[1];
  assert.equal(await run(['feedback', sub, '사진 속 글자를 놓쳤다']), 0);
  assert.match(out, /피드백 과제 fb-/);
  assert.equal(await run(['feedback', '--list']), 0);
  // No synthetic generator for image content yet: the task goes to the owner instead of guessing.
  assert.match(out, /\[needs-owner\] image_content[\s\S]*주인께: image_content에는 합성 재현 문항 생성기가 아직 없어/);
  assert.equal(await run(['loop', 'status']), 0);
  assert.match(out, /다시 재기 대기: image_content\(feedback\)/);
  assert.equal(await run(['route', '--history']), 0);
  assert.match(out, /대기 묶음: 0개 — 적용 정책 next_release/);
  assert.equal(await run(['models', 'add', 'gemini-lithium-high']), 0);
  assert.match(out, /lithium 등록/);
});

test('the sample for a supported change is the shared questions, regardless of seat count', t => {
  const env = setup(t);
  const made = solvedPack(env, ['doc_judgment']);
  const key = answersOf(made);
  put(made, 'neon-high.json', { candidate:'neon:high', model:'gemini-4-neon-high', time_s:30, answers:{ ...key, 'doc-1':flip(key['doc-1']) } });
  put(made, 'helium-high.json', { candidate:'helium:high', model:'gemini-helium-high', time_s:20, answers:key });
  ingestPack({ ...env.common, target:made.id, now:NOW + 1 });
  const [item] = readState(env.home, 'pending.json').items;
  assert.equal(item.type, 'change');
  assert.equal(item.records.length, 2);
  assert.equal(item.n, Object.keys(key).length);
});

test('direct link and FIFO inputs are never opened or assigned', { skip: process.platform === 'win32' }, async t => {
  const env = setup(t);
  const alias = join(env.box.dir, 'alias.txt'), fifo = join(env.box.dir, 'inbox');
  writeFileSync(join(env.box.dir, 'target.txt'), 'hello');
  symlinkSync('target.txt', alias);
  const link = route(env, alias);
  assert.deepEqual(link.links, ['alias.txt']);
  assert.deepEqual(link.files, []);
  assert.deepEqual(link.subtasks, []);
  const { spawnSync } = await import('node:child_process');
  assert.equal(spawnSync('mkfifo', [fifo]).status, 0);
  const result = spawnSync(process.execPath, ['bin/lazyel', 'route', fifo, '--json'], {
    env: { ...process.env, LAZYEL_HOME: env.home }, timeout: 10000, encoding: 'utf8',
  });
  assert.equal(result.status, 4, result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.incomplete, true);
  assert.deepEqual(plan.errors, [{ path: 'inbox', code: 'NOT_REGULAR_FILE' }]);
  assert.deepEqual(plan.files, []);
});

test('unreadable files and folders leave siblings in a saved partial route', {
  skip: process.platform === 'win32' || process.getuid?.() === 0,
}, t => {
  const env = setup(t), root = join(env.box.dir, 'sample');
  mkdirSync(root);
  writeFileSync(join(root, 'ok.txt'), 'hello');
  writeFileSync(join(root, 'bad.txt'), 'hello', { mode: 0 });
  mkdirSync(join(root, 'bad'), 0);
  try {
    const plan = route(env, root);
    assert.deepEqual(plan.files.map(f => f.path), ['ok.txt']);
    assert.deepEqual(plan.subtasks[0].files, ['ok.txt']);
    assert.equal(plan.incomplete, true);
    assert.deepEqual(plan.errors.map(e => e.path).sort(), ['bad', 'bad.txt']);
    assert.match(renderPlan(env.bench, env.config, plan), /불완전한 배정/);
    assert.deepEqual(readState(env.home, join('plans', plan.id + '.json')).errors, plan.errors);
  } finally { chmodSync(join(root, 'bad'), 0o700); }
});

test('a report does not take inputs away from explicit file classification', t => {
  const env = setup(t);
  const root = extracted(env.box.dir);
  const plain = kinds(route(env, root, '파일 분류해줘'));
  const both = kinds(route(env, root, '파일 분류해줘 그리고 보고서 써줘'));
  assert.ok(plain.mechanical.files.length);
  assert.deepEqual(both.mechanical.files, plain.mechanical.files);
  assert.deepEqual(both.report_conclusion.files, []);
});

test('PDF covers both document categories without widening the request to plain text', t => {
  const env = setup(t);
  const root = join(extracted(env.box.dir), 'docs');
  writeFileSync(join(root, 'note.txt'), 'hello');
  writeFileSync(join(root, 'another.txt'), '%PDF-1.7\n1 0 obj <</Type /Font>> endobj\n');
  assert.deepEqual(kinds(route(env, root, 'OCR PDF only')).ocr.files, ['another.txt', 'contract.pdf', 'scan.pdf']);
  for (const task of ['OCR document', 'OCR PDF and document']) {
    assert.deepEqual(kinds(route(env, root, task)).ocr.files, ['another.txt', 'contract.pdf', 'note.txt', 'scan.pdf']);
  }
});
