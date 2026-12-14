import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ws = resolve(process.argv[2] ?? '.');
const failed = [];

// A broken implementation may leave stray rejections or throw from timers; never let that crash the grader.
process.on('unhandledRejection', () => {});
process.on('uncaughtException', (err) => {
  failed.push(`uncaught: ${err?.message ?? String(err)}`);
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function check(name, fn) {
  try {
    await withTimeout(Promise.resolve().then(fn), 5000, name);
  } catch (err) {
    failed.push(`${name}: ${err?.message ?? String(err)}`);
  }
}

function tracker() {
  const t = { inFlight: 0, max: 0, started: 0, calls: [] };
  t.run = (ms, value, error) => async (item, index) => {
    t.started += 1;
    t.calls.push(index);
    t.inFlight += 1;
    t.max = Math.max(t.max, t.inFlight);
    try {
      await sleep(ms(item, index));
      if (error && error(item, index)) throw error(item, index);
      return value(item, index);
    } finally {
      t.inFlight -= 1;
    }
  };
  return t;
}

let mapLimit;
await check('import', async () => {
  const mod = await import(pathToFileURL(join(ws, 'src/limit.mjs')).href);
  assert.equal(typeof mod.mapLimit, 'function', 'mapLimit export missing');
  mapLimit = mod.mapLimit;
});

if (mapLimit) {
  await check('limit respected and order kept', async () => {
    const delays = [40, 5, 25, 10, 35, 15, 5, 30, 20, 10, 5, 25];
    const t = tracker();
    const out = await mapLimit(delays, 3, t.run((ms) => ms, (ms, i) => `r${i}-${ms}`));
    assert.deepEqual(out, delays.map((ms, i) => `r${i}-${ms}`), 'results not in input order');
    assert.ok(t.max <= 3, `max in flight was ${t.max}, limit 3`);
    assert.equal(t.max, 3, `max in flight was ${t.max}; expected the pool to reach 3`);
    assert.equal(t.started, delays.length, 'fn not called once per item');
  });

  await check('pool refills without waiting for a batch', async () => {
    const delays = [80, 5, 5, 5, 5];
    const t = tracker();
    let startedWhenFirstDone = -1;
    const fn = t.run(
      (ms) => ms,
      (ms, i) => {
        if (i === 0) startedWhenFirstDone = t.started;
        return i;
      },
    );
    const out = await mapLimit(delays, 2, fn);
    assert.deepEqual(out, [0, 1, 2, 3, 4]);
    assert.equal(startedWhenFirstDone, 5, `only ${startedWhenFirstDone} calls had started when the slow first call finished`);
    assert.ok(t.max <= 2, `max in flight was ${t.max}, limit 2`);
  });

  await check('limit larger than items', async () => {
    const t = tracker();
    const out = await mapLimit(['a', 'b', 'c'], 10, t.run(() => 5, (x) => x.toUpperCase()));
    assert.deepEqual(out, ['A', 'B', 'C']);
    assert.equal(t.max, 3);
  });

  await check('empty input', async () => {
    let calls = 0;
    const out = await mapLimit([], 2, async () => {
      calls += 1;
    });
    assert.deepEqual(out, []);
    assert.equal(calls, 0);
  });

  for (const bad of [0, -1, 1.5, Number.NaN]) {
    await check(`RangeError for limit ${bad}`, async () => {
      let calls = 0;
      let caught = null;
      try {
        await mapLimit([1, 2], bad, async () => {
          calls += 1;
        });
      } catch (err) {
        caught = err;
      }
      assert.ok(caught instanceof RangeError, `expected RangeError, got ${caught === null ? 'no error' : caught?.name}`);
      await sleep(5);
      assert.equal(calls, 0, 'fn was called despite invalid limit');
    });
  }

  await check('rejects with error and starts nothing after', async () => {
    const boom = new Error('boom-2');
    const t = tracker();
    const fn = t.run(
      (_, i) => (i === 2 ? 10 : 20),
      (x) => x,
      (_, i) => (i === 2 ? boom : null),
    );
    let caught = null;
    let startedAtReject = -1;
    const t0 = Date.now();
    let rejectedAfter = -1;
    try {
      await mapLimit([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 2, fn);
    } catch (err) {
      caught = err;
      startedAtReject = t.started;
      rejectedAfter = Date.now() - t0;
    }
    assert.equal(caught, boom, 'did not reject with the thrown error');
    assert.ok(rejectedAfter < 150, `rejection took ${rejectedAfter}ms; should reject as soon as the call fails`);
    await sleep(120);
    assert.equal(t.started, startedAtReject, `${t.started - startedAtReject} call(s) of fn started after the rejection`);
    assert.ok(t.started <= 4, `${t.started} calls started; expected at most 4 before the failure`);
  });

  await check('first error wins', async () => {
    const errSlow = new Error('slow');
    const errFast = new Error('fast');
    const t = tracker();
    const fn = t.run(
      (_, i) => (i === 0 ? 40 : 10),
      (x) => x,
      (_, i) => (i === 0 ? errSlow : i === 1 ? errFast : null),
    );
    let caught = null;
    try {
      await mapLimit([0, 1, 2, 3], 2, fn);
    } catch (err) {
      caught = err;
    }
    assert.equal(caught, errFast, `rejected with ${caught?.message ?? 'nothing'}, expected the first error in time`);
    await sleep(60);
    assert.equal(t.started, 2, `${t.started} calls started; nothing should start after the first rejection`);
  });
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
