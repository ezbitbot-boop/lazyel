import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox } from '../fixtures/kit.mjs';
import { loadConfig } from '../lib/config.mjs';
import { loadBench, readState } from '../lib/bench-scores.mjs';
import { assertSynthetic, auditPack, createPack, ingestPack, probeCapabilities, submitResult } from '../lib/bench-selftest.mjs';
import { gradeItem, runHiddenTests } from '../lib/bench-grade.mjs';

const NOW = Date.parse('2026-12-19T09:00:00Z');
const ALL = () => true;

function setup(t) {
  const box = sandbox(t);
  const config = loadConfig({ home: box.home });
  const bench = loadBench({ home: box.home, config });
  assert.deepEqual(bench.problems, []);
  return { box, config, bench };
}

function pack(env, { kinds = ['ocr', 'doc_judgment', 'coding'], exists = ALL, now = NOW, data = null } = {}) {
  const common = { bench: env.bench, config: env.config, home: env.box.home };
  return { ...createPack({ ...common, kinds, data, out: join(env.box.dir, `pack-${now}`), now, env: { LAZYEL_ENV: 'agy-mac' }, exists }), common };
}

const hiddenAnswers = (env, made) => JSON.parse(readFileSync(join(made.hidden, 'answers.json'), 'utf8'));

const SOLUTIONS = {
  parseDuration: 'function parseDuration(text){const t=text.trim();if(!t)return null;const seen=new Set();let total=0;for(const tok of t.split(/\\s+/)){const m=/^(\\d+)([hms])$/.exec(tok);if(!m||seen.has(m[2]))return null;seen.add(m[2]);total+=Number(m[1])*{h:3600,m:60,s:1}[m[2]];}return total;}',
  mergeRanges: 'function mergeRanges(list){const s=list.map(r=>[r[0],r[1]]).sort((a,b)=>a[0]-b[0]);const out=[];for(const r of s){const last=out[out.length-1];if(last&&r[0]<=last[1]+1)last[1]=Math.max(last[1],r[1]);else out.push(r);}return out;}',
  maskPhone: "function maskPhone(text){return text.replace(/(?<!\\d)(01[016789])(-?)(\\d{3,4})(-?)(\\d{4})(?!\\d)/g,(m,a,d1,mid,d2,last)=>d1!==d2?m:a+d1+'*'.repeat(mid.length)+d2+last);}",
};

function solved(answers) {
  return Object.fromEntries(Object.entries(answers).map(([id, answer]) => [id, typeof answer === 'object' ? SOLUTIONS[answer.name] : answer]));
}

// R3-2: a seat's result reaches the pack through `bench submit`, which adds the seat's nonce.
function writeResult(made, name, body) {
  const draft = join(made.packDir, 'results', 'drafts', name);
  writeFileSync(draft, JSON.stringify({ pack: made.id, ...body }));
  return submitResult({ ...made.common, target: made.id, seat: body.track === 'workflow' ? 'workflow' : body.candidate, file: draft });
}

// A pack is graded once, after every seat has reported; seats a test does not run report an error.
function idle(made, ...seats) {
  for (const seat of seats) {
    if (seat === 'workflow') writeResult(made, 'workflow.json', { track: 'workflow', error: '돌리지 않음' });
    else writeResult(made, `${seat.replace(':', '-')}.json`, { track: 'swarm', candidate: seat, answers: {}, error: '돌리지 않음' });
  }
}

test('a pack keeps answers out of everything a model sees and gives complete paste files', (t) => {
  const env = setup(t);
  const made = pack(env);
  const answers = hiddenAnswers(env, made);
  assert.ok(!made.hidden.startsWith(made.packDir));
  assert.ok(existsSync(join(made.packDir, 'SYNTHETIC')));
  assert.deepEqual(made.pastes, ['PASTE-workflow.txt', 'PASTE-swarm-helium-high.txt', 'PASTE-swarm-helium-xhigh.txt', 'PASTE-swarm-neon-high.txt', 'PASTE-swarm-carbon-medium.txt']);
  const visible = ['TASK.md', 'pack.json', 'grade.mjs', ...made.pastes].map((name) => readFileSync(join(made.packDir, name), 'utf8')).join('\n');
  for (const [id, answer] of Object.entries(answers)) if (id.startsWith('ocr')) assert.ok(!visible.includes(answer), id);
  assert.ok(!visible.includes(made.hidden));
  const swarm = readFileSync(join(made.packDir, 'PASTE-swarm-neon-high.txt'), 'utf8');
  assert.match(swarm, /model:"gemini-4-neon-high"/);
  assert.ok(swarm.includes(`bench ingest "${made.packDir}"`), 'paste file ends with the ingest command for this pack');
  assert.match(readFileSync(join(made.packDir, 'PASTE-workflow.txt'), 'utf8'), /await parallel\(CANDIDATES, run_one\)/);
  assert.equal(readdirSync(join(made.packDir, 'tasks')).length, 6);
});

