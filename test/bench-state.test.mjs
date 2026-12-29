import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox } from '../fixtures/kit.mjs';
import { loadConfig } from '../lib/config.mjs';
import { loadBench, readLog, writeState } from '../lib/bench-scores.mjs';
import { assign } from '../lib/bench-route.mjs';
import { applyPending } from '../lib/bench-loop.mjs';
import { buildExport } from '../lib/bench-publish.mjs';
import { readJson, ROOT } from '../lib/util.mjs';

const env = 'agy-mac', kind = 'doc_judgment';
function setup(t) {
  const { home } = sandbox(t);
  const config = loadConfig({ home });
  const bench = loadBench({ home, config });
  const apply = () => applyPending({ home, bench, config, release: true });
  const queue = (...items) => writeState(home, 'pending.json', { items });
  const path = name => join(home, 'bench', name);
  return { home, config, bench, queue, path, apply };
}

test('a damaged ledger cannot authorize replacement of scores, pins or the queue', t => {
  for (const name of ['active.json', 'pending.json', 'scores.json']) {
    const { queue, path, apply, home } = setup(t);
    queue({ id: 'm', kind, env, type: 'measure', records: [] });
    writeFileSync(path(name), '{"incomplete":');
    const pending = readFileSync(path('pending.json'));
    assert.throws(apply, error => error.message.includes(name));
    assert.equal(readFileSync(path(name), 'utf8'), '{"incomplete":');
    assert.deepEqual(readFileSync(path('pending.json')), pending);
    assert.deepEqual(readLog(home, 'applies.jsonl'), []);
  }
});

test('a failed local queue read preserves the previous export and reports the problem', t => {
  const { home, config, bench, path, queue } = setup(t);
  const file = 'bench/router/pending.json', items = [{ id: 'previous', env }];
  const build = () => buildExport({ home, bench, routing: config.routing, env,
    baseTable: readJson(join(ROOT, 'config/bench-scores.json')), published: { [file]: JSON.stringify({ items }) } });
  queue();
  assert.deepEqual(JSON.parse(build().files[file]).items, []);
  writeFileSync(path('pending.json'), '{}');
  const result = build();
  assert.match(result.problems.join(' '), /pending\.json/);
  assert.deepEqual(JSON.parse(result.files[file]).items, items);
});

const record = (model, pack, level = 'high') => ({ kind, model, level, env, pack, date:'2026-12-22', n:10, score:10, max:10 });
const pick = setup => assign(setup.bench, setup.config, setup.home, kind, { env });

test('measurement without a baseline keeps a pinned seat and its fallback evidence', t => {
  const f = setup(t);
  assert.equal(pick(f).label, 'neon:high');
  f.queue({ id:'m', kind, env, type:'measure', records:[record('helium', 'm')] });
  assert.equal(f.apply().changes.length, 0);
  assert.equal(pick(f).label, 'neon:high');
  assert.equal(pick(f).fallback, 'all-env');
  writeState(f.home, 'models.json', { added:{}, removed:['neon'] });
  assert.equal(pick(f).label, 'helium:high');
});

const change = (id, model = 'helium', level = 'high', n = 10) => ({
  id, pack:id, kind, env, type:'change', old:'neon:high', new:model + ':' + level,
  records:[record(model, id, level)], n,
});

test('a stale comparison cannot replace a different incumbent', t => {
  const f = setup(t);
  f.queue(change('a'));
  f.apply();
  f.queue(change('b', 'carbon', 'medium'));
  const retry = f.apply();
  assert.equal(retry.changes.length, 0);
  assert.equal(retry.heldBack[0].current, 'helium:high');
  assert.equal(pick(f).label, 'helium:high');
  assert.equal(readLog(f.home, 'changes.jsonl').length, 1);
  assert.equal(readJson(f.path('scores.json')).records.length, 2);
});

test('an unavailable target cannot displace a valid smaller comparison', t => {
  const f = setup(t);
  f.queue(change('a', 'helium', 'high', 20), change('b', 'carbon', 'medium'));
  writeState(f.home, 'models.json', { added:{}, removed:['helium'] });
  const result = f.apply();
  assert.equal(result.heldBack[0].id, 'a');
  assert.deepEqual(result.changes.map(row => row.new), ['carbon:medium']);
  assert.equal(pick(f).label, 'carbon:medium');
  assert.equal(readJson(f.path('scores.json')).records.length, 2);
});

