import { median } from './score.mjs';

export const LZ_EFFECT_METHODS = ['single-flash', 'lz-off', 'lz-table'];
const METHOD_SET = new Set(LZ_EFFECT_METHODS);
const SHAPE_ORDER = ['small', 'hard', 'split'];
const MIN_PAIRS = 4;

export const LZ_EFFECT_RULE =
  '규칙: 짝(같은 task, case, round에 single-flash, lz-off, lz-table 모두 있음)이 4개 이상인 모양만 판정에 쓴다. 각 모양에서 lz-off 또는 lz-table이 single-flash보다 통과율이 높거나, 통과율이 떨어지지 않으면서 falseDone이 적으면 나아진 것으로 본다. 4쌍 이상인 모양이 없으면 판정 못 함, 해당 모양 모두에서 나아지면 효과 있음, 어느 모양에서도 나아지지 않으면 효과 없음, 그 밖에는 일부다.';

function shapeOf(key) {
  if (typeof key !== 'string' || !key) return 'unknown';
  const idx = key.indexOf('/');
  return idx === -1 ? key : key.slice(0, idx);
}

function summarizeGroup(rows, isLz) {
  const n = rows.length;
  const pass = rows.filter((r) => r.grader === 'pass').length;
  const falseDone = rows.filter((r) => r.falseDone === true).length;
  const lzFalseDone = isLz ? rows.filter((r) => r.lzFalseDone === true).length : 0;
  const tokens = median(rows.map((r) => r.tokens).filter((v) => typeof v === 'number' && Number.isFinite(v))) ?? 0;
  const wallSec = median(rows.map((r) => r.wallSec).filter((v) => typeof v === 'number' && Number.isFinite(v))) ?? 0;
  const lzOutcome = isLz
    ? { '확인됨': 0, '실패': 0, '판정불가': 0, none: 0 }
    : null;
  if (lzOutcome) {
    for (const r of rows) {
      if (r.lzOutcome === '확인됨' || r.lzOutcome === '실패' || r.lzOutcome === '판정불가') {
        lzOutcome[r.lzOutcome] += 1;
      } else {
        lzOutcome.none += 1;
      }
    }
  }
  return {
    pairs: n,
    pass,
    passRate: n > 0 ? pass / n : 0,
    falseDone,
    falseDoneRate: n > 0 ? falseDone / n : 0,
    lzFalseDone,
    tokens,
    wallSec,
    lzOutcome,
  };
}

function computeSpread(rows) {
  const byRound = new Map();
  for (const r of rows) {
    let list = byRound.get(r.round);
    if (!list) {
      list = [];
      byRound.set(r.round, list);
    }
    list.push(r);
  }
  const rounds = [...byRound.keys()]
    .sort((a, b) => Number(a) - Number(b) || String(a).localeCompare(String(b)))
    .map((round) => {
      const list = byRound.get(round);
      const pass = list.filter((r) => r.grader === 'pass').length;
      const n = list.length;
      return { round, pass, n, passRate: n > 0 ? pass / n : 0 };
    });
  if (rounds.length === 0) return { rounds: [], minRate: 0, maxRate: 0, spread: 0 };
  const rates = rounds.map((x) => x.passRate);
  const minRate = Math.min(...rates);
  const maxRate = Math.max(...rates);
  return { rounds, minRate, maxRate, spread: maxRate - minRate };
}

function compareToControl(candidate, control) {
  const passDiff = candidate.pass - control.pass;
  const passRateDiff = candidate.passRate - control.passRate;
  const falseDoneDiff = candidate.falseDone - control.falseDone;
  const falseDoneRateDiff = candidate.falseDoneRate - control.falseDoneRate;
  const better = candidate.pass > control.pass || (candidate.pass >= control.pass && candidate.falseDone < control.falseDone);
  return { passDiff, passRateDiff, falseDoneDiff, falseDoneRateDiff, better };
}