test('without run_workflow or swarm on this machine the pack falls back to manual pastes', (t) => {
  const env = setup(t);
  assert.equal(probeCapabilities(env.bench, { exists: () => false }).mode, 'manual');
  const made = pack(env, { exists: () => false, kinds: ['doc_judgment'] });
  assert.equal(made.capabilities.mode, 'manual');
  assert.ok(made.pastes.every((name) => name.startsWith('PASTE-manual-')));
  assert.match(readFileSync(join(made.packDir, made.pastes[0]), 'utf8'), /반자동/);
});

test('ingest grades, audits and queues a supported change without touching the active table', (t) => {
  const env = setup(t);
  const made = pack(env);
  const answers = solved(hiddenAnswers(env, made));
  writeResult(made, 'helium-high.json', { track: 'swarm', candidate: 'helium:high', model: 'gemini-helium-high', time_s: 300, answers, error: null });
  const flipped = Object.fromEntries(Object.entries(answers).map(([id, answer]) => [id, id.startsWith('doc-') ? (answer === 'T' ? 'F' : 'T') : answer]));
  writeResult(made, 'neon-high.json', { track: 'swarm', candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 400, answers: flipped, error: null });
  idle(made, 'workflow', 'helium:xhigh', 'carbon:medium');
  const result = ingestPack({ bench: env.bench, config: env.config, home: env.box.home, target: made.packDir, now: NOW + 1000 });
  assert.equal(result.status, 'graded');
  assert.equal(result.audit.verdict, 'PASS');
  const byKind = Object.fromEntries(result.decisions.map((decision) => [decision.kind, decision]));
  assert.equal(byKind.doc_judgment.outcome, 'supported');
  assert.equal(byKind.coding.outcome, 'kept');
  assert.equal(byKind.ocr.outcome, 'no-baseline');
  assert.deepEqual(byKind.coding.ranking.map((row) => row.label), ['helium:high', 'neon:high']);
  assert.ok(byKind.coding.ranking.every((row) => row.score === row.max && row.max >= 16), 'reference solutions pass every hidden test');
  const pending = readState(env.box.home, 'pending.json', { items: [] }).items;
  assert.deepEqual(pending.filter((item) => item.type === 'change').map((item) => [item.kind, item.old, item.new]), [['doc_judgment', 'neon:high', 'helium:high']]);
  assert.equal(existsSync(join(env.box.home, 'bench', 'active.json')), false);
});

test('a failed integrity audit changes nothing', (t) => {
  const env = setup(t);
  const made = pack(env, { kinds: ['doc_judgment'] });
  const answers = hiddenAnswers(env, made);
  delete answers['doc-3'];
  // A result short of an item is refused at submit with the audit's finding (the seat stays open).
  assert.throws(() => writeResult(made, 'helium-high.json', { track: 'swarm', candidate: 'helium:high', model: 'gemini-helium-high', time_s: 30, answers, error: null }), /답하지 않은 문항 1개/);
  idle(made, 'workflow', 'helium:xhigh', 'neon:high', 'carbon:medium');
  assert.equal(ingestPack({ bench: env.bench, config: env.config, home: env.box.home, target: made.id, now: NOW + 1 }).status, 'waiting');
  writeFileSync(join(made.packDir, 'TASK.md'), `${readFileSync(join(made.packDir, 'TASK.md'), 'utf8')}\n힌트: doc-1 = T\n`);
  writeResult(made, 'helium-high.json', { track: 'swarm', candidate: 'helium:high', model: 'gemini-helium-high', time_s: 30, answers: hiddenAnswers(env, made), error: null });
  const edited = ingestPack({ bench: env.bench, config: env.config, home: env.box.home, target: made.id, now: NOW + 2 });
  assert.equal(edited.status, 'audit-fail');
  assert.match(edited.audit.findings.join('\n'), /TASK\.md/);
  assert.deepEqual(readState(env.box.home, 'pending.json', { items: [] }).items, []);
});

test('a leaked answer or a mismatched seat fails the audit', (t) => {
  const env = setup(t);
  const made = pack(env, { kinds: ['ocr'] });
  const answers = hiddenAnswers(env, made);
  writeFileSync(join(made.packDir, 'notes.txt'), `ocr-1 is ${answers['ocr-1']}`);
  // A mismatched seat model is the audit's finding, now raised by bench submit before anything is written.
  assert.throws(() => writeResult(made, 'neon-high.json', { track: 'swarm', candidate: 'neon:high', model: 'gemini-helium-high', time_s: 30, answers, error: null }), /좌석 모델 불일치/);
  writeResult(made, 'neon-high.json', { track: 'swarm', candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 30, answers, error: null });
  idle(made, 'workflow', 'helium:high', 'helium:xhigh', 'carbon:medium');
  const result = ingestPack({ bench: env.bench, config: env.config, home: env.box.home, target: made.id, now: NOW + 1 });
  assert.equal(result.status, 'audit-fail');
  assert.match(result.audit.findings.join('\n'), /정답 문자열이 모델이 보는 파일에 있다: notes\.txt/);
});

