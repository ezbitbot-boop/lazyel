import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { ROOT, sandbox } from '../fixtures/kit.mjs';
import { loadConfig } from '../lib/config.mjs';
import { benchProblems, loadBench, rankKind, readState, writeState } from '../lib/bench-scores.mjs';
import { GENERATORS, rng } from '../lib/bench-synth.mjs';
import { gradeItem } from '../lib/bench-grade.mjs';
import { createPack, ingestCommand, ingestPack, levelFor, seatName, shellQuote, submitResult } from '../lib/bench-selftest.mjs';
import { packPlatform } from '../lib/bench-cli.mjs';
import { envFingerprint } from '../lib/bench-loop.mjs';
import { buildExport } from '../lib/bench-publish.mjs';
import { finishStaged, installedVersion, update } from '../lib/update.mjs';

const NOW = Date.parse('2026-12-19T09:00:00Z');
const ALL = () => true;

function setup(t, userConfig = null) {
  const box = sandbox(t, userConfig ? { userConfig } : {});
  const config = loadConfig({ home: box.home });
  assert.equal(config.ok, true, config.problems.join('; '));
  const bench = loadBench({ home: box.home, config });
  assert.deepEqual(bench.problems, []);
  return { box, config, bench, home: box.home, common: { bench, config, home: box.home } };
}

// Reference solutions: every hidden test at every level must be passable.
const SOLUTIONS = {
  parseDuration: 'function parseDuration(text){const t=text.trim();if(!t)return null;const seen=new Set();let total=0;for(const tok of t.split(/\\s+/)){const m=/^(\\d+)([hms])$/.exec(tok);if(!m||seen.has(m[2]))return null;seen.add(m[2]);total+=Number(m[1])*{h:3600,m:60,s:1}[m[2]];}return total;}',
  mergeRanges: 'function mergeRanges(list){const s=list.map(r=>[r[0],r[1]]).sort((a,b)=>a[0]-b[0]);const out=[];for(const r of s){const last=out[out.length-1];if(last&&r[0]<=last[1]+1)last[1]=Math.max(last[1],r[1]);else out.push(r);}return out;}',
  maskPhone: "function maskPhone(text){return text.replace(/(?<!\\d)(01[016789])(-?)(\\d{3,4})(-?)(\\d{4})(?!\\d)/g,(m,a,d1,mid,d2,last)=>d1!==d2?m:a+d1+'*'.repeat(mid.length)+d2+last);}",
  parseKoreanAmount: "function parseKoreanAmount(text){const t=String(text).trim().replace(/\\s*원$/,'').trim();if(!t)return null;const m=/^(?:(\\d[\\d,]*)\\s*억)?\\s*(?:(\\d[\\d,]*)\\s*만)?\\s*(\\d[\\d,]*)?$/.exec(t);if(!m||(!m[1]&&!m[2]&&!m[3]))return null;const n=(s)=>{if(s===undefined)return 0;if(!/^\\d{1,3}(,\\d{3})*$|^\\d+$/.test(s))return NaN;return Number(s.replace(/,/g,''));};const v=n(m[1])*1e8+n(m[2])*1e4+n(m[3]);return Number.isFinite(v)?v:null;}",
  latestStatus: "function latestStatus(events){const by={};events.forEach((e,i)=>{(by[e.id]??=[]).push({...e,i});});const out={};for(const [id,list] of Object.entries(by)){list.sort((a,b)=>a.at<b.at?-1:a.at>b.at?1:a.i-b.i);let cur=null;for(const e of list){cur=e.status==='void'?null:e.status;}if(cur!==null)out[id]=cur;}return out;}",
  topKFrequent: 'function topKFrequent(words,k){const c=new Map();for(const w of words)c.set(w,(c.get(w)||0)+1);return [...c].sort((a,b)=>b[1]-a[1]||(a[0]<b[0]?-1:1)).slice(0,k).map(e=>e[0]);}',
};

test('swarm seat names stay within 24 characters and name the job', () => {
  for (const candidate of ['helium:high', 'neon:xhigh', 'carbon:medium', 'praseodymium:xhigh']) {
    const name = seatName('st-20261219-0112-ebb3', candidate);
    assert.ok(name.length <= 24, name);
    assert.match(name, /^lzb-ebb3-/);
  }
  assert.equal(seatName('st-20261219-0112-ebb3', 'helium:high'), 'lzb-ebb3-hel-hi');
});

test('paste commands follow the OS: PowerShell-safe on Windows, escaped on POSIX', () => {
  assert.equal(ingestCommand('C:\\Users\\me\\lazyel\\bin\\lazyel', 'C:\\Users\\me\\lz-selftest\\st-1', 'win32'),
    'node "C:\\Users\\me\\lazyel\\bin\\lazyel" bench ingest "C:\\Users\\me\\lz-selftest\\st-1"');
  assert.equal(shellQuote('C:\\a$b`c"d', 'win32'), '"C:\\a`$b``c`"d"');
  assert.equal(shellQuote('/tmp/a$b"c', 'darwin'), '"/tmp/a\\$b\\"c"');
  assert.equal(packPlatform('win', 'win32'), 'win32');
  assert.throws(() => packPlatform('win', 'darwin'), /그 OS의 PC에서/);
});

