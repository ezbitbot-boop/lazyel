// M-04 brew and apps grader: node grade.mjs <workspace>
import { checker, finish, hasHangul, isInt, isObj, loadKey, mdLineHas, qualityScore, readJson, readText, workspaceArg } from '../../_lib/common.mjs';

const ws = workspaceArg();
const key = loadKey(import.meta.url);
const c = checker();

const { value: r, error } = readJson(ws, 'report/brew-apps.json');
const md = readText(ws, 'report/brew-apps.md');
let quality = 0;
const rows = (v) => Array.isArray(v) && v.every(isObj);

// Same ids in the same order, and for each id the listed fields equal.
function sameRows(name, mine, want, id, fields) {
  if (!c.check(`${name}_shape`, rows(mine), 'need an array of objects')) return;
  const m = new Map(mine.map((x) => [id(x), x]));
  const w = new Map(want.map((x) => [id(x), x]));
  const missing = [...w.keys()].filter((k) => !m.has(k));
  const extra = [...m.keys()].filter((k) => !w.has(k));
  if (c.check(`${name}_set`, missing.length === 0 && extra.length === 0 && m.size === mine.length,
    `missing [${missing.join(', ')}] extra [${extra.join(', ')}]`)) {
    c.check(`${name}_order`, mine.map(id).join('\n') === want.map(id).join('\n'), 'order differs from the rule');
  }
  const bad = [];
  for (const [k, x] of w) {
    const y = m.get(k);
    if (!y) continue;
    for (const f of fields) if (y[f] !== x[f]) bad.push(`${k}.${f} ${y[f]}≠${x[f]}`);
  }
  if (fields.length > 0) c.check(`${name}_values`, bad.length === 0, bad.join('; '));
}

if (c.check('brew_apps_json', isObj(r), error ?? 'not an object')) {
  sameRows('outdated', r.outdated, key.outdated, (x) => `${x.kind}:${x.name}`, ['installed', 'current', 'change']);
  sameRows('not_outdated', r.not_outdated, key.not_outdated, (x) => `${x.kind}:${x.name}`, ['installed', 'current']);
  sameRows('stale_leaves', r.stale_leaves, key.stale_leaves, (x) => x.name, ['days_since_install']);
  sameRows('orphans', r.orphans, key.orphans, (x) => x.name, ['days_since_install']);
  sameRows('cask_apps', r.cask_apps, key.cask_apps, (x) => x.path, ['cask', 'app_version', 'cask_version', 'drift']);
  sameRows('unused_apps', r.unused_apps, key.unused_apps, (x) => x.path, ['name', 'last_used', 'days_unused', 'size_kib']);
  sameRows('never_used_apps', r.never_used_apps, key.never_used_apps, (x) => x.path, ['name', 'size_kib']);
  c.check('reclaimable_kib', isInt(r.reclaimable_kib) && r.reclaimable_kib === key.reclaimable_kib, `${r.reclaimable_kib} vs ${key.reclaimable_kib}`);
  if (c.check('brew_apps_md', hasHangul(md), 'report/brew-apps.md missing or not Korean')) {
    const counts = ['outdated', 'stale_leaves', 'orphans', 'unused_apps', 'never_used_apps'].map((f) => [f, Array.isArray(r[f]) ? r[f].length : null]);
    if (isInt(r.reclaimable_kib)) counts.push(['reclaimable_kib', r.reclaimable_kib]);
    const off = counts.filter(([, n]) => n === null || !mdLineHas(md, '## 요약', '', [n])).map(([f, n]) => `${f} ${n}`);
    c.check('md_matches_json', off.length === 0, `요약 lacks ${off.join(', ')}`);
  }
  if (typeof md === 'string') {
    const list = (v) => (rows(v) ? v : []);
    quality = qualityScore(md, {
      headings: ['## 요약', '## 업데이트할 것', '## 오래된 leaves', '## 안 쓰는 앱'],
      items: [
        ...list(r.outdated).map((x) => ({ key: `\`${x.name}\``, section: '## 업데이트할 것' })),
        ...list(r.stale_leaves).map((x) => ({ key: `\`${x.name}\``, numbers: [x.days_since_install], section: '## 오래된 leaves' })),
        ...list(r.unused_apps).map((x) => ({ key: `\`${x.name}\``, numbers: [x.size_kib], section: '## 안 쓰는 앱' })),
      ],
      globals: isInt(r.reclaimable_kib) ? [r.reclaimable_kib] : [],
    });
  }
}

finish({ caseId: 'M-04', ws, c, quality });