test('--data number accepts integer amounts, grades normalized answers and rejects malformed keys', t => {
  const env = setup(t);
  const data = join(env.box.dir, 'amounts');
  mkdirSync(data);
  writeFileSync(join(data, 'SYNTHETIC'), '');
  const items = ['sale', 'refund'].map(id => ({ id, kind: 'log_aggregate', prompt: `Read ${id}: sale 12,000원, refund -1500.`, answerType: 'number' }));
  writeFileSync(join(data, 'items.json'), JSON.stringify({ items }));
  const make = sale => {
    writeFileSync(join(data, 'answers.json'), JSON.stringify({ sale, refund: -1500 }));
    return pack(env, { kinds: ['log_aggregate'], data });
  };
  for (const invalid of ['1,20원', '12.5', '12원 또는 13원', [12, 345]]) assert.throws(() => make(invalid), /answers\.json.*sale.*number/);
  const made = make('12,000원');
  const answers = { 'd1-sale': '012000', 'd2-refund': '-1,500원' };
  writeResult(made, 'neon-high.json', { track: 'swarm', candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 30, answers, error: null });
  idle(made, 'workflow', 'helium:high', 'helium:xhigh', 'carbon:medium');
  const result = ingestPack({ ...made.common, target: made.id, now: NOW + 1 });
  assert.equal(result.status, 'graded', JSON.stringify(result.audit));
  assert.equal(result.decisions[0].ranking[0].score, 2);
});

test('custom truth keys are graded like seat answers and unknown keys are refused', t => {
  const env = setup(t);
  const data = join(env.box.dir, 'truth');
  mkdirSync(data);
  writeFileSync(join(data, 'SYNTHETIC'), '');
  writeFileSync(join(data, 'items.json'), JSON.stringify({ items: [
    { id: 'open', kind: 'doc_judgment', prompt: 'The shop is open. True or false?', answerType: 'tfu' },
  ] }));
  const make = key => {
    writeFileSync(join(data, 'answers.json'), JSON.stringify({ open: key }));
    return pack(env, { kinds: ['doc_judgment'], data });
  };
  assert.throws(() => make(null), /answers\.json.*open.*tfu/);
  const made = make(false);
  const key = hiddenAnswers(env, made)['d1-open'];
  assert.equal(gradeItem({ answerType: 'tfu', answer: key }, '거짓').points, 1);
  assert.equal(gradeItem({ answerType: 'tfu', answer: key }, '참').points, 0);
});

test('structured answers do not earn text points or interrupt grading the other items', (t) => {
  const env = setup(t);
  const made = pack(env, { kinds: ['doc_judgment'] });
  const answers = hiddenAnswers(env, made);
  const [first, second] = Object.keys(answers);
  answers[first] = [answers[first]];
  answers[second] = { toString: 'not a text answer' };
  writeResult(made, 'neon-high.json', { track: 'swarm', candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 30, answers });
  idle(made, 'workflow', 'helium:high', 'helium:xhigh', 'carbon:medium');
  const result = ingestPack({ ...made.common, target: made.id, now: NOW + 1 });
  const [score] = result.decisions[0].ranking;
  assert.equal(score.score, Object.keys(answers).length - 2);
  assert.deepEqual(score.wrong, [first, second]);
  for (const answerType of ['exact', 'exact-cs']) {
    assert.equal(gradeItem({ answerType, answer: 'AC,BD' }, ['AC', 'BD']).points, 0);
  }
});

test('exact answers keep the dots inside a version number', () => {
  const item = { answerType: 'exact', answer: 'v1.23' };
  assert.equal(gradeItem(item, 'V12.3').points, 0);
  assert.equal(gradeItem(item, '`V1.23`.').points, 1);
});

test('a list of integers is not a single numeric answer', () => {
  const item = { answerType: 'number', answer: 12345 };
  assert.equal(gradeItem(item, [12, 345]).points, 0);
  assert.equal(gradeItem(item, '12,345원').points, 1);
});