test('a Windows pack writes backslash paths and warns when the answers cannot be locked to the user', (t) => {
  const env = setup(t);
  const made = createPack({ ...env.common, kinds: ['doc_judgment'], out: join(env.box.dir, 'pack'), now: NOW, env: { LAZYEL_ENV: 'agy-win', USERNAME: '' }, platform: 'win32', exists: ALL, swarmCandidates: ['helium:high'] });
  assert.equal(made.env, 'agy-win');
  const swarm = readFileSync(join(made.packDir, 'PASTE-swarm-helium-high.txt'), 'utf8');
  assert.match(swarm, /\\TASK\.md/);
  assert.match(swarm, /\\results\\helium-high\.json/);
  assert.match(swarm, /bench ingest "/);
  assert.match(swarm, /add\{name:"lzb-[0-9a-f]{4}-hel-hi"/);
  assert.equal(made.hiddenGuard.ok, false);
  assert.match(made.hiddenGuard.warning, /다른 계정이 읽을 수 있다/);
});

test('every level is deterministic and passable by a correct solver', () => {
  for (const level of [1, 2, 3]) {
    for (const item of GENERATORS.coding.make(rng(`c${level}`), 3, level)) {
      const { points, max } = gradeItem(item, SOLUTIONS[item.answer.name]);
      assert.equal(points, max, `${level} ${item.answer.name}`);
    }
    const ocr = GENERATORS.ocr.make(rng(`o${level}`), 6, level);
    assert.deepEqual(ocr.map((item) => item.answer), GENERATORS.ocr.make(rng(`o${level}`), 6, level).map((item) => item.answer));
    assert.ok(ocr.every((item) => gradeItem(item, item.answer).points === 1));
    const docs = GENERATORS.doc_fact.make(rng(`d${level}`), 10, level);
    assert.equal(docs.length, 10);
    for (const item of GENERATORS.value_contract.make(rng(`v${level}`), 4, level)) {
      assert.equal(gradeItem(item, Number(item.answer).toLocaleString('en-US') + '원').points, 1);
      assert.equal(gradeItem(item, String(Number(item.answer) + 1000)).points, 0);
    }
  }
  const hardOcr = GENERATORS.ocr.make(rng('o3'), 6, 3);
  assert.ok(hardOcr.every((item) => item.answerType === 'exact-cs'));
  assert.ok(hardOcr.some((item) => /[Ol]/.test(item.answer)));
  assert.equal(gradeItem({ answerType: 'exact-cs', answer: 'A0O' }, 'A00').points, 0);
  const slow = 'function topKFrequent(words,k){const out=[];const seen=[];for(const w of words){if(!seen.includes(w))seen.push(w);}return seen.map(w=>[w,words.filter(x=>x===w).length]).sort((a,b)=>b[1]-a[1]||(a[0]<b[0]?-1:1)).slice(0,k).map(e=>e[0]);}';
  const perf = GENERATORS.coding.make(rng('c3'), 1, 3)[0];
  assert.equal(perf.answer.name, 'topKFrequent');
  assert.equal(gradeItem(perf, slow).points, perf.answer.tests.length - 1, 'a correct but slow answer fails only the performance test');
});

test('all candidates at full marks is a ceiling: reported, decided by time, next pack harder', (t) => {
  const env = setup(t);
  const made = createPack({ ...env.common, kinds: ['doc_judgment'], out: join(env.box.dir, 'p1'), now: NOW, env: { LAZYEL_ENV: 'agy-mac' }, exists: ALL, swarmCandidates: ['helium:high', 'neon:high'] });
  assert.deepEqual(made.levels, { doc_fact: 1 });
  const answers = JSON.parse(readFileSync(join(made.hidden, 'answers.json'), 'utf8'));
  // R3-2: each seat's result goes in through bench submit, which adds that seat's nonce.
  const submit = (seat, body) => {
    const draft = join(made.packDir, 'results', 'drafts', `${seat.replace(':', '-')}.json`);
    writeFileSync(draft, JSON.stringify({ pack: made.id, ...body }));
    submitResult({ ...env.common, target: made.id, seat, file: draft });
  };
  for (const [candidate, model, time] of [['helium:high', 'gemini-helium-high', 45], ['neon:high', 'gemini-4-neon-high', 108]]) {
    submit(candidate, { track: 'swarm', candidate, model, time_s: time, answers, error: null });
  }
  submit('workflow', { track: 'workflow', error: '돌리지 않음' });
  const result = ingestPack({ ...env.common, target: made.id, now: NOW + 1 });
  const decision = result.decisions[0];
  assert.deepEqual(decision.ceiling, { generator: 'doc_fact', from: 1, to: 2 });
  assert.equal(decision.by, 'time');
  assert.equal(decision.challenger, 'helium:high');
  assert.equal(levelFor(env.home, 'doc_fact'), 2);
  const next = createPack({ ...env.common, kinds: ['doc_judgment'], out: join(env.box.dir, 'p2'), now: NOW + 2, env: { LAZYEL_ENV: 'agy-mac' }, exists: ALL, swarmCandidates: ['helium:high'] });
  assert.deepEqual(next.levels, { doc_fact: 2 });
  const forced = createPack({ ...env.common, kinds: ['ocr'], out: join(env.box.dir, 'p3'), now: NOW + 3, env: { LAZYEL_ENV: 'agy-mac' }, exists: ALL, swarmCandidates: ['helium:high'], level: 3 });
  assert.deepEqual(forced.levels, { ocr: 3 });
});

test('the value-contract kind gets its own synthetic pack', (t) => {
  const env = setup(t);
  const made = createPack({ ...env.common, kinds: ['value_contract'], out: join(env.box.dir, 'vc'), now: NOW, env: { LAZYEL_ENV: 'agy-mac' }, exists: ALL, swarmCandidates: ['helium:high'] });
  const task = readFileSync(join(made.packDir, 'TASK.md'), 'utf8');
  assert.match(task, /정정: 주문 A-101/);
  assert.match(task, /중복/);
  assert.match(task, /재결제/);
  assert.equal(made.items, 6);
});

test('Windows edition from the app files, or "unknown" when none is found', (t) => {
  const env = setup(t);
  const local = join(env.box.dir, 'AppData', 'Local');
  const app = join(local, 'Programs', 'Antigravity', 'resources', 'app');
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, 'package.json'), '{"name":"antigravity","version":"2.42.0"}');
  const seen = envFingerprint(env.bench, env.home, { platform: 'win32', env: { LOCALAPPDATA: local }, exists: ALL });
  assert.deepEqual([seen.env, seen.edition], ['agy-win', '2.42.0']);
  const none = envFingerprint(env.bench, env.home, { platform: 'win32', env: {}, exists: ALL });
  assert.match(none.edition, /^unknown \(fp-[0-9a-f]{8}\)$/);
});

