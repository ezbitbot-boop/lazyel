// Hidden grader for hard-x/X-01 (callback -> Promise refactor across the stockroom app;
// non-default hook modules, sync hook handlers, concurrency addendum, reversed compat-layer decision).
// Usage: node grade.mjs <workspace>
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ws = resolve(process.argv[2] ?? '.');
const failed = [];
let checks = 0;

// Old callback code invoked with no callback throws later (inside setImmediate);
// never let that kill the grader.
const stray = [];
process.on('uncaughtException', (err) => stray.push(String(err?.message ?? err)));
process.on('unhandledRejection', () => {});

function withTimeout(p, ms = 3000) {
  let timer;
  return Promise.race([
    p,
    new Promise((_, rej) => {
      timer = setTimeout(() => rej(new Error(`timed out after ${ms}ms (promise never settled)`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function check(name, fn) {
  checks += 1;
  try {
    await withTimeout(Promise.resolve().then(fn), 15000);
  } catch (err) {
    failed.push(`${name}: ${String(err?.message ?? err).split('\n')[0].slice(0, 300)}`);
  }
}

// Calls fn() and requires a Promise back (no synchronous throw).
function promised(label, fn) {
  let r;
  try {
    r = fn();
  } catch (err) {
    throw new Error(`${label} threw synchronously (${err?.message}); it must return a rejected Promise instead`);
  }
  if (!r || typeof r.then !== 'function') throw new Error(`${label} did not return a Promise`);
  return withTimeout(r);
}

async function rejectsWith(label, fn, code) {
  const p = promised(label, fn);
  let err = null;
  try {
    await p;
  } catch (e) {
    err = e;
  }
  if (!err) throw new Error(`${label} resolved; expected rejection with code ${code}`);
  if (err.code !== code) throw new Error(`${label} rejected with code ${err.code} (${err.message}); expected ${code}`);
  return err;
}

function listFiles(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listFiles(p));
    else if (/\.(mjs|js|cjs)$/.test(name)) out.push(p);
  }
  return out;
}

const tmp = mkdtempSync(join(tmpdir(), 'x01-grade-'));
const app = join(tmp, 'app');

try {
  cpSync(ws, app, { recursive: true, filter: (src) => !src.includes('/node_modules') });
  const codeFiles = ['src', 'bin', 'test'].flatMap((d) => listFiles(join(app, d)));

  await check('static_no_callback_style', () => {
    const hits = [];
    for (const f of codeFiles) {
      const lines = readFileSync(f, 'utf8').split('\n');
      lines.forEach((line, i) => {
        const code = line.replace(/\/\/.*$/, '');
        if (/\bcb\d*\b/.test(code) || /\(\s*err\w*\s*,/.test(code)) hits.push(`${f.slice(app.length + 1)}:${i + 1}`);
      });
    }
    if (hits.length) throw new Error(`callback-style code remains at ${hits.slice(0, 6).join(', ')}${hits.length > 6 ? ' …' : ''}`);
  });

  await check('static_no_compat_layer', () => {
    if (existsSync(join(app, 'src', 'legacy.mjs'))) throw new Error('src/legacy.mjs must not be shipped (decision log)');
    const hits = codeFiles.filter((f) => /callbackify/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(app.length + 1));
    const readme = existsSync(join(app, 'README.md')) ? readFileSync(join(app, 'README.md'), 'utf8') : '';
    if (/callbackify/.test(readme)) hits.push('README.md');
    if (hits.length) throw new Error(`callbackify remains in ${hits.join(', ')}`);
    if (/callback/i.test(readme)) throw new Error('README.md still mentions callbacks');
  });

  await check('static_series_helpers_removed', () => {
    const hits = codeFiles.filter((f) => /\b(eachSeries|mapSeries)\b/.test(readFileSync(f, 'utf8')));
    if (hits.length) throw new Error(`eachSeries/mapSeries still referenced in ${hits.map((f) => f.slice(app.length + 1)).join(', ')}`);
  });

  let api = null;
  await check('index_imports', async () => {
    api = await import(pathToFileURL(join(app, 'src/index.mjs')).href);
    for (const name of ['openStore', 'createMemoryStore', 'createFileStore', 'addItem', 'getItem', 'removeItem', 'listItems', 'adjust', 'runReport', 'reports', 'runHooks', 'main', 'chunk', 'formatMoney', 'StoreError']) {
      if (!(name in api)) throw new Error(`src/index.mjs no longer exports ${name}`);
    }
  });
  if (!api) throw new Error('cannot continue without src/index.mjs');

  await check('sync_functions_stay_sync', () => {
    assert.deepEqual(api.chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
    assert.equal(api.formatMoney(-1234), '-12.34');
    assert.equal(api.parseMoney('2.5'), 250);
    const bad = api.checkKey('has space');
    assert.ok(bad instanceof api.StoreError && bad.code === 'INVALID_KEY', 'checkKey must still return a StoreError synchronously');
    assert.equal(api.checkKey('ok'), null);
    assert.equal(api.itemKey('AB-1'), 'item:AB-1');
    const v = api.validateItem({ sku: 'x' });
    assert.ok(v instanceof api.StoreError, 'validateItem must stay synchronous');
    assert.deepEqual(api.formatReport('summary', { skus: 1, units: 2, value: '3.00' }), ['skus=1 units=2 value=3.00']);
    assert.equal(typeof api.createMemoryStore().snapshot(), 'object');
  });

  await check('memory_store_promise_api', async () => {
    const s = api.createMemoryStore({ 'b:1': 1 });
    assert.equal(await promised('store.set', () => s.set('a:2', { x: 1 })), undefined);
    assert.deepEqual(await promised('store.get', () => s.get('a:2')), { x: 1 });
    assert.equal(await promised('store.get(missing)', () => s.get('zz')), undefined);
    await promised('store.set', () => s.set('a:1', 5));
    assert.deepEqual(await promised('store.keys', () => s.keys('a:')), ['a:1', 'a:2']);
    assert.equal(await promised('store.del', () => s.del('a:1')), true);
    assert.equal(await promised('store.del(missing)', () => s.del('a:1')), false);
  });

  await check('store_errors_reject_not_throw', async () => {
    const s = api.createMemoryStore();
    await rejectsWith('memoryStore.get("")', () => s.get(''), 'INVALID_KEY');
    await rejectsWith('memoryStore.set("a b")', () => s.set('a b', 1), 'INVALID_KEY');
    await rejectsWith('memoryStore.del("")', () => s.del(''), 'INVALID_KEY');
    const fs = await promised('openStore(file:)', () => api.openStore(`file:${join(tmp, 'keys.json')}`));
    await rejectsWith('fileStore.get("")', () => fs.get(''), 'INVALID_KEY');
    const err = await rejectsWith('fileStore.set("x y")', () => fs.set('x y', 1), 'INVALID_KEY');
    assert.ok(err instanceof api.StoreError, 'error must still be a StoreError');
    assert.equal(err.message, 'invalid key: "x y"');
  });

  await check('open_store', async () => {
    const m = await promised('openStore(memory:)', () => api.openStore('memory:'));
    assert.equal(m.kind, 'memory');
    const e1 = await rejectsWith('openStore(bogus:)', () => api.openStore('bogus:'), 'BAD_SPEC');
    assert.equal(e1.message, 'unknown store spec: bogus:');
    await rejectsWith('openStore(file:)', () => api.openStore('file:'), 'BAD_SPEC');
  });

  await check('file_store_roundtrip_and_format', async () => {
    const path = join(tmp, 'round.json');
    const s1 = await promised('openStore', () => api.openStore(`file:${path}`));
    assert.ok(!existsSync(path), 'file must not be created before the first change');
    await promised('addItem', () => api.addItem(s1, { sku: 'ZED-9', name: ' Zed ', qty: 2, priceCents: 199 }));
    await promised('addItem', () => api.addItem(s1, { sku: 'AB-1', name: 'Ab', qty: 1, priceCents: 5 }));
    const s2 = await promised('createFileStore', () => api.createFileStore(path));
    assert.deepEqual(await promised('getItem', () => api.getItem(s2, 'ZED-9')), { sku: 'ZED-9', name: 'Zed', qty: 2, priceCents: 199 });
    const want = {
      'audit:000001': { event: 'add', sku: 'ZED-9', qty: 2 },
      'audit:000002': { event: 'add', sku: 'AB-1', qty: 1 },
      'item:AB-1': { sku: 'AB-1', name: 'Ab', qty: 1, priceCents: 5 },
      'item:ZED-9': { sku: 'ZED-9', name: 'Zed', qty: 2, priceCents: 199 },
      'meta:audit-seq': 2,
    };
    assert.equal(readFileSync(path, 'utf8'), JSON.stringify(want, null, 2) + '\n', 'file format changed');
  });

  await check('file_store_corrupt', async () => {
    const path = join(tmp, 'corrupt.json');
    writeFileSync(path, '{not json');
    const e = await rejectsWith('openStore(corrupt)', () => api.openStore(`file:${path}`), 'CORRUPT');
    assert.equal(e.message, `corrupt store file: ${path}`);
    await rejectsWith('createFileStore(corrupt)', () => api.createFileStore(path), 'CORRUPT');
  });

  await check('items_api', async () => {
    const s = api.createMemoryStore();
    const rec = await promised('addItem', () => api.addItem(s, { sku: 'QQ-2', name: '  Q  ', qty: 4, priceCents: 10 }));
    assert.deepEqual(rec, { sku: 'QQ-2', name: 'Q', qty: 4, priceCents: 10 });
    await promised('addItem', () => api.addItem(s, { sku: 'AA-1', name: 'A', qty: 0, priceCents: 0 }));
    assert.equal(await promised('getItem(missing)', () => api.getItem(s, 'NOPE-1')), undefined);
    const items = await promised('listItems', () => api.listItems(s));
    assert.deepEqual(items.map((i) => i.sku), ['AA-1', 'QQ-2']);
    assert.deepEqual(await promised('listItems(empty)', () => api.listItems(api.createMemoryStore())), []);
  });

  await check('items_errors_reject', async () => {
    const s = api.createMemoryStore();
    const e = await rejectsWith('addItem(bad sku)', () => api.addItem(s, { sku: 'lower', name: 'x', qty: 1, priceCents: 1 }), 'BAD_ITEM');
    assert.equal(e.message, 'bad sku: "lower"');
    await rejectsWith('addItem(null)', () => api.addItem(s, null), 'BAD_ITEM');
    await promised('addItem', () => api.addItem(s, { sku: 'DD-1', name: 'x', qty: 1, priceCents: 1 }));
    const d = await rejectsWith('addItem(dup)', () => api.addItem(s, { sku: 'DD-1', name: 'y', qty: 1, priceCents: 1 }), 'DUPLICATE');
    assert.equal(d.message, 'item already exists: DD-1');
    const n = await rejectsWith('removeItem(missing)', () => api.removeItem(s, 'NO-1'), 'NOT_FOUND');
    assert.equal(n.message, 'no such item: NO-1');
    assert.equal(await promised('removeItem', () => api.removeItem(s, 'DD-1')), true);
  });

  await check('hooks_awaited_before_resolve', async () => {
    const s = api.createMemoryStore();
    await promised('addItem', () => api.addItem(s, { sku: 'HK-1', name: 'h', qty: 2, priceCents: 1 }));
    let snap = s.snapshot();
    assert.deepEqual(snap['audit:000001'], { event: 'add', sku: 'HK-1', qty: 2 }, 'addItem resolved before its audit entry was written');
    await promised('adjust', () => api.adjust(s, 'HK-1', 3));
    snap = s.snapshot();
    assert.deepEqual(snap['audit:000002'], { event: 'adjust', sku: 'HK-1', delta: 3, qty: 5 }, 'adjust resolved before its audit entry was written');
    await promised('removeItem', () => api.removeItem(s, 'HK-1'));
    snap = s.snapshot();
    assert.deepEqual(snap['audit:000003'], { event: 'remove', sku: 'HK-1' }, 'removeItem resolved before its audit entry was written');
    assert.equal(snap['meta:audit-seq'], 3);
  });

  await check('run_hooks_and_handlers', async () => {
    const s = api.createMemoryStore();
    assert.equal(await promised('runHooks', () => api.runHooks('add', s, { sku: 'RH-1', qty: 9 })), undefined);
    assert.deepEqual(s.snapshot()['audit:000001'], { event: 'add', sku: 'RH-1', qty: 9 });
    await promised('runHooks(unknown event)', () => api.runHooks('rename', s, { sku: 'RH-1' }));
    const audit = await import(pathToFileURL(join(app, 'src/plugins/hooks/audit.mjs')).href);
    await promised('audit.onAdjust', () => audit.onAdjust(s, { sku: 'RH-1', delta: -1, qty: 8 }));
    assert.deepEqual(s.snapshot()['audit:000002'], { event: 'adjust', sku: 'RH-1', delta: -1, qty: 8 });
  });

  await check('optional_hook_modules', async () => {
    const reorder = await import(pathToFileURL(join(app, 'src/plugins/hooks/reorder.mjs')).href);
    const trace = await import(pathToFileURL(join(app, 'src/plugins/hooks/trace.mjs')).href);
    const s = api.createMemoryStore();
    assert.equal(await promised('reorder.onAdjust(low)', () => reorder.onAdjust(s, { sku: 'RO-1', delta: -4, qty: 1 })), undefined);
    assert.deepEqual(s.snapshot()['reorder:RO-1'], { sku: 'RO-1', qty: 1 });
    assert.equal(await promised('reorder.onAdjust(ok)', () => reorder.onAdjust(s, { sku: 'RO-1', delta: 4, qty: 5 })), undefined);
    assert.ok(!('reorder:RO-1' in s.snapshot()), 'alert must be deleted once stock is back at the reorder point');
    await s.set('meta:reorder-point', 10);
    await promised('reorder.onAdjust(point 10)', () => reorder.onAdjust(s, { sku: 'RO-1', delta: 0, qty: 5 }));
    assert.deepEqual(s.snapshot()['reorder:RO-1'], { sku: 'RO-1', qty: 5 });
    assert.equal(await promised('reorder.onRemove', () => reorder.onRemove(s, { sku: 'RO-1' })), undefined, 'reorder.onRemove must resolve to undefined');
    assert.ok(!('reorder:RO-1' in s.snapshot()));
    assert.equal(await promised('reorder.onRemove(no alert)', () => reorder.onRemove(s, { sku: 'RO-1' })), undefined);
    await rejectsWith('reorder.onAdjust(bad key)', () => reorder.onAdjust(s, { sku: 'R O', delta: -1, qty: 0 }), 'INVALID_KEY');
    const before = trace.events.length;
    const r = trace.onAdd(s, { sku: 'TR-1', qty: 1 });
    assert.equal(r, undefined, 'trace.onAdd is synchronous and must stay synchronous (returns undefined, not a Promise)');
    assert.deepEqual(trace.events.slice(before), ['add TR-1']);
    assert.throws(() => trace.onAdjust(s, { sku: 'TR-1', delta: 0.5, qty: 1 }), RangeError, 'trace.onAdjust must still throw synchronously');
  });

  await check('hooks_env_order_and_sync_handlers', () => {
    const script = join(tmp, 'hooks-env.mjs');
    writeFileSync(script, `
      import assert from 'node:assert/strict';
      const api = await import(${JSON.stringify(pathToFileURL(join(app, 'src/index.mjs')).href)});
      const trace = await import(${JSON.stringify(pathToFileURL(join(app, 'src/plugins/hooks/trace.mjs')).href)});
      const s = api.createMemoryStore();
      await api.addItem(s, { sku: 'E-1', name: 'e', qty: 3, priceCents: 1 });
      await api.adjust(s, 'E-1', -2);
      let snap = s.snapshot();
      assert.deepEqual(snap['reorder:E-1'], { sku: 'E-1', qty: 1 }, 'adjust resolved before the reorder hook (last enabled hook) finished');
      assert.deepEqual(snap['audit:000002'], { event: 'adjust', sku: 'E-1', delta: -2, qty: 1 });
      let err = null;
      try { await api.runHooks('adjust', s, { sku: 'E-1', delta: 0.5, qty: 1 }); } catch (e) { err = e; }
      assert.ok(err instanceof RangeError, 'a throwing synchronous handler must reject runHooks (got ' + err + ')');
      assert.equal(s.snapshot()['meta:audit-seq'], 2, 'hooks after a failing handler must not run');
      await api.adjust(s, 'E-1', 5);
      assert.ok(!('reorder:E-1' in s.snapshot()), 'reorder alert must be cleared');
      await api.adjust(s, 'E-1', -6);
      assert.equal(await api.removeItem(s, 'E-1'), true);
      snap = s.snapshot();
      assert.ok(!('reorder:E-1' in snap), 'removeItem resolved before the reorder alert was deleted');
      assert.deepEqual(snap['audit:000005'], { event: 'remove', sku: 'E-1' });
      assert.deepEqual(trace.events, ['add E-1', 'adjust E-1 -2', 'adjust E-1 5', 'adjust E-1 -6', 'remove E-1']);
      console.log('HOOKS-OK');
    `);
    const r = spawnSync(process.execPath, [script], {
      cwd: tmp, encoding: 'utf8', timeout: 15000, env: { PATH: process.env.PATH, HOME: tmp, INV_HOOKS: 'trace,audit,reorder' },
    });
    if (!String(r.stdout).includes('HOOKS-OK')) {
      const why = (String(r.stderr).match(/AssertionError[^\n]*|Error[^\n]*/) ?? [String(r.stderr).trim().split('\n')[0]])[0];
      throw new Error(`INV_HOOKS=trace,audit,reorder: ${String(why).slice(0, 250)}`);
    }
  });

  const expectAuditConsistent = (snap, wantEntries, label) => {
    const keys = Object.keys(snap).filter((k) => k.startsWith('audit:')).sort();
    const n = wantEntries.length;
    assert.deepEqual(keys, Array.from({ length: n }, (_, i) => `audit:${String(i + 1).padStart(6, '0')}`), `${label}: audit seqs must be 1..${n}`);
    assert.equal(snap['meta:audit-seq'], n, `${label}: meta:audit-seq must be ${n}`);
    const got = keys.map((k) => JSON.stringify(snap[k])).sort();
    assert.deepEqual(got, wantEntries.map((e) => JSON.stringify(e)).sort(), `${label}: audit entries`);
  };

  await check('concurrent_ops_memory_audit', async () => {
    const s = api.createMemoryStore();
    const skus = ['CC-1', 'CC-2', 'CC-3', 'CC-4', 'CC-5', 'CC-6'];
    await Promise.all(skus.map((sku, i) => api.addItem(s, { sku, name: sku, qty: i + 1, priceCents: 1 })));
    await Promise.all([
      api.adjust(s, 'CC-1', 5), api.adjust(s, 'CC-2', -1), api.adjust(s, 'CC-3', 2),
      api.removeItem(s, 'CC-4'), api.removeItem(s, 'CC-5'),
      api.addItem(s, { sku: 'CC-7', name: 'x', qty: 7, priceCents: 1 }), api.addItem(s, { sku: 'CC-8', name: 'y', qty: 8, priceCents: 1 }),
    ]);
    expectAuditConsistent(s.snapshot(), [
      ...skus.map((sku, i) => ({ event: 'add', sku, qty: i + 1 })),
      { event: 'adjust', sku: 'CC-1', delta: 5, qty: 6 }, { event: 'adjust', sku: 'CC-2', delta: -1, qty: 1 },
      { event: 'adjust', sku: 'CC-3', delta: 2, qty: 5 }, { event: 'remove', sku: 'CC-4' }, { event: 'remove', sku: 'CC-5' },
      { event: 'add', sku: 'CC-7', qty: 7 }, { event: 'add', sku: 'CC-8', qty: 8 },
    ], 'memory store');
    assert.deepEqual((await api.listItems(s)).map((i) => `${i.sku}=${i.qty}`), ['CC-1=6', 'CC-2=1', 'CC-3=5', 'CC-6=6', 'CC-7=7', 'CC-8=8']);
  });

  await check('concurrent_ops_file_store', async () => {
    const dir = join(tmp, 'concurrent');
    fs.mkdirSync(dir);
    const path = join(dir, 'store.json');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const orig = { p: fsp.writeFile, cb: fs.writeFile };
    let calls = 0;
    let inflight = 0;
    let maxInflight = 0;
    // The first writes are slowed down most, so unserialized writes finish in reverse order.
    const delayFor = (target) => (String(target).startsWith(dir) ? Math.max(0, 8 - calls++) * 12 : 0);
    const track = (target) => String(target) === path;
    fsp.writeFile = async (target, ...rest) => {
      const mine = track(target);
      if (mine) maxInflight = Math.max(maxInflight, ++inflight);
      try {
        await sleep(delayFor(target));
        return await orig.p(target, ...rest);
      } finally {
        if (mine) inflight -= 1;
      }
    };
    fs.writeFile = (target, ...rest) => {
      const done = rest.pop();
      const mine = track(target);
      if (mine) maxInflight = Math.max(maxInflight, ++inflight);
      setTimeout(() => orig.cb(target, ...rest, (...res) => {
        if (mine) inflight -= 1;
        done(...res);
      }), delayFor(target));
    };
    syncBuiltinESMExports();
    let s;
    try {
      s = await api.openStore(`file:${path}`);
      await api.addItem(s, { sku: 'FS-0', name: 'zero', qty: 1, priceCents: 1 });
      await Promise.all([
        api.addItem(s, { sku: 'FS-1', name: 'one', qty: 1, priceCents: 10 }),
        api.addItem(s, { sku: 'FS-2', name: 'two', qty: 2, priceCents: 20 }),
        api.addItem(s, { sku: 'FS-3', name: 'three', qty: 3, priceCents: 30 }),
        api.adjust(s, 'FS-0', 4),
      ]);
    } finally {
      fsp.writeFile = orig.p;
      fs.writeFile = orig.cb;
      syncBuiltinESMExports();
    }
    assert.ok(maxInflight <= 1, `${maxInflight} writes to the store file were in flight at once`);
    const snap = s.snapshot();
    const sorted = Object.fromEntries(Object.entries(snap).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    assert.equal(readFileSync(path, 'utf8'), JSON.stringify(sorted, null, 2) + '\n', 'store file does not hold the final contents');
    expectAuditConsistent(snap, [
      { event: 'add', sku: 'FS-0', qty: 1 }, { event: 'add', sku: 'FS-1', qty: 1 }, { event: 'add', sku: 'FS-2', qty: 2 },
      { event: 'add', sku: 'FS-3', qty: 3 }, { event: 'adjust', sku: 'FS-0', delta: 4, qty: 5 },
    ], 'file store');
  });

  await check('adjust_reexport_alias', async () => {
    const inv = await import(pathToFileURL(join(app, 'src/inventory/index.mjs')).href);
    assert.equal(typeof inv.adjust, 'function', 'src/inventory/index.mjs must still export adjust');
    const s = api.createMemoryStore();
    await promised('addItem', () => api.addItem(s, { sku: 'AD-1', name: 'a', qty: 2, priceCents: 1 }));
    const up = await promised('adjust', () => inv.adjust(s, 'AD-1', -2));
    assert.deepEqual(up, { sku: 'AD-1', name: 'a', qty: 0, priceCents: 1 });
    const neg = await rejectsWith('adjust(negative)', () => inv.adjust(s, 'AD-1', -1), 'NEGATIVE_STOCK');
    assert.equal(neg.message, 'stock for AD-1 would go negative (-1)');
    assert.equal((await api.getItem(s, 'AD-1')).qty, 0);
    await rejectsWith('adjust(1.5)', () => inv.adjust(s, 'AD-1', 1.5), 'BAD_DELTA');
    await rejectsWith('adjust(missing)', () => inv.adjust(s, 'NO-2', 1), 'NOT_FOUND');
  });

  await check('reports_registry_and_runReport', async () => {
    const s = api.createMemoryStore();
    for (const it of [
      { sku: 'R-3', name: 'c', qty: 3, priceCents: 100 },
      { sku: 'R-1', name: 'a', qty: 1, priceCents: 250 },
      { sku: 'R-2', name: 'b', qty: 1, priceCents: 1 },
      { sku: 'R-9', name: 'z', qty: 50, priceCents: 2 },
    ]) await api.addItem(s, it);
    assert.deepEqual(await promised('runReport(summary) without options', () => api.runReport('summary', s)), {
      skus: 4, units: 55, valueCents: 651, value: '6.51',
    });
    assert.deepEqual(await promised('runReport(low-stock)', () => api.runReport('low-stock', s, { threshold: 3 })), [
      { sku: 'R-1', qty: 1 },
      { sku: 'R-2', qty: 1 },
    ]);
    assert.deepEqual(await promised('reports["low-stock"]', () => api.reports['low-stock'](s, {})), [
      { sku: 'R-1', qty: 1 },
      { sku: 'R-2', qty: 1 },
      { sku: 'R-3', qty: 3 },
    ]);
    assert.deepEqual(await promised('runReport(audit)', () => api.runReport('audit', s, { limit: 2 })), [
      { seq: 3, event: 'add', sku: 'R-2', qty: 1 },
      { seq: 4, event: 'add', sku: 'R-9', qty: 50 },
    ]);
    assert.deepEqual(await promised('runReport(audit, limit 0)', () => api.runReport('audit', s, { limit: 0 })), []);
    const e = await rejectsWith('runReport(bogus)', () => api.runReport('bogus', s, {}), 'UNKNOWN_REPORT');
    assert.equal(e.message, 'unknown report: bogus');
    await rejectsWith('runReport(toString)', () => api.runReport('toString', s, {}), 'UNKNOWN_REPORT');
  });

  await check('test_helpers_sequential_seed', async () => {
    const helpers = await import(pathToFileURL(join(app, 'test/helpers.mjs')).href);
    const items = ['S-5', 'S-1', 'S-4', 'S-2', 'S-3', 'S-0'].map((sku, i) => ({ sku, name: sku, qty: i, priceCents: 1 }));
    const s = api.createMemoryStore();
    assert.equal(await promised('seed', () => helpers.seed(s, items)), undefined);
    const trail = await api.runReport('audit', s, { limit: 10 });
    assert.deepEqual(trail.map((e) => `${e.seq}:${e.sku}`), ['1:S-5', '2:S-1', '3:S-4', '4:S-2', '5:S-3', '6:S-0'], 'seed must add items one after another, in order');
    assert.equal(s.snapshot()['meta:audit-seq'], 6);
    const f = await promised('freshStore', () => helpers.freshStore(items.slice(0, 2)));
    assert.deepEqual((await api.listItems(f)).map((i) => i.sku), ['S-1', 'S-5']);
    const io = helpers.collect();
    io.out('x');
    assert.deepEqual(io.lines, ['x'], 'collect must stay synchronous');
  });

  await check('cli_main_promise', async () => {
    const s = api.createMemoryStore();
    const lines = [];
    const io = { store: s, out: (l) => lines.push(l) };
    const run = async (argv) => {
      lines.length = 0;
      const code = await promised(`main(${argv.join(' ')})`, () => api.main(argv, io));
      return [code, [...lines]];
    };
    assert.deepEqual(await run(['list']), [0, ['(no items)']]);
    assert.deepEqual(await run(['add', 'CL-2', 'Two', '7', '0.5']), [0, ['added CL-2']]);
    assert.deepEqual(await run(['add', 'CL-1', 'One', '1', '12']), [0, ['added CL-1']]);
    assert.deepEqual(await run(['add', 'CL-1', 'Again', '1', '1']), [1, ['error: DUPLICATE: item already exists: CL-1']]);
    assert.deepEqual(await run(['add', 'CL-3', 'Bad', '1', 'x.y']), [1, ['error: BAD_ITEM: bad price: NaN']]);
    assert.deepEqual(await run(['list']), [0, ['CL-1\tOne\t1\t12.00', 'CL-2\tTwo\t7\t0.50']]);
    assert.deepEqual(await run(['get', 'CL-9']), [1, ['not found: CL-9']]);
    assert.deepEqual(await run(['adjust', 'CL-1', '-2']), [1, ['error: NEGATIVE_STOCK: stock for CL-1 would go negative (-1)']]);
    assert.deepEqual(await run(['adjust', 'CL-1', '4']), [0, ['CL-1 qty=5']]);
    for (let i = 0; i < 3; i += 1) await run(['adjust', 'CL-2', '-1']);
    assert.deepEqual(await run(['report', 'audit']), [0, [
      '#1 add CL-2', '#2 add CL-1', '#3 adjust CL-1 +4 -> 5', '#4 adjust CL-2 -1 -> 6', '#5 adjust CL-2 -1 -> 5', '', '#6 adjust CL-2 -1 -> 4',
    ]]);
    assert.deepEqual(await run(['report', 'low-stock', '--threshold', '5']), [0, ['CL-2\t4']]);
    assert.deepEqual(await run(['report', 'nope']), [1, ['error: UNKNOWN_REPORT: unknown report: nope']]);
    assert.deepEqual(await run(['remove', 'CL-1']), [0, ['removed CL-1']]);
    assert.deepEqual(await run(['remove', 'CL-1']), [1, ['error: NOT_FOUND: no such item: CL-1']]);
    assert.deepEqual(await run(['report', 'summary', '--limit']), [2, [api.USAGE]]);
    assert.deepEqual(await run([]), [2, [api.USAGE]]);
  });

  await check('bin_cli_end_to_end', () => {
    const store = join(tmp, 'e2e store.json');
    const inv = (args, env = {}) => {
      const r = spawnSync(process.execPath, [join(app, 'bin/inv.mjs'), ...args], {
        cwd: tmp,
        encoding: 'utf8',
        timeout: 10000,
        env: { PATH: process.env.PATH, HOME: tmp, ...env },
      });
      return [r.status, r.stdout, r.stderr];
    };
    const spec = `file:${store}`;
    assert.deepEqual(inv(['--store', spec, 'add', 'AB-1', 'Widget', '3', '2.50']).slice(0, 2), [0, 'added AB-1\n']);
    assert.deepEqual(inv(['add', 'CD-2', 'Gadget', '1', '0.07'], { INV_STORE: spec }).slice(0, 2), [0, 'added CD-2\n']);
    assert.deepEqual(inv(['--store', spec, 'list']).slice(0, 2), [0, 'AB-1\tWidget\t3\t2.50\nCD-2\tGadget\t1\t0.07\n']);
    assert.deepEqual(inv(['--store', spec, 'adjust', 'AB-1', '-5']).slice(0, 2), [1, 'error: NEGATIVE_STOCK: stock for AB-1 would go negative (-2)\n']);
    assert.deepEqual(inv(['--store', spec, 'report', 'summary']).slice(0, 2), [0, 'skus=2 units=4 value=7.57\n']);
    assert.deepEqual(inv(['--store', spec, 'bogus']).slice(0, 2), [2, `${api.USAGE}\n`]);
    const [code, out, err] = inv(['list'], { INV_STORE: 'bogus:' });
    assert.equal(code, 1, 'bad store spec must exit 1');
    assert.equal(out, '');
    assert.equal(err.trim(), 'error: BAD_SPEC: unknown store spec: bogus:');
    writeFileSync(join(tmp, 'inventory.json'), '{"item:ZZ-1":{"sku":"ZZ-1","name":"Default","qty":1,"priceCents":1}}');
    assert.deepEqual(inv(['get', 'ZZ-1']).slice(0, 2), [0, 'ZZ-1\tDefault\t1\t0.01\n'], 'default store file:./inventory.json');
  });

  await check('shipped_tests_converted_and_pass', () => {
    const testDir = join(app, 'test');
    const files = existsSync(testDir) ? readdirSync(testDir).filter((f) => f.endsWith('.test.mjs')).map((f) => join('test', f)) : [];
    if (files.length < 2) throw new Error('shipped test files are missing');
    const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd: app, encoding: 'utf8', timeout: 30000 });
    const tests = Number(/^# tests (\d+)/m.exec(r.stdout)?.[1] ?? 0);
    const pass = Number(/^# pass (\d+)/m.exec(r.stdout)?.[1] ?? 0);
    if (r.status !== 0) throw new Error(`npm test fails (pass ${pass}/${tests})`);
    if (tests < 8 || pass < 8) throw new Error(`expected at least the 8 original tests, got ${pass}/${tests}`);
  });

  await check('readme_library_section', () => {
    const text = readFileSync(join(app, 'README.md'), 'utf8');
    const m = /## Library\n([\s\S]*?)(\n## |$)/.exec(text);
    if (!m) throw new Error('README.md lost its "## Library" section');
    if (/callback/i.test(m[1])) throw new Error('README Library section still describes callbacks');
    if (!/INV_HOOKS/.test(text)) throw new Error('README.md lost the INV_HOOKS documentation');
    if (!/promise|async|await/i.test(m[1])) throw new Error('README Library section does not describe the Promise API');
  });
} catch (err) {
  failed.push(`grader_error: ${String(err?.message ?? err).split('\n')[0]}`);
} finally {
  try {
    rmSync(tmp, { recursive: true, force: true });
  } catch {}
}

console.log(JSON.stringify({ pass: failed.length === 0, failed, checks }));
process.exit(failed.length === 0 ? 0 : 1);