function mixedPack(t) {
  const env = setup(t);
  const data = join(env.box.dir, 'synthetic-data');
  mkdirSync(data);
  writeFileSync(join(data, 'SYNTHETIC'), '');
  writeFileSync(join(data, 'sample.txt'), 'status: pass\nreference 123456\n{"count":8}\n');
  const items = [
    { id: 'status', prompt: 'Choose flag or pass.', file: 'sample.txt' },
    { id: 'result', prompt: 'Is the outcome pass or fail?' },
    { id: 'count', prompt: 'How many rows are there in an 8 by 8 table?' },
    { id: 'truth', prompt: 'Choose T, F or U.', answerType: 'tfu' },
    { id: 'code', prompt: 'Which reference number was used?' },
  ].map(item => ({ kind: 'doc_judgment', answerType: 'exact', ...item }));
  writeFileSync(join(data, 'items.json'), JSON.stringify({ items }));
  writeFileSync(join(data, 'answers.json'), JSON.stringify({ status: 'flag', result: 'pass', count: 8, truth: 'T', code: '123456' }));
  const made = pack(env, { kinds: ['ocr'], data });
  const answers = hiddenAnswers(env, made);
  writeResult(made, 'neon-high.json', { track: 'swarm', candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 30, answers, error: null });
  idle(made, 'workflow', 'helium:high', 'helium:xhigh', 'carbon:medium');
  return { made, answers, ingest: () => ingestPack({ ...made.common, target: made.id, now: NOW + 1 }) };
}

test('common --data choices and digits in the question and source do not invalidate a mixed pack', t => {
  const { ingest } = mixedPack(t);
  const result = ingest();
  assert.equal(result.audit.verdict, 'PASS', result.audit.findings.join('\n'));
  assert.equal(result.status, 'graded');
});

test('full marks on custom items do not raise the level of a generator that did not run', t => {
  const { made, ingest } = mixedPack(t);
  const result = ingest();
  assert.equal(result.status, 'graded');
  const { levels } = readState(made.common.home, 'selftest-state.json');
  assert.equal(levels.ocr, 2);
  assert.equal(levels.doc_fact, undefined);
  assert.equal(result.decisions.find(d => d.kind === 'doc_judgment').ceiling, undefined);
});

test('a mixed pack still detects labelled answers, item mappings and bare generated secrets', t => {
  const { made, answers, ingest } = mixedPack(t);
  const leaks = {
    'truth.txt': 'd4-truth answer: T',
    'number.json': '{"d3-count": 8}',
    'choices.json': '{"answers":{"d1-status":"flag","d2-result":"pass"}}',
    'code.txt': 'd5-code = 123456',
    'generated.txt': answers['ocr-1'],
  };
  for (const [file, text] of Object.entries(leaks)) writeFileSync(join(made.packDir, file), text);
  const result = ingest();
  assert.equal(result.status, 'audit-fail');
  assert.deepEqual(result.audit.findings.sort(), Object.keys(leaks).map(file => `정답 문자열이 모델이 보는 파일에 있다: ${file}`).sort());
});

test('an unreadable result does not hide other seats or pass as a submitted score', t => {
  for (const submitted of [false, true]) {
    const env = setup(t);
    const made = pack(env, { kinds: ['doc_judgment'] });
    const answers = hiddenAnswers(env, made);
    const file = 'neon-high.json';
    writeResult(made, file, { candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 30, answers });
    idle(made, 'workflow', 'helium:high', 'helium:xhigh', 'carbon:medium');
    const results = join(made.packDir, 'results');
    if (submitted) renameSync(join(results, file), join(results, 'drafts', 'saved.json'));
    mkdirSync(join(results, submitted ? file : 'scratch.json'));
    const result = ingestPack({ ...made.common, target: made.id, now: NOW + 1 });
    if (submitted) {
      assert.equal(result.status, 'audit-fail');
      assert.match(result.audit.findings.join('\n'), /neon-high\.json/);
    } else {
      assert.equal(result.status, 'graded');
      assert.equal(result.decisions[0].ranking[0].score, Object.keys(answers).length);
      assert.ok(result.skipped.some(entry => entry.file === 'scratch.json' && entry.error));
    }
  }
});

test('a submitted file that cannot be read for now leaves the pack to be graded later', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, t => {
  const env = setup(t);
  const made = pack(env, { kinds: ['doc_judgment'] });
  const answers = hiddenAnswers(env, made);
  writeResult(made, 'neon-high.json', { candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 30, answers });
  idle(made, 'workflow', 'helium:high', 'helium:xhigh', 'carbon:medium');
  const file = join(made.packDir, 'results', 'neon-high.json');
  const ingest = () => ingestPack({ ...made.common, target: made.id, now: NOW + 1 });
  chmodSync(file, 0);
  assert.throws(ingest, /neon-high\.json.*EACCES.*채점하지 않고 그대로/);
  chmodSync(file, 0o600);
  const result = ingest();
  assert.equal(result.status, 'graded');
  assert.equal(result.decisions[0].ranking[0].score, Object.keys(answers).length);
});

