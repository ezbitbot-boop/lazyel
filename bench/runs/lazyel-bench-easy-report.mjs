import { readFileSync } from 'node:fs';
const rows = readFileSync('/Users/me/omp-dori-sandbox/work/lazyel-bench-easy/bench/runs/lazyel-bench-easy.jsonl', 'utf8')
  .split('\n').filter(Boolean).map((l) => JSON.parse(l));
const med = (a) => { const s = a.filter((x) => typeof x === 'number').sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const sum = (a) => a.reduce((x, y) => x + y, 0);
const k = (n) => `${Math.round(n / 1000)}k`;
const flashMed = med(rows.filter((r) => r.method === 'single-flash').map((r) => r.tokens));
const by = new Map();
for (const r of rows) { if (!by.has(r.method)) by.set(r.method, []); by.get(r.method).push(r); }
const parallel = (r) => {
  if (r.method === 'swarm-2') return r.stages.some((s) => (s.workers ?? 0) > 1) ? 1 : 0;
  if (r.method.startsWith('omp-') || r.method === 'lz-table') return r.stages.some((s) => (s.sessions ?? 1) > 1) ? 1 : 0;
  if (r.method === 'best-of-2') return 1;
  return null;
};
const out = [];
out.push('| 방식 | 통과 | 거짓완료 | 토큰 중앙값 | single-flash 대비 | 시간 중앙값(s) | 호출 중앙값 | 실제 병렬 |');
out.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
const order = [...by.keys()].sort((a, b) => med(by.get(a).map((r) => r.tokens)) - med(by.get(b).map((r) => r.tokens)));
for (const m of order) {
  const l = by.get(m);
  const t = med(l.map((r) => r.tokens));
  const p = l.map(parallel).filter((x) => x !== null);
  out.push(`| ${m} | ${l.filter((r) => r.grader === 'pass').length}/${l.length} | ${l.filter((r) => r.falseDone).length} | ${k(t)} | ×${(t / flashMed).toFixed(2)} | ${med(l.map((r) => r.wallSec))} | ${med(l.map((r) => r.calls))} | ${p.length ? `${sum(p)}/${p.length}` : '-'} |`);
}
// ladder lite -> flash, fresh folder, same case and round
const pick = (c, m, rd) => rows.find((r) => r.case === c && r.method === m && r.round === rd);
const lad = { oracle: [], self: [] };
const escal = { oracle: [], self: [] };
for (const r of rows.filter((x) => x.method === 'single-lite')) {
  const F = pick(r.case, 'single-flash', r.round);
  if (!F) continue;
  for (const [kind, up] of [['oracle', r.grader !== 'pass'], ['self', !r.claimed]]) {
    lad[kind].push({ pass: up ? F.grader === 'pass' : r.grader === 'pass', tokens: r.tokens + (up ? F.tokens : 0), wall: r.wallSec + (up ? F.wallSec : 0), falseDone: !up && r.claimed && r.grader !== 'pass' });
    if (up) escal[kind].push(`${r.case} r${r.round}`);
  }
}
out.push('');
out.push('| 계단(lite → 실패 시 hydrogen) | 통과 | 거짓완료 | 토큰 중앙값 | single-flash 대비 | 시간 중앙값(s) | 승급 |');
out.push('| --- | --- | --- | --- | --- | --- | --- |');
for (const [kind, label] of [['self', '현실 신호: lite가 완료를 주장 안 하면 승급'], ['oracle', '상한: 숨은 채점 실패면 승급']]) {
  const l = lad[kind];
  const t = med(l.map((x) => x.tokens));
  out.push(`| ${label} | ${l.filter((x) => x.pass).length}/${l.length} | ${l.filter((x) => x.falseDone).length} | ${k(t)} | ×${(t / flashMed).toFixed(2)} | ${med(l.map((x) => x.wall)).toFixed(3)} | ${escal[kind].length}건 (${escal[kind].join(', ') || '-'}) |`);
}
out.push('');
out.push('| 방식 | r1 통과 | r2 통과 | r1 토큰 중앙값 | r2 토큰 중앙값 |');
out.push('| --- | --- | --- | --- | --- |');
for (const m of order) {
  const l = by.get(m); const a = l.filter((r) => r.round === 1); const b = l.filter((r) => r.round === 2);
  out.push(`| ${m} | ${a.filter((r) => r.grader === 'pass').length}/${a.length} | ${b.filter((r) => r.grader === 'pass').length}/${b.length} | ${k(med(a.map((r) => r.tokens)))} | ${k(med(b.map((r) => r.tokens)))} |`);
}
out.push('');
out.push(`rows ${rows.length}, tokens ${sum(rows.map((r) => r.tokens))}`);
console.log(out.join('\n'));