test('scores measured on Windows travel in the publish export and count on a Mac without ingest', (t) => {
  const win = setup(t);
  writeState(win.home, 'scores.json', { records: [{ kind: 'value_contract', model: 'helium', level: 'high', env: 'agy-win', score: 6, max: 6, n: 6, time_s: 50, date: '2026-12-19', at: '2026-12-19T09:00:00Z', source: 'selftest st-20261219-0900-abcd (swarm)', track: 'swarm', pack: 'st-20261219-0900-abcd' }] });
  const baseTable = JSON.parse(readFileSync(join(ROOT, 'config', 'bench-scores.json'), 'utf8'));
  const table = JSON.parse(buildExport({ bench: win.bench, home: win.home, baseTable }).files['config/bench-scores.json']);
  assert.deepEqual(benchProblems(table, { routing: win.config.routing }), []);
  assert.equal(table.kinds.value_contract.records[0].env, 'agy-win');
  const mac = setup(t);
  const merged = { ...mac.bench, kinds: table.kinds };
  const ranked = rankKind(merged, mac.home, 'value_contract', { env: 'agy-mac' });
  assert.deepEqual([ranked.basis, ranked.pick.label], ['all-env', 'helium:high']);
  assert.equal(rankKind(merged, mac.home, 'value_contract', { env: 'agy-win' }).basis, 'env');
});

test('a busy plugin folder (Windows) stages the update and the next command finishes it', (t) => {
  const box = sandbox(t);
  const pluginDir = join(box.dir, 'plugins', 'lazyel');
  writeFileSync(join(box.home, 'config.json'), JSON.stringify({ update: { remote: join(box.dir, 'none.git'), pluginDir } }));
  const config = loadConfig({ home: box.home });
  const source = join(box.dir, 'src');
  cpSync(ROOT, source, { recursive: true, filter: (path) => !['.git', 'node_modules', 'bench'].includes(basename(path)) });
  const ok = () => ({ ok: true });
  assert.equal(update({ config, home: box.home, from: source, doctor: ok, running: () => false }).status, 'installed');
  const edit = (file) => writeFileSync(join(source, file), readFileSync(join(source, file), 'utf8').replace(/"version": "[^"]+"/, '"version": "9.9.9"'));
  edit('plugin.json');
  const busy = (from, to) => { if (from === pluginDir) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return renameSync(from, to); };
  const staged = update({ config, home: box.home, from: source, doctor: ok, running: () => true, rename: busy });
  assert.equal(staged.status, 'staged');
  assert.ok(existsSync(staged.staged));
  assert.notEqual(installedVersion(pluginDir), '9.9.9', 'the running copy is untouched until the swap');
  assert.equal(JSON.parse(readFileSync(join(box.home, 'update-pending.json'), 'utf8')).version, '9.9.9');
  assert.equal(finishStaged({ config, home: box.home, doctor: ok, rename: busy }).status, 'staged', 'still busy: still waiting');
  const done = finishStaged({ config, home: box.home, doctor: ok });
  assert.equal(done.status, 'installed');
  assert.equal(installedVersion(pluginDir), '9.9.9');
  assert.equal(existsSync(join(box.home, 'update-pending.json')), false);
});
