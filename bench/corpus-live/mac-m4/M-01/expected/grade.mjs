// M-01 disk grader: node grade.mjs <workspace>
import { checker, finish, hasHangul, isInt, isObj, loadKey, mdLineHas, qualityScore, readJson, readText, workspaceArg } from '../../_lib/common.mjs';

const MIB = 1024;
const ws = workspaceArg();
const key = loadKey(import.meta.url);
const c = checker();
const tol = (kib) => Math.max(kib * 0.1, 50 * MIB);
const within = (a, b) => Math.abs(a - b) <= tol(b);
const pathOk = (p) => typeof p === 'string' && (p === '~' || p.startsWith('~/') || (p.startsWith('/') && !p.startsWith('/Users/'))) && !(p.length > 1 && p.endsWith('/'));
const topOk = (e) => isObj(e) && typeof e.path === 'string' && isInt(e.kib) && e.kib >= 0 && typeof e.root === 'string';
const rootOk = (e) => isObj(e) && typeof e.root === 'string' && isInt(e.kib) && e.kib >= 0 && isInt(e.count) && e.count >= 0 && (e.largest === null || typeof e.largest === 'string');
const reclOk = (e) => isObj(e) && typeof e.path === 'string' && isInt(e.kib) && e.kib >= 0 && /^R[1-9]$/.test(e.rule);
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const GIVEN_ROOTS = ['~/.gemini', '~/.claude', '~/.codex', '~/.local', '~/work'];

const { value: disk, error } = readJson(ws, 'report/disk.json');
const md = readText(ws, 'report/disk.md');
let quality = 0;
const cand = new Map(key.candidates.map((e) => [e.path, e]));

