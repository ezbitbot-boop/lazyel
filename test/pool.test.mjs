import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../lib/config.mjs';
import { SAVINGS, appendLedger, estimatePool, poolGuard, readPool, writePool } from '../lib/pool.mjs';
import { sandbox } from '../fixtures/kit.mjs';
import { closeSync, linkSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

test('a reader opened before a pool update sees the original complete record', t => {
  const {home} = sandbox(t);
  writePool(home, 35);
  // NTFS refuses to replace a pathname while that pathname is open. A hard
  // link gives the reader the same inode snapshot while allowing the published
  // pool.json name to be atomically replaced on Windows.
  const reader = process.platform === 'win32' ? join(home, 'pool-reader.json') : join(home, 'pool.json');
  if (process.platform === 'win32') linkSync(join(home, 'pool.json'), reader);
  const fd = openSync(reader,'r');
  try {
    writePool(home, 55);
    assert.equal(JSON.parse(readFileSync(fd)).remainingPercent, 35);
    assert.equal(readPool(home).remaining, 55);
  } finally { closeSync(fd); }
});

const { quota } = loadConfig({ home: '/nonexistent-lazyel-home' });
const UNKNOWN = { known: false, remaining: null, asOf: null };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('estimate = workers x stages x calls x weight x points per call / pool scale', () => {
  const light = estimatePool({ workers: 1, stages: 1, size: 'light', element: 'hydrogen', quota });
  near(light.low, 0.034);
  near(light.high, 0.034 * 3);
  const heavy = estimatePool({ workers: 2, stages: 2, size: 'heavy', element: 'carbon', quota });
  near(heavy.low, 2 * 2 * 5 * 6 * 0.034);
  near(heavy.high, 2 * 2 * 20 * 6 * 0.034);
});

test('an element without a known weight widens the range instead of guessing', () => {
  const got = estimatePool({ workers: 1, stages: 1, size: 'light', element: 'neon', quota });
  assert.equal(got.weightKnown, false);
  near(got.low, 0.034 * 1 * 1);
  near(got.high, 0.034 * 3 * 6);
});

test('a smaller weekly pool makes the same work cost more of it', () => {
  const base = estimatePool({ size: 'light', element: 'hydrogen', quota });
  const ultra = estimatePool({ size: 'light', element: 'hydrogen', quota: { ...quota, plan: 'ultra' } });
  near(ultra.high, base.high / 0.6);
});

test('every estimate is labelled as an assumption with its source', () => {
  const got = estimatePool({ size: 'heavy', element: 'neon', quota });
  assert.equal(got.assumed, true);
  assert.match(got.text, /^예상 주간 풀 [\d.]+~[\d.]+% \[가정값: community-unverified, 2026-12-01\]$/);
});

test('light work proceeds without asking, heavy work asks once', () => {
  const light = estimatePool({ size: 'light', element: 'neon', quota });
  assert.equal(poolGuard({ size: 'light', estimate: light, pool: UNKNOWN, thresholds: quota.thresholds }).action, 'proceed');

  const heavy = estimatePool({ size: 'heavy', element: 'neon', quota });
  const guard = poolGuard({ size: 'heavy', estimate: heavy, pool: UNKNOWN, thresholds: quota.thresholds });
  assert.equal(guard.action, 'ask');
  assert.match(guard.text, /^무거움, 잔량 모름\. 예상 주간 풀 .*\[가정값/);
});

test('ask: always asks for light work too', () => {
  const estimate = estimatePool({ size: 'light', element: 'neon', quota });
  const guard = poolGuard({ size: 'light', estimate, pool: UNKNOWN, thresholds: quota.thresholds, askMode: 'always' });
  assert.equal(guard.action, 'ask');
});

test('an estimate above the remaining pool asks even for light work', () => {
  const estimate = estimatePool({ size: 'light', element: 'neon', quota });
  const pool = { known: true, remaining: 0.2, asOf: '2026-12-05T00:00:00.000Z' };
  const guard = poolGuard({ size: 'light', estimate, pool, thresholds: quota.thresholds });
  assert.deepEqual([guard.action, guard.reasons], ['ask', ['estimate-above-remaining']]);
  assert.match(guard.text, /잔량 0\.2% \(2026-12-05 입력\)/);
});

test('below the stop line the guard stops and never offers a lower tier', () => {
  const estimate = estimatePool({ size: 'light', element: 'neon', quota });
  const pool = { known: true, remaining: 4, asOf: '2026-12-05T00:00:00.000Z' };
  const guard = poolGuard({ size: 'light', estimate, pool, thresholds: { askAtPercent: null, stopBelowPercent: 5 } });
  assert.equal(guard.action, 'stop');
  assert.match(guard.text, /낮은 등급으로 내려 계속하지 않는다/);
  for (const option of SAVINGS) assert.doesNotMatch(option, /등급|모델|tier|flash/);
});

test('remaining pool is user-entered, shrinks by later estimates, and expires after a week', (t) => {
  const { home } = sandbox(t);
  const entered = Date.parse('2026-12-01T00:00:00Z');
  assert.equal(readPool(home, entered).known, false);

  writePool(home, 40, entered);
  appendLedger(home, { ts: '2026-11-30T00:00:00.000Z', high: 9 });
  appendLedger(home, { ts: '2026-12-02T00:00:00.000Z', high: 1.5 });
  const day3 = readPool(home, entered + 2 * 86400000);
  assert.deepEqual([day3.known, day3.remaining, day3.spentSince], [true, 38.5, 1.5]);

  const day9 = readPool(home, entered + 8 * 86400000);
  assert.deepEqual([day9.known, day9.stale], [false, true]);
  assert.throws(() => writePool(home, 120), RangeError);
});

test('a report retry cannot charge the same run again or shift it across a pool reset', t => {
  const { home } = sandbox(t);
  const start = Date.parse('2026-12-01T00:00:00Z');
  const entry = { ts:new Date(start).toISOString(), id:'r1', assumed:true, low:1, high:2 };
  appendLedger(home, entry);
  writePool(home, 40, start + 1);
  appendLedger(home, { ...entry, ts:new Date(start + 2).toISOString() });
  assert.equal(readPool(home, start + 3).remaining, 40);
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'pool-ledger.jsonl'), 'utf8')), entry);
  assert.throws(() => appendLedger(home, { ...entry, high:3 }), /추정치/);
});