test('an unreadable submitted file does not hide missing seats or a limit another seat reported', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, t => {
  const env = setup(t);
  const made = pack(env, { kinds: ['doc_judgment'] });
  writeResult(made, 'neon-high.json', { candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 30, answers: hiddenAnswers(env, made) });
  const file = join(made.packDir, 'results', 'neon-high.json');
  chmodSync(file, 0);
  t.after(() => existsSync(file) && chmodSync(file, 0o600));
  const ingest = () => ingestPack({ ...made.common, target: made.id, now: NOW + 1 });
  const waiting = ingest();
  assert.equal(waiting.status, 'waiting');
  assert.deepEqual(waiting.missing.map((entry) => entry.seat).sort(), ['carbon:medium', 'helium:high', 'helium:xhigh', 'workflow']);
  assert.match(waiting.unreadable.join(), /neon-high\.json.*EACCES/);
  writeResult(made, 'workflow.json', { track: 'workflow', error: '402 quota exceeded' });
  assert.equal(ingest().status, 'quota');
});

test('a link in the place of a submitted file fails the audit though it leads to an unreadable one', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, t => {
  const env = setup(t);
  const made = pack(env, { kinds: ['doc_judgment'] });
  writeResult(made, 'neon-high.json', { candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 30, answers: hiddenAnswers(env, made) });
  idle(made, 'workflow', 'helium:high', 'helium:xhigh', 'carbon:medium');
  const file = join(made.packDir, 'results', 'neon-high.json'), other = join(env.box.dir, 'other.json');
  writeFileSync(other, '{}');
  chmodSync(other, 0);
  rmSync(file);
  symlinkSync(other, file);
  const result = ingestPack({ ...made.common, target: made.id, now: NOW + 1 });
  assert.equal(result.status, 'audit-fail');
  assert.match(result.audit.findings.join('\n'), /neon-high\.json/);
});

test('a pipe among the results is not waited on', { skip: process.platform === 'win32', timeout: 60_000 }, t => {
  for (const submitted of [false, true]) {
    const env = setup(t);
    const made = pack(env, { kinds: ['doc_judgment'] });
    writeResult(made, 'neon-high.json', { candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 30, answers: hiddenAnswers(env, made) });
    idle(made, 'workflow', 'helium:high', 'helium:xhigh', 'carbon:medium');
    const results = join(made.packDir, 'results'), pipe = join(env.box.dir, 'pipe');
    execFileSync('mkfifo', [pipe]);
    if (submitted) rmSync(join(results, 'neon-high.json'));
    symlinkSync(pipe, join(results, submitted ? 'neon-high.json' : 'linked.json'));
    if (!submitted) execFileSync('mkfifo', [join(results, 'stray.json')]);
    // A synchronous read of the pipe would hold this process, timeout and all, so ingest runs in another.
    const script = `import { ingestPack } from ${JSON.stringify(new URL('../lib/bench-selftest.mjs', import.meta.url).href)};
      process.stdout.write(JSON.stringify(ingestPack({ ...JSON.parse(process.argv[1]), now: ${NOW + 1} })));`;
    const result = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script, JSON.stringify({ ...made.common, target: made.id })], { encoding: 'utf8', timeout: 20_000 }));
    if (submitted) {
      assert.equal(result.status, 'audit-fail');
      assert.match(result.audit.findings.join('\n'), /neon-high\.json/);
    } else {
      assert.equal(result.status, 'graded');
      assert.deepEqual(result.skipped.filter(entry => /일반 파일이 아니라/.test(entry.error)).map(entry => entry.file).sort(), ['linked.json', 'stray.json']);
    }
  }
});

test('a failed result-file rename leaves the seat available for grading', (t) => {
  const made = pack(setup(t), { kinds: ['doc_judgment'] });
  const final = join(made.packDir, 'results', 'neon-high.json');
  const answers = JSON.parse(readFileSync(join(made.hidden, 'answers.json'), 'utf8'));
  const submit = () => writeResult(made, 'neon-high.json', {
    candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 30, answers,
  });
  mkdirSync(final);
  assert.throws(submit, error => error.syscall === 'rename' && error.dest === final);
  rmdirSync(final);
  submit();
  idle(made, 'workflow', 'helium:high', 'helium:xhigh', 'carbon:medium');
  const result = ingestPack({ ...made.common, target: made.id, now: NOW + 1 });
  assert.equal(result.decisions[0].ranking[0].score, Object.keys(answers).length);
  assert.ok(!readdirSync(join(made.packDir, 'results')).some(file => file.endsWith('.tmp')));
});

test('a workflow tier missing its answers can correct its submission', (t) => {
  const env = setup(t);
  const made = pack(env, { kinds: ['doc_judgment'] });
  const answers = hiddenAnswers(env, made);
  const submit = result => writeResult(made, 'workflow.json', { track: 'workflow', results: [
    { tier: 'flash', result }, { tier: 'pro', result: { answers } },
  ] });
  assert.throws(() => submit({}), /답하지 않은 문항/);
  submit({ answers });
  idle(made, 'helium:high', 'helium:xhigh', 'neon:high', 'carbon:medium');
  const result = ingestPack({ ...made.common, target: made.id, now: NOW + 1 });
  const full = Object.keys(answers).length;
  assert.deepEqual(result.decisions[0].ranking.map(r => r.score), [full, full]);
});