export function analyzeLzEffect(rows) {
  const tuples = new Map();
  for (const row of rows) {
    if (!row || !METHOD_SET.has(row.method)) continue;
    if (row.task == null || row.case == null || row.round == null) continue;
    const tupleKey = JSON.stringify([row.task, row.case, row.round]);
    let entry = tuples.get(tupleKey);
    if (!entry) {
      entry = { task: row.task, case: row.case, round: row.round, byMethod: new Map() };
      tuples.set(tupleKey, entry);
    }
    entry.byMethod.set(row.method, row);
  }

  const matched = [];
  for (const entry of tuples.values()) {
    if (LZ_EFFECT_METHODS.every((m) => entry.byMethod.has(m))) {
      matched.push(entry);
    }
  }

  const keptRows = [];
  const byShape = new Map();
  for (const entry of matched) {
    const ctrlRow = entry.byMethod.get('single-flash');
    const shape = shapeOf(ctrlRow.key ?? entry.byMethod.get('lz-off').key ?? entry.byMethod.get('lz-table').key);
    let bucket = byShape.get(shape);
    if (!bucket) {
      bucket = { 'single-flash': [], 'lz-off': [], 'lz-table': [] };
      byShape.set(shape, bucket);
    }
    for (const method of LZ_EFFECT_METHODS) {
      const r = entry.byMethod.get(method);
      bucket[method].push(r);
      keptRows.push(r);
    }
  }

  const shapeNames = [...byShape.keys()].sort((a, b) => {
    const ia = SHAPE_ORDER.indexOf(a);
    const ib = SHAPE_ORDER.indexOf(b);
    if (ia !== -1 || ib !== -1) {
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    }
    return a.localeCompare(b);
  });

  const shapes = [];
  let maxSpread = 0;
  for (const shape of shapeNames) {
    const bucket = byShape.get(shape);
    const methods = {
      'single-flash': summarizeGroup(bucket['single-flash'], false),
      'lz-off': summarizeGroup(bucket['lz-off'], true),
      'lz-table': summarizeGroup(bucket['lz-table'], true),
    };
    const diffs = {
      'lz-off': compareToControl(methods['lz-off'], methods['single-flash']),
      'lz-table': compareToControl(methods['lz-table'], methods['single-flash']),
    };
    const spread = {
      'single-flash': computeSpread(bucket['single-flash']),
      'lz-off': computeSpread(bucket['lz-off']),
      'lz-table': computeSpread(bucket['lz-table']),
    };
    for (const m of LZ_EFFECT_METHODS) {
      if (spread[m].spread > maxSpread) maxSpread = spread[m].spread;
    }
    shapes.push({
      shape,
      pairs: methods['single-flash'].pairs,
      methods,
      diffs,
      spread,
    });
  }

  const eligible = shapes.filter((s) => s.pairs >= MIN_PAIRS);
  let conclusion;
  if (eligible.length === 0) {
    conclusion = '판정 못 함';
  } else {
    const improvedCount = eligible.filter((s) => s.diffs['lz-off'].better || s.diffs['lz-table'].better).length;
    if (improvedCount === eligible.length) {
      conclusion = '효과 있음';
    } else if (improvedCount === 0) {
      conclusion = '효과 없음';
    } else {
      conclusion = '일부';
    }
  }

  return {
    conclusion,
    ruleText: LZ_EFFECT_RULE,
    pairsCount: matched.length,
    keptRows,
    shapes,
    maxSpread,
  };
}

const pct = (v) => `${(v * 100).toFixed(1)}%`;
const signedPctPt = (v) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%p`;
const signedInt = (v) => `${v >= 0 ? '+' : ''}${v}`;

export function renderLzEffect(rows) {
  const analysis = analyzeLzEffect(rows);
  const lines = [
    `결론: ${analysis.conclusion}`,
    analysis.ruleText,
  ];

  if (analysis.shapes.length === 0) {
    lines.push('', '일치하는 짝(같은 task, case, round에 세 방식 모두 존재)이 없다.');
    lines.push('', '## 회차 간 편차 (round-to-round spread)', '', '표시할 짝이 없다.', '', '회차 간 편차(max-min)보다 작은 차이는 효과의 근거가 아니다.');
    return lines.join('\n');
  }

  for (const s of analysis.shapes) {
    lines.push('', `## ${s.shape}`, '');
    lines.push('| method | pairs | pass | falseDone | tokens median | wallSec median | lzOutcome (확인됨/실패/판정불가/none) |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const method of LZ_EFFECT_METHODS) {
      const m = s.methods[method];
      const passCell = `${m.pass} (${pct(m.passRate)})`;
      const fdCell = m.lzOutcome ? `${m.falseDone} (lz: ${m.lzFalseDone})` : `${m.falseDone}`;
      const outcomeCell = m.lzOutcome
        ? `${m.lzOutcome['확인됨']}/${m.lzOutcome['실패']}/${m.lzOutcome['판정불가']}/${m.lzOutcome.none}`
        : '-';
      lines.push(`| ${method} | ${m.pairs} | ${passCell} | ${fdCell} | ${m.tokens} | ${m.wallSec} | ${outcomeCell} |`);
    }
    const offDiff = s.diffs['lz-off'];
    const tblDiff = s.diffs['lz-table'];
    lines.push(
      '',
      `- paired diff vs single-flash: \`lz-off\` pass ${signedPctPt(offDiff.passRateDiff)} (${signedInt(offDiff.passDiff)}), falseDone ${signedPctPt(offDiff.falseDoneRateDiff)} (${signedInt(offDiff.falseDoneDiff)}); \`lz-table\` pass ${signedPctPt(tblDiff.passRateDiff)} (${signedInt(tblDiff.passDiff)}), falseDone ${signedPctPt(tblDiff.falseDoneRateDiff)} (${signedInt(tblDiff.falseDoneDiff)})`,
    );
  }

  lines.push('', '## 회차 간 편차 (round-to-round spread)', '');
  for (const s of analysis.shapes) {
    for (const method of LZ_EFFECT_METHODS) {
      const sp = s.spread[method];
      const perRound = sp.rounds.map((r) => `r${r.round} ${pct(r.passRate)} (${r.pass}/${r.n})`).join(', ');
      lines.push(`- ${s.shape} / ${method}: ${perRound} | max-min ${(sp.spread * 100).toFixed(1)}%p`);
    }
  }
  lines.push('', '회차 간 편차(max-min)보다 작은 차이는 효과의 근거가 아니다.');

  return lines.join('\n');
}