for (const file of ['changes.jsonl', 'applies.jsonl']) {
  test('resuming a failed append to ' + file + ' completes the original bundle exactly once', {
    skip:process.platform === 'win32' || process.getuid?.() === 0,
  }, t => {
    const f = setup(t);
    f.queue(change('initial'));
    writeFileSync(f.path(file), '', { mode:0o400 });
    try { assert.throws(f.apply, { code:'EACCES' }); }
    finally { chmodSync(f.path(file), 0o600); }
    const pending = readJson(f.path('pending.json'));
    pending.items.push(change('later'));
    writeState(f.home, 'pending.json', pending);
    const { bundle } = f.apply();
    assert.equal(bundle, pending.applying.bundle);
    for (const log of ['changes.jsonl', 'applies.jsonl']) {
      assert.deepEqual(readLog(f.home, log).map(row => row.bundle), [bundle]);
    }
    assert.deepEqual(readJson(f.path('scores.json')).records.map(row => row.bundle), [bundle]);
    assert.equal(pick(f).label, 'helium:high');
    assert.deepEqual(readJson(f.path('pending.json')).items.map(i => i.id), ['later']);
  });
}

test('recovery after a failed applies log respects a subsequent model removal', {skip:process.platform==='win32'}, async t => {
  const f=setup(t);
  f.queue(change('initial'));
  writeFileSync(f.path('applies.jsonl'),'',{mode:0o400});
  try { assert.throws(f.apply,{code:'EACCES'}); } finally { chmodSync(f.path('applies.jsonl'),0o600); }
  const {removeModel}=await import('../lib/bench-loop.mjs');
  removeModel({...f,name:'helium'});
  const before=readJson(f.path('active.json'));
  f.apply();
  assert.deepEqual(readJson(f.path('active.json')),before);
});

const exportTable = (f,published={}) => buildExport({...f,routing:f.config.routing,env,published,
  baseTable:readJson(join(ROOT,'config/bench-scores.json'))});

for (const separator of ['T',' ']) test('local timestamp without suffix uses UTC in ranking and export '+separator, t => {
  const f=setup(t);
  const at='2026-12-22'+separator+'10:00';
  writeState(f.home,'scores.json',{records:[{kind,model:'helium',level:'high',env,score:9,max:10,date:'2026-12-22',at,source:'selftest'}]});
  assert.equal(pick(f).label,'helium:high');
  const out=exportTable(f);
  assert.deepEqual(out.problems,[]);
  const row=JSON.parse(out.files['config/bench-scores.json']).kinds[kind].records.at(-1);
  assert.equal(row.at,'2026-12-22T10:00Z');
  assert.equal(readJson(f.path('scores.json')).records[0].at,at);
});

test('latest score and edition boundary retain sub-millisecond precision', t => {
  const f=setup(t);
  const row={kind,model:'helium',level:'high',env,max:10,date:'2026-12-22',source:'selftest'};
  writeState(f.home,'scores.json',{records:[{...row,score:9,at:'2026-12-22T10:00:00.000999Z'},
    {...row,score:1,at:'2026-12-22T10:00:00.000001Z'}]});
  assert.equal(pick(f).row.norm,0.9);
});

test('a truncated usage line cannot replace a published summary', t => {
  const f=setup(t);
  f.queue();
  const file='bench/router/usage-summary.json',rows=[{kind,env,n:5}];
  writeFileSync(f.path('usage.jsonl'),JSON.stringify({kind,model:'neon',level:'high',env,ok:true})+'\n{"kind":');
  const out=exportTable(f,{[file]:JSON.stringify({rows})});
  assert.match(out.problems.join(' '),/usage.jsonl.*2/);
  assert.deepEqual(JSON.parse(out.files[file]).rows,rows);
});

test('an unreadable pending queue has unknown counts', async t => {
  const f=setup(t);
  f.queue();
  writeFileSync(f.path('pending.json'),'{');
  const {loopStatus}=await import('../lib/bench-loop.mjs');
  const {pending}=loopStatus(f);
  assert.deepEqual([pending.count,pending.changes,pending.next.pending],[null,null,null]);
  assert.match(pending.problem,/pending.json/);
});