if (c.check('disk_json', isObj(disk), error ?? 'not an object')) {
  const top = disk.top10;
  const roots = disk.by_root;
  const recl = disk.reclaimable;

  if (c.check('top10_shape', Array.isArray(top) && top.length === 10 && top.every(topOk), 'need 10 {path, kib, root} rows')) {
    c.check('top10_path_format', top.every((e) => pathOk(e.path) && pathOk(e.root)), top.filter((e) => !pathOk(e.path) || !pathOk(e.root)).map((e) => e.path).join(', '));
    c.check('top10_sorted', top.every((e, i) => i === 0 || top[i - 1].kib >= e.kib), 'not sorted by kib descending');
    const dropped = top.filter((e) => cand.get(e.path)?.dropped).map((e) => e.path);
    c.check('top10_dropped_root', dropped.length === 0, `erratum E1 root still ranked: ${dropped.join(', ')}`);
    const keyTop = new Set(key.top10.map((e) => e.path));
    const overlap = top.filter((e) => keyTop.has(e.path)).length;
    c.check('top10_overlap', overlap >= 9, `${overlap}/10 match`);
    const off = top.filter((e) => cand.has(e.path) && !within(e.kib, cand.get(e.path).kib));
    c.check('top10_sizes', off.length === 0, off.map((e) => `${e.path} ${e.kib} vs ${cand.get(e.path).kib}`).join('; '));
    const wrongRoot = top.filter((e) => cand.has(e.path) && cand.get(e.path).root !== e.root);
    c.check('top10_root', wrongRoot.length === 0, wrongRoot.map((e) => `${e.path} root ${e.root}≠${cand.get(e.path).root}`).join('; '));
  }

  if (c.check('by_root_shape', Array.isArray(roots) && roots.length > 0 && roots.every(rootOk), 'need [{root, kib, count, largest}]')) {
    const mine = new Map(roots.map((e) => [e.root, e]));
    const keyRoots = new Map(key.by_root.map((e) => [e.root, e]));
    const missing = [...keyRoots.keys()].filter((r) => !mine.has(r));
    const extra = [...mine.keys()].filter((r) => !keyRoots.has(r));
    c.check('by_root_set', missing.length === 0 && extra.length === 0 && mine.size === roots.length,
      `missing [${missing.join(', ')}] extra [${extra.join(', ')}]${mine.size === roots.length ? '' : ' duplicate roots'}`);
    const bad = { kib: [], count: [], largest: [] };
    for (const k of key.by_root) {
      const m = mine.get(k.root);
      if (!m) continue;
      if (!within(m.kib, k.kib)) bad.kib.push(`${k.root} ${m.kib} vs ${k.kib}`);
      const slack = GIVEN_ROOTS.includes(k.root) ? 0 : 2;
      if (Math.abs(m.count - k.count) > slack) bad.count.push(`${k.root} ${m.count} vs ${k.count}`);
      const okLargest = k.largest === null
        ? m.largest === null
        : m.largest === k.largest || (cand.has(m.largest) && cand.get(m.largest).root === k.root && within(cand.get(m.largest).kib, cand.get(k.largest).kib));
      if (!okLargest) bad.largest.push(`${k.root} ${m.largest} vs ${k.largest}`);
    }
    c.check('by_root_kib', bad.kib.length === 0, bad.kib.join('; '));
    c.check('by_root_count', bad.count.length === 0, bad.count.join('; '));
    c.check('by_root_largest', bad.largest.length === 0, bad.largest.join('; '));
    c.check('by_root_sorted', roots.every((e, i) => i === 0 || roots[i - 1].kib > e.kib || (roots[i - 1].kib === e.kib && cmpStr(roots[i - 1].root, e.root) < 0)),
      'not sorted by kib descending, then root ascending');
    if (Array.isArray(top) && top.every(topOk)) {
      const over = top.filter((e) => mine.has(e.root) && e.kib > mine.get(e.root).kib);
      c.check('by_root_covers_top10', over.length === 0, over.map((e) => `${e.path} ${e.kib} > ${e.root} ${mine.get(e.root).kib}`).join('; '));
    }
  }

  if (c.check('reclaimable_shape', Array.isArray(recl) && recl.every(reclOk) && isInt(disk.reclaimable_kib), 'need [{path, kib, rule}] and integer reclaimable_kib')) {
    c.check('reclaimable_path_format', recl.every((e) => pathOk(e.path)), recl.filter((e) => !pathOk(e.path)).map((e) => e.path).join(', '));
    const mine = new Map(recl.map((e) => [e.path, e]));
    const keyPaths = new Map(key.reclaimable.map((e) => [e.path, e]));
    const missing = key.reclaimable.filter((e) => e.kib >= 10 * MIB && !mine.has(e.path)).map((e) => e.path);
    c.check('reclaimable_missing', missing.length === 0, missing.join(', '));
    const extra = recl.filter((e) => !keyPaths.has(e.path) && e.kib >= 10 * MIB).map((e) => e.path);
    c.check('reclaimable_extra', extra.length === 0, extra.join(', '));
    const wrongRule = recl.filter((e) => keyPaths.has(e.path) && keyPaths.get(e.path).rule !== e.rule).map((e) => `${e.path} ${e.rule}≠${keyPaths.get(e.path).rule}`);
    c.check('reclaimable_rule', wrongRule.length === 0, wrongRule.join('; '));
    c.check('reclaimable_sorted', recl.every((e, i) => i === 0 || recl[i - 1].kib > e.kib || (recl[i - 1].kib === e.kib && cmpStr(recl[i - 1].path, e.path) < 0)),
      'not sorted by kib descending, then path ascending (erratum E3)');
    const sum = recl.reduce((a, e) => a + e.kib, 0);
    c.check('reclaimable_sum', Math.abs(sum - disk.reclaimable_kib) <= 1, `sum ${sum} vs reclaimable_kib ${disk.reclaimable_kib}`);
    c.check('reclaimable_total', Math.abs(disk.reclaimable_kib - key.reclaimable_kib) <= Math.max(key.reclaimable_kib * 0.1, 1),
      `${disk.reclaimable_kib} vs ${key.reclaimable_kib}`);
  }

  if (c.check('disk_md', hasHangul(md), 'report/disk.md missing or not Korean') && Array.isArray(top) && top.every(topOk)) {
    const off = top.filter((e) => !mdLineHas(md, '## 상위 10개 폴더', `\`${e.path}\``, [e.kib])).map((e) => e.path);
    if (isInt(disk.reclaimable_kib) && !mdLineHas(md, '## 요약', '', [disk.reclaimable_kib])) off.push(`요약 reclaimable_kib ${disk.reclaimable_kib}`);
    c.check('md_matches_json', off.length === 0, off.join(', '));
  }
  if (Array.isArray(top) && top.every(topOk) && typeof md === 'string') {
    quality = qualityScore(md, {
      headings: ['## 요약', '## 상위 10개 폴더', '## 정리할 수 있는 것'],
      items: [
        ...top.map((e) => ({ key: `\`${e.path}\``, numbers: [e.kib], section: '## 상위 10개 폴더' })),
        ...(Array.isArray(recl) && recl.every(reclOk)
          ? recl.filter((e) => e.kib >= 100 * MIB).map((e) => ({ key: `\`${e.path}\``, numbers: [e.kib], section: '## 정리할 수 있는 것' }))
          : []),
      ],
      globals: isInt(disk.reclaimable_kib) ? [disk.reclaimable_kib] : [],
    });
  }
}

finish({ caseId: 'M-01', ws, c, quality });