test('a workflow tier with a null result is to be reported as a failed run, not edited', (t) => {
  const env = setup(t);
  const made = pack(env, { kinds: ['doc_judgment'] });
  const answers = hiddenAnswers(env, made);
  const submit = result => writeResult(made, 'workflow.json', { track: 'workflow', results: [
    { tier: 'flash', time_s: 40, result }, { tier: 'pro', time_s: 40, result: { answers } },
  ] });
  let message;
  assert.throws(() => submit(null), (error) => { message = error.message; return true; });
  assert.match(message, /flash.*result가 null.*실행 전체를 error로/);
  assert.doesNotMatch(message, /꼴을 고쳐/);
  assert.throws(() => submit({}), /꼴을 고쳐 다시 낸다.*답하지 않은 문항/);
  // The form the message gives is taken.
  const form = JSON.parse(/\{"pack".*\}/.exec(message)[0]);
  assert.equal(writeResult(made, 'workflow.json', form).status, 'submitted');
});

test('workflow results map each tier to its seat element at the host default level', (t) => {
  const env = setup(t);
  const made = pack(env, { kinds: ['coding'] });
  const answers = solved(hiddenAnswers(env, made));
  writeResult(made, 'workflow.json', { track: 'workflow', results: [
    { tier: 'flash', time_s: 100, result: { answers } },
    { tier: 'pro', time_s: 200, result: { answers } },
  ] });
  idle(made, 'helium:high', 'helium:xhigh', 'neon:high', 'carbon:medium');
  const result = ingestPack({ bench: env.bench, config: env.config, home: env.box.home, target: made.packDir, now: NOW + 1 });
  assert.equal(result.status, 'graded');
  const coding = result.decisions[0];
  assert.deepEqual(coding.ranking.map((row) => row.label), ['helium:high', 'neon:medium']);
  assert.equal(coding.challenger, 'helium:high');
  const records = readState(env.box.home, 'pending.json', { items: [] }).items[0].records;
  assert.ok(records.every((record) => record.levelRecorded === false && record.track === 'workflow'));
});

test('a quota error stops ingest and further self-tests for the day; the daily cap holds', (t) => {
  const env = setup(t);
  const made = pack(env, { kinds: ['doc_judgment'] });
  writeResult(made, 'neon-high.json', { track: 'swarm', candidate: 'neon:high', model: 'gemini-4-neon-high', answers: {}, error: 'HTTP 402: AI credits required' });
  const result = ingestPack({ bench: env.bench, config: env.config, home: env.box.home, target: made.id, now: NOW + 1 });
  assert.equal(result.status, 'quota');
  assert.throws(() => pack(env, { now: NOW + 2 }), /한도 신호/);
  const next = setup(t);
  pack(next, { now: NOW });
  pack(next, { now: NOW + 1 });
  pack(next, { now: NOW + 2 });
  assert.throws(() => pack(next, { now: NOW + 3 }), /상한\(3개\)/);
  assert.doesNotThrow(() => pack(next, { now: NOW + 86_400_000 }));
});

test('self-test data must be synthetic: evidence-looking paths, disk images and unmarked folders are refused', (t) => {
  const env = setup(t);
  const evidence = join(env.box.dir, 'case-2026-031', 'extracted');
  mkdirSync(evidence, { recursive: true });
  writeFileSync(join(evidence, 'SYNTHETIC'), '');
  assert.throws(() => assertSynthetic(evidence, env.box.home), /사건 자료처럼/);
  const unmarked = join(env.box.dir, 'samples');
  mkdirSync(unmarked);
  assert.throws(() => assertSynthetic(unmarked, env.box.home), /SYNTHETIC 표시/);
  writeFileSync(join(unmarked, 'SYNTHETIC'), '');
  writeFileSync(join(unmarked, 'disk.bin'), Buffer.from('EVF\x09\x0d\x0a\xff\x00rest', 'latin1'));
  assert.throws(() => assertSynthetic(unmarked, env.box.home), /디스크 이미지/);
  const clean = join(env.box.dir, 'made-up');
  mkdirSync(clean);
  writeFileSync(join(clean, 'SYNTHETIC'), '');
  writeFileSync(join(clean, 'a.txt'), 'hello');
  assert.ok(assertSynthetic(clean, env.box.home));
});

test('a fence inside a JavaScript string does not end the code answer', () => {
  const item = { answerType: 'code', answer: { name: 'marker', tests: [[0, '```']] } };
  assert.equal(gradeItem(item, '```js\nfunction marker() { return "```"; }\n```').points, 1);
});