test('a broken estimate cannot increase the balance or cancel a known stop', t => {
  const { home } = sandbox(t);
  const now = Date.parse('2026-12-01T00:00:00Z');
  writePool(home, 6, now);
  const ts = new Date(now + 1).toISOString();
  appendLedger(home, { ts, low:0, high:1 });
  appendLedger(home, { ts, low:0, high:-2 });
  const pool = readPool(home, now + 2);
  assert.deepEqual([pool.known, pool.remaining, pool.spentSince, pool.invalid], [false, null, 1, 1]);
  assert.equal(poolGuard({ pool, thresholds:{ stopBelowPercent:5 } }).action, 'stop');
});

test('a balance entered between two rows in the same millisecond includes only the later row', t => {
  const { home } = sandbox(t);
  const now = Date.parse('2026-12-01T00:00:00Z'), ts = new Date(now).toISOString();
  appendLedger(home, { ts, id:'앞', low:1, high:2, assumed:true });
  writePool(home, 40, now);
  assert.equal(readPool(home, now + 1).remaining, 40);
  appendLedger(home, { ts, id:'뒤', low:1, high:2, assumed:true });
  assert.equal(readPool(home, now + 1).remaining, 38);
});

test('the decimal stop line is inclusive even after repeated estimates', t => {
  const {home} = sandbox(t);
  const estimate = estimatePool({element:'helium',quota});
  const {asOf:ts} = writePool(home,13.57);
  for(let id=1;id<=35;id++) appendLedger(home,{...estimate,id,ts});
  const pool = readPool(home);
  assert.equal(poolGuard({size:'light',pool,estimate,thresholds:{stopBelowPercent:10}}).action,'stop');
  assert.equal(pool.remaining,10);
});
