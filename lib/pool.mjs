// Weekly-pool guard. Every number here is an assumption until the host is measured, and is shown as one.
// The guard may ask or stop. It never proposes a lower tier for a gate role.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { UsageError, writeAtomic } from './util.mjs';

const WEEK_MS = 7 * 24 * 3600 * 1000;

const format = (value) => {
  if (value >= 10) return value.toFixed(0);
  if (value >= 1) return value.toFixed(1);
  return String(Number(value.toPrecision(2)));
};

// percent of the weekly pool = workers x stages x calls per stage x tier weight x points per call / pool scale
export function estimatePool({ workers = 1, stages = 1, size = 'light', element = null, quota }) {
  const weekly = quota.weekly;
  const known = Object.values(weekly.weights);
  const exact = element !== null && Object.hasOwn(weekly.weights, element);
  const weight = exact
    ? [weekly.weights[element], weekly.weights[element]]
    : [Math.min(1, ...known), Math.max(1, ...known)];
  const calls = weekly.callsPerStage[size];
  const scale = (quota.plan && Object.hasOwn(weekly.poolScale, quota.plan) && weekly.poolScale[quota.plan]) || 1;
  const unit = (workers * stages * weekly.pointsPerCall) / scale;
  const low = unit * calls[0] * weight[0];
  const high = unit * calls[1] * weight[1];
  return {
    low,
    high,
    workers,
    stages,
    assumed: true,
    weightKnown: exact,
    source: weekly.source,
    asOf: weekly.asOf,
    text: `예상 주간 풀 ${format(low)}~${format(high)}% [가정값: ${weekly.source}, ${weekly.asOf}]`,
  };
}

export function readPool(home, now = Date.now()) {
  const unknown = { known: false, remaining: null, asOf: null, spentSince: 0, stale: false };
  const path = join(home, 'pool.json');
  if (!existsSync(path)) return unknown;
  let state;
  try {
    state = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return unknown;
  }
  const at = Date.parse(state?.asOf);
  if (typeof state?.remainingPercent !== 'number' || Number.isNaN(at)) return unknown;
  if (now - at > WEEK_MS) return { ...unknown, asOf: state.asOf, stale: true };
  let spentSince = 0;
  const ledger = join(home, 'pool-ledger.jsonl');
  if (existsSync(ledger)) {
    for (const line of readFileSync(ledger, 'utf8').split('\n').filter(Boolean)) {
      try {
        const entry = JSON.parse(line);
        if (Date.parse(entry.ts) >= at) spentSince += entry.high ?? 0;
      } catch {
        // A torn ledger line only makes the remaining figure more generous by one run; skip it.
      }
    }
  }
  return {
    known: true,
    remaining: Math.max(0, state.remainingPercent - spentSince),
    entered: state.remainingPercent,
    asOf: state.asOf,
    spentSince,
    stale: false,
  };
}

export function writePool(home, remainingPercent, now = Date.now()) {
  if (!(remainingPercent >= 0 && remainingPercent <= 100)) throw new RangeError('잔량은 0에서 100 사이의 수다');
  mkdirSync(home, { recursive: true });
  const state = { remainingPercent, asOf: new Date(now).toISOString(), source: 'user-entered' };
  writeAtomic(join(home, 'pool.json'), `${JSON.stringify(state, null, 2)}\n`);
  return state;
}

export function appendLedger(home, entry) {
  mkdirSync(home, { recursive: true });
  const ledger = join(home, 'pool-ledger.jsonl');
  // Reporting can fail after this append but before the run closes. Preserve
  // the first timestamp so a retry cannot move the charge past a pool reset.
  let existing = '';
  if (entry.id) {
    try { existing = readFileSync(ledger, 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    for (const line of existing.split('\n')) {
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if (row?.id !== entry.id) continue;
      if (row.low === entry.low && row.high === entry.high && row.assumed === entry.assumed && Number.isFinite(Date.parse(row.ts))) return;
      throw new UsageError(`기존 풀 원장의 실행 ${entry.id} 추정치가 달라 중복 기록하지 않았다`);
    }
  }
  const separator = existing && !existing.endsWith('\n') ? '\n' : '';
  appendFileSync(ledger, `${separator}${JSON.stringify(entry)}\n`);
}

export const SAVINGS = Object.freeze(['일꾼 수 줄이기', '두 번째 확인(second pass) 건너뛰기']);

export function poolGuard({ size, estimate, pool, thresholds, askMode = 'once' }) {
  const stopAt = thresholds.stopBelowPercent;
  if (pool.known && stopAt !== null && stopAt !== undefined && pool.remaining <= stopAt) {
    return {
      action: 'stop',
      reasons: ['remaining-below-threshold'],
      text: `주간 풀 잔량 ${format(pool.remaining)}%가 멈춤 기준 ${stopAt}% 이하다. 기록만 남기고 멈춘다. 낮은 등급으로 내려 계속하지 않는다.`,
    };
  }
  const reasons = [];
  if (askMode === 'always') reasons.push('ask-always');
  if (size === 'heavy') reasons.push('heavy');
  const askAt = thresholds.askAtPercent;
  if (askAt !== null && askAt !== undefined && estimate.high >= askAt) reasons.push('estimate-above-threshold');
  if (pool.known && estimate.high > pool.remaining) reasons.push('estimate-above-remaining');
  if (!reasons.length) return { action: 'proceed', reasons, text: '' };
  const weight = size === 'heavy' ? '무거움' : '가벼움';
  const remaining = pool.known ? `잔량 ${format(pool.remaining)}% (${pool.asOf.slice(0, 10)} 입력)` : '잔량 모름';
  return {
    action: 'ask',
    reasons,
    text: `${weight}, ${remaining}. ${estimate.text}`,
    savings: SAVINGS,
  };
}