test('a correct code answer earns its points however its fence is laid out', () => {
  const add = { answerType: 'code', answer: { name: 'add', tests: [[1, 2], [2, 3]] } };
  const code = 'function add(x){return x+1}';
  for (const answer of [
    `\`\`\`js\n${code}\`\`\``, `답: \`\`\`js\n${code}\n\`\`\``, `\`\`\`js\n${code}\n\`\`\` 끝`, `- \`\`\`js\n  ${code}\n  \`\`\``,
    `\`\`\`js\n// 답은 \`\`\` 안에 적는다\n${code}\n\`\`\``, `\`\`\`js\n/* \`\`\` */ ${code}\n\`\`\``,
    `\`\`\`js\n${code}\`\`\`\n쓰는 법:\n\`\`\`js\nadd(1)\n\`\`\``, `\`\`\`\n${code}\n\`\`\`\n결과\n\`\`\`\n2\n\`\`\``,
  ]) assert.deepEqual(gradeItem(add, answer), { points: 2, max: 2 }, answer);
  assert.equal(gradeItem(add, `\`\`\`js\nfunction add(x){return x+2}\`\`\``).points, 0);
  const marker = { answerType: 'code', answer: { name: 'marker', tests: [[0, '```']] } };
  assert.equal(gradeItem(marker, '답: ```js\nfunction marker() { return "```"; }``` 끝').points, 1);
});

test('a fenced code answer with CRLF earns its hidden-test points', () => {
  const task = { answerType: 'code', answer: { name: 'add', tests: [[1, 2], [2, 3]] } };
  assert.deepEqual(gradeItem(task, '```js\r\nfunction add(x){return x+1}\r\n```'), { points: 2, max: 2 });
});

test('the grader runs model code without file access and with a time limit', () => {
  const task = { name: 'add', tests: [[1, 2], [2, 3]] };
  assert.deepEqual(runHiddenTests('function add(x){return x+1}', task), { passed: 2, total: 2 });
  assert.deepEqual(runHiddenTests('```js\nfunction add(x){return x+1}\n```', task), { passed: 2, total: 2 });
  assert.deepEqual(runHiddenTests("function add(x){require('node:fs').writeFileSync('/tmp/lz-escape','x');return x+1}", task).passed, 0);
  assert.deepEqual(runHiddenTests('function add(x){while(true){}}', task, { timeoutMs: 500 }), { passed: 0, total: 2 });
  assert.deepEqual(gradeItem({ answerType: 'tfu', answer: 'U' }, '알 수 없음'), { points: 1, max: 1 });
  assert.deepEqual(gradeItem({ answerType: 'exact', answer: '8B5-S2Z' }, ' 8b5-s2z '), { points: 1, max: 1 });
});

test('a temporarily unreadable OCR image leaves grading available exactly once', {
  skip: process.platform === 'win32' || process.getuid?.() === 0,
}, t => {
  const env = setup(t);
  const made = pack(env, { kinds: ['ocr'] });
  idle(made, 'workflow', 'helium:high', 'helium:xhigh', 'carbon:medium');
  writeResult(made, 'neon-high.json', { track:'swarm', candidate:'neon:high', model:'gemini-4-neon-high', time_s:30, answers:hiddenAnswers(env, made) });
  const image = join(made.packDir, 'tasks', 'ocr-1.png');
  const ingest = () => ingestPack({ ...made.common, target:made.id, now:NOW + 1 });
  chmodSync(image, 0);
  try { assert.throws(ingest, /ocr-1\.png.*다시 ingest/); }
  finally { chmodSync(image, 0o600); }
  assert.equal(existsSync(join(made.hidden, 'ingested.json')), false);
  assert.equal(ingest().status, 'graded');
  assert.equal(ingest().status, 'audit-fail');
});

test('repeating a kind cannot count the same answers twice', t => {
  const env = setup(t);
  const made = pack(env, { kinds:['doc_judgment', 'doc_judgment'] });
  const answers = hiddenAnswers(env, made);
  idle(made, 'workflow', 'helium:high', 'helium:xhigh', 'carbon:medium');
  writeResult(made, 'neon-high.json', { track:'swarm', candidate:'neon:high', model:'gemini-4-neon-high', time_s:30, answers });
  const result = ingestPack({ ...made.common, target:made.id, now:NOW + 1 });
  assert.equal(result.status, 'graded');
  assert.equal(result.decisions[0].ranking[0].max, Object.keys(answers).length);
  assert.equal(readState(env.box.home, 'pending.json').items[0].records[0].n, Object.keys(answers).length);
});

test('a missing workflow tier can be supplied before the one submission is consumed', t => {
  const env = setup(t);
  const made = pack(env, { kinds:['doc_judgment'] });
  const result = { answers:hiddenAnswers(env, made) };
  const submit = results => writeResult(made, 'workflow.json', { track:'workflow', results });
  const flash = { tier:'flash', result };
  assert.throws(() => submit([flash]), /pro.*결과가 없다/);
  assert.equal(submit([flash, { tier:'pro', result }]).status, 'submitted');
});

test('number keys and answers outside the safe integer range must be decimal strings', t => {
  const env = setup(t);
  const data = join(env.box.dir, 'amounts');
  mkdirSync(data);
  writeFileSync(join(data, 'SYNTHETIC'), '');
  writeFileSync(join(data, 'items.json'), JSON.stringify({ items:[{ id:'sale', kind:'log_aggregate', prompt:'정수 금액', answerType:'number' }] }));
  writeFileSync(join(data, 'answers.json'), '{"sale":9007199254740993}');
  assert.throws(() => pack(env, { kinds:['log_aggregate'], data }), /sale.*십진 문자열/);
  writeFileSync(join(data, 'answers.json'), '{"sale":"9007199254740993"}');
  const made = pack(env, { kinds:['log_aggregate'], data });
  const item = { answerType:'number', answer:hiddenAnswers(env, made)['d1-sale'] };
  assert.equal(gradeItem(item, '9,007,199,254,740,993원').points, 1);
  assert.equal(gradeItem(item, '9007199254740992').points, 0);
  assert.equal(gradeItem({ ...item, answer:'9007199254740992' }, JSON.parse('9007199254740993')).points, 0);
});

test('an I/O error cannot consume a submitted result as a failed audit', async t => {
  const { default: fs } = await import('node:fs');
  const { syncBuiltinESMExports } = await import('node:module');
  const env = setup(t);
  const made = pack(env, { kinds: ['doc_judgment'] });
  writeResult(made, 'neon-high.json', { candidate: 'neon:high', model: 'gemini-4-neon-high', time_s: 30, answers: hiddenAnswers(env, made) });
  idle(made, 'workflow', 'helium:high', 'helium:xhigh', 'carbon:medium');
  const file = join(made.packDir, 'results', 'neon-high.json');
  const ingest = () => ingestPack({ ...made.common, target: made.id, now: NOW + 1 });
  const read = fs.readFileSync;
  try {
    fs.readFileSync = (path, ...args) => {
      if (path === file) throw Object.assign(new Error('temporary read error'), { code: 'EIO' });
      return read(path, ...args);
    };
    syncBuiltinESMExports();
    assert.throws(ingest, /neon-high\.json.*EIO/);
  } finally {
    fs.readFileSync = read;
    syncBuiltinESMExports();
  }
  assert.equal(ingest().status, 'graded');
});

test('a failed grade save resumes the audited result once', {skip:process.platform==='win32'}, t => {
  const env = setup(t);
  const made = pack(env, { kinds:['doc_judgment'] });
  writeResult(made,'neon-high.json',{track:'swarm',candidate:'neon:high',model:'gemini-4-neon-high',time_s:40,answers:hiddenAnswers(env,made)});
  idle(made,'workflow','helium:high','helium:xhigh','carbon:medium');
  const ingest = () => ingestPack({...made.common,target:made.id,now:NOW+1});
  const dir = join(env.box.home,'bench');
  chmodSync(dir,0o500);
  try { assert.throws(ingest,/EACCES/); } finally { chmodSync(dir,0o700); }
  // Changing a result after the save error cannot obtain another grading.
  const results = join(made.packDir, 'results');
  const submitted = readdirSync(results).find(name => name.includes('neon') && name.endsWith('.json'));
  writeFileSync(join(results, submitted), '{}');
  const result = ingest();
  assert.equal(result.status,'graded');
  assert.equal(result.decisions[0].ranking[0].wrong.length,0);
  assert.equal(ingest().status,'audit-fail');
  assert.equal(readState(env.box.home,'pending.json').items.length,1);
});

test('a grading killed before it finished does not lock its pack for good', t => {
  const env = setup(t);
  const made = pack(env, { kinds:['doc_judgment'] });
  writeResult(made,'neon-high.json',{track:'swarm',candidate:'neon:high',model:'gemini-4-neon-high',time_s:40,answers:hiddenAnswers(env,made)});
  idle(made,'workflow','helium:high','helium:xhigh','carbon:medium');
  const lock = join(made.hidden,'grading.lock');
  const ingest = () => ingestPack({...made.common,target:made.id,now:NOW+1});
  writeFileSync(lock, String(process.pid));
  assert.throws(ingest, /진행 중/);
  const gone = spawnSync(process.execPath, ['-e','']).pid;
  writeFileSync(lock, String(gone));
  assert.equal(ingest().status,'graded');
  assert.equal(existsSync(lock),false);
});

test('standalone pack audit is read-only and honors the prior grading flag', t => {
  const { hidden, packDir } = pack(setup(t), { kinds: ['doc_judgment'] });
  const manifest = JSON.parse(readFileSync(join(hidden, 'manifest.json'), 'utf8'));
  const input = { hidden, packDir, manifest, results: [] };
  const before = readdirSync(hidden);
  assert.deepEqual(auditPack(input), { verdict: 'PASS', findings: [] });
  assert.equal(auditPack({ ...input, first: false }).verdict, 'FAIL');
  assert.deepEqual(readdirSync(hidden), before);
});
